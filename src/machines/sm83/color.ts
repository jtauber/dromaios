import { CpuSm83 } from "../../components/cpus/generated/sm83-cpu.js";
import { createSm83GameBoyColor } from "../generated/sm83/game-boy-color.js";
import type { GameBoyImage } from "./cartridge.js";
import { gameBoySampleClocks } from "./runtime.js";

export type GameBoyColor = ReturnType<typeof createSm83GameBoyColor>;
export type GameBoyColorSnapshot = ReturnType<GameBoyColor["snapshot"]>;

/** The boot ROM only uses the title sum for Nintendo's two licensee encodings. */
function titleSum({ rom }: GameBoyImage): number {
  const code = rom.read(0x14b);
  const nintendo = code === 1 || (code === 0x33 && rom.read(0x144) === 0x30 && rom.read(0x145) === 0x31);
  if (!nintendo) return 0;
  let sum = 0;
  for (let address = 0x134; address <= 0x143; address++) sum += rom.read(address);
  return sum & 0xff;
}

/** Complete the cartridge-dependent part of the boot ROM handoff, or restore it intact. */
export function createGameBoyColor(cartridge: GameBoyImage, snapshot?: GameBoyColorSnapshot): GameBoyColor {
  const machine = createSm83GameBoyColor({ cartridge }, snapshot);
  const { chip, color, clock, cpu, memory } = machine;
  const monochrome = cartridge.compatibility === "monochrome";
  if (snapshot !== undefined) {
    if (color.compatibility() !== monochrome || snapshot.chip.color_serial === monochrome) {
      throw new Error("Color mode does not match the cartridge header.");
    }
    const samples = Math.floor((clock.ticks % gameBoySampleClocks) / 4);
    if (clock.ticks % (monochrome ? 4 : 2) !== 0 || snapshot.sound.samples !== samples) {
      throw new Error("Invalid Game Boy Color clock phase.");
    }
    if (color.switching() && (!snapshot.cpu.stopped || !snapshot.cpu.halted || snapshot.chip.divider !== 0)) {
      throw new Error("Invalid Game Boy Color speed switch.");
    }
    const invalid = monochrome
      ? snapshot.pixels.some(shade => shade > 3)
      : snapshot.pixels.some((byte, i) => i % 2 === 1 && byte > 0x7f);
    if (invalid) throw new Error("Invalid Game Boy Color LCD data.");
    return machine;
  }

  chip.colorEntry(!monochrome);
  if (monochrome) {
    color.lockCompatibility();
    const b = titleSum(cartridge);
    const special = b === 0x43 || b === 0x58;
    machine.cpu = new CpuSm83(memory, {
      ...cpu.snapshot(), b, d: 0, e: 8, h: special ? 0x99 : 0, l: special ? 0x1a : 0x7c,
    });
  }
  return machine;
}
