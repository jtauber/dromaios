import assert from "node:assert/strict";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { idlePointer, queueMacButton } from "../../../site/interactive/mac128k-pointer.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { macSession, sha256, type BootSession } from "./mac-128k-session.js";

type Step = ReturnType<Mac128kSession["step"]>;

function advance(lab: Mac128kSession, count: number, observe?: (record: Step) => void) {
  for (let i = 0; i < count; i++) {
    const record = lab.step();
    observe?.(record);
  }
}

function reach(lab: Mac128kSession, pc: number) {
  for (let i = 0; i < 5_000_000; i++) {
    const record = lab.step();
    if (record.after.pc === pc) return record.after;
  }
  assert.fail(`Note Pad did not reach $${pc.toString(16)}`);
}

function findFileInfo(lab: Mac128kSession, long: (at: number) => number, name: (at: number) => string) {
  for (let i = 0; i < 5_000_000; i++) {
    const { before, instruction } = lab.step();
    if (instruction?.bytes[0] === 0xa0 && instruction.bytes[1] === 0x0c
      && name(long(before.a0 + 18) & 0xffffff) === "Note Pad File") return before;
  }
  assert.fail("The accessory did not look up Note Pad File");
}

function click(lab: Mac128kSession, x: number, y: number) {
  queueMacButton(lab.pointer, { x, y }, true);
  queueMacButton(lab.pointer, { x, y }, false);
}

function openNotePad(lab: Mac128kSession, disk: Buffer) {
  const { word, long, pascalString } = macSession(lab.board!);
  const desktop = long(0x9d6);

  advance(lab, 400_000);
  queueMacButton(lab.pointer, { x: 20, y: 10 }, true); // Pull down the Apple menu.
  advance(lab, 500_000);
  lab.pointer.target = { x: 62, y: 91 };
  advance(lab, 250_000);
  queueMacButton(lab.pointer, lab.pointer.target, false);

  const accessory = reach(lab, 0x40f1c4); // _OpenDeskAcc calls _Open.
  assert.equal(pascalString(long(accessory.a0 + 18)), "\0Note Pad");
  // The DRVR travels with the System file. Find its own file lookup even if it moved in the heap.
  const info = findFileInfo(lab, long, pascalString);
  const driver = info.a2 & 0xffffff;
  assert.equal(info.pc, driver + 0x50);
  const open = reach(lab, driver + 0x60), pb = open.a0;
  assert.equal(word(open.pc), 0xa000);
  assert.equal(lab.board!.ram.read(pb + 27), 0); // Default permission.
  assert.equal(reach(lab, driver + 0x62).d0, 0);
  const ref = word(pb + 24), fcb = long(0x34e) + ref, vcb = long(fcb + 20);
  assert.equal(ref, 0x5c);
  const entry = 0x8ec;
  assert.equal(disk.subarray(entry + 51, entry + 51 + disk[entry + 50]!).toString("latin1"), "Note Pad File");
  assert.deepEqual([long(fcb), word(fcb + 6), long(fcb + 8)],
    [disk.readUInt32BE(entry + 18), disk.readUInt16BE(entry + 22), disk.readUInt32BE(entry + 24)]);
  const start = word(vcb + 36) * 512 + (word(fcb + 6) - 2) * long(vcb + 28);
  assert.equal(start, 0x35c00);
  assert.deepEqual(disk.subarray(start + 256, start + 512), Buffer.alloc(256));

  const setEOF = reach(lab, driver + 0x6e);
  assert.deepEqual([word(setEOF.pc), word(pb + 24), long(pb + 28), long(fcb + 8)], [0xa012, ref, 2048, 2048]);
  const check = reach(lab, 0x403ed2);
  assert.deepEqual([check.a2, word(vcb + 18), check.d0 | 0], [vcb, 0x00c0, -44]);
  assert.equal(lab.step().after.flags.n, true);
  assert.equal(lab.step().after.pc, 0x403eda);
  assert.equal(reach(lab, driver + 0x70).d0 | 0, -44);
  assert.equal(word(pb + 16), 0xffd4);
  const readOnly = reach(lab, driver + 0x86).a1 + 9;
  lab.step();
  assert.equal(lab.board!.ram.read(readOnly), 1);
  advance(lab, 1_500_000);
  assert.notEqual(long(0x9d6), desktop);
  click(lab, 115, 279); // Page two is empty.
  advance(lab, 750_000);
  click(lab, 177, 111);
  advance(lab, 200_000);
  return { driver, ref, readOnly, desktop };
}

function typeHello(lab: Mac128kSession, driver: number, editable: boolean) {
  const board = lab.board!;
  const { word, long } = macSession(board);
  const keys: number[] = [];
  let beeps = 0, edits = 0;
  function observeKey({ before }: Step) {
    switch (before.pc - driver) {
      case 0x378: // Key event delivered to the accessory.
        assert.equal(word(before.a2), 3);
        keys.push(long(before.a2 + 2) & 255);
        break;
      case 0x3ae: beeps++; break; // _SysBeep
      case 0x39a: edits++; break; // _TEKey
    }
  }
  for (const code of [0x09, 0x1d, 0x4b, 0x4b, 0x3f]) {
    board.via.setKey(code, true);
    advance(lab, 25_000, observeKey);
    board.via.setKey(code, false);
    advance(lab, 240_000, observeKey); // Allow the ten-tick beep to finish.
  }
  assert.equal(String.fromCharCode(...keys), "hello");
  assert.deepEqual([beeps, edits], editable ? [0, 5] : [5, 0]);
  const screen = renderMac128kScreen(board);
  // Crop the five glyphs independently of the mouse pointer and blinking caret.
  const letters = Buffer.concat(Array.from({ length: 8 }, (_, y) => {
    const start = (82 + y) * 512 + 110;
    return screen.subarray(start, start + 28);
  }));
  if (editable) assert.equal(sha256(letters), "48d7fd8b425b330169e73aabc3c3779a195b993ab7f75d90fe09e77eed6031d0");
  else assert.ok(letters.every(pixel => pixel === 255));
}

function closeNotePad(lab: Mac128kSession, pad: ReturnType<typeof openNotePad>, edited: boolean) {
  const { word, long, bytes } = macSession(lab.board!);
  const { driver, ref, desktop } = pad;
  click(lab, 113, 60); // The window's close box.
  const calls: string[] = [];
  advance(lab, 1_200_000, ({ before, instruction }) => {
    const pc = before.pc, a0 = before.a0;
    if (instruction?.bytes[1] === 3 && (instruction.bytes[0] === 0xa0 || instruction.bytes[0] === 0xa4)) {
      calls.push("write");
      assert.deepEqual([pc, word(a0 + 24), word(a0 + 44), long(a0 + 46), long(a0 + 36)],
        [driver + 0x7d4, ref, 1, 256, 256]); // fsFromStart, second page.
      const page = Buffer.alloc(256);
      page.write("hello");
      assert.deepEqual(bytes(long(a0 + 32) & 0xffffff, 256), page);
    }
    if (pc === driver + 0x7d6) {
      assert.deepEqual([before.d0 | 0, word(a0 + 16)], [-44, 0xffd4]);
      calls.push("write protected");
    }
    if (pc === driver + 0xbe || pc === driver + 0x1fc) {
      assert.deepEqual([before.d0, word(a0 + 16), word(a0 + 24)], [0, 0, ref]);
      calls.push(pc === driver + 0xbe ? "flushed" : "closed");
    }
  });
  assert.deepEqual(calls, edited ? ["write", "write protected", "flushed", "closed"] : ["flushed", "closed"]);
  assert.equal(long(0x9d6), desktop);
}

/** Use the laboratory's input path on a copy of the just-booted Finder desktop. */
export function verifyNotePad(session: BootSession, disk: Buffer) {
  const lab = new Mac128kSession();
  lab.rom = { name: "mac128.rom", image: session.firmware };
  lab.restore({ version: 1, hardware: session.machine.snapshot(), diskName: "system1.img",
    framePhase: session.phase(), pointer: idlePointer() });
  const pad = openNotePad(lab, disk);
  const pageTwo = lab.capture();
  for (const editable of [false, true]) {
    lab.restore(pageTwo);
    // In the diagnostic replay only the accessory's private byte changes. The volume stays protected.
    if (editable) lab.board!.ram.write(pad.readOnly, 0);
    typeHello(lab, pad.driver, editable);
    closeNotePad(lab, pad, editable);
    assert.deepEqual(Buffer.from(lab.board!.iwm.snapshot().disk!), disk);
  }
}
