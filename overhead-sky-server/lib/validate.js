'use strict';

/** Input validation helpers. Each returns a value or null/{error}; none throw. */

// Plain decimal or scientific notation. Rejects "NaN", "Infinity", hex, empty, whitespace-only, 0x10, "1,5".
const DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function parseNumber(raw) {
  if (typeof raw !== 'string') return NaN;
  const s = raw.trim();
  if (s.length === 0 || s.length > 32 || !DECIMAL.test(s)) return NaN;
  return Number(s); // may be +-Infinity for "1e999"; callers check isFinite
}

/**
 * /api/aircraft query. lat/lon must be present, finite and in range (else error);
 * radiusNm defaults to 100 and is clamped to [min, max] (clamped:true if it was cut down).
 */
function parseAircraftQuery(sp, cfg) {
  const lat = parseNumber(sp.get('lat'));
  const lon = parseNumber(sp.get('lon'));
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return { error: 'lat must be a number between -90 and 90' };
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) return { error: 'lon must be a number between -180 and 180' };

  let radiusNm = cfg.defaultRadiusNm;
  if (sp.has('radiusNm')) {
    radiusNm = parseNumber(sp.get('radiusNm'));
    if (!Number.isFinite(radiusNm) || radiusNm <= 0) return { error: 'radiusNm must be a positive number' };
  }
  const clamped = radiusNm > cfg.maxRadiusNm;
  radiusNm = Math.min(cfg.maxRadiusNm, Math.max(cfg.minRadiusNm, radiusNm));
  return { lat, lon, radiusNm, clamped };
}

const HEX = /^[0-9a-f]{6}$/i;
const parseHex = (s) => (typeof s === 'string' && HEX.test(s) ? s.toLowerCase() : null);

const CALLSIGN = /^[A-Z0-9]{2,8}$/i;

/** "UPS1328, aal100,bad!,UPS1328" -> ["UPS1328","AAL100"]: valid, upper-cased, unique, at most `max`. */
function parseCallsigns(raw, max) {
  if (typeof raw !== 'string') return null;
  const seen = new Set();
  for (const part of raw.split(',')) {
    const cs = part.trim();
    if (CALLSIGN.test(cs)) seen.add(cs.toUpperCase());
    if (seen.size >= max) break;
  }
  return [...seen];
}

/** Geocode query: control chars stripped, whitespace collapsed, 2..120 chars. */
function parseGeocodeQuery(raw) {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const q = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return q.length >= 2 && q.length <= 120 ? q : null;
}

module.exports = { parseNumber, parseAircraftQuery, parseHex, parseCallsigns, parseGeocodeQuery };
