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
    // The SM83 uses Z80 notation, but SP offsets are signed, LDH selects page FF,
    // and STOP fetches a padding byte with no printed operand.
    const sm83 = chapter.cpu === "sm83";
    let name = sm83 && definition.name.startsWith("LDH ") ? definition.name.replace("(n)", "(h)")
      : sm83 ? definition.name.replace("SP+e", "SP+d").replace("SP,e", "SP,d") : definition.name;
    // Intel's chapter spells immediate ALU operands "byte" and leaves the
    // address off jump/call names. The declared fetches determine its width.
    if (chapter.cpu === "8080") {
      name = name.replace(/ byte$/, " n");
      if (length === 3 && !name.includes("nn")) name += " nn";
    }
    // The indexed CB displacement precedes the final opcode and is already in the encoding.
    const operands = sm83 && name === "STOP" ? 1 : name.match(/[ndeh]/g)?.length ?? 0;
    if (!supported || length !== prefixBytes + 1 + operands || (captured && !name.includes("+d"))) {
      throw new Error(`Z80 operand notation disagrees with declared fetches for ${name}.`);
    }
    return [opcode, { name, length, controlFlow }];
  }));
  return { pages, instructions };
}
