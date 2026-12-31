'use strict';

const { UpstreamError } = require('./errors');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Semaphore-style limiter: `limit(fn)` runs `fn` once fewer than `max` tasks are active.
 *
 * Options:
 *   maxQueue  at most this many tasks may WAIT; more are rejected with UpstreamError('busy')
 *             (default: unbounded, as used for purely internal fan-out).
 *   Per call, `limit(fn, { signal })`: a task whose AbortSignal fired while it was still
 *   queued is dropped without running (rejects with UpstreamError('busy')) so work for
 *   clients that have gone away does not occupy upstream capacity.
 */
function createLimiter(max, { maxQueue = Infinity } = {}) {
  let active = 0;
  const queue = [];
  const pump = () => {
    while (active < max && queue.length) {
      const { fn, resolve, reject, signal } = queue.shift();
      if (signal && signal.aborted) {
        reject(new UpstreamError('busy'));
        continue;
      }
      active++;
      Promise.resolve()
        .then(fn)
        .then(resolve, reject)
        .finally(() => {
          active--;
          pump();
        });
    }
  };
  return (fn, { signal } = {}) =>
    new Promise((resolve, reject) => {
      if (active >= max && queue.length >= maxQueue) return reject(new UpstreamError('busy'));
      queue.push({ fn, resolve, reject, signal });
      pump();
    });
}

/**
 * Resolve with `promise`, or with `fallback` once `ms` elapsed (the promise keeps running,
 * its late result/rejection is ignored). Never rejects.
 */
function withDeadline(promise, ms, fallback) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      () => { clearTimeout(timer); resolve(fallback); },
    );
  });
}

/**
 * Wait for every promise, but for at most `ms` overall. Resolves (never rejects) to one outcome per promise, in order:
 *   { status: 'ok', value } | { status: 'error', error } | { status: 'pending' }   (still running when the time was up)
 * The promises keep running; their late results are ignored here (callers rely on the caches they fill).
 */
function settleWithin(promises, ms) {
  return new Promise((resolve) => {
    const out = promises.map(() => ({ status: 'pending' }));
    let left = promises.length;
    let timer = null;
    const finish = () => {
      clearTimeout(timer);
      resolve(out.map((o) => ({ ...o })));
    };
    if (left === 0) return finish();
    let done = false;
    promises.forEach((p, i) => {
      p.then(
        (value) => { out[i] = { status: 'ok', value }; },
        (error) => { out[i] = { status: 'error', error }; },
      ).then(() => {
        if (!done && --left === 0) { done = true; finish(); }
      });
    });
    timer = setTimeout(() => { done = true; finish(); }, ms);
  });
}

/**
 * Run `fn(item, index)` for every item with at most `limit` in flight.
 * Never rejects: resolves to `[{ok:true,value}|{ok:false,error}]` in input order.
 */
function mapLimit(items, limit, fn) {
  const run = createLimiter(limit);
  return Promise.all(
    items.map((item, i) =>
      run(() => fn(item, i)).then(
        (value) => ({ ok: true, value }),
        (error) => ({ ok: false, error }),
      ),
    ),
  );
}

module.exports = { sleep, createLimiter, mapLimit, withDeadline, settleWithin };
