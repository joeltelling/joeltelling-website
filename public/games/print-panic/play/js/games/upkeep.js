/* Printer maintenance microgames: level, unclog, scrub, preheat, dry, rewind. */
(function () {
  'use strict';
  const PP = window.PP;
  const { clamp, lerp, dist, wrapAngle, TAU } = PP.core;
  const D = PP.draw;
  const C = D.COL;

  /** Tracks circular dragging around a point. Returns the signed angle moved this event. */
  function twirler(cx, cy) {
    let last = null;
    return {
      down(p) { last = Math.atan2(p.y - cy, p.x - cx); },
      move(p) {
        if (dist(p.x, p.y, cx, cy) < 12) { last = null; return 0; }
        const a = Math.atan2(p.y - cy, p.x - cx);
        const d = last == null ? 0 : wrapAngle(a - last);
        last = a;
        return clamp(d, -1.2, 1.2);
      },
      up() { last = null; },
    };
  }

  PP.twirler = twirler;

  // --------------------------------------------------------------- LEVEL IT!
  PP.register({
    id: 'level', verb: 'LEVEL IT!', sub: (L) => (L >= 2 ? 'Twirl to the green and hold it. Two corners!' : 'Twirl the knob to the green, hold it there'), move: 'twirl', time: 6.5, floor: 3,
    bg: ['#5565e0', '#323a93'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const zone = env.tol([0.17, 0.13, 0.1][L - 1], 0.065);
      const corners = L >= 2 ? 2 : 1;
      const start = () => rng.sign() * rng.range(0.6, 0.9);
      const s = { t: 0, v: start(), zone, corners, done: 0, hold: 0, ang: 0, kx: cx, ky: cy + 100, touching: false };
      const tw = twirler(s.kx, s.ky);
      let lastTick = 0;
      return {
        s,
        down(p) { s.touching = true; tw.down(p); },
        move(p) {
          if (!s.touching || env.result) return;
          const d = tw.move(p);
          s.ang += d;
          s.v = clamp(s.v - d / (TAU * (corners > 1 ? 0.7 : 0.9)), -1, 1);
          if (Math.abs(s.ang - lastTick) > 0.35) { lastTick = s.ang; env.sfx('tick'); env.buzz(7); }
        },
        up() { s.touching = false; tw.up(); },
        update(dt) {
          s.t += dt;
          if (env.result) return;
          if (Math.abs(s.v) <= zone) {
            s.hold += dt;
            if (s.hold >= 0.35) {
              s.done++;
              env.sfx('good');
              env.burst(cx, cy - 80, C.green, 14);
              if (s.done >= corners) env.win();
              else { s.v = start(); s.hold = 0; env.pop(cx, cy - 20, 'NEXT CORNER!', C.yellow); }
            }
          } else s.hold = 0;
        },
        draw(c) {
          const good = Math.abs(s.v) <= zone;
          const nozY = cy - 112;
          const bedY = nozY + 26 + s.v * 24;
          D.box(c, cx - 28, nozY - 52, 56, 34, 8, C.orange);
          D.poly(c, [[cx - 20, nozY - 18], [cx + 20, nozY - 18], [cx + 6, nozY + 12], [cx - 6, nozY + 12]], C.brass);
          D.eyes(c, cx, nozY - 36, 10, 7, env.result === 'win' || good ? 'happy' : s.v < 0 ? 'panic' : 'open', 0, 1);
          D.box(c, 70, bedY, 220, 20, 6, C.bed);
          D.box(c, 100, bedY - 5, 160, 5, 2, '#fff', 2);
          if (s.v < -zone) {
            D.text(c, 'SCRAAAPE', cx + 84, nozY - 20 + Math.sin(s.t * 60) * 3, 17, C.red);
          } else if (s.v > zone) D.text(c, 'AIR PRINTING', cx + 100, nozY - 30, 15, C.cream);
          // gauge
          const gx = 40, gw = 280, gy = cy - 42;
          D.box(c, gx, gy, gw, 24, 11, '#251a52');
          c.fillStyle = C.green;
          c.fillRect(cx - (zone * gw) / 2, gy + 3, zone * gw, 18);
          D.box(c, cx + (s.v * (gw - 14)) / 2 - 6, gy - 6, 12, 36, 6, good ? C.yellow : '#fff', 3);
          // knob
          D.circ(c, s.kx, s.ky, 78, good ? C.green : C.yellow, 5);
          c.save();
          c.translate(s.kx, s.ky);
          c.rotate(s.ang);
          for (let i = 0; i < 12; i++) { c.rotate(TAU / 12); D.circ(c, 0, -78, 9, good ? C.green : C.yellow, 3.5); }
          D.circ(c, 0, 0, 50, '#fff4d6', 4);
          D.box(c, -6, -46, 12, 34, 6, C.pink, 3);
          D.circ(c, 0, 4, 13, C.steel, 3);
          c.restore();
          if (!good && !env.result) D.arcArrow(c, s.kx, s.ky, 104, s.v > 0 ? 1 : -1, C.pink, -Math.PI / 2);
          if (s.hold > 0 && !env.result) {
            c.beginPath();
            c.arc(s.kx, s.ky, 62, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, s.hold / 0.35));
            c.strokeStyle = '#fff';
            c.lineWidth = 9;
            c.stroke();
          }
          if (corners > 1) D.text(c, 'CORNER ' + Math.min(corners, s.done + 1) + '/' + corners, 66, cy - 168, 15, C.cream);
        },
        ghost: () => ({ kind: 'circle', at: [s.kx, s.ky], r: 62, dir: s.v > 0 ? 1 : -1 }),
      };
    },
  });

  // ----------------------------------------------------------------- UNCLOG!
  PP.register({
    id: 'unclog', verb: 'UNCLOG!', sub: (L) => (L >= 2 ? 'Tap when the needle lines up. Twice!' : 'Tap when the needle lines up'), move: 'poke', time: 5, floor: 2.8,
    bg: ['#d94a86', '#8c2358'],
    create(env) {
      const { rng, cx, cy, level: L, tempo } = env;
      const s = {
        t: 0, phase: rng() * TAU, spd: [2.1, 2.5, 2.9][L - 1] * (0.8 + 0.2 * tempo), amp: 112,
        nx: cx, tol: env.tol([24, 20, 17][L - 1], 13), need: L >= 2 ? 2 : 1, total: L >= 2 ? 2 : 1, jab: null,
      };
      s.nx = cx + Math.sin(s.phase) * s.amp;
      return {
        s,
        down() {
          if (env.result || s.jab) return;
          s.jab = { t: 0, x: s.nx, checked: false, hit: Math.abs(s.nx - cx) <= s.tol };
          env.sfx('slice');
        },
        update(dt) {
          s.t += dt;
          if (!s.jab) {
            if (!env.result) {
              s.phase += s.spd * dt;
              s.nx = cx + Math.sin(s.phase) * s.amp;
            }
            return;
          }
          const j = s.jab;
          j.t += dt;
          if (!j.checked && j.t >= 0.1) {
            j.checked = true;
            if (j.hit) {
              s.need--;
              env.sfx('pop'); env.burst(cx, cy - 28, C.green, 18); env.shake(7); env.buzz(30);
              if (s.need <= 0) env.win();
              else env.pop(cx, cy + 10, 'AGAIN!', C.yellow);
            } else {
              env.sfx('clank'); env.pop(j.x, cy - 40, 'CLANK', '#fff'); env.buzz(15);
            }
          }
          if (j.t > 0.36 && !env.result) s.jab = null;
        },
        draw(c) {
          const won = env.result === 'win';
          D.box(c, cx - 82, cy - 178, 164, 62, 12, C.steel);
          D.box(c, cx - 66, cy - 122, 132, 40, 8, '#c9564a');
          D.poly(c, [[cx - 58, cy - 82], [cx + 58, cy - 82], [cx + 17, cy - 32], [cx - 17, cy - 32]], C.brass);
          D.eyes(c, cx, cy - 104, 22, 12, won ? 'happy' : env.result ? 'dead' : 'panic', clamp((s.nx - cx) / 80, -1, 1), 1);
          D.mouth(c, cx, cy - 66, 28, won ? 'happy' : 'sad');
          D.oval(c, cx, cy - 31, s.tol, 6, '#0e0820', 3);
          if (!won) D.oval(c, cx, cy - 27, 11, 8 + Math.sin(s.t * 4) * 2, '#6b3f1d', 3);
          else {
            const pts = [];
            for (let i = 0; i < 30; i++) pts.push([cx + Math.sin(i * 0.8 + s.t * 20) * i * 0.8, cy - 26 + Math.min(i * 7, env.since() * 520)]);
            D.noodle(c, pts, C.green, 8);
          }
          // aim lane
          c.fillStyle = 'rgba(255,255,255,' + (Math.abs(s.nx - cx) <= s.tol ? 0.34 : 0.13) + ')';
          c.fillRect(cx - s.tol, cy - 22, s.tol * 2, 180);
          const rest = cy + 42;
          let tipY = rest, x = s.nx;
          if (s.jab) {
            const j = s.jab;
            x = j.x;
            const top = j.hit ? cy - 38 : cy - 14;
            const k = j.t < 0.1 ? j.t / 0.1 : j.hit && env.result ? 1 : 1 - (j.t - 0.1) / 0.26;
            tipY = lerp(rest, top, clamp(k, 0, 1));
          }
          if (!won) {
            D.noodle(c, [[x, tipY], [x, tipY + 72]], '#e6ecff', 5);
            D.box(c, x - 16, tipY + 68, 32, 36, 10, C.teal);
            D.oval(c, x, tipY + 114, 30, 19, '#fff', 4);
          }
          for (let i = 0; s.total > 1 && i < s.total; i++) D.circ(c, cx - (s.total - 1) * 16 + i * 32, env.bottom - 2, 10, i < s.total - s.need ? C.green : 'rgba(0,0,0,0.3)', 3);
        },
        ghost: () => ({ kind: 'tap', at: [cx, cy + 112], ready: Math.abs(s.nx - cx) <= s.tol }),
      };
    },
  });

  // -------------------------------------------------------------- DE-GREASE!
  PP.register({
    id: 'scrub', verb: 'DE-GREASE!', sub: 'Scrub off every fingerprint', move: 'scrub', time: 5.5, floor: 2.8,
    bg: ['#38b56b', '#1d6e44'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const cells = rng.shuffle([[-66, -96], [66, -96], [-66, 4], [66, 4], [-66, 104], [66, 104]]);
      const s = {
        t: 0, fx: cx, fy: cy, down: false, travel: 0,
        items: cells.slice(0, 2 + L).map((p) => ({ x: cx + p[0] + rng.range(-14, 14), y: cy + p[1] + rng.range(-12, 12), g: 1, rot: rng.range(-0.7, 0.7) })),
        need: 180 + L * 25,
      };
      return {
        s,
        down(p) { s.down = true; s.fx = p.x; s.fy = p.y; },
        move(p) {
          s.fx = p.x; s.fy = p.y;
          if (!s.down || env.result) return;
          const moved = Math.min(70, Math.hypot(p.dx, p.dy));
          s.travel += moved;
          if (s.travel > 90) { s.travel = 0; env.sfx('squeak'); env.buzz(10); }
          s.items.forEach((it) => {
            if (it.g <= 0 || dist(p.x, p.y, it.x, it.y) > 58) return;
            it.g -= moved / s.need;
            if (it.g <= 0) { it.g = 0; env.sfx('good'); env.burst(it.x, it.y, '#fff', 12); env.pop(it.x, it.y, 'SQUEAK!', '#fff'); }
          });
          if (s.items.every((it) => it.g <= 0)) env.win();
        },
        up() { s.down = false; },
        update(dt) { s.t += dt; },
        draw(c) {
          D.box(c, 28, cy - 170, 304, 340, 22, C.bed, 5);
          c.strokeStyle = 'rgba(255,255,255,0.09)';
          c.lineWidth = 1.5;
          for (let x = 58; x < 332; x += 30) { c.beginPath(); c.moveTo(x, cy - 164); c.lineTo(x, cy + 164); c.stroke(); }
          for (let y = cy - 140; y < cy + 170; y += 30) { c.beginPath(); c.moveTo(34, y); c.lineTo(326, y); c.stroke(); }
          s.items.forEach((it) => {
            if (it.g <= 0) {
              const k = 11 + Math.sin(s.t * 8 + it.x) * 4;
              D.poly(c, [[it.x, it.y - k * 1.7], [it.x + k * 0.4, it.y - k * 0.4], [it.x + k * 1.7, it.y], [it.x + k * 0.4, it.y + k * 0.4], [it.x, it.y + k * 1.7], [it.x - k * 0.4, it.y + k * 0.4], [it.x - k * 1.7, it.y], [it.x - k * 0.4, it.y - k * 0.4]], '#fff', 2);
              return;
            }
            c.save();
            c.translate(it.x, it.y);
            c.rotate(it.rot);
            c.globalAlpha = 0.25 + it.g * 0.75;
            D.oval(c, 0, 0, 32, 42, 'rgba(235,220,140,0.35)', 0);
            c.strokeStyle = '#e8dc8a';
            c.lineWidth = 3.2;
            for (let i = 1; i <= 5; i++) {
              c.beginPath();
              c.ellipse(0, i * 1.5, i * 6, i * 8, 0, 0.5 + i * 0.5, TAU - 0.2 + i * 0.3);
              c.stroke();
            }
            c.restore();
          });
          const x = s.down ? s.fx : cx + Math.sin(s.t * 3) * 20, y = s.down ? s.fy : cy + 150;
          c.save();
          c.translate(x, y);
          c.rotate(Math.sin(s.t * 20) * (s.down ? 0.16 : 0));
          D.box(c, -38, -30, 76, 60, 14, '#8fdcff', 4);
          D.eyes(c, 0, -5, 13, 8, env.result === 'win' ? 'happy' : 'open');
          D.mouth(c, 0, 14, 17, env.result === 'win' ? 'happy' : 'wavy');
          D.text(c, 'IPA', 24, -30, 13, C.yellow);
          c.restore();
        },
        ghost() {
          const it = s.items.find((i) => i.g > 0);
          return it ? { kind: 'rub', at: [it.x, it.y] } : null;
        },
      };
    },
  });

  // ---------------------------------------------------------------- PREHEAT!
  const MATERIALS = [{ n: 'PLA', t: 210 }, { n: 'PETG', t: 240 }, { n: 'TPU', t: 225 }, { n: 'ABS', t: 255 }];
  PP.register({
    id: 'preheat', verb: 'PREHEAT!', sub: 'Hold to heat. Let go in the green!', move: 'squeeze', time: 5.5, floor: 2.5,
    bg: ['#3b3f8f', '#1e1f4f'],
    create(env) {
      const { rng, cx, cy, level: L, tempo } = env;
      const mat = rng.pick(MATERIALS);
      const s = { t: 0, temp: 25, target: mat.t, w: env.tol([16, 12, 9][L - 1], 6), held: false, fire: 292, inZone: false };
      const Y = (v) => cy + 112 - ((v - 25) / 275) * 270;
      return {
        s,
        down() { if (!env.result) { s.held = true; env.sfx('tap'); } },
        up() {
          if (!s.held || env.result) return;
          s.held = false;
          if (Math.abs(s.temp - s.target) <= s.w) { env.burst(cx, Y(s.temp), C.orange, 20); env.win(); }
          else { env.sfx('boing'); env.pop(cx, cy + 40, s.temp < s.target ? 'TOO COLD!' : 'TOO HOT!', s.temp < s.target ? C.teal : C.red); }
        },
        update(dt) {
          s.t += dt;
          if (env.result) return;
          if (s.held) {
            const before = s.temp;
            s.temp += (s.temp < s.target - 55 ? 175 : 72) * (0.8 + 0.2 * tempo) * dt;
            if (Math.floor(before / 12) !== Math.floor(s.temp / 12)) { env.sfx('tick'); env.buzz(6); }
            const now = Math.abs(s.temp - s.target) <= s.w;
            if (now && !s.inZone) env.sfx('good');
            s.inZone = now;
            if (s.temp >= s.fire) { env.sfx('alarm'); env.shake(14); env.burst(cx, cy - 130, C.red, 30); env.lose(); }
          } else s.temp = Math.max(25, s.temp - (s.temp > s.target ? 48 : 22) * dt);
        },
        draw(c) {
          const tx = 96;
          D.box(c, tx - 20, cy - 172, 40, 300, 20, '#fff', 5);
          c.fillStyle = C.green;
          c.fillRect(tx - 17, Y(s.target + s.w), 34, Y(s.target - s.w) - Y(s.target + s.w));
          c.fillStyle = s.temp > s.target + s.w ? C.red : C.orange;
          c.fillRect(tx - 7, Y(Math.min(s.temp, 300)), 14, cy + 126 - Y(Math.min(s.temp, 300)));
          D.circ(c, tx, cy + 134, 30, s.temp > s.target + s.w ? C.red : C.orange, 5);
          D.arrow(c, tx - 66, Y(s.target), tx - 30, Y(s.target), C.green);
          // hot end with feelings
          const hot = Math.abs(s.temp - s.target) <= s.w;
          const burning = s.temp > s.target + s.w;
          const shk = burning ? Math.sin(s.t * 70) * 3 : 0;
          D.box(c, 168 + shk, cy - 88, 150, 90, 18, burning ? C.red : hot ? C.green : C.steel);
          D.poly(c, [[221 + shk, cy + 4], [265 + shk, cy + 4], [250 + shk, cy + 34], [236 + shk, cy + 34]], C.brass);
          const mood = env.result === 'win' ? 'happy' : env.result ? 'dead' : burning ? 'panic' : hot ? 'happy' : 'open';
          D.eyes(c, 243 + shk, cy - 56, 24, 13, mood, -1, 0);
          D.mouth(c, 243 + shk, cy - 24, 32, mood);
          if (burning || (env.result === 'lose' && s.temp >= s.fire)) {
            for (let i = 0; i < 5; i++) {
              const fx = 182 + i * 31, h = 30 + Math.sin(s.t * 23 + i * 2) * 14;
              D.poly(c, [[fx - 13, cy - 90], [fx + Math.sin(s.t * 17 + i) * 8, cy - 90 - h], [fx + 13, cy - 90]], i % 2 ? C.yellow : C.orange, 3);
            }
          }
          D.text(c, mat.n, 243, cy - 148, 34, C.yellow);
          D.text(c, 'wants ' + s.target + '°', 243, cy - 116, 19, C.cream);
          D.text(c, Math.round(s.temp) + '°', 243, cy + 62, 36, hot ? C.green : burning ? C.red : '#fff');
          D.circ(c, 243, cy + 138, s.held ? 42 : 47, s.held ? C.orange : C.pink, 5);
          D.text(c, 'HOLD', 243, cy + 138, 20, '#fff');
        },
        ghost: () => ({ kind: 'hold', at: [243, cy + 138] }),
      };
    },
  });

  // ---------------------------------------------------------------- SHAKE IT!
  PP.register({
    id: 'dry', verb: 'SHAKE IT!', sub: 'Shake the water out! (rubbing works too)', move: 'shake', time: 5, floor: 2.7,
    bg: ['#2f86e8', '#1a4a99'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const color = rng.pick([C.orange, C.pink, C.yellow, C.purple]);
      const s = { t: 0, wet: 1, ox: 0, oy: 0, down: false, need: 1300 + L * 330, per: 0.1 / (0.8 + L * 0.2), drops: [], slosh: 0, since: 0 };
      function wring(amount, dx, dy) {
        s.wet = Math.max(0, s.wet - amount);
        s.since += amount;
        if (s.since > 0.07) {
          s.since = 0;
          env.sfx('splash'); env.buzz(14);
          for (let i = 0; i < 4; i++) s.drops.push({ x: cx + s.ox + rng.range(-70, 70), y: cy + s.oy + rng.range(-70, 70), vx: rng.range(-260, 260) + dx * 6, vy: rng.range(-340, -60) + dy * 6 });
        }
        if (s.wet <= 0) { env.burst(cx, cy, '#fff', 20); env.win(); }
      }
      return {
        s,
        down() { s.down = true; },
        move(p) {
          if (!s.down || env.result) return;
          s.ox = clamp(s.ox + p.dx, -75, 75);
          s.oy = clamp(s.oy + p.dy, -70, 70);
          wring(Math.min(90, Math.hypot(p.dx, p.dy)) / s.need, p.dx, p.dy);
        },
        up() { s.down = false; },
        shake(power) {
          if (env.result) return;
          s.ox = clamp(s.ox + rng.sign() * power * 2.5, -75, 75);
          s.slosh = 1;
          wring(s.per * clamp(power / 13, 0.8, 1.6), rng.range(-20, 20), -10);
        },
        update(dt) {
          s.t += dt;
          s.slosh = Math.max(0, s.slosh - dt * 3);
          const ease = Math.pow(0.002, dt);
          s.ox *= ease; s.oy *= ease;
          s.drops.forEach((d) => { d.vy += 1100 * dt; d.x += d.vx * dt; d.y += d.vy * dt; });
          s.drops = s.drops.filter((d) => d.y < env.H + 20);
        },
        draw(c) {
          const x = cx + s.ox + Math.sin(s.t * 40) * s.slosh * 10, y = cy + s.oy;
          D.spool(c, x, y, 108, color, s.ox * 0.012, env.result === 'win' ? 'happy' : env.result ? 'dead' : s.down || s.slosh ? 'panic' : 'sad');
          const clingy = Math.ceil(s.wet * 9);
          for (let i = 0; i < clingy; i++) {
            const a = i * 2.4 + 0.5;
            D.oval(c, x + Math.cos(a) * 92, y + Math.sin(a) * 92 + Math.sin(s.t * 5 + i) * 3, 8, 12, '#8fe0ff', 3);
          }
          s.drops.forEach((d) => D.oval(c, d.x, d.y, 6, 9, '#8fe0ff', 2.5));
          D.box(c, 50, cy + 146, 260, 24, 11, '#12306b');
          if (s.wet > 0) D.box(c, 54, cy + 150, Math.max(16, 252 * s.wet), 16, 8, '#8fe0ff', 0);
          D.text(c, 'SOGGINESS ' + Math.ceil(s.wet * 100) + '%', cx, cy - 158, 18, C.cream);
        },
        ghost: () => ({ kind: 'rub', at: [cx, cy + 30] }),
      };
    },
  });

  // ----------------------------------------------------------------- WIND IT!
  PP.register({
    id: 'rewind', verb: 'WIND IT!', sub: (L) => (L >= 3 ? 'Twirl with the arrow. Watch it!' : L === 2 ? 'Twirl the way the arrow says' : 'Twirl to wind up the loose filament'), move: 'twirl', time: 5.2, floor: 2.7,
    bg: ['#e8a317', '#a35f0c'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const color = rng.pick([C.pink, C.teal, C.purple, C.green]);
      const s = { t: 0, prog: 0, need: [2.2, 2.7, 3.2][L - 1] * TAU, dir: L >= 2 ? rng.sign() : 0, ang: 0, kx: cx, ky: cy - 20, touching: false, flipped: false, warn: 0, auto: 0 };
      const tw = twirler(s.kx, s.ky);
      let lastTick = 0;
      return {
        s,
        down(p) { s.touching = true; tw.down(p); },
        move(p) {
          if (!s.touching || env.result) return;
          const d = tw.move(p);
          if (!d) return;
          if (!s.dir) {
            // first level: either way is fine, but pick one
            s.auto += d;
            if (Math.abs(s.auto) > 0.5) s.dir = Math.sign(s.auto);
          }
          const gain = s.dir ? d * s.dir : Math.abs(d);
          s.prog = Math.max(0, s.prog + gain);
          s.ang += d;
          if (Math.abs(s.ang - lastTick) > 0.5) { lastTick = s.ang; env.sfx(gain > 0 ? 'tick' : 'clank'); env.buzz(8); }
          if (L >= 3 && !s.flipped && s.prog > s.need * 0.55) {
            s.flipped = true; s.dir = -s.dir; s.warn = 1;
            env.sfx('alarm'); env.shake(9); env.pop(cx, cy - 20, 'OTHER WAY!', C.red);
          }
          if (s.prog >= s.need) env.win();
        },
        up() { s.touching = false; tw.up(); },
        update(dt) { s.t += dt; s.warn = Math.max(0, s.warn - dt); },
        draw(c) {
          const k = clamp(s.prog / s.need, 0, 1);
          const loose = 1 - k;
          if (loose > 0.02) {
            const pts = [];
            for (let i = 0; i <= 90; i++) {
              const t = i / 90;
              pts.push([s.kx + 78 - t * 40 + Math.sin(t * 28 + s.t * 2) * 100 * loose * t, s.ky + 30 + t * 200 * loose + Math.cos(t * 19) * 26 * loose]);
            }
            D.noodle(c, pts, color, 5, 4);
          }
          D.spool(c, s.kx, s.ky, 96, color, s.ang, env.result === 'win' ? 'happy' : env.result ? 'dead' : s.touching ? 'panic' : 'sad');
          if (!env.result) D.arcArrow(c, s.kx, s.ky, 122, s.dir || 1, s.warn > 0 && Math.sin(s.t * 30) > 0 ? C.red : '#fff', -Math.PI / 2);
          D.box(c, 50, cy + 150, 260, 22, 10, '#5a3206');
          if (k > 0) D.box(c, 54, cy + 154, Math.max(14, 252 * k), 14, 7, color, 0);
        },
        ghost: () => ({ kind: 'circle', at: [s.kx, s.ky], r: 80, dir: s.dir || 1 }),
      };
    },
  });
})();
