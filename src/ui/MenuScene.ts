import * as THREE from 'three';
import type { Assets } from '../core/Assets';
import { Batch, disposeTree } from '../core/Assets';
import { Particles } from '../systems/Particles';
import { CameraController } from '../systems/CameraController';
import { Potato } from '../characters/Potato';
import { Chef } from '../characters/Chef';
import { torch, type Torch } from '../levels/Kit';
import type { GameMode } from '../modes/Mode';

// The living backdrop behind the main menu: a torch-lit corridor, drifting dust,
// the last potato idling in the foreground and the chef's silhouette at the far end.
export class MenuScene implements GameMode {
  readonly scene = new THREE.Scene();
  readonly cam: CameraController;
  private particles = new Particles();
  private potato = new Potato();
  private chef = new Chef(true);
  private torches: Torch[] = [];
  private lights: THREE.PointLight[] = [];
  private t = 0;
  private glance = 3;

  constructor(assets: Assets, aspect: number, quality: 'high' | 'low') {
    this.cam = new CameraController(aspect);
    this.particles.quality = quality === 'low' ? 0.45 : 1;
    const s = this.scene;
    s.background = new THREE.Color(0x0a0a12);
    s.fog = new THREE.Fog(0x0a0a12, 10, 44);
    s.add(new THREE.AmbientLight(0x6a6890, 0.35), new THREE.HemisphereLight(0x8a88c0, 0x14100c, 0.35));

    // Corridor: floor tiles from z=+6 to z=-34, walls at x=±4.5.
    const b = new Batch(assets);
    for (let z = 6; z >= -34; z -= 4) {
      b.add(z % 8 === 0 ? 'floor_tile_small_decorated' : 'floor_tile_large', -2, 0, z);
      b.add('floor_tile_large', 2, 0, z);
      b.add('wall', -4.5, 0, z, Math.PI / 2);
      b.add('wall', 4.5, 0, z, -Math.PI / 2);
    }
    b.add('wall_arched', 0, 0, -36);
    s.add(b.build(), this.particles.group);

    const deco: [string, number, number, number, number][] = [
      ['barrel_large', -3.2, 0, -3, 0.4], ['barrel_small', -3.4, 0, -1.6, 0], ['crates_stacked', 3.1, 0, -6, -0.3],
      ['banner_red', -3.95, 0, -10, Math.PI / 2], ['banner_red', 3.95, 0, -10, -Math.PI / 2],
      ['keyring_hanging', 3.95, 0, -2.5, -Math.PI / 2], ['shelf_small_candles', -3.95, 0, -18, Math.PI / 2],
    ];
    for (const [n, x, y, z, r] of deco) { const o = assets.clone(n); o.position.set(x, y, z); o.rotation.y = r; s.add(o); }

    for (const z of [-1, -9, -17, -25]) {
      for (const side of [-1, 1]) {
        const t = torch(assets, this.particles, side * 3.98, 2.3, z, side < 0 ? Math.PI / 2 : -Math.PI / 2, s);
        this.torches.push(t);
        if (this.lights.length < 5) {
          const l = new THREE.PointLight(0xff9a4c, 16, 11, 1.6);
          l.position.copy(t.flame).add(new THREE.Vector3(-side * 0.4, 0, 0));
          if (quality === 'high' && this.lights.length === 0) { l.castShadow = true; l.shadow.mapSize.set(512, 512); }
          this.lights.push(l); s.add(l);
        }
      }
    }
    // Soft cool fill so the potato's face reads against the warm corridor.
    const fill = new THREE.PointLight(0x9ab8ff, 5, 6, 1.5);
    fill.position.set(2.4, 1.6, 3.2); s.add(fill);
    // Back light that turns the chef into a silhouette.
    const back = new THREE.PointLight(0xff6a2a, 70, 16, 1.3);
    back.position.set(-1.5, 3.2, -17.5); s.add(back); this.lights.push(back);

    this.potato.position.set(1.3, 0, 0.6);
    this.potato.facing = this.potato.root.rotation.y = 0.35;
    this.potato.setExpression('scared');
    this.chef.position.set(-1.9, 0, -13.5);
    this.chef.pose = 'lurk';
    this.chef.faceTowards(2.6, 5.4);
    s.add(this.potato.root, this.chef.root);

    this.cam.camera.position.set(2.6, 1.55, 5.4);
    this.cam.camera.lookAt(-0.6, 1.3, -6);
  }

  update(dt: number) {
    this.t += dt;
    const c = this.cam.camera;
    c.position.set(2.6 + Math.sin(this.t * 0.17) * 0.35, 1.55 + Math.sin(this.t * 0.23) * 0.12, 5.4 + Math.sin(this.t * 0.11) * 0.3);
    c.lookAt(-0.6 + Math.sin(this.t * 0.13) * 0.3, 1.3, -6);
    this.lights.forEach((l, i) => (l.intensity = (i === this.lights.length - 1 ? 70 : 16) * (0.85 + Math.sin(this.t * 9 + i * 2.1) * 0.08 + Math.random() * 0.07)));
    // Dust motes drifting through the torchlight.
    if (Math.random() < dt * 14) this.particles.emit({ x: (Math.random() - 0.5) * 7, y: 0.3 + Math.random() * 3, z: 2 - Math.random() * 16, count: 1, color: 0xcab8a0, size: [0.03, 0.07], life: [4, 7], speed: [0.03, 0.15], spread: 1, alpha: 0.55, additive: true });
    // Now and then the potato glances back at the chef.
    this.glance -= dt;
    if (this.glance < 0) {
      this.glance = 3 + Math.random() * 4;
      const back = Math.random() < 0.5;
      this.potato.facing = back ? Math.PI - 0.3 : 0.35;
      this.potato.setExpression(back ? 'shock' : 'scared');
    }
    this.chef.position.x = -1.9 + Math.sin(this.t * 0.25) * 0.5;
    this.potato.update(dt);
    this.chef.update(dt);
    this.particles.update(dt);
  }

  dispose() {
    this.particles.clear();
    disposeTree(this.scene);
  }
}
