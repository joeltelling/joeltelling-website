/*!
 * Fleet — the data model behind the map (no DOM, UMD so it can be unit-tested in Node).
 *
 *   Fleet.viewQuery(center, corners)        map view  -> /api/aircraft query (radius derived from the view)
 *   Fleet.planQueries(view, observer)       the 1–2 requests needed per poll (view + observer neighbourhood)
 *   Fleet.createPoller(opts)                coalescing poller: never overlaps, aborts stale requests,
 *                                           pauses when hidden, backs off on 429 / network errors
 *   Fleet.createStore()                     aircraft records, merged by hex, dead-reckoned every frame,
 *                                           with eased corrections and an observed trail per aircraft
 *   Fleet.createRouteBook(opts)             memoised, batched /api/routes lookups
 *   Fleet.routePlausibility(route, pos)     "is this origin→destination really this aircraft's route?"
 *   Fleet.predict(records, observer, now)   closest-approach predictions -> overhead / nearby tiers
 *
 * Units follow the rest of the app: degrees, metres, seconds; aircraft in feet / knots / ft per min.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./geo.js'));
  else root.Fleet = factory(root.Geo);
})(typeof self !== 'undefined' ? self : this, function (Geo) {
  'use strict';

  var NM = Geo.NM;
  var MAX_RADIUS_NM = 500;        // hard cap of /api/aircraft
  var MIN_RADIUS_NM = 25;
  var OBSERVER_RADIUS_NM = 100;   // observer neighbourhood that is always covered (spec asks for >= 60 nm)
  var POLL_MS = 5000;
var FETCH_TIMEOUT_MS = 12000;   // client-side deadline of every request: a hung connection must never wedge the app
var POLL_WATCHDOG_MS = 15000;   // a whole poll (1-2 requests) that is still in flight after this long is abandoned and retried
var REFRESH_GAP_MS = 2500;      // min gap between polls triggered by panning/zooming (server allows ~60 req/min, a poll is 1-2 requests)
var CLOCK_WINDOW_MS = 10 * 60 * 1000;
  var EASE_MS = 1600;             // how long a position correction is smoothed out
  var GRACE_MS = 12000;           // an aircraft missing from a response survives this long (upstream hiccups)
  var TRAIL_MAX = 90;
  var TRAIL_MAX_AGE_MS = 15 * 60 * 1000;
  var DEAD_RECKON = { maxDtS: 90 };

  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function round(v, d) { var k = Math.pow(10, d); return Math.round(v * k) / k; }

  // ---------------------------------------------------------------------------------------- queries

  /**
   * The query that covers the whole map view: the circle around the view centre through the farthest
   * corner (+5 %). Radius is at least 25 nm and at most 500 nm (the server cap); `capped` says the
   * view is bigger than what the server will serve.
   */
  function viewQuery(center, corners) {
    var far = 0;
    for (var i = 0; i < corners.length; i++) {
      far = Math.max(far, Geo.haversineM(center.lat, center.lon, corners[i].lat, corners[i].lon));
    }
    var wanted = Math.max(MIN_RADIUS_NM, Math.ceil(far / NM * 1.05));
    return {
      lat: round(center.lat, 3), lon: round(center.lon, 3),
      radiusNm: Math.min(MAX_RADIUS_NM, wanted), wantedNm: wanted, capped: wanted > MAX_RADIUS_NM, role: 'view'
    };
  }

  /** The requests for one poll: the view, plus the observer's neighbourhood if the view does not already cover it. */
  function planQueries(view, observer) {
    var queries = [view];
    if (observer) {
      var d = Geo.haversineM(view.lat, view.lon, observer.lat, observer.lon) / NM;
      if (d + OBSERVER_RADIUS_NM > view.radiusNm) {
        queries.push({ lat: round(observer.lat, 3), lon: round(observer.lon, 3), radiusNm: OBSERVER_RADIUS_NM, role: 'observer' });
      }
    }
    return queries;
  }

  function queryUrl(q) {
    return '/api/aircraft?lat=' + q.lat + '&lon=' + q.lon + '&radiusNm=' + Math.round(q.radiusNm);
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
   */
  function fetchJson(url, signal, timeoutMs) {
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
    return fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' }, cache: 'no-store' }).then(function (res) {
      if (!res.ok) {
        var ra = parseFloat(res.headers.get('Retry-After'));
        throw HttpFail(res.status, isNum(ra) ? ra : 0);
      }
      return res.json();        // the deadline also covers reading the body
    }).then(function (v) { done(); return v; }, fail);
  }

  // ------------------------------------------------------------------------------------------ poller

  /**
   * opts: { getPlan() -> {queries, key}, onResult(responses, {partial, receivedAt}), onStatus(status),
   *         fetchJson?, intervalMs?, now? }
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
      timer = setTimeout(function () { timer = null; run(); }, Math.max(0, ms));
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
          var base = Math.min(60000, 5000 * Math.pow(2, failures - 1));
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
        try { p = Promise.resolve(fetcher(queryUrl(q), ctrl.signal)); } catch (e) { p = Promise.reject(e); }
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
      if (wait > 50) schedule(wait); else run();
    };
    self.setHidden = function (h) {
      hidden = !!h;
      if (hidden) { clear(); abortInflight(); emit('paused'); }
      else if (started) { failures = Math.min(failures, 1); run(); }
    };
    self.state = function () { return { inflight: !!inflight, failures: failures, lastOkAt: lastOkAt, nextAt: nextAt, hidden: hidden }; };
    return self;
  }

  // -------------------------------------------------------------------------------------------- store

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
    function clockBase(receivedAt, diff, stale) {
      // a jump bigger than any plausible data age: the client clock was changed (or this is the first sample after sleep)
      var floor = Infinity, i;
      clockSamples = clockSamples.filter(function (c) { return receivedAt - c.at < CLOCK_WINDOW_MS; });
      for (i = 0; i < clockSamples.length; i++) floor = Math.min(floor, clockSamples[i].diff);
      if (floor !== Infinity && diff - floor > 60000 && !stale) { clockSamples = []; floor = Infinity; }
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
    /** Estimated (client clock - server clock) in ms, or null before the first response. */
    self.clockOffsetMs = function () {
      if (!clockSamples.length) return null;
      return Math.min.apply(null, clockSamples.map(function (c) { return c.diff; }));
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

    /** Merge one or more /api/aircraft responses. Returns the number of aircraft now known. */
    self.ingest = function (responses, receivedAt) {
      var merged = new Map();             // hex -> {ac, t0}
      var stale = false;
      responses.forEach(function (resp) {
        if (!resp || !Array.isArray(resp.aircraft)) return;
        if (resp.stale) stale = true;
        var t = dataTime(resp, receivedAt);
        resp.aircraft.forEach(function (ac) {
          if (!ac || !ac.hex || !isNum(ac.lat) || !isNum(ac.lon)) return;
          var eff = t - (isNum(ac.posAgeS) ? ac.posAgeS * 1000 : 0);        // when this fix was actually valid
          var prev = merged.get(ac.hex);
          if (!prev || eff > prev.eff) merged.set(ac.hex, { ac: ac, t0: t, eff: eff });
        });
      });

      merged.forEach(function (m, hex) {
        var rec = map.get(hex);
        var ac = m.ac;
        if (!rec) {
          rec = { hex: hex, ac: ac, t0: m.t0, eff: m.eff, born: receivedAt, lastSeen: receivedAt, kind: 'unknown', trail: [],
                  dLat: ac.lat, dLon: ac.lon, dAlt: ac.altFt, dT: 0, ox: 0, oy: 0, easeStart: 0, key: '' };
          map.set(hex, rec);
        } else if (m.eff <= rec.eff) {
          rec.lastSeen = receivedAt;      // same or older fix than we already have (e.g. a cached response): keep ours
          return;
        } else {
          // Ease: the new fix will say the aircraft is somewhere slightly different from where we drew it.
          var oldLat = rec.dLat, oldLon = rec.dLon, fresh = receivedAt - rec.dT < 1200;
          rec.ac = ac; rec.t0 = m.t0; rec.eff = m.eff; rec.lastSeen = receivedAt;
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
      map.forEach(function (rec, hex) { if (receivedAt - rec.lastSeen > GRACE_MS) map.delete(hex); });
      list = Array.from(map.values());
      self.lastResponse = { receivedAt: receivedAt, stale: stale, count: merged.size };
      return map.size;
    };

    self.clear = function () { map.clear(); list = []; };
    return self;
  }

  // ---------------------------------------------------------------------------------------- routes

  var CALLSIGN_RE = /^[A-Z0-9]{2,8}$/;
  var TAIL_NUMBER_RE = /^N\d[0-9A-Z]{0,5}$/;   // US general-aviation tail numbers: never in the route database

  /** Callsigns worth asking adsbdb about. */
  function routable(callsign) {
    var c = (callsign || '').trim().toUpperCase();
    return CALLSIGN_RE.test(c) && !TAIL_NUMBER_RE.test(c) ? c : '';
  }

  /**
   * Batched, memoised route lookups. entry = { state: 'pending'|'ok'|'none'|'error', route, at }
   * opts: { fetchJson?, onChange(), now? }
   */
  function createRouteBook(opts) {
    var now = opts.now || Date.now;
    var fetcher = opts.fetchJson || function (url) { return fetchJson(url); };
    var entries = new Map();
    var wanted = [];            // priority-ordered callsigns
    var running = false;
    var NONE_TTL = 20 * 60 * 1000, ERROR_TTL = 45 * 1000, OK_TTL = 6 * 3600 * 1000, MAX_ENTRIES = 600;
    var blockedUntil = 0;

    function needs(cs) {
      var e = entries.get(cs);
      if (!e) return true;
      if (e.state === 'pending') return false;
      var age = now() - e.at;
      return (e.state === 'ok' && age > OK_TTL) || (e.state === 'none' && age > NONE_TTL) || (e.state === 'error' && age > ERROR_TTL);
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
      var batch = [];
      for (var i = 0; i < wanted.length && batch.length < 40; i++) if (needs(wanted[i])) batch.push(wanted[i]);
      if (!batch.length) return;
      running = true;
      batch.forEach(function (cs) { entries.set(cs, { state: 'pending', route: null, at: now() }); });
      fetcher('/api/routes?callsigns=' + encodeURIComponent(batch.join(','))).then(function (data) {
        var errs = new Set((data && data.errors) || []);
        batch.forEach(function (cs) {
          var r = data && data.routes ? data.routes[cs] : null;
          if (errs.has(cs)) entries.set(cs, { state: 'error', route: null, at: now() });
          else if (r && r.origin && r.destination) entries.set(cs, { state: 'ok', route: r, at: now() });
          else entries.set(cs, { state: 'none', route: null, at: now() });
        });
      }, function (err) {
        batch.forEach(function (cs) { entries.set(cs, { state: 'error', route: null, at: now() }); });
        if (err && (err.status === 429 || err.status === 503)) blockedUntil = now() + Math.max(15000, (err.retryAfterS || 0) * 1000);
        else blockedUntil = now() + 5000;
      }).then(function () {
        running = false;
        if (opts.onChange) opts.onChange();
        setTimeout(flush, 50);        // more to do? (sequential, never concurrent)
      });
    }

    return {
      /** Ask for these callsigns (priority order). Unknown ones are fetched, known ones are memoised. */
      request: function (callsigns) {
        var seen = new Set(), out = [];
        callsigns.forEach(function (c) { var k = routable(c); if (k && !seen.has(k)) { seen.add(k); out.push(k); } });
        wanted = out;
        prune();
        flush();
      },
      get: function (callsign) { return entries.get(routable(callsign)) || null; },
      routable: routable,
      _entries: entries
    };
  }

  /**
   * Plausibility of a route for an aircraft at `pos` ({lat, lon, trackDeg, gsKt, onGround}).
   * A route is rejected (stale / mismatched callsign reuse) when the aircraft is
   *   - more than 400 km off the origin→destination great circle, or
   *   - more than 250 km beyond either end along that circle, or
   *   - flying more than 100° away from the bearing to the destination while far (> 150 km) from both ends.
   * Aircraft within 30 km of either airport are always accepted (taxi, take-off, approach and go-arounds).
   * Returns { ok, reason }.
   */
  function routePlausibility(route, pos) {
    var o = route && route.origin, d = route && route.destination;
    if (!o || !d || !isNum(o.lat) || !isNum(o.lon) || !isNum(d.lat) || !isNum(d.lon)) return { ok: false, reason: 'incomplete route' };
    var dO = Geo.haversineM(pos.lat, pos.lon, o.lat, o.lon);
    var dD = Geo.haversineM(pos.lat, pos.lon, d.lat, d.lon);
    if (dO < 30000 || dD < 30000) return { ok: true, reason: 'near an airport' };
    var total = Geo.haversineM(o.lat, o.lon, d.lat, d.lon);
    if (total < 20000) {                                   // round trip to the same field
      return dO > 400000 ? { ok: false, reason: 'far from the airport' } : { ok: true, reason: '' };
    }
    var xt = Geo.crossTrackM({ lat: o.lat, lon: o.lon }, { lat: d.lat, lon: d.lon }, { lat: pos.lat, lon: pos.lon });
    if (Math.abs(xt.crossM) > 400000) return { ok: false, reason: 'off the route by ' + Math.round(Math.abs(xt.crossM) / 1000) + ' km' };
    if (xt.alongM < -250000 || xt.alongM > total + 250000) return { ok: false, reason: 'beyond the ends of the route' };
    if (isNum(pos.trackDeg) && isNum(pos.gsKt) && pos.gsKt > 50 && !pos.onGround && dO > 150000 && dD > 150000) {
      var brg = Geo.bearingDeg(pos.lat, pos.lon, d.lat, d.lon);
      if (Math.abs(Geo.norm180(pos.trackDeg - brg)) > 100) return { ok: false, reason: 'heading away from the destination' };
    }
    return { ok: true, reason: '' };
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
    viewQuery: viewQuery, planQueries: planQueries, queryUrl: queryUrl, circleCovers: circleCovers,
    fetchJson: fetchJson, withBase: withBase, createPoller: createPoller, createStore: createStore,
    createRouteBook: createRouteBook, routable: routable, routePlausibility: routePlausibility, predict: predict
  };
});
