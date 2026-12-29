import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { answerDisk } from "../machines/6809/coco/disk-fixture.js";
import { cocoBinary, cocoFileAt, cocoFileName, cocoFileRange, cocoFiles } from "../../site/interactive/coco-files.js";
import { createCocoFileStops } from "../../site/interactive/coco-file-stops.js";
import { createCocoDiskTrace } from "../../site/interactive/coco-disk-trace.js";
import { createCocoSession } from "../../site/interactive/coco-session.js";
import { stepCoco } from "../../src/machines/6809/coco/runtime.js";
import { ExternalRom, RomImage } from "../../src/machines/rom-image.js";

const directory = 0x13400, fat = 0x13300;
const files = (disk: Uint8Array) => cocoFiles(i => disk[i]!);

test("Disk BASIC clips fragmented ranges, skips track 17 and resolves only allocated bytes", () => {
  const disk = answerDisk();
  disk[directory + 13] = 33; disk[fat + 33] = 34; disk[fat + 34] = 1; disk[fat + 1] = 0xc3;
  const entries = files(disk), file = entries[0]!;
  assert.equal(file.name, "ANSWER.BAS"); assert.equal(file.type, 0); assert.equal(file.format, 0xff);
  assert.deepEqual(file.granules, [33, 34, 1]); assert.equal(file.length, 0x1413);
  assert.deepEqual(cocoFileRange(file, 0x8fe, 8), [
    { offset: 0x8fe, granule: 33, imageOffset: 0x131fe, length: 2 },
    { offset: 0x900, granule: 34, imageOffset: 0x14400, length: 6 },
  ]);
  assert.deepEqual(cocoFileRange(file, 0x1410, 8), [{ offset: 0x1410, length: 3, granule: 1, imageOffset: 0xb10 }]);
  for (const span of cocoFileRange(file, 0, file.length)) {
    for (const i of [0, span.length - 1]) {
      assert.deepEqual(cocoFileAt(entries, span.imageOffset + i), { file, offset: span.offset + i });
    }
  }
  for (const position of [0xb13, 0x13200, 0x143ff, -1, 0.5, 0x27600]) assert.equal(cocoFileAt(entries, position), undefined);
  for (const i of [NaN, -1, 1.5, file.length]) assert.deepEqual(cocoFileRange(file, i, 1), []);
  disk.set([1, 0], directory + 14);
  assert.equal(files(disk)[0]!.length, 21 * 256, "the last sector can be full");
});

test("Deleted and unused slots, cycles, broken links, duplicate names and cross-linked granules cannot claim bytes", () => {
  const disk = answerDisk();
  disk.copyWithin(directory + 64, directory, directory + 32);
  assert.equal(files(disk).length, 1, "stop at the first unused entry");
  disk[directory] = 0;
  assert.equal(files(disk).length, 0);
  disk[directory] = 65;
  for (const bad of [0, 68, 0xc0, 0xca, 0xff]) {
    disk[fat] = bad;
    assert.ok(files(disk)[0]!.problem);
    assert.equal(cocoFileAt(files(disk), 0), undefined);
  }
  disk[fat] = 0xc1;
  disk.set([1, 1], directory + 14); assert.equal(cocoFileAt(files(disk), 0), undefined);
  disk.set([0, 19], directory + 14);
  disk[directory + 32] = 0;
  disk[directory + 64 + 13] = 1; disk[fat + 1] = 0xc2;
  assert.equal(cocoFileAt(files(disk), 0), undefined);
  disk[directory + 64] = 66; disk[fat + 1] = 0;
  assert.equal(cocoFileAt(files(disk), 0), undefined);
  assert.equal(cocoFileAt(files(disk), 0x900), undefined);
});

test("Machine-code headers can cross a sector and point to independent LOADM segments", () => {
  const disk = answerDisk();
  disk.set([2, 0, 0, 0, 10], directory + 11); disk[fat] = 0xc2;
  disk.set([0, 0, 250, 0x50, 0], 0);
  disk.set([0, 0, 1, 0x60, 0, 0x39, 0xff, 0, 0, 0x60, 0], 255);
  const parse = () => cocoBinary(files(disk)[0]!, i => disk[i]!);
  assert.deepEqual(parse(), { records: [{ offset: 5, length: 250, address: 0x5000 },
    { offset: 260, length: 1, address: 0x6000 }], exec: 0x6000 });
  disk[261] = 0xfe; assert.equal(parse(), undefined);
  disk[261] = 0xff; disk[directory + 15] = 9; assert.equal(parse(), undefined);
  disk[directory + 15] = 10; disk[directory + 12] = 0xff; assert.equal(parse(), undefined);
});

test("File stops require real DATA reads and committed writes, resolve the mounted name again and survive a restore", () => {
  const session = createCocoSession(), stops = createCocoFileStops();
  const read = { name: "ANSWER.BAS", offset: 0, direction: "read", enabled: true } as const;
  const write = { ...read, direction: "write" } as const;
  assert.equal(cocoFileName("answer.bas"), read.name);
  assert.deepEqual(stops.decode(JSON.stringify([read, write, null, { ...read, offset: -1 }, { ...write, name: "BAD.NAME" },
    { ...write, offset: 68 * 9 * 256 }, { ...write, enabled: 1 }, { ...read, direction: "seek" }])), [read, write]);
  assert.deepEqual(stops.decode("{"), []);
  const tick = () => session.machine.disk.advanceBoardTicks(session.machine.disk.ticksUntilEvent());
  function observe() {
    session.diskTrace.observe(stepCoco(session.machine));
    return stops.match(session.diskTrace);
  }
  const image = answerDisk();
  session.mountDisk("test.dsk", image); stops.set([read, write]);
  const disk = session.machine.disk;
  disk.write(0, 0x29); disk.write(11, 0); assert.equal(observe(), undefined);
  disk.write(8, 0x80); tick(); tick();
  const pending = session.snapshot();
  assert.equal(session.diskTrace.directory()![0]!.name, read.name);
  assert.deepEqual(session.snapshot(), pending);
  assert.equal(disk.read(11), 0x31); assert.match(observe()!.detail, /read · ANSWER.BAS.*\$31/);
  assert.equal(session.diskTrace.buffer(0), undefined, "a port alone gives no ROM buffer");
  disk.read(11); assert.equal(observe(), undefined, "a second read cannot consume the same byte");
  session.restore(pending); session.machine.disk.read(11);
  assert.equal(observe()?.name, read.name);
  stops.set([{ ...read, enabled: false }]); assert.equal(stops.match(session.diskTrace), undefined);
  session.powerOn(); stops.set([read, write]);
  const target = session.machine.disk;
  target.writableCopy(); target.write(0, 0x29); target.write(8, 0xa0); tick();
  target.write(11, 0x42); assert.equal(observe(), undefined); assert.equal(target.imageByte(0), 0x31);
  tick(); tick(); assert.match(observe()!.detail, /write · ANSWER.BAS.*\$42/);
  assert.equal(target.imageByte(0), 0x42);
  target.write(8, 0xd0); image[directory] = 66;
  session.mountDisk("test.dsk", image);
  target.write(8, 0x80); tick(); tick(); target.read(11);
  assert.equal(observe(), undefined, "a different file occupies the old sector");
});

test("A LOADM stop requires the observed payload path and matching code in upper RAM, even for an unchanged byte", async () => {
  const image = answerDisk();
  image.set([2, 0, 0, 0, 11], directory + 11);
  image.set([0, 0, 1, 0x50, 0, 0x39, 0xff, 0, 0, 0x50, 0]);
  // Give the observer a two-byte reference instruction. The CPU runs in RAM.
  const reference = new Uint8Array(8192);
  reference.set([0xa7, 0x84], 0x1004); // STA ,X
  const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const identity = { size: reference.length, sha256: hash(reference) };
  const dos = new ExternalRom(identity, await RomImage.verify(reference, identity, async bytes => hash(bytes)));
  const session = createCocoSession(null, null, null, 64);
  session.mountDisk("test.dsk", image);
  session.machine.memory.write(0xffdf, 0);
  session.machine.ram.write(0x6000, 0x39);
  const state = session.snapshot(), { hardware } = state;
  const cpu = { ...hardware.cpu, pc: 0xd004, x: 0x6000, y: 1, a: 0x39, b: 0x39 };
  const segment = { target: 0x6000, length: 1, relocation: 0x1000 };
  const pending = { imageOffset: 5, buffer: 0x0cda, value: 0x39, next: 0xd004 };
  const stops = createCocoFileStops();
  const point = { name: "ANSWER.BAS", offset: 5, direction: "load", enabled: true };
  stops.set(stops.decode(JSON.stringify([point])));
  function store(opcode: number, loadm = { runs: [], segment, pending }) {
    session.restore({ ...state, hardware: { ...hardware, cpu } });
    const machine = session.machine;
    machine.ram.write(cpu.pc, opcode); machine.ram.write(cpu.pc + 1, 0x84);
    const trace = createCocoDiskTrace({ ...machine, dos }, { spans: [], loadm });
    trace.observe(stepCoco(machine));
    return stops.match(trace);
  }
  assert.match(store(0xa7)!.detail, /LOADM .*\$39 .*RAM \$6000 .*\+\$1000/);
  assert.equal(store(0xe7), undefined, "STB ,X writes the same byte from a different instruction");
  assert.equal(store(0xa7, { runs: [], segment, pending: { ...pending, next: 0xcfff } }), undefined);
  assert.equal(store(0xa7, { runs: [], segment: { ...segment, relocation: 0 }, pending }), undefined, "wrong header target");
});

test("Damaged Drive 0 evidence cannot replace the paused machine or escape a sector", () => {
  const session = createCocoSession(); session.mountDisk("test.dsk", answerDisk());
  const state = session.snapshot();
  const span = { imageOffset: 0, address: 0x600, length: 256, direction: "read" };
  const load = { imageOffset: 5, buffer: 0x605, address: 0x5000, logical: 0x5000, relocation: 0, length: 252 };
  for (const diskTrace of [{ spans: [{ ...span, imageOffset: 1 }] }, { spans: [{ ...span, address: 0x7fff }] },
    { spans: [], loadm: { runs: [load] } }, { spans: [], loadm: { runs: [{ ...load, length: 1, stack: 0x8000 }] } },
    { spans: [], loadm: { runs: [], pending: { imageOffset: 5, buffer: 0x605, value: 0, next: 0xd004 } } },
    { spans: [], outgoing: { imageOffset: 0, address: 0x600, value: 256 } }, { spans: [], incoming: { imageOffset: -1, value: 1 } }]) {
    assert.throws(() => session.restore({ ...state, diskTrace }));
    assert.deepEqual(session.snapshot(), state);
  }
});
