import * as THREE from 'three';
import { Q, detectLevel, type QualityLevel } from './QualityManager';
import { PostProcessing, Atmosphere } from './PostProcessing';
import { refreshMaterials, environment, G } from './MaterialLibrary';
import type { SettingsManager } from '../core/Settings';
import type { SceneFX } from './SceneFX';

// Owns the renderer configuration and the one composer. The game loop in Game.ts calls render() once per frame.
export class GraphicsManager {
  readonly renderer: THREE.WebGLRenderer;
  private post: PostProcessing | null = null;
  private stats: HTMLDivElement | null = null;
  private plain = new Atmosphere();
  readonly detected: QualityLevel;

  constructor(host: HTMLElement, private settings: SettingsManager) {
    // MSAA lives on the composer's scene target, so the default framebuffer does not pay for it a second time.
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.detected = detectLevel(r.getContext() as WebGL2RenderingContext);
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.localClippingEnabled = true;        // the One Slice halves use clipping planes
    host.appendChild(r.domElement);
    this.apply(true);
    settings.onChange(() => this.apply());
  }

  get composer() { return this.post?.composer ?? null; }

  private apply(first = false) {
    const s = this.settings.data, was = Q.level;
    Q.adaptive = s.adaptive; Q.reducedMotion = s.reducedMotion; Q.reducedFlash = s.reducedFlash;
    if (!s.adaptive) Q.scale = 1;
    Q.set(s.quality === 'auto' ? this.detected : s.quality);
    if (first || Q.level !== was) {
      this.post?.dispose();
      this.renderer.shadowMap.enabled = Q.p.shadow > 0;
      this.post = Q.p.post ? new PostProcessing(this.renderer) : null;
      if (!first) refreshMaterials();
    }
    if (s.stats && !this.stats) { this.stats = document.createElement('div'); this.stats.id = 'gfx-stats'; document.body.appendChild(this.stats); }
    if (!s.stats && this.stats) { this.stats.remove(); this.stats = null; }
    this.resize();
  }

  resize() {
    const w = innerWidth, h = Math.max(1, innerHeight), pr = Q.pixelRatio;
    this.renderer.setPixelRatio(pr); this.renderer.setSize(w, h);
    this.post?.setSize(w, h, pr);
  }

  // Call once per scene: image-based lighting from the shared procedural environment.
  light(scene: THREE.Scene) { if (!scene.environment) scene.environment = environment(this.renderer); }

  // Compiles a new scene's shaders in the background (parallel compile where the browser has it), so entering a mode
  // does not freeze the page. Runs behind the loading bar or the black fade; gives up waiting after 12 s.
  async warm(scene: THREE.Scene, cam: THREE.Camera) {
    this.light(scene);
    const r = this.renderer;
    r.setRenderTarget(this.post?.target ?? null);          // programs depend on the target they draw into
    const ready = r.compileAsync(scene, cam);
    r.setRenderTarget(null);
    await Promise.race([ready, new Promise((f) => setTimeout(f, 12000))]);
    Q.settle();
  }

  render(scene: THREE.Scene, cam: THREE.PerspectiveCamera, fx: SceneFX | undefined, dt: number) {
    this.light(scene);
    G.uTime.value += dt;
    this.renderer.info.autoReset = false; this.renderer.info.reset();
    fx?.prepare(this.renderer, cam);
    if (this.post) this.post.render(scene, cam, fx?.air ?? this.plain, dt);
    else this.renderer.render(scene, cam);
  }

  // Frame pacing: monitoring and adaptive resolution. `real` is the unclamped time between displayed frames.
  pace(real: number) {
    if (Q.sample(real, this.renderer.info)) this.resize();
    if (this.stats) this.stats.textContent = `${Q.fps.toFixed(0)} FPS  ${Q.frameMs.toFixed(1)} ms\n${Q.calls} draws  ${(Q.triangles / 1000).toFixed(0)}k tris\n${Q.level.toUpperCase()}  ${(Q.scale * 100).toFixed(0)}% res`;
  }
}
