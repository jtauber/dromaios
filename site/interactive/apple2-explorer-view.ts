import { createInstructionDebugger } from "./instruction-debugger.js";
import type { DebugLocation } from "./instruction-debugger.js";
import { createCallStack } from "./call-stack-view.js";
import { createDebuggerStatus } from "./debugger-status-view.js";
import { apple2Watchpoint, describeApple2Watchpoint } from "./apple2-watchpoints.js";
import type { MemoryWatch } from "./apple2-watches.js";
import type { Apple2MemoryChange } from "./apple2-inspection.js";
import { createApple2AccessStops, apple2DebugLocation, apple2DebugStep } from "./apple2-debugger.js";
import { apple2StorageReader } from "./apple2-inspection.js";
import { createBreakpointView } from "./breakpoint-view.js";
import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import type { createApple2Session } from "./apple2-session.js";
import { formatApple2Trace, hex, parseApple2Address, romRoutine } from "./apple2-explorer.js";
import type { Apple2TraceEntry, InstructionCatalogue } from "./apple2-explorer.js";
import { createApple2Walkthrough } from "./apple2-walkthrough.js";
import { describeFileHit, type Apple2DiskTrace } from "./apple2-disk-trace.js";
import type { RomGuide } from "./rom-guide.js";
import { createApple2Disassembly } from "./apple2-disassembly-view.js";
import { createApple2History } from "./apple2-history-view.js";
import { createApple2RomReference } from "./apple2-rom-reference-view.js";
import { createApple2DeviceHistoryView } from "./apple2-device-history-view.js";
import { createApple2DiskActivityView } from "./apple2-disk-activity-view.js";
import type { Apple2HardwareCatalogue } from "./apple2-hardware.js";
import { createApple2WatchHistory } from "./apple2-watch-history.js";
import { createEventStopList } from "./event-stop-list.js";
import { accessStopHistoryActions, mappedLocationText } from "./mapped-access-stops.js";
import { createMemoryWatchHistoryView } from "./memory-watch-history-view.js";
import { disassemble6502 } from "./apple2-explorer.js";
import { apple2RamRegions } from "./apple2-inspection.js";
import type { InspectorTool } from "./inspector-history.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];

export function createApple2Explorer(root: HTMLElement, machine: () => Machine | undefined, run: (key?: string | readonly string[]) => void, shouldUpdate: (id: string) => boolean, navigation: {
  readonly memoryAddress: () => number;
  readonly browseMemory: (address: number) => void;
  readonly inspectPixel: (x: number, y: number) => void;
  readonly browse: (tool: InspectorTool, address: number, from?: InspectorTool) => void;
  readonly browseDiskSector: (track: number, sector: number) => void;
  readonly browseDiskByte: (address: number) => void;
}, latestInstruction: () => Cpu6502StepRecord | undefined, disk?: Apple2DiskTrace) {
  const element = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-${name}]`)!;
  const catalogue = JSON.parse(element("rom-catalogue").textContent!) as RomGuide & {
    readonly instructions: InstructionCatalogue;
    readonly hardware: Apple2HardwareCatalogue;
  };
  const optional = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-${name}]`);
  const details = optional("rom-explorer"), current = optional("rom-current"), trace = optional("machine-trace");
  const routine = element<HTMLSelectElement>("rom-routine"), toRoutine = element<HTMLButtonElement>("rom-run-routine");
  const address = optional<HTMLInputElement>("rom-address"), toAddress = optional<HTMLButtonElement>("rom-run-address");
  const step = optional<HTMLButtonElement>("rom-step"), resume = optional<HTMLButtonElement>("rom-continue");
  const pause = optional<HTMLButtonElement>("rom-pause");
  const debuggerState = createInstructionDebugger();
  const location = () => apple2DebugLocation(machine()!);
  const breakpoints = createBreakpointView(root.querySelector("[data-breakpoints]"), {
    kind: "breakpoint", key: "dromaios:debugger:apple2:breakpoints", maximum: 0xffff,
    spaces: [{ value: "rom", label: "ROM only", accepts: address => address >= 0xd000 }],
    defaultSpace: (address, space) => address >= 0xd000 && space === "rom" ? "rom" : undefined,
    values: () => debuggerState.breakpoints, set: debuggerState.setBreakpoints, changed: () => disassembly?.refreshBreakpoints(),
  });
  const disassembly = createApple2Disassembly(root, catalogue, address => { debuggerState.runTo(location(), address); run(); },
    (tool, address) => navigation.browse(tool, address, "code"), { address: navigation.memoryAddress, browse: navigation.browseMemory }, breakpoints);
  const reference = createApple2RomReference(root, catalogue, (tool, address) => navigation.browse(tool, address, "rom"));
  const walkthrough = createApple2Walkthrough(root, catalogue, machine, disk?.rwts, {
    runTo: (address, space, when, limit = 10_000_000, key) => {
      // BLOAD and BRUN each take about six million instructions on the selected disk.
      debuggerState.runTo(location(), parseApple2Address(address), space, when ? { when, limit } : {});
      run(key);
    },
    browse: navigation.browse,
    browseDiskByte: navigation.browseDiskByte,
    inspectPixel: navigation.inspectPixel, latestInstruction,
  });
  const history = createApple2History(root, catalogue);
  function browseCode(target: DebugLocation): string | undefined {
    if (apple2DebugLocation(machine()!, target.address).space !== target.space) {
      return `Cannot browse $${hex(target.address)}: its observed ${target.space} mapping is no longer visible.`;
    }
    navigation.browse("code", target.address);
  }
  const devices = createApple2DeviceHistoryView(root, catalogue.hardware, catalogue.instructions, browseCode,
    address => navigation.browse("memory", address));
  const diskActivity = createApple2DiskActivityView(root, catalogue.instructions, browseCode, navigation.browseDiskSector, disk?.verified);
  const watchHistory = createApple2WatchHistory(catalogue.instructions);
  const stopPanel = optional("access-stops");
  const accessStops = createApple2AccessStops();
  const stopList = stopPanel && createEventStopList(stopPanel, { ...accessStops, storageKey: "dromaios:debugger:apple2:access:1" });
  const watchView = createMemoryWatchHistoryView(root, watchHistory, {
    ...(stopList && accessStopHistoryActions(stopList.add)),
    location: mappedLocationText,
    assembly: entry => disassemble6502(entry.caller.address, entry.bytes, catalogue.instructions),
    storageLabel: write => apple2RamRegions.find(region => region.part === write.region)!.label,
    browseCode, browseMemory: address => navigation.browse("memory", address),
  });
  const calls = createCallStack(root, {
    stackName: "SP", stackWidth: 2,
    label: location => romRoutine(location.address, location.space === "rom", catalogue.routines)?.name,
    browse: address => navigation.browse("code", address),
  });
  const stopStatus = createDebuggerStatus(root);
  step?.addEventListener("click", () => element<HTMLButtonElement>("machine-step").click());
  resume?.addEventListener("click", () => element<HTMLButtonElement>("machine-run").click());
  pause?.addEventListener("click", () => element<HTMLButtonElement>("machine-pause").click());
  function start(value: string, romOnly: boolean): void {
    try { debuggerState.runTo(location(), parseApple2Address(value), romOnly ? "rom" : undefined); }
    catch (error) { stopStatus.show((error as Error).message); return; }
    run();
  }
  toRoutine.addEventListener("click", () => start(routine.value, true));
  toAddress?.addEventListener("click", () => start(address!.value, false));
  address?.addEventListener("keydown", event => {
    if (event.key === "Enter" && toAddress && !toAddress.disabled) { event.preventDefault(); start(address.value, false); }
  });
  return {
    browseCode,
    watchHistory: (watch: MemoryWatch) => watchView?.select(watch),
    watchesChanged(watches: readonly MemoryWatch[]): void { watchHistory.configure(watches); watchView?.refresh(); },
    address: (tool: "code" | "rom") => (tool === "code" ? disassembly?.address : reference?.address) ?? 0,
    browse(tool: "code" | "rom", address: number): void {
      if (tool === "code") disassembly?.browse(address);
      else reference?.select(address);
    },
    controls: (id: string) => id === "code" ? disassembly?.controls : undefined,
    get canStepOut() { return debuggerState.canStepOut; },
    get stop() { return debuggerState.stop; },
    showDiskActivity(index: number): void { diskActivity?.pin(index); },
    reset(): void { disk?.interrupt(); debuggerState.reset(); devices?.reset(); diskActivity?.clear(); watchHistory.reset(); },
    captureDiskStep(before: DebugLocation, step: () => Cpu6502StepRecord): Cpu6502StepRecord {
      return diskActivity ? diskActivity.capture(before, step) : step();
    },
    run(): void { debuggerState.run(location()); },
    step(): void { debuggerState.step(location()); },
    stepUntil(boundary: (at: DebugLocation) => string | undefined): void { debuggerState.stepUntil(location(), boundary); },
    over(): void {
      const selected = machine()!, opcode = apple2StorageReader(selected)(selected.cpu.snapshot().pc);
      debuggerState.over(location(), opcode === undefined ? undefined : catalogue.instructions[opcode]?.stackFlow);
    },
    out(): void { debuggerState.out(location()); },
    pause(detail?: string): void { debuggerState.pause(location(), detail); },
    fail(detail: string): void { debuggerState.fail(location(), detail); },
    observe(record: Cpu6502StepRecord, before: DebugLocation, watches: readonly MemoryWatch[], changes: readonly Apple2MemoryChange[], writes: readonly Apple2MemoryChange[]): void {
      const file = disk?.observe(machine()!, record, writes);
      devices?.observe(record, before, machine()!.clock.ticks);
      const transfers = watchHistory.observe(record, before, watches, writes);
      const after = apple2DebugLocation(machine()!, record.after.pc);
      const step = apple2DebugStep(record, before, after, catalogue.instructions);
      // The MLI skips three inline bytes and synthesizes an RTI, although
      // callers use JSR. Match this particular return to the call frame.
      const mli = disk?.mli;
      if (mli?.event && !mli.event.result) {
        debuggerState.observe({ ...step, returnAddress: before.address + 6 });
      } else if (mli?.event?.result) {
        debuggerState.observe({ ...step, flow: "return" });
      } else debuggerState.observe(step);
      if (file) {
        debuggerState.event(after, describeFileHit(file, catalogue.instructions));
        return;
      }
      if (mli?.reason) { debuggerState.event(after, mli.reason); return; }
      const access = accessStops.match(before, transfers);
      if (access) {
        const routine = romRoutine(before.address, before.space === "rom", catalogue.routines);
        const assembly = disassemble6502(before.address, record.instruction.bytes, catalogue.instructions);
        debuggerState.event(after, `${accessStops.describe({ caller: before, ...access })} = $${hex(access.value, 2)} · ${routine ? routine.name + " · " : ""}${assembly}.`);
        return;
      }
      const hit = apple2Watchpoint(watches, record, catalogue.instructions, changes);
      if (hit) debuggerState.watchpoint(after, describeApple2Watchpoint(hit, record.instruction.address));
    },
    pauseBeforeStep(softwareBreakpoint?: (at: DebugLocation) => string | undefined, current = location): boolean {
      return debuggerState.beforeStep(current, softwareBreakpoint);
    },
    refresh(records: readonly Apple2TraceEntry[], available: boolean, running: boolean): void {
      for (const control of [routine, address, toRoutine, toAddress, step, resume]) {
        if (control) control.disabled = !available || running;
      }
      if (pause) pause.disabled = !running;
      stopStatus.refresh(debuggerState.stop, debuggerState.request, running);
      const selected = machine();
      if (selected) diskActivity?.refresh(selected.disk, shouldUpdate("disk"));
      walkthrough?.refresh(selected && apple2DebugLocation(selected), available, running);
      if (selected && shouldUpdate("activity")) devices?.refresh(selected.disk.inspect().installed);
      if (shouldUpdate("watches")) watchView?.refresh();
      if (selected && shouldUpdate("calls")) calls?.refresh(debuggerState.frames, debuggerState.trackingNote, address => apple2DebugLocation(selected, address));
      disassembly?.refresh(selected, records, available, running, shouldUpdate("code"));
      history?.refresh(records, shouldUpdate("trace"));
      if (selected) reference?.refresh({ pc: selected.cpu.snapshot().pc, memory: navigation.memoryAddress(),
        installed: selected.firmware.loaded, mapped: !selected.language.ramRead() }, shouldUpdate("rom"));
      if (!current || !trace) return;
      if (details instanceof HTMLDetailsElement && !details.open) return;
      if (selected === undefined) { current.textContent = "Choose a ROM to begin."; trace.textContent = ""; return; }
      const { pc } = selected.cpu.snapshot(), mapped = !selected.language.ramRead();
      const label = romRoutine(pc, mapped && selected.firmware.loaded, catalogue.routines);
      if (!selected.firmware.loaded) {
        current.textContent = `PC $${hex(pc)} · initial state; firmware not installed`;
        trace.textContent = "No instructions recorded yet. Install firmware to boot.";
        return;
      }
      current.textContent = `Next PC $${hex(pc)}${pc >= 0xd000 ? mapped ? " · ROM" : " · Language Card RAM" : ""}`
        + (label ? `\n${label.name}` : "");
      trace.textContent = records.length
        ? records.map(record => formatApple2Trace(record, catalogue.instructions, catalogue.routines)).reverse().join("\n\n")
        : "No instructions recorded yet. Step to begin.";
    },
  };
}
