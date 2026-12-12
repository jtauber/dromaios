import assert from "node:assert/strict";
import { test } from "node:test";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { inspectMacFont } from "../../../site/interactive/mac-font.js";
import { inspectMacResources } from "../../../site/interactive/mac-resources.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { inspectMfs } from "../../../site/interactive/mfs.js";
import { finderToolbox } from "../../site/mac128k-toolbox-fixture.js";
import { click, reach } from "./mac-128k-lab.js";
import { macSession, originalFirmware, systemDisk, systemMedia } from "./mac-128k-session.js";

function systemFonts(disk: Uint8Array) {
  const volume = inspectMfs(disk), fork = volume.files.find(file => file.name === "System")!.resource;
  const fonts = inspectMacResources(volume.readFork(fork)).get("FONT")!.resources;
  return { volume, fork, geneva: fonts.get(393)!, chicago: fonts.get(12)! };
}

async function traceWidths(disk: Uint8Array, width: 56 | 58) {
  const lab = new Mac128kSession(finderToolbox);
  lab.rom = { name: "mac128.rom", image: await originalFirmware() };
  lab.mount({ name: "System Disk", bytes: disk });
  lab.powerOn();
  const { geneva, chicago } = systemFonts(disk), { word } = macSession(lab.board!);
  const history = lab.calls.history;
  const text = new TextEncoder().encode("System Disk");

  reach(lab, 0xe2b0, 20_000_000);
  reach(lab, 0x40f6a2, 5_000_000, cpu => cpu.a7 === 0x191d2);
  reach(lab, 0x40f6a4);
  const label = history.matching(0xa886).at(-1)!;
  assert.deepEqual(label.arguments[3]?.glyphs?.bytes, text);
  assert.equal(label.arguments[3]?.glyphs?.id, 393);
  assert.equal(inspectMacFont(geneva.payload).advances(text).total, width);
  assert.deepEqual(label.result, [{ name: "_TextWidth result", value: `${width} px`, slot: 0x191da }]);
  const centre = reach(lab, 0x40f664);
  assert.deepEqual([centre.a7, centre.d1, centre.d0], [0x191e8, width + 6, width]);
  assert.equal(lab.step().after.d1, 6);
  reach(lab, 0x40f7ca);
  const draw = history.matching(0xa885).at(-1)!;
  assert.equal(draw.arguments[4]?.value, `(${472 - width / 2},70)`);
  assert.equal(draw.result[0]?.value, `(${472 + width / 2},70)`);

  reach(lab, 0xdcfc);
  click(lab, 471, 45, 2);
  reach(lab, 0x40bd82, 5_000_000, cpu => cpu.a2 === 0x19d92);
  reach(lab, 0x40bd84);
  const title = history.matching(0xa88c).at(-1)!;
  assert.deepEqual(title.arguments[1]?.glyphs?.bytes, text);
  assert.equal(title.arguments[1]?.glyphs?.id, 12);
  assert.equal(inspectMacFont(chicago.payload).advances(text).total, 79);
  assert.deepEqual(title.result, [{ name: "_StringWidth result", value: "79 px", slot: 0x19312 }]);
  lab.step();
  assert.equal(word(0x19d92), 79);
  // The title routine executes through a tagged address. Only the low 24 bits reach the bus.
  const subtract = reach(lab, 0x20011464);
  assert.deepEqual([subtract.a3 + 138, subtract.d3], [0x19d92, 428]);
  assert.equal(lab.step().after.d3, 349);
  assert.equal(lab.step().after.d3, 174);
  reach(lab, 0x200114b4);
  const heading = history.matching(0xa884).at(-1)!;
  assert.equal(heading.arguments[2]?.value, "(175,35)");
  assert.equal(heading.result[0]?.value, "(254,35)");
  return renderMac128kScreen(lab.board!);
}

test("Finder centres a wider Geneva label without moving the Chicago title", systemMedia, async () => {
  const original = systemDisk(), { volume, fork, geneva } = systemFonts(original);
  const s = inspectMacFont(geneva.payload).glyph(0x53);
  assert.deepEqual([s.width, s.advance, s.metric], [5, 6, 0x758]);
  const copy = volume.copyWithByte(fork, geneva.payloadOffset + s.metric + 1, 8);
  const expected = Uint8Array.from(original);
  expected[0xa4d3] = 8;
  assert.deepEqual(copy, expected);

  const before = await traceWidths(original, 56), after = await traceWidths(copy, 58);
  let changes = 0;
  for (let i = 0; i < before.length; i++) {
    if (after[i] === before[i]) continue;
    const x = i % 512, y = Math.floor(i / 512);
    assert.ok(x >= 440 && x < 504 && y >= 60 && y < 72, `unexpected change at (${x},${y})`);
    changes++;
  }
  assert.equal(changes, 184);
  for (let y = 60; y < 72; y++) {
    const row = y * 512;
    assert.deepEqual(after.subarray(row + 443, row + 448), before.subarray(row + 444, row + 449), "S moves left");
    assert.deepEqual(after.subarray(row + 451, row + 501), before.subarray(row + 450, row + 500), "ystem Disk moves right");
  }
});
