import { random } from './math.js';

const sides = [-1, 1];

function stands(art, placements, floodlights) {
  const { stock, stone, enamel, steel, lens } = art;
  if (placements.length) stock('terraces', placements.length, b => {
    for (let i = 0; i < 8; i++) {
      b.box(stone, [0, .29 * (i + 1), -i * .97], [15, .58 * (i + 1), 1], 0, 0, [7, 1]);
      for (const x of [-4, 4]) {
        b.box(enamel, [x, .58 * (i + 1) + .18, -i * .97], [6.7, .24, .46]);
        b.box(steel, [x, .58 * (i + 1) + .45, -i * .97 - .23], [6.7, .41, .084]);
      }
    }
    for (const x of [-7, 0, 7]) {
      b.box(steel, [x, 4.8, -7.25], [.3, 9.6, .36]);
      b.cylinder(steel, [x, 8, -4.1], .112, 6.94, [0, 3, 6.3], 8);
      b.box(steel, [x, 9.14, -3], [.27, .42, 10.4]);
    }
    b.box(stone, [0, 9.5, -3], [15.7, .31, 10.5], 0, 0, [6, 4]);
    b.box(enamel, [0, 9.38, 2.33], [15.7, .77, .22]);
    b.box(lens, [0, 9.17, 2.46], [15.1, .078, .045]);
  })(placements);
  if (floodlights.length) stock('tower lights', floodlights.length, b => {
    b.box(stone, [0, .7, 0], [1.86, 1.4, 1.86]);
    b.cylinder(steel, [0, 12, 0], .14, 22, [0, 1, 0], 10, .36);
    for (const x of [-1.43, 1.43]) b.cylinder(steel, [x * .5, 21, 0], .072, 3.92, [x, 3.6, 0], 7);
    for (const y of [22.58, 23.75]) for (let i = -2; i <= 2; i++) {
      b.box(steel, [i * 1.07, y, 0], [1.04, 1.07, .56]);
      b.box(lens, [i * 1.07, y, .298], [.86, .87, .064]);
    }
    b.box(enamel, [0, 24.36, 0], [5.58, .19, .84]);
  })(floodlights);
}

function woodlands(art, stats, trees) {
  const cells = new Map();
  for (const p of trees) {
    const key = `${Math.floor(p[0] / 165)}/${Math.floor(p[2] / 165)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(p);
  }
  const stands = Array.from(cells.values(), plants => ({ plants, fill: art.grove(plants.length) }));
  art.layers.push(high => {
    stats.trees = 0;
    for (const { plants, fill } of stands) {
      const selected = high ? plants : plants.filter((_, i) => i % 3 !== 2);
      fill(selected);
      stats.trees += selected.length;
    }
  });
}

export function buildYard(art, stats, yard, datum) {
  const { minX, maxX, minZ, maxZ } = yard.bounds, { GE } = art;
  const y = datum ?? yard.groundY - .4;
  const seats = [], towers = [], trees = [], rng = random(756);
  const corners = [[minX, -minZ], [maxX, -minZ], [maxX, -maxZ], [minX, -maxZ]];
  for (let i = 0; i < corners.length; i++) {
    const [x, z] = corners[i], [u, v] = corners[(i + 1) % corners.length];
    const length = Math.hypot(u - x, v - z), dx = (u - x) / length, dz = (v - z) / length;
    const pose = (s, d) => new GE.Matrix4().makeRotationY(Math.atan2(dz, -dx))
      .setPosition(x + s * dx - d * dz, y, z + s * dz + d * dx);
    const n = Math.floor((length - 10) / 17);
    for (let j = 0; j < n; j++) seats.push(pose(length * .5 + 17 * (j - (n - 1) / 2), 11));
    for (const s of [4, length - 4]) towers.push(pose(s, 5.8));
    for (let s = 0; s < length; s += 5.5) {
      const d = 26 + rng() * 16;
      trees.push([x + dx * s - d * dz, y, z + dz * s + d * dx, 12 + rng() * 11, rng() < .36]);
    }
  }
  stands(art, seats, towers);
  woodlands(art, stats, trees);
  stats.fixtures = seats.length + towers.length;
  stats.dressedSegments = corners.length;
}

function setback(points, x, z, radius) {
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length], dx = b.x - a.x, dz = b.z - a.z;
    const pad = Math.max(a.width, b.width) * .5 + radius;
    if (x < Math.min(a.x, b.x) - pad || x > Math.max(a.x, b.x) + pad ||
      z < Math.min(a.z, b.z) - pad || z > Math.max(a.z, b.z) + pad) continue;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    if ((x - a.x - dx * t) ** 2 + (z - a.z - dz * t) ** 2 < pad * pad) return false;
  }
  return true;
}

export function buildCircuit(art, stats, track, datum) {
  const { GE, steel, lens, enamel } = art, { points, edges } = track;
  const markers = [], seats = [], towers = [], trees = [], rng = random(279 + points.length);
  const ridge = track.name === 'Ridgeline Run';
  const stride = Math.max(track.isSpatial ? 3.6 : 5, track.length / 420);
  const across = new GE.Vector3(), up = new GE.Vector3(), back = new GE.Vector3();
  let station = 0, grove = 0, grandstand = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i], q = points[(i + 1) % points.length], edge = p.edge ?? edges?.[i];
    if (!p.road || !q.road || !edge || p.s < station) continue;
    station = p.s + stride;
    const { left, right } = edge;
    across.set(right.x - left.x, right.y - left.y, left.z - right.z).normalize();
    back.set(p.x - q.x, p.y - q.y, q.z - p.z).normalize();
    up.crossVectors(back, across).normalize();
    back.crossVectors(across, up);
    // The reflector centres sit outside the actual lips. No spanning panel
    // or invented underside, even where the loop turns through vertical.
    for (const side of sides) {
      const v = side < 0 ? left : right;
      const m = new GE.Matrix4().makeBasis(across, up, back);
      if (side < 0) m.makeBasis(across.clone().negate(), up, back.clone().negate());
      markers.push(m.setPosition(v.x, v.y, -v.z));
    }
    stats.dressedSegments++;
    if (!Number.isFinite(datum) || p.s < grove || up.y < .91 ||
      (track.course && p.s >= track.course.loopStart - 48 && p.s <= track.course.loopEnd + 35)) continue;
    grove = p.s + Math.max(16, track.length / 112);
    const yaw = Math.atan2(-across.z, across.x), dx = Math.cos(yaw), dz = Math.sin(yaw);
    for (const side of sides) {
      const v = side < 0 ? left : right;
      const pose = (x, z) => new GE.Matrix4().makeRotationY(yaw - side * Math.PI / 2).setPosition(x, datum, -z);
      const x = v.x + side * 19 * dx, z = v.z + side * 19 * dz;
      if (p.s >= grandstand && setback(points, x, z, 13)) {
        seats.push(pose(x, z));
        towers.push(pose(x - 10 * dz, z + 10 * dx));
        grandstand = p.s + Math.max(120, track.length / 10);
      }
      for (let k = 0; k < 5; k++) {
        const offset = side * (35 + rng() ** 2 * 145), along = (rng() - .5) * 36;
        const u = v.x + dx * offset - dz * along, w = v.z + dz * offset + dx * along;
        const h = (ridge ? 19 : 10) + rng() * 17;
        if (setback(points, u, w, 14 + h * .66)) trees.push([u, datum, -w, h, ridge || rng() < .28]);
      }
    }
  }
  if (markers.length) art.stock('deck reflectors', markers.length, b => {
    b.box(steel, [.084, -.32, 0], [.164, .57, .212]);
    b.box(steel, [.214, -.054, 0], [.41, .086, .244]);
    b.box(enamel, [.27, .105, 0], [.235, .32, .192], .028);
    for (const side of sides) b.box(lens, [.27, .176, side * .106], [.197, .099, .027]);
    b.cylinder(steel, [.206, -.38, 0], .05, .103, [1, 0, 0], 6);
  })(markers);
  stands(art, seats, towers);
  woodlands(art, stats, trees);
  stats.fixtures = markers.length + seats.length + towers.length;
}
