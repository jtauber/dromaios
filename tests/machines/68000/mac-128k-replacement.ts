import assert from "node:assert/strict";
import { previousOwner } from "../../../site/interactive/mac128k-file-changes.js";
import type { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { inspectMfs } from "../../../site/interactive/mfs.js";
import { advance, bootToFinder, click, drag, reach, screenRegion, typeMacKeys, waitForWindow } from "./mac-128k-lab.js";
import { copySampleMemo, documentForks, memoDesktop } from "./mac-128k-memo.js";
import { readFork, volumeCounts } from "./mac-128k-mfs.js";
import { macSession, writePaintDisk } from "./mac-128k-session.js";

const name = "Sample Memo";
const image = (lab: Mac128kSession) => Buffer.from(lab.board!.iwm.exportImage());
const page = (lab: Mac128kSession) => screenRegion(lab, 48, 100, 440, 236);

function watchMemo(lab: Mac128kSession) {
  const volume = inspectMfs(image(lab));
  lab.diskIO.fileStops.set([{ direction: "filename", enabled: true, drive: "internal",
    volume: volume.name, created: volume.created, name }]);
}

/** Save Illustrated Memo over the original letter. MacWrite retains the target number. */
function saveAs(lab: Mac128kSession) {
  const illustrated = documentForks(image(lab), "Illustrated Memo");
  watchMemo(lab);
  click(lab, 111, 179, 2); advance(lab, 500_000);
  typeMacKeys(lab, [[true, [0x1f]], [false, [0x3f, 0x17, 0x45, 0x5b]]]); // Robert → Robin.
  lab.pointer.target = { x: 72, y: 10 }; advance(lab, 600_000);
  const expected = page(lab);
  drag(lab, 52, 9, 67, 91); reach(lab, 0x40e72e, 10_000_000);
  typeMacKeys(lab, [[true, [0x03]], [false, [0x01, 0x5d, 0x47, 0x4b, 0x1d, 0x63]],
    [true, [0x5d]], [false, [0x1d, 0x5d, 0x3f]]]); // Sample Memo
  click(lab, 102, 193); advance(lab, 3_000_000);
  click(lab, 124, 200); // Yes, replace.
  reach(lab, 0x11f52);
  const truncate = lab.diskIO.changes.hit!;
  assert.equal(truncate.operation, "_SetEOF");
  assert.deepEqual([truncate.file.number, truncate.before.data.blocks, truncate.after!.data.blocks], [13, [346, 347], []]);
  waitForWindow(lab, "MacWrite", name); advance(lab, 600_000);
  drag(lab, 52, 9, 60, 139);
  reach(lab, 0x6570, 25_000_000); advance(lab, 1_400_000);
  const source = image(lab), memo = documentForks(source, name);
  assert.deepEqual(documentForks(source, "Illustrated Memo"), illustrated);
  assert.ok(memo.data.includes(Buffer.from("To:        Robin\r")));
  assert.deepEqual(memo.data.subarray(0x320, 0x3d8), illustrated.data.subarray(0x320, 0x3d8));
  assert.ok(lab.diskIO.changes.recent.every(e => e.file.number === 13 && (e.operation === "_SetEOF" || e.operation === "_Write")));
  return { source, expected, memo };
}

function renameMemo(lab: Mac128kSession) {
  click(lab, 472, 44, 2); advance(lab, 7_500_000);
  function edit(x: number, codes: number[]) {
    click(lab, 173, 87); advance(lab, 1_100_000);
    click(lab, x, 110); advance(lab, 500_000);
    typeMacKeys(lab, [[false, codes]]);
    click(lab, 206, 151); reach(lab, 0xd79c);
    const change = lab.diskIO.changes.hit!;
    assert.equal(change.operation, "_Rename");
    assert.equal(change.file.number, 8);
    advance(lab, 3_000_000);
    return [change.before.name, change.after!.name];
  }
  assert.deepEqual(edit(201, [0x63, 0x27]), [name, name + " 2"]);
  assert.deepEqual(edit(206, [0x67, 0x67]), [name + " 2", name]);
}

/** Follow the internal name while Finder reads the identically named external file. */
export function verifyMemoReplacement(macWrite: Mac128kSession) {
  const { source, expected, memo } = saveAs(macWrite);
  const firmware = macWrite.rom!.image, original = writePaintDisk();
  const destination = copySampleMemo(firmware, original);
  const lab = bootToFinder(firmware, "system-memo.img", destination, { writable: true });
  advance(lab, 1_400_000); watchMemo(lab);
  const desktop = lab.capture();
  renameMemo(lab);
  lab.restore(desktop);
  lab.mount({ name: "illustrated.img", bytes: source }, "external");
  advance(lab, 4_000_000);
  click(lab, 472, 108, 2); advance(lab, 3_000_000);
  drag(lab, 237, 87, 472, 44); advance(lab, 2_300_000);
  const prompt = lab.capture();
  click(lab, 192, 160); advance(lab, 3_000_000); // Cancel.
  assert.deepEqual(lab.diskIO.changes.recent, []);
  assert.deepEqual(documentForks(image(lab), name), documentForks(destination, name));

  lab.restore(prompt);
  click(lab, 110, 160);
  reach(lab, 0xd726);
  const removed = lab.diskIO.changes.hit!;
  assert.equal(removed.operation, "_Delete");
  assert.deepEqual([removed.file.number, removed.before.data.blocks, removed.before.resource.blocks], [8, [219, 220], [221]]);
  reach(lab, 0x56ce);
  const created = lab.diskIO.changes.hit!;
  assert.equal(created.operation, "_Create");
  assert.deepEqual([created.file.number, created.after.directory, created.after.data.length], [9, 0x9b0, 0]);
  assert.equal(image(lab).readUInt32BE(0x9b0 + 18), 8, "the old directory is still on disk");
  const { word, long } = macSession(lab.board!);
  reach(lab, 0x40243c, 5_000_000, cpu => cpu.d4 === 0x102 && word(0x3ba) === 1 && long(0x3d2) === 450 * 512);
  assert.ok(lab.diskIO.pending.some(request => request.offset === 450 * 512 && request.call.opcode === 0xa403));
  const mid = lab.capture();
  assert.equal(mid.hardware.iwm.shifted!.length, 359);
  assert.deepEqual(image(lab).subarray(450 * 512, 451 * 512), destination.subarray(450 * 512, 451 * 512));
  const finish = () => {
    reach(lab, 0x5700); reach(lab, 0x5700);
    const history = lab.diskIO.changes.recent;
    assert.deepEqual(history.map(e => [e.operation, e.file.number, e.fork]), [
      ["_Write", 9, "resource"], ["_Write", 9, "data"], ["_Create", 9, undefined], ["_Delete", 8, undefined],
    ]);
    const latest = history[0]!;
    assert.equal(previousOwner(history, latest)?.file.number, 8);
    assert.deepEqual(latest.after!.data, { length: 2222, blocks: [219, 220, 221] });
    assert.deepEqual(latest.after!.resource, { length: 719, blocks: [222] });
    assert.equal(reach(lab, 0x539e, 15_000_000).d0, 0);
    assert.deepEqual(Buffer.from(lab.board!.iwm.exportImage("external")), source);
    return image(lab);
  };
  const replaced = finish();
  lab.restore(JSON.parse(JSON.stringify(mid)));
  assert.deepEqual(finish(), replaced);
  assert.deepEqual(volumeCounts(replaced), [8, 10, 173]);
  assert.equal(replaced.readUInt32BE(0x9b0 + 18), 9);
  assert.deepEqual(readFork(replaced, 0x9b0, "data").blocks, [219, 220, 221]);
  assert.deepEqual(readFork(replaced, 0x9b0, "resource").blocks, [222]);
  assert.deepEqual(documentForks(replaced, name), memo);

  // The unedited application disk contains Robert's letter. Only the internal disk can supply the revised page.
  const fresh = memoDesktop(firmware, replaced, original, false);
  click(fresh, 472, 44, 2); advance(fresh, 5_000_000);
  click(fresh, 173, 87, 2); advance(fresh, 350_000);
  fresh.pointer.target = { x: 72, y: 10 };
  waitForWindow(fresh, "MacWrite", name); advance(fresh, 700_000);
  assert.equal(page(fresh), expected);
}
