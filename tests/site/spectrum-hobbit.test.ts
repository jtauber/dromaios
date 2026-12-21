import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { romImages } from "../../src/machines/generated/z80/spectrum-48k.js";
import type { SpectrumKey } from "../../src/machines/z80/spectrum/keyboard.js";
import { readRomFile } from "../../site/interactive/rom-file.js";
import { spectrumExamples } from "../../site/interactive/spectrum-input.js";
import { createSpectrumSession } from "../../site/interactive/spectrum-session.js";

const { SPECTRUM_ROM, SPECTRUM_HOBBIT } = process.env;
const needsTape = !(SPECTRUM_ROM && SPECTRUM_HOBBIT) && "Set SPECTRUM_ROM and SPECTRUM_HOBBIT for The Hobbit 1.2";
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

test("The Hobbit loads from tape, saves and verifies four blocks, then restores the hills east of the hall",
  { skip: needsTape }, async () => {
    const game = readFileSync(SPECTRUM_HOBBIT!);
    assert.equal(sha256(game), "541544784b649cf18a2801eb4c0d6b62e5674eca5dc99bc7d946e4df49b87e05");
    const rom = new Uint8Array(readFileSync(SPECTRUM_ROM!));
    const { image } = await readRomFile({ name: "48.rom", size: rom.length, async arrayBuffer() { return rom.buffer; } },
      romImages.firmware);
    let session = createSpectrumSession(image);
    function runTo(pc: number, budget = 120_000_000) {
      const end = session.machine.clock.ticks + budget;
      while (session.step().after.pc !== pc) {
        if (session.machine.clock.ticks > end) assert.fail(`Did not reach $${pc.toString(16)}`);
      }
    }
    function enter(...keys: SpectrumKey[]) {
      session.keyboard.send([...keys, "Enter" as const].map(key => [key]));
    }
    function prompt() {
      // Let the game finish scanning the last key before starting the next command.
      while (!session.keyboard.settled) session.step();
      runTo(0x724d);
      runTo(0x724d);
    }
    const ram = () => Buffer.from(session.machine.snapshot().ram);
    function picture() {
      // The first 16 character rows hold the picture. The command history below it changes.
      const bytes = ram();
      return Buffer.concat([bytes.subarray(0, 4096), bytes.subarray(6144, 6656)]);
    }

    const tape = session.cassette;
    tape.insert("HOBBIT12.TAP", game);
    runTo(0x15d4);
    session.keyboard.send(spectrumExamples.LOAD);
    runTo(0x0556);
    tape.play();
    runTo(0x6c6d, 980_000_000);
    assert.equal(tape.inspect().current, 6);
    tape.eject();
    enter();
    runTo(0x969b);
    // Independent SkoolKit capture of the hall, including the text and all attributes.
    assert.equal(sha256(ram().subarray(0, 6912)), "3debe74a3de7a684a7198e4b7c72afab41533d04e6a63bba8c9ca04b731f60c5");
    enter();
    prompt();
    const hall = session.snapshot();
    enter("I");
    prompt();
    enter("E", "A", "S", "T");
    runTo(0x969b);
    const hills = picture();
    assert.equal(sha256(hills), "842ef940400889cd8c5646b3ce142ec12fe510a8019d355e7512653ae0a33e4f");
    enter();
    prompt();

    tape.blank();
    tape.record();
    enter("S", "A", "V", "E");
    runTo(0x84c3);
    const saved = ram();
    enter();
    runTo(0x04c2);
    runTo(0x84c3);
    tape.stop();
    const recording = tape.exportTap();
    tape.rewind();
    tape.play();
    enter();
    runTo(0x8553); // All four ROM verification calls returned with carry set.

    // Reuse the untouched opening to avoid playing the entire game tape twice.
    session = createSpectrumSession(image, hall);
    session.cassette.insert("adventure.tap", recording);
    enter("L", "O", "A", "D");
    runTo(0x0556);
    session.cassette.play();
    runTo(0x8488);
    const restored = ram();
    let offset = 0;
    for (const [address, size] of [[0xb6eb, 29], [0xc11b, 1557], [0xca84, 191], [0xba8a, 1497]] as const) {
      const start = address - 0x4000;
      const payload = saved.subarray(start, start + size);
      const checksum = payload.reduce((a, b) => a ^ b, 0xff);
      const length = size + 2;
      const block = Uint8Array.of(length & 255, length >> 8, 0xff, ...payload, checksum);
      assert.deepEqual(recording.subarray(offset, offset + block.length), block);
      assert.deepEqual(restored.subarray(start, start + size), payload);
      offset += block.length;
    }
    assert.equal(recording.length, offset);
    prompt();
    enter("L", "O", "O", "K");
    runTo(0x969b);
    assert.deepEqual(picture(), hills);
  });
