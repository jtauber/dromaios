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

type Lab = Awaited<ReturnType<typeof playSpectrumTape>>;

function enterGame(lab: Lab) {
  lab.session.keyboard.send([["Enter"]]);
  lab.advance(3_000_000);
  assert.match(SPECTRUM_ELITE_LENS!, /^[a-z0-9]{2}$/i);
  lab.session.keyboard.send([...SPECTRUM_ELITE_LENS!].map(key => spectrumScreenKey({
    key, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, isComposing: false,
  })!));
  lab.advance(4_000_000);
}

function commanderControls(lab: Lab) {
  const tap = (key: SpectrumKey) => lab.session.keyboard.send([[key]]);
  const read = (address: number) => lab.session.machine.memory.read(address);
  const cpu = () => lab.session.machine.cpu.snapshot();
  function until(pc: number, ready = () => true) {
    const end = lab.ticks() + 12_000_000;
    do { lab.runTo(pc, end - lab.ticks()); } while (!ready());
  }
  function prompt(caller: number) {
    until(0xe1fa, () => read(cpu().sp) + read(cpu().sp + 1) * 256 === caller);
  }
  function name(option: "1" | "2") {
    prompt(0xd92e);
    tap(option);
    prompt(0xe3f0);
    for (const [i, key] of (["V", "I", "C"] as const).entries()) {
      tap(key);
      until(0xe1fa, () => read(0xe394) === i + 1);
    }
    tap("Enter");
  }
  function screen(number: number) {
    until(0x71f3, () => read(0x70e3) === number);
    lab.advance(lab.session.machine.ula.frameClocks());
    until(0x71f3);
    return sha256(lab.pixels());
  }
  return { tap, read, cpu, until, prompt, name, screen };
}

async function recordCommander(lab: Lab) {
  const { tap, read, cpu, until, prompt, name, screen } = commanderControls(lab);
  screen(11);
  tap("2");
  prompt(0xe780);
  tap("1");
  prompt(0xe7a5);
  assert.equal(read(0xd068) + 256 * read(0xd069), 964);
  assert.equal(read(0xd06b), 1);
  assert.equal(read(0xd07c), 19);
  tap("X");
  const inventory = screen(12);
  tap("Symbol Shift");
  name("2");
  prompt(0xd999);
  lab.session.cassette.blank();
  lab.session.cassette.record();
  tap("Space");
  until(0x04c6);
  assert.deepEqual([cpu().a, cpu().ix, cpu().de], [0xff, 0xd054, 102]);
  const payload = Uint8Array.from({ length: 102 }, (_, i) => read(0xd054 + i));
  until(0x0511, () => cpu().de === 51);
  const part = lab.session.cassette.snapshot().recording!;
  assert.deepEqual([part.block.length, part.bits, part.first, part.elapsed], [52, 0, false, 19]);
  await lab.save("Halfway through VIC");

  function finish() {
    until(0xd99f);
    assert.ok(cpu().flags.c);
    assert.equal(lab.session.cassette.inspect().pending, 104);
    prompt(0xd92e); // The silence after the checksum completes the block.
    lab.session.cassette.stop();
    return lab.session.cassette.exportImage();
  }
  const tapFile = finish();
  const saved = lab.session.snapshot();
  await lab.restore("Halfway through VIC");
  assert.deepEqual(finish(), tapFile);
  assert.deepEqual(lab.session.snapshot(), saved);
  assert.deepEqual(tapFile.slice(0, 7), Uint8Array.of(104, 0, 0xff, 86, 73, 67, 0));
  assert.deepEqual(tapFile.slice(3, -1), payload);
  // Decoded independently from SkoolKit's MIC edges, including flag and checksum.
  assert.equal(sha256(tapFile), "3f25d1eb615f25b7aaecb81bbdff8e821d50464c6322f3a15c849e0613f1c161");
  return { tapFile, inventory };
}

async function reloadCommander(tape: Uint8Array, tapFile: Uint8Array, inventory: string) {
  const lab = await playSpectrumTape(SPECTRUM_ROM!, "Elite-48K.tzx", tape);
  lab.advance(1_180_000_000 - lab.ticks());
  enterGame(lab);
  const { tap, read, cpu, until, prompt, name, screen } = commanderControls(lab);
  function choose(pc: number, key: "Y" | "Space", code: number) {
    until(pc, () => read(0xfc0d) === 0xff);
    lab.session.holds.down(key, [key]);
    until(pc, () => read(0xfc0d) === code);
    lab.session.step();
    lab.session.holds.up(key);
  }
  choose(0x7384, "Y", 89);
  name("1");
  until(0x0562);
  lab.session.cassette.insert("VIC.tap", tapFile);
  lab.session.cassette.play();
  until(0xd957);
  assert.ok(cpu().flags.c);
  assert.deepEqual([cpu().ix, cpu().de], [0xd0ba, 0]);
  assert.deepEqual(Uint8Array.from({ length: 102 }, (_, i) => read(0xd054 + i)), tapFile.slice(3, -1));
  prompt(0xd92e);
  assert.equal(read(0xd907), 1);
  assert.equal(read(0xd249), 1);
  tap("3");
  choose(0x73ed, "Space", 32);
  assert.equal(screen(11), "9b5a23d82c3ef149af88ccc79373276a034990f549226a205a0142784a07b0d7");
  tap("Enter");
  assert.equal(screen(12), inventory);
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

  await t.test("dock at Lave, trade, fly and replay the pulse laser",
    { skip: !SPECTRUM_ELITE_LENS && "Supply the two characters seen through the lens at this stop" }, async t => {
      enterGame(lab);
      for (const key of ["N", "Space"] as const) {
        hold(key, 1_000_000);
        advance(2_000_000);
      }
      // Commander Jameson, docked at Lave with a front pulse laser.
      assert.equal(sha256(pixels()), "13edaafc52503224925d346179033650b0194dbee0a81288a88713dfac4fef12");
      await lab.save("Lave");
      await t.test("buy food, replay a split tape pulse and load VIC after a cold boot", async () => {
        const { tapFile, inventory } = await recordCommander(lab);
        await reloadCommander(tape, tapFile, inventory);
      });
      await lab.restore("Lave");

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
