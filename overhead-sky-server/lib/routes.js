'use strict';

const { classifyCallsign, isLookupClass } = require('./callsign');

/**
 * Route resolution for /api/routes: which flight is this callsign, as a list of CANDIDATE LEGS.
 *
 * Why candidates and not one answer: the audit in docs/ROUTE-ACCURACY.md found that 97% of "Route unverified"
 * cases were bad route data (re-used flight numbers, stale entries, multi-stop numbers), not rate limiting. Which
 * leg a flight is on depends on where the aircraft is, which only the browser knows each poll, so the server returns
 * every leg it knows (cacheable, position independent) and public/fleet.js picks the one that fits the aircraft.
 *
 * Sources, in order:
 *   1. VRS standing data (lib/vrs.js): current schedule data, multi-stop chains, CDN-served. Primary.
 *   2. adsbdb (lib/adsbdb.js): ONLY when VRS has no entry, or when the client says no VRS leg fits the aircraft
 *      (`recheck`). Only 2 of 116 disagreements were ever fixed by adsbdb alone, so it is a fallback, not a peer.
 *
 * resolve(cs, { signal, recheck }) -> {
 *   status: 'found' | 'none',
 *   cls:      callsign class (lib/callsign.js),
 *   reason:   '' | 'general-aviation' | 'charter' | 'not-on-file'      (why there is no route; '' when found)
 *   sources:  ['vrs'?, 'adsbdb'?]  providers that were actually consulted,
 *   chain:    ['KATL','KSAT','KATL'] | null   VRS airport chain,
 *   airline:  '' | name (adsbdb only),
 *   candidates: [{ origin, destination, leg, legs, sources: ['vrs'|'adsbdb'...] }]   // legs of the chain, then an adsbdb pair that is none of them
 * }
 * THROWS UpstreamError when the answer is unknown because an upstream failed (never cached anywhere).
 */
function createRouteService({ vrs, adsbdb }) {
  const NONE_REASON = { tail: 'general-aviation', short: 'general-aviation', none: 'general-aviation', military: 'military', bizjet: 'charter' };

  function none(cls, sources) {
    return { status: 'none', cls, reason: NONE_REASON[cls] || 'not-on-file', sources, chain: null, airline: '', candidates: [] };
  }

  /** Consecutive pairs of a chain (A-B-C -> A>B, B>C; an out-and-back A-B-A -> A>B, B>A). */
  function legsOf(airports) {
    const out = [];
    for (let i = 0; i + 1 < airports.length; i++) {
      out.push({ origin: airports[i], destination: airports[i + 1], leg: i + 1, legs: airports.length - 1, sources: ['vrs'] });
    }
    return out;
  }

  const samePair = (c, r) => c.origin.icao === r.origin.icao && c.destination.icao === r.destination.icao;

  async function resolve(callsign, { signal, recheck = false } = {}) {
    const cls = classifyCallsign(callsign);
    if (!isLookupClass(cls)) return none(cls, []);

    let chain = null;
    let vrsError = null;
    try {
      chain = await vrs.callsign(callsign, { signal });
    } catch (err) {
      if (signal && signal.aborted) throw err;
      vrsError = err; // CDN trouble: adsbdb may still know the flight
    }

    const sources = vrsError ? [] : ['vrs'];
    let candidates = chain ? legsOf(chain.airports) : [];
    let airline = '';

    if (!chain || recheck) {
      let dbRoute = null;
      let dbError = null;
      try {
        dbRoute = await adsbdb.callsign(callsign, { signal });
        sources.push('adsbdb');
      } catch (err) {
        if (signal && signal.aborted) throw err;
        dbError = err;
      }
      if (dbRoute) {
        airline = dbRoute.airline || '';
        const same = candidates.find((c) => samePair(c, dbRoute));
        if (same) same.sources.push('adsbdb'); // both providers list this leg: higher confidence
        else candidates.push({ origin: dbRoute.origin, destination: dbRoute.destination, leg: 1, legs: 1, sources: ['adsbdb'] });
      }
      // Without a VRS answer the verdict "no route" is only honest if adsbdb answered cleanly too.
      if (!chain && !dbRoute && (dbError || vrsError)) throw dbError || vrsError;
    }

    if (!candidates.length) return none(cls, sources);
    return {
      status: 'found',
      cls,
      reason: '',
      sources,
      chain: chain ? chain.airports.map((a) => a.icao) : null,
      airline,
      candidates,
    };
  }

  /** Would resolve() have to call an upstream (for rate-limit accounting)? Cached answers are free. */
  function needsLookup(callsign, recheck = false) {
    if (!isLookupClass(classifyCallsign(callsign))) return false;
    if (vrs.needsLookup(callsign)) return true;
    const cached = vrs.peek(callsign);
    return (!cached || cached.value === null || recheck) && adsbdb.needsLookup(callsign);
  }

  return { resolve, needsLookup };
}

/** The JSON a client sees for one resolved callsign: the route (or null) plus a status record. */
function toWire(res) {
  const info = { status: res.status, cls: res.cls, reason: res.reason, sources: res.sources };
  if (res.status !== 'found') return { route: null, info };
  const first = res.candidates[0];
  const used = new Set(res.candidates.flatMap((c) => c.sources));
  const route = {
    // Legacy fields (the first deployed front-end reads only these): the first candidate leg.
    origin: first.origin,
    destination: first.destination,
    airline: res.airline,
    // New fields: every leg the schedule data knows; the browser picks the one that fits the aircraft.
    source: used.has('vrs') && used.has('adsbdb') ? 'vrs+adsbdb' : used.has('vrs') ? 'vrs' : 'adsbdb',
    chain: res.chain,
    candidates: res.candidates,
  };
  return { route, info };
}

module.exports = { createRouteService, toWire };
