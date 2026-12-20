/* All audio is synthesized with WebAudio: no asset files needed. */
(function () {
  'use strict';
  let ac = null, master, sfxG, musG, noiseBuf;
  const prefs = { sfx: true, music: true };
  let want = null;          // which track we'd like playing
  let playing = null;       // which track is scheduled
  let timer = null, step = 0, nextT = 0;

  function ensure() {
    if (ac) return ac;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ac = new AC(); } catch (e) { return null; }
    master = ac.createGain(); master.gain.value = 0.9; master.connect(ac.destination);
    sfxG = ac.createGain(); sfxG.gain.value = prefs.sfx ? 0.8 : 0; sfxG.connect(master);
    musG = ac.createGain(); musG.gain.value = prefs.music ? 0.16 : 0; musG.connect(master);
    const len = ac.sampleRate;
    noiseBuf = ac.createBuffer(1, len, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return ac;
  }
  function unlock() {
    if (!ensure()) return;
    if (ac.state === 'suspended') ac.resume();
    applyTrack();
  }
  function setPrefs(p) {
    prefs.sfx = !!p.sfx; prefs.music = !!p.music;
    if (ac) {
      sfxG.gain.setTargetAtTime(prefs.sfx ? 0.8 : 0, ac.currentTime, 0.02);
      musG.gain.setTargetAtTime(prefs.music ? 0.16 : 0, ac.currentTime, 0.05);
    }
  }

  function tone(f, dur, type, vol, f2, delay, dest) {
    if (!ac || !prefs.sfx && dest !== musG) return;
    const t = ac.currentTime + (delay || 0);
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(Math.max(1, f2), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.3, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest || sfxG);
    o.start(t); o.stop(t + dur + 0.03);
  }
  function noise(dur, vol, ftype, f1, f2, delay) {
    if (!ac || !prefs.sfx) return;
    const t = ac.currentTime + (delay || 0);
    const s = ac.createBufferSource(); s.buffer = noiseBuf;
    const f = ac.createBiquadFilter(); f.type = ftype || 'lowpass';
    f.frequency.setValueAtTime(f1 || 1000, t);
    if (f2) f.frequency.exponentialRampToValueAtTime(f2, t + dur);
    const g = ac.createGain();
    g.gain.setValueAtTime(vol || 0.3, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(sfxG);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }

  const r = (a, b) => a + Math.random() * (b - a);

  const fx = {
    click() { tone(660, 0.06, 'square', 0.12, 880); },
    buy() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.12, 'triangle', 0.22, 0, i * 0.06)); },
    deny() { tone(180, 0.18, 'sawtooth', 0.15, 120); },
    swing(kind) {
      if (kind === 'nose') noise(0.14, 0.18, 'bandpass', 400, 1800);
      else noise(0.08, 0.14, 'bandpass', 900, 3200);
    },
    hit(kind) {
      const p = r(0.9, 1.15);
      if (kind === 'foot') { tone(110 * p, 0.18, 'sine', 0.55, 45); noise(0.1, 0.35, 'lowpass', 1800, 300); }
      else { tone(190 * p, 0.12, 'sine', 0.5, 70); noise(0.07, 0.3, 'highpass', 2200, 900); }
      tone(520 * p, 0.09, 'square', 0.1, 140);
    },
    ko() { tone(880 * r(0.95, 1.1), 0.22, 'triangle', 0.18, 1760); tone(300, 0.3, 'sawtooth', 0.08, 90); },
    boop() {
      tone(160, 0.35, 'sine', 0.6, 60);
      tone(300, 0.5, 'sine', 0.4, 1100);
      tone(1500, 0.3, 'triangle', 0.15, 700, 0.08);
      noise(0.25, 0.3, 'lowpass', 2500, 200);
    },
    miss() { noise(0.1, 0.07, 'bandpass', 500, 300); },
    bossHit() { tone(80, 0.25, 'sine', 0.7, 38); noise(0.18, 0.4, 'lowpass', 1500, 200); tone(220, 0.1, 'square', 0.12, 90); },
    power() { [392, 523, 659, 784, 1047].forEach((f, i) => tone(f, 0.14, 'triangle', 0.22, 0, i * 0.045)); },
    steal() { tone(520, 0.12, 'square', 0.2, 420); tone(380, 0.25, 'square', 0.2, 160, 0.1); },
    save() { [660, 880, 1320].forEach((f, i) => tone(f, 0.1, 'triangle', 0.22, 0, i * 0.05)); },
    combo(n) { const b = 500 + Math.min(n, 30) * 18; tone(b, 0.12, 'square', 0.12, b * 1.5); tone(b * 1.5, 0.16, 'triangle', 0.14, b * 2, 0.07); },
    hut() { tone(150, 0.14, 'sawtooth', 0.25, 120); tone(150, 0.14, 'sawtooth', 0.25, 120, 0.2); tone(210, 0.22, 'sawtooth', 0.28, 150, 0.4); },
    roar() { tone(90, 0.7, 'sawtooth', 0.35, 55); tone(95, 0.7, 'square', 0.15, 50); noise(0.5, 0.2, 'lowpass', 900, 120); },
    stomp() { tone(60, 0.4, 'sine', 0.8, 30); noise(0.3, 0.5, 'lowpass', 900, 100); },
    sack() { tone(900, 0.3, 'triangle', 0.3, 200); tone(1200, 0.25, 'triangle', 0.2, 300, 0.08); noise(0.2, 0.3, 'lowpass', 3000, 400); },
    win() { [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(f, 0.2, 'square', 0.15, 0, i * 0.11)); },
    lose() { [440, 392, 349, 262].forEach((f, i) => tone(f, 0.32, 'sawtooth', 0.18, f * 0.96, i * 0.26)); },
    intro() { tone(220, 0.5, 'sawtooth', 0.15, 440); tone(330, 0.5, 'triangle', 0.15, 660, 0.05); },
    bossIntro() { fx.roar(); [196, 185, 175].forEach((f, i) => tone(f, 0.5, 'sawtooth', 0.2, f * 0.9, 0.5 + i * 0.5)); }
  };

  /* ---------- tiny music engine ---------- */
  const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const midi = s => { const m = /^([A-G])(#?)(\d)$/.exec(s); return 12 * (+m[3] + 1) + NOTE[m[1]] + (m[2] ? 1 : 0); };
  const freq = m => 440 * Math.pow(2, (m - 69) / 12);
  function seq(str) {                   // "E4:2 G4:2 -:4" -> [{n, d}] in eighth-notes
    return str.trim().split(/\s+/).map(t => { const [n, d] = t.split(':'); return { n: n === '-' ? null : midi(n), d: +d }; });
  }
  function bassPattern(roots, pat) {    // pat: array of 8 octave offsets / null per bar
    const out = [];
    roots.forEach(r0 => pat.forEach(o => out.push({ n: o == null ? null : midi(r0) + o, d: 1 })));
    return out;
  }
  const TRACKS = {
    normal: {
      bpm: 150,
      lead: seq('E4:2 E4:2 E4:4  E4:2 E4:2 E4:4  E4:2 G4:2 C4:3 D4:1  E4:8  F4:2 F4:2 F4:3 F4:1  F4:2 E4:2 E4:2 E4:1 E4:1  E4:2 D4:2 D4:2 E4:2  D4:4 G4:4'),
      bass: bassPattern(['C3', 'C3', 'C3', 'C3', 'F3', 'F3', 'G3', 'G3'], [0, null, 7, null, 0, null, 7, null]),
      leadType: 'square', leadVol: 0.5, bassType: 'triangle', bassVol: 0.9
    },
    boss: {
      bpm: 168,
      lead: seq('A4:2 C5:1 D5:1 E5:2 D5:1 C5:1  A4:2 C5:1 D5:1 G5:2 E5:2  F5:2 E5:1 D5:1 C5:2 A4:2  E4:2 G4:2 A4:2 -:2  A4:2 C5:1 D5:1 E5:2 G5:2  F5:2 E5:2 D5:2 C5:2  D5:2 E5:2 F5:2 E5:2  A4:4 -:4'),
      bass: bassPattern(['A2', 'A2', 'F2', 'G2', 'A2', 'F2', 'D2', 'E2'], [0, 0, 12, 0, 0, 12, 0, 12]),
      leadType: 'sawtooth', leadVol: 0.35, bassType: 'square', bassVol: 0.5
    }
  };

  function pre(track) {                 // flatten to per-step note start lists
    if (track._lead) return;
    const flat = list => { const arr = []; let p = 0; list.forEach(e => { arr[p] = e; p += e.d; }); arr.length = p; return arr; };
    track._lead = flat(track.lead); track._bass = flat(track.bass);
    track._len = Math.max(track._lead.length, track._bass.length);
  }
  function schedule() {
    if (!ac || !playing) return;
    const tr = TRACKS[playing]; pre(tr);
    const stepDur = 60 / tr.bpm / 2;
    if (nextT < ac.currentTime - 0.1) nextT = ac.currentTime + 0.05;   // tab was suspended: don't burst-play the backlog
    while (nextT < ac.currentTime + 0.25) {
      const i = step % tr._len;
      const L = tr._lead[i % tr._lead.length], B = tr._bass[i % tr._bass.length];
      const d = Math.max(0, nextT - ac.currentTime);
      if (L && L.n != null) tone(freq(L.n), L.d * stepDur * 0.9, tr.leadType, tr.leadVol, 0, d, musG);
      if (B && B.n != null) tone(freq(B.n), Math.max(0.12, B.d * stepDur * 1.6), tr.bassType, tr.bassVol, 0, d, musG);
      nextT += stepDur; step++;
    }
  }
  function applyTrack() {
    if (!ac) return;
    if (playing === want) return;
    playing = want; step = 0; nextT = ac.currentTime + 0.08;
    if (playing && !timer) timer = setInterval(schedule, 60);
    if (!playing && timer) { clearInterval(timer); timer = null; }
  }
  function music(name) { want = name; applyTrack(); }

  window.Sfx = Object.assign({ unlock, setPrefs, music }, Object.fromEntries(Object.keys(fx).map(k => [k, (...a) => { try { fx[k](...a); } catch (e) { } }])));
})();
