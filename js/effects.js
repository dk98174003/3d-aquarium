import * as THREE from 'three';

/**
 * effects.js — atmosphere & living light for the aquarium.
 *
 * Owns: scene.background, scene.fog, every light, the gradient backdrop,
 * floor caustics, god rays, the water surface, bubble streams and marine
 * snow. Everything is procedural (GLSL strings + canvas-drawn sprites):
 * no external assets, no shadow maps, one THREE.Points per particle system.
 *
 * Usage:
 *   const fx = initEffects(scene, renderer, camera);
 *   fx.update(dt, elapsed);   // every frame
 *   fx.setMode('night');      // 'day' | 'night', smooth ~1 s crossfade
 *   fx.dispose();             // remove everything this module added
 */
export function initEffects(scene, renderer, camera) {
  // ---------------------------------------------------------------- bookkeeping
  const previousBackground = scene.background;
  const previousFog = scene.fog;
  const added = [];

  function add(obj) {
    scene.add(obj);
    added.push(obj);
    return obj;
  }

  function makeRadialSprite(stops) {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const [offset, color] of stops) grad.addColorStop(offset, color);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ------------------------------------------------------------- mode targets
  const DAY = {
    bg: new THREE.Color(0x082f49),
    fogColor: new THREE.Color(0x0b3d58),
    fogDensity: 0.0068,
    gradTop: new THREE.Color(0x237fa6),
    gradBottom: new THREE.Color(0x042b42),
    hemiSky: new THREE.Color(0xa0d9ed),
    hemiGround: new THREE.Color(0x29452f),
    hemiIntensity: 1.0,
    keyColor: new THREE.Color(0xffe8c4),
    keyIntensity: 1.65,
    fillIntensity: 0.42,
    lampIntensity: 0.0,
    caustics: 0.13,
    rays: 0.85,
    water: 1.0,
    waterDeep: new THREE.Color(0x0d5b78),
    waterGlint: new THREE.Color(0xf0ffff),
    waterline: 0.60,
    bubbles: 0.75,
    snow: 0.36,
  };

  const NIGHT = {
    bg: new THREE.Color(0x020a18),
    fogColor: new THREE.Color(0x03101f),
    fogDensity: 0.0100,
    gradTop: new THREE.Color(0x0a2138),
    gradBottom: new THREE.Color(0x01060f),
    hemiSky: new THREE.Color(0x2e4f78),
    hemiGround: new THREE.Color(0x0a1220),
    hemiIntensity: 0.25,
    keyColor: new THREE.Color(0xa9c4ff),
    keyIntensity: 0.45,
    fillIntensity: 0.0,
    lampIntensity: 220.0, // physical falloff (decay 2) at cm scale
    caustics: 0.03,
    rays: 0.12,
    water: 0.45,
    waterDeep: new THREE.Color(0x06293f),
    waterGlint: new THREE.Color(0x9fc2ff),
    waterline: 0.28,
    bubbles: 0.50,
    snow: 0.18,
  };

  let blend = 0;        // 0 = day, 1 = night
  let targetBlend = 0;

  // -------------------------------------------------------------------- lights
  const hemiLight = new THREE.HemisphereLight(DAY.hemiSky, DAY.hemiGround, DAY.hemiIntensity);
  add(hemiLight);

  const keyLight = new THREE.DirectionalLight(DAY.keyColor, DAY.keyIntensity);
  keyLight.position.set(30, 60, 25);
  add(keyLight);

  const fillLight = new THREE.DirectionalLight(0x6fa8ff, DAY.fillIntensity);
  fillLight.position.set(-25, 15, -40);
  add(fillLight);

  const lampLight = new THREE.PointLight(0xffa85f, DAY.lampIntensity, 110, 2);
  lampLight.position.set(24, 30, 12); // top corner, above the right air stone
  add(lampLight);

  // ------------------------------------------------------- background and fog
  const bgColor = new THREE.Color(DAY.bg);
  scene.background = bgColor;
  const fog = new THREE.FogExp2(DAY.fogColor, DAY.fogDensity);
  scene.fog = fog;

  // Large inverted sphere with a two-color vertical gradient (prettier than
  // a flat clear color; fog does not touch it, so the horizon stays crisp).
  const backdropGeo = new THREE.SphereGeometry(300, 32, 20);
  const backdropMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: DAY.gradTop.clone() },
      uBottom: { value: DAY.gradBottom.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uBottom;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uBottom, uTop, pow(h, 1.35));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const backdrop = new THREE.Mesh(backdropGeo, backdropMat);
  backdrop.renderOrder = -10;
  backdrop.frustumCulled = false;
  add(backdrop);

  // ----------------------------------------------------------------- caustics
  const causticsGeo = new THREE.PlaneGeometry(60, 34);
  const causticsMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: DAY.caustics },
      uColor: { value: new THREE.Color(0x9fd4f2) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uColor;
      varying vec2 vUv;

      // Layered animated interference web (classic caustic filaments).
      float causticWeb(vec2 uv, float t) {
        vec2 p = mod(uv * 6.28318, 6.28318) - 250.0;
        vec2 i = p;
        float c = 1.0;
        const float inten = 0.005;
        for (int n = 0; n < 4; n++) {
          float tt = t * (1.0 - 3.5 / float(n + 1));
          i = p + vec2(cos(tt - i.x) + sin(tt + i.y),
                       sin(tt - i.y) + cos(tt + i.x));
          c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten),
                                 p.y / (cos(i.y + tt) / inten)));
        }
        c /= 4.0;
        c = 1.17 - pow(c, 1.4);
        return clamp(pow(abs(c), 8.0), 0.0, 1.0);
      }

      void main() {
        float t = uTime * 0.55;
        float c = causticWeb(vUv * 5.0, t) * 0.75
                + causticWeb(vUv * 8.0 + 2.3, t * 0.75 + 4.0) * 0.55;
        vec2 edge = smoothstep(0.0, 0.22, vUv) * (1.0 - smoothstep(0.78, 1.0, vUv));
        float a = clamp(c * uIntensity * 2.2, 0.0, 1.0) * edge.x * edge.y;
        gl_FragColor = vec4(uColor * a, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const caustics = new THREE.Mesh(causticsGeo, causticsMat);
  caustics.rotation.x = -Math.PI / 2;
  // Hugs the sand (mounds ≤ ~1.0): dim + cyan + low reads as light projected
  // on the floor. High or bright it reads as a second water surface near the
  // bottom (user-reported on mobile).
  caustics.position.y = 0.62;
  caustics.renderOrder = 1;
  add(caustics);

  // ---------------------------------------------------------------- god rays
  const rayGeo = new THREE.PlaneGeometry(1, 1);
  const rayVert = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`;
  const rayFrag = /* glsl */ `
    uniform float uOpacity;
    uniform vec3 uColor;
    varying vec2 vUv;
    void main() {
      float edge = smoothstep(0.0, 0.52, vUv.x) * (1.0 - smoothstep(0.48, 1.0, vUv.x));
      float fall = pow(vUv.y, 1.9); // soft, diffused falloff toward the sand
      float a = edge * fall * uOpacity;
      gl_FragColor = vec4(uColor * a, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  const rayDefs = [
    { x: -18, z: -6,  w: 5.5, ry: 0.5, phase: 0.0, speed: 0.31, base: 0.075 },
    { x:  -4, z:  8,  w: 4.0, ry: 1.3, phase: 2.1, speed: 0.23, base: 0.060 },
    { x:  10, z: -10, w: 6.5, ry: 2.1, phase: 4.0, speed: 0.27, base: 0.050 },
    { x:  20, z:  4,  w: 3.5, ry: 0.9, phase: 5.3, speed: 0.36, base: 0.045 },
  ];
  const rays = [];
  for (const def of rayDefs) {
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uOpacity: { value: def.base },
        uColor: { value: new THREE.Color(0xd9edff) },
      },
      vertexShader: rayVert,
      fragmentShader: rayFrag,
    });
    const mesh = new THREE.Mesh(rayGeo, mat);
    mesh.scale.set(def.w, 30, 1);
    mesh.position.set(def.x, 18.5, def.z);
    mesh.rotation.set(0.2, def.ry, -0.26); // ~15° tilt, matching the key light
    mesh.renderOrder = 2;
    add(mesh);
    rays.push({ material: mat, base: def.base, phase: def.phase, speed: def.speed });
  }

  // ------------------------------------------------------------ water surface
  // Real animated waterline: vertices are displaced by a sum of directional
  // sine waves (damped to zero at the glass so the water stays pinned to the
  // walls), and the fragment shader ties sun glints to the wave slopes
  // (Blinn specular + Fresnel), adds a bright meniscus band where the water
  // 'wets' the glass, and darkens the underside so the surface reads from
  // both above and from the side.
  const WATER_WAVE_GLSL = /* glsl */ `
    // Sum of directional sines; cheap and analytic. Max |h| ~ 0.68.
    float waveHeight(vec2 p, float t) {
      float h = 0.0;
      h += 0.28 * sin(p.x * 0.34 + t * 0.95);
      h += 0.18 * sin(p.y * 0.52 - t * 0.75 + 1.7);
      h += 0.10 * sin((p.x + p.y) * 0.21 + t * 0.55 + 0.5);
      h += 0.07 * sin(length(p - vec2(9.0, -6.0)) * 0.42 - t * 1.20);
      h += 0.05 * sin(p.x * 1.05 - p.y * 0.85 + t * 1.85);
      return h;
    }`;

  const waterGeo = new THREE.PlaneGeometry(64, 36, 96, 64);
  waterGeo.rotateX(-Math.PI / 2); // bake the rotation in: local y = world up
  const waterMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1.0 },
      uDeep: { value: DAY.waterDeep.clone() },
      uGlint: { value: DAY.waterGlint.clone() },
      uLightPos: { value: new THREE.Vector3(30, 60, 25) }, // matches keyLight
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vDamp;
      ${WATER_WAVE_GLSL}
      void main() {
        vec3 pos = position;
        vec2 p = pos.xz;
        // Distance to the glass walls; waves damp out near the edges so the
        // waterline stays pinned to the glass instead of clipping through it.
        float dEdge = min(32.0 - abs(p.x), 18.0 - abs(p.y));
        float damp = smoothstep(0.0, 4.0, dEdge);
        pos.y += waveHeight(p, uTime) * damp;
        vDamp = damp;
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uDeep;
      uniform vec3 uGlint;
      uniform vec3 uLightPos;
      varying vec3 vWorldPos;
      varying float vDamp;
      ${WATER_WAVE_GLSL}
      void main() {
        float t = uTime;
        vec2 p = vWorldPos.xz;

        // Wave normal by finite differences — the slopes drive the glints.
        float e = 0.4;
        float h0 = waveHeight(p, t) * vDamp;
        float hx = waveHeight(p + vec2(e, 0.0), t) * vDamp;
        float hz = waveHeight(p + vec2(0.0, e), t) * vDamp;
        float sx = (hx - h0) / e;
        float sz = (hz - h0) / e;

        // Fine ripple detail (fragment-only, analytic derivatives): tilts the
        // normal up to ~40° so sun glints appear on wave faces from any angle
        // without needing finer geometry.
        float ph1 = p.x * 2.1 - p.y * 1.3 + t * 2.4;
        float ph2 = p.x * 1.4 + p.y * 2.6 - t * 1.9;
        float ph3 = (p.x - p.y) * 3.1 + t * 3.0;
        sx += vDamp * (0.210 * cos(ph1) + 0.112 * cos(ph2) + 0.186 * cos(ph3));
        sz += vDamp * (-0.130 * cos(ph1) + 0.208 * cos(ph2) - 0.186 * cos(ph3));
        vec3 N = normalize(vec3(-sx, 1.0, -sz));
        float slope = length(vec2(sx, sz));

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uLightPos - vWorldPos);
        vec3 Hv = normalize(L + V);
        float ndh = max(dot(N, Hv), 0.0);
        // Sharp sun sparkle + medium sheen + broad lobe (reads from above too).
        float spec = pow(ndh, 70.0) * 3.0 + pow(ndh, 18.0) * 0.45 + pow(ndh, 6.0) * 0.14;
        float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);

        // Crest shading + fine chop sparkle (the old interference look, now
        // concentrated on the steep, light-facing wave faces).
        float crest = clamp(h0 * 1.1 + 0.5, 0.0, 1.0);
        float chop = waveHeight(p * 2.3 + vec2(4.0, -3.0), t * 1.4) * 1.7 + 0.5;
        float sparkle = pow(smoothstep(0.55, 1.0, chop), 2.0) * (0.30 + 2.2 * slope);

        vec3 col = mix(uDeep * 0.45, uDeep * 1.75, crest);
        col += uGlint * (spec + fres * 0.30 + sparkle * 0.25);

        // Meniscus: bright band + faint halo where the surface meets the glass.
        float dEdge = min(32.0 - abs(vWorldPos.x), 18.0 - abs(vWorldPos.z));
        float meniscus = 1.0 - smoothstep(0.0, 1.25, dEdge);
        float halo = (1.0 - smoothstep(0.0, 5.0, dEdge)) * 0.28;
        col += uGlint * (meniscus * 0.85 + halo);

        float a = 0.30 + crest * 0.06 + sparkle * 0.06 + fres * 0.30
                + meniscus * 0.45 + halo * 0.15 + spec * 0.55;

        if (!gl_FrontFacing) {
          // Underside (the side view): dark teal body with moving silver
          // sparkle and a grazing-angle glow — water seen from below.
          vec3 under = uDeep * 0.45 + uGlint * (0.06 + sparkle * 0.55 + fres * 0.35 + spec * 0.5);
          col = mix(col, under, 0.75);
          a *= 0.9;
        }

        gl_FragColor = vec4(col, clamp(a, 0.0, 0.92) * uOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.position.y = 33.2; // intended waterline
  water.renderOrder = 3;
  add(water);

  // Faint 'under-surface' darkening band just below the waterline, hugging the
  // inside of each glass wall — the classic aquarium waterline stain, with a
  // thin wet-bright line right at the top. One shared geometry + material.
  const skirtGeo = new THREE.PlaneGeometry(1, 2.1);
  const skirtMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uOpacity: { value: DAY.waterline },
      uColor: { value: new THREE.Color(0x05202f) },
      uLineColor: { value: new THREE.Color(0xbfeaff) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform vec3 uColor;
      uniform vec3 uLineColor;
      varying vec2 vUv;
      void main() {
        float fade = smoothstep(0.0, 0.02, vUv.x) * (1.0 - smoothstep(0.98, 1.0, vUv.x));
        float stain = pow(vUv.y, 1.8) * 0.5;       // dark band below the line
        float line = smoothstep(0.88, 1.0, vUv.y); // wet bright line at the top
        float a = clamp(stain + line * 0.4, 0.0, 0.9) * fade * uOpacity;
        if (a < 0.004) discard;
        vec3 col = mix(uColor, uLineColor, line * 0.75);
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const skirtDefs = [
    { x: 0, z: 17.9, ry: 0, sx: 64 },
    { x: 0, z: -17.9, ry: Math.PI, sx: 64 },
    { x: -31.9, z: 0, ry: Math.PI / 2, sx: 36 },
    { x: 31.9, z: 0, ry: -Math.PI / 2, sx: 36 },
  ];
  for (const def of skirtDefs) {
    const m = new THREE.Mesh(skirtGeo, skirtMat);
    m.position.set(def.x, 32.15, def.z); // spans y 31.1 .. 33.2 (the waterline)
    m.rotation.y = def.ry;
    m.scale.x = def.sx;
    m.renderOrder = 3;
    add(m);
  }

  // ------------------------------------------------------ bubbles + snow mat
  const bubbleTex = makeRadialSprite([
    [0.00, 'rgba(255,255,255,0.10)'],
    [0.55, 'rgba(255,255,255,0.28)'],
    [0.78, 'rgba(255,255,255,0.90)'],
    [0.92, 'rgba(255,255,255,0.35)'],
    [1.00, 'rgba(255,255,255,0.00)'],
  ]);
  const snowTex = makeRadialSprite([
    [0.00, 'rgba(255,255,255,0.95)'],
    [0.40, 'rgba(255,255,255,0.50)'],
    [1.00, 'rgba(255,255,255,0.00)'],
  ]);

  function makePointsMaterial(texture, colorHex, opacity, additive, fadeIn, fadeRange) {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: {
        uMap: { value: texture },
        uColor: { value: new THREE.Color(colorHex) },
        uOpacity: { value: opacity },
        uScale: { value: 800 },
        uFadeIn: { value: fadeIn },
        uFadeRange: { value: fadeRange },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        uniform float uScale;
        uniform float uFadeIn;
        uniform float uFadeRange;
        varying float vFade;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float ps = aSize * uScale / max(-mv.z, 1.0);
          gl_PointSize = clamp(ps, 1.0, 90.0);
          gl_Position = projectionMatrix * mv;
          vFade = smoothstep(0.0, 1.0, (position.y - uFadeIn) / uFadeRange);
        }`,
      fragmentShader: additive ? /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vFade;
        void main() {
          float a = texture2D(uMap, gl_PointCoord).a * uOpacity * vFade;
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor * a, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` : /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vFade;
        void main() {
          float a = texture2D(uMap, gl_PointCoord).a * uOpacity * vFade;
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
  }

  // ------------------------------------------------------------------ bubbles
  const EMITTERS = [
    { x: -26, z: -13 },
    { x: 24, z: 12 },
  ];
  const BUBBLE_COUNT = 84;
  const bubblePos = new Float32Array(BUBBLE_COUNT * 3);
  const bubbleSize = new Float32Array(BUBBLE_COUNT);
  const bubbleState = new Array(BUBBLE_COUNT);

  function respawnBubble(i, scatter) {
    const s = bubbleState[i];
    const e = EMITTERS[s.emitter];
    s.speed = 1.1 + Math.random() * 1.8;
    s.phase = Math.random() * Math.PI * 2;
    s.freq = 1.4 + Math.random() * 2.0;
    s.amp = 0.35 + Math.random() * 1.25;
    s.ox = (Math.random() - 0.5) * 2.4;
    s.oz = (Math.random() - 0.5) * 2.4;
    bubblePos[i * 3] = e.x + s.ox;
    bubblePos[i * 3 + 1] = scatter ? 1.0 + Math.random() * 30.0 : 0.9 + Math.random() * 0.5;
    bubblePos[i * 3 + 2] = e.z + s.oz;
  }

  for (let i = 0; i < BUBBLE_COUNT; i++) {
    bubbleState[i] = { emitter: i % 2, speed: 2, phase: 0, freq: 2, amp: 1, ox: 0, oz: 0 };
    bubbleSize[i] = 0.22 + Math.random() * 0.78;
    respawnBubble(i, true);
  }

  const bubbleMat = makePointsMaterial(bubbleTex, 0xcfeaff, DAY.bubbles, true, 0.8, 3.0);
  const bubbleGeo = new THREE.BufferGeometry();
  bubbleGeo.setAttribute('position',
    new THREE.BufferAttribute(bubblePos, 3).setUsage(THREE.DynamicDrawUsage));
  bubbleGeo.setAttribute('aSize', new THREE.BufferAttribute(bubbleSize, 1));
  const bubblePoints = new THREE.Points(bubbleGeo, bubbleMat);
  bubblePoints.frustumCulled = false;
  bubblePoints.renderOrder = 4;
  add(bubblePoints);

  // -------------------------------------------------------------- marine snow
  const SNOW_COUNT = 320;
  const snowPos = new Float32Array(SNOW_COUNT * 3);
  const snowSize = new Float32Array(SNOW_COUNT);
  const snowDrift = new Float32Array(SNOW_COUNT * 2);
  const snowSeed = new Float32Array(SNOW_COUNT);
  for (let i = 0; i < SNOW_COUNT; i++) {
    snowPos[i * 3] = -32 + Math.random() * 64;
    snowPos[i * 3 + 1] = 0.5 + Math.random() * 32.0;
    snowPos[i * 3 + 2] = -18 + Math.random() * 36;
    snowSize[i] = 0.15 + Math.random() * 0.15;
    snowDrift[i * 2] = (Math.random() - 0.5) * 0.3;
    snowDrift[i * 2 + 1] = (Math.random() - 0.5) * 0.3;
    snowSeed[i] = Math.random() * Math.PI * 2;
  }

  const snowMat = makePointsMaterial(snowTex, 0xdde8f2, DAY.snow, false, -50, 1);
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position',
    new THREE.BufferAttribute(snowPos, 3).setUsage(THREE.DynamicDrawUsage));
  snowGeo.setAttribute('aSize', new THREE.BufferAttribute(snowSize, 1));
  const snowPoints = new THREE.Points(snowGeo, snowMat);
  snowPoints.frustumCulled = false;
  snowPoints.renderOrder = 5;
  add(snowPoints);

  // ------------------------------------------------------------ per-frame CPU
  function updateBubbles(dt, elapsed) {
    for (let i = 0; i < BUBBLE_COUNT; i++) {
      const s = bubbleState[i];
      const j = i * 3;
      const y = bubblePos[j + 1] + s.speed * dt;
      if (y > 33.0) {
        respawnBubble(i, false); // back to the air stone
        continue;
      }
      const e = EMITTERS[s.emitter];
      bubblePos[j] = e.x + s.ox + Math.sin(elapsed * s.freq + s.phase) * s.amp * 0.35;
      bubblePos[j + 1] = y;
      bubblePos[j + 2] = e.z + s.oz + Math.cos(elapsed * s.freq * 0.83 + s.phase) * s.amp * 0.30;
    }
    bubbleGeo.attributes.position.needsUpdate = true;
  }

  function updateSnow(dt, elapsed) {
    for (let i = 0; i < SNOW_COUNT; i++) {
      const j = i * 3;
      const sway = Math.sin(elapsed * 0.4 + snowSeed[i]) * 0.25;
      snowPos[j] += (snowDrift[i * 2] + sway) * dt;
      snowPos[j + 1] -= (0.08 + (snowSeed[i] / Math.PI) * 0.07) * dt;
      snowPos[j + 2] += snowDrift[i * 2 + 1] * dt;
      if (snowPos[j + 1] < 0.4) snowPos[j + 1] += 32.4;
      if (snowPos[j] > 32) snowPos[j] -= 64; else if (snowPos[j] < -32) snowPos[j] += 64;
      if (snowPos[j + 2] > 18) snowPos[j + 2] -= 36; else if (snowPos[j + 2] < -18) snowPos[j + 2] += 36;
    }
    snowGeo.attributes.position.needsUpdate = true;
  }

  // ----------------------------------------------------------- mode blending
  function applyMode() {
    const b = blend;
    hemiLight.intensity = THREE.MathUtils.lerp(DAY.hemiIntensity, NIGHT.hemiIntensity, b);
    hemiLight.color.lerpColors(DAY.hemiSky, NIGHT.hemiSky, b);
    hemiLight.groundColor.lerpColors(DAY.hemiGround, NIGHT.hemiGround, b);
    keyLight.intensity = THREE.MathUtils.lerp(DAY.keyIntensity, NIGHT.keyIntensity, b);
    keyLight.color.lerpColors(DAY.keyColor, NIGHT.keyColor, b);
    fillLight.intensity = THREE.MathUtils.lerp(DAY.fillIntensity, NIGHT.fillIntensity, b);
    lampLight.intensity = THREE.MathUtils.lerp(DAY.lampIntensity, NIGHT.lampIntensity, b);
    bgColor.lerpColors(DAY.bg, NIGHT.bg, b);
    fog.color.lerpColors(DAY.fogColor, NIGHT.fogColor, b);
    fog.density = THREE.MathUtils.lerp(DAY.fogDensity, NIGHT.fogDensity, b);
    backdropMat.uniforms.uTop.value.lerpColors(DAY.gradTop, NIGHT.gradTop, b);
    backdropMat.uniforms.uBottom.value.lerpColors(DAY.gradBottom, NIGHT.gradBottom, b);
    causticsMat.uniforms.uIntensity.value = THREE.MathUtils.lerp(DAY.caustics, NIGHT.caustics, b);
    waterMat.uniforms.uOpacity.value = THREE.MathUtils.lerp(DAY.water, NIGHT.water, b);
    waterMat.uniforms.uDeep.value.lerpColors(DAY.waterDeep, NIGHT.waterDeep, b);
    waterMat.uniforms.uGlint.value.lerpColors(DAY.waterGlint, NIGHT.waterGlint, b);
    skirtMat.uniforms.uOpacity.value = THREE.MathUtils.lerp(DAY.waterline, NIGHT.waterline, b);
    bubbleMat.uniforms.uOpacity.value = THREE.MathUtils.lerp(DAY.bubbles, NIGHT.bubbles, b);
    snowMat.uniforms.uOpacity.value = THREE.MathUtils.lerp(DAY.snow, NIGHT.snow, b);
  }

  function setMode(mode) {
    targetBlend = mode === 'night' ? 1 : 0;
  }

  // ------------------------------------------------------------------- update
  function update(dt, elapsed) {
    const step = Math.min(Math.max(dt, 0), 0.05);

    if (blend !== targetBlend) {
      blend = THREE.MathUtils.clamp(blend + Math.sign(targetBlend - blend) * step, 0, 1);
      applyMode();
    }

    causticsMat.uniforms.uTime.value = elapsed;
    waterMat.uniforms.uTime.value = elapsed;

    // Device-pixel scale so point sizes stay world-accurate on any DPR/resize.
    const fov = camera.isPerspectiveCamera ? camera.fov : 50;
    const pointScale = renderer.domElement.height /
      (2 * Math.tan(THREE.MathUtils.degToRad(fov) * 0.5));
    bubbleMat.uniforms.uScale.value = pointScale;
    snowMat.uniforms.uScale.value = pointScale;

    const rayFactor = THREE.MathUtils.lerp(DAY.rays, NIGHT.rays, blend);
    for (let i = 0; i < rays.length; i++) {
      const r = rays[i];
      const osc = 0.65 + 0.35 * Math.sin(elapsed * r.speed + r.phase);
      r.material.uniforms.uOpacity.value = r.base * osc * rayFactor;
    }

    updateBubbles(step, elapsed);
    updateSnow(step, elapsed);
  }

  // ------------------------------------------------------------------ dispose
  function dispose() {
    for (const obj of added) scene.remove(obj);
    added.length = 0;
    backdropGeo.dispose(); backdropMat.dispose();
    causticsGeo.dispose(); causticsMat.dispose();
    waterGeo.dispose(); waterMat.dispose();
    skirtGeo.dispose(); skirtMat.dispose();
    rayGeo.dispose();
    for (const r of rays) r.material.dispose();
    bubbleGeo.dispose(); bubbleMat.dispose(); bubbleTex.dispose();
    snowGeo.dispose(); snowMat.dispose(); snowTex.dispose();
    scene.background = previousBackground;
    scene.fog = previousFog;
  }

  applyMode(); // sync initial state (blend = 0 → day)

  return { update, setMode, dispose };
}
