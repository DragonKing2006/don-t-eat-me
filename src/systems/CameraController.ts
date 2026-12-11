import * as THREE from 'three';
import { damp } from '../utils/tween';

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

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.1, 200);
  }

  snap() {
    this.curH = this.height; this.curB = this.back;
    this.look.copy(this.target);
    this.camera.position.set(this.target.x, this.target.y + this.curH, this.target.z + this.curB);
    this.camera.lookAt(this.look);
  }

  shake(amount: number) { if (this.shakeEnabled) this.trauma = Math.min(1, this.trauma + amount); }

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
    this.camera.position.set(this.look.x, this.look.y + this.curH, this.look.z + this.curB);
    this.camera.lookAt(this.look);
    if (this.trauma > 0) {
      const s = this.trauma * this.trauma * 0.45;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.rotation.z += (Math.random() - 0.5) * s * 0.05;
      this.trauma = Math.max(0, this.trauma - dt * 1.6);
    }
  }
}
