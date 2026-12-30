import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { checkUnsigned } from "../../src/components/validation.js";
import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacDrive } from "../../src/machines/68000/mac-128k/floppy.js";
import { intersectBytes } from "./byte-ranges.js";
import { hex } from "./hex.js";
import type { DiskRequest } from "./mac128k-disk-io.js";
import { macRamOffset, mountedMacDisk } from "./mac128k-inspection.js";
import { inspectMfs } from "./mfs.js";

type Volume = ReturnType<typeof inspectMfs>;
export interface MacFileIdentity {
  readonly drive: MacDrive;
  readonly volume: string;
  readonly created: number;
  readonly number: number;
  readonly name: string;
}
export interface MacFileByte extends MacFileIdentity {
  readonly fork: "data" | "resource";
  readonly offset: number;
}
export type MacFileAction = "read" | "write" | "file-read" | "file-write";
type ByteCondition = MacFileByte & { readonly direction: MacFileAction };
export type MacCreationWatch = Omit<MacFileByte, "number"> & { readonly direction: "create" };
type ChangeWatch = (MacFileIdentity & { readonly direction: "changes" })
  | (Omit<MacFileIdentity, "number"> & { readonly direction: "filename" });
type Condition = ByteCondition | MacCreationWatch | ChangeWatch;
type Point = Condition & { readonly enabled: boolean };
export interface MacFileHit {
  readonly point: ByteCondition;
  readonly imageOffset: number;
  readonly address: number;
  readonly value: number;
}

export function macFileLabel(point: Condition) {
  if (point.direction === "filename") return `Watch filename · ${point.drive} · ${point.volume} / ${point.name} · both forks`;
  if (point.direction === "changes") return `Watch changes · ${point.drive} · ${point.volume} / ${point.name} · file ${point.number} · both forks`;
  const action = point.direction === "create" ? "Watch creation" : point.direction === "file-read" ? "Watch Read"
    : point.direction === "file-write" ? "Watch Write" : "Sector " + point.direction;
  return `${action} · ${point.drive} · ${point.volume} / ${point.name} · ${point.fork} +$${hex(point.offset, 4)}`;
}

function key(point: Condition) {
  if (point.direction === "filename") return JSON.stringify([point.drive, point.volume, point.created, point.name, point.direction]);
  if (point.direction === "changes") return JSON.stringify([point.drive, point.volume, point.created, point.number, point.direction]);
  const { drive, volume, created, name, fork, offset, direction } = point;
  return JSON.stringify([drive, volume, created, direction === "create" ? null : point.number, name, fork, offset, direction]);
}

function validate(values: readonly Point[]): Point[] {
  if (!Array.isArray(values) || values.length > 64) throw new RangeError("Keep at most 64 file stops.");
  const seen = new Set<string>();
  return values.map(value => {
    const { drive, volume, created, name, direction, enabled } = value;
    checkUnsigned("Volume creation date", created, 0xffffffff);
    if (direction === "create" || direction === "filename") {
      if ("number" in value || !name?.trim() || name.includes(":")) throw new TypeError("Enter a Macintosh filename.");
    } else checkUnsigned("MFS file number", value.number, 0xffffffff);
    if ((drive !== "internal" && drive !== "external")
      || !["read", "write", "file-read", "file-write", "create", "changes", "filename"].includes(direction) || typeof enabled !== "boolean"
      || typeof volume !== "string" || volume.length > 27 || typeof name !== "string" || !name || name.length > 255) {
      throw new TypeError("Invalid MFS file stop.");
    }
    const identity = { drive, volume, created, name, enabled };
    let point: Point;
    if (direction === "filename") {
      point = { ...identity, direction };
    } else if (direction === "changes") {
      if (!value.number) throw new TypeError("Select an existing file.");
      point = { ...identity, number: value.number, direction };
    } else {
      const { offset, fork } = value;
      checkUnsigned("Fork offset", offset, Mac400kDisk.size - 1);
      if (fork !== "data" && fork !== "resource") throw new TypeError("Invalid MFS fork.");
      point = direction === "create" ? { ...identity, fork, offset, direction }
        : { ...identity, fork, offset, number: value.number, direction };
    }
    const id = key(point);
    if (seen.has(id)) throw new Error("File stops must be distinct.");
    seen.add(id);
    return point;
  });
}

/** Re-resolve the logical byte after a restore or a write. Neither a saved sector nor a filename is an identity. */
export function macFileLocation(volume: Volume, point: MacFileByte) {
  if (volume.name !== point.volume || volume.created !== point.created) return;
  const matches = volume.files.filter(file => file.number === point.number || file.name === point.name);
  const file = matches[0];
  if (matches.length !== 1 || !file || file.name !== point.name || file.number !== point.number) return;
  const fork = file[point.fork];
  if (point.offset >= fork.length) return;
  try {
    const [span] = volume.locate(fork, point.offset, 1).spans;
    if (span && volume.fileAt(span.imageOffset)?.file === file) return span.imageOffset;
  } catch { /* An incomplete chain cannot establish ownership. */ }
}

export function createMacFileStops() {
  let points: readonly Point[] = [];
  let creations: readonly MacCreationWatch[] = [];
  let changes: readonly ChangeWatch[] = [];
  return {
    key, describe: macFileLabel, values: () => points,
    get creations() { return creations; },
    get changes() { return changes; },
    set(values: readonly Point[]) {
      points = validate(values);
      creations = points.flatMap(point => point.enabled && point.direction === "create" ? [point] : []);
      changes = points.flatMap(point => point.enabled && (point.direction === "changes" || point.direction === "filename") ? [point] : []);
    },
    decode(saved: string | null): Point[] {
      try { return validate(JSON.parse(saved ?? "[]")); }
      catch { return []; }
    },
    /** The caller's bytes can differ from the disk until the sector cache is flushed. */
    matchFile(board: Mac128k, volume: Volume, start: MacFileByte, buffer: number, count: number,
      direction: "file-read" | "file-write"): MacFileHit[] {
      const hits: MacFileHit[] = [];
      for (const point of points) {
        if (!point.enabled || point.direction !== direction || point.drive !== start.drive
          || point.number !== start.number || point.fork !== start.fork
          || !intersectBytes(start.offset, count, point.offset, 1)) continue;
        const imageOffset = macFileLocation(volume, point);
        if (imageOffset === undefined) continue;
        const address = buffer + point.offset - start.offset;
        hits.push({ point, imageOffset, address, value: board.ram.read(address) });
      }
      return hits;
    },
    /** Only a successful Sony completion proves a transfer. The enclosing file call can still be pending. */
    match(board: Mac128k, request: DiskRequest, status: number, count: number): MacFileHit[] {
      const { drive, medium, call, buffer, offset, requested } = request;
      if (!points.length || status !== 0 || !count || count > requested || !medium || offset + count > Mac400kDisk.size) return [];
      if (medium !== mountedMacDisk(board, drive)) return [];
      const direction = call.opcode === 0xa402 ? "read" : call.opcode === 0xa403 ? "write" : undefined;
      const active = points.filter((p): p is ByteCondition & { enabled: boolean } =>
        p.enabled && p.drive === drive && p.direction === direction);
      if (!active.length) return [];
      const image = medium.snapshot();
      let volume: Volume;
      try { volume = inspectMfs(image); }
      catch { return []; } // Blank or between directory updates.
      const hits: MacFileHit[] = [];
      for (const point of active) {
        const imageOffset = macFileLocation(volume, point);
        if (imageOffset === undefined || !intersectBytes(offset, count, imageOffset, 1)) continue;
        const address = macRamOffset(board, buffer + imageOffset - offset, 1, false);
        if (address !== undefined) hits.push({ point, imageOffset, address, value: image[imageOffset]! });
      }
      return hits;
    },
  };
}
