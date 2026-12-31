import assert from "node:assert/strict";
import { powerOnMac128k } from "../../../src/machines/68000/mac-128k/board.js";
import type { RomImage } from "../../../src/machines/rom-image.js";
import { inspectSectorWrite, matchesSectorWrite } from "../../../site/interactive/mac128k-sector-writes.js";
import type { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { reach } from "./mac-128k-lab.js";
import { copyEntry, readFork } from "./mac-128k-mfs.js";
import { macSession } from "./mac-128k-session.js";

interface Forks { data: Buffer; resource: Buffer }

/** Cold boot an independent copy. Let the original ROM decide whether it can mount the volume. */
function coldRead(firmware: RomImage, image: Uint8Array, expected: Forks | "mount error", { writable = false } = {}) {
  const { machine } = powerOnMac128k(firmware, image, { writable });
  const { until, word, long, bytes } = macSession(machine);
  if (expected === "mount error") {
    until(0x4045b2); // The ROM cannot write back the repaired directory sector.
    assert.equal(word(0x4045b2), 0x70dc); // MOVEQ #-36,D0
  }
  until(0x1016e); // Return from _MountVol.
  const result = machine.cpu.snapshot();
  if (expected === "mount error") {
    assert.equal(result.d0 << 16 >> 16, -36);
    assert.equal(word(result.a0 + 16), 0xffdc);
    assert.equal(long(0x358), 0);
    return;
  }
  assert.equal(result.d0, 0);
  assert.equal(word(result.a0 + 22), 0xffff);

  // Replace only the continuation of the boot program in this disposable machine.
  // The ROM supplies the buffer, follows both chains and fills ioActCount itself.
  let pc = result.pc;
  function put(address: number, data: Buffer) {
    for (const byte of data) machine.ram.write(address++, byte);
  }
  function call(trap: number, argument: number, status = 0) {
    const code = Buffer.alloc(8);
    code.writeUInt16BE(trap === 0xa11e ? 0x203c : 0x207c); // MOVE.L #size,D0 or MOVEA.L #pb,A0
    code.writeUInt32BE(argument, 2);
    code.writeUInt16BE(trap, 6);
    put(pc, code);
    pc += code.length;
    until(pc);
    const cpu = machine.cpu.snapshot();
    assert.equal(cpu.d0 << 16 >> 16, status, `Trap $${trap.toString(16)}`);
    return cpu;
  }
  const pb = call(0xa11e, 4096).a0; // _NewPtr
  for (const fork of ["data", "resource"] as const) {
    const contents: Buffer = expected[fork];
    const parameters = Buffer.alloc(80);
    parameters.writeUInt32BE(pb + 60, 18);
    parameters.writeInt16BE(-1, 22); // Internal boot volume.
    parameters[27] = 1; // Read permission.
    parameters[60] = 11;
    parameters.write("Sample Memo", 61);
    put(pb, parameters);
    call(fork === "data" ? 0xa000 : 0xa00a, pb); // _Open / _OpenRF
    call(0xa011, pb); // _GetEOF
    assert.equal(long(pb + 28), contents.length);
    const read = bytes(pb, 80);
    read.writeUInt32BE(pb + 128, 32);
    read.writeUInt32BE(contents.length || 1, 36);
    read.writeUInt16BE(1, 44);
    read.writeUInt32BE(0, 46);
    put(pb, read);
    call(0xa002, pb, contents.length ? 0 : -39); // _Read, including EOF on empty forks.
    assert.equal(long(pb + 40), contents.length);
    assert.deepEqual(bytes(pb + 128, contents.length), contents);
    call(0xa001, pb); // _Close
  }
}

/** Start with file 8 and predict the readable bytes independently of the inspector. */
export function verifyInterruptedMemo(lab: Mac128kSession, original: Buffer, memo: Forks) {
  const sectors = lab.diskIO.sectors, firmware = lab.rom!.image;
  const history = [...sectors.recent].reverse();
  assert.deepEqual(history.map(w => w.field.sector), [453, 450, 451, 452, 4, 456, 454, 457, 4, 4, 2, 3]);
  const old = readFork(original, copyEntry, "data").bytes;
  const resource = readFork(original, copyEntry, "resource").bytes;
  const empty = Buffer.alloc(0);
  let previous = original;
  for (const write of history) {
    const { sector, number } = write.field;
    const image = Buffer.from(sectors.imageAfter(lab.board!, write)!);
    const offset = sector * 512;
    assert.ok(image.subarray(0, offset).equals(previous.subarray(0, offset)));
    assert.ok(image.subarray(offset + 512).equals(previous.subarray(offset + 512)));
    assert.deepEqual(write.field.before, [...previous.subarray(offset, offset + 512)]);
    previous = image;
    const { changes, updates } = inspectSectorWrite(write, image);
    assert.equal(changes.length, [429, 102, 436, 485, 26, 233, 131, 105, 17, 4, 5, 3][number - 1]);
    assert.equal(matchesSectorWrite(write, "flush", 0), number >= 11);
    assert.equal(write.pc, 0x402504);
    if (number <= 4) {
      const start = (sector - 450) * 512;
      assert.equal(write.buffer, 0x6260 + start);
      memo.data.copy(old, start, start, start + 512);
      coldRead(firmware, image, { data: old, resource });
    } else if (number <= 8) {
      coldRead(firmware, image, { data: empty, resource: empty });
    } else if (number <= 10) {
      assert.equal(image.readUInt32BE(copyEntry + 24), 2222);
      assert.equal(image.readUInt32BE(copyEntry + 34), number === 9 ? 0 : 719);
      assert.deepEqual(image.subarray(450 * 512, 450 * 512 + 2222), memo.data);
      assert.deepEqual(image.subarray(456 * 512, 456 * 512 + 719), memo.resource);
      coldRead(firmware, image, "mount error");
      coldRead(firmware, image, { data: memo.data.subarray(0, 2048), resource: empty }, { writable: true });
    } else {
      assert.deepEqual(updates, number === 11
        ? ["Next file 9 → 10", "Free blocks 174 → 173", "Link 220 1 → 221", "Link 222 0 → 1"] : []);
      assert.deepEqual(changes.map(c => c.offset), number === 11 ? [0x421, 0x423, 0x587, 0x588, 0x58b] : [0x787, 0x788, 0x78b]);
      coldRead(firmware, image, memo);
    }
  }
}

export function replayMemoFlush(lab: Mac128kSession) {
  const { word, long } = macSession(lab.board!);
  assert.equal(reach(lab, 0x539c, 15_000_000).a0, 0x199c4);
  assert.equal(word(0x539c), 0xa013);
  reach(lab, 0x402440, 1_000_000, cpu => cpu.d4 === 0x102 && word(0x3ba) === 1 && long(0x3d2) === 1024);
  const mid = lab.capture();
  assert.equal(mid.hardware.iwm.shifted!.length, 360);
  const finish = () => {
    const exports = [];
    for (const sector of [2, 3]) {
      reach(lab, 0x40250a);
      const write = lab.diskIO.sectors.committed!;
      const { request } = write;
      assert.deepEqual([write.field.sector, write.buffer, request.call.caller, request.flush?.call.caller],
        [sector, 0x122c, 0x40467a, 0x539c]);
      assert.equal(request.flush?.status, undefined);
      exports.push(lab.disk!.medium.exportImage());
    }
    assert.equal(reach(lab, 0x539e).d0, 0);
    assert.deepEqual(lab.diskIO.sectors.recent.slice(0, 2).map(w => w.request.flush?.status), [0, 0]);
    return exports;
  };
  const expected = finish();
  lab.restore(JSON.parse(JSON.stringify(mid)));
  assert.deepEqual(finish(), expected);
}
