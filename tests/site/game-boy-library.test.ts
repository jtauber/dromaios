import assert from "node:assert/strict";
import { test } from "node:test";
import { gameBoyBatteries, gameBoyFiles } from "../../site/interactive/game-boy-cartridge.js";
import { gameBoyLibrary, type CartridgeStore, type Catalogue } from "../../site/interactive/game-boy-library.js";
import { createGameBoySession, gameBoyCheckpoints } from "../../site/interactive/game-boy-session.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { bankedImage, sha256 } from "../machines/sm83/cartridge.js";

function libraryStorage() {
  let index: Catalogue = { entries: new Map(), slots: {} };
  const images = new Map<string, Uint8Array>();
  const store: CartridgeStore = {
    async catalogue() { return structuredClone(index); },
    async read(digest) { return images.get(digest)?.slice(); },
    async update(edit, rom) {
      const next = structuredClone(index);
      edit(next);
      if (rom?.bytes) images.set(rom.digest, rom.bytes.slice());
      else if (rom) images.delete(rom.digest);
      index = next;
    },
  };
  return { store, images };
}

function file(bytes: Uint8Array, name = "game.gb") {
  return { name, size: bytes.length, async arrayBuffer() { return bytes.slice().buffer; } };
}

test("a cartridge is stored once by content, with two independent choices even for identical filenames", async () => {
  const { store, images } = libraryStorage();
  const storage = memoryStorage();
  const library = () => gameBoyLibrary(store, () => storage);
  const a = bankedImage(1), b = bankedImage(2);
  const first = sha256(a), second = sha256(b);
  const prepared = await library().prepare(file(a));
  assert.equal(images.size, 0);
  await prepared.remember(1);
  // P2 started with P1's ROM. Switching P1 pins the old ROM in P2.
  await (await library().prepare(file(b))).remember(1, first);
  assert.equal((await library().restore(1)).file?.image.sha256, second);
  assert.equal((await library().restore(2)).file?.image.sha256, first);
  await (await library().prepare(second)).remember(2);
  await (await library().prepare(file(a, "renamed.gb"))).remember(1);
  assert.equal(images.size, 2);
  assert.deepEqual((await library().entries()).map(([id, entry]) => [id, entry.name]),
    [[second, "game.gb"], [first, "renamed.gb"]]);
  assert.equal((await library().restore(1)).file?.image.sha256, first);
  assert.equal((await library().restore(2)).file?.image.sha256, second);
  await library().remove(first);
  assert.equal((await library().restore(1)).file, undefined);
  assert.equal((await library().restore(2)).file?.image.sha256, second);
  assert.ok(!images.has(first));
});

test("migration, switching and removing cartridges leave both batteries and a paired checkpoint intact", async () => {
  const { store, images } = libraryStorage();
  const storage = memoryStorage();
  const library = gameBoyLibrary(store, () => storage);
  const guide = { digest: "", prepare: [], move: { button: "Left", start: 3, end: 5 }, stops: [] } as const;
  const game = bankedImage(1, 2);
  const bytes = file(game);
  const prepared = await gameBoyFiles(() => storage).prepare(bytes);
  const { image } = prepared.media;
  const session = createGameBoySession(image, guide, undefined, image);
  for (const player of [1, 2] as const) {
    const cart = (player === 1 ? session.machine : session.peer!).cartridge;
    const save = gameBoyBatteries(() => storage, undefined, player)(cart)!;
    cart.write(0, 0x0a);
    cart.write(0xa011, player);
    save.flush();
  }
  session.step();
  const checkpoints = gameBoyCheckpoints(() => storage);
  await checkpoints.save("A pair", session.snapshot());
  const original = new Map(storage.values);
  for (const player of [1, 2] as const) gameBoyFiles(() => storage, player).remember(prepared.stored);
  for (const player of [1, 2] as const) assert.equal((await library.restore(player)).file?.image.sha256, image.sha256);
  assert.deepEqual(storage.values, original);
  assert.equal(images.size, 1);
  await library.remove(image.sha256);
  assert.equal(images.size, 0);
  assert.deepEqual((await store.catalogue()).slots, {});
  await (await library.prepare(file(bankedImage(1)))).remember(1);
  await (await library.prepare(bytes)).remember(2);
  await (await library.prepare(image.sha256)).remember(1);
  const first = (await library.restore(1)).file!.image;
  const second = (await library.restore(2)).file!.image;
  const cold = createGameBoySession(first, guide, undefined, second);
  for (const player of [1, 2] as const) {
    const cart = (player === 1 ? cold.machine : cold.peer!).cartridge;
    gameBoyBatteries(() => storage, undefined, player)(cart);
    assert.equal(cart.batteryBytes()[0x11], player);
  }
  const restored = createGameBoySession(first, guide, await checkpoints.restore("A pair"), second);
  assert.deepEqual(restored.snapshot(), session.snapshot());
  assert.deepEqual(storage.values, original);
});

test("the two models share a battery but restore the hardware and clock of each checkpoint", async () => {
  const { store } = libraryStorage();
  const storage = memoryStorage();
  const library = gameBoyLibrary(store, () => storage);
  const checkpoints = gameBoyCheckpoints(() => storage);
  const connect = gameBoyBatteries(() => storage, () => 1_800_000_000);
  const guide = { digest: "", prepare: [], move: { button: "Left", start: 3, end: 5 }, stops: [] } as const;
  const bytes = bankedImage(2, 3, 0x10); // MBC3 with RAM and clock.
  bytes[0x143] = 0x80;
  await (await library.prepare(file(bytes))).remember(1);
  const dual = (await library.restore(1)).file!.image;
  const dmg = createGameBoySession(dual, guide, undefined, dual);
  const battery = connect(dmg.machine.cartridge)!;
  dmg.machine.cartridge.write(0, 0x0a);
  dmg.machine.cartridge.write(0xa011, 42);
  dmg.step();
  battery.flush();
  const { model, ...old } = dmg.snapshot();
  assert.equal(model, "dmg");
  const key = "dromaios:game-boy:checkpoint:1";
  const previous = JSON.stringify({ ...old, version: 6 });
  storage.setItem(key, previous);

  const color = createGameBoySession(dual, guide, undefined, undefined, "cgb");
  const newer = connect(color.machine.cartridge)!;
  assert.equal(color.machine.cartridge.batteryBytes()[0x11], 42);
  color.machine.cartridge.write(0, 0x0a);
  color.machine.cartridge.write(0xa011, 77);
  newer.flush();
  await checkpoints.save("Color", color.snapshot());
  const original = new Map(storage.values);
  const pair = createGameBoySession(dual, guide, await checkpoints.restore("Previous checkpoint"), dual, "cgb");
  assert.deepEqual(pair.snapshot(), dmg.snapshot());
  const preview = connect(pair.machine.cartridge, "checkpoint")!;
  assert.ok(preview.detached);
  preview.flush();
  assert.deepEqual(storage.values, original);
  const restored = createGameBoySession(dual, guide, await checkpoints.restore("Color"));
  assert.deepEqual(restored.snapshot(), color.snapshot());
  const fresh = createGameBoySession(dual, guide);
  connect(fresh.machine.cartridge);
  assert.equal(fresh.machine.cartridge.batteryBytes()[0x11], 77);

  bytes[0x143] = 0xc0;
  await (await library.prepare(file(bytes))).remember(1);
  const only = (await library.restore(1)).file!.image;
  assert.equal(only.compatibility, "color-only");
  assert.equal(createGameBoySession(only, guide).model, "cgb");
  assert.throws(() => createGameBoySession(dual, guide, undefined, only), /link cable/);
  assert.throws(() => createGameBoySession(only, guide, undefined, undefined, "dmg"), /requires a Game Boy Color/);
  assert.equal(storage.getItem(key), previous);
});

test("a failed migration retains the old cartridge for a later retry", async () => {
  const { store } = libraryStorage();
  const storage = memoryStorage();
  const old = gameBoyFiles(() => storage);
  const { stored, media } = await old.prepare(file(bankedImage(1)));
  old.remember(stored);
  const full = gameBoyLibrary({ ...store, async update() { throw new Error("Quota exceeded"); } }, () => storage);
  const restored = await full.restore(1);
  assert.match(restored.warning!, /retained/);
  assert.equal(restored.file?.image.sha256, media.image.sha256);
  assert.equal((await old.restore())?.image.sha256, media.image.sha256);
  assert.equal((await gameBoyLibrary(store, () => storage).restore(1)).file?.image.sha256, media.image.sha256);
  assert.equal(await old.restore(), undefined);
});

test("migration never erases a newer selection made by a tab still running the old laboratory", async () => {
  const { store } = libraryStorage();
  const storage = memoryStorage();
  const old = gameBoyFiles(() => storage);
  const first = await old.prepare(file(bankedImage(1)));
  const replacement = await old.prepare(file(bankedImage(2)));
  old.remember(first.stored);
  const library = gameBoyLibrary({
    ...store,
    async update(edit, rom) {
      await store.update(edit, rom);
      old.remember(replacement.stored);
    },
  }, () => storage);
  assert.equal((await library.restore(1)).file?.image.sha256, first.media.image.sha256);
  assert.equal(old.current(), replacement.stored);
});

test("recheck the header and digest on insertion and reject disappeared or damaged library entries", async () => {
  const { store, images } = libraryStorage();
  const storage = memoryStorage();
  const library = gameBoyLibrary(store, () => storage);
  const a = bankedImage(1), b = bankedImage(2);
  const selected = sha256(a), other = sha256(b);
  await (await library.prepare(file(a))).remember(1);
  await (await library.prepare(file(b))).remember(2);
  const pending = await library.prepare(other);
  images.get(other)![0x100] = 0xff;
  await assert.rejects(library.prepare(other), /changed/);
  await assert.rejects(library.restore(2), /changed/);
  images.get(other)![0x149] = 0xff;
  await assert.rejects(library.prepare(other), /header/);
  await library.remove(other);
  await assert.rejects(pending.remember(1), /no longer/);
  await assert.rejects(library.prepare(other), /Missing/);
  assert.equal((await library.restore(1)).file?.image.sha256, selected);
});
