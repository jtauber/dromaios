import assert from "node:assert/strict";
import type { create8088PcXtEgaFixed } from "../../../../src/machines/generated/8088/pc-xt-ega-fixed.js";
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

/** Repeated sector numbers catch successive commits to the same directory. */
export function runToSectors(board: ReturnType<typeof create8088PcXtEgaFixed>, ...sectors: number[]) {
  const calls = createXtDosCalls(xtRomGuide.dos, address => address < board.ram.size ? board.ram.read(address) : undefined);
  const debug = createXtDebugger(() => board, undefined, calls), keyboard = new XtKeyboard();
  const step = () => stepXtSessionCpu(board, keyboard);
  try {
    const stops = sectors.map(sector => {
      debug.sectors.stop = { sector };
      debug.run();
      for (let i = 0; i < 2_000_000 && !debug.beforeStep(); i++) debug.capture(step);
      assert.equal(debug.stop?.kind, "event", debug.stop?.detail ?? `No commit to sector ${sector}`);
      const write = debug.sectors.history[0]!;
      assert.equal(write.sector, sector);
      return write;
    });
    const view = board.io.inspectFixedDisk()!;
    return stops.map(write => Buffer.from(debug.sectors.imageAfter(view, write)!.buffer));
  } finally { debug.dispose(); }
}
