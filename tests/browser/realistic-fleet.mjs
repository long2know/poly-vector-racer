// STUNT_URL=http://127.0.0.1:5188/stunt-car-racer/ EVIDENCE_ROOT=artifacts/realistic-fleet/pass-1 \
//   EVIDENCE_VARIANT=realistic node tests/browser/realistic-fleet.mjs
// Run polygonal second in the same fresh root. Use baseline only on the pre-fleet
// build. EVIDENCE_BUNDLE verifies hosted bytes; EVIDENCE_SCENARIOS limits the routes.
// STUNT_REQUIRE_ORIGINAL_FLIGHT=1 makes Original mandatory in a full run;
// EVIDENCE_SCENARIOS=original runs just that route and also fails if unavailable.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const env = process.env, variant = env.EVIDENCE_VARIANT ?? 'realistic';
const base = new URL(env.STUNT_URL ?? 'http://127.0.0.1:5188/stunt-car-racer/');
assert.ok(['baseline', 'realistic', 'polygonal'].includes(variant));
assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(base.hostname) && base.protocol === 'http:' &&
  !base.search && !base.username && !base.password && base.pathname.endsWith('/'), 'Use a local test host');
const root = resolve(env.EVIDENCE_ROOT ?? 'artifacts/realistic-fleet');
const out = resolve(root, variant), baseline = variant === 'baseline', polygonal = variant === 'polygonal';
const style = polygonal ? 'polygonal' : 'realistic';
const viewport = { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const diag = 'stuntRacer.diagnostics()', state = 'stuntRacer.observe()';
const flags = ['--headless=new', '--ozone-platform=headless', '--enable-gpu', '--use-gl=angle', '--use-angle=vulkan',
  '--disable-background-networking', '--no-first-run', '--mute-audio', '--remote-debugging-pipe',
  ...(env.EVIDENCE_CHROME_NO_SANDBOX === '1' ? ['--no-sandbox'] : [])];
const report = { variant, viewport, flags, shots: {}, scenery: {}, skipped: [] };

// A private pipe avoids opening a debug port or attaching to an existing browser.
async function withChrome(run) {
  const dir = resolve('artifacts/realistic-fleet', `.chrome-${randomUUID().slice(0, 8)}`);
  await mkdir(dir, { recursive: true });
  const chrome = spawn(env.CHROME_BIN ?? '/usr/bin/google-chrome', [...flags, `--user-data-dir=${dir}/profile`],
    { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], env: { ...env, TMPDIR: dir } });
  const pending = new Map(), failures = [], loaded = new Set();
  let id = 0, buffer = '', log = '', sessionId;
  chrome.stderr.on('data', bytes => { log = (log + bytes).slice(-2500); });
  chrome.stdio[4].setEncoding('utf8').on('data', chunk => {
    buffer += chunk;
    for (let end; (end = buffer.indexOf('\0')) !== -1;) {
      const { id, result, error, method, params } = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (id) pending.get(id)?.(error, result);
      if (method === 'Runtime.exceptionThrown') failures.push(params.exceptionDetails.exception?.description);
      if (method === 'Network.responseReceived' && params.response.url.startsWith(base.href)) {
        const path = params.response.url.slice(base.href.length).split('?')[0];
        if (params.response.status >= 400) failures.push(`${params.response.status} ${path}`);
        if (params.response.status === 200) loaded.add(path);
      }
    }
  });
  chrome.on('error', error => { log += error.message; });
  const closed = new Promise(done => chrome.once('close', () => {
    for (const finish of pending.values()) finish({ message: `Chrome exited: ${log}` });
    done();
  }));
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const key = ++id;
    const finish = (error, result) => {
      pending.delete(key);
      clearTimeout(timer);
      if (error) reject(new Error(`${method}: ${error.message}`));
      else resolve(result);
    };
    const timer = setTimeout(() => finish({ message: 'timed out' }), 60000);
    pending.set(key, finish);
    chrome.stdio[3].write(JSON.stringify({ id: key, method, params, sessionId }) + '\0');
  });
  try {
    report.browser = (await call('Browser.getVersion')).product;
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
    ({ sessionId } = await call('Target.attachToTarget', { targetId, flatten: true }));
    await call('Page.enable');
    await call('Runtime.enable');
    await call('Network.enable');
    await call('Emulation.setDeviceMetricsOverride', viewport);
    // Hold the display timestamp still between inputs. Native RAF, WASM Frame(), GL submission
    // and asynchronous resource loading continue; this is visual evidence, not an FPS run.
    await call('Page.addScriptToEvaluateOnNewDocument', { source: `{
      const native = requestAnimationFrame;
      window.__fleetTime = 0;
      window.requestAnimationFrame = cb => native(() => cb(window.__fleetTime));
    }` });
    await call('Page.navigate', { url: base.href });
    await run(call);
    assert.deepEqual(failures, [], 'browser exceptions or failed asset loads');
    assert.ok(loaded.has('_framework/StuntRacer.Browser.wasm'), 'Racer WASM was not requested');
    assert.equal(loaded.has('engine/game-engine/outdoor.js'), !polygonal, 'only Realistic should load Outdoor');
    report.scripts = [...loaded].filter(path => path.endsWith('.js')).sort();
  } finally {
    chrome.kill('SIGTERM');
    await closed;
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function installProbe() {
  const { Graphics } = await import('./engine/graphics.js');
  const original = Graphics.prototype.render, errors = [];
  let graphics, draws, frame, camera, simulationSeconds;
  Graphics.prototype.render = function (...args) {
    const submitted = original.apply(this, args);
    const error = this.gl.getError();
    if (error !== this.gl.NO_ERROR) errors.push(error);
    if (submitted) {
      graphics = this;
      [draws, camera, , frame, simulationSeconds] = args;
    }
    return submitted;
  };

  // Measure the transformed tyre vertices against the rendered asphalt, not the body
  // origin or a nominal wheel radius. Ignore elevated paint, curb and centre-line groups.
  function contacts() {
    const { GE, world, meshes } = graphics.outdoor;
    const road = meshes.records.get(frame.road);
    const down = new GE.Vector3(0, -1, 0), point = new GE.Vector3();
    return frame.vehicle.wheels.map((_, i) => {
      const mount = world.getObjectByName(`Racer / wheel pose ${i}`);
      const origin = new GE.Vector3().setFromMatrixPosition(mount.matrixWorld), hits = [];
      // A regressed wheel hub can itself be below the deck.
      origin.y += 2;
      road.instances[0].solid.raycast({ ray: { origin, direction: down }, near: 0, far: 15 }, hits);
      const hit = hits.find(h => (road.materials[h.face.materialIndex] & 15) === 1);
      if (!hit) throw new Error(`No asphalt below wheel ${i}`);
      let gap = Infinity;
      const normal = hit.face.normal;
      if (normal.y < 0) normal.negate();
      mount.traverseVisible(node => {
        if (!node.isMesh) return;
        const vertices = node.geometry.attributes.position;
        for (let j = 0; j < vertices.count; j++) {
          point.fromBufferAttribute(vertices, j).applyMatrix4(node.matrixWorld);
          gap = Math.min(gap, point.sub(hit.point).dot(normal));
        }
      });
      if (!Number.isFinite(gap)) throw new Error(`No rendered tread for wheel ${i}`);
      return gap;
    });
  }

  function scenery(d) {
    const area = d.geographicDrive ?? d.geographicFlight ?? d.worldAtlas;
    if (!area) return null;
    return { tiles: area.visible, buildings: area.buildings, roadMeshes: area.roadMeshes, trees: area.trees,
      finest: area.finest, errors: area.errors, pending: area.pending ?? area.terrainPending,
      featurePending: area.featurePending, tileUploads: area.pendingTiles?.length, roadStyle: area.roadStyle,
      status: d.geographicDrive ? '' : document.getElementById('world-stream-status').textContent.trim() };
  }

  function serviceCars(actors) {
    const cars = actors.filter(actor => actor.kind === 'service-car');
    const slots = frame.flight.serviceCars ?? [], outdoor = graphics.outdoor;
    const placed = [];
    for (const car of cars) {
      const slot = slots.find(item => item.actor.id === car.id), draw = slot?.draw, m = draw?.model;
      if (!m || !draws.includes(draw) || !draw.mesh.count ||
          Math.hypot(m[12] - car.x, m[13] - car.y, m[14] - car.z) > .001)
        throw new Error(`Missing submitted apron draw for ${car.id}`);
      if (outdoor?.environment.replaces(draw)) placed.push(car);
    }
    const receipt = { actors: cars.length, slots: slots.length, replaced: placed.length };
    if (!outdoor) return receipt;
    const { GE, world, meshes, eye } = outdoor;
    const legacy = meshes.records.get(slots[0].draw.mesh);
    receipt.legacy = legacy?.instances.filter(instance => instance.solid.visible).length ?? 0;
    // Project actual paint-shell vertices, not the native boxes, aircraft or a nominal car size.
    const matrix = new GE.Matrix4(), point = new GE.Vector3();
    let widest = 0;
    world.getObjectByName('Flight / service cars')?.traverseVisible(mesh => {
      if (!mesh.isInstancedMesh || !mesh.instanceColor) return;
      const vertices = mesh.geometry.attributes.position;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        matrix.premultiply(mesh.matrixWorld);
        point.setFromMatrixPosition(matrix);
        if (!placed.some(car => Math.hypot(point.x - car.x, point.y - car.y, point.z + car.z) < 2)) continue;
        let left = 1, right = -1;
        for (let v = 0; v < vertices.count; v++) {
          point.fromBufferAttribute(vertices, v).applyMatrix4(matrix).project(eye);
          if (Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) > 1) continue;
          left = Math.min(left, point.x);
          right = Math.max(right, point.x);
        }
        widest = Math.max(widest, (right - left) * graphics.canvas.width / 2);
      }
    });
    return { ...receipt, widest };
  }

  window.__fleet = {
    async advance(count, milliseconds) {
      const deadline = performance.now() + 30000;
      for (let i = 0; i < count; i++) {
        const before = graphics?.submittedFrames;
        window.__fleetTime += milliseconds;
        do {
          await new Promise(requestAnimationFrame);
          if (performance.now() > deadline || stuntRacer.diagnostics().failed)
            throw new Error(document.getElementById('error-message').textContent || 'No fresh submission');
        } while (graphics?.submittedFrames === before);
      }
    },
    async settle(mapped) {
      // A first terrain tile is not a finished frame. Keep the pilot pose fixed
      // while the Atlas decoder and the bounded per-frame upload queue drain.
      const started = performance.now(), tick = stuntRacer.observe().tick;
      let last, stableSince = started;
      for (;;) {
        const now = performance.now(), d = stuntRacer.diagnostics(), s = scenery(d);
        if (d.failed || stuntRacer.observe().tick !== tick) throw new Error('Pose changed while settling scenery');
        const key = JSON.stringify(s);
        if (key !== last || d.worldAtlas?.renderWork.uploads) stableSince = now;
        last = key;
        const settled = !s.status && !s.pending && !s.featurePending && !s.tileUploads &&
          (!mapped || s.buildings > 1000 && s.roadMeshes > 0) && now - stableSince >= 1000;
        if (settled || now - started >= 45000)
          return { settled, tick, elapsedMs: Math.round(now - started), ...s };
        await new Promise(resolve => setTimeout(resolve, 80));
      }
    },
    ramp() {
      const { tick, time, player: p } = stuntRacer.observe();
      const points = frame.track.points;
      // The first Foundry straight is unbanked. Its canonical strip is piecewise
      // linear in Z, including the joints crossed by the nose and rear bumper.
      const grade = z => {
        const station = (z - points[0].z) / (points[1].z - points[0].z), i = Math.floor(station);
        const a = points[i], b = points[i + 1];
        if (a.bank || b.bank || a.x !== b.x) throw new Error('Expected the straight approach');
        return a.y + (b.y - a.y) * (station - i);
      };
      const axles = [1.3, -1.3].map(dz => p.y + dz * Math.sin(p.pitch) - grade(p.z + dz));
      const sample = { tick, time, axles, z: p.z, y: p.y, speed: p.speed, pitch: p.pitch,
        grounded: p.grounded, suspension: p.suspension };
      if (graphics.outdoor) {
        const { GE, world } = graphics.outdoor;
        const point = new GE.Vector3();
        let clearance = Infinity;
        world.getObjectByName('Racer / body pose').traverseVisible(node => {
          if (!node.isMesh) return;
          const vertices = node.geometry.attributes.position;
          for (let j = 0; j < vertices.count; j++) {
            point.fromBufferAttribute(vertices, j).applyMatrix4(node.matrixWorld);
            clearance = Math.min(clearance, point.y - grade(-point.z));
          }
        });
        if (!Number.isFinite(clearance)) throw new Error('Missing exterior geometry');
        const { contacts: count, bodyLift } = stuntRacer.diagnostics().outdoor.vehicle;
        Object.assign(sample, { clearance, gaps: contacts(), contacts: count, bodyLift });
      }
      return sample;
    },
    sample(ground) {
      const d = stuntRacer.diagnostics();
      const original = graphics.outdoor && frame?.flight?.original;
      const replaced = draw => draw && graphics.outdoor.environment.replaces(draw);
      const state = stuntRacer.observe();
      return { state, camera, simulationSeconds, errors,
        service: state.flight?.activity && state.flight.aircraft.onGround ? serviceCars(state.flight.activity.actors) : undefined,
        gaps: ground && graphics.outdoor ? contacts() : undefined,
        world: scenery(d),
        receipt: { backend: d.renderBackend, revision: d.engineRevision, calls: d.engineRenderCalls,
          draws: d.engineDrawCalls, meshes: d.engineMeshDrawCalls, triangles: d.engineTriangles,
          submitted: d.submittedFrames, completed: d.completedFrames, pending: d.pendingFrames,
          engineCamera: d.engineCamera, outdoor: d.outdoor, camera: d.camera,
          originalLayers: original ? { base: replaced(original.base), buildings: replaced(original.buildings),
            ground: replaced(original.ground) } : undefined,
          vehicle: d.flightCamera ? d.worldAircraft?.id ?? frame?.flight?.id ?? null : d.vehicleStyle,
          track: d.selectedTrack, quality: d.quality, style: d.visualStyle, step: d.compatibility.simulationStepSeconds } };
    },
  };
}

const profiles = [
  ['foundry', 'included:foundry', 'ev6'], ['meridian', 'experience:free-roam', 'coupe'],
  ['ridgeline', 'included:ridgeline', 'buggy'], ['skyway', 'included:skyway', 'sedan'],
  ['race', 'included:skyway', 'sedan'], ['checkpoint-run', 'included:skyway', 'sedan'],
  ['stunts', 'experience:stunts', 'buggy'], ['hard', 'experience:hard-driving', 'pickup'],
  ['reservoir', 'stunt:stunts-reservoir', 'hatch'], ['highline', 'stunt:hard-highline', 'ev6'],
  ['switchback', 'stunt:hard-switchback', 'van'], ['yard', 'experience:arcade-yard', 'van'],
  ['blitz', 'experience:city-blitz', 'sedan'], ['circuit', 'experience:city-circuit', 'hatch'],
  ['bay', 'flight:interceptor-bay'], ['training', 'flight:training'], ['duel', 'flight:duel'],
  ['seattle', 'experience:seattle-drive', 'ev6'], ['world', 'flight:world', 'f15', 'seattle'],
  ['atlas', 'flight:atlas', 'f14', 'base/seattle'], ['cruise', 'flight:world', 'sr71', 'cruise'],
  ['original', 'flight:amiga-interceptor'],
];

function verifyReceipt({ receipt: r, state: s, errors, gaps, camera, simulationSeconds, service }, name, track, vehicle) {
  const flight = track.startsWith('flight:');
  const kind = flight ? 'flight' : s.city ? 'meridian' : track === 'included:foundry' ? 'foundry' : 'drive';
  const local = baseline && (kind === 'flight' || kind === 'drive');
  assert.deepEqual(errors, [], `${name}: WebGL errors`);
  assert.equal(s.phase, 'racing', name);
  assert.equal(Boolean(s.flight), flight, name);
  assert.equal(r.track, track, name);
  if (vehicle) assert.equal(r.vehicle, vehicle, name);
  assert.equal(r.style, style, name);
  assert.equal(r.quality, 'high', name);
  assert.equal(r.backend, polygonal ? 'polygonal' : local ? 'local-realistic' : 'game-engine', name);
  assert.ok(r.completed > 0 && r.pending <= 2 && r.submitted === r.completed + r.pending, `${name}: GPU receipts`);
  assert.equal(simulationSeconds, s.tick * r.step, `${name}: not the live simulation time`);
  if (name === 'original-runway' || name === 'original-service-pass') {
    const pass = name === 'original-service-pass';
    assert.ok(s.flight.aircraft.onGround && s.flight.aircraft.gearDown && service, `${name}: not on the apron`);
    assert.equal(s.tick, pass ? 109 : 63, name);
    if (!pass) assert.deepEqual([s.time, s.flight.display.headingDegrees], [4.875, 28], name);
    assert.deepEqual([service.actors, service.slots], [5, 5], `${name}: missing apron traffic`);
    if (polygonal) assert.equal(service.replaced, 0, `${name}: Polygonal must keep the native cars`);
    else {
      const env = r.outdoor.environment;
      assert.ok(!env.servicePending && !env.serviceError && env.serviceCars > 0, `${name}: ${env.serviceError || 'missing service fleet'}`);
      assert.equal(service.replaced, env.serviceCars, `${name}: unmatched service replacements`);
      assert.equal(service.legacy + service.replaced, service.slots, `${name}: duplicated or dropped cars`);
      if (!pass) assert.equal(service.legacy, 0, `${name}: all five cars are in view, including the far end of the apron`);
      assert.ok(service.widest > (pass ? 100 : 8), `${name}: no visible Outdoor car body (${service.widest}px)`);
    }
  }
  if (polygonal || local) {
    assert.deepEqual([r.calls, r.revision, r.outdoor], [0, null, null]);
    return;
  }
  assert.equal(r.revision, report.engineRevision, name);
  assert.ok(r.calls > 0 && r.draws > 0 && (r.meshes > 0 || flight && r.outdoor.environmentReplacedDraws > 0) &&
    r.triangles > 0, `${name}: no engine scene work`);
  for (const axis of ['eye', 'target', 'up']) {
    const [x, y, z] = camera[axis];
    assert.deepEqual(r.engineCamera[axis], [x, y, -z || 0], `${name}: wrong engine ${axis}`);
  }
  assert.equal(r.engineCamera.far, camera.far ?? 2100, `${name}: clipped far plane`);
  assert.equal(r.engineCamera.fov, camera.fov * 180 / Math.PI, name);
  const environment = r.outdoor.environment;
  assert.equal(environment.kind, kind, name);
  assert.ok(environment.active, `${name}: missing ${kind} detail`);
  if (!baseline) {
    assert.equal(r.engineCamera.logarithmicDepth, Boolean(camera.logarithmicDepth), `${name}: depth mode`);
    assert.equal(r.engineCamera.mapRoads, Boolean(camera.mapRoads), `${name}: map palette`);
  }
  if (flight) {
    const aircraft = s.flight.aircraft;
    assert.ok(r.outdoor.environmentReplacedDraws > 0, `${name}: no replacement aircraft or cockpit`);
    assert.equal(environment.aircraftId, vehicle ?? 'f18', `${name}: wrong airframe`);
    assert.equal(environment.mode, aircraft.onGround && r.camera === 'chase' ? 'chase-ground' : r.camera);
    assert.equal(environment.targets, s.flight.training?.props.length ?? Number(Boolean(s.flight.duel)));
    if (track === 'flight:amiga-interceptor') {
      assert.equal(environment.original?.active, true, `${name}: Original scenery absent or in fallback`);
      const { terrain, structures } = environment.original;
      assert.ok(environment.airfields > 0, `${name}: no active Original airfields`);
      assert.ok(terrain?.parcels > 0 && terrain.shoreEdges > 0, `${name}: missing Original terrain or shoreline`);
      for (const feature of ['towers', 'bridgeSpans', 'carriers'])
        assert.ok(structures?.[feature] > 0, `${name}: missing Original ${feature}`);
      assert.deepEqual(r.originalLayers, { base: true, buildings: true, ground: false },
        `${name}: replace the base and scenery, not the native water, runway and paint`);
    }
    if (r.camera === 'cockpit') {
      assert.equal(environment.instruments.gear, aircraft.gearDown, name);
      assert.equal(environment.instruments.speedKnots, s.flight.display?.speedKnots ?? Math.round(aircraft.speed * 1.943844),
        `${name}: instrument speed must follow the aircraft`);
    } else assert.equal(environment.gear, aircraft.gearDown, `${name}: exterior gear`);
  } else {
    assert.ok(r.outdoor.vehicle.active && r.outdoor.vehicle.wheels === 4, `${name}: missing vehicle or wheels`);
    assert.equal(r.outdoor.vehicle.style, vehicle, name);
    assert.equal(r.outdoor.vehicle.mode, r.camera, name);
    assert.equal(r.outdoor.vehicleReplacedDraws, 6, `${name}: duplicate player geometry`);
    if (kind === 'drive') {
      assert.equal(environment.profile, s.stunt ? 'spatial' : s.arcade ? 'yard' : s.drive ? 'seattle' : 'circuit', name);
      assert.ok(environment.fixtures > 0, `${name}: missing world-specific fixtures`);
    }
    if (gaps && !baseline) {
      assert.equal(r.outdoor.vehicle.contacts, 4, `${name}: ungrounded wheels`);
      assert.ok(gaps.length === 4 && gaps.every(gap => Math.abs(gap) < .035),
        `${name}: tyres miss asphalt by ${gaps.join(', ')} m`);
    }
  }
}

async function exercise(call) {
  async function evaluate(expression) {
    const { result, exceptionDetails } = await call('Runtime.evaluate', {
      expression, userGesture: true, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(result.description ?? exceptionDetails.text);
    return result.value;
  }
  async function wait(expression) {
    const deadline = Date.now() + 65000;
    while (Date.now() < deadline) {
      if (await evaluate(`(() => {
        const error = document.querySelector('#error-panel:not([hidden])');
        if (error) throw new Error(error.textContent);
        return Boolean(${expression});
      })()`)) return;
      await sleep(80);
    }
    throw new Error(`Timeout: ${expression}; ${await evaluate('document.querySelector("#toast")?.textContent')}`);
  }
  const advance = (count = 1, ms = 0) => evaluate(`__fleet.advance(${count}, ${ms})`);
  const click = id => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
  const select = (id, value) => evaluate(`(() => {
    const select = document.getElementById(${JSON.stringify(id)});
    select.value = ${JSON.stringify(value)};
    if (!select.value || select.disabled) throw new Error("Unavailable " + select.id + ": " + ${JSON.stringify(value)});
    select.dispatchEvent(new Event('change', {bubbles: true}));
  })()`);
  const key = (code, down) => call('Input.dispatchKeyEvent', { code, type: down ? 'keyDown' : 'keyUp',
    key: code === 'Space' ? ' ' : code === 'Equal' ? '=' : code.match(/\d$/)?.[0] ?? code.slice(-1).toLowerCase() });
  const tap = async code => { await key(code, true); await key(code, false); await advance(); };
  async function orbit(dx, dy) {
    const mouse = (type, x, y, button, buttons) => call('Input.dispatchMouseEvent',
      { type, x, y, button, buttons, pointerType: 'mouse', clickCount: button === 'left' ? 1 : 0 });
    await mouse('mousePressed', 620, 300, 'left', 1);
    await mouse('mouseMoved', 620 + dx, 300 + dy, 'none', 1);
    assert.ok(await evaluate("document.getElementById('game').classList.contains('orbiting')"), 'Canvas drag was ignored');
    await mouse('mouseReleased', 620 + dx, 300 + dy, 'left', 0);
  }
  async function settle(label, mapped) {
    const area = report.scenery[label] = await evaluate(`__fleet.settle(${mapped})`);
    assert.ok(area.tiles > 0 && !area.errors, `${label}: failed to draw hosted terrain`);
    if (!area.settled) console.warn(`${label}: scenery not settled after 45s: ${JSON.stringify(area)}`);
  }
  const ready = `${diag}.ready && !${diag}.engineLoading && ${state}.phase === 'ready'`;
  await wait(`window.stuntRacer && ${ready}`);
  assert.equal(await evaluate('window.__fleetTime'), 0, 'capture clock installed before WASM boot');
  const initial = await evaluate(diag);
  assert.match(initial.renderer, /NVIDIA/i, 'This evidence requires a hardware NVIDIA renderer');
  assert.equal(initial.renderBackend, 'polygonal');
  assert.equal(initial.engineRenderCalls, 0);
  assert.equal(initial.runtime, '.NET 10 browser-WASM');
  assert.deepEqual(initial.resolution, { width: viewport.width, height: viewport.height });
  report.renderer = initial.renderer;
  await evaluate(`(${installProbe})()`);
  if (!polygonal) await select('graphics-style', style);
  await wait(`${ready} && ${diag}.visualStyle === '${style}'`);
  const filter = env.EVIDENCE_SCENARIOS?.split(',');
  const available = initial.trackChoices.filter(t => t.available).map(t => t.id);
  if (env.STUNT_REQUIRE_ORIGINAL_FLIGHT === '1') {
    assert.ok(!filter || filter.includes('original'), 'STUNT_REQUIRE_ORIGINAL_FLIGHT requires the original scenario');
    assert.ok(available.includes('flight:amiga-interceptor'), 'Original flight requires a configured external package');
  }
  for (const id of available.filter(id => id.startsWith('source:')))
    profiles.push([`reference-${profiles.length}`, id, 'ev6']);
  for (const id of available) assert.ok(profiles.some(([, track]) => track === id), `Untested track ${id}`);
  for (const name of filter ?? []) assert.ok(profiles.some(([id]) => name === id), `Unknown scenario ${name}`);
  for (const [name, track, vehicle, departure] of profiles) {
    if (filter && !filter.includes(name)) continue;
    if (!available.includes(track)) {
      assert.ok(!filter && ['seattle', 'world', 'atlas', 'cruise', 'original'].includes(name), `Missing ${track}`);
      report.skipped.push(track);
      continue;
    }
    const flight = track.startsWith('flight:'), proof = name === 'foundry' || name === 'meridian';
    console.log(`${variant}: ${name}`);
    if (await evaluate(`${diag}.selectedTrack !== ${JSON.stringify(track)}`)) {
      await select('track-select', track);
      await wait(`${ready} && ${diag}.selectedTrack === ${JSON.stringify(track)}`);
    }
    if (!flight) await select('vehicle-quick', vehicle);
    if (name === 'race' || name === 'checkpoint-run') {
      await select('game-mode', name);
      await wait(`${ready} && ${state}.${name === 'race' ? 'paceCar' : 'trial'}`);
    }
    if (departure) {
      const atlas = name === 'atlas';
      await select(atlas ? 'atlas-departure' : 'world-departure-menu', departure);
      await wait(`${ready} && ${diag}.${atlas ? 'worldAtlas.departure.id' : 'geographicFlight.destination'} === '${departure.split('/').at(-1)}'`);
      await select('world-aircraft-menu', vehicle);
      await wait(`${ready} && ${diag}.worldAircraft.id === '${vehicle}'`);
    }
    if (name === 'seattle') await wait(`${diag}.geographicDrive?.detailedGround && ${diag}.geographicDrive.roadMeshes > 0`);
    if (name === 'world') await wait(`${diag}.geographicFlight?.buildings > 1200 && ${diag}.geographicFlight.finest === 8`);
    if (name === 'atlas') await wait(`${diag}.worldAtlas?.renderedTiles > 0 && !${state}.terrainWaiting`);
    if (name === 'cruise') await wait(`${diag}.geographicFlight?.finest >= 6`);
    if (!polygonal && await evaluate(`Boolean(${state}.city)`)) {
      await wait(`${diag}.outdoor?.active && !${diag}.outdoor.fleetPending`);
      const { fleetError, figureError } = await evaluate(`${diag}.outdoor`);
      assert.ok(!fleetError && !figureError, `${name}: ${fleetError || figureError}`);
      // Blitz and Circuit can start with no cars in the current camera's near field.
      if (name === 'meridian') await wait(`${diag}.outdoor.automobiles > 0`);
    }
    await wait(`document.getElementById('toast').hidden && !document.getElementById('start-button').disabled`);
    await click(name === 'bay' || name === 'original' ? 'air-start-button' : 'start-button');
    await wait(`${state}.phase !== 'ready'`);
    await advance();
    for (let i = 0; i < 40 && await evaluate(`${state}.phase === 'countdown'`); i++) await advance(1, 100);
    const start = await evaluate(state);
    assert.equal(start.phase, 'racing', `${name} failed to launch at tick ${start.tick}`);
    if (!flight) await key('KeyW', true);
    if (start.stunt) await key('Space', true);
    await advance(name === 'seattle' ? 10 : 20, 100);
    const mapped = name === 'seattle' || name === 'world' ||
      name === 'atlas' && await evaluate(`${diag}.worldAtlas.packs.includes('puget-sound-osm')`);
    if (departure || name === 'seattle') await settle(name, mapped);

    async function shot(view, ground = false, origin = start) {
      const tag = `${name}-${view}`, file = `${tag}.png`;
      await advance(2);
      const sample = await evaluate(`__fleet.sample(${ground})`);
      const { state: current, ...detail } = sample, p = current.player;
      verifyReceipt(sample, tag, track, vehicle);
      if (tag === 'original-runway') {
        const car = state => state.flight.activity.actors.find(a => a.kind === 'service-car');
        assert.ok(Math.hypot(car(current).x - car(origin).x, car(current).z - car(origin).z) > 1,
          `${tag}: apron service traffic must move while the aircraft is parked`);
      } else assert.ok(current.tick > origin.tick && Math.hypot(p.x - origin.player.x, p.z - origin.player.z) > 1,
        `${tag}: the real WASM vehicle must move`);
      const png = Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64');
      assert.ok(png.length > 20000, `${tag}: empty capture`);
      await writeFile(resolve(out, file), png);
      const pose = [p.x, p.y, p.z, p.yaw, p.pitch, p.roll, p.speed];
      report.shots[tag] = { file, sha256: sha(png), stateHash: sha(JSON.stringify(current)), tick: current.tick,
        pose, grounded: p.grounded, lateralSlip: p.lateralSlip, ...detail };
      return report.shots[tag];
    }
    const chase = await shot('chase', proof);
    if (name === 'bay' || !baseline && (proof || name === 'hard' || name === 'yard')) {
      const [, , , yaw] = chase.pose;
      const bearing = ({ camera: { eye } }) => Math.atan2(eye[0] - chase.pose[0], eye[2] - chase.pose[2]) - yaw;
      assert.ok(Math.cos(bearing(chase)) < -.95, `${name}: chase must be behind the player`);
      if (flight) await tap('KeyV');
      await tap('Digit2');
      assert.ok(Math.cos(bearing(await shot('front'))) > .95, `${name}: aft snap must show the nose`);
      await tap('Numpad6');
      assert.ok(Math.sin(bearing(await shot('side', proof))) > .95, `${name}: right-side snap`);
      await tap('Digit4');
      // The Foundry light post crosses the right-side view at tick 600.
      const left = name === 'foundry' ? await shot('left', true) : await evaluate('__fleet.sample(false)');
      assert.ok(Math.sin(bearing(left)) < -.95, `${name}: left-side snap`);
      await tap('Digit5');
      await orbit(158, 45);
      const oblique = await shot('orbit', proof);
      assert.ok(Math.sin(bearing(oblique)) > .5 && Math.cos(bearing(oblique)) < -.15, `${name}: oblique drag camera`);
      assert.equal(oblique.stateHash, chase.stateHash, `${name}: the camera must not change gameplay`);
      await tap('Numpad5');
      assert.ok(Math.cos(bearing(await evaluate('__fleet.sample(false)'))) < -.95, `${name}: reset chase`);
      if (flight) await tap('KeyV');
    }
    await tap('KeyC');
    const cockpit = await shot('cockpit');
    assert.equal(cockpit.receipt.camera, 'cockpit');
    assert.equal(cockpit.stateHash, chase.stateHash, `${name}: camera switch affected gameplay`);
    assert.notDeepEqual(cockpit.camera.eye, chase.camera.eye);
    assert.notEqual(cockpit.sha256, chase.sha256);
    await tap('KeyC');

    if (name === 'original' && !baseline) {
      await click('garage-button');
      await wait(ready);
      await click('start-button');
      await wait(`${state}.phase === 'countdown'`);
      await advance();
      const runway = await evaluate(state);
      await advance(24 + 39, 125); // Countdown, then 4.875 s parked at heading 028.
      await wait(`document.getElementById('toast').hidden && !${diag}.outdoor?.environment.servicePending`);
      await shot('runway', false, runway);
      await tap('KeyV');
      await tap('Digit2');
      await key('KeyQ', true);
      await key('Equal', true);
      await advance(46, 125);
      await key('Equal', false);
      await key('KeyQ', false);
      await shot('service-pass', false, runway);
      await tap('Digit5');
      await tap('KeyV');
    }

    if (departure) {
      if (name === 'world') {
        // The US approach starts 3 km offshore. Fly in to the waterfront first.
        await advance(145, 100);
        await settle('waterfront', true);
      }
      await tap('KeyV');
      await orbit(name === 'atlas' ? -160 : -110, name === 'atlas' ? -119 : -97);
      const high = await shot('oblique');
      const { eye, target } = high.camera;
      assert.ok(eye[1] - target[1] > .8 * Math.hypot(eye[0] - target[0], eye[2] - target[2]),
        `${name}: the camera should look down at terrain`);
      if (mapped) {
        await click('world-road-button');
        const map = await shot('map');
        assert.ok(map.camera.mapRoads && map.world.roadMeshes > 0, `${name}: mapped roads are missing`);
        assert.equal(map.stateHash, high.stateHash);
        assert.deepEqual(map.camera.eye, eye, `${name}: the map palette changed the camera`);
        await click('world-road-button');
      }
      await tap('Digit5');
      await tap('KeyV');
    }
    if (name === 'foundry') {
      await advance(30, 100);
      const trace = report.foundry = [];
      let jump, landing;
      // The full-throttle return to the road is after 9 s, even though the crest is at 6.8 s.
      for (let tenth = 50; tenth <= 100; tenth++) {
        if (tenth > 50) await advance(1, 100);
        const frame = await evaluate('__fleet.ramp()');
        assert.equal(frame.tick, 360 + 12 * tenth, 'Fixed W run, including the real 3 s countdown');
        trace.push(frame);
        if (tenth === 62) {
          assert.ok(frame.grounded && frame.speed > 30, 'The 6.2 s regression is on the ramp, not in flight');
          const ramp = await shot('ramp', true);
          if (!baseline) {
            await tap('Digit6');
            assert.equal((await shot('ramp-side', true)).stateHash, ramp.stateHash);
            await tap('Digit5');
          }
        }
        if (!jump && !frame.grounded && frame.y > 31) jump = await shot('jump');
        if (jump && frame.grounded) {
          landing = await shot('landing', true);
          break;
        }
      }
      assert.ok(jump && landing && landing.pose[1] > 20, 'The real run must take off and return to the elevated road');
      if (!baseline) for (const f of trace) {
        assert.ok(Math.min(...f.axles) >= .68, `Physical axle buried at tick ${f.tick}: ${f.axles}`);
        if (polygonal) continue;
        assert.ok(f.clearance >= -.005 && Math.min(...f.gaps) >= -.01,
          `Rendered geometry below the deck at tick ${f.tick}: body ${f.clearance}, tyres ${f.gaps}`);
        if (!f.grounded) assert.equal(f.contacts, 0, `Jump pinned to the deck at tick ${f.tick}`);
      }
    }
    if (name === 'meridian') {
      await advance(14, 100);
      await key('KeyA', true);
      await advance(5, 50);
      await key('KeyS', true);
      await advance(4, 50);
      await key('KeyS', false);
      await advance(8, 50);
      const before = await evaluate(`${state}.player`);
      await advance(1, 25);
      const drift = await shot('drift', true);
      const [x, , z, yaw, , , speed] = drift.pose;
      const heading = (yaw + before.yaw) / 2;
      const sideways = ((x - before.x) * Math.cos(heading) - (z - before.z) * Math.sin(heading)) / .025;
      drift.measuredSlip = sideways;
      assert.ok(speed > 18 && drift.grounded && yaw < -.15, `High-speed left turn: ${JSON.stringify(drift.pose)}`);
      if (!baseline) {
        assert.ok(drift.lateralSlip > 2 && Math.abs(drift.lateralSlip - sideways) < .6,
          `Signed slip must match sideways travel: ${drift.lateralSlip} vs ${sideways} m/s`);
        if (!polygonal) {
          assert.equal(drift.receipt.outdoor.lateralSlip, drift.lateralSlip, 'Outdoor must consume actual C# slip');
          assert.ok(drift.receipt.outdoor.tyreMarks > 0, 'No tyre marks in a grounded slide');
        }
      }
      await key('KeyA', false);
      await key('KeyW', false);
      await key('KeyD', true);
      await advance(5, 50);
      await key('KeyD', false);
      await advance(12, 50);
      const caught = await shot('recovery');
      if (!baseline) assert.ok(Math.abs(caught.lateralSlip) < Math.abs(drift.lateralSlip) / 2 && caught.pose[6] > 10,
        `Countersteer must recover traction without stopping: ${drift.lateralSlip} to ${caught.lateralSlip}`);
    }
    if (name === 'stunts' || name === 'hard') {
      for (let i = 0; i < 120 && !await evaluate(`${state}.player.grounded && Math.cos(${state}.player.pitch) < -.95`); i++)
        await advance(1, 100);
      const inverted = await shot('inverted');
      assert.ok(inverted.grounded && Math.cos(inverted.pose[4]) < -.95 && inverted.camera.up[1] < -.9,
        `${name}: inside the actual loop, not a level replay`);
      await advance(28, 100);
      assert.equal(await evaluate(`${state}.stunt.loopsCompleted`), 1, `${name}: complete a supported loop`);
    }
    if (!flight && name !== 'meridian') await key('KeyW', false);
    if (start.stunt) await key('Space', false);
    await click('garage-button');
    await wait(ready);
    if (name === 'race' || name === 'checkpoint-run') await select('game-mode', 'time-attack');
    await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2));
  }
}

await mkdir(root, { recursive: true });
await mkdir(out);
const manifest = await (await fetch(new URL('engine/game-engine/outdoor.json', base))).json();
report.engineRevision = manifest.engineRevision;
assert.match(report.engineRevision, /^[a-f0-9]{40}$/);
report.hashes = {};
const paths = new Set(['main.js', 'scene.js', 'engine/graphics.js', 'engine/racer-outdoor.js', 'engine/game-engine/outdoor.js',
  '_framework/StuntRacer.Browser.wasm', '_framework/StuntRacer.Core.wasm']);
if (env.EVIDENCE_BUNDLE) for (const path of await readdir(env.EVIDENCE_BUNDLE, { recursive: true })) {
  if (path.endsWith('.js') || path.endsWith('.css') || path === 'index.html' || /StuntRacer.*\.wasm$/.test(path))
    paths.add(path.split(sep).join('/'));
}
for (const path of paths) {
  const response = await fetch(new URL(path, base), { redirect: 'error' });
  assert.equal(response.status, 200, path);
  report.hashes[path] = sha(Buffer.from(await response.arrayBuffer()));
  if (env.EVIDENCE_BUNDLE) assert.equal(report.hashes[path], sha(await readFile(resolve(env.EVIDENCE_BUNDLE, path))), path);
}
assert.equal(report.hashes['engine/game-engine/outdoor.js'], manifest.entrySha256);
try {
  await withChrome(exercise);
} catch (error) {
  await writeFile(resolve(out, 'failure.json'), JSON.stringify({ ...report, error: error.message }, null, 2));
  throw error;
}
if (polygonal) {
  const previous = JSON.parse(await readFile(resolve(root, 'realistic/report.json')));
  assert.ok(previous.completed);
  for (const field of ['renderer', 'viewport', 'browser', 'flags', 'hashes']) assert.deepEqual(report[field], previous[field]);
  if (!env.EVIDENCE_SCENARIOS) assert.deepEqual(Object.keys(report.shots), Object.keys(previous.shots), 'view inventory');
  for (const [name, shot] of Object.entries(report.shots)) {
    const reference = previous.shots[name];
    assert.equal(shot.stateHash, reference.stateHash, `${name}: unmatched gameplay`);
    assert.deepEqual(shot.camera, reference.camera, `${name}: unmatched camera`);
    assert.notEqual(shot.sha256, reference.sha256, `${name}: identical pixels`);
  }
}
report.completed = true;
await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2));
console.log(`${report.renderer}: ${Object.keys(report.shots).length} verified views, ${out}`);
