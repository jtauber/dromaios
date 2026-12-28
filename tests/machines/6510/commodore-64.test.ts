import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { Cpu6510 } from "../../../src/components/cpus/generated/6510-cpu.js";
import { Mos6569 } from "../../../src/components/devices/generated/mos-6569.js";
import { C64Bus, screenWidth } from "../../../src/machines/6510/commodore-64/bus.js";
import { firmware } from "../../helpers/c64-firmware.js";

function load(bus: C64Bus, program: number[]) {
  program.forEach((value, i) => bus.ram.write(entry.pc + i, value));
}

const entry = { a: 0, x: 0, y: 10, pc: 0xc000, sp: 0xf3, ddr: 0x2f, port: 0xe7,
  flags: { n: false, v: false, d: false, i: false, z: true, c: false } };

const initial = new C64Bus(firmware).snapshot();
function atEntry(cpu = entry, cycle?: number, videoData?: () => number) {
  const pins = (cpu.port & cpu.ddr) | (0x17 & ~cpu.ddr);
  const hardware = { ...initial.hardware, cpu, board: { ...initial.hardware.board, pins } };
  if (cycle !== undefined) {
    hardware.clock = { ticks: 2_145_717 + cycle };
    hardware.video = { ...hardware.video, line: 51, cycle, enabled: true };
  }
  return new C64Bus(firmware, { ...initial, hardware }, videoData);
}

test("KERNAL port setup drives pins, keeps the latch and leaves video data in underlying RAM", () => {
  const bus = atEntry({ ...entry, ddr: 0, port: 0 }, undefined, () => 0x81);
  const cpu = bus.cpu;
  load(bus, [0xa9, 0xe7, 0x85, 1, 0xa9, 0x2f, 0x85, 0, 0xa5, 1, 0xa5, 0]);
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
  const bus = atEntry(), cpu = bus.cpu;
  load(bus, [
    0x78, 0xa9, 0x33, 0x85, 1, 0xa9, 0x5a, 0x8d, 0, 0xa0, 0x8d, 0, 0xd0, 0x8d, 0, 0xe0, 0xa2, 7,
    0x8a, 9, 0x30, 0x85, 1, 0xad, 0, 0xa0, 0x9d, 0, 0xc1, 0xad, 0, 0xd0, 0x9d, 8, 0xc1,
    0xad, 0, 0xe0, 0x9d, 0x10, 0xc1, 0xca, 0x10, 0xe6, 0xa9, 0x37, 0x85, 1, 0xea,
  ]);
  while (bus.clock < 350 && cpu.snapshot().pc !== 0xc030) cpu.stepTimed();
  assert.equal(cpu.snapshot().pc, 0xc030);
  assert.equal(bus.clock, 339);
  assert.deepEqual(bus.snapshot().hardware.ram.slice(0xc100, 0xc118), [
    0x5a, 0x5a, 0x5a, 0x94, 0x5a, 0x5a, 0x5a, 0x94,
    0x5a, 0x3c, 0x3c, 0x3c, 0x5a, 0, 0, 0,
    0x5a, 0x5a, 0x85, 0x85, 0x5a, 0x5a, 0x85, 0x85,
  ]);
  assert.deepEqual([0xa000, 0xd000, 0xe000].map(a => bus.ram.read(a)), [0x5a, 0x5a, 0x5a]);
});

test("I/O mirrors, separate colour nibbles, undriven expansion windows and non-destructive peeks", () => {
  const bus = new C64Bus(firmware, undefined, () => 0xa5);
  bus.write(0xd3c0, 0x34);
  assert.equal(bus.peek(0xd000), 0x34);
  bus.write(0xd7ee, 0x37);
  assert.equal(bus.peek(0xd7ff), 0x37);
  assert.equal(bus.sid.frequency(2), 0x37);
  for (const [base, cia] of [[0xdc00, bus.cia1], [0xdd00, bus.cia2]] as const) {
    bus.write(base + 0xfd, 0x90);
    cia.flagPin(true);
    cia.tick();
    assert.equal(bus.peek(base + 13), 0x90);
    assert.equal(cia.irq(), true);
    assert.equal(bus.read(base + 0xfd), 0x90);
    assert.equal(cia.irq(), false);
  }
  bus.write(0xdbff, 0xef);
  assert.equal(bus.colour.read(1023), 15);
  assert.equal(bus.read(0xdbff), 0xaf);
  for (const address of [0xd400, 0xdbff, 0xdc00, 0xdd00, 0xde00, 0xdfff]) {
    bus.write(address, 99);
    assert.equal(bus.ram.read(address), 0);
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
    bus.ram.write(bank * 0x4000 + 0x1000, 0xa0 + bank);
    bus.ram.write(bank * 0x4000 + 0x2000, 0xb0 + bank);
    assert.equal(bus.videoBank, bank * 0x4000);
    assert.equal(bus.videoRead(0x1000), bank % 2 ? 0xa0 + bank : 0x3c);
    assert.equal(bus.videoRead(0x2000), 0xb0 + bank);
    assert.equal(bus.peek(0xa000), 0x94);
    assert.equal(bus.peek(0xe000), 0x85);
  }
  bus.write(0xd018, 0x1e);
  assert.deepEqual([bus.video.screenBase(), bus.video.characterBase(), bus.video.bitmapBase()], [0x400, 0x3800, 0x2000]);
  assert.equal(new C64Bus(firmware, bus.snapshot()).videoBank, 0xc000);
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

function onLine51(cycle: number, program: number[], a = 0) {
  const bus = atEntry({ ...entry, a }, cycle);
  bus.write(0xd011, 0x1b);
  load(bus, program);
  return bus;
}

test("VICE shows JMP waiting on its operand and a store finishing during the warning", () => {
  const read = onLine51(10, [0x4c, 1, 0xc0]);
  const jump = read.cpu.stepTimed();
  assert.equal(jump.waits, 43);
  assert.equal(read.clock, 2_145_773);
  assert.ok(jump.cycles.slice(1, 44).every(c => c.kind === "wait" && c.address === 0xc001));
  const write = onLine51(8, [0x8d, 0, 0xc1, 0xea], 99);
  const cpu = write.cpu;
  assert.equal(cpu.stepTimed().clocks, 4);
  assert.equal(write.ram.read(0xc100), 99);
  assert.equal(cpu.stepTimed().waits, 42);
});

test("VICE INC store reports and successful JMP fetches agree on both sides of BA, also after restore", () => {
  for (const [phase, store, fetch] of [[6, 2_145_729, 2_145_771], [8, 2_145_774, 2_145_774]] as const) {
    const bus = onLine51(phase, [0xee, 0, 0xc1, 0x4c, 0, 0xc0]);
    const snapshot = bus.snapshot();
    function run(machine: C64Bus, processor: Cpu6510) {
      const inc = processor.stepTimed();
      assert.equal(machine.clock, store);
      assert.deepEqual(inc.accesses.slice(-2).map(c => [c.kind, c.value]), [["write", 0], ["write", 1]]);
      const jmp = processor.stepTimed();
      assert.equal(store + jmp.cycles.findIndex(c => c.kind === "read"), fetch);
      return { inc, jmp, board: machine.snapshot() };
    }
    const first = run(bus, bus.cpu);
    const restored = new C64Bus(firmware, snapshot);
    assert.deepEqual(run(restored, restored.cpu), first);
  }
});

test("the three stack writes can all finish before AEC drops, then the IRQ vector waits forty clocks", () => {
  const board = onLine51(9, []);
  const cpu = board.cpu;
  const irq = cpu.interruptTimed("irq");
  assert.equal(irq.clocks, 47);
  assert.deepEqual(irq.cycles.slice(0, 5).map(c => c.kind), ["read", "read", "write", "write", "write"]);
  assert.ok(irq.cycles.slice(5, 45).every(c => c.kind === "wait" && c.address === 0xfffe));
  assert.equal(irq.after.pc, 0x8585);
});

test("CIA1 asserts IRQ while the VIC-II holds the final data read at cycle 11", () => {
  const bus = onLine51(9, [0xa5, 0x64]);
  bus.write(0xdc04, 20);
  bus.write(0xdc05, 0);
  bus.write(0xdc0d, 0x81);
  bus.write(0xdc0e, 1);
  const start = bus.snapshot();
  const sample = bus.step();
  assert.equal(sample.waits, 43);
  assert.equal(sample.clocks, 46);
  assert.equal(sample.after.pendingInterrupt, "irq");
  assert.deepEqual(new C64Bus(firmware, start).step(), sample);
  const irq = new C64Bus(firmware, bus.snapshot()).step();
  assert.equal(irq.outcome, "accepted");
  assert.equal(irq.after.pc, 0x8585);
  assert.throws(() => new C64Bus(firmware, { ...start,
    hardware: { ...start.hardware, clock: { ticks: 0 } } }), /raster/);
});

test("power-on fetches the vector and clocks the raster and both CIAs from the same origin", () => {
  const bus = C64Bus.powerOn(firmware);
  const state = bus.cpu.snapshot();
  assert.deepEqual([state.pc, state.sp, state.flags.i, bus.clock, bus.video.cycle()], [0x8585, 0, true, 6, 6]);
  bus.write(0xdd02, 0x3f);
  bus.write(0xdd00, 7);
  assert.equal(bus.read(0xdd00), 0xc7);
  bus.write(0xdd00, 0xd7);
  assert.equal(bus.read(0xdd00), 0x97);
  for (const cia of [bus.cia1, bus.cia2]) {
    cia.write(4, 10);
    cia.write(5, 0);
    cia.write(14, 1);
  }
  bus.ram.write(state.pc, 0xea);
  bus.ram.write(state.pc + 1, 0xea);
  bus.step();
  bus.step();
  assert.deepEqual([bus.cia1.read(4), bus.cia2.read(4)], [8, 8]);
});

test("P bridges PA5 to PB1 in both directions and multiple keys can share a joystick ground", () => {
  const bus = atEntry();
  bus.write(0xdc02, 0xff);
  bus.write(0xdc00, 0xdf);
  bus.setKey("P", true);
  assert.equal(bus.read(0xdc11), 0xfd);
  const copy = new C64Bus(firmware, JSON.parse(JSON.stringify(bus.snapshot())));
  bus.releaseKeys();
  assert.equal(bus.read(0xdc01), 0xff);
  assert.equal(copy.read(0xdc01), 0xfd);
  copy.write(0xdc02, 0);
  copy.write(0xdc03, 0xff);
  copy.write(0xdc01, 0xfd);
  assert.equal(copy.read(0xdc00), 0xdf);
  copy.write(0xdc03, 0);
  copy.setKey("I", true);
  copy.setKey("O", true);
  copy.setJoysticks(0, 0x10);
  assert.deepEqual([copy.read(0xdc00), copy.read(0xdc01)], [0xcf, 0xbd]);
  copy.setJoysticks(0, 0);
  assert.deepEqual([copy.read(0xdc00), copy.read(0xdc01)], [0xff, 0xff]);
  copy.releaseKeys();
  copy.write(0xdc02, 0xff);
  copy.write(0xdc00, 0x7f);
  copy.setJoysticks(0, 0x14);
  assert.equal(copy.read(0xdc00), 0x6b);
});

test("CIA2 and RESTORE each latch one NMI edge through checkpoint recovery", () => {
  for (const source of ["cia2", "Restore"]) {
    const bus = atEntry();
    load(bus, [0xea, 0xea]);
    bus.ram.write(0x8585, 0xea);
    if (source === "Restore") bus.setKey("Restore", true);
    else {
      bus.write(0xdd0d, 0x90);
      bus.cia2.flagPin(true);
      assert.equal(bus.step().after.pendingInterrupt, undefined);
    }
    const restored = new C64Bus(firmware, bus.snapshot());
    if (source === "Restore") restored.setKey("Restore", false);
    assert.equal(restored.step().after.pendingInterrupt, "nmi");
    const entry = restored.step();
    assert.ok(entry.outcome === "accepted" && entry.source === "nmi");
    assert.equal(restored.step().after.pendingInterrupt, undefined);
  }
});

test("a latched screen code survives a later store and a checkpoint between matrix and glyph fetch", () => {
  const bus = onLine51(14, []);
  bus.write(0xd016, 8);
  bus.write(0xd018, 0x10); // screen $0400, character shapes in low RAM
  bus.write(0xd020, 14);
  bus.write(0xd021, 6);
  bus.write(0xd800, 3);
  bus.ram.write(0x400, 4);
  bus.ram.write(4 * 8, 0x81);
  bus.tick({ kind: "wait", address: 0xc000 });
  bus.write(0xd800, 5);
  bus.ram.write(0x400, 9);
  const restored = new C64Bus(firmware, bus.snapshot());
  const first = 35 * screenWidth + 32;
  for (const machine of [bus, restored]) {
    advanceTo(machine, 51, 16);
    assert.equal(machine.pixels[first], 0, "the fetched shape is still in flight");
    machine.ram.write(4 * 8, 0);
    advanceTo(machine, 51, 18);
    assert.equal(machine.peek(0xd021), 0xf6);
    assert.deepEqual(Array.from(machine.pixels.slice(first - 1, first + 8)), [14, 3, 6, 6, 6, 6, 6, 6, 3]);
  }
  assert.deepEqual(restored.snapshot(), bus.snapshot());
});

test("a timer driving PB6 also drives PA4 through the O key", () => {
  const bus = atEntry();
  load(bus, [0xea, 0xea, 0xea, 0xea]);
  bus.setKey("O", true);
  bus.write(0xdc04, 2);
  bus.write(0xdc05, 0);
  bus.write(0xdc0e, 7);
  assert.equal(bus.read(0xdc00), 0xff);
  bus.step();
  bus.step();
  assert.equal(bus.read(0xdc00), 0xef);
  bus.step();
  bus.step();
  assert.equal(bus.read(0xdc00), 0xff);
});

test("Space and the light pen share PB4, with one capture per frame and separate acknowledgement", () => {
  const bus = atEntry();
  bus.write(0xdc02, 0xff);
  bus.write(0xdc00, 0x7f);
  bus.write(0xd01a, 8);
  bus.setKey("Space", true);
  const tick = () => bus.tick({ kind: "wait", address: 0xc000 });
  tick();
  assert.equal(bus.read(0xd013), 206);
  assert.equal(bus.read(0xd019), 0xf8);
  bus.write(0xd019, 8);
  bus.write(0xd013, 0);
  bus.releaseKeys();
  tick();
  bus.setKey("Space", true);
  tick();
  assert.equal(bus.read(0xd013), 206);
  assert.equal(bus.video.irq(), false);
  while (bus.clock < 312 * 63) tick();
  assert.deepEqual([bus.read(0xd013), bus.read(0xd014), bus.read(0xd019)], [0xd1, 0, 0xf9]);
  bus.write(0xd019, 8);
  assert.equal(bus.read(0xd019), 0x71);
  assert.equal(bus.video.irq(), false);
});

test("SID phase advances through all 43 VIC-II waits and inspection leaves the SID data latch alone", () => {
  const bus = onLine51(9, [0xa5, 0x64]);
  bus.write(0xd40f, 0x20);
  bus.write(0xd412, 0x21);
  assert.equal(bus.step().waits, 43);
  const phase = 0x555555 + 46 * 0x2000;
  assert.equal(bus.sid.snapshot().phase[2], phase);
  const before = bus.sid.snapshot();
  assert.equal(bus.peek(0xd7fb), phase >>> 16);
  assert.deepEqual(bus.sid.snapshot(), before);
  assert.equal(bus.read(0xd400), 0x21);
  assert.equal(bus.read(0xd41b), phase >>> 16);
  assert.equal(bus.read(0xd400), phase >>> 16);
});

test("a C64 checkpoint between samples preserves the filter, all three oscillators and the sample clock", () => {
  const bus = atEntry();
  load(bus, [0x4c, 0, 0xc0]);
  for (const [voice, wave] of [0x11, 0x21, 0x81].entries()) {
    const base = 0xd400 + 7 * voice;
    bus.write(base + 1, (voice + 1) * 0x10);
    bus.write(base + 6, 0xf0);
    bus.write(base + 4, wave);
  }
  bus.write(0xd415, 5);
  bus.write(0xd416, 128);
  bus.write(0xd417, 0x97);
  bus.write(0xd418, 0x1f);
  assert.equal(bus.sid.cutoff(), 1029);
  while (bus.clock < 10_000) bus.step(); // No speaker attached.
  const saved = bus.snapshot();
  assert.notEqual(saved.filter.band, 0);
  assert.notEqual(saved.hardware.sound.filter, 0);
  assert.throws(() => new C64Bus(firmware, { ...saved, filter: { ...saved.filter, low: NaN } }));
  function play(board: C64Bus) {
    const samples: number[] = [];
    board.audio.sample = value => samples.push(value);
    while (board.clock < 20_000) board.step();
    const count = (ticks: number) => Math.floor(ticks * 48_000 / 985_248);
    assert.equal(samples.length, count(board.clock) - count(saved.hardware.clock.ticks));
    assert.ok(samples.every(value => Math.abs(value) <= 1));
    return samples;
  }
  const low = play(bus);
  assert.ok(low.some(value => value > 0) && low.some(value => value < 0));
  const restored = new C64Bus(firmware, JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(play(restored), low);
  assert.deepEqual(restored.snapshot(), bus.snapshot());
  const output = (mode: number) => {
    const board = new C64Bus(firmware, saved);
    board.write(0xd418, mode);
    return play(board);
  };
  assert.notDeepEqual(output(0x2f), low);
  assert.notDeepEqual(output(0x4f), low);
  assert.deepEqual(output(0x10), output(0x70)); // Volume zero mutes every filter output.
  assert.notDeepEqual(output(0x0f), low); // With no filter outputs we hear only the volume bias.
});

test("6581 volume steps produce opposite pulses even with all three voices silent", () => {
  const bus = atEntry();
  load(bus, [0x4c, 0, 0xc0]);
  function volume(board: C64Bus, value: number) {
    const samples: number[] = [];
    board.audio.sample = sample => samples.push(sample);
    board.write(0xd418, value);
    const end = board.clock + 80_000;
    while (board.clock < end) board.step();
    assert.ok(Math.abs(samples.at(-1)!) < 0.001);
    return samples[0]!;
  }
  // PAL x64sc 3.11, reSID 6581 at 48 kHz, peaks as fractions of full scale.
  assert.ok(Math.abs(volume(bus, 7) - 4983 / 32768) < 0.02);
  const saved = bus.snapshot();
  const falling = volume(bus, 0);
  assert.ok(Math.abs(falling + 4975 / 32768) < 0.02);
  assert.equal(volume(new C64Bus(firmware, saved), 0), falling);
  assert.ok(Math.abs(volume(bus, 15) - 9558 / 32768) < 0.02);
});

test("VIC-II bitmap colours come from the matrix and a raster split keeps the latched row", () => {
  const bus = onLine51(14, []);
  bus.write(0xdd02, 3);
  bus.write(0xdd00, 0); // VIC bank $C000, including RAM hidden behind the KERNAL
  bus.write(0xd011, 0x3b);
  bus.write(0xd016, 8);
  bus.write(0xd018, 0xf9);
  bus.write(0xd021, 6);
  const cell = 16 * 40;
  bus.ram.write(0xfc00 + cell, 0x25);
  bus.ram.write(0xfc00 + cell + 1, 0x43);
  bus.ram.write(0xe000 + cell * 8 + 6, 0x81);
  bus.ram.write(0xe000 + (cell + 1) * 8 + 6, 0x0f);
  bus.write(0xd800 + cell, 9);
  bus.ram.write(0xd800 + 0x25 * 8 + 7, 0x40); // last glyph row after the split
  const tick = (b: C64Bus) => b.tick({ kind: "wait", address: 0xc000 });
  while (bus.video.raster() !== 186) tick(bus);
  const first = (185 - 16) * screenWidth + 32;
  assert.deepEqual([...bus.pixels.slice(first, first + 16)], [2, 5, 5, 5, 5, 5, 5, 2, 3, 3, 3, 3, 4, 4, 4, 4]);

  // The Hobbit selects text one line before the next row fetch.
  bus.write(0xd011, 0x1b);
  bus.write(0xd018, 0xe7);
  bus.ram.write(0xf800 + cell, 0);
  bus.write(0xd800 + cell, 1);
  const restored = new C64Bus(firmware, bus.snapshot());
  for (const machine of [bus, restored]) {
    advanceTo(machine, 186, 18);
    const next = first + screenWidth;
    assert.deepEqual([...machine.pixels.slice(next, next + 8)], [6, 9, 6, 6, 6, 6, 6, 6]);
  }
  assert.deepEqual(restored.snapshot(), bus.snapshot());
});

test("VIC-II bitmap pairs take four colours from three sources, clipped at the narrow borders", () => {
  const bus = onLine51(14, []);
  bus.write(0xd011, 0x3b);
  bus.write(0xd016, 0x10);
  bus.write(0xd018, 0x18);
  bus.write(0xd020, 2);
  bus.write(0xd021, 6);
  for (const column of [0, 1, 38, 39]) {
    bus.ram.write(0x400 + column, 0x45);
    bus.write(0xd800 + column, 11);
    bus.ram.write(0x2000 + 8 * column, 0x1b);
    bus.ram.write(0x2001 + 8 * column, 0x1b);
  }
  function finishLine() {
    const line = bus.video.raster(), start = (line - 16) * screenWidth + 32;
    while (bus.video.raster() === line) bus.tick({ kind: "wait", address: 0xc000 });
    return [...bus.pixels.slice(start, start + 320)];
  }
  const first = finishLine();
  assert.deepEqual(first.slice(0, 16), [2, 2, 2, 2, 2, 2, 2, 11, 6, 6, 4, 4, 5, 5, 11, 11]);
  assert.deepEqual(first.slice(-16), [6, 6, 4, 4, 5, 5, 11, 2, 2, 2, 2, 2, 2, 2, 2, 2]);

  // Both matrix and colour RAM were latched even behind the border.
  bus.write(0xd016, 0x18);
  bus.write(0xd021, 3);
  bus.ram.write(0x427, 0);
  bus.write(0xd827, 0);
  assert.deepEqual(finishLine().slice(-8), [3, 3, 4, 4, 5, 5, 11, 11]);
  bus.write(0xd016, 8);
  assert.equal(bus.video.multicolourBitmap(), false);
});

function spriteBoard(mask: number) {
  const bus = onLine51(14, []);
  bus.write(0xd011, 0x3b);
  bus.write(0xd016, 8);
  bus.write(0xd018, 0x18);
  bus.write(0xd015, mask);
  for (let n = 0; n < 8; n++) {
    bus.write(0xd000 + 2 * n, 24);
    bus.write(0xd001 + 2 * n, 51);
    bus.write(0xd027 + n, n + 1);
    bus.ram.write(0x7f8 + n, 0x30 + n);
  }
  return bus;
}

function advanceTo(bus: C64Bus, line: number, cycle: number) {
  const remaining = (line - bus.video.raster()) * 63 + cycle - bus.video.cycle();
  assert.ok(remaining >= 0);
  for (let i = 0; i < remaining; i++) bus.tick({ kind: "wait", address: 0xc000 });
}

test("VICE PAL text rasters cover all eight fine scroll positions and the 38 × 24 window", () => {
  // At the BASIC prompt in x64sc, SEI and loop on JMP $C001. Leave the
  // KERNAL colours in place, set up these cells and wait two frames after
  // each register pair. Hash all nine unscaled BMPs in display order.
  const frames = createHash("sha256");
  for (let phase = 0; phase <= 8; phase++) {
    const bus = new C64Bus(firmware);
    const narrow = phase === 8;
    bus.write(0xd011, narrow ? 0x13 : 0x18 + phase);
    bus.write(0xd016, narrow ? 0 : 8 + phase);
    bus.write(0xd018, 0x12);
    bus.write(0xd020, 14);
    bus.write(0xd021, 6);
    for (let cell = 0; cell < 1000; cell++) {
      bus.ram.write(0x400 + cell, 0x20 + cell % 2);
      bus.write(0xd800 + cell, cell % 2 ? 7 : 1);
    }
    const shapes = [0x81, 0x42, 0x24, 0x18, 0xff, 0x0f, 0xf0, 0xc3, 0xfe, 0xfd, 0xfb, 0xf7, 0xef, 0xdf, 0xbf, 0x7f];
    shapes.forEach((value, i) => bus.ram.write(0x900 + i, value));
    bus.ram.write(0x3fff, 0);
    advanceTo(bus, 288, 0);
    frames.update(bus.pixels);
  }
  assert.equal(frames.digest("hex"), "5c819dc19c53aec0497e960109eca2ffb837fd176aa25a8be0902384adb33698");
});

test("VICE restarts the same matrix row on an early bad line and idles before a late one", () => {
  const bus = onLine51(0, []);
  bus.write(0xd016, 8);
  bus.write(0xd018, 0x12);
  bus.write(0xd021, 6);
  bus.ram.write(0x3fff, 0);
  for (let row = 0; row < 2; row++) {
    bus.ram.write(0x400 + 40 * row, 0x20 + row);
    bus.write(0xd800 + 40 * row, 1);
  }
  for (let i = 0; i < 8; i++) {
    bus.ram.write(0x900 + i, 0x80 >> i);
    bus.ram.write(0x908 + i, (0xff << i) & 255);
  }
  advanceTo(bus, 55, 1);
  bus.write(0xd011, 0x18); // fetch again on 56, three lines early
  advanceTo(bus, 63, 2);
  bus.write(0xd011, 0x1b); // delay the next row until 67
  advanceTo(bus, 75, 0);
  const shapes = Array.from({ length: 24 }, (_, i) => {
    const start = (51 + i - 16) * screenWidth + 32;
    return bus.pixels.subarray(start, start + 8).reduce((bits, colour) => 2 * bits + Number(colour === 1), 0);
  });
  assert.deepEqual(shapes, [
    0x80, 0x40, 0x20, 0x10, 8,
    0x80, 0x40, 0x20, 0x10, 8, 4, 2, 1,
    0, 0, 0,
    0xff, 0xfe, 0xfc, 0xf8, 0xf0, 0xe0, 0xc0, 0x80,
  ]);
});

test("missing both bottom comparisons exposes idle fetches through the next frame", () => {
  const bus = onLine51(14, []);
  bus.write(0xd016, 8);
  bus.write(0xd020, 2);
  bus.write(0xd021, 6);
  bus.ram.write(0x3fff, 0x81);
  advanceTo(bus, 250, 15);
  const closed = new C64Bus(firmware, bus.snapshot());
  bus.write(0xd011, 0x13);
  advanceTo(bus, 251, 18);
  advanceTo(closed, 251, 18);
  const first = (251 - 16) * screenWidth + 32;
  assert.deepEqual([...closed.pixels.slice(first, first + 8)], Array(8).fill(2));
  assert.deepEqual([...bus.pixels.slice(first, first + 8)], [0, 6, 6, 6, 6, 6, 6, 0]);
  advanceTo(bus, 312, 0);
  const restored = new C64Bus(firmware, bus.snapshot());
  advanceTo(restored, 16, 18);
  assert.deepEqual([...restored.pixels.slice(31, 40)], [2, 0, 6, 6, 6, 6, 6, 6, 0]);
  advanceTo(restored, 247, 18);
  assert.equal(restored.pixels[(247 - 16) * screenWidth + 32], 2, "24 rows now close normally");
});

test("VICE sees STA $D016 on line 52 cycle 56 miss both right edges", () => {
  const bus = onLine51(0, [0x8d, 0x16, 0xd0]);
  bus.write(0xd016, 8);
  bus.write(0xd018, 0x12);
  bus.write(0xd020, 14);
  bus.write(0xd021, 6);
  for (let i = 0; i < 40; i++) bus.ram.write(0x400 + i, 0x20);
  for (let i = 0; i < 8; i++) bus.ram.write(0x900 + i, 0);
  advanceTo(bus, 52, 52);
  bus.cpu.stepTimed(); // too late for 335, too early for 344
  assert.equal(bus.video.cycle(), 56);
  advanceTo(bus, 53, 0);
  const restored = new C64Bus(firmware, bus.snapshot());
  advanceTo(restored, 55, 0);
  function check(line: number, left: number, right: number) {
    const start = (line - 16) * screenWidth;
    const dots = new Uint8Array(screenWidth).fill(14).fill(6, left, right);
    assert.deepEqual(restored.pixels.slice(start, start + screenWidth), dots);
  }
  check(51, 32, 352);
  check(52, 32, 384);
  check(53, 0, 343);
  check(54, 39, 343);
});

test("VICE shows sprite 0 holding its last dot during DMA and wrapping at PAL X = 504", () => {
  for (const [x, y] of [[344, 51], [500, 52]] as const) {
    const bus = onLine51(0, [0xce, 0x16, 0xd0]); // DEC keeps writing after BA falls
    bus.write(0xd016, 8);
    bus.write(0xd018, 0x12);
    bus.write(0xd021, 6);
    bus.write(0xd000, x & 255);
    bus.write(0xd001, y);
    bus.write(0xd010, 1);
    bus.write(0xd015, 1);
    bus.write(0xd027, 1);
    bus.ram.write(0x7f8, 0x30);
    for (let i = 0; i < 6; i++) bus.ram.write(0xc00 + i, i < 3 ? 0xff : 0);
    advanceTo(bus, 52, 50);
    assert.equal(bus.cpu.stepTimed().clocks, 6);
    advanceTo(bus, 52, 58);
    const restored = new C64Bus(firmware, bus.snapshot());
    advanceTo(restored, 54, 0);
    const start = (y + 1 - 16) * screenWidth + (x === 344 ? 352 : 0);
    const expected = new Uint8Array(32).fill(6);
    if (x === 344) expected.fill(1, 0, 18); // dots 344–354, then 354 repeated seven times
    else expected.fill(1, 4, 28);
    assert.deepEqual(restored.pixels.slice(start, start + 32), expected);
  }
});

test("fine scroll carries the previous pair's colour and priority under a stationary sprite", () => {
  const bus = spriteBoard(1);
  bus.write(0xd016, 0x1b); // multicolour, delayed three dots
  bus.write(0xd01b, 1);
  bus.write(0xd000, 32);
  bus.ram.write(0xc00, 0xe0);
  bus.ram.write(0x400, 0x45);
  bus.ram.write(0x401, 0x67);
  bus.ram.write(0x2001, 0b00_00_01_10);
  bus.ram.write(0x2009, 0b01_10_00_00);
  advanceTo(bus, 52, 18);
  const restored = new C64Bus(firmware, bus.snapshot());
  for (const board of [bus, restored]) {
    board.ram.write(0x2001, 0);
    board.ram.write(0x2009, 0);
    advanceTo(board, 52, 19);
    const start = 36 * screenWidth + 40;
    assert.deepEqual([...board.pixels.slice(start, start + 8)], [1, 5, 5, 6, 6, 7, 7, 0]);
    assert.equal(board.peek(0xd01f), 1);
  }
  assert.deepEqual(restored.snapshot(), bus.snapshot());
});

test("eight sprite requests join a bad line and span the line boundary with one continuous BA warning", () => {
  const bus = spriteBoard(0xff);
  for (let n = 0; n < 8; n++) bus.ram.write(0xc00 + n * 64, 0x80 >> n);
  advanceTo(bus, 51, 53);
  for (let c = 53; c <= 73; c++) {
    assert.equal(bus.ready(), c === 73);
    assert.equal(bus.video.addressEnabled(), c === 73 || (c >= 54 && c < 57));
    assert.equal(bus.video.spriteSlot(), c >= 57 && c < 73 ? c - 57 : 0xff);
    bus.tick({ kind: "wait", address: 0xc000 });
  }
  advanceTo(bus, 52, 18);
  const x = 36 * screenWidth + 32;
  assert.deepEqual([...bus.pixels.slice(x, x + 8)], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(bus.peek(0xd01e), 0);
  advanceTo(bus, 72, 54);
  assert.equal(bus.ready(), true, "the last displayed row requests no more data");
});

test("a half-fetched expanded sprite keeps its pointer and partial row through a checkpoint", () => {
  const bus = spriteBoard(0x80);
  bus.write(0xd010, 0x80);
  bus.write(0xd017, 0x80);
  bus.write(0xd01d, 0x80);
  const base = 0xdc0;
  bus.ram.write(base, 0x80);
  bus.ram.write(base + 1, 0x40);
  bus.ram.write(base + 2, 1);
  bus.ram.write(base + 62, 1);
  advanceTo(bus, 52, 9);
  assert.equal(bus.video.spriteRow(7), 0x800000);
  assert.equal(bus.video.spriteX(7), 280);
  const restored = new C64Bus(firmware, bus.snapshot());
  for (const board of [bus, restored]) {
    board.ram.write(0x7ff, 0);
    board.ram.write(base, 0);
    advanceTo(board, 52, 10);
    assert.equal(board.video.spriteRow(7), 0x804001);
    board.ram.write(0x7ff, 0x37);
    advanceTo(board, 94, 55);
    const dot = (y: number, x: number) => board.pixels[(y - 16) * screenWidth + 288 + x];
    assert.deepEqual([0, 1, 2, 18, 19, 20, 46, 47, 48].map(x => dot(52, x)), [8, 8, 0, 8, 8, 0, 8, 8, 0]);
    assert.deepEqual([52, 53, 54, 92, 93, 94].map(y => dot(y, 47)), [8, 8, 0, 8, 8, 0]);
    assert.equal(dot(53, 0), 0, "the repeated row is fetched again");
  }
  assert.deepEqual(restored.snapshot(), bus.snapshot());
});

test("sprite priority, multicolour pairs and collision IRQ latches are independent", () => {
  const bus = spriteBoard(3);
  bus.write(0xd016, 0x18);
  bus.write(0xd01a, 6);
  bus.write(0xd01b, 1);
  bus.write(0xd01c, 1);
  bus.write(0xd025, 5);
  bus.write(0xd026, 7);
  bus.ram.write(0x400, 0x34);
  bus.ram.write(0x2001, 0b01_10_00_00);
  bus.ram.write(0xc00, 0b01_10_11_00);
  bus.ram.write(0xc40, 0xff);
  advanceTo(bus, 52, 18);
  const x = 36 * screenWidth + 32;
  assert.deepEqual([...bus.pixels.slice(x, x + 8)], [5, 5, 4, 4, 7, 7, 2, 2]);
  assert.equal(bus.peek(0xd019) & 0x86, 0x86);
  bus.write(0xd01e, 0);
  assert.equal(bus.peek(0xd05e), 3);
  assert.equal(bus.read(0xd01e), 3);
  assert.equal(bus.read(0xd01e), 0);
  assert.equal(bus.video.irq(), true);
  bus.write(0xd019, 6);
  assert.equal(bus.video.irq(), false);
  assert.equal(bus.read(0xd01f), 3);
  assert.equal(bus.read(0xd01f), 0);
});
