import * as THREE from 'three';
import { arenaRandom } from './arenaMaterials.js';

function createGroundTexture() {
  const canvas = document.createElement('canvas');
  const size = 1024;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const random = arenaRandom(8271);
  const scale = size / 100;
  const pixel = (coordinate) => size / 2 + coordinate * scale;
  ctx.fillStyle = '#46463b';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 490; i++) {
    const x = random() * size;
    const y = random() * size;
    const radius = 10 + random() * 95;
    const stain = ctx.createRadialGradient(x, y, 0, x, y, radius);
    stain.addColorStop(0, i % 2 ? 'rgba(138, 117, 85, 0.27)' : 'rgba(23, 28, 26, 0.26)');
    stain.addColorStop(1, 'rgba(71, 68, 55, 0)');
    ctx.fillStyle = stain;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  function trail(points, width) {
    ctx.beginPath();
    ctx.moveTo(pixel(points[0][0]), pixel(points[0][1]));
    for (const [x, z] of points.slice(1)) ctx.lineTo(pixel(x), pixel(z));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < 9; i++) {
      ctx.lineWidth = (width - i * width * 0.073) * scale;
      ctx.strokeStyle = 'rgba(151, 128, 95, 0.065)';
      ctx.stroke();
    }
  }

  trail([[2, 24], [1, 15], [-1, 9], [-0.1, 4], [0.2, -1], [-1.4, -8], [2, -14], [3, -23]], 7.7);
  trail([[-13, 13], [-10, 7], [-7, 2], [-4, 2.5], [0, 2], [5, 3.2], [9, 5.5], [13, 12]], 3.4);
  trail([[-12, -12], [-9.4, -10], [-5.5, -10.5], [-2, -11.3], [3, -11], [7, -9.5]], 2.6);

  // Soft contact shadows remain visible where the directional shadow frustum ends.
  for (const [x, z, w, d] of [
    [-7, -4.2, 3.7, 3.5], [8.6, -7.6, 3.6, 3.3], [-11.5, -15.5, 3.2, 2.65],
    [11.5, 10.8, 2.9, 2.5], [-10.5, 10.4, 2.8, 2.5]
  ]) {
    ctx.save();
    ctx.translate(pixel(x), pixel(z));
    ctx.scale(w * scale, d * scale);
    const shadow = ctx.createRadialGradient(0, 0, 0.34, 0, 0, 1);
    shadow.addColorStop(0, 'rgba(21, 22, 18, 0.53)');
    shadow.addColorStop(1, 'rgba(21, 22, 18, 0)');
    ctx.fillStyle = shadow;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  for (let i = 0; i < 22000; i++) {
    const x = random() * size;
    const y = random() * size;
    const w = 0.45 + random() * 1.9;
    const h = 0.4 + random() * 1.25;
    ctx.fillStyle = i % 3 ? 'rgba(31, 29, 24, 0.3)' : 'rgba(194, 174, 142, 0.44)';
    ctx.fillRect(x, y, w, h);
  }

  // Broken setts lead from the courtyard to the two landmarks.
  for (const [cx, cz, w, d] of [[-7, 0.1, 2.1, 3.25], [5.4, 3.5, 2.4, 1.9], [-0.6, 3.3, 3.2, 2.0]]) {
    const tones = ['#6e6352', '#746956', '#7e725d', '#827762', '#6a5f4f'];
    for (let z = -d / 2; z < d / 2; z += 0.29) {
      for (let x = -w / 2; x < w / 2; x += 0.37) {
        if (random() < 0.24 + 0.26 * Math.abs(x / w * 2)) continue;
        const px = pixel(cx + x + random() * 0.14);
        const py = pixel(cz + z + random() * 0.09);
        const pw = (0.25 + random() * 0.08) * scale;
        const ph = (0.17 + random() * 0.08) * scale;
        ctx.fillStyle = tones[Math.floor(random() * tones.length)];
        ctx.fillRect(px, py, pw, ph);
        ctx.fillStyle = 'rgba(175, 151, 112, 0.35)';
        ctx.fillRect(px + 0.4, py, pw - 0.8, 0.6);
      }
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createRidgeline() {
  const random = arenaRandom(682);
  const segments = 64;
  const positions = [];
  const colors = [];
  const indices = [];
  const stone = new THREE.Color();
  for (const [baseRadius, maxHeight, tint] of [[49, 10, 0x555951], [80, 20, 0x6c706d]]) {
    const start = positions.length / 3;
    const peaks = Array.from({ length: segments }, () => random());
    for (let i = 0; i < segments; i++) {
      const angle = i / segments * Math.PI * 2;
      const radius = baseRadius + 2 * Math.sin(angle * 5) + random() * 3;
      const height = maxHeight * (0.18 + peaks[i] * 0.48 + peaks[(i + 1) % segments] * 0.19);
      const x = Math.cos(angle);
      const z = Math.sin(angle);
      positions.push(x * (radius - 5), -0.5, z * (radius - 5), x * radius, height, z * radius);
      stone.setHex(tint).multiplyScalar(0.73 + random() * 0.2);
      colors.push(stone.r, stone.g, stone.b);
      stone.multiplyScalar(1.1);
      colors.push(stone.r, stone.g, stone.b);
      const a = start + i * 2;
      const b = start + ((i + 1) % segments) * 2;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
}

function createSky(horizon) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      horizon: { value: horizon },
      zenith: { value: new THREE.Color(0x374657) }
    },
    vertexShader: `
      varying vec3 skyDirection;
      void main() {
        skyDirection = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 horizon;
      uniform vec3 zenith;
      varying vec3 skyDirection;
      void main() {
        vec3 direction = normalize(skyDirection);
        vec3 color = mix(horizon, zenith, smoothstep(0.0, 0.65, direction.y));
        float haze = pow(max(dot(direction, normalize(vec3(0.6, 0.16, 0.82))), 0.0), 11.0);
        gl_FragColor = vec4(color + vec3(0.08, 0.049, 0.022) * haze, 1.0);
        #include <colorspace_fragment>
      }
    `
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(98, 20, 12), material);
  sky.renderOrder = 100;
  return sky;
}

export function addArenaTerrain(scene, horizon) {
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(100, 100),
    new THREE.MeshLambertMaterial({ map: createGroundTexture() })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground, createRidgeline(), createSky(horizon));
}
