import { hex } from "./hex.js";
import { decodeInstructionBreakpoints, type InstructionBreakpoint } from "./instruction-debugger.js";
import { macStorage } from "./mac128k-inspection.js";
import { parseMemoryAddress } from "./memory-window.js";

const maximum = 0xffffff;

// A breakpoint may be armed before the VIA switches the low address space.
const spaces = ["rom", "ram"].map(value => ({
  value, label: value.toUpperCase(),
  accepts: (address: number) => macStorage(address, true).space === value || macStorage(address, false).space === value,
}));

export function macCodeAddress({ address, space }: Pick<InstructionBreakpoint, "address" | "space">): string {
  return (space ? space.toUpperCase() + " " : "") + "$" + hex(address, 6);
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
  decode(saved: string | null) {
    const mapped = (value: string, address: number) => spaces.some(space => space.value === value && space.accepts(address));
    return decodeInstructionBreakpoints(saved, mapped, maximum).filter(point => point.space !== undefined && point.address % 2 === 0);
  },
};
