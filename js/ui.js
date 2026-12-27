import * as THREE from 'three';

/**
 * initUI — Dansk glassmorphism-UI ovenpå 3D-aquariet.
 *
 * Bygger titellayout, betjeningspanel (Fodr / Antal fisk / Dag-Nat),
 * FPS-tæller og "tryk for at fodre"-raycasting på canvas'et.
 * Alle tekster er på dansk, alle klasser er præfikset `aq-`.
 *
 * @param {object} ctx  { scene, camera, renderer, controls, fish, effects }
 * @returns {{ update: (dt: number, elapsed: number) => void }}
 */
export function initUI(ctx) {
  const camera = ctx.camera;
  const canvas = ctx.renderer.domElement;
  const fish = ctx.fish;
  const effects = ctx.effects;

  const FOOD_Y = 33;
  const FEED_COOLDOWN_MS = 1000;
  const TAP_MAX_MOVE = 6;      // px — bevægelse under denne tæller som tryk
  const TAP_MAX_DURATION = 400; // ms — varighed under denne tæller som tryk

  // ------------------------------------------------------------------
  // 1) Injection af stylesheet (kun én gang, præfikset aq-)
  // ------------------------------------------------------------------
  const styleId = 'aq-ui-style';
  if (!document.getElementById(styleId)) {
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = `
      .aq-title, .aq-panel, .aq-btn, .aq-fps {
        font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      }

      .aq-glass {
        background: rgba(3, 18, 32, 0.46);
        -webkit-backdrop-filter: blur(14px) saturate(1.2);
        backdrop-filter: blur(14px) saturate(1.2);
        border: 1px solid rgba(175, 230, 255, 0.18);
        border-radius: 14px;
        box-shadow: 0 10px 36px rgba(0, 0, 0, 0.28), inset 0 1px rgba(255, 255, 255, 0.06);
      }

      /* Titellayout — øverst til venstre */
      .aq-title {
        position: fixed;
        top: 16px;
        left: 16px;
        z-index: 20;
        padding: 12px 18px;
        color: #eaf6ff;
        user-select: none;
        -webkit-user-select: none;
      }
      .aq-title h1 {
        margin: 0;
        font-size: 18px;
        font-weight: 700;
        letter-spacing: 0.2px;
      }
      .aq-title p {
        margin: 3px 0 0;
        font-size: 11.5px;
        color: rgba(234, 246, 255, 0.6);
        letter-spacing: 0.4px;
      }

      /* Betjeningspanel — nederst i midten, bryder på små skærme */
      .aq-panel {
        position: fixed;
        left: 50%;
        bottom: 16px;
        transform: translateX(-50%);
        z-index: 20;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-wrap: wrap;
        gap: 10px;
        padding: 10px 14px;
        max-width: min(92vw, 760px);
        user-select: none;
        -webkit-user-select: none;
      }
      .aq-controls {
        display: flex;
        align-items: center;
        justify-content: center;
        flex-wrap: wrap;
        gap: 10px;
      }
      .aq-panel.aq-collapsed .aq-controls { display: none; }

      /* Knapper */
      .aq-btn {
        appearance: none;
        -webkit-appearance: none;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.08);
        color: #eaf6ff;
        font-size: 13.5px;
        font-weight: 600;
        line-height: 1;
        min-height: 40px;
        padding: 8px 16px;
        border-radius: 10px;
        cursor: pointer;
        touch-action: manipulation;
        transition: transform 120ms ease, background-color 160ms ease,
          filter 160ms ease, opacity 160ms ease;
      }
      .aq-btn:not(.aq-feed):hover { background: rgba(255, 255, 255, 0.15); }
      .aq-btn:active { transform: scale(0.94); }
      .aq-btn:focus-visible { outline: 2px solid #3fd6c2; outline-offset: 2px; }

      /* Primær Fodr-knap — varm ravfarve → teal gradient */
      .aq-feed {
        background: linear-gradient(135deg, #f6ad3c 0%, #ef8f3a 45%, #17b3a3 100%);
        border-color: transparent;
        color: #07222b;
        font-weight: 700;
        box-shadow: 0 4px 16px rgba(23, 179, 163, 0.28);
      }
      .aq-feed:hover { filter: brightness(1.08); }
      .aq-feed.aq-cooling { opacity: 0.55; cursor: default; }

      .aq-pop { animation: aq-pop 240ms ease; }
      @keyframes aq-pop {
        0% { transform: scale(1); }
        40% { transform: scale(0.9); }
        100% { transform: scale(1); }
      }

      /* Slider — Antal fisk */
      .aq-slider-group {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-height: 40px;
        padding: 0 4px;
      }
      .aq-slider-label {
        font-size: 12.5px;
        color: rgba(234, 246, 255, 0.78);
        white-space: nowrap;
      }
      .aq-slider-value {
        font-size: 12.5px;
        font-weight: 700;
        color: #3fd6c2;
        min-width: 2.2ch;
        text-align: right;
        font-variant-numeric: tabular-nums;
      }
      .aq-slider {
        -webkit-appearance: none;
        appearance: none;
        width: 150px;
        height: 4px;
        border-radius: 2px;
        background: rgba(255, 255, 255, 0.22);
        outline: none;
        cursor: pointer;
      }
      .aq-slider::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: #3fd6c2;
        border: 2px solid rgba(4, 18, 32, 0.9);
        box-shadow: 0 1px 6px rgba(0, 0, 0, 0.45);
      }
      .aq-slider::-moz-range-thumb {
        width: 13px;
        height: 13px;
        border-radius: 50%;
        background: #3fd6c2;
        border: 2px solid rgba(4, 18, 32, 0.9);
        box-shadow: 0 1px 6px rgba(0, 0, 0, 0.45);
      }
      .aq-slider::-moz-range-track {
        height: 4px;
        border-radius: 2px;
        background: rgba(255, 255, 255, 0.22);
      }
      .aq-slider:focus-visible { outline: 2px solid #3fd6c2; outline-offset: 4px; }

      /* Sammenklap-knap (☰) — ses kun på smalle skærme */
      .aq-collapse { display: none; min-width: 42px; padding: 8px 11px; }

      /* FPS-tæller — nederst til højre, diskret */
      .aq-fps {
        position: fixed;
        right: 14px;
        bottom: 12px;
        z-index: 20;
        font-size: 11px;
        letter-spacing: 0.6px;
        color: rgba(234, 246, 255, 0.42);
        font-variant-numeric: tabular-nums;
        user-select: none;
        -webkit-user-select: none;
        pointer-events: none;
      }

      /* Mobil / små skærme */
      @media (max-width: 640px) {
        .aq-title { top: 10px; left: 10px; padding: 9px 13px; border-radius: 12px; }
        .aq-title h1 { font-size: 15px; }
        .aq-title p { font-size: 10.5px; margin-top: 2px; }
        .aq-panel {
          bottom: 10px;
          gap: 8px;
          padding: 8px 10px;
          max-width: calc(100vw - 16px);
        }
        .aq-controls { gap: 8px; }
        .aq-btn { min-height: 42px; font-size: 13px; padding: 8px 13px; }
        .aq-feed { padding: 8px 15px; }
        .aq-slider-group { gap: 6px; padding: 0 2px; }
        .aq-slider { width: 100px; }
        .aq-collapse { display: inline-flex; align-items: center; justify-content: center; }
        .aq-fps { top: 12px; right: 12px; bottom: auto; }
      }

      @media (prefers-reduced-motion: reduce) {
        .aq-btn { transition: none; }
        .aq-pop { animation: none; }
      }
    `;
    document.body.appendChild(style);
  }

  // ------------------------------------------------------------------
  // 2) Titellayout — øverst til venstre
  // ------------------------------------------------------------------
  const title = document.createElement('div');
  title.className = 'aq-title aq-glass';
  const titleHeading = document.createElement('h1');
  titleHeading.textContent = '🐠 3D Aquarium';
  const titleSub = document.createElement('p');
  titleSub.textContent = 'Et levende akvarium';
  title.append(titleHeading, titleSub);
  document.body.appendChild(title);

  // ------------------------------------------------------------------
  // 3) Betjeningspanel — nederst i midten
  // ------------------------------------------------------------------
  const panel = document.createElement('div');
  panel.className = 'aq-panel aq-glass';
  panel.setAttribute('role', 'toolbar');
  panel.setAttribute('aria-label', 'Akvariebetjening');

  const controls = document.createElement('div');
  controls.className = 'aq-controls';

  // --- Fodr-knap -----------------------------------------------------
  const feedBtn = document.createElement('button');
  feedBtn.type = 'button';
  feedBtn.className = 'aq-btn aq-feed';
  feedBtn.textContent = '🍤 Fodr';
  feedBtn.title = 'Slå føde i akvariet';

  // --- Slider: Antal fisk ---------------------------------------------
  const sliderGroup = document.createElement('div');
  sliderGroup.className = 'aq-slider-group';

  const sliderLabel = document.createElement('label');
  sliderLabel.className = 'aq-slider-label';
  sliderLabel.textContent = 'Antal fisk';
  sliderLabel.htmlFor = 'aq-fish-count';

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.id = 'aq-fish-count';
  slider.className = 'aq-slider';
  slider.min = '8';
  slider.max = '80';
  slider.step = '1';
  let initialCount = Math.round(Number(fish.count));
  if (!Number.isFinite(initialCount)) initialCount = 24;
  initialCount = THREE.MathUtils.clamp(initialCount, 8, 80);
  slider.value = String(initialCount);

  const sliderValue = document.createElement('span');
  sliderValue.className = 'aq-slider-value';
  sliderValue.textContent = slider.value;

  sliderGroup.append(sliderLabel, slider, sliderValue);

  slider.addEventListener('input', () => {
    const value = Number(slider.value);
    sliderValue.textContent = String(value);
    fish.setCount(value);
  });

  // --- Dag/nat-skifter --------------------------------------------------
  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'aq-btn';
  toggleBtn.textContent = '🌙 Nat';
  toggleBtn.setAttribute('aria-pressed', 'false');
  let nightMode = false;
  toggleBtn.addEventListener('click', () => {
    nightMode = !nightMode;
    effects.setMode(nightMode ? 'night' : 'day');
    toggleBtn.textContent = nightMode ? '☀️ Dag' : '🌙 Nat';
    toggleBtn.setAttribute('aria-pressed', String(nightMode));
  });

  // --- Sammenklap-knap (☰) — vises kun på smalle skærme -----------------
  const collapseBtn = document.createElement('button');
  collapseBtn.type = 'button';
  collapseBtn.className = 'aq-btn aq-collapse';
  collapseBtn.textContent = '☰';
  collapseBtn.setAttribute('aria-label', 'Vis eller skjul betjening');
  collapseBtn.setAttribute('aria-expanded', 'true');
  collapseBtn.addEventListener('click', () => {
    const collapsed = panel.classList.toggle('aq-collapsed');
    collapseBtn.setAttribute('aria-expanded', String(!collapsed));
  });

  // På telefonen starter akvariet med et minimalt panel, så scenen ikke
  // skjules af kontrollerne. ☰ åbner dem uden at ændre layoutet.
  if (window.matchMedia('(max-width: 600px)').matches) {
    panel.classList.add('aq-collapsed');
    collapseBtn.setAttribute('aria-expanded', 'false');
  }

  controls.append(feedBtn, sliderGroup, toggleBtn);
  panel.append(controls, collapseBtn);
  document.body.appendChild(panel);

  // ------------------------------------------------------------------
  // 4) Fodr-knap: tilfældig position + ~1 sek. cooldown + tryk-animation
  // ------------------------------------------------------------------
  let feedReadyAt = 0;
  feedBtn.addEventListener('click', () => {
    const now = performance.now();
    if (now < feedReadyAt) return; // cooldown
    feedReadyAt = now + FEED_COOLDOWN_MS;
    feedBtn.classList.add('aq-cooling');
    window.setTimeout(() => feedBtn.classList.remove('aq-cooling'), FEED_COOLDOWN_MS);

    // Genstart pop-animationen
    feedBtn.classList.remove('aq-pop');
    void feedBtn.offsetWidth;
    feedBtn.classList.add('aq-pop');

    fish.setFood(new THREE.Vector3(
      THREE.MathUtils.randFloat(-20, 20),
      FOOD_Y,
      THREE.MathUtils.randFloat(-10, 10)
    ));
  });
  feedBtn.addEventListener('animationend', () => feedBtn.classList.remove('aq-pop'));

  // ------------------------------------------------------------------
  // 5) Tryk/pink på canvas for at fodre (raycast mod planen y = 33)
  //    Lyttere sidder kun på canvas'et, så UI-klik aldrig udløser fodring.
  // ------------------------------------------------------------------
  const feedPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -FOOD_Y);
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const hitPoint = new THREE.Vector3();
  let activePointerId = null;
  let downX = 0;
  let downY = 0;
  let downTime = 0;

  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (activePointerId !== null) return; // kun første pegning/finger
    activePointerId = event.pointerId;
    downX = event.clientX;
    downY = event.clientY;
    downTime = performance.now();
  });

  canvas.addEventListener('pointerup', (event) => {
    if (event.pointerId !== activePointerId) return;
    activePointerId = null;

    // Kun korte, næsten stationære tryk — træk (OrbitControls) ignoreres.
    const moved = Math.hypot(event.clientX - downX, event.clientY - downY);
    const duration = performance.now() - downTime;
    if (moved >= TAP_MAX_MOVE || duration >= TAP_MAX_DURATION) return;

    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(pointerNdc, camera);
    const hit = raycaster.ray.intersectPlane(feedPlane, hitPoint);
    if (!hit) return; // strålen rammer ikke planen (parallel eller bagved)

    const x = THREE.MathUtils.clamp(hit.x, -30, 30);
    const z = THREE.MathUtils.clamp(hit.z, -16, 16);
    fish.setFood(new THREE.Vector3(x, FOOD_Y, z));
  });

  canvas.addEventListener('pointercancel', (event) => {
    if (event.pointerId === activePointerId) activePointerId = null;
  });

  // ------------------------------------------------------------------
  // 6) FPS-tæller — nederst til højre, opdateres ~hver 500 ms
  // ------------------------------------------------------------------
  const fpsEl = document.createElement('div');
  fpsEl.className = 'aq-fps';
  fpsEl.textContent = '-- FPS';
  document.body.appendChild(fpsEl);
  let frameCount = 0;
  let frameTime = 0;

  // ------------------------------------------------------------------
  // 7) Pr. frame: kun FPS-bogføring — intet tungt her.
  // ------------------------------------------------------------------
  return {
    update(dt, elapsed) {
      if (!Number.isFinite(dt) || dt <= 0) return;
      frameCount += 1;
      frameTime += dt;
      if (frameTime >= 0.5) {
        fpsEl.textContent = `${Math.round(frameCount / frameTime)} FPS`;
        frameCount = 0;
        frameTime = 0;
      }
    }
  };
}
