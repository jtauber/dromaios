import type { BbcHardware } from "./runtime.ts";

type Display = Pick<BbcHardware, "ram" | "video">;
const columns = 40, rows = 25;
const width = columns * 12, height = rows * 20;

export interface Mode7Frame {
  readonly width: number;
  readonly height: number;
  /** Three-bit RGB, red in bit 0. */
  readonly pixels: Uint8Array;
  readonly text: readonly string[];
  readonly cursor: { readonly column: number; readonly row: number; readonly visible: boolean } | null;
}

/** An SAA5050 dot expands to four subdots. Fill the inner corners of diagonal strokes. */
function letter(font: Uint8Array, code: number, x: number, y: number): boolean {
  const offset = (code - 32) * 60 + (y >> 1) * 6 + (x >> 1);
  if (font[offset]) return true;
  if (x === 0 || x === 11 || y === 0 || y === 19) return false;
  const dx = x & 1 ? 1 : -1;
  const dy = y & 1 ? 6 : -6;
  return !!font[offset + dx] && !!font[offset + dy] && !font[offset + dx + dy];
}

function mosaic(code: number, x: number, y: number, separated: boolean): boolean {
  if (separated && (x % 6 < 2 || y === 4 || y === 5 || y === 12 || y === 13 || y >= 18)) return false;
  const block = (y < 6 ? 0 : y < 14 ? 2 : 4) + (x < 6 ? 0 : 1);
  return !!(code & (1 << (block === 5 ? 6 : block)));
}

export function mode7Active({ crtc, ula }: ReturnType<Display["video"]["snapshot"]>): boolean {
  return !!(ula & 2) && crtc[1] === columns && crtc[6] === rows && crtc[9] === 18;
}

/** Reconstruct a steady MODE 7 picture from RAM, the CRTC and 96 external 6 × 10 glyphs. */
export function renderMode7({ ram, video }: Display, font: Uint8Array): Mode7Frame {
  const state = video.snapshot();
  if (!mode7Active(state)) {
    throw new RangeError("Expected the MODE 7 teletext display, 40 columns by 25 rows.");
  }
  const { crtc, ula, flash } = state;
  if (font.length !== 96 * 60) throw new RangeError("Expected 96 teletext glyphs, one byte per dot.");
  const pixels = new Uint8Array(width * height);
  const text: string[] = [];
  const cursorAddress = (crtc[14]! << 8) | crtc[15]!;
  let cursor: Mode7Frame["cursor"] = null;
  let lower = false;

  for (let row = 0; row < rows; row++) {
    // Every row starts in steady white text on black. Spacing controls occupy a whole cell.
    let line = "", ink = 7, paper = 0;
    let graphics = false, separated = false, hold = false, held = 32, heldSeparated = false;
    let blink = false, concealed = false, double = false, hasDouble = false;
    for (let column = 0; column < columns; column++) {
      const address = video.character(column, row);
      const value = ram.read(video.teletext(address)) & 127;
      const atCursor = address === cursorAddress;
      if (atCursor) cursor = { column, row, visible: video.cursor() && !!(ula & 0x40) };

      const colour = ink, tall: boolean = double, wasGraphics = graphics, wasHeld = hold, wasFlashing = blink;
      let code = value, gaps = separated;
      if (value < 32) {
        if ((value >= 1 && value <= 7) || (value >= 17 && value <= 23)) {
          graphics = value >= 17;
          ink = value & 7;
          concealed = false;
        }
        switch (value) {
          case 8: blink = true; break;
          case 9: blink = false; break;
          case 12: double = false; break;
          case 13: double = hasDouble = true; break;
          case 24: concealed = true; break;
          case 25: separated = false; break;
          case 26: separated = true; break;
          case 28: paper = 0; break;
          case 29: paper = ink; break;
          case 30: hold = true; break;
          case 31: hold = false; break;
        }
        if (wasGraphics && (wasHeld || hold) && tall === double) {
          code = held;
          gaps = heldSeparated;
        } else {
          code = held = 32;
        }
      } else if (graphics && (value & 32)) {
        held = value;
        heldSeparated = separated;
      } else if (!graphics) {
        held = 32;
      }
      const blocks = wasGraphics && !!(code & 32);
      const hidden = concealed || (blink && wasFlashing && flash < 16) || (lower && !tall);
      line += hidden || blocks || code === 127 ? " " : String.fromCharCode(code);
      for (let y = 0; y < 20; y++) {
        const raster = tall ? (y >> 1) + (lower ? 10 : 0) : y;
        const invert = atCursor && cursor?.visible && y >= (crtc[10]! & 31) && y <= crtc[11]!;
        const offset = (row * 20 + y) * width + column * 12;
        for (let x = 0; x < 12; x++) {
          const lit = !hidden && (blocks ? mosaic(code, x, raster, gaps) : letter(font, code, x, raster));
          pixels[offset + x] = (lit ? colour : paper) ^ (invert ? 7 : 0);
        }
      }
    }
    text.push(line);
    lower = hasDouble && !lower;
  }
  return { width, height, pixels, text, cursor };
}
