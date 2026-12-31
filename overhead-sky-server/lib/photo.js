'use strict';

const { AsyncCache } = require('./cache');
const { UpstreamError } = require('./errors');
const { createLimiter } = require('./util');

/** Detect the real image type from magic bytes; returns a MIME type or null. SVG is deliberately unsupported. */
function sniffImage(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Photo proxy. The browser asks for /api/photo/:hex and we resolve + fetch the image
 * server-side so (a) clients never contact third-party hosts, (b) results are cached.
 *
 * SSRF defence: a URL is only ever fetched if it passes isAllowedUrl() — https and an
 * allow-listed host (default port only). The check is applied to the first URL AND to
 * every redirect target; redirects are followed manually, at most `maxRedirects`.
 * URLs come from adsbdb (and hexdb, when HEXDB_ENABLED=1) responses, never from the client.
 *
 * Cache hygiene: real photos live in a byte-bounded LRU; "no photo" answers live in a SEPARATE
 * map of tiny tombstones, so a client probing many made-up hex codes cannot flush the photos
 * other people are looking at. Resolutions (up to 3 outbound calls each) run through a small
 * bounded pool; overload is UpstreamError('busy').
 */
function createPhotoService({ config, http, adsbdb, health }) {
  const cfg = config.photo;
  const hosts = cfg.allowHosts.map((h) => h.toLowerCase());
  const cache = new AsyncCache({
    maxEntries: cfg.maxEntries,
    maxBytes: cfg.maxCacheBytes,
    sizeOf: (v) => v.body.length,
  });
  const negatives = new Map(); // key -> expiry (epoch ms); insertion order = age
  const pool = createLimiter(cfg.concurrency, { maxQueue: cfg.maxQueue });

  function rememberMiss(key, ttlMs) {
    negatives.delete(key);
    negatives.set(key, Date.now() + ttlMs);
    while (negatives.size > cfg.maxNegativeEntries) negatives.delete(negatives.keys().next().value);
  }
  function isKnownMiss(key) {
    const until = negatives.get(key);
    if (until === undefined) return false;
    if (Date.now() < until) return true;
    negatives.delete(key);
    return false;
  }

  /** @returns {URL|null} the parsed URL if it may be fetched, else null */
  function checkUrl(raw) {
    let u;
    try {
      u = new URL(raw);
    } catch {
      return null;
    }
    if (u.protocol !== 'https:' && !(cfg.allowHttp && u.protocol === 'http:')) return null;
    if (u.username || u.password) return null;
    const hostname = u.hostname.toLowerCase();
    const ok = hosts.some((pattern) => {
      if (pattern.startsWith('*.')) return hostname.endsWith(pattern.slice(1)) && hostname.length > pattern.length - 1;
      // A pattern with an explicit port ("localhost:1234", tests) must match host:port;
      // plain hostnames only match the protocol's default port.
      return pattern.includes(':') ? u.host.toLowerCase() === pattern : hostname === pattern && u.port === '';
    });
    return ok ? u : null;
  }

  /**
   * Fetch an image. Returns {body, contentType}, or null when it is definitively
   * unusable (disallowed URL, 404, not an image, too big). Throws UpstreamError for
   * transient problems (timeout, network, 5xx) so the caller can avoid long negative caching.
   */
  async function fetchImage(rawUrl, deadline) {
    let url = checkUrl(rawUrl);
    for (let hop = 0; url && hop <= cfg.maxRedirects; hop++) {
      const res = await http.get(url.href, {
        redirect: 'manual',
        timeoutMs: Math.min(cfg.timeoutMs, deadline - Date.now()),
        maxBytes: cfg.maxBytes,
        headers: { Accept: 'image/*' },
      }).catch((err) => {
        if (err instanceof UpstreamError && err.kind === 'size') return null; // too big: definitive
        throw err;
      });
      if (!res) return null;
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) return null;
        try {
          url = checkUrl(new URL(loc, url).href); // re-validated against the allow-list
        } catch {
          return null;
        }
        continue;
      }
      if (res.status >= 500 || res.status === 429) throw new UpstreamError('status', res.status);
      if (res.status !== 200) return null;
      if (!(res.headers.get('content-type') || '').toLowerCase().startsWith('image/')) return null;
      const contentType = sniffImage(res.body);
      return contentType ? { body: res.body, contentType } : null;
    }
    return null;
  }

  async function resolve(hex, size) {
    const deadline = Date.now() + cfg.deadlineMs;
    let transient = false;
    const attempt = async (rawUrl) => {
      if (!rawUrl) return null;
      try {
        return await fetchImage(rawUrl, deadline);
      } catch (err) {
        transient = true;
        return null;
      }
    };

    // (1) adsbdb's own photo URLs.
    try {
      const rec = await adsbdb.aircraft(hex);
      if (rec) {
        const first = size === 'thumb' ? rec.thumbUrl || rec.photoUrl : rec.photoUrl || rec.thumbUrl;
        const img = await attempt(first);
        if (img) return { value: img, ttlMs: cfg.hitTtlMs };
      }
    } catch {
      transient = true;
    }

    // (2) hexdb.io fallback: it answers with the image URL as plain text. OFF by default (config.photo.hexdbEnabled,
    // env HEXDB_ENABLED=1): its terms need a paid plan for a public-facing app. When off, no request is made at all.
    if (cfg.hexdbEnabled) {
      try {
        const path = size === 'thumb' ? 'hex-image-thumb' : 'hex-image';
        const { status, text } = await http.getText(`${config.bases.hexdb}/${path}?hex=${hex.toUpperCase()}`, {
          timeoutMs: Math.min(cfg.timeoutMs, deadline - Date.now()),
          maxBytes: 4096,
        });
        if (status >= 500) throw new UpstreamError('status', status);
        health.ok('hexdb');
        if (status === 200) {
          const candidate = text.trim();
          if (/^(https?:\/\/|\/)\S*$/i.test(candidate)) {
            // may be protocol-relative (//host/..) or root-relative (/static/..)
            const img = await attempt(new URL(candidate, config.bases.hexdb + '/').href);
            if (img) return { value: img, ttlMs: cfg.hitTtlMs };
          }
        }
      } catch (err) {
        health.fail('hexdb', err instanceof UpstreamError ? err.message : 'internal');
        transient = true;
      }
    }

    return { value: null, ttlMs: transient ? cfg.errorTtlMs : cfg.missTtlMs };
  }

  return {
    /** @returns {Promise<{body:Buffer, contentType:string}|null>} null = no photo */
    async get(hex, size) {
      const key = `${hex}|${size}`;
      if (isKnownMiss(key)) return null;
      const { value } = await cache.get(key, () =>
        pool(async () => {
          const r = await resolve(hex, size);
          if (r.value) return r;
          rememberMiss(key, r.ttlMs);
          return { value: null, ttlMs: 0 }; // never occupies a slot in the photo cache
        }),
      );
      return value;
    },
    isAllowedUrl: (raw) => checkUrl(raw) !== null,
    close: () => cache.close(),
  };
}

module.exports = { createPhotoService, sniffImage };
