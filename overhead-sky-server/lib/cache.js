'use strict';

/**
 * Async read-through cache with request coalescing and optional stale-serving.
 *
 *   const { value, fetchedAt, stale } = await cache.get(key, async () => ({ value, ttlMs }));
 *
 * - While an entry is fresh it is returned without calling the loader.
 * - Concurrent get()s for the same key share ONE loader call (coalescing).
 * - The loader decides the TTL per result (so a miss can be cached shorter than a hit);
 *   ttlMs <= 0 means "do not cache".
 * - If the loader throws and an expired entry is still within `retainMs`, that entry is
 *   returned with stale:true instead of the error. Errors are never cached.
 * - Bounded by entry count and (optionally) total bytes; least-recently-used goes first.
 */
class AsyncCache {
  constructor({ maxEntries = 1000, maxBytes = Infinity, sizeOf = () => 1, retainMs = 0, now = Date.now } = {}) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.sizeOf = sizeOf;
    this.retainMs = retainMs;
    this.now = now;
    this.map = new Map(); // key -> { value, fetchedAt, expires, dropAt, size }
    this.inflight = new Map();
    this.bytes = 0;
    // Housekeeping so expired entries do not sit in memory until evicted by size.
    this.timer = setInterval(() => this.sweep(), 30000);
    this.timer.unref();
  }

  get size() {
    return this.map.size;
  }

  /** True if get(key, loader) would have to call the loader (nothing fresh cached, nothing in flight). */
  needsLoad(key) {
    const entry = this.map.get(key);
    return !(entry && this.now() < entry.expires) && !this.inflight.has(key);
  }

  /** The fresh cached entry as { value, fetchedAt } (a cached null is a real answer), or null if there is none. Never loads. */
  peek(key) {
    const entry = this.map.get(key);
    return entry && this.now() < entry.expires ? { value: entry.value, fetchedAt: entry.fetchedAt } : null;
  }

  async get(key, loader) {
    const entry = this.map.get(key);
    const t = this.now();
    if (entry && t < entry.expires) {
      // refresh LRU position
      this.map.delete(key);
      this.map.set(key, entry);
      return { value: entry.value, fetchedAt: entry.fetchedAt, stale: false };
    }
    let pending = this.inflight.get(key);
    if (!pending) {
      pending = this._load(key, loader, entry);
      this.inflight.set(key, pending);
      // Note: _load never rejects the *map cleanup*, but may reject to callers.
      const cleanup = () => this.inflight.delete(key);
      pending.then(cleanup, cleanup);
    }
    return pending;
  }

  async _load(key, loader, previous) {
    try {
      const { value, ttlMs } = await loader();
      const fetchedAt = this.now();
      if (ttlMs > 0) this._store(key, value, fetchedAt, ttlMs);
      return { value, fetchedAt, stale: false };
    } catch (err) {
      if (previous && this.now() < previous.dropAt) {
        return { value: previous.value, fetchedAt: previous.fetchedAt, stale: true };
      }
      throw err;
    }
  }

  _store(key, value, fetchedAt, ttlMs) {
    const old = this.map.get(key);
    if (old) {
      this.bytes -= old.size;
      this.map.delete(key);
    }
    const size = this.sizeOf(value);
    this.map.set(key, { value, fetchedAt, expires: fetchedAt + ttlMs, dropAt: fetchedAt + ttlMs + this.retainMs, size });
    this.bytes += size;
    while (this.map.size > this.maxEntries || this.bytes > this.maxBytes) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined || (oldest === key && this.map.size === 1)) break;
      this.bytes -= this.map.get(oldest).size;
      this.map.delete(oldest);
    }
  }

  sweep() {
    const t = this.now();
    for (const [key, e] of this.map) {
      if (t >= e.dropAt) {
        this.bytes -= e.size;
        this.map.delete(key);
      }
    }
  }

  close() {
    clearInterval(this.timer);
  }
}

module.exports = { AsyncCache };
