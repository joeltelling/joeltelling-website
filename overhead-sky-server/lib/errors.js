'use strict';

/**
 * Error raised for any failure while talking to an upstream service.
 *
 * `message` is deliberately a short, sanitised token ("timeout", "status 503",
 * "parse", ...) — it is safe to expose through /api/health and logs, and never
 * contains upstream bodies, URLs or anything derived from client input.
 *
 * 'busy' = a shared capacity limit of ours was hit; 'limited' = this client's own budget is used up
 * (retryAfterMs says when to retry).
 * kind: 'timeout' | 'network' | 'status' | 'parse' | 'size' | 'busy' | 'limited' | 'unavailable'
 */
class UpstreamError extends Error {
  constructor(kind, status = 0, retryAfterMs = 0) {
    super(status ? `${kind} ${status}` : kind);
    this.name = 'UpstreamError';
    this.kind = kind;
    this.status = status;
    this.retryAfterMs = retryAfterMs; // from a Retry-After header (429/503), 0 if absent
  }
}

/** Error carrying an HTTP status and a client-safe message (used for validation failures). */
class HttpError extends Error {
  constructor(status, message, headers) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.headers = headers || null;
  }
}

module.exports = { UpstreamError, HttpError };
