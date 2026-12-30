import { atlasHash, atlasPattern } from '../world-atlas-scenery.js';
import { drape, drawLine, dryCrown, sampleAtlasTile, scenerySites } from '../world-atlas-geometry.js';
import { facadeSheet } from './racer-outdoor-surfaces.js';
import { applyBuildingFinish } from './mapped-elevations.js';
import { applyFlightLanes } from './racer-outdoor-terrain.js';

// Keep only a perpendicular entrance onto an emitted surface street.
// Never connect two fragments or invent a road from a point or label.
export function address(site, ax, az, bx, bz, width) {
  const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
  if (length < 9) return;
  const u = dx / length, v = dz / length, x = site.x - ax, z = site.z - az;
  const station = x * u + z * v, offset = z * u - x * v;
  const gap = Math.abs(offset) - width, run = Math.min(station, length - station);
  if (run < 4 || gap < 9 || gap > 34 || gap >= (site.street?.gap ?? Infinity)) return;
  site.street = { u, v, side: Math.sign(offset), gap, run };
}

function parcel(site, tile, region, tropical) {
  if (!site?.street || site.cover || site.blocked || site.room < 7.5) return;
  const { u, v, side, gap, run } = site.street;
  if (site.wall < gap + 4 || region.forest?.runwayExcluded(site.x, site.z, 36)) return;
  const x = site.x - tile.x, z = site.z - tile.z;
  if (!dryCrown(tile, x, z, gap + 7)) return;
  const { gx, gz } = site, seed = atlasHash(gx, gz, 581), age = atlasHash(gx, gz, 912);
  const inner = (site.town ?? 0) > .46 || region.forest?.cities.some(c => (site.x - c.x) ** 2 + (site.z - c.z) ** 2 < 2400 ** 2);
  const block = atlasPattern(site.x, site.z, 256);
  if (region.forest && block < .47 || !inner && block < (tropical ? .23 : .32)) return;
  const wide = inner && age < .67 || tropical && seed < .42;
  const radius = Math.min(site.room - .8, (wide ? 11 : 8) + 4 * seed);
  let w = .76 * radius, d = .62 * radius;
  const corner = (s, t) => [x + u * s - v * side * t, z + v * s + u * side * t];
  const heights = () => [[w, d], [w, -d], [-w, d], [-w, -d], [0, 0]].map(([s, t]) =>
    sampleAtlasTile(tile, ...corner(s, t)));
  let cuts = heights();
  if (Math.max(...cuts) - Math.min(...cuts) > 5 && w > 6.5) {
    w *= .71;
    d *= .71;
    cuts = heights();
  }
  const top = Math.max(...cuts), bottom = Math.min(...cuts) - 1;
  if (top - bottom > 7 || top > 3000 || region.forest && bottom < 2) return;
  const flat = wide ? age < (tropical ? .24 : .39) : age < .13;
  const floors = flat ? 3 + Math.floor(seed * (inner ? 4 : 2)) : 2 + Math.floor(seed * (tropical ? 2.6 : 1.7));
  const roof = top + floors * 3.35;
  const apron = Math.min(run, w + 3), throat = flat ? Math.min(w, apron * .9) : 2.65;
  const drive = [corner(-throat, -gap), corner(throat, -gap), corner(w, -d + .2), corner(-w, -d + .2)];
  const walk = [corner(-apron, -gap - .15), corner(apron, -gap - .15),
    corner(apron, -gap + 2.6), corner(-apron, -gap + 2.6)];
  const bays = [];
  if (flat && gap - d > 10 && throat > 5) for (const s of [-4.2, -1.4, 1.4, 4.2]) {
    const front = -gap + 3;
    bays.push([corner(s, front), corner(s + .23, front), corner(s + .23, front + 5), corner(s, front + 5)]);
  }
  return { x, z, w, d, u, v, side, gap, top: roof, bottom, flat, seed, age, drive, walk, bays };
}

export function* planNeighborhood(lots, tile, region, tropical, sites, grid) {
  // A coprime stride spreads the cap over all 64 rows. Reserve each
  // home's yard and entrance before choosing the next home or a tree.
  for (let k = 0; k < sites.length && lots.length < (region.forest ? 46 : 74); k++) {
    if (!(k & 31)) yield;
    const site = sites[k * 73 % sites.length], lot = parcel(site, tile, region, tropical);
    if (!lot) continue;
    lots.push(lot);
    const { x, z } = site, { w, d, u, v, side, gap } = lot;
    yield* scenerySites(sites, grid, [x, z, x, z], gap + 28, other => {
      const dx = other.x - x, dz = other.z - z;
      const a = Math.abs(dx * u + dz * v), b = (dz * u - dx * v) * side;
      const distance = Math.hypot(Math.max(0, a - w - 1), Math.max(0, b - d - 1, -gap - b));
      other.room = Math.min(other.room ?? Infinity, distance);
      if (distance < 3) other.blocked = true;
    });
  }
}

// One wrap of the existing facade sheet and a hipped cap per lot. Roof
// pitch, bays, wall colours and storeys vary independently from lot size.
export function neighborhoodKit(GE) {
  const body = new GE.BoxGeometry(), { uv } = body.attributes;
  const course = new GE.Float32BufferAttribute(uv.count * 3, 3);
  for (let i = 0; i < uv.count; i++) {
    // The mapped wall shader interpolates floor number (not a UV) and
    // metres below the coping; only the first floor uses the lobby print.
    course.setXYZ(i, 2, 3 * uv.getY(i), 10.5 * (1 - uv.getY(i)));
    uv.setXY(i, uv.getX(i) * .625, uv.getY(i) * .375);
  }
  body.setAttribute('courseData', course);
  const hip = new GE.BufferGeometry();
  hip.setAttribute('position', new GE.Float32BufferAttribute([
    -.5, 0, -.5, .5, 0, -.5, .5, 0, .5, -.5, 0, .5, -.32, 1, 0, .32, 1, 0,
  ], 3));
  hip.setIndex([0, 4, 1, 1, 4, 5, 1, 5, 2, 2, 5, 3, 3, 5, 4, 3, 4, 0]);
  hip.computeVertexNormals();
  const courses = new GE.Float32BufferAttribute(18, 3);
  for (let i = 0; i < 6; i++) courses.setXYZ(i, 18 * hip.attributes.position.getX(i), 14 * hip.attributes.position.getZ(i), 3);
  hip.setAttribute('courseData', courses);
  const map = facadeSheet(GE, 2), wall = new GE.MeshStandardMaterial({ map, roughness: .84 });
  applyBuildingFinish(wall, false);
  const roof = new GE.MeshStandardMaterial({ roughness: .82, flatShading: true });
  applyBuildingFinish(roof, true);
  const caps = new GE.MeshStandardMaterial({ roughness: .66, metalness: .08 });
  const shade = new GE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  const paving = new GE.MeshStandardMaterial({ vertexColors: true, roughness: .92 });
  const local = new GE.MeshStandardMaterial({ vertexColors: true, roughness: .84 });
  applyFlightLanes(local, 2);
  const chart = new GE.MeshBasicMaterial({ color: 0xd4dbca, toneMapped: false });
  return { body, hip, wall, roof, caps, shade, paving, local, chart, dispose() {
    for (const item of [body, hip, map, wall, roof, caps, shade, paving, local, chart]) item.dispose();
  } };
}

export function pavementBatch(GE, shadow = false, road = false) {
  const xyz = [], colours = [], indices = [], uv = [], corners = new Map();
  return {
    corners, lanes: road ? [] : null,
    floatCount: 0,
    triangle(a, b, c, tone) {
      this.floatCount += 30;
      for (const [x, y, z] of [a, c, b]) {
        const key = Math.round(x * 1000) * 4194304 + Math.round(z * 1000);
        if (!corners.has(key)) {
          corners.set(key, xyz.length / 3);
          xyz.push(x, y, -z);
          if (shadow) colours.push(.009, .018, .025, tone(x, z));
          else if (road) {
            const lane = this.lanes.at(-1), dx = x - lane.x, dz = z - lane.z;
            uv.push((dz * lane.u - dx * lane.v) / lane.width, lane.along + dx * lane.u + dz * lane.v);
            colours.push(.063, .067, .069);
          }
          else colours.push(tone.r, tone.g, tone.b);
        }
        indices.push(corners.get(key));
      }
    },
    bytes: () => xyz.length * (shadow ? 4 : 8) + (colours.length + uv.length) * 4 + indices.length * 2,
    mesh(material, name) {
      const geometry = new GE.BufferGeometry();
      geometry.setAttribute('position', new GE.Float32BufferAttribute(xyz, 3));
      geometry.setAttribute('color', new GE.Float32BufferAttribute(colours, shadow ? 4 : 3));
      if (road) geometry.setAttribute('uv', new GE.Float32BufferAttribute(uv, 2));
      geometry.setIndex(indices);
      if (!shadow) geometry.computeVertexNormals();
      const mesh = new GE.Mesh(geometry, material);
      mesh.name = name;
      return mesh;
    },
  };
}

// The bounded native survey prioritizes expressways. Recover only local
// OSM ways it did not submit, using the same cuts, heights and wet mask.
export function* minorStreet(batch, tile, part, entry, resume) {
  if (batch.floatCount >= 30 * 560) return;
  const added = new Map();
  yield* drawLine(batch, tile, part, entry, null, 30 * 560, 2, added, resume);
  return added.get(entry);
}

function* contact(mesh, tile, lot) {
  const { x, z, w, d, u, v, top, bottom } = lot, h = top - bottom;
  const cx = x + .33 * h, cz = z + .23 * h;
  const width = w + Math.abs(.33 * u + .23 * v) * h + 2, depth = d + Math.abs(.23 * u - .33 * v) * h + 2;
  const point = (a, b) => [cx + a * u * width - b * v * depth, cz + a * v * width + b * u * depth];
  const rim = [point(-1, -1), point(1, -1), point(1, 1), point(-1, 1)];
  const opacity = (a, b) => .69 * Math.max(0, Math.min(1, 3 * (1 - Math.max(
    Math.abs((a - cx) * u + (b - cz) * v) / width, Math.abs((b - cz) * u - (a - cx) * v) / depth))));
  mesh.corners.clear();
  for (let i = 0; i < 4; i++)
    yield* drape(mesh, tile, [[cx, cz], rim[i], rim[(i + 1) % 4]], .24, opacity, 0, Infinity);
}

export function* buildNeighborhood(GE, kit, page, lots, tropical, streets) {
  const { group, tile } = page;
  const streetBytes = streets.bytes();
  if (streetBytes) {
    page.minor = streets.mesh(kit.local, 'Flight / local streets');
    group.add(page.minor);
  }
  if (!lots.length) return streetBytes;
  const walls = new GE.InstancedMesh(kit.body, kit.wall, lots.length);
  const roofs = new GE.InstancedMesh(kit.hip, kit.roof, lots.length);
  const caps = new GE.InstancedMesh(kit.body, kit.caps, lots.length);
  walls.name = 'Flight / street infill';
  roofs.name = 'Flight / street roofs';
  caps.name = 'Flight / street chimneys';
  group.add(walls, roofs, caps);
  const pavement = pavementBatch(GE), shade = pavementBatch(GE, true);
  const matrix = new GE.Matrix4(), size = new GE.Vector3(), tint = new GE.Color();
  const stucco = tropical ? [0xffdfba, 0xf8b48c, 0xffeed1, 0xe5b272] : [0xbbaca0, 0xc7b4a0, 0xb6bfc5, 0xefdbbd];
  const tileColours = tropical ? [0xc75730, 0xde8248, 0xa74432, 0xd17340] : [0x495364, 0x726057, 0x637170, 0x824e42];
  const concrete = tropical ? [0xd7cab6, 0xb5ada4, 0xc1b598] : [0x7a8184, 0xb6aea0, 0x989b98];
  for (let i = 0; i < lots.length; i++) {
    if (streetBytes + pavement.bytes() + shade.bytes() + 228 * lots.length > 122000) {
      walls.count = roofs.count = caps.count = i;
      break;
    }
    yield;
    const { x, z, w, d, u, v, top, bottom, flat, seed, age, drive, walk, bays } = lots[i];
    const yaw = Math.atan2(v, u), h = top - bottom;
    walls.setMatrixAt(i, matrix.makeRotationY(yaw).scale(size.set(w * 2, h, d * 2)).setPosition(x, bottom + h / 2, -z));
    walls.setColorAt(i, tint.setHex(stucco[Math.floor(seed * stucco.length)]).multiplyScalar(1.52));
    const pitch = flat ? .56 : d * (.48 + .24 * age);
    roofs.setMatrixAt(i, matrix.makeRotationY(yaw).scale(size.set(w * 2 + .76, pitch, d * 2 + .76)).setPosition(x, top, -z));
    const palette = flat ? concrete : tileColours;
    roofs.setColorAt(i, tint.setHex(palette[Math.floor(age * palette.length)]));
    const shift = (age - .5) * w;
    caps.setMatrixAt(i, matrix.makeRotationY(yaw).scale(size.set(flat ? .73 * w : 1.35, pitch + 1.18, flat ? .62 * d : 1.21))
      .setPosition(x + shift * u, top + .5 * pitch + .5, -z - shift * v));
    caps.setColorAt(i, tint.setHex(flat ? 0x65686b : 0x925445));
    pavement.corners.clear();
    yield* drape(pavement, tile, drive, .12, tint.setHex(flat ? 0x797979 : 0xa69c8c), 0, Infinity);
    pavement.corners.clear();
    yield* drape(pavement, tile, walk, .17, tint.setHex(tropical ? 0xcbb69f : 0xb8b5ab), 0, Infinity);
    for (const line of bays) yield* drape(pavement, tile, line, .20, tint.setHex(0xe5e1cf), 0, Infinity);
    yield* contact(shade, tile, lots[i]);
  }
  const walks = pavement.mesh(kit.paving, 'Flight / forecourts');
  const shadows = shade.mesh(kit.shade, 'Flight / street contact');
  group.add(walks, shadows);
  page.apron = walks.geometry;
  page.contact = shadows.geometry;
  page.lots = walls.count;
  return streetBytes + pavement.bytes() + shade.bytes() + 228 * lots.length;
}
