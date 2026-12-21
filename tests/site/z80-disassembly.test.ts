import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CpuZ80 } from "../../src/components/cpus/generated/z80-cpu.js";
import { compileCpuChapter } from "../../src/components/cpus/semantics/literate/compile.js";
import { z80Catalogue } from "../../site/z80-instruction-catalogue.js";
import { decodeZ80 } from "../../site/interactive/z80-disassembly.js";
import { initialState, IoRam } from "../components/cpus/z80/helpers.js";

const catalogue = z80Catalogue(compileCpuChapter(readFileSync("src/components/cpus/specifications/z80.md", "utf8")));
const decode = (bytes: readonly number[], start = 0x8000) =>
  decodeZ80(catalogue, start, address => bytes[(address - start) & 0xffff]);

test("all Z80 disassembly rows match the actual Z80 instruction fetches", () => {
  assert.equal(Object.keys(catalogue.instructions).length, 698 + 92);
  for (const [encoded, form] of Object.entries(catalogue.instructions)) {
    const opcode = Number(encoded);
    const bytes = opcode > 0xffff ? [opcode >>> 16, 0xcb, 0xfe, opcode & 255]
      : opcode > 255 ? [opcode >>> 8, opcode & 255, 0xfe, 0x45] : [opcode, 0xfe, 0x45];
    const ram = new IoRam(), state = initialState();
    bytes.forEach((value, i) => ram.write(state.pc + i, value));
    const cpu = new CpuZ80(ram, state, ram.ports);
    const row = decode(bytes, state.pc);
    const record = cpu.stepTimed();
    assert.equal(row.complete, true, form.name);
    assert.deepEqual(row.bytes, record.instruction!.bytes, form.name);
    // Data read watches skip exactly this leading run of encoding bytes.
    assert.deepEqual(record.accesses.slice(0, row.bytes.length), row.bytes.map((value, i) =>
      ({ kind: "read", address: state.pc + i, value })), form.name);
    assert.equal(/[nde]/.test(row.assembly), false, form.name);
  }
});

test("Z80 disassembly distinguishes operand order, control flow, missing bytes and wrapped targets", () => {
  assert.equal(decode([0xed, 0x78]).assembly, "IN A,(C)");
  assert.equal(decode([0x21, 0x78, 0x5c]).assembly, "LD HL,$5C78");
  assert.equal(decode([0xdd, 0xbc]).assembly, "CP IXH");
  assert.equal(decode([0xfd, 0x2d]).assembly, "DEC IYL");
  assert.equal(decode([0xdd, 0x7d]).assembly, "LD A,IXL");
  assert.equal(decode([0xfd, 0x26, 0x83]).assembly, "LD IYH,$83");
  assert.equal(decode([0xdd, 0x36, 0x03, 0x82]).assembly, "LD (IX+$03),$82");
  assert.equal(decode([0xfd, 0xcb, 0xfe, 0x46]).assembly, "BIT 0,(IY−$02)");
  assert.equal(decode([0x18, 0x02], 0xffff).assembly, "JR $0003");
  assert.equal(decode([0x10, 0xfc], 0).assembly, "DJNZ $FFFE");
  assert.equal(decode([0x10, 1]).controlFlow, "conditional");
  assert.equal(decode([0xed, 0xb0]).controlFlow, "conditional");
  assert.equal(decode([0xc3, 0, 0]).controlFlow, "unconditional");
  assert.equal(decode([0xc9]).controlFlow, "unconditional");
  assert.equal(decode([0xdd, 0xcb, 0x12, 0x00]).complete, false);
  assert.equal(decode([0xed, 0x00]).assembly, "Undocumented");
  for (const bytes of [[], [0xed], [0xdd, 0xcb, 0xff], [0x21, 1]]) {
    assert.equal(decode(bytes).assembly, "—");
    assert.equal(decode(bytes).complete, false);
  }
});
