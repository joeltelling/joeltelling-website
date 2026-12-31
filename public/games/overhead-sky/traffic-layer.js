/*!
 * TrafficLayer — a Leaflet layer that draws every aircraft (and route lines) on ONE <canvas>.
 *
 * Why a canvas: 1,500+ aircraft must glide at >= 30 fps. There is no per-plane DOM; each frame we
 *   1. cull records to the padded viewport using their last reported position,
 *   2. dead-reckon only the survivors (Fleet.position -> Geo.deadReckon, eased after each poll),
 *   3. project with our own Web-Mercator maths (Leaflet rounds layer points to whole pixels, which would
 *      make slow planes move in visible steps) and draw cached, altitude-coloured sprites rotated to
 *      their track.
 * The canvas lives in a map pane so it moves with the map while dragging; it is exactly viewport-sized and redrawn
 * every frame. There is no CSS zoom animation to fall out of step with: the map zooms continuously (fractional zoom,
 * one `zoom` event per frame, see smooth-zoom.js) and the layer redraws synchronously on each of those events, projecting
 * from the live map state, so aircraft, route lines, the overhead-zone ring and the coverage ring stay glued to the
 * tiles on every frame of a zoom. Everything that used to change in whole steps with the zoom level (icon size, the
 * dot -> icon switch, callsign labels) is now a continuous function of the zoom.
 * The backing store is capped at ~8 megapixels so 4K screens at devicePixelRatio 2 stay smooth.
 *
 * Hit-testing scans the screen positions recorded during the last draw (a few thousand floats; faster
 * than maintaining a grid at this size).
 */
(function (root) {
  'use strict';
  var L = root.L, Geo = root.Geo, PlaneArt = root.PlaneArt;

  var MAX_BACKING_PX = 8e6;
  var CULL_PAD_DEG = 0.45;          // aircraft move <= ~25 km between polls (dead-reckoning is clamped to 90 s)
  var DOT_ZOOM = 7;                 // below this zoom aircraft are drawn as dots with a heading tick (each aircraft switches within +/- DOT_BLEND of it)
  var DOT_BLEND = 0.4;
  var LABEL_ZOOM = 10;              // from this zoom the nearest aircraft get callsign labels (faded in over LABEL_BLEND)
  var LABEL_BLEND = 0.6;
  var ICON_SCALE = [[7, 0.62], [8, 0.72], [9, 0.82], [10, 0.92], [11, 1], [13, 1.1], [15, 1.25]];   // zoom -> icon size factor
  var ZONE_COLOR = '#ffb020';
  var CAP_RING_NM = 500;
  var MAX_LABELS = 40;
  var ALT_STOPS = [0, 400, 1000, 2000, 3000, 4500, 6000, 8000, 10000, 13000, 17000, 21000, 25000, 29000, 33000, 37000, 41000, 45000];
  var KIND_INDEX = {};              // kind -> small integer (sprite cache keys)
  var TAU = Math.PI * 2;
  var D2R = Math.PI / 180;

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  /** A stable offset in [-DOT_BLEND, +DOT_BLEND] per aircraft (from its hex): when it switches between dot and icon. */
  function dotOffset(rec) {
    var o = rec._dotOff;
    if (o === undefined) {
      var h = 2166136261, hex = rec.hex || '';
      for (var i = 0; i < hex.length; i++) { h ^= hex.charCodeAt(i); h = Math.imul(h, 16777619); }
      o = rec._dotOff = (((h >>> 0) % 1000) / 999 - 0.5) * 2 * DOT_BLEND;
    }
    return o;
  }

  /** Icon size factor: linear between the old per-level steps, so icons grow smoothly while zooming. */
  function iconFactor(zoom) {
    var t = ICON_SCALE;
    if (zoom <= t[0][0]) return t[0][1];
    for (var i = 1; i < t.length; i++) {
      if (zoom <= t[i][0]) return t[i - 1][1] + (t[i][1] - t[i - 1][1]) * (zoom - t[i - 1][0]) / (t[i][0] - t[i - 1][0]);
    }
    return t[t.length - 1][1];
  }

  /** Altitude bucket index: quantised so the sprite cache stays small. -1 ground, -2 unknown. */
  function altBucket(rec) {
    var ac = rec.ac;
    if (ac.onGround) return -1;
    var a = rec.dAlt;
    if (typeof a !== 'number' || !isFinite(a)) return -2;
    var lo = 0, hi = ALT_STOPS.length - 1;
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (ALT_STOPS[mid] <= a) lo = mid; else hi = mid - 1; }
    return lo;
  }

  var TrafficLayer = L.Layer.extend({
    options: { pane: 'trafficPane', iconScale: 1, positionFn: null, lookup: null, labelFn: null },

    initialize: function (options) {
      L.setOptions(this, options);
      this._records = [];
      this._routes = [];
      this._selected = null;
      this._alert = null;               // { hex, text, atLat, atLon }: the plane the user is told to look for
      this._hover = null;
      this._dim = false;
      this._observer = null;
      this._outline = '#0b1626';
      this._chip = 'rgba(255,255,255,.88)';
      this._chipInk = '#0b1626';
      this._sprites = new Map();
      this._bucketColor = ALT_STOPS.map(function (a) { return PlaneArt.colorForAltitude(a, false); });
      this._hx = []; this._hy = []; this._hr = []; this._hrec = [];
      this._drawn = 0;
      this._labelSet = new Set();
      this._labelAlpha = new Map();     // hex -> 0..1: labels fade in and out instead of popping
      this._labelAt = 0;
      this._labelTs = 0;
      this._zoneM = 0;                  // overhead-zone ring radius around the observer (m), 0 = none
      this._zoneKey = ''; this._zonePts = null;
      this._capRing = false;            // coverage ring (the server's 500 nm limit) around the view centre
      this._fresh = false;              // a synchronous (zoom-event) draw already painted this frame
      this._frames = 0; this._statAt = 0; this._busyMs = 0;
      this.stats = { fps: 0, drawMs: 0, drawn: 0, total: 0, routes: 0 };
      this._reduceMotion = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
      this._tick = this._tick.bind(this);
    },

    // ------------------------------------------------------------------------------------ public API
    setRecords: function (records) { this._records = records || []; },
    /** items: [{ hex, color, selected, mode: 'route'|'trail', route: {origin, destination}|null, approx?: dotted best guess }] */
    setRoutes: function (items) {
      var old = new Map(this._routes.map(function (r) { return [r.hex, r]; }));
      this._routes = (items || []).map(function (it) {
        var prev = old.get(it.hex);
        // keep the cached geometry when the same route is re-submitted
        var keep = prev && prev.mode === it.mode && prev.route === it.route;
        return { hex: it.hex, color: it.color, selected: !!it.selected, quiet: !!it.quiet, mode: it.mode, route: it.route, approx: !!it.approx,
                 arcs: keep ? prev.arcs : null, arcAt: keep ? prev.arcAt : 0, ahead: keep ? prev.ahead : null };
      });
    },
    setSelected: function (hex) { this._selected = hex || null; },
    /**
     * Mark the plane the "Look up!" banner is about: pulsing ring, an amber "LOOK NE · 34° UP" chip that is never
     * culled, a line from the observer towards the plane and a marker where it will be closest.
     * setAlert(null) clears it. info: { text, atLat, atLon }
     */
    setAlert: function (hex, info) {
      this._alert = hex ? { hex: hex, text: (info && info.text) || '', atLat: info && info.atLat, atLon: info && info.atLon } : null;
    },
    setHover: function (hex) { this._hover = hex || null; },
    /** Stop drawing while the map is covered (sky view): a 4K projector should not repaint a map nobody sees. */
    setPaused: function (v) { this._paused = !!v; },
    setDim: function (v) { this._dim = !!v; },
    /** While an aircraft is selected the other routes step back. */
    setFocus: function (v) { this._focus = !!v; },
    setObserver: function (o) { this._observer = o || null; this._zoneKey = ''; },
    /** Radius (m) of the dashed "overhead zone" ring drawn around the observer; 0 hides it. */
    setZone: function (m) { this._zoneM = m > 0 ? m : 0; this._zoneKey = ''; },
    /** Show / hide the coverage ring (500 nm around the view centre) that goes with the "nearest 500 nm" note. */
    setCapRing: function (on) { this._capRing = !!on; },
    setIconScale: function (s) { this.options.iconScale = clamp(s || 1, 0.6, 2); },
    /** theme: { outline, chip, chipInk } colours that read on the current basemap */
    setTheme: function (t) {
      this._outline = t.outline; this._chip = t.chip; this._chipInk = t.chipInk;
      this._sprites.clear();
    },

    /** The aircraft record under a container point (or null). Uses the screen positions of the last frame. */
    hitTest: function (pt, slop) {
      var best = null, bestD = Infinity;
      slop = slop == null ? 6 : slop;
      for (var i = 0; i < this._drawn; i++) {
        var dx = this._hx[i] - pt.x, dy = this._hy[i] - pt.y;
        var r = this._hr[i] + slop;
        var d = dx * dx + dy * dy;
        if (d <= r * r && d < bestD) { bestD = d; best = this._hrec[i]; }
      }
      return best;
    },

    /** Container point of an aircraft record (as of the last frame), or null. */
    screenPoint: function (rec) {
      for (var i = 0; i < this._drawn; i++) if (this._hrec[i] === rec) return { x: this._hx[i], y: this._hy[i] };
      return null;
    },

    // ----------------------------------------------------------------------------- Leaflet lifecycle
    onAdd: function (map) {
      this._map = map;
      if (!map.getPane(this.options.pane)) {
        map.createPane(this.options.pane).style.zIndex = 450;
      }
      var c = this._canvas = L.DomUtil.create('canvas', 'traffic-canvas');
      c.setAttribute('aria-hidden', 'true');
      c.style.pointerEvents = 'none';
      c.style.position = 'absolute';
      c.style.left = '0'; c.style.top = '0';
      map.getPane(this.options.pane).appendChild(c);
      this._ctx = c.getContext('2d', { alpha: true });
      map.on('zoom', this._onZoom, this);
      this._running = true;
      this._raf = root.requestAnimationFrame(this._tick);
    },

    onRemove: function () {
      this._running = false;
      if (this._raf) root.cancelAnimationFrame(this._raf);
      this._map.off('zoom', this._onZoom, this);
      L.DomUtil.remove(this._canvas);
    },

    /**
     * The map zooms continuously (one `zoom` event per frame): paint right now, from the state of this very frame, so
     * the canvas is never a frame behind the tiles and markers. _tick then skips its own redundant draw for this frame.
     */
    _onZoom: function () {
      if (!this._running || this._paused || root.document.hidden) return;
      this._paint(Date.now());
      this._fresh = true;
    },

    // ------------------------------------------------------------------------------------- frame loop
    _tick: function (ts) {
      if (!this._running) return;
      this._raf = root.requestAnimationFrame(this._tick);
      if (root.document.hidden || this._paused) return;
      if (this._fresh) { this._fresh = false; this._frames++; return; }     // already painted by this frame's zoom event
      this._paint(Date.now(), true);
    },

    _paint: function (now, timed) {
      var t0 = root.performance.now();
      try { this._draw(now); } catch (err) {
        if (!this._warned) { this._warned = true; root.console.error('[TrafficLayer] draw failed', err); }
      }
      var t1 = root.performance.now();
      this._busyMs += t1 - t0; if (timed) this._frames++;
      if (t1 - this._statAt >= 1000) {
        var secs = (t1 - this._statAt) / 1000;
        this.stats.fps = Math.round(this._frames / secs * 10) / 10;
        this.stats.drawMs = Math.round(this._busyMs / this._frames * 100) / 100;
        this._frames = 0; this._busyMs = 0; this._statAt = t1;
      }
    },

    _fit: function (w, h) {
      var dpr = root.devicePixelRatio || 1;
      dpr = Math.max(1, Math.min(dpr, Math.sqrt(MAX_BACKING_PX / Math.max(1, w * h))));
      if (w !== this._w || h !== this._h || dpr !== this._dpr) {
        this._w = w; this._h = h; this._dpr = dpr;
        var c = this._canvas;
        c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
        c.style.width = w + 'px'; c.style.height = h + 'px';
        this._sprites.clear();
      }
    },

    /** Cached sprite for (kind, size, altitude bucket). Numeric key: this runs once per aircraft per frame. */
    _sprite: function (kind, size, bucket) {
      var ki = KIND_INDEX[kind];
      if (ki === undefined) ki = KIND_INDEX[kind] = Object.keys(KIND_INDEX).length;
      var key = (ki * 256 + size) * 32 + bucket + 2;
      var s = this._sprites.get(key);
      if (!s) {
        var fill = bucket === -1 ? PlaneArt.GROUND_COLOR : bucket === -2 ? '#9aa5b1' : this._bucketColor[bucket];
        s = PlaneArt.sprite(kind, { size: size, fill: fill, stroke: this._outline }, this._dpr);
        if (this._sprites.size > 2500) this._sprites.clear();
        this._sprites.set(key, s);
      }
      return s;
    },

    _draw: function (now) {
      var map = this._map, ctx = this._ctx;
      var sz = map.getSize();
      this._fit(sz.x, sz.y);
      var w = this._w, h = this._h, dpr = this._dpr;
      L.DomUtil.setPosition(this._canvas, map.containerPointToLayerPoint([0, 0]));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      var zoom = map.getZoom();
      var scale = 256 * Math.pow(2, zoom);
      var origin = map.getPixelOrigin();
      var tl = map.containerPointToLayerPoint([0, 0]);
      var ox = origin.x + tl.x, oy = origin.y + tl.y;
      var center = map.getCenter();
      var cLon = center.lng;
      this.view = { zoom: zoom, ox: ox, oy: oy, w: w, h: h };      // the projection of the last frame (tests compare it with the DOM layers)
      var b = map.getBounds();
      var padLat = CULL_PAD_DEG;
      var south = b.getSouth() - padLat, north = b.getNorth() + padLat;
      var latMid = Math.min(80, Math.abs(center.lat));
      var padLon = CULL_PAD_DEG / Math.max(0.2, Math.cos(latMid * D2R));
      var west = b.getWest() - padLon, east = b.getEast() + padLon;
      var wide = (east - west) >= 360;

      var positionFn = this.options.positionFn;
      var records = this._records;
      // dot <-> icon: every aircraft switches at its own zoom within DOT_ZOOM +/- DOT_BLEND (a stable per-aircraft offset), so
      // the change is a dissolve spread over 0.8 of a level instead of the whole sky popping at once; costs one draw per aircraft
      var zf = iconFactor(zoom) * this.options.iconScale;
      var dotZoomLo = DOT_ZOOM - DOT_BLEND, dotZoomHi = DOT_ZOOM + DOT_BLEND;
      var dim = this._dim ? 0.42 : 1;
      var selHex = this._selected, hoverHex = this._hover;
      var alertHex = this._alert && this._alert.hex !== selHex ? this._alert.hex : null, alertRec = null;

      // ---- rings, then route lines (under the aircraft) ---------------------------------------------
      this._drawRings(ctx, scale, ox, oy, cLon, center, w, h);
      this._drawRoutes(ctx, now, scale, ox, oy, cLon, dim);

      // ---- aircraft -------------------------------------------------------------------------------
      var n = 0, selRec = null, hoverRec = null;
      var hx = this._hx, hy = this._hy, hr = this._hr, hrec = this._hrec;
      var lat, lon, x, y;
      var outline = this._outline, curAlpha = -1;
      for (var i = 0; i < records.length; i++) {
        var rec = records[i];
        var ac = rec.ac;
        lat = ac.lat;
        if (lat < south || lat > north) continue;
        lon = ac.lon;
        if (!wide) {
          var dl = lon - cLon;
          if (dl > 180) lon -= 360; else if (dl < -180) lon += 360;
          if (lon < west || lon > east) {
            // the view may straddle the antimeridian: test the other copy too
            if (lon + 360 < west || lon + 360 > east) { if (lon - 360 < west || lon - 360 > east) continue; }
          }
        }
        positionFn(rec, now);
        lat = clamp(rec.dLat, -85.0511, 85.0511);
        lon = rec.dLon;
        var dl2 = lon - cLon;
        if (dl2 > 180) lon -= 360; else if (dl2 < -180) lon += 360;
        x = (lon + 180) / 360 * scale - ox;
        y = (0.5 - Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2)) / TAU) * scale - oy;
        if (x < -48 || x > w + 48 || y < -48 || y > h + 48) continue;

        var isSel = rec.hex === selHex, isHover = rec.hex === hoverHex;
        var size = (PlaneArt.SIZE_PX[rec.kind] || 22) * zf * (ac.onGround ? 0.8 : 1);       // exact (fractional) size: grows smoothly
        var dotMode = zoom <= dotZoomLo ? true : zoom >= dotZoomHi ? false : zoom < DOT_ZOOM + dotOffset(rec);
        var rad = dotMode ? 7 : Math.max(10, size * 0.55);
        hx[n] = x; hy[n] = y; hr[n] = rad; hrec[n] = rec; n++;
        if (isSel) { selRec = rec; selRec._x = x; selRec._y = y; selRec._size = size; continue; }
        if (alertHex && rec.hex === alertHex) { alertRec = rec; alertRec._x = x; alertRec._y = y; alertRec._size = size; continue; }
        if (isHover) { hoverRec = rec; hoverRec._x = x; hoverRec._y = y; hoverRec._size = size; }
        var born = (now - rec.born) / 600;
        var alpha = (born < 1 ? Math.max(0.05, born) : 1) * dim;
        if (alpha !== curAlpha) { ctx.globalAlpha = alpha; curAlpha = alpha; }
        this._drawPlane(ctx, rec, x, y, size, dotMode, 1, outline);
      }
      this._drawn = n;
      ctx.globalAlpha = dim;

      // ---- the plane to look for: bearing line, closest-approach marker, ring, sprite ---------------------
      if (alertRec) this._drawAlert(ctx, alertRec, now, scale, ox, oy, cLon, outline, zoom < DOT_ZOOM + dotOffset(alertRec));

      // ---- hovered + selected on top ----------------------------------------------------------------
      if (hoverRec && hoverRec !== selRec) {
        ctx.globalAlpha = 1;
        ctx.beginPath(); ctx.arc(hoverRec._x, hoverRec._y, Math.max(12, hoverRec._size * 0.7), 0, TAU);
        ctx.lineWidth = 2; ctx.strokeStyle = this._chipInk; ctx.stroke();
      }
      if (selRec) {
        ctx.globalAlpha = Math.max(dim, 0.7);
        var sr = Math.max(16, selRec._size * 0.85);
        ctx.beginPath(); ctx.arc(selRec._x, selRec._y, sr, 0, TAU);
        ctx.fillStyle = 'rgba(255,176,32,.22)'; ctx.fill();
        ctx.lineWidth = 2.5; ctx.strokeStyle = '#ffb020'; ctx.stroke();
        if (!this._reduceMotion) {
          var ph = (now % 1800) / 1800;
          ctx.beginPath(); ctx.arc(selRec._x, selRec._y, sr + ph * 16, 0, TAU);
          ctx.globalAlpha = 0.55 * (1 - ph) * Math.max(dim, 0.7);
          ctx.lineWidth = 2; ctx.stroke();
        }
        ctx.globalAlpha = 1;
        this._drawPlane(ctx, selRec, selRec._x, selRec._y, selRec._size * 1.25, zoom < DOT_ZOOM + dotOffset(selRec), 1.25, outline);
      }
      ctx.globalAlpha = 1;

      // ---- labels -----------------------------------------------------------------------------------
      this._drawLabels(ctx, now, zoom, w, h, selRec, hoverRec, dim, alertRec);
      this.stats.drawn = n; this.stats.total = records.length; this.stats.routes = this._routes.length;
    },

    _drawAlert: function (ctx, rec, now, scale, ox, oy, cLon, outline, dotMode) {
      var al = this._alert, x = rec._x, y = rec._y;
      ctx.globalAlpha = 1;
      // line from the observer pin towards the plane: "it comes from over there"
      if (this._observer) {
        var odl = this._observer.lon - cLon;
        var o = this._project(this._observer.lat, this._observer.lon, odl > 180 ? -360 : odl < -180 ? 360 : 0, scale, ox, oy);
        ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(x, y);
        ctx.lineWidth = 4; ctx.strokeStyle = this._chip; ctx.setLineDash([]); ctx.stroke();
        ctx.lineWidth = 2; ctx.strokeStyle = '#ff7a2f'; ctx.setLineDash([2, 6]); ctx.stroke(); ctx.setLineDash([]);
        // where it will be closest to the observer
        if (typeof al.atLat === 'number' && typeof al.atLon === 'number') {
          var adl = al.atLon - cLon, a = this._project(al.atLat, al.atLon, adl > 180 ? -360 : adl < -180 ? 360 : 0, scale, ox, oy);
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(a[0], a[1]);
          ctx.lineWidth = 1.6; ctx.strokeStyle = '#ff7a2f'; ctx.setLineDash([6, 5]); ctx.stroke(); ctx.setLineDash([]);
          ctx.beginPath(); ctx.moveTo(a[0], a[1] - 7); ctx.lineTo(a[0] + 7, a[1]); ctx.lineTo(a[0], a[1] + 7); ctx.lineTo(a[0] - 7, a[1]); ctx.closePath();
          ctx.fillStyle = '#ffb020'; ctx.fill(); ctx.lineWidth = 1.6; ctx.strokeStyle = outline; ctx.stroke();
        }
      }
      var sr = Math.max(18, rec._size * 0.95);
      ctx.beginPath(); ctx.arc(x, y, sr, 0, TAU);
      ctx.fillStyle = 'rgba(255,122,47,.2)'; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = '#ff7a2f'; ctx.stroke();
      if (!this._reduceMotion) {                       // pulse (off under prefers-reduced-motion)
        var ph = (now % 1400) / 1400;
        ctx.beginPath(); ctx.arc(x, y, sr + ph * 22, 0, TAU);
        ctx.globalAlpha = 0.7 * (1 - ph); ctx.lineWidth = 2.5; ctx.stroke(); ctx.globalAlpha = 1;
      }
      this._drawPlane(ctx, rec, x, y, rec._size * 1.2, dotMode, 1.2, outline);
    },

    _drawPlane: function (ctx, rec, x, y, size, dotMode, boost, outline) {
      var ac = rec.ac;
      var bucket = altBucket(rec);
      var track = ac.trackDeg;
      var hasHeading = typeof track === 'number' && isFinite(track);
      if (ac.emergency) {
        ctx.beginPath(); ctx.arc(x, y, Math.max(13, size * 0.75), 0, TAU);
        ctx.setLineDash([4, 3]); ctx.lineWidth = 2.2; ctx.strokeStyle = '#e5484d'; ctx.stroke(); ctx.setLineDash([]);
      }
      if (dotMode || !hasHeading) {
        var r = dotMode ? 3.4 * boost : Math.max(5, size * 0.28);
        var fill = bucket === -1 ? PlaneArt.GROUND_COLOR : bucket === -2 ? '#9aa5b1' : this._bucketColor[bucket];
        if (hasHeading && dotMode) {
          var a = track * D2R, len = 7 * boost + r;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(a) * len, y - Math.cos(a) * len);
          ctx.lineWidth = 2.6; ctx.strokeStyle = outline; ctx.stroke();
          ctx.lineWidth = 1.3; ctx.strokeStyle = fill; ctx.stroke();
        }
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
        ctx.fillStyle = fill; ctx.fill();
        ctx.lineWidth = 1.2; ctx.strokeStyle = outline; ctx.stroke();
        return;
      }
      // The sprite is cached at a 4 px size step and drawn at the exact size (<= 2 px of resampling), so the icon
      // grows continuously with the zoom instead of stepping.
      var sp = this._sprite(rec.kind, Math.max(8, Math.round(size / 4) * 4), bucket);
      // one setTransform (rotation + translation + dpr) instead of save/translate/rotate/restore: ~2x cheaper per sprite
      var a2 = track * D2R, k = this._dpr, c = Math.cos(a2) * k, sn = Math.sin(a2) * k;
      ctx.setTransform(c, sn, -sn, c, x * k, y * k);
      ctx.drawImage(sp, -size / 2, -size / 2, size, size);
      ctx.setTransform(k, 0, 0, k, 0, 0);
    },

    // ------------------------------------------------------------------------------------------- rings
    /** A geodesic circle as lat/lon points (n segments). */
    _circle: function (lat, lon, radiusM, n) {
      var pts = [];
      for (var i = 0; i < n; i++) { var d = Geo.destination(lat, lon, i * 360 / n, radiusM); pts.push([d.lat, d.lon]); }
      return pts;
    },

    _strokeRing: function (ctx, pts, lon0, scale, ox, oy, cLon, o) {
      var dl = lon0 - cLon, shift = dl > 180 ? -360 : dl < -180 ? 360 : 0;
      ctx.beginPath();
      for (var i = 0; i < pts.length; i++) {
        var lon = pts[i][1]; var d2 = lon - lon0; if (d2 > 180) lon -= 360; else if (d2 < -180) lon += 360;     // keep one connected ring across the antimeridian
        var p = this._project(pts[i][0], lon, shift, scale, ox, oy);
        if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]);
      }
      ctx.closePath();
      if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); }
      if (o.under) { ctx.setLineDash([]); ctx.lineWidth = o.width + 1.6; ctx.strokeStyle = o.under; ctx.stroke(); }
      ctx.setLineDash(o.dash || []); ctx.lineWidth = o.width; ctx.strokeStyle = o.color; ctx.stroke();
      ctx.setLineDash([]);
    },

    /**
     * The dashed overhead-zone ring around the observer and the coverage ring around the view centre. They are drawn
     * here (not as SVG vector layers) so they are re-projected from the live map state on every frame of a zoom and keep
     * a constant stroke width, instead of being scaled with the SVG until the zoom ends.
     */
    _drawRings: function (ctx, scale, ox, oy, cLon, center, w, h) {
      var obs = this._observer;
      if (obs && this._zoneM > 0) {
        var key = obs.lat + '|' + obs.lon + '|' + this._zoneM;
        if (key !== this._zoneKey) { this._zoneKey = key; this._zonePts = this._circle(obs.lat, obs.lon, this._zoneM, 72); }
        // skip the work when the ring is far off screen or too small to see
        var rpx = this._zoneM / (156543.03392 * Math.cos(obs.lat * D2R) / (scale / 256));
        var dlo = obs.lon - cLon, sh = dlo > 180 ? -360 : dlo < -180 ? 360 : 0;
        var op = this._project(obs.lat, obs.lon, sh, scale, ox, oy);
        if (rpx >= 0.75 && op[0] > -rpx - 8 && op[0] < w + rpx + 8 && op[1] > -rpx - 8 && op[1] < h + rpx + 8) {
          ctx.globalAlpha = this._dim ? 0.5 : 1;
          this._strokeRing(ctx, this._zonePts, obs.lon, scale, ox, oy, cLon, { color: ZONE_COLOR, width: 2, dash: [7, 7], fill: 'rgba(255,176,32,.09)', under: 'rgba(0,0,0,.22)' });
          ctx.globalAlpha = 1;
        }
      }
      if (this._capRing) {
        var pts = this._circle(center.lat, center.lng, CAP_RING_NM * Geo.NM, 96);
        ctx.globalAlpha = 0.7;
        this._strokeRing(ctx, pts, center.lng, scale, ox, oy, cLon, { color: ZONE_COLOR, width: 1.5, dash: [2, 8] });
        ctx.globalAlpha = 1;
      }
    },

    // ---------------------------------------------------------------------------------- route lines
    _project: function (lat, lon, shiftLon, scale, ox, oy) {
      lat = clamp(lat, -85.0511, 85.0511);
      return [
        (lon + shiftLon + 180) / 360 * scale - ox,
        (0.5 - Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2)) / TAU) * scale - oy
      ];
    },

    _drawRoutes: function (ctx, now, scale, ox, oy, cLon, dim) {
      var routes = this._routes;
      if (!routes.length) return;
      var positionFn = this.options.positionFn, lookup = this.options.lookup;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      // non-selected first so the selected route is on top
      for (var pass = 0; pass < 2; pass++) {
        for (var i = 0; i < routes.length; i++) {
          var it = routes[i];
          if (it.selected !== (pass === 1)) continue;
          var rec = lookup(it.hex);
          if (!rec) continue;
          if (rec.dT !== now) positionFn(rec, now);
          var lat = rec.dLat, lon = rec.dLon;
          var dl = lon - cLon, shiftP = dl > 180 ? -360 : dl < -180 ? 360 : 0;
          var sel = it.selected;
          var width = sel ? 3.4 : it.quiet ? 1.3 : 1.7;
          ctx.globalAlpha = (sel ? 1 : this._focus ? 0.25 : it.quiet ? 0.32 : 0.55) * dim;
          if (it.mode === 'route' && it.route) this._drawArcs(ctx, it, rec, lat, lon, shiftP, width, scale, ox, oy, now);
          else if (it.mode === 'trail') this._drawTrail(ctx, it, rec, lat, lon, shiftP, width, scale, ox, oy, now);
        }
      }
      ctx.globalAlpha = 1; ctx.setLineDash([]);
    },

    _stroke: function (ctx, pts, color, width, dash, noCasing) {
      if (pts.length < 2) return;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (var k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
      ctx.setLineDash(dash && dash[0] < 1 ? dash : []);          // dots keep dotted casings, everything else a solid one
      if (!noCasing) { ctx.lineWidth = width + 2.6; ctx.strokeStyle = this._chip; ctx.stroke(); }       // casing: readable on any map
      ctx.setLineDash(dash || []);
      ctx.lineWidth = width; ctx.strokeStyle = color; ctx.stroke();
      ctx.setLineDash([]);
    },

    _drawArcs: function (ctx, it, rec, lat, lon, shiftP, width, scale, ox, oy, now) {
      var o = it.route.origin, d = it.route.destination;
      // geometry is rebuilt at ~2 Hz; the end points that touch the aircraft are patched every frame
      if (!it.arcs || now - it.arcAt > 500) {
        var n = it.selected ? 64 : 28;
        it.arcs = { a: Geo.greatCircleArc(o.lat, o.lon, lat, lon, n), b: Geo.greatCircleArc(lat, lon, d.lat, d.lon, n), lon0: lon };
        it.arcAt = now;
      }
      var arcs = it.arcs, P = this._project.bind(this);
      var a = arcs.a, b = arcs.b;
      var shiftA = (arcs.lon0 + shiftP) - a[a.length - 1][1];     // keep the arc glued to the (wrapped) aircraft
      var shiftB = shiftP - (b[0][1] - arcs.lon0);
      var pa = new Array(a.length), pb = new Array(b.length), k;
      for (k = 0; k < a.length - 1; k++) pa[k] = P(a[k][0], a[k][1], shiftA, scale, ox, oy);
      var here = P(lat, lon, shiftP, scale, ox, oy);
      pa[a.length - 1] = here;
      pb[0] = here;
      for (k = 1; k < b.length; k++) pb[k] = P(b[k][0], b[k][1], shiftB, scale, ox, oy);
      if (it.approx) {
        // a best guess (the aircraft is not exactly on this route): dotted all the way, never drawn like a verified route
        var dots = [0.1, width * 2.4];
        this._stroke(ctx, pa, it.color, width * 1.15, dots, it.quiet);
        this._stroke(ctx, pb, it.color, width * 1.15, dots, it.quiet);
      } else {
        this._stroke(ctx, pa, it.color, width, null, it.quiet);              // where it came from: solid
        this._stroke(ctx, pb, it.color, width, [width * 3.2, width * 2.6], it.quiet);   // where it is going: dashed
      }
      // airport end points (the selected route gets proper labelled markers from the app)
      if (!it.selected) {
        var po = pa[0], pd = pb[pb.length - 1];
        ctx.beginPath(); ctx.arc(po[0], po[1], 3.2, 0, TAU); ctx.fillStyle = it.color; ctx.fill();
        ctx.lineWidth = 1.2; ctx.strokeStyle = this._chip; ctx.stroke();
        ctx.beginPath(); ctx.arc(pd[0], pd[1], 3.2, 0, TAU); ctx.fillStyle = this._chip; ctx.fill();
        ctx.lineWidth = 1.6; ctx.strokeStyle = it.color; ctx.stroke();
      }
    },

    _drawTrail: function (ctx, it, rec, lat, lon, shiftP, width, scale, ox, oy, now) {
      var P = this._project.bind(this), tr = rec.trail, pts = [], k;
      for (k = 0; k < tr.length; k++) {
        var dl = tr[k].lon - (lon), sh = shiftP + (dl > 180 ? -360 : dl < -180 ? 360 : 0);
        pts.push(P(tr[k].lat, tr[k].lon, sh, scale, ox, oy));
      }
      pts.push(P(lat, lon, shiftP, scale, ox, oy));
      this._stroke(ctx, pts, it.color, width, null);
      // short projected heading line (10 min at the current speed, at most 120 km)
      var ac = rec.ac;
      if (typeof ac.trackDeg === 'number' && typeof ac.gsKt === 'number' && ac.gsKt > 20 && !ac.onGround) {
        if (!it.ahead || now - it.ahead.t > 1000) {
          var dist = Math.min(120000, ac.gsKt * Geo.KT * 600), end = Geo.destination(lat, lon, ac.trackDeg, dist);
          it.ahead = { t: now, pts: Geo.greatCircleArc(lat, lon, end.lat, end.lon, 8), lon0: lon };
        }
        var q = it.ahead.pts, ahead = [P(lat, lon, shiftP, scale, ox, oy)], sh2 = shiftP + (it.ahead.lon0 - q[0][1]);
        for (k = 1; k < q.length; k++) ahead.push(P(q[k][0], q[k][1], sh2, scale, ox, oy));
        this._stroke(ctx, ahead, it.color, width, [width * 3, width * 3]);
      }
    },

    // ----------------------------------------------------------------------------------------- labels
    _drawLabels: function (ctx, now, zoom, w, h, selRec, hoverRec, dim, alertRec) {
      var labelFn = this.options.labelFn;
      if (!labelFn) return;
      var want = [], alphaOf = [];
      if (alertRec) { want.push(alertRec); alphaOf.push(1); }       // first: gets the best spot, and is never culled
      if (selRec) { want.push(selRec); alphaOf.push(1); }
      if (hoverRec && hoverRec !== selRec && hoverRec !== alertRec) { want.push(hoverRec); alphaOf.push(1); }
      // callsign labels fade in over LABEL_BLEND levels of zoom, and each one fades with time as the nearest-40 set changes
      var zoomA = clamp((zoom - (LABEL_ZOOM - LABEL_BLEND * 0.5)) / LABEL_BLEND, 0, 1);
      var dtMs = this._labelTs ? Math.min(100, now - this._labelTs) : 16;
      this._labelTs = now;
      var la = this._labelAlpha, i;
      if (zoomA > 0 || la.size) {
        if (zoomA > 0 && now - this._labelAt > 400) {
          this._labelAt = now;
          var ref = this._observer ? this._map.latLngToContainerPoint([this._observer.lat, this._observer.lon]) : { x: w / 2, y: h / 2 };
          var idx = [], d2 = [];
          for (i = 0; i < this._drawn; i++) {
            var dx = this._hx[i] - ref.x, dy = this._hy[i] - ref.y;
            idx.push(i); d2.push(this._hrec[i].ac.onGround ? Infinity : dx * dx + dy * dy);   // parked aircraft never get labels
          }
          idx.sort(function (a, b) { return d2[a] - d2[b]; });
          var set = new Set();
          for (i = 0; i < idx.length && set.size < MAX_LABELS; i++) set.add(this._hrec[idx[i]].hex);
          this._labelSet = set;
        }
        var step = dtMs / 220;
        // aircraft in the wanted set fade towards 1, the others (and everything when zoomed out) towards 0
        if (zoomA > 0) this._labelSet.forEach(function (hex) { if (!la.has(hex)) la.set(hex, 0); });
        var set2 = this._labelSet, lookup = this.options.lookup;
        la.forEach(function (a, hex) {
          var tgt = zoomA > 0 && set2.has(hex) ? zoomA : 0;
          a = a < tgt ? Math.min(tgt, a + step) : Math.max(tgt, a - step);
          if (a <= 0.01 && tgt === 0) { la.delete(hex); return; }
          la.set(hex, a);
          var r = lookup && lookup(hex);
          if (!r || r === selRec || r === hoverRec || r === alertRec || r.ac.onGround) return;
          want.push(r); alphaOf.push(a);
        });
      }
      if (!want.length) return;
      ctx.font = '600 11px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      ctx.textBaseline = 'middle';
      var placed = [];
      for (var k = 0; k < want.length; k++) {
        var rec = want[k];
        var p = this.screenPoint(rec);
        if (!p) continue;
        var isAlert = rec === alertRec;
        var text = isAlert ? this._alert.text : labelFn(rec);
        if (!text) continue;
        var isSel = rec === selRec;
        var tw = ctx.measureText(text).width + (isAlert ? 22 : 12), th = 18;      // (the alert chip is set in bold)
        var off = Math.max(10, (rec._size || 22) * 0.55) + 4;
        var cands = [[p.x + off, p.y - th / 2], [p.x - off - tw, p.y - th / 2], [p.x - tw / 2, p.y - off - th], [p.x - tw / 2, p.y + off]];
        var pick = null;
        for (var c = 0; c < cands.length && !pick; c++) {
          var bx = cands[c][0], by = cands[c][1], free = bx > 2 && by > 2 && bx + tw < w - 2 && by + th < h - 2;
          for (var q = 0; q < placed.length && free; q++) {
            var pr = placed[q];
            if (bx < pr[0] + pr[2] && bx + tw > pr[0] && by < pr[1] + pr[3] && by + th > pr[1]) free = false;
          }
          if (free) pick = cands[c];
        }
        if (!pick) { if (!isSel && !isAlert) continue; pick = cands[0]; }
        placed.push([pick[0], pick[1], tw, th]);
        ctx.globalAlpha = Math.max(dim, 0.75) * alphaOf[k];
        ctx.fillStyle = isAlert ? '#ff7a2f' : isSel ? '#ffb020' : this._chip;
        roundRect(ctx, pick[0], pick[1], tw, th, 9); ctx.fill();
        ctx.fillStyle = isAlert || isSel ? '#1b1203' : this._chipInk;
        if (isAlert) ctx.font = '800 11px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
        ctx.fillText(text, pick[0] + 6, pick[1] + th / 2 + 0.5);
        if (isAlert) ctx.font = '600 11px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      }
      ctx.globalAlpha = 1;
    }
  });

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  root.TrafficLayer = TrafficLayer;
})(window);
