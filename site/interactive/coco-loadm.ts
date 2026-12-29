import { checkUnsigned } from "../../src/components/validation.js";
import { cocoDiskSize } from "../../src/machines/6809/coco/disk-controller.js";
import { cocoRamAddress } from "../../src/machines/6809/coco/memory.js";
import type { stepCoco } from "../../src/machines/6809/coco/runtime.js";
import type { create6809CocoDisk } from "../../src/machines/generated/6809/coco-disk.js";

type Machine = ReturnType<typeof create6809CocoDisk>;
type Step = ReturnType<typeof stepCoco>;

/** A 64 KiB program can switch to a RAM copy of Disk BASIC to write above
 * $8000. In that map check the executed bytes against the verified ROM. */
export function diskBasicInstruction(machine: Machine, step: Step): boolean {
  if (!step.instruction || step.outcome !== "executed" || !machine.dos.loaded || !machine.cartridge.empty()) return false;
  const pc = step.before.pc;
  if (pc < 0xc000 || pc + step.instruction.bytes.length > 0xe000) return false;
  return cocoRamAddress(machine, pc) === undefined
    || step.instruction.bytes.every((byte, i) => byte === machine.dos.read(pc + i - 0xc000));
}

type BufferRun = { imageOffset: number; address: number; length: number };
type Segment = { target: number; length: number; relocation: number };
type Pending = { imageOffset: number; buffer: number; value: number; next: number; stack?: number; interruptedS?: number };
type LoadRun = BufferRun & { buffer: number; logical: number; relocation: number; stack?: number };

export interface CocoLoadmState {
  readonly runs: readonly LoadRun[];
  readonly sector?: BufferRun;
  readonly segment?: Segment;
  readonly pending?: Pending;
}

export type CocoLoadmStore = Omit<LoadRun, "length"> & { direction: "load"; value: number };

// Bound checkpoint space even for a hand-built file with many tiny LOADM records.
const maximumRuns = 1024;

function checkState(state: CocoLoadmState, size: number) {
  function checkRun({ imageOffset, address, length }: BufferRun) {
    checkUnsigned("LOADM image offset", imageOffset, cocoDiskSize - 1);
    checkUnsigned("LOADM run", length, 256 - imageOffset % 256);
    if (!length || Math.floor(imageOffset / 4608) === 17) throw new RangeError("Invalid LOADM data sector.");
    checkUnsigned("LOADM RAM", address, size - length);
  }
  const { runs, sector, segment, pending } = state;
  if (!Array.isArray(runs) || runs.length > maximumRuns) throw new RangeError("Invalid LOADM history.");
  for (const run of runs) {
    checkRun(run);
    checkUnsigned("LOADM buffer", run.buffer, size - run.length);
    checkUnsigned("LOADM target", run.logical, 0xff00 - run.length);
    checkUnsigned("LOADM relocation", run.relocation, 0xffff);
    if (run.stack !== undefined) checkUnsigned("LOADM stack byte", run.stack, size - 1);
  }
  if (sector !== undefined) checkRun(sector);
  if (segment !== undefined) {
    checkUnsigned("LOADM record length", segment.length, 0xffff);
    if (!segment.length) throw new RangeError("Empty LOADM record.");
    checkUnsigned("LOADM record target", segment.target, 0xffff);
    checkUnsigned("LOADM relocation", segment.relocation, 0xffff);
  }
  if (pending !== undefined) {
    if (!segment || ![0xc60f, 0xc619, 0xc623, 0xc625, 0xcffd, 0xcfff, 0xd004].includes(pending.next)) {
      throw new RangeError("Invalid pending LOADM byte.");
    }
    checkRun({ imageOffset: pending.imageOffset, address: pending.buffer, length: 1 });
    checkUnsigned("LOADM byte", pending.value, 255);
    if (pending.next === 0xc623 || pending.next === 0xc625 || pending.stack !== undefined) {
      checkUnsigned("LOADM stack byte", pending.stack, size - 1);
    }
    if (pending.interruptedS !== undefined) checkUnsigned("Interrupted LOADM stack", pending.interruptedS, 0xffff);
  }
}

/** Follow A through the file reader. A sector's last byte stays on S while
 * the next sector overwrites the buffer from which that byte came. */
export function createCocoLoadmTrace(machine: Machine, saved?: CocoLoadmState) {
  if (saved !== undefined) checkState(saved, machine.ram.size);
  let runs = saved?.runs.map(run => ({ ...run })) ?? [];
  let sector = saved?.sector && { ...saved.sector }, segment = saved?.segment && { ...saved.segment };
  let pending = saved?.pending && { ...saved.pending };

  function remember(store: CocoLoadmStore) {
    const { imageOffset, address, buffer, logical, relocation, stack } = store;
    const last = runs.at(-1);
    if (last && imageOffset % 256 && last.imageOffset + last.length === imageOffset
      && last.address + last.length === address && last.logical + last.length === logical
      && last.buffer + last.length === buffer && last.relocation === relocation && last.stack === undefined) {
      last.length++;
      if (stack !== undefined) last.stack = stack;
    } else {
      if (runs.length === maximumRuns) runs.shift();
      runs.push({ imageOffset, address, buffer, logical, relocation, length: 1, ...(stack !== undefined && { stack }) });
    }
    return store;
  }

  function observe(step: Step): CocoLoadmStore | undefined {
    const pc = step.before.pc;
    // An IRQ can land even between the EOF test and STA. Resume only when
    // RTI returns to the interrupted instruction with the original S.
    if (pending?.interruptedS !== undefined) {
      if (step.instruction?.bytes[0] === 0x3b && step.after.s === pending.interruptedS && step.after.pc === pending.next) {
        delete pending.interruptedS;
      }
      return;
    }
    if (pending?.next === pc && step.outcome === "accepted") {
      pending.interruptedS = step.before.s;
      return;
    }
    if (pc === 0xcfee && diskBasicInstruction(machine, step)) {
      // ADDD <$D3 adds the caller's offset to each header address. Y is the
      // payload length. The execution trailer has no payload to follow.
      const { a, b, y } = step.after, target = a * 256 + b;
      const relocation = (target - (step.before.a * 256 + step.before.b)) & 0xffff;
      segment = y ? { target, length: y, relocation } : undefined;
      pending = undefined;
      return;
    }
    if (!segment || !step.instruction) return;
    if (!pending) {
      if (!sector || (pc !== 0xc60c && pc !== 0xc616) || !diskBasicInstruction(machine, step)) return;
      const read = step.accesses.at(-1)!;
      const buffer = cocoRamAddress(machine, read.address);
      if (read.kind !== "read" || buffer === undefined || buffer < sector.address || buffer >= sector.address + sector.length) return;
      const imageOffset = sector.imageOffset + buffer - sector.address;
      if (machine.disk.imageByte(imageOffset) !== read.value || step.after.a !== read.value) return;
      pending = { imageOffset, buffer, value: read.value, next: pc === 0xc616 ? 0xc619 : 0xc60f };
      return;
    }
    // The refill can involve thousands of boundaries, including disk NMI.
    if (pending.next === 0xc623 && pc !== 0xc623) return;
    const byte = pending;
    pending = undefined;
    if (pc !== byte.next || !diskBasicInstruction(machine, step)) return;
    const access = step.accesses.at(-1)!;
    if (pc === 0xc619) {
      const stack = cocoRamAddress(machine, access.address);
      if (access.kind === "write" && stack !== undefined && access.value === byte.value) {
        pending = { ...byte, stack, next: 0xc623 };
      }
    } else if (pc === 0xc623) {
      const pull = step.accesses[step.instruction.bytes.length]!;
      if (pull.kind === "read" && cocoRamAddress(machine, pull.address) === byte.stack
        && pull.value === byte.value && step.after.a === byte.value) pending = { ...byte, next: 0xc625 };
    } else if (pc === 0xd004) {
      const { x, y, a } = step.before, address = cocoRamAddress(machine, x);
      if (!y || y > segment.length || x !== ((segment.target + segment.length - y) & 0xffff)
        || address === undefined || access.kind !== "write" || access.address !== x || access.value !== byte.value
        || a !== byte.value || step.after.pc !== 0xd006) return;
      const { imageOffset, buffer, value, stack } = byte;
      const { relocation } = segment;
      if (y === 1) segment = undefined;
      return remember({ direction: "load", imageOffset, value, address, logical: x, buffer, relocation,
        ...(stack !== undefined && { stack }) });
    } else {
      // Only a return to the payload loop, followed by its successful EOF
      // check, can associate this buffer read with STA ,X.
      const next = pc === 0xcffd ? 0xcfff : pc === 0xcfff ? 0xd004 : 0xcffd;
      if (step.after.pc === next && step.after.a === byte.value) pending = { ...byte, next };
    }
  }

  return {
    observe,
    clear() { runs = []; sector = segment = pending = undefined; },
    sectorByte(imageOffset: number, address?: number) {
      if (imageOffset % 256 === 0) runs = runs.filter(run => run.imageOffset >> 8 !== imageOffset >> 8);
      if (address === undefined || Math.floor(imageOffset / 4608) === 17) sector = undefined;
      else if (sector && imageOffset % 256 && sector.imageOffset + sector.length === imageOffset
        && sector.address + sector.length === address) sector.length++;
      else sector = { imageOffset, address, length: 1 };
    },
    stacked(imageOffset: number) {
      return pending?.imageOffset === imageOffset && pending.next === 0xc623 ? pending.stack : undefined;
    },
    destination(imageOffset: number) {
      const run = runs.find(r => imageOffset >= r.imageOffset && imageOffset < r.imageOffset + r.length);
      if (!run) return;
      const i = imageOffset - run.imageOffset;
      return { address: run.address + i, logical: run.logical + i, buffer: run.buffer + i, relocation: run.relocation,
        ...(i === run.length - 1 && run.stack !== undefined && { stack: run.stack }) };
    },
    snapshot(): CocoLoadmState | undefined {
      if (runs.length || sector || segment || pending) return {
        runs: runs.map(run => ({ ...run })), ...(sector && { sector: { ...sector } }),
        ...(segment && { segment: { ...segment } }), ...(pending && { pending: { ...pending } }),
      };
    },
  };
}
