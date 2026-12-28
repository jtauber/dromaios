import { XtFixedIo, type XtIo } from "../../src/machines/8088/pc-xt/io.js";
import { dosPartitions, inspectFat12, inspectFat12Partition, type DosPartition, type Fat12Bytes, type Fat12Volume } from "./fat12.js";

export type XtFileDrive = "A" | "C";

export function xtDiskImage(io: XtIo, drive: XtFileDrive): Fat12Bytes | null {
  return drive === "A" ? io.inspectDiskette() : io instanceof XtFixedIo ? io.inspectFixedDisk() : null;
}

/** With more than one candidate, never infer C: from a matching filename. */
export function xtDosPartition(partitions: readonly DosPartition[]): DosPartition | undefined {
  const active = partitions.filter(p => p.active);
  if (active.length) return active.length === 1 && active[0]!.type === 1 ? active[0] : undefined;
  const dos = partitions.filter(p => p.type === 1 || p.type === 4 || p.type === 6);
  return dos.length === 1 && dos[0]!.type === 1 ? dos[0] : undefined;
}

// Both controllers change the inspection key on a media change or committed write.
// Reuse only parsed metadata. A DOS return never retains the live image.
const cache = new WeakMap<Fat12Bytes, Map<number, Fat12Volume>>();
export function xtFat12(image: Fat12Bytes, drive: XtFileDrive, slot?: number): Fat12Volume {
  if (drive === "C") {
    slot ??= xtDosPartition(dosPartitions(image))?.slot;
    if (!slot) throw new Error("Cannot identify a unique primary FAT12 partition for Drive C.");
  } else slot = 0;
  let volumes = cache.get(image);
  if (!volumes) { volumes = new Map(); cache.set(image, volumes); }
  let volume = volumes.get(slot);
  if (!volume) {
    volume = slot ? inspectFat12Partition(image, slot) : inspectFat12(image);
    volumes.set(slot, volume);
  }
  return volume;
}
