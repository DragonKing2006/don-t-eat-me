import * as THREE from 'three';
import { sampleGround, groundAmp, TILE_TOP } from '../graphics/NoiseDisplacement';
import { Spring } from './SpringDamper';

// Dynamic grounding: probes cast straight down against the drawn ground (the displaced floor plus any registered
// platform boxes) and a spring-damper body rides on the result. It only offsets visuals. The position the game,
// the collision code and the server use is never written here.

export interface Hit { y: number; nx: number; ny: number; nz: number }
interface Platform { x0: number; x1: number; z0: number; z1: number; top: number }

export class Ground {
  private platforms: Platform[] = [];
  addBox(x: number, z: number, w: number, d: number, top: number) { this.platforms.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, top }); }
  // Downward ray from (x, from, z). Returns the first surface it meets, with its normal.
  cast(x: number, z: number, from = 3, out: Hit = { y: 0, nx: 0, ny: 1, nz: 0 }): Hit {
    let y = -Infinity;
    for (const p of this.platforms) if (p.top <= from && p.top > y && x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1) y = p.top;
    const h = groundAmp() ? TILE_TOP + sampleGround(x, z) : TILE_TOP;
    if (y >= h) { out.y = y; out.nx = 0; out.ny = 1; out.nz = 0; return out; }
    const sx = sampleGround(x, z, 1), sz = sampleGround(x, z, 2), l = Math.hypot(sx, 1, sz);
    out.y = h; out.nx = -sx / l; out.ny = 1 / l; out.nz = -sz / l;
    return out;
  }
}

export interface SuspensionOpts { track: number; stiffness: number; damping: number; lean: number; align: number }

// Suspension for one body. Read `y`, `pitch`, `roll` and `compress` after update().
export class Suspension {
  y = 0; pitch = 0; roll = 0; compress = 0;
  readonly feet: [Hit, Hit] = [{ y: 0, nx: 0, ny: 1, nz: 0 }, { y: 0, nx: 0, ny: 1, nz: 0 }];
  private body: Spring; private p: Spring; private r: Spring;
  private px = 0; private pz = 0; private vx = 0; private vz = 0; private init = false;
  private centre: Hit = { y: 0, nx: 0, ny: 1, nz: 0 };
  private tmp: Hit = { y: 0, nx: 0, ny: 1, nz: 0 };

  constructor(private o: SuspensionOpts) { this.body = new Spring(o.stiffness, o.damping); this.p = new Spring(90, 11); this.r = new Spring(90, 11); }

  // (x, base, z, yaw) is the authoritative pose, only read here. `y` comes out relative to `base`.
  update(g: Ground, x: number, base: number, z: number, yaw: number, dt: number) {
    const s = Math.sin(yaw), c = Math.cos(yaw), k = this.o.track;
    if (!this.init || Math.hypot(x - this.px, z - this.pz) > 2) { this.px = x; this.pz = z; this.vx = this.vz = 0; this.body.reset(base); this.init = true; }
    const h = Math.max(dt, 1e-3), vx = (x - this.px) / h, vz = (z - this.pz) / h, ax = (vx - this.vx) / h, az = (vz - this.vz) / h;
    this.px = x; this.pz = z; this.vx += (vx - this.vx) * 0.4; this.vz += (vz - this.vz) * 0.4;
    // Four probes: centre, both feet, one stride ahead.
    const top = base + 0.6;
    g.cast(x, z, top, this.centre); g.cast(x + c * k, z - s * k, top, this.feet[0]); g.cast(x - c * k, z + s * k, top, this.feet[1]);
    const ahead = g.cast(x + s * 0.3, z + c * 0.3, top, this.tmp).y;
    let rest = Math.min(this.centre.y, (this.feet[0].y + this.feet[1].y + ahead) / 3 + 0.02) - TILE_TOP;
    // Standing on something the probes do not know, or carried through the air by a cutscene: trust the game's height.
    if (Math.abs(rest - base) > 0.2) rest = base;
    this.y = Math.max(-0.22, Math.min(0.22, this.body.update(rest, dt) - base)); this.compress = rest - base - this.y;
    // Slope plus inertia: lean back when accelerating, dive when braking, roll out of turns.
    const slopeF = -(this.centre.nx * s + this.centre.nz * c), slopeR = this.centre.nx * c - this.centre.nz * s;
    const cap = (v: number) => Math.max(-30, Math.min(30, v)), aF = cap(ax * s + az * c), aR = cap(ax * c - az * s);
    this.pitch = this.p.update(-slopeF * this.o.align - aF * this.o.lean, dt); this.roll = this.r.update(-slopeR * this.o.align + aR * this.o.lean, dt);
  }
  // A landing or heavy step pushes the body down into its springs.
  impact(v: number) { this.body.kick(-v); }
  jolt(pitch: number) { this.p.kick(pitch); }
  reset() { this.init = false; this.p.reset(); this.r.reset(); }
}

// Pendulum sway for things that hang (chains, lanterns, the potato in a fist).
export class Sway {
  private x = new Spring(26, 1.6); private z = new Spring(26, 1.6);
  update(o: THREE.Object3D, fx: number, fz: number, dt: number) { o.rotation.z = this.x.update(fx, dt); o.rotation.x = this.z.update(fz, dt); }
  push(x: number, z: number) { this.x.kick(x); this.z.kick(z); }
}
