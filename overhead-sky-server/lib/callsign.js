'use strict';

/**
 * Callsign classification: decide BEFORE any lookup whether a route can exist, and say why not.
 * (The browser has its own copy in public/fleet.js: Fleet.classifyCallsign; test/routes.test.js keeps them in step.)
 *
 *   classifyCallsign(callsign, ac?) -> one of CLASSES
 *     none       empty / unusable callsign
 *     tail       registration-style callsign (US N-number, the registration itself, light GA / rotorcraft)  -> no lookup
 *     short      fewer than 4 characters (adsbdb answers 400; no schedule has such numbers)                  -> no lookup
 *     military   ac.military                                                                                  -> no lookup
 *     bizjet     fractional / charter operators (NetJets, Flexjet, ...): looked up, but expect misses
 *     scheduled  everything else (airlines and cargo): looked up
 *
 * `ac` is optional ({ reg, type, category, military }); the server only has the callsign, the browser has both.
 */

const CALLSIGN_RE = /^[A-Z0-9]{2,8}$/;
const TAIL_NUMBER_RE = /^N\d[0-9A-Z]{0,5}$/;        // US general-aviation tail numbers
const AIRLINE_FORM_RE = /^[A-Z]{3}\d{1,4}[A-Z]{0,2}$/; // ICAO airline designator + flight number

/** Operators whose flights are ad-hoc (no schedule): fractional ownership, charter, air taxi. */
const BIZJET_PREFIXES = new Set([
  'EJA', 'LXJ', 'VJT', 'XOJ', 'FFL', 'NJE', 'EJM', 'GAJ', 'TVS', 'JTL', 'FJS', 'ASP', 'PJS', 'CFS', 'LGT',
]);

/** ICAO type codes of light piston / training / club aircraft that carry airline-looking callsigns (flying clubs). */
const LIGHT_GA_TYPES = new Set([
  'C150', 'C152', 'C162', 'C172', 'C175', 'C177', 'C180', 'C182', 'C185', 'C206', 'C207', 'C210', 'C310',
  'P28A', 'P28B', 'P28R', 'P28T', 'PA24', 'PA32', 'PA34', 'PA44', 'PA46', 'SR20', 'SR22', 'S22T', 'M20P', 'M20T', 'M20J',
  'BE33', 'BE35', 'BE36', 'BE55', 'BE58', 'DA20', 'DA40', 'DA42', 'DA62', 'AA5', 'AA1', 'RV6', 'RV7', 'RV8', 'COL3', 'COL4',
  'R22', 'R44', 'R66', 'B06', 'B407', 'EC20', 'EC30', 'EC35', 'AS50', 'AS55', 'H500', 'ULAC', 'GLID', 'BALL',
]);

function normalize(callsign) {
  return String(callsign == null ? '' : callsign).trim().toUpperCase();
}

function classifyCallsign(callsign, ac) {
  const cs = normalize(callsign);
  if (!CALLSIGN_RE.test(cs)) return 'none';
  const a = ac || {};
  if (a.military) return 'military';
  if (TAIL_NUMBER_RE.test(cs)) return 'tail';
  if (cs.length < 4) return 'short';
  const reg = normalize(a.reg).replace(/[^A-Z0-9]/g, '');
  if (reg && cs === reg) return 'tail';
  if (BIZJET_PREFIXES.has(cs.slice(0, 3)) && /\d/.test(cs)) return 'bizjet';
  const light = LIGHT_GA_TYPES.has(normalize(a.type));
  if (light) return 'tail';
  const cat = normalize(a.category);
  if ((cat === 'A1' || cat === 'A7') && !AIRLINE_FORM_RE.test(cs)) return 'tail';
  return 'scheduled';
}

/** Classes for which no lookup is made at all. */
const SKIPPED = new Set(['none', 'tail', 'short', 'military']);
const isLookupClass = (cls) => !SKIPPED.has(cls);

module.exports = { classifyCallsign, isLookupClass, BIZJET_PREFIXES, LIGHT_GA_TYPES, CALLSIGN_RE, TAIL_NUMBER_RE, AIRLINE_FORM_RE };
