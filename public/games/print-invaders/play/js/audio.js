/* Print Invaders - tiny WebAudio chiptune synth. No audio files needed. */
(function (global) {
  'use strict';

  const FX = {
    ctx: null,
    master: null,
    noiseBuf: null,
    muted: false,

    init: function () {
      if (this.ctx) return;
      try {
        const AC = global.AudioContext || global.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.5;
        this.master.connect(this.ctx.destination);
        const len = this.ctx.sampleRate * 1;
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      } catch (e) { this.ctx = null; }
    },

    // call from a user gesture (mobile browsers keep audio locked until then)
    unlock: function () {
      this.init();
      if (this.ctx && this.ctx.state === 'suspended') { try { this.ctx.resume(); } catch (e) { /* ignore */ } }
    },

    toggleMute: function () {
      this.muted = !this.muted;
      try { localStorage.setItem('pi_muted', this.muted ? '1' : '0'); } catch (e) { /* ignore */ }
      if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
      return this.muted;
    },

    loadPrefs: function () {
      try { this.muted = localStorage.getItem('pi_muted') === '1'; } catch (e) { /* ignore */ }
    },

    tone: function (o) {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime + (o.delay || 0);
      const osc = this.ctx.createOscillator();
      const gn = this.ctx.createGain();
      osc.type = o.type || 'square';
      osc.frequency.setValueAtTime(o.f0, t);
      if (o.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1), t + o.dur);
      gn.gain.setValueAtTime(o.vol || 0.2, t);
      gn.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
      osc.connect(gn); gn.connect(this.master);
      osc.start(t); osc.stop(t + o.dur + 0.03);
    },

    noise: function (o) {
      if (!this.ctx || this.muted || !this.noiseBuf) return;
      const t = this.ctx.currentTime + (o.delay || 0);
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(o.f0 || 3000, t);
      filt.frequency.exponentialRampToValueAtTime(Math.max(40, o.f1 || 200), t + o.dur);
      const gn = this.ctx.createGain();
      gn.gain.setValueAtTime(o.vol || 0.3, t);
      gn.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
      src.connect(filt); filt.connect(gn); gn.connect(this.master);
      src.start(t, Math.random() * 0.5); src.stop(t + o.dur + 0.03);
    },

    play: function (name, arg) {
      if (!this.ctx) return;
      switch (name) {
        case 'shoot':
          this.tone({ type: 'square', f0: 1100, f1: 260, dur: 0.13, vol: 0.14 });
          break;
        case 'kill': {
          const base = 420 - (arg || 0) * 60;
          this.noise({ f0: 4000, f1: 300, dur: 0.16, vol: 0.28 });
          this.tone({ type: 'square', f0: base, f1: base / 4, dur: 0.16, vol: 0.14 });
          break;
        }
        case 'brick':
          this.noise({ f0: 2500, f1: 500, dur: 0.07, vol: 0.18 });
          break;
        case 'bombPop':
          this.tone({ type: 'triangle', f0: 700, f1: 200, dur: 0.08, vol: 0.14 });
          break;
        case 'playerHit':
          this.noise({ f0: 2600, f1: 60, dur: 0.9, vol: 0.5 });
          this.tone({ type: 'sawtooth', f0: 260, f1: 30, dur: 0.8, vol: 0.2 });
          break;
        case 'step': {
          const f = [98, 87, 82, 73][(arg || 0) % 4];
          this.tone({ type: 'square', f0: f, f1: f * 0.97, dur: 0.09, vol: 0.2 });
          break;
        }
        case 'ufo':
          this.tone({ type: 'sine', f0: 640, f1: 880, dur: 0.16, vol: 0.12 });
          break;
        case 'ufoHit':
          [880, 1175, 1568, 2093].forEach((f, i) => this.tone({ type: 'square', f0: f, dur: 0.1, vol: 0.14, delay: i * 0.07 }));
          break;
        case 'wave':
          [392, 523, 659, 784].forEach((f, i) => this.tone({ type: 'square', f0: f, dur: 0.12, vol: 0.14, delay: i * 0.09 }));
          break;
        case 'extra':
          [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone({ type: 'triangle', f0: f, dur: 0.14, vol: 0.25, delay: i * 0.07 }));
          break;
        case 'gameover':
          [440, 392, 349, 262].forEach((f, i) => this.tone({ type: 'sawtooth', f0: f, f1: f * 0.9, dur: 0.3, vol: 0.18, delay: i * 0.25 }));
          break;
        case 'start':
          [330, 440, 554, 659, 880].forEach((f, i) => this.tone({ type: 'square', f0: f, dur: 0.09, vol: 0.14, delay: i * 0.06 }));
          break;
        case 'click':
          this.tone({ type: 'square', f0: 600, f1: 900, dur: 0.05, vol: 0.12 });
          break;
        default: break;
      }
    }
  };

  FX.loadPrefs();
  global.PI_AUDIO = FX;
})(window);
