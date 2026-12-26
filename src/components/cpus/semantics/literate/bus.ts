import { defineState, unsigned, type StateFields } from "../../state.ts";
import { chapterBody, type ChapterTokens } from "./document.ts";
import { chapterInterface } from "./interface.ts";
import type { CpuChapter } from "./compile.ts";
import type { BusProfile } from "../../clocked-bus.ts";

export interface ChapterSource { readonly file: string; readonly markdown: string }

/** A bus variant specialises an existing vector core. No file names or host code in the language. */
export function busVariant(header: ChapterTokens, declarations: ChapterTokens[][],
  compile: (base: string) => CpuChapter): CpuChapter {
  const base = header.quoted();
  header.end();
  let bus: BusProfile | undefined;
  let result: CpuChapter | undefined;
  for (const lines of declarations) {
    for (let index = 0; index < lines.length; index++) {
      const tokens = lines[index]!;
      const { body, end } = chapterBody(lines, index);
      index = end;
      if (tokens.take("bus")) {
        if (bus) tokens.fail("Duplicate bus declaration.");
        tokens.expect("{"); tokens.end();
        const [ready, direction, data, pins] = body;
        if (body.length !== 4 || !ready || !direction || !data || !pins) return tokens.fail("Expected ready, direction, data and pins.");
        ready.expect("ready"); ready.expect("stalls"); ready.expect("reads"); ready.end();
        function register(line: ChapterTokens, name: string) {
          line.expect(name); line.expect("at");
          const address = line.number();
          line.expect("reset"); const reset = line.number(); line.end();
          if (address > 0xffff || reset > 255) line.fail("Expected a 16-bit address and an 8-bit reset value.");
          return { address, reset };
        }
        const ddr = register(direction, "direction"), port = register(data, "data");
        if (ddr.address === port.address) data.fail("The port needs distinct addresses.");
        pins.expect("pins"); const mask = pins.number(); pins.end();
        if (!mask || mask > 255) pins.fail("Expected a nonzero byte mask.");
        bus = { direction: ddr.address, data: port.address, pins: mask, resetDirection: ddr.reset, resetData: port.reset };
      } else {
        tokens.expect("interface");
        if (!bus || result) return tokens.fail("Declare a bus followed by one public interface.");
        const core = compile(base);
        const execution = core.execution;
        if (!core.state || execution?.interrupt !== "vectors" || !execution.polling || !execution.prepare || execution.memoryBits !== 16 || execution.waiting) {
          return header.fail("A bus variant requires a sampled 16-bit vector core with interrupt preparation.");
        }
        const api = chapterInterface(tokens, body, core.state, new Map(Object.entries(core.views)), new Map(Object.entries(core.actions)));
        result = { ...core, interface: api, execution: { ...execution, bus } };
      }
    }
  }
  return result ?? header.fail("A bus variant needs a bus and public interface.");
}

export function portState(state: StateFields, tokens: ChapterTokens): StateFields {
  if (state.ddr || state.port) tokens.fail("The core already defines a processor port field.");
  return defineState({ ...state, ddr: unsigned(8), port: unsigned(8) });
}
