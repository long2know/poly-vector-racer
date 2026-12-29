import { seattleSidewalks } from '../world-ground-roads.js';

// Walk the actual paved approaches. A junction setback can run past several
// short centreline segments before the first pair of sidewalks reappears.
function approaches(terrain, tiles, player) {
  const roads = terrain.roads;
  if (!roads?.groundIndex) return [];
  const nodes = new Map(), entries = new Set(), mouths = [];
  for (const tile of tiles) for (const segment of roads.groundBucket(tile) ?? []) {
    if (!seattleSidewalks[segment.kind] || entries.has(segment)) continue;
    entries.add(segment);
    for (const arm of [segment.a, segment.b]) if (arm.trim) {
      const key = arm.point.join('/');
      nodes.set(key, (nodes.get(key) ?? 0) + 1);
    }
  }
  for (const { a, b, kind, length, spans } of entries) for (const arm of [a, b]) {
    if (!arm.skip || !spans?.length) continue;
    const cut = arm === a ? spans[0][0] : length - spans.at(-1)[1];
    if (Math.abs(cut - arm.skip) > .01) continue;
    let start = arm;
    for (let i = 0; i < 64 && !start.trim && start.continues; i++) start = start.continues.other;
    if (!(nodes.get(start.point.join('/')) >= 3)) continue;
    const { dx, dz, point, other } = arm, { inner, outer } = seattleSidewalks[kind];
    const x = point[0] + cut * dx, z = point[1] + cut * dz;
    const distance = Math.hypot(x - player.x, z - player.z);
    if (distance > 152) continue;
    const t = (cut - arm.cut) / (length - arm.cut - other.cut);
    const mx = arm.mx * (1 - t) - t * other.mx, mz = arm.mz * (1 - t) - t * other.mz;
    const at = (u, v) => [x + mx * u + dx * v, z + mz * u + dz * v];
    // Skip clipped walks, bridge/freeway masks and very skewed mitres.
    if (Math.hypot(mx, mz) > 1.12 ||
        ![-1, 1].every(sign => terrain.hasVisibleSidewalk(...at(sign * (inner + outer) / 2, .28)))) continue;
    mouths.push({ at, arm, inner, outer, kind, distance });
  }
  return mouths.sort((a, b) => a.distance - b.distance);
}

// All markings are narrower than one finest cell. Split where they cross
// a 32 m edge or its SW-NE diagonal, so even a stop bar sits on the road.
function drape(corners, emit) {
  let parts = [corners];
  for (const axis of [p => p[0], p => p[1], p => p[0] - p[1]]) {
    const cut = 32 * Math.ceil(Math.min(...corners.map(axis)) / 32);
    if (cut >= Math.max(...corners.map(axis))) continue;
    const split = [];
    for (const polygon of parts) {
      const left = [], right = [];
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i], b = polygon[(i + 1) % polygon.length], u = axis(a) - cut, v = axis(b) - cut;
        if (u <= 0) left.push(a);
        if (u >= 0) right.push(a);
        if (u * v >= 0) continue;
        const t = u / (u - v);
        const p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
        left.push(p); right.push(p);
      }
      if (left.length >= 3) split.push(left);
      if (right.length >= 3) split.push(right);
    }
    parts = split;
  }
  for (const polygon of parts) for (let j = 2; j < polygon.length; j++) {
    emit(polygon[0]); emit(polygon[j]); emit(polygon[j - 1]);
  }
}

export function buildJunctions(art, stats) {
  const { GE, steel, stone, group, assets } = art;
  const black = art.material('signal housing', 0x263032);
  const amber = art.material('signal rims', 0xce8726);
  const reflector = art.material('signal glass', 0x3bbe92, { emissive: 0x1acd90, emissiveIntensity: .82 });
  const masts = art.stock('junction signals', 16, b => {
    b.cylinder(stone, [0, .11, 0], .31, .46, [0, 1, 0], 8);
    b.turned(steel, [0, 0, 0], [0, 1, 0], [[.176, .24], [.141, .76], [.088, 7.24], [0, 7.31]], 10);
    b.cylinder(steel, [4.15, 6.81, 0], .103, 8.3, [1, 0, 0], 8, .066);
    b.cylinder(steel, [1.28, 6.35, 0], .056, 2.8, [2.56, 1, 0], 6);
    for (const x of [3.75, 7.8]) {
      b.cylinder(steel, [x, 6.64, 0], .052, .39, [0, 1, 0], 6);
      b.box(amber, [x, 5.89, 0], [.55, 1.32, .23]);
      b.box(black, [x, 5.89, -.12], [.47, 1.23, .053]);
      b.box(steel, [x, 5.89, .127], [.34, 1.1, .042]);
      for (const i of [-1, 0, 1]) {
        const y = 5.89 + i * .39;
        b.cylinder(i === -1 ? reflector : steel, [x, y, -.158], .143, .03, [0, 0, 1], 12);
        b.box(black, [x, y + .145, -.23], [.32, .041, .226]);
      }
    }
    b.box(black, [.24, 2.64, 0], [.48, .58, .49]);
    for (const y of [2.5, 2.7]) b.box(amber, [.24, y, -.251], [.29, .043, .02]);
    b.box(amber, [0, 1.25, .14], [.19, .36, .105]);
  });
  const paint = art.material('crosswalk paint', 0xe6e2d5, { side: GE.DoubleSide });
  GE.applyOutdoorGround(paint, assets, 'marking');
  const geometry = new GE.BufferGeometry();
  for (const [key, size] of [['position', 3], ['normal', 3], ['uv', 2]])
    geometry.setAttribute(key, new GE.Float32BufferAttribute(6144 * size, size).setUsage(GE.DynamicDrawUsage));
  const { position, normal, uv } = geometry.attributes;
  const stripes = new GE.Mesh(geometry, paint);
  stripes.name = 'Drive / crossing paint';
  stripes.receiveShadow = true;
  group.add(stripes);
  return (terrain, tiles, player, streetClear, high) => {
    const posts = [];
    let n = 0, count = 0, valid;
    function emit([x, z]) {
      if (!valid) return;
      const h = terrain.visualSample(x, z, 8);
      valid = Number.isFinite(h) && n < position.count && terrain.visibleSidewalksAt(terrain.visualTileAt(x, z, 8)) &&
        !terrain.isWater(x, z);
      if (!valid) return;
      position.setXYZ(n, x, h + .112, -z);
      uv.setXY(n, x, z);
      normal.setXYZ(n++, 0, 1, 0);
    }
    for (const { at, arm, inner, outer, kind } of approaches(terrain, tiles, player)) {
      if (count >= (high ? 24 : 12)) break;
      valid = true;
      const before = n, pairs = kind === 'arterial' ? 8 : 5;
      function line(u, v, w, h) {
        drape([at(u, v), at(u + w, v), at(u + w, v + h), at(u, v + h)], emit);
      }
      const step = (inner - .89) / pairs;
      for (let i = -pairs; i < pairs; i++) line((i + .21) * step, -3.37, step * .58, 3.18);
      line(.41, .73, inner - 1.35, .38);
      if (!valid) { n = before; continue; }
      count++;
      if (!streetClear || kind !== 'arterial' || posts.length >= (high ? 16 : 8)) continue;
      const [x, z] = at(outer + .54, 1.42);
      if (!streetClear(x, z, .68) || terrain.hasVisibleSidewalk(x, z) || terrain.isWater(x, z)) continue;
      const h = terrain.visualSample(x, z, 8);
      if (Number.isFinite(h)) posts.push(new GE.Matrix4().makeRotationY(Math.atan2(-arm.dx, arm.dz)).setPosition(x, h, -z));
    }
    geometry.setDrawRange(0, n);
    stripes.visible = n > 0;
    for (const buffer of [position, normal, uv]) {
      buffer.clearUpdateRanges();
      if (n) buffer.addUpdateRange(0, n * buffer.itemSize);
      buffer.needsUpdate = true;
    }
    geometry.boundingSphere = null;
    masts(posts);
    stats.crossings = count;
    stats.signals = posts.length;
    return posts;
  };
}
