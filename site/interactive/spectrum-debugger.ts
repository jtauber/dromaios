import type { CpuZ80Snapshot } from "../../src/components/cpus/generated/z80-cpu.js";
import type { SpectrumWait } from "../../src/machines/z80/spectrum/contention.js";
import { inspectSpectrumPixel } from "../../src/machines/z80/spectrum/display.js";
import type { SpectrumBusSample } from "../../src/machines/z80/spectrum/floating-bus.js";
import type { SpectrumPicture } from "../../src/machines/z80/spectrum/picture.js";
import type { Spectrum, stepSpectrum } from "../../src/machines/z80/spectrum/runtime.js";
import { hex } from "./hex.js";
import { createInstructionDebugger, type InstructionBreakpoint } from "./instruction-debugger.js";
import { createRamWriteCapture } from "./ram-write-capture.js";
import { decodeZ80, type Z80Catalogue } from "./z80-disassembly.js";

type Boundary = ReturnType<typeof stepSpectrum>;
type Pixel = ReturnType<typeof inspectSpectrumPixel>;
type Transfer = { pc: number; port: number; value: number };
type Interrupt = { pc: number; destination: number; ticks: number; clocks: number };
export type SpectrumStop = { label: string; pc: number; note: string; value: number } & (
  | { kind: "a" | "de" | "return" }
  | { kind: "ram" | "frame" | "in" | "read" | "write"; address: number }
);
export type SpectrumTarget = SpectrumStop | { kind: "irq" | "contention" | "io-wait" }
  | { kind: "floating"; skipIdle: boolean } | { kind: "pixel"; x: number; y: number };

const address = (n: number) => `$${hex(n, 4)}`;
const byte = (n: number) => `$${hex(n, 2)}`;
const location = (pc: number) => ({ address: pc, space: pc < 0x4000 ? "ROM" : "RAM" });
const colours = ["black", "blue", "red", "magenta", "green", "cyan", "yellow", "white"];
export const spectrumColour = (index: number) => (index & 8 ? "bright " : "") + colours[index & 7];

function describeChange(before: Pixel, after: Pixel) {
  const changes = [`(${after.x},${after.y}) ${spectrumColour(before.colour)} → ${spectrumColour(after.colour)}`];
  if (before.byte !== after.byte) changes.push(`${address(after.bitmap)} ${byte(before.byte)} → ${byte(after.byte)}`);
  if (before.colours !== after.colours) changes.push(`${address(after.attribute)} ${byte(before.colours)} → ${byte(after.colours)}`);
  if (changes.length === 1) changes.push("FLASH phase");
  return changes.join(" · ");
}

/** Execution stops precede a fetch. Port, data, interrupt and display observations follow the boundary. */
// A standard two-block LOAD spends nearly four million instructions measuring pulses.
export function createSpectrumDebugger(current: () => { machine: Spectrum; picture: SpectrumPicture },
  catalogue: Z80Catalogue, budget = 5_000_000) {
  const policy = createInstructionDebugger(budget);
  const stores = createRamWriteCapture(() => current().machine.ram);
  let cpu: CpuZ80Snapshot | undefined, target: SpectrumTarget | undefined, pixel: Pixel | undefined;
  let input: Transfer | undefined, output: Transfer | undefined, interrupt: Interrupt | undefined;
  let floating: { pc: number; port: number; sample: SpectrumBusSample } | undefined;
  let contention: { pc: number; clocks: number; waits: readonly SpectrumWait[] } | undefined;
  let reads = new Set<number>(), writes = new Set<number>();
  const state = () => cpu ??= current().machine.cpu.snapshot();

  function nextLocation() {
    const { pc, halted, iff1, interruptDeferred } = state();
    const { ula, clock } = current().machine;
    // A halted CPU refreshes without fetching. An accepted interrupt also preempts the PC.
    if (iff1 && !interruptDeferred && ula.interruptActive(clock.ticks % ula.frameClocks())) return { address: pc, space: "INT" };
    return halted ? { address: pc, space: "HALT" } : location(pc);
  }
  function armStores() {
    const addresses = [...writes];
    if (target?.kind === "write") addresses.push(target.address);
    stores.watch(addresses.map(a => a - 0x4000));
  }
  function run(request?: SpectrumTarget) {
    target = request;
    pixel = request?.kind === "pixel" ? inspectSpectrumPixel(current(), request.x, request.y) : undefined;
    armStores();
    if (!request) policy.run(nextLocation());
    else if (request.kind === "ram" || request.kind === "frame" || request.kind === "return"
        || request.kind === "a" || request.kind === "de") {
      const { machine } = current();
      const { value, pc } = request;
      let firstMatch: number | undefined;
      policy.runTo(nextLocation(), pc, location(pc).space, { when() {
        if (request.kind === "return") {
          const { sp } = state();
          return machine.memory.read(sp) === (value & 255) && machine.memory.read((sp + 1) & 0xffff) === value >>> 8;
        }
        if (!("address" in request)) return state()[request.kind] === value;
        if (machine.ram.read(request.address - 0x4000) !== value) {
          firstMatch = undefined;
          return false;
        }
        if (request.kind === "ram") return true;
        // A screen number can change before the beam has fetched the finished drawing.
        firstMatch ??= machine.clock.ticks;
        return machine.clock.ticks - firstMatch >= machine.ula.frameClocks();
      } });
    } else policy.stepUntil(nextLocation(), () => undefined); // Bound searches for events that may never occur.
  }
  function capture(step: () => Boundary): Boundary {
    const { record, write } = stores.armed ? stores.capture(step) : { record: step(), write: undefined };
    policy.observeBoundary();
    cpu = record.after;
    const pc = record.before.pc;
    const caller = () => {
      if ("source" in record) return `INT at ${address(pc)}`;
      if (!record.instruction) return `HALT at ${address(pc)}`;
      const { bytes } = record.instruction;
      return `${address(pc)} ${decodeZ80(catalogue, pc, at => bytes[(at - pc) & 0xffff]).assembly}`;
    };
    if ("source" in record) {
      interrupt = { pc, destination: cpu.pc, ticks: current().machine.clock.ticks - record.clocks, clocks: record.clocks };
      if (target?.kind === "irq") policy.event(location(cpu.pc), `${caller()} · ${record.clocks} T-states`);
    }
    if ("waits" in record) {
      contention = { pc, clocks: record.clocks, waits: record.waits };
      if (target?.kind === "contention" || target?.kind === "io-wait" && record.waits.some(wait => "portClock" in wait)) {
        const { clocks, nominalClocks } = record;
        policy.event(location(cpu.pc), `${caller()} · ${nominalClocks} + ${clocks - nominalClocks} = ${clocks} T-states`);
      }
    }

    // Ordinary Z80 instructions fetch their complete encoding before transferring data.
    // IM 0 obtains the encoding from the acknowledge bus instead.
    const fetched = "source" in record ? 0 : record.instruction?.bytes.length ?? 0;
    for (let i = fetched; i < record.accesses.length; i++) {
      const access = record.accesses[i]!;
      if (access.kind === "input" && "bus" in record) {
        const { bus } = record;
        floating = { pc, port: access.port, sample: bus };
        if (target?.kind === "floating" && (!target.skipIdle || bus.kind !== "idle")) {
          const source = bus.kind === "idle" ? "idle" : `${bus.kind} ${address(bus.address)}`;
          policy.event(location(cpu.pc), `${caller()} · port ${address(access.port)} · T ${bus.phase} · ${source} = ${byte(bus.value)}`);
        }
      } else if ("port" in access && !(access.port & 1)) {
        const { port, value } = access;
        if (access.kind === "output") output = { pc, port, value };
        else {
          input = { pc, port, value };
          if (target?.kind === "in" && target.pc === pc && port === target.address && value === target.value) {
            policy.event(location(cpu.pc), `${caller()} · IN ${address(port)} → ${byte(value)}`);
          }
        }
      } else if (access.kind === "read" && !policy.stop) {
        const { address: at, value } = access;
        const named = target?.kind === "read" && target.pc === pc && at === target.address && value === target.value;
        if (named || reads.has(at)) {
          const detail = `${caller()} · read ${address(at)} = ${byte(value)}`;
          if (named) policy.event(location(cpu.pc), detail);
          else policy.watchpoint(location(cpu.pc), detail);
        }
      }
    }
    if (write && !policy.stop) {
      const at = write.address + 0x4000;
      const named = target?.kind === "write" && target.pc === pc && at === target.address && write.after === target.value;
      if (named || writes.has(at)) {
        const detail = `${caller()} · wrote ${address(at)} · ${byte(write.before)} → ${byte(write.after)}`;
        if (named) policy.event(location(cpu.pc), detail);
        else policy.watchpoint(location(cpu.pc), detail);
      }
    }
    if (pixel && !policy.stop) {
      const before = pixel;
      pixel = inspectSpectrumPixel(current(), before.x, before.y);
      if (before.colour !== pixel.colour) policy.event(location(cpu.pc), `ULA fetch T ${pixel.phase} · ${describeChange(before, pixel)}`);
    }
    return record;
  }
  return {
    get input() { return input; }, get output() { return output; }, get interrupt() { return interrupt; },
    get floating() { return floating; },
    get contention() { return contention; },
    get stop() { return policy.stop; },
    get target() { return target; },
    setBreakpoints(points: readonly InstructionBreakpoint[]) {
      policy.setBreakpoints(points.map(point => ({ ...point, space: location(point.address).space })));
    },
    setReads(addresses: readonly number[]) { reads = new Set(addresses); },
    setWrites(addresses: readonly number[]) { writes = new Set(addresses); armStores(); },
    run, capture,
    beforeStep: () => policy.beforeStep(nextLocation),
    reset() {
      policy.reset(); cpu = target = pixel = input = output = floating = interrupt = contention = undefined;
      armStores(); stores.reconnect();
    },
  };
}

export type SpectrumDebugger = ReturnType<typeof createSpectrumDebugger>;
