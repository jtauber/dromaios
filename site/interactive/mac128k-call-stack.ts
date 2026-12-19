import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import { checkUnsigned } from "../../src/components/validation.js";
import type { createInstructionDebugger } from "./instruction-debugger.js";
import { macRamOffset, macStorage, ramWord } from "./mac128k-inspection.js";
import { captureMacTrapInputs, macTrapStackPrefix, type MacTrapCatalogue } from "./mac128k-toolbox.js";
import { MacTrapHistory } from "./mac128k-toolbox-history.js";
import type { MacResourceKey } from "./mac-resources.js";
import { hex } from "./hex.js";

type Boundary = ReturnType<typeof stepMac128k>;

/** The observed entry and the continuation in the caller's address space and stack. */
export interface MacCall {
  readonly name: string;
  /** Older checkpoints saved only the display name. */
  readonly trapOpcode?: number;
  /** Entry A0 for OS calls. The dispatcher and nested requests can reuse the register. */
  readonly parameterBlock?: number;
  readonly outputPointer?: number;
  readonly resource?: MacResourceKey;
  readonly interrupt: boolean;
  readonly caller: number;
  readonly entry: number;
  readonly returnPc: number;
  readonly space: string;
  readonly stack: number;
  readonly supervisor: boolean;
}
export interface MacFrame {
  readonly call: MacCall;
  status: "active" | "returned" | "lost";
}

export function macCallLabel(call: MacCall, labels?: ReadonlyMap<number, string>): string {
  return call.trapOpcode === undefined ? call.name : labels?.get(call.trapOpcode) ?? call.name;
}

export function macCall(board: Mac128k, record: Boundary, overlay: boolean): MacCall | "unreadable" | undefined {
  const { before, after, instruction } = record;
  let name: string, trapOpcode: number | undefined, returnPc: number, stack = before.a7;
  if (record.outcome === "accepted") {
    name = `Level ${record.level} interrupt`; returnPc = record.returnPc;
  } else {
    if (!instruction) return;
    const bytes = instruction.bytes, op = (bytes[0]! << 8) | bytes[1]!;
    returnPc = (before.pc + bytes.length) >>> 0;
    if (record.exception?.source === "line-a") {
      trapOpcode = op;
      name = `${op < 0xa800 ? "OS" : "Toolbox"} $${hex(op, 4)}`;
      if (macTrapStackPrefix(op)) {
        // Auto-pop glue returns directly to its caller, including across a RAM mirror.
        const high = macRamOffset(board, stack, 2), low = macRamOffset(board, stack + 2, 2);
        if (high === undefined || low === undefined) return "unreadable";
        returnPc = ramWord(board, high) * 0x10000 + ramWord(board, low);
        stack = (stack + 4) >>> 0;
      }
    } else if (record.exception) return;
    else if ((op & 0xffc0) === 0x4e80) name = "JSR";
    else if ((op & 0xff00) === 0x6100) name = "BSR";
    else return;
  }
  return { name, ...(trapOpcode !== undefined && { trapOpcode }),
    ...(trapOpcode !== undefined && trapOpcode < 0xa800 && { parameterBlock: before.a0 & 0xffffff }),
    interrupt: record.outcome === "accepted", caller: before.pc, entry: after.pc,
    returnPc, space: macStorage(returnPc, overlay).space, stack, supervisor: before.flags.s };
}

export function returnedToMacCaller(call: MacCall, record: Boundary, space: string): boolean {
  const { after, instruction } = record;
  if (after.pc !== call.returnPc || space !== call.space || after.flags.s !== call.supervisor) return false;
  if (call.parameterBlock !== undefined) return after.a7 === call.stack;
  // RTE restores the exact interrupted stack. Pascal routines may also discard arguments.
  return call.interrupt ? after.a7 === call.stack && instruction?.bytes[0] === 0x4e && instruction.bytes[1] === 0x73
    : ((after.a7 - call.stack) | 0) >= 0;
}

const capacity = 128;

export class MacCallStack {
  #frames: MacFrame[] = [];
  #returnPcs = new Set<number>();
  readonly history = new MacTrapHistory();
  /** Valid only while paused on the first instruction back in the caller. */
  returnedTrap?: MacCall;
  get frames(): readonly MacFrame[] { return this.#frames; }
  snapshot(): readonly MacCall[] { return this.#frames.map(({ call }) => structuredClone(call)); }

  constructor(saved: readonly MacCall[] = []) {
    if (!Array.isArray(saved) || saved.length > capacity) throw new RangeError("Invalid Macintosh call stack.");
    for (const call of saved) {
      if (!call || typeof call.name !== "string" || !call.name.length || call.name.length > 48
        || !["ram", "rom", "unavailable"].includes(call.space) || typeof call.supervisor !== "boolean"
        || typeof call.interrupt !== "boolean") throw new TypeError("Invalid Macintosh call frame.");
      for (const value of [call.caller, call.entry, call.returnPc, call.stack]) checkUnsigned("Call frame address", value, 0xffffffff);
      // Older unnamed frames kept the exact word in their label. Named ones kept only the routine name.
      const restored = { ...call };
      if (restored.trapOpcode === undefined) {
        const savedWord = /^Toolbox \$(A[89A-F][0-9A-F]{2})$/.exec(call.name);
        if (savedWord) restored.trapOpcode = parseInt(savedWord[1]!, 16);
      }
      if (restored.trapOpcode !== undefined) {
        checkUnsigned("Macintosh trap opcode", restored.trapOpcode, 0xafff);
        if (restored.trapOpcode < 0xa000 || call.interrupt) throw new TypeError("Invalid Macintosh trap frame.");
      }
      const os = restored.trapOpcode !== undefined && restored.trapOpcode < 0xa800;
      if (os !== (restored.parameterBlock !== undefined)) throw new TypeError("Invalid OS parameter block.");
      if (restored.parameterBlock !== undefined) {
        checkUnsigned("OS parameter block", restored.parameterBlock, 0xffffff);
      }
      if (restored.outputPointer !== undefined) {
        if (restored.trapOpcode === undefined || os) throw new TypeError("Unexpected Toolbox output pointer.");
        checkUnsigned("Toolbox output pointer", restored.outputPointer, 0xffffff);
      }
      if (restored.resource !== undefined) {
        const key = restored.resource;
        if (restored.trapOpcode === undefined || os || !key || typeof key.type !== "string" || key.type.length !== 4
          || !Number.isInteger(key.id) || key.id < -32768 || key.id > 32767) throw new TypeError("Invalid Toolbox resource key.");
        restored.resource = { type: key.type, id: key.id };
      }
      this.#push(restored);
    }
  }

  #push(call: MacCall): MacFrame {
    const frame: MacFrame = { call, status: "active" };
    this.#frames.push(frame); this.#returnPcs.add(call.returnPc);
    return frame;
  }
  #indexReturns(): void { this.#returnPcs = new Set(this.#frames.map(frame => frame.call.returnPc)); }

  observe(board: Mac128k, record: Boundary, overlay: boolean, catalogue?: MacTrapCatalogue): void {
    this.returnedTrap = undefined;
    const call = macCall(board, record, overlay);
    if (call) {
      if (call === "unreadable") return;
      if (this.#frames.length === capacity) {
        this.#frames.shift()!.status = "lost"; this.#indexReturns();
      }
      const frame = this.#push(catalogue ? captureMacTrapInputs(board, call, catalogue) : call);
      if (catalogue && call.trapOpcode !== undefined) this.history.enter(board, frame, record.before.a7, catalogue);
      return;
    }
    // Most boundaries are neither a call nor any active caller's continuation.
    if (!this.#returnPcs.has(record.after.pc)) return;
    const space = macStorage(record.after.pc, board.via.overlay()).space;
    // A glue call and an auto-pop trap can both finish on the same instruction.
    const first = this.#frames.findIndex(frame => returnedToMacCaller(frame.call, record, space));
    if (first < 0) return;
    for (const frame of this.#frames.splice(first)) {
      frame.status = returnedToMacCaller(frame.call, record, space) ? "returned" : "lost";
      if (frame.status === "returned" && frame.call.trapOpcode !== undefined) {
        this.returnedTrap = frame.call;
        if (catalogue) this.history.returned(board, frame, record.after.a7, catalogue);
      }
    }
    this.#indexReturns();
  }

  stepOut(board: Mac128k, debug: ReturnType<typeof createInstructionDebugger>, frame: MacFrame, labels?: ReadonlyMap<number, string>): void {
    if (!this.#frames.includes(frame)) throw new Error("Select an active Macintosh call frame.");
    const label = macCallLabel(frame.call, labels);
    debug.stepUntil(macStorage(board.cpu.snapshot().pc, board.via.overlay()), at => {
      if (frame.status === "returned") return `Returned from ${label}`;
      if (frame.status === "lost") debug.pause(at, `Lost the observed return from ${label}.`);
    }, "out");
  }
}
