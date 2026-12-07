import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { inspectMacWindows, macRamOffset, ramPointer, ramWord, readMacStorage } from "./mac128k-inspection.js";
import type { MacPoint } from "./mac128k-pointer.js";

type MacRect = readonly [top: number, left: number, bottom: number, right: number];
interface Shape {
  readonly address?: number;
  readonly bounds?: MacRect;
  readonly size?: number;
  /** Rectangles whose odd overlap is the region. A missing list means the shape is unknown. */
  readonly inversions?: readonly MacRect[];
}
export interface MacRegionRow extends Omit<Shape, "inversions"> {
  readonly name: string;
  readonly coordinates: "port" | "screen";
  readonly screenInversions?: readonly MacRect[];
  readonly inside?: boolean;
}
interface PortInspection {
  readonly port?: number;
  readonly title: string;
  readonly rows: MacRegionRow[];
  readonly fill?: boolean;
  readonly inside?: boolean;
  readonly notice?: string;
}

const signedWord = (board: Mac128k, at: number) => (ramWord(board, at) << 16) >> 16;
function rectangle(board: Mac128k, at: number): MacRect {
  return [signedWord(board, at), signedWord(board, at + 2), signedWord(board, at + 4), signedWord(board, at + 6)];
}
function inRect([top, left, bottom, right]: MacRect, { x, y }: MacPoint): boolean {
  return x >= left && x < right && y >= top && y < bottom;
}
function rectangular(bounds: MacRect, address: number): Shape {
  return { address, bounds, inversions: bounds[0] < bounds[2] && bounds[1] < bounds[3] ? [bounds] : [] };
}
function target(board: Mac128k, field: number, length: number): number | undefined {
  const pointer = ramPointer(board, field);
  return pointer ? macRamOffset(board, pointer, length) : undefined;
}

/** A region handle points to a movable block. Its first ten bytes are the size and bounds. */
function region(board: Mac128k, field: number): Shape {
  const handle = target(board, field, 4);
  const address = handle === undefined ? undefined : target(board, handle, 10);
  if (address === undefined) return {};
  const size = ramWord(board, address);
  const bounds = rectangle(board, address + 2);
  if (size === 10) return { ...rectangular(bounds, address), size };
  const header = { address, bounds, size };
  if (size < 10 || size >= 0x8000 || size % 2 || address + size > board.ram.size) return header;

  // Each (y, x...) row toggles vertical edges that persist until toggled again.
  // Each pair inverts the strip between its edges from y to the bottom of the region.
  const [top, left, bottom, right] = bounds, end = address + size, sentinel = 0x7fff;
  const edges = new Set<number>();
  const inversions: MacRect[] = [];
  let previousY = -Infinity, cursor = address + 10;
  while (cursor < end) {
    const y = signedWord(board, cursor); cursor += 2;
    if (y === sentinel) {
      return cursor === end && previousY === bottom && !edges.size
        ? { ...header, inversions } : header;
    }
    if (y <= previousY || y > bottom || (previousY === -Infinity && y !== top)) return header;
    previousY = y;
    let previousX = -Infinity, changes = 0;
    while (cursor < end) {
      const x = signedWord(board, cursor); cursor += 2;
      if (x === sentinel) break;
      if (x <= previousX || x < left || x > right) return header;
      if (changes % 2 && y < bottom) inversions.push([y, previousX, bottom, x]);
      previousX = x; changes++;
      if (edges.has(x)) edges.delete(x); else edges.add(x);
    }
    if (!changes || changes % 2) return header;
  }
  return header;
}

/** Resolve the live GrafPort and its handles each time, using physical RAM only. */
export function inspectMacRegions(board: Mac128k, record: number | undefined, point: MacPoint): PortInspection {
  const rows: MacRegionRow[] = [];
  // Bitmap bounds give the local coordinates of the screen's top-left pixel.
  function row(name: string, coordinates: MacRegionRow["coordinates"], { inversions, ...header }: Shape, origin?: MacPoint): MacRegionRow {
    const screenInversions = coordinates === "screen" ? inversions : origin && inversions?.map(
      ([top, left, bottom, right]): MacRect => [top - origin.y, left - origin.x, bottom - origin.y, right - origin.x]);
    const inside = screenInversions?.reduce((odd, rect) => odd !== inRect(rect, point), false);
    return { name, coordinates, ...header, screenInversions, inside };
  }
  let port: number | undefined, title = "Current drawing port";
  if (record !== undefined) {
    const window = inspectMacWindows(board).windows.find(window => window.record === record);
    if (!window) return { title: "Window regions", rows, notice: "This window is no longer in WindowList." };
    port = record; title = window.title || "Untitled window";
    for (const [name, offset] of [["Structure", 114], ["Content", 118], ["Update", 122]] as const) {
      rows.push(row(name, "screen", region(board, port + offset)));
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
  const origin = screen ? { x: bitmap[1], y: bitmap[0] } : undefined;
  const drawing = [row("Bitmap", "port", rectangular(bitmap, port + 8), origin)];
  for (const [name, offset] of [["Visible", 24], ["Clip", 28]] as const) {
    drawing.push(row(name, "port", region(board, port + offset), origin));
  }
  let fill = false;
  if (record === undefined) {
    const cpu = board.cpu.snapshot();
    // At _FillRect, (SP) points to the pattern and 4(SP) points to the rectangle.
    if (readMacStorage(board, cpu.physicalPc) === 0xa8 && readMacStorage(board, cpu.physicalPc + 1) === 0xa5) {
      fill = true;
      const stack = macRamOffset(board, cpu.a7, 8);
      const address = stack === undefined ? undefined : target(board, stack + 4, 8);
      const shape = address === undefined ? {} : rectangular(rectangle(board, address), address);
      drawing.push(row("Fill rectangle", "port", shape, origin));
    }
  }
  const inside = drawing.some(row => row.inside === false) ? false : drawing.every(row => row.inside === true) ? true : undefined;
  return { title, port, rows: [...rows, ...drawing], fill, inside, notice: screen ? undefined : "This bitmap does not map to the active screen." };
}
