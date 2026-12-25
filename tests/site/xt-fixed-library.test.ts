import assert from "node:assert/strict";
import { test } from "node:test";
import { diskLibrary, type DiskCatalogue, type DiskStore } from "../../site/interactive/disk-library.js";
import { createXtDisks, xtImageDrive, xtImageSize } from "../../site/interactive/xt-disks.js";
import { Cpu8088 } from "../../src/components/cpus/generated/8088-cpu.js";
import { createXtIoTrace } from "../../site/interactive/xt-io-trace.js";
import { createXtSession, createXtEgaSession, createXtFixedSession, stepXtSessionCpu, xtSessions } from "../../site/interactive/xt-session.js";
import { decodeStoredXtCheckpoint, encodeStoredXtCheckpoint } from "../../site/interactive/xt-checkpoint-storage.js";
import { matchesXtEvent, xtEventCondition } from "../../site/interactive/xt-event-stops.js";

function memoryStore(): DiskStore {
  let index: DiskCatalogue = { disks: new Map(), slots: new Map() };
  const images = new Map<string, Uint8Array>();
  return {
    async catalogue() { return structuredClone(index); },
    async read(id) { return images.get(id)?.slice(); },
    async update(edit, ...changes) {
      const next = structuredClone(index);
      edit(next);
      for (const { id, bytes } of changes) {
        if (bytes) images.set(id, bytes.slice());
        else images.delete(id);
      }
      index = next;
    },
  };
}

test("XT library shares disks across profiles and keeps drive assignments and write permissions separate", async () => {
  const store = memoryStore();
  const cga = createXtDisks(createXtSession(), store);
  const ega = createXtDisks(createXtEgaSession(), store);
  const image = new Uint8Array(xtImageSize.A);
  await cga.insert("A", "Same.img", image, true);
  image[0] = 37;
  await ega.insert("A", "Same.img", image, false);
  assert.throws(() => xtImageDrive(1234), /360 KiB/);
  const fixed = createXtDisks(createXtFixedSession(), store);
  await fixed.load();
  assert.equal(fixed.name("A"), null);
  const [first, second] = [...(await fixed.library.catalogue()).disks.values()];
  assert.notEqual(first!.id, second!.id);
  await fixed.mount(second!, true);
  const reboot = createXtSession();
  await createXtDisks(reboot, store).load();
  assert.equal(reboot.machine.io.disketteWritable, true);
  assert.equal(reboot.machine.io.exportDiskette()[0], 0);
  assert.equal(ega.mounted("A")!.writable, false);
  assert.equal(fixed.bytes("A")[0], 37);
  await fixed.eject("A");
  await assert.rejects(fixed.library.remove(second!.id), /EGA/);
  await ega.eject("A");
  await fixed.library.rename(second!.id, "Other.img");
  assert.equal((await fixed.library.catalogue()).disks.get(second!.id)?.name, "Other.img");
  await fixed.library.remove(second!.id);
  assert.equal((await fixed.library.catalogue()).disks.size, 1);
});

test("XT library rejects stale writes and failed checkpoint restores leave both live drives alone", async () => {
  const store = memoryStore(), library = diskLibrary(store);
  const session = createXtFixedSession(), disks = createXtDisks(session, store);
  const blank = session.snapshot();
  await disks.insert("A", "A.img", new Uint8Array(xtImageSize.A), true);
  await disks.insert("C", "C.img", new Uint8Array(xtImageSize.C), true);
  const before = session.machine, index = await store.catalogue();
  const update = store.update;
  store.update = async () => { throw new Error("Quota exceeded"); };
  await assert.rejects(disks.restore(blank), /Quota/);
  assert.equal(session.machine, before);
  assert.deepEqual(await store.catalogue(), index);
  store.update = update;
  const disk = disks.mounted("A")!.disk;
  const image = disks.bytes("A"); image[0] = 42;
  await library.save(disk, image);
  await assert.rejects(library.save(disk, disks.bytes("A")), /another tab/);
  assert.equal((await library.read(disk))[0], 42);
  await disks.restore(blank);
  assert.equal((await store.catalogue()).slots.size, 0);
  assert.equal(disks.name("A"), null);
  assert.equal(disks.name("C"), null);
});

test("Display and disk options are independent, with separate drive slots and switch settings", async () => {
  const store = memoryStore();
  for (const [name, create] of Object.entries(xtSessions)) {
    const session = create();
    const { machine } = session;
    const ega = name.startsWith("ega"), fixed = name.endsWith("fixed");
    assert.equal("option" in machine, ega);
    assert.equal("adapter" in machine, fixed);
    assert.equal(machine.io.snapshot().equipmentSwitches, ega ? 0x0d : 0x2d);
    machine.io.setEquipmentSwitches(0x96);
    session.restore(session.snapshot());
    assert.equal(session.machine.io.snapshot().equipmentSwitches, 0x96);
    session.powerOn();
    assert.equal(session.machine.io.snapshot().equipmentSwitches, ega ? 0x0d : 0x2d);
    const disks = createXtDisks(session, store);
    await disks.load();
    assert.equal(disks.name("A"), null);
    await disks.insert("A", name + ".img", new Uint8Array(xtImageSize.A), false);
    if (fixed) {
      assert.equal(disks.name("C"), null);
      await disks.insert("C", name + "-C.img", new Uint8Array(xtImageSize.C), true);
    }
  }
  assert.equal((await store.catalogue()).slots.size, 6);
});

type FixedSession = ReturnType<typeof xtSessions.fixed | typeof xtSessions["ega-fixed"]>;

function startDma3({ ports, io }: FixedSession["machine"], command: 0x0a | 0x0f) {
  for (const [port, value] of [[12, 0], [11, 0x4b], [6, 0], [6, 0x20], [7, 255], [7, 1],
    [0x322, 0], [0x323, 3]] as const) ports.writePort(port, value);
  for (const byte of [command, 0, command === 0x0a ? 1 : 0, 0, 1, 5]) ports.writePort(0x320, byte);
  io.advanceOscillatorTicks(14_319);
  ports.writePort(10, 3);
}

for (const profile of ["fixed", "ega-fixed"] as const) {
  test(`XT ${profile} checkpoint resumes DMA3 halfway through a sector and preserves the later disk on rewind`, async () => {
    const create = xtSessions[profile];
    const store = memoryStore(), session = create(), disks = createXtDisks(session, store);
    const image = new Uint8Array(xtImageSize.C); image[image.length - 1] = 0x7f;
    await disks.insert("C", "DOS.img", image, true);
    await disks.insert("A", "Transfer.img", new Uint8Array(xtImageSize.A), true);
    session.powerOn();
    const { ram, io } = session.machine;
    // DMA3 from 0000:2000 into cylinder 0, head 0, sector 1 (zero based).
    const payload = Uint8Array.from({ length: 512 }, (_, i) => (i ^ 0xab) & 255);
    payload.forEach((value, i) => ram.write(0x2000 + i, value));
    startDma3(session.machine, 0x0a);

    session.machine.cpu = new Cpu8088(session.machine.memory, { ...session.machine.cpu.snapshot(), halted: true });
    function transfer(board: typeof session, media: typeof disks) {
      const trace = createXtIoTrace();
      trace.recording = true;
      for (let i = 0; i < 256; i++) {
        const record = stepXtSessionCpu(board.machine, board.keyboard);
        assert.equal(record.outcome, "halted");
        trace.observe(record, board.machine.io.clock.ticks);
        const { dma } = record;
        assert.equal(dma?.channel, 3);
        assert.equal(dma.bufferOnly, false);
        if (!i) {
          const event = { kind: "dma" as const, ...dma };
          assert.ok(matchesXtEvent(xtEventCondition(event), event));
          assert.ok(!matchesXtEvent({ kind: "dma" }, event));
        }
        media.observe(dma);
      }
      assert.equal(trace.captured, 256);
    }
    const preview = io.forNextBoundary();
    assert.equal(preview.serviceDma(session.machine.memory)?.channel, 3);
    assert.equal(io.fixedDiskState().dreq, true);
    transfer(session, disks);
    assert.equal(disks.pending, false);
    const saved = await encodeStoredXtCheckpoint(session.snapshot());
    await assert.rejects(decodeStoredXtCheckpoint(saved, profile === "fixed" ? "cga" : "ega"), /different machine/);
    await assert.rejects(decodeStoredXtCheckpoint(saved, profile === "fixed" ? "ega-fixed" : "fixed"), /different machine/);
    const state = await decodeStoredXtCheckpoint(saved, profile);
    const restored = create(), media = createXtDisks(restored, store);
    await media.load();
    await media.restore(state);
    assert.equal(restored.machine.io.disketteWritable, true);
    assert.equal(restored.machine.io.fixedDiskState().dreq, true);
    assert.equal((await store.catalogue()).disks.size, 2);
    assert.equal(media.bytes("C")[512], 0);
    transfer(restored, media);
    assert.ok(media.pending);
    await media.flush();
    assert.ok(!media.pending);
    const latest = media.mounted("C")!.disk;
    const reboot = createXtDisks(create(), store);
    await reboot.load();
    assert.deepEqual(reboot.bytes("C").slice(512, 1024), payload);
    assert.equal(reboot.bytes("C").at(-1), 0x7f);
    await reboot.restore(state);
    assert.notEqual(reboot.mounted("C")!.disk.id, latest.id);
    assert.equal((await store.catalogue()).disks.size, 3);
    assert.deepEqual(reboot.bytes("C"), image);
    assert.deepEqual((await media.library.read(latest)).slice(512, 1024), payload);
  });
}

test("XT library saves floppy writes and ignores the fixed adapter’s sector-buffer self-test", async () => {
  const store = memoryStore(), session = createXtFixedSession(), disks = createXtDisks(session, store);
  await disks.insert("A", "A.img", new Uint8Array(xtImageSize.A), true);
  await disks.insert("C", "C.img", new Uint8Array(xtImageSize.C), true);
  const { io, ram, memory } = session.machine;
  // Write Sector Buffer uses DMA3 but does not touch the platter.
  startDma3(session.machine, 0x0f);
  for (let i = 0; i < 512; i++) {
    const dma = io.serviceDma(memory);
    assert.equal(dma?.channel, 3);
    assert.ok(dma.bufferOnly);
    disks.observe(dma);
  }
  assert.ok(!disks.pending);

  // Early terminal count on channel 2 pads the rest of the sector with zeros.
  ram.write(0x3000, 0x71);
  io.write(0xf2, 0x1c); io.advanceOscillatorTicks(29324); io.write(0xf5, 8); io.read(0xf5); io.read(0xf5);
  for (const [port, value] of [[4, 0], [4, 0x30], [5, 0], [5, 0], [0x0b, 0x4a], [10, 2]] as const) io.write(port, value);
  for (const byte of [0xc5, 0, 0, 0, 2, 2, 9, 0x2a, 0xff]) io.write(0xf5, byte);
  io.advanceOscillatorTicks(470);
  const dma = io.serviceDma(memory);
  assert.equal(dma?.channel, 2);
  disks.observe(dma);
  assert.ok(disks.pending);
  await disks.flush();
  const next = createXtDisks(createXtFixedSession(), store);
  await next.load();
  assert.equal(next.bytes("A")[512], 0x71);
  assert.equal(next.mounted("C")!.disk.revision, 1);
});
