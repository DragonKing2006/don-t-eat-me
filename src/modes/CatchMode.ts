import * as THREE from 'three';
import type { GameMode, ModeCtx } from './Mode';
import { CameraController } from '../systems/CameraController';
import { CollisionWorld } from '../systems/Collision';
import { Particles, FX } from '../systems/Particles';
import { Tweens, damp, ease } from '../utils/tween';
import { Potato } from '../characters/Potato';
import { Chef } from '../characters/Chef';
import { ARENA_DRESSING } from '../levels/Dressing';
import { Batch, disposeTree } from '../core/Assets';
import { Gate, torch, mat, box, mesh, glow, at, type Torch } from '../levels/Kit';
import { lever } from '../puzzles/common';
import { DashAbility, TrapAbility } from '../abilities/Abilities';
import { ChefAI } from '../controllers/ChefAI';
import { PAL } from '../config/palette';
import { Q } from '../graphics/QualityManager';
import { SceneFX } from '../graphics/SceneFX';
import type { LoopHandle } from '../audio/AudioManager';

// CATCH THE POTATO — local multiplayer (or vs. the AI chef) in a dungeon kitchen arena.
// One potato, one chef, one switch, one exit, ONE dash, ONE trap, one winner per round.

const ROUND_TIME = 60;
const B = { minX: -14, maxX: 14, minZ: -10, maxZ: 10 };
const SPAWN_P = new THREE.Vector3(-11.5, 0, 8);
const SPAWN_C = new THREE.Vector3(3, 0, -7.5);
const EXIT = new THREE.Vector2(-8, -10);
const SWITCH = new THREE.Vector2(12, 0);
const P_SPEED = 6.1, C_SPEED = 5.4, CATCH_R = 1.15;

type Phase = 'countdown' | 'play' | 'end';

export class CatchMode implements GameMode {
  readonly scene = new THREE.Scene();
  readonly cam: CameraController;
  private world = new CollisionWorld();
  private particles = new Particles();
  private tw = new Tweens();
  private potato = new Potato();
  private chef = new Chef();
  private dash = new DashAbility();
  private trap = new TrapAbility();
  private ai: ChefAI | null = null;
  private exit!: Gate;
  private leverPivot!: THREE.Object3D;
  private wardRings: THREE.Mesh[] = [];
  private tables: { x: number; z: number; hw: number; hd: number }[] = [];
  private torches: Torch[] = [];
  private loops: LoopHandle[] = [];
  private phase: Phase = 'countdown';
  private time = ROUND_TIME;
  private lastSec = ROUND_TIME;
  private dangerT = 0;
  private chefNear = false;
  private pv = new THREE.Vector3();
  private cv = new THREE.Vector3();
  private stun = 0;
  private switchOn = false;
  private stepP = 0;
  private t = 0;
  private focus: THREE.Vector3 | null = null;
  private dynamic = new THREE.Group();
  // Scores: who is playing the potato this round (player 1 or 2).
  potatoPlayer: 1 | 2 = 1;
  wins = { 1: 0, 2: 0 };
  round = 0;

  constructor(private ctx: ModeCtx, readonly vsAI: boolean) {
    this.cam = new CameraController(innerWidth / innerHeight);
    this.cam.shakeEnabled = ctx.settings.data.shake;
    this.scene.background = new THREE.Color(0x1a120c);
    this.scene.fog = new THREE.Fog(0x1a120c, 26, 50);
    this.scene.add(this.particles.group, this.potato.root, this.chef.root, this.dynamic);

    this.scene.add(new THREE.AmbientLight(0x6a4a30, 1.0));
    this.scene.add(new THREE.HemisphereLight(0xffd9a8, 0x1a0e08, 0.55));
    const key = new THREE.DirectionalLight(0xffe0b0, 0.8);
    key.position.set(6, 20, 10);
    key.castShadow = Q.p.shadow > 0;
    key.shadow.mapSize.setScalar(Q.p.shadow || 1024);
    Object.assign(key.shadow.camera, { left: -17, right: 17, top: 14, bottom: -14, near: 1, far: 50 });
    key.shadow.bias = -0.0008; key.shadow.normalBias = 0.03;
    this.scene.add(key);

    this.fx = new SceneFX(this.scene, { mood: 'arena', world: this.world, particles: this.particles, audio: ctx.audio, sun: key });
    this.buildArena();
    this.dress();
    if (vsAI) {
      this.ai = new ChefAI(this.world, B,
        [{ x: -3, z: -7.5 }, { x: 6, z: -7.5 }, { x: 11.5, z: -5 }, { x: 11.5, z: 5 }, { x: 4, z: 7.5 }, { x: -6, z: 2.5 }, { x: -12.5, z: -2 }, { x: -11, z: -7 }],
        [{ x: -12.5, z: -6.5 }, { x: -4, z: -7.5 }, { x: -8, z: -3.2 }]);
    }
    this.chef.onStep = () => ctx.audio.play('chefStep', { pos: { x: this.chef.position.x, y: 0.5, z: this.chef.position.z } });
    ctx.ui.showHud('catch');
    ctx.ui.mpNames(this.names());
    ctx.audio.startAmbience('kitchen');
    this.startRound();
  }

  readonly fx: SceneFX;
  private knob = new THREE.Vector3(SWITCH.x - 0.4, 1.5, SWITCH.y);

  // Fog lights, wet kitchen tiles, wall clutter, crockery to smash, hanging cloths.
  private dress() {
    const fx = this.fx, avoid = [{ x: SWITCH.x, z: SWITCH.y, r: 1.9 }, { x: EXIT.x, z: -8.3, r: 2.4 }, { x: -12.3, z: 5, r: 1.2 }];
    this.torches.forEach((t) => fx.light(t.flame, 0xffa45c, 20)); fx.light(this.fireLight.position, 0xff7a2c, 20);
    fx.track(this.potato, 'potato'); fx.track(this.chef, 'chef'); fx.watch(this.exit); fx.hang(this.scene);
    const e = (x: number, z: number, nx: number, nz: number, len: number) => ({ x, z, nx, nz, len });
    fx.scatter([e(-12, -9.5, 0, 1, 3.6), e(4, -9.5, 0, 1, 19), e(0, 9.5, 0, -1, 27), e(-13.5, 0, 1, 0, 18), e(13.5, -5.5, -1, 0, 7), e(13.5, 5.5, -1, 0, 7)], 77, avoid);
    // Mop water on the tiled ends of the kitchen, out of the way of the switch and the exit.
    fx.addWater([{ x: -12, z: 0, w: 3.8, d: 19 }, { x: 12, z: 0, w: 3.8, d: 19 }, { x: 0, z: -8, w: 20, d: 3.8 }, { x: 0, z: 8, w: 20, d: 3.8 }], avoid, 0x2a2620);
    for (const [t, x, z, s] of [['pot', -13, -9, 1], ['pot', -12.4, -9.1, 0.8], ['crate', 13, -4.4, 0.9], ['pot', 13, 3.4, 0.9], ['pot', 10.2, 9.1, 1], ['crate', -9.4, 9, 0.9], ['pot', 1.4, 9.1, 0.8], ['plate', 7.4, -9, 1.1], ['plate', 7.9, -9.1, 1], ['pot', -13.1, 2.2, 0.9]] as const) fx.prop(t, x, z, s, x);
    for (const [x, col] of [[11, 0xe8a040], [7.3, 0xd04a30]] as const) fx.curtain(x, 3.5, -9.35, 0, 1.3, 1.7, col);
    fx.curtain(-13.35, 3.4, -5.6, Math.PI / 2, 1.3, 1.6, 0xd04a30); fx.curtain(-13.1, 3.3, -9.1, Math.PI / 4, 1.4, 1.3, 0, 'web'); fx.curtain(13.1, 3.3, -9.1, Math.PI * 0.75, 1.4, 1.3, 0, 'web');
  }

  names() {
    if (this.vsAI) return { potato: 'YOU', chef: 'CHEF AI' };
    return this.potatoPlayer === 1 ? { potato: 'PLAYER 1', chef: 'PLAYER 2' } : { potato: 'PLAYER 2', chef: 'PLAYER 1' };
  }

  // ---------- arena ----------
  private buildArena() {
    const a = this.ctx.assets, W = this.world, s = this.scene;
    const b = new Batch(a);
    for (let x = -12; x <= 12; x += 4) for (let z = -8; z <= 8; z += 4) {
      const wood = Math.abs(x) <= 8 && Math.abs(z) <= 4;
      b.add(wood ? 'floor_wood_large' : 'floor_tile_large', x, 0, z, (((x + z) / 4) & 3) * Math.PI / 2);
    }
    for (const x of [-12, -4, 0, 4, 8, 12]) b.add(x === 4 ? 'wall_shelves' : 'wall', x, 0, B.minZ, 0);
    for (const z of [-8, -4, 0, 4, 8]) { b.add('wall', B.minX, 0, z, Math.PI / 2); b.add(z === 0 ? 'wall_shelves' : 'wall', B.maxX, 0, z, -Math.PI / 2); }
    b.add('pillar', B.minX, 0, B.minZ); b.add('pillar', B.maxX, 0, B.minZ);
    // South wall is low (half height) so it never hides the players.
    for (let x = -12; x <= 12; x += 4) { const w = a.clone('wall'); at(w, x, 0, B.maxZ, Math.PI); w.scale.y = 0.28; s.add(w); }
    // Beyond the exit door.
    b.add('floor_tile_large', EXIT.x, 0, -12);
    b.add('wall', EXIT.x - 2.5, 0, -12, Math.PI / 2); b.add('wall', EXIT.x + 2.5, 0, -12, -Math.PI / 2);
    for (const x of [-3.7, 3.7, -11.7]) b.add('banner_patternA_yellow', x, 0, B.minZ + 0.05, 0);
    s.add(b.build());
    W.box(B.minX - 1, EXIT.x - 2, B.minZ - 0.5, B.minZ + 0.5);
    W.box(EXIT.x + 2, B.maxX + 1, B.minZ - 0.5, B.minZ + 0.5);
    W.box(B.minX - 1, B.maxX + 1, B.maxZ - 0.5, B.maxZ + 0.5);
    W.box(B.minX - 0.5, B.minX + 0.5, B.minZ, B.maxZ);
    W.box(B.maxX - 0.5, B.maxX + 0.5, B.minZ, B.maxZ);
    W.box(EXIT.x - 3, EXIT.x - 2, -14, B.minZ); W.box(EXIT.x + 2, EXIT.x + 3, -14, B.minZ);
    W.box(EXIT.x - 3, EXIT.x + 3, -14.5, -13.5);

    // Exit doors (locked until the switch is thrown) + light beyond.
    this.exit = new Gate('doors', EXIT.x, B.minZ, W, this.ctx.audio);
    s.add(this.exit.group);
    const beyond = new THREE.Mesh(new THREE.PlaneGeometry(4, 5), glow(0xfff1c0, 0.35));
    beyond.position.set(EXIT.x, 2.5, -13.4); s.add(beyond);

    // Counters (block both) and tables (block only the chef: the potato scurries underneath).
    const counter = (x0: number, x1: number, z0: number, z1: number) => {
      const w = x1 - x0, d = z1 - z0;
      const base = box(w, 1, d, mat(0x4a3020)); base.position.set((x0 + x1) / 2, 0.5, (z0 + z1) / 2);
      const top = box(w + 0.1, 0.12, d + 0.1, mat(0x9a7048)); top.position.set((x0 + x1) / 2, 1.06, (z0 + z1) / 2);
      s.add(base, top);
      W.box(x0, x1, z0, z1, { sight: false });
    };
    const table = (x: number, z: number) => {
      const t = a.clone('table_long');
      at(t, x, 0, z, Math.PI / 2);
      t.scale.set(1, 1.5, 1);
      s.add(t);
      W.box(x - 2, x + 2, z - 1, z + 1, { potato: false, chef: true, sight: false });
      this.tables.push({ x, z, hw: 2, hd: 1 });
    };
    counter(-11, -5.5, -5.5, -4.4); table(-3.5, -4.95); counter(2, 8, -5.5, -4.4);
    counter(-11.8, -5.5, 4.4, 5.5); table(-3.5, 4.95); counter(3, 8, 4.4, 5.5);
    counter(8.6, 9.5, -3.2, -1.3); counter(8.6, 9.5, 1.3, 3.2);
    // Mouse hole: a crate wall with a potato-sized gap.
    const crate = a.clone('box_large'); at(crate, -13.4, 0, 4.95); crate.scale.set(0.9, 0.8, 0.75); s.add(crate);
    W.box(-14, -12.8, 4.4, 5.5);
    W.box(-12.8, -11.8, 4.4, 5.5, { potato: false, chef: true, sight: false });
    const arch = box(1, 0.35, 1.1, mat(0x4b4960)); arch.position.set(-12.3, 1.45, 4.95); s.add(arch);
    const hole = mesh(new THREE.PlaneGeometry(1, 0.06), glow(PAL.gold, 0.5), false);
    hole.rotation.x = -Math.PI / 2; hole.position.set(-12.3, 0.03, 5.55); s.add(hole);

    // Props on counters, cover, decoration.
    const decor: [string, number, number, number, number?][] = [
      ['pot_A', -9.5, 1.12, -4.95], ['cuttingboard', -7.2, 1.12, -4.95], ['knife', -7, 1.2, -4.8], ['jar_A_large', 6.8, 1.12, -4.95],
      ['pan_A', 4, 1.12, -4.95], ['crate_onions', 5.5, 1.12, 4.95], ['stew_pot', -10, 1.12, 4.95], ['jar_B_medium', -7, 1.12, 4.95],
      ['plate_stack', 4, 1.12, 4.95], ['bottle_A_green', 9.05, 1.12, 2.5], ['candle_triple', 9.05, 1.12, -2.5],
    ];
    decor.forEach(([n, x, y, z, r]) => { const o = a.clone(n); at(o, x, y, z, r ?? 0); s.add(o); });
    for (const [n, x, z, r, y, sc, isSolid] of ARENA_DRESSING) {
      const o = a.clone(n); at(o, x, y ?? 0, z, r ?? 0); if (sc) o.scale.setScalar(sc); s.add(o);
      if (isSolid) { o.updateMatrixWorld(true); const bb = new THREE.Box3().setFromObject(o); W.box(bb.min.x, bb.max.x, bb.min.z, bb.max.z); }
    }
    const solid = (n: string, x: number, z: number, r = 0, sight = true) => {
      const o = a.clone(n); at(o, x, 0, z, r); s.add(o);
      o.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(o);
      W.box(bb.min.x, bb.max.x, bb.min.z, bb.max.z, { sight });
    };
    solid('crates_stacked', -12.6, 0.8);
    solid('barrel_large', 6, 8.2, 0, false);
    solid('keg', 12.2, -8.2);
    solid('crate_potatoes', -1.5, 8.6, 0, false);
    solid('box_large', 4.6, -0.6, 0.4, false);
    solid('barrel_small', -5.8, 1.6, 0, false);
    solid('crates_stacked', 12.4, 8.2);

    // Central cauldron with fire.
    const pts = [[0, 0], [0.9, 0.05], [1.3, 0.5], [1.4, 1.0], [1.3, 1.45], [1.38, 1.55]].map(([x, y]) => new THREE.Vector2(x, y));
    const pot = mesh(new THREE.LatheGeometry(pts, 18), mat(0x2b2b33, { metal: 0.6, rough: 0.45 }));
    (pot.material as THREE.Material).side = THREE.DoubleSide;
    pot.position.set(0, 0.35, 0);
    const soup = mesh(new THREE.CircleGeometry(1.28, 18), mat(0x9a7a30, { emissive: 0x5a3a10, ei: 0.6 }), false);
    soup.rotation.x = -Math.PI / 2; soup.position.y = 1.6;
    s.add(pot, soup);
    W.circle(0, 0, 1.6, { sight: false });
    this.particles.emitter(0, 0.25, 0, 16, (e) => { const an = Math.random() * Math.PI * 2; return FX.flame(e.x + Math.cos(an) * 1.3, e.y, e.z + Math.sin(an) * 1.3, 0.7); });
    this.particles.emitter(0, 1.8, 0, 5, (e) => FX.steam(e.x, e.y, e.z));
    const fireLight = new THREE.PointLight(0xff7a2c, 18, 10, 1.6); fireLight.position.set(0, 1.2, 0); s.add(fireLight);
    this.fireLight = fireLight;

    // The single magic switch (in an alcove) and the wards that stop the chef camping on it or the exit.
    const sw = lever('rune');
    sw.group.position.set(SWITCH.x, 0, SWITCH.y);
    sw.group.rotation.y = -Math.PI / 2;
    s.add(sw.group);
    this.leverPivot = sw.pivot;
    W.rect(SWITCH.x, SWITCH.y, 1, 1.3);
    for (const [x, z, r] of [[SWITCH.x, SWITCH.y, 1.7], [EXIT.x, -8.3, 2.3]] as const) {
      W.circle(x, z, r, { potato: false, chef: true });
      const ring = mesh(new THREE.RingGeometry(r - 0.12, r, 40), glow(PAL.cyan, 0.55), false);
      ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.08, z);
      s.add(ring); this.wardRings.push(ring);
    }

    // Torches.
    const torchSpots: [number, number, number][] = [[-8.5, B.minZ + 0.5, 0], [8.5, B.minZ + 0.5, 0], [B.minX + 0.5, -2, Math.PI / 2], [B.maxX - 0.5, 4, -Math.PI / 2], [B.minX + 0.5, 6, Math.PI / 2]];
    torchSpots.forEach(([x, z, r]) => {
      const t = torch(a, this.particles, x, 2.3, z, r, s);
      this.torches.push(t);
      const l = new THREE.PointLight(0xffa45c, 22, 14, 1.7);
      l.position.copy(t.flame); s.add(l);
      this.torchLights.push(l);
    });
  }
  private fireLight!: THREE.PointLight;
  private torchLights: THREE.PointLight[] = [];

  // ---------- rounds ----------
  startRound() {
    this.round++;
    this.tw.clear(); this.potato.reach = null; this.fx.restore(); this.fx.dofTarget = null; this.fx.threat = 0;
    this.dynamic.clear();
    this.phase = 'countdown';
    this.time = ROUND_TIME; this.lastSec = ROUND_TIME; this.chefNear = false;
    this.dash.reset(); this.trap.reset();
    this.switchOn = false; this.stun = 0; this.focus = null;
    this.exit.setInstant(false);
    this.leverPivot.rotation.x = -0.65;
    this.wardRings.forEach((r) => ((r.material as THREE.MeshBasicMaterial).color.setHex(PAL.cyan)));
    if (this.potato.root.parent !== this.scene) this.scene.add(this.potato.root);
    this.potato.root.rotation.set(0, 0, 0);
    this.potato.position.copy(SPAWN_P);
    this.potato.setState('raw', 0); this.potato.pose = 'idle'; this.potato.setExpression('determined'); this.potato.hop = 0;
    this.potato.faceTowards(0, 0, true);
    this.chef.position.copy(SPAWN_C);
    this.chef.pose = 'idle'; this.chef.setAngry(0); this.chef.faceTowards(0, 0);
    this.pv.set(0, 0, 0); this.cv.set(0, 0, 0);
    if (this.ai) { this.ai.state = 'patrol'; }
    const ui = this.ctx.ui;
    ui.mpNames(this.names());
    ui.mpScore(this.wins, this.potatoPlayer, this.round, this.vsAI);
    ui.mpDash(1); ui.mpTrap(1); ui.mpExit(false); ui.mpTimer(ROUND_TIME);
    this.cam.frame(this.potato.position, this.chef.position);
    this.cam.snap();
    this.ctx.audio.music?.stop();
    void this.countdown();
  }

  private async countdown() {
    const ui = this.ctx.ui, a = this.ctx.audio;
    ui.banner(`ROUND ${this.round}`, 'sub');
    await this.tw.wait(1.1);
    for (const n of ['3', '2', '1']) { ui.banner(n); a.play('tick'); await this.tw.wait(0.65); }
    ui.banner('RUN!');
    a.play('gong');
    a.play('squeak');
    a.music?.start('chase');
    this.phase = 'play';
  }

  swapRoles() { if (!this.vsAI) this.potatoPlayer = this.potatoPlayer === 1 ? 2 : 1; }
  resetMatch() { this.wins = { 1: 0, 2: 0 }; this.round = 0; }
  get matchOver() { return this.wins[1] >= 2 || this.wins[2] >= 2; }

  // ---------- frame ----------
  update(dt: number) {
    this.t += dt;
    this.tw.update(dt);
    this.particles.update(dt);
    this.exit.update(dt);
    if (this.phase === 'play') this.play(dt);
    this.potato.update(dt);
    this.chef.update(dt);

    if (this.focus) { this.cam.target.copy(this.focus); this.cam.height = 9; this.cam.back = 7.5; }
    else this.cam.frame(this.potato.position, this.chef.position);
    const near = Math.max(0, 1 - this.potato.position.distanceTo(this.chef.position) / 6);
    this.cam.chase = this.phase === 'play' ? near * 0.7 : 0; this.chef.chase = near;
    this.cam.update(dt); this.fx.update(dt, this.cam.target);
    this.wardRings.forEach((r, i) => (r.rotation.z = this.t * (i ? 0.3 : -0.4)));
    this.torchLights.forEach((l, i) => (l.intensity = 22 * (0.85 + 0.12 * Math.sin(this.t * 12 + i * 2) * Math.sin(this.t * 7 + i))));
    this.fireLight.intensity = 18 * (0.85 + 0.15 * Math.sin(this.t * 15));
    const mid = { x: (this.potato.position.x + this.chef.position.x) / 2, y: 0, z: (this.potato.position.z + this.chef.position.z) / 2 };
    this.ctx.audio.setListener(mid);
    this.ctx.audio.update(dt);
  }

  private underTable(x: number, z: number) { return this.tables.some((t) => Math.abs(x - t.x) < t.hw && Math.abs(z - t.z) < t.hd); }

  private play(dt: number) {
    const input = this.ctx.input, ui = this.ctx.ui, a = this.ctx.audio;
    const p = this.potato.position, c = this.chef.position;

    // Timer.
    this.time -= dt;
    const sec = Math.max(0, Math.ceil(this.time));
    if (sec !== this.lastSec) {
      this.lastSec = sec; ui.mpTimer(sec);
      if (sec <= 10 && sec > 0) a.play('tock');
    }
    if (this.time <= 0) { void this.chefWins('TIME\'S UP!'); return; }

    // Potato.
    if (this.stun > 0) {
      this.stun -= dt;
      this.pv.multiplyScalar(0.7);
      this.potato.pose = 'stuck';
      if (this.stun <= 0) { this.potato.pose = 'idle'; this.potato.setExpression('determined'); }
    } else {
      const ax = input.axis('KeyW', 'KeyS', 'KeyA', 'KeyD');
      if (input.hit('Space')) {
        if (this.dash.tryUse(a, p)) { ui.mpDash(0, true); this.potato.impulse(0.4); this.potato.pose = 'dash'; this.potato.setExpression('determined'); a.play('squeakHappy', { pos: { x: p.x, y: 0.6, z: p.z }, vol: 0.5 }); this.ai?.hear({ x: p.x, z: p.z }); }
        else { a.play('error'); ui.mpFlash('dash'); }
      }
      const max = P_SPEED * (this.dash.active ? this.dash.boost : 1);
      let tx = ax.x * max, tz = ax.z * max;
      if (this.dash.active && Math.hypot(ax.x, ax.z) < 0.1) { const f = this.potato.facing; tx = Math.sin(f) * max; tz = Math.cos(f) * max; }
      this.pv.x = damp(this.pv.x, tx, 16, dt); this.pv.z = damp(this.pv.z, tz, 16, dt);
      if (input.hit('KeyE')) this.tryUseSwitch();
    }
    this.dash.update(dt, this.particles, p);
    if (this.potato.pose === 'dash' && !this.dash.active) this.potato.pose = 'run';
    const np = { x: p.x + this.pv.x * dt, z: p.z + this.pv.z * dt };
    this.world.resolve(np, this.potato.radius, 'potato');
    this.stepP += Math.hypot(np.x - p.x, np.z - p.z);
    p.x = np.x; p.z = np.z;
    const ps = Math.hypot(this.pv.x, this.pv.z);
    this.potato.speed01 = this.stun > 0 ? 0 : ps / P_SPEED;
    if (ps > 0.3 && this.stun <= 0) this.potato.facing = Math.atan2(this.pv.x, this.pv.z);
    if (this.stepP > 0.6) { this.stepP = 0; a.play('step', { pos: { x: p.x, y: 0.2, z: p.z } }); this.particles.emit(FX.dust(p.x, 0.1, p.z, 2)); }

    // Chef (human or AI).
    let cx = 0, czv = 0, wantTrap = false;
    if (this.ai) {
      const out = this.ai.update(dt, { x: c.x, z: c.z }, { x: p.x, z: p.z }, this.underTable(p.x, p.z), {
        available: this.trap.uses > 0,
        canPlace: (x, z) => this.trapRule(x, z) === 'ok',
      });
      cx = out.x * 0.93; czv = out.z * 0.93; wantTrap = out.placeTrap;
    } else {
      const ax = input.axis('ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight');
      cx = ax.x; czv = ax.z;
      wantTrap = input.hitAny('ShiftRight', 'Slash');
    }
    if (wantTrap) this.tryTrap();
    this.cv.x = damp(this.cv.x, cx * C_SPEED, 10, dt); this.cv.z = damp(this.cv.z, czv * C_SPEED, 10, dt);
    const nc = { x: c.x + this.cv.x * dt, z: c.z + this.cv.z * dt };
    this.world.resolve(nc, this.chef.radius, 'chef');
    c.x = nc.x; c.z = nc.z;
    const cs = Math.hypot(this.cv.x, this.cv.z);
    this.chef.speed01 = cs / C_SPEED;
    if (cs > 0.3) this.chef.facing = Math.atan2(this.cv.x, this.cv.z);
    if (this.chef.pose === 'place' && cs > 0.5) this.chef.pose = 'walk';

    // Trap, capture, escape.
    if (this.trap.check(p.x, p.z, a, this.particles)) {
      this.stun = this.trap.stunTime;
      this.fx.impact(p.x, 0.3, p.z, 20); this.fx.zap(new THREE.Vector3(p.x - 0.55, 0.3, p.z), new THREE.Vector3(p.x + 0.55, 0.35, p.z), 0xffd485, 8);
      this.pv.set(0, 0, 0);
      this.potato.setExpression('shock');
      a.play('squeakScared');
      ui.banner('STUCK!', 'sub');
      this.cam.shake(0.3);
    }
    const gap = Math.hypot(p.x - c.x, p.z - c.z);
    if (gap < CATCH_R) { void this.chefWins('CAUGHT!'); return; }
    // The chef is close: a quickening heartbeat, a scared little face and a more frantic score.
    this.dangerT -= dt;
    if (gap < 4.5 && this.dangerT <= 0) {
      this.dangerT = 0.35 + (gap / 4.5) * 0.5;
      a.play('heartbeat', { vol: 1.2 - gap / 5 });
    }
    const near = gap < 4.5;
    if (near !== this.chefNear && this.stun <= 0) {
      this.chefNear = near;
      this.potato.setExpression(near ? 'scared' : 'determined');
      if (near) a.play('squeakScared', { pos: { x: p.x, y: 0.6, z: p.z }, vol: 0.6 });
    }
    if (a.music) a.music.intensity = damp(a.music.intensity, near ? 1 : 0.3, 2, dt);
    if (this.switchOn && p.z < B.minZ - 0.6 && Math.abs(p.x - EXIT.x) < 2) { void this.potatoWins(); return; }
    // The chef can smell an open exit: the AI heads to guard it.
  }

  private trapRule(x: number, z: number) {
    return this.trap.canPlace(x, z, { spawn: new THREE.Vector2(SPAWN_P.x, SPAWN_P.z), exit: EXIT, sw: SWITCH, world: this.world });
  }

  private tryTrap() {
    const c = this.chef.position;
    // Drop it just behind the chef's feet.
    const bx = c.x - Math.sin(this.chef.facing) * 0.9, bz = c.z - Math.cos(this.chef.facing) * 0.9;
    const rule = this.trapRule(bx, bz);
    if (rule === 'used') { this.ctx.audio.play('error'); this.ctx.ui.mpFlash('trap'); return; }
    if (rule !== 'ok') { this.ctx.audio.play('error'); this.ctx.ui.banner(rule.toUpperCase(), 'small'); return; }
    this.trap.place(bx, bz, this.dynamic, this.ctx.audio);
    this.chef.pose = 'place';
    this.ctx.audio.play('grunt', { pos: { x: c.x, y: 2, z: c.z } });
    this.ctx.ui.mpTrap(0, true);
  }

  private tryUseSwitch() {
    const p = this.potato.position;
    if (this.switchOn) return;
    if (Math.hypot(p.x - SWITCH.x, p.z - SWITCH.y) > 1.9) return;
    this.switchOn = true;
    const a = this.ctx.audio;
    a.play('switch', { pos: { x: SWITCH.x, y: 1, z: SWITCH.y } });
    this.tw.to(0.3, (k) => (this.leverPivot.rotation.x = -0.65 + k * 1.3), ease.back);
    this.particles.emit(FX.sparkle(SWITCH.x, 1.5, SWITCH.y, [PAL.cyan, 0xffffff], 40));
    // The switch discharges into the locked doors.
    this.potato.reach = this.knob; void this.tw.wait(0.45).then(() => { this.potato.reach = null; });
    this.fx.zap(this.knob, new THREE.Vector3(SWITCH.x - 0.4, 3.4, SWITCH.y - 1.2), PAL.cyan, 16);
    for (const s of [-1.9, 1.9]) this.fx.zap(new THREE.Vector3(EXIT.x + s, 4, B.minZ + 0.8), new THREE.Vector3(EXIT.x + s * 0.2, 0.6, B.minZ + 0.6), PAL.cyan, 16);
    this.exit.open();
    this.wardRings.forEach((r) => ((r.material as THREE.MeshBasicMaterial).color.setHex(0xffd485)));
    this.ctx.ui.mpExit(true);
    this.ctx.ui.banner('THE EXIT IS OPEN!', 'sub');
    this.ai?.switchActivated();
    this.potato.setExpression('happy');
    this.potato.impulse(0.3);
  }

  private async chefWins(why: string) {
    if (this.phase !== 'play') return;
    this.phase = 'end';
    const a = this.ctx.audio, p = this.potato, c = this.chef;
    a.music?.stop();
    const winner = this.potatoPlayer === 1 ? 2 : 1;
    this.wins[winner]++;
    p.pose = 'fear'; p.setExpression('scared'); a.play('squeakScared');
    if (why === 'CAUGHT!') {
      this.ctx.slowmo(0.3, 0.9);
      this.focus = new THREE.Vector3((p.position.x + c.position.x) / 2, 0.5, (p.position.z + c.position.z) / 2);
      this.fx.dofTarget = this.focus;
      c.faceTowards(p.position.x, p.position.z);
      c.pose = 'grab';
      a.play('grunt', { pos: { x: c.position.x, y: 2, z: c.position.z } });
      await this.tw.wait(0.35);
      c.grip(p.root); p.facing = Math.PI;
      this.fx.impact(c.position.x, 0.6, c.position.z, 14); this.fx.burst(c.position.x, c.position.z, 2.4);
      p.pose = 'held';
      c.pose = 'lift';
      a.play('capture'); a.play('clang', { pos: { x: c.position.x, y: 2, z: c.position.z } });
      a.play('chefLaugh', { pos: { x: c.position.x, y: 2, z: c.position.z } });
      this.cam.shake(0.3);
      await this.tw.wait(1);
      // Into the cauldron it goes (cartoon style).
      const start = new THREE.Vector3(); p.root.getWorldPosition(start);
      this.scene.add(p.root);
      p.root.position.copy(start); p.root.rotation.set(0, 0, 0);
      this.focus = new THREE.Vector3(0, 0.5, 0);
      a.play('whoosh');
      await this.tw.to(0.8, (k) => { p.root.position.set(start.x * (1 - k), start.y * (1 - k) + 1.1 * k + Math.sin(k * Math.PI) * 3, start.z * (1 - k)); p.root.rotation.x = k * Math.PI * 2; });
      p.root.rotation.set(0, 0, 0);
      a.play('splash', { pos: { x: 0, y: 1.5, z: 0 } }); a.play('fry', { pos: { x: 0, y: 1.5, z: 0 } });
      this.particles.emit({ x: 0, y: 1.6, z: 0, count: 40, color: [0xffd485, 0xffffff], size: [0.15, 0.3], life: [0.4, 0.9], speed: [2, 4], dir: [0, 1, 0], spread: 0.6, gravity: 8, additive: true });
      p.setState('fried', 1);
      p.setExpression('sad');
      p.pose = 'idle';
      c.pose = 'victory';
    } else {
      this.focus = new THREE.Vector3(c.position.x, 0.5, c.position.z);
      c.pose = 'victory';
      a.play('chefLaugh', { pos: { x: c.position.x, y: 2, z: c.position.z } });
      p.setExpression('sad');
    }
    a.music?.roundEnd(false);
    await this.tw.wait(1.4);
    this.finishRound(false, why === 'CAUGHT!' ? 'DINNER IS SERVED!' : 'TIME\'S UP! DINNER IS SERVED!');
  }

  private async potatoWins() {
    if (this.phase !== 'play') return;
    this.phase = 'end';
    this.wins[this.potatoPlayer]++;
    const a = this.ctx.audio, p = this.potato, c = this.chef;
    a.music?.stop();
    a.play('success'); a.play('squeakHappy');
    this.ctx.slowmo(0.5, 0.6);
    this.focus = new THREE.Vector3(EXIT.x, 0.5, -9);
    p.pose = 'celebrate'; p.setExpression('happy');
    p.position.set(EXIT.x, 0, -12);
    this.particles.emit(FX.sparkle(EXIT.x, 1.2, -12, [0xffd485, PAL.cyan, 0xffffff], 60));
    c.pose = 'angry'; c.setAngry(1);
    a.play('chefAngry', { pos: { x: c.position.x, y: 2, z: c.position.z } });
    this.exit.close();
    a.music?.roundEnd(true);
    await this.tw.wait(2.2);
    this.finishRound(true, 'NOT ON THE MENU!');
  }

  private finishRound(potatoWon: boolean, headline: string) {
    const n = this.names();
    const winnerName = potatoWon ? n.potato : n.chef;
    const over = this.matchOver;
    const label = (pl: 1 | 2) => this.vsAI ? (pl === 1 ? 'YOU' : 'CHEF AI') : `PLAYER ${pl}`;
    this.ctx.ui.mpScore(this.wins, this.potatoPlayer, this.round, this.vsAI);
    this.ctx.end({
      mode: 'catch', win: potatoWon, headline,
      sub: over ? `${this.wins[1] >= 2 ? label(1) : label(2)} WINS THE MATCH!` : `${winnerName} WINS ROUND ${this.round} (${potatoWon ? 'POTATO' : 'CHEF'})`,
      stats: [
        [label(1), `${this.wins[1]} ${this.wins[1] === 1 ? 'WIN' : 'WINS'}`],
        [label(2), `${this.wins[2]} ${this.wins[2] === 1 ? 'WIN' : 'WINS'}`],
        ['ROUNDS PLAYED', `${this.round}`],
        ['FORMAT', 'BEST OF THREE'],
      ],
      matchOver: over,
    });
  }

  dispose() {
    this.tw.clear();
    this.loops.forEach((l) => l.stop());
    this.particles.clear();
    this.ctx.audio.startAmbience(null);
    this.fx.dispose();
    disposeTree(this.scene);
  }
}
