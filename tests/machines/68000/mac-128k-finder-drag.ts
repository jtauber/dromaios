import assert from "node:assert/strict";
import { inspectMacRegions } from "../../../site/interactive/mac128k-regions.js";
import { queueMacButton } from "../../../site/interactive/mac128k-pointer.js";
import type { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { inspectMacPixel, renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { advance, click, reach, verifyFindWindow } from "./mac-128k-lab.js";
import { macSession } from "./mac-128k-session.js";

export function verifyFolderDrag(lab: Mac128kSession) {
  const board = lab.board!, { bytes, word, long } = macSession(board);
  const folder = 0x19db2, head = 0x9d6;
  const pointer = (at: number) => long(at) & 0xffffff;
  const rect = (at: number) => [0, 2, 4, 6].map(offset => word(at + offset));
  // WindowRecord region handles lead to a size word followed by the QuickDraw Rect.
  const regionBounds = (offset: number) => pointer(pointer(folder + offset)) + 2;
  const structure = regionBounds(114), content = regionBounds(118);
  const pixel = () => inspectMacPixel(board, 232, 300);
  const oldFrame = [249, 105, 367, 518], oldContent = [268, 106, 365, 516];
  assert.equal(long(head), folder);
  assert.deepEqual(rect(structure), oldFrame);
  assert.deepEqual(rect(content), oldContent);
  assert.deepEqual(pixel(), { address: 0x1f21d, byte: 0, bit: 7, colour: "white" });

  let headChanged = false, frameChanged = false;
  const stopObserving = board.ram.observeWrites(({ address, before, after }) => {
    if (before === after) return;
    if (address >= head && address < head + 4) headChanged = true;
    if (address >= structure && address < structure + 8) frameChanged = true;
  });
  const press = { x: 307, y: 258 }, release = { x: 211, y: 72 };
  queueMacButton(lab.pointer, press, true);
  verifyFindWindow(lab, press, folder, 4); // inDrag.
  const drag = reach(lab, 0xdc70);
  assert.deepEqual([word(drag.pc), long(drag.a7), word(drag.a7 + 8), word(drag.a7 + 10), long(drag.a7 + 12)],
    [0xad25, 0x667c, press.y, press.x, folder]);
  assert.deepEqual(rect(pointer(drag.a7 + 4)), [0, 0, 342, 512]);

  advance(lab, 300_000);
  lab.pointer.target = release;
  advance(lab, 550_000);
  assert.deepEqual([word(0x830), word(0x832), board.ram.read(0x172) & 0x80], [release.y, release.x, 0]);
  assert.equal(inspectMacPixel(board, 64, 63).byte, 0xaa, "the dotted outline has reached its destination");
  assert.deepEqual(rect(content), oldContent);
  assert.equal(pixel().byte, 0);

  queueMacButton(lab.pointer, release, false);
  const move = reach(lab, 0x40c3fe);
  assert.deepEqual([word(move.pc), move.d5, long(move.a7 + 6), board.ram.read(0x172) & 0x80],
    [0xa91b, 0xffa0ff46, folder, 0x80]); // _MoveWindow, delta (-96,-186).
  const offset = reach(lab, 0x409014, 100_000, cpu => cpu.a1 === 0x40bfe2);
  assert.equal(frameChanged, false, "the structure bounds have had no changes since the press");
  assert.deepEqual([offset.a0, offset.d1 & 0xffff], [structure, 0xff46]);
  const first = lab.step();
  assert.deepEqual(first.accesses.flatMap(a => a.kind === "write" ? [[a.address, a.value]] : []),
    [[structure, 0], [structure + 1, 63]]);
  assert.equal(frameChanged, true);
  assert.deepEqual(rect(structure), [63, 105, 367, 518]);
  advance(lab, 3);
  assert.deepEqual(rect(structure), [63, 9, 181, 422]);
  assert.deepEqual(rect(content), oldContent);

  const paint = reach(lab, 0x40c03c); // _PaintBehind starts at the next window, System Disk.
  assert.equal(long(paint.a7 + 4), 0x19d08);
  assert.deepEqual(rect(regionBounds(118)), [82, 10, 179, 420]);
  const pattern = reach(lab, 0xcf6a);
  assert.equal(word(pattern.a7), 16); // Finder requests the desktop pattern.
  const fill = reach(lab, 0xcf74);
  assert.deepEqual(bytes(pointer(fill.a7), 8), Buffer.from("aa55aa55aa55aa55", "hex"));
  assert.deepEqual(rect(pointer(fill.a7 + 4)), [0, 0, 342, 512]);
  const exposed = inspectMacRegions(board, undefined, { x: 232, y: 300 });
  assert.equal(exposed.port, 0x5cc4);
  assert.equal(exposed.fill, true);
  assert.equal(exposed.inside, true);
  assert.deepEqual(exposed.rows.find(row => row.name === "Clip"), {
    name: "Clip", coordinates: "port", address: 0x1267a, size: 60, bounds: [249, 105, 342, 512], inside: true,
    screenInversions: [[249, 105, 342, 512], [337, 511, 342, 512], [339, 510, 342, 511],
      [340, 509, 342, 510], [341, 507, 342, 509]],
  });
  const covered = { x: 232, y: 100 };
  const underFolder = inspectMacRegions(board, undefined, covered);
  assert.equal(underFolder.inside, false);
  assert.deepEqual(underFolder.rows.filter(row => row.inside === false).map(row => row.name), ["Clip"]);
  assert.equal(inspectMacRegions(board, folder, covered).rows.find(row => row.name === "Content")?.inside, true);
  assert.equal(inspectMacRegions(board, undefined, { x: 511, y: 341 }).inside, false);
  assert.equal(inspectMacRegions(board, undefined, { x: 500, y: 341 }).inside, true);
  const coveredPixel = inspectMacPixel(board, covered.x, covered.y);
  assert.equal(coveredPixel.byte, 0);
  const writer = reach(lab, 0x407c54, 100_000, cpu => cpu.a5 === 0x1f21c);
  assert.equal(writer.d0, 0xaaaaaaaa);
  assert.equal(pixel().byte, 0);
  const store = lab.step();
  assert.deepEqual(store.accesses.flatMap(a => a.kind === "write" ? [[a.address, a.value]] : []),
    [0x1f21c, 0x1f21d, 0x1f21e, 0x1f21f].map(address => [address, 0xaa]));
  assert.deepEqual(pixel(), { address: 0x1f21d, byte: 0xaa, bit: 7, colour: "black" });
  reach(lab, 0xcf76); // After the first _FillRect, the covered byte is still white.
  assert.deepEqual(inspectMacPixel(board, covered.x, covered.y), coveredPixel);
  reach(lab, 0x667c); // _DragWindow has returned to Finder.
  reach(lab, 0x6570); // Back in the event loop.
  stopObserving();
  assert.equal(headChanged, false, "System Folder stayed at the head of WindowList");
  assert.deepEqual(rect(regionBounds(114)), [63, 9, 181, 422]);
  const screen = renderMac128kScreen(board);
  assert.deepEqual([...screen.subarray(300 * 512 + 232, 300 * 512 + 234)], [0, 255]);
  verifyDiskWindowUpdate(lab);
}

function verifyDiskWindowUpdate(lab: Mac128kSession) {
  const board = lab.board!, disk = 0x19d08, { word, long } = macSession(board);
  const reachDisk = (pc: number) => reach(lab, pc, 5_000_000, cpu => cpu.a4 === disk);
  const dots = (shape: string) => [95, 50].map(y =>
    inspectMacRegions(board, disk, { x: 46, y }).rows.find(row => row.name === shape)?.inside);
  advance(lab, 200_000);
  assert.deepEqual(dots("Visible"), [false, true], "System Folder covers the first dot");
  click(lab, 16, 72);
  const begin = reachDisk(0xdc6a);
  assert.deepEqual([word(begin.pc), long(begin.a7), long(begin.a7 + 4)], [0xad22, 0x805c, disk]);
  assert.deepEqual(dots("Update"), [true, false]);
  assert.deepEqual(dots("Visible"), [true, true]);
  reachDisk(0x805c);
  assert.deepEqual(dots("Update"), [false, false]);
  assert.deepEqual(dots("Visible"), [true, false]);
  const end = reachDisk(0xdc6c);
  assert.deepEqual([word(end.pc), long(end.a7), long(end.a7 + 4)], [0xad23, 0x8100, disk]);
  assert.deepEqual(dots("Visible"), [true, false]);
  reachDisk(0x8100);
  assert.deepEqual(dots("Visible"), [true, true]);
}
