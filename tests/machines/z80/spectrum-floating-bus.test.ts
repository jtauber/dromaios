import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createZ80Spectrum48k } from "../../../src/machines/generated/z80/spectrum-48k.js";
import { spectrumBus } from "../../../src/machines/z80/spectrum/floating-bus.js";
import { stepSpectrum } from "../../../src/machines/z80/spectrum/runtime.js";

const empty = { firmware: null };
const initial = createZ80Spectrum48k(empty).snapshot();

function program(bytes: number[], ticks: number, pc = 0x8000) {
  const machine = createZ80Spectrum48k(empty, {
    ...initial, clock: { ticks }, cpu: { ...initial.cpu, pc, b: 2, c: 0xff, h: 0x40 },
  });
  bytes.forEach((value, i) => machine.memory.write(pc + i, value));
  machine.memory.write(0x4000, 0x81);
  machine.memory.write(0x5800, 0x3e);
  machine.memory.write(0x4001, 0x42);
  machine.memory.write(0x5801, 0xff);
  return machine;
}

test("the 48K fetch schedule agrees with Fuse's address pattern for every T-state", () => {
  const machine = program([], 0);
  machine.memory.read = () => { throw new Error("A ULA fetch is not a CPU access."); };
  // Independent table built in bitmap address order. Two little-endian bytes per clock, zero for idle.
  const schedule = Buffer.alloc(69_888 * 2);
  for (let t = 0; t < 69_888; t++) {
    const sample = spectrumBus(machine, t);
    if (sample.kind !== "idle") schedule.writeUInt16LE(sample.address, t * 2);
  }
  assert.equal(createHash("sha256").update(schedule).digest("hex"),
    "1e1757fa8f634533ee8eddd65e8d071d4df639e0cd936fdff205be1015ea5868");
  assert.deepEqual(spectrumBus(machine, 14_338 + 224), { phase: 14_562, kind: "bitmap", address: 0x4100, value: 0 });
  assert.deepEqual(spectrumBus(machine, 14_339 + 224), { phase: 14_563, kind: "attribute", address: 0x5800, value: 0x3e });
  assert.deepEqual(spectrumBus(machine, 69_888), { phase: 0, kind: "idle", value: 0xff });
});

test("IN A,($FF) sees the two pairs of bytes on the last port clock, including a real $FF", () => {
  const expected = [
    ["idle", 0xff], ["bitmap", 0x81], ["attribute", 0x3e], ["bitmap", 0x42], ["attribute", 0xff],
    ["idle", 0xff], ["idle", 0xff], ["idle", 0xff], ["idle", 0xff], ["bitmap", 0],
  ] as const;
  for (const [i, [kind, value]] of expected.entries()) {
    const phase = 14_337 + i;
    const machine = program([0xdb, 0xff], 69_888 + phase - 10);
    const result = stepSpectrum(machine);
    assert.ok("bus" in result);
    assert.equal(result.bus.phase, phase);
    assert.equal(result.bus.kind, kind);
    assert.equal(result.after.a, value);
    assert.deepEqual(result.accesses.at(-1), { kind: "input", port: 0xff, value });
    assert.equal(machine.clock.ticks, 69_888 + phase + 1);
  }
  const even = stepSpectrum(program([0xdb, 0xfe], 14_328));
  assert.equal(even.after.a, 0xbf);
  assert.ok(!("bus" in even));
});

test("IN B,(C) samples with the original BC, updates flags and accounts for both delayed fetches", () => {
  const machine = program([0xed, 0x40], 14_335, 0x6000);
  machine.memory.write(0x4005, 0xa5);
  const result = stepSpectrum(machine, "ram+io");
  assert.ok("bus" in result && "waits" in result);
  assert.deepEqual(result.waits.map(wait => wait.delay), [6, 4]);
  assert.deepEqual(result.bus, { phase: 14_356, kind: "bitmap", address: 0x4005, value: 0xa5 });
  assert.equal(result.after.b, result.bus.value);
  assert.equal(result.after.flags.s, true);
  assert.equal(result.after.flags.pv, true);
  assert.deepEqual(result.accesses.at(-1), { kind: "input", port: 0x02ff, value: result.bus.value });
});

test("block inputs sample before their RAM write and repeat waits", () => {
  for (const opcode of [0xa2, 0xaa, 0xb2, 0xba]) {
    const machine = program([0xed, opcode], 14_327);
    const result = stepSpectrum(machine, "ram+io");
    assert.ok("bus" in result && "waits" in result);
    assert.deepEqual(result.bus, { phase: 14_339, kind: "attribute", address: 0x5800, value: 0x3e });
    assert.deepEqual(result.accesses.slice(2), [
      { kind: "input", port: 0x02ff, value: 0x3e },
      { kind: "write", address: 0x4000, value: 0x3e },
    ]);
    assert.equal(machine.memory.read(0x4000), 0x3e);
    assert.equal(result.waits[0]!.phase, 14_340);
    assert.equal(result.after.pc, opcode & 0x10 ? 0x8000 : 0x8002);
  }
});

test("Kempston drives low byte $1F only when connected, even during a ULA fetch", () => {
  const absent = program([0xdb, 0x1f], 14_328);
  assert.equal(stepSpectrum(absent).after.a, 0x81);
  const machine = program([0xdb, 0x1f], 14_328);
  const { joystick, ports } = machine;
  joystick.connect();
  assert.equal(ports.readPort(0x1f), 0);
  for (let bits = 0; bits < 32; bits++) {
    joystick.move(!!(bits & 2), !!(bits & 1), !!(bits & 8), !!(bits & 4), !!(bits & 16));
    assert.equal(ports.readPort(0xe71f), bits);
  }
  joystick.move(true, false, false, true, true);
  ports.writePort(0x1f, 0);
  assert.equal(ports.readPort(0x3f), 0xff);
  const result = stepSpectrum(machine, "ram+io");
  assert.equal(result.after.a, 0x16);
  assert.equal("bus" in result, false);
  assert.equal(result.clocks, 11);
  const saved = machine.snapshot();
  assert.equal(createZ80Spectrum48k(empty, saved).ports.readPort(31), 0x16);
  joystick.disconnect();
  assert.equal(ports.readPort(31), 0xff);
  assert.throws(() => createZ80Spectrum48k(empty, { ...saved, joystick: { connected: false, contacts: 1 } }), RangeError);
  assert.throws(() => createZ80Spectrum48k(empty, { ...saved, joystick: { connected: true, contacts: 32 } }), RangeError);
});
