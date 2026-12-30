/*!
 * PlaneArt — aircraft classification + hand-authored artwork for Overhead Sky.
 *
 *   PlaneArt.kindFor(ac)                  ADS-B aircraft -> one of PlaneArt.KINDS
 *   PlaneArt.label(kind)                  human readable class name
 *   PlaneArt.colorForAltitude(ft, gnd)    colour-blind-friendly altitude ramp
 *   PlaneArt.svg(kind, opts)              top-down map icon (SVG string, nose up)
 *   PlaneArt.sprite(kind, opts, dpr)      same artwork on a cached <canvas> (browser only)
 *   PlaneArt.silhouetteDataUri(kind, o)   4:3 "no photo" card with a side-view silhouette
 *
 * UMD: works as a plain <script> (global `PlaneArt`) and via require() in Node.
 *
 * ---------------------------------------------------------------------------
 * ADS-B emitter category -> kind (used when the type designator is unknown)
 *
 *   A0 / ""  no info            -> unknown
 *   A1       light  (< 15.5k lb) -> light
 *   A2       small  (< 75k lb)   -> regional
 *   A3       large  (< 300k lb)  -> airliner
 *   A4       high-vortex (B757)  -> airliner
 *   A5       heavy  (> 300k lb)  -> heavy
 *   A6       high performance    -> military
 *   A7       rotorcraft          -> helicopter
 *   B1       glider / sailplane  -> glider
 *   B2       lighter-than-air    -> balloon
 *   B3       parachutist         -> unknown
 *   B4       ultralight / hang-glider / paraglider -> light
 *   B6       UAV / drone         -> drone
 *   B7       space vehicle       -> unknown
 *   C1 C2    surface vehicle     -> ground
 *   C3 C4 C5 obstacles           -> ground
 *
 * Precedence in kindFor: (1) type-designator table, (2) category, (3) a few
 * keywords in the long description, (4) 'unknown'.  The `military` flag only
 * re-labels aircraft whose kind is 'light' (military trainers/warbirds) or
 * 'unknown'; transports, tankers and helicopters keep their natural silhouette
 * because a C-17 should still look like a wide-body and an H-60 like a heli.
 * ---------------------------------------------------------------------------
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlaneArt = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var KINDS = ['heavy', 'airliner', 'regional', 'bizjet', 'turboprop', 'light', 'helicopter',
    'glider', 'balloon', 'military', 'drone', 'ground', 'unknown'];

  var LABELS = {
    heavy: 'Wide-body jet', airliner: 'Airliner', regional: 'Regional jet', bizjet: 'Business jet',
    turboprop: 'Turboprop', light: 'Light aircraft', helicopter: 'Helicopter', glider: 'Glider',
    balloon: 'Balloon', military: 'Military aircraft', drone: 'Drone / UAV', ground: 'Ground vehicle',
    unknown: 'Aircraft'
  };

  var SIZE_PX = {
    heavy: 34, airliner: 30, regional: 26, bizjet: 22, turboprop: 24, light: 18, helicopter: 24,
    glider: 22, balloon: 20, military: 28, drone: 16, ground: 14, unknown: 22
  };

  /* ======================================================================
   * 1. Classification
   * ==================================================================== */

  // ICAO type designator -> kind.  Space separated lists keep this readable.
  var TYPE_KINDS = {};
  function add(kind, codes) {
    codes.split(/\s+/).forEach(function (c) { if (c) TYPE_KINDS[c] = kind; });
  }

  // Wide-bodies, 4-engine jets and heavy military transports.
  add('heavy',
    'A388 A380 A124 A225 A3ST A306 A30B A310 A332 A333 A338 A339 A342 A343 A345 A346 A359 A35K ' +
    'B741 B742 B743 B744 B748 B74D B74R B74S BLCF BSCA B762 B763 B764 B772 B773 B77L B77W B778 B779 ' +
    'B788 B789 B78X DC10 MD11 L101 IL96 IL86 IL76 C5M C5 C17 C130 C30J A400 K35R K35E KC10 B703 DC85 ' +
    'E3CF E3TF E6 E8 VC10 TU95 TU16 AN12 AN22 B52');
  // Narrow-bodies and large single-aisle jets.
  add('airliner',
    'A318 A319 A320 A321 A19N A20N A21N A220 BCS1 BCS3 B712 B721 B722 B731 B732 B733 B734 B735 B736 ' +
    'B737 B738 B739 B37M B38M B39M B3XM B752 B753 MD80 MD81 MD82 MD83 MD87 MD88 MD90 DC91 DC92 DC93 ' +
    'DC94 DC95 E190 E195 E290 E295 E19L SU95 C919 T134 T154 YK42 B461 B462 B463 T204');
  // Regional jets (50-100 seats).
  add('regional',
    'CRJ1 CRJ2 CRJ7 CRJ9 CRJX E135 E145 E14L E170 E175 E75L E75S E75 F100 F70 F28 RJ70 RJ85 RJ1H ' +
    'AJ27 DC9 J328');
  // Business jets.
  add('bizjet',
    'GLEX GL5T GL6T GL7T GLF2 GLF3 GLF4 GLF5 GLF6 G150 G200 G280 C25A C25B C25C C25M C500 C501 C510 ' +
    'C525 C550 C560 C56X C650 C680 C68A C700 C750 LJ23 LJ24 LJ25 LJ28 LJ31 LJ35 LJ40 LJ45 LJ55 LJ60 ' +
    'LJ70 LJ75 FA10 FA20 FA50 FA6X FA7X FA8X F900 F2TH E50P E55P E545 E550 H25A H25B H25C HDJT ' +
    'PRM1 BE40 ASTR WW24 CL30 CL35 CL60 GALX EA50 SF50 PC24 MU30 S601');
  // Turboprops.
  add('turboprop',
    'AT43 AT44 AT45 AT46 AT72 AT73 AT75 AT76 DH8A DH8B DH8C DH8D DHC6 DHC7 SF34 JS31 JS32 JS41 E120 ' +
    'B190 BE20 BE30 BE9L BE99 BE10 B350 PC12 PC6T C208 C212 CN35 C295 F27 F50 AN26 AN28 D228 D328 ' +
    'L410 SW4 SW3 MU2 TBM7 TBM8 TBM9 P180 PAY1 PAY2 PAY3 PAY4 C441 C425 AC90 AC95 BE9T BE90 SH36 SH33 ' +
    'DHC3 DHC2 PC7 PC9 PC21 CVLT G159 SB20');
  // Light general aviation (single/twin piston, ultralights, warbirds).
  add('light',
    'C150 C152 C162 C170 C172 C175 C177 C180 C182 C185 C195 C206 C207 C210 C72R C77R C82R P28A P28B ' +
    'P28R P28T PA18 PA22 PA24 PA27 PA28 PA30 PA31 PA32 PA34 PA38 PA44 PA46 SR20 SR22 SR2T BE23 BE24 BE33 ' +
    'BE35 BE36 BE55 BE58 BE76 M20P M20T M20J M20R DA20 DA40 DA42 DA62 AA1 AA5 COL3 COL4 RV6 RV7 RV8 ' +
    'RV9 RV10 RV12 RV14 CH7A CH7B TB10 TB20 G115 GA8 J3 AEST BL8 STIN SIRA S22T T34P P51 P51M ' +
    'EVOT TRIN TOBA AN2 PTS2 ERCO');
  // Helicopters.
  add('helicopter',
    'R22 R44 R66 B06 B06T B407 B412 B427 B429 B430 B47G B47J B105 EC20 EC25 EC30 EC35 EC45 EC55 EC75 ' +
    'AS32 AS50 AS55 AS65 A109 A119 A139 A149 A169 A189 AW09 H500 H369 MD52 MD60 H60 H64 H47 H53 H1 S76 ' +
    'S92 S61 S64 S58 S70 EXPL ALO2 ALO3 GAZL LYNX NH90 EH10 KA32 MI8 MI24 MI26 MI28 H160 H145 H135 ' +
    'H125 H130 B212 B222 UH1 UH60 CH47 CH53 AH64 V22 NH90 AS35 B505 BK17 PUMA');
  // Fast jets, trainers and other military types.
  add('military',
    'F16 F15 F18H F18S F22 F35 F14 F4 F5 F117 A10 B2 T38 T6 T45 T7 EUFI RFAL TORN GRIF M346 HAWK ' +
    'JAGR MIR2 MIR4 SU24 SU25 SU27 SU30 SU34 SU35 MG29 MG31 F111 A7 AV8B HRIR F104 FA18 MG21 L39 ' +
    'L159 YK30 K8 JF17 J10 J20 SU57');
  // Gliders, balloons, drones.
  add('glider', 'GLID ASK2 ASK3 DG1 DG2 PW5 LS4 LS8 LS10 DISC ASW2 SF25 PIK ASH2 HPH2 DUOD LAK1');
  add('balloon', 'BALL HAB RRLP');
  add('drone', 'MQ9 MQ1 RQ4 RQ1 UAV DRON');

  // Category fallback table (see header).
  var CATEGORY_KINDS = {
    A1: 'light', A2: 'regional', A3: 'airliner', A4: 'airliner', A5: 'heavy', A6: 'military',
    A7: 'helicopter', B1: 'glider', B2: 'balloon', B3: 'unknown', B4: 'light', B6: 'drone',
    B7: 'unknown', C1: 'ground', C2: 'ground', C3: 'ground', C4: 'ground', C5: 'ground'
  };

  // Last resort: keywords in the free-text description ("EUROCOPTER EC135").
  var DESC_RULES = [
    [/HELICOPTER|ROTORCRAFT|GYROCOPTER/i, 'helicopter'],
    [/GLIDER|SAILPLANE/i, 'glider'],
    [/BALLOON|AIRSHIP|BLIMP/i, 'balloon'],
    [/\b(UAV|UAS|DRONE|QUADCOPTER)\b/i, 'drone'],
    [/747|777|787|A3[3-8]\d|A380|DC-?10|MD-?11|WIDE/i, 'heavy'],
    [/737|757|A32\d|A31\d|A22\d|MD-?8\d|717/i, 'airliner'],
    [/CRJ|ERJ|EMB-?1[2-4]\d|E1[3-7]\d|REGIONAL/i, 'regional'],
    [/GULFSTREAM|CITATION|LEARJET|FALCON \d|CHALLENGER|GLOBAL|PHENOM|LEGACY|HAWKER/i, 'bizjet'],
    [/ATR|DASH ?8|DHC|CARAVAN|KING AIR|TURBOPROP|PILATUS PC-?12/i, 'turboprop'],
    [/CESSNA|PIPER|CIRRUS|BEECH|MOONEY|DIAMOND|ROBIN|CHEROKEE|SKYHAWK|BONANZA/i, 'light']
  ];

  /**
   * Classify an aircraft into one of KINDS.
   * @param {{type?:string, category?:string, military?:boolean, desc?:string}} ac
   */
  function kindFor(ac) {
    if (!ac || typeof ac !== 'object') return 'unknown';
    var type = typeof ac.type === 'string' ? ac.type.trim().toUpperCase() : '';
    var cat = typeof ac.category === 'string' ? ac.category.trim().toUpperCase() : '';
    var kind = (type && Object.prototype.hasOwnProperty.call(TYPE_KINDS, type)) ? TYPE_KINDS[type] : null;

    if (!kind && CATEGORY_KINDS[cat]) kind = CATEGORY_KINDS[cat];
    if (!kind && typeof ac.desc === 'string' && ac.desc) {
      for (var i = 0; i < DESC_RULES.length; i++) {
        if (DESC_RULES[i][0].test(ac.desc)) { kind = DESC_RULES[i][1]; break; }
      }
    }
    if (!kind) kind = 'unknown';
    // Military flag: only re-label things that have no better silhouette of their own.
    if (ac.military === true && (kind === 'light' || kind === 'unknown')) kind = 'military';
    return kind;
  }

  function label(kind) { return LABELS[kind] || LABELS.unknown; }

  /* ======================================================================
   * 2. Altitude colour ramp
   * ====================================================================== */
  // Viridis-derived (perceptually uniform, safe for the common colour-vision
  // deficiencies): low = bright yellow, high = deep violet.  Ground is a hue
  // that is absent from viridis (vermilion) so it can never be mistaken for any
  // altitude; unknown altitude is a neutral grey.
  var ALT_STOPS = [
    [0, [253, 231, 37]], [3000, [181, 222, 43]], [7000, [110, 206, 88]], [12000, [53, 183, 121]],
    [18000, [31, 158, 137]], [25000, [38, 130, 142]], [32000, [49, 104, 142]],
    [39000, [62, 73, 137]], [45000, [72, 40, 120]]
  ];
  var GROUND_COLOR = '#e4572e';
  var UNKNOWN_ALT_COLOR = '#9aa5b1';

  function hex2(v) { var s = Math.round(v).toString(16); return s.length < 2 ? '0' + s : s; }

  function colorForAltitude(altFt, onGround) {
    if (onGround) return GROUND_COLOR;
    if (typeof altFt !== 'number' || !isFinite(altFt)) return UNKNOWN_ALT_COLOR;
    var a = Math.max(0, Math.min(45000, altFt));
    for (var i = 1; i < ALT_STOPS.length; i++) {
      if (a <= ALT_STOPS[i][0]) {
        var lo = ALT_STOPS[i - 1], hi = ALT_STOPS[i];
        var t = (a - lo[0]) / (hi[0] - lo[0]);
        return '#' + hex2(lo[1][0] + (hi[1][0] - lo[1][0]) * t) +
          hex2(lo[1][1] + (hi[1][1] - lo[1][1]) * t) + hex2(lo[1][2] + (hi[1][2] - lo[1][2]) * t);
      }
    }
    var last = ALT_STOPS[ALT_STOPS.length - 1][1];
    return '#' + hex2(last[0]) + hex2(last[1]) + hex2(last[2]);
  }

  /* ======================================================================
   * 3. Top-down artwork (100 x 100 design grid, nose up, centred on 50,50)
   *
   * Every shape is a list of "prims": {k, d, w?}
   *   b  body      fill + outline            (the silhouette itself)
   *   d  detail    dark translucent fill     (cockpit glass, nozzles, wheels)
   *   l  line      thin translucent stroke   (panel lines, rotor blades)
   *   g  ghost     faint fill + thin stroke  (rotor/prop discs)
   *   a  arm       stroked line, width w     (drone arms, props, skids) with outline
   * The same list feeds both the SVG string and the canvas Path2D renderer so
   * the two can never drift apart.
   * ==================================================================== */
  function n(v) { return String(Math.round(v * 100) / 100); }
  function mx(x) { return 100 - x; }

  /** Build a left/right symmetric outline from its right half.
   *  start = [x,y] nose point on the axis; segs = ['L',x,y] | ['Q',cx,cy,x,y] | ['C',c1x,c1y,c2x,c2y,x,y]. */
  function sym(start, segs) {
    var ends = [start], d = 'M' + n(start[0]) + ' ' + n(start[1]);
    segs.forEach(function (s) {
      d += s[0] + s.slice(1).map(n).join(' ');
      ends.push([s[s.length - 2], s[s.length - 1]]);
    });
    for (var i = segs.length - 1; i >= 0; i--) {
      var s = segs[i], to = ends[i];
      if (s[0] === 'L') d += 'L' + n(mx(to[0])) + ' ' + n(to[1]);
      else if (s[0] === 'Q') d += 'Q' + n(mx(s[1])) + ' ' + n(s[2]) + ' ' + n(mx(to[0])) + ' ' + n(to[1]);
      else d += 'C' + n(mx(s[3])) + ' ' + n(s[4]) + ' ' + n(mx(s[1])) + ' ' + n(s[2]) + ' ' + n(mx(to[0])) + ' ' + n(to[1]);
    }
    return d + 'Z';
  }
  function poly(pts) {
    return 'M' + pts.map(function (p) { return n(p[0]) + ' ' + n(p[1]); }).join('L') + 'Z';
  }
  function mirrorPoly(pts) { return poly(pts.map(function (p) { return [mx(p[0]), p[1]]; })); }
  function rrect(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    return 'M' + n(x + r) + ' ' + n(y) + 'H' + n(x + w - r) + 'A' + n(r) + ' ' + n(r) + ' 0 0 1 ' + n(x + w) + ' ' + n(y + r) +
      'V' + n(y + h - r) + 'A' + n(r) + ' ' + n(r) + ' 0 0 1 ' + n(x + w - r) + ' ' + n(y + h) + 'H' + n(x + r) +
      'A' + n(r) + ' ' + n(r) + ' 0 0 1 ' + n(x) + ' ' + n(y + h - r) + 'V' + n(y + r) +
      'A' + n(r) + ' ' + n(r) + ' 0 0 1 ' + n(x + r) + ' ' + n(y) + 'Z';
  }
  function circle(cx, cy, r) {
    return 'M' + n(cx - r) + ' ' + n(cy) + 'A' + n(r) + ' ' + n(r) + ' 0 1 0 ' + n(cx + r) + ' ' + n(cy) +
      'A' + n(r) + ' ' + n(r) + ' 0 1 0 ' + n(cx - r) + ' ' + n(cy) + 'Z';
  }
  function line(x1, y1, x2, y2) { return 'M' + n(x1) + ' ' + n(y1) + 'L' + n(x2) + ' ' + n(y2); }
  /** Engine pod pair: capsule centred at (cx,cy) and its mirror image. */
  function pods(cx, cy, w, h) {
    return [{ k: 'b', d: rrect(cx - w / 2, cy - h / 2, w, h, w / 2.2) },
      { k: 'b', d: rrect(mx(cx) - w / 2, cy - h / 2, w, h, w / 2.2) }];
  }
  function glass(d) { return { k: 'd', d: d }; }

  var TOP = {};

  // --- 4-engine wide-body: long slim fuselage, strongly swept wings, 4 pods.
  TOP.heavy = [].concat([
    { k: 'b', d: sym([50, 2.5], [
      ['C', 53.5, 2.5, 56, 8, 56, 17], ['L', 56, 36], ['L', 97.5, 64], ['L', 97.5, 69.5],
      ['L', 57, 57.5], ['L', 56, 77], ['L', 76.5, 89.5], ['L', 76.5, 94], ['L', 54.5, 90.5], ['L', 50.5, 97]]) }
  ], pods(66.5, 45, 6.6, 13.5), pods(82.5, 54, 6, 12.5), [
    glass('M46.2 10.2Q50 7 53.8 10.2L52.6 13.6H47.4Z'),
    { k: 'l', d: line(50, 18, 50, 80) }
  ]);

  // --- Twin-engine single-aisle airliner.
  TOP.airliner = [].concat([
    { k: 'b', d: sym([50, 3.5], [
      ['C', 53, 3.5, 55.2, 8.5, 55.2, 16], ['L', 55.2, 38], ['L', 93, 61], ['L', 93, 66],
      ['L', 56, 55], ['L', 55.4, 79], ['L', 71.5, 88], ['L', 71.5, 92], ['L', 54, 89.5], ['L', 50.5, 96.5]]) }
  ], pods(68, 47.5, 6.4, 12.5), [
    glass('M46.6 10Q50 7.2 53.4 10L52.4 13.2H47.6Z'),
    { k: 'l', d: line(50, 18, 50, 80) }
  ]);

  // --- Regional jet: shorter, thinner, small wing pods, T-tail stabilisers.
  TOP.regional = [].concat([
    { k: 'b', d: sym([50, 7], [
      ['C', 52.6, 7, 54.2, 11, 54.2, 18], ['L', 54.2, 42], ['L', 87, 60], ['L', 87, 64.5],
      ['L', 55, 56.5], ['L', 54.4, 81], ['L', 66.5, 88], ['L', 66.5, 91.5], ['L', 53, 90], ['L', 50.5, 95.5]]) }
  ], pods(64.5, 49.5, 5.4, 11), [
    glass('M47.2 13Q50 10.6 52.8 13L52 15.8H48Z'),
    { k: 'l', d: line(50, 20, 50, 82) }
  ]);

  // --- Business jet: pointed nose, compact wing, aft fuselage engines.
  TOP.bizjet = [].concat([
    { k: 'b', d: sym([50, 9], [
      ['C', 51.8, 9, 53.6, 15, 53.6, 24], ['L', 53.6, 43], ['L', 82, 61], ['L', 82, 65.5],
      ['L', 54, 58], ['L', 53.4, 80], ['L', 64, 86], ['L', 64, 89.5], ['L', 52, 88], ['L', 50.5, 93.5]]) },
    { k: 'b', d: rrect(55.3, 63, 6.4, 19, 3.2) }, { k: 'b', d: rrect(38.3, 63, 6.4, 19, 3.2) }
  ], [
    glass('M47.4 18.5Q50 15.5 52.6 18.5L52 22H48Z')
  ]);

  // --- Turboprop: straight tapered wing, two big nacelles with prop discs.
  TOP.turboprop = [].concat([
    { k: 'b', d: sym([50, 6], [
      ['C', 53.2, 6, 55, 10, 55, 17], ['L', 55, 40], ['L', 94, 41.5], ['Q', 96.8, 42, 96.8, 45],
      ['L', 96.8, 49], ['Q', 96.8, 52, 94, 52], ['L', 55.2, 55], ['L', 54.6, 79], ['L', 69, 80.5],
      ['L', 69, 88], ['L', 54, 89], ['L', 50.5, 96]]) }
  ], pods(72.5, 40.5, 7, 29), [
    { k: 'a', d: line(65, 24, 80, 24), w: 1.8 }, { k: 'a', d: line(20, 24, 35, 24), w: 1.8 },
    glass('M46.8 12Q50 9.6 53.2 12L52.4 15H47.6Z')
  ]);

  // --- Light single-engine high-wing aeroplane (Cessna/Piper type).
  TOP.light = [].concat([
    { k: 'b', d: sym([50, 9.5], [
      ['C', 52.8, 9.5, 54.4, 11, 54.4, 14], ['L', 54, 35], ['L', 91.5, 35], ['Q', 95, 35, 95, 38.5],
      ['L', 95, 46.5], ['Q', 95, 50, 91.5, 50], ['L', 53.4, 50], ['L', 52.4, 77], ['L', 66, 79],
      ['Q', 68, 79.5, 68, 82], ['L', 68, 85.5], ['Q', 68, 87.5, 66, 87.5], ['L', 52, 88.5], ['L', 50.5, 94]]) },
    { k: 'g', d: rrect(36, 4.2, 28, 3.4, 1.7) },
    glass('M46.4 24.5Q50 22 53.6 24.5L52.6 30H47.4Z')
  ]);

  // --- Helicopter: tail boom, cabin, skids, translucent rotor disc and blades.
  TOP.helicopter = [
    { k: 'a', d: line(38.5, 31, 38.5, 64), w: 2.2 }, { k: 'a', d: line(61.5, 31, 61.5, 64), w: 2.2 },
    { k: 'b', d: sym([50, 21], [
      ['C', 57, 21, 61, 30, 61, 42], ['C', 61, 52, 57.5, 59, 53.4, 65], ['L', 52.2, 90], ['L', 50.4, 93]]) },
    { k: 'b', d: rrect(42.5, 83.5, 15, 4.6, 1.8) },
    { k: 'a', d: line(58.5, 82, 58.5, 97), w: 1.8 },
    glass('M44.6 26Q50 22 55.4 26L54.4 34H45.6Z'),
    { k: 'g', d: circle(50, 46, 44) },
    { k: 'a', d: line(15, 28, 85, 64), w: 2.2 }, { k: 'a', d: line(85, 28, 15, 64), w: 2.2 },
    { k: 'b', d: circle(50, 46, 3.8) }
  ];

  // --- Glider: very long, narrow wings, slim fuselage, small tailplane.
  TOP.glider = [].concat([
    { k: 'b', d: sym([50, 11], [
      ['C', 52.4, 11, 53, 15, 53, 20], ['L', 52.8, 39.5], ['C', 70, 38, 84, 38.5, 97.5, 40.5],
      ['Q', 99.6, 41, 99.4, 43.4], ['L', 99.2, 45], ['Q', 99, 46.6, 96.8, 46.6],
      ['C', 84, 47.4, 68, 48.6, 52.6, 50.4], ['L', 51.8, 82], ['L', 61.5, 85.2], ['L', 61.5, 89],
      ['L', 51.4, 89], ['L', 50.6, 95.5]]) }
  ], [
    glass('M47.4 22.5Q50 19 52.6 22.5L52.2 33H47.8Z'), { k: 'l', d: line(50, 38, 50, 86) }
  ]);

  // --- Hot-air balloon (side view: envelope, gore lines, ropes, basket).
  TOP.balloon = [
    { k: 'a', d: line(40, 69, 43.5, 80), w: 1.1 }, { k: 'a', d: line(60, 69, 56.5, 80), w: 1.1 },
    { k: 'b', d: rrect(41.5, 79.5, 17, 12, 2.2) },
    { k: 'b', d: 'M50 4C77 4 91 24 86 45C82.5 59 68 68.5 60 72L40 72C32 68.5 17.5 59 14 45C9 24 23 4 50 4Z' },
    { k: 'l', d: 'M50 4C38 26 38 55 45 72' }, { k: 'l', d: 'M50 4C62 26 62 55 55 72' },
    { k: 'l', d: 'M50 4C26 20 19 40 33 70' }, { k: 'l', d: 'M50 4C74 20 81 40 67 70' },
    { k: 'd', d: 'M19.5 47C28 53 40 56 50 56C60 56 72 53 80.5 47L83 40C74 46 62 49 50 49C38 49 26 46 17 40Z' }
  ];

  // --- Military jet: delta wing, canards, twin nozzles.
  TOP.military = [].concat([
    { k: 'b', d: sym([50, 2], [
      ['C', 52.2, 2, 53.4, 10, 54, 20], ['L', 55, 38], ['L', 60, 50], ['L', 90, 82],
      ['L', 90, 87], ['L', 60, 86.5], ['L', 58.5, 92.5], ['L', 57.8, 98], ['L', 50.4, 98]]) },
    { k: 'b', d: poly([[57, 80], [72, 93], [72, 97], [57.5, 93]]) },
    { k: 'b', d: mirrorPoly([[57, 80], [72, 93], [72, 97], [57.5, 93]]) },
    { k: 'b', d: poly([[54.2, 29], [70, 39], [70, 42.5], [54.2, 38]]) },
    { k: 'b', d: mirrorPoly([[54.2, 29], [70, 39], [70, 42.5], [54.2, 38]]) },
    { k: 'd', d: rrect(53, 92.2, 3.6, 5.4, 1.2) }, { k: 'd', d: rrect(43.4, 92.2, 3.6, 5.4, 1.2) },
    glass('M48 18Q50 12.5 52 18L52.6 30H47.4Z'),
    { k: 'l', d: line(50, 32, 50, 92) }
  ]);

  // --- Quadcopter drone: four rotor discs, X arms, central body, nose marker.
  TOP.drone = [
    { k: 'a', d: line(27, 27, 73, 73), w: 4.2 }, { k: 'a', d: line(73, 27, 27, 73), w: 4.2 },
    { k: 'g', d: circle(26, 26, 16) }, { k: 'g', d: circle(74, 26, 16) },
    { k: 'g', d: circle(26, 74, 16) }, { k: 'g', d: circle(74, 74, 16) },
    { k: 'b', d: circle(26, 26, 3.6) }, { k: 'b', d: circle(74, 26, 3.6) },
    { k: 'b', d: circle(26, 74, 3.6) }, { k: 'b', d: circle(74, 74, 3.6) },
    { k: 'b', d: rrect(39, 36, 22, 30, 8) },
    { k: 'd', d: 'M50 38.4L55 46H45Z' }
  ];

  // --- Ground vehicle: car/truck seen from above with windshield and wheels.
  TOP.ground = [
    { k: 'd', d: rrect(30.2, 24, 4.4, 14, 1.6) }, { k: 'd', d: rrect(65.4, 24, 4.4, 14, 1.6) },
    { k: 'd', d: rrect(30.2, 62, 4.4, 14, 1.6) }, { k: 'd', d: rrect(65.4, 62, 4.4, 14, 1.6) },
    { k: 'b', d: rrect(33.5, 12, 33, 76, 11) },
    glass('M38.5 32Q50 28 61.5 32L59.4 42H40.6Z'),
    glass('M40.4 66H59.6L61 73Q50 76 39 73Z'),
    { k: 'l', d: rrect(39.5, 44, 21, 20, 3) }
  ];

  // --- Unknown: neutral heading arrow (deliberately not a plane).
  TOP.unknown = [
    { k: 'b', d: sym([50, 6], [['L', 82, 91], ['Q', 82.8, 94, 80, 93], ['L', 50, 77.5]]) },
    { k: 'l', d: line(50, 20, 50, 48) }, { k: 'd', d: circle(50, 60, 4.2) }
  ];

  /* ---- rendering geometry -------------------------------------------------
   * The outline is painted *outside* the shape (stroke first, fill on top) so
   * thin details such as glider wings are not eroded.  To keep the outline
   * inside the icon box at every size, the artwork is scaled down a little.
   * Returns { k: artwork scale, u: local units per screen px, o: outline px }.
   */
  function geometry(size) {
    var o = size <= 20 ? 1.1 : size <= 32 ? 1.3 : size <= 48 ? 1.6 : size <= 96 ? 2 : 2.6; // outline px
    var oBox = o * 100 / size;                         // outline thickness in 100-grid units
    var k = Math.max(0.5, Math.min(1, (50 - oBox) / 49.5));
    return { k: k, u: 100 / size / k, o: o };
  }

  function primsToSvg(prims, fill, stroke, g) {
    var out = '', u = g.u, ow = n(2 * g.o * u);
    prims.forEach(function (p) {
      switch (p.k) {
        case 'b':
          out += '<path d="' + p.d + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + ow +
            '" stroke-linejoin="round" paint-order="stroke"/>';
          break;
        case 'd':
          out += '<path d="' + p.d + '" fill="' + stroke + '" opacity=".62"/>';
          break;
        case 'l':
          out += '<path d="' + p.d + '" fill="none" stroke="' + stroke + '" stroke-opacity=".42" stroke-width="' +
            n(0.6 * u) + '" stroke-linecap="round" stroke-linejoin="round"/>';
          break;
        case 'g':
          out += '<path d="' + p.d + '" fill="' + fill + '" fill-opacity=".2" stroke="' + stroke +
            '" stroke-opacity=".6" stroke-width="' + n(0.7 * u) + '" stroke-linejoin="round"/>';
          break;
        case 'a':
          out += '<path d="' + p.d + '" fill="none" stroke="' + stroke + '" stroke-width="' + n(p.w + g.o * 2 * u) +
            '" stroke-linecap="round"/><path d="' + p.d + '" fill="none" stroke="' + fill + '" stroke-width="' +
            n(p.w) + '" stroke-linecap="round"/>';
          break;
      }
    });
    return out;
  }

  var HEX_COLOR = /^(#[0-9a-f]{3,8}|[a-z]+|(rgb|hsl)a?\([0-9.,%\s/-]+\))$/i;
  function safeColor(c, fallback) { return typeof c === 'string' && HEX_COLOR.test(c.trim()) ? c.trim() : fallback; }

  /** Top-down icon, nose up at rotation 0 (north). */
  function svg(kind, opts) {
    opts = opts || {};
    if (!TOP[kind]) kind = 'unknown';
    var size = Math.max(8, Number(opts.size) || 32);
    var fill = safeColor(opts.fill, '#ffffff'), stroke = safeColor(opts.stroke, '#000000');
    var rot = Number(opts.rotation) || 0;
    var g = geometry(size);
    var body = primsToSvg(TOP[kind], fill, stroke, g);
    var t = 'translate(50 50) scale(' + Math.round(g.k * 1000) / 1000 + ') translate(-50 -50)';
    var inner = '<g transform="' + t + '">' + body + '</g>';
    if (rot) inner = '<g transform="rotate(' + n(rot) + ' 50 50)">' + inner + '</g>';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + n(size) + '" height="' + n(size) +
      '" viewBox="0 0 100 100" role="img" aria-label="' + LABELS[kind] + '">' + inner + '</svg>';
  }

  /* ---- canvas sprites ----------------------------------------------------- */
  var spriteCache = new Map();
  var path2dCache = {};

  function paths(kind) {
    return path2dCache[kind] || (path2dCache[kind] = TOP[kind].map(function (p) {
      return { k: p.k, w: p.w, p: new Path2D(p.d) };
    }));
  }

  function rgba(c, a) {
    // Parse #rgb/#rrggbb for translucent canvas strokes; fall back to the colour itself.
    var m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
    if (!m) return c;
    var h = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
    return 'rgba(' + parseInt(h.slice(0, 2), 16) + ',' + parseInt(h.slice(2, 4), 16) + ',' + parseInt(h.slice(4), 16) + ',' + a + ')';
  }

  function drawPrims(ctx, kind, fill, stroke, g) {
    var u = g.u;
    ctx.lineJoin = 'round';
    paths(kind).forEach(function (q) {
      switch (q.k) {
        case 'b':
          ctx.lineWidth = 2 * g.o * u; ctx.strokeStyle = stroke; ctx.fillStyle = fill;
          ctx.stroke(q.p); ctx.fill(q.p);
          break;
        case 'd':
          ctx.fillStyle = rgba(stroke, 0.62); ctx.fill(q.p);
          break;
        case 'l':
          ctx.lineCap = 'round'; ctx.lineWidth = 0.6 * u; ctx.strokeStyle = rgba(stroke, 0.42); ctx.stroke(q.p);
          break;
        case 'g':
          ctx.fillStyle = rgba(fill, 0.2); ctx.fill(q.p);
          ctx.lineWidth = 0.7 * u; ctx.strokeStyle = rgba(stroke, 0.6); ctx.stroke(q.p);
          break;
        case 'a':
          ctx.lineCap = 'round';
          ctx.lineWidth = q.w + g.o * 2 * u; ctx.strokeStyle = stroke; ctx.stroke(q.p);
          ctx.lineWidth = q.w; ctx.strokeStyle = fill; ctx.stroke(q.p);
          break;
      }
    });
  }

  /**
   * Cached canvas sprite, nose up.  Square canvas of size*dpr px with the
   * aircraft centred, so the caller can rotate around the canvas centre.
   */
  function sprite(kind, opts, dpr) {
    opts = opts || {};
    if (!TOP[kind]) kind = 'unknown';
    if (typeof document === 'undefined') throw new Error('PlaneArt.sprite needs a DOM');
    var size = Math.max(8, Number(opts.size) || 28);
    dpr = dpr || (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    var fill = safeColor(opts.fill, '#ffffff'), stroke = safeColor(opts.stroke, '#000000');
    var hl = !!opts.highlight;
    var key = [kind, size, fill, stroke, hl ? 1 : 0, dpr].join('|');
    var hit = spriteCache.get(key);
    if (hit) return hit;

    var px = Math.ceil(size * dpr);
    var cv = document.createElement('canvas');
    cv.width = cv.height = px;
    var ctx = cv.getContext('2d');
    var s = px / 100;
    ctx.scale(s, s);
    var shrink = hl ? 0.78 : 1;                       // leave room for the halo ring
    var g = geometry(size * shrink);
    if (hl) {
      ctx.beginPath(); ctx.arc(50, 50, 48, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,214,10,.30)'; ctx.fill();
      ctx.lineWidth = 2.4 * 100 / size; ctx.strokeStyle = 'rgba(255,196,0,.95)'; ctx.stroke();
    }
    ctx.translate(50, 50); ctx.scale(g.k * shrink, g.k * shrink); ctx.translate(-50, -50);
    // geometry(size*shrink) already compensates u for the outer scale, but we also scale the
    // canvas by `shrink`, so re-express u in local units:
    g = { k: g.k, o: g.o, u: 100 / size / (g.k * shrink) };
    drawPrims(ctx, kind, fill, stroke, g);
    if (spriteCache.size > 600) spriteCache.clear();
    spriteCache.set(key, cv);
    return cv;
  }

  /* ======================================================================
   * 4. Side-view silhouettes for the "no photo" card (480 x 360)
   *
   * Drawn in a local frame: origin = mid-fuselage, +x = nose (right),
   * +y = down, then placed with translate/scale.  Shapes are painted in a
   * slightly raised 3/4 view: the near wing hangs below the fuselage, the far
   * wing peeks over the top.  Colours come from the palette `c`:
   *   b body gradient · m mid tone (far parts) · d shade · g glass · o outline
   * ==================================================================== */
  function P(d, fill, extra) {
    return '<path d="' + d + '" fill="' + fill + '"' + (extra ? ' ' + extra : '') + '/>';
  }

  var SIDE = {};

  function engineSide(c, cx, cy, rx, ry) {
    // Capsule nacelle with a bright intake ring on the nose (right) end.
    return P('M' + (cx - rx) + ' ' + cy + 'Q' + (cx - rx) + ' ' + (cy - ry) + ' ' + (cx - rx + ry) + ' ' + (cy - ry) +
      'H' + (cx + rx - 4) + 'Q' + (cx + rx) + ' ' + (cy - ry) + ' ' + (cx + rx) + ' ' + cy + 'Q' + (cx + rx) + ' ' + (cy + ry) +
      ' ' + (cx + rx - 4) + ' ' + (cy + ry) + 'H' + (cx - rx + ry) + 'Q' + (cx - rx) + ' ' + (cy + ry) + ' ' + (cx - rx) + ' ' + cy + 'Z',
    c.nacelle, 'stroke="' + c.o + '" stroke-width="1.2"') +
      '<ellipse cx="' + (cx + rx - 3) + '" cy="' + cy + '" rx="4.2" ry="' + (ry - 1.2) + '" fill="' + c.d + '" stroke="' + c.o + '" stroke-width="1"/>';
  }
  function windowsRow(c, x1, x2, y) {
    return '<line x1="' + x1 + '" y1="' + y + '" x2="' + x2 + '" y2="' + y + '" stroke="' + c.g + '" stroke-width="3.6" stroke-linecap="round" stroke-dasharray="0.1 7.4"/>';
  }
  function jetSide(c, o) {
    // Shared builder for the three airliner-type profiles.
    var L = o.len / 2, s = '';
    s += P('M' + (-L * 0.1) + ' -16L' + (-L * 0.62) + ' ' + (-o.fin) + 'L' + (-L * 0.62 - 18) + ' ' + (-o.fin) + 'L' + (-L * 0.9) + ' -10Z', c.b, 'stroke="' + c.o + '" stroke-width="1.2" stroke-linejoin="round"');
    // far wing (above fuselage line) and far stabiliser
    s += P('M' + (L * 0.12) + ' -14L' + (-L * 0.16) + ' -16L' + (-L * 0.5) + ' ' + (-o.far) + 'L' + (-L * 0.4) + ' ' + (-o.far - 3) + 'Z', c.m, 'stroke="' + c.o + '" stroke-width="1.2" stroke-linejoin="round"');
    s += P('M' + (-L * 0.8) + ' -10L' + (-L * 0.97) + ' -22L' + (-L * 1.04) + ' -20L' + (-L * 0.92) + ' -6Z', c.m, 'stroke="' + c.o + '" stroke-width="1" stroke-linejoin="round"');
    // fuselage
    s += P(o.hull, 'url(#hull)', 'stroke="' + c.o + '" stroke-width="1.6" stroke-linejoin="round"');
    // near stabiliser
    s += P('M' + (-L * 0.74) + ' -2L' + (-L * 0.98) + ' 14L' + (-L * 0.88) + ' 15L' + (-L * 0.64) + ' 2Z', c.b, 'stroke="' + c.o + '" stroke-width="1.2" stroke-linejoin="round"');
    // near wing
    s += P('M' + (L * 0.14) + ' 6L' + (-L * 0.2) + ' 8L' + (-L * 0.58) + ' ' + o.wingTip + 'L' + (-L * 0.45) + ' ' + (o.wingTip - 3) + 'Z', c.b, 'stroke="' + c.o + '" stroke-width="1.4" stroke-linejoin="round"');
    s += o.engines;
    s += windowsRow(c, -L * 0.55, L * 0.62, -7);
    s += P('M' + (L * 0.82) + ' -14L' + (L * 0.93) + ' -11L' + (L * 0.89) + ' -5L' + (L * 0.78) + ' -7Z', c.g);
    return s;
  }

  SIDE.heavy = function (c) {
    var L = 170;
    return jetSide(c, {
      len: 2 * L, fin: 92, far: 54, wingTip: 56,
      hull: 'M172 5C171 -8 156 -20 132 -23L108 -26C94 -36 62 -37 38 -29L-104 -21C-142 -20 -162 -24 -180 -38L-178 -20C-168 8 -140 19 -96 21L120 22C152 22 170 17 172 5Z',
      engines: engineSide(c, 8, 33, 23, 9) + engineSide(c, -44, 45, 22, 8.5)
    });
  };
  SIDE.airliner = function (c) {
    var L = 150;
    return jetSide(c, {
      len: 2 * L, fin: 78, far: 52, wingTip: 50,
      hull: 'M152 4C151 -9 138 -20 116 -23L84 -25L-96 -21C-128 -20 -142 -24 -158 -34L-156 -20C-146 3 -118 16 -86 19L112 20C138 20 151 15 152 4Z',
      engines: engineSide(c, 4, 30, 22, 9)
    });
  };
  SIDE.regional = function (c) {
    // T-tail jet: fin carries the tailplane on top.
    var L = 128, s = '';
    s += P('M-6 -14L-68 -48L-86 -48L-60 -12Z', c.m, 'stroke="' + c.o + '" stroke-width="1.1"');
    s += P('M-78 -66L-132 -76L-140 -72L-96 -60Z', c.m, 'stroke="' + c.o + '" stroke-width="1.1" stroke-linejoin="round"');
    s += P('M-60 -12L-96 -66L-114 -66L-118 -14Z', c.b, 'stroke="' + c.o + '" stroke-width="1.3" stroke-linejoin="round"');
    s += P('M-86 -66L-134 -58L-142 -62L-100 -72Z', c.b, 'stroke="' + c.o + '" stroke-width="1.1" stroke-linejoin="round"');
    s += P('M132 4C131 -8 120 -17 100 -20L74 -22L-90 -19C-112 -18 -124 -20 -134 -26L-132 -14C-122 4 -102 14 -76 16L96 17C120 17 131 12 132 4Z', 'url(#hull)', 'stroke="' + c.o + '" stroke-width="1.6" stroke-linejoin="round"');
    s += P('M-72 -4L-110 12L-100 13L-60 3Z', c.b, 'stroke="' + c.o + '" stroke-width="1.1" stroke-linejoin="round"');
    s += P('M16 5L-12 7L-46 44L-36 42Z', c.b, 'stroke="' + c.o + '" stroke-width="1.4" stroke-linejoin="round"');
    s += engineSide(c, -2, 26, 19, 8);
    s += windowsRow(c, -50, 82, -6);
    s += P('M104 -11L114 -8L110 -3L100 -5Z', c.g);
    return s;
  };
  SIDE.bizjet = function (c) {
    var s = '';
    s += P('M-6 -14L-56 -40L-72 -42L-50 -10Z', c.m, 'stroke="' + c.o + '" stroke-width="1.1" stroke-linejoin="round"');
    s += P('M-72 -56L-116 -62L-124 -58L-84 -50Z', c.m, 'stroke="' + c.o + '" stroke-width="1.1" stroke-linejoin="round"');
    s += P('M-60 -14L-92 -58L-108 -58L-104 -12Z', c.b, 'stroke="' + c.o + '" stroke-width="1.3" stroke-linejoin="round"');
    s += P('M-92 -58L-122 -50L-130 -54L-98 -64Z', c.b, 'stroke="' + c.o + '" stroke-width="1.1" stroke-linejoin="round"');
    s += P('M130 6C124 -4 104 -14 72 -17L-56 -15C-90 -14 -110 -10 -122 -2C-110 8 -90 14 -56 16L72 16C104 16 124 14 130 6Z', 'url(#hull)', 'stroke="' + c.o + '" stroke-width="1.6" stroke-linejoin="round"');
    s += P('M20 4L-14 6L-50 38L-40 36Z', c.b, 'stroke="' + c.o + '" stroke-width="1.4" stroke-linejoin="round"');
    s += engineSide(c, -78, -1, 24, 8.5);
    s += windowsRow(c, -38, 66, -6);
    s += P('M96 -11L108 -7L102 -2L92 -5Z', c.g);
    return s;
  };
  SIDE.turboprop = function (c) {
    var s = '';
    s += P('M-86 -12L-122 -64L-136 -64L-132 -12Z', c.b, 'stroke="' + c.o + '" stroke-width="1.3" stroke-linejoin="round"');
    s += P('M-128 -64L-160 -56L-168 -60L-136 -70Z', c.b, 'stroke="' + c.o + '" stroke-width="1.1" stroke-linejoin="round"');
    s += P('M6 -12L-30 -13L-60 -26L-42 -28Z', c.m, 'stroke="' + c.o + '" stroke-width="1.1" stroke-linejoin="round"');
    s += P('M128 6C126 -6 112 -16 92 -19L66 -21L-86 -16C-112 -15 -128 -16 -140 -22L-138 -8C-128 6 -108 14 -84 16L96 17C118 17 128 14 128 6Z', 'url(#hull)', 'stroke="' + c.o + '" stroke-width="1.6" stroke-linejoin="round"');
    s += P('M16 -12L-22 -13Q-52 20 -50 36L-16 38Q-2 38 4 30Z', c.b, 'stroke="' + c.o + '" stroke-width="1.4" stroke-linejoin="round"');
    s += P('M-84 -2L-118 14L-108 15L-72 3Z', c.b, 'stroke="' + c.o + '" stroke-width="1.1" stroke-linejoin="round"');
    s += engineSide(c, -2, 22, 30, 8.5);
    s += '<ellipse cx="32" cy="22" rx="3" ry="42" fill="' + c.o + '" opacity=".28"/>';
    s += windowsRow(c, -60, 64, -4);
    s += P('M96 -11L108 -8L104 -2L94 -4Z', c.g);
    return s;
  };
  SIDE.light = function (c) {
    var s = '';
    s += P('M-92 -8L-112 -42L-124 -42L-120 -4Z', c.b, 'stroke="' + c.o + '" stroke-width="1.2" stroke-linejoin="round"');
    s += P('M20 -24L-18 -25L-28 -42L-4 -42Z', c.m, 'stroke="' + c.o + '" stroke-width="1.1" stroke-linejoin="round"');
    s += P('M98 8C102 -2 96 -10 84 -12L62 -15C52 -26 26 -28 4 -24L-30 -20L-118 -8L-124 -2L-30 8C0 14 30 16 64 15C84 15 94 14 98 8Z', 'url(#hull)', 'stroke="' + c.o + '" stroke-width="1.5" stroke-linejoin="round"');
    s += P('M-98 -4L-124 8L-112 9L-82 2Z', c.b, 'stroke="' + c.o + '" stroke-width="1.1" stroke-linejoin="round"');
    s += P('M24 -22L-14 -23L-44 32L-4 34Z', c.b, 'stroke="' + c.o + '" stroke-width="1.4" stroke-linejoin="round"');
    s += '<path d="M52 12L58 36M-6 12L-14 36" stroke="' + c.o + '" stroke-width="3" stroke-linecap="round"/>';
    s += '<circle cx="58" cy="40" r="7" fill="' + c.o + '"/><circle cx="-14" cy="40" r="7" fill="' + c.o + '"/>';
    s += P('M58 -13C50 -19 36 -21 26 -18L26 -5L56 -5Z', c.g);
    s += '<ellipse cx="104" cy="1" rx="3" ry="38" fill="' + c.o + '" opacity=".28"/>';
    return s;
  };
  SIDE.helicopter = function (c) {
    var s = '';
    s += P('M-40 -8L-146 -22L-150 -10L-40 16Z', c.b, 'stroke="' + c.o + '" stroke-width="1.3" stroke-linejoin="round"');
    s += P('M-130 -18L-152 -54L-138 -54L-114 -14Z', c.b, 'stroke="' + c.o + '" stroke-width="1.2" stroke-linejoin="round"');
    s += '<ellipse cx="-148" cy="-40" rx="4.5" ry="20" fill="' + c.o + '" opacity=".3"/>';
    s += P('M-4 -30h8v10h-8Z', c.d, 'stroke="' + c.o + '" stroke-width="1"');
    s += P('M70 14C72 -4 54 -24 22 -27L-6 -28C-36 -28 -50 -8 -52 8C-52 17 -44 20 -36 20L60 20C66 20 70 18 70 14Z', 'url(#hull)', 'stroke="' + c.o + '" stroke-width="1.6" stroke-linejoin="round"');
    s += P('M64 11C64 -3 52 -17 30 -21L22 -21L22 12Z', c.g);
    s += '<path d="M-26 20L-30 38M44 20L48 38" stroke="' + c.o + '" stroke-width="3.4" stroke-linecap="round"/>';
    s += '<path d="M-58 38L62 38Q76 38 80 28" fill="none" stroke="' + c.o + '" stroke-width="5" stroke-linecap="round"/>';
    s += '<ellipse cx="0" cy="-36" rx="142" ry="7" fill="' + c.o + '" opacity=".22"/>';
    s += '<path d="M-142 -35L0 -39L142 -35L0 -33Z" fill="' + c.o + '" opacity=".75"/>';
    return s;
  };
  SIDE.glider = function (c) {
    var s = '';
    s += P('M24 -4L0 -5L-92 -50L-84 -52Z', c.m, 'stroke="' + c.o + '" stroke-width="1" stroke-linejoin="round"');
    s += P('M-126 -6L-146 -52L-156 -52L-152 -4Z', c.b, 'stroke="' + c.o + '" stroke-width="1.2" stroke-linejoin="round"');
    s += P('M-150 -50L-182 -42L-186 -46L-160 -56Z', c.b, 'stroke="' + c.o + '" stroke-width="1" stroke-linejoin="round"');
    s += P('M128 8C122 -4 104 -12 80 -13L56 -13C36 -26 8 -26 -6 -14L-80 -8L-156 -6L-156 -1L-60 8L16 13L100 14C116 14 126 12 128 8Z', 'url(#hull)', 'stroke="' + c.o + '" stroke-width="1.5" stroke-linejoin="round"');
    s += P('M28 6L-6 8L-86 56L-76 56Z', c.b, 'stroke="' + c.o + '" stroke-width="1.3" stroke-linejoin="round"');
    s += P('M74 -12C58 -30 28 -28 12 -14Z', c.g);
    s += '<circle cx="46" cy="16" r="5" fill="' + c.o + '"/>';
    return s;
  };
  SIDE.balloon = function (c, id) {
    var env = 'M0 -118C66 -118 96 -64 84 -16C76 14 44 32 30 36L-30 36C-44 32 -76 14 -84 -16C-96 -64 -66 -118 0 -118Z';
    return '<clipPath id="env' + id + '"><path d="' + env + '"/></clipPath>' +
      P(env, 'url(#hull)', 'stroke="' + c.o + '" stroke-width="1.6"') +
      '<g clip-path="url(#env' + id + ')">' +
      '<path d="M-100 -62H100V-38H-100Z" fill="' + c.stripe + '" opacity=".85"/>' +
      '<path d="M-100 -4H100V16H-100Z" fill="' + c.stripe + '" opacity=".85"/></g>' +
      '<g fill="none" stroke="' + c.o + '" stroke-width="1.1" opacity=".5">' +
      '<path d="M0 -118C-34 -70 -34 -10 -18 36"/><path d="M0 -118C34 -70 34 -10 18 36"/>' +
      '<path d="M0 -118C-68 -86 -76 -20 -32 34"/><path d="M0 -118C68 -86 76 -20 32 34"/></g>' +
      P(env, 'none', 'stroke="' + c.o + '" stroke-width="1.6"') +
      '<path d="M-22 36L-14 70M22 36L14 70M-30 36L-16 70M30 36L16 70" stroke="' + c.o + '" stroke-width="1.6"/>' +
      P('M-18 68H18L16 94Q0 98 -16 94Z', c.d, 'stroke="' + c.o + '" stroke-width="1.6" stroke-linejoin="round"') +
      '<path d="M0 40C-6 50 -3 56 0 60C3 56 6 50 0 40Z" fill="#ffb347"/>';
  };
  SIDE.military = function (c) {
    var s = '';
    s += P('M18 -6L-54 -6L-82 -34L-70 -36Z', c.m, 'stroke="' + c.o + '" stroke-width="1" stroke-linejoin="round"');
    s += P('M-62 -12L-104 -64L-124 -64L-120 -12Z', c.b, 'stroke="' + c.o + '" stroke-width="1.3" stroke-linejoin="round"');
    s += P('M-104 4L-142 -8L-132 -14L-98 -4Z', c.m, 'stroke="' + c.o + '" stroke-width="1" stroke-linejoin="round"');
    s += P('M156 6L124 -3C112 -8 100 -12 88 -14C70 -24 44 -20 30 -14L-60 -10L-122 -12L-130 -6L-124 6L-96 12L-40 16L36 22L74 20C100 18 126 14 156 6Z', 'url(#hull)', 'stroke="' + c.o + '" stroke-width="1.6" stroke-linejoin="round"');
    s += P('M-132 -6L-146 -4L-146 6L-128 6Z', c.d, 'stroke="' + c.o + '" stroke-width="1"');
    s += P('M40 8L-52 10L-92 44L-74 42Z', c.b, 'stroke="' + c.o + '" stroke-width="1.4" stroke-linejoin="round"');
    s += P('M84 -14C68 -34 40 -30 24 -12Z', c.g);
    s += P('M-100 6L-132 24L-118 24L-84 10Z', c.b, 'stroke="' + c.o + '" stroke-width="1" stroke-linejoin="round"');
    s += P('M52 6L74 6L82 20L48 20Z', c.d, 'stroke="' + c.o + '" stroke-width="1"');
    return s;
  };
  SIDE.drone = function (c) {
    var s = '';
    // far rotors (higher, smaller), body, near rotors
    s += '<path d="M-24 -6L-60 -34M24 -6L60 -34" stroke="' + c.o + '" stroke-width="5" stroke-linecap="round"/>';
    s += '<ellipse cx="-60" cy="-40" rx="40" ry="6" fill="' + c.m + '" opacity=".85" stroke="' + c.o + '" stroke-width="1"/>';
    s += '<ellipse cx="60" cy="-40" rx="40" ry="6" fill="' + c.m + '" opacity=".85" stroke="' + c.o + '" stroke-width="1"/>';
    s += '<path d="M-24 22L-52 54M24 22L52 54M-64 54H-40M40 54H64" stroke="' + c.o + '" stroke-width="3.4" stroke-linecap="round"/>';
    s += P('M-36 -14H36Q48 -14 48 -2V12Q48 24 36 24H-36Q-48 24 -48 12V-2Q-48 -14 -36 -14Z', 'url(#hull)', 'stroke="' + c.o + '" stroke-width="1.6"');
    s += '<circle cx="44" cy="18" r="10" fill="' + c.g + '" stroke="' + c.o + '" stroke-width="1.4"/><circle cx="46" cy="16" r="3" fill="#fff" opacity=".7"/>';
    s += '<path d="M-24 -4L-84 2M24 -4L84 2" stroke="' + c.o + '" stroke-width="5.4" stroke-linecap="round"/>';
    s += '<ellipse cx="-86" cy="-6" rx="46" ry="7.5" fill="' + c.b + '" opacity=".92" stroke="' + c.o + '" stroke-width="1.2"/>';
    s += '<ellipse cx="86" cy="-6" rx="46" ry="7.5" fill="' + c.b + '" opacity=".92" stroke="' + c.o + '" stroke-width="1.2"/>';
    s += '<circle cx="-86" cy="-4" r="4" fill="' + c.o + '"/><circle cx="86" cy="-4" r="4" fill="' + c.o + '"/>';
    return s;
  };
  SIDE.ground = function (c) {
    var s = '';
    s += P('M-124 22V-2C-124 -8 -118 -10 -110 -11L-84 -14L-52 -42C-48 -46 -44 -46 -38 -46H54C60 -46 64 -44 68 -40L96 -12L120 -8C128 -6 130 -2 130 4V22Z', 'url(#hull)', 'stroke="' + c.o + '" stroke-width="1.6" stroke-linejoin="round"');
    s += P('M-46 -38L-78 -14H-6V-38Z', c.g, 'stroke="' + c.o + '" stroke-width="1"');
    s += P('M2 -38V-14H84L58 -38Z', c.g, 'stroke="' + c.o + '" stroke-width="1"');
    s += '<rect x="-24" y="-54" width="48" height="8" rx="3" fill="#ffb02e" stroke="' + c.o + '" stroke-width="1.2"/>';
    s += '<circle cx="-72" cy="24" r="19" fill="' + c.o + '"/><circle cx="-72" cy="24" r="8" fill="' + c.m + '"/>';
    s += '<circle cx="78" cy="24" r="19" fill="' + c.o + '"/><circle cx="78" cy="24" r="8" fill="' + c.m + '"/>';
    return s;
  };
  SIDE.unknown = function (c) {
    // generic jet + question badge
    return SIDE.airliner(c) +
      '<g transform="translate(118 58)"><circle r="22" fill="' + c.o + '" opacity=".85"/><text y="9" text-anchor="middle" font-size="28" font-weight="700" fill="#fff" font-family="sans-serif">?</text></g>';
  };

  // Local-frame placement (translate x,y, scale) of each profile on the 480x360 card.
  var SIDE_PLACE = {
    heavy: [248, 188, 0.98], airliner: [244, 188, 1.05], regional: [246, 192, 1.18], bizjet: [244, 190, 1.2],
    turboprop: [240, 190, 1.12], light: [244, 190, 1.4], helicopter: [244, 196, 1.12], glider: [246, 186, 1.02],
    balloon: [240, 196, 0.82], military: [238, 188, 1.06], drone: [240, 190, 1.45], ground: [240, 196, 1.28],
    unknown: [236, 186, 1.0]
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function clip(s, max) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max - 1) + '\u2026' : s; }

  var cardCount = 0;

  /** Returns the card as an SVG *string* (exposed for tests and previews). */
  function silhouetteSvg(kind, o) {
    o = o || {};
    if (!SIDE[kind]) kind = 'unknown';
    var dark = !!o.dark;
    var id = 'k' + (cardCount++ % 1e6);
    var code = clip(o.label || '', 8) || LABELS[kind].toUpperCase().slice(0, 8);
    var sub = clip(o.sub || LABELS[kind], 38);
    var c = dark ?
      { b: '#e9eff7', m: '#aab9cb', d: '#7d8da2', g: '#1d2a40', o: '#0a1426', nacelle: '#cfd9e6', stripe: '#ff7a59', hullTop: '#ffffff', hullBot: '#8fa1b8' } :
      { b: '#f6f9fc', m: '#c2d0e0', d: '#8b9fb6', g: '#25456b', o: '#0e2239', nacelle: '#dfe8f2', stripe: '#e8553a', hullTop: '#ffffff', hullBot: '#93a8bf' };
    var skyTop = dark ? '#050b1c' : '#1b57a8', skyMid = dark ? '#142a55' : '#4f9be0', skyBot = dark ? '#2b4a7f' : '#cfe8fb';
    var p = SIDE_PLACE[kind];
    var art = kind === 'balloon' ? SIDE.balloon(c, id) : SIDE[kind](c);

    var stars = '';
    if (dark) {
      for (var i = 0; i < 38; i++) {                       // deterministic star field
        var sx = (i * 197 + 41) % 480, sy = (i * 83 + 17) % 250, sr = (i % 5 === 0) ? 1.7 : 1;
        stars += '<circle cx="' + sx + '" cy="' + sy + '" r="' + sr + '" fill="#fff" opacity="' + (0.35 + (i % 4) * 0.15) + '"/>';
      }
    }
    var clouds = dark ? '' :
      '<g fill="#fff" opacity=".55"><ellipse cx="90" cy="268" rx="90" ry="16"/><ellipse cx="150" cy="258" rx="60" ry="16"/>' +
      '<ellipse cx="400" cy="244" rx="80" ry="12"/><ellipse cx="440" cy="236" rx="40" ry="12"/></g>' +
      '<g fill="#fff" opacity=".3"><ellipse cx="300" cy="120" rx="70" ry="9"/><ellipse cx="340" cy="112" rx="34" ry="9"/></g>';
    var glow = '<ellipse cx="240" cy="360" rx="330" ry="120" fill="' + (dark ? '#4f78c4' : '#ffffff') + '" opacity="' + (dark ? '.22' : '.35') + '"/>';
    var shadow = '<ellipse cx="' + p[0] + '" cy="' + (p[1] + 104 * p[2] / 1.2) + '" rx="' + (120 * p[2]) + '" ry="7" fill="#000" opacity=".12"/>';
    var tilt = (kind === 'ground' || kind === 'balloon') ? 0 : -4;      // gentle climb attitude for aircraft

    var svgStr =
      '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360" role="img" aria-label="' +
      esc(code + ' ' + sub + ' - no photo available, type silhouette') + '">' +
      '<defs><linearGradient id="sky' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + skyTop + '"/><stop offset=".55" stop-color="' + skyMid + '"/><stop offset="1" stop-color="' + skyBot + '"/></linearGradient>' +
      '<linearGradient id="hull" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + c.hullTop + '"/><stop offset=".55" stop-color="' + c.b + '"/><stop offset="1" stop-color="' + c.hullBot + '"/></linearGradient>' +
      '<linearGradient id="fade' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".42"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs>' +
      '<rect width="480" height="360" fill="url(#sky' + id + ')"/>' + stars + glow + clouds +
      '<rect width="480" height="120" fill="url(#fade' + id + ')"/>' + shadow +
      '<g transform="translate(' + p[0] + ' ' + p[1] + ') rotate(' + tilt + ') scale(' + p[2] + ')" stroke-linejoin="round">' + art + '</g>' +
      '<text x="24" y="58" font-family="Inter,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif" font-size="44" font-weight="700" letter-spacing="1" fill="#fff">' + esc(code) + '</text>' +
      '<text x="25" y="86" font-family="Inter,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif" font-size="19" fill="#fff" fill-opacity=".92">' + esc(sub) + '</text>' +
      '<rect y="322" width="480" height="38" fill="#000" opacity=".34"/>' +
      '<text x="240" y="346" text-anchor="middle" font-family="Inter,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif" font-size="14.5" letter-spacing=".4" fill="#fff" fill-opacity=".95">No photo available \u2014 type silhouette</text>' +
      '</svg>';
    return svgStr;
  }

  function silhouetteDataUri(kind, o) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(silhouetteSvg(kind, o));
  }

  return {
    KINDS: KINDS,
    SIZE_PX: SIZE_PX,
    TYPE_KINDS: TYPE_KINDS,
    ALT_STOPS: ALT_STOPS,
    GROUND_COLOR: GROUND_COLOR,
    kindFor: kindFor,
    label: label,
    colorForAltitude: colorForAltitude,
    svg: svg,
    sprite: sprite,
    silhouetteDataUri: silhouetteDataUri,
    silhouetteSvg: silhouetteSvg
  };
});
