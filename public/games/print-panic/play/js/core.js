/* Print Panic: deterministic core. Seeded RNG, microgame registry, run planner, geometry. No DOM. */
(function (g) {
  'use strict';
  const PP = (g.PP = g.PP || {});

  const CONFIG = {
    W: 360, // logical width; height flexes with the phone
    MIN_H: 600,
    MAX_H: 800,
    lives: 4,
    roundSize: 10, // nine microgames, then a boss
    speedAt: [4, 7], // slots in a round where the feed rate goes up
    tempoStep: 0.09,
    maxTempo: 1.8,
    maxLevel: 3,
    opening: ['load', 'supports', 'pop'],
  };

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
  const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  function pointSegDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len ? clamp(((px - ax) * dx + (py - ay) * dy) / len, 0, 1) : 0;
    return Math.hypot(px - ax - dx * t, py - ay - dy * t);
  }

  function segsCross(ax, ay, bx, by, cx, cy, dx, dy) {
    const side = (ox, oy, px, py, qx, qy) => (px - ox) * (qy - oy) - (py - oy) * (qx - ox);
    const d1 = side(cx, cy, dx, dy, ax, ay);
    const d2 = side(cx, cy, dx, dy, bx, by);
    const d3 = side(ax, ay, bx, by, cx, cy);
    const d4 = side(ax, ay, bx, by, dx, dy);
    return d1 * d2 < 0 && d3 * d4 < 0;
  }

  // Closest distance between two segments, so fast flicks never tunnel through thin things.
  function segDist(ax, ay, bx, by, cx, cy, dx, dy) {
    if (segsCross(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
    return Math.min(
      pointSegDist(ax, ay, cx, cy, dx, dy),
      pointSegDist(bx, by, cx, cy, dx, dy),
      pointSegDist(cx, cy, ax, ay, bx, by),
      pointSegDist(dx, dy, ax, ay, bx, by)
    );
  }

  /** Does the swipe a->b come within `pad` of the polyline [[x,y],...]? */
  function swipeHits(ax, ay, bx, by, pts, pad) {
    if (Math.hypot(bx - ax, by - ay) < 2) return false;
    for (let i = 1; i < pts.length; i++) {
      if (segDist(ax, ay, bx, by, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) <= pad) return true;
    }
    return false;
  }

  function hashSeed(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function makeRng(seed) {
    let a = (typeof seed === 'string' ? hashSeed(seed) : seed) >>> 0;
    const r = function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    r.range = (lo, hi) => lo + r() * (hi - lo);
    r.int = (n) => Math.floor(r() * n);
    r.sign = () => (r() < 0.5 ? -1 : 1);
    r.pick = (arr) => arr[r.int(arr.length)];
    r.shuffle = (arr) => {
      const out = arr.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = r.int(i + 1);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    };
    return r;
  }

  // ---- microgame registry ----------------------------------------------------
  const games = {};
  const order = [];
  function register(def) {
    games[def.id] = def;
    order.push(def.id);
  }
  const normalIds = () => order.filter((id) => !games[id].boss);
  const bossIds = () => order.filter((id) => games[id].boss);

  /** Seconds allowed for a job. Bosses keep their full length. */
  function timeLimit(def, tempo) {
    return def.boss ? def.time : def.time / Math.pow(tempo, 0.75);
  }

  // ---- run planner -----------------------------------------------------------
  function createRun(seed) {
    const rng = makeRng(seed);
    const openers = CONFIG.opening.filter((id) => games[id]);
    let bag = rng.shuffle(normalIds().filter((id) => openers.indexOf(id) < 0));
    let last = null;

    const run = {
      rng,
      n: 0,
      speedUps: 0,
      lives: CONFIG.lives,
      score: 0,
      streak: 0,
      bestStreak: 0,
      round: 0,

      next() {
        const n = ++run.n;
        const slot = ((n - 1) % CONFIG.roundSize) + 1;
        const round = Math.floor((n - 1) / CONFIG.roundSize);
        run.round = round;
        const events = [];
        if (slot === 1 && n > 1) events.push('level');
        if (CONFIG.speedAt.indexOf(slot) >= 0) {
          const before = tempoFor(run.speedUps);
          run.speedUps++;
          if (tempoFor(run.speedUps) > before) events.push('faster');
        }
        const boss = slot === CONFIG.roundSize;
        if (boss) events.push('boss');
        let id;
        if (boss) id = bossIds()[round % bossIds().length];
        else if (n <= openers.length) id = openers[n - 1];
        else id = draw();
        last = id;
        return { n, id, boss, round, slot, events, level: Math.min(CONFIG.maxLevel, round + 1), tempo: tempoFor(run.speedUps) };
      },

      /** Record the outcome. Returns true when a boss win refunded a spool. */
      resolve(plan, won) {
        if (won) {
          run.score++;
          run.streak++;
          run.bestStreak = Math.max(run.bestStreak, run.streak);
          if (plan.boss && run.lives < CONFIG.lives) {
            run.lives++;
            return true;
          }
        } else {
          run.lives--;
          run.streak = 0;
        }
        return false;
      },
    };

    // Pull from a shuffled bag, avoiding the same job or the same move twice running.
    function draw() {
      if (!bag.length) bag = rng.shuffle(normalIds());
      const move = last && games[last] ? games[last].move : null;
      let i = bag.findIndex((id) => id !== last && games[id].move !== move);
      if (i < 0) i = bag.findIndex((id) => id !== last);
      if (i < 0) i = 0;
      return bag.splice(i, 1)[0];
    }

    return run;
  }

  function tempoFor(speedUps) {
    return Math.min(CONFIG.maxTempo, 1 + CONFIG.tempoStep * speedUps);
  }

  PP.core = { CONFIG, TAU, clamp, lerp, dist, wrapAngle, pointSegDist, segDist, swipeHits, makeRng, hashSeed, createRun, tempoFor, timeLimit };
  PP.games = games;
  PP.gameOrder = order;
  PP.register = register;
})(typeof window !== 'undefined' ? window : globalThis);
