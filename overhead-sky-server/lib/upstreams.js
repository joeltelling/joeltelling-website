'use strict';

const { UpstreamError } = require('./errors');
const { isOk, statusError } = require('./http');
const { circleBBoxes } = require('./geo');
const { normalizeAdsb, normalizeOpenSky, normalizeAll } = require('./normalize');
const { TokenBucket } = require('./throttle');

/**
 * Live-traffic upstream adapters, in fail-over order. Each adapter exposes
 *   { name, bucket, query({lat, lon, radiusNm}) -> Promise<NormalizedAircraft[]> }
 * and throws UpstreamError on any failure. `bucket` is the adapter's own rate limit
 * (null = none beyond the global one).
 */
function createAircraftUpstreams({ config, http }) {
  const { bases, throttle } = config;
  const cap = config.aircraft;
  // Upstreams are untrusted: bound body size and record count so a hostile or broken feed
  // cannot bloat memory or block the event loop while we filter and re-serialise it.
  const getJson = (url) => http.getJson(url, { maxBytes: cap.maxBytes });
  const limitRecords = (list) => (list.length > cap.maxPerTile ? list.slice(0, cap.maxPerTile) : list);
  const fmt = (v) => Number(v.toFixed(4)); // 4 decimals ~ 11 m; keeps URLs short and cache-friendly

  /** adsb.lol and adsb.fi share the readsb JSON shape ({ac:[]} / {aircraft:[]}). */
  async function readsbQuery(url) {
    const res = await getJson(url);
    if (!isOk(res.status)) throw statusError(res);
    const { json } = res;
    const list = json && (Array.isArray(json.ac) ? json.ac : Array.isArray(json.aircraft) ? json.aircraft : null);
    if (!list) throw new UpstreamError('parse');
    return normalizeAll(limitRecords(list), normalizeAdsb);
  }

  const adsbLol = {
    name: 'adsb.lol',
    bucket: null,
    query: ({ lat, lon, radiusNm }) => readsbQuery(`${bases.adsblol}/v2/point/${fmt(lat)}/${fmt(lon)}/${radiusNm}`),
  };

  const adsbFi = {
    name: 'adsb.fi',
    bucket: new TokenBucket(throttle.adsbfiRatePerS, 1),
    query: ({ lat, lon, radiusNm }) => readsbQuery(`${bases.adsbfi}/api/v2/lat/${fmt(lat)}/lon/${fmt(lon)}/dist/${radiusNm}`),
  };

  const openSky = {
    name: 'opensky',
    bucket: new TokenBucket(throttle.openskyRatePerS, 2),
    async query({ lat, lon, radiusNm }) {
      const out = [];
      // OpenSky only does bounding boxes; a circle that crosses the antimeridian needs two.
      for (const b of circleBBoxes(lat, lon, radiusNm)) {
        const url =
          `${bases.opensky}/api/states/all?lamin=${fmt(b.lamin)}&lomin=${fmt(b.lomin)}` +
          `&lamax=${fmt(b.lamax)}&lomax=${fmt(b.lomax)}&extended=1`;
        const res = await getJson(url);
        if (!isOk(res.status)) throw statusError(res);
        const { json } = res;
        if (!json || typeof json !== 'object' || !('states' in json) || (json.states !== null && !Array.isArray(json.states))) {
          throw new UpstreamError('parse');
        }
        const nowS = typeof json.time === 'number' ? json.time : Date.now() / 1000;
        out.push(...normalizeAll(limitRecords(json.states || []), (s) => normalizeOpenSky(s, nowS)));
      }
      return out;
    },
  };

  return cap.openskyEnabled ? [adsbLol, adsbFi, openSky] : [adsbLol, adsbFi];
}

module.exports = { createAircraftUpstreams };
