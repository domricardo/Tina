// Fully synthesized audio (WebAudio): diesel engine, turbo, air brakes, gear shifts,
// tyre squeal, wind/road noise, reverse beeper, horn, indicators, impacts, ambience, UI.
export class AudioSys {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.vol = { master: 0.9, engine: 0.8, ambient: 0.6 };
    this.cabin = false;
  }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC({ latencyHint: 'interactive' });
    this.master = ctx.createGain(); this.master.gain.value = this.vol.master;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp); comp.connect(ctx.destination);
    // noise buffer
    const len = ctx.sampleRate * 2;
    const nb = ctx.createBuffer(1, len, ctx.sampleRate); const d = nb.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = last * 0.97 + w * 0.03; d[i] = w * 0.6 + last * 4; }
    this.noiseBuf = nb;
    // ---- engine bus (cabin filter)
    this.engBus = ctx.createGain(); this.engBus.gain.value = this.vol.engine;
    this.cabinFilter = ctx.createBiquadFilter(); this.cabinFilter.type = 'lowpass'; this.cabinFilter.frequency.value = 4000;
    this.engBus.connect(this.cabinFilter); this.cabinFilter.connect(this.master);
    // engine: firing oscillators through waveshaper + lowpass
    this.engOsc = [];
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 2.5); }
    shaper.curve = curve;
    this.engFilter = ctx.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 600; this.engFilter.Q.value = 2;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    const mix = ctx.createGain(); mix.gain.value = 0.35;
    const defs = [['sawtooth', 1, 0.5], ['square', 0.5, 0.35], ['sawtooth', 2, 0.22], ['triangle', 3, 0.15]];
    for (const [type, mult, g] of defs) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = 30 * mult;
      const og = ctx.createGain(); og.gain.value = g;
      o.connect(og); og.connect(mix); o.start();
      this.engOsc.push({ o, mult });
    }
    // amplitude modulation for diesel "chug"
    this.am = ctx.createOscillator(); this.am.type = 'sine'; this.am.frequency.value = 15;
    const amG = ctx.createGain(); amG.gain.value = 0.25;
    const amBase = ctx.createGain(); amBase.gain.value = 0.75;
    this.am.connect(amG); amG.connect(amBase.gain); this.am.start();
    mix.connect(shaper); shaper.connect(amBase); amBase.connect(this.engFilter); this.engFilter.connect(this.engGain); this.engGain.connect(this.engBus);
    // diesel clatter noise
    this.clat = this.noiseSource();
    this.clatF = ctx.createBiquadFilter(); this.clatF.type = 'bandpass'; this.clatF.frequency.value = 1800; this.clatF.Q.value = 1.2;
    this.clatG = ctx.createGain(); this.clatG.gain.value = 0;
    this.clat.connect(this.clatF); this.clatF.connect(this.clatG); this.clatG.connect(this.engBus);
    // turbo whistle
    this.turbo = ctx.createOscillator(); this.turbo.type = 'sine'; this.turbo.frequency.value = 2000;
    this.turboG = ctx.createGain(); this.turboG.gain.value = 0;
    this.turbo.connect(this.turboG); this.turboG.connect(this.engBus); this.turbo.start();
    // wind / road noise
    this.wind = this.noiseSource();
    this.windF = ctx.createBiquadFilter(); this.windF.type = 'lowpass'; this.windF.frequency.value = 500;
    this.windG = ctx.createGain(); this.windG.gain.value = 0;
    this.wind.connect(this.windF); this.windF.connect(this.windG); this.windG.connect(this.master);
    // tyre squeal
    this.sq = this.noiseSource();
    this.sqF = ctx.createBiquadFilter(); this.sqF.type = 'bandpass'; this.sqF.frequency.value = 1400; this.sqF.Q.value = 12;
    this.sqG = ctx.createGain(); this.sqG.gain.value = 0;
    this.sq.connect(this.sqF); this.sqF.connect(this.sqG); this.sqG.connect(this.master);
    // ambience: soft wind + birds
    this.amb = this.noiseSource();
    const ambF = ctx.createBiquadFilter(); ambF.type = 'lowpass'; ambF.frequency.value = 300;
    this.ambG = ctx.createGain(); this.ambG.gain.value = 0.05 * this.vol.ambient;
    this.amb.connect(ambF); ambF.connect(this.ambG); this.ambG.connect(this.master);
    // horn
    this.hornG = ctx.createGain(); this.hornG.gain.value = 0;
    const hf = ctx.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 2500;
    for (const f of [185, 233, 277]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(hf); o.start(); }
    hf.connect(this.hornG); this.hornG.connect(this.master);
    // reverse beeper
    this.beep = ctx.createOscillator(); this.beep.type = 'square'; this.beep.frequency.value = 1150;
    this.beepG = ctx.createGain(); this.beepG.gain.value = 0;
    this.beep.connect(this.beepG); this.beepG.connect(this.master); this.beep.start();
    // warning buzzer (low air / rollover risk)
    this.buzz = ctx.createOscillator(); this.buzz.type = 'square'; this.buzz.frequency.value = 620;
    this.buzzG = ctx.createGain(); this.buzzG.gain.value = 0;
    this.buzz.connect(this.buzzG); this.buzzG.connect(this.master); this.buzz.start();
    this.enabled = true;
    this.birdT = 3;
    this.blinkState = false;
  }
  noiseSource() {
    const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    s.loopStart = Math.random(); s.start(0, Math.random() * 1.5);
    return s;
  }
  setVolumes(v) {
    this.vol = v;
    if (!this.ctx) return;
    this.master.gain.value = v.master;
    this.engBus.gain.value = v.engine;
    this.ambG.gain.value = 0.05 * v.ambient;
  }
  burst(dur, freq, type, gain, q = 1, attack = 0.005) {
    if (!this.enabled) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master);
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  tone(freq, dur, type = 'sine', gain = 0.2, freqEnd) {
    if (!this.enabled) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  // ---- events
  airBrake(strength = 1) { this.burst(0.9 * strength + 0.3, 3500, 'highpass', 0.25 * strength, 0.7, 0.01); }
  parkBrake(on) { this.burst(on ? 1.3 : 0.6, on ? 2600 : 4000, 'highpass', on ? 0.35 : 0.2, 0.5, 0.01); this.tone(on ? 160 : 220, 0.12, 'square', 0.08); }
  shift() { this.burst(0.12, 400, 'lowpass', 0.4, 1); this.tone(90, 0.1, 'sine', 0.3); this.burst(0.35, 3000, 'highpass', 0.06, 0.5); }
  grind() { this.burst(0.4, 2200, 'bandpass', 0.35, 4); }
  impact(sp) { const g = Math.min(1, sp / 8); this.burst(0.6 + g, 250, 'lowpass', 0.8 * g + 0.2, 0.8); this.burst(0.3 + g * 0.5, 1800, 'bandpass', 0.4 * g, 1.5); this.tone(60, 0.4, 'sine', 0.6 * g); }
  bump() { this.burst(0.15, 300, 'lowpass', 0.25); }
  cone() { this.tone(420, 0.12, 'triangle', 0.15, 200); this.burst(0.15, 900, 'bandpass', 0.15, 2); }
  click() { this.tone(1800, 0.03, 'square', 0.05); }
  ui() { this.tone(880, 0.06, 'sine', 0.08, 1320); }
  success() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(f, 0.25, 'triangle', 0.15), i * 110)); }
  fail() { [392, 311, 233].forEach((f, i) => setTimeout(() => this.tone(f, 0.3, 'sawtooth', 0.1), i * 160)); }
  checkpoint() { this.tone(988, 0.12, 'sine', 0.15); setTimeout(() => this.tone(1318, 0.18, 'sine', 0.15), 90); }
  couple() { this.burst(0.25, 300, 'lowpass', 0.7); this.tone(70, 0.2, 'sine', 0.5); setTimeout(() => this.airBrake(0.6), 300); }
  starter() {
    if (!this.enabled) return;
    for (let i = 0; i < 9; i++) setTimeout(() => { this.burst(0.09, 220, 'lowpass', 0.35, 1.2); this.tone(48, 0.08, 'sawtooth', 0.15); }, i * 120);
    this.burst(1.1, 1800, 'bandpass', 0.06, 3);
  }
  stall() { this.tone(70, 0.5, 'sawtooth', 0.25, 25); this.burst(0.4, 200, 'lowpass', 0.4); }
  penalty() { this.tone(330, 0.18, 'square', 0.08); setTimeout(() => this.tone(262, 0.25, 'square', 0.08), 140); }

  update(dt, s) {
    if (!this.enabled) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const rpm = s.rpm, load = s.throttle;
    const fire = rpm / 60 * 3; // 6-cylinder 4-stroke firing frequency
    for (const e of this.engOsc) e.o.frequency.setTargetAtTime(fire * e.mult, t, 0.03);
    this.am.frequency.setTargetAtTime(fire / 2, t, 0.05);
    const running = s.running ? 1 : 0;
    this.engGain.gain.setTargetAtTime(running * (0.28 + load * 0.45 + rpm / 2200 * 0.2), t, 0.06);
    this.engFilter.frequency.setTargetAtTime(250 + rpm * 0.35 + load * 900, t, 0.05);
    this.clatG.gain.setTargetAtTime(running * (0.03 + load * 0.05) * (rpm < 900 ? 1.4 : 1), t, 0.08);
    this.clatF.frequency.setTargetAtTime(1200 + rpm * 0.6, t, 0.1);
    const boost = Math.max(0, (rpm - 1000) / 1100) * load;
    this.turbo.frequency.setTargetAtTime(1600 + boost * 3500, t, 0.2);
    this.turboG.gain.setTargetAtTime(running * boost * 0.03, t, 0.25);
    if (this.prevBoost > 0.35 && boost < 0.1 && s.running) this.burst(0.5, 4500, 'highpass', 0.08 * this.prevBoost, 0.5);
    this.prevBoost = this.prevBoost === undefined ? boost : this.prevBoost * 0.9 + boost * 0.1;
    const sp = s.speed;
    this.windG.gain.setTargetAtTime(Math.min(0.5, sp / 30) * (this.cabin ? 0.25 : 0.45) + (s.offroad ? Math.min(0.3, sp / 20) : 0), t, 0.2);
    this.windF.frequency.setTargetAtTime(300 + sp * 25, t, 0.2);
    this.sqG.gain.setTargetAtTime(Math.min(0.3, s.skid * 0.4), t, 0.05);
    this.cabinFilter.frequency.setTargetAtTime(this.cabin ? 1400 : 5000, t, 0.1);
    this.hornG.gain.setTargetAtTime(s.horn ? (s.airhorn ? 0.22 : 0.12) : 0, t, 0.02);
    const bz = s.buzzer && (Math.floor(performance.now() / 300) % 2 === 0);
    this.buzzG.gain.setTargetAtTime(bz ? 0.035 : 0, t, 0.005);
    // reverse beeper
    const beepOn = s.reverse && (Math.floor(performance.now() / 450) % 2 === 0);
    this.beepG.gain.setTargetAtTime(beepOn ? 0.05 : 0, t, 0.005);
    // indicator tick
    if (s.blink !== this.blinkState) { this.blinkState = s.blink; if (s.blinkActive) this.tone(s.blink ? 2400 : 1600, 0.02, 'square', 0.06); }
    // birds
    this.birdT -= dt;
    if (this.birdT < 0) {
      this.birdT = 2 + Math.random() * 6;
      if (!this.cabin && this.vol.ambient > 0) {
        const f = 2500 + Math.random() * 1500;
        for (let i = 0; i < 2 + Math.random() * 3; i++) setTimeout(() => this.tone(f + Math.random() * 400, 0.08, 'sine', 0.02 * this.vol.ambient, f * 1.3), i * 120);
      }
    }
  }
  mute(m) { if (this.ctx) { if (m) this.ctx.suspend(); else this.ctx.resume(); } }
}
