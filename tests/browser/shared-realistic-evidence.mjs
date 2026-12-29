// For the isolated builds and capture commands, see "Matched renderer evidence" in README.md.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const root = resolve(process.env.EVIDENCE_ROOT ?? 'artifacts/shared-realistic');
const legacyRevision = 'c8e4d923999a379c984e00014628a96e4227ae4f';
const viewport = { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false };
const fps = 30;
const profiles = {
  'foundry-chase': { camera: 'chase', vehicle: 'ev6', seconds: 15 },
  'foundry-cockpit': { camera: 'cockpit', vehicle: 'ev6', seconds: 15 },
  'meridian-chase': { camera: 'chase', vehicle: 'coupe', city: true, seconds: 24 },
};
const styles = { legacy: 'realistic', shared: 'realistic', polygonal: 'polygonal' };
const round = n => Number(n.toFixed(7));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = value => sha(JSON.stringify(value));
const local = path => relative(process.cwd(), path);
const writeJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n');
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const diag = 'stuntRacer.diagnostics()';
const observe = 'stuntRacer.observe()';
const args = process.env;
const label = args.EVIDENCE_VARIANT ?? 'legacy';
const pipeline = args.EVIDENCE_PIPELINE ?? 'all';
const visualGpuDrain = args.EVIDENCE_GPU_DRAIN === '1';
const base = new URL(args.STUNT_URL ?? 'http://127.0.0.1:5297/stunt-car-racer/');
const bundle = resolve(args.EVIDENCE_BUNDLE ??
  `${root}/builds/baseline-c8e4d923/src/StuntRacer.Browser/bin/Release/net10.0/browser-wasm/AppBundle`);
const scenarios = args.EVIDENCE_SCENARIOS?.split(',') ?? Object.keys(profiles);
const backend = args.EVIDENCE_SOFTWARE === '1' ? 'software' : 'rtx3070';
const chromeFlags = ['--headless=new', '--ozone-platform=headless', '--use-gl=angle',
  ...(backend === 'rtx3070' ? ['--enable-gpu', '--use-angle=vulkan'] :
    ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
  ...(args.EVIDENCE_CHROME_NO_SANDBOX === '1' ? ['--no-sandbox'] : [])];
const out = resolve(root, backend, label);
// An isolated comparison can replay another complete engine run instead of the original renderer.
const referenceDir = resolve(args.EVIDENCE_REFERENCE_DIR || `${root}/${backend}/legacy`);
if (args.EVIDENCE_REFERENCE_DIR) {
  assert.notEqual(root, resolve('artifacts/shared-realistic'), 'Set an isolated EVIDENCE_ROOT for an alternate reference');
  assert.ok(out !== referenceDir && resolve(root, backend, 'shared') !== referenceDir, 'Do not overwrite the reference run');
}
const assets = ['index.html', 'main.js', 'scene.js', 'city-scene.js', 'styles.css', 'engine/graphics.js',
  '_framework/dotnet.js', '_framework/dotnet.boot.js', '_framework/dotnet.native.wasm',
  '_framework/StuntRacer.Browser.wasm', '_framework/StuntRacer.Core.wasm'];

class Cdp {
  #id = 0;
  #pending = new Map();

  constructor(socket) {
    this.socket = socket;
    this.listeners = new Map();
    socket.addEventListener('message', event => {
      const { id, result, error, method, params } = JSON.parse(event.data);
      if (id) this.#pending.get(id)?.(error, result);
      else for (const listener of this.listeners.get(method) ?? []) listener(params);
    });
    socket.addEventListener('close', () => {
      for (const done of this.#pending.values()) done({ message: 'Chrome closed its debug socket' });
    });
  }

  call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.#id;
      const done = (error, result) => {
        clearTimeout(timeout);
        this.#pending.delete(id);
        if (error) reject(new Error(`${method}: ${error.message}`));
        else resolve(result);
      };
      const timeout = setTimeout(() => done({ message: 'timed out' }), 30000);
      this.#pending.set(id, done);
      try { this.socket.send(JSON.stringify({ id, method, params })); }
      catch (error) { done(error); }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
}

async function until(read, description, timeout = 30000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await sleep(75);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${description}`);
}

async function openBrowser(runtime) {
  const chrome = spawn(args.CHROME_BIN ?? '/usr/bin/google-chrome', [
    ...chromeFlags,
    '--enable-automation', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--mute-audio', '--remote-debugging-port=0',
    `--user-data-dir=${resolve(runtime, 'profile')}`, '--window-size=1280,720',
    '--force-device-scale-factor=1', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, TMPDIR: runtime } });
  let errors = '', socket, cdp;
  chrome.stderr.on('data', data => { errors = (errors + data).slice(-4000); });
  const exited = new Promise(resolve => {
    chrome.once('error', error => { errors += `\n${error.message}`; resolve(); });
    chrome.once('close', resolve);
  });
  async function close() {
    if (cdp && socket.readyState === WebSocket.OPEN) {
      await Promise.race([cdp.call('Browser.close').catch(() => {}), sleep(2000, undefined, { ref: false })]);
    }
    socket?.close();
    if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill('SIGTERM');
    await exited;
  }
  try {
    const port = await until(async () => {
      if (chrome.exitCode !== null || chrome.signalCode !== null || errors.includes('ENOENT'))
        throw new Error(`Chrome exited (${chrome.exitCode ?? chrome.signalCode})`);
      return readFile(resolve(runtime, 'profile/DevToolsActivePort'), 'utf8')
        .then(data => data.split('\n')[0], () => null);
    }, 'Chrome DevTools');
    const devtools = `http://127.0.0.1:${port}`;
    const version = await (await fetch(`${devtools}/json/version`)).json();
    const target = (await (await fetch(`${devtools}/json/list`)).json()).find(item => item.type === 'page');
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await Promise.race([once(socket, 'open'), once(socket, 'error').then(([error]) => { throw error; })]);
    cdp = new Cdp(socket);
    await cdp.call('Page.enable');
    await cdp.call('Network.enable');
    await cdp.call('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.call('Emulation.setDeviceMetricsOverride', viewport);
    return { cdp, close, version: version.Browser };
  } catch (error) {
    await close();
    throw new Error(`${error.message}\n${errors}`, { cause: error });
  }
}

async function provenance() {
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) && !base.search && base.pathname.endsWith('/'));
  assert.ok(['http:', 'https:'].includes(base.protocol) && !base.username && !base.password);
  const health = await (await fetch(new URL('/healthz', base))).json();
  assert.equal(health.baseUrl, base.pathname.slice(0, -1));
  // Fingerprint the selected build, not the checkout: earlier releases have different scene modules.
  const files = new Set(assets);
  if (label !== 'legacy') {
    for (const file of ['engine/racer-outdoor.js', 'engine/racer-outdoor-meshes.js', 'engine/city-outdoor.js',
      'engine/game-engine/outdoor.json', 'engine/game-engine/outdoor.js']) files.add(file);
  }
  for (const file of (await readdir(bundle, { recursive: true })).sort())
    if (file.endsWith('.js')) files.add(file.split(sep).join('/'));
  const hosted = Object.fromEntries(await Promise.all([...files].map(async name => {
    const bytes = await readFile(resolve(bundle, name));
    const response = await fetch(new URL(name, base), { redirect: 'error' });
    assert.equal(response.status, 200, `hosted ${name}`);
    assert.equal(sha(Buffer.from(await response.arrayBuffer())), sha(bytes), `hosted ${name} must match ${local(bundle)}`);
    if (label === 'legacy' && !name.startsWith('_framework/')) {
      const { stdout } = await exec('git', ['show', `${legacyRevision}:src/StuntRacer.Browser/wwwroot/${name}`],
        { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 });
      assert.equal(sha(stdout), sha(bytes), `legacy ${name} must be the actual committed bytes`);
    }
    return [name, { bytes: bytes.length, sha256: sha(bytes) }];
  })));
  const engine = label !== 'legacy' ? await readJson(resolve(bundle, 'engine/game-engine/outdoor.json')) : null;
  if (engine) {
    assert.match(engine.engineRevision, /^[a-f0-9]{40}$/);
    assert.equal(engine.entrySha256, hosted['engine/game-engine/outdoor.js'].sha256, 'served engine digest must match the staged manifest');
    if (args.EVIDENCE_ENGINE_REVISION) assert.equal(engine.engineRevision, args.EVIDENCE_ENGINE_REVISION);
  }
  return { revision: label === 'legacy' ? legacyRevision : args.EVIDENCE_RACER_REVISION ?? null,
    bundle: local(bundle), served: base.href, assets: hosted, ...(engine && { engine }) };
}

function scriptDigests(build, name, responses) {
  const hashes = {};
  for (const { path, status } of responses) {
    const script = path.split('?')[0];
    if (!script.endsWith('.js')) continue;
    assert.equal(status, 200, `${name}: loading ${script}`);
    assert.ok(Object.hasOwn(build.assets, script), `${name}: unverified script ${script}`);
    hashes[script] = build.assets[script].sha256;
  }
  checkScripts(build, label, name, hashes);
  return hashes;
}

function checkScripts(build, variant, name, hashes) {
  // Older completed references predate the vehicle layers and per-view script receipts.
  if (!hashes && !build.assets['engine/racer-vehicles.js']) return;
  assert.ok(hashes, `${name}: missing script digests`);
  const required = ['main.js', 'engine/graphics.js'];
  for (const script of Object.keys(build.assets)) {
    const common = script === 'engine/game-engine/outdoor.js' || script.startsWith('engine/racer-vehicle');
    const foundry = script.startsWith('engine/foundry-');
    const meridian = script === 'engine/city-outdoor.js' || script.startsWith('engine/meridian-');
    if (variant === 'shared' && (common || (profiles[name].city ? meridian : foundry))) required.push(script);
    if (variant === 'polygonal' && (common || foundry || meridian))
      assert.ok(!Object.hasOwn(hashes, script), `${name}: Polygonal loaded Realistic script ${script}`);
  }
  for (const script of required) assert.ok(Object.hasOwn(hashes, script), `${name}: browser did not load ${script}`);
  for (const [script, digest] of Object.entries(hashes))
    assert.equal(digest, build.assets[script]?.sha256, `${name}: script digest mismatch for ${script}`);
}

// All hooks below are capture-only. Time drives the existing RAF/WASM entry point; the pad drives
// the game's normal Input reader. No simulation, renderer state or physics snapshot is overwritten.
function installCaptureClock(drainGpu = false) {
  const nativeFrame = globalThis.requestAnimationFrame.bind(globalThis);
  const queue = new Map();
  let id = 0, scheduled = false, locked = false, stamp = 0;
  // Fence behind the game's own receipts without consuming them or firing another simulation callback.
  async function drain() {
    const gl = document.getElementById('game').getContext('webgl2');
    const fence = gl?.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) throw new Error(`Cannot create visual capture GPU fence at ${stamp} ms`);
    try {
      gl.flush();
      const deadline = performance.now() + 5000;
      while (performance.now() < deadline) {
        if (gl.isContextLost()) throw new Error(`WebGL context lost during visual capture at ${stamp} ms`);
        const status = gl.clientWaitSync(fence, 0, 0);
        if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) return;
        if (status !== gl.TIMEOUT_EXPIRED) throw new Error(`Visual capture GPU wait failed (${status}) at ${stamp} ms`);
        await new Promise(resolve => setTimeout(resolve, 1));
      }
      throw new Error(`Visual capture GPU fence timed out after 5 s at ${stamp} ms`);
    } finally { gl.deleteSync(fence); }
  }
  function deliver() {
    scheduled = false;
    const batch = [...queue.keys()];
    for (const key of batch) {
      const cb = queue.get(key);
      queue.delete(key);
      cb?.(stamp);
    }
  }
  globalThis.requestAnimationFrame = cb => {
    queue.set(++id, cb);
    if (!scheduled && !locked) {
      scheduled = true;
      nativeFrame(() => { if (!locked) deliver(); });
    }
    return id;
  };
  globalThis.cancelAnimationFrame = key => queue.delete(key);
  const pad = { index: 0, id: 'Evidence replay pad', connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) };
  Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] });
  globalThis.__evidenceClock = {
    lock() {
      locked = true;
      if (drainGpu) return drain();
    },
    step(ms, [steer, throttle, brake]) {
      pad.axes[0] = steer ? Math.sign(steer) * (.13 + .87 * Math.abs(steer)) : 0;
      pad.buttons[7] = { value: throttle, pressed: throttle > .5 };
      pad.buttons[6] = { value: brake, pressed: brake > .5 };
      return new Promise((resolve, reject) => nativeFrame(() => {
        try {
          stamp += ms;
          deliver();
          resolve(drainGpu ? drain() : undefined);
        } catch (error) { reject(error); }
      }));
    },
  };
}

function installReplayDriver(city) {
  let { points, length } = stuntRacer.track();
  if (city) {
    // Commerce Street northbound, pass the seeded traffic, then turn toward Lantern Park on Civic Boulevard.
    points = [{ x: -160, z: -410, heading: 0 }];
    for (let i = 0; i <= 12; i++) {
      const t = i * Math.PI / 24;
      points.push({ x: -185 + 25 * Math.cos(t), z: 55 + 25 * Math.sin(t), heading: -t });
    }
    points.push({ x: -590, z: 80, heading: -Math.PI / 2 });
    length = 0;
    points = points.map((point, i) => {
      if (i) length += Math.hypot(point.x - points[i - 1].x, point.z - points[i - 1].z);
      return { ...point, s: length };
    });
  }
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const angle = x => Math.atan2(Math.sin(x), Math.cos(x));
  function at(s) {
    s = city ? clamp(s, 0, length) : ((s % length) + length) % length;
    let lo = 0, hi = points.length - (city ? 2 : 1);
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (points[m].s <= s) lo = m;
      else hi = m - 1;
    }
    const a = points[lo], b = points[(lo + 1) % points.length];
    const t = (s - a.s) / ((lo + 1 === points.length ? length : b.s) - a.s);
    const heading = a.heading + angle(b.heading - a.heading) * t;
    // City starts in the traffic lane; stay within the wider street, away from same-lane traffic.
    const lane = city ? .3 : 0;
    return { x: a.x + (b.x - a.x) * t + lane * Math.cos(heading),
      z: a.z + (b.z - a.z) * t - lane * Math.sin(heading), heading };
  }
  globalThis.__evidenceInput = () => {
    const { phase, player: car } = stuntRacer.observe();
    if (phase !== 'racing') return [0, 0, 0];
    let nearest = Infinity, s = 0;
    for (let i = 0; i < points.length - Number(city); i++) {
      const a = points[i], b = points[(i + 1) % points.length], dx = b.x - a.x, dz = b.z - a.z;
      const t = clamp(((car.x - a.x) * dx + (car.z - a.z) * dz) / (dx * dx + dz * dz), 0, 1);
      const distance = (car.x - a.x - dx * t) ** 2 + (car.z - a.z - dz * t) ** 2;
      if (distance < nearest) {
        nearest = distance;
        s = a.s + ((i + 1 === points.length ? length : b.s) - a.s) * t;
      }
    }
    const speed = Math.abs(car.speed), look = 10 + speed * .4, target = at(s + look);
    const error = angle(Math.atan2(target.x - car.x, target.z - car.z) - car.yaw);
    const rate = 2 * Math.max(speed, 8) * Math.sin(error) / look;
    const t = clamp((speed - 10) / 16, 0, 1);
    const gain = car.grounded && car.speed > 0 && car.suspension.some(v => v > 0) ? 1 + .32 * (1 - t * t * (3 - 2 * t)) : 1;
    const scale = clamp(car.speed / 12, -1, 1) * (1.35 / (1 + speed / 13)) * gain;
    const turn = Math.abs(angle(at(s + 38).heading - at(s).heading)) > .06;
    const desired = city ? (turn ? 17 : 26) : (turn ? 20 : 29);
    return [Math.abs(scale) < .03 ? 0 : clamp(rate / scale, -1, 1),
      clamp((desired - car.speed) * .65, 0, 1), clamp((car.speed - desired - 1) * .35, 0, 1)];
  };
}

function engineIdentity(diagnostic) {
  const { renderer, renderBackend, engineRevision, engineRenderCalls, engineDrawCalls, engineTriangles, engineCamera, engineMeshDrawCalls,
    visualStyle, quality, resolution, camera, vehicleStyle, selectedTrack, track, cityWorld, outdoor } = diagnostic;
  assert.match(renderer, backend === 'rtx3070' ? /NVIDIA.*RTX 3070/i : /SwiftShader/i);
  assert.deepEqual(resolution, { width: viewport.width, height: viewport.height });
  assert.equal(visualStyle, styles[label]);
  if (label === 'shared') {
    assert.equal(renderBackend, 'game-engine', 'Realistic must not silently use a local renderer');
    assert.match(engineRevision, /^[a-f0-9]{40}$/i);
    if (args.EVIDENCE_ENGINE_REVISION) assert.equal(engineRevision, args.EVIDENCE_ENGINE_REVISION);
    assert.ok(engineRenderCalls > 0 && engineDrawCalls > 0 && engineMeshDrawCalls > 0 && engineTriangles > 0,
      'The native engine must report actual scene work');
  } else if (label === 'polygonal') {
    assert.equal(renderBackend, 'polygonal');
    assert.equal(engineRevision, null);
    assert.equal(engineRenderCalls, 0);
    assert.equal(outdoor, null);
  }

  return { renderer, renderBackend: renderBackend ?? 'legacy-realistic-webgl2', engineRevision: engineRevision ?? null,
    engineRenderCalls, engineDrawCalls, engineMeshDrawCalls, engineTriangles, engineCamera, visualStyle, quality, resolution, camera,
    vehicleStyle, selectedTrack, track, cityWorld, outdoor };
}

function outdoorEvidence(samples, requireTurn) {
  const frames = samples.map(s => s.outdoor);
  for (const [i, o] of frames.entries()) {
    assert.ok(o?.active && !o.fleetPending && !o.fleetError && !o.figureError,
      `Meridian shared actors failed at ${i}: ${JSON.stringify(o)}`);
    assert.ok(Number.isFinite(o.seconds) && Number.isFinite(o.lateralSlip), `missing fixed time or slip at ${i}`);
    // F3 may sample an earlier submitted frame while a newer simulation tick waits on the GPU.
    if (requireTurn) assert.equal(o.seconds, samples[i].tick / 120, `outdoor time at frame ${i}`);
  }
  const peaks = Object.fromEntries(['tyreMarks', 'tyreMist', 'debris', 'foliage', 'dressingBlocks', 'automobiles',
    'pedestrians', 'replacedDraws'].map(key => [key, Math.max(...frames.map(o => o[key]))]));
  const wind = new Set(frames.filter(o => o.foliageWind).map(o => JSON.stringify(o.foliageWind)));
  const reflectedSamples = frames.filter(o => o.reflectionActive).length;
  const peakSlip = Math.max(...frames.map(o => Math.abs(o.lateralSlip)));
  assert.ok(frames.at(-1).seconds > frames[0].seconds && wind.size > 1, 'shared wind must advance in simulation time');
  for (const key of ['debris', 'foliage', 'dressingBlocks', 'automobiles', 'replacedDraws'])
    assert.ok(peaks[key] > 0, `no shared Meridian ${key}: ${JSON.stringify(peaks)}`);
  if (requireTurn) {
    // The straight F3 route never reaches Lantern Park's pedestrian path.
    assert.ok(peaks.pedestrians > 0, 'no shared pedestrians near the park on the Meridian replay');
    assert.ok(reflectedSamples > 0, 'the High replay must activate a shared vehicle reflection');
    assert.ok(peakSlip > 0 && peaks.tyreMarks > 0, `the real Meridian turn must leave tyre marks: slip ${peakSlip}`);
  }
  return { peaks, peakSlip, reflectedSamples, distinctWindSamples: wind.size, fleetError: null, figureError: null };
}

function browserControls(cdp) {
  const evaluate = async (expression, userGesture = false) => {
    const result = await cdp.call('Runtime.evaluate', { expression, userGesture, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.result?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const wait = (expression, timeout) => until(() => evaluate(expression), expression, timeout);
  const click = id => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`, true);
  const select = (id, value) => evaluate(`(() => {
    const el = document.getElementById(${JSON.stringify(id)});
    el.value = ${JSON.stringify(value)};
    if (!el.value) throw new Error("Unknown option for " + el.id);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  async function key(code, down) {
    await cdp.call('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code,
      key: code === 'KeyW' ? 'w' : code, windowsVirtualKeyCode: code === 'KeyW' ? 87 : 114 });
  }
  return { evaluate, wait, click, select, key };
}

async function setup(cdp, profile, quality) {
  const { evaluate, wait, click, select, key } = browserControls(cdp);
  const loaded = new Promise(resolve => {
    // Each navigation reaches a new execution context before readiness is polled.
    const listeners = cdp.listeners.get('Page.loadEventFired') ?? [];
    const loadedOnce = () => { listeners.splice(listeners.indexOf(loadedOnce), 1); resolve(true); };
    cdp.listeners.set('Page.loadEventFired', listeners);
    listeners.push(loadedOnce);
  });
  const navigation = await cdp.call('Page.navigate', { url: base.href });
  assert.ok(!navigation.errorText, navigation.errorText);
  await Promise.race([loaded, sleep(30000, undefined, { ref: false }).then(() => assert.fail('No load event'))]);
  await wait('globalThis.stuntRacer?.diagnostics().ready', 60000);
  if (profile.city) {
    await select('session-mode', 'free-roam');
    await wait(`${diag}.ready && ${observe}.city?.mode === "free-roam"`, 30000);
  }
  await select('vehicle-quick', profile.vehicle);
  await select('graphics-quality', quality);
  await select('graphics-style', styles[label]);
  await wait(`${diag}.ready && !${diag}.failed && ${diag}.visualStyle === ${JSON.stringify(styles[label])}
    && ${diag}.completedFrames > 0 ${label === 'shared' ? `&& ${diag}.engineRenderCalls > 0` : ''}`, 60000);
  if (label === 'shared' && profile.city)
    await wait(`${diag}.outdoor?.active && !${diag}.outdoor.fleetPending && ${diag}.outdoor.automobiles > 0`);
  if (profile.camera === 'cockpit') await click('camera-button');
  await wait(`${diag}.camera === ${JSON.stringify(profile.camera)}`);
  const d = await evaluate(diag);
  assert.equal(d.quality, quality);
  assert.equal(d.vehicleStyle, profile.vehicle);
  if (profile.city) {
    assert.equal(d.track.name, 'Downtown / Quayside Circuit');
    assert.match(await evaluate('stuntRacer.world().name'), /^Meridian\b/i);
  } else assert.match(d.track.name, /Foundry Heights/i);
  assert.deepEqual(await evaluate('[innerWidth, innerHeight, devicePixelRatio, document.visibilityState]'),
    [viewport.width, viewport.height, viewport.deviceScaleFactor, 'visible']);
  engineIdentity(d);
  return { evaluate, wait, click, key };
}

async function screenshot(cdp, format) {
  const { data } = await cdp.call('Page.captureScreenshot', {
    format, fromSurface: true, ...(format === 'jpeg' ? { quality: 88 } : {}),
  });
  return Buffer.from(data, 'base64');
}

async function probe(file) {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height,avg_frame_rate,nb_read_frames,duration', '-of', 'json', file]);
  return JSON.parse(stdout).streams[0];
}

function encoder(file) {
  const child = spawn('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe',
    '-framerate', String(fps), '-vcodec', 'mjpeg', '-i', 'pipe:0', '-an', '-c:v', 'libx264',
    '-preset', 'veryfast', '-threads', '3', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file],
  { stdio: ['pipe', 'ignore', 'pipe'] });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  child.stdin.on('error', error => { errors += error.message; });
  const done = once(child, 'close').then(([code]) => ({ code, errors }), error => ({ code: -1, errors: error.message }));
  return {
    async frame(bytes) {
      assert.ok(child.stdin.writable, errors);
      await new Promise((resolve, reject) => child.stdin.write(bytes, error => error ? reject(error) : resolve()));
    },
    async close() {
      child.stdin.end();
      const result = await done;
      assert.equal(result.code, 0, `ffmpeg: ${result.errors}`);
      return probe(file);
    },
    async abort() { child.kill('SIGTERM'); await done; },
  };
}

const sampleFrame = `(() => {
  const s = ${observe}, { player: p, city } = s, d = ${diag};
  const traffic = city?.traffic.map(({ id, car }) => [id, car.x, car.y, car.z, car.yaw, car.speed]) ?? [];
  return { state:s, phase:s.phase, tick:s.tick, time:s.time,
    pose:[p.x,p.y,p.z,p.yaw,p.pitch,p.roll,p.speed,p.grounded,p.damage],
    traffic, camera:globalThis.__evidenceCamera,
    submitted:d.submittedFrames, native:d.engineRenderCalls ?? 0, engineCamera:d.engineCamera, outdoor:d.outdoor };
})()`;

function assertEngineCamera(camera, engine, city) {
  for (const key of ['eye', 'target', 'up']) {
    const [x, y, z] = camera[key];
    assert.deepEqual(engine[key], [x, y, -z || 0], `rendered ${key} reflection`);
  }
  assert.equal(engine.fov, camera.fov * 180 / Math.PI);
  assert.equal(engine.far, city ? 6000 : 2100);
  assert.equal(engine.near, .12);
  assert.equal(engine.aspect, viewport.width / viewport.height);
}

function landmarks(frame, first, trafficHistory, index, city) {
  const [x, y, z, yaw, , , speed, grounded] = frame.pose;
  const events = [];
  if (index === 60) events.push('vehicle-detail');
  if (!city && !grounded && y > 30) events.push('jump');
  if (Math.abs(Math.atan2(Math.sin(yaw - first.pose[3]), Math.cos(yaw - first.pose[3]))) > .38 && speed > 8)
    events.push('turn');
  for (const [id, tx, ty, tz] of frame.traffic) {
    const dx = tx - x, dz = tz - z;
    const front = dx * Math.sin(yaw) + dz * Math.cos(yaw);
    const side = dx * Math.cos(yaw) - dz * Math.sin(yaw);
    if (Math.abs(ty - y) > 4 || Math.abs(side) > 11 || Math.abs(front) > 30) continue;
    if (front > 6 && frame.traffic.length && index > 25) {
      trafficHistory.set(id, { index, front, side });
      if (front < 22) events.push('traffic-ahead');
    }
    const prior = trafficHistory.get(id);
    if (prior && index - prior.index < fps * 4 && front < -4 && speed > 8) {
      frame.pass = { id, before: prior, after: { index, front, side } };
      events.push('traffic-pass');
    }
  }
  return events;
}

async function capture(cdp, name, profile) {
  const { evaluate, click } = await setup(cdp, profile, 'high');
  const path = resolve(out, name);
  await mkdir(path, { recursive: true });
  const file = resolve(path, 'drive.mp4');
  const referencePath = resolve(referenceDir, name, 'frames.json');
  const reference = label === 'legacy' ? null : await readJson(referencePath);
  if (reference) {
    assert.deepEqual(reference.profile, profile);
    assert.equal(reference.frames.length, fps * profile.seconds);
    assert.equal(reference.fps, fps);
  }
  const scout = pipeline === 'scout';
  await evaluate(`(async () => {
    const { Graphics } = await import(${JSON.stringify(new URL('engine/graphics.js', base).href)});
    const render = Graphics.prototype.render;
    Graphics.prototype.render = function(...args) {
      const submitted = render.apply(this, args);
      if (submitted) {
        const { eye, target, up, fov } = args[1];
        globalThis.__evidenceCamera = { eye:[...eye],target:[...target],up:[...up],fov };
      }
      return submitted;
    };
    (${installReplayDriver})(${Boolean(profile.city)});
    await globalThis.__evidenceClock.lock();
  })()`);
  await click('start-button');
  const step = input => `__evidenceClock.step(${1000 / fps}, ${JSON.stringify(input)})`;
  let first;
  for (let i = 0; i < 5 * fps; i++) {
    await evaluate(step([0, 0, 0]));
    first = await evaluate(sampleFrame);
    if (first.phase === 'racing') break;
  }
  assert.equal(first.phase, 'racing', 'virtual clock must advance the actual countdown');
  const frames = [], stills = {}, seen = new Set(), trafficHistory = new Map(), submissions = new Set();
  const video = scout ? null : encoder(file);
  const before = await evaluate(diag);
  try {
    for (let i = 0; i < fps * profile.seconds; i++) {
      const input = reference ? reference.frames[i].input : await evaluate('__evidenceInput()');
      const frame = await evaluate(`(async () => { await ${step(input)}; return ${sampleFrame}; })()`);
      assert.equal(frame.phase, 'racing', `${name} frame ${i}`);
      assert.equal(frame.tick, first.tick + (i + 1) * 120 / fps, `${name}:${i} fixed-step clock`);
      assert.ok(frame.camera?.eye?.every(Number.isFinite), `missing actual submitted camera at ${name}:${i}`);
      const events = landmarks(frame, first, trafficHistory, i, profile.city);
      const retained = { input, tick: frame.tick, time: round(frame.time), pose: frame.pose,
        camera: frame.camera, submitted: frame.submitted, stateHash: hash(frame.state), ...(frame.pass && { pass: frame.pass }) };
      if (label === 'shared') {
        assertEngineCamera(frame.camera, frame.engineCamera, profile.city);
        assert.equal(frame.native - before.engineRenderCalls, frame.submitted - before.submittedFrames,
          `every submitted replay frame must call the shared engine at ${name}:${i}`);
        retained.nativeEngineCalls = frame.native;
        retained.engineCamera = frame.engineCamera;
        if (profile.city) retained.outdoor = frame.outdoor;
      }
      if (reference) {
        assert.equal(retained.stateHash, reference.frames[i].stateHash, `${name}:${i} authoritative state changed`);
        assert.deepEqual(retained.camera, reference.frames[i].camera, `${name}:${i} submitted camera changed`);
      }
      if (video) {
        assert.equal(frame.submitted, before.submittedFrames + i + 1, `${name}:${i} stale video frame`);
        submissions.add(frame.submitted);
        const jpeg = await screenshot(cdp, 'jpeg');
        seen.add(sha(jpeg));
        await video.frame(jpeg);
      }
      for (const tag of events) {
        if (stills[tag]) continue;
        if (reference) assert.equal(i, reference.stills[tag]?.frame, `${name} ${tag} changed frame`);
        const png = resolve(path, `${tag}.png`);
        stills[tag] = { frame: i, tick: frame.tick, pose: frame.pose, camera: frame.camera,
          ...(tag === 'traffic-pass' && { pass: frame.pass }), ...(!scout && { file: local(png) }) };
        if (!scout) {
          const image = await screenshot(cdp, 'png');
          stills[tag].sha256 = sha(image);
          await writeFile(png, image);
        }
      }
      frames.push(retained);
      if ((i + 1) % (fps * 5) === 0) console.log(`${label} ${name}: ${i + 1}/${fps * profile.seconds}`);
    }
    const verified = video ? await video.close() : null;
    if (verified) {
      assert.deepEqual([verified.width, verified.height, verified.avg_frame_rate, Number(verified.nb_read_frames)],
        [viewport.width, viewport.height, `${fps}/1`, frames.length]);
      assert.ok(Math.abs(Number(verified.duration) - frames.length / fps) < .005);
      assert.ok(seen.size === frames.length && submissions.size === frames.length,
        `${name} did not present distinct frames: ${seen.size} image hashes, ${submissions.size} submissions`);
    }
    const after = await evaluate(diag);
    assert.ok(after.completedFrames > before.completedFrames, 'actual GPU receipts must advance');
    const identity = engineIdentity(after);
    if (label === 'shared') assert.ok(after.engineRenderCalls > before.engineRenderCalls);
    if (profile.city && label === 'shared') identity.outdoorEvidence = outdoorEvidence(frames, true);
    if (reference) assert.deepEqual(Object.keys(stills).sort(), Object.keys(reference.stills).sort(), `${name} matched landmarks`);
    const inputHash = hash(frames.map(frame => frame.input));
    const stateHash = hash(frames.map(frame => frame.stateHash));
    const cameraHash = hash(frames.map(frame => frame.camera));
    const match = reference && {
      inputs: inputHash === reference.inputHash, authoritativeState: stateHash === reference.stateHash,
      camera: cameraHash === reference.cameraHash,
    };
    const report = { name, profile, fps, viewport, inputHash, stateHash, cameraHash, match, identity,
      uniqueImages: seen.size, actualSubmissions: submissions.size, stills, frames };
    await writeJson(resolve(path, scout ? 'scout.json' : 'frames.json'), report);
    if (!scout) {
      assert.ok(!match || Object.values(match).every(Boolean), `${name} is not an exact replay: ${JSON.stringify(match)}`);
      for (const cue of profile.city ? ['vehicle-detail', 'turn', 'traffic-ahead', 'traffic-pass'] : ['vehicle-detail', 'jump', 'turn'])
        assert.ok(stills[cue], `${name} did not exercise ${cue}; see ${local(path)}/frames.json`);
    }
    return { name, profile, inputHash, stateHash, cameraHash, match, identity, stills, gpuDrain: visualGpuDrain,
      uniqueImages: seen.size, actualSubmissions: submissions.size,
      ...(!scout && { frameJson: local(resolve(path, 'frames.json')), frameSha256: hash(report), video: local(file),
        videoSha256: sha(await readFile(file)), ffprobe: verified }) };
  } catch (error) {
    if (video) await video.abort();
    throw error;
  }
}

const measureSeconds = 8, warmupSeconds = 3;
async function timing(cdp, name, profile, quality) {
  const { evaluate, wait, click, key } = await setup(cdp, profile, quality);
  await evaluate('document.getElementById("game").focus()');
  await key('F3', true);
  await key('F3', false);
  await wait('!document.getElementById("stats").hidden');
  await click('start-button');
  await wait(`${observe}.phase === "racing"`, 15000);
  await key('KeyW', true);
  try {
    // Native RAF, trusted public input, and the same F3/diagnostics counters. No clock, pad,
    // graphics hooks, screenshot readbacks, screencast, capture stream or encoder here.
    const samples = await evaluate(`(async () => {
      const snapshot = () => {
        const d = ${diag}, { tick, time, phase, player } = ${observe};
        return { wall:performance.now(), tick, time, phase, pose:[player.x,player.y,player.z,player.speed],
          completed:d.completedFrames, submitted:d.submittedFrames, skipped:d.skippedFrames,
          pending:d.pendingFrames, fps:d.completedFramesPerSecond, gpu:d.gpuMilliseconds,
          cpu:d.mainThreadMilliseconds, draw:d.submissionMilliseconds, simulation:d.simulationMilliseconds,
          skippedRate:d.skippedRate, callbackRate:d.callbackRate, nativeCalls:d.engineRenderCalls ?? null,
          outdoor:d.outdoor, f3:document.getElementById("stats").textContent.trim() };
      };
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      await wait(${warmupSeconds * 1000});
      const samples = [snapshot()];
      for (let i = 0; i < ${measureSeconds}; i++) { await wait(1000); samples.push(snapshot()); }
      return samples;
    })()`);
    const a = samples[0], b = samples.at(-1), seconds = (b.wall - a.wall) / 1000;
    assert.ok(samples.every(s => s.phase === 'racing' && s.f3.includes('GPU-completed')), `not a live F3 window: ${name}`);
    assert.ok(samples.every(s => s.pending >= 0 && s.pending <= 2 && s.submitted === s.completed + s.pending),
      `${name} GPU receipts must account for each submitted frame and respect the two-frame limit`);
    assert.ok(b.tick > a.tick && b.completed > a.completed && Math.hypot(b.pose[0] - a.pose[0], b.pose[2] - a.pose[2]) > 8,
      `${name} must advance actual driving and GPU receipts`);
    const identity = engineIdentity(await evaluate(diag));
    if (profile.city && label === 'shared') {
      identity.outdoorEvidence = outdoorEvidence(samples, false);
      if (quality === 'balanced') assert.equal(identity.outdoorEvidence.reflectedSamples, 0);
    }
    assert.equal(identity.quality, quality);
    assert.equal(identity.camera, profile.camera);
    if (label === 'shared') assert.equal(b.nativeCalls - a.nativeCalls, b.submitted - a.submitted,
      'All timed submissions must be made by the engine');
    const valid = key => samples.slice(1).map(s => s[key]).filter(Number.isFinite);
    const median = key => {
      const sorted = valid(key).sort((x, y) => x - y);
      const mid = sorted.length >> 1;
      return sorted.length ? round((sorted[mid] + sorted[sorted.length - 1 - mid]) * .5) : null;
    };
    const input = { key: 'KeyW', warmupSeconds, measureSeconds, camera: profile.camera, vehicle: profile.vehicle };
    const result = { name, quality, input, inputHash: hash(input), identity, seconds: round(seconds),
      completed: b.completed - a.completed, submitted: b.submitted - a.submitted, skips: b.skipped - a.skipped,
      nativeCalls: b.nativeCalls == null ? null : b.nativeCalls - a.nativeCalls,
      completionRatio: round((b.completed - a.completed) / (b.submitted - a.submitted)),
      completedFPS: round((b.completed - a.completed) / seconds), pendingMaxSampled: Math.max(...samples.map(s => s.pending)),
      gpuMs: median('gpu'), mainThreadMs: median('cpu'), drawMs: median('draw'), simulationMs: median('simulation'),
      samples };
    console.log(`${label} ${name} ${quality}: ${result.completedFPS.toFixed(2)} completed FPS, ${result.gpuMs} ms GPU, ${result.skips} skips`);
    return result;
  } finally { await key('KeyW', false); }
}

async function verifyVariant(variant, directory = resolve(root, backend, variant)) {
  const report = await readJson(resolve(directory, 'report.json'));
  assert.ok(report.completed && report.variant === variant && report.hardware === backend, `incomplete ${variant} report`);
  assert.deepEqual(report.viewport, viewport);
  for (const name of scenarios) {
    const view = report.visual.find(v => v.name === name);
    assert.ok(view?.videoSha256 && view.frameSha256, `missing ${variant} ${name} capture digests; recapture this view`);
    checkScripts(report.build, variant, name, view.scriptSha256);
    assert.equal(sha(await readFile(view.video)), view.videoSha256, view.video);
    const trace = await readJson(view.frameJson);
    assert.equal(hash(trace), view.frameSha256, view.frameJson);
    assert.deepEqual(trace.profile, profiles[name]);
    assert.equal(trace.fps, fps);
    assert.equal(trace.frames.length, fps * profiles[name].seconds);
    assert.equal(trace.frames.length, trace.actualSubmissions);
    assert.equal(trace.frames.length, trace.uniqueImages);
    assert.equal(Number(view.ffprobe.nb_read_frames), trace.frames.length);
    assert.equal(view.ffprobe.avg_frame_rate, `${fps}/1`);
    assert.deepEqual(view.stills, trace.stills);
    for (const { file, sha256 } of Object.values(view.stills))
      assert.equal(sha(await readFile(file)), sha256, file);
    for (const [digest, field] of [['inputHash', 'input'], ['stateHash', 'stateHash'], ['cameraHash', 'camera']])
      assert.equal(hash(trace.frames.map(f => f[field])), view[digest], `${variant} ${name} ${field}`);
    if (variant !== 'legacy') assert.deepEqual(view.match, { inputs: true, authoritativeState: true, camera: true });
    for (const quality of ['high', 'balanced']) {
      const trial = report.timing.find(t => t.name === name && t.quality === quality);
      assert.ok(trial?.completed > 0 && trial.samples.length === measureSeconds + 1, `missing ${variant} ${name} ${quality} F3 trial`);
      checkScripts(report.build, variant, name, trial.scriptSha256);
      assert.equal(trial.identity.renderer, view.identity.renderer);
      assert.deepEqual(trial.identity.resolution, view.identity.resolution);
      assert.equal(trial.identity.engineRevision, view.identity.engineRevision);
    }
  }
  return report;
}

async function compare() {
  const reference = args.EVIDENCE_REFERENCE_DIR ? 'shared' : 'legacy';
  const inputs = await Promise.all([verifyVariant(reference, referenceDir), verifyVariant('shared'), verifyVariant('polygonal')]);
  assert.deepEqual(inputs[1].build, inputs[2].build, 'engine and Polygonal clips must run from the same candidate build');
  for (const report of inputs.slice(1)) {
    for (const field of ['gpu', 'browser', 'chromeFlags'])
      assert.deepEqual(report[field], inputs[0][field], `compare the same ${field}`);
    for (const trial of inputs[0].timing.filter(t => scenarios.includes(t.name))) {
      const other = report.timing.find(t => t.name === trial.name && t.quality === trial.quality);
      assert.deepEqual(other.input, trial.input, `${trial.name} ${trial.quality} F3 input`);
    }
  }
  const comparisonDir = resolve(root, backend, 'comparison');
  await mkdir(comparisonDir, { recursive: true });
  const outputs = [];
  for (const name of scenarios) {
    const views = inputs.map(report => report.visual.find(visual => visual.name === name));
    const [legacy, shared, polygonal] = views;
    for (const view of [shared, polygonal]) {
      assert.deepEqual([view.inputHash, view.stateHash, view.cameraHash, view.identity.quality, view.identity.resolution, view.ffprobe],
        [legacy.inputHash, legacy.stateHash, legacy.cameraHash, legacy.identity.quality, legacy.identity.resolution, legacy.ffprobe]);
      assert.equal(view.identity.renderer, legacy.identity.renderer);
    }
    const file = resolve(comparisonDir, `${name}.mp4`);
    const labels = reference === 'shared' ? ['Previous Realistic', 'Current Realistic', 'Polygonal']
      : ['Legacy Realistic', 'Engine Realistic', 'Polygonal'];
    const caption = name.startsWith('foundry') ? `Foundry Heights / ${profiles[name].camera}` : 'Meridian City / City Cruise';
    const filter = scale => views.map((_, i) => `[${i}:v]scale=${640 * scale}:${360 * scale},` +
      `pad=${640 * scale}:${390 * scale}:0:${30 * scale}:color=0x121212,` +
      `drawtext=text='${caption} — ${labels[i]}':fontsize=${18 * scale}:fontcolor=white:x=${20 * scale}:y=${5 * scale}[v${i}]`).join(';') +
      ';[v0][v1][v2]hstack=inputs=3[v]';
    const stills = {};
    for (const [tag, { frame, tick }] of Object.entries(legacy.stills)) {
      const image = resolve(comparisonDir, `${name}-${tag}.png`);
      const shots = views.map(view => view.stills[tag]);
      assert.ok(shots.every(shot => shot.frame === frame && shot.tick === tick), `${name} ${tag} frame alignment`);
      await exec('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...shots.flatMap(shot => ['-i', shot.file]),
        '-filter_complex_threads', '2', '-filter_complex', filter(2), '-map', '[v]', '-frames:v', '1', '-update', '1', image]);
      stills[tag] = { frame, tick, file: local(image), sha256: sha(await readFile(image)) };
    }
    await exec('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...views.flatMap(view => ['-i', view.video]),
      '-filter_complex_threads', '2', '-filter_complex', filter(1), '-map', '[v]', '-an', '-c:v', 'libx264',
      '-preset', 'veryfast', '-threads', '3', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file]);
    const verified = await probe(file);
    assert.equal(verified.nb_read_frames, legacy.ffprobe.nb_read_frames);
    outputs.push({ name, video: local(file), ffprobe: verified, stills, views });
  }
  const reel = resolve(comparisonDir, 'reel.mp4');
  await exec('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...outputs.flatMap(clip => ['-i', clip.video]),
    '-filter_complex_threads', '2', '-filter_complex',
    `${outputs.map((_, i) => `[${i}:v]`).join('')}concat=n=${outputs.length}:v=1:a=0[v]`,
    '-map', '[v]', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '3', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', reel]);
  const verified = await probe(reel);
  assert.equal(Number(verified.nb_read_frames), outputs.reduce((sum, clip) => sum + Number(clip.ffprobe.nb_read_frames), 0));
  assert.equal(verified.avg_frame_rate, `${fps}/1`);
  assert.equal(Number(verified.duration), scenarios.reduce((sum, name) => sum + profiles[name].seconds, 0));
  await writeJson(resolve(comparisonDir, 'report.json'), {
    hardware: backend, gpu: inputs[0].gpu, browser: inputs[0].browser, chromeFlags: inputs[0].chromeFlags,
    viewport, comparisons: outputs, reel: { video: local(reel), sha256: sha(await readFile(reel)), ffprobe: verified },
    timing: inputs.map((report, index) => ({
      variant: index === 0 && reference === 'shared' ? 'previous' : report.variant, trials: report.timing })),
  });
}

async function run() {
  assert.ok(Object.hasOwn(styles, label), `Unknown EVIDENCE_VARIANT: ${label}`);
  assert.ok(['all', 'visual', 'timing', 'scout', 'verify', 'reel'].includes(pipeline));
  assert.ok(scenarios.length && scenarios.every(name => Object.hasOwn(profiles, name)));
  if (pipeline === 'reel') return compare();
  if (pipeline === 'verify') {
    await verifyVariant(label);
    console.log(`Verified ${label}: ${scenarios.join(', ')}`);
    return;
  }
  const build = await provenance();
  await mkdir(out, { recursive: true });
  // Keep Chrome's Unix socket paths below sockaddr_un's byte limit.
  const runtime = resolve(root, `.sr-${randomUUID().slice(0, 8)}`);
  await mkdir(runtime, { recursive: true });
  const reportPath = resolve(out, pipeline === 'scout' ? 'scout-report.json' : 'report.json');
  const existing = await readFile(reportPath, 'utf8').then(JSON.parse, () => null);
  const gpu = backend === 'rtx3070' ? (await exec('nvidia-smi', ['--query-gpu=name,driver_version', '--format=csv,noheader'])).stdout.trim() : null;
  const report = { variant: label, hardware: backend, gpu, viewport, build, chromeFlags,
    timing: existing?.timing?.filter(t => !scenarios.includes(t.name) || !['timing', 'all'].includes(pipeline)) ?? [],
    visual: existing?.visual?.filter(v => !scenarios.includes(v.name) || pipeline === 'timing') ?? [] };
  let browser;
  try {
    browser = await openBrowser(runtime);
    const { cdp, version } = browser;
    report.browser = version;
    if (report.timing.length || report.visual.length) {
      for (const field of ['variant', 'hardware', 'gpu', 'browser', 'chromeFlags', 'viewport', 'build'])
        assert.deepEqual(report[field], existing[field], `cannot mix ${field} across runs; recapture the complete variant`);
    }
    const requests = [], requestedScripts = new Set();
    cdp.on('Network.requestWillBeSent', ({ request }) => {
      if (!request.url.startsWith(base.href)) return;
      const script = request.url.slice(base.href.length).split('?')[0];
      if (script.endsWith('.js') && Object.hasOwn(build.assets, script)) requestedScripts.add(script);
    });
    cdp.on('Network.responseReceived', ({ response }) => {
      if (response.url.startsWith(base.href)) requests.push({ path: response.url.slice(base.href.length), status: response.status });
    });
    report.browserResponses = requests;
    async function recordView(runView) {
      const start = requests.length;
      requestedScripts.clear();
      const view = await runView();
      view.scriptSha256 = scriptDigests(build, view.name, requests.slice(start));
      for (const script of requestedScripts)
        assert.ok(Object.hasOwn(view.scriptSha256, script), `${view.name}: no verified response for ${script}`);
      return view;
    }
    if (['all', 'timing'].includes(pipeline)) {
      for (const name of scenarios) for (const quality of ['high', 'balanced']) {
        report.timing.push(await recordView(() => timing(cdp, name, profiles[name], quality)));
        await writeJson(reportPath, report);
      }
    }
    if (pipeline !== 'timing') {
      await cdp.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installCaptureClock})(${visualGpuDrain})` });
      for (const name of scenarios) {
        report.visual.push(await recordView(() => capture(cdp, name, profiles[name])));
        await writeJson(reportPath, report);
      }
    }
    assert.ok(requests.some(r => r.path === '_framework/StuntRacer.Browser.wasm' && r.status === 200),
      'Chrome must actually request the verified WASM boot assembly');
    if (label === 'shared') {
      assert.ok(requests.some(r => r.path === 'engine/game-engine/outdoor.js' && r.status === 200));
      for (const { identity } of [...report.timing, ...report.visual])
        assert.equal(identity.engineRevision, build.engine.engineRevision, 'live revision must match the packaged renderer');
    }
    report.completed = true;
    await writeJson(reportPath, report);
    console.log(local(reportPath));
  } finally {
    await browser?.close();
    await rm(runtime, { recursive: true, force: true });
  }
}

await run();
