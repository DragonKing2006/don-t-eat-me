import * as THREE from 'three';
import { G } from '../graphics/MaterialLibrary';
import { Q } from '../graphics/QualityManager';

// ParticleManager: two pooled, instanced GPU particle clouds (additive for fire and magic, alpha for smoke, dust, steam).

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
  colorEnd?: number;                  // colour at end of life
  turbulence?: number;                // swirl and wind response
  stretch?: number;                   // streak along the velocity (sparks)
}

// Kenney Particle Pack (CC0) textures packed into one 4x2 atlas: public/assets/textures/particles.
export const TEX = { dot: 0, flame: 1, smoke: 2, spark: 3, star: 4, magic: 5, twirl: 6, dirt: 7 } as const;
export type Tex = keyof typeof TEX;

// Each particle is one instanced quad written once at birth: start state, velocity and curves. The vertex shader
// then works out position, size, colour and spin from its age, so the CPU does no per-frame particle work.
const VERT = `
attribute vec4 aPos; attribute vec4 aVel; attribute vec4 aSim; attribute vec4 aCol; attribute vec4 aEnd; attribute vec4 aLook;
uniform float uNow; uniform vec3 uWind; uniform float uFloor; uniform float uGain;
varying vec4 vColor; varying vec2 vUvP; varying float vTile;
void main(){
  float age = uNow - aPos.w, life = aVel.w, t = age / life;
  if (t < 0.0 || t >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float g = aSim.x, drag = aSim.y, turb = aSim.z, stretch = aSim.w;
  float k = drag > 0.01 ? (1.0 - exp(-drag * age)) / drag : age;            // drag, integrated exactly
  vec3 p = aPos.xyz + aVel.xyz * k + vec3(0.0, -0.5 * g * age * age, 0.0) + uWind * turb * age * 0.35;
  vec3 q = p * 1.7 + aLook.z;                                              // curl-like swirl from offset sines
  p += turb * min(age, 1.5) * 0.28 * vec3(sin(q.y + uNow * 1.3) - cos(q.z * 1.4), sin(q.z - uNow * 1.1) * 0.5, sin(q.x * 1.2 + uNow) - cos(q.y * 1.3));
  float hit = uFloor + 0.03; if (g > 0.5 && p.y < hit) p.y = hit + abs(sin((hit - p.y) * 3.0)) * 0.12 * (1.0 - t);     // debris bounces
  vec3 v = aVel.xyz * exp(-drag * age) - vec3(0.0, g * age, 0.0);
  float fade = t < 0.12 ? t / 0.12 : 1.0 - (t - 0.12) / 0.88;
  vColor = vec4(mix(aCol.rgb, aEnd.rgb, t) * uGain, aCol.a * fade);
  float size = aLook.x * mix(1.0, aEnd.a, t);
  vec4 mv = modelViewMatrix * vec4(p, 1.0); vec2 c = position.xy; vUvP = c + 0.5;
  if (stretch > 0.0) {                                                     // sparks stretch along their motion
    vec2 d = (modelViewMatrix * vec4(v, 0.0)).xy; float l = length(d); d = l > 0.01 ? d / l : vec2(0.0, 1.0);
    mv.xy += d * c.y * size * (1.0 + l * stretch) + vec2(-d.y, d.x) * c.x * size * 0.5;
  } else { float r = aLook.z + aLook.w * age, cs = cos(r), sn = sin(r); mv.xy += vec2(cs * c.x - sn * c.y, sn * c.x + cs * c.y) * size; }
  vTile = aLook.y; gl_Position = projectionMatrix * mv;
}`;
const FRAG = `
uniform sampler2D map; uniform sampler2D atlas; uniform float useAtlas; varying vec4 vColor; varying vec2 vUvP; varying float vTile;
void main(){
  vec4 t = useAtlas > 0.5 ? texture2D(atlas, vec2((mod(vTile, 4.0) + vUvP.x) / 4.0, 1.0 - (floor(vTile / 4.0) + 1.0 - vUvP.y) / 2.0)) : texture2D(map, vUvP);
  float a = vColor.a * t.a; if (a < 0.004) discard; gl_FragColor = vec4(vColor.rgb, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

let dot: THREE.Texture | null = null;       // one shared fallback sprite for every scene
function softDot() {
  if (dot) return dot;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return (dot = new THREE.CanvasTexture(c));
}

const ATLAS = { value: null as THREE.Texture | null };
const USE_ATLAS = { value: 0 };
export function loadParticleAtlas(url = './assets/textures/particles/particle_atlas.png') {
  new THREE.TextureLoader().load(url, (t) => {
    t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
    ATLAS.value = t; USE_ATLAS.value = 1;
  }, undefined, () => console.warn('[DungeonBreak] particle atlas missing: using the soft dot'));
}

const STRIDE = 24;   // six vec4 per particle
class Pool {
  readonly points: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private data: Float32Array; private buf: THREE.InstancedInterleavedBuffer;
  private head = 0; private used = 0; private lo = Infinity; private hi = -1; private now = 0; private until = 0;
  private color = new THREE.Color(); private end = new THREE.Color();

  constructor(readonly n: number, additive: boolean, tex: THREE.Texture) {
    this.data = new Float32Array(n * STRIDE);
    this.buf = new THREE.InstancedInterleavedBuffer(this.data, STRIDE).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedInterleavedBuffer;
    const geo = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(1, 1);
    geo.index = quad.index; geo.setAttribute('position', quad.attributes.position);
    ['aPos', 'aVel', 'aSim', 'aCol', 'aEnd', 'aLook'].forEach((k, i) => geo.setAttribute(k, new THREE.InterleavedBufferAttribute(this.buf, 4, i * 4)));
    geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, atlas: ATLAS, useAtlas: USE_ATLAS, uNow: { value: 0 }, uWind: G.uWind, uFloor: { value: 0 }, uGain: { value: additive ? 1.7 : 1 } },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Mesh(geo, mat);
    this.points.frustumCulled = false; this.points.visible = false;
    this.points.renderOrder = additive ? 20 : 10;
  }

  spawn(e: Emit, count: number) {
    const [dx, dy, dz] = e.dir ?? [0, 1, 0], dl = Math.hypot(dx, dy, dz) || 1, spread = e.spread ?? 0.5, j = e.jitter ?? 0, d = this.data;
    for (let k = 0; k < count; k++) {
      const i = this.head, o = i * STRIDE;                 // ring buffer: the oldest particle is recycled first
      this.head = (this.head + 1) % this.n; this.used = Math.min(this.n, this.used + 1);
      this.lo = Math.min(this.lo, i); this.hi = Math.max(this.hi, i);
      let rx = Math.random() * 2 - 1, ry = Math.random() * 2 - 1, rz = Math.random() * 2 - 1;
      const rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; ry /= rl; rz /= rl;
      const vx = dx / dl * (1 - spread) + rx * spread, vy = dy / dl * (1 - spread) + ry * spread, vz = dz / dl * (1 - spread) + rz * spread;
      const sp = (e.speed[0] + Math.random() * (e.speed[1] - e.speed[0])) / (Math.hypot(vx, vy, vz) || 1), life = e.life[0] + Math.random() * (e.life[1] - e.life[0]);
      this.color.setHex(Array.isArray(e.color) ? e.color[(Math.random() * e.color.length) | 0] : e.color);
      if (e.colorEnd !== undefined) this.end.setHex(e.colorEnd); else this.end.copy(this.color);
      d.set([
        e.x + (Math.random() - 0.5) * 2 * j, e.y + (Math.random() - 0.5) * j, e.z + (Math.random() - 0.5) * 2 * j, this.now,
        vx * sp, vy * sp, vz * sp, life,
        e.gravity ?? 0, e.drag ?? 0, e.turbulence ?? 0, e.stretch ?? 0,
        this.color.r, this.color.g, this.color.b, e.alpha ?? 1,
        this.end.r, this.end.g, this.end.b, e.grow ?? 1,
        e.size[0] + Math.random() * (e.size[1] - e.size[0]), TEX[e.tex ?? 'dot'], Math.random() * Math.PI * 2, (e.spin ?? 0) * (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.8),
      ], o);
      this.until = Math.max(this.until, this.now + life);
    }
  }

  update(dt: number) {
    this.now += dt; this.points.material.uniforms.uNow.value = this.now;
    if (this.hi >= 0) {                                    // upload only the slots written since the last frame
      this.buf.clearUpdateRanges(); this.buf.addUpdateRange(this.lo * STRIDE, (this.hi - this.lo + 1) * STRIDE); this.buf.needsUpdate = true;
      this.lo = Infinity; this.hi = -1;
    }
    this.points.geometry.instanceCount = this.used;
    this.points.visible = this.now < this.until;
    if (!this.points.visible) { this.head = this.used = 0; if (this.now > 600) this.now = this.until = 0; }
  }

  clear() { this.head = this.used = 0; this.until = 0; this.points.geometry.instanceCount = 0; this.points.visible = false; }
}

export interface Emitter { x: number; y: number; z: number; rate: number; acc: number; active: boolean; make: (e: Emitter) => Emit }

export class Particles {
  readonly group = new THREE.Group();
  private add: Pool; private alpha: Pool;
  private emitters: Emitter[] = [];
  get quality() { return Q.p.particles; }

  constructor() {
    const tex = softDot();
    this.add = new Pool(4096, true, tex);
    this.alpha = new Pool(3072, false, tex);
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
    speed: [0.6 * s, 1.4 * s], dir: [0, 1, 0], spread: 0.25, grow: 0.2, jitter: 0.08 * s, additive: true, colorEnd: 0x7a1808, turbulence: 0.35,
    tex: Math.random() < 0.55 ? 'flame' : 'dot', spin: 1.5,
  }),
  ember: (x: number, y: number, z: number): Emit => ({
    x, y, z, count: 1, color: [0xff9a3c, 0xffd485], size: [0.06, 0.12], life: [1, 2.2], speed: [0.5, 1.6], dir: [0, 1, 0], spread: 0.5, drag: 0.4, additive: true, colorEnd: 0x8a1c04, turbulence: 0.9,
  }),
  smoke: (x: number, y: number, z: number, c = 0x3a3440): Emit => ({
    x, y, z, count: 1, color: c, size: [0.6, 1], life: [1.4, 2.4], speed: [0.4, 0.9], dir: [0, 1, 0], spread: 0.3, grow: 2.6, alpha: 0.35, additive: false, tex: 'smoke', spin: 0.6, turbulence: 0.6,
  }),
  steam: (x: number, y: number, z: number): Emit => ({
    x, y, z, count: 1, color: 0xe8eef2, size: [0.5, 0.9], life: [1.2, 2], speed: [0.6, 1.2], dir: [0, 1, 0], spread: 0.3, grow: 2.4, alpha: 0.28, additive: false, jitter: 0.6, tex: 'smoke', spin: 0.5, turbulence: 0.5,
  }),
  sparkle: (x: number, y: number, z: number, c: number | number[] = [0x45cfe5, 0xffd485, 0xffffff], n = 30): Emit => ({
    x, y, z, count: n, color: c, size: [0.12, 0.3], life: [0.5, 1.2], speed: [1, 3.5], spread: 1, drag: 1.5, gravity: -0.6, additive: true, tex: 'star', spin: 3,
  }),
  dust: (x: number, y: number, z: number, n = 6): Emit => ({
    x, y, z, count: n, color: 0x8a7f72, size: [0.25, 0.45], life: [0.4, 0.8], speed: [0.4, 1.2], dir: [0, 0.4, 0], spread: 1, grow: 2, alpha: 0.35, drag: 2, additive: false, tex: 'smoke', spin: 1,
  }),
  // Hot metal or electric sparks: fast streaks that fall and bounce.
  sparks: (x: number, y: number, z: number, n = 14, c: number | number[] = [0xffe2a0, 0xffb050]): Emit => ({
    x, y, z, count: n, color: c, colorEnd: 0xb02a06, size: [0.035, 0.07], life: [0.25, 0.7], speed: [2, 5.5], dir: [0, 0.8, 0], spread: 0.8, gravity: 9, drag: 0.6, stretch: 0.55, additive: true,
  }),
  debris: (x: number, y: number, z: number, n = 10, c: number | number[] = [0x5a5248, 0x7a6f60]): Emit => ({
    x, y, z, count: n, color: c, size: [0.05, 0.12], life: [0.6, 1.3], speed: [1.2, 3.2], dir: [0, 1, 0], spread: 0.75, gravity: 9, additive: false, tex: 'dirt', spin: 9,
  }),
  mote: (x: number, y: number, z: number): Emit => ({
    x, y, z, count: 1, color: 0xcab8a0, size: [0.025, 0.06], life: [4, 7], speed: [0.03, 0.14], spread: 1, alpha: 0.42, turbulence: 0.6, additive: true,
  }),
  firefly: (x: number, y: number, z: number): Emit => ({
    x, y, z, count: 1, color: 0xb8ff8a, colorEnd: 0x2f9a60, size: [0.05, 0.09], life: [2.5, 4.5], speed: [0.1, 0.4], spread: 1, turbulence: 2.2, additive: true,
  }),
  drip: (x: number, y: number, z: number): Emit => ({
    x, y, z, count: 1, color: 0x9fc4d8, size: [0.035, 0.05], life: [0.75, 0.75], speed: [0, 0.01], spread: 0, gravity: 10, stretch: 0.35, alpha: 0.8, additive: false,
  }),
  splash: (x: number, z: number, n = 7): Emit => ({
    x, y: 0.05, z, count: n, color: [0x9fc4d8, 0xd8eef8], size: [0.03, 0.065], life: [0.25, 0.5], speed: [0.9, 2], dir: [0, 1, 0], spread: 0.55, gravity: 9, stretch: 0.2, alpha: 0.75, additive: false,
  }),
  sweat: (x: number, y: number, z: number): Emit => ({
    x, y, z, count: 1, color: 0xbfe6ff, size: [0.05, 0.08], life: [0.4, 0.6], speed: [0.8, 1.5], dir: [0, 1, 0], spread: 0.7, gravity: 7, stretch: 0.15, alpha: 0.9, additive: false,
  }),
};
