/* Print Panic: synthesized sound effects and a tiny music loop. No audio files. */
(function (g) {
  'use strict';
  const PP = (g.PP = g.PP || {});

  let ac = null;
  let master = null;
  let muted = false;
  try {
    muted = localStorage.getItem('pp.muted') === '1';
  } catch (e) {}

  function init() {
    if (ac) return;
    const AC = g.AudioContext || g.webkitAudioContext;
    if (!AC) return;
    try {
      ac = new AC();
      master = ac.createGain();
      master.gain.value = muted ? 0 : 0.6;
      master.connect(ac.destination);
    } catch (e) {
      ac = null;
    }
  }

  function tone(o) {
    if (!ac) return;
    const t0 = o.at != null ? o.at : ac.currentTime + (o.delay || 0);
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = o.type || 'square';
    osc.frequency.setValueAtTime(o.f, t0);
    if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t0 + o.dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(o.vol || 0.2, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    osc.connect(gain);
    gain.connect(master);
    osc.start(t0);
    osc.stop(t0 + o.dur + 0.03);
  }

  let noiseBuf = null;
  function noise(o) {
    if (!ac) return;
    if (!noiseBuf) {
      noiseBuf = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.6), ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const t0 = o.at != null ? o.at : ac.currentTime + (o.delay || 0);
    const src = ac.createBufferSource();
    src.buffer = noiseBuf;
    const filt = ac.createBiquadFilter();
    filt.type = o.type || 'lowpass';
    filt.frequency.value = o.f || 2000;
    const gain = ac.createGain();
    gain.gain.setValueAtTime(o.vol || 0.3, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    src.connect(filt);
    filt.connect(gain);
    gain.connect(master);
    src.start(t0);
    src.stop(t0 + o.dur + 0.03);
  }

  const notes = (list, step, o) => list.forEach((f, i) => tone(Object.assign({ f, delay: i * step, dur: step * 1.6 }, o)));

  const SFX = {
    tap: () => tone({ f: 660, f2: 440, dur: 0.07, vol: 0.2, type: 'triangle' }),
    tick: () => tone({ f: 1700 + Math.random() * 300, f2: 1200, dur: 0.025, vol: 0.07 }),
    slice: () => noise({ type: 'highpass', f: 2600, dur: 0.12, vol: 0.35 }),
    pop: () => { tone({ f: 180, f2: 900, dur: 0.14, vol: 0.35, type: 'sine' }); noise({ f: 1200, dur: 0.08, vol: 0.4 }); },
    boing: () => tone({ f: 120, f2: 320, dur: 0.22, vol: 0.25, type: 'triangle' }),
    clank: () => { tone({ f: 520, f2: 500, dur: 0.12, vol: 0.16 }); tone({ f: 783, f2: 760, dur: 0.12, vol: 0.12 }); },
    squeak: () => tone({ f: 900 + Math.random() * 500, f2: 1500, dur: 0.07, vol: 0.1, type: 'sine' }),
    splash: () => noise({ type: 'bandpass', f: 900 + Math.random() * 900, dur: 0.1, vol: 0.3 }),
    meow: () => { tone({ f: 520, f2: 880, dur: 0.14, vol: 0.12, type: 'sawtooth' }); tone({ f: 880, f2: 430, dur: 0.24, vol: 0.12, type: 'sawtooth', delay: 0.13 }); },
    bonk: () => { tone({ f: 330, f2: 110, dur: 0.12, vol: 0.4, type: 'sine' }); noise({ f: 700, dur: 0.06, vol: 0.4 }); },
    alarm: () => notes([880, 620, 880, 620], 0.09, { vol: 0.14 }),
    good: () => notes([784, 1047], 0.07, { vol: 0.16, type: 'triangle' }),
    win: () => notes([523, 659, 784, 1047, 1319], 0.07, { vol: 0.2, type: 'triangle' }),
    lose: () => { notes([311, 294, 277], 0.13, { vol: 0.14, type: 'sawtooth' }); tone({ f: 262, f2: 150, dur: 0.45, vol: 0.14, type: 'sawtooth', delay: 0.4 }); },
    faster: () => notes([392, 494, 587, 784, 587, 784, 988], 0.075, { vol: 0.17 }),
    boss: () => { noise({ f: 300, dur: 0.6, vol: 0.4 }); tone({ f: 70, f2: 150, dur: 0.6, vol: 0.3, type: 'sawtooth' }); notes([233, 220, 233, 220], 0.17, { vol: 0.15 }); },
    life: () => notes([659, 880, 1319, 1760], 0.08, { vol: 0.18, type: 'triangle' }),
    over: () => { notes([392, 370, 349, 330], 0.28, { vol: 0.15, type: 'sawtooth' }); },
    crank: () => { noise({ f: 420, dur: 0.1, vol: 0.35 }); tone({ f: 95, f2: 70, dur: 0.1, vol: 0.2, type: 'sawtooth' }); },
    vroom: () => { noise({ f: 600, dur: 0.5, vol: 0.4 }); tone({ f: 80, f2: 260, dur: 0.45, vol: 0.3, type: 'sawtooth' }); },
    honk: () => notes([370, 370], 0.13, { vol: 0.18, type: 'square' }),
    flush: () => { noise({ type: 'bandpass', f: 1400, dur: 0.55, vol: 0.5 }); noise({ f: 500, dur: 0.5, vol: 0.4, delay: 0.25 }); tone({ f: 420, f2: 80, dur: 0.7, vol: 0.12, type: 'sine' }); },
  };

  // ---- music: a two-bar bouncy loop whose speed follows the tempo ----
  const BASS = [131, 0, 196, 131, 0, 196, 175, 196, 110, 0, 165, 110, 147, 0, 175, 196];
  const LEAD = [523, 0, 0, 659, 0, 784, 0, 0, 440, 0, 523, 0, 587, 0, 659, 698];
  let timer = null;
  let nextAt = 0;
  let step = 0;
  let rate = 1;
  let intense = false;
  function schedule() {
    if (!ac) return;
    const beat = (intense ? 0.12 : 0.15) / rate;
    if (nextAt < ac.currentTime) nextAt = ac.currentTime + 0.02;
    while (nextAt < ac.currentTime + 0.25) {
      const i = step % 16;
      if (BASS[i]) tone({ f: intense ? BASS[i] * 0.94 : BASS[i], at: nextAt, dur: beat * 0.9, vol: 0.09, type: 'triangle' });
      if (LEAD[i]) tone({ f: intense ? LEAD[i] * 0.944 : LEAD[i], at: nextAt, dur: beat * 0.7, vol: 0.035, type: 'square' });
      if (i % 2 === 0) noise({ type: 'highpass', f: 6000, at: nextAt, dur: 0.03, vol: i % 4 ? 0.05 : 0.1 });
      nextAt += beat;
      step++;
    }
  }

  PP.audio = {
    // must be called from a tap to unlock audio on phones
    resume() {
      init();
      if (ac && ac.state === 'suspended') ac.resume();
    },
    isMuted: () => muted,
    setMuted(m) {
      muted = !!m;
      try {
        localStorage.setItem('pp.muted', muted ? '1' : '0');
      } catch (e) {}
      if (master) master.gain.value = muted ? 0 : 0.6;
    },
    play(name) {
      if (!muted && SFX[name]) SFX[name]();
    },
    music(tempo, boss) {
      rate = tempo || 1;
      intense = !!boss;
      if (!timer && ac && !muted) timer = setInterval(schedule, 60);
    },
    stopMusic() {
      if (timer) clearInterval(timer);
      timer = null;
      step = 0;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
