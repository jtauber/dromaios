import { literateBlocks, type LiterateLine } from "../literate.ts";
import type { MachineSource } from "./language/syntax.ts";

function code(line: LiterateLine) {
  return line.text.split("//", 1)[0]!.trim();
}

/** Each part consists of all the fences bearing its name, in reading order. */
function chapter(markdown: string, file: string) {
  const blocks = literateBlocks(markdown, "machine", line => {
    throw new SyntaxError(`${file}:${line}:1: Unclosed machine fence.`);
  });
  if (!blocks.length) throw new SyntaxError(`${file}:1:1: Expected at least one machine fence.`);
  return blocks.map(({ lines }) => {
    const header = lines[0] && /^part\s+([a-z][a-z0-9-]*)$/.exec(code(lines[0]));
    if (header && !lines.slice(1).some(code)) throw new SyntaxError(`${file}:${lines[0]!.line}:1: Empty part ${header[1]}.`);
    return { name: header?.[1], lines: header ? lines.slice(1) : lines };
  });
}

/** Blank prose and fence delimiters so diagnostics keep the Markdown line numbers. */
function source(markdown: string, body: readonly LiterateLine[]) {
  const lines = markdown.split(/\r\n|\r|\n/).map(() => "");
  for (const { text, line } of body) lines[line - 1] = text;
  return lines.join("\n");
}

export function machineChapterSource(markdown: string, file: string): string {
  return source(markdown, chapter(markdown, file).flatMap(block => block.lines));
}

/** Imports select named fences only. A sibling's own configuration is never followed. */
export function machineChapterSources(markdown: string, file: string, read?: (path: string) => string | undefined): MachineSource[] {
  const blocks = chapter(markdown, file);
  const imports: MachineSource[] = [];
  const seen = new Set<string>();
  const body: LiterateLine[] = [];
  const directory = file.slice(0, file.lastIndexOf("/") + 1);
  for (const block of blocks) {
    for (const row of block.lines) {
      const line = code(row);
      if (!line) continue;
      const use = /^use\s+([a-z][a-z0-9-]*)\s+from\s+([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(line);
      if (!use) { body.push(row); continue; }
      const fail = (message: string): never => { throw new SyntaxError(`${file}:${row.line}:1: ${message}\n${row.text}`); };
      if (body.length || block.name) fail("Use parts before local declarations and outside named parts.");
      const [, name, stem] = use;
      const path = directory + stem + ".md";
      const key = path + "#" + name;
      if (path === file || seen.has(key)) fail("A chapter can use a sibling part only once.");
      seen.add(key);
      const text = read?.(path) ?? fail(`Unknown machine chapter ${path}.`);
      const selected = chapter(text, path).filter(block => block.name === name).flatMap(block => block.lines);
      if (!selected.length) fail(`Unknown part ${name} in ${path}.`);
      imports.push({ filename: path, source: source(text, selected) });
    }
  }
  return [...imports, { filename: file, source: source(markdown, body) }];
}
