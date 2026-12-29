import { clamp, mix } from './math.js';
import { VehiclePart, sample, sides, tau, wheelGrip, wheelRadius } from './racer-vehicle-mesh.js';

const black = 0x0b0e12, charcoal = 0x25292e, leather = 0x393b40, slate = 0x44484e;
const alloy = 0x99a5aa, white = 0xffffff;

function canvas(width, height) {
  const surface = globalThis.document?.createElement('canvas');
  if (!surface) return null;
  surface.width = width;
  surface.height = height;
  return surface.getContext('2d');
}

function artwork(GE, name, context) {
  if (!context) return null;
  const map = new GE.CanvasTexture(context.canvas);
  map.name = `Racer / ${name}`;
  map.colorSpace = GE.SRGBColorSpace;
  return map;
}

export function buildPlate(GE) {
  const g = canvas(256, 64);
  if (!g) return null;
  g.fillStyle = '#eee9d2'; g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#185885'; g.fillRect(0, 0, 24, 64);
  g.fillStyle = '#e9f2fb'; g.font = 'bold 17px sans-serif'; g.fillText('P', 6, 45);
  g.fillStyle = '#0b1420'; g.font = 'bold 51px monospace'; g.fillText('PV 026', 47, 50);
  for (const x of [36, 242]) {
    g.beginPath(); g.arc(x, 7, 3, 0, tau); g.fill();
  }
  return artwork(GE, 'registration', g);
}

function arc(g, x, radius, start, end, weight, color) {
  g.beginPath(); g.arc(x, 88, radius, start, end);
  g.strokeStyle = color; g.lineWidth = weight; g.stroke();
}

function scales(g) {
  const background = g.createLinearGradient(0, 0, 0, 176);
  background.addColorStop(0, '#13212b'); background.addColorStop(.53, '#060910'); background.addColorStop(1, '#101824');
  g.fillStyle = background; g.fillRect(0, 0, 832, 176);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const x of [94, 418]) {
    const speed = x === 94, count = speed ? 48 : 40;
    arc(g, x, 79, 0, tau, 3, '#69808a');
    arc(g, x, 75, 0, tau, 2, '#263240');
    arc(g, x, 71, (speed ? 1.96 : .75) * Math.PI, (speed ? 2.25 : 1.04) * Math.PI, 4, '#ff5e38');
    for (let i = 0; i <= count; i++) {
      const angle = (.75 + 1.5 * i / count) * Math.PI, major = i % 8 === 0;
      const dx = Math.cos(angle), dy = Math.sin(angle), r = major ? 55 : 62;
      g.beginPath(); g.moveTo(x + dx * r, 88 + dy * r); g.lineTo(x + dx * 68, 88 + dy * 68);
      g.strokeStyle = major ? '#fdfdf8' : '#94a3ae'; g.lineWidth = major ? 3 : 1.5; g.stroke();
      if (!major) continue;
      g.fillStyle = '#f3f8ff'; g.font = 'bold 13px sans-serif';
      g.fillText(String(i * (speed ? 5 : 2.5)), x + dx * 42, 88 + dy * 42);
    }
    g.font = 'bold 13px sans-serif'; g.fillStyle = '#a5bfc7';
    g.fillText(speed ? 'KM/H' : 'BOOST', x, 138);
  }
  g.fillStyle = '#d4e6e9'; g.font = 'bold 20px sans-serif'; g.fillText('KM/H', 256, 112);
  g.fillStyle = '#c8d5e3'; g.font = 'bold 16px sans-serif';
  g.fillText('P    R    N    D', 256, 146);
  g.fillStyle = '#50e4cd'; g.fillRect(530, 34, 280, 2);
  g.fillStyle = '#b4c6ce'; g.textAlign = 'left'; g.font = 'bold 18px sans-serif';
  g.fillText('D R I V E   /   S T A T U S', 531, 20);
  for (const [y, label] of [[65, 'TURBO'], [125, 'CHASSIS']]) {
    g.fillStyle = '#e2ebee'; g.font = 'bold 24px sans-serif'; g.fillText(label, 531, y);
    g.fillStyle = '#36414b'; g.fillRect(531, y + 18, 280, 10);
  }
}

// One small texture shared by two recessed screens. Markings are painted
// once; an unchanged (including paused) reading never queues another upload.
export function buildInstruments(GE) {
  const face = canvas(832, 176), g = canvas(832, 176);
  if (face) scales(face);
  const map = artwork(GE, 'instruments', g);
  let previous;
  function update({ speed = 0, boost = 0, damage = 0, boosting }) {
    const kmh = Math.round(Math.abs(speed) * 3.6);
    const reserve = Math.round(100 * clamp(boost, 0, 1));
    const integrity = Math.round(100 * (1 - clamp(damage, 0, 1)));
    const gear = speed < -.5 ? 'R' : Math.abs(speed) * 3.6 < 1 ? 'N' : 'D';
    if (previous && previous.kmh === kmh && previous.gear === gear && previous.reserve === reserve &&
        previous.integrity === integrity && previous.boosting === boosting) return previous;
    previous = { kmh, gear, reserve, integrity, boosting };
    if (!g) return previous;
    g.drawImage(face.canvas, 0, 0);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold 77px sans-serif'; g.fillStyle = '#ffffff'; g.fillText(String(kmh), 256, 66, 131);
    g.fillStyle = '#60fadd'; g.fillRect(gear === 'R' ? 234 : gear === 'N' ? 262 : 290, 158, 18, 4);
    for (const [x, value] of [[94, Math.min(kmh / 240, 1)], [418, reserve / 100]]) {
      const start = Math.PI * .75, end = start + value * Math.PI * 1.5;
      arc(g, x, 72, start, end, 4, x === 418 && boosting ? '#ff9847' : '#36e2cd');
      g.save(); g.translate(x, 88); g.rotate(end);
      g.beginPath(); g.moveTo(-11, -4); g.lineTo(61, 0); g.lineTo(-11, 4);
      g.fillStyle = '#ff582b'; g.fill(); g.restore();
      g.beginPath(); g.arc(x, 88, 8, 0, tau); g.fillStyle = '#adbcc1'; g.fill();
      g.beginPath(); g.arc(x, 88, 5, 0, tau); g.fillStyle = '#172735'; g.fill();
    }
    g.textAlign = 'right'; g.font = 'bold 25px monospace';
    for (const [y, value] of [[65, reserve], [125, integrity]]) {
      g.fillStyle = value < 25 || y === 65 && boosting ? '#ff8047' : '#54e6ca';
      g.fillText(`${value}%`, 811, y); g.fillRect(531, y + 18, 2.8 * value, 10);
      g.fillStyle = '#0c171e';
      for (let i = 1; i < 20; i++) g.fillRect(531 + 14 * i, y + 18, 2, 10);
    }
    map.needsUpdate = true;
    return previous;
  }
  return { map, update };
}

// Local +Z points through the windscreen. Share the exact rounded outline
// between each live surface and its rolled seal, without stretching the UVs.
const mirrors = [
  { name: 'center', x: .347, y: 1.124, z: .176, w: .137, h: .035, yaw: -.068, rake: -.153 },
  ...sides.map(s => ({ name: s < 0 ? 'left' : 'right', x: s * 1.069, y: .681, z: .546,
    w: .118, h: .057, yaw: -.094 * s, rake: .127 })),
];

function pane({ x, y, z, w, h, yaw, rake }, u, v, scale = 1, depth = 0) {
  const q = 2 * u - 1, t = 2 * v - 1;
  const dx = w * q * (1 - .071 * t ** 8) * scale, dy = h * t * (1 - .167 * q ** 8) * scale;
  return [x + dx, y + dy, z + yaw * dx + rake * dy + .002 * q * q + depth];
}

export function buildMirrorPanes(GE, materials) {
  const b = new VehiclePart(GE, materials);
  for (const mount of mirrors) {
    // The GE render targets already reverse U. The driver sees the front
    // of each pane with (0, 0) at bottom left, just like the instruments.
    b.sheet(mount.name, white, 24, 12, (u, v) => pane(mount, u, v), { flip: true });
  }
  return b.build('Racer / mirrors', false);
}

function housings(b) {
  b.tube('trim', charcoal, [[.376, 1.348, .238], [.376, 1.287, .23], [.353, 1.151, .212]], .012, 10);
  b.pad('trim', black, [.376, 1.331, .232], [.084, .054, .067]);
  b.pad('led', 0x53bd9c, [.457, 1.087, .167], [.006, .0025, .004]);
  for (const s of sides) {
    b.tube('trim', black, [[s * .92, .52, .681], [s * 1.021, .615, .627], [s * 1.07, .643, .61]], .034, 10);
    b.pad('paint', white, [s * 1.073, .69, .661], [.288, .141, .15], .48);
  }
  const profile = [[.994, .003], [1.007, -.003], [1.023, -.005], [1.08, -.004],
    [1.123, .001], [1.135, .013], [1.108, .035], [.96, .049], [0, .057]];
  for (const mount of mirrors) {
    const rim = (t, i) => {
      const [scale, depth] = profile[i], k = Math.round(72 * t);
      const u = k < 24 ? k / 24 : k < 36 ? 1 : k < 60 ? (60 - k) / 24 : 0;
      const v = k < 24 ? 0 : k < 36 ? (k - 24) / 12 : k < 60 ? 1 : (72 - k) / 12;
      return pane(mount, u, v, scale, depth);
    };
    b.sheet('trim', 0x242831, 72, profile.length - 1, (u, v) => rim(u, Math.round(v * (profile.length - 1))),
      { loop: true, shade: (u, v) => v < .25 ? .28 : 1 });
    b.tube('metal', 0x616971, sample(72, t => rim(t, 2)), .00125, 5);
  }
}

function surround(b) {
  // Dedicated cutaway for the native centred eye [0, .94, -.35]. No glass,
  // exterior roof or pillars cross the road or the upper central sightline.
  const header = (q, t) => [q * 1.12, 1.355 - .078 * q * q + t * .116, .282 - .062 * q * q - t * .451];
  b.sheet('fabric', leather, 32, 6, (u, v) => header(2 * u - 1, v),
    { uv: (u, v) => [u * 9, v * 2], shade: (u, v) => .51 + .38 * Math.sin(Math.PI * v) });
  b.tube('trim', black, sample(32, t => header(2 * t - 1, 0)), .022, 10);
  b.tube('trim', charcoal, sample(32, t => header(2 * t - 1, .077)), .014, 8);
  for (const s of sides) {
    const pillar = (u, t) => [s * (.894 - .2 * t + .09 * u - .073 * t ** 10),
      .466 + .877 * t - .013 * u, .825 - .561 * t - .05 * u - .017 * Math.sin(Math.PI * u)];
    b.sheet('fabric', 0x6a6662, 12, 20, pillar, { uv: (u, v) => [u * .6, v * 6],
      shade: (u, v) => (.57 + .54 * Math.sin(Math.PI * u)) * (1 - .57 * (2 * v - 1) ** 6) });
    for (const u of [0, 1]) b.tube('trim', black, sample(16, t => pillar(u, t)), .019, 8);
    b.tube('trim', slate, sample(16, t => pillar(.825, t)), .006);
    b.pad('hide', slate, [s * .491, 1.464, .212], [.629, .15, .041], .19);
    const rail = (u, t) => [s * (.884 + .169 * u), .505 + .031 * Math.sin(Math.PI * u) - .068 * t, .896 - 1.15 * t];
    b.sheet('hide', 0x383b3e, 8, 8, rail, { uv: (u, v) => [u, 5 * v],
      shade: (u, v) => (1 - .6 * u ** 3) * (.54 + .46 * Math.sin(v * Math.PI)) });
    b.sheet('trim', charcoal, 1, 8, (u, v) => [s * .884, .505 - .068 * v - u * .61, .896 - 1.15 * v]);
    b.tube('metal', alloy, sample(8, t => rail(.071, t)), .009);
  }
  housings(b);
}

function dashboard(b) {
  const hood = (q, t) => [q * (1.018 - .111 * t), .507 - .26 * t ** 1.75 - .035 * q * q
    + .036 * Math.exp(-150 * (Math.abs(q) - .72) ** 2), 1.03 + 1.064 * t];
  b.sheet('paint', white, 36, 16, (u, v) => hood(2 * u - 1, v), { flip: true });
  const join = (x, y, z) => [x, y - .058 * x * x, z - .235 * x * x];
  const section = [[.536, 1.174], [.491, 1.025], [.451, .896], [.406, .746], [.382, .65], [.357, .592],
    [.341, .556], [.316, .539], [.284, .533], [.244, .546], [.173, .616], [-.16, .68]];
  // The leather dies into deep reveals under the instrument hood, centre
  // stack and demister slots. Keep the soft contact shading on the pad.
  b.sheet('hide', 0x404045, 64, section.length - 1, (u, v) =>
    join(2.01 * u - 1.005, ...section[Math.round(v * (section.length - 1))]), {
    uv: (u, v) => [u * 12, v * 5],
    shade: (u, v) => {
      const x = 2 * u - 1, hood = Math.exp(-((x / .36) ** 6));
      const stack = Math.exp(-(((x - .56) / .205) ** 6));
      const vent = Math.exp(-(((x + .56) / .16) ** 4));
      const occlusion = .62 * hood + .56 * stack + .58 * vent;
      return (1 - .64 * x ** 8) * (1 - occlusion * Math.exp(-(((v - .38) / .24) ** 2)))
        * (.32 + .67 * Math.sin(Math.PI * Math.min(1, v * 1.2)));
    },
  });
  for (const [y, z, r, finish, color] of [[.549, 1.134, .021, 'trim', black], [.341, .553, .008, 'trim', black],
    [.303, .531, .015, 'trim', black], [.303, .521, .009, 'metal', alloy], [.278, .529, .006, 'paint', white]]) {
    b.tube(finish, color, sample(36, t => join(1.93 * t - .965, y, z)), r, 8);
  }
  for (const s of sides) {
    const wiper = t => [s * (.047 + .757 * t), .569 + .034 * (1 - t) - .02 * t * t, 1.181 - .13 * t * t];
    b.tube('trim', black, sample(18, wiper), .009);
    b.tube('trim', charcoal, [[s * .713, .538, 1.047], [s * .64, .559, 1.085], wiper(.44)], .01);
    b.tube('trim', charcoal, sample(16, t => wiper(.27 + .44 * t)), .014);
    b.pad('trim', black, [s * .482, .473, .943], [.363, .028, .065], .37);
    for (let i = -6; i <= 6; i++)
      b.tube('trim', slate, [[s * .482 + .024 * i, .488, .921], [s * .482 + .024 * i, .488, .965]], .002);
    b.tube('trim', 0x211e1d, sample(24, t => join(s * (.09 + .81 * t), .361, .584)), .0036, 6);
    for (let i = 0; i < 44; i++) {
      const x = s * (.1 + .018 * i);
      b.tube('trim', 0xbc9776, [join(x, .364, .581), join(x + s * .012, .363, .58)], .0013, 4);
    }
  }
  // Both panels tilt towards the eye; the column passes beneath the first.
  const screen = (x, y, z, w, h, start, end) => {
    b.pad('trim', black, [x, y, z + .047], [w + .052, h + .052, .093], .185, .34);
    b.pad('metal', 0x626972, [x, y, z + .007], [w + .035, h + .031, .021], .175, .34);
    b.pad('trim', black, [x, y, z - .002], [w + .029, h + .025, .014], .15, .34);
    b.sheet('instruments', white, 20, 4, (u, v) => {
      const dy = h * (v - .5);
      return [x + (u - .5) * w, y + dy, z + dy * .34 - .013];
    }, { flip: true, uv: (u, v) => [mix(start / 832, end / 832, u), v] });
  };
  screen(0, .526, .657, .504, .169, 0, 512);
  b.pad('hide', charcoal, [.587, .367, .624], [.344, .163, .164], .28, .34);
  screen(.587, .502, .558, .302, .165, 512, 832);
  const cowl = (u, v) => {
    const q = u * 2 - 1;
    return [.312 * q, .676 - .105 * v * v - .139 * q ** 12, .631 + .324 * v];
  };
  b.sheet('hide', 0x36383e, 40, 10, cowl,
    { uv: (u, v) => [u * 4, v * 2], shade: (u, v) => (1 - .58 * v * v) * (1 - .45 * (2 * u - 1) ** 8) });
  b.tube('trim', 0x15181f, sample(40, t => cowl(t, 0)), .011, 10);
  b.tube('hide', 0x4d4844, sample(40, t => cowl(t, .025)), .012, 10);
  const vent = (x, w) => {
    b.pad('hide', 0x393b3d, [x, .456, .628], [w + .024, .126, .156], .34, .33);
    b.pad('metal', 0x606d72, [x, .46, .557], [w, .111, .044], .28, .33);
    b.pad('trim', black, [x, .46, .552], [w - .014, .099, .043], .28, .33);
    for (let i = -2; i <= 2; i++) b.pad('trim', 0x46484b, [x, .46 + i * .016, .528 + i * .004],
      [w * .86, .006, .012], .34, .33, 12);
    b.pad('metal', alloy, [x, .459, .52], [.048, .012, .022]);
  };
  vent(-.558, .284);
  vent(.823, .125);
  b.pad('trim', black, [.545, .33, .511], [.275, .092, .083], .32);
  for (const x of [.462, .627]) {
    b.pad('trim', black, [x, .33, .48], [.078, .078, .064], 1);
    b.pad('metal', alloy, [x, .33, .449], [.067, .067, .022], 1);
    b.pad('trim', charcoal, [x, .33, .436], [.056, .056, .022], 1);
    b.tube('led', white, [[x, .349, .422], [x, .355, .422]], .002);
  }
  for (const s of sides) {
    b.tube('trim', black, [[0, .463, .542], [s * .226, .473, .484], [s * .28, .483, .484]], .018, 10);
    b.pad('trim', 0x2d333c, [s * .289, .485, .481], [.117, .044, .055]);
  }
}

export function buildCockpit(GE, finishes) {
  const b = new VehiclePart(GE, finishes);
  surround(b);
  dashboard(b);
  return b.build('Racer / cockpit', false);
}

export function buildSteering(GE, finishes, detail) {
  const b = new VehiclePart(GE, finishes);
  const rim = (a, section, lift = 0) => {
    const grip = wheelGrip(a);
    const r = wheelRadius + (.029 + grip + lift) * Math.cos(section);
    return [r * Math.cos(a), r * Math.sin(a), (.03 + grip + lift) * Math.sin(section)];
  };
  b.sheet('hide', 0x323337, detail ? 136 : 40, detail ? 16 : 8, (u, v) => rim(tau * u, tau * v),
    { loop: true, uv: (u, v) => [u * 16, v * 2],
      shade: (u, v) => 1 - .36 * Math.abs(Math.cos(tau * u)) ** 9 - .21 * Math.max(0, Math.sin(tau * v)) });
  for (const a of [-.147, Math.PI + .147, -Math.PI * .5]) {
    const point = (t, across, depth) => {
      const r = .046 + .227 * t;
      return [r * Math.cos(a) - across * Math.sin(a), r * Math.sin(a) + across * Math.cos(a),
        depth + .018 * Math.sin(t * Math.PI)];
    };
    b.sheet('hide', charcoal, 8, 12, (u, v) =>
      point(u, (.036 + .013 * Math.cos(tau * u)) * Math.cos(tau * v), .027 * Math.sin(tau * v)));
    if (detail) b.sheet('metal', alloy, 12, 6, (u, v) =>
      point(u, (.021 - .012 * u) * (2 * v - 1), -.033 + .009 * (2 * v - 1) ** 2));
  }
  b.pad('hide', charcoal, [0, -.006, -.019], [.211, .152, .098], .65);
  if (detail) {
    b.tube('trim', black, sample(128, t => rim(tau * t, 4.018)), .0022);
    for (let i = 0; i < 132; i++) {
      const a = i * tau / 132;
      b.tube('trim', 0xc4b6a2, [rim(a, 3.945, .0017), rim(a + .03, 4.103, .0017)], .0011, 4);
    }
    for (const s of sides) {
      b.pad('polish', 0x191f27, [s * .163, -.01, -.025], [.106, .046, .025]);
      for (let i = -1; i <= 1; i++) {
        const x = s * (.163 + i * .028);
        b.pad('trim', 0x383a40, [x, -.01, -.04], [.024, .034, .008], .31, 0, 10);
        b.tube('led', 0xd6e2df, [[x - .005, -.01, -.046], [x + .005, -.01, -.046]], .0012, 4);
        if (i > 0) b.tube('led', 0xd6e2df, [[x, -.005, -.046], [x, -.015, -.046]], .0012, 4);
      }
      for (const k of [-1, 1]) b.tube('trim', black, sample(20, t =>
        rim(s * .559 + (k > 0 ? 0 : Math.PI), t * tau, .0007)), .0017);
    }
    b.sheet('paint', white, 4, 20, (u, v) => rim(Math.PI / 2 + .09 * (u - .5), tau * v, .001));
    b.pad('metal', alloy, [0, -.003, -.067], [.091, .091, .019], 1, 0, 40);
    b.pad('polish', black, [0, -.003, -.075], [.08, .08, .013], 1, 0, 40);
    b.tube('metal', white, [[-.025, .005, -.084], [-.006, -.013, -.086],
      [.005, .007, -.086], [.025, .007, -.084]], .0036, 8);
  }
  return b.build(detail ? 'Racer / steering wheel' : 'Racer / steering', false);
}
