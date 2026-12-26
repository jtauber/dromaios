/** Run two independent Model Bs. The reference supplies no device values, waits or interrupts. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { BbcMicro } from "../src/machines/6502/bbc-micro/runtime.ts";
import type { BbcTransfer } from "../src/machines/6502/bbc-micro/runtime.ts";
import type { BbcKey } from "../src/machines/6502/bbc-micro/keyboard.ts";
import { renderMode7 } from "../src/machines/6502/bbc-micro/display.ts";
import { romImages } from "../src/machines/generated/6502/bbc-micro.ts";
import { RomImage } from "../src/machines/rom-image.ts";

const root = process.argv[2];
if (!root) throw new Error("Supply the path to the pinned jsbeeb checkout.");
const external = (name: string) => import(pathToFileURL(resolve(root, "src", name)).href);
const { newBenchmarkMachine } = await external("benchmark-machine.js");
const { BBC } = await external("keymap.js");
const { makeChars } = await external("teletext_data.js");
const font: Uint8Array = makeChars();
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const rom = (name: keyof typeof romImages, path: string) =>
  RomImage.verify(readFileSync(resolve(root, "public/roms", path)), romImages[name], async bytes => digest(bytes));
const roms = { os: await rom("os", "os.rom"), basic: await rom("basic", "BASIC.ROM"), dfs: await rom("dfs", "b/DFS-1.2.rom") };

const reference = await newBenchmarkMachine("B-stock", {}, { drainKind: "js" });
const cpu = reference.processor;
let bbc = new BbcMicro(roms);
let state = bbc.machine.cpu.snapshot();
let instructions = 0, interrupts = 0, waits = 0, io = 0, singles = 0, doubles = 0;
let transfers: BbcTransfer[] = [];
let scanned = false;
const digits: number[] = [];
assert.equal(state.pc, 0xd9cd);

function verifyBoundary() {
  const f = state.flags;
  const flags = (+f.n << 7) | (+f.v << 6) | (+f.d << 3) | (+f.i << 2) | (+f.z << 1) | +f.c;
  if (state.pc !== cpu.pc || state.sp !== cpu.s || state.a !== cpu.a || state.x !== cpu.x || state.y !== cpu.y ||
      flags !== (cpu.p.asByte() & 0xcf) || bbc.ticks !== reference.elapsedCycles || transfers.length) {
    throw new Error(`Diverged after instruction ${instructions} at ${bbc.ticks} clocks, PC $${state.pc.toString(16)}.`);
  }
}

// Run one instruction on each board, including any independently accepted interrupt.
cpu.debugInstruction.add(() => {
  verifyBoundary();
  const step = bbc.step();
  instructions++;
  waits += step.waits;
  transfers = step.transfers;
  state = step.after;
  if (instructions === 7) {
    assert.equal(step.before.pc, 0xd9d7);
    assert.deepEqual(transfers, [{ kind: "read", address: 0xfe4e, value: 0x80, tick: 19, waits: 1 }]);
  }
  if (instructions === 214_330) {
    assert.equal(step.before.pc, 0xf12d);
    assert.equal(state.pendingInterrupt, "irq");
    bbc = new BbcMicro(roms, JSON.parse(JSON.stringify(bbc.snapshot())));
  }
  if (state.pendingInterrupt) {
    const entry = bbc.step();
    assert.equal(entry.outcome, "accepted");
    assert.equal(entry.source, "irq");
    state = entry.after;
    if (++interrupts === 1) {
      assert.deepEqual([bbc.ticks, state.pc, state.sp], [724_204, 0xdc1c, 0xe6]);
      assert.deepEqual(bbc.snapshot().ram.slice(0x1e7, 0x1ea), [0x25, 0x2e, 0xf1]);
    }
  }
  if (step.before.pc === 0xf10b && bbc.ticks === 4_000_623) {
    assert.equal(transfers[0]?.address, 0xfe4f);
    assert.equal(transfers[0]?.value, 0xb7);
    scanned = true;
    // Keep P down, including the scanner phase and the interrupt flags.
    bbc = new BbcMicro(roms, JSON.parse(JSON.stringify(bbc.snapshot())));
  }
  if (step.before.pc === 0xcfe6 && bbc.ticks > 6_000_000) {
    for (const access of step.accesses) {
      if (access.kind === "write" && access.address === 0x7d48 + digits.length && digits.length < 2) digits.push(access.value);
    }
  }
});

function checkTransfer(kind: "read" | "write", address: number, value: number) {
  if (address < 0xfc00 || address >= 0xff00) return;
  const transfer = transfers.shift();
  assert.ok(transfer, `Missing ${kind} at ${reference.elapsedCycles}`);
  assert.deepEqual([transfer.kind, transfer.address, transfer.value, transfer.tick], [kind, address, value, reference.elapsedCycles]);
  if (transfer.waits === 1) singles++;
  if (transfer.waits === 2) doubles++;
  io++;
}
cpu.debugRead.add((address: number, value: number) => checkTransfer("read", address, value));
cpu.debugWrite.add((address: number, value: number) => checkTransfer("write", address, value));

let field: Uint32Array | undefined;
cpu.video.paint_ext = () => { if (reference.elapsedCycles > 3_900_000) field = cpu.video.fb32.slice(); };

let deadline = 0;
async function run(clocks: number) {
  deadline += clocks;
  await reference.runFor(clocks);
  verifyBoundary();
  assert.ok(bbc.ticks >= deadline && bbc.ticks < deadline + 20);
}

async function checkPage(answer: boolean) {
  // Stop just after flyback, while the cursor phase still describes the completed field.
  await run((answer ? 7_970_000 : 3_970_000) - deadline);
  const frame = renderMode7(bbc.machine, font);
  assert.deepEqual(frame.text.map(line => line.trimEnd()).filter(Boolean), [
    "BBC Computer 32K", "Acorn DFS", "BASIC", ...(answer ? [">PRINT 6*7", "        42"] : []), ">",
  ]);
  assert.deepEqual(frame.cursor, { row: answer ? 9 : 7, column: 1, visible: answer });
  assert.ok(field);
  // jsbeeb scales twelve dots to sixteen antialiased samples. At each dot's centre
  // a majority-white sample is 199 or brighter. A minority-white one is at most 145.
  for (let y = 0; y < frame.height; y++) {
    for (let x = 0; x < frame.width; x++) {
      const sample = field[(64 + y) * 1024 + 216 + Math.floor((4 * x + 2) / 3)]!;
      const white = (sample & 0xff) > 160;
      if (frame.pixels[y * frame.width + x] !== (white ? 7 : 0)) throw new Error(`Different dot at (${x},${y})`);
    }
  }
  field = undefined;
  await run(30_000);
  const ram = Buffer.from(bbc.snapshot().ram);
  assert.ok(ram.equals(cpu.ramRomOs.subarray(0, 0x8000)), "RAM differs");
  assert.equal(digest(ram), answer ? "024d2ce5314de7372e9dc87350801d7abdc89d5b3e8e5160e9e6c9f37c39c40f"
    : "4221d4ccc2dd8d91f45f8b80907421f1a024520143454520561eef9518573b0e");
  assert.equal(bbc.ticks, answer ? 8_000_001 : 4_000_003);
  console.log(frame.text.map(line => line.trimEnd()).filter(Boolean).join("\n"));
  console.log({ clocks: bbc.ticks, instructions, interrupts, io, waits, dots: frame.pixels.length, ram: digest(ram) });
}

await checkPage(false);
const keys: BbcKey[][] = [["P"], ["R"], ["I"], ["N"], ["T"], ["SPACE"], ["K6"], ["SHIFT", "COLON_STAR"], ["K7"], ["RETURN"]];
for (const chord of keys) {
  for (const key of chord) {
    bbc.setKey(key, true);
    cpu.sysvia.keyDownRaw(BBC[key]);
  }
  await run(140_000);
  for (const key of chord) {
    bbc.setKey(key, false);
    cpu.sysvia.keyUpRaw(BBC[key]);
  }
  await run(120_000);
}
await checkPage(true);
assert.equal(scanned, true);
assert.deepEqual(digits, [0x34, 0x32]);
assert.deepEqual([instructions, interrupts, io, waits, singles, doubles], [2_230_423, 907, 29_173, 29_818, 3358, 13_230]);

// Cold boot again with no reference running and different initial RAM contents.
const other = new BbcMicro(roms);
for (let i = 0; i < 0x8000; i++) other.machine.ram.write(i, 0);
other.runUntil(4_000_000);
assert.equal(renderMode7(other.machine, font).text[7]?.trimEnd(), ">");
console.log("BBC BASIC also reached the prompt from all-zero RAM.");
