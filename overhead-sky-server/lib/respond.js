'use strict';

const zlib = require('node:zlib');
const { promisify } = require('node:util');

const gzip = promisify(zlib.gzip);

/** Spec §2 CSP: everything same-origin except map tiles; no inline scripts. */
const CSP =
  "default-src 'self'; img-src 'self' data: blob: https://*.tile.openstreetmap.org " +
  "https://*.basemaps.cartocdn.com https://server.arcgisonline.com; style-src 'self' 'unsafe-inline'; " +
  "script-src 'self'; connect-src 'self'";

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', CSP);
}

/** Send a JSON body (gzip-compressed when the client accepts it and the body is non-trivial). */
async function sendJson(req, res, status, payload, headers = {}) {
  let body = Buffer.from(JSON.stringify(payload));
  const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding', ...headers };
  if (body.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    body = await gzip(body, { level: 4 });
    h['Content-Encoding'] = 'gzip';
  }
  h['Content-Length'] = body.length;
  res.writeHead(status, h);
  res.end(req.method === 'HEAD' ? undefined : body);
}

function sendError(req, res, status, message, headers) {
  return sendJson(req, res, status, { error: message }, headers);
}

function sendText(req, res, status, text) {
  const body = Buffer.from(text);
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : body);
}

module.exports = { setSecurityHeaders, sendJson, sendError, sendText, CSP };
