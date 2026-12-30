import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { D64 } from "../../src/machines/6502/commodore-1541/disk.js";
import { inspectD64, readC64File } from "../../site/interactive/c64-files.js";
import { c64Firmware, c64Text, createC64Session } from "../../site/interactive/c64-session.js";
import { fileStop } from "../helpers/c64-file-stop.js";
import { memoryStorage } from "../helpers/browser-storage.js";

// Full, border-inclusive VIC-II colour indices from x64sc. See the C64
// acceptance notes for the monitor stops and the two disk identities.
const frames = {
  pictures: "b8cbf60a2918a54f867450d2f89fb5d84133a4fc134542af7f5c3ace730ef8f8",
  hall: "086c152e864a7f6d1b421f038cd4dd6c4cbe3a1c3921a3590cacd8d4699efb72",
  prompt: "e9bf29cbf42088ad37555b643d0b3a8c3b1323fb67cd72e5c998451b3fdd1e04",
  map: "a10edf73abc43519d5a719656e613a37180f7504b93d3ba6b00942352fb16012",
  chest: "00a02f43e14608b39ca4d8af13b6a9cd1d9d583db8d53e7cd2573be4a45e34ee",
  east: "18862c18fd2905e3d6cb739ada3ac2a5b3b60645e9103541d5a425c9c56d4b35",
  land: "b4b9024775eadd044456fdd87f9a56aa7f08c9bf860f4252ead5af4fd838631c",
  saved: "1e1a37430c8983432ec263ae407c754d97d74e79ca2c6cd16ceebfb5939d0b81",
  loaded: "5a5f39e17878e979fcd2930bdb904fbe2b3f1428b8afab3cc4cdd9ad7718286f",
  look: "e5a2c862512680450542928c32d5aa2e2a998a19c32dec886a2c55515f725212",
  restored: "258f1ee8d42347ea96dbbd963e240703885b1ec0aa1ae31f7b7f904af1b6c9fd",
  empty: "9bfe717431f07414f3a22cada09e1769241c1793530c146851e3f21a2ca7a2a6",
};
const savedDisk = "73b8b8763b0b602e7aba0f6a85927abd1cde72433d3fb84172c7efdc401f7188";
const media = process.env.C64_HOBBIT_MEDIA;
const bytes = (name: string) => readFileSync(join(media!, name));
const disk = (name: string) => new D64(bytes(name), name);
const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

async function opening() {
  const storage = memoryStorage(), sockets = c64Firmware(() => storage);
  const files = ["C64/chargen-901225-01.bin", "C64/kernal-901227-03.bin", "C64/basic-901226-01.bin",
    "DRIVES/dos1541-325302-01+901229-05.bin"];
  await sockets.load(files.map(path => new File([Uint8Array.from(bytes(path))], path.split("/").pop()!)));
  const roms = await sockets.roms(), session = createC64Session(roms);
  const { bus, keyboard } = session, drive = bus.drive!;
  const pictures = disk("hobbit-b.d64");

  // Wait in emulated time, using only matrix contacts. Leave long enough
  // for a complete PAL frame after the last operation at each prompt.
  function play(keys: string, clocks: number, screen?: keyof typeof frames, during?: () => void) {
    keyboard.send(c64Text(keys));
    const end = bus.clock + clocks;
    during?.();
    while (bus.clock < end) session.step();
    assert.ok(keyboard.settled);
    if (screen) assert.equal(digest(bus.pixels), frames[screen], screen);
  }

  drive.mount(disk("hobbit-a.d64"));
  session.traceDisk("bootDisk");
  while (bus.clock < 190_000_000 && session.step().after.pc !== 0x062a) { /* Run the original loader. */ }
  assert.equal(bus.cpu.snapshot().pc, 0x062a, "picture question");
  play("Y", 850_000, "pictures");
  drive.mount(pictures);
  play("\n", 17_000_000, "hall");
  play(" ", 2_400_000); // MORE
  play(" ", 1_600_000, "prompt");
  function checkPosition() {
    // VICE's POS1 PRG starts with 8B 44, then 4,365 bytes of adventure state.
    const position = Uint8Array.from(bus.snapshot().hardware.ram.slice(0x448b, 0x5598));
    assert.equal(digest(position), "662488a4c2603faa541772085c5ddc4b79d7005ba8113d4be2babe520efb0b6e");
  }
  return { session, roms, drive, pictures, play, checkPosition };
}

test("C64 Hobbit matches VICE from the hall through the exported POS1 disk", { skip: !media }, async () => {
  const { session, roms, drive, play, checkPosition } = await opening();
  play("INVENTORY\n", 3_900_000, "map");
  play("OPEN CHEST\n", 3_900_000, "chest");
  play("EAST\n", 12_500_000, "east");
  play(" ", 3_400_000, "land");
  play("SAVE\n", 1_200_000);
  const blank = disk("blank.d64");
  drive.mount(blank);
  drive.makeWritable();
  play("\n", 600_000);
  play("1", 33_000_000, "saved", () => {
    const limit = session.bus.clock + 6_000_000;
    while (drive.track !== 17 || drive.sector !== 10 || drive.writtenBits < 1320) {
      if (session.bus.clock >= limit) assert.fail("No second POS1 sector");
      session.step();
    }
    const half = session.snapshot();
    const write = fileStop(session, "POS1", "write", 254);
    assert.deepEqual([write.imageOffset, write.ramAddress, write.value], [0x15a02, 0x4587, 0xad]);
    const replay = createC64Session(roms, half);
    assert.equal(fileStop(replay, "POS1", "write", 254).detail, write.detail);
    assert.deepEqual(replay.snapshot(), session.snapshot());
  });
  checkPosition();
  assert.equal(digest(drive.disk!.exportD64()), savedDisk);
  assert.deepEqual(blank.exportD64(), new Uint8Array(bytes("blank.d64")));
});

test("C64 Hobbit cold-boots and restores the exported position, picture and inventory", { skip: !media }, async () => {
  const { session, roms, drive, pictures, play, checkPosition } = await opening();
  const saved = disk("hobbit-save.d64");
  assert.equal(digest(saved.exportD64()), savedDisk);
  play("LOAD\n", 1_200_000);
  drive.mount(saved);
  play("\n", 600_000);
  play("1", 20_200_000, "loaded", () => {
    const read = fileStop(session, "POS1", "read", 254);
    assert.deepEqual([read.imageOffset, read.ramAddress, read.value], [0x15a02, 0x4587, 0xad]);
    const end = session.bus.clock + 100_000;
    while (session.iec!.state.offset !== 254 || session.iec!.state.bits !== 4) {
      if (session.bus.clock >= end) assert.fail("Missing POS1 half-byte");
      session.step();
    }
    const half = session.snapshot();
    assert.equal(session.iec!.state.filename, "@:POS1");
    assert.equal(session.load!.destination("POS1", 253)?.ramAddress, 0x4586);
    assert.equal(session.load!.destination("POS1", 254), undefined);
    const store = fileStop(session, "POS1", "load", 254);
    assert.equal(session.iec!.fileEdge("POS1", 254)!.byte!.value, 0xad);
    assert.deepEqual(session.loadStore, { name: "POS1", offset: 254, driveAddress: 0x502, drivePc: 0xd151,
      track: 17, sector: 10, imageOffset: 0x15a02, value: 0xad, space: "RAM", pc: 0x07f4, ramAddress: 0x4587 });
    const replay = createC64Session(roms, half);
    assert.equal(fileStop(replay, "POS1", "load", 254).detail, store.detail);
    assert.deepEqual(replay.snapshot(), session.snapshot());
  });
  const directory = inspectD64(saved), position = directory.files[0]!;
  assert.equal(position.chain.length, 18);
  for (let i = 2; i < position.size; i++) assert.equal(session.load!.destination("POS1", i)?.ramAddress, 0x448b + i - 2);
  assert.equal(digest(readC64File(directory, position).subarray(2)),
    digest(Uint8Array.from(session.bus.snapshot().hardware.ram.slice(0x448b, 0x5598))));
  checkPosition();
  drive.mount(pictures);
  assert.equal(session.load!.destination("POS1", 254), undefined, "the picture disk also has a POS1");
  play("\n", 900_000);
  play("LOOK\n", 15_100_000, "look");
  play(" ", 3_550_000, "restored");
  play("INVENTORY\n", 3_900_000, "empty");
});
