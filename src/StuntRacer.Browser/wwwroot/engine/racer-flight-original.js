import { buildOriginalTerrain } from './racer-flight-original-terrain.js';
import { buildOriginalStructures, planOriginalAccess } from './racer-flight-original-structures.js';

const { abs, cos, floor, max, min, sin } = Math;
const sides = [-1, 1];

function bounds(vertices) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const { x, y, z } of vertices) {
    minX = min(minX, x); maxX = max(maxX, x);
    minY = min(minY, y); maxY = max(maxY, y);
    minZ = min(minZ, z); maxZ = max(maxZ, z);
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

// Water cells span kilometres; buildings and planting setbacks do not.
// Index each at its own scale and test the actual footprint, not its bucket.
function spatialIndex(step) {
  const cells = new Map();
  return {
    add(area) {
      for (let i = floor(area.minX / step); i <= floor(area.maxX / step); i++)
        for (let j = floor(area.minZ / step); j <= floor(area.maxZ / step); j++) {
          const key = i * 65536 + j;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(area);
        }
    },
    intersects(x, z, r, except) {
      for (let i = floor((x - r) / step); i <= floor((x + r) / step); i++)
        for (let j = floor((z - r) / step); j <= floor((z + r) / step); j++) {
          const entries = cells.get(i * 65536 + j);
          if (!entries) continue;
          for (const area of entries) {
            if ((except && area.owner === except) || x + r < area.minX || x - r > area.maxX ||
                z + r < area.minZ || z - r > area.maxZ) continue;
            if (!area.hit || area.hit(x, z, r)) return true;
          }
        }
      return false;
    },
  };
}

function footprint(vertices, x, z, r, enclosed = false) {
  let inside = false, a = vertices.at(-1);
  for (const b of vertices) {
    const dx = b.x - a.x, dz = b.z - a.z, px = x - a.x, pz = z - a.z;
    if ((a.z > z) !== (b.z > z) && px < dx * pz / dz) inside = !inside;
    const t = max(0, min(1, (px * dx + pz * dz) / (dx * dx + dz * dz || 1)));
    if ((px - t * dx) ** 2 + (pz - t * dz) ** 2 <= r * r) return !enclosed;
    a = b;
  }
  return inside;
}

function rectangle({ centerX, centerZ, heading, width, length }, margin, extension, owner) {
  const c = cos(heading), s = sin(heading), w = width / 2 + margin, d = length / 2 + extension;
  const dx = abs(c) * w + abs(s) * d, dz = abs(s) * w + abs(c) * d;
  return {
    owner, minX: centerX - dx, maxX: centerX + dx, minZ: centerZ - dz, maxZ: centerZ + dz,
    at: (x, z) => [centerX + x * c + z * s, centerZ - x * s + z * c],
    hit(x, z, r) {
      const a = x - centerX, b = z - centerZ;
      return abs(a * c - b * s) <= w + r && abs(a * s + b * c) <= d + r;
    },
  };
}

function choosePlot({ surface, free }, index) {
  const { length, width } = surface;
  if (length < 850 || width < 20) return;
  const kind = index === 0 ? 'terminal' : index % 2 ? 'hangars' : 'fuel';
  const half = kind === 'terminal' ? 280 : kind === 'hangars' ? 210 : 160;
  // Cover the complete plot with circumscribed discs, including the links
  // back to the native edge. Corners alone miss narrow inlets and crossings.
  function fits(side, along) {
    for (let u = 20; u <= 260; u += 40) for (let v = 20 - half; v <= half; v += 40)
      if (!free(side * (width / 2 + u), along + v, 30)) return false;
    return true;
  }
  const shift = length / 2 - half - 85;
  for (const along of [0, shift, -shift, shift / 2, -shift / 2]) {
    for (const side of sides) if (fits(side, along)) return { kind, along, side, half };
  }
}

function taxiExits({ surface, plot, free }) {
  const { side, along, half } = plot, end = half - 18, edge = surface.width / 2;
  const exits = [-end, end];
  for (const s of sides) {
    let tip = end;
    for (let v = end + 40; v < surface.length / 2 - 55 - s * along; v += 40) {
      if (!free(side * (edge + 20), along + s * v, 30) || !free(side * (edge + 60), along + s * v, 30)) break;
      tip = v;
    }
    if (tip - end >= 160) exits.push(s * (tip - 15));
  }
  return exits;
}

export function planOriginalFlight(world, apron) {
  const wet = spatialIndex(8192), occupied = spatialIndex(512), land = spatialIndex(2048);
  const water = world.sourceWorld.surfaces.filter(s => s.kind === 'water');
  let waterLevel = world.seaHeight ?? 0;
  for (const { vertices } of water) {
    const area = bounds(vertices);
    waterLevel = max(waterLevel, area.maxY);
    wet.add({ ...area, hit: (x, z, r) => footprint(vertices, x, z, r) });
  }
  const objects = world.sourceWorld.objects.map(mesh => {
    const suffix = mesh.name.match(/(\d+)$/);
    const object = { id: suffix ? Number(suffix[1]) : null, mesh, ...bounds(mesh.vertices) };
    const { minX, maxX, minY, maxY, minZ, maxZ } = object;
    // Ground-detail line beams can span an entire district.
    if (maxY - minY > 1)
      occupied.add({ owner: object, minX: minX - 12, maxX: maxX + 12, minZ: minZ - 12, maxZ: maxZ + 12 });
    return object;
  });
  // The offshore green fans are raised land over a coarser water polygon,
  // not the flat lettering/line details. Admit only a complete native fan,
  // and only a footprint wholly inside its rim, never the bounding box.
  const islets = objects.filter(({ id, mesh, minY, maxY }) => {
    if ((id !== 37 && id !== 98) || minY !== maxY || minY <= waterLevel) return false;
    const { vertices, faces } = mesh;
    return vertices.length >= 3 && faces?.length === vertices.length - 2 && faces.every(({ vertices: face, colour }, i) =>
      face.length === 3 && face.includes(0) && face.includes(i + 1) && face.includes(i + 2) &&
      colour && colour[1] > max(colour[0], colour[2])) && vertices.every(p => wet.intersects(p.x, p.z, 0));
  });
  for (const island of islets) {
    island.hit = (x, z, r) => footprint(island.mesh.vertices, x, z, r, true);
    land.add(island);
  }
  const isWater = (x, z, r = 0) => wet.intersects(x, z, r) && !land.intersects(x, z, r);
  const deck = world.landingSurfaces.find(s => s.name === 'Carrier deck') ?? null;
  const strips = world.landingSurfaces.filter(s => s !== deck);
  if (deck) occupied.add(rectangle(deck, 60, 180));
  function blocked(x, z, r, except) {
    return isWater(x, z, r) || occupied.intersects(x, z, r, except);
  }
  const pads = world.sourceWorld.surfaces.filter(s => s.kind === 'runway');
  const fields = strips.map((surface, i) => {
    const strip = rectangle(surface, 86, 480, surface);
    occupied.add(strip);
    return { surface, pad: pads[i]?.vertices, padIndex: i, at: strip.at,
      free: (u, v, r) => !blocked(...strip.at(u, v), r, surface),
      taxiLink(side, z) {
        const { plot, service } = this;
        return (plot?.side === side && plot.exits.some(e => abs(z - plot.along - e) < 16)) ||
          (service?.side === side && service.exits.some(e => abs(z - e) < 10));
      } };
  });
  // Site the main passenger hall on the departure strip first. The other
  // strips of the same airport can then support freight and fuel services.
  if (world.runwayStart) {
    const distance = ({ surface }) => Math.hypot(surface.centerX - world.runwayStart.x, surface.centerZ - world.runwayStart.z);
    fields.sort((a, b) => distance(a) - distance(b));
  }
  // Join the actual traffic loop to its departure strip before reserving
  // the loop itself. The service cars and pedestrians keep their own draw.
  if (apron) {
    const field = fields[0];
    if (field?.surface.heading === apron.heading && apron.length > 80) {
      const { surface } = field, c = cos(apron.heading), s = sin(apron.heading);
      const dx = apron.centerX - surface.centerX, dz = apron.centerZ - surface.centerZ;
      const across = dx * c - dz * s, along = dx * s + dz * c, side = Math.sign(across);
      const gap = abs(across) - (apron.width + surface.width) / 2;
      if (gap > 4 && gap < 60) {
        const x = side * (surface.width + gap) / 2;
        const exits = sides.map(k => along + k * (apron.length / 2 - 27))
          .filter(z => abs(z) < surface.length / 2 - 10 && field.free(x, z, Math.hypot(gap / 2 + 1, 8)));
        field.service = { side, x, gap, exits };
      }
    }
    occupied.add(rectangle(apron, 7, 10));
  }
  const sites = new Map();
  for (const field of fields) {
    const { surface } = field, name = surface.name.split(' / ')[0], index = sites.get(name) ?? 0;
    const plot = choosePlot(field, index);
    if (!plot) continue;
    field.plot = plot;
    plot.exits = taxiExits(field);
    sites.set(name, index + 1);
    const [centerX, centerZ] = field.at(plot.side * (surface.width / 2 + 130), plot.along);
    occupied.add(rectangle({ centerX, centerZ, heading: surface.heading, width: 260, length: plot.half * 2 }, 12, 12, surface));
  }
  const plan = { world, water, strips, fields, deck, objects, islets, isWater,
    isReserved: (x, z, radius = 0, except) => blocked(x, z, radius, except) };
  plan.access = planOriginalAccess(plan);
  // The bridge ramps turn on landing. Reserve the full shoulder along the
  // fitted curve, not a straight extension of the native bounding box.
  for (const road of plan.access.approaches) {
    let [x, , z] = road.end, radius = road.edge;
    for (const p of road.route) {
      const dx = p.x - x, dz = p.z - z;
      occupied.add(rectangle({ centerX: x + dx / 2, centerZ: z + dz / 2, heading: Math.atan2(dx, dz),
        width: 2.8 * max(radius, p.r), length: Math.hypot(dx, dz) }, 2, 4, road));
      x = p.x; z = p.z; radius = p.r;
    }
  }
  for (const [owner, { apron }] of plan.access.courts) if (apron)
    occupied.add({ ...bounds(apron.map(([x, y, z]) => ({ x, y, z }))), owner });
  return { plan, fields };
}

// Runway-local metres keep the paving courses, aggregate and rubber aligned
// with each landing direction. Fade subpixel joints rather than alias at speed.
function stripFinish(GE, weather) {
  const m = new GE.MeshStandardMaterial({ map: weather, roughness: .84, transparent: true, opacity: .82, depthWrite: false });
  m.customProgramCacheKey = () => 'flight-runway-wear';
  m.onBeforeCompile = shader => {
    shader.vertexShader = `varying vec4 vRunwayWear;\n${shader.vertexShader}`.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vRunwayWear = vec4(position.x, -position.z, uv);
    `);
    shader.fragmentShader = `varying vec4 vRunwayWear;\n${shader.fragmentShader}`.replace('#include <map_fragment>', `
      vec2 lane = vRunwayWear.xy, pixel = max(fwidth(lane), vec2(.0001));
      vec2 course = lane / vec2(5.6, 17.7);
      vec2 seam = abs(fract(course) - .5) * vec2(5.6, 17.7);
      vec2 joint = (1. - smoothstep(vec2(.018), pixel + .071, seam)) * min(vec2(1.), .105 / pixel);
      vec4 aggregate = texture2D(map, lane * vec2(.47, .26));
      vec4 scuff = texture2D(map, lane * vec2(.076, .0012) + .019 * vRunwayWear.zw);
      float panel = texture2D(map, .057 * floor(course)).b - .5;
      float grip = .26 * (aggregate.a - .5) + .13 * (aggregate.g - .5) + .14 * (scuff.a - .5);
      float stripTone = 1. + grip + .15 * panel - .38 * joint.x - .52 * joint.y;
      float endDist = vRunwayWear.w - abs(lane.y);
      float braking = smoothstep(21., 101., endDist) * (1. - smoothstep(336., 824., endDist));
      float across = abs(lane.x + .52 * (scuff.r - .5));
      float tread = min(abs(across - 2.18), abs(across - 3.81));
      float stripe = 1. - smoothstep(.072, .39 + pixel.x, tread);
      float tracks = stripe * (1. - smoothstep(.21, .96, pixel.x)) * (.24 + .55 * scuff.g);
      float smear = (1. - smoothstep(1., 7.6, abs(across - 3.2))) * (.64 * scuff.b + .15);
      float rubber = clamp((.12 + .88 * braking) * (tracks + smear), 0., .91);
      float shoulder = smoothstep(.72, .96, abs(lane.x) / vRunwayWear.z);
      vec3 pavement = mix(vec3(.119, .127, .135), vec3(.071, .073, .077), shoulder);
      diffuseColor.rgb = mix(pavement, vec3(.016, .018, .021), rubber) * max(.34, stripTone);
    `);
  };
  return m;
}

function dressPavement(GE, group, material, { surface, pad, padIndex }) {
  if (pad?.length !== 4) return;
  const { centerX, centerZ, height, width, length, heading } = surface, c = cos(heading), s = sin(heading);
  const xyz = [], uv = [], g = new GE.BufferGeometry();
  // Follow the actual quadrilateral, not the navigation rectangle. This
  // translucent finish sits above the native pad and below its raised paint.
  for (const p of pad) {
    const x = p.x - centerX, z = p.z - centerZ;
    xyz.push(x * c - z * s, p.y - height + .009, -x * s - z * c);
    uv.push(width / 2, length / 2);
  }
  g.setAttribute('position', new GE.Float32BufferAttribute(xyz, 3));
  g.setAttribute('uv', new GE.Float32BufferAttribute(uv, 2));
  g.setIndex([0, 2, 1, 0, 3, 2]);
  g.computeVertexNormals();
  const mesh = new GE.Mesh(g, material);
  mesh.name = 'Flight / runway wear';
  mesh.receiveShadow = true;
  // Do not swap the visible paving direction at crossings as the eye moves.
  mesh.renderOrder = -2 - padIndex;
  group.add(mesh);
  // FlightScene starts its centreline dashes at the first end of the
  // longest edge, which need not be the negative end of the compass axis.
  const span = pad.map((p, i) => Math.hypot(p.x - pad[(i + 1) % 4].x, p.z - pad[(i + 1) % 4].z));
  const i = span.indexOf(max(...span));
  return -(xyz[3 * i + 2] + xyz[3 * ((i + 3) % 4) + 2]) / 2;
}

const stencils = [
  [[-4, -7], [-4, 7], [-2, 9], [2, 9], [4, 7], [4, -7], [2, -9], [-2, -9], [-4, -7]],
  [[-3, 6], [1, 9], [1, -9]],
  [[-4, 6], [-2, 9], [2, 9], [4, 7], [4, 4], [-4, -8], [-4, -9], [4, -9]],
  [[-4, 9], [4, 9], [-1, 1], [2, 1], [4, -1], [4, -7], [2, -9], [-2, -9], [-4, -7]],
  [[3, -9], [3, 9], [-4, -3], [5, -3]],
  [[4, 9], [-4, 9], [-4, 1], [2, 1], [4, -1], [4, -7], [2, -9], [-2, -9], [-4, -7]],
  [[3, 9], [-4, 0], [-4, -7], [-2, -9], [2, -9], [4, -7], [4, -1], [2, 1], [-3, 1]],
  [[-4, 9], [4, 9], [-2, -9]],
  [[-4, 7], [-2, 9], [2, 9], [4, 7], [4, 3], [-4, -3], [-4, -7], [-2, -9], [2, -9], [4, -7], [4, -3], [-4, 3], [-4, 7]],
  [[-3, -9], [4, 0], [4, 7], [2, 9], [-2, 9], [-4, 7], [-4, 1], [-2, -1], [3, -1]],
];

// Outdoor's live shadows cover just the immediate aircraft. Sweep each
// silhouette along the same world-space sunlight, even on rotated strips.
function apronShadows(GE, group, material, heading) {
  const dx = .72 * cos(heading) - .506667 * sin(heading), dz = .72 * sin(heading) + .506667 * cos(heading);
  const bearing = Math.atan2(dz, dx);
  const xyz = [], colors = [], indices = [];
  function cast(x, z, width, depth, top, base = 0, round = false) {
    const first = xyz.length / 3, feather = min(.26 * min(width, depth), .32 + top * .076);
    const n = round ? 18 : 6;
    for (const pad of [-feather * .35, feather]) {
      const w = width / 2 + pad, d = depth / 2 + pad;
      const a = dx < 0 ? -w : w, b = dz < 0 ? -d : d;
      const corner = [[-a, -b, base], [a, -b, base], [a, -b, top], [a, b, top], [-a, b, top], [-a, b, base]];
      for (let i = 0; i < n; i++) {
        const angle = bearing + Math.PI * ((i % 9) / 8 + (i < 9 ? -.5 : .5));
        const [u, v, y] = round ? [w * cos(angle), d * sin(angle), i < 9 ? top : base] : corner[i];
        xyz.push(x + u + dx * y, .077, -z - v - dz * y);
        colors.push(.009, .014, .028, pad < 0 ? .46 : 0);
      }
    }
    for (let i = 0; i < n; i++) {
      const a = first + i, b = first + (i + 1) % n;
      if (i > 0 && i < n - 1) indices.push(first, a, b);
      indices.push(a, a + n, b, b, a + n, b + n);
    }
  }
  function finish() {
    const g = new GE.BufferGeometry();
    g.setAttribute('position', new GE.Float32BufferAttribute(xyz, 3));
    g.setAttribute('color', new GE.Float32BufferAttribute(colors, 4));
    g.setIndex(indices);
    const shade = new GE.Mesh(g, material);
    shade.name = 'Flight / apron shadows';
    group.add(shade);
  }
  return { cast, finish };
}

function fitApron(GE, group, batch, m, lights, surface, { side, along, half, kind, exits }) {
  const edge = surface.width / 2, shadows = apronShadows(GE, group, m.shade, surface.heading);
  const x = u => side * (edge + u), z = v => along + v;
  const box = (mat, u, y, v, w, h, d) =>
    batch.box(mat, [x(u), y, -z(v)], [w, h, d], 0, 0, [w, d]);
  function stripe(mat, u, v, a, b, w = .55) {
    const length = Math.hypot(a - u, b - v);
    batch.box(mat, [x((u + a) / 2), .053, -z((v + b) / 2)], [length, .01, w],
      0, Math.atan2(b - v, side * (a - u)), [length, w]);
  }
  const end = half - 18, start = min(...exits), finish = max(...exits);
  box(m.ramp, 155, .009, 0, 180, .018, 2 * end);
  box(m.asphalt, 66, .012, (start + finish) / 2, 25, .02, finish - start);
  box(m.asphalt, 239, .012, 0, 12, .02, 2 * end);
  box(m.asphalt, 88, .012, 0, 9, .02, 2 * end - 16);
  for (const s of sides) {
    box(m.asphalt, 163, .012, s * (end - 10), 157, .02, 9);
    stripe(m.paint, 88, s * (end - 10), 239, s * (end - 10), .35);
    stripe(m.line, 88 + s * 4, 16 - end, 88 + s * 4, end - 16, .31);
  }
  stripe(m.line, 66, start + 23, 66, finish - 23);
  for (const exit of exits) {
    const s = Math.sign(exit);
    box(m.asphalt, 39, .012, exit, 79, .02, 25);
    stripe(m.line, 2, exit, 43, exit);
    let u = 43, v = exit;
    for (let i = 1; i <= 8; i++) {
      const a = i * Math.PI / 16, p = 43 + 23 * sin(a), q = exit + s * 23 * (cos(a) - 1);
      stripe(m.line, u, v, p, q);
      u = p; v = q;
    }
    for (const j of [0, 1]) {
      stripe(m.line, 27 + j, exit - 11, 27 + j, exit + 11, .4);
      for (let k = -10; k < 10; k += 3)
        stripe(m.line, 24 + j, exit + k, 24 + j, exit + k + 1.6, .4);
    }
    for (const u of [12, 36]) lights(x(u), .18, z(exit + s * 13), .7, 0x41bbff);
  }
  for (let v = start + 24; v < finish - 20; v += 33)
    if (exits.every(e => abs(e - v) > 15)) lights(x(52), .19, z(v), .74, 0x41bbff);
  for (let v = 24 - end; v < end - 20; v += 26)
    for (const lane of [88, 239]) stripe(m.paint, lane, v, lane, v + 10, .34);
  for (let v = 18 - end; v < end - 14; v += 27)
    box(m.frame, 163, .022, v, 140, .006, .13);
  for (let u = 110; u < 233; u += 24) box(m.frame, u, .022, 0, .14, .006, 2 * end - 31);
  function stand(v, stop) {
    box(m.frame, (93 + stop) / 2, .034, v, stop - 93, .009, 1.36);
    stripe(m.line, 66, v, stop, v);
    stripe(m.line, stop, v - 4, stop, v + 4, .8);
    for (const s of sides) {
      stripe(m.paint, 99, v + 18 * s, stop + 12, v + 18 * s, .38);
      stripe(m.paint, stop + 12, v + 11 * s, stop + 12, v + 18 * s, .38);
    }
  }
  function axle(u, v, half, radius) {
    batch.cylinder(m.frame, [x(u), radius, -z(v)], .1, 2 * half, [0, 0, 1], 6);
    for (const s of sides) {
      batch.cylinder(m.asphalt, [x(u), radius, -z(v + s * half)], radius, .32, [0, 0, 1], 10);
      batch.cylinder(m.steel, [x(u), radius, -z(v + s * (half + .17))], radius * .53, .06, [0, 0, 1], 8);
    }
  }
  function boardingSteps(u, v) {
    shadows.cast(x(u), z(v), 10.5, 2.8, 4.4);
    box(m.frame, u, .72, v, 8.7, .38, 2.4);
    for (const d of [-3.4, 3.4]) axle(u + d, v, 1.16, .44);
    for (let i = 0; i < 16; i++) box(m.steel, u - 4.7 + i * .44, .27 + i * .204, v, .5, .18, 2.26);
    box(m.paint, u + 3.37, 3.45, v, 2.55, .24, 2.44);
    for (const s of sides) {
      const rail = v + 1.14 * s;
      for (const d of [2.2, 4.3]) box(m.steel, u + d, 2.55, rail, .15, 3.95, .15);
      for (const y of [1.75, 2.99])
        batch.add(y > 2 ? m.line : m.paint, new GE.BoxGeometry(7.82, y > 2 ? .13 : .55, .16)
          .rotateZ(side * .435), [x(u - 1.25), y, -z(rail)]);
      for (let j = 0; j < 5; j++) box(m.steel, u - 4.65 + 1.69 * j, .83 + .79 * j, rail, .11, 1.25, .11);
      box(m.line, u + 3.35, 4.57, rail, 2.43, .13, .16);
    }
  }
  function hangar(v) {
    stand(v, 143);
    shadows.cast(x(193), z(v), 66, 56, 16);
    box(m.concrete, 193, 6.8, v, 61, 13.6, 54);
    box(m.steel, 193, 14.4, v, 61, 2, 42);
    box(m.frame, 162, 5.9, v, 1.2, 11.8, 49);
    for (let j = -20; j <= 20; j += 8) {
      box(m.steel, 161, 5.6, v + j, 1.1, 11.2, 7.6);
      box(m.window, 160.36, 8.8, v + j, .26, 2.1, 7.1);
    }
    for (const s of sides) {
      batch.add(m.frame, new GE.BoxGeometry(66, 1.2, 29).rotateX(-s * .15), [x(193), 15.6, -z(v + s * 14)]);
      for (const u of [180, 206])
        batch.add(m.steel, new GE.BoxGeometry(6.5, .34, 20).rotateX(-s * .15), [x(u), 16.3, -z(v + s * 14)]);
      box(m.window, 193, 9.2, v + s * 27, 53, 2.7, .6);
      box(m.line, 160.7, 4.1, v + s * 25, 1, 8.2, .9);
      lights(x(160.1), 12.4, z(v + s * 19), 1.1, 0xfff3cd);
    }
  }
  if (kind === 'terminal') {
    shadows.cast(x(191), z(0), 53, 173, 15.4);
    shadows.cast(x(203), z(-58), 22, 23, 32.7, 15);
    box(m.concrete, 192, 7, 0, 42, 14, 164);
    box(m.frame, 191.5, 3.3, 0, 43, 5.6, 165);
    box(m.window, 191.5, 4.9, 0, 43.6, 1.9, 165.6);
    box(m.window, 192, 10.7, 0, 45, 6.3, 166);
    box(m.frame, 190, 7.1, 0, 51, .9, 169);
    box(m.steel, 191, 14.6, 0, 53, 1.5, 173);
    box(m.line, 164.4, 14.4, 0, .52, .85, 172);
    for (let v = -80; v <= 80; v += 8) {
      box(m.frame, 169, 10.6, v, 1.4, 6.4, .64);
      box(m.steel, 166, 3.4, v, 1.1, 6.8, .93);
      if (v % 16) box(m.steel, 169.8, 1.9, v, .75, 3.7, 6);
    }
    for (const v of [-54, 0, 54]) {
      stand(v, 121);
      shadows.cast(x(153), z(v), 38, 7.7, 9.6, 5);
      shadows.cast(x(137), z(v), 7, 8, 9.6);
      box(m.frame, 153, 5.5, v, 38, 1, 7.4);
      box(m.window, 153, 7.4, v, 38, 3, 6.9);
      box(m.steel, 153, 9.2, v, 39, .75, 7.7);
      for (let u = 141; u < 169; u += 5) box(m.frame, u, 7.4, v, .43, 3.1, 7.25);
      box(m.steel, 137, 2.8, v, 3, 5.6, 5.1);
      box(m.concrete, 137, 7.2, v, 7, 5, 8);
      box(m.frame, 132.8, 6.9, v, 2.8, 4.4, 6.8);
      box(m.line, 132, 4.7, v, 2, .52, 7.5);
      box(m.frame, 182, 16.1, v, 12, 2, 18);
      for (const s of sides) box(m.steel, 182, 17.2, v + s * 4.3, 9.5, .42, 6.1);
    }
    box(m.concrete, 203, 21, -58, 11, 12, 12);
    box(m.window, 203, 29, -58, 19, 6, 20);
    for (const y of [26, 32]) box(m.frame, 203, y, -58, 22, 1.35, 23);
    box(m.steel, 203, 36, -58, .7, 8, .7);
    lights(x(203), 40, z(-58), 1.4, 0xff3625);
    for (const s of sides) {
      hangar(s * 165);
      boardingSteps(133 + 17 * s, 83 * s);
    }
  } else if (kind === 'hangars') {
    for (const v of [-111, -37, 37, 111]) hangar(v);
  } else {
    hangar(-69);
    for (const u of [165, 204]) for (const v of [23, 64]) {
      shadows.cast(x(u), z(v), 31, 31, 14.5, 0, true);
      for (const [material, y, radius, height] of [[m.concrete, 7, 15, 14], [m.line, 11, 15.1, 1.4],
        [m.steel, 14, 15.6, 1], [m.frame, 15, 3, 1.2]])
        batch.add(material, new GE.CylinderGeometry(radius, radius, height, 18), [x(u), y, -z(v)]);
    }
  }
  // Open-sided luggage trailers with exposed axles and connected tow bars.
  for (const [u, v] of kind === 'terminal' ? [[123, -27], [147, 27], [109, 107]] : [[121, 0]]) {
    box(m.asphalt, u, .025, v, 22, .012, 8);
    for (const s of sides) stripe(m.line, u - 10, v + 3.4 * s, u + 10, v + 3.4 * s, .36);
    for (const d of [-6, 0, 6]) {
      const a = u + d;
      shadows.cast(x(a), z(v), 4.8, 2.52, 2.3);
      box(m.line, a, .64, v, 4.6, .24, 2.38);
      box(m.frame, a - 3, .46, v, 1.7, .19, .24);
      box(m.paint, a, 2.24, v, 4.81, .16, 2.5);
      for (const s of sides) {
        axle(a + 1.48 * s, v, 1, .31);
        box(m.steel, a + s * 2.22, 1.45, v, .12, 1.41, 2.26);
        for (const k of [-2.2, 0, 2.2]) box(m.frame, a + k, 1.46, v + 1.15 * s, .12, 1.48, .12);
      }
    }
  }
  for (const s of sides) {
    const v = (end - 17) * s;
    shadows.cast(x(157), z(v), .56, .56, 20);
    shadows.cast(x(157), z(v), 2.5, 7, 21, 19);
    box(m.steel, 157, 10, v, .55, 20, .55);
    box(m.frame, 157, 20, v, 2.5, 1.7, 7);
    for (const j of [-2, 0, 2]) lights(x(155.6), 20, z(v + j), 1.5, 0xfff4db);
  }
  shadows.finish();
}

function dressField(GE, m, paintApproach, field, bulb, glow) {
  const { surface, free, plot, service } = field;
  const group = new GE.Group(), batch = new GE.DressingBatch(), lamps = [];
  const { centerX, centerZ, height, heading, width, length } = surface, edge = width / 2;
  group.name = 'Flight / original airfield';
  group.position.set(centerX, height, -centerZ);
  group.rotation.y = -heading;
  function light(x, y, z, size, color) {
    lamps.push({ x, y, z, size, color });
  }
  function mark(x, z, w, d, yaw = 0) {
    if (free(x, z, Math.hypot(w, d) / 2))
      batch.box(m.paint, [x, .084, -z], [w, .012, d], 0, yaw, [w, d]);
  }
  if (width <= 6 || length <= 110) return group;
  const startZ = dressPavement(GE, group, m.wear, field);
  paintApproach(surface, mark, (number, end) => {
    const size = min(1, width / 32, length / 670), target = end * (length / 2 - min(171, length * .27));
    // Centre both digits in an existing gap, without painting over a dash.
    const center = abs(startZ) > 300 ? startZ - Math.sign(startZ) *
      (57.5 + 65 * Math.round((abs(target - startZ) - 57.5) / 65)) : target;
    for (const [index, digit] of [...number].entries()) {
      const path = stencils[digit];
      for (let j = 1; j < path.length; j++) {
        const [u, v] = path[j - 1], [a, b] = path[j];
        mark(-end * size * ((index - .5) * 15 + (u + a) / 2), center - end * size * (v + b) / 2,
          size * (Math.hypot(a - u, b - v) + 1.1), size * 1.95, Math.atan2(b - v, a - u));
      }
    }
  });
  if (service) for (const z of service.exits) {
    const { x, gap } = service;
    batch.box(m.asphalt, [x, .011, -z], [gap + 1, .022, 16], 0, 0, [gap, 16]);
    batch.box(m.line, [x, .04, -z], [gap - 2, .01, .44]);
    for (const s of sides) batch.box(m.paint, [x, .04, -z + s * 7], [gap - 2, .01, .45]);
  }
  for (const side of sides) {
    for (let start = 8 - length / 2; start < length / 2 - 8; start += 72) {
      const end = min(start + 72, length / 2 - 8);
      mark(side * (edge - 1.5), (start + end) / 2, .92, end - start);
    }
    const keys = min(6, max(2, floor(width / 10))), pitch = (edge - 3) / keys;
    for (let i = 0; i < keys; i++) {
      mark(side * (i + .68) * pitch, length / 2 - 39, pitch * .58, 42);
      mark(side * (i + .68) * pitch, 39 - length / 2, pitch * .58, 42);
    }
    for (let z = 6 - length / 2; z <= length / 2; z += 58) {
      const x = side * (edge + 4.8);
      if (field.taxiLink(side, z)) continue;
      if (free(x, z, 3)) light(x, .24, z, 1.12, length / 2 - abs(z) < 360 ? 0xffc364 : 0xfff5d6);
    }
    const approach = side * (length / 2 - 235);
    if (length > 800 && !field.taxiLink(side, approach) && free(side * (edge + 26), approach, 14))
      for (let i = 0; i < 4; i++)
        light(side * (edge + 17 + 6 * i), .45, approach, 2.2, i < 2 ? 0xff3620 : 0xfff5da);
    for (const end of sides) {
      const z = end * (length / 2 + 4);
      for (const n of [.24, .49, .74, .96]) if (free(side * edge * n, z, 2))
        light(side * edge * n, .09, z, 1.12, end > 0 ? 0xff3720 : 0x50ffb7);
    }
  }
  if (plot) fitApron(GE, group, batch, m, light, surface, plot);
  batch.finish(group, 'Flight / runway detail');
  group.traverse(node => {
    if (node.isMesh) node.castShadow = node.material === m.frame || node.material === m.steel;
  });
  if (lamps.length) {
    const mesh = new GE.InstancedMesh(bulb, glow, lamps.length), matrix = new GE.Matrix4(), tint = new GE.Color();
    mesh.name = 'Flight / airfield lights';
    lamps.forEach(({ x, y, z, size, color }, i) => {
      mesh.setMatrixAt(i, matrix.makeScale(size, min(size, y * 1.6), size).setPosition(x, y, -z));
      mesh.setColorAt(i, tint.setHex(color));
    });
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}

export function buildOriginalFlight(GE, world, assets, materials, paintApproach, apron) {
  const { plan, fields } = planOriginalFlight(world, apron);
  const plots = fields.flatMap(field => field.plot ?? []);
  const airports = { strips: fields.length, aprons: plots.length, terminals: plots.filter(p => p.kind === 'terminal').length,
    taxiLinks: plots.reduce((sum, p) => sum + p.exits.length, 0) };
  const group = new GE.Group(), bulb = new GE.BoxGeometry(), glow = new GE.MeshBasicMaterial({ toneMapped: false });
  const weather = GE.makeWeather(811, 4), wear = stripFinish(GE, weather);
  const shade = new GE.MeshBasicMaterial({ transparent: true, depthWrite: false, vertexColors: true,
    side: GE.DoubleSide, forceSinglePass: true });
  const ramp = new GE.MeshStandardMaterial({ color: 0x898b8b, roughness: .89 });
  ramp.name = 'Flight / gate apron';
  const kit = { ...materials, wear, shade, ramp };
  group.name = 'Flight / original scenery';
  let terrain, structures, quality, visible = 0, disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    terrain?.dispose();
    structures?.dispose();
    for (const field of fields) field.group?.traverse(node => {
      if (node.isInstancedMesh) node.dispose();
      else node.geometry?.dispose();
    });
    for (const resource of [bulb, glow, wear, weather, shade, ramp]) resource.dispose();
    group.clear();
  }
  try {
    if (assets?.concrete) GE.applyOutdoorGround(ramp, assets, 'concrete');
    terrain = buildOriginalTerrain(GE, plan, assets);
    structures = buildOriginalStructures(GE, plan, assets);
    group.add(terrain.group, structures.group);
    for (const field of fields) {
      field.group = dressField(GE, kit, paintApproach, field, bulb, glow);
      group.add(field.group);
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    group, dispose,
    update(high, x, z) {
      if (quality !== high) {
        structures.setQuality(high);
        weather.anisotropy = high ? 4 : 2;
        weather.needsUpdate = true;
        quality = high;
      }
      terrain.setQuality(high, x, z);
      visible = 0;
      for (const { group, surface } of fields) {
        group.visible = Math.hypot(surface.centerX - x, surface.centerZ - z) < (high ? 10500 : 7900) + surface.length / 2;
        if (group.visible) visible++;
      }
    },
    diagnostics() {
      return { airfields: visible, original: { active: true, ...airports,
        terrain: terrain.diagnostics(), structures: structures.diagnostics() } };
    },
  };
}
