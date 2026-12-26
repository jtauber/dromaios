import { compileCpuChapters } from "../scripts/compile-cpu-chapters.ts";

// Use the compiler's validated state schemas, including inherited bus profiles.
const chapters = compileCpuChapters().chapters.map(({ name, chapter }) => {
  if (!chapter.state || !chapter.execution) throw new Error(`${name}.md: Expected a complete CPU chapter.`);
  return { slug: name, state: chapter.state, memoryBits: chapter.execution.memoryBits };
});
process.stdout.write(JSON.stringify(chapters));
