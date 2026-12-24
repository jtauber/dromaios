import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CpuSm83 } from "../../src/components/cpus/generated/sm83-cpu.js";
import { compileCpuChapter } from "../../src/components/cpus/semantics/literate/compile.js";
import { Ram } from "../../src/components/memory/ram.js";
import { createSm83GameBoy } from "../../src/machines/generated/sm83/game-boy.js";
import { createGameBoyDebugger, type GameBoyTarget } from "../../site/interactive/game-boy-debugger.js";
import { createGameBoySession, gameBoyCheckpoints, readGameBoyStorage, type GameBoyWalkthrough } from "../../site/interactive/game-boy-session.js";
import { gameBoyFiles } from "../../site/interactive/game-boy-cartridge.js";
import { decodeZ80 } from "../../site/interactive/z80-disassembly.js";
import { z80Catalogue } from "../../site/z80-instruction-catalogue.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { program, sha256, soundCartridge, verifyCartridge } from "../machines/sm83/cartridge.js";

const catalogue = z80Catalogue(compileCpuChapter(readFileSync("src/components/cpus/specifications/sm83.md", "utf8")));
const decode = (...bytes: number[]) => decodeZ80(catalogue, 0x100, at => bytes[at - 0x100]);

test("all 500 SM83 disassembly rows consume exactly the fetched bytes, including STOP padding", () => {
  const initial = createSm83GameBoy({ cartridge: null }).cpu.snapshot();
  assert.equal(Object.keys(catalogue.instructions).length, 500);
  for (const [encoding, form] of Object.entries(catalogue.instructions)) {
    const opcode = Number(encoding);
    const code = opcode > 255 ? [0xcb, opcode & 255] : [opcode, 0, 0x40];
    const ram = new Ram(65536);
    code.forEach((value, i) => ram.write(0x100 + i, value));
    const record = new CpuSm83(ram, initial).step();
    const row = decode(...code);
    assert.ok(row.complete, form.name);
    assert.deepEqual(row.bytes, record.instruction!.bytes, form.name);
    assert.deepEqual(record.accesses.slice(0, row.bytes.length),
      row.bytes.map((value, i) => ({ kind: "read", address: 0x100 + i, value })), form.name);
  }
  assert.equal(decode(0xf0, 0).assembly, "LDH A,($FF00)");
  assert.equal(decode(0xe0, 0x46).assembly, "LDH ($FF46),A");
  assert.equal(decode(0xf8, 0xf0).assembly, "LD HL,SP−$10");
  assert.equal(decode(0xe8, 2).assembly, "ADD SP,$02");
  assert.equal(decode(0x20, 0xfc).assembly, "JR NZ,$00FE");
  assert.equal(decode(0xd9).controlFlow, "unconditional");
  assert.equal(decode(0xcb).complete, false);
  assert.equal(decode(0xd3).complete, false);
});

// A short cartridge polls JOYP and stores every result. Use small frame numbers
// so ordinary test runs exercise the walkthrough without a commercial cartridge.
const guide = (digest: string): GameBoyWalkthrough => ({
  digest, prepare: [{ button: "Start", start: 1, end: 2 }],
  move: { button: "Left", start: 3, end: 5 },
  stops: [
    { label: "Read", kind: "read", pc: 0x100, address: 0xff00, value: 0xed, frame: 3, note: "" },
    { label: "Store", kind: "write", pc: 0x102, address: 0xc011, value: 0xed, frame: 3, note: "" },
    { label: "Later store", kind: "write", pc: 0x102, address: 0xc011, value: 0xed, frame: 4, note: "" },
  ],
});

test("physical memory exposes both copies through DMA, leaves holes and bypasses the CPU bus", () => {
  const machine = createSm83GameBoy({ cartridge: null });
  machine.work.write(0x11, 0x28); machine.objects.write(0x11, 0x30);
  machine.video.write(0, 0x99); machine.high.write(0x38, 0xe0);
  machine.memory.write(0xff46, 0xc0);
  machine.chip.tick(); machine.chip.tick();
  assert.equal(machine.chip.copying(), true);
  machine.memory.read = () => { throw new Error("Inspector read through CPU bus"); };
  const read = (at: number) => readGameBoyStorage(machine, at);
  for (const address of [0, 0x7fff, 0xa000, 0xbfff, 0xfea0, 0xff03]) assert.equal(read(address), undefined);
  assert.deepEqual([0x8000, 0xc011, 0xe011, 0xfe11, 0xff46, 0xffb8].map(read), [0x99, 0x28, 0x28, 0x30, 0xc0, 0xe0]);
});

test("Game Boy checkpoints retain scheduled presses across stops and reject the wrong cartridge", async () => {
  const image = await program(0xf0, 0, 0xea, 0x11, 0xc0, 0x18, 0xf9);
  const route = guide(image.sha256);
  let session = createGameBoySession(image, route);
  const storage = memoryStorage(), saves = () => gameBoyCheckpoints(() => storage);
  const debug = createGameBoyDebugger(() => session, catalogue);
  function run(target: GameBoyTarget) {
    debug.run(target);
    for (let i = 0; i < 50_000 && !debug.beforeStep(); i++) debug.step();
    assert.equal(debug.stop?.kind, "event", debug.stop?.detail);
    if (target.kind !== "frame") assert.deepEqual(debug.reached, target);
  }
  session.machine.memory.write(0xff00, 0x20);
  session.schedule("prepare");
  run({ kind: "frame", frame: 1 });
  assert.equal(session.machine.chip.snapshot().keys, 0x80);
  run({ kind: "frame", frame: 3 });
  assert.equal(session.machine.chip.snapshot().keys, 0);
  await saves().save("Before Left", session.snapshot());
  session.schedule("move");
  run(route.stops[0]!);
  assert.equal(session.machine.cpu.snapshot().a, 0xed);
  run(route.stops[1]!);
  assert.equal(session.machine.work.read(0x11), 0xed);
  await saves().save("After store", session.snapshot());
  function finish() {
    run(route.stops[2]!);
    assert.equal(session.frame, 4);
    run({ kind: "frame", frame: 5 });
    assert.equal(session.machine.chip.snapshot().keys, 0);
    return session.snapshot();
  }
  const moved = finish();
  const saved = await saves().restore("After store");
  const other = await program(0x76);
  assert.throws(() => createGameBoySession(other, route, saved), /same cartridge/);
  assert.throws(() => createGameBoySession(image, route, { ...saved, sequence: null }), /buttons/);
  const invalid = structuredClone(saved);
  Object.assign(invalid.machine.pixels, { 0: 4 });
  assert.throws(() => createGameBoySession(image, route, invalid), /LCD shade/);
  session = createGameBoySession(image, route, saved); debug.reset();
  assert.deepEqual(finish(), moved);
  session = createGameBoySession(image, route, await saves().restore("Before Left")); debug.reset();
  run({ kind: "frame", frame: 5 });
  assert.equal(session.machine.work.read(0x11), 0xef);
});

test("breakpoints precede fetch and data watches follow the access, even after restore", async () => {
  const image = await program(0xf0, 0, 0xea, 0x11, 0xc0, 0x76);
  const route = guide(image.sha256);
  let session = createGameBoySession(image, route);
  const debug = createGameBoyDebugger(() => session, catalogue);
  debug.setBreakpoints([{ address: 0x100, enabled: true }, { address: 0x106, enabled: true }]);
  debug.setReads([0x100, 0x101, 0xff00]);
  debug.setWrites([0xc011]);
  const saved = session.snapshot();
  for (let attempt = 0; attempt < 2; attempt++) {
    session = createGameBoySession(image, route, saved);
    debug.reset(); debug.run();
    assert.equal(debug.beforeStep(), true);
    assert.equal(debug.stop?.kind, "breakpoint");
    debug.run(); assert.equal(debug.beforeStep(), false);
    debug.step(); assert.equal(debug.beforeStep(), true);
    assert.match(debug.stop!.detail!, /read \$FF00 = \$FF/);
    debug.run(); debug.step();
    assert.match(debug.stop!.detail!, /write \$C011 = \$FF/);
    debug.run(); debug.step();
    assert.equal(debug.beforeStep(), false, "HALT is not fetching at the next PC");
  }
});

test("multiple input sources share switches, but live holds never leak into a checkpoint", async () => {
  const image = await program(0);
  const session = createGameBoySession(image, guide(image.sha256));
  session.hold("keyboard", "Left"); session.hold(1, "Left"); session.hold(2, "A");
  session.lift(1);
  assert.equal(session.machine.chip.snapshot().keys, 0x12);
  assert.equal(session.snapshot().machine.chip.keys, 0);
  assert.equal(session.machine.chip.snapshot().keys, 0x12);
  session.release();
  assert.equal(session.machine.chip.snapshot().keys, 0);
});

test("the browser cartridge reader checks the Game Boy header and records the actual digest", async () => {
  const bytes = new Uint8Array(32768);
  const file = { name: "test.gb", size: bytes.length, arrayBuffer: async () => bytes.buffer };
  const files = gameBoyFiles(() => memoryStorage());
  const { media: { image } } = await files.prepare(file);
  assert.equal(image.sha256, sha256(bytes));
  bytes[0x149] = 1;
  await assert.rejects(files.prepare(file), /header/);
});

test("an accepted interrupt preempts the breakpoint at the suspended PC", async () => {
  const image = await program(0xfb, 0x00, 0x00); // EI, NOP, NOP
  const session = createGameBoySession(image, guide(image.sha256));
  const debug = createGameBoyDebugger(() => session, catalogue);
  debug.setBreakpoints([{ address: 0x102, enabled: true }]);
  session.machine.memory.write(0xffff, 1);
  session.machine.memory.write(0xff0f, 1);
  debug.run(); debug.step(); debug.step();
  assert.equal(session.machine.cpu.snapshot().pc, 0x102);
  assert.equal(debug.beforeStep(), false);
  assert.equal(debug.step().outcome, "accepted");
  assert.equal(session.machine.cpu.snapshot().pc, 0x40);
  debug.step(); // RETI
  assert.equal(debug.beforeStep(), true);
  assert.equal(debug.stop?.location.address, 0x102);
});
test("restoring mid-sample replays the rest of a four-channel burst exactly, including both filters", async () => {
  const image = await verifyCartridge(soundCartridge()), route = guide(image.sha256);
  const storage = memoryStorage(), saves = () => gameBoyCheckpoints(() => storage);
  let session = createGameBoySession(image, route);
  const debug = createGameBoyDebugger(() => session, catalogue);
  while (session.frame < 1) session.step();
  session.step();
  const mid = session.snapshot();
  assert.equal(mid.machine.clock.ticks, 65_672);
  assert.deepEqual(mid.machine.sound.running, [1, 1, 1, 1]);
  assert.deepEqual(mid.machine.sound.length, [8, 10, 12, 5]);
  assert.deepEqual(mid.machine.sound.level, [9, 4, 0, 14]);
  assert.equal(mid.machine.sound.samples, 2);
  assert.deepEqual(mid.machine.sound.sum, [728, 32]);
  assert.ok(mid.machine.sound.charge.every(value => value !== 0));
  assert.equal(readGameBoyStorage(session.machine, 0xff26), 0xff);
  assert.equal(readGameBoyStorage(session.machine, 0xff37), 0x78);
  assert.equal(session.machine.memory.read(0xff37), 0xff);
  await saves().save("Mid sound", mid);

  function finish() {
    const left: number[] = [], right: number[] = [];
    const collect = (l: number, r: number) => { left.push(l); right.push(r); };
    debug.run({ kind: "frame", frame: 5 });
    while (!debug.beforeStep()) debug.step(collect);
    assert.equal(session.machine.clock.ticks, 346_560);
    assert.equal(session.machine.sound.read(22), 0x70);
    return { left, right, state: session.snapshot() };
  }
  const first = finish();
  for (const samples of [first.left, first.right]) {
    assert.equal(samples.length, 4389);
    assert.ok(samples.some(value => value < 0) && samples.some(value => value > 0));
    assert.ok(samples.slice(-50).every(value => value === 0));
  }
  assert.notDeepEqual(first.left, first.right);
  session = createGameBoySession(image, route, await saves().restore("Mid sound"));
  debug.reset();
  assert.deepEqual(finish(), first);
  session = createGameBoySession(image, route, mid);
  while (session.frame < 5) session.step(); // Muting playback leaves the circuit running.
  assert.deepEqual(session.snapshot(), first.state);
});

test("older Game Boy checkpoints gain a synchronized sound clock without concealing broken new saves", async () => {
  const image = await program(0x76), route = guide(image.sha256);
  const session = createGameBoySession(image, route);
  while (session.machine.clock.ticks < 1300) session.step();
  const { sound, ...machine } = session.snapshot().machine;
  const storage = memoryStorage();
  storage.setItem("dromaios:game-boy:checkpoint:1", JSON.stringify({ machine: { ...machine, cartridge: image.sha256 }, sequence: null }));
  const saved = await gameBoyCheckpoints(() => storage).restore("Previous checkpoint");
  const restored = createGameBoySession(image, route, saved);
  assert.equal(restored.machine.sound.snapshot().div_high, true);
  assert.equal(restored.machine.sound.snapshot().samples, sound.samples);
  assert.equal(restored.machine.clock.ticks, machine.clock.ticks);
  const bad = structuredClone(saved);
  Object.assign(bad.machine.sound, { samples: 0 });
  assert.throws(() => createGameBoySession(image, route, bad), /clocks disagree/);
  Reflect.deleteProperty(bad.machine, "sound");
  assert.throws(() => createGameBoySession(image, route, bad), /snapshot requires/);
});
