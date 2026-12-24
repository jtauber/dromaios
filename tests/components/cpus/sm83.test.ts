import assert from "node:assert/strict";
import { test } from "node:test";
import { CpuSm83 } from "../../../src/components/cpus/generated/sm83-cpu.js";
import type { CpuSm83State } from "../../../src/components/cpus/generated/sm83-cpu.js";
import { InstructionTimingUnavailable } from "../../../src/components/cpus/instruction-timing.js";
import { Ram } from "../../../src/components/memory/ram.js";

const clear = { z: false, n: false, h: false, c: false };
const initial: CpuSm83State = {
  a: 0, b: 0x10, c: 0, d: 0x20, e: 0, h: 0x30, l: 0, pc: 0x100, sp: 0xfffe,
  flags: clear, ime: false, imePending: false, haltBug: false, halted: false, stopped: false,
};
function fixture(bytes: readonly number[], changes: Partial<CpuSm83State> = {}) {
  const ram = new Ram(65536), state = { ...initial, ...changes };
  bytes.forEach((value, i) => ram.write((state.pc + i) & 0xffff, value));
  return { cpu: new CpuSm83(ram, state), ram };
}

// GBDev opcode tables in machine cycles. A pair gives the untaken and taken costs.
// Zero marks an unused byte or the CB prefix, whose table is tested separately.
const jr = [2, 3] as const, jp = [3, 4] as const, call = [3, 6] as const, ret = [2, 5] as const;
const registerRow = [1, 1, 1, 1, 1, 1, 2, 1,  1, 1, 1, 1, 1, 1, 2, 1];
const costs = [
  [1,  3, 2, 2, 1, 1, 2, 1,   5,  2, 2, 2, 1, 1, 2, 1],
  [1,  3, 2, 2, 1, 1, 2, 1,   3,  2, 2, 2, 1, 1, 2, 1],
  [jr, 3, 2, 2, 1, 1, 2, 1,   jr, 2, 2, 2, 1, 1, 2, 1],
  [jr, 3, 2, 2, 3, 3, 3, 1,   jr, 2, 2, 2, 1, 1, 2, 1],
  registerRow, registerRow, registerRow,
  [2, 2, 2, 2, 2, 2, 1, 2,  1, 1, 1, 1, 1, 1, 2, 1],
  registerRow, registerRow, registerRow, registerRow,
  [ret, 3, jp, 4, call, 4, 2, 4,   ret, 4, jp, 0, call, 6, 2, 4],
  [ret, 3, jp, 0, call, 4, 2, 4,   ret, 4, jp, 0, call, 0, 2, 4],
  [3, 3, 2, 0, 0, 4, 2, 4,  4, 1, 4, 0, 0, 0, 2, 4],
  [3, 3, 2, 1, 0, 4, 2, 4,  3, 2, 4, 1, 0, 0, 2, 4],
].flat();

test("SM83 base page covers 244 instructions, both conditional paths and eleven invalid opcodes", () => {
  let supported = 0;
  for (const [opcode, cost] of costs.entries()) {
    if (opcode === 0xcb) continue;
    const code = [opcode, 0, 0x40];
    if (!cost) {
      const { cpu } = fixture(code);
      const record = cpu.step();
      assert.equal(record.outcome, "unsupported");
      assert.deepEqual(record.after, record.before);
      assert.deepEqual(record.instruction?.bytes, [opcode]);
      assert.throws(() => cpu.stepTimed(), InstructionTimingUnavailable);
      continue;
    }
    supported++;
    for (const taken of [false, true]) {
      // In cc, bit 4 chooses Z or C and bit 3 selects the required sense.
      const bit = taken === Boolean(opcode & 8);
      const flags = { ...clear, [opcode & 16 ? "c" : "z"]: bit };
      const { cpu } = fixture(code, { flags });
      const { clocks, ...record } = cpu.stepTimed();
      const cycles = typeof cost === "number" ? cost : cost[taken ? 1 : 0];
      assert.equal(clocks, cycles * 4, opcode.toString(16));
      assert.deepEqual(record, fixture(code, { flags }).cpu.step());
    }
  }
  assert.equal(supported, 244);
});

test("SM83 CB page wraps the fetch and charges for each (HL) read and write", () => {
  for (let opcode = 0; opcode <= 255; opcode++) {
    const { cpu, ram } = fixture([0xcb, opcode], { pc: 0xffff });
    ram.write(0x3000, 0xa5);
    const record = cpu.stepTimed();
    const memory = (opcode & 7) === 6, bit = opcode >= 0x40 && opcode < 0x80;
    assert.equal(record.clocks, !memory ? 8 : bit ? 12 : 16);
    assert.deepEqual(record.instruction, { address: 0xffff, bytes: [0xcb, opcode] });
    assert.equal(record.after.pc, 1);
    assert.deepEqual(record.accesses.slice(2).map(access => access.kind),
      !memory ? [] : bit ? ["read"] : ["read", "write"]);
    if (opcode === 0x36) assert.equal(ram.read(0x3000), 0x5a);
  }
});

test("SM83 rotates clear Z on the short form, test Z on the CB form and preserve carry on BIT", () => {
  const { cpu } = fixture([0x07, 0xcb, 0x07, 0x37, 0xcb, 0x7f]);
  assert.equal(cpu.step().after.af, 0);
  assert.equal(cpu.step().after.af, 0x80);
  assert.equal(cpu.step().after.af, 0x90);
  assert.equal(cpu.step().after.af, 0xb0);
});

test("SM83 decimal adjustment follows addition and subtraction for every pair of packed digits", () => {
  const packed = (n: number) => 16 * Math.floor(n / 10) + n % 10;
  const ram = new Ram(65536);
  ram.write(0x101, 0x27);
  for (const sign of [1, -1]) {
    ram.write(0x100, sign === 1 ? 0x80 : 0x90);
    for (let a = 0; a < 100; a++) for (let b = 0; b < 100; b++) {
      const cpu = new CpuSm83(ram, { ...initial, a: packed(a), b: packed(b) });
      cpu.step();
      const raw = a + sign * b, result = (raw + 100) % 100;
      const f = (result ? 0 : 0x80) | (sign < 0 ? 0x40 : 0) | (raw < 0 || raw > 99 ? 0x10 : 0);
      assert.equal(cpu.step().after.af, packed(result) * 256 + f);
    }
  }
});

test("SM83 stack offsets use signed addresses and unsigned low-byte flags", () => {
  for (const [sp, offset, result, f] of [
    [0x0101, 0xff, 0x0100, 0x30], [0, 0x80, 0xff80, 0], [0xfff0, 0x10, 0, 0x10], [0x0f, 1, 16, 0x20],
  ] as const) {
    const { cpu } = fixture([0xf8, offset, 0xe8, offset], { sp });
    const load = cpu.stepTimed().after;
    assert.deepEqual([load.hl, load.sp, load.af], [result, sp, f]);
    const add = cpu.stepTimed().after;
    assert.deepEqual([add.hl, add.sp, add.af], [result, result, f]);
  }
});

test("SM83 POP AF drops the low nibble, PUSH writes high first and LD (nn),SP wraps low first", () => {
  const { cpu, ram } = fixture([0xf1, 0xf5], { sp: 0xffff });
  ram.write(0xffff, 0xdf);
  ram.write(0, 0x75);
  const pop = cpu.step().after;
  assert.equal(pop.af, 0x75d0);
  assert.equal(pop.sp, 1);
  assert.deepEqual(cpu.step().accesses.slice(1), [
    { kind: "write", address: 0, value: 0x75 }, { kind: "write", address: 0xffff, value: 0xd0 },
  ]);
  const store = fixture([0x08, 0xff, 0xff], { sp: 0xabcd });
  assert.deepEqual(store.cpu.step().accesses.slice(3), [
    { kind: "write", address: 0xffff, value: 0xcd }, { kind: "write", address: 0, value: 0xab },
  ]);
});

test("SM83 EI delays one instruction, DI cancels it and RETI enables on return", () => {
  for (const [index, source] of (["vblank", "lcd", "timer", "serial", "joypad"] as const).entries()) {
    const { cpu, ram } = fixture([0xfb, 0xfb, 0x76]);
    assert.equal(cpu.step().after.imePending, true);
    assert.equal(cpu.interruptTimed(source).clocks, 0);
    assert.equal(cpu.step().after.ime, true);
    assert.equal(cpu.stepTimed().outcome, "halted");
    const idle = cpu.stepTimed();
    assert.equal(idle.clocks, 4);
    assert.equal(idle.instruction, null);
    assert.deepEqual(idle.accesses, []);
    const entry = cpu.interruptTimed(source);
    assert.equal(entry.clocks, 20);
    assert.equal(entry.after.ime, false);
    assert.equal(entry.after.pc, 0x40 + 8 * index);
    assert.deepEqual(entry.accesses, [
      { kind: "write", address: 0xfffd, value: 1 }, { kind: "write", address: 0xfffc, value: 3 },
    ]);
    ram.write(entry.after.pc, 0xd9);
    assert.deepEqual(cpu.stepTimed().after, { ...idle.after, halted: false });
  }
  const { cpu } = fixture([0xfb, 0xf3, 0x00]);
  cpu.step(); cpu.step(); cpu.step();
  assert.equal(cpu.interruptTimed("timer").outcome, "ignored");
});

test("SM83 STOP consumes padding and stays asleep until reset in the DMG profile", () => {
  const { cpu } = fixture([0x10, 0], { ime: true });
  const stop = cpu.stepTimed();
  assert.equal(stop.clocks, 4);
  assert.equal(stop.after.pc, 0x102);
  assert.equal(stop.after.stopped, true);
  assert.equal(cpu.interruptTimed("vblank").outcome, "ignored");
  assert.equal(cpu.stepTimed().instruction, null);
  const reset = cpu.reset();
  assert.deepEqual(reset.accesses, []);
  assert.deepEqual(reset.after, { ...stop.before, pc: 0, ime: false });
});

test("SM83 failures preserve completed transfers and release the guard without advancing HL", () => {
  const ram = new Ram(65536);
  ram.write(0x100, 0x32);
  const cpu = new CpuSm83({ size: ram.size, read: a => ram.read(a), write: () => {
    assert.equal(cpu.snapshot().hl, 0x3000);
    assert.throws(() => cpu.step(), /reentrant/);
    throw new Error("bus failure");
  } }, initial);
  assert.throws(() => cpu.stepTimed(), /bus failure/);
  assert.equal(cpu.snapshot().pc, 0x101);
  assert.equal(cpu.snapshot().hl, 0x3000);
  assert.equal(cpu.reset().after.pc, 0);
});

test("SM83 distinguishes a masked request already pending at HALT from one that wakes an idle CPU", () => {
  const { cpu, ram } = fixture([0x76, 0x06, 0x42]); // HALT, LD B,$42
  const idle = cpu.stepTimed();
  assert.equal(idle.outcome, "halted");
  assert.equal(cpu.stepTimed().instruction, null);
  const resumed = cpu.stepTimed(true);
  assert.deepEqual(resumed.before, idle.after);
  assert.deepEqual([resumed.after.b, resumed.after.pc, resumed.clocks], [0x42, 0x103, 8]);
  const early = new CpuSm83(ram, initial);
  const halt = early.stepTimed(true);
  assert.equal(halt.outcome, "executed");
  assert.equal(halt.clocks, 4);
  assert.equal(halt.after.haltBug, true);
  const held = early.stepTimed();
  assert.deepEqual(held.instruction, { address: 0x101, bytes: [0x06, 0x06] });
  assert.deepEqual([held.after.b, held.after.pc, held.after.haltBug], [6, 0x102, false]);
  assert.deepEqual(new CpuSm83(ram, halt.after).stepTimed(), held);
  assert.equal(early.stepTimed().after.pc, 0x103);
  assert.throws(() => early.stepTimed(1 as never), /Boolean/);
});

test("SM83 holds the very first fetch across a CB prefix, a restart or another HALT", () => {
  const { cpu } = fixture([0x76, 0xcb, 0x00], { pc: 0xffff });
  assert.equal(cpu.step(true).after.haltBug, true);
  const cb = cpu.step();
  assert.deepEqual(cb.instruction, { address: 0, bytes: [0xcb, 0xcb] }); // SET 1,E
  assert.deepEqual([cb.after.pc, cb.after.e], [1, 2]);
  const restart = fixture([0x76, 0xcf]).cpu;
  restart.step(true);
  assert.deepEqual(restart.step().accesses.slice(1), [
    { kind: "write", address: 0xfffd, value: 1 }, { kind: "write", address: 0xfffc, value: 1 },
  ]);
  const repeated = fixture([0x76, 0x76]).cpu;
  repeated.step(true);
  assert.equal(repeated.step(true).after.pc, 0x101);
  assert.equal(repeated.reset().after.haltBug, false);
});

test("SM83 EI followed by HALT with a pending request returns to the HALT instruction", () => {
  const { cpu, ram } = fixture([0xfb, 0x76, 0x00]);
  ram.write(0x40, 0xd9);
  cpu.stepTimed(true);
  const halt = cpu.stepTimed(true);
  assert.equal(halt.after.ime, true);
  assert.equal(halt.after.haltBug, true);
  assert.equal(cpu.interruptTimed("vblank").after.haltBug, false);
  assert.equal(cpu.stepTimed().after.pc, 0x101);
  assert.equal(cpu.stepTimed().outcome, "halted");
  const stop = fixture([0x10, 0]).cpu;
  assert.equal(stop.stepTimed(true).after.haltBug, false);
  assert.equal(stop.stepTimed(true).instruction, null);
});
