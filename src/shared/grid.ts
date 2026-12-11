import { CollisionWorld } from '../systems/Collision.ts';

// Grid maps shared by the browser and the multiplayer server. One character = one 2 m cell.
//   #  wall          t  wall with a torch   E  the one exit door    (space) solid, not drawn
//   B  big prop (crates, shelves, pillar)   O  cauldron / tomb      A  altar    F  furnace
//   I  iron bars (see-through)              C  counter (hides a potato)
//   T  table: potatoes crawl under, the chef cannot pass; potatoes under it are hidden
//   =  potato-only crawlspace               h  hiding spot (hay, shadows)
//   D  door, S  steam wall (both can be opened at runtime)
//   . , floor (two looks)   * small decoration   n  noisy floor (horror)
//   p  potato spawn   c  chef spawn   k  key spawn (labels in reading order)   any other letter: floor marker
export const CELL = 2;

export interface MapDef { id: string; name: string; blurb?: string; keys?: string[]; rows: string[] }
export interface Spot { x: number; z: number; c: number; r: number; ch: string }

type Block = { potato: boolean; chef: boolean; sight: boolean };
const BOTH: Block = { potato: true, chef: true, sight: true };
const LOW: Block = { potato: true, chef: true, sight: false };
const CHEF_ONLY: Block = { potato: false, chef: true, sight: false };
const BLOCK: Record<string, Block> = {
  '#': BOTH, t: BOTH, E: BOTH, ' ': BOTH, B: BOTH, O: BOTH, A: BOTH, F: BOTH, D: BOTH,
  C: BOTH, I: LOW, S: LOW, T: CHEF_ONLY, '=': CHEF_ONLY,   // a counter hides a potato-sized potato
};
const TOGGLE = 'DS';

export class Grid {
  readonly w: number;
  readonly h: number;
  readonly rows: string[];

  constructor(readonlyRows: string[]) {
    this.rows = readonlyRows;
    this.h = readonlyRows.length;
    this.w = readonlyRows[0].length;
  }

  ch(c: number, r: number) { return this.rows[r]?.[c] ?? '#'; }
  x(c: number) { return (c - this.w / 2 + 0.5) * CELL; }
  z(r: number) { return (r - this.h / 2 + 0.5) * CELL; }
  cellAt(x: number, z: number) { return { c: Math.floor(x / CELL + this.w / 2), r: Math.floor(z / CELL + this.h / 2) }; }
  at(x: number, z: number) { const { c, r } = this.cellAt(x, z); return this.ch(c, r); }
  get bounds() { return { minX: -this.w, maxX: this.w, minZ: -this.h, maxZ: this.h }; }
  block(ch: string): Block | null { return BLOCK[ch] ?? null; }

  find(chars: string): Spot[] {
    const out: Spot[] = [];
    for (let r = 0; r < this.h; r++) for (let c = 0; c < this.w; c++) {
      const ch = this.rows[r][c];
      if (chars.includes(ch)) out.push({ x: this.x(c), z: this.z(r), c, r, ch });
    }
    return out;
  }

  // Potatoes standing here are hidden from the chef unless he is close.
  hidden(x: number, z: number) { return 'Th'.includes(this.at(x, z)); }

  // The exit: the door cell, the point just inside it, and the inward direction.
  exit() {
    const e = this.find('E')[0];
    for (const [dc, dr] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      if (!this.block(this.ch(e.c + dc, e.r + dr))) {
        return { x: e.x, z: e.z, ix: e.x + dc * CELL * 0.75, iz: e.z + dr * CELL * 0.75, nx: dc, nz: dr };
      }
    }
    return { x: e.x, z: e.z, ix: e.x, iz: e.z, nx: 0, nz: 1 };
  }

  // Merges same-kind cells into rectangles (rows first, then stacks equal rows) and adds them.
  // Doors and steam walls get one collider per cell, tagged "D:c,r" / "S:c,r", so they can open.
  buildCollision(world: CollisionWorld) {
    type Run = { c0: number; c1: number; r0: number; r1: number; key: string };
    let open: Run[] = [];
    const done: Run[] = [];
    const keyOf = (ch: string) => { const b = BLOCK[ch]; return b ? `${+b.potato}${+b.chef}${+b.sight}` : ''; };
    for (let r = 0; r < this.h; r++) {
      const runs: Run[] = [];
      for (let c = 0; c < this.w; c++) {
        const ch = this.rows[r][c];
        if (TOGGLE.includes(ch)) {
          const b = BLOCK[ch];
          world.rect(this.x(c), this.z(r), CELL, CELL, { ...b, tag: `${ch}:${c},${r}` });
          continue;
        }
        const k = keyOf(ch);
        if (!k) continue;
        const last = runs[runs.length - 1];
        if (last && last.key === k && last.c1 === c - 1) last.c1 = c;
        else runs.push({ c0: c, c1: c, r0: r, r1: r, key: k });
      }
      const next: Run[] = [];
      for (const run of runs) {
        const up = open.find((o) => o.c0 === run.c0 && o.c1 === run.c1 && o.key === run.key);
        if (up) { up.r1 = r; next.push(up); open = open.filter((o) => o !== up); } else next.push(run);
      }
      done.push(...open);
      open = next;
    }
    done.push(...open);
    for (const run of done) {
      const [potato, chef, sight] = run.key.split('').map((v) => v === '1');
      const x0 = this.x(run.c0) - CELL / 2, x1 = this.x(run.c1) + CELL / 2, z0 = this.z(run.r0) - CELL / 2, z1 = this.z(run.r1) + CELL / 2;
      world.box(x0, x1, z0, z1, { potato, chef, sight });
    }
  }
}

// Grid-level reachability (4-neighbour) for the map checks.
export function reachable(g: Grid, from: { c: number; r: number }, who: 'potato' | 'chef') {
  const seen = new Uint8Array(g.w * g.h);
  const q = [from];
  seen[from.r * g.w + from.c] = 1;
  while (q.length) {
    const { c, r } = q.pop()!;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nc = c + dc, nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= g.w || nr >= g.h || seen[nr * g.w + nc]) continue;
      const b = g.block(g.ch(nc, nr));
      if (b && b[who]) continue;
      seen[nr * g.w + nc] = 1;
      q.push({ c: nc, r: nr });
    }
  }
  return (c: number, r: number) => !!seen[r * g.w + c];
}
