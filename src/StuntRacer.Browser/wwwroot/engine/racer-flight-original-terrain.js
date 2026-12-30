import { clamp, mix, random } from './math.js';

const { abs, atan2, ceil, cos, floor, hypot, max, min, PI, sin } = Math;
const sides = [-1, 1];
const between = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t)];
const length = (a, b) => hypot(b[0] - a[0], b[1] - a[1]);

// The native terrain is level. Change the cover, not the elevation, from
// the scale of a drainage basin down to the wheel tracks in a cut field.
function groundFinish(GE, assets, weather, heading) {
  const m = new GE.MeshStandardMaterial({ roughness: .94, vertexColors: true, map: assets?.grass ?? weather });
  m.customProgramCacheKey = () => 'flight-inlet';
  m.onBeforeCompile = shader => {
    shader.uniforms.inletBands = { value: weather };
    shader.uniforms.mowingAxis = { value: new GE.Vector2(cos(heading), -sin(heading)) };
    shader.vertexShader = `varying vec2 vInlet;\n${shader.vertexShader}`.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vInlet = vec2(position.x, -position.z);
    `);
    shader.fragmentShader = `varying vec2 vInlet;
      uniform sampler2D inletBands;
      uniform vec2 mowingAxis;
      ${shader.fragmentShader}`.replace('#include <map_fragment>', '')
      .replace('#include <logdepthbuf_fragment>', `
        #include <logdepthbuf_fragment>
        #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
          // The native water is just 8 mm above the base. At grazing
          // angles give it a fraction of a pixel of depth priority.
          float bias = min(.00012, .035 * fwidth(gl_FragDepth));
          if (vMapUv.y < -1.5) gl_FragDepth = min(.99999, gl_FragDepth + bias);
        #endif
      `)
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 p = vInlet;
        vec4 basin = texture2D(inletBands, mat2(.84, .54, -.54, .84) * p / 8427.);
        vec4 stand = texture2D(inletBands, mat2(.57, -.82, .82, .57) * p / 1137. + .13 * basin.gb);
        vec4 scrub = texture2D(inletBands, p / 172. + .12 * stand.rb, -.56);
        vec4 grit = texture2D(inletBands, mat2(.96, .28, -.28, .96) * p / 34.7 + .07 * scrub.gr, -.65);
        float footprint = length(fwidth(p));
        float closeUp = 1. - smoothstep(.14, 1.82, footprint);
        float dry = .33 * basin.r + .32 * basin.g + .18 * stand.r + .17 * scrub.g;
        vec3 pasture = mix(vec3(.027, .075, .046), vec3(.107, .167, .057), smoothstep(.22, .65, dry));
        pasture = mix(pasture, vec3(.182, .166, .072), smoothstep(.55, .86, dry + .087 * stand.b));
        float brush = smoothstep(.53, .68, .33 * basin.b + .32 * stand.g + .22 * scrub.r + .13 * grit.g);
        pasture = mix(pasture, vec3(.026, .071, .034), brush * .78);
        float swath = dot(p, mowingAxis) / 14. + .107 * stand.a;
        float cut = (1. - smoothstep(.23, .69, fwidth(swath))) * (1. - smoothstep(1420., 3360., length(p)));
        pasture *= 1. + .078 * cut * sin(6.283 * swath);

        float row = vMapUv.x * (26. + 68. * diffuseColor.r) + .33 * stand.b + .12 * scrub.a;
        float rows = 1. - smoothstep(.21, .62, fwidth(row));
        float pair = abs(abs(fract(row / 7.) - .5) - .061);
        float tram = (1. - smoothstep(.005, .036, pair)) * (1. - smoothstep(.18, .82, fwidth(row)));
        float harvest = 1. + rows * .096 * sin(6.283 * row) - .23 * tram;
        harvest += .058 * sin(1.57 * row) * (1. - smoothstep(.65, 2.4, fwidth(row)));
        vec2 rim = min(vMapUv, 1. - vMapUv);
        float edge = min(rim.x, rim.y);
        float verge = smoothstep(0., .12 + .22 * scrub.b, edge) * (.54 + .32 * stand.g);
        float hedge = smoothstep(.0, .018, edge) * (1. - smoothstep(.018, .071, edge));
        vec3 cover = mix(pasture, diffuseColor.rgb * harvest, verge);
        cover = mix(cover, vec3(.024, .057, .027), hedge * smoothstep(.41, .79, stand.b) * .56);
        cover *= .66 + dot(vec4(stand.ba, scrub.gb), vec4(.15, .12, .23, .18))
          + dot(grit.gb - .5, vec2(.34, .21));
        vec3 blades = texture2D(map, mat2(.13, -.09, .09, .13) * p + .12 * grit.bg, -.4).rgb;
        diffuseColor.rgb = cover * mix(vec3(1.), clamp(blades * vec3(3.9, 3.74, 14.5), .38, 1.65), .75 * closeUp);
      `);
  };
  return m;
}

// Native X / Z throughout planning. Reflect only at the two buffer writers.
function sheet(GE, group, name, material, y, order, islets = []) {
  const xyz = [], colors = [], uv = [], index = [], ink = new GE.Color();
  function point([x, z], color, u = x, v = z, alpha = 1, height = y) {
    ink.setHex(color);
    colors.push(ink.r, ink.g, ink.b);
    if (material.transparent) colors.push(alpha);
    uv.push(u, v);
    for (const p of islets)
      if (x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ && p.hit(x, z, 0)) height += p.minY;
    return xyz.push(x, height, -z) / 3 - 1;
  }
  function triangle(a, b, c) {
    const i = a * 3, j = b * 3, k = c * 3;
    const up = (xyz[j + 2] - xyz[i + 2]) * (xyz[k] - xyz[i]) - (xyz[j] - xyz[i]) * (xyz[k + 2] - xyz[i + 2]);
    if (up > 0) index.push(a, b, c);
    else if (up < 0) index.push(a, c, b);
  }
  function join(a, b, c, d) {
    triangle(a, b, c);
    triangle(a, c, d);
  }
  function quad(a, b, c, d, color, field = false) {
    if (field) join(point(a, color, 0, 0), point(b, color, 1, 0), point(c, color, 1, 1), point(d, color, 0, 1));
    else join(point(a, color), point(b, color), point(c, color), point(d, color));
  }
  return {
    point, join, quad, triangle,
    finish() {
      if (!index.length) return;
      const g = new GE.BufferGeometry();
      g.setAttribute('position', new GE.Float32BufferAttribute(xyz, 3));
      g.setAttribute('color', new GE.Float32BufferAttribute(colors, material.transparent ? 4 : 3));
      g.setAttribute('uv', new GE.Float32BufferAttribute(uv, 2));
      g.setIndex(index);
      g.computeVertexNormals();
      const node = new GE.Mesh(g, material);
      node.name = `Flight / ${name}`;
      node.receiveShadow = true;
      node.renderOrder = order;
      group.add(node);
    },
  };
}

function plain(base, islets) {
  // Cover even the difference between two signed native position extrema
  // plus the far plane. Avoid projecting a single continent-sized triangle.
  const axis = [0];
  for (let step = 2048; step <= 2097152; step *= 2) for (let i = 0; i < 2; i++) {
    const n = axis.at(-1) + step;
    axis.push(n);
    axis.unshift(-n);
  }
  for (let j = 0; j < axis.length; j++) for (let i = 0; i < axis.length; i++) {
    const k = base.point([axis[i], axis[j]], 0xffffff, 0, -2);
    if (i && j) base.join(k - axis.length - 1, k - axis.length, k, k - 1);
  }
  for (const { mesh } of islets) {
    const rim = mesh.vertices.map(({ x, y, z }) => base.point([x, z], 0xffffff, 0, -1, 1, y));
    for (const { vertices } of mesh.faces) base.triangle(...vertices.map(i => rim[i]));
  }
}

// Beyond the roadside parcels the tenure is coarser. Share a continuous
// bend across boundaries, but let each farm divide its own frontage.
function hinterland(plan, belt, hedgerow) {
  const rng = random(83117), centers = [];
  const harvest = [0x83804b, 0x999456, 0x816f45, 0x987f4e, 0xac985d];
  const grazing = [0x557646, 0x657542, 0x72834a, 0x496537, 0x3c6043];
  for (const s of plan.strips) {
    const p = [s.centerX, s.centerZ];
    if (!centers.some(q => length(p, q) < 7900)) centers.push(p);
  }
  const bridge = plan.objects.find(p => p.id === 48);
  if (bridge) centers.push([bridge.minX, bridge.maxZ]);
  let count = 0;
  for (const [index, [x, z]] of centers.slice(0, 6).entries()) {
    const radius = index ? 6400 : 9600, heading = .28 + rng() * 1.22;
    const c = cos(heading), s = sin(heading);
    const at = (u, v) => {
      const a = u + 160 * sin(.0011 * v) + 76 * sin(.0016 * u + .0022 * v);
      const b = v + 133 * sin(.0018 * u - .00084 * v) + 37 * cos(.0034 * u + .0013 * v);
      return [x + c * a + s * b, z - s * a + c * b];
    };
    for (let v = -radius; v < radius;) {
      const next = v + 158 + 298 * rng();
      let u = -radius - rng() * 315, a = at(u, v), d = at(u, next);
      while (u < radius && count < 4650) {
        const end = u + 178 + 415 * rng(), b = at(end, v), e = at(end, next);
        const p = between(between(a, b, .5), between(d, e, .5), .5);
        const r = max(length(a, p), length(b, p), length(d, p), length(e, p));
        const cover = .52 * cos(u * .0011 + v * .0012) + .31 * sin(v * .0016 - u * .0027);
        const fringe = (length(p, [x, z]) / radius - .61) * 2.1;
        if (rng() > max(fringe, .11 + .24 * cover) && !plan.isReserved(...p, r)) {
          const tint = cover + .57 * rng() > .47 ? harvest : grazing;
          const points = [a, b, e, d].map(q => between(q, p, .017));
          if (rng() > .58) points.push(points.shift());
          belt.quad(...points, tint[floor(rng() * tint.length)], true);
          if ((count + index) % 3 === 0) hedgerow(points[0], points[1], 18);
          count++;
        }
        u = end; a = b; d = e;
      }
      v = next;
    }
  }
  return count;
}

// Cells overlap, including partial collinear runs. Split at changes in
// coverage before probing both sides of each open interval of the union.
function exposedEdges({ water, islets, isWater }) {
  const edges = [], shore = [];
  for (const { vertices } of water.concat(islets.map(p => p.mesh))) {
    let a = vertices.at(-1);
    for (const b of vertices) {
      const dx = b.x - a.x, dz = b.z - a.z, span = hypot(dx, dz);
      if (span > .01) edges.push({ x: a.x, z: a.z, dx, dz, span, cuts: [0, 1],
        x0: min(a.x, b.x), x1: max(a.x, b.x), z0: min(a.z, b.z), z1: max(a.z, b.z) });
      a = b;
    }
  }
  edges.sort((a, b) => a.x0 - b.x0);
  const seen = new Set(), joints = new Map();
  const key = (x, z) => `${Math.round(x * 100)},${Math.round(z * 100)}`;
  for (const [i, a] of edges.entries()) {
    for (let j = i + 1; j < edges.length && edges[j].x0 <= a.x1; j++) {
      const b = edges[j];
      if (b.z0 > a.z1 || a.z0 > b.z1) continue;
      const x = b.x - a.x, z = b.z - a.z;
      const det = a.dx * b.dz - a.dz * b.dx;
      const u = x * b.dz - z * b.dx, v = x * a.dz - z * a.dx;
      if (abs(det) > 1e-6) {
        const t = u / det, s = v / det;
        if (t >= 0 && t <= 1 && s >= 0 && s <= 1) {
          a.cuts.push(t);
          b.cuts.push(s);
        }
      } else if (abs(v) < 1e-6) {
        const along = (e, x, z) => clamp((x * e.dx + z * e.dz) / (e.span * e.span), 0, 1);
        a.cuts.push(along(a, x, z), along(a, x + b.dx, z + b.dz));
        b.cuts.push(along(b, -x, -z), along(b, a.dx - x, a.dz - z));
      }
    }
    const nx = -a.dz / a.span, nz = a.dx / a.span;
    a.cuts.sort((s, t) => s - t);
    for (let j = 1; j < a.cuts.length; j++) {
      const lo = a.cuts[j - 1], hi = a.cuts[j], span = (hi - lo) * a.span;
      if (span < .05) continue;
      const x = a.x + (lo + hi) * .5 * a.dx, z = a.z + (lo + hi) * .5 * a.dz;
      const wet = isWater(x + nx * .02, z + nz * .02);
      if (wet === isWater(x - nx * .02, z - nz * .02)) continue;
      const id = key(x, z);
      if (seen.has(id)) continue;
      seen.add(id);
      const edge = { x, z, span, nx: wet ? -nx : nx, nz: wet ? -nz : nz };
      edge.ends = sides.map(side => {
        const u = x + side * edge.nz * span / 2, v = z - side * edge.nx * span / 2;
        const id = key(u, v);
        if (!joints.has(id)) joints.set(id, { x: u, z: v, nx: 0, nz: 0, span });
        const p = joints.get(id);
        p.nx += edge.nx; p.nz += edge.nz;
        p.span = min(p.span, span);
        return p;
      });
      shore.push(edge);
    }
  }
  return shore;
}

function strand(plan, coast, free, rng) {
  const bands = [[-1, 0x19767d, 0], [-.46, 0x368f8b, .32], [-.11, 0x73b1a4, .57],
    [-.042, 0xe3f3da, .83], [0, 0x555d4b, .89], [.16, 0x907b5a, .91],
    [.37, 0xcfb884, .92], [.66, 0xa59b67, .75], [1, 0x64794b, 0]];
  const distant = [bands[0], bands[2], bands[4], bands[6], bands[8]];
  const edges = exposedEdges(plan), banks = [], stones = [];
  const crossings = plan.access.approaches.map(({ end }) => [end[0], end[2]]);
  for (const { x, z, nx, nz, span, ends } of edges) {
    let range = hypot(x, z);
    const start = [ends[0].x, ends[0].z], end = [ends[1].x, ends[1].z];
    for (const p of plan.strips) range = min(range, distance([p.centerX, p.centerZ], start, end));
    for (const p of crossings) range = min(range, distance(p, start, end));
    const section = range > 7800 ? distant : bands;
    const step = clamp(range / 58, 26, 8800), n = min(170, ceil(span / step));
    for (let i = 0; i <= n; i++) {
      // Share both sides of the join. Short spits narrow the beach rather
      // than leaving a gap or stretching a miter across the inlet.
      const t = (i / n - .5) * span, joint = i === 0 ? ends[0] : i === n ? ends[1] : null;
      const a = joint?.x ?? x + nz * t, b = joint?.z ?? z - nx * t;
      const scale = joint ? min(1, joint.span / 110) / max(1, hypot(joint.nx, joint.nz)) : 1;
      const dx = (joint?.nx ?? nx) * scale, dz = (joint?.nz ?? nz) * scale;
      const swell = .56 * sin(.009 * a - .0061 * b) + .26 * cos(.013 * a + .039 * b) + .48 * (joint ? .5 : rng());
      let dry = 44 + 36 * swell, wet = 96 + 67 * swell;
      if (plan.isWater(a + dx * dry, b + dz * dry)) dry *= .17;
      if (!plan.isWater(a - dx * wet, b - dz * wet)) wet *= .17;
      for (const [j, [f, tint, opacity]] of section.entries()) {
        const d = (f < 0 ? wet : dry) * f, px = a + dx * d, pz = b + dz * d;
        const clear = f < 0 ? plan.isWater(px, pz) : !f || !plan.isReserved(px, pz);
        const wash = section[j] === bands[3] ? .43 + .39 * sin(.087 * a + .034 * b) : 1;
        const k = coast.point([px, pz], tint, px / 31, pz / 31, clear ? opacity * wash : 0);
        if (i && j) coast.join(k - section.length - 1, k - section.length, k, k - 1);
      }
      if (step > 210 || joint) continue;
      const headland = crossings.some(p => hypot(a - p[0], b - p[1]) < 2350);
      const at = (d, u) => [a + nx * d + nz * u, b + nz * d - nx * u];
      banks.push({ x: a, z: b, nx, nz, dry, swell, span: span / n });
      if (!headland) continue;
      if (swell < .26) for (let j = 0; j < 6 && stones.length < 500; j++) {
        const r = 1.8 + 5 * rng(), p = at(r + 1 + rng() * 14, (rng() - .5) * 39);
        if (free(p, r)) stones.push([p[0], 0, p[1], r, r * .49, r * .72,
          rng() * PI, rng() < .5 ? 0x827963 : 0x5c5c53]);
      }
    }
  }
  return { shoreEdges: edges.length, stones, banks };
}

function instances(GE, group, name, geometry, material, items) {
  const mesh = new GE.InstancedMesh(geometry, material, items.length);
  const matrix = new GE.Matrix4(), scale = new GE.Vector3(), tint = new GE.Color();
  mesh.name = `Flight / ${name}`;
  mesh.receiveShadow = true;
  for (const [i, [x, y, z, w, h, d, angle, color]] of items.entries()) {
    matrix.makeRotationY(angle).scale(scale.set(w, h, d)).setPosition(x, y, -z);
    mesh.setMatrixAt(i, matrix);
    mesh.setColorAt(i, tint.setHex(color));
  }
  mesh.computeBoundingSphere();
  group.add(mesh);
  return mesh;
}

function pitchedRoof(GE) {
  const g = new GE.BufferGeometry();
  g.setAttribute('position', new GE.Float32BufferAttribute([
    -.5, 0, .5, .5, 0, .5, .5, 0, -.5, -.5, 0, -.5, -.41, 1, 0, .41, 1, 0,
  ], 3));
  g.setIndex([0, 1, 4, 1, 5, 4, 1, 2, 5, 2, 3, 5, 3, 4, 5, 3, 0, 4]);
  g.computeVertexNormals();
  return g;
}

// Outdoor's shadow camera follows the aircraft. Use the same daylight
// direction beyond it, projecting the walls, overhang and ridge together.
function yardShadow(shade, at, w, d, h, ridge) {
  const points = [];
  function project(u, v, y) {
    const [x, z] = at(u, v);
    points.push([x + .72 * y, z + .50667 * y]);
  }
  for (const s of sides) {
    for (const t of sides) {
      project(w * .5 * s, d * .5 * t, 0);
      project((w * .5 + .7) * s, (d * .5 + .7) * t, h);
    }
    if (ridge) project(w * .41 * s, 0, h + ridge);
  }
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const hull = [];
  for (const side of sides) {
    const first = hull.length;
    for (const p of points) {
      while (hull.length >= first + 2) {
        const a = hull.at(-2), b = hull.at(-1);
        if ((b[0] - a[0]) * (p[1] - a[1]) > (b[1] - a[1]) * (p[0] - a[0])) break;
        hull.pop();
      }
      hull.push(p);
    }
    hull.pop();
    if (side < 0) points.reverse();
  }
  const ids = hull.map(p => shade.point(p, 0x152226, 0, 0, .62));
  for (let j = 2; j < ids.length; j++) shade.triangle(ids[0], ids[j - 1], ids[j]);
}

// Three tilted sprays and a crown cap for both shallow and top-down views.
function canopy(GE) {
  const xyz = [], normals = [], uv = [], color = [], index = [];
  for (let j = 0; j < 4; j++) {
    const a = j * 2.12, cap = j === 3;
    for (const v of sides) for (const u of sides) {
      const w = u * (cap ? .81 : .86 - .14 * v), d = v * (cap ? .81 : .23);
      const x = cos(a) * w - sin(a) * d, z = sin(a) * w + cos(a) * d;
      const y = cap ? .71 + .17 * v + .1 * u : .58 + .38 * v + .04 * u;
      xyz.push(x, y, z);
      normals.push(x * .49, y + .13, z * .49);
      uv.push((u + 1) / 2, (v + 1) / 2);
      const gain = .54 + .89 * y;
      color.push(gain, gain, gain);
    }
    const k = j * 4;
    index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
  }
  const g = new GE.BufferGeometry();
  g.setAttribute('position', new GE.Float32BufferAttribute(xyz, 3));
  g.setAttribute('normal', new GE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new GE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new GE.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  return g;
}

function nearest(p, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  return clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
}

function distance(p, a, b) {
  const t = nearest(p, a, b);
  return hypot(p[0] - mix(a[0], b[0], t), p[1] - mix(a[1], b[1], t));
}

function corridors({ world, objects, strips }) {
  const start = world.runwayStart ?? { x: 0, z: 0 }, origin = [start.x, start.z];
  const routes = [];
  // OriginalWorldBuilder emits a horizontal and a vertical quad for each
  // line. Recover the centre of the long, level ones, not the vertical fins
  // or the short lettering and paint strokes at an airport.
  for (const { mesh, minY, maxY } of objects) {
    if (maxY - minY > 1) continue;
    for (const face of mesh.faces) {
      if (face.vertices.length !== 4) continue;
      const [p, q, r, s] = face.vertices.map(i => mesh.vertices[i]);
      if (p.y !== q.y || q.y !== r.y || r.y !== s.y) continue;
      const a = [(p.x + q.x) / 2, (p.z + q.z) / 2], b = [(r.x + s.x) / 2, (r.z + s.z) / 2];
      if (length(a, b) >= 550) routes.push({ a, b });
    }
  }
  for (const strip of strips) {
    const { centerX: x, centerZ: z, heading, length: span } = strip;
    if (routes.some(({ a, b }) => distance([x, z], a, b) < 1700)) continue;
    const at = t => [x + 590 * cos(heading) + t * sin(heading), z - 590 * sin(heading) + t * cos(heading)];
    routes.push({ a: at(-span * .86), b: at(span * .79) });
  }
  for (const route of routes) {
    route.range = distance(origin, route.a, route.b);
    route.airfield = strips.some(s => distance([s.centerX, s.centerZ], route.a, route.b) < 2300);
  }
  return routes.sort((a, b) => a.range - b.range).slice(0, 72);
}

// Tie the landside neighborhood to the nearest native arterial. Its main
// street skirts the tower site, with smaller streets returning to it.
function townFrontage({ world, objects }, routes, roads, yards) {
  const origin = world.runwayStart;
  if (!origin || !routes.length) return;
  const tower = objects.find(o => (o.id === 102 || o.id === 103) &&
    hypot(o.minX - origin.x, o.minZ - origin.z) < 2400);
  if (!tower) return;
  const x = (tower.minX + tower.maxX) * .5, z = (tower.minZ + tower.maxZ) * .5;
  const c = cos(world.runwayHeading), s = sin(world.runwayHeading);
  const side = (x - origin.x) * c - (z - origin.z) * s < 0 ? 1 : -1;
  const unit = clamp((tower.maxX - tower.minX) * 1.2, 110, 190);
  const at = (u, v) => [x + unit * (side * u * c + v * s), z + unit * (v * c - side * u * s)];
  const inlet = at(-7, -2);
  const { a, b } = routes.reduce((best, r) => distance(inlet, r.a, r.b) < distance(inlet, best.a, best.b) ? r : best);
  const main = [between(a, b, nearest(inlet, a, b)), at(-4, -1.76), at(-2, -1.07),
    at(.4, -1.33), at(1.96, -.97), at(2.45, .68)];
  const loop = [main[1], at(-4.1, -3.4), at(-2.2, -4), at(.1, -3.6), main[3]];
  for (const path of [main, loop]) for (let i = 1; i < path.length; i++) {
    const p = path[i - 1], q = path[i];
    roads.push([p, q, path === main ? 10.7 : 7.8]);
    yards.push([p, q, -side, path === main && i === 3]);
    if (i < 4) yards.push([p, q, side, path === loop && i === 1]);
  }
  roads.push([main[2], loop[2], 7.6]);
}

function district(plan, fields, paving, lanes, shade, rng) {
  const roads = [], network = [], pending = [], yards = [], candidates = [], stock = [], gables = [], used = new Map();
  const hedges = [], copses = [], gardens = [];
  const crops = [0x879451, 0x58743c, 0xa49656, 0x728a48, 0x5c7541, 0x41653d, 0xb59958, 0x706845];
  const roofs = [0x865444, 0x566570, 0xaa6444, 0x5b564f, 0x818078];
  const plaster = [0xc2b7a3, 0xd5c6b7, 0xabafa4, 0xe0d4bc, 0xb5977c];
  const pick = list => list[floor(rng() * list.length)];
  const cell = (x, z) => x * 65536 + z;
  let parcels = 0, streets = 0, sites = 0;

  // Set aside the complete road network before placing the first shed or
  // tree. The largest local query is a 48 m roadside lot.
  function reserve(a, b, radius, road = false) {
    const steps = max(1, ceil(length(a, b) / 100)), plot = { a, b, radius, road };
    if (road) network.push(plot);
    const margin = radius + 48 + length(a, b) / (2 * steps);
    for (let n = 0; n < steps; n++) {
      const [x, z] = between(a, b, (n + .5) / steps);
      for (let i = floor((x - margin) / 128); i <= floor((x + margin) / 128); i++)
        for (let j = floor((z - margin) / 128); j <= floor((z + margin) / 128); j++) {
          const key = cell(i, j);
          if (!used.has(key)) used.set(key, []);
          const list = used.get(key);
          if (list.at(-1) !== plot) list.push(plot);
        }
    }
  }
  const local = ([x, z]) => used.get(cell(floor(x / 128), floor(z / 128)));
  function free(p, r) {
    if (plan.isReserved(...p, r)) return false;
    return !local(p)?.some(({ a, b, radius }) => distance(p, a, b) < r + radius);
  }
  function pave(a, b, w) {
    const span = length(a, b), r = w / 2;
    const c = (b[0] - a[0]) / span, s = (b[1] - a[1]) / span;
    const at = (t, u) => [a[0] + t * c - u * s, a[1] + t * s + u * c];
    const stripe = (t, u, k, l, color) => lanes.quad(at(t, k), at(u, k), at(u, l), at(t, l), color);
    reserve(a, b, r + 2, true);
    stripe(-1, span + 1, -r - 1.7, r + 1.7, 0xaa9d78);
    stripe(-1, span + 1, -r, r, w > 6 ? 0x5b6061 : 0x917c58);
    if (w > 10) {
      for (const k of [-r + .44, r - .69]) stripe(0, span, k, k + .25, 0xd8d4b9);
      for (let j = 5; j < span - 7; j += 23) stripe(j, j + 7, -.17, .17, 0xf1d18a);
    }
    streets += span;
  }
  function survey(a, b, w) {
    const span = length(a, b), n = ceil(span / 38);
    let start = null;
    for (let i = 0; i <= n; i++) {
      if (i < n && !plan.isReserved(...between(a, b, (i + .5) / n), span / (2 * n) + w)) {
        start ??= i;
      } else if (start !== null) {
        const p = between(a, b, start / n), q = between(a, b, i / n);
        if (w > 11 && length(p, q) >= 320) pave(p, q, w);
        else if (length(p, q) >= 40) pending.push([p, q, w]);
        start = null;
      }
    }
  }

  function joins(a, b) {
    const steps = ceil(length(a, b) / 7);
    for (let k = 0; k <= steps; k++) {
      const p = between(a, b, k / steps);
      if (local(p)?.some(l => l.road && distance(p, l.a, l.b) < l.radius)) return true;
    }
    return false;
  }

  // Rejoin clipped frontage roads to another dry street, not across the
  // obstacle which cut the original line. Leave a turning head if boxed in.
  function connect(road, p, from) {
    if (local(p)?.some(other => other !== road && other.road && distance(p, other.a, other.b) < other.radius + 1)) return true;
    const i = floor(p[0] / 128), j = floor(p[1] / 128), nearby = new Set();
    for (let x = i - 2; x <= i + 2; x++) for (let z = j - 2; z <= j + 2; z++)
      for (const other of used.get(cell(x, z)) ?? []) if (other !== road && other.road) nearby.add(other);
    let best = road ? 260 : 370, target;
    for (const { a, b } of nearby) {
      const q = between(a, b, nearest(p, a, b)), gap = length(p, q);
      if (gap >= best) continue;
      const ahead = ((p[0] - from[0]) * (q[0] - p[0]) + (p[1] - from[1]) * (q[1] - p[1])) / (length(p, from) * gap);
      const score = gap * (1.48 - .48 * ahead);
      if (ahead < -.25 || score >= best) continue;
      const n = ceil(gap / 38);
      let dry = true;
      for (let k = 0; k < n; k++) if (plan.isReserved(...between(p, q, (k + .5) / n), gap / (2 * n) + 7)) {
        dry = false;
        break;
      }
      if (dry) { target = q; best = score; }
    }
    if (target) {
      pave(p, target, 7);
      return true;
    }
    if (!road) return false;
    const r = road.radius + 4;
    if (plan.isReserved(...p, r)) return;
    const k = paving.point(p, 0x606160);
    for (let n = 0; n < 10; n++) {
      const angle = n * PI / 5;
      paving.point([p[0] + r * cos(angle), p[1] + r * sin(angle)], 0x828170);
    }
    for (let n = 0; n < 10; n++) paving.triangle(k, k + n + 1, k + (n + 1) % 10 + 1);
    reserve(p, p, r);
  }

  // Walk out through the gate on its existing bearing. Only this first
  // short length can cross its own setback; even here, check the full width
  // against the water, intersecting runways and every other airport plot.
  function access(start, heading, owner, coast = false) {
    const route = [start];
    function step(a, bearing, span, except) {
      const b = [a[0] + span * cos(bearing), a[1] + span * sin(bearing)];
      const steps = ceil(span / 18);
      for (let i = 0; i < steps; i++)
        if (plan.isReserved(...between(a, b, (i + .5) / steps), span / (2 * steps) + 10, except)) return;
      if (!plan.isReserved(...b, 14)) return b;
    }
    const exit = step(start, heading, 62, owner);
    if (!exit) return;
    route.push(exit);
    for (let i = 0; i < (coast ? 10 : 6); i++) {
      const p = route.at(-1);
      if (connect(null, p, route.at(-2))) break;
      const bend = .38 * sin(.006 * p[0] + .008 * p[1]);
      let q;
      for (const turn of [bend, -.57, .57, -1.16, 1.16]) {
        q = step(p, heading + turn, 126 + 26 * cos(i));
        if (q) { heading += turn; break; }
      }
      if (!q || route.some(a => length(q, a) < 80)) break;
      route.push(q);
    }
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1], b = route[i];
      pave(a, b, coast && i === 1 ? 14.5 : 10.6);
      if (i === 1) continue;
      for (const side of sides) {
        if (i % 3 || side > 0) yards.unshift([a, b, side, !coast && side < 0 && i === 2]);
        else hedges.push([a, b, 19]);
      }
    }
  }

  // Long native roads form the spine of an asymmetric fan of smaller
  // lanes. Successive frontages have independent widths and staggered ends;
  // a field, a service plot and its shelterbelt all use the same four stakes.
  const routes = corridors(plan);
  townFrontage(plan, routes, roads, yards);
  for (const { a, b, range, airfield } of routes) {
    const span = length(a, b), c = (b[0] - a[0]) / span, s = (b[1] - a[1]) / span;
    const at = (t, d) => [a[0] + c * t - s * d, a[1] + s * t + c * d];
    roads.push([a, b, 15]);
    for (const side of sides) {
      let front = t => at(t, 0), depth = 0;
      const count = range < 650 ? 7 : range < 3000 ? 4 : airfield ? 3 : 1;
      for (let j = 0; j < count; j++) {
        const width = (112 + j * 24) * (.93 + rng() * .85), reach = depth + width;
        const phase = rng() * PI * 2, taper = min(span * .095, width * (.21 + .29 * rng()));
        const back = t => at(t, side * (reach + width *
          (.24 * sin(t * .004 + phase) + .13 * cos(t * .0083 - phase))));
        const streetFront = j < 2 || j % 3 === 0, urban = range < 2300 || airfield;
        let t = 0, p = front(0), q = back(taper);
        while (t < span - 1) {
          const end = min(span, t + 102 + rng() * (streetFront && urban ? 129 : 284));
          const r = front(end), u = back(end + taper * (1 - 2 * end / span));
          const center = between(between(p, r, .5), between(q, u, .5), .5);
          const rad = max(...[p, q, r, u].map(v => length(v, center)));
          const service = streetFront && urban && rng() < .71 + .31 * cos(t / 278 - phase);
          if (end - t > 42 && !plan.isReserved(...center, rad) && rng() > .16) {
            let plot = [p, r, u, q].map(v => between(v, center, clamp(13 / rad, .045, .22)));
            if (rng() < .48) plot = [plot[1], plot[2], plot[3], plot[0]];
            fields.quad(...plot, service ? 0x778052 : pick(crops), true);
            if (rng() < .43 && urban) candidates.push([...plot[2], 15]);
            parcels++;
          } else if (urban && !service) copses.push([center, clamp(rad * .65, 34, 106)]);
          if (service) {
            const works = rng() < (j === 1 ? .14 : .42);
            yards.push([p, r, side, works]);
            if (j === 1 && range < 3000 && !works) yards.push([p, r, -side, false]);
          }
          if (j && streetFront) roads.push([p, r, 8.6]);
          if (t && rng() < (service ? .66 : .24)) roads.push([p, q, service ? 7.6 : 4.5]);
          else if (urban && rng() < .54) hedges.push([p, q, 13 + rng() * 10]);
          if (urban && !streetFront && rng() < .69) hedges.push([p, r, 12 + rng() * 14]);
          t = end; p = r; q = u;
        }
        front = back;
        depth = reach;
      }
    }
  }
  // Grow out from complete arterial sections. A branch that can't be
  // reached on dry land gets neither asphalt nor a stranded row of houses.
  for (const road of roads) survey(...road);
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < pending.length; i++) {
      if (!pending[i]) continue;
      const [a, b, w] = pending[i];
      if (joins(a, b) || pass === 2 && w > 6 && (connect(null, a, b) || connect(null, b, a))) {
        pave(a, b, w);
        pending[i] = null;
      }
    }
    pending.reverse();
  }
  for (const approach of plan.access.approaches) {
    const last = approach.route.at(-1);
    if (last) access([last.x, last.z], last.a, approach, true);
  }
  for (const [object, { gate }] of plan.access.courts) access(gate, 0, object);
  for (const { surface, plot, at } of plan.fields) if (plot) {
    const u = plot.side * (surface.width / 2 + 239);
    access(at(u, plot.along), (plot.side < 0 ? PI : 0) - surface.heading, surface);
  }
  for (const road of network.slice()) if (road.radius > 5) {
    connect(road, road.a, road.b);
    connect(road, road.b, road.a);
  }

  // An isolated village needs its own connected street, not a causeway
  // across the shipping channel. Fit the whole loop on surveyed ground.
  for (const { minX, maxX, minZ, maxZ } of plan.islets) {
    const x = (minX + maxX) / 2, z = (minZ + maxZ) / 2;
    const r = min(maxX - minX, maxZ - minZ) * .26;
    if (r < 300 || plan.isReserved(x, z, r + 60)) continue;
    const loop = Array.from({ length: 10 }, (_, i) => {
      const a = i * PI / 5;
      return [x + r * .89 * sin(a), z + r * (.46 * cos(a) + .15 * sin(a) + .08 * cos(3 * a))];
    });
    for (const [i, a] of loop.entries()) {
      const b = loop[(i + 1) % loop.length];
      pave(a, b, 9);
      if (i % 4) yards.push([a, b, 1, i === 6]);
    }
    pave(loop[2], loop[8], 7);
    yards.push([loop[2], loop[8], 1, false]);
  }

  for (const [a, b, side, works] of yards) {
    if (stock.length > 6400) break;
    const span = length(a, b), c = (b[0] - a[0]) / span, s = (b[1] - a[1]) / span;
    const angle = atan2(s, c);
    for (let t = 10; t < span; ) {
      const w = works ? 22 + 16 * rng() : 13 + 9 * rng(), d = w * ((works ? .55 : .64) + rng() * .26);
      const h = works ? 7 + rng() * 5 : 4.5 + rng() * 3 + (rng() < .37 ? 3.4 : 0);
      t += w + 5 + rng() * (works ? 15 : 7);
      if (t >= span - 4) break;
      const set = d + (works ? 22 : 16) + rng() * 7, u = t - w * .5;
      const at = (x, z) => [a[0] + c * (u + x) - s * (set + z) * side, a[1] + s * (u + x) + c * (set + z) * side];
      const center = at(0, 0), radius = hypot(w, d) / 2 + 2;
      const curb = at(-w * .42 + 2.25, -set);
      if (!local(curb)?.some(lane => lane.road && distance(curb, lane.a, lane.b) < 1)) continue;
      if (!free(center, radius) || !free(at(0, -d * .62), radius) ||
          plan.isReserved(...at(0, -set * .35), hypot(w * .65, set * .65) + 5)) continue;
      reserve(center, center, radius);
      gardens.push([at(0, -set + 5), at(0, d * .58), w * .64]);
      const box = (x, y, z, width, height, depth, color) => {
        const [px, pz] = at(x, z);
        stock.push([px, y, pz, width, height, depth, angle, color]);
      };
      const pad = (x, z, width, depth, color) =>
        paving.quad(at(x, z), at(x + width, z), at(x + width, z + depth), at(x, z + depth), color);
      if (!works) pad(-w * .63, -set + 4.3, w * 1.26, set + d * .59 - 4.3, pick([0x767f52, 0x81875b, 0x60734b]));
      pad(-w * .59, -d, w * 1.18, d * 1.63, works ? 0x999790 : 0x918b7a);
      pad(-w * .42, 2.5 - set, 4.5, set - d, 0xb9b3a4);
      yardShadow(shade, at, w, d, h, works ? 0 : d * .22);
      box(0, h / 2, 0, w, h, d, works ? 0xadaba1 : pick(plaster));
      box(0, h * .63, 0, w + .09, h * .25, d + .11, 0x425459);
      if (works) {
        box(0, h, 0, w + 1.2, .65, d + 1.24, 0xbbc1be);
        for (const x of [-.3, .0, .3]) box(x * w, h + .48, 0, 1.7, .46, d * .77, 0x788c93);
        for (let i = 0; i < 5; i++)
          pad(w * .49 - i * 3.4, -d * .97, .24, 5.5, 0xf0e5b3);
      } else {
        gables.push([center[0], h, center[1], w + 1.5, d * .22, d + 1.4, angle, pick(roofs)]);
        if (h > 7.6) box(0, h - 5.45, 0, w + .1, 1.3, d + .12, 0x516266);
        if (rng() < .48) box(-w * .2, 1.47, -d * .7, 5.4, 2.94, d * .48, 0xa49d88);
        if (rng() < .37) box(w * .31, h + d * .16, -d * .17, 1.6, d * .36, 1.5, 0x9b7964);
        candidates.push([...at(w * .55, d + 10), 11 + rng() * 8]);
        if (rng() > .38) candidates.push([...at(-w * .46, d + 16), 9 + rng() * 7]);
      }
      sites++;
    }
  }
  for (const lot of gardens) reserve(...lot);
  return { free, network, candidates, hedges, copses, stock, gables, parcels, sites, streets };
}

// Give each airport and each bank its own planting budget. Long native
// shorelines otherwise exhaust a global limit before the far bank is seen.
function woodland(plan, town, banks) {
  const rng = random(59397), cells = new Map(), zones = [], stems = new Set();
  const { free } = town;
  const strips = plan.strips.map(s => ({ ...s, c: cos(s.heading), s: sin(s.heading) }));
  // Beyond the clear 480 m runout, leave room under a three-degree glide
  // path for the spread of a full nursery crown, not just its central stem.
  function heightLimit(x, z, h) {
    for (const strip of strips) {
      const dx = x - strip.centerX, dz = z - strip.centerZ;
      if (abs(dx * strip.c - dz * strip.s) > strip.width / 2 + 75) continue;
      h = min(h, .032 * (abs(dx * strip.s + dz * strip.c) - strip.length / 2 - 40));
    }
    return h;
  }
  function zone(x, z, radius, limit) {
    zones.push({ x, z, radius, limit, trees: 0, scrub: 0, specimens: 0 });
  }
  for (const { surface: { centerX: x, centerZ: z } } of plan.fields) {
    if (zones.some(p => hypot(p.x - x, p.z - z) < 3800)) continue;
    if (zones.length === 6) break;
    if (zones.length) zone(x, z, 3400, 4200);
    else zone(x, z, 5200, 26000);
  }
  for (const { end: [x, , z], id } of plan.access.approaches.slice(0, 8)) {
    const major = id === 48 || id === 49;
    zone(x, z, major ? 3450 : 2100, major ? 8800 : 1900);
  }
  function region(x, z) {
    let closest, range = Infinity;
    for (const p of zones) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < p.radius * p.radius && d < range) { closest = p; range = d; }
    }
    return closest;
  }
  function cell(x, z) {
    const i = floor(x / 1200), j = floor(z / 1200), key = i * 65536 + j;
    if (!cells.has(key)) cells.set(key, { x: (i + .5) * 1200, z: (j + .5) * 1200,
      trees: [], detail: [], brush: [], grass: [] });
    return cells.get(key);
  }
  function plant([x, z], height, slender = false, specimen = false) {
    const p = region(x, z);
    if (!p || p.trees >= p.limit) return;
    const key = floor(x / 8) * 65536 + floor(z / 8);
    if (stems.has(key)) return;
    const detailed = specimen && p.specimens < min(128, p.limit / 85);
    const width = slender ? .16 + .085 * rng() : .44 + .23 * rng();
    const h = heightLimit(x, z, min(40, height)), w = h * width;
    if (h <= 0 || !free([x, z], detailed ? h : 1.19 * w)) return;
    const batch = cell(x, z), pine = !slender && rng() < .29;
    if (detailed) {
      batch.detail.push({ x, z, h, pine });
      p.specimens++;
    } else batch.trees.push({ x, z, h, w, pine });
    stems.add(key);
    p.trees++;
  }
  function scrub([x, z], h) {
    const p = region(x, z);
    if (!p || p.scrub >= p.limit * .49) return;
    const w = h * (.94 + .48 * rng());
    if (!free([x, z], 1.19 * w)) return;
    cell(x, z).brush.push([x, -.15 * h, z, w, h, w * .77, rng() * PI, rng() < .55 ? 0xb2cf88 : 0x8bbb9c]);
    p.scrub++;
  }
  function wood([x, z], radius, count, angle) {
    const area = region(x, z);
    if (!area || area.trees >= area.limit || plan.isWater(x, z)) return;
    const c = cos(angle), s = sin(angle), rise = 22 + 11 * rng();
    for (let i = 0; i < count; i++) {
      const a = rng() * 2 * PI, r = Math.sqrt(rng()), u = radius * r * cos(a), v = radius * r * sin(a) * .61;
      const p = [x + u * c - v * s, z + u * s + v * c];
      if (r > .76 && i % 3 === 0) scrub(p, 3.4 + 5.2 * rng());
      else plant(p, rise * (1.23 - .54 * r + .36 * rng()));
    }
  }

  for (const field of plan.fields) {
    const { surface: { width, length }, at, plot } = field;
    for (const side of sides) {
      // Only mown turf belongs inside the runway setback. Keep it behind
      // the lights, between thresholds and clear of the actual taxi links.
      for (let v = 29 - length / 2; v < length / 2 - 29; v += 9 + 17 * rng()) {
        const u = side * (width / 2 + 8 + 5 * rng()), dry = rng() < .33;
        if (field.taxiLink(side, v) || !field.free(u, v, 5)) continue;
        for (let i = 0; i < 12; i++) {
          const t = v + 6 * rng() - 3, [x, z] = at(u + 4 * rng() - 2, t);
          if (field.taxiLink(side, t)) continue;
          const w = .88 + 1.07 * rng();
          cell(x, z).grass.push([x, 0, z, w, .35 + .38 * rng(), w, PI * rng(), dry ? 0xffebc4 : 0xcdeaaa]);
        }
      }
      // Shelterbelts break at the terminal, then resume on its land side.
      for (let v = -length / 2 - 235; v < length / 2 + 235; v += 9 + rng() * 7) {
        const court = plot?.side === side && abs(v - plot.along) < plot.half + 24;
        const edge = width / 2 + (court ? 273 : 87);
        const size = 22 + 7 * cos(.012 * v) + 4 * sin(.026 * v + side);
        for (let i = 0; i < 4; i++) {
          const u = edge + 16 + i * 19 + rng() * 23, p = at(side * u, v + rng() * 15);
          if (i === 3 && size < 22) continue;
          plant(p, size * (.76 + rng() * .53), i === 0 && !court, i === 1 && rng() < .21);
        }
        scrub(at(side * (edge + 8 + rng() * 12), v), 4 + 3 * rng());
      }
    }
  }
  for (const [object] of plan.access.courts) for (const side of sides) {
    for (let t = -43; t < 70; t += 12) {
      const x = side < 0 ? object.minX - 43 : object.maxX + 43;
      plant([x, (object.minZ + object.maxZ) / 2 + t], 17 + 10 * rng(), false, true);
    }
  }
  for (const [x, z, h] of town.candidates) plant([x, z], h);

  // Riparian succession: low scrub above the strand, broad trees behind
  // it, then a second, irregular line of larger woods on the higher bank.
  for (const { x, z, nx, nz, span, dry, swell } of banks) {
    const area = region(x, z);
    if (!area || area.trees >= area.limit * .67) continue;
    const at = (d, u) => [x + nx * d + nz * u, z + nz * d - nx * u];
    const depth = 81 + 39 * sin(.008 * z - .007 * x) + 33 * swell;
    for (let i = 0; i < min(52, span * .49); i++) {
      const u = (rng() - .5) * span, f = rng();
      if (i % 4 === 0) scrub(at(dry * .57 + f * 27, u), 3 + 5 * rng());
      else plant(at(14 + dry * .76 + f * depth, u), 14 + 13 * f + 12 * rng(), false, i === 1);
    }
    if (rng() < .31) wood(at(dry + depth + rng() * 206, 0), 71 + rng() * 97, 62, atan2(-nx, nz));
  }

  // Follow real field stakes and road shoulders, rather than a second
  // planting grid. Vary the species by run instead of by individual stem.
  function row(a, b, h, offset) {
    const span = length(a, b), narrow = rng() < .38;
    const dx = (a[1] - b[1]) / span, dz = (b[0] - a[0]) / span;
    for (let t = 6; t < span - 4; t += 7 + 9 * rng()) {
      const [x, z] = between(a, b, t / span);
      const p = region(x, z);
      if (!p || p.trees > p.limit * .86) continue;
      const d = offset + rng() * 5 - 2.5, q = [x + dx * d, z + dz * d];
      if (rng() < .83) plant(q, h * (.72 + .55 * rng()), narrow);
      if (rng() < .47) scrub(q, 3.4 + 4.3 * rng());
    }
  }
  for (const { a, b, radius } of town.network) {
    if (rng() < .52) row(a, b, 16 + 10 * rng(), (rng() < .5 ? 1 : -1) * (radius + 17));
  }
  for (const [a, b, h] of town.hedges) row(a, b, h, 0);
  for (const [p, r] of town.copses) wood(p, r, 47, rng() * PI);
  for (const p of zones) {
    // Overlap elongated stands to form larger connected woodland with
    // clearings between the fingers. Bias the first tier toward the town.
    for (let i = 0; i < p.limit / 32 && p.trees < p.limit; i++) {
      const a = 2 * PI * rng(), distance = p.radius * (.07 + .9 * rng());
      const x = p.x + distance * cos(a), z = p.z + distance * sin(a);
      const angle = 1.8 * sin(x * .0011 + z * .00074), r = 56 + 128 * rng();
      wood([x, z], r, ceil(r * .65), angle);
      wood([x + cos(angle) * r, z + sin(angle) * r], r * .71, ceil(r * .42), angle + .5);
    }
  }
  // Keep silhouettes beyond the last detailed stands. A small shared
  // fringe per district follows the neighbouring bank and scattered farms.
  for (const p of zones) {
    if (p.limit < 8000) continue;
    const trees = [], reach = p.radius + 4300;
    function outcrop(x, z, angle) {
      if (region(x, z) || !free([x, z], 28)) return;
      for (let i = -5; i <= 5; i++) {
        const a = x + cos(angle) * i * 17 + rng() * 27, b = z + sin(angle) * i * 17 + rng() * 27;
        const h = heightLimit(a, b, 23 + 15 * rng()), w = .68 * h;
        if (h > 0 && free([a, b], 1.19 * w)) trees.push({ x: a, z: b, h, w, pine: i % 4 === 0 });
      }
    }
    for (const { x, z, nx, nz, dry } of banks) {
      if (trees.length > 980) break;
      if (hypot(x - p.x, z - p.z) < reach && rng() < .46)
        outcrop(x + nx * (dry + 44), z + nz * (dry + 44), atan2(-nx, nz));
    }
    for (let i = 0; i < 254 && trees.length < 1770; i++) {
      const a = 2 * PI * rng(), d = p.radius + 4200 * rng();
      outcrop(p.x + d * cos(a), p.z + d * sin(a), a + rng());
    }
    if (trees.length) cells.set(p, { x: p.x, z: p.z, trees, detail: [], brush: [], grass: [], reach });
  }

  // The island woods sit a full channel away from either landing. Retain
  // their profile through the middle distance in one crown/stem pair each.
  for (const island of plan.islets.slice(0, 8)) {
    const x = (island.minX + island.maxX) / 2, z = (island.minZ + island.maxZ) / 2;
    const trees = [], center = [x, z], rim = island.mesh.vertices.map(p => [p.x, p.z]);
    const depth = min(island.maxX - island.minX, island.maxZ - island.minZ);
    for (const [i, a] of rim.entries()) {
      const b = rim[(i + 1) % rim.length], span = length(a, b);
      for (let t = 4; t < span && trees.length < 1800; t += 11 + rng() * 8) {
        const p = between(a, b, t / span);
        const run = 3 + 2 * sin(.008 * p[0] - .013 * p[1]) + 1.6 * cos(.011 * p[0] + .006 * p[1]);
        for (let j = 0; j < run; j++) {
          const inset = min(.73, (26 + 17 * j + rng() * 61) / max(1, length(p, center)));
          const [a, b] = between(p, center, inset);
          const h = heightLimit(a, b, (depth < 600 ? 11 : 21) + 14 * rng() + j * 1.4), w = h * .63;
          if (h > 0 && free([a, b], 1.19 * w)) trees.push({ x: a, z: b, h, w, pine: j % 3 === 1 });
        }
      }
    }
    if (trees.length) cells.set(island, { x, z, trees, detail: [], brush: [], grass: [], reach: 5400 });
  }
  return cells;
}

function shelterbelts(GE, group, assets, cells, m, shapes) {
  const rng = random(6131), stands = [];
  const tints = [0x9ed6d3, 0xeff7ab, 0xb8e8b3, 0x97cfb7, 0xd5e7bf, 0xf6d789];
  let nursery;
  const trunk = new GE.CylinderGeometry(.48, 1, 1, 3, 1, true).translate(0, .5, 0);
  const color = new GE.Float32BufferAttribute(trunk.attributes.position.count * 3, 3);
  for (let i = 0; i < color.count; i++) {
    const gain = .63 + .37 * trunk.attributes.position.getY(i);
    color.setXYZ(i, gain, gain, gain);
  }
  trunk.setAttribute('color', color);
  const crown = canopy(GE), shade = new GE.PlaneGeometry(2, 2).rotateX(-PI / 2);
  const turf = GE.sward(false);
  shapes.add(crown); shapes.add(trunk); shapes.add(shade); shapes.add(turf.geometry);
  // Sward normals point up on both sides of a blade. DoubleSide would
  // invert them on the backs of the fans, leaving black bars at low angles.
  const front = Array.from(turf.geometry.index.array);
  turf.geometry.setIndex([...front, ...front.reverse()]);
  m.grass = new GE.MeshStandardMaterial({ map: turf.map, vertexColors: true,
    color: new GE.Color(2.22, 1.56, 3.2), alphaTest: .24, alphaToCoverage: true, roughness: .95 });
  m.grass.userData.noShadow = true;
  // A stable, spatially mixed prefix makes whole-tree LOD changes cheap;
  // neither a quality switch nor a flight through a cell rewrites matrices.
  function shuffle(items) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = floor(rng() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }
  for (const { x, z, trees, detail, brush, grass, reach } of cells.values()) {
    const stand = { x, z, reach, count: 0, nursery: [] };
    stands.push(stand);
    const leaves = [], stems = [], shadows = [];
    if (detail.length && assets?.wood && assets.leaves) {
      nursery ??= GE.nursery(false, assets.wood, assets.leaves);
      const { plant, trunks, branches, crowns } = nursery(detail.length);
      for (const { x, z, h, pine } of detail) {
        plant(x, -.1, -z, h, h * (pine ? .57 : .36), h * (pine ? .02 : .027), pine);
        shadows.push([x + .42 * h, .012, z + .3 * h, .78 * h, 1, .64 * h, .613, 0x162019]);
      }
      for (const mesh of [trunks, branches, crowns]) {
        mesh.name = 'Flight / airport pines';
        mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        stand.nursery.push(mesh);
        group.add(mesh);
      }
      stand.count = detail.length;
    } else for (const t of detail) trees.push({ ...t, w: t.h * .51 });
    for (const { x, z, h, w, pine } of shuffle(trees)) {
      const yaw = rng() * PI, split = pine ? .36 : 0;
      leaves.push([x, h * split, z, w, h * (1 - split), w * .9, yaw, tints[floor(rng() * tints.length)]]);
      stems.push([x, 0, z, h * .024, h * .72, h * .024, yaw, assets?.wood ? 0xf6e5c9 : 0x59402b]);
      if (!reach) shadows.push([x + .42 * h, .012, z + .3 * h, .38 * h + .74 * w, 1, w * 1.14, .613, 0x122119]);
    }
    if (leaves.length) {
      stand.canopies = instances(GE, group, 'bay canopies', crown, assets?.leaves ?? m.solid, leaves);
      stand.trunks = instances(GE, group, 'grove trunks', trunk, assets?.wood ?? m.solid, stems);
    }
    if (shadows.length) stand.shade = instances(GE, group, 'grove shade', shade, m.canopyShade, shadows);
    if (brush.length) stand.brush = instances(GE, group, 'low hedges', crown, assets?.leaves ?? m.solid, shuffle(brush));
    if (grass.length) stand.grass = instances(GE, group, 'mown verges', turf.geometry, m.grass, shuffle(grass));
  }

  let trees = 0, shrubs = 0, tufts = 0;
  function thin(mesh, amount) {
    if (!mesh) return 0;
    mesh.count = Math.round(mesh.instanceMatrix.count * amount);
    mesh.visible = mesh.count > 0;
    return mesh.count;
  }
  function update(high, x, z) {
    trees = shrubs = tufts = 0;
    for (const stand of stands) {
      const d = max(0, hypot(x - stand.x, z - stand.z) - (stand.reach ?? 740)) * (high ? 1 : 1.22);
      const cover = clamp(1.28 - d / 4660, 0, high ? 1 : .73);
      const close = d < 2300;
      for (const mesh of stand.nursery) mesh.visible = close;
      if (close) trees += stand.count;
      trees += thin(stand.canopies, cover);
      thin(stand.trunks, cover);
      if (stand.shade) {
        const n = stand.shade.instanceMatrix.count - stand.count;
        stand.shade.count = close ? stand.count + Math.round(n * min(cover, (2300 - d) / 820)) : 0;
        stand.shade.visible = stand.shade.count > 0;
      }
      shrubs += thin(stand.brush, clamp((2210 - d) / 1140, 0, high ? 1 : .63));
      tufts += thin(stand.grass, clamp((470 - d) / 320, 0, high ? 1 : .64));
    }
  }
  return { update, diagnostics: () => ({ trees, shrubs, tufts }) };
}

export function buildOriginalTerrain(GE, plan, assets) {
  const group = new GE.Group(), rng = random(91173), weather = GE.makeWeather(3289, 2);
  group.name = 'Flight / original terrain';
  const m = {
    turf: groundFinish(GE, assets, weather, plan.world.runwayHeading ?? 0),
    asphalt: new GE.MeshStandardMaterial({ roughness: .87, vertexColors: true, depthWrite: false }),
    strand: new GE.MeshStandardMaterial({ vertexColors: true, transparent: true, depthWrite: false,
      roughness: .86, map: assets?.gravel ?? null }),
    solid: new GE.MeshStandardMaterial({ roughness: .81, flatShading: true }),
    canopyShade: new GE.MeshBasicMaterial({ depthWrite: false, transparent: true, opacity: .43,
      alphaMap: assets?.leaves?.alphaMap ?? null }),
    shade: new GE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }),
  };
  const shapes = new Set();
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    group.traverse(node => {
      if (node.isInstancedMesh) node.dispose();
      if (node.geometry) shapes.add(node.geometry);
    });
    group.clear();
    for (const shape of shapes) shape.dispose();
    m.grass?.map.dispose();
    for (const material of Object.values(m)) material.dispose();
    weather.dispose();
  }
  try {
    if (assets?.concrete) GE.applyOutdoorGround(m.asphalt, assets, 'asphalt');
    // Paint the land first, below the original .008 m water and .025 m
    // runway. Only the translucent wash is drawn over the native water.
    const base = sheet(GE, group, 'tidal plain', m.turf, 0, -6);
    const belt = sheet(GE, group, 'outer farmland', m.turf, .001, -5);
    const fields = sheet(GE, group, 'field margins', m.turf, .002, -4);
    const paving = sheet(GE, group, 'service courts', m.asphalt, .004, -3, plan.islets);
    const lanes = sheet(GE, group, 'feeder roads', m.asphalt, .006, -2, plan.islets);
    const coast = sheet(GE, group, 'wrack and shoals', m.strand, .013, -1, plan.islets);
    const shade = sheet(GE, group, 'roof shadows', m.shade, .011, 0, plan.islets);
    plain(base, plan.islets);
    const town = district(plan, fields, paving, lanes, shade, rng);
    const { free, stock, gables, parcels, sites, streets } = town;
    const distant = hinterland(plan, belt, (...edge) => town.hedges.push(edge));
    const { shoreEdges, stones, banks } = strand(plan, coast, free, rng);
    const cells = woodland(plan, town, banks);
    for (const layer of [base, belt, fields, paving, lanes, coast, shade]) layer.finish();
    if (stock.length) instances(GE, group, 'roadside yards', new GE.BoxGeometry(), m.solid, stock);
    if (gables.length) instances(GE, group, 'village roofs', pitchedRoof(GE), m.solid, gables);
    if (stones.length) instances(GE, group, 'tidal rubble', new GE.SphereGeometry(1, 5, 3), m.solid, stones);
    const groves = shelterbelts(GE, group, assets, cells, m, shapes);
    return {
      group, dispose,
      setQuality(high, x = plan.world.runwayStart?.x ?? 0, z = plan.world.runwayStart?.z ?? 0) {
        if (disposed) return;
        groves.update(high, x, z);
      },
      diagnostics() {
        return { shoreEdges, parcels: parcels + distant, serviceLots: sites, roadMetres: Math.round(streets),
          ...(disposed ? { trees: 0, shrubs: 0, tufts: 0 } : groves.diagnostics()),
          batches: group.children.filter(mesh => mesh.visible).length };
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
