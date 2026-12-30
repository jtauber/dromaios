import assert from "node:assert/strict";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { inspectMacWindows } from "../../../site/interactive/mac128k-inspection.js";
import { finderToolbox } from "../../site/mac128k-toolbox-fixture.js";
import type { RomImage } from "../../../src/machines/rom-image.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { compareMfsForks, inspectMfs } from "../../../site/interactive/mfs.js";
import { verifyMemoSteps } from "./mac-128k-file-traps.js";
import { advance, click, drag, reach, screenRegion } from "./mac-128k-lab.js";
import { readFork, volumeCounts } from "./mac-128k-mfs.js";
import { macSession, sha256, systemDisk } from "./mac-128k-session.js";

// The visible paper from (4,100) through (493,335). Editing can leave a caret immediately after “Robin”.
export const originalPage = "fb152b711228e8d3fc5f0e61b4b47c215deadd806b4593a28be7e8e645b9cb2d";

export function documentForks(image: Buffer, name: string) {
  const file = inspectMfs(image).files.find(file => file.name === name);
  assert.ok(file, name);
  const entry = file.directoryOffset;
  assert.equal(image.toString("ascii", entry + 2, entry + 10), "WORDMACA");
  return { data: readFork(image, entry, "data").bytes, resource: readFork(image, entry, "resource").bytes };
}

// At Sony driver entry, the File Manager has translated a fork request into physical drive and sector numbers.
export function sonyTransfer(lab: Mac128kSession, operation: "read" | "write", drive: 1 | 2, sector: number, buffer: number, count = 1) {
  const { word, long } = macSession(lab.board!);
  const pb = reach(lab, 0x401822).a0;
  assert.deepEqual([word(pb + 6), word(pb + 22), word(pb + 24), long(pb + 46), long(pb + 32), long(pb + 36)],
    [operation === "read" ? 0xa402 : 0xa403, drive, 0xfffb, sector * 512, buffer, count * 512]);
}

export function readMemo(lab: Mac128kSession, source: Buffer, drive: 1 | 2) {
  const { machine, word, long, bytes, pascalString } = macSession(lab.board!);
  const { data, resource } = documentForks(source, "Sample Memo");
  // Finder allocates different parameter blocks and buffers with one drive and with two.
  const { pb, start, tail } = drive === 1
    ? { pb: 0x15102, start: 0xe092, tail: 0x1292 }
    : { pb: 0x1574a, start: 0x6260, tail: 0x2a0a };
  // A full-sector write is followed by the dirty sector displaced from the volume buffer.
  const forks = [
    { pb, buffer: start, payload: data, sector: 704, destination: 450, count: 3, dirty: 4 }, // Directory.
    { pb: pb + 0xb2, buffer: start + data.length, payload: resource, sector: 708, destination: 454, count: 1, dirty: 453 }, // Data tail.
  ];
  click(lab, 472, 108, 2); advance(lab, 3_000_000);
  assert.equal(inspectMacWindows(machine).windows[0]?.title, "Write/Paint");
  drag(lab, 237, 87, 472, 44); // Sample Memo → System Disk.

  for (const { pb, buffer, payload, sector, count } of forks) {
    assert.equal(reach(lab, 0x5634).a0, pb); // _Read
    assert.deepEqual([pascalString(long(pb + 18)), word(pb + 22), long(pb + 32), long(pb + 36)],
      ["Sample Memo", 0xfffe, buffer, payload.length]);
    sonyTransfer(lab, "read", drive, sector, buffer, count);
    sonyTransfer(lab, "read", drive, sector + count, tail); // Last partial sector via the volume buffer.
    assert.equal(reach(lab, 0x5636).d0, 0);
    assert.equal(long(pb + 40), payload.length);
    assert.deepEqual(bytes(buffer, payload.length), payload);
  }

  return forks;
}

export function writeMemo(lab: Mac128kSession, forks: ReturnType<typeof readMemo>, volumeBuffer: number) {
  const { word, long, bytes } = macSession(lab.board!);
  for (const { pb, buffer, payload, destination, count, dirty } of forks) {
    assert.equal(reach(lab, 0x56fe).a0, pb); // _Write reuses each buffer on volume −1.
    assert.deepEqual([word(pb + 22), long(pb + 32), long(pb + 36)], [0xffff, buffer, payload.length]);
    assert.deepEqual(bytes(buffer, payload.length), payload);
    sonyTransfer(lab, "write", 1, destination, buffer, count);
    sonyTransfer(lab, "write", 1, dirty, volumeBuffer);
    sonyTransfer(lab, "read", 1, destination + count, volumeBuffer);
    assert.equal(reach(lab, 0x5700).d0, 0);
    assert.equal(long(pb + 40), payload.length);
  }
  sonyTransfer(lab, "write", 1, 455, volumeBuffer);
}

export function verifyMemoFlush(lab: Mac128kSession, volumeBuffer: number) {
  const before = Buffer.from(lab.board!.iwm.exportImage());
  assert.deepEqual(volumeCounts(before), [7, 8, 177]);
  assert.equal(before.readUInt32BE(0x9b0 + 18), 8); // Directory already written.
  sonyTransfer(lab, "write", 1, 2, volumeBuffer);
  sonyTransfer(lab, "write", 1, 3, volumeBuffer);
}

export function verifyCopiedMemo(exported: Buffer, source: Buffer) {
  assert.deepEqual(volumeCounts(exported), [8, 9, 174]);
  const volume = inspectMfs(exported), copy = volume.files.find(file => file.name === "Sample Memo")!;
  assert.deepEqual([copy.directoryOffset, copy.number], [0x9b0, 8]);
  assert.deepEqual(readFork(exported, copy.directoryOffset, "data").blocks, [219, 220]);
  assert.deepEqual(readFork(exported, copy.directoryOffset, "resource").blocks, [221]);
  assert.deepEqual(documentForks(exported, "Sample Memo"), documentForks(source, "Sample Memo"));
  assert.deepEqual(compareMfsForks(volume, copy, inspectMfs(source)), {
    number: 13, data: { length: 2018, otherLength: 2018, firstDifference: undefined },
    resource: { length: 719, otherLength: 719, firstDifference: undefined },
  });
}

export function memoDesktop(firmware: RomImage, system: Buffer, external: Buffer, writable: boolean) {
  const lab = new Mac128kSession(finderToolbox);
  lab.rom = { name: "mac128.rom", image: firmware };
  lab.mount({ name: "system1.img", bytes: system });
  if (writable) lab.disk!.medium.enableWrites();
  lab.mount({ name: "write-paint.img", bytes: external }, "external");
  lab.powerOn();
  const { word } = macSession(lab.board!);
  reach(lab, 0x6576, 25_000_000, () => word(0x1bfba) === 0x00f9);
  return lab;
}

export function copySampleMemo(firmware: RomImage, external: Buffer) {
  const lab = memoDesktop(firmware, systemDisk(), external, true);
  const forks = readMemo(lab, external, 2);
  writeMemo(lab, forks, 0x122c);
  reach(lab, 0x539c, 12_000_000); // _FlushVol
  verifyMemoFlush(lab, 0x122c);
  assert.equal(reach(lab, 0x539e).d0, 0);
  assert.deepEqual(Buffer.from(lab.board!.iwm.exportImage("external")), external);
  const exported = Buffer.from(lab.board!.iwm.exportImage());
  verifyCopiedMemo(exported, external);
  return exported;
}

export function launchMacWrite(lab: Mac128kSession, source: Buffer, drive: 1 | 2) {
  const { machine, word, long, bytes, pascalString } = macSession(lab.board!);
  click(lab, 472, 44, 2);
  if (drive === 1) reach(lab, 0x6564, 2_000_000, () => word(0x1be04) === 0x4444); // Offline directory.
  else advance(lab, 3_500_000);
  assert.equal(inspectMacWindows(machine).windows[0]?.title, "System Disk");
  click(lab, 173, 87, 2); advance(lab, 350_000);
  lab.pointer.target = { x: 72, y: 10 };
  const volume = drive === 1 ? 0x1222 : 0x16f4, buffer = drive === 1 ? 0x1292 : 0x2a0a;
  const launch = reach(lab, 0x512c);
  assert.deepEqual([word(launch.pc), pascalString(long(launch.a0)), long(0x352)], [0xa9f2, "MacWrite", volume]);
  reach(lab, 0x404c98);
  sonyTransfer(lab, "read", drive, 4, buffer); // Write/Paint directory.
  sonyTransfer(lab, "read", drive, 514, buffer); // MacWrite resource fork header.
  reach(lab, 0x40deec);
  assert.deepEqual(bytes(0x4e50, 16), source.subarray(0x40400, 0x40410));
}

export function readCopiedMemo(lab: Mac128kSession, exported: Buffer, applicationDrive: 1 | 2) {
  const { word, long, bytes, pascalString } = macSession(lab.board!);
  const writePaint = applicationDrive === 1 ? 0x1222 : 0x16f4;
  const buffer = applicationDrive === 1 ? 0x12f8 : 0x122c;
  // Both disks contain a Sample Memo. Check each open file’s volume and first block.
  const open = reach(lab, 0xca96, 20_000_000);
  assert.deepEqual([word(open.pc), pascalString(long(open.a0 + 18)), word(open.a0 + 22)], [0xa000, "Sample Memo", 0xffff]);
  reach(lab, 0x40deea, 1_000_000, cpu => word(cpu.a0 + 24) === 122);
  const table = long(0x34e);
  for (const [ref, file, block, volume] of [[32, 5, 251, writePaint], [92, 8, 219, 0x11bc], [122, 8, 221, 0x11bc]] as const) {
    const fcb = table + ref;
    assert.deepEqual([long(fcb), word(fcb + 6), long(fcb + 20)], [file, block, volume]);
  }
  const volume = inspectMfs(exported);
  const point = { drive: "internal", volume: volume.name, created: volume.created, name: "Sample Memo",
    number: 8, fork: "resource", offset: 7, direction: "read", enabled: true } as const;
  const watch = { ...point, direction: "file-read" } as const;
  lab.diskIO.fileStops.set([point, { ...point, fork: "data" }, { ...point, drive: "external" },
    watch, { ...watch, fork: "data" }, { ...watch, drive: "external" }, { ...watch, offset: 0x100 }]);
  sonyTransfer(lab, "read", 1, 454, buffer);
  reach(lab, 0x40deec);
  assert.deepEqual(lab.diskIO.recent[0]!.hits, [{ point, imageOffset: 0x38c07, address: buffer + 7, value: 0x74 }]);
  assert.deepEqual(bytes(0xdb64, 16), exported.subarray(0x38c00, 0x38c10));
  const header = lab.diskIO.files.completed!;
  assert.deepEqual(header.hits, [{ point: watch, imageOffset: 0x38c07, address: 0xdb6b, value: 0x74 }]);
  assert.deepEqual([header.reference, header.count, header.ranges[0]!.cached, header.ranges[0]!.path],
    [122, 16, buffer, "Cache refill"]);
  const read = reach(lab, 0xcaca);
  const prefix = lab.diskIO.files.recent.filter(r => r.start.offset === 0x100 && r.count === 4);
  assert.ok(prefix.some(r => r.ranges[0]!.path === "Cache hit" && r.hits[0]?.imageOffset === 0x38d00));
  assert.deepEqual([word(read.a0 + 24), long(read.a0 + 32), long(read.a0 + 36)], [92, 0x19e14, 20]);
  const start = applicationDrive === 1 ? lab.capture() : undefined;
  sonyTransfer(lab, "read", 1, 450, buffer);
  assert.equal(reach(lab, 0xcacc).d0, 0);
  assert.deepEqual(bytes(0x19e14, 20), exported.subarray(0x38400, 0x38414));
  assert.equal(lab.diskIO.files.completed!.hits[0]!.address, 0x19e1b);
  if (start) verifyMemoSteps(lab, start);
  sonyTransfer(lab, "read", 1, 451, buffer);
  sonyTransfer(lab, "read", 1, 452, buffer);
  reach(lab, 0xcd48);
  assert.deepEqual(lab.diskIO.files.completed!.ranges.map(r => [r.sector, r.length, r.path]),
    [[451, 76, "Cache hit"], [452, 56, "Cache refill"]]);
  sonyTransfer(lab, "read", 1, 453, buffer);
}

// Compare both drive arrangements at the first event poll, with the pointer parked in the menu bar.
export function verifyMemoPage(lab: Mac128kSession) {
  reach(lab, 0xa12a, 10_000_000);
  assert.equal(macSession(lab.board!).pascalString(0x910), "MacWrite");
  assert.equal(inspectMacWindows(lab.board!).windows[0]?.title, "Sample Memo");
  assert.equal(screenRegion(lab, 4, 100, 490, 236), originalPage);
  assert.equal(sha256(renderMac128kScreen(lab.board!)), "f979778ae7209085a8cddf1722ded512b79d900819018d4661804872bcbcb45c");
}
