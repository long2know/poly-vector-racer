import { clamp, mix } from './math.js';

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
  const { houses, roofs, glass, drums, lanes, crops, shade } = batch;
  const paint = new GE.Color(), trees = [], corridors = [], occupied = [];
  const plaster = [0xc8b99d, 0xe0d6bf, 0xb6b6a9, 0x9b7463, 0x94a4a6];
  const tile = [0xa24f35, 0x6f7776, 0x814839, 0x49555c, 0xb06541];
  const pick = colors => colors[Math.floor(rng() * colors.length)];

  function stand(x, z, w, d, h = 20, count = 30) {
    shade(x, z, min(w, d) * 1.27);
    for (let i = 0; i < count; i++) {
      const a = rng() * PI * 2, r = Math.sqrt(rng());
      trees.push([x + w * r * cos(a), z + d * r * sin(a), h * (1.2 + .45 * rng() - .66 * r)]);
    }
  }

  function hedge(a, b, height, spacing = 10) {
    const n = hypot(b[0] - a[0], b[1] - a[1]) / spacing;
    for (let j = 1; j < n; j++) {
      if (rng() < .11) continue;
      const [x, z] = between(a, b, j / n);
      trees.push([x + rng() * 4 - 2, z + rng() * 4 - 2, height * (.67 + .53 * rng())]);
    }
  }

  function road(points, w = 12, paved = true, curved = true) {
    const path = curved && points.length > 2 ? bend(bend(points)) : points;
    const half = w / 2, edge = half + (paved ? 2.8 : 1.4);
    const section = [-edge, -half, -half + .5, half - .5, half, edge];
    const tones = paved ? [0x91896d, 0xc2ae89, 0x575a57] : [0x80704c, 0x9c835d, 0xb49d72];
    const joints = path.map(([x, z], i) => {
      const [a, b] = path[max(0, i - 1)], [c, d] = path[min(path.length - 1, i + 1)];
      const r = 1 / hypot(c - a, d - b);
      if (i) corridors.push({ x, z, dx: a - x, dz: b - z, edge });
      return [x, z, (d - b) * r, (a - c) * r];
    });
    lanes.grid(5, joints.length - 1, (u, v, i) => {
      const [x, z, dx, dz] = joints[i], j = Math.round(u * 5);
      const a = x + dx * section[j], b = z + dz * section[j];
      return [a, y + (paved ? .024 : .016), b, a / 14, b / 14, paint.setHex(tones[min(j, 5 - j)])];
    });
  }

  // Furrows and wheel tracks follow a parcel's changing width. Reverse
  // the planting direction on some strips without reversing the winding.
  function field(a, b, c, d, color, turn = false) {
    if ((b[0] - a[0]) * (c[1] - a[1]) < (c[0] - a[0]) * (b[1] - a[1])) [a, b, c, d] = [b, a, d, c];
    if (turn) [a, b, c, d] = [b, d, a, c];
    const w = hypot(b[0] - a[0], b[1] - a[1]), l = hypot(c[0] - a[0], c[1] - a[1]);
    const n = clamp(Math.round(w / 5), 12, 58);
    const insetU = min(.18, 11 / w), insetV = min(.18, 11 / l);
    const bands = Array.from({ length: n + 1 }, (_, i) => (i % 11 === 2 ? .61 : i % 2 ? .87 : 1.04) + rng() * .13);
    crops.grid(n, 4, (u, v, i) => {
      const t = mix(insetU, 1 - insetU, u), s = mix(insetV, 1 - insetV, [0, .035, .5, .965, 1][i]);
      const [x, z] = between(between(a, b, t), between(c, d, t), s);
      const light = (i === 0 || i === 4 || !u || u === 1 ? .55 : 1) * bands[Math.round(u * n)];
      return [x, y + .008, z, x / 28, z / 28, paint.setHex(color).multiplyScalar(light)];
    });
  }

  function cottage(x, z, w, d, h, angle = 0, roof = pick(tile)) {
    const a = abs(cos(angle)), b = abs(sin(angle));
    occupied.push([x, z, .5 * (w * a + d * b) + 4, .5 * (w * b + d * a) + 4]);
    houses.add(x, y + h * .5, z, w, h, d, pick(plaster), angle);
    glass.add(x, y + h * .61, z, w + .18, h * .21, d + .18, 0x42575b, angle);
    roofs.add(x, y + h, z, w + 1.8, min(5, d * .25), d + 1.6, roof, angle);
    shade(x, z, w * .91);
  }

  function silo(x, z, r, h) {
    occupied.push([x, z, r + 4, r + 4]);
    drums.add(x, y + h * .5, z, r, h, r, 0xbebfba);
    for (const k of [.08, .84, 1]) drums.add(x, y + h * k, z, r + .42, .94, r + .42, 0x55616a);
    shade(x, z, r * 2.4);
  }

  const bay = kind === 'bay', duel = kind === 'duel';
  const arterial = width * .087, outer = width * .39, end = length * .427;
  if (bay) for (const s of sides) {
    road([[s * arterial, -end], [s * arterial, end]], 19);
    road([[-outer, s * end], [outer, s * end]], 21);
    road([[s * outer, -end], [s * outer, end]], 15);
  }
  for (const { x, z, width: w, height: h } of sites) {
    const d = w * (.53 + rng() * .36), side = Math.sign(x), color = pick(plaster);
    const street = z + d * .5 + 23;
    if (bay) road([[side * arterial, street], [side * outer, street]]);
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
    if (!bay && !duel) continue;
    if (duel) road([[side * 213, street], [side * 1034, street]], 9);
    for (let n = -3; n <= 3; n++) {
      const a = x + n * 39, b = street + 31;
      if (abs(a) < (bay ? arterial + 36 : 240) || abs(a) > (bay ? outer - 26 : 1000) ||
          sites.some(p => abs(p.x - a) < p.width / 2 + 18 && abs(p.z - b) < p.width / 2 + 15)) continue;
      cottage(a, b, 18 + rng() * 12, 13 + rng() * 6, 6 + rng() * 8);
      trees.push([a + 17, b + 9, 12 + rng() * 8]);
    }
  }
  const kit = { ...batch, y, width, length, stand, hedge, road, field, cottage, silo, rng };
  if (duel) amberline(kit);
  if (bay) {
    bayFront(kit);
    occupied.push([697, -2885, 233, 115], [-605, -2953, 170, 47], [-883, -2962, 14, 14]);
  }
  if (kind === 'strip') coppercloud(kit);
  if (kind === 'mesa') {
    road([[-15, -8], [-63, -33], [-84, 8], [-52, 68], [18, 85], [77, 52], [74, -7], [17, -13]], 4, false);
    cottage(-35, 54, 17, 9, 5, .28, 0x685846);
    cottage(-55, 45, 10, 7, 4, .43, 0x586165);
    for (const [x, z, w, d, h] of [[-104, -93, 42, 41, 14], [-30, -111, 40, 19, 10],
      [74, -109, 58, 27, 17], [106, -48, 25, 51, 14], [88, 98, 59, 42, 13],
      [-81, 103, 62, 29, 14], [-112, -16, 22, 63, 12]]) stand(x, z, w, d, h, 25);
  }
  if (kind === 'key') {
    const w = width * .37, d = length * .41;
    road([[-.7 * w, -d], [-.26 * w, -.56 * d], [-.38 * w, 0], [.05 * w, .53 * d], [.5 * w, d]], 7, false);
    field([-.13 * w, -.63 * d], [.83 * w, -.75 * d], [-.22 * w, -.03 * d], [.89 * w, -.04 * d], 0x999455);
    field([-.2 * w, 0], [.89 * w, .02 * d], [.13 * w, .51 * d], [.79 * w, .48 * d], 0x798452, true);
    hedge([.83 * w, -.75 * d], [.84 * w, .5 * d], 15);
    for (let j = 0; j < 4; j++) cottage(-.73 * w + (j % 2) * 34, .13 * d + 28 * (j >> 1), 25, 14, 9, -.15);
  }
  return { trees, corridors, occupied };
}

function amberline({ road, stand, hedge, field, cottage, silo, houses, y }) {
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
    if (i === 1 && j === 4 || i === 3 && j === 3 || i === 2 && j === 6) {
      const [x, z] = between(between(a, b, .5), between(c, d, .5), .5);
      road([[x, z], between(c, d, .58)], 7, false);
      houses.add(x, y + .008, z, 117, .012, 93, 0x9e916f);
      cottage(x - 28, z - 18, 44, 24, 13, 0, 0x97492f);
      cottage(x - 23, z + 19, 38, 16, 10, 0, 0x614b40);
      for (const dx of [19, 39]) silo(x + dx, z - 15, 8, 31);
      cottage(x + 41, z + 18, 23, 18, 8, PI / 2);
      stand(x - 71, z, 17, 53, 17, 24);
    } else {
      field(a, b, c, d, hues[(i * 3 + j * 4) % hues.length], (i + j) % 3 === 0);
    }
    if ((i + j) % 2) hedge(a, c, 12 + (i * j) % 8);
    if ((i + j) % 3 === 0) hedge(c, d, 10);
  }
  road([...rows.map(row => row[2]), [-213, 224], [-213, 2120]], 14);
  road([...rows.map(row => row[4]), [213, 67], [213, 2140]], 10);
  road(rows[5], 10);
  for (const i of [2, 4, 6]) road(rows[i], 6, false, false);
  road([[-935, 1650], [-746, 1276], [-582, 497], [-669, 14], [-784, -388], rows[5][0]], 10);
  road([[865, -379], [829, 493], [744, 1284], [698, 2044]], 9);
  for (let i = 0; i < 9; i++) for (const side of sides)
    cottage(-589 + 45 * i, -340 + side * 28, 21, 15, 8 + (i % 3) * 2);
  road([[-748, -340], [-175, -340]], 8);
  for (const [x, z] of [[-718, -627], [527, -718], [89, -1164], [-401, -923], [385, -1576],
    [-945, -117], [832, -885], [684, -1378]]) stand(x, z, 47, 35, 22, 45);
}

function coppercloud({ road, stand, field, cottage, hedge }) {
  road([[-74, 173], [-80, 306], [-11, 362], [155, 329], [260, 393], [316, 562], [289, 766], [449, 812]], 10);
  road([[308, 553], [430, 516], [498, 368]], 7, false);
  for (let i = 0; i < 3; i++) cottage(360 + i * 38, 568 - 12 * i, 28, 17, 9, -.29);
  field([333, 236], [530, 246], [341, 494], [476, 463], 0xa49852);
  field([353, 612], [506, 557], [411, 775], [539, 723], 0x7e8b52, true);
  hedge([342, 611], [496, 554], 17);
  for (const [x, z, w, d] of [[-57, 409, 69, 27], [85, 404, 59, 22], [232, 452, 33, 49],
    [257, 594, 28, 98], [288, 304, 37, 56], [498, 727, 67, 41], [-121, 657, 25, 63]])
    stand(x, z, w, d, 19, 43);
}

function bayFront({ road, field, stand, hedge, cottage, houses, drums, glass, stones, y, sea, rng, silo }) {
  road([[-1557, -2562], [-1333, -2783], [-979, -2721], [-714, -2817], [-482, -2790],
    [-253, -2670], [249, -2652], [624, -2750], [1155, -2686], [1557, -2562]], 14);
  for (const side of sides) {
    road([[side * 348, -2562], [side * 382, -2730], [side * 535, -2870], [side * 765, -2920]], 10);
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
  for (const [x, z] of [[-595, -3236], [-439, -3176], [642, -3201]]) {
    drums.add(x, sea + 7, z, 2, 8, 2, 0xe8d9b7);
    drums.add(x, sea + 11.5, z, 2.5, 2, 2.5, 0xbd4525);
  }
  const lx = -883, lz = -2962;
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
    houses.add(x, sea + 1.3, -3062, 6, 2, 131, 0xb29c79);
    for (const side of sides) for (let j = 0; j < 4; j++) {
      const a = x + side * 23, b = -3032 - 26 * j, l = 22 + rng() * 13;
      houses.add(a, sea + 1.1, b, l, 3.4, 10, 0x305064);
      houses.add(a, sea + 3.2, b, l * .87, 1.7, 9, 0xe6dfc8);
      glass.add(a, sea + 5.3, b, l * .46, 3, 7, 0x446067);
      houses.add(a, sea + 7.2, b, l * .48, 1, 8, 0xf3edd6);
      drums.add(a, sea + l * .63, b, .42, l, .42, 0xf5efe3);
    }
  }
  houses.add(697, y + .024, -2885, 464, .04, 228, 0x8a887d);
  for (let i = 0; i < 4; i++) {
    cottage(557 + 46 * i, -2852, 105, 41, 19, PI / 2, i % 2 ? 0x667782 : 0x757b7b);
    silo(791 + 54 * (i % 2), -2817 - 65 * (i >> 1), 21, 26);
  }
  for (const x of [591, 741, 876]) {
    const orange = 0xc88532;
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
