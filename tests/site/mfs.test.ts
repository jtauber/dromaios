import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { inspectMfs } from "../../site/interactive/mfs.js";

function fragmentedDisk() {
  const disk = Buffer.alloc(800 * 512), mdb = 1024;
  disk.writeUInt16BE(0xd2d7, mdb);
  disk.writeUInt16BE(4, mdb + 14);
  disk.writeUInt16BE(2, mdb + 16);
  disk.writeUInt16BE(8, mdb + 18);
  disk.writeUInt32BE(1024, mdb + 20);
  disk.writeUInt16BE(6, mdb + 28);
  // Blocks 2–5 have links $001, $000, $000, $002. The file order is 5, 2.
  disk.set([0, 0x10, 0, 0, 0, 2], mdb + 64);
  const entry = 5 * 512; // The preceding directory sector has no files.
  disk[entry] = 0x80;
  disk.set([4, 0x43, 0x61, 0x66, 0x8e], entry + 50); // “Café” in MacRoman.
  disk.writeUInt16BE(5, entry + 22);
  disk.writeUInt32BE(1028, entry + 24);
  disk.writeUInt32BE(2048, entry + 28);
  disk.set([0xa1, 0xa2], 14 * 512 - 2);
  disk.set([0xb1, 0xb2, 0xb3, 0xb4, 0xcd], 6 * 512);
  return disk;
}

test("MFS follows packed links across fragmented blocks, splitting at sectors and stopping at logical EOF", () => {
  const disk = fragmentedDisk(), volume = inspectMfs(disk), file = volume.files[0]!;
  assert.equal(file.name, "Café");
  assert.equal(file.directoryOffset, 2560);
  assert.deepEqual(volume.locate(file.resource, 0, 8), { blocks: [], spans: [] });
  const { blocks, spans } = volume.locate(file.data, 1022, 8);
  assert.deepEqual(blocks, [5, 2]);
  assert.deepEqual(spans, [
    { forkOffset: 1022, block: 5, sector: 13, sectorOffset: 510, imageOffset: 7166, bytes: Uint8Array.of(0xa1, 0xa2) },
    { forkOffset: 1024, block: 2, sector: 6, sectorOffset: 0, imageOffset: 3072, bytes: Uint8Array.of(0xb1, 0xb2, 0xb3, 0xb4) },
  ]);
  assert.deepEqual(volume.locate(file.data, 511, 2).spans.map(s => [s.sector, s.sectorOffset]), [[12, 511], [13, 0]]);
  assert.throws(() => volume.locate(file.data, 1028, 8), /outside/);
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
});
