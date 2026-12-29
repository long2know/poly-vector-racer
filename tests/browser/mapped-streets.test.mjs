import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { createDriveDetail } from '../../src/StuntRacer.Browser/wwwroot/engine/drive-detail.js';
import { Geometry, Graphics, surfaceFinish } from '../../src/StuntRacer.Browser/wwwroot/engine/graphics.js';
import { pose } from '../../src/StuntRacer.Browser/wwwroot/engine/math.js';
import { RacerOutdoorMeshes } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-outdoor-meshes.js';
import { indexAtlasFeatures, makeAtlasFeatures } from '../../src/StuntRacer.Browser/wwwroot/world-atlas-geometry.js';
import { prepareWorldBuildings } from '../../src/StuntRacer.Browser/wwwroot/world-flight-scene.js';
import { emitGroundDetails, indexGroundRoads, VisibleSidewalks } from '../../src/StuntRacer.Browser/wwwroot/world-ground-roads.js';
import { makeElevationMesh, terrainTileSpan } from '../../src/StuntRacer.Browser/wwwroot/world-terrain.js';

const release = new URL('../../src/StuntRacer.Browser/wwwroot/engine/game-engine/outdoor.js', import.meta.url);
const GE = existsSync(release) ? await import(release) : null;
const staged = { skip: !GE && 'Run scripts/restore-game-engine.sh to stage the shared engine' };

test('Seattle stripes follow the two rendered facets, clear the intersection centre and leave with either sidewalk', staged, t => {
  const rows = [
    [1, 'arterial', 'surface', [[10, 110], [96, 110], [106, 110], [118, 110], [194, 110]]],
    [2, 'local', 'surface', [[106, 24], [106, 110], [106, 195]]],
  ];
  const work = indexGroundRoads(rows, terrainTileSpan);
  let step;
  do step = work.next(); while (!step.done);
  const groundIndex = step.value, entries = groundIndex.buckets[1].get('0/0'), walks = new VisibleSidewalks();
  for (const entry of entries) emitGroundDetails(entry, groundIndex.barriers, (poly, style) => {
    if (style.material === 14) walks.add(poly);
  });
  const tile = {}, height = (x, z) => 8 + Math.abs(x - z) * .12;
  const terrain = { roads: { groundIndex, groundBucket: () => entries }, visualTileAt: () => tile,
    visibleSidewalksAt: () => walks, visualSample: height, hasVisibleSidewalk: (x, z) => walks.has(x, z), isWater: () => false };
  const root = new GE.Group(), tex = new GE.Texture(), wood = new GE.MeshStandardMaterial({ map: tex });
  const detail = createDriveDetail(GE, { root, high: true, assets: { concrete: tex, grass: tex, wood, leaves: wood } });
  t.after(() => { detail.dispose(); tex.dispose(); wood.dispose(); });
  const frame = { terrain, player: { x: 90, z: 110 }, streetClear: () => true };
  detail.update(frame);
  assert.equal(detail.diagnostics().crossings, 4);
  const paint = root.getObjectByName('Drive / crossing paint'), { position } = paint.geometry.attributes;
  const triangles = paint.geometry.drawRange.count / 3;
  assert.ok(triangles > 20);
  for (let i = 0; i < triangles; i++) {
    const p = new GE.Vector3();
    for (let j = 0; j < 3; j++) p.add(new GE.Vector3().fromBufferAttribute(position, i * 3 + j));
    p.multiplyScalar(1 / 3);
    assert.ok(Math.abs(p.y - height(p.x, -p.z) - .112) < .001, 'stripe must not bridge a slope change');
    assert.ok(Math.hypot(p.x - 106, -p.z - 110) > 4, 'no paint through the centre');
  }
  terrain.visibleSidewalksAt = () => null;
  detail.update(frame);
  assert.equal(paint.visible, false);
  assert.equal(detail.diagnostics().signals, 0);
});

test('mapped wall families fit native elevations; street and façade stamps rebase and retire with their draws', staged, t => {
  const root = new GE.Group(), tex = new GE.Texture();
  const meshes = new RacerOutdoorMeshes(GE, root, mesh => mesh.data, {
    capabilities: { getMaxAnisotropy: () => 8 }, shadowMap: {},
  }, { bind() {} }, true, { grass: tex, concrete: tex, sky: tex });
  t.after(() => { meshes.dispose(); tex.dispose(); });
  const handle = g => ({ data: new Float32Array(g.vertices), count: g.vertices.length / 10 });
  const ring = x => [[x, 20], [x, 52], [x + 32, 52], [x + 32, 20]];
  const city = handle(prepareWorldBuildings('Seattle',
    [[5, 13.6, 'levels', ring(30)], [10, 54.4, 'levels', ring(90)]], { sample: () => 5 }).mesh);
  const road = new Geometry();
  road.quad([10, 6, 10], [10, 6, 18], [124, 6, 18], [124, 6, 10], [.39, .40, .37], 8);
  road.quad([10, 6, 96], [10, 6, 116], [124, 6, 116], [124, 6, 96], [.72, .61, .43], 6);
  road.quad([10, 40, 160], [10, 40, 180], [124, 40, 180], [124, 40, 160], [.72, .61, .43], 9);
  const ground = makeElevationMesh({ level: 8, water: new Uint8Array(1089), heights: new Int16Array(1089) });
  const tile = { data: new ArrayBuffer(ground.vertices.length / 10 * 24), count: ground.vertices.length / 10 };
  const p = new Float32Array(tile.data), tags = new Uint8Array(tile.data);
  for (let i = 0; i < tile.count; i++) {
    p.set(ground.vertices.slice(i * 10, i * 10 + 3), i * 6);
    tags[i * 24 + 21] = surfaceFinish.terrain;
  }
  const street = handle(road);
  function show(origin, blocks) {
    const draws = [tile, street, ...blocks].map(mesh => ({ mesh, model: pose([-origin, 0, 0]) }));
    meshes.update(draws, null, { flight: { blocks } }, { materialOrigin: [origin, 0] }, 0);
  }
  show(0, [city]);
  const { geometry, materials } = meshes.records.get(city);
  const { start, count } = geometry.groups[materials.indexOf(surfaceFinish.metalFacade)];
  const { courseData, position } = geometry.attributes, profiles = new Set();
  for (let i = start; i < start + count; i++) {
    profiles.add(courseData.getX(i));
    if (position.getY(i) > 5) assert.equal(courseData.getZ(i), 0, 'roof elevation must align on both triangles');
  }
  assert.equal(profiles.size, 2);
  const shader = { uniforms: {}, vertexShader: '', fragmentShader: '#include <alphamap_fragment>' };
  meshes.records.get(tile).instances[0].solid.material[0].onBeforeCompile(shader);
  const mask = shader.uniforms.racerBlocks.value, { width, data } = mask.image;
  const wall = data.findIndex((value, i) => i % 4 === 1 && value);
  assert.ok(wall > 0 && data.some((v, i) => i % 4 === 0 && v));
  const cell = (x, z, c) => data[4 * (width / 2 + x + (width / 2 + z) * width) + c];
  for (let x = 0; x < 8; x++) {
    assert.ok(cell(x, 0, 0) || cell(x, 1, 0), 'no gaps along a single clipped street');
    assert.ok(cell(x, 6, 3) || cell(x, 7, 3), 'the highway gets a verge, not local street density');
    assert.equal(cell(x, 10, 3), 0, 'a bridge must not paint a strip on the ground below');
  }
  assert.ok(cell(10, 4, 2) && !cell(10, 4, 1), 'the tower projects shade beyond its footprint');
  const pavement = { uniforms: {}, vertexShader: '', fragmentShader: '' };
  meshes.records.get(street).instances[0].solid.material[0].onBeforeCompile(pavement);
  assert.equal(pavement.uniforms.racerBlocks.value, mask, 'the street and ground share projected shade');
  const version = mask.version;
  show(0, [city]);
  assert.equal(mask.version, version, 'stable poses must not upload the map again');
  show(2048, [city]);
  assert.ok(data[wall - width] && !data[wall], 'a 2,048 m shift moves the receiver by a quarter map');
  show(2048, []);
  assert.equal(shader.uniforms.racerBuilt.value, 0, 'no settlement without a visible mapped district');
});

test('Atlas draped vegetation and asphalt use grounded finishes without recolouring tree solids or the chart', staged, t => {
  function finish(work) {
    let step;
    do step = work.next(); while (!step.done);
    return step.value;
  }
  const tile = { x: 0, z: 0, step: 32, water: new Uint8Array(1089), heights: new Int16Array(1089) };
  const part = finish(indexAtlasFeatures({ x: 0, z: 0, span: 1024, rows: [
    ['landuse', 'park', null, 'osm', [[32, 32], [32, 95], [99, 95], [99, 32]]],
    ['road', 'motorway', null, 'osm', [[21, 128], [180, 128]]],
  ] }));
  const page = finish(makeAtlasFeatures(tile, [part]));
  const store = { meshSources: new Map(), meshes: new Set(), meshBytes: 0,
    gl: new Proxy({}, { get: () => () => ({}) }), makeNativeCurrent() {} };
  const upload = geometry => Graphics.prototype.mesh.call(store, geometry, true);
  const overlay = upload(page), trees = new Geometry();
  trees.triangle([1, 0, 1], [3, 8, 1], [4, 0, 4], [.1, .3, .1], 0);
  const draws = [{ mesh: overlay, shadow: false }, { mesh: upload(trees), atlasScenery: true, shadow: false }];
  const grass = new GE.Texture(), meshes = new RacerOutdoorMeshes(GE, new GE.Group(),
    mesh => store.meshSources.get(mesh), { capabilities: { getMaxAnisotropy: () => 4 } },
    { bind() {} }, true, { grass });
  t.after(() => { meshes.dispose(); grass.dispose(); });
  const show = mapRoads => meshes.update(draws, null, { world: { atlas: {} } }, { materialOrigin: [0, 0], mapRoads }, 0);
  show(false);
  const { materials, instances, geometry } = meshes.records.get(overlay), { solid } = instances[0];
  const road = materials.indexOf(6), park = materials.indexOf(0), turf = solid.material[park];
  assert.equal(turf.map, grass);
  assert.equal(meshes.records.get(draws[1].mesh).instances[0].solid.material[0].map, null);
  const base = new GE.Color().fromBufferAttribute(geometry.attributes.color, geometry.groups[road].start)
    .multiply(solid.material[road].color).toArray();
  assert.ok(base.every(v => v > .07 && v < .18), 'the aerial highway must not retain its bright beige chart tint');
  show(true);
  assert.equal(solid.geometry, geometry);
  assert.equal(solid.material[park], turf);
  assert.ok(solid.material[road].color.b > solid.material[road].color.r);
});
