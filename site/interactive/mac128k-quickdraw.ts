import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { macRamOffset, macRect, ramPointer, ramWord, type MacRect } from "./mac128k-inspection.js";
import type { MacPoint } from "./mac128k-pointer.js";

/** CurA5 → application globals → address of QuickDraw's thePort → GrafPort. */
export function macDrawingPort(board: Mac128k): number | undefined {
  if (board.via.overlay()) return;
  let at = 0x904;
  for (const length of [4, 4, 32]) {
    const pointer = ramPointer(board, at);
    const next = pointer ? macRamOffset(board, pointer, length) : undefined;
    if (next === undefined) return;
    at = next;
  }
  return at;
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
  const screen = rowBytes === 64 && macRamOffset(board, base, 1) === board.via.screenBase();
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
