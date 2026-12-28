import assert from "node:assert/strict";
import { test } from "node:test";
import { families } from "../../src/components/cpus/semantics/generated/6502.js";
import { romImages } from "../../src/machines/generated/6502/commodore-1541.js";
import { RomImage } from "../../src/machines/rom-image.js";
import { instructionCatalogue6502 } from "../../site/6502-instruction-catalogue.js";
import { createC64Debugger, inspectC64 } from "../../site/interactive/c64-debugger.js";
import { driveSpace, type DriveStep } from "../../site/interactive/c64-drive-debugger.js";
import { c64Checkpoints, c64Text, createC64Session, restartC64, type C64Checkpoint } from "../../site/interactive/c64-session.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { firmware } from "../helpers/c64-firmware.js";
import { D64, d64Size, trackByte, trackLayout } from "../../src/machines/6502/commodore-1541/disk.js";

const catalogue = instructionCatalogue6502(Object.values(families).flat());

// Put both programs at $C000. It is the first byte of DOS in one machine
// and ordinary RAM in the other.
async function pair(unit: number[], host = [0x4c, 0x00, 0xc0]) {
  const image = new Uint8Array(0x4000).fill(0xea);
  image.set(unit);
  image.set([0, 0xc0, 0, 0xf0], 0x3ffc);
  const drive = await RomImage.verify(image, romImages.dos, async () => romImages.dos.sha256);
  const roms = { ...firmware, drive };
  let session = createC64Session(roms);
  const saved = session.snapshot(), { board } = saved, { hardware } = board;
  const cpu = { ...hardware.cpu, pc: 0xc000, sp: 0xff };
  session = createC64Session(roms, { ...saved, board: { ...board, hardware: { ...hardware, cpu } } });
  host.forEach((value, i) => session.bus.ram.write(cpu.pc + i, value));
  const debug = createC64Debugger(() => session, catalogue);
  debug.reset();
  function run(action?: DriveStep) {
    if (action) debug.startDrive(action);
    else debug.start();
    const end = session.bus.clock + 1000;
    while (!debug.beforeStep() && session.bus.clock < end) debug.step();
    assert.ok(debug.stop, "no stop");
    return debug.stop;
  }
  return {
    debug, run, roms,
    get session() { return session; },
    restore(state: C64Checkpoint) { session = createC64Session(roms, state); debug.reset(); },
  };
}

test("Drive 8 keeps a writable disk beside the drive through exchanges, reload and power-on", async () => {
  const { session, roms } = await pair([0x4c, 0, 0xc0]);
  const drive = session.bus.drive!;
  const player = new D64(new Uint8Array(d64Size).fill(0xff), "Player", true);
  const program = new D64(new Uint8Array(d64Size).fill(0xaa), "Program");
  assert.equal(session.snapshot().aside, undefined);
  assert.throws(() => session.disks.exchange(), /Mount a disk/);
  drive.mount(player);
  session.step();
  session.disks.exchange();
  assert.equal(drive.disk, null);
  assert.equal(session.disks.aside, player);
  drive.mount(program);
  const storage = memoryStorage();
  await c64Checkpoints(() => storage).save("Disk prompt", session.snapshot());
  const state = await c64Checkpoints(() => storage).restore("Disk prompt");
  const restored = createC64Session(roms, state);
  const cold = restartC64(roms, restored);
  assert.equal(cold.bus.clock, 6);
  assert.deepEqual(cold.bus.drive!.disk!.snapshot(), program.snapshot());
  cold.step();
  cold.disks.exchange();
  assert.equal(cold.bus.drive!.changing, true);
  assert.deepEqual(cold.bus.drive!.disk!.snapshot(), player.snapshot());
  assert.deepEqual(cold.disks.aside!.snapshot(), program.snapshot());
  cold.bus.drive!.mount(null);
  cold.disks.exchange();
  assert.deepEqual(cold.bus.drive!.disk!.snapshot(), program.snapshot());
  assert.equal(cold.disks.aside, undefined);
  assert.throws(() => createC64Session(roms, { ...state, aside: { ...player.snapshot(), bytes: [] } }), /Invalid saved D64/);
  assert.throws(() => createC64Session(firmware, { ...createC64Session(firmware).snapshot(), aside: player.snapshot() }), /without Drive/);
});

test("a sector stop works outside a KERNAL SAVE and resumes with the gate open", async () => {
  const p = await pair([0x4c, 0, 0xc0]);
  const drive = p.session.bus.drive!;
  drive.mount(new D64(new Uint8Array(d64Size), "Writable", true));
  drive.write(0x1c00, 0x46); // T18, motor on
  drive.write(0x1c02, 0x6f);
  drive.write(0x1c03, 0xff);
  drive.write(0x1c0c, 0xce); // open the write gate
  drive.write(0x1c01, 0xff);
  const stop = { kind: "record", label: "Save in progress", track: 18, sector: drive.disk!.sector(18, 4620)!, bits: 1320, note: "" } as const;
  p.debug.start(stop);
  while (!p.debug.beforeStep() && drive.clock < 5000) p.debug.step();
  assert.equal(p.session.stop, stop.label);
  assert.equal(drive.writtenBits, stop.bits);
  assert.throws(() => p.session.disks.exchange(), /Finish the sector/);
  const half = p.session.snapshot();
  for (let i = 0; i < 10; i++) p.session.step();
  const later = p.session.snapshot();
  p.restore(half);
  for (let i = 0; i < 10; i++) p.session.step();
  assert.deepEqual(p.session.snapshot(), later);
});

test("the 1541 map waits for VIA2 reads, preserves a pending SO pulse across reload and starts fresh on exchange", async () => {
  // BVC *, CLV, LDA $1C01, JMP $C000. A second drive ignores the same pulses.
  const receive = [0x50, 0xfe, 0xb8, 0xad, 1, 0x1c, 0x4c, 0, 0xc0];
  const disk = new D64(new Uint8Array(d64Size), "track.d64");
  const sector = { track: 18, sector: 0 };
  for (const program of [receive, [0x4c, 0, 0xc0]]) {
    const p = await pair(program);
    const drive = p.session.bus.drive!;
    drive.mount(disk);
    drive.write(0x1c00, 0x4e);
    drive.write(0x1c02, 0x6f);
    drive.write(0x1c0c, 0xee);
    const state = p.session.snapshot();
    const start = trackByte(18, 0, "dataSync");
    const position = Math.floor(start * 200_000 / trackLayout(18)!.length);
    p.restore({ ...state, board: { ...state.board, drive: { ...state.board.drive!, position } } });
    const point = { ...sector, kind: "ready", field: "data", offset: 2, enabled: true } as const;
    p.debug.drive.track.set([point]);
    assert.match(p.run().detail!, /18\/0 · data GCR \+\$0002/);
    const snapshot = p.session.snapshot();
    assert.equal(snapshot.track!.pending, true);
    const storage = memoryStorage();
    await c64Checkpoints(() => storage).save("SO", snapshot);
    p.debug.drive.track.set([{ ...sector, kind: "decoded", enabled: true }]);
    function finish() {
      p.debug.start();
      while (!p.debug.beforeStep() && p.session.bus.clock < 10_000) p.debug.step();
      return p.session.snapshot();
    }
    const completed = finish();
    if (program === receive) {
      assert.equal(p.debug.drive.track.hit!.pc, 0xc003);
      assert.equal(p.session.track!.activity.get("18/0")!.reads, 1);
      assert.equal(snapshot.track!.partial!.bytes.length, 2);
      p.restore(await c64Checkpoints(() => storage).restore("SO"));
      assert.deepEqual(finish(), completed);
      const { track } = snapshot;
      assert.throws(() => p.restore({ ...snapshot, track: { ...track!, partial: { ...sector, bytes: [256] } } }), /history/);
    } else {
      assert.equal(p.debug.stop, undefined);
      assert.equal(p.session.track!.activity.size, 0);
    }
    p.session.bus.drive!.mount(null);
    assert.equal(p.session.track!.recent.length, 0);
    assert.equal(p.session.track!.activity.size, 0);
    assert.equal(p.session.snapshot().track, undefined);
  }
});

test("1541 breakpoints cross a stopped PC once and single stepping retires exactly one drive instruction", async () => {
  const p = await pair([0xea, 0xea, 0x4c, 0, 0xc0], [0xee, 0x10, 0x04, 0x4c, 0, 0xc0]);
  const { debug, run } = p;
  debug.drive.setBreakpoints([{ address: 0xc000, enabled: true }]);
  assert.equal(run().location.space, "1541 DOS");
  assert.equal(p.session.bus.clock, 6);
  assert.equal(run().location.address, 0xc000);
  assert.deepEqual(debug.drive.recent.map(r => r.before.pc), [0xc000, 0xc001, 0xc002]);
  debug.drive.setBreakpoints([]);
  const last = p.session.bus.drive!.clock;
  assert.equal(run("step").location.address, 0xc001);
  assert.equal(p.session.bus.drive!.clock, last + 2);
  assert.equal(run("step").location.address, 0xc002);
  debug.setBreakpoints([{ address: 0xc000, enabled: true }]);
  assert.equal(run().location.space, "RAM");
});

test("data watches distinguish the two machines, exclude split JSR fetches and retain unchanged writes", async () => {
  const p = await pair([0x20, 0x09, 0xc0, 0xad, 0, 0x18, 0x8d, 0, 0x18, 0x60]);
  const { debug, run } = p;
  const saved = p.session.snapshot();
  debug.drive.setReads([0xc000, 0xc001, 0xc002, 0x1800]);
  debug.drive.setWrites([0x1800]);
  const hit = run();
  assert.match(hit.detail!, /1541 \$C003 read \$.. at \$1800/);
  assert.equal(hit.location.address, 0xc006);
  const write = run();
  assert.match(write.detail!, /1541 \$C006 wrote \$.. at \$1800/);
  assert.equal(write.location.address, 0xc009);
  p.restore(saved);
  assert.deepEqual(run(), hit);
  assert.deepEqual(run(), write);
});

test("1541 registers, mirrors and both VIA inspectors leave pending interrupts and counters alone", async () => {
  const { session: { bus } } = await pair([0xea]);
  const drive = bus.drive!;
  drive.write(0x180c, 1);
  drive.write(0x180e, 0x82);
  bus.write(0xdd02, 8);
  bus.write(0xdd00, 8);
  drive.write(0x1c0e, 0xc0);
  drive.write(0x1c04, 1);
  drive.write(0x1c05, 0);
  while (bus.clock < 20) bus.step();
  assert.ok(drive.machine.serial.irq() && drive.machine.controller.irq());
  const before = bus.snapshot();
  for (const address of [0x0000, 0x1800, 0x1c00, 0x8000]) {
    const mirror = address + (address === 0x8000 ? 0x4000 : 0x2000);
    assert.equal(driveSpace(address), driveSpace(mirror));
    for (let i = 0; i < 16; i++) {
      assert.equal(inspectC64(bus, address + i, "drive"), inspectC64(bus, mirror + i, "drive"));
    }
  }
  assert.deepEqual(bus.snapshot(), before);
});

test("Step over and Step out follow the drive through a redundant TXS, but notice a displaced stack", async () => {
  // JSR, then TSX / TXS / RTS as in a DOS routine which leaves SP unchanged.
  const p = await pair([0x20, 0x04, 0xc0, 0xea, 0xba, 0x9a, 0x60]);
  const saved = p.session.snapshot();
  assert.equal(p.run("step").location.address, 0xc004);
  assert.ok(p.debug.drive.canStepOut);
  assert.equal(p.run("out").location.address, 0xc003);
  const final = p.session.snapshot();
  p.restore(saved);
  assert.equal(p.run("over").kind, "over");
  assert.deepEqual(p.session.snapshot(), final);
  const changed = await pair([0x20, 0x04, 0xc0, 0xea, 0xa2, 0x55, 0x9a, 0x60]);
  assert.equal(changed.run("over").kind, "tracking-lost");
});

test("restoring mid-instruction never repeats C64 clocks, bus side effects, audio, or keyboard phases", async () => {
  const p = await pair([], [
    0xee, 0x00, 0xdd, // RMW on the serial port, including the old-value write
    0xe6, 0x01,       // processor port
    0x20, 0x09, 0xc0, // JSR, with the stack writes between operand reads
    0xea, 0x60,
  ]);
  p.session.keyboard.send(c64Text("X"));
  const control = createC64Session(p.roms, p.session.snapshot());
  const storage = memoryStorage(), saves = c64Checkpoints(() => storage);
  for (let i = 0; i < 5; i++) {
    const expected = control.step();
    let actual;
    do {
      actual = p.session.stepUntilDrive(() => true);
      if (!actual) {
        const half = p.session.snapshot();
        const name = "At " + p.session.bus.clock;
        await saves.save(name, half);
        p.restore(await saves.restore(name));
        assert.deepEqual(p.session.snapshot(), half);
      }
    } while (!actual);
    assert.deepEqual(actual, expected);
    assert.deepEqual(p.session.snapshot(), control.snapshot());
  }
});

test("an NMI which redirected a stacked IRQ is consumed exactly once, including after a checkpoint", async () => {
  const p = await pair([]);
  const state = p.session.snapshot(), { board } = state, { hardware } = board;
  const cpu = { ...hardware.cpu, pendingInterrupt: "irq" as const };
  p.restore({ ...state, board: { ...board, hardware: { ...hardware, cpu } } });
  p.session.bus.setKey("Restore", true);
  p.session.bus.setKey("Restore", false);
  const reference = createC64Session(p.roms, p.session.snapshot());
  const entry = reference.step();
  assert.equal(entry.outcome, "accepted");
  assert.equal(entry.source, "nmi");
  let cut;
  do {
    assert.equal(p.session.stepUntilDrive(() => true), undefined);
    cut = p.session.snapshot();
  } while (cut.board.interrupted!.consumedNmi === null);
  const partial = cut.board.interrupted!;
  assert.throws(() => p.restore({ ...cut, board: { ...cut.board, interrupted: { ...partial, irq: [] } } }));
  assert.throws(() => p.restore({ ...cut, board: { ...cut.board, interrupted: {
    ...partial, cycles: partial.cycles.map(c => ({ ...c, address: c.address ^ 1 })),
  } } }));
  p.restore(cut);
  assert.deepEqual(p.session.step(), entry);
  assert.deepEqual(p.session.snapshot(), reference.snapshot());
});

test("the 1541 can step repeatedly through a VIC-II hold without duplicating held reads", async () => {
  const p = await pair([0x4c, 0, 0xc0], [0xea, 0x4c, 1, 0xc0]);
  const { bus } = p.session;
  bus.video.write(0x11, 0x1b);
  while (bus.clock < 51 * 63 + 11) p.session.step();
  p.debug.reset();
  assert.equal(bus.ready(), false);
  const control = createC64Session(p.roms, p.session.snapshot());
  const expected = control.step();
  assert.ok(expected.waits >= 40);
  for (let i = 0; i < 10; i++) {
    const clock = p.session.bus.drive!.clock;
    assert.equal(p.run("step").kind, "step");
    assert.equal(p.session.bus.drive!.clock, clock + 3);
    assert.ok(p.session.bus.interrupted);
    if (i === 6) p.restore(p.session.snapshot());
  }
  assert.deepEqual(p.session.step(), expected);
  assert.deepEqual(p.session.snapshot(), control.snapshot());
});
