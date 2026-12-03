import * as THREE from 'three';
import { addArenaTerrain } from './arenaTerrain.js';

export function createSceneContext() {
  const scene = new THREE.Scene();
  const horizon = new THREE.Color(0x8c8477);
  scene.background = horizon;
  scene.fog = new THREE.Fog(horizon, 34, 105);

  const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.1, 140);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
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

  return { scene, camera, renderer };
}
