import { checkUnsigned } from "../../src/components/validation.js";
import { discCapacity, sectorSize } from "../../src/machines/6502/bbc-micro/drive.js";
import type { BbcMicro } from "../../src/machines/6502/bbc-micro/runtime.js";
import { BbcSectorWrites } from "./bbc-sector-writes.js";

type Step = ReturnType<BbcMicro["step"]>;
type Byte = { imageOffset: number; value: number };
type Source = { address: number; value: number };
export type DfsTransfer = Byte & { direction: "read" | "write"; address?: number };
type Span = { imageOffset: number; direction: DfsTransfer["direction"]; address: number; length: number };

export interface DfsTraceState {
  readonly spans: readonly Span[];
  readonly outgoing: readonly (Source & Byte)[];
  readonly source?: Source;
  readonly incoming?: Byte;
  readonly replaced?: readonly number[];
}

const sectorCount = discCapacity / sectorSize;
const block = (offset: number) => Math.floor(offset / sectorSize);
const catalogueEnd = 2 * sectorSize;

function checkState(state: DfsTraceState) {
  const { spans, outgoing, source, incoming } = state;
  if (!Array.isArray(spans) || spans.length > sectorCount || !Array.isArray(outgoing) || outgoing.length > 2) {
    throw new RangeError("Invalid DFS transfers.");
  }
  for (const { imageOffset, length, direction, address } of spans) {
    checkUnsigned("SSD offset", imageOffset, discCapacity - 1);
    checkUnsigned("Sector span", length, sectorSize - imageOffset % sectorSize);
    if (!length || imageOffset < catalogueEnd || direction !== "read" && direction !== "write") throw new Error("Invalid DFS span.");
    checkUnsigned("DFS buffer", address, 0x8000 - length);
  }
  for (const item of outgoing) {
    checkUnsigned("DFS source", item.address, 0x7fff);
    checkUnsigned("SSD offset", item.imageOffset, discCapacity - 1);
    checkUnsigned("DFS byte", item.value, 255);
  }
  if (source !== undefined) {
    checkUnsigned("DFS source", source.address, 0x7fff);
    checkUnsigned("DFS byte", source.value, 255);
  }
  if (incoming !== undefined) {
    checkUnsigned("SSD offset", incoming.imageOffset, discCapacity - 1);
    checkUnsigned("DFS byte", incoming.value, 255);
  }
}

/** Follow the two DFS 1.2 NMI routines in page $0D. Only an observed RAM
 * access earns a Memory link. The catalogue's load address is a separate hint. */
export function createDfsTrace({ drive, machine }: BbcMicro, saved?: DfsTraceState) {
  if (saved !== undefined) checkState(saved);
  const spans = new Map<number, Span>();
  for (const span of saved?.spans ?? []) spans.set(block(span.imageOffset), { ...span });
  const outgoing = saved?.outgoing.map(item => ({ ...item })) ?? [];
  let source = saved?.source && { ...saved.source }, incoming = saved?.incoming && { ...saved.incoming };
  let recorded: Byte | undefined;
  const writes = new BbcSectorWrites(drive, saved?.replaced);
  drive.byteWritten = (imageOffset, value, previous) => {
    recorded = { imageOffset, value };
    writes.replaceByte(imageOffset, previous);
  };

  function clear() {
    spans.clear();
    writes.clear();
    outgoing.length = 0;
    source = incoming = recorded = undefined;
  }

  // Keep the most recent contiguous run for each sector. Rewriting the
  // catalogue can reassign even an untouched sector to a different file.
  function remember(event: DfsTransfer) {
    const { imageOffset, direction, address } = event;
    if (imageOffset < catalogueEnd) {
      if (direction === "write") spans.clear();
      return;
    }
    const sector = block(imageOffset), last = spans.get(sector);
    if (address === undefined) spans.delete(sector);
    else if (last?.direction === direction && last.imageOffset + last.length === imageOffset
        && last.address + last.length === address) {
      last.length++;
    } else spans.set(sector, { imageOffset, direction, address, length: 1 });
    return event;
  }

  function commit({ imageOffset, value }: Byte) {
    const first = outgoing[0];
    if (first?.imageOffset === imageOffset) outgoing.shift();
    const address = first?.imageOffset === imageOffset && first.value === value ? first.address : undefined;
    return remember({ direction: "write", imageOffset, value, address });
  }

  function observe(step: Step) {
    // The head and CPU can each transfer a byte during the same instruction.
    const committed = recorded && commit(recorded);
    recorded = undefined;
    if (outgoing.length && !machine.fdc.writing()) outgoing.length = 0;
    const pc = step.before.pc, opcode = step.instruction?.bytes[0];
    const previous = source;
    source = undefined;
    // LDA ($A6),Y immediately precedes STA $FE84. Keep both bytes that may
    // have left the CPU but have yet to pass under the head.
    if (pc === 0x0d18 && opcode === 0xb1 && machine.fdc.writing()) {
      const read = step.accesses.at(-1)!;
      if (read.kind === "read" && read.address < 0x8000) source = { address: read.address, value: read.value };
    }
    for (const port of step.transfers) {
      const { discOffset: imageOffset, value } = port;
      if (imageOffset === undefined) continue;
      if (port.kind === "write") {
        if (pc === 0x0d1a && opcode === 0x8d && port.address === 0xfe84 && previous?.value === value) {
          if (outgoing.length === 2) outgoing.shift();
          outgoing.push({ imageOffset, address: previous.address, value });
        }
        return committed;
      }
      if (pc !== 0x0d0a || opcode !== 0xad || port.address !== 0xfe84) {
        return remember({ direction: "read", imageOffset, value });
      }
      incoming = { imageOffset, value };
      return;
    }
    // Between LDA $FE84 and STA ($A6),Y the normal RAM path tests two
    // flags with LDY and BEQ. A skipped store must never link a later byte.
    if (incoming) {
      if (pc === 0x0d0d && opcode === 0xa4 || pc === 0x0d11 && opcode === 0xac
          || (pc === 0x0d0f || pc === 0x0d14) && opcode === 0xf0) return;
      const byte = incoming, write = step.accesses.at(-1);
      incoming = undefined;
      if (pc === 0x0d1b && opcode === 0x91 && write?.kind === "write"
          && write.address < 0x8000 && write.value === byte.value) {
        return remember({ direction: "read", ...byte, address: write.address });
      }
    }
    return committed;
  }

  return {
    clear, observe, writes,
    buffer(imageOffset: number) {
      const span = spans.get(block(imageOffset));
      if (span && imageOffset >= span.imageOffset && imageOffset < span.imageOffset + span.length) {
        return { direction: span.direction, address: span.address + imageOffset - span.imageOffset };
      }
    },
    snapshot(): DfsTraceState | undefined {
      const replaced = writes.snapshot(drive);
      if (spans.size || outgoing.length || source || incoming || replaced) {
        return { spans: Array.from(spans.values(), s => ({ ...s })), outgoing: outgoing.map(item => ({ ...item })),
          ...(source && { source: { ...source } }), ...(incoming && { incoming: { ...incoming } }),
          ...(replaced && { replaced }) };
      }
    },
  };
}
