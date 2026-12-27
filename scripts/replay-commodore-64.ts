/** Boot a PAL C64 and optionally replay independent x64sc experiments. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { D64 } from "../src/machines/6502/commodore-1541/disk.ts";
import type { C64Key } from "../src/machines/6510/commodore-64/keyboard.ts";
import { C64Bus, type C64Firmware, screenWidth, screenHeight } from "../src/machines/6510/commodore-64/bus.ts";
import type { Cpu6502Snapshot } from "../src/components/cpus/generated/6502-cpu.ts";
import { romImages as driveImages } from "../src/machines/generated/6502/commodore-1541.ts";
import { romImages } from "../src/machines/generated/6510/commodore-64.ts";
import { RomImage } from "../src/machines/rom-image.ts";

const [data, capture, diskPath] = process.argv.slice(2);
if (!data) throw new Error("Supply the directory containing C64/ and optionally a monitor capture directory.");
const directory = join(data, "C64");
function rom(socket: keyof typeof romImages, name: string) {
  return RomImage.verify(readFileSync(join(directory, name)), romImages[socket],
    async bytes => createHash("sha256").update(bytes).digest("hex"));
}
const firmware = {
  basic: await rom("basic", "basic-901226-01.bin"),
  kernal: await rom("kernal", "kernal-901227-03.bin"),
  characters: await rom("characters", "chargen-901225-01.bin"),
};

// With just the ROMs use elapsed machine time alone. No monitor, known PC,
// sampled RAM or keyboard buffer writes are required to run this experiment.
if (!capture) {
  let board = C64Bus.powerOn(firmware);
  function run(clocks: number) {
    const end = board.clock + clocks;
    while (board.clock < end) board.step();
  }

  run(2_170_000);
  for (const key of ["P", "R", "I", "N", "T", "Space", "6", "*", "7"] as const) {
    board.setKey(key, true);
    run(40_000);
    board.setKey(key, false);
    run(40_000);
  }
  board.setKey("Return", true);
  run(10_000);
  const held = JSON.stringify(board.snapshot());
  function finish() {
    run(30_000);
    board.releaseKeys();
    run(55_000);
    assert.deepEqual([board.ram.read(0x519), board.ram.read(0x51a)], [0x34, 0x32]);
    return board.snapshot();
  }
  const answer = finish();
  board = new C64Bus(firmware, JSON.parse(held));
  assert.deepEqual(finish(), answer);

  // The greeting and calculation use only upper-case letters and punctuation.
  const base = board.videoBank + board.video.screenBase();
  for (let row = 0; row < 10; row++) {
    const codes = answer.hardware.ram.slice(base + 40 * row, base + 40 * (row + 1));
    console.log(String.fromCharCode(...codes.map(code => code < 32 ? code + 64 : code)).trimEnd());
  }
  process.exit(0);
}

const file = (name: string) => readFileSync(join(capture, name));
// The monitor repeats rows on a breakpoint and prints the store again on a watch.
// Keep the first fetch at each clock. B and the spare status bit aren't stored.
function* instructions(name: string, start: number, entry: number, unit: "C" | "8" = "C") {
  const log = file(name + ".monlog").toString("latin1");
  const row = /^\.[C8]:([\da-f]{4}) +([\da-f]{2}) .* - A:(..) X:(..) Y:(..) SP:(..) (.{8}) +(\d+)$/gim;
  let previous = start - 1;
  for (const match of log.matchAll(row)) {
    if (match[0][1] !== unit) continue;
    const clock = Number(match[8]);
    // Redirecting the monitor PC can leave the old fetch at this same clock.
    if (clock <= previous || clock === start && parseInt(match[1]!, 16) !== entry) continue;
    previous = clock;
    yield match;
  }
}

function checkFetch(rows: ReturnType<typeof instructions>, clock: number, state: Cpu6502Snapshot, byte: number) {
  const match = rows.next().value;
  assert.ok(match, "Missing VICE trace row");
  const [pc, opcode, a, x, y, sp] = match.slice(1, 7).map(value => parseInt(value, 16));
  const f = state.flags;
  assert.deepEqual([clock, state.pc, byte, state.a, state.x, state.y, state.sp],
    [Number(match[8]), pc, opcode, a, x, y, sp], match[0]);
  const flags = [0, 1, 4, 5, 6, 7].map(bit => match[7]![bit] !== ".");
  assert.deepEqual([f.n, f.v, f.d, f.i, f.z, f.c], flags, match[0]);
}

const bus = C64Bus.powerOn(firmware, file("cold-ram.bin"));
function compare(name: string, end: number, board = bus, endPc = 0xe5cd) {
  const rows = instructions(name, board.clock, board.cpu.snapshot().pc);
  let count = 0, interrupts = 0, delays = 0, waits = 0;
  function check() {
    const state = board.cpu.snapshot();
    checkFetch(rows, board.clock, state, board.peek(state.pc));
    if (state.pc === 0xfd50) assert.deepEqual([board.peek(0), board.peek(1)], [0x2f, 0x37]);
  }
  return {
    step() {
      if (!board.cpu.snapshot().pendingInterrupt) check();
      const start = board.clock, record = board.step();
      assert.equal(board.clock, start + record.clocks);
      if (record.outcome === "accepted") interrupts++;
      else { assert.equal(record.outcome, "executed"); count++; }
      if (record.waits) {
        assert.ok(record.waits >= 40 && record.waits <= 43);
        waits += record.waits;
        delays++;
      }
      return record;
    },
    finish() {
      check();
      assert.equal(board.clock, end);
      assert.equal(board.cpu.snapshot().pc, endPc);
      console.log(name, { count, interrupts, delays, waits, clock: board.clock });
      return { count, interrupts, delays, waits };
    },
  };
}

const boot = compare("cold", 2_141_788);
while (bus.clock < 2_141_788) boot.step();
assert.deepEqual(boot.finish(), { count: 595_200, interrupts: 5, delays: 175, waits: 7_492 });
const checkpoint = bus.snapshot();
bus.setJoysticks(0, 0x14);
assert.equal(bus.peek(0xdc00), 0x6b);
bus.setJoysticks(0, 0);
assert.equal(bus.peek(0xdc00), 0x7f);

// VICE's unfiltered screenshot is a bottom-up, four-bit indexed BMP.
// Compare after the beam has caught up with all writes at the keyboard wait.
function screen(board: C64Bus, name: "prompt" | "answer", scan: number, timer: number) {
  const snapshot = board.snapshot(), { ram, colour } = snapshot.hardware;
  const digest = createHash("sha256").update(Uint8Array.from(ram.slice(0x400, 0x7e8))).digest("hex");
  assert.equal(digest, name === "prompt"
    ? "19273cbeb64f858da580206973f1701b433d27e166d1519335aefc3cf2766760"
    : "42d4cd56e021b65f6b2be2edae215d11ced7655a9772e173add220fcc82ce416");
  assert.equal(board.peek(0xdc04) | board.peek(0xdc05) << 8, timer);
  assert.deepEqual(Buffer.from(ram), file(name + "-ram.bin"));
  assert.deepEqual(colour.slice(0, 1000), Array.from(file(name + "-colour.bin"), byte => byte & 15));
  for (const [part, base, size] of [["vic", 0xd000, 64], ["cia1", 0xdc00, 16], ["cia2", 0xdd00, 16]] as const) {
    const bytes = Array.from({ length: size }, (_, i) => board.peek(base + i));
    assert.deepEqual(bytes, Array.from(file(name + "-" + part + ".bin")), name + " " + part);
  }
  const bmp = file(name + ".bmp"), offset = bmp.readUInt32LE(10);
  assert.deepEqual([bmp.readUInt32LE(18), bmp.readUInt32LE(22), bmp.readUInt16LE(28)], [screenWidth, screenHeight, 4]);
  const beam = new C64Bus(firmware, snapshot);
  while (beam.clock < scan) beam.step();
  assert.equal(beam.clock, scan);
  for (let y = 0; y < screenHeight; y++) {
    for (let x = 0; x < screenWidth; x++) {
      const pair = bmp[offset + (screenHeight - 1 - y) * (screenWidth / 2) + (x >> 1)]!;
      assert.equal(beam.pixels[y * screenWidth + x], x & 1 ? pair & 15 : pair >> 4, name + " at " + x + "," + y);
    }
  }
  console.log(name, "RAM, colour, VIC-II, both CIAs and", beam.pixels.length, "pixels match VICE");
}
screen(bus, "prompt", 2_159_645, 0x02dd);

const calc = compare("calc", 2_751_975);
bus.setKey("P", true);
while (bus.clock < 2_142_562) calc.step();
assert.equal(bus.cpu.snapshot().pc, 0xea31);
while (bus.clock < 2_150_000 && (bus.cpu.snapshot().pc !== 0xeaae || bus.cpu.snapshot().a === 0xff)) calc.step();
assert.equal(bus.cpu.snapshot().pc, 0xeaae);
assert.deepEqual([bus.peek(0xdc00), bus.peek(0xdc01)], [0xdf, 0xfd]);
const held = JSON.stringify(bus.snapshot());

// The first scan is in progress. Hold each key to the next IRQ entry,
// release it for two entries, then press the next one.
function complete(board: C64Bus, step: () => ReturnType<C64Bus["step"]>) {
  let queued = 0;
  function scan() {
    do {
      assert.ok(board.clock < 2_750_000, "Missing keyboard IRQ");
      const record = step();
      if (record.before.pc === 0xeb3c && record.before.a === 0x50) {
        assert.equal(board.ram.read(0x277), 0x50);
        queued++;
      }
    } while (board.cpu.snapshot().pc !== 0xea31);
  }
  scan();
  board.setKey("P", false);
  scan();
  scan();
  assert.equal(queued, 1);
  assert.equal(board.ram.read(0x4f0), 0x10);
  for (const key of ["R", "I", "N", "T", "Space", "6", "*", "7"] as const) {
    board.setKey(key, true);
    scan();
    scan();
    board.setKey(key, false);
    scan();
    scan();
  }
  board.setKey("Return", true);
  while (board.clock < 2_750_000) {
    const record = step();
    if (record.accesses.some(a => a.kind === "write" && a.address === 0x519)) {
      assert.equal(record.before.pc, 0xea1e);
      break;
    }
  }
  assert.equal(board.clock, 2_746_675);
  board.setKey("Return", false);
  while (board.clock < 2_760_000 && board.cpu.snapshot().pc !== 0xe5cd) step();
  assert.deepEqual([board.ram.read(0x519), board.ram.read(0x51a)], [0x34, 0x32]);
  assert.equal(board.clock, 2_751_975);
}
complete(bus, calc.step);
assert.deepEqual(calc.finish(), { count: 180_492, interrupts: 38, delays: 775, waits: 33_060 });
screen(bus, "answer", 2_770_752, 0x38f6);
const restored = new C64Bus(firmware, JSON.parse(held));
complete(restored, () => restored.step());
assert.deepEqual(restored.snapshot(), bus.snapshot());
console.log("Restoring mid-scan with P held reproduced the entire machine and display");

for (const fill of [0, 0xa5, 0xff]) {
  const fresh = C64Bus.powerOn(firmware, new Uint8Array(65536).fill(fill));
  while (fresh.clock < 2_141_788) fresh.step();
  assert.equal(fresh.cpu.snapshot().pc, 0xe5cd);
  assert.deepEqual(fresh.snapshot().hardware.ram.slice(0x400, 0x7e8), checkpoint.hardware.ram.slice(0x400, 0x7e8));
}
console.log("Same greeting with three independent RAM fills");

// Restore the prompt for each isolated monitor experiment. Unlike
// trace exec, instruction history reports the successful fetch.
function probe(program: readonly number[]) {
  const hardware = checkpoint.hardware;
  const board = new C64Bus(firmware, { ...checkpoint,
    hardware: { ...hardware, cpu: { ...hardware.cpu, pc: 0xc000 } } });
  program.forEach((value, i) => board.ram.write(0xc000 + i, value));
  board.ram.write(0xc100, 0);
  return board;
}

for (const [program, loop, start, store, fetch, stop, counter] of [
  [[0x78, 0xea, 0xea, 0xea, 0xea, 0x8d, 0, 0xc1, 0x4c, 5, 0xc0], 0xc005, 2_145_725, 2_145_729, 2_145_771, 2_145_781, 0],
  [[0x78, 0xee, 0, 0xc1, 0x4c, 1, 0xc0], 0xc001, 2_145_723, 2_145_729, 2_145_771, 2_145_783, 0xb7],
  [[0x78, 0xea, 0xee, 0, 0xc1, 0x4c, 2, 0xc0], 0xc002, 2_145_725, 2_145_774, 2_145_774, 2_145_786, 0xb7],
] as const) {
  const board = probe(program);
  while (board.clock < start) board.step();
  assert.equal(board.clock, start);
  assert.equal(board.cpu.snapshot().pc, loop);
  board.step();
  assert.equal(board.clock, store);
  const jump = board.step();
  assert.equal(store + jump.cycles.findIndex(cycle => cycle.kind === "read"), fetch);
  while (board.clock < stop) board.step();
  assert.equal(board.clock, stop);
  assert.equal(board.cpu.snapshot().pc, loop);
  assert.equal(board.ram.read(0xc100), counter);
  console.log({ start, store, fetch, counter: board.ram.read(0xc100) });
}

const board = probe([0x78, 0xea, 0x4c, 1, 0xc0]);
while (board.clock < 2_145_727) board.step();
assert.equal(board.clock, 2_145_727);
assert.equal(board.step().waits, 43);
assert.equal(board.cpu.snapshot().pc, 0xc001);
assert.equal(board.clock, 2_145_773);
console.log("JMP reached the following NOP at", board.clock);

// Pull CIA1 PB4 low directly by enabling its output on line 300, cycle 53.
// The same VIC-II input sees the Space contact in the calculation.
const pen = probe([0x78, 0xa9, 0xef, 0x8d, 1, 0xdc, 0xa9, 0xff, 0x8d, 3, 0xdc]);
while (pen.clock < 2_141_802) pen.step();
assert.equal(pen.cpu.snapshot().pc, 0xc00b);
assert.deepEqual([pen.peek(0xd013), pen.peek(0xd014), pen.peek(0xd019)], [0xa6, 0x2c, 0x79]);

// Older captures predate sound. A new capture includes the SID loops.
// Checking the next instruction's A verifies the value actually read on phi2.
if (existsSync(join(capture, "sid-saw.monlog"))) {
  for (const wave of ["saw", "triangle", "pulse", "noise", "sync", "ring"]) {
    const name = "sid-" + wave, board = probe([...file(name + ".bin")]);
    const reference = compare(name, 2_145_914, board, 0xc01d);
    let reads = 0;
    for (const [tick, osc] of [[2_145_662, 0x34], [2_145_719, 0x3b], [2_145_914, 0x54]] as const) {
      while (board.clock < tick) {
        const { before } = reference.step();
        if (before.pc === 0xc01d || before.pc === 0xc023) reads++;
      }
      assert.equal(board.clock, tick);
      if (wave === "saw") assert.deepEqual([board.ram.read(0xc100), board.ram.read(0xc101)], [osc, 255]);
    }
    const { waits } = reference.finish();
    assert.equal(waits, 43);
    assert.equal(reads, 426);
    console.log(wave, reads, "matched OSC3/ENV3 reads");
  }
}

if (existsSync(join(capture, "drive.monlog"))) {
  const drive = await RomImage.verify(readFileSync(join(data, "DRIVES/dos1541-325302-01+901229-05.bin")),
    driveImages.dos, async bytes => createHash("sha256").update(bytes).digest("hex"));
  const attached = { ...firmware, drive };
  const host = C64Bus.powerOn(attached, file("cold-ram.bin")), unit = host.drive!;
  const rows = instructions("drive", 6, 0xeaa0, "8");
  let count = 0, interrupts = 0;
  // VICE converts between clocks with a fixed-point rate. Compare at the exact
  // drive instruction boundary in its capture, independently of the PAL stop.
  const boundary = 2_173_846;
  unit.trace = record => {
    if (record.outcome === "accepted") interrupts++;
    else {
      assert.equal(record.outcome, "executed");
      checkFetch(rows, unit.clock - record.clocks, record.before, record.instruction.bytes[0]!);
      count++;
    }
    if (unit.clock < boundary) return;
    assert.equal(unit.clock, boundary);
    assert.equal(rows.next().done, true);
    assert.deepEqual([count, interrupts, record.after.pc], [650_073, 77, 0xec2d]);
    assert.deepEqual(Buffer.from(unit.snapshot().ram), file("drive-ready.bin"));
    for (const [name, base] of [["serial", 0x1800], ["controller", 0x1c00]] as const) {
      const via = Array.from({ length: 16 }, (_, i) => unit.peek(base + i));
      assert.deepEqual(via, Array.from(file(name + ".bin")), name);
    }
    unit.trace = undefined;
  };
  const reference = compare("drive", 2_141_788, host);
  const port: number[] = [];
  while (host.clock < 2_141_788) {
    const record = reference.step();
    if (record.before.pc === 0xee8e) port.push(record.after.a);
  }
  reference.finish();
  assert.equal(unit.trace, undefined);
  assert.deepEqual(port, [0x47, 0x97]);
  const ready = host.snapshot();
  assert.deepEqual(Buffer.from(ready.hardware.ram), file("attached-ram.bin"));
  assert.deepEqual(Array.from({ length: 16 }, (_, i) => host.peek(0xdd00 + i)), Array.from(file("attached-cia2.bin")));
  console.log("1541", { count, interrupts, boundary, atPrompt: unit.clock });

  // Run the same short caller as in the monitor. Both ROMs handle every bit.
  const board = new C64Bus(attached, { ...ready,
    hardware: { ...ready.hardware, cpu: { ...ready.hardware.cpu, pc: 0xc000 } } });
  file("status.bin").forEach((value, i) => board.ram.write(0xc000 + i, value));
  while (board.clock < 2_200_000 && board.ram.read(0xc10c) !== 0x32) board.step();
  assert.equal(board.ram.read(0xc10c), 0x32);
  // Pause in ACPTR while the drive is sending byte 14.
  const halfway = board.clock + 700;
  while (board.clock < halfway) board.step();
  assert.equal(board.cpu.snapshot().x, 13);
  assert.notEqual(board.ram.read(0xc10d), 0x2e);
  const transfer = JSON.stringify(board.snapshot());
  function finishStatus(bus: C64Bus) {
    while (bus.clock < 2_250_000 && bus.cpu.snapshot().pc !== 0xc01f) bus.step();
    assert.deepEqual([bus.cpu.snapshot().pc, bus.cpu.snapshot().x, bus.peek(0x90)], [0xc01f, 27, 0x40]);
    const end = bus.snapshot();
    assert.deepEqual(Buffer.from(end.hardware.ram.slice(0xc100, 0xc11b)), file("greeting.bin"));
    return end;
  }
  const end = finishStatus(board);
  assert.deepEqual(finishStatus(new C64Bus(attached, JSON.parse(transfer))), end);
  console.log("IEC", file("greeting.bin").toString("ascii").trim(), "at", board.clock, "replayed from mid-message");

  if (diskPath || existsSync(join(capture, "disk.sha256"))) {
    const bytes = readFileSync(diskPath ?? join(data, "answer.d64"));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), file("disk.sha256").toString());
    let exported: Uint8Array | undefined;
    if (existsSync(join(capture, "vice-save.d64"))) {
      save(attached, false);
      exported = save(attached, true);
    }
    for (const name of ["directory", "program"] as const) {
      const computer = C64Bus.powerOn(attached, file("cold-ram.bin"));
      computer.drive!.mount(new D64(exported ?? bytes, "answer.d64"));
      load(computer, attached, name);
    }
  }
}

// Wait for the same ROM visits as the independent monitor script. The
// synthesized tracks have no known initial angle, so compare bytes, not clocks.
function until(board: C64Bus, pc: number) {
  while (board.clock < 10_000_000) {
    const { after } = board.step();
    if (after.pc === pc && !after.pendingInterrupt) return;
  }
  throw new Error("Keyboard did not reach $" + pc.toString(16));
}

function typeLine(board: C64Bus, text: string) {
  for (const key of text) {
    const shifted = key === '"' || key === "$";
    if (shifted) board.setKey("LeftShift", true);
    const contact = key === '"' ? "2" : key === "$" ? "4" : key === " " ? "Space" : key;
    board.setKey(contact as C64Key, true);
    until(board, 0xea31);
    until(board, 0xea31);
    board.releaseKeys();
    until(board, 0xea31);
    until(board, 0xea31);
  }
  board.setKey("Return", true);
}

function enter(board: C64Bus, text: string) {
  typeLine(board, text);
  until(board, 0xea31);
  until(board, 0xea31);
  board.releaseKeys();
  until(board, 0xe5cd);
}

function save(roms: C64Firmware, writable: boolean) {
  const board = C64Bus.powerOn(roms, file("cold-ram.bin"));
  const blank = file("blank.d64"), disk = new D64(blank, "blank.d64");
  const unit = board.drive!;
  unit.mount(disk);
  if (writable) unit.makeWritable();
  until(board, 0xe5cd);
  enter(board, "10 PRINT 6*7");
  typeLine(board, 'SAVE"ANSWER",8');
  until(board, 0xffd8);
  board.releaseKeys();
  const writes: number[][] = [];
  unit.trace = record => {
    if (record.before.pc === 0xf5a7) {
      assert.equal(record.before.a, 0xff);
      writes.push([unit.track, unit.sector!]);
    }
  };
  if (writable) {
    while (board.clock < 9_000_000 && !(unit.track === 17 && unit.writtenBits >= 1320)) board.step();
    assert.equal(unit.sector, 0);
    assert.ok(unit.writtenBits >= 1320);
    const restored = new C64Bus(roms, JSON.parse(JSON.stringify(board.snapshot())));
    until(restored, 0xe5cd);
    until(board, 0xe5cd);
    assert.deepEqual(restored.snapshot(), board.snapshot());
  } else until(board, 0xe5cd);
  assert.deepEqual(writes, writable ? [[18, 1], [17, 0], [18, 1], [18, 0]] : []);
  const status = file(writable ? "save-status.bin" : "protected-status.bin");
  assert.deepEqual(Buffer.from(unit.snapshot().ram.slice(0x2d5, 0x2d5 + status.length)), status);
  const bytes = unit.disk!.exportD64();
  assert.ok(blank.equals(disk.exportD64()));
  assert.ok((writable ? file("vice-save.d64") : blank).equals(bytes), "D64 differs from VICE");
  console.log("SAVE", { writable, writes, status: status.toString("ascii", 0, writable ? 12 : 26), bytes: bytes.length });
  return bytes;
}

function load(board: C64Bus, boardFirmware: C64Firmware, name: "directory" | "program") {
  const directory = name === "directory";
  const program = file(name + "-prg.bin"), screen = file(name + "-screen.bin");
  assert.equal(program.length, directory ? 94 : 12);
  assert.equal(screen.length, 1000);
  until(board, 0xe5cd);
  typeLine(board, directory ? 'LOAD"$",8' : 'LOAD"ANSWER",8');
  until(board, 0xffd5);
  board.releaseKeys();
  while (board.clock < 8_000_000) {
    const record = board.step();
    if (record.before.pc === 0xf51c && record.accesses.some(a => a.kind === "write" && a.address === 0x806)) break;
  }
  assert.equal(board.cpu.snapshot().pc, 0xf51e);
  const half = board.snapshot();
  // The drive sends $0101 for the directory's first link. BASIC rewrites
  // the line pointers only after LOAD has received the complete listing.
  assert.deepEqual(Buffer.from(half.hardware.ram.slice(0x801, 0x807)), file(name + "-six.bin"));
  assert.equal(board.drive!.track, directory ? 18 : 17);
  function finish(bus: C64Bus) {
    until(bus, 0xe5cd);
    const loaded = bus.clock, end = bus.peek(0x2d) + 256 * bus.peek(0x2e);
    assert.equal(end, 0x801 + program.length);
    assert.deepEqual(Buffer.from(bus.snapshot().hardware.ram.slice(0x801, end)), program);
    enter(bus, directory ? "LIST" : "RUN");
    const final = bus.snapshot();
    assert.deepEqual(Buffer.from(final.hardware.ram.slice(0x400, 0x7e8)), screen);
    return { loaded, final };
  }
  const result = finish(board);
  assert.deepEqual(finish(new C64Bus(boardFirmware, JSON.parse(JSON.stringify(half)))), result);
  console.log(name, { bytes: program.length, screen: screen.length, sixth: half.hardware.clock.ticks,
    loaded: result.loaded, ready: board.clock });
}
