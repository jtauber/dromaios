import { checkUnsigned } from "../../src/components/validation.js";
import { cocoDiskSize } from "../../src/machines/6809/coco/disk-controller.js";
import { cocoRamAddress } from "../../src/machines/6809/coco/memory.js";
import type { stepCoco } from "../../src/machines/6809/coco/runtime.js";
import type { create6809CocoDisk } from "../../src/machines/generated/6809/coco-disk.js";
import { cocoBinary, cocoDirectory, cocoFat, cocoFiles, cocoGranuleStart, type CocoFile, type CocoOpenFile } from "./coco-files.js";
import { createCocoLoadmTrace, diskBasicInstruction, type CocoLoadmState, type CocoLoadmStore } from "./coco-loadm.js";

type Machine = ReturnType<typeof create6809CocoDisk>;
type Byte = { imageOffset: number; value: number };
type Source = { address: number; value: number };
export type CocoDiskTransfer = Byte & { direction: "read" | "write"; address?: number };
type Span = { imageOffset: number; direction: CocoDiskTransfer["direction"]; address: number; length: number };

export interface CocoDiskTraceState {
  readonly spans: readonly Span[];
  readonly loadm?: CocoLoadmState;
  readonly source?: Source;
  readonly outgoing?: Byte & Source;
  readonly incoming?: Byte;
}

function checkState(state: CocoDiskTraceState, machine: Machine) {
  const { spans, source, incoming, outgoing } = state;
  if (!machine.disk.inspect().media || !Array.isArray(spans) || spans.length > cocoDiskSize / 256) {
    throw new RangeError("Invalid Drive 0 transfers.");
  }
  const seen = new Set<number>();
  for (const { imageOffset, address, length, direction } of spans) {
    checkUnsigned("Disk offset", imageOffset, cocoDiskSize - 1);
    const sector = imageOffset >> 8;
    if (seen.has(sector) || Math.floor(sector / 18) === 17) throw new RangeError("Invalid Drive 0 data sector.");
    seen.add(sector);
    checkUnsigned("Sector span", length, 256 - imageOffset % 256);
    if (!length || direction !== "read" && direction !== "write") throw new Error("Invalid Drive 0 sector span.");
    checkUnsigned("Sector buffer", address, machine.ram.size - length);
  }
  for (const byte of [source, incoming, outgoing]) if (byte !== undefined) checkUnsigned("DATA byte", byte.value, 255);
  for (const byte of [incoming, outgoing]) if (byte !== undefined) checkUnsigned("Disk offset", byte.imageOffset, cocoDiskSize - 1);
  for (const byte of [source, outgoing]) if (byte !== undefined) checkUnsigned("Sector buffer", byte.address, machine.ram.size - 1);
}

/** Disk BASIC 1.1 creates the directory entry before flushing its FAT.
 * Confirm the ROM's file control block against the observed sector buffer,
 * logical sector, cached Drive 0 chain and physical head before using it. */
function writingFile(machine: Machine, span: Span): CocoOpenFile | undefined {
  const read = (address: number) => machine.ram.read(address);
  const word = (address: number) => read(address) * 256 + read(address + 1);
  const fcb = word(0xf1), buffer = span.address - span.imageOffset % 256;
  if (fcb + 25 !== buffer || word(0xee) !== buffer || read(fcb + 1) !== 0) return;
  const sector = word(fcb + 7), current = read(fcb + 3);
  if (sector >= 68 * 9 || read(fcb + 4) !== sector % 9 + 1
    || cocoGranuleStart(current) + sector % 9 * 256 !== span.imageOffset - span.imageOffset % 256) return;
  const granules: number[] = [];
  let g = read(fcb + 2);
  for (let i = 0; i <= Math.floor(sector / 9); i++) {
    if (g >= 68 || granules.includes(g)) return;
    granules.push(g);
    g = read(0x806 + g);
  }
  if (granules.at(-1) !== current || g !== 0xc0 && g !== 0xc1 + sector % 9) return;
  const used = g === 0xc0 ? 256 : read(fcb + 24) || 256;
  return { granules, length: sector * 256 + Math.min(used, span.imageOffset % 256 + span.length) };
}

export function createCocoDiskTrace(machine: Machine, saved?: CocoDiskTraceState) {
  const { disk } = machine;
  if (saved !== undefined) checkState(saved, machine);
  const loadm = createCocoLoadmTrace(machine, saved?.loadm);
  const spans = new Map<number, Span>();
  for (const span of saved?.spans ?? []) spans.set(span.imageOffset >> 8, { ...span });
  let source = saved?.source && { ...saved.source }, outgoing = saved?.outgoing && { ...saved.outgoing };
  let incoming = saved?.incoming && { ...saved.incoming };
  let port: (Byte & { kind: "read" | "supply" }) | undefined, committed: Byte | undefined;
  let transfer: CocoDiskTransfer | CocoLoadmStore | undefined;

  disk.observeByte = (kind, imageOffset, value, previous) => {
    if (kind !== "commit") { port = { kind, imageOffset, value }; return; }
    committed = { imageOffset, value };
    // A name or starting granule change can reassign an untouched sector.
    // Publishing the final length and filling a free FAT slot cannot.
    if (previous !== value && (imageOffset >= cocoDirectory && imageOffset < cocoDirectory + 72 * 32 && imageOffset % 32 < 14
      || imageOffset >= cocoFat && imageOffset < cocoFat + 68 && previous !== 0xff && previous !== 0xc0)) {
      spans.clear();
      loadm.clear();
    }
  };

  function remember(event: CocoDiskTransfer) {
    const { direction, imageOffset, address } = event, sector = imageOffset >> 8;
    loadm.sectorByte(imageOffset, direction === "read" ? address : undefined);
    if (Math.floor(sector / 18) === 17) return;
    const span = spans.get(sector);
    if (address === undefined) spans.delete(sector);
    else if (span?.direction === direction && span.imageOffset + span.length === imageOffset && span.address + span.length === address) {
      span.length++;
    } else spans.set(sector, { imageOffset, address, direction, length: 1 });
    transfer = event;
  }

  function observe(record: ReturnType<typeof stepCoco>) {
    transfer = loadm.observe(record);
    const pc = record.before.pc;
    if (!port && !committed && !incoming && !source && pc !== 0xd86b) return;
    const basic = diskBasicInstruction(machine, record);
    const access = record.accesses.at(-1);
    const previous = source;
    source = undefined;
    if (basic && pc === 0xd86b && access?.kind === "read") {
      const address = cocoRamAddress(machine, access.address);
      if (address !== undefined) source = { address, value: access.value };
    }
    if (incoming && record.instruction) {
      const address = basic && pc === 0xd884 && access?.kind === "write" && access.value === incoming.value
        ? cocoRamAddress(machine, access.address) : undefined;
      remember({ direction: "read", ...incoming, address });
      incoming = undefined;
    }
    if (port) {
      const { kind, imageOffset, value } = port;
      if (kind === "supply") {
        outgoing = basic && pc === 0xd86d && previous?.value === value ? { imageOffset, ...previous } : undefined;
      } else if (basic && pc === 0xd881) incoming = { imageOffset, value };
      else remember({ direction: "read", imageOffset, value });
      port = undefined;
    }
    // A controller deadline can expire during HALT, with no CPU instruction.
    if (committed) {
      const address = outgoing?.imageOffset === committed.imageOffset && outgoing.value === committed.value ? outgoing.address : undefined;
      remember({ direction: "write", ...committed, address });
      committed = outgoing = undefined;
    }
  }

  return {
    observe, destination: loadm.destination, stacked: loadm.stacked,
    binaryByte(file: CocoFile, offset: number, imageOffset: number) {
      const binary = cocoBinary(file, i => disk.imageByte(i));
      if (!binary) return;
      const record = binary.records.find(r => offset >= r.offset - 5 && offset < r.offset + r.length);
      const target = record && offset >= record.offset ? record.address + offset - record.offset : undefined;
      const store = loadm.destination(imageOffset);
      const destination = store && target !== undefined && ((target + store.relocation) & 0xffff) === store.logical ? store : undefined;
      return { record, target, destination, exec: binary.exec };
    },
    get transfer() { return transfer; },
    directory() {
      const state = disk.inspect();
      if (!state.media) return;
      const span = spans.get(state.cylinder * 18 + state.sector - 1);
      const open = span?.direction === "write" && (state.phase === 7 || state.phase === 4) && state.byte_index > 0
        ? writingFile(machine, span) : undefined;
      return cocoFiles(offset => disk.imageByte(offset), open);
    },
    buffer(imageOffset: number) {
      const span = spans.get(imageOffset >> 8);
      if (span && imageOffset >= span.imageOffset && imageOffset < span.imageOffset + span.length) {
        return { direction: span.direction, address: span.address + imageOffset - span.imageOffset };
      }
    },
    snapshot(): CocoDiskTraceState | undefined {
      const loader = loadm.snapshot();
      if (spans.size || source || incoming || outgoing || loader) return {
        spans: Array.from(spans.values(), span => ({ ...span })),
        ...(loader && { loadm: loader }),
        ...(source && { source: { ...source } }), ...(incoming && { incoming: { ...incoming } }),
        ...(outgoing && { outgoing: { ...outgoing } }),
      };
    },
  };
}

export type CocoDiskTrace = ReturnType<typeof createCocoDiskTrace>;
