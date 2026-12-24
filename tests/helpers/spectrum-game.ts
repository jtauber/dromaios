import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { romImages } from "../../src/machines/generated/z80/spectrum-48k.js";
import { renderSpectrumScreen } from "../../src/machines/z80/spectrum/display.js";
import { readRomFile } from "../../site/interactive/rom-file.js";
import { spectrumExamples } from "../../site/interactive/spectrum-input.js";
import { createSpectrumSession, spectrumCheckpoints } from "../../site/interactive/spectrum-session.js";
import { memoryStorage } from "./browser-storage.js";

/** Start at reset and let the ROM read the tape. Restores replace the whole laboratory session. */
export async function playSpectrumTape(romPath: string, name: string, tape: Uint8Array) {
  const rom = new Uint8Array(readFileSync(romPath));
  const { image } = await readRomFile({ name: "48.rom", size: rom.length, async arrayBuffer() { return rom.buffer; } },
    romImages.firmware);
  const storage = memoryStorage(), checkpoints = spectrumCheckpoints(() => storage);
  let session = createSpectrumSession(image);
  const ticks = () => session.machine.clock.ticks;

  function runTo(pc: number, budget: number, listen?: (level: number) => void) {
    const end = ticks() + budget;
    while (session.step(listen).after.pc !== pc) {
      if (ticks() > end) assert.fail(`Did not reach $${pc.toString(16)} within ${budget} T-states`);
    }
  }

  // Optional local benchmark fixtures contain the game tape and RAM.
  function fixture(label: string) {
    const directory = process.env.SPECTRUM_PERFORMANCE_CHECKPOINTS;
    if (!directory) return;
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, `${name}-${label}.json`), JSON.stringify(session.snapshot()));
  }

  session.cassette.insert(name, tape);
  runTo(0x15d4, 10_000_000);
  session.keyboard.send(spectrumExamples.LOAD);
  runTo(0x0556, 2_000_000);
  session.cassette.play();
  fixture("Loading");
  return {
    get session() { return session; },
    ticks, runTo,
    pixels: () => renderSpectrumScreen(session),
    advance(clocks: number, listen?: (level: number) => void) {
      const end = ticks() + clocks;
      while (ticks() < end) session.step(listen);
    },
    save(name: string) {
      fixture(name);
      return checkpoints.save(name, session.snapshot());
    },
    async restore(name: string) {
      const saved = await checkpoints.restore(name);
      session = createSpectrumSession(image, saved);
      assert.deepEqual(session.snapshot(), saved, `Restore ${name} at the exact instruction boundary`);
    },
  };
}
