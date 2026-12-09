// fish.js — procedural tropical fish system for the 3D aquarium.
//
// Everything is generated in code: bodies from scaled spheres, fins from
// triangle fans, colouring via per-vertex colours, motion via boids +
// wandering steering, plus a feeding system with sinking pellets.
// Model convention: nose points toward +Z, tail toward -Z.
// The only dependency is the shared three.js module provided by index.html.

import * as THREE from 'three';

export function createFishSystem(scene) {
  // ------------------------------------------------------------------ tuning
  const SWIM = { x0: -29, x1: 29, z0: -15, z1: 15 };
  const FOOD_NOTICE_R = 18;      // fish within this distance start chasing
  const EAT_R_SQ = 1.2 * 1.2;    // pellet is eaten below this distance
  const PELLETS_PER_FEED = 10;
  const PELLET_MAX = 36;
  const PELLET_SINK = 1.2;       // units per second
  const FOOD_EXPIRY = 30;        // seconds

  // ------------------------------------------------------------------ helpers
  function rand(a, b) { return a + Math.random() * (b - a); }

  function clampLen(v, m) {
    const l = v.length();
    if (l > m && l > 1e-9) v.multiplyScalar(m / l);
    return v;
  }

  function mix(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  function hsl(h, s, l) {
    h = ((h % 1) + 1) % 1;
    const f = (n) => {
      const k = (n + h * 12) % 12;
      return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [f(0), f(8), f(4)];
  }

  // Non-uniform scale with normal correction so flattened bodies shade smoothly.
  function scaleBody(g, sx, sy, sz) {
    const p = g.attributes.position, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      p.setXYZ(i, p.getX(i) * sx, p.getY(i) * sy, p.getZ(i) * sz);
      const nx = n.getX(i) / sx, ny = n.getY(i) / sy, nz = n.getZ(i) / sz;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      n.setXYZ(i, nx / l, ny / l, nz / l);
    }
    p.needsUpdate = true;
    n.needsUpdate = true;
  }

  // Per-vertex colours from a function of the local position, or a constant [r,g,b].
  function paint(geo, fn) {
    const p = geo.attributes.position;
    const c = new Float32Array(p.count * 3);
    const isFn = typeof fn === 'function';
    for (let i = 0; i < p.count; i++) {
      const rgb = isFn ? fn(p.getX(i), p.getY(i), p.getZ(i)) : fn;
      c[i * 3] = rgb[0]; c[i * 3 + 1] = rgb[1]; c[i * 3 + 2] = rgb[2];
    }
    geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return geo;
  }

  // Fin shapes are triangle lists in the YZ plane (x = 0).
  function fanTris(pts) { // pts: [[z, y], ...], fanned from pts[0]
    const tris = [];
    for (let i = 1; i < pts.length - 1; i++) {
      tris.push([
        [0, pts[0][1], pts[0][0]],
        [0, pts[i][1], pts[i][0]],
        [0, pts[i + 1][1], pts[i + 1][0]],
      ]);
    }
    return tris;
  }

  function trisGeo(tris) {
    const v = [];
    for (const t of tris) for (const p of t) v.push(p[0], p[1], p[2]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.computeVertexNormals();
    return g;
  }

  function forkTail(L, H) {
    return [
      [[0, 0.1, 0], [-0.4 * L, 0.03, 0], [-0.88 * L, H, 0]],
      [[0, -0.1, 0], [-0.88 * L, -H, 0], [-0.4 * L, -0.03, 0]],
      [[0, 0.16, 0], [-0.52 * L, 0, 0], [0, -0.16, 0]],
    ];
  }

  function fanTail(L, H) {
    return fanTris([
      [0, 0],
      [-0.5 * L, 0.85 * H], [-0.92 * L, 0.5 * H], [-L, 0],
      [-0.92 * L, -0.5 * H], [-0.5 * L, -0.85 * H],
    ]);
  }

  function doubleTail(L, H) { // flowing two-lobed tail (koi)
    const up = fanTris([[0, 0], [-0.45 * L, 0.75 * H], [-L, 0.6 * H], [-0.9 * L, 0.15 * H], [-0.3 * L, 0.03 * H]]);
    const dn = fanTris([[0, 0], [-0.45 * L, -0.75 * H], [-L, -0.6 * H], [-0.9 * L, -0.15 * H], [-0.3 * L, -0.03 * H]]);
    return up.concat(dn);
  }

  function pecTris(L) {
    return [[[0, 0, 0], [0.9 * L, 0.06, -0.3 * L], [0.3 * L, 0.05, -0.75 * L]]];
  }

  // Merge painted, non-indexed parts into a single geometry (one draw call).
  function mergeParts(parts) {
    let n = 0;
    for (const g of parts) n += g.attributes.position.count;
    const pos = new Float32Array(n * 3);
    const nor = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    let o = 0;
    for (const g of parts) {
      const c = g.attributes.position.count;
      pos.set(g.attributes.position.array.subarray(0, c * 3), o * 3);
      nor.set(g.attributes.normal.array.subarray(0, c * 3), o * 3);
      col.set(g.attributes.color.array.subarray(0, c * 3), o * 3);
      o += c;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return out;
  }

  // ------------------------------------------------------------- species
  // bx/by/bz = body half-extents, color(x,y,z) = body vertex colour,
  // dorsal/anal = fan points [z,y], tailTris/tailColor, pec = pectoral fin.
  // school: 'tight' | 'loose' | null (wander), quota = default population.
  const SPECCFG = [
    { // 1. neon tetra — small, electric blue stripe, red belly, fast tight school
      bx: 0.32, by: 0.5, bz: 1.25, eyeR: 0.09,
      color(x, y, z) {
        const u = z / 1.25, v = y / 0.5, w = Math.abs(x) / 0.32;
        if (w > 0.4 && v > 0.0 && v < 0.62) return [0.05, 0.75, 1.0];
        if (w > 0.35 && v <= 0.0 && v > -0.78 && u < 0.6 && u > -0.25) return [0.95, 0.17, 0.1];
        if (v < -0.55) return [0.88, 0.9, 0.94];
        return [0.72, 0.8, 0.88];
      },
      dorsal: [[0.45, 0.42], [-0.05, 0.75], [-0.55, 0.4]],
      anal: [[0.15, -0.4], [-0.25, -0.62], [-0.6, -0.35]],
      tailTris: forkTail(1.0, 0.55),
      tailColor: (z) => (z < -0.45 ? [0.45, 0.68, 0.9] : [0.8, 0.86, 0.92]),
      pecLen: 0.4, pecColor: [0.62, 0.78, 0.92],
      rough: 0.35, metal: 0.3,
      school: 'tight', cruise: 5.5, tailF: 10, tailA: 0.5, turnF: 9, quota: 8, y0: 6, y1: 28,
    },
    { // 2. clownfish — orange with three white bands, black fin edges
      bx: 0.42, by: 0.62, bz: 2.1, eyeR: 0.11,
      color(x, y, z) {
        const u = z / 2.1;
        if (Math.abs(u - 0.62) < 0.13 || Math.abs(u + 0.05) < 0.12 || Math.abs(u + 0.72) < 0.12) return [0.97, 0.97, 0.94];
        return [1.0, 0.42, 0.06];
      },
      dorsal: [[0.7, 0.55], [0.0, 1.05], [-0.9, 0.5]], dorsalColor: [0.08, 0.07, 0.08],
      anal: [[0.35, -0.5], [-0.2, -0.9], [-0.75, -0.45]], analColor: [0.08, 0.07, 0.08],
      tailTris: forkTail(1.15, 0.7),
      tailColor: (z) => (z < -0.8 ? [0.95, 0.95, 0.92] : [0.1, 0.08, 0.09]),
      pecLen: 0.5, pecColor: [0.12, 0.1, 0.11],
      rough: 0.5, metal: 0.1,
      school: 'loose', cruise: 3.0, tailF: 8, tailA: 0.45, turnF: 6, quota: 4, y0: 6, y1: 26,
    },
    { // 3. yellow tang — tall oval, flattened, vivid yellow
      bx: 0.3, by: 1.5, bz: 1.9, eyeR: 0.12,
      color(x, y, z) {
        const v = y / 1.5;
        if (v > 0.72) return [0.92, 0.72, 0.04];
        if (v < -0.6) return [1.0, 0.9, 0.4];
        return [1.0, 0.82, 0.05];
      },
      dorsal: [[0.95, 1.3], [0.0, 1.95], [-1.15, 1.25]],
      anal: [[0.65, -1.25], [-0.2, -1.9], [-1.05, -1.2]],
      tailTris: fanTail(1.05, 0.5),
      tailColor: (z) => (z < -0.75 ? [1.0, 0.93, 0.55] : [1.0, 0.84, 0.08]),
      pecLen: 0.45, pecColor: [1.0, 0.86, 0.25],
      rough: 0.45, metal: 0.1,
      school: 'loose', cruise: 3.4, tailF: 7, tailA: 0.4, turnF: 5, quota: 4, y0: 5, y1: 27,
    },
    { // 4. blue tang — royal blue body, yellow tail
      bx: 0.32, by: 1.35, bz: 2.05, eyeR: 0.12,
      color(x, y, z) {
        const v = y / 1.35, u = z / 2.05;
        if (v > 0.65) return [0.16, 0.42, 1.0];
        if (u < -0.6) return [0.07, 0.2, 0.75];
        return [0.1, 0.3, 0.95];
      },
      dorsal: [[0.9, 1.15], [0.0, 1.8], [-1.1, 1.1]],
      anal: [[0.6, -1.1], [-0.2, -1.75], [-1.0, -1.05]],
      tailTris: fanTail(1.2, 0.55),
      tailColor: () => [1.0, 0.8, 0.08],
      pecLen: 0.45, pecColor: [0.9, 0.75, 0.2],
      rough: 0.4, metal: 0.15,
      school: 'loose', cruise: 3.8, tailF: 7.5, tailA: 0.42, turnF: 5.5, quota: 4, y0: 5, y1: 27,
    },
    { // 5. angelfish — tall disc, silver/gold, vertical stripes, long fins, slow
      bx: 0.26, by: 1.5, bz: 1.5, eyeR: 0.11,
      color(x, y, z) {
        const u = z / 1.5, v = y / 1.5;
        if (Math.abs(u + 0.55) < 0.09 || Math.abs(u - 0.05) < 0.08 || Math.abs(u - 0.6) < 0.09) return [0.16, 0.13, 0.18];
        if (v > 0.4) return mix([0.85, 0.87, 0.92], [1.0, 0.8, 0.4], Math.min(1, (v - 0.4) * 1.8));
        if (v < -0.5) return [0.95, 0.95, 0.97];
        return [0.82, 0.85, 0.9];
      },
      dorsal: [[0.7, 1.3], [-0.1, 2.8], [-1.1, 1.25]],
      anal: [[0.5, -1.25], [-0.15, -2.6], [-1.0, -1.2]],
      tailTris: fanTail(0.85, 0.5),
      tailColor: () => [0.85, 0.86, 0.9],
      pecLen: 0.7, pecColor: [0.92, 0.92, 0.94],
      rough: 0.3, metal: 0.4,
      school: null, cruise: 1.8, tailF: 5, tailA: 0.35, turnF: 2.5, quota: 3, y0: 7, y1: 27,
    },
    { // 6. guppy — iridescent multi-colour body with a big fan tail
      bx: 0.3, by: 0.42, bz: 0.95, eyeR: 0.08,
      color(x, y, z) {
        const u = z / 0.95, v = y / 0.42;
        return hsl(u * 0.45 - v * 0.2 + 0.55, 0.85, 0.55);
      },
      dorsal: [[0.25, 0.4], [-0.15, 0.62], [-0.5, 0.38]],
      tailTris: fanTail(1.9, 1.05),
      tailColor: (z, y) => hsl(-z * 0.3 + y * 0.15 + 0.05, 0.9, 0.6),
      pecLen: 0.3, pecColor: [1.0, 0.75, 0.3],
      rough: 0.25, metal: 0.55,
      school: 'loose', cruise: 3.0, tailF: 9, tailA: 0.5, turnF: 7, quota: 6, y0: 5, y1: 28,
    },
    { // 7. koi — orange/white patches, flowing double tail, slow wanderer
      bx: 0.85, by: 1.35, bz: 3.9, eyeR: 0.16,
      color(x, y, z) {
        const n = Math.sin(x * 1.9 + 1.3) * Math.sin(y * 2.6 + 0.7) * Math.sin(z * 1.2 + 2.1)
          + 0.35 * Math.sin(z * 3.1 + y * 1.5);
        if (n > 0.42) return [1.0, 0.45, 0.08];
        if (n < -0.62) return [0.2, 0.16, 0.16];
        return [0.96, 0.93, 0.88];
      },
      dorsal: [[1.2, 1.2], [0.0, 1.75], [-1.4, 1.15]], dorsalColor: [0.25, 0.2, 0.2],
      anal: [[0.9, -1.15], [0.0, -1.6], [-0.9, -1.1]],
      tailTris: doubleTail(2.9, 1.15),
      tailColor: (z, y) => (Math.sin(z * 2.2 + y * 2.7) > 0 ? [1.0, 0.5, 0.12] : [0.97, 0.94, 0.88]),
      pecLen: 0.9, pecColor: [1.0, 0.62, 0.3],
      rough: 0.45, metal: 0.15,
      school: null, cruise: 2.2, tailF: 4.5, tailA: 0.35, turnF: 2.5, quota: 4, y0: 4, y1: 24,
    },
    { // 8. cory catfish — bottom dweller patrolling near the sand
      bx: 0.62, by: 0.55, bz: 1.15, eyeR: 0.08,
      color(x, y, z) {
        const v = y / 0.55;
        if (Math.sin(x * 11) * Math.sin(y * 9 + 2) * Math.sin(z * 10 + 1) > 0.55) return [0.4, 0.32, 0.24];
        if (v < -0.4) return [0.9, 0.86, 0.76];
        return [0.72, 0.6, 0.42];
      },
      dorsal: [[0.3, 0.5], [-0.1, 0.95], [-0.5, 0.45]],
      tailTris: fanTail(0.7, 0.45),
      tailColor: () => [0.6, 0.5, 0.35],
      pecLen: 0.4, pecColor: [0.7, 0.6, 0.45],
      rough: 0.7, metal: 0.05,
      school: 'loose', cruise: 2.2, tailF: 8, tailA: 0.45, turnF: 5, quota: 3, y0: 1.7, y1: 3.0,
    },
  ];

  // Build one shared template per species: merged body geometry + tail pivot
  // + mirrored pectoral fins. Individuals are clones (shared geo/material).
  function makeSpecies(cfg) {
    const parts = [];

    const body = new THREE.SphereGeometry(1, 16, 12).toNonIndexed();
    scaleBody(body, cfg.bx, cfg.by, cfg.bz);
    paint(body, cfg.color);
    parts.push(body);

    for (const s of [-1, 1]) { // eyes, merged into the body geometry
      const e = new THREE.SphereGeometry(cfg.eyeR, 6, 5).toNonIndexed();
      e.translate(s * cfg.bx * 0.78, cfg.by * 0.22, cfg.bz * 0.55);
      paint(e, () => [0.02, 0.02, 0.03]);
      parts.push(e);
    }

    if (cfg.dorsal) {
      const d = trisGeo(fanTris(cfg.dorsal));
      paint(d, cfg.dorsalColor || cfg.color);
      parts.push(d);
    }
    if (cfg.anal) {
      const a = trisGeo(fanTris(cfg.anal));
      paint(a, cfg.analColor || cfg.color);
      parts.push(a);
    }

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: cfg.rough,
      metalness: cfg.metal,
      side: THREE.DoubleSide,
    });
    const geos = [];

    const bodyGeo = mergeParts(parts);
    geos.push(bodyGeo);
    const root = new THREE.Group();
    const bodyMesh = new THREE.Mesh(bodyGeo, mat);
    bodyMesh.name = 'body';
    root.add(bodyMesh);

    if (cfg.tailTris) { // tail on its own pivot so it can yaw
      const tg = trisGeo(cfg.tailTris);
      paint(tg, (x, y, z) => cfg.tailColor(z, y));
      geos.push(tg);
      const pivot = new THREE.Group();
      pivot.name = 'tail';
      pivot.position.z = -cfg.bz * 0.88;
      pivot.add(new THREE.Mesh(tg, mat));
      root.add(pivot);
    }

    if (cfg.pecLen) { // pectoral fins: mirrored pair sharing one geometry
      const pg = trisGeo(pecTris(cfg.pecLen));
      paint(pg, () => cfg.pecColor);
      geos.push(pg);
      const pecR = new THREE.Mesh(pg, mat);
      pecR.name = 'pecR';
      pecR.position.set(cfg.bx * 0.75, -cfg.by * 0.1, cfg.bz * 0.2);
      const pecL = new THREE.Mesh(pg, mat);
      pecL.name = 'pecL';
      pecL.scale.x = -1;
      pecL.position.set(-cfg.bx * 0.75, -cfg.by * 0.1, cfg.bz * 0.2);
      root.add(pecR, pecL);
    }

    return { cfg, root, mat, geos };
  }

  const species = SPECCFG.map(makeSpecies);
  const schoolLists = species.map((sp) => (sp.cfg.school ? [] : null));

  // ------------------------------------------------------------------ scene
  const group = new THREE.Group();
  group.name = 'fish-system';
  scene.add(group);

  const fishes = [];
  const dummy = new THREE.Object3D();
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3(), tmpD = new THREE.Vector3();

  function pickTarget(f) {
    const cfg = species[f.si].cfg;
    f.target.set(
      rand(SWIM.x0 + 2, SWIM.x1 - 2),
      rand(cfg.y0 + 0.4, cfg.y1 - 0.4),
      rand(SWIM.z0 + 2, SWIM.z1 - 2),
    );
  }

  function spawnFish(si) {
    const sp = species[si], cfg = sp.cfg;
    const root = sp.root.clone(true);
    const f = {
      si,
      root,
      body: root.getObjectByName('body'),
      tail: root.getObjectByName('tail'),
      pecL: root.getObjectByName('pecL'),
      pecR: root.getObjectByName('pecR'),
      pos: new THREE.Vector3(
        rand(SWIM.x0 + 2, SWIM.x1 - 2),
        rand(cfg.y0 + 0.5, cfg.y1 - 0.5),
        rand(SWIM.z0 + 2, SWIM.z1 - 2),
      ),
      vel: new THREE.Vector3(),
      cruise: cfg.cruise * rand(0.85, 1.2),
      tailF: cfg.tailF * rand(0.9, 1.15),
      phase: rand(0, Math.PI * 2),
      bobPhase: rand(0, Math.PI * 2),
      bobF: rand(0.9, 1.7),
      target: new THREE.Vector3(),
      retarget: rand(0.5, 4),
      chase: false,
    };
    const a = rand(0, Math.PI * 2);
    f.vel.set(Math.cos(a), rand(-0.15, 0.15), Math.sin(a)).normalize().multiplyScalar(f.cruise * 0.8);
    pickTarget(f);
    root.position.copy(f.pos);
    root.scale.setScalar(rand(0.9, 1.12));
    dummy.position.copy(f.pos);
    dummy.lookAt(tmpA.copy(f.pos).add(f.vel));
    root.quaternion.copy(dummy.quaternion);
    group.add(root);
    fishes.push(f);
  }

  // default population: 36 fish via per-species quotas
  for (let i = 0; i < species.length; i++) {
    for (let j = 0; j < species[i].cfg.quota; j++) spawnFish(i);
  }

  // ------------------------------------------------------------------- food
  const pelletGeo = new THREE.DodecahedronGeometry(0.16, 0);
  const pelletMat = new THREE.MeshStandardMaterial({ color: 0x8f6b3f, roughness: 0.95, metalness: 0 });
  const pellets = [];
  for (let i = 0; i < PELLET_MAX; i++) {
    const m = new THREE.Mesh(pelletGeo, pelletMat);
    m.visible = false;
    group.add(m);
    pellets.push({ mesh: m, alive: false, eaten: false, t: 0, baseScale: 1, bx: 0, bz: 0, ph: 0 });
  }
  let foodActive = false, foodAge = 0, foodCursor = 0;

  function setFood(pos) {
    if (!pos) { clearFood(); return; }
    foodAge = 0;
    foodActive = true;
    for (let i = 0; i < PELLETS_PER_FEED; i++) {
      const p = pellets[foodCursor % PELLET_MAX];
      foodCursor++;
      p.alive = true; p.eaten = false; p.t = 0;
      p.baseScale = rand(0.8, 1.3);
      p.bx = THREE.MathUtils.clamp(pos.x + rand(-1.8, 1.8), SWIM.x0, SWIM.x1);
      p.bz = THREE.MathUtils.clamp(pos.z + rand(-1.8, 1.8), SWIM.z0, SWIM.z1);
      p.ph = rand(0, Math.PI * 2);
      p.mesh.position.set(p.bx, THREE.MathUtils.clamp(pos.y, 31, 33.4) + rand(-0.2, 0.2), p.bz);
      p.mesh.scale.setScalar(p.baseScale);
      p.mesh.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
      p.mesh.visible = true;
    }
  }

  function clearFood() {
    foodActive = false;
    for (const p of pellets) {
      p.alive = false; p.eaten = false;
      p.mesh.visible = false;
    }
  }

  function eatPellet(p) { p.eaten = true; p.t = 0.16; } // tiny scale-pop, then gone

  function updatePellets(dt, elapsed) {
    let any = false;
    for (const p of pellets) {
      if (!p.alive) continue;
      any = true;
      if (p.eaten) {
        p.t -= dt;
        if (p.t <= 0) { p.alive = false; p.mesh.visible = false; }
        else p.mesh.scale.setScalar(p.baseScale * (p.t / 0.16));
        continue;
      }
      const m = p.mesh;
      if (m.position.y > 1.12) m.position.y -= PELLET_SINK * dt; // rest on the sand
      m.position.x = p.bx + Math.sin(elapsed * 1.7 + p.ph) * 0.35;
      m.position.z = p.bz + Math.cos(elapsed * 1.4 + p.ph) * 0.3;
      m.rotation.x += dt * 1.3;
      m.rotation.y += dt * 0.9;
    }
    if (!any) clearFood(); // everything eaten -> behave as if setFood(null)
  }

  // -------------------------------------------------------------- behaviour
  function updateFish(f, dt, t) {
    const cfg = species[f.si].cfg;
    const pos = f.pos, vel = f.vel;
    const acc = tmpA.set(0, 0, 0);

    // food: notice the nearest pellet and chase it
    f.chase = false;
    if (foodActive) {
      let best = null, bd = FOOD_NOTICE_R * FOOD_NOTICE_R;
      for (const p of pellets) {
        if (!p.alive || p.eaten) continue;
        const d2 = pos.distanceToSquared(p.mesh.position);
        if (d2 < bd) { bd = d2; best = p; }
      }
      if (best) {
        f.chase = true;
        const bp = best.mesh.position;
        // mouth position (nose) so pellets vanish at the fish's mouth
        tmpD.copy(vel);
        if (tmpD.lengthSq() > 1e-8) tmpD.multiplyScalar(1 / tmpD.length());
        else tmpD.set(0, 0, 1);
        tmpD.multiplyScalar(cfg.bz * 0.75 * f.root.scale.x + 0.2).add(pos);
        if (tmpD.distanceToSquared(bp) < EAT_R_SQ || pos.distanceToSquared(bp) < EAT_R_SQ) {
          eatPellet(best);
          best = null;
        }
      }
      if (best) {
        tmpB.copy(best.mesh.position).sub(pos);
        const d = tmpB.length() || 1e-3;
        tmpB.multiplyScalar((f.cruise * 1.75) / d); // desired velocity
        tmpC.copy(tmpB).sub(vel);
        clampLen(tmpC, cfg.turnF * 1.7);
        acc.addScaledVector(tmpC, 2.4);
      }
    }

    // schooling (boids) or wandering
    if (cfg.school) {
      const list = schoolLists[f.si];
      const tight = cfg.school === 'tight';
      const sepR = tight ? 1.6 : 2.6;
      const nbR2 = (tight ? 6.5 : 8.5) * (tight ? 6.5 : 8.5);
      tmpB.set(0, 0, 0); tmpC.set(0, 0, 0); tmpD.set(0, 0, 0);
      let cnt = 0;
      for (const o of list) {
        if (o === f) continue;
        const dx = pos.x - o.pos.x, dy = pos.y - o.pos.y, dz = pos.z - o.pos.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > nbR2 || d2 < 1e-8) continue;
        const d = Math.sqrt(d2);
        if (d < sepR) {
          const w = (sepR - d) / d;
          tmpB.x += dx * w; tmpB.y += dy * w; tmpB.z += dz * w;
        }
        tmpC.add(o.vel);
        tmpD.add(o.pos);
        cnt++;
      }
      if (cnt > 0) {
        // while chasing, keep only a loose cohesion with the school
        const looseK = f.chase ? 0.35 : 1;
        tmpC.multiplyScalar(1 / cnt).sub(vel);
        tmpD.multiplyScalar(1 / cnt).sub(pos);
        acc.addScaledVector(tmpB, tight ? 10 : 7);
        acc.addScaledVector(tmpC, (tight ? 2.4 : 1.3) * looseK);
        acc.addScaledVector(tmpD, (tight ? 1.7 : 0.8) * (f.chase ? 0.3 : 1));
      }
    } else if (!f.chase) {
      // wander: random target, limited turn rate
      f.retarget -= dt;
      if (f.retarget <= 0 || pos.distanceToSquared(f.target) < 4) {
        pickTarget(f);
        f.retarget = rand(3, 8);
      }
      tmpB.copy(f.target).sub(pos).normalize().multiplyScalar(f.cruise);
      tmpC.copy(tmpB).sub(vel);
      clampLen(tmpC, cfg.turnF);
      acc.addScaledVector(tmpC, 1.7);
    }

    // ambient drift so nobody feels robotic
    acc.x += Math.sin(t * 0.5 + f.phase * 1.3) * 0.5;
    acc.y += Math.sin(t * 0.83 + f.phase) * 0.3;
    acc.z += Math.cos(t * 0.61 + f.phase * 0.7) * 0.5;

    // soft boundary avoidance
    const m = 3.5, k = 5;
    if (pos.x > SWIM.x1 - m) acc.x -= k * (pos.x - (SWIM.x1 - m));
    else if (pos.x < SWIM.x0 + m) acc.x += k * (SWIM.x0 + m - pos.x);
    if (pos.z > SWIM.z1 - m) acc.z -= k * (pos.z - (SWIM.z1 - m));
    else if (pos.z < SWIM.z0 + m) acc.z += k * (SWIM.z0 + m - pos.z);
    const ym = Math.min(3, (cfg.y1 - cfg.y0) * 0.3);
    if (pos.y > cfg.y1 - ym) acc.y -= k * (pos.y - (cfg.y1 - ym));
    else if (pos.y < cfg.y0 + ym) acc.y += k * (cfg.y0 + ym - pos.y);

    // integrate with per-fish speed limits
    clampLen(acc, 16);
    vel.addScaledVector(acc, dt);
    const maxS = f.cruise * (f.chase ? 1.85 : 1.3);
    const minS = f.cruise * 0.45;
    const s = vel.length();
    if (s > maxS) vel.multiplyScalar(maxS / s);
    else if (s < minS) {
      if (s > 1e-4) vel.multiplyScalar(minS / s);
      else vel.set(0, 0, minS);
    }
    pos.addScaledVector(vel, dt);
    pos.x = THREE.MathUtils.clamp(pos.x, SWIM.x0 - 0.5, SWIM.x1 + 0.5);
    pos.z = THREE.MathUtils.clamp(pos.z, SWIM.z0 - 0.5, SWIM.z1 + 0.5);
    pos.y = THREE.MathUtils.clamp(pos.y, Math.max(0.8, cfg.y0 - 1), cfg.y1 + 1.5);

    // render transform: gentle bob, smooth orientation, fin animation
    const bob = Math.sin(t * f.bobF + f.bobPhase) * 0.14;
    f.root.position.set(pos.x, pos.y + bob, pos.z);
    dummy.position.copy(f.root.position);
    dummy.lookAt(tmpB.copy(f.root.position).add(vel));
    f.root.quaternion.slerp(dummy.quaternion, 1 - Math.exp(-5 * dt));

    const spd = Math.min(1.6, Math.max(0.35, s / f.cruise));
    const sw = Math.sin(t * f.tailF + f.phase);
    if (f.tail) f.tail.rotation.y = sw * cfg.tailA * spd;       // tail yaw
    if (f.body) f.body.rotation.y = -sw * cfg.tailA * spd * 0.3; // opposite body yaw
    if (f.pecR) {                                                // pectoral flutter
      const fl = Math.sin(t * f.tailF * 0.8 + f.phase * 2.1) * 0.4;
      f.pecR.rotation.z = fl;
      f.pecL.rotation.z = -fl;
    }
  }

  function update(dt, elapsed) {
    dt = Math.min(Math.max(dt, 0), 0.05); // clamp spikes (tab switch etc.)
    if (foodActive) {
      foodAge += dt;
      if (foodAge > FOOD_EXPIRY) clearFood();
      else updatePellets(dt, elapsed);
    }
    for (const l of schoolLists) if (l) l.length = 0;
    for (const f of fishes) {
      const l = schoolLists[f.si];
      if (l) l.push(f);
    }
    for (const f of fishes) updateFish(f, dt, elapsed);
  }

  function setCount(n) {
    n = Math.round(n);
    if (!isFinite(n)) return;
    n = THREE.MathUtils.clamp(n, 8, 80);
    while (fishes.length > n) {
      const i = Math.floor(Math.random() * fishes.length);
      group.remove(fishes[i].root); // shared geo/mat stay alive for the rest
      fishes.splice(i, 1);
    }
    while (fishes.length < n) spawnFish(Math.floor(Math.random() * species.length));
  }

  function dispose() {
    scene.remove(group);
    for (const sp of species) {
      for (const g of sp.geos) g.dispose();
      sp.mat.dispose();
    }
    pelletGeo.dispose();
    pelletMat.dispose();
    fishes.length = 0;
    clearFood();
  }

  return {
    group,
    update,
    setFood,
    setCount,
    get count() { return fishes.length; },
    dispose,
  };
}
