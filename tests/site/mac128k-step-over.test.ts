import assert from "node:assert/strict";
import { test } from "node:test";
import { finderToolbox as catalogue } from "./mac128k-toolbox-fixture.js";
import { stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import { create68000Mac128k } from "../../src/machines/generated/68000/mac-128k.js";
import { createInstructionDebugger } from "../../site/interactive/instruction-debugger.js";
import { macStorage } from "../../site/interactive/mac128k-inspection.js";
import { stepOverMac128k } from "../../site/interactive/mac128k-step-over.js";
import { MacCallStack, macCallLabel } from "../../site/interactive/mac128k-call-stack.js";
import { inspectMacTrapArguments, inspectMacTrapReturn, macTrapBreakpoint, macTrapCatalogue } from "../../site/interactive/mac128k-toolbox.js";

function machine(ssp = 0x1000, a5 = 0) {
  const initial = create68000Mac128k({ firmware: null }).snapshot();
  const board = create68000Mac128k({ firmware: null }, { ...initial,
    cpu: { ...initial.cpu, pc: 0x200, ssp, a5, interruptMask: 0 } });
  board.via.write(1, 0); board.via.write(3, 0x10); // RAM at zero.
  const debug = createInstructionDebugger(20);
  const calls = new MacCallStack();
  function step() {
    const overlay = board.via.overlay(), record = stepMac128k(board);
    calls.observe(board, record, overlay); debug.observeBoundary();
    return record;
  }
  function words(address: number, ...values: number[]) {
    for (const word of values) { board.ram.write(address++, (word >>> 8) & 0xff); board.ram.write(address++, word & 0xff); }
  }
  function over() {
    let record: ReturnType<typeof stepMac128k>;
    const visited: number[] = [];
    stepOverMac128k(board, debug, () => record);
    while (!debug.beforeStep(macStorage(board.cpu.snapshot().pc, board.via.overlay()))) {
      record = step(); visited.push(record.before.pc);
      if (record.outcome === "accepted") board.via.write(13, 2); // Acknowledge the test's single blank.
    }
    return { visited, pc: board.cpu.snapshot().pc, stop: debug.stop!.kind };
  }
  return { board, debug, words, over, calls, step };
}

test("Step over uses the fetched length of BSR and JSR and passes nested visits to the return PC", () => {
  for (const call of [[0x611e], [0x6100, 0x001e], [0x4eb8, 0x0220], [0x4eb9, 0, 0x0220]]) {
    const lab = machine(), next = 0x200 + call.length * 2;
    lab.words(0x200, ...call, 0x4e75); // Caller continuation doubles as the inner RTS.
    lab.words(0x220, 0x4eb9, 0, next, 0x4e75);
    assert.deepEqual(lab.over(), { visited: [0x200, 0x220, next, 0x226], pc: next, stop: "over" });
  }
});

test("an inline Toolbox routine can consume its argument and jump back to the caller", () => {
  const lab = machine();
  lab.words(0x200, 0xa9c8);
  lab.words(0x28, 0, 0x300);
  lab.words(0x300, 0x508f, 0x4ef8, 0x0202); // ADDQ.L #8,A7 skips frame and argument, JMP $202.
  assert.deepEqual(lab.over(), { visited: [0x200, 0x300, 0x302], pc: 0x202, stop: "over" });
  assert.equal(lab.board.cpu.snapshot().a7, 0x1002);
});

test("OS calls return inline with the original stack, even for asynchronous I/O", () => {
  for (const word of [0xa002, 0xa402, 0xa123]) {
    const lab = machine();
    lab.words(0x200, word);
    lab.words(0x1000, 0, 0x1234); // Would be the return PC for auto-pop glue.
    lab.words(0x28, 0, 0x300);
    lab.words(0x300, 0x5c8f, 0x4ef8, 0x0202); // Drop only the exception frame, JMP $202.
    assert.deepEqual(lab.over(), { visited: [0x200, 0x300, 0x302], pc: 0x202, stop: "over" });
    assert.equal(lab.calls.returnedTrap?.trapOpcode, word);
    const stop = macTrapBreakpoint(0xa002, catalogue.labels, () => lab.board);
    assert.equal(stop(macStorage(0x200, false)), word === 0xa002 ? "_Read $A002" : undefined);
  }
});

test("a restored OS frame follows the original A0, including a partial read at EOF", () => {
  const { board, words, calls, debug, step } = machine();
  words(0x200, 0x207c, 0xab02, 0x1200, 0xa002); // MOVEA.L #$AB021200,A0 then _Read.
  words(0x28, 0, 0x300);
  words(0x300, 0x207c, 0, 0x3000, 0x70d9, 0x5c8f, 0x4ef8, 0x0208); // Reuse A0, return -39 in D0.
  words(0x1220, 0, 0x2101, 0, 20, 0, 5, 1, 0, 5);
  step(); step(); step();
  const saved = calls.snapshot()[0]!;
  assert.equal(saved.parameterBlock, 0x21200);
  assert.equal(board.cpu.snapshot().a0, 0x3000);
  assert.throws(() => new MacCallStack([{ ...saved, parameterBlock: 0x1000000 }]), /parameter block/);
  assert.throws(() => new MacCallStack([{ ...saved, trapOpcode: 0xa970 }]), /parameter block/);
  assert.throws(() => new MacCallStack([{ ...saved, outputPointer: 0x1000 }]), /output pointer/);
  const restored = new MacCallStack([saved]);
  restored.stepOut(board, debug, restored.frames[0]!, catalogue.labels);
  words(0x1210, -39);
  while (!debug.beforeStep(macStorage(board.cpu.snapshot().pc, false))) {
    restored.observe(board, stepMac128k(board), false, catalogue);
    debug.observeBoundary();
  }
  assert.equal(debug.stop?.kind, "out");
  assert.equal(board.cpu.snapshot().pc, 0x208);
  const result = () => inspectMacTrapReturn(board, restored.returnedTrap!, 0x1000, catalogue);
  assert.deepEqual(result().map(r => r.value), ["-39", "$021200", "-39", "5 bytes", "5 ($00000005)", "$002101"]);
  for (const status of [1, -43]) {
    words(0x1210, status);
    assert.deepEqual(result().map(r => r.name), ["_Read D0.w", "A0", "ioResult"]);
  }
});

test("Trap History preserves a pending driver request after the block is reused", () => {
  const { board, words, calls } = machine();
  const step = () => calls.observe(board, stepMac128k(board), false, catalogue);
  words(0x200, 0x207c, 0, 0x1200, 0xa402);
  words(0x28, 0, 0x300);
  words(0x300, 0x5c8f, 0x4ef8, 0x0208);
  words(0x1218, -5);
  words(0x1220, 0, 0x2100, 0, 512, 0, 20, 1, 3, 0x8400);
  step(); step();
  words(0x1210, 1);
  step(); step();
  words(0x1210, 0);
  words(0x1218, 2);
  words(0x1228, 0, 512);
  const [entry] = calls.history.matching("files", true);
  assert.deepEqual(entry?.arguments.map(r => r.value),
    ["$001200", "-5 (driver)", "$002100", "512 bytes", "1 (from start)", "230400 ($00038400)", "0", "NIL"]);
  assert.deepEqual(entry?.result.map(r => r.value), ["0 (noErr)", "$001200", "1 (in progress)"]);
  assert.equal(calls.history.matching(0xa402)[0], entry);
  assert.deepEqual(calls.history.matching(0xa002), []);
});

test("File Manager names use Pascal strings and only link complete RAM objects", () => {
  const { board, words } = machine();
  const open = (address: number) => inspectMacTrapArguments(board, 0xa000, 0x1000, catalogue, address);
  words(0x1212, 0xab02, 0x2001, -1);
  words(0x2000, 0xff03, 0x438e, 0x41ff);
  assert.deepEqual(open(0x1200), [
    { name: "A0", value: "$001200", target: 0x1200 },
    { name: "ioNamePtr", value: "“CéA”", slot: 0x1212, target: 0x2001 },
    { name: "ioVRefNum", value: "-1", slot: 0x1216 },
  ]);
  words(0x1212, 0x009f, 0xfff8);
  const before = board.snapshot();
  assert.equal(open(0x1200)[1]?.target, undefined);
  for (const pointer of [0, 0x1201, 0x1fffe, 0x9ffff8]) {
    assert.equal(open(pointer).length, 1);
    assert.equal(open(pointer)[0]?.target, undefined);
  }
  assert.deepEqual(board.snapshot(), before);
});

test("Toolbox arguments skip the auto-pop return PC and link only inspectable RAM", () => {
  const { board, words } = machine();
  words(0x1000, 0x0000, 0x6570, 0xab02, 0x2000, 0x0002);
  const expected = [{ name: "eventMask", value: "$0002", slot: 0x1008 },
    { name: "theEvent", value: "EventRecord $022000", slot: 0x1004, target: 0x2000 }];
  assert.deepEqual(inspectMacTrapArguments(board, 0xad70, 0x1000, catalogue), expected);
  assert.deepEqual(inspectMacTrapArguments(board, 0xa970, 0x21004, catalogue), expected);
  assert.deepEqual(inspectMacTrapArguments(board, 0xa971, 0x1004, catalogue), []);
  words(0x1004, 0, 0);
  assert.deepEqual(inspectMacTrapArguments(board, 0xad70, 0x1000, catalogue)[1],
    { name: "theEvent", value: "NIL", slot: 0x1004 });
  words(0x1004, 0x009f, 0xfff8); // SCC control port.
  const before = board.snapshot();
  assert.equal(inspectMacTrapArguments(board, 0xad70, 0x1000, catalogue)[1]?.target, undefined);
  assert.deepEqual(inspectMacTrapArguments(board, 0xa970, 0x9ffff8, catalogue), [
    { name: "eventMask", value: "unavailable" }, { name: "theEvent", value: "unavailable" },
  ]);
  assert.deepEqual(board.snapshot(), before);
});

test("QuickDraw reads a Pascal string or a counted slice, including odd addresses and auto-pop glue", () => {
  const { board, words } = machine();
  words(0x1000, 0, 0x1234, 3, 1, 0xab02, 0x2001);
  words(0x2000, 0xff03, 0x438e, 0x14ff); // Pascal length 3, C, Mac Roman é and a control byte.
  const pascal = inspectMacTrapArguments(board, 0xa884, 0x1008, catalogue);
  const range = inspectMacTrapArguments(board, 0xac85, 0x1000, catalogue);
  assert.equal(pascal[0]?.target, 0x2001);
  assert.deepEqual(pascal[1], { name: "text", value: "“Cé⟨$14⟩”", slot: 0x2002 });
  assert.deepEqual(range[3], pascal[1]);
  assert.deepEqual(range.slice(0, 3).map(r => r.slot), [0x1008, 0x1006, 0x1004]);
  assert.equal(range[4]?.value, "unavailable", "no drawing port");
  words(0x1004, 0, 2);
  assert.equal(inspectMacTrapArguments(board, 0xa885, 0x1004, catalogue)[3]?.value, "“”");
  words(0x1004, 256, 2);
  for (let i = 0; i < 256; i++) board.ram.write(0x2003 + i, 0x41);
  const long = inspectMacTrapArguments(board, 0xa885, 0x1004, catalogue)[3]!;
  assert.equal(long.slot, 0x2003);
  assert.equal(long.value, "“" + "A".repeat(255) + "”…");
  for (const [pointer, first, count] of [[0, 0, 1], [0x9ffff8, 0, 1], [0x1fffe, 1, 2], [0x2000, -1, 3], [0x2000, 1, -3]] as const) {
    words(0x1004, count, first, pointer >>> 16, pointer);
    const before = board.snapshot();
    assert.deepEqual(inspectMacTrapArguments(board, 0xa885, 0x1004, catalogue)[3], { name: "text", value: "unavailable" });
    assert.deepEqual(board.snapshot(), before);
  }
});

function installGeneva(words: ReturnType<typeof machine>["words"]) {
  words(0xad8, 0x0653, 0x7973, 0x7465, 0x6d00); // SysResName = System
  words(0xa54, 0, 0x4ff8, 2); // SysMapHndl, SysMap
  words(0x4ff8, 0x2000, 0x5000);
  words(0x5000 + 12, 0, 70, 0, 0, 2, 0, 28, 62);
  words(0x5000 + 28, 0, 0x464f, 0x4e54, 1, 10); // FONT, two references
  words(0x5000 + 38, 384, 0);
  words(0x5000 + 50, 393, 0xffff);
  words(0x5000 + 62, 0x0647, 0x656e, 0x6576, 0x6100); // Geneva
}

test("QuickDraw resolves the application font, Mac Roman bytes and style bits without assuming an exact size exists", () => {
  const { board, words } = machine(0x1000, 0x2000);
  installGeneva(words);
  words(0x2000, 0, 0x2004, 0, 0x3000);
  words(0x984, 3); // ApFontID
  words(0x3044, 1, 0x05ff, 1, 9); // bold + underline, nonzero padding
  words(0x1000, 0, 0x4000);
  words(0x4000, 0x038e, 0x1420);
  const read = () => inspectMacTrapArguments(board, 0xa884, 0x1000, catalogue);
  const before = board.snapshot(), args = read();
  assert.deepEqual(board.snapshot(), before);
  assert.deepEqual(args.slice(-3), [
    { name: "font", slot: 0x3044, value: "Geneva (application)" },
    { name: "size", slot: 0x304a, value: "9 pt" },
    { name: "style", slot: 0x3046, value: "bold + underline" },
  ]);
  assert.equal(args[1]?.value, "“é⟨$14⟩ ”");
  assert.deepEqual(args[1]?.glyphs, { file: "System", id: 393, bytes: Uint8Array.of(0x8e, 0x14, 32), truncated: false });
  words(0x304a, 0);
  assert.equal(read().at(-2)?.value, "12 pt (default)");
  assert.equal(read()[1]?.glyphs, undefined, "do not substitute an available bitmap at another size");
  words(0x304a, 9);
  words(0x5000 + 26, 0xffff); // Malformed name list
  assert.equal(read()[1]?.glyphs, undefined);
  assert.equal(read()[1]?.value, "“é⟨$14⟩ ”");
  words(0xa54, 0x009f, 0xfff8); // SCC control port
  assert.equal(read()[1]?.glyphs, undefined);
  words(0x2004, 1, 0xffc0); // The pen fits but the text settings cross the RAM boundary.
  assert.deepEqual(read().at(-1), { name: "font", value: "unavailable" });
});

test("QuickDraw measures text in a signed result slot, including through auto-pop glue", () => {
  for (const [opcode, name, args] of [
    [0xa88c, "_StringWidth", [0, 0x4000]],
    [0xac86, "_TextWidth", [0, 0x202, 4, 1, 0, 0x4000]],
  ] as const) {
    const { board, words, calls } = machine(0x1000, 0x2000);
    installGeneva(words);
    words(0x2000, 0, 0x2004, 0, 0x3000);
    words(0x3044, 3, 0, 1, 9);
    words(0x4000, 0x0446, 0x696c, 0x6500);
    words(0x1000, ...args, -2);
    words(0x200, opcode, 0x4e71);
    words(0x28, 0, 0x300);
    calls.observe(board, stepMac128k(board), false, catalogue);
    const entry = calls.history.matching()[0]!, slot = 0x1000 + args.length * 2;
    assert.deepEqual(entry.arguments.slice(-4).map(r => r.value), ["“File”", "Geneva", "9 pt", "plain"]);
    assert.equal(entry.arguments.at(-4)?.glyphs?.id, 393);
    const call = new MacCallStack(calls.snapshot()).frames[0]!.call;
    assert.deepEqual(inspectMacTrapReturn(board, call, slot - 2, catalogue), []);
    assert.deepEqual(inspectMacTrapReturn(board, call, slot, catalogue), [
      { name: `${name} result`, value: "-2 px", slot },
    ]);
  }
});

test("DrawText history keeps the text, font, style and both pen positions across buffer and port reuse", () => {
  const { board, words, calls } = machine(0x1000, 0x2000);
  const step = () => calls.observe(board, stepMac128k(board), false, catalogue);
  words(0x904, 0xffff, 0xffff); // Startup has a live A5 before it has a saved application A5.
  words(0x2000, 0, 0x2004, 0, 0x3000);
  words(0x3030, -3, 42);
  installGeneva(words);
  words(0x3044, 3, 0x0100, 1, 9);
  words(0x200, 0xa885, 0x4e71);
  words(0x28, 0, 0x300);
  words(0x300, 0x508f, 0x5c8f, 0x4ef8, 0x0202); // Drop exception frame and eight argument bytes.
  words(0x1000, 4, 1, 0, 0x4000);
  words(0x4000, 0x0446, 0x696c, 0x6500);
  step();
  const saved = new MacCallStack(calls.snapshot());
  words(0x1000, 0, 0, 0, 0);
  words(0x4000, 0, 0, 0);
  words(0x3030, -3, 65);
  words(0x3044, 0, 0, 1, 0);
  words(0xa54, 0, 0);
  step(); step(); step();
  const entry = calls.history.matching(0xa885)[0]!;
  assert.equal(entry.frame.status, "returned");
  assert.deepEqual(entry.arguments.slice(3), [
    { name: "text", value: "“File”", slot: 0x4001, glyphs: {
      file: "System", id: 393, bytes: Uint8Array.of(0x46, 0x69, 0x6c, 0x65), truncated: false,
    } },
    { name: "pnLoc before", value: "(42,-3)", slot: 0x3030 },
    { name: "font", value: "Geneva", slot: 0x3044 },
    { name: "size", value: "9 pt", slot: 0x304a },
    { name: "style", value: "bold", slot: 0x3046 },
  ]);
  assert.deepEqual(entry.result, [{ name: "pnLoc after", value: "(65,-3)", slot: 0x3030 }]);
  const call = saved.frames[0]!.call;
  assert.deepEqual(inspectMacTrapReturn(board, call, 0x1008, catalogue), entry.result);
  assert.deepEqual(inspectMacTrapReturn(board, call, 0x1004, catalogue), []);
  words(0x3030, 0, 0);
  assert.equal(entry.result[0]?.value, "(65,-3)");
});

test("a restored Toolbox frame keeps its output pointer when the ROM reuses the arguments", () => {
  const { board, words, calls } = machine();
  words(0x200, 0xa970, 0x4e71);
  words(0x28, 0, 0x300);
  words(0x300, 0x508f, 0x588f, 0x4ef8, 0x0202); // Drop exception frame and six argument bytes.
  words(0x1000, 0xab02, 0x2000, 0xffff, 0x00ff); // Tagged pointer, nonzero padding after false.
  words(0x2000, 0, 0, 0, 0, 0, 12, 34, 0);
  calls.observe(board, stepMac128k(board), false, catalogue);
  words(0x1000, 0, 0);
  const saved = calls.snapshot(), restored = new MacCallStack(saved);
  assert.throws(() => new MacCallStack([{ ...saved[0]!, outputPointer: 0x1000000 }]), /output pointer/);
  const step = () => restored.observe(board, stepMac128k(board), false, catalogue);
  step(); step(); step();
  const call = restored.returnedTrap!, sp = board.cpu.snapshot().a7;
  assert.equal(sp, 0x1006);
  assert.deepEqual(inspectMacTrapReturn(board, call, sp, catalogue), [
    { name: "_GetNextEvent result", value: "false ($00)", slot: sp },
    { name: "theEvent", value: "nullEvent (34,12)", slot: 0x2000 },
  ]);
  assert.deepEqual(inspectMacTrapReturn(board, call, sp + 2, catalogue), []);
  const before = board.snapshot();
  for (const outputPointer of [undefined, 0x2001, 0x1fffe, 0x9ffff8]) {
    assert.deepEqual(inspectMacTrapReturn(board, { ...call, outputPointer }, sp, catalogue)[1],
      { name: "theEvent", value: "unavailable" });
  }
  assert.deepEqual(board.snapshot(), before);
  step();
  assert.equal(restored.returnedTrap, undefined);
});

test("Toolbox History keeps both forms of an event call after the stack and EventRecord are reused", () => {
  const { board, words, calls } = machine();
  const step = () => calls.observe(board, stepMac128k(board), false, catalogue);
  words(0x200, 0xa970, 0xad70, 0x4e71);
  words(0x28, 0, 0x300);
  words(0x300, 0x508f, 0x588f, 0x4ef8, 0x0202); // Drop exception frame and six argument bytes.
  words(0x1000, 0, 0x2000, 0xffff, 0x00ff);
  words(0x2000, 0, 0, 0, 0, 0, 12, 34, 0);
  step();
  assert.equal(calls.history.matching()[0]?.frame.status, "active");
  words(0x1000, 0, 0, 0); // Dispatcher scratch space.
  step(); step(); step();
  words(0x300, 0x508f, 0x508f, 0x4ef8, 0x0204); // Also remove the auto-pop return PC.
  words(0x1006, 0, 0x204, 0, 0x2000, 2, 0x0133);
  words(0x2000, 1, 0, 0, 0, 0, 45, 471, 0);
  step(); step(); step(); step();
  words(0x1006, 0, 0, 0, 0, 0, 0);
  words(0x2000, 0, 0, 0, 0, 0, 0, 0, 0);
  const history = calls.history;
  assert.deepEqual(history.matching(0xa970).map(entry => [
    entry.frame.status, entry.frame.call.trapOpcode, entry.callerRam, entry.arguments[0]?.value,
    entry.result[0]?.value, entry.result[1]?.value, entry.result[1]?.slot,
  ]), [
    ["returned", 0xa970, 0x200, "$FFFF", "false ($00)", "nullEvent (34,12)", 0x2000],
    ["returned", 0xad70, 0x202, "$0002", "true ($01)", "mouseDown (471,45)", 0x2000],
  ]);
  assert.deepEqual(history.matching("all", true), history.matching().slice(1));
  assert.deepEqual(history.matching("windows"), []);
  assert.deepEqual(history.matching(0xa91e), []);
});

test("Toolbox History is bounded and never reconstructs entry arguments on restore or after Clear", () => {
  const { board, words, calls } = machine();
  words(0x200, 0xa91e);
  words(0x28, 0, 0x300);
  words(0x300, 0x508f, 0x5c8f, 0x4ef8, 0x0202);
  const enter = stepMac128k(board);
  const leave = [stepMac128k(board), stepMac128k(board), stepMac128k(board)];
  calls.observe(board, enter, false, catalogue);
  const restored = new MacCallStack(calls.snapshot());
  calls.history.clear();
  for (const stack of [calls, restored]) {
    for (const record of leave) stack.observe(board, record, false, catalogue);
    assert.equal(stack.returnedTrap?.trapOpcode, 0xa91e);
    assert.deepEqual(stack.history.matching(), []);
  }
  for (let x = 0; x <= 2048; x++) {
    words(0x1000, 0, x);
    calls.observe(board, enter, false, catalogue);
    for (const record of leave) calls.observe(board, record, false, catalogue);
  }
  const entries = calls.history.matching("windows", true);
  assert.equal(entries.length, 2048);
  assert.equal(entries[0]?.arguments[1]?.value, "(1,0)");
  assert.equal(entries.at(-1)?.arguments[1]?.value, "(2048,0)");
  assert.equal(entries.at(-1)?.result[0]?.value, "false ($00)");
});

test("FindWindow reads a signed Point and distinguishes a NIL window from an unavailable output", () => {
  const { board, words } = machine();
  words(0x1000, 0, 0x2000, 0xfffe, 0xffff, 0);
  assert.deepEqual(inspectMacTrapArguments(board, 0xad2c, 0xffc, catalogue), [
    { name: "thePoint", value: "(-1,-2)", slot: 0x1004 },
    { name: "theWindow", value: "WindowPtr slot $002000", slot: 0x1000, target: 0x2000 },
  ]);
  const call = { name: "Toolbox", trapOpcode: 0xad2c, stack: 0x1000, outputPointer: 0x2000, caller: 0x200,
    entry: 0x300, space: "ram", returnPc: 0x220, interrupt: false, supervisor: true };
  assert.deepEqual(inspectMacTrapReturn(board, call, 0x1008, catalogue), [
    { name: "_FindWindow result", value: "0", slot: 0x1008 },
    { name: "theWindow", value: "NIL", slot: 0x2000 },
  ]);
  words(0x2000, 0x009f, 0xfff8);
  assert.equal(inspectMacTrapReturn(board, call, 0x1008, catalogue)[1]?.target, undefined);
});

test("Window Manager arguments use signed coordinates, ignore Boolean padding and check the whole Rect", () => {
  const { board, words } = machine();
  words(0x1000, 0x00ff, 0xffff, 0x8000, 0, 0x2000);
  assert.deepEqual(inspectMacTrapArguments(board, 0xa91b, 0x1000, catalogue), [
    { name: "theWindow", slot: 0x1006, value: "WindowPtr $002000", target: 0x2000 },
    { name: "hGlobal", slot: 0x1004, value: "-32768" },
    { name: "vGlobal", slot: 0x1002, value: "-1" },
    { name: "front", slot: 0x1000, value: "false ($00)" },
  ]);
  words(0x9d6, 0, 0x2000); // The same pointer now names a hidden window in WindowList.
  const close = () => inspectMacTrapArguments(board, 0xa92d, 0x1006, catalogue)[0];
  assert.equal(close()?.windowTitle, "Untitled (hidden)");
  words(0x9d6, 0, 0);
  assert.equal(close()?.windowTitle, undefined);
  assert.equal(close()?.target, 0x2000);

  words(0x1000, 0xab02, 0x2000, 0xfffe, 0xffff, 0, 0);
  words(0x2000, 0xfffc, 0xfffd, 342, 512);
  const drag = () => inspectMacTrapArguments(board, 0xad25, 0xffc, catalogue);
  assert.deepEqual(drag(), [
    { name: "theWindow", slot: 0x1008, value: "NIL" },
    { name: "startPt", slot: 0x1004, value: "(-1,-2)" },
    { name: "boundsRect", slot: 0x1000, value: "Rect $022000 (-4,-3,342,512)", target: 0x2000 },
  ]);
  for (const address of [0x2001, 0x1fffa, 0x9ffff8]) {
    words(0x1000, address >>> 16, address & 0xffff);
    words(0x1008, address >>> 16, address & 0xffff);
    const before = board.snapshot(), [window, , bounds] = drag();
    assert.equal(window?.target, undefined);
    assert.equal(window?.windowTitle, undefined);
    assert.equal(bounds?.target, undefined);
    assert.match(bounds!.value, /unavailable/);
    assert.deepEqual(board.snapshot(), before);
  }
});

test("GetResource remembers a signed ID and four type bytes across dispatch and a checkpoint", () => {
  const { board, words, calls } = machine();
  words(0x200, 0xada0); // Auto-pop form, with a JSR return PC above the arguments.
  words(0x28, 0, 0x300);
  words(0x300, 0x508f, 0x508f, 0x4ef8, 0x0220); // Drop exception frame, return PC and arguments.
  words(0x1000, 0, 0x220, 0xff85, 0x5445, 0x5354, 0, 0x2000);
  assert.deepEqual(inspectMacTrapArguments(board, 0xada0, 0x1000, catalogue), [
    { name: "theType", value: "'TEST'", slot: 0x1006 }, { name: "theID", value: "-123", slot: 0x1004 },
  ]);
  calls.observe(board, stepMac128k(board), false, catalogue);
  words(0x1006, 0, 0x220); // As on the original ROM, the return address replaces the type.
  const saved = calls.snapshot(), restored = new MacCallStack(saved);
  for (const resource of [{ type: "BAD", id: 0 }, { type: "TEST", id: 32768 }]) {
    assert.throws(() => new MacCallStack([{ ...saved[0]!, resource }]), /resource key/);
  }
  for (let i = 0; i < 3; i++) restored.observe(board, stepMac128k(board), false, catalogue);
  const sp = board.cpu.snapshot().a7, call = restored.returnedTrap!;
  const read = () => inspectMacTrapReturn(board, call, sp, catalogue);
  words(0x2000, 0xa000, 0x3000);
  assert.deepEqual(read(), [
    { name: "_GetResource('TEST', -123)", slot: 0x100a, value: "Handle $002000", target: 0x2000 },
    { name: "master pointer", value: "$A0003000" },
    { name: "data", value: "$003000", target: 0x3000, resource: { type: "TEST", id: -123 } },
  ]);
  words(0x2000, 0x8000, 0);
  assert.deepEqual(read()[2], { name: "data", value: "not resident" });
  words(0x2000, 0x009f, 0xfff8); // SCC control port.
  assert.equal(read()[2]?.target, undefined);
  assert.equal(read()[2]?.resource, undefined);
  for (const handle of [0x2001, 0x1fffe, 0x9ffff8]) {
    words(sp, handle >>> 16, handle & 0xffff);
    const before = board.snapshot();
    assert.equal(read()[0]?.target, undefined);
    assert.equal(read()[1]?.value, "unavailable");
    assert.deepEqual(board.snapshot(), before);
  }
  words(sp, 0, 0);
  assert.deepEqual(read(), [{ name: "_GetResource('TEST', -123)", slot: sp, value: "NIL" }]);
});

test("a Toolbox stop ignores operand bytes and Run crosses the hit to catch the other form", () => {
  const { board, words, debug, step } = machine();
  words(0x200, 0x303c, 0xa9c8, 0xa9c8, 0xadc8); // MOVE.W #$A9C8,D0, inline call, auto-pop call.
  words(0x28, 0, 0x300);
  words(0x300, 0x5c8f, 0x4ef8, 0x0206); // Discard the Line-A frame and jump to the second call.
  const labels = macTrapCatalogue([{ opcode: 0xa9c8, name: "_SysBeep" }]).labels;
  const breakpoint = macTrapBreakpoint(0xa9c8, labels, () => board);
  const location = () => macStorage(board.cpu.snapshot().pc, board.via.overlay());
  for (const [pc, label, steps] of [[0x204, "_SysBeep $A9C8", 1], [0x206, "_SysBeep $ADC8 (auto-pop)", 3]] as const) {
    debug.run(location());
    for (let i = 0; i < steps; i++) {
      assert.equal(debug.beforeStep(location, breakpoint), false);
      step();
    }
    assert.ok(debug.beforeStep(location, breakpoint));
    assert.deepEqual(debug.stop, { kind: "breakpoint", location: { space: "ram", address: pc }, detail: label });
  }
  words(0x220, 0xa970, 0xa1c8); // A different Toolbox routine and a non-Toolbox Line-A word.
  for (const pc of [0x205, 0x220, 0x222, 0x900000]) assert.equal(breakpoint(macStorage(pc, false)), undefined);
});

test("an auto-pop Toolbox trap follows the glue caller's full PC across a RAM mirror", () => {
  const lab = machine(0x1fffe);
  lab.words(0x200, 0xadc8); // Auto-pop form of _SysBeep.
  lab.words(0x28, 0, 0x300); // Line-A vector.
  lab.words(0x300, 0x5c8f, 0x4e75); // Discard the six-byte exception frame, RTS to glue caller.
  lab.words(0x1fffe, 0xab00); lab.words(0, 0x456);
  assert.deepEqual(lab.over(), { visited: [0x200, 0x300, 0x302], pc: 0xab000456, stop: "over" });
});

test("an interrupt before BSR runs through RTE and the selected call, and a branch takes just one step", () => {
  const lab = machine();
  lab.words(0x200, 0x611e, 0x602c); // BSR $220, BRA $230.
  lab.words(0x220, 0x4e75);
  lab.words(0x64, 0, 0x300); lab.words(0x300, 0x4e73); // VBL handler: RTE.
  lab.board.via.write(14, 0x82); lab.board.via.verticalBlank();
  assert.deepEqual(lab.over(), { visited: [0x200, 0x300, 0x200, 0x220], pc: 0x202, stop: "over" });
  assert.deepEqual(lab.over(), { visited: [0x202], pc: 0x230, stop: "over" });
});

test("a breakpoint inside a call interrupts Step over", () => {
  const lab = machine();
  lab.words(0x200, 0x611e);
  lab.debug.setBreakpoints([{ address: 0x220, space: "ram", enabled: true }]);
  assert.deepEqual(lab.over(), { visited: [0x200], pc: 0x220, stop: "breakpoint" });
});

test("Step out of the selected outer call crosses a nested call and an interrupt, respecting a breakpoint", () => {
  const { board, words, calls, step, debug } = machine();
  words(0x200, 0x611e); words(0x220, 0x4eb8, 0x0240, 0x4e75); words(0x240, 0x4e75);
  words(0x64, 0, 0x300); words(0x300, 0x4e73);
  step(); step();
  const [outer, inner] = calls.frames;
  assert.deepEqual(calls.frames.map(f => f.call.name), ["BSR", "JSR"]);
  const at = () => macStorage(board.cpu.snapshot().pc, board.via.overlay());
  const run = () => { while (!debug.beforeStep(at)) step(); };
  calls.stepOut(board, debug, outer!);
  board.via.write(14, 0x82); board.via.verticalBlank();
  step(); board.via.write(13, 2);
  const irq = calls.frames.at(-1)!;
  assert.equal(irq.call.name, "Level 1 interrupt");
  assert.equal(irq.call.returnPc, 0x240);
  debug.setBreakpoints([{ address: 0x224, enabled: true }]); run();
  assert.equal(debug.stop?.kind, "breakpoint");
  assert.deepEqual([irq.status, inner!.status, outer!.status], ["returned", "returned", "active"]);
  calls.stepOut(board, debug, outer!); run();
  assert.equal(debug.stop?.kind, "out");
  assert.equal(at().address, 0x202);
  assert.equal(calls.frames.length, 0);
});

test("a glue call and its auto-pop trap return together, and saved frame history is independent", () => {
  const { words, step, calls } = machine();
  words(0x200, 0x611e); words(0x220, 0xadc8);
  words(0x28, 0, 0x300); words(0x300, 0x5c8f, 0x4e75);
  step(); step();
  const frames = [...calls.frames], saved = new MacCallStack(calls.snapshot());
  const toolbox = macTrapCatalogue([{ opcode: 0xa9c8, name: "_SysBeep" }]).labels;
  assert.deepEqual(frames.map(f => [macCallLabel(f.call, toolbox), f.call.returnPc]), [["BSR", 0x202], ["_SysBeep $ADC8 (auto-pop)", 0x202]]);
  assert.equal(saved.frames[1]!.call.trapOpcode, 0xadc8);
  assert.equal(macCallLabel(saved.frames[1]!.call), "Toolbox $ADC8");
  const { trapOpcode, ...legacy } = saved.frames[1]!.call;
  const older = new MacCallStack([{ ...legacy, name: "_SysBeep" }]);
  assert.equal(macCallLabel(older.frames[0]!.call, toolbox), "_SysBeep", "old saves have no recorded opcode");
  const savedWord = new MacCallStack([{ ...legacy, name: "Toolbox $AD25" }]);
  assert.equal(macCallLabel(savedWord.frames[0]!.call, macTrapCatalogue([{ opcode: 0xa925, name: "_DragWindow" }]).labels), "_DragWindow $AD25 (auto-pop)");
  step(); step();
  assert.deepEqual(frames.map(f => f.status), ["returned", "returned"]);
  assert.equal(calls.frames.length, 0);
  assert.deepEqual(saved.frames.map(f => f.status), ["active", "active"]);
  assert.throws(() => new MacCallStack([{ ...frames[0]!.call, returnPc: -1 }]), /address/);
});
