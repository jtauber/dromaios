import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { codePair, encodedOffset, inspectSector } from "../../site/interactive/c64-gcr.js";
import { decodeTrackStops, matchesTrack } from "../../site/interactive/c64-track.js";
import { D64, d64Size, decodeGcr, fields, locateByte, sectorOffset, trackByte, trackLayout } from "../../src/machines/6502/commodore-1541/disk.js";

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
