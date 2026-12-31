import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { prepareWindowsDisk } from "../../../../scripts/make-xt-windows.js";
import { create8088PcXtEgaFixed as create, romImages } from "../../../../src/machines/generated/8088/pc-xt-ega-fixed.js";
import { RomImage } from "../../../../src/machines/rom-image.js";
import { renderEgaGraphicsFrame } from "../../../../src/machines/8088/pc-xt/video.js";
import { matchesXtDosObservation, type XtDosObservation } from "../../../../site/interactive/xt-dos-observation.js";
import { fat12Locate, inspectFat12Partition, readFat12File } from "../../../../site/interactive/fat12.js";
import { matchesXtEvent } from "../../../../site/interactive/xt-event-stops.js";
import { sendXtMouse } from "../../../../site/interactive/xt-serial.js";
import { XtKeyboard } from "../../../../site/interactive/xt-keyboard.js";
import { stepXtSessionCpu } from "../../../../site/interactive/xt-session.js";
import { xtSoftwareSteps } from "../../../helpers/xt-software-guide.js";
import { runToFileByte, runToSectors } from "./rom-file-stop.js";
import { runInput, scanCodes, screen } from "./rom-console.js";

type Board = ReturnType<typeof create>;
const { XT_BIOS_ROM, XT_BASIC_ROM, XT_EGA_ROM, XT_FIXED_ROM, XT_FIXED_DISK, XT_CTMOUSE, XT_WINDOWS } = process.env;
const digest = async (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

function install(board: Board) {
  function prompt(keys: number[], expected: RegExp, limit = 2_000_000) {
    runInput(board, keys, { limit, until: count =>
      count % 8192 === 0 && expected.test(screen(board).filter(Boolean).join("\n")) });
    // Finish drawing the prompt and let Setup flush typeahead.
    runInput(board, [], { limit: 380_000, until: count => count === 380_000 });
  }
  const enter = scanCodes("\n");
  prompt([], /Continue Setup/, 34_000_000);
  prompt(enter, /Install on a hard disk/);
  prompt(enter, /C:\\WINDOWS/);
  prompt(enter, /IBM PC, XT, AT/);
  prompt([0x50, 0xd0, 0x50, 0xd0, ...enter], /EGA \(> 64K\)/);
  const selected = screen(board).findIndex((_, row) => board.ega.attribute(row, 1) === 0x70);
  assert.match(screen(board)[selected]!, /EGA \(> 64K\)/);
  prompt(enter, /US keyboard/);
  prompt(enter, /Microsoft Mouse \(Bus or Serial\)/);
  prompt(enter, /No Change/);
  prompt(enter, /Install a printer or plotter/, 12_000_000);
  prompt(scanCodes("c"), /United States/);
  prompt(enter, /Finish Setup/, 5_000_000);
  prompt(scanCodes("f"), /Windows is now installed[\s\S]*C>$/);
  return board.io.exportFixedDisk()!;
}

function drag(board: Board, dx: number, dy: number, buttons = 0, count = 130_000) {
  board.io.moveMouse(dx, dy, buttons);
  runInput(board, [], { limit: count, until: n => n === count });
}

function region(board: Board, x: number, y: number, width: number, height: number) {
  const { pixels } = renderEgaGraphicsFrame(board.ega);
  return Buffer.concat(Array.from({ length: height }, (_, row) => {
    const start = (row + y) * 640 + x;
    return pixels.subarray(start, start + width);
  }));
}

// Pixels 29–120 contain every letter. The caret moves from 121–122 to 27–28 on reopen.
const ink = (board: Board) => region(board, 29, 42, 92, 10);

test("Windows 2.0: install on C, move and size windows, save in Write and double-click the cold-booted document", {
  skip: !(XT_BIOS_ROM && XT_BASIC_ROM && XT_EGA_ROM && XT_FIXED_ROM && XT_FIXED_DISK && XT_CTMOUSE && XT_WINDOWS)
    && "Set the four XT ROMs, XT_FIXED_DISK, XT_CTMOUSE and XT_WINDOWS.",
}, async () => {
  const bindings = {
    bios: await RomImage.verify(readFileSync(XT_BIOS_ROM!), romImages.bios, digest),
    basic: await RomImage.verify(readFileSync(XT_BASIC_ROM!), romImages.basic, digest),
    option: await RomImage.verify(readFileSync(XT_EGA_ROM!), romImages.option, digest),
    adapter: await RomImage.verify(readFileSync(XT_FIXED_ROM!), romImages.adapter, digest),
  };
  function boot(disk: Uint8Array) {
    const board = create(bindings);
    board.io.setFixedDisk(disk);
    board.reset();
    return board;
  }
  const steps = xtSoftwareSteps<XtDosObservation>("src/machines/8088/pc-xt-ega-fixed.md", "windows-write");
  function stop(board: Board, index: number, input = "") {
    const { execution, expect, event, boundaryLimit } = steps[index]!;
    const [cs, ip] = execution.split(":").map(word => parseInt(word, 16));
    let transfer: number | undefined;
    runInput(board, scanCodes(input), {
      limit: boundaryLimit ?? (event ? 2_000_000 : 10_000_000),
      onFixedDiskByte: dma => {
        if (event && matchesXtEvent(event, { kind: "dma", ...dma })) transfer = dma.address;
      },
      until: (_, { after }) => event ? transfer !== undefined
        : after.cs === cs && after.ip === ip && matchesXtDosObservation(expect, board, after),
    });
    if (transfer !== undefined) {
      const start = transfer - 13;
      const text = Array.from("Hello Dromaios", (_, i) => board.ram.read(start + i));
      assert.equal(Buffer.from(text).toString(), "Hello Dromaios");
    }
  }
  const staged = prepareWindowsDisk(readFileSync(XT_FIXED_DISK!), readFileSync(XT_CTMOUSE!), XT_WINDOWS!);
  const board = boot(install(boot(staged)));
  stop(board, 0);
  stop(board, 1);
  assert.ok(board.io.mousePowered);
  const desktop = board.snapshot();
  const moved = create(bindings, desktop);
  drag(moved, -100, -80);
  drag(moved, 0, 0, 1);
  drag(moved, 16, 10, 1);
  drag(moved, 0, 0, 0, 650_000);
  assert.equal(moved.ega.pixel(2, 2), 59);
  assert.equal(moved.ega.pixel(34, 22), 0);
  assert.deepEqual(region(moved, 252, 22, 180, 20), region(board, 220, 2, 180, 20));
  const resized = create(bindings, desktop);
  drag(resized, 79, 34);
  drag(resized, 79, 33);
  drag(resized, 0, 0, 1);
  drag(resized, -40, -20, 1);
  drag(resized, 0, 0, 0, 650_000);
  assert.equal(resized.ega.pixel(600, 290), 59);
  assert.equal(resized.ega.pixel(557, 70), 0);

  sendXtMouse(board.io, -82, -27, "double");
  stop(board, 2);
  stop(board, 3, "Hello Dromaios");
  const original = ink(board);
  assert.equal(original.filter(pixel => pixel === 0).length, 199);
  sendXtMouse(board.io, -62, -46, "click");
  stop(board, 4);
  sendXtMouse(board.io, 0, 19, "click");
  stop(board, 5);
  stop(board, 6, "xt.wri\n");
  const [data, fat, mirror, temp, published] = runToSectors(create(bindings, board.snapshot()), 7298, 20, 28, 6644, 6644);
  assert.equal(data!.toString("ascii", 0x390480, 0x39048e), "Hello Dromaios");
  assert.match(inspectFat12Partition(fat!, 1).warnings.join(" "), /copies differ/);
  assert.deepEqual(inspectFat12Partition(mirror!, 1).warnings, []);
  const temporary = inspectFat12Partition(temp!, 1).byOffset.get(0x33e840)!;
  assert.match(temporary.name, /^~WRI.*\.TMP$/);
  assert.equal(temporary.size, 640);
  assert.equal(inspectFat12Partition(published!, 1).byOffset.get(0x33e840)!.name, "XT.WRI");
  const replay = create(bindings, board.snapshot());
  const lastLetter = { kind: "file", path: "C:\\WINDOWS\\XT.WRI", offset: 0x8d } as const;
  const rename = runToFileByte(board, { ...lastLetter, direction: "write", phase: "dma" });
  assert.equal(rename.call?.service.function, "56");
  assert.equal(rename.imageOffset, 0x39048d);
  assert.equal(rename.dmaAddress, undefined);
  assert.ok(rename.source);
  assert.match(rename.source.path, /^C:\\WINDOWS\\~WRI[0-9A-F]{4}\.TMP$/);
  // The checkpoint is already past the s. Catch the very next byte under the original name.
  const next = runToFileByte(replay, { ...rename.source, offset: 0x8e });
  assert.equal(next.pending, true);
  assert.equal(next.imageOffset, 0x39048e);
  assert.equal(next.dmaAddress, 0x3ead6);
  stop(board, 7);
  stop(replay, 7);
  assert.deepEqual(board.snapshot(), replay.snapshot());
  const disk = Buffer.from(replay.io.exportFixedDisk()!);
  // Follow the directory entry, not Write's earlier temporary copy of the text.
  assert.equal(disk.toString("ascii", 0x33e840, 0x33e84b), "XT      WRI");
  assert.equal(disk.readUInt16LE(0x33e840 + 26), 906);
  assert.equal(disk.readUInt32LE(0x33e840 + 28), 640);
  assert.equal(disk.readUInt16LE(0x390400), 0xbe31);
  assert.equal(disk.toString("ascii", 0x390480, 0x39048e), "Hello Dromaios");
  const volume = inspectFat12Partition(disk, 1), last = fat12Locate(volume, 0x39048d)!;
  assert.equal(last.entry.path, "\\WINDOWS\\XT.WRI");
  assert.equal(last.fileOffset, 141);
  assert.deepEqual(Buffer.from(readFat12File(disk, volume, last.entry)), disk.subarray(0x390400, 0x390680));
  const cold = boot(disk);
  stop(cold, 8);
  sendXtMouse(cold.io, -87, -22, "double");
  stop(cold, 9);
  const cached = runToFileByte(cold, { ...lastLetter, phase: "dos", direction: "read" });
  assert.equal(cached.call?.result?.ax, 142);
  assert.equal(cold.ram.read(cached.programAddress!), 0x73);
  stop(cold, 10);
  assert.deepEqual(ink(cold), original);

  // Save again. Write moves the original to the root before it publishes the new file.
  const keyboard = new XtKeyboard();
  keyboard.paste("!");
  for (let i = 0; i < 230_000; i++) stepXtSessionCpu(board, keyboard);
  sendXtMouse(board.io, 0, -19, "click");
  stop(board, 4);
  sendXtMouse(board.io, 0, 19, "click");
  const alias = runToSectors(board, 34, 34, 34, 34).at(-1)!;
  const shared = inspectFat12Partition(alias, 1);
  assert.equal(shared.byOffset.get(0x4500)!.firstCluster, 906);
  assert.equal(shared.byOffset.get(0x33e840)!.firstCluster, 906);
  assert.match(shared.warnings.join(" "), /shared/);
  const between = board.snapshot();
  const [missing, stagedEdit, renamed] = runToSectors(board, 6644, 6644, 6644);
  assert.equal(inspectFat12Partition(missing!, 1).byOffset.has(0x33e840), false);
  assert.equal(inspectFat12Partition(stagedEdit!, 1).byOffset.get(0x33e860)!.size, 640);
  const replacement = inspectFat12Partition(renamed!, 1).byOffset.get(0x33e860)!;
  assert.equal(replacement.name, "XT.WRI");
  assert.equal(replacement.firstCluster, 1170);
  assert.equal(renamed!.toString("ascii", 0x498480, 0x49848f), "Hello Dromaios!");
  assert.deepEqual(runToSectors(create(bindings, between), 6644, 6644, 6644), [missing, stagedEdit, renamed]);
  const revised = boot(renamed!);
  stop(revised, 8);
  sendXtMouse(revised.io, -87, -22, "double");
  stop(revised, 10);
  assert.deepEqual(ink(revised), original);
  assert.equal(region(cold, 123, 50, 1, 1)[0], 63);
  assert.equal(region(revised, 123, 50, 1, 1)[0], 0);
});
