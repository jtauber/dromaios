import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectMfs } from "../../../site/interactive/mfs.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { bootToFinder, reach } from "./mac-128k-lab.js";
import { checkPageTwo, checkPageWrite, clickCloseBox, openNotePad, typeHello } from "./mac-128k-note-pad.js";
import { macSession, originalFirmware, systemDisk, systemMedia } from "./mac-128k-session.js";

test("Note Pad saves page two through the File Manager and displays it from the exported disk on a fresh Macintosh",
  systemMedia, async () => {
    const disk = systemDisk(), firmware = await originalFirmware();
    const lab = bootToFinder(firmware, "system1.img", disk, { writable: true });
    const { word, long, bytes } = macSession(lab.board!);
    const pad = openNotePad(lab, disk, true);
    const { driver, start, cache } = pad;
    const volume = inspectMfs(disk);
    const point = { drive: "internal", volume: volume.name, created: volume.created, name: "Note Pad File",
      number: 5, fork: "data", offset: 256, direction: "write", enabled: true } as const;
    const watch = { ...point, direction: "file-write" } as const;
    lab.diskIO.fileStops.set([point, watch, { ...watch, offset: 255 }, { ...watch, offset: 512 },
      { ...watch, direction: "file-read" }]);
    const original = disk.subarray(start, start + 512);
    checkPageTwo(lab, false);
    typeHello(lab, driver, true);
    clickCloseBox(lab);

    // The accessory writes a page. The File Manager already has the sector from turning the page.
    const write = reach(lab, driver + 0x7d4);
    const page = checkPageWrite(lab, pad, write.pc, write.a0);
    assert.deepEqual([word(cache - 2), bytes(cache, 512)], [430, original]);
    const copy = reach(lab, 0x404780);
    assert.deepEqual([word(copy.pc), copy.a0 & 0xffffff, copy.a1, copy.d0], [0xa02e, 0xe1ae, cache + 256, 256]);
    lab.step();
    const copying = lab.capture();
    assert.equal(reach(lab, driver + 0x7d6).d0, 0);
    assert.deepEqual([word(write.a0 + 16), long(write.a0 + 40), long(write.a0 + 46)], [0, 256, 512]);
    const merged = Buffer.concat([original.subarray(0, 256), page]);
    assert.deepEqual(bytes(cache, 512), merged);
    const drive = lab.board!.iwm;
    const onDisk = () => Buffer.from(drive.exportImage().subarray(start, start + 512));
    assert.deepEqual(onDisk(), original);
    assert.deepEqual(lab.diskIO.recent.flatMap(done => done.hits), []);
    const file = lab.diskIO.files.completed!;
    assert.deepEqual([file.operation, file.caller, file.returnPc, file.reference, file.buffer, file.count],
      ["_Write", 0x140e6, 0x140e8, 92, 0xe1ae, 256]);
    assert.deepEqual(file.hits, [{ point: watch, imageOffset: 0x35d00, address: 0xe1ae, value: 0x68 }]);
    assert.deepEqual(file.ranges, [{ forkOffset: 256, sector: 430, imageOffset: 0x35d00, address: 0xe1ae,
      length: 256, path: "Buffered write", cached: 0x132c, caller: 0x404780, dirty: true }]);
    const buffered = lab.capture();
    const [edit] = buffered.cachedWrites!;
    assert.equal(word(cache - 2), 0x81ae);
    assert.deepEqual(edit!.previous, [...original.subarray(256)]);
    assert.deepEqual(edit!.bytes, [...page]);
    const replay = new Mac128kSession(lab.catalogue);
    replay.rom = lab.rom;
    replay.diskIO.fileStops.set([point, watch]);
    replay.restore(JSON.parse(JSON.stringify(copying)));
    reach(replay, file.returnPc);
    assert.deepEqual(replay.diskIO.files.completed!.hits, file.hits);
    assert.deepEqual(replay.capture().cachedWrites, buffered.cachedWrites);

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
    for (let i = 0; i < 1500; i++) lab.step();
    const writing = lab.capture();
    assert.ok(writing.hardware.iwm.shifted!.length > 0 && writing.hardware.iwm.shifted!.length < 717);
    reach(lab, 0x402504); // The ROM lowers Q7 to finish the encoded field.
    assert.deepEqual(onDisk(), original);
    lab.step();
    assert.deepEqual(onDisk(), merged);
    const committed = lab.capture();
    reach(lab, 0x401174);
    const sector = lab.diskIO.completed!;
    assert.deepEqual(sector.hits, [{ point, imageOffset: start + 256, address: cache + 256, value: 0x68 }]);
    assert.equal(sector.request.flush!.call.caller, 0x139ce);
    assert.equal(sector.request.flush!.status, undefined);
    assert.equal(sector.flushed.length, 1);
    assert.deepEqual(sector.flushed[0]!.bytes, [...page]);
    assert.equal(lab.capture().cachedWrites, undefined);
    for (const checkpoint of [buffered, writing, committed]) {
      replay.restore(JSON.parse(JSON.stringify(checkpoint)));
      reach(replay, 0x401174);
      assert.deepEqual(replay.diskIO.completed!.hits, sector.hits);
      assert.deepEqual(replay.diskIO.completed!.flushed[0]!.bytes, edit!.bytes);
      assert.equal(replay.diskIO.completed!.request.flush!.call.caller, flush.pc);
      assert.deepEqual(replay.board!.snapshot(), lab.board!.snapshot());
    }
    reach(lab, 0x404680);
    assert.equal(word(cache - 2), 0x81ae);
    lab.step();
    assert.equal(word(cache - 2), 430);
    sonyWrite(4 * 512);
    assert.equal(reach(lab, driver + 0xbe).d0, 0);
    assert.equal(sector.request.flush!.status, 0);
    assert.equal(lab.diskIO.recent[0]!.flushed.length, 0, "the directory reused the cache");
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

    const fresh = bootToFinder(firmware, "system1-saved.img", exported);
    fresh.diskIO.fileStops.set([{ ...watch, direction: "file-read" }]);
    openNotePad(fresh, exported, false); // Reads both pages from the newly mounted image.
    checkPageTwo(fresh, true);
    const reopened = fresh.diskIO.files.recent.find(transfer => transfer.hits.length)!;
    assert.equal(reopened.hits[0]!.value, 0x68);
    assert.deepEqual(reopened.preview.slice(0, 5), [...Buffer.from("hello")]);
  });
