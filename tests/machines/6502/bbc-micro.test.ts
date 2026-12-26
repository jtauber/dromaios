import assert from "node:assert/strict";
import { test } from "node:test";
import { BbcMicro } from "../../../src/machines/6502/bbc-micro/runtime.js";
import { create6502BbcMicro } from "../../../src/machines/generated/6502/bbc-micro.js";

const empty = { os: null, basic: null, dfs: null };

function program(...bytes: number[]) {
  const snapshot = new BbcMicro(empty).snapshot();
  const bbc = new BbcMicro(empty, { ...snapshot, cpu: { ...snapshot.cpu, pc: 0x200 } });
  bytes.forEach((value, i) => bbc.machine.ram.write(0x200 + i, value));
  return bbc;
}

test("Model B ROM aliases, I/O holes and mirrored VIAs", () => {
  const { board, memory, user, system, clock } = create6502BbcMicro(empty);
  assert.equal(clock.hertz, 2_000_000);
  for (let bank = 0; bank < 16; bank++) {
    memory.write(0xfe30, bank);
    assert.equal(board.basicSelected(), bank % 4 === 0);
    assert.equal(board.dfsSelected(), bank % 4 === 1);
    board.videoByte(0x65);
    memory.write(0x8000, 0x42);
    assert.equal(memory.read(0x8000), bank % 4 >= 2 ? 0x65 : 0xff);
  }
  assert.deepEqual([0xfc00, 0xfdff, 0xfe08, 0xfe09, 0xfe10, 0xfe20, 0xfe30, 0xfe80, 0xfea0, 0xfee0, 0xfeff]
    .map(address => memory.read(address)), [255, 255, 2, 0, 0, 255, 254, 0, 254, 254, 254]);
  memory.write(0xfe10, 0x64);
  assert.equal(memory.read(0xfe08), 8);
  memory.write(0xfe5e, 0x82);
  memory.write(0xfe6e, 0x90);
  assert.equal(memory.read(0xfe4e), 0x82);
  assert.equal(memory.read(0xfe7e), 0x90);
  system.ca1Input(true);
  system.ca1Input(false);
  assert.equal(user.irq(), false);
  assert.equal(system.irq(), true);
  memory.write(0xfe5d, 2);
  assert.equal(system.irq(), false);
  memory.write(0xfe80, 0x35);
  for (const [i, byte] of [0x0d, 0x0c, 0x0a, 0x00].entries()) {
    assert.equal(memory.read(0xfe80), i ? 0x80 : 0x90);
    memory.write(0xfe81, byte);
  }
  assert.equal(memory.read(0xfe80), 0);
});

test("Model B bus extends slow transfers individually, including the provisional indexed read", () => {
  const bbc = program(0xad, 0x4e, 0xfe, 0xad, 0x4e, 0xfe, 0xa2, 1, 0x9d, 0x4c, 0xfe, 0xbd, 0xff, 0xfe);
  const { board } = bbc.machine;
  for (let group = 0xfc00; group < 0xff00; group += 32) {
    const slow = group < 0xfe20 || group === 0xfe40 || group === 0xfe60 || group === 0xfec0;
    assert.equal(board.waitClocks(group, false), slow ? 1 : 0);
    assert.equal(board.waitClocks(group + 31, true), slow ? 2 : 0);
  }
  assert.deepEqual(bbc.step().transfers, [{ kind: "read", address: 0xfe4e, value: 0x80, waits: 1, tick: 5 }]);
  assert.equal(bbc.step().clocks, 6);
  bbc.step();
  const store = bbc.step();
  assert.equal(store.clocks, 8);
  assert.deepEqual(store.transfers.map(t => [t.kind, t.address, t.waits, t.tick]),
    [["read", 0xfe4d, 2, 19], ["write", 0xfe4d, 1, 21]]);
  const load = bbc.step();
  assert.equal(load.clocks, 7);
  assert.equal(load.transfers[0]?.address, 0xfe00, "Page correction reads the CRTC on the way to OS ROM");
});

test("Model B samples IRQ before the final slow write clears the source", () => {
  const bbc = program(0x58, 0x8d, 0x61, 0xfe); // CLI, STA user ORA
  const { user, system } = bbc.machine;
  user.write(14, 0x82);
  user.ca1Input(true);
  user.ca1Input(false);
  assert.equal(system.irq(), false);
  assert.equal(bbc.step().after.pendingInterrupt, undefined);
  const store = bbc.step();
  assert.equal(store.after.pendingInterrupt, "irq");
  assert.equal(user.irq(), false);
  const restored = new BbcMicro(empty, JSON.parse(JSON.stringify(bbc.snapshot())));
  const irq = bbc.step();
  assert.equal(irq.outcome, "accepted");
  assert.equal(irq.clocks, 7);
  assert.deepEqual(restored.step(), irq);
  assert.deepEqual(restored.snapshot(), bbc.snapshot());
});

test("IC32 switches between automatic CA2 scans and manual PA7 sense, including Shift", () => {
  const output = (register: number, byte: number) => [0xa9, byte, 0x8d, 0x40 + register, 0xfe];
  const bbc = program(...output(2, 15), ...output(12, 4), ...output(0, 11),
    ...output(0, 3), ...output(3, 0x7f), ...output(15, 0x37), 0xad, 0x4f, 0xfe,
    ...output(15, 0), 0xad, 0x4f, 0xfe, ...output(15, 0x37), 0xad, 0x4f, 0xfe);
  const { system, board } = bbc.machine;
  for (let i = 0; i < 6; i++) bbc.step();
  assert.equal(board.autoscan(), true);
  bbc.setKey("SHIFT", true);
  assert.equal(system.inspect(13) & 1, 0);
  bbc.setKey("P", true);
  assert.equal(system.inspect(13) & 1, 1);
  for (let i = 0; i < 6; i++) bbc.step();
  assert.equal(board.autoscan(), false);
  assert.equal(bbc.step().after.a, 0xb7);
  bbc.step(); bbc.step();
  assert.equal(bbc.step().after.a, 0x80);
  bbc.setKey("P", false);
  bbc.step(); bbc.step();
  assert.equal(bbc.step().after.a, 0x37);
});

test("A centred ADC conversion finishes on CB1 after restoring a busy board", () => {
  const bbc = program(0xa9, 0x0e, 0x8d, 0xc0, 0xfe, 0x4c, 5, 2);
  bbc.step();
  bbc.step();
  const start = bbc.ticks;
  bbc.runUntil(start + 10_000);
  const restored = new BbcMicro(empty, bbc.snapshot());
  for (const board of [bbc, restored]) {
    const { memory, system } = board.machine;
    board.runUntil(start + 19_998);
    assert.equal(memory.read(0xfec0), 0x8e);
    assert.equal(system.inspect(13) & 16, 0);
    board.step();
    assert.equal(system.inspect(13) & 16, 16);
    assert.deepEqual([0xfec0, 0xfec1, 0xfec2].map(a => memory.read(a)), [0x6e, 0x80, 0]);
  }
  assert.deepEqual(restored.snapshot(), bbc.snapshot());
});

test("BBC Micro restores checkpoints from before the drive VIA power-on profile", () => {
  const bbc = new BbcMicro(empty);
  bbc.machine.system.write(7, 0x41);
  const old = JSON.parse(JSON.stringify(bbc.snapshot()));
  delete old.system.cold1;
  delete old.user.cold1;
  assert.deepEqual(new BbcMicro(empty, old).snapshot(), bbc.snapshot());
  assert.equal(Object.hasOwn(old.system, "cold1"), false);
});
