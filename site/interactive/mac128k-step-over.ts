import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { createInstructionDebugger } from "./instruction-debugger.js";
import { macRamOffset, macStorage, ramWord } from "./mac128k-inspection.js";

/** Run the selected call until the original caller regains control, including Pascal stack cleanup. */
export function stepOverMac128k(board: Mac128k, debug: ReturnType<typeof createInstructionDebugger>,
  lastStep: () => ReturnType<typeof stepMac128k>): void {
  const caller = board.cpu.snapshot(), overlay = board.via.overlay();
  let target: { pc: number; space: string; stack: number } | undefined;
  debug.stepUntil(macStorage(caller.pc, overlay), at => {
    const record = lastStep(), { before, after, instruction } = record;
    if (!target) {
      // An interrupt or pending trace can run before the selected instruction gets its turn.
      if (before.pc !== caller.pc || before.a7 !== caller.a7 || before.flags.s !== caller.flags.s) return;
      if (!instruction) {
        if (record.outcome === "accepted" || ("exception" in record && record.exception?.source === "trace")) return;
        return "Exception entry";
      }
      const bytes = instruction.bytes, opcode = (bytes[0]! << 8) | bytes[1]!;
      const subroutine = !record.exception && ((opcode & 0xffc0) === 0x4e80 || (opcode & 0xff00) === 0x6100); // JSR or BSR
      const toolbox = (opcode & 0xf800) === 0xa800 && record.exception?.source === "line-a";
      if (!toolbox && !subroutine) return "Stepped one instruction";

      let pc = (before.pc + bytes.length) >>> 0, stack = before.a7;
      if (toolbox && (opcode & 0x0400)) {
        // An auto-pop trap returns directly to the caller of the glue routine.
        const high = macRamOffset(board, stack, 2), low = macRamOffset(board, stack + 2, 2);
        if (high === undefined || low === undefined) {
          debug.pause(at, "The auto-pop return address is outside inspectable RAM."); return;
        }
        pc = ramWord(board, high) * 0x10000 + ramWord(board, low);
        stack = (stack + 4) >>> 0;
      }
      target = { pc, stack, space: macStorage(pc, overlay).space };
    }
    // A nested invocation can visit the same PC while its return address is still on the stack.
    if (after.pc === target.pc && at.space === target.space && after.flags.s === caller.flags.s
      && ((after.a7 - target.stack) | 0) >= 0) return "Returned to caller";
  }, "over");
}
