import { random } from './math.js';

const slate = 0x263839, cream = 0xe2d6b5, iron = 0x4e605e, rust = 0x944828;
const copper = 0xaa5b37, sage = 0x40605b, yellow = 0xe79a31, zinc = 0xacb2ad;
const sides = [-1, 1], half = Math.PI / 2;

// A single mipmapped enamel sheet for the marshal boards, timing gallery
// and faded works name. The lettering is on the objects, not the HUD.
export function paintFoundrySigns(GE, art) {
  const sheet = document.createElement('canvas');
  sheet.width = sheet.height = 1024;
  const ctx = sheet.getContext('2d'), rng = random(826), cuts = {};
  const dark = '#152729', ivory = '#fff5d9', amber = '#ffb628', red = '#cd5128';
  function plate(name, x, y, w, h, bg, color, text, size) {
    cuts[name] = [x, y, w, h];
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.strokeRect(x + 12, y + 12, w - 24, h - 24);
    if (!text) return;
    ctx.fillStyle = color;
    ctx.font = `bold ${size}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h * .54, w - 52);
  }
  plate('title', 0, 0, 1024, 128, dark, ivory, 'F O U N D R Y    H E I G H T S', 80);
  plate('mill', 0, 128, 1024, 144, red, ivory, 'F O N D E R I A     •     1 9 3 1', 88);
  plate('control', 0, 272, 1024, 128, ivory, dark, 'R A C E    C O N T R O L', 82);
  plate('chevron', 0, 400, 320, 320, amber, dark);
  plate('crest', 320, 400, 416, 320, dark, ivory);
  plate('fifty', 736, 400, 288, 220, ivory, dark, '50', 185);
  plate('number', 0, 720, 304, 304, dark, ivory, '09', 213);
  ctx.fillStyle = dark;
  ctx.beginPath();
  for (const [x, y] of [[39, 429], [148, 429], [281, 560], [148, 691], [39, 691], [171, 560]])
    ctx.lineTo(x, y);
  ctx.fill();
  ctx.fillStyle = ivory;
  ctx.font = 'bold 72px sans-serif';
  ctx.fillText('CREST', 528, 661);
  ctx.lineWidth = 20;
  ctx.strokeStyle = amber;
  ctx.beginPath();
  ctx.moveTo(374, 570);
  ctx.bezierCurveTo(462, 570, 450, 475, 528, 475);
  ctx.bezierCurveTo(606, 475, 594, 570, 686, 570);
  ctx.stroke();
  for (let i = 0; i < 5200; i++) {
    ctx.fillStyle = i % 2 ? '#fffcec26' : '#40291726';
    ctx.fillRect(rng() * 1024, rng() * 1024, 1 + 2 * rng(), 1 + 4 * rng());
  }
  const map = new GE.CanvasTexture(sheet);
  map.colorSpace = GE.SRGBColorSpace;
  map.anisotropy = art.high ? 4 : 2;
  art.maps.push(map);
  const material = art.finish('enamel', { map, roughness: .57, emissive: 0x383229, emissiveMap: map });
  material.userData.noShadow = true;
  return (name, at, w, h, yaw = 0) => {
    const [x, y, width, height] = cuts[name], g = new GE.PlaneGeometry(w, h);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, (x + 4 + uv.getX(i) * (width - 8)) / 1024, 1 - (y + height - 4 - uv.getY(i) * (height - 8)) / 1024);
    art.batch.add(material, g.rotateY(yaw), at);
  };
}

function elevation(x, z, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return (u, h, v = 0) => [x + c * u + s * v, h, z - s * u + c * v];
}

function timingGallery(art, m, panel) {
  const x = -82, z = 85, { wall, box, rod } = art;
  wall(m.brick, [x, 9, z], [10, 18, 20], 3.4);
  wall(m.lime, [x, 19.82, z], [13.8, 4, 25.8], 4.3);
  for (const y of [6.4, 12.6, 17.88, 22, 27.17]) {
    const width = y < 16 ? 10.8 : 16.2;
    wall(art.concrete, [x, y, z], [width, .42, width + 11]);
    box([x, y - .31, z], [width - .32, .24, width + 10.7], slate);
  }
  wall(m.glass, [x, 24.55, z], [13.8, 4.83, 25.8]);
  box([x, 22.63, z], [14.24, .98, 26.14], sage);
  box([x, 27.98, z], [16.3, 1.52, 27.25], slate);
  box([x, 28.79, z], [16.38, .14, 27.36], yellow);
  wall(m.lime, [x - 2, 29.85, z - 4], [6.1, 2.1, 9.4], 3.2);
  box([x - 2, 31, z - 4], [6.62, .25, 9.9], iron);
  rod([x + 3.5, 28.8, z + 4], [x + 3.5, 36.82, z + 4], .095, zinc);
  for (const side of sides) {
    rod([x + 3.5, 33.8, z + 4], [x + 3.5, 34.6, z + 4 + side * 1.35], .049, slate);
    const front = elevation(x + side * 6.9, z, side * half);
    for (let i = -6; i <= 6; i++) {
      box(front(i * 2.13, 24.94, .08), [.13, 4.08, .2], cream, side * half);
      box(front(i * 2.13, 22.75, 1.08), [.087, 1.26, .087], slate);
      if (i % 2 === 0 && Math.abs(i) < 6) {
        const base = front(2.13 * i, 7, -1.78);
        wall(art.concrete, [base[0], 8.86, base[2]], [.62, 17.94, .71]);
        art.beam(front(i * 2.13, 15, -1.8), front(i * 2.13, 17.8, 1), .34, .44, iron);
      }
    }
    box(front(0, 26.03, .13), [25.94, .128, .16], slate, side * half);
    for (const y of [22.78, 23.37]) rod(front(-13, y, 1.08), front(13, y, 1.08), .043, yellow);
    panel('title', front(0, 27.98, 1.28), 15.7, 1.43, side * half);
    panel('control', front(0, 20, .065), 15.4, 1.82, side * half);
    for (let i = -3; i <= 3; i++)
      box([x + i * 2.27, 25, z + side * 12.96], [.126, 4.12, .19], cream);
    for (const y of [3.7, 9.4, 15]) {
      for (const u of [-3, 0, 3]) {
        wall(m.glass, [x + u, y, z + side * 10.05], [2.06, 2.7, .14]);
        box([x + u, y, z + side * 10.13], [2.16, .094, .11], slate);
        box([x + u, y, z + side * 10.13], [.089, 2.78, .11], slate);
      }
    }
  }
  panel('number', [x, 19.87, z + 12.97], 3.14, 3.14);
}

function stack(art, m, x, z, h) {
  const { drum, rod } = art;
  drum(art.concrete, [x, 2, z], 3.21, 3.47, 4.24, 20);
  drum(m.brick, [x, (h + 4) / 2, z], 1.64, 2.82, h - 4, 32, 3.5);
  for (let y = 6; y < h - 1; y += 4.7) {
    const r = 1.72 + 1.18 * (h - y) / (h - 4);
    drum(m.rim, [x, y, z], r, r, .13, 28);
  }
  drum(m.rim, [x, h, z], 1.97, 1.98, .63, 32);
  drum(art.concrete, [x, h - .66, z], 1.83, 1.9, .76, 32);
  drum(m.rim, [x, h + .51, z], 1.67, 1.72, .58, 32);
  for (const side of sides) rod([x - 3.03, 4, z + side * .34], [x - 2, h, z + side * .34], .052, iron);
  for (let y = 5; y < h - .8; y += .54) {
    const u = x - 2 - 1.03 * (h - y) / (h - 4);
    rod([u, y, z - .36], [u, y, z + .36], .036, zinc);
  }
}

function rollingMill(GE, art, m, x, z, h, n, panel) {
  const { box, beam, wall, batch } = art;
  const w = 14.8, bay = 7.8, d = n * bay / 2;
  wall(m.brick, [x, h / 2, z], [2 * w, h, d * 2], 3.4);
  wall(art.concrete, [x, .7, z], [2 * w + .5, 1.7, d * 2 + .5]);
  for (let i = 0; i < n; i++) {
    const a = z - d + i * bay, b = a + bay, peak = b - 1.55, rise = 3.9;
    beam([x, h, a], [x, h + rise, peak], 2 * w + .84, .23, iron);
    const slope = Math.atan2(rise, b - peak);
    const glass = new GE.BoxGeometry(2 * w, .21, Math.hypot(rise, b - peak)).rotateX(slope);
    batch.add(m.glass, glass, [x, h + rise / 2, (b + peak) / 2]);
    for (let u = -w; u <= w; u += 2.1)
      beam([x + u, h, b], [x + u, h + rise, peak], .124, .28, zinc);
    box([x, h + rise, peak], [2 * w + .91, .24, .39], slate);
    box([x, h + .08, a], [2 * w + .52, .25, .26], slate);
    for (const side of sides) {
      const u = x + w * side, g = new GE.BufferGeometry();
      g.setAttribute('position', new GE.Float32BufferAttribute([u, h, a, u, h + rise, peak, u, h, b], 3));
      g.setAttribute('uv', new GE.Float32BufferAttribute([0, 0, (bay - 1.55) / 3.4, rise / 3.4, bay / 3.4, 0], 2));
      g.setIndex(side > 0 ? [0, 1, 2] : [0, 2, 1]);
      g.computeVertexNormals();
      batch.add(m.brick, g);
      const front = elevation(u, (a + b) / 2, side * half);
      for (const y of [h * .36, h * .76]) {
        const height = .29 * h;
        wall(m.glass, front(0, y, .08), [5.71, height, .15], 1, side * half);
        for (let j = -3; j <= 3; j++)
          box(front(j * .957, y, .19), [.089, height, .12], slate, side * half);
        for (const v of [-.5, -.166, .166, .5])
          box(front(0, y + height * v, .2), [5.86, .113, .142], slate, side * half);
        box(front(0, y - height * .5, .21), [6.19, .22, .57], cream, side * half);
      }
      wall(m.brick, front(-bay / 2, h / 2, .17), [.54, h + .21, .67], 3.4);
    }
  }
  for (const side of sides) {
    const front = elevation(x, z + d * side, side > 0 ? 0 : Math.PI);
    for (const u of [-13, -6.5, 0, 6.5, 13]) {
      wall(m.brick, front(u, h * .4, .09), [.78, h * .8, .54], 3.4);
      if (u === 13) continue;
      wall(m.glass, front(u + 3.25, h * .52, .117), [4.18, h * .38, .2]);
      for (const du of [-1, 0, 1]) box(front(u + 3.25 + du, h * .52, .25), [.12, h * .39, .11], slate);
    }
    box(front(0, h - .1, .13), [w * 2 + .3, .39, .47], iron);
    panel('mill', front(0, h - 2.27, .08), 20, 2.7, side > 0 ? 0 : Math.PI);
  }
  for (const y of [h * .51, h * .51 + .56]) {
    const u = x - w - 1.3;
    art.rod([u, y, z - d], [u, y, z + d], .19, copper);
    art.rod([u, .1, z + d], [u, y, z + d], .19, copper);
    for (let i = 0; i <= n; i++) box([u + .53, y - .21, z - d + i * bay], [1.77, .13, .17], slate);
  }
}

function waterTower(GE, art, m, panel) {
  const x = -19, z = -105, { beam, rod, drum } = art;
  const leg = (i, y) => {
    const a = i * Math.PI / 3, r = 6.44 - .099 * y;
    return [x + r * Math.sin(a), y, z + r * Math.cos(a)];
  };
  for (let i = 0; i < 6; i++) {
    art.wall(art.concrete, leg(i, .53), [2.34, 1.4, 2.34]);
    art.box(leg(i, 1.28), [1.19, .21, 1.19], slate);
    rod(leg(i, .8), leg(i, 27.3), .26, iron);
    for (const y of [2, 10, 18]) {
      beam(leg(i, y), leg(i + 1, y), .22, .29, slate);
      rod(leg(i, y), leg(i + 1, y + 8), .086, rust);
      rod(leg(i + 1, y), leg(i, y + 8), .086, rust);
    }
  }
  rod([x, 0, z], [x, 27, z], .71, iron);
  drum(m.rim, [x, 24.84, z], 5.1, .76, 4.25, 32);
  drum(m.rim, [x, 27, z], 6.09, 6.09, .36, 40);
  drum(m.tank, [x, 31.17, z], 5.42, 5.42, 8.14, 48, 4);
  for (const y of [27.44, 29.11, 33.28, 35.24]) drum(m.rim, [x, y, z], 5.53, 5.53, .14, 48);
  drum(m.rim, [x, 36.49, z], .46, 5.94, 2.41, 40);
  drum(m.tank, [x, 37.99, z], .59, .59, .88, 20);
  for (const y of [27.76, 28.32])
    art.batch.add(m.rim, new GE.TorusGeometry(5.96, .052, 6, 42).rotateX(half), [x, y, z]);
  for (let i = 0; i < 24; i++) {
    const a = i * Math.PI / 12;
    const at = (r, y) => [x + r * Math.sin(a), y, z + r * Math.cos(a)];
    rod(at(5.96, 27.1), at(5.96, 28.32), .051, zinc);
    rod(at(5.95, 35.32), at(.52, 37.72), .057, zinc);
    if (i % 3 === 0) rod(at(5.41, 27.46), at(5.41, 35.19), .047, rust);
  }
  for (const d of [-.37, .37]) rod([x - 5.9, 0, z + d], [x - 5.9, 27, z + d], .059, yellow);
  for (let y = .55; y <= 27; y += .47) rod([x - 5.9, y, z - .4], [x - 5.9, y, z + .4], .039, zinc);
  for (let y = 3; y < 27; y += 2.4)
    art.batch.add(m.rim, new GE.TorusGeometry(.6, .038, 4, 12).rotateX(half), [x - 6.35, y, z]);
  for (const d of [-.55, .55]) rod([x - 6.59, 3, z + d], [x - 6.59, 27, z + d], .038, iron);
  for (const yaw of [-.58, Math.PI - .58]) {
    const at = elevation(x, z, yaw);
    art.box(at(0, 31.23, 5.42), [3.96, 3.92, .17], slate, yaw);
    panel('number', at(0, 31.23, 5.54), 3.84, 3.84, yaw);
  }
  const pump = elevation(x + 6, z + 10, 0);
  art.wall(m.brick, pump(0, 1.89), [9.2, 3.81, 5.1], 2.2);
  art.box(pump(0, 3.87), [9.6, .26, 5.68], slate);
  for (const u of [-3.1, 0, 3.1]) {
    art.box(pump(u, 1.61, 2.59), [2.73, 3.09, .13], sage);
    for (const h of [1.17, 1.72, 2.27, 2.82]) art.box(pump(u, h, 2.67), [2.71, .084, .14], zinc);
  }
  for (const h of [1.3, 2.23]) {
    rod([x, h, z], [x, h, z + 10], .27, rust);
    rod([x, h, z + 10], pump(-4.5, h), .27, rust);
    for (const d of [2, 5, 8]) rod([x, h, z + d], [x, h, z + d + .17], .35, iron);
  }
  for (let i = 0; i < 8; i++) {
    const u = x - 11.4 + 3.24 * i;
    art.box([u, .84, z + 13.9], [.21, 1.68, .21], yellow);
    if (i !== 3 && i < 7) for (const h of [.82, 1.52])
      rod([u, h, z + 13.9], [u + 3.24, h, z + 13.9], .074, iron);
  }
}

// The old winding house stands on the quarry bench above the first bend.
// Its backstays take the pull of the two ropes running into the engine hall.
function windingHouse(GE, art, m, height, panel) {
  const x = 15, z = -302, y = height(x, z) + .04;
  const at = (u, h, v) => [x + u, y + h, z + v];
  const { wall, beam, box, rod } = art;
  wall(m.brick, at(9, 4.69, 0), [17, 9.54, 14], 3.4);
  wall(art.concrete, at(9, .51, 0), [17.4, 1.19, 14.4]);
  wall(m.lime, at(9, 8.31, 0), [17.43, 1.22, 14.42]);
  for (let i = 0; i < 6; i++) wall(m.brick, at(1.3 + 3.08 * i, 4.12, 7.11), [.52, 8.2, .57]);
  panel('mill', at(9, 8.57, 7.45), 12.11, 1.5);
  box(at(9, 12.17, 0), [14.6, 1.62, 2.53], sage);
  box(at(9, 13.16, 0), [15.49, .41, 3.25], slate);
  for (const side of sides) {
    beam(at(9, 11.94, 0), at(9, 9.4, side * 7.4), 18.23, .41, slate);
    for (let i = 0; i < 5; i++) {
      const u = 2.88 + i * 3.08;
      wall(m.glass, at(u, 5.4, side * 7.03), [1.94, 4.6, .16]);
      box(at(u, 6.15, side * 7.14), [2.19, .15, .23], cream);
    }
    const v = side * 3.17;
    for (const u of [-16, -10, -.6]) {
      wall(art.concrete, at(u, .67, v), [2.32, 1.72, 2.42]);
      beam(at(u, 1.48, v), at(u === -16 ? -15 : -11, 30, v), .82, .94, iron);
    }
    for (let i = 0; i < 5; i++) {
      const h = 1.8 + 5.47 * i;
      beam(at(-16, h, v), at(-10, h, v), .41, .42, rust);
      beam(at(-15.6, h, v), at(-10.6, h + 5.47, v), .32, .34, slate);
      beam(at(-10.6, h, v), at(-15.6, h + 5.47, v), .32, .34, slate);
    }
    art.batch.add(m.rim, new GE.TorusGeometry(3.63, .38, 6, 26), at(-13, 30.23, v));
    for (let i = 0; i < 6; i++) {
      const a = Math.PI * i / 6, u = 3.6 * Math.sin(a), h = 3.6 * Math.cos(a);
      rod(at(-13 - u, 30.23 - h, v), at(-13 + u, 30.23 + h, v), .12, rust);
    }
    rod(at(-10.11, 32.47, v), at(7.7, 10.62, v), .084, slate);
  }
  rod(at(-13, 30.23, -4), at(-13, 30.23, 4), .69, iron);
  for (const h of [1.62, 12.67, 23.37, 26.32]) box(at(-13, h, 0), [7.8, .61, 8.19], slate);
}

function cottage(art, m, x, y, z) {
  const { wall, beam, box, rod } = art;
  wall(m.lime, [x, y + 4, z], [21, 8.4, 11], 3.4);
  wall(art.concrete, [x, y + .41, z], [21.31, 1.24, 11.29]);
  for (const side of sides) {
    const front = elevation(x, z + 5.5 * side, side > 0 ? 0 : Math.PI);
    beam([x, y + 10.72, z], front(0, y + 8.05, .8), 22.1, .32, rust);
    for (let u = -10.94; u < 11; u += .46)
      rod([x + u, y + 10.86, z], front(side * u, y + 8.19, .8), .087, copper);
    for (const u of [-8, -4, 0, 4, 8]) for (const h of [2.53, 6.32]) {
      wall(m.glass, front(u, y + h, .063), [1.6, 2.04, .16]);
      box(front(u, y + h, .16), [1.65, .087, .099], cream);
      box(front(u, y + h, .15), [.089, 2.11, .099], cream);
      box(front(u, y + h - 1.1, .16), [2, .19, .39], cream);
      for (const s of sides) box(front(u + s * 1.25, y + h, .16), [.74, 2.09, .18], sage);
    }
  }
  wall(m.brick, [x + 7.2, y + 10.1, z + .75], [1.25, 4.7, 1.19], 3.4);
  box([x + 7.2, y + 12.48, z + .75], [1.55, .16, 1.43], cream);
}

export function buildIronworks(GE, art, height, panel) {
  const { assets, finish } = art;
  const m = {
    brick: finish('kiln brick', { map: assets.brick, color: 0xc28262, bumpMap: assets.brick, bumpScale: .058, roughness: .91 }),
    lime: finish('limewash', { map: assets.plaster, color: 0xffda9c, roughness: .9 }),
    glass: finish('wired glass', { color: 0x33494d, roughness: .24, metalness: .38 }),
    rim: finish('blackened iron', { color: slate, roughness: .44, metalness: .54 }),
    tank: finish('oxide primer', { color: 0xcd6f43, map: assets.plaster, roughness: .58, metalness: .28 }),
  };
  timingGallery(art, m, panel);
  rollingMill(GE, art, m, -12, 58, 19.6, 5, panel);
  stack(art, m, -21, 34, 52);
  stack(art, m, -9, 34, 43);
  rollingMill(GE, art, m, 109, -72, 15, 4, panel);
  stack(art, m, 100, -49, 39);
  waterTower(GE, art, m, panel);
  cottage(art, m, 7, height(7, -228), -228);
  cottage(art, m, 29, height(29, -228), -224);
  windingHouse(GE, art, m, height, panel);
}
