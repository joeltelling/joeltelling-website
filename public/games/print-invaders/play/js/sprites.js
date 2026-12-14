/* Print Invaders - pixel art, drawn in code.
   Every sprite is a small grid of characters mapped to palette colours, rendered
   to an offscreen canvas 1 art-pixel = 1 canvas pixel, then scaled up (nearest) in game. */
(function (global) {
  'use strict';

  const PAL = {
    '.': null,
    k: '#16113a', // outline (deep navy)
    w: '#f4f8ff', // white
    g: '#b7c3ea', // light steel
    G: '#7480b8', // steel
    d: '#404a82', // dark steel
    c: '#3fd9f2', // cyan
    C: '#a6f4ff', // light cyan
    b: '#1e86d6', // blue
    B: '#2d9bff', // bright blue
    n: '#0f4f9a', // navy blue
    o: '#ff9a1f', // orange
    O: '#ffbe55', // light orange
    y: '#ffd83a', // yellow
    Y: '#c98a12', // dark yellow
    r: '#ff3355', // red
    R: '#a8162f', // dark red
    p: '#ff5fc8', // pink
    P: '#b0309a', // dark pink
    l: '#8fe03a', // lime
    L: '#4f9a1e', // dark lime
    u: '#9c6bff', // purple
    e: '#2b2260', // dark purple
    // boat hull placeholders (recoloured per variant)
    h: '#ff9a1f', H: '#c2600a', j: '#ffc060'
  };

  const BOAT_COLORS = {
    orange: { h: '#ff9a1f', H: '#c2600a', j: '#ffc060' },
    blue:   { h: '#27b4ff', H: '#0e6fb8', j: '#8fdcff' },
    pink:   { h: '#ff5fc8', H: '#b0309a', j: '#ff9fe0' },
    green:  { h: '#8fe03a', H: '#4f9a1e', j: '#c5f27a' }
  };

  /* ---------------- invaders (16 x 12) ---------------- */

  const SPOOL = [[
    '..kkkkkkkkkkkk..',
    '.kggggggggggGGk.',
    '.kGGGGGGGGGGGGk.',
    '..kCCcCCcCCcck..',
    '..kcbcbcbcbcbk..',
    '..kCcCcCcCcCck..',
    '..kcbcbcbcbcbk..',
    '.kGGGGGGGGGGGGk.',
    '.kgggggggggggGk.',
    '..kkkkkkkkkkkk..',
    '.kGdk..kk..kdGk.',
    '.kkk........kkk.'
  ], [
    '..kkkkkkkkkkkk..',
    '.kggggggggggGGk.',
    '.kGGGGGGGGGGGGk.',
    '..kcCcCcCcCcck..',
    '..kbcbcbcbcbck..',
    '..kcCcCcCcCcck..',
    '..kbcbcbcbcbck..',
    '.kGGGGGGGGGGGGk.',
    '.kgggggggggggGk.',
    '..kkkkkkkkkkkk..',
    '..kdGk.kk.kGdk..',
    '...kkk....kkk...'
  ]];

  const CRAWLER = [[
    '...kkkkkkkkkk...',
    '..kOOOOOOOOOOk..',
    '..kokkkkkkkkok..',
    '..kokRrkkrRkok..',
    '..kokkkkkkkkok..',
    '..kooooooooook..',
    '.OO.kkYYYYkk.OO.',
    'OO...kYyyYk...OO',
    'O.O..kkyykk..O.O',
    'O....Oyyyyo....O',
    '......Oyyo......',
    '.......yy.......'
  ], [
    '...kkkkkkkkkk...',
    '..kOOOOOOOOOOk..',
    '..kokkkkkkkkok..',
    '..kokRrkkrRkok..',
    '..kokkkkkkkkok..',
    '..kooooooooook..',
    'OO..kkYYYYkk..OO',
    '.OO..kYyyYk..OO.',
    '..O..kkyykk..O..',
    '..O..Oyyyyo..O..',
    '......Oyyo......',
    '.......yy.......'
  ]];

  // 3D-Benchy-ish boat; colours come from the variant palette
  const BOAT = [[
    '..kkk...........',
    '..kHk...........',
    '..kHkkkkk.......',
    '.kkjjjjjjk......',
    '.kjkkjjkkjk.....',
    '.kjjjjjjjjkk..kk',
    'kkkkkkkkkkkkkkjk',
    'kjhhhhhhhhhhhhjk',
    '.kHhhhhhhhhhhhk.',
    '..kHHhhhhhhhHk..',
    '...kkHHHHHHkk...',
    '.....yo..oy.....'
  ], [
    '..kkk...........',
    '..kHk...........',
    '..kHkkkkk.......',
    '.kkjjjjjjk......',
    '.kjkkjjkkjk.....',
    '.kjjjjjjjjkk..kk',
    'kkkkkkkkkkkkkkjk',
    'kjhhhhhhhhhhhhjk',
    '.kHhhhhhhhhhhhk.',
    '..kHHhhhhhhhHk..',
    '...kkHHHHHHkk...',
    '......yooy......'
  ]];

  /* ---------------- bonus saucer (20 x 10) ---------------- */
  const UFO = [[
    '.......kkkkkk.......',
    '.....kkCCCCCCkk.....',
    '....kCCccccccCCk....',
    '...kkGGGGGGGGGGkk...',
    '..kgggggggggggggGk..',
    '.kGyGGpGGyGGpGGyGGk.',
    '..kkkGGGGGGGGGGkkk..',
    '....kkk.kkkk.kkk....',
    '.....y..oooo..y.....',
    '....................'
  ], [
    '.......kkkkkk.......',
    '.....kkCCCCCCkk.....',
    '....kCCccccccCCk....',
    '...kkGGGGGGGGGGkk...',
    '..kgggggggggggggGk..',
    '.kGpGGyGGpGGyGGpGGk.',
    '..kkkGGGGGGGGGGkkk..',
    '....kkk.kkkk.kkk....',
    '.....p..oooo..p.....',
    '....................'
  ]];

  /* ---------------- Joelbot on his filament-cannon tank (24 x 20) ---------------- */
  // The tank is drawn procedurally (see drawTank); Joelbot is a sprite grid (14 x 15).
  const JOELBOT = [
    '...w..w.w.w...',
    '..wwwwwwwww...',
    '..wwwwwwwww...',
    '..BBBBBBBBB...',
    '.bBwkBBBwkBb..',
    '.bwwwwwwwwwb..',
    '..wwwkkkwww...',
    '....kgwgk.....',
    '..kwwwwwwwk...',
    '..kwBBBBBwk...',
    '..kwwwwwwwwww.',
    '...kgwwwgk....',
    '....kwk.kwk...',
    '...kwwk.kwwk..',
    '..kkkkk.kkkkk.'
  ];

  function px(g, x, y, w, h, col) { g.fillStyle = col; g.fillRect(x, y, w, h); }

  // 22 x 20 tank with a filament nozzle tower (centre x = 6) and a spool on the back
  function drawTank() {
    const c = document.createElement('canvas');
    c.width = 22; c.height = 20;
    const g = c.getContext('2d');
    const K = PAL.k;
    // nozzle tower
    px(g, 3, 1, 6, 10, K); px(g, 4, 2, 4, 9, PAL.G); px(g, 5, 2, 1, 9, PAL.g); px(g, 4, 5, 4, 1, PAL.d);
    px(g, 4, 1, 4, 1, PAL.Y); px(g, 5, 0, 2, 2, PAL.y); px(g, 5, 0, 2, 1, PAL.w);
    // spool
    px(g, 13, 3, 8, 9, K); px(g, 14, 4, 6, 1, PAL.g); px(g, 14, 10, 6, 1, PAL.G);
    for (let y = 5; y <= 9; y++) px(g, 14, y, 6, 1, (y % 2) ? PAL.c : PAL.C);
    px(g, 14, 5, 1, 5, PAL.b);
    // hose
    px(g, 9, 6, 5, 1, PAL.o); px(g, 9, 7, 1, 4, PAL.o); px(g, 10, 6, 3, 1, PAL.O);
    // body
    px(g, 0, 9, 22, 7, K); px(g, 1, 10, 20, 5, PAL.G); px(g, 1, 10, 20, 1, PAL.g);
    px(g, 3, 12, 8, 2, PAL.y);
    for (let x = 3; x < 11; x += 3) px(g, x + 1, 12, 1, 2, K);
    px(g, 15, 12, 5, 2, PAL.c); px(g, 16, 12, 1, 1, PAL.w); px(g, 18, 13, 1, 1, K);
    // treads
    px(g, 0, 15, 22, 5, K); px(g, 1, 16, 20, 3, PAL.d); px(g, 1, 16, 20, 1, PAL.G);
    [3, 8, 13, 18].forEach(function (x) { px(g, x, 16, 3, 3, PAL.Y); px(g, x, 16, 2, 2, PAL.y); });
    return c;
  }

  function drawPlayer(joelbotCanvas) {
    const c = document.createElement('canvas');
    c.width = 32; c.height = 20;
    const g = c.getContext('2d');
    g.drawImage(drawTank(), 10, 0);
    g.drawImage(joelbotCanvas, 0, 5);
    return c;
  }

  /* ---------------- projectiles ---------------- */
  const BOLT = [
    '.ww.',
    '.ww.',
    'oyyo',
    'oyyo',
    'oyyo',
    'oyyo',
    '.oo.',
    '.oo.',
    '.Oo.',
    '.o..'
  ];

  const BOMB = [[
    '.pp..',
    '.pp..',
    '..pp.',
    '..pp.',
    '.pp..',
    '.pp..',
    '..pp.',
    '..pp.',
    '.PP..',
    '..P..'
  ], [
    '..pp.',
    '..pp.',
    '.pp..',
    '.pp..',
    '..pp.',
    '..pp.',
    '.pp..',
    '.pp..',
    '..PP.',
    '...P.'
  ]];

  // Joelbot head, used for the lives counter (11 x 7)
  const HEAD = [
    '..w..w.w.w.',
    '.wwwwwwwww.',
    '.wwwwwwwww.',
    '.BBBBBBBBB.',
    'bBwkBBBwkBb',
    'bwwwwwwwwwb',
    '.wwwkkkwww.'
  ];

  /* ---------------- helpers ---------------- */

  function makeCanvas(rows, pal, w, h) {
    const cw = w || Math.max.apply(null, rows.map(function (r) { return r.length; }));
    const ch = h || rows.length;
    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const g = c.getContext('2d');
    for (let y = 0; y < rows.length; y++) {
      const row = rows[y];
      for (let x = 0; x < row.length; x++) {
        const col = pal[row[x]];
        if (col) { g.fillStyle = col; g.fillRect(x, y, 1, 1); }
      }
    }
    return c;
  }

  function composite(layers, w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    layers.forEach(function (l) { g.drawImage(l.canvas, l.x, l.y); });
    return c;
  }

  // deterministic pseudo random so backdrops look the same every load
  function rng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shade(hex, amt) { // amt -1..1
    const n = parseInt(hex.slice(1), 16);
    let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    if (amt >= 0) { r += (255 - r) * amt; g += (255 - g) * amt; b += (255 - b) * amt; }
    else { r *= 1 + amt; g *= 1 + amt; b *= 1 + amt; }
    return 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')';
  }

  /* ---------------- sprite canvases ---------------- */

  function buildSpriteCanvases() {
    const out = {};
    out.spool0 = makeCanvas(SPOOL[0], PAL);
    out.spool1 = makeCanvas(SPOOL[1], PAL);
    out.crawler0 = makeCanvas(CRAWLER[0], PAL);
    out.crawler1 = makeCanvas(CRAWLER[1], PAL);
    Object.keys(BOAT_COLORS).forEach(function (name) {
      const pal = Object.assign({}, PAL, BOAT_COLORS[name]);
      out['boat_' + name + '0'] = makeCanvas(BOAT[0], pal);
      out['boat_' + name + '1'] = makeCanvas(BOAT[1], pal);
    });
    out.ufo0 = makeCanvas(UFO[0], PAL);
    out.ufo1 = makeCanvas(UFO[1], PAL);
    out.bolt = makeCanvas(BOLT, PAL);
    out.bomb0 = makeCanvas(BOMB[0], PAL);
    out.bomb1 = makeCanvas(BOMB[1], PAL);
    out.head = makeCanvas(HEAD, PAL);
    out.joelbot = makeCanvas(JOELBOT, PAL);
    out.player = drawPlayer(out.joelbot);
    return out;
  }

  /* ---------------- lego-style bunker bricks (12 x 12) ---------------- */

  function brickCanvas(base, cracked, variant) {
    const c = document.createElement('canvas');
    c.width = 12; c.height = 12;
    const g = c.getContext('2d');
    const body = shade(base, variant * 0.08);
    g.fillStyle = '#16113a'; g.fillRect(0, 0, 12, 12);
    g.fillStyle = body; g.fillRect(1, 1, 10, 10);
    g.fillStyle = shade(base, 0.45); g.fillRect(1, 1, 10, 2); g.fillRect(1, 1, 2, 10);
    g.fillStyle = shade(base, -0.35); g.fillRect(1, 9, 10, 2); g.fillRect(9, 1, 2, 10);
    // stud
    g.fillStyle = shade(base, 0.25); g.fillRect(4, 4, 4, 4);
    g.fillStyle = shade(base, 0.6); g.fillRect(4, 4, 4, 1); g.fillRect(4, 4, 1, 4);
    if (cracked) {
      g.fillStyle = '#16113a';
      g.fillRect(5, 1, 1, 3); g.fillRect(6, 4, 1, 2); g.fillRect(4, 6, 2, 1);
      g.fillRect(3, 7, 1, 2); g.fillRect(7, 6, 1, 3); g.fillRect(8, 8, 2, 1);
      g.globalAlpha = 0.35; g.fillRect(1, 1, 10, 10); g.globalAlpha = 1;
    }
    return c;
  }

  function buildBrickCanvases() {
    const out = {};
    [['cyan', '#3fd0f0'], ['gold', '#f2b72a']].forEach(function (pair) {
      for (let v = 0; v < 3; v++) {
        out['brick_' + pair[0] + v] = brickCanvas(pair[1], false, v - 1);
        out['brick_' + pair[0] + v + 'x'] = brickCanvas(pair[1], true, v - 1);
      }
    });
    return out;
  }

  /* ---------------- backdrop ---------------- */

  function starsCanvas(size, count, seed, big) {
    const r = rng(seed);
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const g = c.getContext('2d');
    const cols = ['#ffffff', '#bfe9ff', '#ffd6f6', '#fff1b8', '#9fb4ff'];
    for (let i = 0; i < count; i++) {
      const x = (r() * size) | 0, y = (r() * size) | 0;
      const s = big ? (r() < 0.35 ? 4 : 3) : (r() < 0.2 ? 3 : 2);
      g.globalAlpha = big ? 0.95 : 0.55 + r() * 0.4;
      g.fillStyle = cols[(r() * cols.length) | 0];
      g.fillRect(x, y, s, s);
      if (big && s === 4) { // little sparkle cross
        g.globalAlpha = 0.5;
        g.fillRect(x - 3, y + 1, 10, 2); g.fillRect(x + 1, y - 3, 2, 10);
      }
    }
    return c;
  }

  function planetCanvas() {
    const B = 8, R = 16; // block size, radius in blocks
    const c = document.createElement('canvas');
    c.width = c.height = (R * 2 + 1) * B;
    const g = c.getContext('2d');
    const r = rng(7);
    const cols = ['#1a3aa6', '#2250cc', '#2f6ff0', '#4f93ff', '#82bcff'];
    for (let by = -R; by <= R; by++) {
      for (let bx = -R; bx <= R; bx++) {
        const d = Math.sqrt(bx * bx + by * by);
        if (d > R) continue;
        const n = Math.sin(bx * 0.55 + by * 0.3) + Math.sin(by * 0.7 - bx * 0.2) + (r() - 0.5) * 0.9;
        let idx = 2 + Math.round(n * 0.9);
        // light from top-left, shade bottom-right
        idx += Math.round((-(bx + by) / R) * 1.2);
        idx = Math.max(0, Math.min(cols.length - 1, idx));
        g.fillStyle = cols[idx];
        g.fillRect((bx + R) * B, (by + R) * B, B, B);
      }
    }
    return c;
  }

  function moonCanvas() {
    const B = 6, R = 7;
    const c = document.createElement('canvas');
    c.width = c.height = (R * 2 + 1) * B;
    const g = c.getContext('2d');
    for (let by = -R; by <= R; by++) {
      for (let bx = -R; bx <= R; bx++) {
        if (Math.sqrt(bx * bx + by * by) > R) continue;
        g.fillStyle = (bx + by) > 3 ? '#4a3d86' : '#7b68c2';
        g.fillRect((bx + R) * B, (by + R) * B, B, B);
      }
    }
    g.fillStyle = '#3a2f70';
    [[3, 4], [8, 8], [5, 10], [9, 3], [10, 6]].forEach(function (p) { g.fillRect(p[0] * B, p[1] * B, B * 2, B * 2 - 2); });
    return c;
  }

  function mountainsCanvas(W, Hh) {
    const c = document.createElement('canvas');
    c.width = W; c.height = Hh;
    const g = c.getContext('2d');
    const r = rng(21);
    const STEP = 12;
    // glowing horizon arc
    g.save();
    g.shadowColor = '#3fd9f2'; g.shadowBlur = 24;
    g.strokeStyle = '#4fc8ff'; g.lineWidth = 4;
    g.beginPath();
    g.ellipse(W / 2, Hh + 380, W * 0.78, 470, 0, Math.PI * 1.14, Math.PI * 1.86);
    g.stroke();
    g.restore();

    function ridge(baseY, amp, base, light, seedOffset) {
      let h = amp * 0.5, vel = 0;
      const heights = [];
      for (let x = 0; x < W; x += STEP) {
        vel += (r() - 0.5) * amp * 0.28;
        vel *= 0.8;
        h += vel;
        // pull back toward middle so ridges don't wander off
        h += (amp * 0.45 - h) * 0.04;
        h = Math.max(6, Math.min(amp, h));
        heights.push(h);
      }
      heights.forEach(function (hh, i) {
        const x = i * STEP;
        const top = Math.round((baseY - hh) / STEP) * STEP;
        g.fillStyle = base; g.fillRect(x, top, STEP, Hh - top);
        g.fillStyle = light; g.fillRect(x, top, STEP, STEP / 2);
        if (i % 3 === 0) { g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(x, top + STEP, STEP, Hh - top); }
      });
    }
    ridge(Hh - 40, 190, '#2c2487', '#4d44c8', 0);
    ridge(Hh - 10, 120, '#4a2fa0', '#8a5ae0', 1);
    return c;
  }

  function floorCanvas(W, Hh) {
    const c = document.createElement('canvas');
    c.width = W; c.height = Hh;
    const g = c.getContext('2d');
    g.fillStyle = '#241a63'; g.fillRect(0, 0, W, Hh);
    // tile grid
    const T = 60;
    for (let y = 0; y < Hh; y += T / 2) {
      for (let x = 0; x < W; x += T) {
        const odd = ((y / (T / 2)) | 0) % 2;
        g.fillStyle = ((((x / T) | 0) + odd) % 2) ? '#2c2178' : '#2a1f70';
        g.fillRect(x, y, T, T / 2);
        g.fillStyle = '#4636a8'; g.fillRect(x, y, T, 2); g.fillRect(x, y, 2, T / 2);
      }
    }
    // amber floor lights
    g.fillStyle = '#ff9a1f';
    [[40, 40], [240, 110], [420, 36], [640, 100], [140, 150], [560, 160]].forEach(function (p) {
      g.fillRect(p[0], p[1], 44, 8);
      g.fillStyle = 'rgba(255,154,31,0.25)'; g.fillRect(p[0] - 6, p[1] - 4, 56, 16);
      g.fillStyle = '#ff9a1f';
    });
    // glowing top edge
    g.fillStyle = '#3fd9f2'; g.fillRect(0, 0, W, 4);
    g.fillStyle = 'rgba(63,217,242,0.25)'; g.fillRect(0, 4, W, 10);
    return c;
  }

  function buildBackdropCanvases(W, H) {
    return {
      stars1: starsCanvas(256, 55, 11, false),
      stars2: starsCanvas(512, 16, 33, true),
      planet: planetCanvas(),
      moon: moonCanvas(),
      mountains: mountainsCanvas(W, 320),
      floor: floorCanvas(W, H - 1090)
    };
  }

  global.PI_ART = {
    PAL: PAL,
    buildSpriteCanvases: buildSpriteCanvases,
    buildBrickCanvases: buildBrickCanvases,
    buildBackdropCanvases: buildBackdropCanvases,
    boatColors: Object.keys(BOAT_COLORS)
  };
})(window);
