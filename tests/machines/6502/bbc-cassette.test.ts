import assert from "node:assert/strict";
import { test } from "node:test";
import { BbcMicro } from "../../../src/machines/6502/bbc-micro/runtime.js";
import { cellClocks, uefChunks } from "../../../src/machines/6502/bbc-micro/uef.js";

const empty = { os: null, basic: null, dfs: null };
const header = [85, 69, 70, 32, 70, 105, 108, 101, 33, 0, 10, 0];
const carrier = [0x10, 1, 2, 0, 0, 0, 0xe0, 0x01];
const data = [0, 1, 2, 0, 0, 0, 0x2a, 0x41];
const store = (address: number, byte: number) => [0xa9, byte, 0x8d, address, 0xfe];

function program(...bytes: number[]) {
  const snapshot = new BbcMicro(empty).snapshot();
  const bbc = new BbcMicro(empty, { ...snapshot, cpu: { ...snapshot.cpu, pc: 0x200 } });
  const loop = 0x200 + bytes.length;
  [...bytes, 0x4c, loop & 255, loop >> 8].forEach((value, i) => bbc.machine.ram.write(0x200 + i, value));
  return bbc;
}

test("A 6502 transmitter records completed frames and resumes halfway through one", () => {
  // Synthetic MOS block with embedded sync bytes, arbitrary CRCs and repeated trailer padding.
  const block = [0x2a, 65, 0, 0, 25, 255, 255, 35, 128, 255, 255, 0, 0, 3, 0, 128, 0, 0, 0, 0,
    0x11, 0x22, 1, 0x2a, 0xff, 0x33, 0x2a];
  const ready = [0xad, 8, 0xfe, 0x29, 2, 0xf0, 0xf9]; // LDA status, AND #2, BEQ back
  const bbc = program(...store(0x10, 0x81), ...store(8, 0x15),
    ...[0xaa, ...block, 0x2a, 0x2a].flatMap(byte => [...ready, ...store(9, byte)]), ...ready, ...store(0x10, 1));
  bbc.tape.record();
  bbc.runUntil(200_000);
  const mid = bbc.snapshot();
  assert.equal(mid.tape.mode, "record");
  assert.ok(mid.tape.frames.length > 0 && mid.tape.start !== null);
  assert.throws(() => bbc.tape.exportUef(), /motor/);
  const resumed = new BbcMicro(empty, JSON.parse(JSON.stringify(mid)));
  bbc.runUntil(520_000);
  resumed.runUntil(520_000);
  assert.deepEqual(resumed.snapshot(), bbc.snapshot());
  assert.equal(bbc.machine.serial.motor(), false);
  const image = bbc.tape.exportUef();
  assert.deepEqual(image, resumed.tape.exportUef());
  const chunks = uefChunks([...image]);
  assert.deepEqual(chunks.map(chunk => chunk.kind), ["carrier", "data", "carrier"]);
  assert.deepEqual([...image.slice(26, -8)], block);
  assert.equal(mid.tape.frames.length, 11);
  assert.throws(() => bbc.tape.record(), /Eject/);
});

test("Cassette motion follows the relay, including a checkpoint inside a character", () => {
  const image = Uint8Array.from([...header, ...carrier, ...data]);
  const bbc = program(...store(8, 0xd5), ...store(0x10, 0x81));
  bbc.tape.mount(image);
  image.fill(0);
  bbc.step();
  assert.deepEqual(bbc.tape.snapshot(), { mode: "play", bytes: [...header, ...carrier, ...data],
    chunk: 0, cell: 0, remaining: 0 });
  for (let i = 0; i < 3; i++) bbc.step();
  const start = bbc.ticks;
  bbc.runUntil(start + 208 * cellClocks);
  const { serial } = bbc.machine;
  assert.equal(serial.status(), 0x86);
  serial.read(1);
  bbc.runUntil(start + 485 * cellClocks + 100);
  assert.equal(serial.status(), 2);
  const mid = bbc.snapshot();
  const restored = new BbcMicro(empty, JSON.parse(JSON.stringify(mid)));
  for (const board of [bbc, restored]) {
    board.runUntil(start + 490 * cellClocks);
    assert.equal(board.machine.serial.status(), 0x83);
    assert.equal(board.machine.serial.read(1), 0x2a);
    board.runUntil(start + 500 * cellClocks);
    assert.equal(board.machine.serial.read(1), 0x41);
  }
  assert.deepEqual(restored.snapshot(), bbc.snapshot());
  const playback = mid.tape;
  assert.equal(playback.mode, "play");
  assert.throws(() => new BbcMicro(empty, { ...mid, tape: { ...playback, cell: 100 } }), /Cell/);
});

test("UEF rejects invalid lengths, unsupported chunks and truncated images before replacing a tape", () => {
  const bbc = new BbcMicro(empty);
  const image = Uint8Array.from([...header, ...data]);
  bbc.tape.mount(image);
  for (const bytes of [[], header, [...header, 0], [...header, 1, 1, 0, 0, 0, 0],
    [...header, 0, 1, 0, 0, 0, 128], [...header, ...data.slice(0, -1)]]) {
    assert.throws(() => bbc.tape.mount(Uint8Array.from(bytes)), /UEF/);
    assert.deepEqual(bbc.tape.exportUef(), image);
  }
  bbc.tape.eject();
  assert.throws(() => bbc.tape.exportUef(), /No cassette/);
  bbc.tape.record();
  assert.throws(() => bbc.tape.exportUef(), /No complete/);
});
