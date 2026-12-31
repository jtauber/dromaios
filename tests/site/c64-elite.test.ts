import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { C64Firmware } from "../../src/machines/6510/commodore-64/bus.js";
import { D64 } from "../../src/machines/6502/commodore-1541/disk.js";
import { c64Checkpoints, c64Firmware, c64Text, createC64Session, type C64Checkpoint } from "../../site/interactive/c64-session.js";
import { families } from "../../src/components/cpus/semantics/generated/6502.js";
import { instructionCatalogue6502 } from "../../site/6502-instruction-catalogue.js";
import { createC64Debugger, type C64Target } from "../../site/interactive/c64-debugger.js";
import { firstProgram } from "../../site/interactive/c64-prg.js";
import { matchingBuffer, type C64FileHit } from "../../site/interactive/c64-file-stops.js";
import { fileAt, fileRange, inspectD64, uniqueFile } from "../../site/interactive/c64-files.js";
import { fileStop } from "../helpers/c64-file-stop.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { interruptedDisks, validateCommander } from "./c64-interrupted.js";

// x64sc captures with the same power-on RAM. The machine acceptance notes
// identify the disk, the monitor stops and the full 384 × 272 raster.
const media = process.env.C64_ELITE_MEDIA;
const bytes = (name: string) => readFileSync(join(media!, name));
const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

for (const choice of ["Y", "N"]) {
  const journey = choice === "Y" ? " and reloads the saved cargo after a cold boot" : "";
  test("C64 Elite reaches Lave with FAST LOADER " + choice + journey, { skip: !media }, async () => {
    const storage = memoryStorage(), sockets = c64Firmware(() => storage);
    const files = ["C64/chargen-901225-01.bin", "C64/kernal-901227-03.bin", "C64/basic-901226-01.bin",
      "DRIVES/dos1541-325302-01+901229-05.bin"];
    await sockets.load(files.map(path => new File([Uint8Array.from(bytes(path))], path.split("/").pop()!)));
    const roms = await sockets.roms(), disk = "elite-gma86-pal.d64", image = bytes(disk);
    assert.equal(digest(image), "fddb0819ddfb2c678885a2ddddd54b92d5668aa0a5796305643842b06bbb3d1c");
    let session = createC64Session(roms);
    session.bus.drive!.mount(new D64(image, disk));
    session.traceDisk("bootDisk");

    function until(pc: number, clocks = 2_000_000) {
      const end = session.bus.clock + clocks;
      while (session.bus.clock < end) {
        const { after } = session.step();
        if (after.pc === pc && !after.pendingInterrupt) return after;
      }
      assert.fail("Did not reach $" + pc.toString(16));
    }
    function run(clocks: number) {
      const end = session.bus.clock + clocks;
      while (session.bus.clock < end) session.step();
    }
    function ram(address: number, length: number) {
      return Uint8Array.from({ length }, (_, i) => session.bus.ram.read(address + i));
    }

    until(0x02c4, 6_000_000);
    assert.equal(digest(ram(0x02a7, 101)), "84c0ef96f2dea637316d0a925c5e23e36d28cc92d66d17bf76dc4fb4adb4642e", "FIREBIRD");
    until(0xffd5);
    until(0x0334, 4_000_000);
    assert.equal(digest(ram(0x0334, 1040)), "50d58f80ae02ac8d7e8d8a7291383306388e68e3cc61c1fa67129db34d5f3dab", "GMA1");
    until(0xffe4);
    run(90_000);
    assert.equal(digest(session.bus.pixels), "332735168761a283f54ab6ba0224b75c0e47510bdeb84d6416135a8b3f9ed62f", "choice");

    if (choice === "Y") await loaders(roms, session.snapshot());
    session.keyboard.send(c64Text(choice));
    assert.equal(until(0x03b5).a, 3);
    const vector = choice === "Y" ? 0x0510 : 0xf4a5;
    assert.equal(session.bus.ram.read(0x330) | session.bus.ram.read(0x331) << 8, vector);
    until(0xffd5);
    until(vector);
    if (choice === "Y") {
      let uploaded = false;
      const disconnect = session.bus.drive!.observeSteps(record => { if (record.before.pc === 0x03b2) uploaded = true; });
      for (const byte of [0x00, 0xc8, 0xa9, 0x00, 0x85]) assert.equal(until(0x050f).a, byte);
      disconnect();
      assert.ok(uploaded, "Drive 8 ran the uploaded routine");

      // Two of the four pairs in byte six are already across the cable.
      until(0x0503);
      const halfway = session.snapshot();
      assert.equal(until(0x050f).a, 0xfb);
      const complete = session.snapshot();
      session = createC64Session(roms, halfway);
      assert.equal(until(0x050f).a, 0xfb);
      assert.deepEqual(session.snapshot(), complete);
    }

    assert.equal(until(0x03b5).a, 4);
    assert.equal(digest(ram(0xc800, 292)), "d63ccb92be1fd045de45fb1efc7a374c7920f23612a4cc16bd073fb21b3b89ca", "GMA3");
    const directory = inspectD64(session.bus.drive!.disk!), program = uniqueFile(directory, "GMA3")!;
    if (choice === "N") {
      for (let i = 2; i < program.size; i++) assert.equal(session.load!.destination("GMA3", i)?.ramAddress, 0xc800 + i - 2);
    }
    const range = fileRange(program, 0xfa, 8);
    assert.deepEqual(range.map(s => [s.offset, s.payloadOffset, s.block.track, s.block.sector, s.sectorOffset, s.imageOffset, s.length]),
      [[0xfa, 0xf8, 17, 5, 0xfc, 0x155fc, 4], [0xfe, 0xfc, 17, 15, 2, 0x15f02, 4]]);
    const joined = range.flatMap(s => [...image.subarray(s.imageOffset, s.imageOffset + s.length)]);
    assert.deepEqual(joined, [0x4c, 0x69, 0xf9, 0x20, 0x42, 0xd0, 0xa9, 0x25]);
    assert.deepEqual([...ram(0xc8f8, 8)], joined);
    assert.equal(fileAt(directory, 0x15f02)?.offset, 0xfe);
    until(0x7596, 48_000_000);
    assert.equal(digest(ram(0x4000, 18016)), "74f7cf1ebb6d39e2c22e08bf5789179cf0f5ee4109899919769b9262f5603524", "GMA4");
    assert.equal(until(0x03b5).a, 5);
    assert.equal(digest(session.bus.pixels), "0078942da4ac91285e36b219177e42acd63aedd0748754bb4004e00be2c3a33a", "loading");
    assert.equal(until(0x03b5, 25_000_000).a, 6);
    assert.equal(digest(ram(0x1d00, 8661)), "6caae0944a23c4a70f8307aa56ca8d2d8a94efb570b58d2a69a5b1d1dcf0ed59", "GMA5");
    until(0x1d22, 68_000_000);
    assert.equal(digest(ram(0x6a00, 25312)), "45754532645075a8eda7ed0b2590da11ecae5b39fd32ea8da902ce39d3bb25a8", "GMA6");

    const { bus, keyboard } = session;
    for (let visit = 1; visit <= 6; visit++) until(0x8d5f);
    assert.equal(digest(bus.pixels), "8736a97c2868248a2b8a610b7e166c651727c34cac23a35fd5e57b0234be9732", "title");
    assert.equal(bus.videoBank, 0x4000);
    for (const base of [0x63f8, 0x67f8]) {
      assert.deepEqual([...ram(base, 8)], [0xa0, 0xa4, 0xa5, 0xa6, 0xa5, 0xa6, 0xa5, 0xa6]);
    }
    assert.equal(bus.video.read(0x15), 0);
    if (choice === "Y") await fly(roms, session.snapshot());

    // Count visits to the game loop. Check the raster interrupt
    // has switched both registers before the next row's first fetch.
    const modes = new Set<number>();
    const end = bus.clock + 6_000_000;
    let visits = 6;
    while (visits < 100 && bus.clock < end) {
      const { before, after } = session.step();
      if (before.pc === 0xa919) {
        const line = bus.video.raster(), cycle = bus.video.cycle();
        const control = bus.peek(0xd016);
        modes.add(control);
        assert.equal(bus.peek(0xd018), control === 0xc0 ? 0x81 : 0x91);
        const start = control === 0xc0 ? 52 : 194;
        assert.ok(line === start || (line === start + 1 && cycle < 14));
      }
      if (after.pc === 0x8d5f && !after.pendingInterrupt) visits++;
    }
    assert.equal(visits, 100);
    assert.deepEqual(modes, new Set([0xc0, 0xd0]));
    assert.equal(digest(ram(0x4000, 0x2800)), "90be107e2eaa5a8cd01e44445e324cab237ff62d53f46b5887929c15c0266ac9", "ship");
    if (choice === "Y") {
      // Only this route reached visit 100 at the same beam position as
      // x64sc. Finish that frame separately so N lands on the same visit.
      assert.deepEqual([bus.video.raster(), bus.video.cycle()], [108, 37]);
      const ship = createC64Session(roms, session.snapshot());
      while (ship.bus.video.raster() !== 300 && ship.bus.clock < bus.clock + 20_000) ship.step();
      assert.equal(ship.bus.video.raster(), 300);
      assert.equal(digest(ship.bus.pixels), "b75d2d186dff38410c0201dc3d18b2eb984b66f345c5f911ac304fdbdf47c269", "moving ship");
    }

    keyboard.send(c64Text("N"));
    for (let visit = 1; visit <= 6; visit++) until(0x8d5f);
    keyboard.send(c64Text(" "));
    run(1_600_000);
    assert.equal(digest(bus.pixels), "5a4d08b5fc0acd967b7364069421cdb65e337f422c4ca4b369a559559a806334", "Lave");
    for (let visit = 1; visit <= 2; visit++) {
      until(0xa91c);
      assert.deepEqual([bus.peek(0xd018), bus.peek(0xd016)], [0x81, 0xc0], "docked status uses single dots throughout");
    }
    assert.deepEqual(bus.drive!.disk!.exportD64(), new Uint8Array(image));
    if (choice === "Y") await commander(roms, session.snapshot(), new D64(image, disk));
  });
}

// Restore the same question on both paths. Stop between the two CPUs'
// accesses as well as at the 6510 instruction boundaries used by VICE.
async function loaders(roms: C64Firmware, question: C64Checkpoint) {
  let session = createC64Session(roms, question);
  const debug = createC64Debugger(() => session, instructionCatalogue6502(Object.values(families).flat()));
  debug.reset();
  function run(stop?: C64Target) {
    debug.start(stop);
    const end = session.bus.clock + 2_000_000;
    while (!debug.beforeStep() && session.bus.clock < end) debug.step();
    assert.ok(debug.stop);
    if (stop) assert.equal(session.stop, stop.label, debug.stop.detail);
  }
  function restore(saved: C64Checkpoint) {
    session = createC64Session(roms, saved);
    debug.reset();
  }
  function operand() {
    return Array.from({ length: 4 }, (_, i) => session.bus.ram.read(0xc800 + i));
  }
  const file = { name: "GMA3", offset: 5 };
  session.keyboard.send(c64Text("N"));
  run({ kind: "file", label: "Locate the operand", condition: { ...file, direction: "read" }, note: "" });
  const hit = debug.files.hit!;
  assert.deepEqual([hit.imageOffset, hit.driveAddress, hit.ramAddress, hit.value], [0x15507, 0x407, 0xc803, 0xfb]);
  run({ kind: "drive", label: "Fetch the operand", note: "",
    condition: { kind: "read", pc: 0xd151, address: 0x407, value: 0xfb } });
  run({ kind: "iec", label: "Accept the operand", note: "",
    condition: { ...file, direction: "receive", kind: "byte", value: 0xfb } });
  assert.equal(session.load!.destination("GMA3", 5), undefined);
  const accepted = session.snapshot();
  debug.files.set([{ ...file, direction: "load", enabled: true }]);
  run();
  assert.match(debug.stop!.detail!, /KERNAL:F51C wrote \$FB/);
  assert.deepEqual(session.loadStore, { ...file, driveAddress: 0x407, drivePc: 0xd151, track: 17, sector: 5,
    imageOffset: 0x15507, value: 0xfb, space: "KERNAL", pc: 0xf51c, ramAddress: 0xc803 });
  const stored = session.snapshot();
  restore(accepted);
  run();
  assert.equal(debug.files.hit?.direction, "load");
  assert.deepEqual(session.snapshot(), stored);
  const ordinary = operand();
  assert.deepEqual(ordinary, [0xa9, 0, 0x85, 0xfb]);

  // The PRG target stays contiguous even though DOS uses two sector buffers.
  const firstSector = session.snapshot();
  for (const replay of [false, true]) {
    if (replay) restore(firstSector);
    run({ kind: "file", label: "Second GMA3 sector", condition: { ...file, offset: 0xfe, direction: "read" }, note: "" });
    const second: C64FileHit = debug.files.hit!;
    assert.deepEqual([second.imageOffset, second.driveAddress, second.ramAddress, second.value], [0x15f02, 0x502, 0xc8fc, 0x42]);
    run({ kind: "file", label: "First byte from the second sector", condition: { ...file, offset: 0xfe, direction: "load" }, note: "" });
    assert.equal(debug.files.hit!.ramAddress, 0xc8fc);
    assert.equal(session.load!.destination("GMA3", 0xfd)?.ramAddress, 0xc8fb);
    assert.equal(session.load!.destination("GMA3", 0xfe)?.drivePc, 0xd13f);
  }

  restore(question);
  debug.setWrites([0xc803]);
  session.keyboard.send(c64Text("Y"));
  debug.drive.setBreakpoints([{ address: 0x03b2, enabled: true }]);
  run();
  assert.equal(debug.stop!.kind, "breakpoint");
  assert.equal(session.bus.drive!.machine.cpu.snapshot().pc, 0x03b2);
  assert.equal(session.bus.drive!.peek(0x03b2), 0x20);
  debug.drive.setBreakpoints([]);
  const storage = memoryStorage(), saves = () => c64Checkpoints(() => storage);
  const sector = { track: 17, sector: 5 };
  const data = { ...sector, field: "data" } as const;
  const unit = () => session.bus.drive!;
  run({ kind: "track", label: "Find the data", condition: { ...data, kind: "sync" }, note: "" });
  assert.equal(unit().machine.board.sync(), true);
  assert.equal(unit().peek(0x1c00) & 0x80, 0);
  debug.drive.track.set([{ ...data, kind: "ready", offset: 10, enabled: true }]);
  run();
  const first = debug.drive.track.hit!;
  assert.equal(first.value, 0xae);
  assert.equal(first.pc, 0x0307);
  assert.equal(unit().peek(0x1c01), 0xae);
  assert.equal(session.track!.snapshot().partial!.bytes.length, 10);
  assert.equal(session.track!.activity.has("17/5"), false);
  await saves().save("Before the LDA", session.snapshot());
  function decode() {
    run({ kind: "drive", label: "Read VIA2", note: "",
      condition: { kind: "read", pc: 0x030a, address: 0x1c01, value: 0xae } });
    run({ kind: "track", label: "Next byte", condition: { ...data, kind: "ready", offset: 11 }, note: "" });
    assert.equal(debug.drive.track.hit!.clock - first.clock, 26);
    assert.equal(unit().peek(0x1c01), 0xf5);
    run({ kind: "track", label: "Decode GMA3", condition: { ...sector, kind: "decoded" }, note: "" });
    assert.equal(session.track!.activity.get("17/5")!.reads, 1);
    assert.equal(debug.drive.track.hit!.pc, 0x0318);
    assert.deepEqual([unit().peek(0x060a), unit().peek(0x060b)], [0xae, 0xf5]);
    run({ kind: "drive", label: "Unpack", note: "",
      condition: { kind: "write", pc: 0xf879, address: 0x52, value: 0xfb } });
    assert.deepEqual([unit().peek(0x56), unit().peek(0x57)], [0x15, 0x1b]);
    run({ kind: "drive", label: "Write decoded data", note: "",
      condition: { kind: "write", pc: 0xf915, address: 0x0607, value: 0xfb } });
    assert.equal(unit().sector, 6);
    run({ kind: "drive", label: "Check sector", note: "",
      condition: { kind: "read", pc: 0xf5ec, address: 0x0607, value: 0xfb } });
    assert.deepEqual(Uint8Array.from({ length: 256 }, (_, i) => unit().peek(0x600 + i)),
      unit().disk!.exportD64().subarray(0x15500, 0x15600));
    assert.equal(matchingBuffer(unit(), unit().disk!.exportD64(), 0x15500), 0x600);
    return session.snapshot();
  }
  const decoded = decode();
  restore(await saves().restore("Before the LDA"));
  assert.deepEqual(decode(), decoded);
  debug.drive.track.set([]);
  run({ kind: "execute", pc: 0x050f, ram: true, accumulator: true, address: 0x050f, value: 0x85,
    line: null, label: "Five bytes received", note: "" });
  run({ kind: "drive", label: "Load X", note: "",
    condition: { kind: "read", pc: 0x034d, address: 0x0607, value: 0xfb } });
  assert.equal(unit().machine.cpu.snapshot().x, 0xfb);
  // The fifth byte still has a trailing idle write to $1800. Qualify
  // the first pair by instruction, then use ordinary address watches.
  run({ kind: "drive", label: "Send first pair", note: "",
    condition: { kind: "write", pc: 0x0396, address: 0x1800, value: 0x0f } });
  assert.equal(session.bus.drive!.machine.serial.snapshot().r[0], 0x0f);
  debug.setReads([0xdd00]);
  run();
  assert.equal(debug.cpu.x, 7);
  const uninterrupted = session.snapshot();
  debug.drive.setWrites([0x1800]);
  run();
  assert.equal(debug.drive.recent.at(-1)!.before.pc, 0x039c);
  assert.equal(session.bus.drive!.machine.serial.snapshot().r[0], 0x0e);
  assert.equal(session.bus.interrupted?.before.pc, 0x04fd);
  await saves().save("Second write", session.snapshot());
  function finish() {
    run();
    assert.equal(debug.cpu.pc, 0x0500);
    assert.equal(debug.cpu.x, 7);
    debug.drive.setWrites([0x1800]);
    for (const [pc, latch, sample, value] of [[0x03a2, 0x0b, 0x0503, 7], [0x03a8, 0x06, 0x0509, 0x47]] as const) {
      run();
      const store = debug.drive.recent.at(-1)!;
      assert.equal(store.before.pc, pc);
      assert.equal(store.before.x, 0xfb);
      assert.deepEqual(store.accesses.at(-1), { kind: "write", address: 0x1800, value: latch });
      run();
      assert.equal(debug.cpu.pc, sample + 3);
      assert.equal(debug.cpu.x, value);
    }
    debug.drive.setWrites([]);
    run();
    assert.match(debug.stop!.detail!, /RAM:057F wrote \$FB/);
    assert.equal(debug.files.hit, undefined, "the four-pair loader bypasses KERNAL LOAD");
    assert.deepEqual(operand(), ordinary);
    return session.snapshot();
  }
  const complete = finish();
  restore(await saves().restore("Second write"));
  assert.deepEqual(finish(), complete);
  const direct = createC64Session(roms, uninterrupted);
  while (direct.bus.clock < complete.board.hardware.clock.ticks) direct.step();
  assert.deepEqual(complete, direct.snapshot());
}

// Branch at the sixth title scan so the two loader tests can still
// compare the rotating ship at visit 100 without another cold boot.
async function fly(roms: C64Firmware, title: C64Checkpoint) {
  let session = createC64Session(roms, title);
  const { bus } = session;
  const samples: number[] = [];
  bus.audio.sample = sample => samples.push(sample);

  // VICE monitor "trace store d40e d414". Compare each write at
  // instruction completion relative to the same input boundary.
  let start = bus.clock;
  const voice: string[] = [];
  function step() {
    const { before, after, accesses } = session.step();
    for (const { kind, address, value } of accesses) {
      if (kind === "write" && address >= 0xd40e && address <= 0xd414) {
        voice.push([session.bus.clock - start, before.pc, address, value].join(",") + "\n");
      }
    }
    return after;
  }
  function checkVoice(count: number, hash: string) {
    assert.equal(voice.length, count);
    assert.equal(digest(Buffer.from(voice.join(""))), hash);
  }
  function until(pc: number, visits = 1) {
    const end = session.bus.clock + 2_000_000;
    while (session.bus.clock < end) {
      const after = step();
      if (after.pc === pc && !after.pendingInterrupt && !--visits) return after;
    }
    assert.fail("Flight did not reach $" + pc.toString(16));
  }
  function hold(key: Parameters<typeof bus.setKey>[0], pc: number) {
    bus.setKey(key, true);
    const result = until(pc);
    bus.setKey(key, false);
    return result;
  }
  hold("N", 0x8d5f);
  until(0x8d5f, 5);
  hold("Space", 0x8d5f);
  until(0x8d5f, 16);
  hold("Delete", 0x8fa9);
  hold("K", 0x8fa9);
  assert.equal(bus.ram.read(0x1d0c), 0xff);
  hold("Home", 0x8fe9);
  start = bus.clock;
  voice.length = 0;
  assert.equal(hold("F1", 0xa97f).a, 0x81);
  step();
  assert.equal(bus.sid.snapshot().port[18], 0x81);
  samples.length = 0;
  until(0xa717);
  checkVoice(17, "b4686726662e39f4e190a7b2bceca058b7793ff8e90813264dd84c3134cfb343");
  assert.ok(samples.some(value => Math.abs(value) > 0.1));
  assert.equal(bus.peek(0xd015), 0);
  until(0x8d6a, 2);
  assert.deepEqual([bus.peek(0xd015), bus.video.spriteX(0), bus.peek(0xd001)], [1, 161, 101]);
  assert.equal(bus.ram.read(0x67f8), 0xa0);
  assert.equal(bus.pixels[90 * 384 + 191], 7);
  assert.equal(digest(bus.pixels), "2e843bbfa1789bca8b92250bc28bb77c17c089feeb4ed5d4122adcd1794ad436");

  const storage = memoryStorage(), saves = () => c64Checkpoints(() => storage);
  const ready = session.snapshot();
  await saves().save("Flight", ready);
  // x64sc: hash each complete raster followed by $4000–$67FF,
  // in order at the four subsequent visits to LDA $DC00.
  const trials = [
    [0, [97815, 201613, 299509, 397487], "dae35a679cf004385f3579e328d2106a6e243ee1be72e847e042aa920f32f9ed"],
    [4, [100441, 207079, 307878, 408568], "c94c2653e9baed4baf5ea2fb151dc83bd56d0e0823d42a54dfe71cfcd5e6b721"],
    [16, [114246, 219206, 333639, 432030], "f9093c6b662cdaa1b9bb47225b316319fe51c5e348cb549ac54a5cd42dc9080e"],
    [20, [117310, 224387, 341249, 442523], "85e85c6e6911dc2edae9ce3280a21906e04828c9d85df39e51ffed7ce2fe2848"],
  ] as const;
  for (const [mask, clocks, expected] of trials) {
    session = createC64Session(roms, ready);
    const board = session.bus, frames = createHash("sha256");
    start = board.clock;
    voice.length = 0;
    board.setJoysticks(0, mask);
    assert.equal(step().a, 0x7f ^ mask);
    if (mask & 4) {
      assert.equal(until(0x8dc0).x, 0xff);
      until(0x1ef5);
      step();
      assert.equal(board.ram.read(0x68), 1);
    }
    if (mask & 16) {
      until(0xa97f);
      step();
      assert.equal(board.clock - start, mask === 16 ? 17066 : 17065);
      assert.equal(board.sid.snapshot().port[18], 0x41);
    }
    for (const elapsed of clocks) {
      until(0x8d6a);
      assert.equal(board.clock - start, elapsed);
      frames.update(board.pixels);
      frames.update(Uint8Array.from({ length: 0x2800 }, (_, i) => board.ram.read(0x4000 + i)));
      if (elapsed === clocks[0]) {
        assert.equal(board.ram.read(0x4e4c), mask & 16 ? 0x20 : 0);
        assert.equal(board.ram.read(0x4529), mask & 4 ? 0x30 : 0x60);
        assert.equal(board.pixels[68 * 384 + 75], mask & 4 ? 1 : 0);
        assert.equal(board.pixels[127 * 384 + 170], mask & 16 ? 1 : 0);
      }
    }
    assert.equal(frames.digest("hex"), expected);
    if (mask & 16) {
      assert.equal(board.sid.snapshot().port[18], 0x40);
      checkVoice(78, mask === 16 ? "9a60db2fb2deb14165f17487e7f38cebfa8722d5490df44b3deac8b29f2a920c"
        : "14edcef329371642bcc0ed6ee9db33513c9f81985c06906157f17ef699e9d5af");
    } else assert.equal(voice.length, 0);
  }

  function finish() {
    const audio: number[] = [];
    session.bus.audio.sample = sample => audio.push(sample);
    until(0x8d6a, 4);
    assert.ok(audio.some(value => Math.abs(value) > 0.2));
    return { state: session.snapshot(), audio };
  }
  session = createC64Session(roms, await saves().restore("Flight"));
  session.bus.setJoysticks(0, 20);
  // Follow the bitmap writes before and after the SID gate.
  function watch(address: number, value: number, pc: number) {
    const end = session.bus.clock + 100_000;
    while (session.bus.clock < end) {
      const record = session.step();
      if (record.accesses.some(a => a.kind === "write" && a.address === address && a.value === value)) {
        assert.equal(record.before.pc, pc);
        return;
      }
    }
    assert.fail("Missing flight write to $" + address.toString(16));
  }
  watch(0x4e4c, 0x20, 0xacaa);
  watch(0xd412, 0x41, 0xa97f);
  await saves().save("Laser", session.snapshot());
  const expected = finish();
  session = createC64Session(roms, await saves().restore("Laser"));
  assert.deepEqual(finish(), expected);
  session = createC64Session(roms, await saves().restore("Laser"));
  watch(0x4529, 0x30, 0x2972);
}

// Use the same docked Jameson, but boot a new computer and drive for LOAD.
async function commander(roms: C64Firmware, docked: C64Checkpoint, game: D64) {
  let session = createC64Session(roms, docked);
  const debug = createC64Debugger(() => session, instructionCatalogue6502(Object.values(families).flat()));
  const ram = (address: number, length: number) => Uint8Array.from({ length }, (_, i) => session.bus.ram.read(address + i));
  const inventory = "1a31e060a11659c08fdf5eac61ddc0d5bf7c89c97442b5b521124a2a24fa4368";
  function until(pc: number, clocks = 3_000_000, ready = () => true) {
    const end = session.bus.clock + clocks;
    while (session.bus.clock < end) {
      const { after } = session.step();
      if (after.pc === pc && !after.pendingInterrupt && ready()) return after;
    }
    assert.fail("Did not reach $" + pc.toString(16));
  }
  function type(text: string, pc: number) {
    session.keyboard.send(c64Text(text));
    until(pc, 3_000_000, () => session.keyboard.settled);
  }
  function insert(disk: D64) {
    type("3", 0x8ff6);
    session.bus.drive!.mount(disk);
    until(0x8ff6, 2_000_000, () => !session.bus.drive!.changing);
  }
  function record(label: string, track: number, sector: number) {
    debug.reset();
    debug.start({ kind: "record", label, track, sector, bits: 1320, returnPc: 0x8b86, note: "" });
    while (!debug.beforeStep()) debug.step();
    assert.equal(session.stop, label);
    return session.bus.drive!.disk!;
  }

  type("1", 0x8ff6);
  assert.equal(session.bus.ram.read(0x4ce), 16);
  type("1\n", 0x8ff6);
  assert.deepEqual([...ram(0x4a2, 4)], [0, 0, 3, 0xc4]);
  assert.equal(session.bus.ram.read(0x4b0), 1);
  assert.equal(session.bus.ram.read(0x4ce), 15);
  type("X", 0x8d5f);
  assert.equal(digest(session.bus.pixels), inventory);
  type("@", 0x8ff6);
  const blank = new D64(bytes("blank.d64"), "blank.d64");
  insert(blank.writableCopy());
  type("2", 0x8ff6);
  session.keyboard.send(c64Text("VIC\n"));
  const save = until(0xffd8);
  assert.deepEqual([save.a, save.x, save.y, ...ram(0xfd, 2)], [0xfd, 0, 0x26, 0xb3, 0x25]);
  const block = ram(0x25b3, 77);
  assert.equal(digest(block), "cbe79930cd5ad38caf955b610cf39ad25fe7477cff13b0ea14dd94b9a8a11e00");
  assert.equal(firstProgram(record("Open", 18, 1))?.kind, "empty");
  const writing = record("Write VIC", 17, 0);
  assert.deepEqual(firstProgram(writing), { kind: "open", name: "VIC", track: 17, sector: 0 });
  assert.deepEqual(writing.exportD64().slice(0x15000, 0x15100), blank.exportD64().slice(0x15000, 0x15100));
  function checkWire(direction: "send" | "receive") {
    const bytes = session.iec!.edges.flatMap(edge => edge.byte?.name === "VIC" && edge.byte.direction === direction
      ? [edge.byte] : []);
    assert.deepEqual(bytes.map(byte => byte.value), [0xb3, 0x25, ...block]);
    assert.deepEqual(bytes.filter(byte => byte.eoi).map(byte => byte.offset), [78]);
  }
  checkWire("send");
  const storage = memoryStorage(), saves = () => c64Checkpoints(() => storage);
  const half = session.snapshot();
  assert.ok(half.board.drive!.recording!.length >= 1320);
  await saves().save("Half", half);
  function finish() {
    const write = fileStop(session, "VIC", "write", 2);
    assert.deepEqual([write.imageOffset, write.ramAddress, write.value], [0x15004, 0x25b3, block[0]]);
    const closing = record("Close", 18, 1).exportD64();
    assert.equal(closing[0x16602], 2);
    assert.deepEqual([...closing.slice(0x15000, 0x15051)], [0, 80, 0xb3, 0x25, ...block]);
    const allocating = record("Allocate", 18, 0);
    assert.deepEqual(firstProgram(allocating), { kind: "closed", name: "VIC", track: 17, sector: 0, address: 0x25b3, payload: block });
    assert.equal(allocating.exportD64()[0x16545], 0xff);
    assert.equal(until(0x8b86).flags.c, false);
    const status = session.bus.drive!.snapshot().ram.slice(0x2d5, 0x2e1);
    assert.equal(Buffer.from(status).toString("ascii"), "00, OK,00,00");
    until(0x8ff6);
    return session.snapshot();
  }
  const done = finish();
  const interrupted = interruptedDisks(session, roms, half);
  session = createC64Session(roms, await saves().restore("Half"));
  assert.deepEqual(finish(), done);
  const exported = session.bus.drive!.disk!.exportD64();
  assert.equal(exported[0x16545], 0xfe);
  assert.equal(digest(exported), "2225c403d4e3efc20e03667d788c89d89bdbff09ab952888d3c64b3bd4b88f62");

  session = createC64Session(roms);
  session.bus.drive!.mount(game);
  session.traceDisk("bootDisk");
  until(0xffe4, 12_000_000);
  const choice = session.bus.clock + 90_000;
  while (session.bus.clock < choice) session.step();
  session.keyboard.send(c64Text("Y"));
  until(0x1d22, 50_000_000);
  for (let i = 0; i < 6; i++) until(0x8d5f);
  type("Y", 0x8ff6);
  // Share the cold boot up to the disk exchange. No commander disk has been mounted yet.
  const menu = session.snapshot();
  for (const [index, bytes] of interrupted.entries()) {
    const validated = validateCommander(roms, bytes);
    for (const image of [bytes, validated]) {
      session = createC64Session(roms, menu);
      insert(new D64(image, "interrupted.d64"));
      type("1", 0x8ff6);
      session.keyboard.send(c64Text("VIC\n"));
      const result = until(0x8c19, 6_000_000);
      const status = Buffer.from(session.bus.drive!.snapshot().ram.slice(0x2d5, 0x2eb)).toString("ascii");
      assert.equal(result.flags.c, index < 2);
      if (index < 2) {
        assert.equal(result.a, 4);
        assert.ok(status.startsWith(image === bytes ? "60, WRITE FILE OPEN" : "62, FILE NOT FOUND"), status);
      } else {
        assert.ok(status.startsWith("00, OK,00,00"));
        assert.deepEqual(ram(0xcf00, 77), block);
      }
    }
  }
  session = createC64Session(roms, menu);
  insert(new D64(exported, "vic.d64"));
  type("1", 0x8ff6);
  session.keyboard.send(c64Text("VIC\n"));
  const load = until(0xffd5);
  assert.deepEqual([load.a, load.x, load.y], [0, 0, 0xcf]);
  function reach(stop: C64Target) {
    debug.start(stop);
    while (!debug.beforeStep()) debug.step();
    assert.equal(session.stop, stop.label, debug.stop?.detail);
  }
  const food = { name: "VIC", offset: 0x19 };
  const wire = { ...food, direction: "receive" } as const;
  const locations = () => [0xcf17, 0x25ca, 0x04b0].map(address => session.bus.ram.read(address));
  debug.reset();
  reach({ kind: "file", label: "Locate the food", condition: { ...food, direction: "read" }, note: "" });
  const read = debug.files.hit!;
  assert.deepEqual([read.imageOffset, read.driveAddress, read.destination, read.ramAddress, read.value],
    [0x1501b, 0x41b, 0xcf00, 0xcf17, 1]);
  reach({ kind: "iec", label: "Half the food byte", condition: { ...wire, kind: "bit", bits: 4 }, note: "" });
  const decoder = session.iec!.state;
  assert.deepEqual([decoder.bits, decoder.value, decoder.offset, decoder.channel], [4, 1, 25, 0]);
  const inFlight = session.snapshot();
  await saves().save("Four bits", inFlight);
  function receive() {
    reach({ kind: "iec", label: "Accept the food byte", condition: { ...wire, kind: "byte", value: 1 }, note: "" });
    const samples = session.iec!.edges.filter(e => e.bit?.name === "VIC" && e.bit.offset === 25);
    assert.deepEqual(samples.map(e => e.lines & 1), [1, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(debug.iec.hit!.source, "c64");
    assert.deepEqual(locations(), [10, 0, 0]);
    function store(pc: number, address: number) {
      reach({ kind: "write", label: "Store at " + address, pc, address, ram: pc < 0xe000, value: 1, line: null, note: "" });
    }
    reach({ kind: "file", label: "Read the cargo", condition: { ...food, direction: "load" }, note: "" });
    assert.deepEqual(session.loadStore, { ...food, driveAddress: 0x41b, drivePc: 0xd13f, track: 17, sector: 0,
      imageOffset: 0x1501b, value: 1, space: "KERNAL", pc: 0xf51c, ramAddress: 0xcf17 });
    assert.equal(session.load!.destination("VIC", 1), undefined);
    assert.deepEqual(locations(), [1, 0, 0]);
    const result = until(0x8c19, 6_000_000);
    assert.deepEqual([result.flags.c, result.x, result.y], [false, 77, 0xcf]);
    assert.deepEqual(ram(0xcf00, 77), block);
    for (let i = 0; i < block.length; i++) assert.equal(session.load!.destination("VIC", i + 2)?.ramAddress, 0xcf00 + i);
    checkWire("receive");
    debug.reset();
    store(0x8c4d, 0x25ca);
    assert.deepEqual(locations(), [1, 1, 0]);
    store(0x88f5, 0x04b0);
    assert.deepEqual(locations(), [1, 1, 1]);
    return session.snapshot();
  }
  const delivered = receive();
  session = createC64Session(roms, await saves().restore("Four bits"));
  debug.reset();
  assert.deepEqual(session.snapshot(), inFlight);
  assert.deepEqual(receive(), delivered);
  until(0x8d5f);
  assert.deepEqual(ram(0x25b3, 77), block);
  type(" ", 0x8d5f);
  assert.equal(digest(ram(0x491, 84)), "d2de08ff4efd276b0b6493b74a6d854a7aa32bdaebe6930cffc5c635aa3a6add");
  assert.equal(digest(session.bus.pixels), "942f314705dc69cf20a051f13a5108d21cb0898aa01ebad86c0e12b27e055d2c");
  type("9", 0x8d5f);
  assert.equal(digest(session.bus.pixels), inventory);
}
