'use strict';

/**
 * Normalisation of upstream aircraft records into the object defined in SPEC §1.
 * Upstreams are untrusted and inconsistent (numbers as strings, nulls, "ground",
 * missing fields): every field is coerced defensively and a record that cannot be
 * positioned is dropped (returns null).
 */

const FT_PER_M = 1 / 0.3048;
const KT_PER_MS = 1 / 0.514444;
const FPM_PER_MS = 60 * FT_PER_M;

/** Finite number from a number or numeric string, else null. */
function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Printable, trimmed, length-capped string ("" for non-strings/numbers). */
function str(v, max = 64) {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  // eslint-disable-next-line no-control-regex
  return String(v).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

const round = (v, dp) => (v === null ? null : Math.round(v * 10 ** dp) / 10 ** dp);

function normTrack(t) {
  if (t === null) return null;
  const n = ((t % 360) + 360) % 360;
  return round(n, 2) % 360;
}

function validPos(lat, lon) {
  return lat !== null && lon !== null && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

const EMERGENCY_SQUAWKS = new Set(['7500', '7600', '7700']);

function cleanSquawk(v) {
  const s = typeof v === 'number' ? String(v).padStart(4, '0') : str(v, 8);
  return /^[0-7]{4}$/.test(s) ? s : '';
}

function cleanCategory(v) {
  const s = str(v, 4).toUpperCase();
  return /^[A-C][0-7]$/.test(s) ? s : '';
}

/** adsb.lol / adsb.fi (readsb "tar1090" JSON) record -> normalized aircraft or null. */
function normalizeAdsb(raw) {
  if (!raw || typeof raw !== 'object') return null;
  // "~" prefix marks TIS-B / non-ICAO addresses; kept as-is (lowercased).
  const hex = str(raw.hex, 10).toLowerCase();
  if (!/^~?[0-9a-f]{6}$/.test(hex)) return null;
  const lat = num(raw.lat);
  const lon = num(raw.lon);
  if (!validPos(lat, lon)) return null;

  const ab = raw.alt_baro;
  const onGround = typeof ab === 'string' && ab.trim().toLowerCase() === 'ground';
  const altFt = onGround ? null : round(num(ab), 0);

  const squawk = cleanSquawk(raw.squawk);
  const emergencyField = typeof raw.emergency === 'string' ? raw.emergency.trim().toLowerCase() : '';
  const dbFlags = num(raw.dbFlags);

  // Ground traffic often has no `track`, only `true_heading`; fall back to it.
  const track = num(raw.track) ?? num(raw.true_heading);
  const seenPos = num(raw.seen_pos) ?? num(raw.seen);

  return {
    hex,
    callsign: str(raw.flight, 16),
    reg: str(raw.r, 16),
    type: str(raw.t, 8).toUpperCase(),
    desc: str(raw.desc, 80),
    operator: str(raw.ownOp, 80),
    lat,
    lon,
    altFt,
    onGround,
    altGeomFt: round(num(raw.alt_geom), 0),
    gsKt: round(num(raw.gs), 1),
    trackDeg: normTrack(track),
    vsFpm: round(num(raw.baro_rate) ?? num(raw.geom_rate), 0),
    category: cleanCategory(raw.category),
    squawk,
    emergency: EMERGENCY_SQUAWKS.has(squawk) || (emergencyField !== '' && emergencyField !== 'none'),
    military: dbFlags !== null && (Math.trunc(dbFlags) & 1) === 1,
    posAgeS: Math.max(0, round(seenPos ?? 0, 2)),
  };
}

// OpenSky "extended" category index -> ADS-B emitter category.
const OPENSKY_CATEGORY = {
  2: 'A1', 3: 'A2', 4: 'A3', 5: 'A4', 6: 'A5', 7: 'A6', 8: 'A7',
  9: 'B1', 10: 'B2', 11: 'B3', 12: 'B4', 14: 'B6', 15: 'B7',
  16: 'C1', 17: 'C2', 18: 'C3',
};

/**
 * OpenSky state vector (array) -> normalized aircraft or null.
 * Indices: 0 icao24, 1 callsign, 3 time_position, 4 last_contact, 5 lon, 6 lat,
 * 7 baro_altitude (m), 8 on_ground, 9 velocity (m/s), 10 true_track, 11 vertical_rate (m/s),
 * 13 geo_altitude (m), 14 squawk, 17 category (only with extended=1).
 * `nowS` is the response's own `time` (epoch seconds) so ages are consistent.
 */
function normalizeOpenSky(s, nowS) {
  if (!Array.isArray(s)) return null;
  const hex = str(s[0], 10).toLowerCase();
  if (!/^[0-9a-f]{6}$/.test(hex)) return null;
  const lat = num(s[6]);
  const lon = num(s[5]);
  if (!validPos(lat, lon)) return null;

  const onGround = s[8] === true;
  const baroM = num(s[7]);
  const geoM = num(s[13]);
  const vel = num(s[9]);
  const vr = num(s[11]);
  const posTime = num(s[3]) ?? num(s[4]);
  const squawk = cleanSquawk(s[14]);

  return {
    hex,
    callsign: str(s[1], 16),
    reg: '',
    type: '',
    desc: '',
    operator: '',
    lat,
    lon,
    altFt: onGround || baroM === null ? null : round(baroM * FT_PER_M, 0),
    onGround,
    altGeomFt: geoM === null ? null : round(geoM * FT_PER_M, 0),
    gsKt: vel === null ? null : round(vel * KT_PER_MS, 1),
    trackDeg: normTrack(num(s[10])),
    vsFpm: vr === null ? null : round(vr * FPM_PER_MS, 0),
    category: OPENSKY_CATEGORY[num(s[17])] || '',
    squawk,
    emergency: EMERGENCY_SQUAWKS.has(squawk),
    military: false,
    posAgeS: posTime === null ? 0 : Math.max(0, round(nowS - posTime, 2)),
  };
}

/** Normalize every record, silently skipping ones that fail (a bad record must not sink the batch). */
function normalizeAll(list, fn) {
  const out = [];
  for (const raw of list) {
    try {
      const ac = fn(raw);
      if (ac) out.push(ac);
    } catch {
      /* skip malformed record */
    }
  }
  return out;
}

module.exports = { normalizeAdsb, normalizeOpenSky, normalizeAll, num, str };
