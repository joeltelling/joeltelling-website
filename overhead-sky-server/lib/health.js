'use strict';

/** Tracks the outcome of the most recent call to each upstream, for /api/health. */
function createHealth(names, now = Date.now) {
  const state = new Map(names.map((n) => [n, { ok: null, lastOkAt: null, lastError: null }]));
  return {
    ok(name) {
      const s = state.get(name);
      if (s) Object.assign(s, { ok: true, lastOkAt: now(), lastError: null });
    },
    fail(name, message) {
      const s = state.get(name);
      if (s) Object.assign(s, { ok: false, lastError: String(message).slice(0, 80) });
    },
    snapshot() {
      return Object.fromEntries([...state].map(([k, v]) => [k, { ...v }]));
    },
  };
}

module.exports = { createHealth };
