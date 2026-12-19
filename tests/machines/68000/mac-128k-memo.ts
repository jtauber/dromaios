import assert from "node:assert/strict";
import { inspectMacWindows } from "../../../site/interactive/mac128k-inspection.js";
import type { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { compareMfsForks, inspectMfs } from "../../../site/interactive/mfs.js";
import { advance, click, drag, reach } from "./mac-128k-lab.js";
import { readFork, volumeCounts } from "./mac-128k-mfs.js";
import { macSession } from "./mac-128k-session.js";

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
