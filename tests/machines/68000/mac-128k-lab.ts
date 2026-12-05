import assert from "node:assert/strict";
import type { RomImage } from "../../../src/machines/rom-image.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { queueMacButton } from "../../../site/interactive/mac128k-pointer.js";

type Step = ReturnType<Mac128kSession["step"]>;

export function advance(lab: Mac128kSession, count: number, observe?: (record: Step) => void) {
  for (let i = 0; i < count; i++) {
    const record = lab.step();
    observe?.(record);
  }
}

export function reach(lab: Mac128kSession, pc: number, limit = 5_000_000) {
  for (let i = 0; i < limit; i++) {
    const record = lab.step();
    if (record.after.pc === pc) return record.after;
  }
  assert.fail(`Macintosh did not reach $${pc.toString(16)}`);
}

export function click(lab: Mac128kSession, x: number, y: number, count = 1) {
  for (let i = 0; i < count; i++) {
    queueMacButton(lab.pointer, { x, y }, true);
    queueMacButton(lab.pointer, { x, y }, false);
  }
}

export function bootToFinder(firmware: RomImage, name: string, disk: Buffer, { writable = false } = {}) {
  const lab = new Mac128kSession();
  lab.rom = { name: "mac128.rom", image: firmware };
  lab.mount({ name, bytes: disk });
  if (writable) lab.disk!.medium.enableWrites();
  lab.powerOn();
  reach(lab, 0xe2ae, 20_000_000); // Finder draws its menu bar.
  reach(lab, 0x6570, 12_000_000); // First return from GetNextEvent.
  return lab;
}
