import { macScreenBase, type Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { hex } from "./hex.js";
import { systemFontNames } from "./mac-resources.js";
import { decodeMacRoman, macRamOffset, macRect, ramPointer, ramSignedWord, ramText, ramWord, type MacRect } from "./mac128k-inspection.js";
import type { MacPoint } from "./mac128k-pointer.js";

/** At a QuickDraw call A5 addresses the globals. Elsewhere A5 may be scratch, so use CurA5. */
export function macDrawingPort(board: Mac128k, a5?: number): number | undefined {
  if (board.via.overlay()) return;
  const globals = (a5 ?? ramPointer(board, 0x904)) & 0xffffff;
  const at = globals ? macRamOffset(board, globals, 4) : undefined;
  if (at === undefined) return;
  const thePort = ramPointer(board, at);
  const slot = thePort ? macRamOffset(board, thePort, 4) : undefined;
  if (slot === undefined) return;
  const port = ramPointer(board, slot);
  return port ? macRamOffset(board, port, 32) : undefined;
}

/** Without a separate range, the pointer addresses a Pascal length byte. */
export interface MacTextLayout {
  readonly pointer: number;
  readonly range?: { readonly firstByte: number; readonly byteCount: number };
  readonly stackBytes: number;
  readonly styles: readonly string[];
}

/** Sample the request before the caller can reuse the GrafPort. Styles modify a base bitmap. */
export function macDrawingFont(board: Mac128k, port: number, styles: readonly string[]) {
  if (port + 76 > board.ram.size) return;
  const font = ramSignedWord(board, port + 68), face = board.ram.read(port + 70), size = ramSignedWord(board, port + 74);
  const family = font === 1 ? ramSignedWord(board, 0x984) : font; // ApFontID
  const points = size || 12;
  const fonts = systemFontNames(board.ram);
  const name = fonts?.get(family * 128) || `Family ${family}`;
  const active = styles.filter((_, bit) => face & (1 << bit));
  if (face & 0x80) active.push("$80");
  const id = family * 128 + points;
  const length = board.ram.read(0xad8); // SysResName is a Str19.
  const bitmap = points > 0 && points <= 127 && fonts?.has(id) && length > 0 && length <= 19
    ? { file: ramText(board, 0xad9, length), id } : undefined;
  return {
    font: { name: "font", slot: port + 68, value: font === 1 ? `${name} (application)` : name },
    size: { name: "size", slot: port + 74, value: `${points} pt${size ? "" : " (default)"}` },
    style: { name: "style", slot: port + 70, value: active.join(" + ") || "plain" },
    bitmap,
  };
}

/** Each displayed character, including a quoted control byte, is one original FONT index. */
export function macGlyphLabels(bytes: Uint8Array): string[] {
  return Array.from(decodeMacRoman(bytes), (char, i) => {
    const code = bytes[i]!;
    return code < 32 || code === 127 ? `⟨$${hex(code, 2)}⟩` : char;
  });
}

export function macDrawingText(board: Mac128k, stack: number, layout: MacTextLayout) {
  const args = macRamOffset(board, stack, layout.stackBytes);
  if (args === undefined) return;
  const pointer = ramPointer(board, args + layout.pointer);
  if (!pointer) return;
  const buffer = macRamOffset(board, pointer, 1, false);
  if (buffer === undefined) return;
  const { range } = layout;
  const first = range ? ramSignedWord(board, args + range.firstByte) : 1;
  const count = range ? ramSignedWord(board, args + range.byteCount) : board.ram.read(buffer);
  const start = buffer + first;
  if (first < 0 || count < 0 || start + count > board.ram.size) return;
  // Keep history bounded even for large DrawText buffers.
  const bytes = Uint8Array.from({ length: Math.min(count, 255) }, (_, i) => board.ram.read(start + i));
  return { start, count, bytes };
}

export interface MacBitmap {
  readonly address: number;
  readonly base: number;
  readonly rowBytes: number;
  readonly bounds: MacRect;
  /** Local coordinates of the upper-left screen pixel, only for the active screen bitmap. */
  readonly origin?: MacPoint;
}

export function macBitmap(board: Mac128k, address: number): MacBitmap {
  const base = ramPointer(board, address), rowBytes = ramWord(board, address + 4);
  const bounds = macRect(board, address + 6);
  const screen = rowBytes === 64 && macRamOffset(board, base, 1) === macScreenBase(board);
  return { address, base, rowBytes, bounds, origin: screen ? { x: bounds[1], y: bounds[0] } : undefined };
}

export interface MacDrawingRect {
  readonly role: "Paint" | "Fill" | "Source" | "Destination";
  readonly address: number;
  readonly bounds: MacRect;
  readonly bitmap?: MacBitmap;
}

/** Packed, most significant bit first. Copy small images before the guest reuses its buffers. */
export interface MacBitPreview {
  readonly width: number;
  readonly height: number;
  readonly bytes: Uint8Array;
}

export function macBitPreview(board: Mac128k, base: number, rowBytes: number, width: number, height: number): MacBitPreview | undefined {
  const stride = Math.ceil(width / 8);
  if (width < 1 || height < 1 || width > 32 || height > 32 || rowBytes < stride) return;
  const start = macRamOffset(board, base, (height - 1) * rowBytes + stride, false);
  if (start === undefined) return;
  const bytes = Uint8Array.from({ length: stride * height }, (_, i) =>
    board.ram.read(start + Math.floor(i / stride) * rowBytes + i % stride));
  return { width, height, bytes };
}
