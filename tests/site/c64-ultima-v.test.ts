import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { D64, sectorOffset } from "../../src/machines/6502/commodore-1541/disk.js";
import { inspectD64, readC64File } from "../../site/interactive/c64-files.js";
import { c64Checkpoints, c64Firmware, c64Text, createC64Session } from "../../site/interactive/c64-session.js";
import { memoryStorage } from "../helpers/browser-storage.js";

// Use the party created on the real character screens, before its first
// Journey Onward. See docs/software/ultima-v-c64.md for the x64sc replay.
const media = process.env.C64_ULTIMA_V_MEDIA;
const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

test("Ultima V on one 1541 saves a step in Iolo’s hut and reloads the recovered disk", { skip: !media }, async () => {
  const storage = memoryStorage(), sockets = c64Firmware(() => storage);
  const bytes = (path: string) => Uint8Array.from(readFileSync(join(media!, path)));
  const files = ["C64/chargen-901225-01.bin", "C64/kernal-901227-03.bin", "C64/basic-901226-01.bin",
    "DRIVES/dos1541-325302-01+901229-05.bin"];
  await sockets.load(files.map(path => new File([bytes(path)], path.split("/").pop()!)));
  const roms = await sockets.roms();
  const program = bytes("ultima-v/Unlabelled-C64.d64"), dwelling = bytes("ultima-v/Dwelling.d64");
  const original = bytes("ultima-v/DROM-Britannia.d64");
  const checkpoints = () => c64Checkpoints(() => storage);
  let session = createC64Session(roms);
  const drive = () => session.bus.drive!;
  const read = (address: number) => session.bus.ram.read(address);
  const type = (text: string) => session.keyboard.send(c64Text(text));
  function run(clocks: number) {
    const end = session.bus.clock + clocks;
    while (session.bus.clock < end) session.step();
  }
  function until(pc: number) {
    const end = session.bus.clock + 15_000_000;
    while (session.bus.clock < end) {
      const { after } = session.step();
      if (after.pc === pc && !after.pendingInterrupt) return;
    }
    assert.fail("Loader did not reach $" + pc.toString(16));
  }
  function acknowledge() {
    run(2_200_000);
    assert.ok(!drive().changing);
    type(" ");
  }
  function journey(image: Uint8Array, writable: boolean) {
    session = createC64Session(roms);
    drive().mount(new D64(program, "Program"));
    session.traceDisk("bootDisk");
    run(15_000_000);
    assert.equal(digest(session.bus.pixels), "518e45ac4446b24bba8ad28723beff845e555eaac0b9ca0523f57d49aa0ebcc9");
    type("1");
    run(220_000);
    // The loader samples the held J contact for its own quick start.
    session.bus.setKey("J", true);
    until(0x2109);
    assert.equal(read(0xc5), 0x22);
    session.bus.setKey("J", false);
    until(0x211a);
    run(114_000_000);
    drive().mount(new D64(image, "Britannia", writable));
    acknowledge();
    run(56_000_000);
    session.disks.exchange();
    drive().mount(new D64(dwelling, "Dwelling"));
    acknowledge();
    run(52_500_000);
  }
  function hut(y: number) {
    assert.deepEqual([read(2), read(3)], [15, y]);
    // The tabletop spans three tiles. Compare the same 768 colour
    // indices with x64sc, excluding the flickering torches and cursor.
    const top = 131 - 16 * (y - 15);
    const table = new Uint8Array(48 * 16);
    for (let row = 0; row < 16; row++) {
      const start = (top + row) * 384 + 136;
      table.set(session.bus.pixels.subarray(start, start + 48), row * 48);
    }
    assert.equal(digest(table), "d05c2c36d43b3c860b0830c8973fa067d69b14958a108e407e9cd04619c03d61");
  }
  journey(original, true);
  hut(15);
  await checkpoints().save("Hut", session.snapshot());
  function observeStep() {
    const writes: number[][] = [], audio: number[] = [];
    session.bus.audio.sample = sample => audio.push(sample);
    const end = session.bus.clock + 1_000_000;
    while (session.bus.clock < end) {
      const { before, accesses } = session.step();
      for (const { kind, address, value } of accesses) {
        if (kind === "write" && (address === 3 ||
            address >= 0xd400 && address <= 0xd418 && session.bus.readSpace(address) === "IO")) {
          writes.push([before.pc, address, value]);
        }
      }
    }
    session.bus.audio.sample = undefined;
    return { writes, audio };
  }
  assert.deepEqual(observeStep().writes, []);
  session = createC64Session(roms, await checkpoints().restore("Hut"));
  type("/");
  const { writes, audio } = observeStep();
  assert.deepEqual(writes, [...Array.from({ length: 16 }, (_, i) => [0x6bf7, 0xd418, i % 2 ? 0 : 7]),
    [0x8558, 3, 16]]);
  assert.ok(audio.some(x => x > 0.1) && audio.some(x => x < -0.01));
  hut(16);
  assert.equal(read(0xbc01), 15);

  type("Q");
  run(1_300_000);
  type("Y");
  run(5_300_000);
  session.disks.exchange();
  acknowledge();
  const end = session.bus.clock + 51_800_000;
  const disk = drive();
  while (session.bus.clock < end && !(disk.track === 17 && disk.sector === 2 && disk.writtenBits >= 1320)) session.step();
  assert.equal(disk.writtenBits, 1320);
  const address = sectorOffset(17, 2) + 4;
  assert.equal(disk.disk!.exportD64()[address + 1], 15);
  await checkpoints().save("Writing", session.snapshot());
  function finish() {
    run(end - session.bus.clock);
    assert.ok(!drive().writtenBits && !drive().motor);
    return drive().disk!.exportD64();
  }
  const uninterrupted = finish(), expected = session.snapshot();
  session = createC64Session(roms, await checkpoints().restore("Writing"));
  assert.equal(session.disks.aside!.name, "Dwelling");
  assert.ok(drive().disk!.writable);
  const recovered = finish();
  assert.deepEqual(recovered, uninterrupted);
  assert.deepEqual(session.snapshot(), expected);
  const directory = inspectD64(drive().disk!);
  const file = (name: string) => readC64File(directory, directory.files.find(entry => entry.name === name)!);
  const party = file("PRTY.DATA"), list = file("LIST"), roster = file("ROSTER");
  assert.deepEqual([...party.slice(0, 4)], [0, 0xbc, 15, 16]);
  assert.deepEqual(recovered.slice(address, address + 48), party.slice(2));
  assert.deepEqual([list[0x42], list[0x62]], [15, 16]);
  assert.equal(original[address + 1], 15);

  journey(recovered, false);
  hut(16);
  assert.deepEqual([read(0xbc00), read(0xbc01)], [15, 16]);
  assert.deepEqual(Uint8Array.from({ length: 24 }, (_, i) => read(0x1000 + i)), roster.slice(2, 26));
  type("@");
  run(1_200_000);
  hut(15);
});
