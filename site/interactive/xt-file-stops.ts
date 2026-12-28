import type { XtIo } from "../../src/machines/8088/pc-xt/io.js";
import { physical8088, xtHex as hex } from "./8088-disassembly.js";
import type { Fat12Bytes, Fat12Entry, Fat12Volume } from "./fat12.js";
import { dosFileRange, type createXtDosCalls, type DosCall } from "./xt-dos-services.js";
import type { DosFilePosition } from "./xt-dos-file-positions.js";
import { xtDiskImage, xtFat12, type XtFileDrive } from "./xt-fat12.js";
import type { XtBoundary } from "./xt-session.js";

export interface XtFileCondition {
  readonly kind: "file";
  readonly path: string;
  readonly offset: number;
  readonly phase: "dma" | "dos";
  readonly direction: "read" | "write";
}
export interface XtFileHit {
  readonly point: XtFileCondition;
  readonly detail: string;
  readonly imageOffset?: number;
  readonly pending?: boolean;
  readonly dmaAddress?: number;
  readonly programAddress?: number;
  readonly call?: DosCall;
  readonly source?: XtFileCondition;
}

type Calls = Pick<ReturnType<typeof createXtDosCalls>, "entries" | "openFiles">;
type Identity = NonNullable<DosFilePosition["disk"]>;

export function xtShortPath(path: string): string | undefined {
  if (typeof path !== "string" || path.length > 255 || !/^[AC]:\\/i.test(path)) return;
  const parts = path.slice(3).split("\\");
  if (parts.every(part => /^[!-~]+$/.test(part) && !/["*+,/:;<=>?\[\]|]/.test(part)
    && /^[^.]{1,8}(?:\.[^.]{1,3})?$/.test(part))) return path.toUpperCase();
}

export function fileStopLabel(point: XtFileCondition): string {
  return `${point.phase.toUpperCase()} ${point.direction} · ${point.path} +$${hex(point.offset, 4)}`;
}

function allocation(image: Fat12Bytes, drive: XtFileDrive, path: string) {
  let volume: Fat12Volume;
  try { volume = xtFat12(image, drive); }
  catch { return; } // Blank, unformatted or between filesystem updates.
  if (volume.warnings.length) return;
  const relative = path.slice(2);
  let entry: Fat12Entry | undefined;
  for (const candidate of volume.byOffset.values()) {
    if (candidate.path.toUpperCase() !== relative) continue;
    if (entry || candidate.kind !== "file" || candidate.issues.length) return;
    entry = candidate;
  }
  if (!entry) return;
  return { entry, volume };
}

function fileByte(volume: Fat12Volume, entry: Fat12Entry, offset: number): number | undefined {
  if (offset >= entry.size) return;
  const size = volume.sectorsPerCluster * 512;
  const cluster = entry.clusters[Math.floor(offset / size)];
  if (cluster !== undefined) return volume.dataOffset + (cluster - 2) * size + offset % size;
}

function identifies(slot: Identity | undefined, drive: XtFileDrive, volume: Fat12Volume, entry: Fat12Entry, image: Fat12Bytes): boolean {
  return !!slot && slot.drive === (drive === "C" ? 2 : 0) && volume.offset + slot.directory === entry.offset
    && slot.name === String.fromCharCode(...image.slice(entry.offset, entry.offset + 11))
    && (!entry.firstCluster || entry.firstCluster === slot.firstCluster);
}

/** DOS may have assigned a first cluster while the disk directory still says empty.
 * Only the live, guarded SFT can identify that cluster after restoring mid-transfer.
 * Do not infer subsequent clusters, a final size, or ownership from an old image offset.
 */
function pendingCluster(calls: Calls, drive: XtFileDrive, volume: Fat12Volume, entry: Fat12Entry, image: Fat12Bytes) {
  if (entry.firstCluster || entry.size) return;
  const positions = calls.openFiles();
  if (!positions) return;
  let cluster: number | undefined;
  const otherFiles = new Set<number>();
  for (const { disk } of positions) {
    if (!disk || disk.drive !== (drive === "C" ? 2 : 0)) continue;
    if (!identifies(disk, drive, volume, entry, image)) otherFiles.add(disk.firstCluster);
    else if (cluster !== undefined && cluster !== disk.firstCluster) return;
    else cluster = disk.firstCluster;
  }
  if (cluster === undefined || otherFiles.has(cluster) || cluster < 2 || cluster >= 0xff0 || cluster >= volume.fat.length) return;
  const next = volume.fat[cluster]!;
  if (next !== 0 && next < 0xff8 && (next < 2 || next >= volume.fat.length || next === cluster)) return;
  for (const e of volume.byOffset.values()) if (e.clusters.includes(cluster)) return;
  return volume.dataOffset + (cluster - 2) * volume.sectorsPerCluster * 512;
}

function programByte(call: DosCall, offset: number) {
  const range = call.result && dosFileRange(call, call.result);
  if (!range || !call.buffer || offset < range.offset || offset >= range.offset + range.length) return;
  return physical8088(call.buffer.segment, call.buffer.offset + offset - range.offset);
}

/** A close can flush a previous write. Only link an observed range on the same open handle. */
function closingWrite(calls: Calls, offset: number, matches: (disk?: Identity) => boolean) {
  const history = calls.entries();
  let file: DosFilePosition | undefined;
  for (let i = history.length - 1; i >= 0; i--) {
    const call = history[i]!;
    if (!file) {
      if (call.state !== "pending" || call.service.handles?.action !== "close") continue;
      if (!call.file || !matches(call.file.disk)) return;
      file = call.file;
      continue;
    }
    const action = call.service.handles?.action;
    if ((action === "open" || action === "temporary") && call.result?.file?.entry === file.entry && call.result.file.scope === file.scope) break;
    if (call.file?.entry !== file.entry || call.file.scope !== file.scope) continue;
    if (action === "close" || !matches(call.file.disk)) break;
    if (!matches(call.result?.file?.disk)) continue;
    if (call.service.buffer?.direction !== "input") continue;
    const programAddress = programByte(call, offset);
    if (programAddress !== undefined) return { call, programAddress };
  }
}

/** Resolve the pathname on the current medium, independently of optional trace recording. */
export function matchXtFile(point: XtFileCondition, io: XtIo, dma: XtBoundary["dma"], call?: DosCall, calls?: Calls): XtFileHit | undefined {
  const drive = point.path[0] as XtFileDrive, write = point.direction === "write", offset = point.offset;
  const rename = write && point.phase === "dma" && call?.service.handles?.action === "rename"
    && call.state === "returned" && call.result?.carry === false && call.newFilename?.toUpperCase() === point.path;
  if (point.phase === "dos") {
    if (call?.state !== "returned" || call.service.result.kind !== "count" || call.service.buffer?.direction !== (write ? "input" : "output")) return;
  } else if (!rename) {
    if (!dma || dma.channel !== (drive === "C" ? 3 : 2) || (dma.channel === 3 ? dma.bufferOnly : dma.formatId)
      || dma.direction !== (write ? "memory-to-disk" : "disk-to-memory") || dma.offset % 512 !== offset % 512) return;
  }
  const image = xtDiskImage(io, drive), found = image && allocation(image, drive, point.path);
  if (!image || !found) return;
  const { entry, volume } = found, imageOffset = fileByte(volume, entry, offset);
  const matches = (disk?: Identity) => identifies(disk, drive, volume, entry, image);
  if (point.phase === "dos" && call) {
    const programAddress = programByte(call, offset);
    const before = call.file?.disk, after = call.result?.file?.disk;
    if (programAddress === undefined || !before || !after || !matches(before) || !matches(after)) return;
    if (before.firstCluster && before.firstCluster !== after.firstCluster) return;
    const sample = write ? call.buffer : call.result?.buffer;
    const value = sample?.bytes[offset - call.file!.offset];
    const byte = value === undefined ? "" : " = $" + hex(value, 2);
    return { point, call, programAddress, imageOffset,
      detail: `${fileStopLabel(point)}${byte} · call #${call.id} returned · program RAM $${hex(programAddress, 5)}.` };
  }
  if (rename && call) {
    if (imageOffset === undefined) return;
    const path = call.filename && xtShortPath(call.filename);
    return { point, call, imageOffset, ...(path && path !== point.path && { source: { ...point, path } }),
      detail: `DOS rename · ${call.filename ?? "unknown source"} → ${point.path} · +$${hex(offset, 4)} = $${hex(image.at(imageOffset)!, 2)} at image +$${hex(imageOffset, 5)}. The new name is visible. No data DMA occurred at this stop.` };
  }
  if (!dma) return;
  if (imageOffset === undefined) {
    if (!write || !calls || offset >= volume.sectorsPerCluster * 512) return;
    const start = pendingCluster(calls, drive, volume, entry, image);
    if (start === undefined || dma.offset !== start + offset) return;
  } else if (imageOffset !== dma.offset) return;
  const buffered = write && calls ? closingWrite(calls, offset, matches) : undefined;
  const context = buffered ? ` During close · previous DOS write #${buffered.call.id} · program RAM $${hex(buffered.programAddress, 5)}.` : "";
  return { point, imageOffset: dma.offset, pending: imageOffset === undefined, dmaAddress: dma.address, ...buffered,
    detail: `${fileStopLabel(point)} = $${hex(dma.value, 2)} · DMA${dma.channel} · image +$${hex(dma.offset, 5)} ${write ? "←" : "→"} RAM $${hex(dma.address, 5)}.`
      + (imageOffset === undefined ? " First cluster from the open DOS file. Directory update pending." : "") + context };
}
