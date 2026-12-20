import type { compileCpuChapter } from "../src/components/cpus/semantics/literate/compile.ts";
import { opcodePageLayouts } from "../src/components/cpus/semantics/opcode-pages.ts";
import { instructionShape } from "./instruction-shape.ts";
import type { Z80Catalogue } from "./interactive/z80-disassembly.ts";

/** Derive prefix captures, control flow and lengths from the same chapter as execution. */
export function z80Catalogue(chapter: ReturnType<typeof compileCpuChapter>): Z80Catalogue {
  const layouts = opcodePageLayouts(chapter.pages);
  const pages = Object.fromEntries(layouts.map(page => {
    if (page.operands.length && page.operands.join() !== "displacement") {
      throw new Error("Unexpected Z80 prefix operand.");
    }
    return [page.key, page.operands.length];
  }));
  const instructions = Object.fromEntries(Object.values(chapter.families).flat().map(([opcode, definition]) => {
    const prefix = opcode >>> 8, prefixBytes = prefix > 255 ? 2 : prefix ? 1 : 0;
    const captured = pages[prefix] ?? 0;
    const { length, controlFlow, supported } = instructionShape(definition.steps, prefixBytes + captured + 1, "none");
    const name = definition.name;
    // The indexed CB displacement precedes the final opcode and is already in the encoding.
    const operands = name.match(/[nde]/g)?.length ?? 0;
    if (!supported || length !== prefixBytes + 1 + operands || (captured && !name.includes("+d"))) {
      throw new Error(`Z80 operand notation disagrees with declared fetches for ${name}.`);
    }
    return [opcode, { name, length, controlFlow }];
  }));
  return { pages, instructions };
}
