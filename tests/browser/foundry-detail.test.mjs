import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { RaceScene } from '../../src/StuntRacer.Browser/wwwroot/scene.js';
import { createFoundryDetail } from '../../src/StuntRacer.Browser/wwwroot/engine/foundry-detail.js';

const release = new URL('../../src/StuntRacer.Browser/wwwroot/engine/game-engine/outdoor.js', import.meta.url);
const GE = existsSync(release) ? await import(release) : null;
const staged = { skip: !GE && 'Run scripts/restore-game-engine.sh to stage the shared engine' };

function fixture(t) {
  // Move a banked span up the hillside; a footing hard-coded to Y=0
  // would be entirely underground. Break the bay just beyond the bent.
  const points = Array.from({ length: 40 }, (_, i) => ({
    x: -142, y: 42, z: 100 + i * 1.25, s: i * 1.25, heading: 0, bank: 0,
    width: 12, road: i !== 22 && i !== 39,
  }));
  const edges = points.map(({ x, y, z }) => ({
    left: { x: x - 6, y: y + 1.25, z: z - .8 },
    right: { x: x + 6, y: y - 1.25, z: z + .8 },
  }));
  const frame = new RaceScene({ mesh: g => g }, { name: 'Bank and gap', width: 12, length: 50, points, edges });
  const root = new GE.Group(), eye = new GE.PerspectiveCamera();
  eye.position.set(-59, 27, -137);
  const texture = new GE.Texture(), assets = { grass: texture, gravel: texture, concrete: texture,
    plaster: texture, brick: texture, wood: new GE.MeshStandardMaterial({ map: texture }),
    leaves: new GE.MeshStandardMaterial() };
  const detail = createFoundryDetail(GE, { root, assets, high: true, lighting: { bind() {} } });
  t.after(() => detail.dispose());
  const noop = () => {}, previous = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    fillRect: noop, strokeRect: noop, fillText: noop, beginPath: noop, moveTo: noop,
    lineTo: noop, fill: noop, bezierCurveTo: noop, stroke: noop,
  }) }) };
  try { detail.update(frame, eye); } finally {
    if (previous) globalThis.document = previous;
    else delete globalThis.document;
  }
  root.updateMatrixWorld(true);
  const land = root.getObjectByName('Foundry / pasture and uplands');
  function terrain(x, z) {
    const hits = [], ray = { origin: new GE.Vector3(x, 200, z), direction: new GE.Vector3(0, -1, 0) };
    land.raycast({ ray, near: 0, far: 400 }, hits);
    assert.ok(hits.length, `no terrain below ${x}, ${z}`);
    return hits[0].point.y;
  }
  return { root, frame, eye, terrain, detail, assets };
}

test('Foundry bents follow both supplied edges, bear on sloping ground and stop at a missing bay', staged, t => {
  const { frame, root, detail, terrain } = fixture(t);
  assert.equal(detail.replaces({ mesh: frame.road }), false);
  const sole = root.getObjectByName('Foundry / masonry and fittings / Foundry / spread footings');
  const bars = root.getObjectByName('Foundry / steelwork'), matrix = new GE.Matrix4();
  const vertices = sole.geometry.attributes.position;
  for (const side of [-1, 1]) {
    const seat = new GE.Vector3(-142 + side * 4.8, 42 - side - 9.1, -122.5 - side * .64);
    const corners = [];
    for (let i = 0; i < vertices.count; i++) {
      const v = new GE.Vector3().fromBufferAttribute(vertices, i);
      if (Math.hypot(v.x - seat.x, v.z - seat.z) < 4) corners.push(v);
    }
    assert.ok(corners.length, `missing footing below the ${side} pile`);
    const low = Math.min(...corners.map(v => v.y)), high = Math.max(...corners.map(v => v.y));
    const ground = terrain(seat.x, seat.z);
    assert.ok(low < ground && high > ground, `footing ${low}..${high} misses terrain ${ground}`);
    const braces = [];
    for (let i = 0; i < bars.count; i++) {
      bars.getMatrixAt(i, matrix);
      const a = new GE.Vector3(0, 0, -.5).applyMatrix4(matrix);
      const b = new GE.Vector3(0, 0, .5).applyMatrix4(matrix);
      if (a.distanceTo(seat) < .02 && Math.abs(a.z - b.z) > 6) braces.push(Math.sign(b.z - a.z));
    }
    assert.deepEqual(braces, [1], 'brace must reach the continuous bay behind, never span the gap ahead');
  }
});

test('Foundry meadow roots meet terrain; range and quality thin shared stands without reallocating', staged, t => {
  const { frame, root, eye, detail, terrain, assets } = fixture(t);
  const layers = ['standing grain', 'verge grasses', 'hedgerows'].map(name =>
    root.getObjectsByProperty('name', `Foundry / ${name}`).filter(mesh => mesh.count));
  const stands = layers.flat(), count = () => stands.reduce((sum, mesh) => sum + mesh.count, 0);
  for (const group of layers) assert.ok(group.length && group.every(mesh => mesh.isInstancedMesh));
  for (const [mesh] of layers.slice(0, 2)) {
    const matrix = new GE.Matrix4();
    mesh.getMatrixAt(0, matrix);
    const [x, y, z] = matrix.elements.slice(12, 15);
    assert.ok(Math.abs(y - terrain(x, z)) < .001, `${mesh.name} floats above or sinks into the slope`);
  }
  const high = count(), buffer = stands[0].instanceMatrix;
  detail.setQuality(false);
  detail.update(frame, eye);
  assert.ok(count() > 0 && count() < high);
  eye.position.set(720, 10, 700);
  detail.update(frame, eye);
  assert.equal(count(), 0);
  eye.position.set(-59, 27, -137);
  detail.setQuality(true);
  detail.update(frame, eye);
  assert.equal(count(), high);
  assert.equal(stands[0].instanceMatrix, buffer);
  const released = [];
  for (const resource of [stands[0].geometry, stands[0].material.map, assets.leaves, assets.grass])
    resource.addEventListener('dispose', () => released.push(resource));
  detail.dispose();
  assert.deepEqual(released, [stands[0].geometry, stands[0].material.map]);
});

test('Foundry run-out shares the original ground datum all the way past the works, with relief beyond', staged, t => {
  const { frame, terrain } = fixture(t);
  const datum = frame.land.vertices[1];
  for (const [x, z] of [[0, 0], [-80, 25], [134, -12], [7, -228], [15, -302], [208, 172]])
    assert.ok(Math.abs(terrain(x, z) - datum) < .001, `terrain would bury the falling car at ${x},${z}`);
  assert.ok(terrain(480, 20) > datum + 15, 'the skyline should still have hills');
});
