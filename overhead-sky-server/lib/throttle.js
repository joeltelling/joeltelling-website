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

module.exports = { TokenBucket, SpacedQueue, Cooldown };
