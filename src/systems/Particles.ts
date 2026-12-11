import * as THREE from 'three';

// ParticleManager: two GPU point clouds (additive for fire/magic, alpha for smoke/steam/peel),
// with per-particle size, colour and fade. Simulation is plain CPU code, pooled, no allocations per frame.

export interface Emit {
  x: number; y: number; z: number;
  count: number;
  color: number | number[];          // one colour or a random pick
  size: [number, number];
  life: [number, number];
  speed: [number, number];
  dir?: [number, number, number];     // main direction (normalised in code)
  spread?: number;                    // 0 = beam, 1 = sphere
  gravity?: number;
  drag?: number;
  grow?: number;                      // size multiplier at end of life
  alpha?: number;
  jitter?: number;                    // spawn radius
  additive?: boolean;
  tex?: Tex;                          // which Kenney particle texture (atlas tile) to draw
  spin?: number;                      // radians per second
}

// Kenney Particle Pack (CC0) textures packed into one 4x2 atlas: public/assets/textures/particles.
export const TEX = { dot: 0, flame: 1, smoke: 2, spark: 3, star: 4, magic: 5, twirl: 6, dirt: 7 } as const;
export type Tex = keyof typeof TEX;

const VERT = `
attribute float size; attribute vec4 pcolor; attribute vec2 tr; varying vec4 vColor; varying vec2 vTr; uniform float scale;
void main(){ vColor = pcolor; vTr = tr; vec4 mv = modelViewMatrix * vec4(position,1.0);
gl_PointSize = size * scale / max(0.1, -mv.z); gl_Position = projectionMatrix * mv; }`;
// tr.x = atlas tile, tr.y = rotation. With no atlas loaded every particle uses the soft dot.
const FRAG = `
uniform sampler2D map; uniform sampler2D atlas; uniform float useAtlas; varying vec4 vColor; varying vec2 vTr;
void main(){
  vec2 pc = gl_PointCoord - 0.5; float c = cos(vTr.y), s = sin(vTr.y);
  pc = vec2(c * pc.x - s * pc.y, s * pc.x + c * pc.y) + 0.5;
  vec4 t;
  if (useAtlas > 0.5) {
    if (pc.x < 0.0 || pc.x > 1.0 || pc.y < 0.0 || pc.y > 1.0) discard;
    float col = mod(vTr.x, 4.0), row = floor(vTr.x / 4.0);
    t = texture2D(atlas, vec2((col + pc.x) / 4.0, 1.0 - (row + pc.y) / 2.0));
  } else t = texture2D(map, gl_PointCoord);
  float a = vColor.a * t.a; if (a < 0.004) discard; gl_FragColor = vec4(vColor.rgb, a); }`;

function softDot() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// One shared size uniform for every pool: the game sets it from the viewport height.
export const PARTICLE_SCALE = { value: 600 };
const ATLAS = { value: null as THREE.Texture | null };
const USE_ATLAS = { value: 0 };
export function loadParticleAtlas(url = './assets/textures/particles/particle_atlas.png') {
  new THREE.TextureLoader().load(url, (t) => {
    t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
    ATLAS.value = t; USE_ATLAS.value = 1;
  }, undefined, () => console.warn('[DungeonBreak] particle atlas missing: using the soft dot'));
}

class Pool {
  readonly n: number;
  points: THREE.Points;
  private pos: Float32Array; private col: Float32Array; private size: Float32Array;
  private vel: Float32Array; private life: Float32Array; private max: Float32Array;
  private base: Float32Array; private grow: Float32Array; private grav: Float32Array; private drag: Float32Array; private a0: Float32Array;
  private tr: Float32Array; private spin: Float32Array;
  private alive = 0;
  mat: THREE.ShaderMaterial;

  constructor(n: number, additive: boolean, tex: THREE.Texture) {
    this.n = n;
    this.pos = new Float32Array(n * 3); this.col = new Float32Array(n * 4); this.size = new Float32Array(n);
    this.vel = new Float32Array(n * 3); this.life = new Float32Array(n); this.max = new Float32Array(n);
    this.base = new Float32Array(n); this.grow = new Float32Array(n); this.grav = new Float32Array(n); this.drag = new Float32Array(n); this.a0 = new Float32Array(n);
    this.tr = new Float32Array(n * 2); this.spin = new Float32Array(n);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('pcolor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('tr', new THREE.BufferAttribute(this.tr, 2).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, atlas: ATLAS, useAtlas: USE_ATLAS, scale: PARTICLE_SCALE },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 20 : 10;
  }

  spawn(e: Emit, cap: number) {
    const color = new THREE.Color();
    const [dx, dy, dz] = e.dir ?? [0, 1, 0];
    const dl = Math.hypot(dx, dy, dz) || 1;
    const spread = e.spread ?? 0.5;
    const count = Math.min(e.count, cap);
    for (let k = 0; k < count; k++) {
      if (this.alive >= this.n) return;
      const i = this.alive++;
      const j = e.jitter ?? 0;
      this.pos[i * 3] = e.x + (Math.random() - 0.5) * 2 * j;
      this.pos[i * 3 + 1] = e.y + (Math.random() - 0.5) * j;
      this.pos[i * 3 + 2] = e.z + (Math.random() - 0.5) * 2 * j;
      // Random direction around dir.
      let rx = Math.random() * 2 - 1, ry = Math.random() * 2 - 1, rz = Math.random() * 2 - 1;
      const rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; ry /= rl; rz /= rl;
      let vx = dx / dl * (1 - spread) + rx * spread, vy = dy / dl * (1 - spread) + ry * spread, vz = dz / dl * (1 - spread) + rz * spread;
      const vl = Math.hypot(vx, vy, vz) || 1;
      const sp = e.speed[0] + Math.random() * (e.speed[1] - e.speed[0]);
      vx = vx / vl * sp; vy = vy / vl * sp; vz = vz / vl * sp;
      this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
      const c = Array.isArray(e.color) ? e.color[(Math.random() * e.color.length) | 0] : e.color;
      color.setHex(c);
      this.col[i * 4] = color.r; this.col[i * 4 + 1] = color.g; this.col[i * 4 + 2] = color.b; this.col[i * 4 + 3] = 0;
      this.max[i] = this.life[i] = e.life[0] + Math.random() * (e.life[1] - e.life[0]);
      this.base[i] = e.size[0] + Math.random() * (e.size[1] - e.size[0]);
      this.size[i] = this.base[i];
      this.grow[i] = e.grow ?? 1; this.grav[i] = e.gravity ?? 0; this.drag[i] = e.drag ?? 0; this.a0[i] = e.alpha ?? 1;
      this.tr[i * 2] = TEX[e.tex ?? 'dot']; this.tr[i * 2 + 1] = Math.random() * Math.PI * 2;
      this.spin[i] = (e.spin ?? 0) * (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.8);
    }
  }

  private kill(i: number) {
    const l = --this.alive;
    if (i === l) return;
    const cp3 = (a: Float32Array) => { a[i * 3] = a[l * 3]; a[i * 3 + 1] = a[l * 3 + 1]; a[i * 3 + 2] = a[l * 3 + 2]; };
    cp3(this.pos); cp3(this.vel);
    for (let c = 0; c < 4; c++) this.col[i * 4 + c] = this.col[l * 4 + c];
    for (const a of [this.size, this.life, this.max, this.base, this.grow, this.grav, this.drag, this.a0, this.spin]) a[i] = a[l];
    this.tr[i * 2] = this.tr[l * 2]; this.tr[i * 2 + 1] = this.tr[l * 2 + 1];
  }

  update(dt: number) {
    for (let i = this.alive - 1; i >= 0; i--) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.kill(i); continue; }
      const d = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= d; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d - this.grav[i] * dt; this.vel[i * 3 + 2] *= d;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      const t = 1 - this.life[i] / this.max[i];
      const fade = t < 0.12 ? t / 0.12 : 1 - (t - 0.12) / 0.88;
      this.col[i * 4 + 3] = this.a0[i] * fade;
      this.size[i] = this.base[i] * (1 + (this.grow[i] - 1) * t);
      this.tr[i * 2 + 1] += this.spin[i] * dt;
    }
    const g = this.points.geometry;
    g.setDrawRange(0, this.alive);
    (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.pcolor as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.size as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.tr as THREE.BufferAttribute).needsUpdate = true;
  }

  clear() { this.alive = 0; this.points.geometry.setDrawRange(0, 0); }
}

export interface Emitter { x: number; y: number; z: number; rate: number; acc: number; active: boolean; make: (e: Emitter) => Emit }

export class Particles {
  readonly group = new THREE.Group();
  private add: Pool; private alpha: Pool;
  private emitters: Emitter[] = [];
  quality = 1; // 0.4 on low quality

  constructor() {
    const tex = softDot();
    this.add = new Pool(2600, true, tex);
    this.alpha = new Pool(1600, false, tex);
    this.group.add(this.add.points, this.alpha.points);
  }

  emit(e: Emit) {
    const n = Math.max(1, Math.round(e.count * this.quality));
    (e.additive === false ? this.alpha : this.add).spawn({ ...e, count: n }, n);
  }

  emitter(x: number, y: number, z: number, rate: number, make: (e: Emitter) => Emit): Emitter {
    const em: Emitter = { x, y, z, rate, acc: Math.random(), active: true, make };
    this.emitters.push(em);
    return em;
  }

  removeEmitter(e: Emitter) { this.emitters = this.emitters.filter((x) => x !== e); }


  update(dt: number) {
    for (const em of this.emitters) {
      if (!em.active) continue;
      em.acc += em.rate * this.quality * dt;
      while (em.acc >= 1) { em.acc -= 1; const e = em.make(em); e.count = 1; (e.additive === false ? this.alpha : this.add).spawn(e, 1); }
    }
    this.add.update(dt);
    this.alpha.update(dt);
  }

  clear() { this.emitters = []; this.add.clear(); this.alpha.clear(); }
}

// Shared recipes.
export const FX = {
  flame: (x: number, y: number, z: number, s = 1): Emit => ({
    x, y, z, count: 1, color: [0xff782c, 0xffb347, 0xffd485, 0xff5a1f], size: [0.35 * s, 0.6 * s], life: [0.35, 0.7],
    speed: [0.6 * s, 1.4 * s], dir: [0, 1, 0], spread: 0.25, grow: 0.2, jitter: 0.08 * s, additive: true,
    tex: Math.random() < 0.55 ? 'flame' : 'dot', spin: 1.5,
  }),
  ember: (x: number, y: number, z: number): Emit => ({
    x, y, z, count: 1, color: [0xff9a3c, 0xffd485], size: [0.06, 0.12], life: [1, 2.2], speed: [0.5, 1.6], dir: [0, 1, 0], spread: 0.5, drag: 0.4, additive: true,
  }),
  smoke: (x: number, y: number, z: number, c = 0x3a3440): Emit => ({
    x, y, z, count: 1, color: c, size: [0.6, 1], life: [1.4, 2.4], speed: [0.4, 0.9], dir: [0, 1, 0], spread: 0.3, grow: 2.6, alpha: 0.35, additive: false, tex: 'smoke', spin: 0.6,
  }),
  steam: (x: number, y: number, z: number): Emit => ({
    x, y, z, count: 1, color: 0xe8eef2, size: [0.5, 0.9], life: [1.2, 2], speed: [0.6, 1.2], dir: [0, 1, 0], spread: 0.3, grow: 2.4, alpha: 0.28, additive: false, jitter: 0.6, tex: 'smoke', spin: 0.5,
  }),
  sparkle: (x: number, y: number, z: number, c: number | number[] = [0x45cfe5, 0xffd485, 0xffffff], n = 30): Emit => ({
    x, y, z, count: n, color: c, size: [0.12, 0.3], life: [0.5, 1.2], speed: [1, 3.5], spread: 1, drag: 1.5, gravity: -0.6, additive: true, tex: 'star', spin: 3,
  }),
  dust: (x: number, y: number, z: number, n = 6): Emit => ({
    x, y, z, count: n, color: 0x8a7f72, size: [0.25, 0.45], life: [0.4, 0.8], speed: [0.4, 1.2], dir: [0, 0.4, 0], spread: 1, grow: 2, alpha: 0.35, drag: 2, additive: false, tex: 'smoke', spin: 1,
  }),
};
