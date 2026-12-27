import * as THREE from 'three';
import { surface } from '../graphics/MaterialLibrary';
import { PAL } from '../config/palette';
import type { Assets } from '../core/Assets';
import type { CollisionWorld, Collider } from '../systems/Collision';
import { FX, type Particles, type Emitter } from '../systems/Particles';
import type { AudioManager } from '../audio/AudioManager';

// Procedural building blocks shared by rooms, puzzles, the menu and the arena:
// cached materials, primitive helpers, painted symbol plaques, torches, gates and portals.

const matCache = new Map<string, THREE.Material>();
export function mat(color: number, o: { kind?: string; rough?: number; metal?: number; emissive?: number; ei?: number; flat?: boolean; transparent?: boolean; opacity?: number } = {}) {
  const key = JSON.stringify([color, o]);
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color, roughness: o.rough ?? 0.85, metalness: o.metal ?? 0, flatShading: o.flat ?? true,
      emissive: o.emissive ?? 0x000000, emissiveIntensity: o.ei ?? 1, transparent: o.transparent ?? false, opacity: o.opacity ?? 1,
    });
    // Glowing things stay clean; everything else gets a PBR surface (grey reads as stone, brown as wood, metal as metal).
    if (!o.emissive) surface(m, { kind: o.kind ?? (o.metal ? 'metal' : 'propMix'), local: true });
    m.userData.keep = true;
    matCache.set(key, m);
  }
  return m;
}

export function glow(color: number, opacity = 1, additive = true) {
  const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
  return m;
}

export function mesh(geo: THREE.BufferGeometry, m: THREE.Material, shadow = true) {
  const x = new THREE.Mesh(geo, m);
  x.castShadow = shadow; x.receiveShadow = true;
  return x;
}

export const box = (w: number, h: number, d: number, m: THREE.Material) => mesh(new THREE.BoxGeometry(w, h, d), m);
export const cyl = (rt: number, rb: number, h: number, m: THREE.Material, seg = 10) => mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m);
export const ball = (r: number, m: THREE.Material, seg = 10) => mesh(new THREE.SphereGeometry(r, seg, Math.max(6, seg - 2)), m);

export function at<T extends THREE.Object3D>(o: T, x: number, y: number, z: number, ry = 0): T {
  o.position.set(x, y, z); o.rotation.y = ry; return o;
}

// A cylinder stretched between two points (pipes, chains, handles).
export function between(a: THREE.Vector3, b: THREE.Vector3, r: number, m: THREE.Material) {
  const len = a.distanceTo(b);
  const c = cyl(r, r, len, m, 8);
  c.position.copy(a).add(b).multiplyScalar(0.5);
  c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return c;
}

export function chain(length: number) {
  const g = new THREE.Group(); g.name = 'chain';   // SceneFX.hang() finds these and lets them swing
  const m = mat(0x55555f, { metal: 0.6, rough: 0.5 });
  const geo = new THREE.TorusGeometry(0.09, 0.025, 5, 8);
  for (let i = 0; i * 0.15 < length; i++) {
    const l = mesh(geo, m, false);
    l.position.y = -i * 0.15;
    l.rotation.y = (i % 2) * Math.PI / 2;
    g.add(l);
  }
  return g;
}

// ---------- painted symbols ----------
export type Sym = 'sprout' | 'flame' | 'cleaver' | 'mallet' | 'peeler' | 'wave' | 'olive' | 'berry' | 'scale' | 'drop' | 'skull' | 'rune';
const texCache = new Map<string, THREE.Texture>();

export function symbolTexture(sym: Sym): THREE.Texture {
  const hit = texCache.get(sym);
  if (hit) return hit;
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(128, 110, 10, 128, 128, 120);
  grd.addColorStop(0, '#34334c'); grd.addColorStop(1, '#14141f');
  g.fillStyle = grd; g.beginPath(); g.arc(128, 128, 118, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#ffd485'; g.lineWidth = 9; g.stroke();
  g.lineWidth = 2; g.beginPath(); g.arc(128, 128, 100, 0, Math.PI * 2); g.stroke();
  g.lineCap = 'round'; g.lineJoin = 'round';
  const leaf = (x: number, y: number, rx: number, ry: number, rot: number, col: string) => {
    g.save(); g.translate(x, y); g.rotate(rot); g.fillStyle = col; g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 3; g.beginPath(); g.moveTo(-rx * 0.8, 0); g.lineTo(rx * 0.8, 0); g.stroke(); g.restore();
  };
  switch (sym) {
    case 'sprout':
      g.fillStyle = '#7a5232'; g.beginPath(); g.ellipse(128, 192, 62, 20, 0, Math.PI, 0); g.fill();
      g.strokeStyle = '#8fd16a'; g.lineWidth = 11; g.beginPath(); g.moveTo(128, 186); g.quadraticCurveTo(122, 140, 130, 104); g.stroke();
      leaf(96, 116, 36, 17, -0.55, '#8fd16a'); leaf(160, 98, 38, 18, 0.5, '#a8e27f'); leaf(132, 72, 18, 10, -1.3, '#bdf093');
      break;
    case 'flame': {
      const f = g.createLinearGradient(0, 50, 0, 210);
      f.addColorStop(0, '#ffd485'); f.addColorStop(0.5, '#ff9a3c'); f.addColorStop(1, '#ff5a1f');
      g.fillStyle = f; g.beginPath(); g.moveTo(128, 44);
      g.bezierCurveTo(150, 90, 196, 112, 186, 160); g.bezierCurveTo(178, 202, 148, 214, 128, 214);
      g.bezierCurveTo(100, 214, 72, 196, 72, 160); g.bezierCurveTo(72, 128, 98, 120, 104, 90);
      g.bezierCurveTo(116, 104, 116, 120, 122, 126); g.bezierCurveTo(132, 104, 120, 70, 128, 44); g.fill();
      g.fillStyle = '#fff2c8'; g.beginPath(); g.ellipse(128, 176, 20, 30, 0, 0, Math.PI * 2); g.fill();
      break;
    }
    case 'cleaver':
      g.save(); g.translate(128, 128); g.rotate(-0.35);
      g.fillStyle = '#d6dae2'; g.beginPath(); g.moveTo(-70, -40); g.lineTo(30, -40); g.lineTo(30, 40); g.lineTo(-62, 40); g.quadraticCurveTo(-80, 0, -70, -40); g.fill();
      g.fillStyle = '#14141f'; g.beginPath(); g.arc(-40, -18, 8, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#7a5232'; g.fillRect(30, -12, 60, 24); g.restore();
      break;
    case 'mallet':
      g.save(); g.translate(128, 128); g.rotate(-0.5);
      g.fillStyle = '#a0703f'; g.fillRect(-60, -70, 120, 62); g.fillStyle = '#7a5232'; g.fillRect(-8, -10, 16, 96); g.restore();
      break;
    case 'peeler':
      g.strokeStyle = '#d6dae2'; g.lineWidth = 12; g.beginPath(); g.arc(110, 110, 42, Math.PI * 0.9, Math.PI * 2.1); g.stroke();
      g.fillStyle = '#7a5232'; g.save(); g.translate(158, 150); g.rotate(0.8); g.fillRect(-10, 0, 20, 64); g.restore();
      g.strokeStyle = '#b07a48'; g.lineWidth = 7; g.beginPath();
      for (let a = 0; a < 12; a += 0.2) g.lineTo(88 + Math.cos(a) * (6 + a * 3), 168 + Math.sin(a) * (6 + a * 3));
      g.stroke();
      break;
    case 'wave':
      g.strokeStyle = '#6fd3ff'; g.lineWidth = 12;
      for (let k = 0; k < 3; k++) { g.beginPath(); for (let x = 60; x <= 196; x += 4) g.lineTo(x, 88 + k * 42 + Math.sin(x / 14) * 12); g.stroke(); }
      break;
    case 'olive':
      g.strokeStyle = '#8b6b3a'; g.lineWidth = 8; g.beginPath(); g.moveTo(70, 190); g.quadraticCurveTo(128, 140, 196, 70); g.stroke();
      leaf(104, 140, 30, 11, -0.9, '#93b45a'); leaf(140, 120, 30, 11, 0.4, '#a6c46c'); leaf(150, 92, 28, 10, -1.1, '#93b45a'); leaf(176, 84, 26, 10, 0.6, '#a6c46c');
      g.fillStyle = '#d9cf6a'; g.beginPath(); g.ellipse(112, 168, 18, 24, 0.4, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#c4b84c'; g.beginPath(); g.ellipse(158, 140, 16, 22, 0.4, 0, Math.PI * 2); g.fill();
      break;
    case 'berry':
      g.strokeStyle = '#3c5a2e'; g.lineWidth = 7; g.beginPath(); g.moveTo(128, 60); g.lineTo(100, 120); g.moveTo(128, 60); g.lineTo(160, 116); g.moveTo(128, 60); g.lineTo(128, 130); g.stroke();
      leaf(100, 70, 30, 12, -0.4, '#3c5a2e'); leaf(156, 70, 30, 12, 0.4, '#3c5a2e');
      [[100, 140], [160, 136], [128, 160]].forEach(([x, y]) => {
        g.fillStyle = '#3a1450'; g.beginPath(); g.arc(x, y, 24, 0, Math.PI * 2); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.35)'; g.beginPath(); g.arc(x - 8, y - 8, 6, 0, Math.PI * 2); g.fill();
      });
      break;
    case 'scale':
      g.strokeStyle = '#ffd485'; g.lineWidth = 8;
      g.beginPath(); g.moveTo(128, 60); g.lineTo(128, 196); g.moveTo(88, 200); g.lineTo(168, 200); g.moveTo(64, 84); g.lineTo(192, 84); g.stroke();
      g.lineWidth = 4; g.beginPath(); g.moveTo(64, 84); g.lineTo(46, 140); g.moveTo(64, 84); g.lineTo(82, 140); g.moveTo(192, 84); g.lineTo(174, 140); g.moveTo(192, 84); g.lineTo(210, 140); g.stroke();
      g.fillStyle = '#8fd16a'; g.beginPath(); g.ellipse(64, 142, 24, 8, 0, 0, Math.PI); g.fill(); g.beginPath(); g.ellipse(192, 142, 24, 8, 0, 0, Math.PI); g.fill();
      break;
    case 'drop':
      g.fillStyle = '#ffc23d'; g.beginPath(); g.moveTo(128, 50); g.bezierCurveTo(150, 100, 186, 130, 186, 160);
      g.bezierCurveTo(186, 196, 160, 214, 128, 214); g.bezierCurveTo(96, 214, 70, 196, 70, 160); g.bezierCurveTo(70, 130, 106, 100, 128, 50); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.5)'; g.beginPath(); g.ellipse(106, 160, 10, 22, 0.3, 0, Math.PI * 2); g.fill();
      break;
    case 'skull':
      g.fillStyle = '#e8e2d0'; g.beginPath(); g.arc(128, 116, 56, 0, Math.PI * 2); g.fill(); g.fillRect(100, 150, 56, 40);
      g.fillStyle = '#14141f'; g.beginPath(); g.arc(106, 116, 15, 0, Math.PI * 2); g.arc(150, 116, 15, 0, Math.PI * 2); g.fill();
      break;
    case 'rune':
      g.strokeStyle = '#45cfe5'; g.lineWidth = 10; g.beginPath(); g.moveTo(128, 56); g.lineTo(128, 200); g.moveTo(128, 90); g.lineTo(80, 130); g.moveTo(128, 120); g.lineTo(176, 160); g.stroke();
      break;
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.keep = true;
  texCache.set(sym, tex);
  return tex;
}

export function symbolSprite(sym: Sym, size = 1) {
  const m = new THREE.SpriteMaterial({ map: symbolTexture(sym), transparent: true, depthWrite: false });
  const s = new THREE.Sprite(m);
  s.scale.set(size, size, size);
  s.renderOrder = 30;
  return s;
}

// A flat plaque you can place on a wall or the floor (symbol facing +z).
export function symbolPlaque(sym: Sym, size = 0.7) {
  const m = new THREE.MeshStandardMaterial({ map: symbolTexture(sym), transparent: true, roughness: 0.6, emissive: 0xffffff, emissiveMap: symbolTexture(sym), emissiveIntensity: 0.35 });
  return new THREE.Mesh(new THREE.PlaneGeometry(size, size), m);
}

// Carved stone plaque with wrapped text (the riddles on the walls).
export function textPlaque(text: string, w = 3.6, h = 1.3) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = Math.round(1024 * h / w);
  const g = c.getContext('2d')!;
  g.fillStyle = '#2a2938'; g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#ffd485'; g.lineWidth = 12; g.strokeRect(14, 14, c.width - 28, c.height - 28);
  g.lineWidth = 3; g.strokeRect(34, 34, c.width - 68, c.height - 68);
  g.fillStyle = '#ffd485'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = 54;
  const lines: string[] = [];
  for (; size > 24; size -= 4) {
    g.font = `${size}px MedievalSharp, Georgia, serif`;
    lines.length = 0;
    let cur = '';
    for (const word of text.split(' ')) {
      const t = cur ? cur + ' ' + word : word;
      if (g.measureText(t).width > c.width - 120) { lines.push(cur); cur = word; } else cur = t;
    }
    lines.push(cur);
    if (lines.length * size * 1.25 < c.height - 90) break;
  }
  lines.forEach((l, i) => g.fillText(l, c.width / 2, c.height / 2 + (i - (lines.length - 1) / 2) * size * 1.25));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, emissive: 0xffd485, emissiveMap: tex, emissiveIntensity: 0.25 });
  return mesh(new THREE.PlaneGeometry(w, h), m, false);
}

// ---------- torches ----------
export interface Torch { group: THREE.Object3D; flame: THREE.Vector3; emitter: Emitter }

// rotY: 0 = mounted on a north wall facing +z (into the room).
export function torch(assets: Assets, particles: Particles, x: number, y: number, z: number, rotY: number, parent: THREE.Object3D): Torch {
  const t = assets.clone('torch_mounted');
  at(t, x, y, z, rotY);
  parent.add(t);
  const local = new THREE.Vector3(0, 0.72, 0.4).applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
  const flame = new THREE.Vector3(x, y, z).add(local);
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), glow(0xffb347, 0.9));
  core.position.copy(flame); core.scale.y = 1.6;
  parent.add(core);
  const emitter = particles.emitter(flame.x, flame.y, flame.z, 22, (e) => (Math.random() < 0.06 ? FX.ember(e.x, e.y + 0.2, e.z) : FX.flame(e.x, e.y, e.z, 0.6)));
  return { group: t, flame, emitter };
}

// ---------- gates ----------
export class Gate {
  readonly group = new THREE.Group();
  private moving: THREE.Object3D[] = [];
  collider: Collider;
  amt = 0;
  private target = 0;
  readonly x: number; readonly z: number;

  constructor(readonly kind: 'portcullis' | 'doors', x: number, z: number, world: CollisionWorld, private audio: AudioManager, width = 4) {
    this.x = x; this.z = z;
    this.group.position.set(x, 0, z);
    const stone = mat(0x4b4960);
    const colL = box(0.8, 4.4, 1.4, stone), colR = box(0.8, 4.4, 1.4, stone);
    colL.position.set(-width / 2 - 0.2, 2.2, 0); colR.position.set(width / 2 + 0.2, 2.2, 0);
    const lintel = box(width + 1.6, 0.9, 1.5, mat(0x55536b));
    lintel.position.set(0, 4.25, 0);
    this.group.add(colL, colR, lintel);
    if (kind === 'portcullis') {
      const iron = mat(PAL.iron, { metal: 0.7, rough: 0.45 });
      const bars = new THREE.Group();
      for (let i = 0; i < 9; i++) {
        const b = cyl(0.07, 0.07, 3.7, iron, 6);
        b.position.set(-width / 2 + 0.25 + i * (width - 0.5) / 8, 1.85, 0);
        const tip = mesh(new THREE.ConeGeometry(0.1, 0.25, 6), iron);
        tip.rotation.x = Math.PI; tip.position.set(b.position.x, -0.05, 0);
        bars.add(b, tip);
      }
      for (let k = 0; k < 3; k++) { const h = box(width - 0.2, 0.12, 0.12, iron); h.position.set(0, 0.8 + k * 1.2, 0); bars.add(h); }
      this.group.add(bars);
      this.moving.push(bars);
    } else {
      const wood = mat(0x5a3a22), band = mat(0x3a3a44, { metal: 0.6, rough: 0.5 });
      for (const side of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(side * width / 2, 0, 0);
        const slab = box(width / 2, 3.9, 0.35, wood);
        slab.position.set(-side * width / 4, 1.95, 0);
        pivot.add(slab);
        for (const y of [0.8, 2, 3.2]) { const b = box(width / 2, 0.16, 0.4, band); b.position.set(-side * width / 4, y, 0); pivot.add(b); }
        const ring = mesh(new THREE.TorusGeometry(0.16, 0.04, 6, 10), band);
        ring.position.set(-side * 0.35, 1.8, 0.22); pivot.add(ring);
        pivot.userData.side = side;
        this.group.add(pivot);
        this.moving.push(pivot);
      }
    }
    this.collider = world.box(x - width / 2, x + width / 2, z - 0.4, z + 0.4, { tag: 'gate' });
  }

  get isOpen() { return this.target === 1; }
  get bars() { return this.moving[0]; }

  open(silent = false) {
    if (this.target === 1) return;
    this.target = 1;
    if (!silent) this.audio.play(this.kind === 'doors' ? 'stoneDoor' : 'gateOpen', { pos: { x: this.x, y: 2, z: this.z } });
  }

  close(silent = false) {
    if (this.target === 0) return;
    this.target = 0;
    if (!silent) this.audio.play('doorClose', { pos: { x: this.x, y: 2, z: this.z } });
  }

  setInstant(open: boolean) { this.target = this.amt = open ? 1 : 0; this.apply(); }

  update(dt: number) {
    if (this.amt === this.target) return;
    const sp = this.target > this.amt ? 0.7 : 4;
    this.amt = this.target > this.amt ? Math.min(1, this.amt + dt * sp) : Math.max(0, this.amt - dt * sp);
    this.apply();
  }

  private apply() {
    if (this.kind === 'portcullis') this.moving[0].position.y = this.amt * 3.4;
    else this.moving.forEach((p) => { p.rotation.y = p.userData.side * -1 * this.amt * 1.75; });
    this.collider.enabled = this.amt < 0.7;
  }
}

// ---------- regeneration portal ----------
export function portal(particles: Particles, x: number, z: number, parent: THREE.Object3D) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.13, 8, 32), mat(PAL.cyan, { emissive: PAL.cyan, ei: 1.6, rough: 0.3 }));
  ring.position.y = 1.85;
  const disc = new THREE.Mesh(new THREE.CircleGeometry(1.7, 32), glow(PAL.cyan, 0.16));
  disc.position.y = 1.85;
  g.add(ring, disc);
  parent.add(g);
  const em = particles.emitter(x, 1.85, z, 14, (e) => {
    const a = Math.random() * Math.PI * 2;
    return { x: e.x + Math.cos(a) * 1.7, y: e.y + Math.sin(a) * 1.7, z: e.z, count: 1, color: [PAL.cyan, 0xffffff], size: [0.16, 0.34], life: [0.6, 1.1], speed: [0.2, 0.6], dir: [-Math.cos(a), -Math.sin(a), 0], spread: 0.2, additive: true, tex: Math.random() < 0.5 ? 'magic' : 'star', spin: 2 };
  });
  return { group: g, ring, disc, emitter: em };
}
