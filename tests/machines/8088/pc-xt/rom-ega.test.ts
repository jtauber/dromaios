import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { create8088PcXtEga, romImages } from "../../../../src/machines/generated/8088/pc-xt-ega.js";
import { RomImage } from "../../../../src/machines/rom-image.js";
import { stepTimedXtCpu } from "../../../../src/machines/8088/pc-xt/interrupts.js";
import { renderEgaGraphicsFrame, renderEgaTextFrame } from "../../../../src/machines/8088/pc-xt/video.js";
import { makeXtEgaBarsDisk, makeXtEgaGridDisk } from "../../../../scripts/make-xt-ega-bars.js";
import { makeXtMouseDisk } from "../../../../scripts/make-xt-mouse.js";
import type { XtDisketteTransfer } from "../../../../src/machines/8088/pc-xt/io.js";
import { inspectFat12, fat12FileRegions, fat12FileSectors, readFat12File } from "../../../../site/interactive/fat12.js";
import { matchesUltimaObservation } from "../../../../site/interactive/xt-ultima-v.js";
import { xtEgaPixelReadout } from "../../../../site/interactive/xt-ega-pixel.js";
import { compareXtEgaScreens, egaMonitorFrame } from "../../../../site/interactive/xt-ega-screen.js";
import { matchesXtDosObservation, type XtDosObservation } from "../../../../site/interactive/xt-dos-observation.js";
import { pixelColour } from "../../../../site/interactive/screen-comparison.js";
import { createXtDebugger } from "../../../../site/interactive/xt-debugger.js";
import { createXtPaletteCapture } from "../../../../site/interactive/xt-ega-palette.js";
import { createXtIoTrace } from "../../../../site/interactive/xt-io-trace.js";
import type { UltimaObservation } from "../../../../site/interactive/xt-ultima-v.js";
import { ultimaSteps, xtSoftwareSteps } from "../../../helpers/xt-software-guide.js";
import { ultimaVParty } from "./ultima-v-party.js";
import { traceHutStep } from "./ultima-v-hut.js";
import { traceTableTile } from "./ultima-v-table-tile.js";
import { dosTransfer } from "./dos-transfer.js";
import { checkEgaBars, runInput, scanCodes, screen } from "./rom-console.js";

const { XT_BIOS_ROM, XT_BASIC_ROM, XT_EGA_ROM, XT_DOS_DISK, XT_ULTIMA_EGA_PROGRAM, XT_ULTIMA_PLAYER } = process.env;

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const hasFirmware = XT_BIOS_ROM && XT_BASIC_ROM && XT_EGA_ROM;

async function egaFirmware() {
  const digest = async (bytes: Uint8Array) => sha256(bytes);
  return {
    bios: await RomImage.verify(readFileSync(XT_BIOS_ROM!), romImages.bios, digest),
    basic: await RomImage.verify(readFileSync(XT_BASIC_ROM!), romImages.basic, digest),
    option: await RomImage.verify(readFileSync(XT_EGA_ROM!), romImages.option, digest),
  };
}

async function bootEga(disk: Uint8Array, quick = false) {
  const m = create8088PcXtEga(await egaFirmware());
  if (quick) { m.ram.write(0x472, 0x34); m.ram.write(0x473, 0x12); }
  m.io.setDiskette(disk); m.reset();
  return m;
}

test("IBM EGA passes POST, installs INT 10h, and draws a DOS prompt with its uploaded font", {
  skip: !(hasFirmware && XT_DOS_DISK) && "Set XT_BIOS_ROM, XT_BASIC_ROM, XT_EGA_ROM and XT_DOS_DISK.",
}, async () => {
  const rom = readFileSync(XT_EGA_ROM!), disk = readFileSync(XT_DOS_DISK!);
  assert.equal(sha256(disk), "d79f283ebd2cd68e8dede44ed876da13c25024f7000bcb576177820388c424f4");
  const m = await bootEga(disk), rows = () => screen(m);

  // The XT calls the option ROM. Its POD14 raster/colour test takes the success exit.
  // The adapter returns to POST, which subsequently loads the DOS boot sector from A.
  const milestones = [0xc0003, 0xc0466, 0x7c00];
  for (let n = 0; n < 28_000_000 && milestones.length; n++) {
    const { record } = stepTimedXtCpu(m);
    assert.notEqual(record.outcome, "unsupported");
    if (record.before.pc === milestones[0]) milestones.shift();
    if (record.before.pc === 0xc0448) assert.fail("IBM POD14 reported display failure " + record.before.bx.toString(16));
  }
  assert.deepEqual(milestones, []);
  assert.deepEqual(Array.from({ length: 4 }, (_, i) => m.ram.read(0x40 + i)), [0xd7, 0x0c, 0x00, 0xc0]);
  assert.equal(m.ram.read(0x487) & 0x60, 0x60); // IBM detected four 64 KiB banks.
  assert.equal(m.ram.read(0x488) & 15, 9); // off/on/on/off
  assert.equal(m.ram.read(0x449), 3);
  assert.deepEqual([m.ega.columns, m.ega.rows, m.ega.cellWidth, m.ega.cellHeight], [80, 25, 8, 14]);

  function awaitLine(input: string, expected: string) {
    const keys = scanCodes(input);
    for (let n = 0; n < 3_000_000; n++) {
      if (keys.length && m.io.offerScanCode(keys[0]!)) keys.shift();
      const { record } = stepTimedXtCpu(m);
      assert.notEqual(record.outcome, "unsupported");
      if (n % 2048 === 0 && !keys.length && rows().filter(Boolean).at(-1) === expected) return;
    }
    assert.fail(`Expected ${expected} at ${m.cpu.snapshot().pc.toString(16)}: ${rows().join("\n")}`);
  }
  awaitLine("", "Enter new date (mm-dd-yy):");
  awaitLine("\n", "Enter new time:");
  awaitLine("\n", "A>");
  assert.ok(rows().includes("Microsoft(R) MS-DOS(R)  Version 3.30"));
  const row = rows().indexOf("A>"), frame = renderEgaTextFrame(m.ega);
  assert.deepEqual([frame.width, frame.height], [640, 350]);
  // Compare every displayed dot against the independent 8×14 table in this ROM.
  for (const [column, ch] of [..."A>"].entries()) for (let line = 0; line < 14; line++) {
    const bits = rom[0x2230 + ch.charCodeAt(0) * 14 + line]!;
    for (let dot = 0; dot < 8; dot++) {
      const offset = (row * 14 + line) * 640 + column * 8 + dot;
      assert.equal(frame.pixels[offset], bits & (0x80 >> dot) ? 7 : 0, `${ch} row ${line} dot ${dot}`);
    }
  }
  awaitLine("VER", "A>VER"); awaitLine("\n", "A>");
  assert.ok(rows().includes("MS-DOS Version 3.30"));
});

test("a DOS program queries the EGA, selects mode 0Dh and draws sixteen bands with its own palette", {
  skip: !(hasFirmware && XT_DOS_DISK) && "Set the XT firmware and XT_DOS_DISK.",
}, async () => {
  const m = await bootEga(makeXtEgaBarsDisk(readFileSync(XT_DOS_DISK!)), true);
  // Stop at the program's INT 10h with AX=1002h, just before the palette load.
  runInput(m, [], { limit: 6_000_000, until: (_, { after, instruction }) => m.ega.graphicsSupported
    && after.cs < 0xa000 && after.ip === 0x012f && after.ax === 0x1002 && instruction?.bytes[0] === 0xb8 });
  const debug = createXtDebugger(() => m);
  const palette = createXtPaletteCapture(m)!, trace = createXtIoTrace();
  const black = m.ega.snapshot();
  trace.recording = true;
  debug.runUntilPixelChanges(0, 0);
  while (!debug.beforeStep()) {
    const record = debug.capture(() => palette.capture(() => stepTimedXtCpu(m).record));
    trace.observe(record, m.io.clock.ticks);
  }
  assert.equal(debug.stop?.kind, "event");
  const hit = debug.pixelHit!;
  assert.equal(hit.store, undefined, "The BIOS changed the palette with the plane bytes untouched.");
  assert.equal(hit.afterBlanking, true);
  assert.deepEqual([hit.record.before.cs, hit.record.before.ip, hit.record.instruction?.bytes], [0xc000, 0x1db4, [0xee]]);
  assert.deepEqual(hit.record.accesses.filter(a => a.kind === "output"), [{ kind: "output", port: 0x3c0, value: 0x20 }]);
  assert.deepEqual(hit.before.planeBytes, [0, 0, 0, 0]); assert.deepEqual(hit.after.planeBytes, hit.before.planeBytes);
  assert.deepEqual([hit.before.paletteIndex, hit.after.paletteIndex, hit.before.pins, hit.after.pins], [0, 0, 0, 0x17]);
  assert.deepEqual([hit.before.colour, hit.after.colour, renderEgaGraphicsFrame(m.ega).pixels[0]], ["#000000", "#FFFFFF", 0x17]);
  const comparison = compareXtEgaScreens(black, m.ega);
  assert.equal(comparison.changed.length, 320 * 200); assert.equal(comparison.changed[0], 0);
  assert.deepEqual([pixelColour(comparison.before, 0), pixelColour(comparison.after, 0)], [0, 0xffffff]);
  const entries = trace.entries().filter(({ transfer }) => transfer.kind === "output" && transfer.port === 0x3c0);
  assert.deepEqual(entries.map(e => [e.caller.space, e.transfer]), [
    ["CS:IP C000:1DAE", { kind: "output", port: 0x3c0, value: 0 }],
    ["CS:IP C000:1DB1", { kind: "output", port: 0x3c0, value: 0x17, paletteIndex: 0, before: 0, after: 0x17 }],
    ["CS:IP C000:1DB4", { kind: "output", port: 0x3c0, value: 0x20 }],
  ]);
  assert.equal(hit.paletteWrite!.transfer, entries[1]!.transfer);
  assert.deepEqual(hit.paletteWrite!.caller, entries[1]!.caller);
  assert.deepEqual(hit.paletteWrite!.bytes, [0xee]);
  assert.equal(hit.paletteWrite!.ticks, entries[1]!.ticks);
  // With the palette installed, the ninth nonzero band turns a white dot brown.
  debug.runUntilPixelChanges(137, 112);
  while (!debug.beforeStep()) debug.capture(() => stepTimedXtCpu(m).record);
  assert.equal(debug.stop?.kind, "event");
  const band = debug.pixelHit!;
  assert.deepEqual([band.record.before.cs, band.record.before.ip, band.record.instruction?.bytes], [0x0c5f, 0x0151, [0xf3, 0xaa]]);
  assert.deepEqual(band.store, { source: "CPU", operand: { kind: "register", name: "AL", value: 9 }, write: {
    address: 0x1191, offset: 0x1191, value: 9, writeMode: 2, enabledPlanes: 15, bitMask: 255,
    before: [0, 0, 0, 0], after: [255, 0, 0, 255],
  } });
  assert.deepEqual([band.before.colour, band.after.colour, renderEgaGraphicsFrame(m.ega).pixels[112 * 320 + 137]], ["#FFFFFF", "#AA5500", 6]);
  palette.dispose(); debug.dispose();
  // BARS.COM waits through INT 16h only after the adapter query and all 16 bands succeed.
  runInput(m, [], { limit: 6_000_000, until: (_, { instruction, before }) => m.ega.graphicsSupported
    && before.cs < 0xa000 && before.ah === 0 && instruction?.bytes[0] === 0xcd && instruction.bytes[1] === 0x16 });
  checkEgaBars(m);
  assert.match(xtEgaPixelReadout(m.ega, 0, 0), /bit 7: 0 0 0 0 · index 0 · palette\[0\] = \$17 · #FFFFFF$/);
  assert.match(xtEgaPixelReadout(m.ega, 137, 112), /bit 6: 1 0 0 1 · index 9 · palette\[9\] = \$06 · #AA5500$/);
  assert.match(xtEgaPixelReadout(m.ega, 319, 199), /bit 0: 1 1 1 1 · index 15 · palette\[15\] = \$00 · #000000$/);
  runInput(m, scanCodes(" "), { limit: 1_000_000, until: n => n % 2048 === 0 && screen(m).filter(Boolean).at(-1) === "A>" });
  assert.equal(m.ram.read(0x449), 3);
});

type EgaXt = ReturnType<typeof create8088PcXtEga>;

test("POINT.COM: CuteMouse detects COM1 and resumes an IRQ4 packet between the header and X", {
  skip: !(hasFirmware && XT_DOS_DISK && process.env.XT_CTMOUSE) && "Set XT BIOS, BASIC, EGA, DOS and XT_CTMOUSE (1.9).",
}, async () => {
  const disk = makeXtMouseDisk(readFileSync(XT_DOS_DISK!), readFileSync(process.env.XT_CTMOUSE!));
  const m = await bootEga(disk);
  const steps = xtSoftwareSteps<XtDosObservation>("src/machines/8088/pc-xt-ega.md", "ega-mouse");
  function verifyStop(board: EgaXt, index: number) {
    const stop = steps[index]!, cpu = board.cpu.snapshot();
    assert.deepEqual([cpu.cs, cpu.ip], stop.execution.split(":").map(word => parseInt(word, 16)), stop.title);
    assert.ok(matchesXtDosObservation(stop.expect, board), stop.title);
  }
  const location = (board: EgaXt) => [0, 2, 4].map(offset => {
    const address = 0x0d4f0 + offset; // POINT.COM's BX, CX, DX at DS:0200
    return board.ram.read(address) | board.ram.read(address + 1) << 8;
  });
  const poll = (board: EgaXt) => runInput(board, [], { until: (_, r) => r.after.cs === 0x0d2f && r.after.ip === 0x013c });
  let detected = false;
  runInput(m, [], { limit: steps[0]!.boundaryLimit!, until: (_, r) => {
    if (r.before.cs === 0x0c5f && r.before.ip === 0x0f40) {
      detected = r.accesses.some(a => a.kind === "input" && a.port === 0x3f8 && a.value === 0x4d);
      verifyStop(m, 0);
    }
    return r.after.cs === 0x0d2f && r.after.ip === 0x013c;
  } });
  assert.ok(detected, "CuteMouse read M outside its interrupt handler");
  assert.deepEqual([m.ram.read(0x400), m.ram.read(0x401), m.ram.read(0x411) & 14], [0xf8, 3, 2]);
  assert.deepEqual(location(m), [0, 320, 175]);
  verifyStop(m, 1);
  assert.equal(m.ega.inspectGraphicsPixel(321, 176)?.index, 15);

  function read(board: EgaXt, expected: number) {
    let entries = 0;
    runInput(board, [], { until: (_, r) => {
      if (r.outcome === "accepted" && r.vector === 12) entries++;
      for (const a of r.accesses) if (a.kind === "input" && a.port === 0x3f8) {
        assert.deepEqual([entries, r.before.cs, r.before.ip, a.value], [1, 0x0c5f, 0x0256, expected]);
        return true;
      }
      return false;
    } });
    return board.io.clock.ticks;
  }
  m.io.moveMouse(12, -5, 1);
  read(m, 0x6c);
  verifyStop(m, 2);
  const saved = m.snapshot();
  assert.equal(saved.io.serial!.mouse.count, 2);
  assert.ok(saved.io.serial!.remainingUs > 0 && saved.io.serial!.remainingUs < 7500);
  assert.deepEqual(location(m), [0, 320, 175]);
  function finish(board: EgaXt) {
    const times = [read(board, 12), read(board, 59)];
    verifyStop(board, 3);
    poll(board); poll(board); // The report may interrupt a poll already in progress.
    verifyStop(board, 4);
    assert.deepEqual(location(board), [1, 332, 170]);
    assert.equal(board.ega.inspectGraphicsPixel(321, 176)?.index, 0);
    assert.equal(board.ega.inspectGraphicsPixel(333, 171)?.index, 15);
    return times;
  }
  const replay = create8088PcXtEga(await egaFirmware(), saved);
  assert.deepEqual(finish(replay), finish(m));
  assert.deepEqual(replay.snapshot(), m.snapshot());

  function report(dx: number, dy: number, buttons: number, bytes: number[]) {
    m.io.moveMouse(dx, dy, buttons);
    for (const byte of bytes) read(m, byte);
    poll(m); poll(m);
  }
  report(0, 0, 0, [0x40, 0, 0]);
  report(-12, 5, 0, [0x43, 52, 5]);
  assert.equal(m.ega.inspectGraphicsPixel(332, 170)?.index, 15, "left button painted a dot");
  report(12, -5, 2, [0x5c, 12, 59]);
  assert.deepEqual(location(m), [2, 332, 170]);
  report(0, 0, 0, [0x40, 0, 0]);
  report(-12, 5, 0, [0x43, 52, 5]);
  assert.deepEqual(location(m), [0, 320, 175]);
  assert.equal(m.ega.inspectGraphicsPixel(332, 170)?.index, 0, "right button erased it");
  runInput(m, scanCodes(" "), { limit: 1_000_000, until: n => n % 2048 === 0 && screen(m).filter(Boolean).at(-1) === "A>" });
});

/** Expected monitor colours, independent of the card's palette decoder and plane addressing. */
function checkGrid({ ega }: EgaXt) {
  const frame = egaMonitorFrame(ega)!;
  assert.deepEqual([frame.width, frame.height, frame.pixels.length], [640, 350, 224_000]);
  const rgb = [
    0x000000, 0xff0055, 0xff5500, 0xffaa00, 0xffff55, 0x55ff00, 0x00ff55, 0x00ffaa,
    0x00ffff, 0x00aaff, 0x5555ff, 0xaa00ff, 0x550055, 0xff00ff, 0xff55aa, 0xffffff,
  ];
  for (let y = 0; y < 350; y++) for (let x = 0; x < 640; x++) {
    const swatch = (Math.floor(x / 40) + Math.floor(y / 25)) % 16;
    const gridLine = x % 40 === 0 || y % 25 === 0;
    const index = x === 639 && y === 349 ? 15 : gridLine ? 0 : swatch;
    assert.equal(pixelColour(frame, y * 640 + x), rgb[index], `Pixel (${x},${y})`);
  }
}

test("GRID.COM: the IBM BIOS sets mode 10h and the last STOSB changes one of 224,000 dots", {
  skip: !(hasFirmware && XT_DOS_DISK) && "Set XT_BIOS_ROM, XT_BASIC_ROM, XT_EGA_ROM and XT_DOS_DISK.",
}, async () => {
  const firmware = await egaFirmware();
  const machine = create8088PcXtEga(firmware);
  machine.io.setDiskette(makeXtEgaGridDisk(readFileSync(XT_DOS_DISK!)));
  machine.reset();
  const stops = xtSoftwareSteps<XtDosObservation>("src/machines/8088/pc-xt-ega.md", "ega-grid");
  function reach(board: EgaXt, index: number) {
    const stop = stops[index]!;
    const [cs, ip] = stop.execution.split(":").map(word => parseInt(word, 16));
    runInput(board, [], { limit: stop.boundaryLimit ?? 500_000, until: (_, { after }) => after.cs === cs && after.ip === ip });
    assert.ok(matchesXtDosObservation(stop.expect, board), stop.title);
  }
  reach(machine, 0);
  assert.equal(machine.ram.read(0x449), 3);
  reach(machine, 1);
  assert.equal(machine.ram.read(0x449), 0x10);
  assert.equal(machine.ega.rgbiOutput, false);
  const saved = machine.snapshot();
  const debug = createXtDebugger(() => machine, 10);
  debug.runUntilPixelChanges(639, 349);
  while (!debug.beforeStep()) debug.capture(() => stepTimedXtCpu(machine).record);
  assert.equal(debug.stop?.kind, "event");
  const hit = debug.pixelHit!;
  assert.deepEqual([hit.record.before.cs, hit.record.before.ip, hit.record.instruction?.bytes], [0x0c5f, 0x0184, [0xaa]]);
  assert.deepEqual([hit.before.colour, hit.after.colour, hit.after.bit], ["#550055", "#FFFFFF", 0]);
  assert.deepEqual(hit.store, { source: "CPU", operand: { kind: "register", name: "AL", value: 15 }, write: {
    address: 0x6d5f, offset: 0x6d5f, value: 15, writeMode: 2, enabledPlanes: 15, bitMask: 1,
    before: [0, 0, 255, 255], after: [1, 1, 255, 255],
  } });
  debug.dispose();
  assert.deepEqual(compareXtEgaScreens(saved.ega, machine.ega).changed, [223_999]);
  checkGrid(machine);
  const replay = create8088PcXtEga(firmware, saved);
  reach(replay, 2);
  stepTimedXtCpu(replay);
  assert.deepEqual(replay.cpu.snapshot(), machine.cpu.snapshot());
  assert.equal(replay.io.clock.ticks, machine.io.clock.ticks);
  assert.deepEqual(replay.ega.snapshot(), machine.ega.snapshot());
  runInput(replay, []);
  runInput(replay, scanCodes(" "), { limit: 1_000_000, until: n => n % 2048 === 0 && screen(replay).filter(Boolean).at(-1) === "A>" });
  assert.equal(replay.ram.read(0x449), 3);
});

function filenameAt(machine: EgaXt, ds: number, dx: number) {
  let name = "";
  for (let i = 0; i < 64; i++) {
    const byte = machine.memory.read(((ds << 4) + ((dx + i) & 0xffff)) & 0xfffff);
    if (!byte) break;
    name += String.fromCharCode(byte);
  }
  return name.toUpperCase();
}

async function bootUltimaTitle(disk: Uint8Array) {
  const m = await bootEga(disk);
  const opened = new Set<string>(), calls: number[] = [];
  runInput(m, [], { limit: 34_000_000, until: (n, { before, instruction }) => {
    if (instruction?.bytes[0] === 0xcd) {
      if (instruction.bytes[1] === 0x21 && before.ah === 0x3d) {
        opened.add(filenameAt(m, before.ds, before.dx));
      }
      if (instruction.bytes[1] === 0x10 && opened.has("EGA.DRV") && before.cs < 0xa000
        && [0x000d, 0x1002, 0x0500].includes(before.ax)) calls.push(before.ax);
    }
    return opened.has("TITLE.BIT") && n % 16384 === 0 && m.ega.graphicsSupported
      && renderEgaGraphicsFrame(m.ega).pixels.some(pixel => pixel !== 0);
  } });
  assert.ok(opened.has("EGA.DRV")); assert.ok(!opened.has("CGA.DRV"));
  assert.deepEqual(calls, [0x000d, 0x1002, 0x0500]);
  const top = "3e6dbb8fe42ae4ba58f51c1d5c126bfb01b112032080aa5e81597a173668e324";
  const bottom = "dec3a7d5b6cee8381ccf5b37c0edbfeca79b1264e376afd92d3e2003e85c7ebc";
  runInput(m, scanCodes(" "), { limit: 7_000_000, until: n => {
    if (n % 32768 || !m.ega.graphicsSupported) return false;
    // Ultima's palette drives the RGBI pins in index order. Recover those four bits from the rendered frame.
    const pixels = renderEgaGraphicsFrame(m.ega).pixels.map(pins => (pins & 7) | ((pins >> 1) & 8));
    return sha256(pixels.subarray(0, 60 * 320)) === top && sha256(pixels.subarray(128 * 320)) === bottom;
  } });

  return m;
}

function journeyOnward(m: EgaXt, player: Uint8Array, onDiskByte?: (transfer: XtDisketteTransfer) => void) {
  runInput(m, scanCodes("\n"), { limit: 2_000_000, until: (_, { before, instruction }) =>
    before.ah === 0x3d && instruction?.bytes[0] === 0xcd && instruction.bytes[1] === 0x21
    && filenameAt(m, before.ds, before.dx) === "TILES.16" });
  traceTableTile(m);
  runInput(m, [], { limit: 4_000_000, until: (_, { after }) =>
    after.cs === 0x0c6f && after.ip === 0x7249 && after.flags.cf && after.ax === 2 });
  const { ds, dx } = m.cpu.snapshot();
  assert.equal(filenameAt(m, ds, dx), "SAVED.GAM");
  m.io.setDiskette(player, { writable: true });
  const party = dosTransfer(m, [], "read", 4192, onDiskByte);
  return { party: ultimaVParty(m, party.base), record: party.bytes };
}

/** Follow DOS's open, seek and read on the Player disk before the game's first hut redraw. */
function traceHutMapLoad(m: EgaXt, player: Uint8Array) {
  const select = ultimaSteps("ultima-v-ega-hut").find(step => step.title === "Select table tile")!;
  const volume = inspectFat12(player), entry = volume.entries.find(entry => entry.name === select.file)!;
  const file = readFat12File(player, volume, entry);
  runInput(m, [], { limit: 3_000_000, until: (_, { after }) =>
    after.cs === 0x0c6f && after.ip === 0x7249 && !after.flags.cf && filenameAt(m, after.ds, after.dx) === entry.name });
  const handle = m.cpu.snapshot().ax;
  runInput(m, [], { until: (_, { after }) => after.cs === 0x0c6f && after.ip === 0x7263 });
  const seek = m.cpu.snapshot();
  assert.deepEqual([seek.bx, seek.flags.cf, seek.dx, seek.ax], [handle, false, 0, 0x3000]);

  const cell = 15 * 32 + 17, offset = seek.ax + cell;
  assert.deepEqual(select.fileRange, { offset, length: 1 });
  const [sector] = fat12FileSectors(fat12FileRegions(volume, entry), offset, 1);
  assert.equal(sector!.offset, 184 * 512 + 0x1f1);
  const transfers: XtDisketteTransfer[] = [];
  const map = dosTransfer(m, [], "read", 32 * 32, byte => {
    if (byte.offset === sector!.offset) transfers.push(byte);
  });
  assert.equal(m.cpu.snapshot().bx, handle);
  assert.equal(map.base, 0x22338);
  assert.deepEqual(map.bytes, file.subarray(seek.ax, seek.ax + 1024));
  assert.deepEqual(transfers.map(t => [t.direction, t.address, t.value]), [["disk-to-memory", map.base + cell, 0x95]]);
}

function waitForMap(m: EgaXt) {
  // At this keyboard poll the game has finished drawing the map.
  runInput(m, [], { limit: 6_000_000, until: (_, { after }) => after.cs === 0x0c6f && after.ip === 0x1d6c });
}

/** One map tile, in row order, from the frame rendered by the adapter. */
function tile(m: EgaXt, x: number, y: number) {
  const pixels = renderEgaGraphicsFrame(m.ega).pixels;
  return Buffer.concat(Array.from({ length: 16 }, (_, row) => {
    const start = (y + row) * 320 + x;
    return pixels.subarray(start, start + 16);
  }));
}

test("Ultima V selects EGA.DRV automatically and draws both reference menu strips from a cold boot", {
  skip: !(hasFirmware && XT_ULTIMA_EGA_PROGRAM) && "Set the XT firmware and XT_ULTIMA_EGA_PROGRAM.",
}, async t => {
  const disk = readFileSync(XT_ULTIMA_EGA_PROGRAM!);
  assert.equal(sha256(disk), "96c2f57494a8e552251ac16b85ea15c043f29ca4b4deb15b3e39ac1dee923b35");
  const m = await bootUltimaTitle(disk);
  await t.test("the EGA party leaves the hut, saves in Britannia and resumes from the exported disk on a fresh XT", {
    skip: !XT_ULTIMA_PLAYER && "Set XT_ULTIMA_PLAYER to the original Player disk.",
  }, async () => {
    const player = readFileSync(XT_ULTIMA_PLAYER!);
    assert.equal(sha256(player), "135c06d4193b1f01062b27d0f884e2045d0ea0dec667e88b281f0ef466bc9b7a");
    const { party, record } = journeyOnward(m, player);
    traceHutMapLoad(m, player);
    waitForMap(m);
    assert.equal(sha256(record), "e4cf6298c3f04151669d7948330ce85f51edec2c0efc9eeabe6c3b3ac3e7b740");
    assert.deepEqual(party.position(), [13, 15, 15]);
    const table = tile(m, 120, 88);
    assert.notDeepEqual(table, tile(m, 120, 72));
    traceHutStep(m);
    assert.deepEqual(tile(m, 120, 72), table);

    party.leaveHut();
    party.move(0x4d, 0, 46, 62);
    const forest = tile(m, 56, 72);
    assert.ok(forest.some(colour => colour !== 0));
    assert.notDeepEqual(forest, tile(m, 72, 72));
    const saved = party.save();
    assert.equal(saved.disk.length, player.length);

    const fresh = await bootUltimaTitle(disk);
    const resumed = journeyOnward(fresh, saved.disk);
    assert.deepEqual(resumed.record, saved.record);
    assert.deepEqual(resumed.party.position(), [0, 46, 62]);
    waitForMap(fresh);
    assert.deepEqual(tile(fresh, 56, 72), forest);
    resumed.party.move(0x4b, 0, 45, 62);
    assert.deepEqual(tile(fresh, 72, 72), forest);

    // Resolve the exported file again: the game recreates it on each save.
    const beforeSave = fresh.io.exportDiskette(), oldVolume = inspectFat12(beforeSave);
    assert.deepEqual(readFat12File(beforeSave, oldVolume, oldVolume.entries.find(e => e.name === "SAVED.GAM")!), saved.record);
    const writes: XtDisketteTransfer[] = [], reads: XtDisketteTransfer[] = [];
    const west = resumed.party.save(byte => { if (byte.direction === "memory-to-disk") writes.push(byte); });
    assert.equal(west.base, 0x212d6);
    const volume = inspectFat12(west.disk), entry = volume.entries.find(e => e.name === "SAVED.GAM")!;
    const file = readFat12File(west.disk, volume, entry);
    assert.deepEqual(file, west.record);
    const first = fat12FileRegions(volume, entry).find(region => region.fileOffset === 0)!;
    assert.equal(first.cluster, 355); // The audited second export, not a fixed game sector.
    assert.equal(first.offset, 718 * 512);

    const reboot = await bootUltimaTitle(disk);
    const reload = journeyOnward(reboot, west.disk, byte => { if (byte.direction === "disk-to-memory") reads.push(byte); });
    const cpu = reboot.cpu.snapshot();
    const steps = ultimaSteps<UltimaObservation>("ultima-v");
    const stop = steps.find(step => step.title === "Read the westward step from disk")!;
    assert.equal(stop.execution, [cpu.cs, cpu.ip].map(n => n.toString(16).toUpperCase().padStart(4, "0")).join(":"));
    assert.ok(matchesUltimaObservation(stop.expect, cpu, reboot.ram));
    assert.deepEqual(reload.record, file);

    for (const [offset, before, after] of [[0x2ed, 0, 0], [0x2f0, 46, 45], [0x2f1, 62, 62]] as const) {
      assert.equal(saved.record[offset], before);
      const image = first.offset + offset;
      assert.equal(west.disk[image], after);
      const written = writes.filter(byte => byte.offset === image).at(-1);
      const read = reads.find(byte => byte.offset === image);
      // These three bytes crossed channel 2 directly at the party buffer, in both directions.
      assert.deepEqual([written?.address, written?.value], [west.base + offset, after]);
      assert.deepEqual([read?.address, read?.value], [west.base + offset, after]);
    }
    waitForMap(reboot);
    assert.deepEqual(tile(reboot, 72, 72), forest);

    const directory = process.env.XT_ULTIMA_SAVE_EXPORTS;
    if (directory) {
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, "PLAYER-46-62.IMG"), saved.disk);
      writeFileSync(join(directory, "PLAYER-45-62.IMG"), west.disk);
    }
  });
});
