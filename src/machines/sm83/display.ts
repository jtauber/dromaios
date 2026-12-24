import type { GameBoy } from "./runtime.js";

const width = 160, height = 144;

/** One byte per LCD dot, in reading order from white (0) to black (3). */
export function renderGameBoyScreen({ chip, pixels }: GameBoy): Uint8Array {
  const screen = new Uint8Array(width * height);
  if (chip.lcdEnabled()) {
    for (let i = 0; i < screen.length; i++) screen[i] = pixels.read(i);
  }
  return screen;
}

// Only the entries selected during this line's OAM search can compete.
// Stable sorting preserves OAM order for two objects at the same X.
function spriteRows({ chip, video, objects }: GameBoy) {
  const rows = [];
  const count = chip.spriteCount();
  for (let i = 0; i < count; i++) {
    const slot = chip.spriteOffset(i);
    const y = objects.read(slot), left = objects.read(slot + 1) - 8;
    if (left <= -8 || left >= width) continue;
    const tile = objects.read(slot + 2), attributes = objects.read(slot + 3);
    const row = chip.spriteRow(y, tile, attributes);
    rows.push({ left, attributes, low: video.read(row), high: video.read(row + 1) });
  }
  return rows.sort((a, b) => a.left - b.left);
}

/** Sample VRAM at the end of pixel transfer, before the CPU can edit it in HBlank. */
export function drawGameBoyLine(machine: GameBoy, line: number): void {
  const { chip, video, pixels } = machine;
  const sprites = spriteRows(machine);
  const enabled = chip.backgroundEnabled();
  const scroll = chip.readSCX(), backgroundY = chip.backgroundY();
  const windowLeft = chip.windowStart() - 7, windowY = chip.windowY();
  let low = 0, high = 0;
  for (let x = 0; x < width; x++) {
    let background = 0;
    if (enabled) {
      const inWindow = x >= windowLeft;
      const column = inWindow ? x - windowLeft : (x + scroll) & 0xff;
      if (x === 0 || (column & 7) === 0) {
        const y = inWindow ? windowY : backgroundY;
        const tile = video.read(chip.mapOffset(column, y, inWindow));
        const row = chip.tileRow(tile, y);
        low = video.read(row);
        high = video.read(row + 1);
      }
      background = chip.colour(low, high, column);
    }
    let sprite = 0, attributes = 0;
    for (const row of sprites) {
      const column = x - row.left;
      if (column < 0) break;
      if (column >= 8) continue;
      sprite = chip.spriteColour(row.low, row.high, column, row.attributes);
      if (sprite !== 0) {
        attributes = row.attributes;
        break;
      }
    }
    pixels.write(line * width + x, chip.shade(background, sprite, attributes));
  }
}
