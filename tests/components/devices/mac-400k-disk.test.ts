import assert from "node:assert/strict";
import { test } from "node:test";
import { Mac400kDisk, macSectorSpan } from "../../../src/components/devices/mac-400k-disk.js";

test("a complete GCR field replaces only its addressed sector and retains its twelve tags", () => {
  const block = 799, track = 79, slot = 7, start = slot * macSectorSpan + 58;
  const image = new Uint8Array(Mac400kDisk.size);
  const bytes = image.slice(), tags = Array<number>(800 * 12).fill(0);
  for (let i = 0; i < 512; i++) bytes[block * 512 + i] = i * 19;
  for (let i = 0; i < 12; i++) tags[block * 12 + i] = 0x80 + i;
  const source = new Mac400kDisk(bytes, { writable: true, tags });
  const field = Array.from({ length: macSectorSpan - 58 }, (_, i) => source.read(track, start + i));
  const target = new Mac400kDisk(image, { writable: true });
  const before = target.snapshot();
  target.read(track, start); // Prime the encoded-track cache.
  target.writeDataField(track, start, field);
  assert.deepEqual(Uint8Array.from(target.snapshot()), bytes);
  assert.deepEqual(target.snapshotTags(), tags);
  assert.deepEqual(field, field.map((_, i) => target.read(track, start + i)));
  assert.deepEqual(Uint8Array.from(before), image);
  const first = target.lastWrite;
  assert.deepEqual(first, { sector: block, number: 1, before: Array(512).fill(0) });
  target.writeDataField(track, start, field);
  assert.notEqual(target.lastWrite, first, "writing identical bytes is still a new sector commit");
  assert.equal(target.lastWrite?.number, 2);
  assert.deepEqual(target.lastWrite?.before, [...bytes.subarray(block * 512)]);
});

test("incomplete, corrupt, misplaced and write-protected sector fields leave the medium intact", () => {
  const image = new Uint8Array(Mac400kDisk.size);
  const source = new Mac400kDisk(image.fill(0xa5));
  const field = Array.from({ length: macSectorSpan - 58 }, (_, i) => source.read(0, 58 + i));
  const disk = new Mac400kDisk(image.fill(0), { writable: true });
  const before = disk.snapshot();
  function changed(index: number, byte: number) {
    const copy = [...field];
    copy[index] = byte;
    return copy;
  }
  for (const [position, burst] of [
    [58, field.slice(0, 350)], [58, changed(4, 0x80)], [58, changed(704, field[704] === 0xff ? 0xfe : 0xff)],
    [58, changed(708, 0xff)], [macSectorSpan + 58, field], [40, field],
  ] as const) {
    disk.writeDataField(0, position, burst);
    assert.equal(disk.snapshot(), before);
    assert.equal(disk.lastWrite, undefined);
  }
  const protectedDisk = new Mac400kDisk(image);
  protectedDisk.writeDataField(0, 58, field);
  assert.equal(protectedDisk.lastWrite, undefined);
  assert.deepEqual(Uint8Array.from(protectedDisk.snapshot()), image);
});
