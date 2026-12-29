import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { createCityOutdoor } from '../../src/StuntRacer.Browser/wwwroot/engine/city-outdoor.js';
import { pose } from '../../src/StuntRacer.Browser/wwwroot/engine/math.js';
import { meridianCurbs } from '../../src/StuntRacer.Browser/wwwroot/engine/meridian-curbs.js';
import { createMeridianDetail } from '../../src/StuntRacer.Browser/wwwroot/engine/meridian-detail.js';

const p = (x, z, y = .04) => ({ x, y, z });
const commerce = { name: 'Commerce Street', id: 'avenue-2', width: 28, sidewalkWidth: 3.2, sidewalkHeight: .14,
  points: [p(-160, -730), p(-160, 690)] };
const civic = { ...commerce, name: 'Civic Boulevard', id: 'street-3', width: 32, points: [p(-740, 80), p(420, 80)] };
const block = (centerX, centerZ) => ({ name: 'Arcade', centerX, centerZ, width: 79, depth: 78, height: 34,
  baseY: 0, yaw: 0, style: centerX < -160 ? 'terracotta' : 'glass-blue' });
const world = {
  bounds: { minX: -840, maxX: 920, minZ: -820, maxZ: 820 }, groundY: 0,
  roads: [commerce, civic], walkways: [], structures: [], areas: [],
  buildings: [-232.5, -87.5].flatMap(x => [-327.5, -232.5, -87.5, 7.5].map(z => block(x, z))),
};
const parked = layout => meridianCurbs(layout).rows.flatMap(r => r.cars);

test('Commerce and Civic bays face along the right bank beyond the entire sidewalk and leave access gaps', () => {
  const cars = parked(world);
  assert.deepEqual(cars, parked(structuredClone(world)));
  const sides = new Set();
  for (const [i, car] of cars.entries()) {
    const { x, z, yaw } = car;
    const across = x + 160, north = -z - 80, avenue = Math.abs(across) < 26;
    assert.ok(Math.abs(across) > 17.2 + 1.25 && Math.abs(north) > 19.2 + 1.25, 'mirrors overhang a sidewalk');
    assert.ok(Math.abs(avenue ? north : across) > 28, 'junction and zebra must be clear');
    assert.ok((avenue ? Math.cos(yaw) * Math.sign(across) : -Math.sin(yaw) * Math.sign(north)) > .99);
    const offsets = world.buildings.map(b => Math.abs(avenue ? -z - b.centerZ : x - b.centerX));
    assert.ok(offsets.some(d => d > 8 && d < 33), 'central entrance or end alley blocked');
    sides.add(`${avenue}:${Math.sign(avenue ? across : north)}`);
    for (const other of cars.slice(i + 1)) assert.ok(Math.hypot(x - other.x, z - other.z) > 5.5, 'stacked bays');
  }
  assert.equal(sides.size, 3, 'both sides of Commerce, plus the built-up bank of Civic');
});

test('parking rejects whole clusters at paths, bridges, water, lawns, loading doors and structures', () => {
  const layout = { ...world, roads: [commerce], buildings: [block(-232.5, -87.5)] };
  assert.ok(parked(layout).length > 0);
  const points = [p(-186, -133), p(-176, -133), p(-176, -42), p(-186, -42)];
  for (const obstruction of [
    { roads: [{ ...commerce, bridge: true }] },
    { roads: [commerce, { ...civic, bridge: true, points: [p(-215, -87.5, 8), p(-105, -87.5, 8)] }] },
    { walkways: [{ width: 2.4, points: [p(-178, -132), p(-178, -42)] }] },
    { areas: [{ kind: 'park', points }] }, { areas: [{ kind: 'water', points }] },
    { buildings: [{ ...layout.buildings[0], style: 'brick-warehouse' }] },
    { structures: [{ ...block(-181, -87.5), style: 'pavilion', width: 3 }] },
  ]) assert.deepEqual(parked({ ...layout, ...obstruction }), [], JSON.stringify(obstruction));
});

const release = new URL('../../src/StuntRacer.Browser/wwwroot/engine/game-engine/outdoor.js', import.meta.url);
test('the staged Rome fleet renders parked motors and tyre shadows on the built pads, sharing the rear frustum',
  { skip: !existsSync(release) && 'Stage the shared outdoor release first' }, async t => {
    const GE = await import(release);
    // Only atlas painting needs a DOM. Mesh creation, culling and instance data run on the real release.
    const brush = new Proxy({}, { get: (g, key) => g[key] ?? (() => brush) });
    globalThis.document = { createElement: () => ({ getContext: () => brush }) };
    t.after(() => { delete globalThis.document; });
    const { studio } = GE.createStudio(true), root = studio.root;
    const assets = { wood: new GE.MeshStandardMaterial(), leaves: new GE.MeshStandardMaterial() };
    const options = { studio, root, assets, high: true };
    const city = createCityOutdoor(GE, options), detail = createMeridianDetail(GE, options);
    t.after(() => { city.dispose(); detail.dispose(); assets.wood.dispose(); assets.leaves.dispose(); });
    await new Promise(setImmediate);
    assert.equal(city.diagnostics().fleetError, undefined);
    const car = { ...p(-155, -315, 1.04), yaw: 0, pitch: 0, roll: 0, speed: 11, steer: 0 };
    const rear = { actor: { id: 'behind', style: 'red', car }, matrix: pose([car.x, car.y, car.z]), draws: [{}] };
    const frame = { world, props: {}, seconds: 5, phase: 'racing', eye: [-156.28, 4.35, -283.15],
      player: p(-158.2, -273.7, 1.04), traffic: [rear], pedestrians: [] };
    const camera = new GE.PerspectiveCamera(66.75, 16 / 9, .12, 6000);
    camera.position.set(-156.28, 4.35, 283.15);
    camera.lookAt(-158.86, 1.69, 270.5);
    camera.updateMatrixWorld();
    detail.update(frame, camera);
    root.updateMatrixWorld(true);
    city.update(frame, camera);
    const diag = city.diagnostics(), visible = [];
    assert.equal(diag.automobiles, 0);
    assert.equal(city.replaces(rear.draws[0]), false);
    assert.ok(diag.parkedAutomobiles >= 4 && diag.parkedAutomobiles <= 30);
    const hits = [], pads = [];
    root.traverseVisible(node => {
      if (node.name === 'Meridian / forecourt setts') pads.push(node);
      const motor = node.geometry?.attributes.motor;
      if (!motor) return;
      for (let i = 0; i < node.count; i++) {
        assert.equal(motor.getZ(i), 0, 'a parked car has an active driver/engine');
        const m = new GE.Matrix4();
        node.getMatrixAt(i, m);
        visible.push(new GE.Vector3().setFromMatrixPosition(m));
      }
    });
    assert.equal(visible.length, diag.parkedAutomobiles);
    const shade = root.getObjectByName('Roma / sottoscocca');
    assert.equal(shade.count, visible.length);
    for (const at of visible) {
      const ray = { origin: at.clone().setY(at.y + .1), direction: new GE.Vector3(0, -1, 0) };
      hits.length = 0;
      for (const pad of pads) pad.raycast({ ray, near: 0, far: .2 }, hits);
      assert.ok(hits.some(hit => Math.abs(hit.point.y - at.y) < .001), `unsupported parking at ${at.toArray()}`);
    }
    const mirror = camera.clone();
    mirror.lookAt(-156, 2, 300);
    mirror.updateMatrixWorld();
    city.update(frame, camera, [mirror]);
    assert.ok(city.diagnostics().parkedAutomobiles > visible.length, 'rear-only cars never reached the fleet');
    assert.equal(city.diagnostics().automobiles, 1);
    assert.equal(city.replaces(rear.draws[0]), true);
    assert.equal(shade.count, city.diagnostics().parkedAutomobiles + 1);
    detail.dispose();
    city.dispose();
    assert.equal(root.children.length, 0);
  });
