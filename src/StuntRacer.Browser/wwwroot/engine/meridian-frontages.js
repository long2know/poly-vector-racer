import { random } from './math.js';
import { cut, tenants } from './meridian-atlas.js';

const cream = 0xe7d8b9, stone = 0xb6a58e, bronze = 0x393832, brass = 0xad8452, iron = 0x273033;
const washes = [0xffdbb5, 0xbad7dd, 0xfab8a1, 0xfff9eb, 0xc8d4bb, 0xd0b9c3, 0xecdabf, 0xc8bab1];
const frames = [0x34483d, 0x463733, 0x2b424b];
const sides = [-1, 1];
const streetCut = (x, y, w, h) => cut(x, y, w, h, 1536, 960);

// Three intact rows in each of the shared Borgo swatches. Cut through the
// actual first-floor casements, so the side returns meet the painted lintels.
const courses = [
  { l: 7, r: 505, end: 525, head: 405, sill: 503, sash: 39, centres: [72, 199, 326, 446], pitch: 16 },
  { l: 1032, r: 1529, end: 443, head: 324, sill: 403, sash: 27,
    centres: [1098, 1186, 1285, 1358, 1428, 1504], pitch: 21 },
  { l: 520, r: 1016, end: 416, head: 299, sill: 380, sash: 70, centres: [633, 849], pitch: 11 },
];

function balcony({ m }, batch, p, x, y, w, seed) {
  const width = w + .42;
  batch.box(p, x, y - .073, .39, width + .19, .164, .93, cream);
  batch.box(p, x, y + .89, .778, width + .04, .055, .057, iron);
  batch.box(p, x, y + .13, .778, width, .04, .042, iron);
  for (const side of sides) {
    batch.box(p, x + side * width / 2, y + .89, .39, .05, .055, .81, iron);
    batch.box(p, x + side * width / 2, y + .45, .44, .035, .89, .042, iron);
  }
  for (let i = 0; i <= 8; i++)
    batch.box(p, x + (i / 8 - .5) * width, y + .45, .778, .033, .9, .03, iron);
  if (seed % 3 === 0) return;
  batch.box(p, x, y + .74, .91, 1.03, .23, .22, 0xb75738);
  batch.box(p, x, y + .835, .92, 1.08, .056, .26, 0xd68253);
  for (let i = 0; i < 20; i++) {
    const u = x + .051 * (i - 9.5), v = y + .84, s = .14 * Math.sin(i * 5 + seed);
    const h = v + .17 + .12 * Math.cos(i * 3.67) - (i % 7 ? 0 : .55);
    batch.quad(m.paint, p(u - .036, v, 1.03), p(u + .036, v, 1.03),
      p(u + s + .071, h, 1.13), p(u + s - .071, h, 1.13),
      i % 5 === 1 ? 0xee5147 : i % 3 ? 0x546e31 : 0x344c2a);
  }
}

function apartments(town, p, width, base, height, seed) {
  const { core, m, atlas, local, stats } = town;
  const relief = local(p, 'relief'), fine = local(p, 'joinery');
  const levels = Math.max(1, Math.round((height - base) / 12.7)), rise = (height - base) / levels;
  const r = random(seed);
  const spans = Array.from({ length: Math.max(1, Math.round(width / 16)) },
    () => courses[Math.floor(r() * courses.length)]);
  const scale = width / spans.reduce((sum, s) => sum + s.pitch, 0);
  let start = -width / 2;
  for (const [i, s] of spans.entries()) {
    const w = s.pitch * scale, sx = w / (s.r - s.l), sy = rise / (s.end - 9);
    const hue = washes[Math.floor(r() * washes.length)];
    const u = pixel => start + (pixel - s.l) * sx;
    const y = pixel => base + (s.end - pixel) * sy;
    function patch(a, b, top, bottom) {
      core.panel(m.front, p, u((a + b) / 2), y((top + bottom) / 2), 0,
        (b - a) * sx, (bottom - top) * sy, hue, streetCut(a, top, b - a, bottom - top));
    }
    patch(s.l, s.r, 9, s.head);
    patch(s.l, s.r, s.sill, s.end);
    let previous = s.l;
    for (const [k, cx] of s.centres.entries()) {
      const l = cx - s.sash / 2, r = cx + s.sash / 2;
      patch(previous, l, s.head, s.sill);
      previous = r;
      const id = seed + i * 17 + k * 5, x = u(cx), h = y(s.head) - y(s.sill), bottom = y(s.sill);
      const opening = s.sash * sx, mid = bottom + h / 2;
      core.panel(m.pane, p, x, mid, -.224, opening, h, 0xfcf7eb, atlas.pane(id % 6));
      for (const side of sides) {
        const edge = x + side * (opening / 2 + .057);
        relief.box(p, edge, mid, -.074, .124, h + .04, .323, stone);
        if (id % 6 === 1) {
          const a = edge + side * .248;
          fine.box(p, a, mid, .086, .422, h, .089, frames[(seed + i) % frames.length]);
          for (let row = 1; row < 15; row++)
            fine.box(p, a, bottom + row * h / 15, .142, .36, .039, .037, 0x52624d);
        }
      }
      relief.box(p, x, bottom - .054, .022, opening + .44, .128, .55, cream);
      relief.box(p, x, bottom + h + .055, -.02, opening + .38, .131, .433, cream);
      fine.box(p, x, mid, -.186, .053, h, .091, bronze);
      fine.box(p, x, bottom + .745 * h, -.193, opening, .059, .074, bronze);
      if (id % 4 === 0) balcony(town, fine, p, x, bottom, opening, id);
      stats.casements++;
    }
    patch(previous, s.r, s.head, s.sill);
    for (let j = 1; j < levels; j++) {
      core.panel(m.front, p, start + w / 2, base + (j + .5) * rise, 0, w, rise,
        hue, streetCut(s.l, 9, s.r - s.l, s.end - 9));
      relief.box(p, start + w / 2, base + j * rise, .12, w, .19, .34, cream);
    }
    core.box(p, start + .16, (height + base) / 2, .076, .37, height - base, .27, cream);
    relief.beam(p(start + .42, .078, .158), p(start + .42, height - .26, .158), .064, bronze);
    start += w;
  }
}

function offices({ core, local, m, stats }, p, width, base, height, style, seed, finish) {
  const glass = style === 'glass-blue', brick = style === 'brick-warehouse', civic = style === 'civic';
  const mat = brick ? m.brick : glass ? m.plaster : m.masonry;
  const wall = brick ? 0xb17356 : civic ? 0xe2d7c0 : glass
    ? [0x63838b, 0x5a7074, 0x947a64, 0x475660][finish] : [0xd4b98c, 0xc6beb0, 0xb48773, 0xe2d3bc][finish];
  const seam = glass ? [0x344c53, 0x2c4541, 0x53453a, 0x293340][finish] : brick ? 0x794838 : 0x96846a;
  const pitch = glass ? 3.06 + finish * .21 : brick ? 5.24 : 4.2;
  const columns = Math.max(1, Math.round(width / pitch)), w = width / columns;
  const floors = Math.max(1, Math.round((height - base) / (brick ? 4.8 : 4.03))), h = (height - base) / floors;
  const relief = local(p, 'relief');
  const u = seed % 6 / 6, v = seed % 5 / 6;
  core.panel(m.glass, p, 0, (base + height) / 2, -.33, width, height - base,
    glass ? [0xc4e4ec, 0xb2e0cc, 0xffd4ad, 0xa4afc3][finish] : brick ? 0xb0ada6 : 0xc6c2ae,
    [u, v, u + columns / 6, v + floors / 6], .52);
  for (let i = 0; i <= columns; i++) {
    const end = i === 0 || i === columns;
    const major = end || i % (glass ? 3 + finish : 5) === 0;
    const span = end ? .69 : glass ? major ? .46 : .132 : brick ? 1.26 : major ? 1.53 : .85;
    const x = end ? (i === 0 ? -1 : 1) * (width - span) / 2 : i * w - width / 2;
    const depth = major ? .56 : .39, mid = (base + height) / 2;
    relief.box(p, x, mid, depth / 2 - .345, span, height - base, depth, seam);
    core.panel(mat, p, x, mid, depth - .339, span, height - base, wall);
    if (major) {
      relief.box(p, x, mid, .238, span * .65, height - base, .088, glass ? 0xb6bebb : cream);
      relief.box(p, x, height - .42, .272, span + .15, .21, .245, cream);
    }
    if (i < columns) relief.box(p, (i + .5) * w - width / 2, mid, -.256, .077, height - base, .165, iron);
  }
  for (let row = 0; row < floors; row++) {
    const y = base + (row + 1) * h, band = h * (glass ? .14 + finish * .039 : brick ? .41 : .321);
    const strong = row % 4 === 2;
    relief.box(p, 0, y - band / 2, -.211, width, band, .286, seam);
    core.panel(mat, p, 0, y - band / 2, -.058, width, band, glass ? seam : wall);
    relief.box(p, 0, y - band, -.023, width, strong ? .16 : .094, strong ? .71 : .351,
      glass ? 0x90a4a9 : cream);
  }
  stats.casements += columns * floors;
}

function canopy({ m, atlas }, batch, p, x, y, w, id) {
  const reach = 1.46 + id % 3 * .225, a = x - w / 2, b = x + w / 2;
  const uv = atlas.awning(id % 8);
  batch.quad(m.shop, p(a, y - .64, reach), p(b, y - .64, reach), p(b, y, .044), p(a, y, .044),
    0xffffff, uv);
  batch.quad(m.shop, p(a, y - .88, reach), p(b, y - .88, reach), p(b, y - .64, reach),
    p(a, y - .64, reach), 0xffffff, [uv[0], uv[1], uv[2], uv[1] + .016]);
  for (const u of [a + .065, b - .065])
    batch.beam(p(u, y - 1.08, .027), p(u, y - .658, reach), .027, bronze);
}

function terrace({ facing, local, m, atlas, tree }, facade, x, id) {
  const p = facing(facade(x, .014, 4.9), facade.yaw + .13 * (id % 5 - 2));
  const b = local(p, 'relief'), fine = local(p, 'joinery');
  const tile = atlas.awning(4 + id % 4), wood = id % 2 ? 0x944b32 : 0x785133;
  const point = (angle, r, h) => p(r * Math.sin(angle), h, r * Math.cos(angle));
  b.beam(p(), p(0, 3.34), .049, bronze);
  b.beam(p(0, .71), p(0, .789), .549, cream);
  b.shade(p, 3.85, 2.28);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, c = a + Math.PI / 4;
    const tint = i % 2 || id % 3 === 0 ? 0xffffff : 0xeed0a7;
    b.quad(m.shop, point(a, 1.96, 2.63), point(c, 1.96, 2.63),
      point(c, .037, 3.28), point(a, .037, 3.28), tint, tile);
    b.quad(m.shop, point(a, 1.96, 2.43), point(c, 1.96, 2.43),
      point(c, 1.96, 2.63), point(a, 1.96, 2.63), tint, tile);
    fine.beam(point(a, 1.96, 2.61), p(0, 3.234), .015, wood);
  }
  for (const side of sides) {
    const q = facing(p(side * .89, 0, -.08), p.yaw - side * 1.34);
    fine.box(q, 0, .46, 0, .47, .068, .446, wood);
    fine.box(q, 0, .796, -.215, .47, .166, .052, wood);
    for (const e of sides) {
      fine.box(q, e * .19, .436, -.204, .041, .872, .047, iron);
      fine.box(q, e * .19, .227, .166, .041, .453, .047, iron);
    }
    const pot = facing(facade(x + side * 2.1, .014, 1.29), facade.yaw);
    b.beam(pot(), pot(0, .64), .356, 0x9d5237);
    b.beam(pot(0, .52), pot(0, .664), .408, 0xbb7452);
    tree(facing(pot(0, .59), 0), 1.13, .29, .047, false);
  }
}

function arcade(town, p, width, base, building, seed, depth) {
  const { core, atlas, m, local, stats } = town;
  const { name, style } = building;
  const works = style === 'brick-warehouse' || style === 'industrial';
  const garden = style === 'terracotta', civic = style === 'civic';
  const count = Math.max(1, Math.round(width / (works ? 7.45 : garden ? 5.47 : 6.5)));
  const edge = .62, w = (width - edge * 2) / count, pier = works ? 1.58 : garden ? 1.02 : .9;
  const top = base - (works ? 1.48 : 1.24), low = .102, opening = w - pier;
  const mid = (top + low) / 2, h = top - low;
  const wall = works ? 0x985a44 : garden ? [0xd1bca1, 0x9a7760, 0xb3aaa0][seed % 3] : 0xcfc7b6;
  const skin = works ? m.brick : m.masonry;
  const relief = local(p, 'relief'), fine = local(p, 'joinery');
  core.panel(skin, p, 0, (base + top) / 2, 0, width, base - top, wall, undefined, .78);
  core.box(p, 0, top + .071, -.276, width, .144, .705, stone);
  core.box(p, 0, base, .057, width + .5, .286, .878, works ? stone : cream);
  relief.box(p, 0, base - .197, .092, width + .54, .116, .58, stone);
  relief.box(p, 0, base + .17, .181, width + .54, .084, .81, cream);
  core.box(p, 0, .041, -.133, width, .181, .995, 0x776f65);
  for (let i = 0; i <= count; i++) {
    const span = i === 0 || i === count ? edge + pier / 2 : pier;
    const x = i === 0 ? (span - width) / 2 : i === count ? (width - span) / 2 : edge + w * i - width / 2;
    relief.box(p, x, top / 2, -.31, span, top, .622, 0x938472);
    core.panel(skin, p, x, top / 2, .012, span, top, wall, undefined, .6);
    relief.box(p, x, .265, .024, span + .103, .537, .236, stone);
    relief.box(p, x, top - .118, .112, span + .184, .247, .33, cream);
    if (civic) {
      relief.beam(p(x, .4, .035), p(x, top - .15, .035), .362, 0xe1d3b7);
      relief.box(p, x, top - .19, .097, 1.024, .33, .856, cream);
    }
    if (i === count) continue;
    const u = (i + .5 - count / 2) * w, id = seed + 7 * i;
    const entrance = i === Math.floor(count / 2);
    const cafe = !works && !civic && depth >= 13 && count > 8 && (i === 1 + seed % 3 || i === count - 3);
    const portal = garden && (entrance || (!cafe && id % 5 === 0));
    const lobby = civic || (!garden && !works && !cafe && (entrance || id % 4 < 2));
    const shutter = works && !entrance && i % 3 !== 1;
    const tenant = cafe ? id % 3 * 5 : id % tenants.length;
    const kind = shutter ? 7 : portal ? 6 : lobby || works ? 5 : tenant % 5;
    core.panel(m.shop, p, u, mid, -.584, opening, h, id % 3 ? 0xfff8ed : 0xc0d6d6, atlas.shop(kind));
    if (!shutter && !portal) {
      const door = u + (id % 2 ? 1 : -1) * (opening / 2 - .625);
      const cut = u + (id % 2 ? 1 : -1) * (opening / 2 - 1.24);
      relief.panel(m.reflection, p, u, mid, -.167, opening, h, 0xc9e1ee,
        streetCut((id % 3) * 512 + 18, 47, 446, 385));
      relief.box(p, cut, mid, -.124, .116, h, .217, bronze);
      relief.box(p, u, top - .689, -.103, opening, .096, .222, bronze);
      relief.box(p, u, .23, -.101, opening, .39, .224, bronze);
      fine.box(p, door, .292, -.004, 1.13, .286, .071, brass);
      fine.box(p, (cut + door) / 2, 1.36, .043, .042, .563, .061, brass);
      fine.box(p, u, mid, -.087, .068, h, .158, iron);
    } else if (portal) {
      relief.box(p, u, mid, -.493, .077, h, .186, bronze);
      for (const side of sides) fine.beam(p(u + side * .15, 1, -.386), p(u + side * .15, 1.46, -.386), .039, brass);
    }
    if (entrance || (!lobby && !shutter && !portal)) {
      const label = entrance ? name : tenants[tenant], span = opening * (entrance ? 1.017 : .9);
      const y = top + (base - top) * .5, big = entrance && !garden;
      const d = big ? 2.41 : .166;
      relief.box(p, u, y, .052, span + .08, .737, .24, bronze);
      if (big) {
        relief.box(p, u, top + .107, 1.2, w + 1.34, .238, 2.5, 0x3b544f);
        relief.box(p, u, y, 2.286, span + .156, .75, .24, bronze);
        for (const side of sides)
          relief.beam(p(u + side * w * .47, base + .212, .147), p(u + side * w * .47, top + .08, d), .036, bronze);
      }
      relief.panel(m.shop, p, u, y, d + .017, span, .664, 0xfff8ed, atlas.sign(label));
      if (!big && (id % 3 || entrance || cafe)) canopy(town, relief, p, u, top - .044, opening + .31, id);
      if (cafe) {
        terrace(town, p, u, id);
        const blade = town.facing(p(u + w / 2, y, 1.59), p.yaw + Math.PI / 2);
        relief.box(blade, 0, 0, 0, 3.18, .635, .138, bronze);
        for (const face of [blade, town.facing(blade(), blade.yaw + Math.PI)])
          relief.panel(m.shop, face, 0, 0, .076, 3.13, .565, 0xfff2dd, atlas.sign(label));
      }
    }
    stats.shopfronts++;
  }
}

// End the setts at the back of Racer's sidewalk, or halfway across the
// service alley. The four corner mitres share these exact lot boundaries.
function setback(world, p) {
  const dot = point => (point.x - p.x) * p.s - (point.z + p.z) * p.c;
  const side = point => (point.x - p.x) * p.c + (point.z + p.z) * p.s;
  for (const road of world.roads) {
    if (road.bridge) continue;
    const a = road.points[0], b = road.points.at(-1);
    if (Math.abs(dot(a) - dot(b)) > .02 || side(a) * side(b) > 0) continue;
    const gap = dot(a) - road.width / 2 - road.sidewalkWidth;
    if (gap > 0 && gap < 24) return gap;
  }
  for (const b of world.buildings) {
    const centre = { x: b.centerX, z: b.centerZ };
    const c = Math.abs(Math.cos(p.yaw + b.yaw)), s = Math.abs(Math.sin(p.yaw + b.yaw));
    if (Math.abs(side(centre)) > (c * b.width + s * b.depth) / 2) continue;
    const gap = dot(centre) - (s * b.width + c * b.depth) / 2;
    if (gap > 0 && gap < 24) return gap / 2;
  }
  return 6.8;
}

function apron({ core, m }, { p, width, depth }, left, right) {
  const l = -width / 2, r = width / 2, y = .014;
  const strip = (a, b, tint, shade) => {
    const near = Math.max(0, a / depth), far = b / depth;
    core.quad(m.paving, p(l - left * far, y, b), p(r + right * far, y, b),
      p(r + right * near, y, a), p(l - left * near, y, a),
      tint, [l / 3.2, -b / 3.2, r / 3.2, -a / 3.2], shade);
  };
  const kerb = Math.min(depth * .5, 1.02);
  strip(-.65, .82 * kerb, 0x998c82, 1.95);
  strip(.82 * kerb, kerb, 0xd2c5b4, 1);
  strip(kerb, depth, 0xe6dccf, .85);
}

function roof({ core }, body, building, r) {
  const { width, height, depth, style } = building;
  core.box(body, 0, height - .18, 0, width + .72, .381, depth + .72, cream);
  core.box(body, 0, height + .114, 0, width + .31, .212, depth + .31,
    style === 'terracotta' ? 0x88503b : 0x4e5755);
  core.box(body, width * .128, height + 1.433, 0, width * .41, 2.76, depth * .31, 0xa59986);
  core.box(body, width * .128, height + 2.863, 0, width * .42, .174, depth * .322, iron);
  for (let i = 0; i < 4; i++) {
    const x = width * (r() - .5) * .76, z = (i % 2 ? 1 : -1) * depth * .42;
    const h = 1.41 + r() * 2.32;
    core.box(body, x, height + h / 2, z, 1.51, h, 1.08, stone);
    core.box(body, x, height + h, z, 1.69, .261, 1.26, bronze);
  }
  if (height > 75) {
    core.beam(body(0, height, 0), body(0, height + 12, 0), .183, iron);
    core.beam(body(0, height + 12, 0), body(0, height + 12.41, 0), .213, 0xd24731);
  }
}

export function buildFrontages(town, world) {
  const { facing, core } = town;
  for (const b of world.buildings) {
    const body = facing([b.centerX, b.baseY, -b.centerZ], -b.yaw);
    const r = random(Math.round(b.centerX * 8711 + b.centerZ * 337));
    const finish = Math.abs(Math.floor(b.centerX * .183 + b.centerZ * .317)) % 4;
    const base = Math.min(b.height * .51, b.style === 'terracotta' ? 4.94 : 5.87);
    core.box(body, 0, b.height / 2, 0, b.width - 1.34, b.height, b.depth - 1.34, 0x3d3935);
    roof(town, body, b, r);
    const lot = [];
    for (let i = 0; i < 4; i++) {
      const width = i % 2 ? b.depth : b.width, depth = i % 2 ? b.width : b.depth;
      const angle = i * Math.PI / 2;
      const p = facing(body(Math.sin(angle) * depth / 2, 0, Math.cos(angle) * depth / 2), body.yaw + angle);
      const seed = Math.floor(r() * 9401);
      if (b.style === 'terracotta') apartments(town, p, width, base, b.height, seed);
      else offices(town, p, width, base, b.height, b.style, seed, finish);
      const setbackDepth = b.style === 'civic' || b.style === 'industrial' ? 0 : setback(world, p);
      arcade(town, p, width, base, b, seed, setbackDepth);
      if (setbackDepth) lot.push({ p, width, depth: setbackDepth });
    }
    lot.forEach((face, i) => apron(town, face, lot[(i + 3) % 4].depth, lot[(i + 1) % 4].depth));
  }
}
