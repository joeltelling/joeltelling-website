'use strict';

/**
 * Overhead Sky server: static files from public/ plus the /api/* JSON endpoints
 * (see SPEC.md §2). Zero runtime dependencies; start with `node server.js`.
 *
 * Env: PORT (8787), HOST (0.0.0.0), PUBLIC_DIR (./public), TRUST_PROXY=1,
 *      ADSBLOL_BASE / ADSBFI_BASE / OPENSKY_BASE / ADSBDB_BASE / VRS_BASE / HEXDB_BASE / NOMINATIM_BASE,
 *      HEXDB_ENABLED=1 (re-enable the hexdb.io photo fallback; OFF by default),
 *      ADSBLOL_KEY / ADSBLOL_API_KEY (optional adsb.lol API key, sent as "x-api-key" to adsb.lol only; a secret).
 */

const http = require('node:http');
const { loadConfig } = require('./lib/config');
const { HttpError } = require('./lib/errors');
const { createHttp } = require('./lib/http');
const { createHealth } = require('./lib/health');
const { createAircraftUpstreams } = require('./lib/upstreams');
const { createAircraftService } = require('./lib/aircraft');
const { createAdsbdb } = require('./lib/adsbdb');
const { createVrs } = require('./lib/vrs');
const { createRouteService } = require('./lib/routes');
const { createPhotoService } = require('./lib/photo');
const { createGeocoder } = require('./lib/geocode');
const { createApi } = require('./lib/api');
const { RateLimiter } = require('./lib/ratelimit');
const { createStatic } = require('./lib/static');
const { setSecurityHeaders, sendJson, sendError, sendText } = require('./lib/respond');

/** Split a request target into its raw (still encoded) path and query string. */
function splitTarget(target) {
  let t = target;
  if (!t.startsWith('/')) {
    // absolute-form ("GET http://host/path"): keep only path + query
    try {
      const u = new URL(t);
      t = u.pathname + u.search;
    } catch {
      return null;
    }
  }
  const hash = t.indexOf('#');
  if (hash >= 0) t = t.slice(0, hash);
  const q = t.indexOf('?');
  return q >= 0 ? { rawPath: t.slice(0, q), search: t.slice(q) } : { rawPath: t, search: '' };
}

/**
 * Build the application. Nothing listens until `listen()` is called.
 * @param {object} [overrides] config overrides (tests); defaults come from env, see lib/config.js
 */
function createApp(overrides = {}) {
  const config = loadConfig(process.env, overrides);
  const log = config.log;
  const startedAt = Date.now();

  const httpClient = createHttp({ userAgent: config.userAgent, defaultTimeoutMs: config.upstreamTimeoutMs });
  const limiter = new RateLimiter(config.rateLimit);
  const health = createHealth(['adsb.lol', 'adsb.fi', ...(config.aircraft.openskyEnabled ? ['opensky'] : []), 'adsbdb', 'vrs', ...(config.photo.hexdbEnabled ? ['hexdb'] : []), 'nominatim']);
  const aircraft = createAircraftService({
    config,
    upstreams: createAircraftUpstreams({ config, http: httpClient }),
    health,
    limiter, // per-client tile budget
    log,
  });
  const adsbdb = createAdsbdb({ config, http: httpClient, health });
  const vrs = createVrs({ config, http: httpClient, health });
  const routeService = createRouteService({ vrs, adsbdb });
  const photo = createPhotoService({ config, http: httpClient, adsbdb, health });
  const geocoder = createGeocoder({ config, http: httpClient, health });
  const api = createApi({ config, aircraft, adsbdb, routeService, photo, geocoder, health, limiter, startedAt });
  const serveStatic = createStatic({ root: config.publicDir });

  // [path pattern, rate-limit class, handler]
  const routes = [
    [/^\/api\/health$/, 'misc', api.health],
    [/^\/api\/aircraft$/, 'aircraft', api.aircraft],
    [/^\/api\/routes$/, 'routes', api.routes],
    [/^\/api\/aircraft-info\/([^/]+)$/, 'info', api.aircraftInfo],
    [/^\/api\/photo\/([^/]+)$/, 'photo', api.photo],
    [/^\/api\/geocode$/, 'geocode', api.geocode],
  ];

  /**
   * Rate-limit key of the caller. X-Forwarded-For is attacker-controlled unless a trusted
   * reverse proxy appends to it, so it is ignored by default (TRUST_PROXY=1 to enable) and then
   * only its LAST entry (the one our proxy added, not what the client claimed) is used.
   */
  function clientKey(req) {
    if (config.trustProxy) {
      const xff = req.headers['x-forwarded-for'];
      if (typeof xff === 'string' && xff) return xff.split(',').pop().trim();
    }
    return req.socket.remoteAddress || 'unknown';
  }

  async function handleApi(req, res, rawPath, search) {
    for (const [re, cls, handler] of routes) {
      const m = re.exec(rawPath);
      if (!m) continue;
      const limit = limiter.check(clientKey(req), cls);
      if (!limit.ok) return sendError(req, res, 429, 'Too many requests', { 'Retry-After': String(limit.retryAfterS) });
      const url = new URL(`http://localhost${rawPath}${search}`);
      // Fires if the client goes away before we answered, so queued upstream work can be dropped.
      const gone = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) gone.abort();
      });
      let result;
      try {
        result = await handler({ req, url, params: m.slice(1), client: clientKey(req), signal: gone.signal });
      } catch (err) {
        if (err instanceof HttpError) return sendError(req, res, err.status, err.message, err.headers || undefined);
        throw err;
      }
      if (result.raw) {
        res.writeHead(200, { ...result.headers, 'Content-Length': result.raw.length });
        return res.end(req.method === 'HEAD' ? undefined : result.raw);
      }
      return sendJson(req, res, result.status || 200, result.body, result.headers);
    }
    return sendError(req, res, 404, 'Not found');
  }

  async function onRequest(req, res) {
    setSecurityHeaders(res);
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return await sendError(req, res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
      }
      const target = splitTarget(req.url || '/');
      if (!target) return await sendError(req, res, 400, 'Bad request');
      const { rawPath, search } = target;
      if (rawPath === '/api' || rawPath.startsWith('/api/')) return await handleApi(req, res, rawPath, search);
      return await serveStatic(req, res, rawPath);
    } catch (err) {
      log(`[error] ${req.method} request failed: ${err && err.message}`);
      if (!res.headersSent) sendError(req, res, 500, 'Internal server error').catch(() => res.destroy());
      else res.destroy();
    }
  }

  const server = http.createServer(onRequest);
  server.requestTimeout = 30000;
  server.keepAliveTimeout = 5000;

  function listen() {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => {
        server.off('error', reject);
        resolve(server.address());
      });
    });
  }

  /** Stop accepting, let in-flight requests finish (up to the grace period), release timers. */
  function close() {
    return new Promise((resolve) => {
      const force = setTimeout(() => server.closeAllConnections(), config.shutdownGraceMs);
      server.close(() => {
        clearTimeout(force);
        resolve();
      });
      server.closeIdleConnections();
      aircraft.close();
      adsbdb.close();
      vrs.close();
      photo.close();
      geocoder.close();
      limiter.close();
    });
  }

  // `onRequest` is exposed so the app can also run as a serverless function (see scripts/sync-to-site.mjs).
  return { server, config, listen, close, onRequest };
}

/** URLs a person can open: localhost first, then this machine's LAN addresses when listening on all interfaces. */
function startupUrls(addr) {
  const urls = [`http://localhost:${addr.port}/`];
  const wildcard = addr.address === '0.0.0.0' || addr.address === '::';
  if (!wildcard) {
    if (addr.address !== '127.0.0.1' && addr.address !== '::1') urls[0] = `http://${addr.address}:${addr.port}/`;
    return urls;
  }
  for (const list of Object.values(require('node:os').networkInterfaces())) {
    for (const nic of list || []) {
      if (nic.family === 'IPv4' && !nic.internal) urls.push(`http://${nic.address}:${addr.port}/`);
    }
  }
  return urls;
}

async function main() {
  const app = createApp();
  let addr;
  try {
    addr = await app.listen();
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      console.error(`Port ${app.config.port} is already in use. Pick another one, e.g.  PORT=8815 npm start`);
    } else {
      console.error(`Failed to start: ${err && err.message}`);
    }
    process.exit(1);
  }
  const urls = startupUrls(addr);
  console.log(`\nOverhead Sky is running. Open it in your browser:\n`);
  console.log(`  ${urls[0]}`);
  for (const u of urls.slice(1)) console.log(`  ${u}   (other devices on your network)`);
  console.log(`\nNote: "Use my location" needs HTTPS or localhost; on a phone, put the app behind HTTPS`);
  console.log(`(for example with \`tailscale serve\`). Press Ctrl+C to stop.\n`);

  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal} received, shutting down`);
    app.close().then(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  // A bug must not take the whole viewer down: log and carry on.
  process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err && err.message));
}

if (false) { // generated copy: never self-start (see scripts/sync-to-site.mjs)
  main().catch((err) => {
    console.error(`Failed to start: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { createApp, splitTarget };
