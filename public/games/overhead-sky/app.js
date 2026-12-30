/*!
 * Overhead Sky — application shell: map, observer pin, panel, detail card, settings.
 *
 * Data flow
 *   Fleet.poller  --/api/aircraft-->  Fleet.store (merge by hex, dead-reckon, ease)  -->  TrafficLayer (canvas)
 *                                          |
 *                                          +--> 1 Hz: Fleet.predict (closest approach) --> cards, banner, sky chart
 *   Fleet.routeBook --/api/routes--> origin/destination per callsign --> route lines (drawn by the layer)
 *
 * Globals used: L (Leaflet), Geo, PlaneArt, SkyView, Fleet, TrafficLayer. No inline scripts (CSP).
 */
(function () {
  'use strict';

  // ================================================================================== helpers
  var $ = function (sel, el) { return (el || document).querySelector(sel); };
  var $$ = function (sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); };
  var NM = Geo.NM;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function debounce(fn, ms) {
    var t = null;
    return function () { var a = arguments, self = this; clearTimeout(t); t = setTimeout(function () { fn.apply(self, a); }, ms); };
  }
  function setText(el, text) { if (el && el._t !== text) { el._t = text; el.textContent = text; } }
  function setAttr(el, name, v) { if (el && el['_a' + name] !== v) { el['_a' + name] = v; el.setAttribute(name, v); } }
  function toggleHidden(el, hidden) { if (el && el.hidden !== hidden) el.hidden = hidden; }
  function wrapLon(lon) { return ((lon + 540) % 360) - 180; }

  var WORDS = { N: 'north', NE: 'north-east', E: 'east', SE: 'south-east', S: 'south', SW: 'south-west', W: 'west', NW: 'north-west' };
  function dirWord(deg) { return WORDS[Geo.compass(deg, 8)] || ''; }

  /** m:ss (or h:mm:ss) for the big countdowns. */
  function fmtClock(s) {
    s = Math.max(0, Math.round(s));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') + m : m) + ':' + (sec < 10 ? '0' : '') + sec;
  }
  function fmtCoord(lat, lon) {
    return Math.abs(lat).toFixed(3) + '°' + (lat >= 0 ? 'N' : 'S') + ', ' + Math.abs(lon).toFixed(3) + '°' + (lon >= 0 ? 'E' : 'W');
  }

  // ================================================================================ settings
  var STORE_KEY = 'overheadsky.v1';
  var DEFAULTS = {
    units: /^en-(US|LR|MM)\b/i.test(navigator.language || '') ? 'mi' : 'km',
    basemap: null,            // null = follow the colour scheme
    zoneKm: 5, showRoutes: true, routesAll: false, alertSound: false, iconScale: 1, ui: 'auto', theme: 'auto',
    observer: null, view: null,
    layout: 'auto',           // 'auto' | 'map' | 'strip'
    dome: null                // sky dome options (rotation, mirror, flip, colour, labels...): see Ceiling.normalizeOptions
  };
  var settings = (function load() {
    var s = {}, k;
    for (k in DEFAULTS) s[k] = DEFAULTS[k];
    try {
      var saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (saved && typeof saved === 'object') for (k in DEFAULTS) if (saved[k] !== undefined) s[k] = saved[k];
    } catch (e) { /* private mode / corrupt value: fall back to defaults */ }
    if (['km', 'mi', 'nm'].indexOf(s.units) < 0) s.units = 'km';
    if ([1, 3, 5, 10].indexOf(s.zoneKm) < 0) s.zoneKm = 5;
    if (!(s.iconScale > 0.5 && s.iconScale < 2.1)) s.iconScale = 1;
    if (['auto', 'map', 'strip'].indexOf(s.layout) < 0) s.layout = 'auto';
    s.dome = Ceiling.normalizeOptions(s.dome);
    s.dome.calibration = false;                      // never start in calibration
    return s;
  })();
  function saveSettings() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch (e) { /* storage unavailable */ }
  }

  // ==================================================================================== state
  var state = {
    observer: null,            // {lat, lon, label}
    selected: null,            // hex
    selRec: null,              // last known record of the selected aircraft
    preds: null,               // Fleet.predict result
    meta: { source: '', stale: false, capped: false, radiusNm: 0, wantedNm: 0, clamped: false, partial: false },
    poll: { phase: 'loading', failures: 0, lastOkAt: 0, nextAt: 0, status: 0 },
    loaded: false,
    geoMsg: '',
    lastPlan: null,
    showAllNearby: false,
    offline: typeof navigator.onLine === 'boolean' ? !navigator.onLine : false
  };

  // ======================================================================= map + basemaps
  // Note: Carto's free raster tiles now return an "API KEY REQUIRED" watermark, so the light and dark styles are
  // Esri's Light/Dark Gray canvases (same allow-listed host as the satellite imagery), each with its label overlay.
  var ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  var OSM_ATTR = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
  var ESRI_ATTR = 'Tiles © <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a>';
  var BASEMAPS = {
    light: { label: 'Light', dark: false, layers: [
      { url: ESRI + 'Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', attribution: ESRI_ATTR + ' — Esri, HERE, Garmin, © OpenStreetMap contributors', maxNativeZoom: 16, maxZoom: 19 },
      { url: ESRI + 'Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', maxNativeZoom: 16, maxZoom: 19 }] },
    osm:   { label: 'Streets', dark: false, layers: [
      { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', subdomains: 'abc', attribution: OSM_ATTR, maxZoom: 19 }] },
    dark:  { label: 'Dark', dark: true, layers: [
      { url: ESRI + 'Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', attribution: ESRI_ATTR + ' — Esri, HERE, Garmin, © OpenStreetMap contributors', maxNativeZoom: 16, maxZoom: 19 },
      { url: ESRI + 'Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', maxNativeZoom: 16, maxZoom: 19 }] },
    sat:   { label: 'Satellite', dark: true, layers: [
      { url: ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', attribution: ESRI_ATTR + ' — Source: Esri, Maxar, Earthstar Geographics', maxNativeZoom: 18, maxZoom: 19 }] }
  };

  var schemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
  function isDarkUI() {
    return settings.theme === 'dark' || (settings.theme === 'auto' && schemeQuery.matches);
  }
  function basemapId() { return BASEMAPS[settings.basemap] ? settings.basemap : (isDarkUI() ? 'dark' : 'light'); }

  var startHash = parseHash(location.hash), startParams = parseParams(location.hash);
  var US_OVERVIEW = { lat: 39.5, lon: -98.35, zoom: 4 };

  var initial = (function () {
    if (startHash) return { obs: { lat: startHash.lat, lon: startHash.lon }, zoom: startHash.zoom || 11 };
    if (settings.observer && isNum(settings.observer.lat) && isNum(settings.observer.lon)) {
      var v = settings.view;
      return { obs: settings.observer, zoom: v && isNum(v.zoom) ? v.zoom : 11, center: v && isNum(v.lat) ? v : null };
    }
    if (settings.view && isNum(settings.view.lat) && isNum(settings.view.lon) && isNum(settings.view.zoom)) return { obs: null, center: settings.view, zoom: settings.view.zoom };
    return { obs: null, zoom: US_OVERVIEW.zoom, center: US_OVERVIEW };
  })();

  var map = L.map('map', {
    zoomControl: false, attributionControl: true, worldCopyJump: true, minZoom: 3, maxZoom: 18,
    zoomAnimation: !prefersReducedMotion(), fadeAnimation: !prefersReducedMotion(), markerZoomAnimation: !prefersReducedMotion(),
    zoomSnap: 1, zoomDelta: 1, wheelPxPerZoomLevel: 90, keyboard: true, tap: true
  });
  map.attributionControl.setPrefix(false);
  var c0 = initial.center || initial.obs || US_OVERVIEW;
  map.setView([c0.lat, c0.lon], clamp(initial.zoom, 3, 18), { animate: false });

  var tileLayer = null;
  function applyBasemap() {
    var id = basemapId(), b = BASEMAPS[id];
    if (tileLayer) map.removeLayer(tileLayer);
    tileLayer = L.layerGroup(b.layers.map(function (l) {
      return L.tileLayer(l.url, {
        subdomains: l.subdomains || 'abc', attribution: l.attribution || '', maxZoom: l.maxZoom, maxNativeZoom: l.maxNativeZoom || l.maxZoom,
        detectRetina: false, crossOrigin: false, referrerPolicy: 'no-referrer'
      });
    })).addTo(map);
    document.documentElement.dataset.basemap = id;
    $$('input[name=basemap], input[name=basemap2]').forEach(function (r) { r.checked = r.value === id; });
    // aircraft outlines / label chips that read on this basemap
    layer.setTheme(b.dark
      ? { outline: '#ffffff', chip: 'rgba(12,20,34,.88)', chipInk: '#f4f7fb' }
      : { outline: '#0b1626', chip: 'rgba(255,255,255,.9)', chipInk: '#0b1626' });
  }

  // =============================================================== fleet, routes, traffic layer
  var store = Fleet.createStore(PlaneArt.kindFor);
  var photoFail = new Set();
  var silhouettes = new Map();
  /** Insertion-ordered caches (Map/Set) must not grow without bound in an always-on session: drop the oldest. */
  function capCache(c, max) {
    while (c.size > max) c.delete(c.keys().next().value);
  }

  var routeBook = Fleet.createRouteBook({ onChange: function () { refreshRouteSet(); if (state.selected) updateDetailRoute(); renderLists(); } });

  function labelFor(rec) {
    var ac = rec.ac;
    var name = ac.callsign || ac.reg || rec.hex.toUpperCase();
    return isNum(rec.dAlt) && !ac.onGround ? name + ' · ' + Geo.fmtAlt(rec.dAlt, settings.units) : (ac.onGround ? name + ' · ground' : name);
  }

  var layer = new TrafficLayer({
    positionFn: store.position,
    lookup: function (hex) { return store.get(hex); },
    labelFn: labelFor,
    iconScale: settings.iconScale
  });
  layer.addTo(map);

  // observer pin + overhead zone + coverage ring + airport markers
  var obsMarker = null, zoneCircle = null, capRing = null, airportMarkers = [];
  var obsIcon = L.divIcon({
    className: 'obs-pin', iconSize: [48, 48], iconAnchor: [24, 24],      // 48 px: a finger-sized thing to grab and drag
    html: '<span class="obs-pulse"></span><span class="obs-core"></span>'
  });

  function setObserver(o, opts) {
    opts = opts || {};
    if (!o) {
      state.observer = null; settings.observer = null; saveSettings();
      if (obsMarker) { map.removeLayer(obsMarker); obsMarker = null; }
      if (zoneCircle) { map.removeLayer(zoneCircle); zoneCircle = null; }
      layer.setObserver(null);
      writeHash();
      refreshAll(true);
      return;
    }
    var lat = clamp(o.lat, -85, 85), lon = wrapLon(o.lon);
    if (state.geoMsg) { state.geoMsg = ''; renderNotices(); }        // "location denied" is moot once the user has chosen a spot
    state.observer = { lat: lat, lon: lon, label: o.label || fmtCoord(lat, lon) };
    settings.observer = state.observer; saveSettings();
    layer.setObserver(state.observer);
    var ll = [lat, lon];
    if (!obsMarker) {
      obsMarker = L.marker(ll, { icon: obsIcon, draggable: true, keyboard: true, zIndexOffset: 1000, title: 'You are here — drag to move', alt: 'Your position' }).addTo(map);
      obsMarker.on('dragend', function () {
        var p = obsMarker.getLatLng();
        setObserver({ lat: p.lat, lon: p.lng });
      });
    } else obsMarker.setLatLng(ll);
    if (!zoneCircle) {
      zoneCircle = L.circle(ll, { radius: settings.zoneKm * 1000, className: 'zone-ring', interactive: false,
        color: '#ffb020', weight: 2, dashArray: '7 7', fillColor: '#ffb020', fillOpacity: 0.09 }).addTo(map);
    } else zoneCircle.setLatLng(ll);
    zoneCircle.setRadius(settings.zoneKm * 1000);
    if (opts.fly) revealLatLng(ll, opts.zoom || Math.max(map.getZoom(), 11), true);
    writeHash();
    refreshAll(true);
    if (opts.toast) toast(opts.toast);
  }

  // ---- URL hash: #lat,lon,zoom[&mode=ceiling|strip|map][&rot=90][&mirror=1][&flipv=1][&theme=night][&labels=full][&minel=5]
  function parseHash(h) {
    var m = /^#?(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?/.exec(h || '');
    if (!m) return null;
    var lat = parseFloat(m[1]), lon = parseFloat(m[2]), z = m[3] ? parseFloat(m[3]) : null;
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null;
    return { lat: lat, lon: lon, zoom: z != null ? clamp(Math.round(z), 3, 18) : null };
  }
  /** The `&key=value` part of the hash, validated: { mode, rot, mirror, flipv, theme, labels, minel } (absent keys are left out). */
  function parseParams(h) {
    var out = {}, parts = String(h || '').replace(/^#/, '').split('&').slice(1);
    // `#mode=ceiling` without coordinates has the first parameter in slot 0
    var first = String(h || '').replace(/^#/, '').split('&')[0];
    if (first.indexOf('=') > 0) parts.unshift(first);
    parts.forEach(function (kv) {
      var i = kv.indexOf('='); if (i < 1) return;
      var k = kv.slice(0, i), v = decodeURIComponent(kv.slice(i + 1));
      if (k === 'mode' && ['ceiling', 'strip', 'map'].indexOf(v) >= 0) out.mode = v;
      else if (k === 'rot' && isFinite(+v)) out.rot = ((Math.round(+v) % 360) + 360) % 360;
      else if (k === 'mirror') out.mirror = v === '1' || v === 'true';
      else if (k === 'flipv') out.flipv = v === '1' || v === 'true';
      else if (k === 'theme' && ['auto', 'night', 'contrast'].indexOf(v) >= 0) out.theme = v;
      else if (k === 'labels' && ['none', 'callsign', 'full'].indexOf(v) >= 0) out.labels = v;
      else if (k === 'minel' && isFinite(+v)) out.minel = clamp(+v, 0, 45);
    });
    return out;
  }
  /** Everything that is not the default, as `key=value` pairs (so a plain pin link stays `#lat,lon,zoom`). */
  function hashParams() {
    var d = domeOpts, out = [];
    if (!d) return out;
    if (state.mode === 'ceiling') out.push('mode=ceiling');
    else if (layoutPref() === 'strip') out.push('mode=strip');
    else if (layoutPref() === 'map' && STRIP_MQ.matches) out.push('mode=map');
    if (d.rotationDeg) out.push('rot=' + Math.round(d.rotationDeg));
    if (d.mirror) out.push('mirror=1');
    if (d.flipVertical) out.push('flipv=1');
    if (d.theme !== 'auto') out.push('theme=' + d.theme);
    if (d.labelDetail !== 'callsign') out.push('labels=' + d.labelDetail);
    if (d.minElevationDeg !== 3) out.push('minel=' + d.minElevationDeg);
    return out;
  }
  var lastHash = '';
  function writeHash() {
    var parts = [];
    if (state.observer) parts.push(state.observer.lat.toFixed(4) + ',' + state.observer.lon.toFixed(4) + ',' + map.getZoom());
    parts = parts.concat(hashParams());
    var h = parts.length ? '#' + parts.join('&') : '';
    if (h === lastHash) return;
    lastHash = h;
    try { history.replaceState(null, '', h || location.pathname + location.search); } catch (e) { /* sandboxed */ }
  }

  // ---- keeping the pin clear of the panel --------------------------------------------------------
  var SHEET_MQ = window.matchMedia('(max-width: 760px), (max-aspect-ratio: 4/5) and (max-width: 1100px)');
  /** Bottom-sheet layout (phones / portrait). The strip layout (wide + short screens) never uses it. */
  function sheetMode() { return SHEET_MQ.matches && document.documentElement.dataset.layout !== 'strip'; }
  function mapInsets() {
    var r = $('#panel').getBoundingClientRect(), S = $('#search').getBoundingClientRect();
    var app = $('#app').dataset.panel;
    if (document.documentElement.dataset.layout === 'strip') return { left: 0, top: 8, right: 0, bottom: 0 };        // the map is its own pane
    if (sheetMode()) return { left: 0, top: S.bottom + 8, right: 0, bottom: Math.max(0, innerHeight - r.top) };
    return { left: app === 'closed' ? 0 : r.right + 12, top: 8, right: 0, bottom: 0 };
  }
  /** Centre `ll` in the part of the map that is not covered by the panel. */
  function revealLatLng(ll, zoom, animate) {
    var ins = mapInsets(), size = map.getSize();
    var vis = L.point((ins.left + size.x - ins.right) / 2, (ins.top + size.y - ins.bottom) / 2);
    var z = zoom == null ? map.getZoom() : zoom;
    var p = map.project(ll, z).subtract(vis.subtract(size.divideBy(2)));
    var c = map.unproject(p, z);
    if (animate && !prefersReducedMotion()) map.flyTo(c, z, { duration: 0.9 }); else map.setView(c, z, { animate: false });
  }
  function ensureVisible(ll) {
    var ins = mapInsets(), size = map.getSize(), p = map.latLngToContainerPoint(ll), pad = 56;
    var dx = 0, dy = 0;
    if (p.x < ins.left + pad) dx = p.x - (ins.left + pad); else if (p.x > size.x - ins.right - pad) dx = p.x - (size.x - ins.right - pad);
    if (p.y < ins.top + pad) dy = p.y - (ins.top + pad); else if (p.y > size.y - ins.bottom - pad) dy = p.y - (size.y - ins.bottom - pad);
    if (dx || dy) map.panBy([dx, dy], { animate: !prefersReducedMotion() });
  }
  function prefersReducedMotion() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }

  // ================================================================================== polling
  function currentView() {
    var b = map.getBounds(), c = map.getCenter();
    var corners = [b.getNorthEast(), b.getNorthWest(), b.getSouthEast(), b.getSouthWest()].map(function (p) { return { lat: p.lat, lon: p.lng }; });
    return Fleet.viewQuery({ lat: c.lat, lon: wrapLon(c.lng) }, corners);
  }
  function getPlan() {
    var view = currentView();
    var queries = Fleet.planQueries(view, state.observer);
    var key = queries.map(function (q) { return [Math.round(q.lat * 20), Math.round(q.lon * 20), Math.ceil(q.radiusNm / 10)].join(','); }).join('|');
    return { queries: queries, key: key, view: view };
  }

  var poller = Fleet.createPoller({
    getPlan: getPlan,
    onResult: function (responses, meta) {
      var plan = meta.plan;
      state.lastPlan = plan;
      store.ingest(responses, meta.receivedAt);
      var first = responses[0];
      state.meta = {
        source: first.source || '', stale: responses.some(function (r) { return r.stale; }), clamped: responses.some(function (r) { return r.clamped; }),
        capped: plan.view.capped, wantedNm: plan.view.wantedNm, radiusNm: plan.view.radiusNm,
        partial: meta.partial || responses.some(function (r) { return r.partial; })
      };
      state.loaded = true;
      layer.setRecords(store.records());
      refreshAll(false);
    },
    onStatus: function (s) { state.poll = s; renderStatus(); renderNotices(); }
  });

  // Re-poll after the view changes (debounced). Skip when the data we already have covers the new view.
  var onViewChanged = debounce(function () {
    var plan = getPlan();
    var last = state.lastPlan;
    var covered = last && Date.now() - state.poll.lastOkAt < 8000 && plan.queries.every(function (q) {
      return last.queries.some(function (f) { return Fleet.circleCovers(f, q); });
    });
    if (!covered) poller.refresh();
    renderMapNote();
    try { settings.view = { lat: +map.getCenter().lat.toFixed(4), lon: +wrapLon(map.getCenter().lng).toFixed(4), zoom: map.getZoom() }; saveSettings(); } catch (e) { /* noop */ }
    writeHash();
  }, 350);
  map.on('moveend', onViewChanged);

  document.addEventListener('visibilitychange', function () {
    poller.setHidden(document.hidden);
    if (!document.hidden) { tick(true); }
  });
  window.addEventListener('online', function () { state.offline = false; poller.refresh({ force: true }); renderStatus(); renderNotices(); });
  window.addEventListener('offline', function () { state.offline = true; renderStatus(); renderNotices(); });

  // ============================================================== predictions + route selection
  var NEAREST_ROUTES = 60;

  /** Nearest airborne aircraft to the observer (or the map centre when there is no pin). */
  function nearestRecords(n) {
    var ref = state.observer || (function () { var c = map.getCenter(); return { lat: c.lat, lon: wrapLon(c.lng) }; })();
    var list = [];
    store.records().forEach(function (rec) {
      if (rec.ac.onGround) return;
      list.push({ rec: rec, d: Geo.haversineM(ref.lat, ref.lon, rec.ac.lat, rec.ac.lon) });
    });
    list.sort(function (a, b) { return a.d - b.d; });
    return list.slice(0, n).map(function (x) { return x.rec; });
  }

  var HUES = ['#2f6fed', '#e0457b', '#12a594', '#c76b00', '#8e4ec6', '#d6409f', '#3e8e41', '#0b8fc4'];
  function colorForHex(hex) {
    var h = 0;
    for (var i = 0; i < hex.length; i++) h = (h * 31 + hex.charCodeAt(i)) >>> 0;
    return HUES[h % HUES.length];
  }
  // lighten the tints on dark maps so they keep their contrast
  var DARK_HUES = ['#6ea0ff', '#ff7aa8', '#3fd6c0', '#ffa94d', '#c79bff', '#ff7fc8', '#7ddc7f', '#5cc8ff'];
  function lineColor(hex) {
    var h = 0;
    for (var i = 0; i < hex.length; i++) h = (h * 31 + hex.charCodeAt(i)) >>> 0;
    return (BASEMAPS[basemapId()].dark ? DARK_HUES : HUES)[h % HUES.length];
  }

  var routeStates = new Map();      // hex -> {state, route, reason}
  function routeStateFor(rec) {
    var cs = rec.key || '';
    var entry = routeBook.get(cs);
    if (!entry) return { state: Fleet.routable(cs) ? 'pending' : 'none', route: null };
    if (entry.state === 'ok') {
      var p = store.truePosition(rec, Date.now());
      var ok = Fleet.routePlausibility(entry.route, { lat: p.lat, lon: p.lon, trackDeg: rec.ac.trackDeg, gsKt: rec.ac.gsKt, onGround: rec.ac.onGround });
      return ok.ok ? { state: 'ok', route: entry.route } : { state: 'unverified', route: entry.route, reason: ok.reason };
    }
    return { state: entry.state === 'pending' ? 'pending' : entry.state === 'error' ? 'pending' : 'none', route: null };
  }
  function routeLabel(rs) {
    if (!rs.route) return '';
    var o = rs.route.origin, d = rs.route.destination;
    return (o.iata || o.icao || '?') + ' → ' + (d.iata || d.icao || '?');
  }

  /**
   * Choose which aircraft get route lines, ask for the missing routes, hand the set to the layer.
   *
   * Lines are the loudest thing on the map, so by default only the planes that matter are drawn: the selected one,
   * the "Look up!" planes and the first few "passing nearby" ones (<= ~9). Routes are still looked up for the 60
   * nearest planes (cards, hover, the unverified check); "all 60 nearest" is an opt-in setting.
   */
  var FOCUS_OVERHEAD = 6, FOCUS_NEARBY = 3;
  function refreshRouteSet() {
    var want = [];                         // records, priority order
    var seen = new Set();
    function add(rec) { if (rec && !seen.has(rec.hex)) { seen.add(rec.hex); want.push(rec); } }
    var selRec = state.selected ? store.get(state.selected) : null;
    var hasPin = !!state.observer;
    add(selRec);
    var focus = [];
    if (state.preds) {
      state.preds.overhead.slice(0, FOCUS_OVERHEAD).forEach(function (it) { focus.push(it.rec); });
      state.preds.nearby.slice(0, FOCUS_NEARBY).forEach(function (it) { focus.push(it.rec); });
    }
    focus.forEach(add);
    // no pin yet = a continental overview: do not paint (or request) a tangle of routes nobody asked about
    var near = (hasPin && settings.showRoutes) || selRec ? nearestRecords(NEAREST_ROUTES) : [];
    near.forEach(add);
    routeBook.request(want.map(function (r) { return r.key; }));

    var items = [];
    var drawSet = [];
    if (selRec) drawSet.push(selRec);
    if (hasPin && settings.showRoutes) drawSet = drawSet.concat(focus, settings.routesAll ? near : []);
    var done = new Set();
    var live = new Set();
    near.concat(focus, selRec ? [selRec] : []).forEach(function (rec) {
      if (!rec) return;
      live.add(rec.hex);
      routeStates.set(rec.hex, routeStateFor(rec));
    });
    drawSet.forEach(function (rec) {
      if (!rec || done.has(rec.hex)) return;
      done.add(rec.hex);
      var rs = routeStates.get(rec.hex) || routeStateFor(rec);
      var sel = rec.hex === state.selected;
      var mode = 'none';
      if (rs.state === 'ok') mode = 'route';
      else if (rs.state === 'none' || (sel && (rs.state === 'pending' || rs.state === 'unverified'))) mode = 'trail';
      if (mode === 'trail' && !sel && rec.trail.length < 3) mode = 'none';
      if (mode === 'none') return;
      items.push({ hex: rec.hex, color: lineColor(rec.hex), selected: sel, mode: mode, route: rs.route, quiet: !sel && focus.indexOf(rec) < 0 });
    });
    // forget planes that left (long TV / strip sessions would otherwise grow this map for ever)
    routeStates.forEach(function (v, hex) { if (!live.has(hex) && !store.get(hex)) routeStates.delete(hex); });
    layer.setRoutes(items);
    layer.setFocus(!!selRec);
    updateAirportMarkers();
  }

  function updateAirportMarkers() {
    var want = null;
    var rec = state.selected ? store.get(state.selected) : null;
    if (rec) { var rs = routeStates.get(rec.hex); if (rs && rs.state === 'ok') want = rs; }
    var key = want ? rec.hex + '|' + want.route.origin.icao + '|' + want.route.destination.icao : '';
    if (updateAirportMarkers._key === key) return;
    updateAirportMarkers._key = key;
    airportMarkers.forEach(function (m) { map.removeLayer(m); });
    airportMarkers = [];
    if (!want) return;
    [['origin', 'From'], ['destination', 'To']].forEach(function (pair) {
      var a = want.route[pair[0]];
      if (!isNum(a.lat) || !isNum(a.lon)) return;
      var code = a.iata || a.icao || '';
      var icon = L.divIcon({
        className: 'ap-marker ap-' + pair[0], iconSize: null,
        html: '<span class="ap-dot"></span><span class="ap-code">' + esc(code) + '</span>'
      });
      var m = L.marker([a.lat, a.lon], { icon: icon, keyboard: false, riseOnHover: true, zIndexOffset: 500 }).addTo(map);
      m.bindTooltip(esc(pair[1] + ': ' + (a.name || code) + (a.city ? ' — ' + a.city : '') + (a.country ? ', ' + a.country : '')), { direction: 'top', offset: [0, -8], className: 'ap-tip' });
      airportMarkers.push(m);
    });
  }

  // ===================================================================== text for passes
  function visWord(level) {
    return level === 'easy' ? 'easy to spot' : level === 'likely' ? 'likely visible' : level === 'hard' ? 'hard to spot' : 'below your horizon';
  }
  function fmtD(m) { return Geo.fmtDistance(m, settings.units); }

  /** The plain-language "when / where to look / will you see it" sentence for a prediction item. */
  function passParts(item) {
    var p = item.pred;
    var el = Math.round(p.elevationDeg);
    var dir = Geo.compass(p.azimuthDeg, 8);
    var when = p.tcaS < 3 ? 'right now' : 'in ' + Geo.fmtDuration(Math.round(p.tcaS));
    var head;
    if (p.minGroundM < 500) head = p.tcaS < 3 ? 'Directly overhead right now' : 'Passes directly overhead ' + when;
    else if (p.tcaS < 3 && p.approaching === false) head = 'Moving away — ' + fmtD(p.minGroundM) + ' ' + dirWord(p.azimuthDeg) + ' of you now';
    else head = 'Passes ' + fmtD(p.minGroundM) + ' ' + dirWord(p.azimuthDeg) + ' of you ' + when;
    var look = el >= 80 ? 'look almost straight up' : 'look ' + dir + ', ' + el + '° above the horizon';
    return { head: head, look: look, vis: visWord(item.vis.level), level: item.vis.level, text: head + ' · ' + look + ' · ' + visWord(item.vis.level) };
  }

  function altPhrase(ac, dAlt) {
    if (ac.onGround) return 'on the ground';
    return isNum(dAlt) ? Geo.fmtAlt(dAlt, settings.units) : 'altitude unknown';
  }
  function vsPhrase(ac) {
    if (!isNum(ac.vsFpm) || ac.onGround) return '';
    var v = ac.vsFpm;
    if (Math.abs(v) < 300) return 'level';
    var txt = settings.units === 'km' ? Math.round(Math.abs(v) * 0.00508 * 10) / 10 + ' m/s' : Math.round(Math.abs(v) / 100) * 100 + ' ft/min';
    return (v > 0 ? '▲ climbing ' : '▼ descending ') + txt;
  }

  // ======================================================================= silhouettes + photos
  function silhouetteFor(rec, large) {
    var ac = rec.ac, kind = rec.kind;
    var key = kind + '|' + (ac.type || '') + '|' + (ac.desc || '') + '|' + (isDarkUI() ? 1 : 0);
    var s = silhouettes.get(key);
    if (!s) {
      s = PlaneArt.silhouetteDataUri(kind, { label: ac.type || PlaneArt.label(kind), sub: ac.desc || PlaneArt.label(kind), dark: isDarkUI() });
      silhouettes.set(key, s); capCache(silhouettes, 150);
    }
    return s;
  }
  function loadPhoto(img, rec, size) {
    var hex = rec.hex;
    img.onerror = function () { photoFail.add(hex); capCache(photoFail, 800); img.onerror = null; img.src = silhouetteFor(rec); img.classList.add('is-silhouette'); };
    img.onload = function () { img.classList.remove('is-loading'); };
    if (photoFail.has(hex)) { img.src = silhouetteFor(rec); img.classList.add('is-silhouette'); return; }
    img.classList.add('is-loading');
    img.src = Fleet.withBase('/api/photo/' + encodeURIComponent(hex) + '?size=' + size);
  }

  // ====================================================================== card lists (overhead)
  var $listOver = $('#list-overhead'), $listNear = $('#list-nearby');

  function createCard(rec) {
    var li = document.createElement('li');
    li.className = 'ac-card';
    li.dataset.hex = rec.hex;
    li.innerHTML =
      '<img class="thumb" alt="" width="96" height="72" loading="lazy" decoding="async">' +
      '<div class="ac-main">' +
        '<div class="ac-title"><span class="swatch" aria-hidden="true"></span><span class="cs"></span><span class="op"></span></div>' +
        '<div class="ac-sub"></div><div class="ac-route"></div>' +
      '</div>' +
      '<div class="ac-eta"><span class="eta-time"></span><span class="eta-label"></span></div>' +
      '<p class="ac-pass"><span class="pass-text"></span> <span class="vis-badge"></span></p>' +
      '<button type="button" class="ac-link"></button>';
    var img = $('.thumb', li);
    loadPhoto(img, rec, 'thumb');
    $('.ac-link', li).addEventListener('click', function () { select(rec.hex, { fromList: true }); });
    li._q = {
      img: img, cs: $('.cs', li), op: $('.op', li), sub: $('.ac-sub', li), route: $('.ac-route', li), swatch: $('.swatch', li),
      eta: $('.eta-time', li), etaLabel: $('.eta-label', li), pass: $('.pass-text', li), vis: $('.vis-badge', li), link: $('.ac-link', li)
    };
    return li;
  }

  function updateCard(li, item) {
    var q = li._q, rec = item.rec, ac = rec.ac, p = item.pred;
    var name = ac.callsign || ac.reg || rec.hex.toUpperCase();
    var rs = routeStates.get(rec.hex) || routeStateFor(rec);
    var airline = rs.route && rs.route.airline ? rs.route.airline : '';
    var parts = passParts(item);
    setText(q.cs, name);
    setText(q.op, airline || ac.operator || '');
    // each fact is one unbreakable unit ("820 ft", "▼ descending 800 ft/min"): lines only wrap between facts
    setText(q.sub, [ac.type || PlaneArt.label(rec.kind), ac.reg, altPhrase(ac, item.pos.altFt), vsPhrase(ac)].filter(Boolean).map(function (t) { return t.replace(/ /g, '\u00a0'); }).join(' · '));
    var rl = routeLabel(rs);
    setText(q.route, rs.state === 'ok' ? rl : rs.state === 'unverified' ? 'Route unverified' : '');
    toggleHidden(q.route, !(rs.state === 'ok' || rs.state === 'unverified'));
    q.swatch.style.background = lineColor(rec.hex);
    setText(q.eta, p.tcaS < 3 ? 'now' : fmtClock(p.tcaS));
    setText(q.etaLabel, p.tcaS < 3 ? '' : item.tier === 'overhead' ? 'until closest' : 'until closest');
    setText(q.pass, parts.text.replace(/ · (easy to spot|likely visible|hard to spot|below your horizon)$/, ''));
    setText(q.vis, parts.vis);
    setAttr(q.vis, 'data-level', parts.level);
    setAttr(q.link, 'aria-label', 'Show ' + name + ' on the map. ' + parts.text);
    li.classList.toggle('is-selected', rec.hex === state.selected);
    if (q.img._kind !== rec.kind && q.img.classList.contains('is-silhouette')) { q.img.src = silhouetteFor(rec); }
    q.img._kind = rec.kind;
  }

  function syncList(ul, items) {
    var existing = new Map();
    Array.prototype.forEach.call(ul.children, function (li) { if (li.dataset.hex) existing.set(li.dataset.hex, li); });
    var keep = new Set();
    items.forEach(function (item, i) {
      var li = existing.get(item.rec.hex);
      if (!li) li = createCard(item.rec);
      keep.add(item.rec.hex);
      updateCard(li, item);
      if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] || null);
    });
    existing.forEach(function (li, hex) { if (!keep.has(hex)) li.remove(); });
    // drop skeleton/empty placeholders once real cards exist
    Array.prototype.slice.call(ul.querySelectorAll('.skeleton, .empty')).forEach(function (n) { if (items.length) n.remove(); });
  }

  function renderLists() {
    var obs = state.observer, pr = state.preds;
    toggleHidden($('#prompt'), !!obs);
    toggleHidden($('#sec-overhead'), !obs);
    toggleHidden($('#sec-nearby'), !obs);
    toggleHidden($skySection, !obs);
    if (!obs) return;
    var over = pr ? pr.overhead : [], near = pr ? pr.nearby : [];
    var zone = Geo.fmtDistance(settings.zoneKm * 1000, settings.units);
    var strip = state.layout === 'strip';
    var listItems = strip ? over.concat(near).slice(0, stripCards()) : over.slice(0, 10);   // strip: one glanceable list, soonest first
    var nOver = listItems.length;
    syncList($listOver, listItems);
    var chip = $('#n-overhead');
    toggleHidden(chip, !over.length);
    setText(chip, over.length + (over.length === 1 ? ' plane' : ' planes'));

    var hint = $('#hint-overhead');
    if (!state.loaded) {
      setText(hint, 'Looking for planes around ' + obs.label + '…');
      if (!$listOver.querySelector('.skeleton')) {
        $listOver.innerHTML = '<li class="skeleton" aria-hidden="true"><i></i><div><b></b><b></b><b></b></div></li><li class="skeleton" aria-hidden="true"><i></i><div><b></b><b></b><b></b></div></li>';
      }
    } else if (listItems.length) {
      setText(hint, 'Within ' + zone + ' of ' + obs.label + ' in the next ' + Math.round((pr ? 1800 : 0) / 60) + ' minutes, soonest first.');
    } else {
      setText(hint, '');
      Array.prototype.slice.call($listOver.querySelectorAll('.skeleton')).forEach(function (n) { n.remove(); });
      if (!$listOver.querySelector('.empty')) {
        var li = document.createElement('li'); li.className = 'empty';
        $listOver.appendChild(li);
      }
      var e = $listOver.querySelector('.empty');
      var next = near[0];
      var html = '<strong>Nothing will pass within ' + esc(zone) + ' of you in the next 30 minutes.</strong>';
      if (next) html += '<span>Closest: ' + esc(next.rec.ac.callsign || next.rec.hex.toUpperCase()) + ' at ' + esc(fmtD(next.pred.minGroundM)) + ' in ' + esc(Geo.fmtDuration(Math.round(next.pred.tcaS))) + '.</span>';
      else html += '<span>Try a larger overhead zone in settings, or check back in a few minutes.</span>';
      if (e._h !== html) { e._h = html; e.innerHTML = html; }
    }

    var nearShow = state.showAllNearby ? near : near.slice(0, 5);
    syncList($listNear, strip ? [] : nearShow);
    toggleHidden($('#sec-nearby'), !near.length || strip);
    var nchip = $('#n-nearby');
    toggleHidden(nchip, !near.length);
    setText(nchip, near.length + (near.length === 1 ? ' plane' : ' planes'));
    var more = $('#btn-more-nearby');
    toggleHidden(more, near.length <= 5);
    setText(more, state.showAllNearby ? 'Show fewer' : 'Show all ' + near.length);
    void nOver;
  }
  $('#btn-more-nearby').addEventListener('click', function () { state.showAllNearby = !state.showAllNearby; renderLists(); });

  // ====================================================================== imminent-pass banner
  var $alert = $('#alert');
  var alertHex = null, audioCtx = null;
  function beep() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      [0, 0.22].forEach(function (off) {
        var o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.type = 'sine'; o.frequency.value = 880; o.connect(g); g.connect(audioCtx.destination);
        var t = audioCtx.currentTime + off;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        o.start(t); o.stop(t + 0.2);
      });
    } catch (e) { /* audio blocked */ }
    try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) { /* unsupported */ }
  }

  var baseTitle = document.title;
  var JUST_PASSED_MS = 8000;                 // how long "just passed" stays up after a plane has gone by
  var alertState = new Map();                // hex -> { passedAt } for planes that have been announced
  var alertShown = false;

  /** "34° up" / "almost straight up" */
  function elevPhrase(el) { el = Math.round(el); return el >= 80 ? 'almost straight up' : el + '° up'; }

  /**
   * Which prediction (if any) deserves the big banner right now.
   *   1. a plane that is still approaching and < 60 s from its closest point (soonest first)
   *   2. otherwise a plane that was announced and passed in the last few seconds ("just passed"), so the banner
   *      does not vanish the instant it is overhead, but it also never hides the NEXT approaching plane.
   */
  function pickAlert(pr, now) {
    var approaching = null, passed = null, live = new Set();
    for (var i = 0; i < pr.overhead.length; i++) {
      var it = pr.overhead[i], p = it.pred, hex = it.rec.hex;
      if (p.tcaS > 60) continue;
      live.add(hex);
      var st = alertState.get(hex);
      if (p.approaching) {
        if (!st) alertState.set(hex, { passedAt: 0 });
        else st.passedAt = 0;
        if (!approaching) approaching = it;
      } else if (st) {
        if (!st.passedAt) st.passedAt = now;
        if (now - st.passedAt < JUST_PASSED_MS && !passed) passed = it;
      }
    }
    alertState.forEach(function (st, hex) { if (!live.has(hex) && !st.passedAt) st.passedAt = now; if (st.passedAt && now - st.passedAt > 60000) alertState.delete(hex); });
    return approaching ? { it: approaching, passed: false } : passed ? { it: passed, passed: true } : null;
  }

  function updateAlert() {
    var pr = state.preds, now = Date.now(), pick = pr ? pickAlert(pr, now) : null;
    if (!pick) {
      var wasShown = alertShown;
      alertShown = false;
      toggleHidden($alert, true);
      layer.setAlert(null);
      if (alertHex) { alertHex = null; $('#alert-live').textContent = ''; }
      if (document.title !== baseTitle) document.title = baseTitle;
      document.documentElement.classList.remove('has-alert');
      if (wasShown) sheetContentChanged();
      return;
    }
    var hit = pick.it, justPassed = pick.passed;
    var ac = hit.rec.ac, p = hit.pred, name = ac.callsign || ac.reg || hit.rec.hex.toUpperCase();
    var look = hit.look || { azimuthDeg: p.azimuthDeg, elevationDeg: p.elevationDeg };
    var nowDir = Geo.compass(look.azimuthDeg, 8);
    var rightNow = p.tcaS < 3 && !justPassed;
    var direct = p.minGroundM < 500;
    var where = direct ? 'overhead' : fmtD(p.minGroundM) + ' ' + dirWord(p.azimuthDeg) + ' of you';
    var lookNow = 'look ' + nowDir + (look.elevationDeg >= 0 ? ', ' + elevPhrase(look.elevationDeg) : '');
    var title, unit;
    if (justPassed) { title = name + ' just passed ' + where + (look.elevationDeg > 0 ? ' — look ' + nowDir + ', ' + elevPhrase(look.elevationDeg) : ''); unit = 'just passed'; }
    else if (rightNow) { title = direct && p.minGroundM < 1000 ? name + ' is overhead right now — look up!' : name + ' is passing ' + where + ' right now — ' + lookNow + '!'; unit = 'right now'; }
    else {
      title = name + ' is about to pass ' + where + ' — ' + lookNow;
      if (Math.abs(p.elevationDeg - look.elevationDeg) > 8) title += ' now, then ' + elevPhrase(p.elevationDeg);
      unit = direct ? 'until overhead' : 'until closest';
    }
    var stale = state.offline || state.poll.phase === 'retry' || state.meta.stale || (state.poll.lastOkAt && now - state.poll.lastOkAt > 20000);
    var ageS = state.poll.lastOkAt ? Math.round((now - state.poll.lastOkAt) / 1000) : 0;
    var sub = [ac.type ? PlaneArt.label(hit.rec.kind) + ' (' + ac.type + ')' : PlaneArt.label(hit.rec.kind), altPhrase(ac, hit.pos.altFt),
               direct ? 'passes directly overhead' : 'passes ' + fmtD(p.minGroundM) + ' ' + dirWord(p.azimuthDeg)];
    if (stale && ageS > 4) sub.push('last update ' + ageS + ' s ago');
    var wasShown2 = alertShown;
    alertShown = true;
    toggleHidden($alert, false);
    $alert.classList.toggle('is-stale', !!stale);          // live countdown, stale data: dim it so nobody runs outside on old news
    document.documentElement.classList.add('has-alert');
    setText($('#alert-title'), title);
    setText($('#alert-sub'), sub.join(' · '));
    setText($('#alert-time'), justPassed ? 'PASSED' : rightNow ? 'NOW' : fmtClock(p.tcaS));
    setText($('#alert-unit'), unit);
    $alert.dataset.hex = hit.rec.hex;
    document.title = '✈ ' + name + (justPassed ? ' just passed' : ' overhead ' + (rightNow ? 'now' : 'in ' + fmtClock(p.tcaS))) + ' — Overhead Sky';
    // the plane to look for is marked on the map as well (ring, "LOOK NE · 34° UP" chip, bearing line)
    layer.setAlert(justPassed ? null : hit.rec.hex, {
      text: 'LOOK ' + nowDir + (look.elevationDeg >= 0 ? ' · ' + Math.max(0, Math.round(look.elevationDeg)) + '° UP' : ''),
      atLat: p.atLat, atLon: p.atLon
    });
    if (alertHex !== hit.rec.hex) {            // announce / beep only when a NEW plane becomes imminent
      alertHex = hit.rec.hex;
      $('#alert-live').textContent = title + (justPassed ? '.' : '. It will be ' + Math.round(p.elevationDeg) + ' degrees above the horizon at its closest.');
      if (settings.alertSound && !justPassed) beep();
    }
    if (!wasShown2) sheetContentChanged();
  }
  $alert.addEventListener('click', function () { if ($alert.dataset.hex) select($alert.dataset.hex, { fromList: true }); });
  $alert.tabIndex = 0;
  $alert.setAttribute('role', 'button');
  $alert.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $alert.click(); } });

  // ==================================================================================== detail
  var $detail = $('#view-detail'), $viewList = $('#view-list'), $skySection = $('.sky-section');
  var $panelScroll = $('#panel-scroll');
  var infoCache = new Map();        // hex -> info | null
  var detailEls = null;

  function select(hex, opts) {
    opts = opts || {};
    if (hex === state.selected) { if (hex && opts.fromList) focusSelected(); return; }
    // Keyboard focus lives on the control that is about to be hidden (a card button, the close button). Without
    // explicit handling it would fall back to <body> and a keyboard / TV-remote user has to tab in from the top.
    var ae = document.activeElement;
    var focusWasInside = !ae || ae === document.body || $viewList.contains(ae) || $detail.contains(ae);
    var prevHex = state.selected;
    state.selected = hex || null;
    state.lostSince = 0;
    layer.setSelected(state.selected);
    sky.setSelected(state.selected);
    if (!hex) {
      state.selRec = null;
      $panelScroll.insertBefore($skySection, $('.credits'));        // chart goes back to its place under the lists
      toggleHidden($detail, true); toggleHidden($viewList, false);
      $detail.innerHTML = ''; detailEls = null;
      refreshRouteSet();
      renderLists();
      if (focusWasInside) {                                          // back to the card the user came from
        var back = prevHex && $('.ac-card[data-hex="' + prevHex + '"] .ac-link', $viewList);
        (back || $panelScroll).focus({ preventScroll: true });
      }
      return;
    }
    var rec = store.get(hex);
    if (!rec) return;
    state.selRec = rec;
    buildDetail(rec);
    toggleHidden($viewList, true); toggleHidden($detail, false);
    if (focusWasInside && (opts.fromList || (ae && ae !== document.body))) focusSelected();
    $('#panel-scroll').scrollTop = 0;
    if (sheetMode() && panelSnap === 'peek') setSnap('half');
    if ($('#app').dataset.panel === 'closed') openPanel();
    refreshRouteSet();
    if (opts.fromList || opts.pan) {
      store.position(rec, Date.now());
      ensureVisible([rec.dLat, rec.dLon]);
    }
    updateDetail(true);
    refreshSky();
  }
  function focusSelected() { var b = $('#detail-back'); if (b) b.focus(); }

  function buildDetail(rec) {
    var ac = rec.ac, name = ac.callsign || ac.reg || rec.hex.toUpperCase();
    $detail.innerHTML =
      '<div class="detail-top"><button type="button" class="btn ghost small-btn" id="detail-back"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>All aircraft</button>' +
      '<button type="button" class="icon-btn small" id="detail-close" aria-label="Close details"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
      '<figure class="hero"><img id="d-photo" alt="Photo of ' + esc(name) + '" decoding="async"><figcaption id="d-credit"></figcaption></figure>' +
      '<div class="d-head"><h2 id="d-title"></h2><div class="badges" id="d-badges"></div></div>' +
      '<p class="d-sub" id="d-sub"></p>' +
      '<div class="d-route" id="d-route"></div>' +
      '<button type="button" class="btn ghost small-btn" id="d-fit" hidden>Show the whole route on the map</button>' +
      '<div class="lookbox" id="d-look"><div class="look-now" id="d-look-now"></div><div class="look-pass" id="d-look-pass"></div><div class="look-vis" id="d-look-vis"></div></div>' +
      '<div id="d-sky-slot"></div>' +
      '<dl class="stats" id="d-stats"></dl>' +
      '<p class="d-owner" id="d-owner"></p>';
    detailEls = {
      photo: $('#d-photo'), credit: $('#d-credit'), title: $('#d-title'), badges: $('#d-badges'), sub: $('#d-sub'), route: $('#d-route'), fit: $('#d-fit'),
      now: $('#d-look-now'), pass: $('#d-look-pass'), vis: $('#d-look-vis'), stats: $('#d-stats'), owner: $('#d-owner')
    };
    // the sky chart (with this aircraft's predicted path) lives right under the "where to look" box while a plane is open
    $('#d-sky-slot').appendChild($skySection);
    $('#d-fit').addEventListener('click', fitRoute);
    $('#detail-back').addEventListener('click', function () { select(null); });
    $('#detail-close').addEventListener('click', function () { select(null); });
    // silhouette underneath, the real photo fades in on top when it arrives
    var img = detailEls.photo;
    img.style.backgroundImage = 'url("' + silhouetteFor(rec, true) + '")';
    loadPhoto(img, rec, 'full');
    // The listener closes over this card's own <figcaption>: a photo that fails late (after the user has already
    // opened another aircraft) must not rewrite the caption of the card that is on screen now.
    var credit = detailEls.credit;
    var noPhoto = 'No photo of this airframe yet — showing a ' + PlaneArt.label(rec.kind).toLowerCase() + ' silhouette.';
    credit.textContent = photoFail.has(rec.hex) ? noPhoto : 'Photo: community-contributed (via adsbdb / hexdb)';
    img.addEventListener('error', function () { if (credit.isConnected) credit.textContent = noPhoto; });
    // airframe details (owner, manufacturer)
    if (!infoCache.has(rec.hex) && ac.reg) {      // adsbdb 404s for airframes it does not know; those practically always lack a registration too
      infoCache.set(rec.hex, null); capCache(infoCache, 300);
      Fleet.fetchJson('/api/aircraft-info/' + encodeURIComponent(rec.hex)).then(function (info) {
        infoCache.set(rec.hex, info || false);
        if (state.selected === rec.hex) updateDetail(true);
      }, function () { infoCache.set(rec.hex, false); });
    }
  }

  function statHtml(label, value, extra) {
    return '<div class="stat"><dt>' + esc(label) + '</dt><dd>' + esc(value) + (extra ? '<small>' + esc(extra) + '</small>' : '') + '</dd></div>';
  }

  /** Called every second (and on selection / data changes) to refresh the detail card text. */
  function updateDetail(force) {
    if (!state.selected || !detailEls) return;
    var rec = store.get(state.selected), lost = false;
    if (!rec) { rec = state.selRec; lost = true; } else state.selRec = rec;
    if (!rec) return;
    var ac = rec.ac, now = Date.now();
    var tp = lost ? { lat: ac.lat, lon: ac.lon, altFt: ac.altFt } : store.truePosition(rec, now);
    if (lost && !state.lostSince) state.lostSince = now;
    else if (!lost) state.lostSince = 0;
    if (lost && now - state.lostSince > 60000) {                    // gone for a minute: stop showing a ghost
      toast((ac.callsign || ac.reg || rec.hex.toUpperCase()) + ' left our coverage.');
      select(null);
      return;
    }
    var name = ac.callsign || ac.reg || rec.hex.toUpperCase();
    var info = infoCache.get(rec.hex) || null;
    var rs = routeStates.get(rec.hex) || routeStateFor(rec);
    var airline = rs.route && rs.route.airline ? rs.route.airline : '';
    var E = detailEls;

    setText(E.title, name);
    var badges = [];
    if (ac.emergency) badges.push('<span class="badge bad">Emergency ' + esc(ac.squawk || '') + '</span>');
    if (ac.military) badges.push('<span class="badge">Military</span>');
    if (ac.onGround) badges.push('<span class="badge">On the ground</span>');
    if (lost) badges.push('<span class="badge warn">Signal lost</span>');
    badges.push('<span class="badge neutral">' + esc(PlaneArt.label(rec.kind)) + '</span>');
    var bh = badges.join('');
    if (E.badges._h !== bh) { E.badges._h = bh; E.badges.innerHTML = bh; }
    var manufacturer = info && info.manufacturer ? info.manufacturer : '';
    setText(E.sub, [airline || ac.operator || (info && info.owner) || '', ac.desc || (manufacturer && ac.type ? manufacturer + ' ' + ac.type : ac.type), ac.reg].filter(Boolean).join(' · '));

    // route
    var rh = '';
    if (rs.state === 'ok') {
      var o = rs.route.origin, d = rs.route.destination;
      rh = '<div class="rt-end"><b>' + esc(o.iata || o.icao) + '</b><span>' + esc(o.city || o.name || '') + '</span></div>' +
           '<div class="rt-line" aria-hidden="true"><i></i><svg viewBox="0 0 24 24"><path d="M12 3c.6 0 1 .9 1 2v4.2l6 3.8v1.7l-6-1.8-.2 3.8 1.9 1.4v1.2L12 21l-2.7.9v-1.2l1.9-1.4-.2-3.8-6 1.8V13l6-3.8V5c0-1.1.4-2 1-2z" transform="rotate(90 12 12)"/></svg><i></i></div>' +
           '<div class="rt-end"><b>' + esc(d.iata || d.icao) + '</b><span>' + esc(d.city || d.name || '') + '</span></div>';
    } else if (rs.state === 'unverified') {
      rh = '<div class="rt-note"><b>Route unverified</b><span>The listed flight plan (' + esc(routeLabel(rs)) + ') does not match where this aircraft is flying, so it is not drawn.</span></div>';
    } else if (rs.state === 'pending') {
      rh = '<div class="rt-note"><span>Looking up the route…</span></div>';
    } else {
      rh = '<div class="rt-note"><span>No route on file — showing where it has been and its heading.</span></div>';
    }
    if (E.route._h !== rh) { E.route._h = rh; E.route.innerHTML = rh; }
    toggleHidden(E.fit, rs.state !== 'ok');

    // where to look
    var obs = state.observer;
    if (lost) {
      // no live fix: predictions from a frozen position would never count down, so say so instead of showing them
      var agoS = Math.max(1, Math.round((now - (rec.lastSeen || state.lostSince)) / 1000));
      setText(E.now, 'Signal lost ' + Geo.fmtDuration(agoS) + ' ago — there is no live position, so no prediction until it returns.');
      setText(E.pass, ''); setText(E.vis, '');
    } else if (obs) {
      var altM = (isNum(tp.altFt) ? tp.altFt : 0) * Geo.FT;
      var look = Geo.lookAngles({ lat: obs.lat, lon: obs.lon, altM: 0 }, { lat: tp.lat, lon: tp.lon, altM: altM });
      var pred = ac.onGround ? null : Geo.closestApproach({ lat: obs.lat, lon: obs.lon, altM: 0 },
        { lat: tp.lat, lon: tp.lon, altFt: tp.altFt, gsKt: ac.gsKt, trackDeg: ac.trackDeg, vsFpm: ac.vsFpm, onGround: ac.onGround }, { maxS: 1800 });
      var el = Math.round(look.elevationDeg);
      var nowTxt = look.elevationDeg < 0
        ? 'Right now it is ' + fmtD(look.groundDistM) + ' away, below your horizon.'
        : 'Right now: look ' + Geo.compass(look.azimuthDeg, 8) + ', ' + (el >= 80 ? 'almost straight up' : el + '° above the horizon') + ' — ' + fmtD(look.slantM) + ' away.';
      setText(E.now, nowTxt);
      if (pred) {
        var vis = Geo.visibility(pred.tcaS > 3 ? pred.minSlantM : look.slantM, pred.tcaS > 3 ? pred.elevationDeg : look.elevationDeg, ac.category, tp.altFt, settings.units);
        var item = { pred: pred, vis: vis };
        if (pred.minGroundM <= settings.zoneKm * 1000 || pred.tcaS > 3) {
          setText(E.pass, passParts(item).head + (pred.tcaS > 3 ? ' · look ' + Geo.compass(pred.azimuthDeg, 8) + ', ' + Math.round(pred.elevationDeg) + '° up' : ''));
        } else setText(E.pass, pred.approaching ? 'Closest to you: ' + fmtD(pred.minGroundM) + ' ' + dirWord(pred.azimuthDeg) + ' in ' + Geo.fmtDuration(Math.round(pred.tcaS)) + '.' : 'Moving away from you.');
        setText(E.vis, vis.note);
        E.vis.dataset.level = vis.level;
      } else { setText(E.pass, ''); setText(E.vis, ''); }
    } else {
      setText(E.now, 'Drop a pin on the map to see when this plane passes you.');
      setText(E.pass, ''); setText(E.vis, '');
    }

    // stats
    var u = settings.units;
    var distFrom = obs ? Geo.haversineM(obs.lat, obs.lon, tp.lat, tp.lon) : null;
    var html =
      statHtml('Altitude', altPhrase(ac, tp.altFt), vsPhrase(ac)) +
      statHtml('Speed', isNum(ac.gsKt) ? Geo.fmtSpeed(ac.gsKt, u) : '—') +
      statHtml('Heading', isNum(ac.trackDeg) ? Math.round(ac.trackDeg) + '° ' + Geo.compass(ac.trackDeg, 16) : '—') +
      statHtml('From you', distFrom != null ? fmtD(distFrom) : '—', distFrom != null ? 'bearing ' + Geo.compass(Geo.bearingDeg(obs.lat, obs.lon, tp.lat, tp.lon), 16) : '') +
      statHtml('Squawk', ac.squawk || '—', ac.emergency ? 'emergency code' : '') +
      statHtml('ICAO hex', rec.hex.toUpperCase(), ac.category ? 'category ' + ac.category : '');
    if (E.stats._h !== html) { E.stats._h = html; E.stats.innerHTML = html; }
    var owner = info && (info.owner || info.manufacturer) ? [info.owner ? 'Owner: ' + info.owner : '', info.ownerCountry ? '(' + info.ownerCountry + ')' : '', info.type ? 'Model: ' + info.type : ''].filter(Boolean).join(' ') : '';
    setText(E.owner, owner);
    toggleHidden(E.owner, !owner);
  }
  function updateDetailRoute() { updateDetail(true); }

  /** Zoom the map so origin, aircraft and destination are all in the part of the map the panel does not cover. */
  function fitRoute() {
    var rec = state.selected && store.get(state.selected), rs = rec && routeStates.get(rec.hex);
    if (!rec || !rs || rs.state !== 'ok') return;
    var o = rs.route.origin, d = rs.route.destination, tp = store.truePosition(rec, Date.now());
    var pts = [[o.lat, o.lon], [d.lat, d.lon], [tp.lat, tp.lon]];
    var ins = mapInsets();
    map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [ins.left + 32, ins.top + 32], paddingBottomRight: [ins.right + 32, ins.bottom + 32], maxZoom: 10, animate: !prefersReducedMotion() });
  }

  // ======================================================================================= sky
  var sky = SkyView.create($('#sky'), { size: 360, onSelect: function (id) { select(id, { fromList: true }); } });

  /** Sky chart items: everything within ~50 km that is above the horizon, plus the selected plane and the imminent ones. */
  function refreshSky() {
    if (!state.observer) { sky.update({ items: [] }); return; }
    var obs = state.observer, now = Date.now(), items = [], used = new Set();
    var o3 = { lat: obs.lat, lon: obs.lon, altM: 0 };
    var important = new Set();
    if (state.selected) important.add(state.selected);
    if (state.preds) state.preds.overhead.slice(0, 5).forEach(function (it) { important.add(it.rec.hex); });

    function addItem(rec, isImportant) {
      if (used.has(rec.hex) || rec.ac.onGround) return;
      var tp = store.truePosition(rec, now);
      var alt = isNum(tp.altFt) ? tp.altFt : (isNum(rec.ac.altGeomFt) ? rec.ac.altGeomFt : null);
      if (alt === null) return;
      var look = Geo.lookAngles(o3, { lat: tp.lat, lon: tp.lon, altM: alt * Geo.FT });
      if (look.elevationDeg < 0 && !isImportant) { used.add(rec.hex); return; }
      if (!isImportant && look.groundDistM > 50000) return;
      used.add(rec.hex);
      var item = { id: rec.hex, az: look.azimuthDeg, el: look.elevationDeg, label: rec.ac.callsign || rec.ac.reg || rec.hex.toUpperCase(),
                   color: PlaneArt.colorForAltitude(alt, false), kind: rec.kind, selected: rec.hex === state.selected };
      if (isImportant && !rec.ac.onGround && isNum(rec.ac.gsKt) && isNum(rec.ac.trackDeg)) {
        var fut = [], seg = rec.hex === state.selected ? 900 : 600;
        for (var t = 15; t <= seg; t += 15) {
          var fp = Geo.deadReckon(rec.ac, now + t * 1000, rec.t0, { maxDtS: 5000 });
          var fa = Math.max(0, alt + (isNum(rec.ac.vsFpm) ? rec.ac.vsFpm * t / 60 : 0));
          var fl = Geo.lookAngles(o3, { lat: fp.lat, lon: fp.lon, altM: fa * Geo.FT });
          fut.push({ az: fl.azimuthDeg, el: fl.elevationDeg });
          if (fl.elevationDeg < -1) break;
        }
        item.future = fut;
        if (rec.hex === state.selected && rec.trail.length > 1) {
          item.trail = rec.trail.slice(-40).map(function (tr) {
            var l2 = Geo.lookAngles(o3, { lat: tr.lat, lon: tr.lon, altM: alt * Geo.FT });
            return { az: l2.azimuthDeg, el: l2.elevationDeg };
          });
        }
      }
      items.push(item);
    }
    important.forEach(function (hex) { var r = store.get(hex); if (r) addItem(r, true); });
    var recs = store.records();
    for (var i = 0; i < recs.length; i++) {
      var r = recs[i];
      if (important.has(r.hex)) continue;
      var dLat = Math.abs(r.ac.lat - obs.lat);
      if (dLat > 0.8) continue;
      var dLon = Math.abs(wrapLon(r.ac.lon - obs.lon)) * Math.cos(obs.lat * Math.PI / 180);
      if (dLon > 0.8) continue;
      addItem(r, false);
    }
    sky.update({ items: items });
  }

  // ===================================================================== status + notices + notes
  function renderStatus() {
    var st = $('#status'), txt = $('#status-text');
    var p = state.poll, n = store.size();
    var age = state.poll.lastOkAt ? Math.max(0, Math.round((Date.now() - state.poll.lastOkAt) / 1000)) : null;
    var cls, text;
    if (state.offline) { cls = 'bad'; text = 'Offline — showing the last known positions'; }
    else if (!state.loaded && p.phase !== 'retry') { cls = 'busy'; text = 'Loading live traffic…'; }
    else if (p.phase === 'retry') {
      var s = Math.max(0, Math.round((p.nextAt - Date.now()) / 1000));
      cls = 'bad';
      if (p.status === 429) text = 'Paused — rate limited, retrying in ' + s + ' s';
      else text = (state.loaded ? 'Reconnecting' : 'Cannot reach the data feed') + ' — retrying in ' + s + ' s';
    } else if (p.phase === 'paused') { cls = 'idle'; text = 'Paused while this tab is hidden'; }
    else {
      var stale = state.meta.stale || (age != null && age > 20);
      cls = stale ? 'warn' : 'live';
      text = n + (n === 1 ? ' aircraft' : ' aircraft') + ' · ' + Geo.fmtDistance(state.meta.radiusNm * NM, settings.units).replace(/\.0$/, '') + ' radius' +
             ' · updated ' + (age == null ? '…' : age < 2 ? 'just now' : age + ' s ago') + (stale ? ' (delayed)' : '') + (state.meta.partial ? ' · partial coverage' : '');
    }
    st.className = 'status is-' + cls;
    setText(txt, text);
    var frozen = state.loaded && (state.offline || p.phase === 'retry');
    setText($('#status-src'), !(state.meta.source && state.loaded) ? '' :
      frozen ? 'Showing last data' + (age != null ? ' (' + age + ' s old)' : '') + ' from ' + state.meta.source :
      'Live data from ' + state.meta.source + (state.meta.stale ? ' (cached)' : ''));
    st.title = state.meta.source ? 'Data source: ' + state.meta.source : '';
    var dim = cls === 'bad' || cls === 'warn' || (age != null && age > 20);
    layer.setDim(dim && state.loaded);
    document.documentElement.classList.toggle('is-stale', dim && state.loaded);
  }

  function renderNotices() {
    var parts = [], p = state.poll;
    if (state.offline) parts.push({ cls: 'bad', html: '<strong>You are offline.</strong> Showing the last known positions, dimmed. We will reconnect automatically.' });
    else if (p.phase === 'retry') {
      var why = p.status === 429 ? 'The data feed asked us to slow down.' : p.status >= 500 || p.status === 0 ? 'The live data feed is not answering.' : 'Could not load traffic.';
      var limited = p.status === 429;
      parts.push({ cls: 'warn', html: '<strong>' + esc(why) + '</strong> ' + (state.loaded ? 'Last known positions stay on the map, dimmed.' : '') +
        (limited ? ' We pause automatically and try again.' : ' <button type="button" class="link-btn" data-act="retry">Retry now</button>') });
    }
    if (state.loaded && !state.offline && p.phase !== 'retry' && store.size() === 0) {
      parts.push({ cls: 'info', html: '<strong>No aircraft in view.</strong> Zoom out to look further, or move the map.' });
    }
    if (state.geoMsg) parts.push({ cls: 'warn', html: esc(state.geoMsg) });
    var html = parts.map(function (n) { return '<div class="notice ' + n.cls + '" role="status">' + n.html + '</div>'; }).join('');
    var host = $('#notices');
    if (host._h !== html) { host._h = html; host.innerHTML = html; }
  }
  $('#notices').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act=retry]');
    if (b) poller.refresh({ force: true });
  });

  function renderMapNote() {
    var note = $('#map-note');
    var plan = state.lastPlan || getPlan();
    var view = currentView();
    if (view.capped && state.observer) {
      note.textContent = 'Showing the nearest ' + Math.round(Fleet.MAX_RADIUS_NM * NM / (settings.units === 'nm' ? NM : settings.units === 'mi' ? 1609.344 : 1000)).toLocaleString() + ' ' + (settings.units === 'nm' ? 'nm' : settings.units === 'mi' ? 'mi' : 'km') +
        ' of the view centre — zoom in for the rest.';
      note.hidden = false;
      if (!capRing) capRing = L.circle([0, 0], { radius: Fleet.MAX_RADIUS_NM * NM, className: 'cap-ring', interactive: false, fill: false, color: '#ffb020', weight: 1.5, dashArray: '2 8', opacity: 0.7 });
      var c = map.getCenter();
      capRing.setLatLng(c);
      if (!map.hasLayer(capRing)) capRing.addTo(map);
    } else {
      note.hidden = true;
      if (capRing && map.hasLayer(capRing)) map.removeLayer(capRing);
    }
    void plan;
  }
  map.on('move', function () { if (capRing && map.hasLayer(capRing)) capRing.setLatLng(map.getCenter()); });

  function toast(msg) {
    var t = $('#toast');
    var app = $('#app');
    t.textContent = msg; t.classList.add('show'); app.classList.add('has-toast');     // (the map prompt hides while a toast is up)
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('show'); app.classList.remove('has-toast'); }, 4200);
  }

  // =================================================================== the heartbeat (1 Hz / 4 Hz)
  var tickN = 0;
  function tick(force) {
    if (document.hidden && !force) return;
    tickN++;
    if (state.observer) refreshSky();
    if (tickN % 4 === 0 || force === true) { refreshAll(false, true); updateCeilingHud(Date.now()); }
  }
  setInterval(tick, 250);

  /** Everything derived from the data: predictions, cards, banner, routes, status. */
  function refreshAll(viewChanged, fromTick) {
    var now = Date.now();
    if (state.observer) {
      state.preds = Fleet.predict(store.records(), state.observer, now, { zoneM: settings.zoneKm * 1000, horizonS: 1800, units: settings.units });
    } else state.preds = null;
    if (!fromTick || tickN % 8 === 0) refreshRouteSet();
    renderLists();
    updateAlert();
    updateDetail(false);
    renderStatus();
    renderNotices();
    if (viewChanged) { renderMapNote(); poller.refresh(); }
    toggleHidden($('#map-prompt'), !!state.observer);
  }

  // ============================================================ interaction: hover / click / pin
  var mapEl = map.getContainer();
  map.on('mousemove', function (e) {
    var rec = layer.hitTest(e.containerPoint, 5);
    var hex = rec ? rec.hex : null;
    layer.setHover(hex);
    mapEl.classList.toggle('over-plane', !!rec);
  });
  map.on('mouseout', function () { layer.setHover(null); mapEl.classList.remove('over-plane'); });
  map.on('click', function (e) {
    var touch = e.originalEvent && (e.originalEvent.pointerType === 'touch' || e.originalEvent.sourceCapabilities && e.originalEvent.sourceCapabilities.firesTouchEvents);
    var rec = layer.hitTest(e.containerPoint, touch ? 14 : 6);
    if (rec) { select(rec.hex, { pan: true }); return; }
    if (state.selected) { select(null); return; }
    setObserver({ lat: e.latlng.lat, lon: e.latlng.lng }, { toast: 'Pin dropped. Looking for planes that will pass over you…' });
  });
  // right click / long press always moves the pin, even while an aircraft is selected
  map.on('contextmenu', function (e) { setObserver({ lat: e.latlng.lat, lon: e.latlng.lng }); });

  // ============================================================================ search + locate
  var $q = $('#q'), $results = $('#search-results');
  var searchSeq = 0, searchAbort = null, results = [], activeIdx = -1, resultsFor = '', pickFirstWhenDone = false;

  function parseCoords(text) {
    var m = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text);
    if (!m) return null;
    var lat = parseFloat(m[1]), lon = parseFloat(m[2]);
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat: lat, lon: lon } : null;
  }
  function closeResults() { $results.hidden = true; $q.setAttribute('aria-expanded', 'false'); $q.removeAttribute('aria-activedescendant'); activeIdx = -1; }
  function renderResults(list, message) {
    results = list;
    $results.innerHTML = '';
    if (message) {
      var li = document.createElement('li'); li.className = 'search-msg'; li.setAttribute('role', 'presentation'); li.textContent = message; $results.appendChild(li);
    }
    list.forEach(function (r, i) {
      var li = document.createElement('li');
      li.id = 'sr-' + i; li.setAttribute('role', 'option'); li.tabIndex = -1;
      var parts = r.name.split(',');
      li.innerHTML = '<b>' + esc(parts[0]) + '</b><span>' + esc(parts.slice(1).join(',').trim()) + '</span>';
      li.addEventListener('pointerdown', function (e) { e.preventDefault(); });
      li.addEventListener('click', function () { pickResult(i); });
      $results.appendChild(li);
    });
    $results.hidden = !list.length && !message;
    $q.setAttribute('aria-expanded', String(!$results.hidden));
    activeIdx = -1;
  }
  function pickResult(i) {
    var r = results[i];
    if (!r) return;
    closeResults();
    $q.value = ''; $q.blur();
    var label = r.name.split(',').slice(0, 2).join(',').trim();
    setObserver({ lat: r.lat, lon: r.lon, label: label }, { fly: true, zoom: 11, toast: 'Pin set at ' + label });
  }
  function runSearch(text) {
    text = text.trim();
    if (text.length < 2) { closeResults(); return; }
    resultsFor = text;
    var c = parseCoords(text);
    if (c) { renderResults([{ name: fmtCoord(c.lat, c.lon) + ', pasted coordinates', lat: c.lat, lon: c.lon }]); return; }
    if (searchAbort) searchAbort.abort();
    var ctrl = searchAbort = new AbortController(), my = ++searchSeq;
    renderResults([], 'Searching…');
    Fleet.fetchJson('/api/geocode?q=' + encodeURIComponent(text), ctrl.signal).then(function (data) {
      if (my !== searchSeq) return;
      var list = (data && data.results || []).filter(function (r) { return isNum(r.lat) && isNum(r.lon); });
      renderResults(list, list.length ? '' : 'No places found for “' + text + '”.');
      if (pickFirstWhenDone && list.length) { pickFirstWhenDone = false; pickResult(0); }
      pickFirstWhenDone = false;
    }, function (err) {
      if (err && err.name === 'AbortError') return;
      if (my !== searchSeq) return;
      renderResults([], err && err.status === 429 ? 'Search is busy — try again in a few seconds.' : 'Search is unavailable right now. You can still click the map.');
    });
  }
  var runSearchDebounced = debounce(runSearch, 380);
  $q.addEventListener('input', function () { runSearchDebounced($q.value); });
  $q.addEventListener('keydown', function (e) {
    var opts = $$('[role=option]', $results);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!opts.length) return;
      e.preventDefault();
      activeIdx = (activeIdx + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
      opts.forEach(function (o, i) { o.setAttribute('aria-selected', String(i === activeIdx)); });
      $q.setAttribute('aria-activedescendant', opts[activeIdx].id);
      opts[activeIdx].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Escape') { closeResults(); }
  });
  $('#search').addEventListener('submit', function (e) {
    e.preventDefault();
    var text = $q.value.trim();
    if (activeIdx >= 0 && resultsFor === text) return pickResult(activeIdx);
    if (results.length && resultsFor === text) return pickResult(0);
    // Enter pressed before the debounced search ran: act on what is typed now, not on stale results
    var c = parseCoords(text);
    if (c) { closeResults(); setObserver(c, { fly: true, zoom: 11 }); $q.value = ''; return; }
    pickFirstWhenDone = true;
    runSearch(text);
  });
  $q.addEventListener('blur', function () { setTimeout(closeResults, 120); });

  function locate() {
    state.geoMsg = '';
    if (!('geolocation' in navigator)) { state.geoMsg = 'This browser cannot share its location. Click the map or search for a place instead.'; renderNotices(); return; }
    if (window.isSecureContext === false) {
      state.geoMsg = 'Your browser only shares location on secure (https) pages. Click the map or search for a place instead.';
      renderNotices(); return;
    }
    toast('Finding your location…');
    navigator.geolocation.getCurrentPosition(function (pos) {
      state.geoMsg = '';
      setObserver({ lat: pos.coords.latitude, lon: pos.coords.longitude, label: 'My location' }, { fly: true, zoom: 12, toast: 'Pin set at your location' });
    }, function (err) {
      state.geoMsg = err && err.code === 1
        ? 'Location permission was denied. Click the map to drop a pin, or search for a place instead.'
        : err && err.code === 3 ? 'Finding your location timed out. Click the map or search for a place instead.'
        : 'Your location is not available right now. Click the map or search for a place instead.';
      renderNotices();
      toast('Could not get your location');
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
  }
  $('#btn-locate').addEventListener('click', locate);
  $('#btn-locate-2').addEventListener('click', locate);

  // ============================================================================== panel + sheet
  var $app = $('#app'), $panel = $('#panel'), panelSnap = 'half';
  function remPx() { return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16; }
  function snapHeights() {
    var head = $('#panel-scroll').previousElementSibling; // alert or header
    var fixed = $('.grabber', $panel).offsetHeight + $('.panel-head', $panel).offsetHeight + ($alert.hidden ? 0 : $alert.offsetHeight + 8) + 8;
    var top = $('#search').getBoundingClientRect().bottom + 8;
    void head;
    var full = Math.round(innerHeight - top);
    // half = 46 % of the screen, but never so small that an active banner leaves only a sliver of list (>= ~9 rem of content)
    var half = Math.min(full, Math.max(Math.round(innerHeight * 0.46), Math.round(fixed + 9 * remPx())));
    return { peek: Math.round(fixed + 4), half: half, full: full };
  }
  /** The sheet's content got taller/shorter (banner appeared, detail opened): re-derive the snap height. */
  function sheetContentChanged() { if (sheetMode() && $panel.dataset.snap) setSnap(panelSnap); }
  function applySheetHeight(px) {
    $panel.style.setProperty('--sheet-h', Math.round(px) + 'px');
    document.documentElement.style.setProperty('--sheet-h', Math.round(px) + 'px');
  }
  function setSnap(name) {
    panelSnap = name;
    $panel.dataset.snap = name;
    if (sheetMode()) applySheetHeight(snapHeights()[name]);
    else { $panel.style.removeProperty('--sheet-h'); document.documentElement.style.removeProperty('--sheet-h'); }
  }
  function openPanel() { $app.dataset.panel = 'open'; $('#btn-open-panel').hidden = true; $panel.removeAttribute('inert'); }
  function closePanel() { $app.dataset.panel = 'closed'; $('#btn-open-panel').hidden = sheetMode(); $panel.setAttribute('inert', ''); }
  $('#btn-collapse').addEventListener('click', closePanel);
  $('#btn-open-panel').addEventListener('click', openPanel);
  $('#grabber').addEventListener('click', function () { setSnap(panelSnap === 'peek' ? 'half' : panelSnap === 'half' ? 'full' : 'peek'); });

  // drag the sheet by its handle / header
  (function sheetDrag() {
    var startY = 0, startH = 0, dragging = false, lastY = 0, lastT = 0, vel = 0;
    function down(e) {
      if (!sheetMode() || e.target.closest('button:not(.grabber)')) return;
      dragging = true; startY = lastY = e.clientY; startH = $panel.getBoundingClientRect().height; lastT = performance.now(); vel = 0;
      $panel.classList.add('dragging');
      e.currentTarget.setPointerCapture && e.currentTarget.setPointerCapture(e.pointerId);
    }
    function move(e) {
      if (!dragging) return;
      var hs = snapHeights();
      applySheetHeight(clamp(startH + (startY - e.clientY), hs.peek - 24, hs.full));
      var t = performance.now();
      if (t > lastT) vel = (lastY - e.clientY) / (t - lastT);
      lastY = e.clientY; lastT = t;
    }
    function up(e) {
      if (!dragging) return;
      dragging = false; $panel.classList.remove('dragging');
      var hs = snapHeights(), h = $panel.getBoundingClientRect().height + vel * 160;
      var best = 'half', bd = Infinity;
      ['peek', 'half', 'full'].forEach(function (k) { var d = Math.abs(hs[k] - h); if (d < bd) { bd = d; best = k; } });
      if (Math.abs(startY - e.clientY) < 4) return;      // a tap: the click handler cycles instead
      setSnap(best);
    }
    [$('#grabber'), $('.panel-head', $panel)].forEach(function (el) {
      el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  })();

  function onLayoutChange() {
    applyLayout();
    $panel.removeAttribute('inert');
    if (sheetMode()) { $('#btn-open-panel').hidden = true; $app.dataset.panel = 'open'; setSnap(panelSnap); }
    else { $panel.style.removeProperty('--sheet-h'); document.documentElement.style.removeProperty('--sheet-h'); $('#btn-open-panel').hidden = $app.dataset.panel !== 'closed'; }
    map.invalidateSize({ pan: false });
    renderMapNote();
    if (stripDome) stripDome.resize();
    if (dome) { dome.resize(); positionCeilingHud(); }
  }
  var onResize = debounce(onLayoutChange, 120);
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  if (SHEET_MQ.addEventListener) SHEET_MQ.addEventListener('change', onLayoutChange);

  // =================================================================== basemap popover + settings
  var $layersBtn = $('#btn-layers'), $layersPop = $('#layers-pop');
  function toggleLayers(open) {
    $layersPop.hidden = !open; $layersBtn.setAttribute('aria-expanded', String(open));
  }
  $layersBtn.addEventListener('click', function (e) { e.stopPropagation(); toggleLayers($layersPop.hidden); });
  document.addEventListener('click', function (e) { if (!$layersPop.hidden && !e.target.closest('.popover-wrap')) toggleLayers(false); });
  $('#legend-ramp').style.background = 'linear-gradient(90deg,' + [0, 5000, 10000, 15000, 20000, 25000, 30000, 35000, 40000, 45000].map(function (a, i, arr) {
    return PlaneArt.colorForAltitude(a, false) + ' ' + Math.round(i / (arr.length - 1) * 100) + '%';
  }).join(',') + ')';

  function chooseBasemap(id) {
    settings.basemap = id; saveSettings();
    applyBasemap(); refreshRouteSet();
  }
  $$('input[name=basemap], input[name=basemap2]').forEach(function (r) { r.addEventListener('change', function () { if (r.checked) chooseBasemap(r.value); }); });

  var $dialog = $('#settings');
  function renderZoneOptions() {
    var host = $('#zone-options');
    host.innerHTML = [1, 3, 5, 10].map(function (km) {
      return '<label><input type="radio" name="zone" value="' + km + '"' + (km === settings.zoneKm ? ' checked' : '') + '><span>' + esc(Geo.fmtDistance(km * 1000, settings.units)) + '</span></label>';
    }).join('');
  }
  function syncSettingsForm() {
    $$('input[name=units]').forEach(function (r) { r.checked = r.value === settings.units; });
    $$('input[name=icon]').forEach(function (r) { r.checked = parseFloat(r.value) === settings.iconScale; });
    $$('input[name=ui]').forEach(function (r) { r.checked = r.value === settings.ui; });
    $$('input[name=theme]').forEach(function (r) { r.checked = r.value === settings.theme; });
    $('#opt-routes').checked = !!settings.showRoutes;
    $('#opt-routes-all').checked = !!settings.routesAll;
    $('#opt-alert').checked = !!settings.alertSound;
    renderZoneOptions();
  }
  $('#btn-settings').addEventListener('click', function () { syncSettingsForm(); if ($dialog.showModal) $dialog.showModal(); else $dialog.setAttribute('open', ''); });
  $dialog.addEventListener('click', function (e) { if (e.target === $dialog) $dialog.close(); });
  $dialog.addEventListener('change', function (e) {
    var t = e.target;
    if (t.name === 'units') { settings.units = t.value; renderZoneOptions(); renderMapNote(); }
    else if (t.name === 'zone') { settings.zoneKm = parseInt(t.value, 10); if (zoneCircle) zoneCircle.setRadius(settings.zoneKm * 1000); }
    else if (t.name === 'icon') { settings.iconScale = parseFloat(t.value); layer.setIconScale(settings.iconScale); }
    else if (t.name === 'ui') { settings.ui = t.value; applyUi(); }
    else if (t.name === 'theme') { settings.theme = t.value; applyTheme(); }
    else if (t.name === 'layout') { settings.layout = t.value; state.layoutOverride = null; onLayoutChange(); writeHash(); syncDomeControls(); }
    else if (t.name === 'domeTheme') { setDome({ theme: t.value }); return; }
    else if (t.name === 'domeLabels') { setDome({ labelDetail: t.value }); return; }
    else if (t.id === 'set-rot') { setDome({ rotationDeg: +t.value }); return; }
    else if (t.id === 'set-minel') { setDome({ minElevationDeg: +t.value }); return; }
    else if (t.id === 'set-mirror') { setDome({ mirror: t.checked }); return; }
    else if (t.id === 'set-flip') { setDome({ flipVertical: t.checked }); return; }
    else if (t.id === 'set-stars') { setDome({ stars: t.checked }); return; }
    else if (t.id === 'opt-routes') { settings.showRoutes = t.checked; }
    else if (t.id === 'opt-routes-all') { settings.routesAll = t.checked; }
    else if (t.id === 'opt-alert') {
      settings.alertSound = t.checked;
      if (t.checked) { beep(); }
    } else return;
    saveSettings();
    refreshAll(false);
    refreshSky();
  });
  $dialog.addEventListener('input', function (e) {       // live feedback while a slider moves
    if (e.target.id === 'set-rot') setDome({ rotationDeg: +e.target.value });
    else if (e.target.id === 'set-minel') setDome({ minElevationDeg: +e.target.value });
  });
  $('#btn-open-ceiling').addEventListener('click', function () { $dialog.close(); setMode('ceiling'); });
  $('#btn-clear-observer').addEventListener('click', function () {
    state.selected && select(null);
    setObserver(null);
    $dialog.close();
    toast('Location forgotten');
  });

  function applyUi() { document.documentElement.dataset.ui = settings.ui; setTimeout(function () { map.invalidateSize(); if (sheetMode()) setSnap(panelSnap); }, 50); }
  function applyTheme() {
    if (settings.theme === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = settings.theme;
    if (!settings.basemap) applyBasemap();
    silhouettes.clear();
    var meta = document.querySelector('meta[name=theme-color]');
    if (meta) meta.setAttribute('content', isDarkUI() ? '#0b1422' : '#0f2a4a');
  }
  (schemeQuery.addEventListener ? schemeQuery.addEventListener.bind(schemeQuery, 'change') : schemeQuery.addListener.bind(schemeQuery))(function () { applyTheme(); });

  // ====================================================================== fullscreen + keyboard
  var wakeLock = null, idleTimer = null;
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function toggleFullscreen() {
    var el = document.documentElement;
    if (fsElement()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    var req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req) { toast('Full screen is not supported in this browser. On iPhone, add the page to your Home Screen.'); return; }
    var r = req.call(el);
    if (r && r.catch) r.catch(function () { toast('Full screen was blocked by the browser.'); });
  }
  function onFullscreenChange() {
    var on = !!fsElement();
    $app.classList.toggle('is-fullscreen', on);
    $('#btn-fullscreen').setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    $('#btn-fullscreen').setAttribute('aria-pressed', String(on));
    if (on) { acquireWake(); wakeIdle(); } else { if (state.mode !== 'ceiling') releaseWake(); $app.classList.remove('is-idle'); clearTimeout(idleTimer); }
    setTimeout(function () { map.invalidateSize({ pan: false }); }, 80);
  }
  function acquireWake(quiet) {
    if (!('wakeLock' in navigator)) { if (quiet !== true) toast('Screen stays on only if you disable sleep in your system settings.'); return; }
    navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; l.addEventListener('release', function () { wakeLock = null; }); }, function () { /* denied */ });
  }
  function releaseWake() { if (wakeLock) { wakeLock.release().catch(function () {}); wakeLock = null; } }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && (fsElement() || state.mode === 'ceiling') && !wakeLock) acquireWake(true); });
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  // in full screen the chrome fades away after a few idle seconds (TV / wall display), and returns on any input
  var ceilingIdleTimer = null;
  function wakeIdle() {
    // the sky view hides its HUD and controls after a few idle seconds whether or not the browser is full screen
    $ceiling.classList.remove('is-idle');
    clearTimeout(ceilingIdleTimer);
    if (state.mode === 'ceiling') ceilingIdleTimer = setTimeout(function () { var ae = document.activeElement; if (!ae || !/^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) $ceiling.classList.add('is-idle'); }, 4000);
    $app.classList.remove('is-idle');
    clearTimeout(idleTimer);
    if (fsElement()) idleTimer = setTimeout(function () { var ae = document.activeElement; if (!ae || !/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) $app.classList.add('is-idle'); }, 3500);
  }
  ['pointermove', 'pointerdown', 'keydown', 'touchstart'].forEach(function (ev) { document.addEventListener(ev, wakeIdle, { passive: true }); });
  $('#btn-fullscreen').addEventListener('click', toggleFullscreen);

  $('#btn-zoom-in').addEventListener('click', function () { map.zoomIn(); });
  $('#btn-zoom-out').addEventListener('click', function () { map.zoomOut(); });

  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (e.target && e.target.isContentEditable);
    if (e.key === 'Escape') {
      if ($dialog.open || $('#help').open || e.target === $q) return;        // the search box closes its own results; Esc there must not deselect the plane
      if (state.mode === 'ceiling') {
        if (domeOpts.calibration) setDome({ calibration: false });
        else if (state.selected) select(null);
        else setMode('map');
        return;
      }
      if (!$layersPop.hidden) { toggleLayers(false); return; }
      if (state.selected) { select(null); return; }
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    var key = e.key, ceil = state.mode === 'ceiling', domeKeys = ceil || state.layout === 'strip';
    if (key === 'f' || key === 'F') { e.preventDefault(); toggleFullscreen(); }
    else if (key === 'c' || key === 'C') { e.preventDefault(); setMode(ceil ? 'map' : 'ceiling'); }
    else if (key === 'm' || key === 'M') { if (ceil) { e.preventDefault(); setMode('map'); } }
    else if (key === '?') { e.preventDefault(); showHelp(); }
    else if (key === '/') { if (!ceil) { e.preventDefault(); $q.focus(); } }
    else if (domeKeys && (key === 'ArrowLeft' || key === 'ArrowRight')) { e.preventDefault(); setDome({ rotationDeg: domeOpts.rotationDeg + (key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 15 : 1) }); }
    else if (domeKeys && (key === 'r' || key === 'R')) setDome({ rotationDeg: (Math.floor(Math.round(domeOpts.rotationDeg) / 90 + 1e-9) + 1) % 4 * 90 });
    else if (domeKeys && (key === 'n' || key === 'N')) setDome({ theme: cycle(['auto', 'night', 'contrast'], domeOpts.theme) });
    else if (domeKeys && (key === 'l' || key === 'L')) setDome({ labelDetail: cycle(['none', 'callsign', 'full'], domeOpts.labelDetail) });
    else if (domeKeys && key === '[') setDome({ minElevationDeg: domeOpts.minElevationDeg - 1 });
    else if (domeKeys && key === ']') setDome({ minElevationDeg: domeOpts.minElevationDeg + 1 });
    else if (domeKeys && (key === 'k' || key === 'K')) setDome({ calibration: !domeOpts.calibration });
    else if (domeKeys && (key === 'h' || key === 'H')) setDome({ mirror: !domeOpts.mirror });
    else if (domeKeys && (key === 'v' || key === 'V')) setDome({ flipVertical: !domeOpts.flipVertical });
    else if (key === '+' || key === '=') { if (ceil) setDome({ scale: domeOpts.scale + 0.05 }); else map.zoomIn(); }
    else if (key === '-' || key === '_') { if (ceil) setDome({ scale: domeOpts.scale - 0.05 }); else map.zoomOut(); }
  });

  // ============================================================== display modes (SPEC §8)
  //   layout 'strip'   wide + short screens (2560x720 touch strip): sky dome | "next overhead" list | map, all at once
  //   mode   'ceiling' the whole screen is the sky dome (projector aimed at the ceiling, TV wall)
  // Both draw with Ceiling (public/ceiling.js); the dome options (rotation, mirror, flip, colour, labels, min elevation)
  // are shared, persisted in localStorage and in the URL.
  var STRIP_MQ = window.matchMedia('(min-aspect-ratio: 12/5) and (max-height: 900px)');
  var domeOpts = settings.dome;
  /** URL parameters -> dome option patch */
  function paramsToPatch(P) {
    var o = {};
    if (P.rot != null) o.rotationDeg = P.rot;
    if (P.mirror != null) o.mirror = P.mirror;
    if (P.flipv != null) o.flipVertical = P.flipv;
    if (P.theme) o.theme = P.theme;
    if (P.labels) o.labelDetail = P.labels;
    if (P.minel != null) o.minElevationDeg = P.minel;
    return o;
  }
  settings.dome = domeOpts = Ceiling.normalizeOptions(Object.assign({}, domeOpts, paramsToPatch(startParams)));
  if (startParams.mode === 'strip' || startParams.mode === 'map') state.layoutOverride = startParams.mode;      // a link must not rewrite the stored preference
  state.mode = 'map';
  state.layout = 'side';

  var $ceiling = $('#ceiling'), $stage = $('#ceiling-stage'), $strip = $('#strip-dome');
  var dome = null, stripDome = null, domeExtras = new Map();

  function layoutPref() { return state.layoutOverride || settings.layout; }
  function nextOverheadItem() {
    var pr = state.preds;
    if (!pr) return null;
    for (var i = 0; i < pr.overhead.length; i++) if (pr.overhead[i].pred.approaching !== false) return pr.overhead[i];
    return null;
  }

  /** Per-frame data for the dome: where every aircraft is in the sky RIGHT NOW (dead-reckoned this frame). */
  function domeItems(now) {
    var obs = state.observer;
    if (!obs) return [];
    var o3 = { lat: obs.lat, lon: obs.lon, altM: 0 };
    var recs = store.records(), out = [], minEl = domeOpts.minElevationDeg;
    var nx = nextOverheadItem(), nextHex = nx ? nx.rec.hex : null;
    var cosLat = Math.max(0.2, Math.cos(obs.lat * Math.PI / 180));
    for (var i = 0; i < recs.length; i++) {
      var rec = recs[i], ac = rec.ac;
      if (ac.onGround) continue;
      if (Math.abs(ac.lat - obs.lat) > 3.8 || Math.abs(wrapLon(ac.lon - obs.lon)) * cosLat > 3.8) continue;      // beyond the radio horizon of anything we can see
      var tp = store.truePosition(rec, now);
      var alt = isNum(tp.altFt) ? tp.altFt : (isNum(ac.altGeomFt) ? ac.altGeomFt : null);
      if (alt === null) continue;
      var look = Geo.lookAngles(o3, { lat: tp.lat, lon: tp.lon, altM: alt * Geo.FT });
      var sel = rec.hex === state.selected;
      if (look.elevationDeg < minEl && !sel) continue;
      var ahead = store.truePosition(rec, now + 4000);
      var aAlt = Math.max(0, alt + (isNum(ac.vsFpm) ? ac.vsFpm * 4 / 60 : 0));
      var hl = Geo.lookAngles(o3, { lat: ahead.lat, lon: ahead.lon, altM: aAlt * Geo.FT });
      var ex = domeExtras.get(rec.hex);
      if (!ex || now - ex.at > 1000) { ex = domeExtrasFor(rec, tp, alt, o3, now); domeExtras.set(rec.hex, ex); }
      out.push({
        id: rec.hex, az: look.azimuthDeg, el: look.elevationDeg, headAz: hl.azimuthDeg, headEl: hl.elevationDeg, altFt: alt,
        color: PlaneArt.colorForAltitude(Math.round(alt / 1500) * 1500, false), kind: rec.kind, selected: sel, next: rec.hex === nextHex,
        label: ex.label, trail: ex.trail, future: ex.future
      });
    }
    if (domeExtras.size > 600) domeExtras.forEach(function (v, k) { if (!store.get(k)) domeExtras.delete(k); });
    return out;
  }
  /** Label text, observed trail and predicted path of one aircraft: needed at ~1 Hz, not per frame. */
  function domeExtrasFor(rec, tp, alt, o3, now) {
    var ac = rec.ac, route = routeStates.get(rec.hex), trail = [], future = [], k;
    var dest = route && route.state === 'ok' && route.route.destination ? (route.route.destination.iata || route.route.destination.icao || '') : '';
    var altM = alt * Geo.FT;
    for (k = Math.max(0, rec.trail.length - 30); k < rec.trail.length; k++) {
      var l = Geo.lookAngles(o3, { lat: rec.trail[k].lat, lon: rec.trail[k].lon, altM: altM });
      trail.push({ az: l.azimuthDeg, el: l.elevationDeg });
    }
    if (isNum(ac.gsKt) && isNum(ac.trackDeg)) {
      for (var t = 20; t <= 600; t += 20) {
        var fp = Geo.deadReckon(ac, now + t * 1000, rec.t0, { maxDtS: 5000 });
        var fa = Math.max(0, alt + (isNum(ac.vsFpm) ? ac.vsFpm * t / 60 : 0));
        var fl = Geo.lookAngles(o3, { lat: fp.lat, lon: fp.lon, altM: fa * Geo.FT });
        future.push({ az: fl.azimuthDeg, el: fl.elevationDeg });
        if (fl.elevationDeg < -1) break;
      }
    }
    return {
      at: now, trail: trail, future: future,
      label: { cs: ac.callsign || ac.reg || rec.hex.toUpperCase(), alt: isNum(alt) ? Geo.fmtAlt(Math.round(alt / 100) * 100, settings.units) : '', type: ac.type || '', dest: dest }
    };
  }
  function domeSelect(id) { if (id) select(id); else if (state.selected) select(null); }

  function setDome(patch) {
    settings.dome = domeOpts = Ceiling.normalizeOptions(Object.assign({}, domeOpts, patch));
    if (dome) dome.setOptions(domeOpts);
    if (stripDome) stripDome.setOptions(domeOpts);
    saveSettings(); writeHash(); syncDomeControls(); positionCeilingHud();
  }
  function cycle(list, cur) { return list[(list.indexOf(cur) + 1) % list.length]; }
  var THEME_NAMES = { auto: 'Auto', night: 'Night (red)', contrast: 'High contrast' };
  var LABEL_NAMES = { none: 'Off', callsign: 'Callsign', full: 'Full' };

  /** Keep every control that shows a dome option in step with the options. */
  function syncDomeControls() {
    var d = domeOpts;
    setText($('#ceiling-rot'), Math.round(d.rotationDeg) + '°');
    setText($('#ceiling-minel'), Math.round(d.minElevationDeg) + '°');
    var face = $('#ceiling-face'), match = '';
    $$('option', face).forEach(function (o) { if (o.value !== '' && +o.value === Math.round(d.rotationDeg)) match = o.value; });
    if (face.value !== match) face.value = match;
    var br = $('#ceiling-bright'); if (+br.value !== Math.round(d.brightness * 100)) br.value = Math.round(d.brightness * 100);
    $ceiling.style.setProperty('--bright', d.brightness);
    $ceiling.dataset.theme = d.theme;
    $$('#ceiling-bar [data-c]').forEach(function (b) {
      var c = b.dataset.c;
      if (c === 'mirror') b.setAttribute('aria-pressed', String(d.mirror));
      else if (c === 'flip') b.setAttribute('aria-pressed', String(d.flipVertical));
      else if (c === 'calib') b.setAttribute('aria-pressed', String(d.calibration));
      else if (c === 'theme') setText(b, 'Colour: ' + THEME_NAMES[d.theme]);
      else if (c === 'labels') setText(b, 'Labels: ' + LABEL_NAMES[d.labelDetail]);
    });
    // settings dialog
    var rot = $('#set-rot'); if (+rot.value !== Math.round(d.rotationDeg)) rot.value = Math.round(d.rotationDeg);
    setText($('#set-rot-out'), Math.round(d.rotationDeg) + '°');
    var me = $('#set-minel'); if (+me.value !== Math.round(d.minElevationDeg)) me.value = Math.round(d.minElevationDeg);
    setText($('#set-minel-out'), Math.round(d.minElevationDeg) + '°');
    $('#set-mirror').checked = d.mirror; $('#set-flip').checked = d.flipVertical; $('#set-stars').checked = d.stars;
    $$('input[name=domeTheme]').forEach(function (r) { r.checked = r.value === d.theme; });
    $$('input[name=domeLabels]').forEach(function (r) { r.checked = r.value === d.labelDetail; });
    $$('input[name=layout]').forEach(function (r) { r.checked = r.value === settings.layout; });
    toggleHidden($('#ceiling-calib'), !d.calibration);
  }

  /** Put the two HUD blocks where Ceiling.layout says they cannot touch the dome. */
  function positionCeilingHud() {
    if (!dome || state.mode !== 'ceiling') return;
    var g = dome.geometry();
    if (!g || !g.hud) return;
    $ceiling.dataset.hud = g.mode;
    [['#ceiling-hud-a', g.hud.a], ['#ceiling-hud-b', g.hud.b]].forEach(function (p) {
      var el = $(p[0]), r = p[1];
      el.style.left = Math.round(r.x) + 'px'; el.style.top = Math.round(r.y) + 'px';
      el.style.width = Math.round(r.w) + 'px'; el.style.height = Math.round(r.h) + 'px';
    });
    // type scales with the dome (a 75" TV is read from across the room)
    $ceiling.style.setProperty('--dome-d', Math.round(g.r * 2) + 'px');
  }

  var ceilingIdle = null;
  function setMode(mode) {
    if (mode === state.mode) return;
    state.mode = mode;
    var on = mode === 'ceiling';
    $ceiling.hidden = !on;
    $app.classList.toggle('is-ceiling', on);
    layer.setPaused(on);                                  // the covered map must not burn frames on a 4K projector
    if (on) {
      if (!dome) dome = Ceiling.create($stage, { getItems: domeItems, onSelect: domeSelect, options: domeOpts });
      if (stripDome) stripDome.stop();
      dome.setOptions(domeOpts);
      dome.start();
      acquireWake(true);
      if (window.ResizeObserver && !setMode._ro) { setMode._ro = new ResizeObserver(positionCeilingHud); setMode._ro.observe($ceiling); }
      positionCeilingHud();
      setBar(Math.min(innerWidth, innerHeight) >= 700);       // small screens start with the controls tucked away
      $ceiling.focus({ preventScroll: true });
    } else {
      if (dome) dome.stop();
      if (state.layout === 'strip' && stripDome) stripDome.start();
      if (!fsElement()) releaseWake();
      setTimeout(function () { map.invalidateSize({ pan: false }); }, 50);
    }
    syncDomeControls();
    updateCeilingHud(Date.now());
    writeHash();
    wakeIdle();
  }

  /** Clock, place, counts and the "next to pass" band: 1 Hz. */
  function updateCeilingHud(now) {
    var clock = new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setText($('#clock'), clock);
    if (state.mode !== 'ceiling') return;
    setText($('#ceiling-clock'), clock);
    var obs = state.observer;
    setText($('#ceiling-place'), obs ? obs.label : 'No location chosen');
    toggleHidden($('#ceiling-empty'), !!obs);
    var p = state.poll, age = p.lastOkAt ? Math.round((now - p.lastOkAt) / 1000) : null;
    var n = dome ? dome.stats.drawn : 0;
    var status = state.offline ? 'offline — showing last data' : p.phase === 'retry' ? 'reconnecting — last data ' + (age != null ? age + ' s old' : '') : age != null ? 'updated ' + (age < 2 ? 'just now' : age + ' s ago') : 'loading…';
    setText($('#ceiling-count'), n + (n === 1 ? ' aircraft' : ' aircraft') + ' above ' + Math.round(domeOpts.minElevationDeg) + '° · ' + status);
    $ceiling.classList.toggle('is-stale', state.offline || p.phase === 'retry' || (age != null && age > 20));
    var band = $('#ceiling-band'), nx = nextOverheadItem();
    if (nx) {
      var ac = nx.rec.ac, pp = nx.pred, name = ac.callsign || ac.reg || nx.rec.hex.toUpperCase();
      var what = pp.minGroundM < 500 ? 'passes overhead' : 'passes ' + fmtD(pp.minGroundM) + ' ' + dirWord(pp.azimuthDeg);
      setText(band, name + ' · ' + (pp.tcaS < 3 ? what.replace('passes', 'is') + ' now' : what + ' in ' + fmtClock(pp.tcaS)) + ' · ' + (ac.type ? PlaneArt.label(nx.rec.kind) + ' (' + ac.type + ')' : PlaneArt.label(nx.rec.kind)) + ' · ' + altPhrase(ac, nx.pos.altFt));
      band.classList.toggle('is-imminent', pp.tcaS <= 60);
    } else {
      setText(band, obs ? 'Nothing will pass within ' + Geo.fmtDistance(settings.zoneKm * 1000, settings.units) + ' of you in the next 30 minutes' : '');
      band.classList.remove('is-imminent');
    }
    if (dome) setAttr($stage, 'aria-label', 'Sky dome, north at the top, east on the left. ' + n + ' aircraft above the horizon.' + (nx ? ' Next to pass: ' + band.textContent : ''));
  }

  // ---- ceiling controls ----------------------------------------------------------------------------
  function ceilingAct(a) {
    var d = domeOpts;
    if (a === 'map') setMode('map');
    else if (a === 'fs') toggleFullscreen();
    else if (a === 'rot-') setDome({ rotationDeg: d.rotationDeg - 15 });
    else if (a === 'rot+') setDome({ rotationDeg: d.rotationDeg + 15 });
    else if (a === 'mirror') setDome({ mirror: !d.mirror });
    else if (a === 'flip') setDome({ flipVertical: !d.flipVertical });
    else if (a === 'theme') setDome({ theme: cycle(['auto', 'night', 'contrast'], d.theme) });
    else if (a === 'labels') setDome({ labelDetail: cycle(['none', 'callsign', 'full'], d.labelDetail) });
    else if (a === 'minel-') setDome({ minElevationDeg: d.minElevationDeg - 1 });
    else if (a === 'minel+') setDome({ minElevationDeg: d.minElevationDeg + 1 });
    else if (a === 'calib') setDome({ calibration: !d.calibration });
    else if (a === 'help') showHelp();
  }
  $('#ceiling-bar').addEventListener('click', function (e) { var b = e.target.closest('[data-c]'); if (b) ceilingAct(b.dataset.c); });
  $('#ceiling-face').addEventListener('change', function (e) { if (e.target.value !== '') setDome({ rotationDeg: +e.target.value }); });
  $('#ceiling-bright').addEventListener('input', function (e) { setDome({ brightness: +e.target.value / 100 }); });
  $('#btn-ceiling').addEventListener('click', function () { setMode('ceiling'); });
  /** The controls bar covers part of the dome: open by default on big screens, behind a "Controls" button on small ones. */
  function setBar(open) { $ceiling.dataset.bar = open ? 'open' : 'closed'; $('#ceiling-menu').setAttribute('aria-expanded', String(open)); }
  $('#ceiling-menu').addEventListener('click', function () { setBar($ceiling.dataset.bar === 'closed'); });
  function showHelp() { var h = $('#help'); if (h.showModal) { if (!h.open) h.showModal(); } else h.setAttribute('open', ''); }

  // ---- strip layout ----------------------------------------------------------------------------------
  function stripCards() {
    var rem = remPx(), alertH = $alert.hidden ? 0 : $alert.offsetHeight + 8;
    return clamp(Math.floor((innerHeight - 5 * rem - alertH) / (9.6 * rem)), 1, 5);
  }
  function applyLayout() {
    var pref = layoutPref(), strip = pref === 'strip' || (pref === 'auto' && STRIP_MQ.matches);
    var rootEl = document.documentElement;
    rootEl.dataset.layout = state.layout = strip ? 'strip' : (SHEET_MQ.matches ? 'sheet' : 'side');
    $strip.hidden = !strip;
    if (strip) {
      if (!stripDome) stripDome = Ceiling.create($strip, { getItems: domeItems, onSelect: domeSelect, embedded: true, options: domeOpts });
      if (state.mode !== 'ceiling') stripDome.start();
      $app.dataset.panel = 'open'; $('#panel').removeAttribute('inert'); $('#btn-open-panel').hidden = true;
    } else if (stripDome) stripDome.stop();
  }
  if (STRIP_MQ.addEventListener) STRIP_MQ.addEventListener('change', function () { onLayoutChange(); renderLists(); });

  // ========================================================================= hash changes + boot
  window.addEventListener('hashchange', function () {
    // read the hash ONCE: applying the display options rewrites it (writeHash), which must not clobber what the user typed
    var raw = location.hash, P = parseParams(raw), h = parseHash(raw);
    var patch = paramsToPatch(P), d = domeOpts, changed = Object.keys(patch).some(function (k) { return d[k] !== patch[k]; });
    if (changed) setDome(patch);
    if (P.mode === 'ceiling') setMode('ceiling');
    else if (state.mode === 'ceiling' && (P.mode === 'map' || P.mode === 'strip' || !P.mode)) setMode('map');
    if ((P.mode === 'strip' || P.mode === 'map') && state.layoutOverride !== P.mode) { state.layoutOverride = P.mode; onLayoutChange(); }
    if (!h) return;
    var cur = state.observer;
    if (cur && Math.abs(cur.lat - h.lat) < 1e-4 && Math.abs(cur.lon - h.lon) < 1e-4 && (!h.zoom || h.zoom === map.getZoom())) return;
    setObserver({ lat: h.lat, lon: h.lon }, { fly: false });
    revealLatLng([h.lat, h.lon], h.zoom || map.getZoom(), false);
  });

  document.documentElement.dataset.ui = settings.ui;
  applyTheme();
  applyBasemap();
  syncSettingsForm();
  onLayoutChange();
  setSnap(sheetMode() ? 'half' : 'half');
  if (initial.obs) {
    // restore the pin; if it came from the URL hash, centre it in the free part of the map
    setObserver({ lat: initial.obs.lat, lon: initial.obs.lon, label: initial.obs.label }, {});
    if (startHash || !initial.center) revealLatLng([initial.obs.lat, initial.obs.lon], clamp(initial.zoom, 3, 18), false);
  } else {
    toggleHidden($('#map-prompt'), false);
    renderLists();
  }
  renderMapNote();
  renderStatus();
  syncDomeControls();
  if (startParams.mode === 'ceiling') setMode('ceiling');
  poller.setHidden(document.hidden);
  poller.start();
  map.whenReady(function () { setTimeout(function () { map.invalidateSize({ pan: false }); }, 0); });

  // Handle for automated tests and debugging (read-only use).
  window.__overheadSky = {
    map: map, layer: layer, store: store, state: state, poller: poller, settings: settings, routeBook: routeBook,
    select: select, setObserver: setObserver, refreshAll: refreshAll, sky: sky, tick: tick, getPlan: getPlan, routeStates: routeStates,
    setMode: setMode, setDome: setDome, domeItems: domeItems, getDome: function () { return state.mode === 'ceiling' ? dome : stripDome; },
    applyLayout: applyLayout
  };
})();
