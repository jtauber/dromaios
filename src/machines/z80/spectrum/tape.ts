import type { Spectrum } from "./runtime.ts";

type Ula = Spectrum["ula"];

interface Timing {
  pilot: number;
  count: number;
  sync1: number;
  sync2: number;
  zero: number;
  one: number;
}

export interface TapeBlock extends Timing {
  offset: number;
  data: number;
  bits: number;
  gap: number;
  pause: number;
  high: boolean;
}

interface TapePosition {
  bytes: readonly number[];
  pulse: number;
}

function standard(ula: Ula, flag: number): Timing {
  return { pilot: ula.pilotClocks(), count: ula.pilotPulses(flag),
    sync1: ula.syncClocks(false), sync2: ula.syncClocks(true),
    zero: ula.bitClocks(false), one: ula.bitClocks(true) };
}

/** A TAP carries only lengths and bytes. Supply the ROM timings and gaps. */
export function tapBlock(ula: Ula, bytes: readonly number[], offset: number, hertz: number): TapeBlock {
  if (offset + 2 > bytes.length) throw new RangeError("Truncated TAP block length.");
  const length = bytes[offset]! | bytes[offset + 1]! << 8;
  const data = offset + 2, end = data + length;
  if (end > bytes.length) throw new RangeError("Truncated TAP block.");
  if (length < 2) throw new RangeError("Each TAP block needs a flag and checksum.");
  return { ...standard(ula, bytes[data]!), offset, data, bits: 8 * length, high: true,
    gap: offset ? hertz : hertz / 10, pause: end === bytes.length ? hertz / 1000 : 0 };
}

const signature = [0x5a, 0x58, 0x54, 0x61, 0x70, 0x65, 0x21, 0x1a]; // ZXTape! and EOF

/** Index the original image by byte offset. Never expand a long recording into individual edges. */
export function tapeBlocks(ula: Ula, bytes: readonly number[], hertz: number) {
  const blocks: TapeBlock[] = [];
  if (!signature.every((value, i) => bytes[i] === value)) {
    for (let at = 0; at < bytes.length;) {
      const block = tapBlock(ula, bytes, at, hertz);
      blocks.push(block);
      at = block.data + block.bits / 8;
    }
    return { format: "TAP", blocks } as const;
  }

  let at = signature.length, high = false;
  function take(length: number) {
    const start = at;
    at += length;
    if (at > bytes.length) throw new RangeError("Truncated TZX block.");
    return start;
  }
  const byte = () => bytes[take(1)]!;
  const word = () => byte() | byte() << 8;
  const duration = () => {
    const clocks = word();
    if (!clocks) throw new RangeError("Expected a nonzero TZX pulse length.");
    return clocks;
  };
  if (byte() !== 1) throw new RangeError("Expected TZX version 1.x.");
  byte(); // Minor version. Reject unsupported block IDs individually.
  while (at < bytes.length) {
    const offset = at, id = byte();
    let timing: Timing, length: number, pause: number, used = 8;
    switch (id) {
      case 0x21: case 0x30: take(byte()); continue; // Group name or description
      case 0x22: continue; // End group
      case 0x32: take(word()); continue; // Archive information
      case 0x10: // Standard speed
        pause = word();
        length = word();
        timing = standard(ula, bytes[at] ?? 0);
        break;
      case 0x11: case 0x14: { // Turbo speed or pure data
        const pilot = id === 0x11 ? duration() : 0;
        const sync1 = id === 0x11 ? duration() : 0;
        const sync2 = id === 0x11 ? duration() : 0;
        const zero = duration(), one = duration();
        const count = id === 0x11 ? word() : 0;
        timing = { pilot, count, sync1, sync2, zero, one };
        used = byte();
        pause = word();
        length = word() | byte() << 16;
        break;
      }
      default: throw new RangeError(`Unsupported TZX block $${id.toString(16).toUpperCase().padStart(2, "0")}.`);
    }
    if (!length || used < 1 || used > 8) throw new RangeError("Invalid TZX data length or final bit count.");
    blocks.push({ ...timing, offset, data: take(length), bits: (length - 1) * 8 + used,
      high, gap: 0, pause: pause * (hertz / 1000) });
    // Data bits and sync pulses come in pairs. Only an odd pilot reverses the next block.
    high = pause ? false : high !== Boolean(timing.count & 1);
  }
  const last = blocks.at(-1);
  if (!last) throw new RangeError("No playable TZX blocks.");
  // Keep the last edge on EAR long enough for the CPU to sample it, even at EOF.
  if (!last.pause) last.pause = hertz / 1000;
  return { format: "TZX", blocks } as const;
}

/** Pulse zero is the synthetic TAP lead-in. TZX can join two blocks on a single edge. */
export function playback(block: TapeBlock, { bytes, pulse }: TapePosition, millisecond: number) {
  if (!pulse && block.gap) return { phase: "gap", clocks: block.gap, high: false };
  if (!pulse) throw new RangeError("Invalid cassette pulse.");
  const high = block.high === Boolean(pulse & 1);
  if (pulse <= block.count) return { phase: "pilot", clocks: block.pilot, high };
  const afterPilot = pulse - block.count;
  if (block.sync1 && afterPilot <= 2) return { phase: "sync", clocks: afterPilot === 1 ? block.sync1 : block.sync2, high };
  const data = afterPilot - (block.sync1 ? 3 : 1);
  const end = block.bits * 2;
  if (data < end) {
    const byte = bytes[block.data + Math.floor(data / 16)]!;
    const one = byte & (0x80 >>> ((data >>> 1) % 8));
    return { phase: "data", clocks: one ? block.one : block.zero, high };
  }
  // With a pause, finish the last edge for one millisecond before settling low.
  if (data === end) return { phase: "end", clocks: Math.min(block.pause, millisecond), high, last: block.pause <= millisecond };
  if (data === end + 1 && block.pause > millisecond) return { phase: "gap", clocks: block.pause - millisecond, high: false, last: true };
  throw new RangeError("Invalid cassette pulse.");
}
