/* Core game: loop, input, punching, gnomes, power-ups, boss, rendering. */
(function () {
  'use strict';
  const { Cfg, Save, Art, Sfx } = window;
  const TAU = Math.PI * 2;
  const W = 540;
  let H = 960, DPR = 1, cssW = 540, cssH = 960;
  let cvs, ctx, bg = null, last = 0;
  const DEBUG = { bot: false, botT: 0 };
  const hooks = { onResult: null, onPause: null, onMode: null };

  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const dist = (a, b, c, d) => Math.hypot(a - c, b - d);
  const yH = () => H * 0.30;       // horizon
  const yP = () => H * 0.80;       // cookie plate

  const S = {
    mode: 'menu',          // menu | intro | playing | paused | clear | fail | won | lost
    anim: 0, time: 0, stage: 1, info: null,
    gnomes: [], orbs: [], parts: [], texts: [], limbs: [], amb: [],
    power: { turbo: 0, reach: 0, hands: 0, feet: 0, nose: 0 },
    boss: null, quip: null, banner: null,
    shake: 0, flash: 0, flashCol: '#fff', hitstop: 0, tapBuf: null,
    prevMode: 'playing'
  };
  const MENU_BOSS = { x: W / 2, y: 0, sc: 0.5, flash: 0, charge: 0, crouch: 0, tilt: 0 };

  /* ===================== setup / sizing ===================== */
  function init() {
    cvs = document.getElementById('game');
    ctx = cvs.getContext('2d');
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', () => setTimeout(resize, 120));
    cvs.addEventListener('pointerdown', e => {
      e.preventDefault(); Sfx.unlock();
      const r = cvs.getBoundingClientRect();
      tap((e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H);
    }, { passive: false });
    cvs.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
    window.addEventListener('blur', () => pause());
    for (let i = 0; i < 38; i++) S.amb.push({ x: Math.random(), y: Math.random(), vx: rand(-0.01, 0.01), vy: rand(0.02, 0.07), s: rand(1.2, 3.2), ph: rand(0, TAU) });
    resize();
    setMenuStage(Save.get().stage);
    requestAnimationFrame(t => { last = t; requestAnimationFrame(frame); });
  }

  function insets() {
    const p = document.getElementById('probe');
    if (!p) return 0;
    const cs = getComputedStyle(p);
    return { x: Math.max(parseFloat(cs.paddingLeft) || 0, parseFloat(cs.paddingRight) || 0), y: Math.max(parseFloat(cs.paddingTop) || 0, parseFloat(cs.paddingBottom) || 0) };
  }
  function resize() {
    const ins = insets();
    const iw = Math.max(200, window.innerWidth - 2 * ins.x), ih = Math.max(300, window.innerHeight - 2 * ins.y);
    H = clamp(Math.round(W * ih / iw), 800, 1200);
    const sc = Math.min(iw / W, ih / H);
    cssW = Math.floor(W * sc); cssH = Math.floor(H * sc);
    DPR = Math.min(window.devicePixelRatio || 1, 3);
    const st = document.getElementById('stage');
    st.style.width = cssW + 'px'; st.style.height = cssH + 'px';
    document.documentElement.style.setProperty('--u', (cssW / W) + 'px');
    cvs.width = Math.round(cssW * DPR); cvs.height = Math.round(cssH * DPR);
    const info = S.info || Cfg.stageInfo(Save.get().stage);
    bg = Art.makeBackground(info.planet, W, H, DPR, info.seed);
  }
  function setBackground(info) { bg = Art.makeBackground(info.planet, W, H, DPR, info.seed); }

  function setMenuStage(n) {
    const info = Cfg.stageInfo(n);
    S.info = info; S.mode = 'menu';
    setBackground(info);
    Sfx.music('normal');
    setMode('menu');
  }
  function setMode(m) { S.mode = m; if (hooks.onMode) hooks.onMode(m); }

  /* ===================== derived player stats ===================== */
  function calc() {
    const u = Save.get().upgrades, pw = S.power;
    const turbo = pw.turbo > 0 ? 0.5 : 1;
    const wide = pw.reach > 0 ? 1.4 : 1;
    const cd = 0.44 * Math.pow(0.88, u.speed) * turbo;
    return {
      cdHand: cd, cdFoot: cd * 1.15, cdNose: cd * 1.7 + 0.12,
      reach: H * 0.50 * (1 + 0.1 * u.reach) * (pw.reach > 0 ? 1.3 : 1),
      hitR: (30 + 2.5 * u.reach) * wide,
      dmg: 1 + 0.5 * u.power,
      powerTime: 8 + 1.5 * u.duration,
      luck: Math.min(0.4, 0.10 + 0.02 * u.luck),
      maxCookies: 5 + u.plate
    };
  }
  function limbActive(l) {
    const p = S.power;
    switch (l.id) {
      case 'handR': return true;
      case 'handL': return p.hands > 0 || p.feet > 0;
      case 'footL': case 'footR': return p.feet > 0;
      case 'nose': return p.nose > 0;
    }
    return false;
  }

  /* ===================== starting a stage ===================== */
  function startStage(n) {
    const info = Cfg.stageInfo(n), c0 = Save.get().upgrades;
    S.info = info; S.stage = n;
    S.time = 0; S.secs = 0;
    S.goal = info.goal; S.kos = 0; S.faces = 0; S.punches = 0; S.hits = 0;
    S.maxCookies = 5 + c0.plate; S.cookies = S.maxCookies; S.stolen = 0; S.saved = 0;
    S.gnomes = []; S.orbs = []; S.parts = []; S.texts = [];
    S.combo = 0; S.comboT = 0; S.bestCombo = 0; S.crumbs = 0;
    S.power = { turbo: 0, reach: 0, hands: 0, feet: 0, nose: 0 };
    S.spawnT = 0.6; S.rushT = rand(9, 14);
    S.shake = 0; S.flash = 0; S.hitstop = 0; S.tapBuf = null; S.quip = null; S.endT = 0; S.bannerT = 0;
    S.limbs = Cfg.LIMBS.map(d => ({ id: d.id, kind: d.kind, hx: d.hx, st: 'idle', t: 0, dur: 0, cd: 0, cdMax: 1, sx: 0, sy: 0, tx: 0, ty: 0, px: d.hx * W, py: H, ox: 0, oy: 0, big: 0 }));
    S.boss = info.isBoss ? makeBoss(info) : null;
    setBackground(info);
    Sfx.music(info.isBoss ? 'boss' : 'normal');
    Sfx.unlock();
    info.isBoss ? Sfx.bossIntro() : Sfx.intro();
    setMode('intro');
    S.introT = 0;
  }
  function makeBoss(info) {
    const st = Cfg.bossStats(info.tier);
    return Object.assign({
      x: W / 2, y: -320, sc: 0.74, hp: st.maxHp, state: 'enter', timer: 0, entry: 0, charge: 0, stopHits: 0,
      flash: 0, time: 0, minionT: 2.5, tilt: 0, crouch: 0, rage: false, dizzy: false, beatenT: 0, dir: 1, swayPh: 0
    }, st);
  }

  /* ===================== input ===================== */
  function tap(x, y) {
    if (S.mode === 'intro') { if (S.introT > 0.6) S.introT = 99; return; }
    if (S.mode !== 'playing') return;
    if (!fireAt(x, y)) S.tapBuf = { x, y, t: S.time };
  }
  function pickLimb(x) {
    let best = null, bd = 1e9;
    for (const l of S.limbs) {
      if (!limbActive(l) || l.cd > 0) continue;
      if (l.kind === 'nose') return l;
      const d = Math.abs(l.hx * W - x) + (l.kind === 'foot' ? 45 : 0);
      if (d < bd) { bd = d; best = l; }
    }
    return best;
  }
  function targets() {
    const out = [];
    for (const g of S.gnomes) if (g.state !== 'fly' && !g.cloak) { const f = faceOf(g); out.push({ x: f.x, y: f.y, r: f.r }); }
    if (S.boss && bossHittable()) { const h = bossHead(); out.push({ x: h.x, y: h.y, r: h.r }); }
    for (const o of S.orbs) out.push({ x: o.x, y: o.y, r: 28 });
    return out;
  }
  function fireAt(x, y) {
    const l = pickLimb(x);
    if (!l) return false;
    const c = calc();
    const ox = l.hx * W, oy = H - 20;
    // gentle aim assist: snap to the closest face / orb near the tap
    let best = null, bd = 1e9;
    const snap = 46 + c.hitR;
    for (const t of targets()) {
      const d = dist(x, y, t.x, t.y) - t.r;
      if (d < snap && d < bd && dist(ox, oy, t.x, t.y) < c.reach * 1.02) { bd = d; best = t; }
    }
    if (best) { x = best.x; y = best.y; }
    const dx = x - ox, dy = y - oy, dd = Math.hypot(dx, dy) || 1;
    let tx = x, ty = y;
    if (dd > c.reach) { tx = ox + dx / dd * c.reach; ty = oy + dy / dd * c.reach; }
    const cdm = l.kind === 'hand' ? c.cdHand : l.kind === 'foot' ? c.cdFoot : c.cdNose;
    l.cdMax = cdm; l.cd = cdm;
    l.sx = l.px; l.sy = l.py; l.tx = tx; l.ty = ty;
    l.t = 0; l.st = 'out'; l.dur = clamp(cdm * 0.22, 0.045, 0.1);
    Sfx.swing(l.kind);
    return true;
  }

  /* ===================== gnomes ===================== */
  function pickType() {
    let tot = 0; const list = [];
    for (const k in Cfg.GNOMES) {
      const d = Cfg.GNOMES[k];
      if (d.special || S.stage < d.min) continue;
      const w = k === 'gnome' ? Math.max(3, 10 - S.info.tier * 2) : d.w;
      list.push([k, w]); tot += w;
    }
    let r = Math.random() * tot;
    for (const [k, w] of list) { if ((r -= w) <= 0) return k; }
    return 'gnome';
  }
  function spawnGnome(type, opts) {
    opts = opts || {};
    const d = Cfg.GNOMES[type], info = S.info;
    const g = {
      type, def: d, state: 'walk', t: opts.t || 0, x0: opts.x0 != null ? opts.x0 : rand(0.1, 0.9), xT: rand(0.28, 0.72),
      speed: 0.105 * d.speed * info.speedMul * (S.boss ? 0.85 : 1),
      hp: d.hp + (type === 'tank' ? Math.floor(info.tier / 2) : 0), maxHp: 1,
      ph: rand(0, TAU), walk: rand(0, TAU), flash: 0, stun: 0, cloak: false, hasCookie: false,
      sx: 0, sy: 0, sc: 0.4, by: 0, rot: 0, alpha: 1, stealT: 0, dir: 1, life: 0, vx: 0, vy: 0, vr: 0
    };
    g.maxHp = g.hp;
    place(g);
    S.gnomes.push(g);
    return g;
  }
  function spawnGolden() {
    const d = Cfg.GNOMES.golden, left = Math.random() < 0.5;
    const g = {
      type: 'golden', def: d, state: 'run', t: 0.62, speed: 0, hp: d.hp, maxHp: d.hp, ph: rand(0, TAU), walk: 0,
      flash: 0, stun: 0, cloak: false, hasCookie: false, dir: left ? 1 : -1,
      sx: left ? -50 : W + 50, sc: 0.95, by: lerp(yH(), yP(), 0.62), sy: 0, rot: 0, alpha: 1, life: 0, vx: 0, vy: 0, vr: 0
    };
    g.sy = g.by; S.gnomes.push(g);
    txt(W / 2, H * 0.28, 'GOLDEN GNOME!', '#ffd23f', 44, 1.4);
    Sfx.power();
  }
  function place(g) {
    if (g.state !== 'walk') return;
    g.sc = lerp(0.36, 1.12, g.t);
    g.by = lerp(yH(), yP(), g.t);
    let x = lerp(g.x0, g.xT, g.t) * W;
    if (g.def.zig) x += Math.sin(S.time * 3 + g.ph) * 38 * g.sc;
    g.sx = x;
    g.sy = g.by - (g.def.fly ? (50 + Math.sin(S.time * 4 + g.ph) * 10) * g.sc : 0);
  }
  function faceOf(g) { const s = g.sc * g.def.size; return { x: g.sx, y: g.sy - 64 * s, r: 24 * s }; }

  function updateGnome(g, dt) {
    g.flash = Math.max(0, g.flash - dt); g.stun = Math.max(0, g.stun - dt);
    g.walk += dt * (g.state === 'flee' || g.state === 'run' ? 16 : 7 + g.def.speed * 4);
    switch (g.state) {
      case 'walk':
        if (g.stun <= 0) g.t += g.speed * dt;
        if (g.t >= 1) { g.t = 1; g.state = 'steal'; g.stealT = 0; g.sc = 1.12; g.by = yP(); g.sy = g.by; }
        place(g);
        g.cloak = !!g.def.cloak && ((S.time + g.ph * 2) % 2.2) > 1.45;
        g.alpha = g.cloak ? 0.22 : 1;
        break;
      case 'steal':
        g.stealT += dt;
        g.sy = g.by - Math.abs(Math.sin(g.stealT * 22)) * 6;
        if (g.stealT > 0.5) {
          if (S.cookies > 0) {
            S.cookies--; g.hasCookie = true;
            txt(g.sx, g.sy - 150, '-1 COOKIE!', '#ff5a5f', 34, 1.0);
            Sfx.steal(); shake(10); haptic(30);
          }
          g.state = 'flee'; g.dir = g.sx < W / 2 ? -1 : 1;
        }
        break;
      case 'flee':
        g.sx += g.dir * 300 * dt;
        g.sy = g.by - Math.abs(Math.sin(g.walk * 0.7)) * 12;
        if (g.sx < -90 || g.sx > W + 90) {
          g.dead = true;
          if (g.hasCookie) { S.stolen++; Save.get().stats.stolen++; Save.touch(); }
        }
        break;
      case 'run':
        g.sx += g.dir * 210 * dt;
        g.sy = g.by - Math.abs(Math.sin(g.walk * 0.6)) * 14;
        if (g.sx < -80 || g.sx > W + 80) g.dead = true;
        g.sparkT = (g.sparkT || 0) - dt;
        if (g.sparkT < 0) { g.sparkT = 0.06; part('star', g.sx + rand(-14, 14), g.sy - rand(20, 100), rand(-20, 20), rand(-30, 10), 0.5, 7, '#ffe14d', { g: 0, vr: 6 }); }
        break;
      case 'fly':
        g.life += dt;
        g.vy += 1500 * dt; g.sx += g.vx * dt; g.sy += g.vy * dt; g.rot += g.vr * dt;
        g.sc = Math.max(0.2, g.sc - dt * 0.35);
        g.alpha = clamp(1.25 - g.life, 0, 1);
        if (g.life > 1.2 || g.sy > H + 250) g.dead = true;
        // gnome bowling: a flying gnome knocks over friends
        if (g.life < 0.6 && !g.noBowl) {
          for (const o of S.gnomes) {
            if (o === g || o.state === 'fly' || o.cloak || o.dead || o.bowled === g) continue;
            const ox = o.sx, oy = o.sy - 40 * o.sc, gx = g.sx, gy = g.sy - 40 * g.sc;
            if (dist(ox, oy, gx, gy) < 34 * (g.sc + o.sc * o.def.size)) {
              o.bowled = g; o.hp -= 1; o.flash = 0.2;
              if (o.hp <= 0) { ko(o, { kind: 'flying' }, gx, gy); txt(o.sx, o.sy - 160 * o.sc, 'STRIKE!', '#7bed5b', 40, 1.0); }
            }
          }
        }
        break;
    }
  }

  function hitGnome(g, l, dmg, ix, iy) {
    g.hp -= dmg; g.flash = 0.2; S.hits++;
    bumpCombo();
    Sfx.hit(l.kind); haptic(12);
    const f = faceOf(g);
    if (g.hp > 0) {
      g.t = Math.max(0, g.t - 0.07); g.stun = 0.3;
      for (let i = 0; i < 6; i++) part('spark', f.x, f.y, rand(-200, 200), rand(-240, 40), 0.35, 5, '#fff', { g: 600 });
      txt(f.x, f.y - 40, pick(['OOF!', 'CLANG!', 'BONK!']), '#ffe14d', 30, 0.7);
      shake(4);
    } else ko(g, l, ix, iy);
  }

  function ko(g, l, ix, iy) {
    const f = faceOf(g), c = calc();
    const dir = (g.sx - ix) >= 0 ? 1 : -1;
    g.state = 'fly'; g.ouch = true; g.life = 0; g.alpha = 1;
    g.vx = dir * rand(160, 380); g.vy = -rand(520, 760); g.vr = dir * rand(5, 11);
    g.by = g.by || g.sy;
    S.kos++; S.faces++;
    Save.recordFace({ type: g.type, limb: l.kind, planet: S.info.planet.name, boss: false });
    if (l.kind === 'flying') bumpCombo();   // direct punches already bumped the combo on impact
    const mult = 1 + Math.min(3, Math.floor(S.combo / 5) * 0.5);
    const gain = Math.round(g.def.crumbs * mult);
    S.crumbs += gain; Save.addCrumbs(gain);
    Sfx.ko(); shake(l.kind === 'nose' ? 14 : 8); S.hitstop = 0.05;
    const word = l.kind === 'foot' ? pick(['KICK!', 'WHAMMO!', 'BOOT!']) : l.kind === 'nose' ? 'BOOP!' : pick(['POW!', 'BAM!', 'SMACK!', 'WHAP!', 'THWACK!', 'KAPOW!', 'WHAM!']);
    txt(f.x, f.y - 30, word, pick(['#ffe14d', '#ff7a2b', '#ff5a5f', '#4cc3ff']), 52 * clamp(g.sc + 0.4, 0.8, 1.3), 0.8, rand(-0.25, 0.25));
    txt(f.x + 40, f.y + 20, '+' + gain, '#ffd9a0', 24, 0.8);
    for (let i = 0; i < 9; i++) part('star', f.x, f.y, rand(-340, 340), rand(-420, 120), rand(0.45, 0.8), rand(7, 14), pick(['#ffe14d', '#fff', '#ff9a3c', '#7fe3ff']), { g: 700, vr: rand(-10, 10) });
    for (let i = 0; i < 5; i++) part('crumb', f.x, f.y, rand(-200, 200), rand(-300, 0), rand(0.5, 0.9), rand(3, 6), '#b8782f', { g: 900, vr: rand(-12, 12) });
    part('ring', f.x, f.y, 0, 0, 0.3, 14, '#fff', { r1: 70 });
    if (g.hasCookie) {
      g.hasCookie = false; S.cookies = Math.min(S.maxCookies, S.cookies + 1); S.saved++; Save.get().stats.saved++; Save.touch();
      txt(f.x, f.y - 90, 'COOKIE SAVED!', '#7bed5b', 34, 1.2); Sfx.save();
    }
    if (g.def.special) { txt(f.x, f.y - 120, 'JACKPOT!', '#ffd23f', 48, 1.3); for (let i = 0; i < 20; i++) part('crumb', f.x, f.y, rand(-300, 300), rand(-500, -100), 1, rand(4, 7), '#ffd23f', { g: 800, vr: 8 }); }
    if (g.def.special || Math.random() < c.luck) spawnOrb(f.x, clamp(f.y, H * 0.3, H * 0.7));
    g.noBowl = l.kind === 'flying';           // bowling victims can't chain forever
  }

  function bumpCombo() {
    S.combo++; S.comboT = 2.4;
    if (S.combo > S.bestCombo) S.bestCombo = S.combo;
    Save.bestCombo(S.combo);
    if (S.combo >= 5 && S.combo % 5 === 0) {
      txt(W / 2, H * 0.4, S.combo + ' COMBO!', '#ff7a2b', 54, 1.1);
      Sfx.combo(S.combo);
    }
  }

  /* ===================== power-up orbs ===================== */
  function pickPower() {
    let tot = 0; const list = [];
    for (const k in Cfg.POWERS) { const p = Cfg.POWERS[k]; if (S.stage >= p.min) { list.push([k, p.w]); tot += p.w; } }
    let r = Math.random() * tot;
    for (const [k, w] of list) { if ((r -= w) <= 0) return k; }
    return 'turbo';
  }
  function spawnOrb(x, y) {
    S.orbs.push({ x: clamp(x, 50, W - 50), y, type: pickPower(), life: 7.5, bob: rand(0, TAU) });
  }
  function collectOrb(o) {
    const c = calc(), P = Cfg.POWERS[o.type];
    S.power[o.type] = Math.min(c.powerTime * 1.6, (S.power[o.type] > 0 ? S.power[o.type] : 0) + c.powerTime);
    o.dead = true;
    txt(o.x, o.y - 50, P.name + '!', P.color, 40, 1.4);
    part('ring', o.x, o.y, 0, 0, 0.5, 20, P.color, { r1: 120 });
    for (let i = 0; i < 12; i++) part('star', o.x, o.y, rand(-260, 260), rand(-260, 260), 0.7, rand(6, 11), P.color, { g: 0, vr: 8 });
    Sfx.power(); haptic(25);
  }

  /* ===================== impact ===================== */
  function impact(l) {
    const c = calc(), x = l.tx, y = l.ty;
    const radius = c.hitR * (l.kind === 'foot' ? 1.25 : l.kind === 'nose' ? 2.6 : 1);
    const dmg = c.dmg * (l.kind === 'nose' ? 1.5 : l.kind === 'foot' ? 1.15 : 1);
    let hit = 0;
    for (const g of S.gnomes) {
      if (g.dead || g.state === 'fly' || g.cloak) continue;
      const f = faceOf(g);
      if (dist(x, y, f.x, f.y) <= radius * 0.8 + f.r) { hitGnome(g, l, dmg, x, y); hit++; }
    }
    if (S.boss && bossHittable() && hitBoss(l, dmg, x, y, radius)) hit++;
    for (const o of S.orbs) if (!o.dead && dist(x, y, o.x, o.y) <= radius * 0.8 + 30) { collectOrb(o); hit++; }
    S.punches++;
    Save.recordPunch(hit > 0);
    if (l.kind === 'nose') {
      Sfx.boop(); shake(12);
      part('ring', x, y, 0, 0, 0.45, 20, '#ff2d55', { r1: radius * 1.5 });
      part('ring', x, y, 0, 0, 0.6, 10, '#ff9aa8', { r1: radius * 2.1 });
      txt(x, y - 60, 'BOOP!', '#ff2d55', 50, 0.8);
    }
    if (!hit) {
      Sfx.miss();
      if (S.combo >= 3) txt(x, y - 20, 'MISS', '#9aa7c2', 26, 0.6);
      S.combo = 0;
      part('puff', x, y, 0, -30, 0.3, 14, 'rgba(255,255,255,0.5)', {});
    }
  }

  /* ===================== boss ===================== */
  const bossHead = () => { const b = S.boss; return { x: b.x, y: b.y - 300 * b.sc, r: 80 * b.sc }; };
  const bossHittable = () => S.boss && S.boss.state !== 'enter' && S.boss.state !== 'exit';
  function say(str, dur) { S.quip = { str, t: dur || 1.8, max: dur || 1.8 }; }

  function hitBoss(l, dmg, ix, iy, radius) {
    const b = S.boss, h = bossHead();
    if (dist(ix, iy, h.x, h.y) > radius * 0.7 + h.r) return false;
    const stag = b.state === 'stagger';
    const d = dmg * (stag ? 2 : 1);
    b.flash = 0.18; b.shakeT = 0.25;
    Sfx.bossHit(); haptic(18); shake(7);
    bumpCombo();
    Save.recordFace({ type: 'boss', limb: l.kind, planet: S.info.planet.name, boss: true });
    S.faces++;
    if (b.state === 'beaten') {
      txt(h.x + rand(-40, 40), h.y - 20, pick(['DING!', 'TINK!', 'NOPE!']), '#fff', 34, 0.7);
      return true;
    }
    const before = b.hp;
    b.hp = Math.max(b.floor, b.hp - d);
    const dealt = before - b.hp;
    if (b.state === 'charge') b.stopHits++;
    const mult = 1 + Math.min(3, Math.floor(S.combo / 5) * 0.5);
    const gain = Math.round(1 * mult); S.crumbs += gain; Save.addCrumbs(gain);
    txt(h.x + rand(-50, 50), h.y - 30 - rand(0, 20), dealt > 0 ? '-' + (Math.round(dealt * 10) / 10) : '0', stag ? '#ffe14d' : '#fff', stag ? 44 : 34, 0.7);
    if (stag) txt(h.x, h.y - 90, pick(['SACKED!', 'TACKLED!', 'BLITZ!']), '#ffe14d', 40, 0.6);
    for (let i = 0; i < 6; i++) part('spark', h.x + rand(-40, 40), h.y + rand(-30, 30), rand(-300, 300), rand(-300, 100), 0.4, 5, '#fff', { g: 600 });
    if (b.hp <= b.floor) beginBeaten();
    return true;
  }
  function beginBeaten() {
    const b = S.boss;
    b.state = 'beaten'; b.beatenT = 0; b.dizzy = true; b.rage = false; b.charge = 0; b.crouch = 0;
    for (const g of S.gnomes) if (g.state !== 'fly') { g.state = 'fly'; g.vx = rand(-300, 300); g.vy = -rand(400, 700); g.vr = rand(-8, 8); g.life = 0; g.noBowl = true; g.ouch = true; g.hasCookie = false; }
    say(pick(["I'm... still... standing!", 'Just a scratch!', 'I have 1% left. That is plenty.', "You'll never take my gnomes!"]), 3);
    S.flash = 0.7; S.flashCol = '#fff'; S.hitstop = 0.18; shake(20);
    Sfx.sack();
  }

  function updateBoss(dt) {
    const b = S.boss;
    b.time += dt; b.flash = Math.max(0, b.flash - dt); b.shakeT = Math.max(0, (b.shakeT || 0) - dt);
    const baseY = H * 0.76;
    switch (b.state) {
      case 'enter':
        b.entry += dt / 1.7;
        b.y = lerp(-320, baseY, 1 - Math.pow(1 - Math.min(1, b.entry), 3));
        if (b.entry >= 1) { b.state = 'idle'; b.timer = b.idleDur; shake(18); Sfx.stomp(); say('AARON DONALD ARRIVES', 1.6); }
        return;
      case 'idle':
        b.swayPh += dt * (0.9 + S.info.tier * 0.12);
        b.x = W / 2 + Math.sin(b.swayPh) * 120;
        b.crouch = Math.max(0, b.crouch - dt * 3);
        b.timer -= dt; b.minionT -= dt;
        if (b.minionT <= 0) { b.minionT = b.minionGap; spawnGnome(Math.random() < 0.3 && S.stage >= 7 ? 'sprinter' : 'gnome', { t: 0.3, x0: clamp(b.x / W + rand(-0.15, 0.15), 0.1, 0.9) }); }
        if (b.timer <= 0) { b.state = 'windup'; b.timer = 0.9; say('HUT! HUT!', 0.9); Sfx.hut(); }
        break;
      case 'windup':
        b.crouch = Math.min(1, b.crouch + dt * 4);
        b.x += (W / 2 - b.x) * Math.min(1, dt * 4);
        b.timer -= dt;
        if (b.timer <= 0) { b.state = 'charge'; b.charge = 0; b.stopHits = 0; b.rage = true; Sfx.roar(); shake(10); }
        break;
      case 'charge':
        b.charge += dt / b.chargeDur;
        b.crouch = Math.max(0, b.crouch - dt * 3);
        b.x += (W / 2 - b.x) * Math.min(1, dt * 2);
        if (b.stopHits >= b.need) {
          b.state = 'stagger'; b.timer = 3.0; b.rage = false; b.dizzy = true;
          S.flash = 0.45; S.flashCol = '#fff'; shake(16); Sfx.sack(); S.hitstop = 0.1;
          say('SACKED! Hit him now!', 1.6);
        } else if (b.charge >= 1) {
          b.charge = 1;
          if (S.cookies > 0) { S.cookies--; txt(W / 2, yP() - 130, '-1 COOKIE!', '#ff5a5f', 44, 1.2); }
          S.flash = 0.5; S.flashCol = '#ff2d55'; shake(24); Sfx.stomp(); haptic(60);
          say('MINE!', 1.2);
          b.state = 'recover'; b.timer = 1.1; b.rage = false;
        }
        break;
      case 'stagger':
        b.charge = Math.max(0, b.charge - dt * 1.4);
        b.tilt = Math.sin(b.time * 10) * 0.06;
        b.timer -= dt;
        if (b.timer <= 0) { b.state = 'idle'; b.timer = b.idleDur; b.dizzy = false; b.tilt = 0; }
        break;
      case 'recover':
        b.charge = Math.max(0, b.charge - dt * 1.2);
        b.timer -= dt;
        if (b.timer <= 0) { b.state = 'idle'; b.timer = b.idleDur; }
        break;
      case 'beaten':
        b.beatenT += dt;
        b.charge = Math.max(0, b.charge - dt * 2);
        b.tilt = Math.sin(b.time * 8) * 0.1;
        if (b.beatenT > 2.4) {            // launches himself off the screen
          b.state = 'exit'; Sfx.sack();
          say("I'll be back! With snacks!", 1.6);
        }
        break;
      case 'exit':
        b.beatenT += dt;
        b.y -= (500 + (b.beatenT - 2.4) * 900) * dt; b.tilt += dt * 9; b.x += 120 * dt;
        if (b.y < -450 && !S.endT) { S.endT = 0.01; }
        if (S.endT) { S.endT += dt; if (S.endT > 0.5) finish(true); }
        break;
    }
    b.sc = 0.74 * (1 + 0.35 * b.charge);
    if (b.state !== 'exit' && b.state !== 'enter') b.y = baseY + b.charge * H * 0.08;
  }

  /* ===================== effects ===================== */
  function part(kind, x, y, vx, vy, life, size, color, o) {
    if (S.parts.length > 420) return;
    S.parts.push(Object.assign({ kind, x, y, vx, vy, life, max: life, size, color, rot: rand(0, TAU), vr: 0, g: 0 }, o || {}));
  }
  function txt(x, y, str, fill, size, life, rot) {
    S.texts.push({ x: clamp(x, 60, W - 60), y, str, fill, size, life, max: life, rot: rot || 0 });
  }
  function shake(n) { S.shake = Math.max(S.shake, n); }
  function haptic(ms) { if (Save.get().settings.haptics && navigator.vibrate) { try { navigator.vibrate(ms); } catch (e) { } } }

  /* ===================== main update ===================== */
  function frame(ts) {
    requestAnimationFrame(frame);
    let dt = (ts - last) / 1000; last = ts;
    if (!(dt > 0)) dt = 0.016;
    dt = Math.min(dt, 0.05);
    step(dt);
    render();
  }

  function step(dt) {
    if (S.hitstop > 0) { S.hitstop -= dt; dt *= 0.08; }
    S.anim += dt;
    updateAmb(dt);
    if (S.mode === 'menu') { updateFx(dt); Save.tick(dt); return; }
    if (S.mode === 'paused' || S.mode === 'won' || S.mode === 'lost') { Save.tick(dt); return; }

    if (S.mode === 'intro') {
      S.introT += dt;
      S.limbs.forEach(l => updateLimb(l, dt));
      if (S.boss) { S.boss.time += dt; if (S.introT > (S.info.isBoss ? 1.6 : 0.9)) updateBoss(dt); }
      updateFx(dt);
      if (S.introT >= (S.info.isBoss ? 2.8 : 1.9)) { setMode('playing'); if (S.boss && S.boss.state === 'enter') S.boss.entry = Math.max(S.boss.entry, 0); }
      return;
    }

    // playing / clear / fail
    S.time += dt; S.secs += dt;
    Save.addPlay(dt);
    const playing = S.mode === 'playing';
    if (S.flash > 0) S.flash = Math.max(0, S.flash - dt * 1.8);

    if (playing && S.mode === 'playing') {
      for (const k in S.power) if (S.power[k] > 0) S.power[k] = Math.max(0, S.power[k] - dt);
      if (S.combo > 0) { S.comboT -= dt; if (S.comboT <= 0) S.combo = 0; }
      if (DEBUG.bot) runBot(dt);
      if (S.tapBuf) { if (S.time - S.tapBuf.t > 0.16) S.tapBuf = null; else if (fireAt(S.tapBuf.x, S.tapBuf.y)) S.tapBuf = null; }

      if (S.boss) updateBoss(dt);
      else {
        S.spawnT -= dt; S.rushT -= dt;
        if (S.spawnT <= 0) {
          S.spawnT = S.info.gap * rand(0.8, 1.2);
          if (S.stage >= 2 && Math.random() < 0.04) spawnGolden(); else spawnGnome(pickType());
        }
        if (S.rushT <= 0 && S.kos < S.goal - 3) {
          S.rushT = rand(13, 19);
          const n = 3 + S.info.tier + (Math.random() < 0.5 ? 1 : 0);
          for (let i = 0; i < n; i++) setTimeout(() => { if (S.mode === 'playing') spawnGnome(pickType()); }, i * 200);
          txt(W / 2, H * 0.24, 'GNOME RUSH!', '#ff5a5f', 46, 1.3);
        }
      }
    } else if (S.mode === 'clear' || S.mode === 'fail') {
      S.endT += dt;
      if (S.boss) { S.boss.time += dt; }
    }

    for (const g of S.gnomes) updateGnome(g, dt);
    S.gnomes = S.gnomes.filter(g => !g.dead);
    for (const o of S.orbs) { o.life -= dt; if (o.life <= 0) o.dead = true; }
    S.orbs = S.orbs.filter(o => !o.dead);
    S.limbs.forEach(l => { if (limbActive(l) || l.st !== 'idle') updateLimb(l, dt); });
    updateFx(dt);

    if (playing && S.mode === 'playing') {
      if (!S.boss && S.kos >= S.goal) {
        setMode('clear'); S.endT = 0;
        S.flash = 0.35; S.flashCol = '#fff';
        for (const g of S.gnomes) if (g.state !== 'fly') { g.state = 'fly'; g.vx = rand(-300, 300); g.vy = -rand(400, 700); g.vr = rand(-8, 8); g.life = 0; g.noBowl = true; g.ouch = true; g.hasCookie = false; }
        Sfx.win();
      } else if (S.cookies <= 0 && !S.gnomes.some(g => g.hasCookie)) {
        setMode('fail'); S.endT = 0; S.flash = 0.5; S.flashCol = '#ff2d55';
        Sfx.lose();
      }
    } else if (S.mode === 'clear' && S.endT > 1.7) finish(true);
    else if (S.mode === 'fail' && S.endT > 1.7) finish(false);
  }

  function updateLimb(l, dt) {
    l.ox = l.hx * W; l.oy = H + 90;
    if (l.cd > 0) l.cd -= dt;
    const up = l.kind === 'hand' ? 34 : l.kind === 'foot' ? 20 : 12;
    const rx = l.hx * W, ry = H - up;
    if (l.st === 'idle') { l.px = rx; l.py = ry + Math.sin(S.anim * 3 + l.hx * 9) * 2; l.big = 0; }
    else if (l.st === 'out') {
      l.t += dt; const k = Math.min(1, l.t / l.dur), e = 1 - (1 - k) * (1 - k);
      l.px = lerp(l.sx, l.tx, e); l.py = lerp(l.sy, l.ty, e); l.big = k;
      if (k >= 1) {
        impact(l);
        l.st = 'back'; l.t = 0; l.dur = clamp(l.cdMax * 0.7, 0.07, 0.28); l.sx = l.tx; l.sy = l.ty;
      }
    } else {
      l.t += dt; const k = Math.min(1, l.t / l.dur), e = k * k * (3 - 2 * k);
      l.px = lerp(l.sx, rx, e); l.py = lerp(l.sy, ry, e); l.big = 1 - k;
      if (k >= 1) l.st = 'idle';
    }
  }

  function updateFx(dt) {
    S.shake = S.shake > 0.3 ? S.shake * Math.pow(0.002, dt) : 0;
    for (const p of S.parts) {
      p.life -= dt; p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
    }
    S.parts = S.parts.filter(p => p.life > 0);
    for (const t of S.texts) { t.life -= dt; t.y -= 38 * dt; }
    S.texts = S.texts.filter(t => t.life > 0);
    if (S.quip) { S.quip.t -= dt; if (S.quip.t <= 0) S.quip = null; }
  }
  function updateAmb(dt) {
    const kind = S.info && S.info.planet.amb;
    for (const a of S.amb) {
      const up = kind === 'ember' || kind === 'bubble';
      a.y += (up ? -a.vy : a.vy) * dt; a.x += a.vx * dt;
      if (a.y > 1.02) a.y = -0.02; if (a.y < -0.02) a.y = 1.02;
      if (a.x < -0.02) a.x = 1.02; if (a.x > 1.02) a.x = -0.02;
    }
  }

  /* ===================== finish ===================== */
  function finish(win) {
    const info = S.info, stats = Save.get().stats;
    let bonus = 0;
    if (win) {
      bonus = 20 + 5 * S.stage + S.cookies * 5 + (info.isBoss ? 100 * (info.tier + 1) : 0);
      S.crumbs += bonus; Save.addCrumbs(bonus);
      const sv = Save.get();
      if (S.stage + 1 > sv.stage) sv.stage = S.stage + 1;
      stats.levelsWon++;
      if (info.isBoss) stats.bossesBeaten++;
    } else stats.levelsLost++;
    Save.logLevel({ ts: Date.now(), stage: S.stage, faces: S.faces, secs: Math.round(S.secs), win, boss: info.isBoss });
    Save.save();
    const res = {
      win, stage: S.stage, info, faces: S.faces, kos: S.kos, punches: S.punches, hits: S.hits, bestCombo: S.bestCombo,
      crumbs: S.crumbs, bonus, secs: S.secs, cookies: S.cookies, maxCookies: S.maxCookies, stolen: S.stolen, saved: S.saved,
      nextSector: info.isBoss && win ? info.sector + 1 : null
    };
    setMode(win ? 'won' : 'lost');
    if (hooks.onResult) hooks.onResult(res);
  }

  /* ===================== pause ===================== */
  function pause() {
    if (S.mode !== 'playing' && S.mode !== 'intro') return;
    S.prevMode = S.mode; setMode('paused');
    if (hooks.onPause) hooks.onPause();
  }
  function resume() { if (S.mode === 'paused') { setMode(S.prevMode); last = performance.now(); } }

  /* ===================== debug bot (?bot=1) ===================== */
  function runBot(dt) {
    DEBUG.botT -= dt;
    if (DEBUG.botT > 0) return;
    DEBUG.botT = 0.16;
    const ts = targets().filter(t => dist(W / 2, H - 20, t.x, t.y) < calc().reach);
    if (!ts.length) return;
    const t = ts.sort((a, b) => b.y - a.y)[0];
    fireAt(t.x + rand(-10, 10), t.y + rand(-10, 10));
  }

  /* ===================== rendering ===================== */
  function render() {
    ctx.setTransform(cvs.width / W, 0, 0, cvs.height / H, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (S.shake > 0) ctx.translate(rand(-1, 1) * S.shake, rand(-1, 1) * S.shake);
    if (bg) ctx.drawImage(bg, 0, 0, W, H); else { ctx.fillStyle = '#0b0620'; ctx.fillRect(0, 0, W, H); }
    if (S.info) Art.drawAmbient(ctx, S.amb, S.info.planet.amb, W, H, S.anim);

    if (S.mode === 'menu') renderMenuScene();
    else renderWorld();
    ctx.restore();

    if (S.mode !== 'menu') {
      if (S.flash > 0) { ctx.globalAlpha = Math.min(0.8, S.flash); ctx.fillStyle = S.flashCol; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
      renderHUD();
      renderBanner();
    }
  }

  function renderMenuScene() {
    const t = S.anim;
    // keep the art between the tagline (~300) and the menu buttons, shrinking on short screens
    const my = Math.min(H * 0.64, H - 372), k = clamp((my - 300) / 230, 0.6, 1);
    const b = MENU_BOSS; b.y = my; b.x = W / 2; b.sc = 0.5 * k;
    Art.shadow(ctx, b.x, b.y, 4.2 * k, 0.35);
    Art.drawBoss(ctx, b, t);
    const gy = my + H * 0.02;
    [[104, 0.95 * k, 0], [W - 104, 0.95 * k, 2.1]].forEach(([x, sc, ph], i) => {
      Art.shadow(ctx, x, gy, sc * 1.3, 0.3);
      Art.drawGnome(ctx, { def: Cfg.GNOMES[i ? 'sprinter' : 'gnome'], x, y: gy, sc, t, ph, walk: t * 5 + ph, carry: true, alpha: 1 });
    });
    Art.drawPlate(ctx, W / 2, my + H * 0.02, 10, 0.75 * k, t, false);
  }

  function renderWorld() {
    const t = S.anim;
    // range ring
    if (S.mode === 'playing') {
      const c = calc();
      ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 3; ctx.setLineDash([10, 12]);
      ctx.beginPath(); ctx.arc(W / 2, H - 20, c.reach, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke(); ctx.restore();
    }
    // y-sorted entities
    const list = [];
    list.push({ y: yP() + 6, fn: () => Art.drawPlate(ctx, W / 2, yP(), S.cookies, 1, t, S.cookies <= 1 && S.mode === 'playing') });
    for (const g of S.gnomes) list.push({ y: (g.state === 'fly' ? g.by : g.by) || g.sy, g });
    if (S.boss) list.push({ y: S.boss.y, boss: true });
    list.sort((a, b) => a.y - b.y);
    for (const e of list) {
      if (e.fn) e.fn();
      else if (e.boss) {
        const b = S.boss;
        Art.shadow(ctx, b.x, Math.max(b.y, 0), b.sc * 4.2, 0.35);
        ctx.save();
        if (b.shakeT > 0) ctx.translate(rand(-1, 1) * 5, 0);
        Art.drawBoss(ctx, b, b.time);
        ctx.restore();
      } else drawGnomeEntity(e.g);
    }
    for (const o of S.orbs) Art.drawOrb(ctx, o, S.anim);
    for (const p of S.parts) drawPart(p);
    for (const l of S.limbs) if (limbActive(l) || l.st !== 'idle') Art.drawLimb(ctx, l, t);
    for (const tx of S.texts) {
      const k = 1 - tx.life / tx.max, pop = 1 + 0.45 * Math.pow(1 - Math.min(1, k * 4), 2);
      Art.text(ctx, tx.str, tx.x, tx.y, tx.size * pop, tx.fill, '#1a0a2e', tx.rot, Math.min(1, tx.life / 0.25));
    }
  }

  function drawGnomeEntity(g) {
    if (g.state !== 'fly') Art.shadow(ctx, g.sx, g.by || g.sy, g.sc * g.def.size, 0.28 * (g.alpha || 1));
    Art.drawGnome(ctx, {
      def: g.def, x: g.sx, y: g.sy, sc: g.sc, t: S.anim, ph: g.ph, walk: g.walk, rot: g.rot, alpha: g.alpha,
      ouch: !!g.ouch, carry: g.hasCookie, hp: g.hp, maxHp: g.maxHp, flash: g.flash,
      look: Math.max(-1.5, Math.min(1.5, (W / 2 - g.sx) / 120))
    });
  }

  function drawPart(p) {
    const k = p.life / p.max;
    ctx.save();
    switch (p.kind) {
      case 'star': ctx.globalAlpha = Math.min(1, k * 2); ctx.fillStyle = p.color; Art.star(ctx, p.x, p.y, p.size * (0.5 + k * 0.5), p.rot); ctx.fill(); break;
      case 'ring': { const r = p.size + (p.r1 - p.size) * (1 - k); ctx.globalAlpha = k; ctx.strokeStyle = p.color; ctx.lineWidth = 3 + 8 * k; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.stroke(); break; }
      case 'crumb': ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.globalAlpha = Math.min(1, k * 2); ctx.fillStyle = p.color; ctx.fillRect(-p.size, -p.size * 0.6, p.size * 2, p.size * 1.2); break;
      case 'puff': ctx.globalAlpha = k * 0.6; ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (2 - k), 0, TAU); ctx.fill(); break;
      default: ctx.globalAlpha = k; ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.size * k + 1, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  /* ---------- HUD ---------- */
  function pill(x, y, w, h, fill) { Art.rr(ctx, x, y, w, h, h / 2); ctx.fillStyle = fill; ctx.fill(); }

  function renderHUD() {
    const info = S.info, top = 10;
    ctx.save();
    // stage label
    Art.text(ctx, info.isBoss ? 'BOSS · SECTOR ' + info.sector : 'STAGE ' + S.stage + ' · SECTOR ' + info.sector, 18, top + 16, 24, '#fff', '#1a0a2e', 0, 1, 'left');
    Art.text(ctx, info.planet.name, 18, top + 40, 19, '#ffd9a0', '#1a0a2e', 0, 0.95, 'left');

    if (S.boss) {
      const b = S.boss, bw = 420, bx = (W - bw) / 2, by = top + 66;
      Art.text(ctx, 'AARON DONALD', W / 2, by - 8, 26, '#ffd23f', '#06143a');
      pill(bx - 4, by + 4, bw + 8, 30, '#06143a');
      const frac = b.hp / b.maxHp, atFloor = b.hp <= b.floor + 0.001;
      const fw = Math.max(7, (bw - 4) * frac);
      const grd = ctx.createLinearGradient(0, by, 0, by + 30); grd.addColorStop(0, '#ff6a6a'); grd.addColorStop(1, '#c4161c');
      ctx.save(); ctx.globalAlpha = atFloor ? 0.6 + 0.4 * Math.sin(S.anim * 12) : 1;
      Art.rr(ctx, bx - 2, by + 6, fw, 26, 13); ctx.fillStyle = grd; ctx.fill(); ctx.restore();
      if (b.state === 'charge') {
        const pw = bw * Math.min(1, b.stopHits / b.need);
        Art.rr(ctx, bx, by + 38, bw, 12, 6); ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fill();
        Art.rr(ctx, bx, by + 38, Math.max(8, pw), 12, 6); ctx.fillStyle = '#7bed5b'; ctx.fill();
        Art.text(ctx, 'STOP HIM! ' + b.stopHits + '/' + b.need, W / 2, by + 62, 22, '#fff', '#a30a2a');
      } else if (b.state === 'stagger') Art.text(ctx, 'DOUBLE DAMAGE!', W / 2, by + 52, 26, '#ffe14d', '#1a0a2e');
      else if (atFloor) Art.text(ctx, 'HE JUST WON’T GO DOWN…', W / 2, by + 52, 22, '#ff9a9a', '#1a0a2e');
    } else {
      const bw = 330, bx = (W - bw) / 2 + 20, by = top + 60;
      pill(bx - 4, by - 4, bw + 8, 28, 'rgba(0,0,0,0.55)');
      const f = Math.min(1, S.kos / S.goal);
      if (f > 0) { Art.rr(ctx, bx, by, Math.max(14, bw * f), 20, 10); const gg = ctx.createLinearGradient(0, by, 0, by + 20); gg.addColorStop(0, '#8dff6a'); gg.addColorStop(1, '#1fb455'); ctx.fillStyle = gg; ctx.fill(); }
      Art.text(ctx, S.kos + ' / ' + S.goal + ' GNOMES', bx + bw / 2, by + 11, 19, '#fff', '#0b3a1a');
    }

    // crumbs + power pills
    const rowY = top + (S.boss ? 150 : 100);
    Art.text(ctx, '🍪 ' + S.crumbs, 18, rowY, 24, '#ffd9a0', '#1a0a2e', 0, 1, 'left');
    let px = 18, py = rowY + 34;
    for (const k in S.power) {
      if (S.power[k] <= 0) continue;
      const P = Cfg.POWERS[k], tot = calc().powerTime;
      pill(px, py, 92, 30, 'rgba(0,0,0,0.6)');
      ctx.fillStyle = P.color; Art.rr(ctx, px + 2, py + 2, Math.max(8, 88 * Math.min(1, S.power[k] / tot)), 26, 13); ctx.globalAlpha = 0.55; ctx.fill(); ctx.globalAlpha = 1;
      ctx.font = '19px ' + Art.FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
      ctx.fillText(P.icon, px + 8, py + 16);
      Art.text(ctx, S.power[k].toFixed(1), px + 76, py + 16, 17, '#fff', '#000', 0, 1, 'right');
      py += 36;
    }

    // combo
    if (S.combo >= 3 && S.mode === 'playing') {
      const mult = 1 + Math.min(3, Math.floor(S.combo / 5) * 0.5);
      const pop = 1 + 0.25 * Math.max(0, S.comboT - 2.1) / 0.3;
      Art.text(ctx, 'x' + S.combo, W - 18, H * 0.34, 56 * pop, '#ff9a3c', '#3a0a00', 0.05, 1, 'right');
      Art.text(ctx, 'COMBO · ' + mult.toFixed(1) + 'x 🍪', W - 18, H * 0.34 + 38, 20, '#ffe14d', '#3a0a00', 0, 1, 'right');
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(W - 98, H * 0.34 + 56, 80, 6);
      ctx.fillStyle = '#ff9a3c'; ctx.fillRect(W - 98, H * 0.34 + 56, 80 * Math.max(0, S.comboT / 2.4), 6);
    }

    // cookie counter by the plate
    Art.text(ctx, S.cookies + ' / ' + S.maxCookies, W / 2, yP() + 54, 24, S.cookies <= 1 ? '#ff7a7a' : '#fff', '#1a0a2e');

    // boss quips
    if (S.quip) {
      const q = S.quip, a = Math.min(1, q.t / 0.3);
      Art.text(ctx, q.str, W / 2, H * 0.22, 40, '#fff', '#16377f', -0.03, a);
    }
    ctx.restore();
  }

  function renderBanner() {
    const info = S.info;
    let title, sub, sub2, color;
    if (S.mode === 'intro') {
      const k = S.introT / (info.isBoss ? 2.8 : 1.9);
      const a = k < 0.12 ? k / 0.12 : k > 0.85 ? (1 - k) / 0.15 : 1;
      const slide = (1 - Math.min(1, k / 0.15));
      if (info.isBoss) { title = 'BOSS FIGHT'; sub = 'AARON DONALD'; sub2 = 'He never goes down. Hit him anyway.'; color = '#ff3b3b'; }
      else { title = 'STAGE ' + S.stage; sub = info.planet.name; sub2 = 'Punch ' + S.goal + ' gnomes. Guard the cookies!'; color = '#ffd23f'; }
      drawBannerBox(title, sub, sub2, color, a, slide);
    } else if (S.mode === 'clear') {
      drawBannerBox('STAGE CLEAR!', '', '', '#7bed5b', Math.min(1, S.endT * 4), 0);
    } else if (S.mode === 'fail') {
      drawBannerBox('COOKIES GONE!', '', '', '#ff5a5f', Math.min(1, S.endT * 4), 0);
    }
  }
  function drawBannerBox(title, sub, sub2, color, a, slide) {
    ctx.save(); ctx.globalAlpha = a;
    const cy = H * 0.38;
    ctx.fillStyle = 'rgba(8,4,28,0.72)'; ctx.fillRect(0, cy - 90, W, 190);
    ctx.fillStyle = color; ctx.fillRect(0, cy - 92, W, 4); ctx.fillRect(0, cy + 98, W, 4);
    Art.text(ctx, title, W / 2 - slide * 300, cy - 30, 84, color, '#1a0a2e');
    if (sub) Art.text(ctx, sub, W / 2 + slide * 300, cy + 32, 40, '#fff', '#1a0a2e');
    if (sub2) Art.text(ctx, sub2, W / 2, cy + 74, 23, '#cfe0ff', '#1a0a2e');
    ctx.restore();
  }

  /* ===================== public API ===================== */
  function configureDebug(q) {
    if (q.has('bot')) DEBUG.bot = true;
    if (q.has('power')) { S.__power = q.get('power'); }
  }
  function fastForward(sec) { const n = Math.floor(sec * 60); for (let i = 0; i < n; i++) { step(1 / 60); if (i % 120 === 0) render(); } render(); }
  function grantAll() { const c = calc(); for (const k in S.power) S.power[k] = c.powerTime; }

  window.Game = {
    init, startStage, setMenuStage, pause, resume, resize,
    state: S, hooks, configureDebug, grantAll, fastForward,
    quit() { S.gnomes = []; S.orbs = []; S.parts = []; S.texts = []; S.boss = null; setMenuStage(Save.get().stage); }
  };
})();
