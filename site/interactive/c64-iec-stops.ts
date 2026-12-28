import { hex } from "./6502-disassembly.js";
import { iecCommand, wires, type IecDirection, type IecEdge, type IecTransfer } from "./c64-iec.js";

export type IecWire = keyof typeof wires;
export type IecByteStop = {
  readonly direction: IecDirection;
  readonly offset?: number;
  readonly name?: string;
} & ({ readonly kind: "byte"; readonly value?: number } | { readonly kind: "bit"; readonly bits: number });
export type IecCondition = IecByteStop | { readonly kind: "edge"; readonly wire: IecWire; readonly high: boolean };
export type IecPoint = IecCondition & { readonly enabled: boolean };

export const iecDirection = { command: "Command", receive: "8 → C64", send: "C64 → 8" };

export function describeIecStop(point: IecCondition) {
  if (point.kind === "edge") return point.wire + (point.high ? " rises" : " falls");
  const stream = iecDirection[point.direction] + (point.name ? " " + point.name : "") +
    (point.offset === undefined ? "" : " +$" + hex(point.offset));
  if (point.kind === "bit") return stream + " · bit " + point.bits + "/8";
  return stream + (point.value === undefined ? " · any byte" : " = $" + hex(point.value, 2));
}

export function iecByteStop(transfer: IecTransfer, bits?: number): IecByteStop {
  const { direction, offset, name, value } = transfer;
  return { direction, offset, ...(name && { name }),
    ...(bits ? { kind: "bit", bits } : { kind: "byte", value }) };
}

export function matchesIec(point: IecCondition, edge: IecEdge) {
  if (point.kind === "edge") {
    const mask = wires[point.wire];
    return !!((edge.before.lines ^ edge.lines) & mask) && !!(edge.lines & mask) === point.high;
  }
  const transfer = edge[point.kind];
  return !!transfer && transfer.direction === point.direction &&
    (point.offset === undefined || transfer.offset === point.offset) &&
    (point.name === undefined || transfer.name === point.name) &&
    (point.kind === "bit" ? transfer.bits === point.bits : point.value === undefined || transfer.value === point.value);
}

export function iecDetail(point: IecCondition, edge: IecEdge) {
  const data = point.kind === "edge" ? undefined : edge[point.kind];
  const description = data ? describeIecStop(iecByteStop(data, point.kind === "bit" ? data.bits : undefined))
    : describeIecStop(point);
  const detail = data && point.kind === "bit" ? " · " + (edge.lines & wires.DATA) + " sampled" :
    data?.direction === "command" ? " · " + iecCommand(data.value) : data ? " · ACK" + (data.eoi ? " · EOI" : "") : "";
  return "IEC · " + description + detail + " · clock " + edge.clock.toLocaleString();
}

function valid(point: IecPoint) {
  if (!point || typeof point.enabled !== "boolean") return false;
  if (point.kind === "edge") return typeof point.wire === "string" && Object.hasOwn(wires, point.wire) && typeof point.high === "boolean";
  if (typeof point.direction !== "string" || !Object.hasOwn(iecDirection, point.direction) ||
      point.name !== undefined && (typeof point.name !== "string" || !/^[ -_]{1,16}$/.test(point.name)) ||
      point.offset !== undefined && (!Number.isSafeInteger(point.offset) || point.offset < 0)) return false;
  if (point.kind === "bit") return Number.isInteger(point.bits) && point.bits >= 1 && point.bits <= 8;
  return point.kind === "byte" && (point.value === undefined || Number.isInteger(point.value) && point.value >= 0 && point.value <= 255);
}

export function decodeIecStops(text: string | null): IecPoint[] {
  try {
    const saved = JSON.parse(text ?? "[]");
    return Array.isArray(saved) ? saved.filter(valid) : [];
  } catch { return []; }
}
