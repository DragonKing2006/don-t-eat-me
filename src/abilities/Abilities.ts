import * as THREE from 'three';
import type { AudioManager } from '../audio/AudioManager';
import { FX, type Particles } from '../systems/Particles';
import type { CollisionWorld } from '../systems/Collision';
import { mat, mesh } from '../levels/Kit';

// ONE DASH and ONE TRAP: each character gets exactly one use per round.
// `uses` never refills during a round; only `reset()` (new round) restores it.
export interface IAbility {
  readonly name: string;
  readonly max: number;
  uses: number;
  reset(): void;
}

export class DashAbility implements IAbility {
  readonly name = 'DASH';
  readonly max = 1;
  uses = 1;
  timer = 0;
  readonly duration = 0.42;
  readonly boost = 2.6;

  reset() { this.uses = this.max; this.timer = 0; }
  get active() { return this.timer > 0; }

  // Returns false when the single dash was already spent.
  tryUse(audio: AudioManager, p: THREE.Vector3): boolean {
    if (this.uses <= 0) return false;
    this.uses--;
    this.timer = this.duration;
    audio.play('dash', { pos: { x: p.x, y: 1, z: p.z } });
    return true;
  }

  update(dt: number, particles: Particles, p: THREE.Vector3) {
    if (this.timer <= 0) return;
    this.timer -= dt;
    particles.emit({ x: p.x, y: 0.6, z: p.z, count: 3, color: [0xffd485, 0x45cfe5, 0xffffff], size: [0.25, 0.5], life: [0.2, 0.45], speed: [0.1, 0.5], spread: 1, additive: true, tex: 'spark', spin: 4 });
    particles.emit(FX.dust(p.x, 0.1, p.z, 1));
  }
}

export interface PlacedTrap { x: number; z: number; group: THREE.Group; armed: boolean; jaws: THREE.Mesh[] }

export class TrapAbility implements IAbility {
  readonly name = 'TRAP';
  readonly max = 1;
  uses = 1;
  trap: PlacedTrap | null = null;
  readonly triggerRadius = 0.75;
  readonly stunTime = 2.0;

  reset() { this.uses = this.max; this.trap = null; }

  // Placement rules: not on the potato spawn, not blocking the exit or the switch, not inside walls.
  canPlace(x: number, z: number, rules: { spawn: THREE.Vector2; exit: THREE.Vector2; sw: THREE.Vector2; world: CollisionWorld }) {
    if (this.uses <= 0) return 'used';
    if (Math.hypot(x - rules.spawn.x, z - rules.spawn.y) < 3.5) return 'Too close to the potato spawn!';
    if (Math.hypot(x - rules.exit.x, z - rules.exit.y) < 3.6) return 'Cannot block the exit!';
    if (Math.hypot(x - rules.sw.x, z - rules.sw.y) < 2.4) return 'Cannot trap the switch!';
    if (rules.world.overlaps(x, z, 0.5, 'potato')) return 'No room here!';
    return 'ok';
  }

  place(x: number, z: number, parent: THREE.Object3D, audio: AudioManager) {
    this.uses--;
    const g = new THREE.Group();
    g.position.set(x, 0.02, z);
    const iron = mat(0x3a3a44, { metal: 0.7, rough: 0.4 });
    const base = mesh(new THREE.CylinderGeometry(0.62, 0.66, 0.08, 16), iron);
    base.position.y = 0.04;
    const dough = mesh(new THREE.CylinderGeometry(0.36, 0.4, 0.06, 12), mat(0xf1d9a0));
    dough.position.y = 0.1;
    const jaws: THREE.Mesh[] = [];
    for (const s of [-1, 1]) {
      const j = mesh(new THREE.TorusGeometry(0.55, 0.05, 4, 16, Math.PI), iron);
      j.position.set(0, 0.08, 0); j.rotation.set(-Math.PI / 2 + s * 0.05, s > 0 ? 0 : Math.PI, 0);
      for (let k = 0; k < 6; k++) {
        const tooth = mesh(new THREE.ConeGeometry(0.05, 0.16, 4), mat(0xbfc4cc, { metal: 0.8, rough: 0.3 }));
        const a = (k + 0.5) / 6 * Math.PI;
        tooth.position.set(Math.cos(a) * 0.55, Math.sin(a) * 0.55, 0.06); tooth.rotation.x = Math.PI / 2;
        j.add(tooth);
      }
      jaws.push(j); g.add(j);
    }
    g.add(base, dough);
    parent.add(g);
    this.trap = { x, z, group: g, armed: true, jaws };
    audio.play('trapPlace', { pos: { x, y: 0.5, z } });
  }

  // Snaps shut when the potato steps in. Returns true once, on trigger.
  check(px: number, pz: number, audio: AudioManager, particles: Particles): boolean {
    const t = this.trap;
    if (!t || !t.armed) return false;
    if (Math.hypot(px - t.x, pz - t.z) > this.triggerRadius) return false;
    t.armed = false;
    t.jaws.forEach((j, i) => (j.rotation.x = i === 0 ? -0.2 : -0.2));
    t.jaws[0].rotation.x = -0.25; t.jaws[1].rotation.x = -0.25;
    t.jaws.forEach((j) => (j.position.y = 0.35));
    audio.play('trapSnap', { pos: { x: t.x, y: 0.5, z: t.z } });
    particles.emit({ x: t.x, y: 0.4, z: t.z, count: 18, color: [0xffffff, 0xffd485], size: [0.12, 0.25], life: [0.3, 0.6], speed: [2, 4], spread: 1, gravity: 6, additive: true, tex: 'star', spin: 6 });
    particles.emit({ x: t.x, y: 0.3, z: t.z, count: 10, color: 0xf1d9a0, size: [0.3, 0.5], life: [0.6, 1], speed: [0.5, 1.5], spread: 1, grow: 1.5, alpha: 0.8, additive: false, gravity: 3 });
    return true;
  }
}
