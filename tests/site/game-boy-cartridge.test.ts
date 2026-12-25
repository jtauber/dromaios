import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { gameBoyBatteries, readGameBoySave } from "../../site/interactive/game-boy-cartridge.js";
import {
  createGameBoySession, gameBoyCheckpoints, readGameBoyStorage, type GameBoySession,
} from "../../site/interactive/game-boy-session.js";
import { DmgCartridge } from "../../src/machines/sm83/cartridge.js";
import { renderGameBoyScreen } from "../../src/machines/sm83/display.js";
import type { GameBoyButton } from "../../src/machines/sm83/runtime.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { bankedImage, verifyCartridge } from "../machines/sm83/cartridge.js";

const guide = { digest: "", prepare: [], move: { button: "Left", start: 0, end: 1 }, stops: [] } as const;

test("power restores only the battery, while a checkpoint selects the old bank without rolling back a save", async () => {
  const storage = memoryStorage(), connect = gameBoyBatteries(() => storage);
  const saves = gameBoyCheckpoints(() => storage);
  const image = await verifyCartridge(bankedImage(4, 3));
  const session = createGameBoySession(image, guide);
  const board = session.machine.cartridge;
  const battery = connect(board)!;
  board.write(0x0000, 0x0a);
  board.write(0x6000, 1);
  board.write(0x4000, 3);
  board.write(0xa001, 42);
  await saves.save("Earlier", session.snapshot());
  board.write(0xa001, 99);
  battery.flush();

  function coldBoot() {
    const fresh = new DmgCartridge(image);
    gameBoyBatteries(() => storage)(fresh);
    assert.equal(fresh.ramEnabled, false);
    assert.equal(fresh.inspect(0xa001), 0);
    return fresh.batteryBytes()[0x6001];
  }
  assert.equal(coldBoot(), 99);
  const restored = createGameBoySession(image, guide, await saves.restore("Earlier"));
  const cart = restored.machine.cartridge;
  const earlier = connect(cart, "checkpoint")!;
  assert.equal(earlier.detached, true);
  assert.equal(cart.read(0xa001), 42);
  cart.write(0xa001, 43);
  cart.write(0, 0);
  assert.equal(readGameBoyStorage(restored.machine, 0xa001), 43);
  assert.equal(restored.machine.memory.read(0xa001), 0xff);
  earlier.flush();
  assert.equal(coldBoot(), 99);
  earlier.useSave();
  assert.equal(earlier.detached, false);
  assert.equal(coldBoot(), 43);
});

test("battery saves are per image, exclude volatile RAM and protect other tabs and malformed saves", async () => {
  const storage = memoryStorage(), connect = gameBoyBatteries(() => storage);
  const bytes = bankedImage(1, 1);
  const image = await verifyCartridge(bytes);
  const first = new DmgCartridge(image), other = new DmgCartridge(image);
  const a = connect(first)!, b = connect(other)!;
  first.write(0, 10);
  first.write(0xa800, 1);
  a.flush();
  assert.equal(first.inspect(0xa000), 1);
  other.write(0, 10);
  other.write(0xa000, 2);
  b.flush();
  assert.match(b.status, /another tab/);
  const fresh = new DmgCartridge(image);
  connect(fresh);
  assert.equal(fresh.inspect(0xa000), 1);
  bytes[0x4000] = 2;
  const different = new DmgCartridge(await verifyCartridge(bytes));
  connect(different);
  assert.equal(different.inspect(0xa000), 0);
  assert.equal(connect(new DmgCartridge(await verifyCartridge(bankedImage(1, 2, 2)))), undefined);

  const [key] = storage.values.keys();
  storage.setItem(key!, "truncated");
  const broken = connect(other)!;
  assert.match(broken.status, /Invalid/);
  other.write(0xa000, 3);
  broken.flush();
  assert.equal(storage.getItem(key!), "truncated");
});

test("a full browser store keeps an exportable in-session copy through power-on", async () => {
  const connect = gameBoyBatteries(() => ({ getItem: () => null, setItem() { throw new Error("Quota exceeded"); } }));
  const image = await verifyCartridge(bankedImage(1, 2)), board = new DmgCartridge(image);
  const battery = connect(board)!;
  board.write(0, 10);
  board.write(0xbfff, 123);
  battery.flush();
  assert.match(battery.status, /Session only/);
  const fresh = new DmgCartridge(image);
  connect(fresh);
  assert.deepEqual(fresh.batteryBytes(), board.batteryBytes());
});

const game = process.env.GAME_BOY_2048;

test("2048-gb reloads its high score from $A004 on a fresh boot with a zero current score", { skip: !game }, async () => {
  const image = await verifyCartridge(await readFile(game!));
  assert.equal(image.sha256, "3ea2376b15b34bd26b10e6b31d2753bf8b086098dbdb5ee84d9c0f03d66d3d7f");
  const storage = memoryStorage();
  const accesses: [number, string, number][] = [];
  function advance(session: GameBoySession, count: number, button?: GameBoyButton) {
    const end = session.frame + count;
    if (button) session.hold("key", button);
    while (session.frame < end) {
      if (session.machine.clock.ticks > 12_000_000) assert.fail("Missed VBlank");
      const record = session.step();
      for (const access of record.accesses) {
        if ("address" in access && access.address === 0xa004) accesses.push([record.before.pc, access.kind, access.value]);
      }
    }
    session.release();
  }
  function start() {
    const session = createGameBoySession(image, guide);
    const battery = gameBoyBatteries(() => storage)(session.machine.cartridge)!;
    advance(session, 30);
    advance(session, 3, "Start");
    advance(session, 18);
    return { session, battery };
  }
  function digit(session: GameBoySession, x: number) {
    return renderGameBoyScreen(session.machine).slice(136 * 160).filter((_, i) => i % 160 >= x && i % 160 < x + 8);
  }

  const { session, battery } = start();
  for (const key of ["Left", "Up", "Right", "Down"] as const) {
    advance(session, 3, key);
    advance(session, 10);
  }
  advance(session, 20);
  assert.ok(accesses.some(([pc, kind, value]) => pc === 0x0473 && kind === "write" && value === 8));
  const bytes = session.machine.cartridge.batteryBytes();
  assert.deepEqual([...bytes.slice(0, 7)], [0x20, 0x48, 0, 0, 8, 0, 0]);
  battery.flush();
  accesses.length = 0;
  const fresh = start().session;
  advance(fresh, 13);
  assert.ok(accesses.some(([pc, kind, value]) => pc === 0x0453 && kind === "read" && value === 8));
  assert.deepEqual(fresh.machine.cartridge.batteryBytes(), bytes);
  assert.equal(fresh.machine.high.read(0x35), 8);
  assert.equal(fresh.machine.high.read(0x32), 0);
  assert.deepEqual(digit(fresh, 152), digit(session, 152));
  assert.notDeepEqual(digit(fresh, 152), digit(fresh, 64));
});

test("raw saves must fit the board and only replace the local battery on explicit adoption", async () => {
  const storage = memoryStorage(), connect = gameBoyBatteries(() => storage);
  const image = await verifyCartridge(bankedImage(3, 3));
  const original = new DmgCartridge(image);
  const battery = connect(original)!;
  original.write(0, 10);
  original.write(0xa000, 42);
  battery.flush();
  const data = Uint8Array.from({ length: image.ramBytes }, (_, i) => (i >>> 13) + i);
  const file = { size: data.length, arrayBuffer: async () => data.buffer };
  await assert.rejects(readGameBoySave(file, await verifyCartridge(bankedImage(2))), /no battery/);
  await assert.rejects(readGameBoySave({ ...file, size: 8192 }, image), /32768-byte/);
  await assert.rejects(readGameBoySave({ ...file, arrayBuffer: async () => data.slice(1).buffer }, image), /changed/);
  const preview = new DmgCartridge(image);
  preview.loadBattery(await readGameBoySave(file, image));
  const imported = connect(preview, "import")!;
  assert.equal(imported.detached, true);
  assert.deepEqual(preview.batteryBytes(), data);
  preview.write(0, 10);
  preview.write(0xa000, 44);
  imported.flush();
  const untouched = new DmgCartridge(image);
  connect(untouched);
  assert.equal(untouched.inspect(0xa000), 42);
  imported.useSave();
  const cold = new DmgCartridge(image);
  gameBoyBatteries(() => storage)(cold);
  data[0] = 44;
  assert.deepEqual(cold.batteryBytes(), data);
  assert.equal(cold.ramEnabled, false);
});

test("timer saves advance only on power-up and a checkpoint retains its clock without overwriting the battery", async () => {
  const storage = memoryStorage();
  let now = 1_800_000_000;
  const connect = gameBoyBatteries(() => storage, () => now);
  const image = await verifyCartridge(bankedImage(1, 3, 0x10));
  const board = new DmgCartridge(image);
  const battery = connect(board)!;
  board.write(0, 10);
  board.write(0x4000, 8);
  board.write(0xa000, 55);
  board.write(0x6000, 0);
  board.write(0x6000, 1);
  board.tick();
  const checkpoint = board.snapshot();
  battery.flush();
  now += 10;
  const cold = new DmgCartridge(image);
  const running = connect(cold)!;
  assert.deepEqual(cold.clock!.live, [5, 1, 0, 0, 0]);
  assert.deepEqual(cold.clock!.capture, [55, 0, 0, 0, 0]);

  // A second of emulation changes only the clock. Autosave still needs to see it.
  for (let cycle = 0; cycle < 1_048_576; cycle++) cold.tick();
  running.flush();
  const earlier = new DmgCartridge(image, checkpoint);
  const preview = connect(earlier, "checkpoint")!;
  assert.ok(preview.detached);
  assert.deepEqual(earlier.clock, checkpoint.clock);
  preview.flush();
  const later = new DmgCartridge(image);
  connect(later);
  assert.deepEqual(later.clock!.live, [6, 1, 0, 0, 0]);
  preview.useSave();
  const reverted = new DmgCartridge(image);
  connect(reverted);
  assert.deepEqual(reverted.clock!.live, [55, 0, 0, 0, 0]);
});

test("timer saves validate the complete clock trailer before changing battery RAM", async () => {
  const image = await verifyCartridge(bankedImage(2, 3, 0x10));
  const board = new DmgCartridge(image);
  const bytes = board.batteryBytes(123);
  const file = { size: bytes.length, arrayBuffer: async () => bytes.slice().buffer };
  await assert.rejects(readGameBoySave({ ...file, size: image.ramBytes }, image), /32816-byte/);
  const before = board.snapshot();
  bytes[0] = 42;
  bytes[image.ramBytes + 8] = 32; // Invalid high bit in the hour field.
  assert.throws(() => board.loadBattery(bytes, 130), /Invalid mbc3-rtc/);
  assert.deepEqual(board.snapshot(), before);

  const storage = memoryStorage(), connect = gameBoyBatteries(() => storage);
  const key = "dromaios:game-boy:battery:1:" + image.sha256;
  const damaged = btoa(String.fromCharCode(...bytes));
  storage.setItem(key, damaged);
  const local = connect(board)!;
  assert.match(local.status, /Invalid/);
  board.write(0, 10);
  board.write(0xa000, 55);
  local.flush();
  assert.equal(storage.getItem(key), damaged);
});

test("a full MBC5 battery fits browser storage and checkpoints preserve all sixteen banks", async () => {
  const storage = memoryStorage(), saves = gameBoyCheckpoints(() => storage);
  const image = await verifyCartridge(bankedImage(1, 4, 0x1b));
  const session = createGameBoySession(image, guide);
  const cart = session.machine.cartridge;
  const bytes = new Uint8Array(0x20000).fill(0xff);
  bytes[0x1ffff] = 0x42;
  cart.loadBattery(await readGameBoySave(new Blob([bytes]), image));
  const battery = gameBoyBatteries(() => storage)(cart, "import")!;
  battery.useSave();
  assert.equal(battery.status, "Saved locally");
  const fresh = new DmgCartridge(image);
  assert.equal(gameBoyBatteries(() => storage)(fresh)!.status, "Loaded");
  assert.deepEqual(fresh.batteryBytes(), bytes);

  cart.write(0x3000, 1);
  cart.write(0x4000, 15);
  cart.write(0, 10);
  await saves.save("Last bank", session.snapshot());
  const restored = createGameBoySession(image, guide, await saves.restore("Last bank")).machine.cartridge;
  assert.deepEqual(restored.controller?.snapshot(), { ramg: 10, romb0: 1, romb1: 1, ramb: 15 });
  assert.equal(restored.read(0xbfff), 0x42);
  assert.deepEqual(restored.batteryBytes(), bytes);
});
test("two players with identical ROMs keep separate saves across reload and detached checkpoint previews", async () => {
  const image = await verifyCartridge(bankedImage(1, 2, 0x13));
  const storage = memoryStorage();
  const slot = (player: 1 | 2) => gameBoyBatteries(() => storage, undefined, player);
  const pair = () => createGameBoySession(image, guide, undefined, image);
  const linked = pair();
  function save(cartridge: DmgCartridge, player: 1 | 2, value: number) {
    const battery = slot(player)(cartridge)!;
    cartridge.write(0, 10);
    cartridge.write(0xa000, value);
    battery.flush();
  }
  save(linked.machine.cartridge, 1, 0xb0);
  save(linked.peer!.cartridge, 2, 0xb1);
  const checkpoint = linked.snapshot();
  function read(player: 1 | 2) {
    const cartridge = new DmgCartridge(image);
    slot(player)(cartridge);
    return cartridge.batteryBytes()[0];
  }
  assert.deepEqual([read(1), read(2)], [0xb0, 0xb1]);
  save(linked.machine.cartridge, 1, 0xb1);
  save(linked.peer!.cartridge, 2, 0xb0);
  const old = createGameBoySession(image, guide, checkpoint, image);
  const a = slot(1)(old.machine.cartridge, "checkpoint")!;
  const b = slot(2)(old.peer!.cartridge, "checkpoint")!;
  assert.ok(a.detached && b.detached);
  a.flush(); b.flush();
  assert.deepEqual([read(1), read(2)], [0xb1, 0xb0]);
  b.useSave();
  assert.deepEqual([read(1), read(2)], [0xb1, 0xb1]);
});
