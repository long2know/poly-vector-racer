import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { buildFlightIslands } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-flight-islands.js';

const release = new URL('../../src/StuntRacer.Browser/wwwroot/engine/game-engine/outdoor.js', import.meta.url);
const GE = existsSync(release) ? await import(release) : null;
const staged = { skip: !GE && 'Run scripts/restore-game-engine.sh to stage the shared engine' };
const rect = (centerX, centerZ, width, length, height, heading = 0) =>
  ({ centerX, centerZ, width, length, height, heading });

function build(t, islands, runway) {
  const assets = { wood: new GE.MeshStandardMaterial(), leaves: new GE.MeshStandardMaterial() };
  const art = buildFlightIslands(GE, { islands, landingSurfaces: [runway], seaHeight: 0 }, [], assets);
  art.group.updateMatrixWorld();
  t.after(() => {
    art.dispose();
    assets.wood.dispose();
    assets.leaves.dispose();
  });
  return art;
}

test('relief breaks up the cliff faces below the original mesa lip and leaves the beacon clear', staged, t => {
  const strip = rect(-490, -3840, 70, 1150, 26);
  const mesa = rect(-105, -3310, 275, 280, 145, .12);
  const host = rect(-180, -3950, 1150, 1700, 26), art = build(t, [host, mesa], strip);
  const summit = art.group.children[1];
  const walls = summit.getObjectByName('Flight / rock strata').geometry.attributes.position;
  const p = new GE.Vector3();
  let buttress = false;
  for (let i = 0; i < walls.count; i++) {
    const y = walls.getY(i);
    const offset = Math.max(Math.abs(walls.getX(i)) - mesa.width / 2, Math.abs(walls.getZ(i)) - mesa.length / 2);
    assert.ok(y >= strip.height && y <= mesa.height);
    if (y === mesa.height) assert.equal(offset, 0, 'raised lip missed the contact rectangle');
    if (y === host.height) {
      p.fromBufferAttribute(walls, i).applyMatrix4(summit.matrixWorld);
      assert.ok(Math.abs(p.x - host.centerX) <= host.width / 2 && Math.abs(-p.z - host.centerZ) <= host.length / 2,
        'talus hangs beyond Coppercloud’s coast');
    }
    if (y > 60 && offset > 20) buttress = true;
  }
  assert.ok(buttress, 'expected substantial relief above the talus');
  assert.equal(summit.getObjectByName('Flight / shoals and breakers'), undefined);
  const matrix = new GE.Matrix4();
  summit.traverse(o => {
    if (!o.isInstancedMesh) return;
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, matrix);
      assert.ok(Math.hypot(matrix.elements[12], matrix.elements[14]) > 35, `${o.name} crowded the beacon`);
    }
  });
});

test('Signal Mesa approach has textured shelves and scrub rooted in the actual rock face', staged, t => {
  const mesa = rect(-105, -3310, 275, 280, 145, .12);
  const art = build(t, [rect(-180, -3950, 1150, 1700, 26), mesa], rect(-490, -3840, 70, 1150, 26));
  const summit = art.group.children[1], cliff = summit.getObjectByName('Flight / rock strata');
  const { index, attributes: { position, uv } } = cliff.geometry;
  let tallest = 0, shelves = 0;
  for (let i = 0; i < index.count; i++) {
    const a = index.getX(i), b = index.getX(i % 3 === 2 ? i - 2 : i + 1);
    const z = position.getZ(a), y = position.getY(a);
    if (z < mesa.length / 2 || y < 50 || y > 135) continue;
    const rise = Math.abs(position.getY(b) - y), run = Math.abs(position.getZ(b) - z);
    tallest = Math.max(tallest, rise);
    if (run < 5 || rise > run * .5) continue;
    const travel = Math.hypot(uv.getX(a) - uv.getX(b), uv.getY(a) - uv.getY(b));
    assert.ok(travel > run / 100, 'texture stretched across a nearly horizontal ledge');
    shelves++;
  }
  assert.ok(tallest < 12, `unbroken ${tallest.toFixed(1)} m vertical panel on approach`);
  assert.ok(shelves > 25, 'missing broad ledges below the rim');
  assert.equal(cliff.material.flatShading, false);

  const scrub = summit.getObjectByName('Flight / cliff scrub'), matrix = new GE.Matrix4();
  const direction = new GE.Vector3(0, -1, 0), samples = new Set();
  for (let i = 0; i < scrub.count; i++) {
    scrub.getMatrixAt(i, matrix);
    const root = new GE.Vector3().setFromMatrixPosition(matrix), h = matrix.elements[5];
    if (root.z < mesa.length / 2 || root.y < 45 || root.y > 135) continue;
    const cell = `${Math.floor(root.x / 60)}/${Math.floor(root.y / 30)}`;
    if (samples.has(cell)) continue;
    samples.add(cell);
    const origin = root.applyMatrix4(scrub.matrixWorld), hits = [];
    origin.y += h * .4;
    cliff.raycast({ ray: { origin, direction }, near: 0, far: h * .45 }, hits);
    assert.ok(hits.length, `floating or buried scrub at ${cell}`);
  }
  assert.ok(samples.size >= 6, 'scrub missing from the approach face');
});

test('Bay breakwaters remain below the deck; farm roads and fields stay clear of the landing strip', staged, t => {
  const bay = build(t, [rect(0, 0, 4000, 6000, 8)], rect(0, 0, 80, 3000, 8));
  const stones = bay.group.getObjectByName('Flight / shore rocks');
  const matrix = new GE.Matrix4(), ends = new Set();
  for (let i = 0; i < stones.count; i++) {
    stones.getMatrixAt(i, matrix);
    const m = matrix.elements;
    if (m[14] < 3150) continue;
    assert.ok(m[13] + m[5] < 8, 'breakwater must not extend the playable deck');
    ends.add(Math.sign(m[12]));
  }
  assert.equal(ends.size, 2, 'both harbours need protection beyond the straight coast');

  const strip = rect(-630, -3790, 72, 980, 16);
  const duel = build(t, [rect(160, -2150, 2200, 4550, 16)], strip);
  const p = new GE.Vector3();
  for (const name of ['cultivated fields', 'island lanes']) {
    const mesh = duel.group.getObjectByName(`Flight / ${name}`);
    const position = mesh.geometry.attributes.position;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      assert.ok(Math.abs(p.x - strip.centerX) > strip.width / 2 || Math.abs(-p.z - strip.centerZ) > strip.length / 2,
        `${name} on Amberline Strip`);
    }
  }
});

test('balanced groves keep shade with the surviving trees and retire shared shapes only once', staged, t => {
  const art = build(t, [rect(160, -2150, 2200, 4550, 16)], rect(-630, -3790, 72, 980, 16));
  const crowns = art.group.getObjectByName('Flight / windbreaks');
  const shade = art.group.getObjectByName('Flight / canopy shade');
  const stem = new GE.Matrix4(), shadow = new GE.Matrix4();
  art.setQuality(false);
  const pines = shade.count - crowns.count;
  assert.ok(pines > 0 && crowns.count < crowns.instanceMatrix.count);
  for (let i = 0; i < crowns.count; i++) {
    crowns.getMatrixAt(i, stem);
    shade.getMatrixAt(pines + i, shadow);
    const delta = new GE.Vector3().setFromMatrixPosition(stem).applyMatrix4(shadow.invert());
    assert.ok(Math.hypot(delta.x, delta.z) < 1, 'floating shade after thinning');
  }
  let released = 0, borrowed = 0;
  for (const resource of [shade, shade.geometry, shade.material]) resource.addEventListener('dispose', () => released++);
  crowns.material.addEventListener('dispose', () => borrowed++);
  art.dispose(); art.dispose();
  assert.equal(released, 3);
  assert.equal(borrowed, 0);
});
