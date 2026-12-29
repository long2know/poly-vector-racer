import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { RaceScene } from '../../src/StuntRacer.Browser/wwwroot/scene.js';
import { ArcadeYardScene } from '../../src/StuntRacer.Browser/wwwroot/arcade-yard-scene.js';
import { createDriveDetail } from '../../src/StuntRacer.Browser/wwwroot/engine/drive-detail.js';
import { VisibleSidewalks } from '../../src/StuntRacer.Browser/wwwroot/world-ground-roads.js';
import { SeattleWalkers } from '../../src/StuntRacer.Browser/wwwroot/world-drive-walkers.js';

const release = new URL('../../src/StuntRacer.Browser/wwwroot/engine/game-engine/outdoor.js', import.meta.url);
const GE = existsSync(release) ? await import(release) : null;
const staged = { skip: !GE && 'Stage the shared Outdoor release first' };
const player = { x: 0, y: 13, z: 0, speed: 14, yaw: 0, pitch: 0, roll: 0, steer: 0 };
const state = { player, phase: 'racing', impact: 0, tick: 240 };

function setup(t) {
  const root = new GE.Group(), texture = new GE.Texture();
  const assets = { grass: texture, gravel: texture, concrete: texture, plaster: texture,
    wood: new GE.MeshStandardMaterial({ map: texture }), leaves: new GE.MeshStandardMaterial() };
  const detail = createDriveDetail(GE, { root, high: true, assets, sourceFor: mesh => mesh.data });
  t.after(() => { detail.dispose(); assets.wood.dispose(); assets.leaves.dispose(); texture.dispose(); });
  const graphics = { mesh: g => ({ data: new Float32Array(g.vertices) }) };
  return { root, detail, graphics, assets };
}

function circuit(spatial) {
  const points = Array.from({ length: 60 }, (_, i) => ({ s: i * 6, x: 70, y: 12, z: -180 + i * 6,
    width: 14, road: i !== 59 && (i < 35 || i > 39), bank: 0, heading: 0 }));
  const edges = points.map(({ x, y, z }) => ({
    left: { x: x - 7, y: y - .74, z: z - .23 }, right: { x: x + 7, y: y + .74, z: z + .23 },
  }));
  return { name: spatial ? 'Course' : 'Ridgeline Run', length: 710, points, edges, isSpatial: spatial,
    course: spatial ? { mode: 'stunts', loopStart: 18, loopEnd: 90 } : null };
}

test('only the coarse land and backdrop are retired; real edge lights, loop faces and jump gaps stay separate', staged, t => {
  const { graphics, root, detail, assets } = setup(t);
  const released = [];
  for (const spatial of [false, true]) {
    const scene = new RaceScene(graphics, circuit(spatial));
    const { outdoor, draws } = scene.update(state, .01);
    detail.update(outdoor);
    assert.deepEqual(draws.filter(d => detail.replaces(d)).map(d => d.mesh), [scene.land, scene.props]);
    if (spatial) assert.ok(scene.loopDeckDraws.every(d => !detail.replaces(d)));
    const terrain = root.getObjectByName('Drive / meadow and ridges');
    const { position, normal } = terrain.geometry.attributes;
    let elevated = 0;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), z = position.getZ(i), y = position.getY(i);
      if (Math.hypot(Math.max(0, Math.abs(x - 70) - 7), Math.max(0, z - 180, -174 - z)) < 200)
        assert.equal(y, scene.land.data[1], 'relief enters the race or recovery area');
      if (y > 40) elevated++;
      assert.ok(normal.getY(i) > 0, 'a vertical silhouette wall replaced the slope');
    }
    assert.ok(elevated > 0 && terrain.material.map === assets.grass);
    const marker = root.getObjectByName('Drive / deck reflectors / enamel'), m = new GE.Matrix4();
    assert.ok(marker.count > 0);
    for (let i = 0; i < marker.count; i++) {
      marker.getMatrixAt(i, m);
      const [x, y, z] = m.elements.slice(12, 15);
      assert.ok(Math.abs(x - 70) === 7 && Math.abs(y - 12 - (x - 70) * .74 / 7) < .001);
      assert.ok(-z < 30 || -z > 54, 'a fixture spans the jump gap');
    }
    const high = detail.diagnostics().trees, buffer = marker.instanceMatrix;
    detail.setQuality(false);
    detail.update(outdoor);
    assert.ok(detail.diagnostics().trees > 0 && detail.diagnostics().trees < high);
    assert.equal(marker.instanceMatrix, buffer);
    detail.setQuality(true);
    for (const resource of [terrain.geometry, marker.geometry, assets.wood, assets.grass])
      resource.addEventListener('dispose', () => released.push(resource));
  }
  detail.dispose();
  assert.equal(released.length, 4, 'both sets of private shapes, but no borrowed Outdoor assets, should be released');
  assert.equal(root.children.length, 0);
});

test('Neon Yard seats and lights stay outside the authored playing area and never replace the marked deck or props', staged, t => {
  const { graphics, root, detail } = setup(t);
  const yard = { groundY: .3, bounds: { minX: -54, maxX: 54, minZ: -56, maxZ: 72 },
    lanes: [], spawn: { x: 0, z: -42 }, props: [{ id: 'one', color: 'mint', x: 0, z: -28, size: 2.4 }] };
  const scene = new ArcadeYardScene(graphics, circuit(false), yard);
  const { outdoor, draws } = scene.update(state, .01);
  detail.update(outdoor);
  assert.equal(detail.diagnostics().profile, 'yard');
  assert.ok(draws.every(d => !detail.replaces(d)));
  const m = new GE.Matrix4();
  for (const name of ['terraces', 'tower lights']) {
    const fixtures = root.getObjectByName(`Drive / ${name} / cast stone`);
    assert.ok(fixtures.count > 0);
    for (let i = 0; i < fixtures.count; i++) {
      fixtures.getMatrixAt(i, m);
      const [x, y, z] = m.elements.slice(12, 15);
      assert.ok(Math.abs(x) > 54 || -z < -56 || -z > 72);
      assert.ok(Math.abs(y - (yard.groundY - .4)) < .001);
    }
  }
});

test('Seattle fixtures use the visible sidewalk revision and rebase without allocating new instances', staged, t => {
  const { root, detail } = setup(t);
  const walks = new VisibleSidewalks();
  walks.add([[2060, 8200, .24], [2108, 8200, .24], [2108, 8201, .24], [2060, 8201, .24]]);
  const frame = { player: { x: 2081, z: 8200 }, track: { points: [] }, materialOrigin: [2048, 8192],
    streetClear: (x, z, radius) => x + radius < 2102,
    terrain: { visualTileAt: () => ({}), visibleSidewalksAt: () => walks, hasVisibleSidewalk: (x, z) => walks.has(x, z),
      isWater: () => false, visualSample: x => x / 128 } };
  detail.update(frame);
  assert.equal(detail.diagnostics().profile, 'seattle');
  assert.ok(detail.diagnostics().trees > 0);
  const post = root.getObjectByName('Drive / sidewalk lanterns / cast stone'), m = new GE.Matrix4();
  assert.ok(post.count > 0);
  post.getMatrixAt(0, m);
  const [x, y, z] = m.elements.slice(12, 15);
  assert.ok(Math.abs(y - x / 128 - .24) < .001);
  root.updateMatrixWorld(true);
  assert.deepEqual(new GE.Vector3(x, y, z).applyMatrix4(post.matrixWorld).toArray(), [x - 2048, y, z + 8192]);
  const [trunks] = root.getObjectsByProperty('name', 'Drive / street trees');
  for (let i = 0; i < trunks.count; i++) {
    trunks.getMatrixAt(i, m);
    const [u, h, v] = m.elements.slice(12, 15);
    assert.ok(u < 2102 && !walks.has(u, -v));
    const ground = frame.terrain.visualSample(u, -v), points = trunks.geometry.attributes.position;
    let min = Infinity, max = -Infinity;
    for (let j = 0; j < points.count; j++) {
      const at = new GE.Vector3().fromBufferAttribute(points, j).applyMatrix4(m);
      min = Math.min(min, at.y);
      max = Math.max(max, at.y);
    }
    assert.ok(min < ground && max > ground && Math.abs(h - ground) < .08, 'a trunk must meet the visible ground');
  }
  const buffer = post.instanceMatrix;
  frame.terrain.visibleSidewalksAt = () => null;
  detail.update(frame);
  assert.equal(post.count, 0, 'retired sidewalk fixtures should leave with their tile');
  assert.equal(trunks.count, 0);
  assert.equal(post.instanceMatrix, buffer);
  detail.update(null);
  assert.equal(detail.diagnostics().active, false);
});

test('Seattle submits the live walking poses to Outdoor and replaces only the corresponding rebased draws', staged, t => {
  const { graphics, root, detail } = setup(t);
  const tile = { level: 8, x: 0, z: 8, water: new Uint8Array(33 * 33), heights: new Int16Array(33 * 33) };
  const terrain = { region: {}, visualTileAt: () => tile, visibleSidewalksAt: () => ({}), visualSample: () => 3,
    hasVisibleSidewalk: (x, z) => Math.abs(z - 8352) > 9.18 && Math.abs(z - 8352) < 10.55 };
  const bounds = { minX: 0, minZ: 8240, maxX: 280, maxZ: 8460 };
  const walkers = new SeattleWalkers(graphics, { bounds, streets: [[35, 8352, 121, 8352]] }, terrain,
    [[9, 'arterial', 'surface', [[35, 8352], [121, 8352]]]]);
  const camera = { eye: [14, 6, 8352], target: [140, 3, 8352], up: [0, 1, 0], fov: 1.15 };
  const frame = { draws: [], camera, outdoor: { player: { x: 24, z: 8352 }, track: { points: [] }, terrain,
    materialOrigin: [0, 8192], seconds: 1, eye: [14, 6, 160] } };
  const building = [1, 24, 'levels', [[60, 8365], [75, 8365], [75, 8380], [60, 8380]]];
  walkers.append(frame, { ...state, player: frame.outdoor.player, time: 1, drive: {} }, { buildingData: [building] });
  assert.ok(walkers.poses.length > 0);
  assert.ok(frame.outdoor.streetClear(68, 8362, .25) && !frame.outdoor.streetClear(68, 8362, 5),
    'a canopy cannot be planted through a wall even with a clear trunk');
  const before = walkers.diagnostics();
  detail.update(frame.outdoor);
  assert.equal(detail.diagnostics().pedestrians, before.visible);
  assert.ok(frame.draws.every(d => detail.replaces({ ...d, model: d.model.slice() })));
  assert.equal(detail.replaces({ mesh: frame.draws[0].mesh }), false);
  const steps = root.getObjectByName('Roma / passi'), m = new GE.Matrix4();
  assert.ok(steps.count > 0);
  for (let i = 0; i < steps.count; i++) {
    steps.getMatrixAt(i, m);
    const [x, y, z] = m.elements.slice(12, 15);
    assert.ok(before.poses.some(p => Math.hypot(p.x - x, p.z + z) < .65 && Math.abs(p.y - y) < .03),
      'footprint drifted from the actor and its real sidewalk');
  }
  assert.deepEqual(walkers.diagnostics(), before);
  detail.update({ ...frame.outdoor, walkers: [] });
  assert.ok(frame.draws.every(d => !detail.replaces(d)));
});
