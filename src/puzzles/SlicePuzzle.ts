import * as THREE from 'three';
import type { IPuzzle, Interactable, PuzzleEnv } from './Puzzle';
import { prop, riddleStone, floatingSymbol, bobSprites } from './common';
import { mat, box, cyl, mesh, glow } from '../levels/Kit';
import { FX, type Emitter } from '../systems/Particles';
import { ease, damp, clamp } from '../utils/tween';
import { cloneMat } from '../graphics/MaterialLibrary';
import type { LoopHandle } from '../audio/AudioManager';

// Room 5 — One Slice. Stand on the slab so the blade divides you into two EQUAL halves.
// A magic scale tips live as you shuffle along the slab: level scale = centred potato.
// The halves are two clipped views of the same body mesh (no runtime mesh cutting) and they
// always reunite into the same single potato.

const SLAB = { x: 0, z: -2.5, hw: 3, hd: 1 };
export const SLICE_TOLERANCE = 0.2;

export class SlicePuzzle implements IPuzzle {
  interactables: Interactable[] = [];
  private sprites: THREE.Object3D[] = [];
  private blade!: THREE.Group;
  private beam!: THREE.Group;
  private pans: THREE.Mesh[] = [];
  private gears: THREE.Object3D[] = [];
  private line!: THREE.Mesh;
  private emitters: Emitter[] = [];
  private loops: LoopHandle[] = [];
  private t = 0;
  private tilt = 0;
  private locked = false;
  private gearSpeed = 0.6;

  private onSlab(x: number, z: number, cz: number) {
    return Math.abs(x - SLAB.x) < SLAB.hw - 0.1 && Math.abs(z - (cz + SLAB.z)) < SLAB.hd + 0.1;
  }

  build(env: PuzzleEnv) {
    const cz = env.room.cz, g = env.room.group;
    const stone = mat(0x55536b), iron = mat(0x2b2b33, { metal: 0.7, rough: 0.4 }), steel = mat(0xd8dde4, { metal: 0.85, rough: 0.2 }), brass = mat(0xc9a14a, { metal: 0.8, rough: 0.35 });
    this.interactables.push(riddleStone(env));

    const slab = box(SLAB.hw * 2, 0.3, SLAB.hd * 2, stone); slab.position.set(SLAB.x, 0.15, cz + SLAB.z); g.add(slab);
    this.line = mesh(new THREE.PlaneGeometry(0.1, SLAB.hd * 2), glow(0x6dffa8, 0.9), false);
    this.line.rotation.x = -Math.PI / 2; this.line.position.set(SLAB.x, 0.31, cz + SLAB.z); g.add(this.line);
    const ring = mesh(new THREE.RingGeometry(0.45, 0.55, 24), glow(0x6dffa8, 0.6), false);
    ring.rotation.x = -Math.PI / 2; ring.position.set(SLAB.x, 0.31, cz + SLAB.z); g.add(ring);
    for (const dx of [-1.7, 1.6]) {
      for (const r of [0.7, -0.7]) { const x = mesh(new THREE.PlaneGeometry(0.6, 0.08), glow(0xb8462e, 0.7, false), false); x.rotation.set(-Math.PI / 2, 0, r); x.position.set(dx, 0.31, cz + SLAB.z); g.add(x); }
    }

    // Blade rig: two posts, a beam with gears, and the giant blade.
    for (const dz of [-1.5, 1.5]) {
      // The camera looks north, so the front post would hide the blade line: make it ghostly.
      const front = dz > 0;
      const post = cyl(0.22, 0.26, 4.6, front ? mat(0x8a8aa0, { transparent: true, opacity: 0.22 }) : stone, 8);
      post.position.set(SLAB.x, 2.3, cz + SLAB.z + dz * 1.13); if (front) { post.castShadow = false; (post.material as THREE.Material).depthWrite = false; } g.add(post);
      env.world.circle(SLAB.x, cz + SLAB.z + dz * 1.13, 0.3);
      const gear = new THREE.Group();
      const disc = cyl(0.55, 0.55, 0.14, brass, 12); disc.rotation.z = Math.PI / 2; gear.add(disc);
      for (let k = 0; k < 10; k++) { const tooth = box(0.16, 0.22, 0.12, brass); const a = (k / 10) * Math.PI * 2; tooth.position.set(0, Math.cos(a) * 0.6, Math.sin(a) * 0.6); tooth.rotation.x = a; gear.add(tooth); }
      gear.position.set(SLAB.x + 0.3, 4.6, cz + SLAB.z + dz * 1.13);
      g.add(gear); this.gears.push(gear);
    }
    const top = box(0.4, 0.4, 3.9, iron); top.position.set(SLAB.x, 4.75, cz + SLAB.z); g.add(top);
    this.blade = new THREE.Group();
    const bl = mesh(new THREE.BoxGeometry(0.08, 1.2, 2.3), steel);
    const back = box(0.18, 0.3, 2.4, iron); back.position.y = 0.6;
    this.blade.add(bl, back);
    this.blade.position.set(SLAB.x, 3.7, cz + SLAB.z);
    g.add(this.blade);
    this.sprites.push(floatingSymbol(env, 'cleaver', SLAB.x - 1.2, 4.2, cz + SLAB.z, 0.7));

    // The magic scale.
    const sx = 5.6, sz = cz - 5.2;
    const pole = cyl(0.09, 0.12, 2.6, brass, 8); pole.position.set(sx, 1.3, sz);
    const base = cyl(0.5, 0.6, 0.2, stone, 10); base.position.set(sx, 0.1, sz);
    g.add(pole, base);
    env.world.circle(sx, sz, 0.55);
    this.beam = new THREE.Group(); this.beam.position.set(sx, 2.6, sz);
    const bar = box(2.4, 0.08, 0.1, brass); this.beam.add(bar);
    for (const s of [-1, 1]) {
      const hang = new THREE.Group(); hang.position.x = s * 1.15;
      const rod = cyl(0.02, 0.02, 0.8, iron, 4); rod.position.y = -0.4; hang.add(rod);
      const pan = mesh(new THREE.CylinderGeometry(0.42, 0.3, 0.1, 14), new THREE.MeshStandardMaterial({ color: 0xc9a14a, metalness: 0.7, roughness: 0.3, emissive: 0x6dffa8, emissiveIntensity: 0 }));
      pan.position.y = -0.85; hang.add(pan);
      this.pans.push(pan);
      this.beam.add(hang);
    }
    g.add(this.beam);
    this.sprites.push(floatingSymbol(env, 'scale', sx, 3.6, sz, 0.8));

    this.interactables.push(
      { id: 'scale', label: 'MAGIC SCALE', x: sx - 1.1, z: sz + 1, r: 1.3, sym: 'scale', examine: 'A magic scale. Step on the slab and it weighs both sides of you. When it hangs perfectly LEVEL and glows green, the blade will cut you into two equal halves.' },
      {
        id: 'slab', label: 'CUTTING SLAB', x: SLAB.x, z: cz + SLAB.z, r: 0, sym: 'cleaver', verb: 'DROP THE BLADE', confirm: 'Drop the blade right here? You get ONE slice.',
        examine: 'The blade falls exactly on the glowing green line. Shuffle until the scale hangs level, then drop it.',
        inside: (x, z) => this.onSlab(x, z, cz),
      },
    );

    // Dressing: gear-works on the walls, rubble, crates.
    for (const [x, z] of [[-9.2, -4], [-9.2, 3], [9.2, 3]] as const) {
      const gr = new THREE.Group();
      const d = cyl(0.9, 0.9, 0.2, brass, 14); d.rotation.z = Math.PI / 2; gr.add(d);
      for (let k = 0; k < 12; k++) { const tooth = box(0.25, 0.3, 0.18, brass); const a = (k / 12) * Math.PI * 2; tooth.position.set(0, Math.cos(a) * 0.95, Math.sin(a) * 0.95); tooth.rotation.x = a; gr.add(tooth); }
      gr.position.set(x, 2.4, cz + z);
      g.add(gr); this.gears.push(gr);
    }
    prop(env, 'rubble_large', -6.5, 6.6, { scale: 0.5 });
    prop(env, 'box_large', 8.3, 6.2);
    prop(env, 'crates_stacked', -8.2, -6);
    this.emitters.push(env.particles.emitter(0, 0.4, cz, 3, (e) => ({ x: e.x + (Math.random() - 0.5) * 16, y: e.y, z: e.z + (Math.random() - 0.5) * 12, count: 1, color: 0x6dffa8, size: [0.06, 0.12], life: [2, 3.5], speed: [0.1, 0.3], dir: [0, 1, 0], spread: 0.6, additive: true })));
    env.room.accent = { x: 0, y: 3.5, z: cz + SLAB.z, color: 0x6dffa8, i: 14 };
  }

  enter(env: PuzzleEnv) {
    const l = env.audio.loop('gears', { x: SLAB.x, y: 4.5, z: env.room.cz + SLAB.z }, 0.25);
    if (l) this.loops.push(l);
  }

  leave() { this.loops.forEach((l) => l.stop(1)); this.emitters.forEach((e) => (e.active = false)); }

  speedMul(x: number, z: number) { return this.onSlab(x, z, this.cz) ? 0.4 : 1; }
  floorY(x: number, z: number) { return this.onSlab(x, z, this.cz) ? 0.3 : 0; }
  private cz = 0;

  update(dt: number, env: PuzzleEnv) {
    this.cz = env.room.cz;
    this.t += dt;
    bobSprites(this.sprites, this.t);
    this.gears.forEach((g, i) => (g.rotation.x += dt * this.gearSpeed * (i % 2 ? -1 : 1)));
    if (this.locked) return;
    const p = env.potato.position;
    const on = this.onSlab(p.x, p.z, env.room.cz);
    const off = p.x - SLAB.x;
    const target = on ? clamp(off * 0.45, -0.45, 0.45) : Math.sin(this.t * 0.8) * 0.06;
    this.tilt = damp(this.tilt, target, 6, dt);
    this.applyTilt();
    const level = on && Math.abs(off) < SLICE_TOLERANCE;
    this.pans.forEach((pn) => ((pn.material as THREE.MeshStandardMaterial).emissiveIntensity = damp((pn.material as THREE.MeshStandardMaterial).emissiveIntensity, level ? 1.2 : 0, 8, dt)));
    (this.line.material as THREE.MeshBasicMaterial).opacity = level ? 1 : 0.55 + Math.sin(this.t * 4) * 0.2;
  }

  private applyTilt() {
    this.beam.rotation.z = -this.tilt;
    this.beam.children.slice(1).forEach((h) => (h.rotation.z = this.tilt));
  }

  // Two clipped copies of the potato body, split at world x = cut.
  private makeHalves(env: PuzzleEnv, cut: number) {
    const p = env.potato;
    p.root.updateMatrixWorld(true);
    const src = p.bodyMesh;
    const halves: { g: THREE.Group; plane: THREE.Plane; side: number }[] = [];
    for (const side of [-1, 1]) {
      const plane = new THREE.Plane(new THREE.Vector3(side, 0, 0), -side * cut);
      const m = cloneMat(p.skin);
      m.clippingPlanes = [plane]; m.side = THREE.DoubleSide;
      const g = new THREE.Group();
      const body = new THREE.Mesh(src.geometry, m);
      src.getWorldPosition(body.position);
      src.getWorldQuaternion(body.quaternion);
      src.getWorldScale(body.scale);
      g.add(body);
      // Cream cap on the cut face (an ellipse sized to the cross-section).
      const d = cut - body.position.x;
      const k = Math.sqrt(Math.max(0.05, 1 - (d / 0.45) ** 2));
      const cap = new THREE.Mesh(new THREE.CircleGeometry(1, 18), new THREE.MeshStandardMaterial({ color: 0xf3e6b8, roughness: 0.7, side: THREE.DoubleSide }));
      cap.position.set(cut, body.position.y, body.position.z);
      cap.rotation.y = Math.PI / 2;
      cap.scale.set(0.4 * k, 0.56 * k, 1);
      g.add(cap);
      env.scene.add(g);
      halves.push({ g, plane, side });
    }
    return halves;
  }

  async commit(_it: Interactable, env: PuzzleEnv) {
    const cz = env.room.cz;
    const p = env.potato;
    this.locked = true;
    const off = p.position.x - SLAB.x;
    const good = Math.abs(off) < SLICE_TOLERANCE;
    p.faceTowards(p.position.x, cz + 5, true);
    env.focus(SLAB.x, cz + SLAB.z, 7.5);
    p.setExpression('determined');
    this.gearSpeed = 8;
    env.audio.play('gears', { pos: { x: SLAB.x, y: 4.5, z: cz + SLAB.z } });
    await env.wait(1.1);
    env.audio.play('blade', { pos: { x: SLAB.x, y: 2, z: cz + SLAB.z } });
    await env.tw.to(0.2, (k) => (this.blade.position.y = 3.7 - k * 2.75), ease.in);
    env.cam.shake(0.7);
    env.audio.play('chop', { pos: { x: SLAB.x, y: 1, z: cz + SLAB.z } });
    this.gearSpeed = 0.6;

    // Split.
    const halves = this.makeHalves(env, SLAB.x);
    p.root.visible = false;
    env.particles.emit(FX.sparkle(SLAB.x, 1, cz + SLAB.z, [0x6dffa8, 0xffffff], 30));
    await env.tw.to(0.25, (k) => (this.blade.position.y = 0.95 + k * 2.75));
    const spread = 0.45;
    await env.tw.to(0.35, (k) => halves.forEach((h) => {
      h.g.position.x = h.side * spread * k;
      h.plane.constant = -h.side * (SLAB.x + h.side * spread * k);
      h.g.rotation.z = good ? 0 : -h.side * 0.08 * k;
    }), ease.out);

    if (good) {
      await env.tw.to(0.5, (k) => { this.tilt = this.tilt * (1 - k); this.applyTilt(); });
      this.pans.forEach((pn) => ((pn.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.5));
      env.audio.play('success', { pos: { x: 5.6, y: 2, z: cz - 5.2 }, vol: 0.6 });
      env.ui.toast('PERFECTLY BALANCED!', 'good');
      await env.wait(0.6);
      env.audio.play('magic', { pos: { x: SLAB.x, y: 1, z: cz + SLAB.z } });
      for (let i = 0; i < 8; i++) { env.particles.emit(FX.sparkle(SLAB.x, 0.9, cz + SLAB.z, [0x45cfe5, 0x6dffa8, 0xffffff], 6)); await env.wait(0.05); }
      await env.tw.to(0.4, (k) => halves.forEach((h) => {
        h.g.position.x = h.side * spread * (1 - k);
        h.plane.constant = -h.side * (SLAB.x + h.side * spread * (1 - k));
      }), ease.in);
      env.audio.play('pop', { pos: { x: SLAB.x, y: 1, z: cz + SLAB.z } });
      halves.forEach((h) => env.scene.remove(h.g));
      p.root.visible = true;
      const before = p.state;
      p.setState('magical', 0.1);
      p.impulse(0.5);
      p.setExpression('happy');
      env.particles.emit(FX.sparkle(SLAB.x, 1, cz + SLAB.z, [0x45cfe5, 0xffffff], 40));
      await env.wait(0.7);
      p.setState(before === 'magical' ? 'raw' : before, 0.6);
      this.locked = false;
      await env.succeed('HALF AND HALF... AND WHOLE AGAIN!');
      return;
    }
    // Uneven: the scale slams down, the halves topple.
    this.tilt = Math.sign(off || 1) * 0.6;
    this.applyTilt();
    env.audio.play('clang', { pos: { x: 5.6, y: 2, z: cz - 5.2 } });
    env.audio.play('wrong');
    await env.tw.to(0.5, (k) => halves.forEach((h) => (h.g.rotation.z = -h.side * (0.08 + 1.1 * k))), ease.bounce);
    env.audio.play('thud', { pos: { x: SLAB.x, y: 0.5, z: cz + SLAB.z } });
    env.audio.play('squeakSad');
    await env.wait(0.6);
    env.fail('uneven', 'UNEVEN SLICE. THE SCALE IS NOT AMUSED.');
  }
}
