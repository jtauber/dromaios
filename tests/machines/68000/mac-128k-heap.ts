import assert from "node:assert/strict";
import { restoreMac128k } from "../../../src/machines/68000/mac-128k/checkpoint.js";
import { createInstructionDebugger } from "../../../site/interactive/instruction-debugger.js";
import { macBreakpointRegister } from "../../../site/interactive/mac128k-breakpoints.js";
import { diskHeapResource, heapResources, inspectMacHeap } from "../../../site/interactive/mac128k-heap.js";
import { MacHeapHistory } from "../../../site/interactive/mac128k-heap-history.js";
import { expand68000Names } from "../../../site/interactive/68000-disassembly.js";
import { macOpcodeRuns } from "../../../site/mac-instructions.js";
import { macStorage } from "../../../site/interactive/mac128k-inspection.js";
import { compareResidentResource, inspectMacResources } from "../../../site/interactive/mac-resources.js";
import { inspectMfs } from "../../../site/interactive/mfs.js";
import type { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { reach } from "./mac-128k-lab.js";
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
  const history = new MacHeapHistory(expand68000Names(macOpcodeRuns()));
  const follow = (type: string, id: number) => {
    history.follow(replay, heapResources(replay).find(r => r.file === "Finder" && r.type === type && r.id === id));
    history.stopOnMove = true;
  };
  follow("CODE", 0);
  until(0x1a562, (_, record) => assert.equal(history.observe(replay, record), undefined));
  assert.deepEqual(history.entries.map(e => [e.kind, e.instruction, e.before.slot, e.before.master?.value, e.after.handle]),
    [["Released", "$40E026 CLR.L 8(A2)", 0x5fb4, 0x600079e0, 0]]);
  assert.equal(long(0x5fb4), 0); // CODE 0's reference has been cleared.
  assert.equal(heap().blocks.find(block => block.header === 0x79d8)?.kind, "free");
  assert.equal(heap().free, 796);
  const file = Buffer.from(disk.subarray(0x2f683, 0x2f683 + 125));
  assert.deepEqual(heapResources(replay).find(r => r.file === "Finder" && r.type === "MENU" && r.id === 2),
    { file: "Finder", ref: 32, type: "MENU", id: 2, slot: 0x5f6c, handle: 0x4e10 });
  assert.deepEqual([menu().header, menu().size, menu().length, menu().master?.value], [0x5d1c, 134, 125, 0x20005d24]);
  assert.deepEqual(bytes(menu().data, 125), file);
  follow("MENU", 2);
  // The Memory Manager uses the same store for FNDR 0, MENU 1 and MENU 2.
  let cpu = replay.cpu.snapshot();
  const debug = createInstructionDebugger(100_000, name => macBreakpointRegister(cpu, name));
  const condition = { register: "a2", value: 0x4e10 };
  const store = { space: "rom", address: 0x4033b4 };
  debug.setBreakpoints([{ ...store, condition, enabled: true }]);
  const visits: number[] = [];
  const location = () => macStorage(cpu.pc, replay.via.overlay());
  debug.runTo(location(), 0xe2ae, "ram"); // Stop at the menu bar if the breakpoint misses.
  while (!debug.beforeStep(location)) {
    if (cpu.physicalPc === store.address) visits.push(cpu.a2);
    const record = step();
    assert.equal(history.observe(replay, record), undefined);
    cpu = record.after;
    debug.observeBoundary();
  }
  assert.deepEqual(visits, [0x4e18, 0x4e14]);
  assert.deepEqual(debug.stop, { kind: "breakpoint", location: store, condition });
  assert.deepEqual([cpu.a2, cpu.a1], [0x4e10, 0x7a40]);
  assert.deepEqual([menu().header, menu().master?.target], [0x7a38, 0x5d24]);
  assert.deepEqual(bytes(menu().data, 125), file); // Both copies exist before the master changes.
  const redirect = step();
  assert.deepEqual(redirect.instruction?.bytes, [0x24, 0x89]);
  assert.equal(history.observe(replay, redirect), "Finder / MENU 2 moved · $005D24 → $007A40 · $4033B4 MOVE.L A1,(A2)");
  assert.equal(menu().master?.value, 0x7a40);
  const flags = step();
  assert.deepEqual(flags.instruction?.bytes, [0x14, 0x81]);
  assert.equal(history.observe(replay, flags), undefined);
  assert.deepEqual(history.entries.map(e => [e.kind, e.before.master?.value, e.after.master?.value]),
    [["Moved", 0x20005d24, 0x7a40], ["Flags", 0x7a40, 0x20007a40]]);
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

/** Follow the original title through MacPaint's own startup, including the interval before _Read fills the new block. */
export function verifyMacPaintTitle(lab: Mac128kSession, disk: Buffer) {
  const board = lab.board!, { long, word, bytes } = macSession(board);
  const volume = inspectMfs(disk), file = volume.files.find(f => f.name === "MacPaint")!;
  const key = { type: "STR ", id: 2201 };
  const title = inspectMacResources(volume.readFork(file.resource)).get(key.type)!.resources.get(key.id)!;
  assert.equal(title.payloadOffset, 0xb0fe);
  const expected = disk.subarray(0x3c8fe, 0x3c8fe + 26);
  assert.deepEqual(Buffer.from(title.payload), expected);
  assert.equal(expected.toString("latin1"), "\x19MacPaint by Bill Atkinson");

  reach(lab, 0xb09c, 15_000_000, () => word(0xb09c) === 0xa02d && long(0x4df4) === 0x6000c224);
  const entry = () => diskHeapResource(board, 1, file.number, key)!;
  const compare = () => compareResidentResource(board.ram, volume, file.name, key)!;
  assert.deepEqual([entry().slot, entry().handle, compare().mismatch], [0xc660, 0x4df4, -1]);
  assert.deepEqual(bytes(0xc224, 26), expected);
  const history = new MacHeapHistory(expand68000Names(macOpcodeRuns()));
  history.follow(board, entry());
  history.stopOnPurge = history.stopOnReload = true;
  let read = false;
  function runToChange() {
    for (let i = 0; i < 1_000_000; i++) {
      const record = lab.step(), { pc, a0 } = record.before;
      if (pc === 0x402fda && record.before.a1 === 0x4df4) {
        assert.equal(long(0x4df4), 0xcfe0);
        assert.notEqual(compare().mismatch, -1);
      }
      if (pc === 0x40deea && long(a0 + 32) === 0xcfe0) {
        assert.deepEqual([word(a0 + 24), long(a0 + 46), long(a0 + 36)], [entry().ref, title.payloadOffset, 26]);
        read = true;
      }
      const stop = history.observe(board, record);
      if (stop) return stop;
    }
    assert.fail("MacPaint did not reach the next title change.");
  }
  assert.equal(runToChange(), "MacPaint / STR 2201 purged · $00C224 → Empty · $402E40 CLR.L (A1)");
  assert.deepEqual([entry().handle, long(0x4df4)], [0x4df4, 0]);
  assert.throws(compare, /no resident resource/);
  assert.equal(runToChange(), "MacPaint / STR 2201 reloaded · handle $004DF4 → $00CFE0 · $40DE64 OR.B D1,(A0)");
  assert.ok(read);
  assert.deepEqual(history.entries.map(e => e.kind), ["Purged", "Allocated", "Reloaded"]);
  assert.deepEqual([entry().slot, entry().handle, long(0x4df4)], [0xc276, 0x4df4, 0x6000cfe0]);
  assert.equal(compare().mismatch, -1);
  assert.deepEqual(bytes(0xcfe0, 26), expected);
  history.follow();
}
