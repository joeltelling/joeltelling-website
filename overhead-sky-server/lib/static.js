'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { sendText } = require('./respond');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

/**
 * Resolve a raw (still percent-encoded) URL path to a file inside `root`.
 * @returns {{status:number}|{file:string}} status 400/403/404 on refusal.
 *
 * Defence in depth against traversal:
 *  1. decode once, reject malformed escapes, NUL bytes and backslashes;
 *  2. split on "/" AFTER decoding (so %2e%2e%2f is seen as ".."), refuse "." / ".." (403)
 *     and any dotfile segment (404);
 *  3. the joined path must stay inside root lexically AND after realpath (symlink escape).
 */
async function resolveStaticPath(root, rawPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return { status: 400 };
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return { status: 400 };
  const segments = decoded.split('/').filter((s) => s !== '');
  for (const seg of segments) {
    if (seg === '.' || seg === '..') return { status: 403 };
    if (seg.startsWith('.')) return { status: 404 };
  }
  let target = path.join(root, ...segments);
  if (target !== root && !target.startsWith(root + path.sep)) return { status: 403 };

  try {
    let st = await fsp.stat(target);
    if (st.isDirectory()) {
      target = path.join(target, 'index.html');
      st = await fsp.stat(target);
    }
    if (!st.isFile()) return { status: 404 };
    const real = await fsp.realpath(target);
    const realRoot = await fsp.realpath(root);
    if (!real.startsWith(realRoot + path.sep)) return { status: 403 };
    return { file: real, stat: st };
  } catch {
    return { status: 404 };
  }
}

function cacheControlFor(urlPath, ext) {
  if (urlPath.startsWith('/vendor/')) return 'public, max-age=86400';
  if (ext === '.html' || ext === '.js' || ext === '.mjs' || ext === '.css') return 'no-cache';
  return 'public, max-age=3600';
}

/** Static file handler for GET/HEAD. `rawPath` is the request path without the query string. */
function createStatic({ root }) {
  const rootDir = path.resolve(root);
  return async function serveStatic(req, res, rawPath) {
    const r = await resolveStaticPath(rootDir, rawPath);
    if (!r.file) {
      return sendText(req, res, r.status, r.status === 400 ? 'Bad request' : r.status === 403 ? 'Forbidden' : 'Not found');
    }
    const ext = path.extname(r.file).toLowerCase();
    const etag = `W/"${r.stat.size.toString(16)}-${Math.floor(r.stat.mtimeMs).toString(16)}"`;
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cacheControlFor(rawPath, ext),
      'Last-Modified': r.stat.mtime.toUTCString(),
      ETag: etag,
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    headers['Content-Length'] = r.stat.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(r.file);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  };
}

module.exports = { createStatic, resolveStaticPath };
