import type { CollisionWorld } from '../systems/Collision';
import { ChefAI } from '../controllers/ChefAI';

// THE LAST POTATO: the hunting chef. A small state machine on top of the grid pathfinder from ChefAI.
//   patrol → suspicious (glimpse / small noise) → investigate (walk to the source) → return → patrol
//   anything → chase (clearly seen) → search (lost sight: check the last known spot) → return
// He only knows what he sees (view cone + line of sight, walls block it) or hears (noise events).

type V = { x: number; z: number };
export type HState = 'patrol' | 'suspicious' | 'investigate' | 'chase' | 'search' | 'return' | 'capture' | 'waiting';
export interface Seen { x: number; z: number; lit: boolean; hidden: boolean; camo: boolean }

export class HorrorChef {
  state: HState = 'patrol';
  x: number; z: number;
  facing = 0;
  awareness = 0;               // 0..1: how sure he is that he saw the potato
  speed = 0;
  spotted = 0;                 // times he started a chase (for the results screen)
  private nav: ChefAI;
  private path: V[] = [];
  private repath = 0;
  private wp = 0;
  private target: V | null = null;
  private lastKnown: V | null = null;
  private timer = 0;
  private lostT = 0;
  private searchLeft = 0;
  private stuckT = 0;
  private prev: V = { x: 0, z: 0 };
  onState: (s: HState, prev: HState) => void = () => {};

  constructor(
    private world: CollisionWorld, bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, start: V,
    private patrol: V[], private speeds: [number, number, number], private vision: number,
  ) {
    this.x = start.x; this.z = start.z;
    this.nav = new ChefAI(world, bounds, patrol, patrol);
  }

  rebuild() { this.nav.rebuild(); this.path = []; }

  private set(s: HState) {
    if (s === this.state) return;
    const p = this.state; this.state = s; this.timer = 0; this.path = []; this.repath = 0;
    if (s === 'chase') this.spotted++;
    this.onState(s, p);
  }

  // Can he see the potato right now?
  sees(p: Seen) {
    const d = Math.hypot(p.x - this.x, p.z - this.z);
    if (p.camo) return d < 1.0;                                    // a crate of potatoes... unless he bumps into it
    let range = this.vision * (p.lit ? 1.5 : 1);
    if (p.hidden) range = Math.min(range, 2.2);
    if (d > range) return false;
    if (this.world.sightBlocked(this.x, this.z, p.x, p.z)) return false;
    if (d < 1.8) return true;                                       // too close to miss
    let diff = Math.abs(Math.atan2(p.x - this.x, p.z - this.z) - this.facing);
    if (diff > Math.PI) diff = Math.PI * 2 - diff;
    return diff < 0.95;                                             // ~110 degree cone
  }

  // A noise at (x, z) heard within `radius` metres (walls muffle it).
  hear(x: number, z: number, radius: number) {
    if (this.state === 'chase' || this.state === 'capture' || this.state === 'waiting') return false;
    let r = radius;
    if (this.world.sightBlocked(this.x, this.z, x, z)) r *= 0.6;
    if (Math.hypot(x - this.x, z - this.z) > r) return false;
    this.target = { x, z };
    this.set(radius > 9 ? 'investigate' : 'suspicious');
    return true;
  }

  // Force him to go somewhere (scripted moments).
  alert(x: number, z: number) { this.lastKnown = { x, z }; this.set('chase'); }

  update(dt: number, p: Seen): { x: number; z: number } {
    this.timer += dt;
    if (this.state === 'capture' || this.state === 'waiting') { this.speed = 0; return { x: 0, z: 0 }; }
    const seen = this.sees(p);
    const d = Math.hypot(p.x - this.x, p.z - this.z);
    if (seen) {
      this.awareness = Math.min(1, this.awareness + dt * (d < 4 ? 3 : d < 8 ? 1.6 : 0.9) * (p.lit ? 1.5 : 1));
      this.lastKnown = { x: p.x, z: p.z };
      if (this.awareness >= 1) this.set('chase');
      else if ((this.state === 'patrol' || this.state === 'return') && this.awareness > 0.3) { this.target = { x: p.x, z: p.z }; this.set('suspicious'); }
    } else this.awareness = Math.max(0, this.awareness - dt * 0.35);

    let goal: V | null = null, sp = this.speeds[0];
    switch (this.state) {
      case 'patrol': goal = this.patrol[this.wp % this.patrol.length]; break;
      case 'suspicious':
        // Stop, stare toward the sound or glimpse, then go and check.
        if (this.target) this.facing = turn(this.facing, Math.atan2(this.target.x - this.x, this.target.z - this.z), dt * 4);
        if (this.timer > 1.3) this.set('investigate');
        return this.out(0, 0, 0);
      case 'investigate': goal = this.target; sp = this.speeds[1]; break;
      case 'chase':
        goal = seen ? { x: p.x, z: p.z } : this.lastKnown; sp = this.speeds[2];
        this.lostT = seen ? 0 : this.lostT + dt;
        if (this.lostT > 0.9) { this.searchLeft = 2; this.set('search'); }
        break;
      case 'search': goal = this.target ?? this.lastKnown; sp = this.speeds[1]; break;
      case 'return': goal = this.nearestPatrol(); break;
    }
    if (!goal) { this.set('return'); return this.out(0, 0, 0); }

    const dg = Math.hypot(goal.x - this.x, goal.z - this.z);
    if (dg < 0.9 && this.state !== 'chase') {
      // Arrived: look around, then decide what next.
      if (this.state === 'patrol') { this.wp++; this.path = []; }
      else if (this.state === 'return') this.set('patrol');
      else {
        this.facing += dt * 2.6;
        if (this.timer > (this.state === 'search' ? 2.2 : 2.6)) {
          if (this.state === 'search' && this.searchLeft-- > 0 && this.lastKnown) {
            const a = Math.random() * Math.PI * 2;
            this.target = { x: this.lastKnown.x + Math.cos(a) * 4, z: this.lastKnown.z + Math.sin(a) * 4 };
            this.timer = 0; this.path = [];
          } else { this.target = null; this.set('return'); }
        }
        return this.out(0, 0, 0);
      }
    }
    this.repath -= dt;
    if (this.repath <= 0 || !this.path.length) { this.path = this.nav.findPath(this, goal); this.repath = this.state === 'chase' ? 0.25 : 1; }
    let next = this.state === 'chase' && seen && d < 3 ? goal : this.path[0];
    if (next && next === this.path[0] && Math.hypot(next.x - this.x, next.z - this.z) < 0.45) { this.path.shift(); next = this.path[0] ?? goal; }
    if (!next) return this.out(0, 0, 0);
    let dx = next.x - this.x, dz = next.z - this.z;
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    this.facing = turn(this.facing, Math.atan2(dx, dz), dt * 8);
    // Unstick: no progress for a while = new path / next waypoint.
    this.stuckT = Math.hypot(this.x - this.prev.x, this.z - this.prev.z) < 0.01 ? this.stuckT + dt : 0;
    this.prev = { x: this.x, z: this.z };
    if (this.stuckT > 0.8) { this.stuckT = 0; this.path = []; if (this.state === 'patrol') this.wp++; }
    return this.out(dx, dz, sp);
  }

  private out(x: number, z: number, sp: number) { this.speed = sp; return { x: x * sp, z: z * sp }; }

  private nearestPatrol() {
    let best = this.patrol[0], bd = Infinity;
    this.patrol.forEach((w, i) => { const d = Math.hypot(w.x - this.x, w.z - this.z); if (d < bd) { bd = d; best = w; this.wp = i; } });
    return best;
  }
}

function turn(a: number, b: number, k: number) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + Math.max(-k, Math.min(k, d));
}
