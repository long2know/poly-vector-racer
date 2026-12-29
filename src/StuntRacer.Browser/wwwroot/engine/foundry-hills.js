import { clamp, mix, random } from './math.js';
import { buildMeadows } from './foundry-meadow.js';

// The valley is laid out in outdoor coordinates. Keep the floor around the
// trestles and the run-out at the existing ground datum, not at road height.
const { abs, sin, cos, max, hypot } = Math;
const verge = (x, z) => abs(hypot(x, max(0, abs(z) - 125)) - 60);
const plots = [[-122, -92, 31, 38, 1], [6, -54, 27, 24, .66], [129, 78, 33, 37, .89],
  [-30, 257, 44, 24, .85], [-135, -212, 33, 15, .7], [76, -261, 32, 19, .54]];
const yards = [[-82, 85, 13, 21], [-9, 57, 29, 29], [-19, -107, 14, 17],
  [13, -228, 29, 15], [110, -69, 20, 28], [15, -302, 21, 12]];
const lanes = [
  [[-79, 68], [-77, 35], [-83, 7], [-77, -24], [-84, -54], [-82, -93], [-79, -119],
    [-91, -147], [-90, -171], [-66, -205], [-31, -218], [-12, -218]],
  [[-17, 31], [-24, 17], [-28, -2], [-24, -28], [-32, -52], [-26, -72], [-24, -93]],
  [[-6, -107], [4, -116], [33, -106], [39, -90], [41, -53], [34, -8], [18, 30]],
  [[98, -43], [86, -25], [84, 21], [90, 57], [86, 111], [107, 129], [168, 131]],
  [[-11, -218], [-19, -238], [-45, -260], [-47, -274], [3, -281], [10, -298]],
];
const margin = (x, z, [u, v, w, d]) => max(abs(x - u) - w, abs(z - v) - d);

function ease(x, a, b) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function relief(x, z, distance) {
  // A boosted departure can travel well past the trestles before the
  // one-second ground recovery. Keep the whole run-out at RaceScene's
  // actual ground datum; put the ridges beyond it, not above a fallen car.
  if (distance <= 220) return -.07;
  const low = 3.4 + 2.5 * sin(x * .041 + z * .016) + 2.2 * cos(z * .052 - x * .018)
    + 1.35 * sin(.086 * x - .058 * z) * cos(.054 * x + .065 * z);
  // Two oblique watersheds, rather than a skirt at a constant range.
  const u = x + 41 * sin(z * .014 + .67 * cos(x * .016)), v = z + 16 * sin(x * .017);
  const ridge = 18 + 8 * sin(.017 * u - .009 * v) + 10 * cos(.023 * v + .012 * u)
    + 4.1 * cos(.048 * u + .029 * v) + 1.8 * sin(.092 * v - .061 * u);
  const peaks = 59 + 31 * sin(.012 * u - .005 * v) + 24 * cos(.015 * v + .011 * u)
    + 5 * sin(.043 * u + .021 * v);
  const y = low + ridge + peaks * ease(distance, 224 + 53 * cos(.011 * v - .015 * u), 405);
  return y * ease(distance, 220, 321) * (1 - .53 * ease(distance, 464, 820)) - .07;
}

function samples(half) {
  const positive = [];
  for (let x = 4; x <= half; x += 4) positive.push(x);
  for (let i = 1; i <= 48; i++) positive.push(half + i * (4 + i * .39));
  return [...positive.map(x => -x).reverse(), 0, ...positive];
}

function terrain(GE, art) {
  const xs = samples(160), zs = samples(252), stride = xs.length;
  const xyz = [], colors = [], uv = [], indices = [];
  for (const [row, z] of zs.entries()) for (const [col, x] of xs.entries()) {
    const distance = verge(x, z), y = relief(x, z, distance);
    // A smooth change of bearing and scale keeps the shared metre-scale
    // turf and its larger wear bands from lining up across the valley.
    const u = .91 * x - .41 * z + 2.4 * sin(.071 * z + .035 * x) + 1.1 * sin(.186 * x);
    const v = .41 * x + .91 * z + 3.7 * cos(.057 * x - .03 * z) + 1.4 * cos(.121 * z);
    const patch = .5 + .21 * sin(.129 * u - .046 * z) + .18 * cos(.079 * v + .038 * x)
      + .11 * cos(.27 * x + .19 * v);
    const sun = ease(patch, .09, .89), aerial = ease(distance, 52, 242);
    let crop = 0;
    for (const field of plots) crop = max(crop, field[4] * (1 - ease(margin(x, z, field), -3, .8)));
    const soil = .74 + .27 * sun + .092 * sin(.019 * x + .033 * z + .31 * sin(.094 * u));
    const ballast = 1 - ease(distance + 1.8 * patch, 6, 12);
    colors.push(soil * mix(.64 + .39 * sun + 2.18 * crop + .31 * ballast, .43, aerial),
      soil * mix(.85 + .18 * crop - .19 * ballast, .38, aerial),
      soil * mix(1.15 - .18 * crop, 1.36, aerial));
    uv.push(u, v);
    const i = xyz.length / 3;
    xyz.push(x, y, z);
    if (col && row) indices.push(i - stride - 1, i - 1, i - stride, i - stride, i - 1, i);
  }

  function cell(axis, n) {
    let a = 0, b = axis.length - 1;
    while (b - a > 1) {
      const m = (a + b) >> 1;
      if (axis[m] <= n) a = m;
      else b = m;
    }
    return a;
  }

  // Anchor every foot and tree to the actual triangles, including across
  // the coarser cells on the skyline.
  function height(x, z) {
    const a = cell(xs, x), b = cell(zs, z);
    const u = (x - xs[a]) / (xs[a + 1] - xs[a]), v = (z - zs[b]) / (zs[b + 1] - zs[b]);
    const i = (b * stride + a) * 3 + 1, j = i + stride * 3;
    return u + v < 1 ? xyz[i] * (1 - u - v) + xyz[i + 3] * u + xyz[j] * v
      : xyz[j + 3] * (u + v - 1) + xyz[i + 3] * (1 - v) + xyz[j] * (1 - u);
  }

  function shade(x, z, r) {
    const x0 = cell(xs, x - r), z0 = cell(zs, z - r);
    for (let j = z0; zs[j] < z + r; j++) for (let i = x0; xs[i] < x + r; i++) {
      const a = .58 + .42 * ease(hypot(x - xs[i], z - zs[j]), 0, r);
      const k = (j * stride + i) * 3;
      colors[k] *= a; colors[k + 1] *= a; colors[k + 2] *= a;
    }
  }

  function finish() {
    const g = new GE.BufferGeometry();
    g.setAttribute('position', new GE.Float32BufferAttribute(xyz, 3));
    g.setAttribute('color', new GE.Float32BufferAttribute(colors, 3));
    g.setAttribute('uv', new GE.Float32BufferAttribute(uv, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    const land = new GE.Mesh(g, art.grass);
    land.name = 'Foundry / pasture and uplands';
    land.receiveShadow = true;
    art.root.add(land);
  }
  return { height, shade, finish, understory: [] };
}

function groves(GE, art, land) {
  const cells = new Map(), rng = random(15382);
  function plant(x, z, h, pine, specimen = false) {
    const distance = verge(x, z);
    if (distance < 8 + h * (pine ? .62 : .81) || yards.some(y => margin(x, z, y) < h * .34)
      || plots.some(f => margin(x, z, f) < 2) || land.lane.some(([u, v]) => (x - u) ** 2 + (z - v) ** 2 < 16)) return;
    const key = `${Math.floor(x / 132)},${Math.floor(z / 132)}`;
    if (!cells.has(key)) cells.set(key, []);
    const grove = cells.get(key);
    if (grove.some(t => (x - t.x) ** 2 + (z - t.z) ** 2 < 27)) return;
    const optional = !specimen && grove.length % 3 === 2;
    grove.push({ x, z, h, pine, optional });
    if (!optional) land.shade(x + h * .11, z - h * .08, h * .59);
    if (distance < 72 && !optional) land.understory.push([x, z]);
  }
  for (const [x, z, h] of [
    [-91, 46, 32], [-88, 22, 29], [-33, 90, 30], [-32, 1, 28],
    [-87, -64, 30], [-94, -43, 33], [-34, -86, 28], [-29, -33, 33],
    [-76, -171, 32], [-67, -183, 28], [-51, -201, 32], [2, -151, 28],
    [85, -114, 27], [30, 101, 28], [89, 147, 30], [-68, 185, 26],
  ]) plant(x, z, h, true, true);

  // Open the groves at the works, the hay meadows and the long view over
  // the crest. Young broad crowns below a few tall, high-forked stone pines.
  for (const [x, z, radius, count] of [
    [-108, 12, 54, 43], [-131, 111, 41, 24], [-143, -170, 54, 28],
    [-72, -201, 37, 22], [62, -219, 39, 25], [113, -147, 35, 19],
    [118, 0, 39, 21], [104, 163, 46, 35], [29, 243, 44, 21], [-90, 228, 29, 19],
    [17, 12, 36, 27], [-16, 129, 32, 17], [-25, -16, 26, 18], [19, -129, 23, 12],
    [-213, -4, 82, 36], [216, 61, 84, 43], [198, -184, 55, 24],
    [-120, -155, 30, 25], [-54, -248, 26, 15], [117, -234, 37, 21],
    [30, -314, 72, 41], [-127, -305, 80, 32], [-200, 206, 76, 28],
    [98, 320, 71, 31], [-84, 344, 78, 33], [-268, -177, 67, 33],
  ]) for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2, r = radius * Math.sqrt(rng()), pine = rng() < .55;
    plant(x + r * cos(a), z + r * sin(a), pine ? 12 + rng() * 15 : 5 + rng() * 12, pine);
  }

  const batch = GE.nursery(art.high, art.assets.wood, art.assets.leaves), stands = [];
  const age = random(724), tint = new GE.Color(), tintScale = new GE.Color();
  let bough;
  function stand(key, trees, width = 1) {
    if (!trees.length) return;
    const { trunks, branches, crowns, plant } = batch(trees.length);
    bough = crowns.geometry;
    const meshes = [trunks, branches, crowns];
    const near = trees.some(t => verge(t.x, t.z) < 94);
    for (const t of trees.sort((a, b) => a.optional - b.optional)) {
      const { x, z, h, pine } = t;
      const first = crowns.count;
      const split = pine ? .49 + .19 * age() : width < 1 ? .3 : .2 + .24 * age();
      plant(x / width, land.height(x, z) - .19, z / width, h, h * split,
        h * (pine ? .018 : .026) * (.96 + .32 * age()) / Math.sqrt(width), pine);
      const gold = age(), distant = ease(verge(x, z), 68, 190);
      tintScale.setRGB(.71 + .39 * gold, .81 + .17 * gold, 1.17 + .46 * distant - .33 * gold);
      for (let i = first; i < crowns.count; i++) {
        crowns.getColorAt(i, tint);
        crowns.setColorAt(i, tint.multiply(tintScale));
      }
      if (!t.optional) for (const mesh of meshes) mesh.userData.balanced = mesh.count;
    }
    for (const mesh of meshes) {
      mesh.name = `Foundry / woodland ${key}`;
      mesh.scale.set(width, 1, width);
      mesh.castShadow = near;
      mesh.receiveShadow = near;
      mesh.computeBoundingSphere();
      stands.push({ mesh, count: mesh.count, trunk: mesh === trunks });
      art.root.add(mesh);
    }
  }
  for (const [key, trees] of cells) stand(key, trees);
  for (const [x, z, dx, dz, n] of [[-88, -60, 0, -8, 9], [-34, -222, 5.5, 0, 6],
    [25, -89, -6, -1.4, 6], [88, 59, 0, 7, 8]]) {
    const row = Array.from({ length: n }, (_, i) => ({
      x: x + i * dx + rng() - .5, z: z + i * dz, h: 11 + 8 * rng(), pine: false, optional: false,
    }));
    stand('windbreak', row, .18 + .085 * rng());
  }
  function quality(high) {
    let trees = 0;
    for (const { mesh, count, trunk } of stands) {
      mesh.count = high ? count : mesh.userData.balanced;
      if (trunk) trees += mesh.count;
    }
    return trees;
  }
  return { bough, quality };
}

function serviceLanes(GE, art, height) {
  const ballast = art.finish('ballast', { color: 0x8d8270, roughness: .93 });
  GE.applyOutdoorGround(ballast, art.assets, 'concrete');
  for (const [x, z, w, d] of yards)
    art.wall(ballast, [x, height(x, z) - .334, z], [w * 2 - 1, .69, d * 2 - 1]);
  const lane = [], positions = [], colors = [], uv = [], indices = [];
  const cross = [[-2.1, .24], [-1.52, .56], [-.95, .85], [0, .55], [.95, .82], [1.53, .59], [2.1, .25]];
  for (const path of lanes) {
    const line = [];
    for (let k = 0; k < path.length; k++) {
      const p = path[k], a = path[k - 1] ?? p, b = path[k + 1] ?? p;
      const steps = Math.ceil(hypot(a[0] - b[0], a[1] - b[1]) / 2.6);
      for (let i = 0; i < steps; i++) {
        const t = i / steps;
        line.push(p.map((v, d) => v + .5 * ((a[d] - v) * (1 - t) ** 2 + (b[d] - v) * t ** 2)));
      }
    }
    for (const [i, p] of line.entries()) {
      if (!(i % 2)) lane.push(p);
      const a = line[i - 1] ?? p, b = line[i + 1] ?? p;
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
      for (const [j, [offset, shade]] of cross.entries()) {
        const x = p[0] - offset * sin(angle), z = p[1] + offset * cos(angle), n = positions.length / 3;
        positions.push(x, height(x, z) + .016, z);
        colors.push(shade, shade * .79, shade * .54);
        uv.push(x * .37, z * .37);
        if (i && j) indices.push(n - 8, n - 7, n, n, n - 1, n - 8);
      }
    }
  }
  const g = new GE.BufferGeometry();
  g.setAttribute('position', new GE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new GE.Float32BufferAttribute(colors, 3));
  g.setAttribute('uv', new GE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  const grit = art.finish('siding lanes', { map: art.assets.gravel, vertexColors: true, roughness: .96 });
  grit.userData.noShadow = true;
  art.batch.add(grit, g);
  return lane;
}

function paddocks(art, height) {
  const rng = random(580);
  for (const [x, z, w, d] of plots) {
    const a = x - w - 1, b = x + w + 1, c = z - d - 1, e = z + d + 1;
    const corners = [[a, c], [a, e], [b, e], [b, c], [a, c]];
    for (let k = 0; k < 4; k++) {
      const [ax, az] = corners[k], [bx, bz] = corners[k + 1];
      const count = Math.ceil(hypot(bx - ax, bz - az) / 3.35);
      let previous;
      for (let i = 0; i <= count; i++) {
        const x = mix(ax, bx, i / count), z = mix(az, bz, i / count), y = height(x, z);
        if (i) art.timber([x, y + .6, z], [.19, 1.56 + .13 * rng(), .19]);
        if (previous) {
          const [u, v, t] = previous;
          for (const level of [.48, 1.13])
            art.plank([u, v + level, t], [x, y + level, z], .14);
          if (k === 2 && i === Math.ceil(count / 2))
            art.plank([u, v + .46, t], [x, y + 1.14, z], .16);
        }
        previous = [x, y, z];
      }
    }
  }
}

export function buildFoundryHills(GE, art) {
  const land = terrain(GE, art);
  land.lane = serviceLanes(GE, art, land.height);
  const { bough, quality } = groves(GE, art, land);
  paddocks(art, land.height);
  const clear = (x, z) => verge(x, z) > 9 && !yards.some(y => margin(x, z, y) < 1)
    && !plots.some(f => margin(x, z, f) < .2)
    && !land.lane.some(([u, v]) => (x - u) ** 2 + (z - v) ** 2 < 7);
  const update = buildMeadows(GE, art, land, plots, bough, clear);
  return { ...land, update, quality };
}
