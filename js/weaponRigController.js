import * as THREE from 'three';
import { SHOTGUN_CONFIG } from './config.js?v=12';
import { solveTwoBoneArmIK } from './ikSolver.js';

const _v1 = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _worldUp = new THREE.Vector3(0, 1, 0);

/**
 * Per-weapon socket offsets in world meters relative to RightHand_WeaponGripSocket
 * (+X right, +Y up, +Z forward along weapon barrel/aim).
 */
const WEAPON_SOCKET_SPECS = {
  shotgun: {
    rightHandOffset: new THREE.Vector3(0, 0, 0),
    leftHandOffset:  new THREE.Vector3(0, -0.015, 0.30),
    muzzleOffset:    new THREE.Vector3(0, 0.036, 0.86),
    stockOffset:     new THREE.Vector3(0, -0.025, -0.24),
    gripClose: 0.92
  },
  bow: {
    rightHandOffset: new THREE.Vector3(0, 0, 0),
    leftHandOffset:  new THREE.Vector3(0, 0.02, -0.16), // Dynamically pulled back to cheek nock during draw
    muzzleOffset:    new THREE.Vector3(0, 0.03, 0.25),
    stockOffset:     new THREE.Vector3(0, 0, -0.18),
    gripClose: 0.90
  },
  sword: {
    rightHandOffset: new THREE.Vector3(0, 0, 0),
    leftHandOffset:  new THREE.Vector3(0, 0, -0.11),
    muzzleOffset:    new THREE.Vector3(0, 0, 1.22),
    stockOffset:     new THREE.Vector3(0, 0, -0.17),
    gripClose: 0.95
  }
};

/**
 * Coordinates the full upper-body weapon & animation pipeline for the 55-bone weapon-ready rig:
 *  - Sideways archery stance (+X bow arm fully extended, -X draw arm pulled cleanly to cheek with raised elbow pole)
 *  - Bow release follow-through (draw hand flicks back, fingers briefly open, then smoothly re-nocks)
 *  - Shotgun recoil + animated pump-action rack via Left Arm Two-Bone IK on Weapon_LeftHand_IK_Target
 *  - Sword kinetic torso/shoulder/arm slash arc
 *  - Weapon_Grip_Close 30-channel finger animation
 */
export class WeaponRigController {
  constructor(rig) {
    this.rig = rig;
    this.runtime = rig.runtime;

    this.weights = {
      idle: 1,
      walk: 0,
      run: 0,
      aim: 0,
      grip: 0.85
    };

    // Spring-damped recoil & follow-through states
    this.recoilKick = 0;
    this.recoilVel = 0;
    this.bowReleaseTimer = 0;   // 0.35s follow-through after releasing arrow
    this.shotgunPumpTimer = 0;
    this.shotgunForend = null;
    this.shotgunForendRestZ = 0;
    this.breathPhase = Math.random() * Math.PI * 2;
    this.swayPhase = 0;

    // Socket attachment container mounted directly to RightHand_WeaponGripSocket
    this.socketMount = new THREE.Group();
    this.socketMount.name = 'Runtime_WeaponSocketMount';
    this.attachedWeaponObj = null;
    this.attachedWeaponType = null;

    const gripSocket = this.runtime?.weaponNodes?.RightHand_WeaponGripSocket || rig.bones.handR || rig.wrapper;
    gripSocket.add(this.socketMount);
    const invScale = rig.modelScale > 1e-4 ? (1 / rig.modelScale) : 1;
    this.socketMount.scale.setScalar(invScale);

    // Finger grip AnimationMixer bound to GLB's 30-channel Weapon_Grip_Close clip
    this.mixer = null;
    this.gripAction = null;
    this.gripClipDuration = 0.35;
    if (this.runtime?.gripClip) {
      this.mixer = new THREE.AnimationMixer(rig.model);
      this.gripAction = this.mixer.clipAction(this.runtime.gripClip);
      this.gripClipDuration = this.runtime.gripClip.duration || 0.35;
      this.gripAction.play();
      this.gripAction.paused = true;
      this.gripAction.enabled = true;
      this.gripAction.setEffectiveWeight(1.0);
    }

    this.lastTelemetry = {
      rightIK: null,
      leftIK: null,
      rightTargetWorld: new THREE.Vector3(),
      leftTargetWorld: new THREE.Vector3(),
      rightPoleWorld: new THREE.Vector3(),
      leftPoleWorld: new THREE.Vector3(),
      muzzleWorld: new THREE.Vector3(),
      gripSocketWorld: new THREE.Vector3(),
      nockWorld: new THREE.Vector3(),
      weaponType: 'bow',
      gripWeight: 0,
      weights: { ...this.weights }
    };
  }

  attachWeapon(weaponObj, weaponType, forend = null) {
    if (this.attachedWeaponObj && this.attachedWeaponObj !== weaponObj) {
      this.detachWeapon();
    }
    this.shotgunForend = forend;
    if (forend) this.shotgunForendRestZ = forend.position.z;
    this.attachedWeaponObj = weaponObj;
    this.attachedWeaponType = weaponType;
    if (weaponObj) {
      weaponObj.position.set(0, 0, 0);
      weaponObj.rotation.set(0, 0, 0);
      weaponObj.scale.set(1, 1, 1);
      if (weaponObj.parent !== this.socketMount) {
        this.socketMount.add(weaponObj);
      }
      weaponObj.visible = true;
    }
  }

  detachWeapon() {
    if (this.shotgunForend) this.shotgunForend.position.z = this.shotgunForendRestZ;
    this.shotgunForend = null;
    this.shotgunPumpTimer = 0;
    this.bowReleaseTimer = 0;
    this.recoilKick = 0;
    this.recoilVel = 0;
    if (this.attachedWeaponObj) {
      this.socketMount.remove(this.attachedWeaponObj);
      this.attachedWeaponObj = null;
    }
    this.attachedWeaponType = null;
  }

  triggerRecoil(strength = 1.0, weaponType = null) {
    this.recoilVel += strength * 15.0;
    this.recoilKick = Math.min(1.4, this.recoilKick + strength * 0.48);

    const wType = weaponType || this.attachedWeaponType;
    if (wType === 'bow') {
      this.bowReleaseTimer = 0.36;
    } else if (wType === 'shotgun') {
      this.shotgunPumpTimer = SHOTGUN_CONFIG.PUMP_DURATION;
    }
  }

  /**
   * Synchronizes WeaponRoot and its child sockets with RightHand_WeaponGripSocket
   * and the live weapon state (bowstring draw depth or shotgun pump stroke).
   */
  _syncWeaponSockets(weaponType, drawAmount = 0, pumpOffsetZ = 0, bowNockWorldOverride = null) {
    const nodes = this.runtime?.weaponNodes;
    if (!nodes) return;

    const spec = WEAPON_SOCKET_SPECS[weaponType] || WEAPON_SOCKET_SPECS.shotgun;
    const invS = this.rig.modelScale > 1e-4 ? (1 / this.rig.modelScale) : 1;

    if (nodes.WeaponRoot && nodes.RightHand_WeaponGripSocket) {
      nodes.WeaponRoot.position.copy(nodes.RightHand_WeaponGripSocket.position);
      nodes.WeaponRoot.quaternion.copy(nodes.RightHand_WeaponGripSocket.quaternion);
      nodes.WeaponRoot.scale.set(1, 1, 1);
    }

    if (nodes.Weapon_RightHand_IK_Target) {
      nodes.Weapon_RightHand_IK_Target.position.copy(spec.rightHandOffset).multiplyScalar(invS);
      nodes.Weapon_RightHand_IK_Target.quaternion.identity();
    }

    if (nodes.Weapon_MuzzleSocket) {
      nodes.Weapon_MuzzleSocket.position.copy(spec.muzzleOffset).multiplyScalar(invS);
    }

    if (nodes.Weapon_StockSocket) {
      nodes.Weapon_StockSocket.position.copy(spec.stockOffset).multiplyScalar(invS);
    }

    this.rig.root.updateMatrixWorld(true);

    if (nodes.Weapon_LeftHand_IK_Target) {
      if (weaponType === 'bow' && bowNockWorldOverride && nodes.WeaponRoot) {
        // Place Weapon_LeftHand_IK_Target cleanly at the exact bowstring nock point in world space!
        _v1.copy(bowNockWorldOverride);
        nodes.WeaponRoot.worldToLocal(_v1);
        nodes.Weapon_LeftHand_IK_Target.position.copy(_v1);
        nodes.Weapon_LeftHand_IK_Target.quaternion.identity();
      } else {
        const leftOff = spec.leftHandOffset.clone();
        if (weaponType === 'shotgun') {
          leftOff.z += pumpOffsetZ; // Pump-action forend slide!
        } else if (weaponType === 'bow') {
          leftOff.z = -(0.14 + drawAmount * 0.34);
        }
        nodes.Weapon_LeftHand_IK_Target.position.copy(leftOff).multiplyScalar(invS);
        nodes.Weapon_LeftHand_IK_Target.quaternion.identity();
      }
    }

    this.rig.root.updateMatrixWorld(true);
  }

  _setNodeWorldPos(node, worldPos) {
    if (!node || !node.parent) return;
    node.parent.updateMatrixWorld(true);
    _v1.copy(worldPos);
    node.parent.worldToLocal(_v1);
    node.position.copy(_v1);
    node.updateMatrixWorld(true);
  }

  update({
    dt,
    weaponType = 'bow',
    isMoving = false,
    isRunning = false,
    isAiming = false,
    isBlocking = false,
    drawAmount = 0,
    swingProgress = 0,
    swingCombo = 0,
    aimPoint = null,
    facingAngle = 0,
    severedLimbs = null,
    hasWeapon = true,
    alive = true
  }) {
    if (!this.rig || !this.runtime) return;

    this.breathPhase += dt * 2.3;
    if (isMoving) {
      this.swayPhase += dt * (isRunning ? 12.0 : 8.5);
    }

    // Spring-damper recoil recovery
    const stiffness = 135;
    const damping = 17;
    const accel = -stiffness * this.recoilKick - damping * this.recoilVel;
    this.recoilVel += accel * dt;
    this.recoilKick = Math.max(0, this.recoilKick + this.recoilVel * dt);
    if (this.recoilKick < 0.001 && Math.abs(this.recoilVel) < 0.01) {
      this.recoilKick = 0;
      this.recoilVel = 0;
    }

    if (this.bowReleaseTimer > 0) this.bowReleaseTimer = Math.max(0, this.bowReleaseTimer - dt);
    if (this.shotgunPumpTimer > 0) this.shotgunPumpTimer = Math.max(0, this.shotgunPumpTimer - dt);

    // Smooth animation state blending
    const canHold = alive && hasWeapon;
    const targetAim  = (canHold && (isAiming || this.recoilKick > 0.06 || this.bowReleaseTimer > 0.05)) ? 1 : 0;
    const targetRun  = (alive && isMoving && isRunning && !isAiming) ? 1 : 0;
    const targetWalk = (alive && isMoving && !isRunning) ? 1 : 0;
    const targetIdle = (alive && !isMoving && !isAiming) ? 1 : 0;

    this.weights.aim  = THREE.MathUtils.damp(this.weights.aim,  targetAim,  12, dt);
    this.weights.run  = THREE.MathUtils.damp(this.weights.run,  targetRun,  10, dt);
    this.weights.walk = THREE.MathUtils.damp(this.weights.walk, targetWalk, 10, dt);
    this.weights.idle = THREE.MathUtils.damp(this.weights.idle, targetIdle, 10, dt);

    // Finger grip curl via Weapon_Grip_Close (briefly relaxes on bow string release!)
    const spec = WEAPON_SOCKET_SPECS[weaponType] || WEAPON_SOCKET_SPECS.shotgun;
    let targetGrip = canHold ? (spec.gripClose * (0.76 + 0.24 * this.weights.aim)) : 0.08;
    if (weaponType === 'bow' && this.bowReleaseTimer > 0.12) {
      targetGrip = 0.28; // Fingers visibly release the bowstring!
    }
    this.weights.grip = THREE.MathUtils.damp(this.weights.grip, targetGrip, 18, dt);

    if (!alive) {
      this._applyFingerGrip(0.05);
      return;
    }

    const rSign = this.runtime.rightAxisSign; // +1 in black_polo_guy_weapon_ready.glb (+X = RightArm)
    const rootQuat = new THREE.Quaternion().setFromAxisAngle(_worldUp, facingAngle);
    const charRight   = new THREE.Vector3(rSign, 0, 0).applyQuaternion(rootQuat);
    const charForward = new THREE.Vector3(0, 0, 1).applyQuaternion(rootQuat);
    const charUp      = new THREE.Vector3(0, 1, 0);

    const rootPos = this.rig.root.position;
    const chestAnchor = rootPos.clone().addScaledVector(charUp, 1.38 + this.rig.wrapper.position.y);

    let aimDirWorld = charForward.clone();
    if (aimPoint) {
      _v1.subVectors(aimPoint, chestAnchor);
      if (_v1.lengthSq() > 0.04) aimDirWorld.copy(_v1).normalize();
    }
    // Right-handed screenRight = aimDir × worldUp (+X when aiming along -Z, which is the LeftArm draw-shoulder side!)
    const screenRight = new THREE.Vector3().crossVectors(aimDirWorld, _worldUp);
    if (screenRight.lengthSq() < 1e-4) screenRight.set(1, 0, 0);
    else screenRight.normalize();

    const aimPitch = Math.asin(THREE.MathUtils.clamp(aimDirWorld.y, -0.78, 0.78));
    const aimWorldYaw = Math.atan2(aimDirWorld.x, aimDirWorld.z);
    let yawDelta = aimWorldYaw - facingAngle;
    while (yawDelta > Math.PI) yawDelta -= Math.PI * 2;
    while (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
    const clampedYaw = THREE.MathUtils.clamp(yawDelta, -1.15, 1.15);

    // ---------------------------------------------------------
    // 1. Spine / Chest / Neck / Head Animation (using 55-bone hierarchy)
    // ---------------------------------------------------------
    const breathPitch = Math.sin(this.breathPhase) * 0.018 * this.weights.idle;
    const runLeanPitch = 0.16 * this.weights.run + 0.04 * this.weights.walk;
    const aimSpinePitch = -aimPitch * 0.25 * this.weights.aim - this.recoilKick * 0.14;

    // Slight chest opening during full bow draw + crisp follow-through on release
    const bowDrawTwist = (weaponType === 'bow' && canHold)
      ? (-0.18 * drawAmount * this.weights.aim + (this.bowReleaseTimer > 0 ? 0.08 * (this.bowReleaseTimer / 0.36) : 0))
      : 0;
    const swingTwist = (weaponType === 'sword' && swingProgress > 0)
      ? Math.sin((swingProgress - 0.5) * Math.PI) * 0.48 * (swingCombo % 2 === 0 ? 1 : -1)
      : 0;

    this._setCalibratedRotation('DEF-spine', runLeanPitch * 0.45 + breathPitch - this.recoilKick * 0.05, 0, clampedYaw * 0.12 * this.weights.aim);
    this._setCalibratedRotation('Spine2',    runLeanPitch * 0.55 + aimSpinePitch, 0, clampedYaw * 0.24 * this.weights.aim + bowDrawTwist + swingTwist);
    this._setCalibratedRotation('Neck',     -aimPitch * 0.28 * this.weights.aim, 0, clampedYaw * 0.26 * this.weights.aim);
    this._setCalibratedRotation('Head',     -aimPitch * 0.48 * this.weights.aim, 0, clampedYaw * 0.44 * this.weights.aim);

    this.rig.root.updateMatrixWorld(true);

    // If character lost an arm and dropped their weapon -> natural unarmed hanging arm swing
    const rightArmSevered = Boolean(severedLimbs?.armR?.severed);
    const leftArmSevered  = Boolean(severedLimbs?.armL?.severed);
    if (!hasWeapon) {
      this._poseRelaxedArms(rightArmSevered, leftArmSevered, isMoving, isRunning, false);
      this._applyFingerGrip(0.08);
      this.rig.root.updateMatrixWorld(true);
      return;
    }

    // ALWAYS seed the arms with the natural relaxed hanging-down pose first!
    // When NOT aiming (aim=0), IK weight blends smoothly to 0 so arms stay relaxed & down at sides
    // with natural walking/sprinting swing — and smoothly raise into perfect Two-Bone IK when aiming!
    this._poseRelaxedArms(rightArmSevered, leftArmSevered, isMoving, isRunning, true);
    this.rig.root.updateMatrixWorld(true);

    // Read live world shoulder & head positions for anatomically accurate IK targets!
    const rShoulderPos = new THREE.Vector3();
    const lShoulderPos = new THREE.Vector3();
    const headPos = new THREE.Vector3();
    if (this.runtime.ikChains.right?.upper) this.runtime.ikChains.right.upper.getWorldPosition(rShoulderPos);
    else rShoulderPos.copy(chestAnchor).addScaledVector(charRight, 0.2);
    if (this.runtime.ikChains.left?.upper) this.runtime.ikChains.left.upper.getWorldPosition(lShoulderPos);
    else lShoulderPos.copy(chestAnchor).addScaledVector(charRight, -0.2);
    const headBone = this.runtime.allBonesByName.get('Head');
    if (headBone) headBone.getWorldPosition(headPos);
    else headPos.copy(rootPos).addScaledVector(charUp, 1.52);

    const swayX = Math.sin(this.swayPhase) * (0.024 * this.weights.walk + 0.044 * this.weights.run);
    const swayY = Math.abs(Math.cos(this.swayPhase)) * (0.018 * this.weights.walk + 0.036 * this.weights.run);
    const breathY = Math.sin(this.breathPhase) * 0.012;

    const nodes = this.runtime.weaponNodes;
    let rightTargetWorld = new THREE.Vector3();
    let leftTargetWorld = new THREE.Vector3();
    let rightPoleWorld = new THREE.Vector3();
    let leftPoleWorld = new THREE.Vector3();
    let weaponAimDir = aimDirWorld.clone();
    let pumpOffsetZ = 0;

    // ---------------------------------------------------------
    // 2. Weapon-Specific Anatomical IK Targets & Poles
    // ---------------------------------------------------------
    if (weaponType === 'bow') {
      // === VERIFIED 3D ARCHERY POSE ===
      // Right Arm (Bow Arm, local +X, front shoulder): extended straight forward holding the recurve bow
      // Left Arm  (Draw Arm, local -X, back shoulder on +screenRight): pulled BACKWARD behind shoulder
      //           in 3D with elbow pointing cleanly backward & outward while pinching arrow against string!
      const idleBowPos = rShoulderPos.clone()
        .addScaledVector(charForward, 0.30)
        .addScaledVector(charRight,   0.12 + swayX)
        .addScaledVector(charUp,     -0.22 + breathY + swayY);

      const aimBowPos = rShoulderPos.clone()
        .addScaledVector(aimDirWorld, 0.42 - this.recoilKick * 0.03)
        .addScaledVector(screenRight, 0.24)
        .addScaledVector(charUp,      0.06 + this.recoilKick * 0.03);

      rightTargetWorld.copy(idleBowPos).lerp(aimBowPos, this.weights.aim);

      const idleBowDir = charForward.clone().addScaledVector(charUp, -0.20).normalize();
      weaponAimDir.copy(idleBowDir).lerp(aimDirWorld, this.weights.aim).normalize();
      if (this.recoilKick > 0.001) {
        weaponAimDir.addScaledVector(charUp, this.recoilKick * 0.12).normalize();
      }

      // Draw hand (LeftHand) target:
      // At drawAmount=0 (ready): near the bowstring center behind the bow riser
      // At drawAmount=1 (full draw): pulled BACKWARD behind draw shoulder (+screenRight, -aimDir) in 3D!
      const undrawnNock = rightTargetWorld.clone()
        .addScaledVector(weaponAimDir, -0.22)
        .addScaledVector(screenRight, 0.05);

      const fullDrawNock = lShoulderPos.clone()
        .addScaledVector(weaponAimDir, -0.15) // Pulled BACKWARD behind the draw shoulder!
        .addScaledVector(screenRight,   0.11) // Cleanly OUTSIDE the torso/head!
        .addScaledVector(charUp,        0.06);

      // Follow-through snap slightly further back on arrow release
      const releaseFollow = this.bowReleaseTimer > 0
        ? Math.sin((this.bowReleaseTimer / 0.36) * Math.PI) * 0.11
        : 0;

      const drawnNock = undrawnNock.clone().lerp(fullDrawNock, THREE.MathUtils.clamp(drawAmount, 0, 1));
      if (releaseFollow > 0.001) {
        drawnNock.addScaledVector(weaponAimDir, -releaseFollow).addScaledVector(screenRight, releaseFollow * 0.5);
      }

      const idleLeftPos = lShoulderPos.clone()
        .addScaledVector(charForward, 0.20)
        .addScaledVector(charRight,  -0.08 - swayX * 0.4)
        .addScaledVector(charUp,     -0.26 + breathY);

      leftTargetWorld.copy(idleLeftPos).lerp(drawnNock, Math.max(this.weights.aim, drawAmount));

      // Right Elbow Pole (Bow Arm): cleanly outward on bow-arm side (-screenRight) & slightly down
      rightPoleWorld.copy(rShoulderPos)
        .addScaledVector(weaponAimDir, 0.18)
        .addScaledVector(screenRight, -0.55)
        .addScaledVector(charUp,      -0.25);

      // Left Elbow Pole (Draw Arm): FAR BACKWARD (-weaponAimDir) & OUTWARD (+screenRight) & slightly UP!
      // Verified mathematically: puts solvedLeftElbow +0.24m behind shoulder & +0.27m outside body!
      leftPoleWorld.copy(lShoulderPos)
        .addScaledVector(weaponAimDir, -0.85)
        .addScaledVector(screenRight,   0.75)
        .addScaledVector(charUp,        0.22);
    } else if (weaponType === 'shotgun') {
      // === SHOTGUN POSE + PUMP-ACTION RACK ANIMATION ===
      if (this.shotgunPumpTimer > 0) {
        const pNorm = 1 - (this.shotgunPumpTimer / SHOTGUN_CONFIG.PUMP_DURATION);
        if (pNorm > 0.28 && pNorm < 0.92) {
          const stroke = (pNorm - 0.28) / 0.64;
          pumpOffsetZ = -Math.sin(stroke * Math.PI) * 0.12;
        }
      }
      if (this.shotgunForend) this.shotgunForend.position.z = this.shotgunForendRestZ + pumpOffsetZ;

      const idlePos = rShoulderPos.clone()
        .addScaledVector(charForward, 0.26)
        .addScaledVector(charRight,  -0.02 + swayX)
        .addScaledVector(charUp,     -0.22 + breathY + swayY);

      const runPos = rShoulderPos.clone()
        .addScaledVector(charForward, 0.24)
        .addScaledVector(charRight,  -0.14 + swayX)
        .addScaledVector(charUp,     -0.24 + swayY);

      const aimPos = rShoulderPos.clone()
        .addScaledVector(aimDirWorld, 0.25 - this.recoilKick * 0.11)
        .addScaledVector(screenRight,  0.04)
        .addScaledVector(charUp,      -0.06 + this.recoilKick * 0.045);

      rightTargetWorld.copy(idlePos)
        .lerp(runPos, this.weights.run)
        .lerp(aimPos, this.weights.aim);

      const idleDir = charForward.clone()
        .addScaledVector(charRight, -0.32 * this.weights.run - 0.12 * this.weights.idle)
        .addScaledVector(charUp, -0.14)
        .normalize();
      weaponAimDir.copy(idleDir).lerp(aimDirWorld, this.weights.aim).normalize();
      if (this.recoilKick > 0.001) {
        weaponAimDir.addScaledVector(charUp, this.recoilKick * 0.26).normalize();
      }

      rightPoleWorld.copy(rShoulderPos)
        .addScaledVector(charRight, 0.45)
        .addScaledVector(charUp, -0.32)
        .addScaledVector(charForward, -0.18);

      leftPoleWorld.copy(lShoulderPos)
        .addScaledVector(charRight, -0.42)
        .addScaledVector(charUp, -0.34)
        .addScaledVector(charForward, 0.08);
    } else {
      // === SWORD COMBAT POSE ===
      const idlePos = rShoulderPos.clone()
        .addScaledVector(charForward, 0.28)
        .addScaledVector(charRight,   0.08 + swayX)
        .addScaledVector(charUp,     -0.28 + breathY + swayY);

      const aimPos = isBlocking
        ? rShoulderPos.clone().addScaledVector(charForward, 0.34).addScaledVector(charRight, -0.10).addScaledVector(charUp, -0.02)
        : rShoulderPos.clone().addScaledVector(charForward, 0.34).addScaledVector(charRight,  0.04).addScaledVector(charUp, -0.10);

      rightTargetWorld.copy(idlePos).lerp(aimPos, this.weights.aim);

      if (swingProgress > 0) {
        const sweep = Math.sin((swingProgress - 0.5) * Math.PI);
        const dirSign = (swingCombo % 2 === 0) ? 1 : -1;
        rightTargetWorld
          .addScaledVector(charRight, -sweep * 0.36 * dirSign)
          .addScaledVector(charUp, 0.22 - swingProgress * 0.34)
          .addScaledVector(charForward, 0.16);
        weaponAimDir.copy(aimDirWorld)
          .addScaledVector(charRight, -sweep * 1.15 * dirSign)
          .addScaledVector(charUp, 0.38 - swingProgress * 0.58)
          .normalize();
      } else if (isBlocking) {
        weaponAimDir.copy(charForward).multiplyScalar(0.35)
          .addScaledVector(charRight, -0.68)
          .addScaledVector(charUp, 0.65)
          .normalize();
      } else {
        weaponAimDir.copy(charForward).multiplyScalar(0.82)
          .addScaledVector(charUp, 0.45)
          .addScaledVector(charRight, 0.16)
          .normalize();
      }

      rightPoleWorld.copy(rShoulderPos)
        .addScaledVector(charRight, 0.48)
        .addScaledVector(charUp, -0.26)
        .addScaledVector(charForward, -0.22);

      leftPoleWorld.copy(lShoulderPos)
        .addScaledVector(charRight, -0.48)
        .addScaledVector(charUp, -0.26)
        .addScaledVector(charForward, -0.18);
    }

    const weaponWorldQuat = new THREE.Quaternion();
    _m4.lookAt(new THREE.Vector3(0, 0, 0), weaponAimDir.clone().negate(), _worldUp);
    weaponWorldQuat.setFromRotationMatrix(_m4);

    this._setNodeWorldPos(nodes.RightHand_IK_Target, rightTargetWorld);
    this._setNodeWorldPos(nodes.RightElbow_Pole, rightPoleWorld);
    this._setNodeWorldPos(nodes.LeftElbow_Pole, leftPoleWorld);

    // ---------------------------------------------------------
    // 3. Solve Right Arm Two-Bone IK -> RightHand_IK_Target
    //    Smoothly blended by aim/action weight so arms hang relaxed & down when NOT aiming!
    // ---------------------------------------------------------
    const rightIKWeight = (weaponType === 'bow')
      ? Math.max(this.weights.aim, drawAmount)
      : (weaponType === 'sword'
        ? Math.max(this.weights.aim, swingProgress > 0 ? 1 : 0, isBlocking ? 1 : 0)
        : Math.max(this.weights.aim, this.recoilKick > 0.04 ? 1 : 0, this.shotgunPumpTimer > 0 ? 1 : 0));

    let rightIKRes = null;
    if (!rightArmSevered && this.runtime.ikChains.right && rightIKWeight > 0.01) {
      rightIKRes = solveTwoBoneArmIK({
        rig: this.rig,
        chain: this.runtime.ikChains.right,
        targetWorldPos: rightTargetWorld,
        poleWorldPos: rightPoleWorld,
        handWorldQuat: weaponWorldQuat,
        weight: rightIKWeight
      });
    }

    // ---------------------------------------------------------
    // 4. Sync Weapon Sockets (WeaponRoot, Muzzle, Stock, Left/Right IK Targets)
    // ---------------------------------------------------------
    this._syncWeaponSockets(
      weaponType,
      drawAmount,
      pumpOffsetZ,
      weaponType === 'bow' ? leftTargetWorld : null
    );

    if (weaponType !== 'bow') {
      if (nodes.Weapon_LeftHand_IK_Target) {
        nodes.Weapon_LeftHand_IK_Target.getWorldPosition(leftTargetWorld);
      } else {
        leftTargetWorld.copy(rightTargetWorld).addScaledVector(weaponAimDir, 0.28);
      }
    }
    this._setNodeWorldPos(nodes.LeftHand_IK_Target, leftTargetWorld);

    // ---------------------------------------------------------
    // 5. Solve Left Arm Two-Bone IK -> Weapon_LeftHand_IK_Target
    //    Hangs completely relaxed & down when NOT aiming!
    // ---------------------------------------------------------
    const leftIKWeight = (weaponType === 'bow')
      ? Math.max(this.weights.aim, drawAmount)
      : (weaponType === 'shotgun'
        ? Math.max(this.weights.aim, this.recoilKick > 0.04 ? 1 : 0, this.shotgunPumpTimer > 0 ? 1 : 0)
        : (isBlocking ? 0.9 * this.weights.aim : (swingProgress > 0 ? 0.25 : 0)));

    let leftIKRes = null;
    if (!leftArmSevered && this.runtime.ikChains.left && leftIKWeight > 0.01) {
      leftIKRes = solveTwoBoneArmIK({
        rig: this.rig,
        chain: this.runtime.ikChains.left,
        targetWorldPos: leftTargetWorld,
        poleWorldPos: leftPoleWorld,
        handWorldQuat: weaponWorldQuat,
        weight: leftIKWeight
      });
    }

    // ---------------------------------------------------------
    // 6. Apply Finger Grip Animation (Weapon_Grip_Close)
    // ---------------------------------------------------------
    this._applyFingerGrip(this.weights.grip);
    this.rig.root.updateMatrixWorld(true);

    // Lock telemetry nockWorld directly to the actual solved LeftHand bone position!
    if (leftIKRes?.wristPos) {
      this.lastTelemetry.nockWorld.copy(leftIKRes.wristPos);
    } else if (this.runtime.ikChains.left?.hand) {
      this.runtime.ikChains.left.hand.getWorldPosition(this.lastTelemetry.nockWorld);
    } else {
      this.lastTelemetry.nockWorld.copy(leftTargetWorld);
    }

    // Update live telemetry
    if (nodes.Weapon_MuzzleSocket) {
      nodes.Weapon_MuzzleSocket.getWorldPosition(this.lastTelemetry.muzzleWorld);
    } else {
      this.lastTelemetry.muzzleWorld.copy(rightTargetWorld).addScaledVector(weaponAimDir, 0.7);
    }
    if (nodes.RightHand_WeaponGripSocket) {
      nodes.RightHand_WeaponGripSocket.getWorldPosition(this.lastTelemetry.gripSocketWorld);
    } else {
      this.lastTelemetry.gripSocketWorld.copy(rightTargetWorld);
    }

    this.lastTelemetry.rightIK = rightIKRes;
    this.lastTelemetry.leftIK = leftIKRes;
    this.lastTelemetry.rightTargetWorld.copy(rightTargetWorld);
    this.lastTelemetry.leftTargetWorld.copy(leftTargetWorld);
    this.lastTelemetry.rightPoleWorld.copy(rightPoleWorld);
    this.lastTelemetry.leftPoleWorld.copy(leftPoleWorld);
    this.lastTelemetry.weaponType = weaponType;
    this.lastTelemetry.gripWeight = this.weights.grip;
    this.lastTelemetry.weights = { ...this.weights };
  }

  /**
   * Natural relaxed hanging-down arm pose when NOT aiming (plus contralateral opposite-stride
   * arm-swing during walking and sprinting!).
   */
  _poseRelaxedArms(rightSevered, leftSevered, isMoving, isRunning, holdingWeapon = true) {
    // Swing arms naturally opposite the legs during walk/sprint:
    // When sin(phase) > 0, Left leg swings forward (-pitch), so Right arm swings forward (-pitch)
    // and Left arm swings backward (+pitch).
    const swingAmp = isMoving ? (isRunning ? 0.72 : 0.36) : 0;
    const swing = Math.sin(this.swayPhase) * swingAmp;
    const elbowBend = isMoving ? (isRunning ? -0.65 : -0.26) : -0.14;

    if (!rightSevered) {
      // Right arm hangs cleanly DOWN at the right side (-0.16 roll tucks the GLB A-pose inward)
      const rightSwing = holdingWeapon ? swing * 0.55 : swing;
      const rightElbow = holdingWeapon ? (isRunning ? -0.52 : -0.24) : elbowBend;
      this._setCalibratedRotation('RightArm', -rightSwing - (holdingWeapon ? 0.08 : 0), -0.16, 0);
      this._setCalibratedRotation('RightForeArm', rightElbow, 0, 0);
      this._setCalibratedRotation('RightHand', holdingWeapon ? 0.12 : 0, 0, 0);
    }
    if (!leftSevered) {
      // Left arm hangs completely relaxed & DOWN at the left side (+0.16 roll tucks A-pose inward)
      this._setCalibratedRotation('LeftArm', swing, 0.16, 0);
      this._setCalibratedRotation('LeftForeArm', elbowBend, 0, 0);
      this._setCalibratedRotation('LeftHand', 0, 0, 0);
    }
  }

  _setCalibratedRotation(boneName, pitchRad, rollRad, yawRad) {
    const bone = this.runtime.allBonesByName.get(boneName);
    const cal = this.runtime.calibratedJoints[boneName];
    if (!bone || !cal) return;

    _q1.setFromAxisAngle(cal.localRightAxis, pitchRad);
    _q2.setFromAxisAngle(cal.localForwardAxis, rollRad);
    const qYaw = new THREE.Quaternion().setFromAxisAngle(cal.localUpAxis, yawRad);
    bone.quaternion.copy(cal.restLocalQuat).multiply(_q1).multiply(_q2).multiply(qYaw);
  }

  _applyFingerGrip(gripAmount) {
    if (!this.mixer || !this.gripAction) return;
    const clamped = THREE.MathUtils.clamp(gripAmount, 0, 1);
    this.gripAction.time = clamped * this.gripClipDuration;
    this.mixer.update(0);
  }

  getMuzzleWorldPosition(out = new THREE.Vector3()) {
    const muzzle = this.runtime?.weaponNodes?.Weapon_MuzzleSocket;
    if (muzzle) {
      muzzle.getWorldPosition(out);
      return out;
    }
    return out.copy(this.lastTelemetry.muzzleWorld);
  }
}
