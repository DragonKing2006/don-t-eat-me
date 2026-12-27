import * as THREE from 'three';
import { Q } from './QualityManager';
import { rng } from './NoiseDisplacement';

// Fractal lightning: recursive midpoint displacement with side branches, drawn as camera-facing ribbons with an HDR
// core. Bolts are pooled and one point light is shared, so a strike allocates nothing and recompiles nothing.

const POOL = 8, SEG = 220;
const VERT = `attribute vec3 dir; attribute vec2 side; varying vec2 vS;
void main(){ vS = vec2(side.x, 1.0); vec4 a = modelViewMatrix * vec4(position, 1.0); vec3 d = (modelViewMatrix * vec4(dir, 0.0)).xyz; vec2 n = normalize(vec2(-d.y, d.x) + 1e-5); a.xy += n * side.x * side.y; gl_Position = projectionMatrix * a; }`;
const FRAG = `varying vec2 vS; uniform vec3 uC; uniform float uA;
void main(){ float e = 1.0 - abs(vS.x); vec3 c = uC * e * e * 1.6 + vec3(5.0) * smoothstep(0.62, 0.95, e); gl_FragColor = vec4(c * uA, 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;
interface Bolt { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; a: THREE.Vector3; b: THREE.Vector3; t: number; life: number; next: number; width: number; rough: number; branches: number }
export interface StrikeOpts { color?: number; life?: number; width?: number; rough?: number; branches?: number; light?: number }

export class LightningSystem {
  readonly group = new THREE.Group();
  private bolts: Bolt[] = [];
  private light = new THREE.PointLight(0x9fd8ff, 0, 14, 1.5);
  private flash = 0;
  private arcs: { a: THREE.Vector3; b: THREE.Vector3; every: number; t: number; o: StrikeOpts; on: () => boolean }[] = [];
  private r = rng(777);

  constructor() {
    this.group.add(this.light);
    for (let i = 0; i < POOL; i++) {
      const g = new THREE.BufferGeometry(), v = SEG * 4;
      for (const [k, n] of [['position', 3], ['dir', 3], ['side', 2]] as const) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(v * n), n).setUsage(THREE.DynamicDrawUsage));
      const idx: number[] = []; for (let s = 0; s < SEG; s++) idx.push(s * 4, s * 4 + 1, s * 4 + 2, s * 4 + 2, s * 4 + 1, s * 4 + 3);
      g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { uC: { value: new THREE.Color() }, uA: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
      m.frustumCulled = false; m.visible = false; m.renderOrder = 25; this.group.add(m);
      this.bolts.push({ mesh: m, a: new THREE.Vector3(), b: new THREE.Vector3(), t: 1, life: 1, next: 0, width: 0.05, rough: 0.2, branches: 2 });
    }
  }

  // The path from a to b as points: each pass inserts a midpoint pushed sideways by half the previous amount.
  static path(a: THREE.Vector3, b: THREE.Vector3, rough: number, depth: number, rand: () => number): THREE.Vector3[] {
    let pts = [a.clone(), b.clone()], amp = a.distanceTo(b) * rough;
    for (let d = 0; d < depth; d++, amp *= 0.52) {
      const out: THREE.Vector3[] = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const dir = pts[i + 1].clone().sub(pts[i]).normalize(), off = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(2 * amp);
        off.addScaledVector(dir, -off.dot(dir));
        out.push(pts[i], pts[i].clone().add(pts[i + 1]).multiplyScalar(0.5).add(off));
      }
      out.push(pts[pts.length - 1]); pts = out;
    }
    return pts;
  }

  private rebuild(b: Bolt) {
    const g = b.mesh.geometry, P = g.attributes.position as THREE.BufferAttribute, D = g.attributes.dir as THREE.BufferAttribute, S = g.attributes.side as THREE.BufferAttribute; let s = 0;
    const lay = (pts: THREE.Vector3[], w: number) => {
      for (let i = 0; i < pts.length - 1 && s < SEG; i++, s++) {
        const p = pts[i], q = pts[i + 1], k0 = w * (1 - (i / pts.length) * 0.5), v = s * 4;
        [p, p, q, q].forEach((c, j) => { P.setXYZ(v + j, c.x, c.y, c.z); D.setXYZ(v + j, q.x - p.x, q.y - p.y, q.z - p.z); S.setXY(v + j, j % 2 ? 1 : -1, k0); });
      }
    };
    const main = LightningSystem.path(b.a, b.b, b.rough, 5, this.r); lay(main, b.width);
    const len = b.a.distanceTo(b.b);
    for (let i = 0; i < b.branches; i++) {
      const k = 4 + Math.floor(this.r() * (main.length - 10)), from = main[k], dir = main[k + 1].clone().sub(from).normalize();
      const tip = from.clone().addScaledVector(dir, len * (0.15 + this.r() * 0.2)).add(new THREE.Vector3(this.r() - 0.5, this.r() - 0.5, this.r() - 0.5).multiplyScalar(len * 0.35));
      const br = LightningSystem.path(from, tip, b.rough * 1.1, 4, this.r); lay(br, b.width * 0.55);
      if (this.r() < 0.5) { const f = br[8], t2 = f.clone().add(tip.clone().sub(from).multiplyScalar(0.4)).add(new THREE.Vector3(this.r() - 0.5, this.r() - 0.5, this.r() - 0.5).multiplyScalar(len * 0.2)); lay(LightningSystem.path(f, t2, b.rough, 3, this.r), b.width * 0.3); }
    }
    g.setDrawRange(0, s * 6); P.needsUpdate = D.needsUpdate = S.needsUpdate = true;
  }

  strike(a: THREE.Vector3, b: THREE.Vector3, o: StrikeOpts = {}) {
    const bolt = this.bolts.find((x) => !x.mesh.visible); if (!bolt) return;
    const soft = Q.reducedFlash;
    bolt.a.copy(a); bolt.b.copy(b); bolt.t = 0; bolt.next = 0; bolt.life = (o.life ?? 0.28) * (soft ? 2.2 : 1); bolt.width = o.width ?? 0.05; bolt.rough = o.rough ?? 0.2; bolt.branches = o.branches ?? 3;
    (bolt.mesh.material.uniforms.uC.value as THREE.Color).set(o.color ?? 0x66d8ff).multiplyScalar(3);
    bolt.mesh.visible = true;
    this.light.position.copy(a).lerp(b, 0.5); this.light.color.set(o.color ?? 0x9fd8ff); this.flash = Math.max(this.flash, (o.light ?? 14) * (soft ? 0.2 : 1));
  }

  // A standing arc that re-strikes at random intervals while `on()` is true.
  arc(a: THREE.Vector3, b: THREE.Vector3, every: number, o: StrikeOpts, on: () => boolean = () => true) { const x = { a, b, every, t: this.r() * every, o, on }; this.arcs.push(x); return x; }

  update(dt: number) {
    for (const s of this.arcs) { s.t -= dt; if (s.t <= 0) { s.t = s.every * (0.5 + this.r()) * (Q.reducedFlash ? 2.5 : 1); if (s.on()) this.strike(s.a, s.b, s.o); } }
    for (const b of this.bolts) {
      if (!b.mesh.visible) continue;
      b.t += dt; b.next -= dt;
      if (b.t >= b.life) { b.mesh.visible = false; continue; }
      if (b.next <= 0) { this.rebuild(b); b.next = Q.reducedFlash ? 9 : 0.045; }     // the path itself jumps; with reduced flashing it holds still
      const k = b.t / b.life;
      b.mesh.material.uniforms.uA.value = Q.reducedFlash ? Math.sin(k * Math.PI) * 0.45 : (1 - k) * (0.65 + this.r() * 0.35);
    }
    this.flash *= Math.exp(-dt * (Q.reducedFlash ? 3 : 12)); this.light.intensity = this.flash < 0.02 ? 0 : this.flash;
  }
  clear() { this.arcs = []; this.bolts.forEach((b) => (b.mesh.visible = false)); this.flash = 0; }
}
