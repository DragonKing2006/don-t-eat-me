import * as THREE from 'three';
import { at, textPlaque, mat, box, cyl, ball, symbolPlaque, symbolSprite, type Sym } from '../levels/Kit';
import { FX } from '../systems/Particles';
import type { Interactable, PuzzleEnv, FailKind } from './Puzzle';
import type { Room } from '../levels/RoomBuilder';

// Helpers shared by the six puzzle rooms.

// Places a KayKit prop at room-local z and gives it a box collider from its real bounds.
export function prop(env: PuzzleEnv, name: string, x: number, zl: number, o: { rot?: number; y?: number; scale?: number; solid?: boolean; pad?: number } = {}) {
  const obj = env.assets.clone(name);
  at(obj, x, o.y ?? 0, env.room.cz + zl, o.rot ?? 0);
  if (o.scale) obj.scale.setScalar(o.scale);
  env.room.group.add(obj);
  if (o.solid !== false) {
    obj.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(obj);
    const p = o.pad ?? 0;
    env.world.box(bb.min.x - p, bb.max.x + p, bb.min.z - p, bb.max.z + p);
  }
  return obj;
}

// The riddle carved into the north wall, plus a free "examine" spot in front of it.
export function riddleStone(env: PuzzleEnv): Interactable {
  const room = env.room;
  const p = textPlaque(room.def.riddle, 3.1, 1.5);
  p.position.set(-8.1, 2.55, room.cz - 7.44);
  room.group.add(p);
  return { id: 'riddle', label: 'RIDDLE STONE', x: -7.8, z: room.cz - 6.2, r: 1.9, examine: `Carved into the stone: "${room.def.riddle}"`, sym: 'rune' };
}

export function floatingSymbol(env: PuzzleEnv, sym: Sym, x: number, y: number, z: number, size = 0.9) {
  const s = symbolSprite(sym, size);
  s.position.set(x, y, z);
  s.userData.baseY = y;
  env.room.group.add(s);
  return s;
}

export function bobSprites(sprites: THREE.Object3D[], t: number) {
  sprites.forEach((s, i) => (s.position.y = s.userData.baseY + Math.sin(t * 2 + i) * 0.08));
}

// A stone block with a symbol plaque on its front (+z) face.
export function plinth(sym: Sym, w = 1.2, h = 0.8, d = 0.9) {
  const g = new THREE.Group();
  const b = box(w, h, d, mat(0x4b4960));
  b.position.y = h / 2;
  const p = symbolPlaque(sym, Math.min(w, h) * 0.78);
  p.position.set(0, h / 2, d / 2 + 0.01);
  g.add(b, p);
  return g;
}

export function lever(sym: Sym) {
  const g = plinth(sym);
  const slot = box(0.22, 0.05, 0.7, mat(0x14141f));
  slot.position.y = 0.81;
  const pivot = new THREE.Group();
  pivot.position.set(0, 0.8, 0);
  pivot.rotation.x = -0.65;
  const rod = cyl(0.06, 0.06, 1.1, mat(0x2b2b33, { metal: 0.6, rough: 0.4 }), 6);
  rod.position.y = 0.55;
  const knob = ball(0.15, mat(0xb8462e, { rough: 0.4 }));
  knob.position.y = 1.12;
  pivot.add(rod, knob);
  g.add(slot, pivot);
  return { group: g, pivot };
}

// ---------- shared failure animations ----------
export async function burnUp(env: PuzzleEnv, msg: string, kind: FailKind = 'burn') {
  const p = env.potato;
  const { x, z } = p.position;
  env.audio.play('flameBurst', { pos: { x, y: 1, z } });
  env.cam.shake(0.6);
  p.setExpression('shock'); p.pose = 'fear';
  env.audio.play('squeakScared');
  for (let i = 0; i < 14; i++) {
    env.particles.emit({ ...FX.flame(x, 0.2, z, 1.6), count: 10, jitter: 0.5, speed: [2, 4] });
    if (i === 6) { p.setState('burnt', 0.5); env.audio.play('burn', { pos: { x, y: 1, z } }); }
    await env.wait(0.06);
  }
  for (let i = 0; i < 6; i++) env.particles.emit({ ...FX.smoke(x, 1.2, z, 0x222026), count: 4, jitter: 0.4 });
  p.setExpression('dead'); p.pose = 'faint';
  env.audio.play('squeakSad');
  env.fail(kind, msg);
}

export async function faint(env: PuzzleEnv, kind: FailKind, msg: string) {
  env.potato.setExpression('dead');
  env.potato.pose = 'faint';
  env.audio.play('squeakSad');
  env.audio.play('thud', { pos: { x: env.potato.position.x, y: 0.5, z: env.potato.position.z } });
  env.fail(kind, msg);
}

export function roomOf(env: PuzzleEnv): Room { return env.room; }
