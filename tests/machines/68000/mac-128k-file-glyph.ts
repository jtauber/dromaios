import assert from "node:assert/strict";
import { inspectMacPixel } from "../../../src/machines/68000/mac-128k/board.js";
import { inspectMacFont } from "../../../site/interactive/mac-font.js";
import { compareResidentResource, inspectMacResources } from "../../../site/interactive/mac-resources.js";
import { inspectMfs } from "../../../site/interactive/mfs.js";
import type { BootSession } from "./mac-128k-session.js";

/** Enter just inside the Menu Manager's second _DrawString, before Finder has drawn File. */
export function verifyFileGlyph({ machine, step, until, word }: BootSession, disk: Uint8Array, firstDot: "black" | "white") {
  const volume = inspectMfs(disk), system = volume.files.find(file => file.name === "System")!;
  const resource = inspectMacResources(volume.readFork(system.resource)).get("FONT")!.resources.get(12)!;
  const font = inspectMacFont(resource.payload), glyph = font.glyph(0x46);
  const live = compareResidentResource(machine.ram, volume, "System", { type: "FONT", id: 12 })!;
  assert.deepEqual(live, { handle: 0xb90, master: 0x200031d6, start: 0x31d6, mismatch: -1 });

  function read(pc: number, address: number, bytes: Uint8Array | number[]) {
    until(pc);
    const record = step();
    assert.deepEqual(record.accesses.filter(a => a.kind === "read" && a.address < 0x20000),
      Array.from(bytes, (value, i) => ({ kind: "read", address: address + i, value })));
    return record.after;
  }
  assert.equal(read(0x40610a, live.handle, [0x20, 0, 0x31, 0xd6]).a2, live.master);
  assert.equal(read(0x40633e, 0x111f9, [0x46]).d0, 0x46);
  const metrics = read(0x406372, live.start + glyph.metric, [1, 7]);
  assert.equal(metrics.d0, 0x8c);
  assert.equal(metrics.d5 & 0xffff, 0x0107);
  assert.equal(read(0x40637c, live.start + glyph.location, [0, 0xd7]).d1, glyph.left);
  assert.equal(read(0x406380, live.start + glyph.location + 2, [0, 0xdc]).d2, glyph.right);

  const left = 42 + glyph.bearing, top = 14 - font.ascent;
  assert.deepEqual([left, top, glyph.width, font.height], [43, 2, 5, 15]);
  const pixel = () => inspectMacPixel(machine, 43, 5);
  const original = firstDot === "black";
  const screenByte = original ? 0x1f : 0x0f;
  for (let y = 0; y < font.height; y++) {
    // The aligned longword includes parts of neighbouring glyphs. Only five bits survive.
    const start = glyph.row(y).offset - 2;
    const source = read(0x406458, live.start + start, resource.payload.subarray(start, start + 4));
    const shifted = step(), masked = step();
    assert.equal(masked.after.pc, 0x40645e);
    if (y === 3) {
      assert.deepEqual([source.a4, source.d0, source.d5 & 63], [0x200033a0, original ? 0xf9efbff7 : 0xf9efbef7, 4]);
      assert.equal(shifted.after.d0, original ? 0x0f9efbff : 0x0f9efbef);
      assert.deepEqual([masked.after.d0, masked.after.a5], [0x0f9e0000 | screenByte, 0x1a844]);
      assert.equal(word(0x40645e), 0x815d);
      assert.equal(word(0x1a844), 0);
      assert.deepEqual(pixel(), { address: 0x1a845, byte: 0, bit: 4, colour: "white" });
    }
    const store = step();
    if (y === 3) {
      assert.deepEqual(store.accesses.filter(a => a.kind === "write"), [
        { kind: "write", address: 0x1a844, value: 0 }, { kind: "write", address: 0x1a845, value: screenByte },
      ]);
      assert.deepEqual(pixel(), { address: 0x1a845, byte: screenByte, bit: 4, colour: firstDot });
    }
    for (let x = -1; x <= glyph.width; x++) {
      const ink = x >= 0 && x < glyph.width && glyph.dot(x, y).black;
      assert.equal(inspectMacPixel(machine, left + x, top + y).colour, ink ? "black" : "white", `F at (${x},${y})`);
    }
  }
}
