import assert from "node:assert/strict";
import { test } from "node:test";
import { Cpu6502 } from "../../src/components/cpus/generated/6502-cpu.js";
import { create6502Apple2 } from "../../src/machines/generated/6502/apple2.js";
import { Apple2Video } from "../../src/components/devices/generated/apple2-video.js";
import { Ram } from "../../src/components/memory/ram.js";
import { apple2HiresPixel, watchApple2HiresPixel, apple2LoresPixel, apple2ScreenCell, apple2RasterTarget, createApple2ScreenWrites, watchApple2LoresPixel } from "../../site/interactive/apple2-screen-inspection.js";
import { apple2RasterFrame } from "../../site/interactive/apple2-raster.js";
import { compareApple2Screens } from "../../site/interactive/apple2-state-comparison.js";
import { createApple2Session } from "../../site/interactive/apple2-session.js";
import { pixelColour } from "../../site/interactive/screen-comparison.js";
import { createApple2ChangeLog } from "../../site/interactive/apple2-change-log.js";
import { apple2DebugLocation } from "../../site/interactive/apple2-debugger.js";
import { addMemoryWatch } from "../../site/interactive/apple2-watches.js";

// Row starts from the hardware's interleaved display layout, independent of the generated view.
const rows = [0x400, 0x480, 0x500, 0x580, 0x600, 0x680, 0x700, 0x780,
  0x428, 0x4a8, 0x528, 0x5a8, 0x628, 0x6a8, 0x728, 0x7a8,
  0x450, 0x4d0, 0x550, 0x5d0, 0x650, 0x6d0, 0x750, 0x7d0];

test("saved screen comparison honours flash, mixed rows, and the monitor palette on each page", () => {
  const session = createApple2Session(), { ram, video } = session.machine;
  video.write(0, 0); video.write(3, 0); // Mixed LORES.
  ram.write(0x481, 0x10); ram.write(0x881, 0x20);
  const saved = session.snapshot();
  video.write(5, 0); const current = session.snapshot();
  const dot = 12 * 280 + 7;
  const colour = compareApple2Screens(saved, current, false, false, false);
  assert.equal(colour.changed.length, 28);
  assert.deepEqual([pixelColour(colour.before, dot), pixelColour(colour.after, dot)], [0xd00030, 0x000080]);
  assert.deepEqual(compareApple2Screens(saved, current, false, false, true).changed, []);
  assert.deepEqual(apple2RasterTarget(video, 13, 15), { x: 13, y: 15, label: "pixel (1,3)" });
  ram.write(video.textAddress(20, 2), 0x41);
  const blinking = session.snapshot();
  assert.equal(compareApple2Screens(blinking, blinking, true, false, false).changed.length, 7 * 8);
  assert.deepEqual(apple2RasterTarget(video, 14, 167), { x: 14, y: 167, label: "cell (2,20)" });
  video.write(7, 0); assert.deepEqual(apple2RasterTarget(video, 7, 12), { x: 7, y: 12, label: "pixel (7,12)" });
});

test("HIRES pixel stops follow the rendered pair across $2000/$2001 or just the selected monochrome dot", () => {
  const { ram, video } = createApple2Session().machine;
  video.write(0, 0); video.write(7, 0);
  ram.write(0x2000, 0x40);
  const read = (x: number, mono: boolean) => apple2HiresPixel(ram, video, x, 0, mono)!;
  const colour = watchApple2HiresPixel(ram, video, 6, 0, false), mono = watchApple2HiresPixel(ram, video, 6, 0, true);
  assert.deepEqual(read(6, false).selected, { x: 6, address: 0x2000, bit: 6, byte: 0x40 });
  assert.deepEqual(read(6, false).partner, { x: 7, address: 0x2001, bit: 0, byte: 0 });
  assert.equal(read(6, true).partner, undefined);
  const rgb = (x: number, m: boolean) => pixelColour(apple2RasterFrame(ram, video, false, m), x);
  for (const [first, second, expected] of [
    [0x40, 0x80, 0xff44fd], [0xc0, 0x80, 0x14cffd], [0xc0, 0x81, 0xffffff], [0x80, 0x81, 0xff6a3c], [0, 1, 0x14f53c],
  ] as const) {
    const before = read(6, false).rgb, lit = read(6, true).rgb;
    ram.write(0x2000, first); ram.write(0x2001, second);
    const colourHit = colour(), monoHit = mono();
    assert.equal(colourHit?.before.rgb, before === expected ? undefined : before);
    assert.equal(colourHit?.after?.rgb, before === expected ? undefined : expected);
    const green = first & 0x40 ? 0x00c800 : 0;
    assert.equal(monoHit?.after?.rgb, lit === green ? undefined : green);
    for (const x of [6, 7]) {
      assert.equal(read(x, false).rgb, expected); assert.equal(rgb(x, false), expected);
      assert.equal(read(x, true).rgb, rgb(x, true));
    }
  }
  video.write(5, 0);
  assert.equal(colour()?.after?.selected.address, 0x4000); assert.equal(mono(), undefined);
  video.write(1, 0); const left = colour(); assert.ok(left); assert.equal(left.after, undefined);
});

test("HIRES inspection matches the raster throughout a mixed page and yields text rows to the cell inspector", () => {
  const { ram, video } = createApple2Session().machine;
  video.write(0, 0); video.write(3, 0); video.write(5, 0); video.write(7, 0);
  for (let i = 0; i < 0x2000; i++) ram.write(0x4000 + i, (i * 73 + (i >> 6)) & 0xff);
  for (const mono of [false, true]) {
    const frame = apple2RasterFrame(ram, video, false, mono);
    for (const y of [0, 7, 8, 63, 64, 159]) for (let x = 0; x < 280; x++) {
      assert.equal(apple2HiresPixel(ram, video, x, y, mono)!.rgb, pixelColour(frame, 280 * y + x));
    }
    assert.equal(apple2HiresPixel(ram, video, 0, 160, mono), undefined);
    assert.equal(apple2HiresPixel(ram, video, 280, 0, mono), undefined);
  }
});

test("the one-shot LORES stop ignores the other nibble and equivalent monochrome colours, and follows page switches", () => {
  const { ram, video } = createApple2Session().machine;
  video.write(0, 0); ram.write(0x481, 0x10);
  const changed = watchApple2LoresPixel(ram, video, 1, 3, true);
  ram.write(0x481, 0x1f); assert.equal(changed(1), undefined);
  ram.write(0x481, 0x2f); assert.equal(changed(2), undefined);
  video.write(5, 0); assert.match(changed(3)!, /\$0481 = \$2F → \$0881 = \$00/);
  video.write(1, 0); assert.match(changed(4)!, /left low-resolution graphics/);
});

test("screen inspection follows all text cells on both physical pages and decodes every character byte", () => {
  const ram = new Ram(0xc000), video = new Apple2Video();
  for (const page of [1, 2]) {
    video.write(page === 1 ? 4 : 5, 0);
    rows.forEach((start, row) => {
      for (let column = 0; column < 40; column++) {
        const address = start + column + (page - 1) * 0x400;
        const byte = (row * 40 + column) & 0xff; ram.write(address, byte);
        const cell = apple2ScreenCell(ram, video, row, column)!;
        assert.equal(cell.address, address); assert.equal(cell.page, page); assert.equal(cell.byte, byte);
        assert.equal(cell.attribute, byte < 64 ? "inverse" : byte < 128 ? "flashing" : "normal");
        assert.equal(cell.character, String.fromCharCode((byte & 63) < 32 ? (byte & 63) + 64 : byte & 63));
      }
    });
  }
});

test("graphics rows and invalid coordinates never read RAM or masquerade as text cells", () => {
  const video = new Apple2Video(), unreadable = { read() { throw new Error("Must not read"); } };
  for (const [row, column] of [[-1, 0], [24, 0], [0, -1], [0, 40], [NaN, 0], [0, 1.5]]) {
    assert.equal(apple2ScreenCell(unreadable, video, row!, column!), undefined);
  }
  for (const hires of [false, true]) {
    video.write(0, 0); video.write(hires ? 7 : 6, 0);
    for (let row = 0; row < 24; row++) assert.equal(apple2ScreenCell(unreadable, video, row, 0), undefined);
    video.write(3, 0);
    for (let row = 0; row < 20; row++) assert.equal(apple2ScreenCell(unreadable, video, row, 0), undefined);
    for (let row = 20; row < 24; row++) assert.equal(apple2ScreenCell({ read: () => 0xc1 }, video, row, 0)!.character, "A");
    video.write(2, 0);
  }
});

test("last screen writers include unchanged and RMW stores, retain both pages, and outlive log recording and clearing", () => {
  const machine = create6502Apple2({ firmware: null });
  machine.cpu = new Cpu6502(machine.memory, { ...machine.cpu.snapshot(), pc: 0x200 });
  const bytes = [0xa9, 0xc1, 0x8d, 0, 4, 0x8d, 0, 8, 0x8d, 0, 4, 0xee, 0, 4, 0x02];
  bytes.forEach((byte, index) => machine.ram.write(0x200 + index, byte));
  const log = createApple2ChangeLog(machine, 1), screen = createApple2ScreenWrites();
  const step = () => {
    const caller = apple2DebugLocation(machine), record = log.capture(() => machine.cpu.step());
    screen.observe(record, caller, log.memoryWrites(record)); return record;
  };
  step(); step(); step(); log.recording = false; log.clear();
  const unchanged = step();
  assert.deepEqual(log.memoryChanges(unchanged), []);
  assert.deepEqual(screen.at(0x400), { sequence: 4, caller: { address: 0x208, space: "ram" }, bytes: [0x8d, 0, 4], before: 0xc1, after: 0xc1 });
  const modified = step();
  assert.deepEqual(log.memoryWrites(modified).map(({ before, after }) => [before, after]), [[0xc1, 0xc1], [0xc1, 0xc2]]);
  assert.equal(log.memoryChanges(modified).length, 1);
  assert.equal(screen.at(0x400)!.caller.address, 0x20b); assert.equal(screen.at(0x400)!.after, 0xc2);
  assert.equal(screen.at(0x800)!.caller.address, 0x205); assert.deepEqual(log.entries(), []);
  machine.ram.write(0x20b, 0xea);
  assert.deepEqual(screen.at(0x400)!.bytes, [0xee, 0, 4], "Captured instruction, even if current code changes");
  step(); assert.equal(screen.at(0x400)!.sequence, 5, "Unsupported instruction cannot replace provenance");
  assert.deepEqual(log.memoryWrites(undefined), []);
  screen.reset(); assert.equal(screen.at(0x400), undefined); assert.equal(screen.at(0x800), undefined);
  log.dispose();
});

test("low-resolution inspection follows the displayed page and each pixel keeps the store that changed its own bits", () => {
  const machine = create6502Apple2({ firmware: null }), { video, ram } = machine, history = createApple2ScreenWrites();
  ram.write(0, 0xea);
  const record = machine.cpu.step(), caller = { address: 0, space: "ram" };
  video.write(0, 0); video.write(2, 0);
  for (const page of [1, 2]) {
    video.write(page === 1 ? 4 : 5, 0);
    for (let y = 0; y < 48; y++) {
      const address = rows[y >> 1]! + 39 + (page - 1) * 0x400;
      ram.write(address, 0xa3);
      assert.deepEqual(apple2LoresPixel(ram, video, 39, y), { x: 39, y, page, address, byte: 0xa3, colour: y & 1 ? 10 : 3 });
    }
  }
  video.write(3, 0); assert.equal(apple2LoresPixel(ram, video, 0, 40), undefined);
  video.write(7, 0); assert.equal(apple2LoresPixel(ram, video, 0, 39), undefined);
  let before = 0;
  for (const after of [0x10, 0x13, 0x13]) {
    history.observe(record, caller, [{ region: "ram", address: 0x481, before, after }]);
    before = after;
  }
  assert.equal(history.colourChange(0x481, 3)?.sequence, 1);
  assert.equal(history.colourChange(0x481, 2)?.sequence, 2);
  assert.equal(history.at(0x481)?.sequence, 3);
  history.reset();
  assert.equal(history.colourChange(0x481, 3), undefined);
});

test("screen write history ignores other RAM and incomplete instructions, and reset restarts numbering", () => {
  const machine = create6502Apple2({ firmware: null });
  machine.cpu = new Cpu6502(machine.memory, { ...machine.cpu.snapshot(), pc: 0x200 });
  machine.ram.write(0x200, 0xea);
  const record = machine.cpu.step(), screen = createApple2ScreenWrites(), caller = { address: 0x200, space: "ram" };
  const writes = [0x3ff, 0x400, 0xbff, 0xc00].map(address => ({ region: "ram" as const, address, before: 0, after: 1 }));
  screen.observe(record, caller, [...writes, { region: "bank1", address: 0x500, before: 0, after: 1 }]);
  assert.equal(screen.at(0x3ff), undefined); assert.equal(screen.at(0xc00), undefined); assert.equal(screen.at(0x500), undefined);
  assert.equal(screen.at(0xbff)!.after, 1);
  screen.observe({ ...record, outcome: "unsupported", reason: "opcode" }, caller, [{ region: "ram", address: 0x400, before: 1, after: 2 }]);
  assert.equal(screen.at(0x400)!.after, 1);
  caller.space = "rom"; assert.equal(screen.at(0x400)!.caller.space, "ram");
  screen.reset(); screen.observe(record, caller, writes); assert.equal(screen.at(0x400)!.sequence, 1);
});

test("adding a screen write watch enables W idempotently without losing a label or existing stop modes", () => {
  const original = [{ address: 0x400, label: "Selected cell", stop: ["read", "change"] as const }];
  const once = addMemoryWatch(original, "0400", original[0]!.label, "write");
  assert.deepEqual(once, [{ address: 0x400, label: "Selected cell", stop: ["read", "change", "write"] }]);
  assert.deepEqual(addMemoryWatch(once, "0400", "Selected cell", "write"), once);
  assert.deepEqual(original[0]!.stop, ["read", "change"]);
});
