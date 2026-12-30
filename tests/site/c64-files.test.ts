import assert from "node:assert/strict";
import { test } from "node:test";
import { createC64FileWatches, decodeFileStops, fileStopName } from "../../site/interactive/c64-file-stops.js";
import { diskName, fileAt, fileByte, fileRange, inspectD64, payloadAddress, readC64File, uniqueFile } from "../../site/interactive/c64-files.js";
import { createC64Session } from "../../site/interactive/c64-session.js";
import { D64, d64Size, sectorOffset } from "../../src/machines/6502/commodore-1541/disk.js";
import { romImages } from "../../src/machines/generated/6502/commodore-1541.js";
import { RomImage } from "../../src/machines/rom-image.js";
import { firmware } from "../helpers/c64-firmware.js";

const bam = sectorOffset(18, 0), directory = sectorOffset(18, 1), last = sectorOffset(18, 4);
const first = sectorOffset(17, 0), second = sectorOffset(21, 12);
const entry = last + 7 * 32 + 2;
function image() {
  const bytes = new Uint8Array(d64Size);
  bytes.set([18, 1, 65], bam);
  bytes.fill(0xa0, bam + 144, bam + 160);
  bytes.set([65, 66], bam + 144);
  bytes.set([48, 49], bam + 162);
  bytes.set([18, 4], directory);
  bytes.set([0, 255], last);
  bytes.set([0xc2, 17, 0, 80], entry);
  bytes.fill(0xa0, entry + 4, entry + 19);
  bytes[entry + 28] = 2;
  bytes.set([21, 12, 0x00, 0x40, 0x55], first);
  bytes.set([0, 3, 0xad, 0x61, 0xff], second);
  bytes[bam + 4 * 21 + 2] = 16;
  return bytes;
}
const inspect = (bytes: Uint8Array) => inspectD64(new D64(bytes, "test.d64"));

test("D64 follows the last directory slot, skips sector links and excludes terminal slack", () => {
  const disk = new D64(image(), "test.d64");
  const index = inspectD64(disk);
  assert.equal(index, inspectD64(disk));
  assert.deepEqual([index.name, index.id, index.files.length], ["AB", "01", 1]);
  const file = index.files[0]!;
  assert.deepEqual([file.entryOffset, file.name, file.locked, file.address, file.size], [entry, "P", true, 0x4000, 256]);
  assert.deepEqual(file.chain.map(b => [b.imageOffset, b.length, b.free]), [[first, 254, false], [second, 2, true]]);
  assert.equal(fileByte(file, 1)?.payloadOffset, undefined);
  assert.equal(fileByte(file, 2)?.payloadOffset, 0);
  assert.equal(fileByte(file, 253)?.imageOffset, first + 255);
  assert.deepEqual(fileByte(file, 254), { block: file.chain[1], sectorOffset: 2, imageOffset: second + 2, payloadOffset: 252 });
  assert.equal(fileByte(file, 256), undefined);
  assert.deepEqual([...readC64File(index, file).slice(-3)], [0, 0xad, 0x61]);
  assert.deepEqual(disk.exportD64(), image());
  assert.equal(diskName(Uint8Array.of(65, 0xa0, 0x41, 0x5c, 160)), "A\\xA0A\\x5C");
});

test("ranges split at the PRG header and each sector link, with exact reverse links through EOF", () => {
  const directory = inspect(image()), file = uniqueFile(directory, "P")!;
  const spans = fileRange(file, 0, 512);
  assert.deepEqual(spans.map(s => [s.offset, s.payloadOffset, s.length, s.sectorOffset, s.imageOffset]), [
    [0, undefined, 2, 2, first + 2], [2, 0, 252, 4, first + 4], [254, 252, 2, 2, second + 2],
  ]);
  const joined = spans.flatMap(s => [...directory.image.slice(s.imageOffset, s.imageOffset + s.length)]);
  assert.deepEqual(joined, [...readC64File(directory, file)]);
  assert.deepEqual(spans.map(s => payloadAddress(file.address, s.payloadOffset)), [undefined, 0x4000, 0x40fc]);
  assert.equal(payloadAddress(0xff03, spans[2]!.payloadOffset), 0xffff);
  assert.equal(payloadAddress(0xff04, spans[2]!.payloadOffset), undefined);
  for (const span of spans) for (let i = 0; i < span.length; i++) {
    const back = fileAt(directory, span.imageOffset + i)!;
    assert.equal(back.file, file);
    assert.equal(back.offset, span.offset + i);
  }
  for (const byte of [first, first + 1, second, second + 1, second + 4, second + 255, bam]) {
    assert.equal(fileAt(directory, byte), undefined);
  }
  assert.deepEqual(fileRange(file, 253, 2).map(s => [s.imageOffset, s.length]), [[first + 255, 1], [second + 2, 1]]);
  for (const [start, count] of [[256, 1], [-1, 1], [0, 0], [1, 1.5], [2, Infinity]] as const) {
    assert.deepEqual(fileRange(file, start, count), []);
  }
  const seq = image();
  seq[entry] = 0x81;
  const [data] = fileRange(inspect(seq).files[0]!, 0, 4);
  assert.deepEqual([data!.payloadOffset, data!.length], [0, 4]);
});

test("an ambiguous filename cannot link a physical sector to a different directory entry", () => {
  const bytes = image();
  bytes.set(bytes.slice(entry, entry + 30), directory + 2);
  bytes[directory + 3] = 16;
  bytes[directory + 30] = 1;
  bytes.set([0, 4, 1, 2, 3], sectorOffset(16, 0));
  const volume = inspect(bytes);
  assert.equal(uniqueFile(volume, "P"), undefined);
  assert.equal(fileAt(volume, first + 2), undefined);
  assert.ok(volume.files.every(f => !f.issues.length));
});

test("incomplete or corrupt allocation cannot silently identify bytes of another file", () => {
  for (const link of [[17, 0], [18, 4], [36, 0], [21, 19], [0, 0]]) {
    const bytes = image();
    bytes.set(link, second);
    const index = inspect(bytes), file = index.files[0]!;
    assert.ok(file.issues.length);
    assert.equal(fileByte(file, 2), undefined);
    assert.deepEqual(fileRange(file, 2, 8), []);
    assert.equal(fileAt(index, first + 4), undefined);
    assert.throws(() => readC64File(index, file));
  }
  const bytes = image();
  bytes.set([18, 1], last);
  assert.equal(inspect(bytes).warnings.length, 1);
  bytes.set([0, 255], last);
  bytes.set([0x81, 21, 12, 66], directory + 2);
  bytes[directory + 30] = 1;
  assert.ok(inspect(bytes).files.every(file => file.issues.some(message => message.includes("Shared"))));
  bytes[directory + 2] = 1;
  const [pending, closed] = inspect(bytes).files;
  assert.equal(pending!.chain.length, 0);
  assert.equal(closed!.issues.length, 0);
  bytes[entry] = 0x84;
  assert.match(inspect(bytes).files[1]!.issues[0]!, /Unsupported/);
});

const point = { name: "P", direction: "read", offset: 254, enabled: true } as const;

test("saved Drive 8 stops reject invalid offsets, directions and preferences", () => {
  const load = { ...point, direction: "load" };
  assert.deepEqual(decodeFileStops(JSON.stringify([load, { ...load, offset: 0 }, { ...load, offset: 1 }])), [load]);
  assert.equal(fileStopName("pos1"), "POS1");
  assert.equal(fileStopName("test\\xa0"), "TEST\\xA0");
  assert.equal(fileStopName("A".repeat(17)), undefined);
  assert.deepEqual(decodeFileStops("not JSON"), []);
  assert.deepEqual(decodeFileStops(JSON.stringify([point, null, {}, { ...point, offset: -1 }, { ...point, offset: 0.5 },
    { ...point, offset: 0x30000 }, { ...point, direction: "execute" }, { ...point, enabled: 1 }])), [point]);
});

test("Drive 8 reads require a successful DOS read job and the complete matching sector after restore", async () => {
  const program = new Uint8Array(0x4000);
  program.set([0xa9, 1, 0xa0, 2, 0x99, 0, 0], 0x3967); // LDA #1, LDY #2, STA $0000,Y
  program.set([0x67, 0xf9], 0x3ffc);
  const drive = await RomImage.verify(program, romImages.dos, async () => romImages.dos.sha256);
  const roms = { ...firmware, drive }, session = createC64Session(roms), unit = session.bus.drive!;
  const bytes = image();
  unit.mount(new D64(bytes, "test.d64"));
  unit.write(2, 0x80);
  unit.write(10, 21);
  unit.write(11, 12);
  for (let i = 0; i < 256; i++) unit.write(0x500 + i, bytes[second + i]!);
  const saved = session.snapshot();
  const watches = createC64FileWatches();
  watches.set([point]);
  function replay(job = 0x80, corrupt = false, disk = bytes) {
    const bus = createC64Session(roms, saved).bus;
    const drive = bus.drive!;
    if (disk !== bytes) drive.mount(new D64(disk, "other.d64"));
    drive.write(2, job);
    if (corrupt) drive.write(0x5ff, 42);
    watches.reset(bus);
    for (let i = 0; i < 3; i++) drive.step();
    return watches.hit;
  }
  assert.equal(replay(0xa0), undefined); // VERIFY
  assert.equal(replay(0x80, true), undefined);
  const duplicate = bytes.slice();
  duplicate.set(bytes.slice(entry, entry + 30), directory + 2);
  duplicate[directory + 3] = 16;
  assert.equal(replay(0x80, false, duplicate), undefined);
  const hit = replay()!;
  assert.deepEqual([hit.value, hit.driveAddress, hit.ramAddress, hit.imageOffset], [0xad, 0x502, 0x40fc, second + 2]);
  watches.set([{ ...point, enabled: false }]);
  assert.equal(replay(), undefined);
});
