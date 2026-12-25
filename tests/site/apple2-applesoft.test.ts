import assert from "node:assert/strict";
import { test } from "node:test";
import { Ram } from "../../src/components/memory/ram.js";
import { applesoftArrayElement, applesoftArrays, applesoftCursor, applesoftDataCursor, applesoftMemoryLayout, applesoftStatementText, applesoftVariables, createApplesoftListing, observeApplesoftListing, resolveApplesoftSource } from "../../site/interactive/apple2-applesoft.js";
import { createApplesoftHistory } from "../../site/interactive/apple2-applesoft-history.js";
import { createApplesoftProfile } from "../../site/interactive/apple2-applesoft-profile.js";
import { createApple2Session } from "../../site/interactive/apple2-session.js";
import { applesoftStackFrames } from "../../site/interactive/apple2-applesoft-stack.js";

const keywords: string[] = [];
keywords[0x83 - 0x80] = "DATA";
keywords[0xba - 0x80] = "PRINT";
keywords[0xb2 - 0x80] = "REM";

function storeWord(ram: Ram, at: number, value: number): void {
  ram.write(at, value & 0xff); ram.write(at + 1, value >> 8);
}

test("DATA cursors resolve by byte address across stale line numbers, multiple statements and source edits", () => {
  const { machine } = createApple2Session(), { ram } = machine, decode = createApplesoftListing(keywords);
  function program(start: number): void {
    let at = start;
    for (const [number, bytes] of [
      [10, [0x83, 49, 44, 50, 58, 0x83, 34, 88, 58, 89, 34]], // DATA 1,2:DATA "X:Y"
      [20, [0xba, 34, 68, 65, 84, 65, 34, 58, 0xb2, 32, 68, 65, 84, 65]], // PRINT "DATA":REM DATA
    ] as const) {
      const next = at + 5 + bytes.length;
      storeWord(ram, at, next); storeWord(ram, at + 2, number);
      bytes.forEach((byte, i) => ram.write(at + 4 + i, byte)); ram.write(next - 1, 0); at = next;
    }
    storeWord(ram, at, 0); storeWord(ram, 0x67, start); storeWord(ram, 0x69, at + 2);
  }
  program(0x801);
  machine.memory.read = () => { throw new Error("Inspection cannot read the guest bus"); };
  const cursor = () => applesoftDataCursor(ram, decode(ram));
  storeWord(ram, 0x7b, 80); storeWord(ram, 0x7d, 0x800);
  assert.deepEqual(cursor(), { address: 0x800, message: "Start of program." });
  for (const [address, index] of [[0x807, 0], [0x809, 0], [0x810, 1]] as const) {
    storeWord(ram, 0x7d, address);
    assert.equal(cursor().source?.line, 10); assert.equal(cursor().source?.index, index);
  }
  ram.write(0x80a, 0xb2); assert.equal(cursor().source, undefined, "An edited REM has no DATA source link");
  for (const address of [0x811, 0x819, 0x823]) {
    storeWord(ram, 0x7d, address); assert.equal(cursor().source, undefined);
    assert.match(cursor().message!, /outside/);
  }
  storeWord(ram, 0x7d, 0xc000); assert.equal(cursor().address, undefined);
  assert.match(cursor().message!, /outside main RAM/);
  storeWord(ram, 0x7d, 0x807); program(0x4001);
  assert.equal(cursor().source, undefined, "A moved program does not move DATPTR by itself");
  storeWord(ram, 0x7d, 0x4007); assert.equal(cursor().source?.statement.address, 0x4005);
  ram.write(0x4005, 0x20); ram.write(0x4006, 0x83);
  assert.equal(cursor().source?.statement.address, 0x4006, "Padding before a stored DATA token is allowed");
  storeWord(ram, 0x4001, 0); assert.equal(cursor().address, undefined);
  assert.match(cursor().message!, /empty/);
});

test("Applesoft memory boundaries retain empty regions and reject overlaps or addresses outside RAM", () => {
  const ram = new Ram(0xc000), layout = () => applesoftMemoryLayout(ram);
  assert.match(layout().message!, /uninitialized/);
  const pointers = [0x67, 0x69, 0x6b, 0x6d, 0x6f, 0x73];
  const bounds = [0x4001, 0x4003, 0x4003, 0x4003, 0xc000, 0xc000];
  pointers.forEach((at, i) => storeWord(ram, at, bounds[i]!));
  assert.deepEqual(layout().regions, [
    { name: "Program area", start: 0x4001, end: 0x4003 },
    { name: "Scalars", start: 0x4003, end: 0x4003 },
    { name: "Arrays", start: 0x4003, end: 0x4003 },
    { name: "Free space", start: 0x4003, end: 0xc000 },
    { name: "String heap", start: 0xc000, end: 0xc000 },
  ]);
  storeWord(ram, 0x6f, 0x4003);
  assert.deepEqual(layout().regions[3], { name: "Free space", start: 0x4003, end: 0x4003 });
  storeWord(ram, 0x6f, 0xc000);
  for (const [at, value] of [[0x67, 0], [0x69, 0x4002], [0x6b, 0x4002], [0x6d, 0x4002], [0x6f, 0x4002], [0x73, 0xbfff], [0x73, 0xc001]] as const) {
    storeWord(ram, at, value);
    assert.deepEqual(layout().regions, []); assert.match(layout().message!, /invalid/);
    storeWord(ram, at, bounds[pointers.indexOf(at)]!);
  }
  assert.equal(layout().message, undefined);
});

test("subroutine profiles bind exact callers, follow relocated source, and reject stale or unmapped records", () => {
  const { machine } = createApple2Session(), { ram } = machine;
  const tokens = [...keywords]; tokens[0x30] = "GOSUB"; tokens[0x31] = "RETURN";
  function program(at: number): void {
    const next = at + 14;
    storeWord(ram, at, next); storeWord(ram, at + 2, 10);
    [0xb0, 49, 48, 48, 58, 0xb0, 49, 48, 48, 0].forEach((byte, i) => ram.write(at + 4 + i, byte));
    storeWord(ram, next, next + 6); storeWord(ram, next + 2, 100); ram.write(next + 4, 0xb1);
    storeWord(ram, 0x67, at); storeWord(ram, 0x69, next + 8);
  }
  program(0x801);
  const decode = createApplesoftListing(tokens), listing = () => decode(ram), profile = createApplesoftProfile(listing);
  const address = 0x1f2, summary = () => profile.entries().map(p => [p.caller.index, p.calls, p.returned, p.active]);
  ram.write(address, 0xb0); storeWord(ram, address + 1, 10); storeWord(ram, address + 3, 0x806);
  storeWord(ram, address + 5, 0xd822); storeWord(ram, 0xb8, 0x80e);
  const call = { address: 0xd93b, space: "rom" }, entered = { pc: 0xd7d2, sp: 0xf1 };
  machine.memory.read = () => { throw new Error("Inspection cannot read the guest bus"); };
  profile.observe(machine, { ...call, space: "lc-bank1" }, entered); assert.deepEqual(summary(), []);
  profile.observe(machine, call, entered); assert.deepEqual(summary(), [[0, 1, 0, 1]]);
  assert.equal(profile.entries()[0]!.averageClocks, undefined);
  machine.clock.advance(321);
  profile.observe(machine, { address: 0xd993, space: "rom" }, { pc: 0xd995, sp: 0xf6 });
  storeWord(ram, address + 3, 0x80b); profile.observe(machine, call, entered);
  assert.deepEqual(summary(), [[0, 1, 1, 0], [1, 1, 0, 1]], "Two calls on one line have separate source links");
  profile.observe(machine, { address: 0xd9c7, space: "rom" }, { pc: 0xd9c8, sp: 0xf6 });
  assert.deepEqual(profile.entries().map(row => [row.clocks, row.selfClocks, row.averageClocks]),
    [[321, 321, 321], [0, 0, undefined]]);
  program(0x4001);
  const boundary = () => profile.observe(machine, { address: 0xd530, space: "rom" }, { pc: 0xfd6f, sp: 0xf4 });
  boundary(); assert.equal(profile.entries()[0]!.caller.statement.address, 0x4005);
  ram.write(0x4006, 50); boundary();
  assert.deepEqual(summary(), [[1, 1, 0, 0]], "Editing one caller discards only that row");
  ram.write(0x4013, 0xb3); boundary(); assert.deepEqual(summary(), [], "Editing the target discards its profile");
  profile.clear(); program(0x801); storeWord(ram, 0xb8, 0xffff);
  profile.observe(machine, call, entered); assert.deepEqual(summary(), [], "An invalid target cannot cause an inspector read outside RAM");
});

test("statement history retains the last 32 dispatches and resolves each recorded statement against the current source", () => {
  const { machine } = createApple2Session(), { ram } = machine;
  function program(start: number): void {
    const bytes = [0xba, 49, 0x3a, 0xba, 49]; // 10 PRINT 1:PRINT 1
    const next = start + 5 + bytes.length;
    storeWord(ram, 0x67, start); storeWord(ram, 0x69, next + 2);
    storeWord(ram, start, next); storeWord(ram, start + 2, 10);
    bytes.forEach((b, i) => ram.write(start + 4 + i, b));
  }
  program(0x801);
  const decode = createApplesoftListing(keywords), listing = () => decode(ram);
  const history = createApplesoftHistory(listing), dispatch = { space: "rom", address: 0xd828 };
  storeWord(ram, 0xb8, 0x808); storeWord(ram, 0x75, 0xff00);
  history.observe(machine, dispatch); // Direct mode.
  storeWord(ram, 0x75, 10);
  history.observe(machine, { ...dispatch, space: "lc-bank1" });
  history.observe(machine, { ...dispatch, address: 0xd829 });
  storeWord(ram, 0xb8, 0x809); history.observe(machine, dispatch); // Inside a statement.
  assert.equal(history.total, 0);
  storeWord(ram, 0xb8, 0x805); history.observe(machine, dispatch);
  storeWord(ram, 0xb8, 0x808);
  for (let i = 0; i < 32; i++) history.observe(machine, dispatch);
  assert.equal(history.total, 33); assert.equal(history.visits.length, 32);
  assert.ok(history.visits.every(visit => visit.index === 1 && visit.statement.address === 0x808));
  const point = (index: number) => ({ line: 10, index, statement: listing().lines[0]!.statements[index]! });
  assert.deepEqual([history.count(point(0)), history.count(point(1))], [1, 32]);
  const visit = history.visits[0]!;
  program(0x4001);
  assert.equal(resolveApplesoftSource(listing(), visit)?.address, 0x4008, "Identical text elsewhere on the line is a different statement");
  const prompt = { space: "rom", address: 0xfd6f };
  history.observe(machine, prompt);
  assert.deepEqual([history.count(point(0)), history.count(point(1))], [1, 32]);
  ram.write(0x4009, 50);
  history.observe(machine, prompt);
  assert.deepEqual([history.count(point(0)), history.count(point(1))], [1, 0]);
  assert.equal(resolveApplesoftSource(listing(), visit), undefined);
  assert.equal(applesoftStatementText(visit.statement), "PRINT 1", "An edit must not rewrite a previous visit");
  history.clear();
  assert.equal(history.total, 0); assert.deepEqual(history.visits, []);
  assert.equal(history.count(point(0)), 1, "Clearing the history leaves the count measurement running");
  ram.write(0x4009, 49);
  assert.equal(history.count(point(1)), 0, "Re-entering an edited statement starts a new count");
  storeWord(ram, 0xb8, 0x4008); history.observe(machine, dispatch);
  assert.equal(history.count(point(1)), 1);
  history.clearCounts();
  assert.deepEqual([history.count(point(0)), history.count(point(1))], [0, 0]);
  assert.equal(history.visits.length, 1, "Starting a new measurement preserves history");
  history.observe(machine, dispatch);
  storeWord(ram, 0x4001, 0); history.observe(machine, prompt); // NEW
  program(0x4001);
  assert.equal(history.count(point(1)), 0);
});

test("BASIC stack records resolve across line ends, distinguish separate step signs, and stop at damaged frames", () => {
  const ram = new Ram(0xc000), start = 0x4001;
  const tokens = [...keywords];
  for (const [byte, text] of [[0x81, "FOR"], [0x82, "NEXT"], [0xb0, "GOSUB"], [0xb4, "ON"]] as const) tokens[byte - 0x80] = text;
  let end = start;
  function line(number: number, bytes: number[]): number {
    const text = end + 4, next = text + bytes.length + 1;
    storeWord(ram, end, next); storeWord(ram, end + 2, number);
    bytes.forEach((b, i) => ram.write(text + i, b)); end = next;
    return text;
  }
  const forText = line(10, [0x81, 73, 0xd0, 50, 0xc1, 0xc9, 49, 0xc7, 0xc9, 46, 53]); // FOR I=2 TO -1 STEP -.5
  const onText = line(20, [0xb4, 50, 0xb0, 57, 48, 44, 49, 48, 48]);
  const nextText = line(30, [0x82, 73]);
  const variable = end + 2;
  storeWord(ram, 0x67, start); storeWord(ram, 0x69, variable); storeWord(ram, 0x6b, variable + 7);
  ram.write(variable, 73); ram.write(variable + 2, 0x82); // real I = 2
  const listing = createApplesoftListing(tokens)(ram), read = () => applesoftStackFrames(ram, 0xcd, listing);
  const call = 0x1d0, loop = call + 7;
  storeWord(ram, call - 2, 0xd822); ram.write(call, 0xb0);
  storeWord(ram, call + 1, 20); storeWord(ram, call + 3, onText + 6); storeWord(ram, call + 5, 0xd822);
  ram.write(loop, 0x81); storeWord(ram, loop + 1, variable + 2);
  ram.write(loop + 3, 0x80); ram.write(loop + 4, 0x80); ram.write(loop + 8, 0xff); // STEP -.5
  ram.write(loop + 9, 0x81); ram.write(loop + 10, 0x80); // limit -1
  storeWord(ram, loop + 14, 10);
  const terminator = forText + 11;
  ram.write(loop + 16, terminator >> 8); ram.write(loop + 17, terminator & 0xff);
  const stack = read();
  assert.equal(stack.message, undefined);
  assert.deepEqual(stack.frames[0]?.destination, { kind: "statement", line: 30, address: nextText, text: "NEXT I" });
  assert.deepEqual(stack.frames[1], { kind: "FOR", address: loop, variable: "I", value: "2", step: "-.5", limit: "-1",
    destination: { kind: "statement", line: 20, address: onText, text: "ON 2 GOSUB 90,100" } });
  storeWord(ram, call + 1, 0xff00); storeWord(ram, call + 3, 0x201);
  assert.deepEqual(read().frames[0]?.destination, { kind: "direct" });
  storeWord(ram, loop + 1, variable + 1); assert.equal(read().frames.length, 1); assert.ok(read().message);
  storeWord(ram, call + 1, 20); storeWord(ram, call + 3, nextText);
  assert.deepEqual(read().frames, []); assert.ok(read().message);
  ram.write(call, 0x22); assert.deepEqual(read(), { frames: [] }, "An unrelated stack byte ends the walk");
  storeWord(ram, 0x1fd, 0xd822); ram.write(0x1ff, 0xb0);
  assert.ok(applesoftStackFrames(ram, 0xfc, listing).message);
});

test("relocated Applesoft lines retain byte addresses and preserve quoted text, DATA and REM", () => {
  const ram = new Ram(0xc000), read = createApplesoftListing(keywords);
  const start = 0x4001;
  const text = [0x83, 0x22, 0x3a, 0x22, 0xba, 0x3a, 0xba, 0x22, 0xba, 0x22, 0x3a, 0xb2, 0xba];
  const end = start + 5 + text.length;
  storeWord(ram, 0x67, start); storeWord(ram, 0x69, end + 2);
  storeWord(ram, start, end); storeWord(ram, start + 2, 100);
  text.forEach((b, i) => ram.write(start + 4 + i, b));
  const listing = read(ram);
  assert.deepEqual(listing.lines, [{ number: 100, terminator: end - 1, statements: [
    { address: start + 4, colonBefore: false, parts: [{ text: "DATA", tokenAddress: start + 4 }, { text: '":"〈$BA〉' }] },
    { address: start + 10, colonBefore: true, parts: [{ text: "PRINT", tokenAddress: start + 10 }, { text: '"〈$BA〉"' }] },
    { address: start + 15, colonBefore: true, parts: [{ text: "REM", tokenAddress: start + 15 }, { text: "〈$BA〉" }] },
  ] }]);
  ram.write(0x76, 0xff);
  assert.equal(applesoftCursor(ram), undefined);
  assert.equal(read(ram), listing);
  ram.write(start + 4, 0xb2);
  assert.equal(read(ram).lines[0]?.statements.length, 1, "REM absorbs the rest of the edited line, including colons");
  storeWord(ram, start, 0);
  assert.match(read(ram).message!, /empty/);
});

test("partially written links and out-of-range program pointers yield no navigable lines", () => {
  const ram = new Ram(0xc000), read = createApplesoftListing(keywords);
  assert.match(read(ram).message!, /initialized/);
  storeWord(ram, 0x67, 0x801); storeWord(ram, 0x69, 0x810);
  for (const link of [0x801, 0x804, 0x810, 0xc000]) {
    storeWord(ram, 0x801, link); assert.match(read(ram).message!, /invalid/);
  }
  storeWord(ram, 0x801, 0x808);
  ram.write(0x805, 0xba); ram.write(0x806, 0x31); ram.write(0x807, 0x31);
  assert.match(read(ram).message!, /invalid/);
  ram.write(0x807, 0); ram.write(0x805, 0);
  assert.match(read(ram).message!, /invalid/);
  storeWord(ram, 0x69, 0xc001);
  assert.match(read(ram).message!, /initialized/);
});

test("the debugger listing follows in-place edits, deletion and TXTTAB relocation across dispatches", () => {
  const ram = new Ram(0xc000), program = observeApplesoftListing(ram, keywords);
  const line = (at: number, number: number) => {
    storeWord(ram, at, at + 6); storeWord(ram, at + 2, number); ram.write(at + 4, 0xba);
    storeWord(ram, 0x67, at); storeWord(ram, 0x69, at + 8);
  };
  assert.match(program.read().message!, /initialized/);
  line(0x801, 10);
  const original = program.read(); assert.equal(original.lines[0]?.number, 10);
  ram.write(0x900, 0x12); assert.equal(program.read(), original);
  ram.write(0x805, 0xb2); assert.equal(program.read().lines[0]?.statements[0]?.parts[0]?.text, "REM");
  line(0x4001, 20); assert.equal(program.read().lines[0]?.statements[0]?.address, 0x4005);
  storeWord(ram, 0x4001, 0); assert.match(program.read().message!, /empty/);
  program.detach();
});

test("IF highlights its dispatched consequent, but keeps a numeric THEN target with the condition", () => {
  const ram = new Ram(0xc000), start = 0x801;
  const tokens = [...keywords];
  tokens[0xad - 0x80] = "IF"; tokens[0xab - 0x80] = "GOTO"; tokens[0xc4 - 0x80] = "THEN";
  // IF X GOTO 20:IF X THEN  30:IF X THEN  PRINT
  const bytes = [0xad, 88, 0xab, 50, 48, 58, 0xad, 88, 0xc4, 32, 32, 51, 48, 58, 0xad, 88, 0xc4, 32, 32, 0xba];
  const end = start + 5 + bytes.length;
  storeWord(ram, 0x67, start); storeWord(ram, 0x69, end + 2); storeWord(ram, start, end);
  bytes.forEach((byte, i) => ram.write(start + 4 + i, byte));
  const [line] = createApplesoftListing(tokens)(ram).lines;
  assert.deepEqual(line!.statements.map(s => [s.address - start - 4, s.parts.map(p => p.text).join("")]), [
    [0, "IFX"], [2, "GOTO20"], [6, "IFXTHEN  30"], [14, "IFXTHEN"], [19, "  PRINT"],
  ]);
});

test("scalar records stop at ARYTAB and keep string descriptors separate from their character storage", () => {
  const ram = new Ram(0xc000), start = 0x2000;
  const records = [
    [0x58, 0, 0, 0xff, 0xff, 0xff, 0xff], // X = 0, regardless of the remaining mantissa bytes
    [0x52, 0x32, 0x80, 0x80, 0, 0, 0],   // R2 = -.5
    [0x45, 0, 0xa2, 0, 0, 0, 0],         // E = 2**33
    [0xce, 0xb1, 0x80, 0, 0, 0, 0],      // N1% = -32768
    [0xc6, 0, 1, 2, 3, 4, 5],             // DEF FN F
    [0x41, 0x80, 2, 0xfe, 0xbf, 0, 0],   // A$ ends at the last byte of RAM
    [0x42, 0x80, 0, 0xff, 0xff, 0, 0],   // Empty B$ has no character link
    [0x43, 0x80, 2, 0xff, 0xbf, 0, 0],   // C$ extends outside RAM
  ];
  storeWord(ram, 0x69, start);
  storeWord(ram, 0x6b, start + records.length * 7);
  records.flat().forEach((b, i) => ram.write(start + i, b));
  ram.write(0xbffe, 0x48); ram.write(0xbfff, 0x0d);
  const entries = () => applesoftVariables(ram).variables;
  assert.deepEqual(entries().map(v => [v.name, v.value, v.contentsAddress]), [
    ["X", "0", undefined], ["R2", "-.5", undefined], ["E", "8.58993459E+09", undefined],
    ["N1%", "-32768", undefined], ["A$", '"H〈$0D〉"', 0xbffe], ["B$", '""', undefined], ["C$", "Outside main RAM", undefined],
  ]);
  ram.write(0xbffe, 0x49);
  assert.equal(entries()[4]?.value, '"I〈$0D〉"');
  for (const end of [start - 7, start + 8, 0xc001]) {
    storeWord(ram, 0x6b, end);
    assert.match(applesoftVariables(ram).message!, /invalid/);
    assert.deepEqual(entries(), []);
  }
});

test("array headers bound every element and convert storage order to BASIC subscripts", () => {
  const ram = new Ram(0xc000), start = 0xa001;
  const header = [0xc1, 0x80, 35, 0, 3, 0, 3, 0, 2, 0, 2];
  storeWord(ram, 0x6b, start); storeWord(ram, 0x6d, start + 35);
  header.forEach((b, i) => ram.write(start + i, b));
  const [array] = applesoftArrays(ram).arrays;
  assert.ok(array);
  assert.deepEqual(array.dimensions, [2, 2, 3]);
  assert.equal(array.count, 12);
  const item = (i: number) => applesoftArrayElement(ram, array, i);
  assert.deepEqual([0, 1, 2, 4, 11].map(i => item(i).name), ["A%(0,0,0)", "A%(1,0,0)", "A%(0,1,0)", "A%(0,0,1)", "A%(1,1,2)"]);
  assert.equal(item(11).address, start + 33);
  for (const index of [-1, 12, 1.5]) assert.throws(() => item(index), RangeError);
  for (const [offset, value] of [[2, 0], [2, 34], [2, 36], [4, 0], [4, 255], [5, 0xff], [6, 0]] as const) {
    ram.write(start + offset, value);
    assert.match(applesoftArrays(ram).message!, /invalid/);
    ram.write(start + offset, header[offset]!);
  }
  storeWord(ram, 0x6b, 0xbffd); storeWord(ram, 0x6d, 0xc000);
  assert.match(applesoftArrays(ram).message!, /invalid/);
});
