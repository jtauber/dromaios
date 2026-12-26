/** Compare the active raster, flight inputs and sound bus with the pinned jsbeeb checkout. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BbcMicro } from "../src/machines/6502/bbc-micro/runtime.ts";
import type { BbcKey } from "../src/machines/6502/bbc-micro/keyboard.ts";
import { BBC, digest, newBenchmarkMachine, roms } from "./bbc-reference.ts";

const disc = readFileSync(resolve(process.argv[2]!, "public/discs/elite.ssd"));
assert.equal(digest(disc), "548dc8f36378d4f216bb882e465a4fa07474724fae2de8f3af4d08727019d6e6");
type Write = [number, number];
const writes: Write[] = [], sound: Write[] = [], expected: Write[] = [];
const audio = { write: (tick: number, byte: number) => sound.push([tick, byte]) };
let bbc = new BbcMicro(roms, undefined, audio);
bbc.drive.mount(disc);
const reference = await newBenchmarkMachine("B-stock", {}, {
  drainKind: "js",
  onSoundEvent(event: { kind: string; cycle: number; value: number }) {
    if (event.kind === "poke") expected.push([event.cycle, event.value]);
  },
});
reference.loadDiscData(disc, "elite.ssd");
const cpu = reference.processor, video = cpu.video;
cpu.fdc.drives[0].disc.isWriteable = false;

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

let deadline = 0;
function key(name: BbcKey, down: boolean) {
  bbc.setKey(name, down);
  if (down) cpu.sysvia.keyDownRaw(BBC[name]);
  else cpu.sysvia.keyUpRaw(BBC[name]);
}
async function until(tick: number) {
  await reference.runFor(tick - deadline);
  deadline = tick;
  bbc.runUntil(tick);
  const { pc, sp, a, x, y, flags: f } = bbc.machine.cpu.snapshot();
  const flags = (+f.n << 7) | (+f.v << 6) | (+f.d << 3) | (+f.i << 2) | (+f.z << 1) | +f.c;
  assert.deepEqual([bbc.ticks, pc, sp, a, x, y, flags],
    [reference.elapsedCycles, cpu.pc, cpu.s, cpu.a, cpu.x, cpu.y, cpu.p.asByte() & 0xcf]);
  const ram = Buffer.from(bbc.machine.snapshot().ram);
  assert.ok(ram.equals(cpu.ramRomOs.subarray(0, 0x8000)), `RAM differs at ${tick}`);
  assert.deepEqual(sound, expected);
  return ram;
}
function picture(label?: string) {
  const frame = bbc.bitmap.frame()!;
  assert.ok(painted > deadline - 40_000, "Expected a new field");
  assert.deepEqual([frame.width, frame.height], [512, 248]);
  const mismatch = dots.findIndex((colour, i) => colour !== frame.pixels[i]);
  assert.equal(mismatch, -1, `First differing dot at ${mismatch % 512},${Math.floor(mismatch / 512)} on clock ${bbc.ticks}`);
  if (label) console.log(label, bbc.ticks, digest(dots));
  return dots[191 * 512 + 64];
}
async function press(name: BbcKey, release: number) {
  key(name, true);
  await until(release);
  key(name, false);
}

await press("SHIFT", 2_000_000);
await until(26_000_000);
picture("Title");
await press("N", 26_400_000);
const docked = await until(30_400_000);
assert.deepEqual([docked[0x87], docked[0x8e]], [8, 255]);
picture("Docked");
await press("F0", 30_800_000);
const launch = await until(39_173_186);
assert.equal(cpu.pc, 0x11e3);
assert.ok(launch.subarray(0x11e3, 0x11e3 + 17_437).equals(disc.subarray(0xc600, 0xc600 + 17_437)));
const flying = await until(46_800_000);
assert.deepEqual([cpu.pc, flying[0x87], flying[0x8e]], [0x1782, 0, 0]);
picture("Flight");
const flight = bbc.snapshot(), saved = reference.snapshot();
sound.length = expected.length = 0;

cpu.debugWrite.add((address: number, value: number) => {
  if (address === 0x7727 && cpu.instructionPc === 0x17f1) writes.push([reference.elapsedCycles, value]);
});
key("A", true);
for (let i = 0; i < 15; i++) {
  await until(46_820_000 + i * 40_000);
  const pixel = picture(i === 6 ? "Laser" : undefined);
  assert.equal(pixel, i >= 6 && i <= 10 ? 7 : 0);
}
const fired = await until(47_400_000);
key("A", false);
assert.deepEqual(writes, [[47_017_595, 0x80], [47_239_979, 0]]);
assert.deepEqual(sound[0], [47_048_915, 0xbe]);
assert.equal(sound.length, 19);
assert.equal(digest(fired), "24277ffe352989e4e00cee5bc27a27562fe67c9f9e87d42a46e99d8358187eea");
console.log("Shot matched 15 fields and all 19 timestamped sound writes.");

// Restore the identical flight state for each input. Neither simulator owns the host keyboard.
for (const input of [null, "SPACE", "SLASH", "COMMA", "PERIOD", "S", "X"] as const) {
  bbc = new BbcMicro(roms, flight, audio);
  reference.restore(saved);
  deadline = 46_800_000;
  writes.length = sound.length = expected.length = 0;
  if (input) key(input, true);
  await until(47_058_000);
  if (!input) assert.equal(picture(), 0);
  const ram = await until(47_400_000);
  if (input) key(input, false);
  picture(input ?? "Idle");
  assert.ok(ram[0x8a] !== flying[0x8a]);
  if (!input) assert.equal(sound.length + writes.length, 0);
  if (input === "SPACE" || input === "SLASH") assert.equal(ram[0x7d], input === "SPACE" ? 14 : 10);
  if (input === "COMMA" || input === "PERIOD") assert.equal(ram[0x8d], input === "COMMA" ? 1 : 129);
  if (input === "S" || input === "X") assert.equal(ram[0x7b], input === "S" ? 128 : 0);
}
