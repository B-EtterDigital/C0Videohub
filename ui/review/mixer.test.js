import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { setImmediate as flush } from 'node:timers/promises';
import { createHistory } from './history.js';
import * as sound from './soundenv.js';

const source = fs.readFileSync(new URL('./mixer.js', import.meta.url), 'utf8')
  .replace(/^import .+;\r?$/gm, '').replace('export function createMixer', 'function createMixer');

function harness() {
  const media = Object.assign(new EventTarget(), { paused: true, currentTime: 0, playbackRate: 1 });
  const starts = [], messages = [], resumes = [], timers = new Set();
  const param = { setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {} };
  const node = { connect() {}, disconnect() {}, gain: param };
  class Context {
    state = 'running';
    currentTime = 0; // The audio clock stays at zero until resume resolves.
    resume() { const p = Promise.withResolvers(); resumes.push(p); return p.promise; }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    close() { this.state = 'closed'; }
    createDynamicsCompressor() { return { ...node, threshold: {}, ratio: {}, knee: {}, attack: {}, release: {} }; }
    createGain() { return node; }
    createMediaElementSource() { return node; }
    decodeAudioData() { return { duration: 2 }; }
    createBufferSource() { return { ...node, playbackRate: {}, start: when => starts.push(when), stop() {} }; }
  }
  const ac = new Context();
  const sandbox = {
    ...sound, createHistory, clearTimeout, toast: message => messages.push(message),
    h: () => ({ append() {}, replaceChildren() {}, querySelector: () => ({}), addEventListener() {}, classList: { toggle() {} }, dataset: {} }),
    AudioContext: class { constructor() { return ac; } },
    Audio: class { paused = true; play() { this.paused = false; return Promise.resolve(); } pause() { this.paused = true; } removeAttribute() {} },
    fetch: async () => ({ ok: true, arrayBuffer() {} }),
    setInterval(fn) { timers.add(fn); return fn; }, clearInterval: fn => timers.delete(fn),
  };
  vm.runInNewContext(source, sandbox);
  const mixer = sandbox.createMixer({ media, dur: () => 10, range: () => null,
    clips: () => [{ src: 'chime.wav', t: 1 }], clipUrl: s => s });
  mixer.setLayers({ layers: [{ id: 'vo', audio: 'voice.wav' }] });
  mixer.toggleSolo('vo');
  const play = on => { media.paused = !on; media.dispatchEvent(new Event(on ? 'play' : 'pause')); };
  return { mixer, media, ac, play, starts, messages, resumes, timers };
}

test('mixer waits for a 300 ms audio wake before timing the clip against the picture', async t => {
  const { mixer, media, ac, play, starts, resumes, timers } = harness();
  play(true); await flush();
  media.currentTime = 0.3; ac.state = 'running'; resumes[0].resolve(); await flush();
  assert.equal(starts.length, 1);
  const late = Math.round((media.currentTime + starts[0] - ac.currentTime - 1) * 1000);
  t.diagnostic(`clip offset ${late} ms`);
  assert.ok(Math.abs(late) <= 50);
  assert.equal(timers.size, 2);
  play(false); assert.equal(timers.size, 0); assert.equal(ac.state, 'suspended');
  mixer.destroy();
});

test('mixer drops stale schedules across play, pause, play and a seek during wake', async () => {
  const { mixer, media, ac, play, starts, resumes } = harness();
  play(true); play(false); play(true); await flush();
  ac.state = 'running'; resumes[0].resolve(); await flush();
  assert.deepEqual(starts, []);
  media.currentTime = 0.6; media.dispatchEvent(new Event('seeked'));
  resumes[1].resolve(); await flush();
  assert.equal(starts.length, 1); assert.ok(Math.abs(starts[0] - 0.43) < 0.001);
  mixer.destroy();
});

test('mixer ignores both switch failures during destroy', async () => {
  const { mixer, play, ac, resumes, messages, timers } = harness();
  play(true); ac.suspend = async () => { throw Error('closing'); };
  mixer.destroy(); resumes[0].reject(Error('closed')); await flush();
  assert.deepEqual(messages, []); assert.equal(timers.size, 0);
});

test('mixer reports a real resume failure while open', async () => {
  const { mixer, play, resumes, messages, starts } = harness();
  play(true); resumes[0].reject(Error('device failed')); await flush();
  assert.equal(messages.length, 1); assert.match(messages[0], /device failed/);
  assert.deepEqual(starts, []); mixer.destroy();
});
