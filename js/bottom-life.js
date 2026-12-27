// bottom-life.js — a small, deterministic crab and shrimp pair for the sand.
// All shapes are procedural primitives; the only dependency is three.js.

import * as THREE from 'three';

export function createBottomLife(scene, sandHeight) {
  const group = new THREE.Group();
  group.name = 'bottom-life';

  // Geometry and materials are shared by every creature. Keeping the tracks
  // here also makes disposal straightforward and idempotent.
  const geometries = [];
  const materials = [];
  const trackGeometry = (geometry) => {
    geometries.push(geometry);
    return geometry;
  };
  const trackMaterial = (material) => {
    materials.push(material);
    return material;
  };
  const sphereGeo = trackGeometry(new THREE.SphereGeometry(1, 16, 10));
  const cylinderGeo = trackGeometry(new THREE.CylinderGeometry(1, 1, 1, 7, 1));
  const coneGeo = trackGeometry(new THREE.ConeGeometry(1, 1, 8));
  const antennaGeo = trackGeometry(new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.08, 0.10, 0.42),
      new THREE.Vector3(0.20, 0.24, 0.92),
      new THREE.Vector3(0.34, 0.34, 1.55),
    ]),
    16, 0.045, 5, false,
  ));

  const UP = new THREE.Vector3(0, 1, 0);
  const PERCH_OFFSETS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  function material(color, roughness = 0.58) {
    return trackMaterial(new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness: 0.02,
    }));
  }

  const crabMat = material(0xe85d3f, 0.50);
  const crabLightMat = material(0xffa06a, 0.56);
  const crabDarkMat = material(0xa93632, 0.62);
  const shrimpMats = [
    {
      body: material(0xff8b6b, 0.48),
      light: material(0xffd2a8, 0.56),
      dark: material(0xc84d3f, 0.60),
    },
    {
      body: material(0x30d9ff, 0.48),
      light: material(0xc0f6ff, 0.56),
      dark: material(0x1688b8, 0.60),
    },
  ];
  const eyeMat = material(0x101820, 0.30);
  const glintMat = trackMaterial(new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const shadowMat = trackMaterial(new THREE.MeshBasicMaterial({
    color: 0x031018, transparent: true, opacity: 0.28, depthWrite: false,
  }));

  function addMesh(parent, geometry, mat, x, y, z, sx, sy, sz, name) {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);
    return mesh;
  }

  // A unit cylinder is reused for limbs and stalks, with its length encoded
  // by scale.y and its direction by a quaternion.
  function addSegment(parent, from, to, radius, mat, name) {
    const direction = new THREE.Vector3().subVectors(to, from);
    const length = direction.length();
    const mesh = new THREE.Mesh(cylinderGeo, mat);
    mesh.name = name;
    mesh.position.copy(from).add(to).multiplyScalar(0.5);
    mesh.scale.set(radius, length, radius);
    mesh.quaternion.setFromUnitVectors(UP, direction.normalize());
    parent.add(mesh);
    return mesh;
  }

  // Two jointed segments per leg keep the silhouette readable even at small
  // aquarium scale. The pivot is at the body attachment, not at the foot.
  function makeLeg(parent, side, x, y, z, upperLength, lowerLength,
    radius, mat, angle, name, phase) {
    const pivot = new THREE.Group();
    pivot.name = `${name}-pivot`;
    pivot.position.set(x, y, z);
    pivot.rotation.x = z * 0.35;
    parent.add(pivot);

    const upper = new THREE.Group();
    upper.name = `${name}-upper`;
    upper.rotation.z = side * angle;
    pivot.add(upper);
    const upperMesh = new THREE.Mesh(cylinderGeo, mat);
    upperMesh.name = `${name}-upper-segment`;
    upperMesh.position.y = -upperLength / 2;
    upperMesh.scale.set(radius, upperLength, radius);
    upper.add(upperMesh);

    const knee = new THREE.Group();
    knee.name = `${name}-knee`;
    knee.position.y = -upperLength;
    knee.rotation.z = -side * angle * 0.55;
    upper.add(knee);
    const lowerMesh = new THREE.Mesh(cylinderGeo, mat);
    lowerMesh.name = `${name}-lower-segment`;
    lowerMesh.position.y = -lowerLength / 2;
    lowerMesh.scale.set(radius, lowerLength, radius);
    knee.add(lowerMesh);

    return {
      pivot, upper, knee, phase, side,
      baseUpper: upper.rotation.z,
      baseKnee: knee.rotation.z,
      basePivotX: pivot.rotation.x,
    };
  }

  function makeCrabClaw(side) {
    const pivot = new THREE.Group();
    pivot.name = `crab-claw-${side < 0 ? 'left' : 'right'}`;
    pivot.position.set(side * 0.82, 0.78, 0.55);
    pivot.rotation.y = side * 0.18;

    addSegment(
      pivot,
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(side * 0.18, -0.08, 0.62),
      0.11, crabDarkMat, `crab-arm-${side < 0 ? 'left' : 'right'}`,
    );
    const palmX = side * 0.22;
    addMesh(pivot, sphereGeo, crabLightMat, palmX, -0.08, 0.82,
      0.34, 0.26, 0.42, `crab-claw-palm-${side < 0 ? 'left' : 'right'}`);

    const fingers = [];
    for (const fingerSide of [-1, 1]) {
      const finger = addMesh(
        pivot, sphereGeo, crabLightMat,
        palmX + fingerSide * 0.11, -0.08, 1.14,
        0.085, 0.085, 0.32,
        `crab-pincer-${side < 0 ? 'left' : 'right'}-${fingerSide < 0 ? 'inner' : 'outer'}`,
      );
      finger.rotation.y = -fingerSide * 0.22;
      fingers.push({ mesh: finger, side: fingerSide });
    }
    return { pivot, side, baseY: pivot.rotation.y, phase: side * 1.3, fingers };
  }

  function makeCrabEye(side) {
    const pivot = new THREE.Group();
    pivot.name = `crab-eye-stalk-${side < 0 ? 'left' : 'right'}`;
    pivot.position.set(side * 0.38, 1.18, 0.65);
    const end = new THREE.Vector3(side * 0.08, 0.43, 0.12);
    addSegment(pivot, new THREE.Vector3(0, 0, 0), end, 0.055,
      crabDarkMat, `crab-stalk-${side < 0 ? 'left' : 'right'}`);
    addMesh(pivot, sphereGeo, eyeMat, end.x, end.y, end.z,
      0.14, 0.14, 0.14, `crab-eye-${side < 0 ? 'left' : 'right'}`);
    addMesh(pivot, sphereGeo, glintMat, end.x - 0.035, end.y + 0.045, end.z + 0.11,
      0.035, 0.035, 0.035, `crab-eye-glint-${side < 0 ? 'left' : 'right'}`);
    return { pivot, phase: side * 0.9 };
  }

  function makeCrab(config) {
    const root = new THREE.Group();
    root.name = 'crab';
    root.userData.kind = 'crab';
    root.userData.home = { x: config.homeX, z: config.homeZ };
    const model = new THREE.Group();
    model.name = 'crab-model';
    root.add(model);
    addMesh(root, sphereGeo, shadowMat, 0, 0.04, 0,
      1.45, 0.07, 1.00, 'crab-shadow');

    addMesh(model, sphereGeo, crabDarkMat, 0, 0.58, 0,
      1.08, 0.28, 0.84, 'crab-underbody');
    addMesh(model, sphereGeo, crabMat, 0, 0.88, 0,
      1.25, 0.55, 0.95, 'crab-shell');
    addMesh(model, sphereGeo, crabDarkMat, 0, 0.65, 0.91,
      0.18, 0.10, 0.08, 'crab-mouth');

    const legs = [];
    const legZ = [-0.58, -0.18, 0.22, 0.58];
    for (let i = 0; i < legZ.length; i++) {
      for (const side of [-1, 1]) {
        legs.push(makeLeg(
          model, side, side * 0.98, 0.72, legZ[i],
          0.45, 0.38, 0.065, crabDarkMat, 0.90,
          `crab-leg-${side < 0 ? 'left' : 'right'}-${i + 1}`,
          i * 1.4 + (side > 0 ? 0.7 : 0),
        ));
      }
    }

    const claws = [makeCrabClaw(-1), makeCrabClaw(1)];
    for (const claw of claws) model.add(claw.pivot);
    const eyes = [makeCrabEye(-1), makeCrabEye(1)];
    for (const eye of eyes) model.add(eye.pivot);

    return { ...config, root, model, legs, claws, eyes };
  }

  function makeShrimp(config, index, palette) {
    const root = new THREE.Group();
    root.name = 'shrimp';
    root.userData.kind = 'shrimp';
    root.userData.index = index + 1;
    root.userData.home = { x: config.homeX, z: config.homeZ };
    const model = new THREE.Group();
    model.name = `shrimp-${index + 1}-model`;
    root.add(model);
    root.scale.setScalar(SHRIMP_SCALE);
    const shadow = addMesh(root, sphereGeo, shadowMat, 0, 0.035, 0,
      0.85, 0.045, 0.75, `shrimp-${index + 1}-shadow`);

    // The head is at +Z. The abdomen steps down and back into a curled tail,
    // giving the pair a recognizable shrimp silhouette rather than a fish body.
    const segmentSpecs = [
      { z: 0.69, y: 1.16, sx: 0.43, sy: 0.44, sz: 0.52 },
      { z: 0.28, y: 1.10, sx: 0.37, sy: 0.39, sz: 0.38 },
      { z: -0.10, y: 0.99, sx: 0.33, sy: 0.35, sz: 0.34 },
      { z: -0.43, y: 0.84, sx: 0.29, sy: 0.31, sz: 0.31 },
      { z: -0.70, y: 0.68, sx: 0.25, sy: 0.28, sz: 0.29 },
    ];
    const segments = [];
    for (let i = 0; i < segmentSpecs.length; i++) {
      const spec = segmentSpecs[i];
      const mesh = addMesh(model, sphereGeo, palette.body,
        0, spec.y, spec.z, spec.sx, spec.sy, spec.sz, `shrimp-segment-${i + 1}`);
      segments.push({ mesh, y: spec.y, phase: i * 0.65 });
      if (i > 0) {
        addMesh(model, sphereGeo, palette.light,
          0, spec.y - 0.16, spec.z,
          spec.sx * 0.72, spec.sy * 0.32, spec.sz * 0.78,
          `shrimp-belly-${i + 1}`);
      }
    }

    for (const side of [-1, 1]) {
      const label = side < 0 ? 'left' : 'right';
      addMesh(model, sphereGeo, eyeMat, side * 0.31, 1.35, 0.92,
        0.11, 0.11, 0.11, `shrimp-eye-${label}`);
      addMesh(model, sphereGeo, glintMat, side * 0.31 - 0.025, 1.38, 1.02,
        0.028, 0.028, 0.028, `shrimp-eye-glint-${label}`);
    }
    const rostrum = addMesh(model, coneGeo, palette.dark, 0, 1.18, 1.18,
      0.11, 0.42, 0.11, 'shrimp-rostrum');
    rostrum.rotation.x = Math.PI / 2;

    const antennae = [];
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.name = `shrimp-antenna-${side < 0 ? 'left' : 'right'}`;
      pivot.position.set(side * 0.22, 1.35, 0.92);
      pivot.rotation.y = side * 0.28;
      const mesh = new THREE.Mesh(antennaGeo, palette.dark);
      mesh.name = `shrimp-antenna-strand-${side < 0 ? 'left' : 'right'}`;
      pivot.add(mesh);
      model.add(pivot);
      antennae.push({ pivot, baseY: pivot.rotation.y, phase: index * 1.7 + side, side });
    }

    const legs = [];
    const legSpecs = [
      { z: 0.38, y: 0.83, upper: 0.30, lower: 0.20 },
      { z: 0.02, y: 0.73, upper: 0.27, lower: 0.18 },
      { z: -0.34, y: 0.60, upper: 0.22, lower: 0.15 },
      { z: -0.66, y: 0.47, upper: 0.18, lower: 0.12 },
    ];
    for (let i = 0; i < legSpecs.length; i++) {
      const spec = legSpecs[i];
      for (const side of [-1, 1]) {
        legs.push(makeLeg(
          model, side, side * 0.25, spec.y, spec.z,
          spec.upper, spec.lower, 0.032, palette.dark, 0.55,
          `shrimp-leg-${side < 0 ? 'left' : 'right'}-${i + 1}`,
          i * 1.1 + (side > 0 ? 0.6 : 0) + index * 0.4,
        ));
      }
    }

    const tail = new THREE.Group();
    tail.name = `shrimp-${index + 1}-tail`;
    tail.position.set(0, 0.62, -0.88);
    model.add(tail);
    addMesh(tail, sphereGeo, palette.dark, 0, 0, 0,
      0.22, 0.22, 0.28, `shrimp-tail-base-${index + 1}`);
    for (const side of [-1, 0, 1]) {
      const paddle = addMesh(tail, sphereGeo,
        side === 0 ? palette.dark : palette.body,
        side * 0.17, -0.04, -0.32,
        0.15, 0.055, 0.42,
        `shrimp-tail-fan-${index + 1}-${side + 2}`);
      paddle.rotation.y = side * 0.48;
      paddle.rotation.x = -0.12;
    }

    return { ...config, root, model, segments, antennae, legs, tail, shadow };
  }

  // Seeded random walkers stay reproducible for testing while choosing new
  // targets across the open sand. Obstacle radii include the crab's footprint.
  const SHRIMP_SCALE = 0.45; // 50% smaller than the previous 0.9 scale
  const CRAB_BOUNDS = Object.freeze({ minX: -28, maxX: 28, minZ: -12, maxZ: 12 });
  const SHRIMP_BOUNDS = Object.freeze({
    minX: -27, maxX: 27, minZ: -11, maxZ: 11, minY: 6, maxY: 25,
  });
  const CRAB_OBSTACLES = [
    // Sunken pirate ship hull at the back centre.
    [-4, -13.5, 2], [0, -13.5, 2], [4, -13.5, 2],
    // Rocks, driftwood and the amphora.
    [-23, -10, 3.5], [-19.5, -13, 2.5], [-26, -7, 2.0],
    [20.5, 9.5, 3.2], [23.8, 11.8, 2.2],
    [24.8, -9.5, 2.8], [21.3, -13, 2.0],
    [-14.5, -11.5, 3.8], [16.5, -10.5, 3.2], [-24.5, 12, 3.0],
    [13.5, 13, 3.0],
    // Tall plant clusters and the foreground carpet.
    [21.5, 7.5, 2.4], [-20.5, -5.5, 2.2], [17, -13, 2.4],
    [-12.5, -10, 2.8], [21, -5.5, 2.4], [10.5, 11, 2.4],
    [-27.5, 10.2, 2.4], [26.5, 1.5, 2.4],
    [-17.5, -9.5, 2.3], [23.5, 6.5, 2.0], [19, -8, 2.2],
    [-15.5, -6.5, 2.0], [24.5, -4.5, 2.0],
    [-24, -11, 2.0], [-26.5, 7, 2.0], [25, -11.5, 2.0],
    [27, 10.5, 2.0], [-19, 12.5, 2.0], [-9, -12.3, 2.0],
    [12, -12.6, 2.0], [-27.5, -5, 2.0],
    [-24.5, 14.4, 4.2], [-18.5, 14.3, 3.8], [-12.5, 14.9, 4.0],
    [-1.5, 14.6, 3.8], [4.8, 14.4, 3.8], [11, 15.1, 3.7],
    [17.8, 14, 4.0], [22, 13.8, 3.7], [26.8, 13.4, 3.8],
  ].map(([x, z, r]) => ({ x, z, r }));

  const crab = makeCrab({
    homeX: -8.0, homeZ: 8.5, yaw: -0.25, phase: 0.4,
    speed: 1.8, seed: 0xc0b, bounds: CRAB_BOUNDS,
  });
  const shrimp = [
    makeShrimp({
      homeX: -1.2, homeZ: 9.2, homeY: 7.0, yaw: -0.18, phase: 1.7,
      speed: 0.95, seed: 0x5a1, bounds: SHRIMP_BOUNDS,
    }, 0, shrimpMats[0]),
    makeShrimp({
      homeX: 2.6, homeZ: 9.0, homeY: 11.0, yaw: 0.22, phase: 3.4,
      speed: 0.85, seed: 0x5a2, bounds: SHRIMP_BOUNDS,
    }, 1, shrimpMats[1]),
  ];
  group.add(crab.root, shrimp[0].root, shrimp[1].root);
  if (scene) scene.add(group);

  function groundAt(x, z) {
    if (typeof sandHeight !== 'function') return 0;
    const height = sandHeight(x, z);
    return Number.isFinite(height) ? height : 0;
  }

  // Sample the footprint so a creature stays above a rising sand mound, not
  // merely above the height at its center.
  function perchHeight(x, z, radius, clearance) {
    let height = groundAt(x, z);
    for (let i = 0; i < PERCH_OFFSETS.length; i++) {
      const offset = PERCH_OFFSETS[i];
      height = Math.max(height, groundAt(x + offset[0] * radius, z + offset[1] * radius));
    }
    return height + clearance;
  }

  function randomFrom(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function initWanderer(c, y) {
    c.wanderReady = true;
    c.rng = randomFrom(c.seed);
    c.target = null;
    c.pause = 0;
    c.root.position.set(c.homeX, y, c.homeZ);
    c.root.rotation.y = c.yaw;
  }

  // Check the whole segment, not just its endpoint, so a random target cannot
  // send the crab straight through a rock, piece of wood or dense planting.
  function segmentClear(x0, z0, x1, z1, radius) {
    const vx = x1 - x0;
    const vz = z1 - z0;
    const lengthSquared = vx * vx + vz * vz;
    for (const obstacle of CRAB_OBSTACLES) {
      const t = lengthSquared > 0
        ? Math.max(0, Math.min(1,
          ((obstacle.x - x0) * vx + (obstacle.z - z0) * vz) / lengthSquared))
        : 0;
      const dx = obstacle.x - (x0 + t * vx);
      const dz = obstacle.z - (z0 + t * vz);
      const clearance = obstacle.r + radius;
      if (dx * dx + dz * dz < clearance * clearance) return false;
    }
    return true;
  }

  function chooseCrabTarget(c) {
    const p = c.root.position;
    const b = c.bounds;
    for (let attempt = 0; attempt < 80; attempt++) {
      const x = b.minX + c.rng() * (b.maxX - b.minX);
      const z = b.minZ + c.rng() * (b.maxZ - b.minZ);
      if (Math.hypot(x - p.x, z - p.z) < 5) continue;
      if (!segmentClear(p.x, p.z, x, z, 1.65)) continue;
      c.target = { x, z };
      c.targetLife = Math.hypot(x - p.x, z - p.z) / c.speed + 1 + c.rng() * 2;
      return;
    }
    // A blocked random sample is simply retried after a short pause.
    c.target = { x: p.x, z: p.z };
    c.targetLife = 1 + c.rng();
  }

  function chooseShrimpTarget(s) {
    const p = s.root.position;
    const b = s.bounds;
    for (let attempt = 0; attempt < 48; attempt++) {
      const x = b.minX + s.rng() * (b.maxX - b.minX);
      const z = b.minZ + s.rng() * (b.maxZ - b.minZ);
      const y = Math.max(
        b.minY + s.rng() * (b.maxY - b.minY),
        groundAt(x, z) + 2.0,
      );
      if (Math.hypot(x - p.x, y - p.y, z - p.z) < 4) continue;
      s.target = { x, y, z };
      s.targetLife = Math.hypot(x - p.x, y - p.y, z - p.z) / s.speed + 1 + s.rng() * 2;
      return;
    }
    s.target = { x: p.x, y: p.y, z: p.z };
    s.targetLife = 1 + s.rng();
  }

  function animateLeg(leg, time, speed, amplitude) {
    leg.upper.rotation.z = leg.baseUpper
      + Math.sin(time * speed + leg.phase) * amplitude;
    leg.knee.rotation.z = leg.baseKnee
      + Math.sin(time * speed + leg.phase + 0.9) * amplitude * 0.65;
    leg.pivot.rotation.x = leg.basePivotX
      + Math.sin(time * speed * 0.55 + leg.phase) * amplitude * 0.25;
  }

  function updateCrab(c, time, dt) {
    const step = Math.min(Math.max(Number(dt) || 0, 0), 0.05);
    if (!c.wanderReady) {
      initWanderer(c, perchHeight(c.homeX, c.homeZ, 1.55, 0.10));
      chooseCrabTarget(c);
    }
    const p = c.root.position;
    if (c.pause > 0) {
      c.pause -= step;
    } else if (c.target) {
      const dx = c.target.x - p.x;
      const dz = c.target.z - p.z;
      const distance = Math.hypot(dx, dz);
      c.targetLife -= step;
      if (distance < 0.2 || c.targetLife <= 0) {
        c.target = null;
        c.pause = 0.25 + c.rng() * 1.1;
      } else {
        const move = Math.min(distance, c.speed * step);
        p.x += (dx / distance) * move;
        p.z += (dz / distance) * move;
        const desired = Math.atan2(dx, dz);
        const delta = Math.atan2(
          Math.sin(desired - c.root.rotation.y),
          Math.cos(desired - c.root.rotation.y),
        );
        c.root.rotation.y += delta * Math.min(1, step * 5);
      }
    }
    if (!c.target && c.pause <= 0) chooseCrabTarget(c);
    p.y = perchHeight(p.x, p.z, 1.55, 0.10);

    // A little non-negative bob keeps the feet above the sand while the body
    // rocks and the jointed legs scuttle.
    c.model.position.y = 0.02 + (Math.sin(time * 5.4 + c.phase) * 0.5 + 0.5) * 0.025;
    c.model.rotation.z = Math.sin(time * 2.2 + c.phase) * 0.035;
    c.model.rotation.x = Math.sin(time * 1.7 + c.phase) * 0.02;
    for (const leg of c.legs) animateLeg(leg, time, 6.2, 0.11);

    for (const claw of c.claws) {
      claw.pivot.rotation.x = Math.sin(time * 2.8 + claw.phase) * 0.12;
      claw.pivot.rotation.z = claw.side * Math.sin(time * 3.4 + claw.phase) * 0.08;
      claw.pivot.rotation.y = claw.baseY + Math.sin(time * 1.9 + claw.phase) * 0.06;
      for (const finger of claw.fingers) {
        finger.mesh.rotation.y = -finger.side
          * (0.22 + Math.sin(time * 4.2 + claw.phase) * 0.08);
      }
    }
    for (const eye of c.eyes) {
      eye.pivot.rotation.z = Math.sin(time * 2.4 + eye.phase) * 0.08;
      eye.pivot.rotation.x = Math.sin(time * 1.9 + eye.phase) * 0.05;
    }
  }

  function updateShrimp(s, time, dt) {
    const step = Math.min(Math.max(Number(dt) || 0, 0), 0.05);
    if (!s.wanderReady) {
      initWanderer(s, s.homeY);
      chooseShrimpTarget(s);
    }
    const p = s.root.position;
    if (s.pause > 0) {
      s.pause -= step;
    } else if (s.target) {
      const dx = s.target.x - p.x;
      const dy = s.target.y - p.y;
      const dz = s.target.z - p.z;
      const distance = Math.hypot(dx, dy, dz);
      s.targetLife -= step;
      if (distance < 0.18 || s.targetLife <= 0) {
        s.target = null;
        s.pause = 0.2 + s.rng() * 0.9;
      } else {
        const move = Math.min(distance, s.speed * step);
        p.x += (dx / distance) * move;
        p.y += (dy / distance) * move;
        p.z += (dz / distance) * move;
        p.y = Math.max(p.y, groundAt(p.x, p.z) + 2.0);
        const desired = Math.atan2(dx, dz);
        const delta = Math.atan2(
          Math.sin(desired - s.root.rotation.y),
          Math.cos(desired - s.root.rotation.y),
        );
        s.root.rotation.y += delta * Math.min(1, step * 4);
      }
    }
    if (!s.target && s.pause <= 0) chooseShrimpTarget(s);
    const floorY = groundAt(p.x, p.z);
    if (s.shadow) s.shadow.position.y = (floorY + 0.04 - p.y) / SHRIMP_SCALE;
    const vertical = s.target ? s.target.y - p.y : 0;
    const horizontal = s.target
      ? Math.hypot(s.target.x - p.x, s.target.z - p.z)
      : 1;
    const swimPitch = s.target
      ? Math.atan2(vertical, Math.max(horizontal, 0.001)) * 0.25
      : 0;

    s.model.position.y = 0.02 + (Math.sin(time * 3.8 + s.phase) * 0.5 + 0.5) * 0.025;
    s.model.rotation.z = Math.sin(time * 1.9 + s.phase) * 0.045;
    s.model.rotation.x = -0.04 + Math.sin(time * 1.5 + s.phase) * 0.025 - swimPitch;

    for (const segment of s.segments) {
      segment.mesh.position.y = segment.y
        + Math.sin(time * 2.4 + segment.phase + s.phase) * 0.018;
      segment.mesh.rotation.x = Math.sin(time * 2.1 + segment.phase + s.phase) * 0.035;
    }
    for (const leg of s.legs) animateLeg(leg, time, 4.8, 0.08);
    for (const antenna of s.antennae) {
      antenna.pivot.rotation.y = antenna.baseY
        + Math.sin(time * 1.8 + antenna.phase) * 0.12;
      antenna.pivot.rotation.z = Math.sin(time * 2.6 + antenna.phase) * 0.08;
    }
    s.tail.rotation.y = Math.sin(time * 2.7 + s.phase) * 0.18;
    s.tail.rotation.x = -0.08 + Math.sin(time * 3.1 + s.phase) * 0.12;
  }

  let lastTime = 0;
  function update(dt, elapsed) {
    const time = Number.isFinite(elapsed)
      ? elapsed
      : lastTime + Math.min(Math.max(Number(dt) || 0, 0), 0.05);
    lastTime = time;
    updateCrab(crab, time, dt);
    updateShrimp(shrimp[0], time, dt);
    updateShrimp(shrimp[1], time, dt);
  }

  function dispose() {
    group.removeFromParent();
    for (const geometry of geometries) geometry.dispose();
    for (const mat of materials) mat.dispose();
    geometries.length = 0;
    materials.length = 0;
  }

  update(0, 0);
  return { group, update, dispose, crabCount: 1, shrimpCount: 2, crab, shrimp };
}
