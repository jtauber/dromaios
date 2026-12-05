import assert from "node:assert/strict";
import { queueMacButton } from "../../../site/interactive/mac128k-pointer.js";
import type { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { advance, bootToFinder, click, drag, reach, screenRegion } from "./mac-128k-lab.js";
import { allocationLink, allocationMap, copyEntry, readFork, sourceEntry, volumeCounts } from "./mac-128k-mfs.js";
import { macSession } from "./mac-128k-session.js";

const sixItems = "fcc20516db31f91c28626256c6503d510af44bb77bacff63c138a4d1d903454d";

export function verifyFinderTrash(lab: Mac128kSession, duplicate: Buffer, original: Buffer) {
  const exportDisk = () => Buffer.from(lab.board!.iwm.exportImage());
  const { word, long, bytes, pascalString } = macSession(lab.board!);
  const vcb = long(0x358), map = () => bytes(long(vcb + 80), word(vcb + 88));
  const owned = [...readFork(duplicate, copyEntry, "data").blocks, ...readFork(duplicate, copyEntry, "resource").blocks];

  drag(lab, 50, 193, 471, 302); // Second row in System Folder to the Trash on the desktop.
  assert.equal(screenRegion(lab, 14, 84, 52, 13), sixItems);
  click(lab, 471, 301, 2); advance(lab, 1_600_000);
  assert.equal(screenRegion(lab, 9, 297, 79, 19), "901805e93fc228491e2872dc7636b84b75c22f01d1cbe98377690769e70614c4",
    "Copy of System is visible inside the Trash");
  click(lab, 15, 226); advance(lab, 1_500_000); // Close the Trash window.
  assert.deepEqual(map(), allocationMap(duplicate));
  assert.deepEqual([word(vcb + 20), word(vcb + 42)], [8, 37]);
  assert.deepEqual(exportDisk(), duplicate);

  queueMacButton(lab.pointer, { x: 183, y: 9 }, true); advance(lab, 400_000);
  lab.pointer.target = { x: 203, y: 44 }; advance(lab, 550_000);
  queueMacButton(lab.pointer, lab.pointer.target, false); // Special → Empty Trash.
  const call = reach(lab, 0xd724);
  assert.deepEqual([word(call.pc), pascalString(long(call.a0 + 18) & 0xffffff), word(call.a0 + 22)],
    [0xa009, "Copy of System", 0xffff]);

  for (const block of owned) {
    const store = reach(lab, 0x404b1a);
    assert.equal(store.d3 & 0xffff, block);
    assert.equal(allocationLink(map(), block), allocationLink(allocationMap(duplicate), block));
    lab.step();
    assert.equal(allocationLink(map(), block), 0);
  }
  assert.equal(reach(lab, 0xd726).d0, 0);
  assert.equal(word(call.a0 + 16), 0);
  assert.deepEqual([word(vcb + 20), long(vcb + 38), word(vcb + 42)], [7, 9, 177]);
  assert.deepEqual(map(), allocationMap(original)); // All other packed links survive.
  const cache = long(vcb + 84);
  assert.equal(word(cache - 2), 0x8004); // Dirty directory sector 4.
  const directory = bytes(cache, 512);
  assert.deepEqual(directory.subarray(copyEntry % 512, copyEntry % 512 + 66), Buffer.alloc(66));
  assert.deepEqual(exportDisk(), duplicate); // The successful _Delete has only changed RAM.

  assert.equal(word(reach(lab, 0xd098).pc), 0xa013); // _FlushVol.
  for (const sector of [4, 2, 3]) {
    const write = reach(lab, 0x40467a);
    assert.deepEqual([word(write.pc), word(write.a0 + 24), long(write.a0 + 36), long(write.a0 + 46)],
      [0xa403, 0xfffb, 512, sector * 512]); // Sony driver −5.
  }
  assert.equal(reach(lab, 0xd09a).d0, 0);
  const exported = exportDisk();
  assert.deepEqual(exported.subarray(4 * 512, 5 * 512), directory);
  assert.deepEqual(allocationMap(exported), allocationMap(original));
  assert.deepEqual(volumeCounts(exported), [7, 9, 177]);
  assert.deepEqual(exported.subarray(0, 2 * 512), duplicate.subarray(0, 2 * 512));
  assert.deepEqual(exported.subarray(5 * 512), duplicate.subarray(5 * 512)); // Includes all released payload sectors.

  const fresh = bootToFinder(lab.rom!.image, "system1-finder-trash.img", exported);
  advance(fresh, 1_400_000);
  assert.equal(screenRegion(fresh, 14, 84, 52, 13), sixItems);
  assert.equal(screenRegion(fresh, 17, 146, 41, 13), "edd427e3c6248fa6a2148bfe9ac2ae65ac9a4cffd97b6a3aa14698255be62aeb", "System");
  assert.equal(screenRegion(fresh, 333, 84, 83, 13), "19ea9a0f20de2688a4a4846350f03a41ef703882361fc57218402c6219764860", "181K available");
  const mounted = Buffer.from(fresh.board!.iwm.exportImage());
  assert.deepEqual(mounted, exported);
  for (const fork of ["data", "resource"] as const) {
    assert.deepEqual(readFork(mounted, sourceEntry, fork), readFork(original, sourceEntry, fork));
  }
}
