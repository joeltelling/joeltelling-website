'use strict';

const { UpstreamError } = require('./errors');

/**
 * Minimal outbound HTTP client on top of built-in fetch.
 *
 * Every call: generic User-Agent only (no cookies, no client headers/IPs are ever
 * forwarded), hard timeout covering headers AND body, and a response size cap.
 * Failures are reduced to sanitised UpstreamError kinds.
 */
function createHttp({ userAgent, defaultTimeoutMs }) {
  async function readBody(res, maxBytes) {
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
      res.body?.cancel().catch(() => {});
      throw new UpstreamError('size');
    }
    if (!res.body) return Buffer.alloc(0);
    const chunks = [];
    let total = 0;
    try {
      for await (const chunk of res.body) {
        total += chunk.length;
        if (total > maxBytes) throw new UpstreamError('size');
        chunks.push(chunk);
      }
    } catch (err) {
      if (err instanceof UpstreamError) throw err;
      throw classify(err);
    }
    return Buffer.concat(chunks, total);
  }

  function classify(err) {
    if (err instanceof UpstreamError) return err;
    const name = err && (err.name || err.cause?.name);
    if (name === 'TimeoutError' || name === 'AbortError') return new UpstreamError('timeout');
    return new UpstreamError('network');
  }

  /**
   * GET `url`; resolves { status, headers, body:Buffer } for ANY HTTP status
   * (callers decide what a 404 means). Throws UpstreamError on timeout/network/size.
   * Redirects are NEVER followed implicitly (a compromised upstream could otherwise bounce the
   * server to an internal host): a 3xx is returned as-is with its body discarded, so callers see a
   * non-2xx status. Only the photo fetcher follows redirects, manually, against its allow-list.
   */
  async function get(url, { headers = {}, timeoutMs = defaultTimeoutMs, maxBytes = 25 * 1024 * 1024, redirect = 'manual' } = {}) {
    if (timeoutMs <= 0) throw new UpstreamError('timeout');
    let res;
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      res = await fetch(url, { method: 'GET', redirect, signal, headers: { 'User-Agent': userAgent, ...headers } });
    } catch (err) {
      throw classify(err);
    }
    if (res.status >= 300 && res.status < 400) {
      res.body?.cancel().catch(() => {});
      return { status: res.status, headers: res.headers, body: Buffer.alloc(0) };
    }
    const body = await readBody(res, maxBytes);
    return { status: res.status, headers: res.headers, body };
  }

  /** GET and parse JSON. A 2xx with an unparsable body throws kind 'parse'; other statuses return json:null on parse failure. */
  async function getJson(url, opts = {}) {
    const res = await get(url, { ...opts, headers: { Accept: 'application/json', ...(opts.headers || {}) } });
    let json = null;
    try {
      json = JSON.parse(res.body.toString('utf8'));
    } catch {
      if (res.status >= 200 && res.status < 300) throw new UpstreamError('parse');
    }
    return { status: res.status, json, headers: res.headers };
  }

  async function getText(url, opts = {}) {
    const res = await get(url, opts);
    return { status: res.status, text: res.body.toString('utf8') };
  }

  return { get, getJson, getText };
}

const isOk = (status) => status >= 200 && status < 300;

/** UpstreamError('status') for a non-2xx response, carrying any Retry-After (seconds form, capped at 60 s). */
function statusError(res) {
  const secs = Number(res.headers && res.headers.get('retry-after'));
  const retryAfterMs = Number.isFinite(secs) && secs > 0 ? Math.min(secs, 60) * 1000 : 0;
  return new UpstreamError('status', res.status, retryAfterMs);
}

module.exports = { createHttp, isOk, statusError };
