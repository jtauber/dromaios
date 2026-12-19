import type { Cpu68000Snapshot } from "../../src/components/cpus/generated/68000-cpu.js";
import { hex } from "./hex.js";
import { decodeInstructionBreakpoints, type InstructionBreakpoint, type RegisterCondition } from "./instruction-debugger.js";
import { macStorage } from "./mac128k-inspection.js";
import { parseMemoryAddress } from "./memory-window.js";

const maximum = 0xffffff;
export const macGeneralRegisters = ["d0", "d1", "d2", "d3", "d4", "d5", "d6", "d7", "a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7"] as const;
const registerKey = (name: string) => macGeneralRegisters.find(key => key === name);

/** Match the whole register, including the high byte that a bus access would discard. */
export function macBreakpointRegister(cpu: Cpu68000Snapshot, name: string): number | undefined {
  const key = registerKey(name);
  return key && cpu[key];
}

// A breakpoint may be armed before the VIA switches the low address space.
const spaces = ["rom", "ram"].map(value => ({
  value, label: value.toUpperCase(),
  accepts: (address: number) => macStorage(address, true).space === value || macStorage(address, false).space === value,
}));

export function macCodeAddress({ address, space, condition }: Omit<InstructionBreakpoint, "enabled">): string {
  const label = (space ? space.toUpperCase() + " " : "") + "$" + hex(address, 6);
  if (!condition) return label;
  const { register, value } = condition;
  return `${label} when ${register.toUpperCase()} = $${hex(value, register.startsWith("a") ? 6 : 8)}`;
}

/** Match the 68000 bus address and the selected mapping, even across a checkpoint restore. */
export const macBreakpoints = {
  maximum, spaces, formatAddress: macCodeAddress,
  defaultSpace: (_address: number, space?: string) => space,
  parseAddress(text: string) {
    const address = parseMemoryAddress(text, maximum);
    if (address % 2) throw new RangeError("Enter an even address for a 68000 instruction.");
    return { address };
  },
  registers: {
    names: macGeneralRegisters,
    parse(text: string) {
      const digits = text.trim().replace(/^\$|^0x/i, "");
      if (!/^[0-9a-f]{1,8}$/i.test(digits)) throw new RangeError("Enter one to eight hexadecimal digits for the register value.");
      return parseInt(digits, 16);
    },
  },
  decode(saved: string | null) {
    const mapped = (value: string, address: number) => spaces.some(space => space.value === value && space.accepts(address));
    const valid = ({ register, value }: RegisterCondition) => !!registerKey(register) && value >= 0 && value <= 0xffffffff;
    return decodeInstructionBreakpoints(saved, mapped, maximum, valid)
      .filter(point => point.space !== undefined && point.address % 2 === 0);
  },
};
