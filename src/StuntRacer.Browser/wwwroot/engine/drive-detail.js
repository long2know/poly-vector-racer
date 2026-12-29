import { buildCircuit, buildYard } from './drive-courses.js';
import { buildSeattleStreets } from './drive-seattle.js';
import { buildRidges } from './drive-ridges.js';
import { withRaceRival } from './racer-vehicles.js';

function workshop(GE, assets, high, accent) {
  const group = new GE.Group(), materials = [], maps = [], layers = [], kits = [];
  group.name = 'Drive / roadside detail';
  const material = (name, color, options) => {
    const m = new GE.MeshStandardMaterial({ name, color, roughness: .73, ...options });
    materials.push(m);
    return m;
  };
  const steel = material('galvanised steel', 0x506069, { roughness: .47, metalness: .48 });
  const enamel = material('enamel', accent, { roughness: .36, metalness: .21 });
  const stone = material('cast stone', 0xc0bbac, { roughness: .87 });
  const lens = material('reflectors', 0xfff5db, { emissive: 0xffe5b4, emissiveIntensity: .72 });
  const wear = GE.makeWeather(1289, high ? 4 : 2), brushed = GE.makeResponse(617, 'metal', high ? 4 : 2);
  maps.push(wear, brushed);
  GE.applyOutdoorResponse(steel, brushed, wear, .53);
  GE.applyOutdoorResponse(enamel, brushed, wear, .18);
  GE.applyOutdoorGround(stone, assets, 'concrete');

  function attach(mesh, name) {
    mesh.name = `Drive / ${name}`;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  // Build one prototype per fixture. A streamed block changes only the
  // instance matrices, never the number or ownership of GPU resources.
  function stock(name, capacity, build) {
    const batch = new GE.DressingBatch(), prototype = new GE.Group(), parts = [];
    build(batch);
    batch.finish(prototype, name);
    prototype.traverse(node => {
      if (node.isMesh) parts.push(attach(new GE.InstancedMesh(node.geometry, node.material, capacity), node.name));
    });
    return matrices => {
      for (const mesh of parts) {
        mesh.count = Math.min(capacity, matrices.length);
        for (let i = 0; i < mesh.count; i++) mesh.setMatrixAt(i, matrices[i]);
        mesh.instanceMatrix.needsUpdate = true;
        mesh.visible = mesh.count > 0;
        mesh.computeBoundingSphere();
      }
    };
  }

  let nursery;
  function grove(capacity) {
    nursery ??= GE.nursery(high, assets.wood, assets.leaves);
    const trees = nursery(capacity), parts = [trees.trunks, trees.branches, trees.crowns];
    for (const mesh of parts) attach(mesh, 'street trees');
    return positions => {
      for (const mesh of parts) mesh.count = 0;
      for (const [x, y, z, h, pine] of positions)
        trees.plant(x, y, z, h, h * (pine ? .56 : .43), h * .02, pine);
      for (const mesh of parts) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.visible = mesh.count > 0;
        mesh.computeBoundingSphere();
      }
    };
  }
  return {
    GE, group, steel, stone, enamel, lens, stock, grove, material, assets, layers, kits,
    quality(next) {
      high = next;
      for (const texture of maps) {
        texture.anisotropy = high ? 4 : 2;
        texture.needsUpdate = true;
      }
      for (const change of layers) change(high);
    },
    dispose() {
      group.removeFromParent();
      for (const kit of kits) kit.dispose();
      const shapes = new Set();
      group.traverse(node => {
        if (node.isInstancedMesh) node.dispose();
        if (node.geometry) shapes.add(node.geometry);
      });
      for (const item of [...shapes, ...materials, ...maps]) item.dispose();
    },
  };
}

export function createDriveDetail(GE, options) {
  let { studio, root = studio.root, high, assets, lighting, sourceFor } = options;
  let scene, active = false, disposed = false;
  function build(frame, key) {
    const { track, yard } = frame;
    const seattle = !yard && !track?.points?.length;
    const profile = seattle ? 'seattle' : yard ? 'yard' : track.isSpatial ? 'spatial' : 'circuit';
    const accent = seattle ? 0x226d66 : yard ? 0x26ba9a : track.course?.mode === 'stunts' ? 0x16aaa0
      : track.name === 'Skyway Sprint' ? 0x238ac3 : 0xe67429;
    const art = workshop(GE, assets, high, accent);
    const stats = { profile, dressedSegments: 0, fixtures: 0, trees: 0 };
    try {
      let streets, replacedLand;
      if (seattle) streets = buildSeattleStreets(art, stats, high);
      else {
        const land = sourceFor?.(frame.land) ?? frame.land?.vertices;
        const datum = land?.[1];
        if (yard) buildYard(art, stats, yard, datum);
        else {
          if (assets.grass && buildRidges(art, stats, track, land)) replacedLand = frame.land;
          buildCircuit(art, stats, track, datum);
        }
      }
      art.quality(high);
      lighting?.bind(art.group);
      root.add(art.group);
      return { ...art, key, stats, streets, replacedLand, props: !seattle && !yard && stats.trees ? frame.props : null };
    } catch (error) {
      art.dispose();
      throw error;
    }
  }
  return withRaceRival(GE, options, {
    update(frame) {
      if (disposed) return;
      const key = frame?.yard ?? (frame?.track?.points?.length ? frame.track : frame?.terrain);
      active = !!(key && assets?.wood && assets.leaves && assets.concrete);
      if (!active) {
        if (scene) scene.group.visible = false;
        return;
      }
      if (key !== scene?.key) {
        scene?.dispose();
        scene = build(frame, key);
      }
      scene.group.visible = true;
      scene.streets?.update(frame, high);
    },
    replaces(draw) {
      return active && (!!scene.streets?.replaced.has(draw.walker) ||
        !!draw.mesh && (draw.mesh === scene.replacedLand || draw.mesh === scene.props));
    },
    setQuality(next) {
      if (high === next || disposed) return;
      high = next;
      scene?.quality(high);
    },
    diagnostics() { return { active, ...(active && scene.stats) }; },
    dispose() {
      if (disposed) return;
      disposed = true;
      active = false;
      scene?.dispose();
      scene = null;
    },
  });
}
