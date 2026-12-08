import assert from "node:assert/strict";
import { inspectMacClipboard, scrapPreview } from "../../../site/interactive/mac128k-clipboard.js";
import { inspectMacWindows } from "../../../site/interactive/mac128k-inspection.js";
import { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { inspectMfs } from "../../../site/interactive/mfs.js";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { advance, click, drag, reach, screenRegion, typeMacKeys } from "./mac-128k-lab.js";
import { macSession } from "./mac-128k-session.js";

type Step = ReturnType<Mac128kSession["step"]>;

/** Finder and MacWrite can load at different addresses when the clipboard is occupied. */
function waitForWindow(lab: Mac128kSession, application: string, title: string) {
  const { pascalString } = macSession(lab.board!);
  for (let i = 0; i < 40_000_000; i++) {
    const { instruction, before } = lab.step();
    if (instruction && before.pc < 0x20000 && (instruction.bytes[0]! & 0xfb) === 0xa9
      && instruction.bytes[1] === 0x70 && pascalString(0x910) === application
      && inspectMacWindows(lab.board!).windows[0]?.title === title) return; // _GetNextEvent
  }
  assert.fail(`${application} did not reach its event loop with ${title} open`);
}

function command(lab: Mac128kSession, key: number, observe?: (record: Step) => void) {
  const { via } = lab.board!;
  via.setKey(0x6f, true); advance(lab, 70_000);
  via.setKey(key, true); advance(lab, 35_000, observe);
  via.setKey(key, false); advance(lab, 65_000, observe);
  via.setKey(0x6f, false); advance(lab, 200_000, observe);
}

function fileData(lab: Mac128kSession, name: string) {
  const volume = inspectMfs(lab.board!.iwm.exportImage());
  const file = volume.files.find(file => file.name === name);
  assert.ok(file, name);
  return Buffer.from(volume.readFork(file.data));
}

function checkClipboard(scrap: Buffer) {
  assert.deepEqual(scrap.subarray(0, 8), Buffer.from("50494354000000b8", "hex")); // type PICT, length 184
  const picture = scrap.subarray(8);
  assert.equal(picture.length, 184);
  assert.deepEqual(picture.subarray(0, 12), Buffer.from("00b800b0008800c100a91101", "hex")); // size, frame, version
  // Two BitsRect operations. Nine rows and eight rows, each six bytes wide with padding.
  assert.deepEqual([picture[23], picture[106], picture[183]], [0x90, 0x90, 0xff]);
  const rows = Buffer.concat([picture.subarray(52, 106), picture.subarray(135, 183)]);
  const expected = Buffer.alloc(17 * 6);
  expected.set([0xff, 0xff, 0x80], 8 * 6 + 1);
  assert.deepEqual(rows, expected);
  return picture;
}

function checkStroke(lab: Mac128kSession) {
  const frame = renderMac128kScreen(lab.board!);
  for (let y = 235; y < 252; y++) {
    const expected = new Uint8Array(33).fill(255);
    if (y === 243) expected.fill(0, 8, 25);
    assert.deepEqual(frame.subarray(y * 512 + 43, y * 512 + 76), expected, `pasted row ${y}`);
  }
}

function checkPublicPicture(lab: Mac128kSession, location: "memory" | "disk", picture: Buffer) {
  const scrap = inspectMacClipboard(lab.board!);
  assert.equal(scrap.kind, location);
  assert.ok(scrap.kind === "memory" || scrap.kind === "disk");
  assert.equal(scrap.entries.length, 1);
  const [entry] = scrap.entries;
  assert.ok(entry);
  assert.deepEqual([entry.type, entry.offset, scrapPreview(entry)], ["PICT", 8, "33 × 17 picture"]);
  assert.deepEqual(Buffer.from(entry.payload), picture);
  if (scrap.kind === "disk") assert.equal(scrap.file, "Clipboard File");
  else assert.deepEqual(macSession(lab.board!).bytes(scrap.start + entry.offset, 184), picture);
}

function copyMacWriteSubject(lab: Mac128kSession, picture: Buffer) {
  drag(lab, 93, 226, 244, 226); // Select the subject without its paragraph mark.
  command(lab, 0x11);
  waitForWindow(lab, "MacWrite", "Sample Memo");
  checkPublicPicture(lab, "disk", picture); // Copy has updated MacWrite’s private scrap.
  drag(lab, 52, 9, 60, 139); // File → Quit publishes it.
  waitForWindow(lab, "Finder", "Write/Paint");
  const scrap = inspectMacClipboard(lab.board!);
  assert.equal(scrap.kind, "memory");
  assert.deepEqual(scrap.entries.map(e => [e.type, e.offset, e.payload.length]), [["TEXT", 8, 22], ["MWRT", 38, 42]]);
  const [text, formatted] = scrap.entries;
  assert.equal(scrapPreview(text!), "Finance Meeting Agenda");
  assert.deepEqual(formatted!.payload.subarray(12, 34), text!.payload);
  const fork = fileData(lab, "Clipboard File");
  assert.equal(fork.length, 80);
  assert.deepEqual(macSession(lab.board!).bytes(scrap.start, scrap.size), fork);
}

/** Start with Pencil Test open, immediately after verifying the original 17-pixel stroke. */
export function verifyIllustratedMemo(lab: Mac128kSession) {
  const originalMemo = fileData(lab, "Sample Memo");
  const { bytes, long, word } = macSession(lab.board!);
  click(lab, 55, 39); advance(lab, 600_000); // Rectangular selection.
  drag(lab, 136, 104, 168, 120);
  command(lab, 0x11); // Command-C.
  waitForWindow(lab, "MacPaint", "Pencil Test");
  const picture = checkClipboard(fileData(lab, "Clipboard File"));
  checkPublicPicture(lab, "disk", picture);
  drag(lab, 52, 9, 62, 155); // File → Quit.
  waitForWindow(lab, "Finder", "Write/Paint");
  checkPublicPicture(lab, "memory", picture);
  const scrap = fileData(lab, "Clipboard File");
  assert.equal(long(0x960), scrap.length);
  assert.deepEqual(bytes(long(long(0x964)) & 0xffffff, scrap.length), scrap, "Finder's scrap handle");

  click(lab, 237, 87, 2); // Open Sample Memo.
  const get = reach(lab, 0x6c06, 35_000_000, cpu => long(cpu.a7 + 4) === 0x50494354);
  assert.equal(word(get.pc) & 0xfbff, 0xa9fd); // _GetScrap
  const handle = long(get.a7 + 8);
  assert.ok(handle);
  const returned = reach(lab, get.pc + 2);
  assert.deepEqual([returned.pc, word(returned.pc), returned.a3, returned.a7],
    [0x6c08, 0x201f, handle, 0x189a2], "MacWrite's receive-picture laboratory stop");
  assert.deepEqual([handle, long(handle) & 0xffffff], [0x4e20, 0x10334]);
  assert.equal(long(returned.a7), picture.length);
  assert.deepEqual(bytes(long(handle) & 0xffffff, picture.length), picture);
  checkPublicPicture(lab, "disk", picture);
  waitForWindow(lab, "MacWrite", "Sample Memo");
  const copy = new Mac128kSession();
  copy.rom = lab.rom!;
  copy.restore(lab.capture());
  copyMacWriteSubject(copy, picture);

  click(lab, 43, 244); advance(lab, 500_000); // Blank paragraph below the subject.
  let drewPicture = false;
  function observeDraw({ instruction, before }: Step) {
    if (instruction?.address !== 0x7a88) return;
    assert.equal(word(before.pc) & 0xfbff, 0xa8f6); // _DrawPicture
    const rect = long(before.a7), pictureHandle = long(before.a7 + 4);
    assert.deepEqual([0, 2, 4, 6].map(offset => word(rect + offset)), [195, 40, 212, 73]);
    assert.deepEqual(bytes(long(pictureHandle) & 0xffffff, picture.length), picture);
    drewPicture = true;
  }
  command(lab, 0x13, observeDraw); // Command-V.
  lab.pointer.target = { x: 72, y: 10 };
  advance(lab, 2_000_000, observeDraw);
  assert.ok(drewPicture, "MacWrite drew the picture received from MacPaint");
  checkStroke(lab);
  const body = screenRegion(lab, 48, 100, 440, 236); // Exclude the blinking caret in the left margin.

  drag(lab, 52, 9, 67, 91); // File → Save As, Entire Document.
  reach(lab, 0x40e72e); // Standard File dialog's event loop.
  typeMacKeys(lab, [[true, [0x45]], [false, [0x4b, 0x4b, 0x41, 0x03, 0x23, 0x1f, 0x01, 0x23, 0x1d, 0x05, 0x63]],
    [true, [0x5d]], [false, [0x1d, 0x5d, 0x3f]]]); // Illustrated Memo
  click(lab, 102, 193);
  waitForWindow(lab, "MacWrite", "Illustrated Memo");
  drag(lab, 52, 9, 60, 139); // File → Quit.
  waitForWindow(lab, "Finder", "Write/Paint");
  assert.deepEqual(fileData(lab, "Sample Memo"), originalMemo);
  const illustrated = fileData(lab, "Illustrated Memo");
  assert.deepEqual(illustrated.subarray(0x320, 0x320 + picture.length), picture);

  const fresh = new Mac128kSession();
  fresh.rom = lab.rom!;
  fresh.mount({ name: "illustrated.img", bytes: lab.board!.iwm.exportImage() });
  fresh.disk!.medium.enableWrites();
  fresh.powerOn();
  waitForWindow(fresh, "Finder", "Write/Paint");
  advance(fresh, 600_000);
  click(fresh, 365, 87, 2); advance(fresh, 350_000);
  fresh.pointer.target = { x: 72, y: 10 };
  waitForWindow(fresh, "MacWrite", "Illustrated Memo");
  advance(fresh, 450_000);
  checkStroke(fresh);
  assert.equal(screenRegion(fresh, 48, 100, 440, 236), body, "the picture and surrounding memo after a fresh boot");
}
