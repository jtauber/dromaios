import type { Cpu6510SampledRecord } from "../../src/components/cpus/generated/6510-cpu.js";
import { checkUnsigned } from "../../src/components/validation.js";
import type { C64Bus } from "../../src/machines/6510/commodore-64/bus.js";
import { fileByte, inspectD64, uniqueFile, type C64Directory, type C64File } from "./c64-files.js";
import { sectorBuffer } from "./c64-file-stops.js";
import { iecFileName, type IecMonitor, type IecTransfer } from "./c64-iec.js";

type Source = { offset: number; driveAddress: number; drivePc: number };
type Pending = Source & { value: number; stage: number; next?: number; interruptedSp?: number };
type Store = Source & { pc: number; space: "KERNAL" | "RAM"; ramAddress: number };
type Run = Store & { length: number };

export type C64LoadStore = Store & { name: string; value: number; imageOffset: number; track: number; sector: number };
export interface C64LoadState {
  name: string;
  source?: Source;
  pending?: Pending;
  runs: Run[];
}

// After ACPTR returns, LOAD saves A, tests the serial status, restores
// A and chooses between VERIFY and STA (pointer),Y. RAM loaders can move
// the two workspace variables out of zero page and use another pointer.
const loadLoop = [
  [0xaa], [0xa5, 0xad], [0x4a], [0x4a], [0xb0], // TAX, LDA status, LSR, LSR, BCS
  [0x8a], [0xa4, 0xac], [0xf0], [0x91],         // TXA, LDY verify, BEQ, STA (zp),Y
];
const maxRuns = 512;

function program(directory: C64Directory, name: string) {
  const file = uniqueFile(directory, name);
  if (directory.warnings.length || !file?.closed || file.type !== "PRG" || file.issues.length) return;
  const state: C64LoadState = { name, runs: [] };
  return { directory, file, state };
}

function checkState(state: C64LoadState, file: C64File, image: Uint8Array) {
  function checkSource(source: Source, length: number) {
    const byte = fileByte(file, source.offset);
    checkUnsigned("1541 LOAD address", source.driveAddress, 0x7ff);
    if (!byte || byte.payloadOffset === undefined || (source.drivePc !== 0xd151 && source.drivePc !== 0xd13f) ||
        source.driveAddress < 0x300 || source.driveAddress % 256 !== byte.sectorOffset ||
        !Number.isInteger(length) || length < 1 || length > Math.min(256 - byte.sectorOffset, file.size - source.offset)) {
      throw new Error("Invalid 1541 LOAD source.");
    }
    return image[byte.imageOffset]!;
  }
  if (!Array.isArray(state.runs) || state.runs.length > maxRuns) throw new RangeError("Invalid LOAD history.");
  for (const run of state.runs) {
    checkSource(run, run.length);
    checkUnsigned("LOAD store", run.pc, 0xffff);
    checkUnsigned("LOAD destination", run.ramAddress, 0x10000 - run.length);
    if (run.ramAddress < 2 || (run.space !== "RAM" && !(run.space === "KERNAL" && run.pc === 0xf51c))) {
      throw new Error("Invalid LOAD store.");
    }
  }
  if (state.source !== undefined) checkSource(state.source, 1);
  const pending = state.pending;
  if (pending !== undefined) {
    if (checkSource(pending, 1) !== pending.value) throw new Error("Invalid IEC LOAD byte.");
    checkUnsigned("LOAD stage", pending.stage, loadLoop.length - 1);
    if (pending.stage) checkUnsigned("LOAD continuation", pending.next, 0xffff);
    if (pending.interruptedSp !== undefined) checkUnsigned("LOAD stack", pending.interruptedSp, 255);
  }
}

/** Follow the most recent named PRG on channel zero. A store needs
 * independent evidence from the drive, cable and CPU. */
export function observeC64Load(bus: C64Bus, iec?: IecMonitor, saved?: C64LoadState) {
  const drive = bus.drive;
  let active: ReturnType<typeof program>;
  function clear() { active = undefined; }
  function select(name: string) {
    active = drive?.disk && name ? program(inspectD64(drive.disk), name) : undefined;
  }
  if (saved !== undefined) {
    select(saved.name);
    if (!active || !iec) throw new Error("Missing file for saved LOAD.");
    checkState(saved, active.file, active.directory.image);
    active.state = structuredClone(saved);
  }
  if (!drive || !iec) return;
  function current() {
    if (active && (!drive?.disk || inspectD64(drive.disk) !== active.directory)) clear();
    return active;
  }

  drive.observeSteps(record => {
    const pc = record.before.pc;
    if (!active || (pc !== 0xd151 && pc !== 0xd13f) || !record.instruction) return;
    // DOS can read two link bytes and refill another page before the
    // previous page's last payload byte reaches the serial cable.
    const read = record.accesses.at(-1)!;
    if (read.kind !== "read" || read.address % 256 < 2 || !current()) return;
    const { state, directory, file } = active;
    const { offset, filename, addressed, channel } = iec.state;
    if (addressed !== "receive" || channel !== 0 || iecFileName(filename) !== file.name) return;
    const byte = fileByte(file, offset);
    if (byte?.payloadOffset === undefined || read.address % 256 !== byte.sectorOffset) return;
    const slot = (read.address >> 8) - 3;
    const buffer = sectorBuffer(bus, directory.image, byte.block, slot);
    if (buffer !== undefined && buffer + byte.sectorOffset === read.address && directory.image[byte.imageOffset] === read.value) {
      state.source = { offset, driveAddress: read.address, drivePc: pc };
    }
  });

  function accept(byte: IecTransfer) {
    if (byte.direction !== "receive" || byte.channel !== 0 || !byte.name) {
      if (active) { delete active.state.pending; delete active.state.source; }
      return;
    }
    const name = iecFileName(byte.name);
    if (byte.offset === 0) select(name);
    const load = current();
    if (!load || name !== load.file.name) return;
    const { file, directory, state } = load;
    const source = state.source;
    delete state.source;
    delete state.pending;
    const position = fileByte(file, byte.offset);
    if (!position || directory.image[position.imageOffset] !== byte.value) { clear(); return; }
    if (source?.offset === byte.offset) state.pending = { ...source, value: byte.value, stage: 0 };
  }
  iec.files = { mount: clear, accept };

  function remember(runs: Run[], store: Store) {
    const last = runs.at(-1);
    if (last && last.offset + last.length === store.offset && last.pc === store.pc && last.space === store.space &&
        last.drivePc === store.drivePc && last.driveAddress + last.length === store.driveAddress &&
        last.ramAddress + last.length === store.ramAddress) {
      last.length++;
    } else {
      if (runs.length === maxRuns) runs.shift();
      runs.push({ ...store, length: 1 });
    }
  }

  function observe(record: Cpu6510SampledRecord): C64LoadStore | undefined {
    if (!active?.state.pending) return;
    const { file, state } = active;
    const pending = state.pending!;
    const { before, after, instruction } = record;
    if (pending.interruptedSp !== undefined) {
      if (instruction?.bytes[0] === 0x40 && after.sp === pending.interruptedSp) delete pending.interruptedSp;
      return;
    }
    if (record.outcome === "accepted") { pending.interruptedSp = before.sp; return; }
    if (!instruction) return;
    const opcode = instruction.bytes[0]!;
    if (!pending.stage && (opcode !== 0xaa || before.a !== pending.value)) return;
    if ((pending.next !== undefined && pending.next !== before.pc) || !loadLoop[pending.stage]!.includes(opcode)) {
      delete state.pending;
      return;
    }
    if (opcode !== 0x91) {
      pending.stage++;
      pending.next = after.pc;
      return;
    }
    delete state.pending;
    const { offset, driveAddress, drivePc, value } = pending;
    const pc = before.pc, space = bus.readSpace(pc), write = record.accesses.at(-1)!;
    if (!current() || (space !== "RAM" && (space !== "KERNAL" || pc !== 0xf51c)) ||
        before.a !== value || before.y !== 0 || write.kind !== "write" || write.value !== value ||
        write.address < 2 || bus.readSpace(write.address) === "IO" || bus.ram.read(write.address) !== value) return;
    const store = { offset, driveAddress, drivePc, pc, space, ramAddress: write.address } as const;
    remember(state.runs, store);
    const { imageOffset, block } = fileByte(file, offset)!;
    return { ...store, name: file.name, value, imageOffset, track: block.track, sector: block.sector };
  }
  return {
    observe,
    destination(name: string, offset: number): Store | undefined {
      const state = current()?.state;
      if (state?.name !== name) return;
      const run = state.runs.find(r => offset >= r.offset && offset < r.offset + r.length);
      if (!run) return;
      const delta = offset - run.offset;
      return { offset, drivePc: run.drivePc, driveAddress: run.driveAddress + delta, pc: run.pc, space: run.space,
        ramAddress: run.ramAddress + delta };
    },
    snapshot() { return structuredClone(current()?.state); },
  };
}
