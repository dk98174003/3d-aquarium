import * as THREE from 'three';

/**
 * environment.js — procedural aquarium environment.
 *
 * Sand floor with gentle mounds, framed glass tank on a dark wooden cabinet,
 * rock clusters, driftwood, a half-buried terracotta amphora, a sunken pirate
 * ship with a tattered sail and gold coins, shells, and a layered plant
 * community: tall grass, amazon sword, broad-leaf rosettes,
 * spiral-ribbon vallisneria thickets, anubias clusters on wood/rocks, red
 * bushes, moss balls, low carpet mats in the foreground and fuzzy moss
 * patches on the rocks. Everything sways gently in update().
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
    color: 0x9fd8ef, transparent: true, opacity: 0.12, side: THREE.DoubleSide,
    depthWrite: false, shininess: 120, specular: 0x6fa8c0,
  });
  const matFrame = new THREE.MeshStandardMaterial({ color: 0x1b2530, roughness: 0.48, metalness: 0.45 });
  const matCab = new THREE.MeshStandardMaterial({ color: 0x3a281a, roughness: 0.82, emissive: 0x24160d, emissiveIntensity: 0.5 });
  const matCabTop = new THREE.MeshStandardMaterial({ color: 0x45301f, roughness: 0.75, emissive: 0x2b1b10, emissiveIntensity: 0.35 });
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
  const rockRefs = []; // kept for moss-patch raycasting
  for (const [rx, rz, rad] of rockSpots) {
    const mesh = new THREE.Mesh(rockGeo(rad), rand() < 0.55 ? matRockA : matRockB);
    mesh.position.set(rx, sandHeight(rx, rz) - rad * 0.45, rz); // partially buried
    mesh.rotation.y = rand() * Math.PI * 2;
    group.add(mesh);
    rockRefs.push({ mesh, x: rx, z: rz, rad });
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
  /** Wrap a merged geometry in a swaying clump group at a fixed y.
   *  Optional `yaw` adds a slow twist oscillation for tall ribbon plants. */
  const addSwayingAt = (geo, mat, x, y, z, speed, amp, yaw = 0) => {
    const clump = new THREE.Group();
    clump.position.set(x, y, z);
    clump.add(new THREE.Mesh(geo, mat));
    group.add(clump);
    swayList.push({ obj: clump, speed, phase: rand() * Math.PI * 2, amp, yaw });
  };
  /** Same, grounded on the sand. */
  const addSwaying = (geo, mat, x, z, speed, amp) =>
    addSwayingAt(geo, mat, x, sandHeight(x, z) - 0.15, z, speed, amp);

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

  // (d) moss balls scattered on the sand — gentle rocking so everything sways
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
    mesh.position.set(0, r * 0.35 + 0.15, 0); // clump origin sits 0.15 below sand
    mesh.rotation.y = rand() * Math.PI * 2;
    const clump = new THREE.Group();
    clump.position.set(x, sandHeight(x, z) - 0.15, z);
    clump.add(mesh);
    group.add(clump);
    swayList.push({ obj: clump, speed: 0.5 + rand() * 0.3, phase: rand() * Math.PI * 2, amp: 0.02 + rand() * 0.012 });
  };
  mossBall(-9, 11.5);
  mossBall(6.5, -12.5);
  mossBall(-13.5, 6.5);
  mossBall(5.5, 12.5);
  mossBall(-3.5, -13.5);
  mossBall(2.5, 10);
  mossBall(-16, 13.8);
  mossBall(12.5, -7.5);
  mossBall(-5.5, -10.5);

  // (e) vallisneria — long spiral ribbon leaves; tall background thickets
  //     along the back wall plus two flankers on the side glass.
  const valGreenA = new THREE.Color(0x1f4d2a);
  const valGreenB = new THREE.Color(0x6fae52);
  const valOliveA = new THREE.Color(0x46591f);
  const valOliveB = new THREE.Color(0x93a84e);
  /** One twisted, bent ribbon leaf; base at origin, growing +y. */
  const ribbonGeo = (h, w, t, twist, bendX, bendZ) => {
    const g = new THREE.BoxGeometry(w, h, t, 1, 10, 1);
    g.translate(0, h / 2, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x0 = p.getX(i);
      const y = p.getY(i);
      const z0 = p.getZ(i);
      const u = y / h; // 0 at base → 1 at tip
      const a = twist * u;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      p.setXYZ(
        i,
        x0 * ca - z0 * sa + bendX * u * u * h,
        y,
        x0 * sa + z0 * ca + bendZ * u * u * h
      );
    }
    g.computeVertexNormals();
    return g;
  };
  const vallisneria = (x, z, hMin, hMax, olive) => {
    const parts = [];
    const n = 16 + Math.floor(rand() * 6);
    const cA = olive ? valOliveA : valGreenA;
    const cB = olive ? valOliveB : valGreenB;
    for (let i = 0; i < n; i++) {
      const h = rr(hMin, hMax);
      const g = ribbonGeo(
        h,
        rr(0.38, 0.68),
        0.06,
        rr(1.6, 3.6) * (rand() < 0.5 ? -1 : 1),
        rr(-0.04, 0.04),
        rr(-0.04, 0.04)
      );
      const az = rand() * Math.PI * 2;
      const rad = Math.sqrt(rand()) * 0.8;
      const tilt = rr(0.02, 0.06);
      _q.setFromAxisAngle(UP, az);
      _e.set(tilt * Math.sin(az), 0, tilt * Math.cos(az));
      _q2.setFromEuler(_e);
      _q.multiply(_q2);
      _m.compose(_v.set(Math.cos(az) * rad, 0, Math.sin(az) * rad), _q, ONE);
      g.applyMatrix4(_m);
      paintGradient(g, cA, cB, h, rr(0.82, 1.12));
      parts.push(g);
    }
    addSwayingAt(mergeGeoms(parts), matPlant, x, sandHeight(x, z) - 0.15, z, 0.5 + rand() * 0.3, 0.025 + rand() * 0.01, 0.03);
  };
  // back-wall thicket row (kept ≥3 units off the glass, incl. sway reach)
  vallisneria(-26, -13.5, 12, 16.5, false);
  vallisneria(-17.5, -14, 11, 15.5, true);
  vallisneria(-12, -14.2, 10, 14, false);
  // Central back-wall clumps are reserved for the sunken pirate ship.
  vallisneria(11, -13.6, 11, 15, true);
  vallisneria(14.5, -14, 11.5, 16.5, true);
  vallisneria(20, -14.3, 9, 13, false);
  vallisneria(26.5, -14, 10, 14, false);
  // side-glass flankers (mid height)
  vallisneria(-28, -2.5, 8, 11, true);
  vallisneria(29, 6, 7, 10, false);

  // (f) amazon-sword rosettes — broad, layered leaves; mid-ground clusters
  const rosA = new THREE.Color(0x1a4522);
  const rosB = new THREE.Color(0x55944a);
  const swordRosette = (x, z, s) => {
    const parts = [];
    const leaves = 13 + Math.floor(rand() * 4);
    for (let i = 0; i < leaves; i++) {
      const L = rr(2.6, 4.6) * s;
      const W = rr(0.85, 1.4) * s; // broad blades
      const g = new THREE.SphereGeometry(1, 7, 5);
      g.scale(W / 2, L / 2, 0.075 * s);
      g.translate(0, L / 2, 0);
      const tier = i < leaves - 4 ? 0 : i < leaves - 2 ? 1 : 2; // outer / mid / inner
      const tilt = tier === 2 ? rr(0.08, 0.3) : tier === 1 ? rr(0.35, 0.65) : rr(0.7, 1.15);
      const az = (i / leaves) * Math.PI * 2 + rand() * 0.5; // even spiral phyllotaxy
      _q.setFromAxisAngle(UP, az);
      _e.set(tilt * Math.sin(az), 0, tilt * Math.cos(az));
      _q2.setFromEuler(_e);
      _q.multiply(_q2);
      _m.compose(_v.set(rr(-0.3, 0.3) * s, 0, rr(-0.3, 0.3) * s), _q, ONE);
      g.applyMatrix4(_m);
      paintGradient(g, rosA, rosB, L, rr(0.85, 1.1));
      parts.push(g);
    }
    addSwaying(mergeGeoms(parts), matPlant, x, z, 0.45 + rand() * 0.3, 0.04 + rand() * 0.02);
  };
  swordRosette(-12.5, -10, 1.0); // beside driftwood A
  swordRosette(21, -5.5, 0.95);
  swordRosette(10.5, 11, 0.9); // beside the amphora
  swordRosette(-27.5, 10.2, 0.85); // front-left corner
  swordRosette(26.5, 1.5, 1.0);

  // (g) anubias — dark rounded leaves clustered on driftwood feet and rock flanks
  const anubiasA = new THREE.Color(0x14301a);
  const anubiasB = new THREE.Color(0x2f5c30);
  const anubiasClump = (x, y, z, s) => {
    const parts = [];
    const leaves = 9 + Math.floor(rand() * 5);
    for (let i = 0; i < leaves; i++) {
      const L = rr(1.0, 1.7) * s;
      const W = rr(0.7, 1.15) * s;
      const g = new THREE.SphereGeometry(1, 7, 5);
      g.scale(W / 2, L / 2, 0.14 * s); // rounded, slightly thick leaf
      g.translate(0, L / 2 + rr(0.05, 0.25) * s, 0); // short petiole gap
      const young = i >= leaves - 2;
      const tilt = young ? rr(0.05, 0.25) : rr(0.45, 1.05);
      const az = rand() * Math.PI * 2;
      _q.setFromAxisAngle(UP, az);
      _e.set(tilt * Math.sin(az), 0, tilt * Math.cos(az));
      _q2.setFromEuler(_e);
      _q.multiply(_q2);
      _m.compose(_v.set(rr(-0.25, 0.25) * s, 0, rr(-0.25, 0.25) * s), _q, ONE);
      g.applyMatrix4(_m);
      paintGradient(g, anubiasA, anubiasB, L + 0.3 * s, rr(0.85, 1.1));
      parts.push(g);
    }
    addSwayingAt(mergeGeoms(parts), matPlant, x, y, z, 0.55 + rand() * 0.3, 0.03 + rand() * 0.015);
  };
  // on the driftwood feet
  anubiasClump(-13.1, sandHeight(-13.1, -10.6) - 0.05, -10.6, 0.9);
  anubiasClump(15.3, sandHeight(15.3, -9.5) - 0.05, -9.5, 0.8);
  anubiasClump(-23.5, sandHeight(-23.5, 11.1) - 0.05, 11.1, 0.65);
  // at the rock feet, where the stone meets the sand (d ≈ 0.78·rad)
  anubiasClump(-22.4, sandHeight(-22.4, -8.1) - 0.05, -8.1, 0.8);
  anubiasClump(19.9, sandHeight(19.9, 11.1) - 0.05, 11.1, 0.75);
  anubiasClump(24.1, sandHeight(24.1, -8.2) - 0.05, -8.2, 0.7);

  // (h) low carpet grass — dense foreground mats hugging the front glass.
  //     Kept ≤1.4 tall so the cory zone (y 1.7-3.0) stays passable.
  const carpetA = new THREE.Color(0x35682a);
  const carpetB = new THREE.Color(0x9ccb58);
  const carpetPatch = (x, z, radius) => {
    const parts = [];
    const n = 55 + Math.floor(rand() * 25);
    for (let i = 0; i < n; i++) {
      const h = rr(0.5, 1.4);
      const g = new THREE.ConeGeometry(rr(0.05, 0.1), h, 3, 1);
      g.translate(0, h / 2, 0);
      const a = rand() * Math.PI * 2;
      const rad = Math.sqrt(rand()) * radius;
      const tilt = rr(0.05, 0.3);
      _q.setFromAxisAngle(UP, a);
      _e.set(tilt * Math.sin(a), 0, tilt * Math.cos(a));
      _q2.setFromEuler(_e);
      _q.multiply(_q2);
      _m.compose(_v.set(Math.cos(a) * rad, 0, Math.sin(a) * rad), _q, ONE);
      g.applyMatrix4(_m);
      paintGradient(g, carpetA, carpetB, h, rr(0.8, 1.15));
      parts.push(g);
    }
    addSwaying(mergeGeoms(parts), matPlant, x, z, 1.0 + rand() * 0.5, 0.03 + rand() * 0.02);
  };
  carpetPatch(-24.5, 14.4, 2.7);
  carpetPatch(-18.5, 14.3, 2.3);
  carpetPatch(-12.5, 14.9, 2.5);
  carpetPatch(-1.5, 14.6, 2.3);
  carpetPatch(4.8, 14.4, 2.3);
  carpetPatch(11, 15.1, 2.2);
  carpetPatch(17.8, 14.0, 2.5);
  carpetPatch(22, 13.8, 2.2);
  carpetPatch(26.8, 13.4, 2.3);

  // (i) fuzzy moss patches hugging the big rocks — blobs + tiny fuzz cones,
  //     built relative to the rock centre so the sway pivots correctly.
  const mossPatchA = new THREE.Color(0x27441c);
  const mossPatchB = new THREE.Color(0x5c8038);
  const mossFuzz = new THREE.Color(0x7fa04a);
  const mossPatch = (rock) => {
    const parts = [];
    const rad = rock.rad;
    const cx = rock.x;
    const cy = rock.mesh.position.y; // rock geo is centred on the mesh origin
    const cz = rock.z;
    const blobs = 9 + Math.floor(rand() * 5);
    for (let i = 0; i < blobs; i++) {
      const az = rand() * Math.PI * 2;
      const el = rr(0.1, 1.25); // bias towards the upper hemisphere
      const dx = Math.cos(el) * Math.cos(az);
      const dy = Math.sin(el);
      const dz = Math.cos(el) * Math.sin(az);
      const r0 = rad * rr(0.82, 0.98);
      const px = dx * r0;
      const py = dy * r0 * 0.75;
      const pz = dz * r0;
      _v.set(dx, dy, dz);
      _q.setFromUnitVectors(UP, _v); // squash blob flat against the surface
      const br = rr(0.24, 0.46);
      const blob = new THREE.IcosahedronGeometry(br, 0);
      blob.scale(1, 0.45, 1);
      _m.compose(_v.set(px, py, pz), _q, ONE);
      blob.applyMatrix4(_m);
      paintFlat(blob, mossPatchA.clone().lerp(mossPatchB, rand()), rr(0.85, 1.15));
      parts.push(blob);
      // fuzz: a few tiny cones sprouting along the surface normal
      const fuzzN = 3 + Math.floor(rand() * 2);
      for (let k = 0; k < fuzzN; k++) {
        const len = rr(0.22, 0.42);
        const fuzz = new THREE.ConeGeometry(0.05, len, 3, 1);
        fuzz.translate(0, len / 2, 0);
        _v.set(dx + rr(-0.35, 0.35), dy + rr(-0.2, 0.3), dz + rr(-0.35, 0.35)).normalize();
        _q.setFromUnitVectors(UP, _v);
        _m.compose(_v.set(px + dx * br * 0.3, py + dy * br * 0.3, pz + dz * br * 0.3), _q, ONE);
        fuzz.applyMatrix4(_m);
        paintFlat(fuzz, mossFuzz, rr(0.85, 1.15));
        parts.push(fuzz);
      }
    }
    addSwayingAt(mergeGeoms(parts), matPlant, cx, cy, cz, 0.4 + rand() * 0.2, 0.012 + rand() * 0.008);
  };
  mossPatch(rockRefs[0]); // back-left big rock
  mossPatch(rockRefs[1]);
  mossPatch(rockRefs[3]); // front-right big rock
  mossPatch(rockRefs[5]); // back-right rock

  // extra density for the existing species — layered, deterministic-ish spots
  grassClump(-10.5, -12.3, 10, 7, 10, 0.9);
  grassClump(12, -12.6, 9, 6.5, 9.5, 0.9);
  grassClump(-27.5, -5, 8, 6, 8.5, 0.8);
  redBush(-15.5, -6.5, 1.0);
  redBush(24.5, -4.5, 0.9);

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

  // ------------------------------------------------------------- sunken pirate ship + gold coins
  const pirateShip = new THREE.Group();
  const goldCoins = [];
  {
    const hullWood = new THREE.MeshStandardMaterial({ color: 0x6b3f24, roughness: 0.84, metalness: 0.05 });
    const deckWood = new THREE.MeshStandardMaterial({ color: 0xb07a45, roughness: 0.78, metalness: 0.04 });
    const plankWood = new THREE.MeshStandardMaterial({ color: 0x8f5a32, roughness: 0.86 });
    const darkWood = new THREE.MeshStandardMaterial({ color: 0x321e14, roughness: 0.95 });
    const sailCloth = new THREE.MeshStandardMaterial({ color: 0xeee4c8, roughness: 1, side: THREE.DoubleSide });
    const sailPatch = new THREE.MeshStandardMaterial({ color: 0xc5b892, roughness: 1, side: THREE.DoubleSide });
    const flagCloth = new THREE.MeshStandardMaterial({ color: 0x171717, roughness: 1, side: THREE.DoubleSide });
    const brass = new THREE.MeshStandardMaterial({ color: 0xc79a42, metalness: 0.65, roughness: 0.35 });
    const black = new THREE.MeshStandardMaterial({ color: 0x111313, roughness: 0.8, side: THREE.DoubleSide });
    const bone = new THREE.MeshStandardMaterial({ color: 0xf1e6c8, roughness: 0.85, side: THREE.DoubleSide });
    const windowGlow = new THREE.MeshStandardMaterial({ color: 0x9fd8e8, emissive: 0x28566a, emissiveIntensity: 0.35, roughness: 0.35 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xf4b400, metalness: 0.55, roughness: 0.24, emissive: 0x7a4800, emissiveIntensity: 0.45 });
    const goldLight = new THREE.MeshStandardMaterial({ color: 0xffe66a, metalness: 0.5, roughness: 0.2, emissive: 0x8a5a00, emissiveIntensity: 0.35 });
    const addPart = (parent, geometry, material, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      parent.add(mesh);
      return mesh;
    };

    // Extruded side profile gives the hull a proper bow, stern and sunken belly.
    const hullShape = new THREE.Shape();
    hullShape.moveTo(-6, 0);
    hullShape.lineTo(-5.6, 1.2);
    hullShape.lineTo(-5, 2);
    hullShape.lineTo(4.8, 2);
    hullShape.lineTo(5.8, 1.1);
    hullShape.lineTo(6, 0.4);
    hullShape.lineTo(4.2, -1.1);
    hullShape.lineTo(-4.2, -1.1);
    hullShape.closePath();
    const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
      depth: 3.6, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 1,
    });
    hullGeo.translate(0, 0, -1.8);
    addPart(pirateShip, hullGeo, hullWood, 0, 0, 0);
    addPart(pirateShip, new THREE.BoxGeometry(9.8, 0.22, 3), deckWood, 0, 2.05, 0);

    // Individual deck planks and hull seams give the wood a readable, weathered finish.
    for (let i = 0; i < 7; i++) {
      const z = -1.35 + i * 0.45;
      addPart(pirateShip, new THREE.BoxGeometry(9.5, 0.07, 0.38), i % 2 ? deckWood : plankWood, 0, 2.2, z);
    }
    const plankLengths = [11.2, 10.4, 9.6, 9.0];
    for (const side of [-1, 1]) {
      plankLengths.forEach((length, i) => {
        addPart(pirateShip, new THREE.BoxGeometry(length, 0.045, 0.055), darkWood, 0, 0.1 + i * 0.55, side * 1.92);
      });
    }

    // Captain's cabin with a door, framed windows and a raised roof on every side.
    addPart(pirateShip, new THREE.BoxGeometry(2.4, 1.4, 2.7), darkWood, -3.6, 2.8, 0);
    addPart(pirateShip, new THREE.BoxGeometry(2.7, 0.18, 3), deckWood, -3.6, 3.55, 0);
    addPart(pirateShip, new THREE.BoxGeometry(2.9, 0.12, 3.2), hullWood, -3.6, 3.68, 0);
    for (const side of [-1, 1]) {
      addPart(pirateShip, new THREE.BoxGeometry(0.65, 1, 0.08), hullWood, -3.6, 2.75, side * 1.39);
      addPart(pirateShip, new THREE.BoxGeometry(0.08, 0.08, 0.06), brass, -3.35, 2.7, side * 1.45);
      for (const x of [-4.35, -2.85]) {
        const ry = side === 1 ? 0 : Math.PI;
        addPart(pirateShip, new THREE.CircleGeometry(0.18, 12), windowGlow, x, 2.95, side * 1.43, 0, ry, 0);
        addPart(pirateShip, new THREE.TorusGeometry(0.22, 0.035, 6, 16), brass, x, 2.95, side * 1.46, 0, ry, 0);
      }
    }
    for (const side of [-1, 1]) {
      const x = -3.6 + side * 1.22;
      const ry = side === 1 ? Math.PI / 2 : -Math.PI / 2;
      addPart(pirateShip, new THREE.CircleGeometry(0.22, 12), windowGlow, x + side * 0.02, 2.9, 0, 0, ry, 0);
      addPart(pirateShip, new THREE.TorusGeometry(0.25, 0.035, 6, 16), brass, x + side * 0.03, 2.9, 0, 0, ry, 0);
    }

    // Rails and posts frame the deck and make the silhouette read as a ship.
    for (const side of [-1, 1]) {
      addPart(pirateShip, new THREE.BoxGeometry(9.5, 0.16, 0.16), deckWood, 0, 3, side * 1.55);
      addPart(pirateShip, new THREE.BoxGeometry(9.5, 0.1, 0.1), darkWood, 0, 2.55, side * 1.55);
      for (const x of [-4, -2, 0, 2, 4]) {
        addPart(pirateShip, new THREE.BoxGeometry(0.14, 1, 0.14), darkWood, x, 2.5, side * 1.55);
      }
    }

    // Portholes, cannons and brass muzzles are detailed on both sides of the hull.
    for (const side of [-1, 1]) {
      const ry = side === 1 ? 0 : Math.PI;
      for (const x of [-1.8, 0.8, 3.2]) {
        addPart(pirateShip, new THREE.CircleGeometry(0.32, 16), black, x, 0.75, side * 1.94, 0, ry, 0);
        addPart(pirateShip, new THREE.TorusGeometry(0.38, 0.055, 6, 16), brass, x, 0.75, side * 1.98, 0, ry, 0);
      }
      for (const x of [-2.4, 2.2]) {
        addPart(pirateShip, new THREE.CylinderGeometry(0.18, 0.22, 1.1, 10), black, x, 0.55, side * 2.2, Math.PI / 2, 0, 0);
        addPart(pirateShip, new THREE.TorusGeometry(0.22, 0.045, 6, 12), brass, x, 0.55, side * 2.78);
      }
    }

    // Deck cargo adds a few familiar pirate-ship shapes without hiding the sail.
    addPart(pirateShip, new THREE.CylinderGeometry(0.42, 0.48, 0.85, 12), darkWood, 2.7, 2.65, 0);
    for (const y of [2.35, 2.95]) {
      addPart(pirateShip, new THREE.TorusGeometry(0.44, 0.045, 6, 16), brass, 2.7, y, 0, Math.PI / 2, 0, 0);
    }
    addPart(pirateShip, new THREE.BoxGeometry(0.85, 0.75, 0.85), deckWood, -1.4, 2.55, 0.2);
    addPart(pirateShip, new THREE.BoxGeometry(0.9, 0.08, 0.08), darkWood, -1.4, 2.55, 0.65);
    addPart(pirateShip, new THREE.BoxGeometry(0.08, 0.08, 0.9), darkWood, -1.4, 2.55, 0.2);

    // Broken mast, yard and a large torn sail with a clear skull emblem.
    const mast = new THREE.Group();
    mast.name = 'broken-mast';
    mast.position.set(0, 2, 0);
    mast.rotation.z = -0.22;
    pirateShip.add(mast);
    addPart(mast, new THREE.CylinderGeometry(0.15, 0.24, 7.2, 10), darkWood, 0, 3.6, 0);
    addPart(mast, new THREE.CylinderGeometry(0.09, 0.09, 7.2, 8), darkWood, 0, 6, 0, 0, 0, Math.PI / 2);
    const sailShape = new THREE.Shape();
    sailShape.moveTo(-3.1, 1.55);
    sailShape.lineTo(3.1, 1.55);
    sailShape.lineTo(2.75, -1.15);
    sailShape.lineTo(1.9, -0.65);
    sailShape.lineTo(1.1, -1.65);
    sailShape.lineTo(0.25, -0.9);
    sailShape.lineTo(-0.65, -1.55);
    sailShape.lineTo(-1.45, -0.8);
    sailShape.lineTo(-2.25, -1.35);
    sailShape.lineTo(-2.85, -0.95);
    sailShape.closePath();
    addPart(mast, new THREE.ShapeGeometry(sailShape), sailCloth, 0, 4.5, 0.18);
    // Contrasting patches and stitches make the sail look hand-made and weathered.
    addPart(mast, new THREE.PlaneGeometry(0.75, 0.55), sailPatch, -1.9, 4.25, 0.22, 0, 0, 0.18);
    addPart(mast, new THREE.PlaneGeometry(0.65, 0.45), sailPatch, 1.75, 5.0, 0.22, 0, 0, -0.12);
    addPart(mast, new THREE.BoxGeometry(0.62, 0.025, 0.025), darkWood, -1.9, 4.25, 0.25, 0, 0, 0.18);
    addPart(mast, new THREE.BoxGeometry(0.52, 0.025, 0.025), darkWood, 1.75, 5.0, 0.25, 0, 0, -0.12);
    // Skull and crossbones on the sail remain readable from the default camera.
    addPart(mast, new THREE.BoxGeometry(0.85, 0.07, 0.035), bone, 0, 4.65, 0.24, 0, 0, 0.65);
    addPart(mast, new THREE.BoxGeometry(0.85, 0.07, 0.035), bone, 0, 4.65, 0.24, 0, 0, -0.65);
    addPart(mast, new THREE.CircleGeometry(0.42, 16), bone, 0, 4.85, 0.26);
    addPart(mast, new THREE.CircleGeometry(0.075, 10), black, -0.14, 4.9, 0.28);
    addPart(mast, new THREE.CircleGeometry(0.075, 10), black, 0.14, 4.9, 0.28);
    addPart(mast, new THREE.BoxGeometry(0.28, 0.1, 0.035), bone, 0, 4.58, 0.28);

    const flagShape = new THREE.Shape();
    flagShape.moveTo(0, 0.65);
    flagShape.lineTo(2.6, 0.55);
    flagShape.lineTo(2.25, 0.15);
    flagShape.lineTo(2.6, -0.2);
    flagShape.lineTo(2.1, -0.7);
    flagShape.lineTo(0, -0.6);
    flagShape.closePath();
    addPart(mast, new THREE.ShapeGeometry(flagShape), flagCloth, 0.1, 7, 0.12);
    addPart(mast, new THREE.BoxGeometry(0.65, 0.06, 0.035), bone, 1.15, 6.82, 0.15, 0, 0, 0.65);
    addPart(mast, new THREE.BoxGeometry(0.65, 0.06, 0.035), bone, 1.15, 6.82, 0.15, 0, 0, -0.65);
    addPart(mast, new THREE.CircleGeometry(0.3, 14), bone, 1.15, 7, 0.17);
    addPart(mast, new THREE.CircleGeometry(0.055, 8), black, 1.03, 7.05, 0.19);
    addPart(mast, new THREE.CircleGeometry(0.055, 8), black, 1.27, 7.05, 0.19);
    addPart(mast, new THREE.BoxGeometry(0.22, 0.1, 0.035), bone, 1.15, 6.82, 0.18);
    addPart(mast, new THREE.BoxGeometry(0.7, 0.07, 0.035), bone, 1.15, 6.72, 0.18, 0, 0, 0.65);
    addPart(mast, new THREE.BoxGeometry(0.7, 0.07, 0.035), bone, 1.15, 6.72, 0.18, 0, 0, -0.65);

    // A snapped mast and loose planks lie on the sand beside the hull.
    addPart(pirateShip, new THREE.CylinderGeometry(0.14, 0.2, 4, 7), darkWood, 4.6, -0.25, 2.8, 0, 0, Math.PI / 2);
    addPart(pirateShip, new THREE.BoxGeometry(2.4, 0.16, 0.45), deckWood, -3.8, -0.35, 2.6, 0, 0.3, 0.12);
    addPart(pirateShip, new THREE.BoxGeometry(1.8, 0.16, 0.4), darkWood, -1.8, -0.3, 3, 0, -0.4, -0.08);
    pirateShip.name = 'pirate-ship';
    pirateShip.userData.kind = 'pirate-ship';
    const SHIP_SCALE = 1.4;
    pirateShip.scale.setScalar(SHIP_SCALE);
    pirateShip.position.set(0, sandHeight(0, -13.5) + 0.9, -13.5);
    pirateShip.rotation.set(0.08, -0.08, -0.12);
    group.add(pirateShip);

    // Ten gold coins, each four times larger than the previous tiny version.
    const COIN_SCALE = 0.4;
    const coinBaseGeo = new THREE.CylinderGeometry(0.85, 0.85, 0.16, 24);
    const coinRingGeo = new THREE.TorusGeometry(0.58, 0.065, 6, 24);
    const starShape = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const angle = Math.PI / 2 + i * Math.PI / 5;
      const radius = i % 2 === 0 ? 0.32 : 0.14;
      const px = Math.cos(angle) * radius;
      const py = Math.sin(angle) * radius;
      if (i === 0) starShape.moveTo(px, py);
      else starShape.lineTo(px, py);
    }
    starShape.closePath();
    const starGeo = new THREE.ShapeGeometry(starShape);
    const addCoin = (x, z, ry, tiltX, tiltZ) => {
      const coin = new THREE.Group();
      coin.name = `gold-coin-${goldCoins.length + 1}`;
      coin.userData.kind = 'gold-coin';
      coin.userData.sizeScale = COIN_SCALE;
      coin.scale.setScalar(COIN_SCALE);
      const clearance = COIN_SCALE * (0.85 * Math.abs(Math.sin(tiltX)) + 0.08 * Math.abs(Math.cos(tiltX)) + 0.1);
      coin.position.set(x, sandHeight(x, z) + clearance, z);
      coin.rotation.set(tiltX, ry, tiltZ);
      addPart(coin, coinBaseGeo, gold, 0, 0, 0);
      addPart(coin, coinRingGeo, goldLight, 0, 0.095, 0, Math.PI / 2, 0, 0);
      addPart(coin, starGeo, goldLight, 0, 0.11, 0, -Math.PI / 2, 0, 0);
      group.add(coin);
      goldCoins.push(coin);
    };
    addCoin(-5.0, -8.7, 0.25, 1.25, 0.12);
    addCoin(-3.4, -7.7, -0.35, 0.55, -0.18);
    addCoin(-1.7, -9.0, 0.8, 1.05, 0.08);
    addCoin(0.2, -8.0, -0.6, 0.75, -0.12);
    addCoin(2.0, -9.1, 0.15, 1.35, 0.18);
    addCoin(4.0, -8.0, -0.9, 0.45, -0.15);
    addCoin(-4.4, -6.5, 0.55, 0.9, 0.2);
    addCoin(-1.4, -6.4, -0.2, 1.15, -0.1);
    addCoin(1.6, -6.5, 0.95, 0.65, 0.16);
    addCoin(4.6, -6.3, -0.45, 1.25, -0.2);
  }

  // ------------------------------------------------------------- API
  /** Sway every plant clump around its base. No per-frame allocations. */
  const update = (dt, elapsed) => {
    for (let i = 0; i < swayList.length; i++) {
      const s = swayList[i];
      s.obj.rotation.z = Math.sin(elapsed * s.speed + s.phase) * s.amp;
      s.obj.rotation.x = Math.sin(elapsed * s.speed * 0.77 + s.phase * 1.93) * s.amp * 0.6;
      if (s.yaw) s.obj.rotation.y = Math.sin(elapsed * s.speed * 0.61 + s.phase * 1.37) * s.yaw;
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
  return { group, update, dispose, sandHeight, pirateShip, goldCoins };
}
