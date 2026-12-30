import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { buildFlightIslands } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-flight-islands.js';
import { FlightScene } from '../../src/StuntRacer.Browser/wwwroot/flight-scene.js';

const release = new URL('../../src/StuntRacer.Browser/wwwroot/engine/game-engine/outdoor.js', import.meta.url);
const GE = existsSync(release) ? await import(release) : null;
const staged = { skip: !GE && 'Run scripts/restore-game-engine.sh to stage the shared engine' };
const rect = (centerX, centerZ, width, length, height, heading = 0) =>
  ({ centerX, centerZ, width, length, height, heading });

function build(t, islands, runway, nativeLots = false) {
  const assets = { wood: new GE.MeshStandardMaterial(), leaves: new GE.MeshStandardMaterial() };
  const world = { islands, landingSurfaces: [runway], seaHeight: 0 };
  const scene = nativeLots ? new FlightScene({ mesh: g => g, releaseMesh() {} }, world) : null;
  const art = buildFlightIslands(GE, world, scene?.lots ?? [], assets);
  art.group.updateMatrixWorld();
  t.after(() => {
    art.dispose();
    if (scene) scene.dispose();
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
  const shadow = art.group.children[0].getObjectByName('Flight / district shadows'), hits = [];
  const origin = p.set(126, 0, 22).applyMatrix4(summit.matrixWorld);
  origin.add(new GE.Vector3(81, host.height + 1, -57));
  shadow.raycast({ ray: { origin, direction: new GE.Vector3(0, -1, 0) }, near: 0, far: 2 }, hits);
  assert.ok(hits.length, 'Signal Mesa should shade the lower pasture beyond its eastern foot');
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
  const marina = bay.group.getObjectByName('Flight / marina hulls and sails').geometry.attributes.position;
  let waterline = false, sails = false;
  for (let i = 0; i < marina.count; i++) {
    assert.ok(marina.getZ(i) > 3000, 'the marina must be seaward of the native coast');
    if (marina.getY(i) <= 0) waterline = true;
    if (marina.getZ(i) > 3200 && marina.getY(i) > 20) sails = true;
  }
  assert.ok(waterline && sails, 'hulls should sit in the sea, with tall sails outside the basin');
  const shore = bay.group.getObjectByName('Flight / rock strata');
  const bankAt = (x, distance) => {
    const hits = [], origin = new GE.Vector3(x, 9, 3000 + distance);
    shore.raycast({ ray: { origin, direction: new GE.Vector3(0, -1, 0) }, near: 0, far: 9 }, hits);
    return hits[0]?.point.y;
  };
  const beach = bankAt(0, 24);
  assert.ok(beach > 0 && beach < bankAt(0, 7) && beach < 8, 'the beach should slope out below the playable lip');
  for (const x of [-718, -603, -488, -242, -143, 137, 238])
    assert.equal(bankAt(x, 13), undefined, `sand blocked the moorings at ${x}`);
  const surf = bay.group.getObjectByName('Flight / shoals and breakers').geometry.attributes;
  const outer = [];
  for (let i = 0; i < surf.position.count; i++) {
    const p = surf.position;
    if (p.getZ(i) > 3000 && Math.abs(p.getX(i)) < 1800 && p.getY(i) < 1 && !surf.color.getW(i))
      outer.push(p.getZ(i));
  }
  assert.ok(outer.length > 100 && Math.max(...outer) - Math.min(...outer) > 50, 'missing tapered swells outside the harbor');
  for (let i = 1; i < outer.length - 1; i++)
    assert.ok(Math.abs(outer[i] - (outer[i - 1] + outer[i + 1]) / 2) < 7, `offshore spike at sample ${i}`);
  const road = bay.group.getObjectByName('Flight / island lanes');
  for (let i = 0; i <= 20; i++) {
    const hits = [], origin = new GE.Vector3(-491 + 2.75 * i, 9, 2781 + 1.3 * i);
    road.raycast({ ray: { origin, direction: new GE.Vector3(0, -1, 0) }, near: 0, far: 2 }, hits);
    const face = hits.sort((a, b) => a.distance - b.distance)[0]?.face;
    assert.ok(face && [face.a, face.b, face.c].every(index => road.geometry.attributes.color.getY(index) < .2),
      `the waterfront lane should meet the bend without a gap or a tan shoulder across it (sample ${i})`);
  }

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

test('the Bay waterfront has planted courts, varied roof ridges and unobstructed walks', staged, t => {
  const art = build(t, [rect(0, 0, 4000, 6000, 8)], rect(0, 0, 80, 3000, 8), true);
  art.setQuality(true, 18, -2756);
  const layer = name => art.group.getObjectByName(`Flight / ${name}`);
  const yards = layer('garden courts and walks'), roofs = layer('hipped roofs'), hedge = layer('woodland edge');
  const { position, color } = yards.geometry.attributes;
  let faded = 0, tinted = 0;
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) > 8.014) continue;
    if (color.getW(i) < .1) faded++;
    if (color.getW(i) > .5) tinted++;
  }
  assert.ok(yards.material.transparent && !yards.material.depthWrite && faded > 500 && tinted > 500,
    'garden edges must blend into the meadow without hiding its texture or projected shadows');
  const m = new GE.Matrix4(), origin = new GE.Vector3(), direction = new GE.Vector3(0, -1, 0);
  function gardenAt(mesh, i) {
    mesh.getMatrixAt(i, m);
    origin.setFromMatrixPosition(m);
    if (Math.abs(origin.x) > 860 || origin.z < 2220) return;
    origin.y = 9;
    const hits = [];
    yards.raycast({ ray: { origin, direction }, near: 0, far: 1 }, hits);
    return hits.sort((a, b) => a.distance - b.distance)[0]?.point.y;
  }
  let cottages = 0, porches = 0, cross = 0, planted = 0;
  for (let i = 0; i < roofs.count; i++) {
    if (!gardenAt(roofs, i)) continue;
    const e = m.elements, ridge = Math.hypot(e[0], e[2]), depth = Math.hypot(e[8], e[10]);
    if (ridge < 8) porches++;
    else if (ridge < depth) cross++;
    else cottages++;
  }
  assert.ok(porches > 15 && cross > 20 && cottages > 60, `roof profiles over real plots: ${porches}/${cross}/${cottages}`);
  for (let i = 0; i < hedge.count; i++) {
    const level = gardenAt(hedge, i);
    if (!level) continue;
    assert.ok(level < 8.014, `garden shrub ${i} obstructed a raised path`);
    planted++;
  }
  assert.ok(planted > 150, `only ${planted} shrubs rooted in the waterfront gardens`);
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
  const grass = art.group.getObjectByName('Flight / meadow grass');
  const center = grass.localToWorld(grass.boundingSphere.center.clone());
  const matrix = grass.instanceMatrix;
  art.setQuality(true, center.x, -center.z);
  const full = grass.count;
  art.setQuality(false, center.x, -center.z);
  assert.ok(grass.visible && grass.count > 0 && grass.count < full);
  art.setQuality(true, center.x, center.z);
  assert.equal(grass.visible, false, 'native northing must not be confused with reflected eye Z');
  art.setQuality(true, center.x, -center.z);
  assert.equal(grass.count, full);
  assert.equal(grass.instanceMatrix, matrix);
  let retired = 0;
  for (const resource of [grass, grass.geometry, grass.material, grass.material.map])
    resource.addEventListener('dispose', () => retired++);
  art.group.getObjectByName('Flight / windbreak trunks').material.addEventListener('dispose', () => borrowed++);
  art.dispose(); art.dispose();
  assert.equal(released, 3);
  assert.equal(retired, 4, 'each shared sward resource should be retired once');
  assert.equal(borrowed, 0);
});

test('a rotated strip keeps the apron on the correct side and shades the woods down-sun', staged, t => {
  const heading = .63, c = Math.cos(heading), s = Math.sin(heading);
  const island = rect(-180, -3950, 1150, 1700, 26, heading);
  const runway = rect(island.centerX - 310 * c + 110 * s, island.centerZ + 310 * s + 110 * c, 70, 1150, 26, heading);
  const { group } = build(t, [island], runway);
  const layer = name => group.getObjectByName(`Flight / ${name}`);
  const trees = layer('windbreaks'), shadows = layer('canopy shade'), roofs = layer('hipped roofs');
  const lanes = layer('island lanes'), fields = layer('cultivated fields');
  const homes = Array.from({ length: roofs.count }, (_, i) => {
    const m = new GE.Matrix4();
    roofs.getMatrixAt(i, m);
    return m.invert();
  });
  const p = new GE.Vector3(), shade = new GE.Vector3(), m = new GE.Matrix4();
  const direction = new GE.Vector3(0, -1, 0);
  let port = 0;
  for (let i = 0; i < trees.count; i++) {
    trees.getMatrixAt(i, m);
    for (const home of homes) {
      p.setFromMatrixPosition(m).applyMatrix4(home);
      assert.ok(Math.max(Math.abs(p.x), Math.abs(p.z)) > .5, `tree ${i} inside a roof`);
    }
    p.setFromMatrixPosition(m).applyMatrix4(trees.matrixWorld);
    const a = p.x - runway.centerX, b = -p.z - runway.centerZ, across = a * c - b * s;
    const along = Math.abs(a * s + b * c);
    if (along < runway.length / 2 + 215) {
      assert.ok(across < -121 || across > 251, `tree ${i} in the taxiway, hangars or approach`);
      if (across < -121 && across > -251) port++;
    }
    if (along < runway.length / 2 + 480) assert.ok(Math.abs(across) > 107, `tree ${i} past the threshold`);
    shadows.getMatrixAt(i + shadows.count - trees.count, m);
    shade.setFromMatrixPosition(m).applyMatrix4(shadows.matrixWorld).sub(p);
    assert.ok(shade.x > 0 && Math.abs(shade.z / shade.x + .506667 / .72) < .001, `tree ${i} shades up-sun`);
    if (i % 9) continue;
    const hits = [];
    p.y = island.height + 1;
    for (const mesh of [lanes, fields]) mesh.raycast({ ray: { origin: p, direction }, near: 0, far: 2 }, hits);
    assert.equal(hits.length, 0, `tree ${i} on a lane or in a crop`);
  }
  assert.ok(port > 40, 'do not mirror the apron exclusion across the runway');
});

function budget(group) {
  let calls = 0, triangles = 0;
  group.traverseVisible(node => {
    if (!node.isMesh) return;
    calls++;
    const g = node.geometry;
    triangles += (node.count ?? 1) * (g.index?.count ?? g.attributes.position.count) / 3;
  });
  return { calls, triangles };
}

// Native camera measurements from the 16:9 air starts, before reflection.
// Count occupied screen cells, not off-camera trees behind the aircraft.
function coverage(group, name, position, target, fov = 65) {
  const eye = new GE.PerspectiveCamera(fov, 16 / 9, .12, 30000);
  eye.position.set(position[0], position[1], -position[2]);
  eye.lookAt(target[0], target[1], -target[2]);
  eye.updateMatrixWorld();
  const matrix = new GE.Matrix4(), p = new GE.Vector3(), cells = new Set(), thirds = [0, 0, 0];
  group.traverseVisible(node => {
    if (node.name !== `Flight / ${name}`) return;
    for (let i = 0; i < node.count; i++) {
      node.getMatrixAt(i, matrix);
      p.set(0, .6, 0).applyMatrix4(matrix).applyMatrix4(node.matrixWorld).project(eye);
      if (p.y > 0 || Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) >= 1) continue;
      thirds[Math.floor((p.x + 1) * 1.5)]++;
      cells.add(12 * Math.floor(-p.y * 6) + Math.floor((p.x + 1) * 6));
    }
  });
  return { cells: cells.size, thirds };
}

test('authored launches show populated wooded approaches at both budgets, not just a distant tree count', staged, t => {
  for (const [name, islands, runway, oblique, chase] of [
    ['Bay', [rect(0, 0, 4000, 6000, 8)], rect(0, 0, 80, 3000, 8),
      [[18.61, 281.86, -2755.89], [0, 262.56, -2735.89]], [[0, 270.52, -2782.82], [0, 262.52, -2729.19]]],
    ['Training', [rect(-180, -3950, 1150, 1700, 26), rect(-105, -3310, 275, 280, 145, .12),
      rect(760, -3450, 550, 1700, 54, -.21), rect(460, -1850, 1150, 750, 35, .33)],
      rect(-490, -3840, 70, 1150, 26),
      [[14.19, 277.20, -3804.71], [0, 258.13, -3777.19]], [[0, 266.12, -3823.60], [0, 258.12, -3770.14]]],
    ['Duel', [rect(160, -2150, 2200, 4550, 16), rect(-1590, -3180, 440, 980, 8, -.3),
      rect(1870, -1260, 710, 1360, 20, .18)], rect(-630, -3790, 72, 980, 16),
      [[-18.04, 277.24, -3781.01], [0, 258.16, -3759.70]], [[0, 266.15, -3803.91], [0, 258.15, -3750.44]]],
  ]) {
    const art = build(t, islands, runway, true);
    let highTriangles;
    for (const high of [true, false]) {
      art.setQuality(high, oblique[0][0], oblique[0][2]);
      const { calls, triangles } = budget(art.group);
      assert.ok(calls < 90 && triangles < (high ? 480000 : 350000), `${name}: ${calls} calls, ${triangles} triangles`);
      if (high) highTriangles = triangles;
      else assert.ok(triangles < highTriangles * .9, `${name}: Balanced must reduce actual geometry`);
      const trees = coverage(art.group, 'windbreaks', ...oblique);
      assert.ok(trees.cells >= (high ? 21 : 14), `${name}: sparse oblique canopy (${trees.cells}/72 cells)`);
      assert.ok(coverage(art.group, 'hipped roofs', ...oblique).cells >= 7, `${name}: no foreground village`);
      assert.ok(coverage(art.group, 'windbreaks', ...chase).cells >= 22, `${name}: empty chase approach`);
      if (name === 'Bay') {
        assert.ok(trees.thirds.every(n => n >= 14), `Bay: bare waterfront or centre (${trees.thirds})`);
        const cockpit = coverage(art.group, 'windbreaks', [0, 264.19, -2742.21], [0, 272, -2562.38], 72);
        assert.ok(cockpit.thirds.every(n => n > 200), `Bay: bare cockpit view (${cockpit.thirds})`);
      }
    }
  }
});
