import * as THREE from 'three';

const assistAngle = THREE.MathUtils.degToRad(3.5);
const minimumAlignment = Math.cos(assistAngle);
const maxDistance = 36;
const maxStrength = 0.70;

export class MobileAimAssist {
  constructor() {
    this.forward = new THREE.Vector3();
    this.torso = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.offset = new THREE.Vector3();
    this.weaponPosition = new THREE.Vector3();
    this.rotation = new THREE.Matrix4();
    this.targetRotation = new THREE.Quaternion();
    this.raycaster = new THREE.Raycaster(undefined, undefined, 0, maxDistance);
  }

  apply(camera, opponents, environment, weaponAnchor) {
    const living = opponents.filter(opponent => opponent.combatState.alive);
    if (!living.length) return false;

    camera.getWorldDirection(this.forward);
    weaponAnchor.getWorldPosition(this.weaponPosition);
    let bestAlignment = minimumAlignment;
    for (const opponent of living) {
      const torso = opponent.hitboxes.find(box => box.userData.limbId === 'torso');
      if (!torso) continue;
      torso.getWorldPosition(this.torso);
      this.offset.subVectors(this.torso, camera.position);
      const distance = this.offset.length();
      if (distance < 0.1 || distance > maxDistance) continue;
      const alignment = this.forward.dot(this.offset) / distance;
      if (alignment <= bestAlignment) continue;
      if (environment && (!environment.hasLineOfSight(camera.position, this.torso)
        || !environment.hasLineOfSight(this.weaponPosition, this.torso))) continue;
      bestAlignment = alignment;
      this.target.copy(this.torso);
    }
    if (bestAlignment === minimumAlignment) return false;

    // Keep a deliberate hitbox aim, including a head or limb within the assist cone.
    const activeHitboxes = living.flatMap(opponent => opponent.hitboxes.filter(box =>
      !opponent.combatState.limbs[box.userData.limbId]?.severed
    ));
    this.raycaster.set(camera.position, this.forward);
    const [directHit] = this.raycaster.intersectObjects(activeHitboxes, false);
    if (directHit && (!environment || environment.hasLineOfSight(camera.position, directHit.point))) return false;

    const angle = Math.acos(Math.min(1, bestAlignment));
    const strength = maxStrength * (1 - (angle / assistAngle) ** 2);
    // Correct the rendered view while keeping the player's manual camera angles intact.
    this.rotation.lookAt(camera.position, this.target, camera.up);
    this.targetRotation.setFromRotationMatrix(this.rotation);
    camera.quaternion.slerp(this.targetRotation, strength);
    return true;
  }
}
