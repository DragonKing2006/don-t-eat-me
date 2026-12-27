import * as THREE from 'three';
import { POTATO_LOOK, type PotatoState } from '../config/palette';
import { damp, angleLerp } from '../utils/tween';
import type { Variant } from '../shared/rules.ts';
import { surface } from '../graphics/MaterialLibrary';
import { Limb } from '../animation/CharacterIK';
import { Suspension, type Ground } from '../physics/GroundingSystem';
import { TILE_TOP } from '../graphics/NoiseDisplacement';

// The one and only potato. A low-poly lumpy body with a face, tiny limbs and
// procedural animation (squash and stretch, run cycle, expressions). Its skin changes with each
// transformation; the face and proportions never do.

export type Expression = 'neutral' | 'happy' | 'scared' | 'determined' | 'sad' | 'shock' | 'dead' | 'sleep' | 'confused';
export type Pose = 'idle' | 'run' | 'celebrate' | 'fear' | 'stuck' | 'flat' | 'faint' | 'held' | 'dash' | 'confused' | 'carry';

// The Pixor low-poly potato (CC0) becomes the body once it has loaded; until then (or if it fails)
// the procedural lumpy body is used. Both are fitted to the same size so the face and limbs line up.
let MODEL: { body: THREE.BufferGeometry; dirt: THREE.BufferGeometry | null } | null = null;
export function usePotatoModel(root: THREE.Object3D | null) {
  if (!root) return;
  const geos: THREE.BufferGeometry[] = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) geos.push(m.geometry.clone().applyMatrix4(m.matrixWorld)); });
  if (!geos.length) return;
  const dirt = geos[1] ?? null;
  const b = geos[0];
  // The model lies on its side (long axis = x): stand it up, then fit it to the character's body size.
  const up = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
  b.applyMatrix4(up); dirt?.applyMatrix4(up);
  b.computeBoundingBox();
  const bb = b.boundingBox!, c = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3());
  const fit = new THREE.Matrix4().makeScale(0.9 / sz.x, 1.12 / sz.y, 0.84 / sz.z).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
  b.applyMatrix4(fit); dirt?.applyMatrix4(fit);
  b.computeVertexNormals();
  b.userData.keep = true; if (dirt) dirt.userData.keep = true;
  MODEL = { body: b, dirt };
}

function lumpyBody() {
  const g = new THREE.IcosahedronGeometry(0.5, 2);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = 1 + 0.07 * Math.sin(v.x * 9.1 + v.y * 3.7) + 0.05 * Math.sin(v.z * 11.3 - v.y * 6.1) + 0.04 * Math.cos(v.x * 5 + v.z * 7);
    v.multiplyScalar(n);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

export class Potato {
  readonly root = new THREE.Group();       // position = feet on the ground
  readonly body = new THREE.Group();       // squash/stretch pivot
  readonly skin: THREE.MeshStandardMaterial;
  readonly bodyMesh: THREE.Mesh;
  private spots: THREE.Mesh[] = [];
  private eyes: THREE.Mesh[] = [];
  private pupils: THREE.Mesh[] = [];
  private brows: THREE.Mesh[] = [];
  private mouthSmile: THREE.Mesh;
  private mouthO: THREE.Mesh;
  private crossEyes: THREE.Group[] = [];
  private arms: Limb[] = [];
  private legs: Limb[] = [];
  // Visual-only inputs. The game sets them; none of them can move the potato's real position.
  ground: Ground | null = null;                 // what the feet and the suspension stand on
  reach: THREE.Vector3 | null = null;           // world point the right hand goes for (a lever, a key)
  threat: THREE.Vector3 | null = null;          // world point the eyes keep checking (the chef)
  onFoot: ((x: number, z: number) => void) | null = null;
  readonly susp = new Suspension({ track: 0.16, stiffness: 190, damping: 13, lean: 0.006, align: 0.8 });
  private stepSide = 0; private lastHop = 0; private lastPose: Pose = 'idle'; private reachK = 0;
  private a = new THREE.Vector3(); private b = new THREE.Vector3(); private c = new THREE.Vector3(); private inv = new THREE.Matrix4();
  readonly radius = 0.42;

  state: PotatoState = 'raw';
  expression: Expression = 'neutral';
  pose: Pose = 'idle';
  facing = 0;
  speed01 = 0;
  hop = 0;               // extra vertical offset driven by sequences
  private phase = 0;
  private sq = 0; private sqV = 0;
  private time = Math.random() * 10;
  private blink = 2;
  private lookTarget = new THREE.Vector2();
  private colorFrom = new THREE.Color(); private colorTo = new THREE.Color();
  private emFrom = new THREE.Color(); private emTo = new THREE.Color();
  private lookK = 1;
  private lastFacing = 0;
  private turnCool = 0;

  readonly variant: Variant;

  constructor(variant: Variant = 'raw') {
    this.variant = variant;
    this.skin = surface(new THREE.MeshStandardMaterial({ color: POTATO_LOOK.raw.color, roughness: 0.9, flatShading: true }), { kind: 'potato', local: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x5a3a20, roughness: 1, flatShading: true });
    if (MODEL) {
      this.bodyMesh = new THREE.Mesh(MODEL.body, this.skin);
      if (MODEL.dirt) { const d = new THREE.Mesh(MODEL.dirt, dark); d.scale.setScalar(1.01); this.spots.push(d); this.body.add(d); }
    } else {
      this.bodyMesh = new THREE.Mesh(lumpyBody(), this.skin);
      this.bodyMesh.scale.set(0.86, 1.08, 0.8);
      const spotGeo = new THREE.SphereGeometry(0.045, 6, 4);
      [[0.3, 0.2, 0.18], [-0.34, -0.1, 0.12], [0.1, -0.35, 0.28], [-0.2, 0.32, -0.25], [0.36, -0.2, -0.15]].forEach(([x, y, z]) => {
        const sp = new THREE.Mesh(spotGeo, dark);
        sp.position.set(x, y, z).normalize().multiply(new THREE.Vector3(0.43, 0.54, 0.4));
        sp.scale.set(1, 0.6, 1);
        this.spots.push(sp); this.body.add(sp);
      });
    }
    this.bodyMesh.castShadow = true;
    this.body.position.y = 0.78;
    this.body.add(this.bodyMesh);
    this.root.add(this.body);

    // Face (front is +z).
    const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.12 });
    const black = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.06 });
    const face = new THREE.Group();
    face.position.set(0, 0.1, 0.33);
    this.body.add(face);
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.115, 12, 10), white);
      eye.position.set(s * 0.14, 0.07, 0.02); eye.scale.set(1, 1.15, 0.6);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 8), black);
      pupil.position.set(s * 0.14, 0.06, 0.09);
      const shine = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 4), white);
      shine.position.set(0.02, 0.025, 0.045); pupil.add(shine);
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.035, 0.04), dark);
      brow.position.set(s * 0.14, 0.24, 0.04);
      const x = new THREE.Group();
      for (const r of [0.8, -0.8]) { const bar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.02), black); bar.rotation.z = r; x.add(bar); }
      x.position.set(s * 0.14, 0.07, 0.1); x.visible = false;
      face.add(eye, pupil, brow, x);
      this.eyes.push(eye); this.pupils.push(pupil); this.brows.push(brow); this.crossEyes.push(x);
    }
    this.mouthSmile = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.018, 6, 12, Math.PI), black);
    this.mouthSmile.position.set(0, -0.12, 0.06); this.mouthSmile.rotation.z = Math.PI;
    this.mouthO = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), black);
    this.mouthO.position.set(0, -0.13, 0.05); this.mouthO.scale.set(1, 1.3, 0.4); this.mouthO.visible = false;
    face.add(this.mouthSmile, this.mouthO);

    // Tiny limbs.
    const limb = new THREE.MeshStandardMaterial({ color: 0x4a3020, roughness: 0.9 });
    for (let i = 0; i < 2; i++) {
      this.arms.push(new Limb(0.16, 0.16, 0.03, limb, new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 6), limb)));
      const foot = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6).scale(1, 0.6, 1.5).translate(0, 0, 0.04), limb);
      this.legs.push(new Limb(0.15, 0.15, 0.04, limb, foot));
      this.root.add(this.arms[i].group, this.legs[i].group);
    }
    this.buildVariant(variant, dark);
    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
    this.setState(variant === 'fries' ? 'fried' : variant, 0);
  }

  // Five characters with their own silhouettes (Potato Hunt). Same face, limbs and animations.
  private buildVariant(v: Variant, dark: THREE.Material) {
    const M = (c: number, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, flatShading: true, ...o });
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); this.body.add(o); return o; };
    if (v === 'peeled') this.bodyMesh.scale.multiply(new THREE.Vector3(1.08, 0.92, 1.1));        // smooth and round
    if (v === 'roasted') {
      this.bodyMesh.scale.multiply(new THREE.Vector3(0.96, 1.04, 1.02));
      // Baked-potato split with a melting butter pat, plus crust specks.
      for (const r of [0.6, -0.6]) { const cut = add(new THREE.BoxGeometry(0.42, 0.05, 0.07), M(0x5a2a10), 0, 0.53, -0.04); cut.rotation.y = r; }
      const butter = add(new THREE.BoxGeometry(0.16, 0.08, 0.16), M(0xfff0a0, { emissive: 0x403000, roughness: 0.3 }), 0, 0.58, -0.04);
      butter.rotation.set(0.1, 0.6, 0.05);
      const speck = new THREE.SphereGeometry(0.03, 5, 3), crust = M(0x6a3410);
      for (let i = 0; i < 9; i++) { const a = i * 2.4, y = -0.3 + (i % 4) * 0.18; add(speck, crust, Math.sin(a) * 0.42, y, Math.cos(a) * 0.36 - 0.05); }
    }
    if (v === 'burnt') {
      this.bodyMesh.scale.multiply(new THREE.Vector3(0.94, 0.9, 0.92));
      // Glowing ember cracks across the charcoal.
      const ember = M(0xff5a1f, { emissive: 0xff4010, emissiveIntensity: 1.4 });
      [[0.3, 0.25, -0.2, 0.7], [-0.36, -0.05, -0.1, -0.5], [0.1, -0.35, -0.3, 1.2], [-0.2, 0.38, -0.2, 0.3]].forEach(([x, y, z, r]) => {
        const c = add(new THREE.BoxGeometry(0.2, 0.025, 0.04), ember, x, y, z); c.rotation.set(0.4, r, r * 0.6);
      });
    }
    if (v === 'fries') {
      // A bundle of fries in a paper carton: one character, a tall spiky silhouette.
      this.bodyMesh.visible = false;
      this.spots.forEach((sp) => (sp.visible = false));
      // Thin fries of different lengths, fanned out so the gaps and tips read clearly.
      const goldTip = new THREE.MeshStandardMaterial({ color: 0xffd060, emissive: 0x6a4a00, emissiveIntensity: 0.6, roughness: 0.5, flatShading: true });
      const n = 11;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, ring = i % 2 ? 0.24 : 0.13, h = 0.78 + ((i * 37) % 5) * 0.07;
        const f = add(new THREE.BoxGeometry(0.085, h, 0.085), i % 3 ? this.skin : goldTip, Math.sin(a) * ring, 0.08 + h / 2 - 0.35, Math.cos(a) * ring * 0.8 - 0.06);
        f.rotation.set(Math.cos(a) * ring * 0.9, a, -Math.sin(a) * ring * 0.9);
      }
      const carton = add(new THREE.CylinderGeometry(0.42, 0.3, 0.62, 10, 1, true), M(0xc8302a, { side: THREE.DoubleSide, roughness: 0.6 }), 0, -0.3, -0.02);
      carton.scale.set(1, 1, 0.8);
      add(new THREE.CylinderGeometry(0.43, 0.43, 0.06, 10, 1, true), M(0xf4e9d4, { side: THREE.DoubleSide }), 0, 0.0, -0.02).scale.set(1, 1, 0.8);
      void dark;
    }
  }

  get position() { return this.root.position; }

  setState(s: PotatoState, blend = 0.7) {
    const L = POTATO_LOOK[s];
    this.state = s;
    this.colorFrom.copy(this.skin.color); this.colorTo.setHex(L.color);
    this.emFrom.copy(this.skin.emissive); this.emTo.setHex(L.emissive).multiplyScalar(L.emissiveI);
    this.skin.roughness = L.rough;
    this.spots.forEach((sp) => (sp.visible = L.spots));
    this.lookK = blend <= 0 ? 1 : 0;
    this.lookDur = Math.max(0.01, blend);
    if (blend <= 0) this.applyLook(1);
  }
  private lookDur = 0.7;

  // Direct colour control for the roasting gauge (0 = raw .. 1 = burnt).
  setRoast(k: number) {
    const raw = new THREE.Color(POTATO_LOOK.raw.color), roast = new THREE.Color(POTATO_LOOK.roasted.color), burnt = new THREE.Color(POTATO_LOOK.burnt.color);
    const c = k < 0.72 ? raw.lerp(roast, k / 0.72) : roast.lerp(burnt, Math.min(1, (k - 0.72) / 0.28));
    this.skin.color.copy(c);
    this.skin.emissive.setRGB(0.25 * k, 0.08 * k, 0);
    this.lookK = 1;
  }

  private applyLook(k: number) {
    this.skin.color.copy(this.colorFrom).lerp(this.colorTo, k);
    this.skin.emissive.copy(this.emFrom).lerp(this.emTo, k);
  }

  impulse(amount: number) { this.sqV += amount * 9; }

  setExpression(e: Expression) {
    this.expression = e;
    const dead = e === 'dead';
    this.crossEyes.forEach((x) => (x.visible = dead));
    this.pupils.forEach((p) => (p.visible = !dead));
    this.mouthO.visible = e === 'shock' || e === 'scared' || e === 'confused';
    this.mouthSmile.visible = !this.mouthO.visible;
    this.mouthSmile.rotation.z = e === 'sad' || dead ? 0 : Math.PI;
    this.mouthSmile.position.y = e === 'sad' || dead ? -0.17 : -0.12;
    const browRot: Record<Expression, number> = { neutral: 0.05, happy: -0.15, scared: -0.45, determined: 0.4, sad: -0.4, shock: -0.3, dead: 0, sleep: -0.1, confused: 0.3 };
    const browY: Record<Expression, number> = { neutral: 0.24, happy: 0.27, scared: 0.29, determined: 0.21, sad: 0.25, shock: 0.31, dead: 0.24, sleep: 0.22, confused: 0.25 };
    this.brows.forEach((b, i) => { const s = i === 0 ? 1 : -1; b.rotation.z = -s * browRot[e]; b.position.y = browY[e]; });
    // Confused: one brow up, one down, mouth pushed to the side.
    if (e === 'confused') { this.brows[0].position.y = 0.31; this.brows[0].rotation.z = -0.35; this.mouthO.scale.set(0.7, 0.6, 0.4); this.mouthO.position.x = 0.06; }
    else { this.mouthO.scale.set(1, 1.3, 0.4); this.mouthO.position.x = 0; }
    const pupil = e === 'scared' || e === 'shock' ? 0.7 : e === 'happy' ? 1.1 : 1;
    this.pupils.forEach((p) => p.scale.setScalar(pupil));
  }

  lookAt(x: number, y: number) { this.lookTarget.set(x, y); }

  faceTowards(x: number, z: number, instant = false) {
    const a = Math.atan2(x - this.root.position.x, z - this.root.position.z);
    this.facing = instant ? a : angleLerp(this.facing, a, 0.35);
    if (instant) this.root.rotation.y = a;
  }

  update(dt: number) {
    this.time += dt;
    if (this.lookK < 1) { this.lookK = Math.min(1, this.lookK + dt / this.lookDur); this.applyLook(this.lookK); }
    // Spring for squash and stretch.
    this.sqV += (-140 * this.sq - 11 * this.sqV) * dt;
    this.sq += this.sqV * dt;
    this.root.rotation.y = angleLerp(this.root.rotation.y, this.facing, 1 - Math.exp(-14 * dt));

    const t = this.time;
    let bob = 0, lean = 0, sx = 1, sy = 1, armL = 0.5, armR = 0.5, armX = 0, legA = 0, roll = 0;
    switch (this.pose) {
      case 'run': {
        this.phase += dt * (6 + this.speed01 * 9);
        const s = Math.min(1, this.speed01 * 1.4);
        legA = Math.sin(this.phase) * 0.9 * s;
        armX = -legA * 0.9;
        bob = Math.abs(Math.sin(this.phase)) * 0.09 * s;
        lean = 0.18 * s;
        sy = 1 + Math.sin(this.phase * 2) * 0.05 * s; sx = 2 - sy;
        armL = armR = 0.35;
        if (this.speed01 < 0.05) this.pose = 'idle';
        break;
      }
      case 'idle': {
        sy = 1 + Math.sin(t * 2.6) * 0.025; sx = 1 - Math.sin(t * 2.6) * 0.015;
        armL = armR = 0.45 + Math.sin(t * 2.6) * 0.05;
        if (this.speed01 > 0.08) this.pose = 'run';
        break;
      }
      case 'celebrate': {
        bob = Math.abs(Math.sin(t * 7)) * 0.55;
        armL = armR = 2.6 + Math.sin(t * 14) * 0.3;
        sy = 1 + Math.sin(t * 14) * 0.08; sx = 2 - sy;
        break;
      }
      case 'fear': {
        this.root.position.x += (Math.random() - 0.5) * 0.015;
        armL = armR = 2.2; armX = -0.4;
        sy = 0.94 + Math.sin(t * 40) * 0.02;
        break;
      }
      case 'stuck': {
        lean = Math.sin(t * 18) * 0.15; armL = armR = 1.6 + Math.sin(t * 20) * 0.5; legA = Math.sin(t * 22) * 0.5;
        break;
      }
      case 'flat': { sy = 0.22; sx = 1.7; armL = armR = 1.5; break; }
      case 'faint': { roll = Math.PI / 2 * 0.95; armL = armR = 1.2; bob = -0.38; break; }
      case 'held': { legA = Math.sin(t * 20) * 0.8; armL = armR = 2 + Math.sin(t * 16) * 0.4; break; }
      case 'carry': {
        // Holding the Mini Potato high above the head while running.
        this.phase += dt * (6 + this.speed01 * 9);
        const s = Math.min(1, this.speed01 * 1.4);
        legA = Math.sin(this.phase) * 0.9 * s;
        bob = Math.abs(Math.sin(this.phase)) * 0.07 * s;
        armL = armR = 2.8; armX = -0.25;
        break;
      }
      case 'dash': {
        this.phase += dt * 30;
        legA = Math.sin(this.phase) * 1.1; lean = 0.55; sx = 0.82; sy = 1.22; armL = armR = 1.7; armX = 1.1;
        break;
      }
      case 'confused': {
        roll = Math.sin(t * 2.2) * 0.18; armL = 0.4; armR = 2.3 + Math.sin(t * 9) * 0.15;
        if (Math.random() < dt * 1.5) this.lookAt(Math.random() * 2 - 1, 0.5);
        break;
      }
    }
    // Sudden direction changes: a quick squash as the potato digs its feet in.
    const turn = Math.abs(Math.atan2(Math.sin(this.facing - this.lastFacing), Math.cos(this.facing - this.lastFacing)));
    this.lastFacing = this.facing;
    this.turnCool -= dt;
    if (turn > 0.9 && this.turnCool <= 0 && this.speed01 > 0.3) { this.sqV += 3; this.turnCool = 0.35; }
    // Landing, dash start and dash stop each load the spring.
    if (this.lastHop > 0.12 && this.hop <= 0.02) { this.sqV += 3.2; this.susp.impact(0.7); }
    if (this.pose !== this.lastPose) { if (this.pose === 'dash') this.susp.jolt(-3.5); if (this.lastPose === 'dash') { this.sqV += 2.4; this.susp.jolt(3); } this.lastPose = this.pose; }
    this.lastHop = this.hop;
    // Suspension: terrain height, slope and inertia, applied to the visible parts only.
    this.root.updateWorldMatrix(true, false);
    const w = this.a.setFromMatrixPosition(this.root.matrixWorld), wy = w.y;
    const standing = !!this.ground && !['held', 'flat', 'faint'].includes(this.pose) && this.hop < 0.05;
    if (standing) this.susp.update(this.ground!, w.x, wy, w.z, this.root.rotation.y, dt);
    const sus = standing ? this.susp : { y: 0, pitch: 0, roll: 0, compress: 0 };
    sy *= 1 - THREE.MathUtils.clamp(sus.compress, -0.12, 0.12) * 0.9;
    sy *= 1 - this.sq; sx *= 1 + this.sq * 0.5;
    this.body.scale.set(sx, sy, sx);
    const lift = bob + this.hop + sus.y;
    this.body.position.y = 0.78 * sy + lift;
    this.body.rotation.x = lean + sus.pitch;
    this.body.rotation.z = damp(this.body.rotation.z, roll + sus.roll, 9, dt);
    this.limbs(sx, sy, lift, armL, armR, armX, legA, standing, wy, dt);

    // Blinking and pupils looking around.
    this.blink -= dt;
    const closed = (this.blink < 0.12 || this.expression === 'sleep') && this.expression !== 'dead';
    if (this.blink < 0) this.blink = 2 + Math.random() * 3;
    this.eyes.forEach((e) => (e.scale.y = closed ? 0.15 : 1.15));
    // A small living mouth: breathes when idle, pants while running, trembles when scared.
    const m = this.pose === 'run' || this.pose === 'dash' ? 1 + Math.abs(Math.sin(t * 14)) * 0.5 : this.expression === 'scared' ? 1 + Math.sin(t * 30) * 0.12 : 1 + Math.sin(t * 2.6) * 0.06;
    this.mouthSmile.scale.set(1, m, 1);
    if (this.mouthO.visible && this.expression !== 'confused') this.mouthO.scale.y = 1.3 * m;
    // Eyes: a threat in front of the potato beats idle glances.
    let lx = this.lookTarget.x, ly = this.lookTarget.y;
    if (this.threat) { this.c.copy(this.threat).applyMatrix4(this.inv); if (this.c.z > -0.5) { lx = THREE.MathUtils.clamp(this.c.x / Math.max(1, Math.abs(this.c.z)), -1, 1); ly = THREE.MathUtils.clamp((this.c.y - 0.8) / 3, -1, 1); } }
    this.gaze.x = damp(this.gaze.x, lx, 12, dt); this.gaze.y = damp(this.gaze.y, ly, 12, dt);
    this.pupils.forEach((p, i) => {
      p.visible = !closed && this.expression !== 'dead';
      p.position.x = (i === 0 ? -0.14 : 0.14) + this.gaze.x * 0.04;
      p.position.y = 0.06 + this.gaze.y * 0.035;
    });
    if (Math.random() < dt * 0.4 && this.pose === 'idle') this.lookAt(Math.random() * 2 - 1, Math.random() * 2 - 1);
  }
  private gaze = new THREE.Vector2();

  // Arms and legs: the pose gives each hand and foot a goal, the terrain or a reach target corrects it, IK bends the joint.
  private limbs(sx: number, sy: number, lift: number, armL: number, armR: number, armX: number, legA: number, standing: boolean, wy: number, dt: number) {
    this.inv.copy(this.root.matrixWorld).invert();
    this.reachK = damp(this.reachK, this.reach ? 1 : 0, 10, dt);
    this.arms.forEach((arm, i) => {
      const s = i === 0 ? -1 : 1, spread = i === 0 ? armL : armR, L = 0.3;
      this.a.set(s * 0.4 * Math.min(1.25, sx), 0.82 * sy + lift, 0).applyAxisAngle(X, this.body.rotation.x * 0.5);
      this.b.set(s * Math.sin(spread) * L, -Math.cos(spread) * L, 0).applyAxisAngle(X, armX).add(this.a);
      if (i === 1 && this.reach) this.reachAt.copy(this.reach).applyMatrix4(this.inv);
      if (i === 1 && this.reachK > 0.01) this.b.lerp(this.reachAt, this.reachK);
      arm.set(this.a, this.b, this.c.set(s * 0.6, -0.2, -1));
    });
    const running = this.pose === 'run' || this.pose === 'carry' || this.pose === 'dash';
    this.legs.forEach((leg, i) => {
      const s = i === 0 ? -1 : 1, sw = i === 0 ? legA : -legA;
      this.a.set(s * 0.16, 0.34 + this.hop + Math.max(0, lift - this.hop - 0.05) + Math.min(0, lift), 0);
      this.b.set(s * 0.17, this.a.y - 0.26 * Math.cos(sw), -Math.sin(sw) * 0.28);
      if (standing) {
        // Ray straight down under this foot; the swinging foot is lifted, the planted one sits on what it finds.
        this.c.copy(this.b).applyMatrix4(this.root.matrixWorld);
        const swing = running ? Math.max(0, Math.cos(this.phase) * s) * Math.min(1, Math.abs(legA) + 0.4) : 0;
        this.b.y = THREE.MathUtils.clamp(this.ground!.cast(this.c.x, this.c.z, wy + 0.5).y - TILE_TOP - wy, -0.12, 0.3) + 0.075 + swing * 0.13;
      }
      leg.set(this.a, this.b, this.c.set(s * 0.15, 0, 1));
      leg.group.visible = this.pose !== 'flat';
    });
    const side = Math.sign(Math.sin(this.phase));
    if (running && standing && side !== this.stepSide && this.speed01 > 0.2) { this.stepSide = side; this.a.setFromMatrixPosition(this.root.matrixWorld); this.onFoot?.(this.a.x, this.a.z); }
  }
  private reachAt = new THREE.Vector3();
}
const X = new THREE.Vector3(1, 0, 0);
