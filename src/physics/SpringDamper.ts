// A critically tunable spring: x follows `target`, v carries the momentum. Sub-stepped so low frame rates stay stable.
export class Spring {
  x = 0; v = 0;
  constructor(public stiffness = 140, public damping = 14, x = 0) { this.x = x; }
  update(target: number, dt: number) {
    for (let t = Math.min(dt, 0.1); t > 0; t -= 1 / 120) { const h = Math.min(t, 1 / 120); this.v += ((target - this.x) * this.stiffness - this.v * this.damping) * h; this.x += this.v * h; }
    return this.x;
  }
  kick(v: number) { this.v += v; }
  reset(x = 0) { this.x = x; this.v = 0; }
}
