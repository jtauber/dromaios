import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compileCpuChapter } from "../../src/components/cpus/semantics/literate/compile.js";
import { create8080AltairPanel } from "../../src/machines/generated/8080/altair-panel.js";
import { createAltairDebugger, type AltairStop } from "../../site/interactive/altair-debugger.js";
import { altairCheckpoints, createAltairSession, type AltairSession } from "../../site/interactive/altair-session.js";
import { decodeZ80 } from "../../site/interactive/z80-disassembly.js";
import { z80Catalogue } from "../../site/z80-instruction-catalogue.js";
import { memoryStorage } from "../helpers/browser-storage.js";

test("Intel mnemonics use the 8080 chapter's own fetches, including operands across FFFF", () => {
  const catalogue = z80Catalogue(compileCpuChapter(readFileSync("src/components/cpus/specifications/8080.md", "utf8")));
  const initial = create8080AltairPanel().snapshot();
  const names = new Map([
    [0x01, "LXI B,$1234"], [0x16, "MVI D,$34"], [0x76, "HLT"], [0xaa, "XRA D"],
    [0xc6, "ADI $34"], [0xca, "JZ $1234"], [0xcd, "CALL $1234"], [0xd3, "OUT $34"], [0xdb, "IN $34"],
  ]);
  for (let opcode = 0; opcode <= 255; opcode++) {
    const { cpu, ram } = create8080AltairPanel({ ...initial, cpu: { ...initial.cpu, pc: 0xffff } });
    ram.write(0xffff, opcode); ram.write(0, 0x34); ram.write(1, 0x12);
    const row = decodeZ80(catalogue, 0xffff, at => ram.read(at));
    const record = cpu.step();
    assert.equal(row.complete, record.outcome !== "unsupported", row.assembly);
    assert.deepEqual(row.bytes, record.instruction!.bytes, row.assembly);
    assert.deepEqual(record.accesses.slice(0, row.bytes.length), row.bytes.map((value, i) =>
      ({ kind: "read", address: (0xffff + i) & 0xffff, value })), row.assembly);
    if (names.has(opcode)) assert.equal(row.assembly, names.get(opcode));
  }
});

function switches(session: AltairSession, value: number) {
  for (let i = 0; i < 16; i++) if ((session.switches ^ value) & 1 << i) session.toggleSwitch(i);
}

test("manual deposit, held output, run interlock and 16-bit panel wrap", () => {
  const s = createAltairSession("blank");
  assert.ok(!s.hasProgram);
  assert.ok(s.snapshot().machine.ram.every(value => value === 0));
  switches(s, 0xffff); s.control("examine"); s.control("deposit");
  assert.equal(s.ram.read(0xffff), 0xff);
  s.control("examineNext"); assert.equal(s.cpu.pc, 0);
  for (const [index, byte] of [0x3e, 0x55, 0xd3, 0xff, 0x76].entries()) {
    switches(s, byte); s.control(index ? "depositNext" : "deposit");
    assert.equal(s.lights.address, index); assert.equal(s.lights.data, byte);
  }
  s.reset();
  assert.equal(s.switches, 0x76);
  s.setRunning(true);
  for (const operation of ["examine", "examineNext", "deposit", "depositNext"] as const) {
    assert.throws(() => s.control(operation), /STOP/);
  }
  assert.throws(() => s.snapshot()); assert.throws(() => s.reset());
  s.step(); assert.equal(s.cpu.a, 0x55); assert.equal(s.lights.data, 0xd3);
  assert.ok(s.lights.status.M1 && s.lights.status.MEMR && !s.lights.status.WAIT);
  s.step(); assert.ok(s.lights.status.OUT && s.lights.status.WO);
  s.step(); s.setRunning(false);
  assert.ok(s.lights.status.HLTA && !s.lights.status.OUT && s.lights.status.WAIT);
  assert.equal(s.cpu.pc, 5); assert.equal(s.lights.data, 0x55);
  assert.throws(() => s.step(), /HALT/);
  switches(s, 0); s.control("examine");
  assert.ok(s.cpu.halted && !s.lights.held);
  assert.equal(s.lights.data, 0x3e);
  assert.deepEqual(s.lights.output, { port: 255, value: 0x55 });
  switches(s, 0xffff); s.control("examine"); s.control("depositNext");
  assert.equal(s.ram.read(0), 255); assert.equal(s.cpu.pc, 0);
});

test("data watches ignore instruction fetches and see the actual stack transfers", () => {
  const s = createAltairSession("blank");
  // EI, NOP, CZ (not taken), CALL, HLT, RET. SP wraps below 0000.
  [0xfb, 0, 0xcc, 9, 0, 0xcd, 9, 0, 0x76, 0xc9].forEach((byte, i) => s.ram.write(i, byte));
  const debug = createAltairDebugger(() => s);
  debug.setReads([0, 3, 4, 0xfffe]); debug.setWrites([0xffff]);
  debug.setBreakpoints([{ address: 5, enabled: true }]);
  const advance = () => { debug.observe(s.step()); };
  debug.start();
  advance(); assert.ok(s.lights.status.INTE && s.cpu.interruptDeferred);
  advance(); assert.ok(s.lights.status.INTE && !s.cpu.interruptDeferred);
  advance(); assert.ok(!s.lights.status.STACK);
  assert.equal(Boolean(debug.stop), false);
  assert.ok(debug.beforeStep());
  assert.equal(debug.stop?.kind, "breakpoint");
  debug.start(); assert.ok(!debug.beforeStep());
  advance(); assert.ok(s.lights.status.STACK && s.lights.status.WO);
  assert.match(debug.stop?.detail ?? "", /0005 wrote \$00 at \$FFFF/);
  debug.start(); advance(); assert.ok(s.lights.status.STACK && !s.lights.status.WO);
  assert.match(debug.stop?.detail ?? "", /0009 read \$08 at \$FFFE/);
  assert.equal(s.cpu.pc, 8);
});

test("one rotation, independent switch samples and a winning replay across a named checkpoint reload", async () => {
  let s = createAltairSession();
  assert.ok(s.hasProgram);
  const debug = createAltairDebugger(() => s);
  function run(stop?: AltairStop) {
    debug.start(stop);
    s.setRunning(true);
    const limit = s.steps + (stop ? 800_000 : 5);
    while (!s.cpu.halted && s.steps < limit && !debug.beforeStep()) debug.observe(s.step());
    s.setRunning(false);
    if (stop) assert.equal(debug.stop?.kind, "target");
  }
  run({ name: "First output", pc: 8, register: "d", value: 0x80 });
  assert.equal(s.steps, 4); assert.equal(s.lights.data, 128); assert.equal(s.lights.input, null);
  const mismatch = createAltairSession(s.snapshot());
  mismatch.toggleSwitch(8);
  for (let i = 0; i < 10; i++) mismatch.step();
  assert.equal(mismatch.lights.data, 0x81);
  assert.equal(mismatch.cpu.hl, 0xffff);
  run({ name: "Next light", pc: 8, register: "d", value: 1 });
  assert.equal(s.steps, 4 + 65536 * 10 + 4);
  assert.equal(s.cpu.hl, 0); assert.equal(s.lights.data, 1); assert.ok(s.lights.status.OUT);
  const storage = memoryStorage(), store = () => altairCheckpoints(() => storage);
  s.toggleSwitch(4);
  await store().save("D0 lit", s.snapshot());
  await assert.rejects(store().save("D0 lit", s.snapshot()), /already saved/);
  const restore = async () => {
    debug.reset(); s = createAltairSession(await store().restore("D0 lit"));
    assert.equal(s.switches, 16); assert.equal(s.cpu.pc, 8);
    assert.ok(s.lights.status.OUT && s.lights.status.WAIT && s.lights.held);
    assert.deepEqual(s.lights.output, { port: 255, value: 1 });
  };
  function finish() {
    s.toggleSwitch(8);
    run({ name: "Sample switches", pc: 10, register: "a", value: 1 });
    assert.ok(s.lights.status.INP); assert.equal(s.cpu.d, 1);
    run({ name: "Cancel the bit", pc: 11, register: "a", value: 0 });
    assert.ok(s.cpu.flags.z); assert.equal(s.cpu.d, 1);
    s.step(); assert.equal(s.cpu.d, 0);
    run();
    assert.ok(s.cpu.halted && s.lights.status.HLTA && !s.lights.status.OUT);
    assert.equal(s.steps, 655373); assert.equal(s.cpu.pc, 0x1c);
    assert.equal(s.lights.data, 1);
    return s.snapshot();
  }
  const end = finish();
  await store().save("Halted", end);
  await restore(); s.step(); assert.equal(s.cpu.a, 0);
  await restore(); assert.deepEqual(finish(), end);
  const halted = createAltairSession(await store().restore("Halted"));
  assert.equal(halted.switches, 0x0110); assert.ok(halted.cpu.halted);
  assert.deepEqual(halted.lights, s.lights);
  assert.throws(() => createAltairSession({ ...end, low: 256 }));
  assert.throws(() => createAltairSession({ ...end, output: null }));
  assert.throws(() => createAltairSession({ ...end, activity: "input", input: { port: 255, value: -1 } }));
  assert.throws(() => createAltairSession({ ...end, machine: { ...end.machine, ram: [] } }));
});
