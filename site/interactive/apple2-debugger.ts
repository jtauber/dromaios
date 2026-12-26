import type { createApple2Session } from "./apple2-session.js";
import type { DebugLocation } from "./instruction-debugger.js";
export { debugStep6502 as apple2DebugStep } from "./6502-debugger.js";
import { createMappedAccessStops } from "./mapped-access-stops.js";

export const createApple2AccessStops = () => createMappedAccessStops(["ram", "device", "rom", "lc-upper", "lc-bank1", "lc-bank2"], ["read", "write"]);

type Machine = ReturnType<typeof createApple2Session>["machine"];

/** Mapping is observed directly; checking a breakpoint never reads the guest bus. */
export function apple2DebugLocation(machine: Machine, address = machine.cpu.snapshot().pc): DebugLocation {
  const space = address < 0xc000 ? "ram" : address < 0xd000 ? "device"
    : !machine.language.ramRead() ? "rom" : address >= 0xe000 ? "lc-upper" : machine.language.bank2() ? "lc-bank2" : "lc-bank1";
  return { address, space };
}

/** Reuse captured CPU state while observing the current Language Card mapping. */
export function observeApple2Boundary(machine: Machine, state = machine.cpu.snapshot()) {
  return { state, caller: apple2DebugLocation(machine, state.pc) };
}
