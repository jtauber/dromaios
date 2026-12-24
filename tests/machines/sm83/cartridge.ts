import { createHash } from "node:crypto";
import { romImages } from "../../../src/machines/generated/sm83/game-boy.js";
import { RomImage } from "../../../src/machines/rom-image.js";

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function verifyCartridge(bytes: Uint8Array) {
  return RomImage.verify(bytes, romImages.cartridge, async data => sha256(data));
}

export function program(...code: number[]) {
  const bytes = new Uint8Array(0x8000);
  bytes.set(code, 0x100);
  bytes[0x40] = 0xd9; // RETI
  return verifyCartridge(bytes);
}
