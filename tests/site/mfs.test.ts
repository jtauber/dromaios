import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compareMfsForks, inspectMfs } from "../../site/interactive/mfs.js";
import { inspectMacMenu } from "../../site/interactive/mac-menu.js";
import { compareResidentResource, compareStackResource, inspectMacResources, locateStackResource } from "../../site/interactive/mac-resources.js";
import { fragmentedDisk } from "./mfs-fixture.js";

test("the MFS block view follows fragmented ownership through padding and both packed link positions", () => {
  const image = fragmentedDisk(), disk = inspectMfs(image);
  const head = disk.allocation(5)!, tail = disk.allocation(2)!;
  assert.deepEqual([head.sector, head.imageOffset, head.mapIndex, head.link], [12, 6144, 4, 2]);
  assert.deepEqual([head.owner!.offset, head.owner!.length], [0, 1024]);
  assert.deepEqual([tail.sector, tail.imageOffset, tail.mapIndex, tail.link], [6, 3072, 0, 1]);
  assert.deepEqual(tail.owner, { file: disk.files[0], fork: "data", offset: 1024, length: 4 });
  assert.equal(tail.bytes()[4], 0xcd);
  assert.equal(disk.fileAt(tail.imageOffset + 4), undefined);
  assert.ok(disk.isFree(9));
  assert.equal(disk.allocation(9)!.owner, undefined);
  for (const n of [1, 2.5, 10, NaN]) assert.equal(disk.allocation(n), undefined);

  image.writeUInt32BE(1024, 5 * 512 + 24);
  assert.equal(inspectMfs(image).allocation(2)!.owner!.length, 0);
  image[1089] = 0; // The chain still claims block 2 but the map says free.
  const damaged = inspectMfs(image);
  assert.equal(damaged.isFree(2), false);
  assert.match(damaged.allocation(2)!.problem!, /chain/);
  assert.equal(damaged.allocation(2)!.owner, undefined);
  image[1089] = 0x10; image[1090] = 1;
  assert.match(inspectMfs(image).allocation(3)!.problem!, /without a directory owner/);
});

test("MFS follows packed links across fragmented blocks, splitting at sectors and stopping at logical EOF", () => {
  const disk = fragmentedDisk(), volume = inspectMfs(disk), file = volume.files[0]!;
  assert.equal(file.name, "Café");
  assert.equal(file.directoryOffset, 2560);
  assert.deepEqual(volume.locate(file.resource, 0, 8), { blocks: [], spans: [] });
  const { blocks, spans } = volume.locate(file.data, 1022, 8);
  assert.deepEqual(blocks, [5, 2]);
  assert.deepEqual(volume.readFork(file.data).slice(1022), Uint8Array.of(0xa1, 0xa2, 0xb1, 0xb2, 0xb3, 0xb4));
  assert.deepEqual(spans, [
    { forkOffset: 1022, block: 5, sector: 13, sectorOffset: 510, imageOffset: 7166, bytes: Uint8Array.of(0xa1, 0xa2) },
    { forkOffset: 1024, block: 2, sector: 6, sectorOffset: 0, imageOffset: 3072, bytes: Uint8Array.of(0xb1, 0xb2, 0xb3, 0xb4) },
  ]);
  assert.deepEqual(volume.locate(file.data, 511, 2).spans.map(s => [s.sector, s.sectorOffset]), [[12, 511], [13, 0]]);
  assert.throws(() => volume.locate(file.data, 1028, 8), /outside/);
});

test("driver offsets resolve through a fragmented MFS fork and exclude metadata and slack", () => {
  const disk = fragmentedDisk(), volume = inspectMfs(disk), file = volume.files[0]!;
  for (const offset of [0, 511, 512, 1022, 1024, 1027]) {
    const { imageOffset } = volume.locate(file.data, offset, 1).spans[0]!;
    assert.deepEqual(volume.fileAt(imageOffset), { file, fork: "data", offset });
  }
  for (const at of [-1, 0, 5 * 512, 6 * 512 + 4, 8 * 512, disk.length]) assert.equal(volume.fileAt(at), undefined);
  disk.copyWithin(5 * 512 + 32, 5 * 512 + 22, 5 * 512 + 32);
  disk.fill(0, 5 * 512 + 22, 5 * 512 + 32);
  const other = inspectMfs(disk);
  assert.deepEqual(other.fileAt(6 * 512 + 2), { file: other.files[0], fork: "resource", offset: 1026 });
});

test("overlapping MFS forks remain readable but cannot identify or edit a shared byte", () => {
  const disk = fragmentedDisk(), entry = 5 * 512;
  disk.copyWithin(entry + 32, entry + 22, entry + 32);
  const volume = inspectMfs(disk), file = volume.files[0]!;
  assert.equal(volume.fileAt(0x1800), undefined);
  assert.equal(volume.fileAt(0xc00), undefined);
  assert.match(volume.conflicts.get(5)!, /Café.*data.*resource/);
  assert.equal(volume.allocation(5)!.owner, undefined);
  assert.match(volume.allocation(5)!.problem!, /shared/);
  for (const fork of [file.data, file.resource]) {
    assert.equal(volume.locate(fork, 0, 1).spans[0]!.imageOffset, 0x1800);
    assert.throws(() => volume.copyWithByte(fork, 0, 1), /shared/i);
  }
});

test("MFS checks ownership of entire blocks across files, including a shared tail's padding", () => {
  const disk = fragmentedDisk(), second = 5 * 512 + 56;
  disk[second] = 0x80;
  disk.set([1, 66], second + 50);
  disk.writeUInt16BE(2, second + 22);
  disk.writeUInt32BE(8, second + 24);
  disk.writeUInt32BE(1024, second + 28);
  const volume = inspectMfs(disk);
  assert.equal(volume.fileAt(0xc00), undefined);
  assert.equal(volume.fileAt(0xc06), undefined);
  assert.match(volume.conflicts.get(2)!, /Café.*B/);
  assert.deepEqual(volume.fileAt(0x1800), { file: volume.files[0], fork: "data", offset: 0 });
});

test("MFS compares both forks by name across disks independently of file number, layout and padding", () => {
  const source = fragmentedDisk(), copy = Buffer.from(source), entry = 5 * 512;
  const volume = inspectMfs(source), file = volume.files[0]!;
  const compare = () => compareMfsForks(volume, file, inspectMfs(copy));
  copy.writeUInt32BE(42, entry + 18);
  // Move the last four logical bytes to block 3 and change only a padding byte.
  copy.set([0, 0x10, 1, 0, 0, 3], 1024 + 64);
  copy.set([0xb1, 0xb2, 0xb3, 0xb4, 0xff], 8 * 512);
  assert.deepEqual(compare(), { number: 42, data: { length: 1028, otherLength: 1028, firstDifference: undefined },
    resource: { length: 0, otherLength: 0, firstDifference: undefined } });
  copy[8 * 512 + 2] = 0;
  assert.equal(compare()!.data.firstDifference, 1026);
  copy.writeUInt32BE(1026, entry + 24);
  assert.deepEqual(compare()!.data, { length: 1028, otherLength: 1026, firstDifference: 1026 });
  copy.writeUInt16BE(2, entry + 32);
  copy.writeUInt32BE(1, entry + 34);
  copy.writeUInt32BE(1024, entry + 38);
  assert.equal(compare()!.resource.firstDifference, 0);
  copy[entry + 51] = 0x42;
  assert.equal(compare(), undefined);
});

test("a one-byte disk edit follows fragmented forks and leaves the original intact", () => {
  const disk = fragmentedDisk(), volume = inspectMfs(disk), file = volume.files[0]!;
  const copy = volume.copyWithByte(file.data, 1024, 0x31);
  assert.equal(copy[6 * 512], 0x31);
  assert.equal(disk[6 * 512], 0xb1);
  assert.deepEqual(inspectMfs(copy).copyWithByte(file.data, 1024, 0xb1), Uint8Array.from(disk));
  assert.throws(() => volume.copyWithByte(file.resource, 0, 0), /empty/);
  assert.throws(() => volume.copyWithByte(file.data, 1028, 0), /outside/);
  for (const byte of [-1, 0.5, 256]) assert.throws(() => volume.copyWithByte(file.data, 0, byte), /byte/);
});

test("a standard MENU keeps item numbers and shortcut offsets across variable-length MacRoman strings", () => {
  const header = Buffer.alloc(14);
  header.writeInt16BE(-7);
  const payload = Buffer.concat([header, Buffer.from([
    4, 67, 97, 102, 0x8e,                 // Café
    1, 45, 0, 0, 0, 0,                   // Separator, no shortcut.
    2, 71, 111, 1, 71, 2, 1,             // Go, Command-G.
    1, 88, 0, 0x1b, 9, 0,                // A submenu uses the key field.
    0,
  ])]);
  assert.deepEqual(inspectMacMenu(payload), { id: -7, title: "Café", definition: 0, items: [
    { name: "-", keyOffset: 22, shortcut: undefined },
    { name: "Go", keyOffset: 29, shortcut: "G" },
    { name: "X", keyOffset: 35, shortcut: undefined },
  ] });
  for (let end = 0; end < payload.length; end++) assert.throws(() => inspectMacMenu(payload.subarray(0, end)), /MENU/);
  payload.writeInt16BE(42, 6);
  assert.deepEqual(inspectMacMenu(payload), { id: -7, title: "Café", definition: 42, items: [] });
  assert.deepEqual(inspectMacMenu(Buffer.alloc(16)).items, []);
});

test("incomplete or corrupt MFS structures cannot map a fork into unrelated image bytes", () => {
  const disk = fragmentedDisk();
  assert.throws(() => inspectMfs(disk.subarray(0, 1500)), /geometry/);
  const file = inspectMfs(disk).files[0]!;
  for (const link of [0, 1, 5, 10]) {
    disk[1024 + 69] = link;
    assert.throws(() => inspectMfs(disk).locate(file.data, 1022, 8), /allocation chain/);
  }
  disk.writeUInt16BE(0, 1024);
  assert.throws(() => inspectMfs(disk), /signature/);
});

test("the System resource fork maps its header and resource map to their System Disk sectors", {
  skip: !process.env.MAC128_DISK && "Set MAC128_DISK to the original System Disk.",
}, () => {
  const image = readFileSync(process.env.MAC128_DISK!), volume = inspectMfs(image);
  assert.equal(volume.name, "System Disk");
  const file = volume.files.find(file => file.name === "System")!;
  assert.deepEqual([file.directoryOffset, file.resource.length], [0x83a, 137728]);
  const header = volume.locate(file.resource, 0, 16).spans[0]!;
  assert.deepEqual([header.block, header.sector, header.imageOffset], [12, 36, 0x4800]);
  assert.equal(Buffer.from(header.bytes).toString("hex"), "000001000002120000021100000006ea");
  const init = volume.locate(file.resource, 0x212de, 8).spans[0]!;
  assert.deepEqual([init.block, init.sector, init.imageOffset], [144, 301, 0x25ade]);
  assert.equal(Buffer.from(init.bytes).toString("hex"), "494e49540002060a"); // INIT type entry in the resource map.
  const resources = inspectMacResources(volume.readFork(file.resource)).get("INIT")!;
  assert.deepEqual([...resources.resources.keys()], [0, 1, 2]);
  const first = resources.resources.get(0)!;
  assert.deepEqual([resources.typeOffset, first.referenceOffset, first.payloadOffset], [0x212de, 0x21826, 0x104]);
  assert.deepEqual(Buffer.from(first.payload), image.subarray(0x4904, 0x4904 + 650));

  const finder = volume.files.find(file => file.name === "Finder")!;
  const code = inspectMacResources(volume.readFork(finder.resource)).get("CODE")!;
  assert.deepEqual([...code.resources.keys()], [0, 1, 2, 3]);
  for (const [id, imageOffset, size] of [[0, 0x26504, 432], [1, 0x266b8, 3704], [2, 0x27534, 710], [3, 0x277fe, 32298]] as const) {
    const resource = code.resources.get(id)!;
    assert.equal(volume.locate(finder.resource, resource.payloadOffset, 1).spans[0]!.imageOffset, imageOffset);
    assert.deepEqual(Buffer.from(resource.payload), image.subarray(imageOffset, imageOffset + size));
  }
});

test("resource references use signed IDs, 24-bit data offsets and bounds within each declared area", () => {
  const data = 0x100, map = 0x10200, fork = Buffer.alloc(map + 50);
  fork.writeUInt32BE(data, 0); fork.writeUInt32BE(map, 4);
  fork.writeUInt32BE(0x10008, 8); fork.writeUInt32BE(50, 12);
  fork.writeUInt16BE(28, map + 24); fork.writeUInt16BE(50, map + 26);
  fork.write("TEST", map + 30);
  fork.writeUInt16BE(10, map + 36); // Reference list relative to the type list at +28.
  fork.writeInt16BE(-123, map + 38); fork.writeUInt16BE(0xffff, map + 40);
  fork.writeUInt32BE(0x50010000, map + 42); // Attributes $50, data offset $010000.
  fork.writeUInt32BE(4, data + 0x10000); fork.write("data", data + 0x10004);
  const resource = inspectMacResources(fork).get("TEST")!.resources.get(-123)!;
  assert.equal(resource.referenceOffset, map + 38);
  assert.equal(Buffer.from(resource.payload).toString(), "data");
  assert.equal(resource.name, undefined);
  fork.writeUInt16BE(0, map + 40);
  assert.throws(() => inspectMacResources(fork), /name length/);
  fork.writeUInt16BE(0xffff, map + 40);
  fork.writeUInt32BE(5, data + 0x10000);
  assert.throws(() => inspectMacResources(fork), /payload/);
  fork.writeUInt16BE(11, map + 36);
  assert.throws(() => inspectMacResources(fork), /reference list/);
  fork.writeUInt16BE(0xffff, map + 28);
  assert.equal(inspectMacResources(fork).size, 0);
});

test("the stack handle identifies the open map even when an earlier map has the same type and ID", () => {
  const disk = fragmentedDisk(), entry = 5 * 512;
  disk.writeUInt32BE(9, entry + 18);
  disk.copy(disk, entry + 32, entry + 22, entry + 32); // Reuse the fragmented chain for the resource fork.
  disk.fill(0, entry + 22, entry + 32);
  const fork = disk.subarray(12 * 512), map = 0x100;
  fork.writeUInt32BE(16, 0); fork.writeUInt32BE(map, 4);
  fork.writeUInt32BE(8, 8); fork.writeUInt32BE(50, 12);
  fork.copy(fork, map, 0, 16); // The map starts with a copy of the fork header.
  fork.writeUInt32BE(4, 16); fork.write("data", 20);
  fork.writeUInt16BE(28, map + 24); fork.writeUInt16BE(50, map + 26);
  fork.write("TEST", map + 30); fork.writeUInt16BE(10, map + 36); fork.writeInt16BE(-123, map + 38);
  fork.writeUInt16BE(0xffff, map + 40);
  const bytes = Buffer.alloc(0x2000), table = 0x1000, first = 0x1100, second = 0x1200;
  bytes.writeUInt32BE(table, 0x34e); bytes.writeUInt16BE(62, table);
  bytes.writeUInt32BE(9, table + 2); bytes.writeUInt16BE(5, table + 8); bytes.writeUInt32BE(1028, table + 10);
  bytes.writeUInt32BE(0x800, 0xa50); bytes.writeUInt32BE(first, 0x800); bytes.writeUInt32BE(second, 0x804);
  for (const address of [first, second]) {
    fork.copy(bytes, address, map, map + 50);
    bytes.writeUInt16BE(2, address + 20);
  }
  bytes.writeUInt32BE(0x804, first + 16);
  bytes.writeUInt32BE(0x1400, first + 46);
  bytes.writeUInt32BE(0x1500, second + 46);
  bytes.writeUInt32BE(0x1500, 0x1800);
  const stack = { address: 0x1800, ram: { size: bytes.length, read: (at: number) => bytes[at]! } };
  const volume = inspectMfs(disk), find = () => locateStackResource(stack, volume, { type: "TEST", id: -123 });
  assert.deepEqual(find(), { file: "Café", type: "TEST", id: -123, offset: 0 });
  const resident = (file: string) => compareResidentResource(stack.ram, volume, file, { type: "TEST", id: -123 });
  bytes.writeUInt32BE(0x20001600, 0x1400);
  bytes.write("data", 0x1600);
  assert.equal(resident("Other"), undefined);
  assert.deepEqual(resident("Café"), { handle: 0x1400, master: 0x20001600, start: 0x1600, mismatch: -1 });
  bytes[0x1602] = 0;
  assert.equal(resident("Café")?.mismatch, 2);
  bytes.writeUInt32BE(0x1600, 0x1800); // A later call reused the stack result slot.
  assert.equal(find(), undefined);
  const fromHistory = () => locateStackResource(stack, volume, { type: "TEST", id: -123 }, 0x1500);
  assert.deepEqual(fromHistory(), { file: "Café", type: "TEST", id: -123, offset: 0 });
  bytes.writeUInt32BE(0x1500, 0x1800);
  bytes.writeUInt16BE(6, table + 8); // Same file number on a different disk.
  assert.equal(find(), undefined);
  assert.equal(fromHistory(), undefined);
  bytes.writeUInt16BE(5, table + 8);
  // Finder grows its live map and shifts the reference list away from its on-disk offset.
  bytes.copy(bytes, second + 46, second + 38, second + 50);
  bytes.writeUInt32BE(0x140, second + 4);
  bytes.writeUInt32BE(58, second + 12);
  bytes.writeUInt16BE(58, second + 26);
  bytes.writeUInt16BE(18, second + 36);
  assert.deepEqual(find(), { file: "Café", type: "TEST", id: -123, offset: 0 });
  bytes.writeUInt32BE(1, second + 50); // Same type and ID, different data offset.
  assert.equal(find(), undefined);
  bytes.writeUInt32BE(0, second + 50);
  bytes.writeUInt32BE(0x800, second + 16); // Cyclic map list with no matching handle.
  bytes.writeUInt32BE(0, second + 54);
  assert.equal(find(), undefined);
});

test("resource comparison follows the returned handle and reports the first differing byte or an unavailable pointer", () => {
  const bytes = Buffer.alloc(32), ram = { size: bytes.length, read: (at: number) => bytes[at]! };
  bytes.writeUInt32BE(8, 0); bytes.writeUInt32BE(0xa0000010, 8);
  bytes.set([0x60, 0, 2, 0x7e], 16);
  const stack = { ram, address: 0 }, payload = Uint8Array.of(0x60, 0, 2, 0x7e);
  assert.deepEqual(compareStackResource(stack, payload), { handle: 8, master: 0xa0000010, start: 16, mismatch: -1 });
  bytes[19] = 0;
  assert.equal(compareStackResource(stack, payload).mismatch, 3);
  bytes.writeUInt32BE(30, 8);
  assert.throws(() => compareStackResource(stack, payload), /beyond/);
  bytes.writeUInt32BE(0, 8);
  assert.throws(() => compareStackResource(stack, payload), /resident/);
  bytes.writeUInt32BE(31, 0);
  assert.throws(() => compareStackResource(stack, payload), /aligned/);
});
