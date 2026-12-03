/* Print Panic: game flow, rendering shell, input and menus. */
(function () {
  'use strict';
  const PP = window.PP;
  const { core, draw: D, audio, content, games } = PP;
  const { clamp, lerp, TAU, CONFIG } = core;
  const C = D.COL;

  const $ = (id) => document.getElementById(id);
  const canvas = $('stage');
  const ctx = canvas.getContext('2d');
  const params = new URLSearchParams(location.search);
  // self-test and screenshot modes step the simulation by hand
  const MANUAL = params.has('selftest') || params.has('shot');
  const W = CONFIG.W;

  function load(k, fallback) {
    try {
      const v = localStorage.getItem(k);
      return v == null ? fallback : JSON.parse(v);
    } catch (e) {
      return fallback;
    }
  }
  function save(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {}
  }

  const S = {
    mode: 'menu', // menu | inter | form | play | result | over
    t: 0, st: 0, paused: false,
    run: null, practice: null, plan: null, micro: null, env: null, def: null,
    last: null, // outcome of the previous job, for the interstitial
    dying: false, interDur: 2, cued: false,
    parts: [], pops: [], shake: 0, flash: 0, tickT: 0,
    H: 640, scale: 1, offX: 0, offY: 0, vw: 360, vh: 640, dpr: 1,
    pointers: new Map(),
    best: load('pp.best', 0),
    seen: load('pp.moves', {}), // move cards already shown
    beaten: load('pp.won', {}), // jobs beaten at least once (the ghost finger stops helping)
    binLevel: 1,
  };

  // ---- layout ---------------------------------------------------------------
  function fit() {
    const probe = getComputedStyle($('safe'));
    const top = parseFloat(probe.paddingTop) || 0;
    const bottom = parseFloat(probe.paddingBottom) || 0;
    S.vw = window.innerWidth || 360;
    S.vh = window.innerHeight || 640;
    S.dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const uh = Math.max(200, S.vh - top - bottom);
    const locked = (S.mode === 'play' || S.mode === 'result') && S.env;
    if (locked) {
      S.H = S.env.H;
      S.scale = Math.min(S.vw / W, uh / S.H);
    } else {
      S.scale = Math.min(S.vw / W, uh / CONFIG.MIN_H);
      S.H = clamp(uh / S.scale, CONFIG.MIN_H, CONFIG.MAX_H);
    }
    S.offX = (S.vw - W * S.scale) / 2;
    S.offY = top + (uh - S.H * S.scale) / 2;
    const cw = Math.round(S.vw * S.dpr), ch = Math.round(S.vh * S.dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
  }

  // ---- little effects -------------------------------------------------------
  let lastBuzz = 0;
  function buzz(p) {
    try {
      if (MANUAL || !navigator.vibrate) return;
      const now = performance.now();
      if (Array.isArray(p) || now - lastBuzz > 35) {
        navigator.vibrate(p);
        lastBuzz = now;
      }
    } catch (e) {}
  }
  function burst(x, y, color, n) {
    for (let i = 0; i < n && S.parts.length < 220; i++) {
      const a = Math.random() * TAU, v = 80 + Math.random() * 300;
      S.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, life: 0.5 + Math.random() * 0.4, color, size: 3 + Math.random() * 6, rot: Math.random() * TAU });
    }
  }
  function pop(x, y, str, color) {
    S.pops.push({ x: clamp(x, 70, W - 70), y, str, color, t: 0 });
  }
  const pickAny = (a) => a[Math.floor(Math.random() * a.length)];

  // ---- flow -----------------------------------------------------------------
  function show(id) {
    ['menu', 'bin', 'over', 'pause'].forEach((n) => $(n).classList.toggle('hidden', n !== id));
    const inGame = ['inter', 'form', 'play', 'result'].indexOf(S.mode) >= 0;
    $('pausebtn').classList.toggle('hidden', !inGame || !!id);
  }

  function toMenu() {
    S.mode = 'menu';
    S.paused = false;
    S.run = S.practice = S.micro = S.env = null;
    audio.stopMusic();
    $('best-menu').textContent = S.best ? 'Best: ' + S.best + ' jobs (' + content.rankFor(S.best) + ')' : '';
    $('snd').textContent = 'Sound: ' + (audio.isMuted() ? 'OFF' : 'ON');
    show('menu');
    fit();
  }

  function reset() {
    S.paused = false;
    S.last = null;
    S.dying = false;
    S.micro = S.env = S.plan = null;
    S.parts = [];
    S.pops = [];
    S.pointers.clear();
  }

  function startRun(seed) {
    reset();
    S.practice = null;
    S.run = core.createRun(seed != null ? seed : params.get('seed') || ((Math.random() * 4294967296) >>> 0));
    enterInter(true);
    show(null);
  }

  function startPractice(id, level) {
    reset();
    S.run = null;
    S.practice = { id, start: level || 1, wins: 0, n: 0 };
    enterInter(true);
    show(null);
  }

  function planNext() {
    if (S.run) return S.run.next();
    const p = S.practice, def = games[p.id];
    p.n++;
    return { n: p.n, id: p.id, boss: !!def.boss, level: Math.min(CONFIG.maxLevel, p.start + Math.floor(p.wins / 2)), tempo: Math.min(1.5, 1 + p.wins * 0.05), events: [], round: 0 };
  }

  function enterInter(first) {
    S.mode = 'inter';
    S.st = 0;
    S.cued = false;
    S.micro = null;
    S.parts = [];
    S.pops = [];
    S.dying = !!(S.run && S.run.lives <= 0);
    if (S.dying) {
      S.plan = null;
      S.interDur = 1.6;
      audio.stopMusic();
    } else {
      S.plan = planNext();
      S.interDur = (first ? 1.5 : 1.85) / Math.sqrt(S.plan.tempo) + (S.plan.events.length ? 1.05 : 0);
      audio.music(S.plan.tempo, S.plan.boss);
    }
    fit();
  }

  function advanceFromInter() {
    if (S.dying) return gameOver();
    const move = games[S.plan.id].move;
    if (!S.seen[move]) {
      S.mode = 'form';
      S.st = 0;
      return;
    }
    startMicro();
  }

  function confirmForm() {
    S.seen[games[S.plan.id].move] = true;
    save('pp.moves', S.seen);
    audio.play('good');
    startMicro();
  }

  function startMicro(seed) {
    const plan = S.plan, def = games[plan.id];
    const H = S.H;
    const top = 142, bottom = H - 72;
    const base = seed != null ? seed : S.run ? (S.run.rng() * 4294967296) >>> 0 : (Math.random() * 4294967296) >>> 0;
    const env = {
      rng: core.makeRng(base),
      level: plan.level, tempo: plan.tempo,
      W, H, top, bottom, cx: W / 2, cy: (top + bottom) / 2,
      limit: core.timeLimit(def, plan.tempo),
      result: null, resultAt: 0,
      since: () => (env.result ? S.st - env.resultAt : 0),
      win: () => finish(env, true),
      lose: (reason) => finish(env, false, reason),
      sfx: (n) => audio.play(n),
      buzz,
      shake: (a) => { S.shake = Math.max(S.shake, a); },
      burst, pop,
    };
    S.def = def;
    S.env = env;
    S.st = 0;
    S.tickT = 0;
    S.parts = [];
    S.pops = [];
    S.micro = def.create(env);
    S.mode = 'play';
    audio.play(def.boss ? 'boss' : 'tap');
    audio.music(plan.tempo, def.boss);
    fit();
  }

  function finish(env, won, reason) {
    if (env !== S.env || env.result) return;
    env.result = won ? 'win' : 'lose';
    env.resultAt = S.st;
    S.mode = 'result';
    const q = content.QUIPS[S.plan.id];
    const caption = pickAny((!won && reason && q[reason]) || q[won ? 'win' : 'lose']);
    let refund = false;
    if (S.run) refund = S.run.resolve(S.plan, won);
    else if (won) S.practice.wins++;
    if (won && !S.beaten[S.plan.id]) {
      S.beaten[S.plan.id] = true;
      save('pp.won', S.beaten);
    }
    S.last = { won, caption, refund, lostLife: !won && !!S.run };
    audio.play(won ? 'win' : 'lose');
    if (!won) {
      S.flash = 1;
      S.shake = Math.max(S.shake, 9);
      buzz([60, 40, 90]);
    } else buzz(35);
  }

  function resultDuration() {
    return (S.env.result === 'win' ? 1.15 : 1.45) / Math.sqrt(S.plan.tempo) + (S.plan.boss ? 0.8 : 0);
  }

  function gameOver() {
    const r = S.run;
    S.mode = 'over';
    S.micro = null;
    audio.stopMusic();
    audio.play('over');
    const isBest = r.score > S.best;
    if (isBest) {
      S.best = r.score;
      save('pp.best', S.best);
    }
    $('over-quip').textContent = pickAny(content.OVER_LINES);
    $('over-score').textContent = r.score;
    $('over-new').classList.toggle('hidden', !isBest);
    $('st-round').textContent = r.round + 1;
    $('st-streak').textContent = r.bestStreak;
    $('st-rate').textContent = Math.round(core.tempoFor(r.speedUps) * 100) + '%';
    $('over-rank').textContent = content.rankFor(r.score);
    $('share').textContent = 'Share';
    show('over');
    $('over').dataset.armed = '0';
    // a short guard so frantic tapping does not skip the results
    const arm = () => { $('over').dataset.armed = '1'; };
    if (MANUAL) arm();
    else setTimeout(arm, 700);
  }

  function setPaused(p) {
    if (['inter', 'form', 'play', 'result'].indexOf(S.mode) < 0) return;
    S.paused = p;
    S.pointers.clear();
    if (p) audio.stopMusic();
    else if (S.plan) audio.music(S.plan.tempo, S.plan.boss);
    show(p ? 'pause' : null);
  }

  // ---- simulation -----------------------------------------------------------
  function step(dt) {
    if (S.paused) return;
    S.t += dt;
    S.shake = Math.max(0, S.shake - dt * 34);
    S.flash = Math.max(0, S.flash - dt * 2.6);
    S.parts.forEach((p) => { p.vy += 900 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += dt * 8; p.life -= dt; });
    S.parts = S.parts.filter((p) => p.life > 0);
    S.pops.forEach((p) => { p.t += dt; });
    S.pops = S.pops.filter((p) => p.t < 0.8);

    if (S.mode === 'inter') {
      S.st += dt;
      if (!S.cued && S.st > 0.45 && S.plan) {
        S.cued = true;
        const e = S.plan.events;
        if (S.last && S.last.refund) audio.play('life');
        if (e.indexOf('boss') >= 0) audio.play('boss');
        else if (e.indexOf('faster') >= 0 || e.indexOf('level') >= 0) audio.play('faster');
      }
      if (S.st >= S.interDur) advanceFromInter();
    } else if (S.mode === 'form') {
      S.st += dt;
    } else if (S.mode === 'play') {
      S.st += dt;
      S.micro.update(dt);
      if (S.mode !== 'play') return;
      const left = S.env.limit - S.st;
      if (left < 1.6) {
        S.tickT -= dt;
        if (S.tickT <= 0) { S.tickT = 0.27; audio.play('tick'); }
      }
      if (left <= 0) {
        if (S.micro.onTimeout && S.micro.onTimeout()) S.env.win();
        else S.env.lose();
      }
    } else if (S.mode === 'result') {
      S.st += dt;
      S.micro.update(dt);
      if (S.st - S.env.resultAt >= resultDuration()) enterInter(false);
    }
  }

  // ---- drawing --------------------------------------------------------------
  function backdrop(a, b, spin) {
    const w = S.vw, h = S.vh;
    ctx.fillStyle = b;
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 0.5;
    D.rays(ctx, w / 2, h * 0.52, Math.hypot(w, h), a, spin, 14);
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    for (let y = 12; y < h; y += 34) for (let x = (y % 68 ? 12 : 29); x < w; x += 34) { ctx.beginPath(); ctx.arc(x, y, 2.4, 0, TAU); ctx.fill(); }
  }

  function begin() {
    const k = S.dpr * S.scale;
    const sx = S.shake ? (Math.random() - 0.5) * S.shake : 0;
    const sy = S.shake ? (Math.random() - 0.5) * S.shake : 0;
    ctx.setTransform(k, 0, 0, k, S.dpr * S.offX + sx * k, S.dpr * S.offY + sy * k);
  }

  function lives(c, x, y, r, gap, n, faces) {
    for (let i = 0; i < CONFIG.lives; i++) {
      const lx = x + i * gap;
      if (i < n) D.spool(c, lx, y + (faces ? Math.sin(S.t * 7 + i) * 3 : 0), r, C.orange, faces ? Math.sin(S.t * 3 + i) * 0.3 : 0, faces ? (S.last && !S.last.won ? 'sad' : 'happy') : undefined);
      else D.circ(c, lx, y, r * 0.8, 'rgba(0,0,0,0.28)', 2);
    }
  }

  function drawParts() {
    S.parts.forEach((p) => {
      ctx.save();
      ctx.globalAlpha = Math.min(1, p.life * 2.4);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      D.box(ctx, -p.size / 2, -p.size / 2, p.size, p.size, 2, p.color, 1.5);
      ctx.restore();
    });
    S.pops.forEach((p) => {
      const k = Math.min(1, p.t / 0.14);
      ctx.save();
      ctx.globalAlpha = p.t > 0.55 ? 1 - (p.t - 0.55) / 0.25 : 1;
      D.text(ctx, p.str, p.x, p.y - p.t * 46, 28, p.color, { scale: 0.5 + k * 0.5, rot: -0.08, maxW: 300 });
      ctx.restore();
    });
  }

  function drawGhost(g) {
    if (!g) return;
    const k = (S.st * 0.9) % 1;
    ctx.save();
    ctx.globalAlpha = 0.82;
    if (g.kind === 'drag') {
      const p = Math.min(1, k * 1.35);
      ctx.setLineDash([5, 9]);
      D.noodle(ctx, [g.from, g.to], '#fff', 4, 0);
      ctx.setLineDash([]);
      D.hand(ctx, lerp(g.from[0], g.to[0], p), lerp(g.from[1], g.to[1], p), 0.95, k < 0.8);
    } else if (g.kind === 'tap') {
      const down = g.ready !== false && (S.t * 3) % 1 < 0.5;
      D.hand(ctx, g.at[0] + 4, g.at[1] + (down ? 2 : 20), 0.95, down);
    } else if (g.kind === 'circle') {
      const a = S.st * 5 * g.dir;
      D.hand(ctx, g.at[0] + Math.cos(a) * g.r, g.at[1] + Math.sin(a) * g.r, 0.95, true);
    } else if (g.kind === 'rub') {
      D.hand(ctx, g.at[0] + Math.sin(S.st * 11) * 38, g.at[1] + 6, 0.95, true);
    } else if (g.kind === 'hold') {
      D.hand(ctx, g.at[0] + 6, g.at[1] + 6, 0.95, true);
    }
    ctx.restore();
  }

  function drawJob() {
    const env = S.env, def = S.def, H = env.H;
    backdrop(def.bg[0], def.bg[1], S.t * 0.12);
    begin();
    S.micro.draw(ctx);
    if (S.mode === 'play' && !S.beaten[def.id] && S.st > 0.4 && !S.pointers.size) drawGhost(S.micro.ghost && S.micro.ghost());
    drawParts();
    // HUD
    if (S.run) {
      lives(ctx, 22, 24, 12, 29, S.run.lives);
      D.text(ctx, 'JOB ' + S.plan.n, 218, 25, 19, C.cream);
    } else {
      D.text(ctx, 'PARTS BIN', 14, 25, 17, C.cream, { align: 'left' });
      D.text(ctx, 'LV ' + env.level + '  ✓ ' + S.practice.wins, 212, 25, 17, C.yellow);
    }
    if (S.mode === 'play') {
      const k = clamp(S.st / 0.26, 0, 1);
      D.text(ctx, def.verb, W / 2, 76, 46, def.boss ? C.red : C.yellow, { scale: 2.1 - 1.1 * k, rot: Math.sin(S.t * 9) * 0.02, maxW: 342 });
      const sub = typeof def.sub === 'function' ? def.sub(env.level) : def.sub;
      D.text(ctx, sub, W / 2, 119, 16, '#fff', { maxW: 346, lw: 4 });
    } else {
      const won = env.result === 'win';
      const k = clamp(env.since() / 0.18, 0, 1);
      D.text(ctx, won ? 'NICE!' : 'NOPE!', W / 2, 76, 58, won ? C.green : C.red, { scale: 2 - k, rot: won ? -0.08 : 0.08 });
      D.text(ctx, S.last.caption, W / 2, 120, 18, '#fff', { maxW: 346 });
    }
    drawFuse(env, H);
  }

  function drawFuse(env, H) {
    const used = env.result ? env.resultAt : S.st;
    const rem = clamp(1 - used / env.limit, 0, 1);
    const y = H - 30;
    const color = rem > 0.5 ? C.green : rem > 0.27 ? C.yellow : C.red;
    D.box(ctx, 44, y - 8, 304, 16, 8, 'rgba(0,0,0,0.3)', 0);
    const end = 48 + 292 * rem;
    if (rem > 0.005) D.noodle(ctx, [[46, y], [end, y]], color, 8, 5);
    D.spool(ctx, 28, y, 21, color, -used * 5);
    const flick = !env.result && rem < 0.27 ? Math.sin(S.t * 34) * 3 : 0;
    D.box(ctx, end - 8, y - 22 + flick, 20, 18, 4, C.steel, 3);
    D.poly(ctx, [[end - 4, y - 4 + flick], [end + 8, y - 4 + flick], [end + 2, y + 6 + flick]], C.brass, 2.5);
  }

  function drawInter() {
    const H = S.H, plan = S.plan, last = S.last;
    if (!last) backdrop('#8b35e0', '#3d1b8a', S.t * 0.25);
    else if (last.won) backdrop('#2fbf71', '#15704a', S.t * 0.25);
    else backdrop('#d63a55', '#6d1430', S.t * -0.2);
    begin();
    const num = S.run ? (S.dying ? S.run.score : plan.n) : plan.n;
    D.text(ctx, S.dying ? 'JOBS DONE' : S.run ? 'JOB' : 'ATTEMPT', W / 2, 34, 18, C.cream);
    D.text(ctx, String(num), W / 2, 76, 56, '#fff', { scale: 1 + Math.max(0, 0.25 - S.st) * 2 });
    const mood = S.dying ? 'dead' : !last ? 'open' : last.won ? 'happy' : 'sad';
    D.bedward(ctx, W / 2, H * 0.4, 1.22, plan && plan.boss && S.st > 0.5 ? 'panic' : mood, S.t);
    if (last) D.wrap(ctx, last.caption, W / 2, H * 0.4 + 124, 320, 23, 19, '#fff');
    else D.wrap(ctx, S.run ? 'Bedward needs help. Immediately.' : 'Practice makes plastic.', W / 2, H * 0.4 + 124, 320, 23, 19, '#fff');
    if (S.run) {
      lives(ctx, W / 2 - 99, H * 0.685, 25, 66, S.run.lives, true);
      if (last && last.lostLife && S.st < 0.9) {
        const x = W / 2 - 99 + S.run.lives * 66;
        ctx.save();
        ctx.globalAlpha = 1 - S.st / 0.9;
        D.spool(ctx, x + S.st * 40, H * 0.685 + S.st * S.st * 220, 25, C.orange, S.st * 9, 'dead');
        ctx.restore();
      }
      if (last && last.refund) D.text(ctx, '+1 SPOOL!', W / 2, H * 0.685 - 44, 26, C.yellow, { scale: 1 + Math.sin(S.t * 10) * 0.07 });
    }
    if (!plan) {
      D.text(ctx, 'PRINT FAILED', W / 2, H - 80, 40, C.yellow, { rot: -0.05 });
      return;
    }
    const def = games[plan.id], move = content.MOVES[def.move];
    D.text(ctx, 'NEXT UP', 62, H - 100, 14, C.cream);
    D.wrap(ctx, move.name, 232, H - 74, 190, 28, 26, C.yellow);
    D.moveIcon(ctx, def.move, 72, H - 52, 0.55, S.t);
    D.text(ctx, move.how, 232, H - 40, 13, '#fff', { maxW: 225, lw: 3.5 });
    if (S.st > 0.4 && plan.events.length) {
      const k = clamp((S.st - 0.4) / 0.2, 0, 1);
      const e = plan.events;
      const boss = e.indexOf('boss') >= 0;
      const title = boss ? 'BOSS PRINT!' : e.indexOf('level') >= 0 ? 'LEVEL ' + plan.level + '!' : content.FASTER[(S.run.speedUps - 1) % content.FASTER.length];
      D.box(ctx, -30, 108, 420, boss ? 80 : 56, 4, boss ? C.red : C.ink, 5);
      D.text(ctx, title, W / 2 + (1 - k) * 400, 136, 36, C.yellow, { rot: -0.02, maxW: 340 });
      if (boss) D.text(ctx, content.BOSS_INTRO[plan.id], W / 2 - (1 - k) * 400, 170, 20, '#fff', { maxW: 340 });
    }
  }

  function drawForm() {
    const H = S.H, def = games[S.plan.id], move = content.MOVES[def.move];
    backdrop('#2c8fa8', '#12364f', S.t * 0.07);
    begin();
    D.text(ctx, 'A NEW MOVE', W / 2, 62, 18, C.cream);
    D.text(ctx, move.name, W / 2, 104, 44, C.yellow, { maxW: 336 });
    D.circ(ctx, W / 2, H * 0.37, 102, 'rgba(255,255,255,0.13)', 0);
    D.moveIcon(ctx, def.move, W / 2, H * 0.37, 1.35, S.t);
    D.wrap(ctx, move.how, W / 2, H * 0.57, 320, 28, 23, '#fff');
    D.wrap(ctx, '“' + move.lore + '”', W / 2, H * 0.67, 308, 22, 16, C.cream, { lw: 4 });
    if (S.st > 0.6) {
      const k = 1 + Math.sin(S.t * 6) * 0.03;
      ctx.save();
      ctx.translate(W / 2, H - 70);
      ctx.scale(k, k);
      D.box(ctx, -132, -30, 264, 60, 30, C.pink, 5);
      D.text(ctx, 'TAP, I AM READY', 0, 2, 22, '#fff', { maxW: 238 });
      ctx.restore();
    }
  }

  function render() {
    ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    if (S.mode === 'play' || S.mode === 'result') drawJob();
    else if (S.mode === 'inter') drawInter();
    else if (S.mode === 'form') drawForm();
    else backdrop('#8b35e0', '#35197d', S.t * 0.08);
    if (S.flash > 0) {
      ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
      ctx.fillStyle = 'rgba(255,40,70,' + S.flash * 0.34 + ')';
      ctx.fillRect(0, 0, S.vw, S.vh);
    }
    if (S.mode === 'menu') {
      const m = $('mascot'), mc = m.getContext('2d');
      mc.setTransform(1, 0, 0, 1, 0, 0);
      mc.clearRect(0, 0, m.width, m.height);
      D.bedward(mc, m.width / 2, m.height / 2 + 4, 1.9, Math.sin(S.t * 0.9) > 0.55 ? 'panic' : 'happy', S.t);
    }
  }

  // ---- input ----------------------------------------------------------------
  const toLogical = (e) => [(e.clientX - S.offX) / S.scale, (e.clientY - S.offY) / S.scale];

  function pointer(type, x, y, id) {
    id = id == null ? 1 : id;
    if (S.paused) return;
    if (type === 'down') {
      const q = { x, y, sx: x, sy: y, micro: S.mode === 'play' ? S.micro : null };
      S.pointers.set(id, q);
      if (S.mode === 'form' && S.st > 0.6) confirmForm();
      else if (q.micro && q.micro.down) q.micro.down({ x, y, px: x, py: y, dx: 0, dy: 0, sx: x, sy: y });
      return;
    }
    const q = S.pointers.get(id);
    if (!q) return;
    const p = { x, y, px: q.x, py: q.y, dx: x - q.x, dy: y - q.y, sx: q.sx, sy: q.sy };
    q.x = x;
    q.y = y;
    const live = q.micro && q.micro === S.micro && S.mode === 'play';
    if (type === 'move') {
      if (live && q.micro.move) q.micro.move(p);
    } else {
      S.pointers.delete(id);
      if (live && q.micro.up) q.micro.up(p);
    }
  }

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    audio.resume();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    pointer('down', ...toLogical(e), e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!S.pointers.has(e.pointerId)) return;
    e.preventDefault();
    const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    (list.length ? list : [e]).forEach((ev) => pointer('move', ...toLogical(ev), e.pointerId));
  });
  ['pointerup', 'pointercancel'].forEach((n) => canvas.addEventListener(n, (e) => pointer('up', ...toLogical(e), e.pointerId)));
  document.addEventListener('touchmove', (e) => { if (e.target === canvas) e.preventDefault(); }, { passive: false });
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---- shaking --------------------------------------------------------------
  let motionOn = false;
  let gravity = null; // slow average of the accelerometer, so tilt does not count as shaking
  let lastShake = 0;
  function shake(power) {
    if (S.mode === 'play' && !S.paused && S.micro.shake) S.micro.shake(power);
  }
  function onMotion(e) {
    const a = e.accelerationIncludingGravity || e.acceleration;
    if (!a || a.x == null) return;
    const v = [a.x, a.y, a.z];
    if (!gravity) gravity = v;
    const d = Math.hypot(v[0] - gravity[0], v[1] - gravity[1], v[2] - gravity[2]);
    gravity = gravity.map((g, i) => g + (v[i] - g) * 0.1);
    const now = performance.now();
    if (d > 9 && now - lastShake > 90) {
      lastShake = now;
      shake(d);
    }
  }
  function listenMotion() {
    if (motionOn) return;
    motionOn = true;
    window.addEventListener('devicemotion', onMotion);
  }
  // iOS only grants motion access from a tap
  function enableMotion() {
    const DM = window.DeviceMotionEvent;
    if (!DM || motionOn) return;
    if (typeof DM.requestPermission === 'function') {
      DM.requestPermission().then((r) => { if (r === 'granted') listenMotion(); }).catch(() => {});
    } else listenMotion();
  }

  // ---- menus ----------------------------------------------------------------
  function buildBin() {
    const list = $('bin-list');
    list.textContent = '';
    PP.gameOrder.forEach((id) => {
      const def = games[id];
      const b = document.createElement('button');
      b.dataset.id = id;
      b.className = 'part' + (def.boss ? ' boss' : '');
      const name = document.createElement('b');
      name.textContent = def.boss ? content.BOSS_INTRO[id] : def.verb;
      const sub = document.createElement('span');
      sub.textContent = (def.boss ? 'Boss print' : content.MOVES[def.move].name) + (S.beaten[id] ? ' ✓' : '');
      b.append(name, sub);
      b.addEventListener('click', () => {
        audio.resume();
        enableMotion();
        startPractice(id, S.binLevel);
      });
      list.appendChild(b);
    });
    document.querySelectorAll('#bin-level button').forEach((b) => b.classList.toggle('sel', +b.dataset.l === S.binLevel));
  }

  function wire() {
    $('play').addEventListener('click', () => { audio.resume(); enableMotion(); startRun(); });
    $('parts').addEventListener('click', () => { audio.resume(); buildBin(); show('bin'); });
    $('bin-back').addEventListener('click', toMenu);
    document.querySelectorAll('#bin-level button').forEach((b) => b.addEventListener('click', () => { S.binLevel = +b.dataset.l; buildBin(); }));
    $('snd').addEventListener('click', () => {
      audio.resume();
      audio.setMuted(!audio.isMuted());
      if (audio.isMuted()) audio.stopMusic();
      $('snd').textContent = 'Sound: ' + (audio.isMuted() ? 'OFF' : 'ON');
    });
    const armed = () => $('over').dataset.armed === '1';
    $('retry').addEventListener('click', () => { if (armed()) { audio.resume(); startRun(); } });
    $('to-menu').addEventListener('click', () => { if (armed()) toMenu(); });
    $('share').addEventListener('click', () => {
      const msg = 'PRINT PANIC: I survived ' + S.run.score + ' jobs (' + content.rankFor(S.run.score) + '). Can your thumbs do better?';
      const url = location.origin + location.pathname;
      if (navigator.share) navigator.share({ text: msg, url }).catch(() => {});
      else if (navigator.clipboard) navigator.clipboard.writeText(msg + ' ' + url).then(() => { $('share').textContent = 'Copied!'; }).catch(() => {});
    });
    $('pausebtn').addEventListener('click', () => setPaused(true));
    $('resume').addEventListener('click', () => { audio.resume(); setPaused(false); });
    $('quit').addEventListener('click', toMenu);
    document.addEventListener('visibilitychange', () => { if (document.hidden) setPaused(true); });
    window.addEventListener('resize', fit);
    window.addEventListener('orientationchange', () => setTimeout(fit, 250));
  }

  PP.engine = { S, MANUAL, step, render, fit, pointer, shake, startRun, startPractice, startMicro, enterInter, toMenu, setPaused, buildBin, show, gameOver };

  wire();
  toMenu();
  if (!MANUAL) {
    let last = null, acc = 0;
    const frame = (ts) => {
      if (last != null) acc += Math.min(0.1, (ts - last) / 1000);
      last = ts;
      while (acc >= 1 / 60) { step(1 / 60); acc -= 1 / 60; }
      render();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
})();
