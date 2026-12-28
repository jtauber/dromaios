import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Dos33Disk } from "../../src/components/devices/dos33-disk.js";
import { Cpu6502 } from "../../src/components/cpus/generated/6502-cpu.js";
import { families } from "../../src/components/cpus/semantics/generated/6502.js";
import { instructionCatalogue6502 } from "../../site/6502-instruction-catalogue.js";
import { apple2WalkthroughInput, createApple2Session } from "../../site/interactive/apple2-session.js";
import { softwareCheckpointMatches, softwareInspectionAvailable, softwareWalkthroughAvailable } from "../../site/interactive/apple2-software-walkthrough.js";
import type { SoftwareCheckpoint, SoftwareWalkthrough } from "../../site/interactive/apple2-software-walkthrough.js";

const record = JSON.parse(readFileSync("docs/software/ultima-iv.md", "utf8").match(/```json\n([\s\S]*?)```/)![1]!);
const step: SoftwareCheckpoint = { title: "Combat command", address: "71D7", bytes: record.combat.stops.command.bytes,
  prepare: "Wait for combat.", observe: "Combat mode.", when: [{ address: 11, bytes: [128] }], inspect: [], limit: 1000 };
const tour: SoftwareWalkthrough = { id: "test", title: "Loaded game", setup: "", requires: [record.stops.command, record.save.start], steps: [step] };

test("software keys distinguish Down from Return and let the guest acknowledge disk prompts", () => {
  assert.deepEqual(apple2WalkthroughInput("ArrowDown"), [10]);
  assert.deepEqual(apple2WalkthroughInput("\n"), [13]);
  assert.deepEqual(apple2WalkthroughInput("Escape"), [27]);
});

test("software stops in the Language Card require the selected bank even with identical bytes", () => {
  const { machine } = createApple2Session();
  const field: SoftwareCheckpoint = { ...step, address: "D87E", bytes: [0x59], space: "lc-bank1", when: [] };
  machine.bank1.write(0x87e, 0x59);
  machine.bank2.write(0x87e, 0x59);
  assert.equal(softwareCheckpointMatches(machine, field), false);
  machine.language.read(0);
  assert.equal(softwareCheckpointMatches(machine, field), false);
  machine.language.read(8);
  const before = machine.snapshot();
  assert.equal(softwareCheckpointMatches(machine, field), true);
  assert.deepEqual(machine.snapshot(), before);
  machine.bank1.write(0x87e, 0);
  assert.equal(softwareCheckpointMatches(machine, field), false);
});

test("software stops require loaded instructions and matching mode, without operating guest hardware", () => {
  const { machine } = createApple2Session();
  assert.equal(softwareWalkthroughAvailable(undefined, tour), false);
  assert.equal(softwareWalkthroughAvailable(machine, tour), false);
  for (const check of tour.requires) {
    assert.ok("address" in check);
    check.bytes.forEach((byte, i) => machine.ram.write(check.address + i, byte));
  }
  assert.equal(softwareWalkthroughAvailable(machine, tour), true);
  step.bytes.forEach((byte, i) => machine.ram.write(0x71d7 + i, byte));
  assert.equal(softwareCheckpointMatches(machine, step), false);
  machine.ram.write(11, 128);
  const before = machine.snapshot();
  assert.equal(softwareCheckpointMatches(machine, step), true);
  assert.deepEqual(machine.snapshot(), before);
  machine.ram.write(0x71d7, 0);
  assert.equal(softwareCheckpointMatches(machine, step), false);
  machine.ram.write(0x40c0, 0);
  assert.equal(softwareWalkthroughAvailable(machine, tour), false);
});

test("a boot walkthrough recognises the mounted disk before the game reaches RAM", () => {
  const { machine } = createApple2Session();
  const boot = { ...tour, requires: [{ diskOffset: 1024, bytes: [42, 43] }] };
  const image = new Uint8Array(35 * 16 * 256);
  assert.equal(softwareWalkthroughAvailable(machine, boot), false);
  machine.disk.insert(new Dos33Disk(image));
  assert.equal(softwareWalkthroughAvailable(machine, boot), false);
  image.set([42, 43], 1024);
  machine.disk.insert(new Dos33Disk(image));
  const before = machine.disk.snapshot();
  assert.equal(softwareWalkthroughAvailable(machine, boot), true);
  assert.deepEqual(machine.disk.snapshot(), before);
  machine.disk.eject();
  assert.equal(softwareWalkthroughAvailable(machine, boot), false);
});

test("observed software stops require the executed instruction’s data transfer, even when RAM already holds the expected byte", () => {
  const { machine } = createApple2Session(), { ram } = machine;
  const instructions = instructionCatalogue6502(Object.values(families).flat());
  const access = { kind: "read" as const, address: 0x7d71, value: 0x71 };
  const endpoint = { ...step, address: "7A43", bytes: [0xb1, 0x75], when: [], after: { pc: 0x7a45, access } };
  endpoint.bytes.forEach((byte, i) => ram.write(0x7a43 + i, byte));
  ram.write(0x75, 0x70); ram.write(0x76, 0x7d); ram.write(0x7d70, 0xdc); ram.write(0x7d71, 0x71);
  const read = (y: number) => {
    machine.cpu = new Cpu6502(machine.memory, { ...machine.cpu.snapshot(), pc: 0x7a43, y });
    return machine.step();
  };
  assert.equal(softwareCheckpointMatches(machine, endpoint), false);
  assert.equal(softwareCheckpointMatches(machine, endpoint, read(0), instructions), false);
  const result = read(1);
  assert.ok(softwareCheckpointMatches(machine, endpoint, result, instructions));
  const fetch = { ...access, address: 0x7a44, value: 0x75 };
  assert.equal(softwareCheckpointMatches(machine, { ...endpoint, after: { pc: 0x7a45, access: fetch } }, result, instructions), false);
  ram.write(0x7d71, 0x72);
  assert.equal(softwareCheckpointMatches(machine, endpoint, read(1), instructions), false);
});

test("party and enemy links follow upper RAM mapping without toggling it", () => {
  const { machine } = createApple2Session();
  const party = { label: "Position", address: 0, space: "ram" as const };
  const health = { label: "Health", address: 0xec18, space: "lc-upper" as const };
  assert.equal(softwareInspectionAvailable(undefined, party), false);
  assert.equal(softwareInspectionAvailable(machine, party), true);
  assert.equal(softwareInspectionAvailable(machine, health), false);
  const before = machine.snapshot();
  for (let i = 0; i < 5; i++) softwareInspectionAvailable(machine, health);
  assert.deepEqual(machine.snapshot(), before);
  machine.language.read(0); // Explicit guest switch operation for this fixture only.
  assert.equal(softwareInspectionAvailable(machine, health), true);
  machine.language.read(2);
  assert.equal(softwareInspectionAvailable(machine, health), false);
});

test("a stored Heal mixture stop requires MIX and its Heal selection at the shared overlay address", () => {
  const { machine } = createApple2Session();
  const authored = record.walkthroughs.find((tour: { id: string }) => tour.id === "ultima4-magic").steps[2];
  const stored = record.magic.stops.mixtureStored;
  const checkpoint: SoftwareCheckpoint = { ...authored, address: stored.address.toString(16), bytes: stored.bytes };
  for (const [i, byte] of checkpoint.bytes.entries()) machine.ram.write(stored.address + i, byte);
  assert.equal(softwareCheckpointMatches(machine, checkpoint), false);
  const overlay = checkpoint.when[0]!;
  for (const [i, byte] of overlay.bytes.entries()) machine.ram.write(overlay.address + i, byte);
  machine.ram.write(0x8a09, 6); // Gate, not Heal.
  assert.equal(softwareCheckpointMatches(machine, checkpoint), false);
  machine.ram.write(0x8a09, 7);
  const before = machine.snapshot();
  assert.equal(softwareCheckpointMatches(machine, checkpoint), true);
  assert.deepEqual(machine.snapshot(), before);
  machine.ram.write(0x8800, 0x20); // A shop can replace MIX at the same address.
  assert.equal(softwareCheckpointMatches(machine, checkpoint), false);
});

test("the companion combat stops distinguish whose turn it is at the same instruction", () => {
  const { machine } = createApple2Session();
  const authored = record.walkthroughs.find((tour: { id: string }) => tour.id === "ultima4-companions");
  const stop = record.companions.stops.firstTurn;
  const checkpoints: SoftwareCheckpoint[] = authored.steps.slice(5, 7).map((step: SoftwareCheckpoint) => ({
    ...step, address: stop.address.toString(16), bytes: stop.bytes,
  }));
  for (const [i, byte] of (stop.bytes as number[]).entries()) machine.ram.write(stop.address + i, byte);
  machine.ram.write(11, 128); machine.ram.write(15, 2); machine.ram.write(0xd4, 1);
  assert.deepEqual(checkpoints.map(step => softwareCheckpointMatches(machine, step)), [true, false]);
  machine.ram.write(0xd4, 2);
  const before = machine.snapshot();
  assert.deepEqual(checkpoints.map(step => softwareCheckpointMatches(machine, step)), [false, true]);
  assert.deepEqual(machine.snapshot(), before);
  machine.ram.write(11, 1);
  assert.ok(checkpoints.every(step => !softwareCheckpointMatches(machine, step)));
});

test("room stops reject outdoor combat and require the selected actor and established exit", () => {
  const { machine } = createApple2Session();
  const authored = record.walkthroughs.find((tour: { id: string }) => tour.id === "ultima4-rooms");
  const stop = record.companions.stops.firstTurn;
  const checkpoint: SoftwareCheckpoint = { ...authored.steps[8], address: stop.address.toString(16), bytes: stop.bytes };
  for (const [i, byte] of (stop.bytes as number[]).entries()) machine.ram.write(stop.address + i, byte);
  for (const condition of checkpoint.when) for (const [i, byte] of condition.bytes.entries()) machine.ram.write(condition.address + i, byte);
  const before = machine.snapshot();
  assert.equal(softwareCheckpointMatches(machine, checkpoint), true);
  assert.deepEqual(machine.snapshot(), before);
  for (const [address, value] of [[11, 128], [0xd4, 1], [0x7a7d, 0], [0, 6]] as const) {
    const original = machine.ram.read(address); machine.ram.write(address, value);
    assert.equal(softwareCheckpointMatches(machine, checkpoint), false);
    machine.ram.write(address, original);
  }
});

test("room trigger stops distinguish coordinates and scan boundaries; re-entry clears the exit restriction only after placement", () => {
  const { machine } = createApple2Session();
  const authored = record.walkthroughs.find((tour: { id: string }) => tour.id === "ultima4-room-rules");
  function checkpoint(index: number, stop: { address: number; bytes: number[] }): SoftwareCheckpoint {
    const result: SoftwareCheckpoint = { ...authored.steps[index], address: stop.address.toString(16), bytes: stop.bytes };
    for (const [i, byte] of stop.bytes.entries()) machine.ram.write(stop.address + i, byte);
    for (const condition of result.when) for (const [i, byte] of condition.bytes.entries()) machine.ram.write(condition.address + i, byte);
    return result;
  }
  const upper = checkpoint(2, record.rooms.stops.trigger);
  const lower = { ...upper, ...authored.steps[5], address: upper.address, bytes: upper.bytes };
  assert.deepEqual([upper, lower].map(step => softwareCheckpointMatches(machine, step)), [true, false]);
  machine.ram.write(7, 7);
  assert.deepEqual([upper, lower].map(step => softwareCheckpointMatches(machine, step)), [false, true]);
  machine.ram.write(0xd8, 4); // A later descriptor, still at the same scan instruction.
  assert.equal(softwareCheckpointMatches(machine, lower), false);
  const applied = checkpoint(3, record.rooms.stops.triggered);
  assert.equal(softwareCheckpointMatches(machine, applied), true);
  machine.ram.write(0xd8, 0);
  assert.equal(softwareCheckpointMatches(machine, applied), false);
  const refused = checkpoint(4, record.rooms.stops.exitRejected);
  assert.equal(softwareCheckpointMatches(machine, refused), true);
  for (const [address, value] of [[6, 10], [7, 4], [0x7a7d, 0]] as const) {
    const original = machine.ram.read(address); machine.ram.write(address, value);
    assert.equal(softwareCheckpointMatches(machine, refused), false);
    machine.ram.write(address, original);
  }
  const placed = checkpoint(11, record.rooms.stops.placed);
  const before = machine.snapshot();
  assert.equal(softwareCheckpointMatches(machine, placed), true);
  assert.deepEqual(machine.snapshot(), before);
  machine.ram.write(0x7a7d, 255);
  assert.equal(softwareCheckpointMatches(machine, placed), false);
});

test("Covetous ladder stops distinguish two levels at the same coordinates and validate the ladder tile", () => {
  const { machine } = createApple2Session();
  const authored = record.walkthroughs.find((tour: { id: string }) => tour.id === "ultima4-levels");
  for (const [index, name, wrongLevel, wrongTile] of [[3, "descend", 1, 16], [5, "climb", 0, 32]] as const) {
    const stop = record.rooms.stops[name];
    const checkpoint: SoftwareCheckpoint = { ...authored.steps[index], address: stop.address.toString(16), bytes: stop.bytes };
    for (const [i, byte] of checkpoint.bytes.entries()) machine.ram.write(stop.address + i, byte);
    for (const condition of checkpoint.when) for (const [i, byte] of condition.bytes.entries()) machine.ram.write(condition.address + i, byte);
    const before = machine.snapshot();
    assert.equal(softwareCheckpointMatches(machine, checkpoint), true);
    assert.deepEqual(machine.snapshot(), before);
    for (const [address, value] of [[12, wrongLevel], [0xc8, wrongTile], [0, 6]] as const) {
      const original = machine.ram.read(address); machine.ram.write(address, value);
      assert.equal(softwareCheckpointMatches(machine, checkpoint), false);
      machine.ram.write(address, original);
    }
  }
});
