import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { families } from "../../src/components/cpus/semantics/generated/6502.js";
import { renderMode7 } from "../../src/machines/6502/bbc-micro/display.js";
import { instructionCatalogue6502 } from "../../site/6502-instruction-catalogue.js";
import { preview6502 } from "../../site/interactive/6502-instruction-preview.js";
import { bbcBreakpoints, createBbcDebugger, inspectBbc, previewBbc } from "../../site/interactive/bbc-debugger.js";
import { bbcCheckpoints, bbcText, createBbcSession } from "../../site/interactive/bbc-session.js";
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
  system.verticalSync(true); system.verticalSync(false);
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
  user.verticalSync(true); user.verticalSync(false);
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
