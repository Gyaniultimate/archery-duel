import * as THREE from 'three';
import { addArenaTerrain } from './arenaTerrain.js';

export function createSceneContext() {
  const scene = new THREE.Scene();
  const horizon = new THREE.Color(0x8c8477);
  scene.background = horizon;
  scene.fog = new THREE.Fog(horizon, 34, 105);

  const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.1, 140);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.domElement.className = 'game-viewport';
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  document.body.appendChild(renderer.domElement);

  scene.add(new THREE.HemisphereLight(0xdde7f0, 0x594b3b, 1.55));

  const dirLight = new THREE.DirectionalLight(0xffdfb7, 2.2);
  dirLight.position.set(8, 14, 10);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(2048, 2048);
  const d = 18;
  dirLight.shadow.camera.left = -d;
  dirLight.shadow.camera.right = d;
  dirLight.shadow.camera.top = d;
  dirLight.shadow.camera.bottom = -d;
  scene.add(dirLight);

  addArenaTerrain(scene, horizon);

  let viewportWidth = 0;
  let viewportHeight = 0;
  let shadowSize = 2048;

  function resizeViewport(touchMode = false) {
    const canvas = renderer.domElement;
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, touchMode ? 1.25 : 2);
    if (renderer.getPixelRatio() !== pixelRatio) renderer.setPixelRatio(pixelRatio);
    if (width !== viewportWidth || height !== viewportHeight) {
      viewportWidth = width;
      viewportHeight = height;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    }
    const nextShadowSize = touchMode ? 1024 : 2048;
    if (nextShadowSize !== shadowSize) {
      shadowSize = nextShadowSize;
      dirLight.shadow.mapSize.set(shadowSize, shadowSize);
      dirLight.shadow.map?.dispose();
      dirLight.shadow.map = null;
    }
    return { width, height };
  }

  resizeViewport(window.matchMedia('(pointer: coarse)').matches);
  return { scene, camera, renderer, resizeViewport };
}
