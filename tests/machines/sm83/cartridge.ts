import { createHash } from "node:crypto";
import { GameBoyImage } from "../../../src/machines/sm83/cartridge.js";

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function verifyCartridge(bytes: Uint8Array) {
  return GameBoyImage.verify(bytes, async data => sha256(data));
}

export function program(...code: number[]) {
  const bytes = new Uint8Array(0x8000);
  bytes.set(code, 0x100);
  bytes[0x40] = 0xd9; // RETI
  return verifyCartridge(bytes);
}
/** A short four-channel diagnostic with independent left and right routes. */
export function soundCartridge() {
  const bytes = new Uint8Array(0x8000);
  bytes.set([0xc3, 0x50, 0x01], 0x100); // JP past the cartridge header
  let pc = 0x150;
  function write(port: number, value: number) {
    bytes.set([0x3e, value, 0xe0, port], pc); // LD A,n then LDH (a8),A
    pc += 4;
  }
  write(0x26, 0); write(0x26, 0x80);
  write(0x24, 0x63); write(0x25, 0x5a); // Pulse 1 and wave left, pulse 2 and noise right.
  for (let i = 0; i < 16; i++) write(0x30 + i, i * 0x10 + 15 - i);
  write(0x10, 0x19); write(0x11, 0xb4); write(0x12, 0xa1); write(0x13, 0xc3); write(0x14, 0xc6);
  write(0x16, 0x72); write(0x17, 0x39); write(0x18, 0x87); write(0x19, 0xc7);
  write(0x1a, 0x80); write(0x1b, 0xf0); write(0x1c, 0x20); write(0x1d, 0x3a); write(0x1e, 0xc7);
  write(0x20, 0x37); write(0x21, 0xf1); write(0x22, 0x25); write(0x23, 0xc0);
  // Wait for all four length counters to expire before disconnecting the DACs.
  bytes.set([0x01, 0xf8, 0x2a, 0x0b, 0x78, 0xb1, 0x20, 0xfb, 0xaf, 0xe0, 0x26, 0x76], pc);
  return bytes;
}
/** Each 16 KiB bank identifies itself, including on the very next opcode fetch. */
export function bankedImage(romCode: number, ramCode = 0, type = ramCode ? 3 : 1) {
  const bytes = new Uint8Array(0x8000 << romCode);
  for (let bank = 0; bank < bytes.length / 0x4000; bank++) bytes.fill(bank, bank * 0x4000, (bank + 1) * 0x4000);
  bytes.set([type, romCode, ramCode], 0x147);
  return bytes;
}
