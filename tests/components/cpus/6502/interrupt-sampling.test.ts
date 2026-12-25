import assert from "node:assert/strict";
import { test } from "node:test";
import { Cpu6502 } from "../../../../src/components/cpus/generated/6502-cpu.js";
import { InstructionTimingUnavailable } from "../../../../src/components/cpus/instruction-timing.js";
import { Ram } from "../../../../src/components/memory/ram.js";

const idle = () => ({ irq: false, nmi: false });
const irq = () => ({ irq: true, nmi: false });
const both = () => ({ irq: true, nmi: true });

function fixture(code: number[], masked = false, pc = 0x200, sp = 0xe9) {
  const ram = new Ram(65536);
  code.forEach((value, i) => ram.write(pc + i, value));
  ram.write(0xfffa, 0x34); ram.write(0xfffb, 0x12);
  ram.write(0xfffc, 0x00); ram.write(0xfffd, 0x80);
  ram.write(0xfffe, 0x1c); ram.write(0xffff, 0xdc);
  const cpu = new Cpu6502(ram, { pc, sp, a: 0, x: 0, y: 0,
    flags: { n: false, v: false, d: false, i: masked, z: false, c: true } });
  return { cpu, ram };
}

test("BBC OS CLI / SEI recognises IRQ with I clear but saves I set, even across a checkpoint", () => {
  const { cpu, ram } = fixture([0x58, 0x78], true, 0xf12c);
  const cli = cpu.stepSampled(irq);
  assert.equal(cli.after.flags.i, false);
  assert.equal(cli.after.pendingInterrupt, undefined);
  const sei = cpu.stepSampled(irq);
  assert.equal(sei.after.flags.i, true);
  assert.equal(sei.after.pendingInterrupt, "irq");
  assert.deepEqual(sei.accesses, [{ kind: "read", address: 0xf12d, value: 0x78 }]);
  assert.equal(ram.read(0x1e9), 0);
  const restored = new Cpu6502(fixture([]).ram, JSON.parse(JSON.stringify(sei.after)));
  const entry = cpu.stepSampled(idle);
  assert.deepEqual(restored.stepSampled(idle), entry);
  assert.equal(entry.outcome, "accepted");
  assert.equal(entry.source, "irq");
  assert.equal(entry.instruction, null);
  assert.equal(entry.clocks, 7);
  assert.deepEqual(entry.before, sei.after);
  assert.equal(entry.after.sp, 0xe6);
  assert.equal(entry.after.pc, 0xdc1c);
  assert.ok(!("pendingInterrupt" in entry.after));
  assert.deepEqual(entry.accesses, [
    { kind: "write", address: 0x1e9, value: 0xf1 }, { kind: "write", address: 0x1e8, value: 0x2e },
    { kind: "write", address: 0x1e7, value: 0x25 }, { kind: "read", address: 0xfffe, value: 0x1c },
    { kind: "read", address: 0xffff, value: 0xdc },
  ]);
  assert.equal(restored.stepSampled(idle).instruction?.address, 0xdc1c);
});

test("CLI cannot remember a masked pulse and a later explicit offer observes the live flag", () => {
  const { cpu } = fixture([0x58, 0xea, 0x78], true);
  cpu.stepSampled(irq);
  assert.equal(cpu.stepSampled(idle).after.pendingInterrupt, undefined);
  cpu.stepTimed();
  assert.equal(cpu.interruptTimed("irq").outcome, "ignored");
  assert.equal(cpu.interrupt("nmi").outcome, "accepted");
});

test("PLP tests the old mask and RTI tests the pulled mask, in both directions", () => {
  for (const returning of [false, true]) for (const masked of [false, true]) {
    const { cpu, ram } = fixture([returning ? 0x40 : 0x28, 0xea], masked);
    ram.write(0x1ea, masked ? 0x21 : 0x25);
    ram.write(0x1eb, 0x78); ram.write(0x1ec, 0x56);
    const step = cpu.stepSampled(clock => {
      assert.equal(clock, returning ? 5 : 3);
      return irq();
    });
    const pc = returning ? 0x5678 : 0x201;
    assert.equal(step.after.pc, pc);
    assert.equal(step.after.flags.i, !masked);
    const recognised = returning ? masked : !masked;
    assert.equal(step.after.pendingInterrupt, recognised ? "irq" : undefined);
    if (recognised) {
      const entry = cpu.stepSampled(idle);
      assert.equal(entry.outcome, "accepted");
      assert.deepEqual(entry.accesses.slice(0, 3).map(access => access.value), [pc >>> 8, pc & 255, masked ? 0x21 : 0x25]);
    }
  }
});

test("either crossing-branch poll can recognise IRQ, and a later NMI takes priority", () => {
  for (const pulse of [1, 2, 3, 4]) {
    const { cpu } = fixture([0xd0, 1], false, 0x2fd);
    const branch = cpu.stepSampled(clock => ({ irq: clock === pulse, nmi: false }));
    assert.equal(branch.after.pendingInterrupt, pulse === 1 || pulse === 3 ? "irq" : undefined);
  }
  for (const edge of [1, 3]) {
    const { cpu, ram } = fixture([0xd0, 1], false, 0x2fd);
    const step = cpu.stepSampled(clock => ({ irq: true, nmi: clock === edge }));
    assert.equal(step.after.pendingInterrupt, "nmi");
    const entry = new Cpu6502(ram, step.after).stepSampled(idle);
    assert.equal(entry.outcome, "accepted");
    assert.equal(entry.source, "nmi");
    assert.equal(entry.after.pc, 0x1234);
    assert.deepEqual(entry.accesses.slice(0, 3).map(access => access.value), [3, 0, 0x21]);
  }
});

test("NMI ignores I and can redirect an already recognised IRQ on entry clock four", () => {
  assert.equal(fixture([0xea], true).cpu.stepSampled(both).after.pendingInterrupt, "nmi");
  const { cpu } = fixture([0x78]);
  const step = cpu.stepSampled(irq);
  const entry = cpu.stepSampled(clock => {
    assert.equal(clock, 4);
    return both();
  });
  assert.equal(step.after.pendingInterrupt, "irq");
  assert.equal(entry.outcome, "accepted");
  assert.equal(entry.source, "nmi");
  assert.equal(entry.clocks, 7);
  assert.equal(entry.after.pc, 0x1234);
  assert.deepEqual(entry.accesses.map(access => access.value), [2, 1, 0x25, 0x34, 0x12]);
});

test("an edge during BRK redirects the vector but preserves the padding fetch, B and saved PC", () => {
  for (const nmi of [false, true]) {
    const { cpu } = fixture([0, 0x42]);
    const polls: number[] = [];
    const record = cpu.stepSampled(clock => {
      polls.push(clock);
      return { irq: true, nmi };
    });
    assert.deepEqual(polls, [4]);
    assert.equal(record.outcome, "executed");
    assert.equal(record.clocks, 7);
    assert.deepEqual(record.instruction?.bytes, [0, 0x42]);
    assert.equal(record.after.pendingInterrupt, undefined);
    assert.equal(record.after.pc, nmi ? 0x1234 : 0xdc1c);
    assert.deepEqual(record.accesses.slice(2, 5).map(access => access.value), [2, 2, 0x31]);
    assert.deepEqual(record.accesses.slice(5).map(access => access.address), nmi ? [0xfffa, 0xfffb] : [0xfffe, 0xffff]);
  }
});

test("pending entries cannot be silently bypassed or taken after reset", () => {
  const { cpu, ram } = fixture([0xea]);
  const step = cpu.stepSampled(irq);
  assert.throws(() => Reflect.construct(Cpu6502, [ram, { ...step.after, pendingInterrupt: "invalid" }]), /Invalid pending/);
  for (const run of [() => cpu.step(), () => cpu.stepTimed(), () => cpu.interrupt("nmi"), () => cpu.interruptTimed("irq")]) {
    assert.throws(run, /pending interrupt/);
    assert.deepEqual(cpu.snapshot(), step.after);
  }
  assert.equal(cpu.reset().after.pendingInterrupt, undefined);
  assert.equal(cpu.stepSampled(idle).instruction?.address, 0x8000);
});

test("the sampler shares the execution guard and unsupported instructions never poll", () => {
  const { cpu } = fixture([0xea, 0x02]);
  const sample = () => {
    assert.throws(() => cpu.stepSampled(idle), /reentrant/);
    assert.throws(() => cpu.reset(), /reentrant/);
    return idle();
  };
  cpu.stepSampled(sample);
  assert.throws(() => cpu.stepSampled(() => assert.fail("unexpected poll")), InstructionTimingUnavailable);
  assert.equal(cpu.snapshot().pc, 0x201);
});
