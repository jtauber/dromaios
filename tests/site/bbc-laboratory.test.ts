import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { families } from "../../src/components/cpus/semantics/generated/6502.js";
import { renderMode7 } from "../../src/machines/6502/bbc-micro/display.js";
import { instructionCatalogue6502 } from "../../site/6502-instruction-catalogue.js";
import { preview6502 } from "../../site/interactive/6502-instruction-preview.js";
import { dfsCatalogue } from "../../site/interactive/bbc-disc.js";
import { bbcBreakpoints, createBbcDebugger, inspectBbc, previewBbc, type BbcTarget } from "../../site/interactive/bbc-debugger.js";
import { bbcCheckpoints, bbcChord, bbcText, createBbcSession } from "../../site/interactive/bbc-session.js";
import { bbcFirmware } from "../../site/interactive/bbc-media.js";
import { memoryStorage } from "../helpers/browser-storage.js";

const catalogue = instructionCatalogue6502(Object.values(families).flat());
const empty = { os: null, basic: null, dfs: null };

function program(...bytes: number[]) {
  const snapshot = createBbcSession(empty).snapshot();
  const board = { ...snapshot.board, cpu: { ...snapshot.board.cpu, pc: 0x200 } };
  const session = createBbcSession(empty, {}, { ...snapshot, board });
  bytes.forEach((value, i) => session.machine.ram.write(0x200 + i, value));
  return { session, debug: createBbcDebugger(() => session, catalogue) };
}

test("BBC keyboard chords, pending release and cassette position survive the same named checkpoint", async () => {
  assert.deepEqual(bbcText('p*"\r\n'), [["P"], ["SHIFT", "COLON_STAR"], ["SHIFT", "K2"], ["RETURN"]]);
  assert.throws(() => bbcText("π"));
  const { session } = program(0x4c, 0x00, 0x02);
  session.mount("test.uef", Uint8Array.of(85, 69, 70, 32, 70, 105, 108, 101, 33, 0, 10, 0,
    16, 1, 2, 0, 0, 0, 200, 0, 0, 1, 1, 0, 0, 0, 42));
  session.machine.serial.write(8, 0x85);
  session.tape.write(8, 0x85, false);
  session.keyboard.send(bbcText("P*"));
  session.step();
  assert.equal(session.machine.board.column(7), 8);
  assert.equal(session.keyboard.snapshot().remainingClocks, 139_997);
  const storage = memoryStorage();
  await bbcCheckpoints(() => storage).save("Key down", session.snapshot("Scan P"));
  const saved = await bbcCheckpoints(() => storage).restore("Key down");
  assert.equal(saved.stop, "Scan P");
  assert.throws(() => createBbcSession(empty, {}, { ...saved, keyboard: { ...saved.keyboard, pressed: false } }));
  const replay = createBbcSession(empty, {}, saved);
  for (const host of [session, replay]) {
    while (host.bbc.ticks < 140_004) host.step();
    assert.equal(host.machine.board.column(7), 0);
    assert.equal(host.keyboard.snapshot().remainingClocks, 119_997);
    while (host.bbc.ticks < 260_007) host.step();
    assert.deepEqual(host.keyboard.held, ["SHIFT", "COLON_STAR"]);
    assert.equal(host.tape.inspect().mode, "play");
    assert.equal(host.tapeName, "test.uef");
  }
  assert.deepEqual(replay.snapshot(), session.snapshot());
});

test("Inspecting a BBC data register leaves both interrupts pending until the guest reads it", () => {
  const { session, debug } = program(0xad, 0x09, 0xfe, 0xad, 0x41, 0xfe);
  const { serial, system, cpu } = session.machine;
  serial.write(0, 0xd5);
  serial.receive(0xf1);
  system.write(14, 0x82);
  system.ca1Input(true); system.ca1Input(false);
  const before = session.snapshot();
  assert.ok(serial.irq() && system.irq());
  for (let i = 0; i < 65536; i++) inspectBbc(session.machine, i);
  assert.equal(inspectBbc(session.machine, 0xfe0f), 0xf1);
  assert.equal(inspectBbc(session.machine, 0xfe10), undefined);
  const preview = preview6502(cpu.snapshot(), address => previewBbc(session.machine, address), catalogue, 0x8000);
  assert.equal(preview.blocked, 0xfe09);
  assert.deepEqual(session.snapshot(), before);

  debug.setReads([0x200, 0x201, 0xfe09, 0xfe41]);
  debug.start(); debug.step();
  assert.equal(debug.beforeStep(), true);
  assert.match(debug.stop!.detail!, /\$0200 read \$F1 at \$FE09/);
  assert.equal(debug.cpu.a, 0xf1);
  assert.ok(!serial.irq() && system.irq());
  debug.start(); debug.step();
  assert.equal(system.irq(), false);
  assert.equal(debug.lastTransfer?.address, 0xfe41);
});

test("BBC breakpoints use physical sockets across ROMSEL aliases, watches observe I/O and RAM writes", () => {
  const { debug } = program(0xa9, 0x0d, 0x8d, 0x30, 0xfe, 0x85, 0x80, 0x4c, 0x00, 0x80);
  const point = bbcBreakpoints.parseAddress("dfs:8000");
  assert.deepEqual(point, { space: "DFS", address: 0x8000 });
  assert.throws(() => bbcBreakpoints.parseAddress("BASIC:C000"));
  assert.deepEqual(bbcBreakpoints.decode('[{"address":32768,"space":"wrong","enabled":true}]'), []);
  debug.setBreakpoints([{ ...point, space: "BASIC", enabled: true }]);
  debug.setWrites([0xfe30, 0x80]);
  debug.start(); debug.step(); debug.step();
  assert.equal(debug.socket, 1);
  assert.match(debug.stop!.detail!, /wrote \$0D at \$FE30/);
  debug.start(); debug.step();
  assert.match(debug.stop!.detail!, /wrote \$0D at \$0080/);
  debug.start(); debug.step();
  assert.equal(debug.beforeStep(), false);
  debug.setBreakpoints([{ ...point, enabled: true }]);
  assert.equal(debug.beforeStep(), true);
  assert.equal(debug.stop?.kind, "breakpoint");
  debug.start();
  assert.equal(debug.beforeStep(), false);
});

test("BBC watches distinguish JSR's interleaved stack writes from the last operand fetch", () => {
  const { debug } = program(0x20, 0x10, 0x02);
  debug.setReads([0x202]);
  debug.setWrites([0x1fd]);
  debug.start(); debug.step();
  assert.match(debug.stop!.detail!, /\$0200 wrote \$02 at \$01FD/);
  const again = program(0x20, 0x10, 0x02).debug;
  again.setReads([0x202]);
  again.start(); again.step();
  assert.equal(again.beforeStep(), false);
});

test("An IRQ preempts the next opcode without triggering its execution breakpoint", () => {
  const { debug, session } = program(0x58, 0x8d, 0x61, 0xfe, 0xea);
  const { user } = session.machine;
  user.write(14, 0x82);
  user.ca1Input(true); user.ca1Input(false);
  debug.setBreakpoints([{ address: 0x204, enabled: true }]);
  debug.start(); debug.step(); debug.step();
  assert.equal(debug.cpu.pendingInterrupt, "irq");
  assert.equal(debug.beforeStep(), false);
  assert.equal(debug.step().record.outcome, "accepted");
  assert.equal(debug.canStepOut, true);
});

test("Step over and Step out agree on the 6502 return address and elapsed clocks", () => {
  const run = (over: boolean) => {
    const { session, debug } = program(0x20, 0x06, 0x02, 0xea, 0xea, 0xea, 0xe8, 0x60);
    if (over) debug.over();
    else debug.start();
    debug.step();
    assert.equal(debug.cpu.pc, 0x206);
    assert.ok(debug.canStepOut);
    if (!over) debug.out();
    debug.step(); debug.step();
    assert.ok(debug.beforeStep());
    assert.equal(debug.stop?.kind, over ? "over" : "out");
    assert.equal(debug.cpu.pc, 0x203);
    assert.equal(debug.cpu.x, 1);
    assert.equal(session.bbc.ticks, 14);
    return session.snapshot();
  };
  assert.deepEqual(run(true), run(false));
});

const media = process.env.BBC_MICRO_MEDIA;
async function loadFiles() {
  const storage = memoryStorage();
  const fontHash = "788c559e1b819770541762ee1a790cfe8c41d1ca10648fa600dbb8d46bc3d478";
  const firmware = () => bbcFirmware(() => storage, fontHash);
  const files = ["os.rom", "saa5050.bin", "DFS-1.2.rom", "BASIC.ROM"]
    .map(name => new File([Uint8Array.from(readFileSync(join(media!, name)))], name));
  const first = firmware();
  await assert.rejects(first.load([files[0]!, new File([new Uint8Array(16384)], "BASIC.ROM")]));
  assert.equal(first.missing.length, 4);
  assert.ok(await first.load(files));
  const restored = firmware();
  assert.ok(await restored.restore() && restored.ready);
  return { roms: await restored.roms(), font: restored.font! };
}

test("BBC BASIC in the lab scans P and writes 42, then repeats from the keypress after a reload", { skip: !media }, async () => {
  const { roms, font } = await loadFiles();
  let session = createBbcSession(roms);
  const debug = createBbcDebugger(() => session, catalogue);
  function run(limit: number) {
    while (!debug.beforeStep() && session.bbc.ticks < limit) debug.step();
    assert.equal(debug.stop?.kind, "event");
  }
  debug.start({ label: "Prompt", tick: 4_000_000 }); run(4_000_100);
  assert.equal(createHash("sha256").update(Uint8Array.from(session.snapshot().board.ram)).digest("hex"),
    "4221d4ccc2dd8d91f45f8b80907421f1a024520143454520561eef9518573b0e");
  session.keyboard.send(bbcText("PRINT 6*7\n"));
  debug.start({ label: "Scan P", kind: "read", pc: 0xf10b, address: 0xfe4f, value: 0xb7, note: "", bank: null, earliest: 0 });
  run(4_010_000);
  assert.equal(session.bbc.ticks, 4_000_623);
  const storage = memoryStorage();
  await bbcCheckpoints(() => storage).save("P", session.snapshot());
  function answer() {
    debug.start({ label: "Write 42", kind: "write", pc: 0xcfe6, address: 0x7d49, value: 0x32, note: "", bank: null, earliest: 0 });
    run(8_000_000);
    assert.match(renderMode7(session.machine, font).text[8]!, /^ {8}42/);
    return session.snapshot();
  }
  const expected = answer();
  session = createBbcSession(roms, {}, await bbcCheckpoints(() => storage).restore("P"));
  debug.reset();
  assert.deepEqual(answer(), expected);
});

test("BBC lab checkpoints replay a tone, a cassette frame and a received token after a cold boot", { skip: !media }, async () => {
  const { roms, font } = await loadFiles(), storage = memoryStorage();
  const saves = () => bbcCheckpoints(() => storage);
  const samples: number[] = [];
  const audio = { sample: (value: number) => samples.push(value) };
  let lab = createBbcSession(roms, audio);
  const debug = createBbcDebugger(() => lab, catalogue);
  function until(tick: number, label: string) {
    debug.start({ label, tick });
    while (!debug.beforeStep()) debug.step();
    assert.equal(debug.stop?.detail, label);
  }
  async function replay(name: string, tick: number) {
    await saves().save(name, lab.snapshot());
    samples.length = 0;
    until(tick, "End");
    const expected = lab.snapshot(), audioAfter = samples.slice();
    lab = createBbcSession(roms, name === "Tone" ? audio : {}, await saves().restore(name));
    debug.reset(); samples.length = 0;
    until(tick, "End");
    assert.deepEqual(lab.snapshot(), expected);
    assert.deepEqual(samples, audioAfter);
  }
  until(4_000_000, "Prompt");
  await saves().save("Prompt", lab.snapshot());
  lab.keyboard.send(bbcText("SOUND 1,-10,101,10\n"));
  until(9_200_000, "Mid-tone");
  assert.equal(lab.machine.sound.period(2), 234);
  await replay("Tone", 12_740_000);
  assert.equal(samples.length, 84_960);
  assert.ok(samples.some(value => value > 0) && samples.some(value => value < 0));
  assert.equal(samples.at(-1), 0);

  lab = createBbcSession(roms, {}, await saves().restore("Prompt"));
  debug.reset();
  lab.keyboard.send(bbcText('*TAPE\n10 PRINT 6*7\nSAVE "ANSWER"\n'));
  until(14_080_000, "Recording prompt");
  assert.ok(renderMode7(lab.machine, font).text.includes("RECORD then RETURN".padEnd(40)));
  lab.record(); lab.keyboard.send(bbcText("\n"));
  until(25_400_000, "Sending");
  const recording = lab.tape.snapshot();
  assert.ok(recording.mode === "record" && recording.start !== null && recording.frames.length > 10);
  await replay("Sending", 38_720_000);
  const image = lab.tape.exportUef();
  assert.equal(createHash("sha256").update(image).digest("hex"), "2ce9065c3192a452401200044c98257204cfb3c9fcd8dbb23df9be18b67fbacb");

  lab = createBbcSession(roms); debug.reset();
  lab.mount("ANSWER.uef", image);
  until(4_000_000, "Boot");
  lab.keyboard.send(bbcText('*TAPE\nLOAD "ANSWER"\n'));
  until(19_700_000, "Receiving");
  const playing = lab.tape.snapshot();
  assert.ok(playing.mode === "play" && playing.chunk === 1 && playing.cell > 270 && playing.remaining > 0);
  await replay("Receiving", 27_200_000);
  assert.deepEqual(lab.bbc.snapshot().ram.slice(0x1900, 0x190c), Array.from(image.slice(53, 65)));
  lab.keyboard.send(bbcText("RUN\n"));
  until(30_040_000, "Result");
  assert.ok(renderMode7(lab.machine, font).text.some(row => row.trim() === "42"));
});

test("The DFS inspector decodes the split title, locked name and high sector and length bits", () => {
  const image = new Uint8Array(512);
  image.set(Buffer.from("AN ACORNFILE   T"));
  image[15] = 0xd4;
  image.set(Buffer.from(" SSD"), 256);
  image.set([8, 0x33, 0x20, 0x00, 0x12, 0x03, 0x12, 0x34, 0x02, 0x11, 0x0b], 0x105);
  assert.deepEqual(dfsCatalogue(image), {
    title: "AN ACORN SSD", option: 3,
    files: [{ name: "T.FILE", locked: true, start: 267, length: 0x10234, load: 0x1200, track: 26, sector: 7 }],
  });
  image[0x10e] = 0x33;
  assert.equal(dfsCatalogue(image), undefined);
  image[0x105] = 7;
  assert.equal(dfsCatalogue(image), undefined);
});

test("Inspecting 8271 mirrors leaves the byte for the CPU and a checkpoint retains its own disc", () => {
  const { session } = program(0xea);
  const bytes = Buffer.alloc(512, 0x44);
  session.insertDisc("test.ssd", bytes);
  bytes[0] = 0;
  const { fdc } = session.machine;
  fdc.write(0, 0x3a); fdc.write(1, 0x23); fdc.write(1, 0x48);
  session.bbc.drive.sync(0);
  fdc.pins(true, false, true, false);
  fdc.write(0, 0x53);
  for (const byte of [0, 0, 0x21]) fdc.write(1, byte);
  fdc.header(0); fdc.receive(0x44);
  const before = fdc.snapshot();
  for (let base = 0xfe80; base < 0xfea0; base += 8) {
    assert.equal(inspectBbc(session.machine, base), 0x8c);
    assert.equal(inspectBbc(session.machine, base + 4), 0x44);
    assert.equal(previewBbc(session.machine, base + 4), undefined);
  }
  assert.deepEqual(fdc.snapshot(), before);
  assert.equal(fdc.read(4), 0x44);
  fdc.write(2, 1);
  session.bbc.drive.sync(0);
  const saved = session.snapshot();
  session.ejectDisc();
  const restored = createBbcSession(empty, {}, saved);
  assert.equal(restored.discName, "test.ssd");
  assert.equal(restored.bbc.drive.image()[0], 0x44);
  assert.throws(() => createBbcSession(empty, {}, { ...saved, discName: "" }));
});

test("Pre-8271 lab checkpoints reopen with an empty drive and the original keyboard queue", async () => {
  const lab = createBbcSession(empty);
  lab.keyboard.send(bbcText("42"));
  const { board, discName, ...session } = lab.snapshot();
  const { fdc, drive, bitmap, board: io, ...hardware } = board;
  const old = { ...session, board: { ...hardware, board: { ...io, command: false, parameters: 0 } } };
  const storage = memoryStorage(), saves = bbcCheckpoints(() => storage);
  await saves.save("Earlier", old as unknown as ReturnType<typeof lab.snapshot>);
  const restored = createBbcSession(empty, {}, await saves.restore("Earlier"));
  assert.deepEqual(restored.snapshot(), lab.snapshot());
});

test("DFS lists Elite and restores a half-read sector before fetching the docked program", {
  skip: !media || !existsSync(join(media, "elite.ssd")),
}, async () => {
  const { roms, font } = await loadFiles(), storage = memoryStorage();
  const image = readFileSync(join(media!, "elite.ssd"));
  let lab = createBbcSession(roms);
  const debug = createBbcDebugger(() => lab, catalogue);
  function runTo(target: BbcTarget) {
    debug.start(target);
    while (!debug.beforeStep()) debug.step();
    assert.equal(debug.stop?.kind, "event", debug.stop?.detail);
  }
  const write = (label: string, pc: number, address: number, value: number) =>
    runTo({ label, kind: "write", pc, address, value, bank: null, earliest: 0, note: "" });
  lab.insertDisc("elite.ssd", image);
  runTo({ label: "Prompt", tick: 4_000_000 });
  lab.keyboard.send(bbcText("*CAT\n"));
  // DFS marks entries in its RAM copy as it lists them. Compare before the first mark.
  write("Directory in RAM", 0x0d1b, 0x0fff, 0);
  assert.deepEqual(lab.bbc.snapshot().ram.slice(0xe00, 0x1000), Array.from(image.subarray(0, 512)));
  write("Catalogue listed", 0xcfe6, 0x7c38, 0x3e);
  assert.equal(lab.catalogue?.files.length, 26);
  assert.ok(renderMode7(lab.machine, font).text.some(line => line.includes("Option 3 (EXEC)")));
  assert.equal(lab.bbc.ticks, 7_455_678);

  lab = createBbcSession(roms);
  debug.reset();
  lab.insertDisc("elite.ssd", image);
  lab.keyboard.send([["SHIFT"]]);
  write("Half a sector", 0x0d1b, 0x0e7f, 0xc4);
  assert.equal(lab.bbc.ticks, 2_263_020);
  assert.equal(lab.machine.fdc.snapshot().count, 128);
  assert.throws(() => lab.ejectDisc(), /transfer/);
  await bbcCheckpoints(() => storage).save("Half", lab.snapshot("Half a sector"));
  function enter() {
    runTo({ label: "Enter docked code", kind: "execute", pc: 0x11e6, address: 0x11e6, value: 0x4c,
      bank: null, earliest: 0, note: "" });
    assert.equal(lab.bbc.ticks, 19_189_400);
    const saved = lab.snapshot();
    assert.deepEqual(saved.board.ram.slice(0x11e3, 0x11e3 + 19_997), Array.from(image.subarray(0x10b00, 0x10b00 + 19_997)));
    debug.step();
    assert.equal(debug.cpu.pc, 0x11fb);
    return saved;
  }
  const expected = enter();
  lab.ejectDisc();
  lab = createBbcSession(roms, {}, await bbcCheckpoints(() => storage).restore("Half"));
  debug.reset();
  assert.equal(lab.discName, "elite.ssd");
  assert.deepEqual(enter(), expected);
});

test("BBC held keys share switches, release independently and stay out of timed checkpoint input", () => {
  const { session } = program(0x4c, 0x00, 0x02);
  const { keyboard, machine } = session;
  assert.deepEqual(bbcChord("F10"), ["F0"]);
  keyboard.holdFor(["A"], 10);
  keyboard.holds.down("keyboard", ["A"]);
  keyboard.holds.down(1, ["A", "SPACE"]);
  keyboard.holds.down(2, ["COMMA"]);
  session.step();
  assert.equal(machine.board.column(1), 0x10);
  assert.equal(machine.board.column(2), 0x40);
  assert.equal(machine.board.column(6), 0x40);
  const saved = session.snapshot();
  assert.equal(saved.keyboard.remainingClocks, 7);
  const replay = createBbcSession(empty, {}, saved);
  assert.deepEqual(replay.keyboard.held, ["A"]);
  assert.deepEqual(replay.keyboard.holds.keys, []);
  assert.equal(replay.machine.board.column(2), 0);
  assert.equal(replay.machine.board.column(6), 0);
  assert.throws(() => replay.keyboard.holdFor(["X"], 100));
  keyboard.holds.up(1);
  assert.equal(machine.board.column(2), 0);
  for (let i = 0; i < 3; i++) { session.step(); replay.step(); }
  assert.equal(machine.board.column(1), 0x10);
  assert.equal(replay.machine.board.column(1), 0);
  keyboard.holds.clear();
  assert.ok(machine.board.snapshot().keys.every(value => !value));
  assert.throws(() => keyboard.holdFor(["A"], 2_000_001));
  assert.throws(() => createBbcSession(empty, {}, { ...saved, keyboard: { ...saved.keyboard, remainingClocks: 0 } }));
});

test("Elite launches from Lave and replays the split field and remaining laser audio after a reload", {
  skip: !media || !existsSync(join(media, "elite.ssd")),
}, async () => {
  const { roms } = await loadFiles(), storage = memoryStorage();
  const saves = () => bbcCheckpoints(() => storage);
  const samples: number[] = [], sound: [number, number][] = [];
  const audio = { sample: (value: number) => samples.push(value),
    write: (tick: number, byte: number) => sound.push([tick, byte]) };
  let lab = createBbcSession(roms);
  const debug = createBbcDebugger(() => lab, catalogue);
  function run(target: BbcTarget) {
    debug.start(target);
    while (!debug.beforeStep()) debug.step();
    assert.equal(debug.stop?.kind, "event", debug.stop?.detail);
  }
  const until = (tick: number) => run({ label: String(tick), tick });
  const access = (pc: number, address: number, value: number, kind: "write" | "read" = "write") =>
    run({ label: "Access", pc, address, value, kind, bank: null, earliest: 0, note: "" });
  const dot = () => lab.bbc.bitmap.frame()!.pixels[191 * 512 + 64];
  const image = readFileSync(join(media!, "elite.ssd"));
  lab.insertDisc("elite.ssd", image);
  lab.keyboard.send([["SHIFT"]]);
  until(26_000_000);
  assert.equal(debug.cpu.pc, 0x470f);
  lab.keyboard.holdFor(["N"], 26_400_000 - lab.bbc.ticks);
  until(30_400_000);
  assert.equal(lab.machine.ram.read(0x8e), 255);
  lab.keyboard.holdFor(["F0"], 30_800_000 - lab.bbc.ticks);
  run({ label: "Launch", kind: "execute", pc: 0x11e3, address: 0x11e3, value: 0x4c,
    bank: null, earliest: 30_800_000, note: "" });
  assert.equal(lab.bbc.ticks, 39_173_186);
  assert.deepEqual(lab.machine.snapshot().ram.slice(0x11e3, 0x11e3 + 17_437), Array.from(image.subarray(0xc600, 0xc600 + 17_437)));
  until(46_800_000);
  assert.equal(debug.cpu.pc, 0x1782);
  assert.equal(lab.machine.ram.read(0x8e), 0);
  const flight = lab.snapshot("Flight");
  until(47_058_000);
  assert.equal(dot(), 0);

  lab = createBbcSession(roms, audio, flight);
  debug.reset();
  lab.keyboard.holdFor(["A"], 47_400_000 - lab.bbc.ticks);
  access(0x112f, 0xfe20, 8);
  access(0x1159, 0xfe20, 4);
  assert.equal(lab.bbc.ticks, 46_847_533);
  access(0x4447, 0xfe4f, 0xc1, "read");
  access(0x17f1, 0x7727, 0x80);
  assert.equal(lab.bbc.ticks, 47_017_595);
  assert.equal(dot(), 0);
  until(47_058_000);
  assert.equal(dot(), 7);
  assert.deepEqual(sound, [[47_048_915, 0xbe]]);
  assert.equal(createHash("sha256").update(lab.bbc.bitmap.frame()!.pixels).digest("hex"),
    "cc9485412e6e8617bb8e737d2e9bf1f15bc6010d9fa69cca775a8e3a07e55799");
  await saves().save("Laser", lab.snapshot("Laser on screen"));
  function finish() {
    samples.length = sound.length = 0;
    access(0x17f1, 0x7727, 0);
    assert.equal(lab.bbc.ticks, 47_239_979);
    assert.equal(dot(), 7);
    until(47_400_000);
    assert.equal(dot(), 0);
    assert.equal(debug.cpu.pc, 0x285c);
    assert.ok(lab.keyboard.settled);
    assert.equal(sound.length, 18);
    assert.equal(samples.length, 8208);
    assert.ok(samples.some(value => value > 0) && samples.some(value => value < 0));
    return { state: lab.snapshot(), samples: samples.slice(), sound: sound.slice() };
  }
  const expected = finish();
  lab = createBbcSession(roms, audio, await saves().restore("Laser"));
  debug.reset();
  assert.deepEqual(finish(), expected);
});

test("An older SSD checkpoint stays protected and a timed sequence resumes between keys", async () => {
  const { session } = program(...Array(16).fill(0xea));
  const image = new Uint8Array(512);
  session.insertDisc("before.ssd", image);
  const saved = session.snapshot();
  const { writable, shifter, ...fdc } = saved.board.fdc;
  const legacy = { ...saved, board: { ...saved.board, fdc } };
  const store = memoryStorage(), saves = bbcCheckpoints(() => store);
  await saves.save("Earlier", legacy as typeof saved);
  const lab = createBbcSession(empty, {}, await saves.restore("Earlier"));
  assert.deepEqual(lab.snapshot(), saved);
  lab.bbc.drive.makeWritable();
  lab.play([{ key: "E", down: 0, up: 4 }, { key: "E", down: 8, up: 12 }]);
  lab.step();
  const held = lab.snapshot();
  assert.throws(() => lab.play([]), /keyboard/);
  lab.step();
  assert.ok(!lab.inputReady);
  assert.deepEqual(lab.keyboard.held, []);
  const between = lab.snapshot();
  assert.ok(between.board.fdc.writable);
  for (const snapshot of [held, between]) {
    const replay = createBbcSession(empty, {}, snapshot);
    while (replay.bbc.ticks < 10) replay.step();
    assert.deepEqual(replay.keyboard.held, ["E"]);
    replay.step();
    assert.ok(replay.inputReady);
    assert.deepEqual(replay.keyboard.held, []);
    assert.ok(replay.bbc.drive.writable);
  }
  assert.throws(() => createBbcSession(empty, {}, { ...held, sequence: [{ key: "E", down: 8, up: 7 }] }));
  lab.release();
  assert.ok(lab.inputReady);
});

test("Elite saves BEEB through DFS, resumes a half-written sector and reloads the exported SSD after power-on", {
  skip: !media || !existsSync(join(media, "elite.ssd")),
}, async () => {
  const { roms } = await loadFiles(), storage = memoryStorage();
  const saves = () => bbcCheckpoints(() => storage);
  const original = readFileSync(join(media!, "elite.ssd"));
  let lab = createBbcSession(roms);
  const debug = createBbcDebugger(() => lab, catalogue);
  function until(tick: number) {
    debug.start({ label: String(tick), tick });
    while (!debug.beforeStep()) debug.step();
    assert.equal(debug.stop?.kind, "event", debug.stop?.detail);
  }
  function boot(name: string, image: Uint8Array) {
    lab = createBbcSession(roms);
    lab.insertDisc(name, image);
    debug.reset();
    lab.keyboard.send([["SHIFT"]]);
    until(26_000_000);
  }
  function typeName(start: number) {
    const name = (["B", "E", "E", "B"] as const).map((key, index) => {
      const down = start + index * 260_000;
      return { key, down, up: down + 140_000 };
    });
    lab.play([...name, { key: "RETURN", down: start + 1_040_000, up: start + 1_240_000 },
      { key: "K0", down: start + 1_840_000, up: start + 2_040_000 }]);
  }
  const watch = (direction: "read" | "write", offset: number) =>
    ({ direction, name: "E.BEEB", title: "Elite", offset, enabled: true });
  function checkStop(direction: "read" | "write", offset: number, value: number, tick: number) {
    until(tick + 100);
    assert.equal(lab.bbc.ticks, tick);
    assert.match(debug.stop!.detail!, /Elite \/ E\.BEEB.*T45 S1/);
    assert.deepEqual(lab.discTransfer, { direction, imageOffset: 0x1c300 + offset, value, address: 0xb00 + offset });
    assert.deepEqual(lab.discBuffer(0x1c300 + offset), { direction, address: 0xb00 + offset });
  }
  // Arm before the file exists. Neither the catalogue nor the port store
  // should stop a watch on a byte that hasn't yet reached the disc.
  debug.fileStops.set([watch("write", 0x17), watch("read", 0x17), watch("write", 0x80), watch("write", 0x81)]);
  boot("elite.ssd", original);
  lab.play([{ key: "N", down: 26_000_000, up: 26_400_000 }]);
  until(30_400_000);
  lab.bbc.drive.makeWritable();
  lab.play([
    { key: "F1", down: 30_400_000, up: 30_600_000 }, { key: "K1", down: 31_200_000, up: 31_400_000 },
    { key: "RETURN", down: 32_000_000, up: 32_200_000 }, { key: "F8", down: 35_700_000, up: 35_900_000 },
    { key: "AT", down: 36_900_000, up: 37_100_000 }, { key: "K2", down: 37_700_000, up: 37_900_000 },
  ]);
  until(38_500_000);
  typeName(38_500_000);
  assert.equal(lab.catalogue?.files.length, 26);
  function writeStop(sector: number, clock: number) {
    until(clock + 100);
    assert.match(debug.stop!.detail!, new RegExp(`Sector ${sector} ·`));
    const write = lab.sectorWrites.history[0]!;
    assert.deepEqual([write.sector, write.tick, lab.bbc.ticks, write.observed], [sector, clock, clock, 256]);
    return write;
  }
  debug.sectorStop = "catalogue";
  const names = writeStop(0, 43_702_902);
  assert.equal(lab.catalogue!.files[0]!.start, 449);
  assert.ok(!lab.catalogue!.files.some(f => f.name === "$.!BOOT"));
  assert.throws(() => lab.bbc.drive.exportSsd(), /transfer/);
  const attributes = writeStop(1, 43_742_582);
  assert.equal(lab.catalogue!.files.length, 27);
  debug.sectorStop = { sector: 451 };
  until(43_742_673);
  const file = lab.catalogue!.files.find(f => f.name === "E.BEEB")!;
  assert.deepEqual([file.track, file.sector, file.length, file.start], [45, 1, 256, 451]);
  assert.ok(lab.bbc.drive.image(0x1c300).every(byte => !byte));
  assert.equal(file.load, 0);
  until(46_311_197);
  assert.equal(debug.lastTransfer?.discOffset, 0x1c317);
  assert.equal(lab.bbc.drive.image(0x1c317, 0x1c318)[0], 0);
  assert.equal(lab.discBuffer(0x1c317), undefined);
  checkStop("write", 0x17, 1, 46_311_412);
  assert.equal(lab.bbc.drive.image(0x1c317, 0x1c318)[0], 1);
  assert.equal(lab.machine.ram.read(0x36f), 1);
  until(46_324_764);
  assert.equal(lab.bbc.drive.recorded, 128);
  assert.throws(() => lab.bbc.drive.exportSsd(), /transfer/);
  assert.equal(attributes.exportSsd()[0x1c317], 0);
  await saves().save("Half", lab.snapshot("Half written"));
  function finish() {
    assert.deepEqual(lab.discBuffer(0x1c317), { direction: "write", address: 0xb17 });
    assert.equal(lab.discBuffer(0x1c380), undefined);
    checkStop("write", 0x80, 0, 46_324_852);
    checkStop("write", 0x81, 0, 46_324_979);
    const commander = writeStop(451, 46_341_491);
    assert.equal(commander.changes.length, 31);
    until(52_540_000);
    assert.deepEqual(commander.exportSsd(), lab.bbc.drive.exportSsd());
    return commander.exportSsd();
  }
  const image = finish();
  // Decode the two historical SSDs after the commander data is on disc.
  const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  assert.equal(digest(names.exportSsd()), "536008a3c5740f989bebaa0b1ce242d2032bce322306a3639c488f35488e6b2b");
  assert.equal(digest(attributes.exportSsd()), "34553de6231fdd971a9b64eabe5263b99a50dc2b32021f28bcf8ff5d99f4ba73");
  assert.equal(digest(image),
    "6976334a81b49ead6458a009eebce7e94c828266d063ad242b7464839a25fe8b");
  lab = createBbcSession(roms, {}, await saves().restore("Half"));
  debug.reset();
  assert.equal(lab.bbc.drive.recorded, 128);
  assert.equal(lab.sectorWrites.history.length, 0);
  assert.ok(lab.bbc.drive.writable);
  assert.deepEqual(finish(), image);
  assert.deepEqual(lab.sectorWrites.history.map(w => w.sector), [451]);
  boot("elite-saved.ssd", image);
  assert.ok(!lab.bbc.drive.writable);
  assert.equal(lab.discBuffer(0x1c317), undefined);
  lab.play([{ key: "Y", down: 26_000_000, up: 26_200_000 }, { key: "K1", down: 27_400_000, up: 27_600_000 }]);
  until(28_200_000);
  typeName(28_200_000);
  until(35_610_692);
  assert.equal(debug.lastTransfer?.discOffset, 0x1c317);
  assert.equal(lab.discBuffer(0x1c317), undefined);
  await saves().save("In A", lab.snapshot());
  checkStop("read", 0x17, 1, 35_610_710);
  const loaded = lab.snapshot();
  lab = createBbcSession(roms, {}, await saves().restore("In A"));
  debug.reset();
  checkStop("read", 0x17, 1, 35_610_710);
  assert.deepEqual(lab.snapshot(), loaded);
  until(35_640_407);
  const sector = Array.from(image.slice(0x1c300, 0x1c400));
  assert.deepEqual(lab.machine.snapshot().ram.slice(0xb00, 0xc00), sector);
  for (let i = 0; i < 256; i++) assert.deepEqual(lab.discBuffer(0x1c300 + i), { direction: "read", address: 0xb00 + i });
  until(37_240_000);
  const ram = lab.machine.snapshot().ram;
  assert.deepEqual(ram.slice(0x358, 0x3a3), sector.slice(0, 75));
  assert.equal(String.fromCharCode(...ram.slice(0x350, 0x354)), "BEEB");
  assert.deepEqual([ram[0x363], ram[0x364], ram[0x36f], ram[0x38d]], [3, 196, 1, 15]);
  lab.insertDisc("replacement.ssd", image);
  assert.equal(lab.discBuffer(0x1c317), undefined);
});
