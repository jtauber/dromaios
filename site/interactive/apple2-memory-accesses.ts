import type { UpcomingMemoryAccesses } from "./6502-memory-accesses.js";
export { memoryAccessRoles, type UpcomingMemoryAccesses } from "./6502-memory-accesses.js";

/** Keep occupied entries and expose pending pushes or wrapped pulls outside them. */
export function apple2StackAddresses(sp: number, upcoming: UpcomingMemoryAccesses): readonly number[] {
  const pending = [...upcoming].filter(([address, roles]) => address >= 0x100 && address <= 0x100 + sp
    && roles.some(role => role !== "fetch")).map(([address]) => address);
  return [...pending, ...Array.from({ length: 0xff - sp }, (_, offset) => 0x101 + sp + offset)];
}
