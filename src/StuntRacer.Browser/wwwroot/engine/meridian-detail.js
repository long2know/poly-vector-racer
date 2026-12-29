import { meridianAtlas } from './meridian-atlas.js';
import { buildFrontages } from './meridian-frontages.js';
import { dressStreets } from './meridian-streets.js';
import { withRaceRival } from './racer-vehicles.js';

const ranges = { relief: [117, 177], joinery: [66, 101], street: [158, 222], grove: [296, 412] };
const cell = 156;

// In engine space +d is out of the wall; +u runs right as seen from the street.
function facing([x, y, z], yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const point = (u = 0, v = 0, d = 0) => [x + c * u + s * d, y + v, z + c * d - s * u];
  return Object.assign(point, { x, y, z, yaw, c, s });
}

function resources(GE, assets, world, high) {
  const atlas = meridianAtlas(GE, assets, world, high);
  const weather = GE.makeWeather(308, high ? 6 : 2), relief = GE.makeResponse(907, 'plaster', high ? 6 : 2);
  const textures = [atlas.map, atlas.glass, atlas.shade, weather, relief].filter(Boolean);
  const materials = new Set(), geometries = new Set();
  function finish(name, options, physical = false) {
    const Type = physical ? GE.MeshPhysicalMaterial : GE.MeshStandardMaterial;
    const m = new Type({ name: `Meridian / ${name}`, roughness: .75, ...options });
    materials.add(m);
    return m;
  }
  function mineral(name, map, gain, strength) {
    const m = finish(name, { map: map ?? null, vertexColors: true, roughness: .84 });
    m.color.setScalar(gain);
    GE.applyOutdoorResponse(m, relief, weather, strength);
    return m;
  }
  const cut = (name, map, options = {}, glass = false) => finish(name,
    { vertexColors: true, map: map ?? null, ...options }, glass);
  const glass = { roughness: .22, metalness: .12, clearcoat: .54, clearcoatRoughness: .13 };
  const m = {
    masonry: mineral('limestone', assets.concrete, 2.12, .38),
    brick: mineral('warehouse brick', assets.brick, 1.36, .55),
    plaster: mineral('limewash', assets.plaster, 1.88, .34),
    paving: mineral('forecourt setts', assets.paving, 1.58, .69),
    front: cut('garden elevations', assets.street),
    glass: cut('exchange glazing', atlas.glass, glass, true),
    pane: cut('casements', atlas.map, glass, true),
    shop: cut('arcades and signs', atlas.map, { side: GE.DoubleSide, roughness: .62 }),
    reflection: cut('shop glass', assets.street,
      { ...glass, transparent: true, depthWrite: false, opacity: .21 }, true),
    paint: cut('painted steel', null),
    shade: new GE.MeshBasicMaterial({ name: 'Meridian / contacts', alphaMap: atlas.shade,
      color: 0x17120e, transparent: true, depthWrite: false, opacity: .53,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
  };
  materials.add(m.shade);
  const trim = finish('mouldings', { map: assets.concrete ?? null, roughness: .62 });
  trim.color.setScalar(2.03);
  const shape = (geometry, material, name = material.name) => {
    geometries.add(geometry);
    return { geometry, material, name };
  };
  const cube = shape(new GE.BoxGeometry(), trim);
  const bar = shape(new GE.CylinderGeometry(1, 1, 1, 8), finish('ironwork', { metalness: .43, roughness: .47 }));
  const model = (name, build) => {
    const prototype = new GE.Group(), batch = new GE.DressingBatch(), parts = [];
    build(batch);
    batch.finish(prototype, `Meridian / ${name}`);
    prototype.traverse(o => {
      if (o.geometry) parts.push(shape(o.geometry, o.material, o.name));
    });
    return parts;
  };
  return { GE, assets, atlas, m, cube, bar, geometries, textures, materials, model, finish, facing };
}

function batches(kit, group) {
  const { GE, m, geometries, cube, bar } = kit;
  const surfaces = new Map(), solids = new Map();
  const color = new GE.Color(), matrix = new GE.Matrix4(), scale = new GE.Vector3();
  const up = new GE.Vector3(0, 1, 0), axis = new GE.Vector3(), q = new GE.Quaternion();
  function quad(material, a, b, c, d, tint, [l, low, r, high] = [0, 0, 1, 1], gain = 1) {
    let page = surfaces.get(material);
    if (!page) surfaces.set(material, page = { xyz: [], uv: [], rgb: [], index: [] });
    const i = page.xyz.length / 3;
    page.xyz.push(...a, ...b, ...c, ...d);
    page.uv.push(l, low, r, low, r, high, l, high);
    color.setHex(tint);
    const { r: red, g, b: blue } = color;
    page.rgb.push(red * gain, g * gain, blue * gain, red * gain, g * gain, blue * gain,
      red, g, blue, red, g, blue);
    page.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  function panel(material, p, x, y, z, w, h, tint, uv, gain) {
    const u = x - w / 2, v = y - h / 2;
    quad(material, p(u, v, z), p(u + w, v, z), p(u + w, v + h, z), p(u, v + h, z),
      tint, uv ?? [u / 3, v / 3, (u + w) / 3, (v + h) / 3], gain);
  }
  function shade(p, w, d, x = 0, z = 0) {
    const u = x - w / 2, v = z + d / 2;
    quad(m.shade, p(u, .022, v), p(u + w, .022, v), p(u + w, .022, v - d), p(u, .022, v - d), 0xffffff);
  }
  function put(shape, tint) {
    let entries = solids.get(shape);
    if (!entries) solids.set(shape, entries = { transforms: [], colors: [] });
    matrix.toArray(entries.transforms, entries.transforms.length);
    color.setHex(tint).toArray(entries.colors, entries.colors.length);
  }
  function model(parts, p, span = 1) {
    matrix.makeRotationY(p.yaw).scale(scale.setScalar(span)).setPosition(p.x, p.y, p.z);
    for (const part of parts) put(part, 0xffffff);
  }
  function box(p, x, y, z, w, h, d, tint) {
    const { c, s } = p;
    matrix.set(c * w, 0, s * d, p.x + c * x + s * z,
      0, h, 0, p.y + y, -s * w, 0, c * d, p.z + c * z - s * x, 0, 0, 0, 1);
    put(cube, tint);
  }
  function beam(a, b, radius, tint) {
    axis.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    scale.set(radius, axis.length(), radius);
    q.setFromUnitVectors(up, axis.normalize());
    matrix.makeRotationFromQuaternion(q).scale(scale).setPosition(
      (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    put(bar, tint);
  }
  function attach(mesh, name, shadow) {
    mesh.name = name;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  function finish() {
    for (const [mat, { xyz, uv, rgb, index }] of surfaces) {
      const g = new GE.BufferGeometry();
      geometries.add(g);
      g.setAttribute('position', new GE.Float32BufferAttribute(xyz, 3));
      g.setAttribute('uv', new GE.Float32BufferAttribute(uv, 2));
      g.setAttribute('color', new GE.Float32BufferAttribute(rgb, 3));
      g.setIndex(index);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      attach(new GE.Mesh(g, mat), mat.name, mat !== m.paving && mat !== m.reflection && mat !== m.shade);
    }
    for (const [{ geometry, material, name }, { transforms, colors }] of solids) {
      const mesh = new GE.InstancedMesh(geometry, material, transforms.length / 16);
      mesh.instanceMatrix.array.set(transforms);
      for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, color.fromArray(colors, i * 3));
      mesh.computeBoundingSphere();
      attach(mesh, name, true);
    }
    surfaces.clear();
    solids.clear();
  }
  return { quad, panel, shade, box, beam, model, finish };
}

function city(GE, assets, world, high, lighting) {
  const kit = resources(GE, assets, world, high);
  const branch = new GE.Group(), tiles = new Map(), core = batches(kit, branch);
  branch.name = 'Meridian / city fabric';
  const stats = { buildings: world.buildings.length, structures: world.structures.length, shopfronts: 0,
    casements: 0, streetlamps: 0, trees: 0, visibleTiles: 0 };
  function tile(p, tier) {
    const x = Math.floor(p.x / cell) * cell, z = Math.floor(p.z / cell) * cell;
    const id = `${tier}/${x}/${z}`;
    if (!tiles.has(id)) {
      const group = new GE.Group();
      group.name = `Meridian / ${id}`;
      branch.add(group);
      tiles.set(id, { x, z, group, range: ranges[tier], batch: batches(kit, group), plants: [] });
    }
    return tiles.get(id);
  }
  const local = (p, tier) => tile(p, tier).batch;
  const tree = (p, h, fork, radius, pine) => {
    tile(p, h < 5 ? 'relief' : 'grove').plants.push([p.x, p.y, p.z, h, fork, radius, pine]);
    stats.trees++;
  };
  function dispose() {
    branch.removeFromParent();
    branch.traverse(node => { if (node.isInstancedMesh) node.dispose(); });
    for (const item of [...kit.geometries, ...kit.materials, ...kit.textures]) item.dispose();
    tiles.clear();
  }
  try {
    const town = { ...kit, core, local, tree, stats };
    buildFrontages(town, world);
    dressStreets(town, world);
    core.finish();
    const nursery = stats.trees && GE.nursery(high, assets.wood, assets.leaves);
    for (const t of tiles.values()) {
      t.batch.finish();
      t.batch = null;
      if (!t.plants.length) continue;
      const grove = nursery(t.plants.length);
      for (const plant of t.plants) grove.plant(...plant);
      t.plants.length = 0;
      for (const [part, mesh] of Object.entries(grove)) if (mesh.isInstancedMesh) {
        mesh.name = `Meridian / ${part}`;
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        kit.geometries.add(mesh.geometry);
        t.group.add(mesh);
      }
    }
    lighting?.bind(branch);
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    world, branch, stats, dispose,
    setQuality(next) {
      high = next;
      for (const texture of kit.textures) {
        texture.anisotropy = high ? 8 : 2;
        texture.needsUpdate = true;
      }
    },
    update(x, z) {
      stats.visibleTiles = 0;
      for (const t of tiles.values()) {
        const u = Math.max(0, t.x - x, x - t.x - cell), v = Math.max(0, t.z - z, z - t.z - cell);
        t.group.visible = u * u + v * v < t.range[high ? 1 : 0] ** 2;
        if (t.group.visible) stats.visibleTiles++;
      }
    },
  };
}

export function createMeridianDetail(GE, options) {
  let { studio, root = studio.root, high, lighting, assets } = options;
  let town, props, disposed = false;
  return withRaceRival(GE, options, {
    update(frame, eye) {
      props = null;
      if (disposed) return;
      if (!frame?.props || !frame.world) {
        if (town) town.branch.visible = false;
        return;
      }
      if (town?.world !== frame.world) {
        town?.dispose();
        town = null;
        town = city(GE, assets, frame.world, high, lighting);
        root.add(town.branch);
      }
      town.branch.visible = true;
      town.update(eye?.position?.x ?? frame.player?.x ?? 0, eye?.position?.z ?? -(frame.player?.z ?? 0));
      props = frame.props;
    },
    replaces(draw) { return !!props && draw?.mesh === props; },
    setQuality(next) {
      if (high === next) return;
      high = next;
      town?.setQuality(next);
    },
    diagnostics() { return { kind: 'meridian', active: !!props, ...town?.stats }; },
    dispose() {
      disposed = true;
      town?.dispose();
      town = props = null;
    },
  });
}
