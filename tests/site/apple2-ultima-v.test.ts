import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { romImages } from "../../src/machines/generated/6502/apple2.js";
import { Apple2DiskSet } from "../../site/interactive/apple2-disk-set.js";
import { ultima5WriteBuffer } from "../../site/interactive/apple2-disk-buffers.js";
import { softwareDiskLocation } from "../../site/interactive/apple2-software-walkthrough.js";
import { createApple2DiskTrace } from "../../site/interactive/apple2-disk-trace.js";
import { prodosCatalogue, prodosFileLocation } from "../../site/interactive/prodos-catalogue.js";
import { readApple2Disk, readApple2Rom, type Apple2Media } from "../../site/interactive/apple2-media.js";
import { apple2WalkthroughInput, createApple2Session } from "../../site/interactive/apple2-session.js";
import { encodeApple2SavedState, prepareApple2SavedState } from "../../site/interactive/apple2-saved-state.js";
import { apple2HiresFrame } from "../../site/interactive/apple2-screen.js";
import { createSpeakerSamples } from "../../site/interactive/speaker-samples.js";
import { file, record, runSoftwareStep, softwareTour, type SoftwareGuide } from "./apple2-software-session.js";

const media: Apple2Media = record("src/machines/6502/apple2.md");
const guide: SoftwareGuide & {
  disks: Record<string, string>; initialized: string; saved: string;
  apple2js: {
    display: Record<string, string>; clocks: number; edges: number[]; samples: number; pcm: string;
    party: string; loaded: string; saved: string;
  };
} = record("docs/software/ultima-v-apple2.md");
const reference = guide.apple2js;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const romPath = process.env.APPLE2_ROM, directory = process.env.APPLE2_ULTIMA_V;

test("Ultima V walks south in Iolo’s hut, resumes a Disk II write and cold-boots the saved party", {
  skip: !romPath || !directory ? "Set APPLE2_ROM and APPLE2_ULTIMA_V to the guide’s local media" : false,
}, async () => {
  assert.ok(romPath && directory);
  const rom = await readApple2Rom(file(romPath), romImages.firmware, media);
  const bootstrap = rom.bootstrap;
  assert.ok(bootstrap);
  const load = (name: string, mode: "writable-copy" | "read-only") => {
    const bytes = new Uint8Array(readFileSync(join(directory, name)));
    assert.equal(hash(bytes), guide.disks[name], name);
    return readApple2Disk(file(name, bytes), media.disk, mode);
  };
  const program = await load("Program.dsk", "read-only"), dwelling = await load("Dwelling.dsk", "read-only");
  const underworld = await load("Underworld.dsk", "writable-copy"), britannia = await load("Britannia.dsk", "writable-copy");
  const boot = softwareTour(guide, "ultima5-boot"), hut = softwareTour(guide, "ultima5-hut");
  const save = softwareTour(guide, "ultima5-save");
  const fresh = () => createApple2Session(rom.image, { bootstrap, image: program.disk });
  let session = fresh();
  const bytes = (address: number, length: number) => Uint8Array.from({ length }, (_, i) => session.machine.ram.read(address + i));

  function display(name: string) {
    const { video, ram } = session.machine;
    const screen = Uint8Array.from({ length: 192 * 40 }, (_, i) => {
      const y = Math.floor(i / 40);
      if (i % 40 === 0) assert.ok(video.visibleHiresRow(y));
      return ram.read(video.hiresAddress(y, i % 40));
    });
    assert.equal(hash(screen), reference.display[name], name);
  }
  function title() {
    runSoftwareStep(session, boot, boot.steps[0]!);
    runSoftwareStep(session, boot, boot.steps[1]!);
    display("menu");
  }
  function key(value: string, count: number, stop?: number) {
    session.send(apple2WalkthroughInput(value));
    for (let i = 0; i < count; i++) {
      const result = session.step();
      if (result.outcome !== "executed") assert.fail(value);
      if (result.after.pc === stop) return;
    }
    assert.equal(stop, undefined, `Missed prompt after ${value}`);
  }

  // The archival disk already has a party. Use the game's character creation
  // and its own writes to both volumes to make a repeatable starting disk.
  title();
  key("ArrowDown", 120_000); key("\n", 3_500_000);
  for (const letter of "DROM") key(letter, 50_000);
  key("\n", 150_000); key("M", 6_000_000, 0x6955);
  for (const answer of " AAAAAAA") key(answer, 1_000_000, 0x6955);
  key(" ", 1_000_000, 0x664d);
  const resetSectors: number[][] = [];
  const stop = underworld.disk.observeWrites(w => resetSectors.push([w.track, w.sector]));
  session.swapDisk(underworld.disk); key("Escape", 4_000_000, 0x6765);
  stop();
  assert.deepEqual(resetSectors, [[3, 7], [3, 6]]);
  assert.equal(hash(underworld.disk.exportImage()), guide.disks[underworld.name]);
  session.swapDisk(britannia.disk); key("Escape", 4_000_000, 0x6821);
  const initialized = britannia.disk.exportImage();
  assert.equal(hash(initialized), guide.initialized);

  const files = createApple2DiskTrace();
  const party = { name: "/BRITANNIA/PRTY.DATA", offset: 3, enabled: true };
  files.setPoints([{ ...party, direction: "read" }, { ...party, direction: "write" }]);
  function traceStep(tour: typeof hut, index: number) {
    const hits: number[][] = [];
    runSoftwareStep({ ...session, step() {
      const step = session.step();
      const hit = files.observe(session.machine, step);
      if (hit) {
        assert.ok(hit.index !== undefined);
        hits.push([step.before.pc, step.after.pc, hit.index, hit.byte, hit.address!, hit.value]);
      }
      return step;
    } }, tour, tour.steps[index]!);
    return hits;
  }
  function journey(disk: typeof britannia, y: number) {
    session = fresh();
    title();
    runSoftwareStep(session, boot, boot.steps[2]!);
    session.swapDisk(disk.disk);
    files.connect(session.machine);
    const trace = files.rwts;
    assert.deepEqual(traceStep(hut, 0), [[0xd3c9, 0xd3da, 55, 3, 0xd603, y]]);
    const location = (name: string, offset: number) => softwareDiskLocation(session.machine, "/BRITANNIA/" + name, offset);
    assert.deepEqual(location("PRTY.DATA", 3), { block: 28, sector: 55, image: 0x3703, byte: 3 });
    assert.equal(location("PRTY.DATA", 48), undefined);
    assert.equal(location("TLIST", 0x60)?.image, 0x4d60);
    const captured = (sector: number) => trace.reads.find(read => read.track * 16 + read.sector === sector)!;
    assert.equal(captured(55).buffer, 0xd600);
    assert.deepEqual(captured(55).bytes.slice(0, 4), [15, y, 15, y]);
    assert.equal(captured(53).buffer, 0x1000);
    assert.deepEqual(captured(53).bytes, [...bytes(0x1000, 256)]);
    if (y === 15) assert.equal(captured(0x4d).bytes[0], 0x1c);
    session.swapDisk(dwelling.disk);
    files.connect(session.machine);
    assert.deepEqual(trace.reads, []);
    assert.equal(location("PRTY.DATA", 3), undefined);
    assert.deepEqual(traceStep(hut, 1), []);
    assert.deepEqual([...bytes(0, 4)], [15, y, 15, y]);
    assert.deepEqual(bytes(0xbc00, 4), bytes(0, 4));
    assert.equal(String.fromCharCode(...bytes(0x1000, 4).map(byte => byte & 0x7f)), "DROM");
  }
  journey(britannia, 15);
  const loaded = britannia.disk.exportImage();
  assert.equal(hash(loaded), reference.loaded);
  const expected = initialized.slice();
  for (const offset of [0x4d00, 0x4d20, 0x4d40, 0x4d60]) expected[offset] = 0;
  assert.deepEqual(loaded, expected);
  display("hut");
  assert.equal(bytes(0x3937, 1)[0], 0x20);
  assert.equal(bytes(0x3a37, 1)[0], 0x0c);

  const { clock, speaker } = session.machine;
  assert.ok(clock.hertz);
  assert.equal(speaker.level(), false);
  const start = clock.ticks, edges: number[] = [];
  const audio = createSpeakerSamples(clock.hertz, 48_000, 0, 0);
  for (const step of hut.steps.slice(2)) {
    runSoftwareStep(session, hut, step, pc => {
      assert.equal(pc, 0xf504);
      edges.push(clock.ticks - start);
      audio.advance(clock.ticks - start, Number(speaker.level()));
    });
    if (step.after) {
      assert.deepEqual([...bytes(0, 4)], [15, 16, 15, 16]);
      assert.deepEqual([...bytes(0xbc00, 4)], [15, 15, 15, 15]);
      display("move");
    }
  }
  assert.equal(clock.ticks - start, reference.clocks);
  assert.deepEqual(edges, reference.edges);
  audio.advance(reference.clocks, Number(speaker.level()));
  const samples = audio.take(), pcm = Buffer.alloc(samples.length * 4);
  samples.forEach((value, i) => pcm.writeFloatLE(value, i * 4));
  assert.equal(samples.length, reference.samples);
  assert.equal(hash(pcm), reference.pcm);
  display("south");
  assert.equal(bytes(0x3937, 1)[0], 0x0c);
  assert.equal(apple2HiresFrame(session.machine.ram, session.machine.video, true)[86]![107], 1);

  const set = new Apple2DiskSet();
  set.add([program, britannia, dwelling]);
  const runSave = (index: number) => runSoftwareStep(session, save, save.steps[index]!);
  runSave(0); runSave(1);
  session.swapDisk(britannia.disk);
  files.connect(session.machine);
  runSave(2);
  const pending = session.machine.disk.snapshot();
  assert.ok(pending.writable && pending.motor && pending.q7);
  assert.equal(pending.shifted?.length, 94);
  assert.equal(session.machine.ram.read(0x46), 0x84);
  assert.equal(hash(session.machine.disk.exportImage()), reference.loaded);
  const checkpoint = await encodeApple2SavedState({
    machine: "apple2-plus", name: "Britannia in progress", savedAt: new Date().toISOString(),
    diskName: britannia.name, diskSet: set.snapshot(britannia.disk), flash: false, state: session.snapshot(),
  });
  function finish() {
    const writes: number[][] = [], disk = session.machine.disk;
    const buffers: (number | undefined)[] = [];
    const detach = disk.inspectMedium()!.observeWrites(w => {
      writes.push([w.track, w.sector]);
      buffers.push(ultima5WriteBuffer(session.machine, w));
    });
    assert.equal(disk.exportImage()[0x3703], 15);
    assert.deepEqual(traceStep(save, 3), [[0xd8b1, 0xd8b4, 55, 3, 3, 16]]);
    assert.deepEqual(writes, [[3, 7], [3, 6]]);
    assert.deepEqual(disk.exportImage().slice(0x3700, 0x3704), bytes(0, 4));
    assert.equal(hash(disk.exportImage().slice(0x3700, 0x3730)), reference.party);
    runSave(4);
    detach();
    assert.deepEqual(writes.slice(2), [[4, 0], [4, 14], [4, 11], [4, 10], [3, 5], [3, 4], [3, 1], [3, 15]]);
    assert.deepEqual(buffers, [0, 0x100, 0xe00, 0xf00, 0xe00, 0xf00, 0x1000, 0x1100, 0x1200, 0x1300]);
    assert.equal(disk.inspect().motor, false);
    return disk.exportImage();
  }
  const uninterrupted = finish(), end = session.snapshot();
  const restored = await prepareApple2SavedState(JSON.parse(JSON.stringify(checkpoint)), rom.image, media);
  session = restored.session;
  files.connect(session.machine, true);
  assert.deepEqual(session.machine.disk.snapshot(), pending);
  const exported = finish();
  assert.deepEqual(session.snapshot(), end);
  assert.deepEqual(exported, uninterrupted);
  assert.equal(hash(exported), guide.saved);
  const volume = prodosCatalogue(exported)!;
  assert.equal(volume.path, "/BRITANNIA");
  assert.equal(volume.files.length, 20);
  const roster = volume.files.find(file => file.path === "/BRITANNIA/ROSTER")!;
  assert.deepEqual(roster.blocks.map(item => item.block), [30, 29, 31]);
  const fromDisk = Uint8Array.from({ length: roster.size }, (_, i) => exported[prodosFileLocation(roster, i)!.image]!);
  assert.deepEqual(fromDisk, bytes(0x1000, 1024));
  // Apple2js differs only at the guest's scratch byte outside the 48-byte file.
  assert.equal(exported[0x3746], 0x84);
  const comparison = exported.slice();
  comparison[0x3746] = 0x56;
  assert.equal(hash(comparison), reference.saved);
  runSave(5);
  session.swapDisk(restored.diskSet.entries.find(entry => entry.name === dwelling.name)!.disk);
  runSave(6);

  const saved = await readApple2Disk(file("South.dsk", new Uint8Array(exported)), media.disk, "read-only");
  journey(saved, 16);
  display("reload");
  key("ArrowUp", 150_000, 0x826f);
  assert.deepEqual([...bytes(0, 4)], [15, 15, 15, 15]);
  display("north");
});
