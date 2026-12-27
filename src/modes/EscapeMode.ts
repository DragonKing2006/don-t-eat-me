import * as THREE from 'three';
import type { GameMode, ModeCtx } from './Mode';
import { CameraController } from '../systems/CameraController';
import { CollisionWorld } from '../systems/Collision';
import { Particles, FX } from '../systems/Particles';
import { Tweens, damp, clamp } from '../utils/tween';
import { Potato } from '../characters/Potato';
import { Chef } from '../characters/Chef';
import { dressRoom } from '../levels/Dressing';
import { buildRoom, type Room } from '../levels/RoomBuilder';
import { ROOMS, START_TIME, roomZ, OPENING_LINES } from '../config/rooms';
import { PAL, STATE_LABEL } from '../config/palette';
import type { IPuzzle, Interactable, PuzzleEnv, FailKind } from '../puzzles/Puzzle';
import { LeverPuzzle } from '../puzzles/LeverPuzzle';
import { PeelPuzzle } from '../puzzles/PeelPuzzle';
import { RoastPuzzle } from '../puzzles/RoastPuzzle';
import { FryPuzzle } from '../puzzles/FryPuzzle';
import { SlicePuzzle } from '../puzzles/SlicePuzzle';
import { FinalPuzzle } from '../puzzles/FinalPuzzle';
import { disposeTree } from '../core/Assets';
import { Q } from '../graphics/QualityManager';
import { SceneFX } from '../graphics/SceneFX';
import { HALF_D, HALF_W } from '../levels/RoomBuilder';

// ESCAPE THE DUNGEON — single player.
// Owns the shared countdown, the ONE-ACTION-PER-ROOM rule (enforced here, centrally, so no puzzle
// can grant a second irreversible action), room transitions, lighting and the chef cutscenes.

type Phase = 'intro' | 'play' | 'confirm' | 'cutscene' | 'over';

const FAIL_SUB: Record<FailKind, string> = {
  burn: 'Tonight\'s special: charcoal potato.',
  mash: 'The chef will be serving purée.',
  chop: 'It missed you. Your nerves did not survive.',
  poison: 'It was gold. It was pretty. It was poison.',
  boil: 'Water was never the answer.',
  raw: 'The seal wanted perfection. You brought a raw potato.',
  uneven: 'Two unequal halves. The scale never forgives.',
  chef: 'The chef got his legendary ingredient.',
  timeout: 'The clock ran out. The chef did not.',
};

const MAX_SPEED = 5.4;

export class EscapeMode implements GameMode {
  readonly scene = new THREE.Scene();
  readonly cam: CameraController;
  private world = new CollisionWorld();
  private particles = new Particles();
  private tw = new Tweens();
  private potato = new Potato();
  private chef = new Chef();
  private rooms: Room[] = [];
  private wallEye = new THREE.Vector3();
  private envs: PuzzleEnv[] = [];
  private phase: Phase = 'intro';
  private current = 0;
  private lightRoom = -1;
  private time = START_TIME;
  private vel = new THREE.Vector3();
  private near: Interactable | null = null;
  private confirming: Interactable | null = null;
  private focusPt: THREE.Vector3 | null = null;
  private focusH = 8;
  private stepDist = 0;
  private lastSecond = START_TIME;
  private portalUsed = new Set<number>();
  private decisions = 0;
  private cleared = 0;
  private t = 0;
  private ambient: THREE.AmbientLight;
  private hemi: THREE.HemisphereLight;
  private key: THREE.DirectionalLight;
  private pool: THREE.PointLight[] = [];
  private poolBase: number[] = [];

  constructor(private ctx: ModeCtx) {
    this.cam = new CameraController(innerWidth / innerHeight);
    this.cam.height = 11; this.cam.back = 9.5;
    this.scene.background = new THREE.Color(PAL.dark);
    this.scene.fog = new THREE.Fog(PAL.dark, 20, 46);
    this.scene.add(this.particles.group);

    this.ambient = new THREE.AmbientLight(0xffffff, 0.8);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x111111, 0.5);
    this.key = new THREE.DirectionalLight(0xffffff, 0.7);
    this.key.castShadow = Q.p.shadow > 0;
    this.key.shadow.mapSize.setScalar(Q.p.shadow || 1024);
    const sc = this.key.shadow.camera;
    sc.left = -16; sc.right = 16; sc.top = 16; sc.bottom = -16; sc.near = 1; sc.far = 50;
    this.key.shadow.bias = -0.0008;
    this.key.shadow.normalBias = 0.03;
    this.scene.add(this.ambient, this.hemi, this.key, this.key.target);
    for (let i = 0; i < 5; i++) {
      const l = new THREE.PointLight(0xffa45c, 20, 16, 1.7);
      this.pool.push(l); this.poolBase.push(20);
      this.scene.add(l);
    }

    const puzzles: IPuzzle[] = [new LeverPuzzle(), new PeelPuzzle(), new RoastPuzzle(), new FryPuzzle(), new SlicePuzzle(), new FinalPuzzle()];
    const benv = { assets: ctx.assets, world: this.world, particles: this.particles, audio: ctx.audio, scene: this.scene };
    puzzles.forEach((pz, i) => {
      const room = buildRoom(benv, i, pz);
      this.rooms.push(room);
      const env = this.makeEnv(room);
      this.envs.push(env);
      pz.build(env);
      dressRoom(env, i);
    });

    this.scene.add(this.potato.root, this.chef.root);
    this.fx = new SceneFX(this.scene, { mood: 'prison', world: this.world, particles: this.particles, audio: ctx.audio, sun: this.key });
    this.dress();
    this.chef.root.visible = false;
    this.chef.onStep = () => this.ctx.audio.play('chefStep', { pos: { x: this.chef.position.x, y: 0.5, z: this.chef.position.z } });
    this.potato.position.set(0, 0, roomZ(0) + 4.4);
    this.potato.faceTowards(0, roomZ(0), true);
    this.cam.target.copy(this.potato.position);
    this.cam.shakeEnabled = ctx.settings.data.shake;
    this.cam.snap();
    this.applyLighting(0, true);
    this.setVisibleRooms();

    ctx.ui.showHud('escape');
    ctx.ui.setRoom(1, ROOMS.length);
    ctx.ui.setAction(1, 1);
    ctx.ui.setPotatoState(STATE_LABEL.raw, 'raw');
    ctx.ui.setTime(START_TIME);
    ctx.ui.setObjective('Wake up...');
    ctx.audio.startAmbience('dungeon');
    void this.intro();
  }

  readonly fx: SceneFX;

  // Per-room atmosphere: fog lights, damp stone, wall clutter, corridor drapes, webs and breakable ornaments.
  // Clue and interaction spots stay dry and clear.
  private dress() {
    const fx = this.fx, avoid: { x: number; z: number; r: number }[] = [], edges: { x: number; z: number; nx: number; nz: number; len: number }[] = [], wet: { x: number; z: number; w: number; d: number }[] = [];
    this.rooms.forEach((room, i) => {
      const cz = room.cz, on = () => room.group.visible;
      for (const it of room.puzzle.interactables) avoid.push({ x: it.x, z: it.z, r: it.inside ? 3.4 : 1.2 });
      room.torches.forEach((t) => fx.light(t.flame, room.def.theme.torch, room.def.theme.torchI, on));
      const acc = room.accent; if (acc) fx.light(new THREE.Vector3(acc.x, acc.y, acc.z), acc.color, acc.i * 0.7, on);
      fx.watch(room.exit); if (room.entrance) fx.watch(room.entrance);
      const n = cz - HALF_D + 0.5, w = HALF_W - 0.5;
      edges.push({ x: -5.8, z: n, nx: 0, nz: 1, len: 7.2 }, { x: 5.8, z: n, nx: 0, nz: 1, len: 7.2 }, { x: -w, z: cz, nx: 1, nz: 0, len: 15 }, { x: w, z: cz, nx: -1, nz: 0, len: 15 }, { x: -2, z: cz - 10, nx: 1, nz: 0, len: 4 }, { x: 2, z: cz - 10, nx: -1, nz: 0, len: 4 });
      // No water in the kitchens and furnaces: there it is part of the riddles.
      if (i === 0 || i >= 4) wet.push({ x: 0, z: cz, w: 18.8, d: 14.8 });
      if (i < this.rooms.length - 1) wet.push({ x: 0, z: cz - 10, w: 3.9, d: 3.9 });
      for (const s of [-1, 1]) {
        fx.curtain(s * 9.1, 3.7, cz - 7.1, s < 0 ? Math.PI / 4 : Math.PI * 0.75, 1.6, 1.5, 0, 'web');
        if (i > 0) fx.curtain(s * 1.45, 3.35, cz + HALF_D + 0.95, 0, 0.95, 2.3, room.def.theme.accent);   // torn drapes the potato brushes past
      }
      const kitchen = i === 1 || i === 3;
      for (const [x, z] of [[-9, -7], [9, -7.05], [9, 7], [-9, 7]] as const) if (!avoid.some((a) => Math.hypot(a.x - x, a.z - cz - z) < 1.9)) fx.prop(kitchen ? 'crate' : x * z > 0 ? 'pot' : 'rock', x, cz + z, 0.95, x + z);
      if (room.portal) { const y = 1.85, z = cz - 10; for (const a of [0.6, 2.4, 4.1]) fx.bolts.arc(new THREE.Vector3(Math.cos(a) * 1.7, y + Math.sin(a) * 1.7, z), new THREE.Vector3(Math.cos(a + 1.5) * 1.7, y + Math.sin(a + 1.5) * 1.7, z), 1.7, { color: PAL.cyan, width: 0.022, light: 4, branches: 1 }, () => on() && this.potato.position.z < cz + 4 && this.potato.position.z > cz - 14); }
    });
    fx.scatter(edges, 2024, avoid);
    fx.addWater(wet, avoid, undefined, 0, [{ x: -6.2, z: roomZ(0) + 3.2, r: 1 }]);   // the puddle under the dripping ceiling
    fx.ground.addBox(0, roomZ(4) - 2.5, 5.8, 2, 0.35);            // the cutting slab
    fx.track(this.potato, 'potato'); fx.track(this.chef, 'chef'); fx.hang(this.scene);
  }

  // ---------- PuzzleEnv implementation (one per room) ----------
  private makeEnv(room: Room): PuzzleEnv {
    const self = this;
    return {
      room, scene: this.scene, assets: this.ctx.assets, world: this.world, particles: this.particles, audio: this.ctx.audio,
      potato: this.potato, chef: this.chef, cam: this.cam, input: this.ctx.input, tw: this.tw, ui: this.ctx.ui,
      get fx() { return self.fx; },
      wait: (s) => this.tw.wait(s),
      moveTo: (x, z, speed) => this.moveTo(x, z, speed),
      focus: (x, z, h = 8) => { self.focusPt = new THREE.Vector3(x, 0.5, z); self.focusH = h; },
      unfocus: () => { self.focusPt = null; },
      succeed: (toast) => this.succeed(room, toast),
      fail: (kind, msg) => this.fail(kind, msg),
      chefCapture: (msg) => this.chefCapture(msg),
      victory: () => this.victory(),
      slowmo: (s, sec) => this.ctx.slowmo(s, sec),
    };
  }

  private async intro() {
    const ui = this.ctx.ui;
    this.phase = 'intro';
    this.potato.pose = 'faint';
    this.potato.setExpression('sleep');
    this.focusPt = new THREE.Vector3(0, 0.5, roomZ(0) + 4.4);
    this.focusH = 5.5;
    this.ctx.audio.music?.start('menu');
    const laugh = this.tw.wait(3.4).then(() => this.phase === 'intro' && this.ctx.audio.play('chefLaugh', { pos: { x: 0, y: 2, z: roomZ(0) - 16 }, vol: 0.6 }));
    await ui.opening(OPENING_LINES);
    void laugh;
    this.potato.pose = 'idle';
    this.potato.setExpression('shock');
    this.potato.impulse(0.6);
    this.ctx.audio.play('squeak');
    this.focusPt = null;
    this.ctx.audio.music?.start('game');
    ui.riddleCard(1, ROOMS[0].title, ROOMS[0].place, ROOMS[0].riddle);
    ui.setObjective(ROOMS[0].objective);
    this.rooms[0].puzzle.enter?.(this.envs[0]);
    await this.tw.wait(0.6);
    this.potato.setExpression('determined');
    this.phase = 'play';
    ui.toast('ONE ACTION PER ROOM. CHOOSE WISELY.', 'hint');
  }

  // Walks the potato in a straight line (cutscene movement, no collision).
  private moveTo(x: number, z: number, speed = 4.5): Promise<void> {
    const p = this.potato;
    const sx = p.position.x, sz = p.position.z;
    const d = Math.hypot(x - sx, z - sz);
    if (d < 0.05) return Promise.resolve();
    p.faceTowards(x, z, false);
    p.facing = Math.atan2(x - sx, z - sz);
    let travelled = 0;
    return this.tw.to(d / speed, (k) => {
      p.position.x = sx + (x - sx) * k;
      p.position.z = sz + (z - sz) * k;
      p.speed01 = k < 1 ? speed / MAX_SPEED : 0;
      p.pose = k < 1 ? 'run' : 'idle';
      const now = d * k;
      if (now - travelled > 0.6) { travelled = now; this.footstep(); }
    }, (t) => t).then(() => { p.speed01 = 0; p.pose = 'idle'; });
  }

  private footstep() {
    const p = this.potato.position;
    this.ctx.audio.play('step', { pos: { x: p.x, y: 0.2, z: p.z } });
    this.particles.emit(FX.dust(p.x, 0.1, p.z, 2));
  }

  // ---------- frame update ----------
  update(dt: number) {
    this.t += dt;
    const input = this.ctx.input;
    const ui = this.ctx.ui;
    this.tw.update(dt);
    this.particles.update(dt);
    for (const r of this.rooms) { r.exit.update(dt); r.entrance?.update(dt); }
    for (let i = Math.max(0, this.current - 1); i <= Math.min(this.rooms.length - 1, this.current + 1); i++) this.rooms[i].puzzle.update(dt, this.envs[i]);

    if (this.phase === 'intro' && input.hitAny('Enter', 'Space', 'Escape')) { input.consume('Escape'); ui.skipOpening(); }

    const room = this.rooms[this.current];
    if (this.phase === 'play') this.control(dt, room);
    else this.vel.multiplyScalar(0.8);

    if (this.phase === 'play') this.interact(room);
    else if (this.phase === 'confirm') {
      if (input.hit('Enter')) this.commit();
      else if (input.hitAny('Escape', 'KeyE', 'Backspace')) { input.consume('Escape'); this.cancelConfirm(); }
    }

    if (this.phase === 'play' || this.phase === 'confirm') this.tickTimer(dt);
    this.transitions();

    this.potato.update(dt);
    if (this.chef.root.visible) this.chef.update(dt);

    // Camera.
    const p = this.potato.position;
    if (this.focusPt) { this.cam.target.copy(this.focusPt); this.cam.height = this.focusH; this.cam.back = this.focusH * 0.85; }
    else { this.cam.target.set(p.x, 0.5, p.z - 1.2); this.cam.height = 11; this.cam.back = 9.5; }
    this.fx.dofTarget = this.focusPt && this.phase !== 'play' ? this.focusPt : null;
    this.fx.threat = this.time < 30 && this.phase === 'play' ? 0.5 : 0; this.cam.chase = this.fx.threat;
    this.cam.update(dt);
    this.fx.update(dt, p);

    this.fadeWalls(dt);
    this.flicker();
    this.key.position.set(p.x + 6, 16, p.z + 9);
    this.key.target.position.set(p.x, 0, p.z);
    this.ctx.audio.setListener({ x: p.x, y: 0, z: p.z });
    this.ctx.audio.update(dt);
  }

  private control(dt: number, room: Room) {
    const input = this.ctx.input;
    const a = input.axis('KeyW', 'KeyS', 'KeyA', 'KeyD');
    const b = input.axis('ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight');
    let ix = a.x + b.x, iz = a.z + b.z;
    const il = Math.hypot(ix, iz);
    if (il > 1) { ix /= il; iz /= il; }
    const p = this.potato.position;
    const mul = room.puzzle.speedMul?.(p.x, p.z) ?? 1;
    const max = MAX_SPEED * mul;
    const rate = il > 0 ? 14 : 18;
    this.vel.x = damp(this.vel.x, ix * max, rate, dt);
    this.vel.z = damp(this.vel.z, iz * max, rate, dt);
    const sp = Math.hypot(this.vel.x, this.vel.z);
    const pos = { x: p.x + this.vel.x * dt, z: p.z + this.vel.z * dt };
    this.world.resolve(pos, this.potato.radius, 'potato');
    this.stepDist += Math.hypot(pos.x - p.x, pos.z - p.z);
    p.x = pos.x; p.z = pos.z;
    p.y = damp(p.y, room.puzzle.floorY?.(p.x, p.z) ?? 0, 20, dt);
    this.potato.speed01 = sp / MAX_SPEED;
    if (sp > 0.3) this.potato.facing = Math.atan2(this.vel.x, this.vel.z);
    if (this.stepDist > 0.62) { this.stepDist = 0; this.footstep(); }
  }

  // ---------- interaction & the ONE action ----------
  private interact(room: Room) {
    const ui = this.ctx.ui, input = this.ctx.input;
    const p = this.potato.position;
    let best: Interactable | null = null, bd = Infinity;
    for (const it of room.puzzle.interactables) {
      const d = Math.hypot(p.x - it.x, p.z - it.z);
      const inRange = it.inside ? it.inside(p.x, p.z) : d < it.r;
      if (inRange && d < bd) { best = it; bd = d; }
    }
    if (best !== this.near) {
      this.near = best;
      ui.hideExamine();
      ui.prompt(best ? { label: best.label, verb: best.verb ?? null, used: room.actionUsed } : null);
    }
    if (!best) return;
    if (input.hit('KeyE')) {
      if (ui.examineOpen) ui.hideExamine();
      else { ui.examine(best.label, best.examine, best.sym); this.ctx.audio.play('hover'); this.potato.lookAt(0, 1); }
    }
    if (input.hit('Enter') && best.verb) {
      if (room.actionUsed) { ui.toast('YOUR ONE ACTION IS ALREADY SPENT.', 'bad'); this.ctx.audio.play('error'); return; }
      this.openConfirm(best);
    }
  }

  private openConfirm(it: Interactable) {
    this.confirming = it;
    this.phase = 'confirm';
    this.ctx.audio.play('select');
    this.ctx.ui.confirm(it.confirm ?? `${it.verb}?`, () => this.commit(), () => this.cancelConfirm());
  }

  private cancelConfirm() {
    if (this.phase !== 'confirm') return;
    this.phase = 'play';
    this.confirming = null;
    this.ctx.ui.hideConfirm();
    this.ctx.audio.play('back');
  }

  private commit() {
    const it = this.confirming;
    const room = this.rooms[this.current];
    if (this.phase !== 'confirm' || !it || room.actionUsed) return;
    // The single irreversible action is consumed here and nowhere else.
    room.actionUsed = true;
    this.ctx.audio.play('confirm');
    this.confirming = null;
    this.phase = 'cutscene';
    this.vel.set(0, 0, 0);
    this.potato.speed01 = 0;
    const ui = this.ctx.ui;
    ui.hideConfirm(); ui.hideExamine(); ui.prompt(null);
    ui.setAction(0, 1, true);
    this.ctx.audio.play('clang', { vol: 0.5 });
    this.near = null;
    if (!it.inside) { this.potato.reach = new THREE.Vector3(it.x, 1.1, it.z - 1); void this.tw.wait(1.1).then(() => { this.potato.reach = null; }); }
    void room.puzzle.commit(it, this.envs[this.current]);
  }

  // ---------- outcomes ----------
  private async succeed(room: Room, toast: string) {
    if (this.phase === 'over') return;
    this.decisions++; this.cleared++;
    room.cleared = true;
    const a = this.ctx.audio, ui = this.ctx.ui;
    a.play('success');
    a.play('squeakHappy');
    ui.toast(toast, 'good');
    ui.setPotatoState(STATE_LABEL[this.potato.state], this.potato.state);
    this.potato.pose = 'celebrate';
    this.potato.setExpression('happy');
    await this.tw.wait(1);
    this.potato.pose = 'idle';
    this.potato.hop = 0;
    this.focusPt = new THREE.Vector3(0, 0.5, room.cz - 6.5); this.focusH = 10;
    // The spent action discharges into the gate.
    for (const s of [-2.2, 2.2]) this.fx.zap(new THREE.Vector3(s, 4.2, room.cz - 7.1), new THREE.Vector3(s * 0.35, 0.4, room.cz - 7.4), room.def.theme.accent, 16);
    room.exit.open();
    room.accent = { x: 0, y: 3, z: room.cz - 6.5, color: 0xffd485, i: 34 };
    this.applyLighting(this.current, false);
    this.particles.emit(FX.sparkle(0, 2.2, room.cz - 7.6, [0xffd485, 0xffffff], 40));
    await this.tw.wait(1.3);
    this.focusPt = null;
    this.potato.setExpression('determined');
    ui.setObjective('The gate is open. Keep moving north!');
    this.phase = 'play';
  }

  private fail(kind: FailKind, msg: string) {
    if (this.phase === 'over') return;
    this.phase = 'over';
    const a = this.ctx.audio;
    a.music?.defeat();
    this.ctx.slowmo(0.5, 1);
    const p = this.potato.position;
    if (!this.focusPt) { this.focusPt = new THREE.Vector3(p.x, 0.5, p.z); this.focusH = 6.5; }
    else this.focusH = Math.min(this.focusH, 7);
    this.ctx.ui.prompt(null);
    this.tw.wait(2.2).then(() => this.ctx.end({
      mode: 'escape', win: false, headline: msg, sub: FAIL_SUB[kind], stats: this.stats(),
    }));
  }

  private victory() {
    if (this.phase === 'over') return;
    this.phase = 'over';
    this.decisions++; this.cleared++;
    const used = START_TIME - this.time;
    const rec = this.ctx.settings.recordEscape(used);
    this.ctx.audio.music?.victory();
    this.ctx.end({ mode: 'escape', win: true, headline: 'NOT TODAY, CHEF!', sub: 'ONE POTATO SURVIVED. THE GREAT POTATO ESCAPE!', stats: this.stats(), newRecord: rec });
  }

  private stats(): [string, string][] {
    const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    const best = this.ctx.settings.bestTime;
    return [
      ['ROOMS CLEARED', `${this.cleared} / ${ROOMS.length}`],
      ['RIGHT DECISIONS', `${this.decisions}`],
      ['TIME REMAINING', fmt(Math.max(0, this.time))],
      ['BEST ESCAPE TIME', best === null ? '—' : fmt(best)],
    ];
  }

  // The chef storms in and grabs the potato (timeout, or the wrong final pedestal).
  private async chefCapture(msg: string) {
    if (this.phase === 'over') return;
    this.phase = 'cutscene';
    const ui = this.ctx.ui, a = this.ctx.audio;
    ui.prompt(null); ui.hideExamine(); ui.hideConfirm(); ui.hideGauge();
    const room = this.rooms[this.current];
    const cz = room.cz;
    const p = this.potato.position.clone();
    const chef = this.chef;
    let from: THREE.Vector3;
    if (room.entrance) { room.entrance.open(true); from = new THREE.Vector3(0, 0, cz + 11); }
    else { room.exit.open(true); from = new THREE.Vector3(0, 0, cz - 11); }
    a.play('thud', { pos: { x: from.x, y: 2, z: from.z } });
    a.play('gong');
    a.music?.sting();
    chef.root.visible = true;
    chef.position.copy(from);
    chef.setAngry(0); chef.showPan(true);
    a.play('chefLaugh', { pos: { x: from.x, y: 2, z: from.z } });
    this.potato.pose = 'fear';
    this.potato.setExpression('scared');
    this.potato.faceTowards(from.x, from.z, true);
    a.play('squeakScared');
    this.focusPt = new THREE.Vector3((p.x + from.x) / 2, 0.5, (p.z + from.z) / 2); this.focusH = 12;
    const dir = new THREE.Vector3(p.x - from.x, 0, p.z - from.z);
    const d = Math.max(0, dir.length() - 1.25);
    dir.normalize();
    chef.faceTowards(p.x, p.z);
    chef.pose = 'walk'; chef.speed01 = 1;
    await this.tw.to(d / 6, (k) => chef.position.set(from.x + dir.x * d * k, 0, from.z + dir.z * d * k), (t) => t);
    chef.pose = 'grab'; chef.speed01 = 0;
    this.focusPt = new THREE.Vector3(p.x, 0.5, p.z); this.focusH = 8;
    a.play('grunt', { pos: { x: p.x, y: 2, z: p.z } });
    await this.tw.wait(0.35);
    chef.grip(this.potato.root);
    this.fx.impact(p.x, 0.6, p.z, 14); this.fx.burst(p.x, p.z, 2.4);
    this.potato.facing = Math.PI;
    this.potato.pose = 'held';
    chef.pose = 'lift';
    a.play('capture');
    a.play('clang', { pos: { x: p.x, y: 2, z: p.z } });
    a.play('chefLaugh', { pos: { x: p.x, y: 2, z: p.z } });
    this.cam.shake(0.3);
    await this.tw.wait(0.6);
    this.fail(this.time <= 0 ? 'timeout' : 'chef', msg);
  }

  // ---------- timer ----------
  private tickTimer(dt: number) {
    const ui = this.ctx.ui, a = this.ctx.audio;
    this.time = Math.max(0, this.time - dt);
    const sec = Math.ceil(this.time);
    if (sec !== this.lastSecond) {
      this.lastSecond = sec;
      ui.setTime(this.time);
      if (sec === 60) { ui.toast('ONE MINUTE LEFT!', 'bad'); if (a.music) a.music.intensity = 0.5; }
      if (sec === 30) { if (this.phase === 'play') { this.potato.setExpression('scared'); this.potato.impulse(0.3); } ui.toast('THE CHEF IS SHARPENING HIS KNIVES...', 'bad'); if (a.music) a.music.intensity = 1; a.play('chefLaugh', { vol: 0.5 }); }
      if (sec <= 30 && sec > 10) a.play('tick');
      if (sec <= 10 && sec > 0) { a.play('tock'); a.play('heartbeat'); }
      if (sec % 7 === 0 && sec < 120) a.play('breath', { pos: { x: this.potato.position.x, y: 1, z: this.potato.position.z } });
    }
    if (this.time <= 0) {
      ui.toast("TIME'S UP!", 'bad');
      void this.chefCapture("TIME'S UP. DINNER IS SERVED.");
    }
  }

  // ---------- room flow ----------
  private transitions() {
    const p = this.potato.position;
    const r = this.rooms[this.current];
    // Regeneration portal in the corridor: same potato, fresh skin.
    if (r.cleared && r.portal && !this.portalUsed.has(r.index) && p.z < r.cz - 10) {
      this.portalUsed.add(r.index);
      const a = this.ctx.audio;
      a.play('portal', { pos: { x: 0, y: 1.8, z: r.cz - 10 } });
      this.particles.emit(FX.sparkle(p.x, 1, p.z, [PAL.cyan, 0xffffff], 50));
      if (this.potato.state !== 'raw') {
        this.potato.setState('raw', 0.6);
        this.ctx.ui.toast('REGENERATION PORTAL: SAME POTATO, FRESH START', 'magic');
        this.ctx.ui.setPotatoState(STATE_LABEL.raw, 'raw');
      }
      this.potato.impulse(0.3);
    }
    const lr = clamp(Math.round(-p.z / 20), 0, this.rooms.length - 1);
    if (lr !== this.lightRoom) this.applyLighting(lr, false);
    const next = this.rooms[this.current + 1];
    if (next && this.phase === 'play' && p.z < next.cz + 6.2) this.enterRoom(next);
  }

  private enterRoom(next: Room) {
    if (next.index === ROOMS.length - 1) this.ctx.audio.startAmbience('final');   // the throne room gets its own darker bed
    const prev = this.rooms[this.current];
    prev.puzzle.leave?.();
    this.current = next.index;
    next.entrance?.close();
    this.setVisibleRooms();
    const ui = this.ctx.ui;
    ui.setRoom(next.index + 1, ROOMS.length);
    ui.setAction(1, 1);
    ui.riddleCard(next.index + 1, next.def.title, next.def.place, next.def.riddle);
    ui.setObjective(next.def.objective);
    next.puzzle.enter?.(this.envs[next.index]);
    this.near = null;
  }

  private setVisibleRooms() {
    this.rooms.forEach((r, i) => {
      const on = Math.abs(i - this.current) <= 1;
      r.group.visible = on;
      r.torches.forEach((t) => (t.emitter.active = on));
    });
  }

  private applyLighting(i: number, instant: boolean) {
    this.lightRoom = i;
    const room = this.rooms[i];
    const th = room.def.theme;
    const k = instant ? 1 : 0;
    const from = { amb: this.ambient.color.clone(), sky: this.hemi.color.clone(), gr: this.hemi.groundColor.clone(), key: this.key.color.clone(), fog: (this.scene.fog as THREE.Fog).color.clone(), air: this.fx.air.fogColor.clone() };
    const to = { amb: new THREE.Color(th.ambient), sky: new THREE.Color(th.sky), gr: new THREE.Color(th.ground), key: new THREE.Color(th.key), fog: new THREE.Color(th.fog), air: new THREE.Color(th.sky).lerp(new THREE.Color(0x8890a8), 0.35) };
    const set = (t: number) => {
      this.ambient.color.copy(from.amb).lerp(to.amb, t);
      this.hemi.color.copy(from.sky).lerp(to.sky, t);
      this.hemi.groundColor.copy(from.gr).lerp(to.gr, t);
      this.key.color.copy(from.key).lerp(to.key, t);
      (this.scene.fog as THREE.Fog).color.copy(from.fog).lerp(to.fog, t);
      (this.scene.background as THREE.Color).copy(from.fog).lerp(to.fog, t);
      this.fx.air.fogColor.copy(from.air).lerp(to.air, t);
    };
    this.ambient.intensity = th.ambientI; this.hemi.intensity = th.hemiI; this.key.intensity = th.keyI;
    if (k === 1) set(1); else this.tw.to(0.9, set);
    room.torches.forEach((t, j) => {
      const l = this.pool[j];
      l.position.copy(t.flame); l.position.y += 0.2;
      l.color.setHex(th.torch);
      this.poolBase[j] = th.torchI;
    });
    const acc = this.pool[4];
    if (room.accent) {
      acc.position.set(room.accent.x, room.accent.y, room.accent.z);
      acc.color.setHex(room.accent.color);
      this.poolBase[4] = room.accent.i;
    } else this.poolBase[4] = 0;
  }

  private flicker() {
    const t = this.t;
    this.pool.forEach((l, i) => {
      const f = i < 4 ? 0.82 + 0.12 * Math.sin(t * 13 + i * 3) * Math.sin(t * 7.3 + i) + 0.06 * Math.sin(t * 31 + i) : 1;
      l.intensity = damp(l.intensity, this.poolBase[i] * f, 10, 1 / 60);
    });
  }

  // South walls between the camera and the potato turn see-through.
  private fadeWalls(dt: number) {
    const p = this.potato.root.getWorldPosition(this.wallEye);      // world space: a caught potato hangs from the chef's hand
    for (const r of [this.rooms[this.current], this.rooms[this.current + 1]]) {
      if (!r) continue;
      for (const f of r.fadeables) {
        const behind = f.z > p.z + 0.2 && f.z - p.z < 7 && Math.abs(f.x - p.x) < 5.5;
        const target = behind ? 0.18 : 1;
        const op = damp(f.op, target, 8, dt);
        if (Math.abs(op - f.op) < 0.001 && op === target) continue;
        f.op = Math.abs(op - target) < 0.01 ? target : op;
        const tr = f.op < 0.99;
        f.mats.forEach((m) => {
          if (m.transparent !== tr) { m.transparent = tr; m.depthWrite = !tr; m.needsUpdate = true; }
          m.opacity = f.op;
        });
      }
    }
  }

  dispose() {
    this.tw.clear();
    this.rooms.forEach((r) => r.puzzle.leave?.());
    this.particles.clear();
    this.ctx.audio.startAmbience(null);
    this.ctx.ui.hideGauge(); this.ctx.ui.hideConfirm(); this.ctx.ui.hideExamine(); this.ctx.ui.prompt(null);
    this.fx.dispose();
    disposeTree(this.scene);
  }
}
