import * as THREE from 'three';
import { PAL } from '../config/palette';
import { angleLerp, damp } from '../utils/tween';
import { surface, pbr, cloneMat } from '../graphics/MaterialLibrary';
import { ChefIK, type IKGoals } from '../animation/CharacterIK';
import { Cloth } from '../physics/ClothSimulation';
import { Q } from '../graphics/QualityManager';
import type { Ground } from '../physics/GroundingSystem';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { Spring } from '../physics/SpringDamper';
import { Face, REST, patchGeometry, type Shape } from './Face';
import * as B from './ChefBuild';

// The obsessed chef: oversized, built from grouped meshes and animated procedurally
// (no rigged model needed). Poses drive walk, run, trap placing, capture, anger and victory.

export type ChefPose = 'idle' | 'walk' | 'place' | 'grab' | 'lift' | 'angry' | 'victory' | 'stunned' | 'lurk';

// The rigged Poly Molly prison cook, registered once the assets have loaded. Each Chef gets its own
// SkeletonUtils clone and AnimationMixer. If the file failed to load, the procedural chef below is used.
type RigSource = { make: () => THREE.Object3D | null; clips: THREE.AnimationClip[] };
let RIG: RigSource | null = null;
export function useChefModel(src: RigSource | null) {
  RIG = null;
  const base = src && src.clips.length ? src.make() : null; if (!base) return;
  B.prepareChef(base);                                   // one merged, reshaped body that every Chef clones
  RIG = { make: () => skeletonClone(base), clips: src!.clips };
}
const GRIP = new THREE.Vector3(0, -0.7, 0.1), HOLD = new THREE.Vector3(0, 0.5, 0);
const RIG_SCALE = 1.55;   // 1.93 m cook → about 3 m: an oversized, cartoon-menacing chef

interface Pin { i: number; j: number; bone: THREE.Object3D; at: THREE.Vector3 }
interface Rig {
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: Record<string, THREE.AnimationAction>;
  current: THREE.AnimationAction | null;
  hand: THREE.Object3D;
  head: THREE.Object3D;
  spine: THREE.Object3D | null;
  mats: THREE.MeshStandardMaterial[];
  lastT: number;
}

// What his face does in each pose. `hunt` is the grin he wears while running someone down.
const F = (o: Partial<Shape>): Shape => ({ ...REST, tongue: 1, ...o });
const FACES: Record<ChefPose | 'hunt', Shape> = {
  idle: F({ lid: 0.36, low: 0.2, tilt: 0.6, brow: -0.1, smile: -0.3, width: 0.55 }),
  walk: F({ lid: 0.34, low: 0.26, tilt: 0.75, brow: -0.2, smile: 0.35, width: 0.6, skew: 0.12 }),
  hunt: F({ lid: 0.06, low: 0.34, tilt: 1.05, brow: 0.1, pupil: 0.62, smile: 0.7, open: 0.72, width: 0.95, teeth: 2, veins: 0.45 }),
  grab: F({ lid: 0, low: 0.2, tilt: 0.95, brow: 0.6, pupil: 0.45, smile: 0.55, open: 1, width: 0.95, teeth: 1, veins: 0.6 }),
  lift: F({ lid: 0.42, low: 0.7, tilt: 0.35, brow: 0.5, smile: 0.7, open: 0.85, width: 0.95, teeth: 1 }),
  victory: F({ lid: 0.5, low: 0.8, tilt: -0.1, brow: 0.7, smile: 0.75, open: 0.9, width: 0.95, teeth: 1 }),
  angry: F({ lid: 0.04, low: 0.4, tilt: 1.25, brow: -0.3, pupil: 0.55, smile: -0.5, open: 0.8, width: 0.9, teeth: 2, tremble: 0.7, veins: 1 }),
  stunned: F({ lid: 0.14, low: 0.1, tilt: -0.7, uneven: 0.8, brow: 0.7, pupil: 0.4, smile: -0.15, open: 0.5, width: 0.5, tongue: 2 }),
  lurk: F({ lid: 0.52, low: 0.45, tilt: 0.95, brow: -0.3, pupil: 0.8, smile: 0.6, open: 0.36, width: 0.9, teeth: 2 }),
  place: F({ lid: 0.42, low: 0.3, tilt: 0.3, uneven: 0.35, smile: 0.2, open: 0.24, width: 0.4, skew: 0.15, tongue: 2 }),
};

// The smile that never leaves the horror chef's face.
const GRIN = F({ lid: 0.1, low: 0.3, tilt: 0.95, brow: -0.1, pupil: 0.6, smile: 0.72, open: 0.42, width: 1, teeth: 2, veins: 0.9 });

export class Chef {
  readonly root = new THREE.Group();
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private arms: THREE.Group[] = [];
  private legs: THREE.Group[] = [];
  readonly handR = new THREE.Object3D();   // holds the potato when captured
  private skin!: THREE.MeshStandardMaterial;
  private brows: THREE.Mesh[] = [];
  private eyes: THREE.Mesh[] = [];
  readonly radius = 0.75;
  pose: ChefPose = 'idle';
  facing = 0;
  speed01 = 0;
  private phase = 0;
  private t = 0;
  private stepSide = 0;
  onStep: (() => void) | null = null;
  // Visual-only inputs: what he stands on, what he watches, what he grabs for, what he brushes past.
  ground: Ground | null = null;
  look: THREE.Vector3 | null = null;
  touch: THREE.Vector3 | null = null;
  chase = 0;                                    // 0..1: how hard he leans into a chase
  onFoot: ((x: number, z: number) => void) | null = null;
  private goals: IKGoals = { look: null, grab: null, touch: null, hold: null, place: false };
  private carried: { obj: THREE.Object3D; from: THREE.Vector3; t: number } | null = null;
  private wp = new THREE.Vector3();
  private step() { this.onStep?.(); this.ik?.susp.impact(0.35); this.hatX.kick(0.9); this.flare.kick(1.1); if (this.onFoot) { this.root.getWorldPosition(this.wp); this.onFoot(this.wp.x, this.wp.z); } }
  ik: ChefIK | null = null;
  private cloth: { c: Cloth; pins: Pin[] }[] = [];
  private bones: Record<string, THREE.Object3D | null> = {};
  private face: Face | null = null; private headG: THREE.Group | null = null; private hat: THREE.Mesh | null = null; private stache: THREE.Mesh[] = [];
  private hatX = new Spring(120, 7); private hatZ = new Spring(120, 7); private flare = new Spring(210, 9); private lastYaw = 0; private twitch = 2;
  private horror = false; private swap: { mesh: THREE.Mesh; geo: (evil: boolean) => THREE.BufferGeometry }[] = []; private apron: THREE.MeshStandardMaterial | null = null;

  private rig: Rig | null = null;

  constructor(silhouette = false) {
    const made = RIG?.make();
    if (made) { this.buildRig(made, silhouette); return; }
    const M = (c: number, r = 0.8) => new THREE.MeshStandardMaterial({ color: silhouette ? 0x0b0a10 : c, roughness: r, flatShading: true });
    this.skin = new THREE.MeshStandardMaterial({ color: silhouette ? 0x0b0a10 : 0xe7ae86, roughness: 0.7, flatShading: true });
    const jacket = M(PAL.cream), apron = M(0xe9dcc2), trousers = M(0x2c2733), boots = M(0x1c1612), brown = M(0x3a2416), pan = M(0x2b2b33, 0.4);
    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
      const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; parent.add(o); return o;
    };

    // Legs.
    for (const s of [-1, 1]) {
      const leg = new THREE.Group(); leg.position.set(s * 0.32, 1.05, 0);
      add(leg, new THREE.CylinderGeometry(0.17, 0.15, 0.85, 8), trousers, 0, -0.43, 0);
      const boot = add(leg, new THREE.BoxGeometry(0.34, 0.22, 0.52), boots, 0, -0.92, 0.08);
      boot.scale.set(1, 1, 1);
      this.legs.push(leg); this.root.add(leg);
    }
    // Torso: jacket, round belly, apron, buttons.
    this.torso.position.y = 1.05;
    this.root.add(this.torso);
    add(this.torso, new THREE.CylinderGeometry(0.58, 0.72, 1.25, 12), jacket, 0, 0.62, 0);
    const belly = add(this.torso, new THREE.SphereGeometry(0.72, 14, 10), jacket, 0, 0.45, 0.08); belly.scale.set(1, 0.85, 0.95);
    const ap = add(this.torso, new THREE.CylinderGeometry(0.76, 0.78, 1.05, 14, 1, true, -0.9, 1.8), apron, 0, 0.32, 0.06);
    (ap.material as THREE.Material).side = THREE.DoubleSide;
    for (const y of [0.85, 1.05]) for (const s of [-1, 1]) add(this.torso, new THREE.SphereGeometry(0.05, 6, 4), brown, s * 0.18, y, 0.6);
    add(this.torso, new THREE.TorusGeometry(0.42, 0.06, 6, 16), M(0xb8462e), 0, 1.24, 0).rotation.x = Math.PI / 2; // neckerchief

    // Head with moustache, nose, brows and the tall hat.
    this.head.position.y = 1.62;
    this.torso.add(this.head);
    add(this.head, new THREE.SphereGeometry(0.46, 14, 12), this.skin, 0, 0.3, 0);
    add(this.head, new THREE.SphereGeometry(0.13, 8, 6), M(0xd9826a), 0, 0.27, 0.46);
    for (const s of [-1, 1]) {
      const st = add(this.head, new THREE.TorusGeometry(0.17, 0.065, 6, 10, Math.PI * 0.9), brown, s * 0.15, 0.13, 0.4);
      st.rotation.set(0, s * 0.2, s > 0 ? 0.2 : Math.PI - 0.2);
      const eye = add(this.head, new THREE.SphereGeometry(0.06, 8, 6), M(0x111111, 0.2), s * 0.16, 0.42, 0.4);
      this.eyes.push(eye);
      const brow = add(this.head, new THREE.BoxGeometry(0.2, 0.06, 0.06), brown, s * 0.17, 0.53, 0.4);
      this.brows.push(brow);
      add(this.head, new THREE.SphereGeometry(0.07, 6, 4), M(0xe88f84), s * 0.28, 0.25, 0.36);
    }
    const hat = M(0xffffff, 0.6);
    add(this.head, new THREE.CylinderGeometry(0.4, 0.42, 0.5, 14), hat, 0, 0.86, 0);
    [[0, 1.25, 0, 0.36], [0.24, 1.18, 0.08, 0.27], [-0.24, 1.18, 0.05, 0.27], [0.05, 1.2, -0.22, 0.28], [-0.06, 1.38, 0.05, 0.24]]
      .forEach(([x, y, z, r]) => add(this.head, new THREE.SphereGeometry(r, 10, 8), hat, x, y, z));

    // Arms with oversized hands; the right hand carries a frying pan.
    for (const s of [-1, 1]) {
      const arm = new THREE.Group(); arm.position.set(s * 0.78, 2.15, 0);
      add(arm, new THREE.CylinderGeometry(0.15, 0.13, 0.85, 8), jacket, 0, -0.42, 0);
      const hand = add(arm, new THREE.SphereGeometry(0.23, 10, 8), this.skin, 0, -0.92, 0.05);
      if (s > 0) {
        hand.add(this.handR); this.handR.position.set(0, -0.1, 0.35);
        const panG = new THREE.Group(); panG.position.set(0, -0.05, 0.12); panG.rotation.x = -0.4;
        add(panG, new THREE.CylinderGeometry(0.06, 0.06, 0.55, 6), brown, 0, 0, 0.3).rotation.x = Math.PI / 2;
        add(panG, new THREE.CylinderGeometry(0.42, 0.36, 0.09, 16), pan, 0, 0, 0.8);
        hand.add(panG);
        this.pan = panG;
      }
      this.arms.push(arm); this.torso.parent!.add(arm);
    }
    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
  }
  private pan: THREE.Group | null = null;

  get position() { return this.root.position; }

  setAngry(k: number) {
    // A flush, not a lamp: in the dark of horror mode only the eyes may glow.
    if (this.rig) { const q = this.horror ? k * 0.2 : k; this.rig.mats.forEach((m, i) => m.emissive.setRGB((i ? 0.2 : 0.1) * q, 0.012 * q, 0)); return; }
    this.skin.emissive.setRGB(0.5 * k, 0.02 * k, 0);
  }
  showPan(v: boolean) { if (this.pan) this.pan.visible = v; }

  // ---------- rigged chef ----------
  private buildRig(model: THREE.Object3D, silhouette: boolean) {
    model.scale.setScalar(RIG_SCALE);
    this.root.add(model);
    // GLTFLoader strips ':' from node names, so 'mixamorig:Head' arrives as 'mixamorigHead'.
    const bone = (n: string) => model.getObjectByName(`mixamorig${n}`) ?? model.getObjectByName(`mixamorig:${n}`) ?? null;
    const head = bone('Head'), hand = bone('RightHand');
    const mats: THREE.MeshStandardMaterial[] = [];
    const black = new THREE.MeshStandardMaterial({ color: 0x0b0a10, roughness: 1 });
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (silhouette) { m.material = black; return; }
      const own = surface((m.material as THREE.MeshStandardMaterial).clone(), { kind: 'chef', local: true });   // private copy so the anger tint is per chef
      own.userData.keep = false;
      mats.push(own); m.material = own;
    });
    const mixer = new THREE.AnimationMixer(model);
    const actions: Record<string, THREE.AnimationAction> = {};
    for (const c of RIG!.clips) actions[c.name] = mixer.clipAction(c);

    const M = (c: number, r = 0.7) => new THREE.MeshStandardMaterial({ color: silhouette ? 0x0b0a10 : c, roughness: r, flatShading: true });
    if (head) this.buildHead(head, bone('Spine2'), bone('Hips'), mats, silhouette ? black : null);
    if (hand && !silhouette) {
      // Frying pan in the right hand. In the cook's rig the hand's local -Z runs down the arm.
      const panG = new THREE.Group();
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.26, 6), M(0x4a2e1a));
      handle.position.y = 0.13;
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.17, 0.05, 18), surface(new THREE.MeshStandardMaterial({ color: 0x8a8894, roughness: 0.4, metalness: 0.9 }), { kind: 'polished', local: true }));
      dish.position.y = 0.44;
      const inside = new THREE.Mesh(new THREE.CircleGeometry(0.17, 18), M(0x2a2830, 0.5));
      inside.rotation.x = -Math.PI / 2; inside.position.y = 0.466;
      panG.add(handle, dish, inside); panG.rotation.set(-Math.PI / 2, 0, 0.3);
      hand.add(panG); this.pan = panG;
      const knife = new THREE.Group(); knife.rotation.copy(panG.rotation); knife.visible = false;
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.023, 0.25, 8), M(0x2e1a10)); grip.position.y = 0.125;
      knife.add(grip, new THREE.Mesh(B.cleaverGeometry(), surface(new THREE.MeshStandardMaterial({ color: 0xa9a4a0, roughness: 0.5, metalness: 0.9 }), { kind: 'rust', local: true })));
      knife.traverse((o) => (o.castShadow = true)); hand.add(knife); this.tool = knife;
    }
    this.root.add(this.handR);
    this.rig = { model, mixer, actions, current: null, hand: hand ?? model, head: head ?? model, spine: bone('Spine1'), mats, lastT: 0 };
    for (const n of ['Hips', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot']) this.bones[n] = bone(n);
    this.ik = new ChefIK(this.root, model, bone);
    if (!silhouette && this.bones.Hips) this.dressCloth(this.bones.Hips, bone);
    this.play('idle', 0);
  }

  // Sculpted head, toque, moustache and clothing details, each riding on its bone.
  private buildHead(head: THREE.Object3D, chest: THREE.Object3D | null, hips: THREE.Object3D | null, mats: THREE.MeshStandardMaterial[], black: THREE.Material | null) {
    const mat = (kind: string, r: number) => { const m = surface(new THREE.MeshStandardMaterial({ roughness: r, vertexColors: true }), { kind, local: true }); if (!black) mats.push(m); return m; };
    const skin = black ?? mat('chefHead', 0.72), cloth = black ?? surface(new THREE.MeshStandardMaterial({ roughness: 0.95, vertexColors: true }), { kind: 'linen', local: true });
    const hair = black ?? new THREE.MeshStandardMaterial({ roughness: 0.55, vertexColors: true });
    const put = (to: THREE.Object3D, geo: (evil: boolean) => THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.Mesh(geo(false), m); o.castShadow = true; to.add(o); this.swap.push({ mesh: o, geo }); return o; };
    const g = this.headG = new THREE.Group(); g.scale.setScalar(1.2); head.add(g);
    put(g, B.headGeometry, skin);
    this.hat = put(g, B.hatGeometry, cloth); this.hat.position.y = B.HAT_Y; this.hat.rotation.x = -0.09;
    for (const s of [-1, 1]) { const m = new THREE.Mesh(B.stacheGeometry(), hair); m.position.set(s * 0.004, 0.094, B.headFront(0, 0.094) + 0.006); m.scale.x = s; m.castShadow = true; g.add(m); this.stache.push(m); }
    if (chest) put(chest, B.chestGeometry, cloth);
    if (hips) put(hips, B.waistGeometry, cloth);
    const E = B.FACE, lid = black ?? surface(new THREE.MeshStandardMaterial({ color: 0xe0a47e, roughness: 0.7 }), { kind: 'chefLid', local: true });
    this.face = new Face({
      eye: { x: E.eyeX, y: E.eyeY, z: B.headFront(E.eyeX, E.eyeY) - 0.012, r: E.eyeR, tall: 1.05, flat: 0.72, look: { iris: 0x7f8f4a, rim: 0x20260f } },
      lid, brow: { geo: B.browGeometry(), mat: hair, x: 0.064, y: 0.262, z: B.headFront(0.05, 0.255) + 0.006 },
      mouth: patchGeometry(0, E.mouthY, E.mouthW, E.mouthH, B.headFront, 0.004), mouthAspect: E.mouthW / E.mouthH, mouthLook: { lip: 0x5a2318, inside: 0x3a0a0a },
    });
    this.lid = lid as THREE.MeshStandardMaterial; g.add(this.face.group);
    // The menu silhouette keeps its secrets: only the eyes catch the light.
    if (black) { this.face.mouth.visible = false; this.face.white = 0x0b0a10; this.face.iris = 0xff7a24; this.face.glow = 2.5; }
  }
  private lid: THREE.MeshStandardMaterial | null = null;

  // THE LAST POTATO: same man, gone wrong. Hollow face, burning eyes, filed teeth, filthy whites and a cleaver.
  setHorror(on: boolean) {
    if (on === this.horror || !this.rig || !this.face) return;
    this.horror = on;
    this.swap.forEach((s) => (s.mesh.geometry = s.geo(on)));
    this.face.iris = on ? 0xff5a18 : 0x7f8f4a; this.face.glow = on ? 2.4 : 0; this.face.white = on ? 0xb9a884 : 0xfffaf0; this.face.sharp = on ? 1 : 0; this.face.lip = on ? 0x2a0c0a : 0x5a2318;
    this.lid!.color.setHex(on ? 0x8a6a5a : 0xe0a47e);
    this.rig.mats[0].color.setHex(on ? 0x94988c : 0xffffff);
    if (this.apron) { this.apron.map = B.apronTexture(on); this.apron.color.setHex(on ? 0xcfc4ae : 0xffffff); }
    const was = this.pan?.visible ?? true; if (this.pan && this.tool) { this.pan.visible = false; [this.pan, this.tool] = [this.tool, this.pan]; this.pan.visible = was; }
  }
  private tool: THREE.Group | null = null;          // whichever of pan and cleaver he is not holding

  // The apron: the bib is pinned to the chest and belly, the skirt below the waist is a free Verlet sheet pushed around by
  // the legs. A kitchen towel hangs from the string.
  private dressCloth(hips: THREE.Object3D, bone: (n: string) => THREE.Object3D | null) {
    this.root.updateMatrixWorld(true);
    const S = RIG_SCALE, linen = cloneMat(pbr('fabric')) as THREE.MeshStandardMaterial, towel = cloneMat(pbr('fabric')) as THREE.MeshStandardMaterial;
    surface(linen, { kind: 'linen', local: true }); surface(towel, { kind: 'linen', local: true });
    linen.side = towel.side = THREE.DoubleSide; linen.map = B.apronTexture(false); linen.color.setHex(0xffffff); this.apron = linen; towel.color.setHex(0xa8432e);
    const add = (nx: number, ny: number, at: (u: number, v: number) => THREE.Vector3, m: THREE.Material, rows: (THREE.Object3D | null)[]) => {
      const c = new Cloth({ nx, ny, rest: at, material: m, wind: 0.5, damping: 0.965, pinned: (_i, j) => j < rows.length }), pins: Pin[] = [];
      rows.forEach((b, j) => { for (let i = 0; i < nx; i++) { const to = b ?? hips; pins.push({ i, j, bone: to, at: to.worldToLocal(at(i / (nx - 1), j / (ny - 1))) }); } });
      this.root.add(c.mesh); this.cloth.push({ c, pins });
    };
    const NY = 12, W = 4 / (NY - 1), waist = 1.035;
    const front = (x: number, y: number) => Math.max(0.03, B.torsoFront(x, y));
    add(9, NY, (u, k) => {
      const t = Math.min(1, k / W), d = Math.max(0, (k - W) / (1 - W)), y = k <= W ? 1.262 - t * (1.262 - waist) : waist - d * 0.52;
      const half = k <= W ? 0.1 + 0.1 * t * t : 0.2 + d * 0.045, x = (u - 0.5) * 2 * half;
      const z = (k <= W ? front(x, y) : THREE.MathUtils.lerp(front(x, waist), front(x * 0.8, waist) - 0.02, d)) + 0.014 + (k > W ? 0.012 * Math.min(1, d * 6) : 0);
      return new THREE.Vector3(x * S, y * S, z * S);
    }, linen, [bone('Spine2'), bone('Spine1'), bone('Spine1'), bone('Spine'), hips]);
    add(4, 6, (u, k) => new THREE.Vector3((-0.285 - k * 0.01) * S, (1.03 - k * 0.3) * S, (0.03 + (u - 0.5) * 0.13) * S), towel, [hips]);
  }

  private updateCloth(dt: number) {
    if (!this.cloth.length) return;
    const J = this.bones, S = RIG_SCALE, balls: { x: number; y: number; z: number; r: number }[] = [];
    const push = (p: THREE.Vector3, r: number) => balls.push({ x: p.x, y: p.y, z: p.z, r: r * S });
    const p = new THREE.Vector3(), q = new THREE.Vector3();
    push(p.setFromMatrixPosition(J.Hips!.matrixWorld), 0.235);
    for (const s of ['Left', 'Right']) {
      const a = p.setFromMatrixPosition(J[`${s}UpLeg`]!.matrixWorld).clone(), b = q.setFromMatrixPosition(J[`${s}Leg`]!.matrixWorld).clone(), c = new THREE.Vector3().setFromMatrixPosition(J[`${s}Foot`]!.matrixWorld);
      push(a.clone().lerp(b, 0.35), 0.15); push(a.clone().lerp(b, 0.75), 0.135); push(b.clone(), 0.125); push(b.lerp(c, 0.4), 0.11);
    }
    for (const k of this.cloth) {
      for (const n of k.pins) k.c.setPin(n.i, n.j, p.copy(n.at).applyMatrix4(n.bone.matrixWorld));
      k.c.balls.length = 0; k.c.balls.push(...balls); k.c.update(dt);
    }
  }

  // Takes hold of a potato the game has already caught: it travels from where it stood into his hand.
  grip(obj: THREE.Object3D) {
    obj.updateWorldMatrix(true, false); this.handR.updateWorldMatrix(true, false);
    const from = this.handR.worldToLocal(obj.getWorldPosition(new THREE.Vector3()));
    this.handR.add(obj); obj.position.copy(from); obj.rotation.set(0, Math.PI, 0);
    this.carried = { obj, from, t: 0 };
  }

  private play(name: string, fade = 0.2, timeScale = 1) {
    const r = this.rig!;
    const a = r.actions[name] ?? r.actions.idle;
    if (!a) return;
    a.timeScale = timeScale;
    if (r.current === a) return;
    a.reset().fadeIn(fade).play();
    r.current?.fadeOut(fade);
    r.current = a;
  }

  private at = new THREE.Vector3(); private was = new THREE.Vector3(); private pace = 0; private hunt = 0;

  private updateRig(dt: number) {
    this.root.getWorldPosition(this.at); const gone = Math.hypot(this.at.x - this.was.x, this.at.z - this.was.z) / Math.max(dt, 1e-3); this.was.copy(this.at);
    if (gone < 12) this.pace = damp(this.pace, gone, 9, dt);             // a teleport is not a sprint
    const r = this.rig!, t = this.t;
    let clip = 'idle', ts = 1, bob = 0, wob = 0, lean = 0;
    switch (this.pose) {
      case 'walk': {
        // Playback follows the ground he really covers (the clips stride at 2.04 and 3.76 m/s), so planted feet do not slide.
        const v = this.pace > 0.3 ? this.pace : this.speed01 * 5.4;
        if (v > (r.current === r.actions.run ? 2.6 : 3)) { clip = 'run'; ts = THREE.MathUtils.clamp(v / 3.76, 0.75, 1.6); } else { clip = 'walk'; ts = THREE.MathUtils.clamp(v / 2.04, 0.5, 1.5); }
        const k = r.current ? (r.current.time / r.current.getClip().duration) * Math.PI * 2 : 0, w = Math.min(1, v / 3);
        wob = Math.sin(k) * 0.035 * w; bob = Math.abs(Math.sin(k)) * 0.05 * w;           // a heavy man rolls from foot to foot
        if (this.speed01 < 0.05) this.pose = 'idle';
        break;
      }
      case 'idle': if (this.speed01 > 0.08) this.pose = 'walk'; break;
      case 'lurk': ts = 0.6; lean = 0.18; break;
      case 'place': clip = 'chop'; ts = 1.2; lean = 0.25; break;
      case 'grab': clip = 'carry'; lean = 0.3; break;
      case 'lift': clip = 'carry'; bob = Math.abs(Math.sin(t * 6)) * 0.1; break;
      case 'angry': clip = 'chop'; ts = 2.4; bob = Math.abs(Math.sin(t * 12)) * 0.22; wob = Math.sin(t * 24) * 0.06;
        if (Math.sin(t * 12) > 0.95) this.step(); break;
      case 'victory': clip = 'wave'; ts = 1.4; bob = Math.abs(Math.sin(t * 6)) * 0.18; break;
      case 'stunned': ts = 0.4; wob = Math.sin(t * 8) * 0.12; break;
    }
    // Closing in on a potato he can see: any mode gets the chase pose, the mode's own value only makes it stronger.
    const near = this.pose === 'walk' && this.look ? THREE.MathUtils.clamp(1.4 - this.look.distanceTo(this.at) / 6, 0, 1) : 0;
    this.hunt = damp(this.hunt, this.pose === 'walk' ? Math.max(this.chase, near) : 0, 5, dt);
    this.play(clip, 0.2, ts);
    this.ik!.before(); r.mixer.update(dt); this.ik!.after();
    // Heavy footsteps in sync with the gait (two per cycle).
    const cur = r.current;
    if (cur && (clip === 'walk' || clip === 'run')) {
      const k = (cur.time / cur.getClip().duration) % 1;
      if ((r.lastT < 0.25 && k >= 0.25) || (r.lastT < 0.75 && k >= 0.75)) this.step();
      r.lastT = k;
    }
    const ik = this.ik!, g = this.goals;
    if (this.carried && this.carried.obj.parent !== this.handR) this.carried = null;    // thrown in the pot
    g.look = this.pose === 'stunned' ? null : this.look; g.touch = this.pose === 'walk' ? this.touch : null; g.place = this.pose === 'place';
    g.grab = this.pose === 'grab' ? this.look : null;
    g.hold = this.carried ? this.carried.obj.getWorldPosition(this.held).add(HOLD) : null;
    this.root.updateWorldMatrix(true, false);
    const drop = ik.body(this.ground, g, dt);
    r.model.position.y = bob + drop;
    r.model.rotation.z = wob + (this.ground ? ik.susp.roll : 0);
    // With IK the bend comes from the spine, so the whole body no longer tips over like a plank.
    r.model.rotation.x = damp(r.model.rotation.x, g.grab || g.place ? 0 : lean, 8, dt) + (this.ground ? ik.susp.pitch * 0.12 : 0);
    // handR follows the hand bone but stays unscaled, so whatever it holds keeps its size.
    r.model.updateMatrixWorld(true);
    ik.solve(this.ground, g, dt, this.hunt, this.horror ? 0.3 : 0);
    this.updateFace(dt);
    this.updateCloth(dt);
    const w = r.hand.getWorldPosition(new THREE.Vector3());
    this.root.worldToLocal(w);
    this.handR.position.set(w.x, w.y + 0.55, w.z + 0.36);
    const c = this.carried;
    if (c && c.t < 1) { c.t = Math.min(1, c.t + dt / 0.28); const e = c.t * c.t * (3 - 2 * c.t); c.obj.position.copy(c.from).lerp(GRIP, e); }
  }
  private held = new THREE.Vector3();

  private updateFace(dt: number) {
    const f = this.face; if (!f) return;
    const t = this.t, p = this.pose, hunting = p === 'walk' && this.hunt > 0.35, laugh = p === 'lift' || p === 'victory';
    f.target = this.horror && (p === 'idle' || p === 'lurk' || (p === 'walk' && !hunting)) ? GRIN : FACES[hunting ? 'hunt' : p];
    let gx = Math.sin(t * 0.6) * 0.35, gy = 0, talk = 0;
    if (this.look) { this.wp.copy(this.look); this.headG!.worldToLocal(this.wp); if (this.wp.z > 0) { gx = THREE.MathUtils.clamp(this.wp.x / this.wp.z, -1, 1); gy = THREE.MathUtils.clamp((this.wp.y - 0.19) / this.wp.z, -1, 1); } }
    if (p === 'stunned') { gx = Math.cos(t * 9); gy = Math.sin(t * 9); }
    if (laugh) talk = Math.sin(t * 17) * 0.7 * (0.6 + 0.4 * Math.sin(t * 2.3)); else if (hunting) talk = Math.sin(t * 11) * 0.25; else if (p === 'angry') talk = Math.sin(t * 21) * 0.2;
    f.update(dt, gx, gy, talk, p === 'angry' || p === 'grab' ? 0.8 : 0);
    // Hat and moustache follow late: head turns, footsteps and laughter set them swinging.
    const yaw = this.root.rotation.y, turn = THREE.MathUtils.clamp(Math.atan2(Math.sin(yaw - this.lastYaw), Math.cos(yaw - this.lastYaw)) / Math.max(dt, 1e-3), -8, 8); this.lastYaw = yaw;
    this.hat!.rotation.z = this.hatZ.update(turn * 0.035 + (laugh ? Math.sin(t * 17) * 0.04 : 0), dt); this.hat!.rotation.x = -0.09 + this.hatX.update(-Math.min(1, this.speed01) * 0.06 * (p === 'walk' ? 1 : 0), dt);
    this.flare.update(f.now.smile * 0.3 + Math.max(0, f.now.tilt - 0.9) * 0.4 + talk * 0.12, dt); this.stache.forEach((m, i) => (m.rotation.z = (i ? 1 : -1) * this.flare.x));
    // Horror: the head snaps to one side now and then, too fast to be right.
    if (this.horror && !Q.reducedMotion) { if ((this.twitch -= dt) < -0.22) this.twitch = 1.5 + Math.random() * 4; this.headG!.rotation.z = damp(this.headG!.rotation.z, this.twitch < 0 ? 0.42 : 0.05, 26, dt); }
  }

  faceTowards(x: number, z: number) { this.facing = Math.atan2(x - this.root.position.x, z - this.root.position.z); }

  update(dt: number) {
    this.t += dt;
    const t = this.t;
    if (!this.rig && this.carried) this.carried.obj.position.copy(GRIP);
    this.root.rotation.y = angleLerp(this.root.rotation.y, this.facing, 1 - Math.exp(-9 * dt));
    if (this.rig) { this.updateRig(dt); return; }
    let legA = 0, armL = 0.15, armR = 0.15, armXL = 0, armXR = 0, bob = 0, bend = 0, wob = 0, headTilt = 0, browA = 0.35;
    switch (this.pose) {
      case 'walk': {
        const s = Math.min(1, this.speed01);
        this.phase += dt * (4 + s * 6);
        legA = Math.sin(this.phase) * 0.7 * s;
        armXL = -legA * 0.8; armXR = legA * 0.5 - 0.3;
        bob = Math.abs(Math.sin(this.phase)) * 0.12 * s;
        wob = Math.sin(this.phase) * 0.07 * s;
        bend = 0.12 * s;
        const side = Math.sign(Math.sin(this.phase));
        if (side !== this.stepSide && s > 0.2) { this.stepSide = side; this.step(); }
        if (this.speed01 < 0.05) this.pose = 'idle';
        break;
      }
      case 'idle': {
        bob = Math.sin(t * 2) * 0.03; armXR = -0.2; headTilt = Math.sin(t * 0.7) * 0.25;
        if (this.speed01 > 0.08) this.pose = 'walk';
        break;
      }
      case 'lurk': { bob = Math.sin(t * 1.5) * 0.04; armXL = armXR = -0.6; armL = armR = 0.4; bend = 0.25; headTilt = Math.sin(t * 0.5) * 0.3; browA = 0.6; break; }
      case 'place': { bend = 0.7; armXL = armXR = -1.2; bob = -0.25; break; }
      case 'grab': { armXL = armXR = -1.5; armL = armR = 0.05; bend = 0.45; browA = 0.6; break; }
      case 'lift': { armXR = -2.6; armXL = -0.4; bob = Math.abs(Math.sin(t * 6)) * 0.08; browA = -0.2; headTilt = 0.2; break; }
      case 'angry': {
        bob = Math.abs(Math.sin(t * 12)) * 0.25; armXL = armXR = -2.4 + Math.sin(t * 24) * 0.5; armL = armR = 0.5;
        wob = Math.sin(t * 24) * 0.08; browA = 0.8;
        if (Math.sin(t * 12) > 0.95) this.step();
        break;
      }
      case 'victory': { bob = Math.abs(Math.sin(t * 6)) * 0.2; armXR = -2.8; armXL = -0.3 + Math.sin(t * 6) * 0.3; browA = -0.3; break; }
      case 'stunned': { wob = Math.sin(t * 8) * 0.12; headTilt = Math.sin(t * 5) * 0.4; armL = armR = 0.6; break; }
    }
    this.legs[0].rotation.x = legA; this.legs[1].rotation.x = -legA;
    this.torso.position.y = 1.05 + bob;
    this.torso.rotation.x = damp(this.torso.rotation.x, bend, 10, dt);
    this.torso.rotation.z = wob;
    this.head.rotation.y = headTilt;
    this.arms.forEach((a) => (a.position.y = 2.15 + bob));
    this.arms[0].rotation.set(damp(this.arms[0].rotation.x, armXL, 12, dt), 0, -armL);
    this.arms[1].rotation.set(damp(this.arms[1].rotation.x, armXR, 12, dt), 0, armR);
    this.brows.forEach((b, i) => (b.rotation.z = (i === 0 ? -1 : 1) * browA));
  }
}
