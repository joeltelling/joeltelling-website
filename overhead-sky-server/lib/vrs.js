'use strict';

const { AsyncCache } = require('./cache');
const { num, str } = require('./normalize');
const { createProvider } = require('./provider');

/**
 * VRS "standing data" client (https://github.com/vradarserver/standing-data, CC0; the same schedule data adsb.lol
 * uses), served as one small static JSON file per callsign from a CDN:
 *
 *   GET {base}/routes/{first two characters}/{CALLSIGN}.json
 *     { callsign, number, airline_code, airport_codes: "KATL-KSAT-KATL",
 *       _airports: [{ icao, iata, name, location, countryiso2, lat, lon, ... }, ...]   // in chain order, repeats included
 *     }
 *
 * callsign(cs) -> Chain | null      Chain = { airports: Airport[2+], airline: '' }   (null = no entry: HTTP 404)
 * THROWS UpstreamError on upstream trouble; errors are never cached. A hit is cached for routes.hitTtlMs, a miss for
 * routes.missTtlMs (the file is regenerated about once a day). Airport = { icao, iata, name, city, country, lat, lon }
 * (the same shape adsbdb routes use; `country` is the ISO 3166 alpha-2 code here, a name there).
 */
function createVrs({ config, http, health }) {
  const base = config.bases.vrs;
  const provider = createProvider({ name: 'vrs', cfg: config.vrs, cooldown: config.cooldown, http, health });
  const cache = new AsyncCache({ maxEntries: config.vrs.maxEntries });

  function airport(o) {
    if (!o || typeof o !== 'object') return null;
    const lat = num(o.lat);
    const lon = num(o.lon);
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    const icao = str(o.icao, 8);
    if (!icao) return null;
    return {
      icao,
      iata: str(o.iata, 8),
      name: str(o.name, 120),
      city: str(o.location, 80),
      country: str(o.countryiso2, 80),
      lat,
      lon,
    };
  }

  /** Parse one standing-data file; null if it is not a usable chain of >= 2 airports with coordinates. */
  function parse(json) {
    const list = json && Array.isArray(json._airports) ? json._airports : null;
    if (!list || list.length < 2 || list.length > 8) return null;
    const airports = list.map(airport);
    if (airports.some((a) => !a)) return null;
    // Trust the declared code list only as a consistency check (a stray file must not produce a bogus chain).
    const codes = typeof json.airport_codes === 'string' ? json.airport_codes.split('-') : null;
    if (codes && codes.length === airports.length && codes.some((c, i) => c !== airports[i].icao)) return null;
    return { airports, airline: '' };
  }

  return {
    /** Would callsign(cs) have to call VRS (not cached, not already in flight)? */
    needsLookup: (callsign) => cache.needsLoad(callsign),
    /** The cached answer without loading: { value: Chain | null } or null when nothing fresh is cached. */
    peek: (callsign) => cache.peek(callsign),
    /**
     * @param {string} callsign already validated + upper-cased
     * @param {{signal?: AbortSignal}} [opts] abort = requester gone: a still-queued lookup is dropped
     */
    async callsign(callsign, { signal } = {}) {
      const { value } = await cache.get(callsign, async () => {
        const chain = parse(await provider.getJson(`${base}/routes/${callsign.slice(0, 2)}/${encodeURIComponent(callsign)}.json`, { signal }));
        return { value: chain, ttlMs: chain ? config.routes.hitTtlMs : config.routes.missTtlMs };
      });
      return value;
    },
    cooldownMs: () => provider.cooldownMs(),
    close() {
      cache.close();
    },
  };
}

module.exports = { createVrs };
