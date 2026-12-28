import { dos33LogicalSectors, type Dos33SectorWrite } from "../../src/components/devices/dos33-disk.js";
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
