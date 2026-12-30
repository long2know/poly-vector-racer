import { clamp, mix, random } from './math.js';

const { cos, floor, hypot, max, min, PI, sin } = Math;
const smooth = t => t * t * (3 - 2 * t);

export function erosion(rng) {
  const samples = Float32Array.from({ length: 4096 }, () => rng() * 2 - 1);
  const at = (x, z) => samples[(z & 63) * 64 + (x & 63)];
  return (x, z) => {
    const i = floor(x), j = floor(z), u = smooth(x - i), v = smooth(z - j);
    return mix(mix(at(i, j), at(i + 1, j), u), mix(at(i, j + 1), at(i + 1, j + 1), u), v);
  };
}

// Walk the exact rectangular contact edge once. Fan the rock out around
// its corners below the lip instead of joining four extruded walls.
export function carveCliffs(GE, island, base, mesa, walls, stones, scrub) {
  const { width, length, height, centerX, centerZ } = island, relief = height - base;
  const rng = random(713 + centerX * 3 + centerZ * 7), noise = erosion(rng);
  const reach = mesa ? min(61, relief * .54) : min(31, relief * .72);
  const rows = mesa ? 48 : 12, rim = [];
  let run = 0;
  for (const [east, north] of [[0, 1], [-1, 0], [0, -1], [1, 0]]) {
    const span = north ? width : length, count = Math.ceil(span / (mesa ? 2.5 : 10));
    for (let j = 0; j < count; j++) {
      const t = j / count - .5, turn = (2 * t) ** 3 * PI / 4;
      const x = east * width / 2 - north * t * span, z = north * length / 2 + east * t * span;
      const nx = east * cos(turn) - north * sin(turn), nz = north * cos(turn) + east * sin(turn);
      const tilt = clamp(.97 * x / width - .36 * z / length +
        .4 * noise(x / 82, z / 82) + .13 * noise(x / 31, z / 31), -.86, .86);
      const fan = .44 + .16 * noise(x / 53 + 5, z / 53);
      // Signal Mesa has room for south-west fans, but the north shore
      // and the eastern service road sit close to its foot.
      const radius = mesa ? reach * (.86 - .16 * nx - .29 * nz) : reach;
      rim.push({ x, z, nx, nz, tilt, fan, radius, run });
      run += (span + reach * .62) / count;
    }
  }
  rim.push({ ...rim[0], run });

  const ink = new GE.Color(), shale = new GE.Color(0x514c49), chalk = new GE.Color(0xd3b999);
  const brush = new GE.Color(0x354e30), scree = new GE.Color(0x796d59), iron = new GE.Color(0x995d3d);
  const below = [];
  walls.grid(rim.length - 1, rows, (u, v, i, j) => {
    const { x, z, nx, nz, tilt, fan, radius, run } = rim[j];
    const y = base + relief * (v + v * (1 - v) * tilt);
    const fold = noise(x / 47 + y / 29, z / 47 - y / 24);
    const block = noise(x / 16 - y / 11, z / 16 + y / 8);
    const grain = noise(x / 5 + y / 4, z / 5 + y / 3);
    // Each resistant bed thins out independently. Soft rock retreats under
    // its cap; debris spreads down the lower, shallower angle of repose.
    const drift = noise(x / 65 + 2 * v, z / 65 - 2 * v);
    const bed = v + .038 * drift + .009 * block;
    const layer = v + .013 * drift + .004 * block;
    const bands = noise(layer * 32, (x + z) / 97);
    const split = noise(layer * 46 + 7, (x - z) / 37);
    const step = level => 1 - smooth(clamp((bed - level) / .049, 0, 1));
    const talus = max(0, 1 - v / fan);
    const shelves = .14 * step(.32) * (1 + noise(x / 41, z / 41 + 7)) +
      .14 * step(.56) * (1 + noise(x / 55 + 9, z / 55)) +
      .13 * step(.79) * (1 + noise(x / 38, z / 38 - 6));
    const rock = .19 * (1 - v) + .42 * talus ** 1.4 + shelves +
      (1 - v ** 8) * (.076 + .15 * fold + .056 * block + .022 * grain + .044 * bands + .021 * split);
    const d = radius * clamp(rock, .024 * (1 - v), 1.15);
    const px = x + nx * d, pz = z + nz * d, prev = below[j];
    const drop = prev ? prev.d - d : 0, rise = prev ? y - prev.y : 0;
    const slope = prev ? drop / hypot(rise, drop) : 1;
    const seat = clamp((slope - .23) * 1.5, 0, 1);
    const lip = max(0, v * 10 - 9);
    const wet = clamp(.17 + 1.3 * noise(x / 25 - y / 23, z / 25 - y / 17) + .68 * lip + .39 * talus, 0, 1);
    const soil = wet * min(1, .23 + .67 * seat + lip + .47 * talus);
    ink.copy(shale).lerp(chalk, clamp(.53 + .53 * bands + .22 * split + .14 * block, 0, 1))
      .lerp(iron, max(0, .42 * fold - .15 * block)).lerp(scree, talus).lerp(brush, soil)
      .multiplyScalar(.82 + .24 * slope + .24 * grain + .17 * split - .31 * talus ** 4);

    if (prev && (seat > .18 || lip > .4) && (mesa || v > .49)) {
      // Use a point on a shared triangle edge, not the nominal bed height.
      const t = .25 + .5 * rng(), r = mix(d, prev.d, t);
      const a = x + nx * r, b = z + nz * r, h = mix(y, prev.y, t);
      if (rng() < (mesa ? .66 : .53) * soil ** 2) {
        // Wind-stunted scrub clings to the face. Small trees gather on
        // the wetter shelves and spill over the rim in taller groups.
        const grove = clamp(.48 + noise(x / 58, z / 53 + 5) + .32 * seat, 0, 1);
        const size = 2 + (2 + 4 * soil + 8 * grove * v) * rng();
        const w = size * (.51 + .47 * rng());
        scrub.add(a, h - .22 * size, b, w, size, w * .78, grove > .62 ? 0xb8dbb1 : 0xeee4a5, rng() * PI);
        ink.multiplyScalar(.66);
      } else if (mesa && rng() < (.038 + .18 * talus) * seat) {
        const w = min(height - h, (1.1 + 3.7 * rng()) * (.7 + talus));
        stones.add(a, h, b, w, w * (.29 + .35 * rng()), w * .58,
          rng() < .5 ? 0x736b5b : 0x958368, Math.atan2(nx, -nz) + rng() - .5, .36 * block);
      }
    }
    // Measure texture travel along the sloping face, including the nearly
    // horizontal shelves where a height projection would smear the gravel.
    const arc = prev ? prev.arc + hypot(rise, drop) : -.63 * d;
    below[j] = { d, y, arc };
    // Cross-bed diagonals can span twice their unwrapped length.
    return [px, y, pz, run / 39, arc / 39, ink];
  });
}
