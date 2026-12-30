import { buildOriginalTerrain } from './racer-flight-original-terrain.js';
import { buildOriginalStructures } from './racer-flight-original-structures.js';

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

function wetFootprint(vertices, x, z, r) {
  let inside = false, a = vertices.at(-1);
  for (const b of vertices) {
    const dx = b.x - a.x, dz = b.z - a.z, px = x - a.x, pz = z - a.z;
    if ((a.z > z) !== (b.z > z) && px < dx * pz / dz) inside = !inside;
    const t = max(0, min(1, (px * dx + pz * dz) / (dx * dx + dz * dz || 1)));
    if ((px - t * dx) ** 2 + (pz - t * dz) ** 2 <= r * r) return true;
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
  const wet = spatialIndex(8192), occupied = spatialIndex(512);
  const water = world.sourceWorld.surfaces.filter(s => s.kind === 'water');
  for (const { vertices } of water)
    wet.add({ ...bounds(vertices), hit: (x, z, r) => wetFootprint(vertices, x, z, r) });
  const objects = world.sourceWorld.objects.map(mesh => {
    const suffix = mesh.name.match(/(\d+)$/);
    const object = { id: suffix ? Number(suffix[1]) : null, mesh, ...bounds(mesh.vertices) };
    const { minX, maxX, minY, maxY, minZ, maxZ } = object;
    // Ground-detail line beams can span an entire district.
    if (maxY - minY > 1)
      occupied.add({ minX: minX - 12, maxX: maxX + 12, minZ: minZ - 12, maxZ: maxZ + 12 });
    return object;
  });
  const deck = world.landingSurfaces.find(s => s.name === 'Carrier deck') ?? null;
  const strips = world.landingSurfaces.filter(s => s !== deck);
  if (deck) occupied.add(rectangle(deck, 60, 180));
  function blocked(x, z, r, except) {
    return wet.intersects(x, z, r) || occupied.intersects(x, z, r, except);
  }
  const fields = strips.map(surface => {
    const strip = rectangle(surface, 86, 480, surface);
    occupied.add(strip);
    return { surface, at: strip.at, free: (u, v, r) => !blocked(...strip.at(u, v), r, surface) };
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
  const plan = { world, water, strips, deck, objects,
    isWater: (x, z) => wet.intersects(x, z, 0),
    isReserved: (x, z, radius = 0) => blocked(x, z, radius) };
  return { plan, fields };
}

function fitApron(GE, batch, m, lights, edge, { side, along, half, kind, exits }) {
  const x = u => side * (edge + u), z = v => along + v;
  const box = (mat, u, y, v, w, h, d) =>
    batch.box(mat, [x(u), y, -z(v)], [w, h, d], 0, 0, [w, d]);
  function stripe(mat, u, v, a, b, w = .55) {
    const length = Math.hypot(a - u, b - v);
    batch.box(mat, [x((u + a) / 2), .053, -z((v + b) / 2)], [length, .01, w],
      0, Math.atan2(b - v, side * (a - u)), [length, w]);
  }
  const end = half - 18, start = min(...exits), finish = max(...exits);
  box(m.concrete, 155, .009, 0, 180, .018, 2 * end);
  box(m.asphalt, 66, .012, (start + finish) / 2, 25, .02, finish - start);
  box(m.asphalt, 239, .012, 0, 12, .02, 2 * end);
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
  for (let v = 24 - end; v < end - 20; v += 33) stripe(m.paint, 239, v, 239, v + 12, .34);
  for (let v = 18 - end; v < end - 14; v += 27)
    box(m.frame, 155, .022, v, 151, .006, .13);
  function stand(v, stop) {
    stripe(m.line, 66, v, stop, v);
    stripe(m.line, stop, v - 4, stop, v + 4, .8);
    for (const s of sides) {
      stripe(m.paint, 99, v + 18 * s, stop + 12, v + 18 * s, .38);
      stripe(m.paint, stop + 12, v + 11 * s, stop + 12, v + 18 * s, .38);
    }
  }
  function hangar(v) {
    stand(v, 143);
    box(m.concrete, 193, 6.8, v, 61, 13.6, 54);
    box(m.steel, 193, 14.4, v, 61, 2, 42);
    box(m.frame, 162, 5.9, v, 1.2, 11.8, 49);
    for (let j = -20; j <= 20; j += 8) {
      box(m.steel, 161, 5.6, v + j, 1.1, 11.2, 7.6);
      box(m.window, 160.36, 8.8, v + j, .26, 2.1, 7.1);
    }
    for (const s of sides) {
      batch.add(m.frame, new GE.BoxGeometry(66, 1.2, 29).rotateX(-s * .15), [x(193), 15.6, -z(v + s * 14)]);
      box(m.line, 160.7, 4.1, v + s * 25, 1, 8.2, .9);
      lights(x(160.1), 12.4, z(v + s * 19), 1.1, 0xfff3cd);
    }
  }
  if (kind === 'terminal') {
    box(m.concrete, 192, 7, 0, 42, 14, 164);
    box(m.window, 192, 10.7, 0, 45, 6.3, 166);
    box(m.frame, 190, 7.1, 0, 51, .9, 169);
    box(m.steel, 191, 14.6, 0, 53, 1.5, 173);
    for (let v = -80; v <= 80; v += 8) box(m.frame, 169, 10.6, v, 1.4, 6.4, .64);
    for (const v of [-54, 0, 54]) {
      stand(v, 121);
      box(m.frame, 153, 5.5, v, 38, 1, 7.4);
      box(m.window, 153, 7.4, v, 38, 3, 6.9);
      box(m.steel, 153, 9.2, v, 39, .75, 7.7);
      box(m.concrete, 137, 4.8, v, 7, 9.6, 8);
      box(m.frame, 182, 16.1, v, 12, 2, 18);
      for (const s of sides) box(m.steel, 182, 17.2, v + s * 4.3, 9.5, .42, 6.1);
    }
    box(m.concrete, 203, 21, -58, 11, 12, 12);
    box(m.window, 203, 29, -58, 19, 6, 20);
    for (const y of [26, 32]) box(m.frame, 203, y, -58, 22, 1.35, 23);
    box(m.steel, 203, 36, -58, .7, 8, .7);
    lights(x(203), 40, z(-58), 1.4, 0xff3625);
    for (const s of sides) hangar(s * 165);
  } else if (kind === 'hangars') {
    for (const v of [-111, -37, 37, 111]) hangar(v);
  } else {
    hangar(-69);
    for (const u of [165, 204]) for (const v of [23, 64]) {
      for (const [material, y, radius, height] of [[m.concrete, 7, 15, 14], [m.line, 11, 15.1, 1.4],
        [m.steel, 14, 15.6, 1], [m.frame, 15, 3, 1.2]])
        batch.add(material, new GE.CylinderGeometry(radius, radius, height, 18), [x(u), y, -z(v)]);
    }
  }
  // Baggage tugs and paired carts park between the marked aircraft stands.
  for (const [u, v] of kind === 'terminal' ? [[123, -27], [147, 27], [109, 107]] : [[121, 0]]) {
    box(m.asphalt, u, .025, v, 22, .012, 8);
    for (const s of sides) stripe(m.line, u - 10, v + 3.4 * s, u + 10, v + 3.4 * s, .36);
    for (const d of [-6, 0, 6]) {
      box(m.frame, u + d, .42, v, 4.4, .77, 2.8);
      box(d ? m.line : m.steel, u + d, 1.1, v, 5, .78, 2.65);
      box(d < 0 ? m.window : m.steel, u + d, 1.96, v, d < 0 ? 2.2 : 4.7, 1.22, 2.5);
    }
  }
  for (const s of sides) {
    const v = (end - 17) * s;
    box(m.steel, 157, 10, v, .55, 20, .55);
    box(m.frame, 157, 20, v, 2.5, 1.7, 7);
    for (const j of [-2, 0, 2]) lights(x(155.6), 20, z(v + j), 1.5, 0xfff4db);
  }
}

function dressField(GE, m, paintApproach, { surface, free, plot, service }, bulb, glow) {
  const group = new GE.Group(), batch = new GE.DressingBatch(), lamps = [];
  const { centerX, centerZ, height, heading, width, length } = surface, edge = width / 2;
  group.name = 'Flight / original airfield';
  group.position.set(centerX, height, -centerZ);
  group.rotation.y = -heading;
  function light(x, y, z, size, color) {
    lamps.push({ x, y, z, size, color });
  }
  function mark(x, z, w, d) {
    if (free(x, z, Math.hypot(w, d) / 2))
      batch.box(m.paint, [x, .084, -z], [w, .012, d], 0, 0, [w, d]);
  }
  if (width <= 6 || length <= 110) return group;
  paintApproach(surface, mark);
  if (service) for (const z of service.exits) {
    const { x, gap } = service;
    batch.box(m.asphalt, [x, .011, -z], [gap + 1, .022, 16], 0, 0, [gap, 16]);
    batch.box(m.line, [x, .04, -z], [gap - 2, .01, .44]);
    for (const s of sides) batch.box(m.paint, [x, .04, -z + s * 7], [gap - 2, .01, .45]);
  }
  for (const side of sides) {
    const taxiLink = z => (plot?.side === side && plot.exits.some(e => abs(z - plot.along - e) < 16)) ||
      (service?.side === side && service.exits.some(e => abs(z - e) < 10));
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
      if (taxiLink(z)) continue;
      if (free(x, z, 3)) light(x, .24, z, 1.12, length / 2 - abs(z) < 360 ? 0xffc364 : 0xfff5d6);
    }
    const approach = side * (length / 2 - 235);
    if (length > 800 && !taxiLink(approach) && free(side * (edge + 26), approach, 14))
      for (let i = 0; i < 4; i++)
        light(side * (edge + 17 + 6 * i), .45, approach, 2.2, i < 2 ? 0xff3620 : 0xfff5da);
    for (const end of sides) {
      const z = end * (length / 2 + 4);
      for (const n of [.24, .49, .74, .96]) if (free(side * edge * n, z, 2))
        light(side * edge * n, .09, z, 1.12, end > 0 ? 0xff3720 : 0x50ffb7);
    }
  }
  if (plot) fitApron(GE, batch, m, light, edge, plot);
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
    bulb.dispose();
    glow.dispose();
    group.clear();
  }
  try {
    terrain = buildOriginalTerrain(GE, plan, assets);
    structures = buildOriginalStructures(GE, plan, assets);
    group.add(terrain.group, structures.group);
    for (const field of fields) {
      field.group = dressField(GE, materials, paintApproach, field, bulb, glow);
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
        terrain.setQuality(high);
        structures.setQuality(high);
        quality = high;
      }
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
