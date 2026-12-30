import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { planOriginalFlight } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-flight-original.js';
import { buildOriginalStructures } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-flight-original-structures.js';
import { buildOriginalTerrain } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-flight-original-terrain.js';

const release = new URL('../../src/StuntRacer.Browser/wwwroot/engine/game-engine/outdoor.js', import.meta.url);
const GE = existsSync(release) ? await import(release) : null;
const staged = { skip: !GE && 'Run scripts/restore-game-engine.sh to stage the shared engine' };

function harbor() {
  const strip = { name: 'Coast', centerX: 250, centerZ: 0, heading: .38, height: 0, width: 64, length: 2400 };
  const c = Math.cos(strip.heading), s = Math.sin(strip.heading);
  const apron = { ...strip, width: 38, length: 260, centerX: 250 + 72 * c - 810 * s, centerZ: -72 * s - 810 * c };
  const bridge = -11300;
  const water = { kind: 'water', vertices: [[-2400, -450], [2400, -450], [2400, 450], [-2400, 450]]
    .map(([x, z]) => ({ x: bridge + x, y: .008, z })) };
  const objects = [-1, 1].map(side => ({
    name: `Original scenery ${side < 0 ? 48 : 49}`,
    vertices: [[480 * side, 0], [0, 55]].flatMap(([z, y]) => [-11, 11].map(dx => ({ x: bridge + dx, y, z }))),
    faces: [{ vertices: [0, 1, 2] }, { vertices: [1, 2, 3] }],
  }));
  const world = { runwayHeading: strip.heading, runwayStart: { x: 250 - 1000 * s, z: -1000 * c },
    landingSurfaces: [strip], sourceWorld: { objects, surfaces: [water] } };
  return { ...planOriginalFlight(world, apron), bridge };
}

test('Original shores share the fitted bridge shoulders, not a straight bounding-box runout', () => {
  const { plan } = harbor();
  assert.equal(plan.access.approaches.length, 2);
  for (const { route, end } of plan.access.approaches) {
    assert.ok(Math.abs(route.at(-1).x - end[0]) > 90, 'fixture must exercise the curved part beyond the native span');
    for (const { x, z, a, r } of route) for (const side of [-1.3, 1.3])
      assert.ok(plan.isReserved(x - Math.sin(a) * side * r, z + Math.cos(a) * side * r), 'unprotected bridge shoulder');
  }
});

test('the suspension bridge receives one wet, feathered tide instead of a second dark deck shadow', staged, t => {
  const { bridge, plan: { world } } = harbor();
  for (const mesh of world.sourceWorld.objects)
    mesh.vertices.push({ x: bridge, y: 166, z: mesh.vertices[0].z * .43 });
  const { plan } = planOriginalFlight(world);
  const art = buildOriginalStructures(GE, plan);
  const lighting = GE.createOutdoorLighting(new GE.Scene(), { shadowMap: {} }, { high: true });
  t.after(() => { lighting.dispose(); art.dispose(); });
  lighting.bind(art.group);
  const tide = art.group.getObjectByName('Flight / harbor current');
  assert.ok(tide.material.transparent && !tide.material.depthWrite, 'must preserve native water depth');
  const { position, normal, color } = tide.geometry.attributes;
  let dry = 0, wet = 0, feather = 0;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = -position.getZ(i), alpha = color.getW(i);
    if (!plan.isWater(x, z)) {
      assert.equal(alpha, 0, 'channel wash on a dry approach');
      dry++;
    } else if (alpha > 0) {
      assert.ok(normal.getY(i) > .99 && position.getY(i) > .008, 'receiver must face up above the native water');
      if (alpha < .9) feather++;
      wet++;
    }
  }
  assert.ok(dry && wet && feather, 'fixture must cover both banks and the fading outer current');
  const hits = [], ray = { origin: new GE.Vector3(bridge + 39.6, 1, -27.86), direction: new GE.Vector3(0, -1, 0) };
  tide.raycast({ ray, near: 0, far: 1 }, hits);
  assert.ok(hits.length, 'projected midspan missed the current');
  hits.length = 0;
  art.group.getObjectByName('Flight / harbor shade').raycast({ ray, near: 0, far: 1 }, hits);
  assert.equal(hits.length, 0, 'old straight shadow still overlays the tide');
  const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
  tide.material.onBeforeCompile(shader);
  const camera = new GE.PerspectiveCamera(), target = new GE.Vector3();
  for (const seconds of [1, 2.5, 2.5]) {
    lighting.update(camera, target, 10000, seconds);
    assert.equal(shader.uniforms.weatherTime.value, seconds, 'current must follow the shared simulation clock');
  }
});

test('native raised islands carry distant woods and a village only inside the dry rim', staged, t => {
  const island = {
    name: 'Original scenery 37',
    vertices: [[-1100, -400], [-560, -820], [760, -820], [1100, 200], [410, 820], [-840, 820]]
      .map(([x, z]) => ({ x, y: .015, z: z + 6200 })),
    faces: [1, 2, 3, 4].map(i => ({ vertices: [0, i, i + 1], colour: [.04, .25, .03] })),
  };
  const water = { kind: 'water', vertices: [[-1800, 4600], [-1800, 7800], [1800, 7800], [1800, 4600]]
    .map(([x, z]) => ({ x, y: .008, z })) };
  const world = { seaHeight: 0, landingSurfaces: [], sourceWorld: { objects: [island], surfaces: [water] } };
  const { plan } = planOriginalFlight(world);
  assert.ok(!plan.isWater(0, 6200), 'do not erase the native island beneath a coarse water polygon');
  assert.ok(plan.isWater(1050, 6960), 'wet corner of the bounding rectangle must stay wet');
  assert.ok(plan.isReserved(0, 7000, 30), 'a crown crossing the beach must be excluded');
  const terrain = buildOriginalTerrain(GE, plan);
  t.after(terrain.dispose);
  terrain.setQuality(true, 0, 0);
  const base = terrain.group.getObjectByName('Flight / tidal plain');
  const hits = [], ray = { origin: new GE.Vector3(0, 1, -6200), direction: new GE.Vector3(0, -1, 0) };
  base.raycast({ ray, near: 0, far: 2 }, hits);
  assert.ok(hits.some(hit => Math.abs(hit.point.y - .015) < .0001), 'the native land surface must remain above water');
  const matrix = new GE.Matrix4();
  for (const name of ['bay canopies', 'village roofs']) {
    const layer = terrain.group.getObjectByName(`Flight / ${name}`);
    assert.ok(layer.visible && layer.count > 10, `missing ${name} across the channel`);
    for (let i = 0; i < layer.count; i++) {
      layer.getMatrixAt(i, matrix);
      const m = matrix.elements;
      assert.ok(!plan.isWater(m[12], -m[14], Math.hypot(m[0], m[2])), `${name} spilling into the water`);
    }
  }
  island.faces.pop();
  assert.ok(planOriginalFlight(world).plan.isWater(0, 6200), 'never fill a hole left by an incomplete fan');
});

test('Original woodland follows dry land, roads and apron; distance and quality reuse complete trees', staged, t => {
  const { plan, fields: [field], bridge } = harbor();
  const assets = { leaves: new GE.MeshStandardMaterial(), wood: new GE.MeshStandardMaterial() };
  const terrain = buildOriginalTerrain(GE, plan, assets);
  t.after(() => { terrain.dispose(); assets.leaves.dispose(); assets.wood.dispose(); });
  const { group } = terrain, { surface, plot } = field;
  const layers = name => group.children.filter(o => o.name === `Flight / ${name}`);
  const lanes = layers('feeder roads')[0], crowns = layers('bay canopies'), trunks = layers('grove trunks');
  const matrix = new GE.Matrix4(), stem = new GE.Matrix4();
  const roadAt = (x, z) => {
    const hits = [], ray = { origin: new GE.Vector3(x, 2, -z), direction: new GE.Vector3(0, -1, 0) };
    lanes.raycast({ ray, near: 0, far: 3 }, hits);
    return hits.length > 0;
  };
  assert.ok(roadAt(...field.at(plot.side * (surface.width / 2 + 253), plot.along)), 'missing terminal exit');
  for (const { route } of plan.access.approaches) {
    const { x, z } = route.at(-1);
    assert.ok(roadAt(x, z), 'bridge shoulder ends before the dry road');
  }
  terrain.setQuality(true, surface.centerX, surface.centerZ);
  const grass = layers('mown verges').find(m => m.visible);
  assert.ok(grass && layers('low hedges').some(m => m.visible) && layers('airport pines').some(m => m.visible));
  const { position, normal } = grass.geometry.attributes, triangles = new Set();
  const indices = grass.geometry.index;
  for (let i = 0; i < indices.count; i += 3)
    triangles.add(`${indices.getX(i)},${indices.getX(i + 1)},${indices.getX(i + 2)}`);
  for (const triangle of triangles) assert.ok(triangles.has(triangle.split(',').reverse().join(',')),
    'sward must show upward-lit blades from both directions');
  assert.equal(grass.material.side, GE.FrontSide, 'back-face normal inversion blacks out grass beside the runway');
  for (let i = 0; i < normal.count; i++) assert.ok(normal.getY(i) > 0);
  const c = Math.cos(surface.heading), s = Math.sin(surface.heading);
  let approach = 0;
  for (const batch of crowns) for (let i = 0; i < batch.count; i++) {
    batch.getMatrixAt(i, matrix);
    const m = matrix.elements, x = m[12] - surface.centerX, z = -m[14] - surface.centerZ;
    const r = Math.hypot(m[0], m[2]);
    assert.ok(!plan.isReserved(m[12], -m[14], r), 'canopy overlaps the runway, apron or approach');
    if (Math.abs(c * x - s * z) > surface.width / 2 + r) continue;
    const clearance = Math.abs(s * x + c * z) - surface.length / 2 - r;
    assert.ok(m[13] + m[5] < clearance * Math.tan(Math.PI / 60), 'tree above a three-degree approach');
    if (clearance < 1000) approach++;
  }
  assert.ok(approach, 'exercise the transition from clear runout to woodland');
  for (const batch of layers('mown verges')) for (let i = 0; i < batch.count; i++) {
    batch.getMatrixAt(i, matrix);
    const m = matrix.elements, x = m[12] - surface.centerX, z = -m[14] - surface.centerZ;
    const u = c * x - s * z, v = s * x + c * z;
    assert.ok(Math.abs(u) > surface.width / 2 + 5 && field.free(u, v, 1) && !field.taxiLink(Math.sign(u), v),
      'grass overlaps runway, traffic apron or taxiway');
    assert.ok(m[13] + m[5] * position.getY(0) < 0, 'floating grass roots');
  }
  assert.ok(crowns.some(m => m.visible && m.material === assets.leaves));
  const active = crowns.find(m => m.visible), initial = active.count, matrices = active.instanceMatrix;
  terrain.setQuality(false, surface.centerX, surface.centerZ);
  assert.ok(active.count < initial && active.count > 0);
  terrain.setQuality(true, bridge, 0);
  assert.ok(!active.visible && !grass.visible, 'runway detail must retire on the far shore');
  const banks = [0, 0];
  for (const [k, batch] of crowns.entries()) {
    assert.equal(trunks[k].count, batch.count, 'distant stand left detached foliage');
    for (let i = 0; i < batch.count; i++) {
      batch.getMatrixAt(i, matrix); trunks[k].getMatrixAt(i, stem);
      const m = matrix.elements, x = m[12], z = -m[14];
      assert.equal(stem.elements[12], x); assert.equal(stem.elements[14], -z);
      assert.ok(!plan.isReserved(x, z, Math.hypot(m[0], m[2])), 'canopy extends onto water or a bridge shoulder');
      if (i % 197 === 0) assert.ok(!roadAt(x, z), 'tree on a feeder road');
      if (Math.hypot(x - bridge, Math.abs(z) - 480) < 680 && m[13] + m[5] > 20) banks[Number(z > 0)]++;
    }
  }
  assert.ok(banks.every(n => n > 100), `missing mature trees on one of the headlands (${banks})`);
  terrain.setQuality(true, surface.centerX, surface.centerZ);
  assert.equal(active.count, initial);
  assert.equal(active.instanceMatrix, matrices);
  let owned = 0, borrowed = 0;
  for (const resource of [active, active.geometry, grass.geometry, grass.material, grass.material.map])
    resource.addEventListener('dispose', () => owned++);
  for (const material of Object.values(assets)) material.addEventListener('dispose', () => borrowed++);
  terrain.dispose(); terrain.dispose();
  assert.equal(owned, 5);
  assert.equal(borrowed, 0);
});
