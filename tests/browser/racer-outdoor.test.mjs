import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { Geometry, Graphics, surfaceFinish } from '../../src/StuntRacer.Browser/wwwroot/engine/graphics.js';
import { RacerOutdoorRenderer } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-outdoor.js';
import { createRacerVehicles } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-vehicles.js';
import { RaceScene } from '../../src/StuntRacer.Browser/wwwroot/scene.js';
import { ArcadeYardScene } from '../../src/StuntRacer.Browser/wwwroot/arcade-yard-scene.js';
import { pose } from '../../src/StuntRacer.Browser/wwwroot/engine/math.js';
import { prepareWorldBuildings } from '../../src/StuntRacer.Browser/wwwroot/world-flight-scene.js';
import { makeElevationMesh, makeElevationSeam } from '../../src/StuntRacer.Browser/wwwroot/world-terrain.js';
import { indexAtlasFeatures, makeAtlasFeatures, makeAtlasGround } from '../../src/StuntRacer.Browser/wwwroot/world-atlas-geometry.js';
import { geographicCoordinates, sampleLandCover } from '../../src/StuntRacer.Browser/wwwroot/world-landcover.js';
import { createFlightScenery } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-flight-scenery.js';

const release = new URL('../../src/StuntRacer.Browser/wwwroot/engine/game-engine/outdoor.js', import.meta.url);
const GE = existsSync(release) ? await import(release) : null;
const staged = { skip: !GE && 'Run scripts/restore-game-engine.sh to stage the shared engine' };
const camera = { eye: [0, 10, -1], target: [0, 0, 0], fov: Math.PI / 3, far: 238000,
  fogDistance: 137000, logarithmicDepth: true, materialOrigin: [19922944, -2048] };

// Let the pinned renderer build its actual programs, stopping at the WebGL
// boundary. The optional browser suite checks the linked uniforms and pixels.
function fixture(t, kind = 'flight') {
  const shaders = [];
  const gl = new Proxy({
    getParameter: key => ({ VERSION: 'WebGL 2.0', SCISSOR_BOX: [0, 0, 1, 1], VIEWPORT: [0, 0, 1, 1] })[key] ?? 16,
    getContextAttributes: () => ({ alpha: false }), getExtension: () => null, isContextLost: () => false,
    getShaderPrecisionFormat: () => ({ precision: 23 }),
    createShader: stage => ({ stage }), shaderSource: (shader, source) => shaders.push({ ...shader, source }),
  }, { get: (target, key) => target[key] ?? (key === key.toUpperCase() ? key : () => ({})) });
  const canvas = gl.canvas = { getContext: () => gl, width: 320, height: 180, addEventListener() {}, removeEventListener() {} };
  const graphics = new Graphics(canvas);
  shaders.length = 0;
  const assets = { setQuality() {}, dispose() {}, concrete: new GE.Texture(), grass: new GE.Texture() };
  const outdoor = graphics.outdoor = new RacerOutdoorRenderer(GE, gl, assets);
  const sourceFor = mesh => graphics.meshSources.get(mesh);
  const self = globalThis.self;
  globalThis.self ??= { cancelAnimationFrame() {} };
  try {
    outdoor.initialize(canvas, kind, 'balanced', sourceFor, {
      createVehicles: kind === 'drive' ? createRacerVehicles : undefined,
      createDetail(engine, options) {
        assert.equal(options.sourceFor, sourceFor);
        return { update() {}, replaces: () => false, dispose() {} };
      },
    });
  } finally { if (!self) delete globalThis.self; }
  t.after(() => graphics.dispose());
  const makeMesh = (...materials) => {
    const geometry = new Geometry();
    for (const material of materials)
      geometry.triangle([-3, 2, -1], [0, 2, 1], [3, 2, -1], [.2, .3, .5], material);
    return graphics.mesh(geometry, true);
  };
  const prepare = (draws, view = camera, seconds = 1) =>
    outdoor.prepare(draws, view, seconds, { flight: { mode: 'chase' } }, canvas.width, canvas.height);
  return { graphics, outdoor, makeMesh, prepare, shaders };
}

const driver = { x: 0, y: 1, z: 0, speed: 20, yaw: 0, pitch: 0, roll: 0, steer: .4, grounded: true,
  suspension: [.5, .5, .5, .5], boost: 0, damage: 0 };

test('inversion lifts the lower hemisphere without moving the key light or losing log-depth contacts', staged, t => {
  const { graphics, outdoor, shaders } = fixture(t, 'drive');
  const points = [20, -20, -30].map((z, i) =>
    ({ x: 0, y: 10, z, s: i * 40, width: 10, heading: 0, bank: 0, road: i < 2 }));
  const edges = points.map(({ y, z }) => ({ left: { x: -5, y, z }, right: { x: 5, y, z } }));
  const course = new RaceScene(graphics, { points, edges, isSpatial: true, length: 100 });
  const { world, renderer, eye, lighting } = outdoor;
  const fill = world.children.find(o => o.isHemisphereLight), daylight = fill.groundColor.clone();
  const show = pitch => {
    const frame = course.update({ player: { ...driver, y: 9, pitch }, phase: 'racing', impact: 0 }, 0);
    outdoor.prepare(frame.draws, frame.camera, 1, frame.outdoor, 320, 180);
    return fill.groundColor.g;
  };
  const side = show(Math.PI / 2), key = lighting.sun.position.clone().sub(lighting.sun.target.position);
  const inverted = show(Math.PI);
  assert.ok(daylight.g < side && side < inverted);
  assert.ok(key.distanceTo(lighting.sun.position.clone().sub(lighting.sun.target.position)) < 1e-6);
  const patch = world.getObjectByName('Racer / tyre contact shadows');
  assert.ok(patch.visible && !patch.material.depthWrite && patch.material.side === GE.FrontSide);
  renderer.compile(world, eye);
  const contact = shaders.filter(s => s.source.includes('tyrePatch'));
  assert.equal(contact.length, 2);
  assert.ok(contact.every(s => s.source.includes('#define USE_LOGARITHMIC_DEPTH_BUFFER')));
  assert.match(contact.find(s => s.stage === 'FRAGMENT_SHADER').source, /diffuseColor\.a \*= tyrePatch\.z/);
  show(0);
  assert.ok(fill.groundColor.equals(daylight), 'upright drive inherited the loop exposure');
  let released = 0;
  for (const item of [patch.material, patch.geometry]) item.addEventListener('dispose', () => released++);
  graphics.dispose();
  graphics.dispose();
  assert.equal(released, 2);
});

test('Outdoor casts from each moving foam pose even after the native clock freezes, then releases the shadows', staged, t => {
  const { graphics, outdoor } = fixture(t, 'drive');
  const prop = { id: 'one', x: 0, z: -1, size: 2.4, color: 'mint' };
  const scene = new ArcadeYardScene(graphics, { points: [] }, { bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 },
    groundY: 0, spawn: { x: 0, z: -10 }, props: [prop], lanes: [] });
  const state = { player: driver, phase: 'finished', tick: 444, impact: 0,
    arcade: { elapsed: 2.2, props: [{ ...prop, hit: true, hitTick: 240 }] } };
  const advance = dt => {
    const frame = scene.update(state, dt);
    outdoor.renderer.shadowMap.needsUpdate = false;
    outdoor.prepare(frame.draws, frame.camera, 1, frame.outdoor, 320, 180);
  };
  advance(0);
  const { instances } = outdoor.meshes.records.get(scene.cubes.get(prop.id).foam);
  assert.equal(instances.length, 8);
  const poses = instances.map(({ solid }) => solid.matrix.clone());
  advance(.05);
  assert.ok(instances.every(({ solid }, i) => solid.castShadow && !solid.matrix.equals(poses[i])));
  assert.ok(outdoor.renderer.shadowMap.needsUpdate, 'a moving shadow stayed at the previous pose');
  advance(1);
  assert.ok(instances.every(({ solid }) => solid.visible && !solid.castShadow), 'fading foam left opaque shadows');
  assert.ok(outdoor.renderer.shadowMap.needsUpdate);
  advance(.5);
  assert.ok(instances.every(({ solid }) => !solid.visible));
});

test('flight compiles logarithmic depth for streamed terrain and replacement art, not just a capability flag', staged, t => {
  const { outdoor, makeMesh, prepare, shaders } = fixture(t);
  const aircraft = new GE.Mesh(new GE.BoxGeometry(), new GE.MeshBasicMaterial());
  outdoor.studio.root.add(aircraft);
  t.after(() => { aircraft.geometry.dispose(); aircraft.material.dispose(); });
  prepare([]);
  const mesh = makeMesh(surfaceFinish.terrain);
  prepare([{ mesh }]);
  const { world, renderer, eye } = outdoor;
  renderer.compile(world, eye);
  const programs = shaders.filter(({ source }) => /#define USE_LOGARITHMIC_DEPTH_BUFFER\b/.test(source));
  for (const stage of ['VERTEX_SHADER', 'FRAGMENT_SHADER']) {
    const compiled = programs.filter(shader => shader.stage === stage);
    assert.equal(compiled.length, 2, 'both the basic and lit materials must use the same depth space');
    for (const shader of compiled) assert.match(shader.source, stage === 'VERTEX_SHADER'
      ? /vFragDepth\s*=\s*1\.0\s*\+\s*gl_Position\.w/ : /gl_FragDepth\s*=.*log2\(.*vFragDepth.*logDepthBufFC/);
  }
  const terrain = outdoor.meshes.records.get(mesh).instances[0].solid.material[0];
  const uniforms = renderer.properties.get(terrain).uniforms;
  assert.deepEqual(uniforms.racerOrigin.value.toArray(), [0, -2048]);
  assert.equal(world.fog.far, camera.fogDistance, 'flight fog must not use city-scale distances');
  const sky = world.getObjectByName('Outdoor sky').material;
  assert.equal(renderer.properties.get(sky).uniforms.racerHorizon.value, world.fog.color);
  for (const far of [eye.far, 140000, 260]) {
    world.onBeforeRender(renderer, world, { far });
    for (const material of [terrain, aircraft.material])
      assert.equal(renderer.properties.get(material).uniforms.logDepthBufFC.value, 2 / Math.log2(1 + far));
  }
  prepare([{ mesh }], { ...camera, logarithmicDepth: false });
  shaders.length = 0;
  renderer.compile(world, eye);
  assert.ok(shaders.length > 0 && shaders.every(({ source }) => !source.includes('#define USE_LOGARITHMIC_DEPTH_BUFFER')));
});

test('Outdoor skids and tire mist enter the same depth space as the road, leaving the sky at infinity', staged, t => {
  const { outdoor, makeMesh, prepare, shaders } = fixture(t);
  const skids = GE.skids(outdoor.studio, () => 0);
  for (let i = 1; i <= 12; i++)
    skids({ x: 0, y: 0, z: -i * .34, yaw: 0, slip: 8, speed: 25, axle: 1.2, track: 1.9 }, i, false);
  prepare([{ mesh: makeMesh(1) }]);
  outdoor.renderer.compile(outdoor.world, outdoor.eye);
  const vertex = shaders.filter(s => s.stage === 'VERTEX_SHADER').map(s => s.source);
  const effects = vertex.filter(source => source.includes('racerMain'));
  assert.equal(effects.length, 2);
  for (const source of effects) {
    assert.match(source, /#define USE_LOGARITHMIC_DEPTH_BUFFER\b/);
    assert.match(source, /gl_Position\s*=.*projectionMatrix[\s\S]+vFragDepth\s*=.*gl_Position\.w/);
  }
  assert.ok(vertex.some(source => /gl_Position\.z\s*=\s*gl_Position\.w/.test(source)
    && !source.includes('#define USE_LOGARITHMIC_DEPTH_BUFFER')));
  outdoor.studio.root.traverse(({ geometry, material }) => {
    if (material?.isShaderMaterial) { geometry.dispose(); material.dispose(); }
  });
});

test('map roads switch only route groups; compact geometry, moving water and evictions survive rebasing', staged, t => {
  const { graphics, outdoor, makeMesh, prepare } = fixture(t);
  const mesh = makeMesh(6, 7, 8, 9, 10, 11, 12, 13, 5);
  const draws = [{ mesh, model: pose([0, 0, 3]) }];
  prepare(draws);
  const record = outdoor.meshes.records.get(mesh), { solid } = record.instances[0];
  assert.deepEqual([...solid.geometry.attributes.position.array.slice(0, 9)], [-3, 2, 1, 3, 2, 1, 0, 2, -1]);
  assert.equal(solid.matrix.elements[14], -3);
  const normal = solid.material, water = normal[8].normalMap, phase = water.offset.clone();
  outdoor.renderer.compile(outdoor.world, outdoor.eye);
  assert.ok(!outdoor.renderer.properties.get(normal[8]).uniforms.outdoorStreet,
    'water must not project repeated shopfronts into the ocean');
  prepare(draws, { ...camera, mapRoads: true });
  assert.ok(water.offset.equals(phase), 'a paused style change cannot advance water');
  const mapped = solid.material;
  for (let i = 0; i < 3; i++) {
    assert.notEqual(mapped[i], normal[i]);
    assert.ok(mapped[i].color.equals(mapped[i + 3].color), 'each bridge must match its route class');
  }
  assert.ok(mapped[0].color.b > mapped[0].color.r && mapped[1].color.r > mapped[1].color.b);
  assert.deepEqual(mapped.slice(6), normal.slice(6), 'street asphalt, paint and water keep their native roles');
  prepare([{ mesh, model: pose([-2048, 0, 3]) }], { ...camera, materialOrigin: [-19922944, -2048] }, 2);
  assert.equal(solid.material, normal);
  assert.ok(!water.offset.equals(phase));
  let released = 0;
  solid.geometry.addEventListener('dispose', () => released++);
  graphics.releaseMesh(mesh);
  graphics.releaseMesh(mesh);
  assert.equal(released, 1);
  assert.equal(solid.parent, null);
  assert.equal(outdoor.meshes.records.size, 0);
  assert.equal(graphics.meshSources.size, 0);
  assert.throws(() => prepare(draws), /without a live Racer mesh/);
});

test('flight paint follows road width and station through a clipped bend and page split, but never the map palette', staged, t => {
  const { graphics, outdoor, prepare, shaders } = fixture(t);
  const finish = work => {
    let step;
    do step = work.next(); while (!step.done);
    return step.value;
  };
  const tile = { x: 0, z: 0, step: 32, heights: new Int16Array(1089).fill(30), water: new Uint8Array(1089) };
  const part = finish(indexAtlasFeatures({ x: 0, z: 0, span: 1024, level: 5, rows: [
    ['road', 'motorway', null, 'osm', [[64, 288], [320, 288], [320, 544]]],
  ] }));
  const { vertices, lanes } = finish(makeAtlasFeatures(tile, [part], undefined, true));
  const cut = lanes[1].start + 3;
  const draws = [0, cut].map((laneStart, i) => ({ lanes, laneStart, model: pose([0, 0, 0]),
    mesh: graphics.mesh({ vertices: vertices.subarray(laneStart * 10, i ? vertices.length : cut * 10) }, true) }));
  prepare(draws);
  for (const { mesh, laneStart } of draws) {
    const { uv, position } = outdoor.meshes.records.get(mesh).geometry.attributes;
    let west = false, east = false;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), z = -position.getZ(i), bend = laneStart + i >= lanes[1].start;
      assert.ok(Math.abs(uv.getX(i) - (bend ? 320 - x : z - 288) / 12) < .0001);
      assert.ok(Math.abs(uv.getY(i) - (bend ? 256 + z - 288 : x - 64)) < .0001);
      west ||= uv.getX(i) < -.99;
      east ||= uv.getX(i) > .99;
    }
    assert.ok(west && east, 'the strip must reach both shoulders');
  }
  outdoor.renderer.compile(outdoor.world, outdoor.eye);
  const vertex = shaders.find(s => s.stage === 'VERTEX_SHADER' && s.source.includes('flightLane = uv'));
  assert.ok(vertex && vertex.source.indexOf('mapTransform * pavementMeters') < vertex.source.indexOf('mat2(mapTransform) * tile'));
  assert.ok(shaders.some(s => s.stage === 'FRAGMENT_SHADER' && s.source.includes('laneDash') &&
    s.source.includes('laneCurb') && s.source.includes('laneMedian') && s.source.includes('roadMineral')));
  const road = outdoor.meshes.records.get(draws[0].mesh).instances[0].solid;
  const pavement = road.material;
  prepare(draws, { ...camera, mapRoads: true });
  assert.ok(road.material[0].isMeshBasicMaterial && !road.material[0].vertexColors);
  prepare(draws, { ...camera, materialOrigin: [0, 0] });
  assert.equal(road.material, pavement);
});

test('WFT1 and Atlas grade the same shore through mixed facets, including both edges of a streamed tile', staged, t => {
  const { graphics, outdoor } = fixture(t);
  const water = Uint8Array.from({ length: 33 * 33 }, (_, i) => i < 16 * 33 ? 2 : 0);
  const tile = { level: 8, x: 0, z: 0, step: 32, water, heights: new Int16Array(water.length).fill(73) };
  const atlas = makeAtlasGround(tile);
  let page;
  do page = atlas.next(); while (!page.done);
  const wft = graphics.mesh(makeElevationMesh(tile), true), globe = graphics.mesh(page.value, true);
  const draws = [{ mesh: wft }, { mesh: globe, model: pose([1024, 0, 0]) }];
  const frame = { terrain: { visible: [{ mesh: wft, water }] }, flight: { mode: 'chase' } };
  const sources = draws.map(({ mesh }) => graphics.meshSources.get(mesh).slice(0));
  outdoor.prepare(draws, camera, 1, frame, 320, 180);
  const profiles = draws.map(({ mesh }, index) => {
    const { geometry } = outdoor.meshes.records.get(mesh), { position, uv } = geometry.attributes;
    assert.equal(geometry.groups.length, 1, 'the same shader spans water and land');
    assert.deepEqual(graphics.meshSources.get(mesh), sources[index]);
    const profile = [];
    for (let i = 0; i < position.count; i++) {
      const row = -position.getZ(i) / tile.step;
      const wet = uv.getX(i);
      if (position.getY(i) !== 73 || (profile[row] ?? wet) !== wet)
        assert.fail(`wrong elevation or broken shore at vertex ${i}`);
      profile[row] = wet;
    }
    assert.ok(profile[14] > profile[15] && profile[15] > .5 && .5 > profile[16] && profile[16] > profile[17],
      'a graded shelf should cross the original wet/dry sample pair');
    return profile;
  });
  assert.deepEqual(profiles[0], profiles[1], 'no step between the two render paths');
});

test('the offline palette distinguishes wet forest from desert without treating blank ocean as arid land', () => {
  assert.ok(sampleLandCover(-61, -6) > .85 && sampleLandCover(12, 22) < .13);
  assert.equal(sampleLandCover(0, 0), null);
  assert.equal(sampleLandCover(-180, 66), sampleLandCover(180, 66));
  // Locations independently projected with tools/WorldFlight/build.py's regional transforms.
  for (const [region, x, z, lon, lat] of [
    ['conus', 4982, -59311, -122.035, 47.026], ['conus', 537192, -1432319, -112.115, 36.07],
    ['alaska', -2311897, -588291, 172.7, 52.8], ['hawaii', -18393, -9353, -158.03, 21.22],
  ]) {
    const [u, v] = geographicCoordinates[region](x, z);
    assert.ok(Math.abs(u - lon - Math.round((u - lon) / 360) * 360) < .01 && Math.abs(v - lat) < .01);
  }
});

test('Outdoor submits geographic cover at altitude and keeps the same dry/wet boundary after rebasing', staged, t => {
  const { graphics, outdoor, shaders } = fixture(t);
  const assets = { leaves: new GE.MeshStandardMaterial(), wood: new GE.MeshStandardMaterial() };
  const scenery = createFlightScenery(GE, outdoor.studio.root, outdoor.lighting, assets);
  t.after(() => { scenery.dispose(); assets.leaves.dispose(); assets.wood.dispose(); });
  const tile = { level: 8, heights: new Int16Array(1089).fill(1130), water: new Uint8Array(1089) };
  const geometry = makeElevationMesh(tile);
  const draws = [[4982, -59311], [537192, -1432319]].map(([x, z]) => ({
    mesh: graphics.mesh(geometry, true), model: pose([x, 0, z]),
  }));
  const city = prepareWorldBuildings('Seattle', [[1, 24, 'height', [[10, 18], [40, 18], [40, 42], [10, 42]]]],
    { sample: () => 1130 });
  const block = { mesh: graphics.mesh(city.mesh, true), model: pose([0, 0, 0]) };
  const frame = { flight: { woodland: { region: 'conus', pages: [] }, blocks: [block] },
    world: { landingSurfaces: [] }, player: { x: 0, z: 0, y: 8500 } };
  scenery.update(frame, null, true, new Set());
  outdoor.prepare([...draws, block], { ...camera, materialOrigin: [0, 0] }, 0, frame, 320, 180);
  const [rainier, canyon] = draws.map(({ mesh }) => outdoor.meshes.records.get(mesh).geometry.attributes);
  assert.ok(rainier.landCover.getX(0) > .77 && canyon.landCover.getX(0) < .39);
  assert.deepEqual(rainier.position.array, canyon.position.array, 'different cover must not change elevations');
  assert.deepEqual(rainier.uv.array, canyon.uv.array, 'or the shoreline and relief');
  outdoor.renderer.compile(outdoor.world, outdoor.eye);
  assert.ok(shaders.some(({ stage, source }) => stage === 'VERTEX_SHADER' && source.includes('position.y, landCover')));
  const terrainShader = shaders.find(({ stage, source }) => stage === 'FRAGMENT_SHADER' && source.includes('sandstone'))?.source;
  assert.ok(terrainShader?.includes('vElevation.w') && terrainShader.includes('#define USE_LOGARITHMIC_DEPTH_BUFFER'));
  const paving = terrainShader.indexOf('paving, urban * weight');
  assert.ok(paving > terrainShader.indexOf('vec3 beforeYards') && paving < terrainShader.indexOf('beforeYards, lawn'),
    'the flight pass should retain grass between mapped paved yards, not overpaint the waterfront again');
  const rebased = graphics.mesh(geometry, true);
  outdoor.prepare([{ mesh: rebased, model: pose([886, 0, 81]) }], { ...camera, materialOrigin: [4096, -59392] },
    0, frame, 320, 180);
  assert.deepEqual(outdoor.meshes.records.get(rebased).geometry.attributes.landCover.array, rainier.landCover.array);
});

test('a terrain LOD join keeps its signed elevations but lights as ground on either side', staged, t => {
  const { graphics, outdoor, prepare } = fixture(t);
  const tile = { x: 2, z: 0, level: 8, heights: new Int16Array(1089).fill(-3), water: new Uint8Array(1089) };
  const neighbor = { ...tile, x: 0, level: 7, heights: new Int16Array(1089).fill(5) };
  const seam = makeElevationSeam(tile, 0, neighbor);
  const mesh = graphics.mesh(seam, true);
  prepare([{ mesh }]);
  const { position, normal } = outdoor.meshes.records.get(mesh).geometry.attributes;
  assert.deepEqual(new Set(Array.from({ length: position.count }, (_, i) => position.getY(i))), new Set([-3, 5]));
  assert.ok(normal.array.every((n, i) => i % 3 !== 1 || n > .99), 'dark vertical faces must not outline a tile');
});

test('a mapped ridge smooths shared dry-corner shading without moving the native terrain samples', staged, t => {
  const { graphics, outdoor, prepare } = fixture(t);
  const heights = new Int16Array(33 * 33);
  heights[17 * 33 + 16] = 28;
  const tile = makeElevationMesh({ level: 8, heights, water: new Uint8Array(heights.length) });
  const mesh = graphics.mesh(tile, true), source = graphics.meshSources.get(mesh).slice(0);
  prepare([{ mesh }]);
  const { position, normal, color } = outdoor.meshes.records.get(mesh).geometry.attributes;
  const native = new Set(), shaded = new Set();
  for (let i = 0; i < position.count; i++) {
    const j = (i - i % 3 + (3 - i % 3) % 3) * 10;
    if (position.getX(i) !== tile.vertices[j] || position.getY(i) !== tile.vertices[j + 1] ||
        -position.getZ(i) !== tile.vertices[j + 2]) assert.fail(`moved terrain vertex ${i}`);
    if (position.getX(i) === 512 && position.getZ(i) === -512) {
      native.add(tile.vertices[j + 4]);
      shaded.add(`${normal.getY(i)}/${color.getX(i)}`);
    }
  }
  assert.ok(native.size > 1, 'fixture has a faceted ridge');
  assert.equal(shaded.size, 1);
  assert.deepEqual(graphics.meshSources.get(mesh), source);
});

test('Seattle walls fit whole window bays along the supplied diagonal footprint, with a mipmapped pane and sill', staged, t => {
  const { graphics, outdoor, prepare } = fixture(t);
  const building = [1, 23, 'height', [[1, 2], [13, 11], [5, 22], [-7, 13]]];
  const { mesh: block } = prepareWorldBuildings('Seattle', [building], { sample: () => 12 });
  const mesh = graphics.mesh(block, true);
  prepare([{ mesh }]);
  const record = outdoor.meshes.records.get(mesh);
  const wall = record.materials.indexOf(surfaceFinish.metalFacade), { start } = record.geometry.groups[wall];
  const { uv } = record.geometry.attributes, sheet = record.instances[0].solid.material[wall].map;
  assert.equal(uv.getX(start + 1), uv.getX(start + 5), 'joined wall triangles must meet at the same bay');
  assert.equal(uv.getY(start + 1), uv.getY(start + 5));
  assert.equal((uv.getX(start + 1) - uv.getX(start)) * 8, 6, '15 m wall, not the 12 m projected axis');
  assert.equal((uv.getY(start + 1) - uv.getY(start)) * 8, 8, '28 m elevation including the buried base');
  const { data, width } = sheet.image;
  const luminance = y => data[(y * width + 11) * 4 + 1];
  assert.ok(sheet.generateMipmaps && luminance(4) > luminance(12) + 55, 'sill and glass need contrast');
});

test('continuous pedestrian fades keep exact independent opacities and release bounded materials', staged, t => {
  const { graphics, outdoor, makeMesh, prepare } = fixture(t);
  const mesh = makeMesh(0), seen = new Set();
  for (let i = 1; i <= 60; i++) {
    const opacity = i / 61;
    prepare([{ mesh, opacity }, { mesh, opacity: 1 - opacity }]);
    const [a, b] = outdoor.meshes.records.get(mesh).instances.map(({ solid }) => solid.material[0]);
    assert.equal(a.opacity, opacity);
    assert.equal(b.opacity, 1 - opacity);
    seen.add(a).add(b);
  }
  assert.equal(seen.size, 2);
  for (const material of seen) material.addEventListener('dispose', () => seen.delete(material));
  graphics.releaseMesh(mesh);
  assert.equal(seen.size, 0);
});

test('an Atlas sky-only warmup is permitted, but an empty renderer never passes', staged, t => {
  const { outdoor, prepare } = fixture(t);
  prepare([]);
  let calls = 1;
  t.mock.method(outdoor.renderer, 'render', () => Object.assign(outdoor.renderer.info.render, { calls, triangles: calls * 2 }));
  assert.throws(() => outdoor.draw(true), /could not draw/, 'ordinary chase requires a visible subject');
  outdoor.prepare([], camera, 15, { flight: { mode: 'chase' }, world: { atlas: {} } }, 320, 180);
  outdoor.draw(true);
  assert.equal(outdoor.diagnostics(), null, 'warmup is not a delivered frame');
  outdoor.render([], camera, 15, { flight: {} }, 320, 180);
  const report = outdoor.diagnostics();
  assert.equal(report.outdoor.environment.kind, 'flight');
  assert.equal(report.outdoor.vehicle, null);
  assert.equal(report.outdoor.seconds, 15);
  assert.equal(report.engineMeshDrawCalls, 0);
  calls = 0;
  assert.throws(() => outdoor.draw(true), /could not draw/);
});
