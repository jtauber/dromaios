import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { romImages } from "../../../../src/machines/generated/8088/pc-xt-ega-fixed.js";
import { RomImage } from "../../../../src/machines/rom-image.js";
import { renderEgaGraphicsFrame } from "../../../../src/machines/8088/pc-xt/video.js";
import { matchesXtDosObservation, type XtDosObservation } from "../../../../site/interactive/xt-dos-observation.js";
import { fat12Locate, inspectFat12Partition, readFat12File } from "../../../../site/interactive/fat12.js";
import { matchesXtEvent } from "../../../../site/interactive/xt-event-stops.js";
import { createXtEgaFixedSession } from "../../../../site/interactive/xt-session.js";
import { xtSoftwareSteps } from "../../../helpers/xt-software-guide.js";
import { runToFileByte, runToSectors } from "./rom-file-stop.js";
import { runInput, scanCodes } from "./rom-console.js";

const { XT_BIOS_ROM, XT_BASIC_ROM, XT_EGA_ROM, XT_FIXED_ROM, XT_ULTIMA_IV_DISK } = process.env;
const tour = xtSoftwareSteps<XtDosObservation>("docs/software/ultima-iv-xt.md", "ultima-iv-xt");
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const digest = async (bytes: Uint8Array) => sha256(bytes);
const party = 0x24cc4, partySize = 502, sector = 0xa7400;
type Board = ReturnType<typeof createXtEgaFixedSession>["machine"];

function roster(board: Board, address = party) {
  return Buffer.from(Array.from({ length: partySize }, (_, i) => board.ram.read(address + i)));
}

// PCjs plane indices are comparable only after checking the attribute controller's palette.
function graphics(board: Board, x = 0, y = 0, width = 320, height = 200) {
  const { pixels } = renderEgaGraphicsFrame(board.ega);
  assert.equal(board.ram.read(0x449), 0x0d);
  assert.equal(board.ega.rgbiOutput, true);
  for (let i = 0; i < 16; i++) assert.equal(board.ega.colour(i), i < 8 ? i : 48 + i);
  return sha256(pixels.filter((_, i) => i % 320 >= x && i % 320 < x + width
    && i >= y * 320 && i < (y + height) * 320).map(pins => pins & 15));
}

function reach(board: Board, index: number, input = "") {
  const { execution, expect, event, boundaryLimit } = tour[index]!;
  const [cs, ip] = execution.split(":").map(word => parseInt(word, 16));
  let transfer: number | undefined;
  const { boundaries } = runInput(board, scanCodes(input), {
    limit: boundaryLimit ?? 10_000_000,
    onFixedDiskByte(dma) {
      if (event && matchesXtEvent(event, { kind: "dma", ...dma })) transfer = dma.address;
    },
    until: (_, { after }) => event ? transfer !== undefined
      : after.cs === cs && after.ip === ip && matchesXtDosObservation(expect, board, after),
  });
  return { boundaries, transfer };
}

// Replay the recorded keystrokes in emulated instruction boundaries, independent of host speed.
function advance(board: Board, count: number, key = "") {
  runInput(board, scanCodes(key), { limit: count, until: n => n === count });
}

function title(board: Board) {
  const mode = reach(board, 0);
  advance(board, 32_000_000 - mode.boundaries);
  advance(board, 2_075_000, " ");
  assert.equal(graphics(board, 56, 0, 208, 96), "a379d93dd74c34c885c35b096764833c6e51d078920779be04a2a252700a31b0");
}

function createMage(board: Board) {
  advance(board, 425_000, "i");
  for (const key of "dromaios\nm") advance(board, 75_000, key);
  advance(board, 2_650_000);
  // Space repeats while the illustrated pages decompress. The portal is a full-frame PCjs comparison.
  function advancePages(taps: number) {
    for (let i = 0; i < taps; i++) advance(board, 75_000, " ");
    advance(board, 3_500_000);
  }
  advancePages(11);
  assert.equal(graphics(board), "975e84524d5010b0915ec116a8aa7b3b5c16e1e6a5fea4f58519e33bfda616df");
  advancePages(8);
  // A advances the story and chooses the first answer to each of the seven dilemmas.
  for (let page = 1; page <= 35; page++) {
    let read = false, polls = 0;
    runInput(board, scanCodes("a"), { limit: 5_000_000, until: (_, { before, after }) => {
      if (before.pc === 0xfd2d) read = true;
      return read && (page === 35 ? after.pc === 0x37a0 && before.ax >>> 8 === 0x4c
        : before.pc === 0xfc48 && ++polls === 4);
    } });
  }
  const load = reach(board, 2);
  advance(board, 5_480_000 - load.boundaries);
  const bytes = roster(board);
  assert.equal(bytes.toString("ascii", 28, 36), "dromaios");
  assert.deepEqual([...bytes.subarray(468, 474)], [231, 136, 0, 0, 1, 0]);
}

// Stop at the next input prompt, skipping polls that explicitly drain typeahead.
function play(board: Board, commands: string) {
  const arrows: Record<string, number> = { N: 0x48, S: 0x50, W: 0x4b, E: 0x4d };
  for (const key of commands) {
    const make = arrows[key];
    let read = false;
    runInput(board, make ? [make, make | 128] : scanCodes(key), { limit: 4_000_000, until: (_, { before, after }) => {
      if (before.pc === 0xe2b1) read = true;
      if (!read || after.pc !== 0xe284) return false;
      const stack = after.ss * 16 + after.sp;
      const caller = board.ram.read(stack) | board.ram.read(stack + 1) << 8;
      return caller === 0x16fc || caller === 0x170b;
    } });
  }
}

function atPrompt(board: Board, index: number) {
  const { execution, expect } = tour[index]!;
  const cpu = board.cpu.snapshot();
  assert.equal(cpu.cs, 0x0cab);
  assert.equal(cpu.ip, parseInt(execution.slice(5), 16));
  assert.ok(matchesXtDosObservation(expect, board));
}

function recruit(board: Board) {
  play(board, "N".repeat(6) + "W".repeat(6) + "SSW");
  assert.deepEqual([...roster(board).subarray(468, 470)], [96, 102]);
  play(board, "W".repeat(12) + "SSWWSSWWS");
  assert.deepEqual([...roster(board).subarray(468, 470)], [82, 106]);
  atPrompt(board, 3);
  play(board, "e" + "E".repeat(18) + "S".repeat(9) + "E".repeat(7) + "SSSSSE");
  const before = roster(board);
  assert.equal(before.readUInt16LE(500), 6);
  assert.deepEqual([...before.subarray(468, 470)], [27, 29]);
  assert.equal(before.toString("ascii", 67, 71), "Iolo");
  play(board, "tEjoin");
  reach(board, 4, "\n");
  assert.equal(roster(board).readUInt16LE(472), 2);
  reach(board, 8);
  assert.equal(graphics(board, 192, 0, 128, 72), "a157c8b3d408d0ea742112d8f2c7bf280e4c819656fdc257da0a1a2a3ed23f24");
  play(board, "WNNNNN" + "W".repeat(7) + "N".repeat(9) + "W".repeat(20));
  assert.equal(roster(board).readUInt16LE(500), 0);
}

function fight(board: Board) {
  play(board, "E".repeat(12) + "NNNEEEENEEEEE" + " ".repeat(6));
  atPrompt(board, 5);
  assert.equal(graphics(board, 192, 0, 128, 72), "e7699bea0b421bfc11f8e9344383c8145417139af3ecfe3deb0e7518ef2ba6e7");
  // The mage moves first, then Iolo. A lowercase a asks for an attack direction.
  function rounds(mage: string, bard: string, count = 1) {
    play(board, (mage + bard).repeat(count));
  }
  rounds("E", "S");
  rounds("E", "aE");
  rounds("aE", "S");
  rounds("aE", "E");
  rounds("aE", "aE", 2);
  rounds("aN", "aE", 2);
  rounds("aE", "aE", 3);
  rounds("aS", "aE", 3);
  rounds("aN", "N", 2);
  rounds("aN", "aE");
  rounds(" ", " ", 10);
  atPrompt(board, 8);
  // PCjs also drew “Victory!” here in the message column, three rows higher after three more passes.
  assert.equal(graphics(board, 192, 176, 128, 8), "866ab9c5550e8e82358ea79a3c99c300cc9ed21f1e7e12c4a6a66feb4d29e111");
  const bytes = roster(board);
  assert.deepEqual([...bytes.subarray(468, 474)], [101, 102, 0, 0, 2, 0]);
  assert.deepEqual([4, 8, 12, 47, 51].map(i => bytes.readUInt16LE(i)), [178, 86, 132, 300, 240]);
}

test("Ultima IV: recruit Iolo, win the bridge fight and recover a half-written DOS save on a cold XT", {
  skip: !(XT_BIOS_ROM && XT_BASIC_ROM && XT_EGA_ROM && XT_FIXED_ROM && XT_ULTIMA_IV_DISK)
    && "Set the four XT ROMs and XT_ULTIMA_IV_DISK.",
}, async () => {
  const bindings = {
    bios: await RomImage.verify(readFileSync(XT_BIOS_ROM!), romImages.bios, digest),
    basic: await RomImage.verify(readFileSync(XT_BASIC_ROM!), romImages.basic, digest),
    option: await RomImage.verify(readFileSync(XT_EGA_ROM!), romImages.option, digest),
    adapter: await RomImage.verify(readFileSync(XT_FIXED_ROM!), romImages.adapter, digest),
  };
  function boot(bytes: Uint8Array) {
    const lab = createXtEgaFixedSession();
    for (const slot of ["bios", "basic", "option", "adapter"] as const) lab.install(slot, bindings[slot]);
    lab.setFixedDisk({ name: "ULTIMA-IV.IMG", bytes });
    lab.powerOn();
    return lab;
  }
  const original = readFileSync(XT_ULTIMA_IV_DISK!);
  assert.equal(sha256(original), "642c915c5820b4a5deb1da471435d9cfd1c4a8132da1151ae9b949c25b651e90");
  const lab = boot(original);
  title(lab.machine);
  createMage(lab.machine);
  recruit(lab.machine);
  fight(lab.machine);
  reach(lab.machine, 6, "q");
  const partyBytes = roster(lab.machine);
  const count = { kind: "file", path: "C:\\ULTIMA4\\PARTY.SAV", offset: 0x1d8, direction: "write" } as const;
  const write = runToFileByte(lab.machine, { ...count, phase: "dos" });
  assert.equal(write.programAddress, party + count.offset);
  assert.equal(write.call?.result?.ax, partySize);
  const { transfer } = reach(lab.machine, 7);
  assert.ok(transfer !== undefined);
  assert.deepEqual(roster(lab.machine, transfer - 255), partyBytes);
  const { controller } = lab.machine.io.fixedDiskState();
  assert.equal(controller.sector * 512, sector);
  assert.equal(controller.position, 256);
  const checkpoint = lab.snapshot();
  const finish = () => {
    const flush = runToFileByte(lab.machine, { ...count, phase: "dma" });
    assert.equal(flush.imageOffset, sector + count.offset);
    assert.equal(flush.dmaAddress, transfer - 255 + count.offset);
    assert.equal(lab.machine.ram.read(flush.dmaAddress), 2);
    reach(lab.machine, 8);
    return lab.machine.io.exportFixedDisk()!;
  };
  const first = finish();
  const completed = lab.machine.snapshot();
  lab.restore(checkpoint);
  const [partyOnly, dated, monsters, both] = runToSectors(lab.machine, 1338, 2359, 1250, 2358);
  assert.deepEqual(partyOnly!.subarray(sector, sector + partySize), partyBytes);
  assert.deepEqual(partyOnly!.subarray(0x9c400, 0x9c500), dated!.subarray(0x9c400, 0x9c500));
  assert.notDeepEqual(dated!.subarray(0x9c400, 0x9c500), monsters!.subarray(0x9c400, 0x9c500));
  assert.deepEqual(monsters!.subarray(0x9c400, 0x9c500), both!.subarray(0x9c400, 0x9c500));
  assert.equal(Buffer.compare(both!, first), 0);
  lab.restore(checkpoint);
  const exported = finish();
  assert.deepEqual(lab.machine.snapshot(), completed);
  assert.deepEqual(exported, first);
  const image = Buffer.from(exported);
  const entry = 0x126e80;
  assert.equal(image.toString("ascii", entry, entry + 11), "PARTY   SAV");
  assert.equal(image.readUInt32LE(entry + 28), partySize);
  assert.equal((66 + 8 * (image.readUInt16LE(entry + 26) - 2)) * 512, sector);
  assert.deepEqual(image.subarray(sector, sector + partySize), partyBytes);
  const volume = inspectFat12Partition(image, 1), half = fat12Locate(volume, sector + 255)!;
  assert.equal(half.entry.path, "\\ULTIMA4\\PARTY.SAV");
  assert.equal(half.fileOffset, 255);
  assert.deepEqual(Buffer.from(readFat12File(image, volume, half.entry)), partyBytes);
  assert.equal(sha256(partyBytes), "3c101ea75aff92ac6a60e9a1f7f0a7a70cb6ddf8918d4612e8a8a0313e6d3242");
  for (const disk of [partyOnly!, exported]) {
    const fresh = boot(disk).machine;
    title(fresh);
    reach(fresh, 1);
    reach(fresh, 2, "j");
    assert.deepEqual(roster(fresh), partyBytes);
    reach(fresh, 8);
    assert.deepEqual(roster(fresh).subarray(4, 86), partyBytes.subarray(4, 86));
  }
});
