'use strict';

const path = require('node:path');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

/** Hosts an aircraft photo may be fetched from (https only). `*.x.y` matches sub-domains of x.y. */
const DEFAULT_PHOTO_HOSTS = [
  'image.airport-data.com',
  'airport-data.com',
  'www.airport-data.com',
  '*.planespotters.net',
];
/** Only allowed while the hexdb fallback is switched on (HEXDB_ENABLED=1). */
const HEXDB_PHOTO_HOST = 'hexdb.io';

function parseBoolEnv(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(value).trim());
}

const DEFAULT_USER_AGENT = 'OverheadSky/1.0 (open-source hobby flight viewer)';

function parseIntEnv(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 65535 ? n : fallback;
}

const API_KEY_MAX = 200;

/**
 * adsb.lol API key from ADSBLOL_KEY (alias ADSBLOL_API_KEY). Returns { key, invalid }:
 * key = null when unset or unusable; invalid = true when something was set but is unusable (visible ASCII only,
 * 1..200 chars: no CR/LF or other control characters, no spaces, no non-ASCII). The value is never echoed anywhere.
 */
function readApiKey(env) {
  // Surrounding whitespace (a pasted trailing newline or space) is trimmed; anything odd INSIDE the value still invalidates it.
  const raw = [env.ADSBLOL_KEY, env.ADSBLOL_API_KEY].map((v) => (typeof v === 'string' ? v.trim() : v)).find((v) => v !== undefined && v !== '');
  if (raw === undefined) return { key: null, invalid: false };
  const ok = typeof raw === 'string' && raw.length <= API_KEY_MAX && /^[\x21-\x7e]+$/.test(raw);
  return ok ? { key: raw, invalid: false } : { key: null, invalid: true };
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
  // hexdb.io (photo fallback) is OFF: its 2026-11-30 terms need a paid plan for a public-facing app. The code stays so
  // it can be switched back on with HEXDB_ENABLED=1 once that is settled (see docs/DATA-SOURCES-AND-LIMITS.md).
  const hexdbEnabled = parseBoolEnv(env.HEXDB_ENABLED, false);
  // OpenSky is OFF: its rules (2026-12) allow API use by a public hobby app only if the owner also feeds OpenSky with an
  // ADS-B receiver, and it will not whitelist cloud servers. Switch on with OPENSKY_ENABLED=1 once a feeder is running.
  const openskyEnabled = parseBoolEnv(env.OPENSKY_ENABLED, false);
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
      vrs: stripSlash(env.VRS_BASE || 'https://vrs-standing-data.adsb.lol'),
      hexdb: stripSlash(env.HEXDB_BASE || 'https://hexdb.io'),
      nominatim: stripSlash(env.NOMINATIM_BASE || 'https://nominatim.openstreetmap.org'),
    },

    // adsb.lol API key (header "x-api-key", sent to the adsb.lol host ONLY). readKey() looks at the environment on every
    // call (nothing is stored in this object, so the key cannot leak through it); lib/upstreams.js does the rest.
    adsblol: {
      readKey: () => readApiKey(env),
      rejectedRetryMs: 15 * MIN,    // 401/403 for the key: go keyless for this long, then try the key again
      exhaustedMinS: HOUR / 1000,   // a 429 whose Retry-After is at least this long means the daily quota is used up
      exhaustedMaxMs: 48 * HOUR,    // ... and we never believe a pause longer than this
      // The key's own limits are 20 calls / 30 s, 120 / minute, 300 / hour and 1000 / day for the WHOLE app, tile calls
      // included. Every call made WITH the key is counted against these (smaller) numbers; when a window is full adsb.lol is
      // skipped for that call and adsb.fi answers instead, so no mix of viewers or one hostile client can spend the key
      // and push everybody else to adsb.fi for the rest of the hour. The margin (80 %) covers other users of the key, a
      // second server instance (the budget is per process: a serverless deployment has one per instance) and clock drift.
      // Not applied without a key. `wideShare`: the 7 tile calls of a zoomed-out view (> 250 nm) may only use this share
      // of the hourly and daily budget; the rest is kept for close-up views, which are what the app is for.
      budget: {
        windows: [
          { ms: 30 * 1000, max: 16 },
          { ms: MIN, max: 90 },
          { ms: HOUR, max: 240 },
          { ms: 24 * HOUR, max: 800 },
        ],
        wideShare: 0.4,
      },
    },

    upstreamTimeoutMs: 6000,

    aircraft: {
      openskyEnabled,        // OPENSKY_ENABLED=1: add OpenSky as the last fail-over source (default OFF, no requests are made)
      defaultRadiusNm: 100,
      maxRadiusNm: 500,
      minRadiusNm: 1,
      tileMaxNm: 250,        // upstream point queries are capped at this radius
      tileConcurrency: 3,
      // The circle is snapped to the shared grid / radius ladder of public/canon.js (0.05 degree centre, ladder 25..500 nm).
      // ttlMs is how long ONE upstream answer is served: the memory cache keeps it this long, and a canonical request's
      // response tells the CDN "s-maxage = what is left of it" (lib/api.js), so the two layers never add up. 15 s follows
      // from the adsb.lol key limits (300 calls/hour: one watched cell must not be refreshed more than once per 12 s) and
      // from the measured cost of old data (docs/DATA-SOURCES-AND-LIMITS.md). The client polls every 10 s (public/fleet.js).
      ttlMs: 15000,
      // A zoomed-out view (> 250 nm: the 280, 400 and 500 nm rungs) is fetched as 7 tile calls, so refreshing it as often as a
      // close-up one would cost 7 times as much (about 20 calls a minute for ONE viewer, against 3 for a close-up). Its answer
      // therefore lives 4 times longer, in the memory cache AND as the CDN's s-maxage (the page's "delayed" mark follows:
      // Fleet.WIDE_DATA_TTL_S). On a map that shows half a continent a plane that is 1 minute old is a few pixels off.
      wideTtlMs: 60000,
      widePartialTtlMs: 30000, // a partial wide answer (some of the 7 tiles failed) is retried after this long, not after 2.5 s
      emptyTtlMs: 12000,     // an EMPTY answer is kept (and cached by the CDN) a little shorter, but never under 12 s
      partialTtlMs: 2500,    // a partial answer (some tiles failed) is retried soon and never reaches the CDN
      cdnSwrS: 0,            // stale-while-revalidate for the CDN: 0, with a poll interval near s-maxage it would leave the client a poll behind
      staleMs: 30000,        // how long an expired entry may still be served (stale:true, no-store) when all upstreams fail
      cooldownMs: 10000,     // an upstream that just failed is tried last for this long
      deadlineMs: 15000,     // overall budget for one (possibly tiled) upstream fetch
      maxEntries: 64,
      maxPerTile: 10000,     // records accepted from ONE upstream answer (real 250 nm answers: a few thousand)
      maxTotal: 15000,       // records kept after merging all tiles
      maxBytes: 8 * 1024 * 1024, // upstream body cap for aircraft queries (real ones are ~1-2 MB)
      maxInflightPerClient: 2, // concurrent upstream fetches one client may have started
      // "Empty means ask again": a healthy source that returns ZERO aircraft is asked about with ONE more source.
      emptyRetry: true,
      emptyCellDeg: 2,             // "primary is empty here" is remembered per cell of this size ...
      emptyCellTtlMs: 10 * MIN,    // ... for this long (then the primary is probed again)
      emptyAllTtlMs: 60 * 1000,    // two sources both empty: a real empty sky, do not ask twice for this long
      emptyRetryMaxWaitMs: 800,    // the optional extra call waits at most this long for a throttle (else it is skipped)
      emptyMemoryMax: 2000,        // bound of each of the two memories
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
      ratePerS: 5,           // global ceiling of upstream lookups (all clients together); adsbdb's own limit is 512/min/IP
      burst: 10,
      maxWaitMs: 8000,       // longest a lookup may wait for its rate slot before it fails fast
      timeoutMs: 4000,       // per-lookup deadline (headers + body)
    },
    // VRS "standing data" (CC0, mirrored on a CDN by adsb.lol): one small static JSON file per callsign.
    vrs: {
      concurrency: 8,
      maxEntries: 5000,
      maxQueue: 200,
      ratePerS: 20,          // a CDN-served static file; far above real use (tens per minute), still bounded
      burst: 40,
      maxWaitMs: 8000,
      timeoutMs: 4000,
    },
    // Upstream trouble handling shared by both route providers: a 429 (or 503 with Retry-After) pauses that
    // provider for Retry-After seconds clamped to [min, max]; nothing is cached while it is paused.
    cooldown: { minMs: 15 * 1000, maxMs: 5 * MIN },
    // deadlineMs: /api/routes answers after this long with what it has; callsigns still being resolved are listed in
    // pending[] and keep running in the background, so the next poll finds them cached.
    // hitTtlMs: a resolved route (either provider). missTtlMs: "this provider has no entry" (final for the day).
    routes: { maxCallsigns: 40, hitTtlMs: 6 * HOUR, missTtlMs: HOUR, deadlineMs: 3000 },
    info: { hitTtlMs: 24 * HOUR, missTtlMs: HOUR },

    photo: {
      hexdbEnabled,           // HEXDB_ENABLED=1: also try hexdb.io when adsbdb has no photo (default OFF, no requests are made)
      allowHosts: hexdbEnabled ? [...DEFAULT_PHOTO_HOSTS, HEXDB_PHOTO_HOST] : DEFAULT_PHOTO_HOSTS,
      allowHttp: false,       // tests only: permit http:// image URLs
      maxBytes: 3 * 1024 * 1024,
      maxRedirects: 2,
      timeoutMs: 6000,
      deadlineMs: 15000,      // total budget across adsbdb (+ hexdb when enabled) + image fetches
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
      //   fetches  upstream fetches started by this client, whatever their size: a request for a cell nobody has asked for
      //           in the last 15 s. A viewer that stays put starts about 6 a minute (2 cells, 10 s poll against a 15 s answer),
      //           one that pans around a little more; a script that walks through distinct cells to drain the shared key gets
      //           429 after 20 a minute (cache hits and requests joining a fetch are free). Per server instance.
      limits: { aircraft: 60, routes: 60, info: 120, photo: 240, geocode: 20, misc: 120, tiles: 120, fetches: 20, lookups: 200 },
    },

    shutdownGraceMs: 5000,
  };
  return merge(base, overrides);
}

module.exports = { loadConfig, merge, readApiKey, API_KEY_MAX, parseBoolEnv, DEFAULT_PHOTO_HOSTS, HEXDB_PHOTO_HOST, DEFAULT_USER_AGENT };
