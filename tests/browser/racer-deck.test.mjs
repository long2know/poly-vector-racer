import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { pose } from '../../src/StuntRacer.Browser/wwwroot/engine/math.js';
import { RacerOutdoorMeshes } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-outdoor-meshes.js';
import { RaceScene } from '../../src/StuntRacer.Browser/wwwroot/scene.js';

const release = new URL('../../src/StuntRacer.Browser/wwwroot/engine/game-engine/outdoor.js', import.meta.url);
const GE = existsSync(release) ? await import(release) : null;
const staged = { skip: !GE && 'Stage the shared Outdoor release first' };

// Keep the actual loop stations, with just enough road for the two joins.
function course(mode) {
  const [x, y, z, width, radius, stretch, rows, approach] = mode === 'stunts'
    ? [-70, 12, 20, 11, 18, 18, 640, 205] : [-180, 8, 0, 14, 22, 14, 768, 300];
  const points = [], edges = [];
  let s = 0;
  function append(y, z, road = true) {
    if (points.length) s += Math.hypot(y - points.at(-1).y, z - points.at(-1).z);
    points.push({ x, y, z, s, width, heading: 0, bank: 0, road });
    edges.push({ left: { x: x - width / 2, y, z }, right: { x: x + width / 2, y, z } });
  }
  append(y, z - approach);
  append(y, z);
  for (let i = 1; i <= rows; i++) {
    const a = 2 * Math.PI * i / rows;
    append(y + radius * (1 - Math.cos(a)), z + radius * Math.sin(a) + stretch * i / rows);
  }
  const loopEnd = s;
  append(y, z + stretch + 1);
  append(y, z + stretch + 2, false);
  return { points, edges, length: s + 20, isSpatial: true, course: { mode, loopStart: approach, loopEnd } };
}

function fixture(t, mode) {
  const graphics = { mesh: g => ({ count: g.vertices.length / 10, data: new Float32Array(g.vertices) }) };
  const scene = new RaceScene(graphics, course(mode));
  const root = new GE.Group(), tex = new GE.Texture();
  const meshes = new RacerOutdoorMeshes(GE, root, mesh => mesh.data, {
    capabilities: { getMaxAnisotropy: () => 8 }, shadowMap: {},
  }, { bind() {} }, true, { concrete: tex });
  t.after(() => { meshes.dispose(); tex.dispose(); });
  const draws = [{ mesh: scene.road }, ...scene.loopDeckDraws];
  const show = body => meshes.update(draws, null, { track: scene.track, road: scene.road, vehicle: { body } }, {}, 0);
  show();
  return { scene, show, road: meshes.records.get(scene.road), loop: meshes.records.get(draws[1].mesh) };
}

for (const mode of ['stunts', 'hard-driving']) test(`${mode} asphalt is continuous in metres through both walls and the crown`, staged, t => {
  const { scene, road, loop } = fixture(t, mode);
  const samples = new Map();
  let joins = 0, worstStretch = 0, worstSeam = 0, normalStep = 0;
  for (const record of [road, loop]) {
    const { position, normal, uv } = record.geometry.attributes;
    const { start, count } = record.geometry.groups[record.materials.indexOf(1)];
    for (let i = start; i < start + count; i++) {
      const key = [position.getX(i), position.getY(i), position.getZ(i)].join('/');
      const sample = [uv.getX(i), uv.getY(i), normal.getX(i), normal.getY(i), normal.getZ(i)];
      const previous = samples.get(key);
      if (previous) {
        if (previous.record !== record) joins++;
        const [u, v, nx, ny, nz] = previous.sample;
        worstSeam = Math.max(worstSeam, Math.hypot(sample[0] - u, sample[1] - v));
        normalStep = Math.max(normalStep, Math.hypot(sample[2] - nx, sample[3] - ny, sample[4] - nz));
      }
      samples.set(key, { record, sample });
      const j = i % 3 === 2 ? i - 2 : i + 1;
      const metres = Math.hypot(position.getX(i) - position.getX(j),
        position.getY(i) - position.getY(j), position.getZ(i) - position.getZ(j));
      const mapped = Math.hypot(uv.getX(i) - uv.getX(j), uv.getY(i) - uv.getY(j));
      worstStretch = Math.max(worstStretch, Math.abs(metres - mapped));
    }
  }
  assert.equal(joins, 4, 'both loop edges must meet the main deck at each end');
  assert.equal(worstSeam, 0, `UV discontinuity of ${worstSeam} m across a shared edge`);
  assert.equal(normalStep, 0, 'the lighting normal must not jump between facets');
  assert.ok(worstStretch < .0001, `stretched the aggregate by ${worstStretch} m`);
  for (const { edge, up, road } of scene.track.points) if (road) for (const { x, y, z } of [edge.left, edge.right]) {
    const key = [x, Math.fround(y), Math.fround(-z)].join('/');
    const hit = samples.get(key);
    assert.ok(hit, `lost a rendered road corner at ${key}`);
    const [, , nx, ny, nz] = hit.sample;
    assert.ok(nx * up[0] + ny * up[1] - nz * up[2] > .99999, `wrong lit side at ${key}`);
  }
  const [{ solid: inner }, { solid: outer }] = loop.instances;
  assert.ok(inner.receiveShadow && inner.material[0].depthWrite && inner.material[0].side === GE.FrontSide);
  assert.ok(!outer.castShadow && !outer.material[0].depthWrite && outer.material[0].side === GE.BackSide);
  assert.equal(outer.material[0].opacity, scene.loopDeckDraws[1].opacity);
});

test('ambient shade follows the car from the approach onto the wall and ceiling, including the centre paint', staged, t => {
  const { scene, show, road, loop } = fixture(t, 'stunts');
  const { position, uv } = road.geometry.attributes;
  const { start, count } = road.geometry.groups[road.materials.indexOf(0)];
  const { points } = scene.track;
  const stripe = new Set();
  for (let i = start; i < start + count; i++) {
    const across = position.getX(i) - points[0].x;
    if (Math.abs(Math.abs(across) - .07) > .001) continue;
    assert.equal(uv.getX(i), across, 'paint must use the lateral coordinates of the road beneath it');
    stripe.add(uv.getY(i));
  }
  assert.ok(points.some(p => p.up[1] < -.9 && stripe.has(Math.fround(p.s))), 'no paint mapped at the crown');

  const receivers = [[road, 1], [road, 0], [loop, 1]].map(([record, id]) => {
    const material = record.instances[0].solid.material[record.materials.indexOf(id)];
    const shader = { uniforms: {}, vertexShader: '#include <project_vertex>', fragmentShader: '#include <aomap_fragment>' };
    material.onBeforeCompile(shader);
    assert.match(shader.fragmentShader, /reflectedLight\.indirectDiffuse \*=/);
    assert.doesNotMatch(shader.fragmentShader, /reflectedLight\.directDiffuse \*=/);
    return shader.uniforms.racerCarSpace;
  });
  for (const { x, y, z, up } of [points[0], points.find(p => p.up[2] < -.999), points.find(p => p.up[1] < -.999)]) {
    const model = pose([x + up[0], y + up[1], z + up[2]], 0, Math.atan2(-up[2], up[1]));
    show({ model });
    for (const receiver of receivers) {
      const local = new GE.Vector3(x, y, z).applyMatrix4(receiver.value);
      assert.ok(local.distanceTo(new GE.Vector3(0, -1, 0)) < .0001, 'bounce occlusion must stay underneath the chassis');
    }
  }
});
