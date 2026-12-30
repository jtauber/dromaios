import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { publishedFile } from "../../../site/interactive/mac128k-file-creations.js";
import { queueMacButton } from "../../../site/interactive/mac128k-pointer.js";
import { watchMacPixel } from "../../../site/interactive/mac128k-pixel.js";
import { compareMacScreens } from "../../../site/interactive/mac128k-screen-comparison.js";
import { createMacMemoryWatches, type MacWatchMode } from "../../../site/interactive/mac128k-memory-watches.js";
import { accessStopHistoryActions } from "../../../site/interactive/mapped-access-stops.js";
import { advance, bootToFinder, click, drag, reach, typeMacKeys } from "./mac-128k-lab.js";
import { verifyIllustratedMemo } from "./mac-128k-clipboard.js";
import { verifySecondSave } from "./mac-128k-file-changes.js";
import { verifyMemoReplacement } from "./mac-128k-replacement.js";
import { verifyMacPaintTitle } from "./mac-128k-heap.js";
import { nameAt, readFork } from "./mac-128k-mfs.js";
import { inspectMfs } from "../../../site/interactive/mfs.js";
import { macSession, originalFirmware, sha256, systemMedia } from "./mac-128k-session.js";

const diskPath = process.env.MAC128_MACPAINT_DISK;
const width = 416, height = 240;

function paperOnScreen(lab: Mac128kSession) {
  lab.pointer.target = { x: 72, y: 24 }; // Park the software cursor outside the paper.
  advance(lab, 600_000);
  const frame = renderMac128kScreen(lab.board!);
  return Buffer.concat(Array.from({ length: height }, (_, y) => {
    const start = (48 + y) * 512 + 80;
    return frame.subarray(start, start + width);
  }));
}

function frontWindowTitle(lab: Mac128kSession) {
  const { long, pascalString } = macSession(lab.board!);
  const window = long(0x9d6), titleHandle = long(window + 134);
  return pascalString(long(titleHandle));
}

function traceRow184(lab: Mac128kSession) {
  const { bytes, word, long } = macSession(lab.board!);
  const pack = reach(lab, 0x409d5c, 5_000_000, cpu => cpu.a1 === 0x12f9a);
  const pageRow = Buffer.alloc(72);
  pageRow.set([0xff, 0xff, 0x80], 18);
  assert.equal(pack.a0, 0x1296a);
  assert.deepEqual(bytes(pack.a0, 72), pageRow);

  reach(lab, 0x6202); // MacPaint resumes after PackBits.
  const packedRow = bytes(pack.a1, 8);
  assert.deepEqual(packedRow, Buffer.from("ef0002ffff80ce00", "hex"));

  const write = reach(lab, 0xad16);
  const pb = write.a0, buffer = long(pb + 32);
  assert.equal(pb, 0x11d46);
  assert.equal(buffer, 0x12c2a);
  assert.equal(long(pb + 36), 2048); // ioReqCount
  assert.equal(word(pb + 44), 1); // fsFromStart
  assert.equal(long(pb + 46), 0);
  assert.equal(buffer + 0x370, pack.a1);
  const submitted = bytes(buffer + 0x370, 8);
  assert.deepEqual(submitted, packedRow);
  // The driver starts at 718. Interrupt the second sector with only part of its field shifted out.
  reach(lab, 0x4023e6, 500_000, () => long(0x3d2) === 0x59c00 && long(0x3cc) === 512);
  advance(lab, 1500);
  const halfway = lab.capture();
  assert.ok(halfway.hardware.iwm.shifted!.length > 0 && halfway.hardware.iwm.shifted!.length < 717);
  const replay = new Mac128kSession(lab.catalogue);
  replay.rom = lab.rom;
  replay.diskIO.fileStops.set(lab.diskIO.fileStops.values());
  replay.restore(JSON.parse(JSON.stringify(halfway)));
  for (const session of [lab, replay]) {
    const disk = session.disk!.medium;
    reach(session, 0x402504);
    assert.deepEqual(disk.snapshot().slice(0x59f70, 0x59f78), Array(8).fill(0));
    assert.equal(session.diskIO.creations.latest!.sample, undefined);
    session.step();
    const trace = session.diskIO.creations.hit!;
    assert.deepEqual(trace.events.at(-1), { stage: "Sector", pc: 0x402504 });
    assert.deepEqual(trace.allocation, { map: 0x1434, blocks: [353, 354], length: 2048 });
    assert.deepEqual(trace.sample, { source: 0x12f9a, image: 0x59f70, bytes: [...submitted] });
    assert.deepEqual(disk.snapshot().slice(0x59f70, 0x59f78), [...submitted]);
    assert.deepEqual(publishedFile(trace, disk), { directory: 0xb34, length: 0, verified: false });
    assert.equal(session.diskIO.pending[0]!.requested, 2048);
    reach(session, 0xad18);
    assert.equal(session.diskIO.creations.hit!.events.at(-1)!.stage, "_Write");
    const transfer = session.diskIO.files.completed!;
    assert.equal(transfer.provisional, true);
    assert.deepEqual(transfer.ranges.map(r => r.sector), [718, 719, 720, 721]);
    for (const [index, range] of transfer.ranges.entries()) {
      assert.equal(range.address, buffer + index * 512);
      assert.equal(range.path, "Sector written");
    }
  }
  assert.deepEqual(replay.capture(), lab.capture());
  assert.equal(word(pb + 16), 0); // ioResult
  assert.equal(long(pb + 40), 2048); // ioActCount
  return { submitted, replay };
}

function savePencilTest(lab: Mac128kSession) {
  const disk = lab.disk!.medium, volume = inspectMfs(disk.snapshot());
  assert.ok(!volume.files.some(file => file.name === "Pencil Test"));
  const watch = { direction: "create", drive: "internal", volume: volume.name, created: volume.created,
    name: "Pencil Test", fork: "data", offset: 0x370, enabled: true } as const;
  lab.diskIO.fileStops.set([watch, { ...watch, name: "Pencil" }, { ...watch, drive: "external" },
    { ...watch, created: 1 }, { ...watch, offset: 0, enabled: false }]);
  drag(lab, 52, 9, 62, 75); // File → Save.
  advance(lab, 1_200_000);
  // M0110 switch codes for “P”, “encil ”, “T”, “est”.
  typeMacKeys(lab, [[true, [0x47]], [false, [0x1d, 0x5b, 0x11, 0x45, 0x4b, 0x63]],
    [true, [0x23]], [false, [0x1d, 0x03, 0x23]]]);
  click(lab, 171, 184); // Save button.
  const { long, pascalString } = macSession(lab.board!);
  const create = reach(lab, 0xac2e);
  assert.equal(pascalString(long(create.a0 + 18) & 0xffffff), "Pencil Test"); // _Create parameter block.
  reach(lab, 0xac30);
  const created = lab.diskIO.creations.hit!;
  assert.equal(created.number, 16);
  assert.equal(created.cachedEntry, 0x1360);
  assert.equal(publishedFile(created, disk), undefined);
  reach(lab, 0xac8c);
  assert.equal(lab.diskIO.creations.hit!.reference, 152);
  assert.equal(created.record, 0x10e2);
  assert.deepEqual(created.allocation!.blocks, []);
  const { submitted, replay } = traceRow184(lab);
  for (const session of [lab, replay]) {
    reach(session, 0xacd4);
    assert.equal(session.diskIO.creations.hit!.events.at(-1)!.stage, "_SetEOF");
    reach(session, 0xa1d2);
    const trace = session.diskIO.creations.hit!;
    assert.equal(trace.events.at(-1)!.stage, "_FlushVol");
    assert.deepEqual(publishedFile(trace, session.disk!.medium), { directory: 0xb34, length: 2048, verified: true });
    reach(session, 0xacb2);
    assert.deepEqual(session.diskIO.creations.hit!.events.map(event => [event.stage, event.pc]), [
      ["_Create", 0xac2e], ["_Open", 0xac8a], ["Sector", 0x402504], ["_Write", 0xad16],
      ["_SetEOF", 0xacd2], ["_FlushVol", 0xa1d0], ["_Close", 0xacb0],
    ]);
    assert.equal(macSession(session.board!).long(trace.record!), 0);
    reach(session, 0xaf4a, 10_000_000);
    assert.equal(frontWindowTitle(session), "Pencil Test");
    drag(session, 52, 9, 62, 155); // File → Quit releases MacPaint's scratch files.
    reach(session, 0x6570, 15_000_000);
    assert.deepEqual(publishedFile(trace, session.disk!.medium), { directory: 0xac0, length: 2048, verified: true });
  }
  assert.deepEqual(replay.board!.iwm.exportImage(), lab.board!.iwm.exportImage());
  assert.equal(pascalString(0x910), "Finder");
  return { image: Buffer.from(replay.board!.iwm.exportImage()), submitted };
}

/** Unpack each 576-pixel row independently, as specified by Apple's Technical Note PT24. */
function readPencilTestFork(image: Buffer, submitted: Buffer) {
  const entry = 0xac0; // Active entry in directory sector 5 after MacPaint quits.
  assert.equal(image[entry]! & 0x80, 0x80);
  assert.equal(nameAt(image, entry), "Pencil Test");
  assert.equal(image.toString("ascii", entry + 2, entry + 10), "PNTGMPNT");
  const { blocks, bytes } = readFork(image, entry, "data");
  assert.deepEqual(blocks, [353, 354]);
  assert.equal(bytes.length, 2048);
  assert.deepEqual(bytes.subarray(0x370, 0x378), submitted, "MFS fork bytes match the row passed to _Write");
  const volume = inspectMfs(image), file = volume.files.find(file => file.name === "Pencil Test")!;
  const located = volume.locate(file.data, 0x370, 8);
  assert.deepEqual(located.blocks, blocks);
  assert.deepEqual(located.spans, [{ forkOffset: 0x370, block: 353, sector: 719, sectorOffset: 0x170,
    imageOffset: 0x59f70, bytes: Uint8Array.from(submitted) }]);
  assert.equal(bytes.readUInt32BE(0), 2); // Pattern header version.
  let input = 512;
  for (let y = 0; y < 720; y++) {
    const row = Buffer.alloc(72);
    let output = 0;
    while (output < row.length) {
      const control = bytes.readInt8(input++);
      if (control === -128) continue;
      const count = control < 0 ? 1 - control : 1 + control;
      assert.ok(output + count <= row.length, `PackBits crosses the end of row ${y}`);
      if (control < 0) row.fill(bytes.readUInt8(input++), output, output + count);
      else {
        assert.equal(bytes.copy(row, output, input, input + count), count);
        input += count;
      }
      output += count;
    }
    const expected = Buffer.alloc(72);
    if (y === 184) expected.set([0xff, 0xff, 0x80], 18); // Page x = 144 through 160.
    assert.deepEqual(row, expected, `page row ${y}`);
  }
  assert.equal(input, 1958); // The last 90 bytes of the data fork follow the packed picture.
  return bytes;
}

function traceReopenedRow(lab: Mac128kSession, fork: Buffer) {
  const { bytes, word, long } = macSession(lab.board!);
  const header = reach(lab, 0xad1a, 20_000_000); // _Read
  assert.equal(long(header.a0 + 46), 0);
  assert.equal(long(header.a0 + 36), 512);

  const read = reach(lab, 0xad1a);
  const pb = read.a0, start = long(pb + 46), buffer = long(pb + 32) & 0xffffff;
  assert.equal(word(pb + 44), 1); // fsFromStart
  assert.equal(start, 0x200);
  assert.equal(buffer, 0xdc30);
  assert.equal(long(pb + 36), 12_800);
  const caller = reach(lab, 0x5f4c);
  assert.equal(caller.a3 & 0xffffff, buffer);
  assert.equal(word(caller.a7), 0xffd9); // eofErr from this short read.
  const delivered = long(pb + 40);
  assert.equal(delivered, 1536);
  assert.deepEqual(bytes(buffer, delivered), fork.subarray(start));

  const row = buffer + 0x370 - start;
  assert.equal(row, 0xdda0);
  assert.deepEqual(bytes(row, 8), fork.subarray(0x370, 0x378));
  const unpack = reach(lab, 0x409e00, 1_000_000, cpu => (cpu.a0 & 0xffffff) === row);
  assert.equal(unpack.a1, 0x12a62);
  const done = reach(lab, 0x409e14);
  assert.equal(done.a0 & 0xffffff, row + 8);
  assert.equal(done.a1, unpack.a1 + 72);
  const decoded = Buffer.alloc(72);
  decoded.set([0xff, 0xff, 0x80], 18);
  assert.deepEqual(bytes(unpack.a1, 72), decoded);
}

test("Finder launches MacPaint and a pencil drag changes exactly 17 pixels on the page and screen", {
  skip: !(process.env.MAC128_ROM && diskPath) && "Set MAC128_ROM and MAC128_MACPAINT_DISK to the original ROM and Write/Paint image.",
}, async t => {
  const image = readFileSync(diskPath!);
  assert.equal(sha256(image), "3e84410645da6251d2a96f1f76bc170b40015a95cbd277f84b5f62393ad400c0");
  assert.equal(nameAt(image, 0x8ae), "MacPaint");
  assert.equal(image.toString("ascii", 0x8b0, 0x8b8), "APPLMPNT");
  const lab = bootToFinder(await originalFirmware(), "write-paint.img", image, { writable: true });
  const board = lab.board!;
  const { bytes, word, long, pascalString } = macSession(board);
  assert.equal(pascalString(0x910), "Finder"); // CurApName
  advance(lab, 400_000);
  click(lab, 471, 45, 2); // Open Write/Paint.
  advance(lab, 2_000_000);
  click(lab, 109, 87, 2); // Open its MacPaint application.
  verifyMacPaintTitle(lab, image);
  reach(lab, 0xaf4a, 25_000_000); // MacPaint calls GetNextEvent after setting up the document.
  assert.equal(pascalString(0x910), "MacPaint");
  assert.equal(word(0xaf4a), 0xad70);
  click(lab, 54, 105); // Pencil, right of the paintbrush.
  advance(lab, 600_000);

  const bitmap = 0x16af6; // QuickDraw BitMap for the visible part of the page on this boot.
  const base = long(bitmap), stride = word(bitmap + 4);
  assert.deepEqual([stride, ...[6, 8, 10, 12].map(offset => word(bitmap + offset))],
    [52, 120, 80, 360, 496], "rowBytes and page bounds (top, left, bottom, right)");
  const expectedScreen = Buffer.alloc(width * height, 255);
  const expectedBits = Buffer.alloc(stride * height);
  assert.deepEqual(paperOnScreen(lab), expectedScreen);
  assert.deepEqual(bytes(base, expectedBits.length), expectedBits);
  const blank = lab.capture();

  drag(lab, 144, 112, 160, 112);
  expectedScreen.fill(0, 64 * width + 64, 64 * width + 81);
  assert.deepEqual(paperOnScreen(lab), expectedScreen, "inclusive pencil endpoints and every surrounding pixel");
  const comparison = compareMacScreens(blank.hardware, board);
  assert.deepEqual(comparison.changed, Array.from({ length: 17 }, (_, i) => 112 * 512 + 144 + i));
  expectedBits.set([0xff, 0xff, 0x80], 64 * stride + 8);
  assert.deepEqual(bytes(base, expectedBits.length), expectedBits, "the same stroke in MacPaint's working bitmap");

  await t.test("a blank-canvas replay traces QuickDraw's bit through D2 into the visible pixel", () => {
    const replay = new Mac128kSession();
    replay.rom = lab.rom!;
    replay.powerOn();
    const watches = createMacMemoryWatches(() => replay.board!);
    const source = base + 64 * stride + 8;
    assert.equal(source, 0x1473e);
    watches.toggle("write", source);
    replay.restore(blank);
    const dot = comparison.changed[0]!, { width } = comparison.after;
    const pixel = watchMacPixel(replay.board!, dot % width, Math.floor(dot / width));
    queueMacButton(replay.pointer, { x: 144, y: 112 }, true);
    function runToWatch(mode: MacWatchMode) {
      for (let i = 0; i < 400_000; i++) {
        const boundary = watches.capture(onRead => replay.step(onRead));
        assert.equal(pixel.observe(), undefined, "the selected pixel stays white until the screen store");
        if (boundary[mode]) return boundary;
      }
      assert.fail(`The pencil press did not reach the ${mode} watch`);
    }

    const writer = runToWatch("write");
    assert.deepEqual(writer.write, { kind: "write", address: source, before: 0, value: 0x80 });
    assert.deepEqual(writer.record.instruction, { address: 0x406daa, bytes: [0x8d, 0x54] }); // OR.W D6,(A4)
    assert.equal(writer.record.before.a4, source);
    assert.equal(writer.record.before.d6 & 0xffff, 0x8000);

    watches.toggle("read", source);
    const reader = runToWatch("read");
    assert.deepEqual(reader.read, { kind: "read", address: source, busAddress: source, value: 0x80 });
    assert.deepEqual(reader.record.instruction, { address: 0xa9e0, bytes: [0x4c, 0xd0, 0x7c, 0xff] });
    assert.equal(reader.record.before.a0 + 8, source);
    const loaded: number[] = [];
    for (const access of reader.record.accesses) {
      if (access.kind === "read" && access.address >= source && access.address < source + 4) loaded.push(access.value);
    }
    assert.deepEqual(loaded, [0x80, 0, 0, 0]);
    assert.equal(reader.record.after.d2, 0x80000000);
    assert.equal(reader.record.after.pc, 0xa9e4);
    assert.equal(replay.board!.ram.read(0x1c312), 0);

    const store = replay.step();
    assert.deepEqual(store.instruction, { address: 0xa9e4, bytes: [0x48, 0xd1, 0x7c, 0xff] });
    assert.equal(store.before.a1 + 8, 0x1c312);
    assert.ok(store.accesses.some(a => a.kind === "write" && a.address === 0x1c312 && a.value === 0x80));
    assert.equal(store.after.pc, 0xa9e8);
    assert.deepEqual(pixel.observe(), { x: 144, y: 112,
      before: { address: 0x1c312, bit: 7, byte: 0, colour: "white" },
      after: { address: 0x1c312, bit: 7, byte: 0x80, colour: "black" },
    });

    assert.deepEqual(reader.caller, { address: 0x00a9e0, space: "ram" });
    const observed = { ...reader.read!, caller: reader.caller! };
    const stops = watches.accessStops;
    const actions = accessStopHistoryActions(point => stops.set([...stops.values(), { ...point, enabled: true }]));
    watches.toggle("read", source); watches.toggle("write", source);
    function replayPress(x: number, byte: number, shouldStop: boolean) {
      replay.restore(blank);
      queueMacButton(replay.pointer, { x, y: 112 }, true);
      let sawQuickDraw = false;
      for (let i = 0; i < 400_000; i++) {
        const { record, read, write, caller } = watches.capture(onRead => replay.step(onRead));
        assert.equal(write, undefined);
        if (record.instruction?.address === 0x406daa && record.before.a4 === source) {
          sawQuickDraw = true;
          assert.equal(replay.board!.ram.read(source), byte);
        }
        if (record.instruction?.address !== 0xa9e0 || record.before.a0 + 8 !== source) {
          assert.equal(read, undefined);
          continue;
        }
        assert.ok(sawQuickDraw);
        assert.ok(record.accesses.some(a => a.kind === "read" && a.address === source && a.value === byte));
        assert.deepEqual(read, shouldStop ? { ...reader.read, value: byte } : undefined);
        if (shouldStop) assert.deepEqual(caller, reader.caller);
        assert.equal(record.after.d2, byte * 0x1000000);
        assert.equal(record.after.pc, 0xa9e4);
        assert.equal(replay.board!.ram.read(0x1c312), 0);
        assert.equal(renderMac128kScreen(replay.board!)[112 * 512 + x], 255);
        const screenStore = watches.capture(onRead => replay.step(onRead));
        assert.equal(screenStore.record.instruction?.address, 0xa9e4);
        assert.equal(replay.board!.ram.read(0x1c312), byte);
        return;
      }
      assert.fail("one press must copy the selected bitmap row");
    }
    actions.stopOnValue(observed);
    replayPress(144, 0x80, true);
    replayPress(145, 0x40, false);
    actions.stopOnAccess(observed);
    replayPress(145, 0x40, true);
  });

  await t.test("Pencil Test contains the stroke in its MFS data fork and opens from Finder after a cold boot", async t => {
    const { image: exported, submitted } = savePencilTest(lab);
    const fork = readPencilTestFork(exported, submitted);
    const fresh = bootToFinder(lab.rom!.image, "pencil-test.img", exported, { writable: true });
    advance(fresh, 1_400_000);
    assert.equal(frontWindowTitle(fresh), "Write/Paint");
    click(fresh, 301, 87, 2); // Double-click the document, fifth icon in the top row.
    traceReopenedRow(fresh, fork);
    reach(fresh, 0xaf4a);
    assert.equal(macSession(fresh.board!).pascalString(0x910), "MacPaint");
    assert.equal(frontWindowTitle(fresh), "Pencil Test");
    assert.deepEqual(paperOnScreen(fresh), expectedScreen, "the reopened canvas matches all 416 × 240 pixels");
    const first = fresh.capture();
    await t.test("MacWrite pastes the MacPaint picture and reopens Illustrated Memo after export", async t => {
      const memo = verifyIllustratedMemo(fresh);
      const illustrated = memo.capture();
      await t.test("MacWrite rebuilds both forks before Finder renames and deletes the memo",
        () => verifySecondSave(memo, "Illustrated Memo"));
      await t.test("MacWrite Save As and Finder replacement give the same filename different owners", systemMedia, () => {
        memo.restore(illustrated);
        verifyMemoReplacement(memo);
      });
    });
    fresh.restore(first);
    await t.test("MacPaint overwrites the original blocks before Finder renames and deletes the drawing",
      () => verifySecondSave(fresh, "Pencil Test"));
  });
});
