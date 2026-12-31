import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { codePair, encodedOffset, inspectSector } from "../../site/interactive/c64-gcr.js";
import { decodeTrackStops, matchesTrack } from "../../site/interactive/c64-track.js";
import { C64SectorWrites, inspectC64SectorWrite, matchesSectorWrite } from "../../site/interactive/c64-sector-writes.js";
import { D64, d64Size, decodeGcr, fields, locateByte, sectorOffset, trackByte, trackLayout } from "../../src/machines/6502/commodore-1541/disk.js";

test("accepted GCR fields preserve the open, written, closed and allocated versions of a PRG", () => {
  const image = new Uint8Array(d64Size), writes = new C64SectorWrites();
  const bam = sectorOffset(18, 0), slot = sectorOffset(18, 1) + 2, data = sectorOffset(17, 0);
  image.set([18, 1, 65], bam);
  image.set([21, 255, 255, 31], bam + 68);
  const disk = new D64(image, "test.d64", true);
  function record(track: number, sector: number) {
    const source = new D64(image, "source.d64").encodedTrack(track);
    const start = trackByte(track, sector, "dataSync");
    const bits = Array.from({ length: 330 * 8 }, (_, i) =>
      source[(start + (i >> 3)) % source.length]! >> (7 - (i & 7)) & 1);
    const end = Math.ceil(((start + 330) % source.length) * 200_000 / source.length);
    assert.ok(disk.record(track, end, bits));
  }
  function commit(track: number, sector: number) {
    record(track, sector);
    return writes.record(disk, 0xf5d1, disk.lastCommit!.number * 10_000)!;
  }
  image.set([2, 17, 0, 86, 73, 67], slot);
  image.fill(0xa0, slot + 6, slot + 19);
  const open = commit(18, 1);
  image.set([0, 4, 0xb3, 0x25, 42], data);
  const written = commit(17, 0);
  image[slot] = 0x82;
  image[slot + 28] = 1;
  const closed = commit(18, 1);
  image.set([20, 254], bam + 68);
  const allocated = commit(18, 0);
  const repeated = commit(18, 0);
  assert.ok(matchesSectorWrite("all", repeated));
  assert.ok(!matchesSectorWrite("changed", repeated));
  assert.ok(matchesSectorWrite({ track: 17, sector: 0 }, written));
  assert.ok(!matchesSectorWrite({ track: 18, sector: 0 }, written));
  const inspect = (write: typeof open) => inspectC64SectorWrite(write, writes.imageAfter(disk, write)!);
  assert.equal(writes.imageAfter(disk, open)![data + 1], 0);
  assert.match(inspect(open).details[0]!, /unused → VIC · open/);
  assert.equal(writes.imageAfter(disk, written)![slot], 2);
  assert.match(inspect(written).details[0]!, /3 file bytes/);
  assert.match(inspect(closed).warnings[0]!, /17\/0.*free/);
  assert.deepEqual(inspect(allocated).warnings, []);
  assert.match(inspect(allocated).details[0]!, /21 → 20 free · 17\/0 allocated/);
  writes.imageAfter(disk, closed)!.fill(0);
  assert.deepEqual(disk.exportD64(), image);
  assert.equal(writes.imageAfter(D64.restore(disk.snapshot()), closed), undefined);
  record(17, 0); // Missing observation, even though its bytes are unchanged.
  assert.equal(writes.imageAfter(disk, allocated), undefined);
  commit(17, 0);
  assert.equal(writes.history.length, 1);
  writes.clear();
  assert.equal(writes.history.length, 0);
});

test("the GCR inspector maps every D64 sector across all four densities and the splice at index", () => {
  const image = Uint8Array.from({ length: d64Size }, (_, i) => (i >> 8) ^ i);
  const disk = new D64(image, "test.d64");
  const recording = createHash("sha256");
  let sectors = 0, wrapped = 0;
  for (let track = 1; track <= 35; track++) {
    const bytes = disk.encodedTrack(track), layout = trackLayout(track)!;
    recording.update(bytes);
    assert.equal(bytes.length, [6250, 6666, 7142, 7692][layout.zone]);
    for (let sector = 0; sector < layout.sectors; sector++) {
      const field = inspectSector(bytes, { track, sector });
      assert.ok(field.headerValid && field.dataValid);
      const base = sectorOffset(track, sector);
      assert.equal(base, sectors++ * 256);
      assert.deepEqual(field.data.decoded!.slice(1, 257), image.slice(base, base + 256));
      if (field.data.start + 325 > bytes.length) wrapped++;
      for (const name of Object.keys(fields) as (keyof typeof fields)[]) {
        const index = trackByte(track, sector, name);
        assert.deepEqual(locateByte(track, index), { track, sector, field: name, offset: 0 });
        if (name.endsWith("Sync")) assert.equal(bytes[index], 0xff);
      }
    }
  }
  assert.equal(sectors, 683);
  assert.ok(wrapped > 0);
  // VICE 3.11 fsimage_read_dxx_image, full tracks in order, including all gaps and skew.
  assert.equal(recording.digest("hex"), "8eca706992f798ed003d4290834672ad333c6e07a59569dfca57d663b238bf53");
  assert.throws(() => disk.encodedTrack(17.5));
  assert.equal(trackLayout(36), undefined);
});

test("GCR selection exposes both five-bit groups, link bytes, padding and checksum errors without changing the disk", () => {
  const image = new Uint8Array(d64Size);
  image.set([0xfb, 0xa9, 3, 0x85], 0x15507);
  const sector = { track: 17, sector: 5 };
  const disk = new D64(image, "test.d64"), bytes = disk.encodedTrack(17);
  const { header, data } = inspectSector(bytes, sector);
  assert.equal(data.start, 0x985);
  assert.equal(encodedOffset(7), 10);
  assert.deepEqual([...data.encoded.slice(10, 15)], [0xae, 0xf5, 0x95, 0x4d, 0x2f]);
  assert.deepEqual(codePair(data.encoded, 8), { offset: 10, shift: 0, high: 0b10101, low: 0b11011 });
  assert.deepEqual([7, 8, 9, 10].map(encodedOffset), [10, 11, 12, 13]);
  assert.deepEqual(codePair(data.encoded, 11), { offset: 13, shift: 6, high: 0b01001, low: 0b01111 });
  assert.deepEqual([...data.decoded!.slice(257)], [0xd4, 0, 0]);
  bytes[header.start] = 0;
  bytes[data.start + 10] = 0x56; // valid 01010 instead of 10101
  const damaged = inspectSector(bytes, sector);
  assert.ok(damaged.data.decoded);
  assert.equal(damaged.headerValid, false);
  assert.equal(damaged.dataValid, false);
  assert.ok(inspectSector(disk.encodedTrack(17), sector).dataValid);
  assert.equal(decodeGcr([0x55]), undefined);
  assert.equal(decodeGcr([0, 0, 0, 0, 0]), undefined);
});

test("physical stops distinguish both marks, sector boundaries, header and payload byte offsets", () => {
  const point = { track: 35, sector: 16, kind: "ready", field: "data", offset: 324, enabled: true } as const;
  const event = { ...point, pc: 0xc000, clock: 10, value: 0x4a };
  assert.ok(matchesTrack(point, event));
  assert.ok(!matchesTrack({ ...point, offset: 323 }, event));
  assert.ok(!matchesTrack({ ...point, track: 34 }, event));
  assert.ok(!matchesTrack({ ...point, sector: 15 }, event));
  const sync = { ...point, kind: "sync", field: "header" } as const;
  assert.ok(!matchesTrack(sync, { ...event, kind: "sync" }));
  const invalid = [null, {}, ...[{ offset: 325 }, { field: "header" }, { sector: 17 }, { track: 0 },
    { track: 17.5 }, { enabled: 1 }, { kind: "audio" }].map(change => ({ ...point, ...change }))];
  assert.deepEqual(decodeTrackStops(JSON.stringify([point, ...invalid, sync])), [point, sync]);
  assert.deepEqual(decodeTrackStops("{"), []);
});
