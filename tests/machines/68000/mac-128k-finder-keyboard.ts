import assert from "node:assert/strict";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { restoreMac128k } from "../../../src/machines/68000/mac-128k/checkpoint.js";
import { macSession, sha256, type BootSession } from "./mac-128k-session.js";
import { inspectMacWindows } from "../../../site/interactive/mac128k-inspection.js";

type Session = ReturnType<typeof macSession>;

/** Match the actual SR transfer, including its direction, before the ROM processes the byte. */
function receive(session: Session, code: number, down: boolean) {
  session.machine.via.setKey(code, down);
  const expected = down ? code : code | 0x80;
  let received: number | undefined;
  session.until(0x4015f2, (pc, record) => {
    if (pc === 0x4015c2) {
      const transfer = record.accesses.find(a => a.kind === "read" && a.address === 0xeff5fe);
      assert.ok(transfer && transfer.kind === "read");
      received = transfer.value;
    }
  });
  assert.equal(received, expected);
  assert.equal(session.machine.cpu.snapshot().d0 & 255, expected);
}

function keyDown(session: Session, code: number, message: number, modifiers: number) {
  receive(session, code, true);
  session.until(0x40163c);
  const { a0, d0 } = session.machine.cpu.snapshot();
  assert.deepEqual([a0, d0], [3, message]);
  session.until(0x40163e);
  const tail = session.long(0x150);
  assert.deepEqual([session.word(tail + 6), session.long(tail + 8), session.word(tail + 20)], [3, message, modifiers]);
  session.machine.via.setKey(code, false);
  // Finder dispatches this keyDown after copying the queued record to its own stack.
  session.until(0x6754);
  const event = session.machine.cpu.snapshot().a6 - 16;
  assert.deepEqual([session.word(event), session.long(event + 2), session.word(event + 14)], [3, message, modifiers]);
}

function menuChoice(session: Session) {
  session.until(0x6896);
  return session.long(session.machine.cpu.snapshot().a7);
}

function holdCommand(session: Session) {
  receive(session, 0x6f, true);
  session.until(0x40164a);
  assert.equal(session.machine.cpu.snapshot().a0, 0x17a);
  session.step();
  assert.equal(session.word(0x17a) & 0x8000, 0x8000);
}

const directory = "70951030878113a13d9b31cb85798f27c43fafb1277bd51f8fc3fb8f52b1b3a2";

export function verifyFrontWindow(session: Session, title: string) {
  const { windows, notice } = inspectMacWindows(session.machine);
  assert.equal(notice, undefined);
  assert.deepEqual(windows.map(window => window.record), [0x19d08, 0x19c5e]);
  const handle = session.long(0x19d08 + 134), titleAddress = session.long(handle) & 0xffffff;
  assert.deepEqual(windows[0], { record: 0x19d08, visible: true, handle, titleAddress, title });
  assert.equal(windows[1]!.title, "Clipboard");
  assert.equal(windows[1]!.visible, false);
  assert.equal(session.pascalString(titleAddress), title);
}

function checkWindow(session: Session, title: string) {
  session.until(0x40bdf2);
  assert.equal(session.long(0x9d6), 0x19c5e);
  session.step();
  assert.equal(session.long(0x9d6), 0x19d08);
  for (let i = 0; i < 1_100_000; i++) session.step();
  verifyFrontWindow(session, title);
}

/** Branch three ways from a serialized checkpoint with System Disk selected and Command held. */
export function verifyFinderKeyboard(session: Session, firmware: BootSession["firmware"]) {
  holdCommand(session);
  const held = JSON.stringify({ board: session.machine.snapshot(), phase: session.phase() });
  function restoreHeld() {
    const { board, phase } = JSON.parse(held);
    return macSession(restoreMac128k(firmware, board), phase);
  }
  keyDown(session, 0x3f, 0x1f6f, 0x180);
  assert.equal(menuChoice(session), 0, "the original Finder assigns no shortcut to Open");
  for (let i = 0; i < 150_000; i++) session.step();
  assert.equal(session.long(0x9d6), 0x19c5e);

  const info = restoreHeld();
  keyDown(info, 0x45, 0x2269, 0x180);
  assert.equal(menuChoice(info), 0x00020003, "File → Get Info");
  checkWindow(info, "Information about System Disk");

  const released = restoreHeld();
  assert.equal(released.machine.via.keyHeld(0x6f), true);
  receive(released, 0x6f, false);
  released.until(0x401650);
  assert.equal(released.machine.cpu.snapshot().a0, 0x17a);
  released.step();
  assert.equal(released.word(0x17a) & 0x8000, 0);
  keyDown(released, 0x3f, 0x1f6f, 0x80);
}

/** The variant differs only in the File menu's command key for Open. */
export function verifyFinderOpenShortcut(session: Session) {
  holdCommand(session);
  keyDown(session, 0x3f, 0x1f6f, 0x180);
  assert.equal(menuChoice(session), 0x00020001, "File → Open");
  checkWindow(session, "System Disk");
  assert.equal(sha256(renderMac128kScreen(session.machine)), directory);
}
