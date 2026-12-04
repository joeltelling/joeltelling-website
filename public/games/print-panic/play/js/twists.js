/* Twists: things that go wrong on top of a job, deeper into a run.
 *
 * A twist is { id, skip?, veil?, view?, create?, update?, down?, draw? }.
 * view(t, state) bends the play area: { rot, scale, tx, ty } around its centre. Input follows it.
 * veil twists hide things; draw(c, state, env, t) paints them over the play area.
 * down(x, y, state, env) may swallow a touch by returning true.
 */
(function () {
  'use strict';
  const PP = window.PP;
  const { clamp, lerp, dist, TAU } = PP.core;
  const D = PP.draw;
  const C = D.COL;

  const ease = (k) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };

  PP.registerTwist({
    id: 'flip', skip: ['dry'],
    view: (t) => ({ rot: Math.PI * ease(t / 0.35) }),
  });

  PP.registerTwist({
    id: 'sway',
    view: (t) => ({ tx: Math.sin(t * 3.3) * 38 }),
  });

  PP.registerTwist({
    id: 'spin',
    view: (t) => ({ rot: Math.sin(t * 2.1) * 0.5, scale: lerp(1, 0.86, ease(t / 0.3)) }),
  });

  PP.registerTwist({
    id: 'tiny',
    view: (t) => ({ scale: lerp(1, 0.64, ease(t / 0.3)), tx: Math.sin(t * 1.7) * 56, ty: Math.sin(t * 2.3 + 1) * 62 }),
  });

  PP.registerTwist({
    id: 'smoke', veil: true,
    create: (env, rng) => ({ puffs: Array.from({ length: 6 }, (_, i) => ({ x: rng.range(0, 360), y: lerp(env.top + 30, env.bottom - 30, (i + 0.5) / 6) + rng.range(-25, 25), r: rng.range(52, 78), v: rng.sign() * rng.range(45, 95) })) }),
    update(dt, s) {
      s.puffs.forEach((p) => {
        p.x += p.v * dt;
        if (p.x > 440) p.x = -80;
        if (p.x < -80) p.x = 440;
      });
    },
    draw(c, s) {
      s.puffs.forEach((p) => {
        const g = c.createRadialGradient(p.x, p.y, p.r * 0.25, p.x, p.y, p.r);
        g.addColorStop(0, 'rgba(214,210,232,0.96)');
        g.addColorStop(0.7, 'rgba(190,185,214,0.8)');
        g.addColorStop(1, 'rgba(190,185,214,0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(p.x, p.y, p.r, 0, TAU);
        c.fill();
      });
    },
  });

  PP.registerTwist({
    id: 'flicker', veil: true,
    create: () => ({ period: 1.2, dark: 0.42, first: 0.75 }),
    draw(c, s, env, t) {
      if (t < s.first) return;
      const k = (t - s.first) % s.period;
      if (k > s.dark) return;
      c.fillStyle = 'rgba(8,4,20,0.97)';
      c.fillRect(-400, -400, 1160, env.H + 800); // the HUD is drawn afterwards, so it stays lit
      D.eyes(c, env.cx, env.cy, 28, 13, 'panic', Math.sin(t * 9), 0);
    },
  });

  // A cat that wants attention: its paw parks on the job until you shove it off.
  PP.registerTwist({
    id: 'paw', veil: true, skip: ['cat'],
    create(env, rng) {
      const s = { rng, fur: rng.pick(['#ff9f45', '#8b86a8', '#3d3650', '#f2e3c6']), k: 0, wait: 0.45, side: 1, x: 0, y: 0, tx: 0, ty: 0, r: 62, shooed: 0 };
      aim(s, env);
      return s;
    },
    update(dt, s, env) {
      if (s.wait > 0) {
        s.wait -= dt;
        s.k = Math.max(0, s.k - dt * 5);
        if (s.wait <= 0) { aim(s, env); s.k = 0; env.sfx('meow'); }
      } else s.k = Math.min(1, s.k + dt * 3.2);
      s.x = lerp(s.side < 0 ? -90 : 450, s.tx, ease(s.k));
      s.y = s.ty;
    },
    down(x, y, s, env) {
      if (s.wait > 0 || s.k < 0.5 || dist(x, y, s.x, s.y) > s.r) return false;
      s.wait = 1.7;
      s.shooed++;
      env.sfx('bonk');
      env.buzz(22);
      return true;
    },
    draw(c, s) {
      if (s.k <= 0) return;
      const ox = s.side < 0 ? -90 : 450;
      D.noodle(c, [[ox, s.y + 40], [s.x, s.y]], s.fur, 68, 8);
      D.circ(c, s.x, s.y, 54, s.fur, 5);
      D.oval(c, s.x, s.y + 12, 23, 19, C.pink, 3);
      for (let i = -1; i <= 1; i++) D.circ(c, s.x + i * 25, s.y - 22 + Math.abs(i) * 8, 11, C.pink, 3);
      if (s.k >= 1) D.text(c, 'SHOVE ME', s.x, s.y + 74, 15, '#fff');
    },
  });
  function aim(s, env) {
    s.side = s.rng.sign();
    s.tx = env.cx + s.side * s.rng.range(0, 70);
    s.ty = env.cy + s.rng.range(-80, 120);
    s.x = s.side < 0 ? -90 : 450;
    s.y = s.ty;
  }
})();
