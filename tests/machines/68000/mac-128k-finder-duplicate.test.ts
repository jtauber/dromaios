import assert from "node:assert/strict";
import { test } from "node:test";
import { allocationMap, copyEntry, nameAt, readFork, sourceEntry, volumeCounts } from "./mac-128k-mfs.js";
import { verifyFinderTrash } from "./mac-128k-finder-trash.js";
import type { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { advance, bootToFinder, click, drag, reach, screenRegion } from "./mac-128k-lab.js";
import { macSession, originalFirmware, systemDisk, systemMedia } from "./mac-128k-session.js";

function duplicateSystem(lab: Mac128kSession, image: Buffer) {
  advance(lab, 400_000);
  click(lab, 471, 45, 2); advance(lab, 2_000_000); // System Disk.
  click(lab, 46, 95, 2); advance(lab, 2_000_000); // System Folder.
  drag(lab, 307, 258, 211, 72); // Bring the folder fully on screen.
  click(lab, 38, 129); advance(lab, 600_000); // Select System.
  const { via } = lab.board!;
  via.setKey(0x6f, true); advance(lab, 120_000); // M0110 Command-D, File → Duplicate.
  via.setKey(0x05, true); advance(lab, 25_000);
  via.setKey(0x05, false); via.setKey(0x6f, false);

  const { word, long, bytes, pascalString } = macSession(lab.board!);
  const filename = (pb: number) => pascalString(long(pb + 18) & 0xffffff);
  const create = reach(lab, 0xcb68);
  assert.deepEqual([word(create.pc), filename(create.a0)], [0xa008, "Copy of System"]);
  assert.equal(reach(lab, 0xcb6a).d0, 0);

  function writeChunk(expected: Buffer) {
    const { pc, a0 } = reach(lab, 0xcbd4);
    assert.deepEqual([word(pc), filename(a0), long(a0 + 36)], [0xa003, "Copy of System", expected.length]);
    assert.deepEqual(bytes(long(a0 + 32) & 0xffffff, expected.length), expected);
    assert.equal(reach(lab, 0xcbd6).d0, 0);
    assert.equal(long(a0 + 40), expected.length);
  }
  writeChunk(readFork(image, sourceEntry, "data").bytes);
  for (const name of ["System", "Copy of System"]) {
    const open = reach(lab, 0xcb7c);
    assert.deepEqual([word(open.pc), filename(open.a0)], [0xa00a, name]); // _OpenRF.
    assert.equal(reach(lab, 0xcb7e).d0, 0);
  }
  const resource = readFork(image, sourceEntry, "resource").bytes;
  for (let offset = 0; offset < resource.length; offset += 13_312) {
    writeChunk(resource.subarray(offset, offset + 13_312));
  }
  reach(lab, 0xcb42);
  const before = Buffer.from(lab.board!.iwm.exportImage());
  assert.equal(nameAt(before, copyEntry), "Copy of System");
  assert.deepEqual([before.readUInt16BE(copyEntry + 22), before.readUInt16BE(copyEntry + 32)], [219, 0]);
  assert.deepEqual(volumeCounts(before), [7, 8, 177]);
  const vcb = long(0x358), map = bytes(long(vcb + 80), word(vcb + 88));
  assert.deepEqual([word(vcb + 20), long(vcb + 38), word(vcb + 42)], [8, 9, 37]);
  assert.equal(reach(lab, 0xcb44).d0, 0); // File copy's _FlushVol.
  const flushed = Buffer.from(lab.board!.iwm.exportImage());
  assert.deepEqual(volumeCounts(flushed), [8, 9, 37]);
  assert.equal(flushed.readUInt16BE(copyEntry + 32), 224);
  assert.deepEqual(allocationMap(flushed), map);
  assert.equal(reach(lab, 0xd0bc).d0, 0); // Finder has also flushed its desktop information.
  reach(lab, 0x6570);
}

test("Finder duplicates both System forks into new MFS blocks and shows both files after a cold boot of the export",
  systemMedia, async t => {
    const image = systemDisk(), firmware = await originalFirmware();
    const lab = bootToFinder(firmware, "system1.img", image, { writable: true });
    duplicateSystem(lab, image);
    const exported = Buffer.from(lab.board!.iwm.exportImage());
    assert.deepEqual(volumeCounts(image), [7, 8, 177]);
    assert.deepEqual(volumeCounts(exported), [8, 9, 37]);
    assert.equal(image[copyEntry], 0);
    for (const [entry, name, number] of [[sourceEntry, "System", 2], [copyEntry, "Copy of System", 8]] as const) {
      assert.deepEqual([exported[entry]! & 0x80, nameAt(exported, entry), exported.readUInt32BE(entry + 18),
        exported.toString("ascii", entry + 2, entry + 10)], [0x80, name, number, "ZSYSMACS"]);
    }
    const fresh = bootToFinder(firmware, "system1-finder-duplicate.img", exported, { writable: true });
    advance(fresh, 1_000_000);
    // Finder restores the two open windows. Enlarge System Folder to expose the second row of icons.
    drag(fresh, 413, 171, 413, 268);
    advance(fresh, 400_000);
    assert.equal(screenRegion(fresh, 29, 146, 40, 13), "0c64ddac91f0549d7025be9df678a185fb176795b1886e5017d3222c04e2ebac", "System");
    assert.equal(screenRegion(fresh, 12, 211, 77, 11), "4aac17f05cb7b8843831dfd6218a40af37204a08bcd79cafc738ff8945c90027", "Copy of System");
    assert.equal(screenRegion(fresh, 14, 84, 52, 13), "156b1e3373ea77a52eac9052dabb71666c06b4d46205c9269605109261e97a10", "7 items");

    const mounted = Buffer.from(fresh.board!.iwm.exportImage());
    assert.deepEqual(mounted, exported);
    for (const [fork, size, count, source, copy] of [
      ["data", 4_608, 5, 7, 219], ["resource", 137_728, 135, 12, 224],
    ] as const) {
      const expected = readFork(image, sourceEntry, fork).bytes;
      assert.equal(expected.length, size);
      for (const [at, first] of [[sourceEntry, source], [copyEntry, copy]] as const) {
        const { blocks, bytes } = readFork(mounted, at, fork);
        assert.deepEqual(blocks, Array.from({ length: count }, (_, n) => first + n));
        assert.deepEqual(bytes, expected);
      }
    }
    await t.test("Empty Trash releases the copy’s blocks and the original System survives a fresh boot", () =>
      verifyFinderTrash(fresh, exported, image));
    assert.deepEqual(image, systemDisk());
  });
