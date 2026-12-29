import { clamp, mix, random } from './math.js';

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
    add(x, y, z, w, h, d, color, angle = 0) {
      const matrix = new GE.Matrix4().makeRotationY(angle).scale(size.set(w, h, d)).setPosition(x, y, -z);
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
  const grain = clamp(min(width, length) / 64, 5, 32);
  const columns = Math.ceil(width / grain), rows = Math.ceil(length / grain);
  const ground = sheet(GE, group, 'coastal meadow', material);
  const ink = new GE.Color(), scrub = new GE.Color(0x526a42), hay = new GE.Color(0xb1a366);
  const cliff = new GE.Color(mesa ? 0xa97a51 : 0xd5bd8b);
  ground.grid(columns, rows, (u, v) => {
    const x = (u - .5) * width, z = (v - .5) * length;
    const a = .87 * x + .49 * z + 13 * cos(.026 * x - .053 * z);
    const b = .87 * z - .49 * x + 17 * sin(.035 * x + .014 * z);
    const patch = .51 + .21 * sin(.019 * a) + .17 * sin(.016 * b) + .12 * cos(.041 * x - .024 * z);
    const dry = clamp(.39 + .29 * sin(a * .0074) + .28 * cos(.0099 * b) + .4 * (patch - .5), 0, 1);
    ink.setHex(0x324e40).lerp(scrub, patch).lerp(hay, dry ** 1.5);
    const border = min(width / 2 - abs(x), length / 2 - abs(z));
    const dune = grain * (2.7 + 1.5 * cos(a * .02) + 1.6 * patch);
    ink.lerp(cliff, clamp(1.23 - border / dune, 0, 1)).multiplyScalar(.88 + patch * .29);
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

function coast(GE, group, island, base, mesa, m, stones, rng) {
  const { width, length, height } = island, relief = height - base;
  const walls = sheet(GE, group, 'rock strata', m.rock);
  const breakers = sheet(GE, group, 'shoals and breakers', m.surf, true);
  const strata = [0x3d3b34, 0x655340, 0x7f705b, 0x927251, 0xba8a58, 0x775f4d, 0x654f40,
    0x987656, 0xc29769, 0x8d694c, 0x534735];
  const levels = [0, .083, .14, .33, .35, .48, .52, .71, .76, .945, 1];
  const wash = [[0, 0x507773, .92], [.09, 0xdff9f1, .92], [.17, 0x92d6bc, .71],
    [.36, 0x49bcab, .59], [.40, 0xd6faff, .57], [.47, 0x3eacaf, .48], [1, 0x2990a0, 0]];
  const ink = new GE.Color();
  for (const side of sides) for (const north of [false, true]) {
    const span = north ? width : length, edge = (north ? length : width) / 2;
    const count = Math.ceil(span / (relief > 60 ? 5 : relief > 20 ? 10 : 18));
    const at = (u, d) => north ? [(u - .5) * (span + 2 * d), side * (edge + d)] :
      [side * (edge + d), (u - .5) * (span + 2 * d)];
    const phase = rng() * 91, ledge = min(17, relief * .44);
    const ribs = Array.from({ length: count + 1 }, () => rng());
    walls.grid(count, levels.length - 1, (u, v, i) => {
      const t = levels[i], along = span * u, fade = min(1, u * 15, (1 - u) * 15);
      const f = mix(.5, ribs[Math.round(u * count)], fade);
      const seam = fade * (sin(.05 * along + phase) + .34 * sin(.116 * along - phase));
      const y = base + relief * (t + .052 * seam * sin(t * PI));
      const d = ledge * (1 - t) * (.45 + .68 * f + .26 * seam + .28 * sin(27 * t));
      const [x, z] = at(u, d);
      ink.setHex(strata[i]).multiplyScalar(.65 + .56 * f + rng() * .23);
      return [x, y, z, (along + y * .23) / 17, y / 17, ink];
    });
    if (!mesa) breakers.grid(count, wash.length - 1, (u, v, i) => {
      const [t, color, opacity] = wash[i], a = span * u;
      const swell = .52 * sin(a * .021 + phase) + .21 * cos(a * .083) + .12 * sin(a * .25);
      const wave = 1 + min(1, u * 12, (1 - u) * 12) * swell;
      const [x, z] = at(u, ledge + t * 85 * wave);
      return [x, base + .035, z, u, v, ink.setHex(color), opacity * (.59 + .4 * rng())];
    });
    for (let i = 0; i < count; i++) {
      const u = (i + rng()) / count;
      if (sin(u * span * .021 + phase) + rng() < .16) continue;
      const r = 2 + 14 * rng(), h = min(relief * .4, r * (.4 + rng()));
      const [x, z] = at(u, ledge + rng() * r);
      stones.add(x, base + .06 * h, z, r, h, r * .77, rng() < .5 ? 0x6e6253 : 0x494942, rng() * PI);
    }
  }
  walls.finish();
  breakers.finish();
}

function township(GE, group, island, lots, m, cube, rng) {
  const { height: y, width, length } = island;
  const houses = instances(GE, group, 'harbor town', cube, m.stone);
  const glass = instances(GE, group, 'ribbon windows', cube, m.glass);
  const lanes = instances(GE, group, 'island lanes', cube, m.stone);
  const walls = [0xc5b69e, 0xa7ada7, 0x999894, 0x9b7463, 0x7e949d], roofs = [0xaf5840, 0x59646b, 0x7d6355];
  const sites = lots.filter(lot => lot.island === island).map(lot =>
    ({ ...lot, x: lot.x - island.centerX, z: lot.z - island.centerZ }));
  const route = (x, z, endX, endZ, w) => {
    const dx = endX - x, dz = endZ - z, angle = Math.atan2(dz, dx), d = Math.hypot(dx, dz);
    lanes.add(x + dx / 2, y + .007, z + dz / 2, d + 4, .012, w + 5, 0xb8a780, angle);
    lanes.add(x + dx / 2, y + .018, z + dz / 2, d, .008, w, 0x54595a, angle);
  };
  const arterial = width * .087, outer = width * .39, end = length * .427;
  const city = sites.length > 8 && width >= 3000;
  if (city) for (const s of sides) {
    route(s * arterial, -end, s * arterial, end, 19);
    route(-outer, s * end, outer, s * end, 21);
    route(s * outer, -end, s * outer, end, 15);
  }
  for (const { x, z, width: w, height: h } of sites) {
    const d = w * (.53 + rng() * .36), side = Math.sign(x), color = walls[Math.floor(rng() * walls.length)];
    if (city) route(side * arterial, z + d * .5 + 23, side * outer, z + d * .5 + 23, 12);
    houses.add(x, y + .014, z, w + 25, .03, d + 25, 0xa6a699);
    houses.add(x, y + h * .15, z, w, .3 * h, d, color);
    houses.add(x, y + h * .6, z, w * .81, .77 * h, d * .81, color);
    houses.add(x, y + h, z, w * .86, 1.3, d * .87, 0x47545b);
    houses.add(x + .12 * w, y + h + 2.3, z, w * .27, 4, d * .33, 0xadaea6);
    if (h > 48) houses.add(x - .18 * w, y + h + 4, z, .91, 9, .91, 0x3a454c);
    for (let story = 4; story < h - 1; story += 4.4) {
      const s = story < h * .3 ? 1 : .81;
      glass.add(x, y + story, z, w * s + .38, 2.16, d * s + .38, 0x455d6b);
    }
    if (!city) continue;
    for (let n = -3; n <= 3; n++) {
      const a = x + n * 46, b = z + d * .5 + 60, height = 5 + rng() * 12;
      if (abs(a) < arterial + 36 || abs(a) > outer - 26 ||
          sites.some(p => abs(p.x - a) < p.width / 2 + 18 && abs(p.z - b) < p.width / 2 + 15)) continue;
      const span = 19 + rng() * 15;
      houses.add(a, y + height * .5, b, span, height, 22, walls[Math.floor(rng() * walls.length)]);
      houses.add(a, y + height, b, span + 2, 2.8, 25, roofs[Math.floor(rng() * roofs.length)]);
      glass.add(a, y + height * .61, b, span + .075, height * .24, 22.075, 0x505960);
    }
  }
  houses.finish();
  glass.finish();
  lanes.finish();
  return sites;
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

function grove(GE, group, island, world, mesa, sites, m, foliage, rng, shade) {
  const { width, length, height, heading, centerX, centerZ } = island;
  const c = cos(heading), s = sin(heading), tall = [];
  const { crown, trunk, leaves, nursery } = foliage;
  const canopy = instances(GE, group, 'windbreaks', crown, leaves);
  const stems = instances(GE, group, 'windbreak trunks', trunk, m.timber);
  const runs = world.landingSurfaces, higher = world.islands.filter(other => other.height > height);
  const green = [0xadcfc2, 0xd5edd1, 0xffefb9, 0xb3e2cd, 0xfff7c2, 0xe6e9c1];
  const clumps = clamp(Math.ceil(width * length / 108000), 5, 77);
  const radius = clamp(min(width, length) * .13, 19, 205);
  for (let i = 0; i < clumps; i++) {
    const cx = (rng() - .5) * width, cz = (rng() - .5) * length;
    for (let j = 0; j < 49; j++) {
      const a = rng() * PI * 2, r = radius * Math.sqrt(rng());
      const x = cx + cos(a) * r, z = cz + sin(a) * r * .76;
      if (abs(x) > width / 2 - 12 || abs(z) > length / 2 - 12 || mesa && Math.hypot(x, z) < 76) continue;
      const px = centerX + c * x + s * z, pz = centerZ - s * x + c * z;
      if (runs.some(field => px > field.centerX - field.width / 2 - 86 && px < field.centerX + field.width / 2 + 216 &&
          abs(pz - field.centerZ) < field.length / 2 + 215) ||
          higher.some(h => abs(px - h.centerX) < h.width / 2 + 34 && abs(pz - h.centerZ) < h.length / 2 + 34) ||
          sites.some(p => abs(p.x - x) < 166 && abs(p.z - z) < 97)) continue;
      const h = (mesa ? 4 : 10) + rng() * (mesa ? 8 : 19);
      shade(x, z, h * .98);
      if (nursery && tall.length < 104 && rng() < (mesa ? .27 : .104)) {
        tall.push({ x, z, h });
      } else {
        const w = h * (.31 + .23 * rng());
        canopy.add(x, height, z, w, h, w * .88, green[Math.floor(rng() * green.length)], a);
        stems.add(x, height - .1, z, h * .028, h * .68, h * .028, 0x674c39, a);
      }
    }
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
  return { mesh: canopy.finish(), stems: stems.finish(), trees: tall.length };
}

export function buildFlightIslands(GE, world, lots, assets) {
  const group = new GE.Group(), stands = [], rng = random(20993);
  group.name = 'Flight / authored islands';
  const solid = options => new GE.MeshStandardMaterial({ roughness: .89, ...options });
  const m = {
    turf: solid({ vertexColors: true, map: assets?.grass ?? null,
      color: assets?.grass ? new GE.Color(3.43, 3.29, 10.8) : 0xffffff }),
    rock: solid({ vertexColors: true, map: assets?.gravel ?? null, side: GE.DoubleSide }),
    surf: new GE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false,
      side: GE.DoubleSide, forceSinglePass: true }),
    stone: solid({ flatShading: true }), glass: solid({ roughness: .33, metalness: .26 }), timber: solid({}),
  };
  const response = GE.makeResponse(383, 'plaster', 2), weather = GE.makeWeather(424, 2);
  response.repeat.set(5, 5);
  GE.applyOutdoorResponse(m.turf, response, weather, .37);
  GE.applyOutdoorResponse(m.rock, response, weather, .82);
  const cube = new GE.BoxGeometry(), rock = new GE.SphereGeometry(1, 5, 4);
  const crown = windbreakCrown(GE), trunk = new GE.CylinderGeometry(.47, 1, 1, 3, 1, true).translate(0, .5, 0);
  const nursery = assets?.wood && assets?.leaves && GE.nursery(false, assets.wood, assets.leaves);
  const foliage = { crown, trunk, nursery, leaves: assets?.leaves ?? m.timber };
  for (const island of world.islands) {
    const parent = new GE.Group();
    parent.position.set(island.centerX, 0, -island.centerZ);
    parent.rotation.y = -island.heading;
    group.add(parent);
    const base = world.islands.reduce((base, other) => other.height < island.height &&
      abs(island.centerX - other.centerX) < other.width / 2 && abs(island.centerZ - other.centerZ) < other.length / 2
      ? max(base, other.height) : base, world.seaHeight);
    const mesa = base > world.seaHeight;
    const stones = instances(GE, parent, 'shore rocks', rock, m.stone);
    const shade = pasture(GE, parent, island, m.turf, mesa);
    coast(GE, parent, island, base, mesa, m, stones, rng);
    stones.finish();
    const sites = township(GE, parent, island, lots, m, cube, rng);
    stands.push(grove(GE, parent, island, world, mesa, sites, m, foliage, rng, shade));
  }
  let trees = 0;
  return {
    group,
    setQuality(high) {
      trees = 0;
      for (const { mesh, stems, trees: pines } of stands) {
        if (mesh) stems.count = mesh.count = Math.ceil(mesh.instanceMatrix.count * (high ? 1 : .69));
        trees += pines + (mesh?.count ?? 0);
      }
    },
    diagnostics() { return { islands: world.islands.length, trees, townSites: lots.length }; },
    dispose() {
      group.removeFromParent();
      const geometry = new Set([cube, crown, trunk, rock]);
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
