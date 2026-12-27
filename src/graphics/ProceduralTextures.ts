import * as THREE from 'three';
import { Noise, rng } from './NoiseDisplacement';

// Every surface pattern in the game, generated at load. One texture array holds all of them: RG = normal slope,
// B = height (also used as cavity occlusion), A = roughness. Sampling one array keeps texture units and binds low.

export const LAYERS = ['stone', 'brick', 'wood', 'metal', 'rust', 'weave', 'leather', 'potato', 'moss', 'mud', 'ceramic', 'water', 'sand', 'rotten'] as const;
export type Layer = (typeof LAYERS)[number];
export const layerIndex = (l: Layer) => LAYERS.indexOf(l);

const N0 = new Noise(4242);
const cells = (seed: number, n: number) => { const r = rng(seed); return Array.from({ length: n * n }, () => [r(), r()]); };
const PTS = { a: cells(7, 6), b: cells(8, 14), c: cells(9, 24) };
// Tileable cellular noise: distance to the nearest and second nearest point, in cell units.
function worley(u: number, v: number, n: number, pts: number[][]): [number, number] {
  const x = u * n, y = v * n, X = Math.floor(x), Y = Math.floor(y); let f1 = 9, f2 = 9;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const c = pts[(((Y + j) % n + n) % n) * n + (((X + i) % n + n) % n)], d = Math.hypot(X + i + c[0] - x, Y + j + c[1] - y);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return [f1, f2];
}
const cl = (v: number) => Math.min(1, Math.max(0, v));
const ss = (a: number, b: number, v: number) => { const t = cl((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const f = (u: number, v: number, s: number, o = 4, z = 0.5) => N0.fbm(u * s, v * s, z, o, s);      // tileable FBM
const f2 = (u: number, v: number, su: number, sv: number, z = 1.5) => N0.at(u * su, v * sv, z, 256) ;   // stretched noise (periods divide 256)

// [height 0..1, roughness 0..1, normal strength]
const RECIPE: Record<Layer, (u: number, v: number) => [number, number]> = {
  stone: (u, v) => { const [a, b] = worley(u + f(u, v, 4, 2) * 0.05, v, 6, PTS.a); const crack = ss(0, 0.07, b - a); const h = 0.55 + f(u, v, 8, 5) * 0.45; return [h * (0.45 + 0.55 * crack), 0.82 + f(u, v, 16, 3) * 0.25]; },
  brick: (u, v) => {
    const rows = 6, row = Math.floor(v * rows), x = u * 3 + (row % 2) * 0.5, bx = x - Math.floor(x), by = v * rows - row, wob = f(u, v, 8, 3) * 0.05;
    const edge = Math.min(ss(0.0, 0.09, Math.min(bx, 1 - bx) + wob), ss(0.0, 0.16, Math.min(by, 1 - by) + wob));
    const [a, b] = worley(u, v, 6, PTS.a); const crack = 0.75 + 0.25 * ss(0, 0.05, b - a);
    return [edge * crack * (0.72 + f(u, v, 16, 4) * 0.35), 0.86 + (1 - edge) * 0.12 + f(u, v, 16, 2) * 0.15];
  },
  wood: (u, v) => { const g = f2(u, v, 32, 4) * 0.5 + f2(u, v, 64, 8, 2.5) * 0.3 + f2(u, v, 128, 4, 7.5) * 0.25; const seam = ss(0, 0.03, Math.min((u * 4) % 1, 1 - ((u * 4) % 1))); return [(0.6 + g * 0.4) * (0.35 + 0.65 * seam), 0.72 + g * 0.22]; },
  metal: (u, v) => { const s = Math.abs(f2(u, v, 4, 128)) + Math.abs(f2(v, u, 8, 128, 9.5)) * 0.6; const dent = f(u, v, 8, 3); return [0.7 - Math.max(0, 0.12 - s) * 2.2 + dent * 0.18, 0.4 + f(u, v, 8, 4) * 0.4 + Math.max(0, 0.1 - s) * 2]; },
  rust: (u, v) => { const r = f(u, v, 8, 5); return [0.5 + ss(-0.05, 0.25, r) * 0.35 + f(u, v, 32, 3) * 0.3, 0.62 + ss(-0.1, 0.2, r) * 0.35]; },
  weave: (u, v) => { const a = u * 40 * Math.PI, b = v * 40 * Math.PI, over = Math.sin(a) * Math.sin(b) > 0; const h = over ? Math.abs(Math.sin(a)) : Math.abs(Math.sin(b)); return [0.35 + h * 0.5 + f(u, v, 8, 3) * 0.2, 0.92]; },
  leather: (u, v) => { const [a, b] = worley(u, v, 24, PTS.c); return [0.4 + ss(0, 0.25, b - a) * 0.4 + f(u, v, 8, 3) * 0.25, 0.55 + a * 0.2]; },
  potato: (u, v) => { const [a] = worley(u, v, 14, PTS.b), [c] = worley(u, v, 6, PTS.a); return [cl(0.62 + f(u, v, 8, 5) * 0.4 - (1 - ss(0.05, 0.2, a)) * 0.3 - (1 - ss(0.03, 0.14, c)) * 0.35), 0.78 + f(u, v, 16, 3) * 0.25]; },
  moss: (u, v) => { const [a] = worley(u, v, 24, PTS.c); return [cl(0.9 - a * 0.8 + f(u, v, 32, 3) * 0.4), 0.98]; },
  mud: (u, v) => { const [a, b] = worley(u, v, 6, PTS.a); return [0.4 + ss(0, 0.12, b - a) * 0.25 + f(u, v, 8, 5) * 0.5, 0.5 + f(u, v, 4, 3) * 0.5]; },
  ceramic: (u, v) => { const [a, b] = worley(u, v, 14, PTS.b); return [0.75 - (1 - ss(0, 0.03, b - a)) * 0.12 + f(u, v, 4, 2) * 0.1, 0.22 + f(u, v, 8, 3) * 0.12]; },
  water: (u, v) => [0.5 + f(u, v, 4, 4, 3.5) * 0.5 + f(v, u, 8, 3, 8.5) * 0.25, 0.05],
  sand: (u, v) => [0.5 + f(u, v, 32, 3) * 0.5 + f2(u, v, 4, 32) * 0.18, 0.95],
  rotten: (u, v) => { const g = f2(u, v, 32, 4) * 0.5 + f2(u, v, 64, 8, 2.5) * 0.35, hole = ss(-0.02, 0.18, f(u, v, 8, 4, 6.5) + 0.12); return [(0.55 + g * 0.45) * (0.25 + 0.75 * hole), 0.92]; },
};
const BUMP: Partial<Record<Layer, number>> = { stone: 5, brick: 7, wood: 4, metal: 2.2, rust: 4, weave: 2.4, potato: 4.5, water: 9, ceramic: 1.5, sand: 3, rotten: 6, moss: 5 };

let arr: THREE.DataArrayTexture | null = null;
export function surfaceArray(size = 256): THREE.DataArrayTexture {
  if (arr) return arr;
  const S = size, data = new Uint8Array(S * S * 4 * LAYERS.length), h = new Float32Array(S * S), r = new Float32Array(S * S);
  LAYERS.forEach((name, l) => {
    const fn = RECIPE[name], bump = (BUMP[name] ?? 4) * (S / 256);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const [a, b] = fn(i / S, j / S); h[j * S + i] = cl(a); r[j * S + i] = cl(b); }
    const at = (i: number, j: number) => h[((j + S) % S) * S + ((i + S) % S)];
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const k = (l * S * S + j * S + i) * 4;
      data[k] = cl(0.5 - (at(i + 1, j) - at(i - 1, j)) * bump * 0.5) * 255;
      data[k + 1] = cl(0.5 - (at(i, j + 1) - at(i, j - 1)) * bump * 0.5) * 255;
      data[k + 2] = h[j * S + i] * 255; data[k + 3] = r[j * S + i] * 255;
    }
  });
  arr = new THREE.DataArrayTexture(data, S, S, LAYERS.length);
  arr.format = THREE.RGBAFormat; arr.wrapS = arr.wrapT = THREE.RepeatWrapping;
  arr.minFilter = THREE.LinearMipmapLinearFilter; arr.magFilter = THREE.LinearFilter; arr.generateMipmaps = true; arr.anisotropy = 4;
  arr.userData.keep = true; arr.needsUpdate = true;
  return arr;
}

let vol: THREE.Data3DTexture | null = null;
// Tileable 3D FBM for the ray-marched fog.
export function fogVolume(): THREE.Data3DTexture {
  if (vol) return vol;
  const S = 32, d = new Uint8Array(S * S * S), n = new Noise(31);
  for (let z = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) d[(z * S + y) * S + x] = cl(0.5 + n.fbm((x / S) * 4, (y / S) * 4, (z / S) * 4, 3, 4) * 1.1) * 255;
  vol = new THREE.Data3DTexture(d, S, S, S);
  vol.format = THREE.RedFormat; vol.minFilter = vol.magFilter = THREE.LinearFilter;
  vol.wrapS = vol.wrapT = vol.wrapR = THREE.RepeatWrapping; vol.userData.keep = true; vol.needsUpdate = true;
  return vol;
}
