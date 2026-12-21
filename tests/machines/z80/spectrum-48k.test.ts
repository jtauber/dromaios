import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createZ80Spectrum48k, romImages } from "../../../src/machines/generated/z80/spectrum-48k.js";
import { RomImage } from "../../../src/machines/rom-image.js";
import type { SpectrumTiming } from "../../../src/machines/z80/spectrum/contention.js";
import { setSpectrumKeys } from "../../../src/machines/z80/spectrum/keyboard.js";
import type { SpectrumKey } from "../../../src/machines/z80/spectrum/keyboard.js";
import { stepSpectrum } from "../../../src/machines/z80/spectrum/runtime.js";
import { renderSpectrumScreen } from "../../../src/machines/z80/spectrum/display.js";

const empty = { firmware: null };

test("Spectrum CPU reset preserves physical RAM, pressed switches and the ULA latch", () => {
  const machine = createZ80Spectrum48k(empty);
  const initial = machine.snapshot();
  assert.equal(machine.ram.size, 0xc000);
  machine.memory.write(0x3fff, 0x11);
  machine.memory.write(0x4000, 0x22);
  machine.memory.write(0xffff, 0x33);
  assert.equal(machine.memory.read(0x3fff), 0xff);
  assert.equal(machine.ram.read(0), 0x22);
  assert.equal(machine.ram.read(0xbfff), 0x33);
  machine.ula.setKeys(5, 1);
  machine.ports.writePort(0x0700, 0xef);
  const saved = machine.snapshot();
  machine.memory.write(0x4000, 0);
  machine.ula.reset();
  const restored = createZ80Spectrum48k(empty, saved);
  restored.cpu.step();
  assert.notEqual(restored.cpu.snapshot().pc, 0);
  restored.reset();
  assert.equal(restored.cpu.snapshot().pc, 0);
  assert.equal(restored.memory.read(0x4000), 0x22);
  assert.equal(restored.ports.readPort(0xdffe), 0xbe);
  assert.equal(restored.ula.border(), 7);
  assert.equal(restored.ula.mic(), true);
  assert.equal(restored.ula.speaker(), false);
  assert.deepEqual(createZ80Spectrum48k(empty).snapshot(), initial);
  assert.throws(() => createZ80Spectrum48k(empty, { ...saved, ula: { ...saved.ula, output: 32 } }), /Invalid spectrum-ula state/);
});

test("Z80 immediate output and register input preserve the high byte on the Spectrum bus", () => {
  const state = createZ80Spectrum48k(empty).snapshot();
  const { cpu, memory, ula } = createZ80Spectrum48k(empty, { ...state, cpu: { ...state.cpu, pc: 0x8000 } });
  [
    0x3e, 0x07,       // LD A,7
    0xd3, 0xfe,       // OUT ($FE),A
    0x01, 0xfe, 0x5f, // LD BC,$5FFE
    0xed, 0x78,       // IN A,(C)
  ].forEach((value, i) => memory.write(0x8000 + i, value));
  ula.setKeys(5, 1); // P
  ula.setKeys(7, 2); // Symbol Shift
  cpu.step();
  assert.deepEqual(cpu.step().accesses.at(-1), { kind: "output", port: 0x07fe, value: 7 });
  assert.equal(ula.border(), 7);
  cpu.step();
  const input = cpu.step();
  assert.deepEqual(input.accesses.at(-1), { kind: "input", port: 0x5ffe, value: 0xbc });
  assert.equal(input.after.a, 0xbc);
});

test("every even port selects the ULA, with independent row selection and settled EAR readback", () => {
  const { ports, ula } = createZ80Spectrum48k(empty);
  for (let port = 0; port <= 0xffff; port += 2) {
    ports.writePort(port, 7);
    assert.equal(ports.readPort(port), 0xbf);
    assert.equal(ports.readPort(port + 1), 0xff);
    ports.writePort(port + 1, 0);
    assert.equal(ula.border(), 7);
    ports.writePort(port, 0xf8);
    assert.equal(ula.border(), 0);
    assert.equal(ports.readPort(port), 0xff);
  }
  assert.equal(ula.snapshot().output, 0x18);
  assert.equal(ula.speaker(), true);
  assert.equal(ula.mic(), true);
  ports.writePort(0x0700, 7);
  for (let row = 0; row < 8; row++) {
    ula.setKeys(row, 0x1f);
    assert.equal(ports.readPort(0xff00 ^ (0x100 << row)), 0xa0);
    assert.equal(ports.readPort((1 << (row + 8)) | 0xfe), 0xbf);
    ula.setKeys(row, 0);
  }
  for (const port of [-1, 0x10000, 0.5]) {
    assert.throws(() => ports.readPort(port), RangeError);
    assert.throws(() => ports.writePort(port, 0), RangeError);
  }
  assert.throws(() => ports.writePort(0xffff, 256), RangeError);
  assert.throws(() => ula.setKeys(8, 1), RangeError);
});

test("Spectrum scan lines interleave within thirds, with attributes shared down each cell", () => {
  const { ula } = createZ80Spectrum48k(empty);
  for (let cell = 0; cell < 24; cell++) {
    for (let line = 0; line < 8; line++) {
      const y = cell * 8 + line;
      assert.equal(ula.bitmapRow(y), Math.floor(cell / 8) * 2048 + line * 256 + (cell % 8) * 32);
      assert.equal(ula.attributeRow(y), 0x1800 + cell * 32);
    }
  }
});

test("Spectrum rendering reads physical RAM MSB first and swaps flashing colours without changing state", () => {
  const machine = createZ80Spectrum48k(empty);
  const { memory } = machine;
  memory.write(0x4000, 0x80);
  memory.write(0x5800, 0xca);
  memory.write(0x4100, 0x08);
  memory.write(0x4020, 0x40);
  memory.write(0x5820, 0x44);
  memory.write(0x4800, 0x20);
  memory.write(0x5900, 0x07);
  memory.write(0x57ff, 0x01);
  memory.write(0x5aff, 0x13);
  const before = machine.snapshot();
  const pixels = renderSpectrumScreen(machine);
  assert.equal(pixels.length, 256 * 192);
  assert.deepEqual([pixels[0], pixels[1], pixels[256 + 4]], [10, 9, 10]);
  assert.deepEqual([pixels[8 * 256], pixels[8 * 256 + 1]], [0, 12]);
  assert.equal(pixels[64 * 256 + 2], 7);
  assert.deepEqual([pixels.at(-2), pixels.at(-1)], [2, 3]);
  assert.deepEqual(renderSpectrumScreen(machine, 15), pixels);
  const flashed = renderSpectrumScreen(machine, 16);
  assert.deepEqual([flashed[0], flashed[1], flashed.at(-1)], [9, 10, 3]);
  assert.deepEqual(renderSpectrumScreen(machine, 31), flashed);
  assert.deepEqual(renderSpectrumScreen(machine, 32), pixels);
  assert.deepEqual(machine.snapshot(), before);
});

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const romPath = process.env.SPECTRUM_ROM;
const original = { skip: !romPath && "Set SPECTRUM_ROM to the original 16 KiB 48.rom" };

function verify(bytes: Uint8Array) {
  return RomImage.verify(bytes, romImages.firmware, async data => sha256(data));
}

function checkLine(pixels: Uint8Array, rom: Uint8Array, row: number, text: string) {
  const line = text.padEnd(32);
  for (let x = 0; x < 256; x++) {
    const glyph = 0x3c00 + line.charCodeAt(x >> 3) * 8;
    for (let y = 0; y < 8; y++) {
      assert.equal(pixels[(row * 8 + y) * 256 + x], rom[glyph + y]! & (0x80 >> (x & 7)) ? 0 : 7);
    }
  }
}

test("Sinclair 48K cold boot matches the SkoolKit copyright screen without interrupts", original, async () => {
  const bytes = readFileSync(romPath!);
  await assert.rejects(verify(bytes.subarray(1)), /16384 bytes/);
  const changed = Buffer.from(bytes);
  changed[0] = changed[0]! ^ 1;
  await assert.rejects(verify(changed), /SHA-256/);
  const firmware = await verify(bytes);
  const machine = createZ80Spectrum48k({ firmware });
  const { cpu, memory, ula } = machine;
  memory.write(0x3fff, bytes[0x3fff]! ^ 0xff);
  assert.equal(memory.read(0x3fff), bytes[0x3fff]);
  machine.reset();
  const ports = [];
  let firstScreen: number | undefined;
  for (let n = 1; n <= 800_000; n++) {
    const step = cpu.step();
    assert.equal(step.outcome, "executed");
    for (const access of step.accesses) {
      if (access.kind === "input" || access.kind === "output") ports.push({ n, pc: step.before.pc, ...access });
    }
    if (n <= 4) assert.equal(step.before.pc, [0, 1, 2, 5][n - 1]);
    if (n === 18) {
      assert.equal(step.before.pc, 0x11dc);
      assert.deepEqual(step.accesses.at(-1), { kind: "write", address: 0xffff, value: 2 });
    }
    if (step.after.pc !== 0x15d4 || firstScreen !== undefined) continue;
    firstScreen = n;
    assert.equal(n, 654_765);
    assert.equal(ula.border(), 7);
    const { ram, firmware: identity } = machine.snapshot();
    assert.equal(identity, romImages.firmware.sha256);
    assert.deepEqual(ram.slice(0x1cb2, 0x1cb6), [0x57, 0xff, 0xff, 0xff]);
    // SkoolKit 10.0 Simulator and CMIOSimulator agree on the entire display file
    // and scr_udgs output expanded to one colour index per dot.
    assert.equal(sha256(Uint8Array.from(ram.slice(0, 6912))), "c2c7ee9cb8d9d65b84c1e3aa806d4d53a9f64f7054608051665361f6d61abc18");
    const pixels = renderSpectrumScreen(machine);
    assert.equal(sha256(pixels), "bca0c2ddb0f3a6f1f6b0a76660d06ce8f67e8e85622a6d211e217e4870aa90df");
    // Code 127 is ©. Read the expected glyphs straight from the supplied ROM.
    checkLine(pixels, bytes, 23, "\x7f 1982 Sinclair Research Ltd");
  }
  assert.equal(firstScreen, 654_765);
  assert.deepEqual(ports, [{ n: 7, pc: 0x11ce, kind: "output", port: 0x07fe, value: 7 }]);
  assert.equal(cpu.snapshot().im, 1);
  assert.equal(cpu.snapshot().iff1, true);
});

// Hold each chord for three keyboard scans, leaving four scans between chords.
// The guest alone chooses when to enable interrupts, scan the switches and execute the line.
const chords: Readonly<Record<number, readonly SpectrumKey[]>> = {
  20: ["P"], 23: [], 27: ["6"], 30: [], 34: ["Symbol Shift", "B"], 37: [],
  41: ["7"], 44: [], 48: ["Enter"], 51: [],
};

// SkoolKit 10.0 Simulator and CMIOSimulator. Both contended runs reach
// the same IRQ boundaries, but differ in the individual waits en route.
// The counts are observations. Neither run schedules interrupts from this table.
const nominal = {
  first: [641_030, 5_730_833], boot: [771_607, 7_058_703], print: [814_644, 7_478_030],
  result: [1_092_562, 11_522, 10_203_667, 0x12],
  ram: "9b08d5d7dd007ddf4fc1901598014c107c1269ca6263f73d4b92e25f3cc7ca52",
};
const contended = {
  first: [640_776, 5_800_724], boot: [762_613, 7_128_603], print: [804_152, 7_547_920],
  result: [1_072_733, 9_765, 10_273_560, 0x04],
  ram: "4f08192041c70d3fd79cfecd8b48daec50efbe9742d4db2441599a3cfe6cd28e",
};

test("the clocked Sinclair ROM scans PRINT 6*7 and displays 42 on its own interrupt schedule", original, () => printProduct("nominal"));
test("PRINT 6*7 matches every SkoolKit memory wait with port delays disabled", original, () => printProduct("ram"));
test("PRINT 6*7 matches every wait in unmodified SkoolKit through IRQ 65", original, () => printProduct("ram+io"));

async function printProduct(timing: SpectrumTiming) {
  const expected = timing === "nominal" ? nominal : contended;
  const trace = createHash("sha256");
  const portWaits = [];
  const bytes = readFileSync(romPath!);
  const firmware = await verify(bytes);
  const machine = createZ80Spectrum48k({ firmware });
  machine.reset();
  let interrupts = 0, instructions = 0, idle = 0, reads = 0, writes = 0;
  const firstScan: number[] = [], pressed: number[][] = [];
  while (interrupts < 65 && machine.clock.ticks < 10_300_000) {
    const record = stepSpectrum(machine, timing);
    if ("source" in record) {
      interrupts++;
      assert.equal(record.outcome, "accepted");
      assert.equal(record.after.pc, 0x38);
      assert.equal(record.clocks, 13);
      assert.ok((machine.clock.ticks - record.clocks) % 69_888 < 32);
      assert.equal(machine.memory.read(0x5c78), interrupts - 1);
      const keys = chords[interrupts];
      if (keys) setSpectrumKeys(machine, ...keys);
      if (interrupts === 1) assert.deepEqual([instructions, machine.clock.ticks], expected.first);
      if (interrupts === 20) {
        assert.deepEqual([instructions, machine.clock.ticks], expected.boot);
        checkLine(renderSpectrumScreen(machine), bytes, 23, "\x7f 1982 Sinclair Research Ltd");
      }
      if (interrupts === 26) {
        assert.deepEqual([instructions, machine.clock.ticks], expected.print);
        assert.equal(sha256(Uint8Array.from(machine.snapshot().ram.slice(0, 6912))),
          "dda3c7cedd7348e8ae9b9087d2c5fc99768c8913a0175da1e8fdedb812e02701");
      }
      continue;
    }
    if ("waits" in record) for (const wait of record.waits) {
      if ("portClock" in wait) portWaits.push({ pc: record.before.pc, ...wait });
      // Zero-based step number (including HALT periods), address, frame phase and delay.
      const event = Buffer.alloc(9);
      event.writeUInt32LE(instructions + idle);
      event.writeUInt16LE(wait.address, 4);
      event.writeUInt16LE(wait.phase, 6);
      event[8] = wait.delay;
      trace.update(event);
    }
    if (record.instruction) instructions++;
    else idle++;
    for (const access of record.accesses) {
      if (access.kind === "output") writes++;
      if (access.kind !== "input") continue;
      reads++;
      if (record.before.pc !== 0x0296) continue;
      if (firstScan.length < 8) firstScan.push(access.port);
      if ((access.value & 31) !== 31) pressed.push([interrupts, access.port, access.value]);
    }
  }
  assert.deepEqual(firstScan, [0xfefe, 0xfdfe, 0xfbfe, 0xf7fe, 0xeffe, 0xdffe, 0xbffe, 0x7ffe]);
  assert.deepEqual(pressed, [
    [20, 0xdffe, 0xbe], [27, 0xeffe, 0xaf], [34, 0x7ffe, 0xad], [41, 0xeffe, 0xb7], [48, 0xbffe, 0xbe],
  ].flatMap(([start, port, value]) => [0, 1, 2].map(n => [start! + n, port, value])));
  assert.deepEqual([interrupts, reads, writes], [65, 513, 11]);
  assert.deepEqual([instructions, idle, machine.clock.ticks, machine.cpu.snapshot().r], expected.result);
  assert.deepEqual(portWaits, timing === "ram+io" ? [
    { pc: 0x1f56, kind: "input", address: 0x7ffe, portClock: 1, phase: 30_532, delay: 1 },
  ] : []);
  if (timing === "ram") assert.equal(trace.digest("hex"), "e9fb9b6482e1717aad5f5adb63107c280e30e5651237588b60358834b4c83a6e");
  if (timing === "ram+io") assert.equal(trace.digest("hex"), "8e71ce3fc68bcc1f9cc6c2565c3440c63c10f361c89d182ac0b8a18066eaf6ac");
  const ram = Uint8Array.from(machine.snapshot().ram);
  assert.equal(sha256(ram), expected.ram);
  assert.equal(sha256(ram.subarray(0, 6912)), "00d98b1173d10f2b5ff4d09b2b5f5677e87d376159a4cce5536370474520a111");
  const pixels = renderSpectrumScreen(machine);
  checkLine(pixels, bytes, 0, "42");
  checkLine(pixels, bytes, 23, "0 OK, 0:1");
  assert.equal(machine.memory.read(0x4100), 0x08);
  assert.equal(machine.memory.read(0x5800), 0x38);
  assert.equal(pixels[256 + 4], 0);
}
