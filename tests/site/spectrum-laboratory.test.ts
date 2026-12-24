import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { romImages } from "../../src/machines/generated/z80/spectrum-48k.js";
import { renderSpectrumScreen } from "../../src/machines/z80/spectrum/display.js";
import { spectrumKeyRows } from "../../src/machines/z80/spectrum/keyboard.js";
import { readRomFile } from "../../site/interactive/rom-file.js";
import { spectrumRows, spectrumScreenKey } from "../../site/interactive/spectrum-input.js";
import { createSpectrumSession, readSpectrumStorage, spectrumCheckpoints } from "../../site/interactive/spectrum-session.js";
import { migrateSpectrumLayout, spectrumLayout, spectrumWorkspaceKey } from "../../site/interactive/spectrum-workspace.js";
import { closePanel, groups } from "../../site/interactive/workspace/layout.js";
import { decodeWorkspaceState, encodeWorkspaceState } from "../../site/interactive/workspace/state.js";
import { memoryStorage } from "../helpers/browser-storage.js";

const modifiers = { shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, isComposing: false };
const hostKey = (key: string) => spectrumScreenKey({ key, ...modifiers })!;

test("the new Spectrum tools join saved layouts without changing the open tabs", () => {
  const active = ["screen", "keyboard", "execution", "registers", "code", "memory", "rom", "states"];
  const additions = ["walkthrough", "debugger", "ula", "cassette"];
  const ids = [...active, ...additions];
  const layout = decodeWorkspaceState(encodeWorkspaceState(spectrumLayout), ids);
  assert.deepEqual(groups(layout).flatMap(group => group.panels).sort(), [...ids].sort());
  const storage = memoryStorage();
  storage.setItem("dromaios:workspace:spectrum:1", encodeWorkspaceState(additions.reduce(closePanel, layout)));
  migrateSpectrumLayout(storage, ids);
  const migrated = decodeWorkspaceState(storage.getItem(spectrumWorkspaceKey)!, ids);
  assert.deepEqual(groups(migrated).map(group => group.active).sort(), active.sort());
  assert.deepEqual(migrated, layout);
  const previous = memoryStorage();
  previous.setItem("dromaios:workspace:spectrum:2", encodeWorkspaceState(closePanel(closePanel(layout, "cassette"), "ula")));
  migrateSpectrumLayout(previous, ids);
  assert.deepEqual(decodeWorkspaceState(previous.getItem(spectrumWorkspaceKey)!, ids), closePanel(layout, "ula"));
});

test("Spectrum RAM is visible before a ROM is loaded", () => {
  const session = createSpectrumSession(null), machine = session.machine;
  machine.ram.write(0, 0x81); machine.ram.write(0xbfff, 0x23);
  machine.memory.read = () => { throw new Error("Inspection must not read the guest bus."); };
  assert.equal(readSpectrumStorage(machine, 0x3fff), undefined);
  assert.equal(readSpectrumStorage(machine, 0x4000), 0x81);
  assert.equal(readSpectrumStorage(machine, 0xffff), 0x23);
  assert.equal(session.ready, false);
  assert.throws(() => session.step(), /ROM/);
  assert.throws(() => createSpectrumSession(null, session.snapshot()), /ROM/);
});

test("all forty keycaps address distinct switches and host punctuation produces simultaneous chords", () => {
  const keys = spectrumRows.flat();
  assert.equal(new Set(keys).size, 40);
  assert.deepEqual([...spectrumKeyRows(keys)], Array(8).fill(31));
  assert.deepEqual(["p", "6", "*", "7", "Enter"].map(hostKey),
    [["P"], ["6"], ["Symbol Shift", "B"], ["7"], ["Enter"]]);
  assert.deepEqual(spectrumScreenKey({ ...modifiers, key: "*", shiftKey: true }), hostKey("*"));
  assert.deepEqual(spectrumScreenKey({ ...modifiers, key: "P", shiftKey: true }), ["Caps Shift", "P"]);
  assert.deepEqual(hostKey("Backspace"), ["Caps Shift", "0"]);
  assert.deepEqual(hostKey("ArrowLeft"), ["Caps Shift", "5"]);
  assert.deepEqual(hostKey("Escape"), ["Caps Shift", "Space"]);
  for (const key of ["metaKey", "altKey", "ctrlKey", "isComposing"]) {
    assert.equal(spectrumScreenKey({ ...modifiers, key: "p", [key]: true }), undefined);
  }
});

test("Spectrum input holds for three frames and allows an extra released frame between identical taps", () => {
  const { machine, keyboard } = createSpectrumSession(null);
  const phase = machine.ula.frameClocks() * 3;
  keyboard.send([hostKey("*"), hostKey("*")]);
  keyboard.beforeStep(); keyboard.afterStep(phase - 1); keyboard.beforeStep();
  assert.equal(machine.ports.readPort(0x7ffe), 0xad);
  keyboard.afterStep(3); keyboard.beforeStep();
  assert.equal(machine.ports.readPort(0x7ffe), 0xbf);
  assert.equal(keyboard.snapshot().remainingClocks, phase + machine.ula.frameClocks());
  keyboard.afterStep(phase); keyboard.beforeStep();
  assert.equal(machine.ports.readPort(0x7ffe), 0xbf);
  keyboard.afterStep(machine.ula.frameClocks()); keyboard.beforeStep();
  assert.equal(machine.ports.readPort(0x7ffe), 0xad);
  keyboard.release();
  assert.equal(keyboard.settled, true);
  assert.equal(machine.ports.readPort(0x7ffe), 0xbf);
});

test("held keys share switches across host keys and pointers until the last release", () => {
  const { machine, holds, reset } = createSpectrumSession(null);
  const read = () => machine.ports.readPort(0x5ffe); // P–Y and Space–B together
  holds.down("KeyO", hostKey("o"));
  holds.down(1, ["Space"]);
  assert.equal(machine.ports.readPort(0xdffe), 0xbd);
  assert.equal(machine.ports.readPort(0x7ffe), 0xbe);
  assert.equal(read(), 0xbc);
  holds.down(2, ["O"]);
  holds.up("KeyO");
  assert.equal(read(), 0xbc);
  holds.up(2);
  assert.equal(read(), 0xbe);
  holds.clear();
  assert.equal(read(), 0xbf);
  holds.down("KeyP", hostKey("p"));
  reset();
  assert.deepEqual(holds.keys, []);
  assert.equal(read(), 0xbf);
});

test("live holds coexist with timed taps but only the taps travel with a checkpoint", () => {
  const session = createSpectrumSession(null);
  const { machine, keyboard, holds } = session;
  const read = () => machine.ports.readPort(0x7ffe);
  holds.down("Space", ["Space"]);
  keyboard.send([hostKey("*")]);
  keyboard.beforeStep();
  assert.equal(read(), 0xac);
  const saved = session.snapshot();
  assert.deepEqual(saved.machine.ula.keys, spectrumKeyRows(["Symbol Shift", "B"]));
  assert.equal(read(), 0xac);
  keyboard.afterStep(3 * machine.ula.frameClocks());
  keyboard.beforeStep();
  assert.equal(read(), 0xbe);
  holds.clear();
  assert.equal(read(), 0xbf);
});

const romPath = process.env.SPECTRUM_ROM;
test("Sinclair BASIC prints 42 after reloading a browser checkpoint midway through Symbol Shift + B",
  { skip: !romPath && "Set SPECTRUM_ROM to the original 16 KiB 48.rom" }, async () => {
    const bytes = new Uint8Array(readFileSync(romPath!));
    const { image } = await readRomFile({ name: "48.rom", size: bytes.length, async arrayBuffer() { return bytes.buffer; } },
      romImages.firmware);
    const session = createSpectrumSession(image), storage = memoryStorage();
    const store = spectrumCheckpoints(() => storage);
    const frame = session.machine.ula.frameClocks();
    // At frame 101 the copyright screen is up. Queue all five taps in one host turn.
    while (session.machine.clock.ticks < 101 * frame) session.step();
    const copyright = session.snapshot();
    const legacy = JSON.parse(JSON.stringify(copyright));
    delete legacy.cassette;
    delete legacy.machine.joystick;
    delete legacy.machine.ula.playing;
    delete legacy.machine.ula.signal;
    assert.deepEqual(createSpectrumSession(image, legacy).snapshot(), copyright);
    const oldFlags = structuredClone(copyright);
    for (const bank of [legacy.machine.cpu, legacy.machine.cpu.alternate]) {
      delete bank.flags.x;
      delete bank.flags.y;
    }
    for (const bank of [oldFlags.machine.cpu, oldFlags.machine.cpu.alternate]) {
      Object.assign(bank.flags, { x: false, y: false });
    }
    assert.deepEqual(createSpectrumSession(image, legacy).snapshot(), oldFlags);
    legacy.machine.cpu.flags.x = true;
    assert.throws(() => createSpectrumSession(image, legacy), /flags.y/);
    await store.save("Copyright", copyright);
    session.keyboard.send(["p", "6", "*", "7", "Enter"].map(hostKey));
    while (session.machine.clock.ticks < 114 * frame) session.step();
    assert.deepEqual(session.keyboard.held, ["Symbol Shift", "B"]);
    await store.save("Multiplication", session.snapshot());
    const reopened = spectrumCheckpoints(() => storage);
    assert.deepEqual(reopened.names(), ["Copyright", "Multiplication"]);
    const state = await reopened.restore("Multiplication");
    assert.equal(state.machine.firmware, romImages.firmware.sha256);
    assert.throws(() => createSpectrumSession(image, { ...state, keyboard: { ...state.keyboard, pressed: false } }), /switches/);
    const replay = createSpectrumSession(image, state);
    for (const run of [session, replay]) {
      while (run.machine.clock.ticks < 145 * frame) run.step();
      assert.equal(run.keyboard.settled, true);
      assert.equal(createHash("sha256").update(renderSpectrumScreen(run)).digest("hex"),
        "97831c8a351160b4ff55bd52cde8e9cbf88fc9f2217846e3d6707849aea83bc4");
    }
    assert.deepEqual(replay.snapshot(), session.snapshot());
    const original = createSpectrumSession(image, await reopened.restore("Copyright"));
    assert.equal(createHash("sha256").update(renderSpectrumScreen(original)).digest("hex"),
      "bca0c2ddb0f3a6f1f6b0a76660d06ce8f67e8e85622a6d211e217e4870aa90df");
    assert.deepEqual(original.snapshot(), copyright);
  });
