import assert from "node:assert/strict";
import { test } from "node:test";
import { Cpu6510 } from "../../../src/components/cpus/generated/6510-cpu.js";
import { Mos6569 } from "../../../src/components/devices/generated/mos-6569.js";
import { C64Bus, type C64Registers } from "../../../src/machines/6510/commodore-64/bus.js";

const firmware = {
  basic: new Uint8Array(8192).fill(0x94), kernal: new Uint8Array(8192).fill(0x85),
  characters: new Uint8Array(4096).fill(0x3c),
};
const entry = { a: 0, x: 0, y: 10, pc: 0xc000, sp: 0xf3, ddr: 0x2f, port: 0xe7,
  flags: { n: false, v: false, d: false, i: false, z: true, c: false } };

test("KERNAL port setup drives pins, keeps the latch and leaves video data in underlying RAM", () => {
  const bus = new C64Bus(firmware, { videoData: () => 0x81 });
  const cpu = new Cpu6510(bus, { ...entry, ddr: 0, port: 0 });
  bus.ram.set([0xa9, 0xe7, 0x85, 1, 0xa9, 0x2f, 0x85, 0, 0xa5, 1, 0xa5, 0], entry.pc);
  cpu.step(); cpu.step();
  assert.equal(bus.peek(1), 0x17);
  cpu.step(); cpu.step();
  assert.equal(bus.peek(1), 0x37);
  assert.equal(cpu.step().after.a, 0x37);
  assert.equal(cpu.step().after.a, 0x2f);
  assert.equal(cpu.snapshot().port, 0xe7);
  assert.deepEqual([bus.videoRead(0), bus.videoRead(1)], [0x81, 0x81]);
  assert.equal(bus.peek(0xa000), 0x94);
  const reset = cpu.reset();
  assert.equal(reset.after.pc, 0x8585);
  assert.equal(bus.peek(0), 0);
  assert.equal(bus.peek(1), 0x17);
});

test("VICE's eight-way PLA probe stores through all three ROMs and reads the selected banks", () => {
  const bus = new C64Bus(firmware);
  const cpu = new Cpu6510(bus, entry);
  bus.ram.set([
    0x78, 0xa9, 0x33, 0x85, 1, 0xa9, 0x5a, 0x8d, 0, 0xa0, 0x8d, 0, 0xd0, 0x8d, 0, 0xe0, 0xa2, 7,
    0x8a, 9, 0x30, 0x85, 1, 0xad, 0, 0xa0, 0x9d, 0, 0xc1, 0xad, 0, 0xd0, 0x9d, 8, 0xc1,
    0xad, 0, 0xe0, 0x9d, 0x10, 0xc1, 0xca, 0x10, 0xe6, 0xa9, 0x37, 0x85, 1, 0xea,
  ], entry.pc);
  while (bus.clock < 350 && cpu.snapshot().pc !== 0xc030) cpu.stepTimed();
  assert.equal(cpu.snapshot().pc, 0xc030);
  assert.equal(bus.clock, 339);
  assert.deepEqual([...bus.ram.slice(0xc100, 0xc118)], [
    0x5a, 0x5a, 0x5a, 0x94, 0x5a, 0x5a, 0x5a, 0x94,
    0x5a, 0x3c, 0x3c, 0x3c, 0x5a, 0, 0, 0,
    0x5a, 0x5a, 0x85, 0x85, 0x5a, 0x5a, 0x85, 0x85,
  ]);
  assert.deepEqual([bus.ram[0xa000], bus.ram[0xd000], bus.ram[0xe000]], [0x5a, 0x5a, 0x5a]);
});

test("I/O mirrors, separate colour nibbles, undriven expansion windows and non-destructive peeks", () => {
  const operations: number[] = [];
  function registers(id: number): C64Registers {
    return {
      read(offset) { operations.push(id + offset); return 42; },
      peek(offset) { return id + offset; },
      write(offset, byte) { operations.push(id + offset, byte); },
    };
  }
  const bus = new C64Bus(firmware, { sid: registers(32), cia1: registers(64), cia2: registers(80), videoData: () => 0xa5 });
  bus.write(0xd3c0, 0x34);
  assert.equal(bus.peek(0xd000), 0x34);
  assert.deepEqual([bus.peek(0xd7ff), bus.peek(0xdcfd), bus.peek(0xddfd)], [63, 77, 93]);
  assert.deepEqual(operations, []);
  for (const address of [0xd41f, 0xdc0d, 0xdd0d]) {
    bus.write(address, 7);
    assert.equal(bus.read(address), 42);
  }
  assert.deepEqual(operations, [63, 7, 63, 77, 7, 77, 93, 7, 93]);
  bus.write(0xdbff, 0xef);
  assert.equal(bus.colour[1023], 15);
  assert.equal(bus.read(0xdbff), 0xaf);
  for (const address of [0xd400, 0xdbff, 0xdc00, 0xdd00, 0xde00, 0xdfff]) {
    bus.write(address, 99);
    assert.equal(bus.ram[address], 0);
  }
  assert.deepEqual([bus.read(0xde00), bus.read(0xdfff)], [0xa5, 0xa5]);
});

test("CIA2 pins select four independent VIC banks, with character ROM in banks zero and two", () => {
  const bus = new C64Bus(firmware);
  bus.write(0xdd00, 0);
  assert.equal(bus.videoBank, 0);
  bus.write(0xddf2, 3);
  for (let bank = 0; bank < 4; bank++) {
    bus.write(0xdd10, 3 - bank);
    bus.ram[bank * 0x4000 + 0x1000] = 0xa0 + bank;
    bus.ram[bank * 0x4000 + 0x2000] = 0xb0 + bank;
    assert.equal(bus.videoBank, bank * 0x4000);
    assert.equal(bus.videoRead(0x1000), bank % 2 ? 0xa0 + bank : 0x3c);
    assert.equal(bus.videoRead(0x2000), 0xb0 + bank);
    assert.equal(bus.peek(0xa000), 0x94);
    assert.equal(bus.peek(0xe000), 0x85);
  }
  bus.write(0xd018, 0x1e);
  assert.deepEqual([bus.video.screenBase(), bus.video.characterBase(), bus.video.bitmapBase()], [0x400, 0x3800, 0x2000]);
  assert.equal(new C64Bus(firmware, {}, bus.snapshot()).videoBank, 0xc000);
});

test("the PAL raster grants forty CPU halves on each of 25 bad lines with three clocks of warning", () => {
  const vic = new Mos6569();
  vic.write(0x11, 0x1b);
  for (let line = 0; line < 312; line++) {
    assert.equal(vic.read(0x12), line & 255);
    assert.equal(vic.read(0x11), line >= 256 ? 0x9b : 0x1b);
    const bad = line >= 51 && line <= 243 && line % 8 === 3;
    assert.equal(vic.badLine(), bad);
    for (let cycle = 0; cycle < 63; cycle++) {
      assert.equal(vic.available(), !bad || cycle < 11 || cycle > 53);
      assert.equal(vic.addressEnabled(), !bad || cycle < 14 || cycle > 53);
      vic.tick();
    }
  }
  assert.equal(vic.snapshot().line, 0);
  assert.equal(vic.read(0x19), 0x71);
  vic.write(0x1a, 1);
  assert.equal(vic.irq(), true);
  vic.write(0x19, 1);
  assert.equal(vic.irq(), false);
  vic.write(0x11, 3);
  for (let i = 0; i < 51 * 63; i++) vic.tick();
  vic.write(0x11, 0x1b);
  assert.equal(vic.badLine(), false);
});

function onLine51(cycle: number, program: number[]) {
  const start = new C64Bus(firmware).snapshot();
  const bus = new C64Bus(firmware, {}, { ...start, clock: 2_145_717 + cycle,
    video: { ...start.video, line: 51, cycle, enabled: true } });
  bus.write(0xd011, 0x1b);
  bus.ram.set(program, entry.pc);
  return bus;
}

test("VICE shows JMP waiting on its operand and a store finishing during the warning", () => {
  const read = onLine51(10, [0x4c, 1, 0xc0]);
  const jump = new Cpu6510(read, entry).stepTimed();
  assert.equal(jump.waits, 43);
  assert.equal(read.clock, 2_145_773);
  assert.ok(jump.cycles.slice(1, 44).every(c => c.kind === "wait" && c.address === 0xc001));
  const write = onLine51(8, [0x8d, 0, 0xc1, 0xea]);
  const cpu = new Cpu6510(write, { ...entry, a: 99 });
  assert.equal(cpu.stepTimed().clocks, 4);
  assert.equal(write.ram[0xc100], 99);
  assert.equal(cpu.stepTimed().waits, 42);
});

test("VICE INC store reports and successful JMP fetches agree on both sides of BA, also after restore", () => {
  for (const [phase, store, fetch] of [[6, 2_145_729, 2_145_771], [8, 2_145_774, 2_145_774]] as const) {
    const bus = onLine51(phase, [0xee, 0, 0xc1, 0x4c, 0, 0xc0]);
    const cpu = new Cpu6510(bus, entry);
    const snapshot = bus.snapshot(), state = cpu.snapshot();
    function run(machine: C64Bus, processor: Cpu6510) {
      const inc = processor.stepTimed();
      assert.equal(machine.clock, store);
      assert.deepEqual(inc.accesses.slice(-2).map(c => [c.kind, c.value]), [["write", 0], ["write", 1]]);
      const jmp = processor.stepTimed();
      assert.equal(store + jmp.cycles.findIndex(c => c.kind === "read"), fetch);
      return { inc, jmp, board: machine.snapshot() };
    }
    const first = run(bus, cpu);
    const restored = new C64Bus(firmware, {}, snapshot);
    assert.deepEqual(run(restored, new Cpu6510(restored, state)), first);
  }
});

test("the three stack writes can all finish before AEC drops, then the IRQ vector waits forty clocks", () => {
  const board = onLine51(9, []);
  const cpu = new Cpu6510(board, entry);
  const irq = cpu.interruptTimed("irq");
  assert.equal(irq.clocks, 47);
  assert.deepEqual(irq.cycles.slice(0, 5).map(c => c.kind), ["read", "read", "write", "write", "write"]);
  assert.ok(irq.cycles.slice(5, 45).every(c => c.kind === "wait" && c.address === 0xfffe));
  assert.equal(irq.after.pc, 0x8585);
});

test("a board timer keeps running throughout a held operand and is visible at the elapsed IRQ poll", () => {
  const start = onLine51(10, [0xad, 0, 0xc1]).snapshot();
  let timer = 20;
  const lines: boolean[] = [];
  const bus = new C64Bus(firmware, { tick() { lines.push(--timer <= 0); } }, start);
  const cpu = new Cpu6510(bus, entry);
  const sample = cpu.stepSampled(period => ({ irq: lines[period - 1]!, nmi: false }));
  assert.equal(sample.waits, 43);
  assert.equal(lines.length, 47);
  assert.equal(sample.after.pendingInterrupt, "irq");
  assert.throws(() => new C64Bus(firmware, {}, { ...start, clock: 0 }), /raster/);
});
