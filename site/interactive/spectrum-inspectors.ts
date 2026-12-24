import type { SpectrumWait } from "../../src/machines/z80/spectrum/contention.js";
import { spectrumBus, type SpectrumBusSample } from "../../src/machines/z80/spectrum/floating-bus.js";
import { spectrumHalfRows } from "../../src/machines/z80/spectrum/keyboard.js";
import type { Spectrum } from "../../src/machines/z80/spectrum/runtime.js";
import { createBreakpointView } from "./breakpoint-view.js";
import { hex } from "./hex.js";
import { decodeInstructionBreakpoints, type InstructionBreakpoint } from "./instruction-debugger.js";
import { parseMemoryAddress } from "./memory-window.js";
import { spectrumColour, type SpectrumDebugger, type SpectrumStop, type SpectrumTarget } from "./spectrum-debugger.js";
import { spectrumExamples } from "./spectrum-input.js";
import type { createSpectrumSession } from "./spectrum-session.js";

const address = (n: number) => `$${hex(n, 4)}`;
const byte = (n: number) => `$${hex(n, 2)}`;
type Run = (target: SpectrumTarget) => void;

export function createSpectrumPoints(root: HTMLElement, debug: SpectrumDebugger,
  memory: { applyAddress(): number | undefined; readonly inputAddress: number | undefined }, changed: () => void) {
  function list(kind: "execute" | "read" | "write") {
    let points: readonly InstructionBreakpoint[] = [];
    return createBreakpointView(root.querySelector(`[data-points-${kind}]`), {
      kind: kind === "execute" ? "breakpoint" : "watchpoint", key: `dromaios:spectrum:${kind}:1`, maximum: 0xffff,
      decode: text => decodeInstructionBreakpoints(text, [], 0xffff).filter(p => kind !== "write" || p.address >= 0x4000),
      parseAddress(text) {
        const address = parseMemoryAddress(text, 0xffff);
        if (kind === "write" && address < 0x4000) throw new Error("RAM starts at $4000.");
        return { address };
      },
      values: () => points,
      set(values) {
        points = values;
        const enabled = values.filter(point => point.enabled).map(point => point.address);
        if (kind === "execute") debug.setBreakpoints(values);
        else if (kind === "read") debug.setReads(enabled);
        else debug.setWrites(enabled);
      },
      changed,
    })!;
  }
  const breaks = list("execute"), reads = list("read"), writes = list("write");
  const controls = (["read", "write"] as const).map(kind => {
    const button = root.querySelector<HTMLButtonElement>(`[data-watch-${kind}]`)!;
    const points = kind === "read" ? reads : writes;
    button.onclick = () => {
      const at = memory.applyAddress();
      if (at !== undefined && (kind === "read" || at >= 0x4000)) points.toggle(at);
    };
    return () => {
      const at = memory.inputAddress;
      const valid = at !== undefined && (kind === "read" || at >= 0x4000);
      button.disabled = !valid;
      button.title = valid ? `Toggle ${kind} watch at ${address(at)}`
        : "Select a valid address in " + (kind === "read" ? "Memory" : "RAM");
      button.setAttribute("aria-pressed", String(at !== undefined && !!points.at(at)?.enabled));
    };
  });
  return { breaks, writes, refresh: () => controls.forEach(update => update()) };
}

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

export function createSpectrumWalkthrough(root: HTMLElement, debug: SpectrumDebugger, run: Run,
  browse: (address: number) => void, current: () => ReturnType<typeof createSpectrumSession>, changed: () => void) {
  const guides: Record<keyof typeof spectrumExamples, SpectrumStop[]> = JSON.parse(root.querySelector("[data-spectrum-stops]")!.textContent!);
  const guide = root.querySelector<HTMLAnchorElement>("[data-guide-link]")!;
  const sections = {
    PRINT: guide.hash, POKE: "two-colours-in-one-cell", BEEP: "hearing-the-speaker",
    SAVE: "saving-a-program", LOAD: "loading-the-recording", RUN: "loading-the-recording",
  };
  const choice = root.querySelector<HTMLSelectElement>("[data-guide-choice]")!;
  const button = (name: string) => root.querySelector<HTMLButtonElement>(`[data-${name}]`)!;
  const go = button("guide-run"), next = button("guide-next");
  const condition = root.querySelector<HTMLElement>("[data-guide-condition]")!;
  const status = root.querySelector<HTMLElement>("[data-guide-status]")!;
  const note = root.querySelector<HTMLElement>("[data-guide-note]")!;
  const stops: { stop: SpectrumStop; section: string }[] = [];
  const queues = (Object.keys(spectrumExamples) as (keyof typeof spectrumExamples)[]).map(command => {
    const first = stops.length;
    stops.push(...guides[command].map(stop => ({ stop, section: sections[command] })));
    const queue = button("queue-" + command.toLowerCase());
    queue.onclick = () => {
      current().keyboard.send(spectrumExamples[command]);
      show(command === "PRINT" ? 1 : first);
      changed();
    };
    const group = document.createElement("optgroup"); group.label = command;
    guides[command].forEach(({ label }, i) => group.append(new Option(`${i + 1}. ${label}`)));
    choice.append(group);
    return { command, queue };
  });
  const selected = () => stops[choice.selectedIndex]!.stop;
  function show(index: number) {
    choice.selectedIndex = index;
    const { stop, section } = stops[index]!;
    guide.hash = section;
    condition.replaceChildren("ROM ", memoryLink(stop.pc, browse));
    if (!("address" in stop)) {
      const value = stop.kind === "de" ? address(stop.value) : byte(stop.value);
      condition.append(` · ${stop.kind.toUpperCase()} = ${value} on entry`);
    } else if (stop.kind === "ram") condition.append(" · RAM ", memoryLink(stop.address, browse), ` = ${byte(stop.value)} on entry`);
    else if (stop.kind === "in") condition.append(` · IN ${address(stop.address)} = ${byte(stop.value)}`);
    else condition.append(` · ${stop.kind} `, memoryLink(stop.address, browse), ` = ${byte(stop.value)}`);
    note.textContent = stop.note;
  }
  choice.onchange = () => { show(choice.selectedIndex); changed(); };
  go.onclick = () => run(selected());
  next.onclick = () => { show(choice.selectedIndex + 1); run(selected()); };
  show(0);
  function refresh(runnable: boolean, running: boolean, message: string) {
    const { keyboard, machine, cassette } = current();
    const reached = debug.target === selected() && (debug.stop?.kind === "target" || debug.stop?.kind === "event");
    const tape = cassette.inspect();
    for (const { command, queue } of queues) {
      queue.disabled = !runnable || !machine.clock.ticks || !!keyboard.pending
        || command === "SAVE" && tape.mode !== "record"
        || command === "LOAD" && tape.current === tape.blocks;
    }
    choice.disabled = running;
    go.disabled = !runnable || reached;
    const waitingForPlay = selected() === guides.LOAD[0] && tape.mode !== "play";
    next.disabled = !runnable || !reached || waitingForPlay || !choice.selectedOptions[0]?.nextElementSibling || choice.selectedIndex === 0;
    if (reached) status.textContent = `Reached ${selected().label}. ${debug.stop?.detail ?? ""}`;
    else if (running) status.textContent = debug.target === selected() ? `Running to ${selected().label}…` : "";
    else if (debug.stop && (debug.target === selected() || debug.target?.kind === "pixel")) status.textContent = message;
    else if (keyboard.pending) status.textContent = "Input queued. Run to the selected stop.";
    else status.textContent = machine.clock.ticks ? "For SAVE, record on a blank tape. For LOAD, mount or rewind a TAP or TZX." : "Load the ROM and run to the copyright screen.";
  }
  return { refresh, reset: () => show(0) };
}
