import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createSm83GameBoy } from "../../../src/machines/generated/sm83/game-boy.js";
import { createGameBoyColor } from "../../../src/machines/sm83/color.js";
import { createGameBoyLink, type LinkShift } from "../../../src/machines/sm83/link.js";
import { stepGameBoy, type GameBoy } from "../../../src/machines/sm83/runtime.js";
import { program, verifyCartridge } from "./cartridge.js";

async function consoleWith(...code: number[]) {
  return createSm83GameBoy({ cartridge: await program(...code) });
}

function arm({ memory }: GameBoy, data: number, clock: "internal" | "external") {
  memory.write(0xff0f, 0);
  memory.write(0xff01, data);
  memory.write(0xff02, clock === "internal" ? 0x81 : 0x80);
}

test("unplugged DMG waits for an external clock, cancels cleanly and shifts in ones on internal clock", async () => {
  const board = await consoleWith(0x76);
  const { memory, chip, clock } = board;
  const advance = (end: number) => { while (clock.ticks < end) stepGameBoy(board); };
  assert.equal(memory.read(0xff02), 0x7e);
  arm(board, 0, "external");
  advance(4096);
  assert.equal(memory.read(0xff02), 0xfe);
  assert.equal(memory.read(0xff01), 0);
  assert.equal(memory.read(0xff0f), 0xe0);
  memory.write(0xff02, 0xff);
  advance(4096 + 304);
  assert.equal(chip.serialBits(), 0);
  advance(4096 + 308);
  assert.equal(memory.read(0xff01), 1);
  memory.write(0xff02, 1);
  advance(8192);
  assert.equal(chip.serialBits(), 0);
  assert.equal(memory.read(0xff01), 1);
  assert.equal(memory.read(0xff0f), 0xe0);
  arm(board, 0, "internal");
  advance(8192 + 308 + 7 * 512);
  assert.equal(memory.read(0xff01), 0xff);
  assert.equal(memory.read(0xff02), 0x7f);
  assert.equal(memory.read(0xff0f), 0xe8);
});

for (const driver of [1, 2] as const) test(`P${driver} drives a simultaneous exchange across unlike instructions and HALT`, async () => {
  const a = await consoleWith(0x76), b = await consoleWith(0x18, 0xfe); // HALT and JR -2
  arm(a, 0xa5, driver === 1 ? "internal" : "external");
  arm(b, 0x3c, driver === 2 ? "internal" : "external");
  const shifts: LinkShift[] = [];
  const pair = createGameBoyLink(a, b, event => shifts.push(event));
  for (let i = 1; i <= 8; i++) {
    const clock = 308 + 512 * (i - 1);
    while (a.clock.ticks < clock) {
      pair.step();
      assert.ok(Math.abs(a.clock.ticks - b.clock.ticks) <= 20);
    }
    assert.equal(shifts.length, i);
    assert.deepEqual(shifts[i - 1], { clock, driver, first: (0xa5 >> (8 - i)) & 1, second: (0x3c >> (8 - i)) & 1 });
    assert.equal(a.memory.read(0xff01), ((0xa53c >>> (8 - i)) & 0xff));
    assert.equal(b.memory.read(0xff01), ((0x3ca5 >>> (8 - i)) & 0xff));
    for (const board of [a, b]) {
      assert.equal(board.chip.serialBits(), i % 8);
      assert.equal(board.memory.read(0xff0f), i < 8 ? 0xe0 : 0xe8);
      assert.equal(board.memory.read(0xff02) & 0x80, i < 8 ? 0x80 : 0);
    }
  }
});

for (const driver of [1, 2] as const) test(`P${driver}'s DIV writes set the cable phase independently`, async () => {
  // Clear DIV at T=8 before arming. The next fall is at 264. With bit 7
  // high, clear DIV to force a shift at 412, then wait two transitions.
  const source = await consoleWith(0xe0, 4, ...new Array<number>(97).fill(0), 0xe0, 4, 0x76);
  const partner = await consoleWith(0x18, 0xfe);
  stepGameBoy(source);
  stepGameBoy(partner);
  arm(source, 0x80, "internal");
  arm(partner, 0x40, "external");
  const shifts: LinkShift[] = [];
  const [a, b] = driver === 1 ? [source, partner] : [partner, source];
  const pair = createGameBoyLink(a, b, event => shifts.push(event));
  while (a.clock.ticks < 940) pair.step();
  assert.deepEqual(shifts.map(s => [s.driver, s.clock]), [[driver, 412], [driver, 920]]);
  assert.equal(source.memory.read(0xff01), 1);
  assert.equal(partner.memory.read(0xff01), 2);
});

test("a data write immediately before the edge supplies the bit seen by the partner", async () => {
  // Eight clocks for LD A,$80 then 72 NOPs. The LDH data access occupies clocks 304–308.
  const a = await consoleWith(0x76);
  const b = await consoleWith(0x3e, 0x80, ...new Array<number>(72).fill(0), 0xe0, 1);
  arm(a, 0, "internal");
  arm(b, 0, "external");
  const pair = createGameBoyLink(a, b);
  while (a.clock.ticks < 308) pair.step();
  assert.equal(a.memory.read(0xff01), 1);
  assert.equal(b.memory.read(0xff01), 0);
  assert.equal(b.chip.serialBits(), 1);
});

test("serial requests wake both halted CPUs and enter the serial vector independently", async () => {
  const cartridge = await program(0xfb, 0, 0x76); // EI, NOP, HALT
  const machines = [createSm83GameBoy({ cartridge }), createSm83GameBoy({ cartridge })] as const;
  const pair = createGameBoyLink(...machines);
  for (const board of machines) {
    board.memory.write(0xffff, 8);
    arm(board, 0, "external");
  }
  while (pair.first.clock.ticks < 4096) pair.step();
  for (const board of machines) assert.equal(board.cpu.snapshot().halted, true);
  pair.second.memory.write(0xff02, 0x81);
  while (pair.first.clock.ticks < 8008) pair.step();
  for (const board of machines) {
    assert.equal(board.cpu.snapshot().pc, 0x58);
    assert.equal(board.memory.read(0xff0f), 0xe0);
    assert.equal(board.memory.read(0xfffc), 3);
  }
});

const directory = process.env.GAME_BOY_SERIAL;
for (const name of ["02-interrupts", "instr_timing"]) {
  test(`Blargg ${name} reports success through the second Game Boy's serial register`, { skip: !directory }, async () => {
    const cartridge = await verifyCartridge(readFileSync(join(directory!, name + ".gb")));
    const first = createSm83GameBoy({ cartridge });
    const receiver = await consoleWith(0x76);
    const pair = createGameBoyLink(first, receiver);
    arm(receiver, 0xff, "external");
    let text = "";
    while (!text.endsWith("Passed") && first.clock.ticks < 5_000_000) {
      pair.step();
      if (receiver.memory.read(0xff0f) & 8) {
        text += String.fromCharCode(receiver.memory.read(0xff01));
        arm(receiver, 0xff, "external");
      }
    }
    assert.equal(text, name + "\n\n\nPassed");
  });
}
// The test jumps to $7000 with A set. Read the _out suffix following
// the model name. Some ROMs publish different results for each console.
const gambatte = process.env.GAME_BOY_GAMBATTE_SERIAL;
for (const model of ["dmg", "cgb"] as const) {
  test(`Gambatte serial timing, DIV resets and interrupt collisions on ${model}`, { skip: !gambatte }, async () => {
    const cases = readdirSync(gambatte!).filter(name => name.includes("_dmg08") && name.endsWith(".gbc"));
    assert.equal(cases.length, 36);
    for (const name of cases.sort()) {
      const bytes = readFileSync(join(gambatte!, name));
      if (model === "dmg" && name.includes("_start83_")) {
        // Four tests publish a DMG expectation despite a CGB-only header.
        assert.equal(bytes[0x143], 0xc0);
        bytes[0x143] = 0x80;
      }
      const cartridge = await verifyCartridge(bytes, model);
      const board = model === "cgb" ? createGameBoyColor(cartridge) : createSm83GameBoy({ cartridge });
      let state = board.cpu.snapshot();
      while (state.pc !== 0x7000 && board.clock.ticks < 18_200) state = stepGameBoy(board).after;
      assert.equal(state.pc, 0x7000, name);
      const result = name.slice(name.indexOf(model)).match(/_out([0-9A-F]{2})/i);
      assert.ok(result, name);
      assert.equal(state.a, Number.parseInt(result[1]!, 16), name);
    }
  });
}
