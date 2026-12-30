import assert from "node:assert/strict";
import { inspectMacWindows } from "../../../site/interactive/mac128k-inspection.js";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { macSession, sha256 } from "./mac-128k-session.js";
import type { RomImage } from "../../../src/machines/rom-image.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { inspectMacTrapArguments, inspectMacTrapReturn } from "../../../site/interactive/mac128k-toolbox.js";
import { finderToolbox } from "../../site/mac128k-toolbox-fixture.js";
import { queueMacButton, type MacPoint } from "../../../site/interactive/mac128k-pointer.js";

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

/** Finder and MacWrite can load at different addresses when the clipboard is occupied. */
export function waitForWindow(lab: Mac128kSession, application: string, title: string) {
  const { pascalString } = macSession(lab.board!);
  for (let i = 0; i < 40_000_000; i++) {
    const { instruction, before } = lab.step();
    if (instruction && before.pc < 0x20000 && (instruction.bytes[0]! & 0xfb) === 0xa9
      && instruction.bytes[1] === 0x70 && pascalString(0x910) === application
      && inspectMacWindows(lab.board!).windows[0]?.title === title) return; // _GetNextEvent
  }
  assert.fail(`${application} did not reach its event loop with ${title} open`);
}

export function click(lab: Mac128kSession, x: number, y: number, count = 1) {
  for (let i = 0; i < count; i++) {
    queueMacButton(lab.pointer, { x, y }, true);
    queueMacButton(lab.pointer, { x, y }, false);
  }
}

/** Give the M0110 time to report each press and release between changes of Shift. */
export function typeMacKeys(lab: Mac128kSession, groups: readonly (readonly [boolean, readonly number[]])[]) {
  const { via } = lab.board!;
  for (const [shift, keys] of groups) {
    via.setKey(0x71, shift);
    advance(lab, 70_000);
    for (const code of keys) {
      via.setKey(code, true); advance(lab, 35_000);
      via.setKey(code, false); advance(lab, 65_000);
    }
  }
  via.setKey(0x71, false);
}

export function command(lab: Mac128kSession, key: number, observe?: (record: Step) => void) {
  const { via } = lab.board!;
  via.setKey(0x6f, true); advance(lab, 70_000);
  via.setKey(key, true); advance(lab, 35_000, observe);
  via.setKey(key, false); advance(lab, 65_000, observe);
  via.setKey(0x6f, false); advance(lab, 200_000, observe);
}

export function verifyFindWindow(lab: Mac128kSession, point: MacPoint, window: number, part: number, name: string) {
  const { long, word } = macSession(lab.board!);
  reach(lab, 0x6614); // This Finder mouseDown call excludes hit tests from the idle cursor task.
  const stub = lab.step().after;
  assert.deepEqual([stub.pc, word(stub.pc), long(stub.a7)], [0xdc7e, 0xad2c, 0x6618]);
  const output = long(stub.a7 + 4);
  assert.deepEqual([output, word(stub.a7 + 8), word(stub.a7 + 10)], [stub.a6 - 280, point.y, point.x]);
  const args = inspectMacTrapArguments(lab.board!, word(stub.pc), stub.a7, finderToolbox);
  assert.equal(args[0]?.value, `(${point.x},${point.y})`);
  assert.equal(args[1]?.target, output);
  const result = reach(lab, 0x6618);
  assert.deepEqual([long(output), word(result.a7)], [window, part]);
  const trap = lab.calls.returnedTrap;
  assert.equal(trap?.trapOpcode, 0xad2c);
  const [code, pointer] = inspectMacTrapReturn(lab.board!, trap!, result.a7, finderToolbox);
  assert.deepEqual(code, { name: "_FindWindow result", value: `${name} (${part})`, slot: 0x19a34 });
  assert.deepEqual([pointer?.name, pointer?.slot, pointer?.target], ["theWindow", 0x19a5e, window]);
  assert.equal(lab.step().after.d6 & 0xffff, part);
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
  const lab = new Mac128kSession(finderToolbox);
  lab.rom = { name: "mac128.rom", image: firmware };
  lab.mount({ name, bytes: disk });
  if (writable) lab.disk!.medium.enableWrites();
  lab.powerOn();
  reach(lab, 0xe2ae, 20_000_000); // Finder draws its menu bar.
  reach(lab, 0x6570, 12_000_000); // First return from GetNextEvent.
  return lab;
}
