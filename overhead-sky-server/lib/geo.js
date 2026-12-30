'use strict';

/** Server-side geodesy (spherical earth, same constants as public/geo.js). */
const EARTH_R = 6371008.8;
const NM = 1852;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

function haversineM(lat1, lon1, lat2, lon2) {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Point reached from (lat,lon) travelling distM along the initial bearing. */
function destination(lat, lon, bearingDeg, distM) {
  const d = distM / EARTH_R;
  const b = rad(bearingDeg);
  const p1 = rad(lat);
  const l1 = rad(lon);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: deg(p2), lon: ((deg(l2) + 540) % 360) - 180 };
}

/**
 * Cover the circle (lat, lon, radiusNm) with at most 7 circles of at most `tileMaxNm`.
 *
 * Radius <= tileMaxNm: the circle itself. Otherwise the classic 7-circle covering of a
 * disc: one circle in the middle plus six on a ring of radius d = (sqrt(3)/2)·R spaced
 * 60 degrees apart, each of radius rho >= R/2. (rho = R/2 is the theoretical optimum —
 * the covering is then exactly tight; we use rho = 0.52·R for ~4 % slack against
 * rounding and spherical distortion, capped at tileMaxNm. At R = 2·tileMaxNm the slack
 * is necessarily zero.) Radii above 2·tileMaxNm cannot be covered and are clamped.
 *
 * Returns [{ lat, lon, radiusNm }] with integer radii (rounded up).
 */
function planTiles(lat, lon, radiusNm, tileMaxNm = 250) {
  if (radiusNm <= tileMaxNm) return [{ lat, lon, radiusNm: Math.ceil(radiusNm) }];
  const R = Math.min(radiusNm, 2 * tileMaxNm);
  const rho = Math.min(tileMaxNm, Math.ceil(R * 0.52));
  const ring = (Math.sqrt(3) / 2) * R;
  const tiles = [{ lat, lon, radiusNm: rho }];
  for (let k = 0; k < 6; k++) {
    const c = destination(lat, lon, k * 60, ring * NM);
    tiles.push({ lat: c.lat, lon: c.lon, radiusNm: rho });
  }
  return tiles;
}

/**
 * Bounding boxes (lamin, lomin, lamax, lomax) that enclose the circle, for APIs that
 * only offer bbox queries (OpenSky). Returns 1 box, or 2 when the circle straddles the
 * antimeridian. Over-approximates near the poles (full longitude range).
 */
function circleBBoxes(lat, lon, radiusNm) {
  const dLat = radiusNm / 60; // 1 nm = 1 arc-minute of latitude
  const lamin = Math.max(-90, lat - dLat);
  const lamax = Math.min(90, lat + dLat);
  if (lat - dLat <= -90 || lat + dLat >= 90) return [{ lamin, lamax, lomin: -180, lomax: 180 }];
  // Longitude extent is widest at the pole-ward edge of the box.
  const dLon = radiusNm / 60 / Math.cos(rad(Math.max(Math.abs(lamin), Math.abs(lamax))));
  if (dLon >= 180) return [{ lamin, lamax, lomin: -180, lomax: 180 }];
  const lomin = lon - dLon;
  const lomax = lon + dLon;
  if (lomin < -180) return [{ lamin, lamax, lomin: lomin + 360, lomax: 180 }, { lamin, lamax, lomin: -180, lomax }];
  if (lomax > 180) return [{ lamin, lamax, lomin, lomax: 180 }, { lamin, lamax, lomin: -180, lomax: lomax - 360 }];
  return [{ lamin, lamax, lomin, lomax }];
}

module.exports = { EARTH_R, NM, haversineM, destination, planTiles, circleBBoxes };
