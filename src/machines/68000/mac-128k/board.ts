import type { RomImage } from "../../rom-image.ts";
import { create68000Mac128k } from "../../generated/68000/mac-128k.ts";
import { create68000Mac512k } from "../../generated/68000/mac-512k.ts";
import { checkUnsigned } from "../../../components/validation.ts";
import type { DataReadObserver } from "../../../components/cpus/word-memory.ts";
import { macVisibleLines } from "./timing.ts";

export type Mac128k = ReturnType<typeof create68000Mac128k>;

export type MacMemory = 128 | 512;

export function macMemory(size: number): MacMemory {
  if (size === 0x20000) return 128;
  if (size === 0x80000) return 512;
  throw new RangeError("Macintosh RAM snapshot requires 128 or 512 KiB.");
}

export function macFactory(memory: MacMemory) {
  return memory === 512 ? create68000Mac512k : create68000Mac128k;
}

type MacDisplay = Pick<Mac128k, "ram" | "via">;

export function macScreenBase({ ram, via }: MacDisplay) {
  return ram.size - 0x20000 + via.screenBase();
}

/** Construct fresh devices so the reset vector fetch sees the ROM overlay. */
export function powerOnMac128k(firmware: RomImage, disk?: Uint8Array,
  { writable = false, memory = 128 }: { writable?: boolean; memory?: MacMemory } = {}) {
  const machine = macFactory(memory)({ firmware });
  if (disk) machine.iwm.mount(disk, { writable });
  const reset = machine.cpu.reset();
  return { machine, reset };
}

/** One optical count. The SCC sees the DCD edge and the VIA sees the accompanying quadrature level. */
export function moveMac128kMouse(machine: Mac128k, direction: "left" | "right" | "up" | "down"): void {
  const horizontal = direction === "left" || direction === "right";
  const channel = horizontal ? 1 : 0; // A is X, B is Y.
  const asserted = !machine.scc.dcd(channel);
  machine.via.setMousePhase(horizontal, asserted !== (direction === "right" || direction === "up"));
  machine.scc.setDcd(channel, asserted);
}

/** Signed mono PCM at the horizontal scan rate. The gate distinguishes mute from a zero sample. */
export type MacSoundObserver = (sample: number, enabled: boolean) => void;

// Eight volume settings spanning approximately 20 dB.
const speakerGain = Array.from({ length: 8 }, (_, code) => 10 ** ((code - 7) / 7));

/** Sample interrupt requests at an instruction boundary, highest priority first. */
export function stepMac128k(machine: Mac128k, onDataRead?: DataReadObserver, onSound?: MacSoundObserver) {
  const { raster, via, iwm, ram } = machine;
  via.tickTimer2();
  via.tickShift();
  const row = raster.line();
  raster.tick();
  if (raster.line() !== row) {
    const address = ram.size - 0x20000 + via.speedBuffer() + row * 2;
    iwm.sampleSpeed(row, ram.read(address + 1));
    if (onSound) {
      const enabled = via.speakerEnabled();
      onSound(enabled ? (ram.read(address) - 128) / 128 * speakerGain[via.speakerVolume()]! : 0, enabled);
    }
    if (raster.line() === macVisibleLines) via.verticalBlank();
  }
  iwm.tick(via.diskSelect());
  const level = machine.scc.irq() ? 2 : via.irq() ? 1 : 0;
  if (level) {
    const entry = machine.cpu.interrupt(level, () => "autovector", onDataRead);
    if (entry.outcome !== "ignored") return entry;
  }
  return machine.cpu.step(onDataRead);
}

export const macScreenSize = { width: 512, height: macVisibleLines } as const;
const { width: screenWidth, height: screenHeight } = macScreenSize;

/** The display reads physical RAM, including while the CPU sees the startup ROM overlay. */
export function inspectMacPixel(machine: Mac128k, x: number, y: number) {
  checkUnsigned("Macintosh screen column", x, screenWidth - 1);
  checkUnsigned("Macintosh screen row", y, screenHeight - 1);
  const address = macScreenBase(machine) + y * (screenWidth / 8) + (x >> 3);
  const byte = machine.ram.read(address), bit = 7 - (x & 7);
  return { address, byte, bit, colour: byte & (1 << bit) ? "black" : "white" };
}

/** Decode the selected physical screen RAM into one luminance byte per dot. */
export function renderMac128kScreen(machine: MacDisplay): Uint8Array {
  const base = macScreenBase(machine);
  const pixels = new Uint8Array(screenWidth * screenHeight);
  for (let offset = 0; offset < pixels.length / 8; offset++) {
    const byte = machine.ram.read(base + offset);
    for (let bit = 0; bit < 8; bit++) pixels[offset * 8 + bit] = byte & (0x80 >> bit) ? 0 : 255;
  }
  return pixels;
}
