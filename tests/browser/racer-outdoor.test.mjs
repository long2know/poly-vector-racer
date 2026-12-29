import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { Geometry, Graphics, surfaceFinish } from '../../src/StuntRacer.Browser/wwwroot/engine/graphics.js';
import { RacerOutdoorRenderer } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-outdoor.js';
import { pose } from '../../src/StuntRacer.Browser/wwwroot/engine/math.js';
import { prepareWorldBuildings } from '../../src/StuntRacer.Browser/wwwroot/world-flight-scene.js';
import { makeElevationMesh } from '../../src/StuntRacer.Browser/wwwroot/world-terrain.js';

const release = new URL('../../src/StuntRacer.Browser/wwwroot/engine/game-engine/outdoor.js', import.meta.url);
const GE = existsSync(release) ? await import(release) : null;
const staged = { skip: !GE && 'Run scripts/restore-game-engine.sh to stage the shared engine' };
const camera = { eye: [0, 10, -1], target: [0, 0, 0], fov: Math.PI / 3, far: 238000,
  fogDistance: 137000, logarithmicDepth: true, materialOrigin: [19922944, -2048] };

// Let the pinned renderer build its actual programs, stopping at the WebGL
// boundary. The optional browser suite checks the linked uniforms and pixels.
function fixture(t) {
  const shaders = [];
  const gl = new Proxy({
    getParameter: key => ({ VERSION: 'WebGL 2.0', SCISSOR_BOX: [0, 0, 1, 1], VIEWPORT: [0, 0, 1, 1] })[key] ?? 16,
    getContextAttributes: () => ({ alpha: false }), getExtension: () => null, isContextLost: () => false,
    getShaderPrecisionFormat: () => ({ precision: 23 }),
    createShader: stage => ({ stage }), shaderSource: (shader, source) => shaders.push({ ...shader, source }),
  }, { get: (target, key) => target[key] ?? (key === key.toUpperCase() ? key : () => ({})) });
  const canvas = gl.canvas = { getContext: () => gl, width: 320, height: 180, addEventListener() {}, removeEventListener() {} };
  const graphics = new Graphics(canvas);
  shaders.length = 0;
  const assets = { setQuality() {}, dispose() {}, concrete: new GE.Texture(), grass: new GE.Texture() };
  const outdoor = graphics.outdoor = new RacerOutdoorRenderer(GE, gl, assets);
  const sourceFor = mesh => graphics.meshSources.get(mesh);
  const self = globalThis.self;
  globalThis.self ??= { cancelAnimationFrame() {} };
  try {
    outdoor.initialize(canvas, 'flight', 'balanced', sourceFor, {
      createDetail(engine, options) {
        assert.equal(options.sourceFor, sourceFor);
        return { update() {}, replaces: () => false, dispose() {} };
      },
    });
  } finally { if (!self) delete globalThis.self; }
  t.after(() => graphics.dispose());
  const makeMesh = (...materials) => {
    const geometry = new Geometry();
    for (const material of materials)
      geometry.triangle([-3, 2, -1], [0, 2, 1], [3, 2, -1], [.2, .3, .5], material);
    return graphics.mesh(geometry, true);
  };
  const prepare = (draws, view = camera, seconds = 1) =>
    outdoor.prepare(draws, view, seconds, { flight: { mode: 'chase' } }, canvas.width, canvas.height);
  return { graphics, outdoor, makeMesh, prepare, shaders };
}

test('flight compiles logarithmic depth for streamed terrain and replacement art, not just a capability flag', staged, t => {
  const { outdoor, makeMesh, prepare, shaders } = fixture(t);
  const aircraft = new GE.Mesh(new GE.BoxGeometry(), new GE.MeshBasicMaterial());
  outdoor.studio.root.add(aircraft);
  t.after(() => { aircraft.geometry.dispose(); aircraft.material.dispose(); });
  prepare([]);
  const mesh = makeMesh(surfaceFinish.terrain);
  prepare([{ mesh }]);
  const { world, renderer, eye } = outdoor;
  renderer.compile(world, eye);
  const programs = shaders.filter(({ source }) => /#define USE_LOGARITHMIC_DEPTH_BUFFER\b/.test(source));
  for (const stage of ['VERTEX_SHADER', 'FRAGMENT_SHADER']) {
    const compiled = programs.filter(shader => shader.stage === stage);
    assert.equal(compiled.length, 2, 'both the basic and lit materials must use the same depth space');
    for (const shader of compiled) assert.match(shader.source, stage === 'VERTEX_SHADER'
      ? /vFragDepth\s*=\s*1\.0\s*\+\s*gl_Position\.w/ : /gl_FragDepth\s*=.*log2\(.*vFragDepth.*logDepthBufFC/);
  }
  const terrain = outdoor.meshes.records.get(mesh).instances[0].solid.material[0];
  const uniforms = renderer.properties.get(terrain).uniforms;
  assert.deepEqual(uniforms.racerOrigin.value.toArray(), [0, -2048]);
  assert.equal(world.fog.far, camera.fogDistance, 'flight fog must not use city-scale distances');
  const sky = world.getObjectByName('Outdoor sky').material;
  assert.equal(renderer.properties.get(sky).uniforms.racerHorizon.value, world.fog.color);
  for (const far of [eye.far, 140000, 260]) {
    world.onBeforeRender(renderer, world, { far });
    for (const material of [terrain, aircraft.material])
      assert.equal(renderer.properties.get(material).uniforms.logDepthBufFC.value, 2 / Math.log2(1 + far));
  }
  prepare([{ mesh }], { ...camera, logarithmicDepth: false });
  shaders.length = 0;
  renderer.compile(world, eye);
  assert.ok(shaders.length > 0 && shaders.every(({ source }) => !source.includes('#define USE_LOGARITHMIC_DEPTH_BUFFER')));
});

test('Outdoor skids and tire mist enter the same depth space as the road, leaving the sky at infinity', staged, t => {
  const { outdoor, makeMesh, prepare, shaders } = fixture(t);
  const skids = GE.skids(outdoor.studio, () => 0);
  for (let i = 1; i <= 12; i++)
    skids({ x: 0, y: 0, z: -i * .34, yaw: 0, slip: 8, speed: 25, axle: 1.2, track: 1.9 }, i, false);
  prepare([{ mesh: makeMesh(1) }]);
  outdoor.renderer.compile(outdoor.world, outdoor.eye);
  const vertex = shaders.filter(s => s.stage === 'VERTEX_SHADER').map(s => s.source);
  const effects = vertex.filter(source => source.includes('racerMain'));
  assert.equal(effects.length, 2);
  for (const source of effects) {
    assert.match(source, /#define USE_LOGARITHMIC_DEPTH_BUFFER\b/);
    assert.match(source, /gl_Position\s*=.*projectionMatrix[\s\S]+vFragDepth\s*=.*gl_Position\.w/);
  }
  assert.ok(vertex.some(source => /gl_Position\.z\s*=\s*gl_Position\.w/.test(source)
    && !source.includes('#define USE_LOGARITHMIC_DEPTH_BUFFER')));
  outdoor.studio.root.traverse(({ geometry, material }) => {
    if (material?.isShaderMaterial) { geometry.dispose(); material.dispose(); }
  });
});

test('map roads switch only route groups; compact geometry, moving water and evictions survive rebasing', staged, t => {
  const { graphics, outdoor, makeMesh, prepare } = fixture(t);
  const mesh = makeMesh(6, 7, 8, 9, 10, 11, 12, 13, 5);
  const draws = [{ mesh, model: pose([0, 0, 3]) }];
  prepare(draws);
  const record = outdoor.meshes.records.get(mesh), { solid } = record.instances[0];
  assert.deepEqual([...solid.geometry.attributes.position.array.slice(0, 9)], [-3, 2, 1, 3, 2, 1, 0, 2, -1]);
  assert.equal(solid.matrix.elements[14], -3);
  const normal = solid.material, water = normal[8].normalMap, phase = water.offset.clone();
  outdoor.renderer.compile(outdoor.world, outdoor.eye);
  assert.ok(!outdoor.renderer.properties.get(normal[8]).uniforms.outdoorStreet,
    'water must not project repeated shopfronts into the ocean');
  prepare(draws, { ...camera, mapRoads: true });
  assert.ok(water.offset.equals(phase), 'a paused style change cannot advance water');
  const mapped = solid.material;
  for (let i = 0; i < 3; i++) {
    assert.notEqual(mapped[i], normal[i]);
    assert.ok(mapped[i].color.equals(mapped[i + 3].color), 'each bridge must match its route class');
  }
  assert.ok(mapped[0].color.b > mapped[0].color.r && mapped[1].color.r > mapped[1].color.b);
  assert.deepEqual(mapped.slice(6), normal.slice(6), 'street asphalt, paint and water keep their native roles');
  prepare([{ mesh, model: pose([-2048, 0, 3]) }], { ...camera, materialOrigin: [-19922944, -2048] }, 2);
  assert.equal(solid.material, normal);
  assert.ok(!water.offset.equals(phase));
  let released = 0;
  solid.geometry.addEventListener('dispose', () => released++);
  graphics.releaseMesh(mesh);
  graphics.releaseMesh(mesh);
  assert.equal(released, 1);
  assert.equal(solid.parent, null);
  assert.equal(outdoor.meshes.records.size, 0);
  assert.equal(graphics.meshSources.size, 0);
  assert.throws(() => prepare(draws), /without a live Racer mesh/);
});

test('a mapped ridge smooths shared dry-corner shading without moving the native terrain samples', staged, t => {
  const { graphics, outdoor, prepare } = fixture(t);
  const heights = new Int16Array(33 * 33);
  heights[17 * 33 + 16] = 28;
  const tile = makeElevationMesh({ level: 8, heights, water: new Uint8Array(heights.length) });
  const mesh = graphics.mesh(tile, true), source = graphics.meshSources.get(mesh).slice(0);
  prepare([{ mesh }]);
  const { position, normal, color } = outdoor.meshes.records.get(mesh).geometry.attributes;
  const native = new Set(), shaded = new Set();
  for (let i = 0; i < position.count; i++) {
    const j = (i - i % 3 + (3 - i % 3) % 3) * 10;
    if (position.getX(i) !== tile.vertices[j] || position.getY(i) !== tile.vertices[j + 1] ||
        -position.getZ(i) !== tile.vertices[j + 2]) assert.fail(`moved terrain vertex ${i}`);
    if (position.getX(i) === 512 && position.getZ(i) === -512) {
      native.add(tile.vertices[j + 4]);
      shaded.add(`${normal.getY(i)}/${color.getX(i)}`);
    }
  }
  assert.ok(native.size > 1, 'fixture has a faceted ridge');
  assert.equal(shaded.size, 1);
  assert.deepEqual(graphics.meshSources.get(mesh), source);
});

test('Seattle walls fit whole window bays along the supplied diagonal footprint, with a mipmapped pane and sill', staged, t => {
  const { graphics, outdoor, prepare } = fixture(t);
  const building = [1, 23, 'height', [[1, 2], [13, 11], [5, 22], [-7, 13]]];
  const { mesh: block } = prepareWorldBuildings('Seattle', [building], { sample: () => 12 });
  const mesh = graphics.mesh(block, true);
  prepare([{ mesh }]);
  const record = outdoor.meshes.records.get(mesh);
  const wall = record.materials.indexOf(surfaceFinish.metalFacade), { start } = record.geometry.groups[wall];
  const { uv } = record.geometry.attributes, sheet = record.instances[0].solid.material[wall].map;
  assert.equal(uv.getX(start + 1), uv.getX(start + 5), 'joined wall triangles must meet at the same bay');
  assert.equal(uv.getY(start + 1), uv.getY(start + 5));
  assert.equal((uv.getX(start + 1) - uv.getX(start)) * 8, 6, '15 m wall, not the 12 m projected axis');
  assert.equal((uv.getY(start + 1) - uv.getY(start)) * 8, 8, '28 m elevation including the buried base');
  const { data, width } = sheet.image;
  const luminance = y => data[(y * width + 11) * 4 + 1];
  assert.ok(sheet.generateMipmaps && luminance(4) > luminance(12) + 55, 'sill and glass need contrast');
});

test('continuous pedestrian fades keep exact independent opacities and release bounded materials', staged, t => {
  const { graphics, outdoor, makeMesh, prepare } = fixture(t);
  const mesh = makeMesh(0), seen = new Set();
  for (let i = 1; i <= 60; i++) {
    const opacity = i / 61;
    prepare([{ mesh, opacity }, { mesh, opacity: 1 - opacity }]);
    const [a, b] = outdoor.meshes.records.get(mesh).instances.map(({ solid }) => solid.material[0]);
    assert.equal(a.opacity, opacity);
    assert.equal(b.opacity, 1 - opacity);
    seen.add(a).add(b);
  }
  assert.equal(seen.size, 2);
  for (const material of seen) material.addEventListener('dispose', () => seen.delete(material));
  graphics.releaseMesh(mesh);
  assert.equal(seen.size, 0);
});

test('an Atlas sky-only warmup is permitted, but an empty renderer never passes', staged, t => {
  const { outdoor, prepare } = fixture(t);
  prepare([]);
  let calls = 1;
  t.mock.method(outdoor.renderer, 'render', () => Object.assign(outdoor.renderer.info.render, { calls, triangles: calls * 2 }));
  assert.throws(() => outdoor.draw(true), /could not draw/, 'ordinary chase requires a visible subject');
  outdoor.prepare([], camera, 15, { flight: { mode: 'chase' }, world: { atlas: {} } }, 320, 180);
  outdoor.draw(true);
  assert.equal(outdoor.diagnostics(), null, 'warmup is not a delivered frame');
  outdoor.render([], camera, 15, { flight: {} }, 320, 180);
  const report = outdoor.diagnostics();
  assert.equal(report.outdoor.environment.kind, 'flight');
  assert.equal(report.outdoor.vehicle, null);
  assert.equal(report.outdoor.seconds, 15);
  assert.equal(report.engineMeshDrawCalls, 0);
  calls = 0;
  assert.throws(() => outdoor.draw(true), /could not draw/);
});
