import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectMacWindows } from "../../../site/interactive/mac128k-inspection.js";
import { queueMacButton, type MacPoint } from "../../../site/interactive/mac128k-pointer.js";
import type { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { advance, bootToFinder, click, reach } from "./mac-128k-lab.js";
import { macSession, originalFirmware, systemDisk, systemMedia } from "./mac-128k-session.js";

test("Finder hit-tests a rear window and either cancels or completes its close from the same checkpoint", systemMedia, async () => {
  const lab = bootToFinder(await originalFirmware(), "system1.img", systemDisk());
  advance(lab, 400_000);
  click(lab, 471, 45, 2); advance(lab, 2_000_000);
  click(lab, 46, 95, 2); advance(lab, 2_000_000);
  const checkpoint = lab.capture();
  lab.restore(checkpoint);
  verifyWindowGesture(lab, "outside");
  lab.restore(checkpoint);
  verifyWindowGesture(lab, "inside");
  lab.restore(checkpoint);
  assert.deepEqual(inspectMacWindows(lab.board!).windows.map(w => w.title), ["System Folder", "System Disk", "Clipboard"]);
});

function verifyWindowGesture(lab: Mac128kSession, release: "inside" | "outside") {
  const { bytes, long, word } = macSession(lab.board!);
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

  function verifyFindWindow(point: MacPoint, part: number) {
    reach(lab, 0x6614); // This Finder mouseDown call excludes hit tests from the idle cursor task.
    const stub = lab.step().after;
    assert.deepEqual([stub.pc, word(stub.pc), long(stub.a7)], [0xdc7e, 0xad2c, 0x6618]);
    const output = long(stub.a7 + 4);
    assert.deepEqual([output, word(stub.a7 + 8), word(stub.a7 + 10)], [stub.a6 - 280, point.y, point.x]);
    const result = reach(lab, 0x6618);
    assert.deepEqual([long(output), word(result.a7)], [disk, part]);
    assert.equal(lab.step().after.d6 & 0xffff, part);
  }

  const rear = { x: 105, y: 114 }, box = { x: 15, y: 30 };
  click(lab, rear.x, rear.y);
  verifyFindWindow(rear, 3); // inContent.
  const activate = reach(lab, 0x40c262);
  assert.deepEqual([activate.a2, activate.a3, long(disk + next), long(folder + next)], [head, disk, folder, clipboard]);
  stepLongStore(head, folder, disk);
  assert.deepEqual(windows(), [diskRow, folderRow, clipboardRow]);
  reach(lab, 0x6570); // Back in Finder's event loop after the change of focus.
  assert.equal(lab.board!.ram.read(disk + hilited), 0xff);
  assert.equal(lab.board!.ram.read(folder + hilited), 0);

  const recordBeforePress = bytes(disk, 156);
  queueMacButton(lab.pointer, box, true);
  verifyFindWindow(box, 6); // inGoAway.
  const track = reach(lab, 0xdc62); // _TrackGoAway(point and WindowPtr on the stack).
  assert.deepEqual([word(track.pc), long(track.a7), word(track.a7 + 4), word(track.a7 + 6), long(track.a7 + 8)],
    [0xad1e, 0x66ec, box.y, box.x, disk]);
  const outside = release === "outside", at = outside ? { x: 70, y: 65 } : box;
  lab.pointer.target = at;
  advance(lab, 200_000); // Let the ROM track the pointer with the button still held.
  assert.deepEqual([word(0x830), word(0x832), lab.board!.ram.read(0x172) & 0x80], [at.y, at.x, 0]);
  queueMacButton(lab.pointer, at, false);
  const tracked = reach(lab, 0x66ec);
  assert.equal(lab.board!.ram.read(tracked.a7), outside ? 0 : 1);
  const decision = lab.step().after;
  assert.deepEqual([decision.pc, decision.d0 & 255, decision.flags.z], [0x66ee, outside ? 0 : 1, outside]);
  const branch = lab.step().after;
  if (outside) {
    assert.equal(branch.pc, 0x66f4);
    assert.equal(lab.step().after.pc, 0x6752);
    reach(lab, 0x6570);
    assert.deepEqual(windows(), [diskRow, folderRow, clipboardRow]);
    assert.deepEqual(bytes(disk, 156), recordBeforePress);
    return;
  }

  assert.equal(branch.pc, 0x66f0);
  assert.equal(lab.step().after.pc, 0x717e); // Finder's close routine.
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

  const dispose = reach(lab, 0x40be22);
  assert.deepEqual([word(dispose.pc), dispose.a0], [0xa023, titleHandle]); // _DisposeHandle.
  const mark = reach(lab, 0xda5c);
  assert.equal(mark.a1, disk);
  stepLongStore(disk, 1, 0xffffffff);
  reach(lab, 0x6570);

  click(lab, 471, 45, 2);
  assert.equal(reach(lab, 0x40bdf2).a3, disk); // _NewWindow uses the old slot again.
  advance(lab, 1_100_000);
  assert.deepEqual(windows(), [diskRow, folderRow, clipboardRow]);
  assert.equal(long(disk), 1);
}
