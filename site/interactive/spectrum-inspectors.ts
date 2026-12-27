import type { SpectrumWait } from "../../src/machines/z80/spectrum/contention.js";
import { spectrumBus, type SpectrumBusSample } from "../../src/machines/z80/spectrum/floating-bus.js";
import { spectrumHalfRows, type SpectrumKey } from "../../src/machines/z80/spectrum/keyboard.js";
import type { Spectrum } from "../../src/machines/z80/spectrum/runtime.js";
import { hex } from "./hex.js";
import { spectrumColour, type SpectrumDebugger, type SpectrumStop, type SpectrumTarget } from "./spectrum-debugger.js";
import { spectrumExamples } from "./spectrum-input.js";
import type { createSpectrumSession } from "./spectrum-session.js";

const address = (n: number) => `$${hex(n, 4)}`;
const byte = (n: number) => `$${hex(n, 2)}`;
type Run = (target: SpectrumTarget) => void;

function describeWait(wait: SpectrumWait) {
  const at = address(wait.address);
  const cycle = "portClock" in wait
    ? `${wait.kind === "input" ? "IN" : "OUT"} ${at} · clock ${wait.portClock}/4`
    : `${wait.kind} ${at}`;
  return `T ${wait.phase} · ${cycle} · +${wait.delay} T`;
}

function memoryLink(at: number, browse: (address: number) => void) {
  const element = document.createElement("button");
  element.className = "lab-memory-link"; element.type = "button";
  element.textContent = address(at); element.title = "Show in Memory"; element.onclick = () => browse(at);
  return element;
}

export function createSpectrumUlaView(panel: HTMLElement, debug: SpectrumDebugger, run: Run,
  browse: (address: number) => void) {
  const at = (name: string) => panel.querySelector<HTMLElement>(`[data-ula-${name}]`)!;
  const table = panel.querySelector<HTMLTableSectionElement>("[data-ula-rows]")!;
  const button = panel.querySelector<HTMLButtonElement>("[data-next-irq]")!;
  button.onclick = () => run({ kind: "irq" });
  panel.querySelector<HTMLButtonElement>("[data-next-wait]")!.onclick = () => run({ kind: "contention" });
  panel.querySelector<HTMLButtonElement>("[data-next-io-wait]")!.onclick = () => run({ kind: "io-wait" });
  const skipIdle = panel.querySelector<HTMLInputElement>("[data-skip-idle]")!;
  panel.querySelector<HTMLButtonElement>("[data-next-floating]")!.onclick = () => run({ kind: "floating", skipIdle: skipIdle.checked });
  function showBus(field: HTMLElement, label: string, sample: SpectrumBusSample) {
    field.replaceChildren(`${label} · T ${sample.phase} · ${sample.kind}`);
    if (sample.kind !== "idle") field.append(" ", memoryLink(sample.address, browse));
    field.append(` = ${byte(sample.value)}`);
  }
  let last: SpectrumDebugger["floating"];
  const matrix = spectrumHalfRows.map((keys, index) => {
    const row = table.insertRow();
    row.insertCell().textContent = `A${index + 8}`;
    row.insertCell().textContent = address(0xfffe ^ (0x100 << index));
    const cells = keys.map(key => {
      const cell = row.insertCell(); cell.textContent = key;
      return cell;
    });
    return { row, cells };
  });
  function transfer(port: SpectrumDebugger["input"]) {
    return port ? `${address(port.pc)} · ${address(port.port)} = ${byte(port.value)}` : "—";
  }
  return (machine: Spectrum) => {
    const { ula, clock, ram } = machine;
    const { output, keys } = ula.snapshot(), { input, interrupt, contention } = debug;
    const phase = clock.ticks % ula.frameClocks();
    const counter = 0x5c78 - 0x4000;
    const frames = ram.read(counter) | ram.read(counter + 1) << 8 | ram.read(counter + 2) << 16;
    at("phase").textContent = `Line ${Math.floor(phase / ula.lineClocks())} · T ${phase % ula.lineClocks()} · INT ${ula.interruptActive(phase) ? "low" : "high"}`;
    at("frames").textContent = `FRAMES ${frames.toLocaleString()}`;
    showBus(at("bus"), "Bus now", spectrumBus(machine, clock.ticks));
    const { floating } = debug;
    if (!floating) at("floating").textContent = "No floating read observed";
    else if (floating !== last) {
      showBus(at("floating"), `${address(floating.pc)} · IN ${address(floating.port)}`, floating.sample);
    }
    last = floating;
    at("waits").textContent = contention
      ? [`Last wait · ${address(contention.pc)} · ${contention.clocks} T total`, ...contention.waits.map(describeWait)].join("\n")
      : "No wait observed";
    at("irq").textContent = interrupt ? `INT ${address(interrupt.pc)} → ${address(interrupt.destination)} · frame ${Math.floor(interrupt.ticks / ula.frameClocks())} +${interrupt.ticks % ula.frameClocks()} · ${interrupt.clocks} T` : "No INT observed";
    at("output").textContent = `OUT ${transfer(debug.output)} · latch ${byte(output)} · ${spectrumColour(ula.border())} · MIC ${+ula.mic()} · SPK ${+ula.speaker()}`;
    at("input").textContent = `IN ${transfer(input)} · EAR ${+ula.ear()}` + (input ? ` · D4…D0 ${(input.value & 31).toString(2).padStart(5, "0")}` : "");
    matrix.forEach(({ row, cells }, index) => {
      row.classList.toggle("is-read", !!input && !(input.port & (0x100 << index)));
      cells.forEach((cell, bit) => cell.classList.toggle("is-down", !!(keys[index]! & (1 << bit))));
    });
  };
}

type GuideStop = SpectrumStop & { key?: SpectrumKey; hold?: boolean; tape?: "record" | "play" };
type Example = keyof typeof spectrumExamples;
type Guide = Example | "Elite save" | "Elite reload";

export function createSpectrumWalkthrough(root: HTMLElement, debug: SpectrumDebugger, run: Run,
  browse: (address: number) => void, current: () => ReturnType<typeof createSpectrumSession>, changed: () => void) {
  const guides: Record<Guide, GuideStop[]> = JSON.parse(root.querySelector("[data-spectrum-stops]")!.textContent!);
  const guide = root.querySelector<HTMLAnchorElement>("[data-guide-link]")!;
  const sections = {
    PRINT: guide.hash, POKE: "two-colours-in-one-cell", BEEP: "hearing-the-speaker",
    SAVE: "saving-a-program", LOAD: "loading-the-recording", RUN: "loading-the-recording",
    "Elite save": "saving-a-commander-in-elite", "Elite reload": "reloading-a-commander-in-elite",
  };
  const choice = root.querySelector<HTMLSelectElement>("[data-guide-choice]")!;
  const button = (name: string) => root.querySelector<HTMLButtonElement>(`[data-${name}]`)!;
  const go = button("guide-run"), next = button("guide-next");
  const condition = root.querySelector<HTMLElement>("[data-guide-condition]")!;
  const status = root.querySelector<HTMLElement>("[data-guide-status]")!;
  const note = root.querySelector<HTMLElement>("[data-guide-note]")!;
  const stops: { stop: GuideStop; command: Guide }[] = [];
  function group(command: Guide, label: string) {
    const first = stops.length;
    const group = document.createElement("optgroup");
    group.label = label;
    guides[command].forEach((stop, i) => {
      stops.push({ stop, command });
      group.append(new Option(`${i + 1}. ${stop.label}`));
    });
    choice.append(group);
    return first;
  }
  const queues = (Object.keys(spectrumExamples) as Example[]).map(command => {
    const first = group(command, command);
    const queue = button("queue-" + command.toLowerCase());
    queue.onclick = () => {
      current().keyboard.send(spectrumExamples[command]);
      show(command === "PRINT" ? 1 : first);
      changed();
    };
    return { command, queue };
  });
  group("Elite save", "Elite · Save a commander");
  group("Elite reload", "Elite · Reload a commander");
  const selected = () => stops[choice.selectedIndex]!.stop;
  function show(index: number) {
    choice.selectedIndex = index;
    const { stop, command } = stops[index]!;
    guide.hash = sections[command];
    guide.textContent = command in spectrumExamples ? "Follow the ROM ↗" : "Commander guide ↗";
    condition.replaceChildren(stop.pc < 0x4000 ? "ROM " : "RAM ", memoryLink(stop.pc, browse));
    if (stop.kind === "return") condition.append(" · return to ", memoryLink(stop.value, browse));
    else if (!("address" in stop)) {
      const value = stop.kind === "de" ? address(stop.value) : byte(stop.value);
      condition.append(` · ${stop.kind.toUpperCase()} = ${value} on entry`);
    } else if (stop.kind === "ram" || stop.kind === "frame") {
      condition.append(" · RAM ", memoryLink(stop.address, browse), " = " + byte(stop.value),
        stop.kind === "frame" ? " after one frame" : " on entry");
    } else if (stop.kind === "in") condition.append(` · IN ${address(stop.address)} = ${byte(stop.value)}`);
    else condition.append(` · ${stop.kind} `, memoryLink(stop.address, browse), ` = ${byte(stop.value)}`);
    note.textContent = stop.note;
  }

  let release: (() => void) | undefined;
  let restored: GuideStop | undefined;
  function resume(index: number) {
    restored = undefined;
    show(index);
    const { key, hold } = selected();
    const { keyboard, holds } = current();
    if (key && hold) {
      holds.down("walkthrough", [key]);
      release = () => holds.up("walkthrough");
    } else if (key) keyboard.send([[key]]);
    run(selected());
  }
  choice.onchange = () => { show(choice.selectedIndex); changed(); };
  go.onclick = () => resume(choice.selectedIndex);
  next.onclick = () => resume(choice.selectedIndex + 1);
  function reset(label?: string) {
    const index = stops.findIndex(row => row.stop.label === label);
    restored = stops[index]?.stop;
    show(Math.max(index, 0));
  }
  reset();
  function reached() {
    return restored === selected() || debug.target === selected() && (debug.stop?.kind === "target" || debug.stop?.kind === "event");
  }
  function refresh(runnable: boolean, running: boolean, message: string) {
    if (!running && release) { release(); release = undefined; }
    if (running || debug.stop || debug.target) restored = undefined;
    const { keyboard, machine, cassette } = current();
    const tape = cassette.inspect();
    for (const { command, queue } of queues) {
      queue.disabled = !runnable || !machine.clock.ticks || !!keyboard.pending
        || command === "SAVE" && tape.mode !== "record"
        || command === "LOAD" && tape.current === tape.blocks;
    }
    const here = reached(), stop = selected();
    const following = choice.selectedOptions[0]?.nextElementSibling ? stops[choice.selectedIndex + 1]?.stop : undefined;
    const action = here ? following : stop;
    const waiting = action?.tape === "record" && tape.mode !== "record" ? "Choose Record on a blank tape."
      : action?.tape === "play" && (tape.mode !== "play" || tape.format !== "TAP") ? "Play the exported commander TAP."
      : stop === guides.LOAD[0] && here && tape.mode !== "play" ? "Choose Play in Cassette." : "";
    const key = action?.key && (action.hold ? "hold " : "") + action.key;
    choice.disabled = running;
    go.disabled = !runnable || here || !!waiting;
    go.textContent = !here && key ? "Run with " + key : "Run to stop";
    next.disabled = !runnable || !here || !!waiting || !following || choice.selectedIndex === 0;
    next.textContent = here && key ? "Next · " + key + " →" : "Next stop →";
    if (here) status.textContent = `Reached ${stop.label}. ${waiting || debug.stop?.detail || ""}`;
    else if (running) status.textContent = debug.target === stop ? `Running to ${stop.label}…` : "";
    else if (waiting) status.textContent = waiting;
    else if (debug.stop && (debug.target === stop || debug.target?.kind === "pixel")) status.textContent = message;
    else if (keyboard.pending) status.textContent = "Input queued. Run to the selected stop.";
    else status.textContent = machine.clock.ticks ? "For SAVE, record on a blank tape. For LOAD, mount or rewind a TAP or TZX." : "Load the ROM and run to the copyright screen.";
  }
  return { refresh, reset, bookmark: () => reached() ? selected().label : undefined };
}
