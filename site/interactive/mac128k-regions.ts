import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { inspectMacWindows, macRamOffset, ramPointer, ramWord, readMacStorage } from "./mac128k-inspection.js";
import type { MacPoint } from "./mac128k-pointer.js";

type Rect = readonly [top: number, left: number, bottom: number, right: number];
interface Shape {
  readonly address?: number;
  readonly bounds?: Rect;
  readonly size?: number;
  readonly inside?: boolean;
}
interface RegionRow extends Shape { readonly name: string; readonly coordinates: "port" | "screen" }
interface PortInspection {
  readonly port?: number;
  readonly title: string;
  readonly rows: RegionRow[];
  readonly fill?: boolean;
  readonly inside?: boolean;
  readonly notice?: string;
}

const signedWord = (board: Mac128k, at: number) => (ramWord(board, at) << 16) >> 16;
function rectangle(board: Mac128k, at: number): Rect {
  return [signedWord(board, at), signedWord(board, at + 2), signedWord(board, at + 4), signedWord(board, at + 6)];
}
function inRect([top, left, bottom, right]: Rect, { x, y }: MacPoint): boolean {
  return x >= left && x < right && y >= top && y < bottom;
}
function target(board: Mac128k, field: number, length: number): number | undefined {
  const pointer = ramPointer(board, field);
  return pointer ? macRamOffset(board, pointer, length) : undefined;
}

/** A region handle points to a movable block. Its first ten bytes are the size and bounds. */
function region(board: Mac128k, field: number, point?: MacPoint): Shape {
  const handle = target(board, field, 4);
  const address = handle === undefined ? undefined : target(board, handle, 10);
  if (address === undefined) return {};
  const size = ramWord(board, address);
  const bounds = rectangle(board, address + 2);
  if (size === 10) return { address, bounds, size, inside: point && inRect(bounds, point) };
  const header = { address, bounds, size };
  if (size < 10 || size >= 0x8000 || size % 2 || address + size > board.ram.size) return header;

  // Each (y, x...) row toggles vertical edges that persist until toggled again.
  // Crossing an edge at or left of the dot reverses its membership on that row.
  const [top, left, bottom, right] = bounds, end = address + size, sentinel = 0x7fff;
  const edges = new Set<number>();
  let inside = false, previousY = -Infinity, cursor = address + 10;
  while (cursor < end) {
    const y = signedWord(board, cursor); cursor += 2;
    if (y === sentinel) {
      return cursor === end && previousY === bottom && !edges.size
        ? { ...header, inside: point && inside } : header;
    }
    if (y <= previousY || y > bottom || (previousY === -Infinity && y !== top)) return header;
    previousY = y;
    let previousX = -Infinity, changes = 0;
    while (cursor < end) {
      const x = signedWord(board, cursor); cursor += 2;
      if (x === sentinel) break;
      if (x <= previousX || x < left || x > right) return header;
      previousX = x; changes++;
      if (edges.has(x)) edges.delete(x); else edges.add(x);
      if (point && y <= point.y && x <= point.x) inside = !inside;
    }
    if (!changes || changes % 2) return header;
  }
  return header;
}

/** Resolve the live GrafPort and its handles each time, using physical RAM only. */
export function inspectMacRegions(board: Mac128k, record: number | undefined, point: MacPoint): PortInspection {
  const rows: RegionRow[] = [];
  let port: number | undefined, title = "Current drawing port";
  if (record !== undefined) {
    const window = inspectMacWindows(board).windows.find(window => window.record === record);
    if (!window) return { title: "Window regions", rows, notice: "This window is no longer in WindowList." };
    port = record; title = window.title || "Untitled window";
    for (const [name, offset] of [["Structure", 114], ["Content", 118], ["Update", 122]] as const) {
      rows.push({ name, coordinates: "screen", ...region(board, port + offset, point) });
    }
  } else if (!board.via.overlay()) {
    // CurA5 → application globals → address of QuickDraw's thePort → GrafPort.
    const globals = target(board, 0x904, 4);
    const thePort = globals === undefined ? undefined : target(board, globals, 4);
    port = thePort === undefined ? undefined : target(board, thePort, 32);
  }
  if (port === undefined) return { title, rows, notice: "The current drawing port is unavailable." };

  const bitmap = rectangle(board, port + 8);
  const screen = macRamOffset(board, ramPointer(board, port + 2), 1) === board.via.screenBase()
    && ramWord(board, port + 6) === 64;
  const local = screen ? { x: point.x + bitmap[1], y: point.y + bitmap[0] } : undefined;
  const bitmapRow = { name: "Bitmap", coordinates: "port", address: port + 8, bounds: bitmap, inside: local && inRect(bitmap, local) } as const;
  const drawing: RegionRow[] = [bitmapRow];
  for (const [name, offset] of [["Visible", 24], ["Clip", 28]] as const) {
    drawing.push({ name, coordinates: "port", ...region(board, port + offset, local) });
  }
  let fill = false;
  if (record === undefined) {
    const cpu = board.cpu.snapshot();
    // At _FillRect, (SP) points to the pattern and 4(SP) points to the rectangle.
    if (readMacStorage(board, cpu.physicalPc) === 0xa8 && readMacStorage(board, cpu.physicalPc + 1) === 0xa5) {
      fill = true;
      const stack = macRamOffset(board, cpu.a7, 8);
      const address = stack === undefined ? undefined : target(board, stack + 4, 8);
      const bounds = address === undefined ? undefined : rectangle(board, address);
      drawing.push({ name: "Fill rectangle", coordinates: "port", address, bounds, inside: bounds && local && inRect(bounds, local) });
    }
  }
  const inside = drawing.some(row => row.inside === false) ? false : drawing.every(row => row.inside === true) ? true : undefined;
  return { title, port, rows: [...rows, ...drawing], fill, inside, notice: screen ? undefined : "This bitmap does not map to the active screen." };
}
