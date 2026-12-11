import * as THREE from 'three';
import type { IPuzzle, Interactable, PuzzleEnv } from './Puzzle';
import { prop, riddleStone, floatingSymbol, bobSprites, plinth } from './common';
import { mat, box, mesh, glow, type Sym } from '../levels/Kit';
import { FX, type Emitter } from '../systems/Particles';
import { ease } from '../utils/tween';
import type { LoopHandle } from '../audio/AudioManager';

// Room 6 — The Final Escape. Four pedestals, one per transformation seen so far.
// Riddle: "I began where the first lever pointed (the SPROUT). Offer the one form of me
// that no fire, blade or oil has touched." -> RAW (sprout). Peeled = blade, roasted = fire, fried = oil.

const PEDESTALS: { id: string; sym: Sym; x: number; label: string; text: string; crystal: number }[] = [
  { id: 'roasted', sym: 'flame', x: -6, label: 'PEDESTAL OF THE FLAME', text: 'ROASTED. The form that fire has touched.', crystal: 0xff782c },
  { id: 'raw', sym: 'sprout', x: -2, label: 'PEDESTAL OF THE SPROUT', text: 'RAW. The form you were born with, straight from the earth. Untouched.', crystal: 0x8fd16a },
  { id: 'fried', sym: 'olive', x: 2, label: 'PEDESTAL OF THE OLIVE', text: 'FRIED. The form that hot oil has touched.', crystal: 0xffc23d },
  { id: 'peeled', sym: 'peeler', x: 6, label: 'PEDESTAL OF THE PEELER', text: 'PEELED. The form that a blade has touched.', crystal: 0xf4e9d4 },
];

export class FinalPuzzle implements IPuzzle {
  interactables: Interactable[] = [];
  private sprites: THREE.Object3D[] = [];
  private crystals: THREE.Mesh[] = [];
  private emitters: Emitter[] = [];
  private loops: LoopHandle[] = [];
  private lightShaft!: THREE.Mesh;
  private t = 0;

  build(env: PuzzleEnv) {
    const cz = env.room.cz, g = env.room.group;
    this.interactables.push(riddleStone(env));
    PEDESTALS.forEach((P) => {
      const base = plinth(P.sym, 1, 1.1, 1);
      base.position.set(P.x, 0, cz - 3);
      const cap = box(1.3, 0.15, 1.3, mat(0xc9a14a, { metal: 0.6, rough: 0.35 })); cap.position.set(P.x, 1.18, cz - 3);
      const crystal = mesh(new THREE.OctahedronGeometry(0.32, 0), new THREE.MeshStandardMaterial({ color: P.crystal, emissive: P.crystal, emissiveIntensity: 0.6, roughness: 0.2, flatShading: true }), false);
      crystal.position.set(P.x, 1.85, cz - 3);
      g.add(base, cap, crystal);
      this.crystals.push(crystal);
      env.world.rect(P.x, cz - 3, 1.1, 1.1);
      this.sprites.push(floatingSymbol(env, P.sym, P.x, 3, cz - 3, 0.85));
      this.interactables.push({ id: P.id, label: P.label, x: P.x, z: cz - 1.8, r: 1.1, sym: P.sym, examine: P.text, verb: 'ACTIVATE PEDESTAL', confirm: `Activate the ${P.label}?` });
    });

    // The chef's throne.
    const red = mat(0x8a2030), gold = mat(0xc9a14a, { metal: 0.6, rough: 0.35 }), wood = mat(0x4a3020);
    const seat = box(1.8, 0.8, 1.6, wood); seat.position.set(-7.6, 0.4, cz - 6);
    const cushion = box(1.6, 0.2, 1.4, red); cushion.position.set(-7.6, 0.9, cz - 6);
    const back = box(1.8, 3, 0.3, wood); back.position.set(-7.6, 1.6, cz - 6.9);
    const backC = box(1.4, 2.2, 0.1, red); backC.position.set(-7.6, 1.8, cz - 6.72);
    const crown = mesh(new THREE.ConeGeometry(0.4, 0.6, 4), gold); crown.position.set(-7.6, 3.4, cz - 6.9);
    g.add(seat, cushion, back, backC, crown);
    env.world.rect(-7.6, cz - 6.3, 2, 2);
    this.interactables.push({ id: 'throne', label: "THE CHEF'S THRONE", x: -7.6, z: cz - 4.6, r: 1.2, examine: 'The chef\'s throne. It smells of garlic and ambition. A menu is carved into the armrest: "TONIGHT: THE LEGENDARY POTATO."' });

    // Crystals, golden motes, hum.
    for (const [x, z, c] of [[-8.6, 5.8, 0xb070ff], [8.6, 5.8, 0x45cfe5], [8.6, -5.6, 0xb070ff], [-4.5, 6.3, 0x45cfe5], [4.5, 6.3, 0xb070ff]] as const) {
      const cr = mesh(new THREE.OctahedronGeometry(0.5, 0), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.9, roughness: 0.2, flatShading: true }));
      cr.position.set(x, 0.6, cz + z); cr.scale.y = 1.8; g.add(cr);
      env.world.circle(x, cz + z, 0.5);
    }
    this.emitters.push(env.particles.emitter(0, 0.5, cz, 6, (e) => ({ x: e.x + (Math.random() - 0.5) * 18, y: e.y, z: e.z + (Math.random() - 0.5) * 14, count: 1, color: [0xffd485, 0xb070ff], size: [0.08, 0.16], life: [2.5, 4], speed: [0.1, 0.4], dir: [0, 1, 0], spread: 0.5, additive: true })));
    const carpet = box(3.2, 0.04, 9, red); carpet.position.set(0, 0.04, cz + 3); g.add(carpet);
    prop(env, 'candle_triple', -4.2, -6.8, { solid: false });
    prop(env, 'candle_triple', 4.2, -6.8, { solid: false });
    prop(env, 'pillar_decorated', -9, 0.5, { scale: 0.8 });
    prop(env, 'pillar_decorated', 9, 0.5, { scale: 0.8 });

    // Light beyond the great doors (revealed when they open).
    this.lightShaft = new THREE.Mesh(new THREE.PlaneGeometry(4, 6), glow(0xfff1c0, 0));
    this.lightShaft.position.set(0, 2.5, cz - 12);
    g.add(this.lightShaft);
    env.room.accent = { x: 0, y: 3.5, z: cz - 3, color: 0xb070ff, i: 14 };
  }

  enter(env: PuzzleEnv) {
    const l = env.audio.loop('hum', { x: 0, y: 1.5, z: env.room.cz - 3 }, 0.12);
    if (l) this.loops.push(l);
    env.audio.music?.start('final');
  }

  leave() { this.loops.forEach((l) => l.stop(1)); }

  update(dt: number) {
    this.t += dt;
    bobSprites(this.sprites, this.t);
    this.crystals.forEach((c, i) => { c.rotation.y += dt * 1.2; c.position.y = 1.85 + Math.sin(this.t * 2 + i) * 0.1; });
  }

  async commit(it: Interactable, env: PuzzleEnv) {
    const cz = env.room.cz;
    const idx = PEDESTALS.findIndex((p) => p.id === it.id);
    const P = PEDESTALS[idx];
    const pot = env.potato;
    await env.moveTo(P.x, cz - 1.9);
    pot.faceTowards(P.x, cz - 4, true);
    pot.setExpression('determined');
    const cr = this.crystals[idx];
    env.audio.play('portal', { pos: { x: P.x, y: 2, z: cz - 3 } });
    await env.tw.to(0.8, (k) => { cr.scale.setScalar(1 + k * 0.6); (cr.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.6 + k * 2; });

    if (P.id === 'raw') {
      env.particles.emit(FX.sparkle(P.x, 2, cz - 3, [0x8fd16a, 0xffd485, 0xffffff], 60));
      env.audio.play('success', { pos: { x: P.x, y: 2, z: cz - 3 } });
      pot.setState('magical', 0.4);
      pot.setExpression('happy');
      pot.pose = 'celebrate';
      await env.wait(0.8);
      pot.setState('raw', 1.2);
      pot.pose = 'idle';
      // The great doors open onto daylight.
      env.focus(0, cz - 5, 14);
      env.room.exit.open();
      env.cam.shake(0.4);
      env.tw.to(2, (k) => ((this.lightShaft.material as THREE.MeshBasicMaterial).opacity = k * 0.55));
      env.room.accent = { x: 0, y: 3, z: cz - 9, color: 0xfff1c0, i: 40 };
      await env.wait(1.6);
      // ...and the chef arrives, too late.
      env.audio.music?.sting();
      env.audio.play('gong');
      env.room.entrance?.open(true);
      env.audio.play('thud', { pos: { x: 0, y: 2, z: cz + 8 } });
      env.audio.play('gateOpen', { pos: { x: 0, y: 2, z: cz + 8 } });
      const chef = env.chef;
      chef.root.visible = true;
      chef.position.set(0, 0, cz + 12);
      chef.faceTowards(0, cz);
      chef.setAngry(0.3);
      env.audio.play('chefAngry', { pos: { x: 0, y: 2, z: cz + 10 } });
      pot.faceTowards(0, cz + 8, true);
      pot.setExpression('shock');
      env.audio.play('squeakScared');
      chef.pose = 'walk'; chef.speed01 = 1;
      const chefRun = env.tw.to(2.4, (k) => (chef.position.z = cz + 12 - k * 9), ease.linear);
      await env.wait(0.7);
      pot.setExpression('determined');
      env.focus(0, cz - 6, 13);
      await env.moveTo(0, cz - 6.5, 7.5);
      await env.moveTo(0, cz - 11, 7.5);
      env.room.exit.close();
      env.audio.play('squeakHappy');
      await chefRun;
      chef.pose = 'angry'; chef.speed01 = 0;
      chef.setAngry(1);
      env.audio.play('chefAngry', { pos: { x: 0, y: 2, z: cz + 3 } });
      env.cam.shake(0.5);
      env.focus(0, cz + 1, 10);
      await env.wait(1.4);
      env.victory();
      return;
    }

    // Wrong pedestal: the crystal cracks and the chef walks in.
    env.audio.play('wrong');
    (cr.material as THREE.MeshStandardMaterial).emissive.setHex(0xff2020);
    env.particles.emit({ x: P.x, y: 1.9, z: cz - 3, count: 30, color: [0xff3030, 0x400000], size: [0.15, 0.3], life: [0.5, 1], speed: [1, 3], spread: 1, gravity: 4, additive: true });
    cr.visible = false;
    pot.setExpression('scared');
    await env.wait(0.6);
    await env.chefCapture('DINNER IS SERVED.');
  }
}
