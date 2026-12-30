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
import { planOriginalFlight } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-flight-original.js';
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

function fixture(t, engine = GE) {
  const { studio } = GE.createStudio(true), root = studio.root;
  const assets = { sky: new GE.Texture(), horizon: new GE.Texture(), concrete: new GE.Texture(),
    grass: new GE.Texture(), gravel: new GE.Texture(), wood: new GE.MeshStandardMaterial(), leaves: new GE.MeshStandardMaterial() };
  const lighting = GE.createOutdoorLighting(new GE.Scene(), { shadowMap: {} }, { high: true, assets });
  // Exercise Graphics' real compact as well as full-precision mesh layout.
  const graphics = { mesh: Graphics.prototype.mesh, releaseMesh: Graphics.prototype.releaseMesh, makeNativeCurrent() {},
    gl: new Proxy({}, { get: () => () => ({}) }), meshBytes: 0, meshes: new Set(), meshSources: new Map() };
  const art = createRacerFlight(engine, { studio, assets, lighting, sourceFor: mesh => graphics.meshSources.get(mesh) });
  t.after(() => {
    art.dispose();
    lighting.dispose();
    for (const texture of Object.values(assets)) texture.dispose();
  });
  function show(scene, snapshot, mode, eye) {
    const frame = scene.update(snapshot, .016, mode);
    art.update(frame.outdoor, eye);
    root.updateMatrixWorld(true);
    return frame;
  }
  return { art, root, graphics, assets, lighting, show };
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

function pointOn(pad, x, z) {
  const c = Math.cos(pad.heading), s = Math.sin(pad.heading);
  return { x: pad.centerX + x * c + z * s, y: .025, z: pad.centerZ - x * s + z * c };
}

function originalAirfield() {
  const first = { ...strip, name: 'Fixture / north', centerX: 350, centerZ: -750, heading: .4, height: 0 };
  const second = { ...first, name: 'Fixture / west', heading: first.heading + Math.PI / 2 };
  const deck = { ...strip, name: 'Carrier deck', centerX: -4800, centerZ: -4000, length: 260 };
  const surfaces = [first, second].map(pad => {
    const a = pad.width / 2, b = pad.length / 2;
    return { kind: 'runway', vertices: [[-a, -b], [-a, b], [a, b], [a, -b]].map(([x, z]) => pointOn(pad, x, z)) };
  });
  const water = { kind: 'water', vertices: [[3000, 0], [3000, 1000], [3300, 1000], [3300, 300],
    [3700, 300], [3700, 1000], [4000, 1000], [4000, 0]].map(([x, z]) => ({ x, y: .008, z })) };
  const block = {
    name: 'Original scenery 102', vertices: [0, 120].flatMap(y =>
      [[-3200, 1300], [-3200, 1350], [-3150, 1350], [-3150, 1300]].map(([x, z]) => ({ x, y, z }))),
    faces: [[4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]
      .flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]])
      .map(vertices => ({ vertices, colour: [.5, .5, .5] })),
  };
  const mapOutline = [[-6000, -6000], [-6000, 6000], [6000, 6000], [6000, -6000]].map(([x, z]) => ({ x, y: 0, z }));
  return { ...bay, islands: [], landingSurfaces: [first, second, deck], runwayStart: pointOn(first, 0, -1400),
    runwayHeading: first.heading, sourceWorld: { objects: [block], surfaces: [water, ...surfaces], mapOutline } };
}

test('Original exclusions respect concave shores, approach rotation, the deck and raised objects, not flat detail bounds', () => {
  const world = originalAirfield(), [field, , deck] = world.landingSurfaces;
  world.sourceWorld.objects.push({ name: 'Flat map detail', vertices: world.sourceWorld.mapOutline });
  const { plan } = planOriginalFlight(world);
  assert.ok(plan.isWater(3150, 650));
  assert.ok(!plan.isWater(3500, 650), 'the dry inlet between two arms is not water');
  assert.ok(!plan.isReserved(3500, 650, 100), 'flat detail should not reserve a whole district');
  assert.ok(plan.isReserved(3500, 650, 205), 'a wide footprint reaches water despite its dry centre');
  assert.ok(plan.isReserved(-3175, 1325));
  assert.ok(plan.isReserved(deck.centerX, deck.centerZ));
  const approach = pointOn(field, 0, field.length / 2 + 210);
  assert.ok(plan.isReserved(approach.x, approach.z), 'keep clear beyond the actual rotated threshold');
  assert.ok(!plan.isReserved(approach.x + 600, approach.z));
});

function surfaceBelow(mesh, { x, z }) {
  const hits = [], ray = { origin: new GE.Vector3(x, 1, -z), direction: new GE.Vector3(0, -1, 0) };
  mesh.raycast({ ray, near: 0, far: 2 }, hits);
  return hits[0]?.point.y;
}

test('Original Outdoor builds a glazed tower at the surveyed site and releases its art and terrain', staged, t => {
  const { art, root, graphics, show } = fixture(t);
  const scene = new FlightScene(graphics, originalAirfield());
  show(scene, state());
  const glass = root.getObjectByName('Flight / harbor glass'), plain = root.getObjectByName('Flight / tidal plain');
  const { lo, hi } = bounds(glass);
  near((lo.x + hi.x) / 2, -3175);
  near((lo.z + hi.z) / 2, -1325);
  assert.ok(hi.y > 95 && hi.y <= 120, 'tower glazing must reach the elevated cab');
  near(surfaceBelow(plain, { x: -3175, z: 1325 }), 0);
  const releases = [glass.geometry, glass.material, plain.geometry].map(resource => {
    let count = 0;
    resource.addEventListener('dispose', () => count++);
    return () => count;
  });
  art.dispose(); art.dispose();
  assert.deepEqual(releases.map(count => count()), [1, 1, 1]);
  scene.dispose();
});

test('Original wear follows the actual pad corners below the paint and casts apron shadows down-sun', staged, t => {
  const { art, graphics, root, show } = fixture(t), world = originalAirfield();
  const strip = world.landingSurfaces[0], pad = world.sourceWorld.surfaces.find(s => s.kind === 'runway');
  pad.vertices[1] = pointOn(strip, -strip.width / 2 + 1.5, strip.length / 2 - 2);
  const scene = new FlightScene(graphics, world);
  show(scene, state());
  const wear = root.getObjectByName('Flight / runway wear'), p = new GE.Vector3();
  for (const [i, original] of pad.vertices.entries()) {
    p.fromBufferAttribute(wear.geometry.attributes.position, i).applyMatrix4(wear.matrixWorld);
    near(p.x, original.x); near(-p.z, original.z);
    assert.ok(p.y > original.y && p.y < .052, 'wear must not obscure the raised native centreline');
  }
  assert.ok(wear.receiveShadow && !wear.material.depthWrite, 'keep aircraft shadows and native depth');
  const shadow = wear.parent.getObjectByName('Flight / apron shadows');
  const { plot } = planOriginalFlight(world).fields[0];
  const besideHangar = offset => pointOn(strip, plot.side * (strip.width / 2 + 193), plot.along + 165 + offset);
  assert.ok(surfaceBelow(shadow, besideHangar(34)) > 0, 'the roof casts past its down-sun gable');
  assert.equal(surfaceBelow(shadow, besideHangar(-34)), undefined, 'do not mirror the shadow across the hangar');
  let released = 0;
  for (const resource of [wear.material, wear.material.map, shadow.geometry, shadow.material])
    resource.addEventListener('dispose', () => released++);
  art.dispose();
  assert.equal(released, 4);
  scene.dispose();
});

test('Original Outdoor dresses rotated intersecting strips without redrawing the pads or burying the activity apron', staged, t => {
  const { art, root, graphics, assets, show } = fixture(t), world = originalAirfield();
  const scene = new FlightScene(graphics, world), [first, second] = world.landingSurfaces;
  const entrance = pointOn(first, 0, -3100), apronAt = pointOn(first, -80, -1100);
  const apron = { ...first, width: 38, length: 260, centerX: apronAt.x, centerZ: apronAt.z, height: .035 };
  const snapshot = state({ ...entrance, y: 250, yaw: first.heading,
    forward: { x: Math.sin(first.heading), y: 0, z: Math.cos(first.heading) } }, { activity: { apron, actors: [] } });
  const { draws, outdoor, camera } = show(scene, snapshot);
  const { base, ground, buildings } = outdoor.flight.original;
  assert.ok(draws.includes(ground) && !art.replaces(ground), 'keep the one authoritative runway/water draw');
  assert.deepEqual(draws.filter(art.replaces), [base, buildings, outdoor.flight.body, outdoor.flight.canopy, outdoor.flight.gear]);
  const original = root.getObjectByName('Flight / original scenery');
  assert.ok(draws.includes(scene.activityApron) && !art.replaces(scene.activityApron));
  const asphalt = original.getObjectByName('Flight / runway detail / Flight / asphalt');
  for (const z of [-1200, -1000]) for (const x of [-42, -50, -59]) {
    const y = surfaceBelow(asphalt, pointOn(first, x, z));
    assert.ok(y > 0 && y <= .025, 'both service entrances must span the grass gap flush with the runway');
  }
  assert.equal(art.diagnostics().airfields, 2, 'the carrier must not be surfaced as an airport');
  assert.ok(art.diagnostics().original.aprons > 0);
  const { plan } = planOriginalFlight(world, apron);
  const eye = new GE.PerspectiveCamera(camera.fov * 180 / Math.PI, 16 / 9, .12, camera.far);
  eye.position.set(camera.eye[0], camera.eye[1], -camera.eye[2]);
  eye.lookAt(camera.target[0], camera.target[1], -camera.target[2]);
  eye.updateMatrixWorld();
  const p = new GE.Vector3(), matrix = new GE.Matrix4();
  let visible = 0, lights = 0;
  function check() {
    assert.ok(plan.isReserved(p.x, -p.z), 'airport sites must not be available for planting');
    for (const field of [first, second, apron]) {
      const dx = p.x - field.centerX, dz = -p.z - field.centerZ;
      const c = Math.cos(field.heading), s = Math.sin(field.heading);
      assert.ok(Math.abs(dx * c - dz * s) > field.width / 2 || Math.abs(dx * s + dz * c) > field.length / 2,
        `airport fixture obstructs ${field.name}`);
    }
    p.project(eye);
    return Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) < 1;
  }
  for (const site of original.children.filter(c => c.name === 'Flight / original airfield')) site.traverseVisible(node => {
    if (node.isInstancedMesh) {
      for (let i = 0; i < node.count; i++) {
        node.getMatrixAt(i, matrix);
        p.setFromMatrixPosition(matrix).applyMatrix4(node.matrixWorld);
        if (check()) lights++;
      }
    } else if (node.isMesh) {
      const positions = node.geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        p.fromBufferAttribute(positions, i).applyMatrix4(node.matrixWorld);
        if (p.y < 1) continue;
        if (check()) visible++;
      }
    }
  });
  assert.ok(visible > 100 && lights > 30, 'a launch view must actually show buildings and edge lighting');
  let retired = 0, borrowed = 0;
  original.getObjectByName('Flight / airfield lights').addEventListener('dispose', () => retired++);
  assets.concrete.addEventListener('dispose', () => borrowed++);
  art.setQuality(false);
  const next = show(scene, snapshot, 'cockpit');
  assert.ok(art.replaces(next.outdoor.flight.original.base) && !art.replaces(base));
  assert.equal(root.getObjectByName('Flight / original scenery'), original, 'quality changes must not rebuild the airport');
  const island = new FlightScene(graphics, bay);
  show(island, state());
  assert.equal(original.parent, null);
  assert.equal(retired, 1);
  assert.equal(borrowed, 0);
  assert.equal(art.diagnostics().original, undefined);
  scene.dispose(); island.dispose();
});

test('a failed Original lighting install leaves the native scenery visible and detaches incomplete art', staged, t => {
  const { art, lighting, graphics, root, show } = fixture(t);
  const bind = lighting.bind;
  lighting.bind = group => {
    if (group.name === 'Flight / original scenery') throw new Error('lighting unavailable');
    bind(group);
  };
  const scene = new FlightScene(graphics, originalAirfield());
  const { base, ground, buildings } = show(scene, state()).outdoor.flight.original;
  assert.ok([base, ground, buildings].every(draw => !art.replaces(draw)));
  assert.equal(art.diagnostics().original.active, false);
  assert.equal(root.getObjectByName('Flight / original scenery'), undefined);
  scene.dispose();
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

test('Outdoor places the live airport fleet across the whole apron, with rolling wheels and grounded crew', staged, async t => {
  // Only painting the shared engine's atlas needs a DOM.
  const brush = new Proxy({}, { get: (g, key) => g[key] ?? (() => brush) });
  globalThis.document = { createElement: () => ({ getContext: () => brush }) };
  t.after(() => { delete globalThis.document; });
  const { art, graphics, root, show } = fixture(t), world = originalAirfield();
  const scene = new FlightScene(graphics, world), [strip] = world.landingSurfaces;
  const center = pointOn(strip, 80, -920);
  const apron = { centerX: center.x, centerZ: center.z, width: 38, length: 260, heading: strip.heading, height: .035 };
  const at = (x, z) => ({ ...pointOn(apron, x, z), y: apron.height, yaw: apron.heading, pitch: 0, roll: 0 });
  const cars = [-120, -40, 45, 82, 120].map((z, i) =>
    ({ ...at(-8, z), id: `service-${i}`, kind: 'service-car', phase: 0 }));
  const people = Array.from({ length: 8 }, (_, i) =>
    ({ ...at(16, i * 20 - 80), id: `crew-${i}`, kind: 'walker', phase: i }));
  const eye = new GE.PerspectiveCamera(65, 16 / 9, .12, 30000);
  function look(from, toward) {
    eye.position.set(from.x, 8, -from.z);
    eye.lookAt(toward.x, toward.y, -toward.z);
    eye.updateMatrixWorld();
  }
  function update() {
    return show(scene, state({}, { activity: { apron, actors: [...cars, ...people] } }), 'chase', eye);
  }
  look(at(0, -170), at(0, 0));
  const loading = update();
  assert.ok(art.diagnostics().servicePending);
  assert.deepEqual(loading.draws.filter(draw => draw.mesh === scene.serviceCar),
    loading.outdoor.flight.serviceCars.map(({ draw }) => draw));
  for (const [i, { draw, actor }] of loading.outdoor.flight.serviceCars.entries()) {
    assert.equal(actor, cars[i]);
    assert.equal(art.replaces(draw), false, 'native fallback until the fleet is ready');
    assert.deepEqual(draw.model, pose([actor.x, actor.y, actor.z], actor.yaw));
  }
  await new Promise(setImmediate);
  const { outdoor: { flight }, draws } = update();
  const info = art.diagnostics();
  assert.equal(info.serviceError, null);
  assert.equal(info.servicePending, false);
  assert.equal(info.serviceCars, cars.length);
  assert.equal(info.groundCrew, people.length);
  assert.ok(draws.includes(scene.activityApron) && !art.replaces(scene.activityApron));
  for (const { draws: group } of flight.groundCrew) {
    assert.equal(group.length, 5);
    assert.ok(group.every(d => draws.includes(d) && art.replaces(d)), 'body and all four limbs must retire together');
  }
  const footsteps = root.getObjectByName('Flight / ground crew').getObjectByName('Roma / passi');
  const matrix = new GE.Matrix4(), shade = root.getObjectByName('Roma / sottoscocca');
  footsteps.getMatrixAt(0, matrix);
  assert.ok(matrix.elements[13] > apron.height && matrix.elements[13] < apron.height + .015,
    'the scaled contact shadow must sit just above the apron');
  assert.ok(Math.hypot(matrix.elements[12] - people[0].x, matrix.elements[14] + people[0].z) < .1);
  const far = root.getObjectByName('Roma / hatch / distanza');
  assert.equal(far.count, 5, 'the normal 50 m view and far end must both use Outdoor bodywork');
  assert.ok(far.geometry.index.count / 3 > 1000, 'no box fallback at the normal chase distance');
  assert.equal(shade.count, far.count);
  far.geometry.computeBoundingBox();
  for (const [i, { actor, draw }] of flight.serviceCars.entries()) {
    assert.ok(draws.includes(draw) && art.replaces(draw) && !art.replaces({ ...draw }));
    far.getMatrixAt(i, matrix);
    const direction = new GE.Vector3(0, 0, -1).transformDirection(matrix);
    near(direction.x, Math.sin(actor.yaw)); near(direction.z, -Math.cos(actor.yaw));
    near(matrix.elements[12], actor.x); near(matrix.elements[14], -actor.z);
    near(new GE.Vector3(0, far.geometry.boundingBox.min.y, 0).applyMatrix4(matrix).y, apron.height);
    const scale = new GE.Vector3().setFromMatrixScale(matrix), model = GE.automobileSize.hatch;
    near(scale.x * model.width, 1.94); near(scale.y * model.height, 1.525); near(scale.z * model.length, 3.8);
    const paint = new GE.Color();
    far.getColorAt(i, paint);
    assert.ok(paint.r > paint.g && paint.g > paint.b * 5, 'keep the yellow service livery');
    assert.equal(far.geometry.attributes.motor.getZ(i), 1, 'running lights');
    shade.getMatrixAt(i, matrix);
    near(matrix.elements[13], apron.height);
    near(matrix.elements[12], actor.x); near(matrix.elements[14], -actor.z);
  }
  const motor = far.geometry.attributes.motor, start = [motor.getX(0), motor.getY(0)];
  // The ambient pose advances between Original's ticks while flight.time stays fixed.
  cars[0] = { ...cars[0], ...at(-8, -119.45), phase: .7 };
  look(at(-8, -140), at(-8, 0));
  update();
  const close = root.getObjectByName('Roma / hatch'), { controls, motor: rolling } = close.geometry.attributes;
  assert.equal(close.count, 1);
  assert.equal(far.count, 4);
  near(controls.getW(0), 5.5);
  assert.ok(start[0] * rolling.getY(0) - start[1] * rolling.getX(0) < -.8, 'tyres must roll forwards');
  const spin = rolling.getX(0);
  update();
  assert.equal(rolling.getX(0), spin, 'paused wheels must not spin');
  look(at(0, -170), at(0, -220));
  const away = update();
  assert.equal(art.diagnostics().serviceCars, 0);
  assert.ok(away.outdoor.flight.serviceCars.every(({ draw }) => !art.replaces(draw)), 'no suppression after culling');
  let released = 0;
  far.addEventListener('dispose', () => released++);
  art.setQuality(false);
  look(at(0, -170), at(0, 0));
  assert.ok(update().outdoor.flight.serviceCars.every(({ draw }) => !art.replaces(draw)));
  assert.equal(released, 1);
  await new Promise(setImmediate);
  update();
  assert.equal(root.getObjectByName('Roma / hatch / distanza').count, 5);
  assert.equal(art.diagnostics().serviceCars, 5);
  scene.dispose();
});

test('stale, failed or retired airport builds never hide native cars or attach abandoned art', staged, async t => {
  const loads = [], releases = [];
  const { art, graphics, root, show } = fixture(t, { ...GE, buildOutdoorAutomobiles({ high }) {
    return new Promise((resolve, reject) => loads.push({ high, resolve, reject }));
  } });
  const scene = new FlightScene(graphics, bay), eye = new GE.PerspectiveCamera();
  const actor = { ...aircraft, id: 'service-0', kind: 'service-car', y: strip.height, phase: 0 };
  const update = () => show(scene, state({}, { activity: { apron: strip, actors: [actor] } }), 'chase', eye);
  const native = () => {
    assert.equal(art.replaces(update().outdoor.flight.serviceCars[0].draw), false);
    assert.equal(art.diagnostics().serviceCars, 0);
    assert.equal(root.getObjectByName('Flight / service cars'), undefined);
  };
  native(); native();
  assert.equal(loads.length, 1);
  art.setQuality(false);
  loads[0].resolve({ dispose: () => releases.push('stale') });
  await new Promise(setImmediate);
  native();
  assert.deepEqual(loads.map(l => l.high), [true, false]);
  loads[1].resolve({ begin() {}, place: () => 0, finish() { throw new Error('flush failed'); },
    dispose: () => releases.push('broken') });
  await new Promise(setImmediate);
  native(); native();
  assert.match(art.diagnostics().serviceError, /flush failed/);
  assert.equal(loads.length, 2, 'a broken build must not be retried every frame');
  art.setQuality(true);
  native();
  loads[2].reject(new Error('build failed'));
  await new Promise(setImmediate);
  native();
  assert.match(art.diagnostics().serviceError, /build failed/);
  art.setQuality(false);
  native();
  art.dispose(); art.dispose();
  loads[3].resolve({ dispose: () => releases.push('retired') });
  await new Promise(setImmediate);
  assert.deepEqual(releases, ['stale', 'broken', 'retired']);
  assert.equal(root.children.length, 0);
  scene.dispose();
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
