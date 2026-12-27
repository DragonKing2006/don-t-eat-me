import * as THREE from 'three';
import { damp } from '../utils/tween';
import { Q } from '../graphics/QualityManager';
import { Spring } from '../physics/SpringDamper';

// Elevated isometric-style follow camera with smoothing, shake, and two-character framing.
export class CameraController {
  readonly camera: THREE.PerspectiveCamera;
  target = new THREE.Vector3();
  private look = new THREE.Vector3();
  private trauma = 0;
  shakeEnabled = true;
  // Offset from the focus point: up and toward the viewer (+z).
  height = 12;
  back = 10;
  private curH = 12;
  private curB = 10;
  rate = 4;
  chase = 0;                                  // 0..1: tighter lens and a nervous sway while hunted
  private lead = { x: new Spring(18, 8), z: new Spring(18, 8) };
  private prev = new THREE.Vector3(); private t = 0; private k = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.1, 200);
  }

  snap() {
    this.curH = this.height; this.curB = this.back;
    this.look.copy(this.target); this.prev.copy(this.target); this.lead.x.reset(); this.lead.z.reset();
    this.camera.position.set(this.target.x, this.target.y + this.curH, this.target.z + this.curB);
    this.camera.lookAt(this.look);
  }

  shake(amount: number) { if (this.shakeEnabled && !Q.reducedMotion) this.trauma = Math.min(1, this.trauma + amount); }

  // Frame two points (multiplayer): look at the midpoint and pull back as they separate.
  frame(a: THREE.Vector3, b: THREE.Vector3, min = 13, max = 22) {
    this.target.set((a.x + b.x) / 2, 0.5, (a.z + b.z) / 2 + 0.5);
    const d = Math.hypot(a.x - b.x, (a.z - b.z) * 1.6);
    const s = Math.max(min, Math.min(max, 8 + d * 0.55));
    this.height = s; this.back = s * 0.78;
  }

  update(dt: number) {
    this.curH = damp(this.curH, this.height, 2.5, dt);
    this.curB = damp(this.curB, this.back, 2.5, dt);
    this.look.x = damp(this.look.x, this.target.x, this.rate, dt);
    this.look.y = damp(this.look.y, this.target.y, this.rate, dt);
    this.look.z = damp(this.look.z, this.target.z, this.rate, dt);
    // Inertia: the view drifts a little ahead of the movement and settles when it stops.
    const calm = Q.reducedMotion ? 0 : 1, h = Math.max(dt, 1e-3), cap = (v: number) => Math.max(-6, Math.min(6, v));
    const lx = this.lead.x.update(cap((this.target.x - this.prev.x) / h) * 0.11 * calm, dt), lz = this.lead.z.update(cap((this.target.z - this.prev.z) / h) * 0.09 * calm, dt);
    this.prev.copy(this.target); this.t += dt; this.k = damp(this.k, this.chase * calm, 2, dt);
    const sx = Math.sin(this.t * 2.1) * 0.09 * this.k, sy = Math.sin(this.t * 3.3) * 0.06 * this.k;
    // Never below the wall tops, so scenery cannot come between the lens and the action.
    this.camera.position.set(this.look.x + lx + sx, Math.max(this.look.y + this.curH + sy, 4.6), this.look.z + lz + this.curB);
    this.camera.lookAt(this.look.x + lx * 0.6, this.look.y, this.look.z + lz * 0.6);
    const fov = 42 - this.k * 3; if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
    if (this.trauma > 0) {
      const s = this.trauma * this.trauma * 0.45;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.rotation.z += (Math.random() - 0.5) * s * 0.05;
      this.trauma = Math.max(0, this.trauma - dt * 1.6);
    }
  }
}
