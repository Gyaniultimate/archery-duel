import * as THREE from 'three';
import { SHOTGUN_CONFIG } from './config.js?v=12';

export function createBowSystem(scene, staveColor = 0x5d4037) {
  const bowPivot = new THREE.Group();

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.62, -0.18),
    new THREE.Vector3(0, -0.32, -0.02),
    new THREE.Vector3(0,  0.00,  0.04),
    new THREE.Vector3(0,  0.32, -0.02),
    new THREE.Vector3(0,  0.62, -0.18)
  ]);

  const stave = new THREE.Mesh(
    new THREE.TubeGeometry(curve, 28, 0.015, 8, false),
    new THREE.MeshStandardMaterial({ color: staveColor, roughness: 0.42 })
  );
  stave.castShadow = true;
  bowPivot.add(stave);

  const grip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.021, 0.021, 0.14, 10),
    new THREE.MeshStandardMaterial({ color: 0x1c1c1c, roughness: 0.85 })
  );
  grip.position.set(0, 0, 0.04);
  bowPivot.add(grip);

  const stringMat = new THREE.MeshBasicMaterial({ color: 0xfafafa });
  const stringCylGeo = new THREE.CylinderGeometry(0.0042, 0.0042, 1, 6);
  stringCylGeo.rotateX(Math.PI / 2); // Align cylinder along +Z so lookAt aims it cleanly

  const topStringMesh = new THREE.Mesh(stringCylGeo, stringMat);
  topStringMesh.frustumCulled = false;
  scene.add(topStringMesh);

  const botStringMesh = new THREE.Mesh(stringCylGeo, stringMat);
  botStringMesh.frustumCulled = false;
  scene.add(botStringMesh);

  // Keep stringLine alias group/wrapper for compatibility with visibility toggles
  const stringLine = {
    get visible() { return topStringMesh.visible; },
    set visible(v) { topStringMesh.visible = v; botStringMesh.visible = v; }
  };

  const topTipAnchor = new THREE.Object3D();
  topTipAnchor.position.set(0, 0.62, -0.18);
  bowPivot.add(topTipAnchor);

  const botTipAnchor = new THREE.Object3D();
  botTipAnchor.position.set(0, -0.62, -0.18);
  bowPivot.add(botTipAnchor);

  const arrowRestAnchor = new THREE.Object3D();
  arrowRestAnchor.position.set(0.032, 0.03, 0.05);
  bowPivot.add(arrowRestAnchor);

  scene.add(bowPivot);

  return {
    bowPivot,
    stringLine,
    topStringMesh,
    botStringMesh,
    topTipAnchor,
    botTipAnchor,
    arrowRestAnchor
  };
}

/**
 * Positions the 3D cylindrical V-shaped bowstring segments from TopTip -> Nock -> BotTip.
 */
export function updateBowString3D(bowSys, topTip, nockPos, botTip) {
  if (!bowSys?.topStringMesh || !bowSys?.botStringMesh) return;

  const placeSeg = (mesh, a, b) => {
    const len = a.distanceTo(b);
    if (len < 1e-4) {
      mesh.visible = false;
      return;
    }
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.scale.set(1, 1, len);
    mesh.lookAt(b);
  };

  placeSeg(bowSys.topStringMesh, topTip, nockPos);
  placeSeg(bowSys.botStringMesh, nockPos, botTip);
}

export function createArrowMesh(fletchColor = 0xff1744) {
  const arrow = new THREE.Group();

  // Bold 1.08m arrow with warm ash shaft so it is unmistakably visible against dark clothing & arena
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.011, 1.04, 8),
    new THREE.MeshStandardMaterial({ color: 0xe0c097, roughness: 0.48 })
  );
  shaft.rotation.x = Math.PI / 2;
  shaft.position.z = 0.52;
  shaft.castShadow = true;
  arrow.add(shaft);

  // Crisp white nock collar at z = 0 where the draw hand pinches it against the bowstring
  const nock = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.014, 0.045, 8),
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  );
  nock.rotation.x = Math.PI / 2;
  nock.position.z = 0.015;
  arrow.add(nock);

  // Gleaming steel broadhead extending past the bow riser
  const head = new THREE.Mesh(
    new THREE.ConeGeometry(0.026, 0.11, 6),
    new THREE.MeshStandardMaterial({ color: 0xf5f9fc, metalness: 0.85, roughness: 0.18 })
  );
  head.rotation.x = Math.PI / 2;
  head.position.z = 1.08;
  head.castShadow = true;
  arrow.add(head);

  // Vivid fletching feathers near the nock
  const fletchMat = new THREE.MeshStandardMaterial({
    color: fletchColor,
    emissive: fletchColor,
    emissiveIntensity: 0.25,
    side: THREE.DoubleSide
  });
  for (let i = 0; i < 3; i++) {
    const fin = new THREE.Mesh(new THREE.PlaneGeometry(0.044, 0.14), fletchMat);
    fin.position.z = 0.095;
    fin.rotation.z = (i * Math.PI * 2) / 3;
    fin.position.x = Math.cos(fin.rotation.z) * 0.02;
    fin.position.y = Math.sin(fin.rotation.z) * 0.02;
    arrow.add(fin);
  }
  return arrow;
}

/**
 * Procedural metallic longsword with grip at local (0, 0, 0) and blade extending along +Z.
 */
export function createSwordSystem(scene, bladeTint = 0xdbe4ec, guardColor = 0x90a4ae) {
  const swordPivot = new THREE.Group();

  const grip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018, 0.016, 0.24, 10),
    new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.85 })
  );
  grip.rotation.x = Math.PI / 2;
  grip.position.z = -0.04;
  swordPivot.add(grip);

  const pommel = new THREE.Mesh(
    new THREE.SphereGeometry(0.032, 10, 10),
    new THREE.MeshStandardMaterial({ color: guardColor, metalness: 0.75, roughness: 0.25 })
  );
  pommel.position.z = -0.17;
  swordPivot.add(pommel);

  const crossguard = new THREE.Mesh(
    new THREE.BoxGeometry(0.26, 0.03, 0.035),
    new THREE.MeshStandardMaterial({ color: guardColor, metalness: 0.8, roughness: 0.25 })
  );
  crossguard.position.z = 0.09;
  crossguard.castShadow = true;
  swordPivot.add(crossguard);

  const bladeMat = new THREE.MeshStandardMaterial({
    color: bladeTint,
    metalness: 0.88,
    roughness: 0.18
  });

  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.012, 0.96), bladeMat);
  blade.position.z = 0.58;
  blade.castShadow = true;
  swordPivot.add(blade);

  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.18, 4), bladeMat);
  tip.rotation.x = Math.PI / 2;
  tip.rotation.z = Math.PI / 4;
  tip.scale.set(0.85, 1, 0.25);
  tip.position.z = 1.15;
  tip.castShadow = true;
  swordPivot.add(tip);

  const tipAnchor = new THREE.Object3D();
  tipAnchor.position.set(0, 0, 1.22);
  swordPivot.add(tipAnchor);

  scene.add(swordPivot);

  return {
    swordPivot,
    tipAnchor
  };
}

/**
 * Procedural tactical pump-action shotgun with wooden stock, heavy twin-style barrel,
 * muzzle anchor, and bright muzzle flash mesh.
 */
export function createShotgunSystem(scene, accentColor = 0x78909c) {
  const shotgunPivot = new THREE.Group();

  const metalMat = new THREE.MeshStandardMaterial({ color: 0x263238, metalness: 0.8, roughness: 0.3 });
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x1c2428, metalness: 0.85, roughness: 0.25 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x5d4037, roughness: 0.75 });
  const accentMat = new THREE.MeshStandardMaterial({ color: accentColor, metalness: 0.6, roughness: 0.35 });

  // Buttstock extending backward (-Z)
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.11, 0.34), woodMat);
  stock.position.set(0, -0.025, -0.2);
  stock.castShadow = true;
  shotgunPivot.add(stock);

  // Receiver
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.085, 0.26), metalMat);
  receiver.position.set(0, 0.01, 0.07);
  receiver.castShadow = true;
  shotgunPivot.add(receiver);

  // Heavy top barrel + under-barrel tube magazine
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.018, 0.68, 10), barrelMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.036, 0.50);
  barrel.castShadow = true;
  shotgunPivot.add(barrel);

  const magTube = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.56, 10), accentMat);
  magTube.rotation.x = Math.PI / 2;
  magTube.position.set(0, 0.005, 0.45);
  shotgunPivot.add(magTube);

  // Pump forend
  const pump = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.21, 10), woodMat);
  pump.rotation.x = Math.PI / 2;
  pump.position.set(0, 0.004, 0.42);
  shotgunPivot.add(pump);

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(0, 0.036, 0.86);
  shotgunPivot.add(muzzleAnchor);

  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xffb300,
    transparent: true,
    opacity: 0.95
  });
  const muzzleFlash = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), flashMat);
  muzzleFlash.position.set(0, 0.036, 0.92);
  muzzleFlash.visible = false;
  shotgunPivot.add(muzzleFlash);
  const flashCore = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.072, 0),
    new THREE.MeshBasicMaterial({ color: 0xfff4c7 })
  );
  flashCore.position.z = 0.037;
  muzzleFlash.add(flashCore);

  scene.add(shotgunPivot);

  return {
    shotgunPivot,
    muzzleAnchor,
    muzzleFlash,
    pump
  };
}

export function updateShotgunFlash({ muzzleFlash }, timeRemaining) {
  muzzleFlash.visible = timeRemaining > 0;
  if (!muzzleFlash.visible) return;
  const fade = timeRemaining / SHOTGUN_CONFIG.FLASH_DURATION;
  muzzleFlash.scale.set(0.55 + fade, 0.48 + fade, 0.7 + 1.45 * fade);
  muzzleFlash.material.opacity = fade * 0.95;
}

/**
 * Updates a character's mounted bow, dynamic string, and nocked arrow in world space.
 */
export function updateMountedBow({
  rig,
  rootPos,
  facingAngle,
  bowSys,
  nockedArrow,
  aimPoint,
  aimBlend,
  drawAmount,
  visible = true
}) {
  bowSys.bowPivot.visible = visible;
  bowSys.stringLine.visible = visible;
  nockedArrow.visible = visible;
  if (!rig) return;
  rig.root.updateMatrixWorld(true);
  if (!visible) return;

  const rightHandPos = new THREE.Vector3();
  if (rig.bones.handR) {
    rig.bones.handR.getWorldPosition(rightHandPos);
  } else {
    rightHandPos.copy(rootPos).add(new THREE.Vector3(-0.28, 1.35, 0.35));
  }

  bowSys.bowPivot.position.copy(rightHandPos);

  if (aimBlend > 0.05 && aimPoint) {
    bowSys.bowPivot.up.set(0, 1, 0);
    bowSys.bowPivot.lookAt(aimPoint);
  } else {
    const forwardTarget = rightHandPos.clone().add(
      new THREE.Vector3(Math.sin(facingAngle), -0.15, Math.cos(facingAngle))
    );
    bowSys.bowPivot.up.set(0, 1, 0);
    bowSys.bowPivot.lookAt(forwardTarget);
  }

  bowSys.bowPivot.updateMatrixWorld(true);

  const topTipWorld = new THREE.Vector3();
  const botTipWorld = new THREE.Vector3();
  const restWorld   = new THREE.Vector3();
  bowSys.topTipAnchor.getWorldPosition(topTipWorld);
  bowSys.botTipAnchor.getWorldPosition(botTipWorld);
  bowSys.arrowRestAnchor.getWorldPosition(restWorld);

  const aimDir = (aimBlend > 0.05 && aimPoint)
    ? aimPoint.clone().sub(restWorld).normalize()
    : new THREE.Vector3(Math.sin(facingAngle), -0.15, Math.cos(facingAngle)).normalize();

  const unDrawnMid = topTipWorld.clone().add(botTipWorld).multiplyScalar(0.5);
  const drawDepth  = drawAmount * 0.56;
  const nockWorld  = unDrawnMid.clone().addScaledVector(aimDir, -drawDepth);

  updateBowString3D(bowSys, topTipWorld, nockWorld, botTipWorld);

  const sideOffset = new THREE.Vector3()
    .crossVectors(aimDir, new THREE.Vector3(0, 1, 0))
    .normalize()
    .multiplyScalar(-0.025);

  nockedArrow.position.copy(nockWorld).add(sideOffset);
  nockedArrow.up.set(0, 1, 0);
  nockedArrow.lookAt(nockedArrow.position.clone().add(aimDir));
}

/**
 * Updates a character's mounted longsword in world space with slash arc or guard stance.
 */
export function updateMountedSword({
  rig,
  rootPos,
  facingAngle,
  swordSys,
  aimDirWorld,
  swingProgress = 0, // 0 = idle, 0..1 = active slash
  swingCombo = 0,
  isBlocking = false,
  visible = true
}) {
  swordSys.swordPivot.visible = visible;
  if (!rig) return;
  rig.root.updateMatrixWorld(true);
  if (!visible) return;

  const handPos = new THREE.Vector3();
  if (rig.bones.handR) {
    rig.bones.handR.getWorldPosition(handPos);
  } else {
    handPos.copy(rootPos).add(new THREE.Vector3(-0.3, 1.15, 0.3));
  }

  swordSys.swordPivot.position.copy(handPos);

  const forwardDir = aimDirWorld && aimDirWorld.lengthSq() > 0.01
    ? aimDirWorld.clone().normalize()
    : new THREE.Vector3(Math.sin(facingAngle), 0, Math.cos(facingAngle)).normalize();

  const worldUp = new THREE.Vector3(0, 1, 0);
  const rightVec = new THREE.Vector3().crossVectors(worldUp, forwardDir).normalize();

  let bladeDir = forwardDir.clone();

  if (swingProgress > 0) {
    // Smooth wide slashing arc across the aim direction
    const t = swingProgress;
    const sweep = Math.sin((t - 0.5) * Math.PI); // -1 -> +1
    const dirSign = (swingCombo % 2 === 0) ? 1 : -1;
    bladeDir
      .addScaledVector(rightVec, -sweep * 1.15 * dirSign)
      .addScaledVector(worldUp, (0.35 - t * 0.55))
      .normalize();
  } else if (isBlocking) {
    // Raised defensive diagonal guard across torso/head
    bladeDir
      .multiplyScalar(0.35)
      .addScaledVector(rightVec, 0.72)
      .addScaledVector(worldUp, 0.65)
      .normalize();
  } else {
    // Ready combat grip angled forward & slightly up
    bladeDir
      .multiplyScalar(0.85)
      .addScaledVector(worldUp, 0.42)
      .addScaledVector(rightVec, -0.18)
      .normalize();
  }

  swordSys.swordPivot.up.set(0, 1, 0);
  swordSys.swordPivot.lookAt(handPos.clone().add(bladeDir));
  swordSys.swordPivot.updateMatrixWorld(true);
}

/**
 * Updates a character's mounted shotgun in world space with recoil kick and muzzle flash.
 */
export function updateMountedShotgun({
  rig,
  rootPos,
  facingAngle,
  shotgunSys,
  aimPoint,
  aimBlend = 0,
  recoil = 0,
  flashVisible = false,
  visible = true
}) {
  shotgunSys.shotgunPivot.visible = visible;
  shotgunSys.muzzleFlash.visible = visible && flashVisible;
  if (!rig) return;
  rig.root.updateMatrixWorld(true);
  if (!visible) return;

  const handPos = new THREE.Vector3();
  if (rig.bones.handR) {
    rig.bones.handR.getWorldPosition(handPos);
  } else {
    handPos.copy(rootPos).add(new THREE.Vector3(-0.26, 1.32, 0.34));
  }

  let aimDir;
  if (aimPoint && aimBlend > 0.05) {
    aimDir = aimPoint.clone().sub(handPos).normalize();
  } else {
    aimDir = new THREE.Vector3(Math.sin(facingAngle), -0.08, Math.cos(facingAngle)).normalize();
  }

  // Apply crisp backward/upward recoil kick after blast
  const kickedPos = handPos.clone().addScaledVector(aimDir, -recoil * 0.14);
  const kickedDir = aimDir.clone().add(new THREE.Vector3(0, recoil * 0.28, 0)).normalize();

  shotgunSys.shotgunPivot.position.copy(kickedPos);
  shotgunSys.shotgunPivot.up.set(0, 1, 0);
  shotgunSys.shotgunPivot.lookAt(kickedPos.clone().add(kickedDir));
  shotgunSys.shotgunPivot.updateMatrixWorld(true);
}

export function disposeWeaponVisuals(scene, bowSys, nockedArrow, swordSys, shotgunSys) {
  if (bowSys) {
    scene.remove(bowSys.bowPivot);
    if (bowSys.topStringMesh) scene.remove(bowSys.topStringMesh);
    if (bowSys.botStringMesh) scene.remove(bowSys.botStringMesh);
  }
  if (nockedArrow) {
    scene.remove(nockedArrow);
  }
  if (swordSys) {
    scene.remove(swordSys.swordPivot);
  }
  if (shotgunSys) {
    scene.remove(shotgunSys.shotgunPivot);
  }
}
