import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { SpectrumChord } from "../../site/interactive/spectrum-input.js";
import { playSpectrumTape } from "../helpers/spectrum-game.js";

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
    const lab = await playSpectrumTape(SPECTRUM_ROM!, "JETSET.TAP", tape);
    const { runTo, advance } = lab;
    const samples: number[] = [];
    const listen = (sample: number) => samples.push(sample);
    const read = (address: number) => lab.session.machine.memory.read(address);
    function turns(count: number) {
      // One visit per game update. These are independent of the ULA frame interrupt.
      for (let i = 0; i < count; i++) runTo(0x89ad, 1_000_000, listen);
    }
    function checkMusic(playing: boolean) {
      assert.ok(samples.length > 0);
      assert.equal(samples.some(s => s === 0) && samples.some(s => s === 1), playing);
      samples.length = 0;
    }

    runTo(0x874d, 640_000_000);
    assert.equal(lab.session.cassette.inspect().current, 4);
    lab.session.keyboard.send([...digits, ["Enter"]]);
    runTo(0x87ca, 10_000_000);
    advance(3_500_000, listen);
    checkMusic(true);
    lab.session.holds.down("Enter", ["Enter"]);
    runTo(0x89ad, 10_000_000);
    lab.session.holds.up("Enter");
    turns(3);
    checkMusic(true);
    assert.equal(read(0x8420), 33);
    assert.equal(read(0x85d3) & 31, 20);

    lab.session.holds.down("KeyO", ["O"]);
    turns(6);
    assert.equal(read(0x85d3) & 31, 18);
    lab.session.holds.down("Space", ["Space"]);
    turns(5);
    lab.session.holds.clear();
    assert.equal(read(0x85d1), 1);
    assert.equal(read(0x85d5), 4);
    assert.equal(read(0x85cf), 180);
    await lab.save("Jump");
    function land() {
      samples.length = 0;
      const frames = Array.from({ length: 14 }, () => {
        turns(1);
        return { y: read(0x85cf), cell: read(0x85d3), phase: read(0x85d2), pixels: lab.pixels() };
      });
      assert.deepEqual(frames.map(frame => frame.y), [176, 172, 170, 168, 168, 168, 170, 172, 176, 180, 186, 192, 208, 208]);
      assert.equal(read(0x85d1), 0);
      return { frames, sound: Float32Array.from(samples), state: lab.session.snapshot() };
    }
    const original = land();
    // Independently sampled in SkoolKit at each visit to $89AD, in order.
    const pictures = createHash("sha256");
    for (const frame of original.frames) pictures.update(frame.pixels);
    assert.equal(pictures.digest("hex"), "47433783d70143981d786e4f0c57b7f7de85f67d318f0d97480f8e2d510dfc01");
    await lab.restore("Jump");
    assert.deepEqual(land(), original);

    lab.session.holds.down("KeyO", ["O"]);
    turns(85);
    assert.equal(read(0x8420), 34);
    lab.session.holds.up("KeyO");
    lab.session.holds.down("KeyP", ["P"]);
    turns(25);
    lab.session.holds.up("KeyP");
    assert.equal(read(0x8420), 33);
    assert.equal(read(0x85cc), 7);

    lab.session.holds.down("KeyH", ["H"]);
    turns(3);
    lab.session.holds.up("KeyH");
    samples.length = 0;
    turns(3);
    checkMusic(false);
    lab.session.holds.down("KeyH", ["H"]);
    turns(3);
    checkMusic(true);
  });
