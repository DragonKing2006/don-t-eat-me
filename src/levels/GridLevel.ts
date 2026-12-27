import * as THREE from 'three';
import { Grid, CELL } from '../shared/grid.ts';
import { CollisionWorld } from '../systems/Collision';
import { Batch, disposeTree, type Assets } from '../core/Assets';
import { FX, type Particles, type Emitter } from '../systems/Particles';
import type { AudioManager } from '../audio/AudioManager';
import { torch, mat, box, mesh, glow, Gate } from './Kit';
import { Q } from '../graphics/QualityManager';
import { SceneFX, type Mood } from '../graphics/SceneFX';
import type { Edge } from '../graphics/InstanceManager';
import type { Rect } from '../graphics/Water';

// Builds a playable 3D level from a grid map (online maps and horror rooms) out of KayKit models,
// plus a small pool of point lights that follows the player so big maps stay fast.

export interface Theme {
  floor: string; floor2: string; big: string[]; deco: string[];
  bg: number; fog: [number, number]; ambient: [number, number]; hemi: [number, number, number]; key: number;
  torch: number; accent: number; torchPower?: number;
}

export const THEMES: Record<string, Theme> = {
  prison: { floor: 'floor_tile_large', floor2: 'floor_tile_small_decorated', big: ['crates_stacked', 'barrel_large', 'box_large', 'keg', 'barrel_small_stack'], deco: ['candle_melted', 'skull', 'bone_A', 'bottle_A_green', 'ribcage'], bg: 0x0e1220, fog: [20, 46], ambient: [0x2a3858, 0.85], hemi: [0x6f8fd8, 0x141824, 0.5], key: 0.5, torch: 0xffa45c, accent: 0x9fd8ff },
  kitchen: { floor: 'floor_wood_large', floor2: 'floor_tile_large', big: ['crates_stacked', 'barrel_large', 'keg_decorated', 'barrel_small_stack', 'box_stacked'], deco: ['pot_A', 'jar_A_large', 'crate_tomatoes', 'plate_stack', 'bowl', 'food_stew'], bg: 0x1a120c, fog: [22, 50], ambient: [0x5a3a22, 0.95], hemi: [0xffd9a8, 0x2a1c12, 0.55], key: 0.6, torch: 0xffb060, accent: 0xffd485 },
  crypt: { floor: 'floor_tile_large', floor2: 'floor_tile_small_decorated', big: ['pillar_decorated', 'pillar', 'rubble_large'], deco: ['skull_candle', 'candle_triple', 'bone_B', 'skull', 'lantern_standing'], bg: 0x120a1c, fog: [18, 42], ambient: [0x3a2450, 0.9], hemi: [0xb080ff, 0x0a1a12, 0.5], key: 0.45, torch: 0x7affd0, accent: 0x45cfe5 },
  h_cell: { floor: 'floor_tile_large', floor2: 'floor_tile_small_decorated', big: ['barrel_large', 'crates_stacked', 'box_large'], deco: ['bone_A', 'skull', 'candle_melted'], bg: 0x05070c, fog: [9, 30], ambient: [0x2a3858, 1.0], hemi: [0x6a7aa8, 0x101420, 0.6], key: 0.3, torch: 0xff9a50, accent: 0x9fd8ff },
  h_kitchen: { floor: 'floor_wood_large', floor2: 'floor_tile_large', big: ['barrel_large', 'crates_stacked'], deco: ['pot_A', 'plate_stack', 'jar_B_medium'], bg: 0x080604, fog: [9, 30], ambient: [0x4a3222, 1.0], hemi: [0xa88a68, 0x140e0a, 0.6], key: 0.3, torch: 0xffa050, accent: 0xffd485 },
  h_dark: { floor: 'floor_tile_large', floor2: 'floor_tile_large', big: ['rubble_large'], deco: ['bone_B', 'skull'], bg: 0x020203, fog: [4, 18], ambient: [0x14141f, 0.35], hemi: [0x2a2a40, 0x040406, 0.15], key: 0.0, torchPower: 6, torch: 0xff8a40, accent: 0xf4e9d4 },
  h_boil: { floor: 'floor_tile_large', floor2: 'floor_tile_small_decorated', big: ['barrel_large', 'keg'], deco: ['pot_A', 'bottle_A_brown', 'candle_melted'], bg: 0x0c0604, fog: [9, 30], ambient: [0x5a2414, 1.0], hemi: [0xff8a50, 0x180a06, 0.6], key: 0.3, torch: 0xff6a2c, accent: 0xff782c },
  h_pantry: { floor: 'floor_wood_large', floor2: 'floor_wood_large', big: ['crates_stacked', 'barrel_large'], deco: ['crate_potatoes', 'jar_C_small', 'crate_onions'], bg: 0x070605, fog: [9, 28], ambient: [0x3a3222, 0.95], hemi: [0x9a8a70, 0x100c08, 0.55], key: 0.25, torch: 0xffa050, accent: 0xffd485 },
  h_final: { floor: 'floor_tile_large', floor2: 'floor_tile_small_decorated', big: ['pillar_decorated'], deco: ['skull_candle', 'candle_triple'], bg: 0x0a0612, fog: [11, 36], ambient: [0x3a2458, 1.0], hemi: [0xb080ff, 0x0e0a16, 0.55], key: 0.35, torch: 0xffd485, accent: 0xffd485 },
};

const FLAG: Record<string, number> = { prison: 0x34507a, kitchen: 0xb0762e, crypt: 0x59357e, h_cell: 0x3a4256, h_kitchen: 0x6a4a30, h_dark: 0x33303a, h_boil: 0x6e2a1c, h_pantry: 0x5c5236, h_final: 0x4a2c5e };
const hash = (c: number, r: number) => ((c * 73856093) ^ (r * 19349663)) >>> 0;
const WALL_H = 2.2;
const SOLID = '#tE ';

interface LightSource { pos: THREE.Vector3; color: number; power: number }

export class GridLevel {
  readonly group = new THREE.Group();
  readonly world = new CollisionWorld();
  readonly theme: Theme;
  exitGate: Gate | null = null;
  readonly exit: ReturnType<Grid['exit']>;
  readonly toggles = new Map<string, { obj: THREE.Object3D; emitters: Emitter[] }>();
  readonly sun: THREE.DirectionalLight;
  private sources: LightSource[] = [];
  private pool: THREE.PointLight[] = [];
  private poolT = 0;
  private t = 0;
  private emitters: Emitter[] = [];
  private spinners: THREE.Object3D[] = [];

  constructor(
    scene: THREE.Scene, readonly grid: Grid, themeId: string, private assets: Assets,
    private particles: Particles, audio: AudioManager, online = false,
  ) {
    const th = this.theme = THEMES[themeId];
    scene.add(this.group);
    scene.background = new THREE.Color(th.bg);
    scene.fog = new THREE.Fog(th.bg, th.fog[0], th.fog[1]);
    this.group.add(new THREE.AmbientLight(th.ambient[0], th.ambient[1]));
    this.group.add(new THREE.HemisphereLight(th.hemi[0], th.hemi[1], th.hemi[2]));
    this.sun = new THREE.DirectionalLight(0xffffff, th.key);
    // Dark chambers keep the shadow setup (drawn once): turning it off would recompile every material mid-game.
    this.sun.castShadow = Q.p.shadow > 0; this.sun.shadow.autoUpdate = th.key > 0.1; this.sun.shadow.needsUpdate = true;
    this.sun.shadow.mapSize.setScalar(Math.min(2048, Q.p.shadow || 1024));
    Object.assign(this.sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 60 });
    this.sun.shadow.bias = -0.0008; this.sun.shadow.normalBias = 0.03;
    this.group.add(this.sun, this.sun.target);
    for (let i = 0; i < Q.p.lights; i++) {
      const l = new THREE.PointLight(th.torch, 0, 13, 1.6);
      this.pool.push(l); this.group.add(l);
    }
    grid.buildCollision(this.world);
    this.exit = grid.exit();
    this.build(audio);
    const horror = themeId.startsWith('h_');
    this.fx = new SceneFX(scene, { mood: horror ? 'horror' : themeId === 'kitchen' ? 'warm' : themeId as Mood, world: this.world, particles, audio, sun: this.sun, online });
    this.dress(themeId, horror);
  }
  readonly fx: SceneFX;

  // Everything visual that grows out of the map: puddles, wall-base clutter, webs, flags, ornaments, fog lights.
  private dress(id: string, horror: boolean) {
    const g = this.grid, fx = this.fx, th = this.theme;
    for (const s of this.sources) fx.light(s.pos, s.color, s.power);
    if (this.exitGate) fx.watch(this.exitGate, 1.1);
    const wall = (c: number, r: number) => '#t'.includes(g.ch(c, r)), free = (c: number, r: number) => '.,p*'.includes(g.ch(c, r));
    // Any lettered cell means something to the player: keep it dry and clear.
    const avoid: { x: number; z: number; r: number }[] = [], edges: Edge[] = [], channels: Rect[] = [];
    let flags = 0, webs = 0, props = 0;
    for (let r = 0; r < g.h; r++) for (let c = 0; c < g.w; c++) {
      const ch = g.ch(c, r), x = g.x(c), z = g.z(r), h = hash(c, r);
      if (/[0-9a-zA-Z<>^=]/.test(ch) && !'tpcBITCOFA'.includes(ch) || ch === 'v') avoid.push({ x, z, r: 1.25 });
      if (ch === 'D' || ch === '=') { const along = wall(c - 1, r) || wall(c + 1, r); for (const s of [-1, 1]) fx.touchables.push(new THREE.Vector3(x + (along ? s : 0), 1.8, z + (along ? 0 : s))); }
      if (ch === ',' && g.ch(c - 1, r) !== ',') { let n = 1; while (g.ch(c + n, r) === ',') n++; channels.push({ x: x + (n - 1) * CELL / 2, z, w: n * CELL, d: CELL }); }
      if (!free(c, r)) continue;
      for (const [dc, dr] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) if (wall(c + dc, r + dr)) edges.push({ x: x + dc * 0.98, z: z + dr * 0.98, nx: -dc, nz: -dr, len: CELL });
      const north = wall(c, r - 1), side = wall(c - 1, r) ? -1 : wall(c + 1, r) ? 1 : 0;
      if (ch !== '.') continue;
      if (north && side && webs < 10) { webs++; fx.curtain(x + side * 0.62, 2.1, z - 0.62, side * -Math.PI / 4 + (side > 0 ? Math.PI : 0), 1.0, 0.95, 0, 'web'); }
      else if (north && g.ch(c, r - 1) === '#' && h % 9 === 1 && flags < 7) { flags++; fx.curtain(x, 2.05, z - 0.9, 0, 1.15, 1.35, FLAG[id] ?? 0x5a2a26); }
      if ((north || side) && h % 13 === 2 && props < 12 && !avoid.some((a) => Math.hypot(a.x - x, a.z - z) < 2.6)) {
        props++; fx.prop(id.includes('kitchen') || id === 'h_pantry' ? (h & 64 ? 'pot' : 'crate') : h & 64 ? 'rock' : 'pot', x + side * 0.6, z - (north ? 0.6 : 0), 0.85, h, -1, horror ? 'chef' : 'any');
      }
    }
    fx.scatter(edges, 1000 + g.w * 31 + g.h, avoid, id === 'crypt' || id === 'h_final' ? 'crypt' : horror ? 'horror' : id === 'kitchen' ? 'kitchen' : 'prison');
    const deep = new THREE.Color(th.bg).lerp(new THREE.Color(0x26343a), 0.7).getHex(), b = g.bounds;
    if (channels.length && id === 'kitchen') fx.addWater(channels, avoid, deep, 0.75);
    else if (id !== 'kitchen' && id !== 'h_pantry') fx.addWater([{ x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2, w: b.maxX - b.minX, d: b.maxZ - b.minZ }], avoid, deep);
  }

  dispose() { this.fx.dispose(); this.group.removeFromParent(); disposeTree(this.group); }

  private build(audio: AudioManager) {
    const g = this.grid, th = this.theme, a = this.assets, b = new Batch(a);
    // Floor: 4 m KayKit tiles over every 2x2 block of cells.
    for (let r = 0; r < g.h; r += 2) for (let c = 0; c < g.w; c += 2) {
      const alt = [g.ch(c, r), g.ch(c + 1, r), g.ch(c, r + 1), g.ch(c + 1, r + 1)].includes(',');
      b.add(alt ? th.floor2 : th.floor, g.x(c) + CELL / 2, 0, g.z(r) + CELL / 2, ((hash(c, r) & 3) * Math.PI) / 2);
    }
    const wallScale = new THREE.Vector3(0.5, WALL_H / 4, 2);
    const iron = mat(0x2b2b33, { metal: 0.7, rough: 0.45 });
    const barGeo = new THREE.CylinderGeometry(0.06, 0.06, 2.1, 6);
    const bars: THREE.Matrix4[] = [];
    const caps: THREE.Matrix4[] = [];
    const counterBase = mat(0x4a3020), counterTop = mat(0x9a7048), stone = mat(0x55536b), stoneDark = mat(0x3a3848);
    const isSolid = (c: number, r: number) => SOLID.includes(g.ch(c, r));
    const near = (c: number, r: number) => { for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (!isSolid(c + dc, r + dr) && g.ch(c + dc, r + dr) !== '#') return true; return false; };
    const done = new Set<number>();

    for (let r = 0; r < g.h; r++) for (let c = 0; c < g.w; c++) {
      const ch = g.ch(c, r), x = g.x(c), z = g.z(r), hsh = hash(c, r);
      const pick = <T>(list: T[]) => list[hsh % list.length];
      switch (ch) {
        case '#': case 't':
          if (near(c, r)) {
            // Turn the brick faces toward the open floor; cap the top so the maze reads from above.
            const ns = !isSolid(c, r - 1) || !isSolid(c, r + 1), ew = !isSolid(c - 1, r) || !isSolid(c + 1, r);
            b.add('wall', x, 0, z, (ew && !ns ? Math.PI / 2 : 0) + (hsh & 1) * Math.PI, wallScale);
            caps.push(new THREE.Matrix4().makeTranslation(x, WALL_H + 0.06, z));
          }
          if (ch === 't') {
            for (const [dc, dr] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
              if (isSolid(c + dc, r + dr) || g.block(g.ch(c + dc, r + dr))?.sight) continue;
              const tt = torch(a, this.particles, x + dc * 1.02, 1.35, z + dr * 1.02, Math.atan2(dc, dr), this.group);
              this.sources.push({ pos: tt.flame, color: th.torch, power: th.torchPower ?? 18 });
              this.emitters.push(tt.emitter);
              break;
            }
          }
          break;
        case 'E': {
          b.add('wall', x, 0, z, 0, wallScale);
          const ex = g.exit();
          this.exitGate = new Gate('doors', 0, 0, new CollisionWorld(), audio, 2);
          this.exitGate.group.position.set(ex.x + ex.nx * 0.95, 0, ex.z + ex.nz * 0.95);
          this.exitGate.group.rotation.y = ex.nx ? Math.PI / 2 : 0;
          this.exitGate.group.scale.set(1, 0.62, 1);
          this.group.add(this.exitGate.group);
          const beam = mesh(new THREE.PlaneGeometry(1.8, 2.4), glow(0xffe9b0, 0.22), false);
          beam.position.set(ex.x + ex.nx * 1.02, 1.2, ex.z + ex.nz * 1.02); beam.rotation.y = Math.atan2(ex.nx, ex.nz);
          this.group.add(beam);
          this.sources.push({ pos: new THREE.Vector3(ex.ix, 2, ex.iz), color: 0xffe0a0, power: 22 });
          break;
        }
        case 'B': b.add(pick(th.big), x, 0, z, ((hsh >> 3) & 3) * Math.PI / 2, pick(th.big).startsWith('pillar_dec') ? 0.85 : 0.95); break;
        case 'I': {
          const along = g.ch(c - 1, r) === 'I' || isSolid(c - 1, r) || isSolid(c + 1, r) || g.ch(c + 1, r) === 'I';
          for (let i = 0; i < 5; i++) {
            const o = -0.8 + i * 0.4;
            bars.push(new THREE.Matrix4().makeTranslation(x + (along ? o : 0), 1.05, z + (along ? 0 : o)));
          }
          break;
        }
        case 'C': {
          const base = box(CELL, 0.95, CELL * 0.9, counterBase); base.position.set(x, 0.47, z);
          const top = box(CELL + 0.06, 0.12, CELL * 0.95, counterTop); top.position.set(x, 1.0, z);
          this.group.add(base, top);
          if (hsh % 3 === 0) { const d = a.clone(pick(th.deco)); d.position.set(x, 1.06, z); d.rotation.y = hsh; d.scale.setScalar(0.8); this.group.add(d); }
          break;
        }
        case 'T': b.add('table_long', x, 0, z, ((hsh & 1) * Math.PI) / 2, new THREE.Vector3(1, 1.15, 0.5)); break;
        case '=': {
          // A low crawlspace arch: potatoes fit under it, the chef does not.
          const lintel = box(CELL, WALL_H - 1.15, CELL, stone); lintel.position.set(x, 1.15 + (WALL_H - 1.15) / 2, z);
          const glowLine = mesh(new THREE.PlaneGeometry(1.6, 0.08), glow(0xffd485, 0.45), false);
          glowLine.rotation.x = -Math.PI / 2; glowLine.position.set(x, 0.04, z);
          this.group.add(lintel, glowLine);
          break;
        }
        case 'h': {
          // Hay and sacks: a potato standing in here is hidden from the chef until he is close.
          const sack = mat(0xc9b78a, { rough: 1 }), hay = mat(0xb89a4a, { rough: 1 });
          for (let i = 0; i < 4; i++) {
            const s = mesh(new THREE.IcosahedronGeometry(0.42, 0), i % 2 ? sack : hay);
            const ang = i * 1.7 + hsh;
            s.position.set(x + Math.cos(ang) * 0.6, 0.3, z + Math.sin(ang) * 0.6); s.scale.set(1.2, 0.8, 1);
            this.group.add(s);
          }
          break;
        }
        case 'O': case 'A': case 'F': {
          if (done.has(r * g.w + c)) break;
          let c1 = c, r1 = r;
          while (g.ch(c1 + 1, r) === ch) c1++;
          while (g.ch(c, r1 + 1) === ch) r1++;
          for (let rr = r; rr <= r1; rr++) for (let cc = c; cc <= c1; cc++) done.add(rr * g.w + cc);
          const cx = (g.x(c) + g.x(c1)) / 2, cz = (g.z(r) + g.z(r1)) / 2, w = (c1 - c + 1) * CELL, d = (r1 - r + 1) * CELL;
          if (ch === 'A') { const al = a.clone('shrine_candles'); al.position.set(cx, 0, cz); al.scale.setScalar(1.4); this.group.add(al); this.sources.push({ pos: new THREE.Vector3(cx, 2, cz), color: 0xffc070, power: 14 }); }
          else if (ch === 'F') this.furnace(cx, cz, w, d, stone, stoneDark);
          else if (th === THEMES.crypt) this.tomb(cx, cz, w, d, stone, stoneDark);
          else this.cauldron(cx, cz, Math.min(w, d));
          break;
        }
        case 'S': {
          const veil = mesh(new THREE.BoxGeometry(CELL, 2.4, CELL), glow(0xe8eef2, 0.12), false);
          veil.position.set(x, 1.2, z);
          this.group.add(veil);
          const em = this.particles.emitter(x, 0.2, z, 10, (e) => FX.steam(e.x, e.y, e.z));
          this.toggles.set(`S:${c},${r}`, { obj: veil, emitters: [em] });
          break;
        }
        case 'D': {
          const along = isSolid(c - 1, r) || isSolid(c + 1, r) || g.ch(c - 1, r) === 'I' || g.ch(c + 1, r) === 'I' || g.ch(c - 1, r) === 'D' || g.ch(c + 1, r) === 'D';
          const door = new THREE.Group();
          const slab = box(CELL, WALL_H, 0.35, mat(0x5a3a22)); slab.position.y = WALL_H / 2;
          const band = mat(0x3a3a44, { metal: 0.6, rough: 0.5 });
          for (const y of [0.45, 1.1, 1.75]) { const bnd = box(CELL, 0.12, 0.4, band); bnd.position.y = y; door.add(bnd); }
          door.add(slab); door.position.set(x, 0, z); door.rotation.y = along ? 0 : Math.PI / 2;
          this.group.add(door);
          this.toggles.set(`D:${c},${r}`, { obj: door, emitters: [] });
          break;
        }
        case 'n': {
          // Noisy floor: plates and pans you can see (and step around).
          const o = a.clone(hsh % 2 ? 'plate_stack' : 'pan_A', false);
          o.position.set(x + ((hsh % 5) - 2) * 0.2, 0, z + (((hsh >> 4) % 5) - 2) * 0.2); o.rotation.y = hsh; o.scale.setScalar(hsh % 2 ? 0.55 : 0.9);
          this.group.add(o);
          break;
        }
        case '*': {
          if (th === THEMES.crypt || th === THEMES.h_final) this.crystal(x, z, hsh);
          else { const o = a.clone(pick(th.deco), false); o.position.set(x, 0, z); o.rotation.y = hsh; this.group.add(o); }
          break;
        }
      }
    }
    this.group.add(b.build());
    if (caps.length) {
      const im = new THREE.InstancedMesh(new THREE.BoxGeometry(CELL + 0.04, 0.14, CELL + 0.04), mat(0x6a677f, { rough: 0.95 }), caps.length);
      caps.forEach((m, i) => im.setMatrixAt(i, m));
      im.receiveShadow = true;
      this.group.add(im);
    }
    if (bars.length) {
      const im = new THREE.InstancedMesh(barGeo, iron, bars.length);
      bars.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = true;
      this.group.add(im);
    }
  }

  private cauldron(x: number, z: number, size: number) {
    const rr = size * 0.42;
    const pts = [[0, 0], [0.65, 0.04], [0.95, 0.36], [1, 0.72], [0.94, 1.04], [1, 1.12]].map(([px, py]) => new THREE.Vector2(px * rr, py * rr));
    const pot = mesh(new THREE.LatheGeometry(pts, 18), mat(0x2b2b33, { metal: 0.6, rough: 0.45 }));
    (pot.material as THREE.Material).side = THREE.DoubleSide;
    pot.position.set(x, 0.3, z);
    const soup = mesh(new THREE.CircleGeometry(rr * 0.92, 18), mat(0x9a7a30, { emissive: 0x5a3a10, ei: 0.6 }), false);
    soup.rotation.x = -Math.PI / 2; soup.position.set(x, 0.3 + rr * 1.05, z);
    this.group.add(pot, soup);
    this.emitters.push(this.particles.emitter(x, 0.2, z, 10, (e) => { const an = Math.random() * Math.PI * 2; return FX.flame(e.x + Math.cos(an) * rr, e.y, e.z + Math.sin(an) * rr, 0.6); }));
    this.emitters.push(this.particles.emitter(x, 0.4 + rr * 1.1, z, 3, (e) => FX.steam(e.x, e.y, e.z)));
    this.sources.push({ pos: new THREE.Vector3(x, 1, z), color: 0xff7a2c, power: 20 });
  }

  private furnace(x: number, z: number, w: number, d: number, stone: THREE.Material, dark: THREE.Material) {
    const body = box(w, 2, d, stone); body.position.set(x, 1, z);
    const mouth = mesh(new THREE.PlaneGeometry(w * 0.6, 0.8), glow(0xff6a2c, 0.9), false);
    mouth.position.set(x, 0.7, z - d / 2 - 0.02); mouth.rotation.y = Math.PI;
    const chimney = box(w * 0.4, 1, d * 0.4, dark); chimney.position.set(x, 2.5, z);
    this.group.add(body, mouth, chimney);
    this.emitters.push(this.particles.emitter(x, 0.6, z - d / 2 - 0.2, 12, (e) => FX.flame(e.x + (Math.random() - 0.5) * w * 0.5, e.y, e.z, 0.7)));
    this.emitters.push(this.particles.emitter(x, 3, z, 2, (e) => FX.smoke(e.x, e.y, e.z)));
    this.sources.push({ pos: new THREE.Vector3(x, 1, z - d / 2 - 0.8), color: 0xff6a2c, power: 26 });
  }

  private tomb(x: number, z: number, w: number, d: number, stone: THREE.Material, dark: THREE.Material) {
    const base = box(w * 0.9, 0.9, d * 0.85, dark); base.position.set(x, 0.45, z);
    const lid = box(w * 0.95, 0.22, d * 0.9, stone); lid.position.set(x, 1.0, z); lid.rotation.y = 0.04;
    this.group.add(base, lid);
    const sk = this.assets.clone('skull_candle', false); sk.position.set(x, 1.1, z); sk.scale.setScalar(0.45); this.group.add(sk);
  }

  private crystal(x: number, z: number, h: number) {
    const col = h % 2 ? 0x45cfe5 : 0xb070ff;
    const c = mesh(new THREE.OctahedronGeometry(0.35, 0), mat(col, { emissive: col, ei: 1.6, rough: 0.2 }), false);
    c.position.set(x, 0.55, z); c.scale.set(0.7, 1.6, 0.7);
    this.group.add(c); this.spinners.push(c);
    this.sources.push({ pos: new THREE.Vector3(x, 1, z), color: col, power: 10 });
  }

  // Opens a door or a steam wall by its grid tag ("D:c,r" / "S:c,r").
  // keepSolid: the door swings open for show but nobody can walk through (e.g. a door in the outer wall).
  open(tag: string, keepSolid = false) {
    if (!keepSolid) for (const c of this.world.list) if (c.tag === tag) c.enabled = false;
    const t = this.toggles.get(tag);
    if (!t) return;
    t.emitters.forEach((e) => (e.active = false));
    t.obj.userData.opening = true;
    const p = t.obj.position;
    if (tag[0] === 'D') { this.fx.impact(p.x, 0.4, p.z, 18); this.fx.ceilingDust(p.x, p.z, 14, 2.6); }
    else this.particles.emit({ ...FX.steam(p.x, 0.4, p.z), count: 18, jitter: 1 });
  }

  update(dt: number, focus: THREE.Vector3) {
    this.t += dt;
    this.fx.update(dt, focus);
    this.exitGate?.update(dt);
    for (const t of this.toggles.values()) {
      if (!t.obj.userData.opening || !t.obj.visible) continue;
      t.obj.position.y -= dt * 2.4;           // doors sink into the floor, steam veils fade away
      if (t.obj.position.y < -2.4) t.obj.visible = false;
    }
    this.spinners.forEach((s, i) => { s.rotation.y += dt * 0.8; s.position.y = 0.55 + Math.sin(this.t * 1.5 + i) * 0.08; });
    // Shadows and the light pool follow the player.
    this.sun.position.set(focus.x + 6, 22, focus.z + 10);
    this.sun.target.position.set(focus.x, 0, focus.z);
    this.poolT -= dt;
    if (this.poolT <= 0) {
      this.poolT = 0.25;
      const near = [...this.sources].sort((p, q) => p.pos.distanceToSquared(focus) - q.pos.distanceToSquared(focus));
      this.pool.forEach((l, i) => {
        const s = near[i];
        // Unused lights stay on at zero power: changing the light count would recompile every material.
        l.userData.power = 0;
        if (s) { l.position.copy(s.pos); l.color.setHex(s.color); l.userData.power = s.power; }
      });
    }
    this.pool.forEach((l, i) => { l.intensity = (l.userData.power ?? 0) * (0.85 + 0.12 * Math.sin(this.t * 11 + i * 2.3) * Math.sin(this.t * 6.7 + i)); });
    // Only emit particles near the player.
    for (const e of this.emitters) e.active = Math.hypot(e.x - focus.x, e.z - focus.z) < 26;
  }
}
