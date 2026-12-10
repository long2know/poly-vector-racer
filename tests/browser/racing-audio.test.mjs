import assert from 'node:assert/strict';
import test from 'node:test';
import { RacingAudio } from '../../src/StuntRacer.Browser/wwwroot/engine/audio.js';

test('manual engine pitch and shift sounds follow native RPM and gear, not road-speed steps', () => {
  const audio = new RacingAudio();
  const changes = [];
  let frequency;
  const parameter = { setTargetAtTime() {} };
  const gain = { gain: parameter };
  const filter = { frequency: parameter };
  Object.assign(audio, {
    context: { state: 'running', currentTime: 0 },
    oscillators: [{ frequency: { setTargetAtTime(value) { frequency = value; } } }],
    engineGain: gain, engineFilter: filter, wind: { gain }, boost: { gain, filter }, skid: { gain },
    impact: value => changes.push(value), tone() {},
  });
  const play = (speed, transmission) => {
    audio.update({ phase: 'racing', player: { speed, grounded: true }, impact: 0,
      stunt: { transmission } }, { throttle: 1, steer: 0 });
    return frequency;
  };
  const manual = (gear, rpm) => ({ mode: 'manual', gear, rpm, shiftUp: false });
  const low = play(11, manual(1, 5500));
  const high = play(14, manual(1, 6900));
  assert.ok(high > low);
  assert.equal(changes.length, 0, 'crossing an automatic speed step cannot sound like a manual gear change');
  const shifted = play(14, manual(2, 4400));
  assert.ok(shifted < low, 'an upshift at unchanged road speed must lower engine pitch');
  assert.equal(changes.length, 1, 'a real native shift must sound once');
  assert.equal(play(14, { mode: 'automatic', gear: 0, rpm: 0 }), play(14),
    'the Hard automatic snapshot must not override legacy pitch');
});
