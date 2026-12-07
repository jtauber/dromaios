import assert from "node:assert/strict";
import { test } from "node:test";
import { Cpu68000 } from "../../src/components/cpus/generated/68000-cpu.js";
import { create68000Mac128k } from "../../src/machines/generated/68000/mac-128k.js";
import { macOpcodeRuns } from "../../site/mac-instructions.js";
import { decode68000, expand68000Names } from "../../site/interactive/68000-disassembly.js";
import { macQueuedEvent, readMacStorage, macStopMatches, macWindowList, type MacLabStop } from "../../site/interactive/mac128k-inspection.js";

const names = expand68000Names(macOpcodeRuns());

test("every operation word advances the 68000 disassembly by the number of bytes the CPU fetched", () => {
  const pc = 0x1000;
  const state = { ...create68000Mac128k({ firmware: null }).cpu.snapshot(), pc, ssp: 0x9000 };
  for (let word = 0; word <= 0xffff; word++) {
    const read = (a: number) => a === pc ? word >> 8 : a === pc + 1 ? word & 255 : 0;
    const cpu = new Cpu68000({ size: 0x1000000, read, write() {} }, state, { resetDevices() {} });
    const row = decode68000(read, pc, names);
    assert.deepEqual(row.bytes, cpu.step().instruction!.bytes, word.toString(16) + ": " + row.assembly);
  }
});

test("68000 operand presentation follows EA, branch, mask, and displacement encoding", () => {
  function decode(...words: number[]) {
    const bytes = words.flatMap(word => [word >> 8, word & 255]);
    return decode68000(a => bytes[a - 0x400000], 0x400000, names);
  }
  assert.equal(decode(0xa02f).assembly, "LINE_A $A02F");
  assert.equal(decode(0x1038, 0x16d).assembly, "MOVE.B $016D.W,D0");
  assert.equal(decode(0x23fc, 0x0123, 0xabcd, 0x0040, 0xcafe).assembly, "MOVE.L #$0123ABCD,$0040CAFE.L");
  assert.equal(decode(0x48e7, 0xa040).assembly, "MOVEM.L D0/D2/A1,-(A7)");
  assert.equal(decode(0x48d1, 0x7cff).assembly, "MOVEM.L D0-D7/A2-A6,(A1)");
  assert.equal(decode(0x4cba, 0x0102, 0xfffc).assembly, "MOVEM.W -4(PC),D1/A0");
  assert.equal(decode(0x4eb0, 0x98fc).assembly, "JSR -4(A0,A1.L)");
  assert.equal(decode(0x6100, 0xfffa).assembly, "BSR.W $3FFFFC");
  assert.equal(decode(0x51c8, 0xfffc).assembly, "DBF D0,$3FFFFE");
  assert.equal(decode(0x80bc, 0x1234, 0x5678).assembly, "OR.L #$12345678,D0");
  assert.equal(decode(0x70ff).assembly, "MOVEQ #-1,D0");
  assert.equal(decode(0xb308).assembly, "CMPM.B (A0)+,(A1)+");
  assert.equal(decode(0xd308).assembly, "ADDX.B -(A0),-(A1)");
  assert.equal(decode(0x0188, 0xfffc).assembly, "MOVEP.W D0,-4(A0)");
  assert.equal(decode(0x4e72, 0x2700).assembly, "STOP #$2700");
  assert.equal(decode(0x23fc, 0x1234).complete, false);
});

test("Macintosh instruction inspection uses board storage without touching peripheral registers", () => {
  const board = create68000Mac128k({ firmware: null });
  board.ram.write(0, 0x4e);
  assert.equal(readMacStorage(board, 0), undefined);
  assert.equal(readMacStorage(board, 0x600000), 0x4e);
  board.via.write(3, 0x10); board.via.write(1, 0);
  assert.equal(readMacStorage(board, 0x1000000), 0x4e);
  assert.equal(readMacStorage(board, 0x600000), undefined);
  const before = board.snapshot();
  for (const a of [0x9ffff8, 0xdfe1ff, 0xefe1fe]) assert.equal(readMacStorage(board, a), undefined);
  assert.deepEqual(board.snapshot(), before);
  assert.equal(macQueuedEvent(board), undefined);
  board.ram.write(0x152, 8);
  board.ram.write(0x807, 1); board.ram.write(0x80f, 27);
  board.ram.write(0x811, 45); board.ram.write(0x812, 1); board.ram.write(0x813, 0xd7);
  assert.deepEqual(macQueuedEvent(board), { address: 0x800, kind: 1, message: 0, modifiers: 0, ticks: 27, x: 471, y: 45 });
});

test("a Finder stop requires mapped RAM, the current application and the complete instruction bytes", () => {
  const board = create68000Mac128k({ firmware: null });
  const stop: MacLabStop = { space: "ram", address: 0x65f0, application: "Finder", instruction: [0x67, 6], label: "Count the click", description: "" };
  board.ram.write(stop.address, 0x67); board.ram.write(stop.address + 1, 6);
  [6, 70, 105, 110, 100, 101, 114].forEach((byte, i) => board.ram.write(0x910 + i, byte));
  assert.equal(macStopMatches(board, stop), false, "ROM overlay");
  assert.equal(macWindowList(board), undefined);
  board.via.write(3, 0x10); board.via.write(1, 0);
  assert.equal(macStopMatches(board, stop), true);
  assert.equal(macWindowList(board), 0);
  assert.equal(macStopMatches(board, stop, { bytes: [0x67] }), false, "truncated captured instruction");
  board.ram.write(stop.address + 1, 8);
  assert.equal(macStopMatches(board, stop), false, "different displacement at the same PC");
  assert.equal(macStopMatches(board, stop, { bytes: [0x67, 6] }), true, "history uses the fetched bytes");
  board.ram.write(0x911, 88);
  assert.equal(macStopMatches(board, stop, { bytes: [0x67, 6] }), false, "another application");
});

test("the Finder event return checks the complete big-endian event kind in physical RAM", () => {
  const board = create68000Mac128k({ firmware: null });
  board.via.write(3, 0x10); board.via.write(1, 0);
  const stop: MacLabStop = { space: "ram", address: 0x6570, instruction: [0x1e, 0x1f],
    ramWord: { address: 0x19b66, value: 1 }, label: "Receive the close-box press", description: "" };
  const bytes = stop.instruction;
  assert.equal(macStopMatches(board, stop, { bytes }), false, "null event");
  board.ram.write(0x19b67, 1);
  assert.equal(macStopMatches(board, stop, { bytes }), true, "mouseDown");
  board.ram.write(0x19b66, 1);
  assert.equal(macStopMatches(board, stop, { bytes }), false, "the high byte also participates");
});

test("the MacPaint stop checks the address register at the instruction boundary, including in shared ROM", () => {
  const board = create68000Mac128k({ firmware: null });
  const stop: MacLabStop = { space: "rom", address: 0x406daa, instruction: [0x8d, 0x54], application: "MacPaint",
    pointer: { register: "a4", address: 0x1473e }, label: "Set the pencil bit", description: "" };
  const bytes = stop.instruction, cpu = { ...board.cpu.snapshot(), a4: 0xab01473e };
  board.ram.write(0x910, 8);
  Array.from("MacPaint").forEach((letter, i) => board.ram.write(0x911 + i, letter.charCodeAt(0)));
  assert.equal(macStopMatches(board, stop, { bytes, cpu }), false, "CurApName is hidden under the overlay");
  board.via.write(3, 0x10); board.via.write(1, 0);
  assert.equal(macStopMatches(board, stop, { bytes, cpu }), true, "the address bus ignores the high byte");
  assert.equal(macStopMatches(board, stop, { bytes, cpu: { ...cpu, a4: cpu.a4 + 52 } }), false, "another bitmap row");
  assert.equal(macStopMatches(board, stop, { bytes }), false, "forward disassembly has no register observation");
  board.ram.write(0x911, 0x58);
  assert.equal(macStopMatches(board, stop, { bytes, cpu }), false, "another application using the ROM routine");
});
