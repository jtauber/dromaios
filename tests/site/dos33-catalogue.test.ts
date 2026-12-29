import assert from "node:assert/strict";
import { test } from "node:test";
import { dos33Catalogue, dos33FileByteLookup, dos33FileLayout, dos33FileSectors } from "../../site/interactive/dos33-catalogue.js";
import { apple2FileAt } from "../../site/interactive/apple2-file-stops.js";

function example() {
  const bytes = new Array<number>(143360).fill(0);
  const put = (at: number, ...values: number[]) => bytes.splice(at, values.length, ...values);
  const vtoc = 0x11000, catalogue = 0x11c00, next = 0x08100, entry = next + 11;
  put(vtoc + 1, 17, 12); put(vtoc + 6, 254); put(vtoc + 0x34, 35, 16, 0, 1);
  put(catalogue + 1, 8, 1);
  for (let i = 11; i < 256; i += 35) put(catalogue + i, 255); // Deleted entries.
  put(entry, 12, 6, 0x82, ...Array.from("ANSWER".padEnd(30), c => c.charCodeAt(0) | 128), 5, 0);
  put(next + 81, 2, 7, 2); // Garbage after an unused slot is not a catalogue entry.
  put(0xc601, 3, 14); put(0xc60c, 12, 5); put(0xc610, 4, 10); // A hole at file sector 1.
  put(0x03e05, 122, 0); put(0x03e0c, 4, 2); put(0xc500, 12, 0);
  return bytes;
}

test("DOS file stops include the length word and exclude padding, ambiguous names and invalid lists", () => {
  const image = example();
  assert.deepEqual(apple2FileAt(image, 197, 0), { name: "ANSWER", offset: 0, pending: false });
  assert.equal(apple2FileAt(image, 197, 13)?.offset, 13);
  assert.equal(apple2FileAt(image, 197, 14), undefined);
  assert.equal(apple2FileAt(image, 74, 0), undefined);
  const duplicate = image.slice();
  duplicate.copyWithin(0x810b + 35, 0x810b, 0x810b + 35);
  duplicate[0x810b + 35] = 5;
  assert.equal(apple2FileAt(duplicate, 197, 6), undefined);
  const loop = image.slice();
  loop.splice(0xc601, 2, 12, 6);
  assert.equal(apple2FileAt(loop, 197, 6), undefined);
});

test("the VTOC, catalogue and chained lists preserve logical file numbers across holes", () => {
  const image = example(), before = [...image], volume = dos33Catalogue(image);
  assert.equal(volume.number, 254); assert.deepEqual(volume.sectors, [284, 129]);
  assert.deepEqual(volume.files, [{ name: "ANSWER", type: "A", locked: true, count: 5, entry: 0x0810b }]);
  const path = dos33FileSectors(image, volume.files[0]!);
  assert.deepEqual(path.map(r => [r.label, r.index]), [
    ["Catalogue entry", 129], ["T/S list", 198], ["File sector 0", 197],
    ["File sector 2", 74], ["T/S list", 62], ["File sector 122", 66],
  ]);
  assert.match(path[2]!.detail, /12 bytes/);
  assert.deepEqual(image, before);
});

test("direct DOS offsets follow logical T/S positions, including holes and a second list", () => {
  const image = example();
  image[0x810d] = 0; // Text has no length prefix.
  const file = dos33Catalogue(image).files[0]!, layout = dos33FileLayout(image, file);
  const at = (offset: number) => {
    const { sector, byte, hole } = layout.locate(offset)!;
    return [sector.index, byte, hole];
  };
  assert.deepEqual(at(255), [197, 255, false]);
  assert.deepEqual(at(256), [198, 0x0e, true]);
  assert.deepEqual(at(512), [74, 0, false]);
  assert.deepEqual(at(122 * 256 - 1), [198, 0xfe, true]);
  assert.deepEqual(at(122 * 256), [66, 0, false]);
  assert.deepEqual(at(123 * 256 - 1), [66, 255, false]);
  for (const invalid of [-1, NaN, 0.1, 123 * 256]) assert.equal(layout.locate(invalid), undefined);
  image[0x3e05] = 0;
  assert.equal(dos33FileLayout(image, file).locate(0), undefined, "overlapping lists");
});

test("DOS offsets count the header, stop at the declared length and never manufacture a data sector", () => {
  const image = example(), file = dos33Catalogue(image).files[0]!;
  const basic = dos33FileLayout(image, file);
  assert.equal(basic.locate(0)?.byte, 0);
  assert.equal(basic.locate(13)?.byte, 13);
  assert.equal(basic.locate(14), undefined);
  image.splice(0xc500, 4, 0, 0x44, 0, 2);
  const binary = dos33FileLayout(image, { ...file, type: "B" });
  assert.equal(binary.locate(0x100)?.hole, true);
  assert.equal(binary.locate(0x203)?.byte, 3);
  assert.equal(binary.locate(0x204), undefined);
  image[0xc60c] = 0;
  assert.equal(dos33FileLayout(image, file).locate(0), undefined, "missing length word");
});

test("the inspector accepts an empty list and rejects unsupported geometry, bad pointers and cycles", () => {
  assert.throws(() => dos33Catalogue([]), /35-track/);
  const bytes = example(), file = dos33Catalogue(bytes).files[0]!;
  bytes.fill(0, 0xc600, 0xc700);
  assert.deepEqual(dos33FileSectors(bytes, file).map(row => row.label), ["Catalogue entry", "T/S list"]);
  bytes[0xc601] = 12; bytes[0xc602] = 6;
  assert.throws(() => dos33FileSectors(bytes, file), /loops at T12 S6/);
  bytes[0xc60c] = 36; assert.throws(() => dos33FileSectors(bytes, file), /outside/);
  bytes[0x11c01] = 17; bytes[0x11c02] = 12;
  assert.throws(() => dos33Catalogue(bytes), /loops at T17 S12/);
});

test("a binary file exposes its little-endian load address and length in file sector zero", () => {
  const bytes = example();
  bytes[0x810d] = 4; bytes.splice(0xc500, 4, 0, 0x60, 0x2c, 1);
  const sectors = dos33FileSectors(bytes, dos33Catalogue(bytes).files[0]!);
  assert.match(sectors.find(s => s.fileSector === 0)!.detail, /load address \$6000 and length 300 bytes/);
  assert.doesNotMatch(sectors.find(s => s.fileSector === 2)!.detail, /binary header/);
});

test("sector bytes retain logical file positions across holes and payload offsets only within declared data", () => {
  const image = example(), entry = 0x0810b;
  image[entry + 2] = 4; // Binary, with 512 payload bytes and a hole at file sector 1.
  image.splice(0xc500, 4, 0, 0x44, 0, 2);
  const file = dos33Catalogue(image).files[0]!, lookup = dos33FileByteLookup(image, [file]);
  const at = (fileOffset: number, payloadOffset?: number, padding = false) => [{ name: "ANSWER", fileOffset, payloadOffset, padding }];
  assert.deepEqual(lookup(197, 3), at(3));
  assert.deepEqual(lookup(197, 4), at(4, 0));
  assert.deepEqual(lookup(197, 0x72), at(0x72, 0x6e));
  assert.deepEqual(lookup(74, 3), at(0x203, 0x1ff));
  assert.deepEqual(lookup(74, 4), at(0x204, undefined, true));
  assert.deepEqual(lookup(198, 0x72), []); // The T/S list has no file-byte offset.

  const basic = dos33FileByteLookup(image, [{ ...file, type: "A" }]); // Two-byte length prefix.
  assert.deepEqual(basic(197, 2), at(2, 0));
  const text = dos33FileByteLookup(image, [{ ...file, type: "T" }]);
  assert.deepEqual(text(197, 2), at(2));
});
