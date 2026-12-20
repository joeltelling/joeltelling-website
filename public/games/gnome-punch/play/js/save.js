/* Persistence + the "faces punched over time" ledger. Everything lives in localStorage. */
(function () {
  'use strict';
  const KEY = 'gnomePunchGalaxy.v1';

  const defaults = () => ({
    v: 1,
    crumbs: 0,
    stage: 1,                       // highest unlocked stage
    upgrades: { speed: 0, reach: 0, power: 0, duration: 0, luck: 0, plate: 0 },
    settings: { sfx: true, music: true, haptics: true },
    stats: {
      faces: 0, punches: 0, hits: 0, bossHits: 0, bestCombo: 0, playSecs: 0,
      stolen: 0, saved: 0, levelsWon: 0, levelsLost: 0, bossesBeaten: 0, crumbsEarned: 0,
      byLimb: { hand: 0, foot: 0, nose: 0, flying: 0 },
      byType: {},
      byPlanet: {},
      daily: {},                    // 'YYYY-MM-DD' -> { f: faces, p: punches, s: seconds }
      hourly: new Array(24).fill(0),// faces by hour of day
      log: []                       // recent stage results
    }
  });

  function merge(def, src) {
    if (src == null || typeof src !== 'object' || Array.isArray(def) !== Array.isArray(src)) return def;
    if (Array.isArray(def)) return src;
    const out = {};
    for (const k in def) out[k] = (k in src) ? (def[k] && typeof def[k] === 'object' && !Array.isArray(def[k]) ? merge(def[k], src[k]) : src[k]) : def[k];
    for (const k in src) if (!(k in out)) out[k] = src[k];   // keep open-ended maps (byType, daily…)
    return out;
  }

  let data = defaults();
  let dirty = false, sinceSave = 0, memoryOnly = false;

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) data = merge(defaults(), JSON.parse(raw));
    } catch (e) { memoryOnly = true; data = defaults(); }
    if (!Array.isArray(data.stats.hourly) || data.stats.hourly.length !== 24) data.stats.hourly = new Array(24).fill(0);
    return data;
  }
  function save() {
    dirty = false; sinceSave = 0;
    if (memoryOnly) return;
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { memoryOnly = true; }
  }
  function touch() { dirty = true; }
  function tick(dt) { if (!dirty) return; sinceSave += dt; if (sinceSave > 2.5) save(); }

  const pad = n => (n < 10 ? '0' : '') + n;
  function dayKey(d) { d = d || new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() {
    const k = dayKey(), D = data.stats.daily;
    return D[k] || (D[k] = { f: 0, p: 0, s: 0 });
  }

  /* ---- ledger ---- */
  function recordFace(o) {                // o: {type, limb, planet, boss}
    const s = data.stats;
    s.faces++;
    today().f++;
    s.hourly[new Date().getHours()]++;
    if (o.boss) { s.bossHits++; s.byType.boss = (s.byType.boss || 0) + 1; }
    else s.byType[o.type] = (s.byType[o.type] || 0) + 1;
    s.byLimb[o.limb] = (s.byLimb[o.limb] || 0) + 1;
    if (o.planet) s.byPlanet[o.planet] = (s.byPlanet[o.planet] || 0) + 1;
    touch();
  }
  function recordPunch(hit) {
    const s = data.stats;
    s.punches++; today().p++;
    if (hit) s.hits++;
    touch();
  }
  function addPlay(dt) { data.stats.playSecs += dt; today().s += dt; touch(); }
  function bestCombo(c) { if (c > data.stats.bestCombo) { data.stats.bestCombo = c; touch(); } }
  function addCrumbs(n) { data.crumbs += n; data.stats.crumbsEarned += n; touch(); }
  function logLevel(e) { const L = data.stats.log; L.push(e); if (L.length > 40) L.splice(0, L.length - 40); touch(); }

  /* ---- queries for the stats screen ---- */
  function daysBack(n) {                  // oldest -> newest, n entries
    const out = [], now = new Date();
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const e = data.stats.daily[dayKey(d)] || { f: 0, p: 0, s: 0 };
      out.push({ date: d, key: dayKey(d), f: e.f, p: e.p, s: e.s });
    }
    return out;
  }
  function facesSince(n) { return daysBack(n).reduce((a, d) => a + d.f, 0); }
  function cumulativeSeries(n) {          // running total, ending at lifetime total
    const days = daysBack(n);
    const inRange = days.reduce((a, d) => a + d.f, 0);
    let run = data.stats.faces - inRange;
    return days.map(d => { run += d.f; return { date: d.date, total: run, f: d.f }; });
  }

  function buy(id, cost) { data.crumbs -= cost; data.upgrades[id]++; touch(); save(); }
  function reset() { data = defaults(); save(); }

  window.Save = {
    load, save, tick, touch, get: () => data, isMemoryOnly: () => memoryOnly, setMemoryOnly: () => { memoryOnly = true; },
    recordFace, recordPunch, addPlay, bestCombo, addCrumbs, logLevel,
    daysBack, facesSince, cumulativeSeries, dayKey, today, buy, reset
  };
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
})();
