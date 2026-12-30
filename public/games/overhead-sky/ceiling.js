/*!
 * Ceiling — the "look up" sky dome as a full-viewport canvas: for a projector aimed at the CEILING, a TV wall or the
 * dome pane of the strip layout (SPEC §8.3 / §8.5).
 *
 * Why a separate renderer from SkyView (the small SVG chart in the side panel)? A projected sky has to be butter
 * smooth (positions are re-derived every animation frame, not once a second), pure black where there is nothing to
 * show, sized relative to the dome (glyph ~2.2 %, label ~1.6 % of its diameter), and re-orientable per room
 * (rotation / mirror / flip), none of which an SVG widget that re-renders on data change gives you.
 *
 * Geometry (all of it lives in `project`, which is pure and unit-tested):
 *   looking up, zenith at the centre, horizon at the rim, N at the top and EAST ON THE LEFT;
 *   then   image = flipVertical( mirror( rotate(rotationDeg, chart) ) )
 *   rotation is clockwise on the screen, so rotationDeg = D puts compass direction D at the top ("face this wall").
 *
 * Usage
 *   var dome = Ceiling.create(el, { getItems: function (now) { return [...] }, onSelect: function (id) {} });
 *   item = { id, az, el, headAz, headEl, label:{cs, alt, type, dest}, color, kind, selected, next,
 *            trail:[{az,el}], future:[{az,el}] }       (az/el in degrees; head* = where it will be a few seconds from now)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.Ceiling = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var TAU = Math.PI * 2, D2R = Math.PI / 180;
  var MAX_BACKING_PX = 8e6;               // 4K at devicePixelRatio 2 stays smooth
  var GLYPH_FRAC = 0.022, FONT_FRAC = 0.016;
  var PATH_BUDGET = 40;           // planes that get a trail + predicted path when the sky is crowded
  var LETTER_FIT = 1.12;                  // the N/E/S/W letters sit just outside the rim: reserve that margin so they are never clipped

  var DEFAULTS = {
    rotationDeg: 0, mirror: false, flipVertical: false,
    theme: 'auto',                        // 'auto' | 'night' | 'contrast'
    labelDetail: 'callsign',              // 'none' | 'callsign' | 'full'
    minElevationDeg: 3, glyphScale: 1, brightness: 1, scale: 1,
    showTrails: true, showFuture: true, stars: false, calibration: false
  };

  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function norm360(a) { a = a % 360; return a < 0 ? a + 360 : a; }

  /** Fill in defaults and clamp every field (the options come from localStorage and the URL: never trust them). */
  function normalizeOptions(o) {
    o = o || {};
    var out = {};
    for (var k in DEFAULTS) out[k] = o[k] !== undefined ? o[k] : DEFAULTS[k];
    out.rotationDeg = isNum(+out.rotationDeg) ? norm360(Math.round(+out.rotationDeg * 10) / 10) : 0;
    out.mirror = !!out.mirror; out.flipVertical = !!out.flipVertical;
    out.showTrails = !!out.showTrails; out.showFuture = !!out.showFuture; out.stars = !!out.stars; out.calibration = !!out.calibration;
    if (['auto', 'night', 'contrast'].indexOf(out.theme) < 0) out.theme = 'auto';
    if (['none', 'callsign', 'full'].indexOf(out.labelDetail) < 0) out.labelDetail = 'callsign';
    out.minElevationDeg = clamp(isNum(+out.minElevationDeg) ? +out.minElevationDeg : 3, 0, 45);
    out.glyphScale = clamp(isNum(+out.glyphScale) ? +out.glyphScale : 1, 0.5, 3);
    out.brightness = clamp(isNum(+out.brightness) ? +out.brightness : 1, 0.1, 1);
    out.scale = clamp(isNum(+out.scale) ? +out.scale : 1, 0.4, 1);
    return out;
  }

  /**
   * az/el (degrees) -> position on the unit dome: x right, y DOWN, |(x,y)| = (90 - el) / 90 (so the horizon is 1).
   * Base orientation = looking up with N at the top and E on the left; then rotate (clockwise), mirror, flip.
   */
  function project(azDeg, elDeg, o) {
    o = o || DEFAULTS;
    var r = (90 - clamp(elDeg, -90, 90)) / 90;
    var a = azDeg * D2R;
    var x = -r * Math.sin(a), y = -r * Math.cos(a);          // E on the left, N up
    var t = (o.rotationDeg || 0) * D2R, c = Math.cos(t), s = Math.sin(t);
    var rx = x * c - y * s, ry = x * s + y * c;              // clockwise on a y-down screen
    if (o.mirror) rx = -rx;
    if (o.flipVertical) ry = -ry;
    return { x: rx, y: ry, r: r };
  }

  /** The rotation that puts compass direction `azDeg` at the top of the image ("the wall the door is on faces North"). */
  function rotationForTop(azDeg) { return norm360(azDeg); }

  /**
   * Where the dome goes in a w x h viewport and where the HUD may go without ever touching the circle.
   *   'columns'  wide screens: dome as tall as the screen, centred; HUD in the left / right side space
   *   'bands'    squarish and portrait screens: dome above/below nothing but HUD bands at the top and bottom
   * returns { mode, cx, cy, r, hud: { a: rect, b: rect } }  (a = left|top, b = right|bottom), all in px.
   */
  function layout(w, h, opts) {
    opts = opts || {};
    var scale = clamp(opts.scale == null ? 1 : opts.scale, 0.4, 1);
    var pad = Math.max(6, Math.min(w, h) * 0.02);
    var out;
    if (opts.embedded) {
      var rr = Math.max(10, (Math.min(w, h) - 2 * pad) / 2 / LETTER_FIT) * scale;
      return { mode: 'embedded', cx: w / 2, cy: h / 2, r: rr, hud: null };
    }
    if (w >= h * 1.35) {
      var r1 = Math.max(10, (h - 2 * pad) / 2 / LETTER_FIT) * scale;
      var cx = w / 2, side = Math.max(0, cx - (h - 2 * pad) / 2 - pad);   // free width left and right of the dome (letters included)
      out = { mode: 'columns', cx: cx, cy: h / 2, r: r1,
              hud: { a: { x: pad, y: pad, w: Math.max(0, side - pad), h: h - 2 * pad }, b: { x: w - side, y: pad, w: Math.max(0, side - pad), h: h - 2 * pad } } };
    } else {
      var band = clamp(h * 0.09, 44, 140);
      var avail = Math.min(w - 2 * pad, h - 2 * band - 2 * pad);
      var r2 = Math.max(10, avail / 2 / LETTER_FIT) * scale, cy = h / 2;
      out = { mode: 'bands', cx: w / 2, cy: cy, r: r2,
              hud: { a: { x: pad, y: pad, w: w - 2 * pad, h: band - pad }, b: { x: pad, y: h - band, w: w - 2 * pad, h: band - pad } } };
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------------- themes

  /** Red-only ramp for night mode: brighter = higher, but the hue never leaves red (G, B <= 25 % of R). */
  function nightColor(altFt) {
    var f = isNum(altFt) ? clamp(Math.round(altFt / 4000) / 10, 0, 1) : 0.5;       // 11 steps: keeps the sprite cache small
    var r = Math.round(150 + 105 * f);
    return 'rgb(' + r + ',' + Math.round(r * 0.14) + ',' + Math.round(r * 0.1) + ')';
  }
  function themeOf(name) {
    if (name === 'night') return { ring: 'rgba(255,70,55,.42)', faint: 'rgba(255,70,55,.16)', text: '#ff6a58', dim: 'rgba(255,106,88,.6)', accent: '#ff3a2a', glow: 'rgba(255,58,42,.3)', star: 'rgba(255,90,70,.55)', night: true };
    if (name === 'contrast') return { ring: 'rgba(255,255,255,.75)', faint: 'rgba(255,255,255,.28)', text: '#ffffff', dim: 'rgba(255,255,255,.8)', accent: '#ffe600', glow: 'rgba(255,230,0,.3)', star: 'rgba(255,255,255,.7)', night: false };
    return { ring: 'rgba(150,196,255,.5)', faint: 'rgba(150,196,255,.18)', text: '#eaf2ff', dim: 'rgba(200,220,255,.72)', accent: '#ffb020', glow: 'rgba(255,176,32,.28)', star: 'rgba(210,225,255,.6)', night: false };
  }
  function planeColor(item, theme, name) {
    if (name === 'night') return nightColor(item.altFt);
    if (name === 'contrast') return '#ffffff';
    return item.color || '#ffffff';
  }

  function glyphSize(diameter, kind, glyphScale) {
    var rel = (root.PlaneArt && root.PlaneArt.SIZE_PX && root.PlaneArt.SIZE_PX[kind]) || 24;
    return Math.max(12, diameter * GLYPH_FRAC * (glyphScale || 1) * rel / 26);
  }
  function fontSize(diameter) { return Math.max(11, diameter * FONT_FRAC); }

  /** Deterministic star field (no Math.random: the same sky every time, so it never flickers on resize). */
  function makeStars(n) {
    var out = [], seed = 20240229;
    function rnd() { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }
    for (var i = 0; i < n; i++) out.push({ az: rnd() * 360, el: 90 - Math.sqrt(rnd()) * 90, m: 0.25 + rnd() * 0.75 });
    return out;
  }

  function labelText(item, detail) {
    if (detail === 'none') return '';
    var l = item.label || {};
    var cs = l.cs || '';
    if (detail === 'callsign') return cs;
    var parts = [cs, l.alt, l.type].filter(Boolean).join(' · ');
    return l.dest ? parts + ' → ' + l.dest : parts;
  }

  // ---------------------------------------------------------------------------------------------------- widget

  function create(container, config) {
    config = config || {};
    var doc = container.ownerDocument || root.document;
    var win = doc.defaultView || root;
    var canvas = doc.createElement('canvas');
    canvas.className = 'ceiling-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;';
    container.appendChild(canvas);
    // (not alpha:false: an opaque canvas gets LCD text anti-aliasing, whose green/blue colour fringes would break the red-only night palette)
    var ctx = canvas.getContext('2d');
    var opts = normalizeOptions(config.options);
    var getItems = config.getItems || function () { return []; };
    var onSelect = config.onSelect || null;
    var embedded = !!config.embedded;
    var reduceMotion = !!(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var stars = makeStars(260);
    var W = 0, H = 0, dpr = 1, geom = null, raf = 0, running = false, destroyed = false, ro = null;
    var hit = [];                                  // {id, x, y, r} of the last frame
    var lastHeading = {};                          // id -> last good heading (rad)
    var stats = { fps: 0, drawMs: 0, drawn: 0, frames: 0, t: 0, busy: 0 };

    function resize() {
      var w = container.clientWidth, h = container.clientHeight;
      if (!w || !h) return;
      var d = Math.max(1, Math.min(win.devicePixelRatio || 1, Math.sqrt(MAX_BACKING_PX / (w * h))));
      if (w === W && h === H && d === dpr) return;
      W = w; H = h; dpr = d;
      canvas.width = Math.round(w * d); canvas.height = Math.round(h * d);
      geom = layout(W, H, { scale: opts.scale, embedded: embedded });
    }

    function sp(az, el) {                          // screen px of a sky position
      var p = project(az, el, opts);
      return { x: geom.cx + p.x * geom.r, y: geom.cy + p.y * geom.r, r: p.r };
    }

    // ---- drawing -----------------------------------------------------------------------------------
    function drawScene(now) {
      var th = themeOf(opts.theme), D = geom.r * 2, items = getItems(now) || [];
      var fs = fontSize(D);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);       // projector black = no light: everything outside the dome stays #000
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';

      // dome + elevation rings + azimuth spokes
      ctx.lineWidth = Math.max(1.5, D * 0.003); ctx.strokeStyle = th.ring;
      ctx.beginPath(); ctx.arc(geom.cx, geom.cy, geom.r, 0, TAU); ctx.stroke();
      ctx.lineWidth = Math.max(1, D * 0.0015); ctx.strokeStyle = th.faint;
      [30, 60].forEach(function (el) { ctx.beginPath(); ctx.arc(geom.cx, geom.cy, geom.r * (90 - el) / 90, 0, TAU); ctx.stroke(); });
      ctx.beginPath();
      for (var az = 0; az < 360; az += 30) { var a = sp(az, 90), b = sp(az, 0); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
      ctx.stroke();
      ctx.fillStyle = th.dim; ctx.font = '600 ' + (fs * 0.8) + 'px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      [[30, '30°'], [60, '60°']].forEach(function (rl) {      // elevation labels, on the ring in the direction of "up" in the image
        var p = sp(0, rl[0]); ctx.fillText(rl[1], p.x + fs * 0.3, p.y - fs * 0.5);
      });

      if (opts.stars) {
        ctx.fillStyle = th.star;
        for (var si = 0; si < stars.length; si++) {
          var st = stars[si], pp = sp(st.az, st.el), sz = Math.max(1, D * 0.0016 * st.m * 1.6);
          ctx.globalAlpha = 0.3 + 0.5 * st.m; ctx.fillRect(pp.x - sz / 2, pp.y - sz / 2, sz, sz);
        }
        ctx.globalAlpha = 1;
      }

      // cardinal letters just outside the horizon, wherever the current rotation / mirror / flip put them
      var cardFont = Math.max(14, D * 0.04);
      ctx.font = '800 ' + cardFont + 'px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(function (c) {
        var p = project(c[1], 0, opts), k = 1 + cardFont * 0.95 / geom.r;
        ctx.fillStyle = c[0] === 'N' ? th.accent : th.text;
        ctx.fillText(c[0], geom.cx + p.x * geom.r * k, geom.cy + p.y * geom.r * k);
      });

      // visible items, nearest-to-zenith drawn last (on top)
      var vis = [], i;
      for (i = 0; i < items.length; i++) { var it = items[i]; if (isNum(it.az) && isNum(it.el) && (it.el >= opts.minElevationDeg || it.selected)) vis.push(it); }
      vis.sort(function (p, q) { return (p.selected ? 1 : 0) - (q.selected ? 1 : 0) || p.el - q.el; });

      // trails + future paths. A crowded sky is unreadable with a path behind every plane and dashed strokes are the
      // most expensive thing we draw (4x slower than a blank 4K canvas with 200 planes), so beyond PATH_BUDGET planes only the
      // important ones (selected, next to pass) and the PATH_BUDGET planes nearest the zenith keep their paths.
      var firstPath = Math.max(0, vis.length - PATH_BUDGET);
      for (i = 0; i < vis.length; i++) {
        var v = vis[i], col = planeColor(v, th, opts.theme);
        if (i < firstPath && !v.selected && !v.next) continue;
        if (opts.showTrails && v.trail && v.trail.length > 1) strokePath(v.trail, col, D * 0.0022, null, true);
        if (opts.showFuture && v.future && v.future.length) strokePath([{ az: v.az, el: v.el }].concat(v.future), col, D * 0.002, [D * 0.007, D * 0.006], false);
      }

      // glyphs
      hit.length = 0;
      var placed = [], pulse = reduceMotion ? 0 : (now % 2000) / 2000;
      for (i = 0; i < vis.length; i++) {
        var p0 = vis[i], pos = sp(p0.az, p0.el), size = glyphSize(D, p0.kind, opts.glyphScale);
        var heading = lastHeading[p0.id] || 0;
        if (isNum(p0.headAz) && isNum(p0.headEl)) {
          var q = sp(p0.headAz, p0.headEl), dx = q.x - pos.x, dy = q.y - pos.y;
          if (dx * dx + dy * dy > 1e-6) { heading = Math.atan2(dx, -dy); lastHeading[p0.id] = heading; }
        }
        var color = planeColor(p0, th, opts.theme);
        if (p0.next) {                                          // "next to pass overhead": soft pulsing halo
          var halo = size * (1.5 + pulse * 1.6);
          ctx.beginPath(); ctx.arc(pos.x, pos.y, size * 1.25, 0, TAU); ctx.fillStyle = th.glow; ctx.fill();
          ctx.beginPath(); ctx.arc(pos.x, pos.y, halo, 0, TAU);
          ctx.globalAlpha = reduceMotion ? 0.7 : 0.7 * (1 - pulse); ctx.lineWidth = Math.max(2, size * 0.1); ctx.strokeStyle = th.accent; ctx.stroke(); ctx.globalAlpha = 1;
        }
        if (p0.selected) {
          ctx.beginPath(); ctx.arc(pos.x, pos.y, size * 1.2, 0, TAU);
          ctx.lineWidth = Math.max(2, size * 0.1); ctx.strokeStyle = th.accent; ctx.stroke();
        }
        drawGlyph(p0.kind, color, pos.x, pos.y, size, heading);
        hit.push({ id: p0.id, x: pos.x, y: pos.y, r: Math.max(size * 0.8, 22) });
        placed.push({ item: p0, x: pos.x, y: pos.y, size: size });
      }

      // labels: most important first, greedy collision avoidance, never inside another label
      if (opts.labelDetail !== 'none') {
        ctx.font = '650 ' + fs + 'px system-ui, -apple-system, "Segoe UI", sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        var order = placed.slice().sort(function (p, q) {
          return ((q.item.next ? 4 : 0) + (q.item.selected ? 8 : 0)) - ((p.item.next ? 4 : 0) + (p.item.selected ? 8 : 0)) || q.item.el - p.item.el;
        });
        var boxes = [], lh = fs * 1.35, count = 0;
        [0, 90, 180, 270].forEach(function (c) {                 // the N/E/S/W letters are obstacles too
          var p = project(c, 0, opts), k = 1 + cardFont * 0.95 / geom.r, lx = geom.cx + p.x * geom.r * k, ly = geom.cy + p.y * geom.r * k;
          boxes.push([lx - cardFont * 0.7, ly - cardFont * 0.7, cardFont * 1.4, cardFont * 1.4]);
        });
        for (i = 0; i < order.length && count < 70; i++) {
          var pl = order[i], txt = labelText(pl.item, opts.labelDetail);
          if (!txt) continue;
          var tw = ctx.measureText(txt).width + fs * 0.6, off = pl.size * 0.75;
          var cands = [[pl.x + off, pl.y - lh / 2], [pl.x - off - tw, pl.y - lh / 2], [pl.x - tw / 2, pl.y - off - lh], [pl.x - tw / 2, pl.y + off]];
          var pick = null;
          for (var c = 0; c < cands.length && !pick; c++) {
            var bx = cands[c][0], by = cands[c][1], ok = bx > 2 && by > 2 && bx + tw < W - 2 && by + lh < H - 2;
            for (var k = 0; k < boxes.length && ok; k++) {
              var bb = boxes[k];
              if (bx < bb[0] + bb[2] && bx + tw > bb[0] && by < bb[1] + bb[3] && by + lh > bb[1]) ok = false;
            }
            if (ok) pick = cands[c];
          }
          if (!pick) { if (!(pl.item.next || pl.item.selected)) continue; pick = cands[0]; }
          boxes.push([pick[0], pick[1], tw, lh]); count++;
          ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(pick[0], pick[1], tw, lh);                // keeps text readable over rings / trails
          ctx.fillStyle = pl.item.next || pl.item.selected ? th.accent : th.text;
          ctx.fillText(txt, pick[0] + fs * 0.3, pick[1] + lh / 2 + 1);
        }
      }

      if (opts.calibration) drawCalibration(th, D, fs);
      stats.drawn = vis.length;
    }

    function strokePath(pts, color, width, dash, fade) {
      ctx.setLineDash(dash || []);
      ctx.lineWidth = Math.max(1.2, width); ctx.strokeStyle = color;
      var prev = null;
      for (var i = 0; i < pts.length; i++) {
        var p = pts[i];
        if (!isNum(p.az) || !isNum(p.el) || p.el < 0) { prev = null; continue; }     // never draw below the horizon
        var s = sp(p.az, p.el);
        if (prev) {
          ctx.globalAlpha = fade ? 0.15 + 0.55 * (i / pts.length) : 0.65;
          ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(s.x, s.y); ctx.stroke();
        }
        prev = s;
      }
      ctx.globalAlpha = 1; ctx.setLineDash([]);
    }

    function drawGlyph(kind, color, x, y, size, heading) {
      var PA = root.PlaneArt;
      if (PA && PA.sprite) {
        var sprite = PA.sprite(kind || 'unknown', { size: Math.round(size), fill: color, stroke: '#000' }, dpr);
        ctx.setTransform(Math.cos(heading) * dpr, Math.sin(heading) * dpr, -Math.sin(heading) * dpr, Math.cos(heading) * dpr, x * dpr, y * dpr);
        ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return;
      }
      ctx.save(); ctx.translate(x, y); ctx.rotate(heading);                      // fallback: a plain arrow head
      ctx.beginPath(); ctx.moveTo(0, -size / 2); ctx.lineTo(size * 0.35, size / 2); ctx.lineTo(0, size * 0.25); ctx.lineTo(-size * 0.35, size / 2); ctx.closePath();
      ctx.fillStyle = color; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#000'; ctx.stroke(); ctx.restore();
    }

    /** Calibration (key K): huge N/E/S/W + crosshair + degree ticks, so the room can be aligned with the real sky. */
    function drawCalibration(th, D, fs) {
      ctx.save();
      ctx.lineWidth = Math.max(2, D * 0.004); ctx.strokeStyle = th.accent; ctx.globalAlpha = 0.9;
      var l = sp(90, 0), r = sp(270, 0), t = sp(0, 0), b = sp(180, 0);
      ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(r.x, r.y); ctx.moveTo(t.x, t.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.beginPath(); ctx.arc(geom.cx, geom.cy, D * 0.02, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 1;
      for (var az = 0; az < 360; az += 10) {
        var big = az % 30 === 0, p0 = sp(az, 0), p1 = sp(az, big ? 7 : 3.5);
        ctx.lineWidth = big ? Math.max(2, D * 0.003) : Math.max(1, D * 0.0015); ctx.strokeStyle = th.text;
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
      }
      ctx.font = '900 ' + Math.max(28, D * 0.16) + 'px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(function (c) {
        var p = sp(c[1], 50);
        ctx.globalAlpha = 0.85; ctx.fillStyle = c[0] === 'N' ? th.accent : th.text; ctx.fillText(c[0], p.x, p.y);
      });
      ctx.globalAlpha = 1; ctx.font = '700 ' + fs + 'px system-ui, sans-serif'; ctx.fillStyle = th.text;
      [30, 60, 120, 150, 210, 240, 300, 330].forEach(function (az) { var p = sp(az, 14); ctx.fillText(az + '°', p.x, p.y); });
      ctx.restore();
    }

    // ---- frame loop --------------------------------------------------------------------------------
    function frame(ts) {
      if (!running || destroyed) return;
      raf = win.requestAnimationFrame(frame);
      if (doc.hidden) return;
      var t0 = win.performance.now();
      resize();
      if (geom) { try { drawScene(Date.now()); } catch (e) { if (!frame.warned) { frame.warned = true; win.console.error('[Ceiling] draw failed', e); } } }
      var t1 = win.performance.now();
      stats.busy += t1 - t0; stats.frames++;
      if (t1 - stats.t >= 1000) {
        stats.fps = Math.round(stats.frames / ((t1 - stats.t) / 1000) * 10) / 10;
        stats.drawMs = Math.round(stats.busy / stats.frames * 100) / 100;
        stats.frames = 0; stats.busy = 0; stats.t = t1;
      }
    }

    // ---- input -------------------------------------------------------------------------------------
    function onPointerDown(e) {
      if (!onSelect) return;
      var rect = canvas.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
      var best = null, bd = Infinity;
      for (var i = 0; i < hit.length; i++) {
        var dx = hit[i].x - x, dy = hit[i].y - y, d = dx * dx + dy * dy, lim = (e.pointerType === 'touch' ? hit[i].r * 1.3 : hit[i].r);
        if (d <= lim * lim && d < bd) { bd = d; best = hit[i]; }
      }
      onSelect(best ? best.id : null);                  // tapping empty sky deselects
    }
    canvas.addEventListener('pointerdown', onPointerDown);

    function start() {
      if (running || destroyed) return;
      running = true; stats.t = win.performance.now();
      if (win.ResizeObserver && !ro) { ro = new win.ResizeObserver(function () { resize(); }); ro.observe(container); }
      resize();
      raf = win.requestAnimationFrame(frame);
    }
    function stop() { running = false; if (raf) win.cancelAnimationFrame(raf); raf = 0; }

    var api = {
      canvas: canvas,
      start: start, stop: stop, resize: resize,
      setOptions: function (o) {
        opts = normalizeOptions(Object.assign({}, opts, o || {}));
        if (container.clientWidth) { W = 0; resize(); }                // re-layout (scale may have changed)
        return opts;
      },
      getOptions: function () { return Object.assign({}, opts); },
      /** Geometry of the current frame in container px: { cx, cy, r, mode, hud } */
      geometry: function () { resize(); return geom; },
      /** Container px of a sky position under the current options (what a projector user would see). */
      screenPos: function (az, el) { resize(); return geom ? sp(az, el) : null; },
      stats: stats,
      drawNow: function () { resize(); if (geom) drawScene(Date.now()); },
      destroy: function () { destroyed = true; stop(); if (ro) ro.disconnect(); canvas.removeEventListener('pointerdown', onPointerDown); canvas.remove(); }
    };
    return api;
  }

  return {
    DEFAULTS: DEFAULTS, create: create, project: project, layout: layout, normalizeOptions: normalizeOptions,
    rotationForTop: rotationForTop, nightColor: nightColor, themeOf: themeOf, glyphSize: glyphSize, fontSize: fontSize,
    GLYPH_FRAC: GLYPH_FRAC, FONT_FRAC: FONT_FRAC
  };
});
