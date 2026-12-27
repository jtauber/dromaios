import { hex } from "./6502-disassembly.js";
import type { C64Stop, C64Target } from "./c64-debugger.js";
import { firstProgram } from "./c64-prg.js";
import { c64Text, type C64Session } from "./c64-session.js";

interface Guides {
  guide: C64Stop[];
  tone: { text: string; stops: C64Stop[] };
  elite: { flight: C64Stop[]; save: C64Target[]; reload: C64Target[] };
}

function input(stop?: C64Target) {
  if (!stop || stop.kind === "record") return;
  return stop.keys === " " ? "Space" : stop.keys?.replace("\n", " Return") ?? stop.input;
}

function diskHint(session: C64Session, stop?: C64Target) {
  if (!stop || stop.kind === "record" || !(stop.blank || stop.file)) return;
  const disk = session.bus.drive?.disk, file = disk && firstProgram(disk);
  if (stop.blank && (file?.kind !== "empty" || !disk?.writable)) {
    return "In Drive 8, mount a formatted blank D64 and choose Writable copy.";
  }
  if (stop.file && (file?.kind !== "closed" || file.name !== stop.file)) {
    return `In Drive 8, mount the exported D64 containing ${stop.file}.`;
  }
}

export function createC64Walkthrough(panel: HTMLElement, { guide, tone, elite }: Guides, actions: {
  current(): C64Session;
  start(stop: C64Stop, text?: string): void;
  resume(stop: C64Target): void;
  drive(): void;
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
  const { flight, save, reload } = elite;
  const controls = flight.find(stop => stop.input === "Idle")!;
  const stops = [...guide, ...tone.stops, ...flight, ...save, ...reload];
  const selected = () => stops[choice.selectedIndex]!;
  // The visible prompt is a separate boot target.
  const print = guide.slice(1);
  function group(label: string, rows: C64Target[]) {
    const group = document.createElement("optgroup");
    group.label = label;
    for (const stop of rows) group.append(new Option(stop.label, stop.label));
    choice.add(group);
  }
  group("PRINT 6*7", guide);
  group("SID tone", tone.stops);
  group("Elite · Fly from Lave", flight);
  group("Elite · Save a commander", save);
  group("Elite · Reload a commander", reload);
  function select(label: string) {
    choice.value = stops.some(stop => stop.label === label) ? label : print[0]!.label;
    const stop = selected();
    at("guide-note").textContent = stop.note;
    run.textContent = input(stop) ? "Run with " + input(stop) : "Run to stop";
    address.hidden = stop.kind === "record";
    if (stop.kind === "record") {
      pc.textContent = "Drive 8";
      pc.onclick = actions.drive;
      at("guide-kind").textContent = `track ${stop.track} · sector ${stop.sector}`;
      at("guide-value").textContent = `· ≥ ${stop.bits} bits`;
    } else {
      pc.textContent = "$" + hex(stop.pc);
      pc.onclick = () => actions.browse(stop.pc);
      address.textContent = "$" + hex(stop.address);
      address.onclick = () => actions.browse(stop.address);
      at("guide-kind").textContent = { execute: "wait for", read: "reads", write: "writes" }[stop.kind];
      at("guide-value").textContent = "= $" + hex(stop.value, 2) + (stop.line === null ? "" : " · line " + stop.line);
    }
  }
  select("");
  choice.onchange = () => select(choice.value);
  command.onclick = () => actions.start(print[0]!);
  play.onclick = () => actions.start(tone.stops[0]!, tone.text);
  cancel.onclick = actions.cancel;
  // Flight uses held contacts until the next pause. Menu keys go through
  // the normal typing queue, which survives a stop partway through a key.
  let release: (() => void) | undefined;
  function resume(stop: C64Target, port2?: number) {
    if (stop.kind === "record") return actions.resume(stop);
    const message = diskHint(actions.current(), stop);
    if (message) {
      at("guide-disk").hidden = false;
      at("guide-disk").textContent = message;
      return;
    }
    const { bus, keyboard } = actions.current();
    const key = stop.input;
    if (stop.keys) keyboard.send(c64Text(stop.keys));
    else if (port2 !== undefined || key === "Left + Fire" || key === "Idle") {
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
  let following: C64Target | undefined;
  next.onclick = () => { if (following) resume(following); };
  let last = "";
  return {
    prompt: guide[0]!,
    select,
    refresh(session: C64Session | undefined, runnable: boolean, running: boolean, target?: { label: string }) {
      if (!running && release) { release(); release = undefined; }
      const reached = session?.stop ?? "";
      const trace = [flight, save, reload].find(rows => rows.some(s => s.label === reached))
        ?? (session?.typingTone || tone.stops.some(s => s.label === reached) ? tone.stops : print);
      const atPoll = !running && session && session.bus.cpu.snapshot().pc === controls.pc &&
        session.bus.readSpace(controls.pc) === "RAM" && session.bus.peek(controls.address) === controls.value;
      at("flight").hidden = !atPoll;
      poll.disabled = stick.disabled = !runnable || !atPoll;
      const index = trace.findIndex(stop => stop.label === reached);
      following = session?.diskStep || index < 0 && !session?.guiding ? undefined : trace[index + 1];
      if (last !== reached) { last = reached; select(reached); }
      command.disabled = play.disabled = run.disabled = !runnable;
      const message = runnable && session ? diskHint(session, following) : undefined;
      at("guide-disk").hidden = !message;
      at("guide-disk").textContent = message ?? "";
      next.disabled = !runnable || !following || !!message;
      next.textContent = input(following) ? "Next · " + input(following) + " →" : "Next stop →";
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
