import assert from "node:assert/strict";
import { test } from "node:test";
import { Cpu8088 } from "../../src/components/cpus/generated/8088-cpu.js";
import { xtFixedDiskSize } from "../../src/machines/8088/pc-xt/fixed-disk.js";
import { create8088PcXtFixed } from "../../src/machines/generated/8088/pc-xt-fixed.js";
import { dosPartitions, fat12FileRegions, fat12Locate, inspectFat12Partition, readFat12File } from "../../site/interactive/fat12.js";
import { createXtDiskActivity } from "../../site/interactive/xt-disk-activity.js";
import { xtDiskActivityMatches, xtDiskSectorLabel, xtFileTransfers } from "../../site/interactive/xt-disk-file-transfers.js";
import { createXtDosFileLinks } from "../../site/interactive/xt-dos-file-links.js";
import type { DosCall } from "../../site/interactive/xt-dos-services.js";
import { xtDosPartition, xtFat12 } from "../../site/interactive/xt-fat12.js";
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
  return { activity, run, io: () => board.io, restore() { board = create8088PcXtFixed(sockets, board.snapshot()); activity.reset(); } };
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
  f.run(512); assert.deepEqual(f.activity.entries(), []); f.activity.dispose();
});
