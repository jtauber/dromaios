import type { D64, D64Sector } from "../../src/machines/6502/commodore-1541/disk.js";
import type { Drive1541 } from "../../src/machines/6502/commodore-1541/drive.js";
import type { C64Bus } from "../../src/machines/6510/commodore-64/bus.js";
import { hex } from "./6502-disassembly.js";
import type { C64LoadStore } from "./c64-load.js";
import { diskName, fileByte, inspectD64, maxFileOffset, payloadAddress, sectorLabel, uniqueFile, type C64File } from "./c64-files.js";

export interface C64FileCondition {
  readonly name: string;
  readonly offset: number;
  readonly direction: "read" | "write" | "load";
}
type Point = C64FileCondition & { readonly enabled: boolean };

// The chooser displays non-ASCII PETSCII bytes as \xHH. Accept the same
// notation for a filename entered before the program creates its file.
export function fileStopName(text: string) {
  const name = text.toUpperCase().replace(/\\X([0-9A-F]{2})/g, "\\x$1");
  const bytes = name.replace(/\\x[0-9A-F]{2}/g, "?");
  if (bytes.length > 16 || !bytes.trim() || /[^ -_]|\\/.test(bytes)) return;
  return name;
}

export function decodeFileStops(saved: string | null): Point[] {
  try {
    const points = JSON.parse(saved ?? "[]");
    return Array.isArray(points) ? points.filter(p => p && typeof p.name === "string" && p.name.length > 0 &&
      p.name.length <= 64 && fileStopName(p.name) === p.name && Number.isInteger(p.offset) && p.offset >= 0 && p.offset <= maxFileOffset &&
      (p.direction === "read" || p.direction === "write" || p.direction === "load" && p.offset >= 2) &&
      typeof p.enabled === "boolean") : [];
  } catch { return []; }
}

export function describeFileStop(point: C64FileCondition) {
  return (point.direction === "load" ? "LOAD" : point.direction) + " " + point.name + " +$" + hex(point.offset);
}

// During a secondary-address-zero KERNAL LOAD the requested destination
// survives in MEMUSS. Check the command and filename in live RAM, so this
// still works when the checkpoint was taken after entry to LOAD.
export function loadAddress(bus: C64Bus, file: C64File, relocated: boolean) {
  if (!relocated || bus.readSpace(bus.cpu.snapshot().pc) !== "KERNAL") return;
  const ram = bus.ram;
  if (file.type !== "PRG" || ram.read(0xba) !== 8 || ram.read(0xb9) !== 0x60) return;
  const length = ram.read(0xb7), address = ram.read(0xbb) | ram.read(0xbc) << 8;
  if (length > 16 || address + length > 65536) return;
  const name = Uint8Array.from({ length }, (_, i) => ram.read(address + i));
  if (diskName(name) === file.name) return ram.read(0xc3) | ram.read(0xc4) << 8;
}

// A slot can be reused as soon as the job completes. Verify the header
// and all 256 bytes before linking the buffer, including after a restore.
export function sectorBuffer(bus: C64Bus, image: Uint8Array, block: D64Sector & { imageOffset: number }, job?: number) {
  const drive = bus.drive;
  if (!drive) return;
  for (let slot = 0; slot < 5; slot++) {
    if (job !== undefined && job !== slot) continue;
    if (drive.peek(6 + slot * 2) !== block.track || drive.peek(7 + slot * 2) !== block.sector) continue;
    if (bufferMatches(drive, image, block.imageOffset, slot)) return 0x300 + slot * 256;
  }
}

function bufferMatches(drive: Drive1541, image: Uint8Array, start: number, slot: number) {
  const buffer = 0x300 + slot * 256;
  const sector = image.subarray(start, start + 256);
  return sector.length === 256 && sector.every((value, i) => drive.peek(buffer + i) === value);
}

// An uploaded loader can choose a different buffer from the DOS job slot.
// Only offer a content match when the entire sector identifies one page.
export function matchingBuffer(drive: Drive1541, image: Uint8Array, start: number) {
  const matches = [0, 1, 2, 3, 4].filter(slot => bufferMatches(drive, image, start, slot));
  if (matches.length === 1) return 0x300 + matches[0]! * 256;
}

export interface C64FileHit extends C64FileCondition, D64Sector {
  readonly disk: D64;
  readonly pc: number;
  readonly imageOffset: number;
  readonly value: number;
  readonly driveAddress?: number;
  readonly destination?: number;
  readonly ramAddress?: number;
  readonly detail: string;
}

export function createC64FileWatches(relocated = () => false) {
  let points: readonly Point[] = [];
  let target: C64FileCondition | undefined;
  let disconnect: (() => void) | undefined, bus: C64Bus | undefined;
  let hit: C64FileHit | undefined;
  let active: C64FileCondition[] = [];

  function connect() {
    disconnect?.();
    disconnect = undefined;
    const board = bus, drive = board?.drive;
    active = points.filter(p => p.enabled);
    if (target) active.unshift(target);
    if (!board || !drive || !active.length) return;

    const transfer = (direction: "read" | "write", sector: D64Sector, pc: number, job?: number) => {
      const disk = drive.disk;
      if (!disk || hit) return;
      const directory = inspectD64(disk);
      if (directory.warnings.length) return;
      for (const point of active) {
        if (point.direction !== direction) continue;
        const file = uniqueFile(directory, point.name);
        if (!file) continue;
        if (!file.closed && direction === "read") continue;
        const byte = fileByte(file, point.offset);
        if (!byte || byte.block.track !== sector.track || byte.block.sector !== sector.sector) continue;
        const buffer = job === undefined ? undefined : sectorBuffer(board, directory.image, byte.block, job);
        if (job !== undefined && buffer === undefined) return;
        const driveAddress = buffer === undefined ? undefined : buffer + byte.sectorOffset;
        const destination = direction === "read" ? loadAddress(board, file, relocated()) : undefined;
        const ramAddress = payloadAddress(destination ?? file.address, byte.payloadOffset);
        const value = directory.image[byte.imageOffset]!;
        const detail = "1541 $" + hex(pc) + " · " + describeFileStop(point) + " = $" + hex(value, 2) +
          " · " + sectorLabel(sector) + " +$" + hex(byte.sectorOffset, 2) + " · image $" + hex(byte.imageOffset, 5) +
          (driveAddress === undefined ? "" : " · buffer $" + hex(driveAddress)) +
          (ramAddress === undefined ? "" : (destination === undefined ? " · PRG $" : " · LOAD $") + hex(ramAddress));
        hit = { ...point, ...sector, disk, pc, imageOffset: byte.imageOffset, value, driveAddress, destination, ramAddress, detail };
        return;
      }
    };

    // CBM DOS 2.6 finishes a successful READ with STA $0000,Y at $F96B.
    // The head is already elsewhere. Use the job's own header and buffer.
    const unsubscribe = active.some(p => p.direction === "read") ? drive.machine.ram.observeWrites(write => {
      const slot = write.address;
      if (slot >= 5 || write.before !== 0x80 || write.after !== 1 || drive.machine.cpu.snapshot().pc !== 0xf96e) return;
      transfer("read", { track: drive.peek(6 + slot * 2), sector: drive.peek(7 + slot * 2) }, 0xf96b, slot);
    }) : undefined;
    const written: NonNullable<typeof drive.sectorWritten> = (sector, record) => transfer("write", sector, record.before.pc);
    if (active.some(p => p.direction === "write")) drive.sectorWritten = written;
    disconnect = () => {
      unsubscribe?.();
      if (drive.sectorWritten === written) drive.sectorWritten = undefined;
    };
  }
  return {
    loaded(store: C64LoadStore) {
      const disk = bus?.drive?.disk;
      if (!disk || hit) return;
      const point = active.find(p => p.direction === "load" && p.name === store.name && p.offset === store.offset);
      if (!point) return;
      const detail = describeFileStop(point) + " = $" + hex(store.value, 2) + " · " + sectorLabel(store) +
        " · image $" + hex(store.imageOffset, 5) + " · 1541 $" + hex(store.drivePc) + " read $" + hex(store.driveAddress) +
        " → IEC ACK → " + store.space + ":" + hex(store.pc) + " wrote $" + hex(store.value, 2) + " at $" + hex(store.ramAddress);
      hit = { ...store, direction: "load", disk, detail };
    },
    values: () => points,
    set(next: readonly Point[]) { points = next; connect(); },
    until(next?: C64FileCondition) {
      if (target !== next) { target = next; connect(); }
    },
    reset(next?: C64Bus) { target = undefined; bus = next; hit = undefined; connect(); },
    clear() { hit = undefined; },
    get hit() { return hit; },
  };
}
