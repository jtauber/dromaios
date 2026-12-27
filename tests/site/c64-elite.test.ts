import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { C64Firmware } from "../../src/machines/6510/commodore-64/bus.js";
import { D64 } from "../../src/machines/6502/commodore-1541/disk.js";
import { c64Checkpoints, c64Firmware, c64Text, createC64Session, type C64Checkpoint } from "../../site/interactive/c64-session.js";
import { memoryStorage } from "../helpers/browser-storage.js";

// x64sc captures with the same power-on RAM. The machine acceptance notes
// identify the disk, the monitor stops and the full 384 × 272 raster.
const media = process.env.C64_ELITE_MEDIA;
const bytes = (name: string) => readFileSync(join(media!, name));
const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

for (const choice of ["Y", "N"]) {
  test("C64 Elite reaches Lave with FAST LOADER " + choice, { skip: !media }, async () => {
    const storage = memoryStorage(), sockets = c64Firmware(() => storage);
    const files = ["C64/chargen-901225-01.bin", "C64/kernal-901227-03.bin", "C64/basic-901226-01.bin",
      "DRIVES/dos1541-325302-01+901229-05.bin"];
    await sockets.load(files.map(path => new File([Uint8Array.from(bytes(path))], path.split("/").pop()!)));
    const roms = await sockets.roms(), disk = "elite-gma86-pal.d64", image = bytes(disk);
    assert.equal(digest(image), "fddb0819ddfb2c678885a2ddddd54b92d5668aa0a5796305643842b06bbb3d1c");
    let session = createC64Session(roms);
    session.bus.drive!.mount(new D64(image, disk));
    session.traceDisk("bootDisk");

    function until(pc: number, clocks = 2_000_000) {
      const end = session.bus.clock + clocks;
      while (session.bus.clock < end) {
        const { after } = session.step();
        if (after.pc === pc && !after.pendingInterrupt) return after;
      }
      assert.fail("Did not reach $" + pc.toString(16));
    }
    function run(clocks: number) {
      const end = session.bus.clock + clocks;
      while (session.bus.clock < end) session.step();
    }
    function ram(address: number, length: number) {
      return Uint8Array.from({ length }, (_, i) => session.bus.ram.read(address + i));
    }

    until(0x02c4, 6_000_000);
    assert.equal(digest(ram(0x02a7, 101)), "84c0ef96f2dea637316d0a925c5e23e36d28cc92d66d17bf76dc4fb4adb4642e", "FIREBIRD");
    until(0xffd5);
    until(0x0334, 4_000_000);
    assert.equal(digest(ram(0x0334, 1040)), "50d58f80ae02ac8d7e8d8a7291383306388e68e3cc61c1fa67129db34d5f3dab", "GMA1");
    until(0xffe4);
    run(90_000);
    assert.equal(digest(session.bus.pixels), "332735168761a283f54ab6ba0224b75c0e47510bdeb84d6416135a8b3f9ed62f", "choice");

    session.keyboard.send(c64Text(choice));
    assert.equal(until(0x03b5).a, 3);
    const vector = choice === "Y" ? 0x0510 : 0xf4a5;
    assert.equal(session.bus.ram.read(0x330) | session.bus.ram.read(0x331) << 8, vector);
    until(0xffd5);
    until(vector);
    if (choice === "Y") {
      let uploaded = false;
      session.bus.drive!.trace = record => { if (record.before.pc === 0x03b2) uploaded = true; };
      for (const byte of [0x00, 0xc8, 0xa9, 0x00, 0x85]) assert.equal(until(0x050f).a, byte);
      assert.ok(uploaded, "Drive 8 ran the uploaded routine");

      // Two of the four pairs in byte six are already across the cable.
      until(0x0503);
      const halfway = session.snapshot();
      assert.equal(until(0x050f).a, 0xfb);
      const complete = session.snapshot();
      session = createC64Session(roms, halfway);
      assert.equal(until(0x050f).a, 0xfb);
      assert.deepEqual(session.snapshot(), complete);
    }

    assert.equal(until(0x03b5).a, 4);
    assert.equal(digest(ram(0xc800, 292)), "d63ccb92be1fd045de45fb1efc7a374c7920f23612a4cc16bd073fb21b3b89ca", "GMA3");
    until(0x7596, 48_000_000);
    assert.equal(digest(ram(0x4000, 18016)), "74f7cf1ebb6d39e2c22e08bf5789179cf0f5ee4109899919769b9262f5603524", "GMA4");
    assert.equal(until(0x03b5).a, 5);
    assert.equal(digest(session.bus.pixels), "0078942da4ac91285e36b219177e42acd63aedd0748754bb4004e00be2c3a33a", "loading");
    assert.equal(until(0x03b5, 25_000_000).a, 6);
    assert.equal(digest(ram(0x1d00, 8661)), "6caae0944a23c4a70f8307aa56ca8d2d8a94efb570b58d2a69a5b1d1dcf0ed59", "GMA5");
    until(0x1d22, 68_000_000);
    assert.equal(digest(ram(0x6a00, 25312)), "45754532645075a8eda7ed0b2590da11ecae5b39fd32ea8da902ce39d3bb25a8", "GMA6");

    const { bus, keyboard } = session;
    for (let visit = 1; visit <= 6; visit++) until(0x8d5f);
    assert.equal(digest(bus.pixels), "8736a97c2868248a2b8a610b7e166c651727c34cac23a35fd5e57b0234be9732", "title");
    assert.equal(bus.videoBank, 0x4000);
    for (const base of [0x63f8, 0x67f8]) {
      assert.deepEqual([...ram(base, 8)], [0xa0, 0xa4, 0xa5, 0xa6, 0xa5, 0xa6, 0xa5, 0xa6]);
    }
    assert.equal(bus.video.read(0x15), 0);
    if (choice === "Y") await fly(roms, session.snapshot());

    // Count visits to the game loop. Check the raster interrupt
    // has switched both registers before the next row's first fetch.
    const modes = new Set<number>();
    const end = bus.clock + 6_000_000;
    let visits = 6;
    while (visits < 100 && bus.clock < end) {
      const { before, after } = session.step();
      if (before.pc === 0xa919) {
        const line = bus.video.raster(), cycle = bus.video.cycle();
        const control = bus.peek(0xd016);
        modes.add(control);
        assert.equal(bus.peek(0xd018), control === 0xc0 ? 0x81 : 0x91);
        const start = control === 0xc0 ? 52 : 194;
        assert.ok(line === start || (line === start + 1 && cycle < 14));
      }
      if (after.pc === 0x8d5f && !after.pendingInterrupt) visits++;
    }
    assert.equal(visits, 100);
    assert.deepEqual(modes, new Set([0xc0, 0xd0]));
    assert.equal(digest(ram(0x4000, 0x2800)), "90be107e2eaa5a8cd01e44445e324cab237ff62d53f46b5887929c15c0266ac9", "ship");
    if (choice === "Y") {
      // Only this route reached visit 100 at the same beam position as
      // x64sc. Finish that frame separately so N lands on the same visit.
      assert.deepEqual([bus.video.raster(), bus.video.cycle()], [108, 37]);
      const ship = createC64Session(roms, session.snapshot());
      while (ship.bus.video.raster() !== 300 && ship.bus.clock < bus.clock + 20_000) ship.step();
      assert.equal(ship.bus.video.raster(), 300);
      assert.equal(digest(ship.bus.pixels), "b75d2d186dff38410c0201dc3d18b2eb984b66f345c5f911ac304fdbdf47c269", "moving ship");
    }

    keyboard.send(c64Text("N"));
    for (let visit = 1; visit <= 6; visit++) until(0x8d5f);
    keyboard.send(c64Text(" "));
    run(1_600_000);
    assert.equal(digest(bus.pixels), "5a4d08b5fc0acd967b7364069421cdb65e337f422c4ca4b369a559559a806334", "Lave");
    for (let visit = 1; visit <= 2; visit++) {
      until(0xa91c);
      assert.deepEqual([bus.peek(0xd018), bus.peek(0xd016)], [0x81, 0xc0], "docked status uses single dots throughout");
    }
    assert.deepEqual(bus.drive!.disk!.exportD64(), new Uint8Array(image));
  });
}

// Branch at the sixth title scan so the two loader tests can still
// compare the rotating ship at visit 100 without another cold boot.
async function fly(roms: C64Firmware, title: C64Checkpoint) {
  let session = createC64Session(roms, title);
  const { bus } = session;
  const samples: number[] = [];
  bus.audio.sample = sample => samples.push(sample);

  // VICE monitor "trace store d40e d414". Compare each write at
  // instruction completion relative to the same input boundary.
  let start = bus.clock;
  const voice: string[] = [];
  function step() {
    const { before, after, accesses } = session.step();
    for (const { kind, address, value } of accesses) {
      if (kind === "write" && address >= 0xd40e && address <= 0xd414) {
        voice.push([session.bus.clock - start, before.pc, address, value].join(",") + "\n");
      }
    }
    return after;
  }
  function checkVoice(count: number, hash: string) {
    assert.equal(voice.length, count);
    assert.equal(digest(Buffer.from(voice.join(""))), hash);
  }
  function until(pc: number, visits = 1) {
    const end = session.bus.clock + 2_000_000;
    while (session.bus.clock < end) {
      const after = step();
      if (after.pc === pc && !after.pendingInterrupt && !--visits) return after;
    }
    assert.fail("Flight did not reach $" + pc.toString(16));
  }
  function hold(key: Parameters<typeof bus.setKey>[0], pc: number) {
    bus.setKey(key, true);
    const result = until(pc);
    bus.setKey(key, false);
    return result;
  }
  hold("N", 0x8d5f);
  until(0x8d5f, 5);
  hold("Space", 0x8d5f);
  until(0x8d5f, 16);
  hold("Delete", 0x8fa9);
  hold("K", 0x8fa9);
  assert.equal(bus.ram.read(0x1d0c), 0xff);
  hold("Home", 0x8fe9);
  start = bus.clock;
  voice.length = 0;
  assert.equal(hold("F1", 0xa97f).a, 0x81);
  step();
  assert.equal(bus.sid.snapshot().port[18], 0x81);
  samples.length = 0;
  until(0xa717);
  checkVoice(17, "b4686726662e39f4e190a7b2bceca058b7793ff8e90813264dd84c3134cfb343");
  assert.ok(samples.some(value => Math.abs(value) > 0.1));
  assert.equal(bus.peek(0xd015), 0);
  until(0x8d6a, 2);
  assert.deepEqual([bus.peek(0xd015), bus.video.spriteX(0), bus.peek(0xd001)], [1, 161, 101]);
  assert.equal(bus.ram.read(0x67f8), 0xa0);
  assert.equal(bus.pixels[90 * 384 + 191], 7);
  assert.equal(digest(bus.pixels), "2e843bbfa1789bca8b92250bc28bb77c17c089feeb4ed5d4122adcd1794ad436");

  const storage = memoryStorage(), saves = () => c64Checkpoints(() => storage);
  const ready = session.snapshot();
  await saves().save("Flight", ready);
  // x64sc: hash each complete raster followed by $4000–$67FF,
  // in order at the four subsequent visits to LDA $DC00.
  const trials = [
    [0, [97815, 201613, 299509, 397487], "dae35a679cf004385f3579e328d2106a6e243ee1be72e847e042aa920f32f9ed"],
    [4, [100441, 207079, 307878, 408568], "c94c2653e9baed4baf5ea2fb151dc83bd56d0e0823d42a54dfe71cfcd5e6b721"],
    [16, [114246, 219206, 333639, 432030], "f9093c6b662cdaa1b9bb47225b316319fe51c5e348cb549ac54a5cd42dc9080e"],
    [20, [117310, 224387, 341249, 442523], "85e85c6e6911dc2edae9ce3280a21906e04828c9d85df39e51ffed7ce2fe2848"],
  ] as const;
  for (const [mask, clocks, expected] of trials) {
    session = createC64Session(roms, ready);
    const board = session.bus, frames = createHash("sha256");
    start = board.clock;
    voice.length = 0;
    board.setJoysticks(0, mask);
    assert.equal(step().a, 0x7f ^ mask);
    if (mask & 4) {
      assert.equal(until(0x8dc0).x, 0xff);
      until(0x1ef5);
      step();
      assert.equal(board.ram.read(0x68), 1);
    }
    if (mask & 16) {
      until(0xa97f);
      step();
      assert.equal(board.clock - start, mask === 16 ? 17066 : 17065);
      assert.equal(board.sid.snapshot().port[18], 0x41);
    }
    for (const elapsed of clocks) {
      until(0x8d6a);
      assert.equal(board.clock - start, elapsed);
      frames.update(board.pixels);
      frames.update(Uint8Array.from({ length: 0x2800 }, (_, i) => board.ram.read(0x4000 + i)));
      if (elapsed === clocks[0]) {
        assert.equal(board.ram.read(0x4e4c), mask & 16 ? 0x20 : 0);
        assert.equal(board.ram.read(0x4529), mask & 4 ? 0x30 : 0x60);
        assert.equal(board.pixels[68 * 384 + 75], mask & 4 ? 1 : 0);
        assert.equal(board.pixels[127 * 384 + 170], mask & 16 ? 1 : 0);
      }
    }
    assert.equal(frames.digest("hex"), expected);
    if (mask & 16) {
      assert.equal(board.sid.snapshot().port[18], 0x40);
      checkVoice(78, mask === 16 ? "9a60db2fb2deb14165f17487e7f38cebfa8722d5490df44b3deac8b29f2a920c"
        : "14edcef329371642bcc0ed6ee9db33513c9f81985c06906157f17ef699e9d5af");
    } else assert.equal(voice.length, 0);
  }

  function finish() {
    const audio: number[] = [];
    session.bus.audio.sample = sample => audio.push(sample);
    until(0x8d6a, 4);
    assert.ok(audio.some(value => Math.abs(value) > 0.2));
    return { state: session.snapshot(), audio };
  }
  session = createC64Session(roms, await saves().restore("Flight"));
  session.bus.setJoysticks(0, 20);
  // Follow the bitmap writes before and after the SID gate.
  function watch(address: number, value: number, pc: number) {
    const end = session.bus.clock + 100_000;
    while (session.bus.clock < end) {
      const record = session.step();
      if (record.accesses.some(a => a.kind === "write" && a.address === address && a.value === value)) {
        assert.equal(record.before.pc, pc);
        return;
      }
    }
    assert.fail("Missing flight write to $" + address.toString(16));
  }
  watch(0x4e4c, 0x20, 0xacaa);
  watch(0xd412, 0x41, 0xa97f);
  await saves().save("Laser", session.snapshot());
  const expected = finish();
  session = createC64Session(roms, await saves().restore("Laser"));
  assert.deepEqual(finish(), expected);
  session = createC64Session(roms, await saves().restore("Laser"));
  watch(0x4529, 0x30, 0x2972);
}
