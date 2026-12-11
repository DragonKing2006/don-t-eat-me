import * as THREE from 'three';
import type { IPuzzle, Interactable, PuzzleEnv } from './Puzzle';
import { prop, riddleStone, floatingSymbol, bobSprites } from './common';
import { mat, box, cyl, ball, mesh, between, symbolPlaque, type Sym } from '../levels/Kit';
import { FX, type Emitter } from '../systems/Particles';
import { ease } from '../utils/tween';
import type { LoopHandle } from '../audio/AudioManager';

// Room 4 — The Golden Bath. Three tanks feed one cauldron. The riddle rules out water;
// the recipe names OLIVE oil and warns that the GOLDEN-looking nightshade brew is poison.
// Colour alone misleads on purpose: the symbols carry the answer.

interface Tank { id: 'water' | 'oil' | 'poison'; sym: Sym; z: number; liquid: number; opacity: number; label: string; text: string; wheel?: THREE.Object3D }

const TANKS: Tank[] = [
  { id: 'water', sym: 'wave', z: -5, liquid: 0x4aa8e0, opacity: 0.55, label: 'WAVE VALVE', text: 'A tank marked with WAVES. Clear, cold water. Good for boiling... things.' },
  { id: 'poison', sym: 'berry', z: -1.4, liquid: 0xffb000, opacity: 0.85, label: 'BERRY VALVE', text: 'A tank marked with DARK BERRIES. The liquid shimmers a gorgeous GOLD. Several dead flies float in it.' },
  { id: 'oil', sym: 'olive', z: 2.2, liquid: 0xd8d07a, opacity: 0.7, label: 'OLIVE VALVE', text: 'A tank marked with an OLIVE BRANCH. Pale, slick and fragrant. Smells like pressed fruit.' },
];
const CX = -1.5, CZ = -2.2; // cauldron, room-local

export class FryPuzzle implements IPuzzle {
  interactables: Interactable[] = [];
  private sprites: THREE.Object3D[] = [];
  private surface!: THREE.Mesh;
  private stream!: THREE.Mesh;
  private emitters: Emitter[] = [];
  private loops: LoopHandle[] = [];
  private steam: Emitter | null = null;
  private t = 0;

  build(env: PuzzleEnv) {
    const cz = env.room.cz, g = env.room.group;
    const iron = mat(0x2b2b33, { metal: 0.6, rough: 0.45 }), copper = mat(0xb86b3a, { metal: 0.7, rough: 0.35 }), stone = mat(0x4b4960);
    this.interactables.push(riddleStone(env));

    // Cauldron on a stone ring with a fire under it.
    const pts = [[0, 0], [0.9, 0.05], [1.3, 0.5], [1.4, 1.0], [1.3, 1.45], [1.38, 1.55]].map(([x, y]) => new THREE.Vector2(x, y));
    const pot = mesh(new THREE.LatheGeometry(pts, 18), iron);
    (pot.material as THREE.Material).side = THREE.DoubleSide;
    pot.position.set(CX, 0.35, cz + CZ);
    const ring = mesh(new THREE.TorusGeometry(1.25, 0.25, 6, 14), stone); ring.rotation.x = Math.PI / 2; ring.position.set(CX, 0.2, cz + CZ);
    g.add(pot, ring);
    this.surface = mesh(new THREE.CircleGeometry(1.28, 20), new THREE.MeshStandardMaterial({ color: 0x14141f, roughness: 0.2, transparent: true, opacity: 0 }), false);
    this.surface.rotation.x = -Math.PI / 2; this.surface.position.set(CX, 0.6, cz + CZ);
    g.add(this.surface);
    env.world.circle(CX, cz + CZ, 1.55);
    this.emitters.push(env.particles.emitter(CX, 0.25, cz + CZ, 16, (e) => {
      const a = Math.random() * Math.PI * 2;
      return FX.flame(e.x + Math.cos(a) * 1.3, e.y, e.z + Math.sin(a) * 1.3, 0.7);
    }));

    // Lectern with the chef's recipe (the key clue).
    const lect = box(0.5, 1.1, 0.5, mat(0x5a3a22)); lect.position.set(-6.5, 0.55, cz + 2.4);
    const top = box(1, 0.08, 0.7, mat(0x5a3a22)); top.position.set(-6.5, 1.15, cz + 2.4); top.rotation.x = 0.4;
    const book = box(0.9, 0.06, 0.6, mat(0xf4e9d4)); book.position.set(-6.5, 1.22, cz + 2.38); book.rotation.x = 0.4;
    g.add(lect, top, book);
    env.world.rect(-6.5, cz + 2.4, 1, 0.8);
    this.sprites.push(floatingSymbol(env, 'olive', -6.5, 2.4, cz + 2.4, 0.7));
    this.interactables.push({
      id: 'recipe', label: "CHEF'S RECIPE BOOK", x: -6.5, z: cz + 3.4, r: 1.3, sym: 'olive',
      examine: '"THE GOLDEN BATH: fill the cauldron ONLY with what is pressed from the OLIVE. Never the nightshade brew, however golden it glitters. Never plain water: that only makes soup."',
    });

    // Tanks along the east wall, pipes to the cauldron, valves on posts.
    TANKS.forEach((T) => {
      const z = cz + T.z;
      const tankBase = cyl(0.95, 1, 0.3, stone, 12); tankBase.position.set(7.9, 0.15, z);
      const glass = mesh(new THREE.CylinderGeometry(0.85, 0.85, 2.4, 14, 1, true), new THREE.MeshStandardMaterial({ color: 0xc8e6ff, transparent: true, opacity: 0.22, roughness: 0.1, side: THREE.DoubleSide }), false);
      glass.position.set(7.9, 1.5, z);
      const liquid = mesh(new THREE.CylinderGeometry(0.78, 0.78, 1.9, 14), new THREE.MeshStandardMaterial({ color: T.liquid, transparent: true, opacity: T.opacity, roughness: 0.15, emissive: T.liquid, emissiveIntensity: T.id === 'poison' ? 0.45 : 0.15 }), false);
      liquid.position.set(7.9, 1.25, z);
      const cap = cyl(0.9, 0.9, 0.2, copper, 12); cap.position.set(7.9, 2.8, z);
      g.add(tankBase, glass, liquid, cap);
      env.world.circle(7.9, z, 1);
      if (T.id === 'poison') {
        for (let i = 0; i < 6; i++) { const fly = ball(0.05, mat(0x111111), 5); fly.position.set(7.9 + (Math.random() - 0.5) * 1.1, 2.1 + Math.random() * 0.1, z + (Math.random() - 0.5) * 1.1); g.add(fly); }
        this.emitters.push(env.particles.emitter(7.9, 1, z, 3, (e) => ({ x: e.x + (Math.random() - 0.5), y: e.y, z: e.z + (Math.random() - 0.5), count: 1, color: 0x9a40d0, size: [0.08, 0.16], life: [1, 1.6], speed: [0.3, 0.6], dir: [0, 1, 0], spread: 0.1, additive: true })));
      }
      // Pipe: tank top -> above the cauldron.
      const a = new THREE.Vector3(7.9, 2.95, z), b = new THREE.Vector3(3, 2.95, z), c = new THREE.Vector3(CX + 0.6, 2.95, cz + CZ);
      g.add(between(a, b, 0.11, copper), between(b, c, 0.11, copper));
      // Valve post.
      const vx = 5.4;
      const post = cyl(0.12, 0.12, 1.8, copper, 8); post.position.set(vx, 2.05, z);
      const stand = cyl(0.18, 0.22, 1.05, iron, 8); stand.position.set(vx, 0.52, z);
      const wheel = new THREE.Group(); wheel.position.set(vx, 1.15, z);
      const rim = mesh(new THREE.TorusGeometry(0.34, 0.05, 6, 14), mat(0xb8462e, { rough: 0.4 })); rim.rotation.x = Math.PI / 2;
      wheel.add(rim);
      for (let k = 0; k < 2; k++) { const sp = box(0.68, 0.04, 0.05, iron); sp.rotation.y = k * Math.PI / 2; wheel.add(sp); }
      const plaque = symbolPlaque(T.sym, 0.5); plaque.position.set(vx, 0.62, z + 0.25);
      g.add(post, stand, wheel, plaque);
      T.wheel = wheel;
      env.world.circle(vx, z, 0.3);
      this.sprites.push(floatingSymbol(env, T.sym, vx, 3.6, z, 0.85));
      this.interactables.push({ id: T.id, label: T.label, x: vx - 1, z, r: 1.2, sym: T.sym, examine: T.text, verb: 'TURN VALVE', confirm: `Open the ${T.label}?` });
    });
    // Spout above the cauldron and the (hidden) pour stream.
    const spout = cyl(0.14, 0.1, 0.5, copper, 8); spout.position.set(CX + 0.6, 2.7, cz + CZ); g.add(spout);
    this.stream = mesh(new THREE.CylinderGeometry(0.09, 0.12, 1, 8), new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 }), false);
    this.stream.visible = false;
    g.add(this.stream);

    // Kitchen clutter.
    prop(env, 'shelves', -9.1, -1, { rot: Math.PI / 2, solid: false });
    prop(env, 'bottle_A_brown', -9.3, -1.5, { y: 1.55, solid: false });
    prop(env, 'bottle_A_green', -9.3, -0.4, { y: 1.55, solid: false });
    prop(env, 'pot_large', -8, 6, { solid: true });
    prop(env, 'stew_pot', -6.8, 6.4, { solid: false });
    prop(env, 'pan_A', 2.8, 6.2, { rot: 0.6, solid: false });
    prop(env, 'table_medium', -8.4, -5.5);
    prop(env, 'jar_B_medium', -8.6, -5.8, { y: 1, solid: false });
    prop(env, 'jar_C_small', -8.0, -5.2, { y: 1, solid: false });
    env.room.accent = { x: CX, y: 3, z: cz + CZ, color: 0xffd485, i: 14 };
  }

  enter(env: PuzzleEnv) {
    const cz = env.room.cz;
    const l = env.audio.loop('fire', { x: CX, y: 0.3, z: cz + CZ }, 0.5);
    if (l) this.loops.push(l);
  }

  leave() {
    this.loops.forEach((l) => l.stop(1));
    this.emitters.forEach((e) => (e.rate *= 0.3));
    if (this.steam) this.steam.rate = 2;
  }

  update(dt: number) {
    this.t += dt;
    bobSprites(this.sprites, this.t);
  }

  async commit(it: Interactable, env: PuzzleEnv) {
    const cz = env.room.cz;
    const T = TANKS.find((x) => x.id === it.id)!;
    const z = cz + T.z;
    const p = env.potato;
    await env.moveTo(4.4, z);
    p.faceTowards(5.4, z, true);
    p.setExpression('determined');
    env.audio.play('valve', { pos: { x: 5.4, y: 1, z } });
    await env.tw.to(0.6, (k) => (T.wheel!.rotation.y = k * Math.PI * 2), ease.inOut);
    env.audio.play('chain', { pos: { x: 3, y: 3, z }, vol: 0.4 });

    // Pour into the cauldron.
    env.focus(CX + 1, cz + CZ, 9);
    const col = new THREE.Color(T.liquid);
    (this.stream.material as THREE.MeshStandardMaterial).color.copy(col);
    (this.surface.material as THREE.MeshStandardMaterial).color.copy(col);
    (this.surface.material as THREE.MeshStandardMaterial).emissive.copy(col).multiplyScalar(T.id === 'water' ? 0.1 : 0.35);
    this.stream.visible = true;
    this.stream.position.set(CX + 0.6, 1.7, cz + CZ);
    this.stream.scale.y = 1.6;
    env.audio.play('pour', { pos: { x: CX, y: 1, z: cz + CZ } });
    const sm = this.surface.material as THREE.MeshStandardMaterial;
    await env.tw.to(1.6, (k) => { this.surface.position.y = 0.6 + k * 0.95; sm.opacity = Math.min(0.9, k * 3); });
    this.stream.visible = false;
    const bubbleColor = T.id === 'poison' ? 0xb050ff : T.id === 'oil' ? 0xffe08a : 0xd8f0ff;
    this.emitters.push(env.particles.emitter(CX, 1.6, cz + CZ, 10, (e) => ({ x: e.x + (Math.random() - 0.5) * 2, y: e.y, z: e.z + (Math.random() - 0.5) * 2, count: 1, color: bubbleColor, size: [0.12, 0.25], life: [0.3, 0.6], speed: [0.3, 0.8], dir: [0, 1, 0], spread: 0.2, additive: true })));
    this.steam = env.particles.emitter(CX, 1.8, cz + CZ, 6, (e) => FX.steam(e.x, e.y, e.z));
    this.emitters.push(this.steam);
    const bub = env.audio.loop('bubble', { x: CX, y: 1, z: cz + CZ }, 0.7);
    if (bub) this.loops.push(bub);

    // Hop into the bath.
    await env.moveTo(CX + 1.9, cz + CZ + 0.4);
    p.faceTowards(CX, cz + CZ, true);
    const sx = p.position.x, sz = p.position.z;
    await env.tw.to(0.55, (k) => {
      p.position.x = sx + (CX - sx) * k; p.position.z = sz + (cz + CZ - sz) * k;
      p.hop = Math.sin(k * Math.PI) * 1.6 + k * 0.6;
    });
    env.audio.play('splash', { pos: { x: CX, y: 1.5, z: cz + CZ } });
    env.particles.emit({ x: CX, y: 1.6, z: cz + CZ, count: 30, color: bubbleColor, size: [0.12, 0.25], life: [0.4, 0.8], speed: [2, 4], dir: [0, 1, 0], spread: 0.6, gravity: 9, additive: true });
    p.impulse(0.5);

    if (T.id === 'oil') {
      env.audio.play('fry', { pos: { x: CX, y: 1.5, z: cz + CZ } });
      const siz = env.audio.loop('sizzle', { x: CX, y: 1.5, z: cz + CZ }, 0.6);
      for (let i = 0; i < 10; i++) {
        env.particles.emit(FX.sparkle(CX, 1.8, cz + CZ, [0xffd485, 0xffc23d, 0xffffff], 8));
        if (i === 4) p.setState('fried', 0.9);
        p.hop = 0.6 + Math.sin(i * 1.4) * 0.12;
        await env.wait(0.12);
      }
      siz?.stop(0.8);
      env.audio.play('magic', { pos: { x: CX, y: 1.5, z: cz + CZ } });
      p.setExpression('happy');
      const ex = CX + 2.2, ez = cz + CZ + 1.2;
      await env.tw.to(0.55, (k) => {
        p.position.x = CX + (ex - CX) * k; p.position.z = cz + CZ + (ez - cz - CZ) * k;
        p.hop = 0.6 * (1 - k) + Math.sin(k * Math.PI) * 1.4;
      });
      p.hop = 0;
      await env.succeed('GOLDEN AND CRISPY!');
      return;
    }
    if (T.id === 'water') {
      env.audio.play('bubbles', { pos: { x: CX, y: 1.5, z: cz + CZ } });
      for (let i = 0; i < 8; i++) { p.hop = 0.55 + Math.sin(i) * 0.1; if (i === 3) p.setState('boiled', 1); await env.wait(0.15); }
      p.setExpression('sad');
      env.audio.play('squeakSad');
      await env.wait(0.6);
      env.fail('boil', 'BOILED. MASHED POTATOES INCOMING.');
      return;
    }
    // Poison.
    p.setState('poisoned', 0.8);
    env.audio.play('bubbles', { pos: { x: CX, y: 1.5, z: cz + CZ } });
    env.particles.emit({ x: CX, y: 1.8, z: cz + CZ, count: 40, color: [0x9a40d0, 0x60ff60], size: [0.2, 0.4], life: [0.6, 1.2], speed: [1, 2.5], dir: [0, 1, 0], spread: 0.5, additive: true });
    await env.wait(0.6);
    p.setExpression('dead');
    p.pose = 'faint';
    env.audio.play('squeakSad');
    await env.wait(0.5);
    env.fail('poison', 'POISONED BY PRETTY GOLD.');
  }
}
