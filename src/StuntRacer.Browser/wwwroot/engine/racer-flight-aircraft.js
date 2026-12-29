import { airframes } from '../flight-airframes.js';
import { lerp3, mix } from './math.js';
import { sample, sides, squircle, tau, VehiclePart } from './racer-vehicle-mesh.js';

const gap = 0x252e35, alloy = 0xbac4c7, liner = 0x373439, white = 0xf4f0db;
const schemes = {
  f18: { skin: 0x8d9fa7, tail: 0x223849, flash: 0xff6a18, radome: 0xabb7b5,
    hull: [[-6.3, 0, .12, .09], [-5.5, .02, .83, .58], [-3.2, .04, .97, .74],
      [-.8, .06, 1.03, .89], [1.5, .04, .87, .83], [3.9, .01, .72, .67], [5.5, 0, .53, .52]],
    intake: [1.09, 1.4, .49, .54], nose: 8.3 },
  f14: { skin: 0xb4b9b8, tail: 0x21313c, flash: 0xffbc32, radome: 0xd6d3b9,
    hull: [[-7.5, -.11, .38, .28], [-5.5, -.04, 1.19, .46], [-3.6, -.02, 1.36, .62],
      [-.3, .06, 1.22, .88], [1.6, .04, 1.04, .83], [3.6, .09, .76, .78], [6.8, .01, .49, .47]],
    intake: [1.58, 2.67, .72, .59], nose: 9.6 },
  f15: { skin: 0x8093a6, tail: 0x536d85, flash: 0x39bce8, radome: 0x5f6b75,
    hull: [[-7.51, -.13, .92, .48], [-4.6, -.04, 1.56, .64], [-.3, .04, 1.46, .83],
      [1.8, .12, 1.1, .93], [3.8, .08, .88, .8], [6.2, .04, .58, .54]],
    intake: [1.25, 3.54, .88, .62], nose: 9.2 },
  sr71: { skin: 0x303941, tail: 0x222933, flash: 0xd84637, radome: 0x222930,
    hull: [[-13.75, -.08, .09, .07], [-10.65, -.02, .68, .42], [-3.2, .05, 1.37, .77],
      [2.9, .12, 1.1, .83], [6.4, .11, .79, .64], [10.5, .02, .42, .34]],
    intake: [4.07, .94, 1.04, 1.04], nose: 15.2 },
};

// Loft cross-sections from tail to nose. Vary the section from circular
// to a radiused rectangle for the side intakes, not for the fuselage.
function shell(b, finish, color, x, stations, steps = 32) {
  b.sheet(finish, color, steps, stations.length - 1, (u, v) => {
    const [z, y, w, h, power = 1, dx = 0, rake = 0] = stations[Math.round(v * (stations.length - 1))];
    const a = tau * u, dy = h * squircle(Math.sin(a), power);
    return [x + dx + w * squircle(Math.cos(a), power), y + dy, z + rake * dy];
  }, { loop: true, uv: (u, v) => [u * 4, v * 7], shade: u => .89 + .11 * Math.sin(tau * u) });
}

function band(b, x, y, z, w, h, color, radius = .018) {
  b.tube('metal', color, sample(32, u => [x + w * Math.cos(u * tau), y + h * Math.sin(u * tau), z]), radius);
}

function fuselage(b, forebody, id, scheme) {
  const { hull, skin, radome, nose } = scheme, [z, y, w, h] = hull.at(-1);
  // Split at the seat. The dorsal spine links the engines in a rear glance,
  // but the external nose skin must not intersect the recessed displays.
  const cut = hull.findIndex(([z]) => z > 0), p = hull[cut - 1], q = hull[cut];
  const shoulder = p.map((value, i) => mix(value, q[i], -p[0] / (q[0] - p[0])));
  shell(b, 'skin', skin, 0, [...hull.slice(0, cut), shoulder]);
  shell(forebody, 'skin', skin, 0, [shoulder, ...hull.slice(cut)]);
  shell(forebody, 'skin', radome, 0, [hull.at(-1), [mix(z, nose, .36), y - .02, w * .8, h * .8],
    [mix(z, nose, .73), -.04, w * .41, h * .41], [nose, -.08, .016, .016], [nose, -.08, 0, 0]]);
  band(forebody, 0, y, z, w, h, gap);
  const [tail, base, a, c] = hull[0];
  shell(b, 'metal', liner, 0, [[tail - .04, base, 0, 0], hull[0]]);
  band(b, 0, base, tail, a, c, gap);
  if (id === 'f18') {
    for (const side of sides) {
      const edge = [[.66, .13, 4.8], [1.21, .12, 3.4], [1.91, .08, 1.32], [3.6, -.13, -.8]];
      b.sheet('skin', skin, 5, 3, (u, v) => {
        const [x, y, z] = edge[Math.round(v * 3)];
        return [side * mix(.42, x, u), y + .09 * (1 - u), z];
      }, { flip: side < 0 });
      b.tube('skin', skin, edge.map(([x, y, z]) => [x * side, y, z]), .044);
    }
  }
}

// A cambered foil with closed edges. Paint, hinges and rudder gaps follow
// the skin on both faces, including the opposite cant of the Blackbird fins.
function foil(b, outline, side, depth, scheme, vertical = false, stabilizer = false) {
  const split = outline.length === 6 ? 3 : 2;
  const leading = outline.slice(0, split), trailing = outline.slice(split).reverse();
  const rail = (points, t) => points.length === 2 ? lerp3(points[0], points[1], t) :
    t < .5 ? lerp3(points[0], points[1], t * 2) : lerp3(points[1], points[2], t * 2 - 1);
  const skin = (u, v, face, lift = 0) => {
    const p = lerp3(rail(leading, u), rail(trailing, u), v);
    const thickness = depth * (1 - u * .68) * (.06 + Math.sin(Math.PI * Math.sqrt(v)));
    p[vertical ? 0 : 1] += face * (thickness + lift);
    p[0] *= side;
    return p;
  };
  const color = vertical ? scheme.tail : scheme.skin, black = scheme === schemes.sr71;
  for (const face of sides) {
    const flip = side * face * (vertical ? -1 : 1) < 0;
    const patch = (color, lo, hi, sweep = 0, lift = .009) =>
      b.sheet('skin', color, 2, 16, (u, v) => skin(mix(lo, hi, u) + sweep * v, v, face, lift), { flip });
    b.sheet('skin', color, 12, 16, (u, v) => skin(u, v, face), { flip,
      uv: (u, v) => [u * 6, v * 5], shade: (u, v) => (v > .79 ? .84 : 1) * (.76 + .24 * Math.min(1, 4 * u)) });
    if (vertical) {
      patch(scheme.flash, .855, .932, .042);
      if (!black) {
        patch(white, .797, .824, .042);
        patch(scheme.flash, .28, .433, .292);
        patch(white, .215, .244, .292);
      }
    } else if (!stabilizer) {
      patch(scheme.flash, black ? .924 : .872, black ? .935 : .952);
      if (!black) patch(white, .831, .85);
    }
    const seam = (path, radius = .013) => b.tube('trim', black ? 0x12171d : 0x475761, sample(16, t =>
      skin(...path(t), face, .008)), radius, 5);
    seam(t => [mix(.06, .985, t), .785]);
    if (!vertical && !stabilizer) {
      seam(t => [mix(.08, .98, t), .12]);
      for (const n of [.32, .65]) seam(t => [n, mix(.12, .997, t)]);
      for (const n of [.2, .47, .71]) seam(t => [n, mix(.79, .995, t)], .022);
    }
  }
  for (const u of [0, 1]) b.sheet('skin', color, 1, 16, (a, v) => skin(u, v, 2 * a - 1));
  for (const v of [0, 1]) b.sheet('metal', v ? gap : color, 12, 1, (u, a) => skin(u, v, 2 * a - 1));
  if (stabilizer || vertical) return;
  const [x, y, z] = skin(1, .4, 0);
  if (scheme === schemes.f18 || scheme === schemes.f15)
    b.pad('skin', scheme.flash, [x, y, z], [.16, .16, 2.12], .55);
  b.pad('lights', side < 0 ? 0xff4027 : 0x3dffae, [x + side * .066, y + .03, z], [.112, .105, .37], .62);
}

function engine(b, id, side, scheme) {
  const [spacing, y, z, inner] = airframes[id].nozzle, x = side * spacing;
  const [cx, front, w, h] = scheme.intake, dx = cx * side - x;
  const black = id === 'sr71', r = inner * 1.39, plane = black ? -.05 : -.19;
  const rake = black ? 0 : .45, power = black ? 1 : .38;
  shell(b, 'skin', scheme.skin, x, [
    [z + .89, y, r * 1.1, r * 1.1], [z + 2.6, y + .04, r * 1.27, r * 1.24],
    [mix(z, front, .58), plane, w * 1.16, h * 1.18, black ? 1 : .77, dx * .5],
    [front - 1.07, plane, w * 1.04, h * 1.06, power + .1, dx], [front, plane, w, h, power, dx, rake]]);
  const mouth = side * cx;
  shell(b, 'metal', alloy, mouth, [[front, plane, w, h, power, 0, rake],
    [front + .035, plane, w * .94, h * .94, power, 0, rake],
    [front, plane, w * .88, h * .88, power, 0, rake]]);
  shell(b, 'trim', 0x10171b, mouth, [[front, plane, w * .88, h * .88, power, 0, rake],
    [front - .54, plane, w * .75, h * .75, power], [front - .56, plane, 0, 0]]);
  if (black) {
    shell(b, 'metal', 0x414047, x, [[front - .48, plane, .66, .66], [front, plane, .6, .6],
      [2.82, -.11, .008, .008]]);
    band(b, x, plane, front, .61, .61, scheme.flash);
  } else {
    for (let i = -2; i <= 2; i++) b.tube('metal', 0x394043, [
      [mouth - w * .68, plane + i * .11, front - .44], [mouth + w * .68, plane + i * .11, front - .44]], .022);
  }
  // Overlapping nozzle petals and a deeply recessed, ribbed turbine.
  shell(b, 'metal', 0x555459, x, [[z + .62, y, r * 1.11, r * 1.11], [z + 1, y, r * 1.12, r * 1.12]]);
  band(b, x, y, z + .81, r * 1.11, r * 1.11, alloy, .027);
  for (let i = 0; i < 18; i++) {
    b.sheet('metal', i % 2 ? 0x918880 : 0x716d6b, 3, 2, (u, v) => {
      const a = tau * (i + u) / 18, d = r * (.96 + .16 * v + .042 * u);
      return [x + d * Math.cos(a), y + d * Math.sin(a), z + .71 * v + .04 * Math.abs(2 * u - 1)];
    });
  }
  shell(b, 'metal', liner, x, [[z, y, r, r], [z, y, inner, inner],
    [z + .65, y, inner * .81, inner * .81], [z + .66, y, 0, 0]]);
  for (let i = 0; i < 4; i++) {
    const diameter = inner * (.95 - i * .045);
    band(b, x, y, z + .16 * i, diameter, diameter, i === 0 ? alloy : 0x645550);
  }
}

function canopy(b, id, scheme) {
  const tandem = id === 'f14' || id === 'sr71', tint = id === 'sr71' ? 0x503e35 : 0x476680;
  const rear = tandem ? -2.2 : -.97, front = id === 'f18' ? 3.39 : 3.82;
  const bubble = (u, v) => {
    const angle = Math.PI * u, z = mix(rear, front, v);
    const dome = Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 2));
    return [.665 * Math.cos(angle) * (.52 + .48 * dome), .67 + 1.21 * Math.sin(angle) * dome, z];
  };
  b.sheet('glass', tint, 24, 24, bubble);
  for (const u of [0, 1]) b.tube('skin', scheme.tail, sample(24, v => bubble(u, v)), .062, 8);
  for (const v of tandem ? [.095, .421, .79] : [.135, .748])
    b.tube('skin', scheme.tail, sample(24, u => bubble(u, v)), .044, 8);
  b.pad('trim', gap, [0, .705, (rear + front) / 2], [1.16, .26, front - rear], .53);
  for (const z of tandem ? [-.65, .89] : [.89]) {
    b.pad('trim', gap, [0, 1.16, z - .29], [.56, .89, .24], .4, .15);
    b.pad('trim', 0x555946, [0, 1.055, z], [.63, .53, .48], .67);
    b.pad('skin', white, [0, 1.461, z], [.41, .47, .42], .83);
    b.pad('metal', 0x1d2933, [0, 1.476, z + .153], [.39, .202, .17], .57);
    for (const s of sides) b.tube('trim', 0xc7ba93, [[s * .24, 1.22, z - .18], [s * .14, 1.06, z + .22]], .046);
  }
}

function tyre(b, [x, y, z], width, radius) {
  const rings = [[-1, .56], [-1, .78], [-.94, .93], [-.72, 1], [.72, 1], [.94, .93], [1, .78], [1, .56]];
  const at = (u, d, r) => [x + width * d * .5, y + radius * r * Math.cos(tau * u), z + radius * r * Math.sin(tau * u)];
  b.sheet('trim', 0x212226, 24, rings.length - 1, (u, v) => at(u, ...rings[Math.round(v * (rings.length - 1))]),
    { loop: true });
  for (const side of sides) {
    b.sheet('metal', alloy, 24, 2, (u, v) => at(u, side * (.89 + v * .14), v * .62), { loop: true });
    for (let i = 0; i < 8; i++) {
      const p = at(i / 8, 1.04 * side, .37);
      b.tube('trim', gap, [p, [p[0] + .012 * side, p[1], p[2]]], .022, 6);
    }
  }
}

export function buildFlightGear(GE, finishes, id, clearance) {
  const b = new VehiclePart(GE, finishes), { mainGear, noseGear } = airframes[id];
  for (const side of [-1, 0, 1]) {
    const [offset, z, mount, h] = side ? mainGear : noseGear;
    const x = side * offset, y = h + clearance - 2.4, radius = side ? .35 : .291;
    const axle = [x, radius - 2.4, z], top = [side * mount, y, z];
    const join = lerp3(top, axle, .55), knee = [x, join[1] - .2, z - .24];
    b.tube('skin', white, [top, join], .103, 12);
    b.tube('metal', alloy, [join, axle], .076, 12);
    b.tube('metal', 0x828c90, [join, knee, [x, axle[1] + .08, z]], .042);
    b.tube('skin', white, [[top[0], y, z + .71], join], .062);
    b.tube('trim', gap, [[top[0] + .11, y, z], [join[0] + .1, join[1], z], [x + .07, axle[1], z]], .018);
    const count = side ? id === 'sr71' ? 3 : 1 : id === 'f14' || id === 'f18' ? 2 : 1;
    const width = count > 1 ? .18 : .288;
    const length = count * (width + .035) * .5;
    b.tube('metal', alloy, [[x - length, axle[1], z], [x + length, axle[1], z]], .072, 12);
    for (let i = 0; i < count; i++) tyre(b, [x - length + (width + .035) * (i + .5), axle[1], z], width, radius);
  }
  return b.build('Flight / undercarriage');
}

export function buildAircraft(GE, finishes, id) {
  const scheme = schemes[id], { wing, fin, stabilizer, nozzle } = airframes[id];
  const surfaces = new VehiclePart(GE, finishes), forebody = new VehiclePart(GE, finishes);
  const flame = new VehiclePart(GE, finishes);
  fuselage(surfaces, forebody, id, scheme);
  canopy(forebody, id, scheme);
  for (const side of sides) {
    foil(surfaces, wing, side, id === 'sr71' ? .22 : .145, scheme);
    if (stabilizer) foil(surfaces, stabilizer, side, .085, scheme, false, true);
    foil(surfaces, fin, side, .102, scheme, true);
    surfaces.sheet('skin', scheme.tail, 12, 3, (u, v) => {
      const [x, y, z] = lerp3(fin[0], fin.at(-1), v);
      return [(x + .173 * Math.cos(u * Math.PI)) * side, y - .311 + .44 * Math.sin(u * Math.PI), z];
    });
    engine(surfaces, id, side, scheme);
    const [x, y, z, r] = nozzle;
    shell(flame, 'lights', 0xffd088, side * x, [[z - .34, y, 0, 0], [z, y, r * .85, r * .85]]);
    shell(flame, 'plume', 0x739aff, side * x, [[z - 4.6, y, 0, 0], [z - 2.1, y, r * .78, r * .78],
      [z - 1.1, y, r * .57, r * .57], [z, y, r, r]], 20);
    shell(flame, 'plume', 0xead7ff, side * x, [[z - 2.8, y, 0, 0], [z - .38, y, r * .66, r * .66],
      [z, y, r * .52, r * .52]], 20);
  }
  return {
    forebody: forebody.build(`Flight / ${id} forebody`), surfaces: surfaces.build(`Flight / ${id} airframe`),
    flame: flame.build('Flight / afterburners', false),
  };
}
