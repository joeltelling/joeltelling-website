/*!
 * SkyView — the "look up" polar sky chart (SPEC §5).
 *
 * A chart for a person standing outside and looking UP:
 *   - the ZENITH is the centre, the HORIZON is the rim (equidistant projection, r ∝ 90° − elevation)
 *   - NORTH is at the top and, because you are looking at the sky and not at a map, EAST IS ON THE LEFT
 *   - rings at 30° and 60° elevation
 *
 *   const sv = SkyView.create(containerEl, { onSelect(id) {}, size: 260 });
 *   sv.update({ items: [{ id, az, el, label, color, selected, trail, future, kind, ac }] });
 *   sv.setSelected(id | null);
 *   sv.destroy();
 *
 * Item fields (az/el in degrees, az 0 = N, 90 = E, clockwise seen from above):
 *   id        unique key (string-able). DOM nodes are reused per id, so update() is cheap enough to call
 *             every animation frame.
 *   az, el    current position. Items with el < 0 are not drawn; they are counted ("N below horizon").
 *   label     short text drawn beside the glyph (callsign). Falls back to the id.
 *   color     glyph fill (any CSS colour; e.g. from PlaneArt.colorForAltitude). Default: the accent colour.
 *   selected  truthy -> this item becomes the selected one. (To clear the selection call setSelected(null).)
 *   future    [{az,el},...] predicted sky path, drawn dashed from the current position. Also gives the
 *             glyph its heading (direction of travel ON THE SKY CHART, derived from the projected points).
 *   trail     [{az,el},...] optional faint observed path. Used for the heading if there is no `future`.
 *   kind      OPTIONAL PlaneArt kind ('heavy', 'airliner', ...) or `ac` (normalised aircraft, for
 *             PlaneArt.kindFor). Only used when the global `PlaneArt` exists; otherwise (or on any error)
 *             the built-in plane glyph is used.
 *
 * The widget is "controlled": clicking only calls onSelect(id); the host decides what is selected and
 * tells us via setSelected()/`selected`.
 *
 * Theming: CSS custom properties on the container or any ancestor, all optional:
 *   --sky-bg (disc), --sky-fg (text/lines/outlines), --sky-ring (rings/axes), --sky-accent (selection,
 *   north marker). Without them the widget follows prefers-color-scheme.
 *
 * Pure helpers (projection, heading, horizon clipping, label placement) are exported as SkyView._xxx
 * so they can be unit-tested in Node without a DOM.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.SkyView = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';

  // ---------------------------------------------------------------------------------------------------
  // Geometry (all in SVG viewBox units; the SVG scales to its container)
  // ---------------------------------------------------------------------------------------------------
  var GEOM = Object.freeze({ W: 320, H: 348, CX: 160, CY: 164, R: 132 });

  var GLYPH_PX = 18;          // nominal on-chart plane size
  var HIT_R = 15;             // invisible click/tap target radius
  var DOT_R = 5;              // marker used while the heading is unknown
  var SELECTED_SCALE = 1.3;
  var MIN_HEADING_PX = 2;     // projected movement needed before a heading is trusted
  var MAX_LABELS = 40;        // beyond this only selected/hovered/focused items get labels
  var LABEL_FONT = 10.5;

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function norm360(a) { a = a % 360; return a < 0 ? a + 360 : a; }
  /** Signed shortest angular difference b − a in (-180, 180]. */
  function shortestDelta(a, b) {
    var d = norm360(b - a);
    return d > 180 ? d - 360 : d;
  }
  function f1(n) { return (Math.round(n * 10) / 10).toString(); }

  // ---------------------------------------------------------------------------------------------------
  // Pure helpers
  // ---------------------------------------------------------------------------------------------------

  /**
   * az/el -> chart coordinates. Zenith (el 90) = centre, horizon (el 0) = rim radius R.
   * North (az 0) is up and EAST (az 90) is to the LEFT: x = cx − r·sin(az), y = cy − r·cos(az).
   * (A map would use + for x; we mirror it because we look at the sky from below.)
   * Below-horizon elevations project outside the rim (r > R); callers filter those out.
   */
  function project(azDeg, elDeg, g) {
    g = g || GEOM;
    var r = g.R * (90 - clamp(elDeg, -90, 90)) / 90;
    var a = azDeg * Math.PI / 180;
    return { x: g.CX - r * Math.sin(a), y: g.CY - r * Math.cos(a), r: r };
  }

  /**
   * Rotation (degrees clockwise from "up", i.e. an SVG rotate() angle for a nose-up glyph) pointing
   * from chart point p0 to p1, or null when they are closer than minDist (direction not trustworthy).
   */
  function headingFromPoints(p0, p1, minDist) {
    var dx = p1.x - p0.x, dy = p1.y - p0.y;
    if (Math.hypot(dx, dy) < (minDist == null ? MIN_HEADING_PX : minDist)) return null;
    return norm360(Math.atan2(dx, -dy) * 180 / Math.PI);
  }

  /**
   * Splits a sky path into the pieces above the horizon. Where a segment crosses el = 0 a point exactly
   * on the horizon is interpolated, so a path ends at the rim instead of vanishing or leaving the disc.
   * Invalid points break the path. Returns an array of arrays of {az, el}.
   */
  function clipToHorizon(points) {
    var segs = [], cur = null, prev = null;
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (!p || !isFinite(p.az) || !isFinite(p.el)) { cur = null; prev = null; continue; }
      var up = p.el >= 0;
      if (prev && (prev.el >= 0) !== up) {
        var t = prev.el / (prev.el - p.el);
        var c = { az: norm360(prev.az + shortestDelta(prev.az, p.az) * t), el: 0 };
        if (up) { cur = [c]; segs.push(cur); } else { cur.push(c); cur = null; }
      }
      if (up) {
        if (!cur) { cur = []; segs.push(cur); }
        cur.push(p);
      }
      prev = p;
    }
    return segs;
  }

  /** SVG path data for clipped segments (segments with a single point are skipped). */
  function pathData(segs, g) {
    var d = '';
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (s.length < 2) continue;
      for (var j = 0; j < s.length; j++) {
        var q = project(s[j].az, s[j].el, g);
        d += (j === 0 ? 'M' : 'L') + f1(q.x) + ' ' + f1(q.y);
      }
    }
    return d;
  }

  var COMPASS16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  function compass(az) { return COMPASS16[Math.round(norm360(az) / 22.5) % 16]; }

  /** Rough text width in viewBox units (monospace-ish uppercase/digits; no DOM measuring needed). */
  function textWidth(text, fontSize, bold) {
    return text.length * fontSize * (bold ? 0.66 : 0.62) + 1;
  }

  /**
   * Label placement with simple collision avoidance (greedy, deterministic).
   *
   * entries: [{ id, x, y, w, h, r, prefer?, must? }]   (x,y = marker centre, r = marker radius,
   *          w,h = text box, prefer = candidate index used last time, must = never hide)
   * opts:    { bounds: {x0,y0,x1,y1}, gap, obstacles: [{x0,y0,x1,y1}] (static boxes such as the N/E/S/W letters) }
   * Processes entries in the given order (callers put the most important first) and, for each, tries 8
   * candidate positions around the marker. The cost is the overlap area with already placed labels,
   * with every marker and with the outside of `bounds`, plus a small bias for the preferred
   * order (right, left, above, below, diagonals). The previously used candidate gets a bonus
   * ("hysteresis") so labels do not flip between positions from one frame to the next.
   * A non-`must` label that would still cover more than a quarter of itself is hidden.
   *
   * Returns { [id]: { x, y, anchor: 'start'|'middle'|'end', idx, hidden } } where (x, y) is the text
   * anchor point (vertically centred).
   */
  function placeLabels(entries, opts) {
    opts = opts || {};
    var gap = opts.gap == null ? 3 : opts.gap;
    var bounds = opts.bounds || { x0: 0, y0: 0, x1: GEOM.W, y1: GEOM.H };
    var placed = [];            // boxes of labels already placed
    var obstacles = opts.obstacles || [];
    var out = {};

    function overlap(a, b) {
      var w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      var h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      return w > 0 && h > 0 ? w * h : 0;
    }

    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      var d = e.r + gap, dd = e.r * 0.72 + gap * 0.6;
      // [anchor x, centre y, anchor] for each candidate
      var cands = [
        { x: e.x + d, y: e.y, anchor: 'start' },
        { x: e.x - d, y: e.y, anchor: 'end' },
        { x: e.x, y: e.y - d - e.h / 2 + 1, anchor: 'middle' },
        { x: e.x, y: e.y + d + e.h / 2 - 1, anchor: 'middle' },
        { x: e.x + dd, y: e.y - dd - e.h / 2 + 2, anchor: 'start' },
        { x: e.x + dd, y: e.y + dd + e.h / 2 - 2, anchor: 'start' },
        { x: e.x - dd, y: e.y - dd - e.h / 2 + 2, anchor: 'end' },
        { x: e.x - dd, y: e.y + dd + e.h / 2 - 2, anchor: 'end' }
      ];
      var best = null, area = e.w * e.h;
      for (var c = 0; c < cands.length; c++) {
        var k = cands[c];
        var x0 = k.anchor === 'start' ? k.x : k.anchor === 'end' ? k.x - e.w : k.x - e.w / 2;
        var box = { x0: x0, x1: x0 + e.w, y0: k.y - e.h / 2, y1: k.y + e.h / 2 };
        var cost = c * 0.6;
        if (e.prefer === c) cost -= 8;
        // outside the drawing area counts heavily
        cost += 6 * (area - overlap(box, bounds));
        for (var p = 0; p < placed.length; p++) cost += overlap(box, placed[p]) * 2;
        for (var s = 0; s < obstacles.length; s++) cost += overlap(box, obstacles[s]) * 3;
        var overlapped = 0;
        for (var m = 0; m < entries.length; m++) {
          if (m === i) continue;
          var o = entries[m], rr = o.r + 1;
          var ov = overlap(box, { x0: o.x - rr, x1: o.x + rr, y0: o.y - rr, y1: o.y + rr });
          overlapped += ov;
        }
        cost += overlapped * 1.5;
        if (!best || cost < best.cost) best = { cost: cost, idx: c, k: k, box: box };
      }
      // How much of the winning box is still covered (labels + markers)?
      var covered = 0;
      for (var q = 0; q < placed.length; q++) covered += overlap(best.box, placed[q]);
      for (var s2 = 0; s2 < obstacles.length; s2++) covered += overlap(best.box, obstacles[s2]);
      for (var n = 0; n < entries.length; n++) {
        if (n === i) continue;
        var oo = entries[n], r2 = oo.r + 1;
        covered += overlap(best.box, { x0: oo.x - r2, x1: oo.x + r2, y0: oo.y - r2, y1: oo.y + r2 });
      }
      covered += area - overlap(best.box, bounds);
      var hidden = !e.must && covered > area * 0.25;
      if (!hidden) placed.push(best.box);
      out[e.id] = { x: best.k.x, y: best.k.y, anchor: best.k.anchor, idx: best.idx, hidden: hidden };
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------------
  // Styling (injected into each SVG so the widget is self-contained)
  // ---------------------------------------------------------------------------------------------------
  var CSS = [
    '.skyview{--sv-bg:var(--sky-bg,#eef3fa);--sv-fg:var(--sky-fg,#1b2a40);--sv-ring:var(--sky-ring,#8fa3bd);--sv-accent:var(--sky-accent,#c2410c);',
    'display:block;width:100%;height:auto;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;overflow:visible}',
    '@media (prefers-color-scheme:dark){.skyview{--sv-bg:var(--sky-bg,#0c1627);--sv-fg:var(--sky-fg,#dbe6f6);--sv-ring:var(--sky-ring,#44577a);--sv-accent:var(--sky-accent,#ffb347)}}',
    '.skyview text{fill:var(--sv-fg);font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}',
    '.sv-disc{fill:var(--sv-bg)}',
    '.sv-shade-in{stop-color:var(--sv-fg);stop-opacity:.07}.sv-shade-out{stop-color:var(--sv-fg);stop-opacity:0}',
    '.sv-ring{fill:none;stroke:var(--sv-ring);stroke-width:1;stroke-dasharray:1.5 3.5;stroke-linecap:round}',
    '.sv-axis{fill:none;stroke:var(--sv-ring);stroke-width:1;opacity:.55}',
    '.sv-tick{fill:none;stroke:var(--sv-fg);stroke-width:1;opacity:.45}',
    '.sv-horizon{fill:none;stroke:var(--sv-fg);stroke-opacity:.6;stroke-width:1.6}',
    '.sv-zenith{fill:none;stroke:var(--sv-fg);stroke-width:1;opacity:.5}',
    '.sv-card{font-size:14px;font-weight:700;text-anchor:middle;dominant-baseline:central;opacity:.9}',
    '.skyview .sv-card-n{fill:var(--sv-accent);opacity:1}',
    '.sv-ringlabel{font-size:9px;opacity:.7;paint-order:stroke;stroke:var(--sv-bg);stroke-width:3px;stroke-linejoin:round}',
    '.sv-caption{font-size:10.5px;opacity:.75}',
    '.sv-count{font-size:10.5px;text-anchor:end;opacity:.75}',
    '.sv-empty{font-size:12px;text-anchor:middle;dominant-baseline:central;opacity:.8}',
    '.sv-trail{fill:none;stroke:var(--sv-fg);stroke-width:1.2;stroke-linecap:round;stroke-linejoin:round;opacity:.22}',
    '.sv-future{fill:none;stroke:var(--sv-fg);stroke-width:1.4;stroke-dasharray:4 4;stroke-linecap:round;stroke-linejoin:round;opacity:.34}',
    '.sv-future.sv-sel,.sv-trail.sv-sel{stroke:var(--sv-accent);opacity:1}',
    '.sv-future.sv-sel{stroke-width:2;stroke-dasharray:6 5}',
    '.sv-item{cursor:pointer;outline:none}',
    '.sv-hit{fill:transparent}',
    '.sv-focus{fill:none;stroke:var(--sv-accent);stroke-width:2;stroke-dasharray:3 2.5;opacity:0}',
    '.sv-item:focus-visible .sv-focus{opacity:1}',
    '.sv-halo{display:none;fill:none;stroke:var(--sv-accent);stroke-width:2}',
    '.sv-halo-fill{display:none;fill:var(--sv-accent);opacity:.2}',
    '.sv-item.sv-sel .sv-halo,.sv-item.sv-sel .sv-halo-fill{display:block}',
    '.sv-plane,.sv-dot{stroke:var(--sv-fg);stroke-width:1;stroke-linejoin:round}',
    '.sv-label{font-size:' + LABEL_FONT + 'px;font-weight:600;dominant-baseline:central;paint-order:stroke;stroke:var(--sv-bg);stroke-width:3.5px;stroke-linejoin:round}',
    '.skyview .sv-label.sv-sel{font-weight:700;fill:var(--sv-accent)}',
    '.sv-label.sv-hide{display:none}',
    '.sv-pulse{display:none;fill:none;stroke:var(--sv-accent);stroke-width:1.5;opacity:0}',
    '@media (prefers-reduced-motion:no-preference){',
    '.sv-item.sv-sel .sv-pulse{display:block;animation:sv-pulse 2.4s ease-out infinite;transform-box:fill-box;transform-origin:center}',
    '@keyframes sv-pulse{0%{transform:scale(.7);opacity:.7}100%{transform:scale(1.7);opacity:0}}}'
  ].join('');

  // Built-in plane glyph, nose up, ~20 x 20 units centred on (0,0).
  var PLANE_D = 'M0 -10 C1.3 -10 1.9 -8 1.9 -6 L1.9 -2.6 L9.6 2.4 L9.6 4.4 L1.9 2.2 L1.6 6.6 L4.3 8.4 L4.3 9.8 L0 8.7 L-4.3 9.8 L-4.3 8.4 L-1.6 6.6 L-1.9 2.2 L-9.6 4.4 L-9.6 2.4 L-1.9 -2.6 L-1.9 -6 C-1.9 -8 -1.3 -10 0 -10 Z';

  // ---------------------------------------------------------------------------------------------------
  // DOM helpers
  // ---------------------------------------------------------------------------------------------------
  function svgEl(name, attrs, parent) {
    var n = document.createElementNS(NS, name);
    if (attrs) for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  /** setAttribute only when the value changed (state.c caches what is currently in the DOM). */
  function put(node, cache, name, value) {
    if (cache[name] !== value) { cache[name] = value; node.setAttribute(name, value); }
  }

  var instanceCounter = 0;

  // ---------------------------------------------------------------------------------------------------
  // Widget
  // ---------------------------------------------------------------------------------------------------
  function create(container, options) {
    if (typeof document === 'undefined') throw new Error('SkyView.create needs a DOM');
    if (!container) throw new Error('SkyView.create: container element required');
    options = options || {};
    var g = GEOM;
    var uid = 'sv' + (++instanceCounter);
    var onSelect = typeof options.onSelect === 'function' ? options.onSelect : null;

    // ---- static scene --------------------------------------------------------------------------------
    var svg = svgEl('svg', {
      'class': 'skyview', viewBox: '0 0 ' + g.W + ' ' + g.H, role: 'group',
      'aria-label': 'Sky chart looking up, north at top, east on the left'
    });
    var size = options.size > 0 ? options.size : 260;
    svg.style.maxWidth = size + 'px';
    svgEl('style', null, svg).textContent = CSS;

    var defs = svgEl('defs', null, svg);
    var grad = svgEl('radialGradient', { id: uid + '-g', cx: '50%', cy: '50%', r: '50%' }, defs);
    svgEl('stop', { offset: '0', 'class': 'sv-shade-in' }, grad);
    svgEl('stop', { offset: '1', 'class': 'sv-shade-out' }, grad);

    svgEl('circle', { 'class': 'sv-disc', cx: g.CX, cy: g.CY, r: g.R }, svg);
    svgEl('circle', { cx: g.CX, cy: g.CY, r: g.R, fill: 'url(#' + uid + '-g)' }, svg);
    [60, 30].forEach(function (el) {
      var r = g.R * (90 - el) / 90;
      svgEl('circle', { 'class': 'sv-ring', cx: g.CX, cy: g.CY, r: r }, svg);
    });
    svgEl('path', {
      'class': 'sv-axis',
      d: 'M' + g.CX + ' ' + (g.CY - g.R) + 'V' + (g.CY + g.R) + 'M' + (g.CX - g.R) + ' ' + g.CY + 'H' + (g.CX + g.R)
    }, svg);
    // rim ticks every 10 degrees of azimuth, longer every 30
    var ticks = '';
    for (var a = 0; a < 360; a += 10) {
      if (a % 90 === 0) continue;
      var len = a % 30 === 0 ? 8 : 4;
      var rim = project(a, 0);
      var rad = a * Math.PI / 180;
      var inner = { x: g.CX - (g.R - len) * Math.sin(rad), y: g.CY - (g.R - len) * Math.cos(rad) };
      ticks += 'M' + f1(rim.x) + ' ' + f1(rim.y) + 'L' + f1(inner.x) + ' ' + f1(inner.y);
    }
    svgEl('path', { 'class': 'sv-tick', d: ticks }, svg);
    svgEl('circle', { 'class': 'sv-horizon', cx: g.CX, cy: g.CY, r: g.R }, svg);
    svgEl('path', {
      'class': 'sv-zenith',
      d: 'M' + (g.CX - 4) + ' ' + g.CY + 'H' + (g.CX + 4) + 'M' + g.CX + ' ' + (g.CY - 4) + 'V' + (g.CY + 4)
    }, svg);
    [[60, '60°'], [30, '30°']].forEach(function (rl) {
      var r = g.R * (90 - rl[0]) / 90;
      svgEl('text', { 'class': 'sv-ringlabel', x: g.CX + 3, y: g.CY - r - 3, 'aria-hidden': 'true' }, svg).textContent = rl[1];
    });
    // Cardinals. East is on the LEFT (looking up).
    var off = g.R + 13;
    [['N', g.CX, g.CY - off, 'sv-card sv-card-n'], ['E', g.CX - off, g.CY, 'sv-card'],
     ['S', g.CX, g.CY + off, 'sv-card'], ['W', g.CX + off, g.CY, 'sv-card']].forEach(function (c) {
      svgEl('text', { 'class': c[3], x: c[1], y: c[2], 'aria-hidden': 'true' }, svg).textContent = c[0];
    });

    // Static things labels must not cover: the cardinal letters and the caption row.
    var obstacles = [
      { x0: g.CX - 8, x1: g.CX + 8, y0: g.CY - off - 10, y1: g.CY - off + 10 },
      { x0: g.CX - 8, x1: g.CX + 8, y0: g.CY + off - 10, y1: g.CY + off + 10 },
      { x0: g.CX - off - 8, x1: g.CX - off + 8, y0: g.CY - 10, y1: g.CY + 10 },
      { x0: g.CX + off - 8, x1: g.CX + off + 8, y0: g.CY - 10, y1: g.CY + 10 },
      { x0: 0, x1: g.W, y0: g.H - 22, y1: g.H }
    ];

    var layerPaths = svgEl('g', { 'class': 'sv-paths', 'pointer-events': 'none' }, svg);
    var layerItems = svgEl('g', { 'class': 'sv-items' }, svg);
    var layerLabels = svgEl('g', { 'class': 'sv-labels', 'pointer-events': 'none', 'aria-hidden': 'true' }, svg);

    svgEl('text', { 'class': 'sv-caption', x: 8, y: g.H - 8, 'aria-hidden': 'true' }, svg).textContent = 'Looking up · N at top';
    var countEl = svgEl('text', { 'class': 'sv-count', x: g.W - 8, y: g.H - 8, 'aria-hidden': 'true' }, svg);
    var emptyEl = svgEl('text', { 'class': 'sv-empty', x: g.CX, y: g.CY + 34, 'aria-hidden': 'true', display: 'none' }, svg);
    emptyEl.textContent = 'No aircraft above the horizon';

    container.appendChild(svg);

    // ---- state ----------------------------------------------------------------------------------------
    var states = new Map();     // id -> per-item DOM state, reused between updates
    var vis = [];               // visible entries of the last update(), in input order
    var below = 0;
    var selectedId = null;
    var hoverId = null, focusId = null;
    var chrome = {};            // attribute cache for the static text/summary elements
    var destroyed = false;

    function createState(id) {
      var st = { id: id, c: {}, art: null, artKey: '', ref: null, heading: null };
      st.g = svgEl('g', { 'class': 'sv-item', role: 'button', tabindex: '-1', 'data-sv-id': id });
      st.halo = svgEl('circle', { 'class': 'sv-halo-fill', r: 19 }, st.g);
      st.pulse = svgEl('circle', { 'class': 'sv-pulse', r: 13 }, st.g);
      st.ring = svgEl('circle', { 'class': 'sv-halo', r: 14 }, st.g);
      st.focus = svgEl('circle', { 'class': 'sv-focus', r: HIT_R }, st.g);
      st.hit = svgEl('circle', { 'class': 'sv-hit', r: HIT_R }, st.g);
      st.glyph = svgEl('g', null, st.g);               // translated by the item group, rotated+scaled here
      st.plane = svgEl('path', { 'class': 'sv-plane', d: PLANE_D }, st.glyph);
      st.dot = svgEl('circle', { 'class': 'sv-dot', r: DOT_R }, st.glyph);
      st.label = svgEl('text', { 'class': 'sv-label' }, layerLabels);
      st.trailEl = null;
      st.futureEl = null;
      st.labelText = null;
      return st;
    }

    function destroyState(st) {
      st.g.remove(); st.label.remove();
      if (st.trailEl) st.trailEl.remove();
      if (st.futureEl) st.futureEl.remove();
    }

    /** Optional PlaneArt glyph (needs item.kind or item.ac). Returns false if the built-in glyph is used. */
    function applyArt(st, item, fill) {
      var PA = root.PlaneArt;
      var kind = item.kind;
      try {
        if (PA && typeof PA.svg === 'function') {
          if (!kind && item.ac && typeof PA.kindFor === 'function') kind = PA.kindFor(item.ac);
          if (kind) {
            var key = kind + '|' + fill;
            if (st.artKey !== key) {
              if (st.art) st.art.remove();
              var px = Math.round(((PA.SIZE_PX && PA.SIZE_PX[kind]) || 26) * 0.7);
              var holder = svgEl('g', { style: 'color:var(--sv-fg)', 'aria-hidden': 'true' });
              holder.innerHTML = PA.svg(kind, { size: px, fill: fill, stroke: 'currentColor', rotation: 0 });
              var inner = holder.firstElementChild;
              if (!inner) throw new Error('empty PlaneArt svg');
              inner.setAttribute('x', -px / 2); inner.setAttribute('y', -px / 2);
              inner.setAttribute('width', px); inner.setAttribute('height', px);
              st.glyph.appendChild(holder);
              st.art = holder; st.artKey = key;
            }
            return true;
          }
        }
      } catch (err) {
        if (st.art) { st.art.remove(); st.art = null; }
        st.artKey = '';
      }
      if (st.art) { st.art.remove(); st.art = null; st.artKey = ''; }
      return false;
    }

    function ensurePath(st, which) {
      var prop = which + 'El';
      if (!st[prop]) st[prop] = svgEl('path', { 'class': 'sv-' + which }, layerPaths);
      return st[prop];
    }

    // ---- update / render ----------------------------------------------------------------------------
    function update(data) {
      if (destroyed) return;
      var items = data && Array.isArray(data.items) ? data.items : [];
      vis = []; below = 0;
      var seen = new Set();
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it || it.id == null) continue;
        var id = String(it.id);
        if (seen.has(id)) continue;                    // duplicate ids: first wins
        var az = Number(it.az), el = Number(it.el);
        if (!isFinite(az) || !isFinite(el)) continue;
        seen.add(id);
        if (it.selected) selectedId = id;
        if (el < 0) { below++; continue; }
        vis.push({ id: id, item: it, az: norm360(az), el: Math.min(el, 90) });
      }
      // drop nodes of items that vanished (or sank below the horizon)
      var keep = new Set(vis.map(function (v) { return v.id; }));
      states.forEach(function (st, id) {
        if (!keep.has(id)) { destroyState(st); states.delete(id); }
      });
      for (var j = 0; j < vis.length; j++) {
        var v = vis[j];
        var st = states.get(v.id);
        if (!st) {
          st = createState(v.id);
          states.set(v.id, st);
          // keep the selected glyph on top of newly added ones
          var sel = selectedId != null ? states.get(selectedId) : null;
          layerItems.insertBefore(st.g, sel && sel.g.parentNode === layerItems ? sel.g : null);
        }
        v.st = st;
      }
      raiseSelected();
      render();
    }

    /** Keeps the selected glyph last (= topmost). Moving a focused node blurs it, so refocus. */
    function raiseSelected() {
      var sel = selectedId != null ? states.get(selectedId) : null;
      if (sel && layerItems.lastChild !== sel.g) {
        var had = document.activeElement === sel.g;
        layerItems.appendChild(sel.g);
        if (had) sel.g.focus({ preventScroll: true });
      }
    }

    function render() {
      var n = vis.length;
      var entries = [];
      var order = [];

      // 1) project, derive heading, write the cheap per-item attributes
      for (var i = 0; i < n; i++) {
        var v = vis[i], st = v.st, it = v.item;
        var isSel = v.id === selectedId;
        var pos = project(v.az, v.el);
        v.x = pos.x; v.y = pos.y; v.sel = isSel;

        // heading on the chart: future path > trail > observed motion between updates
        var head = null;
        if (Array.isArray(it.future)) {
          for (var f = 0; f < it.future.length && head == null; f++) {
            var fp = it.future[f];
            if (fp && fp.el >= 0 && isFinite(fp.az)) head = headingFromPoints(pos, project(fp.az, fp.el));
          }
        }
        if (head == null && Array.isArray(it.trail)) {
          for (var t = it.trail.length - 1; t >= 0 && head == null; t--) {
            var tp = it.trail[t];
            if (tp && tp.el >= 0 && isFinite(tp.az)) head = headingFromPoints(project(tp.az, tp.el), pos);
          }
        }
        if (head == null) {
          if (!st.ref) st.ref = { x: pos.x, y: pos.y };
          var mh = headingFromPoints(st.ref, pos);
          if (mh != null) { st.heading = mh; st.ref = { x: pos.x, y: pos.y }; }
          head = st.heading;                           // may be null -> plain dot
        } else {
          st.heading = head; st.ref = { x: pos.x, y: pos.y };
        }
        v.head = head;

        var c = st.c;
        var fill = it.color || 'var(--sv-accent)';
        var scale = isSel ? SELECTED_SCALE : 1;
        put(st.g, c, 'transform', 'translate(' + f1(pos.x) + ' ' + f1(pos.y) + ')');
        var usesArt = applyArt(st, it, it.color || '#ffb347');
        var glyphScale = (GLYPH_PX / 20) * scale;
        if (head == null) {
          put(st.glyph, c, 'transform', 'scale(' + (scale) + ')');
          put(st.dot, c, 'display', 'inline');
          put(st.plane, c, 'display', 'none');
          if (st.art) put(st.art, c, 'display', 'none');
          put(st.dot, c, 'fill', fill);
        } else {
          put(st.glyph, c, 'transform', 'rotate(' + Math.round(head) + ') scale(' + (usesArt ? scale : glyphScale).toFixed(3) + ')');
          put(st.dot, c, 'display', 'none');
          if (usesArt) {
            put(st.plane, c, 'display', 'none');
            put(st.art, c, 'display', 'inline');
          } else {
            put(st.plane, c, 'display', 'inline');
            put(st.plane, c, 'fill', fill);
          }
        }
        var cls = 'sv-item' + (isSel ? ' sv-sel' : '');
        put(st.g, c, 'class', cls);
        put(st.g, c, 'aria-pressed', isSel ? 'true' : 'false');

        var name = it.label ? String(it.label) : v.id;
        var degs = Math.round(v.el);
        var aria = name + ', ' + compass(v.az) + ', ' + (degs >= 90 ? 'directly overhead' : degs + ' degrees above the horizon');
        put(st.g, c, 'aria-label', aria);

        // sky path + trail
        var wantFuture = Array.isArray(it.future) && it.future.length > 0;
        if (wantFuture || st.futureEl) {
          var fd = '';
          if (wantFuture) fd = pathData(clipToHorizon([{ az: v.az, el: v.el }].concat(it.future)));
          var fe = ensurePath(st, 'future');
          put(fe, c, 'd', fd);
          put(fe, c, 'class', 'sv-future' + (isSel ? ' sv-sel' : ''));
        }
        var wantTrail = Array.isArray(it.trail) && it.trail.length > 0;
        if (wantTrail || st.trailEl) {
          var td = '';
          if (wantTrail) td = pathData(clipToHorizon(it.trail.concat([{ az: v.az, el: v.el }])));
          var te = ensurePath(st, 'trail');
          put(te, c, 'd', td);
          put(te, c, 'class', 'sv-trail' + (isSel ? ' sv-sel' : ''));
        }

        // label text + size for the placement pass
        var text = name.length > 12 ? name.slice(0, 11) + '…' : name;
        if (st.labelText !== text) { st.labelText = text; st.label.textContent = text; }
        var must = isSel || v.id === hoverId || v.id === focusId;
        v.must = must;
        v.text = text;
        order.push(v);
      }

      // 2) label placement: important first, everything else in stable input order, capped
      order.sort(function (a, b) { return (b.must ? 1 : 0) - (a.must ? 1 : 0); });
      var labelled = 0;
      for (var k = 0; k < order.length; k++) {
        var o = order[k];
        if (!o.must && labelled >= MAX_LABELS) { o.skipLabel = true; continue; }
        o.skipLabel = false; labelled++;
        entries.push({
          id: o.id, x: o.x, y: o.y, r: (o.sel ? 12 : 9), must: o.must,
          w: textWidth(o.text, LABEL_FONT, o.sel), h: LABEL_FONT + 3,
          prefer: o.st.labelIdx
        });
      }
      // every marker is an obstacle, including unlabelled ones
      var placement = placeLabels(entries, { bounds: { x0: 2, y0: 2, x1: g.W - 2, y1: g.H - 2 }, obstacles: obstacles });
      for (var m = 0; m < order.length; m++) {
        var ov = order[m], s2 = ov.st, c2 = s2.c, pl = placement[ov.id];
        var hide = ov.skipLabel || !pl || pl.hidden;
        put(s2.label, c2, 'class', 'sv-label' + (ov.sel ? ' sv-sel' : '') + (hide ? ' sv-hide' : ''));
        if (pl && !hide) {
          s2.labelIdx = pl.idx;
          put(s2.label, c2, 'x', f1(pl.x));
          put(s2.label, c2, 'y', f1(pl.y));
          put(s2.label, c2, 'text-anchor', pl.anchor);
        }
      }

      // 3) roving tabindex: exactly one stop in the tab order
      var stop = null;
      if (focusId != null && states.has(focusId)) stop = focusId;
      else if (selectedId != null && states.has(selectedId)) stop = selectedId;
      else if (n) stop = vis[0].id;
      for (var q = 0; q < n; q++) put(vis[q].st.g, vis[q].st.c, 'tabindex', vis[q].id === stop ? '0' : '-1');

      // 4) chrome: count text, empty state, summary
      var countText = below > 0 ? below + ' below horizon' : '';
      if (chrome.count !== countText) { chrome.count = countText; countEl.textContent = countText; }
      put(emptyEl, chrome, 'display', n === 0 ? 'inline' : 'none');
      var summary = 'Sky chart looking up, north at top, east on the left. ' +
        (n === 0 ? 'No aircraft above the horizon' : n + (n === 1 ? ' aircraft' : ' aircraft') + ' above the horizon') +
        (below > 0 ? ', ' + below + ' below the horizon' : '') + '.';
      put(svg, chrome, 'aria-label', summary);
    }

    // ---- interaction (delegated) ---------------------------------------------------------------------
    function idFrom(target) {
      var n = target && target.closest ? target.closest('[data-sv-id]') : null;
      return n ? n.getAttribute('data-sv-id') : null;
    }
    function select(id) { if (id != null && onSelect) onSelect(id); }

    function onClick(e) { select(idFrom(e.target)); }
    function onKey(e) {
      var id = idFrom(e.target);
      if (id == null) return;
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault(); select(id); return;
      }
      var idx = -1;
      for (var i = 0; i < vis.length; i++) if (vis[i].id === id) { idx = i; break; }
      var next = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = idx + 1;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = idx - 1;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = vis.length - 1;
      if (next == null || !vis.length) return;
      e.preventDefault();
      var target = vis[(next + vis.length) % vis.length];
      target.st.g.setAttribute('tabindex', '0');
      target.st.g.focus();
    }
    function setHover(id) { if (hoverId !== id) { hoverId = id; if (!destroyed) render(); } }
    function setFocus(id) { if (focusId !== id) { focusId = id; if (!destroyed) render(); } }
    function onOver(e) { setHover(idFrom(e.target)); }
    function onLeave() { setHover(null); }
    function onFocusIn(e) { setFocus(idFrom(e.target)); }
    function onFocusOut() { setFocus(null); }

    svg.addEventListener('click', onClick);
    svg.addEventListener('keydown', onKey);
    svg.addEventListener('pointerover', onOver);
    svg.addEventListener('pointerleave', onLeave);
    svg.addEventListener('focusin', onFocusIn);
    svg.addEventListener('focusout', onFocusOut);

    render();   // initial (empty) state

    return {
      update: update,
      setSelected: function (id) {
        if (destroyed) return;
        var next = id == null ? null : String(id);
        if (next === selectedId) return;
        selectedId = next;
        raiseSelected();
        render();
      },
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        svg.removeEventListener('click', onClick);
        svg.removeEventListener('keydown', onKey);
        svg.removeEventListener('pointerover', onOver);
        svg.removeEventListener('pointerleave', onLeave);
        svg.removeEventListener('focusin', onFocusIn);
        svg.removeEventListener('focusout', onFocusOut);
        states.clear(); vis = [];
        svg.remove();
      },
      /** The root <svg>, for hosts that want to size/position it. */
      element: svg
    };
  }

  return {
    create: create,
    GEOM: GEOM,
    _project: project,
    _headingFromPoints: headingFromPoints,
    _clipToHorizon: clipToHorizon,
    _pathData: pathData,
    _placeLabels: placeLabels,
    _compass: compass,
    _textWidth: textWidth
  };
});
