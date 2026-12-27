import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Q } from './QualityManager';
import { fogVolume } from './ProceduralTextures';

// The composer chain: scene (MSAA + depth) → half-resolution ambient occlusion and ray-marched fog →
// composite (upsampling, depth of field, grading, vignette, grain) → HDR bloom → ACES output.

export const MAX_FOG_LIGHTS = 6;
export const MAX_FOG_BLOBS = 4;

// What a scene wants its air and lens to look like. SceneFX owns one and animates it.
export class Atmosphere {
  fogColor = new THREE.Color(0x8a90b0);
  density = 0.05;            // ground-mist density at y = 0
  falloff = 1.1;             // how fast it thins with height
  haze = 0.004;              // constant density everywhere in the slab
  top = 3.2;                 // the fog slab ends here
  wind = new THREE.Vector3(0.25, 0.02, 0.12);
  scatter = 1;               // strength of torch light in the fog
  shaft = 0.6;               // strength of key-light shafts
  lights = Array.from({ length: MAX_FOG_LIGHTS }, () => new THREE.Vector4());
  lightColors = Array.from({ length: MAX_FOG_LIGHTS }, () => new THREE.Vector3());
  blobs = Array.from({ length: MAX_FOG_BLOBS }, () => new THREE.Vector4());   // x, y, z, radius: steam, doorways, the chef
  blobGain = new Float32Array(MAX_FOG_BLOBS);
  sun: THREE.DirectionalLight | null = null;
  lift = new THREE.Color(0, 0, 0);
  gain = new THREE.Color(1, 1, 1);
  saturation = 1.06;
  vignette = 0.28;
  grain = 0;
  ao = 1;
  dof = 0;                   // blur strength; 0 = off
  focus = 10;                // focus distance in metres
}

const VS = `out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const ATMOS = `
precision highp float; precision highp sampler3D; precision highp sampler2DShadow;
in vec2 vUv; layout(location = 0) out vec4 oFog; layout(location = 1) out vec4 oAO;
uniform sampler2D tDepth; uniform sampler3D tVol; uniform mat4 uInvP; uniform mat4 uCam; uniform vec3 uCamPos; uniform vec2 uRes; uniform float uProj;
uniform float uTime; uniform float uAO; uniform vec3 uFogColor; uniform vec4 uFog; uniform vec3 uWind; uniform float uTop;
uniform vec4 uL[${MAX_FOG_LIGHTS}]; uniform vec3 uLC[${MAX_FOG_LIGHTS}]; uniform vec4 uB[${MAX_FOG_BLOBS}]; uniform float uBG[${MAX_FOG_BLOBS}];
#ifdef SHAFTS
uniform sampler2DShadow tSun; uniform mat4 uSunM; uniform vec3 uSunC;
#endif
vec3 vpos(vec2 uv){ vec4 p = uInvP * vec4(vec3(uv, texture(tDepth, uv).r) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main(){
  vec3 P = vpos(vUv); float j = ign(gl_FragCoord.xy);
  float ao = 1.0;
  #if AO_N > 0
  {
    vec2 px = 1.0 / uRes;
    vec3 r = vpos(vUv + vec2(px.x, 0.0)) - P, l = P - vpos(vUv - vec2(px.x, 0.0)), u = vpos(vUv + vec2(0.0, px.y)) - P, d = P - vpos(vUv - vec2(0.0, px.y));
    vec3 N = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
    const float R = 0.55; float rad = min(R * uProj / -P.z, 0.12), sum = 0.0, ang = j * 6.2831853;
    for (int i = 0; i < AO_N; i++) {
      float k = (float(i) + 0.5) / float(AO_N), a = ang + float(i) * 2.3999632;
      vec3 v = vpos(vUv + vec2(cos(a) * uRes.y / uRes.x, sin(a)) * rad * sqrt(k)) - P;
      float vv = dot(v, v), f = max(R * R - vv, 0.0);
      sum += f * f * f * max((dot(v, N) - 0.02 + P.z * 0.0012) / (vv + 0.01), 0.0);
    }
    ao = pow(clamp(1.0 - sum * 5.0 / (pow(R, 6.0) * float(AO_N)) * 0.55, 0.0, 1.0), 1.25);
  }
  #endif
  oAO = vec4(ao, -P.z, 0.0, 1.0);
  oFog = vec4(0.0, 0.0, 0.0, 1.0);
  #if STEPS > 0
  vec3 W = (uCam * vec4(P, 1.0)).xyz, D = W - uCamPos; float len = min(length(D), 60.0); D = normalize(D);
  // Only march the part of the ray inside the fog slab, so every step counts.
  float dy = abs(D.y) < 1e-4 ? 1e-4 : D.y, ta = (uTop - uCamPos.y) / dy, tb = (-0.15 - uCamPos.y) / dy;
  float t0 = max(min(ta, tb), 0.0), t1 = min(max(ta, tb), len);
  if (t1 > t0) {
    float st = min((t1 - t0) / float(STEPS), 1.6), T = 1.0, t = t0 + st * fract(j + uTime * 7.31); vec3 S = vec3(0.0);
    for (int i = 0; i < STEPS; i++) {
      vec3 p = uCamPos + D * t;
      float n = texture(tVol, p * vec3(0.085, 0.14, 0.085) - uWind * uTime * 0.12).r * 0.65 + texture(tVol, p * 0.27 + uWind * uTime * 0.2).r * 0.35;
      float dens = uFog.x * exp(-max(p.y, 0.0) * uFog.y) * smoothstep(0.36, 0.72, n) * 2.0 + uFog.z;
      for (int b = 0; b < ${MAX_FOG_BLOBS}; b++) if (uB[b].w > 0.0) dens += uBG[b] * smoothstep(1.0, 0.0, length((p - uB[b].xyz) / vec3(uB[b].w, uB[b].w * 0.8, uB[b].w))) * n * n * 2.4;
      vec3 L = uFogColor * 0.16;
      for (int k = 0; k < ${MAX_FOG_LIGHTS}; k++) { vec3 q = uL[k].xyz - p; float dd = dot(q, q); L += uLC[k] * uL[k].w / (1.0 + dd * 1.4) * smoothstep(90.0, 0.0, dd); }
      #ifdef SHAFTS
      vec4 sc = uSunM * vec4(p, 1.0); vec3 s = sc.xyz / sc.w;
      if (all(greaterThan(s, vec3(0.0))) && all(lessThan(s, vec3(1.0)))) L += uSunC * texture(tSun, vec3(s.xy, s.z - 0.002));
      #endif
      float a = 1.0 - exp(-dens * st);
      S += L * a * T; T *= 1.0 - a; t += st;
      if (T < 0.02) break;
    }
    oFog = vec4(S, T);
  }
  #endif
}`;
const COMP = `
in vec2 vUv; out vec4 oC;
uniform sampler2D tScene; uniform sampler2D tDepth; uniform sampler2D tFog; uniform sampler2D tAO; uniform vec2 uHalf; uniform vec2 uRes; uniform vec2 uNF;
uniform vec3 uLift; uniform vec3 uGain; uniform vec4 uLook; uniform vec2 uDof; uniform float uTime; uniform float uAOK;
float lin(float d){ return uNF.x * uNF.y / (uNF.y - d * (uNF.y - uNF.x)); }
float h1(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  float z = lin(texture(tDepth, vUv).r); vec3 c = texture(tScene, vUv).rgb;
  #ifdef DOF
  if (uDof.x > 0.0) {
    float coc = clamp(abs(z - uDof.y) / uDof.y - 0.16, 0.0, 1.0) * uDof.x; float w = 1.0;
    if (coc > 0.05) for (int i = 0; i < 16; i++) {
      float a = float(i) * 2.3999632, r = sqrt((float(i) + 0.5) / 16.0) * coc * 9.0; vec2 q = vUv + vec2(cos(a), sin(a)) * r / uRes;
      float sz = lin(texture(tDepth, q).r), k = sz < z - 0.6 && abs(sz - uDof.y) / uDof.y < 0.16 ? 0.0 : 1.0;   // sharp foreground must not bleed out
      c += min(texture(tScene, q).rgb, vec3(6.0)) * k; w += k;
    }
    c /= w;
  }
  #endif
  // Depth-aware upsampling of the half-resolution buffer: edges stay sharp, noise averages out.
  vec4 fog = vec4(0.0); float ao = 0.0, ws = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 q = vUv + vec2(x, y) / uHalf; vec4 a = texture(tAO, q); float w = (x == 0 && y == 0 ? 1.0 : 0.7) / (0.02 + abs(a.g - z) / max(z, 1.0) * 8.0);
    fog += texture(tFog, q) * w; ao += a.r * w; ws += w;
  }
  fog /= ws; ao /= ws;
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c *= mix(1.0, ao, uAOK * (1.0 - smoothstep(0.8, 2.5, lum)));
  c = c * fog.a + fog.rgb;
  lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(mix(vec3(lum), c, uLook.x) * uGain + uLift * (1.0 - smoothstep(0.0, 0.5, lum)), 0.0);
  vec2 v = (vUv - 0.5) * vec2(1.0, 0.86); c *= 1.0 - uLook.y * smoothstep(0.08, 0.5, dot(v, v) * 1.7);
  c += (h1(vUv * uRes + fract(uTime) * 91.7) - 0.5) * uLook.z * (0.02 + sqrt(max(lum, 0.0)) * 0.12);
  oC = vec4(max(c, 0.0), 1.0);
}`;

// Renders the game scene into a multisampled HDR target with a readable depth buffer, then composites the atmosphere.
class CinematicPass extends Pass {
  scene: THREE.Scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(); look = new Atmosphere(); time = 0;
  private sceneRT: THREE.WebGLRenderTarget; private half: THREE.WebGLRenderTarget;
  private atmos: THREE.ShaderMaterial; private comp: THREE.ShaderMaterial; private quad = new FullScreenQuad(); private size = new THREE.Vector2(1, 1);

  constructor() {
    super();
    this.sceneRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: Q.p.msaa, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
    this.half = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, count: 2, depthBuffer: false });
    const u = (v: unknown) => ({ value: v });
    this.atmos = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: ATMOS, depthTest: false, depthWrite: false, defines: { AO_N: Q.p.ao, STEPS: Q.p.fogSteps },
      uniforms: { tDepth: u(this.sceneRT.depthTexture), tVol: u(fogVolume()), uInvP: u(new THREE.Matrix4()), uCam: u(new THREE.Matrix4()), uCamPos: u(new THREE.Vector3()), uRes: u(new THREE.Vector2()), uProj: u(1), uTime: u(0), uAO: u(1), uFogColor: u(null), uFog: u(new THREE.Vector4()), uWind: u(null), uTop: u(3), uL: u([]), uLC: u([]), uB: u([]), uBG: u([]), tSun: u(null), uSunM: u(new THREE.Matrix4()), uSunC: u(new THREE.Vector3()) },
    });
    this.comp = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: COMP, depthTest: false, depthWrite: false, defines: Q.p.dof ? { DOF: 1 } : {},
      uniforms: { tScene: u(this.sceneRT.texture), tDepth: u(this.sceneRT.depthTexture), tFog: u(this.half.textures[0]), tAO: u(this.half.textures[1]), uHalf: u(new THREE.Vector2()), uRes: u(this.size), uNF: u(new THREE.Vector2()), uLift: u(null), uGain: u(null), uLook: u(new THREE.Vector4()), uDof: u(new THREE.Vector2()), uTime: u(0), uAOK: u(1) },
    });
  }

  get target() { return this.sceneRT; }
  override setSize(w: number, h: number) {
    this.size.set(w, h); this.sceneRT.setSize(w, h);
    this.half.setSize(Math.max(1, Math.round(w * Q.p.atmosScale)), Math.max(1, Math.round(h * Q.p.atmosScale)));
  }

  override render(r: THREE.WebGLRenderer, write: THREE.WebGLRenderTarget) {
    const c = this.camera, L = this.look, a = this.atmos.uniforms, m = this.comp.uniforms;
    r.setRenderTarget(this.sceneRT); r.clear(); r.render(this.scene, c);
    // The shadow map exists only after the first shadowed render; switch the light shafts on once it does.
    const map = L.sun?.castShadow && L.shaft > 0 ? L.sun.shadow.map?.depthTexture ?? null : null;
    const on = 'SHAFTS' in this.atmos.defines!;
    if (!!map !== on) { if (map) this.atmos.defines!.SHAFTS = 1; else delete this.atmos.defines!.SHAFTS; this.atmos.needsUpdate = true; }
    a.tSun.value = map;
    if (map && L.sun) { a.uSunM.value = L.sun.shadow.matrix; const k = L.sun.intensity * L.shaft; a.uSunC.value.set(L.sun.color.r * k, L.sun.color.g * k, L.sun.color.b * k); }
    a.uInvP.value = c.projectionMatrixInverse; a.uCam.value = c.matrixWorld; a.uCamPos.value.setFromMatrixPosition(c.matrixWorld);
    a.uRes.value.set(this.half.width, this.half.height); a.uProj.value = c.projectionMatrix.elements[5] * 0.5; a.uTime.value = this.time % 1000;
    a.uFogColor.value = L.fogColor; a.uFog.value.set(L.density, L.falloff, L.haze, 0); a.uWind.value = L.wind; a.uTop.value = L.top;
    a.uL.value = L.lights; a.uLC.value = L.lightColors; a.uB.value = L.blobs; a.uBG.value = L.blobGain;
    r.setRenderTarget(this.half); this.quad.material = this.atmos; this.quad.render(r);
    m.uHalf.value.set(this.half.width, this.half.height); m.uNF.value.set(c.near, c.far); m.uLift.value = L.lift; m.uGain.value = L.gain;
    m.uLook.value.set(L.saturation, L.vignette, L.grain, 0); m.uDof.value.set(L.dof, L.focus); m.uTime.value = this.time; m.uAOK.value = Q.p.ao ? L.ao : 0;
    r.setRenderTarget(this.renderToScreen ? null : write); this.quad.material = this.comp; this.quad.render(r);
  }

  override dispose() { this.sceneRT.depthTexture?.dispose(); this.sceneRT.dispose(); this.half.dispose(); this.atmos.dispose(); this.comp.dispose(); this.quad.dispose(); }
}

export class PostProcessing {
  readonly composer: EffectComposer;
  readonly cine = new CinematicPass();
  readonly bloom: UnrealBloomPass;
  private out = new OutputPass();

  constructor(r: THREE.WebGLRenderer) {
    this.composer = new EffectComposer(r);
    // Bloom is selective by brightness: the threshold sits above lit surfaces, so only HDR emitters (flames, runes, arcs) glow.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), Q.p.bloom, 0.55, 1.0);
    for (const p of [this.cine, this.bloom, this.out]) this.composer.addPass(p);
  }
  get target() { return this.cine.target; }
  setSize(w: number, h: number, ratio: number) { this.composer.setPixelRatio(ratio); this.composer.setSize(w, h); }
  render(scene: THREE.Scene, cam: THREE.PerspectiveCamera, look: Atmosphere, dt: number) {
    this.cine.scene = scene; this.cine.camera = cam; this.cine.look = look; this.cine.time += dt;
    this.composer.render(dt);
  }
  dispose() { this.cine.dispose(); this.bloom.dispose(); this.out.dispose(); this.composer.dispose(); }
}
