import { readFileSync } from "node:fs";
import { compileCpuChapter } from "../src/components/cpus/semantics/literate/compile.ts";
import { z80Catalogue } from "./z80-instruction-catalogue.ts";

const cpu = process.argv[2];
if (cpu !== "z80" && cpu !== "sm83" && cpu !== "8080") throw new Error("Expected 8080, z80 or sm83.");
const chapter = compileCpuChapter(readFileSync(`src/components/cpus/specifications/${cpu}.md`, "utf8"));
process.stdout.write(JSON.stringify(z80Catalogue(chapter)));
