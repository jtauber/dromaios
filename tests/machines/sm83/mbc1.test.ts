import assert from "node:assert/strict";
import { test } from "node:test";
import { createSm83GameBoy } from "../../../src/machines/generated/sm83/game-boy.js";
import { stepGameBoy } from "../../../src/machines/sm83/runtime.js";
import { bankedImage, verifyCartridge } from "./cartridge.js";

test("the socket rejects incompatible controllers, impossible wiring and truncated or oversized images", async () => {
  await assert.rejects(verifyCartridge(new Uint8Array(0x10000)), /32768 bytes/);
  await assert.rejects(verifyCartridge(bankedImage(3).slice(0, 0x8000)), /262144 bytes/);
  for (const [rom, ram, type] of [[0, 1, 0], [1, 0, 0], [1, 2, 1], [1, 0, 2], [3, 0, 3], [4, 4, 3], [5, 3, 3]] as const) {
    await assert.rejects(verifyCartridge(bankedImage(rom, ram, type)), /header/);
  }
  await assert.rejects(verifyCartridge(bankedImage(1, 2, 0x20)), /Unsupported/);
  const bytes = bankedImage(1);
  bytes[0x143] = 0xc0;
  await assert.rejects(verifyCartridge(bytes), /Color/);
  bytes[0x143] = 0x80;
  const cartridge = await verifyCartridge(bytes);
  assert.equal(cartridge.controller, "MBC1");
  assert.equal(cartridge.battery, false);
});

test("MBC1 translates a zero primary register before dropping disconnected address lines", async () => {
  const bytes = bankedImage(3);
  const ready = verifyCartridge(bytes);
  bytes.fill(0x44);
  const { memory, cartridge } = createSm83GameBoy({ cartridge: await ready });
  assert.equal(memory.read(0x4000), 1);
  memory.write(0x2000, 0xf0);
  assert.equal(memory.read(0x4000), 0);
  memory.write(0x3fff, 0xe0);
  assert.equal(memory.read(0x7fff), 1);
  memory.write(0x4000, 3);
  memory.write(0x6000, 1);
  assert.equal(memory.read(0), 0);
  assert.equal(memory.read(0x4000), 1);
  memory.write(0, 0x0a);
  assert.equal(memory.read(0xa000), 0xff);
  assert.throws(() => cartridge.batteryBytes(), /no battery/);
});

test("advanced mode moves the instruction under the PC and preserves the upper ROM window", async () => {
  const bytes = bankedImage(6);
  // LD A,2 · LD ($2000),A · LD A,1 · LD ($4000),A · LD ($6000),A
  bytes.set([0x3e, 2, 0xea, 0, 0x20, 0x3e, 1, 0xea, 0, 0x40, 0xea, 0, 0x60], 0x100);
  bytes.set([0x3e, 0x5a], 0x8010d);
  const cartridge = await verifyCartridge(bytes);
  const machine = createSm83GameBoy({ cartridge });
  for (let i = 0; i < 4; i++) stepGameBoy(machine);
  const { memory } = machine;
  assert.deepEqual([memory.read(0), memory.read(0x4000)], [0, 0x22]);
  stepGameBoy(machine);
  assert.deepEqual([memory.read(0), memory.read(0x4000)], [0x20, 0x22]);
  assert.equal(stepGameBoy(machine).after.a, 0x5a);
  memory.write(0x5fff, 0xff);
  memory.write(0x2000, 0);
  const saved = machine.snapshot();
  memory.write(0x7fff, 2);
  assert.deepEqual([memory.read(0), memory.read(0x4000)], [0, 0x61]);
  const restored = createSm83GameBoy({ cartridge }, saved);
  assert.deepEqual([restored.memory.read(0), restored.memory.read(0x4000)], [0x60, 0x61]);
});

test("four RAM banks, the gate and the physical RAM survive checkpoint restoration independently", async () => {
  const cartridge = await verifyCartridge(bankedImage(4, 3));
  const machine = createSm83GameBoy({ cartridge });
  const { memory } = machine;
  memory.write(0x6000, 1);
  memory.write(0x1fff, 0xfa);
  for (let bank = 0; bank < 4; bank++) {
    memory.write(0x4000, bank);
    memory.write(0xbfff, 0x40 + bank);
  }
  memory.write(0x6000, 0);
  assert.equal(memory.read(0xbfff), 0x40);
  memory.write(0x6000, 1);
  memory.write(0, 0x0b);
  memory.write(0xbfff, 0xff);
  assert.equal(memory.read(0xbfff), 0xff);
  assert.equal(machine.cartridge.inspect(0xbfff), 0x43);
  const state = machine.snapshot();
  const copy = createSm83GameBoy({ cartridge }, state);
  assert.equal(copy.memory.read(0xbfff), 0xff);
  copy.memory.write(0, 0x0a);
  assert.equal(copy.memory.read(0xbfff), 0x43);
  for (let bank = 0; bank < 4; bank++) {
    copy.memory.write(0x4000, bank);
    assert.equal(copy.memory.read(0xbfff), 0x40 + bank);
  }
  const bytes = copy.cartridge.batteryBytes();
  bytes.fill(0);
  assert.equal(copy.memory.read(0xbfff), 0x43);
  assert.equal(createSm83GameBoy({ cartridge }).cartridge.inspect(0xbfff), 0);
  assert.throws(() => copy.cartridge.loadBattery(new Uint8Array(0x2000)), /RAM size/);
  const broken = structuredClone(state);
  Object.assign(broken.cartridge.controller!, { bank1: 32 });
  assert.throws(() => createSm83GameBoy({ cartridge }, broken), /Invalid mbc1/);
  assert.throws(() => createSm83GameBoy({ cartridge }, { ...state, cartridge: { ...state.cartridge, ram: [] } }), /hardware/);
});

test("DMA samples the selected ROM and RAM banks while CPU mapper writes are blocked", async () => {
  const bytes = bankedImage(2, 3);
  bytes[0x100] = 0x76; // HALT
  const machine = createSm83GameBoy({ cartridge: await verifyCartridge(bytes) });
  const { memory, objects } = machine;
  stepGameBoy(machine);
  memory.write(0, 0x0a);
  memory.write(0x2000, 5);
  memory.write(0x4000, 3);
  memory.write(0x6000, 1);
  memory.write(0xa000, 0xa5);
  function transfer(page: number) {
    memory.write(0xff46, page);
    stepGameBoy(machine);
    stepGameBoy(machine);
    assert.ok(machine.chip.copying());
    memory.write(0x2000, 1);
    memory.write(0x4000, 0);
    memory.write(0xa000, 0);
    assert.equal(memory.read(0xa000), 0xff);
    for (let i = 0; i < 160; i++) stepGameBoy(machine);
    return objects.read(0);
  }
  assert.equal(transfer(0x40), 5);
  assert.equal(transfer(0xa0), 0xa5);
  memory.write(0, 0);
  assert.equal(transfer(0xa0), 0xff);
});
