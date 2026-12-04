/* Things going wrong: spaghetti, cat, colour demands, and the two boss prints. */
(function () {
  'use strict';
  const PP = window.PP;
  const { clamp, lerp, dist, swipeHits, TAU } = PP.core;
  const D = PP.draw;
  const C = D.COL;

  // ----------------------------------------------------------------- STOP IT!
  PP.register({
    id: 'spaghetti', verb: 'STOP IT!', sub: 'Hit STOP when it turns to spaghetti. Not before!', move: 'poke', time: 6, floor: 3,
    bg: ['#4b4a86', '#26244d'],
    create(env) {
      const { rng, cx, cy, level: L, tempo, limit } = env;
      const color = rng.pick([C.orange, C.teal, C.pink, C.green]);
      const blowAt = limit * rng.range(0.32, 0.6);
      const fakes = [];
      for (let i = 1; i < L; i++) fakes.push(blowAt * (L === 2 ? rng.range(0.35, 0.6) : i === 1 ? 0.25 : 0.65));
      const s = { t: 0, blowAt, react: env.react([1.7, 1.4, 1.15][L - 1] / (0.7 + 0.3 * tempo), 0.55), blown: false, fakes, fake: 0, noodles: [], pressed: 0, hx: cx, by: cy + 122, early: false };
      return {
        s,
        down(p) {
          if (env.result || dist(p.x, p.y, cx, s.by) > 92) return;
          s.pressed = 1;
          env.shake(8);
          env.sfx('bonk');
          if (s.blown) env.win();
          else { s.early = true; env.lose('early'); }
        },
        update(dt) {
          s.t += dt;
          s.pressed = Math.max(0, s.pressed - dt * 4);
          s.fake = Math.max(0, s.fake - dt);
          if (env.result === 'win' || s.early) return;
          if (s.fakes.length && s.t >= s.fakes[0]) {
            s.fakes.shift();
            s.fake = 0.45;
            env.sfx('squeak');
          }
          if (!s.blown) {
            s.hx = cx + Math.sin(s.t * 7) * 40;
            if (s.t >= s.blowAt) {
              s.blown = true;
              env.sfx('alarm');
              for (let i = 0; i < 7; i++) s.noodles.push({ a: rng.range(-3.4, 0.3), k: rng.range(2, 6), ph: rng() * TAU, len: rng.range(70, 150) });
            }
          } else {
            s.hx = cx + Math.sin(s.t * 13) * 70;
            if (!env.result && s.t - s.blowAt > s.react) env.lose();
          }
        },
        draw(c) {
          const baseY = cy + 40;
          const grow = clamp(Math.min(s.t, s.blowAt) / s.blowAt, 0, 1);
          const h = 24 + grow * 82;
          D.box(c, 36, cy - 182, 16, 230, 6, C.steel);
          D.box(c, 308, cy - 182, 16, 230, 6, C.steel);
          D.box(c, 30, cy - 190, 300, 18, 8, C.steel);
          D.box(c, 50, baseY, 260, 18, 8, C.bed);
          // the innocent print
          D.box(c, cx - 38, baseY - h, 76, h, 8, color);
          c.fillStyle = 'rgba(0,0,0,0.15)';
          for (let y = baseY - 6; y > baseY - h + 4; y -= 7) c.fillRect(cx - 35, y, 70, 2.4);
          const mood = s.early ? 'sad' : s.blown && env.result !== 'win' ? 'panic' : env.result === 'win' ? 'happy' : 'open';
          D.eyes(c, cx, baseY - h + 18, 15, 8, mood, (s.hx - cx) / 70, -0.6);
          D.mouth(c, cx, baseY - h + 36, 18, s.blown ? mood : 'happy');
          const headY = baseY - h - 34;
          if (s.blown) {
            const t = Math.min(1, (s.t - s.blowAt) * 1.5 + 0.18);
            s.noodles.forEach((n) => {
              const pts = [];
              for (let i = 0; i <= 26; i++) {
                const u = (i / 26) * t;
                pts.push([s.hx + Math.cos(n.a) * n.len * u + Math.sin(u * n.k * 6 + n.ph) * 22 * u, headY + 28 + Math.sin(n.a) * n.len * u * 0.35 + u * u * 100 + Math.cos(u * n.k * 7) * 18 * u]);
              }
              D.noodle(c, pts, color, 5, 4);
            });
          }
          const sneeze = s.fake > 0 ? Math.sin(s.t * 60) * 7 : 0;
          D.box(c, s.hx - 30 + sneeze, headY - 22, 60, 36, 9, '#d9d3f5');
          D.poly(c, [[s.hx - 10 + sneeze, headY + 14], [s.hx + 10 + sneeze, headY + 14], [s.hx + sneeze, headY + 28]], C.brass);
          D.eyes(c, s.hx + sneeze, headY - 4, 11, 7, s.fake > 0 ? 'happy' : s.blown ? 'panic' : 'open', 0, 1);
          if (s.fake > 0) D.text(c, 'ah-choo!', s.hx + 62, headY - 30, 17, C.cream);
          // the big red button
          const press = s.pressed > 0 ? 9 : 0;
          D.oval(c, cx, s.by + 22, 82, 34, '#8c8aa8', 5);
          D.oval(c, cx, s.by + 8 + press, 66, 28, '#a3162b', 4);
          D.oval(c, cx, s.by - 6 + press, 66, 28, C.red, 4);
          D.text(c, 'STOP', cx, s.by - 6 + press, 30, '#fff');
        },
        ghost: () => (s.blown ? { kind: 'tap', at: [cx, s.by], ready: true } : null),
      };
    },
  });

  // -------------------------------------------------------------------- SHOO!
  PP.register({
    id: 'cat', verb: 'SHOO!', sub: 'Bonk the paws. Protect the vase!', move: 'poke', time: 5.2, survive: true,
    bg: ['#e0567a', '#93304f'],
    create(env) {
      const { rng, cx, cy, level: L, tempo } = env;
      const fur = rng.pick(['#ff9f45', '#8b86a8', '#3d3650', '#f2e3c6']);
      const s = { t: 0, paws: [], spawn: 0.2, every: env.react([1.15, 0.92, 0.76][L - 1] / tempo, 0.36), travel: env.react([2.0, 1.75, 1.55][L - 1] / (0.7 + 0.3 * tempo), 0.9), max: L === 1 ? 2 : 3, tx: cx, ty: cy + 40, knocked: 0, side: rng.int(3) };
      const pawPos = (p) => {
        const k = p.k;
        return [lerp(p.ox, s.tx + p.ex, k), lerp(p.oy, s.ty + p.ey, k) + Math.sin(k * 12) * 6];
      };
      function spawn() {
        s.side = (s.side + 1 + rng.int(2)) % 3;
        const side = s.side;
        const ox = side === 0 ? -40 : side === 1 ? 400 : rng.range(60, 300);
        const oy = side === 2 ? env.top - 60 : rng.range(cy - 90, cy + 140);
        const ang = Math.atan2(oy - s.ty, ox - s.tx);
        s.paws.push({ ox, oy, ex: Math.cos(ang) * 44, ey: Math.sin(ang) * 44, k: 0, back: false });
        env.sfx('meow');
      }
      return {
        s, pawPos,
        down(p) {
          if (env.result) return;
          const hit = s.paws.find((q) => !q.back && dist(p.x, p.y, ...pawPos(q)) < 52);
          if (hit) {
            hit.back = true;
            const [x, y] = pawPos(hit);
            env.sfx('bonk'); env.burst(x, y, C.yellow, 10); env.pop(x, y - 30, 'BONK!', C.yellow); env.buzz(22);
          }
        },
        update(dt) {
          s.t += dt;
          if (s.knocked) { s.knocked += dt; return; }
          if (!env.result) {
            s.spawn -= dt;
            if (s.spawn <= 0 && s.paws.filter((q) => !q.back).length < s.max) { spawn(); s.spawn = s.every; }
          }
          s.paws.forEach((q) => {
            if (env.result === 'win') q.back = true;
            q.k += (q.back ? -2.6 : 1 / s.travel) * dt;
            if (!env.result && !q.back && q.k >= 1) {
              s.knocked = 0.001;
              env.sfx('clank'); env.shake(12);
              env.lose();
            }
          });
          s.paws = s.paws.filter((q) => !(q.back && q.k <= 0));
        },
        onTimeout() { return true; },
        draw(c) {
          // the culprit, lurking
          const peek = env.top + 24 + Math.sin(s.t * 3) * 4;
          D.poly(c, [[cx - 62, peek + 14], [cx - 54, peek - 30], [cx - 20, peek + 2]], fur);
          D.poly(c, [[cx + 62, peek + 14], [cx + 54, peek - 30], [cx + 20, peek + 2]], fur);
          D.oval(c, cx, peek + 28, 64, 38, fur, 4);
          D.eyes(c, cx, peek + 22, 24, 13, env.result === 'lose' ? 'happy' : env.result === 'win' ? 'dead' : 'open', Math.sin(s.t * 2) * 0.6, 1);
          D.poly(c, [[cx - 7, peek + 38], [cx + 7, peek + 38], [cx, peek + 46]], C.pink, 2.5);
          D.box(c, cx - 92, s.ty + 62, 184, 20, 8, '#a5673f');
          D.box(c, cx - 76, s.ty + 80, 16, 70, 4, '#7d4a2c');
          D.box(c, cx + 60, s.ty + 80, 16, 70, 4, '#7d4a2c');
          const k = s.knocked;
          c.save();
          c.translate(cx + k * 190, s.ty + 62 + k * k * 520);
          c.rotate(k * 4);
          D.poly(c, [[-22, 0], [22, 0], [40, -38], [16, -72], [24, -96], [-24, -96], [-16, -72], [-40, -38]], C.teal, 4);
          c.fillStyle = 'rgba(0,0,0,0.15)';
          for (let y = -90; y < -4; y += 7) c.fillRect(-18, y, 36, 2.4);
          D.eyes(c, 0, -46, 12, 8, k ? 'dead' : env.result === 'win' ? 'happy' : s.paws.some((q) => q.k > 0.6) ? 'panic' : 'open');
          D.mouth(c, 0, -24, 18, k ? 'dead' : env.result === 'win' ? 'happy' : 'wavy');
          c.restore();
          s.paws.forEach((q) => {
            const [x, y] = pawPos(q);
            D.noodle(c, [[q.ox, q.oy], [x, y]], fur, 34, 8);
            D.circ(c, x, y, 28, fur, 4);
            D.oval(c, x, y + 6, 12, 10, C.pink, 2);
            for (let i = -1; i <= 1; i++) D.circ(c, x + i * 13, y - 11 + Math.abs(i) * 4, 5.5, C.pink, 2);
          });
        },
        ghost() {
          const q = s.paws.find((p) => !p.back && p.k > 0.25);
          return q ? { kind: 'tap', at: pawPos(q), ready: true } : null;
        },
      };
    },
  });

  // ----------------------------------------------------------------- FEED ME!
  const HUES = [['RED', '#ff4455'], ['BLUE', '#3d7bff'], ['GREEN', '#35d46a'], ['PINK', '#ff6fc0'], ['YELLOW', '#ffd23f'], ['PURPLE', '#9a5cff'], ['ORANGE', '#ff8a1f']];
  PP.register({
    id: 'color', verb: 'FEED ME!', sub: (L) => (L >= 3 ? 'Read the WORD. Ignore its colour!' : 'Tap the spool Bedward wants'), move: 'poke', time: 3.8, floor: 1.7,
    bg: ['#7047c9', '#3e2478'],
    create(env) {
      const { rng, cx, cy, level: L, tempo } = env;
      const n = [3, 4, 6][L - 1];
      const picks = rng.shuffle(HUES).slice(0, n);
      const want = rng.int(n);
      const ink = L >= 3 ? picks[(want + 1 + rng.int(n - 1)) % n][1] : picks[want][1];
      const slots = n === 3 ? [[-108, 80], [0, 80], [108, 80]] : n === 4 ? [[-72, 32], [72, 32], [-72, 136], [72, 136]] : [[-108, 32], [0, 32], [108, 32], [-108, 136], [0, 136], [108, 136]];
      const s = { t: 0, want, picked: -1, spools: picks.map((h, i) => ({ name: h[0], color: h[1], bx: cx + slots[i][0], by: cy + slots[i][1], x: 0, y: 0 })) };
      const place = () => s.spools.forEach((o, i) => {
        o.x = o.bx + (L >= 2 ? Math.sin(s.t * 3 * tempo + i * 1.9) * 11 : 0);
        o.y = o.by + (L >= 2 ? Math.cos(s.t * 3.7 * tempo + i * 2.3) * 7 : 0);
      });
      place();
      return {
        s,
        down(p) {
          if (env.result) return;
          const i = s.spools.findIndex((o) => dist(p.x, p.y, o.x, o.y) < 52);
          if (i < 0) return;
          s.picked = i;
          env.sfx('tap');
          if (i === want) { env.burst(s.spools[i].x, s.spools[i].y, s.spools[i].color, 18); env.win(); }
          else env.lose();
        },
        update(dt) { s.t += dt; if (!env.result) place(); },
        draw(c) {
          D.box(c, 130, cy - 184, 212, 100, 20, '#fff', 5);
          D.poly(c, [[142, cy - 100], [118, cy - 74], [170, cy - 88]], '#fff', 0);
          D.text(c, 'I want', 236, cy - 156, 24, C.ink, { lw: 0 });
          D.text(c, picks[want][0] + '!', 236, cy - 116, 40, ink, { maxW: 190, lw: 7 });
          D.bedward(c, 76, cy - 94, 0.74, env.result === 'win' ? 'happy' : env.result ? 'sad' : 'open', s.t);
          s.spools.forEach((o, i) => {
            const sel = s.picked === i;
            D.spool(c, o.x, o.y, sel ? 52 : 46, o.color, s.t * 0.7 + i);
            if (env.result === 'lose' && i === want) D.arrow(c, o.x, o.y - 90, o.x, o.y - 56, '#fff');
          });
        },
        ghost: () => null, // pointing at the answer would spoil it
      };
    },
  });

  // ------------------------------------------------------ BOSS: FIRST LAYER
  function resample(pts, step) {
    const out = [pts[0]];
    let carry = 0;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
      const len = Math.hypot(bx - ax, by - ay);
      let d = step - carry;
      while (d <= len) { out.push([lerp(ax, bx, d / len), lerp(ay, by, d / len)]); d += step; }
      carry = (carry + len) % step;
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  const SHAPES = {
    heart() {
      const p = [];
      for (let i = 0; i <= 100; i++) {
        const a = (i / 100) * TAU;
        p.push([16 * Math.pow(Math.sin(a), 3) * 8, -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) * 8 - 14]);
      }
      return p;
    },
    star() {
      const p = [];
      for (let i = 0; i <= 10; i++) {
        const a = -Math.PI / 2 + (i / 10) * TAU;
        const r = i % 2 ? 66 : 140;
        p.push([Math.cos(a) * r, Math.sin(a) * r + 8]);
      }
      return p;
    },
    boat: () => [[-130, 20], [-62, 20], [-62, -50], [-30, -50], [-30, -108], [8, -108], [8, -50], [56, -50], [56, 14], [132, 4], [92, 100], [-96, 100], [-130, 20]],
  };
  PP.register({
    id: 'firstlayer', verb: 'FIRST LAYER!', sub: 'Trace the line. Three smudges and it is scrap', move: 'drag', time: 18, floor: 13, boss: true,
    bg: ['#272244', '#120f26'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const shape = rng.pick(Object.keys(SHAPES));
      const color = rng.pick([C.orange, C.teal, C.pink, C.green]);
      const path = resample(SHAPES[shape](), 7).map((p) => [cx + p[0], cy + p[1]]);
      const s = { t: 0, path, i: 0, nx: path[0][0], ny: path[0][1], tol: env.tol([25, 21, 18][L - 1], 13), strikes: 3, drag: false, blobs: [] };
      return {
        s,
        down() { s.drag = true; },
        up() { s.drag = false; },
        move(p) {
          if (!s.drag || env.result) return;
          // big finger jumps are taken in small steps so nobody can skip the line
          const steps = Math.max(1, Math.ceil(Math.hypot(p.dx, p.dy) / 6));
          for (let k = 0; k < steps; k++) {
            s.nx += p.dx / steps;
            s.ny += p.dy / steps;
            let best = s.i, bd = Infinity;
            for (let j = Math.max(0, s.i - 4); j <= Math.min(path.length - 1, s.i + 6); j++) {
              const d = dist(s.nx, s.ny, path[j][0], path[j][1]);
              if (d < bd) { bd = d; best = j; }
            }
            if (bd > s.tol) {
              s.strikes--;
              s.blobs.push([s.nx, s.ny]);
              s.nx = path[s.i][0];
              s.ny = path[s.i][1];
              s.drag = false;
              env.sfx('clank'); env.shake(10); env.buzz(60);
              if (s.strikes <= 0) env.lose();
              else env.pop(s.nx, s.ny - 30, 'SMUDGE!', C.red);
              return;
            }
            if (best > s.i) {
              if (Math.floor(best / 5) !== Math.floor(s.i / 5)) env.sfx('tick');
              s.i = best;
            }
            if (s.i >= path.length - 2) { env.burst(s.nx, s.ny, color, 40); env.win(); return; }
          }
        },
        update(dt) { s.t += dt; },
        draw(c) {
          D.box(c, 18, cy - 156, 324, 308, 20, C.bed, 5);
          D.noodle(c, path, 'rgba(255,255,255,0.2)', s.tol * 2, 0);
          c.setLineDash([6, 9]);
          D.noodle(c, path.slice(s.i), '#fff', 3, 0);
          c.setLineDash([]);
          const doneAll = env.result === 'win';
          if (doneAll) { D.poly(c, path, color, 0); c.save(); D.model(c, 'duck', cx, cy + 46, 0.8, '#fff', { mood: 'happy' }); c.restore(); }
          D.noodle(c, path.slice(0, (doneAll ? path.length : s.i) + 1), color, 12, 5);
          s.blobs.forEach((b) => { D.circ(c, b[0], b[1], 14, color, 4); D.circ(c, b[0] + 9, b[1] + 6, 7, color, 3); });
          const [nx, ny] = [s.nx, s.ny];
          D.poly(c, [[nx - 16, ny - 28], [nx + 16, ny - 28], [nx + 4, ny - 3], [nx - 4, ny - 3]], C.brass);
          D.box(c, nx - 25, ny - 68, 50, 42, 10, C.orange);
          D.eyes(c, nx, ny - 48, 10, 7, env.result === 'lose' ? 'dead' : doneAll ? 'happy' : 'open', 0, 1);
          if (!env.result) {
            // the next stretch is drawn over the print head so it never hides where to go
            c.setLineDash([2, 8]);
            D.noodle(c, path.slice(s.i, s.i + 16), C.yellow, 5, 0);
            c.setLineDash([]);
            D.circ(c, nx, ny, 5, '#fff', 3);
          }
          for (let i = 0; i < 3; i++) D.circ(c, cx - 36 + i * 36, env.bottom - 4, 11, i < s.strikes ? C.green : C.red, 3);
          D.text(c, Math.round((s.i / (path.length - 2)) * 100) + '%', 318, env.bottom - 4, 18, C.yellow);
        },
        ghost: () => ({ kind: 'drag', from: path[s.i], to: path[Math.min(path.length - 1, s.i + 12)] }),
      };
    },
  });

  // -------------------------------------------------- BOSS: SPAGHETTI MONSTER
  PP.register({
    id: 'monster', verb: 'BOSS FIGHT!', sub: 'Slice the noodles. Poke the OPEN eye!', move: 'flick', time: 18, floor: 18, boss: true,
    bg: ['#8c1f3d', '#40091c'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const NOODLE = '#ffd36b';
      const s = {
        t: 0, mx: cx, my: cy - 82, bx: cx, by: cy + 172, arms: [], spawn: 0.5, every: env.react([1.45, 1.2, 1.02][L - 1], 0.75), travel: env.react([2.6, 2.3, 2.05][L - 1], 1.5),
        hp: 3 + L, max: 3 + L, boat: 3, open: false, eyeT: 1.0, hurt: 0, openFor: env.react([1.35, 1.15, 1.0][L - 1], 0.72), lane: rng.int(3),
      };
      function armPoints(a) {
        const full = D.bezier([s.mx + a.side * 46, s.my + 34], [s.mx + a.side * a.bow, s.my + 90], [s.bx - a.side * a.bow * 0.7, s.by - 120], [s.bx + a.side * 22, s.by - 40], 30);
        const n = Math.max(2, Math.round(a.k * 30) + 1);
        return full.slice(0, n).map((p, i) => [p[0] + Math.sin(i * 0.6 + s.t * 7 + a.ph) * 7 * Math.min(1, i / 5), p[1]]);
      }
      return {
        s, armPoints,
        down(p) {
          if (env.result || dist(p.x, p.y, s.mx, s.my) > 50) return;
          if (!s.open) { env.sfx('clank'); env.pop(s.mx, s.my - 66, 'SHUT!', '#fff'); return; }
          s.open = false; s.eyeT = 1.1; s.hp--; s.hurt = 0.35;
          env.sfx('bonk'); env.shake(10); env.burst(s.mx, s.my, C.red, 20); env.pop(s.mx, s.my - 70, s.hp ? 'OW!' : 'NOOOO', C.yellow); env.buzz(40);
          if (s.hp <= 0) env.win();
        },
        move(p) {
          if (env.result) return;
          s.arms.forEach((a) => {
            if (a.cut) return;
            const pts = armPoints(a);
            if (swipeHits(p.px, p.py, p.x, p.y, pts, 12)) {
              a.cut = 0.001; a.pts = pts;
              env.sfx('slice'); env.burst(p.x, p.y, NOODLE, 10); env.buzz(16);
            }
          });
        },
        update(dt) {
          s.t += dt;
          s.hurt = Math.max(0, s.hurt - dt);
          s.arms.forEach((a) => { if (a.cut) a.cut += dt; });
          s.arms = s.arms.filter((a) => a.cut < 0.5);
          if (env.result) return;
          s.eyeT -= dt;
          if (s.eyeT <= 0) { s.open = !s.open; s.eyeT = s.open ? s.openFor : 1.05; if (s.open) env.sfx('squeak'); }
          s.spawn -= dt;
          if (s.spawn <= 0) {
            s.spawn = s.every;
            s.lane = (s.lane + 1 + rng.int(2)) % 3;
            const side = s.lane - 1 || rng.sign() * 0.25;
            s.arms.push({ side, bow: rng.range(100, 165), k: 0, ph: rng() * TAU, cut: 0 });
          }
          s.arms.forEach((a) => {
            if (a.cut) return;
            a.k += dt / s.travel;
            if (a.k >= 1) {
              a.cut = 0.001; a.pts = armPoints(a);
              s.boat--;
              env.sfx('alarm'); env.shake(12); env.buzz(70); env.pop(s.bx, s.by - 80, 'THE BOAT!', C.red);
              if (s.boat <= 0) env.lose();
            }
          });
        },
        draw(c) {
          s.arms.forEach((a) => {
            if (a.cut) {
              c.save();
              c.globalAlpha = 1 - a.cut * 2;
              D.noodle(c, a.pts.map((p, i) => [p[0], p[1] + a.cut * a.cut * 500 * (i / a.pts.length)]), NOODLE, 14);
              c.restore();
              return;
            }
            const pts = armPoints(a);
            D.noodle(c, pts, a.k > 0.72 && Math.sin(s.t * 22) > 0 ? C.red : NOODLE, 14);
            const end = pts[pts.length - 1];
            D.circ(c, end[0], end[1], 13, C.red, 4);
          });
          // the beast
          const jx = s.hurt ? Math.sin(s.t * 80) * 9 : Math.sin(s.t * 2.2) * 5;
          const dead = env.result === 'win';
          for (let k = 0; k < 14; k++) {
            const pts = [];
            for (let i = 0; i <= 20; i++) {
              const a = (i / 20) * 4.6 + k * 0.47 + s.t * (k % 2 ? 0.5 : -0.4);
              const r = 34 + (k % 5) * 11 + Math.sin(i * 0.9 + s.t * 4 + k) * 9;
              pts.push([s.mx + jx + Math.cos(a) * r * 1.2, s.my + Math.sin(a) * r * 0.82 + (dead ? env.since() * 70 * (k % 4) : 0)]);
            }
            D.noodle(c, pts, k % 3 ? NOODLE : '#f4b942', 9, 4);
          }
          for (const d of [-1, 1]) D.circ(c, s.mx + jx + d * 74, s.my + 32, 21, '#a8432a', 4);
          if (s.open && !dead) {
            D.circ(c, s.mx + jx, s.my, 38, '#fff', 5);
            D.circ(c, s.mx + jx + Math.sin(s.t * 3) * 8, s.my + 8, 16, C.red, 4);
            D.circ(c, s.mx + jx + Math.sin(s.t * 3) * 8, s.my + 8, 7, C.ink, 0);
            c.beginPath();
            c.arc(s.mx + jx, s.my, 49 + Math.sin(s.t * 14) * 4, 0, TAU);
            c.strokeStyle = C.yellow;
            c.lineWidth = 5;
            c.stroke();
          } else {
            D.circ(c, s.mx + jx, s.my, 38, '#c9772f', 5);
            if (dead) D.eyes(c, s.mx + jx, s.my, 14, 10, 'dead');
            else D.noodle(c, [[s.mx + jx - 30, s.my + 4], [s.mx + jx, s.my + 13], [s.mx + jx + 30, s.my + 4]], '#c9772f', 5, 6);
          }
          D.model(c, 'boat', s.bx, s.by, 0.82, C.teal, { mood: dead ? 'happy' : env.result ? 'dead' : s.boat < 3 || s.arms.some((a) => a.k > 0.7) ? 'panic' : 'open' });
          D.box(c, 66, cy - 190, 228, 18, 8, '#2a0612');
          if (s.hp > 0) D.box(c, 69, cy - 187, (222 * s.hp) / s.max, 12, 6, C.red, 0);
          for (let i = 0; i < 3; i++) D.circ(c, 30 + i * 24, s.by - 4, 9, i < s.boat ? C.teal : '#2a0612', 3);
        },
        ghost() {
          if (s.open) return { kind: 'tap', at: [s.mx, s.my], ready: true };
          const a = s.arms.find((q) => !q.cut && q.k > 0.35);
          if (!a) return null;
          const pts = armPoints(a), m = pts[Math.floor(pts.length * 0.6)];
          return { kind: 'drag', from: [m[0] - 50, m[1]], to: [m[0] + 50, m[1]] };
        },
      };
    },
  });
})();
