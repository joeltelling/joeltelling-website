'use strict';

const { UpstreamError } = require('./errors');
const { isOk, statusError } = require('./http');
const { createLimiter } = require('./util');
const { TokenBucket, Cooldown } = require('./throttle');

/**
 * One polite route-data upstream (adsbdb, VRS standing data): a global rate ceiling (token bucket), a bounded
 * queue, concurrency cap, per-call deadline, a cool-down after the upstream said "slow down", and health reporting.
 *
 *   provider.getJson(url, { signal }) -> parsed JSON body, or null for "the upstream does not know it" (404 / 400)
 *   throws UpstreamError for everything else; errors are never cached by callers.
 *
 * 'busy' = our own overload or an active cool-down (says nothing about the upstream's health).
 */
function createProvider({ name, cfg, cooldown, http, health, now = Date.now }) {
  const limit = createLimiter(cfg.concurrency, { maxQueue: cfg.maxQueue });
  const bucket = new TokenBucket(cfg.ratePerS, cfg.burst, now);
  const pause = new Cooldown(cooldown, now);

  /** Retry-After in seconds form -> ms (0 if absent or an HTTP date). */
  function retryAfterMs(res) {
    const secs = Number(res.headers && res.headers.get('retry-after'));
    return Number.isFinite(secs) && secs > 0 ? secs * 1000 : 0;
  }

  async function getJson(url, { signal } = {}) {
    const paused = pause.remainingMs();
    if (paused > 0) throw new UpstreamError('busy', 0, paused);
    let res;
    try {
      await bucket.acquire(cfg.maxWaitMs); // reserve a rate slot first: FIFO, fails fast when overloaded
      res = await limit(() => {
        // a 429 may have tripped the pause while this call waited in the queue: do not fire it at an upstream that just said "slow down"
        const wait = pause.remainingMs();
        if (wait > 0) throw new UpstreamError('busy', 0, wait);
        return http.getJson(url, { timeoutMs: cfg.timeoutMs, maxBytes: 256 * 1024 });
      }, { signal });
    } catch (err) {
      if (err.kind !== 'busy') health.fail(name, err.message); // our own overload says nothing about the upstream
      throw err;
    }
    const { status, json } = res;
    if (status === 404 || status === 400) {
      health.ok(name); // a clean "unknown" is a healthy answer
      return null;
    }
    if (!isOk(status)) {
      health.fail(name, `status ${status}`);
      if (status === 429 || (status === 503 && retryAfterMs(res) > 0)) pause.trip(retryAfterMs(res));
      throw statusError(res);
    }
    health.ok(name);
    return json;
  }

  return { getJson, cooldownMs: () => pause.remainingMs() };
}

module.exports = { createProvider };
