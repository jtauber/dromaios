import assert from "node:assert/strict";
import { test } from "node:test";
import { Cpu6502 } from "../../../../src/components/cpus/generated/6502-cpu.js";
import { Cpu6510, type Cpu6510Snapshot } from "../../../../src/components/cpus/generated/6510-cpu.js";
import type { BusCycle, ClockedByteConnection } from "../../../../src/components/cpus/clocked-bus.js";
import { Ram } from "../../../../src/components/memory/ram.js";

const state = {
  a: 0x55, x: 5, y: 1, pc: 0x200, sp: 0xff,
  flags: { n: false, v: false, d: false, i: false, z: false, c: false },
};
function fixture(code: number[], initial: Partial<Cpu6510Snapshot> = {}, hooks: Partial<ClockedByteConnection> = {}) {
  const ram = new Ram(65536);
  const start = { ...state, ddr: 0, port: 0, ...initial };
  code.forEach((value, i) => ram.write(start.pc + i, value));
  const cpu = new Cpu6510({ size: ram.size, read: a => ram.read(a), write: (a, v) => ram.write(a, v), ...hooks }, start);
  return { cpu, ram };
}

test("all documented forms agree with the 6502 on effects and cost, with one transfer per core clock", () => {
  for (const offset of [0x40, 0xff]) {
    let count = 0;
    for (let opcode = 0; opcode <= 255; opcode++) {
      const code = [opcode, offset, 0x30];
      const { cpu, ram } = fixture(code);
      const reference = () => {
        const memory = new Ram(65536);
        code.forEach((byte, i) => memory.write(state.pc + i, byte));
        memory.write(offset, offset);
        return new Cpu6502(memory, state);
      };
      // $FF wraps to the port direction register, which here reads zero like RAM.
      ram.write(offset, offset);
      const base = reference().step();
      if (base.outcome === "unsupported") {
        assert.equal(cpu.step().outcome, "unsupported");
        continue;
      }
      const result = cpu.stepTimed(), tag = opcode.toString(16);
      const expected = reference().stepTimed();
      assert.equal(result.clocks, expected.clocks, tag);
      assert.equal(result.waits, 0);
      assert.deepEqual(result.cycles, result.accesses);
      assert.equal(result.cycles.length, result.clocks);
      assert.deepEqual(result.instruction, expected.instruction);
      const { ddr, port, ...after } = result.after;
      assert.deepEqual(after, expected.after, tag);
      assert.deepEqual(result.accesses.filter(a => a.kind === "write"), base.accesses.filter(a => a.kind === "write"), tag);
      count++;
    }
    assert.equal(count, 151 + 1); // Documented instructions plus NMOS NOP #byte.
  }
});

test("indexed, indirect and branch dummy reads put the uncorrected address on the bus", () => {
  function addresses(code: number[], pc = 0x200) {
    const { cpu, ram } = fixture(code, { pc });
    ram.write(0x10, 0xff); ram.write(0x11, 0x30);
    return cpu.stepTimed().cycles.map(cycle => cycle.address);
  }
  assert.deepEqual(addresses([0xb5, 0xfe]), [0x200, 0x201, 0xfe, 3]);
  assert.deepEqual(addresses([0xbd, 0xff, 0x30]), [0x200, 0x201, 0x202, 0x3004, 0x3104]);
  assert.deepEqual(addresses([0x9d, 0x10, 0x30]), [0x200, 0x201, 0x202, 0x3015, 0x3015]);
  assert.deepEqual(addresses([0xa1, 0x0b]), [0x200, 0x201, 0x0b, 0x10, 0x11, 0x30ff]);
  assert.deepEqual(addresses([0xb1, 0x10]), [0x200, 0x201, 0x10, 0x11, 0x3000, 0x3100]);
  assert.deepEqual(addresses([0xd0, 0xfe], 0x2fe), [0x2fe, 0x2ff, 0x300, 0x3fe]);
});

test("JSR and RTS interleave instruction and stack reads in bus order", () => {
  const { cpu, ram } = fixture([0x20, 0x80, 0x40]);
  ram.write(0x4080, 0x60);
  assert.deepEqual(cpu.step().cycles.map(c => c.address), [0x200, 0x201, 0x1ff, 0x1ff, 0x1fe, 0x202]);
  const rts = cpu.stepTimed();
  assert.deepEqual(rts.cycles.map(c => c.address), [0x4080, 0x4081, 0x1fd, 0x1fe, 0x1ff, 0x202]);
  assert.equal(rts.after.pc, 0x203);
});

test("reset releases outputs before reading the vector and substitutes stack reads for writes", () => {
  const driven: number[][] = [];
  const { cpu, ram } = fixture([], { sp: 1, ddr: 0x2f, port: 0xe7, pendingInterrupt: "irq" },
    { portChanged: (ddr, port) => driven.push([ddr, port]) });
  ram.write(0xfffc, 0xe2); ram.write(0xfffd, 0xfc);
  const reset = cpu.reset();
  assert.equal(reset.clocks, 7);
  assert.deepEqual(reset.accesses.map(a => a.address), [0x200, 0x200, 0x101, 0x100, 0x1ff, 0xfffc, 0xfffd]);
  assert.ok(reset.accesses.every(a => a.kind === "read"));
  assert.deepEqual(driven, [[0x2f, 0xe7], [0, 0]]);
  assert.equal(reset.before.port, 0xe7);
  assert.equal(reset.after.pc, 0xfce2);
  assert.equal(reset.after.sp, 0xfe);
  assert.equal(reset.after.pendingInterrupt, undefined);
  assert.equal(cpu.interruptTimed("irq").clocks, 0);
});

test("RDY holds a side-effecting dummy read without repeating it and never stalls either INC write", () => {
  let ticks = 0;
  const reads: number[] = [], writes: number[] = [], observed: BusCycle[] = [];
  const { cpu } = fixture([], {}, {
    ready(address) { assert.ok(ticks < 7); return address !== 0x3004 || ticks >= 5; },
    tick(cycle) { observed.push(cycle); ticks++; },
    read(address) { reads.push(address); return [0xfe, 0xff, 0x30][address - 0x200] ?? 9; },
    write(address, byte) { assert.equal(address, 0x3104); writes.push(byte); },
  });
  const result = cpu.stepTimed();
  assert.deepEqual(reads, [0x200, 0x201, 0x202, 0x3004, 0x3104]);
  assert.deepEqual(writes, [9, 10]);
  assert.deepEqual(observed, result.cycles);
  assert.equal(result.waits, 2);
  assert.equal(result.clocks, 9);
  assert.equal(result.accesses.length, 7);
});

test("a timer can assert IRQ during a held fetch and an edge during stalled entry can redirect it", () => {
  let periods = 0;
  const { cpu, ram } = fixture([0xea], {}, { ready: () => periods >= 3, tick: () => periods++ });
  const nop = cpu.stepSampled(period => ({ irq: period >= 3, nmi: false }));
  assert.equal(nop.clocks, 5);
  assert.equal(nop.after.pendingInterrupt, "irq");
  ram.write(0xfffb, 0x88);
  const calls: number[] = [];
  let elapsed = 0;
  const restored = new Cpu6510({ size: ram.size, read: a => ram.read(a), write: (a, v) => ram.write(a, v),
    ready: () => elapsed >= 2, tick: () => elapsed++ }, nop.after);
  const entry = restored.stepSampled(period => {
    assert.ok(elapsed >= period);
    calls.push(period);
    return { irq: false, nmi: period === 6 };
  });
  assert.deepEqual(calls, [6]);
  assert.equal(entry.clocks, 9);
  assert.ok("source" in entry && entry.source === "nmi");
  assert.deepEqual(entry.accesses.map(a => a.address), [0x201, 0x201, 0x1ff, 0x1fe, 0x1fd, 0xfffa, 0xfffb]);
  assert.equal(entry.after.pc, 0x8800);
});

test("a held final read keeps the interrupt poll open until the last wait", () => {
  for (const arrival of [45, 46]) {
    let periods = 0;
    const { cpu } = fixture([0xa5, 0x64], {}, {
      ready: address => address !== 0x64 || periods >= 45,
      tick: () => periods++,
    });
    const lda = cpu.stepSampled(period => ({ irq: period >= arrival, nmi: false }));
    assert.equal(lda.clocks, 46);
    assert.equal(lda.waits, 43);
    assert.equal(lda.after.pendingInterrupt, arrival === 45 ? "irq" : undefined);
  }
});
