import type { AudioManager } from './AudioManager';

// Procedural medieval score: a lookahead step sequencer that synthesizes lute plucks,
// a drone pad, a frame drum and a flute in D minor. `intensity` (0..1) adds percussion and tempo
// as the countdown runs low.

type Track = 'menu' | 'game' | 'chase' | 'final';
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

// D minor family: Dm, Bb, C, Am (as MIDI triads around octave 3).
const PROG = [[50, 53, 57], [46, 50, 53], [48, 52, 55], [45, 48, 52]];
const MENU_MELODY = [74, 0, 0, 72, 69, 0, 0, 0, 70, 0, 69, 67, 65, 0, 0, 0, 67, 0, 0, 69, 72, 0, 70, 69, 67, 0, 0, 0, 0, 0, 0, 0];
const GAME_MELODY = [62, 0, 65, 0, 69, 0, 67, 65, 70, 0, 69, 0, 67, 0, 65, 64, 67, 0, 69, 0, 72, 0, 70, 69, 69, 0, 67, 0, 64, 0, 0, 0];
const CHASE_RIFF = [0, 0, 3, 0, 2, 0, -2, 0, 0, 0, 3, 5, 3, 2, 0, -2];

export class Music {
  private track: Track | null = null;
  private step = 0;
  private next = 0;
  private timer: number | null = null;
  intensity = 0;

  constructor(private am: AudioManager) {}

  private get ctx() { return this.am.ctx!; }
  private get out() { return this.am.buses.music; }

  wantsMenuLoop = false;   // set while the menu is up, so the recorded theme can start once decoded

  start(track: Track, force = false) {
    // The menu uses the recorded "Whispers in the Fog" loop when it has decoded; gameplay keeps the
    // adaptive synth score (its tempo and percussion follow the countdown).
    if (track === 'menu') {
      this.wantsMenuLoop = true;
      if ((force || this.track !== 'menu') && this.am.startMusicLoop('music/whispers_in_the_fog', 0.75)) {
        if (this.timer !== null) clearInterval(this.timer);
        this.timer = null; this.track = 'menu';
        return;
      }
      if (this.track === 'menu' && this.timer === null && this.am.hasSample('music/whispers_in_the_fog')) return;
    } else this.wantsMenuLoop = false;
    if (this.track === track && this.timer !== null) return;
    this.stop();
    this.track = track;
    this.step = 0;
    this.next = this.ctx.currentTime + 0.12;
    this.timer = window.setInterval(() => this.tick(), 40);
  }

  stop() {
    this.am.stopMusicLoop();
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.track = null;
  }

  private stepDur() {
    const bpm = this.track === 'menu' ? 66 : this.track === 'chase' ? 132 : this.track === 'final' ? 84 : 98 + this.intensity * 26;
    return 60 / bpm / 4;
  }

  private tick() {
    if (!this.track) return;
    // Throttled background tabs: never try to "catch up" a backlog of notes.
    if (this.next < this.ctx.currentTime - 0.5) this.next = this.ctx.currentTime + 0.05;
    while (this.next < this.ctx.currentTime + 0.25) {
      this.schedule(this.step, this.next);
      this.next += this.stepDur();
      this.step++;
    }
  }

  private schedule(s: number, t: number) {
    const sd = this.stepDur();
    if (this.track === 'menu') {
      const bar = Math.floor(s / 32) % 4;
      const ch = PROG[bar];
      if (s % 32 === 0) { this.pad(t, ch, sd * 32); this.bass(t, ch[0] - 12, sd * 24, 0.12); }
      if (s % 4 === 0) this.pluck(t, ch[[0, 1, 2, 1][(s / 4) % 4]] + 12, 0.045, 1.2);
      const m = MENU_MELODY[(s / 2) % 32];
      if (s % 2 === 0 && m && Math.floor(s / 64) % 2 === 1) this.flute(t, m, sd * 3);
      if (s % 64 === 48) this.drum(t, 0.12);
      return;
    }
    if (this.track === 'game' || this.track === 'final') {
      const bar = Math.floor(s / 16) % 4;
      const ch = PROG[bar];
      const i = s % 16;
      const k = this.intensity;
      if (i === 0) this.pad(t, ch, sd * 16, this.track === 'final' ? 0.04 : 0.025);
      if ([0, 6, 8, 14].includes(i)) this.bass(t, (i === 6 || i === 14 ? ch[2] : ch[0]) - 12, sd * 2.5, 0.16);
      if (this.track === 'final') {
        if (i === 0 || i === 3) this.drum(t, 0.32);
        if (i % 4 === 2) this.pluck(t, ch[(s / 4) % 3 | 0] + 24, 0.03, 0.8);
        return;
      }
      if (i % 2 === 0) this.pluck(t, ch[[0, 1, 2, 1, 2, 1, 0, 2][(i / 2) % 8]] + (k > 0.6 ? 24 : 12), 0.04, 0.5);
      if (i === 0 || i === 10) this.drum(t, 0.28);
      if (k > 0.6 && i === 8) this.drum(t, 0.22);
      if (i === 4 || i === 12 || (k > 0.3 && i % 2 === 0)) this.tamb(t, 0.03 + k * 0.03);
      const m = GAME_MELODY[(s / 2) % 32];
      if (s % 2 === 0 && m && Math.floor(s / 64) % 2 === 1) this.flute(t, m, sd * 2.5, 0.035);
      return;
    }
    if (this.track === 'chase') {
      const bar = Math.floor(s / 16) % 4;
      const root = [50, 50, 46, 48][bar];
      const i = s % 16;
      this.pluck(t, root + 12 + CHASE_RIFF[i], i % 4 === 0 ? 0.05 : 0.032, 0.22);
      if (i % 4 === 0) this.drum(t, 0.3);
      if (i % 4 === 2) this.tamb(t, 0.05);
      if (i === 12 || i === 14) this.snare(t, 0.08);
      if ([0, 3, 6, 8, 11, 14].includes(i)) this.bass(t, root - 12, sd * 1.5, 0.15);
    }
  }

  // ---------- instruments ----------
  private env(g: GainNode, t: number, a: number, vol: number, dur: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  pluck(t: number, m: number, vol = 0.05, dur = 0.6) {
    const c = this.ctx;
    const o1 = c.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = hz(m);
    const o2 = c.createOscillator(); o2.type = 'triangle'; o2.frequency.value = hz(m) * 1.003;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(3200, t); f.frequency.exponentialRampToValueAtTime(450, t + 0.25);
    const g = c.createGain(); this.env(g, t, 0.004, vol, dur);
    o1.connect(f); o2.connect(f); f.connect(g); g.connect(this.out);
    [o1, o2].forEach((o) => { o.start(t); o.stop(t + dur + 0.05); });
  }

  bass(t: number, m: number, dur: number, vol = 0.15) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = hz(m);
    const s = c.createOscillator(); s.frequency.value = hz(m) / 2;
    const g = c.createGain(); this.env(g, t, 0.01, vol, dur);
    o.connect(g); s.connect(g); g.connect(this.out);
    [o, s].forEach((x) => { x.start(t); x.stop(t + dur + 0.05); });
  }

  pad(t: number, ch: number[], dur: number, vol = 0.03) {
    const c = this.ctx;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 750;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur * 1.05);
    f.connect(g); g.connect(this.out);
    ch.forEach((m) => [-7, 7].forEach((cents) => {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(m); o.detune.value = cents;
      o.connect(f); o.start(t); o.stop(t + dur * 1.1);
    }));
  }

  flute(t: number, m: number, dur: number, vol = 0.04) {
    const c = this.ctx;
    const o = c.createOscillator(); o.frequency.value = hz(m);
    const l = c.createOscillator(); l.frequency.value = 5.2;
    const lg = c.createGain(); lg.gain.value = hz(m) * 0.012;
    l.connect(lg); lg.connect(o.frequency);
    const g = c.createGain(); this.env(g, t, 0.07, vol, dur);
    o.connect(g); g.connect(this.out);
    [o, l].forEach((x) => { x.start(t); x.stop(t + dur + 0.05); });
  }

  drum(t: number, vol = 0.3) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.25);
    const g = c.createGain(); this.env(g, t, 0.003, vol, 0.32);
    o.connect(g); g.connect(this.out); o.start(t); o.stop(t + 0.4);
  }

  tamb(t: number, vol = 0.04) { this.am.noise(this.out, t, { type: 'highpass', f: 7000, dur: 0.05, vol }); }
  snare(t: number, vol = 0.08) { this.am.noise(this.out, t, { type: 'bandpass', f: 1800, q: 0.8, dur: 0.12, vol }); }

  // ---------- jingles ----------
  private brass(t: number, m: number, dur: number, vol = 0.07) {
    const c = this.ctx;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 1;
    f.frequency.setValueAtTime(600, t); f.frequency.linearRampToValueAtTime(2600, t + 0.06);
    const g = c.createGain(); this.env(g, t, 0.03, vol, dur);
    f.connect(g); g.connect(this.out);
    [0, 6].forEach((d) => {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(m); o.detune.value = d;
      o.connect(f); o.start(t); o.stop(t + dur + 0.05);
    });
  }

  victory() {
    this.stop();
    // The recorded Kenney fanfare first, then the brass flourish as a longer celebration.
    const rec = this.am.sample('victory/escape_fanfare', undefined, 'music', 1, 0.15);
    const t = this.ctx.currentTime + (rec ? 1.3 : 0.05), u = 0.15;
    [[67, 0, 1], [72, 1, 1], [76, 2, 1], [79, 3, 3], [76, 6, 1], [79, 7, 8]].forEach(([m, s, l]) => this.brass(t + s * u, m, l * u + 0.1));
    [[60, 64, 67], [65, 69, 72], [67, 71, 74], [60, 64, 67, 72]].forEach((ch, i) => ch.forEach((m) => this.brass(t + (i * 4 + 0) * u, m - 12, u * 4, 0.035)));
    for (let i = 0; i < 8; i++) this.drum(t + i * u * 2, 0.25);
    [72, 76, 79, 84].forEach((m, i) => this.pluck(t + 7 * u + i * 0.07, m, 0.05, 1.5));
  }

  defeat() {
    this.stop();
    if (this.am.sample('failure/defeat', undefined, 'music', 1, 0.15)) return;
    const t = this.ctx.currentTime + 0.05;
    const c = this.ctx;
    [[55, 0, 0.45], [54, 0.5, 0.45], [53, 1.0, 0.45], [52, 1.5, 1.6]].forEach(([m, s, l], i) => {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(m);
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1100;
      const g = c.createGain(); this.env(g, t + s, 0.04, 0.09, l);
      if (i === 3) {
        const l2 = c.createOscillator(); l2.frequency.value = 6;
        const lg = c.createGain(); lg.gain.value = 6;
        l2.connect(lg); lg.connect(o.frequency); l2.start(t + s); l2.stop(t + s + l);
      }
      o.connect(f); f.connect(g); g.connect(this.out); o.start(t + s); o.stop(t + s + l + 0.05);
    });
  }

  sting() {
    const t = this.ctx.currentTime + 0.02;
    [38, 41, 45, 50].forEach((m) => this.brass(t, m, 1.4, 0.06));
    this.drum(t, 0.5);
    this.drum(t + 0.12, 0.35);
  }

  roundEnd(win: boolean) {
    this.stop();
    if (this.am.sample(win ? 'victory/round_win' : 'failure/round_lose', undefined, 'music', 1, 0.15)) return;
    const t = this.ctx.currentTime + 0.05;
    (win ? [67, 71, 74, 79] : [62, 61, 60, 55]).forEach((m, i) => this.brass(t + i * 0.13, m, i === 3 ? 0.8 : 0.2));
  }
}
