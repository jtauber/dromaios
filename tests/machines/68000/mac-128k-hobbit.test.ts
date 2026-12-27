import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { inspectMacHeap } from "../../../site/interactive/mac128k-heap.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { advance, click, command, reach, screenRegion } from "./mac-128k-lab.js";
import { nameAt, readFork } from "./mac-128k-mfs.js";
import { macSession, originalFirmware, sha256, systemDisk, systemMedia } from "./mac-128k-session.js";

const media = { skip: systemMedia.skip || (!process.env.MAC_HOBBIT_DISK && "Set MAC_HOBBIT_DISK to the Adventure disk.") };

function adventureDisk() {
  const disk = readFileSync(process.env.MAC_HOBBIT_DISK!);
  assert.equal(sha256(readFork(disk, 0x800, "data").bytes), "af2f2b07179148cce23db5d100ad0ae2e7afe587f1d8d843399eac4ff5f73a7c");
  assert.equal(sha256(readFork(disk, 0x800, "resource").bytes), "4941e11e95a3dc3ee97ad71b9cba009903a464c2d5178f54dfb36b2be449a1a2");
  return disk;
}

async function launch(disk: Buffer, memory: 128 | 512) {
  const lab = new Mac128kSession();
  lab.rom = { image: await originalFirmware(), name: "mac128.rom" };
  lab.mount({ name: "system1.img", bytes: systemDisk() });
  lab.mount({ name: "adventure.img", bytes: disk }, "external");
  lab.diskIn("external")!.medium.enableWrites();
  lab.powerOn(memory);
  if (memory === 128) {
    reach(lab, 0x6570, 22_000_000);
    advance(lab, 12_100_000);
  } else {
    // Finder relocates with the larger heap. Its 128K event loop address no longer applies.
    advance(lab, 30_000_000);
  }
  assert.equal(macSession(lab.board!).long(0x108), memory * 1024); // MemTop
  click(lab, 472, 96, 2); // Adventure
  advance(lab, 2_700_000);
  click(lab, 108, 88, 2); // Hobbit
  return lab;
}

test("Macintosh 128K: Hobbit cannot allocate its second screen, even on a 400 KiB disk", media, async () => {
  const lab = await launch(adventureDisk(), 128);
  const { word, pascalString } = macSession(lab.board!);
  const screenBytes = 512 * 342 / 8;
  reach(lab, 0x96b8, 12_000_000, cpu => cpu.d0 === screenBytes);
  assert.equal(pascalString(0x910), "Hobbit");
  assert.equal(word(0x96b8), 0xa11e); // _NewPtr
  const first = reach(lab, 0x96ba);
  assert.deepEqual([first.d0, first.a0], [0, 0xf650]);
  assert.equal(reach(lab, 0x96b8).d0, screenBytes);
  const checkpoint = lab.capture();
  function failAllocation() {
    const second = reach(lab, 0x96ba);
    assert.deepEqual([second.d0 | 0, second.a0], [-108, 0]); // memFullErr
    const heap = inspectMacHeap(lab.board!, "application")!;
    assert.equal(heap.limit, macSession(lab.board!).long(0x130)); // ApplLimit
    assert.deepEqual([heap.free, heap.largest], [8122, 7752]);
    reach(lab, 0x400ac0);
    // Mini vMac 128K, System Error ID 04. Exclude the mouse above the dialog.
    assert.equal(screenRegion(lab, 0, 104, 512, 238), "27544f734204fc2f5df6f78d17859578242505e6743e6fdf6f1236f7d7722691");
    return lab.board!.cpu.snapshot();
  }
  const stopped = failAllocation();
  lab.restore(checkpoint);
  assert.deepEqual(failAllocation(), stopped);
});

// M0110 switch codes for the commands in this edition.
const switches: Record<string, number> = {
  a: 0x01, s: 0x03, h: 0x09, c: 0x11, v: 0x13, e: 0x1d, r: 0x1f, t: 0x23, y: 0x21,
  o: 0x3f, i: 0x45, p: 0x47, l: 0x4b, n: 0x5b, " ": 0x63, "\r": 0x49,
};

function type(lab: Mac128kSession, text: string) {
  const { via } = lab.board!;
  for (const letter of text) {
    const code = switches[letter];
    assert.ok(code);
    via.setKey(code, true); advance(lab, 35_000);
    via.setKey(code, false); advance(lab, 65_000);
  }
}

async function hall(disk: Buffer) {
  const lab = await launch(disk, 512);
  advance(lab, 15_000_000);
  assert.equal(macSession(lab.board!).pascalString(0x910), "Hobbit");
  type(lab, " "); advance(lab, 7_000_000);
  click(lab, 340, 107); // Start Game, Pictures selected.
  advance(lab, 10_000_000);
  assert.equal(screenRegion(lab, 16, 24, 480, 256), "b840d12d90f9d1c3ac30c050fe5ab169ab55ed9e23746cb71ff9f56fe4059a2e");
  type(lab, " "); advance(lab, 2_400_000);
  return lab;
}

// Characters can say different things after each turn. Find the reference reply on the scrolling 16-dot rows.
function reply(lab: Mac128kSession, width: number, rows: number, expected: string, label: string) {
  for (let y = 245 - rows * 16; y >= 21; y -= 16) {
    if (screenRegion(lab, 2, y, width, rows * 16) === expected) return;
  }
  assert.fail(`Missing Mini vMac reply: ${label}`);
}

function saveInLonelands(lab: Mac128kSession) {
  command(lab, switches.s!);
  advance(lab, 2_500_000);
  type(lab, "hills\r");
  // The 21st sector burst is halfway through the data fork, after the initial directory write.
  let bursts = 0, bytes = 0, elapsed = 0;
  while (bursts !== 21 || bytes < 360) {
    assert.ok(++elapsed < 4_000_000);
    const step = lab.step();
    if (step.before.pc === 0x4023e6) { bursts++; bytes = 1; }
    else if (step.accesses.some(a => a.kind === "write" && a.address === 0xdffbff)) bytes++;
  }
  const checkpoint = lab.capture();
  const drive = checkpoint.hardware.iwm.external!;
  assert.deepEqual([drive.drive.track, drive.shifted?.length, drive.writable], [56, 360, true]);
  const finish = () => {
    advance(lab, 6_800_000 - elapsed);
    return Buffer.from(lab.board!.iwm.exportImage("external"));
  };
  const expected = finish();
  const cpu = lab.board!.cpu.snapshot();
  lab.restore(checkpoint);
  assert.equal(lab.board!.ram.size, 0x80000);
  assert.equal(lab.diskIn("external")!.medium.writable, true);
  const replay = finish();
  assert.deepEqual(lab.board!.cpu.snapshot(), cpu);
  assert.deepEqual(replay, expected);
  const entry = 0x874; // After Hobbit and the Finder-created DeskTop file.
  assert.equal(nameAt(replay, entry), "hills");
  assert.equal(replay.toString("ascii", entry + 2, entry + 10), "DATAHOBB");
  const save = readFork(replay, entry, "data");
  assert.deepEqual([save.blocks.length, save.bytes.length], [20, 20175]);
  return replay;
}

test("Macintosh 512K: The Hobbit matches Mini vMac and reopens the adventure from a replayed save", media, async () => {
  const lab = await hall(adventureDisk());
  type(lab, "inventory\r"); advance(lab, 2_400_000);
  reply(lab, 275, 1, "53353646d120df37abbae5cffed2bfe26466cd5ce17db51624270a123cc55881", "carrying the map");
  type(lab, "open chest\r"); advance(lab, 1_800_000);
  reply(lab, 194, 1, "a89aae0a56845a8293fe5b78399c8b9b2bc2844bac732d10cb43007e2cb9cf24", "chest opened");
  type(lab, "east\r"); advance(lab, 7_300_000);
  assert.equal(screenRegion(lab, 16, 24, 480, 256), "30e8b7f580208a28dc86709bf66313db0766b3143bbf99c62af58133118bf004");
  type(lab, " "); advance(lab, 2_200_000);
  reply(lab, 505, 6, "271c9d0e5c7469781520e311e15e17972edb0256296d763fce233c54bd7207e3", "east into the Lonelands");

  const fresh = await hall(saveInLonelands(lab));
  command(fresh, switches.l!); advance(fresh, 3_300_000);
  click(fresh, 113, 99); advance(fresh, 400_000); // hills
  click(fresh, 277, 116); advance(fresh, 5_600_000); // Open
  reply(fresh, 505, 4, "245658cde03681767218e12389d11b733ba89565269f9889eafd33eae2837d6c", "Lonelands, Gandalf has the map");
  type(fresh, "inventory\r"); advance(fresh, 2_400_000);
  reply(fresh, 215, 1, "1717ab34ad07fd37fc29a3f05cd041acfd1b5c2479ac85e569b305176bb36c8a", "empty inventory");
});
