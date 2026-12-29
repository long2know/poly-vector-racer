import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { FlightScene } from '../../src/StuntRacer.Browser/wwwroot/flight-scene.js';
import { WorldFlightScene, WorldScenery } from '../../src/StuntRacer.Browser/wwwroot/world-flight-scene.js';
import { WorldAtlasScene } from '../../src/StuntRacer.Browser/wwwroot/world-atlas-scene.js';
import { TrainingFlightScene, DuelFlightScene } from '../../src/StuntRacer.Browser/wwwroot/training-flight-scene.js';
import { RaceScene } from '../../src/StuntRacer.Browser/wwwroot/scene.js';
import { Graphics } from '../../src/StuntRacer.Browser/wwwroot/engine/graphics.js';
import { createRacerFlight } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-flight.js';
import { pose, transform } from '../../src/StuntRacer.Browser/wwwroot/engine/math.js';

const release = new URL('../../src/StuntRacer.Browser/wwwroot/engine/game-engine/outdoor.js', import.meta.url);
const GE = existsSync(release) ? await import(release) : null;
const staged = { skip: !GE && 'Run scripts/restore-game-engine.sh to stage the shared engine' };
const strip = { name: 'Test strip', centerX: 0, centerZ: 0, height: 8, width: 80, length: 3000, heading: 0 };
const bay = { name: 'Bay', seaHeight: 0, gearClearance: 2.4, landingSurfaces: [strip],
  islands: [{ ...strip, width: 4000, length: 6000 }] };
const aircraft = { x: 0, y: 10.4, z: -1300, gearDown: true, afterburner: false,
  speed: 87, throttle: .4, fuel: .73, yaw: 0, pitch: 0, roll: 0,
  up: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 } };
const state = (overrides, flight) => ({ phase: 'racing', flight: { time: 4.3, aircraft: { ...aircraft, ...overrides }, ...flight } });
const near = (a, b) => assert.ok(Math.abs(a - b) < .0001, `${a} != ${b}`);

function fixture(t) {
  const { studio } = GE.createStudio(true), root = studio.root;
  const assets = { sky: new GE.Texture(), horizon: new GE.Texture(), concrete: new GE.Texture(),
    grass: new GE.Texture(), gravel: new GE.Texture(), wood: new GE.MeshStandardMaterial(), leaves: new GE.MeshStandardMaterial() };
  const lighting = GE.createOutdoorLighting(new GE.Scene(), { shadowMap: {} }, { high: true, assets });
  // Exercise Graphics' real compact as well as full-precision mesh layout.
  const graphics = { mesh: Graphics.prototype.mesh, releaseMesh: Graphics.prototype.releaseMesh, makeNativeCurrent() {},
    gl: new Proxy({}, { get: () => () => ({}) }), meshBytes: 0, meshes: new Set(), meshSources: new Map() };
  const art = createRacerFlight(GE, { studio, assets, lighting, sourceFor: mesh => graphics.meshSources.get(mesh) });
  t.after(() => {
    art.dispose();
    lighting.dispose();
    for (const texture of Object.values(assets)) texture.dispose();
  });
  function show(scene, snapshot, mode) {
    const frame = scene.update(snapshot, .016, mode);
    art.update(frame.outdoor);
    root.updateMatrixWorld(true);
    return frame;
  }
  return { art, root, graphics, assets, show };
}

function bounds(group) {
  const lo = new GE.Vector3(Infinity, Infinity, Infinity), hi = lo.clone().negate(), p = new GE.Vector3();
  group.traverseVisible(node => {
    if (!node.geometry) return;
    const { position } = node.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld);
      lo.min(p); hi.max(p);
    }
  });
  return { lo, hi };
}

test('Outdoor aircraft keep distinct span, pointed nose, nozzles, bank and tyre contact; never draw a second jet', staged, t => {
  const { art, graphics, root, show } = fixture(t);
  for (const [id, span, nose, clearance, exhaust] of [
    ['f18', 5.8, 8.3, 2.4, 6.6], ['f14', 8.5, 9.6, 2.1, 8],
    ['f15', 7.03, 9.2, 2.4, 7.7], ['sr71', 8.56, 15.2, 3.2, 11.58],
  ]) {
    const scene = new FlightScene(graphics, { ...bay, gearClearance: clearance }, id);
    const y = strip.height + clearance;
    const { draws, outdoor } = show(scene, state({ y, afterburner: true }));
    const { body, canopy, gear, flame, islands } = outdoor.flight;
    assert.deepEqual(draws.filter(art.replaces), [islands.ground, islands.buildings, body, canopy, gear, flame]);
    assert.ok(!art.replaces({ ...body }), 'replacement is by final draw identity, not mesh handle');
    const wings = root.getObjectByName(`Flight / ${id} airframe`), shape = bounds(root.getObjectByName('Flight / aircraft pose'));
    assert.ok(Math.abs(shape.hi.x - span) < .17, `${id} lost its planform`);
    near(shape.lo.z, -aircraft.z - nose);
    near(bounds(root.getObjectByName('Flight / undercarriage')).lo.y, strip.height);
    near(bounds(root.getObjectByName('Flight / afterburners')).lo.z, -aircraft.z + exhaust);
    const skin = wings.children.find(o => o.material.name.endsWith('skin'));
    assert.ok(skin.material.normalMap && skin.material.isMeshPhysicalMaterial);
    assert.match(skin.material.customProgramCacheKey(), /outdoor-response.*outdoor\/horizon/);
    const attitude = pose([31, 200, -45], 1.2, .3, -.5);
    const axis = i => ({ x: attitude[i], y: attitude[i + 1], z: attitude[i + 2] });
    scene.orbitFlightView(80, -63);
    const bank = show(scene, state({ x: 31, y: 200, z: -45, gearDown: false, up: axis(4), forward: axis(8) }));
    const s = new GE.Matrix4().makeScale(1, 1, -1);
    assert.deepEqual(wings.matrixWorld, new GE.Matrix4().fromArray(bank.outdoor.flight.body.model).premultiply(s).multiply(s));
    assert.equal(art.diagnostics().view, 'orbit');
    assert.equal(root.getObjectByName('Flight / afterburners').visible, false);
    assert.equal(root.getObjectByName('Flight / undercarriage').visible, false);
    scene.dispose();
  }
});

test('authored flight dressing reads from the normal launch view and keeps the runway and mesa at native heights', staged, t => {
  const { art, root, graphics, assets, show } = fixture(t);
  const snapshot = state({ y: 258, z: -3810, speed: 95 });
  const scene = new FlightScene(graphics, bay);
  const { camera } = show(scene, snapshot);
  const eye = new GE.PerspectiveCamera(camera.fov * 180 / Math.PI, 16 / 9, .12, camera.far);
  const reflected = p => new GE.Vector3(p[0], p[1], -p[2]);
  eye.position.copy(reflected(camera.eye));
  eye.lookAt(reflected(camera.target));
  eye.updateMatrixWorld();
  const land = root.getObjectByName('Flight / authored islands');
  const turf = land.getObjectByName('Flight / coastal meadow'), meadow = bounds(turf);
  near(meadow.lo.y, 8); near(meadow.hi.y, 8);
  const albedo = turf.geometry.attributes.color;
  for (let i = 0; i < albedo.count; i++) assert.ok(albedo.getY(i) > .03, 'overlapping shade blacked out the meadow');
  const foliage = land.getObjectByName('Flight / windbreaks'), trunks = land.getObjectByName('Flight / windbreak trunks');
  assert.equal(foliage.material, assets.leaves, 'use the shared cutout foliage rather than solid hulls');
  assert.ok((trunks.geometry.index.count + foliage.geometry.index.count) / 3 <= 20, 'exceeded the old far-tree budget');
  const stem = new GE.Matrix4(), spray = new GE.Matrix4();
  for (let i = 0; i < foliage.count; i++) {
    trunks.getMatrixAt(i, stem);
    foliage.getMatrixAt(i, spray);
    const trunk = stem.elements, crown = spray.elements;
    near(trunk[12], crown[12]); near(trunk[14], crown[14]);
    assert.ok(trunk[13] <= meadow.lo.y && trunk[13] + trunk[5] > crown[13] + crown[5] * .5,
      'trunk must reach from the ground into its own crown');
  }
  near(bounds(root.getObjectByName('Flight / airfield / Flight / asphalt')).hi.y, 8.045);
  for (const name of ['harbor town', 'windbreaks', 'shore rocks']) {
    const stock = land.getObjectByName(`Flight / ${name}`);
    const matrix = new GE.Matrix4(), p = new GE.Vector3();
    let visible = 0;
    for (let i = 0; i < stock.count; i++) {
      stock.getMatrixAt(i, matrix);
      p.setFromMatrixPosition(matrix).applyMatrix4(stock.matrixWorld).project(eye);
      if (Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) < 1) visible++;
    }
    assert.ok(visible > 100, `${name} not visible on approach`);
  }
  const high = art.diagnostics().trees;
  art.setQuality(false);
  show(scene, snapshot);
  assert.ok(art.diagnostics().trees < high);
  assert.equal(foliage.count, trunks.count, 'balanced must not leave floating crowns');
  let released = 0;
  land.getObjectByName('Flight / windbreaks').addEventListener('dispose', () => released++);
  const range = new TrainingFlightScene(graphics, { ...bay,
    landingSurfaces: [{ ...strip, centerX: -490, centerZ: -3840, width: 70, length: 1150, height: 26 }],
    islands: [{ centerX: -180, centerZ: -3950, width: 1150, length: 1700, height: 26, heading: 0 },
      { centerX: -105, centerZ: -3310, width: 275, length: 280, height: 145, heading: .12 }] });
  show(range, state(snapshot.flight.aircraft, { training: { props: [] } }));
  assert.equal(released, 1);
  const mesa = root.getObjectByName('Flight / authored islands').children[1];
  const walls = bounds(mesa.getObjectByName('Flight / rock strata'));
  near(walls.lo.y, 26); near(walls.hi.y, 145);
  assert.equal(mesa.getObjectByName('Flight / shoals and breakers'), undefined, 'no sea on a raised mesa');
  scene.dispose(); range.dispose();
});

test('World cockpit localizes before matrix products: clear windscreen, readable panels and intact live HUD', staged, t => {
  const { art, graphics, root, show } = fixture(t);
  const x = 6_291_456.3125, z = -4_194_304.125;
  const terrain = { region: { landmarks: [] }, attach() {}, draw: () => [], dispose() {} };
  const scene = new WorldFlightScene(graphics, { ...bay, islands: [], runwayStart: { x, z },
    landingSurfaces: [{ ...strip, centerX: x, centerZ: z + 20 }],
    geography: { destination: { name: 'Test', targetX: x, targetZ: z + 1200 } } }, terrain, 'f14');
  const snapshot = state({ x, z, y: 1234 });
  const { draws, outdoor, camera } = show(scene, snapshot, 'cockpit');
  assert.equal(root.getObjectByName('Flight / authored islands'), undefined);
  assert.equal(outdoor.player, snapshot.flight.aircraft);
  assert.equal(outdoor.eye, camera.eye);
  assert.deepEqual(outdoor.materialOrigin, [6_291_456, -4_194_304]);
  assert.deepEqual(draws.filter(art.replaces), [outdoor.flight.body]);
  assert.ok(draws.some(d => d.mesh === scene.combiner && d.opacity < .2 && !art.replaces(d)));
  assert.equal(draws.filter(d => d.mesh === scene.instrumentBar && !art.replaces(d)).length, 2);
  assert.equal(art.diagnostics().instruments.altitudeFeet, Math.round(1234 * 3.28084));
  assert.equal(art.diagnostics().airfields, 1);
  const origin = new GE.Vector3(camera.eye[0], camera.eye[1], -camera.eye[2]);
  function firstHit(x, y, z) {
    const hits = [], ray = { origin, direction: new GE.Vector3(x, y, -z).normalize() };
    root.traverseVisible(o => { if (o.isMesh) o.raycast({ ray, near: .12, far: 5 }, hits); });
    return hits.sort((a, b) => a.distance - b.distance)[0]?.object.name;
  }
  for (const a of [-.42, -.28, 0, .28, .42]) for (const b of [-.06, 0, .17, .3])
    assert.equal(firstHit(a, b, 1), undefined, `blocked sight line at ${a}, ${b}`);
  for (const m of outdoor.flight.displayFrames) for (const u of [-.23, 0, .23]) for (const v of [-.21, 0, .21]) {
    const [a, b, c] = transform(m, [u, v, -.124]);
    assert.match(firstHit(a, b - 1.59, c - .89), /screens$/, `screen occlusion at ${u}, ${v}`);
  }
  for (const view of ['left', 'rear', 'forward-right']) {
    scene.setFlightView(view);
    const next = show(scene, snapshot, 'cockpit');
    assert.deepEqual(next.camera.eye, camera.eye);
    assert.equal(art.diagnostics().view, view);
    assert.equal(root.getObjectByName('Flight / f14 forebody').visible, false);
    assert.equal(root.getObjectByName('Flight / f14 airframe').visible, true);
  }
  scene.dispose();
});

test('Atlas seam keeps the jet, labels and instanced rooftop details on their exact source tile and retires them together', staged, t => {
  const { art, graphics, root, show } = fixture(t);
  const half = 19922944, x = half - 1024;
  const terrain = { tiles: [], features: [], frame() { return this; }, dispose() {} };
  const scene = new WorldAtlasScene(graphics, { ...bay, atlas: { destination: { x, z: 0 } }, landingSurfaces: [] }, terrain, 'sr71');
  scene.setMapRoads(true);
  const east = state({ x: half - .25, z: 40, y: 250, gearDown: false });
  const empty = show(scene, east);
  assert.equal(root.getObjectByName('Flight / authored islands'), undefined);
  assert.ok(empty.draws.every(art.replaces), 'an empty map must not install an island or substitute runway');
  terrain.tiles = [{ key: 'end', x, z: 0, step: 32, heights: new Int16Array(1089).fill(12), water: new Uint8Array(1089) }];
  terrain.features = [{ key: 'tower', level: 5, x, z: 0, span: 1024, rows: [
    ['building', 'commercial', null, 'osm', [[800, 32], [800, 96], [864, 96], [864, 32]], 120],
    ['landmark', 'monument', 'Tower', 'osm', [[832, 64]]],
  ] }];
  let frame;
  for (let i = 0; i < 50 && !art.diagnostics().mappedDetails; i++) frame = show(scene, east);
  assert.ok(art.diagnostics().mappedDetails > 2);
  const detail = root.getObjectByName('Flight / mapped roof plant and windows');
  const matrix = new GE.Matrix4();
  detail.getMatrixAt(0, matrix);
  const center = new GE.Vector3().setFromMatrixPosition(matrix).applyMatrix4(detail.matrixWorld);
  assert.ok(center.x > -224 && center.x < -160 && center.z < -32 && center.z > -96 && center.y >= 132);
  const west = show(scene, state({ x: -half + .125, z: 40, y: 250, gearDown: false }));
  assert.deepEqual(west.landmarkAnchors, frame.landmarkAnchors);
  assert.equal(west.camera.mapRoads, true);
  near(west.outdoor.flight.body.model[12], .125);
  assert.equal(root.getObjectByName('Flight / mapped roof plant and windows'), detail);
  let releases = 0;
  detail.addEventListener('dispose', () => releases++);
  terrain.features = [];
  show(scene, east);
  assert.equal(detail.parent, null);
  assert.equal(releases, 1);
  scene.dispose();
  assert.equal(graphics.meshBytes, 0);
});

test('original traffic, training and duel replace their actual animated draws and release borrowed and owned resources correctly', staged, t => {
  const { art, graphics, root, assets, show } = fixture(t);
  const source = new FlightScene(graphics, { ...bay, islands: [], sourceWorld: { objects: [], surfaces: [], mapOutline: [] } });
  const display = { speedKnots: 298, altitudeFeet: 7015, headingDegrees: 96, thrustPercent: 61 };
  const activity = { apron: strip, actors: [{ ...aircraft, kind: 'aircraft', x: 75 }, { ...aircraft, kind: 'service-car' }] };
  const frame = show(source, state({}, { display, activity }), 'cockpit');
  assert.equal(root.getObjectByName('Flight / authored islands'), undefined);
  assert.equal(art.diagnostics().instruments.speedKnots, 298);
  assert.deepEqual(frame.draws.filter(art.replaces), [...frame.outdoor.flight.traffic, frame.outdoor.flight.body]);
  assert.equal(root.getObjectByName('Flight / ambient aircraft').matrixWorld.elements[12], 75);
  const position = { x: -20, y: 40, z: 50 };
  const training = new TrainingFlightScene(graphics, bay);
  const range = show(training, state({}, { training: { props: [{ kind: 'drone', position, tagged: false },
    { kind: 'beacon', position, tagged: true }] } }));
  assert.ok(range.outdoor.flight.targets.every(({ draw }) => range.draws.includes(draw) && art.replaces(draw)));
  const duel = new DuelFlightScene(graphics, bay);
  for (const inRange of [false, true]) {
    const duelFrame = show(duel, state({}, { duel: { rival: { position, heading: 1 }, nextPass: true, cooldownSeconds: 0, inRange } }));
    assert.ok(art.replaces(duelFrame.draws.at(-1)));
    const glider = root.getObjectByName(`Flight / glider${inRange ? ' tagged' : ''}`);
    assert.equal(glider.visible, true);
    near(glider.matrixWorld.elements[14], -position.z);
  }
  const metal = root.getObjectByName('Flight / cockpit / metal'), map = metal.material.normalMap;
  let borrowed = 0, released = 0;
  assets.concrete.addEventListener('dispose', () => borrowed++);
  for (const resource of [metal.material, metal.geometry, map]) resource.addEventListener('dispose', () => released++);
  art.setQuality(false);
  assert.equal(map.anisotropy, 2);
  art.update(null);
  assert.equal(art.diagnostics().active, false);
  art.dispose(); art.dispose();
  assert.equal(root.children.length, 0);
  assert.equal(released, 3);
  assert.equal(borrowed, 0);
  source.dispose(); training.dispose(); duel.dispose();
  assert.equal(graphics.meshBytes, 0);
});

test('Seattle decoration remaps the actual car and each wheel by draw, not the shared mesh or ghost', () => {
  const terrain = { attach() {}, draw: () => [], region: {}, dispose() {} }, empty = { vertices: [] };
  const graphics = { mesh: mesh => mesh }, scenery = new WorldScenery(graphics, terrain);
  const race = new RaceScene(graphics, { length: 0, points: [] }, { land: empty, props: empty, road: empty });
  const player = { ...aircraft, x: 6145, z: -6141, steer: .27, roll: -.1 };
  const frame = race.update({ phase: 'racing', player, impact: 0, lapTime: 2, ghost: { enabled: true, car: player } }, .016);
  const item = ({ body, steering, wheels }) => [body, steering, ...wheels];
  const before = item(frame.outdoor.vehicle);
  scenery.decorate(frame, player.x, player.z, { view: 'ground' });
  const after = item(frame.outdoor.vehicle);
  assert.equal(new Set(after).size, 6);
  assert.equal(frame.outdoor.terrain, terrain);
  assert.equal(frame.outdoor.materialOrigin, frame.camera.materialOrigin);
  assert.equal(frame.outdoor.eye, frame.camera.eye);
  after.forEach((draw, i) => {
    assert.ok(frame.draws.includes(draw) && !frame.draws.includes(before[i]) && !draw.opacity);
    near(draw.model[12], before[i].model[12] - 6144);
    near(draw.model[14], before[i].model[14] + 6144);
  });
  scenery.dispose();
});
