import assert from "node:assert/strict";
import { test } from "node:test";
import { createSpectrumJoystick } from "../../site/interactive/spectrum-joystick.js";
import { createSpectrumSession } from "../../site/interactive/spectrum-session.js";
import { standardGamepad } from "../helpers/gamepad.js";

test("Spectrum joystick keys leave the keyboard matrix alone and only the connection survives a save", () => {
  const session = createSpectrumSession(null);
  const { joystick, ports } = session.machine;
  const input = createSpectrumJoystick(() => joystick);
  assert.equal(input.key("ArrowLeft", true), false);
  joystick.connect();
  assert.equal(input.key("N", true), false);
  assert.ok(input.key("ArrowLeft", true));
  input.key("ArrowUp", true);
  input.key(" ", true);
  assert.equal(ports.readPort(31), 26);
  assert.equal(ports.readPort(0x7ffe) & 31, 31);
  assert.deepEqual(session.snapshot().machine.joystick, { connected: true, contacts: 0 });
  assert.equal(ports.readPort(31), 26);
  input.key("ArrowRight", true);
  assert.equal(ports.readPort(31), 24);
  input.key("ArrowLeft", false);
  assert.equal(ports.readPort(31), 25);
  input.clear();
  assert.equal(ports.readPort(31), 0);
});

test("Kempston waits for a neutral standard controller after pause or reconnection", () => {
  const { joystick, ports } = createSpectrumSession(null).machine;
  joystick.connect();
  const input = createSpectrumJoystick(() => joystick);
  const fire = standardGamepad([0.8, -0.8], [0]);
  for (const release of [input.clear, () => input.poll([])]) {
    input.poll([fire]);
    assert.equal(ports.readPort(31), 0);
    input.poll([standardGamepad([0.1, 0.1])]);
    input.poll([fire]);
    assert.equal(ports.readPort(31), 25);
    input.poll([standardGamepad([1, 0], [13, 14])]);
    assert.equal(ports.readPort(31), 6);
    release();
    assert.equal(ports.readPort(31), 0);
  }
});
