import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import type { Apple2MemoryChange, LanguageBank } from "./apple2-inspection.js";
import type { createApple2Session } from "./apple2-session.js";
import { apple2Directory, apple2FileAt } from "./apple2-file-stops.js";
import { dos33BinaryHeader, dos33FileLayout } from "./dos33-catalogue.js";
import { dos33FileManager, type DosReadRequest, type DosRead } from "./dos33-reads.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];
type Image = readonly number[];
type Sector = { index: number; offset: number; buffer: number };
type Pending = { byte: number; pc: number; stage: number; sp: number };
// An absent bank denotes main RAM, including in checkpoints made before
// the trace followed Language Card stores.
type Run = Sector & { byte: number; length: number; pc: number; address: number; bank?: LanguageBank };

export interface BloadState {
  name: string;
  header: number;
  length: number;
  runs: Run[];
  sector?: Sector;
  direct?: Sector;
  pending?: Pending;
}

// Each address identifies an executed DOS instruction. The byte-at-a-time
// reader in the $BA00 version of DOS sits eight bytes earlier in memory.
const byteStore = 0xaca3, alternateStore = 0xac9b, directStore = 0xb8d4;
const bufferCopies = [
  { read: 0xacad, store: byteStore },
  { read: 0xaca5, store: alternateStore },
  { read: 0xbee8, store: 0xbeea }, // accelerated first partial sector
  { read: 0xbf4c, store: 0xbf4e }, // accelerated final partial sector
];
const maximumRuns = 256;

function fitsDestination({ address, length, bank }: Run) {
  const end = address + length;
  switch (bank) {
    case undefined: return address >= 0 && end <= 0xc000;
    case "bank1":
    case "bank2": return address >= 0xd000 && end <= 0xe000;
    case "upper": return address >= 0xe000 && end <= 0x10000;
    default: return false;
  }
}

function binarySector(image: Image, index: number, buffer: number) {
  const owner = apple2FileAt(image, index, 0);
  if (!owner) return;
  const file = apple2Directory(image).catalogue?.files.find(file => file.name === owner.name);
  if (file?.type !== "B") return;
  const first = dos33FileLayout(image, file).locate(0);
  if (!first || first.hole || apple2FileAt(image, first.sector.index, 0)?.name !== file.name) return;
  const { address: header, length } = dos33BinaryHeader(image, first.sector.index);
  return { name: file.name, header, length, sector: { index, offset: owner.offset, buffer } };
}

export function checkBloadState(state: BloadState, image: Image | null) {
  const valid = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;
  function sector(s: Sector) {
    if (!image || !s || !valid(s.buffer, 0xbf00)) return false;
    const file = binarySector(image, s.index, s.buffer);
    return file && file.name === state.name && file.header === state.header && file.length === state.length
      && file.sector.offset === s.offset;
  }
  function run(r: Run) {
    if (!sector(r) || !valid(r.byte, 255) || !valid(r.length, 256 - r.byte) || !r.length) return false;
    const position = r.offset + r.byte - 4;
    return position >= 0 && position + r.length <= state.length &&
      Number.isInteger(r.address) && r.address >= position && fitsDestination(r) &&
      (r.pc === directStore ? r.buffer + r.byte === r.address : bufferCopies.some(copy => copy.store === r.pc));
  }
  function inFlight(p: Pending) {
    if (!p || !state.sector || !valid(p.byte, 255) || !valid(p.sp, 255) || !valid(p.stage, stackPath.length)) return false;
    const position = state.sector.offset + p.byte - 4;
    return position >= 0 && position < state.length && bufferCopies.some(copy => copy.store === p.pc)
      && (p.stage === 0 || p.pc === byteStore || p.pc === alternateStore);
  }
  if (!state || !image || typeof state.name !== "string" || !valid(state.header, 0xffff) || !valid(state.length, 0xffff) ||
      !Array.isArray(state.runs) || state.runs.length > maximumRuns || !state.runs.every(run) ||
      state.sector !== undefined && !sector(state.sector) || state.direct !== undefined && !sector(state.direct) ||
      state.sector && state.direct || state.pending !== undefined && !inFlight(state.pending)) {
    throw new Error("Invalid DOS 3.3 BLOAD trace.");
  }
}

function describe(state: BloadState, run: Run, byte: number) {
  const address = run.address + byte - run.byte, offset = run.offset + byte;
  return { name: state.name, offset, index: run.index, byte, address, pc: run.pc, ...(run.bank && { bank: run.bank }),
    sourcePc: bufferCopies.find(copy => copy.store === run.pc)?.read,
    buffer: run.pc === directStore ? undefined : run.buffer + byte,
    header: state.header, base: address - (offset - 4) };
}
export type BloadStore = ReturnType<typeof describe>;

// DOS saves A on the stack twice, first while advancing the file position,
// then while advancing the destination. Check both PHA/PLA pairs in order.
const stackPath = [0xacaf, 0xacb6, 0xac9c, 0xaca2];
function followsByteReader(pending: Pending, record: Cpu6502StepRecord, value: number) {
  const { pc } = record.before, delta = pending.pc - byteStore;
  const expected = stackPath[pending.stage];
  if (expected === undefined) return pc === pending.pc;
  if (pc !== expected + delta) return false;
  const push = pending.stage % 2 === 0;
  const access = record.accesses.at(-1)!;
  const stack = 0x100 + ((pending.sp + (pending.stage < 2 ? 0 : 2)) & 255);
  if (record.instruction.bytes[0] !== (push ? 0x48 : 0x68) || access.address !== stack || access.value !== value) return false;
  pending.stage++;
  return true;
}

/** One mounted image, one current binary. Only observed stores create RAM links. */
export function createBloadTrace() {
  let state: BloadState | undefined;

  function begin(machine: Machine, image: Image, transfer: DosRead | DosReadRequest, caller: number) {
    const { track, sector, buffer } = transfer;
    const index = track * 16 + sector;
    const manager = dos33FileManager(machine);
    if (!manager || caller !== manager.call + 3) return;
    const word = (at: number) => machine.ram.read(at) + 256 * machine.ram.read(at + 1);
    const buffered = buffer === word(manager.dataBuffer);
    // A normal read becomes evidence at RWTS return. The accelerated reader
    // points RWTS at the destination itself, so start following it at entry.
    if ("bytes" in transfer) {
      if (!buffered || !transfer.bytes.every((v, i) => image[index * 256 + i] === v)) return;
    } else if (buffered || manager.call !== 0xb090 || buffer !== word(0xb5c3)) return;
    const file = binarySector(image, index, buffer);
    if (!file) return;
    if (!buffered) {
      if (state?.name !== file.name || !file.sector.offset || !state.runs.length) return;
      state.direct = file.sector;
    } else {
      const { name, header, length } = file;
      if (!file.sector.offset) state = { name, header, length, runs: [] };
      if (state?.name === name) state.sector = file.sector;
    }
  }

  function remember(load: BloadState, sector: Sector, byte: number, pc: number, address: number, bank?: LanguageBank) {
    const { runs } = load;
    const last = runs.at(-1);
    if (last && last.index === sector.index && last.buffer === sector.buffer && last.pc === pc && last.bank === bank &&
        last.byte + last.length === byte && last.address + last.length === address) {
      last.length++;
      return describe(load, last, byte);
    }
    const run = { ...sector, byte, pc, address, length: 1, ...(bank && { bank }) };
    if (runs.length === maximumRuns) runs.shift();
    runs.push(run);
    return describe(load, run, byte);
  }

  function observe(machine: Machine, record: Cpu6502StepRecord, request?: DosReadRequest, read?: DosRead,
    writes?: readonly Apple2MemoryChange[]): BloadStore | undefined {
    const { pc, y, a, sp } = record.before;
    if (pc === 0xb7b5 || read) {
      if (state) { delete state.sector; delete state.direct; delete state.pending; }
      const image = machine.disk.inspectMedium()?.snapshot();
      if (image && request) begin(machine, image, request, request.caller);
      if (image && read) begin(machine, image, read, record.after.pc);
      return;
    }
    const sector = state?.sector ?? state?.direct;
    if (!state || !sector) return;
    const [opcode, operand] = record.instruction.bytes;
    if (!state.pending && opcode !== 0xb1 && pc !== directStore) return;
    const access = record.accesses.at(-1)!;
    if (opcode === 0xb1 && operand === 0x42 && state.sector) {
      const copy = bufferCopies.find(copy => copy.read === pc);
      if (!copy) return;
      delete state.pending;
      if (access.address === sector.buffer + y && sector.offset + y >= 4 && sector.offset + y < state.length + 4 &&
          access.value === machine.disk.inspectMedium()?.snapshot()[sector.index * 256 + y]) {
        state.pending = { byte: y, pc: copy.store, sp, stage: 0 };
      }
      return;
    }
    let byte = y;
    if (state.pending) {
      const pending = state.pending;
      byte = pending.byte;
      const byteReader = pending.pc === byteStore || pending.pc === alternateStore;
      if (byteReader) {
        const standard = pc + byteStore - pending.pc;
        // JSRs into the file and destination pointer helpers, RTS and LDY #0.
        if (standard >= 0xb100 && standard < 0xb200 || standard === 0xacb0 || standard === 0xacb3 ||
            standard === 0xacb7 || standard === 0xac9d || standard === 0xaca0) return;
        const value = machine.disk.inspectMedium()!.snapshot()[sector.index * 256 + byte]!;
        if (!followsByteReader(pending, record, value)) { delete state.pending; return; }
        if (pc !== pending.pc) return;
      }
      delete state.pending;
      if (pc !== pending.pc || operand !== (byteReader ? 0x42 : 0x48)) return;
    } else if (!state.direct || pc !== directStore || operand !== 0x3e || access.address !== sector.buffer + y) return;

    const { ram } = machine;
    const base = pc === alternateStore ? 0xaa6a : 0xaa72;
    const offset = sector.offset + byte, address = access.address;
    if (opcode !== 0x91 || access.kind !== "write" || offset < 4 || offset >= state.length + 4 ||
        address !== ram.read(base) + ram.read(base + 1) * 256 + offset - 4 ||
        a !== access.value || machine.disk.inspectMedium()?.snapshot()[sector.index * 256 + byte] !== a) return;
    if (address < 0xc000) {
      if (ram.read(address) === a) return remember(state, sector, byte, pc, address);
      return;
    }
    if (address < 0xd000) return;
    // The bus records STA even when the card discards it. Require the
    // physical write, including stores that leave a byte unchanged.
    const bank = writes?.find(w => w.address === address && w.after === a)?.region;
    if (bank && bank !== "ram") return remember(state, sector, byte, pc, address, bank);
  }

  function lookup(position: (run: Run) => number | undefined) {
    if (!state) return;
    for (let i = state.runs.length - 1; i >= 0; i--) {
      const run = state.runs[i]!, delta = position(run);
      if (delta !== undefined && delta >= 0 && delta < run.length) return describe(state, run, run.byte + delta);
    }
  }
  return {
    observe,
    reset(saved?: BloadState) { state = saved && structuredClone(saved); },
    snapshot() { return state && structuredClone(state); },
    // Report a total only when the trace accounts for every byte so far.
    get progress() {
      if (!state) return;
      let copied = 0;
      for (const run of state.runs) {
        if (run.offset + run.byte !== 4 + copied) return;
        copied += run.length;
      }
      return { copied, length: state.length };
    },
    source(bank: LanguageBank, address: number) {
      return lookup(run => run.bank === bank ? address - run.address : undefined);
    },
    destination(index: number, byte: number) {
      return lookup(run => run.index === index ? byte - run.byte : undefined);
    },
  };
}
