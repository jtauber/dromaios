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
