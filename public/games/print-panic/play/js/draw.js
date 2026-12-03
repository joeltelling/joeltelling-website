/* Print Panic: shared cartoon drawing helpers. Everything is vector, drawn in code. */
(function (g) {
  'use strict';
  const PP = (g.PP = g.PP || {});
  const { TAU } = PP.core;

  const INK = '#1b0f3a';
  const COL = {
    ink: INK, cream: '#fff4d6', white: '#ffffff', yellow: '#ffd23f', orange: '#ff8a1f', pink: '#ff4f9a',
    teal: '#2ee6d0', green: '#35d46a', red: '#ff4455', blue: '#3d7bff', purple: '#9a5cff',
    steel: '#c9d1e8', steelDark: '#6f7aa3', brass: '#e8b04a', bed: '#3a3358', support: '#e9e4ff',
  };
  const FONT = '"Arial Rounded MT Bold","Trebuchet MS","Segoe UI",system-ui,sans-serif';

  function text(c, str, x, y, size, fill, o) {
    o = o || {};
    c.save();
    c.translate(x, y);
    if (o.rot) c.rotate(o.rot);
    if (o.scale) c.scale(o.scale, o.scale);
    c.font = '900 ' + size + 'px ' + FONT;
    c.textAlign = o.align || 'center';
    c.textBaseline = 'middle';
    if (o.maxW) {
      const w = c.measureText(str).width;
      if (w > o.maxW) c.scale(o.maxW / w, o.maxW / w);
    }
    if (o.lw !== 0) {
      c.lineJoin = 'round';
      c.lineWidth = o.lw || Math.max(3, size * 0.2);
      c.strokeStyle = o.stroke || INK;
      c.strokeText(str, 0, size * 0.07);
      c.strokeText(str, 0, 0);
    }
    c.fillStyle = fill || '#fff';
    c.fillText(str, 0, 0);
    c.restore();
  }

  function wrap(c, str, x, y, maxW, lineH, size, fill, o) {
    c.save();
    c.font = '900 ' + size + 'px ' + FONT;
    const lines = [];
    let line = '';
    str.split(' ').forEach((w) => {
      const next = line ? line + ' ' + w : w;
      if (line && c.measureText(next).width > maxW) {
        lines.push(line);
        line = w;
      } else line = next;
    });
    lines.push(line);
    c.restore();
    lines.forEach((l, i) => text(c, l, x, y + i * lineH, size, fill, o));
    return lines.length;
  }

  function rr(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function paint(c, fill, lw, stroke) {
    if (fill) {
      c.fillStyle = fill;
      c.fill();
    }
    if (lw) {
      c.lineWidth = lw;
      c.strokeStyle = stroke || INK;
      c.lineJoin = 'round';
      c.stroke();
    }
  }

  function box(c, x, y, w, h, r, fill, lw) {
    rr(c, x, y, w, h, r);
    paint(c, fill, lw == null ? 4 : lw);
  }

  function circ(c, x, y, r, fill, lw) {
    c.beginPath();
    c.arc(x, y, Math.max(0, r), 0, TAU);
    paint(c, fill, lw == null ? 4 : lw);
  }

  function oval(c, x, y, rx, ry, fill, lw, rot) {
    c.beginPath();
    c.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), rot || 0, 0, TAU);
    paint(c, fill, lw == null ? 4 : lw);
  }

  function poly(c, pts, fill, lw) {
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    c.closePath();
    paint(c, fill, lw == null ? 4 : lw);
  }

  /** A rounded rope/noodle with an ink outline. */
  function noodle(c, pts, color, width, outline) {
    if (pts.length < 2) return;
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    if (outline !== 0) {
      c.strokeStyle = INK;
      c.lineWidth = width + (outline || 5);
      c.stroke();
    }
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
    c.restore();
  }

  function bezier(a, b, cc, d, n) {
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      out.push([
        u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * cc[0] + t * t * t * d[0],
        u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * cc[1] + t * t * t * d[1],
      ]);
    }
    return out;
  }

  function eyes(c, x, y, gap, r, mood, lx, ly) {
    for (const s of [-1, 1]) {
      const ex = x + s * gap;
      if (mood === 'happy') {
        c.beginPath();
        c.arc(ex, y + r * 0.3, r * 0.75, Math.PI * 1.1, Math.PI * 1.9);
        c.lineCap = 'round';
        c.strokeStyle = INK;
        c.lineWidth = Math.max(3, r * 0.4);
        c.stroke();
      } else if (mood === 'dead') {
        c.strokeStyle = INK;
        c.lineWidth = Math.max(3, r * 0.4);
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(ex - r * 0.6, y - r * 0.6);
        c.lineTo(ex + r * 0.6, y + r * 0.6);
        c.moveTo(ex + r * 0.6, y - r * 0.6);
        c.lineTo(ex - r * 0.6, y + r * 0.6);
        c.stroke();
      } else {
        const big = mood === 'panic' ? 1.2 : 1;
        circ(c, ex, y, r * big, '#fff', Math.max(2, r * 0.25));
        circ(c, ex + (lx || 0) * r * 0.45, y + (ly || 0) * r * 0.45, r * (mood === 'panic' ? 0.28 : 0.48), INK, 0);
      }
    }
  }

  function mouth(c, x, y, w, mood) {
    c.save();
    c.lineCap = 'round';
    c.strokeStyle = INK;
    c.lineWidth = Math.max(3, w * 0.14);
    c.beginPath();
    if (mood === 'happy') {
      c.arc(x, y - w * 0.2, w * 0.6, 0.1, Math.PI - 0.1);
      c.closePath();
      c.fillStyle = '#ff6f91';
      c.fill();
    } else if (mood === 'dead' || mood === 'sad') {
      c.arc(x, y + w * 0.5, w * 0.6, Math.PI * 1.2, Math.PI * 1.8);
    } else if (mood === 'panic') {
      c.ellipse(x, y + w * 0.1, w * 0.3, w * 0.42, 0, 0, TAU);
      c.fillStyle = '#5a1840';
      c.fill();
    } else {
      c.moveTo(x - w * 0.5, y);
      c.quadraticCurveTo(x - w * 0.25, y - w * 0.22, x, y);
      c.quadraticCurveTo(x + w * 0.25, y + w * 0.22, x + w * 0.5, y);
    }
    c.stroke();
    c.restore();
  }

  // Printed models. Origin is the middle of the base, about 100 wide and 90 tall.
  const MODELS = {
    boat: [['p', [[-52, -34], [56, -40], [40, 0], [-36, 0]]], ['r', -30, -62, 44, 30], ['r', -36, -72, 56, 12], ['r', -16, -90, 14, 20]],
    duck: [['e', -4, -26, 48, 28], ['e', 18, -66, 25, 24], ['p', [[36, -70], [62, -62], [36, -54]]], ['p', [[-40, -40], [-60, -58], [-30, -20]]]],
    frog: [['e', 0, -28, 50, 30], ['e', -24, -58, 17, 17], ['e', 24, -58, 17, 17], ['e', -38, -6, 20, 10], ['e', 38, -6, 20, 10]],
    ghost: [['e', 0, -52, 38, 38], ['r', -38, -52, 76, 44], ['e', -25, -10, 13, 10], ['e', 0, -10, 13, 10], ['e', 25, -10, 13, 10]],
  };
  const FACES = { boat: [-8, -50, 9, 4.5], duck: [18, -70, 9, 5], frog: [0, -60, 24, 8], ghost: [0, -56, 14, 8] };

  function shapePath(path, s) {
    if (s[0] === 'e') {
      path.moveTo(s[1] + s[3], s[2]);
      path.ellipse(s[1], s[2], s[3], s[4], 0, 0, TAU);
    } else if (s[0] === 'r') {
      path.rect(s[1], s[2], s[3], s[4]);
    } else {
      // keep every polygon wound clockwise so the layer-line clip unions cleanly
      let area = 0;
      s[1].forEach((p, i) => {
        const q = s[1][(i + 1) % s[1].length];
        area += p[0] * q[1] - q[0] * p[1];
      });
      const pts = area < 0 ? s[1].slice().reverse() : s[1];
      pts.forEach((p, i) => (i ? path.lineTo(p[0], p[1]) : path.moveTo(p[0], p[1])));
      path.closePath();
    }
  }

  function model(c, kind, x, y, scale, color, o) {
    o = o || {};
    const shapes = MODELS[kind] || MODELS.boat;
    c.save();
    c.translate(x, y);
    if (o.rot) {
      c.translate(0, -45 * scale);
      c.rotate(o.rot);
      c.translate(0, 45 * scale);
    }
    c.scale(scale, scale);
    const all = new Path2D();
    c.lineJoin = 'round';
    c.strokeStyle = INK;
    c.lineWidth = 8;
    shapes.forEach((s) => {
      const p = new Path2D();
      shapePath(p, s);
      shapePath(all, s);
      c.stroke(p);
    });
    c.fillStyle = color;
    shapes.forEach((s) => {
      const p = new Path2D();
      shapePath(p, s);
      c.fill(p);
    });
    c.save();
    c.clip(all);
    c.fillStyle = 'rgba(0,0,0,0.13)';
    for (let ly = -100; ly < 8; ly += 7) c.fillRect(-80, ly, 160, 2.2);
    c.fillStyle = 'rgba(255,255,255,0.28)';
    c.fillRect(-34, -100, 9, 110);
    c.restore();
    if (o.face !== false) {
      const f = FACES[kind] || FACES.boat;
      eyes(c, f[0], f[1], f[2], f[3] + 1.5, o.mood, o.lx, o.ly);
      mouth(c, f[0], f[1] + 17, 14, o.mood);
    }
    c.restore();
  }

  function spool(c, x, y, r, color, ang, mood) {
    circ(c, x, y, r, '#4b4470', Math.max(2, r * 0.09));
    circ(c, x, y, r * 0.84, color, Math.max(1.5, r * 0.06));
    c.save();
    c.translate(x, y);
    c.rotate(ang || 0);
    c.strokeStyle = 'rgba(0,0,0,0.16)';
    c.lineWidth = Math.max(1, r * 0.035);
    for (let k = 0.5; k < 0.82; k += 0.11) {
      c.beginPath();
      c.arc(0, 0, r * k, 0, TAU * 0.8);
      c.stroke();
    }
    c.restore();
    circ(c, x, y, r * 0.38, '#efeaff', Math.max(1.5, r * 0.06));
    if (mood) {
      eyes(c, x, y - r * 0.08, r * 0.15, r * 0.1, mood);
      mouth(c, x, y + r * 0.17, r * 0.22, mood);
    } else circ(c, x, y, r * 0.13, '#4b4470', Math.max(1, r * 0.04));
  }

  /** Bedward, the anxious printer. About 150 wide and 160 tall at scale 1, centred. */
  function bedward(c, x, y, s, mood, t) {
    c.save();
    c.translate(x, y);
    c.scale(s, s);
    const bob = Math.sin(t * (mood === 'panic' ? 22 : 6)) * (mood === 'panic' ? 2.5 : 3);
    c.translate(mood === 'panic' ? bob : 0, mood === 'happy' ? -Math.abs(Math.sin(t * 9)) * 9 : bob * 0.5);
    box(c, -66, -72, 16, 132, 6, COL.steel);
    box(c, 50, -72, 16, 132, 6, COL.steel);
    box(c, -70, -82, 140, 20, 8, COL.steel);
    const hx = Math.sin(t * 3.4) * 24;
    box(c, hx - 15, -62, 30, 24, 6, COL.orange);
    poly(c, [[hx - 7, -38], [hx + 7, -38], [hx, -28]], COL.brass, 3);
    box(c, -76, 40, 152, 40, 12, COL.purple);
    box(c, -40, 49, 80, 22, 6, '#12261f', 3);
    text(c, mood === 'happy' ? 'YAY!!' : mood === 'sad' ? 'oh no' : mood === 'dead' ? 'x_x' : mood === 'panic' ? 'AAAA' : 'ready?', 0, 60, 13, '#7cffb2', { lw: 0 });
    box(c, -46, -22, 92, 62, 18, COL.yellow);
    eyes(c, 0, -2, 18, 11, mood, Math.sin(t * 1.7), 0.2);
    mouth(c, 0, 23, 24, mood);
    if (mood === 'panic' || mood === 'sad') oval(c, 52, -14 + ((t * 40) % 16), 5, 8, '#6fd6ff', 2.5);
    c.restore();
  }

  function hand(c, x, y, s, pressed) {
    c.save();
    c.translate(x, y);
    c.scale(s, s);
    if (pressed) {
      c.beginPath();
      c.arc(0, 0, 21, 0, TAU);
      c.strokeStyle = 'rgba(255,255,255,0.8)';
      c.lineWidth = 4;
      c.stroke();
    }
    c.rotate(-0.45);
    box(c, -9, -2, 18, 44, 9, '#fff', 3.5);
    box(c, -16, 27, 42, 34, 15, '#fff', 3.5);
    c.restore();
  }

  function arrow(c, x1, y1, x2, y2, color) {
    const a = Math.atan2(y2 - y1, x2 - x1);
    noodle(c, [[x1, y1], [x2 - Math.cos(a) * 8, y2 - Math.sin(a) * 8]], color, 7);
    poly(c, [[x2 + Math.cos(a) * 8, y2 + Math.sin(a) * 8], [x2 + Math.cos(a + 2.4) * 16, y2 + Math.sin(a + 2.4) * 16], [x2 + Math.cos(a - 2.4) * 16, y2 + Math.sin(a - 2.4) * 16]], color, 3);
  }

  function arcArrow(c, x, y, r, dir, color, phase) {
    const span = 1.9;
    const a0 = (phase || 0) - (span / 2) * dir;
    const pts = [];
    for (let i = 0; i <= 16; i++) {
      const a = a0 + (i / 16) * span * dir;
      pts.push([x + Math.cos(a) * r, y + Math.sin(a) * r]);
    }
    noodle(c, pts, color, 7);
    const end = a0 + span * dir;
    const tx = x + Math.cos(end) * r, ty = y + Math.sin(end) * r;
    const h = end + (Math.PI / 2) * dir;
    poly(c, [[tx + Math.cos(h) * 15, ty + Math.sin(h) * 15], [tx + Math.cos(end) * 12, ty + Math.sin(end) * 12], [tx - Math.cos(end) * 12, ty - Math.sin(end) * 12]], color, 3);
  }

  /** Animated demonstration of a move, centred on x,y within roughly 150x150 at scale 1. */
  function moveIcon(c, move, x, y, s, t) {
    c.save();
    c.translate(x, y);
    c.scale(s, s);
    const k = (t * 0.85) % 1;
    const wave = Math.sin(t * 9);
    if (move === 'poke') {
      const down = k < 0.4;
      if (down) circ(c, 0, 0, 22 + k * 75, 'rgba(255,255,255,0.2)', 0);
      hand(c, 4, down ? 4 : -14, 1.1, down);
    } else if (move === 'flick') {
      arrow(c, -55, 25, 55, -25, COL.yellow);
      hand(c, -55 + Math.min(1, k * 2) * 110, 25 - Math.min(1, k * 2) * 50, 1, k < 0.5);
    } else if (move === 'drag') {
      const p = 0.5 - 0.5 * Math.cos(t * 3);
      arrow(c, -45, 30, 45, -30, COL.teal);
      hand(c, -45 + p * 90, 30 - p * 60, 1, true);
    } else if (move === 'yank') {
      const p = Math.min(1, k * 1.5);
      arrow(c, -45, -40, -45, 45, COL.pink);
      hand(c, 5, -40 + p * 75, 1, k < 0.72);
      if (k >= 0.72) text(c, 'LET GO!', 30, -45, 20, COL.yellow);
    } else if (move === 'scrub') {
      arrow(c, -15, -40, -62, -40, COL.teal);
      arrow(c, 15, -40, 62, -40, COL.teal);
      hand(c, wave * 40, 0, 1, true);
    } else if (move === 'twirl') {
      arcArrow(c, 0, 0, 55, 1, COL.yellow, t * 4);
      hand(c, Math.cos(t * 4 + 2) * 34, Math.sin(t * 4 + 2) * 34, 0.9, true);
    } else if (move === 'squeeze') {
      const held = k < 0.65;
      circ(c, 0, 0, 44, 'rgba(255,255,255,0.15)', 0);
      c.beginPath();
      c.arc(0, 0, 44, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, k / 0.65));
      c.strokeStyle = COL.green;
      c.lineWidth = 9;
      c.stroke();
      hand(c, 4, held ? 4 : -16, 1.1, held);
    } else if (move === 'shake') {
      c.save();
      c.rotate(wave * 0.3);
      c.translate(wave * 9, 0);
      box(c, -28, -52, 56, 104, 12, COL.blue);
      box(c, -21, -42, 42, 78, 4, '#bfe6ff', 2.5);
      eyes(c, 0, -14, 9, 7, 'panic');
      mouth(c, 0, 12, 16, 'panic');
      c.restore();
      for (const d of [-1, 1]) {
        noodle(c, [[d * 48, -30], [d * 60, -12]], COL.yellow, 5);
        noodle(c, [[d * 50, 8], [d * 66, 20]], COL.yellow, 5);
      }
    }
    c.restore();
  }

  function rays(c, x, y, r, color, ang, n) {
    c.save();
    c.translate(x, y);
    c.rotate(ang);
    c.fillStyle = color;
    n = n || 12;
    for (let i = 0; i < n; i++) {
      c.beginPath();
      c.moveTo(0, 0);
      c.arc(0, 0, r, (i / n) * TAU, ((i + 0.5) / n) * TAU);
      c.fill();
    }
    c.restore();
  }

  PP.draw = { COL, FONT, text, wrap, rr, paint, box, circ, oval, poly, noodle, bezier, eyes, mouth, model, MODEL_KINDS: Object.keys(MODELS), spool, bedward, hand, arrow, arcArrow, moveIcon, rays };
})(typeof window !== 'undefined' ? window : globalThis);
