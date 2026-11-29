import type { RomImage } from "../../rom-image.ts";
import { create68000Mac128k } from "../../generated/68000/mac-128k.ts";

export type Mac128k = ReturnType<typeof create68000Mac128k>;

/** Construct fresh devices so the reset vector fetch sees the ROM overlay. */
export function powerOnMac128k(firmware: RomImage, disk?: Uint8Array) {
  const machine = create68000Mac128k({ firmware });
  if (disk) machine.iwm.mount(disk);
  const reset = machine.cpu.reset();
  return { machine, reset };
}

/** One boundary, either VIA interrupt entry or execution of the next guest instruction. */
export function stepMac128k(machine: Mac128k) {
  machine.via.tickTimer2();
  machine.iwm.advance(machine.ram, machine.via);
  if (machine.via.irq()) {
    const entry = machine.cpu.interrupt(1, () => "autovector");
    if (entry.outcome !== "ignored") return entry;
  }
  return machine.cpu.step();
}

/** Decode the selected physical screen RAM into one luminance byte per dot. */
export function renderMac128kScreen(machine: Mac128k): Uint8Array {
  const base = machine.via.screenBase();
  const pixels = new Uint8Array(512 * 342);
  for (let offset = 0; offset < pixels.length / 8; offset++) {
    const byte = machine.ram.read(base + offset);
    for (let bit = 0; bit < 8; bit++) pixels[offset * 8 + bit] = byte & (0x80 >> bit) ? 0 : 255;
  }
  return pixels;
}
