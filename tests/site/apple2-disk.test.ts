import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { create6502Apple2, romImages } from "../../src/machines/generated/6502/apple2.js";
import { Dos33Disk } from "../../src/components/devices/dos33-disk.js";
import type { Dos33SectorWrite } from "../../src/components/devices/dos33-disk.js";
import { readApple2Rom, readApple2Disk } from "../../site/interactive/apple2-media.js";
import { describeLanguageByte, type Apple2MemoryChange } from "../../site/interactive/apple2-inspection.js";
import { applesoftCursor, applesoftKeywords, createApplesoftListing } from "../../site/interactive/apple2-applesoft.js";
import { applesoftBranches, resolveApplesoftBranch } from "../../site/interactive/apple2-applesoft-flow.js";
import { apple2DebugLocation } from "../../site/interactive/apple2-debugger.js";
import { createApple2ChangeLog } from "../../site/interactive/apple2-change-log.js";
import { createIntegerPlotTrace } from "../../site/interactive/apple2-integer-plot.js";
import { apple2LoresPixel, apple2RasterTarget, createApple2ScreenWrites, watchApple2LoresPixel } from "../../site/interactive/apple2-screen-inspection.js";
import { compareApple2Screens } from "../../site/interactive/apple2-state-comparison.js";
import type { Apple2Media, Apple2RomFile } from "../../site/interactive/apple2-media.js";
import { createApple2Session, apple2Input } from "../../site/interactive/apple2-session.js";
import { createDos33ReadTrace } from "../../site/interactive/dos33-reads.js";
import { inspectDos33Track } from "../../site/interactive/dos33-track.js";
import { createApple2DiskActivity } from "../../site/interactive/apple2-disk-activity.js";
import { createApple2DiskTrace, type Apple2DiskTrace } from "../../site/interactive/apple2-disk-trace.js";
import type { LoadObservation } from "../../site/interactive/dos33-reads.js";
import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import { encodeApple2SavedState, prepareApple2SavedState } from "../../site/interactive/apple2-saved-state.js";
import { watchBload } from "../helpers/apple2-bload.js";

const chapter = readFileSync("src/machines/6502/apple2.md", "utf8");
const media: Apple2Media = JSON.parse(chapter.match(/```json\n([\s\S]*?)```/)![1]!);
function file(bytes: Uint8Array, name = "local file") {
  const buffer = new Uint8Array(bytes).buffer;
  return { name, size: buffer.byteLength, async arrayBuffer() { return buffer; } };
}
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

test("Apple II media checks whole containers, bootstrap slices, and selected disk identity before replacement", async () => {
  const bytes = new Uint8Array(20480);
  bytes.fill(0xa5, 1536, 1792); bytes.fill(0x42, 8192);
  const expected = { size: 12288, sha256: hash(bytes.subarray(8192)) };
  const synthetic: Apple2Media = { ...media, sha256: hash(bytes), bootstrap: { ...media.bootstrap, sha256: hash(bytes.subarray(1536, 1792)) } };
  const rom = await readApple2Rom(file(bytes), expected, synthetic);
  assert.equal(rom.image.createRom(expected).read(0), 0x42);
  assert.deepEqual(rom.bootstrap, new Array(256).fill(0xa5));
  assert.ok(Object.isFrozen(rom.bootstrap));
  assert.equal((await readApple2Rom(file(bytes.subarray(8192)), expected, synthetic)).bootstrap, undefined);
  await assert.rejects(readApple2Rom(file(bytes), expected, { ...synthetic, bootstrap: { ...synthetic.bootstrap, sha256: "0".repeat(64) } }), /bootstrap/);
  await assert.rejects(readApple2Rom(file(bytes), expected, { ...synthetic, bootstrap: { ...synthetic.bootstrap, offset: 20400 } }), /layout/);
  bytes[0] = 1; // Unmapped container bytes must still be authenticated.
  await assert.rejects(readApple2Rom(file(bytes), expected, synthetic), /SHA-256/);
  await assert.rejects(readApple2Disk(file(new Uint8Array(1)), media.disk), /143,360/);
  await assert.rejects(readApple2Disk(file(new Uint8Array(143360)), media.disk), /System Master/);
  const diskBytes = new Uint8Array(143360), selected = await readApple2Disk(file(diskBytes), { bytes: 143360, sha256: hash(diskBytes) });
  diskBytes[0] = 255; assert.equal(selected.disk.snapshot()[0], 0);
  assert.ok(selected.systemMaster);
  for (const mode of ["read-only", "writable-copy"] as const) {
    const local = await readApple2Disk(file(diskBytes, "answer.dsk"), media.disk, mode);
    assert.equal(local.systemMaster, false);
    assert.equal(local.disk.writable, mode === "writable-copy");
    assert.deepEqual(local.disk.exportImage(), diskBytes);
    await assert.rejects(readApple2Disk(file(diskBytes.subarray(1)), media.disk, mode), /143,360/);
  }
});

/** Drive DOS through the keyboard and observe its output in page-one text RAM. */
function dosTerminal(session: ReturnType<typeof createApple2Session>, step: () => Cpu6502StepRecord = () => session.step()) {
  const { machine } = session;
  // Independent Apple II page-one text rows, rather than the production video decoder.
  const rows = [0x400, 0x480, 0x500, 0x580, 0x600, 0x680, 0x700, 0x780,
    0x428, 0x4a8, 0x528, 0x5a8, 0x628, 0x6a8, 0x728, 0x7a8,
    0x450, 0x4d0, 0x550, 0x5d0, 0x650, 0x6d0, 0x750, 0x7d0];
  function screen(): string {
    return rows.map(start => Array.from({ length: 40 }, (_, column) => {
      const code = machine.ram.read(start + column) & 0x3f;
      return String.fromCharCode(code < 32 ? code + 64 : code);
    }).join("").trimEnd()).join("\n").trim();
  }
  function waitForInput(limit = 10_000_000, observe?: (step: Cpu6502StepRecord) => void): void {
    let polls = 0;
    for (let steps = 0; steps < limit; steps++) {
      const record = step();
      assert.equal(record.outcome, "executed");
      observe?.(record);
      // Start counting only after the final queued key has been acknowledged: KEYIN
      // still has to return that key to BASIC before it can execute the command.
      if (record.accesses.some(access => access.kind === "read" && access.address >= 0xc000 && access.address < 0xc010)) {
        polls = session.pendingInput || machine.keyboard.snapshot().strobe ? 0 : polls + 1;
      }
      if (polls >= 10 && session.pendingInput === 0 && !machine.keyboard.snapshot().strobe && record.after.pc >= 0xfd1b && record.after.pc <= 0xfd2f) return;
    }
    assert.fail(`No keyboard wait at PC ${machine.cpu.snapshot().pc.toString(16)}:\n${screen()}`);
  }
  function command(text: string, limit?: number, observe?: (step: Cpu6502StepRecord) => void): string {
    session.send(apple2Input(text + "\n")); waitForInput(limit, observe); return screen();
  }
  const prompt = () => machine.ram.read(0x24) === 1 && (machine.ram.read(rows[machine.ram.read(0x25)]!) & 0x7f) === 0x5d;
  function cataloguePages(): string[] {
    const pages = [command("CATALOG")];
    while (!prompt() && pages.length < 5) pages.push(command(""));
    assert.ok(prompt(), "Catalogue pagination must finish before the next command");
    return pages;
  }
  function bootToPrompt(observe?: (step: Cpu6502StepRecord) => void): void {
    waitForInput(60_000_000, observe);
    assert.match(screen(), /DOS VERSION 3\.3\s+08\/25\/80/);
    assert.match(screen(), /LOADING INTEGER INTO LANGUAGE CARD/);
    assert.ok(prompt());
  }
  return { machine, command, screen, cataloguePages, bootToPrompt, waitForInput };
}

/** The disk-sector bytes and observed CPU writes independently account for the BASIC text. */
function traceAnswer(dos: ReturnType<typeof dosTerminal>, image: Uint8Array, completed: boolean): void {
  const files = createApple2DiskTrace(), copies: number[][] = [], listing: number[] = [], hits: number[][] = [];
  const trace = files.rwts;
  files.connect(dos.machine);
  files.setPoints([{ name: "ANSWER", offset: 6, direction: "read", enabled: true }]);
  dos.command("NEW");
  dos.command("LOAD ANSWER", undefined, record => {
    const hit = files.observe(dos.machine, record);
    if (hit) {
      assert.ok(hit.index !== undefined);
      hits.push([record.before.pc, record.after.pc, hit.index, hit.address!, hit.value]);
    }
    for (const a of record.accesses) {
      if (a.kind === "write" && a.address >= 0x0801 && a.address <= 0x080c && record.before.pc === 0xaca3) {
        copies.push([a.address, a.value]);
        assert.ok(trace.matches({ kind: "write", address: a.address, value: a.value }));
      }
    }
    if (record.after.pc === 0xb093) {
      const read = trace.reads.at(-1)!;
      assert.ok(trace.matches(read));
    }
  });
  const expected = [[17, 0, 0xb3bb], ...[15, 14, 13, 12].map(s => [17, s, 0xb4bb]), [12, 6, 0x9700]];
  assert.deepEqual(hits, completed ? [[0xb7be, 0xb093, 0xc5, 0x9606, 0xba]] : []);
  if (completed) expected.push([12, 5, 0x9600]);
  assert.deepEqual(trace.reads.map(r => [r.track, r.sector, r.buffer]), expected);
  for (const r of trace.reads) {
    const offset = (r.track * 16 + r.sector) * 256;
    assert.deepEqual(r.bytes, [...image.slice(offset, offset + 256)]);
    assert.equal(trace.matches(r), false, "Returning to the prompt expires a read stop");
  }
  assert.deepEqual(trace.reads[5]!.bytes.slice(12, 14), completed ? [12, 5] : [0, 0]);
  const payload = [...image.slice(0xc502, 0xc50e)];
  assert.deepEqual(copies, completed ? payload.map((b, i) => [0x0801 + i, b]) : []);
  const program = (length: number) => Array.from({ length }, (_, i) => dos.machine.ram.read(0x0801 + i));
  assert.deepEqual(program(completed ? 12 : 2), completed ? payload : [0, 0]);
  const { ram, firmware } = dos.machine;
  const readListing = createApplesoftListing(applesoftKeywords(firmware));
  const lines = readListing(ram).lines;
  assert.deepEqual(lines, completed ? [{ number: 10, terminator: 0x0809, statements: [{ address: 0x0805, colonBefore: false, parts: [
    { text: "PRINT", tokenAddress: 0x0805 }, { text: "6" }, { text: "*", tokenAddress: 0x0807 }, { text: "7" },
  ] }] }] : []);
  const text = dos.command("LIST", undefined, record => {
    trace.observe(dos.machine, record);
    if (record.after.pc === (completed ? 0xd715 : 0xd6de)
      && trace.matches({ kind: "read", address: completed ? 0x0805 : 0x0802, value: completed ? 0xba : 0 })) {
      listing.push(record.after.pc);
      if (completed) assert.deepEqual(applesoftCursor(ram, record), { address: 0x0805, line: undefined, source: "LIST" });
    }
  });
  assert.equal(listing.length, 1);
  assert.match(text, completed ? /\]LIST\n+10\s+PRINT\s*6\s*\*\s*7\n+\]$/ : /\]LIST\n+\]$/);
  assert.match(dos.command("RUN"), completed ? /\]RUN\n42\n+\]$/ : /\]RUN\n+\]$/);
}

/** Read INTBASIC from the pinned Master's catalogue entry and T/S list, independently of the laboratory parser. */
function integerBasicPayload(disk: Uint8Array) {
  const entry = 0x11d74;
  assert.equal(String.fromCharCode(...disk.slice(entry + 3, entry + 33).map(b => b & 0x7f)).trimEnd(), "INTBASIC");
  assert.deepEqual([...disk.slice(entry + 33, entry + 35)], [50, 0]);
  const sectorAt = (pointer: number) => (disk[pointer]! * 16 + disk[pointer + 1]!) * 256;
  const list = sectorAt(entry);
  assert.deepEqual([...disk.slice(list + 1, list + 3)], [0, 0], "One T/S list contains the whole file");
  const file = new Uint8Array(49 * 256), sectors: number[] = [];
  for (let i = 0; i < 49; i++) {
    const base = sectorAt(list + 12 + 2 * i);
    sectors.push(base / 256);
    assert.notEqual(base, 0); file.set(disk.subarray(base, base + 256), i * 256);
  }
  assert.deepEqual([...file.slice(0, 4)], [0, 0x10, 0, 0x30]);
  return { payload: file.slice(4, 4 + 0x3000), sectors };
}

function traceInterpreterBoot(session: ReturnType<typeof createApple2Session>, disk: Uint8Array, rom: Uint8Array) {
  const { machine } = session, { payload, sectors } = integerBasicPayload(disk);
  const files = createApple2DiskTrace(), { rwts: trace, bload } = files;
  const offsets = [4, 0x1003, 0x1004, 0x3003];
  files.connect(machine);
  files.setPoints(offsets.map(offset => ({ name: "INTBASIC", direction: "bload", offset, enabled: true })));
  const hits: number[] = [];
  const capture = () => ({ state: session.snapshot(), bload: bload.snapshot(), hit: files.hit });
  let lower: ReturnType<typeof capture> | undefined, upper: ReturnType<typeof capture> | undefined;
  let copied = 0, requests = 0;
  const writes: Apple2MemoryChange[] = [];
  const detach = (["bank2", "upper"] as const).map(region => machine[region].observeWrites(w =>
    writes.push({ ...w, region, address: w.address + (region === "bank2" ? 0xd000 : 0xe000) })));
  try {
    dosTerminal(session).bootToPrompt(record => {
      const hit = files.observe(machine, record, writes);
      if (hit) hits.push(hit.point.offset);
      if (record.after.pc === 0xa35d) {
        assert.ok(trace.matches({ dosCommand: "BLOAD INTBASIC,A$D000" }));
        assert.ok(!trace.matches({ dosCommand: "BLOAD INTBASIC" })); // The override matters.
        requests++;
      }
      if (record.before.pc === 0xaca3 && writes.length) {
        assert.equal(requests, 1);
        assert.equal(writes.length, 1);
        const write = writes[0]!;
        const bank = copied < 4096 ? "bank2" : "upper";
        assert.equal(write.region, bank);
        assert.equal(write.address, 0xd000 + copied);
        assert.equal(write.after, payload[copied]);
        const offset = copied + 4, index = sectors[offset >> 8]!, byte = offset & 255;
        const store = bload.destination(index, byte);
        assert.deepEqual(store, { name: "INTBASIC", offset, index, byte, address: write.address, bank, pc: 0xaca3,
          sourcePc: 0xacad, buffer: 0x9600 + byte, header: 0x1000, base: 0xd000 });
        if (offsets.includes(offset)) {
          assert.deepEqual(hit?.bload, store);
          assert.equal(record.after.pc, 0xaca5);
          assert.ok(trace.matches({ bank, address: write.address, value: write.after }));
          assert.ok(!trace.matches({ bank: "bank1", address: write.address, value: write.after }));
          assert.equal(apple2DebugLocation(machine, write.address).space, "rom");
          assert.equal(machine.firmware.read(copied), rom[copied]);
          assert.deepEqual(bload.progress, { copied: copied + 1, length: 12288 });
          if (write.address === 0xdfff) lower = capture();
          if (write.address === 0xe000) upper = capture();
        }
        copied++;
      }
      writes.length = 0;
    });
  } finally { detach.forEach(remove => remove()); }
  assert.equal(copied, 12288);
  assert.deepEqual(hits, offsets);
  assert.equal(bload.source("bank1", 0xdfff), undefined);
  assert.deepEqual(bload.snapshot()!.runs.filter(run => run.index === 6 * 16 + 11)
    .map(run => [run.bank, run.address, run.length]), [["bank2", 0xdffc, 4], ["upper", 0xe000, 252]]);
  for (let i = 0; i < copied; i++) {
    const stored = bload.source(i < 4096 ? "bank2" : "upper", 0xd000 + i);
    assert.equal(stored?.offset, i + 4);
    assert.equal(stored?.index, sectors[(i + 4) >> 8]);
  }
  const state = machine.snapshot();
  assert.deepEqual(state.bank1, new Array(4096).fill(0));
  assert.deepEqual([...state.bank2, ...state.upper], [...payload]);
  assert.deepEqual(Array.from({ length: 12288 }, (_, i) => machine.firmware.read(i)), [...rom]);
  assert.ok(lower && upper);
  return { files, lower, upper };
}

/** Restore after $DFFF and before $E000. DOS still has both bytes in the same sector buffer. */
async function replayInterpreterBoundary({ files, lower, upper }: ReturnType<typeof traceInterpreterBoot>, firmware: Apple2RomFile) {
  const saved = await encodeApple2SavedState({ machine: "apple2-plus", name: "Last byte in bank 2", state: lower.state,
    bload: lower.bload, diskName: "dos33-master.dsk", flash: false, savedAt: new Date().toISOString() });
  const restored = JSON.parse(JSON.stringify(saved)) as typeof saved;
  const { session: replay } = await prepareApple2SavedState(restored, firmware.image, media);
  const debuggerTrace = createApple2DiskTrace(), log = createApple2ChangeLog(replay.machine);
  log.recording = false;
  debuggerTrace.connect(replay.machine, true);
  debuggerTrace.bload.reset(restored.bload);
  debuggerTrace.setPoints(files.points);
  let steps = 0;
  while (!debuggerTrace.hit && steps < 100) {
    const step = log.capture(() => replay.step());
    debuggerTrace.observe(replay.machine, step, log.memoryWrites(step));
    steps++;
  }
  log.dispose();
  assert.equal(steps, 70);
  assert.deepEqual(debuggerTrace.rwts.reads, []);
  assert.deepEqual(debuggerTrace.hit, upper.hit);
  assert.deepEqual(debuggerTrace.bload.snapshot(), upper.bload);
  assert.deepEqual(replay.snapshot(), upper.state);
}

function traceInterpreterSwitches(dos: ReturnType<typeof dosTerminal>, files: Apple2DiskTrace): void {
  const { machine } = dos, before = machine.snapshot(), trace = files.rwts;
  const jump = { jumpFrom: 0x9de7, indirect: 0x9d5c, target: 0xe000 };
  function switchBasic(command: "INT" | "FP", mapping: string, first: number[], next: number): string {
    let entered = false, fetched = false;
    const switches: number[] = [], comparisons: number[] = [];
    const text = dos.command(command, undefined, record => {
      files.observe(machine, record);
      const pc = record.before.pc;
      if (pc === 0xa5b7 || pc === 0xa5bf) {
        const address = pc === 0xa5b7 ? 0xc080 : 0xc081;
        assert.ok(trace.matches({ kind: "write", address, value: first[0] }));
        assert.equal(record.after.pc, pc + 3);
        assert.equal(machine.language.ramRead(), address === 0xc080);
        switches.push(address);
      }
      if (pc === 0xa5b2 || pc === 0xa5ba || pc === 0xa5c2) {
        assert.deepEqual(record.instruction.bytes, [0xcd, 0x00, 0xe0]); // CMP $E000
        assert.equal(record.before.a, first[0]);
        comparisons.push(record.accesses.at(-1)!.value);
      }
      if (entered && !fetched) {
        assert.equal(record.before.pc, 0xe000);
        assert.deepEqual(record.instruction.bytes, first);
        assert.equal(record.after.pc, next);
        fetched = true;
      }
      if (record.before.pc === jump.jumpFrom && record.after.pc === jump.target) {
        assert.ok(trace.matches(jump)); assert.equal(entered, false);
        assert.equal(apple2DebugLocation(machine).space, mapping);
        assert.equal(files.bload.source("upper", 0xe000)?.offset, 0x1004);
        assert.equal(describeLanguageByte(machine, "upper", 0xe000),
          "LC upper $E000 = $20 · ROM $4C · CPU reads " + (command === "INT" ? "LC upper" : "ROM"));
        entered = true;
      }
    });
    assert.deepEqual(switches, command === "INT" ? [0xc080] : [0xc080, 0xc081]);
    assert.deepEqual(comparisons, command === "INT" ? [0x4c, 0x20] : [0x20, 0x20, 0x4c]);
    assert.ok(fetched, `${command} must execute the first instruction in ${mapping}`);
    return text;
  }
  assert.match(switchBasic("INT", "lc-upper", [0x20, 0, 0xf0], 0xf000), /\]INT\n+>$/);
  assert.match(dos.command("PRINT 6*7"), />PRINT 6\*7\n42\n+>$/);
  assert.match(switchBasic("FP", "rom", [0x4c, 0x28, 0xf1], 0xf128), />FP\n+\]$/);
  assert.match(dos.command("PRINT 3/2"), /\]PRINT 3\/2\n1\.5\n+\]$/);
  const after = machine.snapshot();
  for (const region of ["bank1", "bank2", "upper"] as const) assert.deepEqual(after[region], before[region]);
}

/** Follow the actual interpreter from choice 3 to the first pair of coloured pixels. */
function traceKaleidoscope(session: ReturnType<typeof createApple2Session>, replay: ReturnType<typeof createApple2Session>): void {
  const { machine } = session, { ram, video } = machine;
  const trace = createDos33ReadTrace(), plots = createIntegerPlotTrace(), history = createApple2ScreenWrites();
  const writes: Apple2MemoryChange[] = [];
  const detach = ram.observeWrites(w => writes.push({ ...w, region: "ram" }));
  const pair = [[1, 3, 0x0481, 0x9319], [3, 1, 0x0403, 0x931e]] as const;
  let gr = false, blackPlots = 0, coloured = 0;
  let saved: ReturnType<typeof session.snapshot> | undefined;
  session.send(apple2Input("3\n"));
  try {
    for (let i = 0; i < 200_000 && coloured < pair.length; i++) {
      writes.length = 0;
      const caller = apple2DebugLocation(machine), r = session.step();
      assert.equal(r.outcome, "executed");
      trace.observe(machine, r, writes);
      const source = plots.observe(r, caller, ram);
      history.observe(r, caller, writes, source);
      if (!saved && gr && r.after.pc === 0xee4b) saved = session.snapshot();
      if (r.after.pc === 0xe686 && trace.matches({ kind: "read", address: 0x92c4, value: 0x4c })) {
        assert.equal(caller.space, "lc-upper");
        assert.equal(ram.read(0x92c2) + 256 * ram.read(0x92c3), 700);
        assert.ok(video.snapshot().text);
        gr = true;
      }
      if (r.before.pc !== 0xf816) continue;
      const line = ram.read(0xdc) + 256 * ram.read(0xdd);
      if (line !== 0x9316 && line !== 0x933d) continue; // The PLOT statements of lines 760 and 770.
      assert.ok(gr);
      assert.equal(r.after.pc, 0xf818);
      assert.equal(writes.length, 1);
      const w = writes[0]!;
      if (w.before === w.after) { assert.equal(w.after, 0); blackPlots++; continue; }
      const [x, y, address, token] = pair[coloured]!;
      assert.equal(blackPlots, 16);
      assert.deepEqual([w.address, w.before, w.after], [address, 0, 0x10]);
      assert.ok(trace.matches({ page: 1, loresPixel: [x, y], before: 0, after: 1 }));
      assert.ok(!trace.matches({ page: 1, loresPixel: [x, y - 1], before: 0, after: 1 }));
      assert.equal(apple2LoresPixel(ram, video, x, y)!.colour, 1);
      assert.equal(apple2LoresPixel(ram, video, x, y - 1)!.colour, 0);
      const writer = history.colourChange(address, y)!;
      assert.deepEqual(writer.caller, { space: "lc-upper", address: 0xf816 });
      assert.deepEqual(writer.bytes, [0x91, 0x26]);
      assert.equal(writer.plot?.line, 760); assert.equal(writer.plot.token, token);
      assert.equal(ram.read(token), 0x67);
      if (!coloured) {
        assert.ok(saved);
        const { changed } = compareApple2Screens(saved, session.snapshot(), false, false, false);
        assert.deepEqual(changed, Array.from({ length: 28 }, (_, i) => (12 + Math.floor(i / 7)) * 280 + 7 + i % 7));
        const dot = changed[0]!, target = apple2RasterTarget(video, dot % 280, Math.floor(dot / 280))!;
        assert.deepEqual(target, { x: 7, y: 12, label: "pixel (1,3)" });
        replay.restore(saved);
        const restored = replay.machine, until = watchApple2LoresPixel(restored.ram, restored.video, x, y, false);
        for (let steps = 0; ; steps++) {
          assert.ok(steps < 100_000, "The selected pixel must change on replay");
          const record = replay.step();
          if (!until(record.before.pc)) continue;
          assert.deepEqual([record.before.pc, record.instruction.bytes, record.after.pc], [0xf816, [0x91, 0x26], 0xf818]);
          assert.equal(restored.ram.read(0x481), 0x10); assert.equal(apple2LoresPixel(restored.ram, restored.video, 1, 2)!.colour, 0);
          break;
        }
      }
      coloured++;
    }
    assert.equal(coloured, 2);
    assert.equal(ram.read(0x0481), 0x10);
  } finally { detach(); }
}

const romPath = process.env.APPLE2_ROM, diskPath = process.env.APPLE2_DISK;
test("native Disk II boots DOS, runs BASIC, and distinguishes protected and writable media", {
  skip: romPath === undefined || diskPath === undefined ? "Set APPLE2_ROM (20 KiB container) and APPLE2_DISK to the selected local media" : false,
}, async t => {
  assert.ok(romPath); assert.ok(diskPath);
  const container = readFileSync(romPath);
  const rom = await readApple2Rom(file(container), romImages.firmware, media);
  const bootstrap = rom.bootstrap;
  assert.ok(bootstrap, "Disk acceptance needs the container's slot-6 bootstrap");
  const selected = await readApple2Disk(file(readFileSync(diskPath)), media.disk);
  const session = createApple2Session(rom.image, { bootstrap, image: selected.disk });
  const machine = session.machine, terminal = dosTerminal(session);
  const { command, screen } = terminal;
  const original = machine.disk.snapshot().media;
  await t.test("cold boot loads DOS through slot 6, relocates it, and starts line 10 of HELLO", () => {
    const boot = createApple2Session(rom.image, { bootstrap, image: selected.disk });
    const { ram } = boot.machine, trace = createDos33ReadTrace(), image = selected.disk.exportImage();
    const ramBytes = (start: number, count = 256) => Array.from({ length: count }, (_, i) => ram.read(start + i));
    let latchReads = 0, destination = 0x0800;
    const decoded: number[] = [];
    function runTo(pc: number, observation?: LoadObservation): Cpu6502StepRecord {
      for (let i = 0; i < 1_000_000; i++) {
        const record = boot.step();
        assert.equal(record.outcome, "executed");
        trace.observe(boot.machine, record);
        for (const access of record.accesses) {
          if (access.kind === "read" && access.address === 0xc0ec) latchReads++;
          if (record.before.pc === 0xc6e6 && access.kind === "write") {
            assert.equal(access.address, destination + decoded.length);
            decoded.push(access.value);
          }
        }
        if (record.after.pc === pc && (!observation || trace.matches(observation))) return record;
      }
      assert.fail(`Boot never reached $${pc.toString(16)}`);
    }
    runTo(0xc600);
    assert.ok(trace.matches({ jumpFrom: 0xfad2, indirect: 0, target: 0xc600 }));
    assert.equal(apple2DebugLocation(boot.machine).space, "device");
    assert.deepEqual([ram.read(0), ram.read(1)], [0, 0xc6]);
    assert.equal(latchReads, 0);

    runTo(0xc6f8);
    assert.ok(latchReads > 0);
    assert.deepEqual(decoded, [...image.subarray(0, 256)]);
    assert.deepEqual(ramBytes(0x0800), decoded);
    assert.ok(trace.matches({ firstSector: 0, bootSectors: 1, ramAt: 0x0800, afterInstruction: 0xc6f6 }));
    assert.equal(trace.reads.length, 0);

    const jump = boot.step();
    trace.observe(boot.machine, jump);
    assert.ok(trace.matches({ jumpFrom: 0xc6f8, target: 0x0801 }));
    assert.deepEqual(apple2DebugLocation(boot.machine), { space: "ram", address: 0x0801 });
    const first = boot.step();
    assert.deepEqual(first.instruction.bytes, [0xa5, 0x27]);
    assert.deepEqual([first.after.a, first.after.pc], [0x09, 0x0803]);

    const reader = { jumpFrom: 0x0836, indirect: 0x003e, target: 0xc65c };
    const firstRequest = { ...reader, slotRead: { sectorId: 12, buffer: 0x3f00 } };
    const hex = (address: number) => address.toString(16).toUpperCase();
    for (let sector = 9; sector >= 0; sector--) {
      runTo(0xc65c);
      assert.ok(trace.matches(reader));
      assert.equal(trace.matches(firstRequest), sector === 9);
      const id = ram.read(0x3d);
      destination = ram.read(0x26) + 256 * ram.read(0x27);
      assert.equal(destination, 0x3600 + sector * 256);
      // Check the chapter's map against the request and the actual 256 bytes the card delivered.
      const range = `$${hex(destination)}–$${hex(destination + 255)}`;
      assert.ok(chapter.includes(`| ${10 - sector} | ${id} | ${sector} | \`${range}\` |`));
      decoded.length = 0;
      runTo(0x0801);
      assert.ok(trace.matches({ jumpFrom: 0xc6f8, target: 0x0801 }));
      assert.deepEqual(decoded, [...image.subarray(sector * 256, (sector + 1) * 256)]);
      assert.deepEqual(ramBytes(destination), decoded);
    }
    runTo(0x084a);
    assert.ok(trace.matches({ firstSector: 0, bootSectors: 10, ramAt: 0x3600, afterInstruction: 0x0848 }));
    assert.deepEqual([ram.read(0x08fd), ram.read(0x08fe)], [0, 0x37]);
    runTo(0x3700);
    assert.ok(trace.matches({ jumpFrom: 0x084a, indirect: 0x08fd, target: 0x3700 }));
    assert.equal(trace.reads.length, 0);
    const store = boot.step();
    assert.deepEqual(store.instruction.bytes, [0x8e, 0xe9, 0x37]);
    assert.deepEqual(store.accesses.at(-1), { kind: "write", address: 0x37e9, value: 0x60 });
    assert.equal(store.after.pc, 0x3703);

    const firstRead = { track: 2, sector: 4, buffer: 0x3500 };
    for (let i = 0; i < 27; i++) {
      const index = 2 * 16 + 4 - i, buffer = 0x3500 - i * 256;
      const read = { track: Math.floor(index / 16), sector: index % 16, buffer };
      runTo(0x37b5);
      assert.equal(trace.reads.length, i);
      assert.ok(trace.matches({ requestAt: 0x37e8, read }));
      assert.equal(trace.matches({ requestAt: 0x37e8, read: firstRead }), i === 0);
      runTo(0x379c);
      assert.equal(boot.machine.cpu.snapshot().flags.c, false);
      assert.equal(trace.matches(firstRead), i === 0);
      assert.ok(trace.matches(read));
      const bytes = [...image.subarray(index * 256, (index + 1) * 256)];
      assert.deepEqual(trace.reads[i], { ...read, number: i + 1, bytes });
      assert.deepEqual(ramBytes(buffer), bytes);
    }
    runTo(0x3741);
    assert.equal(trace.reads.length, 27);
    assert.ok(trace.matches({ firstSector: 10, bootSectors: 27, ramAt: 0x1b00, afterInstruction: 0x373e }));
    const handoff = boot.step();
    assert.deepEqual(handoff.instruction.bytes, [0x4c, 0xc8, 0x3f]);
    assert.equal(handoff.after.pc, 0x3fc8);

    const threeBytes = (address: number) => [ram.read(address), ram.read(address + 1), ram.read(address + 2)];
    const originalLoad = [...image.subarray(0xc84, 0xc87)], relocatedLoad = [0xad, 0xe9, 0xb7];
    runTo(0x1b03, { jumpFrom: 0x3747, target: 0x1b03 });
    const startupName = Array.from("HELLO".padEnd(30), c => c.charCodeAt(0) | 0x80);
    assert.deepEqual([...image.subarray(0x1975, 0x1975 + 30)], startupName);
    assert.deepEqual(ramBytes(0x2a75, 30), startupName);
    assert.deepEqual(originalLoad, [0xad, 0xe9, 0x37]);
    assert.deepEqual(threeBytes(0x1d84), originalLoad);
    assert.deepEqual(threeBytes(0x1e54), [0x4c, 0x84, 0x1d]);

    const patch = { kind: "write", address: 0x1d86, value: 0xb7 } as const;
    assert.equal(runTo(0x1bdc, patch).before.pc, 0x1bda);
    assert.deepEqual(threeBytes(0x1d84), relocatedLoad);
    assert.notDeepEqual(threeBytes(0x9d84), relocatedLoad);
    runTo(0x1bdc, { kind: "write", address: 0x1e56, value: 0x9d });
    assert.ok(!trace.matches(patch)); // Same instruction, this time patching the jump.

    for (const [offset, value] of relocatedLoad.entries()) {
      const copy = runTo(0x1c17, { kind: "write", address: 0x9d84 + offset, value });
      assert.equal(copy.before.pc, 0x1c15);
    }
    runTo(0x9d84, { jumpFrom: 0x1e54, target: 0x9d84 });
    assert.deepEqual(threeBytes(0x9d84), relocatedLoad);
    assert.deepEqual(threeBytes(0x03d9), [0, 0, 0]);
    const load = boot.step();
    assert.deepEqual(load.instruction.bytes, relocatedLoad);
    assert.deepEqual(load.accesses.at(-1), { kind: "read", address: 0xb7e9, value: 0x60 });
    assert.deepEqual([load.after.a, load.after.pc], [0x60, 0x9d87]);

    runTo(0x9e2a, { kind: "read", address: 0x9e5c, value: 0xb7 });
    assert.deepEqual(threeBytes(0x03d9), [0, 0, 0]);
    for (const [address, value] of [[0x03db, 0xb7], [0x03da, 0xb5], [0x03d9, 0x4c]] as const) {
      const store = runTo(0x9e2d, { kind: "write", address, value });
      assert.deepEqual(store.instruction.bytes, [0x9d, 0xd0, 0x03]); // STA $03D0,X
      assert.equal(store.before.x, address - 0x03d0);
    }
    assert.deepEqual(threeBytes(0x03d9), [0x4c, 0xb5, 0xb7]);
    const selectRun = runTo(0x9e4d, { kind: "write", address: 0xaa5f, value: 6 });
    assert.equal(selectRun.before.pc, 0x9e4a);
    assert.deepEqual(ramBytes(0xaa75, 30), startupName);
    runTo(0xa4d1);
    runTo(0xa2ed, { kind: "read", address: 0xaa75, value: 0xc8 });
    const vtocRead = { track: 17, sector: 0, buffer: 0xb3bb };
    const direct = runTo(0xb7b5, { call: { source: 0xb090, target: 0xb7b5 }, requestAt: 0xb7e8, read: vtocRead });
    assert.deepEqual([direct.after.a, direct.after.y], [0xb7, 0xe8]);
    assert.ok(!trace.matches({ jumpFrom: 0x03d9, target: 0xb7b5 }));
    runTo(0xb093, vtocRead);
    runTo(0xabb5, { address: 0xb4c8, value: 0x82, catalogueName: "HELLO" });
    const catalogue = trace.reads.at(-1)!;
    assert.deepEqual([catalogue.track, catalogue.sector, catalogue.buffer], [17, 15, 0xb4bb]);
    assert.deepEqual(ramBytes(0xb4c6, 35), [19, 15, 0x82, ...startupName, 6, 0]);

    runTo(0xb093, { track: 19, sector: 15, buffer: 0x9700 });
    const pointers = ramBytes(0x970c, 10), file: number[] = [];
    for (let i = 0; i < 5; i++) {
      const track = pointers[2 * i]!, sector = pointers[2 * i + 1]!;
      assert.deepEqual([track, sector], [19, 14 - i]);
      runTo(0xb093, { track, sector, buffer: 0x9600 });
      const offset = (track * 16 + sector) * 256, bytes = ramBytes(0x9600);
      assert.deepEqual(bytes, [...image.subarray(offset, offset + 256)]);
      file.push(...bytes);
    }
    assert.deepEqual(file.slice(0, 7), [0x71, 4, 0x19, 8, 10, 0, 0xb2]);
    const token = runTo(0x00ba, { kind: "read", address: 0x0805, value: 0xb2 });
    assert.deepEqual(token.instruction.bytes, [0xad, 0x05, 0x08]); // Applesoft patched its zero-page LDA.
    assert.equal(token.after.a, 0xb2);
    assert.deepEqual(ramBytes(0x75, 2), [10, 0]);
    assert.deepEqual(ramBytes(0x0801, 1137), file.slice(2, 2 + 1137));
    const keywords = applesoftKeywords(boot.machine.firmware);
    assert.equal(keywords.length, 107);
    const listing = createApplesoftListing(keywords)(ram);
    assert.deepEqual(listing.lines[0], { number: 10, terminator: 0x0818, statements: [{ address: 0x0805, colonBefore: false, parts: [
      { text: "REM", tokenAddress: 0x0805 }, { text: "  -- DOS 3.3 HELLO" },
    ] }] });
    assert.deepEqual(applesoftCursor(ram, token), { address: 0x0805, line: 10, source: "Text pointer" });
    const branches = applesoftBranches(listing);
    assert.deepEqual(branches.map(b => [b.source.line, b.source.index, b.kind, b.targets.map(t => t.line)]), [[160, 0, "THEN", [250]]]);
    assert.equal(resolveApplesoftBranch(listing, branches[0]!, branches[0]!.targets[0]!)?.destination.address,
      listing.lines.find(line => line.number === 250)!.statements[0]!.address);
  });
  await t.test("bootstrap continues identically after restoring a Disk II read", () => {
    for (let i = 0; i < 1_000_000; i++) {
      const record = session.step();
      assert.equal(record.outcome, "executed");
      if (!record.accesses.some(access => access.kind === "read" && access.address === 0xc0ec)) continue;
      const saved = machine.snapshot(), resumed = create6502Apple2({ firmware: rom.image }, saved);
      screen(); machine.disk.inspect(); assert.deepEqual(machine.snapshot(), saved);
      for (let step = 0; step < 1000; step++) assert.deepEqual(session.step(), resumed.step());
      assert.deepEqual(machine.snapshot(), resumed.snapshot());
      return;
    }
    assert.fail("The bootstrap never read the Disk II latch");
  });
  const interpreter = traceInterpreterBoot(session, selected.disk.exportImage(), container.subarray(media.offset));
  await t.test("Watch BLOAD restores INTBASIC at the bank 2 to upper RAM boundary", () =>
    replayInterpreterBoundary(interpreter, rom));
  await t.test("the queued Monitor example reads a System Master sector through the public RWTS entry", () => {
    const guest = createApple2Session(rom.image);
    guest.restore(session.snapshot());
    const activity = createApple2DiskActivity(); activity.connect(guest.machine.disk);
    const dos = dosTerminal(guest, () => activity.capture(apple2DebugLocation(guest.machine), () => guest.step()));
    const trace = createDos33ReadTrace(), { ram } = guest.machine;
    const listing = chapter.match(/^#### Sector-read caller\n\n```text\n([^`]+)\n```$/m);
    assert.ok(listing);
    const lines = listing[1]!.split("\n");
    for (const line of lines) guest.send(apple2Input(line + "\n"));

    const stops: number[] = [], read = { track: 18, sector: 6, buffer: 0x2100 };
    dos.waitForInput(undefined, record => {
      trace.observe(guest.machine, record);
      const pc = record.after.pc;
      if (pc === 0x03d9) {
        assert.ok(trace.matches({ call: { source: 0x0304, target: pc }, requestAt: 0x0380, read }));
        assert.deepEqual([record.after.a, record.after.y], [0x03, 0x80]);
      } else if (pc === 0xb7b5) {
        assert.ok(trace.matches({ jumpFrom: 0x03d9, target: pc }));
        assert.equal(record.after.sp, record.before.sp);
      } else if (pc === 0x0307) {
        assert.ok(trace.matches(read));
        assert.equal(record.after.flags.c, false);
        const completed = activity.latestData!;
        assert.deepEqual([completed.field!.track, completed.field!.physicalSector, completed.field!.sector], [18, 3, 6]);
        assert.deepEqual(completed.field!.bytes, trace.reads.at(-1)!.bytes);
        assert.equal(completed.position, 0x061a, "Last data check is the checksum actually consumed by RWTS");
        assert.equal(completed.caller.space, "ram");
        assert.deepEqual(completed.instruction, [0xbc, 0x8c, 0xc0], "RWTS used LDY $C08C,X with slot offset $60");
        assert.equal(completed.caller.address, 0xb925);
        assert.equal(completed.value, guest.machine.disk.inspectMedium()!.inspectTrack(18)[0x061a]);
        assert.ok(activity.sectors(18)[3]!.addresses > 0);
        assert.ok(activity.sectors(18)[3]!.data > 0);
      } else return;
      stops.push(pc);
    });
    assert.deepEqual(stops, [0x03d9, 0xb7b5, 0x0307]);
    const expected = [...selected.disk.exportImage().subarray(0x12600, 0x12700)];
    assert.deepEqual(trace.reads, [{ ...read, number: 1, bytes: expected }]);
    assert.deepEqual(Array.from({ length: 256 }, (_, i) => ram.read(0x2100 + i)), expected);
    const before = guest.machine.snapshot();
    const field = inspectDos33Track(guest.machine.disk.inspectMedium()!.inspectTrack(18))[3]!;
    assert.deepEqual([field.addressOffset, field.dataOffset, field.volume, field.track, field.physicalSector, field.sector, field.checksum],
      [0x04ad, 0x04c1, 254, 18, 3, 6, 0xef]);
    assert.ok(field.addressValid);
    assert.deepEqual(field.bytes, trace.reads[0]!.bytes);
    assert.deepEqual(guest.machine.snapshot(), before, "Encoded inspection never consumes a byte or changes the machine");
    assert.match(dos.screen(), /\*$/);
  });
  await t.test("RUN COLOR DEMO matches its catalogue name, executes the on-disk tokens and clears the first visible cell", () => {
    const demo = createApple2Session(rom.image);
    demo.restore(session.snapshot()); // Keep the first prompt and its DOS banner for the screen comparison.
    const dos = dosTerminal(demo), { machine } = demo, trace = createDos33ReadTrace();
    const image = selected.disk.exportImage();
    const catalogue = { catalogueName: "COLOR DEMO", address: 0xb50e, value: 0x81 };
    const token = { kind: "read", address: 0x8e82, value: 0x4e } as const;
    const cell = { page: 1, textCell: [0, 0], before: 0xc4, after: 0xa0 } as const;
    let matches = 0, executing = false, cleared = false;
    const writes: Apple2MemoryChange[] = [];
    const detach = machine.ram.observeWrites(w => { if (executing && !cleared) writes.push({ ...w, region: "ram" }); });
    let menu: string;
    try {
      menu = dos.command("RUN COLOR DEMO", undefined, record => {
        trace.observe(machine, record, writes);
        if (record.after.pc === 0xabb5 && trace.matches(catalogue)) {
          const read = trace.reads.at(-1)!;
          assert.deepEqual([read.track, read.sector, read.buffer], [17, 14, 0xb4bb]);
          assert.deepEqual(read.bytes.slice(0x51, 0x51 + 35), [...image.slice(0x11e51, 0x11e51 + 35)]);
          assert.deepEqual(read.bytes.slice(0x51, 0x54), [28, 15, 0x81]);
          matches++;
        }
        if (record.after.pc === 0xe686 && trace.matches(token)) {
          assert.equal(matches, 2); // DOS reopens the file after entering Integer BASIC.
          assert.equal(apple2DebugLocation(machine).space, "lc-upper");
          const reads = trace.reads.slice(-9);
          assert.deepEqual(reads.map(r => [r.track, r.sector, r.buffer]),
            Array.from({ length: 9 }, (_, i) => [28, 15 - i, i === 0 ? 0x9700 : 0x9600]));
          const data: number[] = [];
          for (const [i, r] of reads.slice(1).entries()) {
            const [track, sector] = reads[0]!.bytes.slice(12 + i * 2, 14 + i * 2);
            const offset = (track! * 16 + sector!) * 256;
            assert.deepEqual(r.bytes, [...image.subarray(offset, offset + 256)]);
            data.push(...r.bytes);
          }
          assert.deepEqual(data.slice(0, 6), [0x81, 0x07, 0x47, 30, 0, 0x4e]);
          assert.deepEqual(Array.from({ length: 1921 }, (_, i) => machine.ram.read(0x8e7f + i)), data.slice(2, 1923));
          assert.equal(record.after.a, 0x4e);
          assert.equal(executing, false);
          executing = true;
        }
        if (executing && !cleared) {
          assert.deepEqual(machine.video.snapshot(), { text: true, mixed: false, page2: false, hires: false });
          if (writes.some(w => w.address >= 0x400 && w.address < 0x800 && w.before !== w.after)) {
            assert.deepEqual([record.before.pc, record.after.pc], [0xfca0, 0xfca2]);
            assert.equal(apple2DebugLocation(machine).space, "lc-upper");
            assert.ok(trace.matches(cell));
            assert.match(dos.screen(), /^OS VERSION 3\.3/); // screen() trims the newly leading space.
            cleared = true;
          }
        }
        writes.length = 0;
      });
    } finally { detach(); }
    assert.ok(cleared);
    assert.match(menu, /APPLE DEMONSTRATION PROGRAMS[\s\S]+WHICH WOULD YOU LIKE\?$/);
    traceKaleidoscope(demo, createApple2Session(rom.image));
    assert.match(dos.command(""), /WHICH WOULD YOU LIKE\?$/);
    dos.command("5");
    assert.match(dos.command("LIST 30"), /30 DIM A\$\(40\)/);
    assert.match(dos.command("LIST 200"), /200 TEXT\s*:\s*CALL C/);
    assert.deepEqual(machine.disk.exportImage(), image);
  });
  await t.test("INT and FP select different instructions at $E000 while preserving the loaded bytes", () =>
    traceInterpreterSwitches(terminal, interpreter.files));
  await t.test("BSAVE a 300-byte binary, cold-boot its export, BLOAD every byte and trace the BRUN handoff", async () => {
    // Fork the booted Master at its prompt. The experiment gets its own writable disk.
    const working = createApple2Session(rom.image);
    working.restore(session.snapshot());
    working.machine.disk.insert(new Dos33Disk(selected.disk.exportImage(), { writable: true }));
    const source = dosTerminal(working);
    const section = chapter.split("## Following a DOS binary into execution\n")[1]!.split("\n## ")[0]!;
    const recipe = section.match(/^```text\n([\s\S]*?)\n```$/m);
    assert.ok(recipe, "Run the BSAVE recipe published in the Apple II chapter");
    for (const line of recipe[1]!.split("\n")) source.command(line, 20_000_000);
    assert.match(source.cataloguePages().join("\n"), /^ *B 003 BEACON$/m);

    const expected = Uint8Array.from({ length: 300 }, (_, i) => i & 0xff);
    expected.set([0xad, 0x2b, 0x61, 0x8d, 0x94, 0x07, 0x60]); expected[299] = 0xaa;
    const exported = working.machine.disk.exportImage();
    assert.deepEqual([...exported.slice(0xc60c, 0xc610)], [12, 5, 12, 4]);
    assert.deepEqual([...exported.slice(0xc500, 0xc504)], [0, 0x60, 0x2c, 1]);
    assert.deepEqual(exported.slice(0xc504, 0xc600), expected.slice(0, 252));
    assert.deepEqual(exported.slice(0xc400, 0xc430), expected.slice(252));

    const mounted = await readApple2Disk(file(exported, "BEACON.dsk"), media.disk, "read-only");
    const guest = createApple2Session(rom.image, { bootstrap, image: mounted.disk });
    const cold = dosTerminal(guest);
    cold.bootToPrompt();
    const { ram } = cold.machine;
    const payload = () => Uint8Array.from({ length: 300 }, (_, i) => ram.read(0x6000 + i));
    const search = [[17, 0, 0xb3bb], ...[15, 14, 13, 12].map(s => [17, s, 0xb4bb]), [12, 6, 0x9700]];
    const entry = { jumpFrom: 0xa394, indirect: 0xaa72, target: 0x6000 };
    for (const command of ["BLOAD", "BRUN"]) {
      const load = watchBload(guest, { name: "BEACON", offset: 0x12f, index: 12 * 16 + 4, value: 0xaa,
        header: 0x6000, base: 0x6000, buffer: 0x962f, sourcePc: 0xacad, pc: 0xaca3 });
      const trace = load.files.rwts;
      // No expected byte is present before either command. Guard the exact range.
      expected.forEach((b, i) => ram.write(0x6000 + i, b ^ 0xff));
      ram.write(0x5fff, 0x55); ram.write(0x612c, 0x77);
      const programSteps: number[][] = [], copies: number[][] = [];
      let handoffs = 0;
      const text = cold.command(command + " BEACON", undefined, record => {
        load.observe(record);
        const pc = record.before.pc;
        if (pc === 0xaca3) {
          const dest = record.accesses.find(a => a.kind === "write" && a.address >= 0x6000 && a.address < 0x612c);
          if (dest) copies.push([dest.address, dest.value, trace.reads.at(-1)!.sector]);
        }
        if (trace.matches(entry)) {
          handoffs++;
          assert.deepEqual(payload(), expected);
          assert.deepEqual([ram.read(0xaa72), ram.read(0xaa73)], [0, 0x60]);
        }
        if (pc >= 0x6000 && pc < 0x612c) programSteps.push([pc, record.after.pc]);
      });
      await load.replay(rom.image, media, expected);
      assert.deepEqual(trace.reads.map(r => [r.track, r.sector, r.buffer]),
        [...search, ...search, [12, 5, 0x9600], [12, 4, 0x9600]]);
      for (const { track, sector, bytes } of trace.reads) {
        const offset = (track * 16 + sector) * 256;
        assert.deepEqual(bytes, [...exported.slice(offset, offset + 256)]);
      }
      assert.deepEqual(copies, Array.from(expected, (b, i) => [0x6000 + i, b, i < 252 ? 5 : 4]));
      assert.deepEqual(payload(), expected);
      assert.deepEqual([ram.read(0x5fff), ram.read(0x612c)], [0x55, 0x77]);
      assert.ok(text.endsWith("]"));
      if (command === "BLOAD") {
        assert.equal(handoffs, 0); assert.deepEqual(programSteps, []);
      } else {
        assert.equal(handoffs, 1);
        assert.deepEqual(programSteps, [[0x6000, 0x6003], [0x6003, 0x6006], [0x6006, 0xa17d]]);
        assert.equal(ram.read(0x0794), 0xaa); assert.match(text, /^ {20}\*$/m);
      }
    }
    assert.deepEqual(cold.machine.disk.exportImage(), exported);
  });

  const pages = terminal.cataloguePages(), catalogue = pages.join("\n");
  assert.ok(pages.length > 1);
  assert.match(catalogue, /\*A 006 HELLO/); assert.match(catalogue, /\*A 009 COLOR DEMOSOFT/);
  command("NEW"); command("LOAD HELLO"); command("LIST");
  assert.match(screen(), /200\s+VTAB 10/);
  assert.match(screen(), /BLOAD INTBASIC,A\$D000/);
  for (const line of ["NEW", "20 END", "10 PRINT 2+3", "LIST", "RUN"]) command(line);
  assert.match(screen(), /\n10\s+PRINT 2\s*\+\s*3\n20\s+END/);
  assert.match(screen(), /\]RUN\n5\n/);
  command("SAVE TEST"); assert.match(screen(), /WRITE PROTECTED/);
  assert.deepEqual(machine.disk.snapshot().media, original);

  await t.test("DOS runs ANSWER from a fresh export and can save another file on the restored writable disk", async t => {
    const master = selected.disk.exportImage();
    assert.doesNotMatch(catalogue, /\bANSWER$/m);
    const working = await readApple2Disk(file(master, "dos33-master.dsk"), media.disk, "writable-copy");
    machine.disk.insert(working.disk);
    command("NEW"); command("10 PRINT 6*7");
    const writes: Dos33SectorWrite[] = [];
    const detach = working.disk.observeWrites(write => writes.push(write));
    const files = createApple2DiskTrace();
    files.setPoints([{ name: "ANSWER", offset: 6, direction: "write", enabled: true }]);
    files.connect(machine);
    session.send(apple2Input("SAVE ANSWER\n"));
    // The fourth field writes the program. Only the fifth links it to the file on disk.
    let data: ReturnType<typeof session.snapshot> | undefined, midway: typeof data;
    const hits: number[][] = [];
    for (let i = 0; i < 15_000_000; i++) {
      const record = session.step();
      assert.equal(record.outcome, "executed");
      const hit = files.observe(machine, record);
      if (hit) {
        assert.ok(hit.pending && hit.index !== undefined);
        hits.push([writes.length, record.before.pc, record.after.pc, hit.index, hit.address!, hit.value]);
      }
      if ((writes.length === 3 || writes.length === 4) && record.accesses.some(a => a.address === 0xc0ec)
        && machine.disk.inspect().q7 && machine.disk.snapshot().shifted?.length === 100) {
        if (writes.length === 3) { data = session.snapshot(); continue; }
        midway = session.snapshot(); break;
      }
    }
    assert.deepEqual(hits, [[4, 0xb8b1, 0xb8b4, 0xc5, 0x9606, 0xba]]);
    assert.ok(data);
    const replay = createApple2Session(rom.image);
    replay.restore(data);
    files.connect(replay.machine, true);
    for (let i = 0; i < 100_000 && !files.hit; i++) files.observe(replay.machine, replay.step());
    const hit = files.hit;
    assert.ok(hit?.pending);
    assert.deepEqual([hit.record.before.pc, hit.record.after.pc, hit.index, hit.address, hit.value], hits[0]!.slice(1));
    assert.ok(midway, "DOS must reach the middle of its fifth sector write");
    terminal.waitForInput(20_000_000);
    detach();
    assert.deepEqual(writes.map(w => [w.track, w.sector]), [[17, 0], [17, 12], [12, 6], [12, 5], [12, 6], [17, 0], [17, 12]]);
    assert.deepEqual(writes.filter(w => w.sector === 6).map(w => w.bytes.slice(12, 14)), [[0, 0], [12, 5]]);
    const complete = machine.disk.exportImage();

    await t.test("restoration finishes the pending write and power loss keeps the earlier one-sector catalogue entry", async () => {
      const saved = await encodeApple2SavedState({ machine: "apple2-plus", name: "Writing the T/S list", diskName: working.name,
        savedAt: new Date().toISOString(), flash: false, state: midway });
      const { session: resumed } = await prepareApple2SavedState(saved, rom.image, media);
      const tail: Dos33SectorWrite[] = [];
      resumed.machine.disk.inspectMedium()!.observeWrites(write => tail.push(write));
      dosTerminal(resumed).waitForInput(20_000_000);
      assert.deepEqual(tail, writes.slice(4));
      assert.deepEqual(resumed.machine.disk.exportImage(), complete);

      const { session: cut } = await prepareApple2SavedState(saved, rom.image, media);
      cut.powerOn();
      assert.equal(cut.machine.disk.snapshot().shifted, undefined);
      const partial = cut.machine.disk.exportImage();
      assert.deepEqual(partial.slice(0xc500, 0xc600), complete.slice(0xc500, 0xc600), "The program data was already written");
      assert.deepEqual([...partial.slice(0xc60c, 0xc60e)], [0, 0], "The list does not yet point to the program data");
      const cold = dosTerminal(cut);
      cold.bootToPrompt();
      traceAnswer(cold, partial, false);
      assert.match(cold.cataloguePages().join("\n"), /^ *A 001 ANSWER$/m);
    });
    const listing = terminal.cataloguePages().join("\n");
    assert.match(listing, /^ *A 002 ANSWER$/m);

    function loadAndRun(dos: ReturnType<typeof dosTerminal>): void {
      dos.command("NEW");
      assert.match(dos.command("LIST"), /\]LIST\n+\]$/);
      dos.command("LOAD ANSWER");
      assert.match(dos.command("LIST"), /\]LIST\n+10\s+PRINT\s*6\s*\*\s*7\n+\]$/);
      assert.match(dos.command("RUN"), /\]RUN\n42\n+\]$/);
    }
    loadAndRun(terminal);
    const exported = machine.disk.exportImage();
    assert.equal(exported.length, Dos33Disk.size);
    assert.notDeepEqual(exported, master);
    assert.deepEqual(selected.disk.exportImage(), master);
    const checkpoint = await encodeApple2SavedState({ machine: "apple2-plus", name: "With ANSWER", diskName: working.name,
      savedAt: new Date().toISOString(), flash: false, state: session.snapshot() });
    session.eject();
    const restored = await prepareApple2SavedState(checkpoint, rom.image, media);
    assert.equal(restored.diskName, working.name);
    assert.deepEqual(restored.session.machine.disk.exportImage(), exported);
    const restoredDos = dosTerminal(restored.session);
    restoredDos.command("SAVE RESTORED", 20_000_000);
    const restoredListing = restoredDos.cataloguePages().join("\n");
    for (const name of ["ANSWER", "RESTORED"]) assert.match(restoredListing, new RegExp(`^ *A 002 ${name}$`, "m"));

    const downloaded = await readApple2Disk(file(exported, "dos33-master-saved.dsk"), media.disk, "read-only");
    const fresh = dosTerminal(createApple2Session(rom.image, { bootstrap, image: downloaded.disk }));
    fresh.bootToPrompt();
    traceAnswer(fresh, exported, true);
  });

  await t.test("DOS RWTS writes track 18 sector 6, reads it back, and changes only $12600–$126FF in the export", () => {
    const master = selected.disk.exportImage();
    machine.disk.insert(new Dos33Disk(master, { writable: true }));
    const put = (address: number, bytes: ArrayLike<number>) => {
      for (let i = 0; i < bytes.length; i++) machine.ram.write(address + i, bytes[i]!);
    };
    // CALL 768 enters a guest loop: LDA #$03, LDY #$80, JSR RWTS, JMP $0300.
    // Observe each return before the JMP and supply the next request in the same IOB.
    put(0x300, [0xa9, 3, 0xa0, 0x80, 0x20, 0xd9, 3, 0x4c, 0, 3]);
    put(0x380, [1, 0x60, 1, 0, 18, 6, 0xa0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    put(0x3a0, [0, 1, 0xef, 0xd8]); // Device characteristics for a Disk II.
    session.send(apple2Input("CALL 768\n"));
    function rwts(operation: number, bufferPage: number): void {
      machine.ram.write(0x389, bufferPage); machine.ram.write(0x38c, operation);
      for (let i = 0; i < 2_000_000; i++) {
        const { after, outcome } = session.step();
        assert.equal(outcome, "executed");
        if (after.pc === 0x307) {
          assert.equal(after.flags.c, false, `RWTS error ${machine.ram.read(0x38d)}`); return;
        }
      }
      assert.fail("RWTS did not return to the guest caller");
    }
    const payload = Uint8Array.from({ length: 256 }, (_, i) => i ^ 0x53);
    put(0x2000, payload);
    rwts(2, 0x20); // Write from $2000.
    put(0x2100, payload.map(byte => byte ^ 0xff));
    rwts(1, 0x21); // Read into a different buffer through the same DOS entry point.
    const buffer = (address: number) => Uint8Array.from({ length: 256 }, (_, i) => machine.ram.read(address + i));
    assert.deepEqual(buffer(0x2100), payload);
    assert.deepEqual(inspectDos33Track(machine.disk.inspectMedium()!.inspectTrack(18))[3]!.bytes, [...payload]);

    const expected = master.slice();
    expected.set(payload, 0x12600); // DOS-order file offset: (18 × 16 + 6) × 256.
    const exported = machine.disk.exportImage();
    assert.deepEqual(exported, expected);
    assert.deepEqual(selected.disk.exportImage(), master);
    machine.disk.insert(new Dos33Disk(exported));
    put(0x2200, payload.map(byte => byte ^ 0xff));
    rwts(1, 0x22);
    assert.deepEqual(buffer(0x2200), payload);
  });
  machine.disk.insert(selected.disk);
  const before = machine.disk.snapshot(); session.reset(); assert.deepEqual(machine.disk.snapshot(), before);
  session.powerOn();
  assert.equal(session.machine.disk.inspect().position, 0);
  assert.equal(session.machine.disk.inspect().halfTrack, 0);
  assert.equal(session.machine.disk.inspect().motor, false);
  assert.deepEqual(session.machine.disk.snapshot().media, original);
  session.eject();
  assert.equal(session.machine.disk.inspect().loaded, false);
  session.powerOn(); assert.equal(session.machine.disk.inspect().installed, false, "Fresh power-on without media is ROM-only");
});
