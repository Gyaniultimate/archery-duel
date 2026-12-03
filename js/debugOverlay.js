import * as THREE from 'three';

const AXIS_JOINTS = [
  'Hips', 'Spine2', 'Head',
  'RightArm', 'RightForeArm', 'RightHand',
  'LeftArm', 'LeftForeArm', 'LeftHand'
];

/**
 * Interactive 3D Debug Visualizer for:
 *  - All 55 skeleton bones & joints (Cyan = weighted deforming bones, Amber = 0-weight bones)
 *  - Bone-local RGB axes (+X red right, +Y green up, +Z blue forward)
 *  - IK Targets (RightHand_IK_Target, LeftHand_IK_Target, Weapon_Right/LeftHand_IK_Target)
 *  - Elbow Poles (RightElbow_Pole, LeftElbow_Pole) + elbow-to-pole tether lines
 *  - Weapon Sockets (RightHand_WeaponGripSocket, Weapon_MuzzleSocket, Weapon_StockSocket)
 *  - Baked GLB axis helper meshes (axis_X/Y/Z_positive)
 */
export class RigDebugOverlay {
  constructor(scene) {
    this.scene = scene;
    this.enabled = false;
    this.group = new THREE.Group();
    this.group.name = 'RigDebugOverlay';
    this.group.visible = false;
    scene.add(this.group);

    this.jointSpheres = [];
    this.boneLinePositions = null;
    this.boneLines = null;
    this.axisLinePositions = null;
    this.axisLineColors = null;
    this.axisLines = null;
    this.poleTetherPositions = null;
    this.poleTetherLines = null;

    this.markers = {};
    this._builtForRig = null;

    this._createMarkers();
  }

  _createMarkers() {
    const makeSphere = (color, r = 0.036) => {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(r, 10, 10),
        new THREE.MeshBasicMaterial({ color, wireframe: true, depthTest: false })
      );
      m.renderOrder = 999;
      this.group.add(m);
      return m;
    };

    const makePole = (color) => {
      const m = new THREE.Mesh(
        new THREE.ConeGeometry(0.042, 0.09, 4),
        new THREE.MeshBasicMaterial({ color, depthTest: false })
      );
      m.renderOrder = 999;
      this.group.add(m);
      return m;
    };

    const makeCube = (color, s = 0.035) => {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(s, s, s),
        new THREE.MeshBasicMaterial({ color, depthTest: false })
      );
      m.renderOrder = 999;
      this.group.add(m);
      return m;
    };

    this.markers = {
      rightIK:      makeSphere(0xff00ff, 0.042), // Magenta: RightHand_IK_Target
      leftIK:       makeSphere(0x00ffff, 0.042), // Cyan: LeftHand_IK_Target
      wepRightIK:   makeCube(0xff80ab, 0.028),   // Pink cube: Weapon_RightHand_IK_Target
      wepLeftIK:    makeCube(0x84ffff, 0.028),   // Aqua cube: Weapon_LeftHand_IK_Target
      rightPole:    makePole(0xffea00),          // Yellow cone: RightElbow_Pole
      leftPole:     makePole(0xffd600),          // Yellow cone: LeftElbow_Pole
      gripSocket:   makeCube(0x69f0ae, 0.032),   // Green cube: RightHand_WeaponGripSocket
      muzzleSocket: makeCube(0xff9100, 0.034),   // Orange cube: Weapon_MuzzleSocket
      stockSocket:  makeCube(0x90a4ae, 0.028)    // Slate cube: Weapon_StockSocket
    };

    // Pole tether lines: RightElbow->RightPole, LeftElbow->LeftPole
    this.poleTetherPositions = new Float32Array(4 * 3);
    const poleGeo = new THREE.BufferGeometry();
    poleGeo.setAttribute('position', new THREE.BufferAttribute(this.poleTetherPositions, 3));
    this.poleTetherLines = new THREE.LineSegments(
      poleGeo,
      new THREE.LineBasicMaterial({ color: 0xffea00, depthTest: false })
    );
    this.poleTetherLines.renderOrder = 998;
    this.poleTetherLines.frustumCulled = false;
    this.group.add(this.poleTetherLines);

    // Local axes line segments for AXIS_JOINTS (3 axes * 2 verts per joint)
    const axisVertCount = AXIS_JOINTS.length * 6;
    this.axisLinePositions = new Float32Array(axisVertCount * 3);
    this.axisLineColors = new Float32Array(axisVertCount * 3);
    for (let i = 0; i < AXIS_JOINTS.length; i++) {
      const base = i * 18;
      // +X Red
      this.axisLineColors[base + 0] = 1; this.axisLineColors[base + 3] = 1;
      // +Y Green
      this.axisLineColors[base + 7] = 1; this.axisLineColors[base + 10] = 1;
      // +Z Blue
      this.axisLineColors[base + 14] = 1; this.axisLineColors[base + 17] = 1;
    }
    const axisGeo = new THREE.BufferGeometry();
    axisGeo.setAttribute('position', new THREE.BufferAttribute(this.axisLinePositions, 3));
    axisGeo.setAttribute('color', new THREE.BufferAttribute(this.axisLineColors, 3));
    this.axisLines = new THREE.LineSegments(
      axisGeo,
      new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false })
    );
    this.axisLines.renderOrder = 998;
    this.axisLines.frustumCulled = false;
    this.group.add(this.axisLines);
  }

  _rebuildForRig(rig) {
    for (const s of this.jointSpheres) this.group.remove(s.mesh);
    this.jointSpheres = [];
    if (this.boneLines) {
      this.group.remove(this.boneLines);
      this.boneLines.geometry.dispose();
      this.boneLines = null;
    }

    const runtime = rig?.runtime;
    if (!runtime) return;

    const weightedMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, depthTest: false });
    const zeroWeightMat = new THREE.MeshBasicMaterial({ color: 0xffab00, depthTest: false });
    const sphereGeo = new THREE.SphereGeometry(0.016, 6, 6);

    let edgeCount = 0;
    for (const bone of runtime.skinJointsOrder) {
      const info = runtime.weightAudit.byName[bone.name];
      const hasWeights = info ? info.hasVertexWeights : false;
      const mesh = new THREE.Mesh(sphereGeo, hasWeights ? weightedMat : zeroWeightMat);
      mesh.renderOrder = 997;
      this.group.add(mesh);
      this.jointSpheres.push({ bone, mesh, hasWeights });
      if (bone.parent && bone.parent.isBone) edgeCount++;
    }

    this.boneLinePositions = new Float32Array(Math.max(1, edgeCount) * 6);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(this.boneLinePositions, 3));
    this.boneLines = new THREE.LineSegments(
      lineGeo,
      new THREE.LineBasicMaterial({ color: 0x40c4ff, depthTest: false })
    );
    this.boneLines.renderOrder = 996;
    this.boneLines.frustumCulled = false;
    this.group.add(this.boneLines);
    this._builtForRig = rig;
  }

  setEnabled(enabled, rig = null) {
    this.enabled = enabled;
    this.group.visible = enabled;
    if (rig?.runtime?.axisHelperMeshes) {
      for (const m of rig.runtime.axisHelperMeshes) {
        m.visible = enabled;
      }
    }
    const panel = document.getElementById('rig-debug-panel');
    if (panel) panel.classList.toggle('hidden', !enabled);
  }

  toggle(rig = null) {
    this.setEnabled(!this.enabled, rig);
    return this.enabled;
  }

  update(rig, weaponController) {
    if (!this.enabled || !rig || !rig.runtime) return;
    if (this._builtForRig !== rig) {
      this._rebuildForRig(rig);
    }

    const runtime = rig.runtime;
    const p1 = new THREE.Vector3();
    const p2 = new THREE.Vector3();
    const qWorld = new THREE.Quaternion();

    // Update all 55 bone spheres & hierarchy lines
    let edgeIdx = 0;
    for (const item of this.jointSpheres) {
      item.bone.getWorldPosition(p1);
      item.mesh.position.copy(p1);
      if (item.bone.parent && item.bone.parent.isBone) {
        item.bone.parent.getWorldPosition(p2);
        const off = edgeIdx * 6;
        this.boneLinePositions[off + 0] = p2.x;
        this.boneLinePositions[off + 1] = p2.y;
        this.boneLinePositions[off + 2] = p2.z;
        this.boneLinePositions[off + 3] = p1.x;
        this.boneLinePositions[off + 4] = p1.y;
        this.boneLinePositions[off + 5] = p1.z;
        edgeIdx++;
      }
    }
    if (this.boneLines) {
      this.boneLines.geometry.attributes.position.needsUpdate = true;
    }

    // Update calibrated local RGB axes on key joints
    const axisLen = 0.14;
    const axDir = new THREE.Vector3();
    for (let i = 0; i < AXIS_JOINTS.length; i++) {
      const name = AXIS_JOINTS[i];
      const bone = runtime.allBonesByName.get(name);
      const cal = runtime.calibratedJoints[name];
      const base = i * 18;
      if (!bone || !cal) continue;

      bone.getWorldPosition(p1);
      bone.getWorldQuaternion(qWorld);

      const axes = [cal.localRightAxis, cal.localUpAxis, cal.localForwardAxis];
      for (let a = 0; a < 3; a++) {
        axDir.copy(axes[a]).applyQuaternion(qWorld).normalize().multiplyScalar(axisLen);
        const segOff = base + a * 6;
        this.axisLinePositions[segOff + 0] = p1.x;
        this.axisLinePositions[segOff + 1] = p1.y;
        this.axisLinePositions[segOff + 2] = p1.z;
        this.axisLinePositions[segOff + 3] = p1.x + axDir.x;
        this.axisLinePositions[segOff + 4] = p1.y + axDir.y;
        this.axisLinePositions[segOff + 5] = p1.z + axDir.z;
      }
    }
    this.axisLines.geometry.attributes.position.needsUpdate = true;

    // Update IK targets, elbow poles, and weapon socket markers
    const nodes = runtime.weaponNodes;
    const placeMarker = (marker, node) => {
      if (!marker) return;
      if (node) {
        marker.visible = true;
        node.getWorldPosition(marker.position);
      } else {
        marker.visible = false;
      }
    };

    placeMarker(this.markers.rightIK,      nodes.RightHand_IK_Target);
    placeMarker(this.markers.leftIK,       nodes.LeftHand_IK_Target);
    placeMarker(this.markers.wepRightIK,   nodes.Weapon_RightHand_IK_Target);
    placeMarker(this.markers.wepLeftIK,    nodes.Weapon_LeftHand_IK_Target);
    placeMarker(this.markers.rightPole,    nodes.RightElbow_Pole);
    placeMarker(this.markers.leftPole,     nodes.LeftElbow_Pole);
    placeMarker(this.markers.gripSocket,   nodes.RightHand_WeaponGripSocket);
    placeMarker(this.markers.muzzleSocket, nodes.Weapon_MuzzleSocket);
    placeMarker(this.markers.stockSocket,  nodes.Weapon_StockSocket);

    // Update elbow-to-pole tether lines
    const rElbow = runtime.allBonesByName.get('RightForeArm');
    const lElbow = runtime.allBonesByName.get('LeftForeArm');
    if (rElbow && nodes.RightElbow_Pole) {
      rElbow.getWorldPosition(p1);
      nodes.RightElbow_Pole.getWorldPosition(p2);
      this.poleTetherPositions.set([p1.x, p1.y, p1.z, p2.x, p2.y, p2.z], 0);
    }
    if (lElbow && nodes.LeftElbow_Pole) {
      lElbow.getWorldPosition(p1);
      nodes.LeftElbow_Pole.getWorldPosition(p2);
      this.poleTetherPositions.set([p1.x, p1.y, p1.z, p2.x, p2.y, p2.z], 6);
    }
    this.poleTetherLines.geometry.attributes.position.needsUpdate = true;

    // Update live HTML telemetry panel if present
    const panel = document.getElementById('rig-debug-telemetry');
    if (panel && weaponController) {
      const t = weaponController.lastTelemetry;
      const rErr = t.rightIK ? `${(t.rightIK.reachError * 1000).toFixed(1)}mm` : 'N/A';
      const lErr = t.leftIK  ? `${(t.leftIK.reachError * 1000).toFixed(1)}mm`  : 'N/A';
      const wa = runtime.weightAudit;
      panel.innerHTML = `
        <div><strong>Skeleton:</strong> ${wa.jointCount} bones (${wa.weightedBones.length} weighted, ${wa.zeroWeightBones.length} zero-wt)</div>
        <div><strong>Zero-Wt (Amber):</strong> ${wa.zeroWeightBones.join(', ')}</div>
        <div><strong>2-Bone IK Error:</strong> R=${rErr} &nbsp;|&nbsp; L=${lErr}</div>
        <div><strong>Grip Clip:</strong> Weapon_Grip_Close (${Math.round(t.gripWeight * 100)}%)</div>
        <div><strong>Blend:</strong> Idle ${t.weights.idle.toFixed(2)} | Walk ${t.weights.walk.toFixed(2)} | Run ${t.weights.run.toFixed(2)} | Aim ${t.weights.aim.toFixed(2)}</div>
      `;
    }
  }
}
