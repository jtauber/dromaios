import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createZ80Spectrum48k } from "../../../src/machines/generated/z80/spectrum-48k.js";
import { timeSpectrumCycles, visitSpectrumCycles } from "../../../src/machines/z80/spectrum/contention.js";
import { stepSpectrum } from "../../../src/machines/z80/spectrum/runtime.js";

const empty = { firmware: null };
const initial = createZ80Spectrum48k(empty).snapshot();
const first = 14_335;

function program(bytes: readonly number[], ticks = first, pc = 0x6000, a = 0) {
  const machine = createZ80Spectrum48k(empty, {
    ...initial, clock: { ticks },
    cpu: { ...initial.cpu, pc, a, h: 0x45, l: 0x77, d: 0x78, e: 0x54, b: 0x41, c: 2,
      ix: 0x4871, sp: 0x7fff, i: 0x40, r: 0x60 },
  });
  bytes.forEach((value, i) => machine.memory.write(pc + i, value));
  return machine;
}

test("all 69,888 phases of a lower-bank fetch agree with SkoolKit's 48K ULA", () => {
  const machine = program([0]);
  const { ula } = machine;
  const fetch = machine.cpu.stepTimed();
  const delays = Uint8Array.from({ length: 69_888 }, (_, phase) =>
    timeSpectrumCycles(ula, phase, fetch, "ram").waits[0]?.delay ?? 0);
  assert.equal(ula.contentionStart(), first);
  const pattern = [6, 5, 4, 3, 2, 1, 0, 0];
  for (const row of [0, 1, 191]) {
    const start = first + row * 224;
    assert.equal(delays[start - 1], 0);
    for (const column of [0, 8, 120]) {
      assert.deepEqual([...delays.slice(start + column, start + column + 8)], pattern);
    }
    assert.equal(delays[start + 128], 0);
  }
  assert.equal(delays[first + 192 * 224], 0);
  // One byte per phase from CMIOSimulator.contend_48k(t, ((0x4000, 4),)).
  assert.equal(createHash("sha256").update(delays).digest("hex"),
    "60a1fb7433287535128e1749a8ec7eff94443cb3785c3d297985d63c73833c1b");
  for (const address of [0, 0x3fff, 0x4000, 0x5b00, 0x7fff, 0x8000, 0xffff]) {
    assert.equal(ula.memoryDelay(address, 0, 0), address >= 0x4000 && address < 0x8000 ? 6 : 0);
  }
});

test("a delayed fetch shifts the data cycle without changing the CPU record or repeating a read", () => {
  const machine = program([0x7e], first + 69_888); // LD A,(HL)
  machine.memory.write(0x4577, 0xa5);
  const nominal = createZ80Spectrum48k(empty, machine.snapshot());
  const reads: number[] = [], read = machine.memory.read.bind(machine.memory);
  machine.memory.read = address => { reads.push(address); return read(address); };
  const result = stepSpectrum(machine, "ram");
  assert.ok("waits" in result);
  const { waits, clocks, nominalClocks, ...record } = result;
  assert.deepEqual(waits, [
    { kind: "fetch", address: 0x6000, phase: 14_335, delay: 6 },
    { kind: "read", address: 0x4577, phase: 14_345, delay: 4 },
  ]);
  assert.equal(nominalClocks, 7);
  assert.equal(clocks, 17);
  assert.equal(machine.clock.ticks, first + 69_888 + 17);
  assert.deepEqual(reads, [0x6000, 0x4577]);
  assert.deepEqual(stepSpectrum(nominal), { ...record, clocks: 7 });
});

test("crossing into the display window, leaving shared RAM and waiting in HALT", () => {
  const machine = program([0x7e], first - 4, 0x8000);
  assert.equal(stepSpectrum(machine, "ram").clocks, 13); // Only the data read waits.
  assert.equal(stepSpectrum(program([0x3e, 0x42], first, 0x7fff), "ram").clocks, 13); // LD A,n
  assert.equal(stepSpectrum(program([0xdb, 0xfe], first, 0x8000), "ram").clocks, 11); // IN A,($FE)
  const halted = program([0x76], first - 4);
  assert.equal(stepSpectrum(halted, "ram").clocks, 4);
  const saved = halted.snapshot();
  const idle = stepSpectrum(halted, "ram");
  assert.ok("waits" in idle);
  assert.deepEqual(idle.waits, [{ kind: "halt", address: 0x6001, phase: first, delay: 6 }]);
  assert.deepEqual(idle.accesses, []);
  assert.equal(idle.clocks, 10);
  assert.deepEqual(stepSpectrum(createZ80Spectrum48k(empty, saved), "ram"), idle);
});

// Independent SkoolKit 10.0 CMIOSimulator captures. T-state offsets start
// at 14,335. I/O occupies four clocks with port contention disabled.
test("individual address holds use the phase left by earlier waits", () => {
  for (const [bytes, total, offsets, delays] of [
    [[0x34], 26, [0, 10, 17], [6, 4, 5]], // INC (HL)
    [[0xcb, 0x46], 31, [0, 10, 18, 25], [6, 4, 4, 5]], // BIT 0,(HL)
    [[0xdd, 0xcb, 0, 0x46], 55, [0, 10, 18, 25, 33, 40, 49], [6, 4, 4, 5, 5, 6, 5]],
    [[0x10, 0], 39, [0, 10, 18, 24, 32], [6, 4, 4, 6, 6]], // DJNZ, taken
    [[0xcd, 0, 0], 41, [0, 10, 17, 25, 34], [6, 4, 5, 5, 4]], // CALL
    [[0xe3], 40, [0, 10, 24, 33], [6, 4, 6, 5]], // EX (SP),HL across $7FFF
    [[0xed, 0xb0], 63, [0, 10, 18, 25, 33, 40, 48, 56], [6, 4, 4, 5, 5, 6, 6, 6]], // LDIR
    [[0xed, 0xb2], 55, [0, 10, 18, 27, 33, 40, 48], [6, 4, 4, 3, 5, 6, 6]], // INIR
    [[0xed, 0xb3], 47, [0, 10, 18, 32, 40], [6, 4, 4, 6, 6]], // OTIR
  ] as const) {
    const result = stepSpectrum(program(bytes), "ram");
    assert.ok("waits" in result);
    assert.equal(result.clocks, total);
    assert.deepEqual(result.waits.map(wait => wait.phase - first), offsets);
    assert.deepEqual(result.waits.map(wait => wait.delay), delays);
  }
});

test("the final indexed CB selector is a read, with two internal clocks before the operand", () => {
  const record = program([0xdd, 0xcb, 0xff, 0x46]).cpu.stepTimed();
  const cycles: [string, number, number][] = [];
  visitSpectrumCycles(record, (kind, address, length) => cycles.push([kind, address, length]));
  assert.deepEqual(cycles, [
    ["fetch", 0x6000, 4], ["fetch", 0x6001, 4], ["read", 0x6002, 3], ["read", 0x6003, 3],
    ["hold", 0x6003, 1], ["hold", 0x6003, 1], ["read", 0x4870, 3], ["hold", 0x4870, 1],
  ]);
});

test("every port clock matches SkoolKit across the entire frame for all four address classes", () => {
  // For each starting phase, four bytes give the delay before clocks 1–4.
  // SkoolKit 10.0 groups consecutive unchecked clocks in io_contention_48k.
  for (const [port, digest] of [
    [0x1ffe, "ef8f576b9cb53e194bad82b9382686f00b0f8bd72ed876c61954f961916568d1"],
    [0x7ffe, "64a8427a62d3ee80f774f6656fb4424814b2084895d39574b42f218e42ed17e5"],
    [0xfffd, "c96f19df4e66abf3f1afe585edc63f88c483ab518b455b87cc5fdfbeed9d8698"],
    [0x40ff, "7f3480387271f2fda1c5da3db24c89687f12d6114a28932fb47a224364ddc6ed"],
  ] as const) {
    const { cpu, ula } = program([0xdb, port & 0xff], 0, 0x8000, port >>> 8);
    const input = cpu.stepTimed();
    const delays = new Uint8Array(69_888 * 4);
    for (let phase = 0; phase < 69_888; phase++) {
      // IN A,(n) spends seven clocks fetching from uncontended memory.
      const start = (phase + 69_888 - 7) % 69_888;
      for (const wait of timeSpectrumCycles(ula, start, input, "ram+io").waits) {
        assert.ok(wait.kind === "input");
        assert.equal(wait.address, port);
        delays[4 * phase + wait.portClock - 1] = wait.delay;
      }
    }
    assert.equal(createHash("sha256").update(delays).digest("hex"), digest);
  }
});

test("the fourth clock of an odd port can wait and expose an attribute instead of an idle bus", t => {
  for (const [phase, clock] of [[first, 1], [first - 1, 2]] as const) {
    const machine = program([0xdb, 0xff], phase - 7, 0x8000, 0x40);
    machine.memory.write(0x5803, 0x47);
    const read = t.mock.method(machine.ports, "readPort");
    const result = stepSpectrum(machine, "ram+io");
    assert.ok("waits" in result);
    assert.deepEqual(result.waits, [
      { kind: "input", address: 0x40ff, portClock: clock, phase: first, delay: 6 },
      { kind: "input", address: 0x40ff, portClock: clock + 2, phase: first + 8, delay: 6 },
    ]);
    assert.equal(result.clocks, 23);
    assert.ok("bus" in result);
    assert.deepEqual(result.bus, clock === 1
      ? { phase: 14_350, kind: "idle", value: 0xff }
      : { phase: 14_349, kind: "attribute", address: 0x5803, value: 0x47 });
    assert.equal(result.after.a, result.bus.value);
    assert.deepEqual(read.mock.calls.map(call => call.arguments), [[0x40ff]]);
  }
});

test("INIR and OTIR interleave port waits with RAM, I:R and repeat holds", t => {
  const input = stepSpectrum(program([0xed, 0xb2]), "ram+io");
  assert.ok("waits" in input);
  assert.equal(input.clocks, 63);
  assert.deepEqual(input.waits[3], { kind: "input", address: 0x4102, portClock: 2, phase: 14_359, delay: 6 });
  assert.deepEqual(input.waits[4], { kind: "write", address: 0x4577, phase: 14_368, delay: 5 });

  // OTIR decrements B before the output, then holds the original BC.
  const machine = program([0xed, 0xb3]);
  const repeat = program([0xed, 0xb3]).cpu.stepTimed();
  const cycles = timeSpectrumCycles(machine.ula, first, repeat, "ram+io");
  assert.equal(first + cycles.outputEnd!, 14_369);
  assert.equal(cycles.clocks, 55);
  const write = t.mock.method(machine.ports, "writePort");
  const output = stepSpectrum(machine, "ram+io");
  assert.ok("waits" in output);
  assert.equal(output.clocks, 55);
  assert.deepEqual(write.mock.calls.map(call => call.arguments), [[0x4002, 0]]);
  assert.deepEqual(output.waits[3], { kind: "output", address: 0x4002, portClock: 1, phase: 14_361, delay: 4 });
  assert.deepEqual(output.waits[4], { kind: "hold", address: 0x4102, phase: 14_369, delay: 4 });
});
