import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { CityScene } from '../../src/StuntRacer.Browser/wwwroot/city-scene.js';
import { Builder, RaceScene } from '../../src/StuntRacer.Browser/wwwroot/scene.js';
import { createRacerVehicles } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-vehicles.js';

const release = new URL('../../src/StuntRacer.Browser/wwwroot/engine/game-engine/outdoor.js', import.meta.url);
const GE = existsSync(release) ? await import(release) : null;
const staged = { skip: !GE && 'Stage the shared Outdoor release first' };
const graphics = { mesh: g => g };
const car = { x: 0, y: 1, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 34, steer: 0,
  grounded: true, suspension: [.5, .5, .5, .5], boost: 1, damage: 0 };

function rig(t, scene, sourceFor) {
  const { studio } = GE.createStudio(true), root = studio.root;
  const vehicles = createRacerVehicles(GE, { studio, sourceFor });
  t.after(() => vehicles.dispose());
  scene.setVehicleStyle('ev6');
  return (player, clearance, fields) => {
    const frame = scene.update({ player, phase: 'racing', impact: 0, city: { checkpoints: [], traffic: [], pedestrians: [] } },
      1 / 120, 'chase');
    const models = frame.draws.map(draw => draw.model?.slice());
    vehicles.update({ ...frame.outdoor, ...fields });
    assert.deepEqual(frame.draws.map(draw => draw.model), models, 'Outdoor must not modify Polygonal poses');
    root.updateMatrixWorld(true);
    const point = new GE.Vector3();
    function gap(name) {
      let least = Infinity;
      root.getObjectByName(`Racer / ${name}`).traverseVisible(node => {
        if (!node.isMesh) return;
        const p = node.geometry.attributes.position;
        for (let i = 0; i < p.count; i++) {
          point.fromBufferAttribute(p, i).applyMatrix4(node.matrixWorld);
          least = Math.min(least, clearance(point.x, point.y, -point.z));
        }
      });
      return least;
    }
    const shadow = root.getObjectByName('Racer / tyre contact shadows');
    const { drawRange, attributes } = shadow.geometry;
    assert.equal(shadow.visible, drawRange.count > 0);
    const surface = Array.from({ length: drawRange.count }, (_, i) =>
      new GE.Vector3().fromBufferAttribute(attributes.position, i).applyMatrix4(shadow.matrixWorld));
    for (const p of surface)
      assert.ok(Math.abs(clearance(p.x, p.y, -p.z)) < .003, `shadow detached from its supporting deck at ${p.toArray()}`);
    const direction = new GE.Vector3().fromArray(frame.outdoor.vehicle.body.model, 4).negate();
    direction.z *= -1;
    shadow.geometry.computeBoundingSphere();
    const patches = [0, 1, 2, 3].filter(i => {
      const hub = root.getObjectByName(`Racer / wheel pose ${i}`);
      const origin = new GE.Vector3().setFromMatrixPosition(hub.matrixWorld), hits = [];
      shadow.raycast({ ray: { origin, direction }, near: 0, far: .5 }, hits);
      return hits.length > 0;
    });
    const frontAxle = new GE.Vector3().setFromMatrixColumn(root.getObjectByName('Racer / wheel pose 0').matrixWorld, 0);
    return { ...vehicles.diagnostics(), patches, surface, frontAxle, body: gap('body pose'),
      tyres: [0, 1, 2, 3].map(i => gap(`wheel pose ${i}`)) };
  };
}

function touching({ body, tyres, contacts, patches }, pose) {
  assert.equal(contacts, 4, `${pose}: missing contacts`);
  assert.deepEqual(patches, [0, 1, 2, 3], `${pose}: each tyre should face a contact patch`);
  assert.ok(body > 0, `${pose}: buried body, gap ${body}`);
  for (const gap of tyres) assert.ok(Math.abs(gap) < .003, `${pose}: tread gap ${gap}`);
}

test('Foundry W replay: EV6 clears the loaded ramp at 6.2s and really leaves the deck on the jump', staged, t => {
  const step = (500 + 120 * Math.PI) / 704;
  const points = Array.from({ length: 210 }, (_, i) => {
    const s = i * step, z = s - 125;
    const y = 22 + (z > 0 && z < 90 ? 9 * Math.sin(Math.PI * z / 90) ** 2 : 0);
    return { s, x: -60, y, z, width: 12, bank: 0, heading: 0, road: i < 209 };
  });
  const edges = points.map(({ y, z }) => ({ left: { x: -66, y, z }, right: { x: -54, y, z } }));
  const scene = new RaceScene(graphics, { points, edges, length: 880 }), measure = rig(t, scene);
  const road = scene.road.vertices, rows = [];
  for (let i = 0; i < road.length; i += 60) {
    if (road[i + 9] === 1) rows.push({ y: road[i + 1], z: road[i + 2] });
  }
  const clearance = (x, y, z) => {
    const i = Math.floor((z + 125) / step), a = rows[i], b = rows[i + 1];
    return y - (a.y + (b.y - a.y) * (z - a.z) / (b.z - a.z));
  };
  // Display poses from the original full-throttle 120 Hz run, including
  // saturated suspension before the native bump-stop correction.
  for (const [time, y, z, pitch, front, rear] of [
    [5, 23, -22.367309, 0, .5, .5],
    [5.8, 23.161572, 5.584185, .05851, .93326, .67562],
    [6.2, 26.118275, 19.540916, .309113, 1, 1],
    [6.6, 30.57561, 33.14186, .311123, .29278, .607],
    [6.7, 31.516304, 36.590898, .291538, 0, .29771],
    [6.8, 32.358898, 40.034153, .273352, 0, 0],
    [7, 33.749786, 46.901657, .237136, 0, 0],
    [8, 34.818225, 80.919264, .049126, 0, 0],
    [9.2, 22.925188, 120.993168, -.155159, .979915, .270551],
  ]) {
    const check = measure({ ...car, x: -60, y, z, pitch, grounded: !!rear, suspension: [front, front, rear, rear] }, clearance);
    if (front) touching(check, `${time}s`);
    else if (rear) {
      assert.equal(check.contacts, 2);
      assert.deepEqual(check.patches, [2, 3], 'front shadows lingered past takeoff');
      assert.ok(check.tyres.slice(0, 2).every(gap => gap > .1) && check.tyres.slice(2).every(gap => Math.abs(gap) < .003));
    } else {
      assert.equal(check.contacts, 0);
      assert.equal(check.surface.length, 0, `${time}s: airborne shadow geometry`);
      assert.equal(check.bodyLift, 0);
      assert.ok(check.tyres.every(gap => gap > .15), `${time}s: jump was snapped to the road`);
    }
  }
  // Straight on past the bend: the unloaded, tilted car rests on a single
  // corner during the recovery delay rather than sinking through the field.
  const turf = scene.land.vertices[1];
  const crash = measure({ ...car, x: -59.88, y: .75, z: 236.03, pitch: -.53, roll: .79,
    suspension: [0, 0, 0, 0] }, (x, y) => y - turf);
  assert.ok(Math.abs(Math.min(crash.body, ...crash.tyres)) < .001);
  assert.ok(Math.max(...crash.tyres) > 1, 'the rolled pose should not be flattened to stand on all wheels');
  assert.equal(crash.surface.length, 0, 'a grounded crash is not evidence of loaded tyres');
});

test('contact darkening stops at the banked lip, even above and below overlapping strips', staged, t => {
  const bank = .43, sin = Math.sin(bank), cos = Math.cos(bank), lip = 1.34;
  const points = [[-12, 8], [lip, 8], [2, 8], [-12, 4], [12, 4], [14, 4], [-12, 12], [12, 12], [14, 12]]
    .map(([z, y], i) => ({ x: 0, y, z, s: i * 24, heading: 0, bank, width: 12, road: i % 3 !== 2 }));
  const edges = points.map(({ y, z }) => ({ left: { x: -6 * cos, y: y - 6 * sin, z },
    right: { x: 6 * cos, y: y + 6 * sin, z } }));
  const measure = rig(t, new RaceScene(graphics, { points, edges, length: 216 }));
  const at = (z, suspension = car.suspension) => measure({ ...car, x: -sin, y: 8 + cos, z, roll: bank, steer: .8, suspension },
    (x, y) => (y - 8) * cos - x * sin);
  const approach = at(0);
  touching(approach, 'bank');
  assert.ok(approach.surface.every(p => -p.z <= lip + .0001), 'a decal extended beyond the edge into air');
  const width = axis => {
    const projection = approach.surface.filter(p => p.x < 0 && p.z < 0).map(p => p.dot(axis));
    return Math.max(...projection) - Math.min(...projection);
  };
  assert.ok(width(approach.frontAxle) < width(new GE.Vector3(cos, sin, 0)), 'front patch did not steer with its wheel');
  assert.deepEqual(at(0, [.6, 0, .5, .5]).patches, [0, 2, 3], 'an unloaded tyre acquired a shadow');
  assert.deepEqual(at(1).patches, [2, 3], 'an unsupported axle cast onto a different level');
});

test('Meridian uses the actual rising bridge and both grade breaks, never a navigation line or an overhead deck', staged, t => {
  const points = [[400, .04], [420, .04], [480, 12], [520, 20], [600, 20], [660, 12], [720, .04], [878, .04]]
    .map(([x, y]) => ({ x, y, z: 80 }));
  const bridge = { id: 'bridge', width: 28, bridge: true, points, sidewalkWidth: 0 };
  const world = { bounds: { minX: -840, maxX: 920, minZ: -820, maxZ: 820 },
    groundY: 0, roads: [bridge], structures: [], buildings: [], areas: [], walkways: [] };
  const measure = rig(t, new CityScene(graphics, { points: [] }, world));
  const clearance = (x, y) => {
    const i = points.findIndex(p => p.x >= x), a = points[i - 1], b = points[i];
    return y - a.y - (b.y - a.y) * (x - a.x) / (b.x - a.x);
  };
  for (const [x, y, pitch] of [[420, 1.04, 0], [425, 1.78, .18], [519, 20.74, .19],
    [521, 21, .2], [580, 21, 0], [600, 21, 0], [719, 1.13, -.2], [720, .83, -.18]]) {
    touching(measure({ ...car, x, y, z: 76, yaw: Math.PI / 2, pitch }, clearance), `bridge x=${x}`);
  }
  touching(measure({ ...car, x: 680, z: 76 }, (x, y) => y), 'on land below bridge');
});

test('a split loop deck supports loaded tyres through vertical and inverted; a missing section does not', staged, t => {
  const n = 256, radius = 18;
  const points = Array.from({ length: n }, (_, i) => {
    const angle = i * 2 * Math.PI / n;
    return { s: i, x: 0, y: 26 - radius * Math.cos(angle), z: radius * Math.sin(angle),
      width: 11, heading: 0, bank: 0, road: i < 181 || i > 203 };
  });
  const edges = points.map(({ y, z }) => ({ left: { x: -5.5, y, z }, right: { x: 5.5, y, z } }));
  const scene = new RaceScene(graphics, { points, edges, isSpatial: true, length: n,
    course: { mode: 'stunts', loopStart: 8, loopEnd: 170 } });
  const measure = rig(t, scene), clearance = (x, y, z) => radius - Math.hypot(y - 26, z);
  const at = pitch => measure({ ...car, pitch, y: 26 - 17 * Math.cos(pitch), z: 17 * Math.sin(pitch),
    steer: .25, suspension: [1, .89, 1, .89] }, clearance);
  for (const pitch of [.36, Math.PI / 2, Math.PI]) touching(at(pitch), `loop pitch=${pitch}`);
  const gap = at(3 * Math.PI / 2);
  assert.equal(gap.contacts, 0);
  assert.equal(gap.surface.length, 0);
  assert.deepEqual(scene.loopDeckDraws.map(d => [d.face, d.opacity]), [['front', undefined], ['back', .36]]);
});

test('Seattle follows the currently rendered compact street after rebasing and replacing a tile', staged, t => {
  const empty = { vertices: [] };
  const scene = new RaceScene(graphics, { points: [] }, { land: empty, road: empty, props: empty });
  function patch(height, id) {
    const g = new Builder();
    g.quad([0, height, 0], [0, height, 64], [64, height, 64], [64, height, 0], [1, 1, 1], id);
    const bytes = new ArrayBuffer(6 * 24), floats = new Float32Array(bytes);
    for (let i = 0; i < 6; i++) {
      floats.set(g.vertices.slice(i * 10, i * 10 + 3), i * 6);
      new Uint8Array(bytes)[24 * i + 21] = id;
    }
    return { bytes };
  }
  const measure = rig(t, scene, mesh => mesh.bytes);
  const tile = { level: 8, x: 2, z: 8, mesh: patch(32, 16) }, streets = new Map();
  const terrain = {
    visualTileAt: (x, z) => (x > 2048 && z > 8192 ? tile : null), isWater: () => false, roads: { meshes: streets },
  };
  for (const [y, id] of [[32.075, 12], [32.24, 14], [32, 9]]) {
    streets.set(tile, { mesh: patch(id === 9 ? 32.5 : y, id) });
    const result = measure({ ...car, x: 32, y: 33, z: 12 }, (x, h) => h - y,
      { terrain, materialOrigin: [2048, 8192], player: { ...car, x: 2080, y: 33, z: 8204 } });
    touching(result, `Seattle class ${id}`);
  }
});
