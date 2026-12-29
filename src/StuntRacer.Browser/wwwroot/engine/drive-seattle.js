import { lerp3 } from './math.js';
import { buildJunctions } from './seattle-junctions.js';

function pedestrians(art, stats, high, replaced) {
  const { GE, group } = art, people = new GE.Group();
  group.add(people);
  people.name = 'Drive / sidewalk pedestrians';
  const limit = 12;
  let figures;
  try {
    figures = GE.createFigures(people, high, limit);
    art.kits.push(figures);
  } catch (error) { stats.figureError = String(error); }
  return ({ walkers, eye, seconds, materialOrigin: [ox, oz] = [0, 0] }) => {
    replaced.clear();
    stats.pedestrians = 0;
    people.visible = false;
    if (!figures || stats.figureError || !walkers?.length) return;
    try {
      figures.begin(seconds, { x: eye[0] + ox, y: eye[1], z: -eye[2] - oz });
      for (const walker of walkers) {
        // Outdoor has no per-person fade. Leave the native yielding fade
        // intact and retire only opaque actors submitted in this frame.
        if (walker.opacity < 1 || replaced.size === limit) continue;
        const { id, x, y, z, yaw, speed, phase, scale } = walker;
        figures.place({ id, x, y, z: -z, yaw, speed, distance: phase * 1.25 * scale / (2 * Math.PI) });
        replaced.add(walker);
      }
      figures.end();
      people.visible = replaced.size > 0;
      stats.pedestrians = replaced.size;
    } catch (error) {
      replaced.clear();
      stats.figureError = String(error);
    }
  };
}

// The sidewalk layer is already clipped to the displayed dry terrain and
// has setbacks for junctions, freeways and bridges. Never plant on a GPS line.
export function buildSeattleStreets(art, stats, high) {
  const { GE, group, steel, lens, enamel, stone } = art;
  const replaced = new Set(), show = pedestrians(art, stats, high, replaced);
  const junctions = buildJunctions(art, stats);
  const lamps = art.stock('sidewalk lanterns', 64, b => {
    b.cylinder(stone, [0, .073, 0], .174, .146, [0, 1, 0], 8, .192);
    b.turned(steel, [0, .146, 0], [0, 1, 0],
      [[.126, 0], [.115, .63], [.078, .76], [.052, 4.96], [.221, 5.16]], 8);
    b.cylinder(enamel, [0, .78, 0], .124, .13, [0, 1, 0], 8);
    b.cylinder(lens, [0, 5.55, 0], .321, .49, [0, 1, 0], 8, .213);
    b.cylinder(steel, [0, 5.894, 0], .073, .212, [0, 1, 0], 8, .47);
    for (const x of [-1, 1]) for (const z of [-1, 1])
      b.cylinder(steel, [x * .195, 5.55, z * .195], .021, .55, [x * .083, .49, z * .083], 5);
    for (const y of [3.22, 4.63]) b.box(steel, [0, y, .47], [.065, .064, 1.016]);
    b.box(enamel, [0, 3.92, .548], [.033, 1.37, .79]);
    for (const y of [3.47, 3.66, 4.41]) b.box(lens, [0, y, .548], [.05, .04, .65]);
    b.cylinder(lens, [0, 4.05, .548], .191, .044, [1, 0, 0], 12);
  });
  const benches = art.stock('verge benches', 24, b => {
    for (const x of [-.76, .76]) {
      b.box(stone, [x, .162, 0], [.21, .52, .56]);
      b.box(steel, [x, .665, -.185], [.095, .52, .093]);
    }
    for (let i = 0; i < 4; i++) b.box(art.assets.wood, [0, .458, .146 * i - .219], [2, .074, .129]);
    for (let i = 0; i < 3; i++) b.box(art.assets.wood, [0, .625 + .124 * i, -.24], [2, .105, .051]);
  });
  const plant = art.grove(36);
  let anchor, revisions = [];
  function update(frame, high) {
    const { player: p, materialOrigin = [0, 0], terrain, streetClear } = frame;
    group.position.set(-materialOrigin[0], 0, materialOrigin[1]);
    show(frame);
    const cx = Math.floor(p.x / 64), cz = Math.floor(p.z / 64);
    const key = `${cx}/${cz}/${high}/${!!streetClear}`, radius = high ? 2 : 1;
    const cells = [], tiles = new Set();
    for (let x = cx - radius; x <= cx + radius; x++) for (let z = cz - radius; z <= cz + radius; z++) {
      const tile = terrain.visualTileAt(x * 64 + 32, z * 64 + 32, 8);
      if (tile && terrain.visibleSidewalksAt(tile)) tiles.add(tile);
      cells.push(tile && terrain.visibleSidewalksAt(tile)?.cells?.get(`${x}/${z}`));
    }
    if (key === anchor && cells.every((items, i) => items === revisions[i])) return;
    anchor = key;
    revisions = cells;
    const signals = junctions(terrain, tiles, p, streetClear, high);
    const candidates = [];
    for (const polygon of new Set(cells.flat())) {
      if (!polygon) continue;
      const [a, b, c, d] = polygon;
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const n = Math.round(Math.hypot(dx, dz) / 19);
      for (let i = 0; i < n; i++) {
        const t = (i + .5) / n;
        const left = lerp3(a, b, t), right = lerp3(d, c, t);
        const [x, z, lift] = lerp3(left, right, .14);
        const distance = (x - p.x) ** 2 + (z - p.z) ** 2;
        if (distance > (high ? 157 : 99) ** 2 || !terrain.hasVisibleSidewalk(x, z) ||
            (streetClear && !streetClear(x, z, .22))) continue;
        const ground = terrain.visualSample(x, z, 8);
        if (Number.isFinite(ground)) candidates.push({ x, y: ground + lift, z, distance, yaw: Math.atan2(dx, -dz) });
      }
    }
    const posts = [], trees = [], seats = [];
    for (const { x, y, z, yaw } of candidates.sort((a, b) => a.distance - b.distance)) {
      const seed = Math.abs(Math.round(71 * x + 199 * z));
      if (signals.some(({ elements: e }) => Math.hypot(e[12] - x, e[14] + z) < 4.5)) continue;
      if (posts.length < (high ? 64 : 32)) posts.push(new GE.Matrix4().makeRotationY(yaw).setPosition(x, y, -z));
      if (!streetClear) continue;
      // Pick the open bank, never the pedestrian band or a building. Seat
      // and trunk origins come from the visible facet, not its cached LOD.
      for (const side of [-1, 1]) {
        const d = side * (2.6 + seed % 3), u = x + d * Math.cos(yaw), v = z + d * Math.sin(yaw);
        const h = 4.4 + seed % 11 * .27, seat = seed % 4 === 1;
        if (!streetClear(u, v, seat ? 1.8 : h) || terrain.hasVisibleSidewalk(u, v) || terrain.isWater(u, v)) continue;
        const base = terrain.visualSample(u, v, 8);
        if (!Number.isFinite(base) || Math.abs(base - y) > 1.2) continue;
        if (seat && seats.length < (high ? 24 : 12)) {
          seats.push(new GE.Matrix4().makeRotationY(yaw - side * Math.PI / 2).setPosition(u, base, -v));
        } else if (!seat && trees.length < (high ? 36 : 18)) trees.push([u, base - .06, -v, h, false]);
        break;
      }
    }
    lamps(posts);
    benches(seats);
    plant(trees);
    stats.dressedSegments = posts.length;
    stats.fixtures = posts.length + seats.length + trees.length + signals.length;
    stats.trees = trees.length;
  }
  return { update, replaced };
}
