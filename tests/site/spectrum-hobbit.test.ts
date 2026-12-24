import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { SpectrumKey } from "../../src/machines/z80/spectrum/keyboard.js";
import { playSpectrumTape } from "../helpers/spectrum-game.js";

const { SPECTRUM_ROM, SPECTRUM_HOBBIT } = process.env;
const needsTape = !(SPECTRUM_ROM && SPECTRUM_HOBBIT) && "Set SPECTRUM_ROM and SPECTRUM_HOBBIT for The Hobbit 1.2";
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

test("The Hobbit loads from tape, saves and verifies four blocks, then restores the hills east of the hall",
  { skip: needsTape }, async () => {
    const game = readFileSync(SPECTRUM_HOBBIT!);
    assert.equal(sha256(game), "541544784b649cf18a2801eb4c0d6b62e5674eca5dc99bc7d946e4df49b87e05");
    const lab = await playSpectrumTape(SPECTRUM_ROM!, "HOBBIT12.TAP", game);
    const runTo = (pc: number) => lab.runTo(pc, 120_000_000);
    function enter(...keys: SpectrumKey[]) {
      lab.session.keyboard.send([...keys, "Enter" as const].map(key => [key]));
    }
    function prompt() {
      // Let the game finish scanning the last key before starting the next command.
      while (!lab.session.keyboard.settled) lab.session.step();
      runTo(0x724d);
      runTo(0x724d);
    }
    const ram = () => Buffer.from(lab.session.machine.snapshot().ram);
    function picture() {
      // The first 16 character rows hold the picture. The command history below it changes.
      const bytes = ram();
      return Buffer.concat([bytes.subarray(0, 4096), bytes.subarray(6144, 6656)]);
    }

    // A picture can still be changing at the key wait. Give every row one more fetch.
    function finishedPicture() {
      lab.advance(lab.session.machine.ula.frameClocks());
      return lab.pixels().slice(0, 256 * 128);
    }

    lab.runTo(0x6c6d, 980_000_000);
    assert.equal(lab.session.cassette.inspect().current, 6);
    lab.session.cassette.eject();
    enter();
    runTo(0x969b);
    assert.equal(sha256(lab.pixels()), "183b0a2bd1280a19afae8f23ee8e47258b9378dace19ac4bfdc8f8c8f326ebea");
    // Independent SkoolKit capture of the hall, including the text and all attributes.
    assert.equal(sha256(ram().subarray(0, 6912)), "3debe74a3de7a684a7198e4b7c72afab41533d04e6a63bba8c9ca04b731f60c5");
    enter();
    prompt();
    await lab.save("Hall");
    enter("I");
    prompt();
    // The bitmap fetch has completed. Its attribute is still pending.
    await lab.save("Inventory");
    function east() {
      enter("E", "A", "S", "T");
      runTo(0x969b);
      return lab.session.snapshot();
    }
    const original = east();
    await lab.restore("Inventory");
    assert.equal(sha256(lab.pixels()), "1e7cdb7d33c09bdf4683b568fb236e8833e65139b9747ad41611443caeed4117");
    assert.deepEqual(east(), original);
    assert.equal(sha256(lab.pixels()), "a9fa15cfeb5b0f7f5f1f4c4337f2cd19391ccd87948170e941ecc07311ad9417");
    const hills = picture(), visibleHills = finishedPicture();
    assert.equal(sha256(hills), "842ef940400889cd8c5646b3ce142ec12fe510a8019d355e7512653ae0a33e4f");
    enter();
    prompt();

    const tape = lab.session.cassette;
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
    await lab.restore("Hall");
    lab.session.cassette.insert("adventure.tap", recording);
    enter("L", "O", "A", "D");
    runTo(0x0556);
    lab.session.cassette.play();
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
    assert.deepEqual(finishedPicture(), visibleHills);
  });
