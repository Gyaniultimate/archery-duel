import * as THREE from 'three';
import { arenaAtlasRegion, createArenaAtlas } from './arenaMaterials.js';

const unitBox = new THREE.BoxGeometry(1, 1, 1);
const up = new THREE.Vector3(0, 1, 0);
const iron = 0x343c39;
const timber = 0x604130;
const lightWood = 0x906445;

export function createArenaModels(group) {
  const textured = new THREE.MeshLambertMaterial({ map: createArenaAtlas(), vertexColors: true });
  const emissive = new THREE.MeshBasicMaterial({ vertexColors: true });
  const glow = createBatch();
  const buildings = [];

  function model(name, x = 0, z = 0, yaw = 0) {
    const solid = createBatch();
    const details = createBatch();
    const pivot = new THREE.Group();
    pivot.name = name;
    pivot.position.set(x, 0, z);
    pivot.rotation.y = yaw;
    const modelMatrix = new THREE.Matrix4().compose(pivot.position, pivot.quaternion, pivot.scale);
    buildings.push({ pivot, solid, details });

    function part(geometry, surface, tint, px, py, pz, w, h, d, rotation, cast) {
      const matrix = new THREE.Matrix4().compose(
        new THREE.Vector3(px, py, pz), rotation, new THREE.Vector3(w, h, d)
      );
      if (surface === 'glow') {
        glow.add(geometry, 'metal', tint, matrix.premultiply(modelMatrix));
      } else {
        (cast ? solid : details).add(geometry, surface, tint, matrix);
      }
    }

    function box(surface, tint, px, py, pz, w, h, d, yaw = 0, cast = false) {
      part(unitBox, surface, tint, px, py, pz, w, h, d, new THREE.Quaternion().setFromAxisAngle(up, yaw), cast);
    }

    function beam(surface, tint, start, end, width, depth = width, cast = false) {
      const a = new THREE.Vector3(...start);
      const b = new THREE.Vector3(...end);
      const delta = b.clone().sub(a);
      const middle = a.lerp(b, 0.5);
      const length = delta.length();
      const rotation = new THREE.Quaternion().setFromUnitVectors(up, delta.divideScalar(length));
      part(unitBox, surface, tint, middle.x, middle.y, middle.z, width, length, depth, rotation, cast);
    }

    function face(px, pz, yaw) {
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      return (surface, tint, u, y, protrusion, w, h, d) => {
        box(surface, tint, px + u * cos + protrusion * sin, y, pz - u * sin + protrusion * cos, w, h, d, yaw);
      };
    }

    function pitchedRoof(width, depth, eavesY, rise, color) {
      const corners = [
        [-width / 2, eavesY, depth / 2], [width / 2, eavesY, depth / 2],
        [width / 2, eavesY, -depth / 2], [-width / 2, eavesY, -depth / 2]
      ];
      const peak = [0, eavesY + rise, 0];
      const roof = new THREE.BufferGeometry();
      const positions = [];
      const uv = [];
      for (let i = 0; i < corners.length; i++) {
        const a = corners[i];
        const b = corners[(i + 1) % corners.length];
        positions.push(...a, ...b, ...peak);
        uv.push(0, 0, 1, 0, 0.5, 1);
        beam('roof', color, a, peak, 0.11);
        beam('wood', timber, a, b, 0.16);
      }
      roof.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      roof.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      roof.computeVertexNormals();
      part(roof, 'roof', color, 0, 0, 0, 1, 1, 1, new THREE.Quaternion(), true);
      box('wood', timber, 0, eavesY - 0.035, 0, width, 0.07, depth, 0, true);
    }

    return { box, beam, face, pitchedRoof, part };
  }

  function finish() {
    for (const { pivot, solid, details } of buildings) {
      addBatch(pivot, solid, textured, true, true);
      addBatch(pivot, details, textured, false, true);
      pivot.updateMatrix();
      pivot.matrixAutoUpdate = false;
      group.add(pivot);
    }
    addBatch(group, glow, emissive, false, false);
  }

  return { model, finish };
}

function createBatch() {
  const positions = [];
  const normals = [];
  const uvs = [];
  const colors = [];
  const indices = [];
  const position = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();
  const color = new THREE.Color();

  function add(geometry, surface, tint, matrix) {
    const start = positions.length / 3;
    const region = arenaAtlasRegion(surface);
    const source = geometry.attributes;
    normalMatrix.getNormalMatrix(matrix);
    color.setHex(tint);
    for (let i = 0; i < source.position.count; i++) {
      position.fromBufferAttribute(source.position, i).applyMatrix4(matrix);
      normal.fromBufferAttribute(source.normal, i).applyNormalMatrix(normalMatrix);
      positions.push(position.x, position.y, position.z);
      normals.push(normal.x, normal.y, normal.z);
      uvs.push(region.u + source.uv.getX(i) * region.width, region.v + source.uv.getY(i) * region.height);
      colors.push(color.r, color.g, color.b);
    }
    if (geometry.index) {
      for (const index of geometry.index.array) indices.push(start + index);
    } else {
      for (let i = 0; i < source.position.count; i++) indices.push(start + i);
    }
  }

  function build() {
    if (!indices.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    return geometry;
  }

  return { add, build };
}

function addBatch(group, batch, material, castShadow, receiveShadow) {
  const geometry = batch.build();
  if (!geometry) return;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  mesh.matrixAutoUpdate = false;
  group.add(mesh);
}

function framedWindow(face, u, y, w, h, { frame = timber, glass = 0xf0a04d, shutters = false } = {}) {
  face('wood', frame, u, y, 0.055, w + 0.14, h + 0.17, 0.15);
  face('metal', 0x282923, u, y, 0.132, w, h, 0.038);
  face('glow', glass, u, y, 0.155, w - 0.09, h - 0.08, 0.012);
  face('wood', frame, u, y, 0.171, 0.045, h, 0.035);
  face('wood', frame, u, y - 0.035, 0.171, w, 0.045, 0.035);
  face('stone', 0x9b8970, u, y - h / 2 - 0.1, 0.11, w + 0.25, 0.105, 0.31);
  if (shutters) {
    for (const side of [-1, 1]) {
      const shutter = u + side * (w / 2 + 0.22);
      face('wood', shutters, shutter, y, 0.068, 0.29, h + 0.1, 0.11);
      for (const hinge of [-1, 1]) {
        face('metal', iron, shutter, y + hinge * h * 0.31, 0.132, 0.28, 0.055, 0.035);
      }
    }
  }
}

function plankDoor(face, u, w, h) {
  const plank = w / 5;
  face('wood', timber, u, h / 2, 0.04, w + 0.13, h, 0.1);
  const tones = [0x7f583b, 0x926446, 0x785038, 0x82583c, 0x916348];
  for (let i = 0; i < 5; i++) {
    face('wood', tones[i], u + (i - 2) * plank, h / 2, 0.112, plank - 0.012, h - 0.035, 0.065);
  }
  for (const y of [h * 0.24, h * 0.76]) {
    face('metal', iron, u, y, 0.158, w - 0.08, 0.105, 0.035);
  }
  face('metal', 0x9c8760, u + w * 0.29, h * 0.46, 0.172, 0.065, 0.15, 0.069);
}

function lantern(model, x, y, z, size, color) {
  model.box('glow', color, x, y, z, size, size * 1.3, size);
  for (const dx of [-1, 1]) {
    for (const dz of [-1, 1]) {
      model.box('metal', iron, x + dx * size * 0.5, y, z + dz * size * 0.5, size * 0.17, size * 1.5, size * 0.17);
    }
  }
  model.box('metal', iron, x, y - size * 0.73, z, size * 1.2, size * 0.19, size * 1.2);
  model.box('metal', iron, x, y + size * 0.73, z, size * 1.26, size * 0.24, size * 1.26);
}

function cottageTrim(model, w, d, h, stone, doorWidth = 0) {
  const front = model.face(0, d / 2, 0);
  for (const [face, span] of [
    [front, w], [model.face(0, -d / 2, Math.PI), w],
    [model.face(w / 2, 0, Math.PI / 2), d], [model.face(-w / 2, 0, -Math.PI / 2), d]
  ]) {
    if (face === front && doorWidth) {
      for (const side of [-1, 1]) {
        face('stone', stone, side * (w + doorWidth) / 4, 0.26, 0.018, (w - doorWidth) / 2, 0.52, 0.13);
      }
    } else {
      face('stone', stone, 0, 0.26, 0.018, span, 0.52, 0.13);
    }
    face('wood', timber, 0, h - 0.15, 0.02, span, 0.22, 0.16);
    for (const side of [-1, 1]) {
      for (let i = 0; i < h / 0.46 - 1; i++) {
        const width = i % 2 ? 0.45 : 0.26;
        face('plaster', stone, side * (span / 2 - width / 2), 0.68 + i * 0.39, 0.026, width, 0.365, 0.11);
      }
    }
  }
}

export function detailSafeHouse(model, w, d, h, doorWidth, doorH, roofH) {
  const front = model.face(0, d / 2, 0);
  cottageTrim(model, w, d, h, 0x92806c, doorWidth);
  for (const side of [-1, 1]) {
    const openingEdge = side * (doorWidth / 2 + 0.04);
    front('wood', timber, openingEdge, doorH / 2, 0.019, 0.16, doorH, 0.09);
    framedWindow(front, side * (w + doorWidth) / 4, 1.89, 0.63, 0.73, { shutters: 0x426660 });
  }
  front('wood', timber, 0, doorH + 0.13, 0.02, doorWidth + 0.46, 0.18, 0.21);
  front('wood', lightWood, 0, doorH + 0.28, 0.029, doorWidth + 0.67, 0.12, 0.17);
  plankDoor(model.face(-doorWidth / 2 - 0.17, d / 2 + doorWidth * 0.42, -Math.PI / 2), 0, doorWidth * 0.82, doorH - 0.06);
  const rearOfDoor = model.face(-doorWidth / 2 - 0.12, d / 2 + doorWidth * 0.42, Math.PI / 2);
  for (const y of [0.55, 1.82]) {
    rearOfDoor('wood', lightWood, 0, y, 0.052, doorWidth * 0.77, 0.1, 0.07);
  }
  model.beam('wood', lightWood, [-doorWidth / 2 - 0.068, 0.56, d / 2 + 0.18],
    [-doorWidth / 2 - 0.068, 1.81, d / 2 + 1.42], 0.065, 0.12);
  for (const side of [-1, 1]) {
    const wall = model.face(side * w / 2, 0, side * Math.PI / 2);
    framedWindow(wall, -0.64, 1.94, 0.74, 0.76, { shutters: 0x426660, glass: 0xb47a44 });
    wall('stone', 0xa28d72, 1.07, 0.78, 0.016, 0.57, 0.47, 0.08);
  }
  model.pitchedRoof(w + 0.75, d + 0.75, h, roofH, 0xa65a40);
  for (const z of [-1.66, -0.55, 0.55, 1.66]) {
    model.box('wood', timber, 0, h - 0.12, z, w - 0.52, 0.17, 0.19);
  }
  for (const x of [-w / 2 + 0.36, 0, w / 2 - 0.36]) {
    model.box('wood', timber, x, h / 2, -d / 2 + 0.337, 0.15, h - 0.12, 0.075);
  }
  model.box('wood', timber, 0, h - 0.69, -d / 2 + 0.347, w - 0.53, 0.17, 0.09);
  lantern(model, 0, h - 0.47, 0.4, 0.22, 0xffc87e);
  model.box('metal', iron, 0, h - 0.17, 0.4, 0.04, 0.43, 0.04);
  lantern(model, doorWidth * 0.5 + 0.22, 2.3, d / 2 + 0.3, 0.16, 0xffbc68);
}

export function detailCottage(model, w, d, h, roofH, palette) {
  cottageTrim(model, w, d, h, palette.stone);
  const front = model.face(0, d / 2, 0);
  const doorX = -w * 0.21;
  plankDoor(front, doorX, 0.89, 1.92);
  front('wood', timber, doorX, 1.97, 0.061, 1.21, 0.18, 0.21);
  framedWindow(front, w * 0.22, 1.67, 0.64, 0.72, { shutters: palette.shutters, glass: 0xad7644 });
  for (const side of [-1, 1]) {
    framedWindow(model.face(side * w / 2, 0, side * Math.PI / 2), 0, 1.74, 0.61, 0.67, { frame: timber, glass: 0x8b6744 });
  }
  const back = model.face(0, -d / 2, Math.PI);
  back('wood', timber, 0, h * 0.87, 0.035, w - 0.34, 0.15, 0.10);
  framedWindow(back, 0, 1.66, 0.71, 0.73, { shutters: palette.shutters, glass: 0x94674c });
  model.pitchedRoof(w + 0.45, d + 0.45, h, roofH, palette.roof);
}

export function detailTower(model, w, d, h, parapetH) {
  for (const y of [2.2, 4.4, h - 0.12]) {
    model.box('stone', 0x8d8374, 0, y, 0, w + 0.18, 0.22, d + 0.18);
    model.box('plaster', 0x535650, 0, y - 0.15, 0, w + 0.1, 0.08, d + 0.1);
  }
  for (const [face, span, hasFlag] of [
    [model.face(0, d / 2, 0), w, true], [model.face(0, -d / 2, Math.PI), w, true],
    [model.face(w / 2, 0, Math.PI / 2), d, false], [model.face(-w / 2, 0, -Math.PI / 2), d, false]
  ]) {
    face('stone', 0x928776, 0, 0.39, 0.017, span, 0.76, 0.09);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 13; i++) {
        const width = i % 2 ? 0.47 : 0.31;
        face('plaster', i % 3 ? 0x96907e : 0x7c786e, side * (span / 2 - width / 2), 0.91 + i * 0.425, 0.026, width, 0.385, 0.10);
      }
    }
    for (const y of [1.47, 3.4, 5.27]) {
      framedWindow(face, 0, y, 0.36, 0.92, { frame: 0x4b4940, glass: 0xe8a559 });
    }
    if (hasFlag) {
      face('metal', iron, 1.16, 5.7, 0.13, 0.72, 0.067, 0.13);
      face('cloth', 0x713e36, 1.16, 4.95, 0.12, 0.56, 1.45, 0.039);
      face('cloth', 0xc6985f, 1.16, 5.15, 0.146, 0.13, 0.31, 0.012);
    }
  }
  for (const [px, pz, yaw, span] of [[0, d / 2, 0, w], [0, -d / 2, Math.PI, w], [w / 2, 0, Math.PI / 2, d]]) {
    model.box('plaster', 0x9e917d, px - Math.sin(yaw) * 0.14, h + parapetH - 0.085,
      pz - Math.cos(yaw) * 0.14, span, 0.17, 0.31, yaw);
    const face = model.face(px, pz, yaw);
    for (const u of [-1.55, -0.78, 0, 0.78, 1.55]) {
      face('plaster', 0x8f8372, u, h + parapetH - 0.33, 0.014, 0.49, 0.5, 0.07);
    }
  }
  const bx = w / 2 - 0.4;
  const bz = d / 2 - 0.4;
  model.box('metal', iron, bx, h + 1.1, bz, 0.11, 2.2, 0.11);
  lantern(model, bx, h + parapetH + 1.41, bz, 0.28, 0xffa54d);
}

export function detailRamp(model, x, startZ, endZ, height, width) {
  const run = startZ - endZ;
  const rise = new THREE.Vector3(0, height, -run);
  const angle = Math.atan2(height, run);
  const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), angle);
  const plankCount = 34;
  for (let i = 0; i < plankCount; i++) {
    const t = (i + 0.5) / plankCount;
    model.part(unitBox, 'wood', i % 3 === 0 ? 0x9c7250 : 0x865d41, x, height * t + 0.04, startZ - run * t,
      width - 0.025, 0.056, rise.length() / plankCount - 0.018, rotation, false);
  }
  for (const side of [-1, 1]) {
    const edge = x + side * (width / 2 - 0.065);
    model.beam('wood', timber, [edge, -0.12, startZ], [edge, height - 0.12, endZ], 0.12, 0.15, true);
  }
  const supportX = x - width * 0.42;
  for (const t of [0.33, 0.66, 0.96]) {
    const y = height * t;
    const z = startZ - run * t;
    const braceRun = y * 0.48;
    const braceTop = y - braceRun * height / run - 0.27;
    model.box('wood', timber, supportX, y / 2, z, 0.24, y, 0.24, 0, true);
    model.beam('wood', lightWood, [supportX, y * 0.35, z], [supportX, braceTop, z + braceRun], 0.16, 0.17, true);
    model.box('stone', 0x766f62, supportX, 0.13, z, 0.4, 0.26, 0.4);
  }
}

export function detailCover(model, w, h, d) {
  for (const side of [-1, 1]) {
    const face = model.face(0, side * d / 2, side === 1 ? 0 : Math.PI);
    for (const x of [-w / 2 + 0.17, w / 2 - 0.17]) {
      face('plaster', 0x83796a, x, h / 2, 0.016, 0.29, h - 0.085, 0.075);
    }
  }
  model.box('plaster', 0x948778, 0, h + 0.06, 0, w + 0.1, 0.12, d + 0.1);
}

export function detailCrate(model, x, z, size) {
  for (const [px, pz, yaw] of [[x, z + size / 2, 0], [x, z - size / 2, Math.PI], [x + size / 2, z, Math.PI / 2], [x - size / 2, z, -Math.PI / 2]]) {
    const face = model.face(px, pz, yaw);
    for (const side of [-1, 1]) {
      face('wood', lightWood, 0, size * (0.5 + side * 0.4), 0.013, size, 0.12, 0.06);
      face('wood', lightWood, side * size * 0.4, size / 2, 0.014, 0.105, size - 0.24, 0.06);
      face('metal', iron, side * size * 0.39, size * 0.82, 0.05, 0.047, 0.047, 0.027);
    }
  }
}
