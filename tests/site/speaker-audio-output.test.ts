/// <reference lib="dom" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { createSpeakerAudioOutput } from "../../site/interactive/speaker-audio-output.js";
import { createSampledMachineSound } from "../../site/interactive/machine-sound-view.js";

test("audio buffers stay contiguous, bounded and cancellable, with modest gain and DC removal", () => {
  const sources: { start: number; stopped: boolean; disconnected: boolean; buffer: { duration: number }; onended(): void }[] = [];
  const filter = { type: "", frequency: { value: 0 }, connect() {} };
  const volume = { gain: { value: 0 }, connect() {} };
  const context = {
    sampleRate: 48000, currentTime: 10, destination: {},
    createBiquadFilter: () => filter, createGain: () => volume,
    createBuffer(channels: number, length: number, rate: number) {
      assert.equal(channels, 1); assert.equal(rate, 1000);
      return { duration: length / rate, getChannelData: () => new Float32Array(length) };
    },
    createBufferSource() {
      const state = { start: 0, stopped: false, disconnected: false, buffer: { duration: 0 }, onended() {} };
      sources.push(state);
      return { set buffer(value: { duration: number }) { state.buffer = value; }, connect() {},
        start(time: number) { state.start = time; }, stop() { state.stopped = true; },
        disconnect() { state.disconnected = true; }, set onended(callback: () => void) { state.onended = callback; } };
    },
  };
  const output = createSpeakerAudioOutput(context as unknown as AudioContext, 1000);
  output.play(new Float32Array(50)); output.play(new Float32Array(20));
  assert.equal(sources[0]!.start, 10.02); assert.equal(sources[1]!.start, 10.07);
  assert.equal(volume.gain.value, 0.12); assert.equal(filter.type, "highpass"); assert.equal(filter.frequency.value, 80);
  output.play(new Float32Array(500)); // Overproduction drops queued history and retains at most 100 ms.
  assert.ok(sources.slice(0, 2).every(source => source.stopped && source.disconnected));
  assert.equal(sources[2]!.start, 10.02); assert.equal(sources[2]!.buffer.duration, 0.1);
  output.silence(); assert.equal(volume.gain.value, 0);
  assert.ok(sources.every(source => source.stopped && source.disconnected));
  context.currentTime = 1000;
  output.play(new Float32Array(20)); assert.equal(sources.at(-1)!.start, 1000.02);
  sources.at(-1)!.onended(); assert.equal(sources.at(-1)!.disconnected, true);
  output.play(new Float32Array()); assert.equal(sources.length, 4);
});
test("stereo playback keeps the same tail in both ears and bypasses the mono DC filter", () => {
  const volume = { gain: { value: 0 }, connect() {} };
  const tracks = [new Float32Array(2), new Float32Array(2)];
  const context = {
    currentTime: 0, destination: {},
    createBiquadFilter: () => ({ frequency: { value: 0 }, connect() {} }),
    createGain: () => volume,
    createBuffer(channels: number, length: number, rate: number) {
      assert.deepEqual([channels, length, rate], [2, 2, 65536]);
      return { duration: length / rate, getChannelData: (index: number) => tracks[index] };
    },
    createBufferSource: () => ({ connect(node: unknown) { assert.equal(node, volume); }, start() {} }),
  };
  const output = createSpeakerAudioOutput(context as unknown as AudioContext, 65536, 2 / 65536);
  const left = Float32Array.of(1, 0.25, -0.5), right = Float32Array.of(0, -0.75, 0.5);
  assert.throws(() => output.play(left, right.subarray(1)), /lengths/);
  output.play(left, right);
  assert.deepEqual(tracks, [left.slice(1), right.slice(1)]);
});
test("sound queues the first frame while the browser starts and discards it on pause", async t => {
  const button = new EventTarget();
  Object.assign(button, { setAttribute() {} });
  const status = { textContent: "" };
  const root = { querySelector: (key: string) => key === "[data-machine-sound]" ? button : status };
  let resume!: () => void;
  class SlowContext extends EventTarget {
    state = "suspended";
    createBiquadFilter() { return { frequency: { value: 0 }, connect() {} }; }
    createGain() { return { gain: { value: 0 }, connect() {} }; }
    resume() {
      return new Promise<void>(resolve => {
        resume = () => { this.state = "running"; resolve(); };
      });
    }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  Object.defineProperty(globalThis, "AudioContext", { value: SlowContext, configurable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "AudioContext", original);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  });
  const sound = createSampledMachineSound(root as unknown as HTMLElement, 65536);
  button.dispatchEvent(new Event("click"));
  assert.equal(status.textContent, "Starting…");
  assert.equal(typeof sound.stereoObserver, "undefined");
  sound.refresh({ running: true, normal: true, unavailable: false });
  assert.ok(sound.stereoObserver);
  sound.stereoObserver(0.5, -0.5);
  sound.refresh({ running: false, normal: true, unavailable: false });
  resume();
  await Promise.resolve();
  sound.flush(); // A stale sample would try to allocate a buffer on this context.
  assert.equal(status.textContent, "Paused");
  assert.equal(typeof sound.stereoObserver, "undefined");
});
