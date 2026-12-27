import type { BbcStop, BbcTarget } from "./bbc-debugger.js";
import { bbcText, type BbcSession, type BbcStroke } from "./bbc-session.js";
import { hex } from "./6502-disassembly.js";

const commands = {
  PRINT: "PRINT 6*7\n",
  SAVE: '*TAPE\n10 PRINT 6*7\nSAVE "ANSWER"\n',
  LOAD: '*TAPE\nLOAD "ANSWER"\n',
  RUN: "RUN\n",
};
type Command = keyof typeof commands;
export type WalkthroughStop = BbcStop & {
  readonly command: Command | "CAT" | "BOOT" | "FLIGHT" | "TRADE" | "PROTECT" | "RELOAD" | "HOBBIT";
  readonly actions?: readonly { label: string; target: string; strokes: readonly BbcStroke[] }[];
};

export function createBbcWalkthrough(panel: HTMLElement, stops: readonly WalkthroughStop[],
  current: () => BbcSession, resume: (target: BbcTarget) => void, browse: (address: number) => void) {
  const at = (name: string) => panel.querySelector<HTMLElement>(`[data-guide-${name}]`)!;
  const choice = panel.querySelector<HTMLSelectElement>("[data-guide-choice]")!;
  const buttons = [...panel.querySelectorAll<HTMLButtonElement>("[data-command]")];
  const next = at("next") as HTMLButtonElement, run = at("run") as HTMLButtonElement;
  const idle = at("idle") as HTMLButtonElement, other = at("other") as HTMLButtonElement;
  const visibleShot = stops.find(point => point.label === "Laser on screen")!;
  const tone = panel.querySelector<HTMLButtonElement>("[data-tone]")!;
  const stop = () => stops[choice.selectedIndex]!;
  for (const point of stops) choice.add(new Option(point.label, point.label));
  let paused = false;
  function following() {
    const point = stop(), session = current();
    if (point.label === "Enter docked code" && session.catalogue?.files.some(f => f.name === "E.BEEB")) {
      return stops.find(s => s.command === "RELOAD");
    }
    if (point.label === "Write catalogue" && !session.bbc.drive.writable) {
      return stops.find(s => s.command === "PROTECT");
    }
    const next = stops[choice.selectedIndex + 1];
    return next?.command === point.command || point.label === "Enter docked code" ? next : undefined;
  }
  function canAdvance() {
    if (!paused) return false;
    const point = stop(), session = current();
    if (point.actions) {
      return session.inputReady && session.bbc.ticks >= point.earliest
        && point.actions.every(action => session.bbc.ticks < action.strokes[0]!.up)
        && session.machine.cpu.snapshot().pc === point.pc;
    }
    if (!following()) return false;
    if (point.label !== "Recording prompt") return true;
    return session.inputReady && session.machine.serial.motor() && session.tape.inspect().mode !== "play";
  }
  function describe() {
    const point = stop();
    at("pc").textContent = (point.bank ? point.bank + ":" : "$") + hex(point.pc);
    at("kind").textContent = point.kind === "execute" ? "will fetch" : point.kind === "read" ? "reads" : "writes";
    at("address").hidden = point.kind === "execute";
    at("address").textContent = "$" + hex(point.address);
    at("value").textContent = (point.kind === "execute" ? "$" : "= $") + hex(point.value, 2);
    at("note").textContent = point.note;
    next.disabled = idle.disabled = other.disabled = !canAdvance();
    idle.hidden = point.label !== "Flight";
    other.hidden = !point.actions?.[1];
    other.textContent = point.actions?.[1]?.label ?? "";
    next.textContent = point.actions?.[0]?.label ?? (point.label === "Recording prompt" ? "Record + Return" : "Next stop →");
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.command === point.command));
  }
  function select(label: string) {
    choice.value = label;
    if (choice.selectedIndex < 0) choice.selectedIndex = 0;
    describe();
  }
  choice.onchange = describe;
  at("address").onclick = () => browse(stop().address);
  at("pc").onclick = () => browse(stop().pc);
  run.onclick = () => resume(stop());
  idle.onclick = () => resume({ tick: visibleShot.earliest, label: "Idle replay · Compare $7727 and the completed field with Laser on screen." });
  function advance(index: number) {
    const session = current(), action = stop().actions?.[index];
    if (action) session.play(action.strokes);
    if (stop().label === "Recording prompt") {
      if (session.tape.inspect().mode === "empty") session.record();
      session.keyboard.send(bbcText("\n"));
    }
    select(action?.target ?? following()!.label);
    resume(stop());
  }
  next.onclick = () => advance(0);
  other.onclick = () => advance(1);
  for (const button of buttons) button.onclick = () => {
    const command = button.dataset.command as Command;
    select(stops.find(point => point.command === command)!.label);
    current().keyboard.send(bbcText(commands[command]));
    resume(stop());
  };
  tone.onclick = () => {
    const session = current();
    session.keyboard.send(bbcText("SOUND 1,-10,101,10\n"));
    resume({ tick: session.bbc.ticks + 5_200_000, label: "Mid-tone · Save a checkpoint or Run to hear the rest." });
  };
  select("");
  return {
    disc(command: "CAT" | "BOOT", trace: boolean) {
      const sequence = stops.filter(stop => stop.command === command);
      const point = trace ? sequence[0]! : sequence.at(-1)!;
      select(point.label);
      resume(point);
    },
    select, get selected() { return choice.value; },
    refresh(runnable: boolean, running: boolean) {
      const session = current(), state = session.tape.inspect();
      paused = runnable && session.bbc.ticks > 0;
      const ready = paused && session.inputReady;
      tone.disabled = !ready;
      for (const button of buttons) {
        const command = button.dataset.command;
        button.disabled = !ready || command === "LOAD" && state.mode !== "play" || command === "SAVE" && state.mode !== "empty";
      }
      choice.disabled = running;
      run.disabled = !paused;
      next.disabled = idle.disabled = other.disabled = !canAdvance();
      at("hint").textContent = running ? "Following the live machine. Pause to inspect it or save a checkpoint."
        : !session.bbc.ticks ? "Start BASIC to pause at the first prompt. Choose an example to type it and reach its first stop."
        : stop().command === "HOBBIT" ? "The Hobbit · At PLAY THEN RETURN, queue Return and run to Hills from tape. Next stop follows the byte."
        : stop().command === "TRADE" ? "Drive 0 · Inspect the catalogue, cash, cargo and file buffer. Export after BEEB saved."
        : stop().command === "RELOAD" ? "Follow E.BEEB from track 45 sector 1 to the commander's status and inventory."
        : stop().command === "FLIGHT" ? "Run to fly · , . roll · S X pitch · Space / speed · A fire · F10 launches from dock."
        : stop().label === "Enter docked code" ? "Next stop shows the title. Follow the prompts to depart from Lave."
        : stop().command === "CAT" || stop().command === "BOOT" ? "Use Drive 0 to start the disc example. Next stop follows a transfer without restarting it."
        : stop().label === "Recording prompt" && canAdvance() ? "Record + Return arms the tape, sends Return and waits for the first block."
        : "Start each example at a fresh prompt. Next stop continues it. Run to stop waits without typing.";
    },
  };
}
