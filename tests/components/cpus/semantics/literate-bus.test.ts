import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Cpu6510 } from "../../../../src/components/cpus/generated/6510-cpu.js";
import { compileCpuChapter } from "../../../../src/components/cpus/semantics/literate/compile.js";
import { Ram } from "../../../../src/components/memory/ram.js";
import { generateChapterModule } from "../../../helpers/literate-model.js";

const read = (name: string) => readFileSync(`src/components/cpus/specifications/${name}.md`, "utf8");
const variant = read("6510"), base = read("6502");
const library = new Map([["6502", { file: "6502.md", markdown: base }]]);

test("variant declarations control the generated register addresses, reset values, inputs and core instructions", async () => {
  const changed = variant.replace("$0000 reset $00", "$0020 reset $05").replace("$0001 reset $00", "$0021 reset $04")
    .replace("pins $3F", "pins $0F");
  const sources = new Map([["6502", { file: "6502.md", markdown: base.replace("low = memory(u16($FFFC))", "low = memory(u16($FFFA))") }]]);
  const { Cpu6510: Model } = await generateChapterModule(changed, "6510", "6510.md", sources) as { Cpu6510: typeof Cpu6510 };
  const ram = new Ram(65536);
  ram.write(0xfffa, 0x80);
  [0xa5, 0x20, 0xa5, 0x21, 0xa5, 0].forEach((byte, i) => ram.write(0x80 + i, byte));
  const cpu = new Model(ram, { pc: 0, sp: 0, a: 0, x: 0, y: 0, port: 0, ddr: 0,
    flags: { n: false, v: false, d: false, i: false, z: false, c: false } });
  assert.equal(cpu.reset().after.pc, 0x80);
  assert.equal(cpu.stepTimed().after.a, 5);
  assert.equal(cpu.stepTimed().after.a, 14);
  assert.equal(cpu.stepTimed().after.a, 0);
});

test("bus declarations reject missing or recursive cores, invalid addresses, masks and stalls on writes", () => {
  const compile = (text: string) => compileCpuChapter(text, { library }, "6510.md");
  assert.throws(() => compileCpuChapter(variant), /Unknown CPU core/);
  assert.throws(() => compileCpuChapter(variant, { library: new Map([["6502", {
    file: "nested.md", markdown: variant.replace('cpu "6510"', 'cpu "6502"'),
  }]]) }), /independent core/);
  assert.throws(() => compile(variant.replace("at $0001", "at $0000")), /distinct addresses/);
  assert.throws(() => compile(variant.replace("at $0001", "at $10000")), /16-bit address/);
  assert.throws(() => compile(variant.replace("pins $3F", "pins 0")), /nonzero byte/);
  assert.throws(() => compile(variant.replace("stalls reads", "stalls writes")), /reads/);
  assert.throws(() => compileCpuChapter(base.replace("dummy read source stackAddress(u8(0))", "dummy read source popByte")), /Views/);
});
