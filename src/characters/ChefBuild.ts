import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Noise } from '../graphics/NoiseDisplacement';
import { paint } from './Face';

// Builds the chef's look on top of the Poly Molly prison cook. The rig and its six clips stay as they are; the twenty
// body parts become one smooth skinned mesh with a cartoon silhouette (belly, thick forearms, big hands), and the head,
// hat, moustache and clothing details are sculpted here in the rig's own units (metres before the 1.55 scale).

const keep = <T extends THREE.BufferGeometry>(g: T) => { g.userData.keep = true; return g; };
const ss = THREE.MathUtils.smoothstep, bell = (v: number, c: number, w: number) => Math.exp(-(((v - c) / w) ** 2));
export const HEAD = new THREE.Vector3(0, 1.495, -0.012), SPINE2 = new THREE.Vector3(0, 1.241, 0.011), HIPS = new THREE.Vector3(0, 0.936, 0.028);

// ---------- body ----------
let torso: THREE.BufferGeometry | null = null;                    // bind-pose torso, asked for surface depths below
const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), ray = new THREE.Ray(), hit = new THREE.Vector3();
function cast(g: THREE.BufferGeometry, o: THREE.Vector3, d: THREE.Vector3) {
  const p = g.attributes.position, ix = g.index!; let far = -1; ray.set(o, d);
  for (let t = 0; t < ix.count; t += 3) { A.fromBufferAttribute(p, ix.getX(t)); B.fromBufferAttribute(p, ix.getX(t + 1)); C.fromBufferAttribute(p, ix.getX(t + 2)); if (ray.intersectTriangle(A, B, C, false, hit)) far = Math.max(far, hit.distanceTo(o)); }
  return far;
}
export const torsoFront = (x: number, y: number) => { const r = torso ? cast(torso, new THREE.Vector3(x, y, -0.5), new THREE.Vector3(0, 0, 1)) : -1; return r < 0 ? 0 : r - 0.5; };
const torsoRadius = (a: number, y: number) => { const r = torso ? cast(torso, new THREE.Vector3(0, y, 0.02), new THREE.Vector3(Math.sin(a), 0, Math.cos(a))) : -1; return r < 0 ? 0.22 : r; };

function reshape(name: string, v: THREE.Vector3) {
  if (/hips|spine|chest/i.test(name)) {
    const k = bell(v.y, 1.04, 0.17);
    v.z *= v.z > 0 ? 1 + 0.42 * k : 1 + 0.1 * k; v.x *= 1 + 0.13 * k + 0.05 * bell(v.y, 1.33, 0.08);
  } else if (/upperArm/.test(name)) { v.y = 1.304 + (v.y - 1.304) * 1.18; v.z *= 1.22; }
  else if (/lowerArm/.test(name)) { const k = 1 + 0.42 * bell(Math.abs(v.x), 0.57, 0.09); v.y = 1.304 + (v.y - 1.304) * k; v.z *= k; }
  else if (/hand/.test(name)) { const w = Math.sign(v.x) * 0.69; v.x = w + (v.x - w) * 1.45; v.y = 1.304 + (v.y - 1.304) * 1.6; v.z *= 1.55; }
  else if (/neck/.test(name)) { v.x *= 1.45; v.z *= 1.4; }
  else if (/foot|toe/.test(name)) { const c = Math.sign(v.x) * 0.098; v.x = c + (v.x - c) * 1.32; v.z = v.z > 0 ? v.z * 1.4 : v.z * 1.15; }
  else if (/Leg/.test(name)) { const c = Math.sign(v.x) * 0.1, k = 1.12 + 0.1 * ss(0.5 - v.y, 0, 0.35); v.x = c + (v.x - c) * k; v.z *= k * 1.04; }
}
// Averages normals across facets that meet at less than 60 degrees, so cloth folds stay but polygons disappear.
function soften(g: THREE.BufferGeometry) {
  const p = g.attributes.position, n = g.attributes.normal, near = new Map<string, number[]>(), out = new Float32Array(p.count * 3), a = new THREE.Vector3(), b = new THREE.Vector3(), s = new THREE.Vector3();
  const key = (i: number) => `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
  for (let i = 0; i < p.count; i++) { const k = key(i); (near.get(k) ?? near.set(k, []).get(k)!).push(i); }
  for (let i = 0; i < p.count; i++) { a.fromBufferAttribute(n, i); s.set(0, 0, 0); for (const j of near.get(key(i))!) { b.fromBufferAttribute(n, j); if (a.dot(b) > 0.45) s.add(b); } s.normalize().toArray(out, i * 3); }
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
}

// Turns the loaded model into the one every Chef clones. Works on the model in place.
export function prepareChef(model: THREE.Object3D) {
  const parts: THREE.SkinnedMesh[] = []; model.updateMatrixWorld(true);
  model.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) parts.push(o as THREE.SkinnedMesh); });
  if (!parts.length) return;
  const sk = parts[0].skeleton, at = new Map(sk.bones.map((b, i) => [b.name, i])), geos: THREE.BufferGeometry[] = [], body: THREE.BufferGeometry[] = [], v = new THREE.Vector3();
  for (const m of parts) {
    if (m.name === 'head') continue;                              // sculpted below
    const g = m.geometry.clone(), p = g.attributes.position as THREE.BufferAttribute, j = g.attributes.skinIndex as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) { reshape(m.name, v.fromBufferAttribute(p, i)); p.setXYZ(i, v.x, v.y, v.z); for (let c = 0; c < 4; c++) j.setComponent(i, c, at.get(m.skeleton.bones[j.getComponent(i, c)].name) ?? 0); }
    // Facets keep one normal per face; recompute them for the new shape before smoothing.
    g.computeVertexNormals(); geos.push(g); if (/hips|spine|chest/i.test(m.name)) body.push(g);
  }
  const all = keep(mergeGeometries(geos)!); soften(all); torso = mergeGeometries(body)!;
  const one = new THREE.SkinnedMesh(all, parts[0].material); one.name = 'chef_body'; one.castShadow = true; one.frustumCulled = false;
  parts[0].parent!.add(one); one.bind(sk, parts[0].bindMatrix);
  parts.forEach((m) => m.removeFromParent());
  cache.clear();
}

// ---------- sculpting helpers ----------
const cache = new Map<string, THREE.BufferGeometry>();
const once = (k: string, f: () => THREE.BufferGeometry) => { let g = cache.get(k); if (!g) { g = keep(f()); cache.set(k, g); } return g; };
const ball = (c: number, r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, d = 12) => paint(new THREE.SphereGeometry(r, d, Math.round(d * 0.75)).scale(sx, sy, sz).translate(x, y, z), c);
// A tube through `pts` whose radius follows `rad`: moustache horns, ribbons, straps.
function horn(pts: number[][], rad: number[], c: number, seg = 14, round = 8, flat = 1) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...(p as [number, number, number])))), g = new THREE.TubeGeometry(curve, seg, 1, round), p = g.attributes.position as THREE.BufferAttribute, q = new THREE.Vector3(), o = new THREE.Vector3();
  for (let i = 0; i <= seg; i++) { const t = i / seg, k = t * (rad.length - 1), a = Math.floor(Math.min(k, rad.length - 1.001)), r = rad[a] + (rad[a + 1] - rad[a]) * (k - a); curve.getPointAt(t, o); for (let j = 0; j <= round; j++) { const n = i * (round + 1) + j; q.fromBufferAttribute(p, n).sub(o); p.setXYZ(n, o.x + q.x * r, o.y + q.y * r, o.z + q.z * r * flat); } }
  g.computeVertexNormals(); return paint(g, c);
}
const SKINC = 0xeab38c, HAIR = 0x2e1c10;
const N = new Noise(505);

// ---------- head (relative to the head bone) ----------
export const FACE = { eyeX: 0.062, eyeY: 0.192, eyeR: 0.05, mouthY: 0.03, mouthW: 0.2, mouthH: 0.125 };
function skull(evil: boolean) {
  const g = new THREE.SphereGeometry(1, 44, 34), p = g.attributes.position as THREE.BufferAttribute, d = new THREE.Vector3(), col = new Float32Array(p.count * 3), base = new THREE.Color(evil ? 0xb59c80 : SKINC), k = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    d.fromBufferAttribute(p, i);
    // Narrow brow, huge square jaw.
    const jaw = ss(-d.y, -0.15, 0.7), sq = 1 / Math.max(0.84, Math.pow(Math.abs(d.x) ** 4 + Math.abs(d.z) ** 4 + 1e-4, 0.25) + 0.12 * (1 - jaw));
    let x = d.x * 0.146 * (1 + jaw * 0.3) * (jaw > 0 ? 1 + (sq - 1) * jaw : 1), y = 0.145 + Math.sign(d.y) * Math.pow(Math.abs(d.y), 0.82) * (d.y > 0 ? 0.165 : 0.18), z = d.z * 0.142 * (1 + jaw * 0.12);
    if (d.z > 0) {
      const ax = Math.abs(x);
      z += 0.02 * bell(y, 0.252, 0.022) * bell(ax, 0.06, 0.055);                                            // brow ridge
      z -= (evil ? 0.03 : 0.018) * bell(ax, FACE.eyeX, 0.036) * bell(y, FACE.eyeY, 0.034);                   // sockets
      z += (evil ? 0.012 : 0.022) * bell(ax, 0.095, 0.036) * bell(y, 0.115, 0.036);                          // cheekbones
      if (evil) z -= 0.016 * bell(ax, 0.115, 0.03) * bell(y, 0.055, 0.035);                                  // hollow cheeks
      z += 0.018 * bell(x, 0, 0.07) * bell(y, -0.012, 0.03) - 0.007 * bell(x, 0, 0.01) * bell(y, -0.008, 0.02);   // chin with a cleft
    }
    p.setXYZ(i, x, y, z);
    // Paint: rosy cheeks, a five-o'clock shadow, dark rings in horror.
    const f = ss(z, 0.02, 0.1), ax = Math.abs(x), stub = ss(0.105 - y, 0, 0.05) * (0.35 + 0.65 * f) * (0.8 + N.fbm(x * 60, y * 60, z * 60, 2) * 0.8), rosy = f * bell(ax, 0.1, 0.035) * bell(y, 0.118, 0.032), ring = f * bell(ax, FACE.eyeX, 0.052) * bell(y, FACE.eyeY - 0.012, 0.045);
    k.copy(base).multiplyScalar(1 + N.fbm(x * 14, y * 14, z * 14, 3) * 0.16);
    k.lerp(new THREE.Color(evil ? 0x7a6a5c : 0x9a7560), Math.min(0.6, stub * (evil ? 0.75 : 0.5)));
    if (evil) k.lerp(new THREE.Color(0x2a1418), ring * 0.8); else k.lerp(new THREE.Color(0xe06a50), rosy * 0.55);
    k.toArray(col, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); return g;
}
export const headGeometry = (evil: boolean) => once(`head${evil}`, () => {
  const s = skull(evil), nose = evil ? 0xb98468 : 0xdc8064, list = [s,
    ball(nose, 0.04, 0, 0.142, 0.168, 1.05, 0.92, 1), ball(nose, 0.022, -0.034, 0.131, 0.152), ball(nose, 0.022, 0.034, 0.131, 0.152), ball(evil ? 0xb59c80 : SKINC, 0.026, 0, 0.185, 0.146, 0.8, 1.9, 0.9)];
  for (const m of [-1, 1]) list.push(ball(evil ? 0xa58a70 : 0xe2a37c, 0.036, m * 0.152, 0.158, -0.012, 0.42, 1.25, 0.95), ball(evil ? 0x8a6a58 : 0xb8745a, 0.02, m * 0.163, 0.156, -0.004, 0.4, 1.2, 0.9), ball(HAIR, 0.03, m * 0.142, 0.2, 0.018, 0.5, 1.7, 1.1));
  // Cropped hair round the back.
  const hair = new THREE.SphereGeometry(0.157, 26, 16, 0, Math.PI, 0.75, 1.15).rotateY(Math.PI).translate(0, 0.165, -0.004); list.push(paint(hair, HAIR));
  return mergeGeometries(list.map((g) => { g.deleteAttribute('uv'); return g; }))!;
});
export const headFront = (x: number, y: number) => { const r = cast(headGeometry(false), new THREE.Vector3(x, y, 0), new THREE.Vector3(0, 0, 1)); return r < 0 ? 0.1 : r; };

export const browGeometry = () => once('brow', () => mergeGeometries([horn([[-0.04, 0.004, 0.006], [-0.018, 0.009, 0.004], [0.012, 0.006, 0], [0.042, -0.01, -0.012]], [0.012, 0.0175, 0.014, 0.004], HAIR), ...[-0.03, -0.008, 0.014].map((x) => ball(HAIR, 0.011, x, 0.013, 0.004, 1.2, 1, 0.9, 8).applyMatrix4(new THREE.Matrix4()))].map((g) => { g.deleteAttribute('uv'); return g; }))!);
export const stacheGeometry = () => once('stache', () => mergeGeometries([horn([[0.002, 0.004, 0.012], [0.04, 0.008, 0.014], [0.085, -0.014, 0], [0.128, 0.0, -0.022], [0.148, 0.04, -0.03]], [0.018, 0.027, 0.021, 0.012, 0.002], HAIR, 22, 10, 0.8), horn([[0.004, -0.004, 0.016], [0.045, -0.012, 0.016], [0.086, -0.026, 0.004]], [0.014, 0.018, 0.003], 0x3d2716, 12, 8, 0.7)].map((g) => { g.deleteAttribute('uv'); return g; }))!);

// ---------- tall pleated toque ----------
export const HAT_Y = 0.262;
export const hatGeometry = (evil: boolean) => once(`hat${evil}`, () => {
  const U = 72, prof: [number, number, number, number][] = [   // height, radius, pleat depth, tint
    [0, 0.153, 0, 0.62], [0.004, 0.16, 0, 0.62], [0.02, 0.161, 0, 0.62], [0.024, 0.157, 0, 1], [0.075, 0.156, 0.02, 1], [0.08, 0.15, 0.08, 0.8], [0.12, 0.158, 0.09, 0.95], [0.18, 0.176, 0.085, 1], [0.235, 0.205, 0.08, 1], [0.272, 0.214, 0.075, 1], [0.305, 0.198, 0.075, 1], [0.325, 0.15, 0.07, 0.95], [0.328, 0.08, 0.05, 0.86], [0.32, 0, 0, 0.8]];
  const pos: number[] = [], col: number[] = [], uv: number[] = [], idx: number[] = [], c = new THREE.Color(), dirt = new THREE.Color(evil ? 0x4a2a1c : 0xb89a78);
  prof.forEach(([y, r, pl, tint], j) => { for (let i = 0; i <= U; i++) {
    const a = (i / U) * Math.PI * 2, w = Math.cos(a * 18), n = N.fbm(Math.cos(a) * 1.4 + 3, y * 9, Math.sin(a) * 1.4, 3), R = r * (1 + pl * w + n * (evil ? 0.34 : 0.14) * ss(y, 0.08, 0.2)), slump = evil ? y * y * 1.35 : y * y * 0.25;
    pos.push(Math.sin(a) * R + slump, y * (evil ? 0.94 : 1) - (evil ? Math.max(0, Math.sin(a)) * y * 0.24 : 0) + n * 0.02 * ss(y, 0.1, 0.25), Math.cos(a) * R - slump * 0.4);
    if (j < 3) c.setHex(evil ? 0x3a2418 : 0x6a4630); else c.setHex(evil ? 0xb0a48e : 0xf6f4ee).multiplyScalar(tint * (0.9 + 0.1 * w * Math.min(1, pl * 12)));
    c.lerp(dirt, THREE.MathUtils.clamp(ss(n + (evil ? 0.12 : 0), 0.12, 0.34) * (evil ? 0.75 : 0.22), 0, 1)); col.push(c.r, c.g, c.b); uv.push(i / U, y);
    if (i < U && j < prof.length - 1) { const k = j * (U + 1) + i, m = k + U + 1; idx.push(k, k + 1, m, m, k + 1, m + 1); }
  } });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
});

// ---------- clothing ----------
// Neckerchief, buttons and apron strap: follow the chest bone.
export const chestGeometry = (evil: boolean) => once(`chest${evil}`, () => {
  const red = evil ? 0x5e1a16 : 0xb8352a, list: THREE.BufferGeometry[] = [], at = (x: number, y: number, o = 0.006) => [x, y, torsoFront(x, y) + o], loop: number[][] = [];
  for (let i = 0; i <= 16; i++) { const a = (i / 16) * Math.PI * 2; loop.push([Math.sin(a) * 0.112, 1.408 - Math.cos(a) * 0.022, Math.cos(a) * 0.1 - 0.012]); }
  list.push(horn(loop, [0.024, 0.026, 0.024], red, 40, 10), ball(red, 0.026, 0, 1.374, 0.1, 1.15, 1, 0.9));
  for (const s of [-1, 1]) list.push(horn([[0, 1.37, 0.108], [s * 0.03, 1.335, torsoFront(s * 0.03, 1.33) + 0.02], [s * 0.05, 1.29, torsoFront(s * 0.05, 1.29) + 0.012]], [0.01, 0.024, 0.016], red, 10, 8, 0.4));
  for (const y of [1.345, 1.295]) for (const s of [-1, 1]) { const [x, yy, z] = at(s * 0.098, y, 0.004); list.push(ball(evil ? 0x4a3b22 : 0xd9a441, 0.0125, x, yy, z, 1, 1, 0.6, 10)); }
  for (const s of [-1, 1]) list.push(horn([[s * 0.098, 1.255, torsoFront(s * 0.098, 1.25) + 0.008], [s * 0.108, 1.33, torsoFront(s * 0.108, 1.33) + 0.008], [s * 0.1, 1.392, 0.05], [s * 0.075, 1.405, -0.04]], [0.011, 0.011, 0.01], evil ? 0x7d6c55 : 0xe4d6ba, 14, 6, 0.45));
  return mergeGeometries(list.map((g) => { g.deleteAttribute('uv'); return g; }))!.translate(-SPINE2.x, -SPINE2.y, -SPINE2.z);
});
// Apron string round the waist with a cheerful bow at the back: follows the hips.
export const waistGeometry = (evil: boolean) => once(`waist${evil}`, () => {
  const c = evil ? 0x7d6c55 : 0xe4d6ba, y = 1.035, ring: number[][] = [], n = 28; for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2, r = torsoRadius(a, y) + 0.007; ring.push([Math.sin(a) * r, y, 0.02 + Math.cos(a) * r]); }
  const z = 0.02 - torsoRadius(Math.PI, y) - 0.02, list = [horn(ring, [0.0135, 0.0135], c, 72, 6, 0.8), ball(c, 0.02, 0, y, z)];
  for (const s of [-1, 1]) list.push(horn([[0, y, z], [s * 0.05, y + 0.045, z - 0.018], [s * 0.095, y + 0.02, z - 0.014], [s * 0.055, y - 0.018, z - 0.006], [0, y, z]], [0.006, 0.016, 0.019, 0.013, 0.006], c, 22, 6, 0.6), horn([[0, y, z], [s * 0.022, y - 0.07, z - 0.012], [s * 0.05, y - 0.16, z - 0.004]], [0.006, 0.014, 0.011], c, 10, 6, 0.35));
  return mergeGeometries(list.map((g) => { g.deleteAttribute('uv'); return g; }))!.translate(-HIPS.x, -HIPS.y, -HIPS.z);
});

// ---------- props and prints ----------
// The horror chef swaps the frying pan for a chipped cleaver. Handle at the origin, blade along +y.
export const cleaverGeometry = () => once('cleaver', () => {
  const s = new THREE.Shape(); s.moveTo(-0.03, 0.24); s.lineTo(0.05, 0.24); s.lineTo(0.13, 0.27); s.lineTo(0.126, 0.36); s.lineTo(0.116, 0.372); s.lineTo(0.13, 0.386); s.lineTo(0.13, 0.55); s.quadraticCurveTo(0.12, 0.6, 0.06, 0.6); s.lineTo(-0.04, 0.585); s.lineTo(-0.03, 0.24);
  const h = new THREE.Path(); h.absarc(-0.002, 0.545, 0.016, 0, Math.PI * 2, true); s.holes.push(h);
  return new THREE.ExtrudeGeometry(s, { depth: 0.006, bevelEnabled: true, bevelSize: 0.005, bevelThickness: 0.004, bevelSegments: 2, curveSegments: 8 }).translate(0, 0, -0.003);
});

const prints = new Map<boolean, THREE.Texture>();
// Linen apron print: stitched hem, a front pocket and the evidence of many past meals.
export function apronTexture(evil: boolean) {
  let t = prints.get(evil); if (t) return t;
  const W = 256, H = 384, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d')!; let seed = evil ? 9 : 4; const R = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; for (let i = 0; i < 5; i++) R();
  c.fillStyle = evil ? '#b5a88e' : '#fffaf0'; c.fillRect(0, 0, W, H);
  const splat = (x: number, y: number, r: number, col: string, a: number) => { c.fillStyle = col; c.globalAlpha = a; c.beginPath(); for (let i = 0; i <= 22; i++) { const g = (i / 22) * 6.283, q = r * (0.72 + R() * 0.5); c.lineTo(x + Math.cos(g) * q, y + Math.sin(g) * q); } c.fill(); for (let i = 0; i < 7; i++) { const g = R() * 6.283, q = r * (1.2 + R() * 1.2); c.beginPath(); c.arc(x + Math.cos(g) * q, y + Math.sin(g) * q, r * (0.06 + R() * 0.14), 0, 7); c.fill(); } c.globalAlpha = 1; };
  if (evil) { for (let i = 0; i < 60; i++) splat(R() * W, R() * H, 8 + R() * 34, '#5a4630', 0.07); for (const [x, y, r] of [[90, 250, 40], [170, 190, 28], [60, 330, 26], [150, 320, 22], [128, 90, 20]]) { splat(x, y, r, '#4a0f0c', 0.72); c.fillStyle = '#4a0f0c'; c.globalAlpha = 0.6; for (let i = 0; i < 4; i++) c.fillRect(x - r * 0.6 + i * r * 0.4, y, 3 + R() * 4, r * (1 + R() * 1.6)); c.globalAlpha = 1; } }
  else { splat(172, 212, 17, '#c8622a', 0.6); splat(78, 318, 13, '#7a8a34', 0.45); splat(100, 96, 9, '#c8622a', 0.45); for (let i = 0; i < 16; i++) splat(R() * W, R() * H, 3 + R() * 9, '#b08a58', 0.2); }
  const line = evil ? '#5e503c' : '#c9b48e'; c.strokeStyle = line; c.lineWidth = 3; c.setLineDash([7, 5]); c.strokeRect(9, 9, W - 18, H - 18); c.strokeRect(78, 214, 100, 62); c.setLineDash([]); c.globalAlpha = 0.55; c.lineWidth = 5; c.strokeRect(73, 209, 110, 72); c.beginPath(); c.moveTo(128, 214); c.lineTo(128, 278); c.stroke();
  t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.userData.keep = true; prints.set(evil, t); return t;
}
