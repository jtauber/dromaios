import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compileCpuChapter } from "../../src/components/cpus/semantics/literate/compile.js";
import { createZ80Spectrum48k, romImages } from "../../src/machines/generated/z80/spectrum-48k.js";
import { inspectSpectrumPixel, renderSpectrumScreen } from "../../src/machines/z80/spectrum/display.js";
import { setSpectrumKeys } from "../../src/machines/z80/spectrum/keyboard.js";
import { SpectrumPicture } from "../../src/machines/z80/spectrum/picture.js";
import { stepSpectrum } from "../../src/machines/z80/spectrum/runtime.js";
import { readRomFile } from "../../site/interactive/rom-file.js";
import { createSpectrumDebugger, type SpectrumTarget } from "../../site/interactive/spectrum-debugger.js";
import { spectrumExamples, spectrumInputLoop } from "../../site/interactive/spectrum-input.js";
import { createSpectrumSession, spectrumCheckpoints, spectrumSampleRate } from "../../site/interactive/spectrum-session.js";
import { z80Catalogue } from "../../site/z80-instruction-catalogue.js";
import { memoryStorage } from "../helpers/browser-storage.js";

const catalogue = z80Catalogue(compileCpuChapter(readFileSync("src/components/cpus/specifications/z80.md", "utf8")));
const empty = { firmware: null };
const frame = 69_888;

function program(bytes: number[], ticks = 0, colours = 0) {
  const snapshot = createZ80Spectrum48k(empty).snapshot();
  const machine = createZ80Spectrum48k(empty, {
    ...snapshot, clock: { ticks }, cpu: { ...snapshot.cpu, pc: 0x8000, sp: 0xff00, im: 1 },
  });
  bytes.forEach((value, i) => machine.memory.write(0x8000 + i, value));
  machine.memory.write(0x5800, colours);
  const picture = new SpectrumPicture(machine);
  const debug = createSpectrumDebugger(() => ({ machine, picture }), catalogue, 100);
  const step = () => debug.capture(() => stepSpectrum(machine, "nominal", undefined, picture));
  return { machine, picture, debug, step };
}

test("a breakpoint precedes the fetch, resumes once and survives restoration with the data watches", () => {
  // Load the first opcode as data, store it over itself and loop.
  let { machine, picture } = program([0x3a, 0x00, 0x80, 0x32, 0x00, 0x80, 0x18, 0xf8]);
  const snapshot = machine.snapshot();
  const debug = createSpectrumDebugger(() => ({ machine, picture }), catalogue);
  const step = () => debug.capture(() => stepSpectrum(machine, "nominal", undefined, picture));
  debug.setBreakpoints([{ address: 0x8000, enabled: true }]);
  debug.setReads([0x8000, 0x8001]);
  debug.setWrites([0x8000]);
  for (let visit = 0; visit < 2; visit++) {
    debug.run();
    assert.equal(debug.beforeStep(), true);
    assert.equal(debug.stop?.kind, "breakpoint");
    assert.equal(machine.clock.ticks, 0);
    debug.run();
    assert.equal(debug.beforeStep(), false);
    step();
    assert.match(debug.stop!.detail!, /\$8000 LD A,\(\$8000\) · read \$8000 = \$3A/);
    debug.run(); step();
    assert.match(debug.stop!.detail!, /\$8003 LD \(\$8000\),A · wrote \$8000 · \$3A → \$3A/);
    debug.run(); step();
    assert.equal(debug.beforeStep(), true);
    assert.equal(debug.stop?.kind, "breakpoint");
    machine = createZ80Spectrum48k(empty, snapshot);
    picture = new SpectrumPicture(machine);
    debug.reset();
  }
});

test("EI and HALT allow INT to preempt the next PC and a masked pulse cannot satisfy an interrupt stop", () => {
  const { machine, debug, step } = program([0xfb, 0x76, 0], frame - 12);
  debug.setBreakpoints([{ address: 0x8002, enabled: true }]);
  debug.run({ kind: "irq" });
  while (!debug.beforeStep()) step();
  assert.equal(debug.stop!.kind, "event");
  assert.deepEqual(debug.interrupt, { pc: 0x8002, destination: 0x0038, ticks: frame, clocks: 13 });
  assert.equal(machine.ula.lineClocks() * 312, frame);
  const masked = program([0x76]);
  masked.debug.run({ kind: "irq" });
  while (!masked.debug.beforeStep()) masked.step();
  assert.equal(masked.debug.stop!.kind, "limit");
  assert.equal(masked.debug.interrupt, undefined);
});

test("a walkthrough can distinguish two calls to the same keyboard routine in RAM", () => {
  const { machine, debug, step } = program([
    0xcd, 0x07, 0x80, // CALL $8007 from the first prompt
    0xcd, 0x07, 0x80, // CALL $8007 from the second prompt
    0x76,             // HALT
    0xc9,             // RET
  ]);
  debug.run({ kind: "return", pc: 0x8007, value: 0x8006, label: "", note: "" });
  step();
  assert.equal(debug.beforeStep(), false);
  step();
  step();
  assert.equal(debug.beforeStep(), true);
  assert.equal(debug.stop?.kind, "target");
  assert.equal(machine.cpu.snapshot().sp, 0xfefe);
});

test("a screen stop waits one full sweep from the first matching RAM value", () => {
  const { machine, picture } = program([0x18, 0xfe]); // JR $8000
  const debug = createSpectrumDebugger(() => ({ machine, picture }), catalogue);
  const step = () => debug.capture(() => stepSpectrum(machine, "nominal", undefined, picture));
  debug.run({ kind: "frame", pc: 0x8000, address: 0x7000, value: 12, label: "", note: "" });
  assert.equal(debug.beforeStep(), false);
  step();
  machine.memory.write(0x7000, 12);
  const start = machine.clock.ticks;
  while (!debug.beforeStep()) step();
  assert.equal(debug.stop?.kind, "target");
  assert.equal(machine.clock.ticks - start, frame); // 5,824 jumps of 12 T-states each
});

test("the keyboard and output latch retain their even-port transfers across an idle floating read", () => {
  const { machine, debug, step } = program([
    0x3e, 0x1d, 0xd3, 0x00, // OUT ($00),A
    0x01, 0xfe, 0x7f, 0xed, 0x78, // LD BC,$7FFE / IN A,(C)
    0xdb, 0x01, 0xd3, 0xff,
  ]);
  setSpectrumKeys(machine, "Symbol Shift", "B");
  for (let i = 0; i < 6; i++) step();
  assert.deepEqual(debug.output, { pc: 0x8002, port: 0x1d00, value: 0x1d });
  assert.equal(machine.ula.border(), 5);
  assert.deepEqual(debug.input, { pc: 0x8007, port: 0x7ffe, value: 0xed });
  assert.deepEqual(debug.floating, { pc: 0x8009, port: 0xed01, sample: { phase: 50, kind: "idle", value: 0xff } });
  debug.reset();
  assert.equal(debug.floating, undefined);
  assert.equal(debug.input, undefined);
  assert.equal(debug.output, undefined);
});

test("Skip idle catches a fetched $FF and keeps the sampled byte when RAM changes", () => {
  const { machine, debug, step } = program([0xdb, 0xff, 0xdb, 0xff], 14_341 - 21);
  machine.memory.write(0x5801, 0xff);
  debug.setReads([0x5801]);
  debug.run({ kind: "floating", skipIdle: true });
  step();
  assert.equal(debug.beforeStep(), false);
  step();
  assert.equal(debug.beforeStep(), true);
  assert.equal(debug.stop?.kind, "event");
  assert.match(debug.stop!.detail!, /8002 IN.*FFFF.*14341.*attribute.*5801.*FF/);
  machine.memory.write(0x5801, 0);
  assert.deepEqual(debug.floating, { pc: 0x8002, port: 0xffff, sample: {
    phase: 14_341, kind: "attribute", address: 0x5801, value: 0xff,
  } });
});

test("Next I/O wait skips a delayed RAM read and catches the next delayed output", () => {
  const { machine, debug } = program([0x3a, 0x00, 0x40, 0xd3, 0xfe], 14_325);
  const step = () => debug.capture(() => stepSpectrum(machine, "ram+io"));
  debug.run({ kind: "io-wait" });
  step();
  assert.equal(debug.contention?.pc, 0x8000);
  assert.equal(debug.beforeStep(), false);
  step();
  assert.equal(debug.beforeStep(), true);
  assert.match(debug.stop!.detail!, /8003 OUT.*11 \+ 5 = 16/);
  assert.deepEqual(debug.contention?.waits, [
    { kind: "output", address: 0x00fe, portClock: 2, phase: 14_352, delay: 5 },
  ]);
});

test("all active dots agree with rendering across the interleaved bitmap, attributes and FLASH", () => {
  const { machine } = program([], 16 * frame);
  for (let i = 0; i < 6912; i++) machine.ram.write(i, i * 73 & 255);
  machine.memory.read = () => { throw new Error("Inspection must not read the guest bus."); };
  const rendered = renderSpectrumScreen(machine);
  for (let i = 0; i < rendered.length; i++) {
    const dot = inspectSpectrumPixel(machine, i % 256, i >>> 8);
    assert.equal(dot.colour, rendered[i]);
  }
  assert.throws(() => inspectSpectrumPixel(machine, 256, 0), RangeError);
  assert.throws(() => inspectSpectrumPixel(machine, 0, -1), RangeError);
});

test("a pixel stop ignores neighbouring bits and invisible ink changes but catches paper and FLASH", () => {
  const { machine, debug, step } = program([
    0x3e, 1, 0x32, 0x00, 0x41, // set the rightmost dot
    0x3e, 0x39, 0x32, 0x00, 0x58, // change ink
    0x3e, 0x19, 0x32, 0x00, 0x58, // change paper
    0x76,
  ], 14_490, 0x38);
  const target = { kind: "pixel", x: 4, y: 1 } as const;
  debug.run(target);
  while (!debug.beforeStep()) step();
  assert.match(debug.stop!.detail!, /ULA fetch.*white → magenta.*5800.*38 → \$19/);
  const flash = program([0x76], 16 * frame + 14_556, 0xb8);
  flash.debug.run(target);
  while (!flash.debug.beforeStep()) flash.step();
  assert.equal(flash.machine.clock.ticks, 16 * frame + 14_564);
  assert.match(flash.debug.stop!.detail!, /ULA fetch.*white → black.*FLASH/);
});

const romPath = process.env.SPECTRUM_ROM;
const needsRom = !romPath && "Set SPECTRUM_ROM to the original 16 KiB 48.rom";
async function firmware() {
  const bytes = new Uint8Array(readFileSync(romPath!));
  const { image } = await readRomFile({ name: "48.rom", size: bytes.length, async arrayBuffer() { return bytes.buffer; } },
    romImages.firmware);
  return image;
}

// SkoolKit executes the ROM. A separate 48K fetch table supplies each port sample.
for (const [timing, reads, ram] of [
  ["nominal", "15480306bf27ebe5d848362d6271399e3b4e268e5fadcfb198ce00329fc6a5a5",
    "568a8c78a1c011d34e8e6b267cd3acf3481640efbe2f0778fbd0717fc10b1af1"],
  ["ram+io", "89b70b7e106e784134ed08df2adf12ec66dc4ae91a081c684c7a41f4255564fe",
    "ba36d59b5f8426b8147894024ac5d60e04568bb486e7487f1ef7fdc2b4a75189"],
] as const) {
  test(`PRINT IN 255 matches all twenty floating reads and final RAM with ${timing} timing`, { skip: needsRom }, async () => {
    const session = createSpectrumSession(await firmware());
    session.timing = timing;
    const { machine } = session;
    const trace = createHash("sha256");
    let count = 0;
    function runToEditor(expectedReads: number) {
      while (machine.clock.ticks < 16_000_000) {
        const step = session.step();
        if ("bus" in step) {
          const { before, after, bus } = step;
          assert.equal(after.a, bus.value);
          const fields = [before.pc, before.bc, machine.clock.ticks, bus.phase, bus.address ?? 0, bus.value];
          const row = Buffer.alloc(4 * fields.length);
          fields.forEach((value, i) => row.writeUInt32LE(value, 4 * i));
          trace.update(row);
          count++;
        }
        if (step.after.pc === 0x15d4 && count === expectedReads) return;
      }
      assert.fail("BASIC did not return to the editor");
    }
    runToEditor(0);
    session.keyboard.send(spectrumInputLoop);
    runToEditor(20);
    assert.equal(trace.digest("hex"), reads);
    assert.equal(createHash("sha256").update(Uint8Array.from(machine.snapshot().ram)).digest("hex"), ram);
  });
}

test("Next wait follows the ROM RAM test and restores the timing choice and phase", { skip: needsRom }, async () => {
  const image = await firmware();
  let session = createSpectrumSession(image);
  const debug = createSpectrumDebugger(() => session, catalogue);
  const storage = memoryStorage(), store = spectrumCheckpoints(() => storage);
  function nextWait() {
    debug.run({ kind: "contention" });
    while (!debug.beforeStep()) debug.capture(session.step);
    assert.equal(debug.stop?.kind, "event");
    return debug.contention;
  }
  session.timing = "ram";
  assert.deepEqual(nextWait(), { pc: 0x11dc, clocks: 14, waits: [
    { kind: "write", address: 0x7e4a, phase: 14_345, delay: 4 },
  ] });
  assert.match(debug.stop!.detail!, /11DC.*10 \+ 4 = 14/);
  await store.save("First wait", session.snapshot());
  const second = nextWait();
  assert.deepEqual(second, { pc: 0x11e9, clocks: 21, waits: [
    { kind: "read", address: 0x4000, phase: 35_472, delay: 5 },
    { kind: "hold", address: 0x4000, phase: 35_480, delay: 5 },
  ] });
  const after = session.snapshot();
  const saved = await store.restore("First wait");
  session = createSpectrumSession(image, saved);
  debug.reset();
  assert.equal(debug.contention, undefined);
  assert.equal(session.timing, "ram");
  assert.deepEqual(nextWait(), second);
  assert.deepEqual(session.snapshot(), after);
  const legacy = JSON.parse(JSON.stringify(saved));
  delete legacy.machine.cpu.wz;
  assert.equal(createSpectrumSession(image, legacy).machine.cpu.snapshot().wz, 0);
  legacy.machine.cpu.wz = 0x10000;
  assert.throws(() => createSpectrumSession(image, legacy), RangeError);
  delete legacy.machine.cpu.wz;
  legacy.timing = "invalid";
  assert.throws(() => createSpectrumSession(image, legacy), /timing/);
  delete legacy.timing;
  assert.equal(createSpectrumSession(image, legacy).timing, "nominal");
  legacy.ramContention = true;
  assert.equal(createSpectrumSession(image, legacy).timing, "ram");
  legacy.ramContention = 1;
  assert.throws(() => createSpectrumSession(image, legacy), /contention/);
});

test("RAM + I/O replays both PRINT port waits and every contended BEEP edge from the copyright screen",
  { skip: needsRom }, async () => {
    const image = await firmware();
    let session = createSpectrumSession(image);
    const debug = createSpectrumDebugger(() => session, catalogue);
    function run(target: SpectrumTarget) {
      debug.run(target);
      while (!debug.beforeStep()) debug.capture(session.step);
      assert.equal(debug.stop?.kind, target.kind === "io-wait" ? "event" : "target");
    }
    session.timing = "ram+io";
    run({ kind: "ram", pc: 0x15d4, address: 0x4101, value: 0, label: "", note: "" });
    const editor = session.snapshot();
    session.keyboard.send(spectrumExamples.PRINT);
    run({ kind: "io-wait" });
    assert.deepEqual(debug.contention, { pc: 0x03e1, clocks: 16, waits: [
      { kind: "output", address: 0x1ffe, portClock: 2, phase: 17_576, delay: 5 },
    ] });
    const click = session.snapshot();
    run({ kind: "io-wait" });
    assert.deepEqual(debug.contention, { pc: 0x1f56, clocks: 12, waits: [
      { kind: "input", address: 0x7ffe, portClock: 1, phase: 30_556, delay: 1 },
    ] });
    const input = session.snapshot();
    session = createSpectrumSession(image, click);
    debug.reset();
    assert.equal(session.timing, "ram+io");
    run({ kind: "io-wait" });
    assert.deepEqual(session.snapshot(), input);

    session = createSpectrumSession(image, editor);
    debug.reset();
    session.keyboard.send(spectrumExamples.BEEP);
    run({ kind: "de", pc: 0x03b5, value: 0x105, label: "", note: "" });
    const { machine } = session;
    assert.equal(machine.clock.ticks, 8_298_017);
    // SkoolKit 10.0, one little-endian 32-bit instruction end time per speaker transition.
    const edges = createHash("sha256");
    let count = 0, waits = 0, extra = 0;
    while (machine.clock.ticks < 12_000_000) {
      const step = session.step();
      if (step.after.pc === 0x1b76) break;
      if (step.before.pc !== 0x03e1) continue;
      assert.equal(machine.ula.speaker(), count % 2 === 0);
      count++;
      const edge = Buffer.alloc(4);
      edge.writeUInt32LE(machine.clock.ticks);
      edges.update(edge);
      if ("waits" in step) for (const wait of step.waits) {
        assert.ok(wait.kind === "output");
        assert.equal(wait.portClock, 2);
        waits++;
        extra += wait.delay;
      }
    }
    assert.deepEqual([count, waits, extra, machine.clock.ticks], [524, 163, 429, 11_795_481]);
    assert.equal(edges.digest("hex"), "93bf0941b43fb5c84aaa85858298dc851b0c89098de57f005dd51879f9be0651");
  });

test("one queued PRINT follows the ULA, editor, calculator and glyph, then replays as a pixel stop",
  { skip: needsRom }, async () => {
    const image = await firmware();
    let session = createSpectrumSession(image);
    const debug = createSpectrumDebugger(() => session, catalogue);
    function run(target?: SpectrumTarget) {
      debug.run(target);
      while (!debug.beforeStep()) {
        debug.capture(session.step);
        if (session.machine.clock.ticks > 120 * frame) assert.fail("Missed the expected stop");
      }
      assert.notEqual(debug.stop?.kind, "limit");
      return debug.stop!;
    }
    const editor = { kind: "ram", pc: 0x15d4, address: 0x4101, value: 0, label: "Editor", note: "" } as const;
    assert.equal(run(editor).kind, "target");
    const start = session.snapshot();
    const queue = () => session.keyboard.send(spectrumExamples.PRINT);
    queue();
    for (const [kind, pc, address, value] of [
      ["in", 0x0296, 0xdffe, 0xbe], ["write", 0x0308, 0x5c08, 0xf5], ["read", 0x10b5, 0x5c08, 0xf5],
      ["write", 0x0f8b, 0x5ccc, 0xf5], ["in", 0x0296, 0x7ffe, 0xad], ["write", 0x0f8b, 0x5ccf, 0x37],
      ["read", 0x007b, 0x5ccc, 0xf5], ["read", 0x2d82, 0x5ce0, 6], ["read", 0x2d82, 0x5ce5, 7],
      ["write", 0x2d97, 0x5ce0, 42],
    ] as const) {
      assert.equal(run({ kind, pc, address, value, label: "", note: "" }).kind, "event");
      if (pc === 0x007b) assert.deepEqual(Array.from({ length: 6 }, (_, i) => session.machine.memory.read(0x5ccc + i)),
        [0xf5, 0x36, 0x2a, 0x37, 0x0d, 0x80]);
    }
    assert.equal(run({ kind: "a", pc: 0x09f4, value: 0x34, label: "", note: "" }).kind, "target");
    assert.equal(run({ kind: "read", pc: 0x0bba, address: 0x3da1, value: 8, label: "", note: "" }).kind, "event");
    debug.setWrites([0x4100, 0x5800]);
    assert.match(run().detail!, /0BBC.*4100.*00 → \$08/);
    assert.equal(inspectSpectrumPixel(session, 4, 1).colour, 7);
    assert.equal(inspectSpectrumPixel(session.machine, 4, 1).colour, 0);
    assert.match(run().detail!, /0C08.*5800.*38 → \$38/);
    const dot = { kind: "pixel", x: 4, y: 1 } as const;
    assert.match(run(dot).detail!, /ULA fetch T 14563.*white → black.*4100.*00 → \$08/);
    assert.equal(session.machine.clock.ticks, 7_772_152);
    const drawn = session.snapshot();
    assert.equal(run({ ...editor, value: 0x3c }).kind, "target");
    assert.equal(session.machine.memory.read(0x4101), 0x3c);
    session = createSpectrumSession(image, start);
    debug.reset(); debug.setWrites([]);
    queue();
    assert.match(run(dot).detail!, /ULA fetch T 14563.*white → black.*4100.*00 → \$08/);
    assert.deepEqual(session.snapshot(), drawn);
    assert.deepEqual(inspectSpectrumPixel(session, 4, 1),
      { x: 4, y: 1, bit: 3, frame: 111, phase: 14_563, bitmap: 0x4100, attribute: 0x5800, byte: 8, colours: 0x38, colour: 0 });
  });

test("POKE changes four rows of one cell and a named checkpoint recovers after the first cyan row",
  { skip: needsRom }, async () => {
    const image = await firmware(), storage = memoryStorage();
    let session = createSpectrumSession(image);
    const debug = createSpectrumDebugger(() => session, catalogue);
    function run(target: SpectrumTarget) {
      debug.run(target);
      while (!debug.beforeStep()) {
        debug.capture(session.step);
        if (session.machine.clock.ticks > 149 * frame) assert.fail("Missed the expected stop");
      }
      assert.equal(debug.stop?.kind, "event");
    }
    // SkoolKit executes the ROM. A separate table samples display RAM in fetch order.
    function check(ticks: number, cyan: number, digest: string) {
      assert.equal(session.machine.clock.ticks, ticks);
      const screen = renderSpectrumScreen(session);
      assert.equal(createHash("sha256").update(screen).digest("hex"), digest);
      for (let y = 104; y < 112; y++) {
        const colour = y >= 108 && y < 108 + cyan ? 13 : 7;
        for (let x = 96; x < 104; x++) {
          const dot = inspectSpectrumPixel(session, x, y);
          assert.equal(dot.frame, y < 108 + cyan ? 147 : 146);
          assert.equal(dot.attribute, 0x59ac);
          assert.equal(dot.colours, colour === 7 ? 0x38 : 0x68);
          assert.equal(dot.colour, colour);
          assert.equal(screen[y * 256 + x], colour);
        }
      }
    }
    while (session.machine.clock.ticks < 5_930_113) session.step();
    assert.equal(session.machine.cpu.snapshot().pc, 0x15d4);
    session.keyboard.send(spectrumExamples.POKE);
    run({ kind: "write", pc: 0x1e83, address: 0x59ac, value: 0x68, label: "", note: "" });
    assert.equal(session.machine.memory.read(0x59ac), 0x68);
    check(10_311_908, 0, "5c35013b86bc6c0570713d4fa4bdbc472267bd8dd84b014e725d273a50ecc3b2");
    run({ kind: "pixel", x: 96, y: 108 });
    const first = () => check(10_312_123, 1, "4b279c6d09e44453e62d37ebafe95f862347ba5d5e471feda6c50239385afc9c");
    first();
    await spectrumCheckpoints(() => storage).save("First cyan row", session.snapshot());
    function finish() {
      run({ kind: "pixel", x: 96, y: 111 });
      check(10_312_788, 4, "5202d73f75424a12450e4f3fdd82a9b06a35a0bd3305c3504be105201dcadde0");
      return session.snapshot();
    }
    const split = finish();
    const saved = await spectrumCheckpoints(() => storage).restore("First cyan row");
    session = createSpectrumSession(image, saved);
    debug.reset();
    first();
    assert.deepEqual(finish(), split);
    const { picture, ...older } = saved;
    assert.ok(picture);
    const legacy = createSpectrumSession(image, older);
    assert.deepEqual(renderSpectrumScreen(legacy), renderSpectrumScreen(legacy.machine));
  });

test("BEEP 1,0 matches the ROM speaker trace and a mid-tone restore reproduces the uninterrupted samples",
  { skip: needsRom }, async () => {
    const image = await firmware(), storage = memoryStorage();
    let session = createSpectrumSession(image);
    const debug = createSpectrumDebugger(() => session, catalogue);
    const enter = (pc: number, value: number) => ({ kind: "de", pc, value, label: "", note: "" } as const);
    const halfway = enter(0x03e3, 0x82), end = enter(0x1b76, 0);
    function run(target: SpectrumTarget, audible = true) {
      const { machine } = session;
      const samples: number[] = [], edges: number[] = [];
      const emit = audible ? (sample: number) => samples.push(sample) : undefined;
      const advance = () => session.step(emit);
      debug.run(target);
      let level = machine.ula.speaker();
      while (!debug.beforeStep()) {
        const record = debug.capture(advance);
        if (machine.ula.speaker() !== level) {
          level = !level;
          assert.equal(record.before.pc, 0x03e1);
          assert.equal(machine.ula.snapshot().output, level ? 0x1f : 0x0f);
          edges.push(machine.clock.ticks);
        }
      }
      assert.equal(debug.stop?.kind, "target");
      return { samples: Float32Array.from(samples), edges, state: session.snapshot() };
    }

    run(enter(0x15d4, 6), false);
    session.keyboard.send(spectrumExamples.BEEP);
    const start = run(enter(0x03b5, 0x105), false);
    assert.equal(start.edges.length, 10, "five keyboard clicks precede the tone");
    assert.equal(start.state.machine.clock.ticks, 8_150_636);
    const whole = run(end);
    // Independent SkoolKit trace at nominal timing, starting at the first ROM editor visit.
    assert.deepEqual(whole.edges, Array.from({ length: 524 }, (_, i) => 8_150_836 + i * 6_686));
    assert.equal(whole.state.machine.clock.ticks, 11_647_671);
    assert.equal(spectrumSampleRate, 48_000);
    assert.equal(whole.samples.length, 47_959);

    // A pre-audio checkpoint still restores. At tone entry the speaker has been low for many samples.
    const { machine, keyboard } = start.state;
    session = createSpectrumSession(image, { machine, keyboard }); debug.reset();
    const first = run(halfway);
    assert.equal(first.state.machine.clock.ticks, 9_902_568);
    assert.equal(session.machine.ula.speaker(), true);
    assert.deepEqual(first.samples, whole.samples.subarray(0, first.samples.length));
    await spectrumCheckpoints(() => storage).save("Mid-tone", first.state);
    const remaining = run(end);
    assert.equal(remaining.samples.length, 23_933);
    assert.equal(remaining.samples[0], Math.fround(1_236_000 / 3_500_000), "first sample straddles the rising edge");
    assert.deepEqual(remaining.samples, whole.samples.subarray(first.samples.length));
    assert.deepEqual(remaining.state, whole.state);
    const saved = await spectrumCheckpoints(() => storage).restore("Mid-tone");
    assert.throws(() => createSpectrumSession(image, { ...saved, speakerHigh: 2_264_001 }), /high time/);
    session = createSpectrumSession(image, saved); debug.reset();
    assert.deepEqual(run(end), remaining);
    session = createSpectrumSession(image, saved); debug.reset();
    assert.deepEqual(run(end, false).state, whole.state);
  });

test("Sinclair BASIC saves both TAP blocks, reloads after cold boot and replays both transfers from browser storage",
  { skip: needsRom }, async () => {
    const image = await firmware(), storage = memoryStorage();
    // Complete SkoolKit recording from the Spectrum reference audit, including both checksums.
    const expected = Uint8Array.from(Buffer.from(
      "130000006120202020202020202015008080150041" +
      "1700ff000a1100f5360e00000600002a370e00000700000d36", "hex"));
    let session = createSpectrumSession(image);
    const debug = createSpectrumDebugger(() => session, catalogue);
    const enter = (pc: number, value: number) => ({ kind: "de", pc, value, label: "", note: "" } as const);
    const editor = enter(0x15d4, 6);
    function run(target: SpectrumTarget) {
      debug.run(target);
      while (!debug.beforeStep()) debug.capture(session.step);
      assert.ok(debug.stop?.kind === "target" || debug.stop?.kind === "event", debug.stop?.kind);
    }
    function checkText(row: number, text: string) {
      const { memory } = session.machine;
      const start = 0x4000 + (row >> 3) * 2048 + (row & 7) * 32;
      for (let x = 0; x < text.length; x++) {
        const glyph = 0x3c00 + 8 * text.charCodeAt(x);
        for (let y = 0; y < 8; y++) assert.equal(memory.read(start + y * 256 + x), memory.read(glyph + y));
      }
    }
    async function restore(name: string) {
      session = createSpectrumSession(image, await spectrumCheckpoints(() => storage).restore(name));
      debug.reset();
    }
    function finishSave() {
      run(enter(0x04c2, 21));
      assert.equal(session.machine.cpu.snapshot().ix, 0x5ccb);
      run({ kind: "read", pc: 0x0502, address: 0x5cd4, value: 6, label: "", note: "" });
      run(editor);
      checkText(23, "0 OK, 0:1");
      session.cassette.stop();
      assert.deepEqual(session.cassette.exportTap(), expected);
      return session.snapshot();
    }
    run(editor);
    session.cassette.blank(); session.cassette.record();
    session.keyboard.send(spectrumExamples.SAVE);
    run(enter(0x04c2, 17));
    assert.equal(session.machine.cpu.snapshot().ix, 0x5ce7);
    run(enter(0x0511, 10));
    const recording = session.snapshot();
    const partial = recording.cassette!.recording!;
    assert.deepEqual(partial.block, [...expected.slice(2, 10)]);
    assert.deepEqual([partial.first, partial.elapsed], [false, 19]);
    await spectrumCheckpoints(() => storage).save("Recording", recording);
    const saved = finishSave();
    await restore("Recording");
    assert.deepEqual(finishSave(), saved);

    const tape = session.cassette.exportTap();
    session = createSpectrumSession(image); debug.reset();
    session.cassette.insert("answer.tap", tape);
    run(editor);
    session.keyboard.send(spectrumExamples.LOAD);
    run(enter(0x0556, 17));
    const waiting = session.snapshot();
    session.cassette.play();
    run({ kind: "write", pc: 0x05ae, address: 0x5ce3, value: 0x61, label: "", note: "" });
    const playing = session.snapshot();
    assert.deepEqual([playing.cassette!.pulse, playing.cassette!.elapsed], [8114, 235]);
    // Reconstructing the last sweep from SkoolKit's OUT times gives four colours,
    // even though the ROM has already switched the latch to blue.
    function loadingStripes() {
      const dots = session.border.frame(renderSpectrumScreen(session));
      const margin = dots.filter((_, i) => {
        const x = i % 320, y = Math.floor(i / 320);
        return x < 32 || x >= 288 || y < 24 || y >= 216;
      });
      assert.equal(session.machine.clock.ticks, 25_181_081);
      assert.equal(session.machine.ula.border(), 1);
      assert.equal(dots[320 + 231], 1);
      assert.equal(dots[320 + 232], 6);
      assert.equal(createHash("sha256").update(margin).digest("hex"),
        "24a8ff35c8f9b4fc266c53a9b3114743306edebdbe38422046d2b50d6d18a596");
    }
    loadingStripes();
    const { border: _, ...withoutBorder } = playing;
    const legacy = createSpectrumSession(image, withoutBorder);
    assert.ok(legacy.border.snapshot().every(colour => colour === 1));
    await spectrumCheckpoints(() => storage).save("Playing", playing);
    function finishLoad() {
      run(enter(0x0556, 21));
      run({ kind: "write", pc: 0x05ae, address: 0x5cd4, value: 6, label: "", note: "" });
      run(editor);
      assert.deepEqual(session.machine.snapshot().ram.slice(0x1ccb, 0x1ce0), [...expected.slice(24, 45)]);
      assert.equal(session.cassette.inspect().mode, "stop");
      checkText(23, "0 OK, 0:1");
      const loaded = session.snapshot();
      session.keyboard.send(spectrumExamples.RUN);
      run({ kind: "ram", pc: 0x15d4, address: 0x4101, value: 0x3c, label: "", note: "" });
      checkText(0, "42"); checkText(23, "0 OK, 10:1");
      return { loaded, result: session.snapshot() };
    }
    const result = finishLoad();
    await restore("Playing");
    loadingStripes();
    assert.deepEqual(finishLoad(), result);

    // Flip the data checksum only. The ROM has already stored all 21 bytes when it reports the error.
    tape[45] = 0x37;
    session = createSpectrumSession(image, waiting); debug.reset();
    session.cassette.insert("bad.tap", tape); session.cassette.play();
    run(editor);
    assert.deepEqual(session.machine.snapshot().ram.slice(0x1ccb, 0x1ce0), [...expected.slice(24, 45)]);
    checkText(23, "R Tape loading error, 0:1");
  });
