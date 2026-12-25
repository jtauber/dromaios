import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CpuSm83 } from "../../src/components/cpus/generated/sm83-cpu.js";
import { compileCpuChapter } from "../../src/components/cpus/semantics/literate/compile.js";
import { Ram } from "../../src/components/memory/ram.js";
import { createSm83GameBoy } from "../../src/machines/generated/sm83/game-boy.js";
import { gameBoyBank, gameBoyBreakpoints, gameBoyLocation } from "../../site/interactive/game-boy-banks.js";
import { createGameBoyDebugger, type GameBoyTarget } from "../../site/interactive/game-boy-debugger.js";
import { createGameBoySession, gameBoyCheckpoints, readGameBoyStorage, type GameBoyWalkthrough } from "../../site/interactive/game-boy-session.js";
import { createSerialHistory } from "../../site/interactive/game-boy-serial.js";
import { gameBoyFiles } from "../../site/interactive/game-boy-cartridge.js";
import { decodeZ80 } from "../../site/interactive/z80-disassembly.js";
import { z80Catalogue } from "../../site/z80-instruction-catalogue.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { bankedImage, mbc5Cartridge, program, sha256, soundCartridge, verifyCartridge } from "../machines/sm83/cartridge.js";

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

test("Color bank inspection and checkpoint replay leave the CPU breakpoint pending through video DMA", async () => {
  const bytes = new Uint8Array(0x8000);
  bytes[0x143] = 0xc0;
  const image = await verifyCartridge(bytes, "cgb");
  const route = guide("");
  let session = createGameBoySession(image, route);
  const { machine } = session;
  const { memory } = machine;
  memory.write(0xff40, 0);
  memory.write(0xff4f, 1);
  memory.write(0xff70, 5);
  for (let i = 0; i < 16; i++) memory.write(0xd000 + i, 0xa0 + i);
  assert.equal(readGameBoyStorage(machine, 0xf00f), 0xaf);
  assert.equal(readGameBoyStorage(machine, 0xff70)! & 7, 5);
  [0xd0, 0, 0, 0, 0].forEach((value, i) => memory.write(0xff51 + i, value));
  for (let i = 0; i < 4; i++) session.step();
  assert.equal(readGameBoyStorage(machine, 0x8007), 0xa7);
  assert.equal(readGameBoyStorage(machine, 0x8007, 0), 0);
  assert.equal(readGameBoyStorage(machine, 0x8008), 0);
  const storage = memoryStorage(), saves = gameBoyCheckpoints(() => storage);
  await saves.save("Transfer", session.snapshot());
  const debug = createGameBoyDebugger(() => session, catalogue);
  debug.setBreakpoints([{ address: 0x100, enabled: true }]);
  function finish() {
    debug.reset(); debug.run();
    for (let i = 0; i < 10 && !debug.beforeStep(); i++) debug.step();
    assert.equal(debug.stop?.kind, "breakpoint");
    assert.equal(readGameBoyStorage(session.machine, 0x800f), 0xaf);
    assert.equal(session.machine.cpu.snapshot().pc, 0x100);
    return session.snapshot();
  }
  const expected = finish();
  session = createGameBoySession(image, route, await saves.restore("Transfer"));
  assert.deepEqual(finish(), expected);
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

test("Game Boy breakpoints preserve bank qualifiers, reject invalid windows and retain older unqualified stops", () => {
  const { parseAddress, decode, formatAddress } = gameBoyBreakpoints;
  assert.deepEqual(parseAddress(" 3:456a "), { space: "03", address: 0x456a });
  assert.deepEqual(parseAddress("$4567"), { address: 0x4567 });
  assert.deepEqual(parseAddress("00f:afff"), { space: "0F", address: 0xafff });
  const point = { ...parseAddress("1ff:4567"), enabled: true };
  const ram = { ...parseAddress("0f:A000"), enabled: false };
  const any = { address: 0x4567, enabled: true };
  assert.equal(formatAddress(point), "1FF:4567");
  assert.equal(formatAddress(any), "$4567 · any bank");
  assert.deepEqual(decode(JSON.stringify([point, ram, any, point, { ...ram, space: "10" }, { ...point, address: 0x9000 }])),
    [point, ram, any]);
  for (const bad of ["00:8000", "FF:1234", "200:4000", "03:FF00", "10:afff", "AB:0", ":1000", "01:2000:0"]) {
    assert.throws(() => parseAddress(bad));
  }
});

test("a switch under the PC keeps the writer in bank 01 and breaks on the next visit to $4000 only in bank 02", async () => {
  const bytes = bankedImage(1);
  bytes.set([0xc3, 0, 0x40], 0x100);                       // JP $4000
  bytes.set([0x3e, 2, 0xea, 0, 0x20], 0x4000);            // LD A,2 · LD ($2000),A
  bytes.set([0xc3, 0, 0x40], 0x8005);                     // JP $4000 in the new bank
  bytes[0x8000] = 0x76;                                   // HALT
  const image = await verifyCartridge(bytes);
  let session = createGameBoySession(image, guide(""));
  const saved = session.snapshot();
  const debug = createGameBoyDebugger(() => session, catalogue);
  debug.setBreakpoints([{ address: 0x4000, space: "02", enabled: true }]);
  for (let replay = 0; replay < 2; replay++) {
    session = createGameBoySession(image, guide(""), saved);
    debug.reset();
    assert.equal(debug.switches.length, 0);
    debug.run();
    for (let i = 0; i < 4; i++) {
      assert.equal(debug.beforeStep(), false);
      debug.step();
    }
    assert.equal(debug.beforeStep(), true);
    assert.equal(gameBoyLocation(debug.stop!.location), "02:4000");
    assert.deepEqual(debug.recent.map(({ bank, address }) => [bank, address]), [["01", 0x4000], ["01", 0x4002], ["02", 0x4005]]);
    assert.deepEqual(debug.switches, [{
      frame: 0, pc: 0x4002, bank: "01", instruction: "LD ($2000),A", writes: [{ address: 0x2000, value: 2 }],
      before: { lower: 0, upper: 1 }, after: { lower: 0, upper: 2 },
    }]);
    debug.run();
    assert.equal(debug.beforeStep(), false);
    assert.equal(debug.step().after.halted, true);
  }
  session = createGameBoySession(image, guide(""), saved);
  debug.reset();
  debug.setBreakpoints([{ address: 0x4000, enabled: true }]);
  debug.run(); debug.step();
  assert.equal(debug.beforeStep(), true);
  assert.equal(gameBoyLocation(debug.stop!.location), "01:4000");
  debug.run();
  for (let i = 0; i < 3; i++) debug.step();
  assert.equal(debug.beforeStep(), true);
  assert.equal(gameBoyLocation(debug.stop!.location), "02:4000");
});

test("bank history groups both stores of LD (nn),SP and ignores unchanged mappings", async () => {
  const bytes = bankedImage(5);
  bytes.set([0x31, 2, 1, 0x08, 0xff, 0x3f, 0x08, 0xff, 0x3f, 0xea, 0, 0x60], 0x100);
  const session = createGameBoySession(await verifyCartridge(bytes), guide(""));
  const debug = createGameBoyDebugger(() => session, catalogue);
  debug.run();
  for (let step = 0; step < 4; step++) debug.step();
  assert.equal(debug.switches.length, 2);
  const [mode, pair] = debug.switches;
  assert.deepEqual(pair!.writes, [{ address: 0x3fff, value: 2 }, { address: 0x4000, value: 1 }]);
  assert.equal(pair!.after.upper, 0x22);
  assert.equal(mode!.bank, "00");
  assert.equal(mode!.after.lower, 0x20);
  assert.equal(gameBoyBank(session.machine.cartridge.banks, 0x100), "20");
});

test("banked RAM has its own execution breakpoints and a bounded switch history", async () => {
  const bytes = bankedImage(2, 3);
  bytes.set([0x3e, 1, 0xea, 0, 0x60, 0x3c, 0xea, 0, 0x40, 0xc3, 0x05, 0x01], 0x100);
  const image = await verifyCartridge(bytes);
  let session = createGameBoySession(image, guide(""));
  const debug = createGameBoyDebugger(() => session, catalogue);
  debug.run();
  for (let step = 0; step < 2 + 3 * 70; step++) debug.step();
  assert.equal(debug.switches.length, 64);
  assert.equal(debug.switches[0]!.after.ram, 3);
  assert.equal(gameBoyBank(session.machine.cartridge.banks, 0xa000), "03");
  assert.equal(gameBoyBank(session.machine.cartridge.banks, 0x8000), undefined);
  const { memory } = session.machine;
  memory.write(0, 10);
  memory.write(0xa000, 0x76);
  const saved = session.snapshot();
  session = createGameBoySession(image, guide(""), {
    ...saved, machine: { ...saved.machine, cpu: { ...saved.machine.cpu, pc: 0xa000 } },
  });
  debug.reset();
  debug.setBreakpoints([{ address: 0xa000, space: "02", enabled: true }]);
  debug.run();
  assert.equal(debug.beforeStep(), false);
  debug.setBreakpoints([{ address: 0xa000, space: "03", enabled: true }]);
  assert.equal(debug.beforeStep(), true);
  assert.equal(gameBoyLocation(debug.stop!.location), "03:A000");
});

test("MBC2 records the bank that wrote ROMB, skips the RAM gate and stops at the incoming bank", async () => {
  const bytes = bankedImage(1, 0, 6);
  const jump = [0xc3, 0, 0x40]; // JP $4000
  bytes.set(jump, 0x100);
  bytes.set([0x3e, 10, 0xea, 0, 0x20, 0x3e, 2, 0xea, 0, 1], 0x4000); // RAMG at $2000, ROMB at $0100
  bytes.set(jump, 0x800a);
  bytes.set([0x3e, 3, 0xea, 0, 0x21], 0x8000); // ROMB at $2100
  bytes.set(jump, 0xc005);
  const image = await verifyCartridge(bytes);
  let session = createGameBoySession(image, guide(""));
  const debug = createGameBoyDebugger(() => session, catalogue);
  debug.setBreakpoints([{ address: 0x4000, space: "03", enabled: true }]);
  const start = session.snapshot();
  function runToThirdBank() {
    debug.run();
    for (let i = 0; i < 12 && !debug.beforeStep(); i++) debug.step();
    assert.equal(gameBoyLocation(debug.stop!.location), "03:4000");
    assert.equal(session.machine.cartridge.ramEnabled, true);
    assert.deepEqual(debug.switches.map(s => [s.bank, s.pc, s.writes[0]!.address, s.after.upper]), [
      ["02", 0x4002, 0x2100, 3], ["01", 0x4007, 0x0100, 2],
    ]);
    assert.deepEqual(debug.recent.map(row => row.bank), ["02", "02", "03"]);
  }
  runToThirdBank();
  session = createGameBoySession(image, guide(""), start);
  debug.reset();
  runToThirdBank();
});

test("MBC5 breakpoints distinguish 00, 100 and 1FF at the same PC and history retains the writer", async () => {
  const session = createGameBoySession(await verifyCartridge(mbc5Cartridge()), guide(""));
  const debug = createGameBoyDebugger(() => session, catalogue);
  const points = ["100:4000", "1FF:4000", "0F:A000"].map(text => ({
    ...gameBoyBreakpoints.parseAddress(text), enabled: true,
  }));
  debug.setBreakpoints(gameBoyBreakpoints.decode(JSON.stringify(points)));
  function runTo(location: string) {
    debug.run();
    for (let i = 0; i < 10 && !debug.beforeStep(); i++) debug.step();
    assert.equal(gameBoyLocation(debug.stop!.location), location);
  }
  runTo("100:4000");
  assert.equal(session.machine.clock.ticks, 96);
  runTo("1FF:4000");
  assert.equal(session.machine.clock.ticks, 136);
  assert.deepEqual(debug.switches.map(s => [s.bank, s.pc, s.writes[0]!.address, s.after.upper]), [
    ["100", 0x4002, 0x2000, 0x1ff], ["00", 0x4002, 0x3000, 0x100], ["01", 0x4002, 0x2000, 0],
  ]);
  assert.deepEqual(debug.recent.map(row => row.bank), ["100", "100", "1FF"]);
  runTo("0F:A000");
  assert.equal(session.machine.memory.read(0xa000), 0x76);
  assert.equal(session.machine.cartridge.batteryBytes()[0x1e000], 0x76);
});

test("Next bit resumes a paired checkpoint at the same pin sample, with both joypads released", async () => {
  const image = await program(0x76), route = guide("");
  let session = createGameBoySession(image, route, undefined, image);
  const debug = createGameBoyDebugger(() => session, catalogue);
  const { machine, peer } = session;
  assert.ok(peer);
  machine.memory.write(0xff01, 0xa5);
  peer.memory.write(0xff01, 0x3c);
  peer.memory.write(0xff02, 0x80);
  machine.memory.write(0xff02, 0x81);
  while (machine.clock.ticks < 1900) session.step();
  assert.equal(machine.chip.snapshot().half_bit, false);
  assert.equal(machine.memory.read(0xff01), 0x53);
  assert.equal(peer.memory.read(0xff01), 0xca);
  while (machine.clock.ticks < 2100) session.step();
  assert.equal(machine.chip.snapshot().half_bit, true);
  session.hold("p1", "Left");
  session.hold("p2", "Right", 2);
  assert.equal(machine.chip.snapshot().keys, 2);
  assert.equal(peer.chip.snapshot().keys, 1);
  const storage = memoryStorage(), saves = () => gameBoyCheckpoints(() => storage);
  await saves().save("Four bits", session.snapshot());
  session.release();
  function nextBit() {
    debug.run({ kind: "bit" });
    for (let i = 0; i < 128 && !debug.beforeStep(); i++) debug.step();
    assert.equal(debug.stop?.kind, "event");
    assert.deepEqual(session.lastShift, { clock: 2356, driver: 1, first: 0, second: 1 });
    assert.equal(session.machine.memory.read(0xff01), 0xa7);
    assert.equal(session.peer!.memory.read(0xff01), 0x94);
    return session.snapshot();
  }
  const after = nextBit();
  const saved = await saves().restore("Four bits");
  session = createGameBoySession(image, route, saved);
  debug.reset();
  assert.equal(session.machine.chip.snapshot().keys, 0);
  assert.equal(session.peer!.chip.snapshot().keys, 0);
  assert.deepEqual(nextBit(), after);

  const corrupt = structuredClone(saved);
  Object.assign(corrupt.peer!.clock, { ticks: corrupt.peer!.clock.ticks + 64 });
  assert.throws(() => createGameBoySession(image, route, corrupt), /link clocks disagree/);
  const mismatched = structuredClone(saved);
  // Four clocks apart, but on opposite sides of the transition at 2100.
  Object.assign(mismatched.peer!.clock, { ticks: 2096 });
  Object.assign(mismatched.peer!.sound, { samples: 12 });
  assert.throws(() => createGameBoySession(image, route, mismatched), /link clocks disagree/);
  const invalid = structuredClone(saved);
  Object.assign(invalid.peer!.chip, { shifted: 8 });
  assert.throws(() => createGameBoySession(image, route, invalid), /Invalid dmg/);
});

test("version 3 Game Boy checkpoints gain an idle port and keep the original single console", async () => {
  const image = await program(0x76), route = guide("");
  const storage = memoryStorage();
  const { machine } = createGameBoySession(image, route).snapshot();
  for (const field of ["sb", "sc", "shifted", "half_bit", "div_reset", "serial_fall"]) Reflect.deleteProperty(machine.chip, field);
  storage.setItem("dromaios:game-boy:checkpoint:1", JSON.stringify({ version: 3, machine, sequence: null }));
  const saved = await gameBoyCheckpoints(() => storage).restore("Previous checkpoint");
  const restored = createGameBoySession(image, route, saved);
  assert.equal(restored.peer, undefined);
  assert.equal(restored.machine.memory.read(0xff02), 0x7e);
  Reflect.deleteProperty(saved.machine.chip, "sb");
  assert.throws(() => createGameBoySession(image, route, saved));
});
test("independent images restore in their own slots, including the first four bits of a byte", async () => {
  const first = await program(0x76), second = await program(0x18, 0xfe);
  const route = guide(first.sha256);
  const session = createGameBoySession(first, route, undefined, second);
  assert.equal(session.supported, false);
  assert.equal(session.machine.memory.read(0x100), 0x76);
  assert.equal(session.peer!.memory.read(0x100), 0x18);
  session.machine.memory.write(0xff01, 0x91);
  session.machine.memory.write(0xff02, 0x80);
  session.peer!.memory.write(0xff01, 0x50);
  session.peer!.memory.write(0xff02, 0x81);
  while (session.machine.clock.ticks < 1900) session.step();
  const saved = session.snapshot();
  assert.deepEqual(saved.serial, [{ clock: 1844, driver: 2, first: 9, second: 5, bits: 4 }]);
  assert.throws(() => createGameBoySession(first, route, saved, first), /player two cartridge/);
  assert.throws(() => createGameBoySession(second, route, saved, first), /same cartridge/);
  const corrupt = structuredClone(saved);
  Object.assign(corrupt.serial[0]!, { first: 16 });
  assert.throws(() => createGameBoySession(first, route, corrupt, second), /serial history/);
  const restored = createGameBoySession(first, route, saved, second);
  const debug = createGameBoyDebugger(() => restored, catalogue);
  debug.run({ kind: "byte" });
  for (let i = 0; i < 520 && !debug.beforeStep(); i++) debug.step();
  assert.equal(debug.stop?.kind, "event");
  assert.match(debug.stop!.detail!, /P2 clock · P1 sent \$91 · P2 sent \$50/);
  assert.deepEqual(restored.serial, [{ clock: 3892, driver: 2, first: 0x91, second: 0x50, bits: 8 }]);
  assert.equal(restored.machine.memory.read(0xff01), 0x50);
  assert.equal(restored.peer!.memory.read(0xff01), 0x91);
  assert.equal(saved.serial[0]!.bits, 4);
});

test("a version 5 link keeps both original serial clocks, the partial byte and its history", async () => {
  const image = await program(0x76), route = guide("");
  const session = createGameBoySession(image, route, undefined, image);
  session.machine.memory.write(0xff02, 0x81);
  session.peer!.memory.write(0xff02, 0x80);
  while (session.machine.clock.ticks < 1900) session.step();
  const old = session.snapshot();
  for (const board of [old.machine, old.peer!]) Reflect.deleteProperty(board.chip, "color_serial");
  const storage = memoryStorage();
  storage.setItem("dromaios:game-boy:checkpoint:1", JSON.stringify({ ...old, version: 5 }));
  const saved = await gameBoyCheckpoints(() => storage).restore("Previous checkpoint");
  const restored = createGameBoySession(image, route, saved);
  assert.equal(restored.machine.chip.serialBits(), 4);
  assert.equal(restored.peer!.chip.serialBits(), 4);
  assert.deepEqual(restored.snapshot(), session.snapshot());
  Object.assign(saved.peer!.chip, { color_serial: true });
  assert.throws(() => createGameBoySession(image, route, saved), /Color serial clock/);
});

test("a version 4 link checkpoint resumes a byte without inventing its missing history", async () => {
  const image = await program(0x76), route = guide("");
  const session = createGameBoySession(image, route, undefined, image);
  session.machine.memory.write(0xff02, 0x81);
  while (session.machine.clock.ticks < 1900) session.step();
  const { machine, peer, sequence } = session.snapshot();
  const storage = memoryStorage();
  storage.setItem("dromaios:game-boy:checkpoint:1", JSON.stringify({ version: 4, machine, peer, sequence }));
  const saved = await gameBoyCheckpoints(() => storage).restore("Previous checkpoint");
  const restored = createGameBoySession(image, route, saved);
  assert.equal(restored.machine.chip.serialBits(), 4);
  const debug = createGameBoyDebugger(() => restored, catalogue);
  debug.run({ kind: "byte" });
  for (let i = 0; i < 520 && !debug.beforeStep(); i++) debug.step();
  assert.match(debug.stop!.detail!, /earlier bits unavailable/);
  assert.equal(restored.machine.memory.read(0xff01), 0xff);
  assert.deepEqual(restored.serial, []);
});

test("the trade guide releases both joypads at each stop and restores an interrupted one-sided press", async () => {
  const image = await program(0x76);
  const route: GameBoyWalkthrough = { ...guide(""), trade: {
    digest: image.sha256,
    party: { ram: 0xd163, save: 0x2f2c, size: 404, species: 8, level: 41, trainer: 20 },
    inputs: [
      { frame: 1, first: "A", second: null }, { frame: 3, first: null, second: null },
      { frame: 4, first: "Right", second: "Left" }, { frame: 5, first: null, second: null },
    ],
    stops: [{ frame: 4, label: "Counter", note: "" }, { frame: 6, label: "Exchange", note: "" }],
  } };
  let session = createGameBoySession(image, route, undefined, image);
  const keys = () => [session.machine.chip.snapshot().keys, session.peer!.chip.snapshot().keys];
  session.schedule("trade");
  while (session.frame < 1) session.step();
  session = createGameBoySession(image, route, session.snapshot(), image);
  assert.deepEqual(keys(), [16, 0]);
  while (session.sequence) session.step();
  assert.equal(session.frame, 4);
  assert.deepEqual(keys(), [0, 0]);
  session.schedule("trade");
  assert.deepEqual(keys(), [1, 2]);
  while (session.sequence) session.step();
  assert.equal(session.frame, 6);
  assert.deepEqual(keys(), [0, 0]);
  assert.equal(session.nextTradeStop, undefined);
});
test("replacing or forgetting the remembered P2 cartridge leaves P1 alone", async () => {
  const store = memoryStorage();
  const slot = (player: 1 | 2) => gameBoyFiles(() => store, player);
  for (const player of [1, 2] as const) {
    const bytes = new Uint8Array(32768);
    bytes[0x100] = player;
    const file = { name: "same-name.gb", size: bytes.length, arrayBuffer: async () => bytes.buffer };
    slot(player).remember((await slot(player).prepare(file)).stored);
  }
  assert.equal((await slot(2).restore())!.image.rom.read(0x100), 2);
  slot(2).forget();
  assert.equal(await slot(2).restore(), undefined);
  assert.equal((await slot(1).restore())!.image.rom.read(0x100), 1);
});

test("restarting the clock keeps an interrupted byte separate and serial history is bounded", () => {
  const history = createSerialHistory([], 0);
  let clock = 0;
  function pulse(bits: number) {
    clock += 512;
    history.capture({ clock, driver: 1, first: 1, second: 0 }, bits % 8);
  }
  pulse(1);
  pulse(2);
  for (let i = 1; i <= 8; i++) pulse(i);
  assert.deepEqual(history.bytes.map(r => [r.first, r.bits]), [[255, 8], [3, 2]]);
  for (let i = 1; i <= 1024 * 8; i++) pulse(i);
  assert.equal(history.bytes.length, 1024);
  assert.equal(history.bytes.at(-1)!.clock, 18 * 512);
});
