import { stepGameBoy, type GameBoy, type GameBoyAudio } from "./runtime.js";

export interface LinkShift {
  readonly clock: number;
  readonly driver: 1 | 2;
  readonly first: number;
  readonly second: number;
}

// A CALL is the longest SM83 instruction. A scheduled shift can't be
// followed by another one within that instruction.
const longestInstruction = 24;

// The next falling edge matters to the other console only when it
// will shift a bit. Each guest can independently reset DIV.
function nextShift({ chip, clock }: GameBoy) {
  return chip.serialClock() ? clock.ticks + 256 - chip.serialPhase() : Infinity;
}

/** Advance one instruction on the inspected console. The other CPU runs
 * independently, meeting it at each scheduled shift, even during HALT. */
export function createGameBoyLink(first: GameBoy, second: GameBoy, onShift?: (shift: LinkShift) => void) {
  const a = first.chip, b = second.chip;
  const aligned = !a.snapshot().div_reset && !b.snapshot().div_reset;
  const delta = second.clock.ticks - first.clock.ticks;
  if (first === second || !first.cartridge.loaded || !second.cartridge.loaded) {
    throw new Error("The link needs two separate Game Boys with cartridges.");
  }
  if (first.clock.ticks % 4 || second.clock.ticks % 4 || Math.abs(delta) >= longestInstruction
    || (aligned && ((a.serialPhase() + delta) & 0xff) !== b.serialPhase())) {
    throw new Error("Game Boy link clocks disagree.");
  }

  function exchange(clock: number, driveA: boolean, driveB: boolean) {
    // Capture both output pins before either shift register changes.
    const outA = a.serialOut(), outB = b.serialOut();
    if (driveA) a.serialPulse(outB);
    else a.serialReceive(outB);
    if (driveB) b.serialPulse(outA);
    else b.serialReceive(outA);
    onShift?.({ clock, driver: driveA ? 1 : 2, first: +outA, second: +outB });
  }

  function secondCycle(clock: number, driveA = false) {
    const transition = b.serialTransition();
    const driveB = transition && b.serialClock();
    if (transition && !driveB) b.serialPulse(true);
    if (driveA || driveB) exchange(clock, driveA, driveB);
  }

  let peerEdge: number;
  function firstCycle(clock: number) {
    const transition = a.serialTransition();
    const driveA = transition && a.serialClock();
    if (transition && !driveA) a.serialPulse(true);
    if (!driveA && clock !== peerEdge) return;

    // Suspend the inspected CPU inside its bus cycle until the peer
    // samples the wire. A DIV write can also force an unscheduled edge.
    if (driveA && second.clock.ticks >= clock) exchange(clock, true, false);
    while (second.clock.ticks < clock) {
      stepGameBoy(second, undefined, undefined, t => secondCycle(t, driveA && t === clock));
    }
  }

  return {
    first, second,
    step(onSample?: GameBoyAudio) {
      peerEdge = nextShift(second);
      const record = stepGameBoy(first, undefined, onSample, firstCycle);
      // Keep the peer close, but never let it cross a scheduled shift
      // before the inspected CPU arrives. Clock differences never accumulate.
      const edge = Math.min(nextShift(first), nextShift(second));
      while (second.clock.ticks < first.clock.ticks && second.clock.ticks + longestInstruction < edge) {
        stepGameBoy(second, undefined, undefined, secondCycle);
      }
      return record;
    },
  };
}
