import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { romImages } from "../../src/machines/generated/z80/spectrum-48k.js";
import { renderSpectrumScreen } from "../../src/machines/z80/spectrum/display.js";
import { readRomFile } from "../../site/interactive/rom-file.js";
import { spectrumExamples, type SpectrumChord } from "../../site/interactive/spectrum-input.js";
import { createSpectrumSession, spectrumCheckpoints } from "../../site/interactive/spectrum-session.js";
import { memoryStorage } from "../helpers/browser-storage.js";

const { SPECTRUM_ROM, SPECTRUM_JSW, SPECTRUM_JSW_COLOURS } = process.env;
const needsGame = !(SPECTRUM_ROM && SPECTRUM_JSW && SPECTRUM_JSW_COLOURS)
  && "Set SPECTRUM_ROM, SPECTRUM_JSW and SPECTRUM_JSW_COLOURS for the original Jet Set Willy tape";

test("Jet Set Willy plays music, replays a jump and walks between The Bathroom and Top Landing",
  { skip: needsGame }, async () => {
    const tape = readFileSync(SPECTRUM_JSW!);
    assert.equal(createHash("sha256").update(tape).digest("hex"), "e931c1d6019b3283e6778c5219ac804b875482a53b79571abad3e11632511a94");
    const digits = [...SPECTRUM_JSW_COLOURS!].map(key => {
      assert.ok(key === "1" || key === "2" || key === "3" || key === "4");
      return [key] satisfies SpectrumChord;
    });
    assert.equal(digits.length, 4);
    const rom = new Uint8Array(readFileSync(SPECTRUM_ROM!));
    const { image } = await readRomFile(
      { name: "48.rom", size: rom.length, async arrayBuffer() { return rom.buffer; } }, romImages.firmware);
    let session = createSpectrumSession(image);
    const samples: number[] = [];
    const listen = (sample: number) => samples.push(sample);
    const read = (address: number) => session.machine.memory.read(address);
    function runTo(pc: number, budget = 10_000_000, audio?: typeof listen) {
      const end = session.machine.clock.ticks + budget;
      while (session.step(audio).after.pc !== pc) {
        if (session.machine.clock.ticks > end) assert.fail(`Did not reach $${pc.toString(16)}`);
      }
    }
    function turns(count: number) {
      // One visit per game update. These are independent of the ULA frame interrupt.
      for (let i = 0; i < count; i++) runTo(0x89ad, 1_000_000, listen);
    }
    function checkMusic(playing: boolean) {
      assert.ok(samples.length > 0);
      assert.equal(samples.some(s => s === 0) && samples.some(s => s === 1), playing);
      samples.length = 0;
    }

    session.cassette.insert("JETSET.TAP", tape);
    runTo(0x15d4);
    session.keyboard.send(spectrumExamples.LOAD);
    runTo(0x0556);
    session.cassette.play();
    runTo(0x874d, 640_000_000);
    assert.equal(session.cassette.inspect().current, 4);
    session.keyboard.send([...digits, ["Enter"]]);
    runTo(0x87ca);
    const end = session.machine.clock.ticks + 3_500_000;
    while (session.machine.clock.ticks < end) session.step(listen);
    checkMusic(true);
    session.holds.down("Enter", ["Enter"]);
    runTo(0x89ad);
    session.holds.up("Enter");
    turns(3);
    checkMusic(true);
    assert.equal(read(0x8420), 33);
    assert.equal(read(0x85d3) & 31, 20);

    session.holds.down("KeyO", ["O"]);
    turns(6);
    assert.equal(read(0x85d3) & 31, 18);
    session.holds.down("Space", ["Space"]);
    turns(5);
    session.holds.clear();
    assert.equal(read(0x85d1), 1);
    assert.equal(read(0x85d5), 4);
    assert.equal(read(0x85cf), 180);
    const storage = memoryStorage(), checkpoints = spectrumCheckpoints(() => storage);
    await checkpoints.save("Jump", session.snapshot());
    function land() {
      samples.length = 0;
      const frames = Array.from({ length: 14 }, () => {
        turns(1);
        return { y: read(0x85cf), cell: read(0x85d3), phase: read(0x85d2), pixels: renderSpectrumScreen(session.machine) };
      });
      assert.deepEqual(frames.map(frame => frame.y), [176, 172, 170, 168, 168, 168, 170, 172, 176, 180, 186, 192, 208, 208]);
      assert.equal(read(0x85d1), 0);
      return { frames, sound: Float32Array.from(samples), state: session.snapshot() };
    }
    const original = land();
    session = createSpectrumSession(image, await checkpoints.restore("Jump"));
    assert.deepEqual(land(), original);

    session.holds.down("KeyO", ["O"]);
    turns(85);
    assert.equal(read(0x8420), 34);
    session.holds.up("KeyO");
    session.holds.down("KeyP", ["P"]);
    turns(25);
    session.holds.up("KeyP");
    assert.equal(read(0x8420), 33);
    assert.equal(read(0x85cc), 7);

    session.holds.down("KeyH", ["H"]);
    turns(3);
    session.holds.up("KeyH");
    samples.length = 0;
    turns(3);
    checkMusic(false);
    session.holds.down("KeyH", ["H"]);
    turns(3);
    checkMusic(true);
  });
