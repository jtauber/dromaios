import type { DataReadObserver } from "../../src/components/cpus/word-memory.js";
import type { RamWrite } from "../../src/components/memory/ram.js";
import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import { macStorage } from "./mac128k-inspection.js";
import { createMappedAccessStops } from "./mapped-access-stops.js";
import { createRamWriteCapture } from "./ram-write-capture.js";

type RamRead = { kind: "read"; address: number; busAddress: number; value: number };
type RamStore = { kind: "write"; address: number; before: number; value: number };
export type MacRamAccess = RamRead | RamStore;
export type MacWatchMode = MacRamAccess["kind"];

/** Match the physical RAM byte at transfer time and the instruction mapping at fetch time. */
export function createMacMemoryWatches(current: () => Mac128k) {
  const stops = createMappedAccessStops(["ram", "rom", "unavailable"], ["read", "write"],
    { maxCaller: 0xffffff, maxAddress: 0x1ffff, digits: 6 });
  const writes = createRamWriteCapture(() => current().ram);
  const watched: Partial<Record<MacWatchMode, number>> = {};
  const readAddresses = new Set<number>();
  function updateAddresses(): void {
    readAddresses.clear();
    const writeAddresses = new Set<number>();
    for (const point of stops.values()) {
      if (point.enabled) (point.kind === "read" ? readAddresses : writeAddresses).add(point.address);
    }
    if (watched.read !== undefined) readAddresses.add(watched.read);
    if (watched.write !== undefined) writeAddresses.add(watched.write);
    writes.watch(writeAddresses);
  }
  const reads: RamRead[] = [], stores: RamStore[] = [];
  const observeRead: DataReadObserver = (busAddress, value) => {
    const board = current(), address = busAddress % board.ram.size;
    if (readAddresses.has(address) && macStorage(busAddress, board.via.overlay()).space === "ram") {
      reads.push({ kind: "read", address, busAddress, value });
    }
  };
  const observeWrite = ({ address, before, after }: RamWrite) => {
    stores.push({ kind: "write", address, value: after, before });
  };
  return {
    accessStops: { ...stops, set(points: Parameters<typeof stops.set>[0]) { stops.set(points); updateAddresses(); } },
    address: (mode: MacWatchMode) => watched[mode],
    toggle(mode: MacWatchMode, address: number): void {
      if (watched[mode] === address) delete watched[mode];
      else watched[mode] = address;
      updateAddresses();
    },
    capture<T extends ReturnType<typeof stepMac128k>>(advance: (onRead?: DataReadObserver) => T) {
      // Disassembly needs the fetch mapping even when this instruction switches the overlay.
      const overlay = current().via.overlay();
      if (!readAddresses.size && !writes.armed) return { record: advance(), overlay };
      reads.length = 0; stores.length = 0;
      const onRead = readAddresses.size ? observeRead : undefined;
      const record = writes.armed ? writes.captureEach(() => advance(onRead), observeWrite) : advance(onRead);
      if (!reads.length && !stores.length) return { record, overlay };
      const caller = record.instruction ? macStorage(record.instruction.address, overlay) : undefined;
      const hit = <A extends MacRamAccess>(transfers: readonly A[], general: number | undefined) =>
        (caller && stops.match(caller, transfers)) ?? transfers.find(access => access.address === general);
      return { record, overlay, caller, read: hit(reads, watched.read), write: hit(stores, watched.write) };
    },
  };
}
