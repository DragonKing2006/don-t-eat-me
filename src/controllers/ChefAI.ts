import type { CollisionWorld } from '../systems/Collision';

// "Play Against AI" chef: patrol -> detect -> chase -> search last known position, plus one trap.
// It navigates a grid built from the same colliders the human chef collides with, and it only
// knows where the potato is when it can SEE it (line of sight through walls/tall props is blocked)
// or HEARS something loud (the dash, the magic switch).

type V = { x: number; z: number };
export type AIState = 'patrol' | 'chase' | 'search' | 'guard';

const CELL = 0.5;

class Heap {
  private a: { i: number; f: number }[] = [];
  get size() { return this.a.length; }
  push(i: number, f: number) {
    const a = this.a; a.push({ i, f });
    let c = a.length - 1;
    while (c > 0) { const p = (c - 1) >> 1; if (a[p].f <= a[c].f) break; [a[p], a[c]] = [a[c], a[p]]; c = p; }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1, r = l + 1;
        let m = c;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === c) break;
        [a[m], a[c]] = [a[c], a[m]]; c = m;
      }
    }
    return top.i;
  }
}

export class ChefAI {
  state: AIState = 'patrol';
  private cols: number; private rows: number;
  private blocked: Uint8Array;
  private path: V[] = [];
  private repath = 0;
  private wp = 0;
  private lastKnown: V | null = null;
  private lookT = 0;
  private stuckT = 0;
  private lastPos: V = { x: 0, z: 0 };
  facing = 0;

  constructor(
    private world: CollisionWorld,
    private bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
    private patrol: V[],
    private guard: V[],
  ) {
    this.cols = Math.ceil((bounds.maxX - bounds.minX) / CELL);
    this.rows = Math.ceil((bounds.maxZ - bounds.minZ) / CELL);
    this.blocked = new Uint8Array(this.cols * this.rows);
    this.rebuild();
  }

  rebuild() {
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) {
      const { x, z } = this.center(c, r);
      this.blocked[r * this.cols + c] = this.world.overlaps(x, z, 0.72, 'chef') ? 1 : 0;
    }
  }

  private center(c: number, r: number): V { return { x: this.bounds.minX + (c + 0.5) * CELL, z: this.bounds.minZ + (r + 0.5) * CELL }; }
  private cell(p: V) {
    return { c: Math.max(0, Math.min(this.cols - 1, Math.floor((p.x - this.bounds.minX) / CELL))), r: Math.max(0, Math.min(this.rows - 1, Math.floor((p.z - this.bounds.minZ) / CELL))) };
  }
  private free(c: number, r: number) { return c >= 0 && r >= 0 && c < this.cols && r < this.rows && !this.blocked[r * this.cols + c]; }

  // Nearest free cell to p (targets can sit inside wards or under tables).
  private nearestFree(p: V) {
    const s = this.cell(p);
    for (let rad = 0; rad < 12; rad++) for (let dr = -rad; dr <= rad; dr++) for (let dc = -rad; dc <= rad; dc++) {
      if (Math.max(Math.abs(dr), Math.abs(dc)) !== rad) continue;
      if (this.free(s.c + dc, s.r + dr)) return { c: s.c + dc, r: s.r + dr };
    }
    return s;
  }

  findPath(from: V, to: V): V[] {
    const s = this.nearestFree(from), g = this.nearestFree(to);
    const N = this.cols * this.rows, start = s.r * this.cols + s.c, goal = g.r * this.cols + g.c;
    const gs = new Float32Array(N).fill(Infinity), came = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const h = (i: number) => Math.hypot((i % this.cols) - g.c, Math.floor(i / this.cols) - g.r);
    const open = new Heap();
    gs[start] = 0; open.push(start, h(start));
    while (open.size) {
      const cur = open.pop();
      if (cur === goal) break;
      if (closed[cur]) continue;
      closed[cur] = 1;
      const cc = cur % this.cols, cr = Math.floor(cur / this.cols);
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const nc = cc + dc, nr = cr + dr;
        if (!this.free(nc, nr)) continue;
        if (dr && dc && (!this.free(cc + dc, cr) || !this.free(cc, cr + dr))) continue; // no corner cutting
        const ni = nr * this.cols + nc;
        const ng = gs[cur] + (dr && dc ? 1.414 : 1);
        if (ng < gs[ni]) { gs[ni] = ng; came[ni] = cur; open.push(ni, ng + h(ni)); }
      }
    }
    if (came[goal] === -1 && goal !== start) return [];
    const cells: V[] = [];
    for (let i = goal; i !== -1 && i !== start; i = came[i]) cells.push(this.center(i % this.cols, Math.floor(i / this.cols)));
    cells.reverse();
    // String-pulling: drop points we can walk straight past.
    const out: V[] = [];
    let anchor = from;
    for (let i = 0; i < cells.length; i++) {
      const nxt = cells[i + 1];
      if (nxt && this.walkable(anchor, nxt)) continue;
      out.push(cells[i]); anchor = cells[i];
    }
    return out;
  }

  private walkable(a: V, b: V) {
    const d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.ceil(d / 0.25);
    for (let k = 1; k <= n; k++) {
      const { c, r } = this.cell({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n });
      if (!this.free(c, r)) return false;
    }
    return true;
  }

  canSee(chef: V, potato: V, potatoHidden: boolean) {
    const d = Math.hypot(potato.x - chef.x, potato.z - chef.z);
    if (potatoHidden && d > 2.5) return false;
    if (d > 17) return false;
    if (this.world.sightBlocked(chef.x, chef.z, potato.x, potato.z)) return false;
    if (d < 4.5) return true;
    const ang = Math.atan2(potato.x - chef.x, potato.z - chef.z);
    let diff = Math.abs(ang - this.facing);
    if (diff > Math.PI) diff = Math.PI * 2 - diff;
    return diff < 1.35;
  }

  hear(p: V) {
    this.lastKnown = { ...p };
    if (this.state !== 'chase') { this.state = 'search'; this.path = []; this.repath = 0; }
  }

  switchActivated() { if (this.state !== 'chase') { this.state = 'guard'; this.wp = 0; this.path = []; } }

  // Returns a movement direction (unit-ish) and whether to drop the trap this frame.
  update(dt: number, chef: V, potato: V, potatoHidden: boolean, trap: { available: boolean; canPlace: (x: number, z: number) => boolean }) {
    let placeTrap = false;
    const sees = this.canSee(chef, potato, potatoHidden);
    if (sees) {
      if (this.state !== 'chase') this.path = [];
      this.state = 'chase';
      this.lastKnown = { ...potato };
    } else if (this.state === 'chase') {
      this.state = 'search';
      this.path = [];
      this.repath = 0;
    }

    let target: V | null = null;
    if (this.state === 'chase') target = potato;
    else if (this.state === 'search' && this.lastKnown) target = this.lastKnown;
    else if (this.state === 'guard') target = this.guard[this.wp % this.guard.length];
    else target = this.patrol[this.wp % this.patrol.length];

    this.repath -= dt;
    if (this.repath <= 0 || !this.path.length) {
      this.path = this.findPath(chef, target);
      this.repath = this.state === 'chase' ? 0.3 : 1.2;
    }
    // Direct pursuit when close and in sight.
    const dTarget = Math.hypot(target.x - chef.x, target.z - chef.z);
    let next: V | null = this.state === 'chase' && dTarget < 3 && this.walkable(chef, target) ? target : this.path[0] ?? null;
    if (next && this.path.length && next === this.path[0] && Math.hypot(next.x - chef.x, next.z - chef.z) < 0.45) { this.path.shift(); next = this.path[0] ?? null; }

    // Arrived somewhere.
    if (dTarget < 0.8 || (!next && this.state !== 'chase')) {
      if (this.state === 'search') {
        this.lookT += dt;
        this.facing += dt * 2.5;
        if (trap.available && this.lastKnown && trap.canPlace(chef.x, chef.z)) placeTrap = true;
        if (this.lookT > 2) { this.lookT = 0; this.state = 'patrol'; this.lastKnown = null; this.path = []; }
        return { x: 0, z: 0, placeTrap };
      }
      if (this.state === 'guard') {
        if (trap.available && trap.canPlace(chef.x, chef.z)) placeTrap = true;
        this.wp++; this.path = [];
      } else if (this.state === 'patrol') { this.wp++; this.path = []; }
    }
    if (!next) return { x: 0, z: 0, placeTrap };
    let dx = next.x - chef.x, dz = next.z - chef.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    this.facing = Math.atan2(dx, dz);

    // Unstick: if we have not moved for a while, force a new path.
    const moved = Math.hypot(chef.x - this.lastPos.x, chef.z - this.lastPos.z);
    this.stuckT = moved < 0.01 ? this.stuckT + dt : 0;
    this.lastPos = { ...chef };
    if (this.stuckT > 0.6) { this.stuckT = 0; this.path = []; this.wp++; }
    return { x: dx, z: dz, placeTrap };
  }
}
