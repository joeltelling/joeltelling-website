'use strict';

const { UpstreamError } = require('./errors');
const { sleep } = require('./util');

/**
 * Token bucket that *reserves* slots: every caller of acquire() takes a token
 * immediately (the balance may go negative) and sleeps until its slot is due.
 * That keeps waiting callers in FIFO order without a explicit queue.
 */
class TokenBucket {
  constructor(ratePerS, burst, now = Date.now) {
    this.rate = ratePerS;
    this.burst = burst;
    this.tokens = burst;
    this.now = now;
    this.last = now();
  }

  /** Resolve when a slot is available; reject with kind 'busy' if that would take > maxWaitMs. */
  async acquire(maxWaitMs = Infinity) {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.last) / 1000) * this.rate);
    this.last = t;
    const waitMs = this.tokens >= 1 ? 0 : ((1 - this.tokens) / this.rate) * 1000;
    if (waitMs > maxWaitMs) throw new UpstreamError('busy');
    this.tokens -= 1;
    if (waitMs > 0) await sleep(waitMs);
  }
}

/**
 * Sliding-window call budget: "at most `max` calls in any `ms` window", for several windows at once (the adsb.lol key
 * allows 20 per 30 s, 120 per minute, 300 per hour and 1000 per day; we stay under every one of them with a margin).
 * It NEVER waits: tryTake() answers at once, and a caller that is refused goes to another source.
 *
 * `lowShare` (0..1] is for low-priority calls (the 7 tile calls of a zoomed-out view): they may only be taken while the
 * windows of `lowFromMs` and longer are less than that share used, so a wide view can never starve close-up views of the
 * hourly / daily budget. The short windows (burst protection) apply to everybody in full.
 * In-memory and per process: a serverless deployment has one budget per instance (see README).
 */
class WindowBudget {
  constructor(windows, { now = Date.now, lowShare = 1, lowFromMs = 3600000 } = {}) {
    this.windows = windows.map((w) => ({ ms: w.ms, max: w.max })).sort((a, b) => a.ms - b.ms);
    this.horizon = this.windows.length ? this.windows[this.windows.length - 1].ms : 0;
    this.now = now;
    this.lowShare = lowShare;
    this.lowFromMs = lowFromMs;
    this.log = []; // epoch ms of every call taken, ascending, only as far back as the longest window
  }

  _trim(t) {
    let i = 0;
    while (i < this.log.length && this.log[i] <= t - this.horizon) i++;
    if (i > 0) this.log.splice(0, i);
  }

  /** Calls taken in the last `ms` milliseconds. */
  used(ms) {
    const t = this.now();
    this._trim(t);
    let n = 0;
    for (let i = this.log.length - 1; i >= 0 && this.log[i] > t - ms; i--) n++;
    return n;
  }

  /** Take one call if every window has room. Returns false (and takes nothing) otherwise. */
  tryTake({ low = false } = {}) {
    const t = this.now();
    this._trim(t);
    for (const w of this.windows) {
      const max = low && w.ms >= this.lowFromMs ? w.max * this.lowShare : w.max;
      if (this.used(w.ms) + 1 > max) return false;
    }
    this.log.push(t);
    return true;
  }
}

/**
 * Serialises tasks and guarantees at least `minGapMs` between the *starts* of two
 * consecutive tasks (Nominatim's usage policy: max 1 request/second).
 * At most `maxQueue` tasks may be waiting; more are rejected with kind 'busy'. With an `owner`
 * given to run(), one owner may hold at most `maxPerOwner` of those places, so a single client
 * cannot fill the queue and make everybody else wait (or be refused).
 */
class SpacedQueue {
  constructor({ minGapMs, maxQueue = 20, maxPerOwner = Infinity, now = Date.now }) {
    this.minGapMs = minGapMs;
    this.maxQueue = maxQueue;
    this.maxPerOwner = maxPerOwner;
    this.now = now;
    this.waiting = 0;
    this.waitingByOwner = new Map();
    this.lastStart = -Infinity;
    this.tail = Promise.resolve();
  }

  run(fn, owner) {
    const mine = owner === undefined ? 0 : this.waitingByOwner.get(owner) || 0;
    if (this.waiting >= this.maxQueue || mine >= this.maxPerOwner) return Promise.reject(new UpstreamError('busy'));
    this.waiting++;
    if (owner !== undefined) this.waitingByOwner.set(owner, mine + 1);
    const task = this.tail.then(async () => {
      const wait = this.lastStart + this.minGapMs - this.now();
      if (wait > 0) await sleep(wait);
      this.lastStart = this.now();
      this.waiting--;
      if (owner !== undefined) {
        const left = (this.waitingByOwner.get(owner) || 1) - 1;
        if (left > 0) this.waitingByOwner.set(owner, left);
        else this.waitingByOwner.delete(owner);
      }
      return fn();
    });
    this.tail = task.catch(() => {});
    return task;
  }
}

/**
 * A provider-wide pause after the upstream asked us to back off (HTTP 429, or 503 with Retry-After).
 * trip(retryAfterMs) pauses for that long, clamped to [minMs, maxMs]; remainingMs() says how long is left.
 */
class Cooldown {
  constructor({ minMs = 15000, maxMs = 300000 } = {}, now = Date.now) {
    this.minMs = minMs;
    this.maxMs = maxMs;
    this.now = now;
    this.until = 0;
  }

  trip(retryAfterMs = 0) {
    const ms = Math.min(this.maxMs, Math.max(this.minMs, retryAfterMs || 0));
    this.until = Math.max(this.until, this.now() + ms);
    return ms;
  }

  remainingMs() {
    return Math.max(0, this.until - this.now());
  }
}

module.exports = { TokenBucket, WindowBudget, SpacedQueue, Cooldown };
