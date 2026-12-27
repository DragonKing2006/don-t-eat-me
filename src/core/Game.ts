import * as THREE from 'three';
import { Assets } from './Assets';
import { Input } from './Input';
import { SettingsManager } from './Settings';
import { AudioManager } from '../audio/AudioManager';
import { UI } from '../ui/UI';
import { MenuScene } from '../ui/MenuScene';
import { GraphicsManager } from '../graphics/GraphicsManager';
import { loadParticleAtlas } from '../systems/Particles';
import { EscapeMode } from '../modes/EscapeMode';
import { CatchMode } from '../modes/CatchMode';
import { OnlineMode } from '../modes/OnlineMode';
import { HorrorMode } from '../modes/HorrorMode';
import { Net } from '../net/Net';
import type { ServerMsg } from '../shared/rules.ts';
import { usePotatoModel } from '../characters/Potato';
import { useChefModel } from '../characters/Chef';
import type { GameMode, ModeCtx, Result } from '../modes/Mode';

// Central state machine: loading → splash → menu ⇄ playing ⇄ paused → result.
type State = 'loading' | 'splash' | 'menu' | 'playing' | 'paused' | 'result' | 'transition';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Game {
  private settings = new SettingsManager();
  private gfx: GraphicsManager;
  private renderer: THREE.WebGLRenderer;
  private input = new Input();
  private audio = new AudioManager(this.settings.data);
  private ui = new UI(this.audio, this.settings);
  private assets = new Assets();
  private menuScene: MenuScene | null = null;
  private mode: GameMode | null = null;
  private modeKind: { kind: 'escape' } | { kind: 'catch'; vsAI: boolean } | { kind: 'online' } | { kind: 'horror' } | null = null;
  private net: Net | null = null;
  private state: State = 'loading';
  private settingsFrom: 'menu' | 'pause' = 'menu';
  private timeScale = 1;
  private slowLeft = 0;
  private last = performance.now();
  private ctx: ModeCtx;

  constructor(host: HTMLElement) {
    this.gfx = new GraphicsManager(host, this.settings);
    this.renderer = this.gfx.renderer;
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute('aria-label', 'DUNGEON BREAK game view');

    this.ctx = {
      assets: this.assets, audio: this.audio, input: this.input, ui: this.ui, settings: this.settings,
      slowmo: (scale, sec) => { this.timeScale = scale; this.slowLeft = sec; },
      end: (r) => this.onEnd(r),
    };

    this.settings.onChange((s) => {
      this.audio.apply(s);
      if (this.mode) this.mode.cam.shakeEnabled = s.shake;
    });
    this.ui.onAction = (a) => this.action(a);
    document.getElementById('s-splash')!.addEventListener('click', () => this.action('start'));

    window.addEventListener('resize', () => this.resize());
    document.addEventListener('fullscreenchange', () => this.resize());
    window.addEventListener('blur', () => this.autoPause());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.autoPause(); });
    this.resize();
  }

  async start() {
    this.ui.show('loading');
    requestAnimationFrame(this.frame);
    loadParticleAtlas();
    await this.loadFonts();
    this.ui.setLoad(0.1, 'Digging the dungeon...');
    await this.assets.loadAll((k) => this.ui.setLoad(0.1 + k * 0.7));
    this.ui.setLoad(0.8, 'Tuning the dungeon...');
    await this.audio.prefetch((k) => this.ui.setLoad(0.8 + k * 0.15));
    // Characters: the Pixor potato body and the rigged Poly Molly chef (procedural fallbacks if either failed).
    usePotatoModel(this.assets.has('potato_model') ? this.assets.clone('potato_model') : null);
    useChefModel(this.assets.has('chef_model') ? { make: () => this.assets.skinned('chef_model'), clips: this.assets.clips.get('chef_model') ?? [] } : null);
    this.ui.setLoad(1, 'Lighting the torches...');
    this.menuScene = new MenuScene(this.assets, this.aspect);
    await this.warm(this.menuScene);
    await wait(250);
    this.state = 'splash';
    this.ui.show('splash');
  }

  // Fonts are needed before any canvas text (riddle plaques) is drawn.
  private async loadFonts() {
    const faces = [
      new FontFace('Cinzel', 'url(./assets/fonts/Cinzel.ttf)', { weight: '400 900' }),
      new FontFace('MedievalSharp', 'url(./assets/fonts/MedievalSharp.ttf)'),
    ];
    await Promise.all(faces.map(async (f) => {
      try { document.fonts.add(await f.load()); } catch { console.warn('Font failed to load:', f.family); }
    }));
  }

  private get aspect() { return window.innerWidth / Math.max(1, window.innerHeight); }

  private resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.gfx.resize();
    for (const m of [this.mode, this.menuScene]) {
      if (!m) continue;
      m.cam.camera.aspect = w / Math.max(1, h);
      m.cam.camera.updateProjectionMatrix();
    }
  }

  // ---------- menu actions ----------
  private action(a: string) {
    switch (a) {
      case 'start':
        if (this.state !== 'splash') return;
        this.audio.init();
        this.audio.apply(this.settings.data);
        this.audio.music?.start('menu');
        this.audio.play('gong');
        this.state = 'menu';
        this.ui.show('menu');
        // Reloaded mid-match? Rejoin the same seat (the server keeps it for 20 s).
        if (sessionStorage.getItem('db_room')) { this.netUp().connect(); this.ui.show('online'); }
        return;
      case 'single': return void this.launch({ kind: 'escape' });
      case 'multi': return this.ui.show('multi');
      case 'online': this.netUp().connect(); return this.ui.show('online');
      case 'create': return this.net?.send({ t: 'create' });
      case 'join': if (this.ui.joinCode.length === 4) this.net?.send({ t: 'join', code: this.ui.joinCode }); else this.ui.toast('ENTER THE 4-LETTER ROOM CODE', 'bad'); return;
      case 'ready': return this.net?.send({ t: 'ready', v: !this.ui.lobbyReady });
      case 'startmatch': return this.net?.send({ t: 'start' });
      case 'leaveroom': this.net?.send({ t: 'leave' }); return this.ui.show('online');
      case 'lobby': return void this.toLobby();
      case 'horror': return this.ui.show('horror');
      case 'horrorgo': return void this.launch({ kind: 'horror' });
      case 'local': return void this.launch({ kind: 'catch', vsAI: false });
      case 'ai': return void this.launch({ kind: 'catch', vsAI: true });
      case 'howto': return this.ui.show('howto');
      case 'credits': return this.ui.show('credits');
      case 'settings':
        this.settingsFrom = this.state === 'paused' ? 'pause' : 'menu';
        return this.ui.show('settings');
      case 'back':
        if (this.ui.screen === 'online') { this.net?.close(); sessionStorage.removeItem('db_room'); }
        return this.ui.show(this.state === 'paused' && this.settingsFrom === 'pause' ? 'pause' : 'menu');
      case 'fullscreen': return this.toggleFullscreen();
      case 'resume': return this.resume();
      case 'restart': return void this.launch(this.modeKind!);
      case 'menu': return void this.toMenu();
      case 'next': case 'same': case 'rematch': return void this.nextRound(a);
    }
  }

  // ---------- Potato Hunt networking ----------
  private netUp() {
    if (this.net) return this.net;
    const n = this.net = new Net();
    n.onStatus = (st, detail) => {
      this.ui.netStatus(st, detail, n.url);
      if (st === 'offline' && detail && this.mode instanceof OnlineMode) { this.ui.toast(detail, 'bad'); void this.toMenu(); }
    };
    n.onMsg = (m) => this.netMsg(m);
    this.ui.netStatus(n.status, undefined, n.url);
    return n;
  }

  private netMsg(m: ServerMsg) {
    const online = this.mode instanceof OnlineMode ? this.mode : null;
    switch (m.t) {
      case 'lobby':
        sessionStorage.setItem('db_room', m.code);
        this.ui.lobby(m);
        if (!online && (this.ui.screen === 'online' || this.ui.screen === 'lobby')) this.ui.show('lobby');
        return;
      case 'welcome':
        if (!m.resumed && sessionStorage.getItem('db_room')) { sessionStorage.removeItem('db_room'); this.ui.toast('YOUR SEAT WAS GIVEN UP AFTER 20 SECONDS AWAY. JOIN AGAIN!', 'bad'); }
        return;
      case 'left': sessionStorage.removeItem('db_room'); if (!online) this.ui.show('online'); return;
      case 'error': this.ui.toast(m.msg, 'bad'); this.audio.play('error'); return;
      case 'round':
        if (online) { online.onMsg(m); this.state = 'playing'; return; }
        return void this.launchOnline(m);
      default: online?.onMsg(m);
    }
  }

  private async launchOnline(first: Extract<ServerMsg, { t: 'round' }>) {
    if (this.state === 'transition') { setTimeout(() => this.netMsg(first), 300); return; }
    await this.fadeThrough(() => {
      this.disposeMode();
      this.ui.show(null);
      this.modeKind = { kind: 'online' };
      this.mode = new OnlineMode(this.ctx, this.net!, first);
      this.mode.cam.shakeEnabled = this.settings.data.shake;
      this.resize();
      this.state = 'playing';
      this.input.endFrame();
      this.renderer.domElement.focus();
    });
  }

  private async toLobby() {
    await this.fadeThrough(() => {
      this.disposeMode();
      this.modeKind = null;
      this.audio.music?.start('menu');
      this.state = 'menu';
      this.ui.show(this.net?.status === 'online' ? 'lobby' : 'online');
    });
  }

  private toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => this.ui.toast('FULLSCREEN NOT ALLOWED HERE', 'bad'));
  }

  private async fadeThrough(work: () => void) {
    this.state = 'transition';
    this.ui.fade(true);
    await wait(460);
    work();
    await this.warm(this.mode ?? this.menuScene);
    await wait(60);
    this.ui.fade(false);
  }

  private loading = false;
  private async warm(view: GameMode | null) {
    if (!view) return;
    this.loading = true;
    try { await this.gfx.warm(view.scene, view.cam.camera); } finally { this.loading = false; this.last = performance.now(); }
  }

  private disposeMode() {
    if (!this.mode) return;
    this.mode.dispose();
    this.mode = null;
    this.ui.showHud(null);
    this.audio.setPaused(false);
  }

  private async launch(kind: NonNullable<Game['modeKind']>) {
    if (this.state === 'transition') return;
    await this.fadeThrough(() => {
      this.disposeMode();
      this.ui.show(null);
      this.timeScale = 1; this.slowLeft = 0;
      if (this.audio.music) this.audio.music.intensity = 0;
      this.modeKind = kind;
      this.mode = kind.kind === 'catch' ? new CatchMode(this.ctx, kind.vsAI) : kind.kind === 'horror' ? new HorrorMode(this.ctx) : new EscapeMode(this.ctx);
      this.mode.cam.shakeEnabled = this.settings.data.shake;
      this.resize();
      this.state = 'playing';
      this.input.endFrame();
      this.renderer.domElement.focus();
    });
  }

  private async toMenu() {
    if (this.state === 'transition') return;
    if (this.modeKind?.kind === 'online') { this.net?.send({ t: 'leave' }); this.net?.close(); sessionStorage.removeItem('db_room'); }
    await this.fadeThrough(() => {
      this.disposeMode();
      this.modeKind = null;
      this.timeScale = 1;
      this.audio.music?.start('menu');
      this.state = 'menu';
      this.ui.show('menu');
    });
  }

  private async nextRound(a: 'next' | 'same' | 'rematch') {
    const m = this.mode;
    if (!(m instanceof CatchMode)) return;
    await this.fadeThrough(() => {
      if (a === 'rematch') m.resetMatch();
      if (a === 'next' || a === 'rematch') m.swapRoles();
      this.ui.show(null);
      this.timeScale = 1;
      m.startRound();
      this.state = 'playing';
    });
  }

  private onEnd(r: Result) {
    this.state = 'result';
    this.timeScale = 1; this.slowLeft = 0;
    let buttons: [string, string][];
    if (r.mode === 'online') buttons = r.matchOver ? [['lobby', 'BACK TO LOBBY'], ['menu', 'MAIN MENU']] : [];
    else if (r.mode === 'escape' || r.mode === 'horror') buttons = [['restart', 'TRY AGAIN (R)'], ['menu', 'MAIN MENU']];
    else if (r.matchOver) buttons = [['rematch', 'REMATCH'], ['menu', 'MAIN MENU']];
    else if ((this.mode as CatchMode).vsAI) buttons = [['same', 'NEXT ROUND'], ['menu', 'MAIN MENU']];
    else buttons = [['next', 'NEXT ROUND · SWAP ROLES'], ['same', 'NEXT ROUND · SAME ROLES'], ['menu', 'MAIN MENU']];
    this.ui.result(r, buttons);
  }

  // ---------- pause ----------
  private pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.audio.setPaused(true);
    this.audio.play('pause');
    this.ui.show('pause');
  }

  private resume() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.audio.setPaused(false);
    this.audio.play('resume');
    this.ui.show(null);
    this.input.consume('Escape'); // the key that resumed must not pause again this frame
    this.last = performance.now();
  }

  private autoPause() { if (this.state === 'playing' && this.modeKind?.kind !== 'online') this.pause(); }

  // ---------- loop ----------
  private frame = (now: number) => {
    requestAnimationFrame(this.frame);
    const gap = (now - this.last) / 1000, real = Math.min(0.05, gap);
    this.last = now;
    this.tick(real);
    if (gap < 0.5) this.gfx.pace(gap);      // longer gaps are a hidden tab or a loading hitch, not a slow GPU
  };

  // One simulation + render step. Public so dev play-tests can step frames deterministically.
  tick(real: number) {
    if (this.loading) return;
    const input = this.input;

    if (this.slowLeft > 0) { this.slowLeft -= real; if (this.slowLeft <= 0) this.timeScale = 1; }

    let view: GameMode | null = this.mode ?? this.menuScene;
    if (this.mode instanceof OnlineMode && this.state !== 'transition') {
      // An online match never stops: pause and results are overlays.
      this.mode.inputEnabled = this.state === 'playing';
      this.mode.update(real);
      if (this.state === 'playing' && input.hit('Escape')) this.pause();
    } else if (this.state === 'playing' && this.mode) {
      this.mode.update(real * this.timeScale);
      // Puzzles consume Escape while a dialog is open; otherwise it pauses.
      if (input.hit('Escape')) this.pause();
    } else if (this.state === 'paused') {
      if (input.hit('KeyR')) this.action('restart'); // Esc to resume is handled by the pause menu
    } else if (this.state === 'result') {
      if (input.hit('KeyR') && (this.modeKind?.kind === 'escape' || this.modeKind?.kind === 'horror')) this.action('restart');
    } else if (!this.mode && this.menuScene) {
      this.menuScene.update(real);
      view = this.menuScene;
    }

    this.audio.update(real);
    input.endFrame();
    if (!view) { this.renderer.setClearColor(0x0a0a12); this.renderer.clear(); return; }
    this.gfx.render(view.scene, view.cam.camera, view.fx, this.state === 'paused' ? 0 : real);
  }
}
