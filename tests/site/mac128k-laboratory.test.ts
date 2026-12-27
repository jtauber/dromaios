import assert from "node:assert/strict";
import { test } from "node:test";
import { create68000Mac128k } from "../../src/machines/generated/68000/mac-128k.js";
import { create68000Mac512k } from "../../src/machines/generated/68000/mac-512k.js";
import { restoreMac128k } from "../../src/machines/68000/mac-128k/checkpoint.js";
import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { inspectMacPixel, renderMac128kScreen, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import { watchMacPixel } from "../../site/interactive/mac128k-pixel.js";
import { compareMacScreens } from "../../site/interactive/mac128k-screen-comparison.js";
import { pixelColour } from "../../site/interactive/screen-comparison.js";
import { changedDotAt } from "../../site/interactive/screen-comparison-view.js";
import { createRamWriteCapture } from "../../site/interactive/ram-write-capture.js";
import { createMacMemoryWatches } from "../../site/interactive/mac128k-memory-watches.js";
import { createInstructionDebugger } from "../../site/interactive/instruction-debugger.js";
import { macBreakpointRegister, macBreakpoints, macCodeAddress } from "../../site/interactive/mac128k-breakpoints.js";
import { parseMemoryAddress } from "../../site/interactive/memory-window.js";
import { advanceMacPointer, checkPointer, idlePointer, queueMacButton } from "../../site/interactive/mac128k-pointer.js";
import { Mac128kSession, readMacDisk } from "../../site/interactive/mac128k-session.js";
import { inspectMacWindows, macStorage, ramLong } from "../../site/interactive/mac128k-inspection.js";
import { localMediaStorage } from "../../site/interactive/rom-storage.js";
import { macWorkspaceKey, migrateMacWorkspace } from "../../site/interactive/mac128k-workspace.js";
import { decodeWorkspaceState, encodeWorkspaceState } from "../../site/interactive/workspace/state.js";
import { groups } from "../../site/interactive/workspace/layout.js";
import { memoryStorage } from "../helpers/browser-storage.js";

test("the 512K Macintosh has two extra RAM address lines and keeps the selected screen across restore", () => {
  const board = create68000Mac512k({ firmware: null });
  const { memory, ram } = board;
  memory.write(0x600000, 0x11);
  memory.write(0x620000, 0x22);
  memory.write(0x640000, 0x33);
  memory.write(0x660000, 0x44);
  assert.deepEqual([0, 1, 2, 3].map(i => ram.read(i * 0x20000)), [0x11, 0x22, 0x33, 0x44]);
  assert.equal(memory.read(0x680000), 0x11);
  memory.write(0x67a700, 0x80);
  assert.equal(memory.read(0x61a700), 0);
  assert.deepEqual(inspectMacPixel(board, 0, 0), { address: 0x7a700, byte: 0x80, bit: 7, colour: "black" });
  memory.write(0xeffffe, 0);
  memory.write(0xefe7fe, 0x50); // Turn off the overlay and select the alternate screen.
  memory.write(0x0f2700, 0x40); // Upper mirror of $072700.
  const snapshot = board.snapshot();
  const restored = restoreMac128k(null, snapshot);
  assert.equal(restored.ram.size, 0x80000);
  assert.deepEqual([...renderMac128kScreen(restored).slice(0, 2)], [255, 0]);
  assert.deepEqual(compareMacScreens(snapshot, create68000Mac128k({ firmware: null })).changed, [1]);
  assert.throws(() => restoreMac128k(null, { ...snapshot, ram: snapshot.ram.slice(0, 0x40000) }), /RAM snapshot/);
});

test("a guest eject keeps both choices for the same drive without replacing the other drive's disk", () => {
  const lab = new Mac128kSession(), bytes = new Uint8Array(Mac400kDisk.size);
  lab.board = create68000Mac128k({ firmware: null });
  const { iwm } = lab.board;
  lab.mount({ name: "first.img", bytes });
  lab.mount({ name: "external.img", bytes }, "external");
  const first = iwm.disk, external = iwm.externalDisk;
  iwm.eject();
  lab.mount({ name: "second.img", bytes });
  const second = iwm.disk;
  iwm.eject();
  assert.throws(() => lab.mount({ name: "third.img", bytes }), /third image/);
  assert.equal(iwm.disk, null);
  lab.reinsert("internal");
  assert.equal(iwm.disk, second);
  iwm.eject();
  lab.reinsert("internal", "setAside");
  assert.equal(iwm.disk, first);
  assert.equal(lab.setAsideDisk("internal")?.medium, second);
  lab.forgetSetAside("internal");
  assert.equal(lab.capture().setAside, undefined);
  assert.equal(iwm.externalDisk, external);
});

test("the Windows inspector follows nextWindow and movable Pascal titles in physical RAM", () => {
  const board = create68000Mac128k({ firmware: null });
  const long = (at: number, value: number) => {
    for (let i = 0; i < 4; i++) board.ram.write(at + i, value >>> (24 - 8 * i) & 255);
  };
  long(0x9d6, 0x3000);
  board.ram.write(0x3000 + 110, 0xff);
  long(0x3000 + 144, 0x2000);
  long(0x3000 + 134, 0x480);
  long(0x480, 0xa0000501); // Tagged master pointer to an odd, byte-aligned string.
  [4, 67, 97, 102, 0x8e].forEach((byte, i) => board.ram.write(0x501 + i, byte));
  assert.deepEqual(inspectMacWindows(board).windows, []); // ROM overlay.
  board.via.write(3, 0x10); board.via.write(1, 0);
  const before = board.snapshot();
  const windows = [{ record: 0x3000, visible: true, handle: 0x480, titleAddress: 0x501, title: "Café" },
    { record: 0x2000, visible: false, title: "" }];
  assert.deepEqual(inspectMacWindows(board), { windows });
  assert.deepEqual(board.snapshot(), before);
  long(0x2000 + 144, 0x23000); // A RAM mirror of the first window.
  assert.deepEqual(inspectMacWindows(board), { windows, notice: "Repeated window record at $003000." });
  long(0x2000 + 144, 0x9ffff8); // SCC register, never a RAM record.
  assert.match(inspectMacWindows(board).notice!, /Invalid window record/);
  long(0x480, 0x1ffff); board.ram.write(0x1ffff, 3);
  assert.deepEqual(inspectMacWindows(board).windows[0], { record: 0x3000, visible: true, handle: 0x480 });
  long(0x9d6, 0);
  assert.deepEqual(inspectMacWindows(board), { windows: [] });
});

test("Macintosh breakpoints accept only even bus addresses with a possible ROM or RAM mapping", () => {
  assert.deepEqual(macBreakpoints.parseAddress("$4033b4"), { address: 0x4033b4 });
  for (const invalid of ["4033B5", "1000000", "-2", "xyz"]) assert.throws(() => macBreakpoints.parseAddress(invalid), RangeError);
  const rom = { address: 0x4033b4, space: "rom", enabled: true };
  const ram = { address: 0x600100, space: "ram", enabled: false };
  const valid = [rom, ram, { ...rom, address: 0x200 }, { ...ram, address: 0x200 }];
  const saved = [...valid, rom, { ...rom, space: "ram" }, { ...ram, space: "rom" }, { ...rom, space: undefined },
    { ...rom, address: 0x4033b5 }, { ...ram, address: 0x900000 }, { ...rom, address: 0x14033b4 }];
  assert.deepEqual(macBreakpoints.decode(JSON.stringify(saved)), valid);
  assert.equal(macCodeAddress(rom), "ROM $4033B4");
  assert.equal(macCodeAddress(macStorage(0xab000200, false)), "RAM $000200");
});

test("saved Macintosh breakpoint conditions preserve exact register values and reject malformed tests", () => {
  const parse = macBreakpoints.registers.parse;
  assert.equal(parse(" $004e10 "), 0x4e10);
  assert.equal(parse("0xffffffff"), 0xffffffff);
  assert.equal(parse("0"), 0);
  for (const invalid of ["", "$", "-1", "100000000", "xyz"]) assert.throws(() => parse(invalid), RangeError);
  const point = { address: 0x4033b4, space: "rom", enabled: true, condition: { register: "a2", value: 0x4e10 } };
  const disabled = { address: 0x200, space: "ram", enabled: false, condition: { register: "d7", value: 0xffffffff } };
  assert.deepEqual(macBreakpoints.decode(JSON.stringify([point, disabled])), [point, disabled]);
  assert.equal(macCodeAddress(point), "ROM $4033B4 when A2 = $004E10");
  assert.equal(macCodeAddress(disabled), "RAM $000200 when D7 = $FFFFFFFF");
  for (const condition of [null, {}, { register: "pc", value: 0 }, { register: "a8", value: 0 },
    ...[-1, 0x100000000, 1.5, "4E10"].map(value => ({ register: "a2", value }))]) {
    assert.deepEqual(macBreakpoints.decode(JSON.stringify([{ ...point, condition }])), []);
  }
});

test("Macintosh register equality compares all 32 bits before the store and reads the restored CPU", () => {
  const initial = create68000Mac128k({ firmware: null }).snapshot();
  const load = (a2: number) => restoreMac128k(null, { ...initial, cpu: { ...initial.cpu, pc: 0x4033b4, a2, d0: 0xffffffff } });
  let board = load(0xab004e10);
  const debug = createInstructionDebugger(20, name => macBreakpointRegister(board.cpu.snapshot(), name));
  const location = () => macStorage(board.cpu.snapshot().pc, board.via.overlay());
  const point = { ...location(), enabled: true, condition: { register: "a2", value: 0x4e10 } };
  debug.setBreakpoints([point]);
  assert.equal(debug.beforeStep(location), false, "same pointer on the bus, different high byte");
  board = load(0x4e10); debug.reset();
  assert.ok(debug.beforeStep(location));
  assert.deepEqual(debug.stop?.condition, point.condition);
  debug.run(location());
  assert.equal(debug.beforeStep(location), false, "continue crosses this visit once");
  debug.observeBoundary();
  assert.ok(debug.beforeStep(location));
  debug.reset();
  debug.setBreakpoints([{ ...point, condition: { register: "d0", value: 0xffffffff } }]);
  assert.ok(debug.beforeStep(location));
});

test("a RAM breakpoint passes the startup ROM, survives restore and stops before each redirected pointer store", () => {
  const initial = create68000Mac128k({ firmware: null }).snapshot();
  let board = restoreMac128k(null, { ...initial, cpu: { ...initial.cpu, pc: 0x200, a1: 0x7a40, a2: 0x4e10 } });
  [0x24, 0x89, 0x60, 0xfc].forEach((value, i) => board.ram.write(0x200 + i, value)); // MOVE.L A1,(A2) then BRA.S back.
  const debug = createInstructionDebugger();
  const location = () => macStorage(board.cpu.snapshot().physicalPc, board.via.overlay());
  const point = { address: 0x200, space: "ram", enabled: true };
  debug.setBreakpoints([point]);
  assert.equal(debug.beforeStep(location), false);
  board.via.write(1, 0); board.via.write(3, 0x10);
  const saved = board.snapshot();
  for (let visit = 0; visit < 2; visit++) {
    board = restoreMac128k(null, saved);
    debug.reset(); debug.run(location());
    assert.ok(debug.beforeStep(location));
    assert.deepEqual(debug.stop, { kind: "breakpoint", location: { address: 0x200, space: "ram" } });
    assert.equal(ramLong(board, 0x4e10), 0);
    debug.run(location());
    for (const pc of [0x200, 0x202]) {
      assert.equal(debug.beforeStep(location), false);
      assert.equal(stepMac128k(board).before.pc, pc);
      debug.observeBoundary();
    }
    assert.equal(ramLong(board, 0x4e10), 0x7a40);
    assert.ok(debug.beforeStep(location));
  }
});

test("the read watch distinguishes operand reads from fetches and resolves RAM at the time of the transfer", () => {
  const initial = create68000Mac128k({ firmware: null }).snapshot();
  const board = restoreMac128k(null, { ...initial, cpu: { ...initial.cpu, pc: 0x600100, a0: 0x620102 } });
  board.via.write(1, 0x10); board.via.write(3, 0x10); // Drive the ROM overlay high.
  [
    0x30, 0x3c, 0xaa, 0x55,             // MOVE.W #$AA55,D0 (fetch the watched byte).
    0x11, 0xd0, 0x03, 0x00,             // MOVE.B (A0),$0300.W (read before fetching the destination extension).
    0x10, 0x38, 0x01, 0x02,             // MOVE.B $0102.W,D0 (same offset in ROM).
    0x10, 0x3a, 0xff, 0xf4,             // MOVE.B -12(PC),D0 (read the immediate again, as data).
    0x13, 0xd0, 0x00, 0xef, 0xff, 0xfe, // MOVE.B (A0),$EFFFFE.L (the store switches out the overlay).
  ].forEach((value, i) => board.ram.write(0x100 + i, value));
  const watches = createMacMemoryWatches(() => board);
  watches.toggle("read", 0x102);
  const step = () => watches.capture(onRead => board.cpu.step(onRead));
  const mirror = { kind: "read", address: 0x102, busAddress: 0x620102, value: 0xaa };
  assert.equal(step().read, undefined);
  assert.deepEqual(step().read, mirror);
  assert.equal(step().read, undefined);
  assert.deepEqual(step().read, { ...mirror, busAddress: 0x600102 });
  const last = step();
  assert.equal(last.overlay, true, "history uses the mapping at fetch time");
  assert.deepEqual(last.read, mirror);
  assert.deepEqual(last.caller, { space: "ram", address: 0x600110 }, "capture the mapping before the store drops the overlay");
  assert.equal(board.via.overlay(), false);
});

test("saved Macintosh access stops select the caller and any byte of a multi-byte transfer", () => {
  const initial = create68000Mac128k({ firmware: null }).snapshot();
  const board = restoreMac128k(null, { ...initial, cpu: { ...initial.cpu, pc: 0x600100, a0: 0x63473e, a1: 0x600200, d0: 0xabcd } });
  [0x30, 0x80, 0x32, 0x90].forEach((value, i) => board.ram.write(0x100 + i, value)); // MOVE.W D0,(A0); MOVE.W (A0),(A1)
  const watches = createMacMemoryWatches(() => board), stops = watches.accessStops;
  const store = { caller: { space: "ram", address: 0x600100 }, address: 0x1473f, kind: "write" as const, enabled: true };
  const load = { ...store, caller: { space: "ram", address: 0x600102 }, kind: "read" as const };
  const points = [store, load, { ...store, caller: load.caller, address: 0x201 },
    { ...load, caller: { ...load.caller, space: "rom" }, address: 0x1473e }];
  stops.set(stops.decode(JSON.stringify(points)));
  assert.equal(stops.describe(store), "$600100 (ram) · WRITE $01473F");
  for (const invalid of [{ ...store, address: 0x80000 }, { ...store, caller: { space: "ram", address: 0x1000000 } }]) {
    assert.deepEqual(stops.decode(JSON.stringify([invalid])), []);
  }
  watches.toggle("write", 0x1473e); // A broad watch hits the first byte. The saved stop identifies the second.
  const step = () => watches.capture(onRead => board.cpu.step(onRead));
  assert.deepEqual(step().write, { kind: "write", address: 0x1473f, before: 0, value: 0xcd });
  const copy = step();
  assert.deepEqual(copy.read, { kind: "read", address: 0x1473f, busAddress: 0x63473f, value: 0xcd });
  assert.deepEqual(copy.write, { kind: "write", address: 0x201, before: 0, value: 0xcd });
});

test("a vertical blank can hit a RAM vector read and a stack write on the same boundary", () => {
  const initial = create68000Mac128k({ firmware: null }).snapshot();
  const board = restoreMac128k(null, { ...initial, cpu: { ...initial.cpu, pc: 0x200, ssp: 0x1000, interruptMask: 0 } });
  board.via.write(1, 0); board.via.write(3, 0x10);
  board.ram.write(0x66, 0x42); // Level 1 autovector at $64 points to $004200.
  board.via.write(14, 0x82); board.via.verticalBlank();
  const watches = createMacMemoryWatches(() => board);
  watches.toggle("read", 0x66); watches.toggle("write", 0xffe);
  const before = board.snapshot();
  const { record, caller, read, write } = watches.capture(onRead => stepMac128k(board, onRead));
  assert.equal(caller, undefined, "an interrupt has no instruction to save");
  assert.equal(record.outcome, "accepted");
  assert.equal(record.instruction, null);
  assert.equal(record.after.pc, 0x4200);
  assert.deepEqual(read, { kind: "read", address: 0x66, busAddress: 0x66, value: 0x42 });
  assert.deepEqual(write, { kind: "write", address: 0xffe, before: 0, value: 2 });
  const replay = restoreMac128k(null, before);
  const specific = createMacMemoryWatches(() => replay);
  specific.accessStops.set([{ caller: { address: 0x200, space: "ram" }, kind: "read", address: 0x66, enabled: true }]);
  assert.equal(specific.capture(onRead => stepMac128k(replay, onRead)).read, undefined);
});

test("the Macintosh RAM watch follows the physical byte through the overlay and its mirrors", () => {
  const board = create68000Mac128k({ firmware: null });
  const address = parseMemoryAddress("$01473E", board.ram.size - 1, 6);
  assert.throws(() => parseMemoryAddress("$020000", board.ram.size - 1, 6), RangeError);
  const capture = createRamWriteCapture(() => board.ram);
  capture.watch([address]);
  const store = (bus: number) => capture.capture(() => board.memory.write(bus, 0x80)).write;
  assert.equal(store(address), undefined, "discarded by the ROM overlay");
  assert.deepEqual(store(0x600000 + address), { address, before: 0, after: 0x80 });
  board.via.write(1, 0); board.via.write(3, 0x10); // Drive PA4 low to remove the overlay.
  assert.equal(store(0x600000 + address), undefined);
  assert.equal(store(address + 1), undefined);
  assert.deepEqual(store(0x20000 + address), { address, before: 0x80, after: 0x80 });
  capture.watch([]);
  assert.equal(capture.armed, false);
  assert.equal(store(address), undefined);
});

test("the pixel stop follows the visible bit across adjacent writes, RAM mirrors and VIA screen selection", () => {
  const board = create68000Mac128k({ firmware: null });
  const watch = watchMacPixel(board, 144, 112);
  const white = { address: 0x1c312, byte: 0, bit: 7, colour: "white" };
  assert.deepEqual(inspectMacPixel(board, 144, 112), white);
  assert.equal(inspectMacPixel(board, 511, 341).address, 0x1fc7f);
  assert.throws(() => inspectMacPixel(board, 512, 0), RangeError);
  board.memory.write(0x61c312, 0x01); // RAM mirror during the ROM overlay. Only bit 0 changes.
  assert.equal(watch.observe(), undefined);
  board.memory.write(0x61c312, 0xc1);
  const black = { ...white, byte: 0xc1, colour: "black" };
  assert.deepEqual(watch.observe(), { x: 144, y: 112, before: { ...white, byte: 1 }, after: black });
  assert.equal(renderMac128kScreen(board)[112 * 512 + 144], 0);
  board.via.write(1, 0x00); board.via.write(3, 0x40); // Drive PA6 low to select the alternate screen.
  assert.deepEqual(watch.observe(), { x: 144, y: 112, before: black, after: { ...white, address: 0x14312 } });
  assert.equal(renderMac128kScreen(board)[112 * 512 + 144], 255);
  board.ram.write(0x1c312, 0);
  assert.equal(watch.observe(), undefined, "a write to the hidden screen runs through");
});

test("checkpoint screen comparison follows each VIA's selected page through the ROM overlay", () => {
  const board = create68000Mac128k({ firmware: null });
  board.ram.write(0x1a700, 0x80);
  const saved = board.snapshot();
  board.ram.write(0x12700 + 342 * 64 - 1, 0x01);
  assert.deepEqual(compareMacScreens(saved, board).changed, [], "the alternate screen is still hidden");
  board.via.write(1, 0x00); board.via.write(3, 0x40); // Drive PA6 low, leaving the ROM overlay on.
  const live = board.snapshot();
  const { before, after, changed } = compareMacScreens(saved, board);
  const last = 512 * 342 - 1;
  assert.deepEqual(changed, [0, last]);
  assert.deepEqual(changed.map(i => [pixelColour(before, i), pixelColour(after, i)]), [[0, 0xffffff], [0xffffff, 0]]);
  assert.deepEqual(board.snapshot(), live);
  board.ram.write(0x12700, 0xff);
  assert.equal(pixelColour(after, 0), 0xffffff, "the comparison retains the paused frame");
  assert.throws(() => compareMacScreens({ ...saved, ram: [] }, board), /RAM snapshot/);
});

test("clicking a reduced comparison map can select a single lit dot within a browser pixel", () => {
  const board = create68000Mac128k({ firmware: null }), saved = board.snapshot();
  board.ram.write(0x1c312, 0x80); // (144,112)
  const comparison = compareMacScreens(saved, board);
  const rect = { left: 0.5, top: 0.5, width: 256, height: 171 };
  assert.equal(changedDotAt(comparison, rect, 72, 56), 0);
  assert.equal(changedDotAt(comparison, rect, 73, 56), -1);
  assert.equal(changedDotAt(comparison, rect, 72, 55), -1);
});

test("rapid double-click edges survive a checkpoint between guest samples", () => {
  const board = create68000Mac128k({ firmware: null }), pointer = idlePointer();
  const point = { x: 15, y: 30 };
  board.ram.write(0x833, point.x); board.ram.write(0x831, point.y);
  board.ram.write(0x172, 0x80);
  for (const down of [true, false, true, false]) queueMacButton(pointer, point, down);
  advanceMacPointer(board, pointer, 0);
  for (let frame = 0; frame < 5; frame++) advanceMacPointer(board, pointer, 0);
  assert.equal(pointer.edges.length, 4, "hold the first press until the ROM has sampled it");
  const saved = structuredClone(pointer);
  checkPointer(saved);
  const resumed = restoreMac128k(null, board.snapshot());
  for (const down of [true, false, true, false]) {
    assert.equal(resumed.via.snapshot().button_down, down);
    resumed.ram.write(0x172, down ? 0 : 0x80);
    while (saved.hold) advanceMacPointer(resumed, saved, 0);
    advanceMacPointer(resumed, saved, 0);
  }
  assert.deepEqual(saved.edges, []);
  assert.equal(saved.hold, 0);
  assert.equal(pointer.edges.length, 4);
  assert.throws(() => checkPointer({ ...saved, hold: 1 }));
});

test("the browser remembers every byte of a 400 KiB disk and rechecks the size on reload", async () => {
  const storage = memoryStorage();
  const files = localMediaStorage(() => storage, "disk", Mac400kDisk.size, readMacDisk);
  const bytes = Uint8Array.from({ length: Mac400kDisk.size }, (_, i) => (i ^ (i >> 9)) & 255);
  const file = { name: "test.img", size: bytes.length, async arrayBuffer() { return bytes.buffer; } };
  const prepared = await files.prepare(file);
  files.remember(prepared.stored);
  assert.deepEqual(await files.restore(), { name: file.name, bytes });
  await assert.rejects(files.prepare({ ...file, size: 400 }), /400 KiB/);
  storage.setItem("disk", JSON.stringify({ name: file.name, base64: "AABB" }));
  await assert.rejects(files.restore(), /400 KiB/);
});

test("an existing Macintosh workspace gains its new inspectors without reopening hidden panels", () => {
  const storage = memoryStorage();
  storage.setItem("dromaios:workspace:mac128k:1", encodeWorkspaceState({
    root: { kind: "tabs", id: "my-tabs", active: "session", panels: ["screen", "session"], collapsed: true },
  }));
  migrateMacWorkspace(storage);
  const ids = ["screen", "session", "execution", "media", "registers", "code", "memory"];
  const updated = decodeWorkspaceState(storage.getItem(macWorkspaceKey)!, ids);
  const panels = groups(updated);
  assert.deepEqual(panels.flatMap(group => group.panels).sort(), ["code", "memory", "registers", "screen", "session"]);
  assert.deepEqual(panels.find(group => group.id === "my-tabs"), {
    kind: "tabs", id: "my-tabs", active: "session", panels: ["screen", "session"], collapsed: true,
  });
  const hidden = encodeWorkspaceState({ root: null });
  storage.setItem(macWorkspaceKey, hidden); migrateMacWorkspace(storage);
  assert.equal(storage.getItem(macWorkspaceKey), hidden);
  const withCpu = memoryStorage();
  withCpu.setItem("dromaios:workspace:mac128k:2", encodeWorkspaceState({ root: panels.find(group => group.id === "my-tabs")! }));
  migrateMacWorkspace(withCpu);
  assert.deepEqual(groups(decodeWorkspaceState(withCpu.getItem(macWorkspaceKey)!, ids))
    .flatMap(group => group.panels).sort(), ["memory", "screen", "session"]);
});
