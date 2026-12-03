import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { LIMB_CONFIG, TEAM_COLORS } from './config.js';
import {
  computeSkinnedCharacterBounds,
  buildRuntimeSkeletonMap
} from './skeletonRuntime.js';

export function computeMeshOnlyBounds(rootObj) {
  return computeSkinnedCharacterBounds(rootObj);
}

function findBone(allBones, exactNames, patterns) {
  for (const exact of exactNames) {
    const found = allBones.find(b => b.name === exact);
    if (found) return found;
  }
  for (const pat of patterns) {
    const found = allBones.find(b => pat.test(b.name));
    if (found) return found;
  }
  return null;
}

/**
 * Fallback articulated rig used ONLY if black_polo_guy_weapon_ready.glb fails to load.
 * Matches +X character-right, +Y up, +Z forward.
 */
export function createFallbackBaseScene(bodyColor = 0x455a64, accentColor = 0x90a4ae) {
  const root = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.55 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xd7a88c, roughness: 0.65 });
  const visorMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.35, metalness: 0.3 });

  const makeBone = (name, x, y, z) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    return b;
  };

  const hips = makeBone('Hips', 0, 0.94, 0);
  root.add(hips);

  const spine = makeBone('DEF-spine', 0, 0.12, 0);
  hips.add(spine);

  const chest = makeBone('Spine2', 0, 0.24, 0);
  spine.add(chest);
  const torsoMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.38, 6, 12), bodyMat);
  torsoMesh.position.set(0, -0.02, 0);
  chest.add(torsoMesh);

  const neck = makeBone('Neck', 0, 0.25, 0);
  chest.add(neck);

  const head = makeBone('Head', 0, 0.11, 0);
  neck.add(head);
  const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 14), skinMat);
  headMesh.position.set(0, 0.10, 0);
  head.add(headMesh);
  const visorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.045, 0.05), visorMat);
  visorMesh.position.set(0, 0.12, 0.115);
  head.add(visorMesh);

  // +X = Character-Right, -X = Character-Left
  const buildArm = (side) => {
    const sign = side === 'R' ? 1 : -1;
    const prefix = side === 'R' ? 'Right' : 'Left';
    const shoulder = makeBone(`${prefix}Shoulder`, sign * 0.12, 0.16, 0);
    const upper = makeBone(`${prefix}Arm`, sign * 0.11, 0, 0);
    const upperMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.20, 6, 10), bodyMat);
    upperMesh.position.set(0, -0.14, 0);
    upper.add(upperMesh);

    const fore = makeBone(`${prefix}ForeArm`, 0, -0.28, 0);
    const foreMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.19, 6, 10), skinMat);
    foreMesh.position.set(0, -0.13, 0);
    fore.add(foreMesh);

    const hand = makeBone(`${prefix}Hand`, 0, -0.26, 0);
    const handMesh = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), skinMat);
    hand.add(handMesh);

    if (side === 'R') {
      const socket = new THREE.Object3D();
      socket.name = 'RightHand_WeaponGripSocket';
      socket.position.set(0, -0.015, 0.035);
      hand.add(socket);
    }

    fore.add(hand);
    upper.add(fore);
    shoulder.add(upper);
    chest.add(shoulder);
  };
  buildArm('L');
  buildArm('R');

  const buildLeg = (side) => {
    const sign = side === 'R' ? 1 : -1;
    const prefix = side === 'R' ? 'Right' : 'Left';
    const thigh = makeBone(`${prefix}UpLeg`, sign * 0.105, -0.02, 0);
    const thighMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.32, 6, 10), bodyMat);
    thighMesh.position.set(0, -0.22, 0);
    thigh.add(thighMesh);

    const shin = makeBone(`${prefix}Leg`, 0, -0.45, 0);
    const shinMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.34, 6, 10), bodyMat);
    shinMesh.position.set(0, -0.22, 0);
    shin.add(shinMesh);

    const foot = makeBone(`${prefix}Foot`, 0, -0.45, 0);
    shin.add(foot);

    thigh.add(shin);
    hips.add(thigh);
  };
  buildLeg('L');
  buildLeg('R');

  return root;
}

/**
 * Clones the supplied GLB without renaming any bones or altering inverseBindMatrices/WEIGHTS_0,
 * scales the skinned character cleanly to 1.75m, and builds the complete runtime skeleton map.
 */
export function buildRigInstance(sourceScene, isFallback = false, animations = []) {
  const root = new THREE.Group();
  const wrapper = new THREE.Group();
  const model = isFallback ? sourceScene.clone(true) : SkeletonUtils.clone(sourceScene);

  // Measure strictly skinned meshes (ignoring axis_X/Y/Z_positive debug helpers)
  const rawBox = computeSkinnedCharacterBounds(model);
  const rawHeight = rawBox.max.y - rawBox.min.y;
  const targetHeight = 1.75;
  const scale = rawHeight > 0.01 ? targetHeight / rawHeight : 1.0;

  model.scale.setScalar(scale);
  const scaledBox = computeSkinnedCharacterBounds(model);
  model.position.set(
    -(scaledBox.min.x + scaledBox.max.x) * 0.5,
    -scaledBox.min.y,
    -(scaledBox.min.z + scaledBox.max.z) * 0.5
  );

  model.traverse((node) => {
    if (node.isMesh) {
      node.castShadow = true;
      node.receiveShadow = true;
      node.frustumCulled = false;
    }
  });

  wrapper.add(model);
  root.add(wrapper);
  root.updateMatrixWorld(true);

  // Build full 55-bone runtime mapping, skin.joints weight audit, and joint calibration
  const runtime = buildRuntimeSkeletonMap(root, model, animations);
  const allBones = runtime.skinJointsOrder;

  // Resolve locomotion & dismemberment aliases by EXACT 55-bone names first
  const bones = {
    hips:      findBone(allBones, ['Hips'],       [/def-spine_1$/i, /hips/i, /pelvis/i]),
    spine:     findBone(allBones, ['DEF-spine'],  [/def-spine001/i, /spine1/i, /def-spine$/i]),
    chest:     findBone(allBones, ['Spine2'],     [/def-spine002/i, /spine2/i]),
    neck:      findBone(allBones, ['Neck'],       [/def-spine004/i, /neck/i]),
    head:      findBone(allBones, ['Head'],       [/def-spine006/i, /head/i]),
    thighL:    findBone(allBones, ['LeftUpLeg'],  [/def-thighl/i, /thigh\.l/i, /leftupleg/i]),
    thighR:    findBone(allBones, ['RightUpLeg'], [/def-thighr/i, /thigh\.r/i, /rightupleg/i]),
    shinL:     findBone(allBones, ['LeftLeg'],    [/def-shinl/i, /shin\.l/i, /leftleg/i]),
    shinR:     findBone(allBones, ['RightLeg'],   [/def-shinr/i, /shin\.r/i, /rightleg/i]),
    footL:     findBone(allBones, ['LeftFoot'],   [/leftfoot/i, /foot\.l/i]),
    footR:     findBone(allBones, ['RightFoot'],  [/rightfoot/i, /foot\.r/i]),
    upperArmL: findBone(allBones, ['LeftArm'],    [/def-upper_arml/i, /upper_arm\.l/i, /leftarm/i]),
    upperArmR: findBone(allBones, ['RightArm'],   [/def-upper_armr/i, /upper_arm\.r/i, /rightarm/i]),
    foreArmL:  findBone(allBones, ['LeftForeArm'],  [/def-forearml/i, /forearm\.l/i, /leftforearm/i]),
    foreArmR:  findBone(allBones, ['RightForeArm'], [/def-forearmr/i, /forearm\.r/i, /rightforearm/i]),
    handL:     findBone(allBones, ['LeftHand'],   [/def-handl/i, /hand\.l/i, /lefthand/i]),
    handR:     findBone(allBones, ['RightHand'],  [/def-handr/i, /hand\.r/i, /righthand/i])
  };

  // Reuse calibrated axes from runtime so locomotion & legacy callers stay 100% compatible
  const restQuats = {};
  const boneAxes = {};
  for (const [key, bone] of Object.entries(bones)) {
    if (bone) {
      const cal = runtime.calibratedJoints[bone.name];
      restQuats[key] = cal ? cal.restLocalQuat.clone() : bone.quaternion.clone();
      boneAxes[key] = cal || null;
    }
  }

  return { root, wrapper, model, modelScale: scale, bones, restQuats, boneAxes, runtime };
}

/**
 * Attaches torso + 5 limb hitboxes to any rig (preserving 3-hit limb dismemberment
 * & 4-hit fatal head decapitation on the 55-bone GLB).
 */
export function attachHitboxesToRig(rig, fighterId, team = 'B') {
  const hitboxes = [];
  const hitboxMat = new THREE.MeshBasicMaterial({ visible: false });

  const torsoBox = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.65, 0.28), hitboxMat);
  torsoBox.position.set(0, 1.15, 0);
  torsoBox.userData = { fighterId, team, limbId: 'torso' };
  rig.wrapper.add(torsoBox);
  hitboxes.push(torsoBox);

  for (const cfg of LIMB_CONFIG) {
    const bone = rig.bones[cfg.boneKey];
    const axes = rig.boneAxes[cfg.boneKey];
    const hb = new THREE.Mesh(new THREE.BoxGeometry(...cfg.size), hitboxMat);
    hb.userData = { fighterId, team, limbId: cfg.id };

    if (bone) {
      const invS = 1 / rig.modelScale;
      hb.scale.setScalar(invS);
      const dir = axes ? axes.boneDirLocal : new THREE.Vector3(0, 1, 0);
      const offsetLen = cfg.offset[1];
      hb.position.set(
        (cfg.offset[0] + dir.x * offsetLen) * invS,
        (dir.y * offsetLen) * invS,
        (cfg.offset[2] + dir.z * offsetLen) * invS
      );
      bone.add(hb);
    } else {
      const fallbackY = cfg.id === 'head' ? 1.65 : (cfg.id.startsWith('arm') ? 1.25 : 0.45);
      const fallbackX = cfg.id.endsWith('R') ? 0.25 : (cfg.id.endsWith('L') ? -0.25 : 0);
      hb.position.set(fallbackX, fallbackY, 0);
      rig.wrapper.add(hb);
    }
    hitboxes.push(hb);
  }

  return hitboxes;
}

/**
 * Adds a sleek team-colored ground halo and overhead marker so Team A, Team B,
 * and the Enemy Commander are unmistakable even when sharing one uploaded .glb model.
 */
export function attachTeamMarker(rig, team, isPlayer = false, isCommander = false) {
  const palette = TEAM_COLORS[team] || TEAM_COLORS.B;
  const color = isPlayer
    ? palette.playerRing
    : (isCommander && palette.commanderRing ? palette.commanderRing : palette.ring);

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(isCommander ? 0.42 : 0.36, isCommander ? 0.56 : 0.48, 24),
    new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: (isPlayer || isCommander) ? 0.9 : 0.65,
      depthWrite: false
    })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.02;
  rig.root.add(ring);

  const marker = new THREE.Mesh(
    new THREE.OctahedronGeometry((isPlayer || isCommander) ? 0.1 : 0.07, 0),
    new THREE.MeshBasicMaterial({ color })
  );
  marker.position.y = isCommander ? 2.18 : 2.08;
  rig.wrapper.add(marker);

  return { ring, marker };
}

const _qPitch = new THREE.Quaternion();
const _qRoll  = new THREE.Quaternion();
const _qYaw   = new THREE.Quaternion();
const crouchLegCosine = Math.cos(1.16);

export function setJointPose(rig, key, pitchRad, rollRad = 0, yawRad = 0) {
  const bone = rig.bones[key];
  const rest = rig.restQuats[key];
  const axes = rig.boneAxes[key];
  if (!bone || !rest || !axes) return;

  _qPitch.setFromAxisAngle(axes.localPitchAxis, pitchRad);
  _qRoll.setFromAxisAngle(axes.localRollAxis, rollRad);
  _qYaw.setFromAxisAngle(axes.localYawAxis, yawRad);
  bone.quaternion.copy(rest).multiply(_qPitch).multiply(_qRoll).multiply(_qYaw);
}

export function setLegPose(rig, side, thigh, knee, foot, crouch) {
  const stride = 1 - 0.62 * crouch;
  // Blending the cosine tracks the pelvis drop and keeps the idle feet near the ground.
  const bend = Math.acos(THREE.MathUtils.lerp(1, crouchLegCosine, crouch));
  setJointPose(rig, `thigh${side}`, thigh * stride - bend);
  setJointPose(rig, `shin${side}`, knee * stride + 2 * bend);
  setJointPose(rig, `foot${side}`, foot * stride - bend);
}

/**
 * Points any limb segment toward a direction defined in character-root local space
 * (+X = character-right, +Y = Up, +Z = Forward).
 */
export function setLimbCharDirection(rig, key, charDir, extraPitch = 0) {
  const bone = rig.bones[key];
  const rest = rig.restQuats[key];
  const axes = rig.boneAxes[key];
  if (!bone || !rest || !axes) return;

  bone.quaternion.copy(rest);
  rig.root.updateMatrixWorld(true);

  const rootWorldQuat = new THREE.Quaternion();
  rig.root.getWorldQuaternion(rootWorldQuat);
  const invRootWorldQuat = rootWorldQuat.clone().invert();

  const parentWorldQuat = new THREE.Quaternion();
  bone.parent.getWorldQuaternion(parentWorldQuat);

  const parentCharQuat = invRootWorldQuat.clone().multiply(parentWorldQuat);

  const currentCharDir = axes.boneDirLocal.clone()
    .applyQuaternion(rest)
    .applyQuaternion(parentCharQuat)
    .normalize();

  const alignCharQuat = new THREE.Quaternion().setFromUnitVectors(
    currentCharDir,
    charDir.clone().normalize()
  );

  const pitchQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), extraPitch);
  const finalCharQuat = pitchQuat.multiply(alignCharQuat).multiply(parentCharQuat).multiply(rest);

  bone.quaternion.copy(parentCharQuat).invert().multiply(finalCharQuat);
}
