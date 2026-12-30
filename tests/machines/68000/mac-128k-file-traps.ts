import assert from "node:assert/strict";
import { createInstructionDebugger } from "../../../site/interactive/instruction-debugger.js";
import { macStorage } from "../../../site/interactive/mac128k-inspection.js";
import { Mac128kSession, type MacCheckpoint } from "../../../site/interactive/mac128k-session.js";
import { stepOverMac128k } from "../../../site/interactive/mac128k-step-over.js";
import { inspectMacTrapReturn, macTrapBreakpoint } from "../../../site/interactive/mac128k-toolbox.js";
import { finderToolbox } from "../../site/mac128k-toolbox-fixture.js";
import { inspectMfs } from "../../../site/interactive/mfs.js";
import { reach } from "./mac-128k-lab.js";
import { macSession } from "./mac-128k-session.js";

/** Replay MacWrite's first data read from the same boundary, including the nested Sony request. */
export function verifyMemoSteps(original: Mac128kSession, start: MacCheckpoint) {
  const lab = new Mac128kSession(finderToolbox);
  lab.rom = original.rom;
  const debug = createInstructionDebugger();
  const location = () => macStorage(lab.board!.cpu.snapshot().pc, lab.board!.via.overlay());
  let record: ReturnType<typeof lab.step>;
  function run(kind: "breakpoint" | "over" | "out", breakpoint?: ReturnType<typeof macTrapBreakpoint>) {
    while (!debug.beforeStep(location, breakpoint)) {
      record = lab.step();
      debug.observeBoundary();
    }
    assert.equal(debug.stop?.kind, kind);
  }
  function over() {
    stepOverMac128k(lab.board!, debug, () => record);
    run("over");
  }
  function returned() {
    const cpu = lab.board!.cpu.snapshot();
    assert.equal(cpu.pc, 0xcacc);
    assert.deepEqual(cpu, original.board!.cpu.snapshot());
    assert.deepEqual(macSession(lab.board!).bytes(0x19e14, 20), macSession(original.board!).bytes(0x19e14, 20));
    assert.deepEqual(inspectMacTrapReturn(lab.board!, lab.calls.returnedTrap!, cpu.a7, finderToolbox).map(r => r.value),
      ["0 (noErr)", "$018950", "0 (noErr)", "20 bytes", "20 ($00000014)", "$019E14"]);
  }

  lab.restore(start);
  over();
  returned();
  const history = lab.calls.history.matching("files");
  assert.deepEqual(history.map(e => [e.frame.call.caller, e.inline, e.frame.status]),
    [[0xcaca, 0xa002, "returned"], [0x4045e4, 0xa402, "returned"]]);
  assert.deepEqual(history[0]!.arguments[1], { name: "ioRefNum", slot: 0x18968, value: "92 (file 8 on System Disk)", target: 0x10a6 });
  assert.deepEqual(history[1]!.arguments.map(r => r.value),
    ["$0003A4", "-5 (driver)", "$0012F8", "512 bytes", "1 (from start)", "230400 ($00038400)", "1", "$4045E8"]);
  assert.deepEqual(history[1]!.result.map(r => r.value), ["0 (noErr)", "$0003A4", "1 (in progress)"]);

  lab.restore(start);
  debug.run(location());
  run("breakpoint", macTrapBreakpoint(0xa402, finderToolbox.labels, () => lab.board!));
  assert.equal(location().address, 0x4045e4);
  over();
  assert.equal(location().address, 0x4045e6);
  assert.equal(lab.calls.returnedTrap?.trapOpcode, 0xa402);
  lab.restore(lab.capture());
  const frame = lab.calls.frames.find(f => f.call.caller === 0xcaca);
  assert.ok(frame);
  assert.equal(frame.call.parameterBlock, 0x18950);
  lab.calls.stepOut(lab.board!, debug, frame, finderToolbox.labels);
  run("out");
  returned();

  lab.restore(start);
  const header = verifySector450(lab);
  returned();
  verifyCachedRead(lab, header);
}

function verifySector450(lab: Mac128kSession) {
  const image = lab.disk!.medium.exportImage(), sector = Buffer.from(image.subarray(0x38400, 0x38600));
  const volume = inspectMfs(image), target = volume.fileAt(0x38400)!;
  assert.deepEqual([target.file.name, target.file.number, target.fork, target.offset], ["Sample Memo", 8, "data", 0]);
  const { word, long, bytes } = macSession(lab.board!);
  const stores: number[] = [];
  const detach = lab.board!.ram.observeWrites(({ address }) => {
    if (address >= 0x12f8 && address < 0x14f8) stores.push(address);
  });
  reach(lab, 0x40224a, 500_000, cpu => cpu.a0 === 0x13f8 && long(0x3d2) === 0x38400);
  detach();
  assert.deepEqual(stores, Array.from({ length: 256 }, (_, i) => 0x12f8 + i));
  assert.deepEqual(bytes(0x12f8, 256), sector.subarray(0, 256));
  assert.deepEqual([word(0x3b4), long(0x3cc)], [1, 0]);
  const halfway = lab.capture();
  // Arm after saving. The last header byte and the very next byte both reach
  // the driver, but only the first will be copied into MacWrite's buffer.
  const point = { drive: "internal", volume: "System Disk", created: volume.created, name: "Sample Memo",
    number: 8, fork: "data", offset: 0x13, direction: "read", enabled: true } as const;
  const watch = { ...point, direction: "file-read" } as const;
  lab.diskIO.fileStops.set([point, { ...point, offset: 0x14 }, { ...point, fork: "resource" }, { ...point, direction: "write" },
    watch, { ...watch, offset: 0x14 }, { ...watch, fork: "resource" }]);

  function finish() {
    const { bytes, word } = macSession(lab.board!);
    const [request] = lab.diskIO.pending;
    assert.ok(request);
    assert.deepEqual([request.drive, request.offset, request.buffer, request.requested, request.callback],
      ["internal", 0x38400, 0x12f8, 512, 0x4045e8]);
    assert.deepEqual(request.file, { caller: 0xcaca, name: "_Read", block: 0x18950, buffer: 0x19e14, requested: 20 });
    lab.calls.history.clear();
    for (let i = 0; i < 10_000 && !lab.diskIO.completed?.hits.length; i++) lab.step();
    const done = lab.diskIO.completed!;
    assert.equal(done.request, request);
    assert.deepEqual([done.pc, done.status, done.count, lab.board!.cpu.snapshot().pc], [0x401170, 0, 512, 0x401174]);
    assert.deepEqual(done.instruction?.bytes, [0x31, 0x40, 0, 0x10]);
    assert.deepEqual(done.hits.map(hit => [hit.point.offset, hit.imageOffset, hit.address, hit.value]), [
      [0x13, 0x38413, 0x130b, 1], [0x14, 0x38414, 0x130c, 0],
    ]);
    assert.deepEqual([word(0x3b4), word(0x18960)], [0, 1], "the enclosing file read is still pending");
    assert.equal(lab.diskIO.files.recent.length, 0);
    assert.deepEqual(bytes(0x12f8, 512), sector);
    return lab.board!.snapshot();
  }
  const completed = finish();
  lab.restore(JSON.parse(JSON.stringify(halfway)));
  assert.equal(lab.diskIO.recent.length, 0);
  assert.deepEqual(finish(), completed);

  reach(lab, 0x4045e8, 20);
  const { machine, bytes: copied } = macSession(lab.board!);
  const writes: number[] = [];
  let copying: MacCheckpoint | undefined;
  const stop = machine.ram.observeWrites(({ address }) => {
    if (address >= 0x19e14 && address < 0x19e28) writes.push(address);
  });
  for (let offset = 16; offset >= 0; offset -= 4) {
    const cpu = reach(lab, 0x403454, 150);
    assert.deepEqual([cpu.a0, cpu.a1], [0x12fc + offset, 0x19e18 + offset]);
    const reads: number[] = [];
    const move = lab.step(address => reads.push(address));
    assert.deepEqual(move.instruction?.bytes, [0x23, 0x20]);
    const range = (start: number) => [0, 1, 2, 3].map(i => start + offset + i);
    assert.deepEqual(reads, range(0x12f8));
    assert.deepEqual(writes.splice(0).sort((a, b) => a - b), range(0x19e14));
    assert.deepEqual(copied(0x19e14 + offset, 4), sector.subarray(offset, offset + 4));
    if (offset === 12) copying = lab.capture();
  }
  stop();
  reach(lab, 0xcacc, 150);
  assert.deepEqual(copied(0x19e14, 20), sector.subarray(0, 20));
  assert.equal(machine.ram.read(0x19e27), 1);
  assert.equal(lab.diskIO.recent.length, 1);
  const header = lab.diskIO.files.completed!;
  assert.deepEqual(header.hits, [{ point: watch, imageOffset: 0x38413, address: 0x19e27, value: 1 }]);
  assert.deepEqual(header.preview, [...sector.subarray(0, 20)]);
  assert.deepEqual(header.ranges, [{ forkOffset: 0, sector: 450, imageOffset: 0x38400,
    address: 0x19e14, length: 20, path: "Cache refill", dirty: false, cached: 0x12f8, caller: 0x404780 }]);
  lab.restore(JSON.parse(JSON.stringify(copying)));
  reach(lab, 0xcacc, 150);
  assert.deepEqual(lab.diskIO.files.completed!.ranges, header.ranges);
  assert.deepEqual(lab.diskIO.files.completed!.hits, header.hits);
  return { sector, watch };
}

function verifyCachedRead(lab: Mac128kSession, { sector, watch }: ReturnType<typeof verifySector450>) {
  const copy = reach(lab, 0x404780, 500);
  const { word } = macSession(lab.board!);
  assert.deepEqual([word(copy.pc), word(0x12f6), copy.a0, copy.a1, copy.d0], [0xa02e, 450, 0x130c, 0x189cc, 120]);
  reach(lab, 0x403454, 100);
  const cached = lab.capture();
  for (const replay of [false, true]) {
    if (replay) lab.restore(JSON.parse(JSON.stringify(cached)));
    reach(lab, 0xcb00, 250);
    assert.equal(lab.diskIO.recent.length, 0);
    const body = lab.diskIO.files.completed!;
    assert.deepEqual([body.caller, body.count, body.ranges[0]!.path, body.ranges[0]!.cached], [0xcafe, 120, "Cache hit", 0x130c]);
    assert.deepEqual(body.hits, [{ point: { ...watch, offset: 0x14 }, imageOffset: 0x38414, address: 0x189cc, value: 0 }]);
    assert.deepEqual(macSession(lab.board!).bytes(0x189cc, 120), sector.subarray(20, 140));
  }
}
