import type { GameBoy } from "../../src/machines/sm83/runtime.js";
import type { GameBoyColor } from "../../src/machines/sm83/color.js";
import { neutralShades } from "../../src/machines/sm83/display.js";

export type MapChoice = "background" | "window" | 0x9800 | 0x9c00;
type Graphics = Pick<GameBoy, "chip" | "video" | "objects"> & Partial<Pick<GameBoyColor, "color">>;

export function enhanced({ color }: Graphics) {
  return color && !color.compatibility() ? color : undefined;
}

export function rgb555(word: number) {
  const expand = (channel: number) => (channel << 3) | (channel >> 2);
  return [expand(word & 31), expand((word >> 5) & 31), expand((word >> 10) & 31)] as const;
}

// A byte holds a DMG shade. A word holds an LCD colour, with $8000 reserved for transparency.
export type DotBuffer = Uint8Array | Uint16Array;
function buffer(board: Graphics, size: number): DotBuffer {
  return board.color ? new Uint16Array(size) : new Uint8Array(size);
}

export function paletteDots(board: Graphics, palette: number) {
  const color = enhanced(board);
  return [0, 1, 2, 3].map(index => {
    if (color) return color.paletteColour(palette, index);
    const shade = board.chip.paletteShade(palette, index);
    return board.color ? neutralShades[shade]! : shade;
  });
}

export function mapBase({ chip }: Graphics, choice: MapChoice) {
  return typeof choice === "number" ? choice : 0x8000 + chip.mapOffset(0, 0, choice === "window");
}

interface MapCell {
  column: number; row: number; address: number; number: number; tile: number; attributes?: number;
}

export function mapCell(board: Graphics, choice: MapChoice, column: number, row: number): MapCell {
  const address = mapBase(board, choice) + row * 32 + column;
  const offset = address - 0x8000;
  const number = board.video.read(offset);
  const cell = { column, row, address, number, tile: board.chip.tileRow(number, 0) / 16 };
  if (!enhanced(board)) return cell;
  return { ...cell, attributes: board.video.read(offset + 0x2000) };
}

/** The sheet is indexed by physical tile, independent of LCDC's addressing mode. */
export function tileSheet(board: Graphics, palette: number, bank = 0) {
  const { chip, video } = board;
  const shades = buffer(board, 128 * 192);
  const bytes = new Uint8Array(384 * 16);
  const colours = paletteDots(board, palette);
  for (let tile = 0; tile < 384; tile++) {
    for (let y = 0; y < 8; y++) {
      const row = tile * 16 + y * 2;
      const offset = bank * 0x2000 + row;
      const low = video.read(offset), high = video.read(offset + 1);
      bytes[row] = low;
      bytes[row + 1] = high;
      const start = ((tile >> 4) * 8 + y) * 128 + (tile & 15) * 8;
      for (let x = 0; x < 8; x++) shades[start + x] = colours[chip.colour(low, high, x)]!;
    }
  }
  return { shades, bytes, bank };
}

function patternRow(board: Graphics, number: number, y: number, attributes: number) {
  const color = enhanced(board);
  const row = board.chip.tileRow(number, color ? color.tileY(y, attributes) : y);
  return color ? color.pattern(row, attributes) : row;
}

export function tileMap(board: Graphics, choice: MapChoice) {
  const { chip, video } = board;
  const palettes = enhanced(board) ? Array.from({ length: 8 }, (_, i) => paletteDots(board, i))
    : [paletteDots(board, chip.snapshot().bgp)];
  const shades = buffer(board, 256 * 256);
  const cells = [];
  for (let row = 0; row < 32; row++) {
    for (let column = 0; column < 32; column++) {
      const cell = mapCell(board, choice, column, row);
      cells.push(cell);
      const flags = cell.attributes ?? 0;
      const colours = palettes[flags & 7]!;
      for (let y = 0; y < 8; y++) {
        const source = patternRow(board, cell.number, y, flags);
        const low = video.read(source), high = video.read(source + 1);
        const start = (row * 8 + y) * 256 + column * 8;
        for (let x = 0; x < 8; x++) shades[start + x] = colours[chip.patternColour(low, high, x, flags)]!;
      }
    }
  }
  return { shades, cells };
}

/** Clip a scrolling 160 × 144 rectangle against each seam of the tile map. */
export function mapViewport(x: number, y: number) {
  function spans(start: number, length: number) {
    const first = Math.min(256 - start, length);
    const spans = [{ start, length: first }];
    if (first < length) spans.push({ start: 0, length: length - first });
    return spans;
  }
  return spans(x, 160).flatMap(horizontal => spans(y, 144).map(vertical => ({
    x: horizontal.start, y: vertical.start, width: horizontal.length, height: vertical.length,
  })));
}

export function spriteEntry({ chip, objects }: Graphics, slot: number) {
  const offset = slot * 4;
  const x = objects.read(offset + 1) - 8, y = objects.read(offset) - 16;
  const number = objects.read(offset + 2), flags = objects.read(offset + 3);
  const height = chip.spriteHeight();
  const tile = chip.spritePatternRow(0, number, 0) / 16;
  const onScreen = x > -8 && x < 160 && y > -height && y < 144;
  return { slot, address: 0xfe00 + offset, x, y, number, tile, flags, height, onScreen };
}
type Sprite = ReturnType<typeof spriteEntry>;

function spriteDot(board: Graphics, sprite: Sprite, x: number, y: number) {
  const { chip, video } = board;
  const offset = chip.spritePatternRow(y, sprite.number, sprite.flags);
  const row = enhanced(board)?.pattern(offset, sprite.flags) ?? offset;
  const colour = chip.patternColour(video.read(row), video.read(row + 1), x, sprite.flags);
  return { row, colour };
}

/** Object colour zero stays transparent regardless of its palette entry. */
export function spritePreview(board: Graphics, sprite: Sprite) {
  const preview = buffer(board, 8 * sprite.height);
  const color = enhanced(board);
  for (let i = 0; i < preview.length; i++) {
    const { colour } = spriteDot(board, sprite, i % 8, i >> 3);
    if (!colour) preview[i] = board.color ? 0x8000 : 4;
    else if (color) preview[i] = color.paletteColour(8 + (sprite.flags & 7), colour);
    else {
      const shade = board.chip.shade(0, colour, sprite.flags);
      preview[i] = board.color ? neutralShades[shade]! : shade;
    }
  }
  return preview;
}

// Off-screen X still takes one of the ten slots. Among opaque dots the
// leftmost sprite wins on DMG. Color keeps the first opaque OAM entry.
function objectAt(board: Graphics, x: number, y: number) {
  let selected = 0;
  let winner: (Sprite & ReturnType<typeof spriteDot>) | undefined;
  for (let i = 0; i < 40 && selected < 10; i++) {
    const sprite = spriteEntry(board, i);
    if (y < sprite.y || y >= sprite.y + sprite.height) continue;
    selected++;
    if (x < sprite.x || x >= sprite.x + 8 || (winner && sprite.x >= winner.x)) continue;
    const dot = spriteDot(board, sprite, x - sprite.x, y - sprite.y);
    if (dot.colour) {
      winner = { ...sprite, ...dot };
      if (enhanced(board)) break;
    }
  }
  return winner;
}

export function lcdShade({ chip, pixels, color }: Graphics & Pick<GameBoy, "pixels">, x: number, y: number) {
  if (!chip.lcdEnabled()) return color ? 0x7fff : 0;
  const offset = y * 160 + x;
  if (!color) return pixels.read(offset);
  if (color.compatibility()) return neutralShades[pixels.read(offset)]!;
  return pixels.read(offset * 2) | (pixels.read(offset * 2 + 1) << 8);
}

/** Project the current registers onto a dot. The stored LCD shade is
 * independent of this projection, e.g. after DMA or a mid-frame scroll. */
export function inspectGameBoyPixel(board: GameBoy, x: number, y: number) {
  const { chip, video } = board;
  const { lcdc, wx, wy, scx, scy } = chip.snapshot();
  const window = !!(lcdc & 0x20) && x >= wx - 7 && y >= wy;
  const layer = window ? "window" : "background";
  const u = window ? x - (wx - 7) : (x + scx) & 255;
  const v = window ? y - wy : (y + scy) & 255;
  const cell = chip.backgroundEnabled() ? mapCell(board, layer, u >> 3, v >> 3) : undefined;
  const color = enhanced(board);
  const tile = cell?.attributes ?? 0;
  const row = cell && patternRow(board, cell.number, v, tile);
  const bg = row === undefined ? 0 : chip.patternColour(video.read(row), video.read(row + 1), u, tile);
  const sprite = lcdc & 2 ? objectAt(board, x, y) : undefined;
  const colour = sprite?.colour ?? 0, flags = sprite?.flags ?? 0;
  const front = color ? color.objectWins(chip.masterPriority(), bg, tile, colour, flags) : chip.spriteWins(bg, colour, flags);
  const source = front ? sprite?.row : row;
  const index = front ? colour : bg;
  const palette = color ? (front ? 8 + (flags & 7) : tile & 7) : front ? (flags & 16 ? "obp1" : "obp0") : "bgp";
  let projected = 0;
  if (color) projected = chip.lcdEnabled() ? color.pixel(chip.masterPriority(), bg, tile, colour, flags) : 0x7fff;
  else {
    const shade = chip.lcdEnabled() ? chip.shade(bg, colour, flags) : 0;
    projected = "color" in board ? neutralShades[shade]! : shade;
  }
  return {
    layer, cell, sprite, front, palette, index, bank: source === undefined ? 0 : source >> 13,
    address: source === undefined ? undefined : 0x8000 + (source & 0x1fff),
    shade: lcdShade(board, x, y), projected,
  };
}
