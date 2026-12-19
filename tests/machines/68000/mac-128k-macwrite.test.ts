import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectMacWindows } from "../../../site/interactive/mac128k-inspection.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { advance, bootToFinder, click, drag, reach, screenRegion, typeMacKeys } from "./mac-128k-lab.js";
import { documentForks, readMemo, sonyTransfer, verifyCopiedMemo, verifyMemoFlush, writeMemo } from "./mac-128k-memo.js";
import { macSession, originalFirmware, systemDisk, twoDiskMedia, writePaintDisk } from "./mac-128k-session.js";

const diskPath = process.env.MAC128_MACPAINT_DISK; // Both applications are on Write/Paint.
// The visible paper from (4,100) through (493,335). Editing can leave a caret immediately after “Robin”.
const originalPage = "fb152b711228e8d3fc5f0e61b4b47c215deadd806b4593a28be7e8e645b9cb2d";
const revisedPage = "6ecfaa024e28db8accb66b11ad1d357806b5db9e37c6c9f00fd50dc75c5fb6d4";
const revisedWithCaret = "fade1c2d30cee74db6b0d49980bd3856ffeb296b4f503e4bc8ba9d6c6abe4200";

function waitFor(lab: Mac128kSession, description: string, ready: () => boolean) {
  for (let count = 0; count < 30_000_000; count += 75_000) {
    advance(lab, 75_000);
    if (ready()) return;
  }
  assert.fail(`MacWrite did not reach ${description}`);
}

function checkPage(lab: Mac128kSession, title: string, ...expected: string[]) {
  waitFor(lab, title, () => inspectMacWindows(lab.board!).windows[0]?.title === title
    && expected.includes(screenRegion(lab, 4, 100, 490, 236)));
  reach(lab, 0xa12a); // MacWrite calls _GetNextEvent when drawing is finished and it can accept input.
  assert.equal(macSession(lab.board!).pascalString(0x910), "MacWrite");
}

test("MacWrite saves a revised Sample Memo and reopens both formatted pages from the exported disk", {
  skip: !(process.env.MAC128_ROM && diskPath) && "Set MAC128_ROM and MAC128_MACPAINT_DISK to the original ROM and Write/Paint disk.",
}, async () => {
  const firmware = await originalFirmware(), original = writePaintDisk();
  const lab = bootToFinder(firmware, "write-paint.img", original, { writable: true });
  advance(lab, 400_000);
  click(lab, 471, 45, 2); advance(lab, 2_000_000); // Write/Paint.
  click(lab, 237, 87, 2); advance(lab, 300_000); // Sample Memo launches its creator.
  lab.pointer.target = { x: 72, y: 10 };
  checkPage(lab, "Sample Memo", originalPage);

  click(lab, 111, 179, 2); advance(lab, 500_000); // Select the whole word “Robert”.
  typeMacKeys(lab, [[true, [0x1f]], [false, [0x3f, 0x17, 0x45, 0x5b]]]); // Robin
  lab.pointer.target = { x: 72, y: 10 };
  checkPage(lab, "Sample Memo", revisedPage, revisedWithCaret);
  drag(lab, 52, 9, 67, 91); // File → Save As, with Entire Document selected.
  waitFor(lab, "Save current document as", () => screenRegion(lab, 63, 114, 186, 25)
    === "b3aa576cdc40c4f579d0df312495d5ce3ec81bc027679bea3fe6735b3ff13f3a");
  reach(lab, 0x40e72e); // The ROM dialog's own _GetNextEvent.
  typeMacKeys(lab, [[true, [0x1f]], [false, [0x1d, 0x13, 0x45, 0x03, 0x1d, 0x05, 0x63]],
    [true, [0x5d]], [false, [0x1d, 0x5d, 0x3f]]]); // Revised Memo
  click(lab, 102, 193); advance(lab, 300_000);
  lab.pointer.target = { x: 72, y: 10 };
  checkPage(lab, "Revised Memo", revisedPage, revisedWithCaret);
  drag(lab, 52, 9, 60, 139); // File → Quit, then let Finder finish updating the directory.
  reach(lab, 0x6570, 25_000_000); advance(lab, 600_000);
  const exported = Buffer.from(lab.board!.iwm.exportImage());

  const source = documentForks(original, "Sample Memo");
  assert.deepEqual(documentForks(exported, "Sample Memo"), source);
  const revised = documentForks(exported, "Revised Memo");
  for (const [data, recipient] of [[source.data, "Robert"], [revised.data, "Robin"]] as const) {
    const length = data.readUInt16BE(0x27e);
    assert.equal(data.toString("ascii", 0x280, 0x280 + length), `To:        ${recipient}\r`);
  }
  assert.deepEqual([revised.data.length, revised.resource.length], [2018, 719]);

  const fresh = bootToFinder(firmware, "revised.img", exported, { writable: true });
  advance(fresh, 600_000);
  const desktop = fresh.capture();
  for (const [x, title, page] of [[237, "Sample Memo", originalPage], [301, "Revised Memo", revisedPage]] as const) {
    fresh.restore(desktop);
    click(fresh, x, 87, 2); advance(fresh, 300_000);
    fresh.pointer.target = { x: 72, y: 10 };
    checkPage(fresh, title, page);
  }
});

function openCopiedMemo(lab: Mac128kSession, source: Buffer, exported: Buffer) {
  const { machine, word, long, bytes, pascalString } = macSession(lab.board!);
  click(lab, 472, 44, 2); advance(lab, 3_500_000);
  assert.equal(inspectMacWindows(machine).windows[0]?.title, "System Disk");
  click(lab, 173, 87, 2); advance(lab, 350_000);
  lab.pointer.target = { x: 72, y: 10 };
  const launch = reach(lab, 0x512c);
  assert.deepEqual([word(launch.pc), pascalString(long(launch.a0)), long(0x352)], [0xa9f2, "MacWrite", 0x16f4]);
  reach(lab, 0x404c98);
  sonyTransfer(lab, "read", 2, 4, 0x2a0a); // Write/Paint directory.
  sonyTransfer(lab, "read", 2, 514, 0x2a0a); // MacWrite resource fork header.
  reach(lab, 0x40deec);
  assert.deepEqual(bytes(0x4e50, 16), source.subarray(0x40400, 0x40410));

  // Both disks contain a Sample Memo. Check each open file’s volume and first block.
  const open = reach(lab, 0xca96, 20_000_000);
  assert.deepEqual([word(open.pc), pascalString(long(open.a0 + 18)), word(open.a0 + 22)], [0xa000, "Sample Memo", 0xffff]);
  reach(lab, 0x40deea, 1_000_000, cpu => word(cpu.a0 + 24) === 122);
  const table = long(0x34e);
  for (const [ref, file, block, volume] of [[32, 5, 251, 0x16f4], [92, 8, 219, 0x11bc], [122, 8, 221, 0x11bc]] as const) {
    const fcb = table + ref;
    assert.deepEqual([long(fcb), word(fcb + 6), long(fcb + 20)], [file, block, volume]);
  }
  sonyTransfer(lab, "read", 1, 454, 0x122c);
  reach(lab, 0x40deec);
  assert.deepEqual(bytes(0xdb64, 16), exported.subarray(0x38c00, 0x38c10));
  const read = reach(lab, 0xcaca);
  assert.deepEqual([word(read.a0 + 24), long(read.a0 + 32), long(read.a0 + 36)], [92, 0x19e14, 20]);
  sonyTransfer(lab, "read", 1, 450, 0x122c);
  assert.equal(reach(lab, 0xcacc).d0, 0);
  assert.deepEqual(bytes(0x19e14, 20), exported.subarray(0x38400, 0x38414));
  checkPage(lab, "Sample Memo", originalPage);
}

test("Finder copies Sample Memo between drives and MacWrite opens the internal copy after a cold boot", twoDiskMedia, async () => {
  const firmware = await originalFirmware(), external = writePaintDisk();
  function desktop(system: Buffer, writable: boolean) {
    const lab = new Mac128kSession();
    lab.rom = { name: "mac128.rom", image: firmware };
    lab.mount({ name: "system1.img", bytes: system });
    if (writable) lab.disk!.medium.enableWrites();
    lab.mount({ name: "write-paint.img", bytes: external }, "external");
    lab.powerOn();
    const { word } = macSession(lab.board!);
    reach(lab, 0x6576, 25_000_000, () => word(0x1bfba) === 0x00f9);
    return lab;
  }

  const lab = desktop(systemDisk(), true);
  const forks = readMemo(lab, external, 2);
  writeMemo(lab, forks, 0x122c);
  reach(lab, 0x539c, 12_000_000); // _FlushVol
  verifyMemoFlush(lab, 0x122c);
  assert.equal(reach(lab, 0x539e).d0, 0);
  assert.deepEqual(Buffer.from(lab.board!.iwm.exportImage("external")), external);
  const exported = Buffer.from(lab.board!.iwm.exportImage());
  verifyCopiedMemo(exported, external);
  openCopiedMemo(desktop(exported, false), external, exported);
});
