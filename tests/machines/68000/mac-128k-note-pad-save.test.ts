import assert from "node:assert/strict";
import { test } from "node:test";
import type { RomImage } from "../../../src/machines/rom-image.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { checkPageTwo, checkPageWrite, clickCloseBox, openNotePad, reach, typeHello } from "./mac-128k-note-pad.js";
import { macSession, originalFirmware, systemDisk, systemMedia } from "./mac-128k-session.js";

function coldBoot(firmware: RomImage, disk: Buffer, writable: boolean) {
  const lab = new Mac128kSession();
  lab.rom = { name: "mac128.rom", image: firmware };
  lab.mount({ name: writable ? "system1.img" : "system1-saved.img", bytes: disk });
  if (writable) lab.disk!.medium.enableWrites();
  lab.powerOn();
  reach(lab, 0xe2ae, 20_000_000); // Finder draws its menu bar.
  reach(lab, 0x6570, 12_000_000); // First return from GetNextEvent.
  return lab;
}

test("Note Pad saves page two through the File Manager and displays it from the exported disk on a fresh Macintosh",
  systemMedia, async () => {
    const disk = systemDisk(), firmware = await originalFirmware();
    const lab = coldBoot(firmware, disk, true);
    const { word, long, bytes } = macSession(lab.board!);
    const pad = openNotePad(lab, disk, true);
    const { driver, start, cache } = pad;
    const original = disk.subarray(start, start + 512);
    checkPageTwo(lab, false);
    typeHello(lab, driver, true);
    clickCloseBox(lab);

    // The accessory writes a page. The File Manager already has the sector from turning the page.
    const write = reach(lab, driver + 0x7d4);
    const page = checkPageWrite(lab, pad, write.pc, write.a0);
    assert.deepEqual([word(cache - 2), bytes(cache, 512)], [430, original]);
    assert.equal(reach(lab, driver + 0x7d6).d0, 0);
    assert.deepEqual([word(write.a0 + 16), long(write.a0 + 40), long(write.a0 + 46)], [0, 256, 512]);
    const merged = Buffer.concat([original.subarray(0, 256), page]);
    assert.deepEqual(bytes(cache, 512), merged);
    const drive = lab.board!.iwm;
    const onDisk = () => Buffer.from(drive.exportImage().subarray(start, start + 512));
    assert.deepEqual(onDisk(), original);

    // FlushVol sends the whole cache block to the Sony driver, then flushes the MFS directory.
    const flush = reach(lab, driver + 0xbc);
    assert.equal(word(flush.pc), 0xa013);
    function sonyWrite(offset: number) {
      const { pc, a0 } = reach(lab, 0x40467a);
      assert.deepEqual([word(pc), word(a0 + 22), word(a0 + 24), long(a0 + 32), long(a0 + 36), long(a0 + 46)],
        [0xa403, 1, 0xfffb, cache, 512, offset]);
    }
    sonyWrite(start);
    assert.deepEqual(bytes(cache, 512), merged);
    reach(lab, 0x4023e6);
    assert.equal(drive.snapshot().drive.track, 38);
    reach(lab, 0x402504); // The ROM lowers Q7 to finish the encoded field.
    assert.deepEqual(onDisk(), original);
    lab.step();
    assert.deepEqual(onDisk(), merged);
    sonyWrite(4 * 512);
    assert.equal(reach(lab, driver + 0xbe).d0, 0);
    assert.equal(reach(lab, driver + 0x1fc).d0, 0); // Back from closing Note Pad File.
    reach(lab, 0x40f204); // Desk accessory has closed too.
    assert.equal(long(0x9d6), pad.desktop);

    const exported = Buffer.from(drive.exportImage());
    const expected = Buffer.from(disk);
    page.copy(expected, start + 256);
    expected.writeUInt32BE(long(0x20c), 0x91a); // MFS modification date of Note Pad File.
    assert.deepEqual(exported, expected);
    assert.deepEqual(disk, systemDisk());

    const saved = lab.capture();
    lab.eject();
    lab.restore(saved);
    lab.powerOn();
    assert.equal(lab.disk?.name, "system1.img");
    assert.equal(lab.board!.iwm.disk?.writable, true);
    assert.deepEqual(lab.board!.iwm.disk?.snapshotTags(), saved.hardware.iwm.tags);
    assert.deepEqual(Buffer.from(lab.board!.iwm.exportImage()), exported);

    const fresh = coldBoot(firmware, exported, false);
    openNotePad(fresh, exported, false); // Reads both pages from the newly mounted image.
    checkPageTwo(fresh, true);
  });
