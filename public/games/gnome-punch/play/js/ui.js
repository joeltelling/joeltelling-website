/* Menus, shop, stats ledger + charts, result screens. Glue between DOM and Game. */
(function () {
  'use strict';
  const { Cfg, Save, Sfx, Game } = window;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const fmt = n => Math.round(n).toLocaleString();
  const fmtTime = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? h + 'h ' + m + 'm' : m + ':' + (x < 10 ? '0' : '') + x; };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const screens = {};
  $$('.screen').forEach(s => screens[s.id] = s);
  let current = null, backTo = 'title', lastResult = null, sel = 1, chartTab = 'daily';

  function show(name) {
    for (const k in screens) screens[k].classList.toggle('on', k === name);
    current = name;
  }
  function hideAll() { show(null); }

  /* ---------- settings toggles ---------- */
  const PREFS = [['sfx', '🔊 SFX'], ['music', '🎵 MUSIC'], ['haptics', '📳 HAPTICS']];
  function buildToggles() {
    const s = Save.get().settings;
    $$('.toggles').forEach(row => {
      row.innerHTML = '';
      PREFS.forEach(([k, label]) => {
        if (k === 'haptics' && !navigator.vibrate) return;
        const b = document.createElement('button');
        b.className = 'tog' + (s[k] ? '' : ' off'); b.textContent = label;
        b.addEventListener('click', () => { s[k] = !s[k]; Save.touch(); Save.save(); Sfx.setPrefs(s); buildToggles(); });
        row.appendChild(b);
      });
    });
  }

  /* ---------- title ---------- */
  function showTitle() {
    sel = Save.get().stage;
    Game.setMenuStage(sel);
    renderTitle();
    show('title');
  }
  function renderTitle() {
    const d = Save.get(), info = Cfg.stageInfo(sel);
    const lab = $('#stLabel');
    lab.className = 'step-label' + (info.isBoss ? ' boss' : '');
    lab.innerHTML = (info.isBoss ? '☠ BOSS · STAGE ' : 'STAGE ') + sel + '<small>' + esc(info.planet.name) + ' · Sector ' + info.sector + '</small>';
    $('#stPrev').disabled = sel <= 1; $('#stNext').disabled = sel >= d.stage;
    $('#btnPlay').textContent = d.stage === 1 && d.stats.faces === 0 ? '▶ PLAY' : sel === d.stage ? '▶ CONTINUE' : '▶ REPLAY';
    $('#lifeLine').innerHTML = 'Faces punched: <b>' + fmt(d.stats.faces) + '</b> · Crumbs: <b>🍪 ' + fmt(d.crumbs) + '</b>';
    buildToggles();
  }
  $('#stPrev').addEventListener('click', () => { sel = Math.max(1, sel - 1); Game.setMenuStage(sel); renderTitle(); });
  $('#stNext').addEventListener('click', () => { sel = Math.min(Save.get().stage, sel + 1); Game.setMenuStage(sel); renderTitle(); });
  $('#btnPlay').addEventListener('click', () => { hideAll(); Game.startStage(sel); });
  $('#btnShop').addEventListener('click', () => { backTo = 'title'; showShop(); });
  $('#btnStats').addEventListener('click', () => { backTo = 'title'; showStats(); });
  $('#btnHelp').addEventListener('click', () => { backTo = 'title'; showHelp(); });
  $$('[data-back]').forEach(b => b.addEventListener('click', () => { backTo === 'result' && lastResult ? show('result') : showTitle(); }));

  /* ---------- shop ---------- */
  function showShop() { renderShop(); show('shop'); }
  function renderShop() {
    const d = Save.get();
    $('#shopCrumbs').textContent = '🍪 ' + fmt(d.crumbs) + ' crumbs';
    const list = $('#shopList'); list.innerHTML = '';
    Cfg.UPGRADES.forEach(u => {
      const lvl = d.upgrades[u.id], maxed = lvl >= u.max, cost = Cfg.upgradeCost(u, lvl);
      const card = document.createElement('div'); card.className = 'card';
      let pips = ''; for (let i = 0; i < u.max; i++) pips += '<i class="' + (i < lvl ? 'on' : '') + '"></i>';
      card.innerHTML =
        '<div class="ic">' + u.icon + '</div><div class="mid"><div class="nm">' + u.name + '</div><div class="ds">' + u.desc + '</div>' +
        '<div class="ef">Now: ' + u.fmt(lvl) + (maxed ? '' : ' → ' + u.fmt(lvl + 1)) + '</div><div class="pips">' + pips + '</div></div>';
      const btn = document.createElement('button');
      btn.className = 'btn ' + (maxed ? 'purple' : 'gold');
      btn.innerHTML = maxed ? 'MAX' : '🍪 ' + fmt(cost);
      btn.disabled = maxed || d.crumbs < cost;
      btn.addEventListener('click', () => { Save.buy(u.id, cost); Sfx.buy(); renderShop(); });
      card.appendChild(btn); list.appendChild(card);
    });
    const tip = document.createElement('p');
    tip.className = 'life'; tip.innerHTML = 'Power-ups like <b>Both Hands</b>, <b>Hands &amp; Feet</b> and the <b>Rudolph Nose</b> drop from punched gnomes during stages. Punch the glowing orb to grab it!';
    list.appendChild(tip);
  }

  /* ---------- help ---------- */
  function showHelp() {
    let pw = '';
    for (const k in Cfg.POWERS) { const p = Cfg.POWERS[k]; pw += '<div class="pw"><div class="i">' + p.icon + '</div><div><b style="color:' + p.color + '">' + p.name + '</b><span>' + p.desc + '</span></div></div>'; }
    $('#helpBody').innerHTML = '<div class="help">' +
      '<p>🎄 <b>Gnomes are stealing the Christmas cookies!</b> Tap a gnome’s face to punch it. Don’t let them reach the plate.</p>' +
      '<p>🎯 Fists reach only so far: the dashed arc shows your range. Upgrade <b>Long Arms</b> to reach farther up the screen.</p>' +
      '<p>🔥 Chain punches to build a <b>combo</b> and earn bonus crumbs. A miss breaks it.</p>' +
      '<p>🍪 If a gnome grabs a cookie, punch it before it runs off to win the cookie back. Lose every cookie and the stage is lost.</p>' +
      '<p>💥 Punched gnomes fly like bowling balls. Knock them into friends for a STRIKE!</p>' +
      '<p>☠ Every sixth stage is a <b>boss fight</b> against <b>Aaron Donald</b>, kingpin of the Gnome Syndicate. His helmet is the target. When he charges, land enough hits to stop him. He never quite goes down, and he always comes back stronger: each boss raises the difficulty.</p>' +
      '<h3>POWER-UPS</h3>' + pw + '</div>';
    show('help');
  }

  /* ---------- pause ---------- */
  Game.hooks.onPause = () => { buildToggles(); show('pause'); };
  $('#btnPause').addEventListener('click', () => Game.pause());
  $('#btnResume').addEventListener('click', () => { hideAll(); Game.resume(); });
  $('#btnRestart').addEventListener('click', () => { hideAll(); Game.startStage(Game.state.stage); });
  $('#btnQuit').addEventListener('click', () => { Save.save(); Game.quit(); showTitle(); });
  Game.hooks.onMode = m => { $('#btnPause').hidden = !(m === 'playing' || m === 'intro'); };

  /* ---------- result ---------- */
  Game.hooks.onResult = res => {
    lastResult = res;
    const d = Save.get(), box = $('#resultBody');
    const info = res.info, fpm = res.secs > 0 ? res.faces / res.secs * 60 : 0;
    let title, cls, sub;
    if (res.win && info.isBoss) {
      title = 'AARON ESCAPES!'; cls = 'boss';
      sub = 'He staggers off with <em>just a sliver of energy</em> left. He always comes back.<br><b>Sector ' + res.nextSector + ' begins:</b> faster gnomes, tougher bosses.';
    } else if (res.win) { title = 'STAGE CLEAR!'; cls = 'win'; sub = esc(info.planet.name) + ' is safe. For now.'; }
    else { title = 'COOKIES GONE!'; cls = 'lose'; sub = 'The syndicate got every last cookie. Upgrade and try again.'; }
    box.innerHTML =
      '<div class="res-title ' + cls + '">' + title + '</div><div class="res-sub">' + sub + '</div>' +
      '<div class="res-grid">' +
      '<div class="tile hero wide"><b>' + fmt(res.faces) + '</b><span>faces punched</span></div>' +
      '<div class="tile"><b>' + res.bestCombo + '</b><span>best combo</span></div>' +
      '<div class="tile"><b>' + fpm.toFixed(0) + '</b><span>faces / min</span></div>' +
      '<div class="tile"><b>' + res.cookies + '/' + res.maxCookies + '</b><span>cookies left</span></div>' +
      '<div class="tile"><b>🍪 ' + fmt(res.crumbs) + '</b><span>crumbs' + (res.bonus ? ' (+' + res.bonus + ' bonus)' : '') + '</span></div>' +
      '</div><div class="res-btns" id="resBtns"></div>';
    const btns = $('#resBtns');
    const add = (txt, cls2, fn, big) => { const b = document.createElement('button'); b.className = 'btn ' + cls2 + (big ? ' big' : ''); b.textContent = txt; b.addEventListener('click', fn); btns.appendChild(b); };
    if (res.win) add('NEXT STAGE ▶', 'green', () => { hideAll(); Game.startStage(res.stage + 1); }, true);
    else add('↻ TRY AGAIN', 'green', () => { hideAll(); Game.startStage(res.stage); }, true);
    const row = document.createElement('div'); row.className = 'row'; btns.appendChild(row);
    const addRow = (txt, cls2, fn) => { const b = document.createElement('button'); b.className = 'btn ' + cls2; b.textContent = txt; b.addEventListener('click', fn); row.appendChild(b); };
    addRow('🛒 SHOP', 'gold', () => { backTo = 'result'; showShop(); });
    addRow('📊 STATS', 'blue', () => { backTo = 'result'; showStats(); });
    addRow('⌂ MENU', 'purple', () => { Game.quit(); showTitle(); });
    // brief delay so a frantic last tap can't hit a button
    show('result');
    box.style.pointerEvents = 'none'; setTimeout(() => { box.style.pointerEvents = ''; }, 450);
  };

  /* ---------- stats ledger ---------- */
  function showStats() { renderStats(); show('stats'); }
  function renderStats() {
    const d = Save.get(), s = d.stats;
    const today = Save.today().f, week = Save.facesSince(7);
    const acc = s.punches ? s.hits / s.punches * 100 : 0;
    const fpm = s.playSecs > 30 ? s.faces / (s.playSecs / 60) : 0;
    const typeName = k => k === 'boss' ? 'Aaron Donald (helmet)' : (Cfg.GNOMES[k] ? Cfg.GNOMES[k].name : k);
    const limbName = { hand: '🥊 Fists', foot: '🥾 Boots', nose: '👃 Rudolph Nose', flying: '🎳 Gnome bowling' };

    const bars = (obj, nameFn) => {
      const e = Object.entries(obj).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
      if (!e.length) return '<p class="life">Nothing yet. Go punch something.</p>';
      const mx = e[0][1];
      return e.map(([k, v]) => '<div class="bar-row"><span class="lb">' + esc(nameFn(k)) + '</span><span class="tr"><i style="width:' + Math.max(3, v / mx * 100) + '%"></i></span><span class="n">' + fmt(v) + '</span></div>').join('');
    };
    const log = s.log.slice(-8).reverse().map(e =>
      '<tr><td>' + (e.boss ? '☠ ' : '') + 'Stage ' + e.stage + '</td><td>' + e.faces + '</td><td>' + fmtTime(e.secs) + '</td><td>' + (e.secs > 0 ? Math.round(e.faces / e.secs * 60) : 0) + '</td><td class="' + (e.win ? 'ok' : 'bad') + '">' + (e.win ? '✔' : '✘') + '</td></tr>').join('');

    $('#statsBody').innerHTML =
      '<div class="tiles">' +
      '<div class="tile hero"><b>' + fmt(s.faces) + '</b><span>faces punched · all time</span></div>' +
      '<div class="tile"><b>' + fmt(today) + '</b><span>today</span></div>' +
      '<div class="tile"><b>' + fmt(week) + '</b><span>last 7 days</span></div>' +
      '<div class="tile"><b>' + (fpm ? fpm.toFixed(0) : '–') + '</b><span>faces / min</span></div>' +
      '<div class="tile"><b>' + acc.toFixed(0) + '%</b><span>accuracy</span></div>' +
      '<div class="tile"><b>' + s.bestCombo + '</b><span>best combo</span></div>' +
      '<div class="tile"><b>' + fmtTime(s.playSecs) + '</b><span>play time</span></div>' +
      '<div class="tile"><b>' + s.bossesBeaten + '</b><span>bosses faced</span></div>' +
      '<div class="tile"><b>' + fmt(s.saved) + '/' + fmt(s.stolen) + '</b><span>cookies saved / lost</span></div>' +
      '</div>' +
      '<div class="tabs" id="chartTabs"><button data-t="daily">DAILY</button><button data-t="total">RUNNING TOTAL</button><button data-t="hour">TIME OF DAY</button></div>' +
      '<canvas id="chart" width="960" height="440"></canvas>' +
      '<h3>BY GNOME</h3>' + bars(s.byType, typeName) +
      '<h3>BY LIMB</h3>' + bars(s.byLimb, k => limbName[k] || k) +
      '<h3>BY PLACE</h3>' + bars(s.byPlanet, k => k) +
      '<h3>RECENT STAGES</h3><table class="log"><tr><th>Stage</th><th>Faces</th><th>Time</th><th>/min</th><th></th></tr>' + (log || '<tr><td colspan="5">No stages played yet.</td></tr>') + '</table>' +
      '<div style="text-align:center"><button class="link" id="btnReset">Reset all progress…</button></div>';

    $$('#chartTabs button').forEach(b => {
      b.classList.toggle('on', b.dataset.t === chartTab);
      b.addEventListener('click', () => { chartTab = b.dataset.t; $$('#chartTabs button').forEach(x => x.classList.toggle('on', x === b)); drawChart(); });
    });
    $('#btnReset').addEventListener('click', () => {
      if (window.confirm('Erase ALL progress, upgrades and stats? This cannot be undone.')) { Save.reset(); Sfx.setPrefs(Save.get().settings); showTitle(); }
    });
    drawChart();
  }

  function drawChart() {
    const cv = $('#chart'); if (!cv) return;
    const c = cv.getContext('2d'), CW = cv.width, CH = cv.height;
    c.clearRect(0, 0, CW, CH);
    const pad = { l: 64, r: 22, t: 40, b: 56 }, iw = CW - pad.l - pad.r, ih = CH - pad.t - pad.b;
    c.font = '700 22px system-ui, sans-serif'; c.textBaseline = 'middle';
    let labels, values, kind, title;
    if (chartTab === 'hour') {
      values = Save.get().stats.hourly.slice(); labels = values.map((_, i) => i % 6 === 0 || i === 23 ? (i === 0 ? '12a' : i === 12 ? '12p' : i < 12 ? i + 'a' : (i - 12) + 'p') : '');
      kind = 'bars'; title = 'Faces punched by hour of day';
    } else if (chartTab === 'total') {
      const ser = Save.cumulativeSeries(30); values = ser.map(x => x.total);
      labels = ser.map((x, i) => i % 6 === 0 || i === 29 ? (x.date.getMonth() + 1) + '/' + x.date.getDate() : '');
      kind = 'line'; title = 'Running total, last 30 days';
    } else {
      const days = Save.daysBack(14); values = days.map(x => x.f);
      labels = days.map((x, i) => i % 2 === (13 % 2) ? (x.date.getMonth() + 1) + '/' + x.date.getDate() : '');
      kind = 'bars'; title = 'Faces punched per day, last 14 days';
    }
    const mx = Math.max(4, ...values), nice = (() => { const p = Math.pow(10, Math.floor(Math.log10(mx))); const f = mx / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; })();
    c.fillStyle = '#cfe0ff'; c.textAlign = 'left'; c.fillText(title, pad.l, 18);
    c.strokeStyle = 'rgba(255,255,255,0.12)'; c.lineWidth = 2; c.textAlign = 'right'; c.fillStyle = '#9fb0d9';
    for (let i = 0; i <= 4; i++) {
      const y = pad.t + ih - ih * i / 4;
      c.beginPath(); c.moveTo(pad.l, y); c.lineTo(CW - pad.r, y); c.stroke();
      c.fillText(fmt(nice * i / 4), pad.l - 10, y);
    }
    const n = values.length, step = iw / n;
    c.textAlign = 'center';
    labels.forEach((l, i) => { if (l) c.fillText(l, pad.l + step * (i + 0.5), CH - pad.b + 28); });
    const lastIdx = n - 1, nowHour = new Date().getHours();
    if (kind === 'bars') {
      values.forEach((v, i) => {
        const h = ih * v / nice, x = pad.l + step * i + step * 0.14, w = step * 0.72, y = pad.t + ih - h;
        const hi = chartTab === 'hour' ? i === nowHour : i === lastIdx;
        c.fillStyle = hi ? '#ffd23f' : '#ff5a5f';
        if (v > 0) { c.beginPath(); c.roundRect ? c.roundRect(x, y, w, Math.max(h, 4), [8, 8, 0, 0]) : c.rect(x, y, w, Math.max(h, 4)); c.fill(); }
        else { c.fillStyle = 'rgba(255,255,255,0.15)'; c.fillRect(x, pad.t + ih - 3, w, 3); }
        if (v > 0 && n <= 14) { c.fillStyle = '#fff'; c.font = '700 20px system-ui, sans-serif'; c.fillText(fmt(v), x + w / 2, y - 14); c.font = '700 22px system-ui, sans-serif'; }
      });
    } else {
      const pts = values.map((v, i) => [pad.l + step * (i + 0.5), pad.t + ih - ih * v / nice]);
      const g = c.createLinearGradient(0, pad.t, 0, pad.t + ih); g.addColorStop(0, 'rgba(255,90,95,0.55)'); g.addColorStop(1, 'rgba(255,90,95,0)');
      c.beginPath(); c.moveTo(pts[0][0], pad.t + ih); pts.forEach(p => c.lineTo(p[0], p[1])); c.lineTo(pts[n - 1][0], pad.t + ih); c.closePath(); c.fillStyle = g; c.fill();
      c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.strokeStyle = '#ff5a5f'; c.lineWidth = 5; c.lineJoin = 'round'; c.stroke();
      const e = pts[n - 1]; c.fillStyle = '#ffd23f'; c.beginPath(); c.arc(e[0], e[1], 9, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#fff'; c.textAlign = 'right'; c.fillText(fmt(values[n - 1]), e[0] - 16, Math.max(pad.t + 14, e[1] - 22));
    }
    if (values.every(v => v === 0)) { c.fillStyle = '#9fb0d9'; c.textAlign = 'center'; c.font = '700 26px system-ui, sans-serif'; c.fillText('No punches recorded yet', CW / 2, pad.t + ih / 2); }
  }

  /* ---------- global click sound + boot ---------- */
  document.addEventListener('click', e => { if (e.target.closest('button')) { Sfx.unlock(); Sfx.click(); } }, true);

  function boot() {
    Save.load();
    const q = new URLSearchParams(location.search);
    if (q.has('demo')) { Save.setMemoryOnly(); seedDemo(); }
    Sfx.setPrefs(Save.get().settings);
    Game.init();
    Game.configureDebug(q);
    window.addEventListener('error', e => { if (q.has('debug')) { const d = document.createElement('pre'); d.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#900;color:#fff;font:12px monospace;padding:6px;max-width:100%;white-space:pre-wrap'; d.textContent = e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno; document.body.appendChild(d); } });
    if (q.has('stage')) {
      const n = Math.max(1, parseInt(q.get('stage'), 10) || 1);
      if (Save.get().stage < n) Save.get().stage = n;
      if (q.has('god')) Game.hooks.__god = true;
      hideAll(); Game.startStage(n);
      if (q.has('god')) Game.grantAll();
      if (q.has('warp')) Game.fastForward(parseFloat(q.get('warp')) || 5);
    } else if (q.get('screen')) {
      ({ shop: showShop, stats: showStats, help: showHelp, title: showTitle })[q.get('screen')]();
    } else showTitle();
  }

  function seedDemo() {
    const d = Save.get(), s = d.stats; let tot = 0;
    for (let i = 29; i >= 0; i--) {
      const dt = new Date(); dt.setDate(dt.getDate() - i);
      const f = i === 0 ? 63 : Math.round(Math.max(0, 40 + 70 * Math.sin(i * 0.7) + Math.random() * 60));
      s.daily[Save.dayKey(dt)] = { f, p: Math.round(f * 1.4), s: f * 2.2 }; tot += f;
    }
    s.faces = tot + 400; s.punches = Math.round(s.faces * 1.35); s.hits = s.faces; s.playSecs = 5400; s.bestCombo = 37; s.bossesBeaten = 2; s.saved = 41; s.stolen = 17;
    s.byType = { gnome: 700, sprinter: 240, tank: 120, ninja: 66, jet: 40, golden: 9, boss: 190 };
    s.byLimb = { hand: 900, foot: 260, nose: 120, flying: 85 };
    s.byPlanet = { 'Frosty Fudge Moon': 410, 'Mount Mince Pie': 360, 'Syndicate Gridiron': 190 };
    s.hourly = s.hourly.map((_, h) => Math.round(Math.max(0, 80 * Math.exp(-Math.pow((h - 20) / 3.2, 2)) + 25 * Math.exp(-Math.pow((h - 12) / 2.5, 2)))));
    s.log = [{ stage: 4, faces: 21, secs: 52, win: true }, { stage: 5, faces: 24, secs: 63, win: true }, { stage: 6, faces: 61, secs: 88, win: true, boss: true }, { stage: 7, faces: 18, secs: 40, win: false }];
    d.stage = 8; d.crumbs = 420;
  }

  boot();
})();

/* debug readout for headless testing (?debug) */
(function () {
  const q = new URLSearchParams(location.search);
  if (!q.has('debug')) return;
  const S = window.Game.state;
  const el = document.createElement('div'); el.id = 'dbg';
  el.style.cssText = 'position:fixed;left:0;bottom:0;z-index:98;font:11px monospace;background:#000a;color:#0f0;padding:2px 4px';
  const upd = () => { el.textContent = 'DBG mode=' + S.mode + ' stage=' + S.stage + ' kos=' + S.kos + '/' + S.goal + ' faces=' + S.faces + ' cookies=' + S.cookies + ' boss=' + (S.boss ? S.boss.state + ':' + S.boss.hp.toFixed(1) + '/' + S.boss.maxHp : '-') + ' crumbs=' + Math.round(window.Save.get().crumbs); };
  setInterval(upd, 100); setTimeout(upd, 50);
  window.addEventListener('error', e => { const d = document.createElement('div'); d.className = 'JSERR'; d.textContent = 'JSERR ' + e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno; document.body.appendChild(d); });
  window.addEventListener('unhandledrejection', e => { const d = document.createElement('div'); d.className = 'JSERR'; d.textContent = 'JSERR ' + e.reason; document.body.appendChild(d); });
})();
(function () {
  const q = new URLSearchParams(location.search);
  if (!q.has('debug')) return;
  const S = window.Game.state;
  const line = () => 'GPG mode=' + S.mode + ' stage=' + S.stage + ' kos=' + S.kos + '/' + S.goal + ' faces=' + S.faces + ' cookies=' + S.cookies + ' boss=' + (S.boss ? S.boss.state + ':' + S.boss.hp.toFixed(1) + '/' + S.boss.maxHp : '-') + ' bestCombo=' + S.bestCombo + ' crumbs=' + Math.round(window.Save.get().crumbs);
  window.addEventListener('error', e => console.log('GPGERR ' + e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno));
  setTimeout(() => console.log(line()), 1500);
})();
