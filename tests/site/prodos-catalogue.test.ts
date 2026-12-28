import assert from "node:assert/strict";
import { test } from "node:test";
import { prodosCatalogue, prodosFileLocation, prodosPosition, prodosSector } from "../../site/interactive/prodos-catalogue.js";
import { prodosRows, prodosSelection } from "../../site/interactive/apple2-prodos.js";
import { apple2FileAt } from "../../site/interactive/apple2-file-stops.js";

function example() {
  const image = new Array<number>(143360).fill(0);
  function put(block: number, at: number, ...bytes: number[]) {
    for (const byte of bytes) {
      image[prodosSector(block, at >> 8) * 256 + at % 256] = byte & 255;
      at++;
    }
  }
  function entry(block: number, at: number, name: string, type: number, key: number, used: number, size: number) {
    put(block, at, type * 16 + name.length, ...Array.from(name, c => c.charCodeAt(0)));
    put(block, at + 16, type === 13 ? 15 : 6, key, key >> 8, used, 0, size, size >> 8, size >> 16);
    put(block, at + 30, 0xe3, 0, 0x80);
  }
  put(2, 2, 3, 0, 0xf4, 68, 73, 83, 75);
  put(2, 35, 39, 13, 3, 0, 6, 0, 24, 1);
  put(3, 0, 2);
  put(6, 1, 0x20); // Block 10 is free, most significant bit first.
  entry(2, 43, "ONE", 1, 28, 1, 48);
  entry(2, 238, "TWO", 2, 30, 3, 1024); // Straddles the two sectors.
  put(30, 0, 29, 23);
  put(30, 257, 1); // The high byte of block 279.
  entry(3, 4, "SUB", 13, 7, 1, 512);
  put(7, 4, 0xe3, 83, 85, 66);
  put(7, 35, 39, 13, 1);
  entry(7, 43, "THREE", 3, 8, 3, 0x20201);
  put(8, 1, 9);
  put(9, 1, 14);
  return { image, put };
}

test("all 280 ProDOS blocks translate both ways in a DOS-order image", () => {
  assert.deepEqual(Array.from({ length: 16 }, (_, i) => prodosSector(i >> 1, i % 2)),
    [0, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 15]);
  for (let i = 0; i < 560; i++) {
    const { block, offset } = prodosPosition(i, 255);
    assert.equal(prodosSector(block, offset >> 8), i);
  }
});

test("ProDOS file stops include the volume, subdirectory and logical offset, excluding indexes and padding", () => {
  const { image } = example();
  const at = (block: number, offset: number) => apple2FileAt(image, prodosSector(block, offset >> 8), offset & 255);
  assert.deepEqual(at(28, 47), { name: "/DISK/ONE", offset: 47 });
  assert.equal(at(28, 48), undefined);
  assert.equal(at(30, 0), undefined);
  assert.deepEqual(at(279, 511), { name: "/DISK/TWO", offset: 1023 });
  assert.deepEqual(at(14, 0), { name: "/DISK/SUB/THREE", offset: 0x20200 });
});

test("seedlings expose only the logical bytes, even though a full block is committed", () => {
  const { image } = example(), original = image.slice(), volume = prodosCatalogue(image)!;
  assert.deepEqual(volume.warnings, []);
  assert.deepEqual(volume.root, [2, 3]);
  assert.equal(volume.free.indexOf(true), 10);
  const one = volume.files[0]!;
  assert.equal(one.aux, 0x8000);
  assert.deepEqual(prodosFileLocation(one, 3), { block: 28, sector: 55, byte: 3, image: 0x3703 });
  assert.equal(prodosFileLocation(one, 48), undefined);
  assert.equal(prodosSelection(volume, image, 55, 47).offset, 47);
  for (const sector of [55, 54]) {
    const padding = prodosSelection(volume, image, sector, 70);
    assert.equal(padding.offset, undefined);
    assert.match(padding.text, /beyond EOF/);
  }
  assert.deepEqual(image, original);
});

test("directory entries, split index pointers, sparse tree leaves and the last byte follow actual allocation", () => {
  const { image } = example(), volume = prodosCatalogue(image)!;
  const two = volume.files[1]!, tree = volume.files[3]!;
  assert.deepEqual(prodosRows(volume, two).map(row => row.index), [51, 50, 53, 52, 545, 559, 11, 10]);
  assert.equal(prodosSelection(volume, image, 11, 238).file, two);
  assert.equal(prodosSelection(volume, image, 10, 20).target, 30);
  for (const sector of [51, 50]) assert.equal(prodosSelection(volume, image, sector, 1).target, 279);
  assert.equal(prodosFileLocation(two, 1023)?.image, 143359);
  assert.equal(prodosSelection(volume, image, 559, 255).offset, 1023);
  assert.equal(tree.path, "/DISK/SUB/THREE");
  assert.equal(prodosFileLocation(tree, 0), undefined);
  assert.equal(prodosFileLocation(tree, 0x20000), undefined);
  assert.equal(prodosFileLocation(tree, 0x20200)?.block, 14);
  assert.equal(prodosSelection(volume, image, prodosSector(14, 0), 0).offset, 0x20200);
});

test("non-volumes, directory cycles, broken indexes and shared blocks cannot run past the image", () => {
  const { image, put } = example();
  assert.equal(prodosCatalogue(image.slice(1)), undefined);
  assert.equal(prodosCatalogue(new Uint8Array(143360)), undefined);
  put(3, 2, 2);
  assert.throws(() => prodosCatalogue(image), /repeated/);
  put(3, 2, 0);
  put(30, 1, 24);
  put(7, 43 + 17, 7);
  const damaged = prodosCatalogue(image)!;
  assert.match(damaged.files[1]!.warning!, /280 is outside/);
  assert.match(damaged.files[3]!.warning!, /repeated/);
  assert.equal(prodosFileLocation(damaged.files[1]!, 512), undefined);
  assert.equal(prodosFileLocation(damaged.files[0]!, 0)?.image, 0x3700);
});
