import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import { macEventFields, macRamOffset, ramPointer } from "./mac128k-inspection.js";
import { macTrapStackPrefix } from "./mac128k-toolbox.js";

type EventCall = { returnPc: number; recordPointer: number };
export type MacDeliveredEvent = ReturnType<typeof macEventFields> & { address: number; returnPc: number };

/** Match each Pascal call to its return before the caller reuses the result or EventRecord. */
export class MacEventDelivery {
  #calls = new Map<number, EventCall>();
  last?: MacDeliveredEvent;

  observe(board: Mac128k, { before, after, instruction }: ReturnType<typeof stepMac128k>): void {
    const bytes = instruction?.bytes;
    if (bytes?.[1] === 0x70 && (bytes[0] === 0xa9 || bytes[0] === 0xad)) {
      // The auto-pop stub has a JSR return address above the Pascal arguments.
      // The inline trap resumes at the following word.
      const prefix = macTrapStackPrefix((bytes[0] << 8) | bytes[1]);
      const stack = macRamOffset(board, before.a7, prefix + 8);
      if (stack !== undefined) {
        const returnPc = prefix ? ramPointer(board, stack) : (before.physicalPc + 2) & 0xffffff;
        const recordPointer = ramPointer(board, stack + prefix);
        const resultSp = (before.a7 + prefix + 6) & 0xffffff;
        this.#calls.set(resultSp, { returnPc, recordPointer });
      }
    }

    if (!this.#calls.size) return;
    const sp = after.a7 & 0xffffff, call = this.#calls.get(sp);
    if (!call || after.physicalPc !== call.returnPc) return;
    this.#calls.delete(sp);
    const result = macRamOffset(board, sp, 1);
    if (result === undefined || !board.ram.read(result) || !call.recordPointer) return;
    const address = macRamOffset(board, call.recordPointer, 16);
    if (address === undefined) return;
    const fields = macEventFields(board, address);
    if (fields.kind) this.last = { address, returnPc: call.returnPc, ...fields };
  }
}
