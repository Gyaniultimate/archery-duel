import * as THREE from 'three';

const _pShoulder = new THREE.Vector3();
const _pElbow = new THREE.Vector3();
const _pWrist = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _toPole = new THREE.Vector3();
const _dirTarget = new THREE.Vector3();
const _bendNormal = new THREE.Vector3();
const _bendAxisInPlane = new THREE.Vector3();
const _solvedElbow = new THREE.Vector3();
const _curUpperDir = new THREE.Vector3();
const _desUpperDir = new THREE.Vector3();
const _curForeDir = new THREE.Vector3();
const _desForeDir = new THREE.Vector3();
const _qDelta = new THREE.Quaternion();
const _qWorld = new THREE.Quaternion();
const _qParentWorld = new THREE.Quaternion();
const _qDesiredWorld = new THREE.Quaternion();
const _qDesiredLocal = new THREE.Quaternion();
const _qPreIKUpper = new THREE.Quaternion();
const _qPreIKFore = new THREE.Quaternion();
const _qPreIKHand = new THREE.Quaternion();

/**
 * Analytic world-space Two-Bone Arm IK solver with Elbow Pole target control.
 *
 * Works cleanly on the 55-bone weapon-ready rig where:
 *   UpperBone (RightArm / LeftArm) -> TwistBone (0-weight) -> ForeBone (RightForeArm / LeftForeArm)
 *   -> ForeTwistBone (0-weight) -> HandBone (RightHand / LeftHand)
 *
 * Preserves all bone names/hierarchy and keeps zero-weight twist bones cleanly in rest pose
 * while driving the weighted UpperBone, ForeBone, and HandBone.
 *
 * Returns diagnostic metrics (reach error, elbow position) for validation & debug visualization.
 */
export function solveTwoBoneArmIK({
  rig,
  chain,
  targetWorldPos,
  poleWorldPos,
  handWorldQuat = null,
  weight = 1.0
}) {
  if (!rig || !chain || weight <= 0.001) {
    return { solved: false, reachError: 0, elbowPos: null, wristPos: null };
  }

  const { upper, upperTwist, fore, foreTwist, hand } = chain;

  // Save pre-IK rotations for smooth animation blending
  _qPreIKUpper.copy(upper.quaternion);
  _qPreIKFore.copy(fore.quaternion);
  _qPreIKHand.copy(hand.quaternion);

  // Keep intermediate zero-weight twist bones cleanly in rest orientation
  if (upperTwist && chain.restUpperTwistQuat) upperTwist.quaternion.copy(chain.restUpperTwistQuat);
  if (foreTwist && chain.restForeTwistQuat) foreTwist.quaternion.copy(chain.restForeTwistQuat);

  // Start from rest pose on the arm chain so IK is deterministic and free of frame-to-frame twist drift
  upper.quaternion.copy(chain.restUpperQuat);
  fore.quaternion.copy(chain.restForeQuat);
  hand.quaternion.copy(chain.restHandQuat);
  rig.root.updateMatrixWorld(true);

  upper.getWorldPosition(_pShoulder);
  fore.getWorldPosition(_pElbow);
  hand.getWorldPosition(_pWrist);

  const L1 = _pShoulder.distanceTo(_pElbow);
  const L2 = _pElbow.distanceTo(_pWrist);
  if (L1 < 1e-5 || L2 < 1e-5) {
    return { solved: false, reachError: 0, elbowPos: _pElbow.clone(), wristPos: _pWrist.clone() };
  }

  // Vector from shoulder to target, clamped within reachable shell
  _toTarget.subVectors(targetWorldPos, _pShoulder);
  const rawDist = _toTarget.length();
  const minDist = Math.abs(L1 - L2) + 0.008;
  const maxDist = (L1 + L2) - 0.004;
  const d = THREE.MathUtils.clamp(rawDist, minDist, maxDist);

  if (rawDist > 1e-5) {
    _dirTarget.copy(_toTarget).divideScalar(rawDist);
  } else {
    _dirTarget.set(0, -1, 0);
  }

  // Project pole direction perpendicular to _dirTarget to establish the exact elbow bend plane
  _toPole.subVectors(poleWorldPos, _pShoulder);
  const poleProj = _toPole.dot(_dirTarget);
  _bendAxisInPlane.copy(_toPole).addScaledVector(_dirTarget, -poleProj);

  if (_bendAxisInPlane.lengthSq() < 1e-6) {
    // Degenerate pole collinear with target: pick safe backward-outward fallback
    _bendAxisInPlane.set(chain.side === 'right' ? 1 : -1, -0.3, -1);
    const fp = _bendAxisInPlane.dot(_dirTarget);
    _bendAxisInPlane.addScaledVector(_dirTarget, -fp);
  }
  _bendAxisInPlane.normalize();

  // Law of Cosines for shoulder angle alpha (angle between target line and upper arm)
  const cosAlpha = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

  // Solved elbow world position in the pole plane
  _solvedElbow
    .copy(_pShoulder)
    .addScaledVector(_dirTarget, L1 * cosAlpha)
    .addScaledVector(_bendAxisInPlane, L1 * sinAlpha);

  // ---------------------------------------------------
  // 1. Solve Upper Arm (RightArm / LeftArm)
  // ---------------------------------------------------
  _curUpperDir.subVectors(_pElbow, _pShoulder).normalize();
  _desUpperDir.subVectors(_solvedElbow, _pShoulder).normalize();

  _qDelta.setFromUnitVectors(_curUpperDir, _desUpperDir);
  upper.getWorldQuaternion(_qWorld);
  _qDesiredWorld.copy(_qDelta).multiply(_qWorld);

  // Twist upper arm around _desUpperDir so natural elbow hinge aligns toward pole plane
  upper.parent.getWorldQuaternion(_qParentWorld);
  _qDesiredLocal.copy(_qParentWorld).invert().multiply(_qDesiredWorld);
  upper.quaternion.copy(_qDesiredLocal);
  upper.updateMatrixWorld(true);

  // Re-evaluate actual elbow and wrist world positions after upper arm rotation
  fore.getWorldPosition(_pElbow);
  hand.getWorldPosition(_pWrist);

  // ---------------------------------------------------
  // 2. Solve Forearm (RightForeArm / LeftForeArm)
  // ---------------------------------------------------
  const solvedTarget = _pShoulder.clone().addScaledVector(_dirTarget, d);
  _curForeDir.subVectors(_pWrist, _pElbow).normalize();
  _desForeDir.subVectors(solvedTarget, _pElbow).normalize();

  _qDelta.setFromUnitVectors(_curForeDir, _desForeDir);
  fore.getWorldQuaternion(_qWorld);
  _qDesiredWorld.copy(_qDelta).multiply(_qWorld);

  fore.parent.getWorldQuaternion(_qParentWorld);
  _qDesiredLocal.copy(_qParentWorld).invert().multiply(_qDesiredWorld);
  fore.quaternion.copy(_qDesiredLocal);
  fore.updateMatrixWorld(true);

  // ---------------------------------------------------
  // 3. Align Hand orientation if specified
  // ---------------------------------------------------
  if (handWorldQuat) {
    hand.parent.getWorldQuaternion(_qParentWorld);
    _qDesiredLocal.copy(_qParentWorld).invert().multiply(handWorldQuat);
    hand.quaternion.copy(_qDesiredLocal);
  }

  // Smooth blend between pre-IK base pose and solved IK pose
  if (weight < 0.999) {
    upper.quaternion.copy(_qPreIKUpper).slerp(upper.quaternion, weight);
    fore.quaternion.copy(_qPreIKFore).slerp(fore.quaternion, weight);
    hand.quaternion.copy(_qPreIKHand).slerp(hand.quaternion, weight);
  }

  rig.root.updateMatrixWorld(true);

  fore.getWorldPosition(_pElbow);
  hand.getWorldPosition(_pWrist);
  const reachError = _pWrist.distanceTo(targetWorldPos);

  return {
    solved: true,
    reachError,
    clampedReach: rawDist > maxDist,
    elbowPos: _pElbow.clone(),
    wristPos: _pWrist.clone(),
    shoulderPos: _pShoulder.clone()
  };
}
