import * as THREE from 'three';
import { Q } from './QualityManager';
import { G, cloneMat, pbr, syncGlobals } from './MaterialLibrary';
import { Atmosphere, MAX_FOG_LIGHTS, MAX_FOG_BLOBS } from './PostProcessing';
import { Water, type Rect, type Pool } from './Water';
import { InstanceManager, type Edge, type Mix } from './InstanceManager';
import { LightningSystem } from './LightningSystem';
import { FractureSystem, wholeGeometry, breakMat, type Breakable } from '../physics/FractureSystem';
import { Ground, Sway } from '../physics/GroundingSystem';
import { Cloth } from '../physics/ClothSimulation';
import { rng, sampleGround, TILE_TOP } from './NoiseDisplacement';
import { FX, type Particles } from '../systems/Particles';
import { damp } from '../utils/tween';
import type { CollisionWorld } from '../systems/Collision';
import type { AudioManager } from '../audio/AudioManager';
import type { Potato } from '../characters/Potato';
import type { Chef } from '../characters/Chef';
import type { Gate } from '../levels/Kit';

// Everything atmospheric about one scene: ground, water, fog, dressing, cloth, debris, lightning and the ambient
// particles. A mode or a level owns one, tells it who is walking around, and calls update(); the renderer calls
// prepare(). Nothing in here can move a character, open a door or change the collision world.

export type Mood = 'prison' | 'warm' | 'crypt' | 'arena' | 'horror' | 'menu';
interface MoodDef {
  fog: number; density: number; falloff: number; haze: number; scatter: number; shaft: number; wet: number; moss: number; env: number;
  sat: number; vignette: number; grain: number; gain: [number, number, number]; lift: [number, number, number]; mix: Mix; motes: number; bugs: boolean; drips: number;
}
const MOODS: Record<Mood, MoodDef> = {
  prison: { fog: 0x7f8fc0, density: 0.05, falloff: 1.5, haze: 0.004, scatter: 1, shaft: 0.22, wet: 0.75, moss: 0.55, env: 0.24, sat: 1.1, vignette: 0.26, grain: 0, gain: [1.05, 1.0, 0.95], lift: [0.002, 0.003, 0.008], mix: 'prison', motes: 7, bugs: true, drips: 0.7 },
  warm: { fog: 0xc79a70, density: 0.03, falloff: 1.4, haze: 0.004, scatter: 1, shaft: 0.22, wet: 0.3, moss: 0.12, env: 0.28, sat: 1.12, vignette: 0.24, grain: 0, gain: [1.06, 1.0, 0.92], lift: [0.005, 0.003, 0.004], mix: 'kitchen', motes: 9, bugs: false, drips: 0 },
  crypt: { fog: 0x7a70c0, density: 0.06, falloff: 1.3, haze: 0.004, scatter: 1.1, shaft: 0.2, wet: 0.9, moss: 0.7, env: 0.22, sat: 1.1, vignette: 0.28, grain: 0, gain: [0.98, 1.0, 1.05], lift: [0.005, 0.002, 0.01], mix: 'crypt', motes: 6, bugs: true, drips: 0.5 },
  arena: { fog: 0xd8a878, density: 0.018, falloff: 1.6, haze: 0.003, scatter: 0.8, shaft: 0.18, wet: 0.25, moss: 0.05, env: 0.32, sat: 1.2, vignette: 0.16, grain: 0, gain: [1.06, 1.02, 0.96], lift: [0.005, 0.003, 0.003], mix: 'kitchen', motes: 8, bugs: false, drips: 0 },
  horror: { fog: 0x6a7698, density: 0.11, falloff: 1.7, haze: 0.004, scatter: 1.15, shaft: 0.45, wet: 0.8, moss: 0.5, env: 0.07, sat: 0.84, vignette: 0.46, grain: 0.22, gain: [1.0, 1.0, 1.05], lift: [0.001, 0.002, 0.006], mix: 'horror', motes: 4, bugs: false, drips: 0.8 },
  menu: { fog: 0x8088b8, density: 0.12, falloff: 1.5, haze: 0.008, scatter: 1.3, shaft: 0, wet: 1.0, moss: 0.6, env: 0.26, sat: 1.06, vignette: 0.4, grain: 0.12, gain: [1.05, 1.0, 0.97], lift: [0.002, 0.003, 0.008], mix: 'horror', motes: 10, bugs: true, drips: 0.8 },
};

export interface FXOptions { mood: Mood; world: CollisionWorld | null; particles: Particles; audio: AudioManager | null; sun?: THREE.DirectionalLight | null; online?: boolean }
interface Source { pos: THREE.Vector3; color: THREE.Color; power: number; on: () => boolean }
interface Actor { who: 'potato' | 'chef'; p: Potato | Chef; at: THREE.Vector3; prev: THREE.Vector3; speed: number; walked: number; eye: THREE.Vector3; sweat: number }
interface Prop { type: Breakable; mesh: THREE.Mesh; r: number; whole: boolean; back: number; by: 'any' | 'chef' }

export class SceneFX {
  readonly group = new THREE.Group();
  readonly air = new Atmosphere();
  readonly ground = new Ground();
  readonly bolts = new LightningSystem();
  readonly shards: FractureSystem;
  readonly dressing = new InstanceManager();
  water: Water | null = null;
  threat = 0;                       // 0..1: horror tightens the fog, the lens and the colour as the chef closes in
  chefWatches = true;               // may the chef's head follow the potato right now?
  hiddenAt: ((x: number, z: number) => boolean) | null = null;   // a hidden potato must not be given away by his gaze
  readonly touchables: THREE.Vector3[] = [];                     // door frames his hand brushes on the way past
  dofTarget: THREE.Vector3 | null = null;
  private m: MoodDef;
  private sources: Source[] = []; private actors: Actor[] = []; private props: Prop[] = [];
  private cloths: { c: Cloth; at: THREE.Vector3 }[] = []; private hung: { o: THREE.Object3D; s: Sway; at: THREE.Vector3 }[] = [];
  private gates: { g: Gate; amt: number; at: THREE.Vector3 }[] = [];
  private mist: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private t = 0; private sortT = 0; private storm = 0; private stormAt: (() => THREE.Vector3) | null = null;
  private v = new THREE.Vector3(); private focus = new THREE.Vector3(); private hide: THREE.Object3D[] = [];

  constructor(private scene: THREE.Scene, private o: FXOptions) {
    const m = this.m = MOODS[o.mood], a = this.air;
    this.shards = new FractureSystem(o.world);
    this.group.name = 'scene-fx'; this.group.add(this.bolts.group, this.shards.group, this.dressing.group); scene.add(this.group);
    a.fogColor.setHex(m.fog); a.density = m.density * (o.online ? 0.55 : 1); a.falloff = m.falloff; a.haze = m.haze * (o.online ? 0.5 : 1); a.scatter = m.scatter; a.shaft = m.shaft; a.sun = o.sun ?? null;
    a.saturation = m.sat; a.vignette = m.vignette * (o.online ? 0.5 : 1); a.grain = m.grain; a.gain.setRGB(...m.gain); a.lift.setRGB(...m.lift);
    scene.environmentIntensity = m.env;
    syncGlobals();
    if (!Q.p.fogSteps) this.addMist();
  }

  // ---------- building ----------
  addWater(rects: Rect[], avoid: { x: number; z: number; r: number }[] = [], deep = 0x1a2226, flood = 0, pools: Pool[] = []) {
    if (!rects.length) return;
    this.water = new Water(rects, this.air, deep, flood, avoid, pools); this.group.add(this.water.mesh);
  }
  scatter(edges: Edge[], seed: number, avoid: { x: number; z: number; r: number }[] = [], mix: Mix = this.m.mix) { this.dressing.scatter(edges, mix, seed, avoid); }
  // A light the fog should glow around. `on` lets a candle or a switch turn its halo off.
  light(pos: THREE.Vector3, color: number, power: number, on: () => boolean = () => true) { this.sources.push({ pos, color: new THREE.Color(color), power, on }); }
  blob(i: number, x: number, y: number, z: number, r: number, gain: number) { if (i < MAX_FOG_BLOBS) { this.air.blobs[i].set(x, y, z, r); this.air.blobGain[i] = gain; } }
  watch(g: Gate, half = 1.9) {
    this.gates.push({ g, amt: g.amt, at: new THREE.Vector3() }); g.group.updateWorldMatrix(true, false);
    for (const s of [-1, 1]) this.touchables.push(new THREE.Vector3(s * half, 0, 0).applyMatrix4(g.group.matrixWorld).setY(1.9));
  }
  // Breaks every ornament around a violent event (a capture, a thrown plate).
  burst(x: number, z: number, r: number) { for (const p of this.props) { const dx = p.mesh.position.x - x, dz = p.mesh.position.z - z, d = Math.hypot(dx, dz); if (p.whole && d < r) this.smash(p, dx / (d || 1) * 2.5, dz / (d || 1) * 2.5); } }
  stormFrom(at: () => THREE.Vector3) { this.stormAt = at; this.storm = 5 + Math.random() * 6; }

  // Chains and hanging tools found under `root` get a pendulum.
  hang(root: THREE.Object3D) { root.updateMatrixWorld(true); root.traverse((o) => { if (o.name === 'chain') this.hung.push({ o, s: new Sway(), at: o.getWorldPosition(new THREE.Vector3()) }); }); }

  // A breakable ornament. It has no collider: walk into it and it falls apart.
  prop(type: Breakable, x: number, z: number, scale = 1, rot = 0, y = -1, by: 'any' | 'chef' = 'any') {
    const mesh = new THREE.Mesh(wholeGeometry(type), breakMat(type));
    mesh.position.set(x, y >= 0 ? y : TILE_TOP + sampleGround(x, z) - 0.01, z); mesh.rotation.y = rot; mesh.scale.setScalar(scale); mesh.castShadow = mesh.receiveShadow = true;
    this.group.add(mesh); this.props.push({ type, mesh, r: { plate: 0.23, pot: 0.26, crate: 0.36, rock: 0.27, pillar: 0.34 }[type] * scale, whole: true, back: 0, by });
  }
  // Puts every broken ornament back (new round).
  restore() { this.shards.clear(); this.props.forEach((p) => { p.whole = true; p.mesh.visible = true; }); }

  // Hanging cloth: a wall banner, a doorway curtain or, with `web`, a cobweb strung across a corner.
  curtain(x: number, y: number, z: number, rotY: number, w: number, h: number, color: number, kind: 'cloth' | 'web' = 'cloth') {
    if (!Q.p.cloth) return;
    const c = Math.cos(rotY), s = Math.sin(rotY), web = kind === 'web', nx = web ? 7 : Math.max(5, Math.round(w * 5)), ny = web ? 7 : Math.max(6, Math.round(h * 5));
    const mat = web ? webMaterial() : cloneMat(pbr('fabric')) as THREE.MeshStandardMaterial;
    if (!web) (mat as THREE.MeshStandardMaterial).color.setHex(color).lerp(new THREE.Color(0x2a2420), 0.62);      // old, dirty cloth: only a hint of its dye is left
    mat.side = THREE.DoubleSide;
    const cl = new Cloth({
      nx, ny, material: mat, wind: web ? 0.6 : 1.1, gravity: web ? 1.5 : 9.8, damping: web ? 0.94 : 0.975, ragged: web ? 0 : 0.35,
      pinned: web ? (i, j) => j === 0 || i === 0 || (i === nx - 1 && j === ny - 1) : (i, j) => j === 0 && (i % 2 === 0 || i === nx - 1),
      rest: (u, v) => { const a = (u - 0.5) * w, fold = web ? 0 : Math.sin(u * Math.PI * 5) * 0.05; return new THREE.Vector3(x + c * a + s * fold, y - v * h, z - s * a + c * fold); },
    });
    if (web) cl.mesh.castShadow = false;
    this.group.add(cl.mesh); this.cloths.push({ c: cl, at: new THREE.Vector3(x, y, z) });
    cl.update(1 / 60);
  }

  private addMist() {
    // Low preset: three sheets of drifting mist instead of ray marching.
    const geo = new THREE.BufferGeometry(), P: number[] = [], L: number[] = [], I: number[] = [];
    [0.16, 0.42, 0.8].forEach((y, k) => { P.push(-26, y, -26, 26, y, -26, -26, y, 26, 26, y, 26); L.push(k, k, k, k); const b = k * 4; I.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); });
    geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('layer', new THREE.Float32BufferAttribute(L, 1)); geo.setIndex(I);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uGround: G.uGround, uTime: G.uTime, uC: { value: this.air.fogColor }, uD: { value: 1 } },
      vertexShader: 'attribute float layer; varying float vL; varying vec3 vW; varying vec2 vE; void main(){ vL = layer; vE = position.xz / 26.0; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying float vL; varying vec3 vW; varying vec2 vE; uniform sampler2D uGround; uniform float uTime; uniform vec3 uC; uniform float uD;
        void main(){ vec2 d = uTime * vec2(0.011, 0.007) * (1.0 + vL * 0.6); float n = texture2D(uGround, vW.xz / 27.0 + d + vL * 0.31).a * 0.6 + texture2D(uGround, vW.zx / 11.0 - d * 1.7).a * 0.4;
        float a = smoothstep(0.42, 0.8, n) * (1.0 - smoothstep(0.55, 1.0, length(vE))) * uD * (1.0 - vL * 0.22); gl_FragColor = vec4(uC * 0.45, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    });
    this.mist = new THREE.Mesh(geo, mat); this.mist.frustumCulled = false; this.mist.renderOrder = 2; this.group.add(this.mist);
  }

  // ---------- characters ----------
  track(p: Potato | Chef, who: 'potato' | 'chef') {
    this.actors = this.actors.filter((a) => a.p !== p);
    const at = p.root.getWorldPosition(new THREE.Vector3());
    p.ground = this.ground; p.onFoot = (x, z) => this.foot(x, z, who);
    this.actors.push({ who, p, at, prev: at.clone(), speed: 0, walked: 0, eye: new THREE.Vector3(), sweat: 0 });
  }
  untrack(p: Potato | Chef) { this.actors = this.actors.filter((a) => a.p !== p); p.ground = null; p.onFoot = null; }

  private foot(x: number, z: number, who: 'potato' | 'chef') {
    const heavy = who === 'chef', P = this.o.particles;
    if (this.water?.wetAt(x, z)) { this.water.ripple(x, z, heavy ? 1.6 : 0.8); P.emit(FX.splash(x, z, heavy ? 12 : 5)); return; }
    if (heavy) { P.emit({ ...FX.dust(x, 0.1, z, 7), size: [0.35, 0.7] }); if (Math.random() < 0.3) P.emit(FX.debris(x, 0.1, z, 3)); this.joltAt(x, z, 0.12); }
    else P.emit(FX.dust(x, 0.08, z, 1));
  }
  // Something heavy happened here: hanging things swing, dust comes off the ceiling.
  joltAt(x: number, z: number, k: number) {
    for (const h of this.hung) { const d = Math.hypot(h.at.x - x, h.at.z - z); if (d < 9) h.s.push((Math.random() - 0.5) * k * 6 * (1 - d / 9), (Math.random() - 0.5) * k * 6 * (1 - d / 9)); }
  }
  ceilingDust(x: number, z: number, n = 10, y = 3.6) { this.o.particles.emit({ ...FX.dust(x, y, z, n), jitter: 1.6, gravity: 1.4, life: [1, 2], speed: [0.05, 0.3] }); }
  impact(x: number, y: number, z: number, n = 14) { this.o.particles.emit(FX.sparks(x, y, z, n)); this.o.particles.emit(FX.dust(x, y, z, 6)); this.joltAt(x, z, 0.8); }
  // A magical discharge: branching bolt, contact sparks at both ends.
  zap(a: THREE.Vector3, b: THREE.Vector3, color = 0x66d8ff, light = 14) {
    this.bolts.strike(a, b, { color, light }); const c = [color, 0xffffff];
    this.o.particles.emit(FX.sparks(b.x, b.y, b.z, 12, c)); this.o.particles.emit(FX.sparks(a.x, a.y, a.z, 6, c));
  }

  // ---------- per frame ----------
  update(dt: number, focus: THREE.Vector3) {
    this.t += dt; this.focus.copy(focus);
    const m = this.m, a = this.air, P = this.o.particles, h = Math.max(dt, 1e-3);
    // Who is where. Positions are read, never written.
    let chef: Actor | null = null;
    for (const k of this.actors) {
      k.prev.copy(k.at); k.p.root.getWorldPosition(k.at); k.eye.set(k.at.x, k.at.y + (k.who === 'chef' ? 2.4 : 0.8), k.at.z);
      const d = Math.hypot(k.at.x - k.prev.x, k.at.z - k.prev.z); k.speed = d > 1.5 ? 0 : d / h;
      if (k.who === 'chef') chef = k;
      if (this.water && k.speed > 0.5 && (k.walked += d) > 0.35) { k.walked = 0; if (this.water.wetAt(k.at.x, k.at.z)) this.water.ripple(k.at.x, k.at.z, 0.5); }
    }
    for (const k of this.actors) {
      if (k.who === 'potato') {
        const p = k.p as Potato, near = chef && chef.p.root.visible && shown(chef.p.root) && chef.at.distanceTo(k.at) < 9;
        p.threat = near ? chef!.eye : null;
        k.sweat -= dt; if (near && k.sweat <= 0 && k.p.root.visible && chef!.at.distanceTo(k.at) < 5.5) { k.sweat = 0.22; P.emit(FX.sweat(k.at.x, k.at.y + 1.3, k.at.z)); }
      } else {
        let best: Actor | null = null, bd = 7;
        if (this.chefWatches) for (const p of this.actors) if (p.who === 'potato' && shown(p.p.root) && !this.hiddenAt?.(p.at.x, p.at.z)) { const d = p.at.distanceTo(k.at); if (d < bd) { bd = d; best = p; } }
        const c = k.p as Chef; let td = 2.4; c.touch = null;
        for (const t of this.touchables) { const d = Math.hypot(t.x - k.at.x, t.z - k.at.z); if (d < td) { td = d; c.touch = t; } }
        if (best || c.pose !== 'grab') c.look = best ? best.eye : null;
      }
    }

    // Ornaments break under a dash, a running potato or the chef.
    for (const p of this.props) {
      if (!p.whole) continue;
      for (const k of this.actors) {
        if (p.by === 'chef' && k.who !== 'chef') continue;
        const need = k.who === 'chef' ? 0.6 : 2.2, r = p.r + (k.who === 'chef' ? 0.6 : 0.3);
        if (k.speed > need && p.mesh.position.y < 0.6 && Math.hypot(p.mesh.position.x - k.at.x, p.mesh.position.z - k.at.z) < r) { this.smash(p, (k.at.x - k.prev.x) / h, (k.at.z - k.prev.z) / h); break; }
      }
    }
    this.shards.update(dt); this.bolts.update(dt); this.dressing.update(focus);

    // Cloth near the camera is simulated; the rest hangs still.
    for (const c of this.cloths) {
      if (c.at.distanceTo(focus) > 13) continue;
      c.c.balls.length = 0;
      for (const k of this.actors) if (Math.hypot(k.at.x - c.at.x, k.at.z - c.at.z) < 3) { const r = k.who === 'chef' ? 0.6 : 0.42; for (let y = r; y < (k.who === 'chef' ? 2.8 : 1.2); y += r * 1.4) c.c.balls.push({ x: k.at.x, y, z: k.at.z, r }); }
      c.c.update(dt);
    }
    for (const g of this.hung) if (Math.hypot(g.at.x - focus.x, g.at.z - focus.z) < 16) {
      let fx = Math.sin(this.t * 0.9 + g.at.x) * 0.02, fz = Math.cos(this.t * 0.7 + g.at.z) * 0.02;
      for (const k of this.actors) { const d = Math.hypot(k.at.x - g.at.x, k.at.z - g.at.z); if (d < 1.3 && k.speed > 1) { fx += (k.at.x - k.prev.x) / h * 0.04; fz += (k.at.z - k.prev.z) / h * 0.04; } }
      g.s.update(g.o, fx, fz, dt);
    }
    // Doors: grit falls while they move and dust jumps when they land.
    for (const g of this.gates) {
      if (g.g.amt === g.amt) continue;
      g.g.group.getWorldPosition(g.at);
      if (g.amt === 0 || Math.random() < dt * 14) { P.emit({ ...FX.dust(g.at.x, 0.15, g.at.z, g.amt === 0 ? 14 : 3), jitter: 1.7 }); this.ceilingDust(g.at.x, g.at.z, 4); }
      if (g.amt === 0) { this.joltAt(g.at.x, g.at.z, 1); P.emit(FX.sparks(g.at.x - 1.8, 1.2, g.at.z + 0.4, 6)); P.emit(FX.sparks(g.at.x + 1.8, 1.2, g.at.z + 0.4, 6)); }
      if (g.g.amt === 0) { P.emit({ ...FX.dust(g.at.x, 0.1, g.at.z, 24), jitter: 2 }); this.joltAt(g.at.x, g.at.z, 1.4); }
      g.amt = g.g.amt;
    }

    // Ambient life.
    const near = (r: number) => focus.x + (Math.random() - 0.5) * 2 * r, nz = (r: number) => focus.z + (Math.random() - 0.5) * 2 * r;
    if (Math.random() < dt * m.motes) P.emit(FX.mote(near(8), 0.4 + Math.random() * 3, nz(6)));
    if (m.bugs && Math.random() < dt * 0.9) P.emit(FX.firefly(near(8), 0.5 + Math.random() * 1.2, nz(6)));
    if (this.water && Math.random() < dt * m.drips) {
      const x = near(7), z = nz(5);
      if (this.water.wetAt(x, z)) { P.emit(FX.drip(x, 2.9, z)); this.late.push({ t: 0.74, x, z }); }
    }
    for (let i = this.late.length - 1; i >= 0; i--) { const d = this.late[i]; if ((d.t -= dt) <= 0) { this.late.splice(i, 1); this.water?.ripple(d.x, d.z, 0.7); P.emit(FX.splash(d.x, d.z, 3)); } }
    if (this.stormAt && (this.storm -= dt) <= 0) {
      this.storm = 9 + Math.random() * 12; const s = this.stormAt(), e = s.clone().add(new THREE.Vector3((Math.random() - 0.5) * 3, -4.5, (Math.random() - 0.5) * 2));
      this.bolts.strike(s, e, { color: 0x9fb8ff, light: 40, width: 0.09, branches: 5, life: 0.4 });
    }

    // Fog lights: the six strongest near the focus, with their own flicker.
    this.sortT -= dt;
    if (this.sortT <= 0) { this.sortT = 0.3; this.sources.sort((p, q) => p.pos.distanceToSquared(focus) - q.pos.distanceToSquared(focus)); }
    let n = 0;
    for (const s of this.sources) {
      if (n >= MAX_FOG_LIGHTS) break; if (!s.on()) continue;
      const f = 0.85 + 0.12 * Math.sin(this.t * 11 + s.pos.x) * Math.sin(this.t * 6.7 + s.pos.z);
      a.lights[n].set(s.pos.x, s.pos.y, s.pos.z, s.power * a.scatter * f * 0.055); a.lightColors[n].set(s.color.r, s.color.g, s.color.b); n++;
    }
    for (; n < MAX_FOG_LIGHTS; n++) a.lights[n].w = 0;

    // Threat and lens.
    const th = this.threat; const base = m.density * (this.o.online ? 0.55 : 1);
    a.density = damp(a.density, base * (1 + th * 0.9), 2, dt); a.saturation = damp(a.saturation, m.sat * (1 - th * 0.22), 2, dt);
    a.vignette = damp(a.vignette, (m.vignette + th * 0.2) * (this.o.online ? 0.5 : 1), 2, dt); a.grain = m.grain * (1 + th * 0.8);
    if (chef && this.o.mood === 'horror') this.blob(3, chef.at.x, 0.7, chef.at.z, 2.6, 0.12 + th * 0.35);
    a.dof = damp(a.dof, this.dofTarget && Q.p.dof ? 1 : 0, 3, dt);
    if (this.mist) { this.mist.position.set(focus.x, 0, focus.z); this.mist.material.uniforms.uD.value = Math.min(0.55, a.density * 2.6); }
  }
  private late: { t: number; x: number; z: number }[] = [];

  private smash(p: Prop, vx: number, vz: number) {
    p.whole = false; p.mesh.visible = false; const q = p.mesh.position;
    this.shards.shatter(p.type, q.x, q.y, q.z, { x: vx, y: 0.6, z: vz }, p.mesh.scale.x, p.mesh.rotation.y);
    this.o.particles.emit(FX.dust(q.x, 0.25, q.z, 8)); this.o.particles.emit(FX.debris(q.x, 0.25, q.z, 8, p.type === 'crate' ? [0x7a5232, 0xa0703f] : [0x9a5030, 0x6a3a22]));
    this.o.audio?.play(p.type === 'crate' ? 'thud' : 'bonk', { pos: { x: q.x, y: 0.3, z: q.z }, vol: 0.45 });
  }

  // Called by the renderer right before the scene is drawn.
  prepare(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera) {
    G.uWet.value = this.m.wet; G.uMoss.value = this.m.moss; G.uWind.value.copy(this.air.wind);
    if (this.dofTarget) this.air.focus = this.v.copy(this.dofTarget).sub(cam.position).length();
    if (this.water) { /* the bolts stay visible: hiding their light would change the light count and recompile every material */ this.hide[0] = this.o.particles.group; if (this.mist) this.hide[1] = this.mist; this.water.update(r, this.scene, cam, this.hide); }
  }

  dispose() {
    this.actors.forEach((a) => { a.p.ground = null; a.p.onFoot = null; });
    this.shards.clear(); this.bolts.clear(); this.dressing.dispose(); this.water?.dispose(); this.cloths.forEach((c) => c.c.dispose());
    this.actors = []; this.props = []; this.cloths = []; this.hung = []; this.gates = []; this.sources = [];
    this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !m.geometry.userData.keep) m.geometry.dispose(); if (m.isMesh && !(m.material as THREE.Material).userData.keep) (m.material as THREE.Material).dispose(); });
    this.group.removeFromParent();
  }
}

const shown = (o: THREE.Object3D) => { for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false; return true; };

let web: THREE.MeshBasicMaterial | null = null;
function webMaterial() {
  if (web) return web;
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!, r = rng(42);
  g.strokeStyle = 'rgba(225,228,240,0.85)'; g.lineWidth = 1.4;
  const rays = 9, pts: number[] = []; for (let i = 0; i <= rays; i++) pts.push((i / rays) * (Math.PI / 2) + (r() - 0.5) * 0.06);
  for (const a of pts) { g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * 360, Math.sin(a) * 360); g.stroke(); }
  g.lineWidth = 1; for (let k = 1; k < 13; k++) { g.beginPath(); pts.forEach((a, i) => { const q = k * 20 + (r() - 0.5) * 5; if (!i) g.moveTo(Math.cos(a) * q, Math.sin(a) * q); else { const b = (a + pts[i - 1]) / 2; g.quadraticCurveTo(Math.cos(b) * q * 0.9, Math.sin(b) * q * 0.9, Math.cos(a) * q, Math.sin(a) * q); } }); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.userData.keep = true;
  web = new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide, color: 0x9a9cb0 }); web.userData.keep = true;
  return web;
}
