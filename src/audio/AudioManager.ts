import type { Settings } from '../core/Settings';
import { Music } from './Music';

// Layered sound: recorded CC0/CC-BY samples (public/assets/audio, see ASSET_CREDITS.md) play first;
// every sound also has a synthesized Web Audio version that is used when no sample fits or a file fails.
// Buses: sfx + ambience run through a "game gate" that mutes on pause; music and UI stay live.
// Environmental sources use PannerNodes, so fire, cauldrons and chef footsteps get louder as you approach.

export type Vec = { x: number; y: number; z: number };
export type Bus = 'sfx' | 'amb' | 'ui' | 'music';
export interface PlayOpts { pos?: Vec; vol?: number }
type LoopKind = 'fire' | 'bubble' | 'sizzle' | 'gears' | 'hum' | 'rumble' | 'wind' | 'riser' | 'boil';

// Sample files (AAC .m4a, converted from the original OGG/WAV downloads).
const AUDIO_DIR = './assets/audio/';
export const SAMPLE_FILES = [
  'ambience/dungeon_ambience', 'ambience/dark_cavern', 'music/whispers_in_the_fog',
  'cooking/peel_1', 'cooking/peel_2', 'cooking/peel_3', 'cooking/cut_1', 'cooking/cut_2', 'cooking/chops_fast', 'cooking/boiling_loop',
  'cooking/bubbles_loop', 'cooking/bubble_pop', 'cooking/fire_loop', 'cooking/pot_clang', 'cooking/splash',
  'footsteps/step_0', 'footsteps/step_1', 'footsteps/step_2', 'footsteps/step_3',
  'interactions/door_close', 'interactions/creak', 'interactions/metal_latch', 'interactions/metal_click',
  'interactions/knife_draw', 'interactions/knife_slice', 'interactions/chop', 'interactions/chain_1', 'interactions/chain_2',
  'interactions/metal_hit', 'interactions/metal_slam', 'interactions/metal_spring', 'interactions/wood_hammer', 'interactions/wood_hit',
  'interactions/stone_fall', 'interactions/gong', 'interactions/switch', 'interactions/plop',
  'ui/hover', 'ui/click', 'ui/confirm', 'ui/back', 'ui/error', 'ui/pause', 'ui/resume', 'ui/tick',
  'victory/room_success', 'victory/escape_fanfare', 'victory/round_win', 'failure/defeat', 'failure/wrong_choice', 'failure/round_lose',
];
const STEPS = ['footsteps/step_0', 'footsteps/step_1', 'footsteps/step_2', 'footsteps/step_3'];
// Game sound name → sample variants, loudness, pitch range, bus, and whether the synth version is layered on top.
interface SampleRule { keys: string[]; vol: number; rate?: [number, number]; bus?: Bus; verb?: number; layer?: boolean }
const RULES: Record<string, SampleRule> = {
  hover: { keys: ['ui/hover'], vol: 0.35, bus: 'ui' }, select: { keys: ['ui/click'], vol: 0.6, bus: 'ui' },
  back: { keys: ['ui/back'], vol: 0.55, bus: 'ui' }, error: { keys: ['ui/error'], vol: 0.55, bus: 'ui' },
  tick: { keys: ['ui/tick'], vol: 0.45, bus: 'ui' }, confirm: { keys: ['ui/confirm'], vol: 0.6, bus: 'ui' },
  pause: { keys: ['ui/pause'], vol: 0.55, bus: 'ui' }, resume: { keys: ['ui/resume'], vol: 0.55, bus: 'ui' },
  step: { keys: STEPS, vol: 0.22, rate: [1.6, 1.95], verb: 0.15 },
  chefStep: { keys: STEPS, vol: 0.9, rate: [0.5, 0.62], verb: 0.3, layer: true },
  lever: { keys: ['interactions/metal_latch'], vol: 0.8, rate: [0.8, 0.9], layer: true },
  chain: { keys: ['interactions/chain_1', 'interactions/chain_2'], vol: 0.7, rate: [0.8, 1.0] },
  distantChain: { keys: ['interactions/chain_1', 'interactions/chain_2'], vol: 0.25, rate: [0.65, 0.8], verb: 0.6 },
  stoneDoor: { keys: ['interactions/stone_fall'], vol: 0.8, rate: [0.6, 0.7], layer: true },
  gateOpen: { keys: ['interactions/chain_2'], vol: 0.7, rate: [0.7, 0.8], layer: true },
  doorClose: { keys: ['interactions/metal_slam', 'interactions/door_close'], vol: 0.8, rate: [0.8, 0.9] },
  peel: { keys: ['cooking/peel_1', 'cooking/peel_2', 'cooking/peel_3'], vol: 0.8, rate: [0.95, 1.1] },
  chop: { keys: ['cooking/cut_1', 'cooking/cut_2', 'interactions/chop', 'interactions/knife_slice', 'cooking/chops_fast'], vol: 0.8, rate: [0.95, 1.1] },
  bonk: { keys: ['interactions/wood_hammer', 'interactions/wood_hit'], vol: 0.9, rate: [0.8, 0.9], layer: true },
  clang: { keys: ['cooking/pot_clang', 'interactions/metal_hit'], vol: 0.75, rate: [0.9, 1.05] },
  trapPlace: { keys: ['interactions/metal_click'], vol: 0.8, rate: [0.8, 0.9], layer: true },
  trapSnap: { keys: ['interactions/metal_spring'], vol: 0.9, rate: [0.9, 1.0], layer: true },
  splash: { keys: ['cooking/splash'], vol: 0.8, rate: [0.9, 1.05] },
  pop: { keys: ['interactions/plop'], vol: 0.6, rate: [1.0, 1.3] },
  bubbles: { keys: ['cooking/bubble_pop'], vol: 0.6, rate: [0.8, 1.2] },
  gong: { keys: ['interactions/gong'], vol: 0.8, rate: [0.7, 0.75] },
  blade: { keys: ['interactions/knife_draw'], vol: 0.8, rate: [0.55, 0.65], layer: true },
  valve: { keys: ['interactions/creak'], vol: 0.6, rate: [1.1, 1.3], layer: true },
  switch: { keys: ['interactions/switch'], vol: 0.8, layer: true },
  success: { keys: ['victory/room_success'], vol: 0.7, bus: 'music', verb: 0.1 },
  wrong: { keys: ['failure/wrong_choice'], vol: 0.7, bus: 'music', verb: 0.1 },
};
const MAX_VOICES = 4;   // per sample, so overlapping sounds never pile up into a wall of noise

interface ToneOpts {
  f: number; f2?: number; type?: OscillatorType; a?: number; dur: number; vol: number;
  vib?: number; vibRate?: number; filter?: { type: BiquadFilterType; f: number; q?: number };
}
interface NoiseOpts { type?: BiquadFilterType; f: number; f2?: number; q?: number; a?: number; dur: number; vol: number; buf?: string }

const r = (a: number, b: number) => a + Math.random() * (b - a);

export class LoopHandle {
  constructor(
    private ctx: AudioContext,
    readonly out: GainNode,
    private sources: AudioScheduledSourceNode[],
    private panner: PannerNode | null,
    private onRate?: (v: number) => void,
  ) {}
  private stopped = false;
  setVol(v: number, time = 0.25) {
    if (this.stopped) return;
    this.out.gain.cancelScheduledValues(this.ctx.currentTime);
    this.out.gain.setTargetAtTime(Math.max(0.0001, v), this.ctx.currentTime, time / 3);
  }
  setPos(p: Vec) { if (this.panner) setPannerPos(this.panner, p); }
  setRate(v: number) { this.onRate?.(v); }
  stop(fade = 0.4) {
    if (this.stopped) return;
    this.stopped = true;
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(0.0001, t, fade / 4);
    this.sources.forEach((s) => { try { s.stop(t + fade + 0.1); } catch { /* already stopped */ } });
  }
}

function setPannerPos(p: PannerNode, v: Vec) {
  if (p.positionX) { p.positionX.value = v.x; p.positionY.value = v.y; p.positionZ.value = v.z; }
  else (p as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(v.x, v.y, v.z);
}

export class AudioManager {
  ctx: AudioContext | null = null;
  music: Music | null = null;
  private master!: GainNode;
  private gate!: GainNode;
  private verb!: GainNode;
  buses!: Record<Bus, GainNode>;
  private buf: Record<string, AudioBuffer> = {};
  private raw = new Map<string, ArrayBuffer>();          // fetched before the audio unlock
  private samples = new Map<string, { b: AudioBuffer; gain: number }>();
  private voices = new Map<string, number>();
  private musicLoop: { src: AudioBufferSourceNode; g: GainNode } | null = null;
  private ambLoops: LoopHandle[] = [];
  private ambTimer = 3;
  private ambKind: 'dungeon' | 'kitchen' | 'final' | null = null;
  private listener: Vec = { x: 0, y: 0, z: 0 };

  constructor(private settings: Settings) {}

  get ready() { return !!this.ctx; }

  // Must run inside a user gesture (browser autoplay rules).
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = (this.ctx = new AC());
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
    comp.connect(ctx.destination);
    this.master = ctx.createGain(); this.master.connect(comp);
    this.gate = ctx.createGain(); this.gate.connect(this.master);
    const mk = (to: AudioNode) => { const g = ctx.createGain(); g.connect(to); return g; };
    this.buses = { sfx: mk(this.gate), amb: mk(this.gate), ui: mk(this.master), music: mk(this.master) };
    // Lightweight dungeon reverb: a generated noise impulse response.
    const conv = ctx.createConvolver();
    conv.buffer = this.impulse(2.4, 2.8);
    this.verb = ctx.createGain(); this.verb.gain.value = 0.9;
    this.verb.connect(conv); conv.connect(this.gate);
    this.makeBuffers();
    this.music = new Music(this);
    void this.decodeAll();
    this.apply(this.settings);
    this.setListener(this.listener);
  }

  apply(s: Settings) {
    this.settings = s;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(s.master, t, 0.05);
    this.buses.music.gain.setTargetAtTime(s.music * 0.5, t, 0.05);
    this.buses.sfx.gain.setTargetAtTime(s.sfx, t, 0.05);
    this.buses.ui.gain.setTargetAtTime(s.sfx * 0.8, t, 0.05);
    this.buses.amb.gain.setTargetAtTime(s.ambience, t, 0.05);
  }

  // Pause: gameplay sound stops, music ducks, UI clicks still work.
  setPaused(p: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.gate.gain.setTargetAtTime(p ? 0.0001 : 1, t, 0.05);
    this.buses.music.gain.setTargetAtTime((p ? 0.35 : 1) * this.settings.music * 0.5, t, 0.1);
  }

  setListener(p: Vec) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) return;
    this.listener = p;
    const l = this.ctx?.listener;
    if (!l) return;
    if (l.positionX) {
      l.positionX.value = p.x; l.positionY.value = p.y + 6; l.positionZ.value = p.z + 4;
      l.forwardX.value = 0; l.forwardY.value = -0.6; l.forwardZ.value = -0.8;
      l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    } else {
      const ll = l as unknown as { setPosition(x: number, y: number, z: number): void; setOrientation(...a: number[]): void };
      ll.setPosition(p.x, p.y + 6, p.z + 4);
      ll.setOrientation(0, -0.6, -0.8, 0, 1, 0);
    }
  }

  // ---------- recorded samples ----------
  // Downloads every sample during the loading screen (no AudioContext needed yet). Missing files are skipped.
  async prefetch(onProgress?: (k: number) => void) {
    let done = 0;
    await Promise.all(SAMPLE_FILES.map(async (k) => {
      try {
        const res = await fetch(`${AUDIO_DIR}${k}.m4a`);
        if (res.ok) this.raw.set(k, await res.arrayBuffer());
      } catch { /* offline or blocked: the synth version covers it */ }
      onProgress?.(++done / SAMPLE_FILES.length);
    }));
  }

  private async decodeAll() {
    const ctx = this.ctx!;
    await Promise.all([...this.raw].map(async ([k, data]) => {
      try {
        const b = await ctx.decodeAudioData(data.slice(0));
        // Peak-normalise so every file sits at a known level before the per-sound volume.
        let peak = 0;
        for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i += 7) peak = Math.max(peak, Math.abs(d[i])); }
        this.samples.set(k, { b, gain: peak > 0.01 ? 0.9 / peak : 1 });
      } catch { console.warn('[DungeonBreak] could not decode', k); }
    }));
    this.raw.clear();
    if (this.music?.wantsMenuLoop) this.music.start('menu', true);
    if (this.ambKind) this.startAmbience(this.ambKind);
  }

  hasSample(k: string) { return this.samples.has(k); }

  // Plays one recorded sample; returns false when it is not available (caller falls back to synthesis).
  sample(k: string, o?: PlayOpts, bus: Bus = 'sfx', rate = 1, verb = 0.2): boolean {
    const s = this.samples.get(k);
    if (!s || !this.ctx) return false;
    const n = this.voices.get(k) ?? 0;
    if (n >= MAX_VOICES) return true;
    const src = this.ctx.createBufferSource();
    src.buffer = s.b; src.playbackRate.value = rate;
    const d = this.dest({ pos: o?.pos, vol: (o?.vol ?? 1) * s.gain }, bus, verb);
    src.connect(d);
    this.voices.set(k, n + 1);
    src.onended = () => this.voices.set(k, Math.max(0, (this.voices.get(k) ?? 1) - 1));
    src.start();
    return true;
  }

  // A looping music bed from a sample (menu theme). Returns false when the file is unavailable.
  startMusicLoop(k: string, vol = 0.8): boolean {
    this.stopMusicLoop(0.6);
    const s = this.samples.get(k);
    if (!s || !this.ctx) return false;
    const src = this.ctx.createBufferSource(); src.buffer = s.b; src.loop = true;
    const g = this.ctx.createGain(); g.gain.value = 0.0001;
    g.gain.setTargetAtTime(vol * s.gain, this.ctx.currentTime, 0.6);
    src.connect(g); g.connect(this.buses.music); src.start();
    this.musicLoop = { src, g };
    return true;
  }
  stopMusicLoop(fade = 0.5) {
    const m = this.musicLoop; if (!m || !this.ctx) return;
    m.g.gain.setTargetAtTime(0.0001, this.ctx.currentTime, fade / 3);
    m.src.stop(this.ctx.currentTime + fade + 0.2);
    this.musicLoop = null;
  }

  // ---------- building blocks ----------
  private panner(p: Vec) {
    const pn = this.ctx!.createPanner();
    pn.panningModel = 'equalpower';
    pn.distanceModel = 'inverse';
    pn.refDistance = 5; pn.maxDistance = 80; pn.rolloffFactor = 1.4;
    setPannerPos(pn, p);
    return pn;
  }

  private dest(o: PlayOpts | undefined, bus: Bus, verb = 0.2): GainNode {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = o?.vol ?? 1;
    let tail: AudioNode = g;
    if (o?.pos) { const p = this.panner(o.pos); g.connect(p); tail = p; }
    tail.connect(this.buses[bus]);
    if (verb > 0) { const s = ctx.createGain(); s.gain.value = verb; tail.connect(s); s.connect(this.verb); }
    return g;
  }

  tone(d: AudioNode, t: number, o: ToneOpts) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t + o.dur);
    const g = ctx.createGain();
    const a = o.a ?? 0.005;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.vol, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a + 0.01, o.dur));
    let head: AudioNode = osc;
    if (o.filter) {
      const fl = ctx.createBiquadFilter();
      fl.type = o.filter.type; fl.frequency.value = o.filter.f; fl.Q.value = o.filter.q ?? 1;
      osc.connect(fl); head = fl;
    }
    if (o.vib) {
      const l = ctx.createOscillator(); l.frequency.value = o.vibRate ?? 6;
      const lg = ctx.createGain(); lg.gain.value = o.vib;
      l.connect(lg); lg.connect(osc.frequency); l.start(t); l.stop(t + o.dur + 0.05);
    }
    head.connect(g); g.connect(d);
    osc.start(t); osc.stop(t + o.dur + 0.05);
  }

  noise(d: AudioNode, t: number, o: NoiseOpts) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.buf[o.buf ?? 'white'];
    src.loop = true;
    const fl = ctx.createBiquadFilter();
    fl.type = o.type ?? 'bandpass';
    fl.frequency.setValueAtTime(o.f, t);
    if (o.f2) fl.frequency.exponentialRampToValueAtTime(o.f2, t + o.dur);
    fl.Q.value = o.q ?? 1;
    const g = ctx.createGain();
    const a = o.a ?? 0.004;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.vol, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a + 0.01, o.dur));
    src.connect(fl); fl.connect(g); g.connect(d);
    src.start(t, Math.random() * 1.5); src.stop(t + o.dur + 0.05);
  }

  private bell(d: AudioNode, t: number, f: number, vol = 0.12, dur = 1.3) {
    this.tone(d, t, { f, dur, vol });
    this.tone(d, t, { f: f * 2.76, dur: dur * 0.5, vol: vol * 0.25 });
    this.tone(d, t, { f: f * 5.4, dur: dur * 0.2, vol: vol * 0.12 });
  }

  // ---------- one-shot sound effects ----------
  play(name: string, o?: PlayOpts) {
    if (!this.ctx) return;
    const rule = RULES[name];
    if (rule) {
      const k = rule.keys[Math.floor(Math.random() * rule.keys.length)];
      const rate = rule.rate ? r(rule.rate[0], rule.rate[1]) : 1;
      const ok = this.sample(k, { pos: o?.pos, vol: (o?.vol ?? 1) * rule.vol }, rule.bus ?? 'sfx', rate, rule.verb ?? 0.2);
      if (ok && !rule.layer) return;
      if (ok) o = { pos: o?.pos, vol: (o?.vol ?? 1) * 0.5 };   // quieter synth layer under the recording
    }
    const T = this.ctx.currentTime + 0.005;
    const S = (bus: Bus = 'sfx', verb = 0.2) => this.dest(o, bus, verb);
    switch (name) {
      case 'hover': { const d = S('ui', 0); this.tone(d, T, { f: 1250, f2: 980, dur: 0.06, vol: 0.05, type: 'triangle' }); break; }
      case 'select': {
        const d = S('ui', 0.15);
        this.tone(d, T, { f: 392, dur: 0.2, vol: 0.1, type: 'triangle' });
        this.tone(d, T + 0.07, { f: 587, dur: 0.3, vol: 0.1, type: 'triangle' });
        this.noise(d, T, { type: 'highpass', f: 5000, dur: 0.05, vol: 0.03 });
        break;
      }
      case 'back': { const d = S('ui', 0.1); this.tone(d, T, { f: 587, f2: 392, dur: 0.18, vol: 0.09, type: 'triangle' }); break; }
      case 'error': {
        const d = S('ui', 0);
        this.tone(d, T, { f: 160, dur: 0.12, vol: 0.07, type: 'square', filter: { type: 'lowpass', f: 900 } });
        this.tone(d, T + 0.14, { f: 140, dur: 0.14, vol: 0.07, type: 'square', filter: { type: 'lowpass', f: 900 } });
        break;
      }
      case 'step': {
        const d = S('sfx', 0.05);
        this.noise(d, T, { type: 'bandpass', f: r(1300, 2100), q: 1.3, dur: 0.045, vol: 0.09 });
        this.tone(d, T, { f: r(170, 210), f2: 90, dur: 0.05, vol: 0.05 });
        break;
      }
      case 'chefStep': {
        const d = S('sfx', 0.25);
        this.tone(d, T, { f: r(85, 100), f2: 42, dur: 0.2, vol: 0.55 });
        this.noise(d, T, { type: 'lowpass', f: 450, dur: 0.12, vol: 0.3 });
        break;
      }
      case 'breath': {
        const d = S('sfx', 0);
        this.noise(d, T, { type: 'bandpass', f: 900, q: 0.8, a: 0.25, dur: 0.55, vol: 0.025 });
        this.noise(d, T + 0.7, { type: 'bandpass', f: 650, q: 0.8, a: 0.2, dur: 0.6, vol: 0.02 });
        break;
      }
      case 'squeak': {
        const d = S('sfx', 0.15);
        this.tone(d, T, { f: 900, f2: 1500, dur: 0.11, vol: 0.09, type: 'triangle', vib: 40, vibRate: 25 });
        this.tone(d, T + 0.1, { f: 1500, f2: 1100, dur: 0.1, vol: 0.08, type: 'triangle' });
        break;
      }
      case 'squeakHappy': {
        const d = S('sfx', 0.15);
        this.tone(d, T, { f: 880, f2: 1320, dur: 0.1, vol: 0.09, type: 'triangle' });
        this.tone(d, T + 0.11, { f: 1175, f2: 1760, dur: 0.16, vol: 0.09, type: 'triangle', vib: 50, vibRate: 20 });
        break;
      }
      case 'squeakScared': {
        const d = S('sfx', 0.2);
        this.tone(d, T, { f: 1400, f2: 1900, dur: 0.38, vol: 0.08, type: 'triangle', vib: 140, vibRate: 18 });
        break;
      }
      case 'squeakSad': {
        const d = S('sfx', 0.2);
        this.tone(d, T, { f: 950, f2: 480, dur: 0.6, vol: 0.09, type: 'triangle', vib: 35, vibRate: 7 });
        break;
      }
      case 'grunt': {
        const d = S('sfx', 0.25);
        this.tone(d, T, { f: 135, f2: 92, dur: 0.38, vol: 0.28, type: 'sawtooth', vib: 8, vibRate: 9, filter: { type: 'bandpass', f: 520, q: 2 } });
        this.noise(d, T, { type: 'bandpass', f: 400, q: 1, dur: 0.2, vol: 0.06 });
        break;
      }
      case 'chefLaugh': {
        const d = S('sfx', 0.3);
        for (let i = 0; i < 4; i++) this.tone(d, T + i * 0.17, { f: 170 - i * 8, f2: 120, dur: 0.14, vol: 0.25, type: 'sawtooth', filter: { type: 'bandpass', f: 700, q: 2.5 } });
        break;
      }
      case 'chefAngry': {
        const d = S('sfx', 0.3);
        this.tone(d, T, { f: 115, f2: 78, dur: 0.75, vol: 0.3, type: 'sawtooth', vib: 18, vibRate: 28, filter: { type: 'bandpass', f: 600, q: 2 } });
        this.tone(d, T + 0.45, { f: 150, f2: 90, dur: 0.5, vol: 0.25, type: 'sawtooth', vib: 22, vibRate: 30, filter: { type: 'bandpass', f: 650, q: 2 } });
        break;
      }
      case 'tick': { const d = S('ui', 0); this.tone(d, T, { f: 1600, dur: 0.035, vol: 0.07 }); this.noise(d, T, { type: 'highpass', f: 4000, dur: 0.02, vol: 0.04 }); break; }
      case 'tock': {
        const d = S('ui', 0);
        this.tone(d, T, { f: 1100, dur: 0.05, vol: 0.1, type: 'triangle' });
        this.tone(d, T, { f: 70, f2: 45, dur: 0.15, vol: 0.35 });
        break;
      }
      case 'heartbeat': {
        const d = S('sfx', 0);
        this.tone(d, T, { f: 62, f2: 40, dur: 0.12, vol: 0.45 });
        this.tone(d, T + 0.2, { f: 56, f2: 38, dur: 0.14, vol: 0.32 });
        break;
      }
      case 'lever': {
        const d = S('sfx', 0.3);
        this.noise(d, T, { type: 'bandpass', f: 700, q: 2, dur: 0.18, vol: 0.4 });
        this.tone(d, T, { f: 180, f2: 70, dur: 0.25, vol: 0.4 });
        for (let i = 0; i < 4; i++) this.tone(d, T + 0.05 + i * 0.06, { f: 2400, dur: 0.02, vol: 0.06, type: 'square' });
        break;
      }
      case 'chain': {
        const d = S('sfx', 0.35);
        let t = T;
        for (let i = 0; i < 11; i++) {
          t += r(0.025, 0.06);
          this.noise(d, t, { type: 'bandpass', f: r(3000, 6000), q: 8, dur: 0.05, vol: r(0.08, 0.2) });
          this.tone(d, t, { f: r(2500, 4200), dur: 0.08, vol: 0.025, type: 'triangle' });
        }
        break;
      }
      case 'stoneDoor': {
        const d = S('sfx', 0.35);
        this.noise(d, T, { type: 'lowpass', f: 320, f2: 180, a: 0.2, dur: 1.8, vol: 0.7, buf: 'brown' });
        this.noise(d, T, { type: 'bandpass', f: 140, q: 0.7, a: 0.3, dur: 1.6, vol: 0.4 });
        this.tone(d, T + 1.7, { f: 70, f2: 35, dur: 0.5, vol: 0.5 });
        break;
      }
      case 'gateOpen': {
        const d = S('sfx', 0.35);
        this.play('chain', o);
        this.noise(d, T, { type: 'bandpass', f: 1600, q: 5, a: 0.1, dur: 1.3, vol: 0.1 });
        this.noise(d, T, { type: 'lowpass', f: 220, a: 0.15, dur: 1.4, vol: 0.45, buf: 'brown' });
        this.tone(d, T + 1.35, { f: 110, f2: 55, dur: 0.3, vol: 0.4 });
        break;
      }
      case 'doorClose': {
        const d = S('sfx', 0.4);
        this.tone(d, T, { f: 80, f2: 38, dur: 0.55, vol: 0.6 });
        this.noise(d, T, { type: 'lowpass', f: 700, dur: 0.25, vol: 0.45 });
        for (let i = 0; i < 4; i++) this.noise(d, T + 0.05 + i * 0.05, { type: 'bandpass', f: r(3000, 5000), q: 8, dur: 0.05, vol: 0.12 });
        break;
      }
      case 'peel': {
        const d = S('sfx', 0.15);
        for (let i = 0; i < 5; i++) this.noise(d, T + i * 0.2, { type: 'bandpass', f: 2600, f2: 4400, q: 2.5, a: 0.04, dur: 0.17, vol: 0.22 });
        break;
      }
      case 'chop': {
        const d = S('sfx', 0.2);
        this.noise(d, T, { type: 'highpass', f: 2500, dur: 0.05, vol: 0.3 });
        this.tone(d, T, { f: 320, f2: 110, dur: 0.12, vol: 0.3 });
        this.noise(d, T, { type: 'lowpass', f: 400, dur: 0.1, vol: 0.3 });
        break;
      }
      case 'bonk': {
        const d = S('sfx', 0.2);
        this.tone(d, T, { f: 240, f2: 110, dur: 0.2, vol: 0.5 });
        this.noise(d, T, { type: 'bandpass', f: 800, dur: 0.08, vol: 0.3 });
        this.tone(d, T + 0.06, { f: 300, dur: 0.45, vol: 0.12, type: 'triangle', vib: 60, vibRate: 14 });
        break;
      }
      case 'sizzle': {
        const d = S('sfx', 0.1);
        this.noise(d, T, { type: 'highpass', f: 3500, a: 0.03, dur: 1.4, vol: 0.2 });
        for (let i = 0; i < 10; i++) this.noise(d, T + r(0, 1.2), { type: 'highpass', f: 2000, dur: 0.02, vol: 0.2 });
        break;
      }
      case 'fry': {
        const d = S('sfx', 0.15);
        this.noise(d, T, { type: 'highpass', f: 3000, a: 0.05, dur: 2.2, vol: 0.32 });
        for (let i = 0; i < 18; i++) this.noise(d, T + r(0, 2), { type: 'highpass', f: 1800, dur: 0.02, vol: 0.25 });
        for (let i = 0; i < 10; i++) { const f = r(250, 500); this.tone(d, T + r(0, 2), { f, f2: f * 1.8, dur: 0.05, vol: 0.06 }); }
        break;
      }
      case 'whoosh': { const d = S('sfx', 0.1); this.noise(d, T, { type: 'bandpass', f: 500, f2: 2600, q: 1.5, a: 0.08, dur: 0.35, vol: 0.3 }); break; }
      case 'dash': {
        const d = S('sfx', 0.1);
        this.noise(d, T, { type: 'bandpass', f: 400, f2: 3200, q: 1.5, a: 0.03, dur: 0.3, vol: 0.4 });
        this.tone(d, T, { f: 700, f2: 1600, dur: 0.14, vol: 0.08, type: 'triangle' });
        break;
      }
      case 'valve': {
        const d = S('sfx', 0.25);
        this.tone(d, T, { f: 480, f2: 720, dur: 0.5, vol: 0.09, type: 'sawtooth', vib: 25, vibRate: 11, filter: { type: 'bandpass', f: 1400, q: 8 } });
        this.tone(d, T + 0.5, { f: 150, f2: 80, dur: 0.16, vol: 0.35 });
        this.noise(d, T + 0.5, { type: 'bandpass', f: 2500, q: 4, dur: 0.08, vol: 0.15 });
        break;
      }
      case 'pour': {
        const d = S('sfx', 0.2);
        this.noise(d, T, { type: 'bandpass', f: 650, q: 1.4, a: 0.15, dur: 1.8, vol: 0.32 });
        this.noise(d, T, { type: 'highpass', f: 5000, a: 0.2, dur: 1.6, vol: 0.05 });
        for (let i = 0; i < 14; i++) { const f = r(300, 750); this.tone(d, T + r(0.1, 1.6), { f, f2: f * 1.7, dur: 0.05, vol: 0.05 }); }
        break;
      }
      case 'splash': {
        const d = S('sfx', 0.25);
        this.noise(d, T, { type: 'lowpass', f: 3000, f2: 400, dur: 0.55, vol: 0.45 });
        for (let i = 0; i < 8; i++) { const f = r(300, 800); this.tone(d, T + r(0.05, 0.5), { f, f2: f * 2, dur: 0.05, vol: 0.06 }); }
        break;
      }
      case 'bubbles': {
        const d = S('sfx', 0.2);
        for (let i = 0; i < 10; i++) { const f = r(200, 500); this.tone(d, T + r(0, 0.8), { f, f2: f * 2.2, dur: 0.06, vol: 0.07 }); }
        break;
      }
      case 'magic': {
        const d = S('sfx', 0.4);
        [523, 659, 784, 988, 1175, 1568].forEach((f, i) => {
          this.tone(d, T + i * 0.07, { f, dur: 0.6, vol: 0.06 });
          this.tone(d, T + i * 0.07, { f: f * 2.01, dur: 0.3, vol: 0.015 });
        });
        this.noise(d, T, { type: 'highpass', f: 6000, a: 0.3, dur: 1.1, vol: 0.05 });
        this.noise(d, T, { type: 'bandpass', f: 300, f2: 3000, q: 2, a: 0.2, dur: 0.9, vol: 0.08 });
        break;
      }
      case 'portal': {
        const d = S('sfx', 0.5);
        this.tone(d, T, { f: 110, f2: 220, a: 0.2, dur: 0.9, vol: 0.12, type: 'triangle' });
        [784, 988, 1319].forEach((f, i) => this.tone(d, T + 0.1 + i * 0.09, { f, dur: 0.5, vol: 0.05 }));
        this.noise(d, T, { type: 'bandpass', f: 800, f2: 4000, q: 3, a: 0.2, dur: 0.8, vol: 0.06 });
        break;
      }
      case 'success': {
        const d = S('sfx', 0.45);
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.bell(d, T + i * 0.11, f, 0.11));
        break;
      }
      case 'wrong': {
        const d = S('sfx', 0.3);
        this.tone(d, T, { f: 220, f2: 90, dur: 0.7, vol: 0.14, type: 'sawtooth', filter: { type: 'lowpass', f: 900 } });
        this.tone(d, T, { f: 233, f2: 95, dur: 0.7, vol: 0.1, type: 'sawtooth', filter: { type: 'lowpass', f: 900 } });
        this.tone(d, T, { f: 80, f2: 40, dur: 0.4, vol: 0.4 });
        break;
      }
      case 'trapPlace': {
        const d = S('sfx', 0.2);
        this.tone(d, T, { f: 900, dur: 0.05, vol: 0.07, type: 'square' });
        this.noise(d, T, { type: 'bandpass', f: 3000, q: 6, dur: 0.12, vol: 0.2 });
        this.tone(d, T + 0.08, { f: 200, f2: 120, dur: 0.15, vol: 0.25 });
        break;
      }
      case 'trapSnap': {
        const d = S('sfx', 0.3);
        this.noise(d, T, { type: 'highpass', f: 2000, dur: 0.06, vol: 0.5 });
        this.tone(d, T, { f: 1400, dur: 0.5, vol: 0.07, type: 'triangle', vib: 30, vibRate: 40 });
        this.tone(d, T + 0.05, { f: 220, f2: 330, dur: 0.5, vol: 0.15, type: 'triangle', vib: 40, vibRate: 12 });
        break;
      }
      case 'clang': {
        const d = S('sfx', 0.35);
        this.tone(d, T, { f: 620, dur: 0.4, vol: 0.06, type: 'square', filter: { type: 'bandpass', f: 1500, q: 3 } });
        this.tone(d, T, { f: 1530, dur: 0.9, vol: 0.08 });
        this.tone(d, T, { f: 2460, dur: 0.6, vol: 0.04 });
        this.noise(d, T, { type: 'bandpass', f: 2500, dur: 0.1, vol: 0.3 });
        break;
      }
      case 'blade': {
        const d = S('sfx', 0.3);
        this.noise(d, T, { type: 'bandpass', f: 3200, f2: 600, q: 2, dur: 0.35, vol: 0.4 });
        this.tone(d, T + 0.3, { f: 2200, dur: 0.7, vol: 0.06 });
        this.tone(d, T + 0.3, { f: 90, f2: 45, dur: 0.3, vol: 0.45 });
        break;
      }
      case 'gears': {
        const d = S('sfx', 0.2);
        for (let i = 0; i < 14; i++) {
          this.tone(d, T + i * 0.085, { f: 1800, dur: 0.015, vol: 0.05, type: 'square' });
          if (i % 3 === 0) this.tone(d, T + i * 0.085, { f: 120, dur: 0.07, vol: 0.12 });
        }
        break;
      }
      case 'capture': { this.play('whoosh', o); this.play('grunt', o); break; }
      case 'pause': case 'resume': case 'confirm': this.play('select', o); break;
      case 'chefBreath': {
        const d = S('sfx', 0.25);
        this.noise(d, T, { type: 'bandpass', f: 380, q: 1.2, a: 0.35, dur: 0.8, vol: 0.16 });
        this.noise(d, T + 0.95, { type: 'bandpass', f: 280, q: 1.2, a: 0.3, dur: 0.9, vol: 0.13 });
        break;
      }
      case 'sniff': {
        // The chef sniffing the air: three short, breathy pulls.
        const d = S('sfx', 0.3);
        for (let i = 0; i < 3; i++) this.noise(d, T + i * 0.17, { type: 'bandpass', f: 1800, f2: 2600, q: 2, a: 0.03, dur: 0.12, vol: 0.32 });
        break;
      }
      case 'whisper': {
        // Breathy, formant-filtered noise that drifts past in the dark.
        const d = S('amb', 0.6);
        const f0 = r(500, 900);
        this.noise(d, T, { type: 'bandpass', f: f0, f2: f0 * 1.8, q: 6, a: 0.4, dur: 1.4, vol: 0.12 });
        this.noise(d, T + 0.2, { type: 'bandpass', f: f0 * 2.4, f2: f0 * 1.5, q: 8, a: 0.3, dur: 1.1, vol: 0.06 });
        break;
      }
      case 'steam': {
        const d = S('sfx', 0.35);
        this.noise(d, T, { type: 'highpass', f: 2500, f2: 5000, q: 0.7, a: 0.02, dur: 1.6, vol: 0.4 });
        this.noise(d, T, { type: 'lowpass', f: 600, f2: 200, q: 0.7, a: 0.01, dur: 0.6, vol: 0.35 });
        break;
      }
      case 'pop': { const d = S('sfx', 0.15); this.tone(d, T, { f: 400, f2: 1300, dur: 0.07, vol: 0.2 }); break; }
      case 'poof': {
        const d = S('sfx', 0.25);
        this.noise(d, T, { type: 'lowpass', f: 1600, f2: 200, a: 0.01, dur: 0.6, vol: 0.45 });
        break;
      }
      case 'burn': {
        const d = S('sfx', 0.2);
        this.noise(d, T, { type: 'highpass', f: 2000, a: 0.05, dur: 1.1, vol: 0.3 });
        this.play('poof', o);
        break;
      }
      case 'flameBurst': {
        const d = S('sfx', 0.3);
        this.noise(d, T, { type: 'lowpass', f: 1800, f2: 350, a: 0.03, dur: 0.9, vol: 0.55 });
        this.noise(d, T, { type: 'bandpass', f: 200, q: 0.5, a: 0.05, dur: 0.8, vol: 0.4, buf: 'brown' });
        for (let i = 0; i < 12; i++) this.noise(d, T + r(0, 0.8), { type: 'highpass', f: 2500, dur: 0.015, vol: 0.25 });
        break;
      }
      case 'thud': {
        const d = S('sfx', 0.3);
        this.tone(d, T, { f: 90, f2: 40, dur: 0.3, vol: 0.5 });
        this.noise(d, T, { type: 'lowpass', f: 400, dur: 0.1, vol: 0.3 });
        break;
      }
      case 'gong': {
        const d = S('sfx', 0.6);
        this.tone(d, T, { f: 98, dur: 3, vol: 0.25 });
        this.tone(d, T, { f: 98 * 2.41, dur: 2, vol: 0.07 });
        this.tone(d, T, { f: 98 * 3.9, dur: 1.2, vol: 0.03 });
        this.noise(d, T, { type: 'lowpass', f: 500, dur: 0.3, vol: 0.3 });
        break;
      }
      case 'drip': {
        const d = S('amb', 0.6);
        const f = r(1300, 2000);
        this.tone(d, T, { f, f2: f * 1.9, dur: 0.07, vol: 0.12 });
        break;
      }
      case 'groan': {
        const d = S('amb', 0.6);
        this.tone(d, T, { f: 72, f2: 54, a: 0.6, dur: 2.2, vol: 0.06, type: 'sawtooth', filter: { type: 'lowpass', f: 280 } });
        break;
      }
      case 'distantChain': {
        const d = S('amb', 0.8);
        let t = T;
        for (let i = 0; i < 6; i++) { t += r(0.04, 0.09); this.noise(d, t, { type: 'bandpass', f: r(2500, 4500), q: 8, dur: 0.05, vol: 0.05 }); }
        break;
      }
      case 'switch': {
        this.play('lever', o);
        const d = S('sfx', 0.4);
        [659, 988, 1319].forEach((f, i) => this.tone(d, T + 0.15 + i * 0.08, { f, dur: 0.4, vol: 0.06 }));
        break;
      }
      default:
        break;
    }
  }

  // ---------- loops (fire, cauldrons, gears, ambience) ----------
  loop(kind: LoopKind, pos?: Vec, vol = 1, bus: Bus = 'sfx'): LoopHandle | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    const out = ctx.createGain();
    out.gain.value = 0.0001;
    let tail: AudioNode = out;
    let panner: PannerNode | null = null;
    if (pos) { panner = this.panner(pos); out.connect(panner); tail = panner; }
    tail.connect(this.buses[bus]);
    const send = ctx.createGain(); send.gain.value = 0.15; tail.connect(send); send.connect(this.verb);

    const sources: AudioScheduledSourceNode[] = [];
    let onRate: ((v: number) => void) | undefined;
    const bufSrc = (name: string, filter?: [BiquadFilterType, number, number]) => {
      const s = ctx.createBufferSource(); s.buffer = this.buf[name]; s.loop = true;
      let h: AudioNode = s;
      if (filter) { const f = ctx.createBiquadFilter(); f.type = filter[0]; f.frequency.value = filter[1]; f.Q.value = filter[2]; s.connect(f); h = f; }
      h.connect(out); s.start(ctx.currentTime, Math.random() * 2); sources.push(s);
      return { s, h };
    };
    const recorded = (k: string, rate = 1) => {
      const smp = this.samples.get(k);
      if (!smp) return false;
      const s = ctx.createBufferSource(); s.buffer = smp.b; s.loop = true; s.playbackRate.value = rate;
      const g = ctx.createGain(); g.gain.value = smp.gain * 0.8;
      s.connect(g); g.connect(out); s.start(ctx.currentTime, Math.random() * smp.b.duration); sources.push(s);
      return true;
    };
    switch (kind) {
      case 'fire': if (!recorded('cooking/fire_loop', r(0.9, 1.1))) bufSrc('fire'); break;
      case 'bubble': if (!recorded('cooking/bubbles_loop', r(0.85, 1.05))) bufSrc('bubble'); break;
      case 'boil': if (!recorded('cooking/boiling_loop')) bufSrc('bubble'); break;
      case 'sizzle': bufSrc('sizzle'); break;
      case 'gears': bufSrc('gears'); break;
      case 'rumble': bufSrc('brown', ['lowpass', 150, 0.7]); break;
      case 'wind': {
        const { h } = bufSrc('white', ['bandpass', 380, 0.9]);
        const f = h as BiquadFilterNode;
        const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
        const lg = ctx.createGain(); lg.gain.value = 220;
        lfo.connect(lg); lg.connect(f.frequency); lfo.start(); sources.push(lfo);
        break;
      }
      case 'hum': {
        [110, 110.7, 165, 220.4].forEach((f, i) => {
          const o = ctx.createOscillator(); o.frequency.value = f; o.type = i === 2 ? 'triangle' : 'sine';
          const g = ctx.createGain(); g.gain.value = i === 3 ? 0.15 : 0.3;
          o.connect(g); g.connect(out); o.start(); sources.push(o);
        });
        break;
      }
      case 'riser': {
        const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 70;
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 300; f.Q.value = 4;
        const g = ctx.createGain(); g.gain.value = 0.25;
        o.connect(f); f.connect(g); g.connect(out); o.start(); sources.push(o);
        const n = bufSrc('fire');
        onRate = (v: number) => {
          const t = ctx.currentTime;
          o.frequency.setTargetAtTime(70 + v * 260, t, 0.05);
          f.frequency.setTargetAtTime(300 + v * 2400, t, 0.05);
          n.s.playbackRate.setTargetAtTime(0.8 + v * 0.9, t, 0.05);
        };
        break;
      }
    }
    const h = new LoopHandle(ctx, out, sources, panner, onRate);
    h.setVol(vol, 0.5);
    return h;
  }

  // Ambience bed + random distant events (drips, chains, groans).
  startAmbience(kind: 'dungeon' | 'kitchen' | 'final' | null) {
    this.ambLoops.forEach((l) => l.stop(1));
    this.ambLoops = [];
    this.ambKind = kind;
    if (!kind || !this.ctx) return;
    const bed = this.ambienceBed(kind === 'final' ? 'ambience/dark_cavern' : 'ambience/dungeon_ambience', kind === 'kitchen' ? 0.4 : 0.75);
    const a = this.loop('rumble', undefined, bed ? 0.25 : 0.55, 'amb');
    const b = this.loop('wind', undefined, kind === 'kitchen' ? 0.04 : 0.06, 'amb');
    const c = kind === 'kitchen' ? this.loop('boil', undefined, 0.22, 'amb') : null;
    [bed, a, b, c].forEach((l) => l && this.ambLoops.push(l));
  }

  // A non-positional looping recording on the ambience bus (stone dungeon room tone).
  private ambienceBed(k: string, vol: number): LoopHandle | null {
    const smp = this.samples.get(k);
    const ctx = this.ctx;
    if (!smp || !ctx) return null;
    const out = ctx.createGain(); out.gain.value = 0.0001; out.connect(this.buses.amb);
    const s = ctx.createBufferSource(); s.buffer = smp.b; s.loop = true;
    const g = ctx.createGain(); g.gain.value = smp.gain;
    s.connect(g); g.connect(out); s.start(ctx.currentTime, Math.random() * smp.b.duration);
    const h = new LoopHandle(ctx, out, [s], null);
    h.setVol(vol, 1.5);
    return h;
  }

  update(dt: number) {
    if (!this.ctx || !this.ambKind) return;
    this.ambTimer -= dt;
    if (this.ambTimer > 0) return;
    this.ambTimer = r(1.8, 5.5);
    const L = this.listener;
    const pos = { x: L.x + r(-12, 12), y: 3, z: L.z + r(-10, 6) };
    const roll = Math.random();
    if (roll < 0.55) this.play('drip', { pos });
    else if (roll < 0.75) this.play('distantChain', { pos });
    else if (roll < 0.9) this.play('groan', { pos });
    else if (this.ambKind === 'kitchen') this.play('bubbles', { pos, vol: 0.4 });
    else this.play('drip', { pos });
  }

  // ---------- generated sample buffers ----------
  private makeBuffers() {
    const ctx = this.ctx!;
    const sr = ctx.sampleRate;
    // Builds a seamlessly looping buffer by cross-fading the tail into the head.
    const mk = (sec: number, fill: (d: Float32Array) => void) => {
      const n = Math.floor(sec * sr), F = Math.floor(0.06 * sr);
      const tmp = new Float32Array(n + F);
      fill(tmp);
      for (let i = 0; i < F; i++) { const k = i / F; tmp[i] = tmp[i] * k + tmp[n + i] * (1 - k); }
      const b = ctx.createBuffer(1, n, sr);
      b.getChannelData(0).set(tmp.subarray(0, n));
      return b;
    };
    const burst = (d: Float32Array, at: number, len: number, amp: number) => {
      for (let j = 0; j < len && at + j < d.length; j++) d[at + j] += (Math.random() * 2 - 1) * amp * Math.exp(-j / (len * 0.3));
    };
    this.buf.white = mk(2, (d) => { for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; });
    this.buf.brown = mk(4, (d) => {
      let last = 0;
      for (let i = 0; i < d.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
    });
    this.buf.fire = mk(4, (d) => {
      let last = 0;
      for (let i = 0; i < d.length; i++) { last = (last + 0.03 * (Math.random() * 2 - 1)) / 1.03; d[i] = last * 1.2; }
      let t = 0;
      while (t < d.length) {
        t += Math.floor(-Math.log(1 - Math.random()) * (sr / 28));
        const big = Math.random() < 0.08;
        burst(d, t, Math.floor(r(0.002, big ? 0.03 : 0.01) * sr), Math.pow(r(0.2, 0.9), 2) * (big ? 1.4 : 0.8));
      }
    });
    this.buf.bubble = mk(4, (d) => {
      let t = 0;
      while (t < d.length) {
        t += Math.floor(-Math.log(1 - Math.random()) * (sr / 9));
        const f0 = r(160, 420), len = Math.floor(r(0.03, 0.08) * sr), amp = r(0.15, 0.45);
        let ph = 0;
        for (let j = 0; j < len && t + j < d.length; j++) {
          ph += (2 * Math.PI * f0 * (1 + 1.6 * j / len)) / sr;
          d[t + j] += Math.sin(ph) * Math.sin((Math.PI * j) / len) * amp;
        }
      }
    });
    this.buf.sizzle = mk(3, (d) => {
      let prev = 0, amp = 0.6;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        if (i % 300 === 0) amp = r(0.35, 0.8);
        d[i] = (w - prev) * 0.25 * amp; prev = w;
      }
      for (let k = 0; k < 120; k++) burst(d, Math.floor(Math.random() * d.length), Math.floor(0.003 * sr), r(0.2, 0.6));
    });
    this.buf.gears = mk(1.6, (d) => {
      for (let k = 0; k < 16; k++) {
        const at = Math.floor(k * 0.1 * sr);
        for (let j = 0; j < 0.012 * sr; j++) d[at + j] += Math.sin((2 * Math.PI * 2400 * j) / sr) * Math.exp(-j / (0.003 * sr)) * 0.35;
        if (k % 4 === 0) for (let j = 0; j < 0.05 * sr; j++) d[at + j] += Math.sin((2 * Math.PI * 140 * j) / sr) * Math.exp(-j / (0.012 * sr)) * 0.4;
      }
    });
  }

  private impulse(sec: number, decay: number) {
    const ctx = this.ctx!;
    const n = Math.floor(sec * ctx.sampleRate);
    const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay) * 0.5;
    }
    return b;
  }
}
