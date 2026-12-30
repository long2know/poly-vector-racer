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
        vec3 pasture = mix(vec3(.042, .078, .035), vec3(.139, .161, .066), smoothstep(.19, .65, dry));
        pasture = mix(pasture, vec3(.231, .174, .081), smoothstep(.49, .83, dry + .087 * stand.b));
        float brush = smoothstep(.53, .68, .33 * basin.b + .32 * stand.g + .22 * scrub.r + .13 * grit.g);
        pasture = mix(pasture, vec3(.032, .052, .027), brush * .69);
        float swath = dot(p, mowingAxis) / 14. + .107 * stand.a;
        float cut = (1. - smoothstep(.23, .69, fwidth(swath))) * (1. - smoothstep(1420., 3360., length(p)));
        pasture *= 1. + .078 * cut * sin(6.283 * swath);

        float row = vMapUv.x * (26. + 68. * diffuseColor.r) + .11 * stand.b;
        float rows = 1. - smoothstep(.21, .62, fwidth(row));
        float pair = abs(abs(fract(row / 7.) - .5) - .061);
        float tram = (1. - smoothstep(.005, .036, pair)) * (1. - smoothstep(.18, .82, fwidth(row)));
        float harvest = 1. + rows * .153 * sin(6.283 * row) - .31 * tram;
        harvest += .104 * sin(1.57 * row) * (1. - smoothstep(.65, 2.4, fwidth(row)));
        vec2 rim = min(vMapUv, 1. - vMapUv);
        float edge = min(rim.x, rim.y) + .017 * (scrub.b - .5);
        float verge = smoothstep(.0, .032, edge);
        float hedgerow = (1. - smoothstep(.0, .027, abs(edge - .008))) * smoothstep(.36, .78, stand.b);
        vec3 cover = mix(pasture, diffuseColor.rgb * harvest, verge);
        cover = mix(cover, vec3(.029, .064, .027), .72 * hedgerow);
        cover *= .66 + dot(vec4(stand.ba, scrub.gb), vec4(.15, .12, .23, .18))
          + dot(grit.gb - .5, vec2(.34, .21));
        vec3 blades = texture2D(map, mat2(.13, -.09, .09, .13) * p + .12 * grit.bg, -.4).rgb;
        diffuseColor.rgb = cover * mix(vec3(1.), clamp(blades * vec3(3.9, 3.74, 14.5), .38, 1.65), .75 * closeUp);
      `);
  };
  return m;
}

// Native X / Z throughout planning. Reflect only at the two buffer writers.
function sheet(GE, group, name, material, y, order) {
  const xyz = [], colors = [], uv = [], index = [], ink = new GE.Color();
  function point([x, z], color, u = x, v = z, alpha = 1) {
    ink.setHex(color);
    colors.push(ink.r, ink.g, ink.b);
    if (material.transparent) colors.push(alpha);
    uv.push(u, v);
    return xyz.push(x, y, -z) / 3 - 1;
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

function plain(base) {
  // Cover even the difference between two signed native position extrema
  // plus the far plane. Avoid projecting a single continent-sized triangle.
  const axis = [0];
  for (let step = 2048; step <= 2097152; step *= 2) for (let i = 0; i < 2; i++) {
    const n = axis.at(-1) + step;
    axis.push(n);
    axis.unshift(-n);
  }
  for (let j = 0; j < axis.length; j++) for (let i = 0; i < axis.length; i++) {
    const k = base.point([axis[i], axis[j]], 0xffffff, 0, -1);
    if (i && j) base.join(k - axis.length - 1, k - axis.length, k, k - 1);
  }
}

// Beyond the roadside parcels the tenure is coarser. Share a continuous
// bend across boundaries, but let each farm divide its own frontage.
function hinterland(plan, belt) {
  const rng = random(83117), centers = [];
  const harvest = [0x88844e, 0x999456, 0x837449, 0x9e8759, 0xac985d];
  const grazing = [0x6e7647, 0x697542, 0x747c49, 0x5a693e, 0x546542];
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
function exposedEdges({ water, isWater }) {
  const edges = [], shore = [];
  for (const { vertices } of water) {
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

function strand(plan, coast, plant, rng) {
  const bands = [[-1, 0x19767d, 0], [-.46, 0x368f8b, .32], [-.11, 0x73b1a4, .57],
    [-.042, 0xe3f3da, .83], [0, 0x555d4b, .89], [.16, 0x907b5a, .91],
    [.37, 0xcfb884, .92], [.66, 0xa59b67, .75], [1, 0x64794b, 0]];
  const distant = [bands[0], bands[2], bands[4], bands[6], bands[8]];
  const edges = exposedEdges(plan), thickets = [], stones = [];
  const crossings = plan.objects.filter(p => p.id >= 48 && p.id <= 53)
    .map(p => [(p.minX + p.maxX) * .5, (p.minZ + p.maxZ) * .5]);
  for (const { x, z, nx, nz, span, ends } of edges) {
    let range = hypot(x, z);
    for (const p of plan.strips) range = min(range, hypot(x - p.centerX, z - p.centerZ));
    const start = [ends[0].x, ends[0].z], end = [ends[1].x, ends[1].z];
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
      if (step > 140 || joint) continue;
      const headland = crossings.some(p => hypot(a - p[0], b - p[1]) < 2350);
      const at = (d, u) => [a + nx * d + nz * u, b + nz * d - nx * u];
      if (swell > .26) for (let j = 0; j < 4; j++) {
        plant(at(dry * (.54 + rng()), (rng() - .5) * 26), 3 + rng() * 9);
      }
      if (!headland) continue;
      if (swell < .26) for (let j = 0; j < 6 && stones.length < 500; j++) {
        const r = 1.8 + 5 * rng(), p = at(r + 1 + rng() * 14, (rng() - .5) * 39);
        if (!plan.isReserved(...p, r)) stones.push([p[0], 0, p[1], r, r * .49, r * .72,
          rng() * PI, rng() < .5 ? 0x827963 : 0x5c5c53]);
      }
      if (rng() > .51) continue;
      const radius = 46 + 86 * rng(), d = dry + radius + rng() ** 2 * 470;
      const center = at(d, 0);
      if (plan.isReserved(...center, radius)) continue;
      thickets.push({ center, radius });
      for (let j = 0; j < 38; j++) {
        const angle = rng() * 2 * PI, r = Math.sqrt(rng()) * radius;
        plant(at(d + cos(angle) * r * .76, sin(angle) * r), 9 + 16 * rng(), true);
      }
    }
  }
  for (const { center: [x, z], radius } of thickets) {
    const hub = coast.point([x, z], 0x46542e, x / 31, z / 31, .74);
    for (let j = 0; j < 11; j++) {
      const t = 2 * PI * j / 11, r = radius * (.68 + .32 * rng());
      const a = x + r * cos(t), b = z + r * sin(t);
      coast.point([a, b], 0x78835a, a / 31, b / 31, 0);
    }
    for (let j = 0; j < 11; j++) coast.triangle(hub, hub + j + 1, hub + (j + 1) % 11 + 1);
  }
  return { shoreEdges: edges.length, stones };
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

function canopyShade(GE, leaves) {
  const material = new GE.MeshBasicMaterial({ color: 0x11201a, depthWrite: false, transparent: true, opacity: .33,
    alphaMap: leaves?.alphaMap ?? null, side: GE.DoubleSide, forceSinglePass: true });
  material.customProgramCacheKey = () => 'flight-canopy-projection';
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
      vec4 mvPosition = instanceMatrix * vec4(transformed, 1.);
      mvPosition.xz += vec2(.72, -.50667) * mvPosition.y;
      mvPosition.y = .012;
      mvPosition = modelViewMatrix * mvPosition;
      gl_Position = projectionMatrix * mvPosition;
    `);
  };
  return material;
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
  const roads = [], network = [], pending = [], yards = [], candidates = [], trees = [], stock = [], gables = [], used = new Map();
  const crops = [0x9b9252, 0x5c733f, 0xb09b61, 0x84914d, 0x65633e, 0x446136, 0xb99356, 0x836645];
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
  function plant(p, h, headland = false) {
    if (trees.length < 24000 && free(p, .73 * h)) trees.push([p[0], p[1], h, headland]);
  }
  function hedge(a, b, h) {
    const span = length(a, b);
    for (let t = 14; t < span - 8; t += 6 + rng() * 11) {
      if (rng() < .21) continue;
      const [x, z] = between(a, b, t / span);
      candidates.push([x + 7 * rng() - 3.5, z + 7 * rng() - 3.5, h * (.61 + .58 * rng())]);
    }
  }
  function grove([x, z], radius) {
    const h = 13 + 12 * rng();
    for (let i = 0; i < 33; i++) {
      const angle = rng() * PI * 2, r = Math.sqrt(rng());
      candidates.push([x + radius * r * cos(angle), z + .71 * radius * r * sin(angle),
        h * (1.34 - .65 * r + .23 * rng())]);
    }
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
    if (local(p)?.some(other => other !== road && distance(p, other.a, other.b) < other.radius + 1)) return true;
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
          const service = streetFront && urban && rng() < .57 + .34 * cos(t / 278 - phase);
          if (end - t > 42 && !plan.isReserved(...center, rad) && rng() > .16) {
            let plot = [p, r, u, q].map(v => between(v, center, clamp(13 / rad, .045, .22)));
            if (rng() < .48) plot = [plot[1], plot[2], plot[3], plot[0]];
            fields.quad(...plot, service ? 0x778052 : pick(crops), true);
            if (rng() < .43 && urban) candidates.push([...plot[2], 15]);
            parcels++;
          } else if (urban && !service) grove(center, clamp(rad * .42, 22, 74));
          if (service) {
            const works = rng() < (j === 1 ? .14 : .42);
            yards.push([p, r, side, works]);
            if (j === 1 && range < 3000 && !works) yards.push([p, r, -side, false]);
          }
          if (j && streetFront) roads.push([p, r, 8.6]);
          if (t && rng() < (service ? .66 : .24)) roads.push([p, q, service ? 7.6 : 4.5]);
          else if (urban && rng() < .32) hedge(p, q, 9 + rng() * 8);
          if (urban && !streetFront && rng() < .52) hedge(p, r, 8 + rng() * 14);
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
  for (const road of network.slice()) if (road.radius > 5) {
    connect(road, road.a, road.b);
    connect(road, road.b, road.a);
  }
  for (const o of plan.objects) if (o.id === 48 || o.id === 49) {
    const x = (o.minX + o.maxX) * .5, z = (o.minZ + o.maxZ) * .5;
    if (o.maxZ - o.minZ > o.maxX - o.minX) reserve([x, o.minZ - 380], [x, o.maxZ + 380], 87);
    else reserve([o.minX - 380, z], [o.maxX + 380, z], 87);
  }

  for (const [a, b, side, works] of yards) {
    if (stock.length > 4200) break;
    const span = length(a, b), c = (b[0] - a[0]) / span, s = (b[1] - a[1]) / span;
    const angle = atan2(s, c);
    for (let t = 10; t < span; ) {
      const w = works ? 22 + 16 * rng() : 11 + 9 * rng(), d = w * ((works ? .55 : .64) + rng() * .26);
      const h = works ? 6 + rng() * 4 : 4 + rng() * 3;
      t += w + 6 + rng() * (works ? 18 : 9);
      if (t >= span - 4) break;
      const set = d + (works ? 22 : 16) + rng() * 7, u = t - w * .5;
      const at = (x, z) => [a[0] + c * (u + x) - s * (set + z) * side, a[1] + s * (u + x) + c * (set + z) * side];
      const center = at(0, 0), radius = hypot(w, d) / 2 + 2;
      const curb = at(-w * .42 + 2.25, -set);
      if (!local(curb)?.some(lane => lane.road && distance(curb, lane.a, lane.b) < 1)) continue;
      if (!free(center, radius) || !free(at(0, -d * .62), radius) ||
          plan.isReserved(...at(0, -set * .35), hypot(w * .65, set * .65) + 5)) continue;
      reserve(center, center, radius);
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
        for (let i = 0; i < 5; i++) {
          pad(w * .49 - i * 3.4, -d * .97, .24, 5.5, 0xf0e5b3);
          if (rng() < .66) box(w * .49 - i * 3.4 - 1.65, .84, -d * .81, 2.1, 1.68, 4.7, pick(roofs));
        }
      } else {
        gables.push([center[0], h, center[1], w + 1.5, d * .22, d + 1.4, angle, pick(roofs)]);
        if (rng() < .48) box(-w * .2, 1.47, -d * .7, 5.4, 2.94, d * .48, 0xa49d88);
        candidates.push([...at(w * .64, -d - 5), 7 + rng() * 5]);
        if (rng() > .38) candidates.push([...at(-w * .6, d + 6), 9 + rng() * 7]);
      }
      sites++;
    }
  }
  for (const [x, z, h] of candidates) plant([x, z], h);
  return { plant, trees, stock, gables, parcels, sites, streets };
}

function shelterbelts(GE, group, assets, trees, m, rng) {
  const leaves = [], stems = [];
  const tints = [0xaed1c5, 0xfff1b2, 0xc2dcaf, 0xa3c8b4, 0xdae2bf, 0xf2d594];
  // Keep the same scattered subset of whole trees (including their ground
  // contact) on Balanced rather than deleting entire rows of windbreaks.
  const approach = [], headland = [], inland = [];
  for (const tree of trees) {
    if (tree[3]) headland.push(tree);
    else if (hypot(tree[0], tree[1]) < 2800) approach.push(tree);
    else inland.push(tree);
  }
  function shuffle(items) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = floor(rng() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }
  const selected = shuffle(approach).slice(0, 2640);
  selected.push(...shuffle(headland).slice(0, 2380));
  selected.push(...shuffle(inland).slice(0, 7200 - selected.length));
  for (const [x, z, h] of shuffle(selected)) {
    const w = h * (.24 + .24 * rng()), yaw = rng() * PI;
    leaves.push([x, 0, z, w, h, w * .89, yaw, tints[floor(rng() * tints.length)]]);
    stems.push([x, 0, z, h * .022, h * .68, h * .022, yaw, 0x57402b]);
  }
  const trunk = new GE.CylinderGeometry(.48, 1, 1, 3, 1, true).translate(0, .5, 0);
  const crown = canopy(GE);
  return [
    instances(GE, group, 'bay canopies', crown, assets?.leaves ?? m.solid, leaves),
    instances(GE, group, 'grove trunks', trunk, m.solid, stems),
    instances(GE, group, 'grove shade', crown.clone(), m.canopyShade, leaves),
  ];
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
    canopyShade: canopyShade(GE, assets?.leaves),
    shade: new GE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }),
  };
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    group.traverse(node => {
      if (node.isInstancedMesh) node.dispose();
      node.geometry?.dispose();
    });
    group.clear();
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
    const paving = sheet(GE, group, 'service courts', m.asphalt, .004, -3);
    const lanes = sheet(GE, group, 'feeder roads', m.asphalt, .006, -2);
    const coast = sheet(GE, group, 'wrack and shoals', m.strand, .013, -1);
    const shade = sheet(GE, group, 'roof shadows', m.shade, .011, 0);
    plain(base);
    const distant = hinterland(plan, belt);
    const { plant, trees, stock, gables, parcels, sites, streets } = district(plan, fields, paving, lanes, shade, rng);
    const { shoreEdges, stones } = strand(plan, coast, plant, rng);
    for (const layer of [base, belt, fields, paving, lanes, coast, shade]) layer.finish();
    if (stock.length) instances(GE, group, 'roadside yards', new GE.BoxGeometry(), m.solid, stock);
    if (gables.length) instances(GE, group, 'village roofs', pitchedRoof(GE), m.solid, gables);
    if (stones.length) instances(GE, group, 'tidal rubble', new GE.SphereGeometry(1, 5, 3), m.solid, stones);
    const groves = shelterbelts(GE, group, assets, trees, m, rng);
    return {
      group, dispose,
      setQuality(high) {
        if (disposed) return;
        for (const mesh of groves) mesh.count = ceil(mesh.instanceMatrix.count * (high ? 1 : .58));
      },
      diagnostics() {
        return { shoreEdges, parcels: parcels + distant, serviceLots: sites, roadMetres: Math.round(streets),
          trees: disposed ? 0 : groves[0].count, batches: group.children.length };
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
