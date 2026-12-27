import * as THREE from 'three';
import { Batch, type Assets } from '../core/Assets';
import type { CollisionWorld } from '../systems/Collision';
import type { Particles } from '../systems/Particles';
import type { AudioManager } from '../audio/AudioManager';
import { ROOMS, roomZ, type RoomDef } from '../config/rooms';
import { Gate, torch, portal, at, type Torch } from './Kit';
import { cloneMat } from '../graphics/MaterialLibrary';
import type { IPuzzle } from '../puzzles/Puzzle';

// Builds one dungeon room shell from KayKit pieces: a 20×16 floor, walls, corner pillars,
// torches, banners, an exit gate on the north wall, an entrance gate on the south wall
// and (between rooms) a corridor with a regeneration portal.

export const HALF_W = 10;   // room spans x -10..10
export const HALF_D = 8;    // and z cz-8..cz+8

export interface Fade { obj: THREE.Object3D; x: number; z: number; mats: THREE.Material[]; op: number }

export interface Room {
  index: number;
  cz: number;
  def: RoomDef;
  group: THREE.Group;
  fadeables: Fade[];
  torches: Torch[];
  exit: Gate;
  entrance: Gate | null;
  portal: ReturnType<typeof portal> | null;
  puzzle: IPuzzle;
  cleared: boolean;
  actionUsed: boolean;
  accent?: { x: number; y: number; z: number; color: number; i: number };
}

export interface BuildEnv { assets: Assets; world: CollisionWorld; particles: Particles; audio: AudioManager; scene: THREE.Scene }

function fadeable(env: BuildEnv, name: string, x: number, z: number, rotY: number, parent: THREE.Object3D, list: Fade[]) {
  const o = env.assets.cloneFadeable(name);
  at(o, x, 0, z, rotY);
  parent.add(o);
  const mats: THREE.Material[] = [];
  o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) mats.push(m.material as THREE.Material); });
  list.push({ obj: o, x, z, mats, op: 1 });
}

export function buildRoom(env: BuildEnv, index: number, puzzle: IPuzzle): Room {
  const def = ROOMS[index];
  const th = def.theme;
  const cz = roomZ(index);
  const group = new THREE.Group();
  group.name = `room-${index}`;
  env.scene.add(group);
  const b = new Batch(env.assets);
  const fades: Fade[] = [];
  const W = env.world;
  const last = index === ROOMS.length - 1;

  // Floor.
  for (const x of [-8, -4, 0, 4, 8]) for (const z of [-6, -2, 2, 6]) {
    const k = (x * 7 + z * 3 + index * 5) % 11;
    const special = th.floor === 'floor_tile_large' && k === 0;
    const rocky = th.floor === 'floor_tile_large' && (k === 5 || k === -5);
    b.add(special ? 'floor_tile_big_grate' : rocky ? 'floor_tile_large_rocks' : th.floor, x, 0, cz + z, (((x + z) / 4) & 3) * Math.PI / 2);
  }
  // North wall with the exit opening in the middle.
  for (const x of [-8, -4, 4, 8]) b.add(Math.abs(x) === 4 && th.wall !== 'wall' ? th.wall : 'wall', x, 0, cz - HALF_D, 0);
  W.box(-HALF_W - 0.5, -2, cz - HALF_D - 0.5, cz - HALF_D + 0.5);
  W.box(2, HALF_W + 0.5, cz - HALF_D - 0.5, cz - HALF_D + 0.5);
  // Side walls.
  for (const z of [-6, -2, 2, 6]) {
    // Old, cracked stone here and there so the walls don't repeat perfectly.
    b.add(z === -2 && th.wall === 'wall_gated' ? 'wall_gated' : z === (index % 2 ? 6 : -6) ? 'wall_cracked' : 'wall', -HALF_W, 0, cz + z, Math.PI / 2);
    b.add(z === (index % 2 ? -2 : 2) ? 'wall_cracked' : 'wall', HALF_W, 0, cz + z, -Math.PI / 2);
  }
  W.box(-HALF_W - 0.5, -HALF_W + 0.5, cz - HALF_D, cz + HALF_D);
  W.box(HALF_W - 0.5, HALF_W + 0.5, cz - HALF_D, cz + HALF_D);
  // South wall: faded when the potato walks behind it.
  const south = index === 0 ? [-8, -4, 0, 4, 8] : [-8, -4, 4, 8];
  for (const x of south) fadeable(env, 'wall', x, cz + HALF_D, Math.PI, group, fades);
  if (index === 0) W.box(-HALF_W, HALF_W, cz + HALF_D - 0.5, cz + HALF_D + 0.5);
  else { W.box(-HALF_W, -2, cz + HALF_D - 0.5, cz + HALF_D + 0.5); W.box(2, HALF_W, cz + HALF_D - 0.5, cz + HALF_D + 0.5); }
  // Corner pillars.
  b.add('pillar', -HALF_W, 0, cz - HALF_D); b.add('pillar', HALF_W, 0, cz - HALF_D);
  fadeable(env, 'pillar', -HALF_W, cz + HALF_D, 0, group, fades);
  fadeable(env, 'pillar', HALF_W, cz + HALF_D, 0, group, fades);

  // Corridor to the next room (or the outside world after the last room).
  if (!last) {
    b.add(th.floor === 'floor_wood_large' ? 'floor_tile_large' : th.floor, 0, 0, cz - 10);
    b.add('wall', -2.5, 0, cz - 10, Math.PI / 2);
    b.add('wall', 2.5, 0, cz - 10, -Math.PI / 2);
    W.box(-3, -2, cz - 12, cz - 8);
    W.box(2, 3, cz - 12, cz - 8);
  } else {
    // Beyond the great doors: a short bright path to freedom.
    for (const z of [-10, -14]) b.add('floor_tile_large', 0, 0, cz + z);
    for (const z of [-10, -14]) { b.add('wall', -2.5, 0, cz + z, Math.PI / 2); b.add('wall', 2.5, 0, cz + z, -Math.PI / 2); }
    W.box(-3, -2, cz - 16, cz - 8); W.box(2, 3, cz - 16, cz - 8);
  }

  // Banners.
  for (const x of [-3.7, 3.7]) b.add(th.banner, x, 0, cz - HALF_D + 0.05, 0);

  group.add(b.build());

  // Torches: two on the north wall, one on each side wall.
  const torches: Torch[] = [
    torch(env.assets, env.particles, -6, 2.3, cz - HALF_D + 0.5, 0, group),
    torch(env.assets, env.particles, 6, 2.3, cz - HALF_D + 0.5, 0, group),
    torch(env.assets, env.particles, -HALF_W + 0.5, 2.3, cz + 1, Math.PI / 2, group),
    torch(env.assets, env.particles, HALF_W - 0.5, 2.3, cz + 1, -Math.PI / 2, group),
  ];

  const exit = new Gate(last ? 'doors' : 'portcullis', 0, cz - HALF_D, W, env.audio);
  group.add(exit.group);
  let entrance: Gate | null = null;
  if (index > 0) {
    entrance = new Gate('portcullis', 0, cz + HALF_D, W, env.audio);
    entrance.setInstant(true);
    group.add(entrance.group);
    // The entrance arch sits between the camera and the potato: let it fade too.
    entrance.group.traverse((c) => {
      const m = c as THREE.Mesh;
      if (m.isMesh) { m.material = cloneMat(m.material as THREE.Material); }
    });
    const mats: THREE.Material[] = [];
    entrance.group.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) mats.push(m.material as THREE.Material); });
    fades.push({ obj: entrance.group, x: 0, z: cz + HALF_D, mats, op: 1 });
  }
  const p = index >= 1 && !last ? portal(env.particles, 0, cz - 10, group) : null;

  const room: Room = { index, cz, def, group, fadeables: fades, torches, exit, entrance, portal: p, puzzle, cleared: false, actionUsed: false };
  return room;
}
