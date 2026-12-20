import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createZ80Spectrum48k, romImages } from "../../../src/machines/generated/z80/spectrum-48k.js";
import { RomImage } from "../../../src/machines/rom-image.js";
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
test("Sinclair 48K cold boot matches the SkoolKit copyright screen without interrupts", {
  skip: !romPath && "Set SPECTRUM_ROM to the original 16 KiB 48.rom",
}, async () => {
  const bytes = readFileSync(romPath!);
  const verify = (data: Uint8Array) => RomImage.verify(data, romImages.firmware, async data => sha256(data));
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
    const line = "\x7f 1982 Sinclair Research Ltd".padEnd(32);
    for (let x = 0; x < 256; x++) {
      const glyph = 0x3c00 + line.charCodeAt(x >> 3) * 8;
      for (let y = 0; y < 8; y++) {
        assert.equal(pixels[(184 + y) * 256 + x], bytes[glyph + y]! & (0x80 >> (x & 7)) ? 0 : 7);
      }
    }
  }
  assert.equal(firstScreen, 654_765);
  assert.deepEqual(ports, [{ n: 7, pc: 0x11ce, kind: "output", port: 0x07fe, value: 7 }]);
  assert.equal(cpu.snapshot().im, 1);
  assert.equal(cpu.snapshot().iff1, true);
});
