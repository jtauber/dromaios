import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { D64, sectorOffset } from "../../src/machines/6502/commodore-1541/disk.js";
import { c64Checkpoints, c64Firmware, c64Text, createC64Session } from "../../site/interactive/c64-session.js";
import { fileStop } from "../helpers/c64-file-stop.js";
import { memoryStorage } from "../helpers/browser-storage.js";

// Private media. The independent x64sc run and the two different battles
// are documented in docs/software/ultima-iv-c64.md.
const media = process.env.C64_ULTIMA_IV_MEDIA;
const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

test("C64 Ultima IV recruits Iolo, wins a battle and reloads a recovered Play disk", { skip: !media }, async () => {
  const storage = memoryStorage(), sockets = c64Firmware(() => storage);
  const bytes = (name: string) => new Uint8Array(readFileSync(join(media!, name)));
  const files = ["C64/chargen-901225-01.bin", "C64/kernal-901227-03.bin", "C64/basic-901226-01.bin",
    "DRIVES/dos1541-325302-01+901229-05.bin"];
  await sockets.load(files.map(path => new File([bytes(path)], path.split("/").pop()!)));
  const roms = await sockets.roms();
  const start = bytes("ultima-iv-start.d64"), play = bytes("ultima-iv-play.d64");
  assert.equal(digest(start), "bdd61495abc57776b63f3d40d2358c08837e5bcd32d9b5248a7ee4fc490e8c28");
  assert.equal(digest(play), "9b6c1d876039127934a2c271bc730367b534530fa67139dafa630bec05e057da");

  let session = createC64Session(roms);
  const drive = () => session.bus.drive!;
  const read = (address: number) => session.bus.ram.read(address);
  const ram = (address: number, size: number) => Uint8Array.from({ length: size }, (_, i) => read(address + i));
  const type = (text: string) => session.keyboard.send(c64Text(text));
  function advanceTo(clock: number) {
    while (session.bus.clock < clock) session.step();
  }
  function until(pc: number, clocks = 12_000_000) {
    const end = session.bus.clock + clocks;
    while (session.bus.clock < end) {
      const { after } = session.step();
      if (after.pc === pc && !after.pendingInterrupt) return;
    }
    assert.fail("Did not reach $" + pc.toString(16) + " by clock " + end);
  }
  const saves = () => c64Checkpoints(() => storage);
  async function intro() {
    // Match x64sc by the loader's text pointer and fine scroll. Include
    // the coarse character shift as the delay wraps from zero to seven.
    advanceTo(84_940_000);
    const frames = createHash("sha256");
    for (const delay of [7, 6, 5, 4, 3, 2, 1, 0, 7]) {
      until(0xc20a, 20_000);
      const bus = session.bus;
      assert.equal(bus.video.raster(), 147);
      assert.equal(bus.cpu.snapshot().a, 0xc8 | delay);
      if (delay === 4) {
        assert.deepEqual([...ram(0xc23e, 2)], [0x5c, 0xc4]);
        // The beam is halfway through the text. T, I and M are in flight.
        advanceTo(85_002_031);
        const vic = bus.video;
        assert.deepEqual([vic.raster(), vic.cycle(), vic.scroll()], [150, 37, delay]);
        assert.deepEqual([19, 20, 21].map(i => vic.dots(i)), [0x18, 0x18, 0x6b]);
        await saves().save("Scrolling", session.snapshot());
        until(0xc1ca, 20_000);
        const expected = session.snapshot();
        session = createC64Session(roms, await saves().restore("Scrolling"));
        until(0xc1ca, 20_000);
        assert.deepEqual(session.snapshot(), expected);
      } else {
        until(0xc1ca, 20_000);
      }
      frames.update(session.bus.pixels);
    }
    assert.deepEqual([...ram(0xc23e, 2)], [0x5d, 0xc4]);
    assert.equal(frames.digest("hex"), "a1f1c32dade2f2a5d7358a3583219646973b1c94d0203cd4cff02abc81a67461");
  }
  async function boot({ checkIntro = false } = {}) {
    drive().mount(new D64(start, "Start"));
    session.traceDisk("bootDisk");
    until(0xffd5);
    until(0xe5cd, 80_000_000);
    type("RUN\n");
    until(0x080d);
    if (checkIntro) await intro();
    // Keep input on the same PAL clocks on both boots, including the
    // opening scroll, the unmodified options screen and the animated title.
    advanceTo(85_179_278);
    type(" ");
    advanceTo(102_279_287);
    assert.equal(digest(session.bus.pixels), "0b6ce72c6784699fa7c994f74bbb14bbe89a66bd84cfcb953ea5752c000a765a");
    type("\n");
    advanceTo(110_279_289);
    type(" ");
    advanceTo(113_279_289);
  }
  const command = 0x408f, combat = 0x70eb;
  function insertPlay(image: Uint8Array, writable: boolean) {
    assert.equal(read(0x40b5), 0xc5);
    drive().mount(new D64(image, "Play"));
    if (writable) drive().makeWritable();
    advanceTo(session.bus.clock + 2_100_000);
    assert.ok(!drive().changing);
    type(" ");
    until(command, 50_000_000);
  }
  function position(x: number, y: number, mode = 1) {
    assert.deepEqual([read(0x10), read(0x11), read(0x1b)], [x, y, mode]);
  }
  function walk(keys: string) {
    for (const key of keys) {
      type(key);
      until(command);
      assert.ok(session.keyboard.settled);
    }
  }

  await boot({ checkIntro: true });
  type("I");
  advanceTo(113_609_289);
  type("DROMAIOS\n");
  advanceTo(114_609_290);
  type("M");
  advanceTo(133_759_297);
  // A advances the story and chooses the first answer to every dilemma.
  for (let tap = 0; tap < 336; tap++) {
    type("A");
    if (tap === 335) until(0x40b5, 235_000);
    else advanceTo(session.bus.clock + 235_000);
  }
  insertPlay(play, true);
  position(231, 136);
  assert.equal(read(0x1f), 1);
  walk("@@@@@:::::://:");
  position(225, 133);
  assert.deepEqual([read(0x22), read(0x23)], [0, 1]);
  walk(":");
  position(96, 102);
  walk(":".repeat(12) + "//:://");
  position(82, 106);
  walk("E");
  position(1, 15, 2);
  walk(";".repeat(18) + "/".repeat(9) + ";;;;;;;/////;");
  position(27, 29, 2);
  type("T;");
  until(0x8a36);
  type("JOIN\n");
  until(command);
  assert.equal(read(0x1f), 2);
  assert.deepEqual([...ram(0xaa20, 4)], [0xc9, 0xcf, 0xcc, 0xcf]);
  walk(":@@@@@:::::::@@@@@@@@@" + ":".repeat(19));
  type(":");
  until(0x8398);
  walk("Y");
  position(82, 106);

  walk(" ".repeat(21));
  type(" ");
  until(combat);
  assert.equal(read(0x1b), 0x80);
  assert.deepEqual([...ram(0xad50, 16)].filter(Boolean).sort(), [0xa4, 0xc0, 0xc0, 0xc0]);
  // The keyboard scanner can miss a short press. Retry only while the
  // same JSR is waiting for input. Attack has a separate direction prompt.
  function press(key: string, returned: number) {
    for (let attempt = 0; attempt < 4; attempt++) {
      type(key);
      const end = session.bus.clock + 300_000;
      while (session.bus.clock < end) if (session.step().after.pc === returned) return;
    }
    assert.fail("No input at $" + returned.toString(16));
  }
  function turn(actor: number, keys: string, next = combat) {
    assert.equal(read(0x45), actor);
    press(keys[0]!, 0x70ee);
    if (keys.length === 2) {
      until(0x829c);
      press(keys[1]!, 0x829f);
    }
    until(next);
  }
  function rounds(count: number, mage: string, bard: string) {
    for (let i = 0; i < count; i++) {
      turn(1, mage);
      turn(2, bard);
    }
  }
  rounds(3, "@", "A@");
  rounds(2, "A;", "A@");
  rounds(4, "A@", "A@");
  rounds(4, "A@", "@");
  rounds(4, "A@", "A;");
  rounds(3, "A;", "A@");
  rounds(1, "A;", "A;");
  rounds(6, " ", " ");
  turn(1, " ");
  turn(2, " ", command);
  position(82, 106);
  assert.ok(ram(0xad50, 16).every(byte => !byte));
  const party = ram(0xaa00, 512), world = ram(0x10, 32);
  assert.deepEqual([...ram(0xaa18, 6)], [1, 0x14, 2, 0, 1, 0x31]);
  assert.deepEqual([...ram(0xaa38, 6)], [3, 0, 3, 0, 2, 0x47]);
  // VICE cold boot of the exported D64, $AA00–$ABFF.
  assert.equal(digest(party), "9859ef4ec847a4308b00349e38b59a5c39f1eacaee7c7264e61c6f9aa671e7eb");

  type("Q");
  const end = session.bus.clock + 8_000_000;
  while (drive().track !== 19 || drive().sector !== 5 || drive().writtenBits < 1320) {
    if (session.bus.clock >= end) assert.fail("No write to S80");
    session.step();
  }
  await saves().save("Halfway", session.snapshot());
  function finishSave() {
    const partyWrite = fileStop(session, "S80", "write", 0x1a);
    assert.deepEqual([partyWrite.imageOffset, partyWrite.ramAddress, partyWrite.value], [0x17d1c, 0xaa18, 1]);
    const old = fileStop(session, "S1A", "read", 0x11);
    assert.deepEqual([old.imageOffset, old.driveAddress, old.value], [0x17813, 0x613, 0]);
    const update = fileStop(session, "S1A", "write", 0x11);
    assert.deepEqual([update.imageOffset, update.ramAddress, update.value], [0x17813, 0x1f, 2]);
    until(command);
  }
  finishSave();
  const result = session.snapshot(), original = drive().disk!.exportD64();
  session = createC64Session(roms, await saves().restore("Halfway"));
  assert.ok(drive().disk!.writable);
  finishSave();
  assert.deepEqual(session.snapshot(), result);
  const image = drive().disk!.exportD64();
  assert.deepEqual(image, original);
  const sector = (n: number) => image.subarray(sectorOffset(19, n), sectorOffset(19, n) + 256);
  assert.deepEqual(sector(0).subarray(4, 36), world);
  assert.deepEqual(Uint8Array.of(...sector(5).subarray(4), ...sector(6).subarray(2), ...sector(7).subarray(2, 8)), party);

  session = createC64Session(roms);
  await boot();
  type("J");
  until(0x40b5);
  insertPlay(image, false);
  position(82, 106);
  assert.equal(read(0x1f), 2);
  assert.deepEqual(ram(0xaa00, 512), party);
  assert.deepEqual(ram(0x2c, 4), world.slice(28));
});
