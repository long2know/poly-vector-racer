import { clamp, mix, random } from './math.js';

const { abs, cos, hypot, max, min, PI, sin } = Math;
const sides = [-1, 1];

function between([x, z], [u, v], t) {
  return [mix(x, u, t), mix(z, v, t)];
}

function bend(points) {
  const result = [points[0]];
  for (let i = 1; i < points.length; i++) {
    result.push(between(points[i - 1], points[i], .26), between(points[i - 1], points[i], .74));
  }
  return [...result, points.at(-1)];
}

// A single local plan lays out the parcels, their access roads and their
// planting. Everything here is scenery; only the native strip is a runway.
export function dressDistrict(GE, island, sites, kind, batch, rng) {
  const { height: y, width, length } = island;
  const { houses, roofs, glass, drums, lanes, crops, facades, shade, cast, open } = batch;
  const paint = new GE.Color(), trees = [], corridors = [], occupied = [], fields = [], fronts = [], plots = [];
  const plaster = [0xc8b99d, 0xe0d6bf, 0xb6b6a9, 0x9b7463, 0x94a4a6];
  const tile = [0xb25838, 0x6f7776, 0x914930, 0x49555c, 0xc47443, 0x9b6652];
  const pick = colors => colors[Math.floor(rng() * colors.length)];

  // Keep the whole footprint, not just the centre, out of lanes and
  // fields. The road normal is the remaining separating axis after X/Z.
  function clear(x, z, w, d = w, grass = false) {
    if (!open(x, z, max(w, d), grass)) return false;
    for (const p of occupied) if (abs(x - p[0]) < w + p[2] && abs(z - p[1]) < d + p[3]) return false;
    for (const p of corridors) {
      if (abs(x - p.x) > w + p.w || abs(z - p.z) > d + p.d) continue;
      if (abs((x - p.x) * p.nx + (z - p.z) * p.nz) < p.edge + abs(w * p.nx) + abs(d * p.nz)) return false;
    }
    for (const plot of fields) {
      if (abs(x - plot.x) > w + plot.w || abs(z - plot.z) > d + plot.d) continue;
      if (plot.lines.every(p => (x - p.x) * p.nx + (z - p.z) * p.nz < abs(w * p.nx) + abs(d * p.nz))) return false;
    }
    return true;
  }

  function stand(x, z, w, d, h = 20, count = 30) {
    shade(x, z, min(w, d) * 1.27);
    for (let i = 0; i < count; i++) {
      const a = rng() * PI * 2, r = Math.sqrt(rng());
      trees.push([x + w * r * cos(a), z + d * r * sin(a), h * (1.2 + .45 * rng() - .66 * r)]);
    }
  }

  function hedge(a, b, height, spacing = 10, habit = 'cypress') {
    const n = hypot(b[0] - a[0], b[1] - a[1]) / spacing;
    for (let j = 1; j < n; j++) {
      if (rng() < .11) continue;
      const [x, z] = between(a, b, j / n);
      trees.push([x + rng() * 4 - 2, z + rng() * 4 - 2, height * (.67 + .53 * rng()), habit]);
    }
  }

  // An uneven high spine of umbrella pines, broadleaf shoulders and
  // ragged edges. Leave saddles between the crests, not parallel rows.
  function ridge(points, radius, height) {
    const path = bend(points), phase = rng() * 12;
    let run = 0;
    for (let i = 1; i < path.length; i++) {
      const [x, z] = path[i - 1], [a, b] = path[i], span = hypot(a - x, b - z);
      const c = (a - x) / span, s = (b - z) / span;
      for (let t = 0; t < span; t += 9 + 6 * rng()) {
        const k = run + t, width = radius * (.88 + .24 * cos(.023 * k + phase) + .21 * sin(.056 * k));
        const drift = radius * .31 * sin(.041 * k + phase);
        for (let u = -width + 9 * rng(); u < width; u += 7 + 8 * rng()) {
          const peak = 1 - abs(u / width), v = t + 12 * rng() - 6;
          if (rng() > .62 + .54 * peak) continue;
          const h = height * (.28 + .57 * peak + rng() * .33) * (.93 + .16 * sin(.036 * k));
          trees.push([x + c * v - s * (u + drift), z + s * v + c * (u + drift), h, peak > .58 ? 'pine' : 'oak']);
        }
      }
      run += span;
    }
  }

  function road(points, w = 12, paved = true, curved = true, housing = 0) {
    const path = curved && points.length > 2 ? bend(bend(points)) : points;
    const half = w / 2, edge = half + (paved ? 2.8 : 1.4);
    const section = [-edge, -half, -half + .5, half - .5, half, edge];
    const tones = paved ? [0x91896d, 0xc2ae89, 0x575a57] : [0x80704c, 0x9c835d, 0xb49d72];
    const joints = path.map(([x, z], i) => {
      const [a, b] = path[max(0, i - 1)], [c, d] = path[min(path.length - 1, i + 1)];
      const r = 1 / hypot(c - a, d - b);
      if (i) {
        const span = hypot(a - x, b - z);
        corridors.push({ x: (a + x) / 2, z: (b + z) / 2, w: abs(a - x) / 2 + edge,
          d: abs(b - z) / 2 + edge, nx: (b - z) / span, nz: (x - a) / span, edge });
        if (housing) fronts.push({ x, z, a, b, edge, span, housing });
      }
      return [x, z, (d - b) * r, (a - c) * r];
    });
    lanes.grid(5, joints.length - 1, (u, v, i) => {
      const [x, z, dx, dz] = joints[i], j = Math.round(u * 5);
      const a = x + dx * section[j], b = z + dz * section[j];
      // Seat shoulders below both road crowns: the tan verge must not
      // stripe across an intersecting lane at the same depth.
      const band = min(j, 5 - j), lift = band < 2 ? .014 : paved ? .037 : .024;
      return [a, y + lift, b, a / 14, b / 14, paint.setHex(tones[band])];
    });
  }

  // Furrows and wheel tracks follow a parcel's changing width. Reverse
  // the planting direction on some strips without reversing the winding.
  function field(a, b, c, d, color, turn = false) {
    if ((b[0] - a[0]) * (c[1] - a[1]) < (c[0] - a[0]) * (b[1] - a[1])) [a, b, c, d] = [b, a, d, c];
    if (turn) [a, b, c, d] = [b, d, a, c];
    const w = hypot(b[0] - a[0], b[1] - a[1]), l = hypot(c[0] - a[0], c[1] - a[1]);
    const n = clamp(Math.round(w / 5), 12, 58);
    const insetU = min(.18, 16 / w), insetV = min(.18, 14 / l);
    const at = (u, v) => between(between(a, b, mix(insetU, 1 - insetU, u)),
      between(c, d, mix(insetU, 1 - insetU, u)), mix(insetV, 1 - insetV, v));
    const corners = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)];
    const [x, z] = at(.5, .5);
    const lines = corners.map(([x, z], i) => {
      const [u, v] = corners[(i + 1) % 4];
      return { x, z, nx: v - z, nz: x - u };
    });
    fields.push({ x, z, lines, w: max(...corners.map(p => abs(x - p[0]))), d: max(...corners.map(p => abs(z - p[1]))) });
    const bands = Array.from({ length: n + 1 }, (_, i) => (i % 11 === 2 ? .61 : i % 2 ? .87 : 1.04) + rng() * .13);
    crops.grid(n, 6, (u, v, i, j) => {
      const [x, z] = at(u, [0, .035, .26, .5, .74, .965, 1][i]);
      const sun = .95 + .11 * sin(.049 * x + .037 * z) + .09 * cos(.083 * x - .014 * z);
      const light = (i === 0 || i === 6 || !u || u === 1 ? .55 : 1) * bands[j] * sun;
      return [x, y + .008, z, x / 19, z / 19, paint.setHex(color).multiplyScalar(light)];
    });
  }

  function cottage(x, z, w, d, h, angle = 0, roof = pick(tile)) {
    const c = cos(angle), s = sin(angle);
    const a = .5 * (w * abs(c) + d * abs(s)) + 1.1, b = .5 * (w * abs(s) + d * abs(c)) + 1.1;
    if (!clear(x, z, a, b)) return false;
    occupied.push([x, z, a + 2, b + 2]);
    const wall = pick(plaster), cross = w < 32 && sin(3.2 * x + z) > .48;
    const age = .5 + .5 * cos(x - .71 * z), rise = min(6, d * (.17 + age * .2));
    const detailed = kind === 'strip' || kind === 'bay' && z < -2130 && abs(x) < 1160 || kind === 'duel' && z < -175;
    houses.add(x, y + h * .5, z, w, h, d, wall, angle);
    if (cross) roofs.add(x, y + h, z, d + 1.6, rise, w + 1.8, roof, angle + PI / 2);
    else roofs.add(x, y + h, z, w + 1.8, rise, d + 1.6, roof, angle);
    if (w > 36) glass.add(x, y + h * .61, z, w + .18, h * .21, d + .18, 0x42575b, angle);
    else for (const side of sides) {
      const floors = h > 8 ? 2 : 1;
      for (let level = 0; level < floors; level++) for (let i = -2; i <= 2; i++) {
        const door = !level && !i, end = abs(i) === 2;
        const tint = door ? (cross ? 0x305d57 : 0x633831) : age > .5 ? 0x354550 : 0x496766;
        facades.grid(1, 1, (u, v) => {
          const along = (u - .5) * min(3.8, w * (door ? .14 : .104 + .093 * age));
          const dx = end ? (w / 2 + .065) * Math.sign(i) : i * w * .314 + along;
          const dz = end ? d * .21 * side + along : side * (d / 2 + .065);
          const above = h / floors * (level + (door ? .69 * v : .28 + .39 * v));
          return [x + dx * c - dz * s, y + above, z + dx * s + dz * c, u, v, paint.setHex(tint)];
        });
      }
    }
    if (d < 22 && rng() < .65) {
      const along = cross ? 0 : w * .28, across = cross ? d * .21 : 0;
      houses.add(x + c * along - s * across, y + h + rise * .92, z + s * along + c * across, 1.6, 4.6, 1.8, 0xbba78f, angle);
    }
    shade(x, z, w * .91);
    cast(x, z, w + 1, d + 1, h + rise * .49, angle, detailed);
    return { x, z, w, d, h, angle, wall, roof, cross, rise, detailed };
  }

  function belfry(x, z) {
    if (!clear(x, z, 12)) return;
    occupied.push([x, z, 14, 14]);
    houses.add(x, y + 14, z, 13, 28, 13, 0xe5cfaa);
    for (const h of [3, 24, 34]) houses.add(x, y + h, z, 15.4, 1.1, 15.4, 0xc28c6b);
    for (const angle of [0, PI / 2]) glass.add(x, y + 17, z, 13.12, 6, 2.4, 0x324447, angle);
    glass.add(x, y + 29, z, 10, 9, 10, 0x324447);
    for (const a of sides) for (const b of sides) houses.add(x + 5.6 * a, y + 29, z + 5.6 * b, 2, 10, 2, 0xffdfa7);
    roofs.add(x, y + 34, z, 17, 10, 17, 0x944a31);
    cast(x, z, 14, 14, 38);
  }

  function silo(x, z, r, h) {
    occupied.push([x, z, r + 4, r + 4]);
    drums.add(x, y + h * .5, z, r, h, r, 0xbebfba);
    for (const k of [.08, .84, 1]) drums.add(x, y + h * k, z, r + .42, .94, r + .42, 0x55616a);
    shade(x, z, r * 2.4);
    cast(x, z, r * 1.77, r * 1.77, h);
  }

  const bay = kind === 'bay', duel = kind === 'duel', streets = [];
  const arterial = bay ? 348 : 213, outer = bay ? 1560 : 967, end = length * .427;
  if (bay) for (const s of sides) {
    road([[s * arterial, -end], [s * arterial, end]], 19);
    road([[-outer, s * end], [outer, s * end]], 21);
    road([[s * outer, -end], [s * outer, end]], 15);
  }
  for (const { x, z, width: w, height: h } of sites) {
    const d = w * (.53 + rng() * .36), color = pick(plaster);
    occupied.push([x, z, w / 2 + 13, d / 2 + 13]);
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
    shade(x, z, w * 1.12);
    cast(x, z, w * .9, d * .9, h);
    if (bay || duel) {
      const side = Math.sign(x);
      for (const street of [z + d * .5 + 24, z - d * .5 - 24]) {
        if (streets.some(([s, b]) => s === side && abs(b - street) < 148) ||
            sites.some(p => Math.sign(p.x) === side && abs(p.z - street) < p.width * .45 + 20)) continue;
        streets.push([side, street]);
        road([[side * arterial, street], [side * outer, street]], bay ? 11 : 9, true, false, .49);
        break;
      }
    }
  }
  const kit = { ...batch, y, paint, stand, ridge, hedge, road, field, cottage, belfry, silo, rng };
  if (duel) amberline(kit);
  if (bay) {
    bayFront(kit);
    occupied.push([697, -2885, 233, 115], [-605, -2953, 170, 47], [-883, -2962, 14, 14]);
  }
  if (kind === 'strip') coppercloud(kit);
  if (kind === 'mesa') {
    road([[-15, -8], [-63, -33], [-84, 8], [-52, 68], [18, 85], [77, 52], [74, -7], [17, -13]], 4, false);
    cottage(-24, 104, 17, 9, 5, .28, 0x685846);
    cottage(-47, 99, 10, 7, 4, .43, 0x586165);
    ridge([[-114, -22], [-101, -95], [-18, -117], [98, -103], [112, -17]], 26, 19);
    for (const [x, z, w, d, h] of [[-104, -93, 42, 41, 14], [-30, -111, 40, 19, 10],
      [74, -109, 58, 27, 17], [106, -48, 25, 51, 14], [88, 98, 59, 42, 13],
      [-81, 103, 62, 29, 14], [-112, -16, 22, 63, 12]]) stand(x, z, w, d, h, 25);
  }
  if (kind === 'key') {
    const w = width * .37, d = length * .41;
    road([[-.7 * w, -d], [-.26 * w, -.56 * d], [-.38 * w, 0], [.05 * w, .53 * d], [.5 * w, d]], 7, false, true, .67);
    ridge([[-.72 * w, -.95 * d], [-.85 * w, -.5 * d], [-.86 * w, .28 * d], [-.46 * w, .88 * d]], w * .29, 29);
    ridge([[.41 * w, .73 * d], [.88 * w, .91 * d], [w, .44 * d]], w * .24, 21);
    field([-.13 * w, -.63 * d], [.83 * w, -.75 * d], [-.22 * w, -.03 * d], [.89 * w, -.04 * d], 0x999455);
    field([-.2 * w, 0], [.89 * w, .02 * d], [.13 * w, .51 * d], [.79 * w, .48 * d], 0x798452, true);
    hedge([.83 * w, -.75 * d], [.84 * w, .5 * d], 15);
    for (let j = 0; j < 4; j++) cottage(-.73 * w + (j % 2) * 34, .13 * d + 28 * (j >> 1), 25, 14, 9, -.15);
  }

  // Set the cottages back from their own street. Check all the intersecting
  // streets, surveyed lots and farmyards before adding drives and gardens.
  for (const { x, z, a, b, edge, span, housing } of fronts) {
    const angle = Math.atan2(b - z, a - x), c = cos(angle), s = sin(angle);
    for (const side of sides) for (let t = 13 + 12 * rng(); t < span - 8; t += 30 + 13 * rng()) {
      if (rng() > housing) continue;
      const w = 15 + 11 * rng(), d = 11 + 7 * rng(), set = edge + d / 2 + 12 + 9 * rng();
      const u = x + t * c, v = z + t * s, px = u - set * s * side, pz = v + set * c * side;
      const home = cottage(px, pz, w, d, 6 + Math.floor(3 * rng()) * 3.5, angle);
      if (!home) continue;
      plots.push({ ...home, side, front: set - edge, court: rng() < .4 });
      trees.push([px + 15 * c + d * s * side, pz + 15 * s - d * c * side, 12 + rng() * 9, 'cypress']);
      if (rng() > .41) trees.push([px - (d + 9) * s * side, pz + (d + 9) * c * side, 14 + rng() * 11, 'oak']);
    }
  }
  const gardens = gardenPlots(kit, plots, clear);
  // Broken, low hedges follow the outside of the actual planted polygon,
  // rather than running across the crops at rectangular parcel edges.
  const wild = random(725);
  for (const { x, z, lines } of fields) {
    if (bay && abs(x) > 800 || duel && z > -470) continue;
    const edge = lines[Math.floor(wild() * lines.length)];
    const span = hypot(edge.nx, edge.nz), c = -edge.nz / span, s = edge.nx / span;
    for (let t = 8; t < span - 5; t += 4 + 2 * wild()) {
      const lush = .5 + .33 * cos(t * .083) + .17 * sin(.17 * t + x);
      if (wild() > lush + .15) continue;
      const a = edge.x + t * c + 6 * s, b = edge.z + t * s - 6 * c;
      if (clear(a, b, 4)) gardens.push({ x: a, z: b, w: 3.4, h: 2 + 6 * lush, angle: Math.atan2(s, c), tint: 0xbac98e });
    }
  }
  return { trees, clear, corridors, gardens };
}

// Work in the house frame with the gate at negative depth. The garden
// seed is independent: changing a window must not regrow the forest.
function gardenPlots({ y, yards, paint, houses, roofs, facades, cast, open }, plots, clear) {
  const gardens = [], rng = random(5701);
  const lawns = [0x748e5a, 0x8d995c, 0xafab71, 0x65805a, 0x91906a];
  for (const { x, z, w, d, h, angle, wall, roof, side, front, court, cross, rise, detailed } of plots) {
    const c = side * cos(angle), s = side * sin(angle);
    const at = (u, v) => [x + c * u - s * v, z + s * u + c * v];
    const point = (u, v, lift, tint, sun, alpha = 1) => {
      const [a, b] = at(u, v);
      return [a, y + lift, b, a / 7, b / 7, paint.setHex(tint).multiplyScalar(sun), alpha];
    };
    const half = min(14.7, w / 2 + 2.2 + 3.4 * rng()), back = d / 2 + 6 + 9 * rng();
    const gate = (rng() < .5 ? -1 : 1) * w * (.1 + .16 * rng()), skew = .82 + .21 * rng();
    const lawn = lawns[Math.floor(rng() * lawns.length)];
    const room = sides.every(k => open(...at(k * half, -front), .2) && open(...at(k * half * skew, back), .2));
    if (room) {
      // Carry the meadow into irregular plot margins. Only the more
      // closely tended ground by the house takes the full garden tint.
      const n = detailed ? 3 : 2;
      yards.grid(n, n, (u, v) => {
        const inset = abs(u - .5) * abs(v - .5) * (.76 + .56 * sin(x + 7 * u + 5 * v));
        const along = (2 * u - 1) * half * mix(1, skew, v) * (1 - inset);
        const depth = mix(-front, back, v) * (1 - inset * .69);
        const edge = u === 0 || v === 0 || u === 1 || v === 1;
        return point(along, depth, .006, lawn, .66 + .54 * rng(), edge ? 0 : .74);
      });
    }
    const gravel = court ? 0xb6ab93 : rng() < .5 ? 0xb99976 : 0xcbc1a6;
    const throat = 1.45 + 1.4 * rng(), porch = court ? w * .35 : 1.6 + rng();
    yards.grid(detailed ? 3 : 1, detailed ? 2 : 1, (u, v, i, j) => {
      const across = detailed ? [-1, -.74, .74, 1][j] : 2 * u - 1;
      return point(gate * (1 - v ** 2) + across * mix(throat, porch, v), mix(-front - .63, -d / 2, v),
        .019, gravel, 1.05 - .31 * v, detailed && abs(across) === 1 ? .08 : .89);
    });
    if (!room || !detailed) continue;
    const k = -Math.sign(gate);
    if (court) {
      const [a, b] = at(.27 * w * k, -d / 2 - .45), wide = .38 * w, eave = min(4.9, .65 * h);
      houses.add(a, y + eave / 2, b, wide, eave, 3.9, wall, angle);
      roofs.add(a, y + eave, b, 5.1, eave * .35, wide + .73, roof, angle + PI / 2);
      cast(a, b, wide, 4.3, eave, angle);
      facades.grid(1, 1, (u, v) => point(.27 * w * k + (u - .5) * wide * .77, -d / 2 - 2.46,
        eave * (.28 + .46 * v), 0x365259, 1));
    } else {
      const cloth = cross ? 0x647f70 : 0xa55037;
      facades.grid(6, 1, (u, v, i, j) => point((u - .5) * w * .64, -d / 2 - .09 - v * 2.85,
        h / (h > 8 ? 2 : 1) * .79 - v * .97, j % 2 ? 0xe7d3a7 : cloth, 1));
    }
    if (!cross && rng() < .44) {
      for (const sign of sides) facades.grid(1, 1, (u, v) => {
        const depth = (d + 1.6) * (v * .21 - .34);
        return point((u - .5 + sign * .56) * w * .18, depth, h + rise * (1 + 2 * depth / (d + 1.6)) + .09,
          0x344751, .82 + .34 * v);
      });
    }
    // Low broken garden hedges flank the gate; leave the walks open.
    const end = front - d / 2 - 3, hedge = rng() < .5 ? 0xe2e3ab : 0xaeca93;
    for (let t = 4; t < end; t += 2.4 + 1.2 * rng()) {
      const [a, b] = at(k * (half - 2.9 + rng() * 1.1), -front + t);
      if (clear(a, b, 2.9)) gardens.push({ x: a, z: b, w: 2.3 + .32 * cos(t), h: 2.4 + 2.4 * rng(),
        angle: angle + PI / 2 + .32 * sin(x + t), tint: hedge });
    }
    const [a, b] = at(.24 * w * k, back - 3);
    if (clear(a, b, 4.3)) gardens.push({ x: a, z: b, w: 3.8, h: 5.7 + 2.2 * rng(), angle, tint: 0xe0d595 });
  }
  return gardens;
}

function amberline({ road, stand, ridge, hedge, field, cottage, belfry, silo, houses, y }) {
  // Terraces radiate from the winding valley road, then open onto
  // the village green. The southwest end stays clear of the strip.
  const rows = [
    [-2120, -504, -355, -122, 172, 485, 945],
    [-1710, -511, -351, -236, 77, 342, 933],
    [-1405, -519, -342, -117, 104, 488, 900],
    [-1150, -527, -404, -230, 38, 320, 855],
    [-912, -870, -439, -124, 127, 391, 932],
    [-724, -952, -352, 55, 244, 578, 988],
    [-470, -961, -592, -4, 363, 544, 885],
    [-208, -901, -505, -198, 250, 457, 855],
  ].map(([z, ...xs], j) => xs.map((x, i) => [x, z + 37 * sin(.97 * j + 2.3 * i)]));
  const hues = [0xa89e5b, 0x607740, 0x988050, 0xc6a454, 0x778b4e, 0x99845d, 0x456443];
  for (let j = 1; j < rows.length; j++) for (let i = 0; i < 5; i++) {
    const a = rows[j - 1][i], b = rows[j - 1][i + 1], c = rows[j][i], d = rows[j][i + 1];
    if (i === 2 && j === 2 || i === 1 && j === 3 || i === 4 && j === 4 || i === 0 && j === 7) {
      ridge([between(a, b, .28), between(between(a, b, .5), between(c, d, .83), .52), between(c, d, .41)], 96, 32);
    } else if (i === 1 && j === 4 || i === 3 && j === 3 || i === 2 && j === 6) {
      const [x, z] = between(between(a, b, .5), between(c, d, .5), .5);
      road([[x, z], between(c, d, .58)], 7, false);
      houses.add(x, y + .008, z, 117, .012, 93, 0x9e916f);
      cottage(x - 28, z - 18, 44, 24, 13, 0, 0x97492f);
      cottage(x - 23, z + 19, 38, 16, 10, 0, 0x614b40);
      for (const dx of [19, 39]) silo(x + dx, z - 15, 8, 31);
      cottage(x + 41, z + 18, 23, 18, 8, PI / 2);
      stand(x - 71, z, 17, 53, 17, 24);
    } else if (!(i === 1 && j === 7 || i === 3 && j === 2)) {
      field(a, b, c, d, hues[(i * 3 + j * 4) % hues.length], (i + j) % 3 === 0);
    }
    if ((i + j) % 2) hedge(a, c, 15 + (i * j) % 8, 7);
    if ((i + j) % 3 === 0) hedge(c, d, 13, 9, 'oak');
  }
  road([...rows.map(row => row[2]), [-213, 224], [-213, 2120]], 14, true, true, .71);
  road([...rows.map(row => row[4]), [213, 67], [213, 2140]], 10);
  road([[98, -1700], [164, -1590], [307, -1540], [404, -1484], rows[2][4]], 8, true, true, .92);
  belfry(181, -1518);
  road(rows[5], 10);
  for (const i of [2, 4, 6]) road(rows[i], 6, false, false);
  road([[-967, 2140], [-967, 258], [-811, 45], [-784, -388], rows[5][0]], 10);
  road([[865, -379], [949, 214], [967, 510], [967, 2140]], 9);
  ridge([[-162, -1640], [-64, -1490], [-174, -1308], [-334, -1154], [-237, -897]], 78, 32);
  ridge([[467, -1335], [708, -1143], [921, -970], [984, -635]], 94, 31);
  ridge([[-552, -695], [-807, -524], [-883, -226], [-741, 56]], 81, 28);
  ridge([[-416, -87], [-367, 505], [-663, 736], [-467, 1583], [-638, 2038]], 97, 32);
  ridge([[547, -92], [796, 587], [584, 1143], [741, 1532], [525, 2183]], 108, 34);
  ridge([[-36, 843], [129, 507], [-46, 82], [27, -245]], 84, 31);
  road([[-748, -340], [-175, -340]], 8);
  for (let i = 0; i < 9; i++) for (const side of sides)
    cottage(-589 + 45 * i, -340 + side * 28, 21, 15, 8 + (i % 3) * 2);
  for (const [x, z] of [[-718, -627], [527, -718], [89, -1164], [-401, -923], [385, -1576],
    [-945, -117], [832, -885], [684, -1378]]) stand(x, z, 47, 35, 22, 45);
}

function coppercloud({ road, stand, ridge, field, cottage, belfry, hedge }) {
  road([[-74, 173], [-33, 306], [13, 362], [155, 329], [260, 393], [316, 562], [289, 766], [449, 812]], 10, true, true, .68);
  road([[-70, 182], [81, 219], [190, 192], [274, 239], [298, 335], [275, 427]], 9, true, true, .98);
  road([[158, 200], [144, 265], [104, 342]], 7, false, true, .86);
  road([[280, 226], [312, 143], [233, -58], [96, -278], [167, -506]], 9, true, true, .71);
  road([[308, 553], [430, 516], [498, 368]], 7, false);
  belfry(53, 277);
  for (let i = 0; i < 3; i++) cottage(360 + i * 38, 568 - 12 * i, 28, 17, 9, -.29);
  field([333, 236], [530, 246], [341, 494], [476, 463], 0xa49852);
  field([353, 612], [506, 557], [411, 775], [539, 723], 0x7e8b52, true);
  hedge([342, 611], [496, 554], 17, 7);
  hedge([73, 237], [121, 332], 18, 7);
  ridge([[-55, 296], [-15, 402], [92, 420], [186, 412], [241, 512], [249, 747]], 59, 31);
  ridge([[-26, -271], [155, -155], [18, 25], [77, 148], [201, 97], [298, 196]], 85, 32);
  ridge([[-49, 128], [8, 149], [88, 151], [209, 168], [231, 266]], 38, 22);
  ridge([[-478, -700], [-506, -84], [-469, 247], [-516, 731]], 72, 31);
  ridge([[480, 191], [325, -227], [502, -495], [418, -774]], 109, 36);
  ridge([[432, 698], [502, 501], [471, 332]], 76, 27);
  stand(190, 268, 46, 38, 21, 47);
  for (const [x, z, w, d] of [[-57, 409, 69, 27], [85, 404, 59, 22], [232, 452, 33, 49],
    [257, 594, 28, 98], [288, 304, 37, 56], [498, 727, 67, 41], [-121, 657, 25, 63]])
    stand(x, z, w, d, 19, 43);
}

function bayFront(kit) {
  const { road, field, stand, ridge, hedge, cottage, belfry, houses, drums, glass, stones, y, sea, rng, silo, cast } = kit;
  road([[-1557, -2562], [-1333, -2783], [-979, -2721], [-714, -2817], [-482, -2790],
    [-253, -2670], [249, -2652], [624, -2750], [1155, -2686], [1557, -2562]], 14, true, true, .79);
  road([[-491, -2781], [-275, -2883], [-142, -2884], [-54, -2793], [127, -2781],
    [257, -2866], [409, -2786], [487, -2719]], 10, true, true, .97);
  road([[-296, -2900], [-184, -2717], [-242, -2527], [-158, -2412], [148, -2390], [348, -2263]], 9, true, true, .83);
  road([[-348, -2244], [-220, -2342], [-112, -2418]], 8, false);
  road([[226, -2853], [166, -2659], [281, -2519], [221, -2341]], 10, true, true, .87);
  belfry(-136, -2729);
  belfry(289, -2399);
  ridge([[-704, -2680], [-492, -2591], [-322, -2681], [-217, -2794], [-54, -2713], [81, -2743]], 66, 31);
  ridge([[-515, -2475], [-334, -2410], [-265, -2210], [-159, -2051], [-272, -1674]], 91, 32);
  ridge([[-224, -2534], [-95, -2456], [36, -2531], [175, -2437], [184, -2254], [260, -1824]], 78, 30);
  ridge([[-288, -2943], [-112, -2970], [128, -2861], [248, -2936], [381, -2861]], 51, 24);
  ridge([[257, -2574], [476, -2477], [713, -2296], [644, -2127], [737, -1882]], 115, 35);
  ridge([[-1176, -2548], [-996, -2280], [-586, -2207], [-735, -1779], [-482, -1555]], 97, 36);
  field([-167, -2324], [110, -2322], [-123, -2088], [71, -2056], 0xa29a59);
  field([-131, -2073], [76, -2047], [-89, -1870], [97, -1860], 0x77894c, true);
  hedge([-146, -2328], [-85, -1892], 14, 6);
  hedge([125, -2301], [106, -1872], 19, 7);
  hedge([72, -2660], [188, -2504], 19, 7);
  for (const side of sides) {
    road([[side * 348, -2562], [side * 382, -2730], [side * 436, -2844], [side * 454, -2952]], 10);
    ridge([[side * 1427, -2673], [side * 1310, -2111], [side * 1443, -1217], [side * 1092, -423]], 121, 36);
    ridge([[side * 461, -1520], [side * 697, -1126], [side * 550, -612], [side * 818, 5]], 92, 32);
    ridge([[side * 527, -74], [side * 993, 571], [side * 753, 1166], [side * 1269, 2372]], 145, 38);
    ridge([[side * 156, 1881], [side * 372, 2242], [side * 794, 2580], [side * 1646, 2771]], 99, 32);
    hedge([side * 298, -1590], [side * 298, 2047], 21, 13);
    for (let i = 0; i < 11; i++) {
      const x = side * (350 + i * 135), z = -2770 + rng() * 133;
      stand(x, z, 77, 33, 25, 36);
      stand(x + 47, -2969 + 29 * rng(), 82, 25, 20, 24);
    }
    for (let j = 0; j < 11; j++) {
      const z = -2515 + 449 * j;
      field([side * 1594, z], [side * 1907, z + 42], [side * 1594, z + 416], [side * 1907, z + 440],
        j % 3 ? 0x77864d : 0xb09557, side < 0);
      hedge([side * 1936, z], [side * 1936, z + 437], 18);
    }
  }

  // The fishing harbour and the working port share the native sea. Only
  // floating pontoons, moored hulls and a rubble breakwater go beyond land.
  function mole(points) {
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i], [a, b] = points[i - 1], count = hypot(a - x, b - z) / 8;
      for (let j = 0; j < count; j++) {
        const [u, v] = between(points[i - 1], points[i], j / count);
        for (const k of [-1, 0, 1]) stones.add(u + k * 9 + 3 * rng(), sea, v + k * 6,
          8 + rng() * 6, (k ? 2 : 4) + rng() * 1.8, 8 + rng() * 6, k ? 0x666962 : 0x898475, rng() * PI);
      }
    }
  }
  mole([[-935, -2996], [-962, -3120], [-849, -3232], [-708, -3261], [-595, -3236]]);
  mole([[-388, -2996], [-371, -3102], [-439, -3176]]);
  mole([[996, -2996], [1017, -3130], [878, -3201], [642, -3201]]);
  mole([[331, -2996], [336, -3095], [307, -3141], [196, -3173]]);
  for (const [x, z] of [[-595, -3236], [-439, -3176], [642, -3201]]) {
    drums.add(x, sea + 7, z, 2, 8, 2, 0xe8d9b7);
    drums.add(x, sea + 11.5, z, 2.5, 2, 2.5, 0xbd4525);
  }
  const lx = -883, lz = -2962;
  cast(lx, lz, 17, 17, 52);
  for (let i = 0; i < 4; i++) {
    const r = 10.8 - i * 1.44;
    drums.add(lx, y + 5.5 + i * 11, lz, r, 11, r, i % 2 ? 0xb14c35 : 0xf0e2c6);
  }
  drums.add(lx, y + 45, lz, 10, 2, 10, 0x3d4444);
  drums.add(lx, y + 49, lz, 5.9, 6, 5.9, 0xcde9e6);
  drums.add(lx, y + 53, lz, 7, 2, 7, 0x34404a);
  drums.add(lx, y + 57, lz, .45, 7, .45, 0x394449);
  for (let i = 0; i < 4; i++) cottage(-935 + i * 38, -2916, 27, 17, 9, -.09);
  road([[-1100, -2747], [-934, -2878], [-820, -2894], [-559, -2879]], 9);
  for (let i = 0; i < 8; i++) {
    const x = -1350 + i * 42;
    cottage(x, -2859 + i * 8, 24, 17, 9 + (i % 3), .19);
    cottage(x, -2893 + i * 8, 22, 16, 11, .19);
  }
  for (const x of [-718, -603, -488]) {
    houses.add(x, y + .03, -2955, 113, .05, 88, 0x928b7f);
    cottage(x - 24, -2947, 51, 29, 12, 0, 0x7d5745);
    cottage(x + 32, -2947, 41, 29, 10, 0, 0x516370);
  }
  marina(kit);
  houses.add(697, y + .024, -2885, 464, .04, 228, 0x8a887d);
  for (let i = 0; i < 4; i++) {
    cottage(557 + 46 * i, -2852, 105, 41, 19, PI / 2, i % 2 ? 0x667782 : 0x757b7b);
    silo(791 + 54 * (i % 2), -2817 - 65 * (i >> 1), 21, 26);
  }
  for (const x of [591, 741, 876]) {
    const orange = 0xc88532;
    cast(x, -2977, 28, 12, 41);
    for (const side of sides) {
      houses.add(x + side * 13, y + 19, -2977, 4, 40, 13, orange, 0, side * .33);
      houses.add(x + side * 4, y + 45, -2977, 1.7, 29, 4, orange, 0, side * .21);
    }
    houses.add(x, y + 35, -2977, 27, 7, 20, 0x535b5c);
    glass.add(x - 5, y + 41, -2981, 10, 5, 9, 0x324f5a);
    houses.add(x - 8, y + 44, -2998, 99, 4, 6, orange, -1.97, .09);
    houses.add(x - 23, y + 31, -3032, 1, 32, 1, 0x364142);
    houses.add(x - 23, y + 15, -3032, 15, 2.5, 5, orange);
  }
}

function marina({ houses, glass, marine, wash, sea, y, rng, paint: ink }) {
  function yacht(x, z, length, angle, sail = false) {
    const c = cos(angle), s = sin(angle), beam = length * .173;
    const at = (u, v) => [x + u * c - v * s, z + u * s + v * c];
    const box = (batch, u, h, v, w, height, d, color) => {
      const [a, b] = at(u, v);
      batch.add(a, sea + h, b, w, height, d, color, angle);
    };
    const hull = [0x214158, 0x206b73, 0x9f422c, 0x344b65][Math.floor(4 * rng())];
    const cuts = [.015, .79, .95, 1, .79, .48, .015], station = [0, .042, .26, .52, .74, .91, 1];
    marine.grid(6, 6, (u, v, i, j) => {
      const [a, b] = at((station[j] - .5) * length, [-.6, -.96, -1, 1, .96, .6, -.6][i] * cuts[j] * beam);
      const h = [-.75, 1.51, 2.1, 2.1, 1.51, -.75, -.75][i];
      return [a, sea + h + max(0, h * .43) * u ** 4, b, u, v, ink.setHex(h > 2 ? 0xfdf5de : hull)];
    });
    box(houses, -.09 * length, 2.49, 0, length * .51, 1.2, beam * 1.32, 0xe7e1d9);
    box(glass, -.12 * length, 3.47, 0, length * .29, 1, beam * 1.14, 0x32495d);
    box(houses, -.12 * length, 4.12, 0, length * .34, .45, beam * 1.21, 0xf6efe1);
    box(houses, length * .09, length * .46 + 2, 0, .34, length * .92, .34, 0xdce5e7);
    if (sail) for (const side of sides) {
      const width = length * (side < 0 ? .49 : .35);
      marine.grid(4, 4, (u, v, i) => {
        const [a, b] = at(.09 * length + side * (.28 + width * u * (1 - v)), beam * .61 * sin(PI * u) * (1 - v));
        return [a, sea + 4.6 + v * length * (side < 0 ? .81 : .67), b, u, v, ink.setHex(i === 3 ? hull : 0xfff5db)];
      });
    }
    wash.grid(6, 2, (u, v, i, j) => {
      const [a, b] = at((station[j] - .5) * length * 1.13, (v - .5) * 3.5 * beam * cuts[j]);
      return [a, sea + .081, b, u, v, ink.setHex(0x163442), i === 1 ? .76 : 0];
    });
  }
  for (const x of [-718, -603, -488, -242, -143, 137, 238]) {
    houses.add(x, sea + 1.3, -3074, 6, 2, 112, 0xb29c79);
    const drop = y - (sea + 2.3);
    houses.add(x, y - drop / 2, -3009, hypot(20, drop), .7, 5, 0xb4b6af, -PI / 2, -Math.atan2(drop, 20));
    for (const side of sides) for (let j = 0; j < 5; j++) {
      const b = -3022 - 22 * j;
      houses.add(x + side * 16, sea + 1.2, b - 8, 29, 1.65, 2, 0xa89e84);
      houses.add(x + side * 29, sea + 1.75, b - 8, .86, 4.5, .86, 0xe6dcc0);
      if (rng() > .16) yacht(x + side * 22, b + rng() * 4, 21 + rng() * 13, side > 0 ? 0 : PI);
    }
  }
  for (const [x, z, l, a] of [[-260, -3215, 32, .31], [-119, -3309, 39, .86], [132, -3231, 27, 2.6],
    [353, -3316, 37, -.48], [468, -3156, 31, .53], [-564, -3375, 33, .27], [-840, -3133, 27, .4]]) yacht(x, z, l, a, true);
}
