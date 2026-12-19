import assert from "node:assert/strict";
import { test } from "node:test";
import { create68000Mac128k } from "../../src/machines/generated/68000/mac-128k.js";
import { MacDiskIO } from "../../site/interactive/mac128k-disk-io.js";
import { macStopMatches } from "../../site/interactive/mac128k-inspection.js";
import { Mac128kSession } from "../../site/interactive/mac128k-session.js";
import { finderToolbox as catalogue } from "./mac128k-toolbox-fixture.js";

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
