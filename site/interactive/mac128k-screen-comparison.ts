import { Ram } from "../../src/components/memory/ram.js";
import { macMemory, macScreenSize, renderMac128kScreen, type Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { MacBoardVia } from "../../src/machines/68000/mac-128k/via.js";
import { restoreRam } from "../../src/machines/snapshot.js";
import { compareScreenFrames } from "./screen-comparison.js";

const greyscale = Array.from({ length: 256 }, (_, luminance) => luminance * 0x010101);

/** Each VIA selects its own screen page in physical RAM, including under the startup overlay. */
export function compareMacScreens(saved: Pick<ReturnType<Mac128k["snapshot"]>, "ram" | "via">, current: Mac128k) {
  if (!saved.via) throw new Error("Missing saved Macintosh VIA state.");
  const ram = new Ram(macMemory(saved.ram.length) * 1024);
  restoreRam(ram, saved.ram);
  const frame = (display: Pick<Mac128k, "ram" | "via">) =>
    ({ ...macScreenSize, pixels: renderMac128kScreen(display), palette: greyscale });
  return compareScreenFrames(frame({ ram, via: new MacBoardVia(saved.via) }), frame(current));
}
