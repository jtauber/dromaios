import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectMacWindows, macStorage } from "../../../site/interactive/mac128k-inspection.js";
import { createInstructionDebugger } from "../../../site/interactive/instruction-debugger.js";
import { inspectMacTrapArguments, inspectMacTrapReturn, macToolboxBreakpoint } from "../../../site/interactive/mac128k-toolbox.js";
import { finderToolbox } from "../../site/mac128k-toolbox-fixture.js";
import { createMacEventStops, macEventCondition } from "../../../site/interactive/mac128k-event-stops.js";
import { queueMacButton } from "../../../site/interactive/mac128k-pointer.js";
import type { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { advance, bootToFinder, click, reach, verifyFindWindow } from "./mac-128k-lab.js";
import { verifyFolderDrag } from "./mac-128k-finder-drag.js";
import { macSession, originalFirmware, systemDisk, systemMedia } from "./mac-128k-session.js";
import { compareResidentResource, inspectMacResources } from "../../../site/interactive/mac-resources.js";
import { inspectMacFont } from "../../../site/interactive/mac-font.js";
import { inspectMfs } from "../../../site/interactive/mfs.js";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";

/** Compare the recorded request with the actual handle QuickDraw dereferences in the drawing loop. */
function openFinderWindow(lab: Mac128kSession, volume: ReturnType<typeof inspectMfs>,
  x: number, y: number, title: string, count: string) {
  const observed = new Set<number>();
  click(lab, x, y, 2);
  advance(lab, 2_000_000, ({ before, after }) => {
    if (before.physicalPc !== 0x40610a) return;
    const entry = lab.calls.history.matching().filter(e => e.inline === 0xa884 || e.inline === 0xa885).at(-1)!;
    const caller = entry.frame.call.caller & 0xffffff;
    const [text, , font, size, style] = entry.arguments.slice(-5);
    const id = caller === 0x114b2 ? 12 : 393;
    const bitmap = compareResidentResource(lab.board!.ram, volume, "System", { type: "FONT", id })!;
    assert.deepEqual([bitmap.handle, bitmap.master, bitmap.mismatch], [before.a2, after.a2, -1]);
    assert.equal(text?.glyphs?.id, id);
    assert.deepEqual([font?.value, size?.value], id === 12 ? ["Chicago", "12 pt (default)"] : ["Geneva", "9 pt"]);
    assert.equal(style?.value, caller === 0x9720 ? "bold" : "plain");
    if (text?.value === `“${caller === 0x9720 ? count : title}”`) observed.add(caller);
  });
  assert.deepEqual(observed, new Set([0x40f7c8, 0x114b2, 0x9720]), "icon label, title and first count");
  const counts = lab.calls.history.matching(0xa884).filter(e => e.frame.call.caller === 0x9720).slice(-3);
  assert.deepEqual(counts.map(e => e.arguments[1]?.slot), [0x198cd, 0x198cd, 0x198cd]);
  assert.deepEqual(counts[0]!.arguments[1]?.glyphs?.bytes, new TextEncoder().encode(count));
}

test("Finder keyboard and mouse gestures from desktop and two-window checkpoints", systemMedia, async t => {
  const disk = systemDisk();
  const lab = bootToFinder(await originalFirmware(), "system1.img", disk);
  advance(lab, 400_000);
  const desktop = lab.capture();
  await t.test("an idle poll returns false and a nullEvent through the original output pointer", () => {
    reach(lab, 0xdcfc);
    lab.step();
    lab.restore(lab.capture());
    const { a7 } = reach(lab, 0x6570);
    const board = lab.board!, { word } = macSession(board);
    assert.deepEqual([board.ram.read(a7), word(0x19b66)], [0, 0]);
    const [result, record] = inspectMacTrapReturn(board, lab.calls.returnedTrap!, a7, finderToolbox);
    assert.deepEqual(result, { name: "_GetNextEvent result", value: "false ($00)", slot: 0x19a34 });
    assert.equal(record?.slot, 0x19b66);
    assert.match(record!.value, /^nullEvent /);
    assert.equal(lab.events.last, undefined);
  });
  await t.test("Finder passes a mask and EventRecord to _GetNextEvent and receives the System Disk click", () => {
    const toolbox = finderToolbox.labels;
    const breakpoint = macToolboxBreakpoint(0xa970, toolbox, () => lab.board!);
    lab.restore(desktop);
    const board = lab.board!, debug = createInstructionDebugger(100_000);
    click(lab, 471, 45);
    reach(lab, 0x400ca2); // An idle vertical blank branches around _PostEvent to $400CA4.
    let cpu = reach(lab, 0x400ca4); // Read queued event, after the ROM posts the press.
    const location = () => macStorage(cpu.pc, board.via.overlay());
    for (let i = 0; !debug.beforeStep(location, breakpoint); i++) {
      assert.ok(i < 100_000, "Finder must call _GetNextEvent");
      cpu = lab.step().after;
    }
    assert.deepEqual(debug.stop, { kind: "breakpoint", location: { space: "ram", address: 0xdcfc }, detail: "_GetNextEvent $AD70 (auto-pop)" });
    const { word, long } = macSession(board);
    const buffer = long(cpu.a7 + 4);
    assert.deepEqual([long(cpu.a7), buffer, word(cpu.a7 + 8)], [0x6570, 0x19b66, 0xffff]);
    assert.equal(buffer, cpu.a6 - 16);
    const record = lab.step(), frame = lab.calls.frames.at(-1)!;
    assert.deepEqual(record.instruction?.bytes, [0xad, 0x70]);
    assert.deepEqual([frame.call.trapOpcode, frame.call.entry, frame.call.returnPc], [0xad70, 0x401018, 0x6570]);
    lab.calls.stepOut(board, debug, frame, toolbox);
    cpu = record.after;
    while (!debug.beforeStep(location, breakpoint)) {
      cpu = lab.step().after; debug.observeBoundary();
    }
    assert.deepEqual([debug.stop?.kind, cpu.pc], ["out", 0x6570]);
    assert.equal(board.ram.read(cpu.a7), 1, "the Pascal Boolean result is true");
    assert.deepEqual([word(buffer), word(buffer + 10), word(buffer + 12)], [1, 45, 471]);
    assert.deepEqual(inspectMacTrapReturn(board, lab.calls.returnedTrap!, cpu.a7, finderToolbox), [
      { name: "_GetNextEvent result", value: "true ($01)", slot: 0x19a34 },
      { name: "theEvent", value: "mouseDown (471,45)", slot: buffer },
    ]);
    assert.deepEqual(lab.events.last, { address: buffer, returnPc: 0x6570, kind: 1, message: 0,
      ticks: long(buffer + 6), x: 471, y: 45, modifiers: word(buffer + 14) });
    assert.deepEqual(lab.step().instruction?.bytes, [0x1e, 0x1f]);
    assert.equal(lab.calls.returnedTrap, undefined);
  });
  lab.restore(desktop);
  await t.test("Command-I delivers its keyDown before Finder opens Get Info", () => {
    click(lab, 471, 45); advance(lab, 400_000);
    lab.board!.via.setKey(0x6f, true);
    reach(lab, 0x40164a); lab.step(); // Command is now in the guest KeyMap.
    lab.board!.via.setKey(0x45, true);
    reach(lab, 0x40163e); // The ROM has posted I down.
    lab.board!.via.setKey(0x45, false);
    const choice = reach(lab, 0x6896), { long } = macSession(lab.board!);
    const address = 0x19b66;
    assert.deepEqual(lab.events.last, { address, returnPc: 0x6570, kind: 3, message: 0x2269,
      ticks: long(address + 6), x: 471, y: 45, modifiers: 0x180 });
    assert.equal(long(choice.a7), 0x00020003);
    reach(lab, 0x40bdf2); advance(lab, 1_100_000);
    assert.equal(inspectMacWindows(lab.board!).windows[0]?.title, "Information about System Disk");
  });
  const volume = inspectMfs(disk);
  await t.test("QuickDraw makes the 2 in 2 items bold from the plain Geneva 9 bitmap", () => {
    lab.restore(desktop);
    click(lab, 471, 45, 2);
    const draw = reach(lab, 0x9720);
    const board = lab.board!, { word, long, pascalString } = macSession(board);
    const pen = () => [word(0x19d08 + 50), word(0x19d08 + 48)];
    assert.equal(pascalString(long(draw.a7)), "2 items");
    assert.deepEqual([board.ram.read(0x19d4e), pen()], [1, [6, 12]]);
    const before = renderMac128kScreen(board);
    const system = volume.files.find(file => file.name === "System")!;
    const resource = inspectMacResources(volume.readFork(system.resource)).get("FONT")!.resources.get(393)!;
    const font = inspectMacFont(resource.payload), glyph = font.glyph(0x32);
    assert.deepEqual([glyph.row(3).offset, ...glyph.row(3).bytes], [0x159, 0x72, 0xe7]);
    const row = reach(lab, 0x406478, 1000, cpu => (cpu.a4 & 0xffffff) === 0x13156);
    assert.equal(row.a4, long(0x6230) + glyph.row(3).offset - 1);
    assert.equal(lab.step().after.d0, 0x0172e70b);
    advance(lab, 3); // Shift, mask and OR into the temporary bitmap.
    assert.equal(word(0x1966c), 0x70);

    const bold = reach(lab, 0x4064d2, 1500, cpu => cpu.a0 === 0x1966c);
    assert.equal(bold.d0, long(bold.a0) >>> 1);
    assert.equal(word(0x1966c), 0x70);
    lab.step();
    assert.equal(word(0x1966c), 0x78);
    const paint = reach(lab, 0x4075ba, 1500, cpu => cpu.a5 === 0x1b240);
    assert.deepEqual([paint.d0, word(paint.a5)], [0x78, 0x4000]);
    lab.step();
    assert.equal(word(paint.a5), 0x4078);

    reach(lab, 0x9722, 1500);
    const after = renderMac128kScreen(board);
    assert.deepEqual(pen(), [47, 12]);
    assert.equal(after.filter((value, i) => value !== before[i]).length, 114);
    for (let y = 0; y < font.height; y++) {
      for (let x = 0; x <= glyph.width; x++) {
        const ink = (x < glyph.width && glyph.dot(x, y).black) || (x > 0 && glyph.dot(x - 1, y).black);
        assert.equal(after[(42 + y) * 512 + 8 + x], ink ? 0 : 255, `bold 2 at (${x},${y})`);
      }
    }
  });
  lab.restore(desktop);
  assert.equal(lab.events.last, undefined);
  openFinderWindow(lab, volume, 471, 45, "System Disk", "2 items");
  openFinderWindow(lab, volume, 46, 95, "System Folder", "6 items");
  const checkpoint = lab.capture();
  await t.test("a saved System Disk update stop catches delivery before Finder calls _BeginUpdate", () => {
    click(lab, 471, 45, 2);
    const disk = 0x19d08;
    reach(lab, 0xdc6a, 5_000_000, cpu => cpu.a4 === disk);
    const event = lab.events.last;
    assert.ok(event && event.kind === 6 && event.message === disk);
    const stops = createMacEventStops();
    stops.set([{ ...macEventCondition(event, true), enabled: true }]);
    lab.restore(checkpoint);
    click(lab, 471, 45, 2);
    const passed = new Set<number>();
    let hit: string | undefined;
    for (let i = 0; i < 5_000_000 && !hit; i++) {
      const previous = lab.events.last;
      const { after } = lab.step();
      assert.notEqual(after.pc, 0xdc6a, "_BeginUpdate must follow delivery");
      const current = lab.events.last;
      hit = stops.hit(previous, current);
      if (!hit && current && current !== previous) passed.add(current.kind);
    }
    assert.equal(hit, "Delivered updateEvt · window $019D08 · _GetNextEvent returned to $006570");
    assert.deepEqual(passed, new Set([1, 2, 8]), "mouse and activation events ran through");
    const board = lab.board!, cpu = board.cpu.snapshot(), { word, long } = macSession(board);
    assert.equal(cpu.physicalPc, 0x6570);
    assert.deepEqual([board.ram.read(cpu.a7), word(0x19b66), long(0x19b68)], [1, 6, disk]);
    const begin = reach(lab, 0xdc6a, 5_000_000, state => state.a4 === disk);
    assert.equal(inspectMacWindows(lab.board!).windows[0]?.record, disk);
    assert.equal(long(begin.a7 + 4), disk);
  });
  await t.test("the rear window activates and its close can be cancelled or completed", () => {
    lab.restore(checkpoint);
    verifyWindowGesture(lab, "outside");
    lab.restore(checkpoint);
    verifyWindowGesture(lab, "inside");
  });
  lab.restore(checkpoint);
  assert.deepEqual(inspectMacWindows(lab.board!).windows.map(w => w.title), ["System Folder", "System Disk", "Clipboard"]);
  await t.test("dragging System Folder moves its frame on release and repaints the exposed desktop", () => verifyFolderDrag(lab));
});

function verifyWindowGesture(lab: Mac128kSession, release: "inside" | "outside") {
  const history = lab.calls.history;
  assert.deepEqual(history.matching(), []);
  const { bytes, long, word } = macSession(lab.board!);
  const head = 0x9d6, disk = 0x19d08, folder = 0x19db2, clipboard = 0x19c5e;
  const next = 144, hilited = 111;
  const windows = () => {
    const list = inspectMacWindows(lab.board!);
    assert.equal(list.notice, undefined);
    return list.windows.map(({ record, title, visible }) => [record, title, visible]);
  };
  const diskRow = [disk, "System Disk", true], folderRow = [folder, "System Folder", true];
  const hiddenDisk = [disk, "System Disk", false], clipboardRow = [clipboard, "Clipboard", false];
  assert.deepEqual(windows(), [folderRow, diskRow, clipboardRow]);
  const titleHandle = long(disk + 134);
  assert.equal(titleHandle, 0x5fe4);

  // Check the instruction's actual bus writes as well as the resulting list.
  function stepLongStore(address: number, before: number, after: number) {
    assert.equal(long(address), before);
    const writes = lab.step().accesses.flatMap(a => a.kind === "write" ? [[a.address, a.value]] : []);
    assert.deepEqual(writes, [24, 16, 8, 0].map((shift, i) => [address + i, (after >>> shift) & 255]));
    assert.equal(long(address), after);
  }

  const rear = { x: 105, y: 114 }, box = { x: 15, y: 30 };
  click(lab, rear.x, rear.y);
  verifyFindWindow(lab, rear, disk, 3, "inContent");
  const activate = reach(lab, 0x40c262);
  assert.deepEqual([activate.a2, activate.a3, long(disk + next), long(folder + next)], [head, disk, folder, clipboard]);
  stepLongStore(head, folder, disk);
  assert.deepEqual(windows(), [diskRow, folderRow, clipboardRow]);
  reach(lab, 0x6570); // Back in Finder's event loop after the change of focus.
  assert.equal(lab.board!.ram.read(disk + hilited), 0xff);
  assert.equal(lab.board!.ram.read(folder + hilited), 0);

  const recordBeforePress = bytes(disk, 156);
  history.clear();
  queueMacButton(lab.pointer, box, true);
  verifyFindWindow(lab, box, disk, 6, "inGoAway");
  const track = reach(lab, 0xdc62); // _TrackGoAway(point and WindowPtr on the stack).
  assert.deepEqual([word(track.pc), long(track.a7), word(track.a7 + 4), word(track.a7 + 6), long(track.a7 + 8)],
    [0xad1e, 0x66ec, box.y, box.x, disk]);
  assert.deepEqual(inspectMacTrapArguments(lab.board!, word(track.pc), track.a7, finderToolbox), [
    { name: "theWindow", slot: track.a7 + 8, value: "WindowPtr $019D08", target: disk, windowTitle: "System Disk" },
    { name: "thePoint", slot: track.a7 + 4, value: "(15,30)" },
  ]);
  const outside = release === "outside", at = outside ? { x: 70, y: 65 } : box;
  lab.pointer.target = at;
  advance(lab, 200_000); // Let the ROM track the pointer with the button still held.
  assert.deepEqual([word(0x830), word(0x832), lab.board!.ram.read(0x172) & 0x80], [at.y, at.x, 0]);
  queueMacButton(lab.pointer, at, false);
  const tracked = reach(lab, 0x66ec);
  assert.equal(lab.board!.ram.read(tracked.a7), outside ? 0 : 1);
  assert.deepEqual(inspectMacTrapReturn(lab.board!, lab.calls.returnedTrap!, tracked.a7, finderToolbox), [
    { name: "_TrackGoAway result", slot: 0x19a34, value: outside ? "false ($00)" : "true ($01)" },
  ]);
  const decision = lab.step().after;
  assert.deepEqual([decision.pc, decision.d0 & 255, decision.flags.z], [0x66ee, outside ? 0 : 1, outside]);
  const branch = lab.step().after;
  // Finder also hit-tests the cursor at idle. The mouseDown handler resumes at $6618.
  function verifyHistory() {
    const calls = history.matching("windows", true).filter(entry => entry.frame.call.returnPc !== 0x6a02);
    assert.deepEqual(calls.map(({ frame, result }) => [
      frame.call.trapOpcode, frame.call.caller, frame.call.returnPc, frame.status, result[0]?.value,
    ]), [
      [0xad2c, 0xdc7e, 0x6618, "returned", "inGoAway (6)"],
      [0xad1e, 0xdc62, 0x66ec, "returned", outside ? "false ($00)" : "true ($01)"],
      ...(outside ? [] : [[0xa92d, 0x909e, 0x90a0, "returned", undefined]]),
    ]);
    assert.equal(calls[0]?.result[1]?.windowTitle, "System Disk");
    assert.equal(calls[1]?.arguments[1]?.value, "(15,30)");
    if (!outside) assert.equal(calls[2]?.arguments[0]?.windowTitle, "System Disk (hidden)");
  }
  if (outside) {
    assert.equal(branch.pc, 0x66f4);
    assert.equal(lab.step().after.pc, 0x6752);
    reach(lab, 0x6570);
    assert.deepEqual(windows(), [diskRow, folderRow, clipboardRow]);
    assert.deepEqual(bytes(disk, 156), recordBeforePress);
    verifyHistory();
    return;
  }

  assert.equal(branch.pc, 0x66f0);
  assert.equal(lab.step().after.pc, 0x717e); // Finder's close routine.
  const promote = reach(lab, 0x40c262);
  assert.deepEqual([promote.a2, promote.a3], [head, folder]);
  stepLongStore(head, disk, folder);
  assert.deepEqual(windows(), [folderRow, hiddenDisk, clipboardRow]);

  const close = reach(lab, 0x909e);
  assert.deepEqual([word(close.pc), long(close.a7)], [0xa92d, disk]); // _CloseWindow.
  assert.deepEqual(inspectMacTrapArguments(lab.board!, word(close.pc), close.a7, finderToolbox), [
    { name: "theWindow", slot: close.a7, value: "WindowPtr $019D08", target: disk, windowTitle: "System Disk (hidden)" },
  ]);
  const unlink = reach(lab, 0x40b8ee);
  assert.deepEqual([unlink.a0, unlink.a1], [folder, disk]);
  stepLongStore(folder + next, disk, clipboard);
  assert.equal(long(head), folder);
  assert.deepEqual(windows(), [folderRow, clipboardRow]);

  const dispose = reach(lab, 0x40be22);
  assert.deepEqual([word(dispose.pc), dispose.a0], [0xa023, titleHandle]); // _DisposeHandle.
  const mark = reach(lab, 0xda5c);
  assert.equal(mark.a1, disk);
  stepLongStore(disk, 1, 0xffffffff);
  reach(lab, 0x6570);
  verifyHistory();

  click(lab, 471, 45, 2);
  assert.equal(reach(lab, 0x40bdf2).a3, disk); // _NewWindow uses the old slot again.
  advance(lab, 1_100_000);
  assert.deepEqual(windows(), [diskRow, folderRow, clipboardRow]);
  assert.equal(long(disk), 1);
}
