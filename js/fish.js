// fish.js — procedural tropical fish system for the 3D aquarium.
//
// Everything is generated in code: bodies from scaled spheres, fins from
// triangle fans, colouring via per-vertex colours, motion via boids +
// wandering steering, plus a feeding system with sinking pellets.
// Fish are intentionally free of costumes: the aquarium keeps the focus on
// natural shapes, colour and movement.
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
  const PITCH_LIM = 0.42;        // max |dir.y| when orienting (~25° pitch)
  const SAND_CLEAR = 1.55;       // fish centres never go below this (sand peaks ≈1.03)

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

  // Per-FACE (centroid) colours: pattern edges stay crisp. Per-vertex colour
  // interpolation across a coarse sphere smears bands/stripes into blurs.
  function paintFlat(geo, fn) {
    const p = geo.attributes.position;
    const c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i += 3) {
      const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
      const cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      const cz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
      const rgb = fn(cx, cy, cz);
      for (let k = 0; k < 3; k++) {
        c[(i + k) * 3] = rgb[0]; c[(i + k) * 3 + 1] = rgb[1]; c[(i + k) * 3 + 2] = rgb[2];
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return geo;
  }

  // Per-vertex colours WITH alpha (itemSize 4) — used for translucent fins.
  function paint4(geo, fn) {
    const p = geo.attributes.position;
    const c = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) {
      const rgba = fn(p.getX(i), p.getY(i), p.getZ(i));
      c[i * 4] = rgba[0]; c[i * 4 + 1] = rgba[1]; c[i * 4 + 2] = rgba[2];
      c[i * 4 + 3] = rgba.length > 3 ? rgba[3] : 1;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(c, 4));
    return geo;
  }

  // Countershading: darker back, lighter belly — the classic fish look.
  // Applied to the body geometry BEFORE eyes/fins are merged in.
  function countershade(geo, by, opts) {
    const o = opts || {};
    const bs = o.bs !== undefined ? o.bs : 0.5;
    const ks = o.ks !== undefined ? o.ks : 0.42;
    const belly = o.belly || [0.92, 0.95, 1.0];
    const back = o.back || [0.06, 0.11, 0.19];
    const col = geo.attributes.color, p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = THREE.MathUtils.clamp(p.getY(i) / by, -1, 1);
      let r = col.getX(i), g = col.getY(i), b = col.getZ(i);
      if (v < 0) {
        const t = Math.pow(-v, 1.15) * bs;
        r += (belly[0] - r) * t; g += (belly[1] - g) * t; b += (belly[2] - b) * t;
      } else {
        const t = Math.pow(v, 1.3) * ks;
        r += (back[0] - r) * t; g += (back[1] - g) * t; b += (back[2] - b) * t;
      }
      col.setXYZ(i, r, g, b);
    }
    col.needsUpdate = true;
    return geo;
  }

  // Fake wet sheen without an envMap: brighten a band along the flanks
  // (vertices whose normals point sideways, not up/down).
  function sheenStreak(geo, strength) {
    if (!(strength > 0)) return geo;
    const n = geo.attributes.normal, col = geo.attributes.color, p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i));
      const t = strength * Math.max(0, (nx - 0.55) / 0.45) * Math.max(0, 1 - ny * 2.0);
      if (t <= 0) continue;
      const k = 1 + t;
      col.setXYZ(i,
        Math.min(1, col.getX(i) * k),
        Math.min(1, col.getY(i) * k),
        Math.min(1, col.getZ(i) * k));
    }
    col.needsUpdate = true;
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
    // Non-indexed geometry otherwise gets one flat normal per triangle.
    // Average normals at shared positions so subdivided fins shade smoothly.
    const pos = g.attributes.position;
    const nor = g.attributes.normal;
    const buckets = new Map();
    for (let i = 0; i < pos.count; i++) {
      const key = `${pos.getX(i).toFixed(5)},${pos.getY(i).toFixed(5)},${pos.getZ(i).toFixed(5)}`;
      let b = buckets.get(key);
      if (!b) {
        b = [0, 0, 0, 0];
        buckets.set(key, b);
      }
      b[0] += nor.getX(i); b[1] += nor.getY(i); b[2] += nor.getZ(i); b[3]++;
    }
    for (let i = 0; i < pos.count; i++) {
      const key = `${pos.getX(i).toFixed(5)},${pos.getY(i).toFixed(5)},${pos.getZ(i).toFixed(5)}`;
      const b = buckets.get(key);
      const length = Math.hypot(b[0], b[1], b[2]);
      if (length > 1e-8) nor.setXYZ(i, b[0] / length, b[1] / length, b[2] / length);
    }
    nor.needsUpdate = true;
    return g;
  }

  function finSolidTris(tris, thickness) {
    // Give a planar fin real thickness: two offset surfaces plus closed edges.
    const h = thickness * 0.5;
    const shift = (p, dx) => [p[0] + dx, p[1], p[2]];
    const key = (p) => p.map((v) => v.toFixed(5)).join(',');
    const edges = new Map();
    const addEdge = (a, b) => {
      const ka = key(a), kb = key(b);
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      if (!edges.has(k)) edges.set(k, { a, b, count: 0 });
      edges.get(k).count++;
    };
    for (const tri of tris) {
      for (let i = 0; i < 3; i++) addEdge(tri[i], tri[(i + 1) % 3]);
    }
    const out = [];
    for (const tri of tris) {
      out.push(tri.map((p) => shift(p, h)));
      out.push(tri.map((p) => shift(p, -h)).reverse());
    }
    for (const { a, b, count } of edges.values()) {
      if (count !== 1) continue;
      const a0 = shift(a, -h), a1 = shift(a, h);
      const b0 = shift(b, -h), b1 = shift(b, h);
      out.push([a0, b0, b1], [a0, b1, a1]);
    }
    return out;
  }

  function forkTail(L, H) {
    // Triples are [x, y, z]: the fork extends backwards (-Z) in the YZ plane,
    // matching fanTris' convention so tailColor(z, …) and the yaw pivot work.
    return [
      [[0, 0.1, 0], [0, 0.03, -0.4 * L], [0, H, -0.88 * L]],
      [[0, -0.1, 0], [0, -0.03, -0.4 * L], [0, -H, -0.88 * L]],
      [[0, 0.16, 0], [0, 0, -0.52 * L], [0, -0.16, 0]],
    ];
  }

  function fanTail(L, H) {
    return fanTris([
      [0, 0],
      [-0.5 * L, 0.85 * H], [-0.92 * L, 0.5 * H], [-L, 0],
      [-0.92 * L, -0.5 * H], [-0.5 * L, -0.85 * H],
    ]);
  }

  // Long flowing veil tail: rounded fan with a gently scalloped trailing
  // edge (guppy / angelfish). wob = radial waviness of the edge.
  function veilTail(L, H, wob) {
    const pts = [[0, 0]];
    const N = 8;
    for (let i = 0; i <= N; i++) {
      const a = -1.25 + (2.5 * i) / N;
      const r = 1 + wob * Math.sin(i * 2.3 + 0.7);
      pts.push([-Math.cos(a) * L * r, Math.sin(a) * H * r]);
    }
    return fanTris(pts);
  }

  function doubleTail(L, H) { // flowing two-lobed tail (koi)
    const up = fanTris([[0, 0], [-0.45 * L, 0.75 * H], [-L, 0.6 * H], [-0.9 * L, 0.15 * H], [-0.3 * L, 0.03 * H]]);
    const dn = fanTris([[0, 0], [-0.45 * L, -0.75 * H], [-L, -0.6 * H], [-0.9 * L, -0.15 * H], [-0.3 * L, -0.03 * H]]);
    return up.concat(dn);
  }

  function curveFin(tris, amount) {
    // A small out-of-plane ripple gives fins a natural 3D surface while keeping
    // the root attached to the body. The same triangles drive rays and paint.
    return tris.map((t) => t.map((p) => {
      const [x, y, z] = p;
      const bend = Math.sin(z * 2.7 + y * 1.8) * amount
        * Math.min(1, Math.abs(z) * 2.5);
      return [x + bend, y, z];
    }));
  }

  function subdivideTris(tris, cuts) {
    // Subdivide before curving; otherwise a fan remains a few large flat triangles.
    const out = [];
    const point = (a, b, c, i, j, n) => {
      const u = i / n, v = j / n, w = 1 - u - v;
      return [
        a[0] * w + b[0] * u + c[0] * v,
        a[1] * w + b[1] * u + c[1] * v,
        a[2] * w + b[2] * u + c[2] * v,
      ];
    };
    for (const [a, b, c] of tris) {
      const n = cuts;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n - i; j++) {
          const p00 = point(a, b, c, i, j, n);
          const p10 = point(a, b, c, i + 1, j, n);
          const p01 = point(a, b, c, i, j + 1, n);
          out.push([p00, p10, p01]);
          if (i + j < n - 1) {
            const p11 = point(a, b, c, i + 1, j + 1, n);
            out.push([p10, p11, p01]);
          }
        }
      }
    }
    return out;
  }

  function pecTris(L) {
    return [[[0, 0, 0], [0.9 * L, 0.06, -0.3 * L], [0.3 * L, 0.05, -0.75 * L]]];
  }

  // Merge painted, non-indexed parts into a single geometry (one draw call).
  // Handles both itemSize-3 (opaque) and itemSize-4 (alpha) colour attributes.
  function mergeParts(parts) {
    const itemSize = parts[0].attributes.color.itemSize;
    let n = 0;
    for (const g of parts) n += g.attributes.position.count;
    const pos = new Float32Array(n * 3);
    const nor = new Float32Array(n * 3);
    const col = new Float32Array(n * itemSize);
    let o = 0;
    for (const g of parts) {
      const c = g.attributes.position.count;
      pos.set(g.attributes.position.array.subarray(0, c * 3), o * 3);
      nor.set(g.attributes.normal.array.subarray(0, c * 3), o * 3);
      col.set(g.attributes.color.array.subarray(0, c * itemSize), o * itemSize);
      o += c;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, itemSize));
    return out;
  }

  // Paint a fan-fin geometry: species colour + alpha fading toward the
  // fin tip (distance from the fan root), for translucent edges.
  function paintFin(geo, colorFn, pts, fade) {
    const z0 = pts[0][0], y0 = pts[0][1];
    let maxD = 1e-6;
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i][0] - z0, pts[i][1] - y0);
      if (d > maxD) maxD = d;
    }
    const isFn = typeof colorFn === 'function';
    paint4(geo, (x, y, z) => {
      const c = isFn ? colorFn(x, y, z) : colorFn;
      const d = Math.hypot(z - z0, y - y0);
      const a = THREE.MathUtils.clamp(1 - fade * (d / maxD), 0.55, 1);
      return [c[0], c[1], c[2], a];
    });
    return geo;
  }

  // Detailed eyes merged into the body geometry: coloured iris ball,
  // dark pupil, bright specular glint.
  function buildEyes(cfg) {
    const parts = [];
    const iris = cfg.iris || [0.85, 0.88, 0.92];
    for (const s of [-1, 1]) {
      const ex = s * cfg.bx * 0.78, ey = cfg.by * 0.22, ez = cfg.bz * 0.55;
      const n = new THREE.Vector3(s * 0.82, 0.32, 0.52).normalize();
      const ball = new THREE.SphereGeometry(cfg.eyeR, 7, 6).toNonIndexed();
      ball.translate(ex, ey, ez);
      paint(ball, () => iris);
      const pupil = new THREE.SphereGeometry(cfg.eyeR * 0.68, 6, 5).toNonIndexed();
      pupil.translate(ex + n.x * cfg.eyeR * 0.55, ey + n.y * cfg.eyeR * 0.55, ez + n.z * cfg.eyeR * 0.55);
      paint(pupil, () => [0.015, 0.015, 0.022]);
      const glint = new THREE.SphereGeometry(cfg.eyeR * 0.32, 5, 4).toNonIndexed();
      glint.translate(ex + n.x * cfg.eyeR * 0.88, ey + n.y * cfg.eyeR * 0.88 + cfg.eyeR * 0.22, ez + n.z * cfg.eyeR * 0.88);
      paint(glint, () => [1, 1, 1]);
      parts.push(ball, pupil, glint);
    }
    return parts;
  }

  // Fine surface detail: gill arcs, lateral lines and a subtle scale texture.
  // All parts are merged into the existing per-species geometries, so individuals
  // still share one draw call and one material.
  function surfaceX(cfg, y, z, side) {
    const q = 1 - (y * y) / (cfg.by * cfg.by) - (z * z) / (cfg.bz * cfg.bz);
    return side * cfg.bx * Math.sqrt(Math.max(0.04, q)) * 0.985;
  }

  function detailColor(cfg, lighten) {
    const base = cfg.color(0, -cfg.by * 0.08, cfg.bz * 0.25);
    return base.map((v) => lighten ? Math.min(1, v * 1.18 + 0.04) : v * 0.78);
  }

  function scaleTexture(geo, cfg) {
    if (cfg.scales === false || cfg.bz < 0.8) return geo;
    const p = geo.attributes.position, c = geo.attributes.color;
    for (let i = 0; i < p.count; i++) {
      const u = p.getZ(i) / cfg.bz, v = p.getY(i) / cfg.by;
      const pattern = Math.sin((u * 15 + Math.abs(v) * 7) * Math.PI)
        * Math.sin((v * 20 + Math.abs(u) * 5) * Math.PI);
      const k = 1 + pattern * 0.045;
      c.setXYZ(i, Math.min(1, c.getX(i) * k), Math.min(1, c.getY(i) * k), Math.min(1, c.getZ(i) * k));
    }
    c.needsUpdate = true;
    return geo;
  }

  function addBodyDetails(parts, cfg) {
    if (cfg.details === false) return;
    const dark = cfg.gillColor || detailColor(cfg, false);
    const light = cfg.lateralColor || detailColor(cfg, true);
    const radius = Math.max(0.010, Math.min(cfg.bx, cfg.by) * 0.026);
    for (const side of [-1, 1]) {
      const gill = [];
      for (let i = 0; i <= 6; i++) {
        const u = i / 6;
        const y = cfg.by * (0.58 - 1.16 * u);
        const z = cfg.bz * (0.30 - 0.13 * Math.sin(u * Math.PI));
        gill.push(new THREE.Vector3(surfaceX(cfg, y, z, side), y, z));
      }
      const gillGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(gill), 10, radius, 4, false).toNonIndexed();
      paint(gillGeo, () => dark);
      parts.push(gillGeo);

      const line = [];
      for (let i = 0; i <= 8; i++) {
        const u = i / 8;
        const z = cfg.bz * (0.52 - 1.18 * u);
        const y = -cfg.by * 0.08 + Math.sin(u * Math.PI) * cfg.by * 0.035;
        line.push(new THREE.Vector3(surfaceX(cfg, y, z, side), y, z));
      }
      const lineGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(line), 12, radius * 0.55, 4, false).toNonIndexed();
      paint(lineGeo, () => light);
      parts.push(lineGeo);
    }

    // A tiny dark mouth at the nose gives the fish a readable face in close-up.
    if (cfg.mouth !== false) {
      const mouth = new THREE.SphereGeometry(1, 8, 4).toNonIndexed();
      scaleBody(mouth, cfg.bx * 0.16, cfg.by * 0.045, cfg.bz * 0.035);
      mouth.translate(0, -cfg.by * 0.16, cfg.bz * 0.985);
      paint(mouth, () => [0.08, 0.07, 0.07]);
      parts.push(mouth);
    }
  }

  function rayColor(color) {
    const lum = color[0] * 0.25 + color[1] * 0.55 + color[2] * 0.20;
    return lum > 0.42
      ? color.map((v) => v * 0.55)
      : color.map((v) => Math.min(1, v * 1.35 + 0.12));
  }

  // Narrow translucent rays laid over the fan fins. They make tails and dorsal
  // fins read as real fins instead of flat coloured triangles.
  function finRays(tris, color, width, alpha, liftOverride) {
    const verts = [];
    for (const t of tris) {
      const a = new THREE.Vector3(t[0][0], t[0][1], t[0][2]);
      const b = new THREE.Vector3(t[1][0], t[1][1], t[1][2]);
      const c = new THREE.Vector3(t[2][0], t[2][1], t[2][2]);
      const mid = b.clone().add(c).multiplyScalar(0.5);
      const d = mid.clone().sub(a);
      const normal = b.clone().sub(a).cross(c.clone().sub(a));
      if (d.lengthSq() < 1e-8 || normal.lengthSq() < 1e-8) continue;
      normal.normalize();
      // Keep each ray in the fin plane, then lift it just off both faces.
      // A tiny offset in the old version caused z-fighting and invisible rays.
      const perp = normal.clone().cross(d).normalize().multiplyScalar(width);
      const lift = liftOverride !== undefined ? liftOverride : Math.max(0.008, width * 0.65);
      for (const sign of [1, -1]) {
        const offset = normal.clone().multiplyScalar(lift * sign);
        const aa = a.clone().add(perp).add(offset);
        const ab = a.clone().sub(perp).add(offset);
        const bb = mid.clone().add(perp).add(offset);
        const bc = mid.clone().sub(perp).add(offset);
        verts.push(...aa.toArray(), ...ab.toArray(), ...bb.toArray(),
          ...ab.toArray(), ...bc.toArray(), ...bb.toArray());
      }
    }
    if (!verts.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.computeVertexNormals();
    paint4(g, () => [color[0], color[1], color[2], alpha]);
    return g;
  }

  // ------------------------------------------------------------- species
  // bx/by/bz = body half-extents, color(x,y,z) = body vertex colour,
  // dorsal/anal = fan points [z,y], tailTris/tailColor, pec = pectoral fin.
  // school: 'tight' | 'loose' | null (wander), quota = default population.
  // shade = {bs, ks, belly, back} countershading, sheen = flank streak,
  // tailFade = tail-tip transparency, iris = eye colour.
  const SPECCFG = [
    { // 1. neon tetra — electric blue stripe, red rear, silver body
      bx: 0.32, by: 0.5, bz: 1.25, eyeR: 0.1, crispColor: true,
      color(x, y, z) {
        const u = z / 1.25, v = y / 0.5, w = Math.abs(x) / 0.32;
        if (w > 0.3 && u > -0.9 && u < 0.95 && Math.abs(v - 0.15) < 0.2) {
          return hsl(0.56 + 0.05 * Math.sin(u * 5.0), 0.95, 0.55); // iridescent stripe
        }
        if (w > 0.25 && u < 0.2 && u > -0.9 && v < -0.02 && v > -0.75) return [0.95, 0.16, 0.1];
        if (v < -0.55) return [0.88, 0.91, 0.96];
        return [0.6, 0.68, 0.78];
      },
      dorsal: [[0.45, 0.42], [-0.05, 0.75], [-0.55, 0.4]], dorsalColor: [0.72, 0.84, 0.95],
      anal: [[0.15, -0.4], [-0.25, -0.62], [-0.6, -0.35]], analColor: [0.72, 0.84, 0.95],
      tailTris: forkTail(1.0, 0.55),
      tailColor: (z) => (z < -0.45 ? [0.45, 0.68, 0.9] : [0.75, 0.82, 0.9]),
      tailFade: 0.5,
      pecLen: 0.4, pecColor: [0.7, 0.82, 0.95],
      iris: [0.75, 0.85, 0.95],
      rough: 0.3, metal: 0.35, sheen: 0.16,
      shade: { bs: 0.4, ks: 0.35 },
      school: 'tight', cruise: 5.5, tailF: 10, tailA: 0.5, turnF: 9, quota: 8, y0: 6, y1: 28,
    },
    { // 2. clownfish — crisp white bands rimmed in black
      bx: 0.42, by: 0.62, bz: 2.1, eyeR: 0.12, crispColor: true,
      color(x, y, z) {
        const u = z / 2.1;
        for (const c of [0.62, -0.05, -0.72]) {
          if (Math.abs(u - c) < 0.11) return [0.97, 0.97, 0.94]; // white band
        }
        return [1.0, 0.42, 0.06];
      },
      dorsal: [[0.7, 0.55], [0.0, 1.05], [-0.9, 0.5]], dorsalColor: [1.0, 0.52, 0.16],
      anal: [[0.35, -0.5], [-0.2, -0.9], [-0.75, -0.45]], analColor: [1.0, 0.52, 0.16],
      tailTris: forkTail(1.15, 0.7),
      tailColor: (z) => (z < -0.72 ? [0.96, 0.96, 0.93] : [1.0, 0.45, 0.08]),
      tailFade: 0.45,
      pecLen: 0.5, pecColor: [0.9, 0.9, 0.88],
      iris: [0.16, 0.13, 0.12],
      rough: 0.45, metal: 0.1, sheen: 0.1,
      shade: { bs: 0.35, ks: 0.2, back: [0.5, 0.2, 0.06] },
      school: 'loose', cruise: 3.0, tailF: 8, tailA: 0.45, turnF: 6, quota: 4, y0: 6, y1: 26,
    },
    { // 3. yellow tang — vivid yellow, golden back, pale belly
      bx: 0.3, by: 1.5, bz: 1.9, eyeR: 0.13,
      color(x, y, z) {
        const v = y / 1.5;
        if (v > 0.72) return [0.92, 0.72, 0.04];
        if (v < -0.6) return [1.0, 0.93, 0.5];
        return [1.0, 0.83, 0.06];
      },
      dorsal: [[0.95, 1.3], [0.0, 1.95], [-1.15, 1.25]],
      anal: [[0.65, -1.25], [-0.2, -1.9], [-1.05, -1.2]],
      tailTris: fanTail(1.05, 0.5),
      tailColor: (z) => (z < -0.75 ? [1.0, 0.94, 0.6] : [1.0, 0.85, 0.1]),
      tailFade: 0.55,
      pecLen: 0.45, pecColor: [1.0, 0.88, 0.3],
      iris: [0.85, 0.8, 0.55],
      rough: 0.4, metal: 0.12, sheen: 0.12,
      shade: { bs: 0.4, ks: 0.35, back: [0.3, 0.22, 0.02] },
      school: 'loose', cruise: 3.4, tailF: 7, tailA: 0.4, turnF: 5, quota: 4, y0: 5, y1: 27,
    },
    { // 4. blue tang — royal blue with black palette patch, yellow tail
      bx: 0.32, by: 1.35, bz: 2.05, eyeR: 0.13, crispColor: true,
      color(x, y, z) {
        const u = z / 2.05, v = y / 1.35;
        let base;
        if (v > 0.65) base = [0.16, 0.42, 1.0];
        else if (u < -0.6) base = [0.07, 0.2, 0.75];
        else base = [0.1, 0.3, 0.95];
        // soft-edged black patch over the rear half ("palette" marking)
        if (u < -0.05) {
          const d = Math.hypot((u + 0.42) * 1.25, v);
          const t = THREE.MathUtils.clamp((0.62 - d) * 2.2, 0, 1);
          if (t > 0) return mix(base, [0.04, 0.05, 0.1], t);
        }
        return base;
      },
      dorsal: [[0.9, 1.15], [0.0, 1.8], [-1.1, 1.1]], dorsalColor: [1.0, 0.82, 0.15],
      anal: [[0.6, -1.1], [-0.2, -1.75], [-1.0, -1.05]], analColor: [1.0, 0.82, 0.15],
      tailTris: fanTail(1.2, 0.55),
      tailColor: () => [1.0, 0.8, 0.08],
      tailFade: 0.5,
      pecLen: 0.45, pecColor: [0.95, 0.8, 0.25],
      iris: [0.9, 0.85, 0.6],
      rough: 0.35, metal: 0.2, sheen: 0.16,
      shade: { bs: 0.35, ks: 0.45 },
      school: 'loose', cruise: 3.8, tailF: 7.5, tailA: 0.42, turnF: 5.5, quota: 4, y0: 5, y1: 27,
    },
    { // 5. angelfish — tall disc, silver/gold, crisp stripes, long veils
      bx: 0.26, by: 1.5, bz: 1.5, eyeR: 0.12, crispColor: true,
      color(x, y, z) {
        const u = z / 1.5, v = y / 1.5;
        if (Math.abs(u + 0.55) < 0.085 || Math.abs(u - 0.05) < 0.075 || Math.abs(u - 0.6) < 0.085) return [0.16, 0.13, 0.18];
        if (v > 0.4) return mix([0.85, 0.87, 0.92], [1.0, 0.8, 0.4], Math.min(1, (v - 0.4) * 1.8));
        if (v < -0.5) return [0.95, 0.95, 0.97];
        return [0.82, 0.85, 0.9];
      },
      dorsal: [[0.7, 1.3], [-0.1, 3.8], [-1.3, 1.2]], dorsalColor: [0.92, 0.9, 0.85],
      anal: [[0.5, -1.25], [-0.15, -3.5], [-1.1, -1.15]], analColor: [0.92, 0.9, 0.85],
      tailTris: veilTail(1.5, 0.75, 0.12),
      tailColor: (z) => mix([0.85, 0.86, 0.9], [1.0, 0.9, 0.7], THREE.MathUtils.clamp(-z * 0.4, 0, 0.5)),
      tailFade: 0.45,
      pecLen: 0.8, pecColor: [0.92, 0.92, 0.94],
      iris: [0.9, 0.75, 0.5],
      rough: 0.28, metal: 0.45, sheen: 0.18,
      shade: { bs: 0.3, ks: 0.3 },
      school: null, cruise: 1.8, tailF: 5, tailA: 0.35, turnF: 2.5, quota: 3, y0: 7, y1: 27,
    },
    { // 6. guppy — iridescent body, huge flowing veil tail
      bx: 0.3, by: 0.42, bz: 0.95, eyeR: 0.09,
      color(x, y, z) {
        const u = z / 0.95, v = y / 0.42;
        return hsl(u * 0.45 - v * 0.2 + 0.55, 0.85, 0.55);
      },
      dorsal: [[0.25, 0.4], [-0.15, 0.62], [-0.5, 0.38]],
      tailTris: veilTail(2.2, 1.15, 0.12),
      tailColor: (z, y) => hsl(-z * 0.3 + y * 0.15 + 0.05, 0.9, 0.6),
      tailFade: 0.5,
      pecLen: 0.3, pecColor: [1.0, 0.78, 0.35],
      iris: [0.9, 0.85, 0.6],
      rough: 0.22, metal: 0.6, sheen: 0.2,
      shade: { bs: 0.3, ks: 0.25 },
      school: 'loose', cruise: 3.0, tailF: 9, tailA: 0.5, turnF: 7, quota: 6, y0: 5, y1: 28,
    },
    { // 7. koi — white with orange/black patches, flowing double tail
      bx: 0.85, by: 1.35, bz: 3.9, eyeR: 0.17,
      color(x, y, z) {
        const n = 0.62 * Math.sin(x * 1.15 + 1.3) * Math.sin(y * 1.35 + 0.7)
          + 0.55 * Math.sin(z * 0.95 + 2.1 + y * 0.35)
          + 0.3 * Math.sin((x * 0.7 + z) * 1.6 + 0.9);
        if (n > 0.5) return [1.0, 0.45, 0.08];      // orange patch
        if (n < -0.8) return [0.17, 0.14, 0.15];    // rare black patch
        return [0.97, 0.94, 0.88];                  // white
      },
      dorsal: [[1.2, 1.2], [0.0, 1.75], [-1.4, 1.15]], dorsalColor: [0.25, 0.2, 0.2],
      anal: [[0.9, -1.15], [0.0, -1.6], [-0.9, -1.1]], analColor: [0.98, 0.78, 0.55],
      tailTris: doubleTail(2.9, 1.15),
      tailColor: (z, y) => (Math.sin(z * 2.2 + y * 2.7) > 0 ? [1.0, 0.5, 0.12] : [0.97, 0.94, 0.88]),
      tailFade: 0.5,
      pecLen: 0.9, pecColor: [1.0, 0.68, 0.4],
      iris: [0.95, 0.8, 0.4],
      rough: 0.4, metal: 0.18, sheen: 0.14,
      shade: { bs: 0.35, ks: 0.3 },
      school: null, cruise: 2.2, tailF: 4.5, tailA: 0.35, turnF: 2.5, quota: 4, y0: 4, y1: 24,
    },
    { // 8. cory catfish — bottom dweller, speckled, keeps clear of the sand
      bx: 0.62, by: 0.55, bz: 1.15, eyeR: 0.09,
      color(x, y, z) {
        const v = y / 0.55;
        if (Math.sin(x * 11) * Math.sin(y * 9 + 2) * Math.sin(z * 10 + 1) > 0.55) return [0.4, 0.32, 0.24];
        if (v < -0.4) return [0.9, 0.86, 0.76];
        return [0.72, 0.6, 0.42];
      },
      dorsal: [[0.3, 0.5], [-0.1, 0.95], [-0.5, 0.45]],
      tailTris: fanTail(0.7, 0.45),
      tailColor: () => [0.6, 0.5, 0.35],
      tailFade: 0.45,
      pecLen: 0.4, pecColor: [0.75, 0.65, 0.5],
      iris: [0.8, 0.75, 0.6],
      rough: 0.7, metal: 0.05, sheen: 0.06,
      shade: { bs: 0.45, ks: 0.35 },
      school: 'loose', cruise: 2.2, tailF: 8, tailA: 0.45, turnF: 5, quota: 3, y0: 2.2, y1: 3.6,
      barbels: true,
    },
  ];

  // Build one shared template per species: merged body geometry + tail pivot
  // + mirrored pectoral fins. Individuals are clones (shared geo/material).
  function makeSpecies(cfg) {
    // --- opaque body: shaded sphere + detailed eyes
    const body = new THREE.SphereGeometry(1, cfg.crispColor ? 96 : 48, cfg.crispColor ? 64 : 36).toNonIndexed();
    scaleBody(body, cfg.bx, cfg.by, cfg.bz);
    paint(body, cfg.color);
    scaleTexture(body, cfg);
    countershade(body, cfg.by, cfg.shade);
    sheenStreak(body, cfg.sheen !== undefined ? cfg.sheen : 0.1);
    const parts = [body, ...buildEyes(cfg)];
    addBodyDetails(parts, cfg);
    if (cfg.barbels) { // cory catfish: two whisker cones from the snout
      for (const s of [-1, 1]) {
        const b = new THREE.ConeGeometry(0.05, 0.55, 4).toNonIndexed();
        b.rotateX(2.2); // point forward + down
        b.translate(s * 0.22, -cfg.by * 0.55, cfg.bz * 0.92);
        paint(b, () => [0.5, 0.42, 0.3]);
        parts.push(b);
      }
    }

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: cfg.rough,
      metalness: cfg.metal,
      side: THREE.DoubleSide,
    });
    // translucent fins: vertex alpha, no depth write so they blend cleanly
    const finMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: Math.min(0.9, cfg.rough + 0.15),
      metalness: cfg.metal * 0.5,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
    });
    const geos = [];
    const finThickness = Math.max(0.018, cfg.bz * 0.012);

    const bodyGeo = mergeParts(parts);
    geos.push(bodyGeo);
    const root = new THREE.Group();
    const bodyMesh = new THREE.Mesh(bodyGeo, mat);
    bodyMesh.name = 'body';
    root.add(bodyMesh);

    // --- dorsal + anal fins on one translucent mesh (they yaw with the body)
    const finParts = [];
    if (cfg.dorsal) {
      const pts = curveFin(fanTris(cfg.dorsal), 0.12);
      const solidPts = curveFin(subdivideTris(fanTris(cfg.dorsal), 5), 0.12);
      const d = trisGeo(finSolidTris(solidPts, finThickness));
      paintFin(d, cfg.dorsalColor || cfg.color, cfg.dorsal, 0.55);
      finParts.push(d);
      const dc = cfg.dorsalColor || cfg.color(0, 0, 0);
      const rays = finRays(pts, rayColor(dc), Math.max(0.012, cfg.bz * 0.012), 0.82, finThickness * 0.5 + 0.008);
      if (rays) finParts.push(rays);
    }
    if (cfg.anal) {
      const pts = curveFin(fanTris(cfg.anal), 0.12);
      const solidPts = curveFin(subdivideTris(fanTris(cfg.anal), 5), 0.12);
      const a = trisGeo(finSolidTris(solidPts, finThickness));
      paintFin(a, cfg.analColor || cfg.color, cfg.anal, 0.55);
      finParts.push(a);
      const ac = cfg.analColor || cfg.color(0, 0, 0);
      const rays = finRays(pts, rayColor(ac), Math.max(0.012, cfg.bz * 0.012), 0.82, finThickness * 0.5 + 0.008);
      if (rays) finParts.push(rays);
    }
    if (finParts.length) {
      const fg = mergeParts(finParts);
      geos.push(fg);
      const fm = new THREE.Mesh(fg, finMat);
      fm.name = 'fins';
      root.add(fm);
    }

    if (cfg.tailTris) { // tail on its own pivot so it can yaw
      const tailTris = curveFin(cfg.tailTris, 0.16);
      const solidTailTris = curveFin(subdivideTris(cfg.tailTris, 5), 0.16);
      const tg = trisGeo(finSolidTris(solidTailTris, finThickness));
      tg.computeBoundingBox();
      const L = Math.max(0.001, -tg.boundingBox.min.z);
      const fade = cfg.tailFade !== undefined ? cfg.tailFade : 0.5;
      paint4(tg, (x, y, z) => {
        const c = cfg.tailColor(z, y);
        const a = THREE.MathUtils.clamp(1 - (fade * -z) / L, 0.5, 1);
        return [c[0], c[1], c[2], a];
      });
      const tailParts = [tg];
      const rays = finRays(tailTris, rayColor(cfg.tailColor(-L * 0.55, 0)), Math.max(0.010, cfg.bz * 0.010), 0.78, finThickness * 0.5 + 0.008);
      if (rays) tailParts.push(rays);
      const tailGeo = mergeParts(tailParts);
      geos.push(tailGeo);
      const pivot = new THREE.Group();
      pivot.name = 'tail';
      pivot.position.z = -cfg.bz * 0.8; // root tucked inside the body taper
      pivot.add(new THREE.Mesh(tailGeo, finMat));
      root.add(pivot);
    }

    if (cfg.pecLen) { // pectoral fins: mirrored pair sharing one geometry
      const pTris = curveFin(pecTris(cfg.pecLen), 0.06);
      const solidPTris = curveFin(subdivideTris(pecTris(cfg.pecLen), 4), 0.06);
      const pg = trisGeo(finSolidTris(solidPTris, finThickness));
      paint4(pg, (x, y, z) => {
        const d = Math.min(1, Math.hypot(x, z) / cfg.pecLen);
        return [cfg.pecColor[0], cfg.pecColor[1], cfg.pecColor[2],
          THREE.MathUtils.clamp(1 - 0.35 * d, 0.55, 1)];
      });
      const rays = finRays(pTris, rayColor(cfg.pecColor), Math.max(0.008, cfg.pecLen * 0.020), 0.75, finThickness * 0.5 + 0.008);
      const pecGeo = rays ? mergeParts([pg, rays]) : pg;
      geos.push(pecGeo);
      const pecR = new THREE.Mesh(pecGeo, finMat);
      pecR.name = 'pecR';
      pecR.position.set(cfg.bx * 0.75, -cfg.by * 0.1, cfg.bz * 0.2);
      const pecL = new THREE.Mesh(pecGeo, finMat);
      pecL.name = 'pecL';
      pecL.scale.x = -1;
      pecL.position.set(-cfg.bx * 0.75, -cfg.by * 0.1, cfg.bz * 0.2);
      root.add(pecR, pecL);
    }

    return { cfg, root, mat, finMat, geos };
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
      fins: root.getObjectByName('fins'),
      tail: root.getObjectByName('tail'),
      pecL: root.getObjectByName('pecL'),
      pecR: root.getObjectByName('pecR'),
      pos: new THREE.Vector3(
        rand(SWIM.x0 + 2, SWIM.x1 - 2),
        rand(Math.max(cfg.y0, SAND_CLEAR + 0.5), cfg.y1 - 0.5),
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
    // orient with clamped pitch so nobody spawns lying at a weird angle
    dummy.position.copy(f.pos);
    tmpB.copy(f.vel).normalize();
    tmpB.y = THREE.MathUtils.clamp(tmpB.y, -PITCH_LIM, PITCH_LIM);
    dummy.lookAt(tmpA.copy(f.pos).add(tmpB));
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
    const ymLo = Math.max(ym, 0.5); // firmer floor margin for bottom dwellers
    if (pos.y > cfg.y1 - ym) acc.y -= k * (pos.y - (cfg.y1 - ym));
    else if (pos.y < cfg.y0 + ymLo) acc.y += k * (cfg.y0 + ymLo - pos.y);

    // integrate with per-fish speed limits
    clampLen(acc, 16);
    vel.addScaledVector(acc, dt);
    // clamp the vertical component so fish glide gracefully instead of
    // nose-diving / rocketing at odd diagonal angles
    const vyMax = f.cruise * 0.55;
    if (vel.y > vyMax) vel.y = vyMax;
    else if (vel.y < -vyMax) vel.y = -vyMax;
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
    // keep every fish clear of the sand mounds (they peak at ≈1.03)
    const floorY = Math.max(SAND_CLEAR, cfg.y0 - 0.45);
    pos.y = THREE.MathUtils.clamp(pos.y, floorY, cfg.y1 + 1.5);

    // render transform: gentle bob, smooth orientation with clamped pitch
    // and zero roll — fish never lie at odd diagonal angles
    const bob = Math.sin(t * f.bobF + f.bobPhase) * 0.14;
    f.root.position.set(pos.x, pos.y + bob, pos.z);
    tmpB.copy(vel);
    if (tmpB.lengthSq() < 1e-8) tmpB.set(0, 0, 1);
    tmpB.normalize();
    tmpB.y = THREE.MathUtils.clamp(tmpB.y, -PITCH_LIM, PITCH_LIM);
    dummy.position.copy(f.root.position);
    dummy.up.set(0, 1, 0);
    dummy.lookAt(tmpC.copy(f.root.position).add(tmpB));
    f.root.quaternion.slerp(dummy.quaternion, 1 - Math.exp(-5 * dt));

    const spd = Math.min(1.6, Math.max(0.35, s / f.cruise));
    const sw = Math.sin(t * f.tailF + f.phase);
    if (f.tail) f.tail.rotation.y = sw * cfg.tailA * spd;       // tail yaw
    if (f.body) f.body.rotation.y = -sw * cfg.tailA * spd * 0.3; // opposite body yaw
    if (f.fins) f.fins.rotation.y = f.body ? f.body.rotation.y : 0;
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
      sp.finMat.dispose();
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