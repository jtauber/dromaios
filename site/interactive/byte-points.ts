import { createBreakpointView } from "./breakpoint-view.js";
import { hex } from "./hex.js";
import { decodeInstructionBreakpoints, type InstructionBreakpoint } from "./instruction-debugger.js";
import { parseMemoryAddress } from "./memory-window.js";

const format = (n: number) => `$${hex(n, 4)}`;

interface DebugPoints {
  setBreakpoints(points: readonly InstructionBreakpoint[]): void;
  setReads(addresses: readonly number[]): void;
  setWrites(addresses: readonly number[]): void;
}

/** One set of address lists for the debugger, disassembly markers and memory buttons. */
export function createBytePoints(root: HTMLElement, debug: DebugPoints,
  memory: { applyAddress(): number | undefined; readonly inputAddress: number | undefined }, changed: () => void,
  machine: string, writeStart: number, execution?: Pick<Parameters<typeof createBreakpointView>[1],
    "decode" | "parseAddress" | "formatAddress" | "defaultSpace">, watchControls = root) {
  function list(kind: "execute" | "read" | "write") {
    let points: readonly InstructionBreakpoint[] = [];
    return createBreakpointView(root.querySelector(`[data-points-${kind}]`), {
      kind: kind === "execute" ? "breakpoint" : "watchpoint", key: `dromaios:${machine}:${kind}:1`, maximum: 0xffff,
      decode: text => decodeInstructionBreakpoints(text, [], 0xffff).filter(p => kind !== "write" || p.address >= writeStart),
      parseAddress(text) {
        const address = parseMemoryAddress(text, 0xffff);
        if (kind === "write" && address < writeStart) throw new Error(`Writable memory starts at ${format(writeStart)}.`);
        return { address };
      },
      ...(kind === "execute" && execution),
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
    const button = watchControls.querySelector<HTMLButtonElement>(`[data-watch-${kind}]`)!;
    const points = kind === "read" ? reads : writes;
    button.onclick = () => {
      const at = memory.applyAddress();
      if (at !== undefined && (kind === "read" || at >= writeStart)) points.toggle(at);
    };
    return () => {
      const at = memory.inputAddress;
      const valid = at !== undefined && (kind === "read" || at >= writeStart);
      button.disabled = !valid;
      button.title = valid ? `Toggle ${kind} watch at ${format(at)}`
        : "Select a valid address in " + (kind === "read" ? "Memory" : "RAM");
      button.setAttribute("aria-pressed", String(at !== undefined && !!points.at(at)?.enabled));
    };
  });
  return { breaks, writes, refresh: () => controls.forEach(update => update()) };
}
