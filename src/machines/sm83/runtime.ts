import { drawGameBoyLine } from "./display.js";
import type { createSm83GameBoy } from "../generated/sm83/game-boy.js";
import type { CpuSm83InterruptSource } from "../../components/cpus/generated/sm83-cpu.js";

export type GameBoy = ReturnType<typeof createSm83GameBoy>;

export const gameBoyButtons = ["Right", "Left", "Up", "Down", "A", "B", "Select", "Start"] as const;
export type GameBoyButton = typeof gameBoyButtons[number];

/** Supply the complete set of held buttons. An empty set releases them all. */
export function setGameBoyButtons({ chip }: GameBoy, held: Iterable<GameBoyButton>): void {
  let mask = 0;
  for (const button of held) {
    const bit = gameBoyButtons.indexOf(button);
    if (bit < 0) throw new RangeError(`Unknown Game Boy button ${button}.`);
    mask |= 1 << bit;
  }
  chip.buttons(mask);
}

export interface SpriteTransfer {
  readonly clock: number;
  readonly source: number;
  readonly destination: number;
  readonly value: number;
}

const sources: Readonly<Record<number, CpuSm83InterruptSource>> = {
  0: "cancelled", 1: "vblank", 2: "lcd", 4: "timer", 8: "serial", 16: "joypad",
};

// DMA owns the bus. CPU window restrictions do not apply to the controller.
function dmaByte(machine: GameBoy, address: number): number {
  if (address < 0x8000 || (address >= 0xa000 && address < 0xc000)) {
    const value = machine.cartridge.read(address);
    return value === "bus-error" ? 0xff : value;
  }
  if (address < 0xa000) return machine.video.read(address - 0x8000);
  return machine.work.read(address - 0xc000);
}

// How many clocks precede an internal cycle between fetch and stack access?
// RET cc tests its condition before reading the stack. RET idles afterwards.
function idleBeforeStack(opcode: number, machine: GameBoy): number {
  if ((opcode & 0xcf) === 0xc5) return 4; // PUSH qq  11qq0101
  if ((opcode & 0xc7) === 0xc7) return 4; // RST t    11ttt111
  if ((opcode & 0xe7) === 0xc0) return 4; // RET cc   110cc000
  if (opcode === 0xcd) return 12;         // CALL nn
  if ((opcode & 0xe7) !== 0xc4) return 0; // CALL cc,nn  110cc100
  const { z, c } = machine.cpu.snapshot().flags;
  const flag = opcode & 0x10 ? c : z;
  return flag === Boolean(opcode & 8) ? 12 : 0; // Taken CALL cc,nn
}

export const gameBoySampleClocks = 64;
export type GameBoyAudio = (left: number, right: number) => void;

/** Sample requests at the instruction boundary, then advance peripherals in four-clock units. */
export function stepGameBoy(machine: GameBoy, onTransfer?: (byte: SpriteTransfer) => void, onSample?: GameBoyAudio,
  linkCycle?: (clock: number) => void) {
  const { chip, clock, objects } = machine;
  const start = clock.ticks;
  let elapsed = 0;
  function cycle() {
    elapsed += 4;
    const pair = chip.searchOffset();
    if (pair !== 0xff) {
      chip.examine(pair, objects.read(pair), objects.read(pair + 1));
      chip.examine(pair + 4, objects.read(pair + 4), objects.read(pair + 5));
    }
    if (chip.copying()) {
      const source = chip.dmaAddress(), index = source & 0xff;
      const value = dmaByte(machine, source);
      objects.write(index, value);
      onTransfer?.({ clock: start + elapsed, source, destination: 0xfe00 + index, value });
    }
    machine.cartridge.tick();
    chip.tick();
    if (linkCycle) linkCycle(start + elapsed);
    else if (chip.serialTransition()) chip.serialPulse(true); // Unplugged data input is high.
    machine.sound.tick((chip.divider() & 0x10) !== 0);
    if (onSample && (start + elapsed) % gameBoySampleClocks === 0) {
      // Sign-extend each half of the packed stereo pair before normalizing.
      const pair = machine.sound.stereo();
      onSample((pair >> 16) / 32768, (pair << 16 >> 16) / 32768);
    }
    const line = chip.outputLine();
    if (line !== 0xff) drawGameBoyLine(machine, line);
  }

  const pending = chip.pending();
  if (pending) {
    // Vector selection sees the high return byte if the push wraps
    // through IE. A low-byte write to IE comes too late to change it.
    const { sp, pc, haltBug } = machine.cpu.snapshot();
    const high = ((haltBug ? pc - 1 : pc) & 0xffff) >>> 8;
    const selected = sp === 0 && !chip.copying() ? chip.priority(high) : pending;
    const entry = machine.interrupt(sources[selected]!);
    if (entry.outcome === "accepted") {
      // A new request in the last machine cycle survives acknowledgement.
      while (elapsed < entry.clocks - 4) cycle();
      chip.acknowledge(selected);
      cycle();
      return entry;
    }
  }

  // Each transferred byte occupies a machine cycle. STOP consumes padding
  // within the opcode cycle. Internal cycles complete before the next step.
  let padding = false, idleAfter = 0;
  const step = machine.step(pending !== 0, access => {
    if (padding) return;
    if (elapsed === 0) {
      padding = access.value === 0x10;
      idleAfter = idleBeforeStack(access.value, machine);
    }
    cycle();
    if (elapsed === idleAfter) cycle();
  });
  while (elapsed < step.clocks) cycle();
  return step;
}
