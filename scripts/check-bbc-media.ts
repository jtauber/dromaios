/** Compare native SOUND, SAVE and LOAD with the pinned jsbeeb checkout, then replay without it. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { BBC, digest, font, loadTapeFromData, newBenchmarkMachine, roms } from "./bbc-reference.ts";
import { BbcMicro } from "../src/machines/6502/bbc-micro/runtime.ts";
import { renderMode7 } from "../src/machines/6502/bbc-micro/display.ts";
import { bbcSampleRate } from "../src/machines/6502/bbc-micro/sound.ts";
import type { BbcKey } from "../src/machines/6502/bbc-micro/keyboard.ts";

const chords: Record<string, BbcKey[]> = {
  "*": ["SHIFT", "COLON_STAR"], '"': ["SHIFT", "K2"], " ": ["SPACE"], "\n": ["RETURN"],
  ",": ["COMMA"], "-": ["MINUS"],
};

type SoundWrite = [tick: number, value: number];
type SerialAccess = [tick: number, pc: number, kind: string, address: number, value: number];

async function boot(samples?: number[]) {
  const sound: SoundWrite[] = [], expectedSound: SoundWrite[] = [];
  const serial: SerialAccess[] = [], expectedSerial: SerialAccess[] = [];
  const bbc = new BbcMicro(roms, undefined, {
    write: (tick, value) => sound.push([tick, value]),
    sample: samples ? value => samples.push(value) : undefined,
  });
  const reference = await newBenchmarkMachine("B-stock", {}, {
    drainKind: "js",
    onSoundEvent(event: { kind: string; cycle: number; value: number }) {
      if (event.kind === "poke") expectedSound.push([event.cycle, event.value]);
    },
  });
  const cpu = reference.processor;
  const serialPort = (address: number) => address >= 0xfe08 && address < 0xfe18;
  for (const kind of ["read", "write"]) {
    const hook = kind === "read" ? cpu.debugRead : cpu.debugWrite;
    hook.add((address: number, value: number) => {
      if (serialPort(address)) expectedSerial.push([reference.elapsedCycles, cpu.instructionPc, kind, address, value]);
    });
  }

  let deadline = 0;
  async function until(tick: number) {
    await reference.runFor(tick - deadline);
    deadline = tick;
    while (bbc.ticks < deadline) {
      const step = bbc.step();
      for (const t of step.transfers) {
        if (serialPort(t.address)) serial.push([t.tick, step.before.pc, t.kind, t.address, t.value]);
      }
      if (step.after.pendingInterrupt) bbc.step();
    }
    assert.equal(bbc.ticks, reference.elapsedCycles);
    const { pc, sp, a, x, y, flags: f } = bbc.machine.cpu.snapshot();
    const flags = (+f.n << 7) | (+f.v << 6) | (+f.d << 3) | (+f.i << 2) | (+f.z << 1) | +f.c;
    assert.deepEqual([pc, sp, a, x, y, flags], [cpu.pc, cpu.s, cpu.a, cpu.x, cpu.y, cpu.p.asByte() & 0xcf]);
  }

  async function type(text: string) {
    for (const char of text) {
      const chord = chords[char] ?? [(/[0-9]/.test(char) ? "K" + char : char) as BbcKey];
      for (const down of [true, false]) {
        for (const key of chord) {
          bbc.setKey(key, down);
          if (down) cpu.sysvia.keyDownRaw(BBC[key]);
          else cpu.sysvia.keyUpRaw(BBC[key]);
        }
        await until(deadline + (down ? 140_000 : 120_000));
      }
    }
  }

  async function mount(image: Uint8Array) {
    bbc.tape.mount(image);
    cpu.acia.setTape(await loadTapeFromData("ANSWER.uef", image.slice(), reference.model));
  }

  function compare(label: string) {
    const ram = Buffer.from(bbc.snapshot().ram);
    assert.ok(ram.equals(cpu.ramRomOs.subarray(0, 0x8000)), `RAM differs after ${label}`);
    assert.deepEqual(sound, expectedSound);
    assert.deepEqual(serial, expectedSerial);
    console.log(label, { clocks: bbc.ticks, serial: serial.length, sound: sound.length, ram: digest(ram) });
  }

  const screen = () => renderMode7(bbc.machine, font).text.map(line => line.trimEnd());
  const restore = (remaining?: number[]) => new BbcMicro(roms, JSON.parse(JSON.stringify(bbc.snapshot())), {
    sample: remaining ? value => remaining.push(value) : undefined,
  });
  await until(4_000_000);
  return { bbc, type, until, mount, compare, restore, screen, serial, sound };
}

async function tone() {
  const samples: number[] = [], replay: number[] = [];
  const { bbc, type, until, compare, restore, sound } = await boot(samples);
  await type("SOUND 1,-10,101,10\n");
  await until(9_200_000);
  const resumed = restore(replay);
  assert.equal(bbc.machine.sound.period(2), 234);
  const mark = samples.length;
  await until(12_740_000);
  resumed.runUntil(12_740_000);
  assert.deepEqual(resumed.snapshot(), bbc.snapshot());
  assert.deepEqual(replay, samples.slice(mark));
  compare("SOUND");

  const writes = sound.filter(([tick]) => tick > 4_000_000);
  assert.deepEqual(writes.map(([, byte]) => byte), [0xd5, 0xca, 0x0e, 0xdf, 0xdf, 0xdf]);
  const mute = writes[3]![0];
  assert.equal(mute - writes[0]![0], 979_896);
  const silent = Math.floor(mute * bbcSampleRate / 2_000_000);
  assert.ok(samples.slice(silent).every(value => value === 0));
  const edges: number[] = [];
  for (let i = mark; i < silent; i++) if (samples[i - 1]! < 0 && samples[i]! > 0) edges.push(i);
  const hz = (edges.length - 1) * bbcSampleRate / (edges.at(-1)! - edges[0]!);
  assert.ok(Math.abs(hz - 125_000 / 234) < 0.1);
  console.log(`Measured ${hz.toFixed(2)} Hz, ${replay.length} identical remaining samples.`);
}

const program = Buffer.from("0d000a0a20f120362a370dff", "hex");
const block = Buffer.from("2a414e53574552000019ffff2380ffff00000c008000000000c84d0d000a0a20f120362a370dff01de", "hex");

async function save() {
  const { bbc, type, until, screen, compare, restore, serial } = await boot();
  await type('*TAPE\n10 PRINT 6*7\nSAVE "ANSWER"\n');
  await until(14_080_000);
  assert.ok(screen().includes("RECORD then RETURN"));
  bbc.tape.record();
  await type("\n");
  await until(25_400_000);
  const tape = bbc.tape.snapshot();
  assert.equal(tape.mode, "record");
  assert.ok(tape.frames.length > 10 && tape.frames.length < 30 && tape.start !== null);
  const resumed = restore();
  await until(38_720_000);
  resumed.runUntil(38_720_000);
  assert.deepEqual(resumed.snapshot(), bbc.snapshot());
  compare("SAVE");
  assert.equal(bbc.machine.serial.motor(), false);
  assert.ok(screen().includes("ANSWER     00 000C"));
  const writes = serial.filter(([, pc, kind, address]) => pc === 0xf5a5 && kind === "write" && address === 0xfe09);
  assert.deepEqual(Buffer.from(writes.slice(0, 41).map(event => event[4])), block);
  const image = bbc.tape.exportUef();
  assert.deepEqual(resumed.tape.exportUef(), image);
  assert.equal(image.length, 75);
  assert.deepEqual(Buffer.from(image.slice(26, 67)), block);
  console.log("ANSWER.uef", image.length, digest(image));
  return image;
}

async function load(image: Uint8Array, damaged: boolean) {
  const { bbc, type, until, mount, restore, compare, screen, serial } = await boot();
  await type("*TAPE\n");
  await mount(image);
  await type('LOAD "ANSWER"\n');
  await until(19_700_000);
  const tape = bbc.tape.snapshot();
  assert.equal(tape.mode, "play");
  assert.ok(tape.chunk === 1 && tape.cell > 270 && tape.cell < 410 && tape.remaining > 0);
  const resumed = restore();
  await until(27_200_000);
  resumed.runUntil(27_200_000);
  assert.deepEqual(resumed.snapshot(), bbc.snapshot());
  compare(damaged ? "Bad CRC" : "LOAD");
  if (damaged) {
    assert.ok(screen().includes("Data?") && screen().includes("Rewind tape"));
    assert.equal(bbc.machine.serial.motor(), true);
    return;
  }
  assert.equal(bbc.machine.serial.motor(), false);
  const reads = serial.filter(([, pc, kind, address]) => pc === 0xf5a9 && kind === "read" && address === 0xfe09);
  assert.deepEqual(Buffer.from(reads.slice(1).map(event => event[4])), block);
  assert.deepEqual(Buffer.from(bbc.snapshot().ram.slice(0x1900, 0x190c)), program);
  await type("RUN\n");
  await until(30_040_000);
  assert.ok(screen().includes("        42"));
  compare("RUN → 42");
}

await tone();
const image = await save();
await load(image, false);
const damaged = image.slice();
damaged[66] = damaged[66]! ^ 1;
await load(damaged, true);
if (process.argv[3]) writeFileSync(process.argv[3], image, { flag: "wx" });
