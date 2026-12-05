import assert from "node:assert/strict";

export const sourceEntry = 0x83a, copyEntry = 0x9b0; // Both entries fit in directory sector 4.
const mdb = 2 * 512;

export function nameAt(image: Buffer, entry: number) {
  return image.subarray(entry + 51, entry + 51 + image[entry + 50]!).toString("latin1");
}

// File count, next file number and free allocation blocks in the master directory block.
export function volumeCounts(disk: Buffer) {
  return [disk.readUInt16BE(mdb + 12), disk.readUInt32BE(mdb + 30), disk.readUInt16BE(mdb + 34)];
}

export function allocationMap(image: Buffer) {
  const size = Math.ceil(image.readUInt16BE(mdb + 18) * 3 / 2);
  return image.subarray(mdb + 64, mdb + 64 + size);
}

export function allocationLink(map: Buffer, block: number) {
  const index = block - 2, pair = map.readUInt16BE(Math.floor(3 * index / 2));
  return index % 2 ? pair & 0xfff : pair >>> 4;
}

/** Follow the packed 12-bit MFS links on the exported medium, independently of the guest File Manager. */
export function readFork(image: Buffer, entry: number, fork: "data" | "resource") {
  const descriptor = entry + (fork === "data" ? 22 : 32);
  const length = image.readUInt32BE(descriptor + 2), allocated = image.readUInt32BE(descriptor + 6);
  const blockSize = image.readUInt32BE(mdb + 20), firstSector = image.readUInt16BE(mdb + 28);
  const allocationCount = image.readUInt16BE(mdb + 18);
  const map = allocationMap(image);
  const blocks: number[] = [], parts: Buffer[] = [];
  let block = image.readUInt16BE(descriptor);
  while (block !== 1) { // 1 terminates an allocated chain. Both forks of System are nonempty.
    assert.ok(block >= 2 && block < allocationCount + 2 && !blocks.includes(block), `Invalid MFS link ${block}`);
    blocks.push(block);
    const index = block - 2, start = firstSector * 512 + index * blockSize;
    parts.push(image.subarray(start, start + blockSize));
    block = allocationLink(map, block);
  }
  assert.equal(allocated, blocks.length * blockSize);
  assert.ok(length <= allocated);
  return { blocks, bytes: Buffer.concat(parts).subarray(0, length) };
}
