import type { GameBoy } from "../../src/machines/sm83/runtime.js";

export type MapChoice = "background" | "window" | 0x9800 | 0x9c00;
type Graphics = Pick<GameBoy, "chip" | "video" | "objects">;

export function mapBase({ chip }: Graphics, choice: MapChoice) {
  return typeof choice === "number" ? choice : 0x8000 + chip.mapOffset(0, 0, choice === "window");
}

export function mapCell(board: Graphics, choice: MapChoice, column: number, row: number) {
  const address = mapBase(board, choice) + row * 32 + column;
  const number = board.video.read(address - 0x8000);
  return { column, row, address, number, tile: board.chip.tileRow(number, 0) / 16 };
}

/** The sheet is indexed by physical tile, independent of LCDC's addressing mode. */
export function tileSheet({ chip, video }: Graphics, palette: number) {
  const shades = new Uint8Array(128 * 192);
  const bytes = new Uint8Array(384 * 16);
  const colours = [0, 1, 2, 3].map(index => chip.paletteShade(palette, index));
  for (let tile = 0; tile < 384; tile++) {
    for (let y = 0; y < 8; y++) {
      const row = tile * 16 + y * 2;
      const low = video.read(row), high = video.read(row + 1);
      bytes[row] = low;
      bytes[row + 1] = high;
      const start = ((tile >> 4) * 8 + y) * 128 + (tile & 15) * 8;
      for (let x = 0; x < 8; x++) shades[start + x] = colours[chip.colour(low, high, x)]!;
    }
  }
  return { shades, bytes };
}

export function tileMap(board: Graphics, choice: MapChoice) {
  const { shades: sheet } = tileSheet(board, board.chip.snapshot().bgp);
  const shades = new Uint8Array(256 * 256);
  const cells = [];
  for (let row = 0; row < 32; row++) {
    for (let column = 0; column < 32; column++) {
      const cell = mapCell(board, choice, column, row);
      cells.push(cell);
      const { tile } = cell;
      const start = (tile >> 4) * 8 * 128 + (tile & 15) * 8;
      for (let y = 0; y < 8; y++) {
        const source = start + y * 128;
        shades.set(sheet.subarray(source, source + 8), (row * 8 + y) * 256 + column * 8);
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

function spriteDot({ chip, video }: Graphics, sprite: Sprite, x: number, y: number) {
  const row = chip.spritePatternRow(y, sprite.number, sprite.flags);
  const colour = chip.patternColour(video.read(row), video.read(row + 1), x, sprite.flags);
  return { row, colour };
}

/** Shade 4 marks a transparent dot in the preview, even if OBP maps colour zero to black. */
export function spritePreview(board: Graphics, sprite: Sprite) {
  // Against background colour zero even a low-priority object shows through.
  return Uint8Array.from({ length: 8 * sprite.height }, (_, i) => {
    const { colour } = spriteDot(board, sprite, i % 8, i >> 3);
    return colour ? board.chip.shade(0, colour, sprite.flags) : 4;
  });
}

// Off-screen X still takes one of the ten slots. Among opaque dots the
// leftmost sprite wins, with equal X retaining the earlier OAM entry.
function objectAt(board: Graphics, x: number, y: number) {
  let selected = 0;
  let winner: (Sprite & ReturnType<typeof spriteDot>) | undefined;
  for (let i = 0; i < 40 && selected < 10; i++) {
    const sprite = spriteEntry(board, i);
    if (y < sprite.y || y >= sprite.y + sprite.height) continue;
    selected++;
    if (x < sprite.x || x >= sprite.x + 8 || (winner && sprite.x >= winner.x)) continue;
    const dot = spriteDot(board, sprite, x - sprite.x, y - sprite.y);
    if (dot.colour) winner = { ...sprite, ...dot };
  }
  return winner;
}

export function lcdShade({ chip, pixels }: GameBoy, x: number, y: number) {
  return chip.lcdEnabled() ? pixels.read(y * 160 + x) : 0;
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
  const row = cell && chip.tileRow(cell.number, v);
  const bg = row === undefined ? 0 : chip.colour(video.read(row), video.read(row + 1), u);
  const sprite = lcdc & 2 ? objectAt(board, x, y) : undefined;
  const colour = sprite?.colour ?? 0, flags = sprite?.flags ?? 0;
  const front = chip.spriteWins(bg, colour, flags);
  const source = front ? sprite?.row : row;
  const palette = front ? (flags & 16 ? "obp1" : "obp0") : "bgp";
  return {
    layer, cell, sprite, front, palette, address: source === undefined ? undefined : 0x8000 + source,
    shade: lcdShade(board, x, y), projected: chip.lcdEnabled() ? chip.shade(bg, colour, flags) : 0,
  };
}
