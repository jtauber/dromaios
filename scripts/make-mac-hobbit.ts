import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

// Only this HFS release has the two contiguous fork extents used below.
const [, , source, target] = process.argv;
if (!source || !target) throw new Error("Usage: node scripts/make-mac-hobbit.ts TheHobbit_1_1.dsk adventure.img");
const hfs = readFileSync(source);
if (createHash("sha256").update(hfs).digest("hex") !== "0e0059327e2fe3d16c65745833a8026b26025b5990eb50845f2d139103797a3a") {
  throw new Error("Expected the original 800 KiB TheHobbit_1_1.dsk.");
}

// A non-bootable 400 KiB MFS volume. Leave sectors 0–1 blank, 2–3 for the
// master directory and allocation map, 4–15 for files and 798–799 reserved.
const disk = Buffer.alloc(400 * 1024);
const mdb = 2 * 512, entry = 4 * 512, firstSector = 16, blockSize = 1024, blocks = 391;
const date = 0x9d912ec0;
disk.writeUInt16BE(0xd2d7, mdb);
disk.writeUInt32BE(date, mdb + 2);
disk.writeUInt32BE(date, mdb + 6);
disk.writeUInt16BE(1, mdb + 12); // One file
disk.writeUInt16BE(4, mdb + 14);
disk.writeUInt16BE(12, mdb + 16);
disk.writeUInt16BE(blocks, mdb + 18);
disk.writeUInt32BE(blockSize, mdb + 20);
disk.writeUInt32BE(8192, mdb + 24); // File growth increment
disk.writeUInt16BE(firstSector, mdb + 28);
disk.writeUInt32BE(3, mdb + 30); // Next file number
disk.write("\x09Adventure", mdb + 36);

disk[entry] = 0x80;
disk.write("APPLHOBB", entry + 2);
disk.writeUInt16BE(0x2000, entry + 10);
disk.writeUInt32BE(2, entry + 18);
disk.writeUInt32BE(date, entry + 42);
disk.writeUInt32BE(date, entry + 46);
disk.write("\x06Hobbit", entry + 50);

let used = 0;
function copyFork(descriptor: number, sector: number, length: number) {
  const count = Math.ceil(length / blockSize);
  disk.writeUInt16BE(used + 2, descriptor);
  disk.writeUInt32BE(length, descriptor + 2);
  disk.writeUInt32BE(count * blockSize, descriptor + 6);
  hfs.copy(disk, firstSector * 512 + used * blockSize, sector * 512, sector * 512 + length);
  // MFS packs two 12-bit links into three bytes, high nibble first.
  for (let i = 0; i < count; i++, used++) {
    const link = i + 1 === count ? 1 : used + 3;
    const index = mdb + 64 + Math.floor(used * 3 / 2);
    const bits = used % 2 ? link : link << 4;
    disk.writeUInt16BE(disk.readUInt16BE(index) | bits, index);
  }
}
copyFork(entry + 22, 0x89, 236927); // Data
copyFork(entry + 32, 0x29, 48655); // Resources
disk.writeUInt16BE(blocks - used, mdb + 34);
writeFileSync(target, disk, { flag: "wx" });
