import * as THREE from 'three';
import { Q } from '../graphics/QualityManager';
import { rng, sampleGround, TILE_TOP } from '../graphics/NoiseDisplacement';
import { cloneMat, pbr } from '../graphics/MaterialLibrary';
import type { CollisionWorld } from '../systems/Collision';

// Voronoi fracture. A shape is a set of convex pieces; each Voronoi cell is the shape clipped by the bisector planes
// between its seed and every other seed. Cells are cut once per shape and cached. Flying fragments are pooled rigid
// bodies with gravity, spin, wall and floor bounces. Purely cosmetic: they never touch the collision world.

interface Face { pts: THREE.Vector3[]; inner: boolean }
type Piece = Face[];
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// Convex prism from two rings of points (bottom, top).
function prism(b: THREE.Vector3[], t: THREE.Vector3[]): Piece {
  const f: Piece = [{ pts: [...b], inner: false }, { pts: [...t].reverse(), inner: false }];
  for (let i = 0; i < b.length; i++) { const j = (i + 1) % b.length; f.push({ pts: [b[j].clone(), b[i].clone(), t[i].clone(), t[j].clone()], inner: false }); }
  return f;
}
const ring = (r: number, y: number, n: number) => Array.from({ length: n }, (_, i) => V(Math.cos((i / n) * Math.PI * 2) * r, y, Math.sin((i / n) * Math.PI * 2) * r));
const boxPiece = (w: number, h: number, d: number): Piece => { const r = (y: number) => [V(-w / 2, y, -d / 2), V(w / 2, y, -d / 2), V(w / 2, y, d / 2), V(-w / 2, y, d / 2)]; return prism(r(0), r(h)); };
// A hollow clay pot: wall segments between an outer and an inner ring, plus a base.
function potPieces(): Piece[] {
  const n = 10, prof: [number, number][] = [[0.15, 0], [0.25, 0.16], [0.24, 0.32], [0.15, 0.44], [0.19, 0.5]], out: Piece[] = [prism(ring(0.15, 0, n), ring(0.17, 0.035, n))];
  for (let k = 0; k < prof.length - 1; k++) for (let i = 0; i < n; i++) {
    const [r0, y0] = prof[k], [r1, y1] = prof[k + 1], p = (r: number, y: number, j: number) => V(Math.cos((j / n) * Math.PI * 2) * r, y, Math.sin((j / n) * Math.PI * 2) * r), t = 0.03;
    out.push(prism([p(r0, y0, i), p(r0, y0, i + 1), p(r0 - t, y0, i + 1), p(r0 - t, y0, i)], [p(r1, y1, i), p(r1, y1, i + 1), p(r1 - t, y1, i + 1), p(r1 - t, y1, i)]));
  }
  return out;
}

// Keeps the part of a convex piece where n·p <= d, closing the cut with an interior face.
function clip(piece: Piece, n: THREE.Vector3, d: number): Piece {
  const out: Piece = [], cut: THREE.Vector3[] = [];
  for (const f of piece) {
    const r: THREE.Vector3[] = [];
    for (let i = 0; i < f.pts.length; i++) {
      const a = f.pts[i], b = f.pts[(i + 1) % f.pts.length], da = n.dot(a) - d, db = n.dot(b) - d;
      if (da <= 0) r.push(a);
      if ((da < 0 && db > 0) || (da > 0 && db < 0)) { const p = a.clone().lerp(b, da / (da - db)); r.push(p); cut.push(p); }
    }
    if (r.length > 2) out.push({ pts: r, inner: f.inner });
  }
  if (cut.length > 2) {
    const c = cut.reduce((s, p) => s.add(p), V(0, 0, 0)).divideScalar(cut.length), u = V(0, 0, 0).subVectors(cut[0], c).normalize(), w = n.clone().cross(u);
    const key = (p: THREE.Vector3) => { const q = p.clone().sub(c); return Math.atan2(q.dot(w), q.dot(u)); };
    const s = cut.sort((a, b) => key(a) - key(b)).filter((p, i, l) => i === 0 || p.distanceToSquared(l[i - 1]) > 1e-9);
    if (s.length > 2) out.push({ pts: s, inner: true });
  }
  return out;
}

export interface Cell { geo: THREE.BufferGeometry; at: THREE.Vector3; r: number }
export function voronoi(pieces: Piece[], seeds: THREE.Vector3[]): Cell[] {
  const cells: Cell[] = [];
  for (const s of seeds) {
    const pos: number[] = [], nor: number[] = [], col: number[] = [];
    for (const base of pieces) {
      let p = base;
      for (const o of seeds) {
        if (o === s || !p.length) continue;
        const n = o.clone().sub(s), mid = o.clone().add(s).multiplyScalar(0.5); n.normalize(); p = clip(p, n, n.dot(mid));
      }
      if (p.length < 4) continue;
      const mid = p.flatMap((f) => f.pts).reduce((a, b) => a.add(b), V(0, 0, 0)).divideScalar(p.reduce((a, f) => a + f.pts.length, 0));
      for (const f of p) {
        const n = f.pts[1].clone().sub(f.pts[0]).cross(f.pts[2].clone().sub(f.pts[0])).normalize(), flip = n.dot(f.pts[0].clone().sub(mid)) < 0; if (flip) n.negate();
        for (let i = 1; i < f.pts.length - 1; i++) for (const q of flip ? [f.pts[0], f.pts[i + 1], f.pts[i]] : [f.pts[0], f.pts[i], f.pts[i + 1]]) { pos.push(q.x, q.y, q.z); nor.push(n.x, n.y, n.z); const k = f.inner ? 1.5 : 1; col.push(k, k * (f.inner ? 0.94 : 1), k * (f.inner ? 0.86 : 1)); }
      }
    }
    if (!pos.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeBoundingBox(); const at = g.boundingBox!.getCenter(V(0, 0, 0)); g.translate(-at.x, -at.y, -at.z); g.computeBoundingSphere(); g.userData.keep = true;
    cells.push({ geo: g, at, r: g.boundingSphere!.radius });
  }
  return cells;
}

export type Breakable = 'plate' | 'pot' | 'crate' | 'rock' | 'pillar';
const SHAPE: Record<Breakable, { pieces: () => Piece[]; size: [number, number, number]; seeds: number; mat: string }> = {
  plate: { pieces: () => [prism(ring(0.15, 0, 14), ring(0.23, 0.035, 14))], size: [0.46, 0.035, 0.46], seeds: 11, mat: 'ceramic' },
  pot: { pieces: potPieces, size: [0.5, 0.5, 0.5], seeds: 14, mat: 'terracotta' },
  crate: { pieces: () => { const p = (w: number, h: number, d: number, x: number, y: number, z: number) => boxPiece(w, h, d).map((f) => ({ ...f, pts: f.pts.map((q) => q.clone().add(V(x, y, z))) })); return [p(0.6, 0.6, 0.05, 0, 0, 0.28), p(0.6, 0.6, 0.05, 0, 0, -0.28), p(0.05, 0.6, 0.5, 0.28, 0, 0), p(0.05, 0.6, 0.5, -0.28, 0, 0), p(0.5, 0.05, 0.5, 0, 0, 0), p(0.5, 0.05, 0.5, 0, 0.55, 0)]; }, size: [0.6, 0.6, 0.6], seeds: 16, mat: 'woodInside' },
  rock: { pieces: () => [prism(ring(0.2, 0, 7), ring(0.27, 0.2, 7)), prism(ring(0.27, 0.2, 7), ring(0.13, 0.38, 7))], size: [0.5, 0.38, 0.5], seeds: 9, mat: 'rock' },
  pillar: { pieces: () => [prism(ring(0.34, 0, 8), ring(0.3, 1.1, 8))], size: [0.66, 1.1, 0.66], seeds: 18, mat: 'rock' },
};
const cells = new Map<string, Cell[]>(), mats = new Map<string, THREE.Material>();
export function cellsOf(type: Breakable, variant = 0): Cell[] {
  const key = `${type}|${variant}`; let c = cells.get(key);
  if (!c) { const s = SHAPE[type], r = rng(900 + variant * 77 + s.seeds); c = voronoi(s.pieces(), Array.from({ length: s.seeds }, () => V((r() - 0.5) * s.size[0], r() * s.size[1], (r() - 0.5) * s.size[2]))); cells.set(key, c); }
  return c;
}
export function breakMat(type: Breakable) {
  let m = mats.get(type);
  if (!m) { m = cloneMat(pbr(SHAPE[type].mat)); m.vertexColors = true; m.side = THREE.DoubleSide; m.userData.keep = true; mats.set(type, m); }
  return m;
}
// The unbroken object: its own cells in place, merged into one mesh, so breaking it changes nothing until they move.
export function wholeGeometry(type: Breakable): THREE.BufferGeometry {
  const src = cellsOf(type), g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'color']) g.setAttribute(k, new THREE.Float32BufferAttribute(src.flatMap((c) => { const a = Array.from(c.geo.attributes[k].array); if (k === 'position') for (let i = 0; i < a.length; i += 3) { a[i] += c.at.x; a[i + 1] += c.at.y; a[i + 2] += c.at.z; } if (k === 'color') a.fill(1); return a; }), 3));
  g.computeBoundingSphere(); return g;
}

interface Frag { mesh: THREE.Mesh; v: THREE.Vector3; w: THREE.Vector3; r: number; t: number; life: number; rest: boolean; size: number }

export class FractureSystem {
  readonly group = new THREE.Group();
  private live: Frag[] = []; private pool: Frag[] = [];
  private q = new THREE.Quaternion(); private ax = new THREE.Vector3();
  constructor(private world: CollisionWorld | null) {}
  get active() { return this.live.length; }

  // Breaks `type` standing at (x, y, z). `push` is the blow's velocity.
  shatter(type: Breakable, x: number, y: number, z: number, push: { x: number; y: number; z: number }, scale = 1, rotY = 0) {
    const mat = breakMat(type), turn = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), rotY), power = Math.hypot(push.x, push.y, push.z);
    for (const c of cellsOf(type)) {
      if (this.live.length >= Q.p.fragments) this.retire(0);                      // over the cap: the oldest fragment goes first
      const f = this.pool.pop() ?? { mesh: new THREE.Mesh(), v: V(0, 0, 0), w: V(0, 0, 0), r: 0, t: 0, life: 0, rest: false, size: 1 }, at = c.at.clone().multiplyScalar(scale).applyQuaternion(turn);
      f.mesh.geometry = c.geo; f.mesh.material = mat; f.mesh.castShadow = true; f.mesh.receiveShadow = true; f.mesh.visible = true;
      f.mesh.position.set(x + at.x, y + at.y, z + at.z); f.mesh.quaternion.copy(turn); f.mesh.scale.setScalar(scale);
      const out = V(at.x, 0, at.z).normalize().multiplyScalar(0.5 + Math.random() * 1.1 + power * 0.12);
      f.v.set(push.x * (0.35 + Math.random() * 0.5) + out.x, push.y * 0.4 + 0.8 + Math.random() * 1.7, push.z * (0.35 + Math.random() * 0.5) + out.z);
      f.w.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(16);
      f.r = Math.max(0.018, c.r * scale * 0.42); f.t = 0; f.life = 4 + Math.random() * 3; f.rest = false; f.size = scale;
      this.group.add(f.mesh); this.live.push(f);
    }
  }

  private retire(i: number) { const [f] = this.live.splice(i, 1); f.mesh.visible = false; f.mesh.removeFromParent(); this.pool.push(f); }

  update(dt: number) {
    const h = Math.min(dt, 0.033);
    for (let i = this.live.length - 1; i >= 0; i--) {
      const f = this.live[i], p = f.mesh.position; f.t += dt;
      if (f.t > f.life) { this.retire(i); continue; }
      f.mesh.scale.setScalar(f.size * Math.min(1, (f.life - f.t) / 0.6));
      if (f.rest) continue;
      f.v.y -= 9.8 * h;
      const nx = p.x + f.v.x * h, nz = p.z + f.v.z * h;
      if (this.world && p.y < 1.8 && this.world.overlaps(nx, p.z, f.r, 'potato')) f.v.x *= -0.4; else p.x = nx;
      if (this.world && p.y < 1.8 && this.world.overlaps(p.x, nz, f.r, 'potato')) f.v.z *= -0.4; else p.z = nz;
      p.y += f.v.y * h;
      const g = TILE_TOP + sampleGround(p.x, p.z) + f.r;
      if (p.y < g) {
        p.y = g; if (f.v.y < 0) f.v.y *= -0.32; f.v.x *= 0.72; f.v.z *= 0.72; f.w.multiplyScalar(0.6);
        if (f.v.lengthSq() < 0.12) f.rest = true;
      }
      const s = f.w.length(); if (s > 0.01) f.mesh.quaternion.premultiply(this.q.setFromAxisAngle(this.ax.copy(f.w).divideScalar(s), s * h));
    }
  }
  clear() { while (this.live.length) this.retire(0); }
}
