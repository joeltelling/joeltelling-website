'use strict';

const { AsyncCache } = require('./cache');
const { UpstreamError } = require('./errors');
const { isOk } = require('./http');
const { num, str } = require('./normalize');
const { SpacedQueue } = require('./throttle');

/**
 * Place search through Nominatim, following its usage policy: identifying UA (generic),
 * at most one request per second (serial queue with >= minGapMs between calls), and
 * aggressive caching (24 h) with coalescing of identical queries.
 */
function createGeocoder({ config, http, health }) {
  const cfg = config.geocode;
  const queue = new SpacedQueue({ minGapMs: cfg.minGapMs, maxQueue: cfg.maxQueue, maxPerOwner: cfg.maxQueuePerClient });
  const cache = new AsyncCache({ maxEntries: cfg.maxEntries });

  async function callUpstream(q) {
    const url = `${config.bases.nominatim}/search?format=jsonv2&limit=6&addressdetails=0&q=${encodeURIComponent(q)}`;
    let res;
    try {
      res = await http.getJson(url, { headers: { 'Accept-Language': 'en' }, timeoutMs: cfg.timeoutMs, maxBytes: 2 * 1024 * 1024 });
    } catch (err) {
      health.fail('nominatim', err.message);
      throw err;
    }
    if (!isOk(res.status) || !Array.isArray(res.json)) {
      health.fail('nominatim', res.status && !isOk(res.status) ? `status ${res.status}` : 'parse');
      throw new UpstreamError(isOk(res.status) ? 'parse' : 'status', isOk(res.status) ? 0 : res.status);
    }
    health.ok('nominatim');
    const results = [];
    for (const r of res.json) {
      const lat = num(r && r.lat);
      const lon = num(r && r.lon);
      if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      const name = str(r.display_name || r.name, 200);
      if (name) results.push({ name, lat, lon });
      if (results.length >= 6) break;
    }
    return results;
  }

  return {
    /** @param {string} q already validated; resolves [{name, lat, lon}]
     *  @param {{client?: string}} [opts] queue places are limited per client */
    async search(q, { client } = {}) {
      const key = q.toLowerCase();
      const { value } = await cache.get(key, async () => ({
        value: await queue.run(() => callUpstream(q), client),
        ttlMs: cfg.ttlMs,
      }));
      return value;
    },
    close: () => cache.close(),
  };
}

module.exports = { createGeocoder };
