import assert from 'node:assert/strict';

const state = 'stuntRacer.observe()';
const diag = 'stuntRacer.diagnostics()';
const dialog = 'document.getElementById("help-dialog")';
const selector = 'document.getElementById("graphics-style")';

function changedPixels(first, second) {
  assert.equal(first.length, second.length);
  let changed = 0;
  for (let i = 0; i < first.length; i += 4) {
    if (Math.max(Math.abs(first[i] - second[i]), Math.abs(first[i + 1] - second[i + 1]),
      Math.abs(first[i + 2] - second[i + 2])) >= 6) changed++;
  }
  return changed / (first.length / 4);
}

export async function verifyGraphicsStyle({ evaluate, observe, waitFor, click, touchTap, select, tap, key,
  driveUntil, setPhone, screenshot }) {
  const initial = await evaluate(diag);
  const portal = await evaluate('document.getElementById("portal-link").href');
  const openSettings = async (activate = () => tap('KeyH')) => {
    await activate();
    await waitFor(`${dialog}.open`);
  };
  const closeSettings = async (activate = click) => {
    await activate('close-help');
    await waitFor(`!${dialog}.open && document.activeElement?.id === "game"`);
  };
  const expectStyle = async (visualStyle, quality) => {
    const actual = await evaluate(`(() => {
      const { ready, failed, visualStyle, quality } = ${diag};
      return {ready, failed, visualStyle, quality, selection: ${selector}.value,
        qualitySelection: document.getElementById("graphics-quality").value};
    })()`);
    assert.deepEqual(actual, { ready: true, failed: false, visualStyle, quality,
      selection: visualStyle, qualitySelection: quality }, 'the selectors must match the applied renderer settings');
  };
  const chooseStyle = async (style, quality = 'balanced') => {
    await select('graphics-style', style);
    await expectStyle(style, quality);
  };
  const replaceScene = async (id, value, track) => {
    if (!await evaluate(`${dialog}.open`)) await openSettings();
    await select(id, value);
    await waitFor(`${diag}.ready && ${diag}.selectedTrack === ${JSON.stringify(track)} && ${state}.phase === "ready"`, 60000);
    await expectStyle('realistic', 'balanced');
  };

  // Read only a newly drawn back buffer, before the compositor clears it; exclude the animated sky and dialog.
  const sampleFrame = () => evaluate(`new Promise((resolve, reject) => {
    const canvas = document.getElementById("game"), sample = document.createElement("canvas");
    sample.width = 224; sample.height = 126;
    const context = sample.getContext("2d", { willReadFrequently: true });
    context.imageSmoothingEnabled = false;
    const before = ${diag}.submittedFrames, deadline = performance.now() + 8000;
    function readFrame() {
      const { submittedFrames } = ${diag};
      if (submittedFrames > before) {
        context.drawImage(canvas, 0, 0, sample.width, sample.height);
        resolve({ submittedFrames, matrix: window.__renderedViewProjection,
          pixels: Array.from(context.getImageData(0, 56, sample.width, sample.height - 56).data) });
      } else if (performance.now() > deadline) reject(new Error("No newly rendered graphics-style frame"));
      else requestAnimationFrame(readFrame);
    }
    requestAnimationFrame(readFrame);
  })`);

  await expectStyle('polygonal', 'high');
  await openSettings();
  // Give the real WebGL compiler one bad shader to exercise the optional-style fallback.
  const failure = await evaluate(`(() => {
    const gl = document.getElementById("game").getContext("webgl2"), source = gl.shaderSource;
    let injected = false;
    gl.shaderSource = function(shader, text) {
      if (!injected) { injected = true; text = "not valid GLSL"; }
      return source.call(this, shader, text);
    };
    try {
      ${selector}.value = "realistic";
      ${selector}.dispatchEvent(new Event("change", { bubbles: true }));
    } finally { delete gl.shaderSource; }
    const status = document.getElementById("graphics-style-status");
    return { injected, visible: status.checkVisibility(), message: status.textContent };
  })()`);
  assert.ok(failure.injected && failure.visible, 'a real shader rejection must be visible inside Controls');
  assert.match(failure.message, /Realistic.*Using Polygonal/);
  await expectStyle('polygonal', 'high');
  await tap('Tab');
  assert.equal(await evaluate('document.activeElement?.id'), 'graphics-style', 'Visual Style is keyboard reachable');
  assert.match(await evaluate(`${selector}.labels[0].firstChild.textContent`), /visual style/i);
  await tap('End');
  await expectStyle('realistic', 'high');
  assert.equal(await evaluate('document.getElementById("graphics-style-status").textContent'), '',
    'a successful retry clears the optional-style error');
  await tap('Home');
  await expectStyle('polygonal', 'high');
  await tap('End');
  await select('graphics-quality', 'balanced');
  await expectStyle('realistic', 'balanced');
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
  const before = await sampleFrame();
  await chooseStyle('polygonal');
  const polygonal = await sampleFrame();
  assert.deepEqual(await observe(), paused, 'Polygonal preserves the actual paused C# driving snapshot');
  await chooseStyle('realistic');
  const restored = await sampleFrame();
  assert.deepEqual(await observe(), paused, 'Realistic preserves the actual paused C# driving snapshot');
  assert.ok(before.submittedFrames < polygonal.submittedFrames && polygonal.submittedFrames < restored.submittedFrames,
    'switching does not recreate the renderer');
  assert.equal(before.matrix?.length, 16, 'sample the actual rendered cockpit projection');
  assert.deepEqual(polygonal.matrix, before.matrix, 'the rendered camera does not move when changing style');
  assert.deepEqual(restored.matrix, before.matrix);
  const styleDelta = Math.min(changedPixels(before.pixels, polygonal.pixels), changedPixels(restored.pixels, polygonal.pixels));
  const sameStyleDelta = changedPixels(before.pixels, restored.pixels);
  assert.ok(styleDelta > Math.max(0.01, sameStyleDelta * 3),
    `style must change rendered pixels at the same pose and quality: style=${styleDelta}, same style=${sameStyleDelta}`);
  await closeSettings();
  await click('resume-button');
  await driveUntil(`${state}.phase === "racing" && ${state}.tick > ${paused.tick}`, 8000);

  await replaceScene('session-track', 'included:ridgeline', 'included:ridgeline');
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
    const after = await observe();
    const gps = ({ autopilot, destinationId, planRevision, remaining, waypoint }) =>
      ({ autopilot, destinationId, planRevision, remaining, waypoint });
    seattleGps = gps(after.drive);
    assert.deepEqual(seattleGps, gps(frozen.drive), 'paused Seattle keeps its active GPS route and Autopilot');
    assert.deepEqual([after.player, after.tick, after.time], [frozen.player, frozen.tick, frozen.time]);
    await closeSettings();
  }
  if (hasTrack('flight:atlas')) await replaceScene('session-mode', 'flight-atlas', 'flight:atlas');

  await setPhone(true);
  try {
    await waitFor('innerWidth === 360 && document.body.dataset.touch === "on"');
    assert.equal(await evaluate('document.getElementById("portal-link").href'), portal);
    await openSettings(() => touchTap('help-button'));
    const phone = await evaluate(`(() => {
      const e = ${selector}, r = e.getBoundingClientRect();
      return { width: r.width, height: r.height, reachable: r.left >= 0 && r.right <= innerWidth &&
        r.top >= 0 && r.bottom <= innerHeight && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e };
    })()`);
    assert.ok(phone.width >= 44 && phone.height >= 44 && phone.reachable, `Visual Style fits a narrow phone: ${JSON.stringify(phone)}`);
    await chooseStyle('polygonal');
    await screenshot('graphics-style-phone-settings.png');
    await closeSettings(touchTap);
    return { styleDelta, sameStyleDelta, pausedTick: paused.tick, phone, seattleGps, atlas: hasTrack('flight:atlas') };
  } finally { await setPhone(false); }
}
