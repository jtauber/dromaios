import assert from "node:assert/strict";
import { test } from "node:test";
import { create68000Mac128k } from "../../src/machines/generated/68000/mac-128k.js";
import { restoreMac128k } from "../../src/machines/68000/mac-128k/checkpoint.js";
import { diskHeapResource, heapResourceFile, heapResources, inspectMacHeap } from "../../site/interactive/mac128k-heap.js";
import { MacHeapHistory } from "../../site/interactive/mac128k-heap-history.js";

function fixture() {
  const board = create68000Mac128k({ firmware: null });
  function put(at: number, ...words: number[]) {
    for (const word of words) {
      board.ram.write(at++, word >>> 8 & 255);
      board.ram.write(at++, word & 255);
    }
  }
  put(0x2aa, 0, 0x4000);
  put(0x118, 0, 0x4000);
  put(0x4000, 0, 0x406a);
  put(0x4034, 0x4000, 12, 0, 0x4000, 0xe000, 0x4054); // Fixed block holding a master pointer.
  put(0x4040, 0, 12, 0xffff, 0xffff);
  put(0x404c, 0x8100, 14, 0, 0x3c); // Five data bytes and one byte of padding.
  put(0x405a, 0, 16, 0, 0x3c); // Freed block still contains its former relative handle.
  put(0x406a, 0, 12);
  function exposeRam() { board.via.write(3, 0x10); board.via.write(1, 0); }
  return { board, put, exposeRam, inspect: () => inspectMacHeap(board, "application") };
}

test("the 24-bit heap follows word-aligned blocks to the trailer and excludes padding and stale handles", () => {
  const { board, inspect, exposeRam } = fixture();
  assert.equal(inspect(), undefined);
  exposeRam();
  assert.equal(inspectMacHeap(board, "system"), undefined);
  const before = board.snapshot(), zone = inspect()!;
  assert.deepEqual([zone.current, zone.base, zone.limit, zone.free, zone.largest], [true, 0x4000, 0x406a, 28, 16]);
  assert.deepEqual(zone.blocks.map(b => [b.header, b.kind, b.handle]), [
    [0x4034, "fixed", undefined], [0x4040, "free", undefined],
    [0x404c, "relocatable", 0x403c], [0x405a, "free", undefined],
  ]);
  const block = zone.blocks[2]!;
  assert.deepEqual([block.size, block.length, block.data], [14, 5, 0x4054]);
  assert.deepEqual(block.master, { value: 0xe0004054, target: 0x4054, locked: true, purgeable: true, resource: true });
  assert.deepEqual(board.snapshot(), before);
});

test("a move can change the reverse link before redirecting the master pointer", () => {
  const { put, exposeRam, inspect } = fixture();
  exposeRam();
  put(0x404c, 0, 14);
  put(0x405a, 0x8300, 16, 0, 0x3c);
  const moved = () => inspect()!.blocks[3]!;
  assert.equal(moved().master?.target, 0x4054);
  assert.equal(moved().data, 0x4062);
  put(0x403c, 0x2000, 0x4062);
  assert.equal(moved().master?.target, moved().data);
  assert.equal(moved().length, 5);
  assert.equal(moved().master?.locked, false);
});

test("malformed heap chains cannot loop, cross the trailer or send inspection onto the device bus", () => {
  for (const [at, ...values] of [
    [0x2aa, 0x9f, 0xfff8], [0x4000, 0, 0x4020], [0x406a, 0, 0],
    [0x404c, 0x8000, 0], [0x404c, 0xc000, 14], [0x404c, 0x8100, 13],
    [0x404c, 0x8f00, 14], [0x404c, 0x8100, 32], [0x4050, 0, 0x3d], [0x4050, 0xffff, 0xfffc],
  ] as const) {
    const { board, exposeRam, put, inspect } = fixture();
    exposeRam(); put(at, ...values);
    const before = board.snapshot();
    assert.throws(inspect, RangeError);
    assert.deepEqual(board.snapshot(), before);
  }
});

function resourceFixture() {
  const { board, exposeRam, put } = fixture();
  put(0xa50, 0, 0x4800);
  put(0x4800, 0, 0x4900);
  put(0x900, 32);
  put(0x910, 0x0646, 0x696e, 0x6465, 0x7200);
  function map(start: number) {
    put(start + 12, 0, 50, 0, 0x4800, 32, 0, 28, 50); // A cyclic next map must terminate.
    put(start + 28, 0, 0x434f, 0x4445, 0, 10, 1, 0xffff, 0, 0, 0, 0x403c);
  }
  map(0x4900);
  assert.deepEqual(heapResources(board), []);
  exposeRam();
  return { board, put, map };
}

test("resource references follow the live map across a move, an empty handle and release", () => {
  const { board, put, map } = resourceFixture();
  assert.deepEqual(heapResources(board), [
    { file: "Finder", ref: 32, type: "CODE", id: 1, slot: 0x492e, handle: 0x403c },
  ]);
  put(0x34e, 0, 0x1100); put(0x1100, 62); // File reference 32 is the second FCB.
  put(0x1120, 0, 3); put(0x1134, 0, 0x1200); put(0x1248, 2);
  const code = { type: "CODE", id: 1 };
  assert.deepEqual(heapResourceFile(board, heapResources(board)[0]!), { drive: 2, number: 3 });
  assert.equal(diskHeapResource(board, 2, 3, code)?.handle, 0x403c);
  assert.equal(diskHeapResource(board, 1, 3, code), undefined);
  assert.equal(diskHeapResource(board, 2, 4, code), undefined);
  put(0x1248, 0); // Offline volume.
  assert.equal(heapResourceFile(board, heapResources(board)[0]!), undefined);
  assert.equal(diskHeapResource(board, 2, 3, code), undefined);
  map(0x4a00); put(0x4800, 0, 0x4a00);
  put(0x403c, 0, 0);
  assert.equal(heapResources(board)[0]!.slot, 0x4a2e);
  assert.equal(heapResources(board)[0]!.handle, 0x403c);
  put(0x4a2e, 0, 0); put(0x403c, 0, 0x4b00);
  assert.equal(heapResources(board)[0]!.handle, 0);
  put(0x4a0c, 0, 27);
  assert.throws(() => heapResources(board), /resource map/);
});

function historyFixture(board: ReturnType<typeof resourceFixture>["board"], pc = 0x200) {
  const saved = board.snapshot();
  const replay = () => restoreMac128k(null, { ...saved, cpu: { ...saved.cpu, pc } });
  let machine = replay();
  const history = new MacHeapHistory([]);
  history.follow(machine, heapResources(machine)[0]);
  history.stopOnMove = true;
  return {
    history,
    step: () => history.observe(machine, machine.cpu.step()),
    restore() { machine = replay(); history.follow(machine, history.resource); },
    checkpoint() {
      const state = machine.snapshot(), reload = history.pendingReload;
      return () => {
        machine = restoreMac128k(null, state);
        history.follow(machine, history.resource, reload);
      };
    },
    moveBlock() { machine.ram.write(0x404c, 0); machine.ram.write(0x405a, 0x83); },
  };
}

test("resource history follows the map, coalesces a longword store and stops only on a confirmed move", () => {
  const { board, put, map } = resourceFixture();
  map(0x4a00);
  put(0x200,
    0x21fc, 0, 0x4a00, 0x4800,   // Move the map itself.
    0x42b8, 0x492e,               // Clear the obsolete slot.
    0x21fc, 0x2000, 0x4054, 0x403c, // Change only the flags.
    0x21fc, 0x6000, 0x4062, 0x403c, // Redirect the handle.
    0x42b8, 0x403c,               // Empty the handle without releasing it.
    0x21fc, 0x2000, 0x4062, 0x403c,
    0x21fc, 0, 0x4038, 0x403c,   // Free-list link, not a block.
    0x42b8, 0x4a2e,               // Release the map slot.
    0x21fc, 0, 0x4062, 0x403c);  // Reuse the former handle.
  const { step, history, moveBlock, restore } = historyFixture(board);
  for (let i = 0; i < 3; i++) assert.equal(step(), undefined);
  assert.deepEqual(history.entries.map(e => e.kind), ["Flags"]);
  assert.equal(history.entries[0]!.after.slot, 0x4a2e);
  moveBlock();
  assert.match(step()!, /Finder \/ CODE 1 moved · \$004054 → \$004062 · \$000214/);
  for (let i = 0; i < 5; i++) assert.equal(step(), undefined);
  assert.deepEqual(history.entries.map(e => e.kind), ["Flags", "Moved", "Purged", "Reloaded", "Released"]);
  const release = history.entries.at(-1)!;
  assert.equal(release.before.master?.value, 0x20004062);
  assert.equal(release.after.handle, 0);
  restore();
  assert.ok(history.stopOnMove);
  assert.deepEqual(history.entries, []);
  for (let i = 0; i < 3; i++) assert.equal(step(), undefined);
  moveBlock();
  assert.match(step()!, /moved · \$004054 → \$004062/);
});

test("reload waits for the resource bit after allocation and survives restoring an empty or filling handle", () => {
  const { board, put } = resourceFixture();
  put(0x403c, 0x6000, 0x4054);
  put(0x200,
    0x42b8, 0x403c,               // Purge while retaining the map slot.
    0x21fc, 0, 0x4062, 0x403c,   // Allocate space.
    0x21fc, 0x4142, 0x4344, 0x4062,
    0x11fc, 0x60, 0x403c,         // Publish the resource.
    0x11fc, 0x20, 0x403c);        // Only change the purgeable bit.
  const { history, step, moveBlock, checkpoint, restore } = historyFixture(board);
  history.stopOnPurge = history.stopOnReload = true;
  assert.match(step()!, /purged · \$004054 → Empty · \$000200 /);
  const empty = checkpoint();
  for (let i = 0; i < 2; i++) {
    if (i) empty();
    assert.ok(history.stopOnPurge && history.stopOnReload);
    moveBlock();
    assert.equal(step(), undefined);
    assert.equal(history.entries.at(-1)?.kind, "Allocated");
    const filling = checkpoint();
    if (i) filling();
    history.clear();
    assert.equal(step(), undefined);
    assert.match(step()!, /reloaded · handle \$00403C → \$004062 · \$000214 /);
    assert.equal(history.entries[0]!.kind, "Reloaded");
    assert.equal(history.pendingReload, undefined);
    assert.equal(step(), undefined);
  }
  restore();
  history.stopOnPurge = false;
  assert.equal(step(), undefined);
  assert.ok(history.pendingReload);
  const resume = checkpoint();
  history.follow();
  resume();
  assert.equal(history.resource?.file, "Finder");
  assert.equal(history.pendingReload?.handle, 0x403c);
  assert.equal(history.stopOnReload, false);
  restore();
  assert.equal(history.pendingReload, undefined);
});

test("a first load and a released handle reused at the same address are not reloads", () => {
  const { board, put } = resourceFixture();
  put(0x403c, 0, 0);
  put(0x200,
    0x21fc, 0x6000, 0x4054, 0x403c,
    0x42b8, 0x403c,
    0x42b8, 0x492e,
    0x21fc, 0x6000, 0x4054, 0x403c,
    0x21fc, 0, 0x403c, 0x492e);
  const { history, step } = historyFixture(board);
  history.stopOnReload = true;
  for (let i = 0; i < 5; i++) assert.equal(step(), undefined);
  assert.deepEqual(history.entries.map(e => e.kind), ["Loaded", "Purged", "Released", "Loaded"]);
  assert.equal(history.pendingReload, undefined);
  history.follow();
  assert.equal(history.stopOnReload, false);
});

test("compaction can redirect the handle and restore flags before copying the block header", () => {
  const { board, put } = resourceFixture();
  put(0x405a, 0xffff, 0xffff, 0, 0);
  put(0x200,
    0x21fc, 0, 0x4062, 0x403c,      // Redirect the handle into uninitialised space.
    0x21fc, 0x2000, 0x4062, 0x403c, // Restore the resource bit.
    0x21fc, 0x8300, 16, 0x405a,     // Write the size and block type.
    0x21fc, 0, 0x3c, 0x405e);       // Finally copy the reverse link.
  const { history, step } = historyFixture(board);
  for (let i = 0; i < 3; i++) assert.equal(step(), undefined);
  assert.equal(history.entries.length, 0);
  assert.match(step()!, /moved .*\$000200 .*confirmed by \$000218/);
  assert.deepEqual(history.entries.map(e => [e.kind, e.instruction.slice(0, 7)]), [["Moved", "$000200"], ["Flags", "$000208"]]);
});

test("the history limit drops the oldest entries and clearing keeps the resource selected", () => {
  const { board, put } = resourceFixture();
  for (let i = 0; i < 66; i++) put(0x1000 + i * 8, 0x21fc, i % 2 ? 0x6000 : 0x2000, 0x4054, 0x403c);
  const { history, step } = historyFixture(board, 0x1000);
  for (let i = 0; i < 65; i++) step();
  assert.equal(history.entries.length, 64);
  assert.match(history.entries[0]!.instruction, /^\$001008 /);
  history.clear();
  step();
  assert.equal(history.entries.length, 1);
  assert.match(history.entries[0]!.instruction, /^\$001208 /);
});
