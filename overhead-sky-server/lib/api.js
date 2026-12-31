'use strict';

const { HttpError, UpstreamError } = require('./errors');
const { settleWithin } = require('./util');
const { toWire } = require('./routes');
const V = require('./validate');
// The one snapping function of browser and server (public/canon.js; the generated Vercel bundle carries a copy at ../public/canon.js).
const Canon = require('../public/canon.js');

/**
 * HTTP handlers for /api/*. Each handler is `(ctx) => Promise<{status?, body?, headers?, raw?}>`
 * or throws HttpError; server.js turns the result into a response.
 *
 *   ctx = { req, url (URL), params: string[] (regex captures), client (rate-limit key),
 *           signal (AbortSignal, fires when the client disconnects before the answer is sent) }
 *
 * Upstream failures are mapped to generic client messages — raw upstream text never leaks.
 */
/**
 * Place search is the one endpoint whose answer is the same for everybody and almost never changes, so the CDN in
 * front (Vercel) may keep it: a day fresh, a week stale-while-revalidate, an hour in the browser. Only non-empty
 * successes get that; an empty result might just be a typo or a transient Nominatim hiccup, so it is kept for a
 * minute only. Errors (4xx / 5xx / 429) go through sendError() which sends "no-store".
 * The per-client rate limit still runs first, so only requests that reach the function are counted.
 */
const GEOCODE_CACHE_HIT = 'public, s-maxage=86400, stale-while-revalidate=604800, max-age=3600';
const GEOCODE_CACHE_EMPTY = 'public, s-maxage=60, max-age=60';

/**
 * Cache-Control of a successful /api/aircraft answer.
 *   canonical URL, complete and fresh   public, s-maxage=N, stale-while-revalidate=M, max-age=0
 *       N = what is left of this answer's lifetime (15 s when it was just fetched, 12 s for an empty one), at least 1, so
 *       a CDN in front of the memory cache never holds data longer than the server itself would; the browser keeps
 *       nothing (max-age=0). M = config.aircraft.cdnSwrS, 0 by default (see lib/config.js).
 *   anything else (non-canonical URL, partial, stale)   no-store
 * Errors, 4xx, 429 and 5xx never get here: sendError() says "no-store".
 */
function aircraftCacheControl({ canonical, flags, ttlLeftMs, swrS }) {
  if (!canonical || flags.partial || flags.stale) return 'no-store';
  const sMaxAge = Math.max(1, Math.ceil(ttlLeftMs / 1000));
  return `public, s-maxage=${sMaxAge}, stale-while-revalidate=${swrS}, max-age=0`;
}

function createApi({ config, aircraft, adsbdb, routeService, photo, geocoder, health, limiter = null, startedAt = Date.now() }) {
  /** Map an upstream failure to the HttpError the client sees. */
  function upstreamFailure(err, what) {
    if (err instanceof UpstreamError && err.kind === 'limited') {
      // This client's own upstream budget is used up: say so (429), do not queue it silently.
      const retry = Math.max(1, Math.ceil((err.retryAfterMs || 0) / 1000));
      return new HttpError(429, 'Too many requests', { 'Retry-After': String(retry) });
    }
    if (err instanceof UpstreamError && err.kind === 'busy') {
      return new HttpError(503, `${what} is busy, retry shortly`, { 'Retry-After': '2' });
    }
    return new HttpError(502, `${what} is temporarily unavailable`);
  }

  return {
    async health() {
      // `now` lets a browser measure its clock offset from an answer a CDN never caches (see Fleet.syncClock).
      return { body: { ok: true, now: Date.now(), uptimeS: Math.round((Date.now() - startedAt) / 1000), upstreams: health.snapshot() } };
    },

    /**
     * GET /api/aircraft?lat=&lon=&radiusNm=
     * The circle is snapped (Canon.snapCircle) and the answer describes the circle actually served (center, radiusNm),
     * which contains the requested one and may be bigger. Caching (see aircraftCacheControl): only a request whose
     * query string is ALREADY the canonical one may be kept by a CDN, so one-off URLs can never fill it.
     */
    async aircraft({ url, client }) {
      const q = V.parseAircraftQuery(url.searchParams, config.aircraft);
      if (q.error) throw new HttpError(400, q.error);
      const snapped = Canon.snapCircle(q.lat, q.lon, q.radiusNm);
      const canonical = url.search === `?${Canon.queryString(snapped)}`;
      let result;
      try {
        result = await aircraft.get({ lat: snapped.lat, lon: snapped.lon, radiusNm: snapped.radiusNm, client });
      } catch (err) {
        throw upstreamFailure(err, 'Flight data');
      }
      // Field order follows SPEC §2. `now` is the DATA time (when the upstream answer was fetched): a cached copy keeps it.
      const { now, source, center, radiusNm, count, aircraft: list, ttlLeftMs, ...flags } = result;
      return {
        body: { now, source, center, radiusNm, clamped: q.clamped, count, aircraft: list, ...flags },
        headers: { 'Cache-Control': aircraftCacheControl({ canonical, flags, ttlLeftMs, swrS: config.aircraft.cdnSwrS }) },
      };
    },

    /**
     * GET /api/routes?callsigns=A,B[&recheck=B][&v=2]
     *   -> { routes: { CS: route | null }, info: { CS: {status, cls, reason, sources} }, errors: [CS], pending: [CS] }
     * routes[CS] is null when there is no route; info[CS] says why (see lib/routes.js). A callsign missing from info is
     * unresolved: `pending` = still being looked up (the lookup continues in the background, ask again shortly),
     * `errors` = the lookup failed (retry later). `recheck` = callsigns for which the client found no fitting leg in the
     * schedule data and wants the secondary source (adsbdb) consulted too. Clients that do not send v=2 (the first
     * deployed front-end) get pending[] also folded into errors[], the only "retry" signal they know.
     */
    async routes({ url, client, signal }) {
      const raw = url.searchParams.get('callsigns');
      if (raw === null) throw new HttpError(400, 'callsigns parameter is required');
      const callsigns = V.parseCallsigns(raw, config.routes.maxCallsigns);
      const recheck = new Set(V.parseCallsigns(url.searchParams.get('recheck') || '', config.routes.maxCallsigns));
      const modern = url.searchParams.get('v') === '2';

      // Charge the client for the upstream lookups it actually causes (cached ones are free), so a
      // few requests of 40 fresh callsigns cannot flood the shared upstream queues.
      if (limiter) {
        // a re-check asks the second source as well (up to two upstream calls), so it costs double
        const fresh = callsigns.reduce((n, cs) => n + (routeService.needsLookup(cs, recheck.has(cs)) ? (recheck.has(cs) ? 2 : 1) : 0), 0);
        const verdict = fresh > 0 ? limiter.check(client, 'lookups', fresh) : { ok: true };
        if (!verdict.ok) throw new HttpError(429, 'Too many requests', { 'Retry-After': String(verdict.retryAfterS) });
      }

      // One batch deadline: callsigns still unresolved when it passes are listed in pending[] and keep running, so the
      // next poll finds them cached instead of the whole response being held for the slowest lookup.
      const settled = await settleWithin(
        callsigns.map((cs) => routeService.resolve(cs, { signal, recheck: recheck.has(cs) })),
        config.routes.deadlineMs,
      );
      const routes = {};
      const info = {};
      const errors = [];
      const pending = [];
      callsigns.forEach((cs, i) => {
        const o = settled[i];
        routes[cs] = null;
        if (o.status === 'ok') {
          const wire = toWire(o.value);
          routes[cs] = wire.route;
          info[cs] = wire.info;
        } else if (o.status === 'pending') {
          pending.push(cs);
        } else {
          errors.push(cs); // upstream error: nothing cached, retried on the next request
        }
      });
      return { body: { routes, info, errors: modern ? errors : errors.concat(pending), pending } };
    },

    async aircraftInfo({ params }) {
      const hex = V.parseHex(decode(params[0]));
      if (!hex) throw new HttpError(400, 'hex must be 6 hexadecimal characters');
      let rec;
      try {
        rec = await adsbdb.aircraft(hex);
      } catch (err) {
        throw upstreamFailure(err, 'Aircraft database');
      }
      if (!rec) throw new HttpError(404, 'Unknown aircraft');
      return { body: rec.info, headers: { 'Cache-Control': 'public, max-age=3600' } };
    },

    async photo({ url, params }) {
      const hex = V.parseHex(decode(params[0]));
      if (!hex) throw new HttpError(400, 'hex must be 6 hexadecimal characters');
      const size = url.searchParams.get('size') ?? 'thumb';
      if (size !== 'thumb' && size !== 'full') throw new HttpError(400, 'size must be thumb or full');
      let img;
      try {
        img = await photo.get(hex, size);
      } catch (err) {
        throw upstreamFailure(err, 'Photo service');
      }
      if (!img) throw new HttpError(404, 'No photo available');
      return {
        raw: img.body,
        headers: { 'Content-Type': img.contentType, 'Cache-Control': 'public, max-age=86400' },
      };
    },

    async geocode({ url, client }) {
      const q = V.parseGeocodeQuery(url.searchParams.get('q'));
      if (!q) throw new HttpError(400, 'q must be 2 to 120 characters');
      try {
        const results = await geocoder.search(q, { client });
        return { body: { results }, headers: { 'Cache-Control': results.length ? GEOCODE_CACHE_HIT : GEOCODE_CACHE_EMPTY } };
      } catch (err) {
        if (err instanceof UpstreamError && (err.kind === 'busy' || err.kind === 'limited')) {
          throw new HttpError(429, 'Search is busy, retry shortly', { 'Retry-After': '3' });
        }
        throw upstreamFailure(err, 'Place search');
      }
    },
  };
}

function decode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return '';
  }
}

module.exports = { createApi, aircraftCacheControl, GEOCODE_CACHE_HIT, GEOCODE_CACHE_EMPTY };
