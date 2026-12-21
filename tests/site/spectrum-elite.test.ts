import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { CpuZ80Flags } from "../../src/components/cpus/generated/z80-cpu.js";
import { romImages } from "../../src/machines/generated/z80/spectrum-48k.js";
import { renderSpectrumScreen } from "../../src/machines/z80/spectrum/display.js";
import type { SpectrumKey } from "../../src/machines/z80/spectrum/keyboard.js";
import { readRomFile } from "../../site/interactive/rom-file.js";
import { spectrumExamples, spectrumScreenKey } from "../../site/interactive/spectrum-input.js";
import { createSpectrumSession, spectrumCheckpoints } from "../../site/interactive/spectrum-session.js";
import { memoryStorage } from "../helpers/browser-storage.js";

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
  const rom = new Uint8Array(readFileSync(SPECTRUM_ROM!));
  const { image } = await readRomFile({ name: "48.rom", size: rom.length, async arrayBuffer() { return rom.buffer; } },
    romImages.firmware);
  let session = createSpectrumSession(image);
  const storage = memoryStorage();
  const checkpoints = spectrumCheckpoints(() => storage);
  const ticks = () => session.machine.clock.ticks;
  const pixels = () => renderSpectrumScreen(session.machine);
  function runTo(pc: number, budget: number) {
    const end = ticks() + budget;
    while (session.step().after.pc !== pc) {
      if (ticks() > end) assert.fail(`Did not reach $${pc.toString(16)}`);
    }
  }
  function advance(clocks: number, listen?: (level: number) => void) {
    const end = ticks() + clocks;
    while (ticks() < end) session.step(listen);
  }
  function hold(key: SpectrumKey, clocks: number) {
    session.holds.down(key, [key]);
    advance(clocks);
    session.holds.up(key);
  }

  session.cassette.insert("Elite-48K.tzx", tape);
  assert.equal(session.cassette.inspect().program, "E L I T E");
  runTo(0x15d4, 10_000_000);
  session.keyboard.send(spectrumExamples.LOAD);
  runTo(0x0556, 2_000_000);
  session.cassette.play();
  runTo(0x5db0, 40_000_000);
  const compare = session.step();
  assert.equal(compare.clocks, 8);
  assert.equal(compare.after.flags.z, compare.before.a === (compare.before.ix >>> 8));

  advance(463_000_000 - ticks());
  assert.equal(session.cassette.inspect().phase, "data");
  await checkpoints.save("Turbo", session.snapshot());
  session = createSpectrumSession(image, await checkpoints.restore("Turbo"));
  advance(943_000_000 - ticks());
  // Independent SkoolKit capture of the Torus picture, including attributes.
  assert.equal(sha256(Uint8Array.from(session.machine.snapshot().ram.slice(0, 6912))),
    "c61e6b4f507d056c619316ec435f644aabb7172a7eb1fa3e9275192c036c1651");
  advance(1_180_000_000 - ticks());
  assert.equal(session.cassette.inspect().current, 34);
  assert.deepEqual(session.cassette.exportImage(), new Uint8Array(tape));
  assert.equal(sha256(pixels()), "5873db73b9f7e02752de60399fbb2f40e197610c16ecc0ee97cc853fb6575503");

  await t.test("launch at Lave, fly and replay the pulse laser",
    { skip: !SPECTRUM_ELITE_LENS && "Supply the two characters seen through the lens at this stop" }, async () => {
      session.keyboard.send([["Enter"]]);
      advance(3_000_000);
      assert.match(SPECTRUM_ELITE_LENS!, /^[a-z0-9]{2}$/i);
      session.keyboard.send([...SPECTRUM_ELITE_LENS!].map(key => spectrumScreenKey({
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
      session.holds.down("1", ["1"]);
      advance(1_000_000, sample => launch.push(sample));
      session.holds.up("1");
      advance(4_000_000, sample => launch.push(sample));
      assert.ok(launch.includes(0) && launch.includes(1));
      advance(27_000_000);
      await checkpoints.save("Flight", session.snapshot());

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
        session = createSpectrumSession(image, await checkpoints.restore("Flight"));
        hold(key, 1_600_000);
        assert.deepEqual(gauges(), [speed, roll, pitch], key);
      }
      async function fire() {
        session = createSpectrumSession(image, await checkpoints.restore("Flight"));
        const samples: number[] = [];
        function beams() {
          const screen = pixels();
          return [76, 77, 88, 166, 177, 178].map(x => screen[100 * 256 + x]);
        }
        assert.deepEqual(beams(), [0, 0, 0, 0, 0, 0]);
        session.holds.down("KeyA", ["A"]);
        advance(500_000, sample => samples.push(sample));
        session.holds.up("KeyA");
        assert.deepEqual(beams(), [7, 7, 7, 7, 7, 7]);
        assert.ok(samples.includes(0) && samples.includes(1));
        return { picture: pixels(), samples: Float32Array.from(samples), state: session.snapshot() };
      }
      const original = await fire();
      assert.deepEqual(await fire(), original);

      // This firing time puts the interrupt just after INC D, with only X set in F.
      session = createSpectrumSession(image, await checkpoints.restore("Flight"));
      advance(31 * session.machine.ula.frameClocks());
      session.holds.down("KeyA", ["A"]);
      runTo(0x9638, 1_000_000);
      session.holds.up("KeyA");
      assert.equal(session.step().after.pc, 0x963a);
      await checkpoints.save("Midshot", session.snapshot());
      session = createSpectrumSession(image, await checkpoints.restore("Midshot"));
      const start = ticks();
      runTo(0xff30, 200_000);
      const push = session.step();
      assert.equal(push.before.d, 0x4c);
      assert.equal(push.before.flags.x, true);
      assert.equal(session.machine.memory.read(0xffb7), 0x08);
      runTo(0x9610, 100_000);
      assert.equal(ticks() - start, 233_065);
      // SkoolKit 10.0, nominal timing, from the same $963A with all keys up.
      assert.equal(sha256(Uint8Array.from(session.machine.snapshot().ram)),
        "c46ed775a966ed1e5e9376dd20cae47a4f7cbadc6178048b4b20a76d753d1121");

      // SkoolKit 10.0 CMIOSimulator, one F, F′, Z, W tuple per instruction or interrupt entry.
      session = createSpectrumSession(image, await checkpoints.restore("Midshot"));
      session.timing = "ram+io";
      const trace = createHash("sha256");
      for (let i = 0; i < 17_705; i++) {
        const { before, after } = session.step();
        const f = flagByte(after.flags), alternate = flagByte(after.alternate.flags);
        trace.update(Uint8Array.of(f, alternate, after.wz & 0xff, after.wz >>> 8));
        if (before.pc === 0xfca9) {
          assert.equal(before.hl, 0xfc08);
          assert.equal(before.wz, 0xfca1);
          assert.equal(f, 0x7c);
          assert.equal(alternate, 0x19);
        }
      }
      assert.equal(session.machine.cpu.snapshot().pc, 0x9610);
      assert.equal(ticks() - start, 233_094);
      assert.equal(trace.digest("hex"), "26f9dd500ee5419710016b4b4bb5c8094bb19c019e9334a13b7f6676fa1d80cd");
    });
});
