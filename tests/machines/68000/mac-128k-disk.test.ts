import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { restoreMac128k } from "../../../src/machines/68000/mac-128k/checkpoint.js";
import type { RamWrite } from "../../../src/components/memory/ram.js";
import { Mac400kDisk } from "../../../src/components/devices/mac-400k-disk.js";
import { create68000Mac128k } from "../../../src/machines/generated/68000/mac-128k.js";
import { boot, sha256, systemDisk, systemMedia, type BootSession } from "./mac-128k-session.js";
import { verifyFinderOpenShortcut } from "./mac-128k-finder-keyboard.js";
import { verifyFileGlyph } from "./mac-128k-file-glyph.js";
import { verifyFinderHeap, verifyLoadedSegments } from "./mac-128k-heap.js";
import { verifyNotePad } from "./mac-128k-note-pad.js";
import { selectSystemDisk, verifyFinderMouse } from "./mac-128k-finder.js";
import { inspectMfs } from "../../../site/interactive/mfs.js";
import { inspectMacFont } from "../../../site/interactive/mac-font.js";
import { inspectMacMenu } from "../../../site/interactive/mac-menu.js";
import { compareStackResource, inspectMacResources, locateStackResource } from "../../../site/interactive/mac-resources.js";
import { macCall } from "../../../site/interactive/mac128k-call-stack.js";
import { inspectMacTrapArguments, inspectMacTrapReturn } from "../../../site/interactive/mac128k-toolbox.js";
import { inspectMacRegions } from "../../../site/interactive/mac128k-regions.js";
import { finderToolbox } from "../../site/mac128k-toolbox-fixture.js";

test("the five Sony speed zones interleave sectors and carry the high track bit on side zero", () => {
  const image = new Uint8Array(Mac400kDisk.size);
  image.fill(0x80, 799 * 512);
  const disk = new Mac400kDisk(image);
  image.fill(0);
  for (const [track, sectors] of [[0, 12], [16, 11], [32, 10], [48, 9], [79, 8]] as const) {
    assert.equal(disk.trackLength(track), 768 * sectors);
  }
  const field = (track: number, offset: number, length: number) =>
    Array.from({ length }, (_, i) => disk.read(track, offset + i));
  assert.deepEqual(field(0, 40, 10), [0xd5, 0xaa, 0x96, 0x96, 0x96, 0x96, 0x9a, 0x9a, 0xde, 0xaa]);
  const sectorOrder = (track: number, sectors: number) =>
    Array.from({ length: sectors }, (_, slot) => disk.read(track, slot * 768 + 44));
  assert.deepEqual(sectorOrder(0, 12), [0x96, 0x9f, 0x97, 0xa6, 0x9a, 0xa7, 0x9b, 0xab, 0x9d, 0xac, 0x9e, 0xad]);
  assert.deepEqual(sectorOrder(16, 11), [0x96, 0x9f, 0x97, 0xa6, 0x9a, 0xa7, 0x9b, 0xab, 0x9d, 0xac, 0x9e]);
  // Address track 79 (15 + 64), sector 7, side 0, format 2; checksum 15 ^ 7 ^ 1 ^ 2 = 11.
  const last = 7 * 768;
  assert.deepEqual(field(79, last + 40, 10), [0xd5, 0xaa, 0x96, 0xb3, 0xa6, 0x97, 0x9a, 0xad, 0xde, 0xaa]);
  // Four groups of zero tag bytes, then the high pair of each $80 payload byte.
  assert.deepEqual(field(79, last + 62, 16), Array(16).fill(0x96));
  assert.deepEqual(field(79, last + 78, 4), [0xd6, 0x96, 0x96, 0x96]);
  assert.throws(() => new Mac400kDisk(image.subarray(1)), /409600/);
});

test("VIA Timer 2 counts through zero, requests one interrupt per load and acknowledges on a low-byte read", () => {
  const { via } = create68000Mac128k({ firmware: null });
  via.write(8, 1);
  via.write(9, 0);
  via.tickTimer2();
  assert.equal(via.read(8), 0);
  via.tickTimer2();
  assert.equal(via.read(13), 0x20);
  via.write(14, 0xa0);
  assert.equal(via.irq(), true);
  assert.equal(via.read(9), 0xff);
  assert.equal(via.read(8), 0xff);
  assert.equal(via.irq(), false);
  for (let i = 0; i < 65536; i++) via.tickTimer2();
  assert.equal(via.read(13), 0);
  via.write(11, 0x20); // PB6 input counting; instruction boundaries supply no pulses.
  via.write(9, 2);
  via.tickTimer2();
  assert.equal(via.read(8), 1);
  assert.equal(via.read(9), 2);
});

test("a Macintosh checkpoint retains disk bytes, head position, stream position and spindle feedback", () => {
  const machine = create68000Mac128k({ firmware: null });
  const { iwm, memory, via } = machine;
  const reg = (n: number) => 0xdfe1ff + n * 512;
  const select = (phases: number) => {
    for (let bit = 0; bit < 3; bit++) memory.read(reg(2 * bit + ((phases >> bit) & 1)));
  };
  const command = (phases: number) => { select(phases); memory.read(reg(7)); memory.read(reg(6)); };
  memory.read(reg(9)); // Enable internal drive.
  memory.read(reg(13)); // Status with Q6 high.
  via.write(3, 0x20);
  via.write(15, 0x20);
  assert.equal(memory.read(reg(14)), 0xa0); // SEL high, phase 0: empty.
  iwm.mount(new Uint8Array(Mac400kDisk.size));
  assert.equal(memory.read(reg(14)), 0x20); // Inserted.
  via.write(15, 0);
  command(1); // Step inward.
  command(2); // Motor on.
  select(4); // Lower head.
  memory.read(reg(12));
  for (let i = 0; i < 42; i++) memory.read(reg(12));
  for (let i = 0; i < 150; i++) iwm.tick();
  const saved = machine.snapshot();
  assert.equal(saved.iwm.drive.track, 1);
  assert.equal(saved.iwm.drive.spinning, true);
  assert.ok(saved.iwm.tachPhase > 0);
  const restored = create68000Mac128k({ firmware: null }, saved);
  assert.deepEqual(restored.iwm.snapshot(), saved.iwm);
  assert.equal(restored.memory.read(reg(12)), 0x97); // Track 1 in the address field.
  iwm.eject();
  assert.equal(iwm.read(12), 0);
  assert.equal(restored.memory.read(reg(12)), 0x96); // Sector 0.
  // The old startup-only board stored just the controller and port/CA1 latches.
  const { t2, t2_low, t2_pending, t2_armed, ...startupVia } = saved.via;
  const { raster, ...beforeRaster } = saved;
  const older = restoreMac128k(null, { ...beforeRaster, via: startupVia,
    iwm: { mode: 31, motor: false, q6: true, q7: false } });
  assert.deepEqual(older.raster.snapshot(), { line: 0, phase: 0 });
  assert.equal(older.iwm.read(14), 31);
  assert.equal(older.via.read(13), 0);
});

function verifyBootBlocks({ step, until, bytes, word, long }: BootSession, disk: Buffer) {
  assert.equal(step().after.pc, 0x401018); // $A002 through the line-A vector.
  until(0x4013ba); // The Device Manager dispatches the Sony request.
  const sectors: number[] = [], destination = new Set<number>(), writers = new Set<number>();
  const header: number[] = [], data: number[] = [];
  const protection: number[] = [];
  let sensingWriteProtect = false;
  until(0x4004ea, (pc, record) => {
    if (pc === 0x401b92) sensingWriteProtect = (record.before.d0 & 255) === 6;
    if (sensingWriteProtect && pc === 0x401b9e) {
      assert.deepEqual(record.accesses.at(-1), { kind: "read", address: 0xdffdff, value: 0x3f });
    }
    if (pc === 0x401874) {
      assert.ok(sensingWriteProtect);
      assert.deepEqual(record.accesses.at(-1), { kind: "write", address: 0xcf8, value: 0xff });
      protection.push(record.before.d0 & 255);
    }
    for (const access of record.accesses) {
      if (access.kind === "write" && access.address >= 0x10000 && access.address < 0x10400) {
        destination.add(access.address);
        writers.add(pc);
      }
      if (access.kind !== "read" || access.address !== 0xdff9ff) continue;
      if (pc === 0x4020e8) header.push(access.value);
      if (pc === 0x40218a) data.push(access.value);
      if (pc === 0x4021a4) sectors.push(access.value);
    }
  });
  assert.deepEqual(protection, [0x3f]); // Active-low /WRTPRT, then SPL in the Sony driver.
  assert.ok(Buffer.from(header).includes(Buffer.from([0xd5, 0xaa, 0x96])));
  assert.ok(Buffer.from(data).includes(Buffer.from([0xd5, 0xaa, 0xad])));
  assert.deepEqual(sectors, [0x96, 0x97]); // GCR sector 0 followed by sector 1.
  assert.deepEqual([word(0xfc10), long(0xfc28), long(0xfc2e)], [0, 1024, 0]);
  assert.equal(destination.size, 1024);
  assert.deepEqual(writers, new Set([0x402236, 0x40224a, 0x402266]));
  for (const block of [0, 1]) assert.deepEqual(bytes(0x10000 + block * 512, 512), disk.subarray(block * 512, (block + 1) * 512));
  assert.equal(step().after.pc, 0x400546);
  until(0x10002);
  assert.equal(word(0x10000), 0x4c4b);
  assert.equal(word(0x10002), 0x6000);
  assert.equal(step().after.pc, 0x1008a);
}

/** Follow the two distinct calls: the boot code requests a mount and the ROM requests a sector. */
function readMasterDirectoryBlock({ machine, step, until, bytes, word, long }: BootSession, disk: Buffer) {
  until(0x1016c);
  const mountPB = machine.cpu.snapshot().a0;
  assert.equal(word(0x1016c), 0xa00f);
  assert.equal(word(mountPB + 22), 1); // Mount the internal drive.
  assert.equal(long(0x358), 0); // Empty volume queue before the call.
  assert.equal(step().after.pc, 0x401018);
  until(0x4039b8); // ROM File Manager mount routine.
  until(0x4045e4);
  const readPB = machine.cpu.snapshot().a0;
  const buffer = long(readPB + 32);
  assert.equal(word(0x4045e4), 0xa402);
  assert.deepEqual([word(readPB + 22), word(readPB + 24), long(readPB + 36), long(readPB + 46)],
    [1, 0xfffb, 512, 1024]); // Sony driver, one block at disk offset $400.
  until(0x4021a4);
  assert.deepEqual(step().accesses.at(-1), { kind: "read", address: 0xdff9ff, value: 0x9a }); // GCR sector 2.
  until(0x403a1e);
  assert.equal(machine.cpu.snapshot().a5, buffer); // CMPi.W #$D2D7,(A5)
  assert.deepEqual([word(readPB + 16), long(readPB + 40)], [0, 512]);
  assert.deepEqual(bytes(buffer, 512), disk.subarray(1024, 1536));
  return mountPB;
}

function verifyVolumeMount(session: BootSession, disk: Buffer) {
  const { machine, step, until, bytes, word, long, pascalString } = session;
  const mountPB = readMasterDirectoryBlock(session, disk);

  assert.equal(step().after.flags.z, true); // Accepted MFS signature.
  until(0x403a40); // After the ROM copies 32 words, before it updates the volume attributes.
  const vcb = machine.cpu.snapshot().a2;
  assert.deepEqual(bytes(vcb + 8, 64), disk.subarray(1024, 1088));

  until(0x403b72); // DriveStatus returned its write-protect byte.
  const status = machine.cpu.snapshot().a0;
  assert.equal(machine.ram.read(status + 30), 0xff);
  until(0x403b7c);
  assert.deepEqual(step().accesses.at(-1), { kind: "write", address: vcb + 19, value: 0x80 });
  assert.equal(word(vcb + 18), 0x0080);

  until(0x1016e); // Mount returned to the boot code.
  assert.deepEqual([machine.cpu.snapshot().d0, word(mountPB + 16), word(mountPB + 22)], [0, 0, 0xffff]);
  assert.deepEqual([long(0x352), long(0x358), long(0x35c)], [vcb, vcb, vcb]); // Default, queue head and tail.
  assert.equal(word(vcb + 8), 0xd2d7);
  assert.equal(pascalString(vcb + 44), "System Disk");
  assert.deepEqual([word(vcb + 72), word(vcb + 74), word(vcb + 78)], [1, 0xfffb, 0xffff]);
  const mapSize = word(vcb + 88);
  assert.equal(mapSize, 587);
  assert.deepEqual(bytes(long(vcb + 80), mapSize), disk.subarray(1088, 1088 + mapSize));
  assert.equal(step().after.pc, 0x10172); // The boot code continues on success.
}

function verifySystemResourceFork({ machine, step, until, bytes, word, long, pascalString }: BootSession, disk: Buffer) {
  // The preceding StartUpScreen lookup brings directory block 4 into the volume's sector buffer.
  until(0x10358);
  assert.equal(pascalString(long(machine.cpu.snapshot().a0 + 18)), "StartUpScreen");
  until(0x4045e4);
  assert.equal(long(machine.cpu.snapshot().a0 + 46), 0x800);
  until(0x4021a4);
  assert.deepEqual(step().accesses.at(-1), { kind: "read", address: 0xdff9ff, value: 0x9d });

  until(0x101c6);
  const resultSlot = machine.cpu.snapshot().a7;
  assert.equal(word(0x101c6), 0xa995); // _InitResources
  assert.equal(step().after.pc, 0x401018);

  until(0x40d86a); // _OpenRF
  const openPB = machine.cpu.snapshot().a0;
  assert.equal(pascalString(long(openPB + 18)), "System");
  assert.equal(word(openPB + 22), 0); // Use the default volume.
  const vcb = long(0x352), cache = long(vcb + 84);
  assert.equal(word(cache - 2), 4);
  assert.deepEqual(bytes(cache, 512), disk.subarray(0x800, 0xa00));
  until(0x403f38); // Successful directory search leaves the selected entry in A5.
  const entry = machine.cpu.snapshot().a5;
  assert.equal(entry, cache + 0x3a);
  assert.equal(pascalString(entry + 50), "System");
  const allocationBlock = word(entry + 32), forkLength = long(entry + 34);
  assert.deepEqual([long(entry + 18), allocationBlock, forkLength], [2, 12, 137728]);

  until(0x40d86c);
  const fileRef = word(openPB + 24), fcb = long(0x34e) + fileRef;
  assert.deepEqual([machine.cpu.snapshot().d0, word(openPB + 16), fileRef], [0, 0, 2]);
  assert.deepEqual([long(fcb), word(fcb + 6), long(fcb + 8), long(fcb + 20)], [2, allocationBlock, forkLength, vcb]);

  until(0x40deea); // Resource Manager reads 16 bytes at offset zero of the open fork.
  const readPB = machine.cpu.snapshot().a0, header = long(readPB + 32);
  assert.deepEqual([word(readPB + 24), long(readPB + 36), long(readPB + 46)], [fileRef, 16, 0]);
  until(0x4045e4); // File Manager issues the underlying 512-byte Sony read.
  const driverPB = machine.cpu.snapshot().a0;
  // MFS allocation block 2 starts at the first allocation sector.
  const imageOffset = word(vcb + 36) * 512 + (allocationBlock - 2) * long(vcb + 28);
  assert.equal(imageOffset, 0x4800);
  assert.deepEqual([word(driverPB + 24), long(driverPB + 32), long(driverPB + 36), long(driverPB + 46)],
    [0xfffb, cache, 512, imageOffset]);
  until(0x404780); // _BlockMove from the cached sector into the caller’s buffer.
  const copy = machine.cpu.snapshot();
  assert.deepEqual([word(cache - 2), copy.a0, copy.a1, copy.d0], [36, cache, header, 16]);
  assert.deepEqual(bytes(cache, 512), disk.subarray(imageOffset, imageOffset + 512));
  until(0x40deec);
  assert.deepEqual([word(readPB + 16), long(readPB + 40)], [0, 16]);
  assert.deepEqual(bytes(header, 16), disk.subarray(0x4800, 0x4810));
  assert.deepEqual([long(header), long(header + 4), long(header + 8), long(header + 12)],
    [0x100, 0x21200, 0x21100, 0x6ea]);

  until(0x101c8); // _InitResources returns the file reference in its Pascal result slot.
  assert.equal(machine.cpu.snapshot().a7, resultSlot);
  assert.equal(word(resultSlot), fileRef);
}

const startupResources = [
  { imageOffset: 0x4904, size: 650, global: 0x029e }, // Key1Trans
  { imageOffset: 0x4b92, size: 100, global: 0x02a2 }, // Key2Trans
  { imageOffset: 0x4bfa, size: 870, global: 0x02ba }, // DSAlertTab
] as const;

function inspectedResource(disk: Buffer, file: string, type: string, id: number) {
  const volume = inspectMfs(disk), entry = volume.files.find(entry => entry.name === file)!;
  return inspectMacResources(volume.readFork(entry.resource)).get(type)!.resources.get(id)!;
}

function beginInitLookup({ machine, until, bytes, word }: BootSession, id: number) {
  until(0x1026e);
  const args = machine.cpu.snapshot().a7;
  assert.equal(word(0x1026e), 0xa9a0); // _GetResource('INIT', id)
  assert.equal(word(args), id);
  assert.equal(bytes(args + 2, 4).toString("ascii"), "INIT");
  return args + 6;
}

function findInitReference({ machine, step, until, bytes, word, long }: BootSession, disk: Buffer, id: number) {
  const map = long(long(0x0a50)); // TopMapHndl -> master pointer -> resource map.
  assert.equal(word(map + 20), 2); // System file reference.
  const typeList = map + word(map + 24);
  until(0x40dcd4); // The ROM found the type and is about to read its count and reference-list offset.
  const { a2: type, a3: list } = machine.cpu.snapshot();
  assert.equal(list, typeList);
  assert.equal(bytes(type, 4).toString("ascii"), "INIT");
  assert.equal(word(type + 4) + 1, 3);
  const references = typeList + word(type + 6);
  for (let candidate = 0; candidate <= id; candidate++) {
    until(0x40dcb6); // CMP.W (A2),D2 walks the twelve-byte reference records.
    const entry = machine.cpu.snapshot().a2;
    assert.equal(entry, references + 12 * candidate);
    assert.equal(word(entry), candidate);
    assert.equal(step().after.flags.z, candidate === id);
  }
  const reference = references + 12 * id;

  // Compare both map entries before the ROM fills in the handle.
  const diskMap = 0x25a00;
  const onDisk = (entry: number, length: number) => disk.subarray(diskMap + entry - map, diskMap + entry - map + length);
  assert.deepEqual(bytes(type, 8), onDisk(type, 8));
  assert.deepEqual(bytes(reference, 12), onDisk(reference, 12));
  assert.equal(long(reference + 8), 0);
  const dataOffset = long(map) + (long(reference + 4) & 0xffffff);
  return { reference, dataOffset };
}

function loadInitResource(session: BootSession, disk: Buffer, id: number, resultSlot: number,
  { imageOffset, size }: (typeof startupResources)[number]) {
  const { machine, step, until, bytes, word, long } = session;
  const { reference, dataOffset } = findInitReference(session, disk, id);
  assert.equal(0x4800 + dataOffset + 4, imageOffset);
  until(0x40deea); // _Read the length prefix.
  const pb = machine.cpu.snapshot().a0, lengthBuffer = long(pb + 32);
  assert.deepEqual([word(pb + 24), long(pb + 36), long(pb + 46)], [2, 4, dataOffset]);
  until(0x40deec);
  assert.equal(long(lengthBuffer), size);
  assert.equal(size, disk.readUInt32BE(imageOffset - 4));

  until(0x40de1e); // MOVE.L A0,8(A2) enters the new handle in the map.
  const handle = machine.cpu.snapshot().a0;
  step();
  assert.equal(long(reference + 8), handle);
  until(0x40de8a); // The loader has skipped the prefix and now requests the payload.
  until(0x40deea);
  const data = long(handle);
  assert.equal(machine.cpu.snapshot().a0, pb);
  assert.deepEqual([word(pb + 24), long(pb + 32), long(pb + 36), long(pb + 46)], [2, data, size, dataOffset + 4]);
  until(0x40deec);
  assert.deepEqual([word(pb + 16), long(pb + 40)], [0, size]);
  const payload = disk.subarray(imageOffset, imageOffset + size);
  assert.deepEqual(bytes(data, size), payload);

  until(0x10270);
  assert.equal(machine.cpu.snapshot().a7, resultSlot);
  assert.equal(long(resultSlot), handle);
  assert.equal(long(handle), 0xa0000000 + data); // Locked resource.
  if (id === 0) {
    const resource = inspectedResource(disk, "System", "INIT", 0);
    assert.deepEqual(Buffer.from(resource.payload), disk.subarray(0x4904, 0x4904 + 650));
    const stack = { ram: machine.ram, address: resultSlot };
    assert.deepEqual(locateStackResource(stack, inspectMfs(disk), { type: "INIT", id: 0 }),
      { file: "System", type: "INIT", id: 0, offset: 0 });
    assert.deepEqual(compareStackResource(stack, resource.payload),
      { handle: 0xb94, master: 0xa00023fe, start: 0x23fe, mismatch: -1 });
  }
  assert.equal(step().after.d7, handle);
  until(0x10278); // _DetachResource cleared the map entry. D7 still owns the handle.
  assert.equal(long(reference + 8), 0);
  const pointer = long(handle);
  assert.equal(pointer, 0x80000000 + data);
  assert.equal(step().after.a0, handle);
  assert.equal(step().after.a0, pointer);
  return { data, pointer, payload };
}

function installInitResource(session: BootSession, resource: ReturnType<typeof loadInitResource>, global: number) {
  const { step, until, bytes, word, long } = session;
  const { data, pointer, payload } = resource;
  assert.equal(word(0x1027c), 0x4e90); // JSR (A0)
  const call = step();
  assert.equal(call.before.pc, 0x1027c);
  assert.deepEqual([call.after.pc, call.after.physicalPc], [pointer, data]);
  assert.equal(call.after.a7, call.before.a7 - 4);
  assert.equal(long(call.after.a7), 0x1027e);
  assert.deepEqual(bytes(data, payload.length), payload);
  assert.equal(word(data), 0x6000); // BRA.W to the ten-byte installer at the end of the resource.
  const installer = payload.length - 10;
  assert.equal(word(data + 2), installer - 2);
  const branch = step();
  assert.deepEqual([branch.after.pc, branch.after.physicalPc, branch.after.a7], [pointer + installer, data + installer, call.after.a7]);

  const body = pointer + 4;
  assert.equal(step().after.a0, body); // LEA body(PC),A0
  assert.notEqual(long(global), body);
  assert.equal(long(data + installer + 4), 0x21c80000 + global); // MOVE.L A0,global.W
  step();
  assert.equal(long(global), body);
  const ret = step(); // RTS to the boot code.
  assert.deepEqual([ret.after.pc, ret.after.a7], [0x1027e, call.before.a7]);

  until(0x10286);
  assert.equal(step().after.pc, 0x10288);
  assert.deepEqual([word(data), word(data + 2)], [0x4e71, installer - 2]);
  assert.equal(step().after.pc, 0x1028a);
  assert.equal(long(data), 0x4e714e71);
}

function skipMissingInit({ machine, step, until, long }: BootSession, resultSlot: number) {
  until(0x10270);
  assert.equal(machine.cpu.snapshot().a7, resultSlot);
  assert.equal(long(resultSlot), 0);
  assert.equal(step().after.d7, 0);
  assert.equal(step().after.pc, 0x102d8); // BEQ bypasses detach, call and patch.
  assert.equal(step().after.a7, resultSlot + 4);
  assert.equal(step().after.pc, 0x1028a);
}

function verifyInitLoop(session: BootSession, disk: Buffer) {
  const { machine, step, bytes, long } = session;
  const installed = [];
  for (let id = 0; id < 32; id++) {
    const resultSlot = beginInitLookup(session, id);
    const expected = startupResources[id];
    if (expected) {
      const resource = loadInitResource(session, disk, id, resultSlot, expected);
      const { global } = expected;
      installInitResource(session, resource, global);
      installed.push({ ...resource, global });
    } else {
      skipMissingInit(session, resultSlot);
    }
    assert.equal(machine.cpu.snapshot().a7, resultSlot + 4);
    assert.equal(step().after.d6, id + 1); // ADDQ.W, CMPI.W #32, BLT
    step();
    assert.equal(step().after.pc, id === 31 ? 0x10292 : 0x10264);
  }
  // Each low-memory pointer and the body it selects survive the remaining lookups.
  for (const { data, pointer, payload, global } of installed) {
    assert.equal(long(global), pointer + 4);
    assert.equal(long(data), 0x4e714e71);
    assert.deepEqual(bytes(data + 4, payload.length - 4), payload.subarray(4));
  }
}

function openFinderFork({ machine, step, until, bytes, word, long, pascalString }: BootSession, disk: Buffer) {
  until(0x10330); // _GetFileInfo for the first boot-block name.
  const info = machine.cpu.snapshot().a0, name = long(info + 18);
  assert.deepEqual([pascalString(0x1005a), pascalString(0x1001a)], ["Finder", "Finder"]);
  assert.equal(name, 0x1005a);
  until(0x40439e); // Directory search returned the matching MFS entry in A5.
  const { a5: entry, a2: vcb } = machine.cpu.snapshot();
  const cache = long(vcb + 84);
  assert.deepEqual([word(cache - 2), entry - cache], [4, 0x74]);
  assert.deepEqual(bytes(entry, 57), disk.subarray(0x874, 0x874 + 57));
  assert.equal(pascalString(entry + 50), "Finder");
  const number = long(entry + 18), block = word(entry + 32), length = long(entry + 34);
  assert.deepEqual([number, block, length], [3, 147, 45568]);
  until(0x10332);
  assert.deepEqual([word(info + 16), long(info + 48), word(info + 62), long(info + 64)], [0, number, block, length]);
  until(0x102be);
  assert.equal(step().after.pc, 0x102c8); // The successful branch skips the fallback name.

  until(0x102d0); // _Launch takes the ten-byte block at A0.
  const launch = machine.cpu.snapshot();
  assert.equal(launch.a0, launch.a7);
  assert.deepEqual([long(launch.a0), word(launch.a0 + 4), long(launch.a0 + 6)], [name, 0, 0]);
  assert.equal(word(0x102d0), 0xa9f2);
  assert.equal(step().after.pc, 0x401018);
  until(0x404c98); // _OpenResFile(&CurApName)
  assert.equal(long(machine.cpu.snapshot().a7), 0x910);
  assert.equal(pascalString(0x910), "Finder");
  until(0x40d86a); // _OpenRF on the default volume.
  const open = machine.cpu.snapshot().a0;
  assert.deepEqual([long(open + 18), word(open + 22)], [0x910, 0]);
  until(0x403f38);
  assert.equal(machine.cpu.snapshot().a5, entry);
  until(0x40d86c);
  const fileRef = word(open + 24), fcb = long(0x34e) + fileRef;
  assert.deepEqual([word(open + 16), fileRef, long(fcb), word(fcb + 6), long(fcb + 8)], [0, 32, number, block, length]);
  const imageOffset = word(vcb + 36) * 512 + (block - 2) * long(vcb + 28);
  assert.equal(imageOffset, 0x26400);
  return { fileRef, imageOffset };
}

/** Match the ROM's selected CODE reference and completed file read with the original disk. */
function readFinderCode({ machine, until, bytes, word, long }: BootSession, disk: Buffer,
  fork: ReturnType<typeof openFinderFork>, id: number, imageOffset: number, size: number) {
  until(0x40de8a); // Resource Manager is about to read the payload.
  const { a2: reference, a1: handle } = machine.cpu.snapshot();
  const map = long(long(0xa50)), type = map + 0x6e;
  assert.equal(word(map + 20), fork.fileRef);
  assert.equal(bytes(type, 4).toString("ascii"), "CODE");
  assert.equal(reference, map + word(map + 24) + word(type + 6) + id * 12);
  assert.equal(word(reference), id);
  assert.equal(long(reference + 8), handle);
  const fields = long(reference + 4); // Attribute byte followed by 24-bit offset into the data area.
  assert.equal(fields >>> 24, id === 1 ? 0x34 : 0x20);
  const offset = long(map) + (fields & 0xffffff) + 4;
  assert.equal(fork.imageOffset + offset, imageOffset);
  assert.equal(disk.readUInt32BE(imageOffset - 4), size);
  const address = long(handle) & 0xffffff;
  until(0x40deea);
  const pb = machine.cpu.snapshot().a0;
  assert.deepEqual([word(pb + 24), long(pb + 46), long(pb + 36), long(pb + 32)], [fork.fileRef, offset, size, address]);
  until(0x40deec);
  assert.deepEqual([word(pb + 16), long(pb + 40)], [0, size]);
  const payload = disk.subarray(imageOffset, imageOffset + size);
  assert.deepEqual(bytes(address, size), payload);
  const resource = inspectedResource(disk, "Finder", "CODE", id);
  assert.equal(resource.payloadOffset, offset);
  assert.deepEqual(Buffer.from(resource.payload), bytes(address, size));
  return { handle, address, payload };
}

function verifyFinderEntry(session: BootSession, disk: Buffer) {
  const { machine, step, until, bytes, word, long } = session;
  const fork = openFinderFork(session, disk);
  const segment = readFinderCode(session, disk, fork, 1, 0x266b8, 3704); // Preloaded inside _OpenResFile.
  until(0x404c9a);
  assert.equal(word(machine.cpu.snapshot().a7), fork.fileRef);
  until(0x404bb4); // _GetResource('CODE', 0)
  const args = machine.cpu.snapshot().a7;
  assert.deepEqual([word(args), bytes(args + 2, 4).toString("ascii")], [0, "CODE"]);
  const code0 = readFinderCode(session, disk, fork, 0, 0x26504, 432);
  until(0x404bb6);
  const stack = { ram: machine.ram, address: machine.cpu.snapshot().a7 };
  assert.equal(stack.address, args + 6);
  assert.deepEqual(locateStackResource(stack, inspectMfs(disk), { type: "CODE", id: 0 }),
    { file: "Finder", type: "CODE", id: 0, offset: 0 });
  assert.equal(locateStackResource(stack, inspectMfs(disk), { type: "CODE", id: 1 }), undefined);
  assert.deepEqual(compareStackResource(stack, code0.payload),
    { handle: 0x4d94, master: 0x600079e0, start: 0x79e0, mismatch: -1 });
  verifyFinderHeap(session, disk);
  until(0x404cec); // Copy the CODE 0 jump table into the application's A5 world.
  const { a0: source, a1: table, a3: stub, a5, d0: count } = machine.cpu.snapshot();
  assert.equal(long(0x930), code0.handle);
  assert.deepEqual([source & 0xffffff, count, table - a5, stub - table], [code0.address + 16, 416, 32, 2]);
  until(0x404d0c);
  assert.deepEqual(bytes(table, count), code0.payload.subarray(16));
  assert.equal(step().after.pc, stub); // JSR (A3) enters the first copied jump-table entry.
  assert.equal(long(stub), 0x3f3c0001); // MOVE.W #1,-(SP)
  const push = step();
  assert.deepEqual([push.after.pc, word(push.after.a7)], [stub + 4, 1]);
  assert.equal(word(stub + 4), 0xa9f0); // _LoadSeg
  assert.equal(step().after.pc, 0x401018);
  until(0x404b50, pc => assert.notEqual(pc, 0x40deea, "_LoadSeg should reuse the preloaded segment without a file read"));
  assert.equal(machine.cpu.snapshot().a0, segment.handle);
  assert.equal(long(segment.handle) & 0xffffff, segment.address);

  until(0x404ba2); // The ROM has patched the jump table and will retry the same entry.
  const entries = segment.payload.readUInt16BE(2);
  assert.equal(segment.payload.readUInt16BE(0), 0); // First entry starts at the base of the table.
  assert.equal(entries, 24);
  for (let i = 0; i < entries; i++) {
    const entry = table + 8 * i, offset = code0.payload.readUInt16BE(16 + 8 * i);
    assert.deepEqual([word(entry), word(entry + 2), long(entry + 4)], [1, 0x4ef9, segment.address + 4 + offset]);
  }
  assert.equal(step().after.pc, stub);
  const entry = step().after.pc; // The patched JMP.L now reaches CODE 1, four bytes past its header.
  assert.equal(entry, segment.address + 4);
  const first = step(); // JSR ($0E5C,PC)
  assert.deepEqual(first.accesses.filter(access => access.kind === "read"),
    Array.from(segment.payload.subarray(4, 8), (value, i) => ({ kind: "read", address: entry + i, value })));
  assert.equal(long(entry), 0x4eba0e5c);
  assert.equal(first.after.pc, entry + 2 + 0xe5c);
  assert.equal(long(first.after.a7), entry + 4);
}

function verifyFirstDesktopPaint({ machine, step, until, word, long }: BootSession) {
  until(0x4e9a); // Finder CODE 1: _InitGraf
  assert.equal(word(0x4e9a), 0xa86e);
  const base = machine.via.screenBase(), before = renderMac128kScreen(machine);
  assert.equal(base, 0x1a700);
  const band = 512 * 12;
  // The pinned reference renderer supplies one luminance byte per dot (black = 0, white = 255).
  assert.equal(sha256(before.subarray(0, band)), "70e80fa1881694f90e583318ccedd2cd842e7fcc1527a000ecf6325e9d5ea39d");
  assert.equal(before[5], 255); // (5,0) is bit 2 of the first byte.

  const changes: RamWrite[] = [];
  const stopWatching = machine.ram.observeWrites(write => {
    if (write.before !== write.after && write.address >= base && write.address < base + before.length / 8) changes.push(write);
  });
  const sameVideoPage = () => assert.equal(machine.via.screenBase(), base);
  try {
    until(0x4e9c, sameVideoPage);
    assert.equal(word(0x4e9c), 0xa8fe); // _InitFonts
    until(0x4e9e, sameVideoPage);
    assert.equal(word(0x4e9e), 0xa912); // _InitWindows
    until(0x40bc76, sameVideoPage);
    assert.equal(word(0x40bc76), 0xa8a2); // _PaintRect
    const rect = long(machine.cpu.snapshot().a7);
    assert.equal(rect, 0x9fa);
    assert.deepEqual([word(rect), word(rect + 2), word(rect + 4), word(rect + 6)], [0, 0, 12, 512]);
    const [area, pen] = inspectMacTrapArguments(machine, word(0x40bc76), machine.cpu.snapshot().a7, finderToolbox);
    assert.deepEqual(area?.drawing?.bounds, [0, 0, 12, 512]);
    assert.equal(area?.drawing?.bitmap?.base, base);
    assert.equal(pen?.target, 0x5cc4 + 58);
    assert.deepEqual(pen?.preview?.bytes, new Uint8Array(8).fill(255));
    const inspect = (y: number) => inspectMacRegions(machine, undefined, { x: 5, y }, finderToolbox);
    assert.equal(inspect(0).operation, "PaintRect");
    assert.equal(inspect(0).inside, true);
    assert.equal(inspect(12).inside, false);

    until(0x40763e, sameVideoPage);
    assert.deepEqual(changes, []); // Includes writes through any alias of screen RAM.
    assert.equal(word(base), 0xfaaa);
    assert.equal(word(0x40763e), 0x3ac0); // MOVE.W D0,(A5)+
    const store = step();
    assert.deepEqual([store.before.a5, store.before.d0 & 0xffff, store.after.a5], [base, 0xffff, base + 2]);
    assert.deepEqual(changes, [
      { address: base, before: 0xfa, after: 0xff },
      { address: base + 1, before: 0xaa, after: 0xff },
    ]);
  } finally {
    stopWatching();
  }
  const first = renderMac128kScreen(machine);
  assert.equal(first[5], 0);
  assert.equal(sha256(first.subarray(0, band)), "e75bac3df6c53393a6c33854a66bc445005da8007e6a984755f8ad50a78c88cc");
  until(0x40bc78, sameVideoPage); // Return from this _PaintRect, before the next rectangle is prepared.
  const painted = renderMac128kScreen(machine);
  assert.equal(painted.reduce((n, pixel, i) => n + Number(pixel !== before[i]), 0), 3060);
  assert.ok(painted.subarray(0, band).every(pixel => pixel === 0));
  assert.deepEqual(painted.subarray(band), before.subarray(band));
}

function verifyQuickDrawText({ machine, until, step, word }: BootSession, text: string, address: number,
  x: number, y: number, endX: number, dots: number, trace?: () => void) {
  const { pc, a7 } = machine.cpu.snapshot();
  const args = inspectMacTrapArguments(machine, word(pc), a7, finderToolbox);
  const [string, position, font, size, style] = args.slice(-5);
  const icon = pc === 0x40f7c8;
  assert.deepEqual([string?.value, string?.slot, position?.value], [`“${text}”`, address, `(${x},${y})`]);
  assert.deepEqual([font?.value, size?.value, style?.value], icon ? ["Geneva", "9 pt", "plain"] : ["Chicago", "12 pt (default)", "plain"]);
  const bytes = text === "⟨$14⟩" ? Uint8Array.of(0x14) : new TextEncoder().encode(text);
  assert.deepEqual(string?.glyphs, { file: "System", id: icon ? 393 : 12, bytes, truncated: false });
  const before = renderMac128kScreen(machine);
  const call = macCall(machine, step(), false);
  assert.ok(call && call !== "unreadable");
  trace?.();
  until(pc + 2);
  const [pen] = inspectMacTrapReturn(machine, call, machine.cpu.snapshot().a7, finderToolbox);
  assert.equal(pen?.value, `(${endX},${y})`);
  assert.equal(pen?.slot, position?.slot);
  const after = renderMac128kScreen(machine);
  let changed = 0;
  for (let i = 0; i < after.length; i++) {
    if (after[i] === before[i]) continue;
    assert.ok(i % 512 >= x && i % 512 < endX && Math.abs(Math.floor(i / 512) - y) <= 12, text);
    changed++;
  }
  assert.equal(changed, dots, text);
}

const finderDesktopHash = "95792b126abba5fccbaee03380b89461998cf84ff5c13bcfe29b4ecf304f9dad";

/** Check the selected dot independently, then compare every other dot with the original screen. */
function verifyFinderFrame(screen: Uint8Array, firstDot: "black" | "white", originalHash: string) {
  const index = 5 * 512 + 43;
  assert.equal(screen[index], firstDot === "black" ? 0 : 255);
  const reference = screen.slice();
  reference[index] = 0;
  assert.equal(sha256(reference), originalHash);
}

function verifyFinderMenuBar(session: BootSession, disk: Uint8Array, firstDot: "black" | "white" = "black") {
  const { machine, until, step, word, long, bytes, pascalString } = session;
  until(0x40bc90); // _InitWindows fills the rounded desktop with the pattern at $0A3C.
  assert.equal(word(0x40bc90), 0xa8b4);
  const sp = machine.cpu.snapshot().a7, bounds = long(sp + 8);
  assert.deepEqual([long(sp), word(sp + 4), word(sp + 6)], [0xa3c, 16, 16]);
  assert.deepEqual([word(bounds), word(bounds + 2), word(bounds + 4), word(bounds + 6)], [0, 0, 342, 512]);
  assert.equal(bytes(0xa3c, 8).toString("hex"), "aa55aa55aa55aa55");
  until(0x40bc92);
  assert.equal(sha256(renderMac128kScreen(machine)), "3c1f877f14e65220093b855b87b2a8327fdad9588504e2dbb92d1a1efe260a72",
    "the whole screen matches the reference after _FillRoundRect");

  until(0xe2ae); // Finder asks the Menu Manager to draw its installed menus.
  assert.equal(word(0xe2ae), 0xa937);
  verifyLoadedSegments(session, disk);
  const before = renderMac128kScreen(machine);
  assert.equal(sha256(before), "af72a7bb105df39d0dd44e6fe75cd94337fa2ce307f56865ad52b92afb8c5389");
  assert.equal(step().after.pc, 0x401018);
  for (const [title, pointer, x, endX, dots] of [
    ["\x14", 0xe9a4, 18, 29, 63], ["File", 0x111f8, 42, 65, firstDot === "black" ? 84 : 83], ["Edit", 0xed9c, 78, 103, 96],
    ["View", 0xee14, 116, 148, 121], ["Special", 0xee6c, 161, 207, 167],
  ] as const) {
    until(0x40c91c);
    assert.equal(word(0x40c91c), 0xa884);
    assert.equal(long(machine.cpu.snapshot().a7), pointer);
    assert.equal(pascalString(pointer), title);
    const trace = title === "File" ? () => verifyFileGlyph(session, disk, firstDot) : undefined;
    verifyQuickDrawText(session, title === "\x14" ? "⟨$14⟩" : title, pointer + 1, x, 14, endX, dots, trace);
  }
  until(0xe2b0, pc => assert.notEqual(pc, 0x40c91c, "only five menu titles"));
  const after = renderMac128kScreen(machine);
  assert.equal(after.reduce((n, pixel, i) => n + Number(pixel !== before[i]), 0), firstDot === "black" ? 531 : 530);
  verifyFinderFrame(after, firstDot, "db6f6a1d0cecd3ea639a0179e4460ecaf2e284109336c3dcaeefbf12e5ad6d59");
  assert.deepEqual(after.subarray(20 * 512), before.subarray(20 * 512));
}

function verifyFinderDesktop(session: BootSession) {
  const { machine, until, word, long, bytes } = session;
  function copyIcon(top: number, mode: 1 | 2 | 3) {
    until(0xcd82);
    assert.equal(word(0xcd82), 0xa8ec); // _CopyBits
    const sp = machine.cpu.snapshot().a7, rect = long(sp + 6);
    assert.equal(word(sp + 4), mode);
    assert.deepEqual([word(rect), word(rect + 2), word(rect + 4), word(rect + 6)], [top, 456, top + 32, 488]);
    const [src, dst, from, to, transfer, mask] = inspectMacTrapArguments(machine, word(0xcd82), sp, finderToolbox);
    const source = (top === 28 ? 0x12070 : 0x12178) + (mode === 1 ? 0 : 128);
    assert.deepEqual([src?.baseTarget, src?.bitmap?.rowBytes, dst?.baseTarget, dst?.bitmap?.rowBytes], [source, 4, 0x1a700, 64]);
    assert.deepEqual(from?.drawing?.bounds, [0, 0, 32, 32]);
    assert.deepEqual(to?.drawing?.bounds, [top, 456, top + 32, 488]);
    assert.equal(transfer?.value, ["", "srcOr (1)", "srcXor (2)", "srcBic (3)"][mode]);
    assert.equal(mask?.value, "NIL");
    const point = { x: 456, y: top };
    assert.equal(inspectMacRegions(machine, from!.drawing!, point).inside, undefined);
    assert.equal(inspectMacRegions(machine, to!.drawing!, point).inside, true);
    // Each 32-bit source row lands in a four-byte slice of a 64-byte screen row.
    const bits = bytes(source, 128);
    assert.deepEqual(Buffer.from(src!.preview!.bytes), bits);
    const icon = () => Buffer.concat(Array.from({ length: 32 }, (_, i) => bytes(0x1a700 + (top + i) * 64 + 57, 4)));
    const before = icon();
    until(0xcd84);
    assert.deepEqual(icon(), before.map((b, i) => mode === 3 ? b & ~bits[i]! : mode === 1 ? b | bits[i]! : b ^ bits[i]!));
  }

  for (const [label, top, address] of [["System Disk", 28, 0x12f1e], ["Trash", 284, 0xed5c], ["System Disk", 28, 0x106f2]] as const) {
    copyIcon(top, 3); // srcBic clears the icon silhouette.
    copyIcon(top, 1); // srcOr draws the icon bits.
    until(0x40f7c8);
    assert.equal(word(0x40f7c8), 0xa885); // _DrawText(buffer, firstByte, byteCount)
    const sp = machine.cpu.snapshot().a7, buffer = long(sp + 4) & 0xffffff;
    assert.deepEqual([buffer, word(sp + 2), word(sp)], [address, 0, label.length]);
    assert.equal(bytes(buffer + word(sp + 2), word(sp)).toString("latin1"), label);
    if (label === "System Disk") {
      verifyQuickDrawText(session, label, address, 444, 70, 500, 121);
      copyIcon(top, 2); // srcXor highlights the selected disk.
    } else verifyQuickDrawText(session, label, address, 459, 326, 485, 54);
  }

  // Reference luminance at the matching _CopyBits return, before any mouse input.
  const screen = renderMac128kScreen(machine);
  const regions = [
    ["menu bar", 0, 0, 512, 20, "d5d0d2a7a96bcc55bb270ade9fa2b7c42aa9ebbd4a672cc68999c7012fbf3eca"],
    ["System Disk icon", 456, 28, 32, 32, "de85e0756aa8aac7231c83136f2c08a9da8812e6a0a82cb6fc64636f3b275e4c"],
    ["System Disk label", 441, 60, 62, 12, "58ad5499848ae060cb3d928ec3a58d1408fe4ec1bcefeb1020e582d2b9248c3b"],
    ["Trash icon", 456, 284, 32, 32, "2e1028cbeefcc7342326e047c42252524cedcbfdc920d3645ecf1f82587d3ae5"],
    ["Trash label", 456, 316, 32, 12, "ce99db283e3152594f90c73ce51c1fe5d87f863fcef106f4ede3e2659ef607d2"],
  ] as const;
  for (const [name, left, top, width, height, expected] of regions) {
    const hash = createHash("sha256");
    for (let y = top; y < top + height; y++) {
      const start = 512 * y + left;
      hash.update(screen.subarray(start, start + width));
    }
    assert.equal(hash.digest("hex"), expected, name);
  }
  assert.equal(sha256(screen), finderDesktopHash, "Finder desktop");
}

test("the Macintosh cold-boots Finder, opens System Disk, follows M0110 shortcuts and closes Note Pad on protected media", systemMedia, async () => {
  const disk = systemDisk();
  const session = await boot(disk);
  verifyBootBlocks(session, disk);
  verifyVolumeMount(session, disk);
  verifySystemResourceFork(session, disk);
  session.until(0x400a24);
  const { a5, a7 } = session.machine.cpu.snapshot();
  assert.deepEqual([session.long(0x904), a5, session.long(a5), session.long(0xfbb4)], [0xffffffff, 0xfbb8, 0xfbb4, 0xfa62]);
  assert.deepEqual([session.long(a7 + 4), session.word(a7 + 2), session.word(a7)], [0xa00016e6, 0, 21]);
  verifyQuickDrawText(session, "Welcome to Macintosh.", 0x16e6, 192, 108, 345, 508);
  verifyInitLoop(session, disk);
  verifyFinderEntry(session, disk);
  verifyFirstDesktopPaint(session);
  verifyFinderMenuBar(session, disk);
  verifyFinderDesktop(session);
  verifyNotePad(session, disk);
  verifyFinderMouse(session);
});

test("flipping one bit in Chicago 12 removes just the first dot of File on a fresh Finder boot", systemMedia, async () => {
  const original = systemDisk(), volume = inspectMfs(original);
  const system = volume.files.find(file => file.name === "System")!;
  const font = inspectedResource(original, "System", "FONT", 12);
  const dot = inspectMacFont(font.payload).glyph(0x46).dot(0, 3);
  const copy = volume.copyWithByte(system.resource, font.payloadOffset + dot.address, font.payload[dot.address]! ^ (1 << dot.bit));
  const expected = Uint8Array.from(original);
  assert.equal(original[0x15dbc], 0xbf);
  expected[0x15dbc] = 0xbe;
  assert.deepEqual(copy, expected);

  const session = await boot(copy);
  for (const pc of [0x1016c, 0x101c6, 0x10292, 0x102d0, 0x4e9a]) session.until(pc);
  verifyFinderMenuBar(session, copy, "white");
  session.until(0x6570); // First return to Finder's event loop.
  verifyFinderFrame(renderMac128kScreen(session.machine), "white", finderDesktopHash);
});

test("Command-O opens the selected System Disk when Finder's File menu assigns O to Open", systemMedia, async () => {
  const disk = systemDisk();
  const volume = inspectMfs(disk), finder = volume.files.find(file => file.name === "Finder")!;
  const resource = inspectedResource(disk, "Finder", "MENU", 2);
  const menu = inspectMacMenu(resource.payload);
  assert.deepEqual([menu.id, menu.title], [2, "File"]);
  assert.deepEqual(menu.items.map(item => [item.name, item.shortcut]), [
    ["Open", undefined], ["Duplicate", "D"], ["Get Info", "I"], ["Put Back", undefined], ["-", undefined],
    ["Close", undefined], ["Close All", undefined], ["Print", undefined], ["-", undefined], ["Eject", "E"],
  ]);
  const keyByte = (index: number) => volume.locate(finder.resource, resource.payloadOffset + menu.items[index]!.keyOffset, 1).spans[0]!;
  const open = keyByte(0), info = keyByte(2);
  assert.deepEqual([open.imageOffset, open.bytes[0], info.imageOffset, info.bytes[0]], [0x2f69c, 0, 0x2f6b7, 0x49]);
  disk[open.imageOffset] = 0x4f;
  assert.equal(inspectMacMenu(inspectedResource(disk, "Finder", "MENU", 2).payload).items[0]!.shortcut, "O");
  const session = await boot(disk);
  for (const pc of [0x1016c, 0x101c6, 0x10292, 0x102d0, 0x4e9a, 0xe2ae]) session.until(pc);
  verifyFinderDesktop(session);
  selectSystemDisk(session);
  verifyFinderOpenShortcut(session);
});

test("the Macintosh rejects a readable master directory block with a damaged MFS signature", systemMedia, async () => {
  const disk = systemDisk();
  disk[1025] = 0xd6; // $D2D7 becomes $D2D6 in this in-memory copy.
  const session = await boot(disk);
  const { machine, step, until, word, long } = session;
  const mountPB = readMasterDirectoryBlock(session, disk);

  assert.equal(step().after.flags.z, false);
  assert.equal(step().after.pc, 0x403a7c);
  until(0x1016e);
  assert.deepEqual([machine.cpu.snapshot().d0 & 0xffff, word(mountPB + 16)], [0xffc7, 0xffc7]); // −57, no Mac volume.
  assert.deepEqual([long(0x352), long(0x358), long(0x35c)], [0, 0, 0]);
  assert.equal(step().after.pc, 0x1031a);
});

test("the Macintosh with no disk returns zero bytes, tries the absent external drive and retries the internal drive", {
  skip: !process.env.MAC128_ROM && "Set MAC128_ROM to the original 64 KiB Macintosh ROM.",
}, async () => {
  const { machine, step, until, bytes, word, long } = await boot();
  const before = bytes(0x10000, 1024);
  for (const [drive, error] of [[1, -65], [2, -64], [1, -65]] as const) {
    until(0x4004e8);
    assert.equal(word(0xfc16), drive);
    assert.equal(step().after.pc, 0x401018);
    until(0x4004ea);
    assert.equal(machine.cpu.snapshot().d0 | 0, error);
    assert.deepEqual([word(0xfc10), long(0xfc28)], [error & 0xffff, 0]);
    assert.equal(step().after.pc, 0x4004ee);
  }
  assert.deepEqual(bytes(0x10000, 1024), before);
});
