import assert from "node:assert/strict";
import { test } from "node:test";
import { create68000Mac128k } from "../../src/machines/generated/68000/mac-128k.js";
import { diskHeapResource, heapResources, inspectMacHeap } from "../../site/interactive/mac128k-heap.js";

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

test("resource references follow the live map across a move, an empty handle and release", () => {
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
  assert.deepEqual(heapResources(board), [
    { file: "Finder", ref: 32, type: "CODE", id: 1, slot: 0x492e, handle: 0x403c },
  ]);
  put(0x34e, 0, 0x1100); put(0x1100, 62); // File reference 32 is the second FCB.
  put(0x1120, 0, 3); put(0x1134, 0, 0x1200); put(0x1248, 2);
  const code = { type: "CODE", id: 1 };
  assert.equal(diskHeapResource(board, 2, 3, code)?.handle, 0x403c);
  assert.equal(diskHeapResource(board, 1, 3, code), undefined);
  assert.equal(diskHeapResource(board, 2, 4, code), undefined);
  put(0x1248, 0); // Offline volume.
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
