import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import {
  inspectMacWindows, macRamOffset, macRect, ramPointer, ramSignedWord, ramWord, readMacStorage, type MacRect,
} from "./mac128k-inspection.js";
import type { MacPoint } from "./mac128k-pointer.js";
import { macBitmap, macDrawingPort, type MacDrawingRect } from "./mac128k-quickdraw.js";
import { inspectMacTrapArguments, macInlineTrap, type MacToolboxCatalogue } from "./mac128k-toolbox.js";

interface Shape {
  readonly address?: number;
  readonly bounds?: MacRect;
  readonly size?: number;
  /** Rectangles whose odd overlap is the region. A missing list means the shape is unknown. */
  readonly inversions?: readonly MacRect[];
}
export interface MacRegionRow extends Omit<Shape, "inversions"> {
  readonly name: string;
  readonly coordinates: "port" | "screen" | "bitmap";
  readonly screenInversions?: readonly MacRect[];
  readonly inside?: boolean;
}
interface PortInspection {
  readonly port?: number;
  readonly title: string;
  readonly rows: MacRegionRow[];
  readonly operation?: string;
  readonly inside?: boolean;
  readonly notice?: string;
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
  const bounds = macRect(board, address + 2);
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
    const y = ramSignedWord(board, cursor); cursor += 2;
    if (y === sentinel) {
      return cursor === end && previousY === bottom && !edges.size
        ? { ...header, inversions } : header;
    }
    if (y <= previousY || y > bottom || (previousY === -Infinity && y !== top)) return header;
    previousY = y;
    let previousX = -Infinity, changes = 0;
    while (cursor < end) {
      const x = ramSignedWord(board, cursor); cursor += 2;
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

/** Only port-relative drawing calls share the current port's visible and clip regions. */
function pendingPortRect(board: Mac128k, catalogue: MacToolboxCatalogue) {
  const { physicalPc, a7 } = board.cpu.snapshot();
  const high = readMacStorage(board, physicalPc), low = readMacStorage(board, physicalPc + 1);
  if (high === undefined || low === undefined) return;
  const opcode = (high << 8) | low;
  const arg = catalogue.layouts.get(macInlineTrap(opcode))?.find(arg => arg.drawing?.bitmap === "portBits");
  if (!arg?.drawing) return;
  const rect = inspectMacTrapArguments(board, opcode, a7, catalogue).find(r => r.name === arg.name)?.drawing;
  return { role: arg.drawing.role, shape: rect ? rectangular(rect.bounds, rect.address) : {} };
}

/** A captured rectangle keeps its original coordinate system even if the guest reuses its port. */
export function inspectMacRegions(board: Mac128k, record: number | MacDrawingRect | undefined, point: MacPoint,
  catalogue?: MacToolboxCatalogue): PortInspection {
  const rows: MacRegionRow[] = [];
  // Bitmap bounds give the local coordinates of the screen's top-left pixel.
  function row(name: string, coordinates: MacRegionRow["coordinates"], { inversions, ...header }: Shape, origin?: MacPoint): MacRegionRow {
    const screenInversions = coordinates === "screen" ? inversions : origin && inversions?.map(
      ([top, left, bottom, right]): MacRect => [top - origin.y, left - origin.x, bottom - origin.y, right - origin.x]);
    const inside = screenInversions?.reduce((odd, rect) => odd !== inRect(rect, point), false);
    return { name, coordinates, ...header, screenInversions, inside };
  }
  if (typeof record === "object") {
    const { role, address, bounds, bitmap } = record;
    if (bitmap) rows.push(row("Bitmap", "bitmap", rectangular(bitmap.bounds, bitmap.address + 6), bitmap.origin));
    const rectangle = row(role + " rectangle", "bitmap", rectangular(bounds, address), bitmap?.origin);
    rows.push(rectangle);
    return { title: "At trap entry", operation: rectangle.name, rows, inside: rectangle.inside,
      notice: bitmap?.origin ? undefined : "No screen mapping for this bitmap." };
  }
  let port: number | undefined, title = "Current drawing port";
  if (record !== undefined) {
    const window = inspectMacWindows(board).windows.find(window => window.record === record);
    if (!window) return { title: "Window regions", rows, notice: "This window is no longer in WindowList." };
    port = record; title = window.title || "Untitled window";
    for (const [name, offset] of [["Structure", 114], ["Content", 118], ["Update", 122]] as const) {
      rows.push(row(name, "screen", region(board, port + offset)));
    }
  } else port = macDrawingPort(board);
  if (port === undefined) return { title, rows, notice: "The current drawing port is unavailable." };

  const { bounds, origin } = macBitmap(board, port + 2);
  const drawing = [row("Bitmap", "port", rectangular(bounds, port + 8), origin)];
  for (const [name, offset] of [["Visible", 24], ["Clip", 28]] as const) {
    drawing.push(row(name, "port", region(board, port + offset), origin));
  }
  const rect = record === undefined && catalogue ? pendingPortRect(board, catalogue) : undefined;
  if (rect) drawing.push(row(rect.role + " rectangle", "port", rect.shape, origin));
  const inside = drawing.some(row => row.inside === false) ? false : drawing.every(row => row.inside === true) ? true : undefined;
  return { title, port, rows: [...rows, ...drawing], operation: rect && rect.role + "Rect", inside,
    notice: origin ? undefined : "This bitmap does not map to the active screen." };
}
