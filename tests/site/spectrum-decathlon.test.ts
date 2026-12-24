import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createSpectrumJoystick } from "../../site/interactive/spectrum-joystick.js";
import { playSpectrumTape } from "../helpers/spectrum-game.js";

const { SPECTRUM_ROM, SPECTRUM_DECATHLON } = process.env;
const needsTape = !(SPECTRUM_ROM && SPECTRUM_DECATHLON) && "Set SPECTRUM_ROM and SPECTRUM_DECATHLON for DECATHLN.TAP";
const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

test("Daley Thompson’s Decathlon runs the 100 metres and replays the finish with keys and Kempston",
  { skip: needsTape }, async t => {
    const tape = readFileSync(SPECTRUM_DECATHLON!);
    assert.equal(digest(tape), "85263625d53c25841219eb79093a9d8858541083f24fe2eebf23490b88f00ffa");
    const lab = await playSpectrumTape(SPECTRUM_ROM!, "DECATHLN.TAP", tape);
    const { ticks, runTo } = lab;
    runTo(0xfde8, 100_000_000);
    runTo(0x5b00, 1_400_000_000);
    lab.session.cassette.stop();
    assert.equal(lab.session.cassette.inspect().current, 5);
    await lab.save("Day one");

    for (const [mode, time, score, elapsed, hash] of [
      ["Keyboard", "010:70", "0002800", 77_870_988, "b664a5392cb64e524b9e8a8fe7cdeea5a96188b01be00ae0479282634e4af372"],
      ["Kempston", "012:14", "0001360", 82_767_982, "8a8bf7445b95945210ece725fbf64710fe32107bc1a6a29cecf4ab993af1a419"],
    ] as const) await t.test(mode, async () => {
      await lab.restore("Day one");
      const stick = mode === "Kempston";
      const input = createSpectrumJoystick(() => lab.session.machine.joystick);
      if (stick) lab.session.machine.joystick.connect();
      runTo(0x5e4d, 15_000_000);
      lab.session.keyboard.send([[stick ? "2" : "1"]]);
      if (!stick) {
        runTo(0xad9b, 5_000_000);
        lab.session.keyboard.send([["N"]]); // Keep the original keys.
      }

      // Confirm the highlighted initial three times. The game rewrites the IN instruction itself.
      for (let i = 0; i < 3; i++) {
        runTo(0x5fb0, 5_000_000);
        if (stick) input.key(" ", true);
        else lab.session.holds.down("ShiftRight", ["Symbol Shift"]);
        const read = lab.session.step().accesses.at(-1)!;
        assert.ok(read.kind === "input");
        assert.equal(read.port, stick ? 0x001f : 0x7ffe);
        assert.equal(read.value & 31, stick ? 16 : 29);
        runTo(0x6069, 1_000_000);
        input.clear();
        lab.session.holds.clear();
      }
      runTo(0xa063, 100_000_000); // After the false-start checks.
      const start = ticks(), frame = lab.session.machine.ula.frameClocks();
      function sprint(first: number, end: number) {
        for (let i = first; i < end; i++) {
          const left = i % 2 === 0;
          if (stick) {
            input.key(left ? "ArrowRight" : "ArrowLeft", false);
            input.key(left ? "ArrowLeft" : "ArrowRight", true);
          } else lab.session.holds.down("stride", [left ? "N" : "M"]);
          const next = start + (i + 1) * 5 * frame;
          while (ticks() < next) lab.session.step();
        }
      }
      function finish() {
        sprint(50, 120);
        input.clear();
        lab.session.holds.clear();
        runTo(0x5d3e, 55_000_000);
        return { state: lab.session.snapshot(), pixels: lab.pixels() };
      }
      sprint(0, 50);
      await lab.save(mode);
      const original = finish();
      await lab.restore(mode);
      assert.equal(lab.session.machine.ports.readPort(31), stick ? 0 : 0xff);
      assert.deepEqual(finish(), original);
      // Independent SkoolKit replay from $A063 with the same five-frame strides.
      const ram = Buffer.from(original.state.machine.ram);
      assert.equal(ram.toString("ascii", 0x6c9c, 0x6ca2), time);
      assert.equal(ram.toString("ascii", 0x4624, 0x462b), score);
      assert.equal(ticks() - start, elapsed);
      assert.equal(digest(ram), hash);
    });
  });
