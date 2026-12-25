/** Compare the public CPU against a local jsbeeb checkout. See docs/machines/bbc-micro.md. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Cpu6502 } from "../src/components/cpus/generated/6502-cpu.ts";
import type { Cpu6502InterruptSource, Cpu6502Sampler } from "../src/components/cpus/generated/6502-cpu.ts";

const root = process.argv[2];
if (!root) throw new Error("Supply the path to the pinned jsbeeb checkout.");
const external = (name: string) => import(pathToFileURL(resolve(root, "src", name)).href);
const { newBenchmarkMachine } = await external("benchmark-machine.js");
const { BBC } = await external("keymap.js");
const image = (name: string) => readFileSync(resolve(root, "public", name));
const os = image("roms/os.rom"), banks = [image("roms/BASIC.ROM"), image("roms/b/DFS-1.2.rom")];

async function replay(elite: boolean) {
  const machine = await newBenchmarkMachine("B-stock", {}, { drainKind: "js" });
  const reference = machine.processor;
  let waits = 0, clocks = 0, instructions = 0, irq = 0, nmi = 0, masked = 0, redirected = 0;
  let ram = Buffer.alloc(32768, 0xff).fill(0, 0, 256), bank = 0;
  const reads: [number, number][] = [], writes: [number, number][] = [];
  const io = (address: number) => address >= 0xfc00 && address < 0xff00;
  reference.debugRead.add((address: number, value: number) => {
    if (io(address) || (address >= 0x8000 && address < 0xc000 && reference.pagedBank >= 14)) reads.push([address, value]);
  });
  reference.debugWrite.add((address: number, value: number) => { writes.push([address, value]); });
  const bus = {
    size: 65536,
    read(address: number) {
      if (address < 0x8000) return ram[address]!;
      const rom = banks[bank];
      if (address < 0xc000 && rom) return rom[address & 0x3fff]!;
      if (address >= 0xc000 && !io(address)) return os[address & 0x3fff]!;
      // jsbeeb also reports dummy reads. Never supply ROM or main RAM from the reference.
      while (reads.length && reads[0]![0] !== address) reads.shift();
      const read = reads.shift();
      if (!read) throw new Error(`Unexpected device read at $${address.toString(16)}`);
      return read[1];
    },
    write(address: number, value: number) {
      // The reference can omit the old-value write of a read-modify-write instruction.
      if (address < 0x8000 && ram[address] === value && (writes[0]?.[0] !== address || writes[0]?.[1] !== value)) return;
      const write = writes.shift();
      if (write?.[0] !== address || write[1] !== value) assert.deepEqual([address, value], write);
      if (address < 0x8000) ram[address] = value;
      if (address >= 0xfe30 && address <= 0xfe3f) bank = value & 3;
    },
  };
  let cpu = new Cpu6502(bus, { a: 0, x: 0, y: 0, pc: 0, sp: 0,
    flags: { n: false, v: false, d: false, i: false, z: false, c: false } });
  cpu.reset();

  // Capture inputs before jsbeeb applies its mask. Its interrupt result is only an assertion.
  const polls: { clock: number; irq: boolean; nmi: boolean }[] = [];
  let entered: Cpu6502InterruptSource | undefined, entryEdge: boolean | undefined;
  const slow = reference.polltimeAddr.bind(reference), check = reference.checkInt.bind(reference);
  reference.polltimeAddr = (cycles: number, address: number, write: boolean) => {
    const start = machine.elapsedCycles;
    slow(cycles, address, write);
    waits += machine.elapsedCycles - start - cycles;
  };
  reference.checkInt = () => {
    polls.push({ clock: machine.elapsedCycles - waits - clocks, irq: !!reference.interrupt, nmi: !!reference._nmiEdge });
    check();
  };
  const polltime = reference.polltime.bind(reference), brk = reference.brk.bind(reference);
  reference.brk = (external: boolean) => {
    // Capture the edge latch at vector selection, before acknowledgement clears it.
    reference.polltime = (cycles: number) => {
      polltime(cycles);
      reference.polltime = polltime;
      assert.equal(cycles, 4);
      entryEdge = !!reference._nmiEdge;
    };
    return brk(external);
  };
  reference.debugInterrupt.add((source: Cpu6502InterruptSource) => { entered = source; });
  const sample: Cpu6502Sampler = clock => {
    const lines = polls.shift();
    if (lines?.clock !== clock) throw new Error(`Unexpected poll at clock ${clock} of instruction ${instructions}, expected ${lines?.clock}`);
    return lines;
  };
  const vector: Cpu6502Sampler = clock => {
    assert.equal(clock, 4);
    assert.notEqual(entryEdge, undefined);
    return { irq: false, nmi: !!entryEdge };
  };
  function compare() {
    instructions++;
    const step = cpu.stepSampled(softwareEntry ? vector : sample);
    clocks += step.clocks;
    if (polls.length) throw new Error(`Missed poll at instruction ${instructions}`);
    const pending = step.after.pendingInterrupt;
    if (pending === "irq" && step.after.flags.i) masked++;
    if (instructions === (elite ? 214_338 : 214_330)) {
      assert.equal(step.instruction?.address, 0xf12d);
      assert.equal(pending, "irq");
      // Reconstruct from detached CPU and RAM before consuming this already recognised request.
      ram = Buffer.from(ram);
      cpu = new Cpu6502(bus, JSON.parse(JSON.stringify(cpu.snapshot())));
    }
    if (pending) {
      const entry = cpu.stepSampled(vector);
      assert.equal(entry.outcome, "accepted");
      assert.equal(entry.source, entered);
      if (pending !== entry.source) redirected++;
      if (entry.source === "irq") irq++;
      else nmi++;
      clocks += entry.clocks;
      if (instructions === (elite ? 214_338 : 214_330)) {
        assert.equal(entry.after.pc, 0xdc1c);
        assert.equal(entry.after.sp, 0xe6);
        assert.deepEqual([...ram.subarray(0x1e7, 0x1ea)], [0x25, 0x2e, 0xf1]);
        assert.equal(clocks + waits, elite ? 724_220 : 724_204);
      }
    } else if (entered) throw new Error(`Missed ${entered} at instruction ${instructions}`);
    if (writes.length) throw new Error(`Missing write at instruction ${instructions}`);
    reads.length = 0;
    entered = undefined;
    entryEdge = undefined;
    const state = pending ? cpu.snapshot() : step.after, f = state.flags;
    const flags = (+f.n << 7) | (+f.v << 6) | (+f.d << 3) | (+f.i << 2) | (+f.z << 1) | +f.c;
    if (state.pc !== reference.pc || state.sp !== reference.s || state.a !== reference.a || state.x !== reference.x ||
        state.y !== reference.y || flags !== (reference.p.asByte() & 0xcf) || clocks + waits !== machine.elapsedCycles) {
      throw new Error(`Diverged after instruction ${instructions} at $${step.before.pc.toString(16)}`);
    }
  }
  let started = false, softwareEntry = false;
  reference.debugInstruction.add((_address: number, opcode: number) => {
    if (started) compare();
    softwareEntry = opcode === 0;
    started = true;
  });
  async function press(keys: string, down: number, up: number) {
    for (const key of keys.split("+")) reference.sysvia.keyDownRaw(BBC[key]);
    await machine.runFor(down);
    for (const key of keys.split("+")) reference.sysvia.keyUpRaw(BBC[key]);
    if (up) await machine.runFor(up);
  }
  if (elite) {
    machine.loadDiscData(image("discs/elite.ssd"), "elite.ssd");
    await press("SHIFT", 2_000_000, 24_000_000);
    await press("N", 400_000, 4_000_000);
    await press("F0", 400_000, 16_000_000);
    await press("A", 600_000, 0);
  } else {
    await machine.runFor(4_000_000);
    for (const key of [..."PRINT", "SPACE", "K6", "SHIFT+COLON_STAR", "K7", "RETURN"]) await press(key, 140_000, 120_000);
    await machine.runFor(1_400_000);
  }
  compare();
  assert.ok(ram.equals(reference.ramRomOs.subarray(0, ram.length)));
  const digest = createHash("sha256").update(ram).digest("hex");
  assert.equal(digest, elite ? "24277ffe352989e4e00cee5bc27a27562fe67c9f9e87d42a46e99d8358187eea"
    : "024d2ce5314de7372e9dc87350801d7abdc89d5b3e8e5160e9e6c9f37c39c40f");
  const totals = { instructions, irq, nmi, masked, redirected, clocks, waits };
  assert.deepEqual(totals, elite
    ? { instructions: 14_030_359, irq: 3210, nmi: 52_776, masked: 138, redirected: 19, clocks: 47_078_354, waits: 321_648 }
    : { instructions: 2_230_423, irq: 907, nmi: 0, masked: 22, redirected: 0, clocks: 7_970_183, waits: 29_818 });
  console.log(elite ? "Elite" : "BBC BASIC", totals, digest);
}

await replay(false);
await replay(true);
