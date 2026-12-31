/*!
 * Canon — canonical /api/aircraft requests (no DOM, no dependencies, UMD).
 *
 * ONE function decides which circle is asked for, in the browser AND on the server (lib/api.js requires this very
 * file), so that equal areas give byte-equal URLs and a CDN can answer many viewers from a single upstream call.
 *
 *   Canon.snapCircle(lat, lon, radiusNm) -> { lat, lon, radiusNm, onGrid, shiftNm, covers }
 *   Canon.queryString(circle)            -> "lat=47.60&lon=-122.30&radiusNm=100"   (fixed order, fixed number format)
 *   Canon.url(circle)                    -> "/api/aircraft?" + queryString
 *
 * Rules
 *   - the centre snaps to a 0.05 degree grid (about 3 nm), written with two decimals; -180 is written as 180, and at a
 *     pole (lat +-90) the longitude is 0, so one place has one spelling;
 *   - the radius is rounded UP to a rung of the ladder 25, 35, 50, 70, 100, 140, 200, 280, 400, 500 nm;
 *   - a centre that is NOT on the grid moves by up to maxSnapNm(lat) (about 2.1 nm at the equator), so the radius is first
 *     grown by that worst case (not by this point's own displacement: every point of a grid cell must give the same
 *     URL) and then rounded up: the served circle always CONTAINS the requested one (`covers`), except where the request
 *     already reaches the 500 nm cap (then `covers` is false and up to ~2 nm of the rim may be missing);
 *   - a centre that is already on the grid is not moved and is not grown, so a canonical circle maps to itself
 *     (idempotent: the server leaves a canonical URL alone).
 * Callers still filter locally to the circle they really want; the served circle may be bigger than the one asked for.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Canon = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var GRID_PER_DEG = 20;                         // grid step 0.05 degree
  var GRID_DEG = 1 / GRID_PER_DEG;
  var RADIUS_LADDER = [25, 35, 50, 70, 100, 140, 200, 280, 400, 500];
  var MIN_RADIUS_NM = RADIUS_LADDER[0];
  var MAX_RADIUS_NM = RADIUS_LADDER[RADIUS_LADDER.length - 1];
  var EARTH_R = 6371008.8, NM = 1852;            // same constants as geo.js / lib/geo.js

  function rad(d) { return d * Math.PI / 180; }
  function haversineNm(lat1, lon1, lat2, lon2) {
    var dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a))) / NM;
  }

  /** Smallest rung that is >= nm (the top rung when nm is bigger than every rung). */
  function ladderUp(nm) {
    for (var i = 0; i < RADIUS_LADDER.length; i++) if (nm <= RADIUS_LADDER[i]) return RADIUS_LADDER[i];
    return MAX_RADIUS_NM;
  }

  /** Longest distance (nm) from the centre of a grid cell whose centre latitude is `latC` to any point of that cell. */
  function maxSnapNm(latC) {
    var h = GRID_DEG / 2, worst = 0;
    for (var i = -1; i <= 1; i += 2) {
      for (var j = -1; j <= 1; j += 2) {
        var la = Math.max(-90, Math.min(90, latC + i * h));
        worst = Math.max(worst, haversineNm(latC, 0, la, j * h));
      }
    }
    return worst + 1e-6;
  }

  /** "47.60", "-122.30", never "-0.00". */
  function fmt(v) {
    var s = v.toFixed(2);
    return s === '-0.00' ? '0.00' : s;
  }

  /** Normalise a longitude to (-180, 180]. */
  function wrapLon(lon) {
    var l = ((lon + 180) % 360 + 360) % 360 - 180;
    return l === -180 ? 180 : l;
  }

  /**
   * Snap a requested circle. lat/lon must be finite (lat in [-90, 90]); radiusNm is clamped to [25, 500] after growing.
   * Returns the circle to ask for / serve: { lat, lon, radiusNm } plus
   *   onGrid  the requested centre was already a grid point (nothing moved, nothing grown)
   *   shiftNm how much the radius was grown for the snap
   *   covers  the served circle contains the requested one
   */
  function snapCircle(lat, lon, radiusNm) {
    var li = Math.max(-1800, Math.min(1800, Math.round(lat * GRID_PER_DEG)));
    var wl = wrapLon(lon);
    var oi = Math.round(wl * GRID_PER_DEG);       // wl is in (-180, 180]
    if (oi === -3600) oi = 3600;
    if (Math.abs(li) === 1800) oi = 0;           // at a pole every longitude is the same place
    var qLat = li / GRID_PER_DEG, qLon = oi / GRID_PER_DEG;
    var onGrid = Math.abs(lat * GRID_PER_DEG - li) < 1e-9 && (Math.abs(li) === 1800 || Math.abs(wl * GRID_PER_DEG - oi) < 1e-9);
    var shiftNm = onGrid ? 0 : maxSnapNm(qLat);
    var r = Number(radiusNm);
    if (!(r > 0)) r = MIN_RADIUS_NM;
    var need = r + shiftNm;
    var served = ladderUp(need);
    return { lat: qLat, lon: qLon, radiusNm: served, onGrid: onGrid, shiftNm: shiftNm, covers: need <= served };
  }

  function queryString(c) {
    return 'lat=' + fmt(c.lat) + '&lon=' + fmt(c.lon) + '&radiusNm=' + Math.round(c.radiusNm);
  }
  function url(c) { return '/api/aircraft?' + queryString(c); }

  return {
    GRID_DEG: GRID_DEG, RADIUS_LADDER: RADIUS_LADDER, MIN_RADIUS_NM: MIN_RADIUS_NM, MAX_RADIUS_NM: MAX_RADIUS_NM,
    snapCircle: snapCircle, ladderUp: ladderUp, maxSnapNm: maxSnapNm, queryString: queryString, url: url, fmt: fmt, wrapLon: wrapLon
  };
});
