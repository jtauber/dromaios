import { drawGameBoyLine } from "./display.js";
import type { createSm83GameBoy } from "../generated/sm83/game-boy.js";
import { CpuSm83, type CpuSm83InterruptSource } from "../../components/cpus/generated/sm83-cpu.js";
import type { GameBoyColor } from "./color.js";

export type GameBoy = ReturnType<typeof createSm83GameBoy>;
type Handheld = GameBoy | GameBoyColor;

export const gameBoyButtons = ["Right", "Left", "Up", "Down", "A", "B", "Select", "Start"] as const;
export type GameBoyButton = typeof gameBoyButtons[number];

/** Supply the complete set of held buttons. An empty set releases them all. */
export function setGameBoyButtons({ chip }: Handheld, held: Iterable<GameBoyButton>): void {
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
function dmaByte(machine: Handheld, address: number): number {
  if (address < 0x8000 || (address >= 0xa000 && address < 0xc000)) {
    const value = machine.cartridge.read(address);
    return value === "bus-error" ? 0xff : value;
  }
  if (address < 0xa000) {
    const bank = "color" in machine && machine.color.highVideo() ? 1 : 0;
    return machine.video.read(bank * 0x2000 + address - 0x8000);
  }
  if (address < 0xd000) return machine.work.read(address - 0xc000);
  const bank = "color" in machine ? machine.color.workBank() : 1;
  return machine.work.read(bank * 0x1000 + address - 0xd000);
}

// How many clocks precede an internal cycle between fetch and stack access?
// RET cc tests its condition before reading the stack. RET idles afterwards.
function idleBeforeStack(opcode: number, machine: Handheld): number {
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
export function stepGameBoy(machine: Handheld, onTransfer?: (byte: SpriteTransfer) => void, onSample?: GameBoyAudio,
  linkCycle?: (clock: number) => void) {
  const { chip, clock, objects } = machine;
  const color = "color" in machine ? machine.color : undefined;
  const dots = color?.dots() ?? 4;
  const switching = color?.switching() ?? false;
  let elapsed = 0, board = clock.ticks;
  function cycle() {
    elapsed += 4;
    board += dots;
    // At double speed two CPU cycles share one four-dot display step.
    const display = board % 4 < dots;
    const pair = display ? chip.searchOffset() : 0xff;
    if (pair !== 0xff) {
      chip.examine(pair, objects.read(pair), objects.read(pair + 1));
      chip.examine(pair + 4, objects.read(pair + 4), objects.read(pair + 5));
    }
    if (!switching && chip.copying()) {
      const source = chip.dmaAddress(), index = source & 0xff;
      const value = dmaByte(machine, source);
      objects.write(index, value);
      onTransfer?.({ clock: board, source, destination: 0xfe00 + index, value });
    }
    if (color) {
      clock.advance(dots);
      if (!switching) chip.tickTimer();
      if (display) chip.tickLcd();
      if (!switching) chip.tickDma();
    } else chip.tick();
    if (linkCycle) linkCycle(board);
    else if (!switching && chip.serialTransition()) chip.serialPulse(true); // Unplugged data input is high.
    if (!display) return;
    machine.cartridge.tick();
    machine.sound.tick(color ? color.frameSignal(chip.divider()) : (chip.divider() & 0x10) !== 0);
    if (onSample && board % gameBoySampleClocks < dots) {
      // Sign-extend each half of the packed stereo pair before normalizing.
      const pair = machine.sound.stereo();
      onSample((pair >> 16) / 32768, (pair << 16 >> 16) / 32768);
    }
    const line = chip.outputLine();
    if (line !== 0xff) {
      drawGameBoyLine(machine, line);
      color?.horizontalBlank();
    }
  }

  // An armed STOP holds the CPU and DIV, but the display and RTC keep running.
  if (color && switching) {
    const idle = machine.step();
    cycle();
    color.waitCycle();
    if (color.switching()) return idle;
    machine.cpu = new CpuSm83(machine.memory, { ...idle.after, halted: false, stopped: false });
    return { ...idle, after: machine.cpu.snapshot() };
  }

  // Video DMA holds the CPU, not the board. A double-speed machine
  // cycle transfers one byte in the time a normal cycle transfers two.
  if (color?.videoActive()) {
    const state = machine.cpu.snapshot();
    const mode = chip.mode();
    if (color.videoCycle(mode, state.halted)) {
      for (let dot = 0; dot < dots; dot += 2) {
        const source = color.videoSource();
        const valid = source < 0x8000 || (source >= 0xa000 && source < 0xe000);
        const value = valid ? dmaByte(machine, source) : 0xff;
        if (mode !== 3) machine.video.write(color.videoDestination(), value);
        color.advanceVideo();
      }
      cycle();
      return { before: state, after: state, instruction: null, accesses: [] as const,
        clocks: 4, outcome: "video-dma" as const };
    }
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
      // On Color a serial request coincident with the last cycle is
      // cleared by the acknowledge. On DMG it survives (Gambatte int8).
      const acknowledgeAt = color && selected === 8 ? entry.clocks : entry.clocks - 4;
      while (elapsed < acknowledgeAt) cycle();
      chip.acknowledge(selected);
      while (elapsed < entry.clocks) cycle();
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
  if (color && step.after.stopped && !step.before.stopped && color.armed()) {
    chip.write(4, 0); // STOP clears DIV at the end of the opcode cycle.
    color.stop();
  }
  return step;
}
