/* Print Invaders - a mobile-first Space Invaders homage built on Phaser 3.
   Portrait 720x1280 logical canvas, scaled to fit any screen. */
(function () {
  'use strict';

  const AUDIO = window.PI_AUDIO;
  const ART = window.PI_ART;

  /* ------------------------------------------------------------------ constants */
  const W = 720, H = 1280;
  const FONT = '"Press Start 2P", "Courier New", monospace';
  const FLOOR_Y = 1090;           // top of the floor / control deck
  const PLAYER_Y = 1086;          // bottom of the player sprite
  const PLAYER_SCALE = 3;
  const PLAYER_SPEED = 430;
  const INV_SCALE = 4;
  const COLS = 8, ROWS = 5;
  const CELL_X = 74, CELL_Y = 62;
  const STEP_DX = 12, DROP_DY = 28;
  const INVADE_Y = 1000;          // invaders reaching this line = game over
  const BRICK = 18;               // on-screen brick size
  const BUNKER_X = [90, 270, 450, 630];
  const BUNKER_TOP = 872;
  const ARCH = ['01111110', '11111111', '11111111', '11000011', '11000011'];

  const BTN = {
    left:  { x: 100, y: 1185, r: 64 },
    right: { x: 256, y: 1185, r: 64 },
    pause: { x: 388, y: 1142, r: 30 },
    mute:  { x: 388, y: 1232, r: 30 },
    fire:  { x: 596, y: 1185, r: 84 }
  };

  const QUIPS = [
    'FRESH FILAMENT LOADED!', 'LAYER ONE... GO!', 'BED LEVELED. FIRE!',
    'NO SPAGHETTI TODAY!', 'NOZZLE IS HOT!', 'SLICING THEM UP!',
    'PRINT IT. BLAST IT.', 'INFILL THE INVADERS!'
  ];

  const Store = {
    getHi: function () { try { return parseInt(localStorage.getItem('pi_hi'), 10) || 0; } catch (e) { return 0; } },
    setHi: function (v) { try { localStorage.setItem('pi_hi', String(v)); } catch (e) { /* ignore */ } }
  };

  const params = new URLSearchParams(window.location.search);
  const DEBUG_BOT = params.has('bot');
  const DEBUG_AUTOSTART = params.has('autostart') || DEBUG_BOT;
  const DEBUG_GOD = params.has('god');
  const DEBUG_SIM = parseFloat(params.get('sim')) || 0;   // fast-forward N seconds before first frame (testing)

  /* ------------------------------------------------------------------ helpers */
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function inCircle(x, y, b) { const dx = x - b.x, dy = y - b.y; return dx * dx + dy * dy <= b.r * b.r; }
  function overlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return Math.abs(ax - bx) * 2 < aw + bw && Math.abs(ay - by) * 2 < ah + bh;
  }
  function txt(scene, x, y, str, size, color, ox, oy) {
    const t = scene.add.text(x, y, str, { fontFamily: FONT, fontSize: size + 'px', color: color || '#ffffff' });
    t.setOrigin(ox === undefined ? 0.5 : ox, oy === undefined ? 0.5 : oy);
    return t;
  }
  function vibrate(ms) { try { if (!DEBUG_SIM && navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* ignore */ } }

  /* ------------------------------------------------------------------ backdrop shared by all scenes */
  function addBackdrop(scene) {
    const bg = {};
    const grad = scene.add.graphics().setDepth(0);
    grad.fillGradientStyle(0x04041a, 0x04041a, 0x1d1266, 0x1d1266, 1);
    grad.fillRect(0, 0, W, FLOOR_Y + 4);
    bg.s1 = scene.add.tileSprite(W / 2, FLOOR_Y / 2, W, FLOOR_Y, 'stars1').setDepth(1);
    bg.s2 = scene.add.tileSprite(W / 2, FLOOR_Y / 2, W, FLOOR_Y, 'stars2').setDepth(1);
    bg.planet = scene.add.image(60, 250, 'planet').setDepth(2).setScale(1.1);
    bg.moon = scene.add.image(648, 240, 'moon').setDepth(2);
    scene.add.image(0, FLOOR_Y - 320, 'mountains').setOrigin(0, 0).setDepth(3);
    scene.add.image(0, FLOOR_Y, 'floor').setOrigin(0, 0).setDepth(4);
    return bg;
  }
  function scrollBackdrop(bg, dt) {
    bg.s1.tilePositionY -= 10 * dt;
    bg.s2.tilePositionY -= 26 * dt;
    bg.s2.tilePositionX += 3 * dt;
  }

  /* ------------------------------------------------------------------ Boot */
  class BootScene extends Phaser.Scene {
    constructor() { super('Boot'); }
    preload() {
      this.load.image('logo', 'assets/logo.png');
    }
    create() {
      const add = (key, canvas, nearest) => {
        if (this.textures.exists(key)) return;
        const tex = this.textures.addCanvas(key, canvas);
        if (nearest) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
      };
      const sprites = ART.buildSpriteCanvases();
      Object.keys(sprites).forEach((k) => add(k, sprites[k], true));
      const bricks = ART.buildBrickCanvases();
      Object.keys(bricks).forEach((k) => add(k, bricks[k], true));
      const bd = ART.buildBackdropCanvases(W, H);
      Object.keys(bd).forEach((k) => add(k, bd[k], true));
      this.scene.start(DEBUG_AUTOSTART ? 'Game' : 'Title');
    }
  }

  /* ------------------------------------------------------------------ Title */
  class TitleScene extends Phaser.Scene {
    constructor() { super('Title'); }
    create() {
      this.bg = addBackdrop(this);
      this.t = 0;
      this.starting = false;

      txt(this, W - 22, 22, '3DPN', 30, '#3fd9f2', 1, 0).setDepth(20);

      const logo = this.add.image(W / 2, 175, 'logo').setDepth(20);
      logo.setScale(1.22);
      this.tweens.add({ targets: logo, y: 187, duration: 1400, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });

      txt(this, W / 2, 322, 'DEFEND THE BUILD PLATE!', 20, '#ffd83a').setDepth(20);

      // score table
      const rows = [
        { key: 'spool', label: '= 30 PTS', y: 420 },
        { key: 'crawler', label: '= 20 PTS', y: 492 },
        { key: 'boat_orange', label: '= 10 PTS', y: 564 },
        { key: 'ufo', label: '= ??? BONUS', y: 636 }
      ];
      this.legend = [];
      rows.forEach((r) => {
        const sc = r.key === 'ufo' ? 3 : 3.5;
        const s = this.add.image(W / 2 - 150, r.y, r.key + '0').setScale(sc).setDepth(20);
        this.legend.push({ s: s, key: r.key });
        txt(this, W / 2 - 70, r.y, r.label, 22, '#ffffff', 0, 0.5).setDepth(20);
      });
      this.time.addEvent({
        delay: 450, loop: true, callback: () => {
          this.frame = (this.frame || 0) ^ 1;
          this.legend.forEach((l) => l.s.setTexture(l.key + this.frame));
        }
      });

      // hero
      this.hero = this.add.image(W / 2, 880, 'player').setOrigin(0.5, 1).setScale(7).setDepth(20);
      this.tweens.add({ targets: this.hero, y: 892, duration: 700, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
      txt(this, W / 2, 925, 'JOELBOT', 18, '#3fd9f2').setDepth(20);

      this.startText = txt(this, W / 2, 1010, 'TAP TO START', 34, '#ffd83a').setDepth(20).setStroke('#16113a', 8);
      this.tweens.add({ targets: this.startText, alpha: 0.15, duration: 520, yoyo: true, repeat: -1 });

      const hi = Store.getHi();
      txt(this, W / 2, 1062, 'HI-SCORE ' + String(hi).padStart(6, '0'), 18, '#3fd9f2').setDepth(20).setStroke('#16113a', 6);

      txt(this, W / 2, 1160, 'DRAG TO MOVE + AUTO-FIRE', 16, '#ffffff').setDepth(20);
      txt(this, W / 2, 1195, 'OR USE THE ON-SCREEN BUTTONS', 16, '#b7c3ea').setDepth(20);
      txt(this, W / 2, 1240, 'KEYBOARD: ARROWS + SPACE', 14, '#7480b8').setDepth(20);

      this.input.on('pointerdown', () => this.begin());
      this.input.keyboard.on('keydown-SPACE', () => this.begin());
      this.input.keyboard.on('keydown-ENTER', () => this.begin());
    }
    begin() {
      if (this.starting) return;
      this.starting = true;
      AUDIO.unlock();
      AUDIO.play('start');
      this.cameras.main.fadeOut(280, 0, 0, 20);
      this.cameras.main.once('camerafadeoutcomplete', () => this.scene.start('Game'));
    }
    update(time, delta) {
      scrollBackdrop(this.bg, Math.min(delta / 1000, 0.05));
    }
  }

  /* ------------------------------------------------------------------ Game */
  class GameScene extends Phaser.Scene {
    constructor() { super('Game'); }

    create() {
      if (!DEBUG_SIM) this.cameras.main.fadeIn(250, 0, 0, 20);
      this.simming = false;
      this.bg = addBackdrop(this);

      this.score = 0;
      this.lives = 3;
      this.level = 1;
      this.nextExtra = 2500;
      this.hi = Store.getHi();
      this.state = 'intro';   // intro | play | dying | clear | over
      this.stateT = 0;
      this.paused = false;
      this.clock = 0;
      this.bolts = [];
      this.bombs = [];
      this.inv = [];
      this.bricks = [];
      this.ufo = null;
      this.ufoTimer = rnd(10, 16);
      this.ufoBlip = 0;
      this.invuln = 0;
      this.nextShot = 0;
      this.fireT = 1;
      this.grid = { dir: 1, timer: 0, frame: 0, stepIdx: 0, total: ROWS * COLS };
      this.pauseObjs = [];
      this.overObjs = [];
      this.bot = DEBUG_BOT;

      this.buildPlayer();
      this.buildHud();
      this.buildControls();
      this.setupInput();
      this.startWave();

      const onHidden = () => { if (this.state === 'play' || this.state === 'intro') this.setPaused(true); };
      this.game.events.on(Phaser.Core.Events.HIDDEN, onHidden);
      this.events.once('shutdown', () => this.game.events.off(Phaser.Core.Events.HIDDEN, onHidden));

      if (DEBUG_SIM) {   // testing aid: run the simulation headlessly, then render the result
        this.simming = true;
        for (let i = 0; i < DEBUG_SIM * 60; i++) this.update(0, 1000 / 60);
        this.simming = false;
      }
    }

    /* ---------- construction ---------- */

    buildPlayer() {
      this.player = this.add.image(W / 2, PLAYER_Y, 'player').setOrigin(0.5, 1).setScale(PLAYER_SCALE).setDepth(30);
    }

    buildHud() {
      const bar = this.add.graphics().setDepth(50);
      bar.fillStyle(0x05051a, 0.72); bar.fillRect(0, 0, W, 96);
      bar.fillStyle(0x3fd9f2, 0.9); bar.fillRect(0, 96, W, 3);
      txt(this, 24, 16, 'SCORE', 15, '#3fd9f2', 0, 0).setDepth(51);
      this.scoreText = txt(this, 24, 42, '000000', 26, '#ffffff', 0, 0).setDepth(51);
      txt(this, W / 2, 16, 'HI-SCORE', 15, '#ff5fc8', 0.5, 0).setDepth(51);
      this.hiText = txt(this, W / 2, 42, String(this.hi).padStart(6, '0'), 26, '#ffffff', 0.5, 0).setDepth(51);
      this.waveText = txt(this, W - 24, 16, 'WAVE 1', 15, '#ffd83a', 1, 0).setDepth(51);
      this.lifeIcons = [];
      this.refreshScore();
      this.refreshLives();
    }

    refreshScore() {
      this.scoreText.setText(String(this.score).padStart(6, '0'));
      if (this.score > this.hi) {
        this.hi = this.score;
        this.hiText.setText(String(this.hi).padStart(6, '0'));
        this.hiText.setColor('#ffd83a');
      }
    }

    refreshLives() {
      this.lifeIcons.forEach((i) => i.destroy());
      this.lifeIcons = [];
      const shown = Math.min(this.lives, 6);
      for (let i = 0; i < shown; i++) {
        this.lifeIcons.push(this.add.image(W - 24 - i * 40, 46, 'head').setOrigin(1, 0).setScale(3).setDepth(51));
      }
    }

    buildControls() {
      this.ctrl = this.add.graphics().setDepth(55);
      this.fireLabel = txt(this, BTN.fire.x, BTN.fire.y, 'FIRE', 28, '#16113a').setDepth(56);
      this.pressed = { left: false, right: false, fire: false };
    }

    drawControls() {
      const g = this.ctrl;
      g.clear();
      const circle = (b, color, down) => {
        g.fillStyle(0x000000, 0.35); g.fillCircle(b.x, b.y + 5, b.r + 6);
        g.fillStyle(color, down ? 1 : 0.62); g.fillCircle(b.x, b.y, b.r);
        g.lineStyle(5, 0xffffff, down ? 1 : 0.65); g.strokeCircle(b.x, b.y, b.r);
      };
      circle(BTN.left, 0x2d9bff, this.pressed.left);
      circle(BTN.right, 0x2d9bff, this.pressed.right);
      circle(BTN.fire, 0xffa31f, this.pressed.fire);
      g.fillStyle(0xffffff, 0.95);
      const l = BTN.left, r = BTN.right;
      g.fillTriangle(l.x - 26, l.y, l.x + 16, l.y - 28, l.x + 16, l.y + 28);
      g.fillTriangle(r.x + 26, r.y, r.x - 16, r.y - 28, r.x - 16, r.y + 28);
      // small round buttons
      circle(BTN.pause, 0x7480b8, false);
      g.fillStyle(0xffffff, 0.95);
      g.fillRect(BTN.pause.x - 11, BTN.pause.y - 12, 8, 24);
      g.fillRect(BTN.pause.x + 3, BTN.pause.y - 12, 8, 24);
      circle(BTN.mute, 0x7480b8, false);
      const m = BTN.mute;
      g.fillStyle(0xffffff, 0.95);
      g.fillRect(m.x - 14, m.y - 6, 8, 12);
      g.fillTriangle(m.x - 6, m.y - 6, m.x + 6, m.y - 15, m.x + 6, m.y + 15);
      g.fillTriangle(m.x - 6, m.y + 6, m.x - 6, m.y - 6, m.x + 6, m.y + 15);
      if (AUDIO.muted) {
        g.lineStyle(5, 0xff3355, 1);
        g.lineBetween(m.x - 18, m.y + 18, m.x + 18, m.y - 18);
      } else {
        g.lineStyle(3, 0xffffff, 0.95);
        g.beginPath(); g.arc(m.x + 6, m.y, 10, -0.9, 0.9); g.strokePath();
      }
    }

    setupInput() {
      this.input.on('pointerdown', (p) => {
        AUDIO.unlock();
        if (this.paused) { this.setPaused(false); p._role = 'none'; return; }
        if (this.state === 'over') { this.onOverTap(p); p._role = 'none'; return; }
        if (inCircle(p.x, p.y, BTN.pause)) { this.setPaused(true); p._role = 'none'; return; }
        if (inCircle(p.x, p.y, BTN.mute)) { AUDIO.toggleMute(); p._role = 'none'; return; }
        if (p.y >= FLOOR_Y - 10) { p._role = 'ctrl'; }
        else { p._role = 'drag'; p._sx = this.player.x; }
      });
      this.keys = this.input.keyboard.addKeys({
        left: 'LEFT', right: 'RIGHT', a: 'A', d: 'D', space: 'SPACE', p: 'P', esc: 'ESC', enter: 'ENTER'
      });
      this.keys.p.on('down', () => { if (this.state !== 'over') this.setPaused(!this.paused); });
      this.keys.esc.on('down', () => { if (this.state !== 'over') this.setPaused(!this.paused); });
      this.keys.space.on('down', () => { AUDIO.unlock(); if (this.state === 'over') this.restart(); });
      this.keys.enter.on('down', () => { if (this.state === 'over') this.restart(); });
    }

    /* ---------- waves ---------- */

    startWave() {
      this.clearProjectiles();
      this.buildBunkers();
      this.buildInvaders();
      this.waveText.setText('WAVE ' + this.level);
      this.state = 'intro';
      this.stateT = 1.9;
      this.invuln = 0;
      this.player.setVisible(true).setAlpha(1);
      this.showBanner('WAVE ' + this.level, QUIPS[(this.level - 1) % QUIPS.length]);
      AUDIO.play('wave');
    }

    showBanner(title, sub, color) {
      if (this.simming) return;
      const a = txt(this, W / 2, 600, title, 48, color || '#ffd83a').setDepth(60);
      a.setStroke('#16113a', 10);
      const b = txt(this, W / 2, 664, sub, 18, '#3fd9f2').setDepth(60);
      a.setScale(0.2);
      this.tweens.add({ targets: a, scale: 1, duration: 260, ease: 'Back.easeOut' });
      this.tweens.add({
        targets: [a, b], alpha: 0, delay: 1350, duration: 450,
        onComplete: () => { a.destroy(); b.destroy(); }
      });
    }

    buildInvaders() {
      this.inv.forEach((i) => i.s.destroy());
      this.inv = [];
      const y0 = 205 + Math.min(this.level - 1, 6) * 22;
      const x0 = (W - (COLS - 1) * CELL_X) / 2;
      for (let r = 0; r < ROWS; r++) {
        const type = r === 0 ? 'spool' : (r < 3 ? 'crawler' : 'boat');
        const pts = type === 'spool' ? 30 : (type === 'crawler' ? 20 : 10);
        for (let c = 0; c < COLS; c++) {
          const color = ART.boatColors[(c + r) % ART.boatColors.length];
          const key = (type === 'boat' ? 'boat_' + color : type) + '0';
          const s = this.add.image(x0 + c * CELL_X, y0 + r * CELL_Y, key).setScale(INV_SCALE).setDepth(20);
          this.inv.push({ s: s, type: type, color: color, row: r, col: c, pts: pts, alive: true });
        }
      }
      this.grid = { dir: 1, timer: 0, frame: 0, stepIdx: 0, total: this.inv.length };
      this.fireT = 1.4;
    }

    buildBunkers() {
      this.bricks.forEach((b) => b.s.destroy());
      this.bricks = [];
      BUNKER_X.forEach((cx, bi) => {
        const color = bi % 2 === 0 ? 'cyan' : 'gold';
        const left = cx - (ARCH[0].length * BRICK) / 2;
        ARCH.forEach((row, r) => {
          for (let c = 0; c < row.length; c++) {
            if (row[c] !== '1') continue;
            const v = (r * 3 + c * 5 + bi) % 3;
            const s = this.add.image(left + c * BRICK + BRICK / 2, BUNKER_TOP + r * BRICK + BRICK / 2, 'brick_' + color + v)
              .setScale(BRICK / 12).setDepth(10);
            this.bricks.push({ s: s, hp: 2, color: color, v: v });
          }
        });
      });
    }

    clearProjectiles() {
      this.bolts.forEach((b) => b.s.destroy());
      this.bombs.forEach((b) => b.s.destroy());
      this.bolts = [];
      this.bombs = [];
    }

    /* ---------- input ---------- */

    readInput(dt) {
      let left = false, right = false, fire = false;
      const ptrs = this.input.manager.pointers;
      for (let i = 0; i < ptrs.length; i++) {
        const p = ptrs[i];
        if (!p || !p.isDown) continue;
        if (p._role === 'ctrl') {
          if (inCircle(p.x, p.y, BTN.left)) left = true;
          else if (inCircle(p.x, p.y, BTN.right)) right = true;
          else if (inCircle(p.x, p.y, BTN.fire)) fire = true;
        } else if (p._role === 'drag') {
          this.player.x = clamp(p._sx + (p.x - p.downX), 56, W - 56);
          fire = true;
        }
      }
      const k = this.keys;
      if (k.left.isDown || k.a.isDown) left = true;
      if (k.right.isDown || k.d.isDown) right = true;
      if (k.space.isDown) fire = true;

      if (this.bot) {
        // debug autopilot: chase the lowest invader column, dodge nothing
        let target = W / 2, best = -1;
        this.inv.forEach((i) => { if (i.alive && i.s.y > best) { best = i.s.y; target = i.s.x; } });
        const dx = target - this.player.x;
        left = dx < -12; right = dx > 12; fire = true;
      }

      this.pressed.left = left; this.pressed.right = right; this.pressed.fire = fire;
      if (left && !right) this.player.x -= PLAYER_SPEED * dt;
      else if (right && !left) this.player.x += PLAYER_SPEED * dt;
      this.player.x = clamp(this.player.x, 56, W - 56);
      return fire;
    }

    setPaused(on) {
      if (on === this.paused) return;
      this.paused = on;
      if (on) {
        this.tweens.pauseAll();
        this.time.paused = true;
        const shade = this.add.rectangle(W / 2, H / 2, W, H, 0x05051a, 0.78).setDepth(70);
        const t1 = txt(this, W / 2, 560, 'PAUSED', 56, '#ffd83a').setDepth(71);
        const t2 = txt(this, W / 2, 650, 'TAP TO RESUME', 22, '#ffffff').setDepth(71);
        this.pauseObjs = [shade, t1, t2];
      } else {
        this.pauseObjs.forEach((o) => o.destroy());
        this.pauseObjs = [];
        this.tweens.resumeAll();
        this.time.paused = false;
      }
    }

    /* ---------- main loop ---------- */

    update(time, delta) {
      const dt = Math.min(delta / 1000, 0.05);
      scrollBackdrop(this.bg, dt);
      this.drawControls();
      if (this.paused) return;
      this.clock += dt;

      const wantsFire = this.state === 'over' ? false : this.readInput(dt);

      if (this.invuln > 0) {
        this.invuln -= dt;
        this.player.setAlpha(Math.floor(this.clock * 14) % 2 ? 0.35 : 1);
        if (this.invuln <= 0) this.player.setAlpha(1);
      }

      if (this.state === 'intro') {
        this.stateT -= dt;
        if (this.stateT <= 0) this.state = 'play';
      } else if (this.state === 'play') {
        if (wantsFire) this.tryFire();
        this.updateBolts(dt);
        this.updateBombs(dt);
        this.updateInvaders(dt);
        this.updateUfo(dt);
      } else if (this.state === 'dying') {
        this.updateBolts(dt);
        this.updateBombs(dt);
        this.stateT -= dt;
        if (this.stateT <= 0) {
          if (this.lives <= 0) this.gameOver();
          else this.respawn();
        }
      } else if (this.state === 'clear') {
        this.updateBolts(dt);
        this.stateT -= dt;
        if (this.stateT <= 0) { this.level++; this.startWave(); }
      }
    }

    /* ---------- player weapon ---------- */

    tryFire() {
      if (this.clock < this.nextShot || this.bolts.length >= 3) return;
      this.nextShot = this.clock + 0.27;
      const s = this.add.image(this.player.x, PLAYER_Y - 74, 'bolt').setScale(3).setDepth(22);
      this.bolts.push({ s: s });
      AUDIO.play('shoot');
    }

    updateBolts(dt) {
      for (let i = this.bolts.length - 1; i >= 0; i--) {
        const b = this.bolts[i];
        b.s.y -= 1050 * dt;
        let dead = b.s.y < 108;

        // vs enemy bombs
        if (!dead) {
          for (let j = this.bombs.length - 1; j >= 0; j--) {
            const m = this.bombs[j];
            if (overlap(b.s.x, b.s.y, 12, 30, m.s.x, m.s.y, 15, 30)) {
              this.burst(m.s.x, m.s.y, [0xff5fc8, 0xffffff], 6, 120, 6);
              m.s.destroy(); this.bombs.splice(j, 1);
              AUDIO.play('bombPop');
              dead = true; break;
            }
          }
        }
        // vs bunkers
        if (!dead && this.hitBrick(b.s.x, b.s.y - 6, 12, 22)) dead = true;
        // vs ufo
        if (!dead && this.ufo && overlap(b.s.x, b.s.y, 12, 30, this.ufo.s.x, this.ufo.s.y, 76, 30)) {
          this.killUfo(); dead = true;
        }
        // vs invaders
        if (!dead) {
          for (let k = 0; k < this.inv.length; k++) {
            const v = this.inv[k];
            if (!v.alive) continue;
            if (overlap(b.s.x, b.s.y, 12, 30, v.s.x, v.s.y, 52, 38)) {
              this.killInvader(v); dead = true; break;
            }
          }
        }
        if (dead) { b.s.destroy(); this.bolts.splice(i, 1); }
      }
    }

    /* ---------- invaders ---------- */

    updateInvaders(dt) {
      const alive = this.inv.filter((i) => i.alive);
      if (!alive.length) return;
      const ratio = alive.length / this.grid.total;
      const base = Math.max(0.22, 0.5 - 0.035 * (this.level - 1));
      const interval = 0.035 + base * ratio;

      this.grid.timer += dt;
      if (this.grid.timer >= interval) {
        this.grid.timer = 0;
        this.stepInvaders(alive);
      }

      // invaders drop filament bombs
      this.fireT -= dt;
      const maxBombs = 2 + Math.min(this.level, 3);
      if (this.fireT <= 0) {
        const fi = Math.max(0.45, 1.25 - 0.08 * this.level);
        this.fireT = rnd(fi * 0.6, fi * 1.3);
        if (this.bombs.length < maxBombs) this.invaderFire(alive);
      }
    }

    stepInvaders(alive) {
      let minX = 1e9, maxX = -1e9, maxY = -1e9;
      alive.forEach((i) => {
        minX = Math.min(minX, i.s.x); maxX = Math.max(maxX, i.s.x); maxY = Math.max(maxY, i.s.y);
      });
      const dx = STEP_DX * this.grid.dir;
      if (maxX + dx > W - 42 || minX + dx < 42) {
        alive.forEach((i) => { i.s.y += DROP_DY; });
        this.grid.dir *= -1;
        maxY += DROP_DY;
      } else {
        alive.forEach((i) => { i.s.x += dx; });
      }
      this.grid.frame ^= 1;
      const f = this.grid.frame;
      alive.forEach((i) => i.s.setTexture((i.type === 'boat' ? 'boat_' + i.color : i.type) + f));
      AUDIO.play('step', this.grid.stepIdx++);

      // invaders chew through bunkers as they march over them
      if (maxY > BUNKER_TOP - 40) {
        alive.forEach((i) => {
          for (let b = this.bricks.length - 1; b >= 0; b--) {
            const br = this.bricks[b];
            if (overlap(i.s.x, i.s.y, 56, 40, br.s.x, br.s.y, BRICK, BRICK)) {
              this.burst(br.s.x, br.s.y, this.brickColors(br), 3, 80, 5);
              br.s.destroy(); this.bricks.splice(b, 1);
            }
          }
        });
      }

      if (maxY + 24 >= INVADE_Y) this.invasion();
    }

    invaderFire(alive) {
      const bottoms = {};
      alive.forEach((i) => { if (!bottoms[i.col] || i.s.y > bottoms[i.col].s.y) bottoms[i.col] = i; });
      const list = Object.keys(bottoms).map((k) => bottoms[k]);
      if (!list.length) return;
      let shooter;
      if (Math.random() < 0.4) {
        const px = this.player.x;
        shooter = list.reduce((a, b) => (Math.abs(a.s.x - px) < Math.abs(b.s.x - px) ? a : b));
      } else {
        shooter = list[(Math.random() * list.length) | 0];
      }
      const s = this.add.image(shooter.s.x, shooter.s.y + 26, 'bomb0').setScale(3).setDepth(22);
      this.bombs.push({ s: s, anim: 0, frame: 0 });
    }

    updateBombs(dt) {
      const speed = Math.min(540, 330 + 22 * this.level);
      const px = this.player.x, py = PLAYER_Y - 28;
      for (let i = this.bombs.length - 1; i >= 0; i--) {
        const m = this.bombs[i];
        m.s.y += speed * dt;
        m.anim += dt;
        if (m.anim > 0.12) { m.anim = 0; m.frame ^= 1; m.s.setTexture('bomb' + m.frame); }
        let dead = m.s.y > FLOOR_Y + 6;
        if (!dead && this.hitBrick(m.s.x, m.s.y + 6, 15, 24)) dead = true;
        if (!dead && this.state === 'play' && this.invuln <= 0 &&
            overlap(m.s.x, m.s.y, 15, 30, px, py, 66, 46)) {
          dead = true;
          this.hitPlayer();
        }
        if (dead) {
          if (m.s.y > FLOOR_Y) this.burst(m.s.x, FLOOR_Y, [0xff5fc8], 4, 90, 5);
          m.s.destroy(); this.bombs.splice(i, 1);
        }
      }
    }

    killInvader(v) {
      v.alive = false;
      const cols = v.type === 'spool' ? [0x3fd9f2, 0xa6f4ff, 0xb7c3ea]
        : v.type === 'crawler' ? [0xff9a1f, 0xffd83a, 0xff3355]
          : [0xffd83a, 0xffffff, 0xff5fc8];
      this.burst(v.s.x, v.s.y, cols, 12, 220, 8);
      v.s.destroy();
      this.addScore(v.pts);
      AUDIO.play('kill', v.row);
      this.popText(v.s.x, v.s.y, '+' + v.pts, '#ffffff', 16);
      if (!this.inv.some((i) => i.alive)) this.waveCleared();
    }

    waveCleared() {
      this.state = 'clear';
      this.stateT = 1.4;
      this.bombs.forEach((b) => { this.burst(b.s.x, b.s.y, [0xff5fc8], 4, 100, 5); b.s.destroy(); });
      this.bombs = [];
      this.showBanner('WAVE CLEAR!', 'PRINT COMPLETE', '#8fe03a');
      AUDIO.play('extra');
    }

    /* ---------- bunkers ---------- */

    brickColors(br) {
      return br.color === 'cyan' ? [0x3fd9f2, 0xa6f4ff, 0x1e86d6] : [0xf2b72a, 0xffd83a, 0xc98a12];
    }

    // returns true if a projectile centred at (x, y) with size (w, h) struck a brick
    hitBrick(x, y, w, h) {
      for (let i = 0; i < this.bricks.length; i++) {
        const br = this.bricks[i];
        if (!overlap(x, y, w, h, br.s.x, br.s.y, BRICK, BRICK)) continue;
        br.hp--;
        if (br.hp <= 0) {
          this.burst(br.s.x, br.s.y, this.brickColors(br), 5, 130, 6);
          br.s.destroy(); this.bricks.splice(i, 1);
        } else {
          br.s.setTexture('brick_' + br.color + br.v + 'x');
          this.burst(br.s.x, br.s.y, this.brickColors(br), 2, 70, 4);
        }
        AUDIO.play('brick');
        return true;
      }
      return false;
    }

    /* ---------- bonus saucer ---------- */

    updateUfo(dt) {
      if (!this.ufo) {
        this.ufoTimer -= dt;
        const alive = this.inv.filter((i) => i.alive).length;
        if (this.ufoTimer <= 0 && alive >= 6) {
          const dir = Math.random() < 0.5 ? 1 : -1;
          const s = this.add.image(dir > 0 ? -50 : W + 50, 136, 'ufo0').setScale(4).setDepth(24);
          this.ufo = { s: s, dir: dir, anim: 0, frame: 0 };
          this.ufoBlip = 0;
        }
        return;
      }
      const u = this.ufo;
      u.s.x += u.dir * 190 * dt;
      u.anim += dt;
      if (u.anim > 0.15) { u.anim = 0; u.frame ^= 1; u.s.setTexture('ufo' + u.frame); }
      this.ufoBlip -= dt;
      if (this.ufoBlip <= 0) { this.ufoBlip = 0.18; AUDIO.play('ufo'); }
      if ((u.dir > 0 && u.s.x > W + 60) || (u.dir < 0 && u.s.x < -60)) {
        u.s.destroy(); this.ufo = null; this.ufoTimer = rnd(14, 24);
      }
    }

    killUfo() {
      const u = this.ufo;
      const pts = [50, 100, 150, 300][(Math.random() * 4) | 0];
      this.burst(u.s.x, u.s.y, [0xff5fc8, 0xffd83a, 0xa6f4ff, 0xffffff], 18, 280, 8);
      this.popText(u.s.x, u.s.y, '+' + pts, '#ffd83a', 26);
      u.s.destroy(); this.ufo = null; this.ufoTimer = rnd(14, 24);
      this.addScore(pts);
      AUDIO.play('ufoHit');
    }

    /* ---------- player damage ---------- */

    hitPlayer() {
      if (this.state !== 'play' || DEBUG_GOD) return;
      this.lives--;
      this.refreshLives();
      this.burst(this.player.x, PLAYER_Y - 30, [0xffffff, 0xb7c3ea, 0x2d9bff, 0xffd83a, 0xff9a1f], 26, 320, 9);
      this.cameras.main.shake(380, 0.014);
      this.cameras.main.flash(160, 255, 60, 80);
      vibrate(220);
      AUDIO.play('playerHit');
      this.player.setVisible(false);
      this.state = 'dying';
      this.stateT = 1.5;
    }

    respawn() {
      this.bombs.forEach((b) => b.s.destroy());
      this.bombs = [];
      this.player.setVisible(true).setAlpha(1);
      this.player.x = W / 2;
      this.invuln = 2;
      this.state = 'play';
    }

    invasion() {
      if (this.state !== 'play') return;
      this.lives = 0;
      this.refreshLives();
      this.showBanner('INVADED!', 'THEY REACHED THE PRINT BED', '#ff3355');
      this.burst(this.player.x, PLAYER_Y - 30, [0xffffff, 0xb7c3ea, 0x2d9bff, 0xffd83a, 0xff9a1f], 26, 320, 9);
      this.cameras.main.shake(500, 0.02);
      vibrate(300);
      AUDIO.play('playerHit');
      this.player.setVisible(false);
      this.state = 'dying';
      this.stateT = 1.8;
    }

    /* ---------- score / fx ---------- */

    addScore(n) {
      this.score += n;
      this.refreshScore();
      if (this.score >= this.nextExtra) {
        this.nextExtra += 2500;
        if (this.lives < 6) { this.lives++; this.refreshLives(); }
        this.showBanner('EXTRA LIFE!', 'JOELBOT +1', '#3fd9f2');
        AUDIO.play('extra');
      }
    }

    popText(x, y, str, color, size) {
      if (this.simming) return;
      const t = txt(this, x, y, str, size, color).setDepth(45);
      t.setStroke('#16113a', 5);
      this.tweens.add({ targets: t, y: y - 50, alpha: 0, duration: 700, onComplete: () => t.destroy() });
    }

    burst(x, y, colors, n, speed, size) {
      if (this.simming) return;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const d = rnd(0.3, 1) * speed;
        const sz = Math.round(rnd(size * 0.6, size));
        const r = this.add.rectangle(x, y, sz, sz, colors[(Math.random() * colors.length) | 0]).setDepth(40);
        this.tweens.add({
          targets: r,
          x: x + Math.cos(a) * d, y: y + Math.sin(a) * d + 30,
          alpha: 0, angle: rnd(-180, 180), scale: 0.3,
          duration: rnd(380, 650), ease: 'Cubic.easeOut',
          onComplete: () => r.destroy()
        });
      }
    }

    /* ---------- game over ---------- */

    gameOver() {
      this.state = 'over';
      this.overAt = this.clock + 0.9;
      this.pressed.left = this.pressed.right = this.pressed.fire = false;
      const newHi = this.score > 0 && this.score >= this.hi && this.score > Store.getHi();
      if (newHi) Store.setHi(this.score);
      AUDIO.play('gameover');

      const shade = this.add.rectangle(W / 2, H / 2, W, H, 0x05051a, 0.8).setDepth(70);
      const t1 = txt(this, W / 2, 360, 'GAME OVER', 62, '#ff3355').setDepth(71).setStroke('#16113a', 10);
      const t2 = txt(this, W / 2, 470, 'SCORE', 20, '#3fd9f2').setDepth(71);
      const t3 = txt(this, W / 2, 520, String(this.score).padStart(6, '0'), 46, '#ffffff').setDepth(71);
      const t4 = txt(this, W / 2, 590, 'WAVE REACHED: ' + this.level, 18, '#ffd83a').setDepth(71);
      this.overObjs = [shade, t1, t2, t3, t4];
      if (newHi) {
        const nh = txt(this, W / 2, 660, 'NEW HIGH SCORE!', 28, '#ffd83a').setDepth(71);
        this.tweens.add({ targets: nh, scale: 1.12, duration: 420, yoyo: true, repeat: -1 });
        this.overObjs.push(nh);
      } else {
        this.overObjs.push(txt(this, W / 2, 660, 'HI-SCORE ' + String(Store.getHi()).padStart(6, '0'), 18, '#ff5fc8').setDepth(71));
      }
      const hero = this.add.image(W / 2, 905, 'joelbot').setOrigin(0.5, 1).setScale(8).setDepth(71);
      const quip = txt(this, W / 2, 745, '"NOT MY BEST PRINT..."', 18, '#b7c3ea').setDepth(71);
      this.overObjs.push(hero, quip);

      this.retry = txt(this, W / 2, 980, 'TAP TO RETRY', 34, '#ffd83a').setDepth(71);
      this.tweens.add({ targets: this.retry, alpha: 0.2, duration: 520, yoyo: true, repeat: -1 });
      this.menuBtn = txt(this, W / 2, 1080, 'MAIN MENU', 22, '#ffffff').setDepth(71);
      this.overObjs.push(this.retry, this.menuBtn);
    }

    onOverTap(p) {
      if (this.clock < this.overAt) return;
      if (Math.abs(p.y - this.menuBtn.y) < 40 && Math.abs(p.x - W / 2) < 170) {
        this.scene.start('Title');
      } else {
        this.restart();
      }
    }

    restart() {
      if (this.clock < this.overAt) return;
      AUDIO.play('start');
      this.scene.restart();
    }
  }

  /* ------------------------------------------------------------------ boot */
  function start() {
    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: 'game',
      width: W,
      height: H,
      backgroundColor: '#05051a',
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      input: { activePointers: 3 },
      render: { antialias: true, pixelArt: false, roundPixels: true },
      scene: [BootScene, TitleScene, GameScene]
    });
    window.__game = game;
    const ld = document.getElementById('loading');
    if (ld) ld.style.display = 'none';
  }

  // wait for the pixel font so the first frame of text is correct (but never hang on it)
  const fontReady = (document.fonts && document.fonts.load)
    ? Promise.race([document.fonts.load('16px "Press Start 2P"'), new Promise((r) => setTimeout(r, 1800))])
    : Promise.resolve();
  fontReady.then(start, start);
})();
