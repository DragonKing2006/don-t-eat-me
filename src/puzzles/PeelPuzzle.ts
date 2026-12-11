import * as THREE from 'three';
import type { IPuzzle, Interactable, PuzzleEnv } from './Puzzle';
import { prop, riddleStone, floatingSymbol, bobSprites, burnUp } from './common';
import { mat, box, cyl, mesh } from '../levels/Kit';
import { FX, type Emitter } from '../systems/Particles';
import { ease } from '../utils/tween';
import type { LoopHandle } from '../audio/AudioManager';

// Room 2 — Skin Deep. "Remove my coat, but leave my heart untouched."
// Three stations: a mallet (mashes everything), a peeling wheel (correct), a brazier (burns everything).

const SX = { mallet: -5.5, peeler: 0, fire: 5.5 };

export class PeelPuzzle implements IPuzzle {
  interactables: Interactable[] = [];
  private sprites: THREE.Object3D[] = [];
  private malletArm!: THREE.Group;
  private wheel!: THREE.Group;
  private bladeArm!: THREE.Group;
  private wheelSpeed = 0.4;
  private t = 0;
  private fireLoop: LoopHandle | null = null;
  private emitters: Emitter[] = [];

  build(env: PuzzleEnv) {
    const cz = env.room.cz, g = env.room.group;
    const wood = mat(0x7a5232), darkWood = mat(0x4a3020), iron = mat(0x2b2b33, { metal: 0.6, rough: 0.4 }), steel = mat(0xd0d5dc, { metal: 0.8, rough: 0.25 });
    this.interactables.push(riddleStone(env));
    const plate = (x: number, color: number) => {
      const p = mesh(new THREE.CylinderGeometry(0.75, 0.8, 0.08, 18), mat(color));
      p.position.set(x, 0.04, cz - 2.3); g.add(p);
    };

    // MALLET: a tenderizing stump with a giant mallet on a swing arm.
    plate(SX.mallet, 0x6a4628);
    for (const s of [-1, 1]) { const post = box(0.25, 2.4, 0.25, darkWood); post.position.set(SX.mallet + s * 0.9, 1.2, cz - 3.4); g.add(post); }
    const axle = cyl(0.08, 0.08, 2, iron, 6); axle.rotation.z = Math.PI / 2; axle.position.set(SX.mallet, 2.25, cz - 3.4); g.add(axle);
    this.malletArm = new THREE.Group();
    this.malletArm.position.set(SX.mallet, 2.25, cz - 3.4);
    const shaft = cyl(0.07, 0.07, 2, wood, 6); shaft.rotation.x = Math.PI / 2; shaft.position.z = 1;
    const head = box(0.75, 0.6, 0.6, mat(0xa0703f)); head.position.set(0, 0, 2);
    const band = box(0.8, 0.12, 0.65, iron); band.position.set(0, 0, 2);
    this.malletArm.add(shaft, head, band);
    this.malletArm.rotation.x = -0.9;
    g.add(this.malletArm);
    env.world.rect(SX.mallet, cz - 3.4, 2.2, 0.5);

    // PEELER: a spinning wheel with a thin curved blade above a plate.
    plate(SX.peeler, 0xb08a5a);
    const frameL = box(0.2, 2.2, 0.2, darkWood), frameR = box(0.2, 2.2, 0.2, darkWood);
    frameL.position.set(-1, 1.1, cz - 3.5); frameR.position.set(1, 1.1, cz - 3.5); g.add(frameL, frameR);
    this.wheel = new THREE.Group();
    this.wheel.position.set(0, 1.5, cz - 3.5);
    const rim = mesh(new THREE.TorusGeometry(0.75, 0.07, 6, 20), wood);
    this.wheel.add(rim);
    for (let i = 0; i < 4; i++) { const sp = box(0.06, 1.5, 0.06, darkWood); sp.rotation.z = (i * Math.PI) / 4; this.wheel.add(sp); }
    g.add(this.wheel);
    this.bladeArm = new THREE.Group();
    this.bladeArm.position.set(0, 2.1, cz - 3.3);
    const arm = box(0.1, 0.1, 1.2, iron); arm.position.z = 0.6;
    const blade = mesh(new THREE.TorusGeometry(0.45, 0.03, 4, 14, Math.PI), steel); blade.position.set(0, -0.05, 1.15); blade.rotation.y = Math.PI / 2;
    this.bladeArm.add(arm, blade);
    this.bladeArm.rotation.x = -0.3;
    g.add(this.bladeArm);
    env.world.rect(0, cz - 3.5, 2.3, 0.5);

    // FIRE: a low brazier with a grill over hot coals.
    const bowl = mesh(new THREE.CylinderGeometry(0.85, 0.55, 0.45, 12, 1, true), iron);
    (bowl.material as THREE.Material).side = THREE.DoubleSide;
    bowl.position.set(SX.fire, 0.3, cz - 2.3);
    const coals = mesh(new THREE.CylinderGeometry(0.78, 0.78, 0.05, 12), mat(0xff5a1f, { emissive: 0xff3a0a, ei: 1.4 }));
    coals.position.set(SX.fire, 0.38, cz - 2.3);
    g.add(bowl, coals);
    for (let i = -3; i <= 3; i++) { const bar = box(1.5, 0.04, 0.05, iron); bar.position.set(SX.fire, 0.55, cz - 2.3 + i * 0.2); g.add(bar); }
    this.emitters.push(env.particles.emitter(SX.fire, 0.6, cz - 2.3, 30, (e) => (Math.random() < 0.1 ? FX.ember(e.x, e.y, e.z) : { ...FX.flame(e.x, e.y, e.z, 1), jitter: 0.45 })));
    this.emitters.push(env.particles.emitter(SX.fire, 1.6, cz - 2.3, 3, (e) => FX.smoke(e.x, e.y, e.z)));

    this.sprites.push(
      floatingSymbol(env, 'mallet', SX.mallet, 3.4, cz - 2.6),
      floatingSymbol(env, 'peeler', SX.peeler, 3.4, cz - 2.6),
      floatingSymbol(env, 'flame', SX.fire, 3.4, cz - 2.6),
    );
    this.interactables.push(
      { id: 'mallet', label: 'MALLET STATION', x: SX.mallet, z: cz - 1.6, r: 1.3, sym: 'mallet', verb: 'STEP ONTO THE STUMP', confirm: 'Use the MALLET STATION?', examine: 'A tenderizing stump under a colossal mallet. It removes the coat... and the heart, and everything else.' },
      { id: 'peeler', label: 'PEELING WHEEL', x: SX.peeler, z: cz - 1.6, r: 1.3, sym: 'peeler', verb: 'STEP ONTO THE PLATE', confirm: 'Use the PEELING WHEEL?', examine: 'A spinning wheel with a thin curved blade. It shaves away only the outer skin and nothing deeper.' },
      { id: 'fire', label: 'BRAZIER', x: SX.fire, z: cz - 1.6, r: 1.3, sym: 'flame', verb: 'STEP ONTO THE GRILL', confirm: 'Step onto the BRAZIER?', examine: 'A roaring brazier. It would burn off your coat... and then the rest of you.' },
    );

    // Kitchen dressing (KayKit Restaurant Bits + Dungeon pieces).
    prop(env, 'table_long', -8.2, 3, { rot: 0 });
    prop(env, 'cuttingboard', -8.2, 2.2, { y: 1, solid: false });
    prop(env, 'knife', -8.0, 3.6, { y: 1.02, rot: 1.2, solid: false });
    prop(env, 'pot_A', -8.3, 4.6, { y: 1, solid: false });
    prop(env, 'crate_carrots', 8.3, 5.8);
    prop(env, 'crate_onions', 8.3, 3.3);
    prop(env, 'crate_potatoes', 5.6, 6.1);
    prop(env, 'keg', 8.4, -5.4);
    prop(env, 'barrel_small', -6.2, 6.6);
    prop(env, 'jar_A_large', -7.2, 6.8, { solid: false });
    this.interactables.push({ id: 'crate', label: 'CRATE OF POTATOES', x: 5.6, z: cz + 4.6, r: 1.1, examine: 'A crate of potatoes. They are very still. They did not escape. You will.' });
    env.room.accent = { x: 0, y: 3, z: cz - 2.3, color: 0xffe2b0, i: 10 };
  }

  enter(env: PuzzleEnv) {
    this.fireLoop = env.audio.loop('fire', { x: SX.fire, y: 0.6, z: env.room.cz - 2.3 }, 0.8);
  }

  leave() {
    this.fireLoop?.stop(1);
    this.emitters.forEach((e) => (e.rate *= 0.3));
  }

  update(dt: number) {
    this.t += dt;
    bobSprites(this.sprites, this.t);
    this.wheel.rotation.z -= dt * this.wheelSpeed;
  }

  async commit(it: Interactable, env: PuzzleEnv) {
    const cz = env.room.cz;
    const x = SX[it.id as keyof typeof SX];
    await env.moveTo(x, cz - 2.3);
    env.potato.faceTowards(x, cz + 2, true);
    env.focus(x, cz - 2.3, 8);
    const p = env.potato;

    if (it.id === 'peeler') {
      p.setExpression('determined');
      await env.wait(0.25);
      this.wheelSpeed = 14;
      await env.tw.to(0.3, (k) => (this.bladeArm.rotation.x = -0.3 + k * 0.45), ease.out);
      env.audio.play('peel', { pos: { x, y: 1, z: cz - 2.3 } });
      for (let i = 0; i < 16; i++) {
        p.facing += 0.8;
        if (i % 3 === 0) p.impulse(0.15);
        env.particles.emit({ x, y: 0.9, z: cz - 2.3, count: 6, color: [0x8a5a2e, 0xa97842, 0x6e4422], size: [0.12, 0.2], life: [0.6, 1.1], speed: [2, 4], dir: [0, 0.7, 0], spread: 0.9, gravity: 9, additive: false, alpha: 1 });
        if (i === 6) env.audio.play('peel', { pos: { x, y: 1, z: cz - 2.3 } });
        if (i === 9) p.setState('peeled', 0.8);
        await env.wait(0.09);
      }
      this.wheelSpeed = 0.4;
      await env.tw.to(0.3, (k) => (this.bladeArm.rotation.x = 0.15 - k * 0.45));
      env.audio.play('magic', { pos: { x, y: 1, z: cz - 2.3 } });
      env.particles.emit(FX.sparkle(x, 1, cz - 2.3, [0xf4e9d4, 0xffd485, 0xffffff], 40));
      p.faceTowards(x, cz + 2, true);
      p.setExpression('happy');
      await env.succeed('THAT IS A PERFECT PEEL!');
      return;
    }

    if (it.id === 'mallet') {
      p.setExpression('shock');
      p.lookAt(0, 1);
      env.audio.play('squeakScared');
      await env.wait(0.6);
      env.audio.play('whoosh');
      await env.tw.to(0.16, (k) => (this.malletArm.rotation.x = -0.9 + k * 2.05), ease.in);
      env.audio.play('bonk', { pos: { x, y: 0.5, z: cz - 2.3 } });
      env.cam.shake(0.9);
      p.pose = 'flat';
      p.setExpression('dead');
      env.particles.emit(FX.dust(x, 0.2, cz - 2.3, 20));
      env.slowmo(0.35, 0.8);
      await env.wait(0.6);
      env.audio.play('squeakSad');
      env.fail('mash', 'ABSOLUTELY MASHED.');
      return;
    }

    // Fire: stepping onto the grill.
    await env.tw.to(0.25, (k) => (p.hop = Math.sin(k * Math.PI) * 0.6 + k * 0.5));
    await burnUp(env, 'YOU GOT TOASTED.');
  }
}
