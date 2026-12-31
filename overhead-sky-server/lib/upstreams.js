'use strict';

const { UpstreamError } = require('./errors');
const { isOk, statusError } = require('./http');
const { circleBBoxes } = require('./geo');
const { normalizeAdsb, normalizeOpenSky, normalizeAll } = require('./normalize');
const { TokenBucket, WindowBudget, Cooldown } = require('./throttle');

/**
 * Live-traffic upstream adapters, in fail-over order. Each adapter exposes
 *   { name, bucket, query({lat, lon, radiusNm}) -> Promise<NormalizedAircraft[]> }
 * and throws UpstreamError on any failure. `bucket` is the adapter's own rate limit
 * (null = none beyond the global one).
 */
function createAircraftUpstreams({ config, http, now = Date.now }) {
  const { bases, throttle } = config;
  const cap = config.aircraft;
  // Upstreams are untrusted: bound body size and record count so a hostile or broken feed
  // cannot bloat memory or block the event loop while we filter and re-serialise it.
  const getJson = (url, extra) => http.getJson(url, { maxBytes: cap.maxBytes, ...extra });
  const limitRecords = (list) => (list.length > cap.maxPerTile ? list.slice(0, cap.maxPerTile) : list);
  const fmt = (v) => Number(v.toFixed(4)); // 4 decimals ~ 11 m; keeps URLs short and cache-friendly

  /** adsb.lol and adsb.fi share the readsb JSON shape ({ac:[]} / {aircraft:[]}). */
  function readsbResult(res) {
    if (!isOk(res.status)) throw statusError(res);
    const { json } = res;
    const list = json && (Array.isArray(json.ac) ? json.ac : Array.isArray(json.aircraft) ? json.aircraft : null);
    if (!list) throw new UpstreamError('parse');
    return normalizeAll(limitRecords(list), normalizeAdsb);
  }
  const readsbQuery = async (url) => readsbResult(await getJson(url));

  // ---- adsb.lol API key -------------------------------------------------------------------------------------------
  // The key goes out as the header "x-api-key" on adsb.lol requests and nowhere else (never in a URL, never to another
  // host: this is the only place that adds it). It is a secret: it is not logged, not in health, not in any error.
  //   401/403 with the key  -> "rejected": ONE redacted warning, keyless for `rejectedRetryMs`, then the key is tried again.
  //   429 with a day-scale Retry-After (or any >= exhaustedMinS) on the KEYED request -> the key's quota is used up: ONE
  //     warning, this request is served keyless right away (the per-IP quota is extra headroom), and the key is not used
  //     again until that Retry-After has passed. If the keyless request is ALSO told to wait that long, adsb.lol is left out
  //     of the order (adsb.fi serves) until the earlier of the two resets, so a spent key is never hammered.
  const lolCfg = config.adsblol;
  const rejected = new Cooldown({ minMs: lolCfg.rejectedRetryMs, maxMs: lolCfg.rejectedRetryMs }, now);
  const keyOut = new Cooldown({ minMs: 1000, maxMs: lolCfg.exhaustedMaxMs }, now);   // the key's own quota is used up
  const ipOut = new Cooldown({ minMs: 1000, maxMs: lolCfg.exhaustedMaxMs }, now);    // the keyless (per-IP) quota is used up
  let warnedKeyOut = false;
  let warnedInvalid = false;
  let warnedRejected = false;
  let warnedInsecure = false;
  const warn = (msg) => (config.log || (() => {}))(`[upstream] adsb.lol: ${msg}`);
  const secureOrLoopback = (() => {
    try {
      const u = new URL(bases.adsblol);
      return u.protocol === 'https:' || ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
    } catch {
      return false;
    }
  })();

  /** The key to send right now, or null (unset, unusable, or paused after a rejection). */
  function lolKey() {
    const { key, invalid } = lolCfg.readKey();
    if (invalid && !warnedInvalid) warn('ADSBLOL_KEY is not usable (visible ASCII, 1-200 characters); ignoring it and sending no key');
    warnedInvalid = invalid;
    if (!key || rejected.remainingMs() > 0 || keyOut.remainingMs() > 0) return null;
    if (!secureOrLoopback) {
      if (!warnedInsecure) warn('ADSBLOL_BASE is not https; not sending the API key');
      warnedInsecure = true;
      return null;
    }
    return key;
  }

  /** Seconds to wait if this reply is a 429 that means "come back in hours" (not a short burst limit), else null. */
  function longWaitS(res) {
    if (res.status !== 429) return null;
    const secs = Number(res.headers && res.headers.get('retry-after'));
    return Number.isFinite(secs) && secs >= lolCfg.exhaustedMinS ? secs : null;
  }

  /** The keyless leg. In a deployment that HAS a key, a long 429 here means the per-IP quota is gone too. */
  async function lolKeyless(url, configured) {
    if (!configured) return readsbQuery(url); // no key anywhere: exactly the old behaviour
    const res = await getJson(url);
    const secs = longWaitS(res);
    if (secs !== null) ipOut.trip(secs * 1000);
    return readsbResult(res);
  }

  async function lolQuery(url) {
    const configured = !!lolCfg.readKey().key;
    const key = lolKey();
    if (!key) return lolKeyless(url, configured);
    const res = await getJson(url, { headers: { 'x-api-key': key } });
    if (res.status === 401 || res.status === 403) {
      rejected.trip();
      if (!warnedRejected) warn(`API key was rejected (HTTP ${res.status}); using keyless requests and retrying the key in ${Math.round(lolCfg.rejectedRetryMs / 60000)} min`);
      warnedRejected = true;
      return lolKeyless(url, configured); // serve this request keyless right away
    }
    warnedRejected = false;
    const secs = longWaitS(res);
    if (secs !== null) {
      keyOut.trip(secs * 1000);
      if (!warnedKeyOut) warn('key quota used up; trying keyless requests, then other sources, until it resets');
      warnedKeyOut = true;
      return lolKeyless(url, configured); // the keyless quota is extra headroom: use it before giving up on adsb.lol
    }
    if (res.status === 200) warnedKeyOut = false;
    return readsbResult(res);
  }

  // ---- the key's call budget ----------------------------------------------------------------------------------------
  // Calls that carry the key are counted against windows below the key's own limits (config.adsblol.budget). It acts as
  // adsb.lol's per-upstream "bucket" in lib/aircraft.js: a full window throws 'busy' and that call goes to adsb.fi. Without
  // a usable key (or while the key is resting after a 401/403 or a spent quota) nothing is counted: those calls are
  // keyless and their per-IP quota is handled by the 429 logic above.
  const budget = new WindowBudget(lolCfg.budget.windows, { now, lowShare: lolCfg.budget.wideShare });
  const keyInUse = () => !!lolCfg.readKey().key && rejected.remainingMs() === 0 && keyOut.remainingMs() === 0 && secureOrLoopback;
  const lolBucket = {
    async acquire(_maxWaitMs, { wide = false } = {}) {
      if (!keyInUse()) return;
      if (!budget.tryTake({ low: wide })) throw new UpstreamError('busy');
    },
  };

  const adsbLol = {
    name: 'adsb.lol',
    bucket: lolBucket,
    budget,
    /** ms during which adsb.lol must not be asked at all (key AND keyless quota both used up); 0 = free to ask. */
    pausedMs: () => {
      if (!lolCfg.readKey().key) return 0; // no key: behaviour is unchanged
      const k = keyOut.remainingMs();
      const i = ipOut.remainingMs();
      return k > 0 && i > 0 ? Math.min(k, i) : 0;
    },
    query: ({ lat, lon, radiusNm }) => lolQuery(`${bases.adsblol}/v2/point/${fmt(lat)}/${fmt(lon)}/${radiusNm}`),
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
