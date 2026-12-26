import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { romImages } from "../src/machines/generated/6502/bbc-micro.ts";
import { RomImage } from "../src/machines/rom-image.ts";

const root = process.argv[2];
if (!root) throw new Error("Supply the path to the pinned jsbeeb checkout.");
const external = (name: string) => import(pathToFileURL(resolve(root, "src", name)).href);
export const { newBenchmarkMachine } = await external("benchmark-machine.js");
export const { BBC } = await external("keymap.js");
const { makeChars } = await external("teletext_data.js");
export const font: Uint8Array = makeChars();
export const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const rom = (name: keyof typeof romImages, path: string) =>
  RomImage.verify(readFileSync(resolve(root, "public/roms", path)), romImages[name], async bytes => digest(bytes));
export const roms = { os: await rom("os", "os.rom"), basic: await rom("basic", "BASIC.ROM"), dfs: await rom("dfs", "b/DFS-1.2.rom") };

export const { loadTapeFromData } = await external("tapes.js");
