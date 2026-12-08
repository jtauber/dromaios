import assert from "node:assert/strict";
import { test } from "node:test";
import { create68000Mac128k } from "../../src/machines/generated/68000/mac-128k.js";
import { inspectMacClipboard, scrapEntries, scrapPreview } from "../../site/interactive/mac128k-clipboard.js";

test("scrap entries preserve lengths, unknown types and word padding", () => {
  // The pad byte is outside the payload. On the original ROM it can be nonzero.
  const bytes = Buffer.from("54455854000000018e564142434400000000", "hex");
  const entries = scrapEntries(bytes);
  assert.deepEqual(entries.map(entry => [entry.type, entry.offset, entry.payload.length, scrapPreview(entry)]),
    [["TEXT", 8, 1, "é"], ["ABCD", 18, 0, ""]]);
  for (const end of [1, 7, 8, 9, 11, 17]) assert.throws(() => scrapEntries(bytes.subarray(0, end)), /clipboard/i);
  assert.throws(() => scrapEntries(Buffer.from("54455854ffffffff", "hex")), /beyond/);
});

test("the public desk scrap follows tagged handles and excludes stale disk and unmapped addresses", () => {
  const board = create68000Mac128k({ firmware: null });
  const put = (address: number, hex: string) => Buffer.from(hex, "hex").forEach((value, i) => board.ram.write(address + i, value));
  put(0x960, "0000000a000005000001000000000970"); // Disk requested, but a resident handle exists.
  put(0x500, "a0000600");
  put(0x600, "54455854000000014100");
  assert.equal(inspectMacClipboard(board).kind, "uninitialized"); // ROM overlay.
  board.via.write(3, 0x10); board.via.write(1, 0);
  const before = board.snapshot(), scrap = inspectMacClipboard(board);
  assert.equal(scrap.kind, "memory");
  assert.deepEqual([scrap.handle, scrap.start, scrap.size], [0x500, 0x600, 10]);
  assert.equal(scrapPreview(scrap.entries[0]!), "A");
  assert.deepEqual(board.snapshot(), before);
  put(0x500, "009ffff8"); // SCC, not RAM.
  assert.throws(() => inspectMacClipboard(board), /unavailable in RAM/);
  put(0x500, "0001fffc");
  assert.throws(() => inspectMacClipboard(board), /unavailable in RAM/);
  put(0x964, "00000000"); put(0x970, "044465736b");
  assert.throws(() => inspectMacClipboard(board), /disk containing Desk/);
  put(0x960, "00000000");
  assert.equal(inspectMacClipboard(board).kind, "empty");
  put(0x96a, "ffff");
  assert.equal(inspectMacClipboard(board).kind, "uninitialized");
});
