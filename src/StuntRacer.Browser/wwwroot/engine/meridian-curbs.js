import { random } from './math.js';

const plans = new WeakMap();
const models = ['hatch', 'estate', 'classic', 'van', 'hatch', 'beetle', 'estate', 'microbus'];
const pitch = 6.2, inset = 2.42;

// Engine space: road station increases along (dx,dz), positive u is the right bank.
function strips(roads) {
  const out = [];
  for (const road of roads) for (let i = 1; i < road.points.length; i++) {
    const a = road.points[i - 1], b = road.points[i];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < .01) continue;
    const dx = (b.x - a.x) / length, dz = (a.z - b.z) / length;
    const at = (s, u = 0) => [a.x + dx * s - dz * u, a.y + s / length * (b.y - a.y), -a.z + dz * s + dx * u];
    out.push({ road, x: a.x, z: -a.z, length, dx, dz, at, edge: road.width / 2 + (road.sidewalkWidth ?? 0) });
  }
  return out;
}

function layout(world) {
  const roads = strips(world.roads), paths = strips(world.walkways), rows = [];
  const ground = roads.filter(s => !s.road.bridge);
  const walls = [...world.buildings, ...world.structures].map(b => ({
    ...b, c: Math.cos(b.yaw), s: Math.sin(b.yaw),
  }));
  const areas = world.areas.map(area => ({
    id: area.id, name: area.name, park: area.kind === 'park', water: area.kind === 'water', y: area.points[0].y,
    l: Math.min(...area.points.map(p => p.x)), r: Math.max(...area.points.map(p => p.x)),
    near: Math.min(...area.points.map(p => -p.z)), far: Math.max(...area.points.map(p => -p.z)),
  }));
  function inside(strip, x, z, pad) {
    const u = x - strip.x, v = z - strip.z, t = u * strip.dx + v * strip.dz;
    return t >= -pad && t <= strip.length + pad && Math.abs(u * strip.dz - v * strip.dx) < strip.edge + pad;
  }
  function reserved(x, z, radius) {
    for (const row of rows) {
      const u = x - row.x, v = z - row.z;
      if (Math.abs(u * row.dx + v * row.dz) < row.length / 2 + radius &&
          Math.abs(u * row.dz - v * row.dx) < 1.68 + radius) return true;
    }
    return false;
  }
  function clear(point, radius, source, crossing, parking = false) {
    const [x, , z] = point, b = world.bounds;
    if (x - radius < b.minX || x + radius > b.maxX || -z - radius < b.minZ || -z + radius > b.maxZ) return;
    for (const s of roads) if (inside(s, x, z, s === source || s === crossing ? radius : radius + 6)) return;
    for (const s of paths) if (inside(s, x, z, radius + .28)) return;
    for (const w of walls) {
      const dx = x - w.centerX, dz = z + w.centerZ;
      if (Math.abs(w.c * dx + w.s * dz) < w.width / 2 + radius &&
        Math.abs(w.c * dz - w.s * dx) < w.depth / 2 + radius) return;
    }
    point[1] = world.groundY;
    for (const a of areas) {
      if (x + radius < a.l || x - radius > a.r || z + radius < a.near || z - radius > a.far) continue;
      if (a.water || parking && a.id !== 'civic-plaza') return;
      if (x >= a.l && x <= a.r && z >= a.near && z <= a.far) point[1] = a.y;
    }
    if (!reserved(x, z, radius)) return point;
  }

  function run(s, station, side, count, r) {
    const { dx, dz, at } = s, offset = side * (s.edge + inset);
    const length = pitch * count + 1.4;
    if (station - length / 2 < 9 || station + length / 2 > s.length - 9) return;
    // Sweep the full apron (including its corner returns), not just the axle centres.
    for (let t = -length / 2; t < length / 2 + 1; t++)
      if (!clear(at(station + t, offset), 2.03, s, null, true)) return;
    const [x, , z] = at(station, offset), y = world.groundY + .037;
    const cars = [], heading = Math.atan2(side * dx, -side * dz);
    let k = Math.floor(r() * models.length);
    for (let j = 0; j < count; j++) {
      const along = station + (j - (count - 1) / 2) * pitch + .52 * (r() - .5);
      const [cx, , cz] = at(along, offset + .24 * (r() - .5));
      const yaw = heading + .044 * (r() - .5);
      cars.push({ kind: models[k], id: Math.floor(r() * 2 ** 32), x: cx, y, z: cz, yaw });
      k = (k + 1 + Math.floor(r() * 3)) % models.length;
    }
    rows.push({ x, y, z, dx, dz, side, length, pitch, cars });
  }

  // Use the two flanks of each street-facing lot. The centre stays open for
  // the entrance; service alleys, shuttered loading docks and lawns get no bays.
  function frontage(s, x, z, span, depth, plaza) {
    const u = x - s.x, v = z - s.z, lateral = v * s.dx - u * s.dz;
    const gap = Math.abs(lateral) - depth / 2 - s.edge;
    if (plaza ? gap < -.5 || gap > 3 : gap < 11 || gap >= 24) return;
    const side = Math.sign(lateral), centre = u * s.dx + v * s.dz;
    const sections = Math.max(1, Math.round(span / 88)), width = span / sections;
    if (width < 56 || centre < 0 || centre > s.length) return;
    const r = random(Math.round(x * 823 + z * 2131 + lateral * 419 + centre * 43));
    for (let i = 0; i < sections; i++) for (const end of [-1, 1]) {
      const t = centre + (i - (sections - 1) / 2) * width;
      const count = width > 70 && r() < .24 ? 3 : 2;
      run(s, t + end * (width * .27 + (r() - .5) * 6), side, count, r);
    }
  }
  for (const s of ground) {
    if (!(s.road.sidewalkWidth > 0) || s.road.width < 20 ||
        Math.abs(s.at(0)[1] - s.at(s.length)[1]) > .01 || Math.abs(s.at(0)[1] - world.groundY) > .1) continue;
    for (const b of walls) {
      if (!['terracotta', 'glass-blue', 'sandstone-tower'].includes(b.style)) continue;
      const w = Math.abs(s.dx * b.c + s.dz * b.s), d = Math.abs(s.dx * b.s - s.dz * b.c);
      if (Math.min(w, d) > .001) continue;
      frontage(s, b.centerX, -b.centerZ, w * b.width + d * b.depth, d * b.width + w * b.depth, false);
    }
    for (const a of areas) if (a.id === 'civic-plaza') {
      const alongX = Math.abs(s.dx) > .999;
      if (alongX || Math.abs(s.dz) > .999)
        frontage(s, (a.l + a.r) / 2, (a.near + a.far) / 2,
          alongX ? a.r - a.l : a.far - a.near, alongX ? a.far - a.near : a.r - a.l, true);
    }
  }
  const parkAt = ([x, , z]) => areas.find(a => a.park && x >= a.l && x <= a.r && z >= a.near && z <= a.far);
  return { ground, clear, reserved, rows, parkAt };
}

// Static dressing and the shared moving/parked batch consume the very same reservations.
export function meridianCurbs(world) {
  if (!plans.has(world)) plans.set(world, layout(world));
  return plans.get(world);
}
