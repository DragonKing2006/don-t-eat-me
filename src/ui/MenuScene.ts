import * as THREE from 'three';
import type { Assets } from '../core/Assets';
import { Batch, disposeTree } from '../core/Assets';
import { Particles } from '../systems/Particles';
import { CameraController } from '../systems/CameraController';
import { Potato } from '../characters/Potato';
import { Chef } from '../characters/Chef';
import { torch, type Torch } from '../levels/Kit';
import type { GameMode } from '../modes/Mode';
import { Q } from '../graphics/QualityManager';
import { SceneFX } from '../graphics/SceneFX';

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

  constructor(assets: Assets, aspect: number) {
    this.cam = new CameraController(aspect);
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
          if (Q.p.shadow && this.lights.length === 0) { l.castShadow = true; l.shadow.mapSize.setScalar(Math.min(1024, Q.p.shadow / 2)); l.shadow.bias = -0.002; l.shadow.normalBias = 0.04; }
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

    // Atmosphere: a flooded corridor, moving mist, hanging cloth, webs, and a storm behind the far arch.
    const fx = this.fx = new SceneFX(s, { mood: 'menu', world: null, particles: this.particles, audio: null });
    this.torches.forEach((t) => fx.light(t.flame, 0xff9a4c, 16)); fx.light(back.position, 0xff6a2a, 46);
    fx.addWater([{ x: 0, z: -12, w: 8, d: 40 }], [{ x: 1.3, z: 0.6, r: 0.6 }], 0x1c2430, 0.35);
    fx.scatter([{ x: -4, z: -14, nx: 1, nz: 0, len: 38 }, { x: 4, z: -14, nx: -1, nz: 0, len: 38 }], 5);
    fx.curtain(-3.85, 3.6, -5.4, Math.PI / 2, 1.5, 2.3, 0xc8382c); fx.curtain(3.85, 3.6, -13, -Math.PI / 2, 1.5, 2.3, 0xc8382c);
    fx.curtain(3.5, 3.5, -7.6, Math.PI * 0.75, 1.5, 1.4, 0, 'web');
    fx.prop('pot', -3.3, 0.4, 1.1, 1); fx.prop('rock', 3.3, -2.2, 1.2, 2); fx.prop('crate', -3.1, -7.4, 1.1, 0.4);
    fx.stormFrom(() => new THREE.Vector3((Math.random() - 0.5) * 3, 5.2, -31));
    fx.track(this.potato, 'potato'); fx.track(this.chef, 'chef');

    this.cam.camera.position.set(2.6, 1.55, 5.4);
    this.cam.camera.lookAt(-0.6, 1.3, -6);
  }

  readonly fx: SceneFX;
  private eye = new THREE.Vector3(1.3, 1, 0.6);

  update(dt: number) {
    this.t += dt;
    const calm = Q.reducedMotion ? 0.25 : 1;
    const c = this.cam.camera;
    c.position.set(2.6 + Math.sin(this.t * 0.17) * 0.35 * calm, 1.55 + Math.sin(this.t * 0.23) * 0.12 * calm, 5.4 + Math.sin(this.t * 0.11) * 0.3 * calm);
    c.lookAt(-0.6 + Math.sin(this.t * 0.13) * 0.3, 1.3, -6);
    this.lights.forEach((l, i) => (l.intensity = (i === this.lights.length - 1 ? 70 : 16) * (0.85 + Math.sin(this.t * 9 + i * 2.1) * 0.08 + Math.random() * 0.07)));
    // Now and then the potato glances back at the chef.
    this.glance -= dt;
    if (this.glance < 0) {
      this.glance = 3 + Math.random() * 4;
      const back = Math.random() < 0.5;
      this.potato.facing = back ? Math.PI - 0.3 : 0.35;
      this.potato.setExpression(back ? 'shock' : 'scared');
    }
    this.chef.position.x = -1.9 + Math.sin(this.t * 0.25) * 0.5;
    this.fx.update(dt, this.potato.position);
    this.chef.look = this.eye;               // the silhouette never takes his eyes off the potato
    this.potato.update(dt);
    this.chef.update(dt);
    this.particles.update(dt);
  }

  dispose() {
    this.particles.clear();
    this.fx.dispose();
    disposeTree(this.scene);
  }
}
