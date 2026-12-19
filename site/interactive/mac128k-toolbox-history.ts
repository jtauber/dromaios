import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacFrame } from "./mac128k-call-stack.js";
import { macRamOffset } from "./mac128k-inspection.js";
import {
  inspectMacTrapArguments, inspectMacTrapReturn, macInlineTrap, type MacTrapCatalogue, type TrapReading,
} from "./mac128k-toolbox.js";

interface TrapEntry {
  readonly frame: MacFrame;
  readonly inline: number;
  readonly callerRam?: number;
  readonly windowCall: boolean;
  readonly arguments: readonly TrapReading[];
  result: readonly TrapReading[];
  idle: boolean;
}

export type TrapFilter = number | "windows" | "files" | "all";

// The System Disk walkthrough records about 1,900 calls with text measurement enabled.
const capacity = 2048;

/** Entry order survives nested returns. The dispatcher can reuse every argument slot. */
export class MacTrapHistory {
  #entries: TrapEntry[] = [];
  #pending = new WeakMap<MacFrame, TrapEntry>();

  clear(): void {
    this.#entries = [];
    this.#pending = new WeakMap();
  }

  matching(filter: TrapFilter = "all", hideIdle = false): readonly TrapEntry[] {
    return this.#entries.filter(entry => {
      if (hideIdle && entry.idle) return false;
      if (filter === "windows") return entry.windowCall;
      if (filter === "files") return entry.frame.call.parameterBlock !== undefined;
      return filter === "all" || filter === entry.inline;
    });
  }

  enter(board: Mac128k, frame: MacFrame, sp: number, catalogue: MacTrapCatalogue): void {
    const opcode = frame.call.trapOpcode;
    if (opcode === undefined || !catalogue.labels.has(opcode)) return;
    const inline = macInlineTrap(opcode);
    const windowCall = catalogue.layouts.get(inline)?.some(arg =>
      arg.representation === "WindowPtr" || arg.representation === "address of WindowPtr") ?? false;
    const entry: TrapEntry = {
      frame, inline, windowCall, callerRam: macRamOffset(board, frame.call.caller, 2),
      arguments: inspectMacTrapArguments(board, opcode, sp, catalogue, frame.call.parameterBlock), result: [], idle: false,
    };
    if (this.#entries.length === capacity) this.#entries.shift();
    this.#entries.push(entry);
    if (catalogue.returns.has(inline) || catalogue.text.has(inline) || catalogue.files.has(opcode)) this.#pending.set(frame, entry);
  }

  returned(board: Mac128k, frame: MacFrame, sp: number, catalogue: MacTrapCatalogue): void {
    const entry = this.#pending.get(frame);
    if (!entry) return;
    this.#pending.delete(frame);
    entry.result = inspectMacTrapReturn(board, frame.call, sp, catalogue);
    // A false close-box result matters. Only a false event poll is idle.
    const slot = entry.result[0]?.slot, layout = catalogue.returns.get(entry.inline);
    entry.idle = layout?.output?.representation === "address of EventRecord"
      && layout.result.representation === "Boolean byte" && slot !== undefined && board.ram.read(slot) === 0;
  }
}
