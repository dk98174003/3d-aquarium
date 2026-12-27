import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createFishSystem } from './fish.js';
import { createBottomLife } from './bottom-life.js';
import { buildEnvironment } from './environment.js';
import { initEffects } from './effects.js';
import { initUI } from './ui.js';

window.__aq = { status: 'init', errors: [], fish: 0 };

try {
  const canvas = document.getElementById('scene');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;

  const scene = new THREE.Scene();

  const initialAspect = window.innerWidth / window.innerHeight;
  const camera = new THREE.PerspectiveCamera(initialAspect < 0.8 ? 45 : 50, initialAspect, 0.1, 600);
  camera.position.set(0, 20, initialAspect < 0.8 ? 70 : 72);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 14, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance = 18;
  controls.maxDistance = 160;
  controls.minPolarAngle = 0.1;
  controls.maxPolarAngle = Math.PI * 0.55;

  // Order matters: effects owns background/fog/lights, then environment, fish, UI.
  const effects = initEffects(scene, renderer, camera);
  const env = buildEnvironment(scene);
  const bottomLife = createBottomLife(scene, env.sandHeight);
  const fish = createFishSystem(scene);
  const ui = initUI({ scene, camera, renderer, controls, fish, effects });

  const clock = new THREE.Clock();
  let elapsed = 0;

  function tick(dtOverride) {
    const dt = Math.min(dtOverride !== undefined ? dtOverride : clock.getDelta(), 0.05);
    elapsed += dt;
    effects.update(dt, elapsed);
    env.update(dt, elapsed);
    bottomLife.update(dt, elapsed);
    fish.update(dt, elapsed);
    ui.update(dt, elapsed);
    controls.update();
    renderer.render(scene, camera);
  }
  renderer.setAnimationLoop(tick);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.fov = camera.aspect < 0.8 ? 45 : 50;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // Debug/verification handle (used by the headless browser check).
  // step(n) drives the loop synchronously — needed because headless Chrome
  // throttles requestAnimationFrame while the page is not visible.
  window.__aq = { status: 'ok', fish: fish.count, crab: bottomLife.crabCount, shrimp: bottomLife.shrimpCount, three: THREE.REVISION };
  window.__aqDebug = { scene, camera, renderer, controls, fish, env, bottomLife, effects,
                       step: (n = 1) => { for (let i = 0; i < n; i++) tick(1 / 60); },
                       get elapsed() { return elapsed; } };

  const loading = document.getElementById('loading');
  if (loading) loading.remove();
} catch (err) {
  window.__aq = { status: 'error', message: String((err && err.stack) || err) };
  const loading = document.getElementById('loading');
  if (loading) loading.textContent = 'Fejl: ' + ((err && err.message) || err);
  console.error(err);
}
