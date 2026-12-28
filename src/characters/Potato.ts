import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { POTATO_LOOK, type PotatoState } from '../config/palette';
import { damp, angleLerp } from '../utils/tween';
import type { Variant } from '../shared/rules.ts';
import { surface } from '../graphics/MaterialLibrary';
import { Limb } from '../animation/CharacterIK';
import { Suspension, type Ground } from '../physics/GroundingSystem';
import { Noise, TILE_TOP } from '../graphics/NoiseDisplacement';
import { Spring } from '../physics/SpringDamper';
import { Face, REST, mixShape, paint, patchGeometry, type Shape } from './Face';

// The one and only potato. An organic, lumpy body with a face that really emotes, tiny limbs and procedural animation
// (squash and stretch, walk, run, dash, panting). Its skin changes with each transformation; the face and
// proportions never do. Everything here is visual: the game owns the position, the hitbox and the speed.

export type Expression = 'neutral' | 'happy' | 'scared' | 'determined' | 'sad' | 'shock' | 'exhausted' | 'dead' | 'sleep' | 'confused';
export type Pose = 'idle' | 'run' | 'celebrate' | 'fear' | 'stuck' | 'flat' | 'faint' | 'held' | 'dash' | 'confused' | 'carry';

const S = (o: Partial<Shape>): Shape => ({ ...REST, ...o });
const LOOKS: Record<Expression, Shape> = {
  neutral: S({}),
  happy: S({ lid: 0.1, low: 0.42, brow: 0.5, tilt: -0.1, pupil: 1.2, smile: 0.62, open: 0.6, width: 0.74, teeth: 0.6, tongue: 1 }),
  scared: S({ lid: 0, low: 0, tilt: -0.75, brow: 0.75, pupil: 0.55, smile: -0.3, open: 0.46, width: 0.62, teeth: 1.6, tremble: 0.6, veins: 0.25 }),
  determined: S({ lid: 0.34, low: 0.2, tilt: 0.72, brow: -0.35, smile: 0.16, width: 0.5, skew: 0.14 }),
  sad: S({ lid: 0.34, low: 0.12, tilt: -0.85, brow: 0.1, pupil: 1.15, smile: -0.62, width: 0.5, tremble: 0.2 }),
  shock: S({ lid: 0, low: 0, tilt: -0.3, brow: 1.15, pupil: 0.42, smile: 0, open: 0.95, width: 0.4, tongue: 1 }),
  exhausted: S({ lid: 0.54, low: 0.24, tilt: -0.5, brow: -0.1, pupil: 0.9, smile: -0.12, open: 0.6, width: 0.52, tongue: 2, veins: 0.3 }),
  dead: S({ lid: 0, low: 0, tilt: -0.2, smile: -0.35, open: 0.3, width: 0.5, tongue: 2 }),
  sleep: S({ lid: 1, low: 0.6, brow: -0.2, smile: 0.1, open: 0.2, width: 0.26 }),
  confused: S({ lid: 0.2, low: 0.1, uneven: 0.85, tilt: 0.1, brow: 0.3, smile: -0.1, open: 0.12, width: 0.36, skew: 0.2 }),
};
// Moods the player should always see, however tired the potato is.
const OVER_FATIGUE: Expression[] = ['scared', 'shock', 'dead', 'sleep', 'happy', 'sad', 'confused'];

// ---------- body ----------
// The Pixor low-poly potato (CC0) sets the silhouette: its surface is sampled in every direction, smoothed, then given
// lumps, potato eyes, soil and warm cheeks. If the model failed to load, a plain ellipsoid takes its place.
const NU = 64, NV = 44, HALF = new THREE.Vector3(0.45, 0.56, 0.42);
let radii: Float32Array | null = null;
let SKIN: { rough: THREE.BufferGeometry; smooth: THREE.BufferGeometry } | null = null;
const dirOf = (i: number, j: number, out: THREE.Vector3) => { const v = (j / NV) * Math.PI, u = (i / NU) * Math.PI * 2; return out.set(-Math.cos(u) * Math.sin(v), Math.cos(v), Math.sin(u) * Math.sin(v)); };
const ellipsoid = (d: THREE.Vector3) => 1 / Math.hypot(d.x / HALF.x, d.y / HALF.y, d.z / HALF.z);

export function usePotatoModel(root: THREE.Object3D | null) {
  let geo: THREE.BufferGeometry | null = null;
  root?.updateMatrixWorld(true);
  root?.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !geo) geo = m.geometry.clone().applyMatrix4(m.matrixWorld); });
  if (!geo) return;
  const g = (geo as THREE.BufferGeometry).toNonIndexed(), up = new THREE.Matrix4().makeRotationZ(Math.PI / 2);   // the model lies on its side
  g.applyMatrix4(up); g.computeBoundingBox();
  const c = g.boundingBox!.getCenter(new THREE.Vector3()), sz = g.boundingBox!.getSize(new THREE.Vector3());
  g.translate(-c.x, -c.y, -c.z); g.scale((HALF.x * 2) / sz.x, (HALF.y * 2) / sz.y, (HALF.z * 2) / sz.z);
  const p = g.attributes.position, tri: THREE.Vector3[] = []; for (let i = 0; i < p.count; i++) tri.push(new THREE.Vector3().fromBufferAttribute(p, i));
  const ray = new THREE.Ray(), hit = new THREE.Vector3(), W = NU + 1;
  let r = new Float32Array(W * (NV + 1));
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
    dirOf(i % NU, j, ray.direction); let far = 0;
    for (let t = 0; t < tri.length; t += 3) if (ray.intersectTriangle(tri[t], tri[t + 1], tri[t + 2], false, hit)) far = Math.max(far, hit.length());
    r[j * W + i] = far || ellipsoid(ray.direction);
  }
  // Rounding off the facets, a little toward the ellipsoid so no corner survives.
  for (let k = 0; k < 7; k++) {
    const n = new Float32Array(r.length);
    for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const a = Math.max(0, j - 1), b = Math.min(NV, j + 1), l = (i + NU - 1) % NU, q = (i + 1) % NU; n[j * W + i] = (r[j * W + i] * 2 + r[a * W + i] + r[b * W + i] + r[j * W + l] + r[j * W + q]) / 6; }
    for (const j of [0, NV]) { let m = 0; for (let i = 0; i < NU; i++) m += n[j * W + i] / NU; for (let i = 0; i <= NU; i++) n[j * W + i] = m; }
    r = n;
  }
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) r[j * W + i] = r[j * W + i] * 0.72 + ellipsoid(dirOf(i, j, hit)) * 0.28;
  radii = r; g.dispose(); SKIN = null;
}
function radiusAt(d: THREE.Vector3) {
  if (!radii) return ellipsoid(d);
  const v = (Math.acos(THREE.MathUtils.clamp(d.y, -1, 1)) / Math.PI) * NV, u = (((Math.atan2(d.z, -d.x) / (Math.PI * 2)) % 1 + 1) % 1) * NU, i = Math.floor(u), j = Math.min(NV - 1, Math.floor(v)), a = u - i, b = v - j, W = NU + 1;
  return (radii[j * W + i] * (1 - a) + radii[j * W + i + 1] * a) * (1 - b) + (radii[(j + 1) * W + i] * (1 - a) + radii[(j + 1) * W + i + 1] * a) * b;
}
// Front surface of the body at (x, y): follows the radius field until the point lies on it.
const probe = new THREE.Vector3();
function frontDepth(x: number, y: number) { let z = 0.35; for (let k = 0; k < 6; k++) { probe.set(x, y, z); const l = probe.length(), R = radiusAt(probe.divideScalar(l)) + 0.004; z = Math.sqrt(Math.max(0.01, R * R - x * x - y * y)); } return z; }

function buildSkin(rough: boolean) {
  const n = new Noise(rough ? 77 : 78), W = NU + 1, pos: number[] = [], col: number[] = [], idx: number[] = [], d = new THREE.Vector3();
  // Potato eyes: shallow pits with a raised rim, kept away from the face.
  const pits: [THREE.Vector3, number][] = [];
  for (let k = 0; pits.length < (rough ? 15 : 5) && k < 200; k++) { const v = new THREE.Vector3(n.at(k * 1.7, 3.1, 0.5), n.at(k * 1.3, 9.2, 4.5) * 1.3, n.at(k * 2.1, 7.7, 8.5)).normalize(); if (v.z > 0.35 && v.y > -0.55 && v.y < 0.75) continue; if (pits.every(([q]) => q.angleTo(v) > 0.5)) pits.push([v, 0.13 + (k % 4) * 0.025]); }
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
    dirOf(i % NU, j, d);
    const calm = 1 - 0.75 * THREE.MathUtils.smoothstep(d.z, 0.45, 0.85);         // smoother where the face sits
    const big = n.fbm(d.x * 1.6 + 5, d.y * 1.6, d.z * 1.6, 2), fine = n.fbm(d.x * 6 + 1, d.y * 6, d.z * 6 + 3, 3);
    let R = radiusAt(d) * (1 + (big * 0.1 + fine * (rough ? 0.05 : 0.018)) * calm), tone = 1 + n.fbm(d.x * 2.4, d.y * 2.4 + 8, d.z * 2.4, 4) * (rough ? 0.55 : 0.18);
    for (const [q, w] of pits) { const a = d.angleTo(q) / w; if (a < 2.6) { R -= Math.exp(-a * a * 2.2) * 0.03 - Math.exp(-((a - 1.35) ** 2) * 5) * 0.011; tone *= 1 - Math.exp(-a * a * 1.6) * (rough ? 0.55 : 0.3); } }
    const soil = rough ? THREE.MathUtils.smoothstep(n.fbm(d.x * 3.1 + 20, d.y * 3.1, d.z * 3.1, 4) - d.y * 0.1, 0.1, 0.32) * calm : 0;
    tone *= 1 - 0.18 * THREE.MathUtils.smoothstep(-d.y, 0.35, 1);
    const cheek = Math.exp(-(((Math.abs(d.x) - 0.56) / 0.17) ** 2 + ((d.y + 0.03) / 0.15) ** 2)) * (d.z > 0 ? 0.55 : 0);
    pos.push(d.x * R, d.y * R, d.z * R);
    col.push(tone * (1 - soil * 0.42) * (1 + cheek * 0.28), tone * (1 - soil * 0.5) * (1 - cheek * 0.22), tone * (1 - soil * 0.55) * (1 - cheek * 0.1));
    if (i < NU && j < NV) { const a = j * W + i, b = a + W; if (j > 0) idx.push(a, b, a + 1); if (j < NV - 1) idx.push(a + 1, b, b + 1); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  // The seam column exists twice; give both copies the same normal.
  const N = g.attributes.normal; for (let j = 0; j <= NV; j++) { const a = j * W, b = a + NU; d.set(N.getX(a) + N.getX(b), N.getY(a) + N.getY(b), N.getZ(a) + N.getZ(b)).normalize(); N.setXYZ(a, d.x, d.y, d.z); N.setXYZ(b, d.x, d.y, d.z); }
  g.userData.keep = true; return g;
}
const skins = () => (SKIN ??= { rough: buildSkin(true), smooth: buildSkin(false) });
const SMOOTH: PotatoState[] = ['peeled', 'sliced', 'boiled', 'golden', 'magical', 'fried'];

// Mitten hands (palm, three stubby fingers, thumb) and round little shoes, one mesh each.
const keep = (g: THREE.BufferGeometry) => { g.userData.keep = true; return g; };
const blob = (r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => new THREE.SphereGeometry(r, 10, 8).scale(sx, sy, sz).translate(x, y, z);
const handGeo = keep(mergeGeometries([blob(0.062, 0, 0.035, 0, 1, 1.05, 0.72), ...[-1, 0, 1].map((f) => blob(0.026, f * 0.036, 0.1 - Math.abs(f) * 0.012, 0, 1, 1.35, 1)), blob(0.026, 0.066, 0.036, 0.016, 1.3, 1, 1)])!);
const footGeo = keep(mergeGeometries([blob(0.078, 0, 0.004, 0.03, 0.95, 0.72, 1.4), blob(0.055, 0, 0.016, 0.11, 1.2, 0.85, 0.9)])!);
const browGeo = keep(new THREE.CapsuleGeometry(0.024, 0.13, 4, 10).rotateZ(Math.PI / 2).scale(1, 1.05, 0.8));
{ const p = browGeo.attributes.position as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) { const x = p.getX(i) / 0.09; p.setY(i, p.getY(i) * (1.15 - 0.35 * x) - x * x * 0.018); } browGeo.computeVertexNormals(); }   // thick at the nose, thin and bent at the temple
const dropGeo = keep(new THREE.LatheGeometry([[0, -0.03], [0.018, -0.024], [0.024, -0.008], [0.017, 0.014], [0.006, 0.036], [0, 0.048]].map(([x, y]) => new THREE.Vector2(x, y)), 10));

export class Potato {
  readonly root = new THREE.Group();       // position = feet on the ground
  readonly body = new THREE.Group();       // squash/stretch pivot
  readonly skin: THREE.MeshStandardMaterial;
  private lids: THREE.MeshStandardMaterial;
  private brow = new THREE.MeshStandardMaterial({ color: 0x4a2c18, roughness: 0.85 });
  readonly bodyMesh: THREE.Mesh;
  private face: Face;
  private drops: THREE.Mesh[] = [];
  private arms: Limb[] = [];
  private legs: Limb[] = [];
  // Visual-only inputs. The game sets them; none of them can move the potato's real position.
  ground: Ground | null = null;                 // what the feet and the suspension stand on
  reach: THREE.Vector3 | null = null;           // world point the right hand goes for (a lever, a key)
  threat: THREE.Vector3 | null = null;          // world point the eyes keep checking (the chef)
  onFoot: ((x: number, z: number) => void) | null = null;
  readonly susp = new Suspension({ track: 0.16, stiffness: 190, damping: 13, lean: 0.006, align: 0.8 });
  fatigue = 0;                                  // 0 fresh .. 1 worn out: only changes how the potato looks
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
  private lookTarget = new THREE.Vector2();
  private colorFrom = new THREE.Color(); private colorTo = new THREE.Color();
  private emFrom = new THREE.Color(); private emTo = new THREE.Color();
  private lookK = 1;
  private lastFacing = 0;
  private turnCool = 0;

  readonly variant: Variant;

  constructor(variant: Variant = 'raw') {
    this.variant = variant;
    this.skin = surface(new THREE.MeshStandardMaterial({ color: POTATO_LOOK.raw.color, roughness: 0.9, vertexColors: true }), { kind: 'potato', local: true });
    this.lids = surface(new THREE.MeshStandardMaterial({ roughness: 0.8 }), { kind: 'potatoLid', local: true });
    const dark = this.brow;
    this.bodyMesh = new THREE.Mesh(skins().rough, this.skin);
    this.body.position.y = 0.78;
    this.body.add(this.bodyMesh);
    this.root.add(this.body);

    // Face (front is +z). The mouth lies on the skin itself, so it never sinks in or floats.
    const fries = variant === 'fries', at = (x: number, y: number) => (fries ? Math.sqrt(Math.max(0.01, 0.4 ** 2 - x * x)) * 0.8 - 0.015 : frontDepth(x, y));
    const k = VARIANT_SCALE[variant];
    this.face = new Face({
      eye: { x: 0.158, y: 0.175, z: at(0.158, 0.175) * (k?.[2] ?? 1) - 0.035, r: 0.15, tall: 1.12, flat: 0.72, look: { iris: 0xc98a34, rim: 0x3a1c08 } },
      lid: this.lids, brow: { geo: browGeo, mat: dark, x: 0.17, y: 0.4, z: at(0.16, 0.38) * (k?.[2] ?? 1) + 0.035 },
      mouth: patchGeometry(0, -0.105, 0.44, 0.3, at).scale(...(k ?? [1, 1, 1])), mouthAspect: 0.44 / 0.3, mouthLook: { lip: 0x2c130a, inside: 0x5a1010 },
    });
    this.body.add(this.face.group);
    // Sweat: two drops that well up at the temples and run down.
    const water = new THREE.MeshStandardMaterial({ color: 0x9fdcff, roughness: 0.05, emissive: 0x3a7a9a, emissiveIntensity: 0.35 });
    for (const s of [-1, 1]) { const d = new THREE.Mesh(dropGeo, water); d.visible = false; d.userData.s = s; this.body.add(d); this.drops.push(d); }

    // Tiny limbs.
    const limb = new THREE.MeshStandardMaterial({ color: 0x5b3a24, roughness: 0.8 });
    for (let i = 0; i < 2; i++) {
      const hand = new THREE.Mesh(handGeo, limb); hand.scale.x = i === 0 ? -1 : 1;
      this.arms.push(new Limb(0.16, 0.16, 0.034, limb, hand, 0.024, true));
      this.legs.push(new Limb(0.15, 0.15, 0.046, limb, new THREE.Mesh(footGeo, limb), 0.034));
      this.root.add(this.arms[i].group, this.legs[i].group);
    }
    this.buildVariant(variant);
    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = o !== this.face.mouth; });
    this.setState(variant === 'fries' ? 'fried' : variant, 0);
  }

  // Five characters with their own silhouettes (Potato Hunt). Same face, limbs and animations.
  private buildVariant(v: Variant) {
    const M = (c: number, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, flatShading: true, ...o });
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); this.body.add(o); return o; };
    if (VARIANT_SCALE[v]) this.bodyMesh.scale.set(...VARIANT_SCALE[v]!);
    if (v === 'roasted') {
      // Baked-potato split with a melting butter pat, plus crust specks.
      for (const r of [0.6, -0.6]) { const cut = add(new THREE.BoxGeometry(0.42, 0.05, 0.07), M(0x5a2a10), 0, 0.53, -0.04); cut.rotation.y = r; }
      const butter = add(new THREE.BoxGeometry(0.16, 0.08, 0.16), M(0xfff0a0, { emissive: 0x403000, roughness: 0.3 }), 0, 0.58, -0.04);
      butter.rotation.set(0.1, 0.6, 0.05);
      const speck = new THREE.SphereGeometry(0.03, 5, 3), crust = M(0x6a3410);
      for (let i = 0; i < 9; i++) { const a = i * 2.4, y = -0.3 + (i % 4) * 0.18; add(speck, crust, Math.sin(a) * 0.42, y, Math.cos(a) * 0.36 - 0.05); }
    }
    if (v === 'burnt') {
      // Glowing ember cracks across the charcoal.
      const ember = M(0xff5a1f, { emissive: 0xff4010, emissiveIntensity: 1.4 });
      [[0.3, 0.25, -0.2, 0.7], [-0.36, -0.05, -0.1, -0.5], [0.1, -0.35, -0.3, 1.2], [-0.2, 0.38, -0.2, 0.3]].forEach(([x, y, z, r]) => {
        const c = add(new THREE.BoxGeometry(0.2, 0.025, 0.04), ember, x, y, z); c.rotation.set(0.4, r, r * 0.6);
      });
    }
    if (v === 'fries') {
      // A bundle of fries in a paper carton: one character, a tall spiky silhouette.
      this.bodyMesh.visible = false;
      // Thin fries of different lengths, fanned out so the gaps and tips read clearly.
      const goldTip = new THREE.MeshStandardMaterial({ color: 0xffd060, emissive: 0x6a4a00, emissiveIntensity: 0.6, roughness: 0.5, flatShading: true });
      const n = 11;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, ring = i % 2 ? 0.24 : 0.13, h = 0.78 + ((i * 37) % 5) * 0.07;
        const f = add(paint(new THREE.BoxGeometry(0.085, h, 0.085)), i % 3 ? this.skin : goldTip, Math.sin(a) * ring, 0.08 + h / 2 - 0.35, Math.cos(a) * ring * 0.8 - 0.06);
        f.rotation.set(Math.cos(a) * ring * 0.9, a, -Math.sin(a) * ring * 0.9);
      }
      const carton = add(new THREE.CylinderGeometry(0.42, 0.3, 0.62, 10, 1, true), M(0xc8302a, { side: THREE.DoubleSide, roughness: 0.6 }), 0, -0.3, -0.02);
      carton.scale.set(1, 1, 0.8);
      add(new THREE.CylinderGeometry(0.43, 0.43, 0.06, 10, 1, true), M(0xf4e9d4, { side: THREE.DoubleSide }), 0, 0.0, -0.02).scale.set(1, 1, 0.8);
    }
  }

  get position() { return this.root.position; }

  setState(s: PotatoState, blend = 0.7) {
    const L = POTATO_LOOK[s];
    this.state = s;
    this.colorFrom.copy(this.skin.color); this.colorTo.setHex(L.color);
    this.emFrom.copy(this.skin.emissive); this.emTo.setHex(L.emissive).multiplyScalar(L.emissiveI);
    this.skin.roughness = L.rough;
    // Charcoal skin would swallow a dark mouth and brows: they glow like embers and ash instead.
    this.face.lip = s === 'burnt' ? 0xc2502a : 0x2c130a; this.brow.color.setHex(s === 'burnt' ? 0x7a6a60 : 0x4a2c18);
    this.bodyMesh.geometry = SMOOTH.includes(s) ? skins().smooth : skins().rough;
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

  setExpression(e: Expression) { this.expression = e; this.face.dead = e === 'dead'; }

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

    const t = this.time, tired = this.fatigue * this.fatigue;
    let bob = 0, lean = 0, sy = 1, armL = 0.5, armR = 0.5, armX = 0, legA = 0, roll = 0, twist = 0, talk = 0, flat = 0;
    switch (this.pose) {
      case 'carry':                                    // the Mini Potato is held high above the head while running
      case 'run': {
        // Below about 60 % speed it waddles, above that it runs: longer strides, a flight phase, body thrown forward.
        const s = Math.min(1, this.speed01 * 1.3), run = THREE.MathUtils.smoothstep(this.speed01, 0.45, 0.8);
        this.phase += dt * (6.5 + this.speed01 * (7 + run * 2.5));
        const c = Math.sin(this.phase), air = Math.abs(c);
        legA = c * (0.72 + run * 0.4) * s; armX = -legA * (0.8 + run * 0.35);
        bob = (air * (0.05 + run * 0.085)) * s;
        lean = (0.07 + run * 0.17) * s; roll = Math.cos(this.phase) * (0.11 - run * 0.06) * s; twist = c * 0.16 * s;
        sy = 1 + (air - 0.62) * (0.07 + run * 0.09) * s;              // squash on the planted foot, stretch in the air
        armL = armR = 0.42 + run * 0.18; talk = air * (0.3 + run * 0.4);
        if (this.pose === 'carry') { armL = armR = 2.8; armX = -0.25; twist *= 0.3; }
        else if (this.speed01 < 0.05) this.pose = 'idle';
        break;
      }
      case 'idle': {
        // Breathing. When worn out it folds over its knees and heaves.
        const b = Math.sin(t * (2.4 + tired * 5));
        sy = 1 + b * (0.024 + tired * 0.035); lean = tired * 0.3; armX = -tired * 0.75; roll = Math.sin(t * 0.9) * 0.025;
        armL = armR = 0.45 - tired * 0.25 + b * 0.05; talk = b * (0.3 + tired * 0.7);
        if (this.speed01 > 0.08) this.pose = 'run';
        break;
      }
      case 'celebrate': {
        const j = Math.abs(Math.sin(t * 7));
        bob = j * 0.55; armL = armR = 2.6 + Math.sin(t * 14) * 0.3; legA = Math.sin(t * 7) * 0.5; roll = Math.sin(t * 7) * 0.14; twist = Math.sin(t * 3.5) * 0.4;
        sy = 1 + (j - 0.45) * 0.24; talk = j;
        break;
      }
      case 'fear': {
        // Cowering: knees knocking, hands at the mouth, shivering on the spot.
        const q = Math.sin(t * 40);
        sy = 0.92 + q * 0.018; roll = Math.sin(t * 33) * 0.03; lean = -0.12; armL = armR = 2.05; armX = 0.95 + q * 0.04; legA = q * 0.12; talk = q * 0.3;
        break;
      }
      case 'stuck': {
        lean = Math.sin(t * 18) * 0.15; armL = armR = 1.6 + Math.sin(t * 20) * 0.5; legA = Math.sin(t * 22) * 0.5; twist = Math.sin(t * 11) * 0.35; sy = 1 + Math.sin(t * 18) * 0.05; talk = 0.5;
        break;
      }
      case 'flat': { sy = 0.22; flat = 1.7; armL = armR = 1.5; break; }
      case 'faint': { roll = Math.PI / 2 * 0.95; armL = armR = 1.2; bob = -0.38; break; }
      case 'held': { legA = Math.sin(t * 20) * 0.8; armL = armR = 2 + Math.sin(t * 16) * 0.4; roll = Math.sin(t * 9) * 0.12; twist = Math.sin(t * 13) * 0.18; sy = 1.07 + Math.sin(t * 18) * 0.05; talk = 0.6 + Math.sin(t * 16) * 0.4; break; }
      case 'dash': {
        // A stretched bullet, arms swept back, legs a blur.
        this.phase += dt * 32;
        legA = Math.sin(this.phase) * 1.15; lean = 0.55; sy = 1.24; bob = -0.13; armL = armR = 0.75; armX = 1.75; twist = Math.sin(this.phase) * 0.06;
        break;
      }
      case 'confused': {
        roll = Math.sin(t * 2.2) * 0.18; armL = 0.4; armR = 2.3 + Math.sin(t * 9) * 0.15;
        if (Math.random() < dt * 1.5) this.lookAt(Math.random() * 2 - 1, 0.5);
        break;
      }
    }
    // Running and dashing tire it, standing lets it recover. Purely cosmetic.
    const work = this.pose === 'dash' ? 0.55 : (this.pose === 'run' || this.pose === 'carry') && this.speed01 > 0.7 ? 0.055 : this.pose === 'idle' ? -0.2 : -0.03;
    this.fatigue = THREE.MathUtils.clamp(this.fatigue + work * dt, 0, 1);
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
    sy *= 1 - THREE.MathUtils.clamp(this.sq, -0.4, 0.5);
    const sx = flat || 1 / Math.sqrt(sy);              // it keeps its volume: shorter always means wider
    this.body.scale.set(sx, sy, sx);
    const lift = bob + this.hop + sus.y;
    this.body.position.y = 0.78 * sy + lift;
    // Speeding up and braking tip the body on a soft spring, so it lags behind its own feet.
    this.sway.update(THREE.MathUtils.clamp((this.speed01 - this.lastSpeed) / Math.max(dt, 1e-3), -6, 6) * 0.045, dt); this.lastSpeed = this.speed01;
    this.body.rotation.x = damp(this.body.rotation.x, lean + sus.pitch, 22, dt) + this.sway.x * dt * 14;
    this.body.rotation.y = damp(this.body.rotation.y, twist, 16, dt);
    this.body.rotation.z = damp(this.body.rotation.z, roll + sus.roll, 9, dt);
    this.limbs(sx, sy, lift, armL, armR, armX, legA, standing, wy, dt);

    // Eyes: a threat in front of the potato beats idle glances.
    let lx = this.lookTarget.x, ly = this.lookTarget.y;
    if (this.threat) { this.c.copy(this.threat).applyMatrix4(this.inv); if (this.c.z > -0.5) { lx = THREE.MathUtils.clamp(this.c.x / Math.max(1, Math.abs(this.c.z)), -1, 1); ly = THREE.MathUtils.clamp((this.c.y - 0.8) / 3, -1, 1); } }
    this.gaze.x = damp(this.gaze.x, lx, 12, dt); this.gaze.y = damp(this.gaze.y, ly, 12, dt);
    if (Math.random() < dt * 0.4 && this.pose === 'idle') this.lookAt(Math.random() * 2 - 1, Math.random() * 2 - 1);
    const e = this.expression, scared = e === 'scared' || e === 'shock', spent = this.pose === 'dash' || OVER_FATIGUE.includes(e) ? 0 : THREE.MathUtils.smoothstep(this.fatigue, 0.45, 0.85);
    this.face.target = spent > 0 ? mixShape(LOOKS[e], LOOKS.exhausted, spent) : LOOKS[e];
    this.face.update(dt, this.gaze.x, this.gaze.y, talk, scared ? 1 : 0);
    this.lids.color.copy(this.skin.color); this.lids.emissive.copy(this.skin.emissive); this.lids.roughness = this.skin.roughness;
    // Sweat runs when frightened or worn out.
    const wet = Math.max(e === 'scared' ? 0.8 : e === 'exhausted' ? 1 : 0, spent);
    this.drops.forEach((d) => {
      const u = d.userData, s = u.s as number; u.k = (u.k ?? (s > 0 ? 0.5 : 0)) + dt * (0.55 + wet * 0.35);
      if (u.k >= 1) { u.k = 0; u.on = wet > 0.3; }
      d.visible = !!u.on && e !== 'dead'; if (!d.visible) return;
      const y = 0.4 - u.k * u.k * 0.5, x = s * (0.315 + Math.sin(Math.min(1, u.k * 1.2) * Math.PI) * 0.045);
      d.position.set(x, y, frontDepth(x, y) * (this.bodyMesh.scale.z) + 0.004); d.scale.setScalar(Math.min(1, u.k * 6) * (1 - Math.max(0, u.k - 0.85) / 0.15) * 1.15 + 1e-3);
    });
  }
  private sway = new Spring(120, 9); private lastSpeed = 0;
  private gaze = new THREE.Vector2();

  // Arms and legs: the pose gives each hand and foot a goal, the terrain or a reach target corrects it, IK bends the joint.
  private limbs(sx: number, sy: number, lift: number, armL: number, armR: number, armX: number, legA: number, standing: boolean, wy: number, dt: number) {
    this.inv.copy(this.root.matrixWorld).invert();
    const running = this.pose === 'run' || this.pose === 'carry' || this.pose === 'dash';
    this.counter = this.pose === 'run' ? -1 : 1;          // arms swing against each other only in a gait
    this.reachK = damp(this.reachK, this.reach ? 1 : 0, 10, dt);
    this.arms.forEach((arm, i) => {
      const s = i === 0 ? -1 : 1, spread = i === 0 ? armL : armR, L = 0.3, swing = i === 0 ? armX : armX * this.counter;
      this.a.set(s * 0.4 * Math.min(1.25, sx), 0.82 * sy + lift, 0).applyAxisAngle(X, this.body.rotation.x * 0.5);
      this.b.set(s * Math.sin(spread) * L, -Math.cos(spread) * L, 0).applyAxisAngle(X, swing).add(this.a);
      if (i === 1 && this.reach) this.reachAt.copy(this.reach).applyMatrix4(this.inv);
      if (i === 1 && this.reachK > 0.01) this.b.lerp(this.reachAt, this.reachK);
      arm.set(this.a, this.b, this.c.set(s * 0.6, -0.2, -1));
    });
    this.legs.forEach((leg, i) => {
      const s = i === 0 ? -1 : 1, sw = i === 0 ? legA : -legA;
      // The hips are the underside of the body, wherever the lean and the stretch have taken it.
      const rx = this.body.rotation.x, down = 0.44 * sy;
      if (this.pose === 'faint' || this.pose === 'flat') this.a.set(s * 0.16, 0.34 + lift, 0); else this.a.set(s * 0.16, 0.78 * sy + lift - Math.cos(rx) * down, -Math.sin(rx) * down);
      this.b.set(s * 0.17, this.a.y - 0.26 * Math.cos(sw), this.a.z * 0.6 - Math.sin(sw) * 0.28);
      if (standing) {
        // Ray straight down under this foot; the swinging foot is lifted, the planted one sits on what it finds.
        this.c.copy(this.b).applyMatrix4(this.root.matrixWorld);
        const swing = running ? Math.max(0, Math.cos(this.phase) * s) * Math.min(1, Math.abs(legA) + 0.4) : 0;
        this.b.y = THREE.MathUtils.clamp(this.ground!.cast(this.c.x, this.c.z, wy + 0.5).y - TILE_TOP - wy, -0.12, 0.3) + 0.075 + swing * 0.13;
      }
      leg.set(this.a, this.b, this.c.set(s * 0.15, 0, 1));
      leg.end.rotation.x = THREE.MathUtils.clamp(sw * 0.55, -0.35, 0.7);        // toes up as the foot lands, heel up as it pushes off
      leg.group.visible = this.pose !== 'flat';
    });
    const side = Math.sign(Math.sin(this.phase));
    if (running && standing && side !== this.stepSide && this.speed01 > 0.2) { this.stepSide = side; this.a.setFromMatrixPosition(this.root.matrixWorld); this.onFoot?.(this.a.x, this.a.z); }
  }
  private reachAt = new THREE.Vector3(); private counter = 1;
}
const X = new THREE.Vector3(1, 0, 0);
const VARIANT_SCALE: Partial<Record<Variant, [number, number, number]>> = { peeled: [1.08, 0.92, 1.1], roasted: [0.96, 1.04, 1.02], burnt: [0.94, 0.9, 0.92] };
