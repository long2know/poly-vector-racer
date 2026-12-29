import { clamp, transform } from './math.js';
import { sample, sides, tau, VehiclePart } from './racer-vehicle-mesh.js';

const black = 0x151a20, slate = 0x35404a, steel = 0x7c8786, yellow = 0xffba37;
const mint = '#78f5b4', ice = '#b3e7f4', amber = '#ffb43d';

// The original horizon, nav needle, fuel and power bars remain live draws
// in front of these three screens. A single atlas supplies their legends.
export function flightInstruments(GE) {
  const canvas = globalThis.document?.createElement('canvas');
  const g = canvas?.getContext('2d');
  let map, previous;
  if (g) {
    canvas.width = 768;
    canvas.height = 256;
    map = new GE.CanvasTexture(canvas);
    map.name = 'Flight / annunciators';
    map.colorSpace = GE.SRGBColorSpace;
    map.generateMipmaps = false;
    map.minFilter = GE.LinearFilter;
  }
  const text = (s, x, y, size = 18, color = mint) => {
    g.fillStyle = color;
    g.font = `bold ${size}px monospace`;
    g.fillText(s, x, y, 229);
  };
  const ring = (x, r) => {
    g.beginPath();
    g.arc(x, 128, r, 0, tau);
    g.stroke();
  };
  function paint(p) {
    g.fillStyle = '#061416';
    g.fillRect(0, 0, 768, 256);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.strokeStyle = '#225347';
    g.lineWidth = 2;
    for (const x of [128, 384, 640]) {
      g.strokeRect(x - 120, 8, 240, 240);
      g.fillStyle = '#102e2e';
      g.fillRect(x - 118, 10, 236, 28);
    }
    g.save();
    g.beginPath();
    g.arc(128, 128, 77, 0, tau);
    g.clip();
    g.translate(128, 128);
    g.rotate(p.bank * Math.PI / 180);
    g.translate(0, p.pitchOffset);
    g.fillStyle = '#154263';
    g.fillRect(-110, -110, 220, 110);
    g.fillStyle = '#47362d';
    g.fillRect(-110, 0, 220, 110);
    g.fillStyle = '#7ba7b9';
    for (let n = -4; n <= 4; n++) {
      if (!n) continue;
      const width = n % 2 ? 16 : 36;
      g.fillRect(-width / 2, n * 17 - 1, width, 2);
    }
    g.restore();
    ring(128, 78);
    text('ATT', 128, 24);
    text(`${p.speedKnots} KT`, 65, 227, 19, ice);
    text(`${p.altitudeFeet} FT`, 188, 227, 19, ice);
    ring(384, 74); ring(384, 46); ring(384, 20);
    text(`NAV   ${String(p.headingDegrees).padStart(3, '0')}°`, 384, 24);
    text(p.range === null ? 'NO FIX' : `${p.range} NM`, 384, 227, 19, ice);
    text(p.gear ? 'GEAR  DOWN' : 'GEAR  UP', 640, 24, 18, p.gear ? mint : ice);
    for (const [y, label, value] of [[69, 'THR', p.throttle], [131, 'FUEL', p.fuel]]) {
      text(label, 586, y, 20, ice);
      text(`${value}%`, 693, y, 20, label === 'FUEL' && value < 15 ? amber : mint);
      g.fillStyle = '#173c32';
      g.fillRect(557, y + 21, 166, 15);
    }
    text(p.afterburner ? 'A / B' : 'MIL', 592, 221, 20, p.afterburner ? amber : ice);
    text(`${p.gForce} G`, 688, 221, 20, ice);
    map.needsUpdate = true;
  }
  function update({ player, flight }) {
    const { display, readout } = flight;
    const next = {
      speedKnots: display?.speedKnots ?? Math.round(player.speed * 1.943844),
      altitudeFeet: display?.altitudeFeet ?? Math.round(player.y * 3.28084),
      headingDegrees: (display?.headingDegrees ?? Math.round(readout.heading)) % 360,
      bank: Math.round(readout.bank), pitchOffset: Math.round(clamp(player.pitch, -.5, .5) * 38),
      range: readout.range === null ? null : (readout.range / 1852).toFixed(1),
      throttle: display?.thrustPercent ?? Math.round(player.throttle * 100),
      fuel: Math.round(player.fuel * 100), gForce: (player.gForce ?? 1).toFixed(1),
      afterburner: player.afterburner, gear: player.gearDown,
    };
    if (previous && Object.keys(next).every(key => previous[key] === next[key])) return previous;
    if (g) paint(next);
    return previous = next;
  }
  return { map, update };
}

class Panel extends VehiclePart {
  sheet(finish, color, columns, rows, at, options) {
    super.sheet(finish, color, columns, rows, (u, v) => transform(this.frame, at(u, v)), options);
  }
}

function displays(GE, finishes, frames) {
  const b = new Panel(GE, finishes);
  for (const [i, frame] of frames.entries()) {
    b.frame = frame;
    const h = i === 1 ? .46 : .47;
    b.pad('trim', black, [0, 0, .014], [.625, .607, .18], .148);
    b.pad('metal', 0x4a5559, [0, 0, -.076], [.609, .59, .045], .136);
    b.pad('trim', 0x121818, [0, 0, -.101], [.522, h + .036, .04], .117);
    b.sheet('screens', finishes.screens.map ? 0xffffff : 0x0c3332, 1, 1, (u, v) =>
      [(u - .5) * .49, (v - .5) * h, -.124], { flip: true, uv: (u, v) => [(i + u) / 3, v] });
    for (const side of sides) {
      for (let j = -2; j <= 2; j++) {
        const c = j ? slate : 0x64726e;
        b.pad('trim', c, [.278 * side, j * .078, -.111], [.036, .051, .042], .28, 0, 8);
        b.pad('trim', c, [.078 * j, side * .266, -.111], [.054, .032, .041], .28, 0, 8);
        b.tube('lights', 0x9fcbbb, [[.27 * side, j * .078, -.133], [.286 * side, j * .078, -.133]], .002);
      }
      for (const y of [-.266, .266]) {
        b.pad('metal', steel, [.268 * side, y, -.108], [.028, .028, .013], 1, 0, 8);
        b.tube('trim', black, [[.262 * side, y - .005, -.114], [.274 * side, y + .005, -.114]], .002);
      }
    }
  }
  return b.build('Flight / multifunction displays', false);
}

function dashboard(b, rim) {
  const cowl = (x, depth) => [x * (1.16 - .54 * depth),
    1.363 - .37 * depth - .074 * x * x - .228 * x ** 8, 2.61 + 2.13 * depth - .21 * x * x];
  b.sheet('trim', 0x242e35, 48, 6, (u, v) => cowl(2 * u - 1, v), { flip: true,
    uv: (u, v) => [u * 7, v * 6], shade: (u, v) => .66 + .31 * v });
  b.sheet('trim', 0x293238, 48, 8, (u, v) => {
    const [x, y, z] = cowl(2 * u - 1, 0);
    return [x, y - v, z - .24 * v];
  });
  b.tube('trim', black, sample(48, u => cowl(2 * u - 1, 0)), .027, 10);
  b.tube('metal', steel, sample(48, u => cowl(2 * u - 1, .031)), .004);
  b.tube('metal', steel, rim, .006);
  for (const side of sides) {
    b.pad('metal', slate, [side * .296, 1.319, 2.9], [.047, .107, .163], .24);
    b.tube('trim', black, [[.342 * side, 1.31, 2.74], [.304 * side, 1.45, 2.93]], .015);
    for (let n = 0; n < 9; n++) {
      const x = side * (.44 + n * .034);
      b.tube('trim', black, [[x, 1.315 - n * .002, 2.77], [x, 1.267 - n * .002, 3.06]], .011);
    }
  }
  b.pad('trim', black, [0, 1.204, 2.48], [.56, .169, .186], .16);
  for (const side of sides) {
    b.pad('metal', steel, [.221 * side, 1.207, 2.37], [.079, .079, .051], 1);
    b.pad('trim', slate, [.221 * side, 1.207, 2.344], [.064, .064, .04], 1);
    b.tube('lights', 0xcde6da, [[.221 * side, 1.212, 2.324], [.21 * side, 1.231, 2.324]], .004);
  }
  for (let key = -3; key <= 3; key++) for (const row of [-1, 1]) {
    const x = key * .048, y = 1.2 + row * .031;
    b.pad('trim', slate, [x, y, 2.383], [.041, .048, .041], .3, 0, 8);
    b.tube('lights', !key && row > 0 ? yellow : 0x6db997, [[x - .011, y, 2.361], [x + .011, y, 2.361]], .003);
  }
}

function canopyBow(b) {
  for (const end of [-1, 1]) {
    const bow = u => {
      const a = (u - .5) * Math.PI, h = Math.cos(a);
      return [1.17 * Math.sin(a), 1.085 + h * 1.346, .89 + end * (1.18 - .359 * h)];
    };
    const hoop = sample(48, bow);
    b.tube('trim', black, hoop, .053, 12);
    b.tube('metal', 0x657477, hoop.map(([x, y, z]) => [x, y, z - .043 * end]), .019, 8);
    for (let n = 1; n < 24; n++) {
      const [x, y, z] = bow(n / 24);
      b.pad('metal', steel, [x, y, z - .062 * end], [.021, .021, .016], 1, 0, 8);
    }
  }
  for (const side of sides) {
    const x = 1.15 * side;
    b.tube('trim', black, [[x, 1.093, -1], [x, 1.093, 2.46]], .069, 10);
    b.tube('metal', steel, [[x, 1.15, -1], [x, 1.15, 2.46]], .014);
    b.pad('trim', slate, [x, .707, .78], [.197, .763, 3.44], .18);
    b.pad('trim', black, [.961 * side, .726, .58], [.39, .195, 2.94], .16);
    b.pad('metal', 0x475358, [.949 * side, .81, 1.5], [.356, .081, 1.19], .14);
    for (let j = 0; j < 8; j++) {
      const z = 1.11 + j * .127;
      for (let i = 0; i < 3; i++) {
        const p = side * (.803 + i * .09);
        b.pad('trim', black, [p, .849, z], [.064, .02, .071], .28, 0, 8);
        b.tube('metal', steel, [[p, .851, z], [p, .913, z + (j % 2 ? .018 : -.018)]], .008);
      }
    }
    b.tube('trim', yellow, [[side * .839, .91, .02], [side * .839, 1.045, .121],
      [side * .839, 1.045, .45], [side * .839, .91, .532]], .023);
  }
  b.pad('trim', slate, [0, .76, -.56], [2.23, .536, .78], .32);
  b.pad('trim', 0x292e34, [0, .774, .019], [.785, .909, .34], .47);
}

export function buildFlightCockpit(GE, finishes, flight) {
  const b = new VehiclePart(GE, finishes);
  dashboard(b, flight.combinerRim);
  canopyBow(b);
  const cockpit = b.build('Flight / cockpit', false);
  cockpit.add(displays(GE, finishes, flight.displayFrames));
  return cockpit;
}
