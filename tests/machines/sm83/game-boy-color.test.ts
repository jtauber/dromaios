import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createSm83GameBoy } from "../../../src/machines/generated/sm83/game-boy.js";
import { createGameBoyColor, type GameBoyColor } from "../../../src/machines/sm83/color.js";
import { stepGameBoy } from "../../../src/machines/sm83/runtime.js";
import { bankedImage, sha256, verifyCartridge } from "./cartridge.js";

function cartridge(flag: number, ...code: number[]) {
  const bytes = new Uint8Array(0x8000);
  bytes.set(code, 0x100);
  bytes[0x143] = flag;
  return verifyCartridge(bytes, "cgb");
}

const key = 0xff4d, vbk = 0xff4f, svbk = 0xff70;
const stop = [0x10, 0x00];

// This same 32 KiB image can run in another emulator. The guest leaves
// the observations at $C000, outside every window it changes.
function diagnostic() {
  const rom = new Uint8Array(0x8000);
  rom.set([0, 0xc3, 0x50, 1], 0x100); // NOP, JP $0150
  rom[0x143] = 0xc0;
  rom[0x14d] = (-0xc0 - 25) & 0xff;
  const code = [0xf3, 0xaf, 0xe0, 0x40, 0x21, 0, 0xc0]; // DI, LCD off, HL = $C000
  function select(address: number, bank: number) { code.push(0x3e, bank, 0xe0, address & 0xff); }
  function write(address: number, value: number) { code.push(0x3e, value, 0xea, address & 0xff, address >> 8); }
  function record(address: number) { code.push(0xfa, address & 0xff, address >> 8, 0x22); }
  for (const bank of [0, 1]) {
    select(vbk, bank);
    write(0x8123, 0xa0 + bank);
  }
  for (const bank of [0, 1]) {
    select(vbk, bank);
    record(vbk);
    record(0x8123);
  }
  for (let bank = 1; bank <= 7; bank++) {
    select(svbk, bank);
    write(0xd123, 0xb0 + bank);
  }
  for (let bank = 0; bank <= 7; bank++) {
    select(svbk, bank);
    record(svbk);
    record(0xf123);
  }
  for (let i = 0; i < 2; i++) {
    code.push(0xf0, 0x4d, 0xf6, 1, 0xe0, 0x4d, ...stop); // Arm KEY1 and switch.
    code.push(0xf0, 0x4d, 0xe6, 0x81, 0x22);              // Record only the two connected bits.
  }
  rom.set([...code, 0x76, 0x18, 0xfd], 0x150);
  return rom;
}

test("the guest banking and speed probe leaves the same 22 bytes as PyBoy", async () => {
  const board = createGameBoyColor(await verifyCartridge(diagnostic(), "cgb"));
  while (board.clock.ticks < 20_000) {
    if (stepGameBoy(board).instruction?.bytes[0] !== 0x76) continue;
    assert.deepEqual(board.snapshot().work.slice(0, 22), [
      0xfe, 0xa0, 0xff, 0xa1,
      0xf8, 0xb1, 0xf9, 0xb1, 0xfa, 0xb2, 0xfb, 0xb3,
      0xfc, 0xb4, 0xfd, 0xb5, 0xfe, 0xb6, 0xff, 0xb7,
      0x80, 0x00,
    ]);
    return;
  }
  assert.fail("Guest did not reach HALT after two speed switches.");
});

test("the header selects Color features independently of the cartridge controller and title", async () => {
  const bytes = bankedImage(2, 3, 0x10);
  bytes.set(new TextEncoder().encode("FIFTEEN LETTERS"), 0x134);
  bytes[0x143] = 0xc0;
  await assert.rejects(verifyCartridge(bytes), /requires a Game Boy Color/);
  const only = await verifyCartridge(bytes, "cgb");
  assert.equal(only.compatibility, "color-only");
  assert.equal(only.title, "FIFTEEN LETTERS");
  assert.throws(() => createSm83GameBoy({ cartridge: only }), /requires a Game Boy Color/);
  bytes[0x143] = 0x80;
  const dual = await verifyCartridge(bytes);
  assert.equal(dual.compatibility, "dual");
  assert.equal(dual.title, only.title);
  const dmg = createSm83GameBoy({ cartridge: dual });
  assert.equal(dmg.cpu.snapshot().a, 1);
  assert.equal(dmg.memory.read(key), 0xff);
  for (const image of [dual, only]) {
    const { cpu, memory, clock, color } = createGameBoyColor(image);
    assert.equal(clock.hertz, 4_194_304);
    assert.equal(color.compatibility(), false);
    const { af, bc, de, hl, sp, pc } = cpu.snapshot();
    assert.deepEqual([af, bc, de, hl, sp, pc], [0x1180, 0, 0xff56, 0x000d, 0xfffe, 0x100]);
    assert.deepEqual([key, vbk, svbk].map(address => memory.read(address)), [0x7e, 0xfe, 0xf8]);
    memory.write(0x2000, 3);
    assert.equal(memory.read(0x4000), 3);
  }
  assert.throws(() => createGameBoyColor(only, createGameBoyColor(dual).snapshot()), /ROM identity/);
});

test("compatibility mode starts with the title checksum, locks the banks and leaves STOP asleep", async () => {
  for (const [licensee, title, sum, hl] of [[1, 0x43, 0x43, 0x991a], [0x33, 0x58, 0x58, 0x991a],
    [1, 0x59, 0x59, 0x7c], [2, 0x43, 0, 0x7c]] as const) {
    const bytes = new Uint8Array(0x8000);
    bytes.set(stop, 0x100);
    bytes[0x134] = title;
    bytes[0x14b] = licensee;
    bytes.set([0x30, 0x31], 0x144);
    const image = await verifyCartridge(bytes);
    assert.equal(image.compatibility, "monochrome");
    const machine = createGameBoyColor(image);
    const { memory, cpu } = machine;
    const state = cpu.snapshot();
    assert.deepEqual([state.af, state.bc, state.de, state.hl], [0x1180, sum << 8, 8, hl]);
    memory.write(0xff40, 0);
    memory.write(0x8123, 42);
    memory.write(0xd123, 43);
    for (const address of [key, vbk, svbk]) memory.write(address, 7);
    assert.deepEqual([key, vbk, svbk, 0x8123, 0xf123].map(a => memory.read(a)), [0xff, 0xfe, 0xff, 42, 43]);
    stepGameBoy(machine);
    assert.equal(machine.color.switching(), false);
    const restored = createGameBoyColor(image, machine.snapshot());
    assert.equal(stepGameBoy(restored).after.stopped, true);
    assert.equal(restored.color.compatibility(), true);
  }
});

test("both ends of all banks, the partial echo and the LCD access gate survive a checkpoint", async () => {
  const image = await cartridge(0x80);
  const board = createGameBoyColor(image);
  const { memory } = board;
  memory.write(0xcfff, 0xa5);
  for (let bank = 1; bank <= 7; bank++) {
    memory.write(svbk, 0xf8 | bank);
    memory.write(0xd000, bank);
    memory.write(0xfdff, 10 + bank);
    memory.write(0xdfff, 20 + bank);
  }
  for (const bank of [0, 1]) {
    memory.write(vbk, 0xfe | bank);
    memory.write(0x8000, 30 + bank);
    memory.write(0x9fff, 40 + bank);
  }
  for (let i = 0; i < 20; i++) stepGameBoy(board);
  assert.equal(board.chip.mode(), 3);
  assert.equal(memory.read(0x8000), 0xff);
  memory.write(0x8000, 0x99);
  const restored = createGameBoyColor(image, board.snapshot());
  const bus = restored.memory;
  assert.equal(bus.read(0x9fff), 0xff);
  bus.write(0xff40, 0);
  assert.equal(bus.read(0x8000), 31);
  assert.equal(bus.read(0xf000), 7);
  for (const bank of [0, 1]) {
    bus.write(vbk, bank);
    assert.deepEqual([bus.read(vbk), bus.read(0x8000), bus.read(0x9fff)], [0xfe | bank, 30 + bank, 40 + bank]);
  }
  for (let selector = 0; selector <= 7; selector++) {
    bus.write(svbk, selector);
    const bank = selector || 1;
    assert.deepEqual([svbk, 0xefff, 0xf000, 0xddff, 0xdfff].map(a => bus.read(a)),
      [0xf8 | selector, 0xa5, bank, 10 + bank, 20 + bank]);
  }
  const state = board.snapshot();
  assert.throws(() => createGameBoyColor(image, { ...state, color: { ...state.color, work: 8 } }), /Invalid cgb/);
});

function finishSwitch(board: GameBoyColor) {
  let cycles = 0;
  while (board.color.switching()) {
    const idle = stepGameBoy(board);
    assert.equal(idle.instruction, null);
    assert.equal(idle.clocks, 4);
    assert.equal(idle.accesses.length, 0);
    assert.ok(++cycles <= 2050);
  }
  return cycles;
}

test("KEY1 and STOP switch both ways, hold DIV and restore in the middle of the pause", async () => {
  const image = await cartridge(0xc0, ...stop, 0x00, ...stop, 0x00, ...stop);
  const board = createGameBoyColor(image);
  const { memory } = board;
  memory.write(key, 0xff);
  assert.equal(memory.read(key), 0x7f);
  memory.write(key, 0x80);
  assert.equal(memory.read(key), 0x7e);
  memory.write(key, 1);
  const instruction = stepGameBoy(board);
  assert.equal(instruction.after.pc, 0x102);
  assert.equal(instruction.after.stopped, true);
  assert.equal(board.clock.ticks, 4);
  assert.equal(memory.read(key), 0xfe);
  for (let i = 0; i < 1025; i++) stepGameBoy(board);
  const half = board.snapshot();
  assert.equal(half.chip.divider, 0);
  assert.equal(half.color.wait, 1025);
  assert.equal(half.clock.ticks, 2054);
  const restored = createGameBoyColor(image, half);
  for (const machine of [board, restored]) {
    assert.equal(finishSwitch(machine), 1025);
    assert.equal(machine.clock.ticks, 4104);
    assert.equal(machine.cpu.snapshot().stopped, false);
    assert.equal(machine.chip.snapshot().divider, 0);
    assert.equal(stepGameBoy(machine).after.pc, 0x103);
    assert.equal(machine.clock.ticks, 4106);
    machine.memory.write(key, 1);
    assert.equal(machine.memory.read(key), 0xff);
    stepGameBoy(machine);
    assert.equal(machine.memory.read(key), 0x7e);
    assert.equal(finishSwitch(machine), 2050);
    assert.equal(machine.clock.ticks, 12308);
    assert.equal(stepGameBoy(machine).after.pc, 0x106);
    assert.equal(machine.clock.ticks, 12312);
    stepGameBoy(machine);
    assert.equal(machine.color.switching(), false);
    assert.equal(machine.cpu.snapshot().stopped, true);
  }
  assert.deepEqual(restored.snapshot(), board.snapshot());
  assert.throws(() => createGameBoyColor(image, { ...half, clock: { ticks: 2055 } }), /clock phase/);
  assert.throws(() => createGameBoyColor(image, { ...half, clock: { ticks: 2058 } }), /clock phase/);
  const legacyPort = { ...half.chip, sc: 1, color_serial: false };
  assert.throws(() => createGameBoyColor(image, { ...half, chip: legacyPort }), /Color mode/);
  assert.throws(() => createGameBoyColor(image, { ...half, cpu: { ...half.cpu, stopped: false } }), /speed switch/);
  assert.throws(() => createGameBoyColor(image, { ...half, color: { ...half.color, armed: true } }), /Invalid cgb/);
});

test("double speed doubles CPU, timer and serial progress while LCD, sound and RTC keep board time", async () => {
  const bytes = bankedImage(2, 3, 0x10);
  bytes[0x143] = 0x80;
  for (const speed of [1, 2]) {
    // Both runs idle at HALT with the oscillators running.
    bytes.set(speed === 2 ? [...stop, 0x76] : [0x76], 0x100);
    const board = createGameBoyColor(await verifyCartridge(bytes));
    const { memory, chip, cartridge, sound, clock } = board;
    if (speed === 2) {
      memory.write(key, 1);
      stepGameBoy(board);
      finishSwitch(board);
    }
    memory.write(0xff04, 0);
    memory.write(0xff07, 4); // One timer increment per 1,024 CPU clocks.
    memory.write(0xff02, 0x81);
    const start = clock.ticks, frame = chip.frame(), line = chip.ly(), rtc = cartridge.clock!.phase;
    const phase = sound.snapshot().phase;
    let cpu = 0, samples = 0;
    while (clock.ticks - start < 70224) {
      cpu += stepGameBoy(board, undefined, () => samples++).clocks;
      if (clock.ticks - start === 456) assert.equal(chip.ly(), line + 1);
      if (clock.ticks - start === 2048) assert.equal(chip.serialBits(), speed === 1 ? 4 : 0);
      if (clock.ticks - start === 8192) assert.equal(sound.snapshot().phase, (phase + 1) % 8);
    }
    assert.equal(cpu, 70224 * speed);
    assert.equal(chip.frame() - frame, 1);
    assert.equal(cartridge.clock!.phase - rtc, 70224 / 4);
    assert.equal(sound.snapshot().phase, phase);
    assert.equal(samples, Math.floor(clock.ticks / 64) - Math.floor(start / 64));
    assert.equal(memory.read(0xff05), Math.floor(cpu / 1024));
    assert.equal(memory.read(0xff01), 0xff);
  }
});

test("OAM DMA uses the active video and work banks at the CPU rate", async () => {
  const image = await cartridge(0xc0, ...stop, 0x76);
  const board = createGameBoyColor(image);
  const { memory, objects } = board;
  memory.write(key, 1);
  stepGameBoy(board);
  finishSwitch(board);
  stepGameBoy(board);
  memory.write(0xff40, 0);
  memory.write(vbk, 1);
  memory.write(svbk, 6);
  for (const page of [0x80, 0xd0]) {
    for (let i = 0; i < 160; i++) memory.write((page << 8) + i, page ^ i);
    const start = board.clock.ticks;
    memory.write(0xff46, page);
    const times: number[] = [];
    for (let cycle = 0; cycle < 162; cycle++) stepGameBoy(board, byte => times.push(byte.clock - start));
    assert.equal(times.length, 160);
    assert.deepEqual([times[0], times[159]], [6, 324]);
    for (let i = 0; i < 160; i++) assert.equal(objects.read(i), page ^ i);
  }
});

const tetris = process.env.GAME_BOY_TETRIS;
test("Tetris clears its first 4 KiB in Color compatibility mode", { skip: !tetris }, async () => {
  const board = createGameBoyColor(await verifyCartridge(readFileSync(tetris!), "cgb"));
  assert.equal(board.color.compatibility(), true);
  assert.equal(board.cpu.snapshot().bc, 0xdb00);
  for (let i = 0; i < 0x1000; i++) board.memory.write(0xd000 + i, 0xa5);
  while (board.clock.ticks < 98_560) stepGameBoy(board);
  assert.equal(board.clock.ticks, 98_560);
  assert.equal(board.cpu.snapshot().pc, 0x021b);
  assert.ok(board.snapshot().work.slice(0x1000, 0x2000).every(byte => byte === 0));
});

// PC, I/O register and value from the original dromaios-gameboy Color core.
for (const { game, path, compatibility, writes } of [
  { game: "Gold", path: process.env.GAME_BOY_GOLD, compatibility: "dual",
    writes: [[0x5d03, vbk, 1], [0x5d11, vbk, 0]] },
  { game: "Crystal", path: process.env.GAME_BOY_CRYSTAL, compatibility: "color-only",
    writes: [[0x025d, svbk, 1], [0x01d7, svbk, 1], [0x0247, vbk, 1], [0x024d, vbk, 0],
      [0x5896, vbk, 1], [0x58a4, vbk, 0], [0x58cd, svbk, 5], [0x58dc, svbk, 0xf9]] },
] as const) {
  test(`Pokémon ${game} selects the same RAM banks as the reference at startup`, { skip: !path }, async () => {
    const image = await verifyCartridge(readFileSync(path!), "cgb");
    assert.equal(image.compatibility, compatibility);
    const board = createGameBoyColor(image);
    const trace: number[][] = [];
    while (board.clock.ticks < 1_000_000 && trace.length < writes.length) {
      const step = stepGameBoy(board);
      for (const access of step.accesses) {
        if (access.kind === "write" && (access.address === vbk || access.address === svbk)) {
          trace.push([step.before.pc, access.address, access.value]);
        }
      }
    }
    assert.deepEqual(trace, writes);
    if (game === "Crystal") {
      assert.equal(board.cartridge.banks?.upper, 2);
      assert.equal(board.cpu.snapshot().pc, 0x58de);
      assert.equal(board.clock.ticks, 972_240);
      const { video, work } = board.snapshot();
      assert.ok(video.every(byte => byte === 0));
      const bank5 = Uint8Array.from(work.slice(0x5000, 0x6000));
      assert.equal(sha256(bank5), "8e344d75da9e117156634db93a1c5c15055dd9eb1d51e63c8af249b0d735aeba");
    }
  });
}
