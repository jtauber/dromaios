import assert from "node:assert/strict";
import { test } from "node:test";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { inspectMacWindows } from "../../../site/interactive/mac128k-inspection.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { verifyFrontWindow } from "./mac-128k-finder-keyboard.js";
import { bootToFinder, click, command, drag, reach } from "./mac-128k-lab.js";
import { readMemo, verifyCopiedMemo, verifyMemoFlush, writeMemo } from "./mac-128k-memo.js";
import { macSession, originalFirmware, sha256, systemDisk, twoDiskMedia, writePaintDisk } from "./mac-128k-session.js";

const system = 0x11bc, writePaint = 0x1222; // Volume control blocks in the single-drive run.

function checkPrompt(lab: Mac128kSession, volume: number, screen: string) {
  const { machine, word } = macSession(lab.board!);
  const poll = volume === system ? 0x1aae : 0x1aa8;
  reach(lab, poll, 6_000_000, cpu => cpu.a2 === volume);
  assert.equal(machine.iwm.disk, null);
  assert.equal(machine.iwm.snapshot().external, undefined);
  assert.deepEqual([word(system + 72), word(writePaint + 72)], [0, 0]);
  assert.equal(sha256(renderMac128kScreen(machine)), screen);
}

function checkRemount(lab: Mac128kSession, volume: number, image: Buffer) {
  const { word, bytes } = macSession(lab.board!);
  const request = reach(lab, 0x1ac0);
  assert.deepEqual([word(request.pc), word(request.a0 + 22)], [0xa00f, 1]); // _MountVol, internal drive.
  const { a5 } = reach(lab, 0x403a1e);
  assert.deepEqual(bytes(a5, 512), image.subarray(0x400, 0x600));
  assert.equal(reach(lab, 0x1ac2).d0, 0);
  assert.equal(word(volume + 72), 1);
}

function exchangeForWritePaint(lab: Mac128kSession, applications: Buffer) {
  const desktop = macSession(lab.board!);
  command(lab, 0x1d); // Command-E on System Disk.
  assert.equal(desktop.word(reach(lab, 0xcf32).a0 + 22), 0xffff);
  reach(lab, 0x6562, 1_000_000, () => desktop.word(0x1afba) === 0x0071);
  assert.equal(lab.ejectedDisk("internal")?.name, "system1.img");
  lab.mount({ name: "write-paint.img", bytes: applications });
  reach(lab, 0x6572, 5_000_000, () => desktop.word(0x19b66) === 7);
  assert.equal(lab.events.last?.message, 1);
  reach(lab, 0x6576, 4_000_000, () => desktop.word(0x1bfba) === 0x00f9);
  assert.deepEqual([desktop.long(0x358), desktop.long(system), desktop.long(0x35c)], [system, writePaint, writePaint]);
  assert.deepEqual([desktop.pascalString(system + 44), desktop.pascalString(writePaint + 44)], ["System Disk", "Write/Paint"]);
  assert.equal(desktop.word(0x1afba), 0xff8e);
  return desktop;
}

test("one drive keeps two Finder volumes and resumes the Note Pad exchange from the disk prompt", twoDiskMedia, async () => {
  const startup = systemDisk(), applications = writePaintDisk();
  const lab = bootToFinder(await originalFirmware(), "system1.img", startup);
  const desktop = exchangeForWritePaint(lab, applications);

  // The offline directory opens without asking for the disk.
  click(lab, 472, 44, 2);
  reach(lab, 0x6564, 2_000_000, () => desktop.word(0x1be04) === 0x4444);
  verifyFrontWindow(desktop, "System Disk");
  assert.deepEqual([desktop.word(system + 72), desktop.word(writePaint + 72)], [0, 1]);
  assert.equal(lab.disk?.name, "write-paint.img");

  drag(lab, 20, 10, 62, 91); // Apple menu → Note Pad needs System Disk.
  const prompt = "0a0cecfd68b086f9699b9131f67c4aab6375d0f03e5fe1d87ef54998d17c0b8f";
  checkPrompt(lab, system, prompt);
  const saved = lab.capture();
  lab.reinsert("internal"); // The wrong disk mounts, then the Macintosh ejects it again.
  checkRemount(lab, writePaint, applications);
  checkPrompt(lab, system, prompt);

  lab.restore(saved);
  assert.equal(sha256(renderMac128kScreen(lab.board!)), prompt);
  assert.equal(lab.ejectedDisk("internal")?.name, "write-paint.img");
  assert.equal(lab.setAsideDisk("internal")?.name, "system1.img");
  lab.reinsert("internal", "setAside");
  checkRemount(lab, system, startup);
  checkPrompt(lab, writePaint, "7b6076a2d44a654fe3a5edbc7c6001b7f5904c3e59178013c809f6f3d79d2bca");
  lab.reinsert("internal", "setAside");
  checkRemount(lab, writePaint, applications);
  checkPrompt(lab, system, "343c12053b86b7a9b9b55c95d9a9f5bcf4d19dd980fe47afa62c0f802d1b5696");
  lab.reinsert("internal", "setAside");
  checkRemount(lab, system, startup);

  const resumed = macSession(lab.board!);
  reach(lab, 0x6568, 8_000_000, () => resumed.word(0x1bc06) === 0x0008);
  assert.deepEqual([resumed.word(system + 72), resumed.word(writePaint + 72)], [1, 0]);
  assert.deepEqual(inspectMacWindows(resumed.machine).windows.map(w => w.title), ["\0Note Pad", "System Disk", "Clipboard"]);
  assert.equal(sha256(renderMac128kScreen(resumed.machine)), "e29762f7a6d02fcfacf90c089a26fd348b7a3f608c4f2b2162985db7ebd0af32");
  assert.deepEqual(Buffer.from(resumed.machine.iwm.exportImage()), startup);
  assert.deepEqual(Buffer.from(lab.setAsideDisk("internal")!.medium.exportImage()), applications);
});

test("Finder copies both Sample Memo forks through one drive across a checkpoint and a cold boot", twoDiskMedia, async () => {
  const firmware = await originalFirmware(), startup = systemDisk(), source = writePaintDisk();
  const lab = bootToFinder(firmware, "system1.img", startup, { writable: true });
  const desktop = exchangeForWritePaint(lab, source);
  const forks = readMemo(lab, source, 1);
  const prompt = reach(lab, 0x1aac, 2_000_000, () => desktop.word(0x151de) === 719);
  assert.equal(prompt.a2, system);
  const saved = lab.capture();
  assert.equal(saved.hardware.iwm.external, undefined);
  assert.equal(saved.hardware.iwm.disk, null);
  assert.deepEqual(Buffer.from(saved.setAside!.internal!.bytes), startup);

  // Make a real write before restoring. Neither that sector nor the inserted disk should survive.
  lab.reinsert("internal", "setAside");
  assert.equal(reach(lab, 0x5700, 8_000_000).d0, 0);
  assert.notDeepEqual(Buffer.from(lab.board!.iwm.exportImage()), startup);
  lab.restore(saved);
  const restored = macSession(lab.board!);
  assert.equal(restored.machine.iwm.disk, null);
  assert.equal(sha256(renderMac128kScreen(restored.machine)), "96611307a7e9929eb65cb3d9133c1454480fa2f06cb39a9704db39c3102bdb97");
  for (const { buffer, payload } of forks) assert.deepEqual(restored.bytes(buffer, payload.length), payload);
  lab.reinsert("internal", "setAside");
  assert.ok(lab.disk?.medium.writable);
  assert.deepEqual(Buffer.from(restored.machine.iwm.exportImage()), startup);
  checkRemount(lab, system, startup);
  writeMemo(lab, forks, 0x12f8);

  // Ejecting the destination flushes its allocation map before Finder asks for the source again.
  reach(lab, 0x1bd6);
  verifyMemoFlush(lab, 0x12f8);
  assert.equal(reach(lab, 0x1bd8).d0, 0);
  assert.equal(restored.word(system + 72), 1);
  const flushed = Buffer.from(restored.machine.iwm.exportImage());
  checkPrompt(lab, writePaint, "d4520ad8995d7aa63f18f7d4d82b79cb211cc4fe6b7044d8bd3f8a9a8608112c");
  lab.reinsert("internal", "setAside");
  checkRemount(lab, writePaint, source);
  assert.equal(reach(lab, 0x539e).d0, 0);
  assert.deepEqual(Buffer.from(restored.machine.iwm.exportImage()), source);
  const exported = Buffer.from(lab.setAsideDisk("internal")!.medium.exportImage());
  assert.deepEqual(exported, flushed);
  verifyCopiedMemo(exported, source);

  const fresh = bootToFinder(firmware, "system1-saved.img", exported);
  const rebooted = macSession(fresh.board!);
  assert.equal(rebooted.machine.iwm.snapshot().external, undefined);
  click(fresh, 472, 44, 2);
  reach(fresh, 0x657a, 3_000_000, () => rebooted.word(0x1c294) === 0xa548);
  verifyFrontWindow(rebooted, "System Disk");
  assert.equal(sha256(renderMac128kScreen(rebooted.machine)), "c54679697377fa43bdb6c4e3e61f2c753dab599d2dacebac030496f0231387f8");
  verifyCopiedMemo(Buffer.from(rebooted.machine.iwm.exportImage()), source);
});
