import { clamp, lerp3, mix } from './math.js';
import { triangulate } from './triangulate.js';
import { applyBuildingFinish } from './mapped-elevations.js';
import { facadeSheet } from './racer-outdoor-surfaces.js';

const { abs, atan2, cos, hypot, max, min, PI, round, sin } = Math;
const sides = [-1, 1];
const ivory = 0xe8e2cf, slate = 0x2c3b45, zinc = 0x95a2a6, orange = 0xe35d2d;
const xyz = ({ x, y, z }) => [x, y, z];
const midpoint = (a, b) => lerp3(a, b, .5);
const distance = (a, b) => hypot(a[0] - b[0], a[2] - b[2]);
const raised = ([x, y, z], dy) => [x, y + dy, z];

// Keep full precision in the native X/Z plane through site fitting, then
// reflect once on emission. Each sheet has one draw, not one per building.
function sheet(GE, material, course) {
  const position = [], color = [], uv = [], index = [], courses = [];
  const brush = new GE.Color(), alpha = material.transparent;
  return {
    point(x, y, z, r, g, b, opacity = 1, data) {
      uv.push(x / 33, z / 33);
      color.push(r, g, b, opacity);
      if (data) courses.push(...data);
      return position.push(x, y, -z) / 3 - 1;
    },
    triangle(a, b, c) { index.push(a, b, c); },
    face(points, tint, style = 0, firstFloor = 0) {
      const start = position.length / 3, [a, b] = points;
      const dx = b[0] - a[0], dz = b[2] - a[2], span = hypot(dx, dz) || 1;
      const bottom = min(...points.map(p => p[1])), top = max(...points.map(p => p[1]));
      const floors = max(1, round((top - bottom) / 3.7)) / (top - bottom || 1);
      const { r, g, b: blue } = brush.set(tint);
      for (const [i, [x, y, z]] of points.entries()) {
        position.push(x, y, -z);
        color.push(r, g, blue);
        if (alpha) color.push(style[i]);
        if (course === 'wall') {
          const u = ((x - a[0]) * dx + (z - a[2]) * dz) / (span * span);
          uv.push(u * max(1, round(span / 3.1)) / 8, (y - bottom) / 30);
          courses.push(style, firstFloor + (y - bottom) * floors, top - y);
        } else {
          if (course === 'roof') courses.push(x, z, style);
          if (course === 'deck') {
            if (style) {
              const a = x - style.centerX, b = z - style.centerZ, c = cos(style.heading), s = sin(style.heading);
              courses.push(a * c - b * s, a * s + b * c, 1);
            } else courses.push(0, 0, 0);
          }
          if (top - bottom > span * .4) uv.push(abs(dx) > abs(dz) ? x : z, y);
          else uv.push(x, z);
        }
        if (i > 1) index.push(start, start + i - 1, start + i);
      }
    },
    build() {
      if (!index.length) return;
      const g = new GE.BufferGeometry();
      g.setAttribute('position', new GE.Float32BufferAttribute(position, 3));
      g.setAttribute('uv', new GE.Float32BufferAttribute(uv, 2));
      g.setAttribute('color', new GE.Float32BufferAttribute(color, alpha ? 4 : 3));
      if (courses.length) g.setAttribute('courseData', new GE.Float32BufferAttribute(courses, 3));
      g.setIndex(index);
      g.computeVertexNormals();
      return new GE.Mesh(g, material);
    },
  };
}

function fittings(GE, cube, material) {
  const items = [], size = new GE.Vector3(), ink = new GE.Color(), tilt = new GE.Matrix4();
  function box(x, y, z, w, h, d, tint, angle = 0, pitch = 0) {
    const m = new GE.Matrix4().makeRotationY(angle);
    if (pitch) m.multiply(tilt.makeRotationZ(pitch));
    items.push([m.scale(size.set(w, h, d)).setPosition(x, y, -z), tint]);
  }
  return {
    box,
    beam(a, b, w, h, tint) {
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const span = hypot(dx, dz), length = hypot(span, dy);
      if (length) box(...midpoint(a, b), length, h, w, tint, atan2(dz, dx), atan2(dy, span));
    },
    items,
    build(extra = []) {
      const all = items.concat(extra);
      if (!all.length) return;
      const mesh = new GE.InstancedMesh(cube, material, all.length);
      for (const [i, [m, tint]] of all.entries()) {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, ink.setHex(tint));
      }
      return mesh;
    },
  };
}

function perimeter(points, visit) {
  points.forEach((a, i) => visit(a, points[(i + 1) % points.length], i));
}

function wrap(layer, lower, upper, ...finish) {
  perimeter(lower, (a, b, i) => layer.face([a, b, upper[(i + 1) % lower.length], upper[i]], ...finish));
}

function octagon(x, y, z, w, d, cut = .22) {
  const t = .5 - cut;
  return [[-t, -.5], [t, -.5], [.5, -t], [.5, t], [t, .5], [-t, .5], [-.5, t], [-.5, -t]]
    .map(([a, b]) => [x + a * w, y, z + b * d]);
}

function bounds(points) {
  const extents = [0, 1, 2].map(i => {
    const p = points.map(v => v[i]);
    return [min(...p), max(...p)];
  });
  const [[l, r], [base, top], [a, b]] = extents;
  return { x: (l + r) / 2, y: base, z: (a + b) / 2, w: r - l, h: top - base, d: b - a };
}

// The source projects a solid black shadow into the same mesh. Including
// those ground-only triangles can triple a building's surveyed width.
function buildingSite({ mesh, minY }) {
  const indices = new Set();
  for (const { vertices } of mesh.faces) {
    if (vertices.length === 3 && vertices.some(i => mesh.vertices[i].y > minY + 1))
      for (const i of vertices) indices.add(i);
  }
  if (!indices.size) return;
  const points = [...indices].map(i => xyz(mesh.vertices[i]));
  const site = bounds(points), foot = points.filter(p => p[1] < site.y + .1);
  if (foot.length < 3 || min(site.w, site.h, site.d) < 1) return;
  const angle = p => atan2(p[2] - site.z, p[0] - site.x);
  site.foot = foot.sort((a, b) => angle(a) - angle(b));
  return site;
}

// Outdoor's shadow map follows the aircraft. Project each distant convex
// silhouette onto its receiver in the same daylight direction, before Z flips.
const sunlight = ([x, y, z], level) => [x + (y - level) * .72, level, z + (y - level) * .506667];

function shadow(shade, points, alpha = .47, level = .18, feather = 0) {
  const projected = points.map(p => sunlight(p, level)).sort((a, b) => a[0] - b[0] || a[2] - b[2]);
  function chain(path) {
    const result = [];
    for (const p of path) {
      while (result.length > 1) {
        const a = result.at(-2), b = result.at(-1);
        if ((b[0] - a[0]) * (p[2] - a[2]) > (b[2] - a[2]) * (p[0] - a[0]) + 1e-6) break;
        result.pop();
      }
      result.push(p);
    }
    result.pop();
    return result;
  }
  const outline = chain(projected).concat(chain(projected.reverse()));
  if (outline.length < 3) return;
  const tint = 0x101f29;
  shade.face(outline, tint, outline.map(() => alpha));
  if (!feather) return;
  const { x, z } = bounds(outline);
  const outside = outline.map(([a, y, b]) => {
    const k = feather / hypot(a - x, b - z);
    return [a + k * (a - x), y, b + k * (b - z)];
  });
  perimeter(outline, (a, b, i) => shade.face([a, b, outside[(i + 1) % outline.length], outside[i]],
    tint, [alpha, alpha, 0, 0]));
}

function shadowBar(shade, a, b, width, alpha = .39, level = .12) {
  const p = sunlight(a, level), q = sunlight(b, level);
  if (distance(p, q) < .01) return;
  const r = width / (2 * distance(p, q));
  const at = (v, k) => [v[0] + k * r * (q[2] - p[2]), level, v[2] - k * r * (q[0] - p[0])];
  shade.face([at(p, -1), at(p, 1), at(q, 1), at(q, -1)], 0x0e2331, [alpha, alpha, alpha, alpha]);
}

function contact({ shade }, { x, y, z, w, h, d }) {
  h = min(h, 1.8 * min(w, d));
  const ring = (s, t) => octagon(x + h * t * .72, y + .14, z + h * t * .51, w * s, d * s, .13);
  const inside = ring(1.03, .035), outside = ring(1.56, .17);
  shade.face(inside, 0x162423, inside.map(() => .34));
  perimeter(inside, (a, b, i) => shade.face([a, b, outside[(i + 1) % 8], outside[i]],
    0x162423, [.34, .34, 0, 0]));
}

// The projected-shadow allowance in the surveyed plot is usable dry space
// inside the terrain layer's planting exclusion. Face the hangar's two doors.
function courtSite(plan, object, site, tower) {
  const { x, z, w, d } = site;
  const left = object.minX - x - 9, right = object.maxX - x + 9;
  const near = object.minZ - z - 9, far = object.maxZ - z + 9;
  if (left > -w || far < d) return;
  const pad = (inset, y) => octagon(x + (left + right) / 2, y, z + (near + far) / 2,
    right - left - 2 * inset, far - near - 2 * inset, .075);
  if (pad(0, 0).some(([a, , b]) => plan.isWater(a, b))) return;
  const lane = tower ? near + 8 : d / 2 + 18;
  const apron = tower ? null : octagon(x - 6, .049, z - d / 2 - 18, w * .95, 41, .16);
  return { left, right, near, far, pad, lane, tower,
    apron: apron?.some(([a, , b]) => plan.isWater(a, b)) ? null : apron,
    gate: [x + right + 6, z + lane] };
}

function serviceCourt({ deck, roof, wall, steel, detail, shade, lights }, { x, z, w, d }, court) {
  if (!court) return;
  const { left, right, near, far, pad, lane, tower, apron } = court;
  deck.face(pad(0, .036), 0x55595a);
  roof.face(pad(7, .052), 0xa7a59b, 2);
  const line = (a, b, u, v, width = .34, color = ivory) =>
    detail.beam([x + a, .092, z + b], [x + u, .092, z + v], width, .046, color);
  const curb = left + 12;
  line(curb, near + 14, curb, far - 13, .59, 0xf1b236);
  for (const [a, b] of [[left + 7, near + 16], [right - 7, far - 19]]) {
    steel.box(x + a, 6, z + b, .54, 12, .54, slate);
    steel.box(x + a, 12, z + b, 5.1, 1.3, 1.2, zinc);
    lights.box(x + a, 11.65, z + b, 4.83, .76, 1.51, 0xffebb4);
    shadowBar(shade, [x + a, 0, z + b], [x + a, 12, z + b], .7);
  }
  const row = far - 18;
  const gate = octagon(x + (right + curb) / 2, .069, z + lane, right - curb + 18, 11.6, .04);
  deck.face(gate, 0x535352);
  for (const k of sides) line(curb, lane + k * 5.2, right + 7, lane + k * 5.2);
  for (let i = 0; i <= 10; i++) {
    const a = curb + 7 + i * 4;
    line(a, row - 4, a, row + 4);
    if (i < 10) detail.box(x + a + 2, .18, z + row + 2.9, 2.5, .24, .34, ivory);
  }
  // Two solar shelters keep the crew parking clear of the access lane.
  for (const a of [curb + 15, curb + 39]) {
    const roofAt = (u, v) => [x + a + u, 3.7 + v * .14, z + row + v];
    const canopy = [roofAt(-8, -3.2), roofAt(8, -3.2), roofAt(8, 3.2), roofAt(-8, 3.2)];
    roof.face(canopy, 0x304754, 3);
    perimeter(canopy, (a, b) => steel.beam(a, b, .18, .27, zinc));
    for (let i = -6; i <= 6; i += 2) detail.beam(roofAt(i, -3.2), roofAt(i, 3.2), .095, .12, zinc);
    for (const s of sides) steel.beam(roofAt(6 * s, 2), [x + a + 6 * s, 0, z + row + 2], .23, .24, slate);
    shadow(shade, canopy, .46, .15, .36);
  }
  if (!tower) {
    if (apron) {
      roof.face(apron, 0x9a9e99, 2);
      line(0, -d / 2, 0, -d / 2 - 30, .72, 0xffc23f);
      line(-8, -d / 2 - 26, 8, -d / 2 - 26, .65, 0xffc23f);
      line(curb, near + 14, -32, -d / 2 - 23, .59, 0xf1b236);
    }
    for (const k of sides) {
      line(k * w * .32, d / 2, k * w * .32, row - 5, .68, 0xffb231);
      for (let i = 0; i < 5; i++) line(k * w * .32, d / 2 + i * 3, k * w * .41, d / 2 + i * 3 + 4);
    }
    return;
  }
  if (left > -85) return;
  const floor = octagon(x - 50, 0, z + 29, 68, 28, .085);
  const top = floor.map(p => raised(p, 11));
  wrap(wall, floor, top, 0xf3f1e3, 2);
  roof.face(top, 0x798887, 3);
  shadow(shade, floor.concat(top), .45, .18, 1);
  perimeter(top, (a, b) => steel.beam(a, b, .56, 1.26, ivory));
  for (const u of [-72, -61, -50]) {
    steel.box(x + u, 12.2, z + 31, 8.1, 2.4, 8.6, 0xc9c5af);
    steel.box(x + u, 13.45, z + 31, 6.9, .25, 7.2, slate);
    for (let i = -2; i < 3; i++) detail.box(x + u, 13.7, z + 31 + i * 1.5, 6.4, .24, .23, zinc);
  }
  steel.box(x - 14, 5.4, z + 12, 20, .94, 22, slate);
  for (const u of [-22, -10]) steel.box(x + u, 2.7, z + 2, .9, 5.4, .9, ivory);
}

function cab({ skin, glass, steel, detail }, lower, upper, panes) {
  const tints = [0x254452, 0x396478, 0x457f91, 0x284c60, 0x37607a, 0x396e7f, 0x295767, 0x3e6576];
  perimeter(lower, (a, b, i) => {
    const c = upper[(i + 1) % upper.length], d = upper[i];
    const top = lerp3(a, d, .8), end = lerp3(b, c, .8);
    glass.face([a, b, end, top], tints[i]);
    skin.face([top, end, c, d], slate);
    steel.beam(a, d, .86, 1.04, ivory);
    for (let n = 1; n < panes; n++) {
      const t = n / panes;
      detail.beam(lerp3(a, b, t), lerp3(d, c, t), .33, .35, zinc);
    }
  });
}

function radar({ steel, detail, lights }, x, y, z, h, angle) {
  steel.box(x, y + h * .32, z, h * .17, h * .64, h * .17, slate);
  steel.box(x, y + h * .59, z, h * 1.44, h * .17, h * .18, ivory, angle);
  detail.box(x, y + h * .51, z, h * 1.58, h * .055, h * .31, orange, angle);
  steel.box(x, y + h * .79, z, .59, h * .36, .59, zinc);
  lights.box(x, y + h * .96, z, 1.2, h * .08, 1.2, 0xff461d);
}

function controlTower(art, site) {
  const { x, y, z, w, h, d, foot } = site, { skin, wall, glass, steel, detail, lights } = art;
  const base = bounds(foot);
  const at = (level, scale) => octagon(x, y + level * h, z, w * scale, d * scale, .27);
  const belt = (a, b, color, layer = skin) => wrap(layer, at(...a), at(...b), color);
  const apron = at(.09, base.w / w);
  wrap(wall, at(0, base.w / w), apron, 0xe5e3d8, 2);
  belt([.09, base.w / w], [.108, .56], slate);
  const footRing = at(.108, .56), collar = at(.713, .39);
  shadow(art.shade, at(0, .63).concat(collar), .53, .18, 1.7);
  shadow(art.shade, at(.77, .76).concat(at(.929, 1)), .51, .18, 2.34);
  wrap(skin, footRing, collar, 0xe2dac4);
  perimeter(footRing, (a, b, i) => {
    const c = collar[(i + 1) % 8], e = collar[i];
    steel.beam(a, e, 1.57, 1.57, ivory);
    if (i % 2) return;
    const out = ([u, v, t]) => [x + (u - x) * 1.02, v, z + (t - z) * 1.02];
    glass.face([lerp3(a, b, .25), lerp3(a, b, .75), lerp3(e, c, .75), lerp3(e, c, .25)].map(out), 0x315165);
    for (let n = 1; n < 14; n++) {
      const t = n / 14;
      detail.beam(out(lerp3(a, e, t)), out(lerp3(b, c, t)), .48, .56, zinc);
    }
  });
  belt([.713, .39], [.77, .76], ivory);
  belt([.77, .76], [.804, .76], 0x284655, glass);
  belt([.804, .76], [.815, 1], slate);
  belt([.815, 1], [.837, 1], orange);
  belt([.837, 1], [.838, .78], ivory);
  cab(art, at(.838, .78), at(.929, .96), 4);
  belt([.929, .96], [.939, 1], slate);
  belt([.939, 1], [.949, .74], ivory);
  skin.face(at(.949, .74), 0x596974);
  radar(art, x, y + h * .949, z, h * .051, .44);
  perimeter(at(.949, .72), (a, b, i) => {
    if (i % 2) return;
    detail.beam(a, raised(a, 6), .32, .32, zinc);
    lights.box(...raised(a, 6), .88, .86, .88, 0xff4925);
    steel.beam(raised(a, .24), raised(b, .24), .8, .48, ivory);
  });
}

function hangar({ skin, roof, glass, steel, detail, lights, shade }, { x, y, z, w, d, h, foot }, variant) {
  const accent = variant ? 0xb85132 : 0x267186, eaves = y + .72 * h;
  const arch = (i, s) => {
    const u = (i - 6) / 6;
    const rise = variant ? 1 - u * u : 1 - abs(u);
    return [x + u * w / 2, eaves + h * .28 * rise, z + s * d / 2];
  };
  for (let i = 0; i < 12; i++) {
    const a = arch(i, -1), b = arch(i + 1, -1), c = arch(i + 1, 1), e = arch(i, 1);
    if (i === 4 || i === 7) glass.face([a, b, c, e], 0x406579);
    else roof.face([a, b, c, e], i % 2 ? 0x9ba6a8 : 0xb0b8b7, 3);
    if (i) steel.beam(a, e, .42, .42, ivory);
    for (const t of [.14, .39, .61, .86])
      detail.beam(lerp3(a, e, t), lerp3(b, c, t), .49, .58, zinc);
  }
  const silhouette = [...foot];
  for (const s of sides) {
    const front = z + s * d / 2, side = x + s * w / 2;
    const rim = Array.from({ length: 13 }, (_, i) => arch(i, s));
    silhouette.push(...rim);
    skin.face(variant ? rim : [rim[0], rim[6], rim[12]], variant ? 0xd8cfb6 : 0xbbc4c5);
    for (let i = 0; i < 12; i++) steel.beam(rim[i], rim[i + 1], 1.46, 1.2, accent);
    steel.box(x, y + h * .36, front - s, w, h * .72, 2, slate);
    steel.box(x, eaves - 1.5, front, w, 3, 3, accent);
    steel.box(x, eaves + 2.9, front + s * .23, w * .64, 2.9, .7, slate);
    for (let i = 0; i < 8; i++) {
      const a = x + (i - 3.5) * w * .107;
      steel.box(a, y + h * .304, front + s * .5, w * .103, h * .608, .86,
        [0x617781, 0x859399, 0x6e858e, 0x536977][i % 4]);
      steel.box(a, y + h * .46, front + s * 1.13, w * .099, h * .084, .5, 0x1a3442);
      detail.box(a, y + h * .14, front + s * 1.13, w * .103, .77, .51, ivory);
      if (i % 2) lights.box(a - w * .053, eaves - 2.95, front + s * 1.6, 2.6, .53, .65, 0xffdda1);
    }
    for (const edge of sides) {
      const a = x + edge * w * .463;
      steel.box(a, y + h * .36, front, w * .071, h * .72, 3.2, ivory);
      steel.box(a, y + 4, front, w * .074, 8, 3.3, accent);
    }
    skin.face([[side, y, z - d / 2], [side, y, z + d / 2], arch(6 + 6 * s, 1),
      arch(6 + 6 * s, -1)], 0xb9b6a7);
    for (const [level, height, color] of [[.61, .097, slate], [.52, .043, accent], [.11, .22, zinc]])
      steel.box(side, y + level * h, z, 1, height * h, d, color);
    for (let i = 1; i < 10; i++) {
      const b = z + d * (i / 10 - .5);
      steel.box(side, y + h * .36, b, 1.84, h * .72, .94, ivory);
      detail.box(side, y + h * .23, b + 2, 1.43, h * .46, .34, zinc);
    }
  }
  shadow(shade, silhouette, .5, .18, 1.84);
}

function cityBlock({ wall, roof, steel, detail }, { x, y, z, w, d, h, foot }, seed, near) {
  const style = h > 160 ? 1 : [0, 1, 2, 3, 2, 0][seed % 6];
  const step = h > 36 && seed % 3, setback = step ? .82 + .034 * step : 1;
  const ring = (level, k) => foot.map(([a, , b]) => [mix(x, a, k), y + level, mix(z, b, k)]);
  const tint = [0xf7f1db, 0xa9d6ec, 0xf3f7ff, 0xf3ceaf][style];
  const coping = foot.length === 3 ? 0 : min(h * .056, 5.2), height = h - coping;
  if (step) {
    const podium = ring(h * .19, 1);
    wrap(wall, foot, podium, 0xcbd3cf, 0);
    roof.face(podium, 0x807e76, 2);
  }
  const lower = ring(step ? h * .19 : 0, setback), parapet = ring(height, setback);
  wrap(wall, lower, parapet, tint, style, step ? 1 : 0);
  roof.face(parapet, [0x97968b, 0x5a6770, 0xb9b8a8, 0x83786a][seed % 4], seed % 8);
  perimeter(parapet, (a, b, i) => {
    if (near) detail.beam(a, b, .55, 1.16, ivory);
    if (style === 1) detail.beam(a, lower[i], 1.41, 1.41, zinc);
  });
  if (!coping) return;
  const cx = x + (seed % 2 ? 1 : -1) * w * .1, top = y + height;
  steel.box(cx, top + coping * .46, z, w * .31, coping * .92, d * .29, zinc);
  detail.box(cx, top + coping * .96, z, w * .34, coping * .08, d * .32, slate);
  if (!near) return;
  for (const s of sides) {
    const a = x + s * w * .17, b = z + d * .27;
    detail.box(a, top + .61, b, w * .21, 1.22, d * .11, 0xced2c3);
    detail.box(a, top + 1.32, b, w * .17, .21, d * .085, 0x34484f);
  }
}

function pyramid({ wall, skin, steel, lights }, { x, y, z, w, d, h, foot }) {
  const crown = foot.map(([a, , b]) => [mix(a, x, .81), y + .81 * h, mix(b, z, .81)]);
  wrap(wall, foot, crown, 0xfff7e0, 0);
  perimeter(crown, (a, b, i) => {
    skin.face([a, b, [x, y + h, z]], ivory);
    steel.beam(foot[i], a, 1.53, 1.53, ivory);
    for (let j = 0; j < 3; j++) {
      const t = (j + .5) / 3;
      const p = lerp3(foot[i], foot[(i + 1) % foot.length], t);
      steel.beam(p, lerp3(a, b, t), .74, .74, 0xf0eee0);
    }
  });
  for (const side of sides) {
    const wing = x + side * w * .18;
    steel.box(wing, y + h * .643, z, w * .119, h * .327, d * .13, ivory);
    steel.box(wing, y + h * .8, z, w * .123, h * .018, d * .135, zinc);
  }
  lights.box(x, y + h - .62, z, 1.37, 1.25, 1.37, 0xff5634);
}

function beacon({ glass, skin, steel, lights }, { x, y, z, h, foot }) {
  const ring = (t, s) => foot.map(([a, , b]) => [mix(x, a, s), y + h * t, mix(z, b, s)]);
  wrap(skin, foot, ring(.82, .66), ivory);
  wrap(skin, ring(.82, .66), ring(.85, 1), slate);
  skin.face(ring(.85, 1), slate);
  wrap(glass, ring(.85, .84), ring(.93, .84), 0x26536a);
  skin.face(ring(.93, 1), slate);
  wrap(skin, ring(.93, 1), ring(.995, .07), 0xc3482a);
  perimeter(ring(.85, 1), (a, b) => {
    steel.beam(a, b, .9, .84, ivory);
    steel.beam(a, raised(a, .08 * h), .61, .61, ivory);
  });
  lights.box(x, y + h - .5, z, 1.5, 1, 1.5, 0xffce68);
}

function antenna({ steel, detail, lights }, { mesh, maxY }) {
  // OriginalWorldBuilder expands each line to a crossed pair of quads.
  // Recover the endpoints before fitting three-dimensional members.
  const stages = new Map(), beams = mesh.faces.filter(f => f.vertices.length === 4);
  for (let i = 0; i < beams.length; i += 2) {
    const [p, q, r, s] = beams[i].vertices.map(j => xyz(mesh.vertices[j]));
    const a = midpoint(p, q), b = midpoint(r, s);
    const vertical = abs(b[1] - a[1]) > 5, level = min(a[1], b[1]);
    const gauge = vertical ? level < .69 * maxY ? 3.1 : 1.5 : 1.8;
    steel.beam(a, b, gauge, gauge, round(level / 38) % 2 ? ivory : orange);
    if (!vertical) continue;
    const pair = a[1] < b[1] ? [a, b] : [b, a];
    if (pair[1][1] > maxY - 1) lights.box(...pair[1], 1.82, 1.22, 1.82, 0xff4021);
    if (!stages.has(level)) stages.set(level, []);
    stages.get(level).push(pair);
  }
  for (const [height, legs] of stages) {
    if (height > maxY * .66) continue;
    perimeter(legs, ([a, b], [c, d]) => {
      detail.beam(a, d, .66, .66, ivory);
      detail.beam(c, b, .66, .66, orange);
    });
  }
}

// Share vertices and normals all the way around the source summit. Vary
// the gullies, not individual face colours, and sink the toe into the plain.
function hill({ rock }, { mesh }, { foot, h }) {
  const peak = xyz(mesh.vertices.reduce((a, b) => a.y > b.y ? a : b));
  const skirt = [];
  perimeter(foot, (a, b) => {
    for (let i = 0; i < 16; i++) {
      const p = lerp3(a, b, i / 16), t = atan2(p[2] - peak[2], p[0] - peak[0]);
      const spread = .89 - .095 * cos(i * PI / 8) + .042 * sin(7 * t) + .027 * cos(13 * t);
      skirt.push(lerp3(peak, p, min(1, spread)));
    }
  });
  const top = rock.point(...peak, .244, .203, .13);
  let last;
  for (let j = 1; j <= 26; j++) {
    const t = j / 26, ring = skirt.map(p => {
      const [x, , z] = lerp3(peak, p, t), a = atan2(z - peak[2], x - peak[0]);
      const spur = .061 * sin(5 * a + 2 * t) + .039 * cos(9 * a - 3 * t) + .024 * sin(16 * a);
      const fold = .029 * cos(.031 * x + .016 * z) + .017 * sin(.034 * z - .052 * x);
      const rise = (1 - t ** 1.55) ** 1.88 + (spur + fold) * sin(PI * t) ** 1.7;
      const dry = clamp(.24 + rise * .65 + 2.9 * spur + 3.4 * fold, 0, 1);
      const shade = .83 + .13 * sin(x * .087 + z * .04) + .16 * cos(z * .064 - x * .041);
      const blend = clamp((1 - t) * (4.3 + 6 * spur + 7 * fold), 0, 1);
      return rock.point(x, peak[1] - h * (1 - rise) - .55 * t, z,
        (.064 + .219 * dry) * shade, (.118 + .104 * dry) * shade, (.051 + .069 * dry) * shade,
        blend * blend * (3 - 2 * blend));
    });
    perimeter(ring, (a, b, i) => {
      rock.triangle(last ? last[i] : top, a, b);
      if (last) rock.triangle(last[i], b, last[(i + 1) % ring.length]);
    });
    last = ring;
  }
}

// A crossing can turn and change grade inside one model. In each long
// triangle the short edge is a road cross-section, not a bounding-box axis.
function bridgeSections({ id, mesh, maxY }) {
  const ends = [], spans = [];
  const peak = bounds(mesh.vertices.filter(p => p.y > maxY - 1).map(xyz));
  for (const { vertices } of mesh.faces) {
    if (vertices.length !== 3) continue;
    const edges = [];
    perimeter(vertices.map(i => xyz(mesh.vertices[i])), (a, b) =>
      edges.push({ p: midpoint(a, b), width: distance(a, b) }));
    edges.sort((a, b) => a.width - b.width);
    if (edges[1].width > max(100, edges[0].width * 4)) ends.push(edges[0]);
  }
  for (let i = 1; i < ends.length; i += 2) {
    const { p: a, width: w } = ends[i - 1], { p: b, width: d } = ends[i];
    if (distance(a, b) > 0 && w + d > 0) spans.push({ id, a, b, width: (w + d) / 2, peak, maxY });
  }
  return spans;
}

function joinSpans(sections) {
  // Some placements repeat a whole approach a few metres along its own
  // axis. Prefer the piece meeting its neighbour, and share one butt joint.
  const spans = [];
  function gap(span) {
    let best = Infinity;
    for (const other of sections) if (other.id !== span.id)
      for (const a of [span.a, span.b]) best = min(best, distance(a, other.a), distance(a, other.b));
    return best;
  }
  for (const span of sections) {
    const { id, a, b } = span;
    const match = spans.findIndex(s => s.id === id && max(distance(s.a, a), distance(s.b, b)) < .4 * distance(a, b));
    if (match < 0) spans.push(span);
    else if (gap(span) < gap(spans[match])) spans[match] = span;
  }
  for (let i = 0; i < spans.length; i++) for (let j = 0; j < i; j++) {
    const a = spans[i], b = spans[j];
    for (const u of ['a', 'b']) for (const v of ['a', 'b'])
      if (distance(a[u], b[v]) < 1.8 * min(a.width, b.width)) a[u] = b[v] = midpoint(a[u], b[v]);
  }
  return spans;
}

// Fit one centreline for the raised shoulder, dry-road continuation and
// planting exclusion. Only a short approach can start in the shallows.
function shoreRoad(plan, end, other, { id, width }) {
  const angle = atan2(end[2] - other[2], end[0] - other[0]), edge = width / 2;
  let best = [], score = 0;
  for (const bend of [.34, -.34, 1.1, -1.1, 1.63, -1.63]) {
    let [x, , z] = end, water = 0;
    const route = [];
    for (let i = 1; i <= 24; i++) {
      const a = angle + bend * min(1, i / 8), r = edge * (1 - .44 * min(1, i / 15));
      x += 21 * cos(a); z += 21 * sin(a);
      const wet = [-1, 0, 1].some(u => plan.isWater(x - sin(a) * u * r, z + cos(a) * u * r));
      if (wet) {
        if (water !== i - 1 || i > 9) break;
        water++;
      } else if (i > 5 && plan.isReserved(x, z, r + 6)) break;
      route.push({ x, z, a, r });
    }
    const merit = route.length - water * 1.9 - abs(bend);
    if (merit > score) { best = route; score = merit; }
  }
  return { id, end, other, angle, edge, route: best };
}

function abutment({ deck, skin, steel, detail }, { end, other, angle, edge, route }) {
  const grade = (other[1] - end[1]) / distance(end, other);
  const station = (x, z, a, r, y) => (u, h = 0) => [x - sin(a) * u * r, y + h, z + cos(a) * u * r];
  const base = station(end[0], end[2], angle, edge, .095);
  const run = min(112, 9 / grade);
  const head = station(end[0] - cos(angle) * run, end[2] - sin(angle) * run, angle, edge, grade * run);
  steel.beam(head(-1.22, -1.5), head(1.22, -1.5), 7.5, 3, 0xbcb7a7);
  for (const side of sides) {
    skin.face([head(side, -.27), base(side), base(side * 1.46, -.42),
      head(side * 1.88, -grade * run - .86)], 0x837d66);
    steel.beam(head(side * 1.06, -1), base(side * 1.06), 1.8, 2.2, zinc);
    steel.box(...head(side, -grade * run / 2), 4.5, grade * run, 4.5, zinc);
  }
  let prev = base;
  for (const [i, { x, z, a, r }] of route.entries()) {
    const next = station(x, z, a, r, .095);
    deck.face([prev(-1), next(-1), next(1), prev(1)], 0x585c5b);
    steel.beam(prev(0, .06), next(0, .06), .46, .074, 0xf2c253);
    for (const s of sides) {
      skin.face([prev(s), next(s), next(1.34 * s, -.064), prev(1.34 * s, -.064)], 0x9a9178);
      detail.beam(prev(.87 * s, .045), next(.87 * s, .045), .26, .065, ivory);
      if (i < 5) steel.beam(prev(s, .49), next(s, .49), .68, .95, zinc);
    }
    prev = next;
  }
}

function caisson({ skin, steel, detail, wash }, [x, , z], c, s, width, depth, height) {
  const ring = (w, d, y) => octagon(0, y, 0, depth + d, width + w, .16)
    .map(([u, , v]) => [x + c * u + s * v, y, z + s * u - c * v]);
  const toe = ring(5.4, 6, -.2), tide = ring(3.7, 4.3, height * .36);
  const cap = ring(0, 0, height), crown = ring(1.8, 1.8, height + .88);
  wrap(skin, toe, tide, 0x414e48);
  wrap(skin, tide, cap, 0xb4ab99);
  wrap(skin, cap, crown, ivory);
  skin.face(crown, 0x747b79);
  const water = ring(5, 5, .089), outside = ring(24, 21, .089);
  perimeter(crown, (a, b, i) => {
    const j = (i + 1) % 8;
    wash.face([water[i], water[j], outside[j], outside[i]], 0xc4eee5, [.8, .8, 0, 0]);
    detail.beam(toe[i], a, 1.6, 1.5, 0x6c6e62);
    if (i % 2) return;
    detail.beam(raised(a, .61), raised(b, .61), .24, .3, orange);
    for (const v of [.23, .5, .77]) {
      const p = lerp3(a, b, v);
      detail.beam(p, raised(p, 1.3), .31, .31, zinc);
    }
  });
}

// The channel is a translucent receiver, not another water surface. Align
// its transverse coordinate with the projected deck, even on the ramps.
function bridgeCurrent({ current, shade }, at, length, edge, c, s, pylon, isWater) {
  const rows = min(96, Math.ceil(length / 23)), reach = 960;
  const columns = [-960, -740, -560, -400, -280, -190, -130, -85, -52, -32, -16,
    0, 16, 32, 52, 85, 130, 190, 280, 400, 560, 740, 960];
  let last;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows, center = at(t, 0, 0), [u, y, v] = sunlight(center, .054);
    const row = [];
    for (const d of columns) {
      const x = u + s * d, z = v - c * d, wet = isWater(x, z);
      const shallow = wet && (!isWater(x + 89, z) || !isWater(x - 89, z) ||
        !isWater(x, z + 89) || !isWater(x, z - 89));
      const fade = wet ? clamp((reach - abs(d)) / 620, 0, 1) * min(1, center[1] / 9) : 0;
      // RGBA: pier height, inshore wash, deck exposure and wet coverage.
      row.push(current.point(x, y, z, pylon?.[1] ?? 0, Number(shallow), min(1, center[1] / 14), fade,
        [d / edge, pylon ? x - pylon[0] : 0, pylon ? z - pylon[2] : 0]));
    }
    if (last) {
      for (let k = 1; k < row.length; k++) {
        current.triangle(last[k - 1], row[k], row[k - 1]);
        current.triangle(last[k - 1], last[k], row[k]);
      }
      const start = (i - 1) / rows, [x, , z] = sunlight(at((start + t) / 2, 0, 0), y);
      if (!isWater(x, z)) shadow(shade, [at(start, -edge, 0), at(t, -edge, 0),
        at(t, edge, 0), at(start, edge, 0)], .35, y);
    }
    last = row;
  }
}

function currentFinish(material) {
  material.customProgramCacheKey = () => 'flight-bridge-current';
  material.onBeforeCompile = shader => {
    shader.vertexShader = `attribute vec3 courseData;\nvarying vec3 vChannel;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vChannel = courseData;');
    // Outdoor supplies the same simulation-time weather clock as the sky.
    shader.fragmentShader = `varying vec3 vChannel;\n${shader.fragmentShader}`.replace('#include <map_fragment>', '')
      .replace('#include <color_fragment>', `
        vec2 waterXZ = vMapUv * 33.;
        vec2 drift = vec2(1.75, .31) * weatherTime;
        vec4 tide = texture2D(map, mat2(.00117, .00074, -.00053, .00141) * (waterXZ - drift));
        vec2 bend = .49 * tide.rg + .13 * tide.ba;
        vec4 waves = texture2D(map, mat2(.008, .019, -.013, .005) * (waterXZ - .81 * drift) + bend);
        vec4 caps = texture2D(map, mat2(.029, -.007, .009, .063) * (waterXZ - .42 * drift)
          + bend.yx + .24 * waves.rg);
        float chop = .31 * tide.b + .47 * waves.g + .22 * caps.r;
        float across = vChannel.x + .58 * (chop - .5) + .17 * (waves.r - .5);
        float shade = (1. - smoothstep(.45, 1.67, abs(across))) * vColor.b * (.5 - .43 * chop);
        float lift = smoothstep(.47, .78, .24 * tide.g + .36 * waves.g + .24 * caps.r + .16 * waves.r);
        float foam = (.032 * smoothstep(.24, .77, tide.b) + .21 * vColor.g) * lift;
        float mirror = 0.;
        if (vColor.r > 0.) {
          vec2 pier = vChannel.yz;
          vec2 view = waterXZ - cameraPosition.xz * vec2(1., -1.);
          float t = -dot(pier, view) / max(1., dot(view, view));
          float height = cameraPosition.y * t / vColor.r;
          float shift = 23. * (waves.g - .5) + 16. * (caps.r - .5);
          float miss = abs(length(pier + t * view) + shift);
          mirror = (1. - smoothstep(4., 24., miss)) * smoothstep(0., .1, height)
            * (1. - smoothstep(.58, 1., height)) * (.11 + .38 * lift);
          float rim = length(pier * vec2(1., 1.63)) + shift * .51;
          float wake = abs(abs(pier.y + shift * .63) - 14. - .078 * pier.x);
          float eddy = (1. - smoothstep(1., 19., wake)) * smoothstep(-21., 27., pier.x)
            * (1. - smoothstep(41., 204., pier.x));
          foam += (.24 + .59 * lift) * (.68 * eddy + 1. - smoothstep(23., 49., rim));
        }
        vec3 tint = mix(vec3(.006, .053, .088), vec3(.059, .234, .226), tide.r);
        float weight = .14 + shade + mirror + foam;
        diffuseColor.rgb = (.14 * tint + shade * vec3(.004, .018, .03)
          + mirror * vec3(.149, .032, .021) + foam * vec3(.52, .79, .78)) / weight;
        diffuseColor.a = vColor.a * min(.68, weight);
      `);
  };
}

function bridge(art, { id, a, b, width, peak, maxY }, isWater) {
  const { deck, skin, steel, detail, lights, shade } = art;
  const length = distance(a, b), c = (b[0] - a[0]) / length, s = (b[2] - a[2]) / length;
  const at = (t, u, h) => [mix(a[0], b[0], t) + s * u, mix(max(.095, a[1]), max(.095, b[1]), t) + h,
    mix(a[2], b[2], t) - c * u];
  const edge = width / 2, paint = id === 48 || id === 49 ? 0xc84629 : 0x74898b;
  const tower = ((peak.x - a[0]) * c + (peak.z - a[2]) * s) / length;
  const rise = maxY - mix(a[1], b[1], tower);
  const pylon = tower > 0 && tower < 1 && rise > 38;
  const road = [at(0, -edge, 0), at(1, -edge, 0), at(1, edge, 0), at(0, edge, 0)];
  deck.face(road, 0x52575b);
  if (id === 48 || id === 49)
    bridgeCurrent(art, at, length, edge, c, s, pylon && at(tower, 0, rise), isWater);
  else shadow(shade, road, .43, .067, 3);
  steel.beam(at(0, 0, -1.45), at(1, 0, -1.45), width, 2.72, slate);
  steel.beam(at(0, 0, .07), at(1, 0, .07), .46, .095, 0xf4be44);
  const bays = Math.ceil(length / 35);
  const truss = t => 22 + (pylon ? max(0, 1 - 2 * abs(t - tower)) * (rise - 22) : 0);
  for (const side of sides) {
    const u = side * edge;
    steel.beam(at(0, u, -.65), at(1, u, -.65), .9, 3.1, paint);
    steel.beam(at(0, u * .88, .06), at(1, u * .88, .06), .31, .085, ivory);
    const chord = id < 50 ? 0x903826 : 0x43535a;
    if (pylon && id <= 50) steel.beam(at(0, u, -6.3), at(1, u, -6.3), 1.46, 1.52, chord);
    for (let i = 0; i < bays; i++) {
      const t = i / bays, end = (i + 1) / bays;
      detail.beam(at(t, u * .48, .06), at(mix(t, end, .53), u * .48, .06), .24, .08, ivory);
      if (pylon && id <= 50) {
        const low = at((t + end) / 2, u, -6.5);
        for (const tip of [t, end]) skin.face([at(tip, u, -2.5), at(tip, u, -1.36),
          raised(low, 1.18), low], chord);
      }
      if (id === 51 || id === 52 || id === 53) {
        const high = at(t, u, truss(t)), next = at(end, u, truss(end));
        steel.beam(high, next, 1.47, 1.6, paint);
        steel.beam(at(t, u, 0), next, 1.1, 1.1, zinc);
        detail.beam(at(end, u, 0), high, .8, .8, zinc);
        if (side === 1) steel.beam(high, at(t, -u, truss(t)), 1.08, .96, paint);
      }
    }
    if (!pylon) continue;
    const top = at(tower, u, rise), base = at(tower, u * 1.24, 0);
    base[1] = 0;
    steel.beam(base, top, 5, 5.6, paint);
    shadowBar(shade, base, top, 5.8);
    for (const level of [.22, .44, .76, .97])
      detail.box(...lerp3(base, top, level), 6.7, 1.76, 6.7, id < 50 ? 0x96391c : slate);
    lights.box(...top, 1.55, 1.55, 1.55, 0xff3716);
    if (id > 50) continue;
    for (const end of [0, 1]) {
      const n = Math.ceil(abs(end - tower) * length / 29);
      let point = top;
      for (let i = 1; i <= n; i++) {
        const t = mix(tower, end, i / n), height = 5 + (rise - 5) * (1 - i / n) ** 2;
        const next = at(t, u, height);
        steel.beam(point, next, 1.65, 1.65, paint);
        steel.beam(next, at(t, u, 0), .65, .65, paint);
        point = next;
      }
      if (id !== 50 && at(end, 0, 0)[1] < 60) {
        const base = at(end, u * 1.29, 0);
        steel.box(base[0], base[1] / 2, base[2], 8, base[1] + 9, 18, zinc);
        steel.box(...raised(base, 4), 9.8, 4, 22, paint);
        shadowBar(shade, raised(base, -base[1]), base, 12);
        if (side === 1 && isWater(base[0], base[2])) caisson(art, at(end, 0, 0), c, s, width + 18, 22, 4);
      }
    }
  }
  if (pylon) {
    caisson(art, at(tower, 0, 0), c, s, width + 21, 19, 5.1);
    for (const t of [0, .3, .58, .84, .966]) {
      const p = at(tower, -edge, t * rise - 3), q = at(tower, edge, t * rise - 3);
      steel.beam(p, q, 4, 5, paint);
      shadowBar(shade, p, q, 3.9);
    }
    for (const side of sides) {
      const knee = at(tower, edge * side, -5);
      steel.beam(knee, at(tower, -edge * side * 1.14, -knee[1] + 4), 2.28, 2.43, paint);
    }
  } else {
    const n = Math.ceil(length / 122);
    for (let i = 0; i < n; i++) {
      const t = (i + .5) / n, h = mix(a[1], b[1], t) - 2;
      if (h < 1) continue;
      steel.beam(at(t, -edge, -3.1), at(t, edge, -3.1), 6, 3.3, zinc);
      for (const side of sides) {
        const p = at(t, side * .57 * edge, -2);
        steel.box(...raised(p, -h / 2), 4.2, h, 4.2, 0x999b94);
        shadowBar(shade, p, raised(p, -h), 4.2);
      }
      const [x, , z] = at(t, 0, 0);
      if (h > 15 && isWater(x, z)) caisson(art, [x, 0, z], c, s, width, 8.7, 2.1);
    }
  }
}

// Local metres from the actual landing plane. Keep the shared asphalt
// response on the road spans, but treat the carrier as steel and non-skid.
function nonSkid(GE, material, weather, surface) {
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}/flight-deck`;
  material.onBeforeCompile = function(shader, renderer) {
    compile.call(this, shader, renderer);
    shader.uniforms.deckWear = { value: weather };
    shader.uniforms.deckSize = { value: new GE.Vector2(surface.width, surface.length) };
    shader.vertexShader = `attribute vec3 courseData;\nvarying vec3 vFlightPlate;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vFlightPlate = courseData;');
    shader.fragmentShader = `varying vec3 vFlightPlate;
      uniform sampler2D deckWear;
      uniform vec2 deckSize;
      ${shader.fragmentShader}`.replace('#include <metalnessmap_fragment>', `
      #include <metalnessmap_fragment>
      if (vFlightPlate.z > .5) {
        vec2 p = vFlightPlate.xy, lane = p / deckSize;
        vec4 oxide = texture2D(deckWear, p / vec2(49., 91.));
        vec4 dust = texture2D(deckWear, p / 7.4 + .27 * oxide.gb);
        vec2 bays = p / vec2(6.4, 11.2);
        vec2 joint = abs(fract(bays) - .5);
        vec2 edge = (1. - smoothstep(vec2(.004), .009 + fwidth(bays), joint))
          * (1. - smoothstep(.05, .27, fwidth(bays)));
        float repairTone = texture2D(deckWear, floor(bays + .5) * .317).r;
        float tooth = .51 + .34 * repairTone + .24 * oxide.r + .31 * dust.b;
        tooth *= 1. - .48 * max(edge.x, edge.y);
        float pixel = length(fwidth(p));
        vec2 socket = (fract(p / vec2(3.2, 2.8) + .5) - .5) * vec2(3.2, 2.8);
        float stud = length(socket);
        float ring = smoothstep(.095, .11 + pixel, stud) - smoothstep(.136, .163 + pixel, stud);
        float hole = 1. - smoothstep(.071, .108 + pixel, stud);
        tooth += (.96 * ring - .72 * hole) * (1. - smoothstep(.06, .44, pixel));
        float launch = abs(p.x) - .095 * deckSize.x;
        float run = (lane.y + .46) / .598;
        float landing = p.x - (.032 - .325 * run) * deckSize.x;
        float tyre = abs(abs(launch) - 2.32 + .59 * (oxide.g - .5));
        float rubber = (1. - smoothstep(.18, 1.17, tyre)) * smoothstep(.025, .09, lane.y)
          * (1. - smoothstep(.32, .48, lane.y));
        float skid = abs(abs(landing + 1.1 * (oxide.r - .5)) - 2.51);
        rubber += (1. - smoothstep(.22, 2.26, skid)) * smoothstep(.044, .19, run)
          * (1. - smoothstep(.33, .77, run));
        tooth *= 1. - min(.78, rubber * (.36 + .46 * dust.g + .24 * oxide.a));
        vec3 plating = mix(vec3(.095, .11, .119), vec3(.192, .198, .189), oxide.b);
        diffuseColor.rgb = mix(diffuseColor.rgb, plating, .77) * tooth;
        roughnessFactor = clamp(.71 + .18 * (dust.a - .5) - rubber * .24, .38, .91);
        metalnessFactor = .16 + .23 * ring;
      }
    `);
  };
}

function radome({ skin, steel }, [x, y, z], r) {
  steel.box(x, y + r * .32, z, r * 1.55, r * .64, r * 1.55, slate);
  const rim = t => octagon(x, y + r * (.86 + sin(t)), z, 2 * r * cos(t), 2 * r * cos(t), .293);
  let ring = rim(-.34);
  for (const t of [.23, .68, 1.11, 1.44]) {
    const next = rim(t);
    wrap(skin, ring, next, t < .3 ? 0xb4c0bd : ivory);
    ring = next;
  }
  skin.face(ring, ivory);
}

function flightDeck(art, surface, border) {
  const { skin, steel, detail, shade, lights } = art;
  const { centerX, centerZ, width, length, height, heading } = surface;
  const c = cos(heading), s = sin(heading);
  const onDeck = (u, v, dy) => [centerX + c * u * width + s * v * length,
    height + dy, centerZ - s * u * width + c * v * length];
  function stripe(x, z, a, b, w, tint, dy = .061) {
    const p = onDeck(x, z, dy), q = onDeck(a, b, dy), k = w / (2 * distance(p, q));
    const shift = (v, d) => [v[0] + d * k * (q[2] - p[2]), v[1], v[2] - d * k * (q[0] - p[0])];
    skin.face([shift(p, -1), shift(q, -1), shift(q, 1), shift(p, 1)], tint);
  }
  // The angled recovery box and both launch rails remain flush. Only
  // the outboard service positions have raised blast deflectors.
  const yellow = 0xffc141, runway = t => [.032 - .325 * t, -.46 + .598 * t];
  function deflector(x, z, open) {
    const w = open ? .041 : .048;
    const corner = (a, b) => onDeck(x + a * w, z + b * .008, .05 + (open ? (1 - b) * 1.74 : 0));
    const panel = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    skin.face(panel, 0x596468);
    for (let i = 0; i <= 8; i++) {
      const u = i / 4 - 1;
      if (open) {
        const top = corner(u, -1);
        steel.beam(top, corner(u, 1), .23, .23, zinc);
        if (i % 2 === 0) steel.beam(top, raised(top, -3.4), .25, .25, slate);
      } else stripe(x + u * w, z - .008, x + u * w, z + .008, .16, slate, .078);
      if (i < 8) stripe(x + u * w, z - .01, x + (u + .125) * w, z - .008, .64, yellow, .094);
    }
    if (open) {
      steel.beam(panel[0], panel[1], .43, .54, orange);
      shadow(shade, panel, .56, height + .145);
    }
  }
  deflector(.337, .053, true);
  deflector(-.415, -.213, true);
  for (const side of sides) {
    const x = side * .095;
    deflector(x, .025, false);
    stripe(x, .04, x, .45, 2.18, 0x20262c);
    for (const sign of sides) {
      const rail = x + sign * .0037;
      stripe(rail, .04, rail, .45, .19, 0xafb6b1, .082);
    }
    for (let j = 0; j < 17; j++) {
      const v = .045 + j * .024;
      stripe(x - .006, v, x + .006, v, .21, zinc, .096);
      stripe(x * 1.31, v, x * 1.37, v, .38, ivory);
    }
    stripe(x * 1.55, .08, x * 1.55, .446, 1, yellow);
    stripe(.032 + x, -.46, -.293 + x, .138, 1.34, ivory, .092);
    for (let i = 0; i < 7; i++)
      stripe(x * .84, .433 - i * .022, x, .448 - i * .022, .8, ivory, .1);
    for (let i = 0; i < 4; i++) {
      const z = -.24 + i * .099;
      stripe(side * .382, z, side * .45, z, .88, yellow);
      detail.box(...onDeck(side * .41, z, -3.4), 5, 1.7, 8, zinc, -heading);
    }
  }
  for (let i = 0; i < 18; i++) stripe(...runway(i / 18), ...runway((i + .61) / 18), 1.15, yellow, .125);
  for (let i = 0; i < 4; i++) {
    const [x, z] = runway(.145 + i * .037);
    stripe(x - .087, z - .003, x + .087, z + .003, .72, 0x202931, .093);
  }
  for (let i = 0; i < 6; i++) {
    const x = (i - 2.5) * .032;
    stripe(x, -.479, x, -.457, 2.6, ivory);
  }
  for (const side of sides) steel.box(...onDeck(side * .11, .482, -2.7), 5, 2, 6, slate, -heading);

  // The rim narrows sharply towards the bow. Hang the platform brackets
  // from its real intersections, not from the rectangular landing bounds.
  const along = ([x, , z]) => ((x - centerX) * s + (z - centerZ) * c) / length;
  for (const v of [-.254, -.061, .143, .265, .347, .441]) {
    const cuts = [];
    for (const [a, b] of border.values()) {
      const lo = along(a), hi = along(b);
      if ((lo > v) === (hi > v)) continue;
      const [x, , z] = lerp3(a, b, (v - lo) / (hi - lo));
      cuts.push(((x - centerX) * c - (z - centerZ) * s) / width);
    }
    if (cuts.length < 2) continue;
    for (const side of sides) {
      const rim = side < 0 ? min(...cuts) : max(...cuts);
      const u = side * max(.246, abs(rim) + .025), lengthwise = v > .4 ? .008 : .015;
      const near = v - lengthwise, far = v + lengthwise;
      steel.beam(onDeck(u, near, -.82), onDeck(u, far, -.82), 5.6, 1.13, 0x8d9695);
      for (const t of [near, v, far]) {
        steel.beam(onDeck(rim, t, -4), onDeck(u, t, -1.24), 1.26, 1.55, zinc);
        detail.beam(onDeck(u + side * .013, t, -.38), onDeck(u + side * .013, t, 1.04), .17, .17, ivory);
      }
      detail.beam(onDeck(u + side * .013, near, .98), onDeck(u + side * .013, far, .98), .24, .24, ivory);
      if (v === .347 || v < -.15) radome(art, onDeck(u, v, -.25), 2.45);
      else {
        steel.box(...onDeck(u, v, .91), 3.6, 2.3, 6.7, 0x819198, -heading);
        detail.box(...onDeck(u, v, 2.1), 3.8, .32, 6.91, ivory, -heading);
      }
      lights.box(...onDeck(u, near, .33), .96, .76, 1.5, side < 0 ? 0xff6237 : 0x46ffb5);
    }
  }
}

// Loft the surveyed waterline into the flight-deck rim. The forefoot
// rounds into the stem below the overhang instead of one flat triangle.
function hull({ skin, steel, detail, shade, wash }, surface, border, waterline) {
  const { centerX, centerZ, heading, height, length } = surface;
  const c = cos(heading), s = sin(heading);
  const local = ([x, y, z]) => [(x - centerX) * c - (z - centerZ) * s, y, (x - centerX) * s + (z - centerZ) * c];
  const world = (x, y, z) => [centerX + x * c + z * s, y, centerZ - x * s + z * c];
  const keel = waterline.map(local), rim = [...border.values()].flat().map(local);
  const { x: mid, z: centre, d, y: sea } = bounds(keel);
  const angle = p => atan2(p[2] - centre, p[0] - mid);
  keel.sort((a, b) => angle(a) - angle(b));
  // The stern is raked: its extreme station is one corner, not a beam.
  const bow = bounds(rim.filter(p => p[2] > length * .49));
  const stern = bounds(rim.filter(p => p[2] < -length * .46));
  function section([x, , z]) {
    const t = z / length + .5, end = t > .99 ? bow : t < .04 ? stern : null;
    const side = end?.w ? clamp(2 * (x - end.x) / end.w, -1, 1) : Math.sign(x - mid);
    const u = centre + d * (t * .936 - .499);
    const cuts = [];
    perimeter(keel, (a, b) => {
      if ((a[2] > u) !== (b[2] > u)) cuts.push(mix(a[0], b[0], (u - a[2]) / (b[2] - a[2])));
    });
    const left = min(...cuts), right = max(...cuts);
    const foot = mix(left, right, .5 + side * .5);
    const stem = u + (end === bow ? d * .063 * (1 - side ** 2) : 0);
    const plate = (y, flare = y) => world(mix(foot, x, flare), mix(sea, height, y), mix(stem, z, y ** 1.4));
    const edge = r => world(foot + side * r, sea + .075,
      stem + r * (end === bow ? 1.42 - side ** 2 : end === stern ? -1 : t ** 4 * .42));
    return { plate, edge };
  }
  const plates = [[0, 0], [.055, .035, 0x9d4534], [.105, .073, 0x202d37], [.45, .32, 0x8c9da3],
    [.478, .34, 0xc0c7bd], [.736, .67, 0xa8b6b9], [.8, .8, 0x425463], [1, 1, 0x81949c]];
  for (const [a, b] of border.values()) {
    const p = local(a), q = local(b), front = min(p[2], q[2]) > length * .49;
    const n = Math.ceil(distance(a, b) / (front ? 5 : 12));
    let last = section(p);
    for (let i = 1; i <= n; i++) {
      const next = section(lerp3(p, q, i / n));
      // A transverse deck notch can converge to a single waterline point.
      const shared = distance(last.plate(0), next.plate(0)) < .001;
      for (let k = 1; k < plates.length; k++) {
        const [v, f, tint] = plates[k], [u, e] = plates[k - 1];
        const panel = [last.plate(u, e), next.plate(u, e), next.plate(v, f), last.plate(v, f)];
        const repair = k === 5 && i % 5 === 3 || k === 3 && i % 7 === 2;
        skin.face(k === 1 && shared ? panel.slice(1) : panel, repair ? 0x90a0a7 : tint);
      }
      if (!shared) {
        shade.face([last.edge(-.4), next.edge(-.4), next.edge(6), last.edge(6)], 0x0e343e, [.69, .69, 0, 0]);
        wash.face([last.edge(.1), next.edge(.1), next.edge(12), last.edge(12)], 0xb5e4da, [.61, .61, 0, 0]);
        wash.face([last.edge(1), next.edge(1), next.edge(5), last.edge(5)], 0xd9f4f0, [.64, .64, 0, 0]);
      }
      steel.beam(last.plate(.8), next.plate(.8), 2.9, 1.15, zinc);
      if (!front && i % 2) {
        const a = last.plate(.704, .636), b = next.plate(.704, .636);
        detail.beam(lerp3(a, b, .2), lerp3(a, b, .84), .62, 1.16, slate);
      }
      if (i % (front ? 2 : 3) === 0) {
        detail.beam(next.plate(.56, .47), next.plate(.8), 1.35, 1.18, 0x627780);
        steel.beam(next.plate(.8), next.plate(.97), 1.08, 1.34, 0xc3c7bc);
      }
      last = next;
    }
  }
}

function carrier(art, { mesh, maxY }, surface) {
  const { skin, deck, steel, lights, detail, shade } = art, { height, length, width } = surface;
  const border = new Map(), island = [], waterline = new Set();
  for (const { vertices } of mesh.faces) {
    if (vertices.length !== 3) continue;
    const points = vertices.map(i => xyz(mesh.vertices[i]));
    if (points.some(p => p[1] > height + .01)) {
      island.push(...points);
      continue;
    }
    if (points.some(p => p[1] < height - .01)) {
      for (const i of vertices) if (mesh.vertices[i].y < height - .01) waterline.add(i);
      continue;
    }
    const [a, b, c] = points;
    const area = abs((a[0] - b[0]) * (c[2] - b[2]) - (a[2] - b[2]) * (c[0] - b[0])) / 2;
    if (area < width * length * .001) continue; // Superseded flush paint.
    deck.face(points, 0x474e56, surface);
    shade.face(points.map(p => sunlight(p, .05)), 0x0d293a, [.39, .39, .39]);
    perimeter(vertices, (i, j) => {
      const key = `${min(i, j)}:${max(i, j)}`;
      if (!border.delete(key)) border.set(key, [xyz(mesh.vertices[i]), xyz(mesh.vertices[j])]);
    });
  }
  if (waterline.size >= 3) hull(art, surface, border, [...waterline].map(i => xyz(mesh.vertices[i])));
  for (const [a, b] of border.values()) {
    steel.beam(raised(a, -2.4), raised(b, -2.4), 2.3, 4.6, slate);
    steel.beam(raised(a, -.42), raised(b, -.42), 2.5, .69, ivory);
    for (let i = 0, n = Math.ceil(distance(a, b) / 19); i < n; i++) {
      const p = lerp3(a, b, i / n);
      steel.box(...raised(p, -4.6), 3.4, 4.2, 3.4, zinc);
      lights.box(...raised(p, -.19), 1.31, .28, 1.31, 0x79e8fa);
    }
  }
  flightDeck(art, surface, border);
  if (!island.length) return;
  const { x, z, w, d } = bounds(island), h = maxY - height;
  const rim = (t, k) => octagon(x, height + h * t, z, w * k, d * k, .13);
  const c = cos(surface.heading), s = sin(surface.heading);
  const cast = rim(0, .69).concat(rim(.6, 1)).map(p => {
    const [a, y, b] = sunlight(p, height + .135);
    const excess = max(0, (a - surface.centerX) * c - (b - surface.centerZ) * s - width * .494);
    return [a - excess * c, y, b + excess * s];
  });
  shadow(shade, cast, .54, height + .135);
  wrap(skin, rim(0, .69), rim(.15, .71), 0x8f9ca3);
  wrap(skin, rim(.15, .71), rim(.21, .71), slate);
  wrap(skin, rim(.21, .71), rim(.28, .72), 0xaeb8ba);
  perimeter(rim(.28, .72), (a, b, i) => {
    if (i % 2) return;
    for (let j = 1; j < 9; j++) {
      const p = lerp3(a, b, j / 9);
      detail.beam(p, raised(p, -.19 * h), .55, .61, zinc);
    }
  });
  for (const t of [.28, .44]) {
    wrap(skin, rim(t, 1), rim(t + .04, 1), 0xa8b0b1);
    skin.face(rim(t, 1), slate);
    skin.face(rim(t + .04, 1), zinc);
    cab(art, rim(t + .04, .84), rim(t + .16, .97), 6);
    perimeter(rim(t + .04, 1), (a, b) => {
      detail.beam(a, raised(a, 1.35), .21, .21, slate);
      detail.beam(raised(a, 1.35), raised(b, 1.35), .26, .25, ivory);
    });
  }
  skin.face(rim(.6, 1), zinc);
  wrap(skin, rim(.6, .33), rim(.76, .145), 0x83959e);
  skin.face(rim(.76, .145), slate);
  radar(art, x, height + .76 * h, z, h * .24, .32);
  steel.box(x, height + .745 * h, z, w * .9, .93, 2.62, slate);
  for (const side of sides) {
    const a = x + side * w * .3;
    steel.beam([a, height + h * .74, z], [x, height + h * .62, z], .62, .67, ivory);
    const mast = [a, height + .6 * h, z - d * .29];
    steel.beam(mast, raised(mast, h * .29), .81, .81, zinc);
    lights.box(...raised(mast, h * .29), 1.06, 1.06, 1.06, 0xff492a);
    for (let j = 0; j < 3; j++)
      detail.box(...raised(mast, h * (.155 + .044 * j)), 6.7 - 1.1 * j, .37, .6, ivory);
    radome(art, [a, height + .6 * h, z + .23 * d], side < 0 ? 4.4 : 3.6);
  }
}

function atAirfield({ x, z }, strips) {
  return strips.some(({ centerX, centerZ, heading, width, length }) => {
    const a = x - centerX, b = z - centerZ, c = cos(heading), s = sin(heading);
    return hypot(max(0, abs(a * c - b * s) - width / 2), max(0, abs(a * s + b * c) - length / 2)) < 1200;
  });
}

function groundDetail(id) {
  return id === 36 || id === 37 || id >= 39 && id <= 47 || id === 59 || id === 60 || id === 66 ||
    id >= 68 && id <= 81 || id >= 83 && id <= 85 || id === 87 || id >= 91 && id <= 101 ||
    id === 105 || id === 106 || id >= 109 && id <= 132;
}

export function planOriginalAccess(plan) {
  const sections = [], approaches = [], courts = new Map();
  for (const object of plan.objects) {
    const { id, mesh } = object;
    if (!mesh.faces?.length) continue;
    if (id >= 48 && id <= 57 || id === 133) {
      const spans = bridgeSections(object);
      if (spans.length) {
        object.crossing = true;
        sections.push(...spans);
      }
    } else if (id === 102 || id === 103 || id === 90) {
      const site = buildingSite(object), tower = id !== 90;
      if (!site || !tower && !atAirfield(site, plan.strips)) continue;
      const court = courtSite(plan, object, site, tower);
      if (court) courts.set(object, court);
    }
  }
  const spans = joinSpans(sections);
  for (const span of spans) {
    const { a, b } = span;
    if (a[1] < 1 && b[1] > 1) approaches.push(shoreRoad(plan, a, b, span));
    if (b[1] < 1 && a[1] > 1) approaches.push(shoreRoad(plan, b, a, span));
  }
  return { spans, approaches, courts };
}

function populate(GE, art, plan) {
  const { spans, approaches, courts } = plan.access;
  const ink = new GE.Color();
  const counts = { towers: 0, hangars: 0, buildings: 0, landmarks: 0, carriers: 0,
    groundDetails: 0, retainedMeshes: 0 };
  function retain(mesh) {
    for (const face of mesh.faces) {
      const points = face.vertices.map(i => xyz(mesh.vertices[i]));
      for (const triangle of triangulate(points))
        art.skin.face(triangle.map(i => points[i]), ink.setRGB(...face.colour));
    }
    counts.retainedMeshes++;
  }
  for (const object of plan.objects) {
    const { id, mesh, maxY, minY } = object;
    // The terrain and strip layers already own the flat parcels, street
    // centre lines, runway slabs and threshold lettering. The line-only
    // distance proxies must not cross the detailed bridge models either.
    if (groundDetail(id) && maxY - minY <= 1 || id === 67 || id === 88) {
      counts.groundDetails++;
    } else if (mesh.name === 'Original carrier' && plan.deck) {
      carrier(art, object, plan.deck);
      counts.carriers++;
    } else if (object.crossing) {
      continue;
    } else if (id === 65) {
      antenna(art, object);
      counts.landmarks++;
    } else if (id === 58 || id === 86 || id === 104) {
      const site = buildingSite(object);
      if (site) {
        hill(art, object, site);
        counts.landmarks++;
      } else retain(mesh);
    } else if ([61, 62, 63, 64, 90, 102, 103, 107, 108].includes(id)) {
      const site = buildingSite(object);
      if (!site) { retain(mesh); continue; }
      if (!plan.isWater(site.x, site.z)) contact(art, site);
      if (id === 102 || id === 103) {
        serviceCourt(art, site, courts.get(object));
        controlTower(art, site);
        counts.towers++;
      } else if (id === 90 && atAirfield(site, plan.strips)) {
        serviceCourt(art, site, courts.get(object));
        hangar(art, site, counts.hangars++ % 2 === 0);
      } else if (id === 62 || id === 64) {
        if (id === 62) pyramid(art, site);
        else beacon(art, site);
        counts.landmarks++;
      } else {
        shadow(art.shade, site.foot.concat(site.foot.map(p => raised(p, site.h))), .42);
        // Repeated city sites extend hundreds of kilometres beyond the
        // airfields. Keep their silhouettes, not individual roof grilles.
        const near = plan.strips.some(s => hypot(s.centerX - site.x, s.centerZ - site.z) < 45000);
        cityBlock(art, site, abs(round(site.x * 17 + site.z * 31)), near);
        counts.buildings++;
      }
    } else retain(mesh);
  }
  for (const span of spans) bridge(art, span, plan.isWater);
  for (const approach of approaches) abutment(art, approach);
  return { ...counts, bridgeSpans: spans.length };
}

export function buildOriginalStructures(GE, plan, assets) {
  const group = new GE.Group(), cube = new GE.BoxGeometry();
  group.name = 'Flight / original structures';
  const weather = GE.makeWeather(761, 4), metal = GE.makeResponse(613, 'metal', 4);
  const plaster = GE.makeResponse(457, 'plaster', 4), facade = facadeSheet(GE, 4);
  const maps = [weather, metal, plaster, facade];
  metal.repeat.set(.16, .16);
  const solid = options => new GE.MeshStandardMaterial({ vertexColors: true, side: GE.DoubleSide, ...options });
  const materials = {
    wall: solid({ map: facade, roughness: .48, metalness: .15 }),
    roof: solid({ roughness: .77 }), skin: solid({ roughness: .65, metalness: .18 }),
    deck: solid({ roughness: .84 }), glass: solid({ roughness: .24, metalness: .31 }),
    rock: solid({ roughness: .91, map: assets?.gravel ?? null, transparent: true, side: GE.FrontSide, alphaTest: .01 }),
    steel: new GE.MeshStandardMaterial({ roughness: .55, metalness: .26 }),
    lights: new GE.MeshBasicMaterial({ toneMapped: false }),
    shade: new GE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false,
      side: GE.DoubleSide, forceSinglePass: true }),
    current: solid({ map: weather, transparent: true, depthWrite: false, side: GE.FrontSide, roughness: .84 }),
    wash: new GE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false,
      side: GE.DoubleSide, forceSinglePass: true, map: weather }),
  };
  let hardware, high = true, disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    for (const mesh of group.children) {
      if (mesh.isInstancedMesh) mesh.dispose();
      else mesh.geometry.dispose();
    }
    group.clear();
    hardware = null;
    cube.dispose();
    for (const material of Object.values(materials)) material.dispose();
    for (const map of maps) map.dispose();
  }
  try {
    GE.applyOutdoorResponse(materials.wall, plaster, weather, .39);
    applyBuildingFinish(materials.wall, false);
    GE.applyOutdoorResponse(materials.skin, metal, weather, .43);
    GE.applyOutdoorResponse(materials.rock, metal, weather, .74);
    currentFinish(materials.current);
    materials.wash.customProgramCacheKey = () => 'harbor-wash';
    materials.wash.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
        vec4 tide = texture2D(map, vMapUv * .038);
        vec4 chop = texture2D(map, mat2(.106, .088, -.088, .106) * vMapUv + .58 * tide.gb);
        vec4 spray = texture2D(map, vMapUv * .47 + .21 * chop.gr);
        float foam = smoothstep(.43, .67, .38 * tide.r + .43 * chop.b + .19 * spray.g);
        diffuseColor.a *= .065 + .92 * foam;
      `);
    };
    if (assets?.concrete) {
      GE.applyOutdoorGround(materials.roof, assets, 'concrete');
      applyBuildingFinish(materials.roof, true);
      GE.applyOutdoorGround(materials.deck, assets, 'asphalt');
    }
    if (plan.deck) nonSkid(GE, materials.deck, weather, plan.deck);
    const art = { detail: fittings(GE, cube, materials.steel) };
    for (const [name, material] of Object.entries(materials)) {
      material.name = `Flight / harbor ${name}`;
      art[name] = name === 'steel' || name === 'lights' ? fittings(GE, cube, material) : sheet(GE, material, name);
    }
    const counts = populate(GE, art, plan);
    const extras = art.detail.items.length;
    for (const [name, layer] of Object.entries(art)) {
      // Store small fittings after the silhouette in the same draw.
      if (name === 'detail') continue;
      const mesh = name === 'steel' ? layer.build(art.detail.items) : layer.build();
      if (!mesh) continue;
      mesh.name = `Flight / harbor ${name}`;
      mesh.castShadow = name === 'wall' || name === 'skin' || name === 'roof';
      mesh.receiveShadow = name !== 'current' && !mesh.material.isMeshBasicMaterial;
      if (name === 'wash') mesh.renderOrder = 1;
      if (name === 'steel') {
        hardware = mesh;
        hardware.computeBoundingSphere();
      }
      group.add(mesh);
    }
    return {
      group, dispose,
      setQuality(next) {
        if (disposed || next === high) return;
        high = next;
        if (hardware) hardware.count = hardware.instanceMatrix.count - (high ? 0 : extras);
        for (const texture of maps) {
          texture.anisotropy = high ? 4 : 2;
          texture.needsUpdate = true;
        }
      },
      diagnostics() {
        return { ...counts, batches: group.children.length, details: high && !disposed ? extras : 0 };
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
