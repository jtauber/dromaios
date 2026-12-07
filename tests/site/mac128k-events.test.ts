import assert from "node:assert/strict";
import { test } from "node:test";
import { MacEventDelivery } from "../../site/interactive/mac128k-events.js";
import { createMacEventStops, macEventCondition } from "../../site/interactive/mac128k-event-stops.js";
import { create68000Mac128k } from "../../src/machines/generated/68000/mac-128k.js";

test("delivered events require a matching caller, a true result and a complete record in guest RAM", () => {
  const board = create68000Mac128k({ firmware: null }), events = new MacEventDelivery();
  board.via.write(3, 0x10); board.via.write(1, 0);
  const cpu = board.cpu.snapshot();
  const put = (address: number, bytes: number[]) => bytes.forEach((b, i) => board.ram.write(address + i, b));
  function boundary(pc: number, sp: number, opcode: number, next: number, nextSp: number) {
    events.observe(board, { outcome: "executed", accesses: [], instruction: { address: pc, bytes: [opcode >>> 8, opcode & 255] },
      before: { ...cpu, pc, physicalPc: pc, a7: sp }, after: { ...cpu, pc: next, physicalPc: next, a7: nextSp } });
  }
  const call = (op: number) => boundary(0x456, 0x1000, op, 0x401018, 0xffa);
  const back = (pc: number, sp: number) => boundary(0x400100, sp - 4, 0x4e75, pc, sp);
  put(0x1000, [0xab, 2, 0x20, 0, 0xff, 0xff, 1, 0]); // Tagged pointer into a mirror of RAM $002000.
  put(0x2000, [0, 3, 0xfe, 0xdc, 0x22, 0x69, 0xf0, 0, 0, 1, 0xff, 0xf0, 0xff, 0xff, 1, 0x80]);
  call(0xa971); back(0x458, 0x1006); // _EventAvail only peeks.
  assert.equal(events.last, undefined);
  call(0xa970); back(0x45a, 0x1006); back(0x458, 0x1004);
  assert.equal(events.last, undefined);
  back(0x458, 0x1006);
  const captured = events.last;
  assert.deepEqual(captured, { address: 0x2000, returnPc: 0x458, kind: 3, message: 0xfedc2269,
    ticks: 0xf0000001, x: -1, y: -16, modifiers: 0x180 });
  put(0x2000, [0, 0]); put(0x1006, [0]); call(0xa970); back(0x458, 0x1006);
  assert.equal(events.last, captured, "an idle poll may overwrite the guest buffer");
  put(0x1006, [1]);
  for (const pointer of [[0, 0, 0, 0], [0, 0, 0x20, 1], [0, 1, 0xff, 0xfe], [0, 0xdf, 0xe1, 0xfe]]) {
    put(0x1000, pointer);
    const before = board.snapshot();
    call(0xa970); back(0x458, 0x1006);
    assert.equal(events.last, captured);
    assert.deepEqual(board.snapshot(), before);
  }
});

test("event stops distinguish new deliveries, event kinds and optional window pointers", () => {
  const stops = createMacEventStops();
  const disk = { kind: 6, message: 0x19d08, address: 0x19b66, returnPc: 0x6570, ticks: 20, x: 471, y: 45, modifiers: 0x80 };
  const folder = { ...disk, message: 0x19db2 }, key = { ...disk, kind: 3, message: 0x2269 };
  const exact = { ...macEventCondition(disk, true), enabled: true };
  const anyWindow = { ...macEventCondition(disk, false), enabled: true };
  assert.deepEqual(macEventCondition(key, true), { kind: 3 });
  assert.deepEqual(macEventCondition({ ...folder, kind: 8 }, true), { kind: 8, windowPointer: folder.message });
  stops.set(stops.decode(JSON.stringify([exact, { ...anyWindow, enabled: false }])));
  assert.equal(stops.hit(undefined, undefined), undefined);
  assert.equal(stops.hit(undefined, folder), undefined);
  assert.equal(stops.hit(folder, { ...disk, kind: 8 }), undefined);
  assert.equal(stops.hit(folder, key), undefined);
  assert.equal(stops.hit(disk, disk), undefined, "an idle poll retains the same capture");
  assert.match(stops.hit(disk, { ...disk })!, /updateEvt · window \$019D08.*\$006570/);
  assert.ok(stops.hit(undefined, { ...disk, message: 0xab019d08 }), "a pointer tag leaves the window address unchanged");
  stops.set([anyWindow]);
  assert.ok(stops.hit(disk, folder));
  stops.set([{ ...anyWindow, enabled: false }]);
  assert.equal(stops.hit(undefined, disk), undefined);
  for (const invalid of [[exact, exact], [{ ...exact, kind: 3 }], [{ ...exact, windowPointer: 0x1000000 }],
    [{ kind: 0, enabled: true }], [{ kind: 1, enabled: 1 }], null]) {
    assert.deepEqual(stops.decode(JSON.stringify(invalid)), []);
  }
});
