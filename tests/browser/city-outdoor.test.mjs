import assert from 'node:assert/strict';
import test from 'node:test';
import { CityScene } from '../../src/StuntRacer.Browser/wwwroot/city-scene.js';
import { createCityOutdoor } from '../../src/StuntRacer.Browser/wwwroot/engine/city-outdoor.js';

const p = (x, y, z) => ({ x, y, z });
const road = (id, a, b, bridge = false) => ({ id, width: 26, sidewalkWidth: 2, sidewalkHeight: .14, bridge, points: [a, b] });
const street = road('street', p(0, .04, -95), p(0, .04, 95));
const world = { bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 }, groundY: 0, roads: [street],
  walkways: [], structures: [], areas: [], buildings: [] };
const track = { name: 'Fixture', length: 400, width: 26, points: [
  { ...p(0, .04, -95), s: 0, heading: 0, bank: 0, width: 26, road: true },
  { ...p(0, .04, 95), s: 190, heading: 0, bank: 0, width: 26, road: true },
  { ...p(-75, .04, 0), s: 320, heading: Math.PI, bank: 0, width: 26, road: true },
] };
const car = Object.freeze({ ...p(4, 1.04, 0), yaw: 0, pitch: 0, roll: 0, speed: 12, steer: .83,
  grounded: true, suspension: Object.freeze([.5, .5, .5, .5]), damage: 0, boost: 1 });
const traffic = Object.freeze([{ id: 'traffic-09', style: 'red', car: { ...car, x: 8, z: 22 } }]);
const walker = Object.freeze({ id: 'walker-08', ...p(16, .18, 17), yaw: Math.PI / 2, phase: .4 });
const activity = { traffic, pedestrians: [walker, { ...walker, id: 'far-walker', z: -900 }],
  checkpoints: [{ ...p(0, .04, 80), width: 26, heading: 0 }], nextCheckpointIndex: 0, success: null };
const state = { phase: 'racing', time: 61, tick: 600, alpha: 1, recoveries: 0, impact: 0,
  player: car, city: activity };

class Group {
  children = [];
  visible = true;
  position = { y: 0 };
  add(child) { this.children.push(child); child.parent = this; }
  removeFromParent() {
    if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
    this.parent = null;
  }
  traverse(visit) { visit(this); for (const child of this.children) child.traverse(visit); }
}

function setup(layout = world) {
  const log = { tyres: [], figures: [], fleet: [], weather: [], litter: [], weed: [], blocks: [],
    dispose: 0, weatherDisposed: 0, batchesDisposed: 0, paint: true };
  const root = new Group();
  const GE = {
    Group,
    MeshStandardMaterial: class { dispose() {} },
    DressingBatch: class {
      fixtures = [];
      cylinder(material, at) { this.fixtures.push({ material, at }); }
      finish(group, name) {
        log.blocks.push(this.fixtures);
        const mesh = new Group();
        mesh.name = name;
        mesh.geometry = { dispose: () => log.batchesDisposed++ };
        group.add(mesh);
      }
    },
    skids(_studio, contact) {
      log.contact = contact;
      return (tyre, tick, reduced) => log.tyres.push({ tyre, tick, reduced });
    },
    buildStreetLitter(_studio, domain, sources) {
      log.litter.push({ domain, sources });
      return Object.assign((x, y, z, seconds) => log.weather.push(['litter', x, y, z, seconds]),
        { dispose: () => log.weatherDisposed++ });
    },
    buildStreetWeeds(_studio, anchors, ground) {
      log.weed.push({ anchors, ground });
      return Object.assign((x, z, seconds) => log.weather.push(['weeds', x, z, seconds]),
        { dispose: () => log.weatherDisposed++ });
    },
    createFigures() {
      return { begin: (seconds, eye) => { log.figureEye = eye; log.figureTime = seconds; },
        place: figure => log.figures.push(figure), end() {}, dispose: () => log.dispose++ };
    },
    automobileSize: Object.fromEntries(['hatch', 'classic', 'estate', 'beetle', 'microbus', 'van']
      .map(kind => [kind, { width: 1.9, height: 1.53, length: 3.77 }])),
    async buildOutdoorAutomobiles() {
      return { begin: (camera, range, seconds, rearViews) => {
        log.fleetFrame = { camera, range, seconds };
        log.rearViews = rearViews;
      },
        place: (...args) => { log.fleet.push(args); return log.paint ? 0 : undefined; },
        finish() {}, dispose: () => log.dispose++ };
    },
  };
  const scene = new CityScene({ mesh: g => g }, track, layout);
  const outdoor = createCityOutdoor(GE, { studio: { root }, root, high: true });
  const camera = {};
  const update = (overrides, useCamera = camera) => {
    const frame = scene.update({ ...state, ...overrides }, 1 / 60, 'chase');
    outdoor.update(frame.outdoor, useCamera);
    return frame;
  };
  return { log, outdoor, root, update, camera };
}

test('native ticks and real lateral motion feed Rome skids; loss of rear contact lifts, recovery and warp break', () => {
  const { log, outdoor, update } = setup();
  const frame = update({});
  assert.equal(frame.outdoor.player, car);
  assert.equal(log.tyres.at(-1).tick, 300, 'race time includes penalties and is not the effect clock');
  update({ tick: 602, player: { ...car, z: .2 } });
  assert.equal(log.tyres.at(-1).tyre.slip, 0, 'steering without sideways motion is not slip');
  update({ tick: 604, player: { ...car, x: 4.05, z: .4 } });
  assert.ok(Math.abs(log.tyres.at(-1).tyre.slip - 3) < 1e-8);
  assert.equal(log.tyres.at(-1).tyre.y, .04);
  assert.equal(log.tyres.at(-1).tyre.z, -.4);
  assert.equal(log.contact(4, -.4), .04);
  update({ tick: 606, player: { ...car, grounded: false, lateralSlip: 9, z: .6 } });
  assert.equal(log.tyres.at(-1).tyre.slip, 0, 'airborne frames unhook rather than erasing settled marks');
  update({ tick: 608, player: { ...car, suspension: [.5, .5, 0, .5], lateralSlip: 9, z: .8 } });
  assert.equal(log.tyres.at(-1).tyre.slip, 0, 'front contact alone does not support a rear trail');
  update({ tick: 610, player: { ...car, lateralSlip: -3, z: 1 } });
  assert.equal(log.tyres.at(-1).tyre.slip, -3, 'reported contact slip takes precedence');
  const beforePause = log.tyres.length;
  update({ tick: 610, phase: 'paused', time: 300, player: { ...car, z: 1 } });
  assert.equal(log.tyres.length, beforePause);
  update({ tick: 610, recoveries: 1, player: { ...car, z: 1 } });
  assert.equal(log.tyres.at(-1).tyre, undefined, 'even a stationary recovery clears linked rings');
  update({ tick: 612, recoveries: 1, player: { ...car, z: 60 } });
  assert.equal(log.tyres.at(-1).tyre, undefined, 'a warp without a recovery counter also clears rings');
  outdoor.dispose();
});

test('an XZ decal never chooses one surface when a raised bridge overlaps local streets', () => {
  const bridge = road('bridge', p(-30, 8, 0), p(30, 8, 0), true);
  const { log, outdoor, update } = setup({ ...world, roads: [street, bridge] });
  update({ player: { ...car, lateralSlip: 10 } });
  assert.equal(log.tyres.at(-1).tyre.slip, 0);
  assert.notEqual(log.contact(4, 0), .04);
  update({ tick: 602, player: { ...car, y: 9, lateralSlip: 10 } });
  update({ tick: 604, player: { ...car, y: 9, lateralSlip: 10, z: .2 } });
  assert.equal(log.tyres.at(-1).tyre.slip, 0, 'both decks fail closed');
  outdoor.dispose();
});

test('native rear contact on an isolated bridge deck still paints on the shared road height', () => {
  const bridge = road('bridge', p(-45, 8, 0), p(45, 8, 0), true);
  const river = { kind: 'water', points: [p(-24, -1.5, -90), p(24, -1.5, -90), p(24, -1.5, 90), p(-24, -1.5, 90)] };
  const { log, outdoor, update } = setup({ ...world, roads: [bridge], areas: [river] });
  update({ player: { ...car, yaw: Math.PI / 2, y: 9, lateralSlip: 3 } });
  assert.equal(log.tyres.at(-1).tyre.slip, 3);
  assert.equal(log.tyres.at(-1).tyre.y, 8);
  assert.equal(log.contact(4, 0), 8);
  assert.equal(log.litter[0].domain.open(4, 0), false, 'litter must not drop onto the river');
  outdoor.dispose();
});

test('a loaded fleet car straddles the bridge toe without moving an airborne car or authorizing an ambiguous skid', async t => {
  const bridge = { ...road('ramp', p(-45, .04, 0), p(0, .04, 0), true),
    points: [p(-45, .04, 0), p(0, .04, 0), p(40, 8.04, 0)] };
  const { log, outdoor, update } = setup({ ...world, roads: [bridge] });
  t.after(() => outdoor.dispose());
  await new Promise(setImmediate);
  const actor = { ...car, x: 0, y: .9, yaw: Math.PI / 2 };
  const send = car => update({ city: { ...activity, traffic: [{ ...traffic[0], car }] } });
  send(actor);
  const [, , x, y, z, , pitch] = log.fleet.at(-1);
  assert.equal(x, 0);
  assert.equal(Math.abs(z), 0);
  assert.ok(Math.abs(y - .17) < 1e-6 && Math.abs(Math.tan(pitch) - .1) < 1e-6);
  assert.equal(log.tyres.at(-1).tyre.slip, 0);
  send({ ...actor, y: 1.55, grounded: false });
  assert.ok(Math.abs(log.fleet.at(-1)[3] - .55) < 1e-6);
});

test('the actual city draw groups are replaced only by submitted actors; poses and distance follow native IDs', async () => {
  const { outdoor, log, update, root, camera } = setup();
  let frame = update({});
  assert.equal(frame.outdoor.world, world);
  assert.equal(frame.outdoor.seconds, state.tick / 120);
  assert.equal(frame.outdoor.vehicle.mode, 'chase');
  assert.ok(frame.outdoor.vehicle.wheels.every(draw => frame.draws.includes(draw) &&
    !frame.outdoor.traffic[0].draws.includes(draw)), 'merging City actors preserves the separate player rig');
  assert.ok(frame.outdoor.traffic[0].draws.every(d => !outdoor.replaces(d)), 'no early suppression during fleet setup');
  await new Promise(resolve => setImmediate(resolve));
  frame = update({});
  assert.deepEqual(log.fleetFrame, { camera, range: 185, seconds: 5 });
  const [kind, id, x, y, z, yaw, , , distance, , options] = log.fleet.at(-1);
  assert.equal(kind, 'hatch');
  assert.deepEqual([x, z, yaw, distance, options.speed], [8, -22, 0, 0, 12]);
  assert.ok(Math.abs(y - .04) < 1e-9);
  assert.deepEqual(options.scale.map((s, i) => s * [1.9, 1.53, 3.77][i]), [2.1, 1.65, 4]);
  const figure = log.figures.at(-1);
  assert.deepEqual([figure.x, figure.y, figure.z, figure.yaw], [16, .18, -17, Math.PI / 2]);
  assert.ok(frame.outdoor.traffic[0].draws.every(d => outdoor.replaces(d)));
  assert.ok(frame.outdoor.pedestrians[0].draws.every(d => outdoor.replaces(d)));
  assert.equal(frame.outdoor.pedestrians[1].draws.some(d => outdoor.replaces(d)), false);
  assert.equal(outdoor.replaces(frame.draws.at(-1)), false, 'the canonical checkpoint is not an actor');
  assert.equal(outdoor.replaces({ ...frame.outdoor.traffic[0].draws[0] }), false);

  const movingCity = { ...activity, traffic: [{ ...traffic[0], car: { ...traffic[0].car, z: 22.2 } }],
    pedestrians: [activity.pedestrians[1], { ...walker, x: 16.02 }] };
  frame = update({ tick: 602, city: movingCity });
  const nextCar = log.fleet.at(-1), nextFigure = log.figures.at(-1);
  assert.equal(nextCar[1], id);
  assert.ok(Math.abs(nextCar[8] - .2) < 1e-8);
  assert.equal(nextFigure.id, figure.id);
  assert.ok(Math.abs(nextFigure.distance - .02) < 1e-8);
  assert.ok(Math.abs(nextFigure.speed - 1.2) < 1e-8);

  log.paint = false;
  frame = update({ tick: 602, city: movingCity });
  assert.ok(frame.outdoor.traffic[0].draws.every(d => !outdoor.replaces(d)), 'engine culling retains all native wheels and body');
  outdoor.update(null);
  assert.equal(outdoor.replaces(frame.outdoor.pedestrians[1].draws[0]), false);
  outdoor.dispose();
  assert.deepEqual(root.children, []);
  assert.equal(log.dispose, 2);
});

test('Racer supplies deterministic roadside sources to shared visuals and never animates from wall time', () => {
  const a = setup(), b = setup();
  a.update({});
  b.update({});
  assert.ok(a.log.litter[0].sources.length > 0);
  assert.ok(a.log.weed[0].anchors.length > 0);
  assert.deepEqual(a.log.litter[0].sources, b.log.litter[0].sources);
  assert.deepEqual(a.log.weed[0].anchors, b.log.weed[0].anchors);
  assert.ok(a.log.weed[0].anchors.some(anchor => anchor.nx > 0) && a.log.weed[0].anchors.some(anchor => anchor.nx < 0));
  assert.equal(a.log.litter[0].domain.ground(0, -4), .04);
  assert.equal(a.log.litter[0].domain.open(115, 0), false);
  assert.ok(a.log.blocks.length > 0);
  assert.ok(a.log.blocks.flat().every(({ at }) => Math.abs(at[0]) > 15), 'dressing stays beyond the sidewalks');
  a.update({ tick: 602, player: { ...car, z: .2 } });
  assert.deepEqual(a.log.weather.at(-1), ['weeds', 4, -.2, 602 / 120]);
  const calls = a.log.weather.length;
  a.update({ tick: 602, phase: 'paused', time: 615, player: { ...car, z: .2 } });
  assert.equal(a.log.weather.length, calls);
  assert.equal(a.log.litter.length, 1, 'persistent shared litter is not re-created each frame');
  for (const { outdoor } of [a, b]) outdoor.dispose();
  assert.equal(a.log.weatherDisposed, 2);
  assert.equal(a.log.batchesDisposed, a.log.blocks.length);
});

test('parked visuals yield to live actors and never replace native draws or inflate traffic counts', async t => {
  const layout = { ...world, buildings: [-1, 1].map(side => ({ centerX: side * 55, centerZ: 0, width: 38,
    depth: 78, baseY: 0, height: 32, yaw: 0, style: 'terracotta' })) };
  const { outdoor, log, camera, update } = setup(layout);
  t.after(() => outdoor.dispose());
  await new Promise(setImmediate);
  const frame = update({ ghost: { enabled: true, car }, paceCar: car, lapTime: 5 });
  const parked = () => log.fleet.filter(args => args[8] === undefined);
  const first = parked();
  assert.ok(first.length >= 4 && new Set(first.map(args => args[0])).size > 1);
  assert.equal(outdoor.diagnostics().parkedAutomobiles, first.length);
  assert.equal(outdoor.diagnostics().automobiles, traffic.length);
  assert.equal(log.fleet[0][8], 0, 'the stationary native car keeps its driver and priority');
  const native = [...frame.outdoor.traffic[0].draws, ...frame.outdoor.pedestrians[0].draws];
  assert.deepEqual(frame.draws.filter(d => outdoor.replaces(d)), native);
  for (const [, , x, , z] of first)
    assert.ok(log.blocks.flat().every(({ at }) => Math.abs(at[0] - x) > 1.6 || Math.abs(at[2] - z) > 3));

  log.fleet.length = 0;
  const mirrors = [{}, {}];
  outdoor.update(frame.outdoor, camera, mirrors);
  assert.equal(log.rearViews, mirrors);
  assert.deepEqual(parked(), first, 'a mirror does not create a second fleet or re-roll its paint');

  const at = (actor, i) => ({ ...actor, x: first[i][2], z: -first[i][4] });
  log.fleet.length = 0;
  const inside = update({ player: at(car, 0), city: { ...activity, pedestrians: [at(walker, 1)],
    traffic: [{ ...traffic[0], car: at(car, 2) }] } });
  for (const [, id] of first.slice(0, 3)) assert.ok(parked().every(args => args[1] !== id));
  assert.ok(inside.outdoor.traffic[0].draws.every(d => outdoor.replaces(d)));
  assert.equal(outdoor.diagnostics().automobiles, 1);
  assert.equal(outdoor.diagnostics().parkedAutomobiles, parked().length);

  log.paint = false;
  update({});
  assert.equal(outdoor.diagnostics().parkedAutomobiles, 0, 'only accepted fleet instances count');
  log.paint = true;
  outdoor.setQuality(false);
  assert.equal(outdoor.diagnostics().parkedAutomobiles, 0);
  await new Promise(setImmediate);
  log.fleet.length = 0;
  update({});
  assert.deepEqual(parked(), first);
  outdoor.update(null);
  assert.equal(outdoor.diagnostics().parkedAutomobiles, 0);
});
