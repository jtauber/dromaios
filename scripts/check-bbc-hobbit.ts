/** Boot The Hobbit from DFS, save to tape and load the exported UEF on two new boards. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { renderMode7 } from "../src/machines/6502/bbc-micro/display.ts";
import type { BbcKey } from "../src/machines/6502/bbc-micro/keyboard.ts";
import { BbcMicro } from "../src/machines/6502/bbc-micro/runtime.ts";
import { uefChunks } from "../src/machines/6502/bbc-micro/uef.ts";
import { BBC, checkBbcState, checkMode7Field, digest, font, loadTapeFromData, newBenchmarkMachine, roms } from "./bbc-reference.ts";

if (!process.argv[3]) throw new Error("Supply the path to the HOB-L disc after the jsbeeb checkout.");
const disc = readFileSync(process.argv[3]);
assert.equal(digest(disc), "34908c74f714be36ba10b8f3f5eff95322ddc2385ad92f0bc845e0b3070ad651");

// The game streams these four regions to OSBPUT. Sample when the first 24
// bytes are in the workspace at $35BE, outside the game's zero page.
function adventure(ram: Buffer) {
  return Buffer.concat([ram.subarray(0x35be, 0x35d6), ram.subarray(0x24b8, 0x2a0e),
    ram.subarray(0x326a, 0x355b), ram.subarray(0x2ab8, 0x3080)]);
}

async function boot() {
  const bbc = new BbcMicro(roms);
  bbc.drive.mount(disc);
  const reference = await newBenchmarkMachine("B-stock", {}, { drainKind: "js" });
  reference.loadDiscData(disc.slice(), "hobbit.ssd");
  const cpu = reference.processor;
  cpu.fdc.drives[0].disc.isWriteable = false;
  let deadline = 0;
  let field: Uint32Array | undefined;
  cpu.video.paint_ext = () => {
    if (reference.elapsedCycles >= deadline - 40_000) field = cpu.video.fb32.slice();
  };

  async function until(tick: number) {
    const budget = tick - deadline;
    deadline = tick;
    field = undefined;
    await reference.runFor(budget);
    bbc.runUntil(deadline);
    return checkBbcState(bbc, reference);
  }

  async function press(key: BbcKey, hold: number, gap = 0) {
    bbc.setKey(key, true);
    cpu.sysvia.keyDownRaw(BBC[key]);
    await until(deadline + hold);
    bbc.setKey(key, false);
    cpu.sysvia.keyUpRaw(BBC[key]);
    if (gap) await until(deadline + gap);
  }

  function screen(label: string, expected: RegExp) {
    const frame = renderMode7(bbc.machine, font);
    assert.ok(field, "Expected a completed MODE 7 field");
    checkMode7Field(frame, field);
    assert.match(frame.text.join(" ").replace(/\s+/g, " "), expected);
    console.log(label, bbc.ticks, digest(frame.pixels));
  }

  async function command(text: string, tick: number, expected: RegExp) {
    for (const char of text) await press(char === " " ? "SPACE" : char as BbcKey, 100_000, 100_000);
    await press("RETURN", 100_000);
    const ram = await until(tick);
    screen(text, expected);
    return ram;
  }

  // Restore inside a character. Both the uninterrupted and restored machine must
  // finish with identical hardware, media, keyboard and screen memory.
  async function replay(tick: number) {
    const restored = new BbcMicro(roms, JSON.parse(JSON.stringify(bbc.snapshot())));
    const ram = await until(tick);
    restored.runUntil(tick);
    assert.deepEqual(restored.snapshot(), bbc.snapshot());
    return ram;
  }

  await press("SHIFT", 2_000_000, 4_000_000);
  for (let page = 0; page < 5; page++) await press("SPACE", 120_000, 880_000);
  await until(14_000_000);
  screen("Title", /Written for the BBC/);
  await press("SPACE", 120_000);
  const hall = await until(29_000_000);
  screen("Hall", /comfortable tunnel like hall.*wooden chest.*Gandalf gives the curious map/);
  return { bbc, cpu, reference, hall, command, press, until, screen, replay };
}

async function save() {
  const game = await boot();
  await game.command("INVENTORY", 36_800_000, /You are carrying\. a curious map/);
  await game.command("OPEN CHEST", 45_800_000, /You open the wooden chest/);
  await game.command("EAST", 56_600_000, /You go east.*dreary hills.*Gandalf takes the curious map/);
  await game.command("SAVE", 60_400_000, /ENTER NAME OF GAME/);
  const state = adventure(await game.command("HILLS", 64_400_000, /RECORD then RETURN/));
  const sent: number[] = [];
  game.cpu.debugWrite.add((address: number, value: number) => {
    if (address === 0xfe09 && game.cpu.instructionPc === 0xf5a5) sent.push(value);
  });
  const { tape } = game.bbc;
  tape.record();
  await game.press("RETURN", 120_000);
  await game.until(255_400_000);
  const recording = tape.snapshot();
  assert.ok(recording.mode === "record" && recording.start !== null);
  assert.equal(recording.frames.length, 2160);
  await game.replay(435_400_000);
  game.screen("Recorded", /SAVE COMPLETE/);
  const image = Buffer.from(tape.exportUef());
  assert.equal(image.length, 4273);
  assert.equal(digest(image), "c99125119dd658b2609040f24e7229f1e713a22187612e015b92c80e76500eae");

  // Check each block, including its header and both CRCs, against the reference
  // ACIA writes. Ignore the padding which the MOS sends between blocks.
  const transmitted = Buffer.from(sent);
  const blocks = uefChunks(Array.from(image)).filter(chunk => chunk.kind === "data");
  assert.equal(blocks.length, 15);
  let next = 0;
  for (const [index, block] of blocks.entries()) {
    const at = block.offset, length = image.readUInt16LE(at + 17);
    assert.equal(image.toString("ascii", at, at + 7), "*HILLS\0");
    assert.equal(image.readUInt16LE(at + 15), index);
    assert.equal(length, index === 14 ? 39 : 256);
    assert.equal(image[at + 19], index === 14 ? 0x80 : 0);
    const bytes = image.subarray(at, at + 26 + length + 2);
    const start = transmitted.indexOf(bytes, next);
    assert.ok(start >= next, `Block ${index} missing from jsbeeb transmission`);
    next = start + bytes.length;
    assert.deepEqual(bytes.subarray(26, -2), state.subarray(index * 256, (index + 1) * 256));
  }
  assert.ok(disc.equals(game.bbc.drive.exportSsd()));
  return { image, state };
}

const { image, state } = await save();
const game = await boot();
assert.deepEqual([adventure(game.hall)[10], state[10]], [1, 4]);
game.bbc.tape.mount(image);
game.cpu.acia.setTape(await loadTapeFromData("HILLS.uef", Uint8Array.from(image), game.reference.model));
await game.command("LOAD", 33_800_000, /ENTER NAME OF GAME/);
await game.command("HILLS", 38_800_000, /PLAY THEN RETURN/);
await game.press("RETURN", 120_000);

// Each laboratory stop is just after a store. For four clocks both copies
// hold $04, until STX puts the operating system's $44 back in zero page.
async function checkPair(tick: number, pc: number, workspace: number, zeroPage: number) {
  const ram = await game.until(tick);
  assert.deepEqual([game.bbc.ticks, game.cpu.pc, ram[0x35c8], ram[0xc8]], [tick, pc, workspace, zeroPage]);
}
await checkPair(53_893_305, 0x0739, 4, 0x44);
await checkPair(53_897_335, 0x070b, 0x44, 4);
await checkPair(53_900_392, 0x0709, 4, 4);
await checkPair(53_900_396, 0x070b, 4, 0x44);

await game.until(124_000_000);
const playing = game.bbc.tape.snapshot();
assert.ok(playing.mode === "play" && playing.chunk === 15 && playing.cell > 0 && playing.remaining > 0);
const restored = await game.replay(264_800_000);
game.screen("Loaded", /LOAD COMPLETE/);
assert.deepEqual(adventure(restored), state);
await game.command("LOOK", 273_600_000, /dreary hills.*Gandalf is carrying a curious map/);
await game.command("INVENTORY", 283_400_000, /You are carrying\. Nothing/);
console.log("Restored", state.length, "bytes from HILLS.uef", image.length, digest(image));
if (process.argv[4]) writeFileSync(process.argv[4], image, { flag: "wx" });
