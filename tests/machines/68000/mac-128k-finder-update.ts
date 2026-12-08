import assert from "node:assert/strict";
import { watchMacPixel } from "../../../site/interactive/mac128k-pixel.js";
import { inspectMacRegions } from "../../../site/interactive/mac128k-regions.js";
import { compareMacScreens } from "../../../site/interactive/mac128k-screen-comparison.js";
import { Mac128kSession, type MacCheckpoint } from "../../../site/interactive/mac128k-session.js";
import { pixelColour } from "../../../site/interactive/screen-comparison.js";
import { advance, click, reach } from "./mac-128k-lab.js";
import { macSession } from "./mac-128k-session.js";

const disk = 0x19d08;

export function verifyDiskWindowUpdate(lab: Mac128kSession) {
  advance(lab, 200_000);
  const beforeClose = lab.capture();
  lab.restore(beforeClose);
  const board = lab.board!, { bytes, word, long } = macSession(board);
  const update = () => inspectMacRegions(board, disk, { x: 46, y: 95 }).rows.find(row => row.name === "Update")!;
  const dots = (shape: string) => [95, 50].map(y =>
    inspectMacRegions(board, disk, { x: 46, y }).rows.find(row => row.name === shape)?.inside);
  const reachDisk = (pc: number) => reach(lab, pc, 5_000_000, cpu => cpu.a4 === disk);
  assert.deepEqual(dots("Visible"), [false, true], "System Folder covers the first dot");
  assert.deepEqual(update().bounds, [0, 0, 0, 0]);

  click(lab, 16, 72);
  const press = reach(lab, 0x6570, 1_000_000, cpu => word(cpu.a6 - 16) === 1);
  const event = press.a6 - 16;
  assert.equal(event, 0x19b66);
  assert.equal(board.ram.read(press.a7), 1);
  assert.deepEqual([word(event), long(event + 2), word(event + 10), word(event + 12), word(event + 14)], [1, 0, 72, 16, 0]);
  assert.ok(long(event + 6) > 0 && long(event + 6) <= long(0x16a), "press time in guest ticks");
  const delivered = bytes(event, 16);
  assert.deepEqual(lab.events.last, { address: event, returnPc: 0x6570, kind: 1, message: 0,
    ticks: long(event + 6), x: 16, y: 72, modifiers: 0 });

  // Follow each change to the region while Finder is still servicing that mouseDown.
  // An incomplete complex region has no membership until QuickDraw finishes copying it.
  const field = disk + 122, handle = long(field), data = long(handle) & 0xffffff;
  assert.equal(data, 0x10e14);
  let regionChanged = false, firstWriter: number | undefined, emptyResult: number | undefined, dispatched = false;
  const stop = board.ram.observeWrites(({ address, before, after }) => {
    if (before === after) return;
    if ((address >= data && address < data + 44) || (address >= handle && address < handle + 4)
      || (address >= field && address < field + 4)) regionChanged = true;
  });
  try {
    for (let i = 0; i < 1_000_000; i++) {
      const { before, after } = lab.step();
      assert.notEqual(after.pc, 0x6570, "a second event-loop return before the direct repaint");
      if (regionChanged && firstWriter === undefined && update().inside) {
        firstWriter = before.pc;
        assert.deepEqual([before.pc, before.a1, after.a1, long(before.a1)], [0x408f82, data + 40, data + 44, 0x7fff7fff]);
        assert.deepEqual(update().bounds, [63, 9, 181, 422]);
        assert.deepEqual(dots("Update"), [true, false]);
      }
      regionChanged = false;
      if (before.pc === 0xc21c && before.a3 === disk) {
        assert.equal(word(before.pc), 0xa8e2); // _EmptyRgn on the disk window’s Update handle.
        assert.equal(long(before.a7), handle);
      }
      if (before.pc === 0xc21e && before.a3 === disk) emptyResult = board.ram.read(before.a7);
      if (before.pc === 0xc224 && before.a3 === disk) {
        assert.equal(emptyResult, 0, "_EmptyRgn returned false for System Disk");
        assert.equal(firstWriter, 0x408f82);
        assert.equal(long(before.a7), disk);
        assert.deepEqual([after.pc, long(after.a7)], [0x8018, 0xc228]);
        dispatched = true;
      }
      if (after.pc === 0xdc6a && after.a4 === disk) break;
    }
  } finally { stop(); }

  assert.ok(dispatched);
  assert.deepEqual(bytes(event, 16), delivered);
  const begin = board.cpu.snapshot();
  assert.equal(begin.pc, 0xdc6a);
  assert.deepEqual([word(begin.pc), long(begin.a7), long(begin.a7 + 4)], [0xad22, 0x805c, disk]);
  assert.deepEqual(dots("Update"), [true, false]);
  assert.deepEqual(dots("Visible"), [true, true]);
  const beforeRepaint = lab.capture();
  reachDisk(0x805c);
  assert.deepEqual(dots("Update"), [false, false]);
  assert.deepEqual(dots("Visible"), [true, false]);
  const end = reachDisk(0xdc6c);
  assert.deepEqual([word(end.pc), long(end.a7), long(end.a7 + 4)], [0xad23, 0x8100, disk]);
  assert.deepEqual(dots("Visible"), [true, false]);
  reachDisk(0x8100);
  assert.deepEqual(dots("Visible"), [true, true]);
  verifyRepaintPixels(lab, beforeRepaint);
  // The ROM consumed the matching release through its own inline _GetNextEvent.
  const release = lab.events.last;
  assert.deepEqual([release?.returnPc, release?.kind, release?.x, release?.y], [0x40b75a, 2, 16, 72]);
  const idle = reach(lab, 0x6570);
  assert.deepEqual([board.ram.read(idle.a7), word(idle.a6 - 16)], [0, 0], "the next poll after repaint returns a null event");
  assert.equal(lab.events.last, release);
}

function verifyRepaintPixels(lab: Mac128kSession, saved: MacCheckpoint) {
  const { before, after, changed } = compareMacScreens(saved.hardware, lab.board!);
  const replay = new Mac128kSession();
  replay.rom = lab.rom!;
  replay.restore(saved);
  const board = replay.board!, width = before.width;
  assert.equal(changed.length, 1819);
  for (const dot of changed) {
    const point = { x: dot % width, y: Math.floor(dot / width) };
    const update = inspectMacRegions(board, disk, point).rows.find(row => row.name === "Update");
    assert.equal(update?.inside, true, `changed dot (${point.x},${point.y}) outside the saved Update region`);
    assert.deepEqual([pixelColour(before, dot), pixelColour(after, dot)], [0xffffff, 0]);
  }
  assert.ok(changed.includes(95 * width + 46));
  assert.equal(pixelColour(before, 50 * width + 46), 0);
  assert.ok(!changed.includes(50 * width + 46));

  const icon = watchMacPixel(board, 46, 95);
  assert.equal(board.ram.read(0x1bec5), 0, "the selected byte at _BeginUpdate");
  const base = board.via.screenBase(), size = width * before.height / 8;
  const changedDuring = new Set<number>();
  const stop = board.ram.observeWrites(({ address, before, after }) => {
    if (address < base || address >= base + size || before === after) return;
    for (let x = 0; x < 8; x++) {
      if ((before ^ after) & (0x80 >> x)) changedDuring.add((address - base) * 8 + x);
    }
  });
  let hits = 0;
  for (let i = 0; i < 1_000_000; i++) {
    const record = replay.step(), change = icon.observe();
    assert.equal(board.via.screenBase(), base);
    if (change) {
      hits++;
      assert.deepEqual(record.instruction, { address: 0x407c10, bytes: [0xb1, 0x95] }); // EOR.L D0,(A5)
      assert.deepEqual([record.before.d0, record.before.a5], [0x0007ffff, 0x1bec2]);
      assert.deepEqual(change.before, { address: 0x1bec5, bit: 1, byte: 0x11, colour: "white" });
      assert.deepEqual(change.after, { address: 0x1bec5, bit: 1, byte: 0xee, colour: "black" });
      assert.ok(record.accesses.some(a => a.kind === "write" && a.address === 0x1bec5 && a.value === 0xee));
    }
    if (record.after.pc === 0x8100 && record.after.a4 === disk) break;
  }
  stop();
  assert.equal(board.cpu.snapshot().pc, 0x8100, "Finder finished the System Disk repaint on replay");
  assert.equal(hits, 1);
  assert.equal(changedDuring.size, 2317);
  assert.ok(changed.every(dot => changedDuring.has(dot)));
  assert.ok(changedDuring.has(95 * width + 47) && !changed.includes(95 * width + 47), "the neighbouring bit changed back");
  assert.ok(!changedDuring.has(50 * width + 46), "the already-visible dot stayed black throughout");
}
