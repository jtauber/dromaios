import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { powerOnMac128k, stepMac128k, type Mac128k } from "../../../src/machines/68000/mac-128k/board.js";
import { romImages } from "../../../src/machines/generated/68000/mac-128k.js";
import { RomImage } from "../../../src/machines/rom-image.js";

export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
type Step = ReturnType<typeof stepMac128k>;

export function originalFirmware() {
  return RomImage.verify(readFileSync(process.env.MAC128_ROM!), romImages.firmware, async bytes => sha256(bytes));
}

export async function boot(disk?: Uint8Array, { writable = false } = {}) {
  const firmware = await originalFirmware();
  const { machine } = powerOnMac128k(firmware, disk, { writable });
  const session = macSession(machine);
  session.until(0x4004e8);
  return { firmware, ...session };
}

export function macSession(machine: Mac128k) {
  const { ram } = machine;
  let pc = machine.cpu.snapshot().pc, boundaries = 0;
  function step() {
    boundaries++;
    const record = stepMac128k(machine);
    pc = record.after.pc;
    if (record.outcome === "halted") assert.fail(`Macintosh halted at $${pc.toString(16)}`);
    return record;
  }
  function until(target: number, observe?: (pc: number, record: Step) => void) {
    const deadline = boundaries + 5_000_000;
    while (pc !== target) {
      if (boundaries === deadline) assert.fail(`Did not reach $${target.toString(16)}; stopped at $${pc.toString(16)}`);
      const before = pc, record = step();
      observe?.(before, record);
    }
  }
  const bytes = (address: number, length: number) => Buffer.from(Array.from({ length }, (_, i) => ram.read(address + i)));
  const word = (address: number) => machine.memory.read(address) * 256 + machine.memory.read(address + 1);
  const long = (address: number) => word(address) * 65536 + word(address + 2);
  const pascalString = (address: number) => bytes(address + 1, ram.read(address)).toString("latin1");
  return { machine, step, until, bytes, word, long, pascalString };
}

export const systemMedia = {
  skip: !(process.env.MAC128_ROM && process.env.MAC128_DISK) && "Set MAC128_ROM and MAC128_DISK to the original ROM and System 1 image.",
};

export const twoDiskMedia = {
  skip: systemMedia.skip || (!process.env.MAC128_MACPAINT_DISK && "Set MAC128_MACPAINT_DISK to the original Write/Paint image."),
};

export function writePaintDisk() {
  const disk = readFileSync(process.env.MAC128_MACPAINT_DISK!);
  assert.equal(sha256(disk), "3e84410645da6251d2a96f1f76bc170b40015a95cbd277f84b5f62393ad400c0");
  return disk;
}

export function systemDisk() {
  const disk = readFileSync(process.env.MAC128_DISK!);
  assert.equal(sha256(disk), "3c7c39de0c830924657b075d666159e0df6513058de4a67bb6771a04e6eb31dc");
  return disk;
}

export type BootSession = Awaited<ReturnType<typeof boot>>;
