import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { firstProgram, firstProgramName } from "../../site/interactive/c64-prg.js";
import { D64, d64Size } from "../../src/machines/6502/commodore-1541/disk.js";
import { families } from "../../src/components/cpus/semantics/generated/6502.js";
import { instructionCatalogue6502 } from "../../site/6502-instruction-catalogue.js";
import { c64Breakpoints, createC64Debugger, inspectC64, type C64Stop } from "../../site/interactive/c64-debugger.js";
import { c64Checkpoints, c64Firmware, c64Text, createC64Session, type C64Session } from "../../site/interactive/c64-session.js";
import { c64Turn } from "../../site/interactive/c64-walkthrough.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { firmware } from "../helpers/c64-firmware.js";

const catalogue = instructionCatalogue6502(Object.values(families).flat());
function program(...bytes: number[]) {
  const snapshot = createC64Session(firmware).snapshot();
  const { hardware } = snapshot.board;
  const cpu = { ...hardware.cpu, pc: 0xc000, sp: 0xff };
  const board = { ...snapshot.board, hardware: { ...hardware, cpu } };
  const session = createC64Session(firmware, { ...snapshot, board });
  bytes.forEach((value, i) => session.bus.ram.write(cpu.pc + i, value));
  const debug = createC64Debugger(() => session, catalogue);
  debug.reset();
  return { session, debug, bus: session.bus };
}

test("the SID stop follows visible register writes, including mirrors, and ignores RAM and read-only registers", () => {
  const { session, debug, bus } = program(
    0xa9, 0x2f, 0x85, 0x00,                   // drive the banking pins
    0xa9, 0x30, 0x85, 0x01, 0x8d, 0x18, 0xd4, // RAM behind SID
    0xa9, 0x37, 0x85, 0x01, 0xad, 0x1b, 0xd4, // read OSC3
    0x8d, 0x1c, 0xd4,                         // write to read-only ENV3
    0xa9, 0x0f, 0x8d, 0xf8, 0xd7,             // mirror of volume
    0x8d, 0x18, 0xd4,                         // same byte again
  );
  const stop = { kind: "sid", label: "Next sound register", note: "" } as const;
  for (const address of ["D7F8", "D418"]) {
    debug.start(stop);
    while (!debug.beforeStep() && bus.clock < 100) debug.step();
    assert.equal(debug.stop?.kind, "event");
    assert.ok(debug.stop?.detail?.includes("wrote $0F at $" + address), debug.stop?.detail);
    assert.equal(session.stop, stop.label);
    assert.equal(bus.sid.mode() & 15, 15);
  }
  assert.equal(bus.ram.read(0xd418), 0x30);
});

test("C64 checkpoints retain typed chords, the live switch matrix and the remaining clocks together", async () => {
  const { session } = program(0x4c, 0x00, 0xc0);
  assert.throws(() => c64Text("π"));
  assert.deepEqual(c64Text('p*"\r\n'), [["P"], ["*"], ["LeftShift", "2"], ["Return"]]);
  session.keyboard.send(c64Text("P*"));
  session.step();
  const storage = memoryStorage(), saves = () => c64Checkpoints(() => storage);
  await saves().save("P", session.snapshot());
  const saved = await saves().restore("P");
  assert.equal(saved.board.hardware.board.keys[5], 2);
  assert.equal(saved.keyboard.remainingClocks, 39_997);
  assert.throws(() => createC64Session(firmware, { ...saved, keyboard: { ...saved.keyboard, input: [["A"]] } }), /switches/);
  const resumed = createC64Session(firmware, saved);
  for (let i = 0; i < 27_000; i++) { session.step(); resumed.step(); }
  assert.deepEqual(resumed.keyboard.held, ["*"]);
  assert.deepEqual(resumed.snapshot(), session.snapshot());
});

test("C64 inspections distinguish the CPU, RAM and VIC-II, without acknowledging CIA interrupts", () => {
  const { bus } = program();
  bus.ram.write(0xe000, 0x42);
  assert.equal(inspectC64(bus, 0xe000, "cpu"), 0x85);
  assert.equal(inspectC64(bus, 0xe000, "ram"), 0x42);
  assert.equal(inspectC64(bus, 0xe000, "vic"), undefined);
  assert.equal(inspectC64(bus, 0x1000, "vic"), 0x3c);
  assert.equal(inspectC64(bus, 0x1000, "cpu"), 0);
  bus.write(0xdc0d, 0x81);
  bus.write(0xdc04, 4); bus.write(0xdc05, 0); bus.write(0xdc0e, 0x19);
  for (let i = 0; i < 12; i++) bus.cia1.tick();
  assert.ok(bus.cia1.irq());
  const before = bus.snapshot();
  assert.equal(inspectC64(bus, 0xdc0d, "cpu"), 0x81);
  assert.deepEqual(bus.snapshot(), before);
  assert.equal(bus.read(0xdc0d), 0x81);
  assert.equal(bus.cia1.irq(), false);
});

test("Colour RAM is inspectable even when the CPU sees the RAM behind it", () => {
  const { bus } = program(0xa9, 7, 0x85, 0, 0xa9, 0x34, 0x85, 1);
  bus.write(0xd800, 0xab);
  bus.ram.write(0xd800, 0x42);
  for (let i = 0; i < 4; i++) bus.step();
  assert.equal(inspectC64(bus, 0xd800, "cpu"), 0x42);
  assert.equal(inspectC64(bus, 0xd800, "colour"), 11);
  assert.equal(inspectC64(bus, 0xd7ff, "colour"), undefined);
  assert.equal(inspectC64(bus, 0xdc00, "colour"), undefined);
});

test("C64 data watches omit JSR operands, include stack stores and distinguish calls from returns", () => {
  for (const over of [true, false]) {
    const { debug } = program(0x20, 0x04, 0xc0, 0xea, 0x60);
    debug.setReads([0xc000, 0xc001, 0xc002]);
    if (over) debug.over();
    else { debug.start(); debug.setWrites([0x1ff]); }
    debug.step();
    if (over) assert.equal(debug.beforeStep(), false);
    else {
      assert.match(debug.stop!.detail!, /wrote \$C0 at \$01FF/);
      assert.equal(debug.frames.length, 1);
      debug.out();
    }
    debug.setReads([]); // RTS will read the last operand again as a discarded data read.
    debug.step();
    assert.equal(debug.beforeStep(), true);
    assert.equal(debug.stop?.kind, over ? "over" : "out");
    assert.equal(debug.cpu.pc, 0xc003);
  }
});

test("An RTS discarded read is observable even when it hits the last JSR operand", () => {
  const { debug } = program(0x20, 0x04, 0xc0, 0xea, 0x60);
  debug.setReads([0xc002]);
  debug.start();
  debug.step();
  assert.equal(debug.beforeStep(), false);
  debug.step();
  assert.match(debug.stop!.detail!, /RAM:C004 read \$C0 at \$C002/);
});

test("a missed tap can be retried only until the keyboard reader returns", () => {
  const { bus, session, debug } = program(0x20, 0x00, 0xc1, 0x4c, 0x03, 0xc0);
  bus.ram.write(0xc100, 0x4c); // JMP $C100 until the reader sees the key
  bus.ram.write(0xc101, 0);
  bus.ram.write(0xc102, 0xc1);
  debug.start(c64Turn(session, "A", []));
  function runTo(clock: number) {
    while (bus.clock < clock && !debug.beforeStep()) debug.step();
  }
  runTo(250_000);
  assert.ok(session.keyboard.settled);
  runTo(310_000);
  assert.deepEqual(session.keyboard.held, ["A"]);
  bus.ram.write(0xc100, 0x60); // RTS, followed by a long wait at $C003
  runTo(620_000);
  assert.equal(debug.cpu.pc, 0xc003);
  assert.ok(session.keyboard.settled);
});

test("one turn stops at the next matching prompt, even when two actors share a command reader", () => {
  const { bus, debug, session } = program(0xe6, 0x45, 0x4c, 0x00, 0xc0); // INC $45, JMP $C000
  bus.ram.write(0x45, 1);
  const first: C64Stop = { label: "Mage", ram: true, pc: 0xc000, kind: "execute",
    address: 0x45, value: 1, line: null, note: "" };
  debug.start({ kind: "prompts", label: "Turn", stops: [first, { ...first, label: "Bard", value: 2 }] });
  assert.equal(debug.beforeStep(), false);
  debug.step();
  assert.equal(debug.beforeStep(), false);
  debug.step();
  assert.equal(debug.beforeStep(), true);
  assert.equal(session.stop, "Bard");
});

test("a RAM walkthrough polls the joystick once before stopping again and ignores a mapped ROM", () => {
  const { bus, debug, session } = program(0xad, 0x00, 0xdc, 0x4c, 0x00, 0xc0);
  const poll: C64Stop = { label: "Poll", ram: true, pc: 0xc000, kind: "execute",
    address: 0xc000, value: 0xad, line: null, note: "" };
  bus.setJoysticks(0, 20);
  debug.start(poll);
  assert.equal(debug.beforeStep(), false);
  assert.equal(debug.step()!.record.after.a & 31, 11);
  debug.step();
  assert.ok(debug.beforeStep());
  assert.equal(session.stop, poll.label);
  debug.start({ ...poll, label: "Contacts", kind: "read", address: 0xdc00, value: bus.peek(0xdc00) });
  debug.step();
  assert.equal(session.stop, "Contacts");

  const rom = program(0x4c, 0x00, 0xa0);
  rom.debug.start({ ...poll, pc: 0xa000, address: 0xa000, value: rom.bus.peek(0xa000) });
  rom.debug.step();
  assert.equal(rom.bus.readSpace(rom.debug.cpu.pc), "BASIC");
  assert.equal(rom.debug.beforeStep(), false);
});

test("A KERNAL breakpoint ignores code at the same address after banking in RAM", () => {
  const { debug, bus } = program(0xa9, 0x07, 0x85, 0, 0xa9, 0, 0x85, 1, 0x4c, 0xcd, 0xe5);
  const point = c64Breakpoints.parseAddress("kernal:e5cd");
  assert.equal(point.space, "KERNAL");
  assert.throws(() => c64Breakpoints.parseAddress("BASIC:E5CD"));
  assert.deepEqual(c64Breakpoints.decode('[{"address":57344,"enabled":true,"space":"IO"}]'), []);
  assert.equal(bus.readSpace(point.address), "KERNAL");
  debug.setBreakpoints([{ ...point, enabled: true }]);
  debug.start();
  for (let i = 0; i < 5; i++) debug.step();
  assert.equal(debug.cpu.pc, point.address);
  assert.equal(debug.beforeStep(), false);
  debug.setBreakpoints([{ ...point, space: "RAM", enabled: true }]);
  assert.equal(debug.beforeStep(), true);
  assert.equal(debug.stop?.kind, "breakpoint");
});

test("RESTORE preempts a RAM breakpoint and the NMI vector reads remain observable", () => {
  const { bus, debug } = program(0xea, 0xea);
  debug.setBreakpoints([{ address: 0xc001, enabled: true }]);
  debug.setReads([0xc001, 0xfffa]);
  bus.setKey("Restore", true);
  debug.start();
  debug.step();
  assert.equal(debug.cpu.pendingInterrupt, "nmi");
  // The NOP itself reads the next byte. Resume after that discarded read.
  assert.match(debug.stop!.detail!, /at \$C001/);
  debug.start();
  assert.equal(debug.beforeStep(), false);
  assert.equal(debug.step()!.record.outcome, "accepted");
  assert.match(debug.stop!.detail!, /at \$FFFA/);
  assert.equal(debug.frames.length, 1);
});

test("A C64 Poll waits for the typed contact and gap, but an ordinary execution stop can see the press", () => {
  const { session, debug, bus } = program(0x4c, 0x00, 0xc0);
  const poll: C64Stop = { label: "Menu", pc: 0xc000, kind: "execute", address: 0xc000, value: 0x4c, line: null, ram: true, note: "" };
  session.keyboard.send(c64Text("X"));
  debug.start(poll);
  assert.equal(debug.beforeStep(), false);
  debug.step();
  assert.equal(debug.beforeStep(), true);
  assert.deepEqual(session.keyboard.held, ["X"]);
  debug.start({ ...poll, poll: true, label: "Released" });
  while (!debug.beforeStep() && bus.clock < 100_000) debug.step();
  assert.equal(session.stop, "Released");
  assert.ok(session.keyboard.settled);
});

test("An early return from SAVE cancels a pending sector stop", () => {
  const { debug } = program(0xea);
  debug.start({ kind: "record", label: "Unwritten", track: 17, sector: 0, bits: 1320, returnPc: 0xc000, note: "" });
  assert.equal(debug.beforeStep(), true);
  assert.match(debug.stop!.detail!, /SAVE returned/);
});

test("Drive 8 distinguishes empty, open and complete single-sector programs without following invalid links", () => {
  const image = new Uint8Array(d64Size);
  const inspect = () => firstProgram(new D64(image, "test.d64"));
  assert.equal(inspect(), undefined);
  image.set([18, 1, 65], 0x16500);
  image.set([21, 255, 255, 31], 0x16544);
  image.set([0, 255], 0x16600);
  assert.equal(inspect()?.kind, "empty");
  image[0x16622] = 0x82;
  assert.equal(inspect(), undefined);
  image[0x16622] = 0;
  image.set([2, 17, 0, 65, 160], 0x16602);
  assert.equal(firstProgramName(new D64(image, "open.d64")), undefined);
  assert.deepEqual(inspect(), { name: "A", kind: "open", track: 17, sector: 0 });
  image[0x16602] = 0x82;
  image[0x1661e] = 35;
  assert.equal(firstProgramName(new D64(image, "loader.d64")), "A");
  assert.equal(inspect(), undefined);
  image[0x1661e] = 1;
  image.set([0, 5, 1, 8, 42, 0], 0x15000);
  assert.deepEqual(inspect(), { name: "A", kind: "closed", track: 17, sector: 0, address: 0x801, payload: Uint8Array.of(42, 0) });
  for (const [offset, value] of [[0x16603, 36], [0x16604, 21], [0x15000, 17], [0x15001, 3], [0x1661e, 2]] as const) {
    const original = image[offset]!;
    image[offset] = value;
    assert.equal(inspect(), undefined);
    image[offset] = original;
  }
});

function walkthrough(current: () => C64Session) {
  const debug = createC64Debugger(current, catalogue);
  function reach(label: string, pc: number, kind: C64Stop["kind"], address: number, value: number, clocks: number, line: number | null = null) {
    const session = current();
    debug.start({ label, pc, kind, address, value, line, note: "" });
    while (!debug.beforeStep() && session.bus.clock < clocks) debug.step();
    assert.equal(debug.stop?.kind, "event", label);
    assert.equal(session.stop, label);
    assert.equal(session.bus.clock, clocks);
  }
  return { debug, reach };
}

const media = process.env.C64_MEDIA;
test("C64 laboratory replays the VICE scan, keyboard queue, screen writes and raster after a reload", { skip: !media }, async () => {
  const storage = memoryStorage(), sockets = () => c64Firmware(() => storage), saves = () => c64Checkpoints(() => storage);
  const files = sockets();
  const [characters, kernal, basic] = ["chargen-901225-01.bin", "kernal-901227-03.bin", "basic-901226-01.bin"]
    .map(name => new File([Uint8Array.from(readFileSync(join(media!, name)))], name));
  await assert.rejects(files.load([characters!, new File([new Uint8Array(8192)], "fake.bin")]));
  assert.equal(files.missing.length, 3);
  assert.ok(await files.load([characters!]));
  assert.ok(await files.load([kernal!, basic!]));
  const roms = await files.roms();
  let session = createC64Session(roms);
  const { debug, reach } = walkthrough(() => session);
  // VICE's unscaled BMPs, unpacked top to bottom to one colour index per pixel.
  const picture = () => createHash("sha256").update(session.bus.pixels).digest("hex");
  debug.reset();
  reach("BASIC prompt", 0xe5cd, "execute", 0x4c8, 0x12, 2_159_645, 272);
  assert.equal(picture(), "9f4d344e719cb32b5e57250bc1dbfe4cc1a309d6f8fe5c61fb1b183f77d10e00");
  session = createC64Session(roms);
  debug.reset();
  session.trace();
  reach("Scan P", 0xeaab, "read", 0xdc01, 0xfd, 2_143_502);
  assert.deepEqual(session.keyboard.held, ["P"]);
  assert.equal(session.bus.peek(0xdc00), 0xdf);
  await saves().save("P held", session.snapshot());
  function finish() {
    reach("Queue P", 0xeb3c, "write", 0x277, 0x50, 2_144_113);
    reach("Print 4", 0xea1e, "write", 0x519, 0x34, 2_746_675);
    reach("Wait for input", 0xe5cd, "execute", 0x51a, 0x32, 2_751_975);
    const screen = session.bus.snapshot().hardware.ram.slice(0x400, 0x7e8);
    assert.equal(createHash("sha256").update(Uint8Array.from(screen)).digest("hex"),
      "42d4cd56e021b65f6b2be2edae215d11ced7655a9772e173add220fcc82ce416");
    const dot = 91 * 384 + 45;
    assert.equal(session.bus.pixels[dot], 6);
    reach("See 42", 0xe5cd, "execute", 0x519, 0x34, 2_770_752, 300);
    assert.equal(picture(), "25719491e6d1750580718b82d0f37fd4205282438e3f16b3ecd16b4fc1478f96");
    assert.equal(session.bus.videoRead(0x11a0), 6);
    assert.equal(session.bus.pixels[dot], 14);
    assert.ok(session.keyboard.settled && !session.guiding);
    return session.snapshot();
  }
  const expected = finish();
  const restored = sockets();
  assert.ok(await restored.restore() && restored.ready);
  session = createC64Session(await restored.roms(), await saves().restore("P held"));
  debug.reset();
  assert.deepEqual(finish(), expected);
  restored.forget();
  assert.ok(!restored.ready);
  assert.deepEqual(saves().names(), ["P held"]);
});

test("a pre-SID laboratory checkpoint resumes with a silent chip and idle sprite fetches", async () => {
  const storage = memoryStorage(), saves = c64Checkpoints(() => storage);
  const saved = createC64Session(firmware).snapshot();
  await saves.save("Legacy", saved);
  const [key] = [...storage.values.keys()].filter(name => name.endsWith(":Legacy"));
  const missing = new Set(["filter", "sound", "dma", "display", "repeat", "slots", "offset", "pointers", "rows", "collisions"]);
  storage.setItem(key!, JSON.stringify(saved, (key, value) => missing.has(key) ? undefined : value));
  const restored = createC64Session(firmware, await saves.restore("Legacy"));
  assert.deepEqual(restored.snapshot(), saved);
});

test("a fixed-window checkpoint recovers the open line and pending graphics fetches", () => {
  const { session, bus } = program(0x4c, 0, 0xc0);
  bus.write(0xd011, 0x1b);
  bus.write(0xd016, 8);
  bus.write(0xd018, 0x12);
  bus.write(0xd021, 6);
  for (let i = 0; i < 1000; i++) {
    bus.ram.write(0x400 + i, 0x20);
    bus.write(0xd800 + i, 1);
  }
  for (let i = 0; i < 8; i++) bus.ram.write(0x900 + i, 0x81);
  while (bus.clock < 110 * 63 + 25) session.step();
  const saved = session.snapshot();
  const old = JSON.parse(JSON.stringify(saved));
  for (const field of ["vcbase", "rc", "graphics", "patterns", "csel", "vertical_open", "main_open", "side"]) {
    delete old.board.hardware.video[field];
  }
  const restored = createC64Session(firmware, old);
  for (let i = 0; i < 20; i++) { session.step(); restored.step(); }
  assert.deepEqual(restored.snapshot(), session.snapshot());
});

test("BASIC plays the SID tone and restores every remaining sample after the oscillator PEEK", { skip: !media }, async () => {
  const storage = memoryStorage(), sockets = () => c64Firmware(() => storage), saves = () => c64Checkpoints(() => storage);
  const files = sockets();
  await files.load(["chargen-901225-01.bin", "kernal-901227-03.bin", "basic-901226-01.bin"]
    .map(name => new File([Uint8Array.from(readFileSync(join(media!, name)))], name)));
  let session = createC64Session(await files.roms());
  const { debug, reach } = walkthrough(() => session);
  debug.reset();
  session.trace("POKE 54296,15:POKE 54287,32:POKE 54292,248:POKE 54290,33\nPRINT PEEK(54299),PEEK(54300)\nPOKE 54290,32");
  reach("Gate on", 0xb82a, "write", 0xd412, 0x21, 6_716_230);
  reach("Read OSC3", 0xb818, "read", 0xd41b, 0xca, 9_085_465);
  assert.equal(debug.cpu.a, 202);
  assert.equal(session.bus.sid.snapshot().phase[2], 0xca9555);
  await saves().save("Mid-note", session.snapshot());

  function finish() {
    const samples: number[] = [];
    session.bus.audio.sample = sample => samples.push(sample);
    reach("Read ENV3", 0xb818, "read", 0xd41c, 255, 9_102_228);
    assert.equal(debug.cpu.a, 255);
    reach("Gate off", 0xb82a, "write", 0xd412, 0x20, 10_184_359);
    reach("Release complete", 0xe5cd, "execute", 0xd41c, 0, 10_480_715);
    assert.equal(samples.length, 67_974);
    assert.ok(samples.some(value => value > 0.2) && samples.some(value => value < -0.2));
    assert.ok(session.keyboard.settled && !session.guiding);
    const state = session.snapshot();
    const answer = 0x400 + 11 * 40;
    assert.equal(String.fromCharCode(...state.board.hardware.ram.slice(answer, answer + 40)).trim(), "202       255");
    return { state, samples };
  }
  const expected = finish();
  const restored = sockets();
  assert.ok(await restored.restore());
  session = createC64Session(await restored.roms(), await saves().restore("Mid-note"));
  debug.reset();
  assert.deepEqual(finish(), expected);
});

const disks = process.env.C64_DISK_MEDIA;
function diskRom(path: string) {
  return new File([Uint8Array.from(readFileSync(join(disks!, path)))], path.split("/").pop()!);
}
const computerRoms = ["C64/chargen-901225-01.bin", "C64/kernal-901227-03.bin", "C64/basic-901226-01.bin"];
const driveRom = "DRIVES/dos1541-325302-01+901229-05.bin";

test("Drive 8 lists the VICE disk and restores both computers halfway through LOAD", { skip: !disks }, async () => {
  const storage = memoryStorage(), sockets = () => c64Firmware(() => storage), saves = () => c64Checkpoints(() => storage);
  const files = sockets();
  await files.load(computerRoms.map(diskRom));
  assert.ok(files.ready);
  const standalone = await files.roms();
  const original = createC64Session(standalone).snapshot();
  assert.ok(await files.load([diskRom(driveRom)]));
  const attached = await files.roms();
  assert.deepEqual(createC64Session(attached, original).snapshot(), original);
  const disk = new D64(readFileSync(join(disks!, "answer.d64")), "answer.d64");
  let session = createC64Session(attached);
  const { debug, reach } = walkthrough(() => session);
  function screen() {
    const bytes = session.bus.snapshot().hardware.ram.slice(0x400, 0x7e8);
    return createHash("sha256").update(Uint8Array.from(bytes)).digest("hex");
  }
  // The x64sc *-visible.bin captures wait at $E5CD on line 300, including the blinking cursor.
  debug.reset();
  session.bus.drive!.mount(disk);
  session.traceDisk("directory");
  reach("Directory listed", 0xe5cd, "execute", 0xc6, 0, 4_873_941, 300);
  assert.equal(screen(), "1e1f0f845e7a0185e34f9aa95e4f99453816906b855628f03e7468fd9ad99310");
  session = createC64Session(attached);
  debug.reset();
  session.bus.drive!.mount(disk);
  session.traceDisk("answer");
  reach("Half of ANSWER", 0xf51c, "write", 0x806, 0x20, 4_975_218);
  const half = session.snapshot();
  assert.deepEqual(half.board.hardware.ram.slice(0x801, 0x807), [11, 8, 10, 0, 0x99, 32]);
  assert.throws(() => createC64Session(standalone, half), /1541 DOS ROM/);
  await saves().save("Half", half);
  function finish() {
    reach("ANSWER ran", 0xe5cd, "execute", 0x5e2, 0x32, 5_326_020, 300);
    assert.equal(screen(), "1a4228f28d4943b69c6fe114dba216a71580336327664ca7be7155284bf44f16");
    return session.snapshot();
  }
  const expected = finish();
  const restored = sockets();
  assert.ok(await restored.restore());
  session = createC64Session(await restored.roms(), await saves().restore("Half"));
  assert.equal(session.bus.drive!.disk!.name, disk.name);
  debug.reset();
  assert.deepEqual(finish(), expected);
});

test("Drive 8 restores a SAVE mid-sector, exports the VICE image and cold-boots ANSWER", { skip: !disks }, async () => {
  const storage = memoryStorage(), sockets = () => c64Firmware(() => storage), saves = () => c64Checkpoints(() => storage);
  const files = sockets();
  await files.load([...computerRoms, driveRom].map(diskRom));
  const roms = await files.roms();
  let session = createC64Session(roms);
  const { debug, reach } = walkthrough(() => session);
  const blank = readFileSync(join(disks!, "blank.d64"));
  const original = new D64(blank, "blank.d64");
  session.bus.drive!.mount(new D64(readFileSync(join(disks!, "answer.d64")), "reference.d64"));
  session.disks.exchange();
  session.bus.drive!.mount(original);
  assert.throws(() => session.traceDisk("program"), /writable copy/);
  session.bus.drive!.makeWritable();
  session.traceDisk("program");
  debug.reset();
  debug.start({ kind: "record", label: "Writing ANSWER", returnPc: "basic", track: 17, sector: 0, bits: 1320, note: "" });
  while (!debug.beforeStep() && session.bus.clock < 6_400_000) debug.step();
  assert.equal(session.stop, "Writing ANSWER");
  assert.equal(session.bus.clock, 6_351_027);
  const half = session.snapshot(), drive = half.board.drive!;
  assert.throws(() => session.disks.exchange(), /Finish the sector/);
  assert.equal(drive.cpu.pc, 0xf5c1);
  assert.equal(drive.recording?.length, 1320);
  assert.equal(drive.board.bits, 0);
  assert.equal(drive.disk!.bytes[0x16602], 0x02); // Open PRG
  assert.equal(drive.disk!.bytes[0x15001], 0); // Last sector has no length yet.
  await saves().save("Writing", half);

  function finish() {
    const written = { kind: "written", track: 17, sector: 0 } as const;
    debug.drive.track.set([{ ...written, enabled: true }]);
    debug.start();
    while (!debug.beforeStep() && session.bus.clock < 6_400_000) debug.step();
    assert.equal(debug.drive.track.hit?.pc, 0xf5d1);
    assert.equal(session.track!.activity.get("17/0")!.writes, 1);
    debug.drive.track.set([]);
    reach("SAVE returned", 0xe5cd, "execute", 0xc6, 0, 7_645_437, 300);
    const unit = session.bus.drive!;
    assert.equal(unit.writtenBits, 0);
    assert.ok(unit.disk!.writable);
    assert.equal(Buffer.from(unit.snapshot().ram.slice(0x2d5, 0x2e1)).toString("ascii"), "00, OK,00,00");
    return session.snapshot();
  }
  const uninterrupted = finish();
  const restored = sockets();
  assert.ok(await restored.restore());
  session = createC64Session(await restored.roms(), await saves().restore("Writing"));
  debug.reset();
  assert.deepEqual(finish(), uninterrupted);
  assert.ok(blank.equals(original.exportD64()));
  session.disks.exchange();
  assert.equal(session.bus.drive!.disk!.name, "reference.d64");
  session.disks.exchange();
  assert.equal(session.bus.drive!.disk!.writable, true);
  const bytes = session.bus.drive!.disk!.exportD64();
  assert.equal(bytes[0x16602], 0x82); // Closed PRG
  assert.ok(readFileSync(join(disks!, "answer.d64")).equals(bytes));

  session = createC64Session(roms);
  session.bus.drive!.mount(new D64(bytes, "blank-saved.d64"));
  debug.reset();
  session.traceDisk("answer");
  reach("Half of ANSWER", 0xf51c, "write", 0x806, 0x20, 4_975_218);
  reach("ANSWER ran", 0xe5cd, "execute", 0x5e2, 0x32, 5_326_020, 300);
  assert.deepEqual(session.snapshot().board.hardware.ram.slice(0x5e1, 0x5e3), [0x34, 0x32]);
});
