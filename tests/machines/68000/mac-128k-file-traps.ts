import assert from "node:assert/strict";
import { createInstructionDebugger } from "../../../site/interactive/instruction-debugger.js";
import { macStorage } from "../../../site/interactive/mac128k-inspection.js";
import { Mac128kSession, type MacCheckpoint } from "../../../site/interactive/mac128k-session.js";
import { stepOverMac128k } from "../../../site/interactive/mac128k-step-over.js";
import { inspectMacTrapReturn, macTrapBreakpoint } from "../../../site/interactive/mac128k-toolbox.js";
import { finderToolbox } from "../../site/mac128k-toolbox-fixture.js";
import { macSession } from "./mac-128k-session.js";

/** Replay MacWrite's first data read from the same boundary, including the nested Sony request. */
export function verifyMemoSteps(original: Mac128kSession, start: MacCheckpoint) {
  const lab = new Mac128kSession(finderToolbox);
  lab.rom = original.rom;
  const debug = createInstructionDebugger();
  const location = () => macStorage(lab.board!.cpu.snapshot().pc, lab.board!.via.overlay());
  let record: ReturnType<typeof lab.step>;
  function run(kind: "breakpoint" | "over" | "out", breakpoint?: ReturnType<typeof macTrapBreakpoint>) {
    while (!debug.beforeStep(location, breakpoint)) {
      record = lab.step();
      debug.observeBoundary();
    }
    assert.equal(debug.stop?.kind, kind);
  }
  function over() {
    stepOverMac128k(lab.board!, debug, () => record);
    run("over");
  }
  function returned() {
    const cpu = lab.board!.cpu.snapshot();
    assert.equal(cpu.pc, 0xcacc);
    assert.deepEqual(cpu, original.board!.cpu.snapshot());
    assert.deepEqual(macSession(lab.board!).bytes(0x19e14, 20), macSession(original.board!).bytes(0x19e14, 20));
    assert.deepEqual(inspectMacTrapReturn(lab.board!, lab.calls.returnedTrap!, cpu.a7, finderToolbox).map(r => r.value),
      ["0 (noErr)", "$018950", "0 (noErr)", "20 bytes", "20 ($00000014)", "$019E14"]);
  }

  lab.restore(start);
  over();
  returned();
  const history = lab.calls.history.matching("files");
  assert.deepEqual(history.map(e => [e.frame.call.caller, e.inline, e.frame.status]),
    [[0xcaca, 0xa002, "returned"], [0x4045e4, 0xa402, "returned"]]);
  assert.deepEqual(history[0]!.arguments[1], { name: "ioRefNum", slot: 0x18968, value: "92 (file 8 on System Disk)", target: 0x10a6 });
  assert.deepEqual(history[1]!.arguments.map(r => r.value),
    ["$0003A4", "-5 (driver)", "$0012F8", "512 bytes", "1 (from start)", "230400 ($00038400)"]);
  assert.deepEqual(history[1]!.result.map(r => r.value), ["0 (noErr)", "$0003A4", "1 (in progress)"]);

  lab.restore(start);
  debug.run(location());
  run("breakpoint", macTrapBreakpoint(0xa402, finderToolbox.labels, () => lab.board!));
  assert.equal(location().address, 0x4045e4);
  over();
  assert.equal(location().address, 0x4045e6);
  assert.equal(lab.calls.returnedTrap?.trapOpcode, 0xa402);
  lab.restore(lab.capture());
  const frame = lab.calls.frames.find(f => f.call.caller === 0xcaca);
  assert.ok(frame);
  assert.equal(frame.call.parameterBlock, 0x18950);
  lab.calls.stepOut(lab.board!, debug, frame, finderToolbox.labels);
  run("out");
  returned();
}
