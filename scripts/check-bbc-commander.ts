/** Trace DFS writing E.BEEB, then cold-boot the native export on both boards. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BbcMicro } from "../src/machines/6502/bbc-micro/runtime.ts";
import type { BbcKey } from "../src/machines/6502/bbc-micro/keyboard.ts";
import { discCapacity, sectorSize } from "../src/machines/6502/bbc-micro/drive.ts";
import { BBC, checkBbcState, digest, eliteDisplay, newBenchmarkMachine, roms, toSsdOrDsd } from "./bbc-reference.ts";

const original = readFileSync(resolve(process.argv[2]!, "public/discs/elite.ssd"));
assert.equal(digest(original), "548dc8f36378d4f216bb882e465a4fa07474724fae2de8f3af4d08727019d6e6");
const start = 451 * sectorSize;
assert.equal(original.length, start);
const padded = Buffer.alloc(discCapacity);
original.copy(padded);

async function boot(image: Uint8Array, writable: boolean) {
  const bbc = new BbcMicro(roms);
  bbc.drive.mount(image);
  if (writable) bbc.drive.makeWritable();
  const reference = await newBenchmarkMachine("B-stock", {}, { drainKind: "js" });
  reference.loadDiscData(image.slice(), "elite.ssd");
  const cpu = reference.processor, disc = cpu.fdc.drives[0].disc;
  disc.isWriteable = writable;
  const display = eliteDisplay(reference);
  const bytes: number[] = [];
  let tick = 0;
  // Compare command, parameter and data stores, plus every result read. Keep
  // the clock and PC so repeated zeroes near the end of a record cannot hide a slip.
  type Transfer = [number, number, string, number, number];
  const expected: Transfer[] = [];
  cpu.debugWrite.add((address: number, value: number) => {
    if (address >= 0xfe80 && address <= 0xfe84) {
      expected.push([reference.elapsedCycles, cpu.instructionPc, "write", address, value]);
    }
  });
  cpu.debugRead.add((address: number, value: number) => {
    if (address === 0xfe81) expected.push([reference.elapsedCycles, cpu.instructionPc, "read", address, value]);
  });
  async function until(deadline: number) {
    await reference.runFor(deadline - tick);
    tick = deadline;
    const actual: Transfer[] = [];
    while (bbc.ticks < deadline) {
      const step = bbc.step();
      for (const { kind, address, value, tick } of step.transfers) {
        if (kind === "write" ? address >= 0xfe80 && address <= 0xfe84 : address === 0xfe81) {
          actual.push([tick, step.before.pc, kind, address, value]);
          if (address === 0xfe84) bytes.push(value);
        }
      }
      if (step.after.pendingInterrupt) bbc.step();
    }
    assert.deepEqual(actual, expected.splice(0));
    return checkBbcState(bbc, reference);
  }
  async function press(key: BbcKey, hold = 200_000, gap = 600_000) {
    cpu.sysvia.keyDownRaw(BBC[key]);
    bbc.setKey(key, true);
    await until(tick + hold);
    cpu.sysvia.keyUpRaw(BBC[key]);
    bbc.setKey(key, false);
    return until(tick + gap);
  }
  async function name() {
    for (const key of ["B", "E", "E", "B"] as const) await press(key, 140_000, 120_000);
    await press("RETURN");
    await press("K0", 200_000, 0);
  }
  await press("SHIFT", 2_000_000, 24_000_000);
  return { bbc, bytes, until, press, name, referenceImage: () => Buffer.from(toSsdOrDsd(disc)),
    picture: (label: string) => display(bbc, tick, label) };
}

async function trade(writable: boolean) {
  const run = await boot(original, writable);
  await run.press("N", 400_000, 4_000_000);
  await run.press("F1");
  await run.press("K1");
  await run.press("RETURN", 200_000, 3_500_000);
  const ram = await run.press("F8", 200_000, 1_000_000);
  assert.deepEqual([ram.readUInt32BE(0x361), ram[0x36f], ram[0x38d]], [964, 1, 15]);
  await run.press("AT");
  await run.press("K2");
  await run.name();
  return run;
}

const save = await trade(true);
const drive = save.bbc.drive;
await save.until(44_040_000);
assert.equal(Buffer.from(drive.image(8, 16)).toString("ascii"), "BEEB   E");
assert.equal(save.bytes.length, 512);
assert.ok(drive.image(start).every(byte => !byte));
const half = await save.until(46_324_764);
assert.deepEqual([drive.recorded, save.bytes.length], [128, 512 + 130]);
assert.ok(half.subarray(0xb00, 0xb80).equals(drive.image(start, start + 128)));
assert.throws(() => drive.exportSsd(), /transfer/);
const replay = new BbcMicro(roms, JSON.parse(JSON.stringify(save.bbc.snapshot())));
await save.until(52_540_000);
replay.runUntil(52_540_000);
assert.deepEqual(replay.snapshot(), save.bbc.snapshot());
const exported = Buffer.from(drive.exportSsd());
assert.ok(exported.equals(replay.drive.exportSsd()));
assert.ok(exported.equals(save.referenceImage()));
const sector = exported.subarray(start, start + sectorSize);
assert.ok(Buffer.from(save.bytes).equals(Buffer.concat([exported.subarray(0, 512), sector])));
assert.equal(digest(sector), "aff8c270867c7f17f6aecbef92ecf9c9d5d28865718ebb5d23f8c6c8254cb62a");
const changed = [];
for (let at = 0; at < discCapacity; at += sectorSize) {
  if (!exported.subarray(at, at + sectorSize).equals(padded.subarray(at, at + sectorSize))) changed.push(at / sectorSize);
}
assert.deepEqual(changed, [0, 1, 451]);
console.log("Matched the complete SSD and mid-write replay", digest(exported), changed);

const load = await boot(exported, false);
await load.press("Y", 200_000, 1_200_000);
await load.press("K1");
await load.name();
const buffer = await load.until(35_640_407);
assert.ok(buffer.subarray(0xb00, 0xc00).equals(sector));
const loaded = await load.until(37_240_000);
assert.ok(loaded.subarray(0x358, 0x3a3).equals(sector.subarray(0, 75)));
assert.equal(loaded.subarray(0x350, 0x355).toString("ascii"), "BEEB\r");
assert.deepEqual([loaded.readUInt32BE(0x361), loaded[0x36f], loaded[0x38d]], [964, 1, 15]);
await load.press("SPACE", 200_000, 800_000);
load.picture("BEEB docked at Lave with 96.4 Cr");
await load.press("F9", 200_000, 800_000);
load.picture("One tonne of food");

const protectedRun = await trade(false);
await protectedRun.until(43_662_125);
assert.equal(protectedRun.bbc.machine.fdc.inspect(1), 0x12);
await protectedRun.until(52_540_000);
assert.equal(protectedRun.bytes.length, 0);
assert.ok(original.equals(protectedRun.bbc.drive.exportSsd()));
assert.ok(padded.equals(protectedRun.referenceImage()));
console.log("Protected original unchanged after DFS retries.");
