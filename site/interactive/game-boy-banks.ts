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
  if (!/^1?[0-9A-F]{2}$/.test(space)) return false;
  const bank = parseInt(space, 16);
  if (address < 0x4000) return bank < 128; // Only MBC1 can switch the lower window.
  if (address < 0x8000) return true;
  return address >= 0xa000 && address < 0xc000 && bank < 16;
}

export function gameBoyLocation({ address, space }: DebugLocation): string {
  return validBank(space, address) ? `${space}:${hex(address, 4)}` : `$${hex(address, 4)} (${space})`;
}

export const gameBoyBreakpoints = {
  decode: (saved: string | null) => decodeInstructionBreakpoints(saved, validBank, 0xffff),
  parseAddress(text: string) {
    if (!text.includes(":")) return { address: parseMemoryAddress(text) };
    const match = /^([0-9a-f]{1,3}):([0-9a-f]{4})$/i.exec(text.trim());
    if (!match) throw new Error("Enter HHHH for any bank or a bank and address such as 03:4567 or 100:4000.");
    const space = hex(parseInt(match[1]!, 16), 2), address = parseInt(match[2]!, 16);
    if (!validBank(space, address)) throw new Error("Use ROM banks 00–7F below 4000, 00–1FF at 4000–7FFF or RAM banks 00–0F at A000–BFFF.");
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
