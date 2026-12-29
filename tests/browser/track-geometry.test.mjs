import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_VEHICLE_STYLE, RaceScene, makeVehicleGeometry, vehicleStyles } from '../../src/StuntRacer.Browser/wwwroot/scene.js';
import { cross, dot, lookAt, normalize, pose, sub, transform } from '../../src/StuntRacer.Browser/wwwroot/engine/math.js';

const rows = geometry => Array.from({ length: geometry.vertices.length / 10 },
  (_, i) => geometry.vertices.slice(i * 10, i * 10 + 10));

function intercepts(geometry, origin, ray, limit = Infinity) {
  const vertices = rows(geometry);
  for (let i = 0; i < vertices.length; i += 3) {
    const [a, b, c] = vertices.slice(i, i + 3);
    const ab = sub(b, a), ac = sub(c, a), p = cross(ray, ac), det = dot(ab, p);
    if (Math.abs(det) < 1e-8) continue;
    const t = sub(origin, a), u = dot(t, p) / det, q = cross(t, ab), v = dot(ray, q) / det;
    const distance = dot(ac, q) / det;
    if (u >= 0 && v >= 0 && u + v <= 1 && distance > 0 && distance < limit) return true;
  }
  return false;
}

function fixture() {
  return {
    name: 'Synthetic imported geometry', length: 70, width: 10,
    points: [
      { s: 0, x: 0, y: 11, z: 0, heading: 0, bank: 0, width: 10, road: true },
      { s: 20, x: 0, y: 15, z: 20, heading: 0, bank: 0, width: 12, road: true },
      { s: 45, x: 20, y: 12, z: 10, heading: Math.PI / 2, bank: 0, width: 8, road: true },
    ],
    edges: [
      { left: { x: -5, y: 10, z: 2 }, right: { x: 5, y: 12, z: -2 } },
      { left: { x: -6, y: 14, z: 22 }, right: { x: 6, y: 16, z: 18 } },
      { left: { x: 18, y: 12, z: 14 }, right: { x: 22, y: 12, z: 6 } },
    ],
  };
}

test('rendered road preserves supplied skewed/banked edge vertices instead of rebuilding a perpendicular strip', () => {
  const track = fixture();
  const scene = new RaceScene({ mesh: geometry => geometry }, track);
  const actual = [0, 10, 20, 30, 40, 50].map(offset => scene.road.vertices.slice(offset, offset + 3));
  const vertex = point => [point.x, point.y, point.z];
  assert.deepEqual(actual, [
    vertex(track.edges[0].left), vertex(track.edges[1].left), vertex(track.edges[0].right),
    vertex(track.edges[0].right), vertex(track.edges[1].left), vertex(track.edges[1].right),
  ]);
});

test('the active checkpoint frame spans the canonical interpolated edges and advances to the finish', () => {
  const track = fixture(), scene = new RaceScene({ mesh: geometry => geometry }, track);
  const matrix = scene.checkpointFrame(10 / track.length);
  const project = x => [matrix[0] * x + matrix[12], matrix[1] * x + matrix[13], matrix[2] * x + matrix[14]];
  assert.deepEqual(project(-0.5), [-5.5, 12, 12]);
  assert.deepEqual(project(0.5), [5.5, 14, 8]);
  const finish = scene.checkpointFrame(0);
  assert.deepEqual([...finish.slice(12, 15)], [0, 11, 0]);
  assert.ok([...matrix].every(Number.isFinite));
});

test('the Outdoor adapter receives the exact active vehicle draws, never ghost or pace-car wheels', () => {
  const scene = new RaceScene({ mesh: geometry => geometry }, fixture());
  const car = { x: 0, y: 12, z: 5, yaw: .2, pitch: 0, roll: 0, speed: 10, steer: .3, suspension: [.1, .8, .6, .3] };
  for (const [phase, view, style, mode] of [
    ['ready', 'cockpit', 'buggy', 'orbit'], ['racing', 'chase', 'coupe', 'chase'], ['paused', 'cockpit', 'ev6', 'cockpit'],
  ]) {
    scene.setVehicleStyle(style);
    const { draws, camera, outdoor } = scene.update({ player: car, phase, impact: 0, lapTime: 3,
      paceCar: { ...car, x: 3 }, ghost: { enabled: true, car: { ...car, x: -3 } } }, 1 / 60, view);
    for (const key of ['track', 'land', 'props', 'road']) assert.equal(outdoor[key], scene[key], key);
    assert.equal(outdoor.player, car);
    assert.equal(outdoor.eye, camera.eye);
    const rig = outdoor.vehicle;
    assert.equal(rig.style, style);
    assert.equal(rig.mode, mode);
    assert.equal(rig.body, draws.find(d => d.mesh === (mode === 'cockpit' ? scene.cockpitBody : scene.car)));
    assert.equal(rig.steering, draws.find(d => d.mesh === scene.steering));
    assert.equal(new Set(rig.wheels).size, 4);
    for (const draw of rig.wheels) {
      assert.ok(draws.includes(draw) && draw.mesh === scene.playerWheel && draw.opacity === undefined);
      assert.ok(Math.abs(draw.model[12] - car.x) < 1.5, 'must use the player axle');
    }
  }
});

test('driving views follow the moving car and centering returns to the uninterrupted chase or cockpit', () => {
  const graphics = { mesh: mesh => mesh, canvas: { width: 1440, height: 857 } };
  const scene = new RaceScene(graphics, fixture()), centered = new RaceScene(graphics, fixture());
  const state = { phase: 'racing', impact: 0, tick: 240, recoveries: 0,
    player: { x: 1, y: 13, z: 5, yaw: .8, pitch: .12, roll: -.1, speed: 24, steer: .6 } };
  const update = (mode = 'chase') => {
    const reference = centered.update(state, 1 / 60, mode).camera;
    const { camera, draws, outdoor } = scene.update(state, 1 / 60, mode);
    assert.equal(camera.eye, outdoor.eye);
    assert.equal(outdoor.vehicle.mode, mode);
    for (const draw of [outdoor.vehicle.body, outdoor.vehicle.steering, ...outdoor.vehicle.wheels])
      assert.ok(draws.includes(draw), 'both renderers need the same vehicle poses');
    return { camera, reference };
  };
  const car = state.player, control = scene.cameraControls;
  update();
  for (const [view, expected] of [['left', [-1, 0, 0]], ['right', [1, 0, 0]], ['rear', [0, 0, 1]],
    ['forward-right', [1, 0, -1]], ['rear-left', [-1, 0, 1]]]) {
    control.setView(view);
    car.x += .24;
    car.yaw += .08;
    const { camera } = update();
    const dx = camera.eye[0] - car.x, dz = camera.eye[2] - car.z;
    assert.ok(Math.hypot(dx, camera.eye[1] - car.y, dz) > 5);
    assert.ok(dot(normalize([dx, 0, dz]), transform(pose([0, 0, 0], car.yaw), normalize(expected))) > .99999, view);
    assert.ok(Math.hypot(camera.target[0] - car.x, camera.target[2] - car.z) < .001, 'target must stay on the car');
  }
  const side = update().camera;
  control.orbitView(148, -96);
  const rotated = update().camera;
  assert.ok(rotated.eye[1] > side.eye[1] + 2 && Math.abs(rotated.eye[0] - side.eye[0]) > 1);
  control.setView('forward');
  const chase = update();
  assert.deepEqual(chase.camera, chase.reference, 'the orbit never overwrites the chase smoothing history');
  control.setView('rear');
  const glance = update('cockpit');
  assert.deepEqual(glance.camera.eye, glance.reference.eye);
  const aft = transform(pose([0, 0, 0], car.yaw, car.pitch, car.roll), [0, 0, -1]);
  assert.ok(dot(normalize(sub(glance.camera.target, glance.camera.eye)), aft) > .99999);
  control.setView('forward');
  const cockpit = update('cockpit');
  assert.deepEqual(cockpit.camera, cockpit.reference);
});

test('side snaps and shallow orbits stay inside the Foundry floodlights and frame the whole car', () => {
  const points = [-125, -85, -65].map((z, i) => ({ s: i * 40, x: -60, y: 22, z,
    heading: 0, bank: 0, width: 12, road: i !== 2 }));
  const track = { name: 'Foundry start straight', length: 120, width: 12, points };
  const player = { x: -60, y: 23, z: -104.88, speed: 19.2, yaw: 0, pitch: 0, roll: 0, steer: 0 };
  for (const canvas of [{ width: 1280, height: 720 }, { width: 360, height: 800 }]) {
    const scene = new RaceScene({ canvas, mesh: mesh => mesh }, track);
    for (const view of ['left', 'right', 'forward']) {
      scene.cameraControls.setView(view);
      if (view === 'forward') scene.cameraControls.orbitView(158, 45);
      const { camera, outdoor } = scene.update({ player, phase: 'racing', impact: 0, tick: 600 }, 1 / 60);
      const lateral = Math.abs(camera.eye[0] - player.x);
      assert.ok(lateral > 5 && lateral < 6, 'the lens stays on the track side of the roadside posts');
      if (view === 'forward') assert.ok(camera.eye[1] < player.y + 1, 'keep the requested low elevation');
      const matrix = lookAt(camera.eye, camera.target, camera.up);
      const span = Math.tan(camera.fov / 2);
      for (const side of [-1.34, 1.34]) for (const height of [-1, 1.6]) for (const end of [-2.14, 2.14]) {
        const corner = transform(outdoor.vehicle.body.model, [side, height, end]);
        const [x, y, depth] = transform(matrix, corner);
        assert.ok(depth > .12 && Math.abs(x) < depth * span * canvas.width / canvas.height && Math.abs(y) < depth * span,
          `clipped vehicle corner on ${canvas.width}px ${view}`);
      }
    }
  }
});

test('low orbits clear an elevated ramp in both directions without jumping to the crossing above it', () => {
  const points = [[0, 10, true], [20, 18, true], [40, 18, false], [-2, 19, true], [18, 19, true], [32, 19, false]]
    .map(([z, y, road], i) => ({ s: i * 20, x: 0, y, z, heading: 0, bank: 0, width: 14, road }));
  const edges = points.map(({ y, z }) => ({ left: { x: -7, y, z }, right: { x: 7, y, z } }));
  const scene = new RaceScene({ mesh: mesh => mesh }, { name: 'Stacked ramp', width: 14, points, edges, length: 120 });
  for (const yaw of [0, Math.PI]) {
    const player = { x: 0, y: 13, z: 5, yaw, pitch: Math.cos(yaw) * Math.atan(.4), roll: 0, speed: 15, steer: 0 };
    scene.cameraControls.setView(yaw === 0 ? 'rear' : 'forward');
    for (const dy of [1000, -1000]) {
      scene.cameraControls.orbitView(0, dy);
      const { camera } = scene.update({ player, phase: 'racing', impact: 0 }, 1 / 60);
      const [, y, z] = camera.eye;
      assert.ok(z > player.z + 4, 'the camera must stay on the chosen uphill side');
      assert.ok(y > 10 + z * .4 + .8, 'the eye must clear the sloping deck, not just the ground plane');
      assert.ok(y < 19 - .8, 'the higher span is a ceiling, not a new road under the car');
    }
  }
});

test('only an actual enabled recorded ghost adds translucent non-shadowing car draws', () => {
  const scene = new RaceScene({ mesh: geometry => geometry }, fixture());
  const car = { x: 0, y: 12, z: 5, yaw: 0, pitch: 0, roll: 0, speed: 10, steer: 0, suspension: [0.5, 0.5, 0.5, 0.5] };
  const state = { player: car, phase: 'racing', impact: 0, lapTime: 3, ghost: { enabled: true, car: null } };
  assert.equal(scene.update(state, 1 / 60).draws.some(draw => draw.mesh === scene.ghost), false);
  const ghost = { ...car, x: 3, z: 18 };
  const draws = scene.update({ ...state, ghost: { enabled: true, car: ghost } }, 1 / 60).draws;
  const replay = draws.filter(draw => draw.opacity !== undefined);
  assert.equal(replay.length, 5, 'the recorded body and all four wheels must be rendered');
  assert.ok(replay.every(draw => draw.opacity === 0.4 && draw.shadow === false));
  assert.deepEqual([...replay[0].model.slice(12, 15)], [3, 12, 18], 'draw the recorded pose, not the live player');
  assert.equal(scene.update({ ...state, ghost: { enabled: false, car: ghost } }, 1 / 60)
    .draws.some(draw => draw.mesh === scene.ghost), false);
  const trial = { ...state, trial: { success: null, nextCheckpointProgress: 0.25 } };
  assert.equal(scene.update(trial, 1 / 60).draws.some(draw => draw.mesh === scene.checkpointGate), true);
  assert.equal(scene.update({ ...trial, trial: { ...trial.trial, success: true } }, 1 / 60)
    .draws.some(draw => draw.mesh === scene.checkpointGate), false);
});

test('a spatial stunt loop retains its crown and both cameras follow the inverted vehicle basis', () => {
  const points = [], edges = [], count = 24;
  for (let i = 0; i < count; i++) {
    const angle = i * Math.PI * 2 / count, y = 20 - 16 * Math.cos(angle), z = 16 * Math.sin(angle);
    points.push({ s: i, x: 0, y, z, heading: 0, bank: 0, width: 8, road: true });
    edges.push({ left: { x: -4, y, z }, right: { x: 4, y, z } });
  }
  const scene = new RaceScene({ mesh: geometry => geometry }, { name: 'Spatial loop', isSpatial: true,
    points, edges, length: count, width: 8 });
  assert.ok(scene.road.vertices.some((value, i) => i % 10 === 1 && value >= 36));
  assert.ok(Math.min(...scene.road.vertices.filter((_, i) => i % 10 === 1)) > 2,
    'generic ground piers and their cross-braces must not cut through the spatial loop');
  const car = { x: 0, y: 35, z: 0, yaw: 0, pitch: Math.PI, roll: 0, speed: 24, steer: 0,
    suspension: [.5, .5, .5, .5] };
  const state = { player: car, phase: 'racing', impact: 0, lapTime: 2 };
  for (const mode of ['chase', 'cockpit']) {
    const { camera } = scene.update(state, 1 / 60, mode);
    assert.ok(camera.up[1] < -.99, 'loop cameras must not silently revert to global upright');
    assert.ok([...lookAt(camera.eye, camera.target, camera.up)].every(Number.isFinite));
    assert.equal(camera.logarithmicDepth, true);
  }
  scene.cameraControls.setView('rear');
  const front = scene.update(state, 1 / 60).camera;
  assert.ok(front.eye[2] < -6 && front.eye[1] < car.y && front.up[1] < -.99,
    'the front view belongs ahead of the inverted nose, inside the loop');
  scene.cameraControls.orbitView(-105, -40);
  const orbit = scene.update(state, 1 / 60).camera;
  assert.ok(orbit.eye[0] > 3 && orbit.eye[1] < front.eye[1] && orbit.up[1] < -.99);
  scene.cameraControls.setView('forward');
  assert.ok(scene.update(state, 1 / 60).camera.eye[2] > 6);
});

test('vehicle families have different silhouettes, and enclosed cockpit mode does not draw an opaque exterior shell', () => {
  const geometries = vehicleStyles.map(style => makeVehicleGeometry(style.id, [.4, .4, .4]));
  const shapes = geometries.map(geometry => JSON.stringify(geometry.vertices.filter((_, i) => i % 10 < 3)));
  assert.equal(new Set(shapes).size, vehicleStyles.length, 'body variety must be geometry, not only paint colours');
  const height = style => Math.max(...geometries[vehicleStyles.findIndex(s => s.id === style)].vertices.filter((_, i) => i % 10 === 1));
  assert.ok(height('van') > height('coupe') + .7);
  const scene = new RaceScene({ mesh: geometry => geometry }, fixture());
  scene.setVehicleStyle('buggy');
  const buggy = scene.car;
  scene.setVehicleStyle('sedan');
  assert.notEqual(scene.car, buggy);
  const car = { x: 0, y: 12, z: 5, yaw: 0, pitch: 0, roll: 0, speed: 10, steer: 0, suspension: [.5, .5, .5, .5] };
  const frame = scene.update({ player: car, phase: 'racing', impact: 0, lapTime: 3 }, 1 / 60, 'cockpit');
  assert.ok(frame.draws.some(draw => draw.mesh === scene.cockpitBody));
  assert.equal(frame.draws.some(draw => draw.mesh === scene.car), false);
  assert.throws(() => scene.setVehicleStyle('unknown'), /Unknown vehicle body/);
});

test('default EV6 has real arch openings, a continuous rear-facing light bar and a clear cockpit cutaway', () => {
  const scene = new RaceScene({ mesh: geometry => geometry }, fixture());
  assert.equal(scene.vehicleStyle, 'ev6');
  assert.equal(scene.vehicleStyle, DEFAULT_VEHICLE_STYLE);
  for (const style of ['ev6', 'buggy', 'coupe', 'sedan', 'hatch', 'van', 'pickup'])
    assert.ok(vehicleStyles.some(choice => choice.id === style), `missing selectable ${style}`);

  const exterior = scene.car;
  for (const axle of [-1.22, 1.30])
    assert.equal(intercepts(exterior, [1.32, .06, axle], [-1, 0, 0], .44), false, 'fenders must open over the tyres');
  assert.ok(intercepts(exterior, [1.32, .06, 0], [-1, 0, 0], .44), 'the body between arches must still be solid');
  const ext = rows(exterior), rear = [];
  for (let i = 0; i < ext.length; i += 3) {
    const triangle = ext.slice(i, i + 3);
    if (triangle.every(v => v[9] === 4 && v[5] < -.25 && v[6] > 4 * v[7] && v[2] < -1.7))
      rear.push([Math.min(...triangle.map(v => v[0])), Math.max(...triangle.map(v => v[0]))]);
  }
  rear.sort((a, b) => a[0] - b[0]);
  assert.ok(rear.length && rear[0][0] < -.85, 'rear light must start at the outer fender');
  let end = rear[0][0];
  for (const [left, right] of rear) {
    assert.ok(left <= end + .001, 'rear lamps must join across the centre rather than remain two clusters');
    end = Math.max(end, right);
  }
  assert.ok(end > .85, 'rear light must reach the other fender');

  const car = { x: 0, y: 12, z: 5, yaw: 0, pitch: 0, roll: 0, speed: 10, steer: .25, suspension: [.2, .4, .6, .8] };
  const state = { player: car, phase: 'racing', impact: 0, lapTime: 3 };
  const cockpit = scene.update(state, 0, 'cockpit');
  assert.ok(cockpit.draws.some(draw => draw.mesh === scene.cockpitBody));
  assert.ok(cockpit.draws.every(draw => draw.mesh !== exterior), 'opaque EV body must remain outside cockpit draws');
  const instruments = rows(scene.cockpitBody).filter(v => v[9] === 4 && v[5] < -.5 && v[2] > .5);
  for (const [l, r] of [[-.27, .27], [.31, .68]])
    assert.ok(instruments.some(v => v[0] > l && v[0] < r), 'driver and console displays need forward-mounted instruments');
  const eye = sub(cockpit.camera.eye, [car.x, car.y, car.z]);
  for (const x of [-.35, 0, .35]) for (const y of [-.16, 0, .42])
    assert.equal(intercepts(scene.cockpitBody, eye, [x, y, 1]), false, 'road and sky must remain visible from the existing eye');

  const footprint = mesh => rows(mesh).map(v => v.slice(0, 3));
  assert.deepEqual(footprint(scene.playerWheel), footprint(scene.wheel), 'the new trim must not move any tyre vertices');
  const wheels = frame => frame.draws.filter(draw => draw.mesh === scene.playerWheel).map(draw => [...draw.model]);
  const evWheels = wheels(cockpit);
  scene.setVehicleStyle('buggy');
  assert.equal(evWheels.length, 4);
  assert.deepEqual(evWheels, wheels(scene.update(state, 0, 'cockpit')), 'steer and suspension must use the existing wheel rig');
});

test('named spatial courses draw distinct approach and edge cues outside canonical edges and leave the gap open', () => {
  const samples = [
    // distance, height, road width, road present
    [0, 6, 12], [80, 6, 12], [110, 6, 12], [120, 7, 12], [126, 12, 12], [134, 20, 12], [166, 6, 12],
    [220, 6, 12], [240, 9, 10], [258, 16, 6], [310, 16, 6], [338, 6, 12], [380, 6, 12],
    [404, 11, 12], [408, 11, 12, false], [423, 11, 12, false], [426, 11, 12], [465, 11, 12], [480, 6, 12],
  ];
  const forward = [.6, 0, .8], across = [.8 * Math.cos(.27), Math.sin(.27), -.6 * Math.cos(.27)];
  const up = cross(forward, across);
  const points = samples.map(([s, y, width, road = true]) =>
    ({ s, x: 120 + s * forward[0], y, z: -40 + s * forward[2], width, road, heading: 0, bank: 0 }));
  const edges = points.map(p => {
    const at = sign => Object.fromEntries(['x', 'y', 'z'].map((k, i) => [k, p[k] + sign * across[i] * p.width / 2]));
    return { left: at(-1), right: at(1) };
  });
  const track = { isSpatial: true, width: 12, length: 510, points, edges };
  const make = name => new RaceScene({ mesh: geometry => geometry }, { ...track, name });
  const park = make('Skyline Loop Park — authored Stunts-inspired challenge');
  const proving = make("Hard Drivin' Loop & Bridge Proving Ground — authored timed challenge");
  const canonical = make('Other spatial course');
  assert.equal(canonical.courseScenery, null);
  const car = { ...points[0], yaw: Math.atan2(forward[0], forward[2]), pitch: 0, roll: 0, speed: 13, steer: 0 };
  const state = { player: car, phase: 'racing', impact: 0 };

  const local = v => {
    const s = dot(sub(v, [120, 0, -40]), forward);
    const i = samples.findIndex(([distance]) => distance > s);
    const [a, b] = [samples[i - 1], samples[i]], t = (s - a[0]) / (b[0] - a[0]);
    const center = [120 + s * forward[0], a[1] + t * (b[1] - a[1]), -40 + s * forward[2]];
    return [s, dot(sub(v, center), across), (a[2] + t * (b[2] - a[2])) / 2, dot(sub(v, center), up)];
  };
  const layouts = [park, proving].map(scene => {
    assert.deepEqual(scene.road.vertices, canonical.road.vertices, 'scenery must not replace or reshape the road strip');
    assert.ok(scene.courseScenery, `${scene.track.name} is missing the mode-specific mesh`);
    for (const mode of ['chase', 'cockpit']) {
      const progress = 285 / track.length;
      const { draws } = scene.update({ ...state, trial: { success: null, nextCheckpointProgress: progress } }, 0, mode);
      assert.deepEqual(draws.filter(draw => draw.mesh === scene.courseScenery),
        [{ mesh: scene.courseScenery, shadow: false }], 'one batched world-space draw in both cameras');
      const gate = draws.find(draw => draw.mesh === scene.checkpointGate).model;
      assert.ok(dot(gate.slice(0, 3), across) > 5.99 && dot(gate.slice(8, 11), forward) > .999,
        'trial gate must track the banked cross-section and direction of travel');
    }

    const lights = [];
    for (const v of rows(scene.courseScenery)) {
      const [s, lateral, halfWidth, height] = local(v);
      assert.ok(Math.abs(lateral) - halfWidth > .12, 'cosmetic art may not protrude into the drivable cross-section');
      assert.ok(s < 404 || s > 426, 'no lamp, sign or fabricated decking may extend into the air gap');
      if (v[9] === 4) lights.push({ s, lateral, height, normal: v.slice(3, 6), color: v.slice(6, 9).join() });
    }
    const near = (l, r) => lights.filter(light => light.s > l && light.s < r);
    assert.ok(near(50, 86).some(v => v.height > 2 && dot(v.normal, forward) < -.95),
      'loop approach symbol must face the driven direction rather than world axes');
    const sides = marks => new Set(marks.map(mark => Math.sign(mark.lateral)));
    assert.equal(sides(near(258, 310)).size, 2, 'narrow bridge needs visible cues on both sides');
    const takeoff = near(402, 404), landing = near(426, 428);
    assert.equal(sides(takeoff).size, 2, 'edge lights must mark both sides of the actual launch lip');
    assert.equal(sides(landing).size, 2, 'landing lights must mark the far side of the actual gap');
    assert.notEqual(takeoff[0].color, landing[0].color, 'launch and landing must be visually distinguishable');
    return lights;
  });
  const loopSides = lights => new Set(lights.filter(v => v.s < 85 && v.height > 2).map(v => Math.sign(v.lateral)));
  assert.equal(loopSides(layouts[0]).size, 2, 'the park has paired loop signs');
  assert.equal(loopSides(layouts[1]).size, 1, 'the proving ground uses a single board beside survey blades');
});
