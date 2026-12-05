/* The morning routine: everything that has to happen before anything gets printed.
 * Snooze, teeth, potty, pants, socks, shirt, shoes, fiber, ignition, back out, drive, and the drive-thru boss. */
(function () {
  'use strict';
  const PP = window.PP;
  const { clamp, lerp, dist, TAU } = PP.core;
  const D = PP.draw;
  const C = D.COL;
  const SKIN = '#ffc9a3';

  /** One swipe per touch, judged from where the touch started. dir: 'up' | 'down' | 'side'. */
  function swiper(dir, far) {
    let used = true;
    return {
      down() { used = false; },
      move(p) {
        if (used) return null;
        const dx = p.x - p.sx, dy = p.y - p.sy;
        const along = dir === 'side' ? Math.abs(dx) : dir === 'up' ? -dy : dy;
        const across = dir === 'side' ? Math.abs(dy) : Math.abs(dx);
        if (along < far || along < across) return null;
        used = true;
        return dir === 'side' ? Math.sign(dx) : 1;
      },
    };
  }

  // ----------------------------------------------------------------- SNOOZE!
  const BTN = 80; // snooze button sits this far above the middle of the clock
  PP.register({
    id: 'snooze', pack: 'morning', verb: 'SNOOZE!', sub: (L) => (L >= 2 ? 'Smack the button. It fights back!' : 'Smack the snooze button'), move: 'poke', time: 5, floor: 2.6,
    bg: ['#4650b0', '#1c2058'],
    create(env) {
      const { rng, cx, cy, level: L, tempo } = env;
      const s = {
        t: 0, bx: cx, by: cy + 40, x: cx, y: cy + 40, ox: cx, oy: cy + 40, hop: 1, lock: 0, left: L, total: L,
        r: env.tol([50, 43, 37][L - 1], 30), amp: [0, 34, 50][L - 1], spd: (1.7 + L * 0.5) * (0.8 + 0.2 * tempo), ph: rng() * TAU,
      };
      function place() {
        const k = clamp(s.hop, 0, 1);
        s.x = lerp(s.ox, s.bx, k) + Math.sin(s.t * s.spd + s.ph) * s.amp;
        s.y = lerp(s.oy, s.by, k) + Math.cos(s.t * s.spd * 1.3) * s.amp * 0.4 - Math.sin(k * Math.PI) * 60;
      }
      place();
      return {
        s,
        down(p) {
          if (env.result || s.lock > 0) return;
          if (dist(p.x, p.y, s.x, s.y - BTN) > s.r) {
            s.lock = 0.22; // mashing the pillow does not help
            env.sfx('boing'); env.pop(p.x, p.y - 20, 'mmph', C.cream);
            return;
          }
          s.left--;
          env.sfx('bonk'); env.shake(8); env.buzz(30); env.burst(s.x, s.y - BTN, C.yellow, 12);
          if (s.left <= 0) return env.win();
          env.pop(s.x, s.y - BTN - 20, 'BRRRING!', C.red);
          s.ox = s.bx; s.oy = s.by;
          s.bx = s.bx < cx ? rng.range(cx + 20, cx + 66) : rng.range(cx - 66, cx - 20);
          s.by = cy + rng.range(-10, 80);
          s.hop = 0;
        },
        update(dt) {
          s.t += dt;
          s.lock = Math.max(0, s.lock - dt);
          s.hop = Math.min(1, s.hop + dt * 4.5);
          if (!env.result) place();
        },
        draw(c) {
          const done = env.result === 'win';
          const jit = done ? 0 : Math.sin(s.t * 70) * 3.5;
          D.box(c, 24, cy + 128, 312, 60, 12, '#8a5a36');
          D.box(c, 40, cy + 142, 280, 10, 5, '#6d4426', 0);
          const x = s.x + jit, y = s.y;
          D.noodle(c, [[x - 42, y + 52], [x - 56, y + 80]], C.steel, 10);
          D.noodle(c, [[x + 42, y + 52], [x + 56, y + 80]], C.steel, 10);
          for (const d of [-1, 1]) D.oval(c, x + d * 50, y - 54, 26, 19, C.steel, 4, d * 0.6);
          D.circ(c, x, y, 66, done ? C.teal : C.pink, 5);
          D.circ(c, x, y, 52, C.cream, 4);
          D.eyes(c, x, y - 12, 19, 10, done ? 'happy' : env.result ? 'dead' : 'panic', Math.sin(s.t * 9), 0);
          D.mouth(c, x, y + 20, 28, done ? 'happy' : 'panic');
          const press = s.lock > 0 ? 0 : Math.sin(s.t * 12) * 2;
          D.box(c, x - 9, y - BTN + 4, 18, 20, 4, C.steel, 3);
          D.oval(c, x, y - BTN + press, s.r * 0.86, 17, C.red, 4);
          D.text(c, 'ZZZ', x, y - BTN + press, 13, '#fff', { lw: 3 });
          if (!env.result) D.text(c, 'BRRRING!', x + (x < cx ? 74 : -74), y - 64 + jit, 19, C.yellow, { rot: x < cx ? 0.25 : -0.25 });
          else if (done) D.text(c, 'z z z', x + 62, y - 80 - Math.sin(env.since() * 4) * 6, 24, '#fff');
          D.text(c, '6:00', 66, cy - 160, 34, '#7cffb2');
          for (let i = 0; s.total > 1 && i < s.total; i++) D.circ(c, 320 - i * 28, cy - 160, 9, i < s.total - s.left ? C.green : 'rgba(0,0,0,0.3)', 3);
        },
        ghost: () => ({ kind: 'tap', at: [s.x, s.y - BTN], ready: true }),
      };
    },
  });

  // ------------------------------------------------------------------ BRUSH!
  PP.register({
    id: 'teeth', pack: 'morning', verb: 'BRUSH!', sub: (L) => (L >= 3 ? 'Scrub the gunk. Watch the yawns!' : 'Scrub the gunk off every tooth'), move: 'scrub', time: 6, floor: 3.2,
    bg: ['#2bb6c9', '#13627c'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const teeth = [];
      for (let row = 0; row < 2; row++) for (let i = 0; i < 4; i++) teeth.push({ x: cx - 96 + i * 64, y: cy + (row ? 66 : -56), row, g: 0 });
      const dirty = rng.shuffle(teeth).slice(0, 2 + L);
      dirty.forEach((t) => { t.g = 1; t.rot = rng.range(-1, 1); });
      const s = { t: 0, teeth, items: dirty, need: 120 + L * 20, down: false, fx: cx, fy: cy, travel: 0, closed: false, warn: false, nag: 0 };
      return {
        s,
        down(p) { s.down = true; s.fx = p.x; s.fy = p.y; },
        move(p) {
          s.fx = p.x; s.fy = p.y;
          if (!s.down || env.result) return;
          if (s.closed) {
            if (s.nag <= 0) { s.nag = 0.5; env.pop(cx, cy, 'OPEN UP!', C.red); env.sfx('clank'); }
            return;
          }
          const moved = Math.min(70, Math.abs(p.dx) + Math.abs(p.dy) * 0.35);
          s.travel += moved;
          if (s.travel > 80) { s.travel = 0; env.sfx('squeak'); env.buzz(9); }
          s.items.forEach((t) => {
            if (t.g <= 0 || dist(p.x, p.y, t.x, t.y) > 52) return;
            t.g -= moved / s.need;
            if (t.g <= 0) { t.g = 0; env.sfx('good'); env.burst(t.x, t.y, '#fff', 12); env.pop(t.x, t.y, 'PING!', '#fff'); }
          });
          if (s.items.every((t) => t.g <= 0)) env.win();
        },
        up() { s.down = false; },
        update(dt) {
          s.t += dt;
          s.nag = Math.max(0, s.nag - dt);
          if (L < 3 || env.result) { s.closed = false; s.warn = false; return; }
          const k = s.t % 2.4;
          const was = s.closed;
          s.closed = k > 1.9;
          s.warn = k > 1.55 && !s.closed;
          if (s.closed && !was) env.sfx('boing');
        },
        draw(c) {
          const shake = s.warn ? Math.sin(s.t * 60) * 4 : 0;
          D.oval(c, cx + shake, cy + 6, 160, 150, '#e0567a', 6);
          D.oval(c, cx + shake, cy + 6, 142, 130, '#5a1230', 4);
          D.oval(c, cx + shake, cy + 112, 66, 30, '#ff7d9c', 0);
          s.teeth.forEach((t) => {
            D.box(c, t.x - 28 + shake, t.y - 34, 56, 68, 18, '#fffdf2', 4);
            if (t.g > 0) {
              c.save();
              c.globalAlpha = 0.3 + t.g * 0.7;
              D.oval(c, t.x + shake, t.y + 4, 20, 22, '#c9b829', 2.5, t.rot);
              D.circ(c, t.x - 8 + shake, t.y - 8, 9, '#a8c43a', 2);
              D.eyes(c, t.x + shake, t.y + 2, 7, 4.5, 'open', Math.sin(s.t * 3 + t.x), 0);
              c.restore();
            }
          });
          if (s.closed) {
            D.oval(c, cx, cy + 6, 146, 134, '#e0567a', 5);
            D.noodle(c, [[cx - 110, cy + 6], [cx - 40, cy + 18], [cx + 40, cy - 4], [cx + 110, cy + 8]], '#8c2358', 9);
            D.text(c, 'YAWN', cx, cy - 56, 34, C.cream);
          }
          const x = s.down ? s.fx : cx + Math.sin(s.t * 2.6) * 30, y = s.down ? s.fy : env.bottom - 14;
          D.noodle(c, [[x + 14, y + 18], [x + 96, y + 70]], C.purple, 18);
          D.box(c, x - 36, y + 2, 72, 22, 10, C.purple);
          for (let i = 0; i < 6; i++) D.box(c, x - 33 + i * 11.5, y - 20, 9, 24, 4, i % 2 ? '#fff' : C.teal, 2.5);
          if (s.down) for (let i = 0; i < 4; i++) D.circ(c, x + Math.sin(s.t * 14 + i * 2) * 44, y - 24 + Math.cos(s.t * 11 + i) * 14, 6 + (i % 2) * 3, '#fff', 2);
        },
        ghost() {
          const t = s.items.find((i) => i.g > 0);
          return t ? { kind: 'rub', at: [t.x, t.y] } : null;
        },
      };
    },
  });

  // --------------------------------------------------------------- GO POTTY!
  PP.register({
    id: 'potty', pack: 'morning', verb: 'GO POTTY!', sub: 'Aim for the bowl. Then yank the handle!', move: 'drag', time: 6.8, floor: 4,
    bg: ['#7bbf4a', '#3d6b24'],
    create(env) {
      const { rng, cx, cy, level: L, tempo } = env;
      const rx = env.tol([94, 82, 72][L - 1], 58);
      const s = {
        t: 0, phase: 'aim', bx: cx, by: cy + 6, rx, ry: rx * 0.66, ux: cx + rng.sign() * 22, uy: cy + 26, ax: cx, ay: cy,
        wob: [62, 72, 80][L - 1], spd: (1.5 + L * 0.3) * (0.85 + 0.15 * tempo), ph: rng() * TAU,
        fill: 0, need: 1.35 + L * 0.2, puddle: 0, spill: env.react([1.5, 1.25, 1.1][L - 1], 0.85), flow: false, drops: [], armed: false,
        hx: cx - 72, hy: cy - 138, pull: 0,
      };
      const inBowl = () => Math.pow((s.ax - s.bx) / s.rx, 2) + Math.pow((s.ay - s.by) / s.ry, 2) <= 1;
      function aim() {
        s.ax = s.ux + Math.sin(s.t * s.spd + s.ph) * s.wob + Math.sin(s.t * s.spd * 2.3) * s.wob * 0.35;
        s.ay = s.uy + Math.cos(s.t * s.spd * 1.6 + s.ph) * s.wob * 0.55;
      }
      aim();
      return {
        s,
        down() {
          if (env.result) return;
          if (s.phase === 'aim') s.flow = true;
          else { s.armed = true; s.pull = 0; }
        },
        move(p) {
          if (env.result) return;
          if (s.phase === 'aim') {
            s.ux = clamp(s.ux + p.dx, 20, 340);
            s.uy = clamp(s.uy + p.dy, env.top + 20, env.bottom - 20);
          } else if (s.armed) {
            s.pull = clamp(p.y - p.sy, 0, 70);
            if (s.pull >= 55) { env.sfx('flush'); env.shake(8); env.buzz(60); env.burst(s.bx, s.by, '#8fe0ff', 28); env.win(); }
          }
        },
        up() { s.flow = false; s.armed = false; if (!env.result) s.pull = 0; },
        update(dt) {
          s.t += dt;
          s.drops.forEach((d) => { d.life -= dt; });
          s.drops = s.drops.filter((d) => d.life > 0);
          if (env.result) return;
          aim();
          if (s.phase !== 'aim' || !s.flow) return;
          if (inBowl()) {
            s.fill = Math.min(s.need, s.fill + dt);
            if (s.fill >= s.need) { s.phase = 'flush'; s.flow = false; env.sfx('good'); env.pop(cx, cy - 70, 'NOW FLUSH!', C.yellow); }
          } else {
            s.puddle += dt;
            if (s.drops.length < 40 && Math.floor(s.puddle * 12) > Math.floor((s.puddle - dt) * 12)) { s.drops.push({ x: s.ax + rng.range(-12, 12), y: s.ay + rng.range(-8, 8), life: 4 }); env.sfx('splash'); }
            if (s.puddle >= s.spill) { env.shake(10); env.lose('puddle'); }
          }
        },
        draw(c) {
          // tank and handle
          D.box(c, cx - 84, cy - 178, 168, 82, 14, '#fff', 5);
          D.box(c, cx - 94, cy - 188, 188, 20, 9, '#e6ecff', 4);
          D.eyes(c, cx + 14, cy - 136, 20, 11, env.result === 'win' ? 'happy' : env.result ? 'dead' : s.puddle > 0 ? 'panic' : 'open', clamp((s.ax - cx) / 100, -1, 1), 1);
          const hy = s.hy + s.pull;
          D.noodle(c, [[cx - 46, s.hy], [s.hx - 22, hy]], C.steel, 12);
          D.circ(c, s.hx - 26, hy, 13, s.phase === 'flush' ? C.yellow : C.steel, 4);
          D.box(c, cx - 44, cy + 66, 88, 94, 22, '#e6ecff', 5);
          D.oval(c, s.bx, s.by, s.rx + 24, s.ry + 22, '#fff', 5);
          D.oval(c, s.bx, s.by, s.rx, s.ry, s.fill > 0 ? '#ffe96b' : '#bfe6ff', 4);
          if (env.result === 'win') {
            for (let k = 0; k < 3; k++) {
              c.beginPath();
              c.ellipse(s.bx, s.by, s.rx * (0.8 - k * 0.22), s.ry * (0.8 - k * 0.22), 0, env.since() * 12 + k * 2, env.since() * 12 + k * 2 + 4);
              c.strokeStyle = '#fff';
              c.lineWidth = 6;
              c.stroke();
            }
          }
          s.drops.forEach((d) => D.oval(c, d.x, d.y, 13, 8, 'rgba(255,224,60,0.9)', 2));
          if (s.phase === 'aim' && !env.result) {
            if (s.flow) {
              const pts = D.bezier([cx, env.bottom + 40], [cx, cy + 90], [(cx + s.ax) / 2, s.ay - 70], [s.ax, s.ay], 22);
              D.noodle(c, pts, '#ffe03c', 8, 4);
              D.circ(c, s.ax + Math.sin(s.t * 40) * 3, s.ay, 9, '#ffe03c', 3);
            }
            D.circ(c, s.ax, s.ay, 17, 'rgba(255,255,255,0.15)', 3);
            D.noodle(c, [[s.ax - 26, s.ay], [s.ax - 12, s.ay]], '#fff', 3, 3);
            D.noodle(c, [[s.ax + 12, s.ay], [s.ax + 26, s.ay]], '#fff', 3, 3);
            if (!s.flow) D.text(c, 'HOLD TO GO', cx, cy + 180, 17, C.cream);
          }
          if (s.phase === 'flush' && !env.result) {
            D.arrow(c, s.hx - 26, s.hy + 26, s.hx - 26, s.hy + 100, C.yellow);
            D.text(c, 'FLUSH!', s.hx + 32, s.hy + 112 + Math.sin(s.t * 12) * 4, 28, C.yellow);
          }
          // meters
          D.box(c, 322, cy - 90, 22, 200, 10, '#1d3311');
          const fk = s.fill / s.need;
          if (fk > 0) D.box(c, 325, cy + 107 - 194 * fk, 16, Math.max(8, 194 * fk), 6, '#ffe03c', 0);
          D.box(c, 16, cy - 90, 22, 200, 10, '#1d3311');
          const pk = clamp(s.puddle / s.spill, 0, 1);
          if (pk > 0) D.box(c, 19, cy + 107 - 194 * pk, 16, Math.max(8, 194 * pk), 6, C.red, 0);
          D.text(c, 'MESS', 30, cy + 128, 12, C.cream);
          D.text(c, 'DONE', 330, cy + 128, 12, C.cream);
        },
        ghost: () => (s.phase === 'flush' ? { kind: 'drag', from: [s.hx - 26, s.hy], to: [s.hx - 26, s.hy + 90] } : { kind: 'hold', at: [cx, cy + 130] }),
      };
    },
  });

  // ------------------------------------------------------------------ PANTS!
  PP.register({
    id: 'pants', pack: 'morning', verb: 'PANTS ON!', sub: (L) => (L >= 3 ? 'Swipe up the leg with the arrow. Then zip!' : 'Swipe up: one leg at a time. Then zip!'), move: 'flick', time: 5.8, floor: 3,
    bg: ['#e58a3a', '#95491a'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const first = rng.sign();
      const seq = [];
      for (let i = 0; i < 2 + L; i++) seq.push(L >= 3 ? rng.sign() : i % 2 ? -first : first);
      const color = rng.pick(['#3d6bd6', '#6b4bb0', '#2f8f6b', '#b04b6b']);
      const s = { t: 0, seq, i: 0, zipped: false, trip: 0, left: 0, right: 0 };
      const sw = swiper('up', 52);
      const raised = (side) => {
        const total = seq.filter((q) => q === side).length;
        return total ? seq.slice(0, s.i).filter((q) => q === side).length / total : s.i / seq.length;
      };
      return {
        s,
        down() { sw.down(); },
        move(p) {
          if (env.result || !sw.move(p)) return;
          if (s.i >= seq.length) {
            s.zipped = true;
            env.sfx('slice'); env.buzz(30); env.burst(cx, cy - 60, C.yellow, 20);
            return env.win();
          }
          const side = p.sx < cx ? -1 : 1;
          if (side !== seq[s.i]) {
            s.trip = 0.4;
            s.i = Math.max(0, s.i - 1);
            env.sfx('clank'); env.shake(9); env.pop(cx, cy, 'WHOOPS!', C.red);
            return;
          }
          s.i++;
          env.sfx('boing'); env.buzz(16);
          if (s.i >= seq.length) env.pop(cx, cy - 30, 'ZIP IT!', C.yellow);
        },
        update(dt) {
          s.t += dt;
          s.trip = Math.max(0, s.trip - dt);
          s.left = lerp(s.left, raised(-1), Math.min(1, dt * 18));
          s.right = lerp(s.right, raised(1), Math.min(1, dt * 18));
        },
        draw(c) {
          const lean = s.trip > 0 ? Math.sin(s.t * 40) * 12 : Math.sin(s.t * 3) * 3;
          const waist = cy - 76;
          D.circ(c, cx + lean, waist - 82, 33, SKIN, 5);
          D.noodle(c, [[cx - 24 + lean, waist - 108], [cx - 7 + lean, waist - 118], [cx + 2 + lean, waist - 109], [cx + 20 + lean, waist - 115]], '#6b4a2a', 9);
          for (const side of [-1, 1]) D.noodle(c, [[cx + side * 56 + lean, waist - 34], [cx + side * 92 + lean, waist - (s.trip > 0 ? 72 : -2)]], SKIN, 22, 8);
          D.box(c, cx - 66 + lean, waist - 52, 132, 76, 24, '#fff', 5);
          D.text(c, 'OK-ISH', cx + lean, waist - 27, 19, C.purple, { lw: 0 });
          for (const side of [-1, 1]) {
            const x = cx + side * 52;
            D.noodle(c, [[cx + side * 37 + lean, waist + 30], [x, cy + 132]], SKIN, 42, 9);
            D.oval(c, x + side * 12, cy + 146, 34, 17, SKIN, 4);
            for (let i = 0; i < 5; i++) D.noodle(c, [[cx + side * (40 + i * 3) + lean * 0.5, waist + 55 + i * 19], [cx + side * (46 + i * 3), waist + 51 + i * 19]], '#8a5a3a', 2, 0);
          }
          for (const side of [-1, 1]) {
            const k = side < 0 ? s.left : s.right;
            const top = lerp(cy + 112, waist, k);
            const x = cx + side * lerp(54, 38, k) + lean * k;
            D.poly(c, [[x - 34, top], [x + 34, top], [cx + side * 52 + 28, cy + 136], [cx + side * 52 - 28, cy + 136]], color, 5);
            D.box(c, x - 37, top - 8, 74, 17, 6, '#5a3a22', 4);
          }
          const up = s.left > 0.9 && s.right > 0.9;
          D.eyes(c, cx + lean, waist - 86, 13, 8, env.result === 'win' ? 'happy' : s.trip > 0 || env.result ? 'panic' : 'open', 0, 1);
          D.mouth(c, cx + lean, waist - 67, 16, env.result === 'win' ? 'happy' : s.trip > 0 ? 'panic' : 'wavy');
          if (up) {
            D.box(c, cx - 56 + lean, waist - 8, 112, 17, 6, '#5a3a22', 4);
            D.noodle(c, [[cx + lean, waist + 4], [cx + lean, waist + 56]], C.brass, 6);
            D.box(c, cx - 8 + lean, (s.zipped ? waist - 2 : waist + 48), 16, 20, 4, C.yellow, 3);
          }
          if (env.result) return;
          const bob = Math.sin(s.t * 11) * 7;
          if (s.i < seq.length) {
            const side = seq[s.i], x = cx + side * 126;
            D.arrow(c, x, cy + 120 + bob, x, cy + 20 + bob, C.yellow);
            D.text(c, side < 0 ? 'LEFT' : 'RIGHT', x, cy + 150, 18, C.yellow);
          } else {
            D.arrow(c, cx + 104, waist + 78 + bob, cx + 104, waist - 6 + bob, C.pink);
            D.text(c, 'ZIP!', cx + 104, waist + 108, 26, C.pink);
          }
          for (let i = 0; i <= seq.length; i++) D.circ(c, cx - seq.length * 12 + i * 24, env.bottom - 3, 8, i < s.i ? C.green : 'rgba(0,0,0,0.3)', 3);
        },
        ghost() {
          const x = s.i < seq.length ? cx + seq[s.i] * 70 : cx;
          return { kind: 'drag', from: [x, cy + 110], to: [x, cy + 10] };
        },
      };
    },
  });

  // ------------------------------------------------------------------ SOCKS!
  const SOCK_HUES = ['#ff4455', '#3d7bff', '#35d46a', '#ffd23f', '#9a5cff', '#ff8a1f'];
  const PATTERNS = ['stripes', 'dots', 'zigzag', 'check', 'toe'];
  function drawSock(c, x, y, hue, pattern, rot, glow) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    const shape = [[-20, -40], [16, -40], [16, 4], [36, 16], [36, 34], [20, 42], [-12, 34], [-20, 16]];
    if (glow) D.circ(c, 4, 0, 52, 'rgba(255,255,255,0.35)', 0);
    D.poly(c, shape, hue, 5);
    c.save();
    c.beginPath();
    shape.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    c.closePath();
    c.clip();
    c.fillStyle = '#fff';
    c.strokeStyle = '#fff';
    c.lineWidth = 5;
    if (pattern === 'stripes') for (let yy = -26; yy < 42; yy += 17) c.fillRect(-30, yy, 80, 7);
    else if (pattern === 'dots') for (let yy = -28; yy < 42; yy += 17) for (let xx = -18; xx < 40; xx += 17) { c.beginPath(); c.arc(xx + ((yy + 28) % 34 ? 8 : 0), yy, 4.2, 0, TAU); c.fill(); }
    else if (pattern === 'zigzag') {
      for (let yy = -24; yy < 44; yy += 22) {
        c.beginPath();
        for (let i = 0; i <= 8; i++) c[i ? 'lineTo' : 'moveTo'](-28 + i * 10, yy + (i % 2 ? -7 : 7));
        c.stroke();
      }
    } else if (pattern === 'check') {
      for (let i = 0; i < 6; i++) for (let j = 0; j < 7; j++) if ((i + j) % 2) c.fillRect(-24 + i * 11, -40 + j * 12, 11, 12);
    } else {
      // contrast heel and toe
      c.beginPath(); c.arc(40, 30, 21, 0, TAU); c.fill();
      c.beginPath(); c.arc(-19, 24, 15, 0, TAU); c.fill();
      c.fillRect(-30, -30, 60, 8);
    }
    c.restore();
    D.box(c, -22, -48, 40, 12, 5, '#fff', 3.5);
    c.restore();
  }
  PP.register({
    id: 'socks', pack: 'morning', verb: 'SOCKS!', sub: (L) => (L >= 3 ? 'Find the matching pair. One shot!' : 'Tap the two socks that match'), move: 'poke', time: 5.6, floor: 2.8,
    bg: ['#8a63d2', '#4a2f86'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const count = [6, 8, 9][L - 1];
      const hues = rng.shuffle(SOCK_HUES), pats = rng.shuffle(PATTERNS);
      const want = [hues[0], pats[0]];
      const styles = [want, want];
      const used = {};
      used[want.join()] = true;
      // past level 1 some of the wrong socks are nearly right
      const near = L === 1 ? [] : [[hues[0], pats[1]], [hues[1], pats[0]], [hues[0], pats[2]], [hues[2], pats[0]]].slice(0, L === 2 ? 2 : 4);
      near.forEach((st) => { styles.push(st); used[st.join()] = true; });
      for (let guard = 0; styles.length < count && guard < 500; guard++) {
        const st = [rng.pick(hues.slice(1)), rng.pick(pats.slice(1))];
        if (!used[st.join()]) { styles.push(st); used[st.join()] = true; }
      }
      const rows = count > 6 ? [-100, 14, 128] : [-52, 76];
      const slots = [];
      rows.forEach((dy) => [-106, 0, 106].forEach((dx) => slots.push([cx + dx, cy + dy])));
      const order = rng.shuffle(slots).slice(0, count);
      const socks = styles.map((st, i) => ({ hue: st[0], pat: st[1], bx: order[i][0] + rng.range(-10, 10), by: order[i][1] + rng.range(-8, 8), x: 0, y: 0, rot: rng.range(-0.45, 0.45) }));
      const s = { t: 0, socks, pair: [0, 1], pick: -1, chances: L >= 3 ? 1 : 2, found: false };
      const place = () => socks.forEach((o, i) => {
        o.x = o.bx + (L >= 3 ? Math.sin(s.t * 2.6 + i * 1.7) * 9 : 0);
        o.y = o.by + (L >= 3 ? Math.cos(s.t * 3.1 + i * 2.1) * 6 : 0);
      });
      place();
      return {
        s,
        down(p) {
          if (env.result) return;
          let i = -1, best = 54;
          socks.forEach((o, j) => { const d = dist(p.x, p.y, o.x, o.y); if (d < best) { best = d; i = j; } });
          if (i < 0) return;
          if (s.pick === i) { s.pick = -1; return; }
          if (s.pick < 0) { s.pick = i; env.sfx('tap'); return; }
          if (socks[i].hue === socks[s.pick].hue && socks[i].pat === socks[s.pick].pat) {
            s.found = [s.pick, i];
            env.burst(socks[i].x, socks[i].y, socks[i].hue, 18);
            return env.win();
          }
          s.pick = -1;
          s.chances--;
          env.sfx('clank'); env.shake(9);
          if (s.chances <= 0) env.lose('mismatch');
          else env.pop(socks[i].x, socks[i].y - 30, 'NOT A PAIR!', C.red);
        },
        update(dt) { s.t += dt; if (!env.result) place(); },
        draw(c) {
          D.box(c, 16, cy - 164, 328, 356, 22, '#b9884f', 5);
          D.box(c, 28, cy - 152, 304, 332, 16, '#6d4426', 0);
          socks.forEach((o, i) => {
            const hit = s.found && s.found.indexOf(i) >= 0;
            const reveal = env.result === 'lose' && i < 2;
            drawSock(c, o.x, o.y, o.hue, o.pat, o.rot + (hit ? Math.sin(env.since() * 20) * 0.2 : 0), s.pick === i || hit || reveal);
          });
          if (s.chances === 1 && L < 3 && !env.result) D.text(c, 'LAST CHANCE', cx, env.bottom - 2, 15, C.yellow);
        },
        ghost: () => null, // pointing at the pair would spoil it
      };
    },
  });

  // -------------------------------------------------------------- RAD SHIRT!
  const RAD = [['#2a2150', 'flames'], ['#35d46a', 'dino'], ['#3d7bff', 'shark'], ['#ff4f9a', 'bolt']];
  const LAME = [['#d8cbb0', 'BEIGE'], ['#b9bcc4', 'TAXES'], ['#cdbf9a', 'MEETING'], ['#a9b8a3', 'I ♥ HOA'], ['#c7c2cf', 'MEH'], ['#d9d0c1', 'SYNERGY'], ['#b4aaa0', 'DECAF']];
  function drawArt(c, art, t) {
    if (art === 'flames') {
      for (let i = 0; i < 5; i++) {
        const x = -48 + i * 24, h = 52 + (i % 2) * 24 + Math.sin(t * 14 + i) * 6;
        D.poly(c, [[x - 16, 74], [x - 6, 74 - h * 0.5], [x + 2, 74 - h], [x + 8, 74 - h * 0.45], [x + 16, 74]], i % 2 ? C.yellow : C.orange, 3);
      }
      D.text(c, 'RAD', 0, -4, 34, '#fff');
    } else if (art === 'dino') {
      D.oval(c, -6, 30, 38, 26, '#146b34', 3);
      D.box(c, 10, -28, 26, 52, 12, '#146b34', 3);
      D.box(c, 12, -36, 46, 28, 12, '#146b34', 3);
      D.poly(c, [[-38, 24], [-62, 56], [-24, 44]], '#146b34', 3);
      for (let i = 0; i < 4; i++) D.poly(c, [[-34 + i * 13, 8 - i * 5], [-28 + i * 13, -10 - i * 6], [-20 + i * 13, 4 - i * 5]], C.yellow, 2);
      D.circ(c, 36, -24, 5, '#fff', 2);
      D.text(c, 'RAWR', 0, 66, 18, '#fff');
    } else if (art === 'shark') {
      D.poly(c, [[-54, 14], [-10, -18], [4, -44], [16, -16], [52, 6], [20, 34], [-22, 36], [-56, 52], [-44, 24]], C.steel, 3);
      D.circ(c, 28, 2, 4.5, C.ink, 0);
      for (let i = 0; i < 5; i++) D.poly(c, [[8 + i * 8, 15], [12 + i * 8, 25], [16 + i * 8, 15]], '#fff', 1.5);
      D.text(c, 'CHOMP', 0, 66, 18, '#fff');
    } else {
      D.poly(c, [[12, -42], [-32, 18], [-4, 18], [-18, 70], [36, 2], [6, 2], [30, -42]], C.yellow, 4);
    }
  }
  function drawShirt(c, shirt, x, y, rot, t) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    D.noodle(c, [[0, -112], [0, -130], [10, -138]], C.steel, 5);
    D.noodle(c, [[-60, -92], [0, -114], [60, -92]], C.steel, 5);
    D.poly(c, [[-62, -96], [-26, -108], [0, -90], [26, -108], [62, -96], [112, -48], [84, -14], [66, -30], [66, 104], [-66, 104], [-66, -30], [-84, -14], [-112, -48]], shirt.color, 5);
    if (shirt.rad) drawArt(c, shirt.art, t);
    else {
      D.text(c, shirt.art, 0, 4, 22, '#6b6458', { lw: 0, maxW: 112 });
      for (let i = 0; i < 4; i++) D.circ(c, 0, 34 + i * 18, 3.5, '#8f877a', 0);
    }
    c.restore();
  }
  PP.register({
    id: 'shirt', pack: 'morning', verb: 'RAD SHIRT!', sub: 'Swipe left on lame. Swipe right on RAD!', move: 'flick', time: 5.6, floor: 2.8,
    bg: ['#25a891', '#10584c'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const lame = rng.shuffle(LAME).slice(0, 1 + L).map((q) => ({ rad: false, color: q[0], art: q[1] }));
      const r = rng.pick(RAD);
      const queue = lame.slice();
      queue.splice(1 + rng.int(lame.length), 0, { rad: true, color: r[0], art: r[1] });
      const s = { t: 0, queue, gone: null, goneT: 0, goneDir: 0, drag: 0, worn: null };
      const sw = swiper('side', 60);
      return {
        s,
        down() { sw.down(); s.drag = 0; },
        up() { s.drag = 0; },
        move(p) {
          if (env.result) return;
          s.drag = clamp(p.x - p.sx, -60, 60);
          const dir = sw.move(p);
          if (!dir) return;
          s.drag = 0;
          const top = s.queue[0];
          if (dir > 0) {
            s.worn = top;
            if (top.rad) { env.burst(cx, cy, C.yellow, 34); env.sfx('good'); return env.win(); }
            return env.lose('lame');
          }
          s.queue.shift();
          s.queue.push(top);
          s.gone = top; s.goneT = 0; s.goneDir = -1;
          env.sfx('slice'); env.buzz(10);
          if (top.rad) env.pop(cx, cy, 'THAT WAS RAD!', C.red);
        },
        update(dt) {
          s.t += dt;
          if (s.gone) { s.goneT += dt; if (s.goneT > 0.28) s.gone = null; }
        },
        draw(c) {
          D.noodle(c, [[20, cy - 150], [340, cy - 150]], C.brass, 8);
          const y = cy - 12;
          const top = s.queue[0];
          if (s.queue.length > 1 && !env.result) {
            c.save();
            c.globalAlpha = 0.4;
            drawShirt(c, s.queue[1], cx + 40, y - 6, 0.09, s.t);
            c.restore();
          }
          if (env.result) {
            const w = s.worn || top;
            drawShirt(c, w, cx, y, env.result === 'win' ? Math.sin(env.since() * 12) * 0.1 : 0, s.t);
            D.eyes(c, cx, y - 142, 20, 12, env.result === 'win' ? 'happy' : 'dead');
          } else drawShirt(c, top, cx + s.drag, y, s.drag * 0.003 + Math.sin(s.t * 4) * 0.03, s.t);
          if (s.gone) drawShirt(c, s.gone, cx + s.goneDir * s.goneT * 1300, y, s.goneDir * s.goneT * 2.4, s.t);
          if (env.result) return;
          D.box(c, 20, cy + 128, 124, 46, 23, '#8c8aa8', 4);
          D.text(c, '← LAME', 82, cy + 151, 21, '#fff');
          D.box(c, 216, cy + 128, 124, 46, 23, C.pink, 4);
          D.text(c, 'RAD →', 278, cy + 151, 21, '#fff');
        },
        ghost() {
          const rad = s.queue[0].rad;
          return { kind: 'drag', from: [rad ? 110 : 250, cy + 30], to: [rad ? 260 : 100, cy + 30] };
        },
      };
    },
  });

  // ------------------------------------------------------------------ SHOES!
  function drawShoe(c, x, y, side, color) {
    c.save();
    c.translate(x, y);
    c.scale(side, 1);
    D.poly(c, [[-30, -28], [4, -30], [16, -8], [42, 0], [48, 20], [-32, 22]], color, 5);
    D.box(c, -36, 16, 88, 15, 7, '#fff', 4);
    D.noodle(c, [[-4, -18], [14, -12]], '#fff', 4);
    D.noodle(c, [[2, -6], [22, -1]], '#fff', 4);
    c.restore();
    D.circ(c, x - side * 14, y - 3, 13, '#fff', 3);
    D.text(c, side < 0 ? 'L' : 'R', x - side * 14, y - 2, 17, C.ink, { lw: 0 });
  }
  PP.register({
    id: 'shoes', pack: 'morning', verb: 'SHOES!', sub: 'Drag each shoe onto the right foot', move: 'drag', time: 6, floor: 3,
    bg: ['#d6566b', '#852b40'],
    create(env) {
      const { rng, cx, cy, level: L, tempo } = env;
      const color = rng.pick([C.blue, C.green, C.orange, C.purple]);
      const kinds = ['L', 'R'];
      if (L >= 2) kinds.push('banana');
      if (L >= 3) kinds.push('fish');
      const xs = kinds.length === 2 ? [-80, 80] : kinds.length === 3 ? [-108, 0, 108] : [-120, -40, 40, 120];
      const mixed = rng.shuffle(kinds);
      // four things on the floor need two clear rows
      const row = (i) => (kinds.length > 3 ? cy + 98 + (i % 2) * 58 : cy + 118 + (i % 2) * 22);
      const items = mixed.map((k, i) => ({ kind: k, side: k === 'L' ? -1 : k === 'R' ? 1 : 0, x: cx + xs[i], y: row(i), hx: cx + xs[i], hy: row(i), on: false }));
      const s = { t: 0, items, held: null, tol: env.tol([54, 46, 39][L - 1], 29), sway: L >= 3 ? 24 : 0, spd: 2.1 * (0.8 + 0.2 * tempo) };
      const foot = (side) => [cx + side * 76 + Math.sin(s.t * s.spd + (side < 0 ? 0 : 2.4)) * s.sway, cy - 38];
      return {
        s, foot,
        down(p) {
          if (env.result) return;
          let best = null, bd = Infinity;
          items.forEach((it) => {
            if (it.on) return;
            const d = dist(p.x, p.y, it.x, it.y);
            if (d < bd) { bd = d; best = it; }
          });
          s.held = best;
          if (best) env.sfx('tap');
        },
        move(p) {
          if (env.result || !s.held) return;
          s.held.x = clamp(s.held.x + p.dx, 20, 340);
          s.held.y = clamp(s.held.y + p.dy, env.top + 10, env.bottom);
        },
        up() {
          const it = s.held;
          s.held = null;
          if (!it || env.result) return;
          const near = [-1, 1].find((side) => dist(it.x, it.y, ...foot(side)) <= s.tol);
          if (near === undefined) return;
          const taken = items.some((o) => o.on && o.side === near);
          if (it.side === near && !taken) {
            it.on = true;
            env.sfx('good'); env.buzz(25); env.burst(it.x, it.y, color, 14);
            if (items.filter((o) => o.on).length === 2) env.win();
            return;
          }
          env.sfx('clank'); env.shake(7);
          env.pop(it.x, it.y - 40, it.side ? 'WRONG FOOT!' : it.kind === 'fish' ? 'THAT IS A FISH' : 'NOT A SHOE!', C.red);
          it.x = it.hx; it.y = it.hy;
        },
        update(dt) {
          s.t += dt;
          items.forEach((it) => {
            if (it.on) [it.x, it.y] = foot(it.side);
            else if (it !== s.held) { it.x = lerp(it.x, it.hx, Math.min(1, dt * 5)); it.y = lerp(it.y, it.hy, Math.min(1, dt * 5)); }
          });
        },
        draw(c) {
          D.box(c, 14, cy + 84, 332, 106, 20, '#7a2a3c', 0);
          for (const side of [-1, 1]) {
            const [fx, fy] = foot(side);
            D.noodle(c, [[cx + side * 40, env.top + 22], [fx - side * 12, fy - 10]], '#3d5a9c', 56, 9);
            D.poly(c, [[fx - 22, fy - 26], [fx + 14, fy - 26], [fx + side * 8 + 20, fy + 4], [fx + side * 30, fy + 20], [fx - 20, fy + 24]], '#fff4d6', 4);
            D.box(c, fx - 24, fy - 36, 42, 14, 6, side < 0 ? C.red : C.teal, 3.5);
            if (!items.some((o) => o.on && o.side === side)) {
              D.text(c, side < 0 ? 'L' : 'R', fx, fy + 54, 24, C.cream);
              c.setLineDash([7, 8]);
              c.beginPath();
              c.arc(fx, fy, s.tol, 0, TAU);
              c.strokeStyle = 'rgba(255,255,255,0.8)';
              c.lineWidth = 4;
              c.stroke();
              c.setLineDash([]);
            }
          }
          items.forEach((it) => {
            if (it.side) drawShoe(c, it.x, it.y, it.side, color);
            else if (it.kind === 'banana') {
              D.noodle(c, D.bezier([it.x - 32, it.y - 18], [it.x - 18, it.y + 22], [it.x + 20, it.y + 24], [it.x + 34, it.y - 8], 14), C.yellow, 20, 8);
              D.circ(c, it.x - 33, it.y - 20, 5, '#6b4a1d', 0);
            } else {
              D.oval(c, it.x - 5, it.y, 32, 17, '#7fc4e8', 4);
              D.poly(c, [[it.x + 22, it.y], [it.x + 44, it.y - 17], [it.x + 44, it.y + 17]], '#7fc4e8', 4);
              D.eyes(c, it.x - 18, it.y - 4, 5, 4.5, 'dead');
            }
          });
        },
        ghost() {
          const it = items.find((o) => o.side && !o.on);
          return it ? { kind: 'drag', from: [it.hx, it.hy], to: foot(it.side) } : null;
        },
      };
    },
  });

  // ------------------------------------------------------------------ FIBER!
  PP.register({
    id: 'fiber', pack: 'morning', verb: 'FIBER UP!', sub: 'Stir out the lumps. Then hold to chug!', move: 'twirl', time: 6.8, floor: 3.8,
    bg: ['#d9a441', '#8a5c17'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const gx = cx, gy = cy + 14;
      const s = { t: 0, phase: 'stir', prog: 0, need: [1.8, 2.3, 2.8][L - 1] * TAU, ang: 0, gx, gy, left: 1, gel: 0, set: env.react([2.4, 2.0, 1.75][L - 1], 1.35), held: false, lumps: [] };
      for (let i = 0; i < 9; i++) s.lumps.push({ a: rng() * TAU, r: rng.range(14, 52), y: rng.range(-52, 70), k: rng.range(7, 13) });
      const tw = PP.twirler(gx, gy);
      let touching = false, lastTick = 0;
      return {
        s,
        down(p) {
          if (env.result) return;
          if (s.phase === 'stir') { touching = true; tw.down(p); }
          else { s.held = true; env.sfx('tap'); }
        },
        move(p) {
          if (env.result || s.phase !== 'stir' || !touching) return;
          const d = tw.move(p);
          s.ang += d;
          s.prog += Math.abs(d);
          if (Math.abs(s.ang - lastTick) > 0.7) { lastTick = s.ang; env.sfx('splash'); env.buzz(8); }
          if (s.prog >= s.need) {
            s.phase = 'chug';
            touching = false;
            env.sfx('good'); env.pop(cx, cy - 90, 'CHUG IT!', C.yellow);
          }
        },
        up() { touching = false; s.held = false; tw.up(); },
        update(dt) {
          s.t += dt;
          if (env.result || s.phase !== 'chug') return;
          s.gel += dt;
          if (s.held) {
            const before = s.left;
            s.left = Math.max(0, s.left - dt / 0.85);
            if (Math.floor(before * 7) !== Math.floor(s.left * 7)) { env.sfx('boing'); env.buzz(15); }
            if (s.left <= 0) { env.burst(cx, cy - 60, C.orange, 22); return env.win(); }
          }
          if (s.gel >= s.set) { env.sfx('clank'); env.shake(9); env.lose('cement'); }
        },
        draw(c) {
          const k = clamp(s.prog / s.need, 0, 1);
          const gelK = s.phase === 'chug' ? clamp(s.gel / s.set, 0, 1) : 0;
          const tip = s.held && !env.result ? -0.5 : env.result === 'win' ? -1.1 : 0;
          D.box(c, 24, cy + 128, 312, 30, 10, '#6d4426');
          c.save();
          c.translate(gx, gy + 8);
          c.rotate(tip);
          D.poly(c, [[-82, -106], [82, -106], [66, 108], [-66, 108]], 'rgba(220,245,255,0.35)', 5);
          const level = lerp(96, -78, s.left);
          if (s.left > 0.02) {
            D.poly(c, [[-74 + (level + 78) * 0.075, level], [74 - (level + 78) * 0.075, level], [62, 101], [-62, 101]], gelK > 0.55 ? '#b9772a' : '#ffb13d', 3);
            s.lumps.forEach((q, i) => {
              if (i / s.lumps.length < k) return;
              const a = q.a + s.ang * 0.6;
              const y = clamp(q.y, level + 14, 86);
              D.circ(c, Math.cos(a) * q.r, y + Math.sin(a * 1.3) * 6, q.k, '#c97a22', 3);
            });
          }
          const mood = env.result === 'win' ? 'happy' : env.result ? 'dead' : gelK > 0.55 ? 'panic' : 'open';
          D.eyes(c, 0, 24, 24, 12, mood);
          D.mouth(c, 0, 55, 28, mood === 'open' ? 'wavy' : mood);
          c.restore();
          if (s.phase === 'stir') {
            const a = s.ang - Math.PI / 2;
            D.noodle(c, [[gx + Math.cos(a) * 30, gy + Math.sin(a) * 12 + 20], [gx + Math.cos(a) * 52, gy - 150 + Math.sin(a) * 14]], C.steel, 11);
            if (!env.result) D.arcArrow(c, gx, gy, 116, 1, C.cream, -Math.PI / 2 + s.t * 2);
            D.box(c, 50, env.bottom - 12, 260, 18, 8, '#4a300a');
            if (k > 0) D.box(c, 53, env.bottom - 9, Math.max(12, 254 * k), 12, 6, C.yellow, 0);
          } else if (!env.result) {
            D.text(c, 'HOLD TO CHUG', cx, cy - 150, 24, C.yellow, { scale: 1 + Math.sin(s.t * 14) * 0.05 });
            D.box(c, 50, env.bottom - 12, 260, 18, 8, '#4a300a');
            D.box(c, 53, env.bottom - 9, Math.max(12, 254 * (1 - gelK)), 12, 6, gelK > 0.55 ? C.red : C.green, 0);
            D.text(c, 'TURNING TO CEMENT', cx, env.bottom - 28, 13, C.cream);
          }
        },
        ghost: () => (s.phase === 'stir' ? { kind: 'circle', at: [gx, gy], r: 70, dir: 1 } : { kind: 'hold', at: [gx, gy + 20] }),
      };
    },
  });

  // --------------------------------------------------------------- START IT!
  PP.register({
    id: 'ignition', pack: 'morning', verb: 'START IT!', sub: 'Hold to crank. Let go the instant it VROOMS!', move: 'squeeze', time: 5.6, floor: 3.3,
    bg: ['#3f6fb5', '#1d3566'],
    create(env) {
      const { rng, cx, cy, level: L, tempo, limit } = env;
      const need = Math.min(rng.range(0.75, 1.5), limit * 0.36);
      const fakes = L === 1 ? [] : L === 2 ? [need * rng.range(0.4, 0.6)] : [need * 0.3, need * 0.65];
      const s = { t: 0, held: false, crank: 0, need, caught: false, since: 0, window: Math.max(0.36, env.react([0.75, 0.6, 0.5][L - 1], 0.36) / (0.85 + 0.15 * tempo)), fakes, next: 0, fake: 0, tick: 0 };
      return {
        s,
        down() { if (!env.result) { s.held = true; env.sfx('tap'); } },
        up() {
          if (!s.held || env.result) return;
          s.held = false;
          if (s.caught) { env.burst(cx, cy - 40, C.green, 30); env.shake(10); return env.win(); }
          env.sfx('boing'); env.pop(cx, cy + 20, s.fake > 0 ? 'FALSE ALARM!' : 'NOT YET!', C.cream);
          s.crank *= 0.4;
          s.next = s.fakes.filter((f) => f <= s.crank).length;
          s.fake = 0;
        },
        update(dt) {
          s.t += dt;
          s.fake = Math.max(0, s.fake - dt);
          if (env.result || !s.held) return;
          if (s.caught) {
            s.since += dt;
            if (s.since > s.window) { env.sfx('clank'); env.shake(14); env.lose('grind'); }
            return;
          }
          s.crank += dt;
          s.tick -= dt;
          if (s.tick <= 0) { s.tick = 0.13; env.sfx('crank'); env.buzz(12); }
          if (s.next < s.fakes.length && s.crank >= s.fakes[s.next]) { s.next++; s.fake = 0.32; env.sfx('clank'); }
          if (s.crank >= s.need) { s.caught = true; s.fake = 0; env.sfx('vroom'); env.shake(9); env.buzz(120); }
        },
        draw(c) {
          const running = s.caught && env.result !== 'lose';
          const j = s.held && !s.caught ? Math.sin(s.t * 55) * 5 : running ? Math.sin(s.t * 80) * 3 : 0;
          const y = cy - 58 + j;
          // the car, front on
          D.box(c, cx - 78, y - 100, 156, 74, 26, C.red, 5);
          D.box(c, cx - 62, y - 88, 124, 46, 12, '#bfe6ff', 4);
          D.eyes(c, cx, y - 64, 26, 12, env.result === 'lose' ? 'dead' : running ? 'happy' : s.held ? 'panic' : 'sad');
          D.box(c, cx - 120, y - 40, 240, 90, 28, C.red, 5);
          for (const d of [-1, 1]) {
            D.circ(c, cx + d * 82, y - 2, 19, running ? C.yellow : '#e6ecff', 4);
            D.box(c, cx + d * 92 - 20, y + 44, 40, 30, 9, '#231a3d', 4);
          }
          D.box(c, cx - 46, y + 4, 92, 30, 10, '#231a3d', 4);
          if (running) {
            D.text(c, 'VROOOM!', cx + j * 2, y - 130, 40, C.yellow, { rot: -0.08 });
            for (let i = 0; i < 5; i++) D.circ(c, cx + 128 + i * 15 + Math.sin(s.t * 20 + i) * 5, y + 52 - i * 11, 8 + i * 3, 'rgba(255,255,255,0.7)', 2);
          } else if (s.fake > 0) D.text(c, 'putt... putt', cx - 84, y - 128, 22, C.cream);
          else if (s.held) D.text(c, 'chugga chugga', cx + 80, y - 126, 18, '#fff', { rot: 0.1 });
          // the key
          const kx = cx, ky = cy + 110;
          D.circ(c, kx, ky, 62, s.caught && !env.result ? C.green : '#8c8aa8', 5);
          D.circ(c, kx, ky, 42, '#3a3358', 4);
          c.save();
          c.translate(kx, ky);
          c.rotate(s.held ? 1.15 + (s.caught ? 0 : Math.sin(s.t * 40) * 0.08) : 0);
          D.box(c, -11, -52, 22, 66, 9, C.brass, 4);
          D.circ(c, 0, -62, 21, C.brass, 4);
          D.circ(c, 0, -62, 7, '#3a3358', 3);
          c.restore();
          if (s.caught && !env.result) D.text(c, 'LET GO!', cx, ky + 82, 30, C.yellow, { scale: 1 + Math.sin(s.t * 30) * 0.08 });
          else if (!env.result) D.text(c, s.held ? 'cranking...' : 'HOLD', cx, ky + 82, 20, C.cream);
        },
        ghost: () => (s.caught ? null : { kind: 'hold', at: [cx, cy + 110] }),
      };
    },
  });

  // --------------------------------------------------------------- BACK OUT!
  PP.register({
    id: 'backout', pack: 'morning', verb: 'BACK OUT!', sub: 'Slide left and right. Hit nothing!', move: 'drag', time: 6, survive: true,
    bg: ['#4fae57', '#276b32'],
    create(env) {
      const { rng, cx, cy, level: L, limit } = env;
      const gap = Math.min(150, env.tol([150, 132, 116][L - 1], 100));
      const lead = env.react([1.45, 1.28, 1.15][L - 1], 0.85);
      const every = env.react([1.2, 1.02, 0.9][L - 1], 0.64);
      const count = clamp(Math.floor((limit - lead - 0.45) / every) + 1, 2, 2 + L);
      const carY = cy - 104, startY = env.bottom + 46, speed = (startY - carY) / lead;
      const lo = 40 + gap / 2, hi = 320 - gap / 2;
      const rows = [];
      // the first gap is never where the car already sits
      let prev = cx + rng.sign() * rng.range(gap / 2 - 22, hi - cx);
      for (let i = 0; i < count; i++) {
        if (i) {
          const dir = prev > cx ? -1 : 1;
          prev = clamp(prev + dir * rng.range(45, 100), lo, hi);
        }
        rows.push({ gc: prev, at: 0.15 + i * every, y: startY + 999, thing: rng.int(3) });
      }
      const s = { t: 0, x: cx, carY, gap, rows, crash: 0 };
      function junk(c, from, to, y, thing) {
        const w = to - from;
        if (w < 6) return;
        const n = Math.max(1, Math.round(w / 48)), each = w / n;
        for (let i = 0; i < n; i++) {
          const x = from + each * (i + 0.5), bw = each - 5;
          if (thing === 0) {
            D.box(c, x - bw / 2, y - 22, bw, 44, 9, '#5d6b78', 4);
            D.box(c, x - bw / 2 - 2, y - 28, bw + 4, 12, 5, '#7f8d9a', 3.5);
          } else if (thing === 1) {
            D.circ(c, x, y + 4, Math.min(22, bw / 2), '#2f8f4a', 4);
            D.poly(c, [[x - 12, y - 8], [x, y - 36], [x + 12, y - 8]], C.red, 3.5);
          } else {
            D.box(c, x - bw / 2, y - 18, bw, 38, 7, '#c98a4a', 4);
            D.noodle(c, [[x, y - 17], [x, y + 19]], '#8a5a2a', 5, 0);
          }
          D.eyes(c, x, y - 3, Math.min(8, bw / 5), 5, s.crash ? 'dead' : 'open');
        }
      }
      return {
        s,
        move(p) { if (!env.result) s.x = clamp(s.x + p.dx * 1.15, 68, 292); },
        update(dt) {
          s.t += dt;
          if (s.crash) { s.crash += dt; return; }
          rows.forEach((r) => { if (s.t >= r.at) r.y = startY - (s.t - r.at) * speed; });
          if (env.result) return;
          for (const r of rows) {
            if (Math.abs(r.y - carY) < 38 && (s.x - 28 < r.gc - s.gap / 2 || s.x + 28 > r.gc + s.gap / 2)) {
              s.crash = 0.001;
              env.sfx('clank'); env.shake(16); env.buzz(90); env.burst(s.x, carY + 30, C.yellow, 20);
              return env.lose();
            }
          }
          if (rows[rows.length - 1].y < carY - 70) { env.sfx('honk'); env.win(); }
        },
        onTimeout() { return true; },
        draw(c) {
          D.box(c, 40, -40, 280, env.H + 80, 0, '#8f8aa0', 4);
          for (let y = env.top - 40 + (60 - ((s.t * speed) % 60)); y < env.bottom + 40; y += 60) D.box(c, 177, y, 6, 28, 3, 'rgba(255,255,255,0.35)', 0);
          D.box(c, 56, env.top - 12, 248, 34, 6, '#6d4426', 4);
          D.text(c, 'GARAGE', cx, env.top + 5, 15, C.cream);
          if (!env.result) D.text(c, 'beep  beep  beep', cx, env.bottom - 4, 14, Math.sin(s.t * 12) > 0 ? C.yellow : C.cream);
          rows.forEach((r) => {
            if (r.y > env.bottom + 60 || r.y < env.top - 40) return;
            junk(c, 40, r.gc - s.gap / 2, r.y, r.thing);
            junk(c, r.gc + s.gap / 2, 320, r.y, r.thing);
          });
          c.save();
          c.translate(s.x, carY);
          c.rotate(s.crash ? Math.sin(s.crash * 20) * 0.2 : 0);
          for (const dx of [-30, 30]) for (const dy of [-28, 26]) D.box(c, dx - 7, dy - 13, 14, 26, 5, '#231a3d', 3);
          D.box(c, -28, -46, 56, 92, 20, C.red, 5);
          D.box(c, -20, -22, 40, 22, 7, '#bfe6ff', 3);
          D.box(c, -20, 14, 40, 16, 6, '#bfe6ff', 3);
          D.eyes(c, 0, -11, 10, 7, s.crash ? 'dead' : env.result === 'win' ? 'happy' : 'panic', 0, 1);
          for (const dx of [-17, 17]) D.circ(c, dx, 42, 6, '#fff', 3);
          c.restore();
        },
        ghost() {
          const r = rows.find((q) => q.y > carY - 38);
          const gc = r ? r.gc : cx;
          return { kind: 'drag', from: [cx, cy + 90], to: [cx + (gc - s.x), cy + 90] };
        },
      };
    },
  });

  // ------------------------------------------------------------------ DRIVE!
  PP.register({
    id: 'drive', pack: 'morning', verb: 'TO WORK!', sub: 'Tap left or right side to change lanes', move: 'poke', time: 6, survive: true,
    bg: ['#57a8d9', '#2a638c'],
    create(env) {
      const { rng, cx, cy, level: L, limit } = env;
      const lanes = [cx - 92, cx, cx + 92];
      const lead = env.react([1.55, 1.35, 1.2][L - 1], 0.9);
      const every = env.react([1.2, 1.02, 0.9][L - 1], 0.68);
      const count = clamp(Math.floor((limit - lead - 0.5) / every) + 1, 2, 2 + L);
      const carY = cy + 118, startY = env.top - 46, speed = (carY - startY) / lead;
      const waves = [];
      let open = 1;
      for (let i = 0; i < count; i++) {
        const was = open;
        open = was === 1 ? (rng() < 0.5 ? 0 : 2) : 1; // the way through is always one lane over
        const blocked = L === 1 ? [was] : [0, 1, 2].filter((l) => l !== open);
        waves.push({ open, blocked, at: 0.15 + i * every, y: startY - 999, color: rng.pick([C.yellow, C.purple, C.orange, C.teal, '#fff']), duck: L >= 2 && rng() < 0.35 });
      }
      const s = { t: 0, lane: 1, x: cx, carY, waves, crash: 0 };
      function car(c, x, y, color, mood) {
        for (const dx of [-28, 28]) for (const dy of [-24, 24]) D.box(c, x + dx - 6, y + dy - 12, 12, 24, 5, '#231a3d', 3);
        D.box(c, x - 27, y - 42, 54, 84, 19, color, 5);
        D.box(c, x - 19, y - 18, 38, 22, 7, '#bfe6ff', 3);
        D.eyes(c, x, y - 7, 9, 6.5, mood, 0, -1);
        D.box(c, x - 19, y + 16, 38, 13, 5, '#bfe6ff', 3);
      }
      return {
        s,
        down(p) {
          if (env.result) return;
          const was = s.lane;
          s.lane = clamp(s.lane + (p.x < cx ? -1 : 1), 0, 2);
          if (s.lane !== was) { env.sfx('slice'); env.buzz(12); }
        },
        update(dt) {
          s.t += dt;
          s.x = lerp(s.x, lanes[s.lane], Math.min(1, dt * 20));
          if (s.crash) { s.crash += dt; return; }
          waves.forEach((w) => { if (s.t >= w.at) w.y = startY + (s.t - w.at) * speed; });
          if (env.result) return;
          for (const w of waves) {
            if (Math.abs(w.y - carY) < 44 && w.blocked.indexOf(s.lane) >= 0) {
              s.crash = 0.001;
              env.sfx('clank'); env.shake(16); env.buzz(90); env.burst(s.x, carY - 40, C.yellow, 22);
              return env.lose();
            }
          }
          if (waves[waves.length - 1].y > carY + 66) { env.sfx('honk'); env.win(); }
        },
        onTimeout() { return true; },
        draw(c) {
          D.box(c, 32, -40, 296, env.H + 80, 0, '#55506b', 4);
          for (let y = env.top - 90 + ((s.t * speed) % 70); y < env.bottom + 40; y += 70) for (const x of [cx - 46, cx + 46]) D.box(c, x - 3, y, 6, 32, 3, C.cream, 0);
          waves.forEach((w) => {
            if (w.y < env.top - 50 || w.y > env.bottom + 60) return;
            w.blocked.forEach((l) => {
              if (w.duck) {
                D.oval(c, lanes[l], w.y + 8, 31, 22, C.yellow, 4);
                D.circ(c, lanes[l] + 10, w.y - 16, 18, C.yellow, 4);
                D.poly(c, [[lanes[l] + 26, w.y - 20], [lanes[l] + 44, w.y - 13], [lanes[l] + 25, w.y - 9]], C.orange, 3);
                D.eyes(c, lanes[l] + 9, w.y - 19, 7, 5, 'open');
              } else car(c, lanes[l], w.y, w.color, 'open');
            });
          });
          c.save();
          c.translate(s.x, carY);
          c.rotate(s.crash ? s.crash * 7 : (lanes[s.lane] - s.x) * 0.004);
          car(c, 0, 0, C.red, s.crash ? 'dead' : env.result === 'win' ? 'happy' : 'panic');
          c.restore();
          if (!env.result) {
            D.text(c, '◀', 16, carY, 28, C.cream);
            D.text(c, '▶', 344, carY, 28, C.cream);
          }
        },
        ghost() {
          const w = waves.find((q) => q.y > env.top - 40 && q.y < carY + 44 && q.blocked.indexOf(s.lane) >= 0);
          return w ? { kind: 'tap', at: [w.open > s.lane ? cx + 120 : cx - 120, cy + 40], ready: true } : null;
        },
      };
    },
  });

  // ------------------------------------------------------ BOSS: DRIVE-THRU
  const MENU = [
    { ask: 'WHAT SIZE?', opts: [['TINY', '#8fdcff'], ['MEDIUM', '#35d46a'], ['BUCKET', '#ff8a1f']] },
    { ask: 'WHAT DRINK?', opts: [['LATTE', '#d9a86c'], ['COLD BREW', '#5a7fd6'], ['MOCHA', '#c46a45'], ['DRIP', '#a9a6c4']] },
    { ask: 'ANY EXTRAS?', opts: [['OAT MILK', '#c9b27a'], ['SPRINKLES', '#ff4f9a'], ['EXTRA SHOT', '#a3162b'], ['WHIP', '#9a5cff']] },
  ];
  PP.register({
    id: 'drivethru', pack: 'morning', boss: true, verb: 'COFFEE!', sub: 'Remember your order. Then carry it gently!', move: 'drag', time: 19, floor: 14,
    bg: ['#5c3a28', '#2b1a12'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const asks = MENU.slice(0, L === 1 ? 2 : 3).map((m) => ({ ask: m.ask, opts: rng.shuffle(m.opts), want: 0 }));
      asks.forEach((a) => { a.want = rng.int(a.opts.length); });
      const peek = env.react([2.8, 2.4, 2.1][L - 1], 1.6);
      const start = [cx + 94, cy - 96], goal = [cx - 90, cy + 116];
      const s = {
        t: 0, stage: 'order', peek, q: 0, strikes: 3, asks, x: start[0], y: start[1], lx: start[0], ly: start[1], v: 0, spill: 0,
        vmax: env.tol([300, 260, 230][L - 1], 170), bumpIn: 1.5, bump: 0, bumps: L >= 2, held: false, goal, splash: [],
      };
      const btn = (i) => {
        const n = s.asks[s.q].opts.length;
        return [cx + (i % 2 ? 80 : -80), cy + (n > 2 ? 40 : 60) + Math.floor(i / 2) * 82];
      };
      function strike(msg) {
        s.strikes--;
        env.sfx('clank'); env.shake(11); env.buzz(70);
        if (s.strikes <= 0) env.lose(s.stage === 'order' ? 'order' : 'spill');
        else env.pop(cx, cy - 20, msg, C.red);
      }
      function toWindow() {
        s.x = s.lx = start[0]; s.y = s.ly = start[1]; s.v = 0; s.spill = 0; s.held = false;
      }
      return {
        s, btn,
        down(p) {
          if (env.result) return;
          if (s.stage === 'carry') { s.held = true; return; }
          if (s.peek > 0) return;
          const ask = s.asks[s.q];
          const i = ask.opts.findIndex((o, j) => { const [x, y] = btn(j); return Math.abs(p.x - x) < 76 && Math.abs(p.y - y) < 37; });
          if (i < 0) return;
          if (i !== ask.want) { strike('"SORRY, WHAT?"'); if (!env.result) s.peek = 0.9; return; }
          env.sfx('good'); env.burst(...btn(i), C.green, 12);
          s.q++;
          if (s.q >= s.asks.length) {
            s.q = s.asks.length - 1;
            s.stage = 'carry';
            env.pop(cx, cy - 20, 'GENTLY NOW...', C.yellow);
          }
        },
        move(p) {
          if (env.result || s.stage !== 'carry' || !s.held) return;
          s.x = clamp(s.x + p.dx, 30, 330);
          s.y = clamp(s.y + p.dy, env.top + 40, env.bottom - 30);
        },
        up() { s.held = false; },
        update(dt) {
          s.t += dt;
          s.splash.forEach((d) => { d.vy += 900 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.life -= dt; });
          s.splash = s.splash.filter((d) => d.life > 0);
          if (env.result) return;
          if (s.stage === 'order') { s.peek = Math.max(0, s.peek - dt); return; }
          const now = Math.hypot(s.x - s.lx, s.y - s.ly) / Math.max(dt, 0.001);
          s.lx = s.x; s.ly = s.y;
          s.v = lerp(s.v, now, Math.min(1, dt * 12));
          if (s.bumps) {
            s.bumpIn -= dt;
            if (s.bumpIn <= 0) { s.bump = 0.45; s.bumpIn = 2.3; env.sfx('boing'); env.shake(9); }
            s.bump = Math.max(0, s.bump - dt);
          }
          const rough = s.v > s.vmax ? (s.v / s.vmax - 1) * 2.6 : 0;
          const jolt = s.bump > 0 && s.bump < 0.36 && s.v > 55 ? 3 : 0;
          const was = s.spill;
          s.spill = clamp(s.spill + (rough + jolt) * dt - (rough || jolt ? 0 : 0.12 * dt), 0, 1);
          if (s.spill > was && s.splash.length < 30) { s.splash.push({ x: s.x + rng.range(-20, 20), y: s.y - 40, vx: rng.range(-130, 130), vy: rng.range(-230, -80), life: 0.6 }); if (rng() < 0.2) env.sfx('splash'); }
          if (s.spill >= 1) { strike('SPILLED!'); if (!env.result) toWindow(); return; }
          if (dist(s.x, s.y, s.goal[0], s.goal[1]) < 28) { s.x = s.goal[0]; s.y = s.goal[1]; env.burst(s.x, s.y - 40, C.yellow, 34); env.win(); }
        },
        draw(c) {
          if (s.stage === 'order') {
            D.box(c, 30, cy - 176, 300, 156, 18, '#231a3d', 5);
            const showing = s.peek > 0;
            D.text(c, showing ? 'YOUR USUAL:' : s.asks[s.q].ask, cx, cy - 150, 20, '#7cffb2');
            if (showing) {
              s.asks.forEach((a, i) => D.text(c, a.opts[a.want][0], cx, cy - 112 + i * 31, 27, a.opts[a.want][1], { maxW: 270 }));
              D.box(c, 60, cy + 4, 240, 14, 7, '#120d22', 3);
              D.box(c, 63, cy + 7, Math.max(8, 234 * clamp(s.peek / peek, 0, 1)), 8, 4, C.yellow, 0);
              D.text(c, 'MEMORIZE IT', cx, cy + 56, 24, C.cream);
              D.bedward(c, cx, cy + 128, 0.6, 'open', s.t);
            } else {
              D.eyes(c, cx, cy - 100, 30, 15, env.result === 'lose' ? 'dead' : 'open', Math.sin(s.t * 2), 0.4);
              D.mouth(c, cx, cy - 58, 36, env.result === 'lose' ? 'dead' : 'wavy');
              s.asks[s.q].opts.forEach((o, i) => {
                const [x, y] = btn(i);
                D.box(c, x - 74, y - 34, 148, 68, 18, o[1], 5);
                D.text(c, o[0], x, y, 20, '#fff', { maxW: 132 });
              });
            }
          } else {
            D.box(c, 214, cy - 172, 130, 140, 14, '#8fdcff', 5);
            D.text(c, 'PICKUP', 279, cy - 152, 17, C.cream);
            D.circ(c, 252, cy - 72, 30, SKIN, 4);
            D.box(c, 222, cy - 110, 60, 20, 9, '#2f8f4a', 4);
            D.eyes(c, 252, cy - 76, 11, 7, env.result === 'win' ? 'happy' : s.spill > 0.45 ? 'panic' : 'open', -1, 1);
            D.mouth(c, 252, cy - 59, 15, env.result === 'win' ? 'happy' : s.spill > 0.45 ? 'panic' : 'wavy');
            const [hx, hy] = s.goal;
            D.box(c, hx - 56, hy - 4, 112, 62, 18, '#231a3d', 5);
            D.oval(c, hx, hy + 4, 40, 12, '#0e0820', 4);
            D.text(c, 'CUP HOLDER', hx, hy + 76, 15, C.cream);
            const shake = s.bump > 0 ? Math.sin(s.t * 70) * 5 : 0;
            const tilt = clamp(s.v / s.vmax, 0, 1.6) * Math.sin(s.t * 16) * 0.12;
            c.save();
            c.translate(s.x + shake, s.y);
            c.rotate(tilt);
            D.poly(c, [[-33, -46], [33, -46], [24, 34], [-24, 34]], '#fff', 5);
            D.box(c, -39, -56, 78, 15, 7, '#d6c8ff', 4);
            D.box(c, -29, -24, 58, 34, 6, '#8a5a36', 3.5);
            const mood = env.result === 'win' ? 'happy' : env.result ? 'dead' : s.spill > 0.45 || s.v > s.vmax ? 'panic' : 'open';
            D.eyes(c, 0, -12, 11, 7, mood);
            D.mouth(c, 0, 3, 13, mood === 'open' ? 'happy' : mood);
            c.restore();
            s.splash.forEach((d) => D.oval(c, d.x, d.y, 5, 7, '#8a5a36', 2));
            D.box(c, 18, cy - 156, 26, 190, 11, '#231a3d');
            if (s.spill > 0) D.box(c, 21, cy + 31 - 184 * s.spill, 20, Math.max(8, 184 * s.spill), 8, s.spill > 0.6 ? C.red : '#b9772a', 0);
            D.text(c, 'SPILL', 36, cy + 52, 13, C.cream);
            // warnings sit beside the pickup window, clear of the cup's route
            const warn = (a, b, color) => { D.text(c, a, 130, cy - 150, 26, color, { maxW: 150 }); D.text(c, b, 130, cy - 120, 17, '#fff', { maxW: 150 }); };
            if (s.bump > 0 && !env.result) warn('BUMP!', 'HOLD STILL', C.red);
            else if (s.bumps && s.bumpIn < 0.75 && !env.result) warn('BUMP AHEAD', 'get ready...', Math.sin(s.t * 24) > 0 ? C.yellow : '#fff');
            else if (s.v > s.vmax && !env.result) warn('TOO FAST!', 'easy...', C.yellow);
          }
          for (let i = 0; i < 3; i++) D.circ(c, cx - 36 + i * 36, env.bottom + 2, 10, i < s.strikes ? C.green : C.red, 3);
        },
        ghost: () => (s.stage === 'carry' ? { kind: 'drag', from: [s.x, s.y], to: s.goal } : null),
      };
    },
  });
})();
