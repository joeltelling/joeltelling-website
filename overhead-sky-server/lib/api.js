'use strict';

const { HttpError, UpstreamError } = require('./errors');
const { withDeadline } = require('./util');
const V = require('./validate');

/**
 * HTTP handlers for /api/*. Each handler is `(ctx) => Promise<{status?, body?, headers?, raw?}>`
 * or throws HttpError; server.js turns the result into a response.
 *
 *   ctx = { req, url (URL), params: string[] (regex captures), client (rate-limit key),
 *           signal (AbortSignal, fires when the client disconnects before the answer is sent) }
 *
 * Upstream failures are mapped to generic client messages — raw upstream text never leaks.
 */
function createApi({ config, aircraft, adsbdb, photo, geocoder, health, limiter = null, startedAt = Date.now() }) {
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
      return { body: { ok: true, uptimeS: Math.round((Date.now() - startedAt) / 1000), upstreams: health.snapshot() } };
    },

    async aircraft({ url, client }) {
      const q = V.parseAircraftQuery(url.searchParams, config.aircraft);
      if (q.error) throw new HttpError(400, q.error);
      let result;
      try {
        result = await aircraft.get({ ...q, client });
      } catch (err) {
        throw upstreamFailure(err, 'Flight data');
      }
      // Field order follows SPEC §2.
      const { now, source, center, radiusNm, count, aircraft: list, ...flags } = result;
      return { body: { now, source, center, radiusNm, clamped: q.clamped, count, aircraft: list, ...flags } };
    },

    async routes({ url, client, signal }) {
      const raw = url.searchParams.get('callsigns');
      if (raw === null) throw new HttpError(400, 'callsigns parameter is required');
      const callsigns = V.parseCallsigns(raw, config.routes.maxCallsigns);

      // Charge the client for the adsbdb lookups it actually causes (cached ones are free), so a
      // few requests of 40 fresh callsigns cannot flood the shared adsbdb queue.
      if (limiter) {
        const fresh = callsigns.filter((cs) => adsbdb.needsLookup(cs)).length;
        const verdict = fresh > 0 ? limiter.check(client, 'lookups', fresh) : { ok: true };
        if (!verdict.ok) throw new HttpError(429, 'Too many requests', { 'Retry-After': String(verdict.retryAfterS) });
      }

      // One overall deadline: callsigns still unresolved when it passes come back as null +
      // errors[] (retried on the next poll) instead of holding the response for a minute.
      const FAILED = Symbol('failed');
      const results = await Promise.all(
        callsigns.map((cs) => withDeadline(adsbdb.callsign(cs, { signal }), config.routes.deadlineMs, FAILED)),
      );
      const routes = {};
      const errors = [];
      callsigns.forEach((cs, i) => {
        routes[cs] = results[i] === FAILED ? null : results[i]; // upstream error -> null now, retried on the next request
        if (results[i] === FAILED) errors.push(cs);
      });
      return { body: { routes, errors } };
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
        return { body: { results: await geocoder.search(q, { client }) }, headers: { 'Cache-Control': 'public, max-age=3600' } };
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

module.exports = { createApi };
