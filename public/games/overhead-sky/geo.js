/*
 * geo.js — geodesy, look-angle and flyby-prediction maths for Overhead Sky.
 *
 * UMD: works as a plain <script> (global `Geo`) and via require() in Node.
 * Pure functions, no DOM, no I/O, no dependencies.
 *
 * Units unless a name says otherwise: degrees, meters, seconds;
 * aircraft data in feet / knots / ft-per-min exactly as ADS-B reports them.
 *
 * Earth model: a sphere of radius EARTH_R (mean radius). Errors versus the
 * WGS-84 ellipsoid are < 0.5 %, far below the noise of ADS-B positions and of
 * "will I see it?" predictions, and the spherical formulas stay simple/robust.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Geo = factory();
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------------------------------------------------------------- constants
  var EARTH_R = 6371008.8;       // mean Earth radius, m
  var NM = 1852;                 // m per nautical mile
  var FT = 0.3048;               // m per foot
  var KT = 0.514444;             // m/s per knot
  var FPM = FT / 60;             // m/s per ft/min
  var MI = 1609.344;             // m per statute mile
  var D2R = Math.PI / 180;
  var R2D = 180 / Math.PI;

  // ------------------------------------------------------------- small helpers
  function isNum(x) { return typeof x === 'number' && isFinite(x); }

  /** Normalise any angle to [0, 360). Guards the classic "-1e-17 % 360 + 360 === 360" trap. */
  function norm360(deg) {
    var r = ((deg % 360) + 360) % 360;
    return r >= 360 ? 0 : r;
  }

  /** Normalise any angle to [-180, 180). */
  function norm180(deg) {
    return norm360(deg + 180) - 180;
  }

  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }

  // ------------------------------------------------------------- great circles

  /** Great-circle distance in meters (haversine; stable for tiny distances). */
  function haversineM(lat1, lon1, lat2, lon2) {
    var p1 = lat1 * D2R, p2 = lat2 * D2R;
    var dp = p2 - p1, dl = (lon2 - lon1) * D2R;
    var s1 = Math.sin(dp / 2), s2 = Math.sin(dl / 2);
    var a = s1 * s1 + Math.cos(p1) * Math.cos(p2) * s2 * s2;
    a = clamp(a, 0, 1);
    return 2 * EARTH_R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  /** Initial great-circle bearing from point 1 to point 2, degrees in [0, 360). */
  function bearingDeg(lat1, lon1, lat2, lon2) {
    var p1 = lat1 * D2R, p2 = lat2 * D2R, dl = (lon2 - lon1) * D2R;
    var y = Math.sin(dl) * Math.cos(p2);
    var x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return norm360(Math.atan2(y, x) * R2D);
  }

  /** Point reached from (lat,lon) travelling distM along the great circle with initial bearing bearingDeg. */
  function destination(lat, lon, brgDeg, distM) {
    var p1 = lat * D2R, l1 = lon * D2R, th = brgDeg * D2R, d = distM / EARTH_R;
    var sinP2 = Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(th);
    var p2 = Math.asin(clamp(sinP2, -1, 1));
    var l2 = l1 + Math.atan2(Math.sin(th) * Math.sin(d) * Math.cos(p1),
                             Math.cos(d) - Math.sin(p1) * sinP2);
    return { lat: p2 * R2D, lon: norm180(l2 * R2D) };
  }

  // 3-vector helpers (unit sphere) for greatCircleArc.
  function toVec(lat, lon) {
    var p = lat * D2R, l = lon * D2R;
    return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
  }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function vlen(a) { return Math.sqrt(dot(a, a)); }

  /**
   * Points along the great circle from point 1 to point 2: n+1 points as
   * [[lat,lon],...]. The first point is exactly [lat1, lon1]; every following
   * longitude is UNWRAPPED to lie within 180° of the previous one, so a polyline
   * crossing the antimeridian is continuous (e.g. 179 → 181 instead of 179 → -179),
   * which is what Leaflet needs to draw it correctly.
   *
   * Robust for degenerate input: coincident points give n+1 copies, antipodal
   * points (where the great circle is not unique) route over the north pole
   * (or over lon 0 if the start is itself a pole). Never returns NaN.
   */
  function greatCircleArc(lat1, lon1, lat2, lon2, n) {
    n = (n === undefined || n === null) ? 64 : Math.max(1, Math.floor(n));
    if (!isFinite(n)) n = 64;
    var a = toVec(lat1, lon1), b = toVec(lat2, lon2);
    var c = dot(a, b);
    // w = component of b perpendicular to a; |w| = sin(delta), c = cos(delta).
    var w = [b[0] - c * a[0], b[1] - c * a[1], b[2] - c * a[2]];
    var sinD = vlen(w);
    var delta;
    if (sinD < 1e-12) {
      if (c > 0) {
        delta = 0;                       // same point
        w = [0, 0, 0];
      } else {
        delta = Math.PI;                 // antipodal: choose the route through the north pole
        w = [-a[0] * a[2], -a[1] * a[2], 1 - a[2] * a[2]];   // z minus its projection on a
        var wl = vlen(w);
        w = wl > 1e-9 ? [w[0] / wl, w[1] / wl, w[2] / wl] : [1, 0, 0]; // a is a pole: any meridian
      }
    } else {
      delta = Math.atan2(sinD, c);
      w = [w[0] / sinD, w[1] / sinD, w[2] / sinD];
    }
    var out = [[lat1, lon1]];
    var prevLon = lon1;
    for (var i = 1; i <= n; i++) {
      var lat, lon;
      if (i === n || delta === 0) {                      // land exactly on the requested end point
        lat = i === n ? lat2 : lat1; lon = i === n ? lon2 : lon1;   // endpoint (or every point if coincident)
      } else {
        var t = delta * i / n, ct = Math.cos(t), st = Math.sin(t);
        var x = a[0] * ct + w[0] * st, y = a[1] * ct + w[1] * st, z = a[2] * ct + w[2] * st;
        lat = Math.atan2(z, Math.sqrt(x * x + y * y)) * R2D;
        lon = Math.atan2(y, x) * R2D;
      }
      lon = prevLon + norm180(lon - prevLon);   // unwrap relative to the previous point
      out.push([lat, lon]);
      prevLon = lon;
    }
    return out;
  }

  /**
   * Cross-track / along-track distance of point p relative to the great circle a→b.
   *   crossM  signed, + when p is to the RIGHT of the direction of travel a→b, − when left
   *   alongM  signed distance from a to p's projection on the circle, measured toward b
   *           (negative if p lies "behind" a; > totalM if beyond b)
   *   totalM  length of the leg a→b
   * Degenerate leg (a == b): crossM = distance a→p, alongM = 0, totalM = 0.
   */
  function crossTrackM(a, b, p) {
    var totalM = haversineM(a.lat, a.lon, b.lat, b.lon);
    var d13 = haversineM(a.lat, a.lon, p.lat, p.lon) / EARTH_R;   // angular a→p
    if (totalM < 1e-6) return { crossM: d13 * EARTH_R, alongM: 0, totalM: 0 };
    if (d13 === 0) return { crossM: 0, alongM: 0, totalM: totalM };
    var dTheta = (bearingDeg(a.lat, a.lon, p.lat, p.lon) - bearingDeg(a.lat, a.lon, b.lat, b.lon)) * D2R;
    var xt = Math.asin(clamp(Math.sin(d13) * Math.sin(dTheta), -1, 1));
    // Right spherical triangle (right angle at the foot of the perpendicular):
    // tan(along) = tan(hypotenuse) * cos(angle at a)  — atan2 form keeps the sign and avoids tan() blow-ups.
    var at = Math.atan2(Math.sin(d13) * Math.cos(dTheta), Math.cos(d13));
    return { crossM: xt * EARTH_R, alongM: at * EARTH_R, totalM: totalM };
  }

  // -------------------------------------------------------------- dead reckoning

  /**
   * Extrapolate a normalised aircraft to wall-clock time `nowMs`.
   * dt = (nowMs - fetchedAtMs)/1000 + ac.posAgeS, clamped to [0, opts.maxDtS=60].
   * - position: along trackDeg at gsKt (great circle); frozen if gs/track unknown or onGround
   * - altitude: altFt + vsFpm*dt/60 when both known (never below 0, not when onGround)
   * Returns a new {lat, lon, altFt}; the input is never mutated.
   */
  function deadReckon(ac, nowMs, fetchedAtMs, opts) {
    var maxDt = opts && isNum(opts.maxDtS) && opts.maxDtS >= 0 ? opts.maxDtS : 60;
    var dt = (isNum(nowMs) && isNum(fetchedAtMs) ? (nowMs - fetchedAtMs) / 1000 : 0) +
             (isNum(ac.posAgeS) ? ac.posAgeS : 0);
    dt = clamp(dt, 0, maxDt);
    var lat = ac.lat, lon = ac.lon;
    var altFt = isNum(ac.altFt) ? ac.altFt : null;
    if (!ac.onGround && dt > 0) {
      if (isNum(ac.gsKt) && ac.gsKt > 0 && isNum(ac.trackDeg) && isNum(lat) && isNum(lon)) {
        var p = destination(lat, lon, ac.trackDeg, ac.gsKt * KT * dt);
        lat = p.lat; lon = p.lon;
      }
      if (altFt !== null && isNum(ac.vsFpm)) altFt = Math.max(0, altFt + ac.vsFpm * dt / 60);
    }
    return { lat: lat, lon: lon, altFt: altFt };
  }

  // ----------------------------------------------------------------- look angles

  /**
   * Azimuth / elevation / ranges of target as seen from observer.
   * Exact spherical geometry: both points are converted to Earth-centred
   * cartesian (radius = EARTH_R + altitude) and the difference vector is rotated
   * into the observer's East-North-Up frame. Curvature is therefore included:
   * a target beyond the geometric horizon gets a negative elevation.
   *
   * obs {lat, lon, altM=0}; tgt {lat, lon, altM=0}
   * -> { azimuthDeg [0,360) 0=N 90=E, elevationDeg [-90,90], groundDistM (great circle at sea level), slantM (straight line) }
   * Coincident points give azimuth 0 / elevation 0 / slant 0 (never NaN); a target straight
   * above/below gives ±90° and azimuth 0 (undefined).
   */
  function lookAngles(obs, tgt) {
    var lat0 = obs.lat * D2R, lon0 = obs.lon * D2R;
    var lat1 = tgt.lat * D2R, lon1 = tgt.lon * D2R;
    var r0 = EARTH_R + (isNum(obs.altM) ? obs.altM : 0);
    var r1 = EARTH_R + (isNum(tgt.altM) ? tgt.altM : 0);
    var cl0 = Math.cos(lat0), sl0 = Math.sin(lat0), co0 = Math.cos(lon0), so0 = Math.sin(lon0);
    var dx = r1 * Math.cos(lat1) * Math.cos(lon1) - r0 * cl0 * co0;
    var dy = r1 * Math.cos(lat1) * Math.sin(lon1) - r0 * cl0 * so0;
    var dz = r1 * Math.sin(lat1) - r0 * sl0;
    var e = -so0 * dx + co0 * dy;
    var n = -sl0 * co0 * dx - sl0 * so0 * dy + cl0 * dz;
    var u = cl0 * co0 * dx + cl0 * so0 * dy + sl0 * dz;
    var horiz = Math.sqrt(e * e + n * n);
    var slant = Math.sqrt(horiz * horiz + u * u);
    return {
      azimuthDeg: horiz < 1e-6 ? 0 : norm360(Math.atan2(e, n) * R2D),
      elevationDeg: slant < 1e-9 ? 0 : Math.atan2(u, horiz) * R2D,
      groundDistM: haversineM(obs.lat, obs.lon, tgt.lat, tgt.lon),
      slantM: slant
    };
  }

  // ------------------------------------------------------------ closest approach

  /**
   * Predict the flyby of aircraft `ac` past observer `obs`.
   *
   * Model: the observer-centred azimuthal-equidistant tangent plane (x = east,
   * y = north, distances along the ground are preserved exactly for the radial
   * direction). The aircraft starts at its true range/bearing from the observer
   * and moves in a straight line. Its heading is converted into the plane by
   * taking the angle between its track and the outward radial direction AT THE
   * AIRCRAFT (this accounts for meridian convergence, which matters at high
   * latitude / long range) and stretching the transverse component by
   * delta/sin(delta). Over the default 30-minute horizon this agrees with true
   * great-circle motion to well under 1 % of the distance (verified in tests).
   *
   * Ground distance is minimised (the "when is it overhead / abeam" question):
   *   t* = -(p·v)/(v·v), tcaS = clamp(t*, 0, opts.maxS = 1800).
   * Altitude is linear: alt(t) = alt0 + vs*t, floored at 0 m (ground);
   * altitude falls back to altGeomFt, then to 0 if both are null.
   *
   * Result:
   *   tcaS         seconds from now to the point of minimum ground distance
   *   minGroundM   ground distance at that moment
   *   minSlantM    straight-line distance (3-D, uses the altitude AT that moment)
   *   atLat/atLon  aircraft position at that moment
   *   azimuthDeg / elevationDeg   where to look at that moment (observer's ENU frame)
   *   side         "left"|"right" = which side of the aircraft's heading the observer is on;
   *                "overhead" if minGroundM < 500 m; null if the heading is unknown and not overhead.
   *                Exactly-on-track ties that are not overhead resolve to "right".
   *   approaching  true if it is still getting closer (tcaS > 0); false if already receding / stationary
   *   nowGroundM   current ground distance
   * Not moving (gs/track unknown, gs = 0, or onGround) → tcaS 0, approaching false, minGround = nowGround.
   * Returns null only if the aircraft position or the observer position is not finite.
   */
  function closestApproach(obs, ac, opts) {
    if (!obs || !ac || !isNum(obs.lat) || !isNum(obs.lon) || !isNum(ac.lat) || !isNum(ac.lon)) return null;
    var maxS = opts && isNum(opts.maxS) && opts.maxS >= 0 ? opts.maxS : 1800;
    var obsAltM = isNum(obs.altM) ? obs.altM : 0;

    var d0 = haversineM(obs.lat, obs.lon, ac.lat, ac.lon);
    var brg0 = d0 > 0 ? bearingDeg(obs.lat, obs.lon, ac.lat, ac.lon) : 0;
    var th0 = brg0 * D2R;
    var px = d0 * Math.sin(th0), py = d0 * Math.cos(th0);          // aircraft position in the plane

    var altFt = isNum(ac.altFt) ? ac.altFt : (isNum(ac.altGeomFt) ? ac.altGeomFt : 0);
    var alt0M = Math.max(0, altFt * FT);
    var vsMps = (isNum(ac.vsFpm) && !ac.onGround) ? ac.vsFpm * FPM : 0;

    var moving = !ac.onGround && isNum(ac.gsKt) && ac.gsKt > 0 && isNum(ac.trackDeg);
    var vx = 0, vy = 0;
    if (moving) {
      var speed = ac.gsKt * KT;
      if (d0 > 0) {
        // Track relative to the outward radial direction at the aircraft (clockwise-positive).
        var finalBrg = bearingDeg(ac.lat, ac.lon, obs.lat, obs.lon) + 180;
        var rel = norm180(ac.trackDeg - finalBrg) * D2R;
        var delta = d0 / EARTH_R, sd = Math.sin(delta);
        var k = sd > 1e-6 ? delta / sd : 1;                          // transverse stretch of the projection
        var vr = speed * Math.cos(rel), vt = speed * Math.sin(rel) * k;
        // radial unit = (sin th0, cos th0); clockwise transverse unit = (cos th0, -sin th0)
        vx = vr * Math.sin(th0) + vt * Math.cos(th0);
        vy = vr * Math.cos(th0) - vt * Math.sin(th0);
      } else {
        vx = speed * Math.sin(ac.trackDeg * D2R);
        vy = speed * Math.cos(ac.trackDeg * D2R);
      }
    }

    var v2 = vx * vx + vy * vy;
    var tca = 0;
    if (v2 > 0) tca = clamp(-(px * vx + py * vy) / v2, 0, maxS);
    var approaching = tca > 0;

    // Position / altitude at the moment of closest approach.
    var ex = px + vx * tca, ny = py + vy * tca;
    var minGroundM, atLat, atLon;
    if (tca === 0) {
      minGroundM = d0; atLat = ac.lat; atLon = ac.lon;
    } else {
      minGroundM = Math.sqrt(ex * ex + ny * ny);
      var at = destination(obs.lat, obs.lon, Math.atan2(ex, ny) * R2D, minGroundM);
      atLat = at.lat; atLon = at.lon;
    }
    var altAtM = Math.max(0, alt0M + vsMps * tca);
    var look = lookAngles({ lat: obs.lat, lon: obs.lon, altM: obsAltM },
                          { lat: atLat, lon: atLon, altM: altAtM });
    var az = look.azimuthDeg;
    if (look.groundDistM < 1) {
      // Straight overhead: azimuth is undefined; report where it was coming from (or its heading).
      az = d0 > 1 ? brg0 : (moving ? norm360(ac.trackDeg + 180) : 0);
    }

    var side;
    if (minGroundM < 500) side = 'overhead';
    else if (!moving) side = null;
    else {
      // z-component of heading × (aircraft→observer); negative = observer is clockwise of the heading = right.
      var cross = vx * (0 - py) - vy * (0 - px);
      side = cross > 0 ? 'left' : 'right';
    }

    return {
      tcaS: tca,
      minGroundM: minGroundM,
      minSlantM: look.slantM,
      atLat: atLat,
      atLon: atLon,
      azimuthDeg: az,
      elevationDeg: look.elevationDeg,
      side: side,
      approaching: approaching,
      nowGroundM: d0
    };
  }

  // -------------------------------------------------------------------- compass

  var ROSE16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  var ROSE8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  var ROSE4 = ['N', 'E', 'S', 'W'];

  /**
   * Compass label for any real bearing (negative and ≥360 wrap). points = 4, 8 or 16 (default 16).
   * Sector boundaries belong to the clockwise sector: 11.25° → "NNE", 348.75° → "N".
   * Non-finite input → "—".
   */
  function compass(deg, points) {
    if (!isNum(deg)) return '\u2014';
    var rose = points === 8 ? ROSE8 : points === 4 ? ROSE4 : ROSE16;
    var step = 360 / rose.length;
    return rose[Math.floor(norm360(deg) / step + 0.5) % rose.length];
  }

  // ----------------------------------------------------------------- formatting
  // Locale-independent on purpose: toLocaleString() output depends on the
  // browser/OS, which would make the UI (and tests) inconsistent.

  var DASH = '\u2014';

  /** Insert thousands commas into a string of digits. */
  function group(intDigits) {
    return intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /**
   * Format a non-negative-or-negative number with at most `maxDec` (0 or 1) decimals,
   * dropping a trailing ".0" and adding thousands separators. Avoids "-0".
   */
  function fmtNum(x, maxDec) {
    var f = maxDec === 1 ? 10 : 1;
    var r = Math.round(Math.abs(x) * f + 1e-9) / f;   // epsilon: 0.95 → 1.0, not 0.9
    var neg = x < 0 && r !== 0;
    var s = r.toFixed(maxDec);
    var parts = s.split('.');
    var out = group(parts[0]);
    if (parts[1] && parts[1] !== '0') out += '.' + parts[1];
    return (neg ? '-' : '') + out;
  }

  /**
   * Distance for display. units: 'km' (default) | 'mi' | 'nm'.
   * - km:  < 1 km in meters ("850 m", nearest 10 m once ≥ 100 m); else km with ≤ 1 decimal ("3.2 km", "2 km"); ≥ 100 km whole numbers ("1,234 km").
   * - mi / nm: < 0.1 unit in feet ("450 ft"); else ≤ 1 decimal ("0.5 mi", "1.7 nm", "2 mi").
   * Non-finite → "—"; negative treated as 0.
   */
  function fmtDistance(m, units) {
    if (!isNum(m)) return DASH;
    m = Math.max(0, m);
    var u = units === 'mi' || units === 'nm' ? units : 'km';
    if (u === 'km') {
      var meters = m < 100 ? Math.round(m) : Math.round(m / 10) * 10;
      if (meters < 1000) return meters + ' m';
      return fmtKm(m / 1000, 'km');
    }
    var per = u === 'mi' ? MI : NM;
    var v = m / per;
    if (v < 0.1 - 1e-9) {
      var ft = m / FT;
      var ftR = ft < 100 ? Math.round(ft) : Math.round(ft / 10) * 10;
      return fmtNum(ftR, 0) + ' ft';
    }
    return fmtKm(v, u);
  }
  function fmtKm(v, unit) {
    return fmtNum(v, v >= 100 ? 0 : 1) + ' ' + unit;
  }

  /** Altitude: 'km' → meters ("10,668 m"), 'mi'|'nm' (default) → feet ("35,000 ft"). null/NaN → "—". */
  function fmtAlt(ft, units) {
    if (!isNum(ft)) return DASH;
    if (units === 'km') return fmtNum(ft * FT, 0) + ' m';
    return fmtNum(ft, 0) + ' ft';
  }

  /** Speed from knots: 'nm' (default) → "487 kt", 'km' → "902 km/h", 'mi' → "560 mph". null/NaN → "—". */
  function fmtSpeed(kt, units) {
    if (!isNum(kt)) return DASH;
    if (units === 'km') return fmtNum(kt * NM / 1000, 0) + ' km/h';
    if (units === 'mi') return fmtNum(kt * NM / MI, 0) + ' mph';
    return fmtNum(kt, 0) + ' kt';
  }

  /**
   * Duration: "now" (< 0.5 s or negative), "45 s", "3 min 20 s", "3 min", "1 h 5 min", "2 h".
   * Seconds are shown below one hour; from one hour the value is rounded to whole minutes.
   * Non-finite → "—".
   */
  function fmtDuration(s) {
    if (!isNum(s)) return DASH;
    var t = Math.round(s);
    if (t <= 0) return 'now';
    if (t < 60) return t + ' s';
    if (t < 3600) {
      var m = Math.floor(t / 60), r = t % 60;
      return m + ' min' + (r ? ' ' + r + ' s' : '');
    }
    var tm = Math.round(t / 60);               // whole minutes
    var h = Math.floor(tm / 60), mm = tm % 60;
    return group(String(h)) + ' h' + (mm ? ' ' + mm + ' min' : '');
  }

  // ----------------------------------------------------------------- visibility

  /*
   * Naked-eye detectability heuristic.
   *
   * 1. Size class from the ADS-B emitter category (A1..A7, B1..B6):
   *      heavy      A5            (widebody, > 136 t)           span ≈ 60 m
   *      large      A3, A4        (airliner, 757)               ≈ 35 m
   *      small      A2, A6        (regional/biz jet, fast jets) ≈ 15-25 m
   *      light      A1, B1, B3, B4 (GA, glider, skydiver, ultralight) ≈ 10 m
   *      helicopter A7
   *      balloon    B2
   *      drone      B6            (UAV)                          ≈ 1-2 m
   *    Unknown/empty category is guessed from altitude: ≥ 20,000 ft → "large"
   *    (that high it is almost certainly an airliner), otherwise "small".
   *
   * 2. Slant-range tiers per class (metres): within `easy` = a clear, obvious
   *    shape/sound in decent weather; within `likely` = a visible moving speck
   *    if you look in the right place; beyond that = "hard" (needs binoculars,
   *    a contrail or luck).
   *
   *      class        easy    likely
   *      heavy        8 km    20 km
   *      large        6 km    15 km
   *      small        3.5 km  8 km
   *      light        2 km    5 km
   *      helicopter   2.5 km  6 km   (rotor noise gives it away)
   *      balloon      3 km    7 km
   *      drone        0.4 km  1 km
   *
   * 3. Elevation: < 0° → "below-horizon" (cannot be seen at all). 0°-2° → at best
   *    "hard" (buildings, trees, haze). 2°-5° → one tier worse than the range tier.
   *    ≥ 5° → range tier unchanged.
   */
  var CLASSES = {
    heavy:      { label: 'Heavy jet',      easy: 8000,  likely: 20000 },
    large:      { label: 'Large airliner', easy: 6000,  likely: 15000 },
    small:      { label: 'Small jet',      easy: 3500,  likely: 8000 },
    light:      { label: 'Light aircraft', easy: 2000,  likely: 5000 },
    helicopter: { label: 'Helicopter',     easy: 2500,  likely: 6000 },
    balloon:    { label: 'Balloon',        easy: 3000,  likely: 7000 },
    drone:      { label: 'Drone',          easy: 400,   likely: 1000 }
  };
  var CATEGORY_CLASS = {
    A1: 'light', A2: 'small', A3: 'large', A4: 'large', A5: 'heavy', A6: 'small', A7: 'helicopter',
    B1: 'light', B2: 'balloon', B3: 'light', B4: 'light', B6: 'drone'
  };
  var LEVELS = ['hard', 'likely', 'easy'];   // worst → best

  function sizeClassFor(category, altFt) {
    var c = typeof category === 'string' ? CATEGORY_CLASS[category.trim().toUpperCase()] : undefined;
    if (c) return c;
    return isNum(altFt) && altFt >= 20000 ? 'large' : 'small';
  }

  /**
   * -> { level: "easy"|"likely"|"hard"|"below-horizon", note: "Large airliner, 4 km away — easy to spot", sizeClass }
   * `units` (optional 5th arg, default 'km') only affects the distance wording in `note`.
   */
  function visibility(slantM, elevDeg, category, altFt, units) {
    var sizeClass = sizeClassFor(category, altFt);
    var cls = CLASSES[sizeClass];
    var lead = cls.label;
    if (!isNum(slantM) || slantM < 0) {
      return { level: 'hard', note: lead + ', distance unknown \u2014 hard to spot', sizeClass: sizeClass };
    }
    lead += ', ' + fmtDistance(slantM, units) + ' away';
    if (isNum(elevDeg) && elevDeg < 0) {
      return { level: 'below-horizon', note: lead + ' \u2014 below your horizon, out of sight', sizeClass: sizeClass };
    }
    var rank = slantM <= cls.easy ? 2 : slantM <= cls.likely ? 1 : 0;   // index into LEVELS
    var far = rank === 0;
    var low = false;
    if (isNum(elevDeg)) {
      if (elevDeg < 2) { rank = 0; low = true; }
      else if (elevDeg < 5) { rank = Math.max(0, rank - 1); low = true; }
    }
    var level = LEVELS[rank];
    var phrase;
    if (level === 'easy') phrase = 'easy to spot';
    else if (level === 'likely') phrase = low ? 'likely visible, but low in the sky' : 'likely visible';
    else if (far) phrase = 'hard to spot (far away)';
    else phrase = 'hard to spot (low \u2014 trees, buildings or haze may hide it)';
    return { level: level, note: lead + ' \u2014 ' + phrase, sizeClass: sizeClass };
  }

  // --------------------------------------------------------------------- export
  return {
    EARTH_R: EARTH_R,
    NM: NM,
    FT: FT,
    KT: KT,
    FPM: FPM,
    MI: MI,
    haversineM: haversineM,
    bearingDeg: bearingDeg,
    destination: destination,
    greatCircleArc: greatCircleArc,
    crossTrackM: crossTrackM,
    deadReckon: deadReckon,
    lookAngles: lookAngles,
    closestApproach: closestApproach,
    compass: compass,
    fmtDistance: fmtDistance,
    fmtAlt: fmtAlt,
    fmtSpeed: fmtSpeed,
    fmtDuration: fmtDuration,
    visibility: visibility,
    // small extras that other modules may find handy
    norm360: norm360,
    norm180: norm180
  };
});
