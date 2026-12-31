import assert from "node:assert/strict";
import { test } from "node:test";
import { Cpu8088 } from "../../src/components/cpus/generated/8088-cpu.js";
import { XtFixedDisk, xtFixedDiskSize } from "../../src/machines/8088/pc-xt/fixed-disk.js";
import { create8088PcXtFixed } from "../../src/machines/generated/8088/pc-xt-fixed.js";
import { dosPartitions, fat12FileRegions, fat12Locate, inspectFat12Partition, readFat12File } from "../../site/interactive/fat12.js";
import { createXtDebugger } from "../../site/interactive/xt-debugger.js";
import { matchXtFile, type XtFileCondition } from "../../site/interactive/xt-file-stops.js";
import { decodeXtEventStops, validateXtEventStops } from "../../site/interactive/xt-event-stops.js";
import { createXtDiskActivity } from "../../site/interactive/xt-disk-activity.js";
import { xtDiskActivityMatches, xtDiskSectorLabel, xtFileTransfers } from "../../site/interactive/xt-disk-file-transfers.js";
import { createXtDosFileLinks } from "../../site/interactive/xt-dos-file-links.js";
import type { DosCall } from "../../site/interactive/xt-dos-services.js";
import { xtDosPartition, xtFat12 } from "../../site/interactive/xt-fat12.js";
import { inspectXtSectorWrite, sectorStopMatches, XtSectorWrites } from "../../site/interactive/xt-sector-writes.js";
import { XtKeyboard } from "../../site/interactive/xt-keyboard.js";
import { stepXtSessionCpu } from "../../site/interactive/xt-session.js";
import { xtRomGuide } from "./xt-inspection-fixture.js";

const base = 17 * 512, slot = 25 * 512 + 64, data = 22 * 512;
const path = "\\APPS\\SAVE\\TEST.DAT";

// A small volume within a full XT disk. APPS spans clusters 2 and 5.
// Both the root and APPS\SAVE contain TEST.DAT, in different clusters.
function image() {
  const b = Buffer.alloc(xtFixedDiskSize);
  b.writeUInt16LE(0xaa55, 510);
  b[462] = 128; b[466] = 1; b.writeUInt32LE(17, 470); b.writeUInt32LE(100, 474);
  b.writeUInt16LE(512, base + 11); b[base + 13] = 1; b[base + 14] = 1; b[base + 16] = 2;
  b[base + 17] = 16; b[base + 19] = 100; b[base + 21] = 0xf8; b[base + 22] = 1;
  for (const sector of [18, 19]) b.set([0xf8, 0xff, 0xff, 5, 0x40, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], sector * 512);
  function entry(at: number, name: string, cluster: number, size?: number) {
    b.write(name.padEnd(11), at, "ascii"); b[at + 11] = size ? 32 : 16;
    b.writeUInt16LE(cluster, at + 26); b.writeUInt32LE(size ?? 0, at + 28);
  }
  entry(20 * 512, "APPS", 2);
  entry(20 * 512 + 32, "TEST    DAT", 7, 1);
  b.fill(0xe5, 21 * 512, 22 * 512);
  entry(24 * 512, "SAVE", 6);
  entry(slot - 64, ".", 6); entry(slot - 32, "..", 2);
  entry(slot, "TEST    DAT", 3, 640);
  b.fill(0x5a, data, data + 640);
  return b;
}

test("a primary DOS partition keeps absolute image offsets through fragmented and nested directories", () => {
  const b = image(), v = inspectFat12Partition(b, 2), file = v.byOffset.get(slot)!;
  assert.deepEqual(dosPartitions(b), [{ slot: 2, active: true, type: 1, start: 17, sectors: 100 }]);
  assert.equal(v.clusterCount, 96); assert.deepEqual(v.warnings, []);
  assert.deepEqual(v.entries[0]!.clusters, [2, 5]);
  assert.deepEqual(v.directories.get("\\APPS\\SAVE\\"), [file]);
  assert.equal(file.path, path); assert.deepEqual(file.clusters, [3, 4]);
  assert.deepEqual(readFat12File(b, v, file), new Uint8Array(640).fill(0x5a));
  assert.deepEqual(fat12Locate(v, data + 639), { entry: file, fileOffset: 639 });
  assert.deepEqual(fat12Locate(v, data + 640), { entry: file });
  assert.deepEqual(fat12Locate(v, slot + 31), { entry: file });
  assert.equal(fat12Locate(v, 18 * 512), undefined);
  assert.equal(xtDiskSectorLabel("C", 1338), "LBA 1338 (C19 H2 S12)");
  assert.equal(xtDiskSectorLabel("C", 7298), "LBA 7298 (C107 H1 S5)");
  b.writeUInt16LE(2, 24 * 512 + 26);
  const cyclic = inspectFat12Partition(b, 2);
  assert.match(cyclic.warnings.join(" "), /shared/);
  assert.equal(cyclic.byOffset.has(slot), false);
});

test("partition selection rejects unsafe boundaries and never guesses between two DOS volumes", () => {
  const b = image();
  b.copy(b, 446, 462, 478); b[446] = 0;
  assert.throws(() => dosPartitions(b), /overlapping/);
  b.writeUInt32LE(200, 454); b.copy(b, 200 * 512, base, base + 100 * 512);
  assert.equal(xtFat12(b, "C").offset, base);
  assert.equal(xtFat12(b, "C", 1).offset, 200 * 512);
  b[462] = 0;
  assert.equal(xtDosPartition(dosPartitions(b)), undefined);
  assert.throws(() => xtFat12(b, "C"), /unique/);
  b[450] = 6;
  assert.throws(() => inspectFat12Partition(b, 1), /type 01/);
  b[base + 19] = 101;
  assert.throws(() => inspectFat12Partition(b, 2), /BPB/);
  b.writeUInt32LE(0xffffffff, 474);
  assert.throws(() => dosPartitions(b), /invalid partition/);
  b[511] = 0;
  assert.throws(() => dosPartitions(b), /master boot record/);
});

function transfer(opcode: number) {
  const sockets = { bios: null, basic: null, font: null, adapter: null };
  let board = create8088PcXtFixed(sockets);
  board.io.setFixedDisk(image());
  board.ram.write(0x2000, 0xeb); board.ram.write(0x2001, 0xfe);
  board.cpu = new Cpu8088(board.memory, { ...board.cpu.snapshot(), cs: 0, ip: 0x2000 }, { ports: board.ports });
  const keyboard = new XtKeyboard(), activity = createXtDiskActivity(() => board.io);
  const count = opcode === 8 ? 2 : 1;
  for (const [port, value] of [[12, 0], [11, opcode === 0x0a ? 0x4b : 0x47], [6, 0], [6, 0xff], [0x82, 3],
    [7, 255], [7, count * 2 - 1], [0x322, 0], [0x323, 3]] as const) board.ports.writePort(port, value);
  for (const byte of [opcode, 1, 5, 0, count, 5]) board.ports.writePort(0x320, byte);
  board.io.advanceOscillatorTicks(14_319); board.ports.writePort(10, 3);
  function run(bytes: number) {
    for (let i = 0; i < bytes; i++) {
      const record = activity.capture(() => stepXtSessionCpu(board, keyboard));
      assert.equal(record.dma?.channel, 3);
    }
  }
  return { activity, run, board: () => board, step: () => stepXtSessionCpu(board, keyboard), io: () => board.io, restore() { board = create8088PcXtFixed(sockets, board.snapshot()); activity.reset(); } };
}

test("DOS drive 2 joins the volume-relative slot to DMA 3, across the page wrap and past EOF", () => {
  const f = transfer(8), links = createXtDosFileLinks(f.io, f.activity);
  const call: DosCall = { id: 1, state: "pending", service: xtRomGuide.dos.services.find(s => s.function === "3F")!,
    caller: { cs: 0, ip: 0 }, returnTo: { cs: 0, ip: 2, ss: 0, sp: 0 }, arguments: [],
    buffer: { segment: 0x1000, offset: 0x100, length: 640, bytes: [], end: "complete" },
    file: { scope: "DOS", entry: 0x2310, offset: 0,
      disk: { drive: 2, firstCluster: 3, directory: slot - base, name: "TEST    DAT" } } };
  links.observe(call); f.run(1024);
  links.observe({ ...call, state: "returned", result: { ax: 640, dx: 0, carry: false, file: { ...call.file!, offset: 640 } } });
  const link = links.get(call)!;
  assert.equal(link.entry?.path, path); assert.equal(link.memory[0]!.address, 0x10100);
  const volume = xtFat12(f.io().inspectFixedDisk()!, "C");
  assert.deepEqual(links.forEntry("C", volume.byOffset.get(slot)!, [link.call]), [link]);
  assert.deepEqual(links.forEntry("C", volume.entries[1]!, [link.call]), []);
  assert.deepEqual(links.forEntry("A", volume.byOffset.get(slot)!, [link.call]), []);
  assert.equal(link.complete, true); assert.equal(link.dmaBytes, 1024);
  assert.deepEqual(link.transfers.map(t => [t.drive, t.bytes, t.fileOffset, t.address]),
    [["C", 256, 0, 0x3ff00], ["C", 256, 256, 0x30000], ["C", 128, 512, 0x30100]]);
  const a = link.regions.map(r => ({ ...r, drive: "A" as const }));
  assert.equal(xtDiskActivityMatches(f.activity.entries()[0]!, a), false);
  assert.deepEqual(xtFileTransfers(a, f.activity.entries()), []);
  f.activity.dispose();
});

test("a checkpoint halfway through a write exposes only committed bytes and records only subsequent DMA", () => {
  const f = transfer(0x0a), before = f.io().inspectFixedDisk()!;
  before.slice(data, data + 1).fill(1);
  f.run(256);
  assert.equal(f.io().inspectFixedDisk(), before);
  assert.equal(before.at(data), 0x5a);
  f.restore();
  const resumed = f.io().inspectFixedDisk()!, v = xtFat12(resumed, "C");
  assert.equal(resumed.at(data), 0x5a);
  f.run(256);
  const after = f.io().inspectFixedDisk()!;
  assert.notEqual(after, resumed); assert.equal(after.at(data), 0);
  assert.notEqual(xtFat12(after, "C"), v);
  const [op] = f.activity.entries();
  assert.ok(op?.continued); assert.equal(op.state, "complete");
  const spans = xtFileTransfers(fat12FileRegions(v, v.byOffset.get(slot)!), [op]);
  assert.deepEqual(spans.map(s => [s.direction, s.fileOffset, s.bytes]), [["memory-to-disk", 256, 256]]);
  f.activity.dispose();
});

test("controller buffer diagnostics never claim a disk sector", () => {
  const f = transfer(0x0e);
  f.run(512); assert.deepEqual(f.activity.entries(), []);
  assert.equal(f.io().inspectFixedDisk()?.lastWrite, undefined);
  f.activity.dispose();
});

test("a C sector stop survives restore and waits for DMA3 to commit byte 512", () => {
  const f = transfer(0x0a), debug = createXtDebugger(f.board);
  debug.sectors.stop = { sector: 22 };
  for (const half of [0, 1]) {
    if (half) { f.restore(); debug.reset(); }
    debug.run();
    for (let i = 0; i < 256; i++) {
      assert.equal(debug.stop, undefined);
      assert.equal(debug.sectors.history.length, 0);
      debug.capture(f.step);
    }
  }
  assert.match(debug.stop?.detail ?? "", /sector 22 .*512 changed bytes/);
  assert.equal(debug.eventHit?.event.kind, "dma");
  const [write] = debug.sectors.history;
  assert.equal(write!.address, 0x300ff);
  const bytes = debug.sectors.imageAfter(f.io().inspectFixedDisk()!, write!)!;
  assert.deepEqual(inspectXtSectorWrite(write!, bytes), {
    role: "Data cluster 3", details: ["C:" + path], warnings: [],
  });
  debug.dispose(); f.activity.dispose();
});

test("historical exports undo repeated directory writes and preserve disagreements between FAT copies", () => {
  const disk = new XtFixedDisk(), bytes = image(), writes = new XtSectorWrites();
  disk.mount(bytes);
  function commit(sector: number) {
    const offset = sector * 512 + 511;
    for (let i = offset - 511; i <= offset; i++) disk.write(i, bytes[i]!);
    return writes.record(disk.inspect()!, { channel: 3, direction: "memory-to-disk", bufferOnly: false,
      offset, value: bytes[offset]!, address: 0xb63f, terminal: true, oscillatorTicks: 1 }, { cs: 0xc800, ip: 0x771 })!;
  }
  const unchanged = commit(18);
  assert.equal(sectorStopMatches("changed", unchanged), false);
  assert.equal(sectorStopMatches("all", unchanged), true);
  bytes[18 * 512 + 12] = 9;
  const first = commit(18);
  assert.equal(sectorStopMatches("changed", first), true);
  assert.equal(sectorStopMatches({ sector: 19 }, first), false);
  bytes[19 * 512 + 12] = 9;
  const second = commit(19);
  const root = 20 * 512 + 32;
  bytes.writeUInt16LE(3, root + 26);
  const alias = commit(20);
  bytes[root] = 0xe5;
  const removed = commit(20);
  bytes.write("NEW     DAT", root, "ascii"); bytes.writeUInt16LE(7, root + 26);
  commit(20);
  const view = disk.inspect()!;
  function inspect(write: typeof first) { return inspectXtSectorWrite(write, writes.imageAfter(view, write)!); }
  assert.deepEqual(inspect(first).details, ["Cluster 8 · 0 → 9"]);
  assert.match(inspect(first).warnings.join(" "), /copies differ/);
  assert.equal(inspect(second).role, "FAT 2");
  assert.deepEqual(inspect(second).warnings, []);
  assert.match(inspect(alias).warnings.join(" "), /shared/);
  assert.match(inspect(removed).details.join(" "), /TEST.DAT · cluster 3 .*→ unused/);
  const original = writes.imageAfter(view, unchanged)!;
  assert.equal(Buffer.compare(original, image()), 0);
  original.fill(0);
  assert.equal(Buffer.compare(disk.export()!, bytes), 0);
  disk.mount(bytes);
  assert.equal(writes.imageAfter(disk.inspect()!, first), undefined);
  commit(20);
  assert.equal(writes.history.length, 1);
  writes.clear();
  assert.equal(writes.imageAfter(view, removed), undefined);
});

const point: XtFileCondition = { kind: "file", path: "C:" + path, phase: "dma", direction: "write", offset: 0x1d8 };

test("file stop preferences normalize absolute short paths and retain distinct phases, drives and directions", () => {
  const saved = { ...point, path: point.path.toLowerCase(), enabled: false };
  const conditions = validateXtEventStops([saved, { ...saved, direction: "read" }, { ...saved, phase: "dos" }, { ...saved, path: "A:" + path }]);
  assert.deepEqual(conditions[0], { ...point, enabled: false });
  assert.deepEqual(decodeXtEventStops(JSON.stringify(conditions)), conditions);
  assert.throws(() => validateXtEventStops([saved, { ...point, enabled: true }]), /distinct/);
  for (const path of ["B:\\TEST.DAT", "TEST.DAT", "C:TEST.DAT", "C:\\*.DAT", "C:\\..\\X", "C:\\TOOLONGNAME.TXT", "C:\\X.1234"]) {
    assert.throws(() => validateXtEventStops([{ ...saved, path }]), /8.3/);
  }
  for (const offset of [-1, 0.5, xtFixedDiskSize]) assert.throws(() => validateXtEventStops([{ ...saved, offset }]), /offset/);
});

test("an XT file watch follows the restored DMA controller with recording off, ignoring the other TEST.DAT and sector slack", () => {
  const f = transfer(0x0a), debug = createXtDebugger(f.board);
  debug.setEventStops([{ ...point, enabled: true }, { ...point, offset: 0, path: "C:\\TEST.DAT", enabled: true }]);
  const run = (n: number) => {
    debug.run();
    for (let i = 0; i < n; i++) {
      assert.equal(debug.stop, undefined);
      debug.capture(f.step);
    }
    return debug.fileHit;
  };
  assert.equal(run(256), undefined);
  f.restore(); debug.reset();
  const hit = run(point.offset - 255)!;
  assert.equal(hit.dmaAddress, 0x300d8);
  assert.equal(hit.imageOffset, data + point.offset);
  assert.match(hit.detail, /DMA3.*300D8/);
  assert.equal(hit.programAddress, undefined);
  assert.equal(debug.eventHit?.event.kind, "dma");
  debug.reset(); assert.equal(debug.fileHit, undefined);
  debug.dispose(); f.activity.dispose();

  const read = transfer(8), io = read.io();
  const byte = { ...point, direction: "read" as const, offset: 639 };
  const dma = { channel: 3, bufferOnly: false, offset: data + 639, address: 0x3017f, direction: "disk-to-memory", value: 90, oscillatorTicks: 1, terminal: false } as const;
  assert.equal(matchXtFile(byte, io, dma)?.imageOffset, dma.offset);
  assert.equal(matchXtFile({ ...byte, offset: 640 }, io, { ...dma, offset: data + 640 }), undefined);
  assert.equal(matchXtFile(byte, io, { ...dma, bufferOnly: true }), undefined);
  assert.equal(matchXtFile(byte, io, { ...dma, channel: 2 }), undefined);
  assert.equal(matchXtFile({ ...byte, direction: "write" }, io, dma), undefined);
  read.activity.dispose();
});

test("the DOS byte stop follows the returned range and directory identity even without a recorded open or DMA", () => {
  const f = transfer(8), io = f.io();
  const file = { scope: "DOS", entry: 0x2310, offset: 470,
    disk: { drive: 2, firstCluster: 3, directory: slot - base, name: "TEST    DAT" } };
  const read: DosCall = { id: 1, state: "returned", service: xtRomGuide.dos.services.find(s => s.function === "3F")!,
    caller: { cs: 0, ip: 0 }, returnTo: { cs: 0, ip: 2, ss: 0, sp: 0 }, arguments: [], file,
    buffer: { segment: 0x1000, offset: 0xffff, length: 10, bytes: [], end: "complete" },
    result: { ax: 3, dx: 0, carry: false, file: { ...file, offset: 473 },
      buffer: { segment: 0x1000, offset: 0xffff, bytes: [80, 81, 82], end: "complete" } } };
  const watch = { ...point, phase: "dos", direction: "read" } as const;
  const hit = matchXtFile(watch, io, undefined, read)!;
  assert.equal(hit.dmaAddress, undefined);
  assert.equal(hit.programAddress, 0x10001);
  assert.match(hit.detail, /\$52/);
  assert.equal(matchXtFile({ ...watch, offset: 473 }, io, undefined, read), undefined);
  assert.equal(matchXtFile(watch, io, undefined, { ...read, result: { ...read.result!, carry: true } }), undefined);
  assert.equal(matchXtFile(watch, io, undefined, { ...read, file: { ...file, disk: { ...file.disk, directory: 0 } } }), undefined);
  assert.equal(matchXtFile({ ...watch, path: "C:\\TEST.DAT" }, io, undefined, read), undefined);
  f.activity.dispose();
});

test("only a successful rename to the watched path publishes the byte and offers its source for replay", () => {
  const f = transfer(8), io = f.io(), filename = "C:\\APPS\\SAVE\\~TEMP.TMP";
  const call: DosCall = { id: 3, state: "returned", service: xtRomGuide.dos.services.find(s => s.function === "56")!,
    caller: { cs: 0, ip: 0 }, returnTo: { cs: 0, ip: 2, ss: 0, sp: 0 }, arguments: [], filename, newFilename: point.path.toLowerCase(),
    result: { ax: 0, dx: 0, carry: false } };
  const hit = matchXtFile(point, io, undefined, call)!;
  assert.equal(hit.imageOffset, data + point.offset);
  assert.equal(hit.dmaAddress, undefined);
  assert.deepEqual(hit.source, { ...point, path: filename });
  assert.equal(matchXtFile(point, io, undefined, { ...call, result: { ...call.result!, carry: true } }), undefined);
  assert.equal(matchXtFile(point, io, undefined, { ...call, newFilename: "TEST.DAT" }), undefined);
  assert.equal(matchXtFile({ ...point, offset: 640 }, io, undefined, call), undefined);
  assert.equal(matchXtFile({ ...point, direction: "read" }, io, undefined, call), undefined);
  f.activity.dispose();
});

test("an empty directory entry needs an unambiguous live first cluster, even with multiple temporary files open", () => {
  const b = image(), { io } = create8088PcXtFixed({ bios: null, basic: null, font: null, adapter: null });
  b.fill(0, slot + 26, slot + 32);
  io.setFixedDisk(b);
  const disk = { drive: 2, firstCluster: 8, directory: slot - base, name: "TEST    DAT" };
  const other = { ...disk, directory: slot - base + 32, name: "OTHER   TMP", firstCluster: 9 };
  const watch = (...files: typeof disk[]) => {
    const positions = new Map(files.map((d, entry) => [entry, { scope: "DOS", entry, offset: 0, disk: d }]));
    const dma = { channel: 3, bufferOnly: false, offset: 27 * 512 + point.offset, address: 0x10000,
      direction: "memory-to-disk", value: 0, oscillatorTicks: 1, terminal: false } as const;
    return matchXtFile(point, io, dma, undefined, { entries: () => [], openFiles: () => positions.values() });
  };
  assert.equal(watch(disk, other)?.pending, true);
  assert.equal(watch(), undefined);
  assert.equal(watch(other), undefined);
  assert.equal(watch(disk, { ...other, firstCluster: 8 }), undefined);
  assert.equal(watch(disk, { ...disk, firstCluster: 9 }), undefined);
});
