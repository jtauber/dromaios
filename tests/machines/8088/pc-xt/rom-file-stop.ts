import assert from "node:assert/strict";
import { createXtDebugger } from "../../../../site/interactive/xt-debugger.js";
import { createXtDosCalls } from "../../../../site/interactive/xt-dos-services.js";
import type { XtFileCondition } from "../../../../site/interactive/xt-file-stops.js";
import { XtKeyboard } from "../../../../site/interactive/xt-keyboard.js";
import { stepXtSessionCpu, type XtMachine } from "../../../../site/interactive/xt-session.js";
import { xtRomGuide } from "../../../site/xt-inspection-fixture.js";

/** Attach to the live board with no history, as after a laboratory restore. */
export function runToFileByte(board: XtMachine, point: XtFileCondition) {
  const calls = createXtDosCalls(xtRomGuide.dos, address => address < board.ram.size ? board.ram.read(address) : undefined);
  const debug = createXtDebugger(() => board, undefined, calls), keyboard = new XtKeyboard();
  const step = () => stepXtSessionCpu(board, keyboard);
  try {
    debug.runToEvent(point);
    while (!debug.beforeStep()) debug.capture(step);
    assert.ok(debug.fileHit, debug.stop?.detail ?? point.path);
    return debug.fileHit;
  } finally { debug.dispose(); }
}
