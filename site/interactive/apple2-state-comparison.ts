import type { Apple2SessionState } from "./apple2-session.js";
import { apple2RamRegions } from "./apple2-inspection.js";
import type { Apple2MemoryChange } from "./apple2-inspection.js";
import { Apple2Video } from "../../src/components/devices/generated/apple2-video.js";
import { apple2RasterFrame } from "./apple2-raster.js";
import { compareScreenFrames } from "./screen-comparison.js";

/** The two captures keep their own page, mode and flash phase under the same monitor setting. */
export function compareApple2Screens(saved: Apple2SessionState, current: Apple2SessionState,
  savedFlash: boolean, currentFlash: boolean, monochrome: boolean) {
  function frame({ hardware: { ram, video } }: Apple2SessionState, flash: boolean) {
    return apple2RasterFrame({ read: address => ram[address]! }, new Apple2Video(video), flash, monochrome);
  }
  return compareScreenFrames(frame(saved, savedFlash), frame(current, currentFlash));
}

export interface Apple2ValueDifference {
  readonly name: string;
  readonly before: number;
  readonly after: number;
  readonly width: number;
}

/** Compare physical storage, including hidden banks. Net differences do not imply a write history. */
export function compareApple2States(saved: Apple2SessionState, current: Apple2SessionState) {
  const before = saved.hardware, after = current.hardware;
  const registers: Apple2ValueDifference[] = [], flags: Apple2ValueDifference[] = [], memory: Apple2MemoryChange[] = [];
  for (const name of ["a", "x", "y", "pc", "sp"] as const) {
    if (before.cpu[name] !== after.cpu[name]) registers.push({ name: name.toUpperCase(),
      before: before.cpu[name], after: after.cpu[name], width: name === "pc" ? 4 : 2 });
  }
  for (const name of ["n", "v", "d", "i", "z", "c"] as const) {
    if (before.cpu.flags[name] !== after.cpu.flags[name]) flags.push({ name: name.toUpperCase(),
      before: +before.cpu.flags[name], after: +after.cpu.flags[name], width: 1 });
  }
  for (const { part, base } of apple2RamRegions) {
    before[part].forEach((value, offset) => {
      if (value !== after[part][offset]) memory.push({ region: part, address: base + offset, before: value, after: after[part][offset]! });
    });
  }
  const devices: { name: string; before: string; after: string }[] = [];
  for (const part of ["clock", "keyboard", "speaker", "game", "video", "language", "disk"] as const) {
    for (const name of new Set([...Object.keys(before[part]), ...Object.keys(after[part])])) {
      if (name === "media" || name === "bootstrap") continue;
      const value = String(Reflect.get(before[part], name) ?? (name === "writable" ? false : "")),
        next = String(Reflect.get(after[part], name) ?? (name === "writable" ? false : ""));
      if (value !== next) devices.push({ name: `${part}.${name}`, before: value, after: next });
    }
  }
  if ((before.disk.media !== null) !== (after.disk.media !== null)) {
    devices.push({ name: "disk.media", before: before.disk.media ? "loaded" : "absent", after: after.disk.media ? "loaded" : "absent" });
  } else if (before.disk.media && after.disk.media) {
    const current = after.disk.media;
    const first = before.disk.media.findIndex((byte, i) => byte !== current[i]);
    if (first !== -1) devices.push({ name: `disk.media · first differing byte at $${first.toString(16).toUpperCase()}`,
      before: String(before.disk.media[first]), after: String(current[first]) });
  }
  if ((before.disk.bootstrap !== null) !== (after.disk.bootstrap !== null)) {
    devices.push({ name: "disk.bootstrap", before: before.disk.bootstrap ? "installed" : "absent", after: after.disk.bootstrap ? "installed" : "absent" });
  }
  const inputChanged = saved.input.length !== current.input.length || saved.input.some((value, index) => value !== current.input[index]);
  return { registers, flags, memory, devices, inputChanged };
}
