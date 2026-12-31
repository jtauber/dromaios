import assert from "node:assert/strict";
import { test } from "node:test";
import { Dos33Disk } from "../../src/components/devices/dos33-disk.js";
import { Cpu6502 } from "../../src/components/cpus/generated/6502-cpu.js";
import { createApple2DiskTrace } from "../../site/interactive/apple2-disk-trace.js";
import { checkMliState, createApple2Mli, decodeMliStops } from "../../site/interactive/apple2-mli.js";
import { matchProdosWatch, prodosChanges, prodosLayout, validProdosChanges } from "../../site/interactive/apple2-prodos-changes.js";
import { prodosWriteBuffer } from "../../site/interactive/apple2-disk-buffers.js";
import { matchesWrite, validProdosWrites } from "../../site/interactive/apple2-prodos-writes.js";
import { prodosDelivery, type ProdosReadTrace } from "../../site/interactive/apple2-prodos-read.js";
import { softwareDiskLocation } from "../../site/interactive/apple2-software-walkthrough.js";
import { prodosCatalogue, prodosFileLocation, prodosPosition, prodosSector, prodosSparsePointer } from "../../site/interactive/prodos-catalogue.js";
import { prodosRows, prodosSelection } from "../../site/interactive/apple2-prodos.js";
import { apple2FileAt } from "../../site/interactive/apple2-file-stops.js";
import { createApple2Session } from "../../site/interactive/apple2-session.js";
import { prodosAllocation, prodosOpenFile, prodosTransferRanges, validProdosAllocation } from "../../site/interactive/apple2-prodos-transfer.js";

function example(reverse = false) {
  const image = new Array<number>(143360).fill(0);
  function put(block: number, at: number, ...bytes: number[]) {
    for (const byte of bytes) {
      image[prodosSector(block, at >> 8) * 256 + at % 256] = byte & 255;
      at++;
    }
  }
  function entry(block: number, at: number, name: string, type: number, key: number, used: number, size: number) {
    put(block, at, type * 16 + name.length, ...Array.from(name, c => c.charCodeAt(0)));
    put(block, at + 16, type === 13 ? 15 : 6, key, key >> 8, used, 0, size, size >> 8, size >> 16);
    put(block, at + 30, 0xe3, 0, 0x80);
  }
  put(2, 2, 3, 0, 0xf4, 68, 73, 83, 75);
  put(2, 35, 39, 13, 3, 0, 6, 0, 24, 1);
  put(3, 0, 2);
  put(6, 1, 0x20); // Block 10 is free, most significant bit first.
  entry(2, reverse ? 238 : 43, "ONE", 1, 28, 1, 48);
  entry(2, reverse ? 43 : 238, "TWO", 2, 30, 3, 1024);
  put(30, 0, 29, 23);
  put(30, 257, 1); // The high byte of block 279.
  entry(3, 4, "SUB", 13, 7, 1, 512);
  put(7, 4, 0xe3, 83, 85, 66);
  put(7, 35, 39, 13, 1);
  entry(7, 43, "THREE", 3, 8, 3, 0x20201);
  put(8, 1, 9);
  put(9, 1, 14);
  return { image, put };
}

test("ProDOS watches distinguish the two paths of a rename from the blocks that follow the slot", () => {
  const { image, put } = example();
  const layout = () => prodosLayout(prodosCatalogue(image)!);
  const original = layout()!;
  put(29, 0, 0xda);
  assert.equal(prodosChanges(original, layout()!), undefined); // A data write has its own file-byte stop.
  put(2, 239, 78, 69, 87); // TWO → NEW, same slot and key.
  const renamed = layout()!, changes = prodosChanges(original, renamed)!;
  assert.ok(validProdosChanges(changes));
  assert.deepEqual(changes.blocks.map(b => b.block), [29, 30, 279]);
  for (const path of ["/DISK/TWO", "/DISK/NEW"]) {
    assert.match(matchProdosWatch({ phase: "filename", path }, changes)!, /TWO.*NEW/);
  }
  assert.equal(matchProdosWatch({ phase: "filename", path: "/DISK/SUB/NEW" }, changes), undefined);
  assert.equal(matchProdosWatch({ phase: "block", volume: "/OTHER", block: 279 }, changes), undefined);
  assert.match(matchProdosWatch({ phase: "block", volume: "/DISK", block: 279 }, changes)!, /NEW.*0200/);
  assert.equal(validProdosChanges({ ...changes, blocks: [{ ...changes.blocks[0]!, block: 280 }] }), false);
  put(2, 239, 79, 78, 69); // Duplicate ONE.
  assert.equal(layout(), undefined);
  put(2, 239, 84, 87, 79);
  put(30, 0, 28); // Shared with ONE.
  assert.equal(layout(), undefined);
});

test("ProDOS watch settings require an exact path or a volume and an in-range block", () => {
  const name = { phase: "filename", path: "/DISK/SUB/ONE", enabled: true };
  const block = { phase: "block", volume: "/DISK", block: 0, enabled: false };
  const saved = [name, block, { ...name, path: "ONE" }, { ...name, path: "/DISK//ONE" },
    { ...block, block: -1 }, { ...block, block: 280 }, { ...block, volume: "/DISK/SUB" }, null];
  assert.deepEqual(decodeMliStops(JSON.stringify(saved)), [name, block]);
});

test("ProDOS confirms the entire sector in the driver's mapped bank before attributing a write", () => {
  const { machine } = createApple2Session(), { ram, bank1, memory } = machine;
  machine.cpu = new Cpu6502(memory, { ...machine.cpu.snapshot(), pc: 0xd5e2 });
  memory.read(0xc088);
  [0xbd, 0x8e, 0xc0].forEach((b, i) => bank1.write(0x5df + i, b));
  [2, 0x60, 0, 0xdd, 0, 1].forEach((b, i) => ram.write(0x42 + i, b));
  const bytes = Array(256).fill(0);
  bytes[255] = 123;
  const write = { track: 32, sector: 14, bytes };
  assert.equal(prodosWriteBuffer(machine, write), undefined);
  bank1.write(0xdff, 123);
  assert.equal(prodosWriteBuffer(machine, write), 0xdd00);
  assert.equal(prodosWriteBuffer(machine, { ...write, track: 31 }), undefined);
  ram.write(0x42, 1);
  assert.equal(prodosWriteBuffer(machine, write), undefined);
  ram.write(0x42, 2);
  memory.read(0xc080);
  assert.equal(prodosWriteBuffer(machine, write), undefined);
});

test("CREATE identifies a seedling before publication only for a cleared block with a unique new reservation", () => {
  const { machine } = createApple2Session(), { image, put } = example();
  put(6, 1, 0x30); // Blocks 10 and 11 are free on disk.
  const layout = prodosLayout(prodosCatalogue(image)!)!;
  const mli = createApple2Mli();
  function role(half: number, kind = 1, buffer = 0xdc00) {
    const active = { command: 0xc0, pc: 0x4400, sp: 255, params: 0x4600, path: "/DISK/NEW",
      input: [7, 0, 4, 195, 6, 0, 112, kind, 0, 0, 0, 0], mark: 0, sample: [] };
    mli.reset({ active, layout, prefix: "", files: [] });
    const sector = prodosSector(10, half);
    const write = { track: sector >> 4, sector: sector & 15, bytes: Array(256).fill(0) };
    return mli.sectorWritten(machine, write, write.bytes, buffer + half * 256)!.role;
  }
  const { bank1 } = machine;
  bank1.write(0xa01, 0x30); // No change yet.
  assert.equal(role(0), "Unclassified");
  bank1.write(0xa01, 0); // Ambiguous.
  assert.equal(role(0), "Unclassified");
  bank1.write(0xa01, 0x20); // Wrong block.
  assert.equal(role(0), "Unclassified");
  bank1.write(0xa01, 0x10); // Only block 10 reserved.
  assert.equal(role(0), "Data");
  assert.equal(role(1), "Data");
  assert.equal(role(0, 13), "Unclassified");
  assert.equal(role(0, 1, 0x8400), "Unclassified");
  bank1.write(0xdff, 1);
  assert.equal(role(0), "Unclassified");
});

test("MLI sector stops count identical rewrites and distinguish repeated halves across a checkpoint", () => {
  const { machine } = createApple2Session(), { image } = example();
  const mli = createApple2Mli(), layout = prodosLayout(prodosCatalogue(image)!)!;
  const path = "/DISK/TWO";
  const active = { command: 0xc1, pc: 0x4400, sp: 255, params: 0x4600, input: [1, 0, 4], path, mark: 0, sample: [] };
  mli.reset({ active, layout, prefix: "", files: [] });
  const index = prodosSector(30, 0), block = { track: index >> 4, sector: index & 15, bytes: Array(256).fill(1) };
  const stop = { phase: "write" as const, command: 0xc1, number: 2, index, enabled: true, role: "Index" as const, path };
  const points = decodeMliStops(JSON.stringify([stop, { ...stop, number: 0 }, { ...stop, index: 560 },
    { ...stop, role: "Unknown" }, { ...stop, changedOnly: 1 }, { ...stop, number: undefined }]));
  assert.deepEqual(points, [stop]);
  mli.setPoints(points);
  machine.clock.advance(4);
  const first = mli.sectorWritten(machine, block, Array(256).fill(0), 0xdc00)!;
  assert.equal(first.changed, 256);
  assert.equal(first.sample.length, 8);
  assert.equal(mli.reason, undefined);
  const saved = mli.snapshot()!;
  checkMliState(saved);
  mli.reset(structuredClone(saved));
  machine.clock.advance(4);
  const second = mli.sectorWritten(machine, block, block.bytes, 0xdc00)!;
  assert.equal(saved.active!.writes!.length, 1);
  assert.match(mli.reason!, /DESTROY.*#2.*Index block 30.*Identical rewrite/);
  assert.equal(matchesWrite({ ...stop, changedOnly: true }, second), false);
  assert.equal(matchesWrite({ ...stop, role: "Directory" }, second), false);
  assert.equal(matchesWrite({ ...stop, index: index + 1 }, second), false);
  assert.ok(validProdosWrites([first, second]));
  for (const bad of [{ ticks: first.ticks }, { number: 4 }, { buffer: 0xc000 }, { changed: 1 }, { index: -1 }]) {
    assert.throws(() => checkMliState({ ...saved, active: { ...active, writes: [first, { ...second, ...bad }] } }));
  }
});

test("ProDOS sector stops require a successful slot-6 read and every byte of the correct half", () => {
  const { machine } = createApple2Session(), trace = createApple2DiskTrace();
  const { image, put } = example();
  put(29, 0, 0x41);
  put(29, 255, 0x42, 0x43);
  machine.disk.install(new Uint8Array(256));
  machine.disk.insert(new Dos33Disk(Uint8Array.from(image)));
  trace.connect(machine, true);
  const name = "/DISK/TWO";
  trace.setPoints([{ name, offset: 0, direction: "read", enabled: true },
    { name, offset: 0, direction: "sector", enabled: true }, { name, offset: 256, direction: "sector", enabled: true }]);
  const { ram, bank1, memory } = machine;
  memory.read(0xc088);
  [0xbd, 0x88, 0xc0, 0x60].forEach((b, i) => bank1.write(0xf0 + i, b));
  for (const at of [0x21, 0x2b]) [0x20, 0x38, 0xd0].forEach((b, i) => bank1.write(at + i, b));
  [1, 0x60, 4, 0x70, 29, 0].forEach((b, i) => ram.write(0x42 + i, b));
  ram.write(0x7004, 0x41);
  function returned(caller = 0xd024, carry = false) {
    ram.write(0x1fe, (caller - 1) & 255); ram.write(0x1ff, 0xd0);
    const state = machine.cpu.snapshot();
    machine.cpu = new Cpu6502(memory, { ...state, pc: 0xd0f3, sp: 0xfd, flags: { ...state.flags, c: carry } });
    return trace.observe(machine, machine.cpu.step());
  }
  assert.equal(returned(), undefined); // The last byte has not arrived.
  ram.write(0x7103, 0x42);
  assert.equal(returned(0xd024, true), undefined);
  assert.equal(returned(0xd025), undefined);
  ram.write(0x42, 2);
  assert.equal(returned(), undefined);
  ram.write(0x42, 1);
  bank1.write(0x22, 0x39);
  assert.equal(returned(), undefined);
  bank1.write(0x22, 0x38);
  assert.equal(trace.rwts.reads.length, 0);
  const first = returned()!;
  assert.deepEqual([first.point.direction, first.address, first.value], ["sector", 0x7004, 0x41]);
  ram.write(0x45, 0x71); ram.write(0x7104, 0x43);
  const second = returned(0xd02e)!;
  assert.deepEqual([second.point.direction, second.address, second.value], ["sector", 0x7104, 0x43]);
  assert.deepEqual(trace.rwts.reads.map(r => [r.driver, r.track * 16 + r.sector]), [
    ["ProDOS", prodosSector(29, 0)], ["ProDOS", prodosSector(29, 1)],
  ]);
});

test("ProDOS needs an observed copy for a cache hit and both sector returns for a direct block", () => {
  const trace: ProdosReadTrace = { buffer: 0x8400, cached: 29, sectors: [], copies: [] };
  assert.equal(prodosDelivery(trace, 29, 0, 0x7000, 2), undefined);
  trace.copies.push({ source: 0x8400, address: 0x7000, length: 2, sectorCount: 0 });
  assert.deepEqual(prodosDelivery(trace, 29, 1, 0x7001, 1), { kind: "cache", source: 0x8401 });
  assert.equal(prodosDelivery(trace, 29, 0, 0x7000, 3), undefined);
  trace.sectors.push({ index: prodosSector(279, 0), buffer: 0x7002 });
  assert.equal(prodosDelivery(trace, 279, 512, 0x7002, 512), undefined);
  trace.sectors.push({ index: prodosSector(279, 1), buffer: 0x7102 });
  assert.deepEqual(prodosDelivery(trace, 279, 512, 0x7002, 512), { kind: "sector", source: 0x7002 });
});

test("a cache source requires both data sectors and identifies one execution of the OPEN site", () => {
  const { machine } = createApple2Session(), { image, put } = example();
  put(28, 511, 0x43);
  const volume = prodosCatalogue(image)!;
  const open = { ref: 1, path: "/DISK/ONE", buffer: 0x800, mark: 0 };
  [1, 0x60, 0, 0, 2, 0, 2, 1, 0, 0, 0, 0, 28, 0, 0, 0, 28, 0, 0, 0, 0, 48, 0, 0]
    .forEach((b, i) => machine.bank1.write(0x800 + i, b));
  const input = [3, 0, 4, 0, 8, 0];
  const call = { pc: 0x200, sp: 0xff, command: 0xc8, params: 0x400, input, path: open.path, mark: 0, sample: [],
    result: { error: 0, output: [3, 0, 4, 0, 8, 1], sample: [] } };
  const read: ProdosReadTrace = { buffer: 0x800, sectors: [], copies: [] };
  const capture = () => prodosAllocation(machine, image, volume, call, open, read)!;
  const half = (n: number) => ({ index: prodosSector(28, n), buffer: 0x800 + n * 256 });
  read.sectors.push({ index: prodosSector(2, 0), buffer: 0xdc00 }, half(0));
  assert.equal(capture().cache, undefined);
  read.sectors.push(half(1));
  assert.equal(capture().cache, undefined); // The last byte no longer agrees.
  machine.ram.write(0x9ff, 0x43);
  const filled = capture().cache!.fill!;
  assert.deepEqual([filled.command, filled.pc, filled.block, filled.buffer], [0xc8, 0x200, 28, 0x800]);
  read.sectors.push(half(0));
  assert.equal(capture().cache, undefined);

  const at = (ticks: number) => ({ ...call, allocation: { ...capture(), cache: { fill: { ...filled, ticks } } } });
  const state = { files: [open], prefix: "", history: [at(200), at(100)] };
  checkMliState(state);
  const mli = createApple2Mli();
  mli.reset(state);
  assert.equal(mli.fillCall({ ...filled, ticks: 100 }), state.history[1]);
  assert.equal(mli.fillCall({ ...filled, ticks: 99 }), undefined);
  for (const change of [{ pc: 0x201 }, { command: 0xca }, { ticks: -1 }, { block: 280 }, { buffer: 0x900 }]) {
    assert.throws(() => checkMliState({ ...state, history: [{ ...call,
      allocation: { ...capture(), cache: { fill: { ...filled, ...change } } } }] }), /Invalid ProDOS/);
  }

  // A raw sector read can reuse an open file's buffer between MLI calls.
  mli.reset({ ...state, files: [{ ...open, fill: filled }] });
  machine.ram.write(0x600, 0xea);
  machine.cpu = new Cpu6502(machine.memory, { ...machine.cpu.snapshot(), pc: 0x600 });
  const record = machine.cpu.step();
  const sector = { number: 1, track: 0, sector: 0, bytes: image.slice(0, 256), driver: "ProDOS" };
  mli.observe(machine, record, { ...sector, buffer: 0xa00 });
  assert.equal([...mli.files][0]!.fill, filled);
  mli.observe(machine, record, { ...sector, buffer: 0x9ff });
  assert.equal([...mli.files][0]!.fill, undefined);
});

test("pending sapling pointers must agree with the open file, directory slot and driver block", () => {
  const { machine } = createApple2Session(), { image } = example();
  const volume = prodosCatalogue(image)!;
  const open = { ref: 1, path: "/DISK/ONE", buffer: 0x800, mark: 0, eof: 1025 };
  const record = (offset: number, value: number) => machine.bank1.write(0x800 + offset, value);
  // Reference 1 on slot 6, directory block 2 slot 2, key 31, writing block 256.
  [1, 0x60, 0, 0, 2, 0, 2, 2, 0, 0, 0, 0, 31, 0, 31, 0, 0, 1, 0, 2, 0, 1, 4, 0].forEach((b, i) => record(i, b));
  machine.ram.write(0xa00, 28);
  machine.ram.write(0xb01, 1);
  const hit = () => apple2FileAt(image, prodosSector(256, 0), 0, { machine, buffer: open.buffer, flushing: open });
  assert.deepEqual(hit(), { name: open.path, offset: 512, pending: true });
  record(16, 1);
  assert.equal(hit(), undefined);
  record(16, 0);
  record(6, 3);
  assert.equal(hit(), undefined);
  record(6, 2);
  for (const block of [1, 2, 6, 29, 31, 256, 280]) {
    machine.ram.write(0xa02, block & 255);
    machine.ram.write(0xb02, block >> 8);
    assert.equal(prodosOpenFile(machine, volume, open), undefined);
    assert.equal(hit(), undefined);
  }
});

test("a zero pointer is distinct from a pending allocation, an unused pointer and a damaged index", () => {
  const { machine } = createApple2Session(), { image, put } = example();
  put(2, 238 + 21, 0, 6, 0);
  const volume = prodosCatalogue(image)!;
  const file = volume.files.find(item => item.path === "/DISK/TWO")!;
  const open = { ref: 2, buffer: 0x8400, mark: 1024, eof: 1536, path: file.path };
  const input = [4, 2, 0, 0x70, 0, 2, 0, 0];
  const call = { pc: 0x200, sp: 0xff, command: 0xca, params: 0x400, input, path: file.path, mark: open.mark, sample: [] };
  assert.equal(prodosSparsePointer(file, 1024), prodosSector(30, 0) * 256 + 2);
  assert.equal(prodosSparsePointer(file, 1023), undefined);
  assert.equal(prodosSparsePointer(file, 1536), undefined);
  assert.equal(prodosSparsePointer({ ...file, warning: "Broken index" }, 1024), undefined);
  assert.equal(prodosTransferRanges(call, file)[0]?.sparse, true);
  // The open second reference has filled the hole. Its index is still in RAM.
  [2, 0x60, 2, 0, 2, 0, 7, 2, 0, 0, 0, 0, 30, 0, 30, 0, 31, 0, 0, 4, 0, 0, 6, 0]
    .forEach((byte, i) => machine.bank1.write(0x820 + i, byte));
  machine.ram.write(0x8600, 29);
  machine.ram.write(0x8601, 23);
  machine.ram.write(0x8701, 1);
  machine.ram.write(0x8602, 31);
  const live = prodosOpenFile(machine, volume, open);
  assert.equal(live?.record, 0xd820);
  assert.equal(prodosOpenFile(machine, volume, { ...open, ref: 1 }), undefined);
  assert.deepEqual(prodosTransferRanges(call, file, live), [
    { offset: 1024, address: 0x7000, length: 512, block: 31, pending: true, indexRam: 0x8600 },
  ]);
});

test("MLI ranges split an unaligned short read at the file boundary and exclude the unused buffer", () => {
  const file = prodosCatalogue(example().image)!.files.find(item => item.path === "/DISK/TWO")!;
  const input = [4, 1, 0x15, 8, 0, 4, 0, 0];
  const call = { pc: 0x200, sp: 0xff, command: 0xca, params: 0x400, input, path: file.path, mark: 511, sample: [] };
  assert.deepEqual(prodosTransferRanges(call, file).map(r => r.length), [1, 512]);
  const result = { error: 0, output: [...input.slice(0, 6), 3, 0], sample: [] };
  const rows = prodosTransferRanges({ ...call, result }, file);
  assert.deepEqual(rows.map(r => [r.block, r.address, r.length]), [[29, 0x815, 1], [279, 0x816, 2]]);
  assert.deepEqual(prodosTransferRanges({ ...call, result: { ...result, error: 0x4c } }, file), []);
});

test("a ProDOS write can cross the published EOF before the next block boundary", () => {
  const file = prodosCatalogue(example().image)!.fileAtPath("/DISK/ONE")!;
  const call = { pc: 0x200, sp: 0xff, command: 0xcb, params: 0x400, input: [4, 1, 0, 0x70, 0, 2, 0, 0],
    path: file.path, mark: 46, sample: [] };
  assert.deepEqual(prodosTransferRanges(call, file).map(r => [r.offset, r.length, r.address, r.block]), [
    [46, 2, 0x7000, 28], [48, 464, 0x7002, undefined], [512, 46, 0x71d2, undefined],
  ]);
  assert.deepEqual(prodosTransferRanges({ ...call, command: 0xca, mark: 48 }, file), []);
});

test("return samples cross the sector interleave and survive remapping, truncation and a missing path", () => {
  const { machine } = createApple2Session(), { image, put } = example();
  const input = [4, 1, 0, 0x70, 6, 0, 0, 0];
  const call = { pc: 0x200, sp: 0xff, command: 0xca, params: 0x400, input, path: "/DISK/TWO", mark: 255, sample: [],
    result: { error: 0, output: [...input.slice(0, 6), 4, 0], sample: [1, 2, 3, 4] } };
  const capture = () => prodosAllocation(machine, image, prodosCatalogue(image)!, call);
  put(29, 255, 1, 2, 3, 4);
  const then = capture()!;
  put(29, 255, 9);
  put(30, 0, 31);
  put(2, 238 + 19, 2, 0, 1, 1, 0);
  put(31, 255, 5, 6);
  const now = capture()!;
  assert.deepEqual(now.ranges.map(r => [r.block, r.length, r.disk]), [[31, 2, [5, 6]], [undefined, 2, undefined]]);
  put(2, 239, 78);
  assert.equal(capture(), undefined);
  assert.deepEqual(then.ranges, [{ offset: 255, length: 4, address: 0x7000, block: 29, index: 30, disk: [1, 2, 3, 4] }]);
  assert.ok(validProdosAllocation(call, then));
  const row = then.ranges[0]!;
  for (const change of [{ block: 280 }, { length: 5 }, { offset: 254 }, { disk: [1, 2, 3, -1] }, { sparse: true }]) {
    assert.ok(!validProdosAllocation(call, { ...then, ranges: [{ ...row, ...change }] }));
  }
});

test("all 280 ProDOS blocks translate both ways in a DOS-order image", () => {
  assert.deepEqual(Array.from({ length: 16 }, (_, i) => prodosSector(i >> 1, i % 2)),
    [0, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 15]);
  for (let i = 0; i < 560; i++) {
    const { block, offset } = prodosPosition(i, 255);
    assert.equal(prodosSector(block, offset >> 8), i);
  }
});

test("ProDOS file stops include the volume, subdirectory and logical offset, excluding indexes and padding", () => {
  const { image } = example();
  const at = (block: number, offset: number) => apple2FileAt(image, prodosSector(block, offset >> 8), offset & 255);
  assert.deepEqual(at(28, 47), { name: "/DISK/ONE", offset: 47 });
  assert.equal(at(28, 48), undefined);
  assert.equal(at(30, 0), undefined);
  assert.deepEqual(at(279, 511), { name: "/DISK/TWO", offset: 1023 });
  assert.deepEqual(at(14, 0), { name: "/DISK/SUB/THREE", offset: 0x20200 });
});

test("a shared ProDOS block has no unique owner in either directory order", () => {
  for (const reverse of [false, true]) {
    const { image, put } = example(reverse), { machine } = createApple2Session();
    put(30, 0, 28); // TWO now points at ONE's seedling.
    machine.disk.insert(new Dos33Disk(Uint8Array.from(image)));
    const volume = prodosCatalogue(image)!, sector = prodosSector(28, 0);
    assert.equal(apple2FileAt(image, sector, 0), undefined);
    const selection = prodosSelection(volume, image, sector, 0);
    assert.equal(selection.file, undefined);
    assert.equal(selection.offset, undefined);
    assert.match(selection.text, /ONE/);
    assert.match(selection.text, /TWO/);
    for (const file of volume.files.slice(0, 2)) {
      assert.match(file.warning!, /28/);
      assert.equal(softwareDiskLocation(machine, file.path, 0), undefined);
    }
    assert.equal(softwareDiskLocation(machine, "/DISK/SUB/THREE", 0x20200)?.block, 14);
    assert.equal(apple2FileAt(image, prodosSector(14, 0), 0)?.name, "/DISK/SUB/THREE");
  }
});

test("a duplicate ProDOS path disables walkthroughs and stops but each slot remains inspectable", () => {
  const { image, put } = example(), { machine } = createApple2Session();
  put(2, 239, 79, 78, 69); // Rename TWO to ONE without changing its allocation.
  machine.disk.insert(new Dos33Disk(Uint8Array.from(image)));
  assert.equal(softwareDiskLocation(machine, "/DISK/ONE", 0), undefined);
  const volume = prodosCatalogue(image)!;
  for (const [i, block] of [28, 29].entries()) {
    const sector = prodosSector(block, 0);
    assert.equal(apple2FileAt(image, sector, 0), undefined);
    assert.equal(prodosSelection(volume, image, sector, 0).file, volume.files[i]);
    assert.equal(prodosFileLocation(volume.files[i]!, 0)?.block, block);
  }
});

test("seedlings expose only the logical bytes, even though a full block is committed", () => {
  const { image } = example(), original = image.slice(), volume = prodosCatalogue(image)!;
  assert.deepEqual(volume.warnings, []);
  assert.deepEqual(volume.root, [2, 3]);
  assert.equal(volume.free.indexOf(true), 10);
  const one = volume.files[0]!;
  assert.equal(one.aux, 0x8000);
  assert.deepEqual(prodosFileLocation(one, 3), { block: 28, sector: 55, byte: 3, image: 0x3703 });
  assert.equal(prodosFileLocation(one, 48), undefined);
  assert.equal(prodosSelection(volume, image, 55, 47).offset, 47);
  for (const sector of [55, 54]) {
    const padding = prodosSelection(volume, image, sector, 70);
    assert.equal(padding.offset, undefined);
    assert.match(padding.text, /beyond EOF/);
  }
  assert.deepEqual(image, original);
});

test("directory entries, split index pointers, sparse tree leaves and the last byte follow actual allocation", () => {
  const { image } = example(), volume = prodosCatalogue(image)!;
  const two = volume.files[1]!, tree = volume.files[3]!;
  assert.deepEqual(prodosRows(volume, two).map(row => row.index), [51, 50, 53, 52, 545, 559, 11, 10]);
  assert.equal(prodosSelection(volume, image, 11, 238).file, two);
  assert.equal(prodosSelection(volume, image, 10, 20).target, 30);
  for (const sector of [51, 50]) assert.equal(prodosSelection(volume, image, sector, 1).target, 279);
  assert.equal(prodosFileLocation(two, 1023)?.image, 143359);
  assert.equal(prodosSelection(volume, image, 559, 255).offset, 1023);
  assert.equal(tree.path, "/DISK/SUB/THREE");
  assert.equal(prodosFileLocation(tree, 0), undefined);
  assert.equal(prodosFileLocation(tree, 0x20000), undefined);
  assert.equal(prodosFileLocation(tree, 0x20200)?.block, 14);
  assert.equal(prodosSelection(volume, image, prodosSector(14, 0), 0).offset, 0x20200);
});

test("non-volumes, directory cycles, broken indexes and shared blocks cannot run past the image", () => {
  const { image, put } = example();
  assert.equal(prodosCatalogue(image.slice(1)), undefined);
  assert.equal(prodosCatalogue(new Uint8Array(143360)), undefined);
  put(3, 2, 2);
  assert.throws(() => prodosCatalogue(image), /repeated/);
  put(3, 2, 0);
  put(30, 1, 24);
  put(7, 43 + 17, 7);
  const damaged = prodosCatalogue(image)!;
  assert.match(damaged.files[1]!.warning!, /280 is outside/);
  assert.match(damaged.files[3]!.warning!, /repeated/);
  assert.equal(prodosFileLocation(damaged.files[1]!, 512), undefined);
  assert.equal(prodosFileLocation(damaged.files[0]!, 0)?.image, 0x3700);
});
