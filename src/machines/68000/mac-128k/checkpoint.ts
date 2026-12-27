import { checkUnsigned } from "../../../components/validation.ts";
import { MacScc } from "../../../components/devices/generated/mac-scc.ts";
import type { RomImage } from "../../rom-image.ts";
import { romImages } from "../../generated/68000/mac-128k.ts";
import { MacBoardVia, type EarlierVia } from "./via.ts";
import { macFactory, macMemory, type Mac128k } from "./board.ts";
import { MacFloppy, type StartupIwm } from "./floppy.ts";

type BoardSnapshot = ReturnType<Mac128k["snapshot"]>;
type BoardDevices = Omit<BoardSnapshot, "scc" | "via" | "raster" | "iwm"> & {
  readonly via: EarlierVia; readonly scc?: BoardSnapshot["scc"];
};
type EarlierBoard = BoardDevices & (
  | Pick<BoardSnapshot, "raster" | "iwm">
  | { readonly raster?: never; readonly iwm: StartupIwm | (BoardSnapshot["iwm"] & { readonly line: number; readonly linePhase: number }) }
);

/** Earlier disk checkpoints kept the scan position alongside the spindle-speed accumulator. */
export function restoreMac128k(firmware: RomImage | null, state: EarlierBoard): Mac128k {
  if (!state.raster) {
    if ("line" in state.iwm && "linePhase" in state.iwm) {
      const { line, linePhase, ...iwm } = state.iwm;
      return restoreMac128k(firmware, { ...state, iwm, raster: { line, phase: linePhase } });
    }
    // The startup-only IWM predates both disk scanning and raster timing.
    if ("mode" in state.iwm) {
      return restoreMac128k(firmware, { ...state, iwm: new MacFloppy(state.iwm).snapshot(), raster: { line: 0, phase: 0 } });
    }
    throw new TypeError("Macintosh checkpoint is missing its raster position.");
  }
  checkUnsigned("Accumulated pulse widths", state.iwm.widths, (state.raster.line % 10) * 63);
  const create = macFactory(macMemory(state.ram.length));
  if (state.scc) {
    const via = new MacBoardVia(state.via).snapshot();
    return create({ firmware }, { ...state, scc: state.scc, via });
  }
  if ("button_down" in state.via) throw new TypeError("Macintosh checkpoint is missing its SCC.");

  const scc = new MacScc();
  // The original ROM stores SCCRd before sending two 16-byte setup sequences (B then A).
  // Older checkpoints discarded those writes. Reproduce exactly the portion reached at startup.
  const hasSccReadBase = [0, 0x9f, 0xff, 0xf8].every((byte, i) => state.ram[0x1d8 + i] === byte);
  if (firmware && hasSccReadBase) {
    const rom = firmware.createRom(romImages.firmware);
    const { pc, a2 } = state.cpu;
    let sent = 32;
    if (pc === 0x4005ce) sent = 0; // LEA has yet to set A2 to the first table byte.
    else if (pc > 0x4005ce && pc <= 0x4005ea) sent = Math.min(32, Math.max(0, a2 - 0x40059a));
    for (let i = 0; i < sent; i++) scc.write(i < 16 ? 0 : 1, rom.read(0x59a + i));
  }
  return create({ firmware }, { ...state, via: new MacBoardVia(state.via).snapshot(), scc: scc.snapshot() });
}
