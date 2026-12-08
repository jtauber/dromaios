import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { hex } from "./hex.js";
import { macRamOffset, ramLong, ramPointer, ramWord } from "./mac128k-inspection.js";
import { inspectMfs } from "./mfs.js";

const macRoman = new TextDecoder("macintosh");

interface ScrapEntry {
  readonly type: string;
  readonly offset: number;
  readonly payload: Uint8Array;
}

type DeskScrap =
  | { kind: "uninitialized" }
  | { kind: "empty" }
  | { kind: "memory"; handle: number; start: number; size: number; entries: ScrapEntry[] }
  | { kind: "disk"; file: string; size: number; entries: ScrapEntry[] };

/** Each type and longword length precedes a payload padded to an even byte count. */
export function scrapEntries(bytes: Uint8Array): ScrapEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries: ScrapEntry[] = [];
  for (let at = 0; at < bytes.length;) {
    const offset = at + 8;
    if (offset > bytes.length) throw new RangeError("Incomplete clipboard entry header.");
    const size = view.getUint32(at + 4), end = offset + size;
    const next = end + size % 2;
    if (next > bytes.length) throw new RangeError("Clipboard entry extends beyond the desk scrap.");
    entries.push({ type: macRoman.decode(bytes.subarray(at, at + 4)), offset, payload: bytes.subarray(offset, end) });
    at = next;
  }
  return entries;
}

export function scrapPreview({ type, payload }: ScrapEntry): string {
  if (type === "TEXT") {
    return macRoman.decode(payload.subarray(0, 80)).replaceAll("\r", "\n") + (payload.length > 80 ? "…" : "");
  }
  if (type === "PICT" && payload.length >= 10) {
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const width = view.getInt16(8) - view.getInt16(4), height = view.getInt16(6) - view.getInt16(2);
    if (width >= 0 && height >= 0) return `${width} × ${height} picture`;
  }
  return Array.from(payload.subarray(0, 8), byte => hex(byte, 2)).join(" ") + (payload.length > 8 ? " …" : "");
}

/** Read the public desk scrap without calling the guest Scrap Manager or touching the IWM bus. */
export function inspectMacClipboard(board: Mac128k): DeskScrap {
  if (board.via.overlay()) return { kind: "uninitialized" };
  const state = ramWord(board, 0x96a), size = ramLong(board, 0x960);
  const master = ramPointer(board, 0x964), name = ramPointer(board, 0x96c);
  if (state >= 0x8000 || (!state && !size && !master && !name)) return { kind: "uninitialized" };
  if (!size) return { kind: "empty" };

  // A non-null handle can hold the live scrap even when the requested storage is disk.
  if (master || state > 0) {
    const handle = master ? macRamOffset(board, master, 4) : undefined;
    if (handle === undefined) throw new Error("Desk scrap handle is unavailable in RAM.");
    const pointer = ramPointer(board, handle), start = pointer ? macRamOffset(board, pointer, size) : undefined;
    if (start === undefined) throw new Error("Desk scrap bytes are unavailable in RAM.");
    const bytes = Uint8Array.from({ length: size }, (_, i) => board.ram.read(start + i));
    return { kind: "memory", handle, start, size, entries: scrapEntries(bytes) };
  }

  const at = name ? macRamOffset(board, name, 1, false) : undefined;
  if (at === undefined) throw new Error("Desk scrap filename is unavailable.");
  const length = board.ram.read(at);
  if (!length || at + 1 + length > board.ram.size) throw new Error("Invalid desk scrap filename.");
  const filename = macRoman.decode(Uint8Array.from({ length }, (_, i) => board.ram.read(at + 1 + i)));
  const disk = board.iwm.disk;
  if (!disk) throw new Error(`Insert the disk containing ${filename}.`);
  const volume = inspectMfs(disk.snapshot());
  const file = volume.files.find(file => file.name.toLowerCase() === filename.toLowerCase());
  if (!file) throw new Error(`${filename} is missing from the mounted disk.`);
  if (file.data.length < size) throw new Error(`${file.name} does not yet contain all ${size} desk scrap bytes.`);
  return { kind: "disk", file: file.name, size, entries: scrapEntries(volume.readFork(file.data).subarray(0, size)) };
}
