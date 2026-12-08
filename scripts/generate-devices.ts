import { globSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { literateBlocks } from "../src/literate.ts";
import { compileDeviceChapter } from "../src/components/devices/semantics/compile.ts";
import { generateDevice } from "../src/components/devices/semantics/generate.ts";
import { ChapterError } from "../src/components/cpus/semantics/literate/document.ts";

/** Validate every chapter before replacing generated device modules and their small catalogue. */
export function generateDevices(directory: string): void {
  const output = join(directory, "generated");
  const machines = join(directory, "../../machines");
  const files = readdirSync(join(directory, "specifications")).filter(file => file.endsWith(".md"))
    .map(file => ({ path: join(directory, "specifications", file), embedded: false }));
  for (const file of globSync("**/*.md", { cwd: machines })) {
    files.push({ path: join(machines, file), embedded: true });
  }
  const names = new Set<string>(), stems = new Set<string>();
  const devices = files.sort((a, b) => a.path.localeCompare(b.path)).flatMap(({ path, embedded }) => {
    const source = readFileSync(path, "utf8");
    if (embedded && !literateBlocks(source, "device", line => { throw new ChapterError(path, line, 1, "Unclosed device fence."); }).length) return [];
    const chapter = compileDeviceChapter(source, path);
    const stem = embedded ? chapter.model.name : basename(path, ".md");
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(stem) || stem === "catalogue" || /-(?:state|effects)$/.test(stem)) {
      throw new Error(`Invalid or reserved device filename: ${stem}`);
    }
    if (names.has(chapter.model.name) || stems.has(stem)) throw new Error(`Duplicate device ${chapter.model.name} or module ${stem}.`);
    names.add(chapter.model.name); stems.add(stem);
    return [{ stem, name: chapter.model.name, ...generateDevice(chapter, stem, relative(output, path).split(sep).join("/")) }];
  });
  rmSync(output, { recursive: true, force: true }); mkdirSync(output, { recursive: true });
  for (const { stem, state, effects, module } of devices) {
    writeFileSync(join(output, `${stem}-state.ts`), state);
    writeFileSync(join(output, `${stem}-effects.ts`), effects);
    writeFileSync(join(output, `${stem}.ts`), module);
  }
  const catalogue = Object.fromEntries(devices.map(device => [device.name, device.description]));
  writeFileSync(join(output, "catalogue.ts"), `// Generated from device chapters; do not edit.\nexport const deviceModels = ${JSON.stringify(catalogue, null, 2)} as const;\n`);
}

if (import.meta.main) {
  try { generateDevices(fileURLToPath(new URL("../src/components/devices/", import.meta.url))); }
  catch (error) {
    if (!(error instanceof ChapterError)) throw error;
    console.error(error.message); process.exitCode = 1;
  }
}
