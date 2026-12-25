import assert from "node:assert/strict";
import { test } from "node:test";
import { XtIo } from "../../../../src/machines/8088/pc-xt/io.js";
import { xtOscillatorHz } from "../../../../src/machines/8088/pc-xt/clock.js";
import { xtSessions } from "../../../../site/interactive/xt-session.js";
import { encodeXtCheckpoint, decodeXtCheckpoint } from "../../../../site/interactive/xt-checkpoint.js";
import { describeXtSerial, sendXtMouse } from "../../../../site/interactive/xt-serial.js";

function configure(io: XtIo, modem = 11) {
  io.write(0x20, 0x13); io.write(0x21, 8); io.write(0x21, 9); io.write(0x21, 0xef);
  io.write(0xfb, 0x80); io.write(0xf8, 96); io.write(0xf9, 0);
  io.write(0xfb, 2); io.write(0xf9, 1); io.write(0xfc, modem);
}

const ticks = (us: number) => Math.ceil(us * xtOscillatorHz / 1_000_000);
function until(io: XtIo, us: number) { io.advanceOscillatorTicks(ticks(us) - io.clock.ticks); }

test("COM1 on all four XT boards honors 7N1 timing, OUT2, receive, PIC acknowledge and EOI separately", () => {
  for (const create of Object.values(xtSessions)) {
    const { io, ports } = create().machine;
    configure(io, 3);
    assert.equal(ports.readPort(0x3fc), 3);
    io.advanceOscillatorTicks(ticks(7500) - 1);
    assert.equal(ports.readPort(0x3fd), 0x60);
    io.advanceOscillatorTicks(1);
    assert.equal(ports.readPort(0x3fd), 0x61);
    assert.equal(ports.readPort(0x3fa), 4);
    assert.equal(io.irq, false);
    ports.writePort(0x3fc, 11);
    assert.ok(io.irq);
    assert.equal(io.acknowledge(), 12);
    assert.equal(io.interruptState().pic.levels & 16, 16);
    assert.equal(ports.readPort(0x3f8), 0x4d);
    assert.equal(io.interruptState().pic.levels & 16, 0);
    assert.equal(io.interruptState().pic.isr, 16);
    ports.writePort(0x20, 0x20);
    assert.equal(io.interruptState().pic.isr, 0);
    assert.throws(() => io.setInterruptLine(4, true), /COM1/);
    until(io, 15_000);
    assert.equal(io.irq, false, "OUT2 does not reset a powered mouse");
  }
});

test("XT mouse reports split long motion and retain both edges across a browser checkpoint", () => {
  const session = xtSessions.ega(), { io } = session.machine;
  configure(io);
  until(io, 7500); io.read(0xf8);
  io.moveMouse(200, -180, 1);
  io.moveMouse(0, 0, 0);
  until(io, 15_000);
  assert.equal(io.read(0xf8), 0x69);
  until(io, 18_750);
  const state = io.snapshot(), readout = describeXtSerial(io.serialState());
  assert.match(readout.link, /1200 baud · 7N1/);
  assert.equal(state.serial?.remainingUs, 3750);
  assert.match(readout.wire, /3F 00.*µs · 2 queued/);
  assert.deepEqual(io.snapshot(), state, "inspection does not acknowledge the UART");
  const encoded = encodeXtCheckpoint(session.snapshot());
  const restored = xtSessions.ega();
  restored.restore(decodeXtCheckpoint(encoded, "ega"));
  for (const board of [io, restored.machine.io]) {
    const bytes = [63, 0, 0x6d, 9, 12, 0x40, 0, 0];
    for (const [i, byte] of bytes.entries()) {
      until(board, (3 + i) * 7500);
      assert.equal(board.read(0xfd), 0x61);
      assert.equal(board.read(0xf8), byte);
    }
    assert.equal(board.serialState().remainingUs, 0);
  }
  assert.deepEqual(restored.machine.io.snapshot(), io.snapshot());
});

test("COM1 double-click moves first, then transmits four separate button edges", () => {
  const io = new XtIo(); configure(io);
  until(io, 7500); io.read(0xf8);
  sendXtMouse(io, -82, -27, "double");
  const report = [0x4e, 46, 37, 0x60, 0, 0, 0x40, 0, 0, 0x60, 0, 0, 0x40, 0, 0];
  for (const [i, byte] of report.entries()) {
    until(io, (i + 2) * 7500);
    assert.equal(io.read(0xf8), byte);
  }
  assert.equal(io.serialState().remainingUs, 0);
});

test("serial operation continues independently of the driver, including overrun and reset during motion", () => {
  const io = new XtIo(); configure(io);
  io.moveMouse(12, -5, 1);
  until(io, 30_000);
  assert.equal(io.read(0xfd), 0x63); assert.equal(io.read(0xf8), 59);
  io.moveMouse(127, 0, 0); until(io, 35_000);
  io.write(0xfc, 1); io.moveMouse(0, 0, 2);
  assert.equal(io.mousePowered, false);
  assert.equal(io.serialState().remainingUs, 0);
  io.write(0xfc, 3); until(io, 42_500);
  assert.equal(io.read(0xf8), 0x4d);
  io.write(0xfb, 3); io.moveMouse(4, 8, 0);
  until(io, 65_000);
  assert.equal(io.read(0xfd), 0x60, "wrong word length cannot decode the mouse");
  io.reset(); assert.equal(io.mousePowered, false);
  assert.deepEqual(io.serialState(), new XtIo().serialState());
});

test("a second loopback byte waits in THR for the first to clear the shift register", () => {
  const io = new XtIo(); configure(io, 0x1b);
  io.write(0xf8, 0xc1);
  assert.equal(io.read(0xfd), 0x20);
  io.write(0xf8, 0x42);
  assert.equal(io.read(0xfd), 0);
  until(io, 7499);
  const copy = new XtIo(io.snapshot());
  for (const board of [io, copy]) {
    until(board, 7500);
    assert.equal(board.read(0xfd), 0x21); assert.equal(board.read(0xf8), 0x41);
    until(board, 15000);
    assert.equal(board.read(0xfd), 0x61); assert.equal(board.read(0xf8), 0x42);
    assert.equal(board.irq, false);
  }
  assert.deepEqual(copy.snapshot(), io.snapshot());
});

test("pre-COM1 checkpoints load idle, while impossible wiring and report phases are rejected", () => {
  const io = new XtIo(), { serial, ...legacy } = io.snapshot();
  assert.deepEqual(new XtIo(legacy).snapshot(), io.snapshot());
  assert.throws(() => new XtIo({ ...legacy, serial: { ...serial!, remainingUs: 1 } }), /serial/);
  assert.throws(() => new XtIo({ ...legacy, pic: { ...legacy.pic, levels: 16 } }), /wiring/);
  for (const bad of [NaN, 1.5, Infinity]) assert.throws(() => io.moveMouse(bad, 0, 0));
  assert.throws(() => io.moveMouse(0, 0, 4));
});
