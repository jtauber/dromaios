import assert from "node:assert/strict";
import type { create8088PcXt } from "../../../../src/machines/generated/8088/pc-xt.js";
import type { create8088PcXtEga } from "../../../../src/machines/generated/8088/pc-xt-ega.js";
import { renderEgaGraphicsFrame } from "../../../../src/machines/8088/pc-xt/video.js";
import { stepTimedXtCpu } from "../../../../src/machines/8088/pc-xt/interrupts.js";
import type { XtDisketteTransfer, XtFixedDiskTransfer } from "../../../../src/machines/8088/pc-xt/io.js";

type Machine = ReturnType<typeof create8088PcXt | typeof create8088PcXtEga>;

export function screen(machine: Machine): string[] {
  if ("ega" in machine) {
    if (!machine.ega.textEnabled) return [];
    return Array.from({ length: machine.ega.rows }, (_, row) => String.fromCharCode(...Array.from(
      { length: machine.ega.columns }, (_, col) => machine.ega.character(row, col))).trimEnd());
  }
  // BASIC also prints character FF, the blank nonbreaking-space glyph in the CGA ROM.
  const { cga, video } = machine;
  return Array.from({ length: 25 }, (_, row) => String.fromCharCode(...Array.from({ length: cga.columns() }, (_, column) =>
    video.read(cga.memoryAddress(cga.characterAddress(row, column)))).map(code => code === 0xff ? 0x20 : code)).trimEnd());
}

export function checkEgaBars(m: ReturnType<typeof create8088PcXtEga>) {
  assert.equal(m.ram.read(0x449), 0x0d); assert.equal(m.ram.read(0x462), 0);
  const frame = renderEgaGraphicsFrame(m.ega);
  assert.deepEqual([frame.width, frame.height], [320, 200]); assert.equal(m.ega.rgbiOutput, true);
  for (let y = 0; y < 200; y++) {
    const band = 2 * Math.floor(y / 25) + (y % 25 >= 12 ? 1 : 0);
    const colour = 15 - band, pins = (colour & 7) | ((colour & 8) << 1);
    assert.equal(m.ega.colour(band), pins);
    assert.ok(frame.pixels.subarray(y * 320, (y + 1) * 320).every(pixel => pixel === pins), `Band ${band}, line ${y}`);
  }
}

export function waitingForKey(machine: Machine): boolean {
  // Original INT 16h/AH=00 blocking loop, with its BIOS circular buffer empty.
  return machine.cpu.snapshot().pc === 0xfe842
    && machine.ram.read(0x41a) === machine.ram.read(0x41c)
    && machine.ram.read(0x41b) === machine.ram.read(0x41d);
}

// Only the keys in these acceptance programs, in physical order on IBM's 83-key keyboard.
const makeCode = new Map([[" ", 0x39], ["\n", 0x1c], ["\b", 0x0e], ["/", 0x35]]);
const shiftKey = new Map([["+", "="], [">", "."], [":", ";"], ["$", "4"]]);
for (const [first, row] of [[0x02, "1234567890-="], [0x10, "QWERTYUIOP"],
  [0x1e, "ASDFGHJKL;"], [0x2c, "ZXCVBNM,."]] as const) {
  [...row].forEach((key, index) => makeCode.set(key, first + index));
}

export function scanCodes(text: string): number[] {
  return [...text].flatMap(key => {
    const shifted = shiftKey.get(key);
    const make = makeCode.get(shifted ?? key.toUpperCase());
    assert.notEqual(make, undefined, `No XT test key for ${JSON.stringify(key)}`);
    const press = [make!, make! | 0x80];
    return shifted || /[A-Z]/.test(key) ? [0x2a, ...press, 0xaa] : press;
  });
}

interface RunOptions {
  readonly onDiskByte?: (transfer: XtDisketteTransfer) => void;
  readonly onFixedDiskByte?: (transfer: XtFixedDiskTransfer) => void;
  readonly batchSize?: number;
  readonly limit?: number;
  readonly until?: (boundaries: number, record: ReturnType<typeof stepTimedXtCpu>["record"]) => boolean;
}

/** Offer only completed bytes; an inhibited or full receiver leaves the next byte with the host. */
export function runInput(machine: Machine, bytes: readonly number[], options: RunOptions = {}) {
  const { batchSize = 4096, limit = 200_000, until = () => waitingForKey(machine) } = options;
  let offset = 0, boundaries = 0, keyboardInterrupts = 0;
  while (boundaries < limit) {
    const end = Math.min(boundaries + batchSize, limit);
    while (boundaries < end) {
      if (offset < bytes.length && machine.io.offerScanCode(bytes[offset]!)) offset++;
      const { record, dma } = stepTimedXtCpu(machine); boundaries++;
      if (dma?.channel === 2) options.onDiskByte?.(dma);
      if (dma?.channel === 3) options.onFixedDiskByte?.(dma);
      if (record.outcome === "accepted" && record.vector === 9) keyboardInterrupts++;
      if (record.outcome !== "executed" && record.outcome !== "accepted") {
        assert.fail(`Firmware ${record.outcome} at ${record.before.pc.toString(16)}`);
      }
      if (offset === bytes.length && !machine.io.keyboardPending && until(boundaries, record)) return { boundaries, keyboardInterrupts };
    }
  }
  assert.fail(`XT console exceeded ${limit} boundaries at ${machine.cpu.snapshot().pc.toString(16)}: ${screen(machine).join("\n")}`);
}

export function enterLine(machine: Machine, text: string) {
  const keys = scanCodes(text + "\n");
  assert.equal(runInput(machine, keys).keyboardInterrupts, keys.length);
}

export function expectLastRows(machine: Machine, ...expected: string[]): void {
  const rows = screen(machine).slice(0, 24); // Row 25 contains BASIC's function-key legend.
  while (rows.at(-1) === "") rows.pop();
  assert.deepEqual(rows.slice(-expected.length), expected);
}
