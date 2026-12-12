import assert from "node:assert/strict";
import { inspectMacRegions } from "../../../site/interactive/mac128k-regions.js";
import { queueMacButton } from "../../../site/interactive/mac128k-pointer.js";
import type { Mac128kSession } from "../../../site/interactive/mac128k-session.js";
import { inspectMacTrapArguments } from "../../../site/interactive/mac128k-toolbox.js";
import { inspectMacPixel, renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { finderToolbox } from "../../site/mac128k-toolbox-fixture.js";
import { verifyDiskWindowUpdate } from "./mac-128k-finder-update.js";
import { advance, reach, verifyFindWindow } from "./mac-128k-lab.js";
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
  verifyFindWindow(lab, press, folder, 4, "inDrag");
  const drag = reach(lab, 0xdc70);
  assert.deepEqual([word(drag.pc), long(drag.a7), word(drag.a7 + 8), word(drag.a7 + 10), long(drag.a7 + 12)],
    [0xad25, 0x667c, press.y, press.x, folder]);
  assert.deepEqual(rect(pointer(drag.a7 + 4)), [0, 0, 342, 512]);
  assert.deepEqual(inspectMacTrapArguments(board, word(drag.pc), drag.a7, finderToolbox), [
    { name: "theWindow", slot: drag.a7 + 12, value: "WindowPtr $019DB2", target: folder, windowTitle: "System Folder" },
    { name: "startPt", slot: drag.a7 + 8, value: "(307,258)" },
    { name: "boundsRect", slot: drag.a7 + 4, value: "Rect $01A3B0 (0,0,342,512)", target: 0x1a3b0 },
  ]);

  advance(lab, 300_000);
  lab.pointer.target = release;
  advance(lab, 550_000);
  assert.deepEqual([word(0x830), word(0x832), board.ram.read(0x172) & 0x80], [release.y, release.x, 0]);
  assert.equal(inspectMacPixel(board, 64, 63).byte, 0xaa, "the dotted outline has reached its destination");
  assert.deepEqual(rect(content), oldContent);
  assert.equal(pixel().byte, 0);

  queueMacButton(lab.pointer, release, false);
  const move = reach(lab, 0x40c3fe);
  const history = lab.calls.history;
  assert.equal(history.matching(0xa925)[0]?.frame.status, "active");
  assert.deepEqual([word(move.pc), move.d5, long(move.a7 + 6), board.ram.read(0x172) & 0x80],
    [0xa91b, 0xffa0ff46, folder, 0x80]); // _MoveWindow, delta (-96,-186).
  assert.deepEqual(inspectMacTrapArguments(board, word(move.pc), move.a7, finderToolbox), [
    { name: "theWindow", slot: move.a7 + 6, value: "WindowPtr $019DB2", target: folder, windowTitle: "System Folder" },
    { name: "hGlobal", slot: move.a7 + 4, value: "10" },
    { name: "vGlobal", slot: move.a7 + 2, value: "82" },
    { name: "front", slot: move.a7, value: "true ($FF)" },
  ]);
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
  const [area, pat] = inspectMacTrapArguments(board, word(fill.pc), fill.a7, finderToolbox);
  assert.deepEqual(area?.drawing?.bounds, [0, 0, 342, 512]);
  assert.equal(pat?.target, pointer(fill.a7));
  assert.deepEqual([...pat!.preview!.bytes], [170, 85, 170, 85, 170, 85, 170, 85]);
  const exposed = inspectMacRegions(board, undefined, { x: 232, y: 300 }, finderToolbox);
  assert.equal(exposed.port, 0x5cc4);
  assert.equal(exposed.operation, "FillRect");
  assert.equal(exposed.inside, true);
  assert.deepEqual(exposed.rows.find(row => row.name === "Clip"), {
    name: "Clip", coordinates: "port", address: 0x1267a, size: 60, bounds: [249, 105, 342, 512], inside: true,
    screenInversions: [[249, 105, 342, 512], [337, 511, 342, 512], [339, 510, 342, 511],
      [340, 509, 342, 510], [341, 507, 342, 509]],
  });
  const covered = { x: 232, y: 100 };
  const underFolder = inspectMacRegions(board, undefined, covered, finderToolbox);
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
  const recorded = history.matching(0xa8a5).at(-1)!;
  assert.equal(recorded.frame.status, "returned");
  assert.deepEqual(recorded.arguments, [area, pat]);
  assert.deepEqual(inspectMacPixel(board, covered.x, covered.y), coveredPixel);
  reach(lab, 0x667c); // _DragWindow has returned to Finder.
  reach(lab, 0x6570); // Back in the event loop.
  const gesture = history.matching("windows").filter(entry => entry.frame.call.returnPc !== 0x6a02);
  assert.deepEqual(gesture.map(({ frame }) => [frame.call.trapOpcode, frame.call.caller, frame.call.returnPc, frame.status]), [
    [0xad2c, 0xdc7e, 0x6618, "returned"],
    [0xad25, 0xdc70, 0x667c, "returned"],
    [0xa91b, 0x40c3fe, 0x40c400, "returned"],
  ]);
  assert.equal(gesture[0]?.result[0]?.value, "inDrag (4)");
  assert.equal(gesture[1]?.arguments[2]?.value, "Rect $01A3B0 (0,0,342,512)");
  assert.deepEqual(gesture[2]?.arguments.map(arg => arg.value), ["WindowPtr $019DB2", "10", "82", "true ($FF)"]);
  stopObserving();
  assert.equal(headChanged, false, "System Folder stayed at the head of WindowList");
  assert.deepEqual(rect(regionBounds(114)), [63, 9, 181, 422]);
  const screen = renderMac128kScreen(board);
  assert.deepEqual([...screen.subarray(300 * 512 + 232, 300 * 512 + 234)], [0, 255]);
  verifyDiskWindowUpdate(lab);
}
