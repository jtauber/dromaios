import { hex } from "./6502-disassembly.js";
import type { C64Stop } from "./c64-debugger.js";
import type { C64Session } from "./c64-session.js";

interface Guides {
  guide: C64Stop[];
  tone: { text: string; stops: C64Stop[] };
  flight: C64Stop[];
}

export function createC64Walkthrough(panel: HTMLElement, { guide, tone, flight }: Guides, actions: {
  current(): C64Session;
  start(stop: C64Stop, text?: string): void;
  resume(stop: C64Stop): void;
  browse(address: number): void;
  cancel(): void;
}) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => panel.querySelector<T>(`[data-${key}]`)!;
  const command = at<HTMLButtonElement>("command"), cancel = at<HTMLButtonElement>("cancel");
  const choice = at<HTMLSelectElement>("guide-choice"), next = at<HTMLButtonElement>("guide-next");
  const run = at<HTMLButtonElement>("guide-run"), hint = at("guide-hint");
  const pc = at<HTMLButtonElement>("guide-pc"), address = at<HTMLButtonElement>("guide-address");
  const play = at<HTMLButtonElement>("tone");
  const stick = at<HTMLSelectElement>("flight-stick"), poll = at<HTMLButtonElement>("flight-poll");
  const controls = flight.find(stop => stop.input === "Idle")!;
  const stops = [...guide, ...tone.stops, ...flight];
  const selected = () => stops[choice.selectedIndex]!;
  // The visible prompt is a separate boot target.
  const print = guide.slice(1);
  function group(label: string, rows: C64Stop[]) {
    const group = document.createElement("optgroup");
    group.label = label;
    for (const stop of rows) group.append(new Option(stop.label, stop.label));
    choice.add(group);
  }
  group("PRINT 6*7", guide);
  group("SID tone", tone.stops);
  group("Elite · Fly from Lave", flight);
  function select(label: string) {
    choice.value = stops.some(stop => stop.label === label) ? label : print[0]!.label;
    const stop = selected();
    pc.textContent = "$" + hex(stop.pc);
    address.textContent = "$" + hex(stop.address);
    at("guide-kind").textContent = { execute: "wait for", read: "reads", write: "writes" }[stop.kind];
    at("guide-value").textContent = "= $" + hex(stop.value, 2) + (stop.line === null ? "" : " · line " + stop.line);
    at("guide-note").textContent = stop.note;
    run.textContent = stop.input ? "Run with " + stop.input : "Run to stop";
  }
  select("");
  pc.onclick = () => actions.browse(selected().pc);
  address.onclick = () => actions.browse(selected().address);
  choice.onchange = () => select(choice.value);
  command.onclick = () => actions.start(print[0]!);
  play.onclick = () => actions.start(tone.stops[0]!, tone.text);
  cancel.onclick = actions.cancel;
  // A guided input lasts only until the next stop or manual pause.
  // Use the physical contacts, leaving the keyboard queue untouched.
  let release: (() => void) | undefined;
  function resume(stop: C64Stop, port2?: number) {
    const { bus, keyboard } = actions.current();
    const key = stop.input;
    if (port2 !== undefined || key === "Left + Fire" || key === "Idle") {
      bus.setJoysticks(0, port2 ?? (key === "Idle" ? 0 : 20));
      release = () => bus.setJoysticks(0, 0);
    } else if (key) {
      keyboard.holds.down("walkthrough", [key]);
      release = () => keyboard.holds.up("walkthrough");
    }
    actions.resume(stop);
  }
  run.onclick = () => resume(selected());
  poll.onclick = () => resume(controls, Number(stick.value));
  let following: C64Stop | undefined;
  next.onclick = () => { if (following) resume(following); };
  let last = "";
  return {
    prompt: stops[0]!,
    select,
    refresh(session: C64Session | undefined, runnable: boolean, running: boolean, target?: { label: string }) {
      if (!running && release) { release(); release = undefined; }
      const reached = session?.stop ?? "";
      const trace = flight.some(s => s.label === reached) ? flight
        : session?.typingTone || tone.stops.some(s => s.label === reached) ? tone.stops : print;
      const atPoll = !running && session && session.bus.cpu.snapshot().pc === controls.pc &&
        session.bus.readSpace(controls.pc) === "RAM" && session.bus.peek(controls.address) === controls.value;
      at("flight").hidden = !atPoll;
      poll.disabled = stick.disabled = !runnable || !atPoll;
      const index = trace.findIndex(stop => stop.label === reached);
      following = session?.diskStep || index < 0 && !session?.guiding ? undefined : trace[index + 1];
      if (last !== reached) { last = reached; select(reached); }
      command.disabled = play.disabled = run.disabled = !runnable;
      next.disabled = !runnable || !following;
      next.textContent = following?.input ? "Next · " + following.input + " →" : "Next stop →";
      cancel.hidden = !session?.guiding;
      cancel.disabled = !runnable;
      choice.disabled = running;
      run.title = "Continue from the current state. Use PRINT 6*7 or SID tone to start typing from power-on.";
      address.disabled = pc.disabled = !session;
      hint.textContent = running && target ? "Running to " + target.label + "…"
        : index >= 0 ? `Stop ${index + 1} of ${trace.length} · ${reached}` + (following ? " → " + following.label : " · Complete")
        : "Save work before starting. For audio, choose Normal and turn on Sound in Execution.";
    },
  };
}
