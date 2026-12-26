import { romImages } from "../../src/machines/generated/6502/bbc-micro.js";
import type { BbcRoms } from "../../src/machines/6502/bbc-micro/runtime.js";
import { firmwareSockets } from "./firmware-sockets.js";

export function bbcFirmware(storage: Parameters<typeof firmwareSockets>[0], fontHash: string) {
  const files = firmwareSockets(storage, "bbc", "Model B", { ...romImages, font: { size: 96 * 60, sha256: fontHash } });
  return {
    load: files.load, name: files.name, restore: files.restore, forget: files.forget,
    get ready() { return files.ready; },
    get missing() { return files.missing; },
    get font() { return files.bytes("font"); },
    async roms(): Promise<BbcRoms> {
      return { os: await files.rom("os"), basic: await files.rom("basic"), dfs: await files.rom("dfs") };
    },
  };
}
