import { intersectBytes, splitBytes } from "./byte-ranges.js";

/** Read-only DOS 2+ BPB / FAT12 inspection for a diskette or primary DOS partition.
 * Layout and packed entries follow Microsoft's FAT on-disk format specification.
 * No filesystem operations are substituted for guest DOS or BIOS calls.
 */
export interface Fat12Bytes {
  readonly length: number;
  at(index: number): number | undefined;
  slice(start: number, end: number): Uint8Array | readonly number[];
}
export interface DosPartition {
  readonly slot: number;
  readonly active: boolean;
  readonly type: number;
  readonly start: number;
  readonly sectors: number;
}
export interface Fat12Entry {
  readonly name: string;
  readonly directory: string;
  readonly path: string;
  readonly kind: "file" | "directory" | "volume";
  readonly attributes: number;
  readonly offset: number;
  readonly size: number;
  readonly firstCluster: number;
  readonly clusters: readonly number[];
  readonly ending: string;
  readonly issues: readonly string[];
}
export interface Fat12Volume {
  /** All physical byte offsets include the partition start. DOS directory sectors do not. */
  readonly offset: number;
  readonly directories: ReadonlyMap<string, readonly Fat12Entry[]>;
  readonly byOffset: ReadonlyMap<number, Fat12Entry>;
  readonly sectorsPerCluster: number;
  readonly fatOffsets: readonly number[];
  readonly fatBytes: number;
  readonly rootOffset: number;
  readonly dataOffset: number;
  readonly clusterCount: number;
  readonly fat: readonly number[];
  readonly entries: readonly Fat12Entry[];
  /** Volume-wide checks only. Each entry must also have a valid chain. */
  readonly allocationSafe: boolean;
  readonly warnings: readonly string[];
}
export interface Fat12Region {
  readonly drive: "A" | "C";
  readonly kind: "directory" | "fat" | "data";
  readonly label: string;
  readonly offset: number;
  readonly length: number;
  readonly fileOffset?: number;
  readonly fileBytes?: number;
  readonly cluster?: number;
}
const hex = (value: number) => value.toString(16).toUpperCase().padStart(3, "0");

function invalid(message: string): never { throw new Error(`Cannot inspect FAT12: ${message}`); }

function reader(bytes: Fat12Bytes) {
  const byte = (offset: number) => bytes.at(offset)!;
  const word = (at: number) => byte(at) + byte(at + 1) * 256;
  const dword = (at: number) => word(at) + word(at + 2) * 65536;
  return { byte, word, dword };
}

/** Adjacent 12-bit links share a byte. A link can straddle two sectors of either FAT. */
export function fat12Link(bytes: Pick<Fat12Bytes, "at">, start: number, cluster: number): number {
  const at = start + Math.floor(cluster * 3 / 2);
  const pair = bytes.at(at)! + bytes.at(at + 1)! * 256;
  return cluster & 1 ? pair >>> 4 : pair & 0xfff;
}

/** Keep MBR slot numbers even when slots are empty. Never follow extended partitions. */
export function dosPartitions(bytes: Fat12Bytes): DosPartition[] {
  const { byte, word, dword } = reader(bytes);
  if (bytes.length < 512 || bytes.length % 512 || word(510) !== 0xaa55) invalid("missing or invalid master boot record.");
  const partitions: DosPartition[] = [];
  for (let slot = 1; slot <= 4; slot++) {
    const at = 446 + (slot - 1) * 16;
    const type = byte(at + 4), flag = byte(at), start = dword(at + 8), sectors = dword(at + 12);
    if (!type) continue;
    if ((flag !== 0 && flag !== 128) || !start || !sectors || start + sectors > bytes.length / 512) invalid(`invalid partition ${slot}.`);
    if (partitions.some(p => p.start < start + sectors && start < p.start + p.sectors)) invalid("overlapping primary partitions.");
    partitions.push({ slot, type, active: flag === 128, start, sectors });
  }
  return partitions;
}

export function inspectFat12Partition(bytes: Fat12Bytes, slot: number): Fat12Volume {
  const partition = dosPartitions(bytes).find(p => p.slot === slot);
  if (partition?.type !== 1) invalid("select a primary DOS FAT12 partition (type 01).");
  return inspectVolume(bytes, partition.start * 512, partition.sectors, 0xf8);
}

/** Only the offline Windows media builder reads 720 KiB distribution disks. */
export function inspectFat12(bytes: Fat12Bytes, sizeKiB: 360 | 720 = 360): Fat12Volume {
  if (bytes.length !== sizeKiB * 1024) invalid(`expected a whole ${sizeKiB} KiB disk image.`);
  return inspectVolume(bytes, 0, sizeKiB * 2, sizeKiB === 360 ? 0xfd : 0xf9);
}

function inspectVolume(bytes: Fat12Bytes, base: number, sectors: number, media: number): Fat12Volume {
  const { byte, word, dword } = reader(bytes);
  const sectorsPerCluster = byte(base + 13), reserved = word(base + 14), copies = byte(base + 16);
  const rootEntries = word(base + 17), totalSectors = word(base + 19), fatBytes = word(base + 22) * 512;
  if (word(base + 11) !== 512 || !totalSectors || totalSectors > sectors || (!base && totalSectors !== sectors)) {
    invalid("BPB sector count or sector size does not match the volume.");
  }
  if (!sectorsPerCluster || sectorsPerCluster > 128 || (sectorsPerCluster & (sectorsPerCluster - 1))) invalid("invalid sectors per cluster.");
  if (!reserved || copies < 1 || copies > 2 || !rootEntries || !fatBytes) invalid("invalid reserved, FAT or root-directory size.");
  const fatOffsets = Array.from({ length: copies }, (_, i) => base + reserved * 512 + i * fatBytes);
  const rootOffset = base + reserved * 512 + copies * fatBytes;
  const dataOffset = rootOffset + Math.ceil(rootEntries * 32 / 512) * 512;
  const clusterCount = Math.floor((base + totalSectors * 512 - dataOffset) / (sectorsPerCluster * 512));
  if (clusterCount < 1 || clusterCount >= 4085) invalid("regions overlap or leave no FAT12 data clusters.");
  if (Math.floor((clusterCount + 1) * 3 / 2) + 2 > fatBytes) invalid("FAT cannot address the declared data region.");
  const fat = Array.from({ length: clusterCount + 2 }, (_, cluster) => fat12Link(bytes, fatOffsets[0]!, cluster));
  if (byte(base + 21) !== media || fat[0] !== (0xf00 | media) || fat[1]! < 0xff8) invalid(`missing media descriptor or reserved FAT entries.`);
  const allocationWarnings: string[] = [];
  const copiesDiffer = fatOffsets.slice(1).some(offset => {
    for (let i = 0; i < fatBytes; i++) if (byte(offset + i) !== byte(fatOffsets[0]! + i)) return true;
    return false;
  });
  if (copiesDiffer) {
    allocationWarnings.push("FAT copies differ; allocation chains below use FAT 1. A write may be incomplete.");
  }
  const owners = new Map<number, string>();
  function chain(first: number, path: string): { clusters: number[]; ending: string; issues: string[] } {
    const clusters: number[] = [], seen = new Set<number>();
    if (!first) return { clusters, ending: "empty", issues: [] };
    let cluster = first;
    for (;;) {
      let error: string | undefined;
      if (cluster === 0) error = "free cluster";
      else if (cluster === 1 || (cluster >= 0xff0 && cluster <= 0xff6)) error = "reserved cluster";
      else if (cluster === 0xff7) error = "bad cluster";
      else if (cluster < 2 || cluster > clusterCount + 1) error = "cluster outside the data region";
      else if (seen.has(cluster)) error = "allocation cycle";
      if (error) return { clusters, ending: `$${hex(cluster)}`, issues: [`${error} at $${hex(cluster)}.`] };
      const owner = owners.get(cluster);
      if (owner) {
        allocationWarnings.push(`Cluster ${cluster} is shared by ${owner} and ${path}.`);
        return { clusters, ending: `shared ${cluster}`, issues: ["Cross-linked allocation."] };
      }
      owners.set(cluster, path);
      clusters.push(cluster); seen.add(cluster);
      const next = fat[cluster]!;
      if (next >= 0xff8) return { clusters, ending: `end $${hex(next)}`, issues: [] };
      cluster = next;
    }
  }
  const namePart = (at: number, count: number, firstName = false) => Array.from({ length: count }, (_, i) => {
    const byte = bytes.at(at + i)!, value = firstName && i === 0 && byte === 5 ? 0xe5 : byte;
    return value >= 0x20 && value <= 0x7e ? String.fromCharCode(value) : `\\x${value.toString(16).toUpperCase().padStart(2, "0")}`;
  }).join("").trimEnd();
  // Walk each allocated directory cluster at most once, including fragmented directories.
  const directories = new Map<string, Fat12Entry[]>(), byOffset = new Map<number, Fat12Entry>();
  const pending = [{ directory: "\\", starts: [rootOffset], slots: rootEntries }];
  let longNames = 0;
  for (const { directory, starts, slots } of pending) {
    const children: Fat12Entry[] = [];
    directories.set(directory, children);
    for (let index = 0; index < slots * starts.length; index++) {
      const offset = starts[Math.floor(index / slots)]! + (index % slots) * 32;
      const first = byte(offset), attributes = byte(offset + 11);
      if (!first) break;
      if (first === 0xe5) continue;
      if ((attributes & 0x3f) === 0x0f) { longNames++; continue; }
      const kind = attributes & 8 ? "volume" : attributes & 16 ? "directory" : "file";
      const extension = namePart(offset + 8, 3);
      const name = kind === "volume" ? namePart(offset, 11, true) : namePart(offset, 8, true) + (extension ? "." + extension : "");
      if (name === "." || name === "..") continue;
      const path = directory + name;
      const firstCluster = word(offset + 26), size = dword(offset + 28);
      const allocation = kind === "volume" ? { clusters: [], ending: "label", issues: [] as string[] } : chain(firstCluster, path);
      const allocated = allocation.clusters.length * sectorsPerCluster * 512;
      if (kind === "file" && Math.ceil(size / (sectorsPerCluster * 512)) !== allocation.clusters.length) {
        allocation.issues.push(size > allocated ? "File size exceeds the observed allocation." : "Allocation extends beyond the file's required clusters.");
      }
      if (kind === "volume" && (firstCluster || size)) allocation.issues.push("Volume label has nonzero cluster or size fields.");
      if (kind === "directory" && !firstCluster) allocation.issues.push("Subdirectory has no allocation chain.");
      if (attributes & 0xc0) allocation.issues.push("Reserved directory attribute bits are set.");
      const entry: Fat12Entry = { name, directory, path, kind, attributes, offset, size, firstCluster, ...allocation };
      children.push(entry);
      byOffset.set(offset, entry);
      if (kind === "directory" && !entry.issues.length) {
        if (path.length > 255) { allocationWarnings.push("Directory path too long to follow."); continue; }
        pending.push({ directory: path + "\\", slots: sectorsPerCluster * 16,
          starts: entry.clusters.map(cluster => dataOffset + (cluster - 2) * sectorsPerCluster * 512) });
      }
    }
  }
  const entries = directories.get("\\")!;
  // Long-name slots describe a short entry. Skipping them loses no cluster claims.
  const warnings = [...allocationWarnings];
  if (longNames) warnings.push(`${longNames} long-name entries omitted; DOS short names are shown.`);
  return { offset: base, directories, byOffset, sectorsPerCluster, fatOffsets, fatBytes, rootOffset, dataOffset,
    clusterCount, fat, entries, allocationSafe: !allocationWarnings.length, warnings };
}

/** Byte ranges describe the selected snapshot's allocation, not ownership at an earlier transfer. */
export function fat12FileRegions(volume: Fat12Volume, entry: Fat12Entry): Fat12Region[] {
  const drive = volume.offset ? "C" : "A";
  const regions: Fat12Region[] = [{ drive, kind: "directory", label: "Directory entry", offset: entry.offset, length: 32 }];
  const clusterBytes = volume.sectorsPerCluster * 512;
  for (const [index, cluster] of entry.clusters.entries()) {
    for (const [copy, offset] of volume.fatOffsets.entries()) regions.push({ drive, kind: "fat", label: `FAT ${copy + 1} · cluster ${cluster}`,
      offset: offset + Math.floor(cluster * 3 / 2), length: 2, cluster });
    regions.push({ drive, kind: "data", label: `Cluster ${cluster}`, cluster, offset: volume.dataOffset + (cluster - 2) * clusterBytes,
      length: clusterBytes, ...(entry.kind === "file" && { fileOffset: index * clusterBytes,
        fileBytes: Math.min(clusterBytes, Math.max(0, entry.size - index * clusterBytes)) }) });
  }
  return regions;
}

export function readFat12File(bytes: Fat12Bytes, volume: Fat12Volume, entry: Fat12Entry): Uint8Array {
  if (entry.kind !== "file" || entry.issues.length) throw new Error("Cannot read an incomplete or invalid file allocation.");
  const result = new Uint8Array(entry.size);
  for (const region of fat12FileRegions(volume, entry)) if (region.kind === "data") {
    result.set(bytes.slice(region.offset, region.offset + region.fileBytes!), region.fileOffset);
  }
  return result;
}

/** Clip file allocation to a logical byte range; retain sector boundaries for navigation. */
export function fat12FileSectors(regions: readonly Fat12Region[], offset: number, length: number): Fat12Region[] {
  return regions.flatMap(region => {
    if (region.fileOffset === undefined) return [];
    const range = intersectBytes(offset, length, region.fileOffset, region.fileBytes!);
    if (!range) return [];
    const image = region.offset + range.offset - region.fileOffset;
    const result: Fat12Region[] = [];
    for (const part of splitBytes(image, range.length, 512)) {
      result.push({ ...region, ...part, fileOffset: range.offset + part.offset - image, fileBytes: part.length });
    }
    return result;
  });
}

/** Find the live directory slot or file byte containing a physical image byte. */
export function fat12Locate(volume: Fat12Volume, offset: number): { entry: Fat12Entry; fileOffset?: number } | undefined {
  const slot = volume.byOffset.get(offset - offset % 32);
  if (slot) return { entry: slot };
  const relative = offset - volume.dataOffset, size = volume.sectorsPerCluster * 512;
  if (relative < 0 || !volume.allocationSafe) return;
  const cluster = 2 + Math.floor(relative / size);
  for (const entry of volume.byOffset.values()) {
    const index = entry.clusters.indexOf(cluster);
    if (index < 0 || entry.issues.length) continue;
    const fileOffset = index * size + relative % size;
    if (entry.kind === "file" && fileOffset < entry.size) return { entry, fileOffset };
    return { entry }; // Directory contents or slack have no corresponding file byte.
  }
}
