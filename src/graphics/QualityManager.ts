import * as THREE from 'three';

// Four graphics presets, hardware detection, adaptive resolution and the accessibility switches.
// Every graphics system reads its numbers from `Q.p`; nothing here touches gameplay.

export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';
export const LEVELS: QualityLevel[] = ['low', 'medium', 'high', 'ultra'];

export interface Preset {
  pixelRatio: number;      // upper limit; adaptive resolution can go below it
  msaa: number;            // samples on the scene target (0 = none)
  post: boolean;           // EffectComposer pipeline (bloom, AO, fog, grading)
  bloom: number;
  ao: number;              // ambient-occlusion samples per pixel (0 = off)
  fogSteps: number;        // ray-march steps (0 = cheap layered mist planes)
  atmosScale: number;      // resolution of the AO + fog buffer
  dof: boolean;            // depth of field in cinematics
  shadow: number;          // directional shadow-map size (0 = off)
  lights: number;          // point lights kept near the player
  detail: 0 | 1 | 2 | 3;   // surface detail: off, dominant axis, triplanar, triplanar + anti-repetition
  displace: number;        // noise displacement amplitude multiplier
  edge: number;            // longest triangle edge after subdivision, in metres (0 = keep the model mesh)
  reflect: number;         // planar reflection size in pixels (0 = environment-map water)
  reflectEvery: number;    // update the reflection every N frames
  particles: number;       // emission multiplier
  density: number;         // instanced set-dressing multiplier
  cloth: number;           // Verlet constraint iterations (0 = shader cloth only)
  fragments: number;       // active fracture-fragment cap
}

export const PRESETS: Record<QualityLevel, Preset> = {
  low: { pixelRatio: 1, msaa: 0, post: false, bloom: 0, ao: 0, fogSteps: 0, atmosScale: 0.5, dof: false, shadow: 0, lights: 4, detail: 1, displace: 0, edge: 0, reflect: 0, reflectEvery: 0, particles: 0.45, density: 0.35, cloth: 0, fragments: 24 },
  medium: { pixelRatio: 1, msaa: 2, post: true, bloom: 0.4, ao: 0, fogSteps: 8, atmosScale: 0.34, dof: false, shadow: 1024, lights: 5, detail: 2, displace: 0.7, edge: 1.4, reflect: 256, reflectEvery: 3, particles: 0.7, density: 0.65, cloth: 3, fragments: 60 },
  high: { pixelRatio: 1.25, msaa: 4, post: true, bloom: 0.45, ao: 8, fogSteps: 14, atmosScale: 0.5, dof: true, shadow: 2048, lights: 8, detail: 2, displace: 1, edge: 0.8, reflect: 512, reflectEvery: 2, particles: 1, density: 1, cloth: 5, fragments: 120 },
  ultra: { pixelRatio: 2, msaa: 4, post: true, bloom: 0.5, ao: 14, fogSteps: 26, atmosScale: 0.5, dof: true, shadow: 4096, lights: 8, detail: 3, displace: 1.2, edge: 0.5, reflect: 1024, reflectEvery: 1, particles: 1.5, density: 1.5, cloth: 8, fragments: 220 },
};

// Picks a starting preset from what the browser reports about the GPU and the machine.
export function detectLevel(gl: WebGL2RenderingContext | null): QualityLevel {
  if (!gl) return 'low';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
  const mobile = navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900;
  if (/swiftshader|llvmpipe|software|basic render/.test(name)) return 'low';
  if (mobile) return /apple a1[5-9]|apple gpu|adreno.*7\d\d|mali-g7[1-9]/.test(name) ? 'medium' : 'low';
  if (/rtx|radeon rx [67]\d{3}|apple m\d+ (pro|max|ultra)/.test(name)) return 'ultra';
  if (/apple m\d|gtx 1[0-9]{3}|radeon rx|arc/.test(name)) return 'high';
  if (/intel|uhd|iris|vega|mali|adreno|gtx|geforce/.test(name)) return 'medium';
  return (navigator.hardwareConcurrency ?? 4) >= 8 ? 'high' : 'medium';
}

class QualityManager {
  level: QualityLevel = 'high';
  reducedMotion = false;
  reducedFlash = false;
  adaptive = true;
  scale = 1;                              // adaptive resolution factor, 0.55 to 1
  fps = 60;
  frameMs = 16;
  calls = 0; triangles = 0;
  private acc = 0; private n = 0; private hold = 0;
  private listeners: (() => void)[] = [];

  get p(): Preset { return PRESETS[this.level]; }
  get pixelRatio() { return Math.max(0.5, Math.min(window.devicePixelRatio || 1, this.p.pixelRatio) * this.scale); }

  set(level: QualityLevel) {
    if (level === this.level) return;
    this.level = level; this.scale = 1;
    this.listeners.forEach((f) => f());
  }
  onChange(f: () => void) { this.listeners.push(f); }

  // Ignore the next few seconds: a new scene is still uploading textures and meshes.
  settle() { this.acc = this.n = 0; this.hold = 4; }

  // Feeds one displayed frame. Returns true when the render resolution should change.
  sample(dt: number, info: THREE.WebGLInfo): boolean {
    this.acc += dt; this.n++;
    this.calls = info.render.calls; this.triangles = info.render.triangles;
    if (this.acc < 1) return false;
    this.frameMs = (this.acc / this.n) * 1000; this.fps = this.n / this.acc;
    this.acc = 0; this.n = 0;
    if (!this.adaptive || document.hidden) return false;
    this.hold = Math.max(0, this.hold - 1);
    if (this.hold) return false;
    const was = this.scale;
    // Below 48 fps for a second: drop a step. Comfortable again: climb back slowly, so it does not oscillate.
    if (this.fps < 48 && this.scale > 0.55) { this.scale = Math.max(0.55, this.scale - 0.12); this.hold = 2; }
    else if (this.fps > 57 && this.scale < 1) { this.scale = Math.min(1, this.scale + 0.06); this.hold = 6; }
    return was !== this.scale;
  }
}

export const Q = new QualityManager();
