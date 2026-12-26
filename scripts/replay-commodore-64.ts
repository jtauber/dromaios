/** Replay one PAL x64sc boot with the public 6502. See docs/machines/commodore-64.md. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Cpu6502 } from "../src/components/cpus/generated/6502-cpu.ts";

const [data, capture] = process.argv.slice(2);
if (!data || !capture) throw new Error("Supply VICE's data directory and the monitor capture directory.");
const rom = (name: string) => readFileSync(join(data, "C64", name));
const basic = rom("basic-901226-01.bin"), kernal = rom("kernal-901227-03.bin");
const ram = readFileSync(join(capture, "start.bin"));
assert.equal(ram.length, 65536);

// This boot never switches out BASIC, I/O or KERNAL. Replay the two CIA
// initialisations, first on reset and then after the ROM detects PAL.
let nextClock = 0;
const timerControl = [0x08, 0x01], serialPort = [0x47, 0x97];
function input(sequence: number[]) {
  const byte = sequence.shift();
  assert.ok(byte !== undefined, "Unexpected extra CIA read");
  return byte;
}

function read(address: number) {
  if (address === 1) return 0x37; // Cassette switch released.
  if (address >= 0xa000 && address < 0xc000) return basic[address - 0xa000]!;
  if (address >= 0xe000) return kernal[address - 0xe000]!;
  if (address < 0xd000) return ram[address]!;
  switch (address) {
    // LDA $D012 samples the raster on the last clock before the next opcode.
    case 0xd012: return (Math.floor((nextClock - 1) / 63) % 312) & 255;
    case 0xd019: return 0x71;
    case 0xdc01: return 0xff;
    case 0xdc0d: return 0x81;
    case 0xdc0e: return input(timerControl);
    case 0xdd00: return input(serialPort);
    default: throw new Error(`Unexpected I/O read at $${address.toString(16)}`);
  }
}

function write(address: number, value: number) {
  if (address < 2) assert.equal(value & 7, 7, "Unexpected change to the boot memory map");
  else if (address < 0xd000 || address >= 0xe000) ram[address] = value;
}

// Start at the first opcode, after VICE has taken the reset vector.
const cpu = new Cpu6502({ size: ram.length, read, write }, {
  pc: read(0xfffc) | read(0xfffd) << 8, a: 0, x: 0, y: 0, sp: 0,
  flags: { n: false, v: false, d: false, i: true, z: true, c: false },
});
const log = readFileSync(join(capture, "boot.log"), "latin1");
// Each monitor row describes the machine just before the displayed opcode.
// VICE shows a B bit and a spare bit between V and D. Neither is stored.
const row = /^\.C:([\da-f]{4}) +([\da-f]{2}) .* - A:(..) X:(..) Y:(..) SP:(..) (.{8}) +(\d+)$/gim;
let instructions = 0, interrupts = 0, delays = 0, waits = 0;
for (const match of log.matchAll(row)) {
  const [pc, opcode, a, x, y, sp] = match.slice(1, 7).map(value => parseInt(value, 16));
  const previous = nextClock;
  nextClock = Number(match[8]);
  if (previous) {
    const step = cpu.stepTimed();
    assert.equal(step.outcome, "executed", match[0]);
    instructions++;
    let elapsed = step.clocks;
    // Use VICE's IRQ boundaries. The 6502 must push its own return address
    // and status, read the vector and eventually return through RTI.
    if (pc === 0xff48) {
      const entry = cpu.interruptTimed("irq");
      assert.equal(entry.outcome, "accepted");
      elapsed += entry.clocks;
      interrupts++;
    }
    const wait = nextClock - previous - elapsed;
    if (wait) {
      assert.ok(wait >= 40 && wait <= 43, `Unexpected delay ${wait} at clock ${nextClock}`);
      waits += wait;
      delays++;
    }
  }

  const state = cpu.snapshot(), f = state.flags;
  assert.deepEqual([state.pc, read(state.pc), state.a, state.x, state.y, state.sp], [pc, opcode, a, x, y, sp], match[0]);
  const flags = [0, 1, 4, 5, 6, 7].map(bit => match[7]![bit] !== ".");
  assert.deepEqual([f.n, f.v, f.d, f.i, f.z, f.c], flags, match[0]);
  if (pc === 0xe5cd) break;
}
assert.equal(cpu.snapshot().pc, 0xe5cd);
assert.deepEqual(ram, readFileSync(join(capture, "end.bin")));
const result = { instructions, interrupts, delays, waits, clock: nextClock };
assert.deepEqual(result, { instructions: 595_200, interrupts: 5, delays: 175, waits: 7_492, clock: 2_141_788 });
console.log(result);
