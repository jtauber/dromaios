import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectMacWindows } from "../../../site/interactive/mac128k-inspection.js";
import { advance, bootToFinder, click, reach } from "./mac-128k-lab.js";
import { macSession, originalFirmware, systemDisk, systemMedia } from "./mac-128k-session.js";

test("Finder activates, closes and reuses a window record from a two-window checkpoint", systemMedia, async () => {
  const lab = bootToFinder(await originalFirmware(), "system1.img", systemDisk());
  advance(lab, 400_000);
  click(lab, 471, 45, 2); advance(lab, 2_000_000);
  click(lab, 46, 95, 2); advance(lab, 2_000_000);
  const checkpoint = lab.capture();
  lab.restore(checkpoint);

  const { long, word } = macSession(lab.board!);
  const head = 0x9d6, disk = 0x19d08, folder = 0x19db2, clipboard = 0x19c5e;
  const next = 144, hilited = 111;
  const windows = () => {
    const list = inspectMacWindows(lab.board!);
    assert.equal(list.notice, undefined);
    return list.windows.map(({ record, title, visible }) => [record, title, visible]);
  };
  const diskRow = [disk, "System Disk", true], folderRow = [folder, "System Folder", true];
  const hiddenDisk = [disk, "System Disk", false], clipboardRow = [clipboard, "Clipboard", false];
  assert.deepEqual(windows(), [folderRow, diskRow, clipboardRow]);
  const titleHandle = long(disk + 134);
  assert.equal(titleHandle, 0x5fe4);

  // Check the instruction's actual bus writes as well as the resulting list.
  function stepLongStore(address: number, before: number, after: number) {
    assert.equal(long(address), before);
    const writes = lab.step().accesses.flatMap(a => a.kind === "write" ? [[a.address, a.value]] : []);
    assert.deepEqual(writes, [24, 16, 8, 0].map((shift, i) => [address + i, (after >>> shift) & 255]));
    assert.equal(long(address), after);
  }

  click(lab, 105, 114);
  const activate = reach(lab, 0x40c262);
  assert.deepEqual([activate.a2, activate.a3, long(disk + next), long(folder + next)], [head, disk, folder, clipboard]);
  stepLongStore(head, folder, disk);
  assert.deepEqual(windows(), [diskRow, folderRow, clipboardRow]);
  reach(lab, 0x6570); // Back in Finder's event loop after the change of focus.
  assert.equal(lab.board!.ram.read(disk + hilited), 0xff);
  assert.equal(lab.board!.ram.read(folder + hilited), 0);

  click(lab, 15, 30);
  const promote = reach(lab, 0x40c262);
  assert.deepEqual([promote.a2, promote.a3], [head, folder]);
  stepLongStore(head, disk, folder);
  assert.deepEqual(windows(), [folderRow, hiddenDisk, clipboardRow]);

  const close = reach(lab, 0x909e);
  assert.deepEqual([word(close.pc), long(close.a7)], [0xa92d, disk]); // _CloseWindow.
  const unlink = reach(lab, 0x40b8ee);
  assert.deepEqual([unlink.a0, unlink.a1], [folder, disk]);
  stepLongStore(folder + next, disk, clipboard);
  assert.equal(long(head), folder);
  assert.deepEqual(windows(), [folderRow, clipboardRow]);

  const release = reach(lab, 0x40be22);
  assert.deepEqual([word(release.pc), release.a0], [0xa023, titleHandle]); // _DisposeHandle.
  const mark = reach(lab, 0xda5c);
  assert.equal(mark.a1, disk);
  stepLongStore(disk, 1, 0xffffffff);
  reach(lab, 0x6570);

  click(lab, 471, 45, 2);
  assert.equal(reach(lab, 0x40bdf2).a3, disk); // _NewWindow uses the old slot again.
  advance(lab, 1_100_000);
  assert.deepEqual(windows(), [diskRow, folderRow, clipboardRow]);
  assert.equal(long(disk), 1);
  lab.restore(checkpoint);
  assert.deepEqual(windows(), [folderRow, diskRow, clipboardRow]);
});
