import * as THREE from 'three';
import type { IPuzzle, Interactable, PuzzleEnv } from './Puzzle';
import { prop, riddleStone, floatingSymbol, bobSprites, lever, burnUp, faint } from './common';
import { mat, box, cyl, ball, glow, chain, mesh } from '../levels/Kit';
import { FX, type Emitter } from '../systems/Particles';
import { ease } from '../utils/tween';
import type { Sym } from '../levels/Kit';

// Room 1 — The Chosen Lever. Three levers, one riddle: "the symbol that feeds the earth".
// The clue: a tiny potato plant grows in a sunbeam beside the SPROUT lever.

const LEVERS: { sym: Sym; x: number; label: string; text: string }[] = [
  { sym: 'flame', x: -5, label: 'FLAME LEVER', text: 'A lever marked with a FLAME. The iron grate under it is suspiciously warm.' },
  { sym: 'cleaver', x: 0, label: 'CLEAVER LEVER', text: 'A lever marked with a CLEAVER. Something heavy and sharp sways in the dark above it.' },
  { sym: 'sprout', x: 5, label: 'SPROUT LEVER', text: 'A lever marked with a SPROUT. Beside it, a tiny potato plant pushes through the cracked stone, reaching for a beam of light.' },
];

export class LeverPuzzle implements IPuzzle {
  interactables: Interactable[] = [];
  private pivots: THREE.Object3D[] = [];
  private sprites: THREE.Object3D[] = [];
  private cleaver!: THREE.Group;
  private t = 0;
  private dripT = 0;
  private emitters: Emitter[] = [];

  build(env: PuzzleEnv) {
    const cz = env.room.cz, g = env.room.group;
    this.interactables.push(riddleStone(env));
    LEVERS.forEach((L) => {
      const { group, pivot } = lever(L.sym);
      group.position.set(L.x, 0, cz - 3.3);
      g.add(group);
      env.world.rect(L.x, cz - 3.3, 1.3, 1);
      this.pivots.push(pivot);
      this.sprites.push(floatingSymbol(env, L.sym, L.x, 2.4, cz - 3.3));
      this.interactables.push({ id: L.sym, label: L.label, x: L.x, z: cz - 2.1, r: 1.3, examine: L.text, verb: 'PULL LEVER', confirm: `Pull the ${L.label}?`, sym: L.sym });
    });

    // Clue: potato plant in a sunbeam next to the sprout lever.
    const plant = new THREE.Group();
    plant.position.set(6.4, 0, cz - 2.4);
    const crack = new THREE.Mesh(new THREE.CircleGeometry(0.5, 7), mat(0x0c0b10));
    crack.rotation.x = -Math.PI / 2; crack.position.y = 0.06;
    const stem = cyl(0.03, 0.04, 0.6, mat(0x5f9a3c), 5); stem.position.y = 0.32;
    plant.add(crack, stem);
    [[0.14, 0.5, 0.6], [-0.15, 0.42, -0.7], [0.02, 0.66, 0.2]].forEach(([x, y, r]) => {
      const leaf = ball(0.12, mat(0x8fd16a), 6); leaf.scale.set(1.4, 0.35, 0.8); leaf.position.set(x, y, 0); leaf.rotation.z = r; plant.add(leaf);
    });
    const nub = ball(0.12, mat(0xa97842), 6); nub.position.set(0.08, 0.1, 0.05); nub.scale.set(1, 0.8, 0.9); plant.add(nub);
    g.add(plant);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.1, 8, 16, 1, true), glow(0xfff1c0, 0.09));
    beam.position.set(6.4, 4, cz - 2.4);
    g.add(beam);
    this.emitters.push(env.particles.emitter(6.4, 0.6, cz - 2.4, 3, (e) => ({ x: e.x, y: e.y, z: e.z, count: 1, color: 0xfff1c0, size: [0.05, 0.1], life: [2, 3.5], speed: [0.1, 0.3], spread: 1, jitter: 0.6, additive: true })));
    env.room.accent = { x: 6.4, y: 3.5, z: cz - 2.4, color: 0xfff0c8, i: 14 };
    this.interactables.push({ id: 'plant', label: 'LITTLE PLANT', x: 6.6, z: cz - 1.4, r: 0.9, examine: 'A brave little potato sprout, growing toward the light. It feeds on the earth... and the earth feeds it.', sym: 'sprout' });

    // Warm grate under the flame lever.
    const grate = box(1.6, 0.04, 1.2, mat(0x1c1c22, { metal: 0.6 }));
    grate.position.set(-5, 0.07, cz - 1.9);
    const heat = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1), glow(0xff5a1f, 0.35));
    heat.rotation.x = -Math.PI / 2; heat.position.set(-5, 0.06, cz - 1.9);
    g.add(heat, grate);
    for (let i = -3; i <= 3; i++) { const s = box(0.05, 0.06, 1.2, mat(0x2b2b33)); s.position.set(-5 + i * 0.22, 0.09, cz - 1.9); g.add(s); }
    this.emitters.push(env.particles.emitter(-5, 0.1, cz - 1.9, 2, (e) => FX.ember(e.x + (Math.random() - 0.5), e.y, e.z + (Math.random() - 0.5) * 0.8)));

    // The cleaver hanging over the middle lever.
    this.cleaver = new THREE.Group();
    const blade = box(0.08, 1.1, 1.7, mat(0xc9ced6, { metal: 0.8, rough: 0.3 }));
    const handle = cyl(0.09, 0.09, 0.9, mat(0x5a3a22), 6); handle.rotation.x = Math.PI / 2; handle.position.set(0, 0.35, 1.2);
    this.cleaver.add(blade, handle);
    const ch = chain(3); ch.position.y = 3.6; this.cleaver.add(ch);
    this.cleaver.position.set(0, 5.4, cz - 2.2);
    g.add(this.cleaver);

    // Prison dressing.
    const straw = mesh(new THREE.ConeGeometry(1.3, 0.35, 9), mat(0xc9a64e));
    straw.position.set(0, 0.17, cz + 4.4); straw.scale.z = 0.7;
    g.add(straw);
    prop(env, 'box_small', -8.4, 6.2);
    prop(env, 'barrel_small', 8.5, 6.4);
    prop(env, 'crates_stacked', 8.1, -5.6);
    prop(env, 'barrel_large', -8.3, -5.4);
    prop(env, 'bottle_A_green', 1.6, 5.6, { solid: false });
    prop(env, 'keyring_hanging', -9.45, 3.5, { y: 3, rot: Math.PI / 2, solid: false });
    for (const [x, z] of [[-9.4, -2], [-9.4, 4.5], [9.4, -1], [9.4, 4]] as const) {
      const c = chain(2.2); c.position.set(x, 3.6, cz + z); g.add(c);
      const cuff = mesh(new THREE.TorusGeometry(0.15, 0.04, 5, 10), mat(0x55555f, { metal: 0.6 })); cuff.position.set(x, 1.3, cz + z); g.add(cuff);
    }
    const puddle = new THREE.Mesh(new THREE.CircleGeometry(0.9, 14), new THREE.MeshStandardMaterial({ color: 0x1d2a40, roughness: 0.05, metalness: 0.3 }));
    puddle.rotation.x = -Math.PI / 2; puddle.position.set(-6.2, 0.07, cz + 3.2); puddle.scale.y = 0.6;
    g.add(puddle);
    this.interactables.push({ id: 'straw', label: 'STRAW BED', x: 0, z: cz + 4.4, r: 1.2, examine: 'Your straw bed. You woke up here, alone. The other potatoes were taken. You are the last one.' });
  }

  enter(env: PuzzleEnv) { void env; }

  update(dt: number, env: PuzzleEnv) {
    this.t += dt;
    bobSprites(this.sprites, this.t);
    this.cleaver.rotation.z = Math.sin(this.t * 0.9) * 0.05;
    this.dripT -= dt;
    if (this.dripT < 0) {
      this.dripT = 1.6 + Math.random() * 1.5;
      const cz = env.room.cz;
      env.particles.emit({ x: -6.2, y: 4.6, z: cz + 3.2, count: 1, color: 0x9fd8ff, size: [0.12, 0.14], life: [0.95, 0.95], speed: [0, 0], gravity: 9.8, additive: true });
      env.wait(0.9).then(() => {
        env.audio.play('drip', { pos: { x: -6.2, y: 0.2, z: cz + 3.2 } });
        env.particles.emit({ x: -6.2, y: 0.15, z: cz + 3.2, count: 5, color: 0x9fd8ff, size: [0.05, 0.08], life: [0.2, 0.4], speed: [0.6, 1.2], dir: [0, 1, 0], spread: 0.7, gravity: 6, additive: true });
      });
    }
  }

  async commit(it: Interactable, env: PuzzleEnv) {
    const idx = LEVERS.findIndex((l) => l.sym === it.id);
    const L = LEVERS[idx];
    const cz = env.room.cz;
    await env.moveTo(L.x, cz - 2.2);
    env.potato.faceTowards(L.x, cz - 4, true);
    env.potato.setExpression('determined');
    await env.wait(0.2);
    env.audio.play('lever', { pos: { x: L.x, y: 1, z: cz - 3.3 } });
    const pv = this.pivots[idx];
    await env.tw.to(0.3, (k) => (pv.rotation.x = -0.65 + k * 1.3), ease.back);
    env.cam.shake(0.2);
    await env.wait(0.4);
    if (L.sym === 'sprout') {
      env.audio.play('chain', { pos: { x: 0, y: 3, z: cz - 8 } });
      await env.succeed('FREEDOM SPROUTS!');
      return;
    }
    env.audio.play('chain', { pos: { x: L.x, y: 3, z: cz - 3 } });
    env.potato.setExpression('scared');
    env.potato.lookAt(0, 1);
    await env.wait(0.5);
    if (L.sym === 'flame') {
      await burnUp(env, 'YOU GOT ROASTED.');
      return;
    }
    // Cleaver: it slams down right beside the potato. The potato faints from fright.
    const p = env.potato.position;
    this.cleaver.position.x = p.x + 0.75;
    this.cleaver.position.z = p.z;
    env.audio.play('whoosh');
    await env.tw.to(0.22, (k) => (this.cleaver.position.y = 5.4 - k * 4.75), ease.in);
    env.audio.play('chop', { pos: { x: p.x, y: 0.5, z: p.z } });
    env.audio.play('thud', { pos: { x: p.x, y: 0.5, z: p.z } });
    env.cam.shake(0.8);
    env.particles.emit(FX.dust(p.x + 0.7, 0.2, p.z, 14));
    env.potato.impulse(0.4);
    await env.wait(0.5);
    await faint(env, 'chop', 'YOU HAD ONE JOB.');
  }

  leave() { this.emitters.forEach((e) => (e.active = false)); }
}
