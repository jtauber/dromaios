import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { inspectMacWindows } from "../../../site/interactive/mac128k-inspection.js";
import type { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { inspectMfs } from "../../../site/interactive/mfs.js";
import { advance, bootToFinder, click, drag, reach, screenRegion, typeMacKeys } from "./mac-128k-lab.js";
import { readFork } from "./mac-128k-mfs.js";
import { macSession, originalFirmware, sha256 } from "./mac-128k-session.js";

const diskPath = process.env.MAC128_MACPAINT_DISK; // Both applications are on Write/Paint.
// The visible paper from (4,100) through (493,335). Editing can leave a caret immediately after “Robin”.
const originalPage = "fb152b711228e8d3fc5f0e61b4b47c215deadd806b4593a28be7e8e645b9cb2d";
const revisedPage = "6ecfaa024e28db8accb66b11ad1d357806b5db9e37c6c9f00fd50dc75c5fb6d4";
const revisedWithCaret = "fade1c2d30cee74db6b0d49980bd3856ffeb296b4f503e4bc8ba9d6c6abe4200";

function waitFor(lab: Mac128kSession, description: string, ready: () => boolean) {
  for (let count = 0; count < 30_000_000; count += 75_000) {
    advance(lab, 75_000);
    if (ready()) return;
  }
  assert.fail(`MacWrite did not reach ${description}`);
}

function checkPage(lab: Mac128kSession, title: string, ...expected: string[]) {
  waitFor(lab, title, () => inspectMacWindows(lab.board!).windows[0]?.title === title
    && expected.includes(screenRegion(lab, 4, 100, 490, 236)));
  reach(lab, 0xa12a); // MacWrite calls _GetNextEvent when drawing is finished and it can accept input.
  assert.equal(macSession(lab.board!).pascalString(0x910), "MacWrite");
}

function documentForks(image: Buffer, name: string) {
  const file = inspectMfs(image).files.find(file => file.name === name);
  assert.ok(file, name);
  const entry = file.directoryOffset;
  assert.equal(image.toString("ascii", entry + 2, entry + 10), "WORDMACA");
  return { data: readFork(image, entry, "data").bytes, resource: readFork(image, entry, "resource").bytes };
}

test("MacWrite saves a revised Sample Memo and reopens both formatted pages from the exported disk", {
  skip: !(process.env.MAC128_ROM && diskPath) && "Set MAC128_ROM and MAC128_MACPAINT_DISK to the original ROM and Write/Paint disk.",
}, async () => {
  const firmware = await originalFirmware(), original = readFileSync(diskPath!);
  assert.equal(sha256(original), "3e84410645da6251d2a96f1f76bc170b40015a95cbd277f84b5f62393ad400c0");
  const lab = bootToFinder(firmware, "write-paint.img", original, { writable: true });
  advance(lab, 400_000);
  click(lab, 471, 45, 2); advance(lab, 2_000_000); // Write/Paint.
  click(lab, 237, 87, 2); advance(lab, 300_000); // Sample Memo launches its creator.
  lab.pointer.target = { x: 72, y: 10 };
  checkPage(lab, "Sample Memo", originalPage);

  click(lab, 111, 179, 2); advance(lab, 500_000); // Select the whole word “Robert”.
  typeMacKeys(lab, [[true, [0x1f]], [false, [0x3f, 0x17, 0x45, 0x5b]]]); // Robin
  lab.pointer.target = { x: 72, y: 10 };
  checkPage(lab, "Sample Memo", revisedPage, revisedWithCaret);
  drag(lab, 52, 9, 67, 91); // File → Save As, with Entire Document selected.
  waitFor(lab, "Save current document as", () => screenRegion(lab, 63, 114, 186, 25)
    === "b3aa576cdc40c4f579d0df312495d5ce3ec81bc027679bea3fe6735b3ff13f3a");
  reach(lab, 0x40e72e); // The ROM dialog's own _GetNextEvent.
  typeMacKeys(lab, [[true, [0x1f]], [false, [0x1d, 0x13, 0x45, 0x03, 0x1d, 0x05, 0x63]],
    [true, [0x5d]], [false, [0x1d, 0x5d, 0x3f]]]); // Revised Memo
  click(lab, 102, 193); advance(lab, 300_000);
  lab.pointer.target = { x: 72, y: 10 };
  checkPage(lab, "Revised Memo", revisedPage, revisedWithCaret);
  drag(lab, 52, 9, 60, 139); // File → Quit, then let Finder finish updating the directory.
  reach(lab, 0x6570, 25_000_000); advance(lab, 600_000);
  const exported = Buffer.from(lab.board!.iwm.exportImage());

  const source = documentForks(original, "Sample Memo");
  assert.deepEqual(documentForks(exported, "Sample Memo"), source);
  const revised = documentForks(exported, "Revised Memo");
  for (const [data, recipient] of [[source.data, "Robert"], [revised.data, "Robin"]] as const) {
    const length = data.readUInt16BE(0x27e);
    assert.equal(data.toString("ascii", 0x280, 0x280 + length), `To:        ${recipient}\r`);
  }
  assert.deepEqual([revised.data.length, revised.resource.length], [2018, 719]);

  const fresh = bootToFinder(firmware, "revised.img", exported, { writable: true });
  advance(fresh, 600_000);
  const desktop = fresh.capture();
  for (const [x, title, page] of [[237, "Sample Memo", originalPage], [301, "Revised Memo", revisedPage]] as const) {
    fresh.restore(desktop);
    click(fresh, x, 87, 2); advance(fresh, 300_000);
    fresh.pointer.target = { x: 72, y: 10 };
    checkPage(fresh, title, page);
  }
});
