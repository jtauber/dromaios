import assert from "node:assert/strict";
import { test } from "node:test";
import { Mac400kDisk, macSectorSpan } from "../../src/components/devices/mac-400k-disk.js";
import { create68000Mac128k } from "../../src/machines/generated/68000/mac-128k.js";
import { MacDiskIO } from "../../site/interactive/mac128k-disk-io.js";
import { inspectSectorWrite, matchesSectorWrite } from "../../site/interactive/mac128k-sector-writes.js";
import { compareReleasedBlock, liveMacBlock } from "../../site/interactive/mac128k-blocks.js";
import { previousOwner } from "../../site/interactive/mac128k-file-changes.js";
import { macFileCache, openFork, workingMfs } from "../../site/interactive/mac128k-file-transfers.js";
import { createMacFileStops, macFileLocation } from "../../site/interactive/mac128k-file-stops.js";
import { inspectMfs } from "../../site/interactive/mfs.js";
import { macStopMatches } from "../../site/interactive/mac128k-inspection.js";
import { Mac128kSession } from "../../site/interactive/mac128k-session.js";
import { finderToolbox as catalogue } from "./mac128k-toolbox-fixture.js";
import { fragmentedDisk } from "./mfs-fixture.js";

function driver() {
  const lab = new Mac128kSession(catalogue);
  const initial = create68000Mac128k({ firmware: null }).snapshot();
  const board = lab.board = create68000Mac128k({ firmware: null }, {
    ...initial, cpu: { ...initial.cpu, pc: 0x200, ssp: 0x1000, a0: 0x1200 },
  });
  board.via.write(1, 0); board.via.write(3, 0x10);
  function words(address: number, ...values: number[]) {
    for (const word of values) {
      board.ram.write(address++, word >>> 8 & 255); board.ram.write(address++, word & 255);
    }
  }
  words(0x28, 0, 0x300);
  words(0x300, 0x5c8f, 0x4ef8, 0x202); // Drop the Line-A frame and resume the caller.
  words(0x200, 0xa403,
    0x317c, 0, 0x12, // Unrelated store in the same parameter block.
    0x317c, 512, 42, // ioActCount becomes 512 while ioResult stays positive.
    0x317c, -44, 16, // Error completion.
    0x317c, 0, 16); // Reuse the block.
  words(0x120c, 0, 0x4560, 1, 0, 0, 2, -5);
  words(0x1220, 0, 0x1400, 0, 512, 0, 0, 1, 3, 0x8400);
  return { lab, board, words, submit() { lab.step(); lab.step(); lab.step(); } };
}

test("an asynchronous Sony write stops once on the final result, independently of Trap History", () => {
  const { lab, board, submit } = driver();
  submit();
  const request = lab.diskIO.pending[0]!;
  assert.deepEqual([request.drive, request.name, request.buffer, request.requested, request.offset, request.callback],
    ["external", "_Write (async)", 0x1400, 512, 0x38400, 0x4560]);
  assert.equal(lab.diskIO.completed, undefined);
  lab.calls.history.clear();
  lab.step(); lab.step();
  assert.equal(lab.diskIO.recent.length, 0);
  assert.equal(lab.diskIO.pending.length, 1);
  lab.step();
  const done = lab.diskIO.recent[0]!;
  assert.equal(lab.diskIO.completed, done);
  assert.deepEqual([done.status, done.pc, done.count, board.cpu.snapshot().pc], [-44, 0x20e, 512, 0x214]);
  assert.equal(lab.diskIO.pending.length, 0);
  lab.step();
  assert.equal(lab.diskIO.completed, undefined);
  assert.equal(lab.diskIO.recent.length, 1);
  assert.equal(done.status, -44);
  assert.equal(lab.capture().pendingDiskCalls, undefined);
});

test("non-disk calls, synchronous returns and already finished transfers cannot arm a completion", () => {
  for (const [at, value] of [[0x200, 0xa003], [0x1210, 0], [0x1210, -44], [0x1216, 3], [0x1218, -6], [0x122c, 0]] as const) {
    const { lab, submit, words } = driver();
    words(at, value); submit();
    lab.step(); lab.step(); lab.step();
    assert.equal(lab.diskIO.pending.length + lab.diskIO.recent.length, 0);
  }
});

test("checkpointed requests keep separate result words and reject aliases and invalid parameter blocks", () => {
  const { lab, board, submit, words } = driver();
  submit();
  const [call] = lab.capture().pendingDiskCalls!;
  assert.deepEqual(call, { opcode: 0xa403, caller: 0x200, pointer: 0x1200 });
  for (const pointer of [0, 0x1201, 0x1fffe, 0x9ffff8, 0x1000000, 0x21200]) {
    assert.throws(() => new MacDiskIO().restore(board, lab.calls, catalogue, [call!, { ...call!, pointer }]), /disk/i);
  }
  words(0x1310, 1, 0, 0, 1, -5);
  words(0x132c, 1);
  lab.diskIO = new MacDiskIO();
  lab.diskIO.restore(board, lab.calls, catalogue, [call!, { opcode: 0xa402, caller: 0x210, pointer: 0x1300 }]);
  lab.step(); lab.step(); lab.step();
  assert.equal(lab.diskIO.completed?.request.block, 0x1200);
  assert.deepEqual(lab.diskIO.pending.map(io => io.block), [0x1300]);
  assert.throws(() => new MacDiskIO().restore(board, lab.calls, catalogue, [call!]), /pending/);
});

test("the halfway stop requires the right buffer pointer and all four disk offset bytes", () => {
  const { board, words } = driver();
  const cpu = board.cpu.snapshot();
  const stop = { label: "halfway", description: "", space: "ram" as const, address: 0x200, instruction: [0xa4, 3],
    pointer: { register: "a0" as const, address: 0x1200 }, ramLong: { address: 0x122e, value: 0x38400 } };
  assert.equal(macStopMatches(board, stop, { cpu }), true);
  assert.equal(macStopMatches(board, stop, { cpu: { ...cpu, a0: 0x1201 } }), false);
  words(0x122e, 2);
  assert.equal(macStopMatches(board, stop, { cpu }), false);
});

const point = { drive: "external", volume: "Test", created: 123, number: 8, name: "Café",
  fork: "resource", offset: 5, direction: "write", enabled: true } as const;

function twoForks() {
  const bytes = fragmentedDisk(), entry = 5 * 512;
  bytes.writeUInt32BE(123, 1026);
  bytes.write("\x04Test", 1024 + 36);
  bytes.writeUInt32BE(8, entry + 18);
  // Data ends in block 2. Block 3 contains an eight-byte resource fork.
  bytes[1024 + 66] = 1;
  bytes.writeUInt16BE(3, entry + 32);
  bytes.writeUInt32BE(8, entry + 34);
  bytes.writeUInt32BE(1024, entry + 38);
  bytes[0x1005] = 0x7b;
  return { name: "Test.img", bytes };
}

const watch = { ...point, direction: "file-read" } as const;
const watchWrite = { ...point, direction: "file-write" } as const;
const creation = { drive: "external", volume: "Test", created: 123, name: "New", direction: "create",
  fork: "data", offset: 5, enabled: true } as const;

/** Sector four is empty on disk. A successful _Create has filled its cached copy. */
function createFile() {
  const { lab, board, words, submit } = driver();
  const disk = twoForks();
  lab.mount(disk, "external");
  words(0x200, 0xa008);
  words(0x1210, 0, 0, 0x1500, -2, 2);
  words(0x1500, 0x034e, 0x6577);
  words(0x358, 0, 0x1700);
  words(0x1708, 0xd2d7, 0, 123);
  words(0x172c, 0x0454, 0x6573, 0x7400);
  words(0x1748, 2, -5, 0, -2, 0, 0x1a00, 0, 0x1800, 12);
  words(0x17fe, 0x8004, 0x8000);
  words(0x1812, 0, 9);
  words(0x1832, 0x034e, 0x6577);
  for (const [i, byte] of disk.bytes.subarray(1088, 1100).entries()) board.ram.write(0x1a00 + i, byte);
  lab.diskIO.fileStops.set([creation]);
  return { lab, board, words, submit };
}

const changes = { drive: "external", volume: "Test", created: 123, name: "Café", number: 8,
  direction: "changes", enabled: true } as const;
const filename = { drive: "external", volume: "Test", created: 123, name: "Café",
  direction: "filename", enabled: true } as const;
const allocation = { drive: "external", volume: "Test", created: 123, block: 3,
  direction: "block", enabled: true } as const;

function changeFile(opcode: number, watch: typeof changes | typeof filename | typeof allocation = changes) {
  const { lab, board, words } = createFile();
  lab.diskIO.fileStops.set([watch]);
  words(0x200, opcode);
  words(0x121c, 0, 0x1510);
  words(0x1500, 0x0443, 0x6166, 0x8e00); // Café
  words(0x1510, 0x034e, 0x6577); // New
  const image = lab.diskIn("external")!.medium.snapshot();
  for (let i = 0; i < 512; i++) board.ram.write(0x1800 + i, image[5 * 512 + i]!);
  words(0x17fe, 0x8005);
  lab.step();
  return { lab, board, words, finish() { lab.step(); lab.step(); return lab.diskIO.changes.hit; } };
}

test("Watch block retains the released resource bytes, excluding old padding from the comparison", () => {
  const { lab, board, words, finish } = changeFile(0xa009, allocation);
  const disk = lab.diskIn("external")!.medium;
  words(0x1800, 0); words(0x1a00, 0, 0, 0);
  assert.equal(finish()!.operation, "_Delete");
  const { blocks } = lab.diskIO.changes;
  assert.equal(blocks.hit?.action, "released");
  const old = blocks.released(disk, 3)!;
  assert.equal(old.fork, "resource");
  assert.equal(old.length, 8);
  const onDisk = inspectMfs(disk.snapshot());
  assert.equal(liveMacBlock(board, "external", onDisk, 3)!.allocation.link, 0);
  assert.equal(onDisk.allocation(3)!.owner!.file.number, 8);
  const bytes = onDisk.allocation(3)!.bytes();
  bytes[0] = bytes[5] = bytes[8] = 0x55;
  assert.deepEqual(compareReleasedBlock(old, bytes, 2), { start: 2, length: 6, unchanged: 5 });
  const saved = lab.capture().fileChanges!;
  const restored = new MacDiskIO(lab.diskIO.fileStops);
  restored.changes.restore(board, lab.calls, catalogue, JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(restored.changes.blocks.released(disk, 3), old);
  const sample = saved.released![0]!;
  for (const invalid of [{ bytes: [1] }, { length: 1025 }, { block: 10 }, { file: { ...old.file, created: 124 } }]) {
    assert.throws(() => new MacDiskIO().changes.restore(board, lab.calls, catalogue,
      { ...saved, released: [{ ...sample, ...invalid }] }));
  }
  lab.mount(twoForks(), "external");
  assert.equal(blocks.released(lab.diskIn("external")!.medium, 3), undefined);
  assert.equal(lab.capture().fileChanges!.released, undefined);
});

test("Watch block requires a verified new allocation, including after a checkpoint in _SetEOF", () => {
  for (const situation of ["free", "already allocated", "failed", "different block", "wrong volume", "disabled"]) {
    const { lab, board, words } = createFile();
    const watch = { ...allocation, block: situation === "different block" ? 6 : 4,
      created: situation === "wrong volume" ? 456 : 123, enabled: situation !== "disabled" };
    const stops = lab.diskIO.fileStops;
    stops.set([watch]);
    assert.deepEqual(stops.decode(JSON.stringify(stops.values())), [watch]);
    words(0x200, 0xa012); words(0x34e, 0, 0x1600);
    words(0x1600, 32, 0, 9, 0x0100, 0, 0, 0, 0, 0, 0, 0, 0, 0x1700);
    if (situation === "already allocated") words(0x1a02, 0x0100, 0x1002);
    lab.step();
    const saved = lab.capture().fileChanges;
    if (saved) {
      lab.diskIO = new MacDiskIO(stops);
      lab.diskIO.changes.restore(board, lab.calls, catalogue, JSON.parse(JSON.stringify(saved)));
    }
    words(0x1a02, 0x0100, 0x1002);
    words(0x1608, 4, 0, 14, 0, 1024);
    if (situation === "failed") words(0x1210, -34);
    lab.step(); lab.step();
    const { hit, blocks } = lab.diskIO.changes;
    if (situation === "free") {
      assert.equal(hit?.operation, "_SetEOF");
      assert.equal(blocks.hit?.action, "allocated");
      const live = liveMacBlock(board, "external", inspectMfs(lab.diskIn("external")!.medium.snapshot()), 4)!;
      assert.equal(live.record, 0x1602);
      assert.equal(live.allocation.owner?.length, 14);
    } else assert.deepEqual([hit, blocks.hit], [undefined, undefined], situation);
  }
});

test("Watch block follows accepted fields inside the original Sony request on the chosen disk", () => {
  const { lab, board, words, submit } = driver();
  lab.mount(twoForks(), "external");
  const stops = lab.diskIO.fileStops;
  stops.set([allocation, filename]);
  assert.throws(() => stops.set([{ ...allocation, block: 1 }]));
  assert.throws(() => stops.set([allocation, allocation]));
  words(0x1224, 0, 1024); words(0x122e, 0, 0x1000);
  submit();
  const request = lab.diskIO.pending[0]!, blocks = lab.diskIO.changes.blocks;
  blocks.sector(board, request, 7, 0x402504);
  blocks.sector(board, { ...request, requested: 512 }, 9, 0x402504);
  blocks.sector(board, { ...request, call: { ...request.call, opcode: 0xa402 } }, 8, 0x402504);
  assert.equal(blocks.hit, undefined);
  blocks.sector(board, request, 9, 0x402504);
  assert.deepEqual(blocks.hit, { action: "written", pc: 0x402504, block: 3, drive: "external", sector: 9 });
  lab.step();
  lab.mount(twoForks(), "external");
  blocks.sector(board, request, 8, 0x402504);
  assert.equal(blocks.hit, undefined);
});

test("Watch filename leaves a renamed file behind and catches the next owner on rename", () => {
  const { lab, words, finish } = changeFile(0xa00b, filename);
  words(0x1832, 0x034e, 0x6577, 0); // Café → New.
  assert.equal(finish()!.file.number, 8);
  words(0x202, 0xa009); words(0x304, 0x204);
  words(0x1212, 0, 0x1510);
  lab.step();
  words(0x1800, 0); words(0x1a00, 0, 0, 0);
  assert.equal(finish(), undefined, "deleting New is unrelated to Café");
  words(0x1800, 0x8000); words(0x1812, 0, 9); // Another file called New.
  words(0x1a00, 0x0010, 0x0100, 2);
  words(0x204, 0xa00b); words(0x304, 0x206);
  words(0x121c, 0, 0x1500); // New → Café.
  lab.step();
  words(0x1832, 0x0443, 0x6166, 0x8e00);
  const renamed = finish()!;
  assert.equal(renamed.file.number, 9);
  assert.equal(renamed.after?.name, "Café");
  assert.equal(previousOwner(lab.diskIO.changes.recent, renamed)?.file.number, 8);
});

test("a filename watch survives an empty directory and a checkpoint in _Create, unlike a number watch", () => {
  for (const point of [filename, changes]) {
    const { lab, board, words, finish } = changeFile(0xa009, point);
    words(0x1800, 0); words(0x1a00, 0, 0, 0);
    assert.equal(finish()!.file.number, 8);
    words(0x202, 0xa008); words(0x304, 0x204);
    lab.step();
    const saved = JSON.parse(JSON.stringify(lab.capture().fileChanges));
    const stops = lab.diskIO.fileStops;
    assert.deepEqual(stops.decode(JSON.stringify(stops.values())), [point]);
    lab.diskIO = new MacDiskIO(stops);
    lab.diskIO.changes.restore(board, lab.calls, catalogue, saved);
    words(0x1800, 0x8000); words(0x1812, 0, 9);
    for (let i = 0; i < 20; i++) board.ram.write(0x1816 + i, 0);
    const created = finish();
    if (point.direction === "changes") { assert.equal(created, undefined); continue; }
    assert.ok(created);
    assert.equal(created.operation, "_Create");
    assert.equal(created.file.number, 9);
    assert.deepEqual(created.after.data.blocks, []);
    assert.equal(previousOwner(lab.diskIO.changes.recent, created)?.file.number, 8);
    words(0x204, 0xa008); words(0x304, 0x206);
    lab.step(); words(0x1210, -48);
    assert.equal(finish(), undefined, "duplicate-name probe is not a second creation");
    assert.equal(lab.diskIO.changes.recent.length, 2);
  }
});

test("two live fork records can supersede both empty directory descriptors", () => {
  const { lab, board, words } = createFile();
  words(0x34e, 0, 0x1600);
  words(0x1600, 62, 0, 9, 0x0100, 4, 0, 3, 0, 1024, 0, 0, 0, 0x1700);
  words(0x1620, 0, 9, 0x0200, 6, 0, 8, 0, 1024, 0, 0, 0, 0x1700);
  words(0x1a02, 0x0100, 0x1002, 0x0010);
  const disk = lab.diskIn("external")!.medium;
  const live = () => workingMfs(board, disk, 0x1700, openFork(board, 32))!.files.find(f => f.number === 9)!;
  assert.deepEqual([live().data.firstBlock, live().resource.firstBlock], [4, 6]);
  words(0x1602, 0, 10); // An unrelated file cannot supply the sibling fork.
  assert.equal(live().data.firstBlock, 0);
});

test("Watch changes follows the file number through rename and a partially freed two-fork deletion", () => {
  const { lab, board, words, finish } = changeFile(0xa00b);
  words(0x1832, 0x034e, 0x6577, 0);
  const rename = finish()!;
  assert.equal(rename.operation, "_Rename");
  assert.deepEqual([rename.before.name, rename.after!.name], ["Café", "New"]);
  assert.deepEqual(rename.after!.data.blocks, [5, 2]);
  assert.deepEqual(rename.after!.resource.blocks, [3]);
  const stops = lab.diskIO.fileStops;
  assert.equal(stops.key(changes), stops.key({ ...changes, name: "New" }));
  assert.deepEqual(stops.decode(JSON.stringify(stops.values())), [changes]);

  words(0x202, 0xa009); words(0x304, 0x204);
  words(0x1212, 0, 0x1510);
  lab.step();
  words(0x1a04, 0); // Free block 5 before taking the checkpoint.
  const snapshot = JSON.parse(JSON.stringify(lab.capture().fileChanges));
  assert.equal(snapshot.pending.length, 1);
  lab.diskIO = new MacDiskIO(stops);
  lab.diskIO.changes.restore(board, lab.calls, catalogue, snapshot);
  words(0x1a00, 0, 0); words(0x1800, 0);
  const deleted = finish()!;
  assert.deepEqual([deleted.operation, deleted.before, deleted.after], ["_Delete", rename.after, undefined]);
  assert.deepEqual(lab.diskIO.changes.recent.map(event => event.pc), [0x202, 0x200]);
  assert.equal(inspectMfs(lab.diskIn("external")!.medium.snapshot()).files[0]!.name, "Café");
  assert.equal(lab.capture().fileChanges!.pending.length, 0);
  snapshot.pending[0].before.data.blocks = [-1];
  assert.throws(() => new MacDiskIO(stops).changes.restore(board, lab.calls, catalogue, snapshot));
});

test("a failed, ambiguous or detached change does not become a successful file stop", () => {
  for (const reason of ["error", "allocated", "detached", "disabled", "duplicate"]) {
    const { lab, words, finish } = changeFile(0xa009);
    words(0x1800, 0);
    if (reason !== "allocated") words(0x1a00, 0, 0, 0);
    if (reason === "error") words(0x1210, -47);
    if (reason === "disabled") lab.diskIO.fileStops.set([{ ...changes, enabled: false }]);
    if (reason === "detached") lab.mount(twoForks(), "external");
    if (reason === "duplicate") words(0x1800, 0x8000); // The number is still present.
    assert.equal(finish(), undefined, reason);
    assert.deepEqual(lab.diskIO.changes.recent, []);
  }
});

test("a name watch binds to the dirty directory entry before publication and follows its live allocation", () => {
  const { lab, board, words, submit } = createFile();
  submit();
  const trace = lab.diskIO.creations.hit!;
  assert.deepEqual([trace.number, trace.directory, trace.cachedEntry], [9, 0x800, 0x1800]);
  const disk = lab.diskIn("external")!.medium;
  assert.equal(inspectMfs(disk.snapshot()).files.length, 1);
  const saved = lab.capture().fileCreations!;
  const restored = new MacDiskIO(lab.diskIO.fileStops);
  restored.creations.restore(board, JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(restored.creations.snapshot(board), saved);
  assert.throws(() => restored.creations.restore(board, [{ ...saved[0]!, number: -1 }]));
  const unarmed = new MacDiskIO();
  unarmed.creations.restore(board, saved);
  assert.equal(unarmed.creations.latest, undefined);
  // The new data fork claims block 4, marked as the final block in the RAM map only.
  words(0x202, 0xa000);
  words(0x304, 0x204);
  words(0x34e, 0, 0x1600);
  words(0x1600, 32, 0, 9, 0x0100, 4, 0, 8, 0, 1024, 0, 0, 0, 0x1700);
  words(0x1a02, 0x0100, 0x1002);
  submit();
  assert.equal(lab.diskIO.creations.hit!.reference, 2);
  assert.deepEqual(trace.allocation, { map: 0x1a00, blocks: [4], length: 8 });
  assert.equal(inspectMfs(disk.snapshot()).fileAt(10 * 512 + 5), undefined);
  lab.eject("external"); lab.mount(twoForks(), "external");
  assert.equal(lab.capture().fileCreations, undefined);
});

test("a failed create, another name, mismatched volume or clean cache cannot trigger a name watch", () => {
  for (const [at, value] of [[0x1210, -48], [0x1502, 0x6578], [0x1216, -1], [0x170c, 124],
    [0x1748, 1], [0x1758, 0xffff], [0x17fe, 4], [0x1834, 0x6578], [0x1814, 8]] as const) {
    const { lab, words, submit } = createFile();
    words(at, value);
    submit();
    assert.equal(lab.diskIO.creations.hit, undefined);
  }
});

/** Transfer the final three bytes of the resource fork, with a short read at EOF. */
function fileTransfer(operation: "_Read" | "_Write") {
  const { lab, board, words } = driver();
  lab.mount(twoForks(), "external");
  words(0x200, operation === "_Read" ? 0xa002 : 0xa003);
  words(0x1210, operation === "_Read" ? -39 : 0);
  words(0x1218, 2);
  words(0x1220, 0, 0x1400, 0, 6, 0, 3, 1, 0, 8);
  words(0x34e, 0, 0x1600);
  words(0x1600, 32, 0, 8, 0x0200, 3, 0, 8, 0, 1024, 0, 8, 0, 0x1700);
  words(0x1708, 0xd2d7, 0, 123);
  words(0x1700 + 44, 0x0454, 0x6573, 0x7400);
  words(0x1700 + 72, 2);
  words(0x1700 + 84, 0, 0x1800);
  words(0x17fe, 0x8008); // Dirty cache, sector 8.
  words(0x1400, 0xabcd, 0xef00);
  lab.diskIO.fileStops.set([watch, watchWrite]);
  lab.step();
  return { lab, board, words, finish() { lab.step(); lab.step(); return lab.diskIO.files.completed; } };
}

test("Watch Read uses caller RAM, the actual count and returned mark, even at EOF", () => {
  const { lab, board, words, finish } = fileTransfer("_Read");
  assert.deepEqual(macFileCache(board, 0x1700), { buffer: 0x1800, sector: 8, dirty: true });
  const last = { ...watch, offset: 7 };
  lab.diskIO.fileStops.set([watch, last, { ...watch, offset: 4 }, { ...watch, offset: 8 },
    { ...watch, fork: "data" }, { ...watch, drive: "internal" }, { ...watch, direction: "read" },
    { ...watch, offset: 6, enabled: false }]);
  const done = finish()!;
  assert.deepEqual([done.status, done.start.offset, done.requested, done.count], [-39, 5, 6, 3]);
  assert.deepEqual(done.hits, [
    { point: watch, imageOffset: 0x1005, address: 0x1400, value: 0xab },
    { point: last, imageOffset: 0x1007, address: 0x1402, value: 0xef },
  ]);
  assert.equal(done.ranges[0]!.path, "Source unconfirmed", "a matching cache tag alone proves no copy");
  assert.equal(lab.diskIO.recent.length, 0);
  words(0x1400, 0);
  lab.step();
  assert.equal(lab.diskIO.files.completed, undefined);
  assert.deepEqual(lab.diskIO.files.recent[0]!.preview, [0xab, 0xcd, 0xef]);
});

test("Watch Read rejects errors, invalid counts, changed file references and mismatched volumes", () => {
  for (const [at, value] of [[0x1210, -44], [0x122a, 0], [0x122a, 7], [0x1230, 2], [0x1218, 32],
    [0x1606, 0], [0x1608, 2], [0x1614, 7], [0x170c, 124], [0x1748, 1]] as const) {
    const { words, finish } = fileTransfer("_Read");
    words(at, value);
    assert.equal(finish(), undefined);
  }
});

test("Watch Read cannot follow a replacement medium or attach saved transfers to another frame", () => {
  const { lab, board, finish } = fileTransfer("_Read");
  lab.eject("external"); lab.mount(twoForks(), "external");
  const [saved] = lab.capture().pendingFileTransfers!;
  assert.equal(saved!.detached, true);
  for (const invalid of [{ frame: 1 }, { cached: -1 }, { detached: false },
    { sectors: [{ image: 0, address: 0x1ffff, length: 2 }] }, { copies: [{ image: 0, address: 1, length: 1 }] }]) {
    const state = JSON.parse(JSON.stringify([{ ...saved, ...invalid }]));
    assert.throws(() => new MacDiskIO().files.restore(board, lab.calls, catalogue, state));
  }
  lab.diskIO = new MacDiskIO(lab.diskIO.fileStops);
  lab.diskIO.files.restore(board, lab.calls, catalogue, [saved!]);
  assert.equal(finish(), undefined);
});

test("Watch Write takes the actual caller bytes and distinguishes a resource edit from a sector write", () => {
  const { lab, finish } = fileTransfer("_Write");
  lab.diskIO.fileStops.set([watch, watchWrite, point, { ...watchWrite, fork: "data" },
    { ...watchWrite, offset: 4 }, { ...watchWrite, offset: 8 }, { ...watchWrite, offset: 6, enabled: false }]);
  const done = finish()!;
  assert.deepEqual(done.hits, [{ point: watchWrite, imageOffset: 0x1005, address: 0x1400, value: 0xab }]);
  assert.equal(done.medium.snapshot()[0x1005], 0x7b);
  assert.equal(done.ranges[0]!.path, "Destination unconfirmed");
  assert.equal(lab.capture().cachedWrites, undefined);
  for (const [at, value] of [[0x1210, -39], [0x1210, -44], [0x122a, 0], [0x122a, 7], [0x170c, 124]] as const) {
    const failed = fileTransfer("_Write");
    failed.words(at, value);
    assert.equal(failed.finish(), undefined);
  }
});

test("a dirty write survives restore only with its original fork, tag and cached contents", () => {
  const { lab, board, words, finish } = fileTransfer("_Write");
  const [active] = lab.capture().pendingFileTransfers!;
  const copy = { image: 0x1005, address: 0x1805, source: 0x1400, length: 3, caller: 0x404780 };
  words(0x1804, 0x00ab, 0xcdef);
  lab.diskIO = new MacDiskIO(lab.diskIO.fileStops);
  lab.diskIO.files.restore(board, lab.calls, catalogue, [{ ...active!, copies: [copy] }]);
  assert.equal(finish()!.ranges[0]!.path, "Buffered write");
  const [saved] = lab.capture().cachedWrites!;
  assert.deepEqual(saved!.bytes, [0xab, 0xcd, 0xef]);
  assert.equal(saved!.previous[0], 0x7b);
  for (const invalid of [{ cache: 0x1804 }, { bytes: [0, 0, 0] }, { source: -1 }, { previous: [] },
    { imageOffset: 0x1004 }, { start: { ...saved!.start, fork: "data" as const } }]) {
    assert.throws(() => new MacDiskIO().cache.restore(board, [{ ...saved!, ...invalid }]));
  }
  const { cache } = new MacDiskIO();
  assert.throws(() => cache.restore(board, [saved!, saved!]));
  cache.restore(board, [saved!]);
  assert.deepEqual(cache.snapshot(board), [saved]);
  const sony = driver();
  sony.words(0x1220, 0, 0x1800);
  sony.words(0x122e, 0, 0x1000);
  sony.submit();
  const request = { ...sony.lab.diskIO.pending[0]!, medium: lab.diskIn("external")!.medium };
  assert.deepEqual(cache.complete(board, request, -44, 0), []);
  assert.deepEqual(cache.complete(board, request, 0, 7), []);
  assert.deepEqual(cache.complete(board, { ...request, buffer: 0x1400 }, 0, 512), []);
  assert.deepEqual(cache.snapshot(board), [saved]);
  assert.deepEqual(cache.complete(board, request, 0, 512), [], "the image still contains the old bytes");
  cache.restore(board, [saved!]);
  words(0x1748, 1);
  assert.deepEqual(cache.pending(board), []);
  words(0x1748, 2);
  words(0x17fe, 8);
  assert.deepEqual(cache.pending(board), []);
  words(0x17fe, 0x8008);
  lab.eject("external"); lab.mount(twoForks(), "external");
  assert.deepEqual(cache.snapshot(board), [], "a replacement disk cannot inherit a pending write");
});

test("sector stops follow rotational order and reconstruct repeated writes without changing the mounted disk", () => {
  const { lab, board, words, submit } = driver();
  const disk = twoForks();
  lab.mount(disk, "external");
  const medium = lab.diskIn("external")!.medium;
  medium.enableWrites();
  words(0x202, ...Array(12).fill(0x4e71)); // Keep ioResult pending.
  words(0x1224, 0, 1024);
  words(0x122e, 0, 1024);
  submit();
  function write(sector: number, image: Buffer) {
    const source = new Mac400kDisk(image);
    const start = sector * 2 * macSectorSpan + 58; // First half of track zero occupies the even slots.
    medium.writeDataField(0, start, Array.from({ length: macSectorSpan - 58 }, (_, i) => source.read(0, start + i)));
    lab.step();
    return lab.diskIO.sectors.committed;
  }
  const sectors = lab.diskIO.sectors;
  const later = Buffer.from(disk.bytes);
  later[1536] = 7;
  const first = write(3, later)!;
  assert.equal(first.buffer, 0x1600);
  assert.equal(matchesSectorWrite(first, "all", 2), true);
  assert.equal(matchesSectorWrite(first, "sector", 2), false);
  assert.equal(matchesSectorWrite(first, "sector", 3), true);
  assert.equal(matchesSectorWrite(first, "flush", 3), false);
  assert.equal(matchesSectorWrite(first, "off", 3), false);
  lab.step();
  assert.equal(sectors.committed, undefined);
  const header = Buffer.from(later);
  header.writeUInt16BE(3, 1024 + 34);
  header[1024 + 64 + 2] = 4;
  const second = write(2, header)!;
  assert.equal(second.buffer, 0x1400);
  assert.deepEqual(inspectSectorWrite(second, header).updates, ["Free blocks 0 → 3", "Link 3 1 → 4"]);
  const third = write(2, header)!;
  assert.equal(inspectSectorWrite(third, header).changes.length, 0);
  write(2, later);
  assert.deepEqual(Buffer.from(sectors.imageAfter(board, second)!), header);
  assert.deepEqual(Buffer.from(sectors.imageAfter(board, first)!), later);
  assert.deepEqual(Buffer.from(medium.exportImage()), later);
  assert.equal(write(4, later), undefined, "outside the pending request");
  assert.equal(sectors.imageAfter(board, first), undefined, "missing history");
  const last = write(3, later)!;
  lab.eject("external"); lab.mount(disk, "external");
  assert.equal(sectors.imageAfter(board, last), undefined, "different disk");
});

test("Sony file stops clip a multi-sector write to the actual count and both logical fork ends", () => {
  const { lab, board, words, submit } = driver();
  lab.mount(twoForks(), "external");
  words(0x1224, 0, 1536);
  words(0x122e, 0, 0xc00);
  words(0x20a, 1030); // Last byte is image $1005 inclusive.
  words(0x210, 0);
  const stops = lab.diskIO.fileStops;
  const tail = { ...point, fork: "data", offset: 1027 } as const;
  stops.set([tail, point, { ...tail, offset: 1028 }, { ...point, offset: 6 }, { ...point, offset: 4, enabled: false },
    { ...point, drive: "internal" }, { ...point, direction: "read" }]);
  submit();
  lab.step(); lab.step();
  assert.equal(lab.diskIO.recent.length, 0);
  lab.step();
  const { request, hits } = lab.diskIO.completed!;
  assert.deepEqual(hits, [
    { point: tail, imageOffset: 0xc03, address: 0x1403, value: 0xb4 },
    { point, imageOffset: 0x1005, address: 0x1805, value: 0x7b },
  ]);
  for (const [status, count] of [[-44, 1536], [0, 0], [0, 3], [0, 1537]] as const) {
    assert.deepEqual(stops.match(board, request, status, count), []);
  }
  stops.set([]);
  lab.step();
  assert.equal(lab.diskIO.completed, undefined);
  assert.equal(lab.diskIO.recent[0]!.hits.length, 2);
});

test("a replacement disk with identical contents cannot inherit a pending file stop, even on restore", () => {
  const { lab, board, words, submit } = driver();
  lab.mount(twoForks(), "external");
  words(0x122e, 0, 0x1000);
  lab.diskIO.fileStops.set([point]);
  submit();
  const request = lab.diskIO.pending[0]!;
  const stops = lab.diskIO.fileStops;
  assert.equal(stops.match(board, request, 0, 512).length, 1);
  lab.eject("external");
  lab.mount(twoForks(), "external");
  assert.deepEqual(stops.match(board, request, 0, 512), []);
  const pending = lab.capture().pendingDiskCalls!;
  const restored = new MacDiskIO(stops);
  restored.restore(board, lab.calls, catalogue, pending);
  assert.equal(restored.pending[0]!.medium, null);
  assert.deepEqual(stops.match(board, restored.pending[0]!, 0, 512), []);
});

test("MFS file stops require a unique current file, volume and allocation, and follow a relocated fork", () => {
  const { bytes } = twoForks(), entry = 5 * 512;
  const volume = inspectMfs(bytes);
  for (const wrong of [{ volume: "Other" }, { created: 456 }, { number: 9 }, { name: "Renamed" }, { offset: 8 }]) {
    assert.equal(macFileLocation(volume, { ...point, ...wrong }), undefined);
  }
  assert.equal(macFileLocation(volume, point), 0x1005);
  bytes[1024 + 66] = 0;
  assert.equal(macFileLocation(inspectMfs(bytes), point), undefined);
  bytes[1024 + 68] = 0x10; // Block 4 ends the relocated fork.
  bytes.writeUInt16BE(4, entry + 32);
  assert.equal(macFileLocation(inspectMfs(bytes), point), 0x1405);
  bytes.writeUInt16BE(2, entry + 32);
  assert.equal(macFileLocation(inspectMfs(bytes), point), undefined, "shared with the data fork");
  bytes.writeUInt16BE(4, entry + 32);
  const other = entry + 56;
  bytes[other] = 0x80;
  bytes.writeUInt32BE(8, other + 18);
  bytes.write("\x01B", other + 50);
  assert.equal(macFileLocation(inspectMfs(bytes), point), undefined, "duplicate file number");
  bytes.writeUInt32BE(9, other + 18);
  bytes.copyWithin(other + 50, entry + 50, entry + 55);
  assert.equal(macFileLocation(inspectMfs(bytes), point), undefined, "duplicate name");
});

test("stored file stops distinguish forks, drives and operations and reject invalid preferences", () => {
  const stops = createMacFileStops();
  const saved = [point, watch, watchWrite, creation, { ...point, fork: "data" }, { ...point, drive: "internal" },
    { ...point, direction: "read", enabled: false }];
  assert.deepEqual(stops.decode(JSON.stringify(saved)), saved);
  for (const wrong of [{ offset: -1 }, { enabled: 1 }, { fork: "other" }, { drive: 2 }, { direction: "seek" }]) {
    assert.deepEqual(stops.decode(JSON.stringify([{ ...point, ...wrong }])), []);
  }
  assert.deepEqual(stops.decode(JSON.stringify([point, point])), []);
  assert.deepEqual(stops.decode(JSON.stringify([{ ...creation, number: 9 }])), []);
  assert.deepEqual(stops.decode("{"), []);
});
