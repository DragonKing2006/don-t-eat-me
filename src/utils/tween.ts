// Game-time tweens and waits. They tick from the mode's update, so they freeze while paused
// and follow slow motion, unlike setTimeout.
export const ease = {
  linear: (t: number) => t,
  inOut: (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  out: (t: number) => 1 - Math.pow(1 - t, 3),
  in: (t: number) => t * t * t,
  back: (t: number) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
  bounce: (t: number) => {
    const n = 7.5625, d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  },
};

interface Job { t: number; dur: number; fn: (k: number) => void; e: (t: number) => number; done: () => void }

export class Tweens {
  private jobs: Job[] = [];

  to(dur: number, fn: (k: number) => void, e: (t: number) => number = ease.inOut): Promise<void> {
    return new Promise((done) => {
      if (dur <= 0) { fn(1); done(); return; }
      this.jobs.push({ t: 0, dur, fn, e, done });
    });
  }

  wait(sec: number): Promise<void> {
    return this.to(sec, () => {}, ease.linear);
  }

  update(dt: number) {
    if (!this.jobs.length) return;
    const finished: Job[] = [];
    for (const j of this.jobs) {
      j.t += dt;
      const k = Math.min(1, j.t / j.dur);
      j.fn(j.e(k));
      if (k >= 1) finished.push(j);
    }
    if (finished.length) {
      this.jobs = this.jobs.filter((j) => !finished.includes(j));
      finished.forEach((j) => j.done());
    }
  }

  // Drops pending jobs without resolving them: their awaiting sequences simply never continue.
  clear() { this.jobs = []; }
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const damp = (a: number, b: number, rate: number, dt: number) => lerp(a, b, 1 - Math.exp(-rate * dt));
export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export function angleLerp(a: number, b: number, t: number) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
