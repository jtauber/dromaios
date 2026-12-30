import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { romImages } from "../../src/machines/generated/6502/apple2.js";
import { readApple2Rom, readApple2Disk } from "../../site/interactive/apple2-media.js";
import type { Apple2Media } from "../../site/interactive/apple2-media.js";
import { createApple2Session, apple2Input } from "../../site/interactive/apple2-session.js";
import { apple2HiresPixel, watchApple2HiresPixel } from "../../site/interactive/apple2-screen-inspection.js";
import { softwareCheckpointMatches, type SoftwareCheckpoint, type SoftwareBytes } from "../../site/interactive/apple2-software-walkthrough.js";
import { families } from "../../src/components/cpus/semantics/generated/6502.js";
import { instructionCatalogue6502 } from "../../site/6502-instruction-catalogue.js";
import { apple2HiresFrame } from "../../site/interactive/apple2-screen.js";
import { encodeApple2SavedState, prepareApple2SavedState } from "../../site/interactive/apple2-saved-state.js";
import { dos33BinaryHeader, dos33Catalogue, dos33FileLayout, dos33FileSectors } from "../../site/interactive/dos33-catalogue.js";
import { apple2FileAt } from "../../site/interactive/apple2-file-stops.js";
import { createDos33ReadTrace } from "../../site/interactive/dos33-reads.js";
import { createApple2DiskTrace } from "../../site/interactive/apple2-disk-trace.js";
import { watchBload } from "../helpers/apple2-bload.js";
import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";

interface Identity { readonly bytes: number; readonly sha256: string }
interface Scene {
  readonly name: string; readonly command: string; readonly room: number;
  readonly turn: number; readonly picture: number; readonly text: string; readonly dotsSha256: string;
}
function record(path: string): unknown {
  const fences = [...readFileSync(path, "utf8").matchAll(/^```json\n([\s\S]*?)^```$/gm)];
  assert.equal(fences.length, 1, `${path} must own one acceptance record`);
  return JSON.parse(fences[0]![1]!);
}
const media = record("src/machines/6502/apple2.md") as Apple2Media;
const guide = record("docs/software/mystery-house.md") as {
  stops: Record<string, SoftwareBytes>;
  walkthroughs: readonly { id: string; steps: readonly (Omit<SoftwareCheckpoint, "address" | "bytes" | "after"> & {
    stop: string; after: NonNullable<SoftwareCheckpoint["after"]>;
  })[] }[];
  disk: Identity; title: Identity & { dotsSha256: string }; adventure: Identity; scenes: readonly Scene[];
  savedGame: Identity & { address: number; track: number; sectors: readonly number[] }; continuation: Scene;
};
function checkpoints(id: string) {
  const tour = guide.walkthroughs.find(tour => tour.id === id)!;
  return tour.steps.map(step => {
    const { address, bytes } = guide.stops[step.stop.slice("stops.".length)]!;
    return { ...step, address: address.toString(16), bytes };
  });
}
type Observer = (record: Cpu6502StepRecord) => void;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function file(path: string) {
  const bytes = new Uint8Array(readFileSync(path));
  return { name: path, size: bytes.length, async arrayBuffer() { return bytes.buffer; } };
}

const romPath = process.env.APPLE2_ROM, diskPath = process.env.APPLE2_MYSTERY_HOUSE_DISK;
test("Mystery House opens, replays a checkpoint, and restores a game from an exported disk", {
  skip: !romPath || !diskPath ? "Set APPLE2_ROM and APPLE2_MYSTERY_HOUSE_DISK to the guide's local media" : false,
}, async t => {
  assert.ok(romPath); assert.ok(diskPath);
  const selected = file(diskPath);
  assert.equal(selected.size, guide.disk.bytes);
  assert.equal(hash(new Uint8Array(await selected.arrayBuffer())), guide.disk.sha256);
  const rom = await readApple2Rom(file(romPath), romImages.firmware, media);
  assert.ok(rom.bootstrap, "Boot needs the 20 KiB container's slot-6 firmware");
  const disk = await readApple2Disk(selected, media.disk, "writable-copy");
  let session = createApple2Session(rom.image, { bootstrap: rom.bootstrap, image: disk.disk });
  const instructions = instructionCatalogue6502(Object.values(families).flat());
  const [requestBlock, copyEdge, cacheHit] = checkpoints("mystery-house-block1");
  assert.ok(requestBlock && copyEdge && cacheHit);
  async function checkpoint(name: string): Promise<void> {
    const directory = process.env.APPLE2_MYSTERY_HOUSE_CHECKPOINTS;
    if (!directory) return;
    mkdirSync(directory, { recursive: true });
    const saved = await encodeApple2SavedState({ machine: "apple2-plus", name,
      savedAt: new Date().toISOString(), diskName: "mystery-house.dsk", flash: false, state: session.snapshot() });
    writeFileSync(join(directory, `${name}.json`), JSON.stringify(saved));
  }
  const bytes = (address: number, length: number) => Uint8Array.from({ length }, (_, i) => session.machine.ram.read(address + i));

  // Independent address equations, not the video device's address/character helpers.
  function text(): string {
    return Array.from({ length: 24 }, (_, y) => Array.from(bytes(0x400 + y % 8 * 128 + Math.floor(y / 8) * 40, 40), b => {
      const code = b & 63; return String.fromCharCode(code < 32 ? code + 64 : code);
    }).join("").trimEnd()).join("\n");
  }
  function checkPicture(expected: string): void {
    assert.deepEqual(session.machine.video.snapshot(), { text: false, mixed: true, page2: false, hires: true });
    const dots = Uint8Array.from({ length: 160 * 280 }, (_, i) => {
      const y = Math.floor(i / 280), x = i % 280;
      const address = 0x2000 + y % 8 * 0x400 + Math.floor(y / 8) % 8 * 0x80 + Math.floor(y / 64) * 40 + Math.floor(x / 7);
      return (session.machine.ram.read(address) >> (x % 7)) & 1;
    });
    assert.equal(hash(dots), expected, "Visible dots must match the independently executed game");
    const displayed = apple2HiresFrame(session.machine.ram, session.machine.video, true);
    assert.deepEqual(displayed.slice(0, 160).flat(), [...dots]);
    assert.ok(displayed.slice(160).every(row => row === undefined), "Mixed mode leaves four rows for text");
  }
  function runUntil(done: (pc: number) => boolean, limit: number, observe?: Observer): void {
    for (let i = 0; i < limit; i++) {
      const step = session.step();
      assert.equal(step.outcome, "executed");
      observe?.(step);
      if (done(step.after.pc)) return;
    }
    assert.fail(`No stop after ${limit} instructions at $${session.machine.cpu.snapshot().pc.toString(16)}:\n${text()}`);
  }
  function waitForInput(limit = 10_000_000, observe?: Observer): void {
    let polls = 0;
    runUntil(pc => {
      // Stop just before KEYIN2 reads the keyboard, after the final queued key
      // has returned through ROM/DOS and the next input wait has begun.
      if (pc === 0xfd21 && !session.pendingInput && !session.machine.keyboard.snapshot().strobe) polls++;
      return polls === 10;
    }, limit, observe);
  }
  function checkScene(scene: Scene): void {
    assert.equal(session.machine.ram.read(0x852), scene.room);
    assert.equal(session.machine.ram.read(0x853) | session.machine.ram.read(0x854) << 8, scene.turn);
    assert.equal(session.machine.ram.read(0x839), scene.picture);
    assert.ok(text().includes(scene.text), scene.text);
    assert.match(text(), /ENTER COMMAND\?\s*$/);
    checkPicture(scene.dotsSha256);
  }
  const command = (scene: Scene) => { session.send(apple2Input(scene.command)); waitForInput(); checkScene(scene); };

  function bootToTitle(): void {
    waitForInput(80_000_000);
    assert.ok(session.machine.video.snapshot().text);
    assert.match(text(), /DOMAIN IN 1987/);
    assert.match(text(), /PLAYED IT\./);
    session.send(apple2Input(" "));
    runUntil(pc => pc === 0x0ffd, 1_000_000);
    assert.equal(hash(bytes(0x0ffd, guide.title.bytes)), guide.title.sha256);
    waitForInput();
    assert.match(text(), /ENTER G FOR GAME OR I FOR INSTRUCTIONS/);
    checkPicture(guide.title.dotsSha256);
  }
  function enterGame(observe?: Observer): void {
    session.send(apple2Input(guide.scenes[0]!.command));
    runUntil(pc => pc === 0x0800, 80_000_000);
    assert.equal(hash(bytes(0x0800, guide.adventure.bytes)), guide.adventure.sha256);
    waitForInput(20_000_000, observe);
    checkScene(guide.scenes[0]!);
  }
  await t.test("cold boot reaches the notice, then executes the loaded title program", bootToTitle);
  await checkpoint("title");
  await t.test("cold-start DOS supplies the BLOCK1 doorway bytes from track 34 sector 0 to the game buffer", async () => {
    const image = [...disk.disk.exportImage()], block = dos33Catalogue(image).files.find(f => f.name === "BLOCK1");
    assert.ok(block && block.type === "B");
    const layout = dos33FileLayout(image, block), data = layout.sectors.filter(s => s.fileSector !== undefined);
    assert.deepEqual(data.map(s => s.index), [34 * 16, 16 * 16 + 15, 16 * 16 + 14, 16 * 16 + 13]);
    const first = data[0]!.index, sector = image.slice(first * 256, (first + 1) * 256);
    const header = dos33BinaryHeader(image, first);
    assert.deepEqual(header, { address: 0x4400, length: 874 });
    const selected = layout.locate(0x72)!;
    assert.deepEqual([selected.sector.index, selected.byte, selected.hole], [34 * 16, 0x72, false]);
    assert.equal(selected.sector.index * 256 + selected.byte, 0x22072);
    assert.equal(layout.locate(0x100)?.sector.index, 16 * 16 + 15);
    assert.equal(layout.locate(0x36e), undefined);
    const point = apple2FileAt(image, selected.sector.index, selected.byte)!;
    assert.equal(point.offset - layout.header, 0x6e);
    assert.deepEqual(sector.slice(0x72, 0x76), [220, 43, 220, 113]);

    const files = createApple2DiskTrace(), transfer = { track: 34, sector: 0, buffer: 0x9853 };
    files.connect(session.machine);
    files.setPoints([{ name: point.name, offset: point.offset, direction: "read", enabled: true }]);
    const load = watchBload(session, { name: "BLOCK1", offset: 0x72, index: first, value: 0xdc, header: 0x4400,
      base: 0x7d00, buffer: 0x98c5, sourcePc: 0xbee8, pc: 0xbeea }, files);
    const trace = files.rwts, hits: number[][] = [];
    let midway: ReturnType<typeof session.snapshot> | undefined;
    const milestones: string[] = [], copied: number[][] = [];
    enterGame(step => {
      const hit = load.observe(step);
      if (hit?.point.direction === "read") {
        assert.ok(hit.index !== undefined);
        hits.push([step.before.pc, step.after.pc, hit.index, hit.address!, hit.value]);
      }
      if (step.before.pc === 0xb8dc && !midway && milestones.at(-1) === "request"
          && session.machine.ram.read(0xb7ec) === 34 && session.machine.ram.read(0xb7ed) === 0) midway = session.snapshot();
      if (step.after.pc === requestBlock.after.pc && softwareCheckpointMatches(session.machine, requestBlock, step, instructions)) {
        assert.equal(String.fromCharCode(...bytes(0x7333, 22).map(b => b & 0x7f)), "\x04BLOAD BLOCK1 ,A$7D00\r");
        milestones.push("request");
      }
      if (step.after.pc === 0xb093 && trace.matches(transfer)) {
        assert.deepEqual(trace.reads.at(-1)!.bytes, sector); // All 256 bytes at the successful RWTS return.
        assert.deepEqual([...bytes(0x98c5, 4)], [220, 43, 220, 113]);
        assert.deepEqual([...bytes(0x7d6e, 4)], [0, 0, 0, 0]);
        milestones.push("sector");
      }
      const pc = step.before.pc;
      if ((pc === 0xbee8 || pc === 0xbeea) && milestones.at(-1) === "sector") {
        for (const a of step.accesses) {
          const source = a.kind === "read" && a.address >= 0x98c5 && a.address <= 0x98c8;
          const destination = a.kind === "write" && a.address >= 0x7d6e && a.address <= 0x7d71;
          if (source || destination) copied.push([pc, a.address, a.value]);
        }
      }
      if (step.after.pc === copyEdge.after.pc && softwareCheckpointMatches(session.machine, copyEdge, step, instructions)) {
        milestones.push("copy");
      }
    });
    assert.deepEqual(milestones, ["request", "sector", "copy"]);
    assert.deepEqual(hits, [[0xb7be, 0xb093, first, 0x98c5, 0xdc]]);
    const payload = data.flatMap(s => image.slice(s.index * 256, (s.index + 1) * 256)).slice(4, 4 + header.length);
    await load.replay(rom.image, media, Uint8Array.from(payload));
    assert.deepEqual(files.bload.snapshot()!.runs.map(r => [r.pc, r.address, r.length]), [
      [0xbeea, 0x7d00, 252], [0xb8d4, 0x7dfc, 256], [0xb8d4, 0x7efc, 256], [0xbf4e, 0x7ffc, 110],
    ]);
    assert.ok(midway);
    const replay = createApple2Session(rom.image);
    replay.restore(midway);
    files.connect(replay.machine, true);
    for (let i = 0; i < 100_000 && !files.hit; i++) files.observe(replay.machine, replay.step());
    const hit = files.hit;
    assert.ok(hit);
    assert.deepEqual([hit.record.before.pc, hit.record.after.pc, hit.index, hit.address, hit.value], hits[0]);
    assert.deepEqual(copied, [220, 43, 220, 113].flatMap((b, i) => [[0xbee8, 0x98c5 + i, b], [0xbeea, 0x7d6e + i, b]]));
    assert.deepEqual([...bytes(0x7d00, header.length)], payload);
  });
  await checkpoint("yard");
  await t.test("a serialized yard checkpoint replays GO STAIRS with identical hardware and input state", async () => {
    const saved = await encodeApple2SavedState({ machine: "apple2-plus", name: "Mystery House — yard",
      savedAt: "2026-11-07T00:00:00Z", diskName: "mystery-house.dsk", flash: false, state: session.snapshot() });
    command(guide.scenes[1]!);
    const porch = session.snapshot();
    session = (await prepareApple2SavedState(JSON.parse(JSON.stringify(saved)), rom.image, media)).session;
    assert.equal(session.machine.disk.inspect().writable, true);
    checkScene(guide.scenes[0]!);
    command(guide.scenes[1]!);
    assert.deepEqual(session.snapshot(), porch);
  });
  await checkpoint("porch");
  await t.test("one OPEN DOOR from the restored porch selects picture 2, reads its endpoints, and lights the doorway", async () => {
    const closed = await encodeApple2SavedState({ machine: "apple2-plus", name: "Closed porch",
      savedAt: "2026-11-28T00:00:00Z", diskName: "mystery-house.dsk", flash: false, state: session.snapshot() });
    command(guide.scenes[2]!);
    const open = session.snapshot();
    session = (await prepareApple2SavedState(closed, rom.image, media)).session;
    const { ram, video } = session.machine, x = 220, y = 64;
    const dot = apple2HiresPixel(ram, video, x, y, false)!;
    assert.deepEqual(dot.selected, { x, bit: 3, address: 0x2047, byte: 0 });
    assert.equal(dot.rgb, 0);
    const changed = watchApple2HiresPixel(ram, video, x, y, false);
    assert.deepEqual([...bytes(0x5306, 3)], [1, 0x4e, 0]); // Picture 2's directory entry.
    assert.deepEqual([...bytes(0x7d6e, 4)], [220, 43, 220, 113]);
    assert.equal(ram.read(0x839), 1);
    assert.deepEqual([...bytes(0x8a1, 4)], [2, 0, 1, 0]); // Last-used turn and block number in slot 0.
    const diskTrace = createDos33ReadTrace();
    let controllerAccesses = 0;
    const observeDisk: Observer = step => {
      diskTrace.observe(session.machine, step);
      for (const a of step.accesses) if (a.address >= 0xc0e0 && a.address <= 0xc0ef) controllerAccesses++;
    };
    const hits: number[] = [], reads: number[][] = [], lit: number[] = [];
    session.send(apple2Input(guide.scenes[2]!.command));
    const [select, edge, light] = checkpoints("mystery-house-door");
    assert.ok(select && edge && light);
    for (const stop of [select, cacheHit, edge, light]) {
      let reached = false;
      runUntil(() => reached, stop.limit, step => {
        observeDisk(step);
        const pc = step.before.pc;
        if (pc === 0x7a08 || pc === 0x7a43) {
          for (const a of step.accesses) if (a.kind === "read" && a.address >= 0x7d6e && a.address <= 0x7d71) {
            reads.push([pc, a.address, a.value]);
          }
        }
        if (changed()) lit.push(pc);
        reached = step.after.pc === stop.after.pc && softwareCheckpointMatches(session.machine, stop, step, instructions);
        if (reached) hits.push(pc);
      });
    }
    assert.deepEqual(hits, [0x7907, 0x727d, 0x7a43, 0x6bc6]);
    assert.deepEqual(reads, [[0x7a08, 0x7d6e, 220], [0x7a43, 0x7d6f, 43],
      [0x7a08, 0x7d70, 220], [0x7a43, 0x7d71, 113]]);
    assert.deepEqual(lit, [0x6bc6]); assert.equal(ram.read(0x2047), 8);
    assert.equal(apple2HiresPixel(ram, video, x, y, false)!.rgb, 0xff44fd);
    assert.equal(apple2HiresPixel(ram, video, x, y, true)!.rgb, 0x00c800);
    waitForInput(10_000_000, observeDisk); checkScene(guide.scenes[2]!);
    assert.deepEqual([...bytes(0x8a1, 4)], [3, 0, 1, 0]);
    assert.deepEqual(diskTrace.reads, []);
    assert.equal(controllerAccesses, 0, "OPEN DOOR must reach its next command prompt without touching the Disk II controller");
    assert.deepEqual(session.snapshot(), open);
  });
  for (const scene of guide.scenes.slice(3)) await t.test(scene.name, () => command(scene));

  await t.test("SAVE GAME writes every byte to disk; a cold RESTORE GAME returns to the hall and allows EAST", async () => {
    assert.equal(hash(session.machine.disk.exportImage()), guide.disk.sha256, "Opening play must not change the disk");
    const { address, bytes: length, track, sectors } = guide.savedGame;
    session.send(apple2Input("SAVE GAME\n"));
    runUntil(pc => pc === 0x66b2, 1_000_000); // Game action, before it issues BSAVE.
    const saved = bytes(address, length);
    assert.equal(hash(saved), guide.savedGame.sha256, "All saved bytes match the independent game runner");
    const sourceReads: number[][] = [], writes: number[][] = [];
    const detach = session.machine.disk.inspectMedium()!.observeWrites(w => writes.push([w.track, w.sector]));
    try {
      runUntil(pc => pc === 0x66d4, 40_000_000, step => {
        if (step.before.pc !== 0xaccf) return; // DOS reads the next BSAVE payload byte.
        for (const a of step.accesses) if (a.kind === "read") sourceReads.push([a.address, a.value]);
      });
    } finally { detach(); }
    assert.deepEqual(sourceReads.filter(([at]) => at! >= address && at! < address + length),
      Array.from(saved, (value, i) => [address + i, value]));
    assert.deepEqual(writes, [...sectors.map(sector => [track, sector]), [17, 12]]);
    waitForInput();
    const hall = { ...guide.scenes[3]!, turn: 5 };
    checkScene(hall);

    const exported = session.machine.disk.exportImage(), image = [...exported];
    const entry = dos33Catalogue(image).files.find(f => f.name === "SAVED GAME");
    assert.ok(entry);
    assert.deepEqual(entry, { name: "SAVED GAME", type: "B", locked: false, count: 10, entry: 0x11c51 });
    const listed = dos33FileSectors(image, entry);
    assert.deepEqual(listed.map(s => s.index), [17 * 16 + 12, track * 16 + 14, ...sectors.map(s => track * 16 + s)]);
    const contents = Uint8Array.from(listed.filter(s => s.fileSector !== undefined)
      .flatMap(s => image.slice(s.index * 256, (s.index + 1) * 256)));
    assert.deepEqual([...contents.slice(0, 4)], [0x30, 0x08, 0xcf, 0x08]);
    assert.deepEqual(contents.slice(4, 4 + length), saved);
    // No bytes outside this binary file change, including its last sector's unused tail.
    const original = new Uint8Array(await selected.arrayBuffer());
    const expectedDisk = original.slice();
    for (const [i, sector] of sectors.entries()) {
      const start = (track * 16 + sector) * 256;
      const first = i === 0 ? 4 : 0, end = Math.min(256, 4 + length - i * 256);
      expectedDisk.set(contents.slice(i * 256 + first, i * 256 + end), start + first);
    }
    assert.deepEqual(exported, expectedDisk);
    assert.equal(hash(original), guide.disk.sha256, "The caller's original disk stays intact");

    const download = { name: "mystery-house-saved.dsk", size: exported.length,
      async arrayBuffer() { return new Uint8Array(exported).buffer; } };
    const mounted = await readApple2Disk(download, media.disk, "read-only");
    session = createApple2Session(rom.image, { bootstrap: rom.bootstrap!, image: mounted.disk });
    bootToTitle(); enterGame(); // Actual cold boot, with no restored hardware or injected RAM.
    const trace = createDos33ReadTrace(), restoredBytes: number[][] = [];
    session.send(apple2Input("RESTORE GAME\n"));
    runUntil(pc => pc === 0x66ff, 25_000_000, step => {
      trace.observe(session.machine, step);
      // This disk's load path copies the two partial sectors, but decodes the
      // seven full sectors directly into their destination RAM through RWTS.
      const pc = step.before.pc;
      if (pc !== 0xbeea && pc !== 0xb8d4 && pc !== 0xbf4e) return;
      for (const a of step.accesses) if (a.kind === "write" && a.address >= address && a.address < address + length) {
        restoredBytes.push([a.address, a.value, pc]);
      }
    });
    assert.deepEqual(bytes(address, length), saved, "BLOAD returns every saved byte before the game updates its workspace");
    assert.deepEqual(restoredBytes, Array.from(saved, (value, i) =>
      [address + i, value, i < 252 ? 0xbeea : i < 252 + 7 * 256 ? 0xb8d4 : 0xbf4e]));
    const search = [[17, 0, 0xb3bb], ...[15, 14, 13, 12].map(s => [17, s, 0xb4bb]), [track, 14, 0x9953]];
    assert.deepEqual(trace.reads.map(r => [r.track, r.sector, r.buffer]), [...search, ...search,
      ...sectors.map((sector, i) => [track, sector, i === 0 || i === 8 ? 0x9853 : address + i * 256 - 4])]);
    for (const read of trace.reads) {
      const at = (read.track * 16 + read.sector) * 256;
      assert.deepEqual(read.bytes, image.slice(at, at + 256));
    }
    waitForInput(); checkScene(hall);
    command(guide.continuation);
    assert.equal(session.machine.disk.inspect().writable, false);
    assert.deepEqual(session.machine.disk.exportImage(), exported, "Restoring and moving do not write to the exported disk");
  });
});
