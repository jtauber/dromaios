import type { CartridgeBanks } from "../../src/machines/sm83/cartridge.js";
import { hex } from "./hex.js";
import { decodeInstructionBreakpoints, type DebugLocation, type InstructionBreakpoint } from "./instruction-debugger.js";
import { parseMemoryAddress } from "./memory-window.js";

/** Only cartridge windows can have a bank prefix. The address identifies ROM or RAM. */
export function gameBoyBank(banks: CartridgeBanks | undefined, address: number): string | undefined {
  if (!banks) return;
  const bank = address < 0x4000 ? banks.lower : address < 0x8000 ? banks.upper
    : address >= 0xa000 && address < 0xc000 ? banks.ram : undefined;
  if (bank !== undefined) return hex(bank, 2);
}

function validBank(space: string, address: number): boolean {
  if (!/^[0-9A-F]{2}$/.test(space)) return false;
  const bank = parseInt(space, 16);
  return address < 0x8000 ? bank < 128 : address >= 0xa000 && address < 0xc000 && bank < 4;
}

export function gameBoyLocation({ address, space }: DebugLocation): string {
  return validBank(space, address) ? `${space}:${hex(address, 4)}` : `$${hex(address, 4)} (${space})`;
}

export const gameBoyBreakpoints = {
  decode: (saved: string | null) => decodeInstructionBreakpoints(saved, validBank, 0xffff),
  parseAddress(text: string) {
    if (!text.includes(":")) return { address: parseMemoryAddress(text) };
    const match = /^([0-9a-f]{1,2}):([0-9a-f]{4})$/i.exec(text.trim());
    if (!match) throw new Error("Enter HHHH for any bank or BB:HHHH for one bank.");
    const space = match[1]!.toUpperCase().padStart(2, "0"), address = parseInt(match[2]!, 16);
    if (!validBank(space, address)) throw new Error("Use ROM banks 00–7F at 0000–7FFF or RAM banks 00–03 at A000–BFFF.");
    return { address, space };
  },
  formatAddress({ address, space }: InstructionBreakpoint) {
    if (space) return `${space}:${hex(address, 4)}`;
    const banked = address < 0x8000 || (address >= 0xa000 && address < 0xc000);
    return `$${hex(address, 4)}` + (banked ? " · any bank" : "");
  },
  defaultSpace: (_address: number, space: string | undefined) => space,
};

export interface BankSwitch {
  readonly frame: number;
  readonly pc: number;
  readonly bank?: string;
  readonly instruction: string;
  readonly writes: readonly { readonly address: number; readonly value: number }[];
  readonly before: CartridgeBanks;
  readonly after: CartridgeBanks;
}
