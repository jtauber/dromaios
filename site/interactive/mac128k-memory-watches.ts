import type { DataReadObserver } from "../../src/components/cpus/word-memory.js";
import type { RamWrite } from "../../src/components/memory/ram.js";
import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { macStorage } from "./mac128k-inspection.js";
import { createRamWriteCapture } from "./ram-write-capture.js";

export type MacWatchMode = "read" | "write";
interface RamRead { readonly address: number; readonly busAddress: number; readonly value: number }

/** Watches belong to the debugger. Resolve RAM mirrors against the live mapping on each transfer. */
export function createMacMemoryWatches(current: () => Mac128k) {
  const writes = createRamWriteCapture(() => current().ram);
  const watched: Partial<Record<MacWatchMode, number>> = {};
  let firstRead: RamRead | undefined;
  const observe: DataReadObserver = (busAddress, value) => {
    if (firstRead) return;
    const board = current(), address = busAddress % board.ram.size;
    if (address === watched.read && macStorage(board, busAddress).space === "ram") {
      firstRead = { address, busAddress, value };
    }
  };
  return {
    address: (mode: MacWatchMode) => watched[mode],
    toggle(mode: MacWatchMode, address: number): void {
      if (watched[mode] === address) delete watched[mode];
      else watched[mode] = address;
      if (mode === "write") writes.watch(watched.write === undefined ? [] : [watched.write]);
    },
    capture<T>(advance: (onRead?: DataReadObserver) => T): { record: T; read?: RamRead; write?: RamWrite } {
      firstRead = undefined;
      const onRead = watched.read === undefined ? undefined : observe;
      if (writes.armed) {
        const result = writes.capture(() => advance(onRead));
        return { ...result, read: firstRead };
      }
      const record = advance(onRead);
      return { record, read: firstRead };
    },
  };
}
