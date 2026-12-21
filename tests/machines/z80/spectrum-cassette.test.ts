import assert from "node:assert/strict";
import { test } from "node:test";
import { createZ80Spectrum48k } from "../../../src/machines/generated/z80/spectrum-48k.js";
import { SpectrumCassette, spectrumTapeLimit } from "../../../src/machines/z80/spectrum/cassette.js";

const empty = { firmware: null };

test("standard TAP timing reaches EAR through both pilots, sync and MSB-first pairs without disturbing the keyboard", () => {
  const machine = createZ80Spectrum48k(empty);
  const tape = new SpectrumCassette(machine);
  machine.ula.setKeys(0, 1);
  machine.ports.writePort(0xfe, 0x10);
  const read = () => machine.ports.readPort(0xfefe);
  assert.equal(read(), 0xfe);
  tape.insert("two.tap", Uint8Array.of(2, 0, 0, 0, 3, 0, 255, 0x81, 0x7e));
  tape.play();
  let high = false;
  function edge(clocks: number) {
    tape.advance(clocks - 1);
    assert.equal(read(), high ? 0xfe : 0xbe);
    tape.advance(1);
    high = !high;
    assert.equal(read(), high ? 0xfe : 0xbe);
  }
  edge(350_000);
  for (let i = 0; i < 8063; i++) edge(2168);
  edge(667); edge(735);
  for (let i = 0; i < 32; i++) edge(855);
  edge(3_500_000);
  for (let i = 0; i < 3223; i++) edge(2168);
  edge(667); edge(735);
  for (const bit of "111111111000000101111110") {
    const clocks = bit === "1" ? 1710 : 855;
    edge(clocks); edge(clocks);
  }
  tape.advance(3500);
  assert.equal(tape.inspect().mode, "stop");
  assert.equal(read(), 0xfe, "EAR follows the speaker again");
  assert.throws(() => tape.play(), /Rewind/);
  tape.rewind(); tape.play();
  assert.equal(read(), 0xbe);
});

test("playback carries excess clocks, pauses independently and validates the saved EAR level and position", () => {
  const machine = createZ80Spectrum48k(empty);
  const tape = new SpectrumCassette(machine);
  tape.insert("short.tap", Uint8Array.of(2, 0, 255, 255));
  tape.play(); tape.advance(350_007);
  assert.equal(machine.ula.ear(), true);
  const saved = tape.snapshot();
  assert.equal(saved.elapsed, 7);
  const replay = createZ80Spectrum48k(empty, machine.snapshot());
  assert.throws(() => new SpectrumCassette(replay, { ...saved, pulse: 2 }), /EAR/);
  assert.throws(() => new SpectrumCassette(replay, { ...saved, elapsed: 2168 }), /Elapsed/);
  assert.throws(() => new SpectrumCassette(replay, { ...saved, offset: 1 }), /boundary/);
  const restored = new SpectrumCassette(replay, saved);
  restored.stop(); restored.advance(100_000);
  assert.equal(replay.ula.ear(), false);
  restored.play();
  assert.deepEqual(restored.snapshot(), saved);
  restored.advance(2161); tape.advance(2161);
  assert.deepEqual(restored.snapshot(), tape.snapshot());
  assert.equal(replay.ula.ear(), false);
});

test("reject malformed TAP lengths before replacing media, but let the ROM decide the checksum", () => {
  const tape = new SpectrumCassette(createZ80Spectrum48k(empty));
  const bad = Uint8Array.of(2, 0, 0xff, 0xfe);
  tape.insert("bad.tap", bad);
  const saved = tape.snapshot();
  for (const bytes of [[], [2], [1, 0, 0], [0, 0], [...bad, 2, 0, 255]]) {
    assert.throws(() => tape.insert("short.tap", Uint8Array.from(bytes)), /TAP/);
  }
  assert.throws(() => tape.insert("large.tap", new Uint8Array(spectrumTapeLimit + 1)), /1 MiB/);
  assert.throws(() => tape.record(), /blank/);
  assert.deepEqual(tape.snapshot(), saved);
  bad.fill(0);
  assert.deepEqual([...tape.exportTap()], saved.bytes);
});

test("record MIC changes across a partial byte and ignore unrelated clicks and unpaired pulses", () => {
  const machine = createZ80Spectrum48k(empty);
  const tape = new SpectrumCassette(machine);
  tape.blank(); tape.record();
  function edge(board: typeof machine, recorder: SpectrumCassette, clocks: number) {
    board.ports.writePort(0x700, board.ula.mic() ? 7 : 15);
    recorder.advance(clocks);
  }
  function pilot() {
    edge(machine, tape, 10_000);
    for (let i = 0; i < 3223; i++) edge(machine, tape, 2168);
    edge(machine, tape, 667); edge(machine, tape, 735);
  }
  edge(machine, tape, 918);
  pilot();
  edge(machine, tape, 855); edge(machine, tape, 1710);
  assert.equal(tape.inspect().pending, 0);
  pilot();
  const data = [0xff, 0x81, 0x7e];
  const pulses = data.flatMap(byte => Array.from({ length: 16 }, (_, i) => byte & (128 >> (i >> 1)) ? 1710 : 855));
  for (const duration of pulses.slice(0, 23)) edge(machine, tape, duration);
  tape.advance(73);
  const saved = tape.snapshot(), partial = saved.recording!;
  assert.deepEqual([partial.block, partial.bits, partial.byte, partial.first], [[255], 3, 4, false]);
  assert.throws(() => new SpectrumCassette(machine, { ...saved, recording: { ...partial, byte: 8 } }), /Partial byte/);
  const board = createZ80Spectrum48k(empty, machine.snapshot());
  const restored = new SpectrumCassette(board, saved);
  for (const [m, t] of [[machine, tape], [board, restored]] as const) {
    edge(m, t, 855 - 73);
    for (const duration of pulses.slice(24)) edge(m, t, duration);
    edge(m, t, 945);
    assert.throws(() => t.exportTap(), /Stop/);
    t.stop();
    assert.deepEqual([...t.exportTap()], [3, 0, ...data]);
  }
  assert.deepEqual(saved.recording!.block, [255]);
  tape.eject();
  assert.equal(tape.inspect().name, null);
});
