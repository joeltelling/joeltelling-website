/* Print Panic: deterministic core. Seeded RNG, microgame registry, run planner, geometry. No DOM. */
(function (g) {
  'use strict';
  const PP = (g.PP = g.PP || {});

  const CONFIG = {
    W: 360, // logical width; height flexes with the phone
    MIN_H: 600,
    MAX_H: 800,
    roundSize: 8, // seven microgames, then a boss
    maxLevel: 3,
    opening: ['load', 'supports', 'pop'],
    heatTime: 0.28, // share of the fuse and reaction windows that full heat takes away
    heatTol: 0.3, // share of the sweet spots that full heat takes away
    twistRamp: 0.012, // extra twist chance per job once twists have started
    twistGrace: 0.08, // extra fuse per twist on a job
    // "My Day" runs alternate a morning (this routine, in order, then its boss) with a shop round
    morning: ['snooze', 'teeth', 'potty', 'pants', 'socks', 'shirt', 'shoes', 'fiber', 'ignition', 'backout', 'drive'],
    morningBoss: 'drivethru',
    morningSpeedAt: [10], // extra feed rate step, because a morning is longer than a shop round
  };

  // ---- difficulty tiers ------------------------------------------------------
  // Everything a tier can change. "Round" numbers here are 0-based: round 2 starts at job 17.
  const NORMAL = {
    key: 'normal',
    name: 'Normal',
    lives: 4,
    speedAt: [3, 5, 7], // slots in a round where the feed rate goes up
    startSpeedUps: 0,
    tempoStep: 0.09,
    maxTempo: 1.8,
    startLevel: 1,
    roundsPerLevel: 1,
    timeMult: 1, // fuse and reaction windows (bigger = more generous)
    tolMult: 1, // sweet spots (bigger = more generous)
    heatFrom: 16, // after this job, heat creeps towards 1 and never stops
    heatSpan: 28, // jobs it takes to cover about two thirds of what is left
    twistFrom: 12, // first job that can be (and is) twisted
    twistChance: 0.35,
    twoFrom: 33, // twisted jobs carry two twists from here
    threeFrom: 65,
    // what a mistake costs, by round
    flawlessFrom: 2, // beating a boss only refunds a spool after a flawless round
    bossDoubleFrom: 3, // failing a boss costs 2 spools
    allDoubleFrom: 6, // every failure costs 2 spools
  };
  const DIFFICULTY = {
    newb: Object.assign({}, NORMAL, {
      key: 'newb',
      name: 'Newb',
      lives: 5,
      speedAt: [4, 7],
      tempoStep: 0.07,
      maxTempo: 1.5,
      roundsPerLevel: 2,
      timeMult: 1.2,
      tolMult: 1.25,
      heatFrom: 40,
      heatSpan: 60,
      twistFrom: 25,
      twistChance: 0.2,
      twoFrom: Infinity,
      threeFrom: Infinity,
      flawlessFrom: 6,
      bossDoubleFrom: Infinity,
      allDoubleFrom: Infinity,
    }),
    normal: NORMAL,
    ultra: Object.assign({}, NORMAL, {
      key: 'ultra',
      name: 'Ultra-Stress',
      lives: 3,
      speedAt: [2, 4, 6],
      startSpeedUps: 2,
      tempoStep: 0.1,
      maxTempo: 1.9,
      startLevel: 2,
      timeMult: 0.88,
      tolMult: 0.85,
      heatFrom: 8,
      heatSpan: 24,
      twistFrom: 5,
      twistChance: 0.5,
      twoFrom: 17,
      threeFrom: 41,
      flawlessFrom: 0,
      bossDoubleFrom: 1,
      allDoubleFrom: 4,
    }),
  };
  const DIFFICULTY_KEYS = ['newb', 'normal', 'ultra'];
  const diffOf = (key) => DIFFICULTY[key] || NORMAL;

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

  // ---- microgame and twist registries ----------------------------------------
  const games = {};
  const order = [];
  function register(def) {
    def.pack = def.pack || 'shop';
    games[def.id] = def;
    order.push(def.id);
  }
  // the printing jobs that get shuffled into shop rounds
  const normalIds = () => order.filter((id) => !games[id].boss && games[id].pack === 'shop');
  const bossIds = () => order.filter((id) => games[id].boss && games[id].pack === 'shop');

  const twists = {};
  const twistOrder = [];
  function registerTwist(def) {
    twists[def.id] = def;
    twistOrder.push(def.id);
  }
  const twistFits = (id, jobId) => !games[jobId].boss && (twists[id].skip || []).indexOf(jobId) < 0;

  /** Pick up to `count` twists for a job: never two that hide the screen, fresh ones first. */
  function pickTwists(rng, jobId, count, avoid) {
    const pool = rng.shuffle(twistOrder.filter((id) => twistFits(id, jobId)));
    pool.sort((a, b) => (avoid.indexOf(a) >= 0) - (avoid.indexOf(b) >= 0));
    const out = [];
    for (const id of pool) {
      if (out.length >= count) break;
      if (twists[id].veil && out.some((o) => twists[o].veil)) continue;
      out.push(id);
    }
    return out;
  }

  // ---- difficulty curve ------------------------------------------------------
  function tempoFor(speedUps, diff) {
    const T = diffOf(diff);
    return Math.min(T.maxTempo, 1 + T.tempoStep * speedUps);
  }
  /** 0 until the tier's heatFrom, then climbs towards 1 forever without getting there. */
  function heatFor(n, diff) {
    const T = diffOf(diff);
    return n <= T.heatFrom ? 0 : 1 - Math.exp(-(n - T.heatFrom) / T.heatSpan);
  }
  const timeScale = (heat, diff) => diffOf(diff).timeMult * (1 - CONFIG.heatTime * heat);
  const tolScale = (heat, diff) => diffOf(diff).tolMult * (1 - CONFIG.heatTol * heat);
  const levelFor = (round, diff) => {
    const T = diffOf(diff);
    return Math.min(CONFIG.maxLevel, T.startLevel + Math.floor(round / T.roundsPerLevel));
  };
  /** Spools lost for failing a job in this round. */
  function missCost(round, boss, diff) {
    const T = diffOf(diff);
    return round >= T.allDoubleFrom || (boss && round >= T.bossDoubleFrom) ? 2 : 1;
  }
  /** Names of the penalty rules that switch on exactly at this round. */
  function stakeNews(round, diff) {
    const T = diffOf(diff);
    return [['flawless', T.flawlessFrom], ['bossDouble', T.bossDoubleFrom], ['allDouble', T.allDoubleFrom]].filter((r) => r[1] === round && round > 0).map((r) => r[0]);
  }

  /**
   * Seconds allowed for a job. `def.floor` stops the fuse getting shorter than hands can manage.
   * Survival jobs get harder through their own speeds, so their length ignores the tier and heat.
   */
  function timeLimit(def, tempo, scale) {
    const base = def.boss ? def.time : def.time / Math.pow(tempo, 0.75);
    if (def.survive) return base;
    return Math.max(def.floor || 0, base * (scale || 1));
  }

  // ---- run planner -----------------------------------------------------------
  /** `route` is 'shop' (printing jobs only) or 'day' (mornings alternating with shop rounds). */
  function createRun(seed, diff, route) {
    const T = diffOf(diff);
    const rng = makeRng(seed);
    const openers = CONFIG.opening.filter((id) => games[id]);
    let bag = rng.shuffle(normalIds().filter((id) => openers.indexOf(id) < 0));
    let last = null;
    let lastTwists = [];
    let twisted = false;
    let shopJobs = 0;
    let round = 0;
    let slot = 0;
    const isDay = route === 'day';
    const morningAt = (r) => isDay && r % 2 === 0;
    const sizeOf = (r) => (morningAt(r) ? CONFIG.morning.length + 1 : CONFIG.roundSize);

    const run = {
      rng,
      diff: T.key,
      route: isDay ? 'day' : 'shop',
      day: 1,
      chapter: morningAt(0) ? 'morning' : 'shop',
      n: 0,
      speedUps: T.startSpeedUps,
      maxLives: T.lives,
      lives: T.lives,
      score: 0,
      streak: 0,
      bestStreak: 0,
      round: 0,
      roundMisses: 0,

      next() {
        const n = ++run.n;
        if (++slot > sizeOf(round)) { round++; slot = 1; }
        const morning = morningAt(round);
        const day = isDay ? Math.floor(round / 2) + 1 : 1;
        const heat = heatFor(n, T.key);
        const level = levelFor(round, T.key);
        const overclock = level === CONFIG.maxLevel ? Math.max(0, round - (CONFIG.maxLevel - T.startLevel) * T.roundsPerLevel) : 0;
        run.round = round;
        run.day = day;
        run.chapter = morning ? 'morning' : 'shop';
        const events = [];
        let news = [];
        if (slot === 1) {
          if (isDay) events.push(morning ? 'morning' : 'work');
          if (n > 1) {
            run.roundMisses = 0;
            events.push(level > levelFor(round - 1, T.key) ? 'level' : overclock ? 'overclock' : 'round');
            news = stakeNews(round, T.key);
          }
        }
        if (T.speedAt.indexOf(slot) >= 0 || (morning && CONFIG.morningSpeedAt.indexOf(slot) >= 0)) {
          const before = tempoFor(run.speedUps, T.key);
          run.speedUps++;
          if (tempoFor(run.speedUps, T.key) > before) events.push('faster');
        }
        const boss = slot === sizeOf(round);
        if (boss) events.push('boss');
        let id;
        if (morning) id = boss ? CONFIG.morningBoss : CONFIG.morning[slot - 1];
        else if (boss) id = bossIds()[(isDay ? day - 1 : round) % bossIds().length];
        else {
          id = shopJobs < openers.length ? openers[shopJobs] : draw();
          shopJobs++;
        }
        last = id;

        let mods = [];
        if (!boss && n >= T.twistFrom) {
          const chance = Math.min(0.9, T.twistChance + (n - T.twistFrom) * CONFIG.twistRamp);
          if (rng() < chance || !twisted) {
            mods = pickTwists(rng, id, 1 + (n >= T.twoFrom) + (n >= T.threeFrom), lastTwists);
            if (mods.length) { twisted = true; lastTwists = mods; }
          }
        }
        return { n, id, boss, round, slot, day, chapter: run.chapter, events, news, level, overclock, heat, diff: T.key, tempo: tempoFor(run.speedUps, T.key), cost: missCost(round, boss, T.key), twists: mods };
      },

      /** Record the outcome. Returns { lost, refund, denied }. */
      resolve(plan, won) {
        const out = { lost: 0, refund: false, denied: false };
        if (won) {
          run.score++;
          run.streak++;
          run.bestStreak = Math.max(run.bestStreak, run.streak);
          if (plan.boss && run.lives < run.maxLives) {
            if (plan.round >= T.flawlessFrom && run.roundMisses > 0) out.denied = true;
            else { run.lives++; out.refund = true; }
          }
        } else {
          out.lost = Math.min(plan.cost || 1, run.lives);
          run.lives -= out.lost;
          run.roundMisses++;
          run.streak = 0;
        }
        return out;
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

  PP.core = { CONFIG, DIFFICULTY, DIFFICULTY_KEYS, diffOf, TAU, clamp, lerp, dist, wrapAngle, pointSegDist, segDist, swipeHits, makeRng, hashSeed, createRun, tempoFor, heatFor, timeScale, tolScale, levelFor, missCost, stakeNews, pickTwists, twistFits, timeLimit };
  PP.games = games;
  PP.gameOrder = order;
  PP.register = register;
  PP.twists = twists;
  PP.twistOrder = twistOrder;
  PP.registerTwist = registerTwist;
})(typeof window !== 'undefined' ? window : globalThis);
