export function fragmentedDisk() {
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
