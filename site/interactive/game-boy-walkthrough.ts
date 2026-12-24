import type { GameBoyDebugger, GameBoyTarget } from "./game-boy-debugger.js";
import { readGameBoyStorage, type GameBoySession, type GameBoyWalkthrough } from "./game-boy-session.js";

export function createGameBoyWalkthrough(panel: HTMLElement, guide: GameBoyWalkthrough,
  current: () => GameBoySession, debug: GameBoyDebugger, resume: (target: GameBoyTarget) => void) {
  const prepare = panel.querySelector<HTMLButtonElement>("[data-prepare]")!;
  const finish = panel.querySelector<HTMLButtonElement>("[data-finish]")!;
  const status = panel.querySelector<HTMLElement>("[data-guide-status]")!;
  const rows = [...panel.querySelectorAll<HTMLElement>("[data-x]")];
  const buttons = [...panel.querySelectorAll<HTMLButtonElement>("[data-guide-stop]")];
  const { start, end } = guide.move;

  prepare.onclick = () => {
    const session = current();
    if (!session.sequence) session.schedule("prepare");
    resume({ kind: "frame", frame: start });
  };
  buttons.forEach((button, i) => {
    button.onclick = () => {
      const session = current();
      if (i === 0 && !session.sequence) session.schedule("move");
      resume(guide.stops[i]!);
    };
  });
  finish.onclick = () => resume({ kind: "frame", frame: end });

  function hint({ supported, frame, sequence, machine }: GameBoySession) {
    if (!supported) return "Load Tetris (World, Rev 1) to trace a single Left press.";
    if (debug.reached) return debug.reached.note;
    if (sequence === "prepare") return `Sending Start at frames ${guide.prepare.map(p => p.start).join(", ")} · frame ${frame} of ${start}`;
    if (!machine.clock.ticks) return "Prepare plays three timed Start presses and pauses before the first move.";
    if (frame === start && !sequence) return "Save a checkpoint now. Choose Read Left, or finish without input for a comparison.";
    if (sequence === "move") return `Left held until frame ${end}. Follow the stops in order or finish the frame.`;
    if (frame === end) return "Compare the four X positions. Restore your checkpoint to replay with or without Left.";
    return "Power on to prepare the first piece or restore a checkpoint saved before the move.";
  }
  return (runnable: boolean) => {
    const session = current();
    const { frame, machine, sequence, supported } = session;
    const ready = runnable && supported;
    prepare.disabled = !ready || (machine.clock.ticks !== 0 && sequence !== "prepare");
    prepare.textContent = sequence === "prepare" ? "Continue preparation" : "Prepare first piece";
    finish.disabled = !ready || frame < start || frame >= end;
    buttons.forEach((button, i) => {
      const stop = guide.stops[i]!;
      const reached = stop === debug.reached;
      button.setAttribute("aria-current", reached ? "step" : "false");
      button.disabled = !ready || reached || frame < start || frame > stop.frame
        || (i === 0 ? sequence !== null : sequence !== "move");
    });
    status.textContent = hint(session);
    for (const row of rows) {
      const address = parseInt(row.dataset.x!, 16);
      row.textContent = supported && frame >= start && frame <= end
        ? [0, 4, 8, 12].map(offset => String(readGameBoyStorage(machine, address + offset)! - 8).padStart(3)).join(" ")
        : "—";
    }
  };
}
