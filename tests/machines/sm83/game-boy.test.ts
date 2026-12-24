import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createSm83GameBoy, romImages } from "../../../src/machines/generated/sm83/game-boy.js";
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
  for (const address of [0x8000, 0x9fff, 0xde00, 0xfe00, 0xfe9f, 0xff80, 0xfffe]) {
    memory.write(address, 0x34);
    assert.equal(memory.read(address), 0x34);
  }
  memory.write(0xfdff, 0x56);
  assert.equal(memory.read(0xddff), 0x56);
  memory.write(0xfe00, 0x78);
  assert.equal(memory.read(0xde00), 0x34);
  for (const address of [0xa000, 0xbfff, 0xfea0, 0xff00, 0xff7f, 0xffff]) {
    memory.write(address, 0);
    assert.equal(memory.read(address), 0xff);
  }
  machine.step(); // LD HL,$C123
  machine.step(); // LD (HL),$42
  const checkpoint = machine.snapshot();
  assert.equal(memory.read(0xe123), 0x42);
  const restored = createSm83GameBoy({ cartridge }, checkpoint);
  memory.write(0xc123, 0);
  restored.step(); // LD A,($E123)
  restored.step(); // LDH ($80),A
  assert.equal(restored.step().after.halted, true);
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

function checkLoop(machine: ReturnType<typeof createSm83GameBoy>, fill: number) {
  // Check opcode and operand reads at each entry step against the cartridge.
  const entry = [
    { pc: 0x0100, next: 0x0101, ticks:  4, length: 1 },
    { pc: 0x0101, next: 0x0150, ticks: 20, length: 3 },
    { pc: 0x0150, next: 0x020c, ticks: 36, length: 3 },
    { pc: 0x020c, next: 0x020d, ticks: 40, length: 1 },
  ];
  for (const { pc, next, ticks, length } of entry) {
    const step = machine.step();
    assert.equal(step.before.pc, pc);
    assert.equal(step.after.pc, next);
    assert.equal(machine.clock.ticks, ticks);
    assert.deepEqual(step.accesses, Array.from({ length }, (_, i) => ({
      kind: "read", address: pc + i, value: machine.memory.read(pc + i),
    })));
  }
  let stores = 0, instructions = entry.length;
  while (machine.cpu.snapshot().pc !== 0x021b && machine.clock.ticks < 100_000) {
    const step = machine.step();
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
