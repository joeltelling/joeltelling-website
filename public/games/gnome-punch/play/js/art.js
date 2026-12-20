/* Procedural drawing: no image assets. Everything is canvas paths. */
(function () {
  'use strict';
  const TAU = Math.PI * 2;
  const FONT = "Bangers, Impact, 'Arial Black', system-ui, sans-serif";

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function rr(c, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    c.beginPath(); c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function ell(c, x, y, rx, ry, rot) { c.beginPath(); c.ellipse(x, y, rx, ry, rot || 0, 0, TAU); }
  function circ(c, x, y, r) { c.beginPath(); c.arc(x, y, r, 0, TAU); }
  function star(c, x, y, r, rot, pts) {
    pts = pts || 5; c.beginPath();
    for (let i = 0; i < pts * 2; i++) {
      const a = rot + i * Math.PI / pts - Math.PI / 2, rad = i % 2 ? r * 0.45 : r;
      c.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
    }
    c.closePath();
  }
  function line(c, x1, y1, x2, y2) { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); }

  /* Comic-book text with a thick outline. */
  function text(c, str, x, y, size, fill, stroke, rot, alpha, align) {
    c.save();
    c.translate(x, y); if (rot) c.rotate(rot);
    if (alpha != null) c.globalAlpha = alpha;
    c.font = size + 'px ' + FONT;
    c.textAlign = align || 'center'; c.textBaseline = 'middle';
    c.lineJoin = 'round'; c.lineWidth = Math.max(3, size * 0.2);
    c.strokeStyle = stroke || '#1a0a2e'; c.strokeText(str, 0, 0);
    c.fillStyle = fill || '#fff'; c.fillText(str, 0, 0);
    c.restore();
  }

  /* ================= BACKGROUNDS ================= */
  function makeBackground(p, W, H, dpr, seed) {
    const cv = document.createElement('canvas');
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const c = cv.getContext('2d');
    c.scale(dpr, dpr);
    const R = mulberry32(seed || 1);
    const yH = H * 0.30;

    // sky
    let g = c.createLinearGradient(0, 0, 0, yH + 4);
    g.addColorStop(0, p.sky[0]); g.addColorStop(1, p.sky[1]);
    c.fillStyle = g; c.fillRect(0, 0, W, yH + 4);

    // nebula glow
    for (let i = 0; i < 3; i++) {
      const x = R() * W, y = R() * yH * 0.7, r = 90 + R() * 120;
      const rg = c.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, p.sky[1] + '55'); rg.addColorStop(1, p.sky[1] + '00');
      c.fillStyle = rg; c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // stars
    c.fillStyle = '#fff';
    for (let i = 0; i < 150; i++) {
      const x = R() * W, y = R() * yH * 0.96, r = R() * 1.5 + 0.3;
      c.globalAlpha = (0.25 + R() * 0.75) * (1 - y / yH * 0.65);
      circ(c, x, y, r); c.fill();
    }
    c.globalAlpha = 1;

    // big planet / moon
    if (p.body) {
      const b = p.body, bx = b.x * W, by = b.y * H + 20;
      const glow = c.createRadialGradient(bx, by, b.r * 0.6, bx, by, b.r * 2);
      glow.addColorStop(0, b.c2 + '66'); glow.addColorStop(1, b.c2 + '00');
      c.fillStyle = glow; c.fillRect(bx - b.r * 2, by - b.r * 2, b.r * 4, b.r * 4);
      if (b.ring) {
        c.save(); c.translate(bx, by); c.rotate(-0.28);
        c.strokeStyle = b.c2; c.globalAlpha = 0.55; c.lineWidth = 7;
        c.beginPath(); c.ellipse(0, 0, b.r * 1.7, b.r * 0.38, 0, Math.PI, TAU); c.stroke();   // back half
        c.restore(); c.globalAlpha = 1;
      }
      const bg2 = c.createRadialGradient(bx - b.r * 0.35, by - b.r * 0.35, b.r * 0.1, bx, by, b.r);
      bg2.addColorStop(0, b.c1); bg2.addColorStop(1, b.c2);
      c.fillStyle = bg2; circ(c, bx, by, b.r); c.fill();
      // craters / bands
      c.globalAlpha = 0.14; c.fillStyle = '#000';
      for (let i = 0; i < 5; i++) { circ(c, bx + (R() - 0.5) * b.r, by + (R() - 0.5) * b.r, 4 + R() * 12); c.fill(); }
      c.globalAlpha = 1;
      if (b.ring) {
        c.save(); c.translate(bx, by); c.rotate(-0.28);
        c.strokeStyle = b.c2; c.globalAlpha = 0.85; c.lineWidth = 7;
        c.beginPath(); c.ellipse(0, 0, b.r * 1.7, b.r * 0.38, 0, 0, Math.PI); c.stroke();    // front half
        c.restore(); c.globalAlpha = 1;
      }
    }

    // horizon silhouettes (mountains, or stadium stands for arenas)
    if (p.field) {
      // stands + crowd
      c.fillStyle = '#0a0f26'; c.fillRect(0, yH - 54, W, 56);
      for (let i = 0; i < 380; i++) {
        c.fillStyle = ['#ff5a5f', '#ffd23f', '#4cc3ff', '#ffffff', '#7bed5b'][Math.floor(R() * 5)];
        c.globalAlpha = 0.55; c.fillRect(R() * W, yH - 52 + R() * 48, 2, 2.5);
      }
      c.globalAlpha = 1;
      // light towers
      [0.08, 0.92].forEach(fx => {
        const x = fx * W;
        c.fillStyle = '#1b2447'; c.fillRect(x - 3, yH - 130, 6, 80);
        const lg = c.createRadialGradient(x, yH - 135, 4, x, yH - 135, 90);
        lg.addColorStop(0, '#ffffffee'); lg.addColorStop(0.2, (p.glow || '#fff') + '88'); lg.addColorStop(1, (p.glow || '#fff') + '00');
        c.fillStyle = lg; c.fillRect(x - 100, yH - 235, 200, 200);
      });
      // goal posts
      c.strokeStyle = '#ffd23f'; c.lineWidth = 3; c.lineCap = 'round';
      line(c, W / 2, yH + 2, W / 2, yH - 22);
      c.beginPath(); c.moveTo(W / 2 - 24, yH - 44); c.lineTo(W / 2 - 24, yH - 22); c.lineTo(W / 2 + 24, yH - 22); c.lineTo(W / 2 + 24, yH - 44); c.stroke();
    } else {
      [[p.mount2, 70, 0.045], [p.mount, 48, 0.07]].forEach(([col, hmax, fr], layer) => {
        c.fillStyle = col;
        c.beginPath(); c.moveTo(0, yH + 2);
        let x = 0;
        while (x < W + 40) {
          const hh = 10 + R() * hmax;
          c.lineTo(x, yH - hh * (layer ? 0.8 : 1));
          x += 24 + R() * 48;
        }
        c.lineTo(W, yH + 2); c.closePath(); c.fill();
      });
    }

    // ground
    g = c.createLinearGradient(0, yH, 0, H);
    g.addColorStop(0, p.ground[0]); g.addColorStop(1, p.ground[1]);
    c.fillStyle = g; c.fillRect(0, yH, W, H - yH);

    // perspective bands
    const N = 14;
    for (let k = 0; k < N; k++) {
      const y0 = yH + (H - yH) * Math.pow(k / N, 1.8), y1 = yH + (H - yH) * Math.pow((k + 1) / N, 1.8);
      if (k % 2) { c.fillStyle = 'rgba(255,255,255,0.07)'; c.fillRect(0, y0, W, y1 - y0); }
      if (p.field && k % 2 === 0 && k > 0) {
        c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 1 + k * 0.25; line(c, 0, y0, W, y0);
      }
    }
    // converging lines
    c.strokeStyle = p.line; c.globalAlpha = p.field ? 0.4 : 0.16; c.lineWidth = 1.5;
    for (let i = -8; i <= 8; i++) line(c, W / 2 + i * 14, yH, W / 2 + i * 120, H);
    c.globalAlpha = 1;

    // horizon haze + vignette
    const hz = c.createLinearGradient(0, yH - 30, 0, yH + 40);
    hz.addColorStop(0, p.sky[1] + '00'); hz.addColorStop(0.5, p.sky[1] + '55'); hz.addColorStop(1, p.sky[1] + '00');
    c.fillStyle = hz; c.fillRect(0, yH - 30, W, 70);
    const vg = c.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.5)');
    c.fillStyle = vg; c.fillRect(0, 0, W, H);
    return cv;
  }

  /* Ambient floating specks (snow, embers, bubbles...). a = {x,y,vx,vy,s,ph} in [0,1] units. */
  function drawAmbient(c, list, kind, W, H, t) {
    c.save();
    for (const a of list) {
      const x = a.x * W + Math.sin(t * 0.8 + a.ph) * 10, y = a.y * H;
      switch (kind) {
        case 'ember': c.fillStyle = 'rgba(255,' + (140 + a.ph * 12 | 0) + ',40,0.8)'; circ(c, x, y, a.s * 1.4); c.fill(); break;
        case 'bubble': c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 1.5; circ(c, x, y, a.s * 3); c.stroke(); break;
        case 'leaf': c.fillStyle = 'rgba(160,255,120,0.7)'; ell(c, x, y, a.s * 2.6, a.s * 1.2, t + a.ph); c.fill(); break;
        case 'ash': c.fillStyle = 'rgba(255,230,200,0.45)'; circ(c, x, y, a.s); c.fill(); break;
        case 'sparkle': c.globalAlpha = 0.4 + 0.6 * Math.abs(Math.sin(t * 2 + a.ph * 5)); c.fillStyle = '#fff'; star(c, x, y, a.s * 2.4, t, 4); c.fill(); c.globalAlpha = 1; break;
        default: c.fillStyle = 'rgba(255,255,255,0.85)'; circ(c, x, y, a.s * 1.2); c.fill();     // snow
      }
    }
    c.restore();
  }

  /* ================= COOKIES + PLATE ================= */
  function cookie(c, x, y, r, seed) {
    const g = c.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
    g.addColorStop(0, '#f0bf7a'); g.addColorStop(1, '#b8782f');
    c.fillStyle = g; circ(c, x, y, r); c.fill();
    c.strokeStyle = '#7d4a1a'; c.lineWidth = 1.6; c.stroke();
    c.fillStyle = '#4a2410';
    for (let i = 0; i < 5; i++) {
      const a = seed * 12.9 + i * 1.26, d = r * (0.25 + 0.4 * ((Math.sin(seed * 7 + i * 3.1) + 1) / 2));
      circ(c, x + Math.cos(a) * d, y + Math.sin(a) * d, r * 0.13); c.fill();
    }
  }
  const PILE = [[-52, -4], [-18, -8], [18, -8], [52, -4], [-34, -22], [0, -26], [34, -22], [-16, -40], [18, -40], [0, -56]];
  function drawPlate(c, x, y, count, sc, t, danger) {
    c.save(); c.translate(x, y); c.scale(sc, sc);
    if (danger) { c.shadowColor = '#ff2d55'; c.shadowBlur = 24 + 10 * Math.sin(t * 10); }
    ell(c, 0, 14, 108, 28); c.fillStyle = '#e9eef7'; c.fill(); c.shadowBlur = 0;
    c.strokeStyle = '#9aa7c2'; c.lineWidth = 3; c.stroke();
    ell(c, 0, 12, 88, 21); c.fillStyle = '#cfd8ea'; c.fill();
    // holly trim
    for (let i = 0; i < 7; i++) {
      const a = Math.PI * (0.1 + i * 0.13);
      c.fillStyle = '#1f9a3e'; ell(c, -96 + i * 6, 26 + Math.sin(a) * 2, 8, 3.5, -0.5); c.fill();
    }
    c.fillStyle = '#e02534'; circ(c, -82, 25, 3.5); c.fill(); circ(c, -76, 27, 3.5); c.fill();
    for (let i = 0; i < Math.min(count, PILE.length); i++) cookie(c, PILE[i][0], PILE[i][1] + 6, 19, i + 1);
    c.restore();
  }

  /* ================= GNOME ================= */
  function drawGnome(c, o) {
    const d = o.def, s = o.sc * (d.size || 1);
    c.save();
    c.translate(o.x, o.y); c.scale(s, s);
    if (o.rot) c.rotate(o.rot);
    c.globalAlpha = o.alpha == null ? 1 : o.alpha;
    const w = o.walk || 0, t = o.t || 0, ouch = !!o.ouch;
    const sw = Math.sin(w);
    const bob = ouch ? 0 : Math.abs(sw) * 5;
    const skin = '#f6c8a2';

    // jetpack (behind body)
    if (d.fly) {
      c.fillStyle = '#9aa4b8'; rr(c, -34, -50, 15, 32, 6); c.fill(); rr(c, 19, -50, 15, 32, 6); c.fill();
      c.fillStyle = '#d63a3a'; c.fillRect(-34, -40, 15, 5); c.fillRect(19, -40, 15, 5);
      const fl = 14 + Math.random() * 10;
      [-26.5, 26.5].forEach(fx => {
        c.fillStyle = '#ff8a1f'; c.beginPath(); c.moveTo(fx - 6, -18); c.lineTo(fx, -18 + fl + 8); c.lineTo(fx + 6, -18); c.fill();
        c.fillStyle = '#ffe14d'; c.beginPath(); c.moveTo(fx - 3, -18); c.lineTo(fx, -18 + fl); c.lineTo(fx + 3, -18); c.fill();
      });
    }
    c.translate(0, -bob);

    // boots
    c.fillStyle = '#2b1a10';
    ell(c, -13, -3 - Math.max(0, sw) * 4, 11, 6); c.fill();
    ell(c, 13, -3 - Math.max(0, -sw) * 4, 11, 6); c.fill();

    // arms (swing / raised when carrying loot)
    c.strokeStyle = d.body; c.lineWidth = 9; c.lineCap = 'round';
    const raise = o.carry ? 1 : 0;
    line(c, -22, -40, -32 - sw * 2, -26 - raise * 24 + sw * 3);
    line(c, 22, -40, 32 + sw * 2, -26 - raise * 30 - sw * 3);
    c.fillStyle = skin; circ(c, -32 - sw * 2, -26 - raise * 24 + sw * 3, 6); c.fill();
    circ(c, 32 + sw * 2, -26 - raise * 30 - sw * 3, 6); c.fill();
    if (o.carry) cookie(c, 34, -64, 11, 3);

    // tunic + belt
    c.fillStyle = d.body; rr(c, -24, -46, 48, 40, 14); c.fill();
    c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(-24, -29, 48, 6);
    c.fillStyle = '#ffd23f'; rr(c, -5, -30, 10, 8, 2); c.fill();

    // face
    c.fillStyle = skin; ell(c, 0, -64, 22, 19.5); c.fill();
    c.fillStyle = 'rgba(255,120,120,0.35)'; circ(c, -14, -61, 5); c.fill(); circ(c, 14, -61, 5); c.fill();

    // beard
    c.beginPath(); c.moveTo(-23, -64);
    c.bezierCurveTo(-36, -48, -28, -24, 0, -14);
    c.bezierCurveTo(28, -24, 36, -48, 23, -64);
    c.bezierCurveTo(14, -54, 6, -60, 0, -56);
    c.bezierCurveTo(-6, -60, -14, -54, -23, -64);
    c.closePath();
    c.fillStyle = '#fff'; c.fill(); c.strokeStyle = '#c4cce0'; c.lineWidth = 2; c.stroke();
    c.strokeStyle = '#dfe4f2'; c.lineWidth = 1.6;
    line(c, -8, -44, -10, -28); line(c, 8, -44, 10, -28); line(c, 0, -40, 0, -22);

    // nose
    const ng = c.createRadialGradient(-2, -64, 1, 0, -61, 10);
    ng.addColorStop(0, '#ffc2b8'); ng.addColorStop(1, '#f2766b');
    c.fillStyle = ng; circ(c, 0, -61, 9.5); c.fill();

    // eyes
    if (ouch) {
      c.strokeStyle = '#1a0a2e'; c.lineWidth = 3;
      [-8, 8].forEach(ex => { line(c, ex - 4, -76, ex + 4, -68); line(c, ex + 4, -76, ex - 4, -68); });
      ell(c, 0, -49, 6, 8); c.fillStyle = '#5a1a2a'; c.fill();
    } else {
      [-8, 8].forEach(ex => {
        ell(c, ex, -72, 5, 6); c.fillStyle = '#fff'; c.fill();
        c.fillStyle = '#1a0a2e'; circ(c, ex + (o.look || 0), -71, 2.8); c.fill();
      });
      c.strokeStyle = '#3a2a2a'; c.lineWidth = 3;      // angry brows
      line(c, -14, -83, -3, -77); line(c, 14, -83, 3, -77);
    }
    if (d.fly) {                                        // goggles
      c.strokeStyle = '#333'; c.lineWidth = 3; c.fillStyle = 'rgba(120,220,255,0.55)';
      circ(c, -8, -72, 7.5); c.fill(); c.stroke(); circ(c, 8, -72, 7.5); c.fill(); c.stroke();
      line(c, -1, -72, 1, -72);
    }
    if (d.cloak) {                                      // ninja mask band
      c.fillStyle = '#1e1636'; rr(c, -23, -80, 46, 14, 6); c.fill();
      c.fillStyle = '#fff'; [-8, 8].forEach(ex => { ell(c, ex, -73, 4.5, 3, ex > 0 ? -0.2 : 0.2); c.fill(); });
      c.fillStyle = '#1e1636'; c.beginPath(); c.moveTo(22, -76); c.lineTo(42 + sw * 3, -70); c.lineTo(36, -66); c.lineTo(22, -70); c.fill();
    }

    // hat
    const wob = Math.sin(t * 6 + (o.ph || 0)) * 3 + (ouch ? -10 : 0) + sw * 2;
    const tipX = 24 + wob, tipY = -152 + Math.abs(wob) * 0.4;
    c.beginPath(); c.moveTo(-29, -82);
    c.quadraticCurveTo(-16, -120, tipX, tipY);
    c.quadraticCurveTo(14, -112, 29, -82);
    c.closePath();
    const hg = c.createLinearGradient(-30, 0, 30, 0);
    hg.addColorStop(0, d.hat); hg.addColorStop(0.55, d.hat); hg.addColorStop(1, 'rgba(0,0,0,0.35)');
    c.fillStyle = d.hat; c.fill();
    c.fillStyle = 'rgba(0,0,0,0.18)'; c.beginPath(); c.moveTo(6, -86); c.quadraticCurveTo(14, -112, tipX, tipY); c.quadraticCurveTo(14, -112, 29, -82); c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 2; c.stroke();
    ell(c, 0, -82, 31, 7); c.fillStyle = d.hat; c.fill(); c.stroke();
    c.fillStyle = 'rgba(255,255,255,0.28)'; ell(c, -4, -84, 22, 2.5); c.fill();
    if (d.special) { c.fillStyle = '#fff'; star(c, -2, -108, 6, t * 2, 4); c.fill(); }

    // bucket helmet
    if (d.bucket) {
      const bg3 = c.createLinearGradient(-26, 0, 26, 0);
      bg3.addColorStop(0, '#6e7787'); bg3.addColorStop(0.4, '#c9d0dd'); bg3.addColorStop(1, '#6e7787');
      c.beginPath(); c.moveTo(-28, -80); c.lineTo(-22, -112); c.lineTo(22, -112); c.lineTo(28, -80); c.closePath();
      c.fillStyle = bg3; c.fill(); c.strokeStyle = '#444b5a'; c.lineWidth = 2; c.stroke();
      ell(c, 0, -112, 22, 5); c.fillStyle = '#8b94a5'; c.fill(); c.stroke();
      c.fillStyle = '#444b5a'; circ(c, -14, -98, 2); c.fill(); circ(c, 14, -98, 2); c.fill(); circ(c, 0, -98, 2); c.fill();
      line(c, -26, -86, 26, -86);
    }

    // hit flash on the face
    if (o.flash > 0) { c.globalAlpha = Math.min(1, o.flash * 5) * (o.alpha == null ? 1 : o.alpha); c.fillStyle = '#fff'; ell(c, 0, -64, 24, 22); c.fill(); }
    c.restore();

    // HP pips for armoured gnomes
    if (o.maxHp > 1 && o.hp > 0 && !ouch) {
      c.save(); c.translate(o.x, o.y - 164 * s);
      const bw = 44 * o.sc;
      c.fillStyle = 'rgba(0,0,0,0.55)'; rr(c, -bw / 2 - 2, -5, bw + 4, 10, 5); c.fill();
      c.fillStyle = '#7bed5b'; rr(c, -bw / 2, -3, bw * Math.max(0, o.hp / o.maxHp), 6, 3); c.fill();
      c.restore();
    }
  }

  function shadow(c, x, y, sc, a) {
    c.save(); c.globalAlpha = a == null ? 0.3 : a; c.fillStyle = '#000';
    ell(c, x, y, 30 * sc, 8 * sc); c.fill(); c.restore();
  }

  /* ================= BOSS: AARON DONALD (helmet on, no face needed) ================= */
  function drawBoss(c, b, t) {
    const navy = '#16377f', navyD = '#0b2155', gold = '#f2b705', goldD = '#b88700';
    c.save();
    c.translate(b.x, b.y);
    const breathe = Math.sin(t * 2.2) * 0.012;
    c.scale(b.sc * (1 - breathe), b.sc * (1 + breathe));
    if (b.tilt) c.rotate(b.tilt);
    if (b.crouch) c.scale(1 + b.crouch * 0.06, 1 - b.crouch * 0.1);

    // legs + cleats
    [-1, 1].forEach(sd => {
      c.fillStyle = navy; rr(c, sd * 34 - 26, -125, 52, 125, 14); c.fill();
      c.fillStyle = gold; c.fillRect(sd * 34 - 4, -120, 8, 105);
      c.fillStyle = '#0d0d12'; ell(c, sd * 38, -2, 36, 13); c.fill();
    });
    // torso
    const tg = c.createLinearGradient(-100, -260, 100, -110);
    tg.addColorStop(0, '#2352b8'); tg.addColorStop(1, navyD);
    c.beginPath(); c.moveTo(-96, -246); c.quadraticCurveTo(0, -278, 96, -246); c.lineTo(78, -112); c.quadraticCurveTo(0, -96, -78, -112); c.closePath();
    c.fillStyle = tg; c.fill(); c.strokeStyle = navyD; c.lineWidth = 4; c.stroke();
    c.fillStyle = gold; c.fillRect(-80, -132, 160, 9);
    text(c, '99', 0, -190, 78, '#fff', navyD);

    // arms: spread when charging, raised when winding up
    const spread = (b.charge || 0) * 0.45 + (b.crouch || 0) * 0.3;
    [-1, 1].forEach(sd => {
      c.save(); c.translate(sd * 104, -240); c.rotate(sd * (0.12 + spread) + Math.sin(t * 2 + sd) * 0.04);
      c.fillStyle = navyD; ell(c, 0, 4, 52, 40); c.fill();          // shoulder pad
      c.strokeStyle = gold; c.lineWidth = 6; c.stroke();
      c.fillStyle = navy; rr(c, -26, 20, 52, 108, 20); c.fill();
      c.fillStyle = gold; c.fillRect(-26, 42, 52, 8);
      ell(c, 0, 138, 33, 30); c.fillStyle = '#d8a000'; c.fill();     // glove
      c.strokeStyle = goldD; c.lineWidth = 3; c.stroke();
      c.strokeStyle = goldD; c.lineWidth = 2; line(c, -14, 130, -14, 146); line(c, 0, 128, 0, 148); line(c, 14, 130, 14, 146);
      c.restore();
    });

    // gnome-lord beard poking under the facemask
    c.beginPath(); c.moveTo(-50, -232); c.bezierCurveTo(-64, -190, -30, -140, 0, -122); c.bezierCurveTo(30, -140, 64, -190, 50, -232); c.closePath();
    c.fillStyle = '#fff'; c.fill(); c.strokeStyle = '#c4cce0'; c.lineWidth = 3; c.stroke();
    c.strokeStyle = '#dfe4f2'; c.lineWidth = 2; line(c, -14, -210, -18, -150); line(c, 14, -210, 18, -150); line(c, 0, -200, 0, -135);

    // horns (behind helmet)
    [-1, 1].forEach(sd => {
      c.save(); c.scale(sd, 1);
      const horn = () => { c.beginPath(); c.moveTo(-58, -330); c.bezierCurveTo(-150, -362, -166, -262, -108, -246); c.bezierCurveTo(-76, -238, -64, -268, -84, -280); };
      c.lineCap = 'round'; c.strokeStyle = goldD; c.lineWidth = 34; horn(); c.stroke();
      c.strokeStyle = gold; c.lineWidth = 24; horn(); c.stroke();
      c.strokeStyle = '#ffe58a'; c.lineWidth = 6; c.beginPath(); c.moveTo(-70, -336); c.bezierCurveTo(-136, -356, -152, -280, -112, -256); c.stroke();
      c.restore();
    });

    // helmet
    const hg = c.createRadialGradient(-26, -330, 10, 0, -300, 86);
    hg.addColorStop(0, '#3a6ee0'); hg.addColorStop(1, navyD);
    ell(c, 0, -300, 80, 82); c.fillStyle = hg; c.fill();
    c.strokeStyle = '#06143a'; c.lineWidth = 5; c.stroke();
    c.fillStyle = gold; c.beginPath(); c.moveTo(-9, -380); c.quadraticCurveTo(0, -386, 9, -380); c.lineTo(8, -322); c.lineTo(-8, -322); c.closePath(); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.22)'; ell(c, -34, -340, 20, 11, -0.6); c.fill();
    [-1, 1].forEach(sd => { c.fillStyle = gold; circ(c, sd * 74, -290, 11); c.fill(); c.strokeStyle = goldD; c.lineWidth = 2; c.stroke(); });

    // facemask
    rr(c, -54, -296, 108, 80, 32); c.fillStyle = 'rgba(4,6,16,0.9)'; c.fill();
    // glowing angry eyes behind the bars
    const glow = 0.7 + 0.3 * Math.sin(t * 5);
    c.fillStyle = b.rage ? '#ff3b3b' : '#ffe14d'; c.shadowColor = c.fillStyle; c.shadowBlur = 14 * glow;
    ell(c, -25, -274, 14, 6, 0.28); c.fill(); ell(c, 25, -274, 14, 6, -0.28); c.fill();
    c.shadowBlur = 0;
    c.strokeStyle = '#d3d8e4'; c.lineWidth = 7; c.lineCap = 'round';
    rr(c, -54, -296, 108, 80, 32); c.stroke();
    c.lineWidth = 5; line(c, -48, -262, 48, -262); line(c, -44, -240, 44, -240); line(c, 0, -296, 0, -216);
    c.strokeStyle = 'rgba(255,255,255,0.5)'; c.lineWidth = 2; line(c, -50, -264, 50, -264);

    // tiny gnome hat on top (the boss of all gnomes)
    c.beginPath(); c.moveTo(-34, -372); c.quadraticCurveTo(-14, -420, 34 + Math.sin(t * 5) * 4, -456); c.quadraticCurveTo(22, -408, 36, -372); c.closePath();
    c.fillStyle = '#d62f3a'; c.fill(); c.strokeStyle = 'rgba(0,0,0,0.4)'; c.lineWidth = 3; c.stroke();
    ell(c, 1, -372, 38, 9); c.fillStyle = '#d62f3a'; c.fill(); c.stroke();
    c.fillStyle = '#fff'; circ(c, 36, -454, 7); c.fill();

    // hit flash
    if (b.flash > 0) { c.globalAlpha = Math.min(0.85, b.flash * 6); c.fillStyle = '#fff'; ell(c, 0, -300, 82, 84); c.fill(); c.globalAlpha = 1; }
    // dizzy stars when staggered / beaten
    if (b.dizzy) {
      for (let i = 0; i < 4; i++) {
        const a = t * 4 + i * TAU / 4;
        c.fillStyle = '#ffe14d'; star(c, Math.cos(a) * 90, -392 + Math.sin(a) * 18, 12, a * 2); c.fill();
      }
    }
    c.restore();
  }

  /* ================= PLAYER LIMBS ================= */
  function drawLimb(c, l, t) {
    const dx = l.px - l.ox, dy = l.py - l.oy, ang = Math.atan2(dy, dx);
    const ca = Math.cos(ang), sa = Math.sin(ang);
    c.save(); c.lineCap = 'round';
    if (l.kind === 'hand') {
      c.strokeStyle = '#6e0b12'; c.lineWidth = 46; line(c, l.ox, l.oy, l.px, l.py);
      c.strokeStyle = '#d7202b'; c.lineWidth = 38; line(c, l.ox, l.oy, l.px, l.py);
      c.strokeStyle = 'rgba(255,255,255,0.18)'; c.lineWidth = 8; line(c, l.ox - sa * 8, l.oy + ca * 8, l.px - sa * 8, l.py + ca * 8);
      // fur cuff
      c.save(); c.translate(l.px - ca * 34, l.py - sa * 34); c.rotate(ang + Math.PI / 2);
      rr(c, -25, -10, 50, 20, 10); c.fillStyle = '#fff'; c.fill(); c.strokeStyle = '#c4cce0'; c.lineWidth = 2; c.stroke();
      c.restore();
      // glove
      c.save(); c.translate(l.px, l.py); c.rotate(ang + Math.PI / 2);
      rr(c, -25, -32, 50, 54, 18); c.fillStyle = '#1d1d24'; c.fill();
      c.fillStyle = 'rgba(255,255,255,0.14)'; rr(c, -19, -28, 14, 24, 7); c.fill();
      c.strokeStyle = '#3a3a46'; c.lineWidth = 2.5; line(c, -9, -30, -9, -12); line(c, 3, -31, 3, -12); line(c, 15, -30, 15, -12);
      ell(c, -26, 2, 8, 13, 0.3); c.fillStyle = '#1d1d24'; c.fill();
      c.restore();
    } else if (l.kind === 'foot') {
      c.strokeStyle = '#6e0b12'; c.lineWidth = 56; line(c, l.ox, l.oy, l.px, l.py);
      c.strokeStyle = '#c71c28'; c.lineWidth = 48; line(c, l.ox, l.oy, l.px, l.py);
      c.save(); c.translate(l.px, l.py); c.rotate(ang + Math.PI / 2);
      rr(c, -28, 6, 56, 26, 12); c.fillStyle = '#fff'; c.fill(); c.strokeStyle = '#c4cce0'; c.lineWidth = 2; c.stroke();   // fur
      rr(c, -29, -46, 58, 58, 16); c.fillStyle = '#2a1a10'; c.fill();                                                   // boot
      rr(c, -29, -46, 58, 18, 10); c.fillStyle = '#111'; c.fill();                                                      // sole
      c.strokeStyle = '#444'; c.lineWidth = 2.5; for (let i = -18; i <= 18; i += 12) line(c, i, -43, i, -31);
      c.fillStyle = '#ffd23f'; for (let i = 0; i < 3; i++) { rr(c, -9, -22 + i * 10, 18, 4, 2); c.fill(); }             // laces
      c.restore();
    } else {                                                           // nose
      const r = 30 + (l.big || 0) * 18 + Math.sin(t * 8) * 1.5;
      c.strokeStyle = '#6b4325'; c.lineWidth = 56; line(c, l.ox, l.oy, l.px, l.py);
      c.strokeStyle = '#a4703f'; c.lineWidth = 46; line(c, l.ox, l.oy, l.px, l.py);
      c.strokeStyle = 'rgba(255,255,255,0.2)'; c.lineWidth = 10; line(c, l.ox - sa * 10, l.oy + ca * 10, l.px - sa * 10, l.py + ca * 10);
      c.shadowColor = '#ff2d55'; c.shadowBlur = 36;
      const ng = c.createRadialGradient(l.px - r * 0.35, l.py - r * 0.4, r * 0.1, l.px, l.py, r);
      ng.addColorStop(0, '#ff9aa8'); ng.addColorStop(0.35, '#ff2d55'); ng.addColorStop(1, '#a30a2a');
      c.fillStyle = ng; circ(c, l.px, l.py, r); c.fill();
      c.shadowBlur = 0;
      c.fillStyle = 'rgba(255,255,255,0.75)'; ell(c, l.px - r * 0.35, l.py - r * 0.42, r * 0.22, r * 0.13, -0.6); c.fill();
    }
    c.restore();
  }

  function drawOrb(c, o, t) {
    const P = window.Cfg.POWERS[o.type];
    const bob = Math.sin(t * 3 + o.bob) * 6, pulse = 1 + Math.sin(t * 7 + o.bob) * 0.06;
    const fade = o.life < 2 ? (Math.sin(t * 20) > 0 ? 1 : 0.35) : 1;
    c.save(); c.translate(o.x, o.y + bob); c.scale(pulse, pulse); c.globalAlpha = fade;
    c.shadowColor = P.color; c.shadowBlur = 24;
    const g = c.createRadialGradient(-6, -8, 2, 0, 0, 30);
    g.addColorStop(0, '#fff'); g.addColorStop(0.35, P.color); g.addColorStop(1, 'rgba(0,0,0,0.55)');
    c.fillStyle = g; circ(c, 0, 0, 30); c.fill(); c.shadowBlur = 0;
    c.strokeStyle = '#fff'; c.lineWidth = 3; circ(c, 0, 0, 30); c.stroke();
    c.font = '30px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#fff';
    c.fillText(P.icon, 0, 2);
    c.restore();
  }

  window.Art = { FONT, text, rr, ell, circ, star, line, makeBackground, drawAmbient, drawPlate, cookie, drawGnome, shadow, drawBoss, drawLimb, drawOrb, mulberry32 };
})();
