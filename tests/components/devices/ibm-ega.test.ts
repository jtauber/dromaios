import assert from "node:assert/strict";
import { test } from "node:test";
import { IbmEga, type EgaMemoryWrite } from "../../../src/components/devices/ibm-ega.js";
import { egaRgb } from "../../../src/machines/8088/pc-xt/video.js";

test("EGA exposes the four monitor switches and switches the active CRTC/status ports", () => {
  const ega = new IbmEga();
  for (let sw = 0; sw < 4; sw++) {
    ega.writePort(0x3c2, 1 | (sw << 2));
    assert.equal((ega.readPort(0x3c2) >> 4) & 1, [1, 0, 0, 1][sw]);
  }
  ega.writePort(0x3c0, 0x22);
  assert.equal(ega.readPort(0x3ba), 0xff); // Inactive status port leaves the flip-flop alone.
  ega.writePort(0x3c1, 0x2a); assert.equal(ega.colour(2), 0x2a);
  ega.writePort(0x3c0, 1); ega.readPort(0x3da);
  ega.writePort(0x3c0, 0x23); ega.writePort(0x3c0, 0x3f); assert.equal(ega.colour(3), 63);
});

test("EGA routes text and uploaded glyphs into distinct planes and restores the CPU read latches", () => {
  const ega = new IbmEga();
  function reg(port: number, index: number, value: number) { ega.writePort(port, index); ega.writePort(port + 1, value); }
  assert.equal(ega.read(0x18000), 0xff);
  assert.equal(ega.readPlaneAddress(0x18000), undefined);
  ega.writePort(0x3c2, 3);
  reg(0x3c4, 2, 3); reg(0x3c4, 4, 3); reg(0x3ce, 5, 0x10); reg(0x3ce, 6, 0x0e); reg(0x3ce, 8, 255);
  const writes: EgaMemoryWrite[] = [];
  const detach = ega.observePlaneWrites(0, write => writes.push(write));
  ega.write(0x18000, 65); ega.write(0x18001, 7);
  detach();
  assert.deepEqual(writes.map(w => [w.address, w.offset, w.enabledPlanes, w.before, w.after]), [
    [0x18000, 0, 1, [0, 0, 0, 0], [65, 0, 0, 0]],
    [0x18001, 0, 2, [65, 0, 0, 0], [65, 7, 0, 0]],
  ]);
  assert.deepEqual([ega.character(0, 0), ega.attribute(0, 0), ega.read(0x18001), ega.read(0)], [65, 7, 7, 255]);
  reg(0x3ce, 4, 2);
  assert.deepEqual(ega.readPlaneAddress(0x18012), { plane: 2, offset: 9 });
  assert.deepEqual(ega.readPlaneAddress(0x18013), { plane: 3, offset: 9 });
  assert.equal(ega.readPlaneAddress(0x12), undefined); // Outside the selected B8000 window.
  reg(0x3c4, 2, 4); reg(0x3c4, 4, 7); reg(0x3ce, 5, 0); reg(0x3ce, 6, 4); reg(0x3ce, 4, 2);
  ega.write(65 * 32 + 2, 0x5a);
  assert.equal(ega.glyph(65, 7, 2), 0x5a);
  ega.read(65 * 32 + 2); ega.peek(0); // Inspection must preserve the previous CPU read.
  assert.deepEqual(ega.readPlaneAddress(0), { plane: 2, offset: 0 });
  reg(0x3ce, 5, 8); // Colour comparison returns a match mask assembled from the planes.
  assert.equal(ega.readPlaneAddress(0), undefined);
  reg(0x3ce, 5, 0);
  const copy = new IbmEga(ega.snapshot());
  copy.writePort(0x3ce, 5); copy.writePort(0x3cf, 1); // Write the latch contents into another address.
  copy.write(0xffff, 0); assert.equal(copy.peek(0xffff), 0x5a);
  assert.equal(ega.peek(0xffff), 0);
});

test("the raster and diagnostic mux see the same glyph, palette and CRTC page", () => {
  const ega = new IbmEga();
  function reg(port: number, index: number, value: number) { ega.writePort(port, index); ega.writePort(port + 1, value); }
  ega.writePort(0x3c2, 3);
  // Two 8-dot characters per scan line, one visible. Two visible scans followed by retrace.
  for (const [index, value] of [[0, 0], [1, 0], [6, 2], [9, 1], [10, 32], [13, 1],
    [0x10, 2], [0x11, 3], [0x12, 1], [0x13, 1]] as const) reg(0x3d4, index, value);
  reg(0x3c4, 1, 1); reg(0x3c4, 2, 4); reg(0x3c4, 4, 7);
  reg(0x3ce, 6, 4); reg(0x3ce, 8, 255);
  ega.write(65 * 32, 0x80);
  reg(0x3c4, 2, 3); reg(0x3c4, 4, 3); reg(0x3ce, 5, 0x10); reg(0x3ce, 6, 0x0e);
  ega.write(0x18002, 65); ega.write(0x18003, 1);
  reg(0x3c0, 0x21, 4); reg(0x3c0, 0x32, 0x0f); // Palette 1 drives primary red, mapped to diagnostic bit 5.
  assert.equal(ega.textEnabled, true); assert.equal(ega.character(0, 0), 65);
  assert.equal(ega.pixel(0, 0), 4); assert.equal(ega.pixel(1, 0), 0);
  assert.equal(ega.readPort(0x3da) & 0x39, 0x20);
  ega.advanceOscillatorTicks(8); assert.equal(ega.readPort(0x3da) & 0x39, 1);
  ega.advanceOscillatorTicks(24); assert.equal(ega.readPort(0x3da) & 0x39, 9);
  const restored = new IbmEga(ega.snapshot());
  assert.equal(restored.readPort(0x3da), ega.readPort(0x3da));
});

test("planar scanout follows the CRTC page and stride; CPU writes use the latches and plane masks", () => {
  const ega = new IbmEga();
  function reg(port: number, index: number, value: number) { ega.writePort(port, index); ega.writePort(port + 1, value); }
  ega.writePort(0x3c2, 3);
  reg(0x3c4, 1, 1); reg(0x3c4, 4, 6); reg(0x3ce, 6, 5); reg(0x3ce, 8, 255);
  for (const [i, v] of [[1, 39], [0x12, 199], [0x13, 20], [0x17, 0xe3], [0x18, 255]] as const) reg(0x3d4, i, v);
  reg(0x3c0, 0x30, 1); reg(0x3c0, 0x32, 15); reg(0x3c0, 0x27, 42);
  assert.ok(ega.graphicsSupported);
  for (const [p, byte] of [0x55, 0x33, 0x0f, 0].entries()) {
    reg(0x3c4, 2, 1 << p); ega.write(40, byte); // Row 1, eight pixels numbered 0 through 7.
  }
  const indices = (y: number) => Array.from({ length: 8 }, (_, x) => ega.graphicsIndex(x, y));
  assert.deepEqual(indices(1), [0, 1, 2, 3, 4, 5, 6, 7]); assert.equal(ega.pixel(7, 1), 42);
  reg(0x3c4, 2, 15); reg(0x3ce, 5, 1); ega.read(40); ega.write(0x8000, 0); // Copy the four latches.
  assert.deepEqual(indices(0), Array(8).fill(0));
  reg(0x3d4, 0x0c, 0x80); assert.deepEqual(indices(0), [0, 1, 2, 3, 4, 5, 6, 7]);
  reg(0x3c0, 0x32, 3); assert.equal(ega.pixel(7, 0), ega.colour(3)); // Disable planes 2 and 3 only for display.
  reg(0x3c0, 0x33, 2); // Pan two dots; screen x=5 now takes bit 0 of the copied bytes.
  assert.deepEqual(ega.inspectGraphicsPixel(5, 0), {
    offset: 0x8000, bit: 0, planeBytes: [0x55, 0x33, 0x0f, 0], index: 7, paletteIndex: 3, pins: ega.colour(3),
  });
  reg(0x3c4, 2, 1); reg(0x3ce, 5, 0); reg(0x3ce, 3, 0x19); reg(0x3ce, 8, 0xf0);
  const writes: EgaMemoryWrite[] = [];
  const detach = ega.observePlaneWrites(0x8000, write => writes.push(write));
  ega.read(0x8000); ega.peek(0); ega.write(0x8000, 0x81);
  detach();
  assert.deepEqual(writes, [{ address: 0x8000, offset: 0x8000, value: 0x81, writeMode: 0, enabledPlanes: 1, bitMask: 0xf0,
    before: [0x55, 0x33, 0x0f, 0], after: [0x95, 0x33, 0x0f, 0] }]);
  assert.equal(ega.peek(0x8000), 0x95); // Rotate 81 right once, XOR the latched 55, preserve its low nibble.
  assert.equal(ega.peek(40), 0x55);
});

test("the mode 10h CRTC counts all 350 lines, wraps the plane address and rejects split screens", () => {
  const ega = new IbmEga();
  function reg(port: number, index: number, value: number) { ega.writePort(port, index); ega.writePort(port + 1, value); }
  const crt = (index: number, value: number) => reg(0x3d4, index, value);
  // IBM 09/13/84 ROM, INT 10h with AX=0010. Both display end and line compare use the overflow register.
  ega.writePort(0x3c2, 0xa7);
  reg(0x3c4, 1, 1); reg(0x3c4, 2, 15); reg(0x3c4, 4, 6);
  reg(0x3ce, 6, 5); reg(0x3ce, 8, 255);
  crt(0, 0x5b); crt(1, 0x4f); crt(6, 0x6c); crt(7, 0x1f);
  crt(0x12, 0x5d); crt(0x13, 0x28); crt(0x17, 0xe3); crt(0x18, 0xff);
  reg(0x3c0, 0x30, 1); reg(0x3c0, 0x32, 15); reg(0x3c0, 0x2f, 0x28);
  assert.deepEqual([ega.graphicsSupported, ega.displayWidth, ega.displayLines, ega.rgbiOutput], [true, 640, 350, false]);
  // 93 character clocks of eight dots at 16.257 MHz round to 655 XT oscillator ticks.
  ega.advanceOscillatorTicks(349 * 655);
  assert.equal(ega.readPort(0x3da) & 1, 0);
  ega.advanceOscillatorTicks(655);
  assert.equal(ega.readPort(0x3da) & 1, 1);
  ega.write(0x6d5f, 1);
  const saved = ega.snapshot();
  assert.deepEqual(ega.inspectGraphicsPixel(639, 349), {
    offset: 0x6d5f, bit: 0, planeBytes: [1, 1, 1, 1], index: 15, paletteIndex: 15, pins: 0x28,
  });
  assert.equal(ega.inspectGraphicsPixel(638, 349)?.index, 0);
  assert.throws(() => ega.inspectGraphicsPixel(640, 349), RangeError);
  assert.throws(() => ega.inspectGraphicsPixel(639, 350), RangeError);
  assert.deepEqual(ega.snapshot(), saved);
  crt(0x0c, 0xff); crt(0x0d, 0xff);
  assert.equal(ega.inspectGraphicsPixel(8, 0)?.offset, 0);
  crt(0x18, 0x5d); assert.ok(ega.graphicsSupported); // Split after the final line.
  crt(0x18, 0x5c); assert.ok(!ega.graphicsSupported);
  crt(0x18, 0xff); crt(7, 0x0f); assert.ok(!ega.graphicsSupported); // Split at 255.
  crt(7, 0x1d); assert.equal(ega.displayLines, 94); assert.ok(!ega.graphicsSupported);
});

test("the 5154 uses the secondary green pin for RGBI intensity at 200 lines", () => {
  assert.deepEqual(egaRgb(6, true), [170, 85, 0]); // Brown
  assert.deepEqual(egaRgb(6, false), [170, 170, 0]);
  assert.deepEqual(egaRgb(0x17, true), [255, 255, 255]);
  assert.deepEqual(egaRgb(0x17, false), [170, 255, 170]);
  assert.deepEqual(egaRgb(0x28, true), [0, 0, 0]); // Secondary red and blue do not drive this mode.
});

test("EGA mode 04h shifts four dot pairs per byte and alternates the two CGA scan-line banks", () => {
  const ega = new IbmEga();
  function reg(port: number, index: number, value: number) { ega.writePort(port, index); ega.writePort(port + 1, value); }
  ega.writePort(0x3c2, 3);
  reg(0x3c4, 1, 0x0b); reg(0x3c4, 2, 3); reg(0x3c4, 4, 2);
  reg(0x3ce, 5, 0x30); reg(0x3ce, 6, 0x0f); reg(0x3ce, 8, 255);
  for (const [i, v] of [[1, 39], [9, 1], [0x12, 199], [0x13, 20], [0x17, 0xa2], [0x18, 255]] as const) reg(0x3d4, i, v);
  reg(0x3c0, 0x30, 1); reg(0x3c0, 0x32, 3);
  for (const [i, pins] of [0, 18, 20, 22].entries()) reg(0x3c0, 0x20 + i, pins);
  assert.ok(ega.graphicsSupported);
  ega.write(0x18000, 0x1b); ega.write(0x18001, 0xe4);
  ega.write(0x1a000, 0xc0); ega.write(0x18050, 0x40); ega.write(0x1bf3f, 2);
  assert.deepEqual(Array.from({ length: 8 }, (_, x) => ega.pixel(x, 0)), [0, 18, 20, 22, 22, 20, 18, 0]);
  assert.deepEqual([ega.pixel(0, 1), ega.pixel(0, 2), ega.pixel(319, 199)], [22, 18, 20]);
  assert.deepEqual(ega.inspectGraphicsPixel(319, 199), {
    offset: 0x1f9f, bit: 0, packed: { plane: 1, lowBit: 0 }, planeBytes: [0, 2, 0, 0], index: 2, paletteIndex: 2, pins: 20,
  });
  // The font in the upper planes can contribute bits but the BIOS masks them off.
  reg(0x3c4, 2, 12); ega.write(0x18000, 0xff); ega.write(0x18001, 0x80);
  assert.equal(ega.graphicsIndex(0, 0), 12); assert.equal(ega.pixel(0, 0), 0);
  assert.equal(ega.graphicsIndex(4, 0), 11); assert.equal(ega.pixel(4, 0), 22);
  assert.deepEqual(new IbmEga(ega.snapshot()).inspectGraphicsPixel(4, 0), ega.inspectGraphicsPixel(4, 0));
  reg(0x3d4, 9, 0); assert.ok(!ega.graphicsSupported);
});
