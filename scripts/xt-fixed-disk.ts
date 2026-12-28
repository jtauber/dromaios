import { createHash } from "node:crypto";
import { setFat12, type DiskFile } from "./xt-floppy.ts";

/** Stage files in allocation order on a copy of the clean MS-DOS 3.30 XT disk. */
export function xtFixedDisk(dos: Buffer) {
  if (createHash("sha256").update(dos).digest("hex") !== "f6a3a4ccaea4010c718d360dfea5e95936ecd90e51442d5d902353b350344d9d")
    throw new Error("Expected the freshly formatted DOS 3.30 XT-C.IMG.");

  // Partition at LBA 17. Two eight-sector FATs, 512 root entries, eight sectors per cluster.
  const disk = Buffer.from(dos);
  const fat = disk.subarray(18 * 512, 26 * 512), root = disk.subarray(34 * 512, 66 * 512);
  const clusterBytes = 8 * 512;
  let next = 23; // IO.SYS, MSDOS.SYS and COMMAND.COM occupy clusters 2–22.

  function allocate(length: number) {
    const first = next;
    next += Math.ceil(length / clusterBytes);
    const start = 66 * 512 + (first - 2) * clusterBytes;
    if (start + length > disk.length) throw new Error("Files exceed XT fixed disk capacity.");
    for (let n = first; n < next; n++) setFat12(fat, n, n + 1 === next ? 0xfff : n + 1);
    return { cluster: length ? first : 0, bytes: disk.subarray(start, start + length) };
  }

  function file({ entry, contents }: DiskFile): Buffer {
    const { cluster, bytes } = allocate(contents.length);
    bytes.set(contents);
    const result = Buffer.from(entry);
    result.writeUInt16LE(cluster, 26);
    result.writeUInt32LE(contents.length, 28);
    return result;
  }

  function folder(name: string, count: number, date = 0) {
    function directoryEntry(label: string, cluster: number) {
      const entry = Buffer.alloc(32);
      entry.write(label.padEnd(11), "ascii");
      entry[11] = 0x10;
      entry.writeUInt16LE(date, 24);
      entry.writeUInt16LE(cluster, 26);
      return entry;
    }
    const { cluster, bytes } = allocate((count + 2) * 32);
    bytes.set(directoryEntry(".", cluster));
    bytes.set(directoryEntry("..", 0), 32);
    return { entry: directoryEntry(name, cluster), children: bytes.subarray(64) };
  }

  function finish(...entries: Buffer[]): Buffer {
    root.set(Buffer.concat(entries), 3 * 32);
    disk.set(fat, 26 * 512);
    return disk;
  }

  return { file, folder, finish };
}
