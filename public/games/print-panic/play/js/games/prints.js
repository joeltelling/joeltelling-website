/* Microgames about handling filament and prints: load, supports, pop, strings.
 *
 * A microgame is { id, verb, sub, move, time, bg, create(env) }.
 * create(env) returns { s, update(dt), draw(c), down(p), move(p), up(p), shake(power), onTimeout(), ghost() }.
 * `s` is plain state (the self-test bots read it). Call env.win() or env.lose() once.
 */
(function () {
  'use strict';
  const PP = window.PP;
  const { clamp, lerp, dist, swipeHits, TAU } = PP.core;
  const D = PP.draw;
  const C = D.COL;

  // ---------------------------------------------------------------- LOAD IT!
  PP.register({
    id: 'load', verb: 'LOAD IT!', sub: 'Drag the filament into the hole', move: 'drag', time: 5.5, floor: 2.3,
    bg: ['#1d9bd1', '#17678f'],
    create(env) {
      const { rng, cx, cy, level: L, tempo } = env;
      const color = rng.pick([C.orange, C.pink, C.green, C.yellow]);
      const amp = [0, 62, 88][L - 1];
      const baseX = amp ? cx : cx + rng.range(-65, 65);
      const s = {
        ex: baseX, holeY: cy + 18, r: env.tol([25, 21, 17][L - 1], 11), t: 0, gear: 0, drag: false,
        tip: { x: clamp(cx + rng.sign() * rng.range(60, 125), 30, 330), y: cy - 105 },
        phase: rng() * TAU, spd: (1.5 + L * 0.25) * (0.7 + 0.3 * tempo),
      };
      const aim = () => {
        if (!env.result && dist(s.tip.x, s.tip.y, s.ex, s.holeY) < s.r) {
          s.tip.x = s.ex;
          s.tip.y = s.holeY;
          env.sfx('pop');
          env.burst(s.ex, s.holeY, color, 16);
          env.win();
        }
      };
      return {
        s,
        down() { s.drag = true; env.sfx('tap'); },
        move(p) {
          if (!s.drag || env.result) return;
          s.tip.x = clamp(s.tip.x + p.dx * 1.15, 18, 342);
          s.tip.y = clamp(s.tip.y + p.dy * 1.15, env.top + 5, env.bottom - 10);
          aim();
        },
        up() { s.drag = false; },
        update(dt) {
          s.t += dt;
          if (env.result !== 'win') s.ex = baseX + Math.sin(s.t * s.spd + s.phase) * amp;
          else {
            s.gear += dt * 14;
            s.tip.x = s.ex;
            s.tip.y = s.holeY + Math.min(34, env.since() * 90);
          }
          aim();
        },
        draw(c) {
          const won = env.result === 'win';
          D.spool(c, 54, cy - 150, 44, color, s.gear, won ? 'happy' : undefined);
          // extruder
          const x = s.ex, y = s.holeY;
          D.box(c, x - 58, y + 8, 116, 96, 18, won ? C.green : '#5b4b8a');
          D.poly(c, [[x - s.r - 9, y - 10], [x + s.r + 9, y - 10], [x + s.r - 4, y + 12], [x - s.r + 4, y + 12]], C.steel);
          D.oval(c, x, y - 8, s.r, 7, '#0e0820', 3);
          D.eyes(c, x, y + 36, 20, 11, won ? 'happy' : env.result ? 'dead' : 'open', clamp((s.tip.x - x) / 90, -1, 1), clamp((s.tip.y - y) / 90, -1, 1));
          D.mouth(c, x, y + 62, 28, won ? 'happy' : env.result ? 'sad' : 'panic');
          for (const d of [-1, 1]) {
            c.save();
            c.translate(x + d * 40, y + 78);
            c.rotate(s.gear * d);
            for (let i = 0; i < 6; i++) { c.rotate(TAU / 6); D.box(c, -3, -17, 6, 10, 2, C.yellow, 2); }
            D.circ(c, 0, 0, 11, C.yellow, 3);
            c.restore();
          }
          D.poly(c, [[x - 18, y + 104], [x + 18, y + 104], [x + 5, y + 126], [x - 5, y + 126]], C.brass);
          if (won) {
            const pts = [];
            for (let i = 0; i < 26; i++) pts.push([x + Math.sin(i * 0.9) * i * 1.4, y + 128 + Math.min(i * 2.4, env.since() * 130)]);
            D.noodle(c, pts, color, 6);
          }
          const sag = [s.tip.x - 20, s.tip.y - 80];
          D.noodle(c, D.bezier([80, cy - 118], [130, cy - 70], sag, [s.tip.x, s.tip.y - (won ? 22 : 0)], 24), color, 10);
          if (!won) {
            D.poly(c, [[s.tip.x - 7, s.tip.y - 8], [s.tip.x + 7, s.tip.y - 8], [s.tip.x, s.tip.y + 8]], color, 3);
            c.beginPath();
            c.arc(s.tip.x, s.tip.y, 22 + Math.sin(s.t * 10) * 3, 0, TAU);
            c.setLineDash([7, 7]);
            c.strokeStyle = '#fff';
            c.lineWidth = 3;
            c.stroke();
            c.setLineDash([]);
          }
        },
        ghost: () => ({ kind: 'drag', from: [s.tip.x, s.tip.y], to: [s.ex, s.holeY] }),
      };
    },
  });

  // ------------------------------------------------------------- DE-SUPPORT!
  const SUPPORTS = [
    [-112, 0, -88, -82], [-78, 0, -66, -46], [112, 0, 90, -96], [80, 0, 66, -42],
    [-104, -112, -56, -148], [104, -118, 56, -150], [-28, -152, -48, -208], [30, -152, 52, -206],
  ];
  PP.register({
    id: 'supports', verb: 'DE-SUPPORT!', sub: (L) => (L >= 3 ? 'Flick the supports. NOT the pink heart!' : 'Flick off every white support'), move: 'flick', time: 5, floor: 2.3,
    bg: ['#8a4fd6', '#542b9a'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const base = cy + 125;
      const kind = rng.pick(D.MODEL_KINDS);
      const color = rng.pick([C.orange, C.teal, C.green, C.yellow, C.blue]);
      const pool = SUPPORTS.slice(0, L >= 3 ? 6 : 8);
      const s = {
        t: 0,
        items: rng.shuffle(pool).slice(0, 3 + L).map((a) => ({ a: [cx + a[0], base + a[1]], b: [cx + a[2], base + a[3]], gone: false, x: 0, y: 0, rot: 0, vx: 0, vy: 0, vr: 0 })),
        keeper: L >= 3 ? { a: [cx, base - 128], b: [cx, base - 200], gone: false, x: 0, y: 0, rot: 0, vx: 0, vy: 0, vr: 0 } : null,
      };
      function fling(it, p) {
        it.gone = true;
        it.vx = clamp(p.dx * 22, -520, 520) || rng.sign() * 200;
        it.vy = clamp(p.dy * 22, -520, 320) - 180;
        it.vr = rng.range(-14, 14);
        env.sfx('slice');
        env.burst((it.a[0] + it.b[0]) / 2, (it.a[1] + it.b[1]) / 2, '#fff', 8);
        env.buzz(18);
      }
      function drawStick(c, it) {
        const mx = (it.a[0] + it.b[0]) / 2, my = (it.a[1] + it.b[1]) / 2;
        const len = dist(it.a[0], it.a[1], it.b[0], it.b[1]);
        c.save();
        c.translate(mx + it.x, my + it.y);
        c.rotate(Math.atan2(it.b[1] - it.a[1], it.b[0] - it.a[0]) + it.rot);
        const zig = [];
        for (let i = 0; i <= 8; i++) zig.push([-len / 2 + (i / 8) * len, i % 2 ? 7 : -7]);
        D.noodle(c, zig, C.support, 3.5, 4);
        D.noodle(c, [[-len / 2, -8], [len / 2, -8]], C.support, 4, 4);
        D.noodle(c, [[-len / 2, 8], [len / 2, 8]], C.support, 4, 4);
        c.restore();
      }
      return {
        s,
        move(p) {
          if (env.result) return;
          if (s.keeper && swipeHits(p.px, p.py, p.x, p.y, [s.keeper.a, s.keeper.b], 8)) {
            fling(s.keeper, p);
            env.pop(cx, base - 190, 'THE HEART!!', C.pink);
            env.lose();
            return;
          }
          s.items.forEach((it) => {
            if (!it.gone && swipeHits(p.px, p.py, p.x, p.y, [it.a, it.b], 11)) fling(it, p);
          });
          if (s.items.every((it) => it.gone)) env.win();
        },
        update(dt) {
          s.t += dt;
          s.items.concat(s.keeper || []).forEach((it) => {
            if (!it.gone) return;
            it.vy += 1300 * dt;
            it.x += it.vx * dt;
            it.y += it.vy * dt;
            it.rot += it.vr * dt;
          });
        },
        draw(c) {
          D.box(c, 30, base + 2, 300, 18, 8, C.bed);
          const mood = env.result === 'win' ? 'happy' : env.result ? 'dead' : 'sad';
          if (s.keeper) {
            const k = s.keeper;
            c.save();
            c.translate(k.x, k.y);
            D.noodle(c, [k.a, k.b], color, 9);
            const hx = k.b[0], hy = k.b[1];
            c.beginPath();
            c.moveTo(hx, hy + 16);
            c.bezierCurveTo(hx - 30, hy - 4, hx - 14, hy - 28, hx, hy - 11);
            c.bezierCurveTo(hx + 14, hy - 28, hx + 30, hy - 4, hx, hy + 16);
            D.paint(c, C.pink, 4);
            c.restore();
          }
          D.model(c, kind, cx, base, 1.55, color, { mood });
          s.items.forEach((it) => drawStick(c, it));
          const left = s.items.filter((it) => !it.gone).length;
          D.text(c, left ? left + ' LEFT' : 'NAKED!', cx, env.bottom - 10, 22, C.yellow);
        },
        ghost() {
          const it = s.items.find((i) => !i.gone);
          if (!it) return null;
          const mx = (it.a[0] + it.b[0]) / 2, my = (it.a[1] + it.b[1]) / 2;
          return { kind: 'drag', from: [mx - 42, my + 24], to: [mx + 42, my - 24] };
        },
      };
    },
  });

  // ----------------------------------------------------------------- POP IT!
  // Shrink or grow a bend zone with the difficulty. A zone with no orbit above it keeps none.
  function sweetSpot([lo, hi], env) {
    const top = Math.min(1, hi);
    const width = env.tol(top - lo, 0.12);
    if (hi > 1) return [Math.max(0.45, 1 - width), 1.01];
    const mid = (lo + top) / 2;
    return [mid - width / 2, Math.min(0.97, mid + width / 2)];
  }

  PP.register({
    id: 'pop', verb: 'POP IT!', sub: (L) => (L >= 2 ? 'Pull down, let go in the GREEN. Not further!' : 'Pull down into the GREEN, then let go'), move: 'yank', time: 5.5, floor: 2,
    bg: ['#f2762e', '#b53f2a'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const kind = rng.pick(D.MODEL_KINDS);
      const color = rng.pick([C.teal, C.green, C.yellow, C.purple, C.pink]);
      const zone = sweetSpot([[0.65, 1.01], [0.6, 0.88], [0.67, 0.86]][L - 1], env);
      const s = { t: 0, bend: 0, held: false, zone, wob: 0, py: 0, vy: 0, rot: 0, vr: 0, flying: false, full: 150, inZone: false };
      const plateY = cy + 85;
      return {
        s,
        down() { if (!env.result) { s.held = true; env.sfx('tap'); } },
        move(p) {
          if (!s.held || env.result) return;
          const was = s.bend;
          s.bend = clamp((p.y - p.sy) / s.full, 0, 1);
          if (Math.floor(was * 10) !== Math.floor(s.bend * 10)) { env.sfx('tick'); env.buzz(8); }
          const now = s.bend >= zone[0] && s.bend <= zone[1];
          if (now && !s.inZone) env.sfx('good');
          s.inZone = now;
        },
        up() {
          if (!s.held || env.result) return;
          s.held = false;
          if (s.bend >= zone[0] && s.bend <= zone[1]) {
            s.flying = true; s.vy = -760; s.vr = rng.sign() * 9;
            env.sfx('pop'); env.burst(cx, plateY, C.cream, 22); env.shake(10); env.win();
          } else if (s.bend > zone[1]) {
            s.flying = true; s.vy = -2300; s.vr = 30;
            env.sfx('pop'); env.pop(cx, cy - 90, 'ORBIT!', C.yellow); env.shake(14); env.lose();
          } else if (s.bend > 0.08) {
            s.wob = 1; env.sfx('boing'); env.pop(cx, cy - 40, 'HARDER!', '#fff');
          }
        },
        update(dt) {
          s.t += dt;
          s.wob = Math.max(0, s.wob - dt * 2.4);
          if (!s.held) s.bend = Math.max(0, s.bend - dt * 7);
          if (s.flying) {
            s.vy += 1500 * dt;
            s.py += s.vy * dt;
            s.rot += s.vr * dt;
            // a good pop bounces down and hangs around to be admired
            if (env.result === 'win' && s.py > -120 && s.vy > 0) { s.py = -120; s.vy = 0; s.vr = 0; s.rot = Math.sin(s.t * 12) * 0.15; }
          }
        },
        draw(c) {
          const b = s.bend + Math.sin(s.t * 38) * s.wob * 0.14;
          const endY = plateY + b * 74, ctrlY = plateY - b * 54;
          D.box(c, 70, plateY + 66, 220, 40, 10, C.bed);
          D.text(c, 'MAGNETIC-ISH BED', cx, plateY + 86, 12, C.steel, { lw: 0 });
          const plate = [];
          for (let i = 0; i <= 20; i++) {
            const t = i / 20, u = 1 - t;
            plate.push([u * u * 40 + 2 * u * t * 180 + t * t * 320, u * u * endY + 2 * u * t * ctrlY + t * t * endY]);
          }
          D.noodle(c, plate, C.brass, 13);
          for (const d of [0, 20]) {
            const [hx, hy] = plate[d];
            D.oval(c, hx, hy + 4, 25, 20, '#fff', 4);
            D.noodle(c, [[hx - 9, hy - 4], [hx - 9, hy + 12]], C.steel, 2, 0);
            D.noodle(c, [[hx + 7, hy - 4], [hx + 7, hy + 12]], C.steel, 2, 0);
          }
          const sitY = (plate[10][1]) - 8;
          const mood = env.result === 'win' ? 'happy' : env.result ? 'panic' : s.bend > 0.3 ? 'panic' : 'open';
          D.model(c, kind, cx, sitY + s.py, 1.15, color, { mood, rot: s.rot + Math.sin(s.t * 50) * s.wob * 0.08 });
          if (env.result === 'win') return; // clear the stage for the flying print
          // bend meter
          const mx = 50, mw = 260, my = cy - 150;
          D.box(c, mx, my, mw, 26, 12, '#2b1a4f');
          const z0 = mx + zone[0] * mw, z1 = mx + Math.min(1, zone[1]) * mw;
          c.fillStyle = C.green;
          c.fillRect(z0, my + 3, z1 - z0, 20);
          if (zone[1] < 1) { c.fillStyle = C.red; c.fillRect(z1, my + 3, mx + mw - z1 - 4, 20); }
          D.box(c, mx + s.bend * mw - 5, my - 7, 10, 40, 5, '#fff', 3);
          D.text(c, 'BENDINESS', cx, my - 20, 14, C.cream);
        },
        ghost: () => ({ kind: 'drag', from: [cx + 85, cy - 40], to: [cx + 85, cy - 40 + s.full * lerp(zone[0], Math.min(1, zone[1]), 0.5)] }),
      };
    },
  });

  // ------------------------------------------------------------------- SNIP!
  PP.register({
    id: 'strings', verb: 'SNIP!', sub: 'Slash away all the stringing', move: 'flick', time: 4.8, floor: 2.3,
    bg: ['#23a88f', '#146254'],
    create(env) {
      const { rng, cx, cy, level: L } = env;
      const xs = [42, cx, 318];
      const color = rng.pick([C.pink, C.yellow, C.orange]);
      const n = [5, 7, 9][L - 1];
      const heights = rng.shuffle([-135, -105, -78, -50, -22, 6, 34, 62, 90]).slice(0, n);
      const s = {
        t: 0,
        items: heights.map((h, i) => ({
          from: i % 2, h: cy + h, h2: cy + h + rng.range(-34, 34), sag: rng.range(18, 52), phase: rng() * TAU,
          sway: L >= 3 ? 14 : 0, cut: false, cutT: 0,
        })),
      };
      function points(it) {
        const x1 = xs[it.from] + 16, x2 = xs[it.from + 1] - 16;
        const sway = Math.sin(s.t * 4 + it.phase) * it.sway;
        const pts = [];
        for (let i = 0; i <= 10; i++) {
          const t = i / 10;
          pts.push([lerp(x1, x2, t), lerp(it.h, it.h2, t) + Math.sin(t * Math.PI) * (it.sag + sway)]);
        }
        return pts;
      }
      return {
        s, points,
        move(p) {
          if (env.result) return;
          s.items.forEach((it) => {
            if (it.cut) return;
            const pts = points(it);
            if (swipeHits(p.px, p.py, p.x, p.y, pts, 6)) {
              it.cut = true;
              it.left = pts.slice(0, 6);
              it.right = pts.slice(5);
              env.sfx('slice');
              env.burst(p.x, p.y, color, 6);
              env.buzz(14);
            }
          });
          if (s.items.every((it) => it.cut)) env.win();
        },
        update(dt) {
          s.t += dt;
          s.items.forEach((it) => { if (it.cut) it.cutT += dt; });
        },
        draw(c) {
          D.box(c, 14, cy + 140, 332, 18, 8, C.bed);
          s.items.forEach((it) => {
            if (!it.cut) { D.noodle(c, points(it), color, 3.5, 4); return; }
            if (it.cutT > 0.35) return;
            const k = it.cutT / 0.35;
            [[it.left, it.left[0]], [it.right, it.right[it.right.length - 1]]].forEach(([half, anchor]) => {
              D.noodle(c, half.map((q) => [lerp(q[0], anchor[0], k), q[1] + Math.abs(q[0] - anchor[0]) * k * 0.5]), color, 3.5, 4);
            });
          });
          xs.forEach((x, i) => {
            D.box(c, x - 18, cy - 168, 36, 308, 12, C.blue);
            c.fillStyle = 'rgba(0,0,0,0.15)';
            for (let y = cy - 156; y < cy + 136; y += 8) c.fillRect(x - 15, y, 30, 2.5);
            const mood = env.result === 'win' ? 'happy' : env.result ? 'sad' : 'open';
            D.eyes(c, x, cy - 144, 8, 7, mood, Math.sin(s.t * 3 + i), 0.4);
            D.mouth(c, x, cy - 126, 14, mood);
          });
        },
        ghost() {
          const it = s.items.find((i) => !i.cut);
          if (!it) return null;
          const m = points(it)[5];
          return { kind: 'drag', from: [m[0], m[1] - 55], to: [m[0], m[1] + 55] };
        },
      };
    },
  });
})();
