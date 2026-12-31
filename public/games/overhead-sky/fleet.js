/*!
 * Fleet — the data model behind the map (no DOM, UMD so it can be unit-tested in Node).
 *
 *   Fleet.viewQuery(center, corners)        map view  -> /api/aircraft query (radius derived from the view)
 *   Fleet.planQueries(view, observer)       the 1–2 requests needed per poll (view + observer neighbourhood); every
 *                                           request is snapped by Canon (public/canon.js), so equal areas = equal URLs
 *   Fleet.syncClock(store)                  one uncached /api/health call: the client-vs-server clock offset, so that a
 *                                           response that a CDN served late still gets its true (old) data time
 *   Fleet.createPoller(opts)                coalescing poller: never overlaps, aborts stale requests,
 *                                           pauses when hidden, backs off on 429 / network errors
 *   Fleet.createStore()                     aircraft records, merged by hex, dead-reckoned every frame,
 *                                           with eased corrections and an observed trail per aircraft
 *   Fleet.createRouteBook(opts)             memoised, batched /api/routes lookups; .resolve() = the decision per aircraft
 *   Fleet.classifyCallsign(cs, ac)          can this flight have a published route at all? (GA, military, short, charter ...)
 *   Fleet.resolveRoute(entry, pos, ac)      which candidate leg fits this aircraft, with confidence and honest copy
 *   Fleet.routePlausibility(route, pos)     "is this origin→destination really this aircraft's route?"
 *   Fleet.predict(records, observer, now)   closest-approach predictions -> overhead / nearby tiers
 *
 * Units follow the rest of the app: degrees, metres, seconds; aircraft in feet / knots / ft per min.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./geo.js'), require('./canon.js'));
  else root.Fleet = factory(root.Geo, root.Canon);
})(typeof self !== 'undefined' ? self : this, function (Geo, Canon) {
  'use strict';

  var NM = Geo.NM;
  var MAX_RADIUS_NM = Canon.MAX_RADIUS_NM;     // hard cap of /api/aircraft (500)
  var MIN_RADIUS_NM = Canon.MIN_RADIUS_NM;     // 25
  // Observer neighbourhood that is always covered (spec asks for >= 60 nm). 95 + the worst snap distance (2.1 nm) is still
  // under the 100 nm rung, so the circle that is served is the 100 nm one around the snapped observer, not the 140 nm one.
  var OBSERVER_RADIUS_NM = 95;
  // Poll interval and data lifetime. The server keeps (and tells the CDN to keep) one upstream answer for DATA_TTL_S = 15 s
  // (config.aircraft.ttlMs), so a faster poll would only fetch the same snapshot again, and the adsb.lol key allows ~300
  // calls an hour. 10 s against 15 s gives a data age of 0..20 s (mean 10 s). test/server.test.js checks that DATA_TTL_S
  // follows the server's ttlMs.
  var POLL_MS = 10000;
  var DATA_TTL_S = 15;
  var STALE_DATA_S = 2 * DATA_TTL_S;      // data older than this (a CDN that misbehaves, a long outage) is shown as delayed
  // A zoomed-out view (a circle over 250 nm: the 280, 400 and 500 nm rungs) costs 7 upstream tile calls per fetch, so the server
  // keeps (and tells the CDN to keep) its answer 4 times longer: config.aircraft.wideTtlMs = 60 s. The poll stays at 10 s (the
  // extra polls are CDN hits). test/server.test.js checks that WIDE_DATA_TTL_S follows the server.
  var WIDE_RADIUS_NM = 250;               // Canon's tile limit: circles above it are tiled by the server
  var WIDE_DATA_TTL_S = 60;
  var WIDE_STALE_DATA_S = 2 * WIDE_DATA_TTL_S;
  /** Age (s) above which data is shown as delayed, for the biggest circle asked for. */
  function staleDataS(radiusNm) { return radiusNm > WIDE_RADIUS_NM ? WIDE_STALE_DATA_S : STALE_DATA_S; }
var FETCH_TIMEOUT_MS = 12000;   // client-side deadline of every request: a hung connection must never wedge the app
var DEFER_RECHECK_MS = 250;     // while a gesture is in progress a due poll looks again this often
var POLL_WATCHDOG_MS = 15000;   // a whole poll (1-2 requests) that is still in flight after this long is abandoned and retried
var REFRESH_GAP_MS = 2500;      // min gap between polls triggered by panning/zooming (server allows ~60 req/min, a poll is 1-2 requests)
var RADIUS_LADDER = Canon.RADIUS_LADDER;   // requested radii (nm): zoom changes that do not cross a rung reuse the same URL (and CDN entry)
var REUSE_MAX_NM = 140;         // a fetched circle up to this big is kept for any smaller view (zooming in costs no request)
var REUSE_SLACK = 2.6;          // bigger circles are only kept while the view still needs at least 1/REUSE_SLACK of them
var CLOCK_WINDOW_MS = 10 * 60 * 1000;
var CLOCK_JUMP_MS = 90 * 1000;  // a response this much 'older' than the freshest one means a changed clock (wide answers are legitimately up to ~70 s old)
  var EASE_MS = 1600;             // how long a position correction is smoothed out
  var GRACE_MS = 12000;           // an aircraft missing from a response survives this long (upstream hiccups)
  var OFFVIEW_GRACE_MS = 90000;   // ...and one that is outside everything we asked for (the view shrank) this long: zooming back out must not make it vanish and reappear
  var TRAIL_MAX = 90;
  var TRAIL_MAX_AGE_MS = 15 * 60 * 1000;
  var DEAD_RECKON = { maxDtS: 90 };

  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function round(v, d) { var k = Math.pow(10, d); return Math.round(v * k) / k; }

  // ---------------------------------------------------------------------------------------- queries

  var ladderUp = Canon.ladderUp;

  /**
   * The query that covers the whole map view: the circle around the (grid-snapped) view centre through the farthest
   * corner (+5 %), rounded UP to a rung of RADIUS_LADDER. Quantising centre and radius means that small zoom or pan
   * changes ask for exactly the same circle (the same server cache key), so they cost nothing.
   * Radius is at least 25 nm and at most 500 nm (the server cap); `capped` says the view is bigger than what the
   * server will serve; `needNm` is the exact radius the view needs (before rounding up), used for coverage checks.
   */
  function viewQuery(center, corners) {
    var c = Canon.snapCircle(center.lat, center.lon, MIN_RADIUS_NM);       // only the snapped centre is wanted here
    var far = 0;
    for (var i = 0; i < corners.length; i++) {
      far = Math.max(far, Geo.haversineM(c.lat, c.lon, corners[i].lat, corners[i].lon));
    }
    var needNm = far / NM * 1.05;
    var wanted = Math.max(MIN_RADIUS_NM, Math.ceil(needNm));
    return {
      lat: c.lat, lon: c.lon,
      radiusNm: wanted > MAX_RADIUS_NM ? MAX_RADIUS_NM : ladderUp(wanted), wantedNm: wanted, needNm: needNm,
      capped: wanted > MAX_RADIUS_NM, role: 'view'
    };
  }

  /**
   * Keep what we already fetched when it still does the job: if one of the `fetched` circles covers everything the
   * view needs (and is not absurdly bigger than that), the view IS that circle - same centre, same radius, same
   * request, so a zoom-in never changes the query and a small pan or zoom-out inside the covered area changes nothing.
   */
  function chooseView(view, fetched) {
    if (!view || view.capped || !fetched || !fetched.length) return view;
    var need = { lat: view.lat, lon: view.lon, radiusNm: view.needNm };
    var best = null;
    for (var i = 0; i < fetched.length; i++) {
      var f = fetched[i];
      if (!circleCovers(f, need)) continue;
      if (f.radiusNm > Math.max(REUSE_MAX_NM, view.needNm * REUSE_SLACK)) continue;
      if (!best || f.radiusNm < best.radiusNm) best = f;
    }
    if (!best) return view;
    return { lat: best.lat, lon: best.lon, radiusNm: best.radiusNm, wantedNm: view.wantedNm, needNm: view.needNm, capped: false, role: 'view' };
  }

  /**
   * The requests for one poll: the view, plus the observer's neighbourhood if the view does not already cover it.
   * Only what is needed: when the observer circle already contains the whole view (the usual case once zoomed in) the
   * view is not asked for separately, so a poll is one request instead of two.
   *
   * The observer query is SNAPPED like every other (Canon.snapCircle): the grid centre, the radius grown by the worst snap
   * distance and rounded up the ladder. So the server (and the CDN) never see the exact pin, two people in the same grid
   * cell ask for the same URL, and the circle that comes back contains the 95 nm neighbourhood, usually with a little to
   * spare. Whatever needs the exact distance (lists, counts) filters locally.
   */
  function planQueries(view, observer) {
    if (!observer) return [view];
    var s = Canon.snapCircle(observer.lat, observer.lon, OBSERVER_RADIUS_NM);
    var obs = { lat: s.lat, lon: s.lon, radiusNm: s.radiusNm, role: 'observer' };
    var need = { lat: observer.lat, lon: observer.lon, radiusNm: OBSERVER_RADIUS_NM };       // what the observer really needs
    if (circleCovers(view, need)) return [view];
    if (!view.capped && circleCovers(obs, { lat: view.lat, lon: view.lon, radiusNm: view.radiusNm })) return [obs];
    return [view, obs];
  }

  /** The canonical URL of a query: snapped again (a no-op for a circle that came from viewQuery / planQueries), fixed order and format. */
  function queryUrl(q) {
    return Canon.url(Canon.snapCircle(q.lat, q.lon, q.radiusNm));
  }

  /** Does circle `inner` lie completely inside circle `outer`? */
  function circleCovers(outer, inner) {
    return Geo.haversineM(outer.lat, outer.lon, inner.lat, inner.lon) / NM + inner.radiusNm <= outer.radiusNm + 0.5;
  }

  // ----------------------------------------------------------------------------------------- fetching

  function HttpFail(status, retryAfterS, message) {
    var e = new Error(message || ('HTTP ' + status));
    e.status = status; e.retryAfterS = retryAfterS || 0;
    return e;
  }

  /**
   * The app can be mounted under a sub-path (e.g. https://example.com/games/overhead-sky/ with the API at
   * /games/overhead-sky/api/*). The page then declares <meta name="overhead-api-base" content="/games/overhead-sky">;
   * every '/api/...' URL gets that prefix. With no meta tag (the standalone server) the base is '' and nothing changes.
   */
  var API_BASE = (function () {
    try {
      var m = typeof document !== 'undefined' && document.querySelector('meta[name="overhead-api-base"]');
      var b = m ? String(m.getAttribute('content') || '') : '';
      return /^\/[A-Za-z0-9._~\/-]*$/.test(b) ? b.replace(/\/+$/, '') : '';
    } catch (e) { return ''; }
  })();
  function withBase(url) {
    return typeof url === 'string' && url.indexOf('/api/') === 0 ? API_BASE + url : url;
  }

  /**
   * fetch + JSON with abort support and a deadline; throws HttpFail for non-2xx, timeouts and network failures
   * (status 0). A caller abort (`signal`) still surfaces as an AbortError so it can be told apart from a failure.
   * `cacheMode` defaults to 'no-store' (live data); place search passes 'default' so the browser / CDN cache may serve it.
   */
  function fetchJson(url, signal, timeoutMs, cacheMode) {
    url = withBase(url);
    var ctrl = new AbortController(), timedOut = false;
    var timer = setTimeout(function () { timedOut = true; ctrl.abort(); }, timeoutMs > 0 ? timeoutMs : FETCH_TIMEOUT_MS);
    function onAbort() { ctrl.abort(); }
    if (signal) { if (signal.aborted) ctrl.abort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    function done() { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); }
    function fail(err) {
      done();
      if (timedOut) throw HttpFail(0, 0, 'timeout');
      if (err && err.name === 'AbortError') throw err;
      if (err && err.status !== undefined) throw err;
      throw HttpFail(0, 0, 'network');
    }
    // Live data is normally fetched with cache 'no-store'. /api/aircraft is the exception ('default', passed by the poller): that mode
    // sends no "Cache-Control: no-cache" request header, so a CDN may answer from its copy (the response says max-age=0: the BROWSER keeps nothing).
    return fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' }, cache: cacheMode || 'no-store' }).then(function (res) {
      if (!res.ok) {
        var ra = parseFloat(res.headers.get('Retry-After'));
        throw HttpFail(res.status, isNum(ra) ? ra : 0);
      }
      return res.json();        // the deadline also covers reading the body
    }).then(function (v) { done(); return v; }, fail);
  }

  /**
   * Measure the client-vs-server clock offset once, from an answer that no cache ever holds (/api/health, `now`), and give it
   * to the store. Cheap (no upstream work) and best effort: without it the offset is learnt from /api/aircraft answers
   * alone, which is only wrong when the very first of them was already old (a CDN copy). Resolves true / false.
   */
  function syncClock(store, opts) {
    var f = (opts && opts.fetchJson) || fetchJson, now = (opts && opts.now) || Date.now;
    return Promise.resolve().then(function () { return f('/api/health', null, 5000); }).then(function (h) {
      if (!h || !isNum(h.now)) return false;
      store.noteServerTime(now(), h.now);
      return true;
    }, function () { return false; });
  }

  // ------------------------------------------------------------------------------------------ poller

  /**
   * opts: { getPlan() -> {queries, key}, onResult(responses, {partial, receivedAt}), onStatus(status),
   *         fetchJson?, intervalMs?, now?, defer?() }
   * defer(): return true while the user is in the middle of a zoom / pan gesture: a poll that comes due then waits
   * (the plan would describe a view that is about to change) and runs once the view has settled.
   * status: { phase: 'idle'|'loading'|'ok'|'retry'|'paused', failures, retryInMs?, error?, status?, lastOkAt }
   *
   * Guarantees: at most one poll in flight; a trigger with a different plan aborts the stale poll;
   * nothing runs while the page is hidden; failures back off exponentially (honouring Retry-After).
   */
  function createPoller(opts) {
    var now = opts.now || Date.now;
    var fetcher = opts.fetchJson || fetchJson;
    var interval = opts.intervalMs || POLL_MS;
    var watchdogMs = opts.watchdogMs || POLL_WATCHDOG_MS;
    var refreshGap = opts.refreshGapMs != null ? opts.refreshGapMs : REFRESH_GAP_MS;
    var timer = null, inflight = null, hidden = false, started = false;
    var failures = 0, lastOkAt = 0, lastStartAt = 0, nextAt = 0, lastError = null, lastStatus = 0;
    var self = {};

    function emit(phase, extra) {
      var s = { phase: phase, failures: failures, lastOkAt: lastOkAt, nextAt: nextAt, error: lastError, status: lastStatus };
      if (extra) for (var k in extra) s[k] = extra[k];
      if (opts.onStatus) opts.onStatus(s);
    }
    function clear() { if (timer) { clearTimeout(timer); timer = null; } }
    function schedule(ms) {
      clear();
      nextAt = now() + ms;
      timer = setTimeout(function () { timer = null; if (opts.defer && opts.defer()) schedule(DEFER_RECHECK_MS); else run(); }, Math.max(0, ms));
    }
    /** Abort whatever is in flight (and forget it, so late callbacks are ignored). */
    function abortInflight() {
      if (!inflight) return;
      clearTimeout(inflight.watchdog);
      inflight.ctrl.abort();
      inflight = null;
    }

    function run() {
      if (!started || hidden || inflight) return;
      clear();
      var plan = opts.getPlan();
      var ctrl = new AbortController();
      var me = { ctrl: ctrl, key: plan.key, watchdog: null };
      inflight = me;
      lastStartAt = now();
      emit('loading');
      var results = new Array(plan.queries.length);       // filled as each request settles
      var left = plan.queries.length;

      function complete(rs) {
        if (inflight !== me) return;                         // superseded (or already completed by the watchdog)
        clearTimeout(me.watchdog);
        inflight = null;
        var good = rs.filter(function (r) { return r.ok; }).map(function (r) { return r.v; });
        var aborted = rs.some(function (r) { return !r.ok && r.e && r.e.name === 'AbortError'; });
        if (aborted) return;
        if (!good.length) {
          var err = rs[0].e || HttpFail(0);
          failures++;
          lastError = err.message || 'error'; lastStatus = err.status || 0;
          var base = Math.max(interval, Math.min(60000, 5000 * Math.pow(2, failures - 1)));      // a retry never comes sooner than the next regular poll would
          var wait = (err.status === 429 || err.status === 503) ? Math.max(base, 15000, (err.retryAfterS || 0) * 1000) : base;
          schedule(wait);
          emit('retry', { retryInMs: wait });
          return;
        }
        failures = 0; lastError = null; lastStatus = 0; lastOkAt = now();
        try { opts.onResult(good, { partial: good.length < rs.length, plan: plan, receivedAt: lastOkAt }); }
        catch (e) { if (typeof console !== 'undefined') console.error('[poller] onResult failed', e); }
        schedule(Math.max(600, interval - (now() - lastStartAt)));
        emit('ok');
      }

      // Watchdog: a connection that never answers (and a fetcher that ignores its AbortSignal) must not wedge the
      // poller. Abandon the poll, count it as a failure and let the normal back-off retry take over.
      me.watchdog = setTimeout(function () {
        if (inflight !== me) return;
        ctrl.abort();
        complete(plan.queries.map(function (q, i) { return results[i] || { ok: false, e: HttpFail(0, 0, 'timeout') }; }));
      }, watchdogMs);

      plan.queries.forEach(function (q, i) {
        var p;
        // 'default' cache mode: no request-side "no-cache", so a CDN may answer this canonical URL from its copy (the browser itself keeps nothing: max-age=0)
        try { p = Promise.resolve(fetcher(queryUrl(q), ctrl.signal, 0, 'default')); } catch (e) { p = Promise.reject(e); }
        p.then(function (v) { return { ok: true, v: v }; }, function (e) { return { ok: false, e: e }; }).then(function (r) {
          results[i] = r;
          if (--left === 0) complete(results);
        });
      });
    }

    self.start = function () { started = true; if (!hidden) run(); else emit('paused'); };
    self.stop = function () { started = false; clear(); abortInflight(); };
    /**
     * Poll soon (observer moved, view changed, "retry now"). Aborts a stale in-flight poll. Triggers are spaced
     * `refreshGap` apart so that dragging the map around cannot exceed the server's request budget.
     * opts.force: also replace an in-flight poll for the same view (the network came back, user pressed retry).
     */
    self.refresh = function (o) {
      if (!started || hidden) return;
      var force = !!(o && o.force);
      var key = opts.getPlan().key;
      if (inflight) {
        if (inflight.key === key && !force) return;          // same request already under way: coalesce
        abortInflight();
      }
      var gap = force ? 1000 : refreshGap;
      var wait = lastOkAt || failures ? Math.max(0, gap - (now() - lastStartAt)) : 0;   // the very first poll never waits
      var deferred = !!(opts.defer && opts.defer());
      if (wait > 50 || deferred) schedule(deferred ? Math.max(wait, DEFER_RECHECK_MS) : wait); else run();
    };
    self.setHidden = function (h) {
      hidden = !!h;
      if (hidden) { clear(); abortInflight(); emit('paused'); }
      else if (started) {
        failures = Math.min(failures, 1);
        // back from a hidden tab: poll at once, unless a poll started only a moment ago (a tab flipped back and forth must not hammer)
        var since = now() - lastStartAt;
        if (lastStartAt && since < refreshGap) schedule(refreshGap - since); else run();
      }
    };
    self.state = function () { return { inflight: !!inflight, failures: failures, lastOkAt: lastOkAt, nextAt: nextAt, hidden: hidden }; };
    return self;
  }

  // -------------------------------------------------------------------------------------------- store

  function insideAny(circles, ac) {
    for (var i = 0; i < circles.length; i++) {
      var c = circles[i];
      if (Geo.haversineM(c.lat, c.lon, ac.lat, ac.lon) / NM <= c.radiusNm + 3) return true;      // +3 nm: an aircraft on the rim may have just left
    }
    return false;
  }

  /**
   * Aircraft records keyed by hex.
   *   rec = { hex, ac, t0, born, lastSeen, kind, trail[], dLat, dLon, dAlt, dT, ox, oy, easeStart, route... }
   * `ac` is the latest normalised aircraft, `t0` the client time its position is valid for (minus posAgeS).
   * position(rec, now) writes the dead-reckoned display position into rec.dLat/dLon/dAlt.
   */
  function createStore(kindFor) {
    var map = new Map();
    var list = [];
    var self = {
      map: map,
      lastResponse: null,
      records: function () { return list; },
      get: function (hex) { return map.get(hex); },
      size: function () { return map.size; }
    };

    /**
     * The data timestamp (client clock) of a response.
     *
     * The server's `now` is the moment the data was fetched, on the SERVER clock. receivedAt - now is therefore
     *   (client clock minus server clock) + network latency + age of a cached response.
     * Only the last two terms are real data age, and they are never negative, so the smallest difference seen
     * recently is our best estimate of the clock offset (plus latency); anything above it is real age. Without
     * this a client clock that is a few seconds fast would make every plane look further along its track and
     * every "passes overhead in N s" fire early by the skew.
     */
    var clockSamples = [];       // {at, diff}
    var clockResets = 0;         // how often the estimate was thrown away because a response looked more than 90 s "off" (see below)
    function clockBase(receivedAt, diff, stale) {
      // a jump bigger than any plausible data age: the client clock was changed (or this is the first sample after sleep)
      var floor = Infinity, i;
      clockSamples = clockSamples.filter(function (c) { return receivedAt - c.at < CLOCK_WINDOW_MS; });
      for (i = 0; i < clockSamples.length; i++) floor = Math.min(floor, clockSamples[i].diff);
      // (a client clock that was set, OR a cache that serves a minute-old answer: the response alone cannot say which. The app
      // asks /api/health, which no cache holds, whenever this counter moves: Fleet.syncClock.)
      if (floor !== Infinity && diff - floor > CLOCK_JUMP_MS && !stale) { clockSamples = []; floor = Infinity; clockResets++; }
      if (!stale) { clockSamples.push({ at: receivedAt, diff: diff }); if (clockSamples.length > 40) clockSamples.shift(); floor = Math.min(floor, diff); }
      return floor === Infinity ? null : floor;
    }
    function dataTime(resp, receivedAt) {
      var s = resp.now;
      if (!isNum(s)) return receivedAt;
      var base = clockBase(receivedAt, receivedAt - s, !!resp.stale);
      if (base === null) return receivedAt;            // stale data and no clock history yet: cannot tell skew from age, treat as fresh
      return Math.min(receivedAt, s + base);
    }
    /** Data time (client clock) of one response part {srv, recv} under the CURRENT clock estimate. */
    function partTime(p) {
      if (!isNum(p.srv)) return p.recv;
      var floor = Infinity;
      for (var i = 0; i < clockSamples.length; i++) floor = Math.min(floor, clockSamples[i].diff);
      return floor === Infinity ? p.recv : Math.min(p.recv, p.srv + floor);
    }
    function refreshResponseTimes() {
      var lr = self.lastResponse;
      if (!lr || !lr.parts.length) return;
      var oldest = Infinity, newest = -Infinity;
      lr.parts.forEach(function (p) { var t = partTime(p); oldest = Math.min(oldest, t); newest = Math.max(newest, t); });
      lr.dataAt = oldest; lr.newestAt = newest;
    }

    /**
     * A clock sample from an answer that is NEVER cached (/api/health carries the server's `now`): it is data of age 0, so
     * it pins the clock offset even when the very first /api/aircraft answer came out of a CDN already 14 s old (which
     * the min-over-responses rule alone would take for fresh). Records already stored are re-based with the better offset:
     * a cached answer then gets exactly the positions a fresh one fetched that long ago would have.
     */
    self.noteServerTime = function (receivedAt, serverNow) {
      if (!isNum(receivedAt) || !isNum(serverNow)) return;
      var floorBefore = clockBase(receivedAt, receivedAt - serverNow, false);
      map.forEach(function (rec) {
        if (!isNum(rec.srv)) return;
        var t0 = Math.min(rec.recv, rec.srv + floorBefore);
        if (t0 !== rec.t0) { rec.eff += t0 - rec.t0; rec.t0 = t0; }
      });
      refreshResponseTimes();
    };
    /** How many times the clock estimate was reset by a response that looked > 90 s off: the app re-measures it (Fleet.syncClock) when this changes. */
    self.clockResets = function () { return clockResets; };
    /** Estimated (client clock - server clock) in ms, or null before the first response. */
    self.clockOffsetMs = function () {
      if (!clockSamples.length) return null;
      return Math.min.apply(null, clockSamples.map(function (c) { return c.diff; }));
    };

    /** Age (ms) of the data on screen = of the oldest response of the last poll, by its DATA time; null before the first response. */
    self.dataAgeMs = function (now) {
      return self.lastResponse ? Math.max(0, now - self.lastResponse.dataAt) : null;
    };

    self.position = function (rec, now) {
      var p = Geo.deadReckon(rec.ac, now, rec.t0, DEAD_RECKON);
      var lat = p.lat, lon = p.lon;
      if (rec.ox || rec.oy) {
        var k = 1 - (now - rec.easeStart) / EASE_MS;
        if (k > 0) { lat += rec.ox * k; lon += rec.oy * k; } else { rec.ox = 0; rec.oy = 0; }
      }
      rec.dLat = lat; rec.dLon = lon; rec.dAlt = p.altFt; rec.dT = now;
      return rec;
    };

    /** Position without any easing offset (what the aircraft is really doing now). */
    self.truePosition = function (rec, now) { return Geo.deadReckon(rec.ac, now, rec.t0, DEAD_RECKON); };

    /**
     * Merge one or more /api/aircraft responses. Returns the number of aircraft now known.
     * opts.circles: the circles ({lat, lon, radiusNm}) these responses were asked for. An aircraft that is missing from the
     * answer although it lies inside one of them has really gone (GRACE_MS); one that lies outside all of them is just
     * not covered any more (the view shrank when the user zoomed in), so it is kept, dead-reckoned, for OFFVIEW_GRACE_MS
     * and is there again, without a pop, when the user zooms back out.
     */
    self.ingest = function (responses, receivedAt, opts) {
      var circles = opts && opts.circles;
      var merged = new Map();             // hex -> {ac, t0}
      var stale = false, parts = [];       // parts: {srv, recv} of every response of this poll (for the data age)
      responses.forEach(function (resp) {
        if (!resp || !Array.isArray(resp.aircraft)) return;
        if (resp.stale) stale = true;
        var t = dataTime(resp, receivedAt);
        resp.aircraft.forEach(function (ac) {
          if (!ac || !ac.hex || !isNum(ac.lat) || !isNum(ac.lon)) return;
          var eff = t - (isNum(ac.posAgeS) ? ac.posAgeS * 1000 : 0);        // when this fix was actually valid
          var prev = merged.get(ac.hex);
          if (!prev || eff > prev.eff) merged.set(ac.hex, { ac: ac, t0: t, eff: eff, srv: resp.now, recv: receivedAt });
        });
        parts.push({ srv: resp.now, recv: receivedAt });
      });

      merged.forEach(function (m, hex) {
        var rec = map.get(hex);
        var ac = m.ac;
        if (!rec) {
          rec = { hex: hex, ac: ac, t0: m.t0, eff: m.eff, srv: m.srv, recv: m.recv, born: receivedAt, lastSeen: receivedAt, kind: 'unknown', trail: [],
                  dLat: ac.lat, dLon: ac.lon, dAlt: ac.altFt, dT: 0, ox: 0, oy: 0, easeStart: 0, key: '' };
          map.set(hex, rec);
        } else if (m.eff <= rec.eff) {
          rec.lastSeen = receivedAt;      // same or older fix than we already have (e.g. a cached response): keep ours
          return;
        } else {
          // Ease: the new fix will say the aircraft is somewhere slightly different from where we drew it.
          var oldLat = rec.dLat, oldLon = rec.dLon, fresh = receivedAt - rec.dT < 1200;
          rec.ac = ac; rec.t0 = m.t0; rec.eff = m.eff; rec.srv = m.srv; rec.recv = m.recv; rec.lastSeen = receivedAt;
          var np = Geo.deadReckon(ac, receivedAt, m.t0, DEAD_RECKON);
          rec.ox = 0; rec.oy = 0;
          if (fresh) {
            var dl = oldLat - np.lat, dn = oldLon - np.lon;
            if (Math.abs(dl) * 111000 < 4000 && Math.abs(dn) * 111000 * Math.cos(np.lat * Math.PI / 180) < 4000) {
              rec.ox = dl; rec.oy = dn; rec.easeStart = receivedAt;
            }
          }
        }
        rec.lastSeen = receivedAt;
        rec.key = (ac.callsign || '').toUpperCase();
        rec.kind = kindFor ? kindFor(ac) : 'unknown';
        // observed trail: reported fixes, thinned
        var tr = rec.trail, last = tr[tr.length - 1];
        if (!last || Geo.haversineM(last.lat, last.lon, ac.lat, ac.lon) > 60) {
          tr.push({ lat: ac.lat, lon: ac.lon, t: m.eff });
          if (tr.length > TRAIL_MAX) tr.shift();
        }
        while (tr.length > 1 && m.eff - tr[0].t > TRAIL_MAX_AGE_MS) tr.shift();
      });

      // forget aircraft that have been gone for a while
      map.forEach(function (rec, hex) {
        var age = receivedAt - rec.lastSeen;
        if (age <= GRACE_MS) return;
        if (circles && age <= OFFVIEW_GRACE_MS && !insideAny(circles, rec.ac)) return;
        map.delete(hex);
      });
      list = Array.from(map.values());
      // dataAt: when the data of the OLDEST response of this poll was true (client clock). Age on screen = now - dataAt, NOT now - receivedAt:
      // a response that sat in a CDN for 12 s is 12 s old the moment it arrives.
      self.lastResponse = { receivedAt: receivedAt, stale: stale, count: merged.size, parts: parts, dataAt: receivedAt, newestAt: receivedAt };
      refreshResponseTimes();
      return map.size;
    };

    self.clear = function () { map.clear(); list = []; };
    return self;
  }

  // ---------------------------------------------------------------------------------------- routes
  //
  // Pipeline (see docs/ROUTE-ACCURACY.md): classify the callsign (is a route even possible?) -> the server returns every
  // CANDIDATE LEG it knows (schedule data first, adsbdb as fallback) -> per aircraft and poll, resolveRoute() picks the
  // leg that fits where the aircraft really is, or says honestly why nothing is drawn.

  var CALLSIGN_RE = /^[A-Z0-9]{2,8}$/;
  var TAIL_NUMBER_RE = /^N\d[0-9A-Z]{0,5}$/;   // US general-aviation tail numbers: never in the route database
  var AIRLINE_FORM_RE = /^[A-Z]{3}\d{1,4}[A-Z]{0,2}$/;   // ICAO airline designator + flight number
  // Keep in step with lib/callsign.js (test/routes.test.js checks that both classify alike).
  var BIZJET_PREFIXES = ['EJA', 'LXJ', 'VJT', 'XOJ', 'FFL', 'NJE', 'EJM', 'GAJ', 'TVS', 'JTL', 'FJS', 'ASP', 'PJS', 'CFS', 'LGT'];
  var LIGHT_GA_TYPES = ['C150', 'C152', 'C162', 'C172', 'C175', 'C177', 'C180', 'C182', 'C185', 'C206', 'C207', 'C210', 'C310',
    'P28A', 'P28B', 'P28R', 'P28T', 'PA24', 'PA32', 'PA34', 'PA44', 'PA46', 'SR20', 'SR22', 'S22T', 'M20P', 'M20T', 'M20J',
    'BE33', 'BE35', 'BE36', 'BE55', 'BE58', 'DA20', 'DA40', 'DA42', 'DA62', 'AA5', 'AA1', 'RV6', 'RV7', 'RV8', 'COL3', 'COL4',
    'R22', 'R44', 'R66', 'B06', 'B407', 'EC20', 'EC30', 'EC35', 'AS50', 'AS55', 'H500', 'ULAC', 'GLID', 'BALL'];
  var BIZJET_SET = {}, LIGHT_SET = {};
  BIZJET_PREFIXES.forEach(function (p) { BIZJET_SET[p] = true; });
  LIGHT_GA_TYPES.forEach(function (p) { LIGHT_SET[p] = true; });

  function upper(s) { return String(s == null ? '' : s).trim().toUpperCase(); }

  /**
   * What kind of flight is this callsign? 'none' | 'tail' | 'short' | 'military' | 'bizjet' | 'scheduled'.
   * `ac` ({reg, type, category, military}) is optional but lets us recognise club / light-GA / military flights, which
   * have no published route, so they are never looked up and the card can say why. Same rules as lib/callsign.js.
   */
  function classifyCallsign(callsign, ac) {
    var cs = upper(callsign);
    if (!CALLSIGN_RE.test(cs)) return 'none';
    var a = ac || {};
    if (a.military) return 'military';
    if (TAIL_NUMBER_RE.test(cs)) return 'tail';
    if (cs.length < 4) return 'short';
    var reg = upper(a.reg).replace(/[^A-Z0-9]/g, '');
    if (reg && cs === reg) return 'tail';
    if (BIZJET_SET[cs.slice(0, 3)] === true && /\d/.test(cs)) return 'bizjet';
    if (LIGHT_SET[upper(a.type)] === true) return 'tail';
    var cat = upper(a.category);
    if ((cat === 'A1' || cat === 'A7') && !AIRLINE_FORM_RE.test(cs)) return 'tail';
    return 'scheduled';
  }
  function lookupClass(cls) { return cls === 'scheduled' || cls === 'bizjet'; }

  /** Callsigns worth asking the server about (valid, and of a class that can have a route). */
  function routable(callsign) {
    var c = upper(callsign);
    return lookupClass(classifyCallsign(c)) ? c : '';
  }

  function validAirport(a) { return !!a && isNum(a.lat) && isNum(a.lon); }
  function airportCode(a) { return (a && (a.iata || a.icao)) || '?'; }

  /** Server answer for one callsign -> memo entry. `wire` = routes[cs] (or null), `info` = info[cs] (new servers only). */
  function entryFromWire(wire, info, at) {
    info = info || {};
    if (!wire || !validAirport(wire.origin) || !validAirport(wire.destination)) {
      return { state: 'none', route: null, at: at, candidates: [], cls: info.cls || '', kind: info.reason || '', consulted: info.sources || [] };
    }
    var list = Array.isArray(wire.candidates) && wire.candidates.length ? wire.candidates : null;
    var cands = [];
    if (!list) {
      // legacy server answer: one origin/destination pair (kept as the very same object, so callers can compare identity)
      cands.push({ origin: wire.origin, destination: wire.destination, leg: 1, legs: 1, sources: [], route: wire });
    } else {
      list.forEach(function (c) {
        if (!c || !validAirport(c.origin) || !validAirport(c.destination)) return;
        cands.push({
          origin: c.origin, destination: c.destination, leg: c.leg || 1, legs: c.legs || 1, sources: c.sources || [],
          route: { origin: c.origin, destination: c.destination, airline: wire.airline || '' }
        });
      });
    }
    if (!cands.length) return { state: 'none', route: null, at: at, candidates: [], cls: info.cls || '', kind: info.reason || '', consulted: info.sources || [] };
    var used = {};
    cands.forEach(function (c) { c.sources.forEach(function (s) { used[s] = true; }); });
    var consulted = info.sources || Object.keys(used);
    return {
      state: 'ok', route: cands[0].route, at: at, candidates: cands, chain: wire.chain || null, airline: wire.airline || '',
      source: wire.source || '', cls: info.cls || '', kind: '', consulted: consulted.length ? consulted : ['adsbdb']
    };
  }

  // ---- geometry: which leg fits this aircraft?

  var TERMINAL_M = 250000;        // within this of an end the aircraft may be vectored, holding, in a pattern
  var FIT_XT_M = 120000;          // en route: close to the great circle ...
  var FIT_XT_TERMINAL_M = 200000; // ... or, in the terminal area, this close
  var FIT_HEADING_DEG = 50;       // ... and flying towards the destination (+- this)
  var PATTERN_M = 75000;          // closer than this to an end the aircraft may fly any heading (circuit, holding, base leg)
  var FIT_ALONG_SLACK_M = 30000;  // between the ends, give or take
  var LONG_HAUL_FRACTION = 0.15;  // long-haul tolerance: max(400 km, 15% of the route) when flying straight at the destination
  var LONG_HAUL_HEADING_DEG = 20;

  function isMoving(pos) { return isNum(pos.trackDeg) && isNum(pos.gsKt) && pos.gsKt > 50 && !pos.onGround; }

  function legMetrics(o, d, pos) {
    var xt = Geo.crossTrackM({ lat: o.lat, lon: o.lon }, { lat: d.lat, lon: d.lon }, { lat: pos.lat, lon: pos.lon });
    var dT = null;
    if (isMoving(pos)) dT = Math.abs(Geo.norm180(pos.trackDeg - Geo.bearingDeg(pos.lat, pos.lon, d.lat, d.lon)));
    return {
      dO: Geo.haversineM(pos.lat, pos.lon, o.lat, o.lon),
      dD: Geo.haversineM(pos.lat, pos.lon, d.lat, d.lon),
      total: Geo.haversineM(o.lat, o.lon, d.lat, d.lon),
      cross: Math.abs(xt.crossM), along: xt.alongM, dT: dT
    };
  }

  /** STRICT test ("the aircraft is on this leg"): between the ends, and close to the line and heading the right way. */
  function legFits(m) {
    var near = Math.min(m.dO, m.dD) < TERMINAL_M;
    if (m.total < 20000) return near;                        // a round trip to the same field
    if (m.along < -FIT_ALONG_SLACK_M || m.along > m.total + FIT_ALONG_SLACK_M) return false;
    if (near) {
      if (m.cross > FIT_XT_TERMINAL_M) return false;
      // out of the circuit area the aircraft must still be flying towards the destination: a reverse-direction or
      // other-destination flight 75..250 km from an airport is not "on" this leg just because it is near an end
      return m.dT === null || Math.min(m.dO, m.dD) < PATTERN_M || m.dT <= FIT_HEADING_DEG;
    }
    return m.cross <= FIT_XT_M && (m.dT === null || m.dT <= FIT_HEADING_DEG);
  }

  /** LOOSE test (the historical rules + a long-haul tolerance); see routePlausibility(). */
  function legAccepts(m) {
    if (m.dO < 30000 || m.dD < 30000) return { ok: true, reason: 'near an airport' };
    if (m.total < 20000) return m.dO > 400000 ? { ok: false, reason: 'far from the airport' } : { ok: true, reason: '' };
    var xtMax = 400000;
    // an oceanic / jet-stream routing can run far off the great circle while flying straight at the destination
    if (m.dT !== null && m.dT <= LONG_HAUL_HEADING_DEG) xtMax = Math.max(xtMax, LONG_HAUL_FRACTION * m.total);
    if (m.cross > xtMax) return { ok: false, reason: 'off the route by ' + Math.round(m.cross / 1000) + ' km' };
    if (m.along < -250000 || m.along > m.total + 250000) return { ok: false, reason: 'beyond the ends of the route' };
    if (m.dT !== null && m.dO > 150000 && m.dD > 150000 && m.dT > 100) return { ok: false, reason: 'heading away from the destination' };
    return { ok: true, reason: '' };
  }

  /**
   * Plausibility of a route for an aircraft at `pos` ({lat, lon, trackDeg, gsKt, onGround}).
   * A route is rejected (stale / mismatched callsign reuse) when the aircraft is
   *   - more than 400 km off the origin→destination great circle (more on a long-haul leg it is flying straight along:
   *     max(400 km, 15% of the route) when its track is within 20° of the bearing to the destination), or
   *   - more than 250 km beyond either end along that circle, or
   *   - flying more than 100° away from the bearing to the destination while far (> 150 km) from both ends.
   * Aircraft within 30 km of either airport are always accepted (taxi, take-off, approach and go-arounds).
   * Returns { ok, reason }.
   */
  function routePlausibility(route, pos) {
    var o = route && route.origin, d = route && route.destination;
    if (!o || !d || !isNum(o.lat) || !isNum(o.lon) || !isNum(d.lat) || !isNum(d.lon)) return { ok: false, reason: 'incomplete route' };
    return legAccepts(legMetrics(o, d, pos));
  }

  /** Does the climb / descent contradict being at this end of the leg? (a departing leg should not be descending at its origin) */
  function phaseMismatch(m, pos) {
    if (!isNum(pos.vsFpm) || Math.abs(pos.vsFpm) < 500 || pos.onGround || Math.min(m.dO, m.dD) >= TERMINAL_M) return 0;
    if (m.dO <= m.dD) return pos.vsFpm < 0 ? 1 : 0;        // nearer the origin: it should be climbing out, not descending
    return pos.vsFpm > 0 ? 1 : 0;                           // nearer the destination: it should be coming down
  }

  /**
   * Pick the candidate leg that fits the aircraft.
   *   best STRICT fit  -> confidence 'high' (both data sources list the leg) or 'medium' (one source)
   *   else best LOOSE  -> confidence 'low' (drawn as approximate)
   *   else none        -> { leg: null, reason: why the closest candidate was rejected }
   * Strict fits are ranked by: phase consistency (climb / descent vs. which end), sources listing the leg, heading,
   * then distance from the line. That is what resolves out-and-back numbers (ATL>SAT vs SAT>ATL) near the same airport.
   */
  function chooseLeg(candidates, pos) {
    var fits = [], loose = [], bestReject = null;
    candidates.forEach(function (c) {
      var m = legMetrics(c.origin, c.destination, pos);
      var item = { c: c, m: m, phase: phaseMismatch(m, pos), n: c.sources.length };
      if (legFits(m)) { fits.push(item); return; }
      var acc = legAccepts(m);
      if (acc.ok) loose.push(item);
      else if (!bestReject || m.cross < bestReject.m.cross) { item.reason = acc.reason; bestReject = item; }
    });
    function rank(a, b) {
      return (a.phase - b.phase) || (b.n - a.n) || ((a.m.dT === null ? 90 : a.m.dT) - (b.m.dT === null ? 90 : b.m.dT)) || (a.m.cross - b.m.cross);
    }
    if (fits.length) {
      fits.sort(rank);
      var f = fits[0];
      return { leg: f.c, confidence: f.n >= 2 ? 'high' : 'medium', reason: '' };
    }
    if (loose.length) {
      loose.sort(rank);
      return { leg: loose[0].c, confidence: 'low', reason: '' };
    }
    return { leg: null, confidence: null, reason: bestReject ? bestReject.reason : '' };
  }

  // ---- what to say

  var COPY = {
    'general-aviation': 'Private / general aviation flight: no flight plan is published.',
    charter: 'Charter / fractional-ownership jet: these flights have no regular schedule.',
    military: 'Military aircraft: routes are not published.',
    'no-callsign': 'No callsign broadcast, so no route can be looked up.',
    'not-on-file': 'No route on file for this callsign.',
    pending: 'Looking up the route…',
    rechecking: 'Checking a second source for the route…',
    busy: 'Route service is busy, will retry.'
  };
  var MISMATCH_SHORT = 'Route on file does not match this flight';

  function pairLabel(o, d) { return airportCode(o) + ' → ' + airportCode(d); }

  /** "ATL → SAT → ATL" for a multi-stop number, "BOS → SEA" for a plain pair. */
  function chainLabel(entry) {
    var c = entry.candidates;
    if (!c.length) return '';
    var vrs = c.filter(function (x) { return x.legs > 1 && x.sources.indexOf('vrs') >= 0; });
    if (vrs.length) {
      var parts = [airportCode(vrs[0].origin)];
      vrs.forEach(function (x) { parts.push(airportCode(x.destination)); });
      return parts.join(' → ');
    }
    return pairLabel(c[0].origin, c[0].destination);
  }

  var SOURCE_NOTE = {
    vrs: 'From airline schedule data (VRS standing data, open data).',
    adsbdb: 'From the adsbdb flight-route database.',
    'vrs+adsbdb': 'Schedule data and the adsbdb route database agree.'
  };

  function sourceOf(leg) {
    var v = leg.sources.indexOf('vrs') >= 0, a = leg.sources.indexOf('adsbdb') >= 0;
    return v && a ? 'vrs+adsbdb' : v ? 'vrs' : a ? 'adsbdb' : '';
  }

  function noneDecision(kind, extra) {
    var d = { state: 'none', route: null, kind: kind, reason: '', confidence: null, approximate: false, source: '', leg: 0, legs: 0, chain: null,
      onFile: [], label: '', short: '', note: '', message: COPY[kind] || COPY['not-on-file'], needsRecheck: false };
    for (var k in extra) d[k] = extra[k];
    return d;
  }

  /**
   * THE decision for one aircraft: what to draw and what to say. Pure; call it every poll.
   *   entry   a route-book entry (or null: not looked up yet / never will be)
   *   pos     { lat, lon, trackDeg, gsKt, vsFpm, onGround }
   *   ac      { callsign, reg, type, category, military } (optional; only used to explain why there is no route)
   * Returns {
   *   state   'ok' (a leg fits: draw `route`) | 'mismatch' (data exists but none fits this flight) | 'pending' | 'none',
   *   route   { origin, destination, airline } when ok, else null (a stable object: same leg -> same reference),
   *   kind    why there is no route: 'general-aviation' | 'charter' | 'military' | 'no-callsign' | 'not-on-file'
   *           (state none) or 'rechecking' | 'busy' | '' (state pending) or 'charter' | '' (mismatch),
   *   confidence 'high' | 'medium' | 'low' (ok only; low = approximate, draw dashed / say so), approximate (confidence low),
   *   source  'vrs' | 'adsbdb' | 'vrs+adsbdb' (ok), leg / legs / chain (multi-stop numbers),
   *   reason  geometric detail of a mismatch ("off the route by 698 km"), onFile = the routes on file,
   *   label   "ATL → SAT" (ok),  short  one line for a list card ('' = show nothing),  message  the sentence for the detail card,
   *   note    small print for a tooltip (source, leg),  needsRecheck  the second source has not been asked yet
   * }
   */
  function resolveRoute(entry, pos, ac) {
    ac = ac || {};
    var cls = classifyCallsign(ac.callsign, ac);
    if (cls === 'none') return noneDecision('no-callsign');
    if (cls === 'military') return noneDecision('military');
    if (cls === 'tail' || cls === 'short') return noneDecision('general-aviation');
    if (!entry || entry.state === 'pending') return noneDecision('', { state: 'pending', message: COPY.pending });
    if (entry.state === 'error') {
      var busy = !entry.pendingServer && entry.fails >= 3;     // after three failed tries say so, before that just "looking up"
      return noneDecision(busy ? 'busy' : '', { state: 'pending', message: busy ? COPY.busy : COPY.pending });
    }
    if (entry.state === 'none') {
      var k = entry.kind === 'charter' || cls === 'bizjet' ? 'charter' : entry.kind === 'general-aviation' ? 'general-aviation' : 'not-on-file';
      return noneDecision(k);
    }

    var pick = chooseLeg(entry.candidates, pos);
    var recheck = entry.consulted.indexOf('vrs') >= 0 && entry.consulted.indexOf('adsbdb') < 0;
    if (!pick.leg) {
      var onFile = [chainLabel(entry)];
      entry.candidates.forEach(function (c) {
        var l = pairLabel(c.origin, c.destination);
        if (c.legs === 1 && onFile.indexOf(l) < 0) onFile.push(l);
      });
      var lbl = onFile[0];
      var bizjet = cls === 'bizjet';
      return noneDecision(bizjet ? 'charter' : '', {
        state: 'mismatch', kind: bizjet ? 'charter' : '', reason: pick.reason, onFile: onFile, short: MISMATCH_SHORT, needsRecheck: recheck,
        message: bizjet
          ? 'Charter / fractional-ownership flights have no regular schedule, so the route on file (' + lbl + ') is probably an old trip. Showing the track so far instead.'
          : 'The route on file (' + lbl + ') does not match this flight: the flight number is probably used for a different trip today. Showing the track so far instead.'
      });
    }
    var leg = pick.leg, src = sourceOf(leg);
    var label = pairLabel(leg.origin, leg.destination);
    var approx = pick.confidence === 'low';
    var note = SOURCE_NOTE[src] || '';
    if (leg.legs > 1) note = 'Leg ' + leg.leg + ' of ' + leg.legs + ' of this flight number (' + chainLabel(entry) + '). ' + note;
    return {
      state: 'ok', route: leg.route, kind: '', reason: '', confidence: pick.confidence, approximate: approx, source: src,
      leg: leg.leg, legs: leg.legs, chain: entry.chain, onFile: [], label: label, short: approx ? label + ' (approximate)' : label,
      note: note.trim(), message: approx ? label + ' (approximate: the aircraft is not exactly on this route)' : label,
      needsRecheck: recheck && approx
    };
  }

  /**
   * Batched, memoised route lookups. entry = { state: 'pending'|'ok'|'none'|'error', route, at, ... } (see entryFromWire)
   * opts: { fetchJson?, onChange(), now? }
   *
   *   request(items)   priority-ordered callsigns; an item is a callsign string or { key|callsign, ac } (the aircraft
   *                    lets us skip flights that cannot have a route: light GA, military)
   *   get(callsign)    the memo entry
   *   resolve(item, pos)  the decision for one aircraft (resolveRoute + 15 s hysteresis + a second-source recheck when
   *                    no schedule leg fits). item = { hex, callsign|key, ac }. This is what the UI should call.
   */
  function createRouteBook(opts) {
    var now = opts.now || Date.now;
    var fetcher = opts.fetchJson || function (url) { return fetchJson(url); };
    var entries = new Map();
    var wanted = [];            // priority-ordered callsigns
    var rechecks = new Set();   // callsigns whose second source (adsbdb) should be asked
    var verdicts = new Map();   // hex|callsign -> { decision, badSince }
    var running = false;
    var NONE_TTL = 20 * 60 * 1000, ERROR_TTL = 45 * 1000, PENDING_TTL = 6 * 1000, OK_TTL = 6 * 3600 * 1000, MAX_ENTRIES = 600;
    var HOLD_MS = 15000;        // an 'ok' route is only dropped after it has failed to fit for this long (3 polls)
    var RECHECK_BACKOFF_MS = 60 * 1000, MAX_VERDICTS = 1500;
    var blockedUntil = 0;

    function needs(cs) {
      var e = entries.get(cs);
      if (!e) return true;
      if (e.state === 'pending') return false;
      var age = now() - e.at;
      return (e.state === 'ok' && age > OK_TTL) || (e.state === 'none' && age > NONE_TTL) || (e.state === 'error' && age > (e.retryMs || ERROR_TTL));
    }

    /** Long sessions (TV / strip use) see thousands of callsigns: keep the memo bounded, newest entries win. */
    function prune() {
      if (entries.size <= MAX_ENTRIES) return;
      var keep = new Set(wanted), drop = [];
      entries.forEach(function (e, cs) { if (!keep.has(cs) && e.state !== 'pending') drop.push(cs); });
      drop.sort(function (a, b) { return entries.get(a).at - entries.get(b).at; });       // oldest first
      for (var i = 0; i < drop.length && entries.size > MAX_ENTRIES * 0.7; i++) entries.delete(drop[i]);
    }

    function flush() {
      if (running || now() < blockedUntil) return;
      var batch = [], recheck = [];
      for (var i = 0; i < wanted.length && batch.length < 40; i++) if (needs(wanted[i])) batch.push(wanted[i]);
      rechecks.forEach(function (cs) {
        var e = entries.get(cs);
        if (!e || e.state !== 'ok' || e.recheck !== 'wanted') { rechecks.delete(cs); return; }
        if (batch.indexOf(cs) < 0 && batch.length < 40) batch.push(cs);
        if (batch.indexOf(cs) >= 0) recheck.push(cs);
      });
      if (!batch.length) return;
      running = true;
      var before = {};
      batch.forEach(function (cs) {
        var e = entries.get(cs);
        if (recheck.indexOf(cs) >= 0) { e.recheck = 'running'; before[cs] = e; }            // keep the schedule data while asking
        else entries.set(cs, { state: 'pending', route: null, at: now(), fails: (e && e.fails) || 0 });
      });
      var url = '/api/routes?callsigns=' + encodeURIComponent(batch.join(',')) + (recheck.length ? '&recheck=' + encodeURIComponent(recheck.join(',')) : '') + '&v=2';
      fetcher(url).then(function (data) {
        var errs = new Set((data && data.errors) || []), pend = new Set((data && data.pending) || []);
        var info = (data && data.info) || {};
        var t = now();
        batch.forEach(function (cs) {
          var old = before[cs];
          if (errs.has(cs) || pend.has(cs)) {
            if (old) { old.recheck = ''; old.recheckAfter = t + (pend.has(cs) && !errs.has(cs) ? PENDING_TTL : RECHECK_BACKOFF_MS); rechecks.delete(cs); return; }
            var stillRunning = pend.has(cs) && !errs.has(cs);       // the server is still looking: not a failure, ask again soon
            entries.set(cs, { state: 'error', route: null, at: t, pendingServer: stillRunning, retryMs: stillRunning ? PENDING_TTL : ERROR_TTL,
              fails: ((entries.get(cs) || {}).fails || 0) + (stillRunning ? 0 : 1) });
            return;
          }
          var e = entryFromWire(data && data.routes ? data.routes[cs] : null, info[cs], t);
          if (old) { e.recheck = 'done'; rechecks.delete(cs); }
          entries.set(cs, e);
        });
      }, function (err) {
        var t = now();
        batch.forEach(function (cs) {
          var old = before[cs];
          if (old) { old.recheck = ''; old.recheckAfter = t + RECHECK_BACKOFF_MS; rechecks.delete(cs); }
          else entries.set(cs, { state: 'error', route: null, at: t, fails: ((entries.get(cs) || {}).fails || 0) + 1 });
        });
        if (err && (err.status === 429 || err.status === 503)) blockedUntil = now() + Math.max(15000, (err.retryAfterS || 0) * 1000);
        else blockedUntil = now() + 5000;
      }).then(function () {
        running = false;
        if (opts.onChange) opts.onChange();
        setTimeout(flush, 50);        // more to do? (sequential, never concurrent)
      });
    }

    function normalizeItems(items) {
      var seen = new Set(), out = [];
      (items || []).forEach(function (it) {
        var raw = typeof it === 'string' ? it : it && (it.callsign || it.key);
        var cs = upper(raw);
        var cls = classifyCallsign(cs, it && typeof it === 'object' ? it.ac : null);
        if (!lookupClass(cls) || seen.has(cs)) return;
        seen.add(cs); out.push(cs);
      });
      return out;
    }

    function sameDecision(a, b) {
      return a.state === b.state && a.route === b.route && a.confidence === b.confidence && a.kind === b.kind && a.message === b.message;
    }

    return {
      /** Ask for these callsigns (priority order). Unknown ones are fetched, known ones are memoised. */
      request: function (items) {
        wanted = normalizeItems(items);
        prune();
        flush();
      },
      get: function (callsign) { return entries.get(routable(callsign)) || null; },
      routable: routable,

      /** The decision for one aircraft right now. item = { hex, callsign|key, ac }; pos defaults to the aircraft's own position. */
      resolve: function (item, pos) {
        var ac = item.ac || {};
        var cs = upper(item.callsign || item.key || ac.callsign);
        var p = pos || ac;
        var entry = routable(cs) ? entries.get(cs) || null : null;
        var d = resolveRoute(entry, { lat: p.lat, lon: p.lon, trackDeg: ac.trackDeg, gsKt: ac.gsKt, vsFpm: ac.vsFpm, onGround: ac.onGround },
          { callsign: cs, reg: ac.reg, type: ac.type, category: ac.category, military: ac.military });
        // no schedule leg fits: ask the second source once (adsbdb) before saying "mismatch"
        if (entry && entry.state === 'ok' && d.needsRecheck && !entry.recheck && now() >= (entry.recheckAfter || 0)) {
          entry.recheck = 'wanted';
          rechecks.add(cs);
          setTimeout(flush, 0);
        }
        // hysteresis: a route that was fine is only withdrawn after it has failed to fit for HOLD_MS
        var key = (item.hex || '') + '|' + cs;
        var prev = verdicts.get(key);
        if (prev && prev.decision.state === 'ok' && d.state === 'mismatch') {
          if (!prev.badSince) prev.badSince = now();
          if (now() - prev.badSince < HOLD_MS) return prev.decision;
        }
        if (entry && (entry.recheck === 'wanted' || entry.recheck === 'running') && d.state === 'mismatch') {
          d = noneDecision('rechecking', { state: 'pending', message: COPY.rechecking });
        }
        if (d.state === 'ok') {
          if (prev && sameDecision(prev.decision, d)) { prev.badSince = 0; return prev.decision; }
          verdicts.delete(key); verdicts.set(key, { decision: d, badSince: 0 });
          if (verdicts.size > MAX_VERDICTS) verdicts.delete(verdicts.keys().next().value);
          return d;
        }
        if (prev) verdicts.delete(key);
        return d;
      },
      _entries: entries
    };
  }

  // ----------------------------------------------------------------------------------- predictions

  /**
   * Closest-approach predictions for everything that could matter to someone standing at `observer`.
   *
   * Tiers (both sorted by time of closest approach):
   *   overhead — will pass within `zoneM` of the observer within `horizonS`, above the horizon
   *   nearby   — passes within `nearbyM` (>= 3x the zone, 15–40 km) within 20 min
   *
   * items: { rec, pred (Geo.closestApproach), look (current az/el/slant), tier, vis (Geo.visibility), pos }
   */
  function predict(records, observer, now, opts) {
    opts = opts || {};
    var zoneM = opts.zoneM || 5000;
    var horizonS = opts.horizonS || 1800;
    var nearbyM = Math.min(40000, Math.max(15000, zoneM * 3));
    var obs = { lat: observer.lat, lon: observer.lon, altM: observer.altM || 0 };
    var overhead = [], nearby = [], visibleNow = [];

    for (var i = 0; i < records.length; i++) {
      var rec = records[i], ac = rec.ac;
      if (ac.onGround) continue;
      var tp = Geo.deadReckon(ac, now, rec.t0, DEAD_RECKON);
      var alt = isNum(tp.altFt) ? tp.altFt : (isNum(ac.altGeomFt) ? ac.altGeomFt : null);
      if (alt === null) continue;
      var d0 = Geo.haversineM(obs.lat, obs.lon, tp.lat, tp.lon);
      var speed = isNum(ac.gsKt) ? ac.gsKt * Geo.KT : 0;
      if (d0 > speed * horizonS + nearbyM) continue;                       // cannot get close in time
      var moving = {
        lat: tp.lat, lon: tp.lon, altFt: alt, gsKt: ac.gsKt, trackDeg: ac.trackDeg, vsFpm: ac.vsFpm, onGround: false
      };
      var pred = Geo.closestApproach(obs, moving, { maxS: horizonS });
      if (!pred) continue;
      var look = null;
      if (d0 < 120000) look = Geo.lookAngles(obs, { lat: tp.lat, lon: tp.lon, altM: alt * Geo.FT });
      var item = { rec: rec, pred: pred, look: look, pos: { lat: tp.lat, lon: tp.lon, altFt: alt }, tier: '' };
      if (pred.minGroundM <= zoneM && pred.elevationDeg > 0) item.tier = 'overhead';
      else if (pred.minGroundM <= nearbyM && pred.tcaS <= 1200 && pred.elevationDeg > -2) item.tier = 'nearby';
      else continue;
      item.vis = Geo.visibility(pred.minSlantM, pred.elevationDeg, ac.category, alt, opts.units);
      (item.tier === 'overhead' ? overhead : nearby).push(item);
    }
    function byTime(a, b) { return a.pred.tcaS - b.pred.tcaS || a.pred.minGroundM - b.pred.minGroundM; }
    overhead.sort(byTime); nearby.sort(byTime);
    return { overhead: overhead, nearby: nearby, zoneM: zoneM, nearbyM: nearbyM };
  }

  return {
    MAX_RADIUS_NM: MAX_RADIUS_NM, MIN_RADIUS_NM: MIN_RADIUS_NM, OBSERVER_RADIUS_NM: OBSERVER_RADIUS_NM, POLL_MS: POLL_MS,
    DATA_TTL_S: DATA_TTL_S, STALE_DATA_S: STALE_DATA_S, WIDE_DATA_TTL_S: WIDE_DATA_TTL_S, WIDE_STALE_DATA_S: WIDE_STALE_DATA_S, WIDE_RADIUS_NM: WIDE_RADIUS_NM, staleDataS: staleDataS, syncClock: syncClock,
    viewQuery: viewQuery, chooseView: chooseView, planQueries: planQueries, queryUrl: queryUrl, circleCovers: circleCovers,
    RADIUS_LADDER: RADIUS_LADDER, OFFVIEW_GRACE_MS: OFFVIEW_GRACE_MS,
    fetchJson: fetchJson, withBase: withBase, createPoller: createPoller, createStore: createStore,
    createRouteBook: createRouteBook, routable: routable, routePlausibility: routePlausibility, predict: predict,
    classifyCallsign: classifyCallsign, resolveRoute: resolveRoute, chooseLeg: chooseLeg, entryFromWire: entryFromWire,
    ROUTE_CLASS_TABLES: { bizjetPrefixes: BIZJET_PREFIXES, lightGaTypes: LIGHT_GA_TYPES }
  };
});
