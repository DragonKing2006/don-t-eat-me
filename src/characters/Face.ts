import * as THREE from 'three';
import { damp } from '../utils/tween';

// The face both characters share: glossy eyes drawn by a shader (iris, pupil, veins, highlights), real eyelids that
// blink and carry the mood, brows, and one mouth that morphs between shapes. An expression is a plain table of numbers
// (Shape) and every number is damped, so any face can turn into any other without a cut.

export interface Shape {
  lid: number;        // upper lid: 0 wide open, 1 shut
  low: number;        // lower lid: 0 down, 1 fully raised (a smile pushes it up)
  tilt: number;       // lids and brows: + angry (inner end down), - worried (inner end up)
  uneven: number;     // one eye wider and one brow higher than the other
  pupil: number;      // pupil size
  brow: number;       // brow height
  smile: number;      // corners of the mouth: + up, - down
  open: number;       // how far the mouth is open
  width: number;      // half width of the mouth
  skew: number;       // mouth pushed to one side
  teeth: number;      // 0 none, 1 upper row, 2 both rows clenched
  tongue: number;     // 0 none, 1 inside the mouth, 2 hanging out
  tremble: number;    // shaking lips
  veins: number;      // bloodshot eyes
}
export const REST: Shape = { lid: 0.16, low: 0.06, tilt: 0, uneven: 0, pupil: 1, brow: 0, smile: 0.35, open: 0, width: 0.6, skew: 0, teeth: 0, tongue: 1, tremble: 0, veins: 0 };
const KEYS = Object.keys(REST) as (keyof Shape)[];
export const mixShape = (a: Shape, b: Shape, k: number): Shape => { const o = {} as Shape; for (const q of KEYS) o[q] = a[q] + (b[q] - a[q]) * k; return o; };

// ---------- geometry shared by every face ----------
const keep = <T extends THREE.BufferGeometry>(g: T) => { g.userData.keep = true; return g; };
export const paint = <T extends THREE.BufferGeometry>(g: T, c = 0xffffff) => {
  const n = g.attributes.position.count, a = new Float32Array(n * 3), k = new THREE.Color(c); for (let i = 0; i < n; i++) k.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
};
const ballGeo = keep(new THREE.SphereGeometry(1, 24, 18));
// Half a shell with a thick rounded rim, so an open lid shows an edge instead of a paper-thin cut.
const lidGeo = keep(paint(new THREE.LatheGeometry([...Array.from({ length: 9 }, (_, i) => { const a = (i / 8) * Math.PI / 2; return new THREE.Vector2(Math.sin(a) * 1.09, Math.cos(a) * 1.09); }), new THREE.Vector2(1.11, -0.05), new THREE.Vector2(1.06, -0.1), new THREE.Vector2(0.99, -0.06)].reverse(), 24)));

// ---------- materials ----------
interface EyeLook { iris: number; rim: number; glow?: number; sclera?: number }
function eyeMaterial(o: EyeLook) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.08 });
  const u = { uGaze: { value: new THREE.Vector3(0, 0, 1) }, uPupil: { value: 1 }, uVein: { value: 0 }, uDead: { value: 0 }, uGlow: { value: o.glow ?? 0 },
    uIris: { value: new THREE.Color(o.iris) }, uRim: { value: new THREE.Color(o.rim) }, uWhite: { value: new THREE.Color(o.sclera ?? 0xfffaf0) } };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vE;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvE = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vE; uniform vec3 uGaze, uIris, uRim, uWhite; uniform float uPupil, uVein, uDead, uGlow; vec3 eyeEm;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 e = normalize(vE), q = e - uGaze * dot(e, uGaze); float d = acos(clamp(dot(e, uGaze), -1.0, 1.0)), aa = fwidth(d) + 1e-3, an = atan(q.y, q.x);
  vec3 c = uWhite * mix(vec3(1.0), vec3(0.86, 0.68, 0.66), smoothstep(0.75, 1.5, acos(clamp(e.z, -1.0, 1.0))));
  float v = abs(sin(an * 6.0 + sin(d * 8.0 + an * 2.0) * 1.4)); c = mix(c, vec3(0.7, 0.06, 0.04), uVein * (1.0 - smoothstep(0.03, 0.16, v)) * smoothstep(0.55, 1.15, d));
  const float R = 0.68; float r = d / R, streak = 0.82 + 0.3 * abs(sin(an * 17.0 + sin(an * 5.0) * 2.0));
  vec3 ir = mix(uIris * 1.7, uIris * 0.95, smoothstep(0.35, 0.95, r)) * streak * (1.1 - 0.6 * e.y); ir = mix(ir, uRim, smoothstep(0.78, 1.0, r));
  float on = 1.0 - smoothstep(R - aa, R + aa, d), pu = 0.36 * uPupil; pu = 1.0 - smoothstep(pu - aa, pu + aa, d);
  on *= 1.0 - uDead; pu *= 1.0 - uDead; c = mix(c, ir, on); c = mix(c, vec3(0.012, 0.01, 0.014), pu);
  vec2 x = abs(vec2(e.x + e.y, e.x - e.y)) * 0.7071; float cr = 1.0 - smoothstep(0.07, 0.07 + aa, min(x.x, x.y)); c = mix(c, vec3(0.02), cr * step(max(x.x, x.y), 0.55) * step(0.0, e.z) * uDead);
  float hi = 1.0 - smoothstep(0.2, 0.2 + aa * 1.5, distance(e, normalize(vec3(-0.34, 0.42, 0.84)))); hi += 0.55 * (1.0 - smoothstep(0.09, 0.09 + aa * 1.5, distance(e, normalize(vec3(0.3, -0.3, 0.9)))));
  hi *= 1.0 - uDead; c = mix(c, vec3(1.0), min(hi, 1.0)); eyeEm = vec3(hi * 0.55) + ir * on * (1.0 - pu) * uGlow;
  diffuseColor.rgb = c;
}`).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += eyeEm;');
  };
  m.customProgramCacheKey = () => 'face-eye';
  return { m, u };
}

export interface MouthLook { lip: number; inside: number; sharp?: number }
function mouthMaterial(o: MouthLook, aspect: number) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const u = { uA: { value: new THREE.Vector4() }, uB: { value: new THREE.Vector4() }, uSharp: { value: o.sharp ?? 0 }, uLip: { value: new THREE.Color(o.lip) }, uIn: { value: new THREE.Color(o.inside) }, uAsp: { value: aspect }, uDrop: { value: 1 } };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vM;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvM = uv * 2.0 - 1.0;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec2 vM; uniform vec4 uA, uB; uniform float uSharp, uAsp, uDrop; uniform vec3 uLip, uIn;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float smile = uA.x, open = uA.y, wd = max(uA.z, 0.05), teeth = uB.x, tongue = uB.y;
  vec2 p = vec2(vM.x * uAsp - uA.w, vM.y); float t = p.x / wd, tt = clamp(t, -1.0, 1.0), arc = sqrt(max(0.0, 1.0 - tt * tt)), aa = fwidth(p.y) + 2e-3;
  float cur = smile * (tt * tt - 0.4) + uB.z * 0.06 * sin(tt * 5.0 + uB.w * 38.0) + uA.w * tt * 0.5;
  float roof = cur + open * 0.38 * arc, flo = cur - open * arc * uDrop, line = 0.075 * (1.0 - 0.45 * tt * tt);
  float sd = abs(t) < 1.0 ? max(p.y - roof, flo - p.y) : length(vec2((abs(t) - 1.0) * wd, p.y - cur));
  float al = 1.0 - smoothstep(line - aa, line + aa, sd), in_ = 1.0 - smoothstep(-aa, aa, sd);
  vec3 c = uLip, hole = uIn * mix(0.35, 1.0, clamp((p.y - flo) / max(roof - flo, 1e-3), 0.0, 1.0));
  // Tongue, then teeth over it. Sharp teeth are the same rows cut into triangles.
  float ty = flo + open * 0.34, tg = length(vec2(p.x / (wd * 0.62), (p.y - ty + open * 0.3) / max(open * 0.62, 1e-3)));
  hole = mix(hole, vec3(0.78, 0.2, 0.2) * (0.75 + 0.35 * smoothstep(0.0, 0.05, abs(p.x))), (1.0 - smoothstep(0.92, 1.0, tg)) * step(0.5, tongue));
  float n = uSharp > 0.5 ? 5.0 : 4.0, cell = fract(p.x * n), saw = uSharp > 0.5 ? abs(cell - 0.5) * 2.0 : 0.0, gap = uSharp > 0.5 ? 0.0 : 1.0 - smoothstep(0.03, 0.07, min(cell, 1.0 - cell));
  float len = open * (teeth > 1.0 ? mix(0.42, 0.72, teeth - 1.0) : 0.42) * clamp(teeth, 0.0, 1.0);
  float up = roof - len * (1.0 - 0.75 * saw), dn = flo + max(0.0, teeth - 1.0) * open * 0.7 * (1.0 - 0.75 * (1.0 - saw));
  float tooth = max(smoothstep(up - aa, up + aa, p.y), 1.0 - smoothstep(dn - aa, dn + aa, p.y)) * step(0.01, teeth);
  hole = mix(hole, mix(vec3(1.25, 1.2, 1.08), vec3(0.9, 0.78, 0.45), uSharp) * (1.0 - 0.6 * gap), tooth);
  c = mix(c, hole, in_);
  // Hanging tongue.
  vec2 h = vec2(p.x - wd * 0.12, p.y - flo + 0.1); float l = length(vec2(h.x / 0.2, (h.y + clamp(-h.y, 0.0, 0.2)) / 0.2)), out_ = (1.0 - smoothstep(0.92, 1.0, l)) * clamp(tongue - 1.0, 0.0, 1.0);
  c = mix(c, vec3(0.84, 0.25, 0.25) * (0.7 + 0.4 * smoothstep(0.0, 0.035, abs(h.x))), out_); al = max(al, out_);
  diffuseColor = vec4(c, al); if (al < 0.01) discard;
}`);
  };
  m.customProgramCacheKey = () => 'face-mouth';
  return { m, u };
}

// A curved patch lying `lift` above any surface z = depth(x, y); the mouth is drawn on it.
export function patchGeometry(cx: number, cy: number, w: number, h: number, depth: (x: number, y: number) => number, lift = 0.012) {
  const g = new THREE.PlaneGeometry(w, h, 12, 8), p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i) + cx, y = p.getY(i) + cy; p.setXYZ(i, x, y, depth(x, y) + lift); }
  g.computeVertexNormals(); return g;
}

export interface FaceOpts {
  eye: { x: number; y: number; z: number; r: number; flat: number; tall: number; look: EyeLook };
  lid: THREE.Material; brow: { geo: THREE.BufferGeometry; mat: THREE.Material; y: number; z: number; x: number };
  mouth: THREE.BufferGeometry; mouthAspect: number; mouthLook: MouthLook;
}

export class Face {
  readonly group = new THREE.Group();
  readonly mouth: THREE.Mesh;
  target: Shape = { ...REST };
  readonly now: Shape = { ...REST };
  dead = false;
  rate = 14;                                       // how quickly one expression turns into the next
  private e: ReturnType<typeof eyeMaterial>; private m: ReturnType<typeof mouthMaterial>;
  private balls: THREE.Object3D[] = []; private up: THREE.Mesh[] = []; private lo: THREE.Mesh[] = []; private brows: THREE.Mesh[] = [];
  private blink = 1 + Math.random() * 3; private t = Math.random() * 9; private dart = new THREE.Vector2(); private dartT = 0;

  constructor(private o: FaceOpts) {
    this.e = eyeMaterial(o.eye.look); this.m = mouthMaterial(o.mouthLook, o.mouthAspect);
    for (const s of [-1, 1]) {
      const g = new THREE.Group(); g.position.set(s * o.eye.x, o.eye.y, o.eye.z); g.scale.set(o.eye.r, o.eye.r * o.eye.tall, o.eye.r * o.eye.flat); g.rotation.y = s * 0.12;
      const up = new THREE.Mesh(lidGeo, o.lid), lo = new THREE.Mesh(lidGeo, o.lid); up.rotation.order = lo.rotation.order = 'ZXY';
      g.add(new THREE.Mesh(ballGeo, this.e.m), up, lo); this.group.add(g); this.balls.push(g); this.up.push(up); this.lo.push(lo);
      const b = new THREE.Mesh(o.brow.geo, o.brow.mat); b.position.set(s * o.brow.x, o.brow.y, o.brow.z); b.scale.x = s; this.group.add(b); this.brows.push(b);
    }
    this.mouth = new THREE.Mesh(o.mouth, this.m.m); this.mouth.renderOrder = 1; this.group.add(this.mouth);
  }
  set iris(c: number) { this.e.u.uIris.value.setHex(c); }
  set glow(k: number) { this.e.u.uGlow.value = k; }
  set white(c: number) { this.e.u.uWhite.value.setHex(c); }
  set lip(c: number) { this.m.u.uLip.value.setHex(c); }
  set sharp(k: number) { this.m.u.uSharp.value = k; }
  set drop(k: number) { this.m.u.uDrop.value = k; }

  // gx, gy: where the eyes point (-1..1). talk: extra mouth movement (breathing, panting, laughing).
  update(dt: number, gx: number, gy: number, talk = 0, wild = 0) {
    this.t += dt; const n = this.now, T = this.target;
    for (const k of KEYS) n[k] = damp(n[k], T[k], k === 'open' || k === 'lid' ? this.rate * 1.4 : this.rate, dt);
    // Blink: quick close, slower opening. Wide eyes blink less, tired eyes more.
    this.blink -= dt; if (this.blink < 0) this.blink = 1.6 + Math.random() * 3.2 * (1.3 - Math.min(1, n.lid));
    const bl = this.dead ? 0 : this.blink < 0.16 ? Math.sin(Math.min(1, (0.16 - this.blink) / 0.16) * Math.PI) : 0;
    // Small involuntary eye darts, stronger when frightened.
    if ((this.dartT -= dt) < 0) { this.dartT = 0.25 + Math.random() * (wild ? 0.35 : 1.6); this.dart.set((Math.random() - 0.5) * (0.12 + wild * 0.35), (Math.random() - 0.5) * (0.08 + wild * 0.2)); }
    this.e.u.uGaze.value.set((gx + this.dart.x) * 0.55, (gy + this.dart.y) * 0.45, 1).normalize();
    this.e.u.uPupil.value = Math.max(0.1, n.pupil + Math.sin(this.t * 23) * 0.05 * wild); this.e.u.uVein.value = n.veins; this.e.u.uDead.value = this.dead ? 1 : 0;
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, side = s * n.uneven, shut = Math.min(1, Math.max(bl, n.lid + side * 0.22 - gy * 0.08)), low = Math.min(1, Math.max(bl * 0.7, n.low + side * 0.1));
      this.up[i].rotation.set(-1.25 + shut * 1.52, 0, s * n.tilt * 0.62 * (1 - shut * 0.6));
      this.lo[i].rotation.set(Math.PI + 1.25 - low * 0.98, 0, 0);
      const b = this.brows[i]; b.position.y = this.o.brow.y + (n.brow - side * 0.9) * this.o.eye.r * 0.5 - bl * this.o.eye.r * 0.12; b.rotation.z = s * (n.tilt * 0.62 - n.uneven * 0.25);
      this.balls[i].scale.y = this.o.eye.r * this.o.eye.tall * (1 + Math.max(0, 0.12 - n.lid) * 0.9);
    }
    const open = Math.max(0, n.open * (1 + talk * 0.6) + talk * 0.12 * (n.open > 0.05 ? 1 : 0));
    this.m.u.uA.value.set(n.smile, open, n.width, n.skew); this.m.u.uB.value.set(n.teeth, n.tongue, n.tremble, this.t);
  }
}
