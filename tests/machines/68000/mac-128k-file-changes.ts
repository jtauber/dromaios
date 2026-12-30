import assert from "node:assert/strict";
import { inspectMfs } from "../../../site/interactive/mfs.js";
import type { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { queueMacButton } from "../../../site/interactive/mac128k-pointer.js";
import { advance, bootToFinder, click, drag, reach, screenRegion, typeMacKeys, waitForWindow } from "./mac-128k-lab.js";
import { allocationLink, allocationMap, nameAt, readFork, volumeCounts } from "./mac-128k-mfs.js";
import { macSession } from "./mac-128k-session.js";

const exportImage = (lab: Mac128kSession) => Buffer.from(lab.board!.iwm.exportImage());

function saveAgain(lab: Mac128kSession, paint: boolean) {
  // File → Save. MacPaint probes the name with _Create before opening the existing file.
  queueMacButton(lab.pointer, { x: 52, y: 9 }, true); advance(lab, 400_000);
  lab.pointer.target = { x: 62, y: 75 }; advance(lab, 550_000);
  queueMacButton(lab.pointer, lab.pointer.target, false);
  if (paint) {
    assert.equal(reach(lab, 0xac30).d0 << 16 >> 16, -48);
    assert.equal(lab.diskIO.creations.hit, undefined);
  } else {
    reach(lab, 0x11f52);
    const truncate = lab.diskIO.changes.hit!;
    assert.equal(truncate.operation, "_SetEOF");
    assert.deepEqual(truncate.before.data, { length: 2222, blocks: [361, 362, 363] });
    assert.deepEqual(truncate.after!.data, { length: 0, blocks: [] });
    assert.equal(readFork(exportImage(lab), 0xafe, "data").bytes.length, 2222);
  }

  // Interrupt a partially shifted field while the enclosing _Write still owns its old chain.
  const sector = paint ? 719 : 737;
  const { long } = macSession(lab.board!);
  reach(lab, 0x4023e6, 5_000_000, () => lab.diskIO.pending.some(request => request.call.opcode === 0xa403
    && request.offset <= sector * 512 && request.offset + request.requested > sector * 512)
    && long(0x3d2) + long(0x3cc) === sector * 512);
  advance(lab, 1500);
  const mid = lab.capture();
  assert.ok(mid.hardware.iwm.shifted!.length > 0 && mid.hardware.iwm.shifted!.length < 717);
  assert.equal(mid.fileChanges!.pending[0]!.operation, "_Write");
  const finish = () => {
    reach(lab, paint ? 0xaf4a : 0xa12a, 12_000_000);
    const changes = [...lab.diskIO.changes.recent].reverse();
    const writes = changes.filter(c => c.write && c.fork === "data");
    assert.deepEqual(writes.map(c => [c.pc, c.write!.offset, c.write!.count, c.after!.data.blocks]), paint
      ? [[0xad16, 0, 2048, [353, 354]]]
      : [[0x11f8e, 0, 10, [361]], [0x120ba, 1008, 76, [361, 362]], [0x120ba, 2038, 34, [361, 362, 363]]]);
    if (paint) assert.deepEqual(writes[0]!.before, writes[0]!.after);
    else {
      const resize = changes.filter(c => c.operation === "_SetEOF" && c.fork === "resource"
        && c.before.resource.blocks.length !== c.after!.resource.blocks.length);
      assert.deepEqual(resize.map(c => [c.after!.resource.length, c.after!.resource.blocks]),
        [[1319, [360, 364]], [707, [360]], [1055, [360, 364]], [719, [360]]]);
    }
    assert.ok(!changes.some(c => c.operation === "_Rename" || c.operation === "_Delete"));
    return { image: exportImage(lab), changes: JSON.stringify(changes), cpu: lab.board!.cpu.snapshot() };
  };
  const expected = finish();
  lab.restore(JSON.parse(JSON.stringify(mid)));
  assert.deepEqual(finish(), expected);
  advance(lab, 600_000);
  drag(lab, 52, 9, 62, paint ? 155 : 139);
  reach(lab, 0x6570, 25_000_000); advance(lab, 1_400_000);
  return exportImage(lab);
}

function renameAndDelete(lab: Mac128kSession, saved: Buffer, name: string, x: number) {
  click(lab, x, 87); advance(lab, 500_000);
  click(lab, x === 301 ? 326 : 400, 110); advance(lab, 500_000);
  typeMacKeys(lab, [[false, [0x63, 0x27]]]); // Append “ 2” at the end of the label.
  click(lab, 206, 149); reach(lab, 0xd79c);
  const rename = lab.diskIO.changes.hit!;
  assert.equal(rename.operation, "_Rename");
  assert.deepEqual([rename.pc, rename.before.name, rename.after!.name], [0xd79a, name, name + " 2"]);
  const { number } = rename.file, entry = rename.after!.directory;
  assert.equal(nameAt(exportImage(lab), rename.before.directory), name, "the directory change is still buffered");
  advance(lab, 2_600_000);
  const renamed = exportImage(lab);
  assert.equal(nameAt(renamed, entry), name + " 2");
  assert.equal(renamed.readUInt32BE(entry + 18), number);
  const owned: number[] = [];
  for (const kind of ["data", "resource"] as const) {
    if (!rename.before[kind].length) continue;
    const fork = readFork(saved, rename.before.directory, kind);
    assert.deepEqual(readFork(renamed, entry, kind), fork);
    owned.push(...fork.blocks);
  }

  drag(lab, x, 87, 471, 302);
  assert.equal(nameAt(exportImage(lab), entry), name + " 2", "dragging to Trash keeps the file");
  queueMacButton(lab.pointer, { x: 183, y: 9 }, true); advance(lab, 400_000);
  lab.pointer.target = { x: 203, y: 44 }; advance(lab, 550_000);
  queueMacButton(lab.pointer, lab.pointer.target, false); // Special → Empty Trash.
  reach(lab, 0xd724);
  reach(lab, 0x404b1a); lab.step(); // Already partway through freeing the original chain.
  const partial = lab.capture();
  assert.equal(partial.fileChanges!.pending[0]!.operation, "_Delete");
  const finish = () => {
    reach(lab, 0xd726);
    const deletion = lab.diskIO.changes.hit!;
    assert.deepEqual([deletion.operation, deletion.before, deletion.after], ["_Delete", rename.after, undefined]);
    assert.equal(nameAt(exportImage(lab), entry), name + " 2");
    const map = macSession(lab.board!).bytes(deletion.map, allocationMap(renamed).length);
    for (const block of owned) assert.equal(allocationLink(map, block), 0);
    reach(lab, 0xd09a); // _FlushVol has published the directory and map.
    const deleted = exportImage(lab);
    const [files, next, free] = volumeCounts(renamed);
    assert.deepEqual(volumeCounts(deleted), [files! - 1, next, free! + owned.length]);
    assert.deepEqual(allocationMap(deleted), map);
    return deleted;
  };
  const deleted = finish();
  lab.restore(JSON.parse(JSON.stringify(partial)));
  assert.deepEqual(finish(), deleted);
  const fresh = bootToFinder(lab.rom!.image, "deleted.img", deleted);
  advance(fresh, 1_400_000);
  const files = inspectMfs(exportImage(fresh)).files;
  assert.ok(!files.some(f => f.number === number || f.name === name || f.name === name + " 2"));
  assert.ok(files.some(f => f.name === "Sample Memo"));
}

/** Start with the actual documents reopened by the first-save tests. Keep each exported version separate. */
export function verifySecondSave(lab: Mac128kSession, name: "Pencil Test" | "Illustrated Memo") {
  const paint = name === "Pencil Test", x = paint ? 301 : 365;
  const original = exportImage(lab), volume = inspectMfs(original), file = volume.files.find(f => f.name === name)!;
  lab.diskIO.fileStops.set([{ direction: "changes", enabled: true, drive: "internal",
    volume: volume.name, created: volume.created, name, number: file.number }]);
  if (paint) {
    click(lab, 54, 105); advance(lab, 600_000);
    drag(lab, 161, 112, 176, 112); // Continue the existing 17 dots with 16 more.
  } else {
    click(lab, 111, 179, 2); advance(lab, 500_000);
    typeMacKeys(lab, [[true, [0x1f]], [false, [0x3f, 0x17, 0x45, 0x5b]]]); // Robert → Robin.
  }
  lab.pointer.target = { x: 72, y: 10 }; advance(lab, 600_000);
  const page = (session: Mac128kSession) => paint ? screenRegion(session, 80, 48, 416, 240) : screenRegion(session, 48, 100, 440, 236);
  const expected = page(lab), saved = saveAgain(lab, paint);
  const entry = file.directoryOffset;
  assert.equal(saved.readUInt32BE(entry + 18), file.number);
  assert.equal(nameAt(saved, entry), name);
  const { bytes, blocks } = readFork(saved, entry, "data");
  const prior = readFork(original, entry, "data");
  assert.deepEqual(blocks, prior.blocks);
  if (paint) {
    assert.equal(prior.bytes.toString("hex", 0x370, 0x378), "ef0002ffff80ce00");
    assert.equal(bytes.toString("hex", 0x370, 0x378), "ef00fdff0080d000");
  } else {
    assert.ok(bytes.includes(Buffer.from("To:        Robin\r")));
    assert.deepEqual(bytes.subarray(0x320, 0x3d8), prior.bytes.subarray(0x320, 0x3d8));
    assert.deepEqual(readFork(saved, entry, "resource").blocks, [360]);
    assert.equal(allocationLink(allocationMap(saved), 364), 0);
  }
  const fresh = bootToFinder(lab.rom!.image, "saved.img", saved, { writable: true });
  advance(fresh, 1_400_000); click(fresh, x, 87, 2); advance(fresh, 350_000);
  fresh.pointer.target = { x: 72, y: 10 };
  waitForWindow(fresh, paint ? "MacPaint" : "MacWrite", name); advance(fresh, 600_000);
  assert.equal(page(fresh), expected);
  renameAndDelete(lab, saved, name, x);
}
