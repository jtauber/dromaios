import assert from "node:assert/strict";
import { test } from "node:test";
import { Mac400kDisk } from "../../../src/components/devices/mac-400k-disk.js";
import { MacFloppy } from "../../../src/machines/68000/mac-128k/floppy.js";
import { restoreMac128k } from "../../../src/machines/68000/mac-128k/checkpoint.js";
import type { Mac128k } from "../../../src/machines/68000/mac-128k/board.js";
import { boot, macSession, systemDisk, systemMedia } from "./mac-128k-session.js";

const entry = 0x1008a, writePB = 0x10800, readPB = 0x10840;
const source = 0x11000, destination = 0x11400, offset = 0x35c00; // Block 430, track 38, sector 2.
const payload = Buffer.from(Array.from({ length: 512 }, (_, i) => (0xa7 + 31 * i + 19 * (i >> 8)) & 255));

/** After the ROM hands control to the boot blocks, put two synchronous Device Manager calls in guest RAM. */
async function sectorProgram(disk: Buffer, writable: boolean) {
  const session = await boot(disk, { writable });
  session.until(entry);
  const { ram } = session.machine;
  function put(address: number, bytes: Uint8Array) { bytes.forEach((value, i) => ram.write(address + i, value)); }
  for (const [pb, buffer] of [[writePB, source], [readPB, destination]] as const) {
    const params = Buffer.alloc(50);
    params.writeUInt16BE(1, 22);      // Internal drive.
    params.writeInt16BE(-5, 24);      // Sony driver.
    params.writeUInt32BE(buffer, 32);
    params.writeUInt32BE(512, 36);
    params.writeUInt16BE(1, 44);      // fsFromStart.
    params.writeUInt32BE(offset, 46);
    put(pb, params);
  }
  put(source, payload);
  put(destination, Buffer.alloc(512, 0xcc));
  put(entry, Buffer.from("41f900010800a00341f900010840a0024e71", "hex")); // LEA writePB,A0; _Write; LEA readPB,A0; _Read; NOP.
  return session;
}

test("the IWM commits a complete field when Q7 drops and discards a field interrupted by reset", () => {
  const raw = new Uint8Array(Mac400kDisk.size);
  raw.set(payload, 0);
  const sourceDisk = new Mac400kDisk(raw), drive = new MacFloppy();
  drive.mount(raw.fill(0), { writable: true });
  drive.read(13); // Q6 high during drive setup.
  drive.read(9);  // Select the internal drive.
  drive.read(3);  // CA1 high, CA0 and CA2 low: motor-on command.
  drive.read(7); drive.read(6); // Pulse LSTRB.
  drive.read(2); drive.read(5); // Lower head (CA2:CA0 = 100).
  for (let i = 0; i < 50; i++) drive.read(12); // Through the first address epilogue.
  drive.read(13);
  const before = drive.snapshot().disk!;
  for (let i = 50; i < 768; i++) {
    if (i > 50) assert.equal(drive.read(12), 0xc0);
    drive.write(i === 50 ? 15 : 13, sourceDisk.read(0, i));
    if (i === 400) {
      const interrupted = new MacFloppy(drive.snapshot());
      interrupted.reset();
      assert.equal(interrupted.snapshot().shifted, undefined);
      assert.deepEqual(interrupted.snapshot().disk, before);
    }
  }
  assert.equal(drive.snapshot().disk, before);
  drive.read(14); // Drop Q7.
  const exported = drive.exportImage();
  assert.deepEqual(Buffer.from(exported.subarray(0, 512)), payload);
  exported.fill(0);
  assert.deepEqual(Buffer.from(drive.exportImage().subarray(0, 512)), payload);
  drive.eject();
  assert.throws(() => drive.exportImage(), /No disk/);
});

test("the ROM Sony driver writes block 430 through the IWM and reads all 512 bytes back", systemMedia, async () => {
  const disk = systemDisk();
  const session = await sectorProgram(disk, true);
  const { machine, until, word, long, bytes } = session;
  const before = machine.iwm.snapshot().disk!;
  const shifted: number[] = [];
  let midpoint: ReturnType<Mac128k["snapshot"]> | undefined, phase = 0, handshakes = 0;
  until(entry + 8, (pc, record) => {
    for (const access of record.accesses) {
      if (access.kind === "read" && access.address === 0xdff9ff && pc >= 0x4023f2 && pc <= 0x4024ea) {
        assert.equal(access.value, 0xc0); // Ready with no underrun.
        handshakes++;
      }
      if (access.kind !== "write" || access.address < 0xdfe1ff || access.address > 0xdfffff) continue;
      if (!shifted.length) {
        assert.deepEqual([pc, access.address], [0x4023e6, 0xdfffff]);
        const drive = machine.iwm.snapshot();
        assert.deepEqual([drive.drive.track, drive.position, drive.writable], [38, 4 * 768 + 51, true]);
      } else assert.equal(access.address, 0xdffbff);
      shifted.push(access.value);
      if (shifted.length === 360) {
        midpoint = machine.snapshot();
        phase = session.phase();
        assert.deepEqual(midpoint.iwm.shifted, shifted);
        assert.equal(midpoint.iwm.disk, before); // No complete field yet.
      }
    }
  });
  assert.equal(shifted.length, 717);
  assert.equal(handshakes, 716);
  assert.deepEqual(shifted.slice(0, 10), [0xff, 0x3f, 0xcf, 0xf3, 0xfc, 0xff, 0xd5, 0xaa, 0xad, 0x9a]);
  assert.deepEqual(shifted.slice(-4), [0xde, 0xaa, 0xff, 0xff]);
  assert.deepEqual([machine.cpu.snapshot().d0, word(writePB + 16), long(writePB + 40)], [0, 0, 512]);

  const expected = Buffer.from(disk);
  payload.copy(expected, offset);
  assert.deepEqual(Buffer.from(machine.iwm.snapshot().disk!), expected);
  assert.deepEqual(Buffer.from(before), systemDisk());
  assert.deepEqual(disk, Buffer.from(before));
  assert.deepEqual(bytes(destination, 512), Buffer.alloc(512, 0xcc));

  const decoded = new Set<number>();
  until(entry + 16, (pc, record) => {
    for (const access of record.accesses) {
      if (access.kind === "write" && access.address >= destination && access.address < destination + 512) {
        assert.ok([0x402236, 0x40224a, 0x402266].includes(pc));
        decoded.add(access.address);
      }
    }
  });
  assert.equal(decoded.size, 512);
  assert.deepEqual([machine.cpu.snapshot().d0, word(readPB + 16), long(readPB + 40)], [0, 0, 512]);
  assert.deepEqual(bytes(destination, 512), payload);

  assert.ok(midpoint);
  const replay = macSession(restoreMac128k(session.firmware, midpoint), phase);
  replay.until(entry + 16);
  assert.deepEqual(replay.machine.snapshot(), machine.snapshot());
});

test("on the protected copy the Sony driver refuses the same raw write", systemMedia, async () => {
  const disk = systemDisk();
  const { machine, until, word, long, bytes } = await sectorProgram(disk, false);
  until(entry + 8, (_pc, record) => {
    assert.ok(!record.accesses.some(a => a.kind === "write" && a.address >= 0xdfe1ff && a.address <= 0xdfffff));
  });
  assert.deepEqual([machine.cpu.snapshot().d0 | 0, word(writePB + 16), long(writePB + 40)], [-44, 0xffd4, 0]);
  until(entry + 16);
  assert.deepEqual(bytes(destination, 512), disk.subarray(offset, offset + 512));
  assert.deepEqual(Buffer.from(machine.iwm.snapshot().disk!), disk);
});
