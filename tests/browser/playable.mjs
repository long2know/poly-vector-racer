import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { verifyArcadeActivities } from './arcade-activities.mjs';
import { verifyAtlasAutopilot } from './atlas-autopilot.mjs';
import { verifyFlightTurns } from './flight-turns.mjs';
import { verifyGraphicsStyle } from './graphics-style.mjs';
import { verifySeattleDrive } from './seattle-drive.mjs';
import { verifyStuntCourses } from './stunt-courses.mjs';

const base = new URL(process.env.STUNT_URL ?? 'http://127.0.0.1:5188/stunt-car-racer/');
const focus = process.env.STUNT_BROWSER_FOCUS;
const seattleFocus = /^seattle-drive(?:-legacy|-no-package)?$/.test(focus ?? '');
const geographicSpeedFocus = focus === 'world-flight-speed';
const arcadeFocus = focus === 'arcade-activities';
const stuntCoursesFocus = focus === 'stunt-courses';
const flightTurnsFocus = focus === 'flight-turns';
const atlasPilotFocus = focus === 'atlas-autopilot';
const graphicsStyleFocus = focus === 'graphics-style';
const presentationFocus = graphicsStyleFocus || focus === 'driving-camera';
const artifactRoot = resolve('artifacts/browser');
await mkdir(artifactRoot, { recursive: true });
const output = await mkdtemp(resolve(artifactRoot, 'run-'));
const profile = await mkdtemp(resolve(output, 'chrome-'));
const chrome = spawn(process.env.CHROME_BIN ?? '/usr/bin/google-chrome', [
  '--headless=new', ...(process.env.STUNT_ENABLE_GPU === '1' ? ['--enable-gpu'] : []),
  '--enable-automation', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1440,1000',
  '--force-device-scale-factor=1', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
let chromeErrors = '';
chrome.stderr.on('data', chunk => { chromeErrors = (chromeErrors + chunk.toString()).slice(-12000); });

class Cdp {
  nextId = 0;
  pending = new Map();
  listeners = new Map();

  constructor(socket) {
    this.socket = socket;
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const request = this.pending.get(message.id);
        if (!request) return;
        this.pending.delete(message.id);
        if (message.error) request.reject(new Error(message.error.message));
        else request.resolve(message.result);
      } else {
        for (const listener of this.listeners.get(message.method) ?? []) listener(message.params);
      }
    });
  }

  async call(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(listener);
    return () => this.listeners.set(method, this.listeners.get(method).filter(entry => entry !== listener));
  }
}

let cdp, socket;
const errors = [], failedRequests = [], unexpectedUploads = [], evidence = {};
async function evaluate(expression) {
  const result = await cdp.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ': ' + (result.result?.description ?? expression));
  return result.result.value;
}
async function waitFor(expression, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await evaluate(expression);
    if (result) return result;
    await sleep(80);
  }
  throw new Error(`Timed out waiting for ${expression}`);
}
async function waitForGame() {
  await waitFor('Boolean(globalThis.stuntRacer?.diagnostics().ready || document.querySelector("#error-panel:not([hidden])"))', 120000);
  const errorMessage = await evaluate('document.querySelector("#error-panel").hidden ? "" : document.querySelector("#error-message").textContent');
  assert.equal(errorMessage, '', errorMessage);
}
async function reload() {
  const previous = await evaluate('performance.timeOrigin');
  const loaded = new Promise(resolve => {
    const unsubscribe = cdp.on('Page.loadEventFired', () => { unsubscribe(); resolve(); });
  });
  await cdp.call('Page.reload');
  await Promise.race([loaded, sleep(30000, undefined, { ref: false }).then(() => assert.fail('No load event after reload'))]);
  assert.notEqual(await evaluate('performance.timeOrigin'), previous, 'reload must replace the document before checking readiness');
  await waitForGame();
}
async function click(id) {
  const rect = await evaluate(`(() => {const e=document.getElementById(${JSON.stringify(id)});e.scrollIntoView({block:"center",inline:"nearest"});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rect });
  await cdp.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...rect });
  await cdp.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...rect });
}
async function touchTap(id) {
  const point = await evaluate(`(() => {const e=document.getElementById(${JSON.stringify(id)});e.scrollIntoView({block:"center",inline:"nearest"});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,id:99};})()`);
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function releaseTouch(point, remaining) {
  try {
    await cdp.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [point] });
  } catch (error) {
    if (!/TouchEnd.*must not.*touch points/.test(error.message)) throw error;
    await cdp.call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: remaining });
  }
}
async function key(code, down, keyValue) {
  const value = keyValue ?? (code.startsWith('Key') ? code.slice(3).toLowerCase() : code === 'Space' ? ' ' : code);
  const virtualKey = { Space: 32, Tab: 9, End: 35, Home: 36 };
  await cdp.call('Input.dispatchKeyEvent', {
    type: down ? 'keyDown' : 'keyUp', code, key: value,
    windowsVirtualKeyCode: code.startsWith('Key') ? code.charCodeAt(3) : virtualKey[code] ?? 0,
  });
}
async function tap(code) {
  await key(code, true);
  await key(code, false);
}
async function select(id, value) {
  await evaluate(`(() => {const e=document.getElementById(${JSON.stringify(id)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event("change",{bubbles:true}));})()`);
}
async function screenshot(name) {
  const { data } = await cdp.call('Page.captureScreenshot', { format: 'png' });
  await writeFile(resolve(output, name), Buffer.from(data, 'base64'));
}
async function chooseFile(button, file) {
  const opened = new Promise(resolve => cdp.on('Page.fileChooserOpened', resolve));
  await click(button);
  const chooser = await Promise.race([
    opened,
    sleep(5000, undefined, { ref: false }).then(() => { throw new Error('The local track file chooser did not open.'); }),
  ]);
  await cdp.call('DOM.setFileInputFiles', { files: [file], backendNodeId: chooser.backendNodeId });
}
async function observe() {
  return evaluate('stuntRacer.observe()');
}
async function ensureRacing() {
  if ((await observe()).phase === 'paused') {
    evidence.browserStallPauses = (evidence.browserStallPauses ?? 0) + 1;
    await click('resume-button');
  }
  await waitFor('stuntRacer.observe().phase === "racing"');
}
async function virtualPad(pressed = {}, steer = 0) {
  await evaluate(`window.__qualificationPad={index:0,id:"Automated virtual gamepad",connected:true,mapping:"standard",axes:[${steer},0,0,0],buttons:Array.from({length:17},(_,i)=>({pressed:!!(${JSON.stringify(pressed)})[i],value:(${JSON.stringify(pressed)})[i]??0}))};Object.defineProperty(navigator,"getGamepads",{configurable:true,value:()=>[window.__qualificationPad]});`);
}

async function startDriver() {
  await virtualPad();
  await evaluate(`(() => {
    const track=stuntRacer.track(), points=track.points;
    const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
    const angle=value=>Math.atan2(Math.sin(value),Math.cos(value));
    const at=s=>{
      s=((s%track.length)+track.length)%track.length;
      let low=0,high=points.length-1;
      while(low<high){const middle=(low+high+1)>>1;if(points[middle].s<=s)low=middle;else high=middle-1;}
      const a=points[low],b=points[(low+1)%points.length];
      const t=(s-a.s)/((low+1===points.length?track.length:b.s)-a.s);
      return {x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t,heading:a.heading+angle(b.heading-a.heading)*t};
    };
    window.__qualificationDriver=setInterval(()=>{
      const state=stuntRacer.observe(), car=state.player, pad=window.__qualificationPad;
      let steer=0,throttle=0,brake=0;
      if(state.phase==="racing"){
        let nearest=Infinity,s=0;
        for(let i=0;i<points.length;i++){
          const a=points[i],b=points[(i+1)%points.length],dx=b.x-a.x,dz=b.z-a.z;
          const t=clamp(((car.x-a.x)*dx+(car.z-a.z)*dz)/(dx*dx+dz*dz),0,1);
          const distance=(car.x-a.x-dx*t)**2+(car.z-a.z-dz*t)**2;
          if(distance<nearest){nearest=distance;s=a.s+((i+1===points.length?track.length:b.s)-a.s)*t;}
        }
        const speed=Math.abs(car.speed),look=10+speed*.4,target=at(s+look),road=at(s);
        const error=angle(Math.atan2(target.x-car.x,target.z-car.z)-car.yaw);
        const rate=2*Math.max(speed,8)*Math.sin(error)/look;
        const t=clamp((speed-10)/16,0,1);
        const gain=car.grounded && car.speed>0 && car.suspension.some(v=>v>0)?1+.32*(1-t*t*(3-2*t)):1;
        const scale=clamp(car.speed/12,-1,1)*(1.35/(1+speed/13))*gain;
        steer=Math.abs(scale)<.03?0:clamp(rate/scale,-1,1);
        const desired=Math.abs(angle(at(s+38).heading-road.heading))>.06?20:29;
        throttle=clamp((desired-car.speed)*.65,0,1);
        brake=clamp((car.speed-desired-1)*.35,0,1);
      }
      pad.axes[0]=steer===0?0:Math.sign(steer)*(.13+.87*Math.abs(steer));
      for(const [index,value] of [[7,throttle],[6,brake]])pad.buttons[index]={pressed:value>.5,value};
    },16);
  })()`);
}

async function stopDriver() {
  await evaluate('clearInterval(window.__qualificationDriver)');
  await virtualPad();
  await sleep(80);
}

async function driveUntil(expression, timeout = 90000, heldKeys = []) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await evaluate(expression);
    if (result) return result;
    const state = await observe();
    if (state.phase === 'finished') throw new Error(`The run finished without reaching ${expression}`);
    if (state.phase === 'paused') {
      evidence.browserStallPauses = (evidence.browserStallPauses ?? 0) + 1;
      await click('resume-button');
      for (const [code, value] of heldKeys) await key(code, true, value);
    }
    await sleep(100);
  }
  throw new Error(`Public-input driving did not reach ${expression}`);
}

const flightAircraft = 'stuntRacer.observe().flight.aircraft';
const flightCamera = 'stuntRacer.diagnostics().flightCamera';
const throttleSetting = 'parseInt(document.querySelector("#touch-throttle-setting").textContent, 10)';
const flightBank = `(() => {const {up, forward:f}=${flightAircraft};return (up.x*f.z-up.z*f.x)/Math.hypot(f.x,f.z);})()`;

function flightViewExpression(preset) {
  return `(() => {const camera=${flightCamera}; return camera?.view===${JSON.stringify(preset)}
    && {camera, aircraft:${flightAircraft}};})()`;
}

async function flightInput(perform, expression, timeout = 12000) {
  const deadline = Date.now() + timeout;
  const stall = `(() => {const toast=document.querySelector("#toast");
    return !toast.hidden && toast.textContent.startsWith("Paused after a long browser stall.");})()`;
  while (Date.now() < deadline) {
    const phase = await evaluate('stuntRacer.observe().phase');
    if (phase === 'paused') {
      assert.equal(await evaluate(stall), true, `Unexpected pause while checking ${expression}`);
      evidence.browserStallPauses = (evidence.browserStallPauses ?? 0) + 1;
      await click('resume-button');
      await waitFor('stuntRacer.observe().phase === "racing"', Math.max(100, deadline - Date.now()));
      continue;
    }
    assert.equal(phase, 'racing', `Flight stopped while checking ${expression}`);
    await perform?.();
    const next = await waitFor(`(() => {const phase=stuntRacer.observe().phase;
      if (phase !== "racing") return {phase}; const result=${expression};
      return result && {result};})()`, Math.max(100, deadline - Date.now()));
    if ('result' in next) return next.result;
  }
  throw new Error(`Flight stalled without reaching ${expression}`);
}

async function flightView(preset, perform) {
  return flightInput(perform, flightViewExpression(preset));
}

async function selectFlightCamera(mode, touch = false) {
  await flightInput(async () => {
    if (await evaluate('stuntRacer.diagnostics().camera') !== mode) {
      if (touch) await touchTap('camera-button');
      else await tap('KeyC');
    }
  }, `stuntRacer.diagnostics().camera === ${JSON.stringify(mode)} && ${flightViewExpression('forward')}`);
}

function cockpitLook({ camera, aircraft: { forward: f, up: u } }) {
  const [x, y, z] = camera.target.map((value, i) => value - camera.eye[i]);
  const length = Math.hypot(x, y, z);
  return {
    forward: (x * f.x + y * f.y + z * f.z) / length,
    right: (x * (u.y * f.z - u.z * f.y) + y * (u.z * f.x - u.x * f.z) + z * (u.x * f.y - u.y * f.x)) / length,
  };
}

async function verifyCockpitFlightViews() {
  const poses = {};
  for (const [code, preset, axis, sign] of [['Digit4', 'left', 'right', -1], ['Numpad6', 'right', 'right', 1],
    ['Digit2', 'rear', 'forward', -1], ['Digit5', 'forward', 'forward', 1]]) {
    poses[preset] = await flightView(preset, () => tap(code));
    assert.ok(cockpitLook(poses[preset])[axis] * sign > 0.98, `${preset} looks in the correct aircraft-relative direction`);
    const ladder = await evaluate('getComputedStyle(document.querySelector("#flight-guidance svg")).display');
    assert.equal(ladder === 'none', preset !== 'forward', 'the forward reticle must not follow the side or rear view');
  }
  return poses;
}

async function bankFlight(code, direction) {
  try {
    return await flightInput(() => key(code, true),
      `!${flightAircraft}.onGround && ${direction} * ${flightBank} > .1 && ${flightBank}`, 10000);
  } finally { await key(code, false); }
}

async function traceFlightPointer() {
  await evaluate(`(() => {
    const canvas = document.querySelector("#game"), events = [], controller = new AbortController();
    window.__qualificationPointerTrace = { events, controller };
    for (const type of ["pointerdown", "gotpointercapture", "pointermove", "pointerup", "pointercancel", "lostpointercapture"]) {
      window.addEventListener(type, event => {
        events.push({ type, target: event.target.id, pointerId: event.pointerId, pointerType: event.pointerType,
          trusted: event.isTrusted, x: event.clientX, y: event.clientY, buttons: event.buttons,
          captured: canvas.hasPointerCapture(event.pointerId), coalesced: event.getCoalescedEvents?.().length ?? 0,
          orbiting: canvas.classList.contains("orbiting"), view: document.body.dataset.flightView
        });
      }, { signal: controller.signal });
    }
  })()`);
}

async function holdFlightPointerOrbit(touch, onOrbit) {
  const start = await evaluate(`(() => {
    const r = document.querySelector("#game").getBoundingClientRect();
    return { x: Math.round(r.left + r.width*.56), y: Math.round(r.top + r.height*.64) };
  })()`);
  const dragging = 'document.querySelector("#game").classList.contains("orbiting")';
  const aircraftRelativeOrbit = `(() => {
    const pose=${flightViewExpression('orbit')};
    if (!pose) return false;
    const {x,y,z,yaw}=pose.aircraft;
    const [dx,dy,dz]=pose.camera.eye.map((value,i)=>value-[x,y,z][i]);
    return dx*Math.cos(yaw)-dz*Math.sin(yaw)>8 && dy>12 && pose;
  })()`;
  let pressed = false;
  let point = start;
  const mouse = (type, where, button, buttons, clickCount = 0) => cdp.call('Input.dispatchMouseEvent', {
    type, ...where, button, buttons, clickCount, pointerType: 'mouse',
  });
  const release = async () => {
    if (!pressed) return;
    if (touch) await cdp.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    else await mouse('mouseReleased', point, 'left', 0, 1);
    pressed = false;
  };
  await traceFlightPointer();
  let orbit, trace;
  try {
    orbit = await flightInput(async () => {
      await release();
      point = start;
      if (!touch) await mouse('mouseMoved', start, 'none', 0);
      assert.equal(await evaluate(`document.elementFromPoint(${start.x}, ${start.y})?.id`), 'game', 'orbit must start on the canvas');
      if (touch) await cdp.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...start, id: 32 }] });
      else await mouse('mousePressed', start, 'left', 1, 1);
      pressed = true;
      await waitFor(`${dragging} || stuntRacer.observe().phase !== "racing"`, 4000);
      if (!await evaluate(dragging)) return;
      for (let step = 1; step <= 5; step++) {
        point = { x: start.x + 22 * step, y: start.y - Math.round(78 * step / 5) };
        if (touch) await cdp.call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, id: 32 }] });
        else await mouse('mouseMoved', point, 'none', 1);
        await sleep(32);
      }
    }, `${dragging} && ${aircraftRelativeOrbit}`);
    await onOrbit?.();
  } finally {
    await release();
    trace = await evaluate(`(() => {
      const { events, controller } = window.__qualificationPointerTrace;
      controller.abort();
      delete window.__qualificationPointerTrace;
      return events;
    })()`);
    (evidence.flightPointerTraces ??= []).push({ touch, events: trace });
  }
  const down = trace.findLast(event => event.type === 'pointerdown' && event.target === 'game');
  assert.ok(down?.trusted && down.pointerType === (touch ? 'touch' : 'mouse'), 'trusted pointerdown must reach the canvas');
  const heldMoves = trace.slice(trace.lastIndexOf(down)).filter(event => event.type === 'pointermove' &&
    event.pointerId === down.pointerId && event.target === 'game' && event.trusted && event.orbiting &&
    (event.buttons & 1) && (event.x !== down.x || event.y !== down.y));
  assert.ok(heldMoves.length >= 2, 'the canvas must receive several trusted held pointer moves');
  await waitFor(`!(${dragging})`, 4000);
  return orbit;
}

async function orbitFlightWithPointer(touch) {
  const orbit = await holdFlightPointerOrbit(touch);
  const centered = await flightView('forward', () => touch ? touchTap('flight-view-reset') : click('flight-view-reset'));
  const { x: cx, z: cz, yaw: heading } = centered.aircraft;
  const ahead = (centered.camera.eye[0] - cx) * Math.sin(heading) + (centered.camera.eye[2] - cz) * Math.cos(heading);
  assert.ok(ahead < -20, 'Center View restores the chase eye behind the aircraft');
  return { orbit, centered };
}

async function verifyFlightThrottle() {
  await flightInput(() => virtualPad(), 'Boolean(stuntRacer.diagnostics().controller)');
  const trigger = value => async () => {
    await virtualPad();
    await sleep(100);
    await virtualPad(value);
  };
  const before = await evaluate(throttleSetting);
  await flightInput(trigger({ 7: 0.7 }), `${throttleSetting} >= ${before + 17}`);
  await virtualPad();
  const raised = await evaluate(throttleSetting);
  await flightInput(null, `Math.abs(${flightAircraft}.throttle - ${raised / 100}) < .035`);
  assert.equal(await evaluate(throttleSetting), raised, 'RT release retains the setting and reaches actual power');
  await flightInput(trigger({ 6: 0.7 }), `${throttleSetting} <= ${raised - 13}`);
  await virtualPad();
  const lowered = await evaluate(throttleSetting);
  await flightInput(null, `Math.abs(${flightAircraft}.throttle - ${lowered / 100}) < .035`);
  assert.equal(await evaluate(throttleSetting), lowered, 'LT release retains the lowered setting');
  await flightView('forward');
  await holdFlightPointerOrbit(false, async () => {
    await evaluate('window.__qualificationPad.buttons[7]={pressed:true,value:1}; window.dispatchEvent(new Event("blur"))');
    await waitFor('stuntRacer.observe().phase === "paused"');
    assert.equal(await evaluate('document.querySelector("#game").classList.contains("orbiting")'), false, 'blur ends a held orbit drag');
  });
  const paused = (await observe()).flight;
  assert.equal(await evaluate(throttleSetting), lowered, 'blur preserves the deliberate power setting');
  await click('resume-button');
  await waitFor('stuntRacer.observe().phase === "racing"');
  await flightView('forward');
  await sleep(500);
  assert.equal(await evaluate(throttleSetting), lowered, 'resuming with a held trigger must not advance throttle');
  const resumed = (await observe()).flight;
  assert.ok(resumed.time > paused.time && Math.abs(resumed.aircraft.throttle - lowered / 100) < .04);
  await evaluate('Object.defineProperty(navigator,"getGamepads",{configurable:true,value:()=>[]});');
  return { before, raised, lowered, paused, resumed };
}

async function verifyFlight() {
  await select('game-mode', 'flight');
  await waitFor('stuntRacer.diagnostics().ready && stuntRacer.observe().flight?.phase === "ready"');
  const diagnostics = await evaluate('stuntRacer.diagnostics()');
  assert.equal(diagnostics.compatibility.vehicleMode, 'flight');
  assert.equal(diagnostics.compatibility.physicsProfile, 'authored-flight');
  assert.equal(diagnostics.compatibility.qualification, 'authored-flight-prototype-not-original-port');
  assert.equal(diagnostics.compatibility.originalStockParity, false);
  assert.equal(diagnostics.selectedTrack, 'flight:interceptor-bay');
  assert.equal(await evaluate('document.querySelector("#physics-mode").disabled'), false);
  const runway = (await observe()).flight.aircraft;
  assert.equal(runway.onGround, true);
  assert.equal(runway.gearDown, true);
  if (diagnostics.camera !== 'chase') await tap('KeyC');
  await screenshot('10-flight-runway-ready.png');
  await click('air-start-button');
  await waitFor('["racing","paused"].includes(stuntRacer.observe().phase)');
  await flightInput(null, `${flightAircraft}.y > 250 && stuntRacer.diagnostics().audioState === "running" && stuntRacer.diagnostics().audioRms > 0.0001`);
  const airStart = (await observe()).flight.aircraft;
  assert.ok(Math.abs(airStart.throttle - .35) < .01, 'Air Start initializes the power lever to the actual air-start setting');
  await selectFlightCamera('cockpit');
  const cockpitViews = await verifyCockpitFlightViews();
  await flightView('left', () => tap('Digit4'));
  const rightBank = await bankFlight('KeyD', 1);
  const leftBank = await bankFlight('ArrowLeft', -1);
  await selectFlightCamera('chase');
  const orbit = await orbitFlightWithPointer(false);
  const throttle = await verifyFlightThrottle();
  evidence.flight = { airStart, cockpitViews, rightBank, leftBank, orbit, throttle };
  await tap('KeyR');
  await waitFor('stuntRacer.observe().phase === "ready" && document.body.dataset.phase === "ready"');
  await click('start-button');
  await waitFor('stuntRacer.observe().phase === "racing"', 12000);
  await key('Equal', true, '=');
  await driveUntil('stuntRacer.observe().flight.aircraft.throttle > 0.98', 15000, [['Equal', '=']]);
  await key('Equal', false, '=');
  const wheelTime = (await observe()).flight.time + .4;
  const ground = await flightInput(() => key('KeyD', true), `${flightAircraft}.speed > 16
    && stuntRacer.observe().flight.time >= ${wheelTime} && {jet:${flightAircraft}, bank:${flightBank}}`, 45000);
  await key('KeyD', false);
  assert.equal(ground.jet.onGround, true);
  assert.ok(Math.abs(ground.bank) < .015, 'Modern ailerons do not bank the jet on wheels');
  await flightInput(() => key('KeyE', true), `${flightAircraft}.yaw - ${ground.jet.yaw} > .025`);
  await key('KeyE', false);
  assert.equal(await evaluate(`Math.abs(${flightBank}) < .015`), true, 'rudder steers the rolling jet without banking');
  evidence.flight.ground = ground;
  await driveUntil('stuntRacer.observe().flight.aircraft.speed > 62', 45000);
  await key('KeyS', true);
  await driveUntil('!stuntRacer.observe().flight.aircraft.onGround', 15000, [['KeyS']]);
  await key('KeyS', false);
  await driveUntil(`stuntRacer.observe().flight.aircraft.y > ${runway.y + 5}`, 15000);
  evidence.flight.takeoff = await observe();
  assert.ok(evidence.flight.takeoff.flight.aircraft.y > runway.y + 2, 'real keyboard throttle and elevator must lift the aircraft');
  assert.ok(evidence.flight.takeoff.flight.aircraft.z > runway.z + 100);
  assert.equal(await evaluate('document.querySelector("#speed-unit").textContent'), 'KTS');
  await tap('KeyG');
  await waitFor('!stuntRacer.observe().flight.aircraft.gearDown');
  await key('Space', true);
  await sleep(600);
  assert.equal((await observe()).flight.aircraft.afterburner, true);
  await key('Space', false);
  await key('KeyD', true);
  await sleep(450);
  await key('KeyD', false);
  evidence.flight.banked = await observe();
  assert.ok(evidence.flight.banked.flight.aircraft.up.x > 0.1, 'right roll must really lower the right wing');
  assert.ok(evidence.flight.banked.flight.aircraft.fuel < 1);
  await screenshot('11-flight-bank-and-afterburner.png');
  await tap('KeyC');
  await waitFor('stuntRacer.diagnostics().camera === "cockpit"');
  await screenshot('12-flight-cockpit.png');
  await click('pause-button');
  await waitFor('stuntRacer.observe().phase === "paused"');
  const paused = (await observe()).flight;
  await sleep(250);
  assert.deepEqual((await observe()).flight, paused, 'pause must freeze the actual aircraft, fuel and flight clock');
  await cdp.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await cdp.call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await touchTap('help-button');
  await touchTap('flight-air-start');
  await waitFor('stuntRacer.observe().phase === "racing" && document.body.dataset.phase === "racing" && stuntRacer.observe().flight.aircraft.y > 250 && document.querySelector("#touch-steering").getBoundingClientRect().width > 0');
  const before = (await observe()).flight.aircraft;
  const pad = await evaluate('(() => {const r=document.querySelector("#touch-steering").getBoundingClientRect();return {x:r.x+r.width*.6,y:r.y+r.height*.33,id:10};})()');
  const gas = await evaluate('(() => {const r=document.querySelector("#touch-throttle-up").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,id:20};})()');
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pad, gas] });
  await sleep(650);
  evidence.flight.touch = await observe();
  assert.ok(evidence.flight.touch.flight.aircraft.forward.y > before.forward.y + 0.02, 'touch stick up must actually pitch the aircraft up');
  assert.ok(evidence.flight.touch.flight.aircraft.up.x > before.up.x + 0.03, 'touch stick right must bank the aircraft');
  await releaseTouch(pad, [gas]);
  await driveUntil(`${flightAircraft}.throttle > .9`, 10000);
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...gas, y: gas.y - 42 }] });
  await driveUntil(`${flightAircraft}.afterburner`, 10000);
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await driveUntil(`!${flightAircraft}.afterburner && ${flightAircraft}.throttle > .98`, 10000);
  assert.equal(await evaluate(throttleSetting), 100, 'afterburner release must not return to the air-start throttle');
  const trimDown = await evaluate('(() => {const r=document.querySelector("#touch-throttle-down").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,id:21};})()');
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [trimDown] });
  await driveUntil(`${throttleSetting} <= 76`, 10000);
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const trimmed = await evaluate(throttleSetting);
  assert.ok(trimmed > 45 && trimmed <= 76);
  await driveUntil(`Math.abs(${flightAircraft}.throttle - ${trimmed / 100}) < .035`, 10000);
  assert.equal(await evaluate(throttleSetting), trimmed, 'touch power-down keeps its new setting in the actual flying model');
  evidence.flight.touchThrottle = { trimmed, actual: (await observe()).flight.aircraft.throttle };
  assert.ok(cockpitLook(await flightView('rear', () => touchTap('flight-look-rear'))).forward < -0.98);
  assert.ok(cockpitLook(await flightView('forward', () => touchTap('flight-view-reset'))).forward > 0.98);
  await selectFlightCamera('chase', true);
  evidence.flight.touchOrbit = await orbitFlightWithPointer(true);
  await selectFlightCamera('cockpit', true);
  await touchTap('touch-gear');
  await waitFor('!stuntRacer.observe().flight.aircraft.gearDown');
  await screenshot('13-flight-phone-touch.png');
  await cdp.call('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
  await sleep(200);
  const layout = await evaluate(`(() => {
    const r=document.querySelector("#touch-steering").getBoundingClientRect();
    const p=document.querySelector(".touch-pedal-group").getBoundingClientRect();
    return {width:innerWidth,scroll:document.documentElement.scrollWidth,left:r.left,right:r.right,pedalsLeft:p.left,pedalsRight:p.right};
  })()`);
  assert.equal(layout.scroll, 844);
  assert.ok(layout.left >= 0 && layout.right + 8 < layout.pedalsLeft && layout.pedalsRight <= 844);
  await screenshot('14-flight-landscape.png');
  await touchTap('touch-recover');
  await waitFor('stuntRacer.observe().phase === "ready" && stuntRacer.observe().flight.recoveries > 0');
  assert.equal((await observe()).flight.aircraft.onGround, true);
  await cdp.call('Emulation.clearDeviceMetricsOverride');
  await cdp.call('Emulation.setTouchEmulationEnabled', { enabled: false });
  await select('game-mode', 'time-attack');
  await waitFor('stuntRacer.diagnostics().ready && !stuntRacer.observe().flight');
  assert.equal((await evaluate('stuntRacer.diagnostics()')).compatibility.physicsProfile, 'authored');
  assert.equal((await observe()).ghost.duration, 0, 'vehicle switching must not leak a race ghost into a fresh driving session');
}

async function verifyOriginalFlight() {
  const zip = process.env.STUNT_ORIGINAL_ZIP;
  const configured = await evaluate('stuntRacer.diagnostics().originalFlightConfigurationAvailable');
  if (!zip && !configured) {
    if (process.env.STUNT_REQUIRE_ORIGINAL_FLIGHT === '1') assert.fail('Original-flight qualification requires the actual supplied disk/package.');
    evidence.originalFlight = { requested: false, reason: 'No external original disk/package configured.' };
    return;
  }
  if (zip) {
    await click('help-button');
    await chooseFile('import-flight-button', resolve(zip));
  } else await select('game-mode', 'flight-original');
  await waitFor('stuntRacer.diagnostics().ready && stuntRacer.diagnostics().compatibility.flightSourceActive', 90000);
  const initial = await evaluate('stuntRacer.diagnostics()');
  assert.equal(initial.compatibility.physicsProfile, 'amiga-flight-source-compatible');
  assert.equal(initial.compatibility.simulationStepSeconds, 0.125);
  assert.equal(initial.compatibility.originalStockParity, false);
  assert.equal(initial.compatibility.originalFlightIdentity.requiredTablesValidated, true);
  assert.equal(initial.compatibility.originalFlightIdentity.contactGeometryValidated, true);
  assert.equal(initial.compatibility.originalFlightIdentity.executableSha256,
    '38b6e1f331460aa4939690173d95c38b105d1d089226359a4c8655052ea29ab5');
  assert.ok(initial.flightWorld.sourceSurfaces > 100 && initial.flightWorld.sourceObjects > 0);
  assert.equal((await observe()).flight.display.altitudeFeet, 5);
  assert.equal((await observe()).flight.display.headingDegrees, 28);
  assert.equal(await evaluate('document.querySelector("#physics-mode").value'), 'flight-original');
  await screenshot('15-original-amiga-runway.png');
  await click('start-button');
  await driveUntil('stuntRacer.observe().phase === "racing"', 20000);
  await key('Equal', true, '=');
  await driveUntil('stuntRacer.observe().flight.aircraft.throttle > 0.99', 30000, [['Equal', '=']]);
  await key('Equal', false, '=');
  await driveUntil('stuntRacer.observe().flight.display.speedKnots > 130', 45000);
  await key('KeyS', true);
  await driveUntil('!stuntRacer.observe().flight.aircraft.onGround', 15000, [['KeyS']]);
  await key('KeyS', false);
  await driveUntil('stuntRacer.observe().flight.aircraft.y > 6', 15000);
  const takeoff = await observe();
  assert.ok(takeoff.flight.aircraft.fuel < 1);
  await tap('KeyG');
  await waitFor('!stuntRacer.observe().flight.aircraft.gearDown');
  await tap('KeyK');
  await waitFor('stuntRacer.observe().flight.configuration.hookDown');
  await key('Space', true);
  await driveUntil('stuntRacer.observe().flight.aircraft.afterburner', 10000, [['Space']]);
  await key('Space', false);
  await screenshot('16-original-amiga-airborne.png');
  await click('help-button');
  await waitFor('stuntRacer.observe().phase === "paused"');
  const frozen = (await observe()).flight;
  await sleep(250);
  assert.deepEqual((await observe()).flight, frozen);
  await click('flight-carrier-start');
  await waitFor('stuntRacer.observe().phase === "ready" && document.body.dataset.phase === "ready"');
  const deck = await observe();
  assert.equal(deck.flight.configuration.onCarrier, true);
  assert.equal(deck.flight.display.altitudeFeet, 145);
  await screenshot('17-original-carrier-deck.png');
  await click('start-button');
  await driveUntil('stuntRacer.observe().phase === "racing"', 20000);
  await key('Equal', true, '=');
  await driveUntil('stuntRacer.observe().flight.aircraft.throttle > 0.99', 30000, [['Equal', '=']]);
  await key('Equal', false, '=');
  await driveUntil('stuntRacer.observe().flight.display.speedKnots > 80', 20000);
  const catapult = await observe();
  assert.ok(Math.hypot(catapult.player.x - deck.player.x, catapult.player.z - deck.player.z) > 5);
  await screenshot('18-original-carrier-launch.png');
  await click('help-button');
  await select('physics-mode', 'modern');
  await waitFor('stuntRacer.diagnostics().ready && stuntRacer.diagnostics().compatibility.physicsProfile === "authored-flight"');
  await click('help-button');
  await select('physics-mode', 'flight-original');
  await waitFor('stuntRacer.diagnostics().ready && stuntRacer.diagnostics().compatibility.flightSourceActive');
  await click('help-button');
  await click('flight-hook-button');
  await waitFor('stuntRacer.observe().flight.configuration.hookDown');
  await click('flight-hook-button');
  await waitFor('!stuntRacer.observe().flight.configuration.hookDown');
  await click('close-help');
  if (zip) {
    const invalid = Buffer.from(await readFile(zip));
    invalid[14] ^= 1;
    const path = resolve(output, 'damaged-original-disk.zip');
    await writeFile(path, invalid);
    try {
      await click('help-button');
      await chooseFile('import-flight-button', path);
      await waitFor('document.querySelector("#toast").textContent.startsWith("Original disk rejected:")');
      assert.equal((await evaluate('stuntRacer.diagnostics()')).compatibility.flightSourceActive, true);
      await click('close-help');
    } finally { await rm(path); }
  }
  await cdp.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await cdp.call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await touchTap('help-button');
  await touchTap('flight-air-start');
  await driveUntil('stuntRacer.observe().phase === "racing" && document.body.dataset.phase === "racing"', 10000);
  assert.ok(Math.abs((await observe()).flight.aircraft.throttle - .60) < .02, 'original Air Start restores designed thrust');
  await selectFlightCamera('cockpit', true);
  const looks = await verifyCockpitFlightViews();
  const banks = { right: await bankFlight('KeyD', 1), left: await bankFlight('ArrowLeft', -1) };
  await touchTap('help-button');
  await touchTap('flight-air-start');
  await driveUntil('stuntRacer.observe().phase === "racing" && document.body.dataset.phase === "racing"', 10000);
  const beforeTouch = (await observe()).flight.aircraft;
  const pad = await evaluate('(() => {const r=document.querySelector("#touch-steering").getBoundingClientRect();return {x:r.x+r.width*.65,y:r.y+r.height*.33,id:10};})()');
  const gas = await evaluate('(() => {const r=document.querySelector("#touch-throttle-up").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,id:20};})()');
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pad, gas] });
  await driveUntil(`stuntRacer.observe().flight.aircraft.forward.y > ${beforeTouch.forward.y + 0.02} &&
    stuntRacer.observe().flight.aircraft.up.x > ${beforeTouch.up.x + 0.03}`, 10000);
  const touch = await observe();
  await releaseTouch(pad, [gas]);
  await driveUntil(`${throttleSetting} === 100`, 10000);
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...gas, y: gas.y - 42 }] });
  await driveUntil('stuntRacer.observe().flight.aircraft.afterburner', 10000);
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await driveUntil('!stuntRacer.observe().flight.aircraft.afterburner', 10000);
  const gearDown = (await observe()).flight.aircraft.gearDown;
  await touchTap('touch-gear');
  await waitFor(`stuntRacer.observe().flight.aircraft.gearDown === ${!gearDown}`);
  await touchTap('touch-hook');
  await waitFor('stuntRacer.observe().flight.configuration.hookDown');
  await touchTap('help-button');
  await touchTap('flight-air-start');
  await waitFor('stuntRacer.observe().phase === "racing" && document.body.dataset.phase === "racing"');
  await touchTap('touch-hook');
  await waitFor('stuntRacer.observe().flight.configuration.hookDown');
  if ((await evaluate('stuntRacer.diagnostics().camera')) !== 'cockpit') await touchTap('camera-button');
  await waitFor('document.querySelector("#toast").hidden', 10000);
  const layouts = [];
  for (const [width, height, image] of [[390, 844, '19-original-phone-cockpit.png'],
    [844, 390, '20-original-landscape.png'], [1024, 768, '21-original-tablet.png']]) {
    await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    await sleep(200);
    const layout = await evaluate(`(() => {
      const rect=id=>{const r=document.getElementById(id).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
      return {width:innerWidth,scroll:document.documentElement.scrollWidth,
        steer:rect("touch-steering"),gear:rect("touch-gear"),hook:rect("touch-hook")};
    })()`);
    assert.equal(layout.scroll, width, 'original-flight layouts must not overflow horizontally');
    assert.ok(layout.steer.left >= 0 && layout.steer.right + 8 < layout.gear.left);
    for (const rect of [layout.gear, layout.hook])
      assert.ok(rect.width >= 44 && rect.height >= 44 && rect.left >= 0 && rect.right <= width && rect.bottom <= height,
        'original gear and hook must remain separate, reachable touch targets');
    assert.ok(layout.gear.right <= layout.hook.left, 'gear and hook targets must not overlap');
    layouts.push(layout);
    await screenshot(image);
  }
  await touchTap('touch-recover');
  await waitFor('stuntRacer.observe().phase === "ready" && stuntRacer.observe().flight.recoveries > 0');
  await cdp.call('Emulation.clearDeviceMetricsOverride');
  await cdp.call('Emulation.setTouchEmulationEnabled', { enabled: false });
  evidence.originalFlight = { initial, takeoff, deck, catapult, looks, banks, touch, layouts };
  await select('game-mode', 'time-attack');
  await waitFor('stuntRacer.diagnostics().ready && !stuntRacer.observe().flight');
}

async function chooseExperienceMode(mode) {
  if ((await observe()).phase !== 'ready' && !await evaluate('document.querySelector("#help-dialog").open'))
    await click('help-button');
  await select(await evaluate('document.querySelector("#help-dialog").open') ? 'session-mode' : 'game-mode', mode);
  await waitFor(`stuntRacer.diagnostics().ready && document.querySelector("#game-mode").value === ${JSON.stringify(mode)}`);
}

async function verifyGeographicFlight() {
  const configured = await evaluate('stuntRacer.diagnostics().worldFlightConfigurationAvailable');
  if (!configured) {
    assert.notEqual(focus, 'geographic-flight', 'The geographic-flight check requires real hosted elevation data.');
    return;
  }
  const world = 'stuntRacer.diagnostics().geographicFlight';
  const depart = async (id, name) => {
    const phase = (await observe()).phase;
    if (phase !== 'ready') {
      await click('garage-button');
      await waitFor('stuntRacer.observe().phase === "ready"');
    }
    await select('world-departure-menu', id);
    await waitFor(`${world}?.destination === ${JSON.stringify(id)} && stuntRacer.diagnostics().ready`, 30000);
    assert.match(await evaluate('document.querySelector("#circuit-name").textContent'), name);
  };
  await click('world-flight-button');
  await waitFor(`${world}?.destination === "boeing" && ${world}.finest >= 7`, 45000);
  const runway = await observe();
  assert.equal((await evaluate('stuntRacer.diagnostics()')).worldAircraft.id, 'f18');
  assert.equal(runway.flight.aircraft.onGround, true);
  assert.ok(Math.abs(runway.flight.aircraft.y - 8.8) < .02, 'Boeing Field has real runway elevation');
  assert.match(await evaluate('document.querySelector("#start-label").textContent'), /BOEING FIELD/);
  await screenshot('51-world-flight-boeing-field.png');

  await depart('seattle', /SEATTLE/);
  await waitFor(`${world}.finest === 8 && ${world}.buildings >= 1200 && ${world}.visible > 12`, 45000);
  const scenic = await observe();
  assert.equal(scenic.flight.aircraft.onGround, false);
  assert.ok(scenic.flight.aircraft.y > 400 && scenic.flight.aircraft.speed > 120);
  assert.ok(await evaluate('document.querySelector(".world-credit").textContent.includes("OpenStreetMap")'));
  await click('start-button');
  await driveUntil('stuntRacer.observe().phase === "racing" && stuntRacer.observe().flight.time > 4', 24000);
  const flying = await observe();
  assert.ok(Math.hypot(flying.player.x - scenic.player.x, flying.player.z - scenic.player.z) > 40,
    'C# jet actually travels across streamed geography');
  assert.equal(flying.terrainWaiting, false);
  assert.ok(await evaluate('document.querySelector("#map-water").getAttribute("d").length > 100'),
    'the geographic minimap shows real Puget Sound water');
  await screenshot('52-world-flight-seattle.png');
  const seattle = await evaluate(world);
  if ((await evaluate('stuntRacer.diagnostics()')).camera !== 'chase') await tap('KeyC');
  await tap('KeyV');
  const layer = (selector) => `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).display !== "none"`;
  for (const selector of ['.race-timing', '.minimap', '.telemetry', '.speedometer', '#flight-guidance'])
    assert.equal(await evaluate(layer(selector)), false, `${selector} disappears in clean chase view`);
  assert.equal(await evaluate(layer('#pause-button')), true, 'clean view must not remove pause controls');
  assert.equal(await evaluate('document.querySelector("#flight-hud-button").getAttribute("aria-pressed")'), 'false');
  await screenshot('58-world-flight-clean-chase.png');
  await tap('KeyC');
  assert.equal(await evaluate(layer('#flight-guidance')), true, 'the cockpit keeps its own instruments');
  assert.equal(await evaluate(layer('.combiner-metrics')), true);
  assert.match(await evaluate('document.querySelector("#cockpit-mach").textContent'), /^M 0\./);
  assert.equal(await evaluate(layer('#flight-hud-button')), false, 'no nonfunctional chase switch in cockpit');
  await screenshot('59-world-flight-jet-cockpit.png');
  const looks = await verifyCockpitFlightViews();
  await tap('KeyV');
  await tap('KeyC');
  assert.equal(await evaluate(layer('#flight-guidance')), false, 'cockpit keypress does not change the stored chase setting');
  await click('flight-hud-button');
  assert.equal(await evaluate(layer('#flight-guidance')), true, 'the toolbar switch restores flight data');
  const orbit = await orbitFlightWithPointer(false);

  await depart('rainier', /RAINIER/);
  await waitFor(`${world}.finest >= 6 && ${world}.targetElevation > 4150 && ${world}.visible > 15`, 50000);
  const rainier = await evaluate(world);
  assert.ok(rainier.targetElevation < 4430);
  assert.equal(rainier.errors, 0);
  await screenshot('53-world-flight-rainier.png');

  await depart('olympics', /OLYMPIC/);
  await waitFor(`${world}.finest >= 6 && ${world}.targetElevation > 2200`, 45000);
  await screenshot('54-world-flight-olympics.png');
  await depart('cascades', /CASCADES/);
  await waitFor(`${world}.finest >= 6 && ${world}.targetElevation > 2980`, 45000);
  await screenshot('55-world-flight-cascades.png');

  let expanded;
  if (await evaluate('Boolean(document.querySelector("#world-departure-menu option[value=cruise]"))')) {
    await depart('bay', /SAN FRANCISCO/);
    await waitFor(`${world}.finest === 8 && ${world}.landmarks.includes("Golden Gate Bridge")`, 55000);
    await screenshot('60-world-flight-golden-gate.png');
    await depart('san-francisco', /SAN FRANCISCO/);
    await waitFor(`${world}.buildings >= 5000 && ${world}.finest === 8`, 60000);
    const bay = await evaluate(world);
    await screenshot('61-world-flight-san-francisco.png');
    await depart('yosemite', /YOSEMITE/);
    // The valley under the aircraft is 32 m; Half Dome is still a lower LOD at this distance.
    await waitFor(`${world}.finest === 8 && ${world}.targetElevation > 2300`, 55000);
    await screenshot('62-world-flight-yosemite.png');
    const yosemite = await evaluate(world);
    await depart('canyon', /GRAND CANYON/);
    await waitFor(`${world}.finest === 8 && ${world}.targetElevation > 900 && ${world}.targetElevation < 1500`, 55000);
    await screenshot('63-world-flight-grand-canyon.png');
    const canyon = await evaluate(world);

    await depart('cruise', /CASCADES/);
    await click('air-start-button');
    await driveUntil('stuntRacer.observe().phase === "racing"', 20000);
    const cruise = await observe();
    assert.equal(cruise.flight.aircraft.gearDown, false);
    await key('Equal', true);
    await key('Space', true);
    try {
      await driveUntil('stuntRacer.observe().flight.aircraft.speed > 515 && stuntRacer.observe().flight.aircraft.mach > 1.69',
        110000, [['Equal'], ['Space']]);
    } finally {
      await key('Equal', false);
      await key('Space', false);
    }
    const supersonic = (await observe()).flight.aircraft;
    assert.ok(Math.hypot(supersonic.x - cruise.flight.aircraft.x, supersonic.z - cruise.flight.aircraft.z) > 6000);
    assert.match(await evaluate('document.querySelector("#flight-mach").textContent'), /^MACH 1\./);
    assert.equal((await observe()).terrainWaiting, false);
    await screenshot('64-world-flight-supersonic.png');
    expanded = { bay, yosemite, canyon, supersonic };
  }

  await depart('new-york', /NEW YORK/);
  await waitFor(`${world}.finest === 2`, 45000);
  assert.equal((await evaluate(world)).buildings, 0, 'Seattle building detail is not misrepresented as nationwide');
  await depart('denali', /ALASKA/);
  await waitFor(`${world}.finest === 2 && ${world}.targetElevation > 4600`, 45000);
  const alaska = await evaluate(world);
  await screenshot('56-world-flight-alaska.png');
  await depart('mauna-loa', /HAWAII/);
  await waitFor(`${world}.finest === 2 && ${world}.targetElevation > 3750`, 45000);
  const hawaii = await evaluate(world);
  await screenshot('57-world-flight-hawaii.png');
  await chooseExperienceMode('flight');
  assert.equal(await evaluate('stuntRacer.diagnostics().compatibility.physicsProfile'), 'authored-flight');
  assert.equal(await evaluate(world), null, 'leaving geographic flight must release that scene');
  if (await evaluate('stuntRacer.diagnostics().originalFlightConfigurationAvailable')) {
    await chooseExperienceMode('flight-original');
    assert.equal(await evaluate('stuntRacer.diagnostics().compatibility.flightSourceActive'), true);
    assert.ok(await evaluate('stuntRacer.diagnostics().flightWorld.sourceObjects >= 400'));
  }
  await chooseExperienceMode('time-attack');
  evidence.geographicFlight = { seattle, looks, orbit, rainier, alaska, hawaii, runwayAltitude: runway.flight.aircraft.y, expanded };
}

async function setFlightPhone(enabled) {
  if (enabled) {
    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
    await cdp.call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await select('touch-mode', 'on');
  } else {
    await select('touch-mode', 'off');
    await cdp.call('Emulation.clearDeviceMetricsOverride');
    await cdp.call('Emulation.setTouchEmulationEnabled', { enabled: false });
  }
}

async function verifyTouchTargets(ids) {
  const targets = await evaluate(`${JSON.stringify(ids)}.map(id => {
    const element = document.getElementById(id), r = element.getBoundingClientRect();
    return {id, width:r.width, height:r.height, left:r.left, right:r.right, top:r.top, bottom:r.bottom,
      inside:r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      reachable: document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest("button") === element};
  })`);
  for (const rect of targets)
    assert.ok(rect.width >= 44 && rect.height >= 44 && rect.inside && rect.reachable,
      `${rect.id} must be a reachable phone target (${JSON.stringify(rect)})`);
  for (const [i, a] of targets.entries())
    for (const b of targets.slice(i + 1))
      assert.ok(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom,
        `${a.id} must not overlap ${b.id}`);
  return targets;
}

async function verifyFlightTraining() {
  const range = 'stuntRacer.observe().flight.training';
  await chooseExperienceMode('flight-training');
  const initial = await evaluate(range);
  const drone = initial.props.find(prop => prop.kind === 'drone');
  const beacon = initial.props.find(prop => prop.kind === 'beacon');
  assert.ok(drone && beacon);
  assert.equal(await evaluate('Boolean(stuntRacer.world().geography || stuntRacer.world().sourceWorld)'), false);
  await tap('KeyT');
  assert.deepEqual(await evaluate(range), initial, 'the ready range does not accept a scan');
  await screenshot('70-flight-training-briefing.png');
  await click('start-button');
  await driveUntil(`${range}.inRangeId === ${JSON.stringify(drone.id)}`, 15000);
  const near = (await observe()).flight;
  assert.equal(near.aircraft.onGround, false);
  assert.notDeepEqual(near.training.props.find(prop => prop.id === drone.id).position, drone.position);
  assert.deepEqual(near.training.props.find(prop => prop.id === beacon.id).position, beacon.position);
  await tap('KeyP');
  await waitFor('stuntRacer.observe().phase === "paused"');
  const paused = (await observe()).flight;
  await tap('KeyT');
  await sleep(220);
  assert.deepEqual((await observe()).flight, paused, 'pause blocks scans and freezes drone motion and countdown');
  await click('resume-button');
  await flightInput(() => tap('KeyT'), `${range}.score === 1`);
  const firstScan = await evaluate(range);
  assert.ok(firstScan.props.find(prop => prop.id === drone.id).tagged);
  assert.equal(firstScan.props.find(prop => prop.id === beacon.id).tagged, false);
  assert.match(await evaluate('document.querySelector("#training-score").textContent'), /1 TAGGED \/ 1 LEFT/);
  await screenshot('71-flight-training-drone-tagged.png');

  await tap('KeyP');
  await waitFor('stuntRacer.observe().phase === "paused"');
  await setFlightPhone(true);
  await touchTap('resume-button');
  await waitFor('stuntRacer.observe().phase === "racing"');
  const scanLayout = await verifyTouchTargets(['training-scan-button', 'flight-view-reset']);
  await driveUntil(`${range}.inRangeId === ${JSON.stringify(beacon.id)} && ${range}.cooldownSeconds === 0`, 15000);
  await screenshot('72-flight-training-touch-scan.png');
  await touchTap('training-scan-button');
  await waitFor('stuntRacer.observe().phase === "finished"');
  const clear = (await observe()).flight;
  assert.equal(clear.aircraft.crashed, false);
  assert.equal(clear.training.score, 2);
  assert.ok(clear.training.props.find(prop => prop.id === beacon.id).tagged);
  assert.match(await evaluate('document.querySelector("#finish-title").textContent'), /RANGE CLEAR/);
  await screenshot('73-flight-training-clear.png');
  await touchTap('again-button');
  await waitFor(`stuntRacer.observe().phase === "racing" && ${range}.score === 0`);
  assert.equal((await observe()).flight.aircraft.onGround, false);
  await touchTap('garage-button');
  await waitFor(`stuntRacer.observe().phase === "ready" && ${range}.remaining === 2`);
  await setFlightPhone(false);

  await chooseExperienceMode('flight');
  await click('air-start-button');
  await driveUntil('stuntRacer.observe().phase === "racing"', 10000);
  await tap('KeyT');
  assert.equal((await observe()).flight.training, undefined);
  assert.equal(await evaluate('document.querySelector("#training-scan-button").hidden'), true);
  assert.equal(await evaluate('stuntRacer.diagnostics().failed'), false);
  await click('garage-button');
  await chooseExperienceMode('time-attack');
  evidence.flightTraining = { firstScan, clear, scanLayout };
}

async function verifyWorldFlightSettings() {
  if (!await evaluate('stuntRacer.diagnostics().worldFlightConfigurationAvailable')) {
    assert.notEqual(focus, 'world-flight-settings', 'World Flight settings require the hosted terrain ZIP.');
    return;
  }
  const world = 'stuntRacer.diagnostics().geographicFlight';
  const aircraft = 'stuntRacer.diagnostics().worldAircraft';
  const labels = 'stuntRacer.diagnostics().landmarkLabels';
  const depart = async id => {
    await select('world-departure-menu', id);
    await waitFor(`${world}?.destination === ${JSON.stringify(id)} && stuntRacer.diagnostics().ready`, 45000);
  };
  await click('world-flight-button');
  await waitFor(`${world} && stuntRacer.diagnostics().ready`, 45000);
  await depart('seattle');
  const f18 = await evaluate(aircraft);
  assert.equal(f18.id, 'f18');
  assert.deepEqual(await evaluate('Array.from(document.querySelector("#world-aircraft-menu").options, option => option.value)'),
    ['f18', 'f14', 'f15', 'sr71']);
  assert.equal(await evaluate(`${labels}.enabled`), false);
  await select('world-aircraft-menu', 'f15');
  await waitFor(`${aircraft}.id === "f15" && stuntRacer.diagnostics().ready`, 45000);
  const f15 = await evaluate(aircraft);
  assert.ok(f15.maximumMach > f18.maximumMach);
  assert.equal(await evaluate(`${world}.renderedAircraftId`), 'f15');
  await waitFor(`${world}.roadMeshes > 0`, 45000);
  assert.equal(await evaluate(`${world}.roadStyle`), 'terrain');
  await screenshot('74-world-flight-aircraft-garage.png');

  if ((await evaluate('stuntRacer.diagnostics()')).camera !== 'chase') await tap('KeyC');
  await click('air-start-button');
  await driveUntil('stuntRacer.observe().phase === "racing"', 12000);
  assert.equal(await evaluate('document.querySelector("#world-aircraft-menu").disabled'), true);
  await select('world-aircraft-menu', 'f14');
  assert.equal(await evaluate(`${aircraft}.id`), 'f15', 'changing a disabled control must not reset a live flight');
  await flightInput(() => click('world-label-button'), `${labels}.visible.includes("Space Needle")`);
  const names = await evaluate(`${labels}.visible`);
  assert.ok(names.length <= 6 && new Set(names).size === names.length);
  assert.equal(await evaluate(`(() => {
    const rects = [...document.querySelectorAll(".flight-landmark-label:not([hidden])")].map(e=>e.getBoundingClientRect());
    return rects.every((a,i)=>a.left>=0 && a.top>=0 && a.right<=innerWidth && a.bottom<=innerHeight &&
      rects.slice(i+1).every(b=>a.right<=b.left || a.left>=b.right || a.bottom<=b.top || a.top>=b.bottom));
  })()`), true, 'on-screen landmark names are in bounds and do not overlap');
  await flightInput(() => tap('KeyV'), `!stuntRacer.diagnostics().flightHud && ${labels}.visible.includes("Space Needle")`);
  await screenshot('75-world-flight-landmark-labels.png');
  await flightView('rear', () => tap('Digit2'));
  await flightInput(null, `${labels}.visible.length === 0`);
  await flightView('forward', () => tap('Digit5'));
  await flightInput(() => click('world-road-button'), `${world}.roadStyle === "map" && ${world}.roadMeshes > 0`);
  const mapRoads = await evaluate(world);
  await screenshot('76-world-flight-map-roads.png');
  await flightInput(() => click('world-label-button'), `!${labels}.enabled && document.querySelector("#flight-landmark-labels").hidden`);
  await flightInput(() => click('world-road-button'), `${world}.roadStyle === "terrain" && ${world}.roadMeshes > 0`);
  await tap('KeyV');

  await click('garage-button');
  await waitFor('stuntRacer.observe().phase === "ready"');
  await setFlightPhone(true);
  await touchTap('air-start-button');
  await driveUntil('stuntRacer.observe().phase === "racing"', 12000);
  await selectFlightCamera('cockpit', true);
  const sceneryLayout = await verifyTouchTargets(['flight-look-left', 'flight-view-reset', 'flight-look-rear',
    'flight-look-right', 'world-label-button', 'world-road-button']);
  await flightInput(() => touchTap('world-label-button'), `${labels}.enabled`);
  await flightInput(() => touchTap('world-road-button'), `${world}.roadStyle === "map"`);
  await screenshot('77-world-flight-touch-scenery.png');
  await touchTap('garage-button');
  await waitFor('stuntRacer.observe().phase === "ready"');
  await setFlightPhone(false);
  await select('world-aircraft-menu', 'sr71');
  await waitFor(`${aircraft}.id === "sr71" && stuntRacer.diagnostics().ready`, 45000);
  await depart('cruise');
  const sr71 = await evaluate(aircraft);
  assert.ok(sr71.maximumMach > f15.maximumMach);
  assert.equal(await evaluate(`${world}.renderedAircraftId`), 'sr71', 'the new departure keeps the selected airframe');
  assert.match(await evaluate('document.querySelector("#menu-intro").textContent'), /high-altitude cruise.*afterburner/);
  assert.ok((await observe()).flight.aircraft.y > 8000);
  await depart('denali');
  assert.equal(await evaluate(`${aircraft}.id`), 'sr71');
  await click('air-start-button');
  await driveUntil('stuntRacer.observe().phase === "racing"', 12000);
  await tap('KeyT');
  assert.equal(await evaluate('document.querySelector("#world-road-button").hidden && document.querySelector("#world-road-button").disabled'), true);
  assert.equal(await evaluate(`${world}.roadMeshes`), 0);
  assert.equal((await observe()).flight.training, undefined, 'World Flight has no scanner or practice props');
  assert.equal(await evaluate('stuntRacer.diagnostics().failed'), false);
  await click('garage-button');
  await chooseExperienceMode('time-attack');
  evidence.worldFlightSettings = { f18, f15, sr71, names, mapRoads, sceneryLayout };
}

async function verifyWorldFlightSpeed() {
  const diagnostics = 'stuntRacer.diagnostics()';
  const world = `${diagnostics}.geographicFlight`;
  assert.equal(await evaluate(`${diagnostics}.worldFlightConfigurationAvailable`), true, 'World Flight speed requires the hosted terrain ZIP.');
  await click('world-flight-button');
  await waitFor(`${world} && ${diagnostics}.ready`, 45000);
  await select('world-departure-menu', 'cruise');
  await waitFor(`${world}?.destination === 'cruise' && ${diagnostics}.ready`, 45000);
  await select('world-aircraft-menu', 'sr71');
  await waitFor(`${world}?.destination === 'cruise' && ${world}.renderedAircraftId === 'sr71' &&
    ${diagnostics}.worldAircraft.id === 'sr71' && ${diagnostics}.ready`, 45000);
  const airframe = await evaluate(`${diagnostics}.worldAircraft`);
  assert.ok((await observe()).flight.aircraft.y > 8000);
  await click('air-start-button');
  await driveUntil('stuntRacer.observe().phase === "racing"', 12000);
  const cruise = (await observe()).flight.aircraft;
  const displacement = `Math.hypot(${flightAircraft}.x - ${JSON.stringify(cruise.x)},
    ${flightAircraft}.z - ${JSON.stringify(cruise.z)})`;
  const power = [['Equal', '='], ['Space']];
  let powered;
  try {
    for (const [code, value] of power) await key(code, true, value);
    await driveUntil(`${flightAircraft}.afterburner && ${flightAircraft}.mach > 3.08
      && ${displacement} > 8000 && !stuntRacer.observe().terrainWaiting`, 150000, power);
    powered = await observe();
  } finally {
    for (const [code, value] of power) await key(code, false, value);
  }
  const fast = powered.flight.aircraft;
  const kilometres = Math.hypot(fast.x - cruise.x, fast.z - cruise.z) / 1000;
  assert.ok(fast.mach > 3.08 && kilometres > 8, 'the selected SR-71 reaches Mach 3 under public flight input');
  await screenshot('78-world-flight-sr71-mach3.png');
  evidence.worldFlightSpeed = { airframe, start: cruise, aircraft: fast, time: powered.time, kilometres };
}

async function verifyStuntsLoop(mode = 'stunts') {
  const hard = mode === 'hard-driving';
  await chooseExperienceMode(mode);
  assert.equal((await evaluate('stuntRacer.diagnostics()')).spatialDriving, true);
  if (hard) assert.ok((await observe()).trial?.checkpointCount >= 8, 'Hard Drivin needs an actual timed checkpoint challenge');
  if ((await evaluate('stuntRacer.diagnostics().camera')) !== 'chase') await tap('KeyC');
  await screenshot(hard ? '36-hard-drivin-loop-course.png' : '38-stunts-loop-park.png');
  await click('start-button');
  await driveUntil('stuntRacer.observe().phase === "racing"', 20000);
  await key('KeyW', true);
  await key('Space', true);
  const { course, length } = await evaluate('stuntRacer.track()');
  const loopDistance = `(${course.loopStart} - stuntRacer.observe().progress * ${length})`;
  await driveUntil(`${loopDistance} > 18 && ${loopDistance} < 32`, 15000, [['KeyW'], ['Space']]);
  await screenshot(hard ? '36b-hard-drivin-loop-approach.png' : '38b-stunts-loop-approach.png');
  await driveUntil('Math.abs(stuntRacer.observe().player.pitch)>1.2 && stuntRacer.observe().player.y>15', 25000,
    [['KeyW'], ['Space']]);
  await screenshot(hard ? '37-hard-drivin-driving-the-loop.png' : '39-stunts-driving-the-loop.png');
  await driveUntil('stuntRacer.observe().stunt.loopsCompleted >= 1', 20000, [['KeyW'], ['Space']]);
  await key('KeyW', false);
  await key('Space', false);
  const driven = await observe();
  evidence.experiences[hard ? 'hardDriving' : 'stuntsLoop'] = driven;
  assert.ok(driven.stunt.score > 0);
  assert.equal(driven.recoveries, 0, 'a scored loop must be driven without recovery or a fake animation');
  await screenshot(hard ? '37b-hard-drivin-loop-cleared.png' : '40-stunts-loop-cleared.png');
  const page = await evaluate('performance.timeOrigin');
  await click('garage-button');
  await waitFor('stuntRacer.observe().phase === "ready" && document.body.dataset.phase === "ready"');
  assert.equal(await evaluate('performance.timeOrigin'), page, 'Garage must not reload the browser');
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#menu")).display !== "none"'), true);
}

async function verifyOriginalWorldScene() {
  await chooseExperienceMode('flight-original');
  const original = await evaluate('stuntRacer.diagnostics()');
  assert.ok(original.flightWorld.sourceObjects >= 400, 'original scenery must include the newly materialized source models');
  assert.ok((await observe()).flight.activity.actors.length >= 12);
  assert.ok(await evaluate('document.querySelector("#map-road").getAttribute("d").length > 1000'),
    'the original map must show real coastlines, not only a bounding rectangle');
  await screenshot('41-completed-original-airfield.png');
  await click('landmark-tour-button');
  await driveUntil('stuntRacer.observe().phase === "racing" && stuntRacer.observe().flight.aircraft.y>100', 15000);
  await sleep(500);
  const bridgeView = await evaluate(`(() => {
    const world=stuntRacer.world(), mesh=world.sourceWorld.objects.find(o=>o.name==="Original scenery 48");
    const m=window.__renderedViewProjection;
    return {faces:mesh.faces.length,visible:mesh.vertices.filter(p=>{
      const w=m[3]*p.x+m[7]*p.y+m[11]*p.z+m[15];
      return w>0&&Math.abs((m[0]*p.x+m[4]*p.y+m[8]*p.z+m[12])/w)<1&&
        Math.abs((m[1]*p.x+m[5]*p.y+m[9]*p.z+m[13])/w)<1;
    }).length};
  })()`);
  assert.ok(bridgeView.faces > 10 && bridgeView.visible > 10, 'the actual original bridge must be present in the rendered camera');
  await ensureRacing();
  await driveUntil('stuntRacer.observe().flight.time>0.25', 10000);
  evidence.experiences.originalWorld = { info: original, tour: await observe(), bridgeView };
  await screenshot('42-original-suspension-bridge-tour.png');
}

async function verifyDrivingCamera() {
  const camera = 'stuntRacer.diagnostics().driveCamera', state = 'stuntRacer.observe()';
  const held = 'document.getElementById("game").classList.contains("orbiting")';
  const view = (mode, name) => waitFor(`${camera}?.mode === '${mode}' && ${camera}.view === '${name}' && ${camera}`);
  await chooseExperienceMode('free-roam');
  await click('start-button');
  await driveUntil(`${state}.phase === 'racing'`, 15000);
  const { player } = await observe();
  const ahead = (point, origin) => (point[0] - origin[0]) * Math.sin(player.yaw) + (point[2] - origin[2]) * Math.cos(player.yaw);
  const mouse = (type, x, y, button, buttons) => cdp.call('Input.dispatchMouseEvent',
    { type, x, y, button, buttons, pointerType: 'mouse', clickCount: button === 'left' ? 1 : 0 });
  await mouse('mouseMoved', 620, 400, 'none', 0);
  await evaluate(`document.getElementById('game').addEventListener('pointermove', event =>
    event.currentTarget.releasePointerCapture(event.pointerId), { once: true })`);
  await mouse('mousePressed', 620, 400, 'left', 1);
  await mouse('mouseMoved', 670, 400, 'none', 1);
  const first = await view('chase', 'orbit');
  await mouse('mouseMoved', 790, 340, 'none', 1);
  await waitFor(`${held} && ${camera}.eye[1] > ${first.eye[1] + 1}`);
  await mouse('mouseReleased', 790, 340, 'left', 0);
  await waitFor(`!${held} && ${camera}.view === 'orbit'`);
  await tap('Digit2');
  const front = await view('chase', 'rear');
  assert.ok(ahead(front.eye, [player.x, player.y, player.z]) > 5, '2 puts the lens in front of the car');
  await tap('KeyC');
  const cockpit = await view('cockpit', 'forward');
  await setFlightPhone(true);
  const buttons = await verifyTouchTargets(['seattle-look-left', 'seattle-view-reset', 'seattle-look-rear', 'seattle-look-right']);
  await touchTap('seattle-look-rear');
  const aft = await view('cockpit', 'rear');
  assert.ok(ahead(aft.target, aft.eye) < -10 && Math.hypot(...aft.eye.map((v, i) => v - cockpit.eye[i])) < .1);
  await touchTap('seattle-view-reset');
  await view('cockpit', 'forward');
  await touchTap('camera-button');
  const chase = await view('chase', 'forward');
  const gas = await evaluate(`(() => { const r = document.querySelector('[data-control="throttle"]').getBoundingClientRect();
    return { id: 11, x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const touch = (type, ...touchPoints) => cdp.call('Input.dispatchTouchEvent', { type, touchPoints });
  const start = { id: 12, x: 120, y: 390 }, end = { ...start, x: 245, y: 320 };
  await touch('touchStart', gas, start);
  await touch('touchMove', gas, end);
  const orbit = await view('chase', 'orbit');
  assert.ok(orbit.eye[1] > chase.eye[1] + 1, 'a second finger orbits the live camera above the car');
  await waitFor(`${held} && ${state}.player.speed > 1 && Math.abs(${state}.player.steer) < .01`);
  await touch('touchCancel');
  await view('chase', 'forward');
  assert.equal(await evaluate(held), false, 'cancel clears the drag and restores chase');
  await touch('touchStart', start);
  await touch('touchMove', end);
  await view('chase', 'orbit');
  await tap('KeyP');
  await touch('touchEnd');
  await waitFor(`${state}.phase === 'paused' && !${held} && document.getElementById('seattle-view-controls').hidden`);
  await view('chase', 'forward');
  await setFlightPhone(false);
  await chooseExperienceMode('flight');
  assert.equal(await evaluate(camera), null, 'no stale driving view after changing modes');
  return { front, cockpit, aft, chase, orbit, buttons };
}

async function verifyDrivingExperiences() {
  const chooseMode = chooseExperienceMode;
  evidence.experiences = {};
  if (['stunts', 'hard-driving'].includes(process.env.STUNT_BROWSER_FOCUS)) {
    await verifyStuntsLoop(process.env.STUNT_BROWSER_FOCUS);
    return;
  }
  if (process.env.STUNT_BROWSER_FOCUS === 'world-tour') {
    await verifyOriginalWorldScene();
    return;
  }
  const shortcuts = await evaluate(`Array.from(document.querySelectorAll(".experience-picker [data-experience]"), b => {
    const r=b.getBoundingClientRect();return {text:b.textContent,width:r.width,height:r.height,top:r.top,bottom:r.bottom};
  })`);
  assert.equal(shortcuts.length, 7);
  assert.ok(shortcuts.every(b => b.width > 44 && b.height >= 44 && b.top >= 0));
  assert.ok(shortcuts.some(b => b.text.includes("HARD DRIVIN")));
  assert.ok(shortcuts.some(b => b.text.includes("STUNTS")));
  await screenshot('30-visible-driving-experiences.png');
  await click('experience-city');
  await waitFor('stuntRacer.diagnostics().ready && stuntRacer.observe().city?.mode === "free-roam"');
  const readyCity = await observe();
  const cityInfo = await evaluate('stuntRacer.diagnostics()');
  assert.ok(cityInfo.cityWorld.roads >= 15 && cityInfo.cityWorld.buildings >= 60);
  assert.ok(readyCity.city.traffic.length >= 12 && readyCity.city.pedestrians.length >= 16);
  await select('vehicle-quick', 'coupe');
  assert.equal(await evaluate('stuntRacer.diagnostics().vehicleStyle'), 'coupe');
  await screenshot('31-city-cruise-ready.png');
  await click('start-button');
  await driveUntil('stuntRacer.observe().phase === "racing"', 20000);
  await key('KeyW', true);
  await driveUntil('stuntRacer.observe().city.drivenDistance > 65', 20000, [['KeyW']]);
  await key('KeyW', false);
  const drivenCity = await observe();
  assert.ok(drivenCity.city.traffic.some((actor, i) => actor.car.x !== readyCity.city.traffic[i].car.x ||
    actor.car.z !== readyCity.city.traffic[i].car.z), 'traffic must move in the actual native city session');
  assert.ok(drivenCity.city.pedestrians.some((actor, i) => actor.x !== readyCity.city.pedestrians[i].x ||
    actor.z !== readyCity.city.pedestrians[i].z), 'sidewalk walkers must move in the native world');
  await screenshot('32-city-traffic-driving.png');
  if ((await evaluate('stuntRacer.diagnostics().camera')) !== 'cockpit') await tap('KeyC');
  await screenshot('33-city-cockpit.png');
  await click('help-button');
  await waitFor('stuntRacer.observe().phase === "paused" && document.body.dataset.phase === "paused"');
  const pausedCity = await observe();
  await sleep(250);
  assert.deepEqual((await observe()).city, pausedCity.city, 'pause must freeze traffic, walkers and city race clocks');
  evidence.experiences.city = { info: cityInfo, ready: readyCity, driven: drivenCity };
  await chooseMode('city-circuit');
  const rivalReady = (await observe()).paceCar;
  assert.ok(rivalReady, 'street circuit must instantiate a real rival');
  await click('start-button');
  await driveUntil('stuntRacer.observe().phase === "racing"', 20000);
  await driveUntil(`Math.hypot(stuntRacer.observe().paceCar.x-(${rivalReady.x}),stuntRacer.observe().paceCar.z-(${rivalReady.z}))>15`, 15000);
  evidence.experiences.cityCircuit = await observe();
  await screenshot('34-city-street-race.png');
  await chooseMode('city-blitz');
  await click('start-button');
  await driveUntil('stuntRacer.observe().phase === "racing"', 20000);
  await key('KeyW', true);
  await driveUntil('stuntRacer.observe().city.checkpointsPassed >= 1', 35000, [['KeyW']]);
  await key('KeyW', false);
  evidence.experiences.cityBlitz = await observe();
  await screenshot('35-city-blitz-checkpoint.png');
  await verifyStuntsLoop('hard-driving');
  await verifyStuntsLoop();
  await verifyOriginalWorldScene();
  await chooseMode('free-roam');
  await cdp.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await cdp.call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await screenshot('43-city-phone-menu.png');
  await touchTap('start-button');
  await driveUntil('stuntRacer.observe().phase === "racing"', 20000);
  const pad = await evaluate('(() => {const r=document.querySelector("#touch-steering").getBoundingClientRect();return {x:r.x+r.width*.55,y:r.y+r.height*.5,id:10};})()');
  const gas = await evaluate('(() => {const r=document.querySelector("[data-control=throttle]").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,id:20};})()');
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pad, gas] });
  await driveUntil('stuntRacer.observe().player.speed > 5', 10000);
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  evidence.experiences.cityTouch = await observe();
  await screenshot('44-city-phone-driving.png');
  await cdp.call('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
  await sleep(200);
  assert.equal(await evaluate('document.documentElement.scrollWidth'), 844);
  await screenshot('45-city-landscape-driving.png');
  await cdp.call('Emulation.clearDeviceMetricsOverride');
  await cdp.call('Emulation.setTouchEmulationEnabled', { enabled: false });
  await chooseMode('time-attack');
  assert.equal((await evaluate('stuntRacer.diagnostics()')).compatibility.physicsProfile, 'authored');
}

async function headingProjection() {
  return evaluate('({player:stuntRacer.observe().player,matrix:window.__renderedViewProjection})');
}

function assertSteeringDirection(before, after, direction, label) {
  const { player, matrix } = before;
  assert.ok(Array.isArray(matrix) && matrix.length === 16, 'inspect the actual WebGL camera matrix');
  const projectHeading = yaw => {
    const x = player.x + Math.sin(yaw) * 10, y = player.y, z = player.z + Math.cos(yaw) * 10;
    return (matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]) /
      (matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15]);
  };
  const displacement = projectHeading(after.player.yaw) - projectHeading(player.yaw);
  assert.ok(direction * displacement > 0.001,
    `${label} must steer ${direction < 0 ? 'left' : 'right'} through the actual C# state and WebGL projection; delta=${displacement}`);
}

try {
  let port;
  for (let i = 0; i < 250; i++) {
    if (chrome.exitCode !== null) throw new Error(`Chrome exited: ${chromeErrors}`);
    try { port = (await readFile(resolve(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (port) break;
    await sleep(80);
  }
  assert.ok(port, `Chrome did not become ready: ${chromeErrors}`);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const target = targets.find(item => item.type === 'page');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  cdp = new Cdp(socket);
  cdp.on('Runtime.exceptionThrown', event => errors.push(event.exceptionDetails.exception?.description ?? event.exceptionDetails.text));
  cdp.on('Network.loadingFailed', event => { if (!event.canceled) failedRequests.push(event.errorText); });
  cdp.on('Network.requestWillBeSent', event => {
    if (/^https?:/.test(event.request.url) && event.request.method !== 'GET')
      unexpectedUploads.push(`${event.request.method} ${event.request.url}`);
  });
  cdp.on('Network.responseReceived', event => {
    if (event.response.status >= 400) failedRequests.push(`${event.response.status} ${event.response.url}`);
  });
  await cdp.call('Page.enable');
  await cdp.call('Runtime.enable');
  await cdp.call('Network.enable');
  await cdp.call('Page.setInterceptFileChooserDialog', { enabled: true });
  await cdp.call('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const names=new WeakMap(),p=WebGL2RenderingContext.prototype;
    const locate=p.getUniformLocation,upload=p.uniformMatrix4fv,scalar=p.uniform1f;
    p.getUniformLocation=function(program,name){const location=locate.call(this,program,name);if(location)names.set(location,name);return location;};
    p.uniformMatrix4fv=function(location,transpose,value,...rest){if(names.get(location)==="viewProjection")window.__renderedViewProjection=Array.from(value);return upload.call(this,location,transpose,value,...rest);};
    p.uniform1f=function(location,value){if(names.get(location)==="opacity"&&value>0&&value<1)window.__ghostOpacitySubmissions=(window.__ghostOpacitySubmissions??0)+1;return scalar.call(this,location,value);};
  })();` });
  await cdp.call('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: output });
  const response = await fetch(base);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /src="\.\/main\.js"/);
  const health = await (await fetch(new URL('/healthz', base))).json();
  assert.equal(health.status, 'ready');
  if (focus === 'seattle-drive-legacy' || focus === 'seattle-drive-no-package') {
    const legacy = focus === 'seattle-drive-legacy';
    await cdp.call('Fetch.enable', { patterns: [{
      urlPattern: legacy ? '*/world-flight/manifest.json' : '*/runtime-config.json', requestStage: 'Response',
    }] });
    cdp.on('Fetch.requestPaused', async ({ requestId }) => {
      try {
        const { body, base64Encoded } = await cdp.call('Fetch.getResponseBody', { requestId });
        const data = JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body);
        if (legacy) delete data.regions.find(region => region.id === 'conus').roads;
        else data.worldFlightUrl = null;
        await cdp.call('Fetch.fulfillRequest', {
          requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
          body: Buffer.from(JSON.stringify(data)).toString('base64'),
        });
      } catch (error) {
        errors.push(error.message);
        await cdp.call('Fetch.failRequest', { requestId, errorReason: 'Failed' });
      }
    });
  }
  await cdp.call('Page.navigate', { url: base.href });
  await waitForGame();
  evidence.initial = await evaluate('stuntRacer.diagnostics()');
  assert.equal(evidence.initial.selectedTrack, 'included:foundry');
  assert.equal(evidence.initial.trackChoices.filter(track => track.group === 'Included circuits').length, 3);
  assert.equal(await evaluate('document.querySelector("#track-select").disabled'), false);
  assert.equal(evidence.initial.mainAssembly, 'StuntRacer.Browser.dll');
  assert.equal(evidence.initial.runtime, '.NET 10 browser-WASM');
  assert.equal(evidence.initial.vehicleStyle, 'ev6');
  assert.ok(evidence.initial.completedFrames > 0);
  if (graphicsStyleFocus) evidence.graphicsStyle = await verifyGraphicsStyle({
    evaluate, observe, waitFor, reload, click, touchTap, select, tap, key, driveUntil, setPhone: setFlightPhone, screenshot,
  });
  if (focus === 'driving-camera') evidence.drivingCamera = await verifyDrivingCamera();
  if (!presentationFocus && !seattleFocus && !geographicSpeedFocus && !arcadeFocus && !stuntCoursesFocus && !flightTurnsFocus && !atlasPilotFocus && !['flight', 'original-flight', 'experiences', 'stunts', 'hard-driving', 'world-tour', 'geographic-flight',
    'world-flight-settings', 'flight-training'].includes(focus)) {
  await tap('F3');
  await waitFor('!document.querySelector("#stats").hidden && /FPS.*GPU-completed/.test(document.querySelector("#stats").textContent)');
  await tap('F3');
  assert.equal(await evaluate('document.querySelector("#stats").hidden'), true);
  await screenshot('01-ready.png');
  await click('start-button');
  await waitFor('stuntRacer.observe().phase === "racing"', 12000);
  await key('KeyW', true);
  await sleep(2200);
  evidence.accelerating = await observe();
  assert.ok(evidence.accelerating.player.speed > 5, 'trusted keyboard throttle must move the C# vehicle');
  evidence.audio = await evaluate('stuntRacer.diagnostics()');
  assert.equal(evidence.audio.audioState, 'running');
  assert.ok(evidence.audio.audioRms > 0.0001, 'live game audio must contain a real signal');
  await key('Space', true);
  await sleep(700);
  evidence.boosting = await observe();
  assert.ok(evidence.boosting.player.boost < evidence.accelerating.player.boost);
  assert.equal(evidence.boosting.player.boosting, true);
  await screenshot('02-driving.png');
  await key('Space', false);
  await key('KeyW', false);
  await ensureRacing();
  await virtualPad();
  await sleep(100);
  let airborne = null, landing = null;
  const rampDeadline = Date.now() + 15000;
  while (Date.now() < rampDeadline) {
    await ensureRacing();
    const sample = await observe();
    await virtualPad({ 7: Math.max(0, Math.min(1, (29 - sample.player.speed) * 0.65)) });
    if (!sample.player.grounded && sample.player.y > 31) airborne ??= sample;
    if (airborne && sample.player.grounded) { landing = sample; break; }
    await sleep(70);
  }
  assert.ok(airborne, 'the real WASM car must naturally leave the crest');
  assert.ok(landing, 'the real WASM car must land back on the road');
  assert.ok(landing.player.damage < 0.5, 'a controlled ramp landing should remain driveable');
  evidence.naturalJump = { takeoff: airborne, landing };
  await virtualPad();
  await ensureRacing();
  await tap('KeyP');
  await waitFor('stuntRacer.observe().phase === "paused"');
  const paused = await observe();
  await sleep(400);
  const stillPaused = await observe();
  assert.equal(stillPaused.time, paused.time);
  assert.equal(stillPaused.player.boost, paused.player.boost);
  assert.equal(stillPaused.player.x, paused.player.x);
  await click('restart-button');
  await waitFor('stuntRacer.observe().phase === "racing"', 12000);
  await tap('KeyR');
  await sleep(200);
  assert.ok((await observe()).recoveries > 0);
  await virtualPad();
  await sleep(100);
  await virtualPad({ 7: 1 });
  await sleep(1300);
  evidence.gamepadThrottle = await observe();
  assert.ok(evidence.gamepadThrottle.player.speed > 3, 'virtual controller RT must reach the C# simulation');
  await virtualPad({ 6: 1 });
  await sleep(500);
  evidence.gamepadBrake = await observe();
  assert.ok(evidence.gamepadBrake.player.speed < evidence.gamepadThrottle.player.speed, 'LT must brake rather than accelerate');
  evidence.gamepadDirections = [];
  for (const direction of [-1, 1]) {
    const before = await headingProjection();
    await virtualPad({ 7: 1 }, direction * 0.6);
    await sleep(550);
    const after = await headingProjection();
    assertSteeringDirection(before, after, direction, 'Gamepad stick');
    evidence.gamepadDirections.push({ direction, before: before.player, after: after.player });
    await virtualPad();
    await sleep(650);
  }
  await evaluate('Object.defineProperty(navigator,"getGamepads",{configurable:true,value:()=>[]})');
  await sleep(100);
  assert.equal((await evaluate('stuntRacer.diagnostics()')).controller, null);
  evidence.keyboardDirections = [];
  await key('KeyW', true);
  for (const [code, direction] of [['KeyA', -1], ['KeyD', 1]]) {
    const before = await headingProjection();
    await key(code, true);
    await sleep(350);
    await key(code, false);
    const after = await headingProjection();
    assertSteeringDirection(before, after, direction, code);
    evidence.keyboardDirections.push({ code, before: before.player, after: after.player });
    await sleep(650);
  }
  await key('KeyW', false);
  const beforeCamera = await evaluate('stuntRacer.diagnostics().completedFrames');
  await tap('KeyC');
  await waitFor(`stuntRacer.diagnostics().camera === "cockpit" && stuntRacer.diagnostics().completedFrames >= ${beforeCamera + 3}`);
  await screenshot('03-cockpit.png');
  await click('capture-button');
  await waitFor('stuntRacer.diagnostics().recording === "recording"');
  await sleep(1200);
  await click('capture-button');
  await waitFor('stuntRacer.diagnostics().recording === "inactive"');
  for (let i = 0; i < 100; i++) {
    const files = await readdir(output);
    if (files.some(file => file.endsWith('.webm'))) break;
    await sleep(100);
  }
  const video = (await readdir(output)).find(file => file.endsWith('.webm'));
  assert.ok(video, 'recording must produce a downloadable WebM');
  const videoBytes = await readFile(resolve(output, video));
  assert.ok(videoBytes.length > 10000, 'recording must contain actual media data');
  evidence.video = { file: video, bytes: videoBytes.length };
  await ensureRacing();
  await tap('KeyP');
  await waitFor('stuntRacer.observe().phase === "paused"');
  await cdp.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await cdp.call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await sleep(300);
  const layout = await evaluate('({width:innerWidth,canvas:document.querySelector("#game").getBoundingClientRect().width,scroll:document.documentElement.scrollWidth})');
  assert.equal(layout.width, 390);
  assert.ok(Math.abs(layout.canvas - 390) < 1);
  assert.equal(layout.scroll, 390);
  await touchTap('restart-button');
  await waitFor('stuntRacer.observe().phase === "racing"', 12000);
  assert.equal(await evaluate('document.body.dataset.touch'), 'on', 'Auto must discover a touchscreen without a controller');
  const beforeTouch = await observe();
  const pedal = await evaluate('(() => {const r=document.querySelector("[data-control=throttle]").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,width:r.width};})()');
  const padPoint = await evaluate('(() => {const r=document.querySelector("#touch-steering").getBoundingClientRect();return {x:r.x+r.width*.66,y:r.y+r.height*.6,id:1};})()');
  assert.ok(pedal.width >= 44, 'phone pedals must have usable thumb targets');
  const touchHeading = await headingProjection();
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchStart',
    touchPoints: [padPoint, { x: pedal.x, y: pedal.y, id: 2 }] });
  await sleep(650);
  evidence.touchDrive = await observe();
  assert.ok(evidence.touchDrive.player.speed > beforeTouch.player.speed + 0.5, 'the actual touch pedal must accelerate the WASM car');
  assertSteeringDirection(touchHeading, await headingProjection(), 1, 'Analog two-thumb touch steering');
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchMove',
    touchPoints: [padPoint, { x: pedal.x, y: pedal.y - 42, id: 2 }] });
  await sleep(400);
  evidence.touchTurbo = await observe();
  assert.equal(evidence.touchTurbo.player.boosting, true, 'the gas thumb must also engage turbo by sliding up');
  assert.ok(evidence.touchTurbo.player.boost < evidence.touchDrive.player.boost);
  await releaseTouch({ x: pedal.x, y: pedal.y - 42, id: 2 }, [padPoint]);
  await sleep(150);
  assert.equal((await observe()).player.boosting, false);
  assert.ok((await observe()).player.steer > 0.1, 'releasing the gas finger must not release the steering finger');
  await cdp.call('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await sleep(150);
  assert.ok(Math.abs((await observe()).player.steer) < 0.01, 'native touch cancellation must recenter steering');
  evidence.touchDirections = [];
  for (const [control, direction] of [['left', -1], ['right', 1]]) {
    const before = await headingProjection();
    const steering = await evaluate(`(() => {const r=document.querySelector('[data-control="${control}"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await cdp.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...steering, id: 2 }] });
    await sleep(400);
    await cdp.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const after = await headingProjection();
    assertSteeringDirection(before, after, direction, `Touch ${control}`);
    evidence.touchDirections.push({ control, before: before.player, after: after.player });
    await sleep(650);
  }
  const recoveries = (await observe()).recoveries;
  await touchTap('touch-recover');
  await waitFor(`stuntRacer.observe().recoveries > ${recoveries}`);
  const touchCamera = await evaluate('stuntRacer.diagnostics().camera');
  await touchTap('camera-button');
  await waitFor(`stuntRacer.diagnostics().camera !== ${JSON.stringify(touchCamera)}`);
  await screenshot('04-mobile.png');
  evidence.touchLayouts = [];
  for (const [width, height] of [[320, 740], [844, 390], [1024, 768], [390, 844]]) {
    await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    await sleep(160);
    const layout = await evaluate(`(() => {
      const rect=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
      return {width:innerWidth,height:innerHeight,scroll:document.documentElement.scrollWidth,
        steer:rect("#touch-steering"),pedals:rect(".touch-pedal-group"),gas:rect("[data-control=throttle]"),
        speed:rect(".speedometer"),fuel:rect(".telemetry")};
    })()`);
    assert.equal(layout.scroll, width, 'touch layouts must not overflow horizontally');
    assert.ok(layout.steer.left >= 0 && layout.pedals.right <= width);
    assert.ok(layout.steer.right + 8 < layout.pedals.left, 'thumb groups must remain separate');
    assert.ok(layout.gas.width >= 44 && layout.gas.height >= 44);
    assert.ok(layout.speed.bottom + 4 < layout.pedals.top, 'speed must remain above the right thumb controls');
    assert.ok(layout.fuel.bottom + 4 < layout.steer.top, 'fuel and damage must remain above the steering pad');
    evidence.touchLayouts.push(layout);
    if (width === 844) await screenshot('04b-mobile-landscape.png');
  }
  await touchTap('pause-button');
  await waitFor('stuntRacer.observe().phase === "paused"');
  await touchTap('help-button');
  await select('touch-mode', 'off');
  assert.equal(await evaluate('document.body.dataset.touch'), 'off');
  await touchTap('close-help');
  await touchTap('resume-button');
  await waitFor('stuntRacer.observe().phase === "racing"');
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#touch-controls")).display'), 'none');
  await touchTap('pause-button');
  await waitFor('stuntRacer.observe().phase === "paused"');
  await touchTap('help-button');
  await select('touch-mode', 'on');
  assert.equal(await evaluate('document.body.dataset.touch'), 'on');
  await select('touch-mode', 'auto');
  assert.equal(await evaluate('document.body.dataset.touch'), 'on');
  await touchTap('close-help');
  await cdp.call('Emulation.clearDeviceMetricsOverride');
  await cdp.call('Emulation.setTouchEmulationEnabled', { enabled: false });
  await click('resume-button');
  await tap('KeyC');
  await click('help-button');
  assert.equal(await evaluate('document.querySelector("#help-dialog").open'), true);
  await waitFor('stuntRacer.observe().phase === "paused"');
  await click('close-help');
  await click('resume-button');
  await click('fullscreen-button');
  await sleep(200);
  evidence.fullscreen = await evaluate('({active:!!document.fullscreenElement,message:document.querySelector("#toast").textContent})');
  assert.ok(evidence.fullscreen.active || /fullscreen/i.test(evidence.fullscreen.message),
    'fullscreen must either work or explain a denial');
  if (evidence.fullscreen.active) await evaluate('document.exitFullscreen()');
  await click('help-button');
  await chooseFile('import-track-button', resolve('artifacts/amiga-compat/e2e-synthetic.track.json'));
  await waitFor('stuntRacer.diagnostics().ready && stuntRacer.diagnostics().track.name.startsWith("Synthetic E2E strip")');
  evidence.privateImport = await evaluate('stuntRacer.diagnostics()');
  assert.equal(evidence.privateImport.compatibility.originalPhysicsAvailable, false);
  assert.equal(evidence.privateImport.compatibility.physicsProfile, 'authored');
  assert.equal(evidence.privateImport.compatibility.trackData, 'private-source-format-geometry');
  assert.match(await evaluate('document.querySelector("#track-mode").textContent'), /PROTOTYPE PHYSICS/);
  await screenshot('05-private-synthetic-import.png');
  const invalidPackage = JSON.parse(await readFile('artifacts/amiga-compat/e2e-synthetic.track.json', 'utf8'));
  invalidPackage.compatibility.dynamics = 'original';
  const invalidFile = resolve(output, 'unsupported-physics.track.json');
  await writeFile(invalidFile, JSON.stringify(invalidPackage));
  await click('help-button');
  await chooseFile('import-track-button', invalidFile);
  await waitFor('document.querySelector("#toast").textContent.startsWith("Track import rejected:")');
  assert.equal((await evaluate('stuntRacer.diagnostics()')).track.name, evidence.privateImport.track.name);
  assert.equal((await evaluate('stuntRacer.diagnostics()')).compatibility.originalPhysicsAvailable, false);
  await click('reset-track-button');
  await waitFor('stuntRacer.diagnostics().ready && stuntRacer.diagnostics().track.name.startsWith("Foundry Heights")');
  evidence.restoredImport = await evaluate('stuntRacer.diagnostics()');
  assert.equal(evidence.restoredImport.compatibility.trackData, 'authored');
  const choices = evidence.restoredImport.trackChoices;
  if (process.env.STUNT_REQUIRE_CATALOG === '1') {
    assert.equal(choices.filter(choice => choice.available && /^(included|source):/.test(choice.id)).length, 17);
    assert.ok(choices.some(choice => choice.available && choice.id === 'flight:interceptor-bay'));
    assert.equal(choices.filter(choice => !choice.available && !choice.id.startsWith('flight:')).length, 2);
    assert.equal(choices.filter(choice => choice.available && choice.group === 'TNT').length, 7);
  }
  evidence.catalog = [];
  for (const choice of choices.filter(choice => choice.available && /^(included|source):/.test(choice.id))) {
    await select('track-select', choice.id);
    await waitFor(`stuntRacer.diagnostics().ready && stuntRacer.diagnostics().selectedTrack === ${JSON.stringify(choice.id)}`);
    const diagnostics = await evaluate('stuntRacer.diagnostics()');
    assert.equal(diagnostics.compatibility.physicsProfile, 'authored', 'track availability must not opt the player into Classic');
    assert.equal(await evaluate('document.querySelector("#session-track").value'), choice.id);
    const canonical = await evaluate('stuntRacer.track()');
    assert.ok(canonical.points.length > 3 && canonical.edges.length === canonical.points.length);
    assert.ok(canonical.points.every(point => [point.x, point.y, point.z].every(Number.isFinite)));
    evidence.catalog.push({ id: choice.id, ...diagnostics.track,
      minimumY: Math.min(...canonical.points.map(point => point.y)),
      maximumY: Math.max(...canonical.points.map(point => point.y)),
      start: canonical.points[0] });
  }
  const included = evidence.catalog.filter(track => track.id.startsWith('included:'));
  assert.equal(new Set(included.map(track => Math.round(track.length))).size, 3, 'included choices must load distinct circuits, not rename one road');
  const unavailable = choices.find(choice => !choice.available);
  if (unavailable) {
    const before = await evaluate('stuntRacer.diagnostics()');
    assert.equal(await evaluate(`document.querySelector('#track-select option[value="${unavailable.id}"]').disabled`), true);
    assert.ok(unavailable.reason);
    await select('track-select', unavailable.id);
    await waitFor('document.querySelector("#toast").textContent.startsWith("Track selection rejected:")');
    assert.equal((await evaluate('stuntRacer.diagnostics()')).selectedTrack, before.selectedTrack);
    assert.equal((await evaluate('stuntRacer.diagnostics()')).track.name, before.track.name);
  }
  await select('track-select', 'included:foundry');
  await waitFor('stuntRacer.diagnostics().ready && stuntRacer.diagnostics().selectedTrack === "included:foundry"');
  await select('game-mode', 'checkpoint-run');
  await waitFor('stuntRacer.observe().trial?.checkpointsPassed === 0');
  assert.equal((await observe()).laps, 1);
  assert.equal((await observe()).paceCar, null);
  await startDriver();
  await click('start-button');
  await waitFor('stuntRacer.observe().phase === "racing"', 12000);
  assert.equal(await evaluate('document.querySelector("#time-heading").textContent'), 'TIME LEFT');
  const initialClock = (await observe()).trial.timeRemaining;
  await driveUntil('stuntRacer.observe().trial.checkpointsPassed >= 1');
  evidence.checkpointGate = await observe();
  assert.ok(evidence.checkpointGate.trial.lastBonus > 0);
  assert.equal(evidence.checkpointGate.trial.nextCheckpointProgress,
    2 / evidence.checkpointGate.trial.checkpointCount);
  await screenshot('05b-checkpoint-bonus.png');
  await driveUntil('stuntRacer.observe().phase === "finished"');
  await stopDriver();
  evidence.checkpointFinish = await observe();
  assert.equal(evidence.checkpointFinish.trial.success, true);
  assert.equal(evidence.checkpointFinish.trial.checkpointsPassed, evidence.checkpointFinish.trial.checkpointCount);
  assert.equal(evidence.checkpointFinish.recoveries, 0);
  assert.ok(evidence.checkpointFinish.trial.timeRemaining > 0);
  assert.ok(initialClock > 0);
  assert.equal(await evaluate('document.querySelector("#finish-title").textContent'), 'TRIAL CLEAR.');
  await screenshot('05c-checkpoint-finish.png');
  await click('help-button');
  await select('session-mode', 'time-attack');
  await waitFor('stuntRacer.observe().phase === "ready" && stuntRacer.observe().trial === null');
  assert.equal((await observe()).ghost.duration, 0);
  assert.equal((await observe()).ghost.car, null, 'a ghost must not appear without a completed clean lap');
  await startDriver();
  await click('start-button');
  await waitFor('stuntRacer.observe().phase === "racing"', 12000);
  await driveUntil('stuntRacer.observe().lap >= 2 && Boolean(stuntRacer.observe().ghost?.car)');
  await stopDriver();
  await virtualPad({ 6: 1 });
  await sleep(1200);
  evidence.bestLapGhost = await observe();
  const ghost = evidence.bestLapGhost.ghost;
  assert.equal(ghost.status, 'playing');
  assert.ok(ghost.duration > 20 && ghost.sampleCount > 300);
  assert.equal(evidence.bestLapGhost.recoveries, 0, 'the recording must be an actual clean driven lap');
  assert.ok(Math.hypot(ghost.car.x - evidence.bestLapGhost.player.x, ghost.car.z - evidence.bestLapGhost.player.z) > 2);
  assert.ok(await evaluate('(window.__ghostOpacitySubmissions??0) > 10'), 'the scene must really submit translucent ghost geometry');
  await screenshot('05d-best-lap-ghost.png');
  await click('help-button');
  await waitFor('stuntRacer.observe().phase === "paused"');
  await select('ghost-mode', 'off');
  assert.equal((await observe()).ghost.enabled, false);
  assert.equal((await observe()).ghost.car, null);
  const hiddenDraws = await evaluate('window.__ghostOpacitySubmissions');
  await sleep(200);
  assert.equal(await evaluate('window.__ghostOpacitySubmissions'), hiddenDraws, 'Ghost Off must remove the actual draws');
  await select('ghost-mode', 'on');
  assert.equal((await observe()).ghost.enabled, true);
  assert.ok((await observe()).ghost.car);
  await click('close-help');
  await virtualPad();
  await click('restart-button');
  await waitFor('stuntRacer.observe().phase === "racing"', 12000);
  assert.equal((await observe()).ghost.duration, ghost.duration, 'restart must preserve the recorded best lap');
  await click('help-button');
  await select('session-track', 'included:ridgeline');
  await waitFor('stuntRacer.diagnostics().ready && stuntRacer.diagnostics().selectedTrack === "included:ridgeline"');
  assert.equal((await observe()).ghost.duration, 0, 'a different circuit must not inherit another track recording');
  assert.equal((await observe()).ghost.car, null);
  await select('track-select', 'included:foundry');
  await waitFor('stuntRacer.diagnostics().ready && stuntRacer.diagnostics().selectedTrack === "included:foundry"');
  await evaluate('Object.defineProperty(navigator,"getGamepads",{configurable:true,value:()=>[]})');
  await select('game-mode', 'race');
  await waitFor('stuntRacer.observe().phase === "ready" && stuntRacer.observe().race?.mode === "race"');
  const raceGrid = await observe();
  assert.ok(raceGrid.paceCar, 'head-to-head mode must create a real rival');
  assert.equal(raceGrid.race.participants, 2);
  await click('start-button');
  await waitFor('stuntRacer.observe().phase === "racing"', 12000);
  const rivalBefore = (await observe()).paceCar;
  await key('KeyW', true);
  await sleep(1800);
  await key('KeyW', false);
  evidence.rivalRace = await observe();
  assert.ok(Math.hypot(evidence.rivalRace.paceCar.x - rivalBefore.x,
    evidence.rivalRace.paceCar.z - rivalBefore.z) > 2, 'the physical rival must actually drive');
  assert.ok(evidence.rivalRace.player.speed > 3);
  assert.ok([1, 2].includes(evidence.rivalRace.race.position));
  assert.equal(await evaluate('document.querySelector("#race-position-box").hidden'), false);
  await screenshot('06-modern-rival-race.png');
  await click('help-button');
  await waitFor('stuntRacer.observe().phase === "paused"');
  const frozenRival = (await observe()).paceCar;
  await sleep(300);
  assert.deepEqual((await observe()).paceCar, frozenRival, 'pause must freeze the rival physics too');
  await select('session-mode', 'time-attack');
  await waitFor('stuntRacer.observe().phase === "ready" && stuntRacer.observe().paceCar === null');
  const sourceAvailable = await evaluate('stuntRacer.diagnostics().sourceConfigurationAvailable');
  if (process.env.STUNT_REQUIRE_SOURCE === '1') assert.equal(sourceAvailable, true, 'explicit source qualification needs configured real data');
  if (sourceAvailable) {
    await click('help-button');
    await click('source-track-button');
    await waitFor('stuntRacer.diagnostics().ready && stuntRacer.diagnostics().compatibility.trackData === "amiga-derived-reference-data"');
    evidence.modernReference = await evaluate('stuntRacer.diagnostics()');
    assert.equal(evidence.modernReference.compatibility.physicsProfile, 'authored', 'reference data must not replace the liked modern physics');
    assert.match(evidence.modernReference.track.name, /Little.?Ramp/i);
    await screenshot('07-modern-little-ramp.png');
    await click('help-button');
    await select('physics-mode', 'classic');
    await waitFor('stuntRacer.diagnostics().ready && stuntRacer.diagnostics().compatibility.sourcePhysicsActive === true');
    evidence.classicReference = await evaluate('stuntRacer.diagnostics()');
    assert.equal(evidence.classicReference.compatibility.physicsProfile, 'amiga-derived-source-compatible');
    assert.equal(evidence.classicReference.compatibility.originalStockParity, false);
    assert.equal(await evaluate('document.querySelector("#game-mode option[value=race]").disabled'), true);
    assert.equal(await evaluate('document.querySelector("#game-mode option[value=flight]").disabled'), false);
    await screenshot('08-classic-little-ramp.png');
    await click('start-button');
    await waitFor('stuntRacer.observe().phase === "racing"', 12000);
    const sourceBefore = await observe();
    await key('KeyW', true);
    await sleep(2400);
    const sourceDriven = await observe();
    assert.ok(Math.hypot(sourceDriven.player.x - sourceBefore.player.x,
      sourceDriven.player.z - sourceBefore.player.z) > 0.1, 'source candidate must use real input to drive on real LittleRamp data');
    assert.ok(Math.abs(sourceDriven.player.speed) > 0.01);
    const sourceHeadingBefore = await headingProjection();
    await key('KeyD', true);
    await sleep(450);
    await key('KeyD', false);
    assertSteeringDirection(sourceHeadingBefore, await headingProjection(), 1, 'Classic right steering');
    const sourceCamera = await evaluate('stuntRacer.diagnostics()');
    await tap('KeyC');
    await waitFor(`stuntRacer.diagnostics().camera !== ${JSON.stringify(sourceCamera.camera)} && stuntRacer.diagnostics().completedFrames >= ${sourceCamera.completedFrames + 3}`);
    await screenshot('09-classic-alternate-camera.png');
    await tap('KeyC');
    await key('Space', true);
    await sleep(900);
    evidence.classicDriven = await observe();
    await key('Space', false);
    await key('KeyW', false);
    assert.ok(evidence.classicDriven.tick > sourceDriven.tick);
    assert.ok(evidence.classicDriven.player.boost <= sourceDriven.player.boost);
    await click('help-button');
    await waitFor('stuntRacer.observe().phase === "paused"');
    const sourcePaused = await observe();
    await sleep(300);
    assert.equal((await observe()).tick, sourcePaused.tick);
    await select('physics-mode', 'modern');
    await waitFor('stuntRacer.diagnostics().ready && stuntRacer.diagnostics().compatibility.physicsProfile === "authored"');
    assert.equal((await evaluate('stuntRacer.diagnostics()')).track.name, evidence.modernReference.track.name);
    await click('help-button');
    await click('reset-track-button');
    await waitFor('stuntRacer.diagnostics().ready && stuntRacer.diagnostics().compatibility.trackData === "authored"');
  }
  }
  if (!presentationFocus && !seattleFocus && !geographicSpeedFocus && !arcadeFocus && !stuntCoursesFocus && !flightTurnsFocus && !atlasPilotFocus && !['flight', 'original-flight', 'geographic-flight', 'world-flight-settings', 'flight-training'].includes(focus)) await verifyDrivingExperiences();
  if (!presentationFocus && !seattleFocus && !geographicSpeedFocus && !arcadeFocus && !stuntCoursesFocus && !flightTurnsFocus && !atlasPilotFocus && !['original-flight', 'experiences', 'stunts', 'hard-driving', 'world-tour', 'geographic-flight',
    'world-flight-settings', 'flight-training'].includes(focus)) await verifyFlight();
  if (!presentationFocus && !seattleFocus && !geographicSpeedFocus && !arcadeFocus && !stuntCoursesFocus && !flightTurnsFocus && !atlasPilotFocus && !['experiences', 'stunts', 'hard-driving', 'world-tour', 'geographic-flight', 'world-flight-settings',
    'flight-training'].includes(focus)) await verifyOriginalFlight();
  if (!focus || focus === 'geographic-flight') await verifyGeographicFlight();
  if (!focus || focus === 'flight-training') await verifyFlightTraining();
  if (atlasPilotFocus) evidence.atlasAutopilot = await verifyAtlasAutopilot({
    evaluate, observe, waitFor, click, touchTap, select, tap, key, setPhone: setFlightPhone, screenshot,
  });
  if (flightTurnsFocus) evidence.flightTurns = await verifyFlightTurns({
    evaluate, observe, waitFor, click, select, tap, key, setPhone: setFlightPhone, virtualPad, flightInput, screenshot,
    touchDown: point => cdp.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }),
    touchUp: () => cdp.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
  });
  if (!focus || arcadeFocus) evidence.arcade = await verifyArcadeActivities({
    evaluate, waitFor, click, touchTap, tap, key, select, observe, setPhone: setFlightPhone, verifyTouchTargets,
    virtualPad, driveUntil, flightInput, screenshot,
  });
  if (!focus || stuntCoursesFocus) evidence.stuntCourses = await verifyStuntCourses({
    evaluate, observe, waitFor, driveUntil, select, click, key, tap, screenshot,
    setPhone: setFlightPhone, touchTap, verifyTouchTargets,
  });
  if (!focus || focus === 'world-flight-settings') await verifyWorldFlightSettings();
  if (geographicSpeedFocus) await verifyWorldFlightSpeed();
  if (!focus || seattleFocus) evidence.seattleDrive = await verifySeattleDrive({
    focus, evaluate, waitFor, click, select, key, tap, observe, driveUntil, screenshot, virtualPad,
    setPhone: setFlightPhone, touchTap, verifyTouchTargets,
    mouseEvent: params => cdp.call('Input.dispatchMouseEvent', params),
    touchEvent: (type, touchPoints) => cdp.call('Input.dispatchTouchEvent', { type, touchPoints }),
  });
  evidence.final = await evaluate('stuntRacer.diagnostics()');
  assert.deepEqual(failedRequests, [], 'all WASM and local assets must load at the actual base path');
  assert.deepEqual(unexpectedUploads, [], 'local geometry files must never be uploaded');
  assert.deepEqual(errors, [], 'no browser runtime exceptions during normal play');
  await evaluate('document.querySelector("#game").getContext("webgl2").getExtension("WEBGL_lose_context").loseContext()');
  await waitFor('!document.querySelector("#error-panel").hidden');
  assert.match(await evaluate('document.querySelector("#error-message").textContent'), /context was lost/);
  evidence.contextLoss = true;
  await writeFile(resolve(output, 'evidence.json'), JSON.stringify(evidence, null, 2));
  console.log(`Playable WASM/WebGL checks passed. GPU: ${evidence.initial.renderer}`);
  console.log(`Screenshots and recorded gameplay: ${output}`);
} catch (error) {
  if (cdp) {
    try {
      evidence.failureState = await evaluate(`(() => {const toast=document.querySelector("#toast");
        return {state:globalThis.stuntRacer?.observe(),diagnostics:globalThis.stuntRacer?.diagnostics(),
          focused:document.activeElement?.id, toast:toast?.textContent, toastHidden:toast?.hidden};})()`);
    } catch (diagnosticError) { console.error(diagnosticError.message); }
  }
  await writeFile(resolve(output, 'failure.json'), JSON.stringify({ error: error.stack, errors, failedRequests, chromeErrors, evidence }, null, 2));
  console.error(`Browser failure evidence: ${output}`);
  if (cdp) {
    try { await screenshot('failure.png'); } catch (captureError) { console.error(captureError.message); }
  }
  throw error;
} finally {
  socket?.close();
  chrome.kill('SIGTERM');
  await Promise.race([new Promise(resolve => chrome.once('exit', resolve)), sleep(5000, undefined, { ref: false })]);
  if (chrome.exitCode === null && chrome.signalCode === null) {
    chrome.kill('SIGKILL');
    await new Promise(resolve => chrome.once('exit', resolve));
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
