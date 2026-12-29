import assert from 'node:assert/strict';

const state = 'stuntRacer.observe()';
const diag = 'stuntRacer.diagnostics()';
const dialog = 'document.getElementById("help-dialog")';
const selector = 'document.getElementById("graphics-style")';
const styleStatus = 'document.getElementById("graphics-style-status")';
const styleKey = 'poly-vector-racer.visualStyle';

function changedPixels(first, second) {
  assert.equal(first.length, second.length);
  let changed = 0;
  for (let i = 0; i < first.length; i += 4) {
    if (Math.max(Math.abs(first[i] - second[i]), Math.abs(first[i + 1] - second[i + 1]),
      Math.abs(first[i + 2] - second[i + 2])) >= 6) changed++;
  }
  return changed / (first.length / 4);
}

export async function verifyGraphicsStyle({ evaluate, observe, waitFor, reload, click, touchTap, select, tap, key,
  driveUntil, setPhone, screenshot }) {
  const initial = await evaluate(diag);
  const portal = await evaluate('document.getElementById("portal-link").href');
  const savedStyle = () => evaluate(`localStorage.getItem("${styleKey}")`);
  const openSettings = async (activate = () => tap('KeyH')) => {
    await activate();
    await waitFor(`${dialog}.open`);
  };
  const closeSettings = async (activate = click) => {
    await activate('close-help');
    await waitFor(`!${dialog}.open && document.activeElement?.id === "game"`);
  };
  const expectStyle = async (visualStyle, quality) => {
    await waitFor(`${diag}.visualStyle === ${JSON.stringify(visualStyle)} && ${selector}.value === ${JSON.stringify(visualStyle)}
      && !${selector}.hasAttribute("aria-busy") && !${selector}.disabled`);
    const actual = await evaluate(`(() => {
      const { ready, failed, visualStyle, quality, renderBackend, engineRevision, selectedTrack } = ${diag};
      return {ready, failed, visualStyle, quality, renderBackend, engineRevision, selectedTrack, selection: ${selector}.value,
        qualitySelection: document.getElementById("graphics-quality").value};
    })()`);
    const { renderBackend: backend, engineRevision, selectedTrack, ...selectors } = actual;
    assert.deepEqual(selectors, { ready: true, failed: false, visualStyle, quality,
      selection: visualStyle, qualitySelection: quality }, 'the selectors must match applied renderer settings');
    assert.equal(backend, visualStyle === 'realistic' ? 'game-engine' : 'polygonal',
      `${selectedTrack}: the label must identify the actual active renderer`);
    if (backend === 'game-engine') {
      assert.match(engineRevision, /^[a-f0-9]{40}$/i, 'the imported engine reports its immutable source revision');
      if (process.env.STUNT_ENGINE_REVISION) assert.equal(engineRevision, process.env.STUNT_ENGINE_REVISION);
    } else assert.equal(engineRevision, null, 'inactive engine revisions cannot be presented as active');
    return actual;
  };
  const chooseStyle = async (style, quality = 'balanced') => {
    await select('graphics-style', style);
    return expectStyle(style, quality);
  };
  function expectDetail(outdoor, kind) {
    assert.ok(outdoor?.vehicle.active && outdoor.environment.active, `missing active ${kind} detail`);
    assert.equal(outdoor.vehicleReplacedDraws, 6, 'the actual body, steering and all four wheels must be replaced');
    assert.equal(outdoor.environment.kind, kind);
    assert.equal(outdoor.environmentReplacedDraws, kind === 'foundry' ? 2 : 1, 'only fully dressed scenery is replaced');
    assert.ok(outdoor.environment.trees > 0, 'the engine nursery must have populated the scene');
  }
  const replaceScene = async (id, value, track) => {
    if (!await evaluate(`${dialog}.open`)) await openSettings();
    await select(id, value);
    await waitFor(`${diag}.ready && ${diag}.selectedTrack === ${JSON.stringify(track)} && ${state}.phase === "ready"`, 60000);
    await expectStyle('realistic', 'balanced');
    await checkSharedFrames(track);
    if (await evaluate(`${dialog}.open`)) await closeSettings();
  };

  // Observe submitted frames without swallowing the city payload or simulation clock.
  const probeFrames = () => evaluate(`(async () => {
    const { Graphics } = await import(new URL("./engine/graphics.js", location.href));
    const render = Graphics.prototype.render, probe = globalThis.__styleProbe = { count: 0 };
    Graphics.prototype.render = function(...args) {
      const submitted = render.apply(this, args);
      if (submitted) {
        const [, camera, , outdoor, simulationSeconds] = args;
        probe.count++;
        probe.simulationSeconds = simulationSeconds;
        probe.outdoorSeconds = outdoor?.seconds;
        probe.camera = { eye:[...camera.eye], target:[...camera.target], up:[...camera.up], fov:camera.fov,
          far:camera.far ?? 2100 };
      }
      return submitted;
    };
  })()`);
  // Sample the live cockpit below the animated sky, not a stale screenshot of Controls.
  const sampleFrame = () => evaluate(`new Promise((resolve, reject) => {
    const canvas = document.getElementById("game"), sample = document.createElement("canvas");
    sample.width = 224; sample.height = 126;
    const context = sample.getContext("2d", { willReadFrequently: true });
    context.imageSmoothingEnabled = false;
    const before = __styleProbe.count, deadline = performance.now() + 8000;
    function readFrame() {
      if (__styleProbe.count > before) {
        context.drawImage(canvas, 0, 0, sample.width, sample.height);
        const gl = canvas.getContext("webgl2");
        const unpack = { flipY: gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL),
          premultiplyAlpha: gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) };
        const { submittedFrames, completedFrames, pendingFrames, engineRenderCalls, engineDrawCalls, engineMeshDrawCalls,
          engineTriangles, engineCamera, resolution, outdoor } = ${diag};
        resolve({ unpack, submittedFrames, completedFrames, pendingFrames, engineRenderCalls, engineDrawCalls, engineTriangles,
          engineMeshDrawCalls, engineCamera, resolution, outdoor, simulationSeconds: __styleProbe.simulationSeconds,
          camera: __styleProbe.camera, matrix: window.__renderedViewProjection,
          pixels: Array.from(context.getImageData(0, 70, sample.width, sample.height - 70).data) });
      } else if (performance.now() > deadline) reject(new Error("No newly rendered graphics-style frame"));
      else requestAnimationFrame(readFrame);
    }
    requestAnimationFrame(readFrame);
  })`);
  const glErrors = () => evaluate(`(() => {
    const gl = document.getElementById("game").getContext("webgl2"), errors = [];
    for (let i = 0; i < 8; i++) {
      const error = gl.getError();
      if (error === gl.NO_ERROR) break;
      errors.push(error);
    }
    return errors;
  })()`);
  const checkSharedFrames = async track => {
    const frame = await sampleFrame(), next = await sampleFrame();
    const flight = frame.outdoor?.environment.kind === 'flight';
    assert.ok(frame.engineDrawCalls > 0 && frame.engineTriangles > 0 &&
      (flight ? frame.outdoor.environmentReplacedDraws > 0 : frame.engineMeshDrawCalls > 0),
      `${track}: Outdoor must draw actual Racer meshes`);
    assert.ok(next.engineRenderCalls > frame.engineRenderCalls && next.pendingFrames <= 2,
      `${track}: subsequent frames must reach Outdoor`);
    assert.equal(next.engineRenderCalls - frame.engineRenderCalls, next.submittedFrames - frame.submittedFrames,
      `${track}: every submission must use the shared renderer`);
    for (const key of ['eye', 'target', 'up']) {
      const [x, y, z] = frame.camera[key];
      assert.deepEqual(frame.engineCamera[key], [x, y, -z || 0], `${track}: reflect the live ${key}`);
    }
    assert.equal(frame.engineCamera.far, frame.camera.far, `${track}: preserve the active camera's far plane`);
    assert.deepEqual(await glErrors(), [], `${track}: switching to Outdoor left WebGL errors`);
    return frame;
  };
  const controls = () => evaluate(`(() => {
    const { camera, quality, controller, vehicleStyle, selectedTrack } = ${diag};
    const selections = Object.fromEntries(["controller-layout","vehicle-style","transmission-mode",
      "physics-mode","session-mode","ghost-mode","touch-mode"].map(id => [id, document.getElementById(id).value]));
    return { camera, quality, controller, vehicleStyle, selectedTrack, selections };
  })()`);

  await expectStyle('polygonal', 'high');
  const defaults = await controls();
  const reloadStyle = async style => {
    await reload();
    await probeFrames();
    const { renderBackend } = await expectStyle(style, 'high');
    assert.deepEqual(await controls(), defaults, 'only Visual Style should follow the player into a new document');
    const frame = style === 'realistic' ? await checkSharedFrames('remembered Realistic') : await sampleFrame();
    if (style === 'realistic') expectDetail(frame.outdoor, 'foundry');
    else {
      assert.equal(frame.matrix?.length, 16, 'the new document must submit a native WebGL projection');
      assert.equal(frame.engineRenderCalls, 0, 'Polygonal must not activate Outdoor after reload');
      assert.equal(frame.outdoor, null);
      assert.equal(await evaluate(`${styleStatus}.textContent`), '', 'Polygonal is not a failed Realistic warmup');
    }
    return { renderBackend, submittedFrames: frame.submittedFrames, engineRenderCalls: frame.engineRenderCalls,
      engineMeshDrawCalls: frame.engineMeshDrawCalls };
  };
  await openSettings();
  await select('graphics-quality', 'balanced');
  await select('controller-layout', 'joystick');
  await chooseStyle('realistic');
  await waitFor(`${diag}.engineRenderCalls > 0`);
  await closeSettings();
  const reloads = { realistic: await reloadStyle('realistic') };
  assert.equal(await savedStyle(), 'realistic', 'the choice must outlive the browser tab');
  await openSettings();
  await chooseStyle('polygonal', 'high');
  await closeSettings();
  reloads.polygonal = await reloadStyle('polygonal');
  await evaluate(`localStorage.setItem("${styleKey}", "not-realistic")`);
  reloads.corrupt = await reloadStyle('polygonal');

  await openSettings();
  await tap('Tab');
  assert.equal(await evaluate('document.activeElement?.id'), 'graphics-style', 'Visual Style is keyboard reachable');
  assert.match(await evaluate(`${selector}.labels[0].firstChild.textContent`), /visual style/i);
  await select('graphics-quality', 'balanced');
  await select('controller-layout', 'joystick');
  await select('vehicle-style', 'ev6');
  await expectStyle('polygonal', 'balanced');
  await closeSettings();

  await click('start-button');
  await driveUntil(`${state}.phase === "racing"`, 12000);
  await tap('KeyC');
  await key('KeyW', true);
  try { await driveUntil(`${state}.phase === "racing" && ${state}.player.speed > 5`, 15000, [['KeyW']]); }
  finally { await key('KeyW', false); }
  await openSettings();
  const paused = await observe();
  assert.equal(paused.phase, 'paused', 'opening Controls during a drive pauses the current run');
  assert.equal(await evaluate(`${diag}.camera`), 'cockpit');
  const settingsBefore = await controls();
  let styleDelta, engine;
  {
    const before = await sampleFrame();
    await evaluate(`(() => {
      const gl = document.getElementById("game").getContext("webgl2"), source = gl.shaderSource;
      __styleProbe.fault = false;
      gl.shaderSource = function(...args) {
        if (!__styleProbe.fault) { __styleProbe.fault = true; throw new Error("Qualification: engine warm shader rejected"); }
        return source.apply(this, args);
      };
    })()`);
    try {
      const preparing = await evaluate(`(() => {
        const select = ${selector};
        select.value = 'realistic';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        const { visualStyle, renderBackend, engineLoading } = ${diag};
        return { selection: select.value, busy: select.getAttribute('aria-busy'), visualStyle, renderBackend, engineLoading,
          saved: localStorage.getItem("${styleKey}") === 'realistic' };
      })()`);
      assert.deepEqual(preparing, { selection: 'polygonal', busy: 'true', visualStyle: 'polygonal',
        renderBackend: 'polygonal', engineLoading: true, saved: false }, 'do not advertise or save the pending engine');
      await waitFor(`${styleStatus}.checkVisibility() && /Realistic.*Using Polygonal/i.test(${styleStatus}.textContent)`);
      assert.equal(await evaluate('__styleProbe.fault'), true, 'a real engine shader warmup was attempted and rejected');
    } finally { await evaluate('delete document.getElementById("game").getContext("webgl2").shaderSource'); }
    await expectStyle('polygonal', 'balanced');
    assert.notEqual(await savedStyle(), 'realistic', 'a failed warmup must not save Realistic');
    assert.deepEqual(await observe(), paused, 'a warmup failure must not alter the paused WASM snapshot');
    const fallback = await sampleFrame();
    assert.deepEqual(fallback.pixels, before.pixels, 'a failed warmup must leave the actual Polygonal back buffer intact');
    await glErrors(); // Exclude the deliberately rejected shader from the successful round trip.

    await select('graphics-quality', 'high');
    await evaluate(`${selector}.focus()`);
    await tap('End');
    await expectStyle('realistic', 'high');
    assert.equal(await evaluate(`${styleStatus}.textContent`), '', 'a successful retry clears the optional-style error');
    const high = await sampleFrame();
    assert.equal(await savedStyle(), 'realistic', 'a successful retry must replace the corrupt preference');
    assert.equal(high.outdoor.vehicle.style, 'ev6');
    assert.equal(high.outdoor.vehicle.mode, 'cockpit');
    // Reallocate the live mirrors and re-upload the instrument texture before yielding the context.
    await select('graphics-quality', 'balanced');
    await expectStyle('realistic', 'balanced');
    await evaluate('new Promise(resolve => setTimeout(resolve, 200))');
    const realistic = await checkSharedFrames(initial.selectedTrack);
    expectDetail(realistic.outdoor, 'foundry');
    assert.equal(realistic.outdoor.vehicle.style, 'ev6');
    assert.equal(realistic.outdoor.vehicle.mode, 'cockpit');
    assert.ok(realistic.outdoor.environment.dressedSegments > 0);
    assert.equal(realistic.simulationSeconds, paused.tick * initial.compatibility.simulationStepSeconds);
    assert.deepEqual(realistic.camera, before.camera);
    assert.ok(Math.abs(realistic.engineCamera.fov - before.camera.fov * 180 / Math.PI) < 1e-6);
    assert.deepEqual(await observe(), paused, 'Realistic preserves the exact paused C# driving snapshot');
    assert.deepEqual(await controls(), settingsBefore, 'Realistic preserves camera, quality, controls and the current track');

    await tap('Home');
    await expectStyle('polygonal', 'balanced');
    const restored = await sampleFrame();
    assert.equal(restored.outdoor, null, 'Polygonal must not report stale Outdoor detail');
    const nativeErrors = await glErrors();
    assert.deepEqual(await observe(), paused, 'returning to Polygonal preserves the paused C# snapshot');
    assert.deepEqual(await controls(), settingsBefore);
    assert.deepEqual(restored.resolution, before.resolution);
    assert.equal(before.matrix?.length, 16, 'sample the actual rendered cockpit projection');
    assert.deepEqual(restored.matrix, before.matrix);
    assert.deepEqual(restored.camera, before.camera);
    assert.deepEqual(restored.pixels, before.pixels, 'Polygonal → engine → Polygonal must restore exact pixels');
    assert.ok(before.submittedFrames < realistic.submittedFrames && realistic.submittedFrames < restored.submittedFrames,
      'switching styles must preserve the cumulative submission receipts');
    assert.ok(restored.completedFrames > before.completedFrames && restored.pendingFrames <= 2);
    styleDelta = changedPixels(before.pixels, realistic.pixels);
    assert.ok(styleDelta > 0.01, `the engine must render changed pixels at the same pose and quality: ${styleDelta}`);
    engine = await chooseStyle('realistic');
    const reactivated = await sampleFrame();
    assert.ok(reactivated.engineRenderCalls > restored.engineRenderCalls, 'the second activation must render a cockpit frame');
    assert.deepEqual({ unpack: restored.unpack, nativeErrors, reactivationErrors: await glErrors() },
      { unpack: before.unpack, nativeErrors: [], reactivationErrors: [] },
      'cockpit uploads must restore native unpack flags and leave WebGL at NO_ERROR through renderer recreation');
  }
  await closeSettings();
  await click('resume-button');
  await driveUntil(`${state}.phase === "racing" && ${state}.tick > ${paused.tick}`, 8000);

  await replaceScene('session-track', 'included:ridgeline', 'included:ridgeline');
  await replaceScene('session-track', 'stunt:hard-highline', 'stunt:hard-highline');
  await replaceScene('session-mode', 'arcade-yard', 'experience:arcade-yard');
  await replaceScene('session-mode', 'flight-training', 'flight:training');
  await replaceScene('session-mode', 'flight-duel', 'flight:duel');
  await replaceScene('session-mode', 'flight', 'flight:interceptor-bay');
  await click('air-start-button');
  await driveUntil(`${state}.phase === "racing" && ${state}.flight.aircraft.y > 250`, 8000);
  await tap('Digit4');
  await waitFor(`${diag}.flightCamera?.view === "left"`);
  await openSettings();
  const pausedFlight = await observe();
  assert.equal(pausedFlight.phase, 'paused');
  assert.equal(await evaluate(`${diag}.flightCamera?.view`), 'left', 'Controls preserves the selected flight view');
  await chooseStyle('polygonal');
  await chooseStyle('realistic');
  await checkSharedFrames('paused flight');
  assert.deepEqual(await observe(), pausedFlight, 'flight pose, fuel and time stay frozen across the switch');
  assert.equal(await evaluate(`${diag}.flightCamera?.view`), 'left');
  await closeSettings();
  await click('restart-button');
  await driveUntil(`["countdown", "racing"].includes(${state}.phase)`, 8000);
  await expectStyle('realistic', 'balanced');

  const hasTrack = id => initial.trackChoices.some(track => track.id === id && track.available);
  let seattleGps = null;
  if (hasTrack('experience:seattle-drive')) {
    await replaceScene('session-mode', 'seattle-drive', 'experience:seattle-drive');
    await waitFor(`${diag}.geographicDrive?.detailedGround && !document.getElementById("start-button").disabled`, 60000);
    await click('start-button');
    await driveUntil(`${state}.phase === "racing"`, 12000);
    await select('seattle-destination', 'great-wheel');
    await waitFor(`${state}.drive?.remaining > 0 && !document.getElementById("seattle-autopilot").disabled`);
    await click('seattle-autopilot');
    await waitFor(`${state}.drive?.autopilot`);
    await openSettings();
    const frozen = await observe();
    assert.equal(frozen.phase, 'paused');
    assert.equal(frozen.drive.autopilot, true);
    await chooseStyle('polygonal');
    await chooseStyle('realistic');
    await checkSharedFrames('paused Seattle');
    const after = await observe();
    const gps = ({ autopilot, destinationId, planRevision, remaining, waypoint }) =>
      ({ autopilot, destinationId, planRevision, remaining, waypoint });
    seattleGps = gps(after.drive);
    assert.deepEqual(seattleGps, gps(frozen.drive), 'paused Seattle keeps its active GPS route and Autopilot');
    assert.deepEqual([after.player, after.tick, after.time], [frozen.player, frozen.tick, frozen.time]);
    await closeSettings();
  }
  if (hasTrack('flight:world')) await replaceScene('session-mode', 'flight-world', 'flight:world');
  if (hasTrack('flight:atlas')) await replaceScene('session-mode', 'flight-atlas', 'flight:atlas');
  const cityTrack = initial.trackChoices.find(track => track.name.startsWith('Meridian City / free'));
  assert.ok(cityTrack, 'Meridian City is available on the packaged game');
  await replaceScene('session-mode', 'free-roam', cityTrack.id);
  await expectStyle('realistic', 'balanced');
  await click('start-button');
  await driveUntil(`${state}.phase === "racing"`, 12000);
  const cityDiagnostic = `(() => {
    const { outdoor, engineRenderCalls } = ${diag}, { tick, city } = ${state};
    if (outdoor?.fleetError || outdoor?.figureError) throw Error(JSON.stringify(outdoor));
    return outdoor?.active && !outdoor.fleetPending && outdoor.dressingBlocks > 0 && outdoor.automobiles > 0 &&
      outdoor.replacedDraws > 0 && outdoor.debris > 0 && outdoor.foliage > 0 && outdoor.foliageWind &&
      outdoor.seconds === tick / 120 && { outdoor, engineRenderCalls, tick, traffic: city.traffic,
        simulationSeconds: __styleProbe.simulationSeconds, outdoorSeconds: __styleProbe.outdoorSeconds };
  })()`;
  const cityStart = await waitFor(cityDiagnostic);
  await key('KeyW', true);
  try { await driveUntil(`${state}.city.drivenDistance > 35`, 20000, [['KeyW']]); }
  finally { await key('KeyW', false); }
  const cityMotion = await waitFor(cityDiagnostic);
  expectDetail(cityMotion.outdoor, 'meridian');
  assert.ok(cityMotion.outdoor.environment.buildings > 0 && cityMotion.outdoor.environment.visibleTiles > 0);
  assert.ok(cityMotion.outdoor.seconds > cityStart.outdoor.seconds && cityMotion.engineRenderCalls > cityStart.engineRenderCalls);
  assert.equal(cityMotion.outdoor.seconds, cityMotion.tick / 120, 'the real outdoor payload uses authoritative fixed time');
  assert.equal(cityMotion.outdoorSeconds, cityMotion.outdoor.seconds);
  assert.equal(cityMotion.simulationSeconds, cityMotion.tick * initial.compatibility.simulationStepSeconds);
  assert.notDeepEqual(cityMotion.outdoor.foliageWind, cityStart.outdoor.foliageWind);
  assert.notDeepEqual(cityMotion.traffic, cityStart.traffic);

  await setPhone(true);
  try {
    await waitFor('innerWidth === 360 && document.body.dataset.touch === "on"');
    assert.equal(await evaluate('document.getElementById("portal-link").href'), portal);
    await touchTap('seattle-look-right');
    await waitFor(`${diag}.driveCamera?.view === "right"`);
    await openSettings(() => touchTap('help-button'));
    const phone = await evaluate(`(() => {
      const e = ${selector}, r = e.getBoundingClientRect();
      return { width: r.width, height: r.height, reachable: r.left >= 0 && r.right <= innerWidth &&
        r.top >= 0 && r.bottom <= innerHeight && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e };
    })()`);
    assert.ok(phone.width >= 44 && phone.height >= 44 && phone.reachable, `Visual Style fits a narrow phone: ${JSON.stringify(phone)}`);
    const cityPaused = await observe(), citySettings = await controls(), cityEngine = await sampleFrame();
    assert.equal(cityPaused.phase, 'paused');
    await chooseStyle('polygonal');
    const cityNative = await sampleFrame();
    assert.equal(cityNative.outdoor, null);
    assert.deepEqual(cityNative.camera, cityEngine.camera);
    assert.deepEqual(await observe(), cityPaused);
    assert.deepEqual(await controls(), citySettings);
    await chooseStyle('realistic');
    const cityRestored = await sampleFrame();
    expectDetail(cityRestored.outdoor, 'meridian');
    assert.ok(cityRestored.engineRenderCalls > cityEngine.engineRenderCalls && cityRestored.engineMeshDrawCalls > 0);
    assert.deepEqual(cityRestored.camera, cityEngine.camera);
    assert.deepEqual(cityRestored.engineCamera, cityEngine.engineCamera);
    assert.equal(cityRestored.outdoor.seconds, cityEngine.outdoor.seconds);
    assert.equal(await evaluate(`${diag}.driveCamera.view`), 'right', 'Meridian retains the touch glance across style changes');
    assert.deepEqual(await glErrors(), [], 'phone style round trip left WebGL errors');
    assert.deepEqual(await observe(), cityPaused);
    assert.deepEqual(await controls(), citySettings);
    await screenshot('graphics-style-phone-settings.png');
    await closeSettings(touchTap);
    return { styleDelta, reloads, polygonalRestoredExactly: true, pausedTick: paused.tick, engine, phone,
      city: { ready: cityStart.outdoor, moving: cityMotion.outdoor }, seattleGps, atlas: hasTrack('flight:atlas') };
  } finally { await setPhone(false); }
}
