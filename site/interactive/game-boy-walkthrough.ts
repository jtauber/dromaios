import type { GameBoyDebugger, GameBoyTarget } from "./game-boy-debugger.js";
import { hex } from "./hex.js";
import { readGameBoyStorage, type GameBoySession, type GameBoyWalkthrough } from "./game-boy-session.js";

type PartyLayout = NonNullable<GameBoyWalkthrough["trade"]>["party"];

function showParty(row: HTMLTableRowElement, board: GameBoySession["machine"], layout: PartyLayout) {
  const { ram, save, size, species, level, trainer } = layout;
  const live = Uint8Array.from({ length: size }, (_, i) => board.work.read(ram - 0xc000 + i));
  const stored = board.cartridge.batteryBytes().subarray(save, save + size);
  function member(bytes: Uint8Array) {
    if (!bytes[0] || bytes[0] > 6) return "—";
    const id = bytes[species]!;
    const name = id === 0xb0 ? "Charmander" : id === 0xb1 ? "Squirtle" : "$" + hex(id, 2);
    const ot = bytes[trainer]! * 256 + bytes[trainer + 1]!;
    return `${name} Lv ${bytes[level]} · $${hex(ot, 4)}`;
  }
  row.cells[1]!.textContent = member(live);
  row.cells[2]!.textContent = member(stored);
  const same = live.every((value, i) => value === stored[i]);
  row.cells[3]!.textContent = same ? `${size} match` : "Differ";
  row.classList.toggle("gb-differ", !same);
}

export function createGameBoyWalkthrough(panel: HTMLElement, guide: GameBoyWalkthrough,
  current: () => GameBoySession, debug: GameBoyDebugger, resume: (target: GameBoyTarget) => void) {
  const prepare = panel.querySelector<HTMLButtonElement>("[data-prepare]")!;
  const finish = panel.querySelector<HTMLButtonElement>("[data-finish]")!;
  const status = panel.querySelector<HTMLElement>("[data-guide-status]")!;
  const rows = [...panel.querySelectorAll<HTMLElement>("[data-x]")];
  const buttons = [...panel.querySelectorAll<HTMLButtonElement>("[data-guide-stop]")];
  const solo = panel.querySelector<HTMLElement>("[data-solo]")!;
  const match = panel.querySelector<HTMLElement>("[data-match]")!;
  const parties = panel.querySelector<HTMLTableElement>("[data-parties]")!;
  const both = panel.querySelector<HTMLButtonElement>("[data-move-both]")!;
  const result = panel.querySelector<HTMLElement>("[data-match-result]")!;
  const link = panel.querySelector<HTMLAnchorElement>("[data-walkthrough-link]")!;
  const colorLink = panel.querySelector<HTMLAnchorElement>("[data-color-link]")!;
  const { start, end } = guide.move;

  prepare.onclick = () => {
    const session = current();
    if (session.trade) {
      const stop = session.nextTradeStop;
      if (!stop) return;
      if (!session.sequence) session.schedule("trade");
      resume({ kind: "frame", frame: stop.frame });
      return;
    }
    if (!session.sequence) session.schedule("prepare");
    resume({ kind: "frame", frame: session.peer ? guide.link!.pause : start });
  };
  both.onclick = () => {
    const session = current();
    if (!session.sequence) session.schedule("move");
    resume({ kind: "frame", frame: guide.link!.end });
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
    if (!supported) return "Load Tetris (World, Rev 1) to trace a Left press, or link two copies of Pokémon Red for a trade.";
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
    const colorGuide = session.model === "cgb" && !supported;
    link.hidden = prepare.hidden = colorGuide;
    colorLink.hidden = !colorGuide;
    if (colorGuide) {
      solo.hidden = match.hidden = parties.hidden = true;
      status.textContent = "Pause and choose Inspect pixel. Select a dot to follow its map entry, tile and palette. The LCD retains the last scanned colour even if the game has already changed the next frame.";
      return;
    }
    const ready = runnable && supported;
    solo.hidden = !!session.peer;
    match.hidden = !session.peer || !!session.trade;
    parties.hidden = !session.trade || !runnable;
    if (session.trade) {
      if (runnable) {
        const [first, second] = parties.tBodies[0]!.rows;
        showParty(first!, machine, session.trade.party);
        showParty(second!, session.peer!, session.trade.party);
      }
      const reached = session.trade.stops.find(stop => stop.frame === frame);
      const next = session.nextTradeStop;
      link.hash = "trading-over-the-cable";
      prepare.disabled = !runnable || !next || (!sequence && !reached && machine.clock.ticks !== 0);
      prepare.textContent = next?.label ?? "Trade completed";
      if (sequence) status.textContent = `${next!.label} · frame ${frame} of ${next!.frame}`;
      else if (reached) status.textContent = reached.note;
      else status.textContent = machine.clock.ticks ? "Restore a trade stop or power on to start again."
        : "Pokémon Red · Import the Viridian saves in Cartridge. RED goes in P1 and ASH in P2.";
      return;
    }
    link.hash = session.peer ? "two-players-on-one-cable" : "from-left-to-four-moving-blocks";
    prepare.disabled = !ready || (machine.clock.ticks !== 0 && sequence !== "prepare");
    prepare.textContent = sequence === "prepare" ? "Continue preparation" : session.peer ? "Prepare match" : "Prepare first piece";
    if (session.peer && guide.link) {
      const { pause, end } = guide.link;
      both.disabled = !ready || (frame !== pause && sequence !== "move");
      both.textContent = sequence === "move" ? "Continue match" : "Move both";
      if (!supported) status.textContent = "Use two copies of Tetris (World, Rev 1) or Pokémon Red for a linked walkthrough.";
      else if (sequence === "move") status.textContent = `Playing to frame ${end}. Watch the pieces move apart.`;
      else if (frame === pause && machine.chip.serialBits() === 4 && session.peer.chip.serialBits() === 4) {
        status.textContent = "Half a byte. Save a checkpoint for both players. Try Next bit or Move both.";
      } else if (frame === pause) status.textContent = "Follow the next bit, restore the checkpoint or move both pieces.";
      else if (frame === end) status.textContent = "Both pieces moved. Restore the checkpoint to repeat the exchange.";
      else if (!machine.clock.ticks || sequence === "prepare") status.textContent = `Prepare match selects two players and pauses mid-transfer at frame ${pause}.`;
      else status.textContent = "Restore the half-byte checkpoint or power on to prepare a match.";
      const x = (board: typeof machine) => board.objects.read(17) - 8;
      result.textContent = supported && frame === end ? `First block · P1 x=${x(machine)} · P2 x=${x(session.peer)}` : "";
      return;
    }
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
