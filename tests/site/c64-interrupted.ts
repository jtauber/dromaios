import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { D64 } from "../../src/machines/6502/commodore-1541/disk.js";
import type { C64Firmware } from "../../src/machines/6510/commodore-64/bus.js";
import { instructionCatalogue6502 } from "../../site/6502-instruction-catalogue.js";
import { families } from "../../src/components/cpus/semantics/generated/6502.js";
import { createC64Debugger } from "../../site/interactive/c64-debugger.js";
import { sectorLabel } from "../../site/interactive/c64-files.js";
import { c64Text, createC64Session, type C64Checkpoint, type C64Session } from "../../site/interactive/c64-session.js";

// x64sc 3.11, true drive, detach after successive STA $1C0C instructions at 8:$F5D1.
const accepted = [
  "df450088892e6ddf59ab6e76d6bd968970733c920d2b388cbbb864b82844d16f",
  "1c6b471beff05b8055c1862523ba1f86b14908b0717b4dccb81ee3f87539bc87",
  "40554ca81a75a7b86cc22a9408e0196965f0c253eb7e58311b829fff6908c145",
  "2225c403d4e3efc20e03667d788c89d89bdbff09ab952888d3c64b3bd4b88f62",
];
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Export only after SAVE finishes so both versions of 18/1 must be reconstructed. */
export function interruptedDisks(session: C64Session, roms: C64Firmware, half: C64Checkpoint) {
  const writes = session.track!.writes, disk = session.bus.drive!.disk!;
  const commits = writes.history.slice().reverse();
  assert.deepEqual(commits.map(w => sectorLabel(w.block)), ["18/1", "17/0", "18/1", "18/0"]);
  const images = commits.map(w => writes.imageAfter(disk, w)!);
  assert.deepEqual(images.map(digest), accepted);
  const replay = createC64Session(roms, half);
  const debug = createC64Debugger(() => replay, instructionCatalogue6502(Object.values(families).flat()));
  debug.drive.track.writeStop = "all";
  debug.reset();
  for (const [i, write] of commits.entries()) {
    if (i === 0) continue;
    debug.start();
    const end = replay.bus.clock + 2_000_000;
    while (!debug.beforeStep() && replay.bus.clock < end) debug.step();
    const hit = debug.drive.track.hit!;
    assert.equal(hit.pc, 0xf5d1);
    assert.equal(hit.clock, write.clock);
    assert.equal(digest(replay.bus.drive!.disk!.exportD64()), accepted[i]);
  }
  return images;
}

// Send the real command to CBM DOS through BASIC and IEC. Never use a host repair routine.
export function validateCommander(roms: C64Firmware, bytes: Uint8Array) {
  const session = createC64Session(roms), drive = session.bus.drive!;
  const disk = new D64(bytes, "copy.d64", true);
  drive.mount(disk);
  const ready = 0xe5cd;
  function prompt(limit: number) {
    while (session.bus.clock < limit) {
      if (session.step().after.pc === ready && session.keyboard.settled) return;
    }
    assert.fail("BASIC did not return to the keyboard wait");
  }
  prompt(3_000_000);
  session.keyboard.send(c64Text('OPEN15,8,15,"V":CLOSE15\n'));
  prompt(10_000_000);
  assert.equal(Buffer.from(drive.snapshot().ram.slice(0x2d5, 0x2e1)).toString("ascii"), "00, OK,00,00");
  const expected = bytes.slice();
  const open = bytes[0x16602] === 2;
  if (open) expected[0x16602] = 0;
  else expected.set([20, 254], 0x16544);
  const history = session.track!.writes.history;
  assert.deepEqual(history.map(w => sectorLabel(w.block)), open ? ["18/0", "18/1"] : ["18/0"]);
  const exported = disk.exportD64();
  assert.deepEqual(exported, expected);
  return exported;
}
