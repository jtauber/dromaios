import assert from "node:assert/strict";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { sha256 } from "./mac-128k-session.js";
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

export function reach(lab: Mac128kSession, pc: number, limit = 5_000_000, when?: (cpu: Step["after"]) => boolean) {
  for (let i = 0; i < limit; i++) {
    const record = lab.step();
    if (record.after.pc === pc && (!when || when(record.after))) return record.after;
  }
  assert.fail(`Macintosh did not reach $${pc.toString(16)}`);
}

export function click(lab: Mac128kSession, x: number, y: number, count = 1) {
  for (let i = 0; i < count; i++) {
    queueMacButton(lab.pointer, { x, y }, true);
    queueMacButton(lab.pointer, { x, y }, false);
  }
}

export function drag(lab: Mac128kSession, x: number, y: number, toX: number, toY: number) {
  queueMacButton(lab.pointer, { x, y }, true);
  advance(lab, 400_000);
  lab.pointer.target = { x: toX, y: toY };
  advance(lab, 550_000);
  queueMacButton(lab.pointer, lab.pointer.target, false);
  advance(lab, 800_000);
}

export function screenRegion(lab: Mac128kSession, x: number, y: number, width: number, height: number) {
  const pixels = renderMac128kScreen(lab.board!);
  return sha256(Buffer.concat(Array.from({ length: height }, (_, row) =>
    pixels.subarray((y + row) * 512 + x, (y + row) * 512 + x + width))));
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
