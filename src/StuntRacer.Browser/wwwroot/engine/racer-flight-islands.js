import { clamp, mix, random } from './math.js';
import { dressDistrict } from './racer-flight-districts.js';

const { abs, cos, min, max, sin, PI } = Math;
const sides = [-1, 1];

// Island local coordinates remain east / north in metres until emission.
function sheet(GE, parent, name, material, translucent = false) {
  const xyz = [], uv = [], colors = [], index = [];
  return {
    grid(columns, rows, vertex) {
      for (let i = 0; i <= rows; i++) for (let j = 0; j <= columns; j++) {
        const [x, y, z, a, b, tint, alpha] = vertex(j / columns, i / rows, i);
        const n = xyz.length / 3;
        xyz.push(x, y, -z);
        uv.push(a, b);
        colors.push(tint.r, tint.g, tint.b);
        if (translucent) colors.push(alpha);
        if (i && j) index.push(n - columns - 2, n - columns - 1, n - 1, n - 1, n - columns - 1, n);
      }
    },
    finish() {
      if (!index.length) return;
      const g = new GE.BufferGeometry();
      g.setAttribute('position', new GE.Float32BufferAttribute(xyz, 3));
      g.setAttribute('uv', new GE.Float32BufferAttribute(uv, 2));
      g.setAttribute('color', new GE.Float32BufferAttribute(colors, translucent ? 4 : 3));
      g.setIndex(index);
      g.computeVertexNormals();
      const mesh = new GE.Mesh(g, material);
      mesh.name = `Flight / ${name}`;
      mesh.receiveShadow = !translucent;
      parent.add(mesh);
      return mesh;
    },
  };
}

function instances(GE, parent, name, geometry, material) {
  const items = [], size = new GE.Vector3(), tint = new GE.Color();
  return {
    add(x, y, z, w, h, d, color, angle = 0, slope = 0) {
      const matrix = new GE.Matrix4().makeRotationY(angle);
      if (slope) matrix.multiply(new GE.Matrix4().makeRotationZ(slope));
      matrix.scale(size.set(w, h, d)).setPosition(x, y, -z);
      items.push({ matrix, color });
    },
    finish() {
      if (!items.length) return;
      const mesh = new GE.InstancedMesh(geometry, material, items.length);
      mesh.name = `Flight / ${name}`;
      for (const [i, item] of items.entries()) {
        mesh.setMatrixAt(i, item.matrix);
        mesh.setColorAt(i, tint.setHex(item.color));
      }
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      parent.add(mesh);
      return mesh;
    },
  };
}

function pasture(GE, group, island, material, mesa) {
  const { width, length, height } = island;
  const grain = clamp(min(width, length) / 56, 5, 36);
  const columns = Math.ceil(width / grain), rows = Math.ceil(length / grain);
  const ground = sheet(GE, group, 'coastal meadow', material);
  const ink = new GE.Color(), scrub = new GE.Color(0x577044), hay = new GE.Color(0xa09860);
  const cliff = new GE.Color(mesa ? 0x967452 : 0xc0ae83), brush = new GE.Color(0x314d38);
  ground.grid(columns, rows, (u, v) => {
    const x = (u - .5) * width, z = (v - .5) * length;
    const a = .87 * x + .49 * z + 13 * cos(.026 * x - .053 * z);
    const b = .87 * z - .49 * x + 17 * sin(.035 * x + .014 * z);
    const patch = .51 + .21 * sin(.019 * a) + .17 * sin(.016 * b) + .12 * cos(.041 * x - .024 * z);
    const dry = clamp(.39 + .29 * sin(a * .0074) + .28 * cos(.0099 * b) + .4 * (patch - .5), 0, 1);
    ink.setHex(0x324e40).lerp(scrub, patch).lerp(hay, dry ** 1.5);
    const border = min(width / 2 - abs(x), length / 2 - abs(z));
    const dune = grain * (2.8 + 1.2 * cos(a * .02) + .7 * sin(.06 * b) + patch);
    const strand = clamp(.6 + .34 * sin(.031 * b) + .24 * cos(.035 * a), 0, 1);
    ink.lerp(brush, clamp(1 - border / (2 * dune), 0, 1));
    ink.lerp(cliff, clamp(1 - border / dune, 0, 1) * strand).multiplyScalar(.88 + patch * .29);
    // Never raise, dome or bevel a landing surface. Only the albedo varies.
    return [x, height, z, a / 37, b / 37, ink];
  });
  const colors = ground.finish().geometry.attributes.color.array, unshaded = colors.slice();
  // Keep the strongest local contact, not a compound shadow for every
  // overlapping crown. A dense stand must never black out the pasture.
  return (x, z, radius) => {
    const a = (x / width + .5) * columns, b = (z / length + .5) * rows;
    const w = radius * columns / width, d = radius * rows / length;
    for (let j = max(0, Math.ceil(b - d)); j <= min(rows, b + d); j++) {
      for (let i = max(0, Math.ceil(a - w)); i <= min(columns, a + w); i++) {
        const k = 3 * (j * (columns + 1) + i);
        const shade = 1 - .26 * max(0, 1 - ((i - a) / w) ** 2 - ((j - b) / d) ** 2);
        for (let n = k; n < k + 3; n++) colors[n] = min(colors[n], unshaded[n] * shade);
      }
    }
  };
}

function coast(GE, group, island, base, mesa, m, stones, rng, shade) {
  const { width, length, height } = island, relief = height - base;
  const walls = sheet(GE, group, 'rock strata', m.rock);
  const breakers = sheet(GE, group, 'shoals and breakers', m.surf, true);
  const steep = relief >= 24;
  const layers = steep ? [[0, 0x41463e], [.19, 0x746f5d], [.32, 0x988369], [.37, 0x746955],
    [.58, 0x655c4e], [.72, 0x9f8464], [.77, 0x80644d], [.94, 0xb69a79], [1, 0x67634e]] :
    [[0, 0x324344], [.36, 0x726e63], [.78, 0x91846e], [1, 0x717155]];
  const wash = [[0, 0x2b5e59, .9], [.055, 0xe3ffff, .96], [.093, 0x82cfbd, .86],
    [.32, 0x36afa7, .71], [.49, 0x5ac5b3, .73], [.52, 0xecffff, .86], [.549, 0x4bb6ad, .61],
    [.76, 0x168f9d, .48], [1, 0x267e97, 0]];
  const ink = new GE.Color(), lichen = new GE.Color(0x505736);
  for (const side of sides) for (const north of [false, true]) {
    const span = north ? width : length, edge = (north ? length : width) / 2;
    const count = Math.ceil(span / (mesa ? 3.6 : steep ? 13 : 18));
    const at = (u, d) => north ? [(u - .5) * (span + 2 * d), side * (edge + d)] :
      [side * (edge + d), (u - .5) * (span + 2 * d)];
    const phase = rng() * 91, ledge = min(40, relief * (mesa ? .34 : .68));
    const ribs = Array.from({ length: count + 1 }, (_, i) => {
      const a = i * span / count, fade = min(1, i / 4, (count - i) / 4);
      const furrow = fade * (.32 * sin(a * .085 + phase) + .23 * cos(.218 * a) + .42 * (rng() - .5));
      const seam = fade * (sin(.034 * a + phase) + .27 * sin(.112 * a) + .35 * furrow);
      return { furrow, seam, fade };
    });
    // Keep the lip on the actual deck. Undercut the softer beds and let
    // talus collect in fans below the buttresses, not in horizontal stripes.
    walls.grid(count, layers.length - 1, (u, v, i) => {
      const [t, tint] = layers[i], along = span * u;
      const { furrow, seam, fade } = ribs[Math.round(u * count)];
      const y = base + relief * (t + .094 * seam * sin(t * PI));
      const talus = max(0, 1 - t * (2.7 + seam));
      const d = ledge * ((1 - t) ** .56 * (.65 + .78 * furrow + .13 * cos(24 * t)) + .64 * talus);
      const [x, z] = at(u, d);
      ink.setHex(tint).lerp(lichen, max(0, .48 * seam + .28 * cos(.18 * along + 5 * t)));
      ink.multiplyScalar(.86 + .37 * furrow + .3 * rng() * fade);
      return [x, y, z, (along + y * .13) / 14, y / 14, ink];
    });
    if (!mesa) breakers.grid(count, wash.length - 1, (u, v, i) => {
      const [t, color, opacity] = wash[i], a = span * u;
      const { fade, furrow } = ribs[Math.round(u * count)];
      const swell = .49 * sin(.009 * a + phase) + .17 * cos(.027 * a) + .06 * furrow;
      const reach = (width > 1800 ? 193 : 83) * (1 + fade * swell);
      const [x, z] = at(u, .67 * ledge + t * reach);
      const foam = i === 5 ? clamp(.24 + .42 * cos(.052 * a + phase) + .21 * furrow, .04, .59) : 1;
      return [x, base + .035, z, u, v, ink.setHex(color), opacity * foam * (.66 + .34 * rng())];
    });
    for (let i = 0; i < count; i += mesa ? 3 : 4) {
      const u = min(1, (i + rng()) / count);
      const { furrow, seam } = ribs[i];
      const spur = clamp(.53 + .47 * sin(u * span * .019 + phase) + .35 * furrow, 0, 1);
      if (steep) {
        // Twisted, tapering rock spines. Each has its own crown and
        // bedding; a single extruded wall reads as a crate from the air.
        const r = (mesa ? 11 : 15) * (.71 + rng());
        const h = relief * clamp(.74 + .27 * furrow + .13 * seam + .21 * rng(), .31, .994);
        const [cx, cz] = at(u, .24 * ledge);
        const slices = [0, .18, .44, .72, .89, .97, 1];
        const prism = Array.from({ length: 7 }, () => .74 + .44 * rng());
        const shelves = slices.map(() => .83 + .33 * rng());
        walls.grid(7, slices.length - 1, (a, v, j) => {
          const t = slices[j], phi = a * PI * 2 + .31 * t + i;
          const n = prism[Math.round(a * 7) % 7];
          const radius = r * n * (1 - .59 * t + .69 * (1 - t) ** 4) * (t === 1 ? 0 : shelves[j]);
          const x = cx + cos(phi) * radius + t * r * furrow;
          const z = cz + sin(phi) * radius + t * r * .4 * seam;
          const y = base + h * (t + .079 * sin(t * PI) * cos(phi - i));
          ink.setHex(layers[j === 6 ? 8 : j + 1][1]).multiplyScalar((.7 + .39 * rng()) * n);
          return [x, y, z, (a * r * 6 + y * .18) / 12, y / 12, ink];
        });
        if (spur > .31 || u < .12 || u > .89) {
          const [x, z] = at(u, -r * (.24 + rng()));
          const h = r * (.13 + .47 * rng());
          stones.add(x, height - h * .21, z, r, h, r * .89, 0x897862, rng() * PI);
          shade(x, z, r * 1.45);
        }
      }
      if (spur < .22 && !mesa) continue;
      const n = (mesa ? 4 : 2) + Math.round(3 * spur);
      for (let k = 0; k < n; k++) {
        const r = (2 + (1 - k / n) * (steep ? 16 : 21)) * (.65 + rng() * .58);
        const h = min(relief * .42, r * (.34 + rng() * .56));
        const reach = mesa ? 32 : steep ? 44 : 14 + spur * 67;
        const [x, z] = at(u + (rng() - .5) * 2.9 / count, ledge + k / n * reach * (.44 + .56 * spur));
        stones.add(x, base + .05 * h, z, r, h, r * .68, rng() < .5 ? 0x746d5e : 0x484b46, rng() * PI);
      }
    }
  }
  walls.finish();
  breakers.finish();
}

function hipRoof(GE) {
  const g = new GE.BufferGeometry();
  g.setAttribute('position', new GE.Float32BufferAttribute([
    -.5, 0, .5, .5, 0, .5, .5, 0, -.5, -.5, 0, -.5, -.31, 1, 0, .31, 1, 0,
  ], 3));
  g.setIndex([0, 1, 4, 1, 5, 4, 1, 2, 5, 2, 3, 5, 3, 4, 5, 3, 0, 4, 3, 2, 1, 3, 1, 0]);
  g.computeVertexNormals();
  return g;
}

// Six overlapping sprays use Outdoor's cutout pine atlas. The upper two
// tilt across the trunk so the silhouette also holds up from overhead.
function windbreakCrown(GE) {
  const position = [], normal = [], uv = [], color = [], index = [];
  for (let i = 0; i < 6; i++) {
    const a = i * 2.4, top = i >= 4;
    for (const v of sides) for (const u of sides) {
      const across = u * (top ? .83 : v < 0 ? 1 : .64);
      const along = v * (top ? .81 : .22);
      const x = cos(a) * across + sin(a) * along, z = sin(a) * across - cos(a) * along;
      const y = top ? .66 + .19 * v + .08 * u : .56 + .406 * v + .036 * u;
      position.push(x, y, z);
      normal.push(x * .56, y + .16, z * .56);
      uv.push((u + 1) / 2, (v + 1) / 2);
      const gain = .69 + y * .76;
      color.push(gain, gain, gain);
    }
    const j = 4 * i;
    index.push(j, j + 1, j + 2, j + 2, j + 1, j + 3);
  }
  const g = new GE.BufferGeometry();
  g.setAttribute('position', new GE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new GE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new GE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new GE.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  return g;
}

function inside(rect, x, z, margin, apron = 0, extension = margin) {
  const a = x - rect.centerX, b = z - rect.centerZ;
  const c = cos(rect.heading), s = sin(rect.heading), u = a * c - b * s;
  return u > -rect.width / 2 - margin && u < rect.width / 2 + margin + apron &&
    abs(a * s + b * c) < rect.length / 2 + extension;
}

function grove(GE, group, island, world, kind, sites, plan, m, foliage, rng, shade) {
  const { width, length, height, heading, centerX, centerZ } = island;
  const c = cos(heading), s = sin(heading), tall = [], shadowOrder = [];
  const { crown, trunk, leaves, nursery, shadeDisc } = foliage;
  const canopy = instances(GE, group, 'windbreaks', crown, leaves);
  const stems = instances(GE, group, 'windbreak trunks', trunk, m.timber);
  const shadows = instances(GE, group, 'canopy shade', shadeDisc, m.surf);
  const runs = world.landingSurfaces, higher = world.islands.filter(other => other.height > height);
  const green = [0xadcfc2, 0xd5edd1, 0xffefb9, 0xb3e2cd, 0xfff7c2, 0xe6e9c1];
  const { trees, corridors, occupied } = plan;
  const mesa = kind === 'mesa';
  const clumps = mesa ? 0 : clamp(Math.ceil(width * length / 114000), 7, 53);
  const radius = clamp(min(width, length) * .1, 19, 99);
  for (let i = 0; i < clumps; i++) {
    const cx = (rng() - .5) * width, cz = (rng() - .5) * length;
    if (kind === 'duel' && cz < -170 || kind === 'bay' && cz < -2550) continue;
    for (let j = 0; j < 44; j++) {
      const a = rng() * PI * 2, r = radius * Math.sqrt(rng());
      const x = cx + cos(a) * r, z = cz + sin(a) * r * .76;
      trees.push([x, z, 15 + rng() * 14 - 6 * r / radius]);
    }
  }
  // Balanced shortens the buffers. Mix the stands first so no whole
  // shelterbelt or neighbourhood disappears on a quality change.
  for (let i = trees.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [trees[i], trees[j]] = [trees[j], trees[i]];
  }
  const limit = kind === 'bay' || kind === 'duel' ? 52 : 28;
  for (const [x, z, h] of trees) {
    const edge = min(width / 2 - abs(x), length / 2 - abs(z));
    if (edge < h * .4 || mesa && Math.hypot(x, z) < 57) continue;
    const px = centerX + c * x + s * z, pz = centerZ - s * x + c * z;
    if (runs.some(field => inside(field, px, pz, 86, 130, 215)) ||
        higher.some(other => inside(other, px, pz, 37)) ||
        sites.some(p => abs(p.x - x) < p.width / 2 + 14 && abs(p.z - z) < p.width / 2 + 14) ||
        occupied.some(([a, b, w, d]) => abs(a - x) < w && abs(b - z) < d)) continue;
    if (corridors.some(p => {
      const a = x - p.x, b = z - p.z;
      const t = clamp((a * p.dx + b * p.dz) / (p.dx * p.dx + p.dz * p.dz), 0, 1);
      return (a - t * p.dx) ** 2 + (b - t * p.dz) ** 2 < (p.edge + 3) ** 2;
    })) continue;
    shade(x, z, h * 1.04);
    const a = rng() * PI * 2, w = h * (.32 + .25 * rng());
    if (nursery && tall.length < limit && rng() < .2) tall.push({ x, z, h, w, edge });
    else {
      canopy.add(x, height, z, w, h, w * .88, green[Math.floor(rng() * green.length)], a);
      stems.add(x, height - .1, z, h * .028, h * .68, h * .028, 0x674c39, a);
      shadowOrder.push({ x, z, h, w, edge });
    }
  }
  // Nursery pines survive every quality change. Put their shade first,
  // then match the exact prefix of paired far crowns and trunks.
  for (const { x, z, h, w, edge } of tall.concat(shadowOrder)) {
    const dir = .61 + heading, radius = min(edge, h * 1.22);
    shadows.add(x + cos(dir) * radius * .36, height + .036, z + sin(dir) * radius * .36,
      radius * .64, 1, min(radius * .54, w * 1.3), 0x192a29, dir);
  }
  if (tall.length) {
    const { trunks, branches, crowns, plant } = nursery(tall.length);
    for (const { x, z, h } of tall) plant(x, height, -z, h, h * .38, h * .023, rng() < .56);
    for (const mesh of [trunks, branches, crowns]) {
      mesh.name = 'Flight / coastal pines';
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
  return { mesh: canopy.finish(), stems: stems.finish(), shade: shadows.finish(), trees: tall.length };
}

export function buildFlightIslands(GE, world, lots, assets) {
  const group = new GE.Group(), stands = [], rng = random(20993);
  group.name = 'Flight / authored islands';
  const solid = options => new GE.MeshStandardMaterial({ roughness: .89, ...options });
  const m = {
    turf: solid({ vertexColors: true, map: assets?.grass ?? null,
      color: assets?.grass ? new GE.Color(3.43, 3.29, 10.8) : 0xffffff }),
    rock: solid({ vertexColors: true, map: assets?.gravel ?? null, side: GE.DoubleSide, flatShading: true }),
    boulder: solid({ map: assets?.gravel ?? null, flatShading: true }),
    road: solid({ vertexColors: true, map: assets?.gravel ?? null }),
    surf: new GE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false,
      side: GE.DoubleSide, forceSinglePass: true }),
    stone: solid({ flatShading: true }), glass: solid({ roughness: .33, metalness: .26 }), timber: solid({}),
  };
  const response = GE.makeResponse(383, 'plaster', 2), weather = GE.makeWeather(424, 2);
  response.repeat.set(5, 5);
  GE.applyOutdoorResponse(m.turf, response, weather, .37);
  GE.applyOutdoorResponse(m.rock, response, weather, .82);
  GE.applyOutdoorResponse(m.boulder, response, weather, .65);
  GE.applyOutdoorResponse(m.road, response, weather, .29);
  const cube = new GE.BoxGeometry(), rock = new GE.SphereGeometry(1, 5, 3);
  const roof = hipRoof(GE), drum = new GE.CylinderGeometry(1, 1, 1, 14);
  const shadeDisc = new GE.CircleGeometry(1, 6).rotateX(-PI / 2);
  const alpha = new GE.Float32BufferAttribute(shadeDisc.attributes.position.count * 4, 4);
  for (let i = 0; i < alpha.count; i++) alpha.setXYZW(i, 1, 1, 1, i ? 0 : .64);
  shadeDisc.setAttribute('color', alpha);
  const crown = windbreakCrown(GE), trunk = new GE.CylinderGeometry(.47, 1, 1, 3, 1, true).translate(0, .5, 0);
  const nursery = assets?.wood && assets?.leaves && GE.nursery(false, assets.wood, assets.leaves);
  const foliage = { crown, trunk, nursery, shadeDisc, leaves: assets?.leaves ?? m.timber };
  for (const island of world.islands) {
    const parent = new GE.Group();
    parent.position.set(island.centerX, 0, -island.centerZ);
    parent.rotation.y = -island.heading;
    group.add(parent);
    const base = world.islands.reduce((base, other) => other.height < island.height &&
      inside(other, island.centerX, island.centerZ, 0)
      ? max(base, other.height) : base, world.seaHeight);
    const mesa = base > world.seaHeight;
    const { width, length } = island;
    const kind = mesa ? 'mesa' : width === 4000 && length === 6000 ? 'bay' :
      width === 2200 && length === 4550 ? 'duel' : width === 1150 && length === 1700 ? 'strip' : 'key';
    const stock = {
      stones: instances(GE, parent, 'shore rocks', rock, m.boulder),
      houses: instances(GE, parent, 'harbor town', cube, m.stone),
      roofs: instances(GE, parent, 'hipped roofs', roof, m.stone),
      glass: instances(GE, parent, 'ribbon windows', cube, m.glass),
      drums: instances(GE, parent, 'silos and lanterns', drum, m.stone),
      lanes: sheet(GE, parent, 'island lanes', m.road),
      crops: sheet(GE, parent, 'cultivated fields', m.turf),
    };
    const shade = pasture(GE, parent, island, m.turf, mesa);
    coast(GE, parent, island, base, mesa, m, stock.stones, rng, shade);
    const sites = lots.filter(lot => lot.island === island).map(lot =>
      ({ ...lot, x: lot.x - island.centerX, z: lot.z - island.centerZ }));
    const plan = dressDistrict(GE, island, sites, kind, { ...stock, shade, sea: world.seaHeight }, rng);
    for (const layer of Object.values(stock)) layer.finish();
    stands.push(grove(GE, parent, island, world, kind, sites, plan, m, foliage, rng, shade));
  }
  let trees = 0, disposed = false;
  return {
    group,
    setQuality(high) {
      trees = 0;
      for (const { mesh, stems, shade, trees: pines } of stands) {
        if (mesh) stems.count = mesh.count = Math.ceil(mesh.instanceMatrix.count * (high ? 1 : .69));
        if (shade) shade.count = pines + (mesh?.count ?? 0);
        trees += pines + (mesh?.count ?? 0);
      }
    },
    diagnostics() { return { islands: world.islands.length, trees, townSites: lots.length }; },
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      const geometry = new Set([cube, crown, trunk, rock, roof, drum, shadeDisc]);
      group.traverse(node => {
        if (node.isInstancedMesh) node.dispose();
        if (node.geometry) geometry.add(node.geometry);
      });
      for (const g of geometry) g.dispose();
      for (const material of Object.values(m)) material.dispose();
      response.dispose(); weather.dispose();
    },
  };
}
