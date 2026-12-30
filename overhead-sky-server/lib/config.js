'use strict';

const path = require('node:path');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

/** Hosts an aircraft photo may be fetched from (https only). `*.x.y` matches sub-domains of x.y. */
const DEFAULT_PHOTO_HOSTS = [
  'image.airport-data.com',
  'airport-data.com',
  'www.airport-data.com',
  'hexdb.io',
  '*.planespotters.net',
];

const DEFAULT_USER_AGENT = 'OverheadSky/1.0 (open-source hobby flight viewer)';

function parseIntEnv(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 65535 ? n : fallback;
}

function stripSlash(s) {
  return String(s).replace(/\/+$/, '');
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Recursive merge of plain objects; arrays and scalars in `over` replace the base value. */
function merge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    out[k] = isPlainObject(v) && isPlainObject(base[k]) ? merge(base[k], v) : v;
  }
  return out;
}

/**
 * Build the server configuration from environment variables, then apply
 * `overrides` (used by tests to shorten TTLs, point at mocks, ...).
 */
function loadConfig(env = process.env, overrides = {}) {
  const base = {
    port: parseIntEnv(env.PORT, 8787),
    host: env.HOST || '0.0.0.0',
    publicDir: path.resolve(env.PUBLIC_DIR || path.join(__dirname, '..', 'public')),
    // Only trust X-Forwarded-For when explicitly running behind a reverse proxy.
    trustProxy: env.TRUST_PROXY === '1',
    userAgent: DEFAULT_USER_AGENT,
    log: (...args) => console.log(...args),

    bases: {
      adsblol: stripSlash(env.ADSBLOL_BASE || 'https://api.adsb.lol'),
      adsbfi: stripSlash(env.ADSBFI_BASE || 'https://opendata.adsb.fi'),
      opensky: stripSlash(env.OPENSKY_BASE || 'https://opensky-network.org'),
      adsbdb: stripSlash(env.ADSBDB_BASE || 'https://api.adsbdb.com'),
      hexdb: stripSlash(env.HEXDB_BASE || 'https://hexdb.io'),
      nominatim: stripSlash(env.NOMINATIM_BASE || 'https://nominatim.openstreetmap.org'),
    },

    upstreamTimeoutMs: 6000,

    aircraft: {
      defaultRadiusNm: 100,
      maxRadiusNm: 500,
      minRadiusNm: 1,
      tileMaxNm: 250,        // upstream point queries are capped at this radius
      tileConcurrency: 3,
      quantDeg: 0.05,        // cache-key grid for the centre
      radiusStepNm: 10,      // cache-key rounding for the radius
      ttlMs: 2500,
      staleMs: 30000,        // how long an expired entry may still be served when all upstreams fail
      cooldownMs: 10000,     // an upstream that just failed is tried last for this long
      deadlineMs: 15000,     // overall budget for one (possibly tiled) upstream fetch
      maxEntries: 64,
      maxPerTile: 10000,     // records accepted from ONE upstream answer (real 250 nm answers: a few thousand)
      maxTotal: 15000,       // records kept after merging all tiles
      maxBytes: 8 * 1024 * 1024, // upstream body cap for aircraft queries (real ones are ~1-2 MB)
      maxInflightPerClient: 2, // concurrent upstream fetches one client may have started
    },

    throttle: {
      globalRatePerS: 3,     // all aircraft upstream calls together
      globalBurst: 6,
      maxWaitMs: 15000,      // longest a tile call may queue on the GLOBAL bucket before 503
      fallbackMaxWaitMs: 3000, // longest to queue on one upstream's own bucket while another upstream is left to try
      adsbfiRatePerS: 1,     // adsb.fi asks for <= 1 request/s
      openskyRatePerS: 0.5,
    },

    adsbdb: {
      concurrency: 4,
      maxEntries: 5000,
      maxQueue: 100,         // lookups that may wait for a free slot; more fail fast ('busy')
      ratePerS: 10,          // global ceiling of upstream lookups (all clients together)
      burst: 20,
      maxWaitMs: 8000,       // longest a lookup may wait for its rate slot before it fails fast
    },
    // deadlineMs: after this /api/routes answers with what it has (the rest: null + errors[]).
    routes: { maxCallsigns: 40, hitTtlMs: 6 * HOUR, missTtlMs: 20 * MIN, deadlineMs: 8000 },
    info: { hitTtlMs: 24 * HOUR, missTtlMs: HOUR },

    photo: {
      allowHosts: DEFAULT_PHOTO_HOSTS,
      allowHttp: false,       // tests only: permit http:// image URLs
      maxBytes: 3 * 1024 * 1024,
      maxRedirects: 2,
      timeoutMs: 6000,
      deadlineMs: 15000,      // total budget across adsbdb + hexdb + image fetches
      maxEntries: 150,        // cached photos (the byte cap below is the real limit)
      maxNegativeEntries: 5000, // remembered "no photo" answers (tiny tombstones, kept apart from photos)
      concurrency: 6,         // photo resolutions running at once (each makes up to 3 outbound calls)
      maxQueue: 30,           // ... and waiting; more fail fast ('busy')
      maxCacheBytes: 60 * 1024 * 1024,
      hitTtlMs: 24 * HOUR,
      missTtlMs: 30 * MIN,
      errorTtlMs: 60 * 1000,  // transient upstream trouble: retry soon
    },

    geocode: {
      minGapMs: 1100,
      maxQueue: 10,           // distinct searches waiting for their 1.1 s slot, all clients together
      maxQueuePerClient: 3,   // ... of which one client may hold this many
      ttlMs: 24 * HOUR,
      timeoutMs: 8000,
      maxEntries: 2000,
    },

    rateLimit: {
      windowMs: MIN,
      maxClients: 50000,
      // Request counts per window, except two classes that count upstream COST so that one client
      // cannot spend the shared upstream budget with few, expensive requests:
      //   tiles   upstream tile calls actually started by this client (a 500 nm request = 7;
      //           cache hits and coalesced requests are free). A viewer polling a full 500 nm
      //           map every 5 s needs ~85, so 120 leaves headroom yet keeps a third of the
      //           global 180/min for everybody else.
      //   lookups adsbdb lookups actually started (cached callsigns are free).
      limits: { aircraft: 60, routes: 60, info: 120, photo: 240, geocode: 20, misc: 120, tiles: 120, lookups: 200 },
    },

    shutdownGraceMs: 5000,
  };
  return merge(base, overrides);
}

module.exports = { loadConfig, merge, DEFAULT_PHOTO_HOSTS, DEFAULT_USER_AGENT };
