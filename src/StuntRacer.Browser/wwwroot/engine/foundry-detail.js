import { buildFoundryHills } from './foundry-hills.js';
import { buildIronworks, paintFoundrySigns } from './foundry-works.js';
import { buildBents } from './foundry-bridge.js';
import { withRaceRival } from './racer-vehicles.js';

const iron = 0x364647, zinc = 0xa8b1b0, oxide = 0x934931, amber = 0xff912d;

// Repeated sections of the trestles, fences and buildings share one draw
// per stock section. Keep the bespoke masonry and castings in DressingBatch.
function stock(GE, root, name, geometry, material) {
  const parts = [], ink = new GE.Color(), size = new GE.Vector3(), up = new GE.Vector3(0, 1, 0);
  const x = new GE.Vector3(), y = new GE.Vector3(), z = new GE.Vector3();
  return {
    block(at, dimensions, color = 0xffffff, yaw = 0) {
      const m = new GE.Matrix4().makeRotationY(yaw).scale(size.fromArray(dimensions)).setPosition(...at);
      parts.push({ m, color });
    },
    span(a, b, w, h, color = 0xffffff) {
      z.fromArray(b).sub(x.fromArray(a));
      const length = z.length();
      z.normalize();
      if (Math.abs(z.y) > .9999) x.set(1, 0, 0);
      else x.crossVectors(up, z).normalize();
      y.crossVectors(z, x);
      const m = new GE.Matrix4().makeBasis(x, y, z).scale(size.set(w, h, length))
        .setPosition((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
      parts.push({ m, color });
    },
    finish() {
      const mesh = new GE.InstancedMesh(geometry, material, parts.length);
      mesh.name = `Foundry / ${name}`;
      parts.forEach(({ m, color }, i) => {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, ink.setHex(color));
      });
      parts.length = 0;
      root.add(mesh);
    },
  };
}

function workshop(GE, assets, high) {
  const root = new GE.Group(), batch = new GE.DressingBatch();
  root.name = 'Foundry Heights / ironworks valley';
  const maps = [], materials = [];
  function finish(name, props) {
    const material = new GE.MeshStandardMaterial({ name: `Foundry / ${name}`, ...props });
    materials.push(material);
    return material;
  }
  const metal = finish('steel', { roughness: .51, metalness: .49 });
  const timber = finish('oak', { map: assets.wood.map, color: 0xcfaa89, roughness: .93 });
  const bars = stock(GE, root, 'steelwork', new GE.BoxGeometry(), metal);
  const pipes = stock(GE, root, 'pipework', new GE.CylinderGeometry(1, 1, 1, 9).rotateX(Math.PI / 2), metal);
  const rails = stock(GE, root, 'paddock rails', new GE.BoxGeometry(), timber);
  const grass = finish('hay meadows', { vertexColors: true, roughness: .94 });
  const concrete = finish('cast stone', { color: 0xbcb6a3, roughness: .88 });
  const kerb = finish('painted kerb', { vertexColors: true, roughness: .78, side: GE.DoubleSide });
  // The meadow's exposed bed is matted turf, not the pale limestone used
  // on the yard roads. Don't change the shared kit's gravel for other draws.
  GE.applyOutdoorGround(grass, { ...assets, gravel: assets.grass }, 'grass');
  GE.applyOutdoorGround(concrete, assets, 'concrete');
  GE.applyOutdoorGround(kerb, assets, 'marking');
  const rolled = finish('rolled metal', { vertexColors: true, roughness: .53, metalness: .43, side: GE.DoubleSide });
  const wear = GE.makeWeather(9317, high ? 4 : 2), brushed = GE.makeResponse(183, 'metal', high ? 4 : 2);
  maps.push(wear, brushed);
  GE.applyOutdoorResponse(rolled, brushed, wear, .56);
  GE.applyOutdoorResponse(metal, brushed, wear, .42);

  function wall(material, at, size, period = 1, yaw = 0) {
    const g = new GE.BoxGeometry(...size);
    const { position: p, normal: n, uv } = g.attributes;
    for (let i = 0; i < p.count; i++) {
      const u = n.getX(i) ? p.getZ(i) : p.getX(i), v = n.getY(i) ? p.getZ(i) : p.getY(i);
      uv.setXY(i, u / period, v / period);
    }
    batch.add(material, g.rotateY(yaw), at);
  }

  function drum(material, at, top, bottom, length, sides, period = 1) {
    const g = new GE.CylinderGeometry(top, bottom, length, sides);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, uv.getX(i) * Math.ceil(Math.PI * (top + bottom) / period), uv.getY(i) * length / period);
    batch.add(material, g, at);
  }
  return {
    root, batch, assets, high, grass, concrete, kerb, rolled, wall, drum, finish, maps,
    box: bars.block, beam: bars.span, timber: rails.block,
    plank: (a, b, size) => rails.span(a, b, size, size),
    rod: (a, b, radius, color) => pipes.span(a, b, radius, radius, color),
    assemble() {
      batch.finish(root, 'Foundry / masonry and fittings');
      bars.finish();
      pipes.finish();
      rails.finish();
      root.traverse(node => {
        if (!node.isMesh || node.material === assets.wood || node.material === assets.leaves) return;
        node.receiveShadow = true;
        node.castShadow = node.material !== grass && !node.material.userData.noShadow;
      });
    },
    dispose() {
      root.removeFromParent();
      const geometry = new Set();
      root.traverse(node => {
        if (node.isInstancedMesh) node.dispose();
        if (node.geometry) geometry.add(node.geometry);
      });
      for (const g of geometry) g.dispose();
      for (const m of materials) m.dispose();
      for (const map of maps) map.dispose();
    },
  };
}

// Reflect only the supplied edge vertices. Outboard distances use the bank
// of that row; never reconstruct a second road from its sampled heading.
function edgeRow(p, { left, right }) {
  const dx = right.x - left.x, dy = right.y - left.y, dz = right.z - left.z;
  const span = Math.hypot(dx, dz);
  return {
    s: p.s, road: p.road, yaw: Math.atan2(dz, dx), span,
    at(side, out, up) {
      const origin = side < 0 ? left : right, t = side * out / span;
      return [origin.x + dx * t, origin.y + up + dy * t, -origin.z - dz * t];
    },
  };
}

function extrusions(GE, root, name, material) {
  const points = [], colors = [], uv = [], indices = [], ink = new GE.Color();
  function strip(a, b, side, profile, s1, color) {
    ink.setHex(color);
    let v = 0;
    for (let j = 1; j < profile.length; j++) {
      const start = profile[j - 1], end = profile[j];
      const t = v + Math.hypot(end[0] - start[0], end[1] - start[1]), i = points.length / 3;
      points.push(...a.at(side, ...start), ...a.at(side, ...end), ...b.at(side, ...end), ...b.at(side, ...start));
      for (let k = 0; k < 4; k++) colors.push(ink.r, ink.g, ink.b);
      uv.push(a.s, v, a.s, t, s1, t, s1, v);
      if (side > 0) indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
      else indices.push(i, i + 2, i + 1, i, i + 3, i + 2);
      v = t;
    }
  }
  function finish() {
    const g = new GE.BufferGeometry();
    g.setAttribute('position', new GE.Float32BufferAttribute(points, 3));
    g.setAttribute('color', new GE.Float32BufferAttribute(colors, 3));
    g.setAttribute('uv', new GE.Float32BufferAttribute(uv, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    const mesh = new GE.Mesh(g, material);
    mesh.name = `Foundry / ${name}`;
    root.add(mesh);
  }
  return { strip, finish };
}

function floodlight(art, p, side) {
  const at = (d, h) => p.at(side, d, h), { rod, box } = art;
  const base = at(1.06, -.95), head = at(1.06, 6.35);
  art.beam(at(.08, -.81), base, .36, .43, iron);
  rod(base, head, .095, iron);
  rod(base, at(1.06, .46), .164, zinc);
  rod(at(1.06, .45), at(1.06, .56), .18, amber);
  rod(at(1.06, 5.53), at(.46, 6.23), .042, zinc);
  rod(at(1.06, 6.18), at(1.06, 6.42), .13, zinc);
  rod(head, at(.31, 6.35), .075, iron);
  box(at(.47, 6.25), [.66, .19, 1.22], iron, p.yaw);
  box(at(.47, 6.17), [.73, .063, 1.29], zinc, p.yaw);
  box(at(.47, 6.131), [.55, .066, 1.09], 0xffedcd, p.yaw);
}

function gantry(art, p, panel) {
  const at = (x, y, ahead = 0) => {
    const [u, v, w] = p.at(1, x - p.span / 2, y);
    return [u - ahead * Math.sin(p.yaw), v, w - ahead * Math.cos(p.yaw)];
  };
  const end = p.span / 2 + .5;
  for (const side of [-1, 1]) {
    const x = side * end;
    for (const h of [.26, 1.99, 2.99, 4.87, 6.78])
      art.box(at(x, h), [.56, .12, .62], zinc, p.yaw);
    art.box(at(x, 6.04), [.235, 1.52, .39], iron, p.yaw);
    for (const h of [3.18, 4.66])
      art.rod(at(x, h, -.23), at(x, h, -.302), .071, zinc);
  }
  for (const y of [4.94, 5.8, 6.8]) art.box(at(0, y), [2 * end + .61, .092, .8], iron, p.yaw);
  art.box(at(0, 6.3), [8.53, 1.03, .24], iron, p.yaw);
  panel('title', at(0, 6.3, -.154), 8.38, .98, p.yaw);
  for (const side of [-1, 1]) for (let i = 0; i < 4; i++) {
    const d = (end - 4.21) / 4;
    art.rod(at(side * (4.21 + i * d), i % 2 ? 6.8 : 5.8),
      at(side * (4.21 + (i + 1) * d), i % 2 ? 5.8 : 6.8), .051, zinc);
  }
  for (let i = -4; i <= 4; i++) {
    const x = i * 1.05;
    art.box(at(x, 5.53, -.438), [.68, .097, .31], iron, p.yaw);
    for (const side of [-1, 1]) art.box(at(x + side * .292, 5.37, -.365), [.061, .29, .133], zinc, p.yaw);
  }
}

const curb = [[0, -.105], [0, .026], [.056, .096], [.235, .103], [.3, .036], [.3, -.18]];
const girder = [[.295, -.18], [.295, -.38], [.155, -.38], [.155, -2.05]];
const flange = [[.155, -2.05], [.39, -2.05], [.39, -2.27], [-.61, -2.27], [-.61, -2.05], [-.08, -2.05], [-.08, -.71]];
const corrugation = [[1.14, .22], [.98, .29], [.98, .36], [1.07, .44], [.98, .52], [.98, .59], [1.14, .67]];
// Short maintenance galleries only, set back from the open lip. Leave the
// takeoff, landing and the great majority of both drops completely exposed.
const galleries = [[-1, 13, 61], [1, 66, 104], [-1, 218, 241], [-1, 281, 315],
  [-1, 362, 389], [1, 462, 493], [-1, 529, 580], [-1, 694, 737], [-1, 814, 847]];

function dressCourse(GE, art, track, panel, hills) {
  const rows = track.points.map((p, i) => edgeRow(p, p.edge ?? track.edges[i]));
  buildBents(GE, art, rows, hills);
  const kerbs = extrusions(GE, art.root, 'edge kerbs', art.kerb);
  const metal = extrusions(GE, art.root, 'plate girders and guard rails', art.rolled);
  let segments = 0;
  for (const [i, a] of rows.entries()) {
    const b = rows[(i + 1) % rows.length];
    if (!a.road || !b.road) continue;
    segments++;
    const end = b.s || track.length;
    for (const side of [-1, 1]) {
      const at = (out, up) => a.at(side, out, up);
      kerbs.strip(a, b, side, curb, end, Math.floor(a.s / 4) % 2 ? 0xe4decd : 0xee6324);
      metal.strip(a, b, side, girder, end, i % 18 < 9 ? oxide : 0x86452f);
      metal.strip(a, b, side, flange, end, iron);
      if (i % 3 === 0) {
        const splice = i % 9 === 0;
        art.box(at(.25, -1.21), [.23, 1.69, splice ? .52 : .105], splice ? 0x5f4540 : iron, a.yaw);
        if (splice) for (const y of [-.51, -1.94])
          art.box(at(.32, y), [.21, .17, .78], iron, a.yaw);
      }
      if (i % 6 === 0) {
        art.box(at(.15, .132), [.156, .062, .25], iron, a.yaw);
        art.box(at(.15, .16), [.127, .036, .26], side < 0 ? amber : 0xfff3d8, a.yaw);
      }
      if (!galleries.some(([s, start, stop]) => s === side && a.s >= start && end <= stop)) continue;
      metal.strip(a, b, side, corrugation, end, zinc);
      metal.strip(a, b, side, [[.34, -.38], [1.32, -.38], [1.32, -.51]], end, iron);
      if (i % 2 === 0) {
        art.box(at(1.15, .105), [.14, 1.21, .14], iron, a.yaw);
        art.beam(at(.18, -1.05), at(1.23, -.46), .129, .13, iron);
        if (i % 6 === 0) art.box(at(1.15, .746), [.167, .089, .175], amber, a.yaw);
      }
    }
  }
  kerbs.finish();
  metal.finish();
  if (rows[0].road && rows[1].road) gantry(art, rows[0], panel);

  const station = s => rows.find((p, i) => p.s >= s && rows[i - 1]?.s < s && p.road && rows[(i + 1) % rows.length].road);
  function board(s, side, id, w, h, turn = 0) {
    const p = station(s);
    if (!p) return;
    const out = .86 + w / 2, y = .94 + h / 2, yaw = p.yaw + turn;
    const at = (d, h) => p.at(side, d, h);
    art.beam(at(.15, -.57), at(out + .2, -.57), .16, .19, iron);
    art.beam(at(.14, -1.23), at(out, -.58), .105, .12, iron);
    art.rod(at(out, -.63), at(out, y + .32 * h), .079, zinc);
    art.box(at(out, y), [w + .07, h + .07, .145], iron, yaw);
    const [x, up, z] = at(out, y);
    panel(id, [x + .094 * Math.sin(yaw), up, z + .094 * Math.cos(yaw)], w, h, yaw);
  }
  board(102, 1, 'crest', 2.34, 1.82);
  for (const start of [252, 691]) {
    board(start - 50, -1, 'fifty', 1.56, 1.18);
    for (const offset of [11, 42, 73, 104, 135, 166])
      board(start + offset, -1, 'chevron', 1.65, 1.65, .42);
  }
  for (const [s, side] of [[19, 1], [49, -1], [82, 1], [227, -1], [312, -1], [382, -1],
    [478, 1], [541, -1], [575, -1], [710, -1], [832, -1]]) {
    const p = station(s);
    if (p) floodlight(art, p, side);
  }
  return segments;
}

export function createFoundryDetail(GE, options) {
  let { root, high, lighting, assets } = options;
  let scene, track, land, props, disposed = false;
  function build(track) {
    const art = workshop(GE, assets, high);
    try {
      const hills = buildFoundryHills(GE, art);
      const panel = paintFoundrySigns(GE, art);
      buildIronworks(GE, art, hills.height, panel);
      const segments = dressCourse(GE, art, track, panel, hills);
      hills.finish();
      art.assemble();
      lighting.bind(art.root);
      root.add(art.root);
      return { group: art.root, quality: hills.quality, update: hills.update, trees: hills.quality(high), segments,
        maps: art.maps, dispose: art.dispose };
    } catch (error) {
      art.dispose();
      throw error;
    }
  }
  return withRaceRival(GE, options, {
    update(frame, eye) {
      if (disposed) return;
      land = props = null;
      if (scene) scene.group.visible = false;
      if (!frame?.land || !frame.props || !frame.road || !frame.track?.points?.length ||
          frame.track.isSpatial || !assets?.grass || !assets.wood || !assets.leaves) return;
      if (track !== frame.track) {
        scene?.dispose();
        scene = build(frame.track);
        track = frame.track;
      }
      scene.group.visible = true;
      scene.update(eye, high);
      land = frame.land;
      props = frame.props;
    },
    replaces(draw) { return !!land && (draw.mesh === land || draw.mesh === props); },
    setQuality(next) {
      if (high === next || disposed) return;
      high = next;
      if (!scene) return;
      scene.trees = scene.quality(high);
      for (const map of scene.maps) {
        map.anisotropy = high ? 4 : 2;
        map.needsUpdate = true;
      }
    },
    diagnostics() {
      return { active: !!land, trees: land ? scene.trees : 0, dressedSegments: land ? scene.segments : 0 };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scene?.dispose();
      scene = track = land = props = null;
    },
  });
}
