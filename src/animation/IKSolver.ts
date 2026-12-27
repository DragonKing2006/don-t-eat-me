import * as THREE from 'three';

// Inverse kinematics. solveTwoBone is the closed-form solution for arms and legs with a pole direction;
// fabrik handles longer chains. aimBone writes a solved joint back to a skeleton.

const d = new THREE.Vector3(), pl = new THREE.Vector3();

// Joint position for a two-segment limb from `root` to `target`. The target is clamped to the limb's reach (in place).
export function solveTwoBone(root: THREE.Vector3, target: THREE.Vector3, pole: THREE.Vector3, l1: number, l2: number, out: THREE.Vector3): THREE.Vector3 {
  d.subVectors(target, root);
  const len = Math.max(1e-4, d.length()), L = Math.min(Math.max(len, Math.abs(l1 - l2) + 1e-3), (l1 + l2) * 0.999);
  d.divideScalar(len); target.copy(root).addScaledVector(d, L);
  const a = (l1 * l1 - l2 * l2 + L * L) / (2 * L), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  pl.copy(pole).addScaledVector(d, -pole.dot(d));
  if (pl.lengthSq() < 1e-8) pl.set(d.y, -d.x, 0.01);
  return out.copy(root).addScaledVector(d, a).addScaledVector(pl.normalize(), h);
}

// Forward And Backward Reaching IK over joint positions, with a limit on how far each segment may bend from the last.
export function fabrik(p: THREE.Vector3[], target: THREE.Vector3, maxBend = 2.2, iterations = 8, tol = 0.004) {
  const n = p.length, len = p.slice(1).map((q, i) => q.distanceTo(p[i])), root = p[0].clone(), reach = len.reduce((a, b) => a + b, 0), t = target.clone();
  if (root.distanceTo(t) > reach * 0.998) t.sub(root).setLength(reach * 0.998).add(root);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), cos = Math.cos(maxBend);
  for (let k = 0; k < iterations && p[n - 1].distanceTo(t) > tol; k++) {
    p[n - 1].copy(t);
    for (let i = n - 2; i >= 0; i--) { a.subVectors(p[i], p[i + 1]).setLength(len[i]); p[i].copy(p[i + 1]).add(a); }
    p[0].copy(root);
    for (let i = 1; i < n; i++) {
      a.subVectors(p[i], p[i - 1]).normalize();
      if (i > 1) { b.subVectors(p[i - 1], p[i - 2]).normalize(); const c = a.dot(b); if (c < cos) { a.addScaledVector(b, -c).normalize().multiplyScalar(Math.sin(maxBend)).addScaledVector(b, cos); } }
      p[i].copy(p[i - 1]).addScaledVector(a, len[i - 1]);
    }
  }
}

const A = new THREE.Vector3(), B = new THREE.Vector3(), W = new THREE.Quaternion(), PQ = new THREE.Quaternion(), D = new THREE.Quaternion(), ID = new THREE.Quaternion();
// Turns `bone` (world space) so its child moves from where it is to `to`. `k` blends the correction in.
export function aimBone(bone: THREE.Object3D, child: THREE.Object3D, to: THREE.Vector3, k: number) {
  bone.updateWorldMatrix(true, false); child.updateWorldMatrix(true, false);
  A.setFromMatrixPosition(bone.matrixWorld); B.setFromMatrixPosition(child.matrixWorld).sub(A).normalize();
  D.setFromUnitVectors(B, A.negate().add(to).normalize());
  if (k < 1) D.copy(ID.clone().slerp(D, k));
  rotateWorld(bone, D);
}
export function rotateWorld(bone: THREE.Object3D, q: THREE.Quaternion) {
  bone.getWorldQuaternion(W); bone.parent!.getWorldQuaternion(PQ).invert();
  bone.quaternion.copy(PQ.multiply(q).multiply(W)); bone.updateMatrixWorld(true);
}
