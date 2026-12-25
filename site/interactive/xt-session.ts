import { create8088PcXt } from "../../src/machines/generated/8088/pc-xt.js";
import { create8088PcXtEga } from "../../src/machines/generated/8088/pc-xt-ega.js";
import { create8088PcXtFixed } from "../../src/machines/generated/8088/pc-xt-fixed.js";
import { create8088PcXtEgaFixed } from "../../src/machines/generated/8088/pc-xt-ega-fixed.js";
import { stepTimedXtCpu, type XtCpuBoard } from "../../src/machines/8088/pc-xt/interrupts.js";
import type { XtDisketteTransfer, XtFixedDiskTransfer } from "../../src/machines/8088/pc-xt/io.js";
import type { ExternalRom, RomImage } from "../../src/machines/rom-image.js";
import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import { XtKeyboard } from "./xt-keyboard.js";
import type { XtKeyboardState } from "./xt-keyboard.js";
import type { XtPaletteEntry } from "./xt-ega-palette.js";

export type XtMachine = ReturnType<typeof create8088PcXt | typeof create8088PcXtEga
  | typeof create8088PcXtFixed | typeof create8088PcXtEgaFixed>;
export type XtRomSlot = keyof Parameters<typeof create8088PcXtFixed>[0] | keyof Parameters<typeof create8088PcXtEga>[0];
export interface XtSessionState {
  readonly hardware: ReturnType<XtMachine["snapshot"]>;
  readonly keyboard: XtKeyboardState;
  readonly diskName: string | null;
  readonly fixedDiskName?: string | null;
}

export type XtBoundary = ReturnType<typeof stepTimedXtCpu>["record"] & { readonly dma?: XtDisketteTransfer | XtFixedDiskTransfer; readonly paletteWrite?: XtPaletteEntry };

/** Keyboard delivery and timed arbitration are identical for live execution and a private preview. */
export function stepXtSessionCpu(machine: XtCpuBoard & Pick<XtMachine, "ram">, keyboard: XtKeyboard): XtBoundary {
  keyboard.beforeStep(byte => machine.io.offerScanCode(byte), () => Boolean(machine.ram.read(0x417) & 0x40));
  const result = stepTimedXtCpu(machine);
  keyboard.afterStep(result.oscillatorTicks, machine.io.keyboardSelfTesting);
  return result.dma && result.dma.channel !== 0 ? { ...result.record, dma: result.dma } : result.record;
}

function checkDiskName(name: unknown): asserts name is string {
  if (typeof name !== "string" || !name.trim() || name.length > 255) throw new Error("Invalid XT disk filename.");
}

const empty = { bios: null, basic: null };
export const createXtSession = sessionFactory(create8088PcXt, { ...empty, font: null });
export const createXtEgaSession = sessionFactory(create8088PcXtEga, { ...empty, option: null });
export const createXtFixedSession = sessionFactory(create8088PcXtFixed, { ...empty, font: null, adapter: null });
export const createXtEgaFixedSession = sessionFactory(create8088PcXtEgaFixed, { ...empty, option: null, adapter: null });
export const xtSessions = {
  cga: createXtSession,
  ega: createXtEgaSession,
  fixed: createXtFixedSession,
  "ega-fixed": createXtEgaFixedSession,
};
export type XtProfile = keyof typeof xtSessions;
export type XtSession = ReturnType<(typeof xtSessions)[XtProfile]>;

function sessionFactory<B extends object, S, M extends XtMachine>(factory: (bindings: B, state?: S) => M, empty: NoInfer<B>) {
  return (initial: B = empty) => {
    const bindings = { ...initial };
    return xtSession((state?: S) => factory(bindings, state), (machine, slot, image) => {
      const sockets: Partial<Record<XtRomSlot, ExternalRom>> = machine;
      const socket = sockets[slot];
      if (!socket) throw new Error(`This XT has no ${slot} socket.`);
      socket.install(image);
      Object.assign(bindings, { [slot]: image });
    });
  };
}

/** The lab's execution and input boundary. Pausing, drawing and docking do not advance the machine. */
function xtSession<M extends XtMachine, S>(create: (state?: S) => M,
  install: (machine: M, slot: XtRomSlot, image: RomImage) => void) {
  function freshMachine() {
    const board = create();
    board.reset();
    return board;
  }
  let machine = freshMachine();
  let keyboard = new XtKeyboard();
  let diskName: string | null = null;
  let fixedDiskName: string | null = null;
  const ready = () => machine.bios.loaded && machine.basic.loaded && ("option" in machine ? machine.option.loaded : machine.font.loaded)
    && (!("adapter" in machine) || machine.adapter.loaded);
  function prepareRestore(value: unknown) {
    checkMachineSnapshot(value, ["hardware", "keyboard", "diskName", ...("adapter" in machine ? ["fixedDiskName"] : [])]);
    const state = value as XtSessionState;
    const next = create(state.hardware as S);
    const input = new XtKeyboard(state.keyboard);
    if (next.io.inspectDiskette()) checkDiskName(state.diskName);
    else if (state.diskName !== null) throw new Error("Empty XT drive cannot have a disk filename.");
    if ("adapter" in next) {
      if (next.io.fixedDiskState().controller.present) checkDiskName(state.fixedDiskName);
      else if (state.fixedDiskName !== null) throw new Error("Empty XT fixed drive cannot have a disk filename.");
    }
    return {
      next,
      apply() {
        machine = next;
        keyboard = input;
        diskName = state.diskName;
        fixedDiskName = state.fixedDiskName ?? null;
      },
    };
  }
  return {
    get machine() { return machine; },
    get keyboard() { return keyboard; },
    get ready() { return ready(); },
    get diskName() { return diskName; },
    get fixedDiskName() { return fixedDiskName; },
    setFixedDisk(disk: { name: string; bytes: Uint8Array } | null) {
      if (!("adapter" in machine)) throw new Error("Choose the fixed disk XT to connect drive C.");
      if (disk) checkDiskName(disk.name);
      machine.io.setFixedDisk(disk?.bytes ?? null);
      fixedDiskName = disk?.name ?? null;
    },
    insertDisk(name: string, bytes: Uint8Array, { writable = false } = {}) {
      checkDiskName(name);
      machine.io.setDiskette(bytes, { writable });
      diskName = name;
    },
    ejectDisk() { machine.io.setDiskette(null); diskName = null; },
    install(slot: XtRomSlot, image: RomImage) { install(machine, slot, image); },
    step() {
      if (!ready()) throw new Error("Load the BIOS, BASIC, and display firmware and any required option ROM to run the XT.");
      const record = stepXtSessionCpu(machine, keyboard);
      if (record.outcome === "unsupported") throw new Error(`Unsupported instruction at ${record.before.pc.toString(16)}.`);
      return record;
    },
    resetCpu() { machine.cpu.reset(); },
    powerOn(start: "cold" | "quick" = "cold") {
      const disketteImage = machine.io.inspectDiskette();
      const next = freshMachine();
      if (disketteImage) next.io.setDiskette(disketteImage, { writable: machine.io.disketteWritable });
      if ("adapter" in machine && "adapter" in next) next.io.setFixedDisk(machine.io.exportFixedDisk());
      if (start === "quick") {
        // The 11/08/82 BIOS checks the Ctrl-Alt-Del signature at 0040:0072 during POST.
        next.ram.write(0x472, 0x34);
        next.ram.write(0x473, 0x12);
      }
      machine = next;
      keyboard = new XtKeyboard();
    },
    snapshot(): XtSessionState {
      return { hardware: machine.snapshot(), keyboard: keyboard.snapshot(), diskName, ...("adapter" in machine && { fixedDiskName }) };
    },
    prepareRestore,
    restore(value: unknown) { prepareRestore(value).apply(); },
  };
}
