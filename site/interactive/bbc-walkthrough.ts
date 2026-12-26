import type { BbcStop, BbcTarget } from "./bbc-debugger.js";
import { bbcText, type BbcSession } from "./bbc-session.js";
import { hex } from "./6502-disassembly.js";

const commands = {
  PRINT: "PRINT 6*7\n",
  SAVE: '*TAPE\n10 PRINT 6*7\nSAVE "ANSWER"\n',
  LOAD: '*TAPE\nLOAD "ANSWER"\n',
  RUN: "RUN\n",
};
type Command = keyof typeof commands;
export type WalkthroughStop = BbcStop & { readonly command: Command | "CAT" | "BOOT" };

export function createBbcWalkthrough(panel: HTMLElement, stops: readonly WalkthroughStop[],
  current: () => BbcSession, resume: (target: BbcTarget) => void, browse: (address: number) => void) {
  const at = (name: string) => panel.querySelector<HTMLElement>(`[data-guide-${name}]`)!;
  const choice = panel.querySelector<HTMLSelectElement>("[data-guide-choice]")!;
  const buttons = [...panel.querySelectorAll<HTMLButtonElement>("[data-command]")];
  const next = at("next") as HTMLButtonElement, run = at("run") as HTMLButtonElement;
  const tone = panel.querySelector<HTMLButtonElement>("[data-tone]")!;
  const stop = () => stops[choice.selectedIndex]!;
  for (const point of stops) choice.add(new Option(point.label, point.label));
  let paused = false;
  function canAdvance() {
    if (!paused || stops[choice.selectedIndex + 1]?.command !== stop().command) return false;
    if (stop().label !== "Recording prompt") return true;
    const { tape, keyboard, machine } = current();
    return keyboard.settled && machine.serial.motor() && tape.inspect().mode !== "play";
  }
  function describe() {
    const point = stop();
    at("pc").textContent = (point.bank ? point.bank + ":" : "$") + hex(point.pc);
    at("kind").textContent = point.kind === "execute" ? "will fetch" : point.kind === "read" ? "reads" : "writes";
    at("address").hidden = point.kind === "execute";
    at("address").textContent = "$" + hex(point.address);
    at("value").textContent = (point.kind === "execute" ? "$" : "= $") + hex(point.value, 2);
    at("note").textContent = point.note;
    next.disabled = !canAdvance();
    next.textContent = point.label === "Recording prompt" ? "Record + Return" : "Next stop →";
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
  next.onclick = () => {
    const session = current();
    if (stop().label === "Recording prompt") {
      if (session.tape.inspect().mode === "empty") session.record();
      session.keyboard.send(bbcText("\n"));
    }
    select(stops[choice.selectedIndex + 1]!.label);
    resume(stop());
  };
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
      const ready = paused && session.keyboard.settled;
      tone.disabled = !ready;
      for (const button of buttons) {
        const command = button.dataset.command;
        button.disabled = !ready || command === "LOAD" && state.mode !== "play" || command === "SAVE" && state.mode !== "empty";
      }
      choice.disabled = running;
      run.disabled = !paused;
      next.disabled = !canAdvance();
      at("hint").textContent = running ? "Following the live machine. Pause to inspect it or save a checkpoint."
        : !session.bbc.ticks ? "Start BASIC to pause at the first prompt. Choose an example to type it and reach its first stop."
        : stop().command === "CAT" || stop().command === "BOOT" ? "Use Drive 0 to start the disc example. Next stop follows a transfer without restarting it."
        : stop().label === "Recording prompt" && canAdvance() ? "Record + Return arms the tape, sends Return and waits for the first block."
        : "Start each example at a fresh prompt. Next stop continues it. Run to stop waits without typing.";
    },
  };
}
