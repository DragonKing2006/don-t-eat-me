import * as THREE from 'three';
import { Q } from './QualityManager';
import { groundTexture, groundAmp, FIELD_M } from './NoiseDisplacement';
import { surfaceArray, layerIndex, type Layer } from './ProceduralTextures';

// One physically based surface shader, patched into MeshStandard/MeshPhysical materials. It adds triplanar normal,
// height, occlusion and roughness detail, wetness, moss and stains, plus the vertex-shader noise displacement.
// The KayKit models share a single palette texture, so the shader picks between two surfaces per pixel:
// `warm` (saturated wood, clay, cloth) and `cold` (grey stone or iron).

// Values every patched material shares. Systems write here once per frame.
export const G = {
  uTime: { value: 0 }, uSurf: { value: null as THREE.Texture | null }, uGround: { value: null as THREE.Texture | null },
  uGroundAmp: { value: 0 }, uWet: { value: 0 }, uMoss: { value: 0 }, uWind: { value: new THREE.Vector3(0.4, 0, 0.2) },
  uDetailK: { value: 1 },
};

// [layer, repeats per metre, normal strength, roughness multiplier, metalness]
type Row = [Layer, number, number, number, number];
const KIND: Record<string, { warm: Row; cold: Row }> = {
  wall: { warm: ['brick', 0.42, 0.75, 1, 0], cold: ['brick', 0.42, 0.75, 1, 0] },
  stone: { warm: ['stone', 0.4, 0.65, 1, 0], cold: ['stone', 0.4, 0.65, 1, 0] },
  sandstone: { warm: ['sand', 0.7, 0.5, 1, 0], cold: ['sand', 0.7, 0.5, 1, 0] },
  wood: { warm: ['wood', 0.8, 0.55, 1, 0], cold: ['metal', 1.1, 0.5, 0.95, 0.72] },
  propMix: { warm: ['wood', 0.8, 0.55, 1, 0], cold: ['stone', 0.7, 0.5, 1, 0] },
  rotten: { warm: ['rotten', 0.8, 0.8, 1, 0], cold: ['rust', 1.2, 0.8, 1, 0.4] },
  metal: { warm: ['rust', 1.3, 0.6, 1, 0.45], cold: ['metal', 1.3, 0.45, 0.8, 0.85] },
  polished: { warm: ['metal', 1.6, 0.22, 0.55, 1], cold: ['metal', 1.6, 0.22, 0.45, 1] },
  gold: { warm: ['metal', 2, 0.2, 0.55, 1], cold: ['metal', 2, 0.2, 0.55, 1] },
  rust: { warm: ['rust', 1, 0.8, 1, 0.35], cold: ['rust', 1, 0.8, 1, 0.55] },
  cloth: { warm: ['weave', 1.6, 0.4, 1, 0], cold: ['weave', 1.6, 0.4, 1, 0] },
  leather: { warm: ['leather', 1.6, 0.5, 1, 0], cold: ['leather', 1.6, 0.5, 1, 0] },
  ceramic: { warm: ['ceramic', 1.4, 0.35, 1, 0], cold: ['ceramic', 1.4, 0.35, 1, 0] },
  potato: { warm: ['potato', 1.1, 0.75, 1, 0], cold: ['potato', 1.1, 0.75, 1, 0] },
  potatoLid: { warm: ['potato', 0.2, 0.4, 1, 0], cold: ['potato', 0.2, 0.4, 1, 0] },     // eyelids are unit spheres scaled down
  moss: { warm: ['moss', 1.5, 0.9, 1, 0], cold: ['moss', 1.5, 0.9, 1, 0] },
  mud: { warm: ['mud', 0.5, 0.7, 1, 0], cold: ['mud', 0.5, 0.7, 1, 0] },
  chef: { warm: ['leather', 6, 0.1, 1, 0], cold: ['weave', 5, 0.22, 1, 0] },
  chefHead: { warm: ['leather', 8, 0.05, 1, 0], cold: ['leather', 8, 0.05, 1, 0] },
  chefLid: { warm: ['sand', 0.2, 0.05, 1, 0], cold: ['sand', 0.2, 0.05, 1, 0] },
  linen: { warm: ['weave', 5, 0.25, 1, 0], cold: ['weave', 5, 0.25, 1, 0] },
};
export type Kind = keyof typeof KIND;
export interface SurfOpts { kind: string; local?: boolean; move?: 'floor' | 'wall' | 'sway' }

// Which surface a model gets, from its file name.
export function kindOf(name: string): SurfOpts {
  if (name.startsWith('floor_wood')) return { kind: 'wood', move: 'floor' };
  if (name.startsWith('floor')) return { kind: 'stone', move: 'floor' };
  if (/^(wall_shelves|wall_gated)/.test(name)) return { kind: 'wall' };
  if (name.startsWith('wall')) return { kind: 'wall', move: 'wall' };
  if (/^(pillar|rubble)/.test(name)) return { kind: 'stone', move: 'wall' };
  if (name.startsWith('banner')) return { kind: 'cloth', move: 'sway' };
  if (/bone|skull|ribcage|shrine|plate|bowl|candle/.test(name)) return { kind: 'ceramic', local: true };
  if (/pot_|pan_|knife|keyring|sword|torch|lantern|coin|chest_gold/.test(name)) return { kind: 'metal', local: true };
  if (/bed/.test(name)) return { kind: 'cloth', local: true };
  if (/bottle|jar/.test(name)) return { kind: 'ceramic', local: true };
  if (/broken/.test(name)) return { kind: 'rotten', local: true };
  return { kind: 'wood', local: true };
}

const VPARS = `
varying vec3 vSP; varying vec3 vSN;
uniform float uTime; uniform sampler2D uGround; uniform float uGroundAmp; uniform vec3 uWind;
vec3 surfToLocal(mat3 m, vec3 d){ return vec3(dot(m[0],d)/dot(m[0],m[0]), dot(m[1],d)/dot(m[1],m[1]), dot(m[2],d)/dot(m[2],m[2])); }
vec3 warp(vec3 p){
  float s = 1.0 / ${FIELD_M.toFixed(1)};
  return vec3(textureLod(uGround, vec2(p.z + p.y * 0.6, p.y * 1.3 + p.x * 0.2) * s, 0.0).r,
              textureLod(uGround, vec2(p.x + 9.0, p.z + p.y * 0.4) * s, 0.0).r * 0.5,
              textureLod(uGround, vec2(p.x + p.y * 0.6 + 17.0, p.y * 1.3 - p.z * 0.2) * s, 0.0).r) + vec3(0.4, 0.2, 0.4); }
`;
// Runs right after <begin_vertex>. Normals are recomputed from the gradient of the same noise.
const VMAIN = (o: SurfOpts) => `
{
  mat4 sm = modelMatrix;
  #ifdef USE_INSTANCING
    sm = modelMatrix * instanceMatrix;
  #endif
  mat3 s3 = mat3(sm);
  vec3 wn = normalize(s3 * (objectNormal / vec3(dot(s3[0],s3[0]), dot(s3[1],s3[1]), dot(s3[2],s3[2]))));
  vec3 wp = (sm * vec4(transformed, 1.0)).xyz;
  vec3 dn = vec3(0.0);
  ${o.move === 'floor' ? `
  vec4 gd = textureLod(uGround, wp.xz / ${FIELD_M.toFixed(1)}, 0.0);
  transformed += surfToLocal(s3, vec3(0.0, gd.r * uGroundAmp, 0.0));
  if (wn.y > 0.5) dn = vec3(gd.g, 0.0, gd.b) * uGroundAmp;` : ''}
  ${o.move === 'wall' ? `
  float wa = uGroundAmp * 1.7;
  vec3 w0 = warp(wp); transformed += surfToLocal(s3, w0 * wa);
  dn = vec3(dot(warp(wp + vec3(0.2,0.0,0.0)) - w0, wn), dot(warp(wp + vec3(0.0,0.2,0.0)) - w0, wn), dot(warp(wp + vec3(0.0,0.0,0.2)) - w0, wn)) * wa * 5.0;` : ''}
  ${o.move === 'sway' ? `
  float hang = clamp(3.6 - position.y, 0.0, 3.0) / 3.0;
  float sw = sin(uTime * 1.7 + wp.x * 0.9 + wp.z * 0.7 + position.y * 1.3) * 0.6 + sin(uTime * 3.1 + wp.x * 2.0 + position.y * 2.6) * 0.25;
  transformed.z += (sw * 0.5 + 0.5) * hang * hang * 0.16 * (0.5 + length(uWind));` : ''}
  #ifndef FLAT_SHADED
    ${o.move === 'floor' || o.move === 'wall' ? 'vNormal = normalize(vNormal - mat3(viewMatrix) * dn);' : ''}
  #endif
  vSP = ${o.local ? 'position' : '(sm * vec4(transformed, 1.0)).xyz'};
  vSN = ${o.local ? 'normal' : 'normalize(wn - dn)'};
}
`;

const FPARS = (d: number) => `
varying vec3 vSP; varying vec3 vSN;
uniform highp sampler2DArray uSurf; uniform vec4 uKW; uniform vec4 uKC; uniform vec2 uKM;
uniform float uWet; uniform float uMoss; uniform float uDetailK; uniform sampler2D uGround;
vec3 sfDelta; float sfRough; float sfH; float sfK; float sfWet; float sfMoss;
vec4 sfTri(vec4 k, vec3 p, vec3 n, out vec3 g){
  vec3 w = pow(abs(n), vec3(5.0)); w /= (w.x + w.y + w.z + 1e-4); vec3 q = p * k.y;
  ${d === 1 ? `
  float mx = max(w.x, max(w.y, w.z)); vec2 uv = mx == w.y ? q.xz : (mx == w.x ? q.zy : q.xy);
  vec4 t = texture(uSurf, vec3(uv, k.x)); vec2 b = t.xy * 2.0 - 1.0;
  g = mx == w.y ? vec3(b.x, 0.0, b.y) : (mx == w.x ? vec3(0.0, b.y, b.x) : vec3(b, 0.0));
  return t;` : `
  // Most faces point along one axis, so planes that barely count are skipped (explicit gradients keep mip levels right).
  vec3 dx = dFdx(q), dy = dFdy(q); vec4 x = vec4(0.5), y = x, z = x; w = max(w - 0.03, 0.0); w /= w.x + w.y + w.z;
  ${d === 3 ? `vec3 q2 = q.yzx * 0.37 + 0.31, dx2 = dx.yzx * 0.37, dy2 = dy.yzx * 0.37;   // a second, larger and rotated read hides the repetition` : ''}
  if (w.x > 0.0) { x = textureGrad(uSurf, vec3(q.zy, k.x), dx.zy, dy.zy); ${d === 3 ? 'x = mix(x, textureGrad(uSurf, vec3(q2.xy, k.x), dx2.xy, dy2.xy), 0.35);' : ''} }
  if (w.y > 0.0) { y = textureGrad(uSurf, vec3(q.xz, k.x), dx.xz, dy.xz); ${d === 3 ? 'y = mix(y, textureGrad(uSurf, vec3(q2.zy, k.x), dx2.zy, dy2.zy), 0.35);' : ''} }
  if (w.z > 0.0) { z = textureGrad(uSurf, vec3(q.xy, k.x), dx.xy, dy.xy); ${d === 3 ? 'z = mix(z, textureGrad(uSurf, vec3(q2.xz, k.x), dx2.xz, dy2.xz), 0.35);' : ''} }
  vec2 a = x.xy * 2.0 - 1.0, b = y.xy * 2.0 - 1.0, c = z.xy * 2.0 - 1.0;
  g = vec3(0.0, a.y, a.x) * w.x + vec3(b.x, 0.0, b.y) * w.y + vec3(c, 0.0) * w.z;
  return x * w.x + y * w.y + z * w.z;`}
}
`;
const FCOLOR = (o: SurfOpts) => `
{
  vec3 a = diffuseColor.rgb; float mx = max(a.r, max(a.g, a.b));
  sfK = smoothstep(0.42, 0.6, (a.r - a.b) / max(mx, 0.02));
  vec4 k = sfK > 0.5 ? uKW : uKC; vec3 n = normalize(vSN); vec3 gg;
  vec4 t = sfTri(k, vSP, n, gg);
  sfDelta = gg * k.z * uDetailK; sfH = t.b; sfRough = t.a * k.w;
  float cavity = mix(1.0, smoothstep(0.05, 0.62, t.b), 0.55 * uDetailK);
  sfWet = 0.0; sfMoss = 0.0;
  ${o.local ? '' : `
  vec4 big = texture(uGround, vSP.xz / 32.0 + vSP.y * 0.043);
  a *= 0.86 + big.a * 0.3;                                             // large slow tone changes
  sfWet = uWet * smoothstep(0.45, 0.75, big.a) * (1.0 - 0.55 * t.b);
  float low = 1.0 - smoothstep(0.0, 1.1, vSP.y);
  float up = clamp(n.y, 0.0, 1.0);
  sfMoss = uMoss * smoothstep(0.55, 0.8, big.a + (1.0 - t.b) * 0.3 + low * 0.12) * (up * 0.5 + low * 0.6) * (1.0 - sfK);
  a = mix(a, vec3(0.055, 0.1, 0.03) * (0.6 + t.b), sfMoss * 0.85);
  if (up < 0.4) { float drip = texture(uGround, vec2((vSP.x + vSP.z) * 0.23, vSP.y * 0.012)).a; a *= 1.0 - 0.3 * uMoss * smoothstep(0.55, 0.75, drip) * smoothstep(0.2, 2.2, vSP.y); }
  a *= mix(1.0, 0.8, low * (1.0 - up));                                // grime where wall meets floor`}
  a *= cavity * mix(1.0, 0.55, sfWet);
  diffuseColor.rgb = a;
}
`;
const FROUGH = `
roughnessFactor = clamp(mix(roughnessFactor * (0.55 + sfRough * 0.55), 0.12, sfWet * 0.85), 0.05, 1.0);
metalnessFactor = max(metalnessFactor * 0.5, mix(uKM.y, uKM.x, step(0.5, sfK))) * (1.0 - sfMoss);
`;
const FNORMAL = (o: SurfOpts) => `
normal = normalize(normal + ${o.local ? 'normalMatrix' : 'mat3(viewMatrix)'} * (sfDelta * (1.0 - sfWet * 0.7)));
`;

let ready = false;
function ensure() {
  if (ready) return; ready = true;
  G.uSurf.value = surfaceArray(Q.level === 'low' ? 128 : 256);
  G.uGround.value = groundTexture();
}
export const syncGlobals = () => { G.uGroundAmp.value = groundAmp(); };

// Adds the surface shader to a material. Safe to call again after cloning (options live in userData.surf).
export function surface<T extends THREE.Material>(m: T, o: SurfOpts): T {
  ensure(); syncGlobals();
  const k = KIND[o.kind] ?? KIND.stone, row = (r: Row) => new THREE.Vector4(layerIndex(r[0]), r[1], r[2], r[3]);
  const own = { uKW: { value: row(k.warm) }, uKC: { value: row(k.cold) }, uKM: { value: new THREE.Vector2(k.warm[4], k.cold[4]) } };
  m.userData.surf = o;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, own, G);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VPARS}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${VMAIN(o)}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${o.local ? 'uniform mat3 normalMatrix;' : ''}\n${FPARS(Q.p.detail)}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FCOLOR(o)}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${FROUGH}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FNORMAL(o)}`);
  };
  m.customProgramCacheKey = () => `surf:${o.local ? 'l' : 'w'}:${o.move ?? ''}:${Q.p.detail}`;
  m.needsUpdate = true;
  return m;
}

// Material.clone() drops shader patches; this keeps them.
export function cloneMat<T extends THREE.Material>(m: T): T {
  const c = m.clone() as T;
  c.userData.keep = false;
  if (m.userData.surf) surface(c, m.userData.surf as SurfOpts);
  return c;
}

const shared = new Map<string, THREE.Material>();
// Shared per-kind copy of a model material (all KayKit pieces of one kind end up on one material).
export function modelMaterial(base: THREE.Material, name: string): THREE.Material {
  const o = kindOf(name), key = `${base.uuid}|${o.kind}|${o.local ?? false}|${o.move ?? ''}`;
  let m = shared.get(key);
  if (!m) { m = surface(base.clone(), o); m.userData.keep = true; if (o.move === 'sway') m.side = THREE.DoubleSide; shared.set(key, m); }
  return m;
}

// ---------- named library ----------
const DEF: Record<string, [string, THREE.MeshPhysicalMaterialParameters, boolean?]> = {
  wetStone: ['stone', { color: 0x5b5a66, roughness: 0.35 }], drySandstone: ['sandstone', { color: 0xb89a72, roughness: 1 }],
  crackedBrick: ['wall', { color: 0x6d6472, roughness: 0.95 }], rustyIron: ['rust', { color: 0x7a4a30, roughness: 0.9 }],
  polishedMetal: ['polished', { color: 0xc9ced6, roughness: 0.35 }], knifeSteel: ['polished', { color: 0xe4e9f0, roughness: 0.22 }, true],
  goldKey: ['gold', { color: 0xe8b04a, roughness: 0.4 }, true], ancientChain: ['metal', { color: 0x4d4d58, roughness: 0.75 }, true],
  woodenDoor: ['wood', { color: 0x5a3a22, roughness: 0.9 }], rottenWood: ['rotten', { color: 0x4a3626, roughness: 1 }],
  fabric: ['cloth', { color: 0xe9dcc2, roughness: 1, side: THREE.DoubleSide, sheen: 0.4, sheenRoughness: 0.8, sheenColor: 0xfff2dc }, true],
  leather: ['leather', { color: 0x4a2e1a, roughness: 0.75 }, true], ceramic: ['ceramic', { color: 0xe8e2d0, roughness: 0.4, clearcoat: 0.5, clearcoatRoughness: 0.25 }, true],
  terracotta: ['ceramic', { color: 0x9a5030, roughness: 1.6 }, true], moss: ['moss', { color: 0x3f5a26, roughness: 1 }], mud: ['mud', { color: 0x3a2a1c, roughness: 0.8 }],
  bone: ['ceramic', { color: 0xd8cbb0, roughness: 1.4 }, true], rock: ['stone', { color: 0x5a5766, roughness: 1 }], rockInside: ['sandstone', { color: 0x8a8494, roughness: 1 }],
  woodInside: ['wood', { color: 0xb07a48, roughness: 1 }, true],
};
export type MatName = keyof typeof DEF;
export function pbr(name: string): THREE.Material {
  const key = `lib|${name}`; let m = shared.get(key);
  if (!m) {
    const [kind, par, local] = DEF[name] ?? DEF.rock;
    // Clearcoat and sheen need MeshPhysical; everything else stays on the cheaper standard model.
    const phys = Q.p.detail >= 2 && ('clearcoat' in par || 'sheen' in par);
    const { clearcoat, clearcoatRoughness, sheen, sheenRoughness, sheenColor, ...std } = par;
    m = surface(phys ? new THREE.MeshPhysicalMaterial(par) : new THREE.MeshStandardMaterial(std), { kind, local });
    m.userData.keep = true; shared.set(key, m);
  }
  return m;
}

// Recompile shared materials after a preset change.
export function refreshMaterials() { syncGlobals(); shared.forEach((m) => { m.needsUpdate = true; }); }

// ---------- image-based lighting ----------
let env: THREE.Texture | null = null;
// A small procedural dungeon hall (torches, a cold window, warm floor bounce) convolved with PMREMGenerator.
export function environment(r: THREE.WebGLRenderer): THREE.Texture {
  if (env) return env;
  const s = new THREE.Scene(), g = new THREE.PMREMGenerator(r);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(20, 8, 20), new THREE.MeshBasicMaterial({ color: 0x17151c, side: THREE.BackSide }));
  const lit = (c: number, i: number, x: number, y: number, z: number, w: number, h: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.3), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i) })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
  s.add(wall);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; lit(0xff9a4c, 14, Math.cos(a) * 9, 1.4, Math.sin(a) * 9, 0.9, 1.3); }
  lit(0x8fb0ff, 3, 0, 3.9, 0, 3.5, 3.5); lit(0x4a3020, 0.7, 0, -3.9, 0, 18, 18);
  env = g.fromScene(s, 0.04, 0.1, 50).texture; env.userData.keep = true;
  s.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
  g.dispose();
  return env;
}
