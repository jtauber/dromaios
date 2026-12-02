import { readFileSync } from "node:fs";
import { compileCpuChapter } from "../src/components/cpus/semantics/literate/compile.ts";
import type { MacOpcodeRun } from "./interactive/68000-disassembly.ts";

export function macOpcodeRuns(): MacOpcodeRun[] {
  const chapter = compileCpuChapter(readFileSync("src/components/cpus/specifications/68000.md", "utf8"));
  const names = Array<string | null>(65536).fill(null);
  for (const family of Object.values(chapter.families)) {
    for (const [word, definition] of family) names[word] = definition.name;
  }
  // Consecutive words often share a name while selecting different effective addresses.
  return names.flatMap((name, word) => name === names[word - 1] ? [] : [[word, name] as const]);
}

if (import.meta.main) process.stdout.write(JSON.stringify(macOpcodeRuns()));
