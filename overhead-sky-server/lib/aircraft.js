'use strict';

const { AsyncCache } = require('./cache');
const { UpstreamError } = require('./errors');
const { haversineM, planTiles, NM } = require('./geo');
// ONE snapping function for browser and server: public/canon.js (the generated Vercel bundle carries a copy at ../public/canon.js).
const Canon = require('../public/canon.js');
const { mapLimit } = require('./util');
const { TokenBucket } = require('./throttle');

/**
 * Live aircraft service: cache + coalescing + tiling + upstream fail-over.
 *
 * Request flow for get({lat, lon, radiusNm}):
 *  1. Snap the circle with Canon.snapCircle (public/canon.js, the same function the browser uses): centre on a
 *     0.05 degree grid, radius grown by the worst snap distance and rounded UP a ladder 25..500 nm, so the circle
 *     that is fetched, cached and served always contains the requested one. A canonical request maps to itself.
 *     The served circle (not the requested one) is what the answer is filtered to and what it reports; clients
 *     filter locally to the exact distance they care about.
 *  2. AsyncCache: fresh hit (TTL cfg.ttlMs, 15 s; empty / partial answers shorter) -> done; otherwise ONE upstream
 *     fetch is shared by all concurrent callers; if it fails an expired entry (<= 30 s past its TTL) is served stale.
 *  3. A fetch covers the circle with 1 (<= 250 nm) or up to 7 tiles; each tile is a point
 *     query with fail-over adsb.lol -> adsb.fi -> OpenSky, gated by a global token bucket.
 *  4. "Empty means ask again": some feeds answer a healthy ZERO for a region another feed covers
 *     (adsb.lol for Delhi / Mumbai). When the first healthy source returns no aircraft for a tile, ONE
 *     more healthy source is asked before an empty sky is shown. If it has aircraft, "source X is empty
 *     here" is remembered for that 2-degree cell for `emptyCellTtlMs` (10 min): later polls ask the other
 *     sources first and X goes to the back (re-probed after the TTL). If it is empty too the sky really is
 *     empty and nobody is asked again for `emptyAllTtlMs`. The extra call never waits long for a throttle
 *     (bucket busy = skipped) and never goes to a source that is cooling down after a failure.
 */
function createAircraftService({ config, upstreams, health, limiter = null, log = () => {}, now = Date.now }) {
  const cfg = config.aircraft;
  const globalBucket = new TokenBucket(config.throttle.globalRatePerS, config.throttle.globalBurst, now);
  const cooldownUntil = new Map(); // upstream name -> epoch ms until which it is tried last
  const emptyVerdicts = new Map(); // `${cell}|${upstream}` -> epoch ms until "this upstream answers empty here although others have aircraft"
  const allEmptyUntil = new Map(); // cell -> epoch ms until which every asked upstream agreed the sky is empty (do not ask twice)
  const cache = new AsyncCache({ maxEntries: cfg.maxEntries, retainMs: cfg.staleMs, now });

  /** 2-degree cell of a tile centre; the unit of the "primary is empty here" memory. */
  function cellOf(tile) {
    const size = cfg.emptyCellDeg;
    return `${Math.floor((tile.lat + 90) / size)},${Math.floor((tile.lon + 180) / size)}`;
  }

  function isEmptyHere(cell, name) {
    const k = `${cell}|${name}`;
    const until = emptyVerdicts.get(k);
    if (until === undefined) return false;
    if (now() < until) return true;
    emptyVerdicts.delete(k); // expired: the upstream gets probed again
    return false;
  }

  function rememberEmpty(map, key, ttlMs) {
    map.delete(key);
    map.set(key, now() + ttlMs);
    // bounded: drop expired entries first, then the oldest
    if (map.size > cfg.emptyMemoryMax) {
      const t = now();
      for (const [k, until] of map) if (until <= t) map.delete(k);
      while (map.size > cfg.emptyMemoryMax) map.delete(map.keys().next().value);
    }
  }

  function isAllEmpty(cell) {
    const until = allEmptyUntil.get(cell);
    if (until === undefined) return false;
    if (now() < until) return true;
    allEmptyUntil.delete(cell);
    return false;
  }

  /** Upstreams to try, in order. Ones that failed recently go to the back (not out) so that a
   *  total outage still probes everything; ones known to answer empty for this cell go behind the
   *  healthy others (still ahead of the failing ones). Without any memory this is the plain order. */
  function candidateOrder(cell) {
    const t = now();
    const healthy = [];
    const emptyHere = [];
    const cooling = [];
    for (const u of upstreams) {
      if (u.pausedMs && u.pausedMs() > 0) continue; // told us its quota is gone for hours: leave it alone, others serve
      if (cooldownUntil.get(u.name) > t) cooling.push(u);
      else if (cell !== undefined && isEmptyHere(cell, u.name)) emptyHere.push(u);
      else healthy.push(u);
    }
    return [...healthy, ...emptyHere, ...cooling];
  }

  /**
   * One point query (<= 250 nm) with fail-over. Resolves { source, aircraft }.
   *
   * Each attempt needs the upstream's own bucket (if any) and then a global token. A busy
   * per-upstream bucket only skips THAT upstream (the next one may well answer); the global
   * bucket being busy means we are saturated overall, so the tile fails with 'busy'.
   *
   * An EMPTY answer from the first healthy source is not trusted yet: one more healthy source is asked
   * (see the file comment). That optional second call is best effort: it only runs if the throttles
   * grant it almost at once, and if it fails or is skipped the first (empty) answer stands.
   */
  async function queryPoint(tile, deadline, wide = false) {
    let lastErr = null;
    let skippedBusy = false;
    const cell = cellOf(tile);
    const order = candidateOrder(cell);
    let firstEmpty = null; // { source, aircraft: [] } once the first source said "nothing here"
    const askAgain = isAllEmpty(cell) ? false : cfg.emptyRetry;
    for (let i = 0; i < order.length; i++) {
      const up = order[i];
      if (now() >= deadline) break;
      const extra = firstEmpty !== null;
      if (extra && (cooldownUntil.get(up.name) > now() || isEmptyHere(cell, up.name))) continue; // a failing / known-empty source is no second opinion
      try {
        if (up.bucket) {
          // Do not queue long on a throttled backup while another upstream is still untried.
          const maxWait = extra ? cfg.emptyRetryMaxWaitMs : i < order.length - 1 ? config.throttle.fallbackMaxWaitMs : config.throttle.maxWaitMs;
          try {
            await up.bucket.acquire(maxWait, { wide });
          } catch (err) {
            if (err instanceof UpstreamError && err.kind === 'busy') {
              skippedBusy = true;
              continue;
            }
            throw err;
          }
        }
        await globalBucket.acquire(extra ? cfg.emptyRetryMaxWaitMs : config.throttle.maxWaitMs);
        const aircraft = await up.query(tile);
        health.ok(up.name);
        cooldownUntil.delete(up.name);
        if (aircraft.length > 0) {
          emptyVerdicts.delete(`${cell}|${up.name}`);
          if (extra) {
            // The first source is blind here: remember it so the next polls do not waste the extra call.
            rememberEmpty(emptyVerdicts, `${cell}|${firstEmpty.source}`, cfg.emptyCellTtlMs);
            allEmptyUntil.delete(cell);
          }
          return { source: up.name, aircraft };
        }
        if (extra) {
          // Two independent sources agree: a genuinely empty sky. Report the first, do not ask again for a while.
          rememberEmpty(allEmptyUntil, cell, cfg.emptyAllTtlMs);
          return firstEmpty;
        }
        firstEmpty = { source: up.name, aircraft };
        if (!askAgain) return firstEmpty;
      } catch (err) {
        if (err instanceof UpstreamError && err.kind === 'busy') {
          if (extra) return firstEmpty; // our own throttle: keep the answer we already have
          throw err; // our own throttle, not the upstream's fault
        }
        const msg = err instanceof UpstreamError ? err.message : 'internal';
        health.fail(up.name, msg);
        // Honour Retry-After (adsb.lol answers 429 with one) but never cool down for less than the default.
        cooldownUntil.set(up.name, now() + Math.max(cfg.cooldownMs, (err && err.retryAfterMs) || 0));
        log(`[upstream] ${up.name} failed: ${msg}`);
        if (extra) return firstEmpty; // at most ONE extra call per query: the empty answer stands
        lastErr = err instanceof UpstreamError ? err : new UpstreamError('unavailable');
      }
    }
    if (firstEmpty) return firstEmpty; // nobody could (or may) give a second opinion
    // Throttled upstreams were skipped: that is our own load shedding, retrying shortly is the right advice.
    throw skippedBusy ? new UpstreamError('busy') : lastErr || new UpstreamError('unavailable');
  }

  /** Fetch + merge all tiles of a plan. Partial success is success; total failure throws. */
  async function load(plan) {
    const deadline = now() + cfg.deadlineMs;
    const results = await mapLimit(plan.tiles, cfg.tileConcurrency, (tile) => queryPoint(tile, deadline, plan.tiles.length > 1));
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

  /** Cache key + the circle that will actually be fetched (the snapped one: see the file comment). */
  function makePlan(lat, lon, radiusNm) {
    const c = Canon.snapCircle(lat, lon, radiusNm);
    const key = `${Canon.fmt(c.lat)},${Canon.fmt(c.lon)},${c.radiusNm}`;
    // For huge circles the 7-tile covering can only reach 2 * tileMax; the last few nm of the
    // snap margin at the very rim of a 500 nm request may then be missed (documented limit).
    const tiles = planTiles(c.lat, c.lon, Math.min(c.radiusNm, 2 * cfg.tileMaxNm), cfg.tileMaxNm);
    return { key, tiles, circle: { lat: c.lat, lon: c.lon, radiusNm: c.radiusNm } };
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
      // New cells per minute first (a client walking through distinct cells), then the tile calls they cost.
      for (const [cls, cost] of [['fetches', 1], ['tiles', tiles]]) {
        const verdict = limiter.check(client, cls, cost);
        if (!verdict.ok) throw new UpstreamError('limited', 0, verdict.retryAfterS * 1000);
      }
    }
    inflightByClient.set(client, running + 1);
    return () => {
      const n = (inflightByClient.get(client) || 1) - 1;
      if (n > 0) inflightByClient.set(client, n);
      else inflightByClient.delete(client);
    };
  }

  /**
   * @returns {Promise<{now, source, center, radiusNm, count, aircraft, partial?, stale?, ttlLeftMs}>}
   *   `now` is the DATA time (when the upstream answer was fetched), not the time of this call: a cached answer keeps
   *   its old `now`. center / radiusNm are the circle actually served (the snapped one). `ttlLeftMs` (for lib/api.js
   *   and NOT part of the wire body) is how much longer this very answer may be reused.
   * Throws UpstreamError when no upstream could answer and nothing stale is available.
   */
  async function get({ lat, lon, radiusNm, client }) {
    const plan = makePlan(lat, lon, radiusNm);
    // Only the caller that actually starts an upstream fetch pays for it (cache hits and
    // callers joining an in-flight fetch are free), so polling a cached view never runs dry.
    const release = cache.needsLoad(plan.key) ? admit(client, plan.tiles.length) : null;
    let res;
    try {
      res = await cache.get(plan.key, async () => {
        const value = await load(plan);
        // empty and partial answers are not trusted for the full time (but an empty one is never kept under the
        // 12 s the adsb.lol key budget needs: see lib/config.js)
        // A zoomed-out view (7 tile calls) is kept 4 times longer (cfg.wideTtlMs): see lib/config.js.
        value.ttlMs = plan.tiles.length > 1
          ? Math.min(cfg.wideTtlMs, value.partial ? cfg.widePartialTtlMs : cfg.wideTtlMs)
          : Math.min(cfg.ttlMs, value.partial ? cfg.partialTtlMs : value.aircraft.length === 0 ? cfg.emptyTtlMs : cfg.ttlMs);
        return { value, ttlMs: value.ttlMs };
      });
    } finally {
      if (release) release();
    }
    const { value, fetchedAt, stale } = res;

    const c = plan.circle;
    const maxM = c.radiusNm * NM;
    const aircraft = value.aircraft.filter((ac) => haversineM(c.lat, c.lon, ac.lat, ac.lon) <= maxM);
    const out = { now: fetchedAt, source: value.source, center: { lat: c.lat, lon: c.lon }, radiusNm: c.radiusNm, count: aircraft.length, aircraft };
    if (value.partial) out.partial = true;
    if (stale) out.stale = true;
    // Not part of the wire shape: non-enumerable, so Object.keys() / spreading the result do not see it (lib/api.js reads it by name).
    Object.defineProperty(out, 'ttlLeftMs', { value: stale ? 0 : Math.max(0, value.ttlMs - (now() - fetchedAt)), enumerable: false });
    return out;
  }

  return { get, makePlan, close: () => cache.close() };
}

module.exports = { createAircraftService };
