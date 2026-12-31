import assert from "node:assert/strict";
import { test } from "node:test";
import { createBbcDebugger } from "../../site/interactive/bbc-debugger.js";
import { dfsCatalogue, dfsFileAt, dfsName, dfsRange } from "../../site/interactive/bbc-disc.js";
import { createBbcFileStops } from "../../site/interactive/bbc-file-stops.js";
import { describeSectorWrite, matchesSectorWrite } from "../../site/interactive/bbc-sector-writes.js";
import { createBbcSession } from "../../site/interactive/bbc-session.js";

function image() {
  const bytes = new Uint8Array(12 * 256);
  bytes.set(Buffer.from("TEST    Abc    EOTHER  $"));
  bytes.set([16, 0, 12], 0x105);
  bytes.set([0, 0, 0, 0, 2, 1, 0, 9], 0x108);
  bytes.set([0, 0, 0, 0, 1, 0, 0, 2], 0x110);
  bytes.set([1, 2, 3, 4], 0x9fe);
  bytes[0x900] = 0x42;
  return bytes;
}

test("an SSD export keeps its own completed sector through a rewrite, a late byte and a disc change", () => {
  const session = createBbcSession({ os: null, basic: null, dfs: null });
  session.insertDisc("test.ssd", image(), true);
  const { drive } = session.bbc, { fdc } = session.machine;
  const history = () => session.sectorWrites.history;
  function command(code: number, ...params: number[]) {
    fdc.write(0, code);
    for (const byte of params) fdc.write(1, byte);
  }
  let tick = 0;
  function wait(ready: () => boolean) {
    const end = tick + 2_000_000;
    while (!ready() && tick < end) drive.tick(++tick);
    assert.ok(ready());
  }
  command(0x35, 0x0d, 12, 10, 0xc8);
  command(0x3a, 0x23, 0x48);
  drive.sync(0);
  wait(() => drive.position === 1 && fdc.snapshot().ready);
  function write(value: number, count = 256) {
    command(0x4b, 0, 9, 0x21);
    for (let i = 0; i < count; i++) {
      wait(() => fdc.pending());
      fdc.acknowledge();
      fdc.write(4, value);
    }
    wait(() => !(fdc.status() & 0x80));
    fdc.acknowledge();
    return fdc.read(1);
  }
  assert.equal(write(0x81), 0);
  const first = history()[0]!;
  assert.ok(matchesSectorWrite("changed", first));
  assert.ok(matchesSectorWrite({ sector: 9 }, first));
  assert.ok(!matchesSectorWrite("catalogue", first));
  assert.match(describeSectorWrite(first), /E.ABC/);
  assert.equal(write(0x81), 0);
  assert.ok(matchesSectorWrite("all", history()[0]!));
  assert.ok(!matchesSectorWrite("changed", history()[0]!));
  assert.equal(write(0x32, 4), 0x0a);
  assert.equal(history().length, 2);
  assert.equal(drive.image(0x900, 0x901)[0], 0x32);
  first.exportSsd().fill(0);
  assert.equal(first.exportSsd()[0x900], 0x81);
  assert.equal(write(0x42), 0);
  assert.equal(history()[0]!.changes[0]!.before, 0x32);
  assert.equal(first.exportSsd()[0x900], 0x81);
  session.insertDisc("other.ssd", image());
  assert.equal(history().length, 0);
});

test("DFS splits a selection at the track boundary, clips to EOF and excludes sector padding", () => {
  const catalogue = dfsCatalogue(image())!, file = catalogue.files[0]!;
  assert.deepEqual(dfsRange(file, 254, 8), [
    { offset: 254, length: 2, track: 0, sector: 9, sectorOffset: 254, imageOffset: 0x9fe },
    { offset: 256, length: 2, track: 1, sector: 0, sectorOffset: 0, imageOffset: 0xa00 },
  ]);
  assert.equal(dfsName("e.Abc"), "E.ABC");
  for (const [offset, length] of [[-1, 1], [0, NaN], [258, 1], [1, 0], [1.5, 1]] as const) {
    assert.deepEqual(dfsRange(file, offset, length), []);
  }
  for (const span of dfsRange(file, 0, 512)) {
    for (let i = 0; i < span.length; i++) {
      assert.deepEqual(dfsFileAt(catalogue, span.imageOffset + i), { file, offset: span.offset + i, name: "E.ABC" });
    }
  }
  for (const at of [0, 256, 0x201, 0x8ff, 0xa02, 0xaff, 0xc00]) assert.equal(dfsFileAt(catalogue, at), undefined);
});

test("DFS stops refuse duplicate names and shared sectors, including another file's final padding", () => {
  const bytes = image();
  bytes.set(Buffer.from("ABC    e"), 16);
  assert.equal(dfsFileAt(dfsCatalogue(bytes)!, 0x900), undefined);
  bytes.set(Buffer.from("ABC    $"), 16);
  bytes[0x117] = 10;
  const catalogue = dfsCatalogue(bytes)!;
  assert.equal(dfsFileAt(catalogue, 0x900)?.name, "E.ABC");
  for (const order of [catalogue.files, catalogue.files.slice().reverse()]) {
    assert.equal(dfsFileAt({ ...catalogue, files: order }, 0xa01), undefined);
  }
  const point = { title: "TEST", name: "E.ABC", direction: "read", offset: 0, enabled: true };
  const stops = createBbcFileStops();
  assert.deepEqual(stops.decode("bad JSON"), []);
  assert.deepEqual(stops.decode(JSON.stringify([point, null, { ...point, offset: -1 }, { ...point, name: "ABC" },
    { ...point, direction: "both" }, { ...point, enabled: 1 }])), [point]);
});

test("DFS checkpoint links cannot cross a sector or the end of RAM", () => {
  const roms = { os: null, basic: null, dfs: null };
  const session = createBbcSession(roms);
  session.insertDisc("test.ssd", image());
  const saved = session.snapshot();
  const span = { imageOffset: 0x900, address: 0x7f00, length: 256, direction: "read" } as const;
  for (const invalid of [{ imageOffset: 0x901 }, { address: 0x7f01 }, { imageOffset: 0 }, { length: 0 }]) {
    const dfs = { spans: [{ ...span, ...invalid }], outgoing: [] };
    assert.throws(() => createBbcSession(roms, {}, { ...saved, dfs }), /DFS|span/);
  }
});

test("a requested 8271 read earns a DFS RAM link only on the matching store, even with a zero load address", () => {
  const roms = { os: null, basic: null, dfs: null };
  const snapshot = createBbcSession(roms).snapshot();
  const board = { ...snapshot.board, cpu: { ...snapshot.board.cpu, pc: 0xd0a } };
  const session = createBbcSession(roms, {}, { ...snapshot, board });
  session.insertDisc("test.ssd", image());
  const { ram, fdc } = session.machine;
  // A small RAM program with the DFS handler's two branches, followed by
  // another read of the same latch without an outstanding request.
  [0xad, 0x84, 0xfe, 0xa4, 0xa5, 0xf0, 0x1c, 0xac, 0xd5, 0x10, 0xf0, 5]
    .forEach((value, i) => ram.write(0xd0a + i, value));
  [0x91, 0xa6, 0xad, 0x84, 0xfe].forEach((value, i) => ram.write(0xd1b + i, value));
  ram.write(0xa5, 1); ram.write(0x10d5, 0);
  ram.write(0xa6, 0x17); ram.write(0xa7, 0x0b);
  fdc.write(0, 0x3a); fdc.write(1, 0x23); fdc.write(1, 0x48);
  session.bbc.drive.sync(0);
  fdc.pins(true, false, true, false);
  fdc.write(0, 0x53);
  for (const byte of [0, 9, 0x21]) fdc.write(1, byte);
  fdc.header(9); fdc.receive(0x42); fdc.acknowledge();
  const debug = createBbcDebugger(() => session, {});
  const point = { title: "TEST", name: "E.ABC", direction: "read", offset: 0, enabled: true } as const;
  debug.fileStops.set([point]);
  debug.start();
  for (let i = 0; i < 5; i++) {
    debug.step();
    assert.equal(debug.beforeStep(), false);
    assert.equal(session.discBuffer(0x900), undefined);
  }
  debug.step();
  assert.match(debug.stop!.detail!, /E\.ABC.*\$42.*\$0D0A.*\$0D1B.*\$0B17/);
  assert.equal(ram.read(0xb17), 0x42);
  assert.deepEqual(session.discBuffer(0x900), { direction: "read", address: 0xb17 });
  for (const changed of [{ enabled: false }, { title: "ELSE" }, { direction: "write" }, { offset: 1 }] as const) {
    debug.fileStops.set([{ ...point, ...changed }]);
    assert.equal(debug.fileStops.match(session), undefined);
  }
  debug.fileStops.set([point]);
  debug.start(); debug.step();
  assert.equal(debug.beforeStep(), false);
  assert.equal(session.discTransfer, undefined);
  fdc.write(2, 1);
  session.ejectDisc();
  session.insertDisc("test.ssd", image());
  assert.equal(session.discBuffer(0x900), undefined);
});
