import assert from "node:assert/strict";
import { test } from "node:test";
import { create8080AltairPanel } from "../../../src/machines/generated/8080/altair-panel.js";

test("the 64 KiB Altair has no aliasing, boots the reference image and preserves RAM and switches on reset", () => {
  const panel = create8080AltairPanel();
  // dromaios-altair 09e3fa0, loadKillTheBit. In particular JNZ returns to 0005, not 000F.
  assert.deepEqual(panel.snapshot().ram.slice(0, 28), [
    0x21, 0, 0, 0x16, 0x80, 0x7a, 0xd3, 0xff, 0xdb, 0xff, 0xaa, 0x57, 0xca, 0x1b, 0,
    0x2b, 0x7c, 0xb5, 0xc2, 5, 0, 0x7a, 7, 0x57, 0xc3, 5, 0, 0x76,
  ]);
  assert.equal(panel.ram.size, 65536);
  for (const [at, byte] of [[0x0fff, 0x42], [0x1000, 0x43], [0xffff, 0x44]] as const) panel.ram.write(at, byte);
  panel.sense.offer(0x80);
  for (let i = 0; i < 9; i++) panel.cpu.step();
  assert.equal(panel.cpu.snapshot().halted, true);
  panel.reset();
  assert.equal(panel.cpu.snapshot().pc, 0);
  assert.equal(panel.cpu.snapshot().halted, false);
  assert.deepEqual([0, 0x0fff, 0x1000, 0xffff].map(at => panel.ram.read(at)), [0x21, 0x42, 0x43, 0x44]);
  for (let port = 0; port < 256; port++) {
    panel.ports.writePort(port, 0x77);
    assert.equal(panel.ports.readPort(port), port === 255 ? 0x80 : 0xff);
  }
  assert.deepEqual(create8080AltairPanel(panel.snapshot()).snapshot(), panel.snapshot());
});
