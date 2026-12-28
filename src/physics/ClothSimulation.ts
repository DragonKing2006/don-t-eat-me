import * as THREE from 'three';
import { Q } from '../graphics/QualityManager';
import { G } from '../graphics/MaterialLibrary';

// Verlet cloth: a grid of points with structural, shear and bend distance constraints solved iteratively
// (position-based dynamics). Pins follow a bone or stay on a wall. Simulated in world space, drawn as a child of any object.

export interface Ball { x: number; y: number; z: number; r: number }
export interface ClothOpts {
  nx: number; ny: number;
  rest: (u: number, v: number) => THREE.Vector3;          // rest shape in world space; v = 0 is the top edge
  pinned?: (i: number, j: number) => boolean;             // default: the whole top row
  material: THREE.Material; wind?: number; damping?: number; gravity?: number; ragged?: number;
}

export class Cloth {
  readonly mesh: THREE.Mesh;
  readonly balls: Ball[] = [];
  private p: Float32Array; private q: Float32Array; private pin: Uint8Array; private pinPos: Float32Array;
  private links: number[] = []; private rest: number[] = [];
  private acc = 0; private inv = new THREE.Matrix4(); private v = new THREE.Vector3(); private seed = Math.random() * 100;
  private n: number;

  constructor(private o: ClothOpts) {
    const { nx, ny } = o, n = this.n = nx * ny;
    this.p = new Float32Array(n * 3); this.q = new Float32Array(n * 3); this.pin = new Uint8Array(n); this.pinPos = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2), idx: number[] = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, r = o.rest(i / (nx - 1), j / (ny - 1)); r.toArray(this.p, k * 3); r.toArray(this.q, k * 3); r.toArray(this.pinPos, k * 3);
      uv[k * 2] = i / (nx - 1); uv[k * 2 + 1] = 1 - j / (ny - 1);
      this.pin[k] = (o.pinned ? o.pinned(i, j) : j === 0) ? 1 : 0;
      if (i < nx - 1 && j < ny - 1) {
        const torn = o.ragged && j > ny * 0.55 && Math.sin(i * 12.9 + j * 78.2) * 0.5 + 0.5 < o.ragged * (j / ny);   // moth holes near the hem
        if (!torn) idx.push(k, k + nx, k + 1, k + 1, k + nx, k + nx + 1);
      }
    }
    const link = (a: number, b: number, s: number) => { this.links.push(a, b); this.rest.push(this.dist(a, b), s); };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (i < nx - 1) link(k, k + 1, 1);
      if (j < ny - 1) link(k, k + nx, 1);
      if (i < nx - 1 && j < ny - 1) { link(k, k + nx + 1, 0.4); link(k + 1, k + nx, 0.4); }
      if (i < nx - 2) link(k, k + 2, 0.15);
      if (j < ny - 2) link(k, k + 2 * nx, 0.15);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, o.material); this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.frustumCulled = false;
  }
  private dist(a: number, b: number) { const p = this.p; return Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]); }

  setPin(i: number, j: number, v: THREE.Vector3) { v.toArray(this.pinPos, (j * this.o.nx + i) * 3); }

  update(dt: number) {
    const { p, q, pin, pinPos } = this, it = Math.max(2, Q.p.cloth), fixed = 1 / 60;
    // A teleport (new round, new room) carries the whole sheet along instead of stretching it across the map.
    for (let k = 0; k < this.n; k++) if (pin[k]) {
      const dx = pinPos[k * 3] - p[k * 3], dy = pinPos[k * 3 + 1] - p[k * 3 + 1], dz = pinPos[k * 3 + 2] - p[k * 3 + 2];
      if (dx * dx + dy * dy + dz * dz > 1.5) for (let m = 0; m < this.n * 3; m += 3) for (const a of [p, q]) { a[m] += dx; a[m + 1] += dy; a[m + 2] += dz; }
      break;
    }
    this.acc = Math.min(this.acc + dt, 0.05);
    const w = G.uWind.value, wind = (this.o.wind ?? 1) * (Q.reducedMotion ? 0.3 : 1), damp = this.o.damping ?? 0.97, grav = (this.o.gravity ?? 9.8) * fixed * fixed;
    while (this.acc >= fixed) {
      this.acc -= fixed;
      const t = G.uTime.value;
      for (let k = 0; k < this.n; k++) {
        const o = k * 3;
        if (pin[k]) { q[o] = p[o]; q[o + 1] = p[o + 1]; q[o + 2] = p[o + 2]; p[o] = pinPos[o]; p[o + 1] = pinPos[o + 1]; p[o + 2] = pinPos[o + 2]; continue; }
        const x = p[o], y = p[o + 1], z = p[o + 2], gust = (Math.sin(t * 1.7 + x * 1.3 + y * 0.8 + this.seed) + Math.sin(t * 3.7 + z * 2.1 + y * 1.9) * 0.5) * wind * 0.0009;
        p[o] += (x - q[o]) * damp + w.x * gust; p[o + 1] += (y - q[o + 1]) * damp - grav; p[o + 2] += (z - q[o + 2]) * damp + w.z * gust + gust * 0.5;
        q[o] = x; q[o + 1] = y; q[o + 2] = z;
      }
      for (let s = 0; s < it; s++) {
        for (let l = 0; l < this.links.length; l += 2) {
          const a = this.links[l] * 3, b = this.links[l + 1] * 3, wa = pin[this.links[l]] ? 0 : 1, wb = pin[this.links[l + 1]] ? 0 : 1; if (!(wa + wb)) continue;
          const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2], d = Math.hypot(dx, dy, dz) || 1e-6, f = ((d - this.rest[l]) / d) * this.rest[l + 1] / (wa + wb);
          p[a] += dx * f * wa; p[a + 1] += dy * f * wa; p[a + 2] += dz * f * wa; p[b] -= dx * f * wb; p[b + 1] -= dy * f * wb; p[b + 2] -= dz * f * wb;
        }
        for (const c of this.balls) for (let k = 0; k < this.n; k++) {
          if (pin[k]) continue;
          const o = k * 3, dx = p[o] - c.x, dy = p[o + 1] - c.y, dz = p[o + 2] - c.z, d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < c.r * c.r) { const d = Math.sqrt(d2) || 1e-6, f = (c.r - d) / d; p[o] += dx * f; p[o + 1] += dy * f; p[o + 2] += dz * f; }
        }
      }
      for (let k = 0; k < this.n; k++) if (p[k * 3 + 1] < 0.06) p[k * 3 + 1] = 0.06;
    }
    const g = this.mesh.geometry, P = g.attributes.position as THREE.BufferAttribute;
    if (this.mesh.parent) this.inv.copy(this.mesh.parent.matrixWorld).invert(); else this.inv.identity();
    for (let k = 0; k < this.n; k++) { this.v.fromArray(p, k * 3).applyMatrix4(this.inv); P.setXYZ(k, this.v.x, this.v.y, this.v.z); }
    P.needsUpdate = true; g.computeVertexNormals();
  }
  dispose() { this.mesh.geometry.dispose(); this.mesh.removeFromParent(); }
}
