import assert from "node:assert/strict";
import { test } from "node:test";
import { CpuZ80 } from "../../../../src/components/cpus/generated/z80-cpu.js";
import type { CpuZ80State } from "../../../../src/components/cpus/generated/z80-cpu.js";
import { InstructionTimingUnavailable } from "../../../../src/components/cpus/instruction-timing.js";
import { cbRows, edOpcodes, indexes, indexByteOpcodes, indexOpcodes, initialState, IoRam } from "./helpers.js";

// Zilog UM0080 timing tables, with the shorter path for each conditional instruction.
// Prefix selectors are zero here and checked on their own pages.
const low = [
  4, 10,  7, 6,  4,  4,  7, 4,  4, 11,  7, 6, 4, 4, 7, 4,
  8, 10,  7, 6,  4,  4,  7, 4, 12, 11,  7, 6, 4, 4, 7, 4,
  7, 10, 16, 6,  4,  4,  7, 4,  7, 11, 16, 6, 4, 4, 7, 4,
  7, 10, 13, 6, 11, 11, 10, 4,  7, 11, 13, 6, 4, 4, 7, 4,
];
const high = [
  5, 10, 10, 10, 10, 11, 7, 11, 5, 10, 10,  0, 10, 17, 7, 11,
  5, 10, 10, 11, 10, 11, 7, 11, 5,  4, 10, 11, 10,  0, 7, 11,
  5, 10, 10, 19, 10, 11, 7, 11, 5,  4, 10,  4, 10,  0, 7, 11,
  5, 10, 10,  4, 10, 11, 7, 11, 5,  6, 10,  4, 10,  0, 7, 11,
];

function baseCost(opcode: number) {
  if (opcode < 0x40) return low[opcode]!;
  if (opcode >= 0xc0) return high[opcode - 0xc0]!;
  if (opcode === 0x76) return 4;
  return (opcode & 7) === 6 || (opcode >= 0x70 && opcode <= 0x77) ? 7 : 4;
}

function edCost(opcode: number) {
  if (opcode >= 0xa0) return 16; // Single or final iteration
  switch (opcode & 7) {
    case 0: case 1: return 12; // I/O
    case 2: return 15; // ADC/SBC
    case 3: return 20; // LD (nn),rr and LD rr,(nn)
    case 4: case 6: return 8; // NEG and IM
    case 5: return 14; // RETN and RETI
    default: return opcode >= 0x60 ? 18 : 9; // Nibbles or I/R
  }
}

function indexCost(opcode: number) {
  if (indexByteOpcodes.includes(opcode)) return opcode === 0x26 || opcode === 0x2e ? 11 : 8;
  switch (opcode) {
    case 0x09: case 0x19: case 0x29: case 0x39: case 0xe5: return 15;
    case 0x21: case 0xe1: return 14;
    case 0x22: case 0x2a: return 20;
    case 0x23: case 0x2b: case 0xf9: return 10;
    case 0x34: case 0x35: case 0xe3: return 23;
    case 0xe9: return 8;
    default: return 19;
  }
}

function prepare(bytes: readonly number[], state: Partial<CpuZ80State> = {}) {
  const ram = new IoRam(), before = initialState(state);
  bytes.forEach((value, i) => ram.write(before.pc + i, value));
  ram.accesses.length = 0;
  return { cpu: new CpuZ80(ram, before, ram.ports), ram };
}

function check(bytes: readonly number[], expected: number, state: Partial<CpuZ80State> = {}) {
  const timed = prepare(bytes, state), ordinary = prepare(bytes, state);
  const label = Buffer.from(bytes).toString("hex");
  const { clocks, ...record } = timed.cpu.stepTimed();
  assert.equal(clocks, expected, label);
  assert.deepEqual(record, ordinary.cpu.step(), label);
  assert.deepEqual(timed.ram.accesses, ordinary.ram.accesses, label);
}

function condition(opcode: number, taken: boolean) {
  const selectors = opcode < 0x40 ? ["z", "c"] : ["z", "c", "pv", "s"];
  const flag = selectors[(opcode >> 4) % selectors.length]!;
  return { flags: { ...initialState().flags, [flag]: taken === Boolean(opcode & 8) } };
}

test("all supported Z80 forms have nominal T-states and unchanged bus effects", () => {
  let total = 0;
  for (let opcode = 0; opcode <= 0xff; opcode++) {
    const clocks = baseCost(opcode);
    if (!clocks) continue;
    check([opcode], clocks, { ...condition(opcode, false), b: 1 });
    total++;
  }
  for (const { base, name } of cbRows) {
    for (let register = 0; register < 8; register++) {
      check([0xcb, base + register], register !== 6 ? 8 : name === "BIT" ? 12 : 15);
      total++;
    }
    for (const { prefix } of indexes) {
      check([prefix, 0xcb, 0xff, base + 6], name === "BIT" ? 20 : 23);
      total++;
    }
  }
  for (const opcode of edOpcodes) {
    check([0xed, opcode], edCost(opcode), { b: opcode & 2 ? 1 : 0, c: 1 });
    total++;
  }
  for (const { prefix } of indexes) for (const opcode of indexOpcodes) {
    check([prefix, opcode], indexCost(opcode));
    total++;
  }
  assert.equal(total, 698 + 92);
});

test("taken Z80 control paths cost extra even when the target equals fall-through", () => {
  for (const opcode of [0x20, 0x28, 0x30, 0x38]) check([opcode, 0], 12, condition(opcode, true));
  check([0x10, 0], 13, { b: 0 });
  for (let opcode = 0xc0; opcode < 0x100; opcode += 8) {
    const taken = condition(opcode, true);
    check([opcode], 11, taken);
    check([opcode + 2], 10, taken); // JP always costs ten.
    check([opcode + 4, 0x03, 0x20], 17, taken);
  }
});

test("rewinding costs five extra T-states on each block family, including port transfers", () => {
  for (const opcode of [0xb0, 0xb1, 0xb2, 0xb3, 0xb8, 0xb9, 0xba, 0xbb]) {
    const { cpu } = prepare([0xed, opcode], { b: opcode & 2 ? 2 : 0, c: 2 });
    assert.equal(cpu.stepTimed().clocks, 21);
    assert.equal(cpu.stepTimed().clocks, 16);
  }
  for (const opcode of [0xb1, 0xb9]) check([0xed, opcode], 16, { a: 0, b: 0, c: 2 }); // Early match
});

test("HALT retires once, EI inhibits one instruction, then idle M1 periods refresh without reading RAM", () => {
  const { cpu, ram } = prepare([0xfb, 0x76], { iff1: false, r: 0xfd, im: 1 });
  const never = () => assert.fail("declined offer acknowledged");
  assert.equal(cpu.interruptTimed("irq", never).clocks, 0);
  assert.equal(cpu.stepTimed().clocks, 4);
  assert.equal(cpu.interruptTimed("irq", never).clocks, 0);
  const halt = cpu.stepTimed();
  assert.equal(halt.clocks, 4);
  assert.equal(halt.after.r, 0xff);
  assert.equal(halt.after.halted, true);
  assert.deepEqual(cpu.step().after, halt.after);
  ram.accesses.length = 0;
  const idle = cpu.stepTimed();
  assert.equal(idle.instruction, null);
  assert.equal(idle.clocks, 4);
  assert.equal(idle.outcome, "halted");
  assert.deepEqual(idle.after, { ...halt.after, r: 0x80 });
  assert.deepEqual(ram.accesses, []);
  const irq = cpu.interruptTimed("irq", () => 0xff);
  assert.equal(irq.clocks, 13);
  assert.equal(irq.after.pc, 0x38);
  assert.equal(irq.after.halted, false);
  assert.equal(irq.after.r, 0x81);
});

test("Z80 entry clocks distinguish NMI, vectored IRQ and an IM 0 supplied instruction", () => {
  const { cpu } = prepare([]);
  assert.equal(cpu.interruptTimed("nmi").clocks, 11);
  assert.equal(cpu.interruptTimed("nmi").clocks, 0);
  for (const [im, bytes, expected] of [
    [0, [0xff], 13], [0, [0x00], 6], [0, [0xdd, 0xcb, 0, 0x46], 22],
    [0, [0x20, 0], 14], [1, [0x12], 13], [2, [0x12], 19],
  ] as const) {
    const timed = prepare([], { im }), ordinary = prepare([], { im });
    let count = 0;
    const { clocks, ...record } = timed.cpu.interruptTimed("irq", () => bytes[count++]!);
    assert.equal(clocks, expected);
    assert.equal(count, bytes.length);
    let next = 0;
    assert.deepEqual(record, ordinary.cpu.interrupt("irq", () => bytes[next++]!));
  }
});

test("unavailable timing preserves decode rejection and completed IRQ acceptance effects", () => {
  const { cpu } = prepare([0xdd, 0xcb, 0xf0, 0x00], { im: 0 });
  const before = cpu.snapshot();
  assert.throws(() => cpu.stepTimed(), InstructionTimingUnavailable);
  assert.deepEqual(cpu.snapshot(), before);
  const bytes = [0xcb, 0x30];
  assert.throws(() => cpu.interruptTimed("irq", () => bytes.shift()!), (error: unknown) =>
    error instanceof InstructionTimingUnavailable && error.address === undefined && error.bytes.length === 2);
  assert.equal(cpu.snapshot().iff1, false);
  assert.equal(cpu.snapshot().r, 0x80);
  assert.equal(cpu.snapshot().pc, before.pc);
});
