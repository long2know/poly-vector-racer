import { clamp, lerp3, mix } from './math.js';
import { VehiclePart, sample, sides, tau } from './racer-vehicle-mesh.js';

// Racer metres, relative to the sprung body. Cabin stations run from the
// bottom of the backlight over the roof to the bottom of the windscreen.
export const vehicles = {
  ev6:    { color: 0x248e88, roof: .73, belt: .164, width: 1.055, cabin: [-1.84, -1.09, .24, 1.12] },
  coupe:  { color: 0xd66026, roof: .46, belt: .061, width: 1.057, cabin: [-1.46, -.68, .09, 1.07] },
  sedan:  { color: 0xf66a1b, roof: .59, belt: .083, width: 1.029, cabin: [-1.43, -.73, .28, 1.12] },
  hatch:  { color: 0xff761a, roof: .68, belt: .111, width: 1.026, cabin: [-1.76, -1.44, .27, 1.15] },
  van:    { color: 0xf57c24, roof: 1.29, belt: .195, width: 1.060, cabin: [-1.95, -1.84, .99, 1.54] },
  pickup: { color: 0xe85a11, roof: .75, belt: .161, width: 1.052, cabin: [-.54, -.41, .39, 1.11] },
  buggy:  { color: 0xff6214 },
};

const white = 0xffffff, black = 0x0b1015, slate = 0x252c33, chrome = 0xc1c9ca;
const axles = [-1.22, 1.30], arch = .447, rise = .597, sill = -.785;
export const tyreRadius = .377;
export const treadRadius = .378, treadHalfWidth = .092;
export const archTravel = 1 + sill + rise - tyreRadius - treadRadius - .005;
const bulge = (x, width) => Math.exp(-((x / width) ** 2));

function coachwork(style, spec) {
  const nose = style === 'van' ? 1.93 : 1.992, tail = style === 'hatch' ? -1.83 : -1.992;
  const wide = style === 'pickup' || style === 'van';
  const waist = z => spec.belt - .034 * z + .047 * Math.exp(-3 * (z + 1.26) ** 2)
    - (wide ? .097 : .129) * (Math.max(z, 0) / nose) ** 4;
  const width = (z, y) => {
    const t = clamp((y - sill) / (waist(z) - sill), 0, 1);
    const wheel = bulge(Math.abs(z - .04) - 1.26, .53);
    const roll = -.051 * t ** 9 + .018 * Math.sin(2.4 * Math.PI * t) - .06 * (1 - t) ** 5
      + .018 * bulge(t - .773 + .03 * z, .076) - .026 * (1 - wheel) * bulge(t - .31, .124);
    return spec.width - (wide ? .032 : .102) * (z / (z < 0 ? tail : nose)) ** 10
      - .052 * (1 - wheel) + roll + .01 * wheel;
  };
  const side = (s, z, y, lift = 0) => [s * (width(z, y) + lift), y, z];
  const bottom = z => {
    const d = Math.min(...axles.map(center => Math.abs(z - center)));
    return d < arch ? sill + rise * Math.sqrt(1 - (d / arch) ** 2) : sill;
  };
  const deck = (q, z, lift = 0) => {
    const crown = 1 - q ** 2, bow = .204 * (1 - q ** 4);
    const rib = .022 * bulge(Math.abs(q) - .726, .073) * Math.max(0, z / nose)
      + .037 * bulge(Math.abs(q) - .902, .083) * (1 - q ** 18) * bulge(Math.abs(z) - 1.38, .64);
    const y = waist(z) + (.061 + .034 * q ** 2) * crown + rib;
    return [q * width(z, waist(z)), y + lift, z + Math.sign(z) * bow * (z / (z < 0 ? tail : nose)) ** 12];
  };
  function face(s, q, t, lift = 0) {
    const z = s > 0 ? nose : tail, top = deck(q, z);
    const shoulder = .033 * bulge(t - .93, .086) + .037 * bulge(t - .269, .085);
    const pocket = s < 0 ? .053 * Math.exp(-((q / .408) ** 8)) * bulge(t - .445, .153) : 0;
    const form = .051 * Math.sin(2 * Math.PI * t) - .108 * (1 - t) ** 7
      + (shoulder - pocket) * (1 - t ** 20);
    return [q * width(z, mix(sill, waist(z), t)), mix(sill, top[1], t),
      top[2] + s * (form * (1 - q * q) + lift)];
  }
  return { nose, tail, waist, side, bottom, deck, face };
}

function wheelArch(b, side, s, z, clad) {
  const profile = [[0, .001], [.007, .016], [.018, .022], [.035, .017], [.05, .003], [.056, 0]];
  const lip = (u, v) => {
    const a = u * Math.PI, [r, lift] = profile[Math.round(v * (profile.length - 1))];
    return side(s, z - (arch + r) * Math.cos(a), sill + (rise + r) * Math.sin(a), lift);
  };
  b.sheet(clad ? 'trim' : 'paint', clad ? 0x30343a : white, 40, profile.length - 1, lip,
    { flip: s > 0, shade: (u, v) => .55 + .42 * Math.sin(Math.PI * v * .75) });
  b.tube('trim', black, sample(40, u => lip(u, 0)), .009, 8);
}

function lowerBody(b, style, shape, cabin) {
  const { tail, nose, side, waist, bottom, deck } = shape;
  const [back, , , front] = cabin;
  const stations = sample(38, t => mix(tail, nose, t))
    .filter(z => axles.every(c => Math.abs(z - c) > arch + .02))
    .concat(axles.flatMap(c => sample(30, u => c - arch * Math.cos(u * Math.PI)))).sort((a, b) => a - b);
  const station = u => stations[Math.round(u * (stations.length - 1))];
  const n = stations.length - 1;
  for (const s of sides) {
    b.sheet('paint', white, n, 22, (u, v) => {
      const z = station(u);
      return side(s, z, mix(bottom(z), waist(z), v));
    }, { flip: s > 0, shade: (u, v) => 1 - .48 * (1 - v) ** 2 - .15 * v ** 12,
      uv: (u, v) => [station(u) * 2, v * 2] });
    b.sheet('trim', black, n, 5, (u, v) => {
      const z = station(u);
      const y = bottom(z) + (bottom(z) - sill) * .23 * Math.min(1, 5 * v);
      return lerp3(side(s, z, y), [s * .56, y + .02, z], v);
    }, { shade: (u, v) => 1 - .87 * Math.sqrt(v) });
    for (const z of axles) {
      wheelArch(b, side, s, z, style === 'ev6' || style === 'pickup');
      b.sheet('trim', black, 24, 1, (u, v) => {
        const at = z - arch * Math.cos(Math.PI * u);
        return [s * .561, mix(sill, bottom(at) + .166, v), at];
      });
    }
    b.sheet('trim', slate, 20, 5, (u, v) => side(s, mix(-.766, .847, u),
      sill + v * (.061 + .038 * (2 * u - 1) ** 6), .006 + .017 * Math.sin(v * Math.PI)));
    b.sheet('paint', white, 9, 36, (u, v) => deck(s * mix(.86, 1, u), mix(back, front, v)),
      { flip: s > 0, shade: u => .62 + .38 * Math.min(1, 2 * u) });
    b.tube('metal', 0x697678, sample(18, u => side(s, mix(-.765, .844, u),
      sill + .037 + .03 * (2 * u - 1) ** 6, .024)), .008);
  }
  b.sheet('trim', black, 2, 1, (u, v) => [(2 * u - 1) * .58, sill + .008, mix(tail, nose, v)]);
  b.sheet('paint', white, 40, 18, (u, v) => deck(u * 2 - 1, mix(front, nose, v)), { flip: true });
  if (style === 'pickup') {
    for (const s of sides) b.sheet('paint', white, 5, 18, (u, v) =>
      deck(s * mix(.81, 1, u), mix(tail, back, v)), { flip: s > 0 });
    b.sheet('paint', white, 32, 5, (u, v) => deck(1.62 * u - .81, mix(tail, tail + .121, v)), { flip: true });
  } else b.sheet('paint', white, 40, 12, (u, v) => deck(u * 2 - 1, mix(tail, back, v)), { flip: true });
  for (const s of sides) {
    b.tube('trim', black, sample(16, v => deck(s * (.817 - .136 * v), mix(front, nose, v), .002)), .005);
    const shut = style === 'coupe' ? [-.66, .824] : style === 'pickup' ? [-.5, .811]
      : [-1.08, mix(back, front, .533), .853];
    const jamb = (axis, v) => axis * (1 - .15 * (1 - v) ** 2) - Math.sign(axis) * .038 * (1 - v) ** 12;
    b.tube('trim', black, sample(24, t => side(s, mix(Math.max(-.715, jamb(shut[0], 0)), jamb(shut.at(-1), 0), t),
      sill + .097, .003)), .004);
    for (const axis of shut) {
      const edge = (v, dz, lift) => {
        const z = jamb(axis, v);
        return side(s, z + dz, mix(Math.max(sill + .097, bottom(z) + .051), waist(z), v), lift);
      };
      b.sheet('trim', black, 2, 24, (u, v) => edge(v, .011 * (u - .5), .003));
      for (const d of sides) b.sheet('paint', white, 3, 24, (u, v) =>
        edge(v, d * (.0054 + .014 * u), .001 + .004 * Math.sin(u * Math.PI)),
        { shade: u => .48 + .52 * Math.sin(.5 * Math.PI * u) });
      if (axis > .8) continue;
      const handle = t => {
        const z = axis + .072 + .206 * t;
        return side(s, z, waist(z) - .105, .008);
      };
      b.sheet('trim', 0x201c1a, 24, 4, (u, v) => {
        const a = tau * u, z = axis + .175 + .121 * v * Math.cos(a);
        return side(s, z, waist(z) - .114 + .034 * v * Math.sin(a), .005);
      }, { loop: true, shade: (u, v) => .24 + .76 * v });
      b.tube('metal', chrome, sample(6, u => {
        const p = handle(.06 + u * .88);
        p[0] += s * (.009 + .018 * Math.sin(u * Math.PI));
        return p;
      }), .015, 8);
    }
  }
}

function pane(b, at, normal, tint, inset) {
  const side = normal[0] !== 0, flip = side ? normal[0] > 0 : normal[2] < 0;
  // The paint rolls into a rubber lip, then down to the recessed glazing.
  // All four edges share corner vertices with the glass aperture.
  const layers = [[0, 0, 0], [.003, .009, .005], [.006, .016, .004], [.012, .035, -.013]];
  const edge = (u, v, layer) => {
    const [dx, dy, depth] = layers[layer], r = dx + .043 * (2 * v - 1) ** 12;
    const p = at(mix(inset + r, .964 - r, u), mix(.043 + dy, .949 - dy, v));
    return p.map((x, i) => x + depth * normal[i]);
  };
  for (const end of [0, 1]) {
    b.sheet('paint', white, 24, 1, (u, v) => v ? edge(u, end, 0) : at(u, end));
    b.sheet('paint', white, 1, 16, (u, v) => u ? edge(end, v, 0) : at(end, v));
    b.sheet('trim', slate, 24, 3, (u, v) => edge(u, end, Math.round(3 * v)), { shade: (u, v) => 1 - .8 * v });
    b.sheet('trim', slate, 3, 16, (u, v) => edge(end, v, Math.round(3 * u)), { shade: u => 1 - .8 * u });
  }
  b.sheet('glass', tint, 24, 16, (u, v) => edge(u, v, 3),
    { flip, shade: (u, v) => .57 + .55 * Math.sin(Math.PI * v) });
  if (side) b.tube('metal', 0xa6b0b2, sample(24, t => edge(t, 0, 1)), .006);
}

function greenhouse(b, style, shape, spec) {
  const { deck } = shape, [back, rear, brow, front] = spec.cabin;
  const van = style === 'van', pickup = style === 'pickup', ev = style === 'ev6';
  const roof = (q, u, lift = 0) => {
    const width = van ? .887 : (pickup ? .785 : .741) - .065 * (2 * u - 1) ** 4;
    return [q * width, spec.roof - .045 * (2 * u - 1) ** 2 - .062 * q * q + lift,
      mix(rear, brow, u) + .073 * (1 - q * q) * (2 * u - 1)];
  };
  const flank = (s, u, v) => {
    const p = lerp3(deck(s * .86, mix(back, front, u)), roof(s, u), v);
    p[0] += s * .023 * Math.sin(v * Math.PI);
    return p;
  };
  const screen = (s, q, v) => {
    const end = s < 0 ? 0 : 1;
    const p = lerp3(deck(.86 * q, end ? front : back), roof(q, end), v);
    const arc = Math.sin(v * Math.PI);
    p[0] += .023 * q * arc;
    p[1] += .029 * (1 - q * q) * arc;
    p[2] += s * .076 * (1 - q * q) * arc;
    return p;
  };
  b.sheet('paint', white, 26, 20, (u, v) => roof(2 * u - 1, v), { flip: true });
  if (ev) {
    b.sheet('polish', 0x1c2930, 20, 14, (u, v) => roof(1.68 * u - .84, .08 + .92 * v, .005), { flip: true });
    b.sheet('paint', white, 16, 6, (u, v) => [.043 * (1 - v) * Math.cos(tau * u),
      spec.roof - .035 + .126 * v, -.807 - .104 * v + .134 * (1 - v) * Math.sin(tau * u)], { loop: true });
  }
  for (const s of sides) {
    const edge = van ? .54 : 0;
    if (van) b.sheet('paint', white, 15, 10, (u, v) => flank(s, u * edge, v), { flip: s > 0 });
    pane(b, (u, v) => flank(s, mix(edge, 1, u), v), [s, .31, 0], 0x283c47,
      van || pickup ? .05 : style === 'coupe' ? .18 : .108);
    if (!van && !pickup && style !== 'coupe') {
      b.sheet('polish', 0x111820, 2, 10, (u, v) => {
        const p = flank(s, .512 + u * .042, v);
        p[0] += s * .005;
        return p;
      }, { flip: s > 0 });
    }
    b.tube('trim', slate, sample(24, t => roof(.89 * s, t, .002)), .006);
    b.tube('paint', white, sample(24, t => roof(.907 * s, t, .001)), .006);
    pane(b, (u, v) => screen(s, u * 2 - 1, v), [0, .8, s], s > 0 ? 0x304650 : 0x24323b, s < 0 ? .052 : .035);
    const z = front - .22, y = spec.belt + .145;
    b.tube('trim', black, [[s * .84, y - .09, z + .04], [s * .988, y - .035, z], [s * 1.09, y, z]], .034, 8);
    b.pad('trim', black, [s * 1.105, y, z], [.25, .134, .172], .55);
    b.pad('paint', white, [s * 1.105, y + .032, z + .011], [.25, .087, .159], .61);
    b.pad('polish', 0x7c97a6, [s * 1.105, y, z - .084], [.212, .10, .015], .52);
    b.pad('led', 0xffb34f, [s * 1.211, y, z + .045], [.027, .012, .058]);
  }
  // The belt surrounds an open cabin. A dark parcel shelf and seats, not a
  // sheet of body paint under the glass, are visible through the rear window.
  b.sheet('trim', black, 1, 2, (u, v) => [(u * 2 - 1) * .86, -.11, mix(back, front, v)]);
  b.pad('trim', slate, [0, spec.belt - .049, front - .21], [1.62, .15, .53]);
  if (!pickup) b.pad('trim', black, [0, spec.belt + .008, back + .26], [1.57, .122, .576]);
  for (const s of sides) {
    const y = Math.min(.35, spec.roof - .22);
    b.pad('hide', 0x3f3d3e, [s * .404, .017, -.146], [.525, y * 2, .172], .41, -.14);
    b.pad('fabric', 0x655a50, [s * .404, .021, -.221], [.376, y * 1.72, .054], .44, -.14);
    for (const d of sides) b.tube('metal', chrome,
      [[s * .404 + d * .073, y, -.19], [s * .404 + d * .073, y + .052, -.204]], .009);
    b.pad('hide', 0x514943, [s * .404, y + .087, -.205], [.281, .136, .133], .5);
  }
  if (ev || style === 'hatch') {
    b.sheet('polish', 0x192126, 30, 6, (u, v) => {
      const q = 2 * u - 1;
      return [q * .767, spec.roof - .066 * q * q - .033 + .022 * Math.sin(v * Math.PI),
        rear - .237 + v * .271 + .098 * q * q];
    }, { flip: true });
    b.tube('led', 0xef2925, sample(14, t => {
      const q = .88 * (t - .5);
      return [q * .767, spec.roof - .035 - .066 * q * q, rear - .244 + .098 * q * q];
    }), .012);
  }
  if (van) b.tube('trim', black, sample(15, v => screen(-1, 0, v)), .032);
}

function rearOptics(b, style, end) {
  const ev = style === 'ev6', gt = style === 'coupe', inner = ev ? 0 : gt ? .386 : .442;
  const line = q => ev ? .887 - .039 * q * q - .195 * q ** 6 : .746 + .061 * q * q;
  const half = q => ev ? .067 + .045 * q ** 4 : .084 + .042 * bulge(Math.abs(q) - .76, .256);
  for (const s of sides) {
    // Coordinates across and up one swept aperture. The two EV lenses
    // meet at the centre without a second rim or a vertical closing strip.
    const at = (u, t, depth) => {
      const lo = ev ? 0 : inner + .036 * t ** 6 + .021 * t;
      const q = s * mix(lo, .984 - .028 * t ** 6 + .009 * t, u);
      return end(q, line(q) + half(q) * t, depth);
    };
    const rings = [[0, 1, .003], [.008, .963, .026], [.021, .919, .039],
      [.035, .863, .034], [.053, .791, -.008]];
    const rim = (u, t, v) => {
      const [inset, h, depth] = rings[Math.round(4 * v)];
      return at(mix(ev ? 0 : inset, 1 - inset, u), h * t, depth);
    };
    const n = ev ? 48 : 24;
    for (const d of sides) {
      b.sheet('polish', 0x24252a, n, 4, (u, v) => rim(u, d, v),
        { shade: (u, v) => .42 + .7 * Math.sin(Math.PI * v) });
      if (d > 0 || !ev) b.sheet('trim', black, 4, 12, (u, v) => rim(d > 0 ? 1 : 0, 2 * v - 1, u));
    }
    // A fluted ruby bowl behind the individual reflector cups, not an
    // emissive perimeter. Only the small light guides are self-lit.
    b.sheet('polish', 0x831420, n * 2, 8, (u, v) => {
      const t = 2 * v - 1;
      return at(mix(ev ? 0 : .035, .965, u), .861 * t, -.009 + .014 * t * t + .005 * Math.cos(n * tau * u));
    }, { shade: (u, v) => .32 + .68 * Math.sin(Math.PI * v) });
    const cells = ev ? 10 : gt ? 3 : 4;
    for (let i = 0; i < cells; i++) {
      const cell = (u, v, depth) => {
        const a = mix(ev ? .571 : .108, .908, (i + .79 * u + .15 * v) / cells);
        return at(a, mix(-.655, ev ? .216 : .664, v), depth);
      };
      b.sheet('polish', 0xc42b28, 8, 6, (u, v) => cell(u, v,
        .01 + .018 * ((2 * u - 1) ** 2 + .43 * (2 * v - 1) ** 2)),
        { shade: (u, v) => .55 + .74 * Math.sin(v * Math.PI) + .27 * Math.cos(u * 3 * tau) });
      b.sheet('led', ev ? 0xe84a32 : 0xf13b2c, 5, 4, (u, v) =>
        cell(.12 + .76 * u, .22 + .48 * v, .03 + .002 * Math.sin(Math.PI * u)),
        { shade: (u, v) => .45 + .64 * Math.sin(Math.PI * v) });
      if (!ev) b.sheet('metal', 0xf4ac76, 8, 1, (u, v) => cell(.07 + .86 * u, .75 + .09 * v, .027));
    }
    if (ev) {
      b.sheet('led', 0xdf2633, n, 4, (u, v) => at(u * .954, .117 + .413 * v, .027),
        { shade: (u, v) => .49 + .64 * Math.sin(Math.PI * v) });
    } else {
      b.sheet('metal', 0xe8e1d4, 4, 3, (u, v) => at(.044 + .056 * u, -.61 + .564 * v, .022));
    }
    b.sheet('lens', 0xa72a34, n, 12, (u, v) => {
      const t = 2 * v - 1;
      return at(mix(ev ? 0 : .028, .972, u), .89 * t, .037 + .013 * (1 - t * t) * (1 - .38 * u ** 6));
    }, { flip: s > 0 });
  }
  return (q, t) => {
    const edge = clamp((Math.abs(q) - inner) * 24, 0, 1) * clamp((.986 - Math.abs(q)) * 32, 0, 1);
    return -.047 * (ev ? clamp((.986 - Math.abs(q)) * 32, 0, 1) : edge)
      * clamp((1 - Math.abs(t - line(q)) / half(q)) * 5, 0, 1);
  };
}

function fascias(b, style, { face, deck, tail }) {
  const ev = style === 'ev6', gt = style === 'coupe';
  for (const s of sides) {
    const end = (q, t, lift) => face(s, q, t, lift);
    const pressing = s < 0 ? rearOptics(b, style, end) : null;
    b.sheet('paint', white, 56, 36, (u, v) => end(u * 2 - 1, v, pressing ? pressing(2 * u - 1, v) : 0), {
      flip: s < 0,
      uv: (u, v) => [u * 3.2, v * 1.6],
      shade: (u, v) => (.41 + .59 * Math.sin(Math.PI * .68 * v))
        * (1 - .22 * bulge(v - .183, .044) - .14 * bulge(v - .566, .052)),
    });
    const band = (finish, color, left, right, mid, half, depth) => {
      b.sheet(finish, color, Math.ceil((right - left) * 22), 4, (u, v) => {
        const q = mix(left, right, u);
        return end(q, mid(q) + (2 * v - 1) * half, depth + .006 * Math.sin(Math.PI * v));
      }, { flip: s < 0 });
    };
    band('trim', black, -.984, .984, q => .105 + .048 * q ** 6, .104, .016);
    band('metal', 0x718087, -.82, .82, q => .084 + .041 * q ** 6, .015, .035);
    if (s > 0) {
      band('trim', black, -.648, .648, q => .296 - .032 * q * q, .129, .024);
      for (let i = 0; i < 4; i++) band('metal', slate, -.616, .616, q => .21 + i * .051 - .029 * q * q, .008, .039);
      for (const d of sides) {
        const [l, r] = d < 0 ? [-.965, -.354] : [.354, .965];
        band('polish', 0x162432, l, r, q => .776 + .112 * q * q, .092, .019);
        band('led', 0xe3f8ff, l, r, q => .81 + .11 * q ** 4, .023, .039);
        for (let i = 0; i < 3; i++)
          b.pad('led', 0x9dbfcc, end(d * (.5 + i * .129), .768, .038), [.072, .036, .026]);
        band('trim', 0x13171c, d < 0 ? -.9 : .75, d < 0 ? -.75 : .9, () => .36, .152, .019);
      }
    } else {
      if (ev) band('metal', 0x8e9c9c, -.945, .945, q => .771 - .214 * q ** 6, .009, .026);
      else band('polish', 0x25262b, -.417, .417, q => .747 + .072 * q * q, .067, .014);
      for (const d of sides) {
        const [l, r] = d < 0 ? [-.94, -.736] : [.736, .94];
        band('trim', slate, l, r, q => .262 + .22 * q ** 6, .068, .027);
        band('polish', 0xb51d22, l, r, q => .269 + .22 * q ** 6, .022, .044);
        b.tube('trim', black, sample(18, t =>
          end(d * (.608 + .124 * t - .086 * (1 - t) ** 9), .305 + (ev ? .402 : .339) * t, .005)), .005);
        if (gt) for (const x of [.637, .787]) {
          const [cx, cy, cz] = end(d * x, .122, .037);
          const lip = [[.057, -.021], [.062, .031], [.061, .048], [.054, .051], [.049, .046], [.048, .009]];
          b.sheet('metal', chrome, 24, lip.length - 1, (u, v) => {
            const [r, depth] = lip[Math.round((lip.length - 1) * v)];
            return [cx + r * Math.cos(tau * u), cy + r * .85 * Math.sin(tau * u), cz - depth];
          }, { loop: true, shade: (u, v) => v > .74 ? .09 : .81 });
          b.pad('trim', black, [cx, cy, cz - .009], [.101, .085, .01], 1);
        }
      }
      if (gt || ev) for (let i = -2; i <= 2; i++)
        b.pad('trim', slate, end(i * .191, .084, .038), [.028, .163, .135], .28, .34, 10);
      band('trim', 0x161a1e, -.308, .308, q => .445 + .067 * q * q, .099, .014);
      band('metal', 0x879294, -.319, .319, q => .557 + .076 * q * q, .009, .028);
      b.sheet('plate', white, 14, 4, (u, v) => end((u - .5) * .563, .37 + v * .152, .03), { flip: true });
    }
    const mark = s < 0 ? ev ? .686 : .748 : .67;
    b.tube('metal', chrome, [end(-.094, mark + .03, .061), end(-.024, mark - .026, .065),
      end(.018, mark + .03, .065), end(.092, mark + .03, .061)], .012, 8);
  }
  if (gt) {
    for (const s of sides) b.tube('metal', slate, [deck(s * .681, -1.73), [s * .641, .342, -1.908]], .036, 8);
    const wing = (u, v) => {
      const q = 2 * u - 1;
      return [q * 1.006, .337 + .048 * q ** 4 + .014 * Math.cos(tau * v) + .026 * Math.sin(tau * v),
        -1.912 - .126 * Math.sin(tau * v) - .071 * q ** 2];
    };
    b.sheet('polish', 0x333941, 30, 14, wing);
    for (const s of sides) b.pad('trim', black, [s * 1.004, .388, -1.981], [.023, .124, .315], .56);
    for (let i = 0; i < 5; i++) b.tube('trim', black, sample(12, t =>
      deck(.927 * (t - .5), tail + .17 + .052 * i, .009)), .014);
  }
  if (style === 'pickup') {
    b.pad('trim', black, [0, -.185, -1.235], [1.782, .09, 1.508], .11);
    for (let i = -5; i <= 5; i++) b.tube('trim', slate, [[.131 * i, -.132, -1.898], [.131 * i, -.132, -.563]], .016);
    for (const s of sides) {
      b.pad('trim', slate, [s * .812, .034, -1.249], [.097, .46, 1.529], .17);
      b.pad('paint', white, [0, .04, s < 0 ? -1.971 : -.544], [1.688, .451, .074], .15);
    }
  }
}

function buggy(b) {
  b.pad('trim', black, [0, -.517, .01], [1.179, .316, 3.427], .21);
  b.sheet('paint', white, 28, 16, (u, v) => [
    (.69 - .286 * v) * Math.sin(u * tau), -.116 + (.331 - .145 * v) * Math.cos(u * tau), .217 + 1.646 * v,
  ], { loop: true });
  b.pad('paint', white, [0, -.155, 1.836], [.84, .441, .182]);
  b.pad('metal', slate, [0, -.151, -1.34], [1.123, .693, .895], .24);
  for (let i = -5; i <= 5; i++)
    b.tube('metal', chrome, [[i * .092, .173, -1.72], [i * .092, .251, -.976]], .017);
  b.pad('trim', 0x28272d, [0, .006, -.586], [.633, .872, .264], .38, -.06);
  b.pad('trim', 0x28272d, [0, .454, -.646], [.378, .221, .242]);
  for (const s of sides) {
    b.pad('paint', white, [s * .561, -.175, -.047], [.222, .453, 1.393], .29);
    b.tube('metal', slate, [[s * .599, .018, -.69], [s * .552, .793, -.73],
      [s * .527, .861, -.64], [s * .486, .819, .388], [s * .531, .134, .88]], .046, 9);
    b.tube('metal', chrome, [[s * .544, .745, -.694], [s * .554, -.131, -1.716]], .033);
    b.tube('metal', chrome, [[s * .414, -.202, -1.158], [s * .423, .32, -1.936]], .097, 14);
    b.pad('trim', black, [s * .423, .319, -1.945], [.152, .151, .061], .98);
    for (const z of axles) {
      for (const d of sides)
        b.tube('metal', chrome, [[s * .437, -.254, z + d * .338], [s * .899, -.625, z]], .039);
      b.tube('paint', white, [[s * .393, .039, z], [s * .862, -.601, z]], .066);
    }
    b.pad('led', 0xff2821, [s * .448, .03, -1.806], [.138, .138, .053], .98);
    b.pad('led', 0xfffce0, [s * .276, -.049, 1.922], [.142, .148, .052], .98);
  }
  for (const z of [-.67, .362]) b.tube('metal', slate, [[-.555, .84, z], [.555, .84, z]], .043, 9);
  b.sheet('plate', white, 1, 1, (u, v) => [(u - .5) * .472, -.206 + .127 * v, -1.796], { flip: true });
}

export function buildExterior(GE, finishes, style) {
  const b = new VehiclePart(GE, finishes);
  if (style === 'buggy') buggy(b);
  else {
    const spec = vehicles[style], shape = coachwork(style, spec);
    lowerBody(b, style, shape, spec.cabin);
    greenhouse(b, style, shape, spec);
    fascias(b, style, shape);
  }
  return b.build(`Racer / ${style}`);
}

export function buildWheel(GE, finishes) {
  const b = new VehiclePart(GE, finishes);
  const at = (a, r, x) => [x, r * Math.cos(a), r * Math.sin(a)];
  function turn(finish, color, profile) {
    b.sheet(finish, color, 48, profile.length - 1, (u, v) => {
      const [x, r] = profile[Math.round(v * (profile.length - 1))];
      return at(tau * u, r, x);
    }, { loop: true, flip: true });
  }
  turn('trim', 0x242526, [[.108, .242], [.129, .269], [.134, .31], [.127, .351], [.112, .37],
    [treadHalfWidth, tyreRadius], [-treadHalfWidth, tyreRadius], [-.112, .37], [-.13, .34], [-.127, .27], [-.11, .245], [-.11, 0]]);
  for (const x of [-.068, -.022, .022, .068]) turn('trim', black, [[x + .005, treadRadius], [x - .005, treadRadius]]);
  for (let i = 0; i < 44; i++) for (const s of sides)
    b.sheet('trim', 0x0c0d0f, 1, 2, (u, v) => at(tau * (i + .4 * u + .091 * v) / 44,
      treadRadius - .006 * u ** 4, s * (.026 + .082 * u)));
  for (const r of [.302, .331]) turn('trim', 0x38393a, [[.131, r - .005], [.135, r], [.131, r + .004]]);
  turn('metal', 0x343c46, [[.129, .268], [.093, .265], [.031, .236], [.022, .005]]);
  turn('metal', chrome, [[.109, .286], [.136, .28], [.138, .267], [.122, .26]]);
  turn('metal', 0x666a6e, [[.057, .103], [.059, .214], [.032, .217]]);
  for (const r of [.156, .181, .198]) turn('metal', 0x878a89, [[.06, r], [.06, r + .004]]);
  turn('metal', chrome, [[.132, .044], [.132, .083], [.079, .093]]);
  turn('trim', black, [[.135, 0], [.135, .047]]);
  for (let i = 0; i < 5; i++) {
    const a = tau * i / 5;
    for (const s of sides) {
      b.sheet('metal', s > 0 ? 0xe3e3da : 0x88959e, 7, 8, (u, v) => {
        const r = .068 + .202 * u;
        const angle = a + s * (.167 * u ** 1.5 + .024) + .07 * u + (.025 - .004 * u) * Math.sin(tau * v) / r;
        return at(angle, r, .12 - .019 * Math.sin(Math.PI * u) + .018 * Math.cos(tau * v));
      });
    }
    const bolt = a + Math.PI / 5;
    b.sheet('metal', 0x38414b, 6, 2, (u, v) =>
      [v ? .142 : .125, .064 * Math.cos(bolt) + (v === 1 ? 0 : .011) * Math.cos(tau * u),
        .064 * Math.sin(bolt) + (v === 1 ? 0 : .011) * Math.sin(tau * u)], { loop: true });
  }
  return b.build('Racer / wheel');
}
