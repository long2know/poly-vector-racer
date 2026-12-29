import { random } from './math.js';

const steel = 0x445253, lower = 0x28383a, oxide = 0x985137, primer = 0x703c2a;

// A battered concrete jacket around the native steel pile. Chamfered faces
// catch the light; the pour below the head and the splash zone hold grime.
function jacket(GE, art, material, x, z, bottom, top, yaw, depth, rng) {
  const joint = Math.min(.04, .16 / (top - bottom));
  const rings = [[1, 1.47, .46], [.87, 1.15, .69], [.79, 1.16, .94],
    [.59 + joint, 1.22, .93], [.59, 1.22, .37], [.59 - joint, 1.23, .82],
    [.27 + joint, 1.34, .98], [.27, 1.34, .42], [.27 - joint, 1.35, .83],
    [.09, 1.42, .76], [0, 1.53, .4]];
  const g = new GE.CylinderGeometry(1, 1, 1, 8, rings.length - 1, true, Math.PI / 8);
  const { position, uv } = g.attributes, colors = [];
  const streaks = Array.from({ length: 8 }, () => .79 + .28 * rng());
  for (let i = 0; i < position.count; i++) {
    const [t, radius, stain] = rings[Math.floor(i / 9)], y = (top - bottom) * t;
    const light = stain * streaks[(i % 9) % 8] * (.92 + .14 * rng());
    colors.push(light, light * .97, light * .87);
    position.setXYZ(i, position.getX(i) * radius, y, position.getZ(i) * radius * depth);
    uv.setXY(i, uv.getX(i) * 8, bottom + y);
  }
  g.setAttribute('color', new GE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  art.batch.add(material, g.rotateY(yaw), [x, bottom, z]);
}

function plinth(art, land, footing, x, z, yaw, depth) {
  // Sink the entire sole below the four corners of the actual terrain.
  const c = Math.cos(yaw), s = Math.sin(yaw);
  let low = land.height(x, z), high = low;
  for (const u of [-2.41, 2.41]) for (const v of [-depth / 2, depth / 2]) {
    const y = land.height(x + c * u + s * v, z - s * u + c * v);
    low = Math.min(low, y);
    high = Math.max(high, y);
  }
  const top = high + .74, bottom = low - .52;
  art.wall(footing, [x, (bottom + top) / 2, z], [4.82, top - bottom, depth], 1, yaw);
  art.wall(art.concrete, [x, top + .42, z], [3.65, .86, depth * .81], 1, yaw);
  art.box([x, top + .89, z], [3.38, .16, depth * .76], lower, yaw);
  land.shade(x, z, 6.2);
  return top + .89;
}

export function buildBents(GE, art, rows, land) {
  const pier = art.finish('poured piers', { color: 0xb3afa1, vertexColors: true, roughness: .9 });
  const footing = art.finish('spread footings', { color: 0x8c8271, roughness: .95 });
  GE.applyOutdoorGround(pier, art.assets, 'concrete');
  GE.applyOutdoorGround(footing, art.assets, 'concrete');
  const rng = random(4851), n = rows.length;

  // Follow the same station cadence and 80% transverse spacing as the
  // native deck. Each cap and bearing takes the bank of its own edge row.
  for (let i = 0; i < n; i += 18) {
    const p = rows[i];
    if (!p.road || !rows[(i + 1) % n].road) continue;
    // The final two piles flanking the gantry are much closer than a
    // regular bay. Narrow their soles so the copings do not overlap.
    const paired = n % 18 === 2 && (i === 0 || i === n - 2);
    const inset = -.1 * p.span;
    const cross = (out, y, w, h, color) => art.beam(p.at(-1, out, y), p.at(1, out, y), w, h, color);
    cross(.58, -3.52, 2.06, 1.32, steel);
    cross(.69, -2.87, 2.44, .23, primer);
    cross(.42, -4.16, 2.39, .25, lower);
    for (const side of [-1, 1]) {
      const at = (out, y) => p.at(side, out, y);
      const [x, top, z] = at(inset, -3.72);
      const base = plinth(art, land, footing, x, z, p.yaw, paired ? 2.16 : 4.72);
      if (top <= base) continue;
      jacket(GE, art, pier, x, z, base, top, p.yaw, paired ? .56 : 1.12, rng);
      for (const [y, width, depth, h, color] of [
        [-2.7, 1.44, 1.72, .17, steel], [-2.52, 1.19, 1.38, .22, 0x202929], [-2.31, 1.31, 1.63, .22, oxide],
      ]) art.beam(at(-.13 - width / 2, y), at(-.13 + width / 2, y), depth, h, color);

      const seat = at(inset, -9.1);
      art.box(seat, [2.73, .99, paired ? 2.15 : 2.98], steel, p.yaw);
      art.box([x, seat[1] - .51, z], [2.91, .18, paired ? 2.29 : 3.14], primer, p.yaw);
      art.beam(seat, p.at(-side, inset, -1.3), .39, .48, primer);
      // Raking haunches land on the plate girder. Stop before a gap or
      // the short closing bay at the start gantry, never brace across it.
      for (const direction of [-1, 1]) {
        let j = i;
        for (let k = 0; k < 7; k++) {
          j = (j + direction + n) % n;
          if (!rows[j].road || j % 18 === 0) break;
          if (k !== 6) continue;
          const cleat = rows[j].at(side, -.13, -2.26);
          art.beam(seat, cleat, .55, .77, oxide);
          art.beam([x, seat[1] - .43, z], [cleat[0], cleat[1] - .43, cleat[2]], .75, .16, lower);
          art.box(cleat, [1.14, .56, 1.48], steel, rows[j].yaw);
        }
      }
    }
  }
}
