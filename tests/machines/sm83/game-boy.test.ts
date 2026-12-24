import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createSm83GameBoy, romImages } from "../../../src/machines/generated/sm83/game-boy.js";
import { stepGameBoy } from "../../../src/machines/sm83/runtime.js";
import type { GameBoy, SpriteTransfer } from "../../../src/machines/sm83/runtime.js";
import { RomImage } from "../../../src/machines/rom-image.js";

function verify(bytes: Uint8Array) {
  return RomImage.verify(bytes, romImages.cartridge, async data => createHash("sha256").update(data).digest("hex"));
}

test("Game Boy maps both cartridge halves, the partial work RAM echo and the limits of each RAM", async () => {
  const bytes = new Uint8Array(0x8000);
  bytes.set([0x21, 0x23, 0xc1, 0x36, 0x42, 0xfa, 0x23, 0xe1, 0xe0, 0x80, 0x76], 0x100);
  bytes[0x4000] = 0xa5;
  const cartridge = await verify(bytes);
  const machine = createSm83GameBoy({ cartridge });
  const { memory, clock, cpu } = machine;
  assert.equal(clock.hertz, 4_194_304);
  const { af, bc, de, hl, sp, pc } = cpu.snapshot();
  assert.deepEqual([af, bc, de, hl, sp, pc], [0x01b0, 0x0013, 0x00d8, 0x014d, 0xfffe, 0x0100]);
  memory.write(0x4000, 0);
  assert.equal(memory.read(0x4000), 0xa5);
  memory.write(0xff40, 0); // Stop the LCD to make all display RAM accessible.
  for (const address of [0x8000, 0x9fff, 0xde00, 0xfe00, 0xfe9f, 0xff80, 0xfffe]) {
    memory.write(address, 0x34);
    assert.equal(memory.read(address), 0x34);
  }
  memory.write(0xfdff, 0x56);
  assert.equal(memory.read(0xddff), 0x56);
  memory.write(0xfe00, 0x78);
  assert.equal(memory.read(0xde00), 0x34);
  for (const address of [0xa000, 0xbfff, 0xfea0, 0xff00, 0xff7f]) {
    memory.write(address, 0);
    assert.equal(memory.read(address), 0xff);
  }
  stepGameBoy(machine); // LD HL,$C123
  stepGameBoy(machine); // LD (HL),$42
  const checkpoint = machine.snapshot();
  assert.equal(memory.read(0xe123), 0x42);
  const restored = createSm83GameBoy({ cartridge }, checkpoint);
  memory.write(0xc123, 0);
  stepGameBoy(restored); // LD A,($E123)
  stepGameBoy(restored); // LDH ($80),A
  assert.equal(stepGameBoy(restored).after.halted, true);
  assert.equal(restored.high.read(0), 0x42);
  assert.equal(restored.clock.ticks, 12 + 12 + 16 + 12 + 4);
  bytes[0x4000] = 0;
  const other = await verify(bytes);
  assert.throws(() => createSm83GameBoy({ cartridge: other }, checkpoint), /Snapshot ROM identity/);
  assert.throws(() => createSm83GameBoy({ cartridge: null }, checkpoint), /Snapshot ROM identity/);
});

test("Game Boy accepts only 32 KiB ROM-only cartridges without external RAM", async () => {
  await assert.rejects(verify(new Uint8Array(0x10000)), /32768 bytes/);
  for (const field of [0x147, 0x148, 0x149]) {
    const bytes = new Uint8Array(0x8000);
    bytes[field] = 1;
    await assert.rejects(verify(bytes), /declared header/);
  }
});

const tetris = process.env.GAME_BOY_TETRIS;
test("Tetris (World) (Rev 1) clears $DFFF down to $D000 and reaches $021B at clock 98,560", { skip: !tetris }, async () => {
  const cartridge = await verify(readFileSync(tetris!));
  assert.equal(cartridge.sha256, "0d6535aef23969c7e5af2b077acaddb4a445b3d0df7bf34c8acef07b51b015c3");
  for (const fill of [0, 0xa5]) {
    const machine = createSm83GameBoy({ cartridge });
    for (let i = 0; i < machine.work.size; i++) machine.work.write(i, fill);
    checkLoop(machine, fill);
  }
});

function checkLoop(machine: GameBoy, fill: number) {
  // Check opcode and operand reads at each entry step against the cartridge.
  const entry = [
    { pc: 0x0100, next: 0x0101, ticks:  4, length: 1 },
    { pc: 0x0101, next: 0x0150, ticks: 20, length: 3 },
    { pc: 0x0150, next: 0x020c, ticks: 36, length: 3 },
    { pc: 0x020c, next: 0x020d, ticks: 40, length: 1 },
  ];
  for (const { pc, next, ticks, length } of entry) {
    const step = stepGameBoy(machine);
    assert.equal(step.before.pc, pc);
    assert.equal(step.after.pc, next);
    assert.equal(machine.clock.ticks, ticks);
    assert.deepEqual(step.accesses, Array.from({ length }, (_, i) => ({
      kind: "read", address: pc + i, value: machine.memory.read(pc + i),
    })));
  }
  let stores = 0, instructions = entry.length;
  while (machine.cpu.snapshot().pc !== 0x021b && machine.clock.ticks < 100_000) {
    const step = stepGameBoy(machine);
    assert.equal(step.outcome, "executed");
    instructions++;
    for (const access of step.accesses) {
      if (access.kind !== "write") continue;
      assert.equal(step.before.pc, 0x0214);
      assert.equal(access.address, 0xdfff - stores);
      assert.equal(access.value, 0);
      stores++;
      if (stores === 1) assert.equal(machine.clock.ticks, 76);
      if (stores === 4096) assert.equal(machine.clock.ticks, 98_536);
    }
  }
  const { pc, af, bc, de, hl, sp } = machine.cpu.snapshot();
  assert.deepEqual([pc, af, bc, de, hl, sp], [0x021b, 0x00c0, 0, 0x00d8, 0xcfff, 0xfffe]);
  assert.equal(machine.clock.ticks, 98_560);
  assert.equal(instructions, 12_327);
  assert.equal(stores, 4096);
  for (let i = 0; i < machine.work.size; i++) assert.equal(machine.work.read(i), i < 4096 ? fill : 0);
}

async function program(...code: number[]) {
  const bytes = new Uint8Array(0x8000);
  bytes.set(code, 0x100);
  bytes[0x40] = 0xd9; // RETI
  return verify(bytes);
}

test("Game Boy services one enabled request at a time, including the clocks used to enter and return", async () => {
  const machine = createSm83GameBoy({ cartridge: await program(0xfb, 0x00) }); // EI, NOP
  const { chip, memory } = machine;
  memory.write(0xffff, 0x05);
  memory.write(0xff0f, 0xff);
  assert.equal(chip.pending(), 1);
  assert.equal(stepGameBoy(machine).after.imePending, true);
  assert.equal(stepGameBoy(machine).after.ime, true);
  const first = stepGameBoy(machine);
  assert.equal(first.outcome, "accepted");
  assert.equal(first.source, "vblank");
  assert.equal(first.after.pc, 0x40);
  assert.equal(first.clocks, 20);
  assert.equal(memory.read(0xff0f), 0xfe);
  assert.equal(chip.pending(), 4);
  assert.equal(stepGameBoy(machine).after.pc, 0x102);
  const next = stepGameBoy(machine);
  assert.equal(next.outcome, "accepted");
  assert.equal(next.source, "timer");
  assert.equal(next.after.pc, 0x50);
  assert.equal(memory.read(0xff0f), 0xfa);
  assert.equal(chip.pending(), 0);
  assert.equal(machine.clock.ticks, 64);
  assert.equal(chip.snapshot().dot, 64);
  assert.equal(chip.snapshot().divider, 0xab40);
});

test("Game Boy clocks the timer during HALT and distinguishes a later wake from the HALT bug", async () => {
  const cartridge = await program(0x76, 0x06, 0x42); // HALT, LD B,$42
  const machine = createSm83GameBoy({ cartridge });
  const { memory } = machine;
  memory.write(0xffff, 4); // The initial VBlank request is masked.
  memory.write(0xff05, 0xff);
  memory.write(0xff07, 5);
  assert.equal(stepGameBoy(machine).after.halted, true);
  for (let i = 0; i < 4; i++) {
    assert.equal(machine.chip.pending(), 0);
    assert.equal(stepGameBoy(machine).instruction, null);
  }
  assert.equal(machine.clock.ticks, 20);
  assert.equal(machine.chip.pending(), 4);
  assert.equal(stepGameBoy(machine).after.b, 0x42);
  assert.equal(memory.read(0xff0f), 0xe5);

  const early = createSm83GameBoy({ cartridge });
  early.memory.write(0xffff, 1);
  assert.equal(stepGameBoy(early).after.haltBug, true);
  const restored = createSm83GameBoy({ cartridge }, early.snapshot());
  const load = stepGameBoy(restored);
  assert.deepEqual(load.accesses.map(access => access.kind === "read" && access.address), [0x101, 0x101]);
  assert.equal(load.after.b, 6);
  assert.equal(load.after.pc, 0x102);
  assert.equal(load.after.haltBug, false);
  assert.equal(restored.chip.pending(), 1);
});

test("Game Boy sees a stack write to IE before selecting the vector, but only for the high byte", async () => {
  for (const [sp, request, vector, remaining] of [
    [0, 0x04, 0x00, 0x04], // Pushing $01 to IE cancels dispatch.
    [0, 0x05, 0x40, 0x04], // VBlank is still enabled.
    [1, 0x08, 0x58, 0x00], // The low byte changes IE after selection.
  ] as const) {
    const cartridge = await program(0x31, sp, 0, 0xfb, 0x00); // LD SP,nn, EI, NOP
    const machine = createSm83GameBoy({ cartridge });
    machine.memory.write(0xffff, request);
    machine.memory.write(0xff0f, request);
    stepGameBoy(machine);
    stepGameBoy(machine);
    stepGameBoy(machine);
    const entry = stepGameBoy(machine);
    assert.equal(entry.outcome, "accepted");
    assert.equal(entry.after.ime, false);
    assert.equal(entry.after.pc, vector);
    assert.equal(machine.memory.read(0xff0f), 0xe0 | remaining);
  }
});

test("Game Boy sprite search charges a shared tile wait once and stops at ten matches", async () => {
  const cartridge = await program(0x76); // HALT with IE clear
  const machine = createSm83GameBoy({ cartridge });
  const { chip, objects, memory } = machine;
  memory.write(0xff40, 0x93);
  for (let i = 0; i < 11; i++) {
    objects.write(i * 4, 16);
    objects.write(i * 4 + 1, i === 0 ? 11 : 8);
  }
  stepGameBoy(machine);
  const restored = createSm83GameBoy({ cartridge }, machine.snapshot());
  for (const board of [machine, restored]) {
    while (board.clock.ticks < 80) stepGameBoy(board);
    // All ten share a background tile. The leftmost sprite waits five dots.
    assert.equal(board.chip.snapshot().count, 10);
    assert.equal(board.chip.snapshot().stall, 10 * 6 + 5);
    while (board.clock.ticks < 312) stepGameBoy(board);
    assert.equal(board.chip.mode(), 3);
    stepGameBoy(board);
    assert.equal(board.chip.mode(), 0);
  }
  assert.deepEqual(restored.snapshot(), machine.snapshot());
  assert.equal(chip.snapshot().dot, 316);
});

test("Game Boy restores a sprite transfer at byte 80 with the CPU halted in high RAM", async () => {
  const cartridge = await program(0x3e, 0xc0, 0xc3, 0x80, 0xff); // LD A,$C0, JP $FF80
  const machine = createSm83GameBoy({ cartridge });
  const { chip, memory, clock } = machine;
  memory.write(0xff40, 0);
  const values = Array.from({ length: 160 }, (_, i) => i ^ 0xa5);
  values.forEach((value, i) => memory.write(0xc000 + i, value));
  memory.write(0xff80, 0xe0); // LDH ($46),A
  memory.write(0xff81, 0x46);
  memory.write(0xff82, 0x76); // HALT
  stepGameBoy(machine);
  stepGameBoy(machine);
  stepGameBoy(machine);
  assert.equal(clock.ticks, 36);
  assert.equal(chip.copying(), false);
  assert.equal(stepGameBoy(machine).after.halted, true);
  assert.equal(chip.dmaAddress(), 0xc000);
  assert.equal(chip.copying(), true);
  assert.equal(memory.read(0x100), 0xff);
  assert.equal(memory.read(0xc000), 0xff);
  memory.write(0xc000, 0);
  assert.equal(memory.read(0xff46), 0xc0);
  assert.equal(memory.read(0xff82), 0x76);

  function half(board: GameBoy) {
    const trace: SpriteTransfer[] = [];
    for (let i = 0; i < 80; i++) stepGameBoy(board, byte => trace.push(byte));
    return trace;
  }
  const first = half(machine);
  assert.equal(machine.objects.read(79), values[79]);
  assert.equal(machine.objects.read(80), 0);
  assert.equal(memory.read(0xfe00), 0xff);
  const restored = createSm83GameBoy({ cartridge }, machine.snapshot());
  const second = half(machine);
  assert.deepEqual(half(restored), second);
  assert.deepEqual(restored.snapshot(), machine.snapshot());
  assert.deepEqual([...first, ...second], values.map((value, i) => ({
    clock: 44 + 4 * i, source: 0xc000 + i, destination: 0xfe00 + i, value,
  })));
  assert.equal(clock.ticks, 680);
  assert.equal(chip.copying(), false);
  assert.equal(memory.read(0xfe00), 0xa5);
  assert.deepEqual(machine.snapshot().objects, values);
});

test("Tetris accepts its first VBlank at 494,924 and starts the DMA instruction at 496,344", { skip: !tetris }, async () => {
  const cartridge = await verify(readFileSync(tetris!));
  const machine = createSm83GameBoy({ cartridge });
  const { clock, chip, memory } = machine;
  const trace: SpriteTransfer[] = [];
  const step = () => stepGameBoy(machine, byte => trace.push(byte));
  function runTo(target: number) {
    while (clock.ticks < target) {
      const record = step();
      assert.notEqual(record.outcome, "accepted");
      assert.equal(record.accesses.some(access => access.kind === "write" && access.address === 0xff46), false);
    }
    assert.equal(clock.ticks, target);
  }
  runTo(65_668);
  assert.equal(machine.cpu.snapshot().pc, 0x0215);
  assert.equal(chip.mode(), 1);
  assert.equal(chip.ly(), 144);
  runTo(494_900);
  assert.equal(machine.cpu.snapshot().imePending, true);
  assert.equal(step().after.ime, true);
  assert.equal(clock.ticks, 494_904);
  const entry = step();
  assert.equal(entry.outcome, "accepted");
  assert.equal(entry.source, "vblank");
  assert.equal(clock.ticks, 494_924);
  assert.equal(entry.clocks, 20);
  assert.deepEqual([entry.before.pc, entry.after.pc, entry.after.sp], [0x02bc, 0x0040, 0xcffd]);
  assert.deepEqual(entry.accesses, [
    { kind: "write", address: 0xcffe, value: 0x02 },
    { kind: "write", address: 0xcffd, value: 0xbc },
  ]);
  assert.equal(memory.read(0xff0f), 0xe0);
  assert.equal(memory.read(0xffff), 9);
  runTo(496_344);
  const start = step();
  assert.equal(start.before.pc, 0xffb8);
  assert.deepEqual(start.accesses, [
    { kind: "read", address: 0xffb8, value: 0xe0 },
    { kind: "read", address: 0xffb9, value: 0x46 },
    { kind: "write", address: 0xff46, value: 0xc0 },
  ]);
  assert.equal(clock.ticks, 496_356);
  assert.equal(trace.length, 0);
  while (clock.ticks < 496_684) assert.ok(step().before.pc >= 0xff80);
  const checkpoint = machine.snapshot();
  assert.equal(checkpoint.chip.index, 81);
  while (clock.ticks < 497_000) assert.ok(step().before.pc >= 0xff80);
  assert.deepEqual(trace, Array.from({ length: 160 }, (_, i) => ({
    clock: 496_364 + i * 4, source: 0xc000 + i, destination: 0xfe00 + i, value: 0,
  })));
  assert.equal(chip.copying(), false);
  assert.equal(step().after.pc, 0x01d8);
  assert.equal(clock.ticks, 497_016);

  const replay = createSm83GameBoy({ cartridge }, checkpoint);
  const remaining: SpriteTransfer[] = [];
  while (replay.clock.ticks < 497_016) stepGameBoy(replay, byte => remaining.push(byte));
  assert.deepEqual(remaining, trace.slice(81));
  assert.deepEqual(replay.snapshot(), machine.snapshot());
});
