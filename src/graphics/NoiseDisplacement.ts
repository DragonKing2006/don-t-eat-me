import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { Q } from './QualityManager';

// Seeded gradient noise, fractal sums, and the two ways the dungeon is displaced:
//  * CPU: rocks, stalactites, rubble and vault ribs get their vertices moved and normals recomputed.
//  * GPU: floors and walls are warped in the vertex shader from a height texture baked here. The CPU reads the very
//    same texture data, so feet, puddles and debris always agree with the drawn ground.

export class Noise {
  private p = new Uint8Array(512);
  constructor(seed: number) {
    const r = rng(seed), a = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    for (let i = 0; i < 512; i++) this.p[i] = a[i & 255];
  }
  // Perlin gradient noise in about [-1, 1]. `per` makes it repeat every `per` cells, for tileable textures.
  at(x: number, y: number, z: number, per = 256): number {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), fx = x - X, fy = y - Y, fz = z - Z, p = this.p;
    const w = (i: number) => (((i % per) + per) % per) & 255;
    const u = fade(fx), v = fade(fy), s = fade(fz);
    const x0 = w(X), x1 = w(X + 1), y0 = w(Y), y1 = w(Y + 1), z0 = w(Z), z1 = w(Z + 1);
    const h = (i: number, j: number, k: number) => p[p[p[i] + j] + k];
    const a = mix(mix(grad(h(x0, y0, z0), fx, fy, fz), grad(h(x1, y0, z0), fx - 1, fy, fz), u), mix(grad(h(x0, y1, z0), fx, fy - 1, fz), grad(h(x1, y1, z0), fx - 1, fy - 1, fz), u), v);
    const b = mix(mix(grad(h(x0, y0, z1), fx, fy, fz - 1), grad(h(x1, y0, z1), fx - 1, fy, fz - 1), u), mix(grad(h(x0, y1, z1), fx, fy - 1, fz - 1), grad(h(x1, y1, z1), fx - 1, fy - 1, fz - 1), u), v);
    return mix(a, b, s);
  }
  fbm(x: number, y: number, z: number, oct = 4, per = 256, ridged = false): number {
    let sum = 0, amp = 0.5, f = 1;
    for (let o = 0; o < oct; o++) {
      const n = this.at(x * f, y * f, z * f, per * f);
      sum += amp * (ridged ? 1 - 2 * Math.abs(n) : n);
      amp *= 0.5; f *= 2;
    }
    return sum;
  }
}
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function grad(h: number, x: number, y: number, z: number) {
  const g = h & 15, u = g < 8 ? x : y, v = g < 4 ? y : g === 12 || g === 14 ? x : z;
  return ((g & 1) ? -u : u) + ((g & 2) ? -v : v);
}
export function rng(seed: number) {
  let s = (seed ^ 0x9e3779b9) >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------- the shared ground field ----------
export const FIELD_M = 32;                      // metres before the field repeats
const FIELD_N = 256;
const GROUND_DEPTH = 0.085;                     // deepest dip in metres at displacement 1: the floor only ever goes down
export const TILE_TOP = 0.05;                   // top face of the KayKit floor tiles
const field = new Float32Array(FIELD_N * FIELD_N * 4);   // height (-1..0), dh/dx, dh/dz, wetness
let fieldTex: THREE.DataTexture | null = null;

export function groundTexture(): THREE.DataTexture {
  if (fieldTex) return fieldTex;
  const n = new Noise(1717), wet = new Noise(99), N = FIELD_N;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = (i / N) * 8, y = (j / N) * 8;     // eight cells of 4 m, then finer octaves
    const h = n.fbm(x, y, 0.5, 5, 8), k = (j * N + i) * 4;
    field[k] = -Math.min(1, Math.max(0, 0.42 - h * 1.35));
    field[k + 3] = Math.min(1, Math.max(0, 0.5 + wet.fbm(x / 2, y / 2, 3.5, 3, 4) * 1.6));
  }
  const cell = FIELD_M / N, at = (i: number, j: number) => field[(((j + N) % N) * N + ((i + N) % N)) * 4];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = (j * N + i) * 4;
    field[k + 1] = (at(i + 1, j) - at(i - 1, j)) / (2 * cell);
    field[k + 2] = (at(i, j + 1) - at(i, j - 1)) / (2 * cell);
  }
  const half = new Uint16Array(field.length);
  for (let i = 0; i < field.length; i++) half[i] = THREE.DataUtils.toHalfFloat(field[i]);
  fieldTex = new THREE.DataTexture(half, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  fieldTex.wrapS = fieldTex.wrapT = THREE.RepeatWrapping;
  fieldTex.minFilter = fieldTex.magFilter = THREE.LinearFilter;
  fieldTex.userData.keep = true; fieldTex.needsUpdate = true;
  return fieldTex;
}

export const groundAmp = () => GROUND_DEPTH * Q.p.displace;

// Bilinear read of the same data the vertex shader samples. c: 0 height (metres), 1 and 2 slope, 3 wetness.
export function sampleGround(x: number, z: number, c = 0): number {
  if (!fieldTex) groundTexture();
  const N = FIELD_N, u = (x / FIELD_M) * N - 0.5, v = (z / FIELD_M) * N - 0.5, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
  const at = (a: number, b: number) => field[((((b % N) + N) % N) * N + (((a % N) + N) % N)) * 4 + c];
  const s = mix(mix(at(i, j), at(i + 1, j), fu), mix(at(i, j + 1), at(i + 1, j + 1), fu), fv);
  return c === 3 ? s : s * groundAmp();
}

// ---------- CPU displacement ----------
export interface DisplaceOpts { seed: number; amp: number; freq: number; octaves?: number; ridged?: boolean; flatBase?: boolean }

export function displaceGeometry(geo: THREE.BufferGeometry, o: DisplaceOpts): THREE.BufferGeometry {
  // Weld by position first, so split normals or UV seams cannot tear open.
  const src = geo.clone(); for (const k of Object.keys(src.attributes)) if (k !== 'position') src.deleteAttribute(k);
  const g = mergeVertices(src, 1e-4), n = new Noise(o.seed), pos = g.attributes.position as THREE.BufferAttribute, v = new THREE.Vector3(), nm = new THREE.Vector3();
  g.computeVertexNormals();
  const N = g.attributes.normal as THREE.BufferAttribute, out = new Float32Array(pos.array.length);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i); nm.fromBufferAttribute(N, i);
    let d = n.fbm(v.x * o.freq, v.y * o.freq, v.z * o.freq, o.octaves ?? 4, 256, o.ridged) * o.amp;
    if (o.flatBase && v.y <= 0.001) d = 0;
    v.addScaledVector(nm, d); v.toArray(out, i * 3);
  }
  g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  g.computeVertexNormals(); g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}

// Splits every edge longer than `max`. Shared edges split at the same midpoint, so no cracks appear.
export function subdivide(src: THREE.BufferGeometry, max: number, scale = new THREE.Vector3(1, 1, 1)): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
  type V = number[];
  const get = (i: number): V => [P.getX(i), P.getY(i), P.getZ(i), N.getX(i), N.getY(i), N.getZ(i), U ? U.getX(i) : 0, U ? U.getY(i) : 0];
  const len = (a: V, b: V) => Math.hypot((a[0] - b[0]) * scale.x, (a[1] - b[1]) * scale.y, (a[2] - b[2]) * scale.z);
  const half = (a: V, b: V) => a.map((x, i) => (x + b[i]) / 2);
  const stack: [V, V, V][] = [], out: V[] = [];
  for (let i = 0; i < P.count; i += 3) stack.push([get(i), get(i + 1), get(i + 2)]);
  while (stack.length) {
    const [a, b, c] = stack.pop()!, ab = len(a, b), bc = len(b, c), ca = len(c, a), m = Math.max(ab, bc, ca);
    if (m <= max || out.length > 60000) { out.push(a, b, c); continue; }
    if (m === ab) { const h = half(a, b); stack.push([a, h, c], [h, b, c]); }
    else if (m === bc) { const h = half(b, c); stack.push([a, b, h], [a, h, c]); }
    else { const h = half(c, a); stack.push([a, b, h], [h, b, c]); }
  }
  const res = new THREE.BufferGeometry(), f = (o: number, n: number) => new THREE.BufferAttribute(new Float32Array(out.flatMap((v) => v.slice(o, o + n))), n);
  res.setAttribute('position', f(0, 3)); res.setAttribute('normal', f(3, 3)); res.setAttribute('uv', f(6, 2));
  const m = mergeVertices(res, 1e-4); m.computeBoundingSphere();
  return m;
}

const cache = new Map<string, THREE.BufferGeometry>();
// Subdivided copy of a model part for the current preset, shared and cached.
export function denseGeometry(name: string, geo: THREE.BufferGeometry, scale: THREE.Vector3) {
  const e = Q.p.edge;
  if (!e) return geo;
  const key = `${name}|${geo.uuid}|${e}|${scale.toArray().map((v) => v.toFixed(2))}`;
  let g = cache.get(key);
  if (!g) { g = subdivide(geo, e, scale); g.userData.keep = true; cache.set(key, g); }
  return g;
}
