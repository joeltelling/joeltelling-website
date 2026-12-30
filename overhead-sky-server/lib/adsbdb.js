'use strict';

const { AsyncCache } = require('./cache');
const { isOk, statusError } = require('./http');
const { num, str } = require('./normalize');
const { createLimiter } = require('./util');
const { TokenBucket } = require('./throttle');

/**
 * adsbdb.com client (callsign -> route, ICAO24 -> airframe info), cached and coalesced.
 * Only this server talks to adsbdb; clients never see its raw responses.
 *
 *   callsign(cs) -> Route | null     (null = adsbdb does not know it)
 *   aircraft(hex) -> AircraftRecord | null
 * Both THROW UpstreamError on upstream trouble; errors are never cached.
 *
 * Load protection (all callers share one adsbdb): a global token bucket caps the lookup RATE,
 * a bounded queue caps how much work can pile up, and a lookup whose requester has gone away
 * (AbortSignal) is dropped while still queued. Overload shows up as UpstreamError('busy').
 */
function createAdsbdb({ config, http, health }) {
  const base = config.bases.adsbdb;
  const limit = createLimiter(config.adsbdb.concurrency, { maxQueue: config.adsbdb.maxQueue });
  const bucket = new TokenBucket(config.adsbdb.ratePerS, config.adsbdb.burst);
  const routeCache = new AsyncCache({ maxEntries: config.adsbdb.maxEntries });
  const aircraftCache = new AsyncCache({ maxEntries: config.adsbdb.maxEntries });

  /** GET a v0 endpoint. Returns the `response` object, or null for "unknown". */
  async function fetchResponse(path, signal) {
    let res;
    try {
      await bucket.acquire(config.adsbdb.maxWaitMs); // reserve a rate slot first: FIFO, fails fast when overloaded
      res = await limit(() => http.getJson(`${base}${path}`), { signal });
    } catch (err) {
      if (err.kind !== 'busy') health.fail('adsbdb', err.message); // our own overload says nothing about adsbdb
      throw err;
    }
    const { status, json } = res;
    if (status === 404 || status === 400) {
      health.ok('adsbdb'); // a clean "unknown" is a healthy answer
      return null;
    }
    if (!isOk(status)) {
      health.fail('adsbdb', `status ${status}`);
      throw statusError(res);
    }
    health.ok('adsbdb');
    // Unknown entities come back as {"response":"unknown callsign"} (a string).
    return json && typeof json.response === 'object' ? json.response : null;
  }

  function airport(o) {
    if (!o || typeof o !== 'object') return null;
    const lat = num(o.latitude);
    const lon = num(o.longitude);
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return {
      icao: str(o.icao_code, 8),
      iata: str(o.iata_code, 8),
      name: str(o.name, 120),
      city: str(o.municipality, 80),
      country: str(o.country_name, 80),
      lat,
      lon,
    };
  }

  function route(response) {
    const fr = response && response.flightroute;
    if (!fr || typeof fr !== 'object') return null;
    const origin = airport(fr.origin);
    const destination = airport(fr.destination);
    if (!origin || !destination) return null;
    return { origin, destination, airline: str(fr.airline && fr.airline.name, 80) };
  }

  function aircraftRecord(hex, response) {
    const a = response && response.aircraft;
    if (!a || typeof a !== 'object') return null;
    return {
      info: {
        hex,
        reg: str(a.registration, 16),
        type: str(a.type, 80),
        icaoType: str(a.icao_type, 8),
        manufacturer: str(a.manufacturer, 80),
        owner: str(a.registered_owner, 120),
        ownerCountry: str(a.registered_owner_country_name, 80),
        hasPhoto: typeof a.url_photo === 'string' && a.url_photo !== '',
      },
      // Internal only (never sent to clients): candidate image URLs, validated before any fetch.
      photoUrl: typeof a.url_photo === 'string' ? a.url_photo : '',
      thumbUrl: typeof a.url_photo_thumbnail === 'string' ? a.url_photo_thumbnail : '',
    };
  }

  return {
    /** Would callsign(cs) have to call adsbdb (not cached, not already in flight)? */
    needsLookup: (callsign) => routeCache.needsLoad(callsign),
    /**
     * @param {string} callsign already validated + upper-cased
     * @param {{signal?: AbortSignal}} [opts] abort = requester gone: a still-queued lookup is dropped
     */
    async callsign(callsign, { signal } = {}) {
      const { value } = await routeCache.get(callsign, async () => {
        const r = route(await fetchResponse(`/v0/callsign/${encodeURIComponent(callsign)}`, signal));
        return { value: r, ttlMs: r ? config.routes.hitTtlMs : config.routes.missTtlMs };
      });
      return value;
    },
    /** @param {string} hex 6 lowercase hex chars */
    async aircraft(hex) {
      const { value } = await aircraftCache.get(hex, async () => {
        const r = aircraftRecord(hex, await fetchResponse(`/v0/aircraft/${hex.toUpperCase()}`));
        return { value: r, ttlMs: r ? config.info.hitTtlMs : config.info.missTtlMs };
      });
      return value;
    },
    close() {
      routeCache.close();
      aircraftCache.close();
    },
  };
}

module.exports = { createAdsbdb };
