import type { CpuZ80TimedStepRecord } from "../../../components/cpus/generated/z80-cpu.js";
import type { SpectrumUla } from "../../../components/devices/generated/spectrum-ula.js";

export type SpectrumTiming = "nominal" | "ram" | "ram+io";
type MemoryCycle = "fetch" | "read" | "write" | "hold" | "halt";
type PortCycle = "input" | "output";
export type SpectrumWait = {
  /** The actual 16-bit memory or port address on the bus. */
  readonly address: number;
  /** Frame T-state just before this wait. */
  readonly phase: number;
  readonly delay: number;
} & ({ readonly kind: MemoryCycle } | { readonly kind: PortCycle; readonly portClock: number });

type Visit = (kind: MemoryCycle | PortCycle, address: number, clocks: number, value?: number) => void;

/** An IN must sample the bus before the CPU can complete its record. */
interface PendingInput {
  readonly before: CpuZ80TimedStepRecord["before"];
  readonly bytes: readonly number[];
  readonly port: number;
}

function visitInput({ before, bytes, port }: PendingInput, visit: Visit) {
  visit("fetch", before.pc, 4);
  const second = (before.pc + 1) & 0xffff;
  if (bytes[0] === 0xdb) {
    visit("read", second, 3); // IN A,(n)
  } else {
    visit("fetch", second, 4); // ED selector
    // INI, IND and their repeats spend a clock on I:R before reading BC.
    if ((bytes[1]! & 0b1110_0111) === 0b1010_0010) visit("hold", (before.i << 8) | before.r, 1);
  }
  visit("input", port, 4);
}

/**
 * Place the recorded transfers on the Z80 bus. During some internal clocks
 * the Spectrum can still see an address, even though no byte is transferred.
 * Each such clock offers the ULA another opportunity to stall the processor.
 */
export function visitSpectrumCycles(record: CpuZ80TimedStepRecord | PendingInput, visit: Visit) {
  if ("port" in record) return visitInput(record, visit);
  const { before, instruction, accesses } = record;
  if (!instruction) {
    // HALT leaves the address of the next instruction on the bus.
    visit("halt", before.pc, 4);
    return;
  }
  const bytes = instruction.bytes, first = bytes[0]!;
  const input = accesses[2];
  if (input?.kind === "input") {
    visitInput({ before, bytes, port: input.port }, visit);
    if (accesses.length === 3) return;
    // Block input writes the sampled byte, then holds HL for any repeat.
    visit("write", before.hl, 3, input.value);
    return hold(before.hl, record.clocks - 16);
  }
  const indexed = first === 0xdd || first === 0xfd;
  const prefixed = indexed || first === 0xcb || first === 0xed;
  const opcode = prefixed ? bytes[1]! : first;
  const ir = (before.i << 8) | before.r;

  // Prefix and opcode fetches take four clocks. The displacement and final
  // selector of DD/FD CB are ordinary three-clock reads, as are immediates.
  const fetches = prefixed ? 2 : 1;
  let index = 0;
  function transfer() {
    const fetch = index < fetches;
    const access = accesses[index++]!;
    if ("port" in access) visit(access.kind, access.port, 4);
    else visit(fetch ? "fetch" : access.kind, access.address, fetch ? 4 : 3, access.value);
  }
  function hold(address: number, clocks: number) {
    for (let i = 0; i < clocks; i++) visit("hold", address, 1);
  }
  function holdLastAddress(clocks: number) {
    const last = accesses[index - 1]!;
    if ("port" in last) throw new Error("Expected a Z80 memory transfer before the address hold.");
    hold(last.address, clocks);
  }
  function remaining() {
    while (index < accesses.length) transfer();
  }

  // The chapter already knows the cost of the path taken. Subtract the bus
  // transfers to find just the internal clocks, then place them in order.
  // Start with three clocks per transfer and one extra per fetch or port.
  let internal = record.clocks - 3 * accesses.length - fetches;
  for (const access of accesses) if ("port" in access) internal--;
  if (internal === 0) return remaining();

  while (index < fetches) transfer();
  if (first === 0xed) {
    if ((opcode & 0b1110_0100) === 0b1010_0000) {
      // Copy, search or output. Repeats extend the last address hold.
      const operation = opcode & 3;
      if (operation === 3) {
        hold(ir, 1);
        internal--;
      }
      remaining();
      // Repeating OUT uses the original BC, before the port's B decrement.
      if (operation === 3) return hold(before.bc, internal);
      return holdLastAddress(internal);
    }
    if (opcode === 0x67 || opcode === 0x6f) { // RRD / RLD
      transfer();
      holdLastAddress(internal);
      return transfer();
    }
  }

  const displaced = indexed && bytes.length >= 3;
  if (displaced) {
    // Address calculation holds the last operand address for five clocks,
    // or two after the immediate in LD (IX+d),n or the final CB selector.
    while (index < bytes.length) transfer();
    const calculation = bytes.length === 4 ? 2 : 5;
    holdLastAddress(calculation);
    internal -= calculation;
    if (internal === 0) return remaining();
  }
  if (first === 0xcb || displaced || first === 0x34 || first === 0x35) {
    // BIT and read-modify-write instructions keep the operand address
    // on the bus after the read, before any writeback.
    transfer();
    holdLastAddress(internal);
    return remaining();
  }
  if (opcode === 0xe3) { // EX (SP),HL/IX/IY
    transfer();
    transfer();
    holdLastAddress(1);
    remaining();
    return holdLastAddress(2);
  }
  if (!prefixed && bytes.length > 1) {
    // DJNZ, taken JR and taken CALL hold the last operand address.
    if (first === 0x10) {
      hold(ir, 1);
      internal--;
    }
    while (index < bytes.length) transfer();
    holdLastAddress(internal);
    return remaining();
  }
  // Pair arithmetic, special-register loads, PUSH, RST and conditional RET.
  hold(ir, internal);
  remaining();
}

/** Apply each wait before measuring the next cycle. OUT can finish before the instruction does. */
export function timeSpectrumCycles(ula: SpectrumUla, phase: number, record: CpuZ80TimedStepRecord | PendingInput,
  timing: SpectrumTiming, onWrite?: (end: number, address: number, value: number) => void) {
  const initial = phase;
  const start = ula.contentionStart(), line = ula.lineClocks();
  const memoryChecks = timing === "nominal" ? 0 : 1;
  const waits: SpectrumWait[] = [];
  let outputEnd: number | undefined;
  visitSpectrumCycles(record, (kind, address, clocks, value) => {
    // Memory tests once per cycle. A port can wait before any of its
    // four clocks, even when no device responds to the transfer.
    const port = kind === "input" || kind === "output";
    const checks = port ? (timing === "ram+io" ? clocks : 0) : memoryChecks;
    for (let offset = 0; offset < checks; offset++) {
      const request = phase + offset;
      const elapsed = request - start;
      if (elapsed < 0) continue;
      const row = Math.floor(elapsed / line), column = elapsed % line;
      const delay = port ? ula.portDelay(address, offset + 1, row, column) : ula.memoryDelay(address, row, column);
      if (!delay) continue;
      waits.push(port ? { kind, address, phase: request, delay, portClock: offset + 1 }
        : { kind, address, phase: request, delay });
      phase += delay;
    }
    phase += clocks;
    if (kind === "write") onWrite?.(phase - initial, address, value!);
    if (kind === "output") outputEnd = phase - initial;
  });
  return { waits, outputEnd, clocks: phase - initial };
}
