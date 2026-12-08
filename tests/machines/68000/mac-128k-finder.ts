import assert from "node:assert/strict";
import { moveMac128kMouse, renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { restoreMac128k } from "../../../src/machines/68000/mac-128k/checkpoint.js";
import { verifyFinderKeyboard, verifyFrontWindow } from "./mac-128k-finder-keyboard.js";
import { macSession, sha256, type BootSession } from "./mac-128k-session.js";

import { periodsSinceMacBlank, macFramePeriods } from "../../../src/machines/68000/mac-128k/timing.js";

type Session = ReturnType<typeof macSession>;
type Direction = Parameters<typeof moveMac128kMouse>[1];

function advance(session: Session, boundaries: number) {
  for (let i = 0; i < boundaries; i++) session.step();
}

function travel(session: Session, direction: Direction, counts: number) {
  // Apply counts between the VBL cursor task's read and reset intervals.
  const phase = () => periodsSinceMacBlank(session.machine.raster);
  advance(session, (1500 - phase() + macFramePeriods) % macFramePeriods);
  for (let i = 0; i < counts; i++) {
    moveMac128kMouse(session.machine, direction);
    advance(session, phase() === 7500 ? macFramePeriods - 6000 : 3000);
  }
  advance(session, 20_000); // Allow the vertical-blank cursor task to draw the last count.
}

function checkPointer(session: Session, x: number, y: number) {
  assert.deepEqual([session.word(0x832), session.word(0x830)], [x, y], "guest Mouse.h and Mouse.v");
}

// Hold the switch across the ROM's sampled debounce interval. Inspect each event
// after _PostEvent returns, while the new record is still at the tail of the queue.
function waitForButtonEvent(session: Session, down: boolean, x: number, y: number) {
  const { long, word } = session;
  let posting = false;
  const events: number[][] = [];
  for (let i = 0; i < 4 * macFramePeriods; i++) {
    const { before, after } = session.step();
    if (before.pc === 0x400ca2 && after.pc === 0x401018) posting = true;
    if (posting && after.pc === 0x400ca4) {
      posting = false;
      const tail = long(0x150);
      events.push([word(tail + 6), word(tail + 18), word(tail + 16), long(tail + 12)]);
    }
  }
  assert.deepEqual(events.map(event => event.slice(0, 3)), [[down ? 1 : 2, x, y]]);
  return events[0]![3]!;
}

function button(session: Session, down: boolean, x: number, y: number) {
  session.machine.via.setMouseButton(down);
  return waitForButtonEvent(session, down, x, y);
}

const screenHash = (session: Session) => sha256(renderMac128kScreen(session.machine));

/** Observe Finder and the Window Manager while leaving input and step timing untouched. */
function traceFinder(session: Session) {
  const presses: number[][] = [], counts: number[] = [], actions: number[][] = [], writes: number[][] = [];
  let head = session.long(0x9d6);
  function step() {
    const record = session.step();
    const { before, after } = record;
    if (before.pc === 0x6570 && (after.d7 & 255) && session.word(before.a6 - 16) === 1) {
      presses.push([session.long(before.a6 - 10), session.word(before.a6 - 4), session.word(before.a6 - 6)]);
    }
    if (before.pc === 0x65f0) counts.push(after.pc);
    if (before.pc === 0x8cd2) actions.push([session.word(before.a5 - 214), after.pc]);
    if (record.accesses.some(a => a.kind === "write" && a.address === 0x9d6)) {
      const next = session.long(0x9d6);
      const stores = record.accesses.flatMap(a => a.kind === "write" ? [[a.address, a.value]] : []);
      assert.deepEqual(stores, [24, 16, 8, 0].map((shift, i) => [0x9d6 + i, next >>> shift & 255]));
      if (before.pc === 0x40bdf2) {
        assert.equal(before.a3, next);
        assert.equal(session.long(next + 144), head, "the directory links back to the Clipboard window");
      }
      writes.push([before.pc, head, next]);
      head = next;
    }
    return record;
  }
  return { session: { ...session, step }, presses, counts, actions, writes };
}

function openAndClose(base: Session) {
  const { session, presses, counts, actions, writes } = traceFinder(base);
  const desktop = session.long(0x9d6);
  const firstDown = waitForButtonEvent(session, true, 471, 45);
  button(session, false, 471, 45);
  assert.equal(session.long(0x9d6), desktop);
  const secondDown = button(session, true, 471, 45);
  button(session, false, 471, 45);
  assert.ok(secondDown > firstDown && secondDown - firstDown <= session.long(0x2f0), "inside the ROM double-click interval");
  advance(session, 1_100_000);
  const directory = session.long(0x9d6);
  assert.notEqual(directory, desktop);
  assert.deepEqual(presses, [[firstDown, 471, 45], [secondDown, 471, 45]], "Finder receives both posted press records");
  assert.deepEqual(counts, [0x65f8, 0x65f2]);
  assert.deepEqual(actions, [[1, 0x8cd4], [2, 0x8c80]]);
  assert.deepEqual(writes, [[0x40bdf2, desktop, directory]]);
  verifyFrontWindow(session, "System Disk");
  // Independent reference frame includes the directory title, both folders and all three header counts.
  assert.equal(screenHash(session), "70951030878113a13d9b31cb85798f27c43fafb1277bd51f8fc3fb8f52b1b3a2", "open System Disk");

  travel(session, "left", 456);
  travel(session, "up", 15);
  checkPointer(session, 15, 30);
  button(session, true, 15, 30);
  button(session, false, 15, 30);
  advance(session, 750_000);
  assert.equal(session.long(0x9d6), desktop);
  assert.deepEqual(writes, [[0x40bdf2, desktop, directory], [0x40b8ee, directory, desktop]]);
  travel(session, "right", 241);
  travel(session, "down", 141);
  checkPointer(session, 256, 171); // Same pointer position as the reference's post-close capture.
  assert.equal(screenHash(session), "65a031630dc4e9c27e36e2538d129edee925ad30174829e70a6b236f7728a436", "closed desktop");
}

function aimAtSystemDisk(session: Session) {
  advance(session, 200_000);
  checkPointer(session, 15, 15);
  // On each axis the first interrupt establishes the ROM's saved RR0. Subsequent edges count motion.
  travel(session, "right", 1 + 456);
  travel(session, "down", 1 + 30);
  checkPointer(session, 471, 45);
}

export function selectSystemDisk(session: Session) {
  aimAtSystemDisk(session);
  button(session, true, 471, 45);
  button(session, false, 471, 45);
  advance(session, 450_000);
  assert.equal(screenHash(session), "b8627319131391a966382b907691193a2a2ccb7932fd9412d4fcfc57baadd2ac");
}

/** Continue the same cold boot that verified the System disk, Finder code and desktop pixels. */
export function verifyFinderMouse(session: BootSession) {
  // A desktop checkpoint from the previous board omitted SCC programming and all three mouse pins.
  const { scc, via, ...earlier } = session.machine.snapshot();
  const { button_down, x2, y2, ...oldVia } = via;
  const migrated = restoreMac128k(session.firmware, { ...earlier, via: oldVia });
  assert.deepEqual(migrated.scc.snapshot(), scc);
  assert.deepEqual(migrated.via.snapshot(), via);
  aimAtSystemDisk(session);
  session.machine.via.setMouseButton(true); // Save before the ROM samples the first press.
  const saved = JSON.stringify(session.machine.snapshot());
  const restore = () => macSession(restoreMac128k(session.firmware, JSON.parse(saved)));

  const { session: single, presses, counts, actions, writes } = traceFinder(restore());
  const desktop = single.long(0x9d6), tick = waitForButtonEvent(single, true, 471, 45);
  button(single, false, 471, 45);
  advance(single, 450_000); // Beyond DoubleTime. No directory should open.
  assert.equal(single.long(0x9d6), desktop);
  assert.deepEqual(presses, [[tick, 471, 45]]);
  assert.deepEqual(counts, [0x65f8]);
  assert.deepEqual(actions, [[1, 0x8cd4]]);
  assert.deepEqual(writes, []);
  assert.equal(screenHash(single), "b8627319131391a966382b907691193a2a2ccb7932fd9412d4fcfc57baadd2ac", "single click");

  verifyFinderKeyboard(single, session.firmware);

  openAndClose(session);
  const replay = restore();
  assert.equal(replay.machine.via.read(0) & 8, 0, "the pending press survived restore");
  openAndClose(replay);
  assert.deepEqual(replay.machine.snapshot(), session.machine.snapshot());
}
