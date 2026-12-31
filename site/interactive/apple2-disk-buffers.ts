import { dos33LogicalSectors, type Dos33SectorWrite } from "../../src/components/devices/dos33-disk.js";
import { prodosPosition, prodosSector } from "./prodos-catalogue.js";
import type { createApple2Session } from "./apple2-session.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];

// Ultima V uses ProDOS files but its own sector routine. Identify the slot-6
// call in Language Card bank 1 and read the actual request, not the BIN aux type.
// The driver takes a physical sector ID. The image and traces use DOS order.
function request({ language, bank1 }: Machine, operation: number) {
  if (!language.ramRead() || language.bank2()) return undefined;
  const signature = [0x8d, 0xf3, 0xd5, 0x20, 0x98, 0xd5, 0x90, 0x0f];
  if (!signature.every((byte, i) => bank1.read(0x3c3 + i) === byte)) return undefined;
  const parameter = (offset: number) => bank1.read(0x5ea + offset);
  if (parameter(0) !== 1 || parameter(1) !== 0x60 || parameter(2) !== 1 || parameter(12) !== operation) return undefined;
  const track = parameter(4), sector = dos33LogicalSectors[parameter(5)];
  const buffer = parameter(8) + 256 * parameter(9);
  if (track >= 35 || sector === undefined || !(buffer <= 0xbf00 || buffer >= 0xd000 && buffer <= 0xdf00)) return undefined;
  return { track, sector, buffer };
}

export function ultima5SectorRead(machine: Machine) {
  const read = request(machine, 1);
  if (!read || !machine.disk.inspectMedium()) return undefined;
  const { buffer } = read;
  const bytes = Array.from({ length: 256 }, (_, i) =>
    buffer < 0xc000 ? machine.ram.read(buffer + i) : machine.bank1.read(buffer - 0xd000 + i));
  return { ...read, bytes, driver: "Ultima V" };
}

/** At data-field commit the request is still in bank 1, even after a mid-write restore. */
export function ultima5WriteBuffer(machine: Machine, write: Dos33SectorWrite): number | undefined {
  if (machine.cpu.snapshot().pc !== 0xd8b4) return undefined;
  const active = request(machine, 2);
  if (active?.track === write.track && active.sector === write.sector) return active.buffer;
}

// The ProDOS 2.4.3 slot-6 driver advances $44 by one page between
// the two halves of a block. $46 still identifies the whole block.
function prodosRequest({ ram, language }: Machine, operation: number) {
  if (!language.ramRead() || language.bank2() || ram.read(0x42) !== operation || ram.read(0x43) !== 0x60) return;
  const block = ram.read(0x46) + 256 * ram.read(0x47);
  const buffer = ram.read(0x44) + 256 * ram.read(0x45);
  if (block < 280) return { block, buffer };
}

// Slot 6 transfers a contiguous two-page buffer in main RAM or LC bank 1.
// Check the mapped bytes without touching any I/O switches.
export function validProdosBuffer(buffer: number, offset: number) {
  const base = buffer - offset;
  return Number.isInteger(buffer) && (base >= 0 && base <= 0xbe00 || base >= 0xd000 && base <= 0xde00);
}

function matchesSector({ ram, bank1 }: Machine, buffer: number, offset: number, bytes: readonly number[]) {
  if (!validProdosBuffer(buffer, offset) || bytes.length !== 256) return false;
  return bytes.every((b, i) => b === (buffer < 0xc000 ? ram.read(buffer + i) : bank1.read(buffer - 0xd000 + i)));
}

/** Successful RTS from the sector routine. The two JSRs identify the
 * half even when we resume inside the driver with no preceding trace. */
export function prodosSectorRead(machine: Machine, caller: number) {
  const half = caller === 0xd024 ? 0 : caller === 0xd02e ? 1 : undefined;
  const { bank1 } = machine;
  if (half === undefined || ![0x20, 0x38, 0xd0].every((b, i) => bank1.read(caller - 0xd003 + i) === b)
      || ![0xbd, 0x88, 0xc0, 0x60].every((b, i) => bank1.read(0xf0 + i) === b)) return;
  const request = prodosRequest(machine, 1), medium = machine.disk.inspectMedium();
  if (!request || !medium) return;
  const { block, buffer } = request;
  const index = prodosSector(block, half), image = medium.snapshot();
  const bytes = image.slice(index * 256, (index + 1) * 256);
  if (matchesSector(machine, buffer, half * 256, bytes)) {
    return { track: index >> 4, sector: index & 15, buffer, bytes, driver: "ProDOS" };
  }
}

// Each data field ends with LDA $C08E,X.
export function prodosWriteBuffer(machine: Machine, write: Dos33SectorWrite): number | undefined {
  if (machine.cpu.snapshot().pc !== 0xd5e2 || ![0xbd, 0x8e, 0xc0].every((byte, i) => machine.bank1.read(0x5df + i) === byte)) return;
  const request = prodosRequest(machine, 2);
  if (!request) return;
  const { block, offset } = prodosPosition(write.track * 16 + write.sector, 0);
  if (block === request.block && matchesSector(machine, request.buffer, offset, write.bytes)) return request.buffer;
}
