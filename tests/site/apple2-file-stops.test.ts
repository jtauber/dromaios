import assert from "node:assert/strict";
import { test } from "node:test";
import { Cpu6502 } from "../../src/components/cpus/generated/6502-cpu.js";
import { Dos33Disk } from "../../src/components/devices/dos33-disk.js";
import { apple2DebugLocation } from "../../site/interactive/apple2-debugger.js";
import { createApple2ChangeLog } from "../../site/interactive/apple2-change-log.js";
import { createApple2DiskActivity } from "../../site/interactive/apple2-disk-activity.js";
import { createApple2DiskTrace } from "../../site/interactive/apple2-disk-trace.js";
import { apple2FileAt, decodeFileStops, describeFileStop } from "../../site/interactive/apple2-file-stops.js";
import { createApple2Session } from "../../site/interactive/apple2-session.js";
import { checkBloadState } from "../../site/interactive/dos33-bload.js";

const point = { name: "ANSWER", offset: 6, direction: "field", enabled: true } as const;

test("saved stops retain exact file positions and enabled states, ignoring malformed entries", () => {
  const other = { name: "/DISK/FOLDER/A.B", offset: 0x102, direction: "write", enabled: false };
  assert.deepEqual(decodeFileStops(JSON.stringify([point, null, other, ...[
    { direction: "exec" }, { name: "" }, { name: "A " }, { name: "/DISK" }, { name: "/DISK//X" },
    { offset: -1 }, { offset: 1.1 }, { offset: 0x1000000 }, { enabled: 1 },
  ].map(item => ({ ...point, ...item }))])), [point, other]);
  assert.equal(describeFileStop(point), "field ANSWER +$06");
  const sector = { ...other, direction: "sector" };
  assert.deepEqual(decodeFileStops(JSON.stringify([sector, { ...sector, name: "ANSWER" }])), [sector]);
  const load = { ...point, name: "PICTURE", offset: 4, direction: "bload" } as const;
  assert.deepEqual(decodeFileStops(JSON.stringify([load, { ...load, offset: 3 }, { ...load, offset: 0x10003 },
    { ...load, name: "/DISK/PICTURE" }])), [load]);
  assert.deepEqual(decodeFileStops("{"), []);
});

function example(name: string) {
  const image = new Uint8Array(Dos33Disk.size);
  image.set([17, 15], 0x11001);
  image.set([35, 16, 0, 1], 0x11034);
  image.set([12, 6, 2, ...Array.from(name.padEnd(30), c => c.charCodeAt(0) | 128), 2, 0], 0x11f0b);
  image.set([1, 0], 0xc60c);
  image.set([12, 0, 11, 8, 10, 0, 0xba], 0x1000);
  return image;
}

test("Watch BLOAD requires the completed sector, its buffer read and a matching DOS store on the same disk", () => {
  const image = example("PICTURE");
  image[0x11f0d] = 4;
  image.set([0, 0x44, 2, 0, 0xdc, 0], 0x1000);
  const { machine } = createApple2Session(), files = createApple2DiskTrace();
  machine.disk.install(new Uint8Array(256));
  files.setPoints([{ name: "PICTURE", offset: 4, direction: "bload", enabled: true }]);
  function put(address: number, ...bytes: number[]) {
    bytes.forEach((value, i) => machine.ram.write(address + i, value));
  }
  function step(pc: number) {
    const state = machine.cpu.snapshot();
    machine.cpu = new Cpu6502(machine.memory, { ...state, pc, sp: 0xfd, y: 4, flags: { ...state.flags, c: false } });
    return files.observe(machine, machine.cpu.step());
  }
  // Return from RWTS after restoring inside the driver. T1 S0 was read into $9600.
  put(0x03d9, 0x4c, 0xb5, 0xb7);
  put(0xb7b5, 8, 0x78, 0x20, 0, 0xbd, 0xb0, 3, 0x28, 0x18, 0x60, 0x28, 0x38, 0x60);
  put(0xb090, 0x20, 0xb5, 0xb7);
  put(0xb7e8, 1, 0x60, 1, 0, 1, 0, 0, 0, 0, 0x96, 0, 1, 1);
  put(0xb5cb, 0, 0x96);
  put(0x1fe, 0x92, 0xb0);
  put(0x42, 0, 0x96);
  put(0xaa72, 0, 0x7d);
  put(0x7d00, 0xdc); // A real store counts even if RAM already contains the byte.
  put(0xbee8, 0xb1, 0x42, 0x91, 0x48);
  for (const scenario of ["incomplete", "remount", "different destination", "same value"]) {
    machine.disk.insert(new Dos33Disk(image));
    files.connect(machine, true);
    put(0x48, 0xe8, 0xb7);
    put(0x9600, ...image.slice(0x1000, 0x1100));
    if (scenario === "incomplete") put(0x96ff, 1);
    assert.equal(step(0xb7be), undefined);
    put(0x48, 0xfc, scenario === "different destination" ? 0x7b : 0x7c);
    assert.equal(step(0xbee8), undefined);
    if (scenario === "remount") {
      machine.disk.insert(new Dos33Disk(image));
      files.connect(machine);
    }
    const hit = step(0xbeea);
    if (scenario === "same value") {
      assert.equal(hit?.address, 0x7d00);
      assert.equal(hit?.bload?.buffer, 0x9604);
      const saved = files.bload.snapshot()!;
      checkBloadState(saved, [...image]);
      saved.runs[0]!.length = 3; // Beyond EOF.
      assert.throws(() => checkBloadState(saved, [...image]), /Invalid DOS 3.3 BLOAD/);
    } else {
      assert.equal(hit, undefined, scenario);
      assert.equal(files.bload.destination(16, 4), undefined);
    }
  }
});

test("Watch BLOAD follows physical Language Card writes even behind ROM and ignores discarded stores", () => {
  const image = example("PICTURE");
  image[0x11f0d] = 4;
  image.set([0, 0x44, 2, 0, 0xdc, 0x20], 0x1000);
  const { machine } = createApple2Session(), files = createApple2DiskTrace();
  const log = createApple2ChangeLog(machine);
  log.recording = false;
  machine.disk.install(new Uint8Array(256));
  machine.disk.insert(new Dos33Disk(image));
  files.connect(machine);
  files.setPoints([4, 5].map(offset => ({ name: "PICTURE", offset, direction: "bload", enabled: true })));
  const { ram, memory } = machine;
  // Resume with a two-byte binary in the file buffer, relocated to $DFFF.
  const start = { name: "PICTURE", header: 0x4400, length: 2, runs: [], sector: { index: 16, buffer: 0x9600, offset: 0 } };
  image.slice(0x1000, 0x1100).forEach((value, i) => ram.write(0x9600 + i, value));
  ram.write(0x42, 0); ram.write(0x43, 0x96);
  ram.write(0xaa72, 0xff); ram.write(0xaa73, 0xdf);
  ram.write(0x48, 0xfb); ram.write(0x49, 0xdf);
  [0xb1, 0x42, 0x91, 0x48].forEach((byte, i) => ram.write(0xbee8 + i, byte));
  function step() {
    const record = log.capture(() => machine.cpu.step());
    return files.observe(machine, record, log.memoryWrites(record));
  }
  function copy(y: number) {
    machine.cpu = new Cpu6502(memory, { ...machine.cpu.snapshot(), pc: 0xbee8, y });
    assert.equal(step(), undefined);
    return step();
  }
  for (const [bank, enable] of [["bank2", 0xc081], ["bank1", 0xc089]] as const) {
    files.bload.reset(start);
    memory.read(enable + 1); // ROM reads, RAM protected.
    machine[bank].write(0xfff, 0xdc);
    assert.equal(copy(4), undefined);
    assert.equal(files.bload.destination(16, 4), undefined);
    memory.read(enable); memory.read(enable);
    assert.equal(copy(4)?.bload?.bank, bank); // Accepted, even though the value was already there.
    const saved = files.bload.snapshot()!;
    checkBloadState(saved, [...image]);
    files.bload.reset(saved);
    assert.equal(copy(5)?.bload?.bank, "upper");
    assert.equal(files.bload.source(bank, 0xdfff)?.offset, 4);
    assert.equal(files.bload.source("upper", 0xe000)?.offset, 5);
    assert.equal(apple2DebugLocation(machine, 0xe000).space, "rom");
    const complete = files.bload.snapshot()!;
    checkBloadState(complete, [...image]);
    assert.equal(complete.runs.length, 2);
    saved.runs[0]!.length = 2;
    assert.throws(() => checkBloadState(saved, [...image]), /Invalid DOS 3.3 BLOAD/);
    complete.runs[1]!.bank = bank;
    assert.throws(() => checkBloadState(complete, [...image]), /Invalid DOS 3.3 BLOAD/);
  }
  log.dispose();
});

test("a field stop follows the name across disk changes, fires only at the checksum and has no inferred buffer", () => {
  const { machine } = createApple2Session();
  const files = createApple2DiskTrace(), activity = createApple2DiskActivity(4, files.verified);
  const first = new Dos33Disk(example("ANSWER")), other = new Dos33Disk(example("OTHER"));
  machine.disk.install(new Uint8Array(256));
  machine.disk.read(9); machine.disk.read(3); machine.disk.read(5); // Motor on, two half-steps to T1.
  [0xad, 0xec, 0xc0, 0x4c, 0, 2].forEach((byte, i) => machine.ram.write(0x200 + i, byte));
  machine.cpu = new Cpu6502(machine.memory, { ...machine.cpu.snapshot(), pc: 0x200 });
  files.setPoints([point]);
  function scan(disk: Dos33Disk) {
    machine.disk.insert(disk);
    files.connect(machine); activity.connect(machine.disk);
    assert.equal(files.hit, undefined);
    for (let i = 0; i < 420; i++) {
      machine.disk.advanceCpuClocks(32);
      for (let j = 0; j < 2; j++) {
        const step = activity.capture(apple2DebugLocation(machine), () => machine.cpu.step());
        const hit = files.observe(machine, step);
        if (hit) {
          assert.equal(activity.latestData?.number, activity.count);
          assert.equal(hit.record.before.pc, 0x200);
          assert.equal(hit.address, undefined);
          return [hit.index, hit.byte, hit.value];
        }
      }
    }
  }
  assert.deepEqual(scan(first), [16, 6, 0xba]);
  assert.equal(scan(other), undefined);
  assert.deepEqual(scan(first), [16, 6, 0xba]);
  files.setPoints([{ ...point, enabled: false }]);
  assert.equal(scan(other), undefined);
  assert.equal(scan(first), undefined);
});

test("a pending allocation needs the active DOS buffer, matching first list and dirty data pointer", () => {
  const image = [...example("ANSWER")];
  image[0xc60c] = 0;
  const { machine } = createApple2Session();
  function put(address: number, ...bytes: number[]) {
    bytes.forEach((value, i) => machine.ram.write(address + i, value));
  }
  put(0xb5c9, 0, 0x97, 0, 0x96);
  put(0xb5d1, 12, 6, 12, 6, 0xc2, 1, 0);
  put(0x970c, 1, 0); put(0x9600, 12, 0);
  const write = { machine, buffer: 0x9600 };
  assert.equal(apple2FileAt(image, 16, 6), undefined);
  assert.deepEqual(apple2FileAt(image, 16, 6, write), { name: "ANSWER", offset: 6, pending: true });
  assert.equal(apple2FileAt(image, 16, 14, write), undefined);
  assert.equal(apple2FileAt(image, 16, 6, { machine, buffer: 0x9500 }), undefined);
  for (const address of [0xb5d3, 0xb5d5, 0xb5d6, 0x970c]) {
    const value = machine.ram.read(address);
    put(address, 0);
    assert.equal(apple2FileAt(image, 16, 6, write), undefined);
    put(address, value);
  }
});
