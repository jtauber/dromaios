import { xtFixedDiskSectorSize as size, type XtFixedDiskView, type XtSectorCommit } from "../../src/machines/8088/pc-xt/fixed-disk.js";
import type { XtFixedDiskTransfer } from "../../src/machines/8088/pc-xt/io.js";
import type { DosCall } from "./xt-dos-services.js";
import type { Fat12Entry, Fat12Volume } from "./fat12.js";
import { fat12Link } from "./fat12.js";
import { xtFat12 } from "./xt-fat12.js";

export type XtSectorStop = "off" | "all" | "changed" | { readonly sector: number };

export interface XtSectorWrite extends XtSectorCommit {
  readonly sector: number;
  readonly changes: readonly { index: number; before: number; after: number }[];
  readonly address: number;
  readonly call?: DosCall;
  readonly cs: number;
  readonly ip: number;
}

export function sectorStopMatches(stop: XtSectorStop, write: XtSectorWrite) {
  return typeof stop === "object" ? write.sector === stop.sector
    : stop === "all" || (stop === "changed" && write.changes.length > 0);
}

/** Keep only the original bytes of each sector. One save can include many unrelated WIN.INI writes. */
export class XtSectorWrites {
  #history: XtSectorWrite[] = [];
  get history(): readonly XtSectorWrite[] { return this.#history; }
  stop: XtSectorStop = "off";

  clear() { this.#history = []; }

  record(image: XtFixedDiskView, dma: XtFixedDiskTransfer, cpu: { cs: number; ip: number }, call?: DosCall) {
    const field = image.lastWrite;
    if (!field || dma.bufferOnly || dma.direction !== "memory-to-disk" || dma.offset !== field.offset + size - 1) return;
    const last = this.#history[0];
    if (last?.medium === field.medium && field.number === last.number) return;
    if (last && (last.medium !== field.medium || last.number + 1 !== field.number)) this.clear();
    const changes = [];
    for (const [index, before] of field.before.entries()) {
      const after = image.at(field.offset + index)!;
      if (before !== after) changes.push({ index, before, after });
    }
    const write = { ...field, sector: field.offset / size, address: dma.address, cs: cpu.cs, ip: cpu.ip, call, changes };
    this.#history.unshift(write);
    if (this.#history.length > 128) this.#history.pop();
    return write;
  }

  /** Refuse an export if a write was missed, the checkpoint changed or the disk was exchanged. */
  imageAfter(image: XtFixedDiskView, write: XtSectorWrite) {
    const current = image.lastWrite;
    if (!current || current.medium !== write.medium || current.number !== this.#history[0]?.number) return;
    const index = this.#history.indexOf(write);
    if (index < 0) return;
    const copy = image.slice(0, image.length);
    for (const newer of this.#history.slice(0, index)) copy.set(newer.before, newer.offset);
    return copy;
  }
}

function directoryAt(volume: Fat12Volume, offset: number) {
  if (offset >= volume.rootOffset && offset < volume.dataOffset) return "\\";
  if (offset < volume.dataOffset) return;
  const cluster = 2 + Math.floor((offset - volume.dataOffset) / (size * volume.sectorsPerCluster));
  for (const entry of volume.byOffset.values()) {
    if (entry.kind === "directory" && entry.clusters.includes(cluster)) return entry.path;
  }
}

function describe(entry?: Fat12Entry) {
  return entry ? `${entry.name} · cluster ${entry.firstCluster} · ${entry.size} bytes` : "unused";
}

/** Decode the chosen instant. During a rename two directory slots can claim the same cluster. */
export function inspectXtSectorWrite(write: XtSectorWrite, image: Uint8Array) {
  const { offset, before, changes } = write;
  const at = (index: number) => index >= offset && index < offset + size ? before[index - offset] : image.at(index);
  const prior = { length: image.length, at,
    slice: (start: number, end: number) => Uint8Array.from({ length: end - start }, (_, i) => at(start + i)!) };
  const details: string[] = [];
  let volume;
  try { volume = xtFat12(image, "C"); }
  catch { return { role: "Raw sector", details, warnings: ["No readable primary FAT12 volume."] }; }
  const { warnings, fatOffsets, fatBytes } = volume;
  const copy = fatOffsets.findIndex(start => start <= offset && offset < start + fatBytes);
  if (copy !== -1) {
    const start = fatOffsets[copy]!;
    for (let cluster = 2; cluster < volume.clusterCount + 2; cluster++) {
      const old = fat12Link(prior, start, cluster), next = fat12Link(image, start, cluster);
      if (old !== next) details.push(`Cluster ${cluster} · ${old} → ${next}`);
    }
    return { role: `FAT ${copy + 1}`, details, warnings };
  }
  const directory = directoryAt(volume, offset);
  if (directory) {
    let old;
    try { old = xtFat12(prior, "C"); } catch { /* The earlier directory may have been incomplete. */ }
    for (const index of new Set(changes.map(c => Math.floor(c.index / 32)))) {
      const at = offset + index * 32;
      const from = old && describe(old.byOffset.get(at)), to = describe(volume.byOffset.get(at));
      details.push(`Slot ${index} · ${from === to ? to + " · metadata" : (from ?? "unknown") + " → " + to}`);
    }
    return { role: `Directory C:${directory}`, details, warnings };
  }
  const cluster = 2 + Math.floor((offset - volume.dataOffset) / (size * volume.sectorsPerCluster));
  if (cluster < 2 || cluster >= volume.clusterCount + 2) return { role: "Outside allocation area", details, warnings };
  for (const entry of volume.byOffset.values()) {
    if (entry.firstCluster === cluster || entry.clusters.includes(cluster)) details.push(`C:${entry.path}`);
  }
  if (!details.length) details.push("No directory entry identifies this cluster yet.");
  return { role: `Data cluster ${cluster}`, details, warnings };
}
