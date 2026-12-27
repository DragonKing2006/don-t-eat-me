import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Q } from './QualityManager';
import { pbr, surface } from './MaterialLibrary';
import { displaceGeometry, rng, sampleGround, TILE_TOP } from './NoiseDisplacement';

// Set dressing: thousands of small things along the wall bases, drawn as one InstancedMesh per kind and per 16 m
// chunk. Placement is seeded, low and hugging the walls, so it never blocks a path, hides a clue or suggests a
// collision that is not there.

export interface Edge { x: number; z: number; nx: number; nz: number; len: number }   // a stretch of wall base, normal into the room
export type Mix = 'prison' | 'kitchen' | 'crypt' | 'horror';
type Item = 'pebble' | 'rock' | 'brick' | 'bone' | 'plank' | 'mushroom' | 'grass' | 'candle' | 'link' | 'shard' | 'peel';

const ico = (r: number, d: number) => new THREE.IcosahedronGeometry(r, d);
const at = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => g.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
const plain = (g: THREE.BufferGeometry) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; };
const join = (...gs: THREE.BufferGeometry[]) => mergeGeometries(gs.map(plain));

const MAKE: Record<Item, () => [THREE.BufferGeometry, THREE.Material]> = {
  pebble: () => [displaceGeometry(ico(0.07, 1).scale(1, 0.65, 1), { seed: 3, amp: 0.05, freq: 9 }), pbr('rock')],
  rock: () => [displaceGeometry(ico(0.2, 3).scale(1.15, 0.8, 1), { seed: 11, amp: 0.17, freq: 3.4, octaves: 5, ridged: true }), pbr('rock')],
  brick: () => [displaceGeometry(new THREE.BoxGeometry(0.3, 0.13, 0.15, 4, 2, 2), { seed: 5, amp: 0.035, freq: 7 }), pbr('crackedBrick')],
  bone: () => [join(new THREE.CapsuleGeometry(0.018, 0.2, 2, 5).rotateZ(Math.PI / 2), at(ico(0.03, 0), 0.11, 0.012, 0.014), at(ico(0.03, 0), 0.11, 0, -0.016), at(ico(0.03, 0), -0.11, 0.01, 0.015), at(ico(0.03, 0), -0.11, 0, -0.014)), pbr('bone')],
  plank: () => [displaceGeometry(new THREE.BoxGeometry(0.62, 0.035, 0.11, 6, 1, 2), { seed: 8, amp: 0.02, freq: 8 }), pbr('rottenWood')],
  mushroom: () => [join(new THREE.CylinderGeometry(0.016, 0.022, 0.1, 5).translate(0, 0.05, 0), new THREE.SphereGeometry(0.055, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.09, 0), new THREE.CylinderGeometry(0.01, 0.013, 0.06, 5).translate(0.06, 0.03, 0.02), new THREE.SphereGeometry(0.032, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2).translate(0.06, 0.055, 0.02)), glowCap()],
  grass: () => { const b: THREE.BufferGeometry[] = []; for (let i = 0; i < 6; i++) b.push(at(new THREE.ConeGeometry(0.011, 0.13 + (i % 3) * 0.04, 3).translate(0, 0.07, 0), 0, 0, 0, 0.3 + (i % 2) * 0.2, i * 1.05)); return [join(...b), pbr('moss')]; },
  candle: () => [join(new THREE.CylinderGeometry(0.035, 0.045, 0.12, 7).translate(0, 0.06, 0), new THREE.CylinderGeometry(0.06, 0.07, 0.012, 8).translate(0, 0.006, 0), new THREE.CylinderGeometry(0.03, 0.036, 0.07, 7).translate(0.08, 0.035, 0.02)), pbr('bone')],
  link: () => { const b: THREE.BufferGeometry[] = []; for (let i = 0; i < 5; i++) b.push(at(new THREE.TorusGeometry(0.04, 0.012, 4, 7), i * 0.058, 0.02, Math.sin(i * 1.3) * 0.03, Math.PI / 2 + (i % 2) * 0.8, 0)); return [join(...b), pbr('ancientChain')]; },
  shard: () => [displaceGeometry(new THREE.TetrahedronGeometry(0.06, 1).scale(1, 0.35, 1), { seed: 14, amp: 0.03, freq: 12 }), pbr('ceramic')],
  peel: () => [new THREE.TorusGeometry(0.05, 0.014, 3, 9, 4.4).scale(1, 1, 1.8).rotateX(Math.PI / 2), pbr('woodInside')],
};
let cap: THREE.Material | null = null;
function glowCap() {
  if (!cap) { cap = surface(new THREE.MeshStandardMaterial({ color: 0x6f8f8a, roughness: 0.6, emissive: 0x2fd0b0, emissiveIntensity: 0.35 }), { kind: 'ceramic', local: true }); cap.userData.keep = true; }
  return cap;
}

const MIXES: Record<Mix, [Item, number][]> = {   // items per metre of wall
  prison: [['pebble', 1.5], ['rock', 0.22], ['brick', 0.3], ['bone', 0.22], ['grass', 0.8], ['link', 0.12], ['mushroom', 0.12]],
  kitchen: [['pebble', 0.5], ['shard', 0.5], ['peel', 0.6], ['plank', 0.22], ['brick', 0.12], ['candle', 0.12], ['bone', 0.1]],
  crypt: [['pebble', 1.4], ['rock', 0.3], ['bone', 0.5], ['mushroom', 0.6], ['candle', 0.25], ['grass', 0.5]],
  horror: [['pebble', 1.3], ['rock', 0.25], ['bone', 0.45], ['brick', 0.3], ['plank', 0.25], ['shard', 0.3], ['link', 0.2], ['mushroom', 0.25]],
};
const CHUNK = 16;
const geos = new Map<Item, [THREE.BufferGeometry, THREE.Material]>();
const get = (i: Item) => { let g = geos.get(i); if (!g) { g = MAKE[i](); g[0].userData.keep = true; g[0].computeBoundingSphere(); geos.set(i, g); } return g; };

export class InstanceManager {
  readonly group = new THREE.Group();
  private chunks: { mesh: THREE.InstancedMesh; x: number; z: number; far: number }[] = [];
  count = 0;

  scatter(edges: Edge[], mix: Mix, seed: number, avoid: { x: number; z: number; r: number }[] = []) {
    const r = rng(seed), bins = new Map<string, THREE.Matrix4[]>(), q = new THREE.Quaternion(), e = new THREE.Euler(), m = new THREE.Matrix4();
    for (const ed of edges) for (const [item, per] of MIXES[mix]) {
      let n = per * ed.len * Q.p.density; n = Math.floor(n) + (r() < n % 1 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const along = (r() - 0.5) * ed.len, off = 0.05 + r() * r() * (item === 'pebble' ? 0.7 : 0.3), yaw = r() * Math.PI * 2, s = 0.7 + r() * 0.7, tilt = (r() - 0.5) * (item === 'rock' || item === 'pebble' ? 1.5 : 0.16);
        const x = ed.x + ed.nx * off - ed.nz * along, z = ed.z + ed.nz * off + ed.nx * along;
        if (avoid.some((a) => Math.hypot(a.x - x, a.z - z) < a.r)) continue;
        const lift = item === 'brick' ? 0.05 : item === 'rock' ? 0.05 : item === 'plank' ? 0.02 : item === 'pebble' ? 0.02 : 0;
        m.compose(new THREE.Vector3(x, TILE_TOP + sampleGround(x, z) + lift, z), q.setFromEuler(e.set(tilt, yaw, tilt * 0.6)), new THREE.Vector3(s, s, s));
        const key = `${item}|${Math.floor(x / CHUNK)}|${Math.floor(z / CHUNK)}`;
        if (!bins.has(key)) bins.set(key, []);
        bins.get(key)!.push(m.clone());
      }
    }
    for (const [key, list] of bins) {
      const [item, cx, cz] = key.split('|'), [geo, mat] = get(item as Item), im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((t, i) => im.setMatrixAt(i, t));
      im.receiveShadow = true; im.castShadow = item === 'rock' || item === 'brick'; im.computeBoundingSphere();
      this.group.add(im); this.count += list.length;
      this.chunks.push({ mesh: im, x: (+cx + 0.5) * CHUNK, z: (+cz + 0.5) * CHUNK, far: item === 'rock' || item === 'brick' || item === 'plank' ? 40 : 24 });
    }
  }

  // Level of detail: tiny things drop out with distance; frustum culling per chunk is automatic.
  update(focus: THREE.Vector3) { for (const c of this.chunks) c.mesh.visible = Math.hypot(c.x - focus.x, c.z - focus.z) < c.far; }
  dispose() { this.chunks.forEach((c) => c.mesh.dispose()); this.chunks = []; this.group.removeFromParent(); }
}
