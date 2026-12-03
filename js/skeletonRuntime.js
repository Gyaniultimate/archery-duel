import * as THREE from 'three';

/**
 * Expected 55 bone names in exact skin.joints order from black_polo_guy_weapon_ready.glb.
 * Used strictly for validation & exact-name resolution — NEVER renames any bone.
 */
export const EXPECTED_55_BONES = [
  'Hips', 'DEF-spine', 'Spine2', 'Neck', 'Head',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot',
  'RightUpLeg', 'RightLeg', 'RightFoot',
  'LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm',
  'LeftShoulder', 'RightShoulder',
  'LeftArmTwist', 'RightArmTwist',
  'LeftForeArmTwist', 'RightForeArmTwist',
  'LeftHand', 'RightHand',
  'LeftToeBase', 'RightToeBase',
  'LeftThumb1', 'LeftThumb2', 'LeftThumb3',
  'LeftIndex1', 'LeftIndex2', 'LeftIndex3',
  'LeftMiddle1', 'LeftMiddle2', 'LeftMiddle3',
  'LeftRing1', 'LeftRing2', 'LeftRing3',
  'LeftPinky1', 'LeftPinky2', 'LeftPinky3',
  'RightThumb1', 'RightThumb2', 'RightThumb3',
  'RightIndex1', 'RightIndex2', 'RightIndex3',
  'RightMiddle1', 'RightMiddle2', 'RightMiddle3',
  'RightRing1', 'RightRing2', 'RightRing3',
  'RightPinky1', 'RightPinky2', 'RightPinky3'
];

export const WEAPON_NODE_NAMES = [
  'WeaponRoot',
  'RightHand_WeaponGripSocket',
  'LeftHand_WeaponSupportSocket',
  'Weapon_MuzzleSocket',
  'Weapon_StockSocket',
  'RightHand_IK_Target',
  'RightElbow_Pole',
  'LeftHand_IK_Target',
  'LeftElbow_Pole',
  'Weapon_LeftHand_IK_Target',
  'Weapon_RightHand_IK_Target'
];

export const AXIS_HELPER_MESH_NAMES = [
  'axis_X_positive',
  'axis_Y_positive',
  'axis_Z_positive',
  'axis_origin_marker'
];

/**
 * Computes bounding box strictly from skinned character meshes, excluding any
 * baked debug locator meshes (axis_X_positive, etc.).
 */
export function computeSkinnedCharacterBounds(rootObj) {
  rootObj.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const tempBox = new THREE.Box3();
  const helperSet = new Set(AXIS_HELPER_MESH_NAMES);
  let foundSkinned = false;

  rootObj.traverse((node) => {
    if (!node.isMesh || !node.geometry) return;
    if (helperSet.has(node.name)) return;
    if (node.isSkinnedMesh) {
      node.geometry.computeBoundingBox();
      tempBox.copy(node.geometry.boundingBox).applyMatrix4(node.matrixWorld);
      if (isFinite(tempBox.min.y) && isFinite(tempBox.max.y)) {
        box.union(tempBox);
        foundSkinned = true;
      }
    }
  });

  if (foundSkinned) return box;

  // Fallback for non-skinned rigs
  rootObj.traverse((node) => {
    if (!node.isMesh || !node.geometry || helperSet.has(node.name)) return;
    node.geometry.computeBoundingBox();
    tempBox.copy(node.geometry.boundingBox).applyMatrix4(node.matrixWorld);
    if (isFinite(tempBox.min.y) && isFinite(tempBox.max.y)) {
      box.union(tempBox);
    }
  });
  return box.isEmpty() ? new THREE.Box3().setFromObject(rootObj) : box;
}

/**
 * Audits actual JOINTS_0 (skinIndex) and WEIGHTS_0 (skinWeight) attributes on all SkinnedMeshes
 * using skin.joints ordering (skeleton.bones). Never assumes a bone has vertex weights.
 */
export function auditSkinVertexWeights(skinnedMeshes, skinBones) {
  const count = skinBones.length;
  const vertexCounts = new Array(count).fill(0);
  const weightSums = new Array(count).fill(0);
  let totalVertices = 0;
  let invalidWeightSumCount = 0;

  for (const mesh of skinnedMeshes) {
    const geom = mesh.geometry;
    if (!geom) continue;
    const jAttr = geom.attributes.skinIndex;
    const wAttr = geom.attributes.skinWeight;
    if (!jAttr || !wAttr) continue;

    // Build remapping in case a cloned SkinnedMesh has its own skeleton order
    const meshBones = mesh.skeleton?.bones || skinBones;
    const localToPrimary = meshBones.map((b, idx) => {
      const pIdx = skinBones.findIndex(sb => sb.name === b.name);
      return pIdx >= 0 ? pIdx : idx;
    });

    const vCount = jAttr.count;
    totalVertices += vCount;
    for (let v = 0; v < vCount; v++) {
      const j0 = jAttr.getX(v), j1 = jAttr.getY(v), j2 = jAttr.getZ(v), j3 = jAttr.getW(v);
      const w0 = wAttr.getX(v), w1 = wAttr.getY(v), w2 = wAttr.getZ(v), w3 = wAttr.getW(v);
      const sum = w0 + w1 + w2 + w3;
      if (Math.abs(sum - 1.0) > 1e-3) invalidWeightSumCount++;

      const pairs = [[j0, w0], [j1, w1], [j2, w2], [j3, w3]];
      for (const [ji, wi] of pairs) {
        if (wi > 1e-6 && ji >= 0 && ji < localToPrimary.length) {
          const primaryIdx = localToPrimary[ji];
          if (primaryIdx >= 0 && primaryIdx < count) {
            vertexCounts[primaryIdx]++;
            weightSums[primaryIdx] += wi;
          }
        }
      }
    }
  }

  const byName = {};
  const zeroWeightBones = [];
  const weightedBones = [];

  for (let i = 0; i < count; i++) {
    const bone = skinBones[i];
    const hasVertexWeights = vertexCounts[i] > 0;
    byName[bone.name] = {
      skinIndex: i,
      name: bone.name,
      parentName: bone.parent?.isBone ? bone.parent.name : null,
      vertexCount: vertexCounts[i],
      weightSum: Number(weightSums[i].toFixed(3)),
      hasVertexWeights
    };
    if (hasVertexWeights) weightedBones.push(bone.name);
    else zeroWeightBones.push(bone.name);
  }

  return {
    jointCount: count,
    totalVertices,
    invalidWeightSumCount,
    weightedBones,
    zeroWeightBones,
    byName
  };
}

/**
 * Calibrates bone-local orthonormal axes (+X character-right, +Y up, +Z character-forward)
 * directly from the bone's rest world transform and parent world transform.
 * Does NOT assume any fixed local axis convention.
 */
export function calibrateJointFromRestPose(bone, rootObj, anatomicalChildBone = null) {
  if (!bone) return null;
  rootObj.updateMatrixWorld(true);

  const rootWorldQuat = new THREE.Quaternion();
  rootObj.getWorldQuaternion(rootWorldQuat);
  const invRootWorldQuat = rootWorldQuat.clone().invert();

  const boneWorldQuat = new THREE.Quaternion();
  bone.getWorldQuaternion(boneWorldQuat);
  const boneCharQuat = invRootWorldQuat.clone().multiply(boneWorldQuat);
  const invBoneCharQuat = boneCharQuat.clone().invert();

  // Map character-space (+X right, +Y up, +Z forward) into this bone's local rest space
  const localRightAxis   = new THREE.Vector3(1, 0, 0).applyQuaternion(invBoneCharQuat).normalize();
  const localUpAxis      = new THREE.Vector3(0, 1, 0).applyQuaternion(invBoneCharQuat).normalize();
  const localForwardAxis = new THREE.Vector3(0, 0, 1).applyQuaternion(invBoneCharQuat).normalize();

  // Also preserve legacy aliases used by setJointPose (pitch=around +X, roll=around +Z, yaw=around +Y)
  const localPitchAxis = localRightAxis.clone();
  const localRollAxis  = localForwardAxis.clone();
  const localYawAxis   = localUpAxis.clone();

  // Derive true bone direction in local space toward anatomical child (or first child bone)
  let boneDirLocal = new THREE.Vector3(0, 1, 0);
  let segmentLengthWorld = 0;

  const targetChild = anatomicalChildBone || bone.children.find(c => c.isBone) || null;
  if (targetChild) {
    const pStart = new THREE.Vector3();
    const pEnd = new THREE.Vector3();
    bone.getWorldPosition(pStart);
    targetChild.getWorldPosition(pEnd);
    const deltaWorld = pEnd.sub(pStart);
    segmentLengthWorld = deltaWorld.length();
    if (segmentLengthWorld > 1e-6) {
      const invBoneWorldQuat = boneWorldQuat.clone().invert();
      boneDirLocal = deltaWorld.clone().normalize().applyQuaternion(invBoneWorldQuat).normalize();
    }
  }

  return {
    localRightAxis,
    localUpAxis,
    localForwardAxis,
    localPitchAxis,
    localRollAxis,
    localYawAxis,
    boneDirLocal,
    segmentLengthWorld,
    restLocalQuat: bone.quaternion.clone(),
    restLocalPos: bone.position.clone()
  };
}

/**
 * Inspects a cloned GLB character root and builds the full runtime skeleton mapping:
 * - Preserves all 55 bones in exact skin.joints order & hierarchy
 * - Preserves inverseBindMatrices and WEIGHTS_0 untouched
 * - Maps weapon sockets, IK targets, elbow poles, and axis helper meshes
 * - Calibrates all joints from actual rest transforms
 */
export function buildRuntimeSkeletonMap(root, model, animations = []) {
  const skinnedMeshes = [];
  const allBonesByName = new Map();
  const weaponNodes = {};
  const axisHelperMeshes = [];
  const helperNameSet = new Set(AXIS_HELPER_MESH_NAMES);
  const weaponNodeSet = new Set(WEAPON_NODE_NAMES);

  model.traverse((node) => {
    if (node.isSkinnedMesh) {
      skinnedMeshes.push(node);
    }
    if (node.isBone) {
      allBonesByName.set(node.name, node);
    }
    if (weaponNodeSet.has(node.name)) {
      weaponNodes[node.name] = node;
    }
    if (helperNameSet.has(node.name)) {
      node.visible = false; // Hidden during play; toggled via Debug Overlay [V]
      axisHelperMeshes.push(node);
    }
  });

  // Primary skin.joints array from the first SkinnedMesh's skeleton
  const primarySkeleton = skinnedMeshes.find(m => m.skeleton)?.skeleton || null;
  const skinJointsOrder = primarySkeleton ? primarySkeleton.bones.slice() : Array.from(allBonesByName.values());
  const inverseBindMatrices = primarySkeleton ? primarySkeleton.boneInverses : [];

  // Map skinIndex -> Bone and boneName -> skinIndex
  const boneBySkinIndex = new Map();
  const skinIndexByName = new Map();
  skinJointsOrder.forEach((bone, idx) => {
    boneBySkinIndex.set(idx, bone);
    skinIndexByName.set(bone.name, idx);
    allBonesByName.set(bone.name, bone);
  });

  const weightAudit = auditSkinVertexWeights(skinnedMeshes, skinJointsOrder);

  // Verify exact 55-bone match & coordinate convention (+X right, +Y up, +Z forward)
  const missingExpected = EXPECTED_55_BONES.filter(name => !allBonesByName.has(name));
  const isWeaponReady55Rig = missingExpected.length === 0 && skinJointsOrder.length === 55;

  // Determine character-right sign (+1 if RightArm.x > LeftArm.x, else -1 for legacy rigs)
  root.updateMatrixWorld(true);
  const rightArmBone = allBonesByName.get('RightArm');
  const leftArmBone = allBonesByName.get('LeftArm');
  let rightAxisSign = 1; // +X is character-right in black_polo_guy_weapon_ready.glb
  if (rightArmBone && leftArmBone) {
    const rPos = new THREE.Vector3();
    const lPos = new THREE.Vector3();
    rightArmBone.getWorldPosition(rPos);
    leftArmBone.getWorldPosition(lPos);
    rightAxisSign = (rPos.x - lPos.x) >= 0 ? 1 : -1;
  }

  // Calibrate every single bone in skin.joints order, linking arm bones directly to their
  // weighted anatomical joints (skipping zero-weight twist pivots for IK segment vectors)
  const anatomicalChildOverride = {
    LeftArm: allBonesByName.get('LeftForeArm') || null,
    LeftForeArm: allBonesByName.get('LeftHand') || null,
    RightArm: allBonesByName.get('RightForeArm') || null,
    RightForeArm: allBonesByName.get('RightHand') || null,
    LeftUpLeg: allBonesByName.get('LeftLeg') || null,
    LeftLeg: allBonesByName.get('LeftFoot') || null,
    RightUpLeg: allBonesByName.get('RightLeg') || null,
    RightLeg: allBonesByName.get('RightFoot') || null
  };

  const calibratedJoints = {};
  for (const bone of skinJointsOrder) {
    calibratedJoints[bone.name] = calibrateJointFromRestPose(
      bone,
      root,
      anatomicalChildOverride[bone.name] || null
    );
  }

  // Precompute Two-Bone Arm IK chain descriptors (using weighted bones, preserving twist bones!)
  const makeArmChain = (side) => {
    const prefix = side === 'right' ? 'Right' : 'Left';
    const shoulder = allBonesByName.get(`${prefix}Shoulder`) || null;
    const upper    = allBonesByName.get(`${prefix}Arm`) || null;
    const upperTw  = allBonesByName.get(`${prefix}ArmTwist`) || null;
    const fore     = allBonesByName.get(`${prefix}ForeArm`) || null;
    const foreTw   = allBonesByName.get(`${prefix}ForeArmTwist`) || null;
    const hand     = allBonesByName.get(`${prefix}Hand`) || null;
    if (!upper || !fore || !hand) return null;

    const pUpper = new THREE.Vector3();
    const pFore  = new THREE.Vector3();
    const pHand  = new THREE.Vector3();
    upper.getWorldPosition(pUpper);
    fore.getWorldPosition(pFore);
    hand.getWorldPosition(pHand);

    return {
      side,
      shoulder,
      upper,
      upperTwist: upperTw,
      fore,
      foreTwist: foreTw,
      hand,
      upperLength: pUpper.distanceTo(pFore),
      foreLength: pFore.distanceTo(pHand),
      restUpperQuat: upper.quaternion.clone(),
      restUpperTwistQuat: upperTw ? upperTw.quaternion.clone() : null,
      restForeQuat: fore.quaternion.clone(),
      restForeTwistQuat: foreTw ? foreTw.quaternion.clone() : null,
      restHandQuat: hand.quaternion.clone(),
      upperCal: calibratedJoints[upper.name],
      foreCal: calibratedJoints[fore.name],
      handCal: calibratedJoints[hand.name]
    };
  };

  const ikChains = {
    right: makeArmChain('right'),
    left: makeArmChain('left')
  };

  // Locate Weapon_Grip_Close clip if present in GLB animations
  const gripClip = (animations || []).find(c => c.name === 'Weapon_Grip_Close') || null;

  return {
    isWeaponReady55Rig,
    rightAxisSign,
    primarySkeleton,
    skinnedMeshes,
    skinJointsOrder,
    boneBySkinIndex,
    skinIndexByName,
    allBonesByName,
    inverseBindMatrices,
    weightAudit,
    calibratedJoints,
    ikChains,
    weaponNodes,
    axisHelperMeshes,
    gripClip,
    missingExpected
  };
}
