import assert from "node:assert/strict";
import { test } from "node:test";
import { Mac400kDisk } from "../../../src/components/devices/mac-400k-disk.js";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { MacFloppy } from "../../../src/machines/68000/mac-128k/floppy.js";
import { macViaHz } from "../../../src/machines/68000/mac-128k/timing.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { command, reach } from "./mac-128k-lab.js";
import { macSession, originalFirmware, sha256, systemDisk, systemMedia, twoDiskMedia, writePaintDisk } from "./mac-128k-session.js";

test("the IWM distinguishes a disconnected external drive, an empty drive and a writable disk", () => {
  const iwm = new MacFloppy(), raw = new Uint8Array(Mac400kDisk.size);
  iwm.mount(raw);
  iwm.read(9); iwm.read(13); // MOTOR and Q6 high.
  iwm.read(11); // External connector.
  iwm.read(1); iwm.read(3); iwm.read(5); // CA2:CA0 = 111, drive installed.
  assert.equal(iwm.read(16 + 14), 0xa0);
  assert.throws(() => iwm.insert(iwm.disk!, "external"), /both drives/);
  iwm.mount(raw, { drive: "external", writable: true });
  assert.equal(iwm.read(16 + 14), 0x20);
  iwm.read(4); iwm.read(2); // 001, write enabled.
  assert.equal(iwm.read(16 + 14), 0xa0);
  assert.equal(iwm.read(16 + 10), 0x20); // Internal disk is protected.
  iwm.read(11); iwm.read(0); // External, 000, disk in place.
  assert.equal(iwm.read(16 + 14), 0x20);
  iwm.eject("external");
  const restored = new MacFloppy(iwm.snapshot());
  assert.equal(restored.read(16 + 14), 0xa0); // Now empty.
  restored.read(1); restored.read(3); restored.read(5);
  assert.equal(restored.read(16 + 14), 0x20); // Still connected.
  assert.deepEqual(restored.exportImage(), raw);
});

test("the Sony drive needs a continuous eject pulse, including across a checkpoint", () => {
  const iwm = new MacFloppy(), raw = new Uint8Array(Mac400kDisk.size);
  iwm.mount(raw);
  iwm.mount(raw, { drive: "external", writable: true });
  iwm.read(9); iwm.read(11); // Enable the external drive.
  iwm.read(1); iwm.read(3); iwm.read(5); iwm.read(7); // CA2:CA0 = 111, LSTRB high.
  const minimum = macViaHz * 725 / 1000;
  for (let i = 0; i < minimum / 2; i++) iwm.tick();
  const half = iwm.snapshot();
  assert.equal(half.external?.ejectPeriods, minimum / 2);
  assert.throws(() => new MacFloppy({ ...half, controller: { ...half.controller, strobe: false } }), /eject pulse/);
  for (let i = 0; i < minimum / 2 - 1; i++) iwm.tick();
  iwm.read(6); // One period too short.
  assert.ok(iwm.externalDisk);

  for (const interrupt of ["SEL", "drive", "phase", "none"]) {
    const restored = new MacFloppy(half);
    if (interrupt === "SEL") restored.tick(true);
    if (interrupt === "drive") { restored.read(10); restored.read(11); }
    if (interrupt === "phase") { restored.read(0); restored.read(1); }
    for (let i = 0; i < minimum / 2; i++) restored.tick();
    assert.ok(restored.externalDisk?.writable);
    restored.read(6);
    assert.equal(restored.externalDisk === null, interrupt === "none", interrupt);
    assert.ok(restored.disk);
  }
});

test("the lab keeps an edited disk outside the drive through power-on and checkpoint restore", systemMedia, async () => {
  const lab = new Mac128kSession();
  lab.rom = { name: "mac128.rom", image: await originalFirmware() };
  const original = systemDisk(), edited = Buffer.from(original);
  edited.fill(0x5a, 0, 512);
  const tags = Array(800 * 12).fill(0);
  tags[0] = 0x37;
  const source = new Mac400kDisk(edited, { writable: true, tags });
  lab.mount({ name: "system1.img", bytes: original });
  lab.powerOn();
  const { iwm } = lab.board!;
  iwm.disk!.enableWrites();
  iwm.disk!.writeDataField(0, 50, Array.from({ length: 718 }, (_, i) => source.read(0, 50 + i)));
  iwm.read(9); iwm.read(1); iwm.read(3); iwm.read(5); iwm.read(7);
  for (let i = 0; i < macViaHz * 0.75; i++) iwm.tick();
  iwm.read(6);
  assert.equal(lab.disk, undefined);
  const saved = lab.capture();
  lab.mount({ name: "other.img", bytes: original });
  assert.equal(lab.ejectedDisk("internal"), undefined);
  const swapped = lab.capture();
  lab.forgetSetAside("internal");
  lab.restore(swapped);
  assert.equal(lab.diskIn("internal")?.name, "other.img");
  assert.throws(() => lab.reinsert("internal", "setAside"), /Eject/);
  lab.eject();
  lab.reinsert("internal", "setAside");
  assert.ok(lab.diskIn("internal")?.medium.writable);
  assert.deepEqual(lab.diskIn("internal")?.medium.snapshotTags(), tags);
  assert.deepEqual(Buffer.from(lab.board!.iwm.exportImage()), edited);
  assert.equal(lab.setAsideDisk("internal"), undefined);
  lab.restore(saved);
  lab.powerOn();
  assert.equal(lab.board!.iwm.disk, null);
  assert.equal(lab.ejectedDisk("internal")?.name, "system1.img");
  lab.reinsert("internal");
  assert.ok(lab.diskIn("internal")?.medium.writable);
  assert.deepEqual(Buffer.from(lab.board!.iwm.exportImage()), edited);
  assert.deepEqual(original, systemDisk());
});

test("an external sector write resumes on the selected head and cannot spill into the internal drive", () => {
  const raw = new Uint8Array(Mac400kDisk.size), iwm = new MacFloppy();
  iwm.mount(raw, { writable: true });
  iwm.mount(raw, { drive: "external", writable: true });
  const image = raw.slice();
  image.fill(0x5a, 12 * 512, 13 * 512); // Track 1, sector 0.
  const source = new Mac400kDisk(image);
  iwm.read(13); iwm.read(11); iwm.read(9);
  iwm.read(1); iwm.read(7); iwm.read(6); // Step inward.
  iwm.read(0); iwm.read(3); iwm.read(7); iwm.read(6); // Start spindle.
  iwm.read(2); iwm.read(5); // Lower head.
  for (let i = 0; i < 50; i++) iwm.read(12);
  iwm.read(13);
  function shift(controller: MacFloppy, from: number, end: number) {
    for (let i = from; i < end; i++) {
      if (i !== 50) assert.equal(controller.read(12), 0xc0);
      controller.write(i === 50 ? 15 : 13, source.read(1, i));
    }
  }
  shift(iwm, 50, 400);
  const saved = iwm.snapshot();
  assert.deepEqual([saved.drive.track, saved.position, saved.external?.drive.track, saved.external?.position], [0, 0, 1, 400]);
  assert.throws(() => new MacFloppy({ ...saved, controller: { ...saved.controller, external: false } }), /spinning drive/);
  iwm.read(10); // Switching away interrupts the field.
  assert.equal(iwm.snapshot().external?.shifted, undefined);
  assert.deepEqual(iwm.exportImage("external"), raw);
  const restored = new MacFloppy(saved);
  shift(restored, 400, 768);
  restored.read(14); // Drop Q7 to commit.
  assert.deepEqual(restored.exportImage("external"), image);
  assert.deepEqual(restored.exportImage(), raw);
});

test("Finder boots System Disk, mounts Write/Paint, ejects it with Command-E and recognises it again", twoDiskMedia, async () => {
  const system = systemDisk(), external = writePaintDisk();
  const lab = new Mac128kSession();
  lab.rom = { name: "mac128.rom", image: await originalFirmware() };
  lab.mount({ name: "system1.img", bytes: system });
  lab.mount({ name: "write-paint.img", bytes: external }, "external");
  lab.powerOn();
  const { machine, bytes, word, long, pascalString } = macSession(lab.board!);
  reach(lab, 0x4004ea);
  assert.equal(word(0xfc16), 1);
  assert.deepEqual(bytes(0x10000, 1024), system.subarray(0, 1024));
  reach(lab, 0x6570, 15_000_000);
  const internal = long(0x358), first = renderMac128kScreen(machine);
  assert.deepEqual([internal, long(0x35c), pascalString(internal + 44)], [0x11bc, internal, "System Disk"]);

  reach(lab, 0x401e5e, 3_000_000, cpu => cpu.d0 === 0x1600);
  assert.deepEqual(lab.step().accesses.at(-1), { kind: "read", address: 0xdff7ff, value: 0 });
  reach(lab, 0x403a1e, 3_000_000, cpu => cpu.a5 === 0x2a0a);
  assert.deepEqual(bytes(0x2a0a, 512), external.subarray(0x400, 0x600));
  reach(lab, 0x6572, 1_000_000, () => word(0x19b66) === 7);
  const event = lab.events.last!;
  assert.deepEqual([event.kind, event.message, event.returnPc], [7, 2, 0x6570]);
  const second = long(0x35c);
  assert.deepEqual([long(0x358), long(internal), second, long(second)], [internal, second, 0x16f4, 0]);
  assert.deepEqual([word(second + 8), pascalString(second + 44), word(internal + 72), word(second + 72)],
    [0xd2d7, "Write/Paint", 1, 2]);
  assert.deepEqual(renderMac128kScreen(machine), first); // Mounted, before Finder redraws.
  const mounted = lab.capture();

  for (const label of ["System Disk", "Write/Paint", "Write/Paint"]) {
    const { a7 } = reach(lab, 0x40f7c8);
    assert.equal(bytes((long(a7 + 4) & 0xffffff) + word(a7 + 2), word(a7)).toString("latin1"), label);
  }
  reach(lab, 0x6576);
  assert.equal(word(0x1bfba), 0x00f9);
  const desktop = renderMac128kScreen(machine);
  function icon(screen: Uint8Array, top: number) {
    return Buffer.concat(Array.from({ length: 32 }, (_, row) => {
      const start = (top + row) * 512 + 456;
      return screen.subarray(start, start + 32);
    }));
  }
  // Selection moved down one row. The original disk is still drawn above it.
  assert.deepEqual(icon(desktop, 92), icon(first, 28));
  assert.equal(sha256(icon(desktop, 28)), "7011d54bdadec614141ae2fca1ecae09a949f1e933a10d9c6b99dee560cf7b9e");
  assert.equal(sha256(desktop), "7f0861af522ec2955d0c79c5001bc3578ccc2ff4c822d751c34e880a122c07cf");

  lab.eject(); lab.eject("external");
  assert.throws(() => lab.restore({ ...mounted, externalDiskName: null }), /disk name/);
  assert.equal(lab.disk, undefined);
  lab.restore(mounted);
  assert.equal(lab.diskIn("internal")?.name, "system1.img");
  assert.equal(lab.diskIn("external")?.name, "write-paint.img");
  const restored = macSession(lab.board!);
  reach(lab, 0x6576, 4_000_000, () => restored.word(0x1bfba) === 0x00f9);
  assert.deepEqual(renderMac128kScreen(lab.board!), desktop);
  verifyFinderEject(lab, desktop);
});

function verifyFinderEject(lab: Mac128kSession, desktop: Uint8Array) {
  const { machine, word, long } = macSession(lab.board!);
  const { iwm } = machine;
  const internal = iwm.disk, external = iwm.externalDisk;
  command(lab, 0x1d); // Command-E
  const request = reach(lab, 0xcf32);
  assert.deepEqual([word(request.pc), word(request.a0 + 22)], [0xa017, 0xfffe]); // _Eject, volume −2.
  assert.equal(word(reach(lab, 0x1bd6).pc), 0xa013); // _FlushVol
  reach(lab, 0x4017b4);
  assert.deepEqual([long(0x35c), word(0x173c)], [0x16f4, 0]); // Offline, still physically present.
  assert.deepEqual(lab.step().accesses.at(-1), { kind: "read", address: 0xdfefff, value: 0 });
  const start = lab.clock.ticks;
  reach(lab, 0x4017c6);
  assert.equal(iwm.externalDisk, external);
  assert.deepEqual(lab.step().accesses.at(-1), { kind: "read", address: 0xdfedff, value: 0 });
  assert.equal(lab.clock.ticks - start, 583_569);
  assert.equal(iwm.externalDisk, null);
  assert.equal(iwm.disk, internal);
  assert.equal(lab.diskIn("external"), undefined);
  assert.equal(lab.ejectedDisk("external")?.medium, external);
  assert.equal(reach(lab, 0xcf34).d0, 0);
  reach(lab, 0x656c);
  assert.equal(word(0x1bfba), 0x0071);
  const offline = renderMac128kScreen(machine);
  assert.equal(sha256(offline), "85d9d1fbb857ca7e5149ae0bc08e9aef0db95f59ce5a20e0e0bd1514bf7477fd");
  const empty = lab.capture();
  lab.reinsert("external");
  assert.equal(iwm.externalDisk, external);
  assert.throws(() => lab.restore({ ...lab.capture(), ejected: empty.ejected }), /ejected Macintosh disk/);
  lab.restore(empty);
  assert.equal(lab.board!.iwm.externalDisk, null);
  assert.deepEqual(renderMac128kScreen(lab.board!), offline);
  const restored = macSession(lab.board!);
  lab.reinsert("external");
  assert.deepEqual(Buffer.from(restored.machine.iwm.exportImage("external")), writePaintDisk());
  reach(lab, 0x6572, 5_000_000, () => restored.word(0x19b66) === 7);
  assert.deepEqual([lab.events.last?.kind, lab.events.last?.message], [7, 2]);
  assert.deepEqual([restored.long(0x11bc), restored.long(0x35c), restored.word(0x173c)], [0x16f4, 0x16f4, 2]);
  assert.deepEqual(renderMac128kScreen(lab.board!), offline);
  reach(lab, 0x6576, 4_000_000, () => restored.word(0x1bfba) === 0x00f9);
  assert.deepEqual(renderMac128kScreen(lab.board!), desktop);
}
