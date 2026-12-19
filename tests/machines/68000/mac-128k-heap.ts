import assert from "node:assert/strict";
import { restoreMac128k } from "../../../src/machines/68000/mac-128k/checkpoint.js";
import { diskHeapResource, heapResources, inspectMacHeap } from "../../../site/interactive/mac128k-heap.js";
import { macSession, type BootSession } from "./mac-128k-session.js";

type Session = ReturnType<typeof macSession>;

/** Match the live reference, master pointer and block independently of the on-disk bytes. */
function verifyCode({ machine, bytes }: Session, disk: Uint8Array, id: number, handle: number,
  master: number, length: number, offset: number) {
  const ref = diskHeapResource(machine, 1, 3, { type: "CODE", id })!;
  assert.deepEqual([ref.file, ref.handle], ["Finder", handle]);
  const block = inspectMacHeap(machine, "application")!.blocks.find(b => b.handle === handle)!;
  assert.equal(block.master?.value, master);
  assert.equal(block.data, master & 0xffffff);
  assert.equal(block.length, length);
  assert.deepEqual(bytes(block.data, length), Buffer.from(disk.subarray(offset, offset + length)));
}

/** Replay from the launch checkpoint without advancing the desktop drawing test. */
export function verifyFinderHeap(session: BootSession, disk: Uint8Array) {
  const { machine, firmware } = session;
  const saved = machine.snapshot();
  const zone = inspectMacHeap(machine, "application")!;
  assert.deepEqual([zone.base, zone.limit, zone.current, zone.blocks.length, zone.free], [0x4d00, 0x7cf4, true, 38, 356]);
  assert.equal(inspectMacHeap(machine, "system")!.free, 4364);
  verifyCode(session, disk, 0, 0x4d94, 0x600079e0, 432, 0x26504);
  verifyCode(session, disk, 1, 0x4e1c, 0xe0004e44, 3704, 0x266b8);
  assert.deepEqual(machine.snapshot(), saved);

  const replay = restoreMac128k(firmware, saved);
  const { step, until, bytes, long } = macSession(replay);
  const heap = () => inspectMacHeap(replay, "application")!;
  const menu = () => heap().blocks.find(block => block.handle === 0x4e10)!;
  until(0x1a562);
  assert.equal(long(0x5fb4), 0); // CODE 0's reference has been cleared.
  assert.equal(heap().blocks.find(block => block.header === 0x79d8)?.kind, "free");
  assert.equal(heap().free, 796);
  const file = Buffer.from(disk.subarray(0x2f683, 0x2f683 + 125));
  assert.deepEqual(heapResources(replay).find(r => r.file === "Finder" && r.type === "MENU" && r.id === 2),
    { file: "Finder", ref: 32, type: "MENU", id: 2, slot: 0x5f6c, handle: 0x4e10 });
  assert.deepEqual([menu().header, menu().size, menu().length, menu().master?.value], [0x5d1c, 134, 125, 0x20005d24]);
  assert.deepEqual(bytes(menu().data, 125), file);
  for (const handle of [0x4e18, 0x4e14]) { // Finder moves FNDR 0 and MENU 1 first.
    until(0x4033b4);
    assert.equal(replay.cpu.snapshot().a2, handle);
    step();
  }
  until(0x4033b4);
  assert.equal(replay.cpu.snapshot().a2, 0x4e10);
  assert.equal(replay.cpu.snapshot().a1, 0x7a40);
  assert.deepEqual([menu().header, menu().master?.target], [0x7a38, 0x5d24]);
  assert.deepEqual(bytes(menu().data, 125), file); // Both copies exist before the master changes.
  assert.deepEqual(step().instruction?.bytes, [0x24, 0x89]);
  assert.equal(menu().master?.value, 0x7a40);
  assert.deepEqual(step().instruction?.bytes, [0x14, 0x81]);
  assert.equal(menu().master?.value, 0x20007a40);
  until(0x4033bc);
  assert.equal(heap().blocks.find(block => block.header === 0x5d1c)?.kind, "free");
  assert.equal(long(0x5f6c), 0x4e10);
  assert.deepEqual(bytes(menu().data, menu().length), file);
}

export function verifyLoadedSegments(session: BootSession, disk: Uint8Array) {
  verifyCode(session, disk, 1, 0x4e1c, 0xe0004e44, 3704, 0x266b8);
  verifyCode(session, disk, 2, 0x624c, 0xe000e092, 710, 0x27534);
  verifyCode(session, disk, 3, 0x6250, 0xe0006260, 32298, 0x277fe);
}
