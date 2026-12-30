'use strict';

const { AsyncCache } = require('./cache');
const { UpstreamError } = require('./errors');
const { haversineM, planTiles, NM } = require('./geo');
const { mapLimit } = require('./util');
const { TokenBucket } = require('./throttle');

/**
 * Live aircraft service: cache + coalescing + tiling + upstream fail-over.
 *
 * Request flow for get({lat, lon, radiusNm}):
 *  1. Quantise to a cache key. The centre snaps to a 0.05 degree grid and the radius is
 *     enlarged by the snap distance and rounded UP to a multiple of 10 nm, so the cached
 *     circle is always a superset of the requested one. The result is filtered back to
 *     the exact requested circle with haversine before it is returned.
 *  2. AsyncCache: fresh hit (TTL 2.5 s) -> done; otherwise ONE upstream fetch is shared by
 *     all concurrent callers; if it fails an expired entry (<= 30 s old) is served stale.
 *  3. A fetch covers the circle with 1 (<= 250 nm) or up to 7 tiles; each tile is a point
 *     query with fail-over adsb.lol -> adsb.fi -> OpenSky, gated by a global token bucket.
 */
function createAircraftService({ config, upstreams, health, limiter = null, log = () => {}, now = Date.now }) {
  const cfg = config.aircraft;
  const globalBucket = new TokenBucket(config.throttle.globalRatePerS, config.throttle.globalBurst, now);
  const cooldownUntil = new Map(); // upstream name -> epoch ms until which it is tried last
  const cache = new AsyncCache({ maxEntries: cfg.maxEntries, retainMs: cfg.staleMs, now });

  /** Upstreams to try, in order. Ones that failed recently go to the back (not out) so that a
   *  total outage still probes everything. Without any recent failure this is the plain order. */
  function candidateOrder() {
    const t = now();
    const healthy = [];
    const cooling = [];
    for (const u of upstreams) (cooldownUntil.get(u.name) > t ? cooling : healthy).push(u);
    return [...healthy, ...cooling];
  }

  /**
   * One point query (<= 250 nm) with fail-over. Resolves { source, aircraft }.
   *
   * Each attempt needs the upstream's own bucket (if any) and then a global token. A busy
   * per-upstream bucket only skips THAT upstream (the next one may well answer); the global
   * bucket being busy means we are saturated overall, so the tile fails with 'busy'.
   */
  async function queryPoint(tile, deadline) {
    let lastErr = null;
    let skippedBusy = false;
    const order = candidateOrder();
    for (let i = 0; i < order.length; i++) {
      const up = order[i];
      if (now() >= deadline) break;
      try {
        if (up.bucket) {
          // Do not queue long on a throttled backup while another upstream is still untried.
          const maxWait = i < order.length - 1 ? config.throttle.fallbackMaxWaitMs : config.throttle.maxWaitMs;
          try {
            await up.bucket.acquire(maxWait);
          } catch (err) {
            if (err instanceof UpstreamError && err.kind === 'busy') {
              skippedBusy = true;
              continue;
            }
            throw err;
          }
        }
        await globalBucket.acquire(config.throttle.maxWaitMs);
        const aircraft = await up.query(tile);
        health.ok(up.name);
        cooldownUntil.delete(up.name);
        return { source: up.name, aircraft };
      } catch (err) {
        if (err instanceof UpstreamError && err.kind === 'busy') throw err; // our own throttle, not the upstream's fault
        const msg = err instanceof UpstreamError ? err.message : 'internal';
        health.fail(up.name, msg);
        // Honour Retry-After (adsb.lol answers 429 with one) but never cool down for less than the default.
        cooldownUntil.set(up.name, now() + Math.max(cfg.cooldownMs, (err && err.retryAfterMs) || 0));
        log(`[upstream] ${up.name} failed: ${msg}`);
        lastErr = err instanceof UpstreamError ? err : new UpstreamError('unavailable');
      }
    }
    // Throttled upstreams were skipped: that is our own load shedding, retrying shortly is the right advice.
    throw skippedBusy ? new UpstreamError('busy') : lastErr || new UpstreamError('unavailable');
  }

  /** Fetch + merge all tiles of a plan. Partial success is success; total failure throws. */
  async function load(plan) {
    const deadline = now() + cfg.deadlineMs;
    const results = await mapLimit(plan.tiles, cfg.tileConcurrency, (tile) => queryPoint(tile, deadline));
    const good = results.filter((r) => r.ok).map((r) => r.value);
    if (good.length === 0) {
      const errs = results.map((r) => r.error);
      throw errs.find((e) => e && e.kind === 'busy') || errs[0] || new UpstreamError('unavailable');
    }

    // Merge + dedupe by hex, keeping the freshest position (smallest posAgeS).
    const byHex = new Map();
    for (const { aircraft } of good) {
      for (const ac of aircraft) {
        const prev = byHex.get(ac.hex);
        if (!prev || ac.posAgeS < prev.posAgeS) byHex.set(ac.hex, ac);
      }
    }
    // Report the upstream that answered most tiles (ties: first).
    const votes = new Map();
    for (const { source } of good) votes.set(source, (votes.get(source) || 0) + 1);
    const source = [...votes].sort((a, b) => b[1] - a[1])[0][0];

    // Hostile/buggy feeds: never keep (and re-serialise) an unbounded number of records.
    const merged = [...byHex.values()];
    if (merged.length > cfg.maxTotal) merged.length = cfg.maxTotal;

    return { aircraft: merged, source, partial: good.length < plan.tiles.length };
  }

  /** Cache key + the (superset) circle that will actually be fetched. */
  function makePlan(lat, lon, radiusNm) {
    const snap = (v, max) => Math.max(-max, Math.min(max, Number((Math.round(v / cfg.quantDeg) * cfg.quantDeg).toFixed(4))));
    const qLat = snap(lat, 90);
    const qLon = snap(lon, 180);
    const shiftNm = haversineM(lat, lon, qLat, qLon) / NM;
    const qRadius = Math.ceil((radiusNm + shiftNm + 1e-6) / cfg.radiusStepNm) * cfg.radiusStepNm;
    const key = `${qLat.toFixed(2)},${qLon.toFixed(2)},${qRadius}`;
    // For huge circles the 7-tile covering can only reach 2 * tileMax; the last few nm of the
    // snap margin at the very rim of a 500 nm request may then be missed (documented limit).
    const tiles = planTiles(qLat, qLon, Math.min(qRadius, 2 * cfg.tileMaxNm), cfg.tileMaxNm);
    return { key, tiles };
  }

  /**
   * Per-client fairness for upstream fetches. A 500 nm request fans out to 7 tile calls, so
   * counting requests would let one client burn the whole shared upstream budget: charge the
   * client's tile budget per tile instead, and cap how many fetches it may have in flight (each
   * one reserves global slots in advance). Throws UpstreamError('limited') when exceeded.
   * Returns a function that must be called when the fetch has finished.
   */
  const inflightByClient = new Map();
  function admit(client, tiles) {
    if (client === undefined || client === null) return null;
    const running = inflightByClient.get(client) || 0;
    if (running >= cfg.maxInflightPerClient) throw new UpstreamError('limited', 0, 2000);
    if (limiter) {
      const verdict = limiter.check(client, 'tiles', tiles);
      if (!verdict.ok) throw new UpstreamError('limited', 0, verdict.retryAfterS * 1000);
    }
    inflightByClient.set(client, running + 1);
    return () => {
      const n = (inflightByClient.get(client) || 1) - 1;
      if (n > 0) inflightByClient.set(client, n);
      else inflightByClient.delete(client);
    };
  }

  /**
   * @returns {Promise<{now, source, center, radiusNm, count, aircraft, partial?, stale?}>}
   * Throws UpstreamError when no upstream could answer and nothing stale is available.
   */
  async function get({ lat, lon, radiusNm, client }) {
    const plan = makePlan(lat, lon, radiusNm);
    // Only the caller that actually starts an upstream fetch pays for it (cache hits and
    // callers joining an in-flight fetch are free), so polling a cached view never runs dry.
    const release = cache.needsLoad(plan.key) ? admit(client, plan.tiles.length) : null;
    let res;
    try {
      res = await cache.get(plan.key, async () => ({
        value: await load(plan),
        ttlMs: cfg.ttlMs,
      }));
    } finally {
      if (release) release();
    }
    const { value, fetchedAt, stale } = res;

    const maxM = radiusNm * NM;
    const aircraft = value.aircraft.filter((ac) => haversineM(lat, lon, ac.lat, ac.lon) <= maxM);
    const out = { now: fetchedAt, source: value.source, center: { lat, lon }, radiusNm, count: aircraft.length, aircraft };
    if (value.partial) out.partial = true;
    if (stale) out.stale = true;
    return out;
  }

  return { get, makePlan, close: () => cache.close() };
}

module.exports = { createAircraftService };
