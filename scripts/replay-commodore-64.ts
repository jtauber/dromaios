/** Replay one PAL x64sc boot. See docs/machines/commodore-64.md. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Cpu6510 } from "../src/components/cpus/generated/6510-cpu.ts";
import { C64Bus, type C64Registers } from "../src/machines/6510/commodore-64/bus.ts";

const [data, capture] = process.argv.slice(2);
if (!data || !capture) throw new Error("Supply VICE's data directory and the monitor capture directory.");
const rom = (name: string) => readFileSync(join(data, "C64", name));
const firmware = { basic: rom("basic-901226-01.bin"), kernal: rom("kernal-901227-03.bin"), characters: rom("chargen-901225-01.bin") };

// Until there are 6526s, supply the observed device inputs and interrupt boundaries.
// The ROM initialises the timer twice, on reset and after detecting PAL.
function cia(read: (register: number) => number): C64Registers {
  return { read, peek() { throw new Error("Unexpected CIA peek"); }, write() {} };
}
const timerControl = [0x08, 0x01], serialPort = [0x47, 0x97];
function input(sequence: number[]) {
  const byte = sequence.shift();
  assert.ok(byte !== undefined, "Unexpected extra CIA read");
  return byte;
}
const connections = {
  cia1: cia(register => {
    switch (register) {
      case 1: return 0xff;
      case 13: return 0x81;
      case 14: return input(timerControl);
      default: throw new Error(`Unexpected CIA1 read at ${register}`);
    }
  }),
  cia2: cia(register => { assert.equal(register, 0); return input(serialPort); }),
};

// The monitor starts after reset, six periods into line zero.
const start = new C64Bus(firmware).snapshot();
const bus = new C64Bus(firmware, connections, { ...start, ram: readFileSync(join(capture, "start.bin")),
  clock: 6, video: { ...start.video, cycle: 6 } });
const cpu = new Cpu6510(bus, {
  pc: bus.read(0xfffc) | bus.read(0xfffd) << 8, a: 0, x: 0, y: 0, sp: 0, ddr: 0, port: 0,
  flags: { n: false, v: false, d: false, i: true, z: true, c: false },
});
const log = readFileSync(join(capture, "boot.log"), "latin1");
// Each monitor row describes the machine before a pending fetch, including any RDY hold.
// VICE shows a B bit and a spare bit between V and D. Neither is stored.
const row = /^\.C:([\da-f]{4}) +([\da-f]{2}) .* - A:(..) X:(..) Y:(..) SP:(..) (.{8}) +(\d+)$/gim;
let instructions = 0, interrupts = 0, delays = 0, waits = 0;
for (const match of log.matchAll(row)) {
  const [pc, opcode, a, x, y, sp] = match.slice(1, 7).map(value => parseInt(value, 16));
  if (pc === 0xff48) {
    const entry = cpu.interruptTimed("irq");
    assert.equal(entry.outcome, "accepted");
    waits += entry.waits;
    if (entry.waits) delays++;
    interrupts++;
  }
  const state = cpu.snapshot(), f = state.flags;
  assert.deepEqual([state.pc, bus.peek(state.pc), state.a, state.x, state.y, state.sp], [pc, opcode, a, x, y, sp], match[0]);
  const flags = [0, 1, 4, 5, 6, 7].map(bit => match[7]![bit] !== ".");
  assert.deepEqual([f.n, f.v, f.d, f.i, f.z, f.c], flags, match[0]);
  if (pc === 0xfd50) assert.deepEqual([bus.peek(0), bus.peek(1)], [0x2f, 0x37]);
  assert.equal(bus.clock, Number(match[8]), match[0]);
  if (pc === 0xe5cd) break;
  const startClock = bus.clock;
  const step = cpu.stepTimed();
  assert.equal(step.outcome, "executed", match[0]);
  assert.equal(bus.clock, startClock + step.clocks);
  instructions++;
  if (step.waits) {
    assert.ok(step.waits >= 40 && step.waits <= 43, match[0]);
    waits += step.waits;
    delays++;
  }
}
assert.equal(cpu.snapshot().pc, 0xe5cd);
assert.deepEqual(bus.ram, new Uint8Array(readFileSync(join(capture, "end.bin"))));
const result = { instructions, interrupts, delays, waits, clock: bus.clock };
assert.deepEqual(result, { instructions: 595_200, interrupts: 5, delays: 175, waits: 7_492, clock: 2_141_788 });
console.log(result);

// Restore the same first keyboard wait for each isolated monitor experiment.
// Unlike "trace exec", instruction history reports the successful fetch.
const checkpoint = bus.snapshot(), registers = cpu.snapshot();
function probe(program: readonly number[]) {
  const board = new C64Bus(firmware, {}, checkpoint);
  board.ram.set(program, 0xc000);
  board.ram[0xc100] = 0;
  const processor = new Cpu6510(board, { ...registers, pc: 0xc000 });
  return { board, processor };
}

for (const [program, loop, start, store, fetch, stop, counter] of [
  [[0x78, 0xea, 0xea, 0xea, 0xea, 0x8d, 0, 0xc1, 0x4c, 5, 0xc0], 0xc005, 2_145_725, 2_145_729, 2_145_771, 2_145_781, 0],
  [[0x78, 0xee, 0, 0xc1, 0x4c, 1, 0xc0], 0xc001, 2_145_723, 2_145_729, 2_145_771, 2_145_783, 0xb7],
  [[0x78, 0xea, 0xee, 0, 0xc1, 0x4c, 2, 0xc0], 0xc002, 2_145_725, 2_145_774, 2_145_774, 2_145_786, 0xb7],
] as const) {
  const { board, processor } = probe(program);
  while (board.clock < start) processor.stepTimed();
  assert.equal(board.clock, start);
  assert.equal(processor.snapshot().pc, loop);
  processor.stepTimed();
  assert.equal(board.clock, store);
  const jump = processor.stepTimed();
  assert.equal(store + jump.cycles.findIndex(cycle => cycle.kind === "read"), fetch);
  while (board.clock < stop) processor.stepTimed();
  assert.equal(board.clock, stop);
  assert.equal(processor.snapshot().pc, loop);
  assert.equal(board.ram[0xc100], counter);
  console.log({ start, store, fetch, counter: board.ram[0xc100] });
}

const { board, processor } = probe([0x78, 0xea, 0x4c, 1, 0xc0]);
while (board.clock < 2_145_727) processor.stepTimed();
assert.equal(board.clock, 2_145_727);
assert.equal(processor.stepTimed().waits, 43);
assert.equal(processor.snapshot().pc, 0xc001);
assert.equal(board.clock, 2_145_773);
console.log("JMP reached the following NOP at", board.clock);
