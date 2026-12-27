import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Q } from './QualityManager';
import { G } from './MaterialLibrary';
import { layerIndex } from './ProceduralTextures';
import { FIELD_M, TILE_TOP, groundAmp, sampleGround } from './NoiseDisplacement';
import { MAX_FOG_LIGHTS, type Atmosphere } from './PostProcessing';

// Standing water. One flat sheet per level sits just under the floor surface; the noise that displaces the floor
// decides where the ground dips below it, so puddles form in real hollows. All of it shares one plane and one
// reflection target. The mirrored camera never renders the water itself, so reflections cannot recurse.

export interface Rect { x: number; z: number; w: number; d: number }
export interface Pool { x: number; z: number; r: number }       // a puddle that is always there, whatever the ground noise says
const RIPPLES = 16;
export const WATER_Y = TILE_TOP - 0.036;

const VERT = `
#include <fog_pars_vertex>
attribute float mask; varying float vM; varying vec3 vW; varying vec4 vR; uniform mat4 uMirror;
void main(){ vM = mask; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vR = uMirror * w; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
#include <fog_vertex>
}`;
const FRAG = `
#include <common>
#include <fog_pars_fragment>
varying float vM; varying vec3 vW; varying vec4 vR;
uniform highp sampler2DArray uSurf; uniform sampler2D uGround; uniform float uGroundAmp; uniform float uTime; uniform vec4 uRip[${RIPPLES}];
uniform vec4 uL[${MAX_FOG_LIGHTS}]; uniform vec3 uLC[${MAX_FOG_LIGHTS}]; uniform vec3 uDeep; uniform vec3 uSky; uniform float uFlood;
#ifdef MIRROR
uniform sampler2D uTex;
#endif
void main(){
  vec4 g = texture2D(uGround, vW.xz / ${FIELD_M.toFixed(1)});
  float depth = vW.y - ${TILE_TOP.toFixed(3)} - g.r * uGroundAmp;                       // metres of water over the drawn floor
  float wet = smoothstep(0.5 - uFlood * 0.5, 0.72 - uFlood * 0.4, g.a);
  float a = smoothstep(0.0, 0.014, depth - (1.0 - vM) * 0.05) * wet * vM;
  if (vM > 1.001) { depth = (vM - 1.0) * 0.05; a = smoothstep(0.0, 0.12, vM - 1.0 - (g.a - 0.5) * 0.25); }                                  // designed pool
  if (a < 0.02) discard;
  // Two scrolling normal layers plus expanding rings from footsteps and drips.
  vec2 n = (texture(uSurf, vec3(vW.xz * 0.35 + uTime * vec2(0.012, 0.009), ${layerIndex('water')}.0)).xy + texture(uSurf, vec3(vW.zx * 0.8 - uTime * vec2(0.016, 0.011), ${layerIndex('water')}.0)).xy - 1.0) * 0.16;
  for (int i = 0; i < ${RIPPLES}; i++) {
    float age = uTime - uRip[i].z; if (age < 0.0 || age > 2.2 || uRip[i].w <= 0.0) continue;
    vec2 d = vW.xz - uRip[i].xy; float r = length(d), x = r - age * 1.1;
    n += d / max(r, 0.02) * sin(x * 26.0) * exp(-x * x * 22.0) * uRip[i].w * (1.0 - age / 2.2) * 0.5;
  }
  vec3 N = normalize(vec3(n.x, 1.0, n.y)), V = normalize(cameraPosition - vW);
  float F = 0.1 + 0.9 * pow(1.0 - max(dot(N, V), 0.0), 3.0);
  vec3 refl = uSky;
  #ifdef MIRROR
    vec2 uv = vR.xy / vR.w + n * 0.06; refl += textureLod(uTex, uv, clamp(depth * 10.0, 0.0, 1.0)).rgb;    // blurrier where the film is deep
  #endif
  vec3 c = mix(uDeep * 1.6, uDeep, clamp(depth * 18.0, 0.0, 1.0)) * 0.35, spec = vec3(0.0);
  for (int k = 0; k < ${MAX_FOG_LIGHTS}; k++) {
    vec3 q = uL[k].xyz - vW; float dd = dot(q, q); vec3 Lw = q / sqrt(dd), H = normalize(Lw + V); float at = uL[k].w / (1.0 + dd * 0.35);
    c += uDeep * uLC[k] * at * max(Lw.y, 0.0) * 0.4; spec += uLC[k] * at * pow(max(dot(N, H), 0.0), 260.0) * 26.0;
  }
  c = c + refl * F * 1.5 + spec;
  gl_FragColor = vec4(c, a * clamp(0.3 + F + depth * 7.0, 0.0, 0.92));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export class Water {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private rt: THREE.WebGLRenderTarget | null = null;
  private cam = new THREE.PerspectiveCamera();
  private ripples = Array.from({ length: RIPPLES }, () => new THREE.Vector4(0, 0, -99, 0));
  private next = 0; private frame = 0;
  private frustum = new THREE.Frustum(); private pv = new THREE.Matrix4();
  private boxes: THREE.Box3[];
  private bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

  constructor(rects: Rect[], air: Atmosphere, deep = 0x1a2226, readonly flood = 0, private avoid: { x: number; z: number; r: number }[] = [], private pools: Pool[] = []) {
    const base = mergeGeometries(rects.map((r) => new THREE.PlaneGeometry(r.w, r.d, Math.max(1, Math.round(r.w)), Math.max(1, Math.round(r.d))).rotateX(-Math.PI / 2).translate(r.x, 0, r.z)));
    // Clues, decals and interactive spots stay dry: the mask fades the water out around them.
    const P = base.attributes.position, mask = new Float32Array(P.count);
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), z = P.getZ(i);
      // A border fades out unless another sheet continues on the other side.
      const inside = rects.some((r) => Math.abs(x - r.x) < r.w / 2 - 0.01 && Math.abs(z - r.z) < r.d / 2 - 0.01) || rects.filter((r) => Math.abs(x - r.x) <= r.w / 2 + 0.01 && Math.abs(z - r.z) <= r.d / 2 + 0.01).length > 1;
      mask[i] = inside || flood > 0.5 ? this.dry(x, z) : 0;
    }
    base.setAttribute('mask', new THREE.BufferAttribute(mask, 1));
    const geo = pools.length ? mergeGeometries([base, ...pools.map((p) => {
      const g = new THREE.RingGeometry(0.001, p.r, 24, 4).rotateX(-Math.PI / 2).translate(p.x, TILE_TOP + 0.012 - (Q.p.displace ? WATER_Y : TILE_TOP + 0.006), p.z), q = g.attributes.position, m = new Float32Array(q.count);
      for (let i = 0; i < q.count; i++) m[i] = 1.002 + Math.max(0, 1 - Math.hypot(q.getX(i) - p.x, q.getZ(i) - p.z) / p.r);
      return g.setAttribute('mask', new THREE.BufferAttribute(m, 1));
    })]) : base;
    this.boxes = rects.map((r) => new THREE.Box3(new THREE.Vector3(r.x - r.w / 2, 0, r.z - r.d / 2), new THREE.Vector3(r.x + r.w / 2, 0.05, r.z + r.d / 2)));
    const size = Q.p.reflect;
    if (size) this.rt = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: true, defines: size ? { MIRROR: 1 } : {},
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uSurf: G.uSurf, uGround: G.uGround, uGroundAmp: { value: Q.p.displace ? groundAmp() : 0.085 }, uTime: G.uTime,
        uRip: { value: this.ripples }, uL: { value: air.lights }, uLC: { value: air.lightColors }, uDeep: { value: new THREE.Color(deep) }, uSky: { value: new THREE.Color(0x2a3a58) },
        uTex: { value: this.rt?.texture ?? null }, uMirror: { value: new THREE.Matrix4() }, uFlood: { value: flood },
      },
    });
    // Without displacement the floor is flat, so lift the sheet to lie on it as a thin wet film.
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.y = Q.p.displace ? WATER_Y : TILE_TOP + 0.006;
    if (!Q.p.displace) mat.fragmentShader = FRAG.replace(`vW.y - ${TILE_TOP.toFixed(3)} - g.r * uGroundAmp`, '-g.r * uGroundAmp - 0.04');
    this.mesh.renderOrder = 1; this.mesh.frustumCulled = false;
  }

  private dry(x: number, z: number) { let k = 1; for (const a of this.avoid) k = Math.min(k, THREE.MathUtils.smoothstep(Math.hypot(x - a.x, z - a.z), a.r, a.r + 1)); return k; }

  // Is there water underfoot here? Used for splashes and wet footsteps.
  wetAt(x: number, z: number) {
    if (this.pools.some((p) => Math.hypot(p.x - x, p.z - z) < p.r * 0.8)) return true;
    if (!this.boxes.some((b) => x > b.min.x && x < b.max.x && z > b.min.z && z < b.max.z)) return false;
    if (!Q.p.displace || this.dry(x, z) < 0.5) return false;
    return WATER_Y - TILE_TOP - sampleGround(x, z) > 0.008 && sampleGround(x, z, 3) > 0.6 - this.flood * 0.5;
  }
  ripple(x: number, z: number, strength = 1) { this.ripples[this.next].set(x, z, G.uTime.value, strength); this.next = (this.next + 1) % RIPPLES; }

  // Renders the mirrored view. Skipped when no water is on screen, and throttled by the preset.
  update(r: THREE.WebGLRenderer, scene: THREE.Scene, main: THREE.PerspectiveCamera, hide: THREE.Object3D[]) {
    if (!this.rt || !this.mesh.visible) return;
    main.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.pv.multiplyMatrices(main.projectionMatrix, main.matrixWorldInverse));
    if (!this.boxes.some((b) => this.frustum.intersectsBox(b))) return;
    if (this.frame++ % Math.max(1, Q.p.reflectEvery)) return;
    const y = this.mesh.position.y, c = this.cam, e = main.matrixWorld.elements;
    const pos = new THREE.Vector3().setFromMatrixPosition(main.matrixWorld); if (pos.y < y) return;
    const fwd = new THREE.Vector3(-e[8], -e[9], -e[10]), up = new THREE.Vector3(e[4], e[5], e[6]);
    c.position.set(pos.x, 2 * y - pos.y, pos.z); c.up.set(up.x, -up.y, up.z); c.lookAt(pos.x + fwd.x, 2 * y - pos.y - fwd.y, pos.z + fwd.z);
    c.far = 45; c.near = main.near; c.updateMatrixWorld(); c.projectionMatrix.copy(main.projectionMatrix);
    (this.mesh.material.uniforms.uMirror.value as THREE.Matrix4).copy(this.bias).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    // Oblique near plane (Lengyel): nothing under the water surface leaks into the reflection.
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(y + 0.045)).applyMatrix4(c.matrixWorldInverse), cp = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant), p = c.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(cp.x) + p[8]) / p[0], (Math.sign(cp.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
    cp.multiplyScalar(2 / cp.dot(q)); p[2] = cp.x; p[6] = cp.y; p[10] = cp.z + 1; p[14] = cp.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    const vis = hide.map((o) => o.visible), auto = r.shadowMap.autoUpdate, old = r.getRenderTarget();
    hide.forEach((o) => (o.visible = false)); this.mesh.visible = false; r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.rt); r.clear(); r.render(scene, c); r.setRenderTarget(old);
    r.shadowMap.autoUpdate = auto; this.mesh.visible = true; hide.forEach((o, i) => (o.visible = vis[i]));
  }

  dispose() { this.rt?.dispose(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.removeFromParent(); }
}
