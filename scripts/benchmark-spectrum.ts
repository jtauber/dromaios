import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { compileCpuChapter } from "../src/components/cpus/semantics/literate/compile.js";
import { romImages } from "../src/machines/generated/z80/spectrum-48k.js";
import { renderSpectrumScreen } from "../src/machines/z80/spectrum/display.js";
import { RomImage } from "../src/machines/rom-image.js";
import { captureMemory } from "../site/interactive/memory-window.js";
import { createSpectrumDebugger } from "../site/interactive/spectrum-debugger.js";
import { createSpectrumSession, readSpectrumStorage } from "../site/interactive/spectrum-session.js";
import { z80Catalogue } from "../site/z80-instruction-catalogue.js";

const paths = process.argv.slice(2), rom = process.env.SPECTRUM_ROM;
if (!rom || !paths.length) throw new Error("Set SPECTRUM_ROM and supply one or more Spectrum checkpoint files.");
const digest = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");
const firmware = await RomImage.verify(readFileSync(rom), romImages.firmware, async bytes => digest(bytes));
const catalogue = z80Catalogue(compileCpuChapter(readFileSync("src/components/cpus/specifications/z80.md", "utf8")));
const boundaries = 120_000;
console.log(JSON.stringify({ node: process.version, cpu: cpus()[0]?.model, boundaries }));

// Fix the guest work and refresh intervals, independent of host speed and browser scheduling.
for (const path of paths) {
  const saved = JSON.parse(readFileSync(path, "utf8"));
  for (const timing of ["nominal", "ram+io"] as const) {
    let expected;
    for (const mode of ["session", "debugger", "inspection"] as const) {
      const session = createSpectrumSession(firmware, saved);
      session.timing = timing;
      const debug = createSpectrumDebugger(() => session, catalogue);
      debug.run();
      const samples: number[] = [];
      const listen = (sample: number) => samples.push(sample);
      const step = () => session.step(listen);
      const frame = () => session.border.frame(renderSpectrumScreen(session));
      const { clock } = session.machine;
      const initial = clock.ticks, start = performance.now();
      for (let i = 1; i <= boundaries; i++) {
        if (mode === "session") step();
        else {
          if (debug.beforeStep()) throw new Error("Unexpected debugger stop.");
          debug.capture(step);
        }
        if (mode === "inspection") {
          if (i % 5_000 === 0) frame();
          if (i % 25_000 === 0) captureMemory(address => readSpectrumStorage(session.machine, address));
        }
      }
      const ms = performance.now() - start;
      const result = {
        clocks: clock.ticks - initial, pixels: digest(frame()),
        samples: digest(new Uint8Array(Float32Array.from(samples).buffer)),
        state: digest(JSON.stringify(session.snapshot())),
      };
      expected ??= result;
      assert.deepEqual(result, expected, `${path} at ${timing} timing with ${mode}`);
      console.log(JSON.stringify({ path, timing, mode, ms, ...result }));
    }
  }
}
