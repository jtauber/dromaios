import assert from "node:assert/strict";
import type { BbcMicro } from "../src/machines/6502/bbc-micro/runtime.ts";
import type { Mode7Frame } from "../src/machines/6502/bbc-micro/display.ts";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { romImages } from "../src/machines/generated/6502/bbc-micro.ts";
import { RomImage } from "../src/machines/rom-image.ts";

const root = process.argv[2];
if (!root) throw new Error("Supply the path to the pinned jsbeeb checkout.");
const external = (name: string) => import(pathToFileURL(resolve(root, "src", name)).href);
export const { newBenchmarkMachine } = await external("benchmark-machine.js");
export const { BBC } = await external("keymap.js");
const { makeChars } = await external("teletext_data.js");
export const font: Uint8Array = makeChars();
export const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const rom = (name: keyof typeof romImages, path: string) =>
  RomImage.verify(readFileSync(resolve(root, "public/roms", path)), romImages[name], async bytes => digest(bytes));
export const roms = { os: await rom("os", "os.rom"), basic: await rom("basic", "BASIC.ROM"), dfs: await rom("dfs", "b/DFS-1.2.rom") };

export const { loadTapeFromData } = await external("tapes.js");

export const { toSsdOrDsd } = await external("disc.js");
type Benchmark = Awaited<ReturnType<typeof newBenchmarkMachine>>;

/** Check the instruction boundary and all 32 KiB after the same time budget. */
export function checkBbcState(bbc: BbcMicro, reference: Benchmark) {
  const cpu = reference.processor;
  const { pc, sp, a, x, y, flags: f } = bbc.machine.cpu.snapshot();
  const flags = (+f.n << 7) | (+f.v << 6) | (+f.d << 3) | (+f.i << 2) | (+f.z << 1) | +f.c;
  assert.deepEqual([bbc.ticks, pc, sp, a, x, y, flags],
    [reference.elapsedCycles, cpu.pc, cpu.s, cpu.a, cpu.x, cpu.y, cpu.p.asByte() & 0xcf]);
  const ram = Buffer.from(bbc.machine.snapshot().ram);
  assert.ok(ram.equals(cpu.ramRomOs.subarray(0, 0x8000)), `RAM differs at ${bbc.ticks}`);
  return ram;
}

/** Compare a steady MODE 7 screen with the completed jsbeeb field, including coloured backgrounds. */
export function checkMode7Field(frame: Mode7Frame, field: Uint32Array) {
  // jsbeeb scales twelve dots to sixteen antialiased samples. At each dot's centre
  // a majority component is 199 or brighter and a minority one is at most 145.
  for (let y = 0; y < frame.height; y++) {
    for (let x = 0; x < frame.width; x++) {
      const sample = field[(64 + y) * 1024 + 216 + Math.floor((4 * x + 2) / 3)]!;
      const red = (sample & 255) > 160 ? 1 : 0;
      const green = ((sample >> 8) & 255) > 160 ? 2 : 0;
      const blue = ((sample >> 16) & 255) > 160 ? 4 : 0;
      if (frame.pixels[y * frame.width + x] !== (red | green | blue)) throw new Error(`Different dot at (${x},${y})`);
    }
  }
}

/** Observe the completed 512 × 248 Elite display without advancing either machine. */
export function eliteDisplay(reference: Benchmark) {
  const video = reference.processor.video;
  // Capture before jsbeeb clears its paint buffer. Skip borders and the duplicate of each scanline.
  const paint = video.paint.bind(video), dots = new Uint8Array(512 * 248);
  let painted = 0;
  video.paint = (...args: unknown[]) => {
    if (video.lastDisplayedWidth === 512 && video.lastDisplayedHeight === 496) {
      for (let y = 0; y < 248; y++) {
        const row = (video.lastDisplayedY + 2 * y) * 1024 + video.lastDisplayedX;
        for (let x = 0; x < 512; x++) {
          const rgb = video.fb32[row + x];
          dots[y * 512 + x] = (rgb & 1) | ((rgb >> 7) & 2) | ((rgb >> 14) & 4);
        }
      }
      painted = reference.elapsedCycles;
    }
    return paint(...args);
  };
  return (bbc: BbcMicro, deadline: number, label?: string) => {
    const frame = bbc.bitmap.frame()!;
    assert.ok(painted > deadline - 40_000, "Expected a new field");
    assert.deepEqual([frame.width, frame.height], [512, 248]);
    const mismatch = dots.findIndex((colour, i) => colour !== frame.pixels[i]);
    assert.equal(mismatch, -1, `First differing dot at ${mismatch % 512},${Math.floor(mismatch / 512)} on clock ${bbc.ticks}`);
    if (label) console.log(label, bbc.ticks, digest(dots));
    return dots;
  };
}
