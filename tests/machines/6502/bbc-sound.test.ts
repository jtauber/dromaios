import assert from "node:assert/strict";
import { test } from "node:test";
import { BbcMicro } from "../../../src/machines/6502/bbc-micro/runtime.js";

test("The system VIA and IC32 drive the PSG while the sample clock runs independently of the host", () => {
  const roms = { os: null, basic: null, dfs: null };
  const writes: [number, number][] = [];
  const snapshot = new BbcMicro(roms).snapshot();
  const bbc = new BbcMicro(roms, { ...snapshot, cpu: { ...snapshot.cpu, pc: 0x200 } },
    { write: (tick, value) => writes.push([tick, value]) });
  const via = (port: number, byte: number) => [0xa9, byte, 0x8d, 0x40 + port, 0xfe];
  // Release WE, enable keyboard autoscan, drive all eight data lines, then enable tone 0.
  const program = [...via(2, 15), ...via(0, 8), ...via(0, 11), ...via(3, 255), ...via(15, 0x90), ...via(0, 0)];
  program.push(0x4c, program.length, 2);
  program.forEach((value, i) => bbc.machine.ram.write(0x200 + i, value));
  for (let i = 0; i < 12; i++) bbc.step();
  const enabled = bbc.ticks;
  bbc.runUntil(enabled + 13_001);
  assert.deepEqual(writes, [[enabled + 14, 0x90]]);
  const mark = bbc.ticks;
  const samples: number[] = [];
  const resumed = new BbcMicro(roms, bbc.snapshot(), { sample: value => samples.push(value) });
  bbc.runUntil(50_000);
  resumed.runUntil(50_000);
  assert.deepEqual(resumed.snapshot(), bbc.snapshot());
  assert.equal(samples.length, Math.floor(bbc.ticks * 3 / 125) - Math.floor(mark * 3 / 125));
  assert.deepEqual(new Set(samples), new Set([0.25, -0.25]));
});
