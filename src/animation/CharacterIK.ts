import * as THREE from 'three';
import { solveTwoBone, fabrik, aimBone, rotateWorld } from './IKSolver';
import { Suspension, type Ground } from '../physics/GroundingSystem';
import { TILE_TOP } from '../graphics/NoiseDisplacement';
import { damp } from '../utils/tween';

// Character-level IK. ChefIK corrects the animated Mixamo skeleton after the mixer has run; Limb is the potato's
// two-segment arm or leg. Both only read positions the game has already decided.

const v = () => new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class Limb {
  readonly group = new THREE.Group();
  private a: THREE.Mesh; private b: THREE.Mesh; private joint: THREE.Mesh;
  readonly end: THREE.Mesh;
  private knee = v(); private t = v(); private d = v();
  constructor(readonly l1: number, readonly l2: number, r: number, mat: THREE.Material, end: THREE.Mesh, r2 = r, private aimEnd = false) {
    const mid = (r + r2) / 2, seg = (l: number, a: number, b: number) => new THREE.Mesh(new THREE.CylinderGeometry(b, a, l, 10).translate(0, l / 2, 0), mat);
    this.a = seg(l1, r, mid); this.b = seg(l2, mid, r2); this.joint = new THREE.Mesh(new THREE.SphereGeometry(mid * 1.06, 10, 8), mat); this.end = end;
    this.group.add(this.a, this.b, this.joint, end);
  }
  set(root: THREE.Vector3, target: THREE.Vector3, pole: THREE.Vector3) {
    this.t.copy(target); solveTwoBone(root, this.t, pole, this.l1, this.l2, this.knee);
    this.a.position.copy(root); this.a.quaternion.setFromUnitVectors(UP, this.d.subVectors(this.knee, root).normalize());
    this.b.position.copy(this.knee); this.b.quaternion.setFromUnitVectors(UP, this.d.subVectors(this.t, this.knee).normalize());
    this.joint.position.copy(this.knee); this.end.position.copy(this.t); if (this.aimEnd) this.end.quaternion.copy(this.b.quaternion);
  }
}

interface Leg { up: THREE.Object3D; low: THREE.Object3D; foot: THREE.Object3D }
interface Arm { sh: THREE.Object3D; up: THREE.Object3D; low: THREE.Object3D; hand: THREE.Object3D }

export interface IKGoals {
  look: THREE.Vector3 | null;          // the head and torso track this point
  grab: THREE.Vector3 | null;          // both hands close on this point
  touch: THREE.Vector3 | null;         // the left hand brushes this point if it is within reach
  hold: THREE.Vector3 | null;          // the left hand steadies what the right one carries
  place: boolean;                      // kneel and work on the floor in front
}

export class ChefIK {
  readonly susp = new Suspension({ track: 0.26, stiffness: 95, damping: 11, lean: 0.004, align: 0.55 });
  private legs: Leg[] = []; private arms: Arm[] = [];
  private spine: THREE.Object3D[]; private head: THREE.Object3D | null;
  private yaw = 0; private pitch = 0; private kGrab = 0; private kTouch = 0; private kHold = 0; private kPlace = 0; private crouch = 0;
  private a = v(); private b = v(); private c = v(); private pole = v(); private q = new THREE.Quaternion(); private side = v(); private fwd = v();
  private grabAt = v(); private touchAt = v();
  readonly ok: boolean;
  private posed: THREE.Object3D[]; private rest: THREE.Quaternion[]; private kChase = 0; private t = 0;

  constructor(private root: THREE.Object3D, private model: THREE.Object3D, bone: (n: string) => THREE.Object3D | null) {
    for (const s of ['Left', 'Right']) {
      const up = bone(`${s}UpLeg`), low = bone(`${s}Leg`), foot = bone(`${s}Foot`); if (up && low && foot) this.legs.push({ up, low, foot });
      const sh = bone(`${s}Shoulder`), au = bone(`${s}Arm`), al = bone(`${s}ForeArm`), hand = bone(`${s}Hand`); if (sh && au && al && hand) this.arms.push({ sh, up: au, low: al, hand });
    }
    this.spine = ['Spine', 'Spine1', 'Spine2'].map(bone).filter((b): b is THREE.Object3D => !!b); this.head = bone('Head');
    this.posed = [...this.spine, ...this.legs.flatMap((l) => [l.up, l.low]), ...this.arms.flatMap((a) => [a.sh, a.up, a.low]), ...(this.head ? [this.head] : [])]; this.rest = this.posed.map((b) => b.quaternion.clone());
    this.ok = this.legs.length === 2 && this.arms.length === 2 && this.spine.length > 0 && !!this.head;
  }

  // The mixer skips bones whose clip value did not change, so yesterday's correction would stay in and add up. Bracket
  // mixer.update() with these two: IK always starts from the clean animated pose.
  before() { this.posed.forEach((b, i) => b.quaternion.copy(this.rest[i])); }
  after() { this.posed.forEach((b, i) => this.rest[i].copy(b.quaternion)); }

  // Body height and tilt from the suspension, applied before the limbs are solved. Returns the vertical offset.
  body(ground: Ground | null, g: IKGoals, dt: number) {
    const p = this.a.setFromMatrixPosition(this.root.matrixWorld);
    if (ground) this.susp.update(ground, p.x, p.y, p.z, this.root.rotation.y, dt);
    this.kPlace = damp(this.kPlace, g.place ? 1 : 0, 9, dt);
    this.kGrab = damp(this.kGrab, g.grab ? 1 : 0, 11, dt);
    // Reaching something low means bending the knees; the leg IK keeps both feet where they stand.
    const low = g.grab ? THREE.MathUtils.clamp((1.9 - (g.grab.y - p.y)) * 0.55, 0, 0.62) : 0;
    this.crouch = damp(this.crouch, Math.max(low * (g.grab ? 1 : 0), g.place ? 0.6 : 0), 10, dt);
    return this.susp.y - this.crouch;
  }

  solve(ground: Ground | null, g: IKGoals, dt: number, chase: number, hunch = 0) {
    if (!this.ok) return;
    const W = this.root.matrixWorld, base = this.b.setFromMatrixPosition(W).y;
    this.fwd.setFromMatrixColumn(W, 2).normalize(); this.side.setFromMatrixColumn(W, 0).normalize();

    // Torso: twist and bend toward the target, within limits, shared over three spine bones.
    let ty = 0, tp = 0;
    if (g.look) {
      this.a.setFromMatrixPosition(this.head!.matrixWorld); this.c.subVectors(g.look, this.a);
      const f = this.c.dot(this.fwd), s = this.c.dot(this.side), d = Math.hypot(f, s);
      if (f > -0.4 * d) { ty = THREE.MathUtils.clamp(Math.atan2(s, f), -1.15, 1.15); tp = THREE.MathUtils.clamp(-Math.atan2(this.c.y, d), -0.4, 0.75); }
    }
    this.yaw = damp(this.yaw, ty, 7, dt); this.pitch = damp(this.pitch, tp, 7, dt);
    const bend = this.kGrab * 0.62 + this.kPlace * 0.75 + chase * 0.2 + hunch;
    for (const s of this.spine) { rotateWorld(s, this.q.setFromAxisAngle(this.side, bend / 3)); rotateWorld(s, this.q.setFromAxisAngle(UP, (this.yaw * 0.4) / 3)); }
    // Head: the rest of the turn, so the eyes stay on the potato.
    rotateWorld(this.head!, this.q.setFromAxisAngle(this.side, this.pitch * 0.8 - bend * 0.55)); rotateWorld(this.head!, this.q.setFromAxisAngle(UP, this.yaw * 0.6));

    // Feet: keep the animated stride, add the ground height under each foot, undo the crouch.
    this.legs.forEach((l) => {
      this.a.setFromMatrixPosition(l.up.matrixWorld); this.b.setFromMatrixPosition(l.low.matrixWorld); this.c.setFromMatrixPosition(l.foot.matrixWorld);
      const l1 = this.a.distanceTo(this.b), l2 = this.b.distanceTo(this.c), hit = ground?.cast(this.c.x, this.c.z, base + 0.8);
      const dip = hit ? THREE.MathUtils.clamp(hit.y - TILE_TOP - base, -0.12, 0.35) : 0;
      this.c.y += dip - this.susp.y * (ground ? 1 : 0) + this.crouch;
      this.pole.subVectors(this.b, this.a).addScaledVector(this.fwd, 0.5);     // the knee always bends forward
      const knee = solveTwoBone(this.a, this.c, this.pole, l1, l2, new THREE.Vector3());
      aimBone(l.up, l.low, knee, 1); aimBone(l.low, l.foot, this.c, 1);
    });

    // Arms. In a chase the free hand claws the air ahead and the armed one is cocked over the shoulder, ready to swing.
    this.t += dt; this.kChase = damp(this.kChase, chase > 0.3 && !g.grab && !g.place ? Math.min(1, chase * 1.3) : 0, 6, dt);
    if (this.kChase > 0.02) this.arms.forEach((arm, i) => {
      const L = this.armLength(arm), claw = Math.sin(this.t * 7) * 0.07; this.c.setFromMatrixPosition(arm.up.matrixWorld);
      if (i === 0) this.c.addScaledVector(this.fwd, L * (0.9 + claw)).addScaledVector(this.side, -L * 0.2).addScaledVector(UP, L * (0.05 + claw));
      else this.c.addScaledVector(this.fwd, L * 0.12).addScaledVector(this.side, -L * 0.62).addScaledVector(UP, L * (0.5 + claw * 0.6));
      this.reach(arm, this.c, this.kChase * 0.92);
    });
    if (g.grab) this.grabAt.copy(g.grab);
    if (this.kGrab > 0.02) this.arms.forEach((arm, i) => this.reach(arm, this.c.copy(this.grabAt).addScaledVector(this.side, i === 0 ? 0.3 : -0.3), this.kGrab));
    if (this.kPlace > 0.02) this.arms.forEach((arm, i) => this.reach(arm, this.c.setFromMatrixPosition(W).addScaledVector(this.fwd, 0.85).addScaledVector(this.side, i === 0 ? 0.22 : -0.22).setY(base + 0.25), this.kPlace));
    this.kHold = damp(this.kHold, g.hold ? 1 : 0, 8, dt);
    if (g.hold && this.kHold > 0.02) this.reach(this.arms[0], this.c.copy(g.hold), this.kHold * 0.85);
    // Brushing a door jamb on the way past, only when it is really within reach.
    let near = false;
    if (g.touch) { this.a.setFromMatrixPosition(this.arms[0].up.matrixWorld); near = this.a.distanceTo(g.touch) < this.armLength(this.arms[0]) * 1.25; if (near) this.touchAt.copy(g.touch); }
    this.kTouch = damp(this.kTouch, near ? 1 : 0, 9, dt);
    if (this.kTouch > 0.02 && this.kGrab < 0.3) this.reach(this.arms[0], this.c.copy(this.touchAt), this.kTouch * 0.9);
  }

  private pt = [v(), v(), v(), v()];
  private armLength(a: Arm) { const [s, u, l, h] = this.pt; s.setFromMatrixPosition(a.sh.matrixWorld); u.setFromMatrixPosition(a.up.matrixWorld); l.setFromMatrixPosition(a.low.matrixWorld); h.setFromMatrixPosition(a.hand.matrixWorld); return u.distanceTo(l) + l.distanceTo(h); }
  // Collarbone, upper arm and forearm as one FABRIK chain with a bend limit at each joint.
  private reach(a: Arm, target: THREE.Vector3, k: number) {
    this.armLength(a); fabrik(this.pt, target, 2.3, 8);
    const [, u, l, h] = this.pt, chain: [THREE.Object3D, THREE.Object3D, THREE.Vector3][] = [[a.sh, a.up, u.clone()], [a.up, a.low, l.clone()], [a.low, a.hand, h.clone()]];
    for (const [bone, child, to] of chain) aimBone(bone, child, to, k);
  }
  // How far the nearest hand is from a point (tests use it to prove a grab really touches).
  handGap(p: THREE.Vector3) { return Math.min(...this.arms.map((a) => this.a.setFromMatrixPosition(a.hand.matrixWorld).distanceTo(p))); }
  reset() { this.susp.reset(); this.model.updateMatrixWorld(true); }
}
