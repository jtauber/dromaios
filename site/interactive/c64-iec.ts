import type { C64Bus } from "../../src/machines/6510/commodore-64/bus.js";
import { hex } from "./6502-disassembly.js";

// Physical levels, in ATN / CLK / DATA order. One means released (high).
export const wires = { ATN: 4, CLK: 2, DATA: 1 };
type Source = "c64" | "drive";
export type IecDirection = "command" | "send" | "receive";
export type IecSample = readonly [clock: number, source: Source, lines: number];

interface Decoder {
  readonly lines: number;
  readonly phase: "idle" | "ready" | "bits" | "ack";
  readonly bits: number;
  readonly value: number;
  readonly eoi: boolean;
  readonly offset: number;
  readonly addressed: "send" | "receive" | null;
  readonly channel: number | null;
  readonly opening: boolean;
  readonly openChannel: number | null;
  readonly filename: string;
}

export interface IecTransfer {
  readonly direction: IecDirection;
  readonly offset: number;
  readonly channel: number | null;
  readonly name: string;
  readonly value: number;
  readonly bits: number;
  readonly eoi: boolean;
}

/** Drive 0 and replace prefixes belong to the OPEN string, not the directory. */
export function iecFileName(name: string) {
  return name.replace(/^@?0?:/, "");
}

export interface IecEdge {
  readonly clock: number;
  readonly source: Source;
  readonly before: Decoder;
  readonly lines: number;
  readonly bit?: IecTransfer;
  readonly byte?: IecTransfer;
}

export interface IecSnapshot {
  readonly initial: Decoder;
  readonly samples: readonly IecSample[];
  /** First retained sample eligible for file links on this mount, once OPEN is observed. */
  readonly fileStart?: number;
}

const reset = { phase: "idle", bits: 0, value: 0, eoi: false } as const;
function idle(lines: number): Decoder {
  return { ...reset, lines, addressed: null, channel: null, offset: 0, opening: false, openChannel: null, filename: "" };
}

const operations: Partial<Record<number, string>> = { 6: "Channel", 14: "CLOSE", 15: "OPEN" };
export function iecCommand(value: number) {
  if (value === 0x3f) return "UNLISTEN";
  if (value === 0x5f) return "UNTALK";
  if ((value & 0xe0) === 0x20) return "LISTEN " + (value & 31);
  if ((value & 0xe0) === 0x40) return "TALK " + (value & 31);
  const command = operations[value >> 4];
  return command ? command + " " + (value & 15) : "Command $" + hex(value, 2);
}

function accepted(state: Decoder, byte: IecTransfer): Decoder {
  const next = { ...state, ...reset, offset: state.offset + 1 };
  const { direction, value } = byte;
  if (direction === "command") {
    const channel = value & 15;
    if (value >= 0x20 && value < 0x60) {
      next.addressed = value === 0x28 ? "send" : value === 0x48 ? "receive" : null;
      next.channel = null;
      next.opening = false;
    } else if (value >> 4 === 6) {
      next.channel = channel;
    } else if (value >> 4 === 15 && state.addressed === "send") {
      next.channel = channel;
      next.openChannel = channel === 15 ? null : channel;
      next.opening = true;
      next.filename = "";
    } else if (value >> 4 === 14 && channel === state.openChannel) {
      next.openChannel = null;
      next.filename = "";
    }
  } else if (state.opening && state.openChannel !== null && direction === "send") {
    // Associate an ordinary LOAD or SAVE with the last literal OPEN name.
    // Leave patterns, long names and commands unlabelled.
    if (value >= 32 && value <= 95 && state.filename.length < 16 && ![42, 63, 92].includes(value)) {
      next.filename += String.fromCharCode(value);
    } else {
      next.openChannel = null;
      next.filename = "";
    }
  }
  return next;
}

function transfer(state: Decoder, direction: IecDirection): IecTransfer {
  const { offset, value, bits, eoi, channel } = state;
  const name = direction !== "command" && !state.opening && channel !== null && channel === state.openChannel
    ? state.filename : "";
  return { direction, offset, channel, name, value, bits, eoi };
}

// Decode only handshakes seen on the cable. Neither CPU's program counter,
// RAM nor a sector read supplies a bit of the result.
function decode(edge: IecEdge): { state: Decoder; bit?: IecTransfer; byte?: IecTransfer } {
  const { before, lines, source } = edge;
  const changed = before.lines ^ lines, state = { ...before, lines };
  if (changed & wires.ATN) return { state: { ...state, ...reset, offset: 0 } };
  const direction = lines & wires.ATN ? state.addressed : "command";
  if (!direction) return { state };
  const talker = direction === "receive" ? "drive" : "c64";
  const high = !!(lines & wires.CLK), data = lines & wires.DATA;
  switch (state.phase) {
    case "idle":
      if (high && data) state.phase = "ready";
      break;
    case "ready":
      // A listener can pulse DATA low during the extended ready interval
      // before the final byte. The next falling clock still starts bit 0.
      if (high && !data && source !== talker) state.eoi = true;
      if (!high && (changed & wires.CLK) && source === talker) state.phase = "bits";
      break;
    case "bits":
      if (high && (changed & wires.CLK)) {
        if (source !== talker) return { state: { ...state, ...reset } };
        state.value |= data << state.bits;
        state.bits++;
        if (state.bits === 8) state.phase = "ack";
        return { state, bit: transfer(state, direction) };
      }
      break;
    case "ack":
      if (!high && !data && (changed & wires.DATA) && source !== talker) {
        const byte = transfer(state, direction);
        return { state: accepted(state, byte), byte };
      }
      if (high && (changed & wires.CLK)) return { state: { ...state, ...reset } };
  }
  return { state };
}

const capacity = 4096;
function valid(state: Decoder) {
  const channel = (n: number | null) => n === null || Number.isInteger(n) && n >= 0 && n < 16;
  return state && Number.isInteger(state.lines) && state.lines >= 0 && state.lines <= 7 &&
    ["idle", "ready", "bits", "ack"].includes(state.phase) &&
    Number.isInteger(state.bits) && state.bits >= 0 &&
    (state.phase === "ack" ? state.bits === 8 : state.phase === "bits" ? state.bits < 8 : state.bits === 0) &&
    Number.isInteger(state.value) && state.value >= 0 && state.value < 1 << state.bits &&
    Number.isSafeInteger(state.offset) && state.offset >= 0 && typeof state.eoi === "boolean" &&
    (state.addressed === null || state.addressed === "send" || state.addressed === "receive") &&
    channel(state.channel) && channel(state.openChannel) && typeof state.opening === "boolean" &&
    typeof state.filename === "string" && /^[ -_]{0,16}$/.test(state.filename);
}

/** Replay the retained transitions from their starting state to recover
 * both the history and any in-flight byte, without driving either port. */
export class IecMonitor {
  #state: Decoder;
  readonly #edges: IecEdge[] = [];
  #fileStart?: number;
  observe?: (edge: IecEdge) => void;
  files?: { mount(): void; accept(byte: IecTransfer): void };
  constructor(lines: number, clock: number, saved?: IecSnapshot) {
    this.#state = idle(lines);
    if (saved === undefined) return;
    if (!saved || !valid(saved.initial) || !Array.isArray(saved.samples) || saved.samples.length > capacity) {
      throw new Error("Invalid IEC history.");
    }
    this.#state = { ...saved.initial };
    let previous = 0;
    for (const sample of saved.samples) {
      if (!Array.isArray(sample) || sample.length !== 3) throw new Error("Invalid IEC transition.");
      const [at, source, levels] = sample;
      if (!Number.isSafeInteger(at) || at < previous || at > clock || (source !== "c64" && source !== "drive") ||
          !Number.isInteger(levels) || levels < 0 || levels > 7 || levels === this.#state.lines) {
        throw new Error("Invalid IEC transition.");
      }
      this.change(at, source, levels);
      previous = at;
    }
    if (this.#state.lines !== lines) throw new Error("IEC history and cable levels disagree.");
    const start = saved.fileStart;
    if (start !== undefined && (!Number.isInteger(start) || start < 0 || start >= this.#edges.length)) {
      throw new Error("Invalid IEC file history boundary.");
    }
    // Older checkpoints have no mount information. Keep the trace and wait for a new OPEN.
    this.#fileStart = start;
  }
  get state() { return this.#state; }
  get edges(): readonly IecEdge[] { return this.#edges; }
  // Exchanging disks does not change the pins. An old channel may still be sending
  // bytes, so wait for OPEN before linking either bits or bytes to the new disk.
  mediaChanged() { this.#fileStart = undefined; this.files?.mount(); }
  fileTransfer(edge: IecEdge) {
    if (this.#fileStart === undefined || !this.#edges.includes(edge, this.#fileStart)) return;
    const data = edge.byte ?? edge.bit;
    return data?.name ? data : undefined;
  }
  fileEdge(name: string, offset: number) {
    if (this.#fileStart === undefined || !name) return;
    for (let i = this.#edges.length - 1; i >= this.#fileStart; i--) {
      const edge = this.#edges[i]!, data = edge.byte ?? edge.bit;
      if (data?.offset === offset && iecFileName(data.name) === name) return edge;
    }
  }
  change(clock: number, source: Source, lines: number) {
    if (this.#state.lines === lines) return;
    const edge = { clock, source, lines, before: this.#state };
    const { state, bit, byte } = decode(edge);
    this.#state = state;
    const event = { ...edge, bit, byte };
    if (this.#edges.length === capacity) {
      this.#edges.splice(0, capacity / 4);
      if (this.#fileStart !== undefined) this.#fileStart = Math.max(0, this.#fileStart - capacity / 4);
    }
    if (this.#fileStart === undefined && byte?.direction === "command" && byte.value >> 4 === 15 && state.opening) {
      this.#fileStart = this.#edges.length;
    }
    this.#edges.push(event);
    if (byte && this.#fileStart !== undefined) this.files?.accept(byte);
    this.observe?.(event);
  }
  snapshot(): IecSnapshot {
    return { initial: { ...(this.#edges[0]?.before ?? this.#state) },
      ...(this.#fileStart !== undefined && { fileStart: this.#fileStart }),
      samples: this.#edges.map(({ clock, source, lines }) => [clock, source, lines]) };
  }
}

export function observeIec(bus: C64Bus, saved?: IecSnapshot) {
  const drive = bus.drive;
  if (!drive) {
    if (saved !== undefined) throw new Error("IEC history requires a drive.");
    return;
  }
  const levels = (attention: boolean, pins: number) =>
    (attention ? 0 : wires.ATN) | (pins & 64 ? wires.CLK : 0) | (pins & 128 ? wires.DATA : 0);
  const monitor = new IecMonitor(levels(drive.machine.board.attention(), drive.computerPins), bus.clock, saved);
  drive.mediaChanged = () => monitor.mediaChanged();
  drive.cable = (source, attention, pins) => monitor.change(bus.clock, source, levels(attention, pins));
  return monitor;
}
