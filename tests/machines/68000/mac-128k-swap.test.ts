import assert from "node:assert/strict";
import { test } from "node:test";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { inspectMacResources } from "../../../site/interactive/mac-resources.js";
import { inspectMacWindows } from "../../../site/interactive/mac128k-inspection.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { inspectMfs } from "../../../site/interactive/mfs.js";
import { verifyFrontWindow } from "./mac-128k-finder-keyboard.js";
import { advance, bootToFinder, click, command, drag, reach } from "./mac-128k-lab.js";
import {
  launchMacWrite, readCopiedMemo, readMemo, sonyTransfer, verifyCopiedMemo, verifyMemoFlush, verifyMemoPage, writeMemo,
} from "./mac-128k-memo.js";
import { macSession, originalFirmware, sha256, systemDisk, twoDiskMedia, writePaintDisk } from "./mac-128k-session.js";

const system = 0x11bc, writePaint = 0x1222; // Volume control blocks in the single-drive run.

function checkPrompt(lab: Mac128kSession, volume: number, screen: string) {
  const poll = volume === system ? 0x1aae : 0x1aa8;
  reach(lab, poll, 6_000_000, cpu => cpu.a2 === volume);
  verifyEmptyDrive(lab, screen);
}

function verifyEmptyDrive(lab: Mac128kSession, screen: string) {
  const { machine, word } = macSession(lab.board!);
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
  const mount = lab.calls.history.matching(0xa00f).at(-1)!;
  assert.equal(mount.arguments.at(-1)?.value, "1");
  assert.equal(mount.result.at(-1)?.value, volume === system ? "-1" : "-2");
}

function exchangeForWritePaint(lab: Mac128kSession, applications: Buffer) {
  const desktop = macSession(lab.board!);
  const startup = lab.disk!;
  command(lab, 0x1d); // Command-E on System Disk.
  assert.equal(desktop.word(reach(lab, 0xcf32).a0 + 22), 0xffff);
  reach(lab, 0x6562, 1_000_000, () => desktop.word(0x1afba) === 0x0071);
  assert.equal(lab.ejectedDisk("internal"), startup);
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

function macWriteRequest(lab: Mac128kSession, volume: number, image: Buffer, screen: string) {
  const { word, pascalString } = macSession(lab.board!);
  const request = reach(lab, 0x1aa4, 18_000_000); // Once per ejection, just before the disk-event loop.
  assert.deepEqual([word(request.pc), pascalString(0x910), request.a2], [0x9efc, "MacWrite", volume]);
  lab.restore(JSON.parse(JSON.stringify(lab.capture())));
  verifyEmptyDrive(lab, screen);
  lab.reinsert("internal", "setAside");
  checkRemount(lab, volume, image);
}

function verifyPackageRead(lab: Mac128kSession, source: Buffer) {
  const { long, word } = macSession(lab.board!);
  const disk = inspectMfs(source), file = disk.files.find(f => f.name === "System")!;
  const pack = inspectMacResources(disk.readFork(file.resource)).get("PACK")!.resources.get(7)!;
  assert.deepEqual([pack.payloadOffset, pack.payload.length], [0x19798, 208]);

  // The Resource Manager needs the length prefix on Write/Paint. Both disks have a System file.
  const pb = reach(lab, 0x40deea).a0;
  assert.deepEqual([word(pb + 24), long(pb + 46), long(pb + 36)], [2, pack.payloadOffset - 4, 4]);
  const fcb = long(0x34e) + 2;
  assert.deepEqual([long(fcb), long(fcb + 20)], [file.number, writePaint]);
  const point = { drive: "internal", volume: disk.name, created: disk.created, name: file.name,
    number: file.number, fork: "resource", offset: pack.payloadOffset - 4, direction: "file-read", enabled: true } as const;
  const other = inspectMfs(lab.disk!.medium.snapshot());
  lab.diskIO.fileStops.set([point, { ...point, volume: other.name, created: other.created }]);
  macWriteRequest(lab, writePaint, source, "906fe1db466ea9e68b46714c34adcc860b968a5acc98c06861511675e7104b90");
  const resumed = macSession(lab.board!);
  sonyTransfer(lab, "read", 1, 239, 0x12f8);
  assert.equal(reach(lab, 0x40deec).d0, 0);
  assert.equal(resumed.long(resumed.long(pb + 32)), pack.payload.length);
  assert.deepEqual(lab.diskIO.reads.completed!.hits.map(h => h.point), [point]);
  assert.equal(lab.diskIO.reads.completed!.ranges[0]!.path, "Cache refill");
  assert.deepEqual(lab.diskIO.reads.recent.filter(r => r.hits.length).map(r => r.returnPc), [0x40deec]);
  sonyTransfer(lab, "read", 1, 240, 0x12f8);
  const loaded = reach(lab, 0x40deec);
  assert.deepEqual([loaded.a0, loaded.d0, resumed.long(pb + 32), resumed.long(pb + 40), resumed.long(pb + 46)],
    [0x18814, 0, 0x1009e, pack.payload.length, pack.payloadOffset + pack.payload.length]);
  assert.deepEqual(resumed.bytes(0x1009e, pack.payload.length), Buffer.from(pack.payload));
}

test("Finder copies Sample Memo through one drive and MacWrite opens the copy after a cold boot", twoDiskMedia, async () => {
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
  const writes = lab.calls.history.matching(0xa003).filter(entry => entry.frame.call.caller === 0x56fe);
  assert.deepEqual(writes.map(entry => [entry.arguments[0]?.target, entry.arguments[2]?.target,
    entry.arguments[3]?.value, entry.result[3]?.value]), [
    [0x15102, 0xe092, "2018 bytes", "2018 bytes"], [0x151b4, 0xe874, "719 bytes", "719 bytes"],
  ]);

  // Ejecting the destination flushes its allocation map before Finder asks for the source again.
  reach(lab, 0x1bd6);
  verifyMemoFlush(lab, 0x12f8);
  assert.equal(reach(lab, 0x1bd8).d0, 0);
  assert.equal(lab.calls.returnedTrap?.trapOpcode, 0xa013);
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
  const finder = fresh.capture();
  const rebooted = macSession(fresh.board!);
  assert.equal(rebooted.machine.iwm.snapshot().external, undefined);
  click(fresh, 472, 44, 2);
  reach(fresh, 0x657a, 3_000_000, () => rebooted.word(0x1c294) === 0xa548);
  verifyFrontWindow(rebooted, "System Disk");
  assert.equal(sha256(renderMac128kScreen(rebooted.machine)), "c54679697377fa43bdb6c4e3e61f2c753dab599d2dacebac030496f0231387f8");
  verifyCopiedMemo(Buffer.from(rebooted.machine.iwm.exportImage()), source);

  // Finder has yet to see the application. Opening the document alone produces an alert.
  click(fresh, 173, 87, 2); advance(fresh, 2_000_000);
  assert.equal(sha256(renderMac128kScreen(rebooted.machine)), "714f6187f448abff51e5db473d38cccce062441797a8bfa67555426e48e07a81");
  fresh.restore(finder);
  exchangeForWritePaint(fresh, source);
  launchMacWrite(fresh, source, 1);
  macWriteRequest(fresh, system, exported, "aacee3ba4fac2782e1940545830c5fc920bc3f0e6c8b721cc21dace33da78027");
  readCopiedMemo(fresh, exported, 1);
  const files = fresh.calls.history;
  const open = files.matching(0xa000).find(entry => entry.frame.call.caller === 0xca96)!;
  assert.deepEqual(open.arguments.map(field => field.value), ["$018950", "“Sample Memo”", "-1"]);
  assert.equal(open.result.at(-1)?.value, "92 (file 8 on System Disk)");
  assert.equal(files.matching(0xa00a).at(-1)?.result.at(-1)?.value, "122 (file 8 on System Disk)");
  assert.equal(files.matching(0xa001).at(-1)?.arguments.at(-1)?.value, "122 (file 8 on System Disk)");
  verifyPackageRead(fresh, source);
  verifyMemoPage(fresh);
  assert.deepEqual(Buffer.from(fresh.board!.iwm.exportImage()), source);
  assert.deepEqual(Buffer.from(fresh.setAsideDisk("internal")!.medium.exportImage()), exported);
});
