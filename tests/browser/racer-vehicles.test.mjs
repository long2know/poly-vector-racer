import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { RaceScene, vehicleStyles } from '../../src/StuntRacer.Browser/wwwroot/scene.js';
import { createRacerVehicles } from '../../src/StuntRacer.Browser/wwwroot/engine/racer-vehicles.js';
import { createDriveDetail } from '../../src/StuntRacer.Browser/wwwroot/engine/drive-detail.js';

const release = new URL('../../src/StuntRacer.Browser/wwwroot/engine/game-engine/outdoor.js', import.meta.url);
const GE = existsSync(release) ? await import(release) : null;
const staged = { skip: !GE && 'Run scripts/restore-game-engine.sh to stage the shared engine' };
const player = Object.freeze({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, steer: 0, speed: 19.45,
  suspension: [.5, .5, .5, .5], damage: .18, boost: .62, boosting: true });

function fixture(t, engine = GE) {
  const scene = new RaceScene({ mesh: geometry => geometry }, { name: 'Fixture', length: 200, width: 12,
    points: [[0, 0], [0, 60], [60, 0]].map(([x, z], i) =>
      ({ x, y: 0, z, s: i * 60, width: 12, heading: 0, bank: 0, road: true })) });
  const { studio } = GE.createStudio(true), root = studio.root;
  const vehicles = createRacerVehicles(engine, { studio, root, high: true });
  t.after(() => vehicles.dispose());
  function show(style, mode, car = player, dt = 0) {
    scene.setVehicleStyle(style);
    const frame = scene.update({ player: car, phase: 'racing', impact: 0, lapTime: 2,
      ghost: { enabled: true, car: player }, paceCar: player }, dt, mode);
    vehicles.update(frame.outdoor);
    root.updateMatrixWorld(true);
    return frame;
  }
  function intersections(origin, direction) {
    const ray = { origin: new GE.Vector3(...origin), direction: new GE.Vector3(...direction).normalize() };
    const hits = [];
    root.traverseVisible(node => {
      if (node.isMesh) node.raycast({ ray, near: .12, far: 10 }, hits);
    });
    return hits.sort((a, b) => a.distance - b.distance);
  }
  const firstHit = (origin, direction) => intersections(origin, direction)[0];
  return { vehicles, root, show, firstHit, intersections };
}

test('Outdoor replaces only the player draws and preserves the native articulated bases', staged, t => {
  const { vehicles, root, show } = fixture(t);
  const car = { ...player, yaw: 1.32, roll: -.54, pitch: .18, x: 45, y: 11, z: -30, steer: .65,
    suspension: [.8, .4, .2, .6] };
  const { draws, outdoor } = show('coupe', 'cockpit', car, .037);
  const { body, steering, wheels } = outdoor.vehicle;
  assert.deepEqual(draws.filter(d => vehicles.replaces(d)), [body, steering, ...wheels]);
  assert.equal(vehicles.replaces({ ...wheels[0] }), false, 'ghost and traffic can share mesh handles');
  const reflection = new GE.Matrix4().makeScale(1, 1, -1);
  const reflected = d => new GE.Matrix4().fromArray(d.model).premultiply(reflection).multiply(reflection);
  assert.deepEqual(root.getObjectByName('Racer / body pose').matrixWorld, reflected(body));
  assert.deepEqual(root.getObjectByName('Racer / steering pose').matrixWorld, reflected(steering));
  wheels.forEach((draw, i) => {
    const actual = root.getObjectByName(`Racer / wheel pose ${i}`).matrixWorld;
    assert.deepEqual(actual.elements.slice(0, 12), reflected(draw).elements.slice(0, 12), `wheel ${i} spin and steer`);
    const local = new GE.Matrix4().copy(reflected(body)).invert().multiply(actual);
    const tyreBottom = local.elements[13] - .377;
    assert.ok(Math.abs(tyreBottom + 1 - (car.suspension[i] - .5) * .24) < 1e-5, `wheel ${i} lost suspension travel`);
  });
  vehicles.update(null);
  assert.ok(draws.every(draw => !vehicles.replaces(draw)));
  assert.equal(vehicles.diagnostics().active, false);
});

test('a physical rival owns a cyan coupe and its five exact draws, never the player, ghost or their resources', staged, t => {
  const points = [-50, 50, 80].map((z, i) => ({ x: 0, z, y: 12, s: z + 50, width: 14, heading: 0, bank: 0, road: i !== 2 }));
  const edges = points.map(({ y, z }) => ({ left: { x: -7, y, z }, right: { x: 7, y, z } }));
  const scene = new RaceScene({ mesh: g => g }, { name: 'Skyway Sprint', width: 14, length: 245, points, edges });
  scene.setVehicleStyle('coupe');
  const { studio } = GE.createStudio(true), root = studio.root, options = { studio, root, high: true };
  const vehicles = createRacerVehicles(GE, options), detail = createDriveDetail(GE, options);
  t.after(() => { vehicles.dispose(); detail.dispose(); });
  const driver = { ...player, x: -3, y: 13, grounded: true, steer: .41 };
  const rival = { ...driver, x: 3, z: 14, yaw: .16, steer: -.5, speed: 23, suspension: [.9, .43, .24, .6] };
  function draw(paceCar, view) {
    const frame = scene.update({ player: driver, phase: 'racing', impact: 0, lapTime: 2, paceCar,
      ghost: { enabled: true, car: driver } }, 1 / 60, view);
    vehicles.update(frame.outdoor);
    detail.update(frame.outdoor);
    root.updateMatrixWorld(true);
    return frame;
  }
  const { outdoor, draws } = draw(rival, 'chase'), rig = outdoor.rival;
  assert.equal(rig.car, rival);
  assert.deepEqual(draws.filter(d => detail.replaces(d)), [rig.body, ...rig.wheels]);
  assert.ok(rig.wheels.every(w => !detail.replaces({ ...w }) && !vehicles.replaces(w)));
  const ghost = draws.filter(d => d.opacity === .4);
  assert.equal(ghost.length, 5);
  assert.ok(ghost.every(d => !vehicles.replaces(d) && !detail.replaces(d)));
  assert.equal(vehicles.diagnostics().replacedDraws, 6);
  assert.equal(detail.diagnostics().rival.replacedDraws, 5);
  assert.equal(detail.diagnostics().rival.contacts, 4);
  const other = root.getObjectByName('Racer / rival'), body = other.getObjectByName('Racer / rival body pose');
  const paint = body.getObjectByName('Racer / coupe / paint');
  const own = root.getObjectByName('Racer / player').getObjectByName('Racer / coupe / paint');
  assert.notEqual(paint.material, own.material);
  assert.ok(paint.material.color.b > paint.material.color.r && own.material.color.r > own.material.color.b);
  const reflect = new GE.Matrix4().makeScale(1, 1, -1);
  const model = d => new GE.Matrix4().fromArray(d.model).premultiply(reflect).multiply(reflect);
  assert.deepEqual(body.matrixWorld, model(rig.body));
  const wheel = i => other.getObjectByName(`Racer / rival wheel pose ${i}`);
  for (const [i, d] of rig.wheels.entries()) {
    assert.deepEqual(wheel(i).matrixWorld.elements.slice(0, 12), model(d).elements.slice(0, 12));
    assert.notDeepEqual(d.model.slice(0, 12), outdoor.vehicle.wheels[i].model.slice(0, 12));
    assert.ok(Math.abs(wheel(i).matrixWorld.elements[13] - 12.378) < .002);
  }
  const released = [];
  for (const item of [paint.material, paint.geometry, wheel(0).getObjectByName('Racer / wheel / trim').geometry, own.material])
    item.addEventListener('dispose', () => released.push(item));
  const next = draw({ ...rival, z: 17 }, 'cockpit');
  assert.equal(body.matrixWorld.elements[14], -17);
  assert.ok(!detail.replaces(rig.body) && detail.replaces(next.outdoor.rival.body));
  assert.equal(root.getObjectByName('Racer / rival'), other);
  draw(null, 'chase');
  assert.equal(other.visible, false);
  assert.equal(detail.replaces(next.outdoor.rival.body), false);
  assert.equal(detail.diagnostics().rival, null);
  detail.dispose();
  detail.dispose();
  assert.equal(new Set(released).size, 3);
  assert.ok(released.length === 3 && !released.includes(own.material));
  assert.equal(root.getObjectByName('Racer / rival'), undefined);
});

test('actual driver eye sees both entire dials and status rows through the wheel, with a clear windshield', staged, t => {
  const { vehicles, show, firstHit } = fixture(t);
  const { camera } = show('ev6', 'cockpit');
  const [x, y, z] = camera.eye, eye = [x, y, -z];
  for (const dx of [-.35, 0, .35]) for (const dy of [-.16, 0, .42])
    assert.equal(firstHit(eye, [dx, dy, -1])?.object.name, undefined, `windshield blocked at ${dx}, ${dy}`);
  for (const dx of [-.16, 0, .16, .45, .53, .72]) for (const dy of [-.067, 0, .067]) {
    const [height, depth] = dx > .3 ? [.502, .545] : [.526, .644];
    const hit = firstHit(eye, [dx, height + dy - y, z - depth - .34 * dy]);
    assert.match(hit?.object.name ?? '', /instruments$/, `gauge at ${dx}, ${dy} is hidden by ${hit?.object.name}`);
  }
  assert.deepEqual(vehicles.diagnostics().instruments, { kmh: 70, gear: 'D', reserve: 62, integrity: 82, boosting: true });
  show('coupe', 'cockpit', { ...player, speed: -4.1, damage: .35, boost: 0, boosting: false });
  assert.deepEqual(vehicles.diagnostics().instruments, { kmh: 15, gear: 'R', reserve: 0, integrity: 65, boosting: false });
});

test('the native steering draw carries the grips; the sleeves bend without opening at either wrist', staged, t => {
  const { root, show, firstHit } = fixture(t);
  const { camera } = show('coupe', 'cockpit');
  const [x, y, z] = camera.eye;
  const eye = [x, y, -z];
  assert.match(firstHit(eye, [-.45, -.53, -1]).object.name, /left glove$/);
  assert.match(firstHit(eye, [.5, -.67, -1]).object.name, /right glove$/);
  assert.match(firstHit(eye, [-.55, -.79, -1]).object.name, /left forearm$/);
  const rest = new Map();
  for (const steer of [0, 1, -1]) {
    show('ev6', 'cockpit', { ...player, steer });
    const wheel = root.getObjectByName('Racer / steering pose');
    assert.match(firstHit(eye, [0, -.414, -.994]).object.name, /instruments$/, 'digital speed must remain visible');
    for (const side of ['left', 'right']) {
      const hand = root.getObjectByName(`Racer / ${side} glove`), arm = root.getObjectByName(`Racer / ${side} forearm`);
      const local = wheel.matrixWorld.clone().invert().multiply(hand.matrixWorld);
      const grip = new GE.Vector3().fromBufferAttribute(hand.geometry.attributes.position, 0).applyMatrix4(local);
      if (!steer) rest.set(side, { grip, arm: arm.quaternion.clone() });
      else {
        assert.ok(grip.distanceTo(rest.get(side).grip) < 1e-6, `${side} glove slipped along the rim`);
        assert.ok(arm.quaternion.angleTo(rest.get(side).arm) > .1, `${side} arm turned rigidly with the wheel`);
      }
      GE.wheelHand.cuff.forEach((id, i) => {
        const a = new GE.Vector3().fromBufferAttribute(hand.geometry.attributes.position, id).applyMatrix4(hand.matrixWorld);
        const b = new GE.Vector3().fromBufferAttribute(arm.geometry.attributes.position, i).applyMatrix4(arm.matrixWorld);
        assert.ok(a.distanceTo(b) < 1e-5, `${side} cuff opened at ${steer} steer`);
      });
    }
  }
  show('ev6', 'chase');
  assert.equal(root.getObjectByName('Racer / driver'), undefined);
});

test('the three live mirror panes use upright UVs and share the reflected body pose with traffic culling', staged, t => {
  const kits = [], renders = [], camera = new GE.PerspectiveCamera();
  let viewPose, released = 0, fail = false;
  const engine = { ...GE, createOutdoorMirrors(high) {
    const kit = GE.createOutdoorMirrors(high);
    kits.push(kit);
    for (const m of [kit.left, kit.center, kit.right]) m.addEventListener('dispose', () => released++);
    return { ...kit,
      view: high ? matrix => { viewPose = matrix.clone(); return camera; } : undefined,
      render(renderer, scene, matrix, tick, frozen) {
        assert.equal(root.getObjectByName('Racer / player').visible, false, 'feedback into a live pane');
        renders.push({ renderer, scene, matrix: matrix.clone(), tick, frozen });
        if (fail) throw new Error('mirror render failed');
      },
    };
  } };
  const { root, show, vehicles, firstHit } = fixture(t, engine);
  const renderer = {}, scene = {};
  show('ev6', 'chase');
  assert.equal(vehicles.rearViews(), undefined);
  vehicles.renderMirrors(renderer, scene, 0, false);
  assert.equal(kits.length, 0);
  const { camera: eye } = show('ev6', 'cockpit');
  const [x, y, z] = eye.eye;
  let panesReleased = 0;
  for (const [key, dx, dy] of [['left', -1.19, -.29], ['center', .66, .35], ['right', 1.19, -.29]]) {
    const hit = offset => firstHit([x, y, -z], [dx + .065 * offset, dy + .026 * offset, -1]);
    const lower = hit(-1), upper = hit(1);
    assert.equal(lower.object.material, kits[0][key]);
    assert.equal(upper.object, lower.object);
    assert.ok(lower.uv.x < .5 && lower.uv.y < .5 && upper.uv.x > .5 && upper.uv.y > .5, `${key} UV orientation`);
    lower.object.geometry.addEventListener('dispose', () => panesReleased++);
  }
  const frame = show('coupe', 'cockpit', { ...player, x: 12, z: 31, yaw: 1.47, pitch: -.08, roll: .41 });
  const flip = new GE.Matrix4().makeScale(1, 1, -1);
  const matrix = new GE.Matrix4().fromArray(frame.outdoor.vehicle.body.model).premultiply(flip).multiply(flip);
  assert.deepEqual(vehicles.rearViews(), [camera]);
  assert.deepEqual(viewPose, matrix);
  vehicles.renderMirrors(renderer, scene, 1.25, true);
  assert.deepEqual(renders, [{ renderer, scene, matrix, tick: 75, frozen: true }]);
  fail = true;
  assert.throws(() => vehicles.renderMirrors(renderer, scene, 2, false), /mirror render failed/);
  assert.equal(root.getObjectByName('Racer / player').visible, true);
  vehicles.setQuality(false);
  show('coupe', 'cockpit');
  assert.equal(kits.length, 2);
  assert.equal(panesReleased, 3);
  assert.equal(released, 3);
  assert.equal(vehicles.rearViews(), undefined, 'culling should tolerate a kit without a rear frustum');
  vehicles.update(null);
  vehicles.renderMirrors(renderer, scene, 3, false);
  assert.equal(renders.length, 2);
  vehicles.dispose();
  vehicles.dispose();
  assert.equal(released, 6);
});

test('both coupe and EV6 rear lenses cover separate light guides and recessed, unlit reflector cells', staged, t => {
  const { show, intersections } = fixture(t);
  for (const [style, lightY, reflectorY] of [['coupe', -.038, -.04], ['ev6', .105, .142]]) {
    show(style, 'chase');
    for (const side of [-1, 1]) {
      const [cover, guide, bowl] = intersections([side * .65, lightY, 4], [0, 0, -1]);
      assert.ok(cover.object.material.transparent && cover.face.normal.z > 0, `${style} lens faces the wrong way`);
      assert.match(guide.object.name, /led$/);
      assert.match(bowl.object.name, /polish$/);
      assert.ok(cover.distance + .008 < guide.distance && guide.distance < bowl.distance, `${style} lamp lacks depth`);
      const [lens, reflector] = intersections([side * .54, reflectorY, 4], [0, 0, -1]);
      assert.equal(lens.object, cover.object);
      assert.equal(reflector.object, bowl.object, 'the entire lamp must not be emissive');
    }
  }
});

test('glazing faces out, wheels sit in real openings, and changing style reuses and releases meshes', staged, t => {
  const { vehicles, root, show, firstHit } = fixture(t);
  show('ev6', 'chase');
  for (const s of [-1, 1]) {
    const pane = firstHit([0, .4, s * 4], [0, 0, -s]);
    assert.match(pane?.object.name ?? '', /glass$/);
    assert.ok(pane.face.normal.z * s > 0, 'the front and rear windscreen must face opposite directions');
  }
  const side = z => firstHit([2, -.53, z], [-1, 0, 0]);
  assert.match(side(0).object.name, /paint$/);
  for (const z of [-1.3, 1.22]) {
    const hub = side(z);
    assert.match(hub.object.name, /wheel/);
    assert.ok(hub.point.x < 1.05, 'hub must stay inside the body envelope');
  }
  const paint = side(0).object.geometry;
  let released = 0;
  paint.addEventListener('dispose', () => released++);
  for (const { id } of vehicleStyles) {
    show(id, 'chase');
    assert.equal(vehicles.diagnostics().style, id);
  }
  show('pickup', 'chase');
  assert.ok(firstHit([0, 2, 1.25], [0, -1, 0]).point.y < 0, 'pickup bed must be open, not a painted deck');
  vehicles.setQuality(false);
  show('ev6', 'chase');
  assert.equal(side(0).object.geometry, paint);
  vehicles.dispose();
  vehicles.dispose();
  assert.equal(released, 1);
  assert.equal(root.children.length, 0);
});
