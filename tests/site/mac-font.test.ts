import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { inspectMacFont } from "../../site/interactive/mac-font.js";
import { inspectMacResources } from "../../site/interactive/mac-resources.js";
import { inspectMfs } from "../../site/interactive/mfs.js";

// A crosses a byte boundary, B has only spacing, C is missing. The last image is the fallback.
function sampleFont() {
  const words = [
    0x9000, 65, 67, 8, -2, 0, 8, 2, 12, 1, 1, 0, 1,
    0xff5f, 0x00a0,
    7, 11, 11, 11, 14,
    0x0105, 0x0203, 0xffff, 0x0204,
  ];
  const bytes = Buffer.alloc(words.length * 2);
  words.forEach((value, i) => bytes.writeUInt16BE(value & 0xffff, 2 * i));
  return bytes;
}

test("FONT locations select only the glyph's bits in a shared row, independent of pen advance", () => {
  const bytes = sampleFont(), font = inspectMacFont(bytes), a = font.glyph(65);
  assert.deepEqual([a.location, a.metric, a.width, a.bearing, a.advance], [30, 40, 4, -1, 5]);
  assert.deepEqual(a.dot(0, 0), { address: 26, bit: 0, black: true });
  assert.deepEqual(a.dot(1, 0), { address: 27, bit: 7, black: false });
  assert.deepEqual([0, 1, 2, 3].map(x => a.dot(x, 1).black), [false, true, false, true]);
  const b = font.glyph(66);
  assert.deepEqual([b.absent, b.width, b.advance, b.row(0).bytes.length], [false, 0, 3, 0]);
  assert.deepEqual(font.advances(Uint8Array.of(65, 66, 67, 65)), { widths: [5, 3, 4, 5], total: 17 });
  assert.deepEqual(font.advances(new Uint8Array()), { widths: [], total: 0 });
  for (const code of [0, 67, 255]) {
    const missing = font.glyph(code);
    assert.deepEqual([missing.absent, missing.width, missing.advance, missing.left], [true, 3, 4, 11]);
  }
  bytes.writeUInt16BE(0xb000);
  assert.equal(inspectMacFont(bytes).glyph(65).advance, 8);
  assert.equal(inspectMacFont(bytes).advances(Uint8Array.of(65, 66)).total, 16);
});

test("a FONT cannot address a neighbouring row, table or payload", () => {
  const bytes = sampleFont(), font = inspectMacFont(bytes);
  assert.throws(() => font.glyph(256), /character/);
  assert.throws(() => font.glyph(65).row(2), /Row/);
  assert.throws(() => font.glyph(65).dot(4, 0), /Column/);
  assert.throws(() => inspectMacFont(bytes.subarray(0, 25)), /header/);
  assert.throws(() => inspectMacFont(bytes.subarray(0, -1)), /tables/);
  for (const [at, value, reason] of [[0, 0, /one-bit/], [16, 11, /tables/], [32, 6, /boundaries/], [38, 17, /boundaries/]] as const) {
    const broken = sampleFont();
    broken.writeUInt16BE(value, at);
    assert.throws(() => inspectMacFont(broken), reason);
  }
});

test("System Disk's Chicago 12 carries the first five ink dots of F across BF F7 in sector 174", {
  skip: !process.env.MAC128_DISK && "Set MAC128_DISK to the original System Disk.",
}, () => {
  const image = readFileSync(process.env.MAC128_DISK!), volume = inspectMfs(image);
  const file = volume.files.find(file => file.name === "System")!;
  const fonts = inspectMacResources(volume.readFork(file.resource)).get("FONT")!.resources;
  assert.equal(fonts.get(0)?.name, "Chicago");
  const bitmaps = [...fonts.values()].filter(r => r.payload.length);
  assert.equal(bitmaps.length, 22);
  for (const resource of bitmaps) {
    const font = inspectMacFont(resource.payload);
    for (let code = 0; code <= 255; code++) font.glyph(code);
  }
  const resource = fonts.get(12)!, font = inspectMacFont(resource.payload), f = font.glyph(0x46);
  assert.deepEqual([resource.payloadOffset, resource.payload.length], [0x113f0, 2940]);
  assert.deepEqual(Buffer.from(resource.payload), image.subarray(0x15bf0, 0x15bf0 + 2940));
  assert.deepEqual([font.rowBytes, font.ascent, font.height, f.width, f.bearing, f.advance], [136, 12, 15, 5, 1, 7]);
  assert.deepEqual([f.metric, f.location, f.left, f.right], [0xa54, 0x89e, 215, 220]);
  const row = f.row(3), span = volume.locate(file.resource, resource.payloadOffset + row.offset, row.bytes.length).spans[0]!;
  assert.deepEqual([row.offset, ...row.bytes], [0x1cc, 0xbf, 0xf7]);
  assert.deepEqual([span.forkOffset, span.block, span.sector, span.sectorOffset, span.imageOffset], [0x115bc, 81, 174, 0x1bc, 0x15dbc]);
  assert.deepEqual(f.dot(0, 3), { address: 0x1cc, bit: 0, black: true });
  assert.deepEqual(f.dot(4, 3), { address: 0x1cd, bit: 4, black: true });
});
