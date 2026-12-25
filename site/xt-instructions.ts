import { readFileSync } from "node:fs";
import { compileCpuChapter } from "../src/components/cpus/semantics/literate/compile.ts";
import { parseMachine } from "../src/machines/machine-language.ts";
import { machineChapterSources } from "../src/machines/machine-chapter.ts";
import { instructionCatalogue8088 } from "./8088-instruction-catalogue.ts";
import { xtStorageRegions } from "./xt-storage-regions.ts";

const chapter = compileCpuChapter(readFileSync("src/components/cpus/specifications/8088.md", "utf8"));
const profile = process.argv[2] ?? "cga";
if (!["cga", "ega", "fixed", "ega-fixed"].includes(profile)) throw new Error("Unknown XT configuration.");
const suffix = profile === "cga" ? "" : "-" + profile;
const file = `src/machines/8088/pc-xt${suffix}.md`;
const machine = parseMachine(machineChapterSources(readFileSync(file, "utf8"), file, path => readFileSync(path, "utf8")), file);
if (!("connection" in machine)) throw new Error("Expected the composed XT board.");
const romImages = Object.fromEntries(machine.externalImages!.map(({ component, sha256 }) => {
  const socket = machine.components.find(part => part.name === component);
  if (socket?.kind !== "rom" || !sha256) throw new Error(`Expected a fixed XT ROM in ${component}.`);
  return [component, { size: socket.size, sha256 }];
}));
process.stdout.write(JSON.stringify({ cpu: instructionCatalogue8088(chapter), storage: xtStorageRegions(machine), romImages }));
