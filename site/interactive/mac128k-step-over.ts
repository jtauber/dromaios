import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { createInstructionDebugger } from "./instruction-debugger.js";
import { macCall, returnedToMacCaller, type MacCall } from "./mac128k-call-stack.js";
import { macStorage } from "./mac128k-inspection.js";

/** Run the selected call until the original caller regains control, including Pascal stack cleanup. */
export function stepOverMac128k(board: Mac128k, debug: ReturnType<typeof createInstructionDebugger>,
  lastStep: () => ReturnType<typeof stepMac128k>): void {
  const caller = board.cpu.snapshot(), overlay = board.via.overlay();
  let target: MacCall | undefined;
  debug.stepUntil(macStorage(caller.pc, overlay), at => {
    const record = lastStep(), { before, instruction } = record;
    if (!target) {
      // An interrupt or pending trace can run before the selected instruction gets its turn.
      if (before.pc !== caller.pc || before.a7 !== caller.a7 || before.flags.s !== caller.flags.s) return;
      if (!instruction) {
        if (record.outcome === "accepted" || ("exception" in record && record.exception?.source === "trace")) return;
        return "Exception entry";
      }
      const call = macCall(board, record, overlay);
      if (call === "unreadable") { debug.pause(at, "The auto-pop return address is outside inspectable RAM."); return; }
      if (!call) return "Stepped one instruction";
      target = call;
    }
    if (returnedToMacCaller(target, record, at.space)) return "Returned to caller";
  }, "over");
}
