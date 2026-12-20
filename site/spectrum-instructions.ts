import { readFileSync } from "node:fs";
import { compileCpuChapter } from "../src/components/cpus/semantics/literate/compile.ts";
import { z80Catalogue } from "./z80-instruction-catalogue.ts";

const chapter = compileCpuChapter(readFileSync("src/components/cpus/specifications/z80.md", "utf8"));
process.stdout.write(JSON.stringify(z80Catalogue(chapter)));
