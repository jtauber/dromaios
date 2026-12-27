import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { create8088PcXt, romImages } from "../../../../src/machines/generated/8088/pc-xt.js";
import { RomImage } from "../../../../src/machines/rom-image.js";
import { xtDisketteSize, type XtDisketteTransfer } from "../../../../src/machines/8088/pc-xt/io.js";
import { renderXtGraphicsFrame, renderXtTextFrame } from "../../../../src/machines/8088/pc-xt/video.js";
import { runInput, scanCodes, screen } from "./rom-console.js";

type Machine = ReturnType<typeof create8088PcXt>;
const { XT_BIOS_ROM, XT_BASIC_ROM, XT_CGA_ROM, XT_HOBBIT_DISK } = process.env;
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

// PCjs's active CGA bytes expanded to 320 × 200 RGBI indices. See the XT acceptance notes.
const monitor = "9108309e2f5beeb83b2bb492d9de1503011f0d5826c006bf1627d8ca164b8c5f";
const hall = "2881a4b6cee465328ab5b6a3077a0dad84af0050ce32cdac3256978ce634240f";
const hills = "4f5be4bd2b3d69b1f739162e9e93eae62438f135253812bf48c6ed3da2df196f";

function picture(machine: Machine, expected: string) {
  assert.equal(sha256(renderXtGraphicsFrame(machine).pixels), expected);
}

function text(machine: Machine) {
  assert.equal(machine.cga.columns(), 40);
  assert.ok(renderXtTextFrame(machine).pixels.some(Boolean));
  return screen(machine).join(" ").replace(/\s+/g, " ").trim();
}

// After setup the adventure polls the keyboard itself. Wait for the BIOS queue
// to drain and for the delay loop between polls, not just the final key release.
function play(machine: Machine, keys: string, onDiskByte?: (byte: XtDisketteTransfer) => void) {
  let polls = 0;
  runInput(machine, scanCodes(keys), { limit: 6_000_000, onDiskByte, until: (_, record) =>
    record.after.pc === 0xeadd && machine.ram.read(0x41a) === machine.ram.read(0x41c) && ++polls === 256 });
}

function describe(machine: Machine) {
  play(machine, " ");
  if (text(machine).includes("MORE")) play(machine, " ");
  const description = text(machine);
  assert.match(description, />$/);
  return description;
}

function positionOne(machine: Machine, command: "save" | "load") {
  play(machine, command + "\n");
  assert.match(text(machine), /ENTER DISK POSITION \[1-20\]:$/);
  play(machine, "1\n");
  assert.match(text(machine), /PUT SAVE DISK IN A: - PRESS RETURN$/);
}

test("The Hobbit boots on CGA, formats a save disk and restores the hills on a fresh XT", {
  skip: !(XT_BIOS_ROM && XT_BASIC_ROM && XT_CGA_ROM && XT_HOBBIT_DISK)
    && "Set XT_BIOS_ROM, XT_BASIC_ROM, XT_CGA_ROM and XT_HOBBIT_DISK to the audited images.",
}, async () => {
  const digest = async (bytes: Uint8Array) => sha256(bytes);
  const firmware = {
    bios: await RomImage.verify(readFileSync(XT_BIOS_ROM!), romImages.bios, digest),
    basic: await RomImage.verify(readFileSync(XT_BASIC_ROM!), romImages.basic, digest),
    font: await RomImage.verify(readFileSync(XT_CGA_ROM!), romImages.font, digest),
  };
  const game = readFileSync(XT_HOBBIT_DISK!);
  assert.equal(sha256(game), "917db7ff46463345d83d7f06228681c62d728e1d6b993c4d6ffaa3512d1c8288");

  function boot() {
    const machine = create8088PcXt(firmware);
    machine.io.setDiskette(game);
    machine.reset();
    runInput(machine, [], { limit: 28_000_000 });
    picture(machine, monitor);
    for (const key of "c 4") runInput(machine, scanCodes(key), { limit: 6_000_000 });
    play(machine, "y");
    picture(machine, hall);
    assert.match(describe(machine), /round green door.*wooden chest.*gives the curious map to you/);
    return machine;
  }

  const original = boot();
  play(original, "inventory\n");
  assert.match(text(original), /You are carrying\. a curious map\./);
  play(original, "open chest\n");
  assert.match(text(original), /You open the wooden chest\./);
  play(original, "east\n");
  picture(original, hills);
  assert.match(describe(original), /dreary hills.*east north northeast.*takes the curious map/);

  positionOne(original, "save");
  original.io.setDiskette(new Uint8Array(xtDisketteSize), { writable: true });
  const checkpoints: string[] = [];
  // Position 1 has a directory sector on side 1, then nine and three
  // payload sectors on side 0. Check the actual DMA stream against the export.
  const ranges = [[9, 1], [0, 9], [18, 3]] as const;
  const offsets = ranges.flatMap(([sector, count]) => Array.from({ length: count * 512 }, (_, i) => sector * 512 + i));
  const written: number[] = [];
  let idBytes = 0;
  play(original, "\n", byte => {
    if (byte.direction !== "memory-to-disk") return;
    if (byte.formatId) {
      idBytes++;
      if (idBytes === 18) checkpoints.push(JSON.stringify(original.snapshot())); // Halfway through the fifth ID.
    } else {
      assert.equal(byte.offset, offsets[written.length]);
      written.push(byte.value);
      if (written.length === 512 + 2304) checkpoints.push(JSON.stringify(original.snapshot()));
    }
  });
  assert.equal(idBytes, 3 * 9 * 4);
  assert.equal(checkpoints.length, 2);
  assert.match(text(original), /PRESS RETURN >$/);
  const saved = original.io.exportDiskette();
  assert.deepEqual(offsets.map(offset => saved[offset]), written);
  for (const checkpoint of checkpoints) {
    const resumed = create8088PcXt(firmware, JSON.parse(checkpoint));
    assert.ok(resumed.io.disketteWritable);
    play(resumed, "");
    assert.deepEqual(resumed.io.exportDiskette(), saved);
    assert.deepEqual(resumed.snapshot(), original.snapshot());
  }

  const fresh = boot();
  positionOne(fresh, "load");
  fresh.io.setDiskette(saved);
  let read = 0;
  play(fresh, "\n", byte => {
    assert.equal(byte.direction, "disk-to-memory");
    assert.equal(byte.offset, offsets[read]);
    assert.equal(byte.value, written[read++]);
  });
  assert.equal(read, written.length);
  assert.match(text(fresh), /PRESS RETURN >$/);
  fresh.io.setDiskette(game);
  play(fresh, "look\n");
  picture(fresh, hills);
  assert.match(describe(fresh), /dreary hills.*Gandalf is carrying a curious map/);
  play(fresh, "inventory\n");
  assert.match(text(fresh), /You are carrying\. Nothing\./);
});
