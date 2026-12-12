import assert from "node:assert/strict";
import { test } from "node:test";
import { renderMac128kScreen, stepMac128k, type MacSoundObserver } from "../../../src/machines/68000/mac-128k/board.js";
import { macViaHz } from "../../../src/machines/68000/mac-128k/timing.js";
import { createClockPacing } from "../../../site/interactive/clock-pacing.js";
import { createExecutionController } from "../../../site/interactive/execution-controller.js";
import { createExecutionIntervals } from "../../../site/interactive/execution-intervals.js";
import { createInstructionDebugger } from "../../../site/interactive/instruction-debugger.js";
import { macStopMatches, macStorage } from "../../../site/interactive/mac128k-inspection.js";
import { stepOverMac128k } from "../../../site/interactive/mac128k-step-over.js";
import { inspectMacTrapArguments, macToolboxBreakpoint, macToolboxCatalogue } from "../../../site/interactive/mac128k-toolbox.js";
import { create68000Mac128k } from "../../../src/machines/generated/68000/mac-128k.js";
import { restoreMac128k } from "../../../src/machines/68000/mac-128k/checkpoint.js";
import type { Mac128kSession, MacCheckpoint } from "../../../site/interactive/mac128k-session.js";
import { bootToFinder } from "./mac-128k-lab.js";
import { checkPageTwo, openNotePad } from "./mac-128k-note-pad.js";
import { macSession, originalFirmware, systemDisk, systemMedia } from "./mac-128k-session.js";

test("the speaker scans even RAM bytes on both pages, including with an empty drive", () => {
  const board = create68000Mac128k({ firmware: null });
  const { via, ram } = board;
  via.write(3, 0x1f); // Drive the overlay, sound page and volume pins.
  via.write(15, 0x0f); // RAM at zero, main sound page, full volume.
  ram.write(0, 0x60); ram.write(1, 0xfe); // BRA.S to itself.
  const samples: number[] = [];
  function run(steps: number): void {
    for (let i = 0; i < steps; i++) stepMac128k(board, undefined, value => samples.push(value));
  }
  run(35);
  assert.deepEqual(samples, []);
  run(1); // The first scan crosses 352 master clocks; PB7 is still an input.
  assert.deepEqual(samples, [0]);
  via.write(2, 0x80);
  ram.write(0x1fd02, 0xff); ram.write(0x1fd03, 0x11);
  run(35);
  assert.equal(samples.at(-1), 127 / 128);
  via.write(15, 0); // Alternate buffer, lowest gain.
  ram.write(0x1a104, 0); ram.write(0x1a105, 0xfe);
  run(35);
  assert.equal(samples.at(-1), -0.1);
  via.write(0, 0x80);
  run(35);
  assert.equal(samples.at(-1), 0);
  via.write(0, 0); via.write(15, 7);
  ram.write(0x1a100, 0xc0);
  run(13_060 - 141); // One frame plus one row, irrespective of page switches or muting.
  assert.equal(samples.length, 371);
  assert.equal(samples.at(-1), 0.5);
});

test("CA1 rises after 342 visible lines, then every 370 sound samples, including across restore", () => {
  const board = create68000Mac128k({ firmware: null });
  board.via.write(3, 0x10); board.via.write(15, 0); // RAM at zero, no speaker or interrupt enables.
  board.ram.write(0, 0x60); board.ram.write(1, 0xfe);
  function scan(machine: typeof board, periods: number) {
    const pulses: number[][] = [];
    let samples = 0;
    const listen = () => { samples++; };
    for (let i = 1; i <= periods; i++) {
      stepMac128k(machine, undefined, listen);
      if (machine.via.read(13) & 2) {
        pulses.push([i, samples, machine.raster.line(), machine.raster.phase()]);
        machine.via.write(13, 2);
      }
    }
    return pulses;
  }
  assert.deepEqual(scan(board, 12_038), []); // Four processor clocks before the first blank.
  const snapshot = board.snapshot(), { raster, iwm, ...devices } = snapshot;
  assert.deepEqual(raster, { line: 341, phase: 348 });
  const expected = [[1, 1, 342, 6], [13_025, 371, 342, 6], [26_049, 741, 342, 6]];
  // A checkpoint from the separate-timer lab stored this same phase in the disk controller.
  const older = { ...devices, iwm: { ...iwm, line: raster.line, linePhase: raster.phase } };
  for (const machine of [board, restoreMac128k(null, snapshot), restoreMac128k(null, older)]) {
    assert.deepEqual(scan(machine, 26_049), expected);
  }
  assert.deepEqual(board.raster.snapshot(), { line: 342, phase: 6 });
});

const toolbox = macToolboxCatalogue([{ opcode: 0xa9c8, name: "_SysBeep", arguments: [
  { name: "duration", offset: 0, size: 2, representation: "signed word in ticks" },
] }]);
const stopOnBeep = (lab: Mac128kSession) => macToolboxBreakpoint(0xa9c8, toolbox.labels, () => lab.board!);

function replayBeep(lab: Mac128kSession, start: MacCheckpoint, action: "over" | "out" | "target") {
  lab.restore(start);
  const board = lab.board!, debug = createInstructionDebugger(200_000);
  board.via.setKey(9, false);
  let cpu = board.cpu.snapshot(), record: ReturnType<typeof lab.step>, interrupts = 0;
  const location = () => macStorage(cpu.pc, board.via.overlay());
  if (action === "over") {
    assert.equal(cpu.pc, 0x013c1c);
    stepOverMac128k(board, debug, () => record);
  } else if (action === "out") {
    assert.deepEqual([cpu.pc, cpu.d3], [0x40025c, 5]);
    const frame = lab.calls.frames.find(frame => frame.call.trapOpcode === 0xa9c8 && frame.call.caller === 0x013c1c);
    assert.ok(frame);
    assert.equal(frame.call.returnPc, 0x013c1e);
    lab.calls.stepOut(board, debug, frame);
  } else {
    const stop = { label: "Return to Note Pad after the beep", description: "", application: "Finder",
      address: 0x013c1e, space: "ram", instruction: [0x4e, 0x75] } as const;
    debug.runTo(location(), stop.address, stop.space, { when: () => macStopMatches(board, stop, { cpu }) });
  }
  const samples: number[] = [];
  const listen = (sample: number) => { samples.push(Math.fround(sample)); };
  const breakpoint = action === "over" ? stopOnBeep(lab) : undefined;
  while (!debug.beforeStep(location, breakpoint)) {
    record = lab.step(undefined, listen); cpu = record.after; debug.observeBoundary();
    if (record.outcome === "accepted") interrupts++;
  }
  assert.equal(debug.stop?.kind, action);
  assert.equal(cpu.pc, 0x013c1e);
  assert.ok(interrupts > 0 && samples.some(s => s > 0) && samples.some(s => s < 0));
  return { cpu, screen: renderMac128kScreen(board), samples, periods: lab.clock.ticks, interrupts };
}

test("Step over and Step out match the named _SysBeep return, including paced replays from mid-beep",
  systemMedia, async () => {
    const disk = systemDisk(), lab = bootToFinder(await originalFirmware(), "system1.img", disk);
    const { driver, readOnly } = openNotePad(lab, disk, false);
    const board = lab.board!, { ram, via } = board, { word } = macSession(board);
    assert.equal(ram.read(readOnly), 1);
    const diskSpeedBytes = () => Uint8Array.from({ length: 370 }, (_, i) => ram.read(0x1fd01 + 2 * i));
    const spindle = diskSpeedBytes();
    const pcm: number[] = [], firstStores: number[][] = [], gates: boolean[] = [];
    let trap: MacCheckpoint | undefined, checkpoint: MacCheckpoint | undefined, split = 0, midpoint = 0, audible = 0, calls = 0;
    let returned: { cpu: ReturnType<typeof board.cpu.snapshot>; screen: Uint8Array; samples: number[]; periods: number } | undefined;
    const listen: MacSoundObserver = (sample, enabled) => {
      pcm.push(Math.fround(sample));
      if (enabled) audible++;
      else assert.equal(sample, 0);
    };
    via.setKey(9, true); // H on the M0110.
    const debug = createInstructionDebugger(), breakpoint = stopOnBeep(lab);
    const steps = 165_000;
    for (let i = 0; i < steps; i++) {
      const { before, after, accesses } = lab.step(undefined, listen);
      if (!trap && debug.beforeStep(macStorage(after.pc, via.overlay()), breakpoint)) {
        assert.deepEqual(debug.stop, { kind: "breakpoint", location: { space: "ram", address: 0x013c1c }, detail: "_SysBeep $A9C8" });
        assert.equal(word(after.a7), 10);
        assert.deepEqual(inspectMacTrapArguments(board, word(after.pc), after.a7, toolbox),
          [{ name: "duration", value: "10 ticks", slot: after.a7 }]);
        assert.equal(via.speakerEnabled(), false);
        via.setKey(9, false); // Release H at the trap, as in the laboratory walkthrough.
        trap = lab.capture();
      }
      if (before.pc === driver + 0x3ae) {
        assert.deepEqual([word(before.pc), word(before.a7)], [0xa9c8, 10]);
        calls++;
      }
      if (before.pc === 0x4001f4 || before.pc === 0x400266) gates.push(via.speakerEnabled());
      if (before.pc === 0x400238 && firstStores.length < 3) {
        const write = accesses.find(access => access.kind === "write");
        assert.ok(write?.kind === "write");
        firstStores.push([write.address, write.value]);
        assert.equal(ram.read(write.address & 0x1ffff), write.value);
      }
      if (after.pc === 0x40025c && after.d3 === 5) {
        assert.ok(via.speakerEnabled());
        checkpoint = lab.capture(); split = pcm.length; midpoint = i;
      }
      if (after.pc === driver + 0x3b0) {
        assert.ok(checkpoint && !returned);
        assert.deepEqual([after.pc, word(after.pc)], [0x013c1e, 0x4e75]);
        returned = { cpu: board.cpu.snapshot(), screen: renderMac128kScreen(board), samples: pcm.slice(split), periods: i - midpoint };
      }
    }
    assert.deepEqual([calls, gates], [1, [true, false]]);
    assert.deepEqual(firstStores, [[0x7fd00, 0xfa], [0x7fd02, 0xbd], [0x7fd04, 0x43]]);
    assert.deepEqual(diskSpeedBytes(), spindle);
    assert.ok(audible > 3700 && audible < 4400);
    assert.ok(checkpoint && checkpoint.hardware.raster.phase !== 0);
    checkPageTwo(lab, false);
    assert.ok(returned && returned.samples.some(s => s < 0) && returned.samples.some(s => s > 0));
    const measurements = createExecutionIntervals(() => lab.clock);
    for (const normal of [true, false]) {
      lab.restore(checkpoint);
      assert.equal(measurements.update(false).marker, undefined);
      measurements.mark();
      const samples: number[] = [], listen = (sample: number) => { samples.push(Math.fround(sample)); };
      let pc = lab.board!.cpu.snapshot().pc, now = 0, batch: () => void;
      const run = createExecutionController({
        step() { pc = lab.step(undefined, listen).after.pc; return pc; },
        canStep: () => true, pauseBeforeStep: () => pc === 0x013c1e, batchSize: 10_000,
        schedule(callback) { batch = callback; return () => {}; }, onChange() {},
      });
      if (normal) run.setPacing(createClockPacing({ ticks: () => lab.clock.ticks, hertz: macViaHz, now: () => now }));
      run.run(); batch!();
      assert.equal(run.steps, normal ? 0 : 10_000, "only Normal waits for host time");
      while (run.running) {
        assert.ok(++now < 200, "Note Pad should regain control within 200 batches");
        batch!();
      }
      assert.equal(run.error, undefined);
      assert.deepEqual(measurements.update(false).marker, { at: 0, clocks: returned.periods });
      assert.deepEqual(lab.board!.cpu.snapshot(), returned.cpu);
      assert.deepEqual(renderMac128kScreen(lab.board!), returned.screen);
      assert.deepEqual(samples, returned.samples);
      assert.equal(lab.board!.via.speakerEnabled(), false);
      assert.deepEqual(Buffer.from(lab.board!.iwm.exportImage()), disk);
    }
    assert.ok(trap);
    assert.deepEqual(replayBeep(lab, trap, "over"), replayBeep(lab, trap, "target"));
    const out = replayBeep(lab, checkpoint, "out");
    assert.deepEqual(out, replayBeep(lab, checkpoint, "target"));
    assert.deepEqual(out.samples, returned.samples);
    assert.equal(out.periods, returned.periods);
    // This fresh boot reaches the midpoint at a different raster phase from the saved laboratory run.
    assert.deepEqual([out.periods, out.samples.length, out.interrupts], [64_550, 1_834, 5]);
  });
