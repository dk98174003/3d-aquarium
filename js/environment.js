import * as THREE from 'three';

/**
 * environment.js — procedural aquarium environment.
 *
 * Sand floor with gentle mounds, framed glass tank on a dark wooden cabinet,
 * rock clusters, driftwood, a half-buried terracotta amphora, shells, and four
 * swaying plant variants (tall grass, amazon sword, red bush, moss balls).
 *
 * Everything is generated in code — no external assets, no fetch(), no lights,
 * no fog/caustics (owned by effects.js). Units ≈ cm, y-up.
 * Tank interior: x [-32, 32], y [0, 36], z [-18, 18]; water surface y = 33.
 */
export function buildEnvironment(scene) {
  // ------------------------------------------------------------- seeded RNG
  let _seed = 0x9e3779b9;
  const rand = () => {
    _seed = (_seed + 0x6d2b79f5) | 0;
    let t = Math.imul(_seed ^ (_seed >>> 15), 1 | _seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rr = (a, b) => a + rand() * (b - a);

  const group = new THREE.Group();
  group.name = 'environment';
  const swayList = []; // { obj, speed, phase, amp }

  // Scratch objects (build-time only)
  const UP = new THREE.Vector3(0, 1, 0);
  const ONE = new THREE.Vector3(1, 1, 1);
  const _q = new THREE.Quaternion();
  const _q2 = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _m = new THREE.Matrix4();
  const _v = new THREE.Vector3();

  // ------------------------------------------------------------- helpers
  /** Layered sine "noise" for the sand; damped toward the centre so the
   *  caustics light plane at y=1.9 reads well. Max total height ≈ 1.03. */
  const sandHeight = (x, z) => {
    const h =
      0.55 * Math.sin(x * 0.16 + 1.7) * Math.cos(z * 0.22 - 0.6) +
      0.32 * Math.sin(x * 0.38 - 0.8) * Math.sin(z * 0.31 + 2.1) +
      0.16 * Math.cos(x * 0.71 + z * 0.53 + 0.9);
    const t0 = Math.min(1, Math.max(0, (Math.hypot(x * 0.75, z) - 5) / 14));
    const s = t0 * t0 * (3 - 2 * t0); // smoothstep
    return h * (0.18 + 0.82 * s);
  };

  /** Merge geometries (converting indexed ones) into one pos/normal/color geometry. */
  const mergeGeoms = (list) => {
    const src = list.map((g) => (g.index ? g.toNonIndexed() : g));
    let total = 0;
    for (const g of src) total += g.attributes.position.count;
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const col = new Float32Array(total * 3);
    let o = 0;
    for (const g of src) {
      const pArr = g.attributes.position.array;
      pos.set(pArr, o);
      if (g.attributes.normal) nor.set(g.attributes.normal.array, o);
      if (g.attributes.color) col.set(g.attributes.color.array, o);
      else for (let k = o, e = o + pArr.length; k < e; k++) col[k] = 1;
      o += pArr.length;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return out;
  };

  /** Vertical colour gradient cA (base, y=0) -> cB (tip, y=hMax), scaled by mul. */
  const paintGradient = (g, cA, cB, hMax, mul) => {
    const p = g.attributes.position;
    const n = p.count;
    let col = g.attributes.color;
    if (!col) {
      col = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
      g.setAttribute('color', col);
    }
    const arr = col.array;
    for (let i = 0; i < n; i++) {
      let t = p.getY(i) / hMax;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      arr[i * 3] = Math.min(1, (cA.r + (cB.r - cA.r) * t) * mul);
      arr[i * 3 + 1] = Math.min(1, (cA.g + (cB.g - cA.g) * t) * mul);
      arr[i * 3 + 2] = Math.min(1, (cA.b + (cB.b - cA.b) * t) * mul);
    }
  };

  /** Uniform colour with a slight brightness variation. */
  const paintFlat = (g, c, mul) => {
    const n = g.attributes.position.count;
    let col = g.attributes.color;
    if (!col) {
      col = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
      g.setAttribute('color', col);
    }
    const arr = col.array;
    const r = Math.min(1, c.r * mul);
    const gg = Math.min(1, c.g * mul);
    const b = Math.min(1, c.b * mul);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = r;
      arr[i * 3 + 1] = gg;
      arr[i * 3 + 2] = b;
    }
  };

  // ------------------------------------------------------------- materials
  const matSand = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  const matGlass = new THREE.MeshPhongMaterial({
    color: 0x9fd8ef, transparent: true, opacity: 0.09, side: THREE.DoubleSide,
    depthWrite: false, shininess: 100, specular: 0x2e4a5a,
  });
  const matFrame = new THREE.MeshStandardMaterial({ color: 0x14181f, roughness: 0.55, metalness: 0.35 });
  const matCab = new THREE.MeshStandardMaterial({ color: 0x2a1c11, roughness: 0.85 });
  const matCabTop = new THREE.MeshStandardMaterial({ color: 0x33241a, roughness: 0.75 });
  const matRockA = new THREE.MeshStandardMaterial({ color: 0x8b8680, roughness: 0.9 });
  const matRockB = new THREE.MeshStandardMaterial({ color: 0x7a6a55, roughness: 0.9 });
  const matDrift = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  const matPlant = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
  const matTerra = new THREE.MeshStandardMaterial({ color: 0xb5623d, roughness: 0.9 });
  const matShell = new THREE.MeshStandardMaterial({ color: 0xd9c4ae, roughness: 0.65 });

  // ------------------------------------------------------------- sand floor
  {
    const g = new THREE.PlaneGeometry(64, 36, 48, 32);
    g.rotateX(-Math.PI / 2); // lie flat; local y is now world height
    const p = g.attributes.position;
    const hs = new Float32Array(p.count);
    let hMin = Infinity;
    let hMax = -Infinity;
    for (let i = 0; i < p.count; i++) {
      const h = sandHeight(p.getX(i), p.getZ(i));
      hs[i] = h;
      if (h < hMin) hMin = h;
      if (h > hMax) hMax = h;
    }
    const span = Math.max(1e-5, hMax - hMin);
    const base = new THREE.Color(0xe3d0a0);
    const cols = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      p.setY(i, hs[i]);
      const t = (hs[i] - hMin) / span; // 0 = hollow, 1 = crest
      const m = 0.66 + 0.5 * t + (rand() - 0.5) * 0.05; // darker hollows, lighter crests
      cols[i * 3] = Math.min(1, base.r * m * 1.04);
      cols[i * 3 + 1] = Math.min(1, base.g * m);
      cols[i * 3 + 2] = Math.min(1, base.b * m * 0.94);
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, matSand);
    mesh.name = 'sand';
    group.add(mesh);
  }

  // ------------------------------------------------------------- glass + frame
  {
    const geoFB = new THREE.PlaneGeometry(64, 36);
    const geoLR = new THREE.PlaneGeometry(36, 36);
    const addPanel = (geo, x, z, ry) => {
      const m = new THREE.Mesh(geo, matGlass);
      m.position.set(x, 18, z); // spans y 0..36
      m.rotation.y = ry;
      m.renderOrder = 10; // always drawn after the fish — glass never hides them
      group.add(m);
    };
    addPanel(geoFB, 0, 18, 0);
    addPanel(geoFB, 0, -18, Math.PI);
    addPanel(geoLR, -32, 0, Math.PI / 2);
    addPanel(geoLR, 32, 0, -Math.PI / 2);

    // Frame: 12 thin edge bars + slightly wider top/bottom rims, one shared box.
    const unit = new THREE.BoxGeometry(1, 1, 1);
    const bar = (sx, sy, sz, x, y, z) => {
      const m = new THREE.Mesh(unit, matFrame);
      m.scale.set(sx, sy, sz);
      m.position.set(x, y, z);
      group.add(m);
    };
    // 4 vertical corner posts
    for (const cx of [-32, 32]) for (const cz of [-18, 18]) bar(0.6, 36, 0.6, cx, 18, cz);
    // 4 bottom + 4 top thin edges
    for (const cz of [-18, 18]) {
      bar(64, 0.6, 0.6, 0, 0.3, cz);
      bar(64, 0.6, 0.6, 0, 35.85, cz);
    }
    for (const cx of [-32, 32]) {
      bar(0.6, 0.6, 36, cx, 0.3, 0);
      bar(0.6, 0.6, 36, cx, 35.85, 0);
    }
    // wider rims at the top (y≈36) and bottom (y≈0)
    for (const cz of [-18, 18]) {
      bar(65.4, 1.1, 1.1, 0, 0.6, cz);
      bar(65.4, 1.1, 1.1, 0, 35.3, cz);
    }
    for (const cx of [-32, 32]) {
      bar(1.1, 1.1, 37.4, cx, 0.6, 0);
      bar(1.1, 1.1, 37.4, cx, 35.3, 0);
    }
  }

  // ------------------------------------------------------------- cabinet / stand
  {
    const body = new THREE.Mesh(new THREE.BoxGeometry(68, 11, 40), matCab);
    body.position.y = -6.5; // y -12 .. -1
    const top = new THREE.Mesh(new THREE.BoxGeometry(70, 1.2, 42), matCabTop);
    top.position.y = -0.6; // y -1.2 .. 0, slightly wider than the tank
    group.add(body, top);
  }

  // ------------------------------------------------------------- rocks
  const rockGeo = (radius) => {
    const g = new THREE.IcosahedronGeometry(radius, 1);
    const p = g.attributes.position;
    let minY = Infinity;
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i);
      const n =
        Math.sin(_v.x * 2.1 + 1.3) * Math.sin(_v.y * 2.9 + 0.7) * Math.sin(_v.z * 2.5 + 2.1) +
        0.5 * Math.sin(_v.x * 5.3 + _v.y * 4.1) * Math.cos(_v.z * 4.7 + _v.x * 3.1);
      _v.multiplyScalar(1 + 0.16 * n); // random-ish vertex noise
      _v.y *= 0.72; // slightly slab-like
      p.setXYZ(i, _v.x, _v.y, _v.z);
      if (_v.y < minY) minY = _v.y;
    }
    g.translate(0, -minY, 0); // base sits at y=0 so it can be half-buried
    g.computeVertexNormals();
    return g;
  };
  const rockSpots = [
    [-23, -10, 2.6], [-19.5, -13, 1.5], [-26, -7, 1.1], // back-left cluster
    [20.5, 9.5, 2.2], [23.8, 11.8, 1.2], // front-right cluster
    [24.8, -9.5, 1.9], [21.3, -13, 1.0], // back-right cluster
  ];
  for (const [rx, rz, rad] of rockSpots) {
    const mesh = new THREE.Mesh(rockGeo(rad), rand() < 0.55 ? matRockA : matRockB);
    mesh.position.set(rx, sandHeight(rx, rz) - rad * 0.45, rz); // partially buried
    mesh.rotation.y = rand() * Math.PI * 2;
    group.add(mesh);
  }

  // ------------------------------------------------------------- driftwood
  const woodA = new THREE.Color(0x5d3f27);
  const woodB = new THREE.Color(0x7d5836);
  const driftGeo = (s, variant) => {
    const parts = [];
    /** Tapered cylinder branch; returns its far endpoint for chaining. */
    const addSeg = (len, r0, r1, px, py, pz, tilt, spin) => {
      const L = len * s;
      const g = new THREE.CylinderGeometry(r1 * s, r0 * s, L, 6, 1);
      g.translate(0, L / 2, 0); // base at origin
      _q.setFromAxisAngle(UP, spin);
      _e.set(tilt * 0.7, 0, tilt);
      _q2.setFromEuler(_e);
      _q.multiply(_q2); // tilt first, then yaw
      _m.compose(_v.set(px, py, pz), _q, ONE);
      g.applyMatrix4(_m);
      paintFlat(g, woodA.clone().lerp(woodB, rand()), rr(0.9, 1.1));
      parts.push(g);
      return new THREE.Vector3(0, L, 0).applyQuaternion(_q).add(_v);
    };
    if (variant === 0) {
      const e1 = addSeg(6.5, 0.5, 0.34, 0, 0, 0, 1.05, 0.4); // leaning trunk
      addSeg(4.2, 0.3, 0.13, e1.x, e1.y - 0.4, e1.z, -0.55, 2.1); // upper continuation
      addSeg(3.0, 0.2, 0.07, e1.x * 0.5, e1.y * 0.5, e1.z * 0.5, 0.85, 3.6); // side branch
      addSeg(2.4, 0.22, 0.09, 0.2, 0.15, -0.1, -0.9, 1.6); // root
    } else if (variant === 1) {
      const e1 = addSeg(5.5, 0.45, 0.3, 0, 0, 0, 0.75, 2.6);
      addSeg(3.6, 0.26, 0.11, e1.x, e1.y, e1.z, 0.5, 0.4);
      addSeg(2.6, 0.18, 0.06, e1.x * 0.45, e1.y * 0.45, e1.z * 0.45, -0.7, 5.2);
    } else {
      const e1 = addSeg(4.5, 0.4, 0.26, 0, 0.1, 0, 1.25, 4.1); // low, sprawling
      addSeg(2.8, 0.2, 0.08, e1.x * 0.6, e1.y * 0.6, e1.z * 0.6, -0.4, 1.2);
      addSeg(2.2, 0.16, 0.06, 0.1, 0.1, 0.2, 0.5, 2.9);
    }
    return mergeGeoms(parts);
  };
  const driftSpots = [
    { x: -14.5, z: -11.5, s: 1.0, ry: 0.7, v: 0 },
    { x: 16.5, z: -10.5, s: 0.8, ry: 2.6, v: 1 },
    { x: -24.5, z: 12, s: 0.55, ry: 4.2, v: 2 },
  ];
  for (const d of driftSpots) {
    const mesh = new THREE.Mesh(driftGeo(d.s, d.v), matDrift);
    mesh.position.set(d.x, sandHeight(d.x, d.z) - 0.25 * d.s, d.z);
    mesh.rotation.y = d.ry;
    group.add(mesh);
  }

  // ------------------------------------------------------------- plants
  /** Wrap a merged geometry in a swaying clump group placed on the sand. */
  const addSwaying = (geo, mat, x, z, speed, amp) => {
    const clump = new THREE.Group();
    clump.position.set(x, sandHeight(x, z) - 0.15, z);
    clump.add(new THREE.Mesh(geo, mat));
    group.add(clump);
    swayList.push({ obj: clump, speed, phase: rand() * Math.PI * 2, amp });
  };

  // (a) tall grass — clumps of 8-14 tapered blades, 6-12 tall
  const grassBase = new THREE.Color(0x2c5a24);
  const grassTip = new THREE.Color(0x8fbf5a);
  const grassClump = (x, z, count, hMin, hMax, spread) => {
    const parts = [];
    for (let i = 0; i < count; i++) {
      const h = rr(hMin, hMax);
      const g = new THREE.ConeGeometry(rr(0.07, 0.13), h, 4, 1);
      g.translate(0, h / 2, 0);
      const tilt = rr(0.1, 0.38);
      const az = rand() * Math.PI * 2;
      _q.setFromAxisAngle(UP, az);
      _e.set(tilt * Math.sin(az), 0, tilt * Math.cos(az));
      _q2.setFromEuler(_e);
      _q.multiply(_q2);
      _m.compose(_v.set(rr(-spread, spread), 0, rr(-spread, spread)), _q, ONE);
      g.applyMatrix4(_m);
      paintGradient(g, grassBase, grassTip, h, rr(0.8, 1.1));
      parts.push(g);
    }
    addSwaying(mergeGeoms(parts), matPlant, x, z, 0.7 + rand() * 0.5, 0.05 + rand() * 0.03);
  };
  grassClump(-24, -11, 13, 8, 12, 1.0);
  grassClump(-26.5, 7, 10, 6.5, 9.5, 0.9);
  grassClump(25, -11.5, 11, 7.5, 11, 1.0);
  grassClump(27, 10.5, 9, 6, 9, 0.8);
  grassClump(-19, 12.5, 8, 6, 8.5, 0.8);

  // (b) amazon sword — flattened sphere leaves on short stems, ~5 tall
  const swordBase = new THREE.Color(0x1d4b27);
  const swordTip = new THREE.Color(0x47803c);
  const swordPlant = (x, z, s) => {
    const parts = [];
    const leaves = 8 + Math.floor(rand() * 4);
    for (let i = 0; i < leaves; i++) {
      const L = rr(2.4, 4.4) * s;
      const W = rr(0.5, 0.85) * s;
      const g = new THREE.SphereGeometry(1, 6, 5);
      g.scale(W / 2, L / 2, 0.06 * s); // flat, elongated leaf
      g.translate(0, L / 2, 0); // stem base at origin
      const young = i >= leaves - 2; // centre leaves stay more upright
      const tilt = young ? rr(0.08, 0.3) : rr(0.35, 0.95);
      const az = rand() * Math.PI * 2;
      _q.setFromAxisAngle(UP, az);
      _e.set(tilt * Math.sin(az), 0, tilt * Math.cos(az));
      _q2.setFromEuler(_e);
      _q.multiply(_q2);
      _m.compose(_v.set(rr(-0.35, 0.35) * s, 0, rr(-0.35, 0.35) * s), _q, ONE);
      g.applyMatrix4(_m);
      paintGradient(g, swordBase, swordTip, L, rr(0.85, 1.1));
      parts.push(g);
    }
    addSwaying(mergeGeoms(parts), matPlant, x, z, 0.45 + rand() * 0.3, 0.04 + rand() * 0.02);
  };
  swordPlant(21.5, 7.5, 1.05);
  swordPlant(-20.5, -5.5, 0.95);
  swordPlant(17, -13, 1.0);

  // (c) red/burgundy bushy plant — clustered icosahedron blobs, ~4 tall
  const bushA = new THREE.Color(0x7c1524);
  const bushB = new THREE.Color(0xcf3d50);
  const redBush = (x, z, s) => {
    const parts = [];
    const n = 13 + Math.floor(rand() * 6);
    for (let i = 0; i < n; i++) {
      const r = rr(0.26, 0.5) * s;
      const g = new THREE.IcosahedronGeometry(r, 0);
      const a = rand() * Math.PI * 2;
      const rad = Math.sqrt(rand()) * 1.2 * s;
      const fall = Math.max(0.25, 1 - rad / (1.7 * s)); // dome-shaped cluster
      const py = (0.4 + rand() * 2.4) * s * fall + r * 0.3;
      g.translate(Math.cos(a) * rad, py, Math.sin(a) * rad);
      paintFlat(g, bushA.clone().lerp(bushB, rand()), rr(0.85, 1.1));
      parts.push(g);
    }
    addSwaying(mergeGeoms(parts), matPlant, x, z, 0.6 + rand() * 0.4, 0.03 + rand() * 0.02);
  };
  redBush(-17.5, -9.5, 1.2);
  redBush(23.5, 6.5, 1.0);
  redBush(19, -8, 1.1);

  // (d) moss balls scattered on the sand
  const mossA = new THREE.Color(0x39622c);
  const mossB = new THREE.Color(0x6f9c4a);
  const mossBall = (x, z) => {
    const r = rr(0.45, 0.85);
    const g = new THREE.IcosahedronGeometry(r, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i);
      _v.multiplyScalar(1 + 0.09 * Math.sin(_v.x * 6 + _v.y * 4) * Math.cos(_v.z * 5));
      p.setXYZ(i, _v.x, _v.y, _v.z);
    }
    g.computeVertexNormals();
    paintGradient(g, mossA, mossB, r, 1);
    const mesh = new THREE.Mesh(g, matPlant);
    mesh.position.set(x, sandHeight(x, z) + r * 0.35, z);
    mesh.rotation.y = rand() * Math.PI * 2;
    group.add(mesh);
  };
  mossBall(-9, 11.5);
  mossBall(6.5, -12.5);
  mossBall(-13.5, 6.5);
  mossBall(5.5, 12.5);
  mossBall(-3.5, -13.5);
  mossBall(2.5, 10);

  // ------------------------------------------------------------- charm: amphora + shells
  {
    // Half-buried terracotta amphora (lathe body + torus rim), tilted.
    const profile = [
      [0.02, 0], [0.85, 0.04], [1.3, 0.45], [1.52, 1.25], [1.42, 2.15],
      [1.0, 2.95], [0.6, 3.35], [0.54, 3.75], [0.7, 4.0], [0.92, 4.15],
      [0.95, 4.32], [0.78, 4.38],
    ];
    const pts = profile.map(([px, py]) => new THREE.Vector2(px, py));
    const pot = new THREE.Group();
    pot.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 16), matTerra));
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.88, 0.12, 8, 18), matTerra);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 4.3;
    pot.add(rim);
    pot.position.set(13.5, sandHeight(13.5, 13) - 1.0, 13);
    pot.rotation.set(0.12, 0.8, 0.2);
    group.add(pot);
  }
  {
    // A few small shells near the glass, sharing one flattened-sphere geometry.
    const shellGeo = new THREE.SphereGeometry(1, 7, 5);
    const shell = (x, z) => {
      const m = new THREE.Mesh(shellGeo, matShell);
      const s = rr(0.7, 1.1);
      m.scale.set(0.5 * s, 0.16 * s, 0.42 * s);
      m.position.set(x, sandHeight(x, z) + 0.08, z);
      m.rotation.y = rand() * Math.PI * 2;
      group.add(m);
    };
    shell(-7, 14.2);
    shell(8.5, 13.4);
    shell(0.5, -14.5);
  }

  // ------------------------------------------------------------- API
  /** Sway every plant clump around its base. No per-frame allocations. */
  const update = (dt, elapsed) => {
    for (let i = 0; i < swayList.length; i++) {
      const s = swayList[i];
      s.obj.rotation.z = Math.sin(elapsed * s.speed + s.phase) * s.amp;
      s.obj.rotation.x = Math.sin(elapsed * s.speed * 0.77 + s.phase * 1.93) * s.amp * 0.6;
    }
  };

  const dispose = () => {
    const mats = new Set();
    group.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.dispose();
      if (Array.isArray(o.material)) o.material.forEach((m) => mats.add(m));
      else if (o.material) mats.add(o.material);
    });
    mats.forEach((m) => m.dispose());
    swayList.length = 0;
    group.removeFromParent();
  };

  if (scene) scene.add(group);
  return { group, update, dispose };
}
