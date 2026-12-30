'use strict';

/**
 * Per-client soft rate limit: a fixed window counter per (client, route class).
 * Intentionally simple — it exists to stop one browser tab (or script) from
 * hammering the shared upstream quota, not to be a security boundary.
 */
class RateLimiter {
  constructor({ windowMs, limits, maxClients = 50000, now = Date.now }) {
    this.windowMs = windowMs;
    this.limits = limits;
    this.maxClients = maxClients;
    this.now = now;
    this.hits = new Map(); // `${class}|${client}` -> { start, count }
    this.timer = setInterval(() => this.sweep(), windowMs);
    this.timer.unref();
  }

  /**
   * @param {number} [cost] units to charge (default 1). A request that would exceed the limit is
   *   rejected WITHOUT being charged, so a refused burst does not eat the remaining budget.
   * @returns {{ok:true}|{ok:false,retryAfterS:number}}
   */
  check(client, cls, cost = 1) {
    const limit = this.limits[cls] ?? this.limits.misc;
    const t = this.now();
    const key = `${cls}|${client}`;
    let h = this.hits.get(key);
    if (!h || t - h.start >= this.windowMs) {
      if (!h && this.hits.size >= this.maxClients) this.sweep();
      if (!h && this.hits.size >= this.maxClients) return { ok: true }; // fail open rather than grow without bound
      h = { start: t, count: 0 };
      this.hits.set(key, h);
    }
    if (h.count + cost > limit) {
      return { ok: false, retryAfterS: Math.max(1, Math.ceil((h.start + this.windowMs - t) / 1000)) };
    }
    h.count += cost;
    return { ok: true };
  }

  sweep() {
    const t = this.now();
    for (const [key, h] of this.hits) if (t - h.start >= this.windowMs) this.hits.delete(key);
  }

  close() {
    clearInterval(this.timer);
  }
}

module.exports = { RateLimiter };
