import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacFrame } from "./mac128k-call-stack.js";
import { macRamOffset } from "./mac128k-inspection.js";
import {
  inspectMacTrapArguments, inspectMacTrapReturn, macInlineTrap, type MacToolboxCatalogue, type TrapReading,
} from "./mac128k-toolbox.js";

interface ToolboxEntry {
  readonly frame: MacFrame;
  readonly inline: number;
  readonly callerRam?: number;
  readonly windowCall: boolean;
  readonly arguments: readonly TrapReading[];
  result: readonly TrapReading[];
  idle: boolean;
}

export type ToolboxFilter = number | "windows" | "all";

// The System Disk walkthrough records about 1,900 calls with text measurement enabled.
const capacity = 2048;

/** Entry order survives nested returns. The dispatcher can reuse every argument slot. */
export class MacToolboxHistory {
  #entries: ToolboxEntry[] = [];
  #pending = new WeakMap<MacFrame, ToolboxEntry>();

  clear(): void {
    this.#entries = [];
    this.#pending = new WeakMap();
  }

  matching(filter: ToolboxFilter = "all", hideIdle = false): readonly ToolboxEntry[] {
    return this.#entries.filter(entry => !(hideIdle && entry.idle)
      && (filter === "all" || (filter === "windows" ? entry.windowCall : filter === entry.inline)));
  }

  enter(board: Mac128k, frame: MacFrame, sp: number, catalogue: MacToolboxCatalogue): void {
    const opcode = frame.call.trapOpcode;
    if (opcode === undefined || !catalogue.labels.has(opcode)) return;
    const inline = macInlineTrap(opcode);
    const windowCall = catalogue.layouts.get(inline)?.some(arg =>
      arg.representation === "WindowPtr" || arg.representation === "address of WindowPtr") ?? false;
    const entry: ToolboxEntry = {
      frame, inline, windowCall, callerRam: macRamOffset(board, frame.call.caller, 2),
      arguments: inspectMacTrapArguments(board, opcode, sp, catalogue), result: [], idle: false,
    };
    if (this.#entries.length === capacity) this.#entries.shift();
    this.#entries.push(entry);
    if (catalogue.returns.has(inline) || catalogue.text.has(inline)) this.#pending.set(frame, entry);
  }

  returned(board: Mac128k, frame: MacFrame, sp: number, catalogue: MacToolboxCatalogue): void {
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
