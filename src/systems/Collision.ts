// Custom 2D (XZ-plane) collision: characters are circles, the world is boxes and circles.
// Each collider says whom it blocks, which is how potato-only tunnels and chef-repelling wards work.
export type Who = 'potato' | 'chef';

export interface Collider {
  kind: 'box' | 'circle';
  x: number; z: number;
  hw: number; hd: number; // box half extents
  r: number;              // circle radius
  potato: boolean; chef: boolean;
  sight: boolean;         // blocks the AI chef's line of sight
  enabled: boolean;
  tag?: string;
}

type Opts = Partial<Pick<Collider, 'potato' | 'chef' | 'sight' | 'tag'>>;

export class CollisionWorld {
  list: Collider[] = [];

  box(minX: number, maxX: number, minZ: number, maxZ: number, o: Opts = {}): Collider {
    const c: Collider = {
      kind: 'box', x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, hw: Math.abs(maxX - minX) / 2, hd: Math.abs(maxZ - minZ) / 2, r: 0,
      potato: o.potato ?? true, chef: o.chef ?? true, sight: o.sight ?? true, enabled: true, tag: o.tag,
    };
    this.list.push(c);
    return c;
  }

  // Box centred at (x,z) with size w×d.
  rect(x: number, z: number, w: number, d: number, o: Opts = {}) { return this.box(x - w / 2, x + w / 2, z - d / 2, z + d / 2, o); }

  circle(x: number, z: number, r: number, o: Opts = {}): Collider {
    const c: Collider = {
      kind: 'circle', x, z, hw: 0, hd: 0, r,
      potato: o.potato ?? true, chef: o.chef ?? true, sight: o.sight ?? false, enabled: true, tag: o.tag,
    };
    this.list.push(c);
    return c;
  }

  remove(c: Collider) { this.list = this.list.filter((x) => x !== c); }
  clear() { this.list = []; }

  private blocks(c: Collider, who: Who) { return c.enabled && (who === 'potato' ? c.potato : c.chef); }

  // Pushes the circle (p.x, p.z, radius) out of everything that blocks `who`. Mutates p.
  resolve(p: { x: number; z: number }, radius: number, who: Who) {
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (const c of this.list) {
        if (!this.blocks(c, who)) continue;
        if (c.kind === 'circle') {
          const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), min = c.r + radius;
          if (d < min) {
            const nx = d > 1e-5 ? dx / d : 1, nz = d > 1e-5 ? dz / d : 0;
            p.x = c.x + nx * min; p.z = c.z + nz * min; moved = true;
          }
          continue;
        }
        const cx = Math.max(c.x - c.hw, Math.min(p.x, c.x + c.hw));
        const cz = Math.max(c.z - c.hd, Math.min(p.z, c.z + c.hd));
        const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
        if (d2 > radius * radius) continue;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          p.x = cx + (dx / d) * radius; p.z = cz + (dz / d) * radius;
        } else {
          // Centre inside the box: push out along the shallowest axis.
          const ox = c.hw + radius - Math.abs(p.x - c.x), oz = c.hd + radius - Math.abs(p.z - c.z);
          if (ox < oz) p.x += Math.sign(p.x - c.x || 1) * ox; else p.z += Math.sign(p.z - c.z || 1) * oz;
        }
        moved = true;
      }
      if (!moved) break;
    }
  }

  overlaps(x: number, z: number, radius: number, who: Who) {
    for (const c of this.list) {
      if (!this.blocks(c, who)) continue;
      if (c.kind === 'circle') { if (Math.hypot(x - c.x, z - c.z) < c.r + radius) return true; continue; }
      const cx = Math.max(c.x - c.hw, Math.min(x, c.x + c.hw)), cz = Math.max(c.z - c.hd, Math.min(z, c.z + c.hd));
      if ((x - cx) ** 2 + (z - cz) ** 2 < radius * radius) return true;
    }
    return false;
  }

  // Line of sight for the AI: does any sight-blocking box cross the segment?
  sightBlocked(ax: number, az: number, bx: number, bz: number) {
    for (const c of this.list) {
      if (!c.enabled || !c.sight || c.kind !== 'box') continue;
      if (segmentHitsBox(ax, az, bx, bz, c.x - c.hw, c.x + c.hw, c.z - c.hd, c.z + c.hd)) return true;
    }
    return false;
  }
}

function segmentHitsBox(ax: number, az: number, bx: number, bz: number, x0: number, x1: number, z0: number, z1: number) {
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dz = bz - az;
  const clip = (p: number, q: number) => {
    if (Math.abs(p) < 1e-9) return q >= 0;
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
    return true;
  };
  return clip(-dx, ax - x0) && clip(dx, x1 - ax) && clip(-dz, az - z0) && clip(dz, z1 - az) && t0 <= t1;
}
