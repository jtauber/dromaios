import { hex } from "./6502-disassembly.js";
import type { C64Prompts, C64RunTarget, C64Stop, C64Target } from "./c64-debugger.js";
import { describeIecStop } from "./c64-iec-stops.js";
import { describeTrackStop, type TrackCondition } from "./c64-track.js";
import { describeFileStop, type C64FileCondition } from "./c64-file-stops.js";
import { firstProgram, firstProgramName } from "./c64-prg.js";
import { c64Text, type C64Session } from "./c64-session.js";

interface Guides {
  guide: C64Stop[];
  tone: { text: string; stops: C64Stop[] };
  elite: { loader: C64Target[]; ordinary: C64Target[]; flight: C64Stop[]; save: C64Target[]; reload: C64Target[] };
  ultima: { begin: C64Stop[]; turn: C64Stop[]; party: C64Target[]; journey: C64Stop[]; destiny: C64Target[] };
}

function input(stop?: C64Target) {
  if (stop?.kind === "sid" || stop?.kind === "record") return stop.keys === " " ? "Space" : stop.keys;
  if (!stop || !("pc" in stop)) return;
  return stop.keys === " " ? "Space" : stop.keys?.replace("\n", " Return") ?? stop.input;
}

function diskHint(session: C64Session, stop?: C64Target) {
  if (stop?.kind === "track" && stop.boot && !session.bus.drive?.disk) return "Mount a D64 in Drive 8 before booting.";
  if (stop?.kind === "record" && stop.keys && !session.bus.drive?.disk?.writable) {
    return "Mount the save disk and choose Writable copy before continuing.";
  }
  if (!stop || !("pc" in stop)) return;
  const disk = session.bus.drive?.disk;
  if (stop.disk) {
    if (!disk || firstProgramName(disk) !== stop.disk.first) {
      return "In Drive 8, mount the Play D64" + (stop.disk.writable ? " and choose Writable copy." : " you exported.");
    }
    if (stop.disk.writable && !disk.writable) return "In Drive 8, choose Writable copy before continuing.";
  }
  if (!(stop.blank || stop.file)) return;
  const file = disk && firstProgram(disk);
  if (stop.blank && (file?.kind !== "empty" || !disk?.writable)) {
    return "In Drive 8, mount a formatted blank D64 and choose Writable copy.";
  }
  if (stop.file && (file?.kind !== "closed" || file.name !== stop.file)) {
    return `In Drive 8, mount the exported D64 containing ${stop.file}.`;
  }
}

// All the turn prompts are JSRs to the game's keyboard reader. A short
// tap can fall between scans in combat. Once the call returns, even a
// long redraw must never cause a second tap on the next character's turn.
export function c64Turn({ bus, keyboard }: C64Session, keys: string, stops: C64Stop[]): C64Prompts {
  const chords = c64Text(keys);
  keyboard.send(chords);
  const pc = bus.cpu.snapshot().pc;
  let retries = chords.length === 1 && bus.peek(pc) === 0x20 ? 3 : 0;
  let next = bus.clock + 300_000;
  return {
    kind: "prompts", label: "Next prompt", stops,
    pollInput(address) {
      if (address === pc + 3) retries = 0;
      if (retries && bus.clock >= next && keyboard.settled) {
        keyboard.send(chords);
        retries--;
        next = bus.clock + 300_000;
      }
    },
  };
}

export function createC64Walkthrough(panel: HTMLElement, { guide, tone, elite, ultima }: Guides, actions: {
  current(): C64Session;
  start(stop: C64Stop, text?: string): void;
  boot(stop: C64Target): void;
  sound(): void;
  resume(stop: C64RunTarget): void;
  drive(): void;
  driveCode(address: number): void;
  driveMemory(address: number): void;
  iec(): void;
  track(point: TrackCondition): void;
  files(condition: C64FileCondition): void;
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
  const { loader, ordinary, flight, save, reload } = elite;
  const controls = flight.find(stop => stop.input === "Idle")!;
  const { begin, turn, party, journey } = ultima;
  const stops: C64Target[] = [];
  const selected = () => stops[choice.selectedIndex]!;
  // The visible prompt is a separate boot target.
  const print = guide.slice(1);
  function group(label: string, rows: C64Target[]) {
    stops.push(...rows);
    const group = document.createElement("optgroup");
    group.label = label;
    for (const stop of rows) group.append(new Option(stop.label, stop.label));
    choice.add(group);
  }
  group("PRINT 6*7", guide);
  group("SID tone", tone.stops);
  group("Elite · Fast loader", loader);
  group("Elite · Ordinary loader", ordinary);
  group("Elite · Fly from Lave", flight);
  group("Elite · Save a commander", save);
  group("Elite · Reload a commander", reload);
  group("Ultima IV · Begin", begin);
  group("Ultima IV · Take a turn", turn);
  group("Ultima IV · Save the party", party);
  group("Ultima IV · Journey onward", journey);
  group("Ultima V · Disks and sound", ultima.destiny);
  const turns = panel.querySelectorAll<HTMLButtonElement>("[data-turn]");
  for (const button of turns) button.onclick = () => actions.resume(c64Turn(actions.current(), button.dataset.turn!, turn));
  function select(label: string) {
    choice.value = stops.some(stop => stop.label === label) ? label : print[0]!.label;
    const stop = selected();
    const boot = stop.kind === "track" && stop.boot;
    at("guide-note").textContent = stop.note;
    run.textContent = boot ? "Boot to stop" : input(stop) ? "Run with " + input(stop) : "Run to stop";
    run.title = boot ? "Restart both processors and boot the mounted disk."
      : "Continue from the current state. Use PRINT 6*7 or SID tone to start typing from power-on.";
    address.hidden = stop.kind !== "drive" && (!("pc" in stop) || !!stop.accumulator);
    if (stop.kind === "sid") {
      pc.textContent = "SID";
      pc.onclick = actions.sound;
      at("guide-kind").textContent = "next register write";
      at("guide-value").textContent = "";
    } else if (stop.kind === "iec" || stop.kind === "file") {
      pc.textContent = stop.kind === "iec" ? "IEC" : "Files";
      pc.onclick = stop.kind === "iec" ? actions.iec : () => actions.files(stop.condition);
      at("guide-kind").textContent = stop.kind === "iec" ? describeIecStop(stop.condition) : describeFileStop(stop.condition);
      at("guide-value").textContent = "";
    } else if (stop.kind === "track") {
      pc.textContent = "GCR";
      pc.onclick = () => actions.track(stop.condition);
      at("guide-kind").textContent = describeTrackStop(stop.condition);
      at("guide-value").textContent = "";
    } else if (stop.kind === "drive") {
      const match = stop.condition;
      pc.textContent = "1541 $" + hex(match.pc);
      pc.onclick = () => actions.driveCode(match.pc);
      address.textContent = "$" + hex(match.address);
      address.onclick = () => actions.driveMemory(match.address);
      at("guide-kind").textContent = { execute: "wait for", read: "reads", write: "writes" }[match.kind];
      at("guide-value").textContent = "= $" + hex(match.value, 2);
    } else if (stop.kind === "record") {
      pc.textContent = "Drive 8";
      pc.onclick = actions.drive;
      at("guide-kind").textContent = `track ${stop.track} · sector ${stop.sector}`;
      at("guide-value").textContent = `· ≥ ${stop.bits} bits`;
    } else {
      pc.textContent = "$" + hex(stop.pc);
      pc.onclick = () => actions.browse(stop.pc);
      address.textContent = "$" + hex(stop.address);
      address.onclick = () => actions.browse(stop.address);
      at("guide-kind").textContent = stop.accumulator ? "A" : { execute: "wait for", read: "reads", write: "writes" }[stop.kind];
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
    const message = diskHint(actions.current(), stop);
    if (message) {
      at("guide-disk").hidden = false;
      at("guide-disk").textContent = message;
      return;
    }
    if (stop.kind === "track" && stop.boot) return actions.boot(stop);
    if ("keys" in stop && stop.keys) actions.current().keyboard.send(c64Text(stop.keys));
    if (!("pc" in stop)) return actions.resume(stop);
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
  let following: C64Target | undefined;
  next.onclick = () => { if (following) resume(following); };
  let last = "";
  return {
    prompt: guide[0]!,
    select,
    refresh(session: C64Session | undefined, runnable: boolean, running: boolean, target?: { label: string }) {
      if (!running && release) { release(); release = undefined; }
      const reached = session?.stop ?? "";
      const trace = [loader, ordinary, flight, save, reload, begin, party, journey].find(rows => rows.some(s => s.label === reached))
        ?? (session?.typingTone || tone.stops.some(s => s.label === reached) ? tone.stops : print);
      const bus = session?.bus;
      const pausedPc = running ? undefined : bus?.cpu.snapshot().pc;
      const atPoll = bus && pausedPc === controls.pc &&
        bus.readSpace(controls.pc) === "RAM" && bus.peek(controls.address) === controls.value;
      at("flight").hidden = !atPoll;
      poll.disabled = stick.disabled = !runnable || !atPoll;
      const prompt = bus && turn.find(stop => stop.pc === pausedPc &&
        bus.readSpace(stop.pc) === "RAM" && bus.peek(stop.address) === stop.value);
      at("adventure").hidden = !prompt;
      if (prompt && bus) {
        for (const button of turns) button.disabled = !runnable || !prompt.actions?.includes(button.dataset.turn!);
        at("party-position").textContent = `Party (${bus.peek(0x10)},${bus.peek(0x11)}) · Moons ${bus.peek(0x22)}/${bus.peek(0x23)}`;
      }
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
      address.disabled = pc.disabled = !session;
      hint.textContent = running && target ? "Running to " + target.label + "…"
        : ultima.destiny.some(s => s.label === reached) ? reached
        : prompt ? prompt.label
        : index >= 0 ? `Stop ${index + 1} of ${trace.length} · ${reached}` + (following ? " → " + following.label : " · Complete")
        : "Save work before starting. For audio, choose Normal and turn on Sound in Execution.";
    },
  };
}
