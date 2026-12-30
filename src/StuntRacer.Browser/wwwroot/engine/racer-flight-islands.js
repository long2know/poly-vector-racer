import { clamp, random } from './math.js';
import { carveCliffs, erosion } from './racer-flight-cliffs.js';
import { dressDistrict } from './racer-flight-districts.js';

const { abs, cos, min, max, sin, PI } = Math;
const sides = [-1, 1];

// Island local coordinates remain east / north in metres until emission.
function sheet(GE, parent, name, material, translucent = false) {
  const xyz = [], uv = [], colors = [], index = [];
  return {
    grid(columns, rows, vertex) {
      for (let i = 0; i <= rows; i++) for (let j = 0; j <= columns; j++) {
        const [x, y, z, a, b, tint, alpha] = vertex(j / columns, i / rows, i, j);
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
    add(x, y, z, w, h, d, color, angle = 0, slope = 0, gain = 1) {
      const matrix = new GE.Matrix4().makeRotationY(angle);
      if (slope) matrix.multiply(new GE.Matrix4().makeRotationZ(slope));
      matrix.scale(size.set(w, h, d)).setPosition(x, y, -z);
      items.push({ matrix, color, gain });
    },
    finish(order) {
      if (!items.length) return;
      if (order) shuffle(items, order);
      const mesh = new GE.InstancedMesh(geometry, material, items.length);
      mesh.name = `Flight / ${name}`;
      for (const [i, item] of items.entries()) {
        mesh.setMatrixAt(i, item.matrix);
        mesh.setColorAt(i, tint.setHex(item.color).multiplyScalar(item.gain));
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
  const noise = erosion(random(971 + island.centerX * 3 - island.centerZ));
  const ink = new GE.Color(), scrub = new GE.Color(0x708d4b), hay = new GE.Color(0xb5a569);
  const cliff = new GE.Color(mesa ? 0x967452 : 0xc0ae83), brush = new GE.Color(0x314d38);
  ground.grid(columns, rows, (u, v) => {
    const x = (u - .5) * width, z = (v - .5) * length;
    const a = .87 * x + .49 * z + 13 * cos(.026 * x - .053 * z);
    const b = .87 * z - .49 * x + 17 * sin(.035 * x + .014 * z);
    const basin = noise(a / 347, b / 298);
    const bank = noise(a / 93 + basin, b / 61);
    const speck = noise(x / 28, z / 24);
    const patch = clamp(.58 + .31 * bank + .21 * speck, 0, 1);
    const dry = clamp(.29 + .49 * basin + .27 * bank + .16 * speck, 0, 1);
    ink.setHex(0x30533b).lerp(scrub, patch).lerp(hay, dry ** 1.5);
    const border = min(width / 2 - abs(x), length / 2 - abs(z));
    const dune = grain * (2.8 + 1.2 * cos(a * .02) + .7 * sin(.06 * b) + patch);
    const strand = clamp(.6 + .34 * sin(.031 * b) + .24 * cos(.035 * a), 0, 1);
    ink.lerp(brush, clamp(1 - border / (2 * dune), 0, 1));
    ink.lerp(cliff, clamp(1 - border / dune, 0, 1) * strand).multiplyScalar(.88 + patch * .29);
    // Never raise, dome or bevel a landing surface. Only the albedo varies.
    return [x, height, z, (a + 4 * bank) / 19, (b + 3 * speck) / 19, ink];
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

function coast(GE, group, island, base, kind, m, stones, rng, foliage) {
  const { width, length, height } = island, relief = height - base;
  const mesa = kind === 'mesa', steep = mesa || relief >= 24;
  const walls = sheet(GE, group, 'rock strata', steep ? m.cliff : m.rock);
  if (steep) {
    const scrub = instances(GE, group, 'cliff scrub', foliage.crown, foliage.leaves);
    carveCliffs(GE, island, base, mesa, walls, stones, scrub);
    scrub.finish();
    if (mesa) return walls.finish();
  }
  const breakers = sheet(GE, group, 'shoals and breakers', m.surf, true);
  const layers = [[0, 0x324344], [.36, 0x726e63], [.78, 0x91846e], [1, 0x717155]];
  const wash = [[0, 0x446355, .74], [.034, 0x83a995, .75], [.072, 0x82b7a4, .67],
    [.21, 0x539f97, .58], [.34, 0x459995, .51], [.36, 0x439795, .5], [.39, 0x409596, .48],
    [.67, 0x328b96, .28], [1, 0x337e95, 0]];
  const white = new GE.Color(0xe7fffa);
  const ink = new GE.Color(), lichen = new GE.Color(0x505736);
  const sand = [0x917452, 0xebd49c, 0xd0b979, 0xada363].map(tint => new GE.Color(tint));
  for (const side of sides) for (const north of [false, true]) {
    const span = north ? width : length, edge = (north ? length : width) / 2;
    const harbor = kind === 'bay' && side < 0 && north;
    const count = Math.ceil(span / (steep ? 13 : 18));
    const at = (u, d) => north ? [(u - .5) * (span + 2 * d), side * (edge + d)] :
      [side * (edge + d), (u - .5) * (span + 2 * d)];
    const phase = rng() * 91, ledge = min(40, relief * .68);
    const ribs = Array.from({ length: count + 1 }, (_, i) => {
      const a = i * span / count, fade = min(1, i / 4, (count - i) / 4);
      const furrow = fade * (.32 * sin(a * .085 + phase) + .23 * cos(.218 * a) + .42 * (rng() - .5));
      const seam = fade * (sin(.034 * a + phase) + .27 * sin(.112 * a) + .35 * furrow);
      // Sheltered crescents fan out *below* the native lip. Pull them
      // back to the quay wherever a gangway or a mooring needs water.
      const x = a - span / 2;
      const room = harbor ? clamp(min(abs(x + 603) - 184, abs(abs(x) - 190) - 107,
        abs(x - 697) - 259) / 51, 0, 1) : 1;
      const bank = .6 + .26 * sin(a * .013 + phase) + .13 * cos(.021 * a) + .08 * sin(.033 * a + phase);
      const beach = steep ? 0 : room * room * (3 - 2 * room) * fade * clamp(bank, .2, 1);
      const spit = beach * (harbor ? 53 : 63) * (.95 + .05 * furrow);
      const toe = steep ? .67 * ledge : ledge * (1.42 + .26 * furrow) + spit;
      return { furrow, seam, fade, beach, spit, toe };
    });
    if (!steep) walls.grid(count, layers.length - 1, (u, v, i, j) => {
      const [t, tint] = layers[i], along = span * u;
      const { furrow, seam, fade, beach, spit } = ribs[j];
      const y = base + relief * (t + (.094 * seam - .17 * beach) * sin(t * PI));
      const talus = max(0, 1 - t * (2.7 + seam));
      const d = ledge * ((1 - t) ** .56 * (.65 + .26 * furrow + .13 * cos(24 * t)) + .64 * talus) + spit * (1 - t) ** 1.23;
      const [x, z] = at(u, d);
      ink.setHex(tint).lerp(lichen, max(0, .48 * seam + .28 * cos(.18 * along + 5 * t)));
      ink.lerp(sand[i], Math.sqrt(beach)).multiplyScalar(.86 + .37 * furrow + .3 * rng() * fade);
      return [x, y, z, (along + y * .13) / 14, (y - d) / 14, ink];
    });
    if (harbor) breakers.grid(count, 2, (u, v, i, j) => {
      const { beach, seam } = ribs[j], [x, z] = at(u, -v * beach * (23 + 8 * seam));
      return [x, height + .003, z, u, v, ink.setHex(i ? 0xbba267 : 0xe5d4a3), beach * (.77 - .77 * v)];
    });
    breakers.grid(count, wash.length - 1, (u, v, i, j) => {
      const [t, color, opacity] = wash[i], a = span * u;
      const { fade, furrow, toe } = ribs[j];
      // The shallow shelf follows long swells, not every notch in the
      // beach. Fade crests back into the water instead of punching gaps.
      const swell = .19 * sin(.009 * a + phase) + .073 * cos(.019 * a);
      const shelter = harbor ? clamp((1250 - abs(a - width / 2)) / 440, 0, 1) : 0;
      const reach = (width > 1800 ? 152 : 80) * (1 + fade * swell) * (1 - .52 * shelter) * (.8 + .2 * fade);
      const [x, z] = at(u, toe + t * max(12, reach - .8 * toe));
      const foam = i === 5 ? .54 * cos(.039 * a + phase) + .23 * furrow - .13 :
        i === 1 ? .49 + .41 * furrow + .38 * sin(.066 * a) : 0;
      ink.setHex(color).lerp(white, clamp(foam, 0, 1) * (1 - .69 * shelter));
      return [x, base + .035, z, u, v, ink, opacity * (.91 + .09 * rng()) * (1 - .49 * shelter)];
    });
    for (let i = 0; i < count; i += 4) {
      const u = min(1, (i + rng()) / count);
      const { furrow } = ribs[i];
      const spur = clamp(.53 + .47 * sin(u * span * .019 + phase) + .35 * furrow, 0, 1);
      if (spur < .22) continue;
      const n = 2 + Math.round(3 * spur);
      for (let k = 0; k < n; k++) {
        const r = (2 + (1 - k / n) * (steep ? 16 : 21)) * (.65 + rng() * .58);
        const h = min(relief * .42, r * (.34 + rng() * .56));
        const reach = steep ? 44 : 14 + spur * 67;
        const [x, z] = at(u + (rng() - .5) * 2.9 / count, ledge + k / n * reach * (.44 + .56 * spur));
        if (harbor && abs(x) < 1050) continue;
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
  g.setAttribute('uv', new GE.Float32BufferAttribute([0, 0, 2, 0, 2, 1, 0, 1, .38, .5, 1.62, .5], 2));
  g.setIndex([0, 1, 4, 1, 5, 4, 1, 2, 5, 2, 3, 5, 3, 4, 5, 3, 0, 4, 3, 2, 1, 3, 1, 0]);
  g.computeVertexNormals();
  return g;
}

// Six overlapping sprays use Outdoor's cutout pine atlas. The upper two
// tilt across the trunk so the silhouette also holds up from overhead.
export function windbreakCrown(GE) {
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

function shuffle(items, rng) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function groundPlan(GE, island, world, mesa, shadows) {
  const { width, length, height, heading, centerX, centerZ } = island;
  const c = cos(heading), s = sin(heading), tint = new GE.Color(0x10202b);
  const higher = world.islands.filter(other => other.height > height);
  const local = (x, z) => [(x - centerX) * c - (z - centerZ) * s, (x - centerX) * s + (z - centerZ) * c];
  function open(x, z, radius, grass) {
    if (min(width / 2 - abs(x), length / 2 - abs(z)) < radius || mesa && Math.hypot(x, z) < 52 + radius) return false;
    const px = centerX + c * x + s * z, pz = centerZ - s * x + c * z;
    for (const field of world.landingSurfaces) {
      // The taxiway and hangars are to starboard in the runway frame.
      if (inside(field, px, pz, radius + (grass ? 14 : 86), grass ? 202 : 130, 215 + radius) ||
          !grass && inside(field, px, pz, 72 + radius, 0, 480 + radius)) return false;
    }
    return !higher.some(other => inside(other, px, pz, 52 + radius));
  }

  // Sweep the roof over its footprint along Outdoor's daylight vector.
  // The real shadow camera only covers the immediate aircraft.
  function cast(x, z, w, d, h, angle = 0, feather = false) {
    const ray = heading - angle;
    const dx = h * (.72 * cos(ray) - .506667 * sin(ray)), dz = h * (.72 * sin(ray) + .506667 * cos(ray));
    const u = Math.sign(dx) * w / 2, v = Math.sign(dz) * d / 2;
    const outline = [[-u, -v], [u, -v], [-u, v], [u + dx, -v + dz], [-u + dx, v + dz], [u + dx, v + dz]];
    function project(index, fade) {
      let [p, q] = outline[index];
      if (fade) {
        const spread = min(1.6, h * .1) / Math.hypot(p - dx / 2, q - dz / 2);
        p += (p - dx / 2) * spread;
        q += (q - dz / 2) * spread;
      }
      const ax = clamp(x + p * cos(angle) - q * sin(angle), -width / 2, width / 2);
      const az = clamp(z + p * sin(angle) + q * cos(angle), -length / 2, length / 2);
      return [ax, height + .068, az, 0, 0, tint, fade ? 0 : .55 - .06 * Math.floor(index / 2)];
    }
    shadows.grid(1, 2, (a, b, i, j) => project(2 * i + j, false));
    if (feather) shadows.grid(6, 1, (a, b, i, j) => project([0, 1, 3, 5, 4, 2, 0][j], i));
  }
  for (const other of higher) if (inside(island, other.centerX, other.centerZ, 0))
    cast(...local(other.centerX, other.centerZ), other.width, other.length, other.height - height, heading - other.heading);
  return { open, cast, local };
}

function grove(GE, group, island, world, kind, plan, m, foliage, rng, shade) {
  const { width, length, height, heading, centerX, centerZ } = island;
  const c = cos(heading), s = sin(heading), tall = [], shadowOrder = [];
  const { crown, trunk, leaves, wood, nursery, shadeDisc, grass } = foliage;
  const canopy = instances(GE, group, 'windbreaks', crown, leaves);
  const stems = instances(GE, group, 'windbreak trunks', trunk, wood);
  const shadows = instances(GE, group, 'canopy shade', shadeDisc, m.surf);
  const bushes = instances(GE, group, 'woodland edge', crown, leaves);
  const green = [0xadcfc2, 0xd5edd1, 0xf1edcb, 0xb3e2cd, 0xf8f4cd, 0xe6e9c1];
  const { trees, clear, local, corridors, gardens } = plan;
  const mesa = kind === 'mesa';
  const cells = new Map(), roots = new Map();
  function drift(x, z, size) {
    if (!clear(x, z, 5, 5, true)) return;
    const key = `${Math.floor(x / 320)}/${Math.floor(z / 320)}`;
    if (!cells.has(key)) cells.set(key, instances(GE, group, 'meadow grass', grass, m.grass));
    const layer = cells.get(key), gold = rng() < .39;
    for (let j = 0; j < 8; j++) {
      const w = 1.6 + 2.2 * rng(), h = size * (.7 + .65 * rng());
      layer.add(x + 5 * rng() - 2.5, height, z + 5 * rng() - 2.5, w, h, w,
        gold ? 0xffdf80 : 0xc6eabd, PI * rng(), 0, gold ? 1.8 : 1.24);
    }
  }
  if (!mesa) for (const field of world.landingSurfaces) {
    if (field.height !== height) continue;
    for (let t = -field.length / 2 + 30; t < field.length / 2 - 30; t += 3 + 5 * rng()) {
      const u = -field.width / 2 - 20 - 29 * rng();
      drift(...local(field.centerX + u * cos(field.heading) + t * sin(field.heading),
        field.centerZ - u * sin(field.heading) + t * cos(field.heading)), 1.2);
    }
  }
  for (const { x, z, nx, nz, w, d, edge } of corridors) {
    const half = Math.hypot(w - edge, d - edge);
    for (let t = 7 - half; t < half; t += 23 + 41 * rng()) {
      const offset = (rng() < .5 ? 1 : -1) * (edge + 7 + 4 * rng());
      drift(x + nx * offset - nz * t, z + nz * offset + nx * t, 1.4 + .88 * rng());
    }
  }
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
  const [limit, inland, specimens] = {
    bay: [8950, 4420, 83], duel: [5660, 3010, 63], strip: [2420, 2420, 45],
    mesa: [235, 235, 9], key: [1030, 1030, 11],
  }[kind];
  let distant = 0;
  for (const [x, z, h, habit] of shuffle(trees, rng)) {
    if (tall.length + shadowOrder.length === limit) break;
    const near = kind === 'bay' ? z < -1510 && abs(x) < 1210 : kind !== 'duel' || z < -243 && abs(x) < 834;
    if (!near && distant >= inland) continue;
    const pine = habit === 'pine' || !habit && rng() < .38, slim = habit === 'cypress';
    const w = h * (slim ? .135 + .068 * rng() : pine ? .43 + .17 * rng() : .42 + .24 * rng());
    const focus = kind === 'bay' ? z < -1940 && abs(x) < 675 : kind === 'duel' ? z < -733 && abs(x) < 542 :
      kind !== 'strip' || x > -60 && x < 460 && z > 70;
    const specimen = focus && nursery && !slim && h > 13 && tall.length < specimens && rng() < .28;
    if (!clear(x, z, specimen ? h * .84 : w * 1.12)) continue;
    // Minimum separation is smaller for cypress rows than for old pines.
    const key = Math.floor(x / 16) * 1024 + Math.floor(z / 16);
    const spacing = min(7.5, w * .55);
    let crowded = false;
    for (let a = -1; a <= 1 && !crowded; a++) for (let b = -1; b <= 1; b++) {
      const cell = roots.get(key + a * 1024 + b);
      if (cell?.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < (spacing + p.spacing) ** 2)) {
        crowded = true;
        break;
      }
    }
    if (crowded) continue;
    if (!roots.has(key)) roots.set(key, []);
    roots.get(key).push({ x, z, spacing });
    if (!near) distant++;
    const edge = min(width / 2 - abs(x), length / 2 - abs(z));
    shade(x, z, w * 2.35);
    (specimen ? tall : shadowOrder).push({ x, z, h, w, edge, pine, slim, near });
  }
  // Mix the accepted stands again after applying the inland cap. A
  // shorter Balanced prefix must not thin the coast first.
  for (const { x, z, h, w, pine, slim, near } of shuffle(shadowOrder, rng)) {
    const a = rng() * PI * 2, rise = pine ? .26 + .28 * rng() : slim ? 0 : .19 * rng();
    const tint = slim ? 0x94bcc0 : green[Math.floor(rng() * green.length)];
    const depth = slim ? .92 : .81 + .15 * cos(x + z);
    canopy.add(x, height + h * rise, z, w, h * (1 - rise), w * depth, tint, a, 0, .96 + .45 * rng());
    stems.add(x, height - .1, z, h * .022, h * (pine ? .82 : .68), h * .022, 0xecd6bc, a);
    if (rng() < (near ? .64 : .2)) {
      const u = x + cos(a) * w, v = z + sin(a) * w;
      if (!clear(u, v, 6)) continue;
      const r = 2.4 + 3 * rng(), size = 2.2 + 4 * rng();
      bushes.add(u, height - .2 * size, v, r, size, r * .77, rng() < .57 ? 0xc6d99a : 0xffde8f, a, 0, 1.37);
      if (rng() < .53) drift(u + 4 * cos(a), v + 4 * sin(a), size * .49);
    }
  }
  for (const { x, z, w, h, angle, tint } of gardens)
    bushes.add(x, height - .18 * h, z, w, h, w * .7, tint, angle, 0, 1.24);
  // Nursery pines survive every quality change. Put their shade first,
  // then match the exact prefix of paired far crowns and trunks.
  const dir = Math.atan2(.506667, .72) + heading;
  for (const { x, z, h, w, edge } of tall.concat(shadowOrder)) {
    const radius = min(edge, h * 1.22);
    shadows.add(x + cos(dir) * radius * .36, height + .061, z + sin(dir) * radius * .36,
      radius * .64, 1, min(radius * .54, w * 1.3), 0x192a29, dir);
  }
  if (tall.length) {
    const { trunks, branches, crowns, plant } = nursery(tall.length);
    for (const { x, z, h, pine } of tall) plant(x, height, -z, h, h * (pine ? .6 : .36), h * (pine ? .018 : .026), pine);
    for (const mesh of [trunks, branches, crowns]) {
      mesh.name = 'Flight / coastal pines';
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
  const fringe = [];
  for (const layer of cells.values()) {
    const mesh = layer.finish(), { center, radius } = mesh.boundingSphere;
    fringe.push({ mesh, radius, x: centerX + c * center.x - s * center.z, z: centerZ - s * center.x - c * center.z });
  }
  return { mesh: canopy.finish(), stems: stems.finish(), shade: shadows.finish(), trees: tall.length,
    scrub: bushes.finish(random(7417)), fringe };
}

export function buildFlightIslands(GE, world, lots, assets) {
  const group = new GE.Group(), stands = [], rng = random(20993);
  group.name = 'Flight / authored islands';
  const solid = options => new GE.MeshStandardMaterial({ roughness: .89, ...options });
  const { geometry: grass, map } = GE.sward(false);
  // Both faces of a sward fan share the upward normals of its blades.
  const blades = Array.from(grass.index.array);
  grass.setIndex([...blades, ...blades.reverse()]);
  const m = {
    turf: solid({ vertexColors: true, map: assets?.grass ?? null,
      color: assets?.grass ? new GE.Color(3.43, 3.29, 10.8) : 0xffffff }),
    grass: solid({ vertexColors: true, map, alphaTest: .24, alphaToCoverage: true }),
    roof: solid({ flatShading: true, map: assets?.brick ?? null,
      color: assets?.brick ? new GE.Color(1.44, 1.58, 1.68) : 0xffffff }),
    marine: solid({ vertexColors: true, side: GE.DoubleSide, roughness: .51 }),
    rock: solid({ vertexColors: true, map: assets?.gravel ?? null, side: GE.DoubleSide, flatShading: true }),
    cliff: solid({ vertexColors: true, map: assets?.gravel ?? null }),
    boulder: solid({ map: assets?.gravel ?? null, flatShading: true }),
    road: solid({ vertexColors: true, map: assets?.gravel ?? null }),
    garden: solid({ vertexColors: true, map: assets?.gravel ?? null, transparent: true, depthWrite: false }),
    surf: new GE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false,
      side: GE.DoubleSide, forceSinglePass: true }),
    stone: solid({ vertexColors: true, flatShading: true, map: assets?.plaster ?? null,
      color: assets?.plaster ? new GE.Color(1.98, 1.96, 1.94) : 0xffffff }),
    glass: solid({ roughness: .33, metalness: .26 }), timber: solid({}),
  };
  const response = GE.makeResponse(383, 'plaster', 2), weather = GE.makeWeather(424, 2);
  response.repeat.set(5, 5);
  GE.applyOutdoorResponse(m.turf, response, weather, .37);
  GE.applyOutdoorResponse(m.rock, response, weather, .82);
  GE.applyOutdoorResponse(m.cliff, response, weather, .97);
  GE.applyOutdoorResponse(m.boulder, response, weather, .65);
  GE.applyOutdoorResponse(m.road, response, weather, .29);
  const cube = new GE.BoxGeometry(), rock = new GE.SphereGeometry(1, 5, 3);
  const roof = hipRoof(GE), drum = new GE.CylinderGeometry(1, 1, 1, 14);
  for (const shape of [cube, drum]) {
    const vertices = shape.attributes.position, tones = new GE.Float32BufferAttribute(vertices.count * 3, 3);
    for (let i = 0; i < vertices.count; i++) {
      const tone = vertices.getY(i) < 0 ? .6 : 1.04;
      tones.setXYZ(i, tone, tone, tone);
    }
    shape.setAttribute('color', tones);
  }
  const shadeDisc = new GE.CircleGeometry(1, 6).rotateX(-PI / 2);
  const alpha = new GE.Float32BufferAttribute(shadeDisc.attributes.position.count * 4, 4);
  for (let i = 0; i < alpha.count; i++) alpha.setXYZW(i, 1, 1, 1, i ? 0 : .64);
  shadeDisc.setAttribute('color', alpha);
  const crown = windbreakCrown(GE), trunk = new GE.CylinderGeometry(.47, 1, 1, 3, 1, true).translate(0, .5, 0);
  trunk.setAttribute('color', new GE.Float32BufferAttribute(new Float32Array(trunk.attributes.position.count * 3).fill(1), 3));
  const nursery = assets?.wood && assets?.leaves && GE.nursery(false, assets.wood, assets.leaves);
  const foliage = { crown, trunk, nursery, shadeDisc, grass, leaves: assets?.leaves ?? m.timber, wood: assets?.wood ?? m.timber };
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
      roofs: instances(GE, parent, 'hipped roofs', roof, m.roof),
      glass: instances(GE, parent, 'ribbon windows', cube, m.glass),
      drums: instances(GE, parent, 'silos and lanterns', drum, m.stone),
      lanes: sheet(GE, parent, 'island lanes', m.road),
      yards: sheet(GE, parent, 'garden courts and walks', m.garden, true),
      crops: sheet(GE, parent, 'cultivated fields', m.turf),
      shadows: sheet(GE, parent, 'district shadows', m.surf, true),
      marine: sheet(GE, parent, 'marina hulls and sails', m.marine),
      facades: sheet(GE, parent, 'village windows and doors', m.marine),
      wash: sheet(GE, parent, 'waterline shade', m.surf, true),
    };
    const shade = pasture(GE, parent, island, m.turf, mesa);
    coast(GE, parent, island, base, kind, m, stock.stones, rng, foliage);
    const ground = groundPlan(GE, island, world, mesa, stock.shadows);
    const sites = lots.filter(lot => lot.island === island).map(lot => {
      const [x, z] = ground.local(lot.x, lot.z);
      return { ...lot, x, z };
    });
    const plan = dressDistrict(GE, island, sites, kind, { ...stock, ...ground, shade, sea: world.seaHeight }, rng);
    for (const layer of Object.values(stock)) {
      const node = layer.finish();
      if (node && layer === stock.yards) node.renderOrder = -1; // Turfed plots below the projected shadows.
    }
    stands.push(grove(GE, parent, island, world, kind, { ...plan, local: ground.local }, m, foliage, rng, shade));
  }
  let trees = 0, disposed = false;
  return {
    group,
    setQuality(high, x = 0, z = -4000) {
      if (disposed) return;
      trees = 0;
      for (const { mesh, stems, shade, trees: pines, scrub, fringe } of stands) {
        if (mesh) stems.count = mesh.count = Math.ceil(mesh.instanceMatrix.count * (high ? 1 : .58));
        if (scrub) scrub.count = Math.ceil(scrub.instanceMatrix.count * (high ? 1 : .41));
        if (shade) shade.count = pines + (mesh?.count ?? 0);
        trees += pines + (mesh?.count ?? 0);
        for (const cell of fringe) {
          const distance = Math.hypot(cell.x - x, cell.z - z) - cell.radius;
          const coverage = clamp(1.5 - distance / (high ? 221 : 119), 0, 1);
          cell.mesh.count = Math.round(cell.mesh.instanceMatrix.count * coverage * (high ? 1 : .49));
          cell.mesh.visible = cell.mesh.count > 0;
        }
      }
    },
    diagnostics() { return { islands: world.islands.length, trees, townSites: lots.length }; },
    dispose() {
      if (disposed) return;
      disposed = true;
      trees = 0;
      group.removeFromParent();
      const geometry = new Set([cube, crown, trunk, rock, roof, drum, shadeDisc, grass]);
      group.traverse(node => {
        if (node.isInstancedMesh) node.dispose();
        if (node.geometry) geometry.add(node.geometry);
      });
      for (const g of geometry) g.dispose();
      for (const material of Object.values(m)) material.dispose();
      response.dispose(); weather.dispose(); map.dispose();
      group.clear();
      stands.length = 0;
    },
  };
}
