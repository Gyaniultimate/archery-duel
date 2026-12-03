import * as THREE from 'three';
import {
  createArenaModels, detailSafeHouse, detailTower, detailRamp, detailCottage, detailCover, detailCrate
} from './arenaModels.js';

export function createArenaEnvironment(scene) {
  const group = new THREE.Group();
  group.name = 'Arena';
  const colliderBoxes = [];
  const colliderMeshes = [];
  const walkableSurfaces = [];
  const models = createArenaModels(group);
  const colliderMaterial = new THREE.MeshBasicMaterial();

  // Raycasts still use the original low-poly volumes. Only the batched models enter the scene.
  function addCollider(geometry, x, y, z, { bounds = true, yaw = 0, pitch = 0 } = {}) {
    const mesh = new THREE.Mesh(geometry, colliderMaterial);
    mesh.position.set(x, y, z);
    mesh.rotation.set(pitch, yaw, 0);
    mesh.updateMatrixWorld(true);
    colliderMeshes.push(mesh);
    if (bounds) colliderBoxes.push(new THREE.Box3().setFromObject(mesh));
    return mesh;
  }

  function addRoofCollider(x, z, width, depth, y, height) {
    const geometry = new THREE.ConeGeometry(Math.SQRT1_2, height, 4);
    geometry.rotateY(Math.PI / 4);
    const mesh = addCollider(geometry, x, y + height * 0.5, z, { bounds: false });
    mesh.scale.set(width, 1, depth);
    mesh.updateMatrixWorld(true);
  }

  function buildWalkableHouse(x, z) {
    const width = 5.6;
    const depth = 5.0;
    const height = 3.5;
    const doorWidth = 1.9;
    const doorH = 2.45;
    const halfW = width * 0.5;
    const halfD = depth * 0.5;
    const wallT = 0.32;
    const roofH = 1.85;
    const sideSegW = (width - doorWidth) * 0.5;
    const model = models.model('Safe House', x, z);

    function wall(px, py, pz, w, h, d, bounds = true) {
      addCollider(new THREE.BoxGeometry(w, h, d), x + px, py, z + pz, { bounds });
      model.box('plaster', 0xbca487, px, py, pz, w, h, d, 0, true);
    }

    model.box('wood', 0x5d4634, 0, 0.04, 0, width - 0.1, 0.08, depth - 0.1);
    for (let i = -6; i <= 6; i++) {
      model.box('wood', i % 2 ? 0x836347 : 0x785840, i * 0.412, 0.0805, 0, 0.399, 0.013, depth - 0.12);
    }

    wall(0, height * 0.5, -halfD + wallT * 0.5, width, height, wallT);
    wall(-halfW + wallT * 0.5, height * 0.5, 0, wallT, height, depth);
    wall(halfW - wallT * 0.5, height * 0.5, 0, wallT, height, depth);
    wall(-halfW + sideSegW * 0.5, height * 0.5, halfD - wallT * 0.5, sideSegW, height, wallT);
    wall(halfW - sideSegW * 0.5, height * 0.5, halfD - wallT * 0.5, sideSegW, height, wallT);
    const lintelH = height - doorH;
    wall(0, doorH + lintelH * 0.5, halfD - wallT * 0.5, doorWidth, lintelH, wallT, false);
    addRoofCollider(x, z, width + 0.75, depth + 0.75, height, roofH);
    detailSafeHouse(model, width, depth, height, doorWidth, doorH, roofH);

    const interiorLight = new THREE.PointLight(0xffb74d, 3.2, 12, 1.4);
    interiorLight.position.set(x, height - 0.8, z + 0.8);
    group.add(interiorLight);

    return {
      doorEntryPos: new THREE.Vector3(x, 0, z + halfD + 1.45),
      interiorPos: new THREE.Vector3(x, 0, z - 0.25),
      bounds: { minX: x - halfW + 0.6, maxX: x + halfW - 0.6, minZ: z - halfD + 0.6, maxZ: z + halfD - 0.6 }
    };
  }

  function buildTallSniperBuilding(x, z) {
    const width = 4.6;
    const depth = 4.6;
    const height = 6.6;
    const halfW = width * 0.5;
    const halfD = depth * 0.5;
    const parapetH = 0.85;
    const parapetT = 0.28;
    const model = models.model('Sniper Tower', x, z);

    addCollider(new THREE.BoxGeometry(width, height, depth), x, height * 0.5, z);
    for (let i = 0; i < 3; i++) {
      model.box('stone', i === 0 ? 0x817b6d : 0x908778, 0, 1.1 + 2.2 * i, 0, width, 2.2, depth, 0, true);
    }
    for (const [px, pz, w, d] of [
      [0, halfD - parapetT * 0.5, width, parapetT],
      [halfW - parapetT * 0.5, 0, parapetT, depth],
      [0, -halfD + parapetT * 0.5, width, parapetT]
    ]) {
      const y = height + parapetH * 0.5;
      addCollider(new THREE.BoxGeometry(w, parapetH, d), x + px, y, z + pz);
      model.box('stone', 0x716c60, px, y, pz, w, parapetH, d, 0, true);
    }
    detailTower(model, width, depth, height, parapetH);

    walkableSurfaces.push({
      type: 'flat',
      minX: x - halfW - 0.35,
      maxX: x + halfW + 0.2,
      minZ: z - halfD - 0.2,
      maxZ: z + halfD + 0.2,
      y: height
    });

    const rampW = 2.0;
    const rampX = x - halfW - rampW * 0.5;
    const rampStartZ = z + halfD + 8.4;
    const rampEndZ = z - 0.2;
    const rampRun = rampStartZ - rampEndZ;
    const rampLen = Math.hypot(rampRun, height);
    const rampPitch = Math.atan2(height, rampRun);
    const rampMidY = height * 0.5 - 0.12;
    const rampMidZ = (rampStartZ + rampEndZ) * 0.5;
    const rampGeometry = new THREE.BoxGeometry(rampW, 0.3, rampLen);
    const ramp = addCollider(rampGeometry, rampX, rampMidY, rampMidZ, { bounds: false, pitch: rampPitch });
    model.part(rampGeometry, 'wood', 0x654b39, rampX - x, rampMidY, rampMidZ - z, 1, 1, 1, ramp.quaternion, true);
    detailRamp(model, rampX - x, rampStartZ - z, rampEndZ - z, height, rampW);

    const landingX = rampX + 0.2;
    const landingY = height - 0.15;
    const landingZ = rampEndZ - 0.9;
    addCollider(new THREE.BoxGeometry(rampW + 0.6, 0.3, 2.2), landingX, landingY, landingZ, { bounds: false });
    model.box('wood', 0x674c39, landingX - x, landingY, landingZ - z, rampW + 0.6, 0.3, 2.2, 0, true);
    for (let i = -3; i <= 3; i++) {
      model.box('wood', i % 2 ? 0x856047 : 0x976d4e, landingX - x, height + 0.02,
        landingZ - z + i * 0.31, rampW + 0.54, 0.045, 0.293);
    }

    walkableSurfaces.push({
      type: 'ramp',
      minX: rampX - rampW * 0.55,
      maxX: rampX + rampW * 0.55,
      minZ: rampEndZ,
      maxZ: rampStartZ,
      startZ: rampStartZ,
      endZ: rampEndZ,
      startY: 0,
      endY: height
    });

    walkableSurfaces.push({
      type: 'flat',
      minX: rampX - rampW * 0.55,
      maxX: x - halfW + 0.45,
      minZ: rampEndZ - 2.1,
      maxZ: rampEndZ + 0.35,
      y: height
    });

    return {
      rampStartPos: new THREE.Vector3(rampX, 0, rampStartZ + 0.8),
      rampTopPos: new THREE.Vector3(rampX + 0.25, height, rampEndZ - 0.9),
      roofPos: new THREE.Vector3(x - 0.4, height, z + 0.5),
      roofY: height
    };
  }

  function addCottage(x, z, width, depth, height, palette) {
    const model = models.model('Perimeter Cottage', x, z);
    const roofH = Math.min(width, depth) * 0.42;
    addCollider(new THREE.BoxGeometry(width, height, depth), x, height * 0.5, z);
    addRoofCollider(x, z, width + 0.45, depth + 0.45, height, roofH);
    model.box('plaster', palette.wall, 0, height * 0.5, 0, width, height, depth, 0, true);
    detailCottage(model, width, depth, height, roofH, palette);
  }

  function addCoverWall(x, z, width, height, depth) {
    const model = models.model('Courtyard Cover', x, z);
    addCollider(new THREE.BoxGeometry(width, height, depth), x, height * 0.5, z);
    model.box('stone', 0x837d70, 0, height * 0.5, 0, width, height, depth, 0, true);
    detailCover(model, width, height, depth);
  }

  function addCrateCluster(x, z) {
    const model = models.model('Supply Crates', x, z);
    for (const [px, pz, size] of [[0, 0, 1.05], [0.92, 0.25, 0.85]]) {
      addCollider(new THREE.BoxGeometry(size, size, size), x + px, size * 0.5, z + pz);
      model.box('wood', 0x75563f, px, size * 0.5, pz, size, size, size, 0, true);
      detailCrate(model, px, pz, size);
    }
  }

  const safeHouse = buildWalkableHouse(-7.0, -4.2);
  const sniperTower = buildTallSniperBuilding(8.6, -7.6);

  addCottage(-11.5, -15.5, 4.6, 3.8, 3.2, { wall: 0xb49a7c, stone: 0x8d8273, shutters: 0x536d65, roof: 0x794035 });
  addCottage(11.5, 10.8, 4.2, 3.6, 3.1, { wall: 0xb09e84, stone: 0x8a8377, shutters: 0x685848, roof: 0x66645c });
  addCottage(-10.5, 10.4, 3.8, 3.5, 3.0, { wall: 0xaf8b71, stone: 0x958273, shutters: 0x6d493e, roof: 0x8b5140 });

  addCoverWall(-2.2, 1.6, 2.5, 1.5, 0.55);
  addCoverWall(1.2, -5.2, 2.6, 1.5, 0.55);
  addCoverWall(0.0, -17.0, 5.5, 2.2, 0.7);
  addCoverWall(0.0, 15.2, 5.5, 2.2, 0.7);
  addCoverWall(-3.2, -9.4, 1.1, 3.0, 1.1);

  addCrateCluster(0.2, -11.5);
  addCrateCluster(-4.8, 5.2);

  models.finish();
  scene.add(group);

  function getFloorHeightAt(x, z, currentY = 0) {
    let bestY = 0;
    for (const s of walkableSurfaces) {
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      let surfY = s.y;
      if (s.type === 'ramp') {
        const t = THREE.MathUtils.clamp((s.startZ - z) / (s.startZ - s.endZ), 0, 1);
        surfY = THREE.MathUtils.lerp(s.startY, s.endY, t);
      }
      if (surfY <= currentY + 1.15 && surfY > bestY) {
        bestY = surfY;
      }
    }
    return bestY;
  }

  function resolveCharacterCollision(pos, radius = 0.42, height = 1.75) {
    for (let iter = 0; iter < 2; iter++) {
      for (const box of colliderBoxes) {
        if (pos.y >= box.max.y - 0.35 || pos.y + height <= box.min.y) continue;

        const closestX = THREE.MathUtils.clamp(pos.x, box.min.x, box.max.x);
        const closestZ = THREE.MathUtils.clamp(pos.z, box.min.z, box.max.z);
        const dx = pos.x - closestX;
        const dz = pos.z - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq < radius * radius) {
          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const push = radius - dist;
            pos.x += (dx / dist) * push;
            pos.z += (dz / dist) * push;
          } else {
            const penLeft  = Math.abs(pos.x - box.min.x);
            const penRight = Math.abs(box.max.x - pos.x);
            const penFront = Math.abs(box.max.z - pos.z);
            const penBack  = Math.abs(pos.z - box.min.z);
            const minPen = Math.min(penLeft, penRight, penFront, penBack);
            if (minPen === penLeft) pos.x = box.min.x - radius;
            else if (minPen === penRight) pos.x = box.max.x + radius;
            else if (minPen === penFront) pos.z = box.max.z + radius;
            else pos.z = box.min.z - radius;
          }
        }
      }
    }
    pos.x = THREE.MathUtils.clamp(pos.x, -26, 26);
    pos.z = THREE.MathUtils.clamp(pos.z, -26, 26);
  }

  const _losRaycaster = new THREE.Raycaster();

  function hasLineOfSight(fromPos, toPos) {
    const delta = toPos.clone().sub(fromPos);
    const dist = delta.length();
    if (dist < 0.05) return true;
    _losRaycaster.set(fromPos, delta.divideScalar(dist));
    _losRaycaster.far = dist - 0.1;
    const hits = _losRaycaster.intersectObjects(colliderMeshes, false);
    return hits.length === 0;
  }

  function isDirectionBlocked(pos, dir, lookAhead = 1.6) {
    const origin = new THREE.Vector3(pos.x, pos.y + 0.9, pos.z);
    _losRaycaster.set(origin, dir.clone().normalize());
    _losRaycaster.far = lookAhead;
    return _losRaycaster.intersectObjects(colliderMeshes, false).length > 0;
  }

  return {
    group,
    safeHouse,
    sniperTower,
    colliderBoxes,
    colliderMeshes,
    getFloorHeightAt,
    resolveCharacterCollision,
    hasLineOfSight,
    isDirectionBlocked
  };
}
