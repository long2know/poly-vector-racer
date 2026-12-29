import { clamp, mix } from './math.js';

const { abs, min, max, sin, cos } = Math;
const runout = 225;
function ease(x, a, b) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// Spend the samples on the visible slopes. Keep both the exact extent of
// the supplied land quad and a level run-out around the whole route.
function samples(lo, hi, first, last) {
  const a = clamp(first - runout, lo, hi), b = clamp(last + runout, lo, hi);
  const n = Math.min(96, Math.ceil((b - a) / 9)), axis = [a];
  for (let i = 1; i <= n; i++) axis.push(mix(a, b, i / n));
  for (let i = 1; axis[0] > lo || axis.at(-1) < hi; i++) {
    const d = 6 + .16 * max(0, i - 38) ** 2;
    if (axis[0] > lo) axis.unshift(max(lo, axis[0] - d));
    if (axis.at(-1) < hi) axis.push(min(hi, axis.at(-1) + d));
  }
  return axis;
}

export function buildRidges(art, stats, track, land) {
  if (!land || land.length < 60 || land[9] !== 3) return false;
  const { GE, assets } = art, datum = land[1];
  let west = Infinity, east = -Infinity, near = Infinity, far = -Infinity;
  for (const [i, p] of track.points.entries()) {
    const edge = p.edge ?? track.edges?.[i];
    for (const v of edge ? [edge.left, edge.right] : [p]) {
      west = min(west, v.x);
      east = max(east, v.x);
      near = min(near, -v.z);
      far = max(far, -v.z);
    }
  }
  const xs = samples(land[0], land[20], west, east), zs = samples(-land[22], -land[2], near, far);
  const position = [], colors = [], uv = [], index = [], stride = xs.length;
  const ridge = track.name === 'Ridgeline Run', skyway = track.name === 'Skyway Sprint';
  const phase = track.length % 19, gain = ridge ? 1.24 : skyway ? .87 : 1;
  for (const [j, z] of zs.entries()) for (const [i, x] of xs.entries()) {
    const d = Math.hypot(max(0, west - x, x - east), max(0, near - z, z - far));
    const u = x + 33 * sin(.017 * z + phase) + 9 * cos(.053 * x + .018 * z);
    const v = z + 26 * cos(.012 * x - .006 * z) + phase;
    const spur = .5 + .21 * cos(.033 * u - .012 * v) + .19 * sin(.026 * v + .029 * u)
      + .1 * cos(.063 * u + .054 * v);
    const spine = .5 + .24 * cos(.013 * u + .007 * v) + .17 * sin(.009 * u - .02 * v)
      + .09 * cos(.036 * u + .021 * v);
    const rise = (9 + 45 * spur) * ease(d, runout, runout + 84)
      + (24 + 106 * spine) * ease(d, runout + 64 + spur * 60, runout + 220);
    const dry = .5 + .27 * sin(.067 * u + .05 * z) + .15 * cos(.11 * z) + .08 * sin(.23 * x - .17 * z);
    const aerial = ease(d, 115, 414), rock = ease(spine, .59, .91) * aerial;
    const sun = .76 + .32 * dry;
    colors.push(sun * mix(.65 + (skyway ? .68 : .37) * dry, .41 + rock, aerial),
      sun * mix(.88, .48 + .29 * rock, aerial), sun * mix(1.05, 1.15 + rock, aerial));
    uv.push(.91 * x - .41 * z + 2 * sin(.064 * u), .41 * x + .91 * z + 3 * cos(.042 * v));
    const k = position.length / 3;
    position.push(x, datum + gain * rise, z);
    if (i && j) index.push(k - stride - 1, k - 1, k - stride, k - stride, k - 1, k);
  }
  const g = new GE.BufferGeometry();
  g.setAttribute('position', new GE.Float32BufferAttribute(position, 3));
  g.setAttribute('color', new GE.Float32BufferAttribute(colors, 3));
  g.setAttribute('uv', new GE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  const grass = art.material('meadow and ridges', 0xffffff, { vertexColors: true, roughness: .95 });
  GE.applyOutdoorGround(grass, { ...assets, gravel: assets.grass }, 'grass');
  const mesh = new GE.Mesh(g, grass);
  mesh.name = 'Drive / meadow and ridges';
  mesh.receiveShadow = true;
  art.group.add(mesh);
  stats.terrainTriangles = index.length / 3;
  return true;
}
