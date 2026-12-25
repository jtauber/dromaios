import type { GameBoy } from "./runtime.js";
import type { GameBoyColor } from "./color.js";

const width = 160, height = 144;

/** One byte per LCD dot, in reading order from white (0) to black (3). */
export function renderGameBoyScreen({ chip, pixels }: GameBoy): Uint8Array {
  const screen = new Uint8Array(width * height);
  if (chip.lcdEnabled()) {
    for (let i = 0; i < screen.length; i++) screen[i] = pixels.read(i);
  }
  return screen;
}

export const neutralShades = [0x7fff, 0x56b5, 0x294a, 0] as const;

/** Raw LCD colours in reading order. Bits 0–4 are red, 5–9 green and 10–14 blue. */
export function renderGameBoyColorScreen({ chip, pixels, color }: GameBoyColor): Uint16Array {
  const screen = new Uint16Array(width * height);
  if (!chip.lcdEnabled()) return screen.fill(0x7fff);
  if (color.compatibility()) {
    for (let i = 0; i < screen.length; i++) screen[i] = neutralShades[pixels.read(i)]!;
  } else {
    for (let i = 0; i < screen.length; i++) screen[i] = pixels.read(i * 2) | (pixels.read(i * 2 + 1) << 8);
  }
  return screen;
}

// Only the entries selected during this line's OAM search can compete.
function spriteRows({ chip, video, objects }: GameBoy | GameBoyColor, color?: GameBoyColor["color"]) {
  const rows = [];
  const count = chip.spriteCount();
  for (let i = 0; i < count; i++) {
    const slot = chip.spriteOffset(i);
    const y = objects.read(slot), left = objects.read(slot + 1) - 8;
    if (left <= -8 || left >= width) continue;
    const tile = objects.read(slot + 2), attributes = objects.read(slot + 3);
    const offset = chip.spriteRow(y, tile, attributes);
    const row = color ? color.pattern(offset, attributes) : offset;
    rows.push({ left, attributes, low: video.read(row), high: video.read(row + 1) });
  }
  // Stable sorting preserves OAM order for two objects at the same X.
  return color ? rows : rows.sort((a, b) => a.left - b.left);
}

/** Sample VRAM at the end of pixel transfer, before the CPU can edit it in HBlank. */
export function drawGameBoyLine(machine: GameBoy | GameBoyColor, line: number): void {
  const { chip, video, pixels } = machine;
  const color = "color" in machine && !machine.color.compatibility() ? machine.color : undefined;
  const sprites = spriteRows(machine, color);
  const enabled = chip.backgroundEnabled();
  const priority = chip.masterPriority();
  const scroll = chip.readSCX(), backgroundY = chip.backgroundY();
  const windowLeft = chip.windowStart() - 7, windowY = chip.windowY();
  let low = 0, high = 0, tileAttributes = 0;
  for (let x = 0; x < width; x++) {
    let background = 0;
    if (enabled) {
      const inWindow = x >= windowLeft;
      const column = inWindow ? x - windowLeft : (x + scroll) & 0xff;
      if (x === 0 || (column & 7) === 0) {
        const y = inWindow ? windowY : backgroundY;
        const map = chip.mapOffset(column, y, inWindow);
        const tile = video.read(map);
        if (color) tileAttributes = video.read(0x2000 + map);
        const offset = chip.tileRow(tile, color ? color.tileY(y, tileAttributes) : y);
        const row = color ? color.pattern(offset, tileAttributes) : offset;
        low = video.read(row);
        high = video.read(row + 1);
      }
      background = chip.patternColour(low, high, column, tileAttributes);
    }
    let sprite = 0, attributes = 0;
    for (const row of sprites) {
      const column = x - row.left;
      if (column < 0 || column >= 8) continue;
      sprite = chip.patternColour(row.low, row.high, column, row.attributes);
      if (sprite !== 0) {
        attributes = row.attributes;
        break;
      }
    }
    const index = line * width + x;
    if (color) {
      const rgb = color.pixel(priority, background, tileAttributes, sprite, attributes);
      pixels.write(index * 2, rgb & 0xff);
      pixels.write(index * 2 + 1, rgb >> 8);
    } else pixels.write(index, chip.shade(background, sprite, attributes));
  }
}
