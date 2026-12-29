import { random } from './math.js';
import { meridianCurbs } from './meridian-curbs.js';

const iron = 0x313c3a, cream = 0xe3d1ad, bronze = 0xa67a42, copper = 0x416f67;
const sides = [-1, 1], up = [0, 1, 0];

function furniture({ finish, model }) {
  const metal = finish('patinated iron', { color: iron, metalness: .52, roughness: .4 });
  const band = finish('gilt bands', { color: 0xc69956, metalness: .63, roughness: .34 });
  const glass = finish('opal lantern', { color: 0xffe7bb, emissive: 0xffd089, emissiveIntensity: .38 });
  const slat = finish('oiled timber', { color: 0x895434 });
  const lamp = model('avenue lamps', b => {
    b.turned(metal, [0, 0, 0], up, [[.338, 0], [.338, .22], [.281, .31], [.218, 1.17],
      [.257, 1.25], [.153, 1.39], [.087, 7.38], [.145, 7.47], [.119, 7.68], [0, 7.93]], 10);
    for (const [y, rad] of [[.33, .29], [1.23, .263], [5.67, .146], [7.48, .157]])
      b.cylinder(band, [0, y, 0], rad, .075, up, 10);
    b.pipe(metal, [[0, 5.74, 0], [0, 7.3, 1.42], [0, 7.3, 2.69], [0, 7.02, 2.69]], .082, .31, 6);
    b.cylinder(metal, [0, 7.3, .94], .052, 1.88, [0, 0, 1], 6);
    b.turned(metal, [0, 7.1, 2.69], up, [[0, -.276], [.52, -.276], [.52, -.21], [.163, -.075], [.103, .03]], 8);
    b.turned(glass, [0, 6.32, 2.69], up, [[.211, 0], [.43, .513]], 6);
    b.turned(metal, [0, 6.32, 2.69], up, [[0, -.24], [.086, -.091], [.26, -.042], [.257, .036]], 8);
    for (let i = 0; i < 6; i++) {
      const x = Math.sin(Math.PI * i / 3), z = Math.cos(Math.PI * i / 3);
      b.cylinder(metal, [.335 * x, 6.576, 2.69 + .335 * z], .026, .58, [x * .212, .514, z * .212], 5);
    }
  });
  const bench = model('park benches', b => {
    for (let i = 0; i < 4; i++) b.box(slat, [0, .469, .134 * i - .201], [2.104, .049, .119]);
    for (let i = 0; i < 3; i++) b.box(slat, [0, .612 + i * .153, -.217 - i * .032], [2.104, .12, .044]);
    for (const x of [-.821, .821]) {
      b.box(metal, [x, .054, 0], [.143, .108, .613]);
      b.cylinder(metal, [x, .259, 0], .064, .397, up, 6);
      b.box(metal, [x, .415, 0], [.081, .067, .582]);
      b.cylinder(metal, [x, .68, -.274], .04, .576, [0, 1, -.212], 6);
      b.pipe(metal, [[x, .429, .192], [x, .715, .192], [x, .715, -.25]], .035, .115, 6);
    }
  });
  return { lamp, bench };
}

function layby({ local, facing, m, atlas }, { x, y, z, dx, dz, side, length, cars, pitch }) {
  const p = facing([x, y, z], Math.atan2(side * dz, -side * dx)), end = length / 2;
  const b = local(p, 'street'), fine = local(p, 'joinery');
  b.quad(m.paving, p(-end, 0, 1.56), p(end, 0, 1.56), p(end, 0, -1.56), p(-end, 0, -1.56),
    0xa0988e, [0, 0, length / 3.1, 1], .82);
  b.box(p, 0, .051, 1.53, length, .12, .151, 0xb8ac94);
  for (let i = 0; i <= cars.length; i++) {
    const at = (i - cars.length / 2) * pitch;
    for (const edge of sides) fine.box(p, at, .004, edge * 1.1, .099, .009, .57, 0xf3e7d3);
  }
  for (const edge of sides) b.box(p, edge * (end - .084), .061, .72, .168, .14, 1.47, 0xb8ac94);
  if (cars[0].id % 3 === 0) return;
  const post = facing(p(end - .41, 0, .94), p.yaw + Math.PI / 2);
  b.beam(post(), post(0, 2.91), .047, iron);
  b.box(post, 0, 2.54, 0, .79, .8, .106, iron);
  for (const a of [post, facing(post(), post.yaw + Math.PI)])
    b.panel(m.shop, a, 0, 2.54, .062, .74, .75, 0xffffff, atlas.parking);
  fine.box(p, end - .41, .77, .94, .334, 1.54, .33, copper);
  fine.box(p, end - .41, 1.29, 1.114, .29, .41, .042, iron);
  fine.box(p, end - .41, 1.36, 1.144, .21, .11, .023, 0xb4c1b0);
}

function parkBorder({ local, facing, tree, m, atlas }, p, label, index) {
  const b = local(p, 'relief');
  b.shade(p, 8.3, 3.52);
  b.box(p, 0, .258, 0, 5.82, .51, 1.58, 0x9b8f78);
  b.box(p, 0, .52, 0, 5.98, .135, 1.73, cream);
  b.box(p, 0, .584, 0, 5.49, .06, 1.32, 0x483729);
  for (let i = -2; i <= 2; i++) {
    const h = .86 + .23 * Math.sin(index * 4.81 + i);
    tree(facing(p(i * 1.08, .53, .037), 0), h, .22 * h, .045, false);
  }
  if (index % 5 !== 1) return;
  for (const side of sides) {
    const x = side * 2.22;
    b.box(p, x, 1.69, -.47, .177, 2.17, .178, iron);
    b.box(p, x, 2.77, -.47, .21, .129, .215, bronze);
  }
  b.box(p, 0, 2.18, -.47, 5.36, 1.08, .147, copper);
  b.box(p, 0, 2.73, -.47, 5.61, .144, .42, bronze);
  b.panel(m.shop, p, 0, 2.18, -.385, 5.15, .87, 0xfff3c6, atlas.sign(label));
}

function lane(town, s, { clear, parkAt }, models, index) {
  const { local, m, atlas, facing, tree, stats } = town;
  const r = random(1979 + 1949 * index), { road, length, edge, dx, dz, at } = s;
  for (const side of sides) {
    const yaw = Math.atan2(side * dz, -side * dx);
    for (let i = 0, t = 14 + 6 * r(); t < length - 8; t += 23, i++) {
      const station = t + 3 * r();
      const trunk = clear(at(station, side * (edge + 3.34)), 1.42, s) ??
        clear(at(station, side * (edge + 5.83)), 1.42, s);
      if (trunk) {
        const p = facing(trunk, yaw), h = 10.4 + r() * 4.71, b = local(p, 'street');
        tree(p, h, h * (.49 + r() * .093), .221 + r() * .107, i % 4 !== 0);
        local(p, 'joinery').shade(p, 4.53, 4.53);
        b.box(p, 0, .013, 0, 2.18, .044, 2.18, 0x493b2e);
        for (const sign of sides) {
          b.box(p, 0, .059, sign * 1.121, 2.386, .153, .158, 0x948a76);
          b.box(p, sign * 1.121, .059, 0, .158, .153, 2.089, 0x948a76);
        }
        const bank = at(t - 5, side * (edge + 3.4)), park = parkAt(bank);
        if (park && clear(bank, 3.18, s)) parkBorder(town, facing(bank, yaw), park.name, i);
      }
      const foot = clear(at(t + 10, side * (edge + .762)), .495, s) ??
        clear(at(t + 10, side * (edge + 5.85)), .495, s);
      if (!foot) continue;
      const p = facing(foot, yaw);
      if (i % 2) {
        const b = local(p, 'street');
        b.model(models.lamp, p);
        local(p, 'joinery').shade(p, 1.62, 1.62);
        stats.streetlamps++;
        if ((i + index) % 4 < 2) {
          const flag = facing(foot, Math.atan2(-dx, -dz));
          for (const y of [3.48, 5.45]) b.box(flag, -.8 * side, y, 0, 1.79, .069, .061, bronze);
          b.panel(m.shop, flag, -.864 * side, 4.465, .024, 1.29, 1.97, 0xf6ddc0, atlas.pennant);
          b.panel(m.shop, facing(foot, flag.yaw + Math.PI), .864 * side, 4.465, .024,
            1.29, 1.97, 0xf6ddc0, atlas.pennant);
        }
      } else {
        const spot = clear(at(t + 10, side * (edge + 1.98)), 1.41, s) ??
          clear(at(t + 10, side * (edge + 5.85)), 1.41, s);
        if (spot) {
          const seat = facing(spot, yaw), b = local(seat, 'joinery');
          b.model(models.bench, seat);
          b.shade(seat, 3.58, 1.46);
          const bin = clear(at(t + 12, side * (edge + 1.98)), .54, s);
          if (bin) {
            const q = facing(bin, yaw);
            b.beam(q(), q(0, .82), .255, copper);
            b.beam(q(0, .75), q(0, .81), .29, bronze);
            b.beam(q(0, .817), q(0, .827), .21, iron);
            b.shade(q, 1.13, 1.13);
          }
        }
      }
      if (road.sidewalkWidth > .9) {
        const drain = at(t + 10, side * (road.width / 2 + .35));
        drain[1] += road.sidewalkHeight;
        const g = facing(drain, yaw), b = local(g, 'joinery');
        b.box(g, 0, .003, 0, 1.02, .013, .462, 0x403e37);
        b.box(g, 0, .013, 0, .953, .01, .39, 0x141717);
        for (let j = -6; j <= 6; j++) b.box(g, j * .071, .019, 0, .03, .013, .38, 0x585755);
      }
    }
  }
}

function signs(town, roads, clear) {
  const { local, atlas, facing, m } = town;
  for (const [i, a] of roads.entries()) for (const b of roads.slice(i + 1)) {
    const det = a.dx * b.dz - a.dz * b.dx;
    if (Math.abs(det) < .98) continue;
    const x = b.x - a.x, z = b.z - a.z;
    const ta = (x * b.dz - z * b.dx) / det, tb = (x * a.dz - z * a.dx) / det;
    if (ta < 0 || ta > a.length || tb < 0 || tb > b.length) continue;
    for (const side of sides) {
      const position = clear(a.at(ta + side * (b.edge + 2.03), side * (a.edge + 2.03)), .445, a, b);
      if (!position) continue;
      const pole = facing(position, 0), batch = local(pole, 'street');
      batch.beam(position, pole(0, 4.01), .077, iron);
      batch.beam(position, pole(0, .48), .162, iron);
      for (const [k, s] of [a, b].entries()) {
        const y = 3.59 - k * .637;
        const p = facing(position, Math.atan2(-s.dz, s.dx));
        batch.box(p, 0, y, 0, 3.66, .606, .133, iron);
        for (const turn of [0, Math.PI]) {
          const face = facing(position, p.yaw + turn);
          batch.panel(m.shop, face, 0, y, .075, 3.6, .562, 0xffffff, atlas.sign(s.road.name));
        }
      }
    }
  }
}

function gardens({ tree, facing, local }, world, clear) {
  const r = random(7501), undergrowth = random(2381);
  for (const a of world.areas) {
    const park = a.kind === 'park';
    if (!park && a.id !== 'civic-plaza') continue;
    const xs = a.points.map(p => p.x), zs = a.points.map(p => p.z);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    for (let x = x0 + 14; x < x1 - 8; x += 18) for (let z = z0 + 14; z < z1 - 8; z += 18) {
      if (park ? r() < .24 : x > x0 + 22 && x < x1 - 22) continue;
      const at = clear([x + 10 * r() - 5, 0, -(z + 10 * r() - 5)], 3.54);
      if (!at) continue;
      const h = 8 + r() * 12;
      const p = facing(at, 0);
      tree(p, h, h * (.39 + .18 * r()), .204 + r() * .158, r() < .56);
      if (!park || undergrowth() < .48) continue;
      local(p, 'relief').shade(p, 10, 7.8);
      for (let i = 0; i < 3; i++) {
        const a = i * 2.09 + undergrowth(), size = 1.3 + 1.8 * undergrowth();
        const q = facing(p(1.76 * Math.sin(a), -.04, 1.76 * Math.cos(a)), 0);
        tree(q, size, .237 * size, size * .028, false);
      }
    }
  }
}

function landmark({ core: b, m, atlas, facing }, item) {
  const { width: w, depth: d, height: h, style } = item;
  const p = facing([item.centerX, item.baseY, -item.centerZ], -item.yaw);
  const bridge = style === 'bridge-tower', crane = style === 'crane', clock = style === 'clocktower';
  const primary = crane ? 0xd49038 : bridge ? 0x994831 : 0xbaac94;
  b.box(p, 0, h / 2, 0, w, h, d, primary);
  b.box(p, 0, 1.28, 0, w + .16, 2.56, d + .16, 0x7a756a);
  for (let i = 0; i < 4; i++) {
    const yaw = p.yaw + i * Math.PI / 2;
    const span = i % 2 ? d : w, edge = (i % 2 ? w : d) / 2;
    const f = facing([p.x + Math.sin(yaw) * edge, p.y, p.z + Math.cos(yaw) * edge], yaw);
    b.panel(m.masonry, f, 0, h / 2, .013, span, h, primary, undefined, .54);
    for (const side of sides) b.box(f, side * (span / 2 - .3), h / 2, .097, .62, h, .317,
      bridge || crane ? primary : cream);
    if (bridge || crane) {
      b.panel(m.paint, f, 0, h / 2, .026, span - 1.18, h - 2.13, bridge ? 0x65382e : 0x423f36);
      for (let j = 0; j < 8; j++) {
        const x = (j % 2 ? 1 : -1) * (span / 2 - .33);
        b.beam(f(x, j * h / 8, .082), f(-x, (j + 1) * h / 8, .082), .208, primary);
        b.box(f, 0, j * h / 8, .094, span, .242, .36, primary);
      }
    } else if (clock) {
      b.box(f, 0, h - 4.5, .37, span + .93, 7, 1.36, 0x39514b);
      b.panel(m.shop, f, 0, h - 4.5, 1.061, 6.56, 6.56, cream, atlas.clock);
      b.box(f, 0, h - 8.36, .54, span + 2.45, .654, 1.53, cream);
      for (let k = 0; k < 3; k++)
        b.panel(m.pane, f, 0, 5 + k * 7.2, .059, 2.344, 4.53, 0xaea99d, atlas.pane(k));
    } else if (style === 'pavilion') {
      b.panel(m.glass, f, 0, h / 2, .042, span - .95, h - 2, 0x968775, [0, 0, 1, .34]);
      for (let j = 1; j < 6; j++) b.box(f, span * (j / 6 - .5), h / 2, .14, .44, h, .487, cream);
    }
  }
  // A pier's given height ends just under the sloping apron. Its coping
  // must finish there too, not emerge through the asphalt as a speed bump.
  b.box(p, 0, style === 'bridge-pier' ? h - .302 : h, 0, w + .919, .603, d + .919, bridge ? primary : cream);
  if (clock || style === 'pavilion') {
    for (let i = 0; i < 4; i++) {
      const s = 1.23 - i * .21;
      b.box(p, 0, h + .79 + i * 1.057, 0, w * s, 1.1, d * s, copper);
    }
    b.beam(p(0, h + 4, 0), p(0, h + 8, 0), .119, bronze);
  } else if (crane) {
    b.box(p, 0, h, 5, 2.1, 1.8, 66, primary);
    b.box(p, 0, h + 3.13, -19, 4.84, 5.26, 5.67, 0x636768);
    b.beam(p(0, h, 0), p(0, h + 9, 0), .35, primary);
    for (const end of [-26, 37]) b.beam(p(0, h + 9, 0), p(0, h, end), .142, iron);
    b.beam(p(0, h, 29), p(0, h - 25, 29), .105, iron);
    b.box(p, 0, h - 25.6, 29, 1.55, 1.52, 1.492, primary);
  }
}

function suspension({ core: b, facing, m }, world) {
  const towers = world.structures.filter(s => s.style === 'bridge-tower');
  const road = world.roads.find(r => r.bridge);
  if (towers.length < 4 || !road) return;
  const xs = towers.map(s => s.centerX), zs = towers.map(s => -s.centerZ);
  const l = Math.min(...xs), r = Math.max(...xs), start = Math.min(...zs), end = Math.max(...zs);
  const top = Math.min(...towers.map(s => s.baseY + s.height)) - 2;
  const deck = Math.max(...road.points.map(p => p.y)), red = 0xa04c32;
  for (const x of [l, r]) {
    const p = facing([x, top, (start + end) / 2], 0);
    b.box(p, 0, 0, 0, 3.41, 2.32, end - start, red);
    b.box(p, 0, -5, 0, 2.66, 1.2, end - start, red);
    for (let i = 0; i < 8; i++) {
      const v = (end - start) / 8, y = i % 2 ? -.94 : -4.7;
      b.beam(p(0, y, v * (i - 4)), p(0, -5.64 - y, v * (i - 3)), .369, red);
    }
  }
  const height = (x) => {
    let i = 1;
    while (i < road.points.length - 1 && road.points[i].x < x) i++;
    const a = road.points[i - 1], c = road.points[i];
    return a.y + (x - a.x) / (c.x - a.x) * (c.y - a.y);
  };
  for (const z of [start, end]) {
    const edge = (start + end) / 2 + (z === start ? -1 : 1) * (road.width / 2 + .24);
    let last;
    for (let i = 0; i <= 32; i++) {
      const x = l + i * (r - l) / 32, y = deck + 5 + (top - deck - 5) * (i / 16 - 1) ** 2;
      if (last) b.beam(last, [x, y, z], .226, red);
      b.beam([x, height(x), edge], [x, y, z], .079, iron);
      last = [x, y, z];
    }
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1], c = road.points[i];
      if (Math.max(a.y, c.y) < 1) continue;
      for (const h of [.16, 1.17]) b.beam([a.x, a.y + h, edge], [c.x, c.y + h, edge], .137, iron);
      const n = Math.ceil((c.x - a.x) / 4);
      for (let j = 0; j <= n; j++) {
        const x = a.x + j / n * (c.x - a.x), y = height(x);
        b.beam([x, y - .3, edge], [x, y + 1.21, edge], .119, red);
      }
      const p = [a.x, a.y, edge], q = [c.x, c.y, edge];
      const floor = [a.x, a.y - 1.31, edge], beam = [c.x, c.y - 1.31, edge];
      if (z === end) b.quad(m.masonry, floor, beam, q, p, 0x8c8579);
      else b.quad(m.masonry, beam, floor, p, q, 0x8c8579);
    }
  }
}

export function dressStreets(town, world) {
  const curbs = meridianCurbs(world), { ground, clear, rows } = curbs, models = furniture(town);
  for (const row of rows) layby(town, row);
  ground.forEach((s, i) => lane(town, s, curbs, models, i));
  signs(town, ground, clear);
  gardens(town, world, clear);
  for (const item of world.structures) landmark(town, item);
  suspension(town, world);
}
