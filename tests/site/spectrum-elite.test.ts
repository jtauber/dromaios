import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { CpuZ80Flags } from "../../src/components/cpus/generated/z80-cpu.js";
import type { SpectrumKey } from "../../src/machines/z80/spectrum/keyboard.js";
import { spectrumScreenKey } from "../../site/interactive/spectrum-input.js";
import { playSpectrumTape } from "../helpers/spectrum-game.js";

const { SPECTRUM_ROM, SPECTRUM_ELITE, SPECTRUM_ELITE_LENS } = process.env;
const needsTape = !(SPECTRUM_ROM && SPECTRUM_ELITE) && "Set SPECTRUM_ROM and SPECTRUM_ELITE for the original 48K TZX";
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function flagByte(flags: CpuZ80Flags) {
  const bits = [flags.s, flags.z, flags.y, flags.h, flags.x, flags.pv, flags.n, flags.c];
  return bits.reduce((byte, set) => byte * 2 + Number(set), 0);
}

test("Elite loads the original 48K tape through the ROM and its own turbo reader", { skip: needsTape }, async t => {
  const tape = readFileSync(SPECTRUM_ELITE!);
  assert.equal(sha256(tape), "aae9e7081e09a15ad2d9818e9655d135a9eabe6a27ee07c8015fbf4129632fb4");
  const lab = await playSpectrumTape(SPECTRUM_ROM!, "Elite-48K.tzx", tape);
  const { ticks, pixels, runTo, advance } = lab;
  function hold(key: SpectrumKey, clocks: number) {
    lab.session.holds.down(key, [key]);
    advance(clocks);
    lab.session.holds.up(key);
  }

  assert.equal(lab.session.cassette.inspect().program, "E L I T E");
  runTo(0x5db0, 40_000_000);
  const compare = lab.session.step();
  assert.equal(compare.clocks, 8);
  assert.equal(compare.after.flags.z, compare.before.a === (compare.before.ix >>> 8));

  advance(463_000_000 - ticks());
  assert.equal(lab.session.cassette.inspect().phase, "data");
  await lab.save("Turbo");
  await lab.restore("Turbo");
  advance(943_000_000 - ticks());
  // Independent SkoolKit capture of the Torus picture, including attributes.
  assert.equal(sha256(Uint8Array.from(lab.session.machine.snapshot().ram.slice(0, 6912))),
    "c61e6b4f507d056c619316ec435f644aabb7172a7eb1fa3e9275192c036c1651");
  assert.equal(sha256(pixels()), "83fe37b6de1fce4c764e9c8f7e431d7cb07d75297b7948f0b7f03258fe8cfc22");
  advance(1_180_000_000 - ticks());
  assert.equal(lab.session.cassette.inspect().current, 34);
  assert.deepEqual(lab.session.cassette.exportImage(), new Uint8Array(tape));
  assert.equal(sha256(pixels()), "5873db73b9f7e02752de60399fbb2f40e197610c16ecc0ee97cc853fb6575503");

  await t.test("launch at Lave, fly and replay the pulse laser",
    { skip: !SPECTRUM_ELITE_LENS && "Supply the two characters seen through the lens at this stop" }, async () => {
      lab.session.keyboard.send([["Enter"]]);
      advance(3_000_000);
      assert.match(SPECTRUM_ELITE_LENS!, /^[a-z0-9]{2}$/i);
      lab.session.keyboard.send([...SPECTRUM_ELITE_LENS!].map(key => spectrumScreenKey({
        key, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, isComposing: false,
      })!));
      advance(4_000_000);
      for (const key of ["N", "Space"] as const) {
        hold(key, 1_000_000);
        advance(2_000_000);
      }
      // Commander Jameson, docked at Lave with a front pulse laser.
      assert.equal(sha256(pixels()), "13edaafc52503224925d346179033650b0194dbee0a81288a88713dfac4fef12");
      const launch: number[] = [];
      lab.session.holds.down("1", ["1"]);
      advance(1_000_000, sample => launch.push(sample));
      lab.session.holds.up("1");
      advance(4_000_000, sample => launch.push(sample));
      assert.ok(launch.includes(0) && launch.includes(1));
      advance(27_000_000);
      await lab.save("Flight");

      // Read the white needles and the end of the speed bar on the actual cockpit.
      function gauges() {
        const screen = pixels();
        const row = (y: number) => screen.subarray(256 * y + 192, 256 * y + 231);
        return [row(139).indexOf(2), row(147).indexOf(7), row(155).indexOf(7)];
      }
      assert.deepEqual(gauges(), [16, 19, 19]);
      for (const [key, speed, roll, pitch] of [
        ["N", 16, 7, 19], ["M", 16, 31, 19], ["S", 16, 19, 24], ["X", 16, 19, 14],
        ["Space", 26, 19, 19], ["Symbol Shift", 5, 19, 19],
      ] as const) {
        await lab.restore("Flight");
        hold(key, 1_600_000);
        assert.deepEqual(gauges(), [speed, roll, pitch], key);
      }
      async function fire() {
        await lab.restore("Flight");
        const samples: number[] = [];
        function beams() {
          const screen = pixels();
          return [76, 77, 88, 166, 177, 178].map(x => screen[100 * 256 + x]);
        }
        assert.deepEqual(beams(), [0, 0, 0, 0, 0, 0]);
        lab.session.holds.down("KeyA", ["A"]);
        advance(500_000, sample => samples.push(sample));
        lab.session.holds.up("KeyA");
        assert.deepEqual(beams(), [7, 7, 7, 7, 7, 7]);
        assert.ok(samples.includes(0) && samples.includes(1));
        return { picture: pixels(), samples: Float32Array.from(samples), state: lab.session.snapshot() };
      }
      const original = await fire();
      // SkoolKit replay from Flight. One dot still shows the previous sweep.
      assert.equal(sha256(original.picture), "1e69e533201c6e4da671d2269c189b210210e74b68040c43b0524e08c353261a");
      assert.deepEqual(await fire(), original);

      // This firing time puts the interrupt just after INC D, with only X set in F.
      await lab.restore("Flight");
      advance(31 * lab.session.machine.ula.frameClocks());
      lab.session.holds.down("KeyA", ["A"]);
      runTo(0x9638, 1_000_000);
      lab.session.holds.up("KeyA");
      assert.equal(lab.session.step().after.pc, 0x963a);
      await lab.save("Midshot");
      await lab.restore("Midshot");
      const start = ticks();
      runTo(0xff30, 200_000);
      const push = lab.session.step();
      assert.equal(push.before.d, 0x4c);
      assert.equal(push.before.flags.x, true);
      assert.equal(lab.session.machine.memory.read(0xffb7), 0x08);
      runTo(0x9610, 100_000);
      assert.equal(ticks() - start, 233_065);
      assert.equal(sha256(pixels()), "837c9f865cda75608d1b4ad93e586af795de42478d09f9eab8bc8bd5c97a9db3");
      // SkoolKit 10.0, nominal timing, from the same $963A with all keys up.
      assert.equal(sha256(Uint8Array.from(lab.session.machine.snapshot().ram)),
        "c46ed775a966ed1e5e9376dd20cae47a4f7cbadc6178048b4b20a76d753d1121");

      // SkoolKit 10.0 CMIOSimulator, one F, F′, Z, W tuple per instruction or interrupt entry.
      await lab.restore("Midshot");
      lab.session.timing = "ram+io";
      const trace = createHash("sha256");
      for (let i = 0; i < 17_705; i++) {
        const { before, after } = lab.session.step();
        const f = flagByte(after.flags), alternate = flagByte(after.alternate.flags);
        trace.update(Uint8Array.of(f, alternate, after.wz & 0xff, after.wz >>> 8));
        if (before.pc === 0xfca9) {
          assert.equal(before.hl, 0xfc08);
          assert.equal(before.wz, 0xfca1);
          assert.equal(f, 0x7c);
          assert.equal(alternate, 0x19);
        }
      }
      assert.equal(lab.session.machine.cpu.snapshot().pc, 0x9610);
      assert.equal(ticks() - start, 233_094);
      assert.equal(sha256(pixels()), "dc66efa776b81084edf6fc285bd6add054b543974c8c5240c809ee63f9f1da9e");
      assert.equal(trace.digest("hex"), "26f9dd500ee5419710016b4b4bb5c8094bb19c019e9334a13b7f6676fa1d80cd");
    });
});
