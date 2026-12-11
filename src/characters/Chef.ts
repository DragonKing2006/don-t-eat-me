import * as THREE from 'three';
import { PAL } from '../config/palette';
import { angleLerp, damp } from '../utils/tween';

// The obsessed chef: oversized, built from grouped meshes and animated procedurally
// (no rigged model needed). Poses drive walk, run, trap placing, capture, anger and victory.

export type ChefPose = 'idle' | 'walk' | 'place' | 'grab' | 'lift' | 'angry' | 'victory' | 'stunned' | 'lurk';

// The rigged Poly Molly prison cook, registered once the assets have loaded. Each Chef gets its own
// SkeletonUtils clone and AnimationMixer. If the file failed to load, the procedural chef below is used.
type RigSource = { make: () => THREE.Object3D | null; clips: THREE.AnimationClip[] };
let RIG: RigSource | null = null;
export function useChefModel(src: RigSource | null) { RIG = src && src.clips.length ? src : null; }
const RIG_SCALE = 1.55;   // 1.93 m cook → about 3 m: an oversized, cartoon-menacing chef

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
    if (this.rig) { this.rig.mats.forEach((m) => m.emissive.setRGB(0.45 * k, 0.03 * k, 0)); return; }
    this.skin.emissive.setRGB(0.5 * k, 0.02 * k, 0);
  }
  showPan(v: boolean) { if (this.pan) this.pan.visible = v; }

  // ---------- rigged chef ----------
  private buildRig(model: THREE.Object3D, silhouette: boolean) {
    model.scale.setScalar(RIG_SCALE);
    this.root.add(model);
    // GLTFLoader strips ':' from node names, so 'mixamorig:Head' arrives as 'mixamorigHead'.
    const bone = (n: string) => model.getObjectByName(`mixamorig${n}`) ?? model.getObjectByName(`mixamorig:${n}`) ?? null;
    const head = bone('Head'), hand = bone('RightHand'), headTop = bone('HeadTop_End');
    const mats: THREE.MeshStandardMaterial[] = [];
    const black = new THREE.MeshStandardMaterial({ color: 0x0b0a10, roughness: 1 });
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (silhouette) { m.material = black; return; }
      const own = (m.material as THREE.MeshStandardMaterial).clone();   // private copy so the anger tint is per chef
      own.userData.keep = false;
      mats.push(own); m.material = own;
    });
    const mixer = new THREE.AnimationMixer(model);
    const actions: Record<string, THREE.AnimationAction> = {};
    for (const c of RIG!.clips) actions[c.name] = mixer.clipAction(c);

    const M = (c: number, r = 0.7) => new THREE.MeshStandardMaterial({ color: silhouette ? 0x0b0a10 : c, roughness: r, flatShading: true });
    if (head) {
      // Cartoon extras on the head bone (model units, before the 1.55 scale): a tall puffed toque,
      // a big handlebar moustache and heavy eyebrows.
      const top = headTop ? headTop.position.y : 0.24;
      const white = M(0xffffff, 0.6);
      const hat = new THREE.Group(); hat.position.set(0, top * 1.0, 0);
      [[0, 0.1, 0, 0.12], [0.08, 0.07, 0.03, 0.085], [-0.08, 0.07, 0.02, 0.085], [0.02, 0.08, -0.08, 0.09], [-0.01, 0.17, 0.01, 0.08]]
        .forEach(([x, y, z, r]) => { const b = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), white); b.position.set(x, y, z); hat.add(b); });
      head.add(hat);
      const brown = M(0x3a2416, 0.9);
      for (const sd of [-1, 1]) {
        const st = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.018, 6, 10, Math.PI * 0.9), brown);
        st.position.set(sd * 0.04, top * 0.3, 0.115); st.rotation.set(0, sd * 0.25, sd > 0 ? 0.25 : Math.PI - 0.25);
        const brow = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.022, 0.02), brown);
        brow.position.set(sd * 0.045, top * 0.66, 0.112);
        head.add(st, brow); this.brows.push(brow);
      }
    }
    if (hand && !silhouette) {
      // Frying pan in the right hand. In the cook's rig the hand's local -Z runs down the arm.
      const panG = new THREE.Group();
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.26, 6), M(0x4a2e1a));
      handle.position.y = 0.13;
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.17, 0.05, 18), new THREE.MeshStandardMaterial({ color: 0x55525e, roughness: 0.35, metalness: 0.6, flatShading: true }));
      dish.position.y = 0.44;
      const inside = new THREE.Mesh(new THREE.CircleGeometry(0.17, 18), M(0x2a2830, 0.5));
      inside.rotation.x = -Math.PI / 2; inside.position.y = 0.466;
      panG.add(handle, dish, inside); panG.rotation.set(-Math.PI / 2, 0, 0.3);
      hand.add(panG); this.pan = panG;
    }
    this.root.add(this.handR);
    this.rig = { model, mixer, actions, current: null, hand: hand ?? model, head: head ?? model, spine: bone('Spine1'), mats, lastT: 0 };
    this.play('idle', 0);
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

  private updateRig(dt: number) {
    const r = this.rig!, t = this.t;
    let clip = 'idle', ts = 1, bob = 0, wob = 0, lean = 0, browA = 0.35;
    switch (this.pose) {
      case 'walk': {
        const s = Math.min(1, this.speed01);
        if (s > 0.55) { clip = 'run'; ts = 0.7 + s * 0.5; } else { clip = 'walk'; ts = 0.7 + s * 1.2; }
        if (this.speed01 < 0.05) this.pose = 'idle';
        break;
      }
      case 'idle': if (this.speed01 > 0.08) this.pose = 'walk'; break;
      case 'lurk': ts = 0.6; lean = 0.18; browA = 0.6; break;
      case 'place': clip = 'chop'; ts = 1.2; lean = 0.25; break;
      case 'grab': clip = 'carry'; lean = 0.3; browA = 0.6; break;
      case 'lift': clip = 'carry'; bob = Math.abs(Math.sin(t * 6)) * 0.1; browA = -0.2; break;
      case 'angry': clip = 'chop'; ts = 2.4; bob = Math.abs(Math.sin(t * 12)) * 0.22; wob = Math.sin(t * 24) * 0.06; browA = 0.8;
        if (Math.sin(t * 12) > 0.95) this.onStep?.(); break;
      case 'victory': clip = 'wave'; ts = 1.4; bob = Math.abs(Math.sin(t * 6)) * 0.18; browA = -0.3; break;
      case 'stunned': ts = 0.4; wob = Math.sin(t * 8) * 0.12; break;
    }
    this.play(clip, 0.2, ts);
    r.mixer.update(dt);
    // Heavy footsteps in sync with the gait (two per cycle).
    const cur = r.current;
    if (cur && (clip === 'walk' || clip === 'run')) {
      const k = (cur.time / cur.getClip().duration) % 1;
      if ((r.lastT < 0.25 && k >= 0.25) || (r.lastT < 0.75 && k >= 0.75)) this.onStep?.();
      r.lastT = k;
    }
    r.model.position.y = bob;
    r.model.rotation.z = wob;
    r.model.rotation.x = damp(r.model.rotation.x, lean, 8, dt);
    this.brows.forEach((b, i) => (b.rotation.z = (i === 0 ? -1 : 1) * browA));
    // handR follows the hand bone but stays unscaled, so whatever it holds keeps its size.
    r.model.updateMatrixWorld(true);
    const w = r.hand.getWorldPosition(new THREE.Vector3());
    this.root.worldToLocal(w);
    this.handR.position.set(w.x, w.y + 0.55, w.z + 0.25);
  }

  faceTowards(x: number, z: number) { this.facing = Math.atan2(x - this.root.position.x, z - this.root.position.z); }

  update(dt: number) {
    this.t += dt;
    const t = this.t;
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
        if (side !== this.stepSide && s > 0.2) { this.stepSide = side; this.onStep?.(); }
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
        if (Math.sin(t * 12) > 0.95) this.onStep?.();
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
