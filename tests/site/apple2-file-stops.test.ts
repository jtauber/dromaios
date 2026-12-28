import assert from "node:assert/strict";
import { test } from "node:test";
import { Cpu6502 } from "../../src/components/cpus/generated/6502-cpu.js";
import { Dos33Disk } from "../../src/components/devices/dos33-disk.js";
import { apple2DebugLocation } from "../../site/interactive/apple2-debugger.js";
import { createApple2DiskActivity } from "../../site/interactive/apple2-disk-activity.js";
import { createApple2DiskTrace } from "../../site/interactive/apple2-disk-trace.js";
import { apple2FileAt, decodeFileStops, describeFileStop } from "../../site/interactive/apple2-file-stops.js";
import { createApple2Session } from "../../site/interactive/apple2-session.js";

const point = { name: "ANSWER", offset: 6, direction: "field", enabled: true } as const;

test("saved stops retain exact file positions and enabled states, ignoring malformed entries", () => {
  const other = { name: "/DISK/FOLDER/A.B", offset: 0x102, direction: "write", enabled: false };
  assert.deepEqual(decodeFileStops(JSON.stringify([point, null, other, ...[
    { direction: "exec" }, { name: "" }, { name: "A " }, { name: "/DISK" }, { name: "/DISK//X" },
    { offset: -1 }, { offset: 1.1 }, { offset: 0x1000000 }, { enabled: 1 },
  ].map(item => ({ ...point, ...item }))])), [point, other]);
  assert.equal(describeFileStop(point), "field ANSWER +$06");
  assert.deepEqual(decodeFileStops("{"), []);
});

function example(name: string) {
  const image = new Uint8Array(Dos33Disk.size);
  image.set([17, 15], 0x11001);
  image.set([35, 16, 0, 1], 0x11034);
  image.set([12, 6, 2, ...Array.from(name.padEnd(30), c => c.charCodeAt(0) | 128), 2, 0], 0x11f0b);
  image.set([1, 0], 0xc60c);
  image.set([12, 0, 11, 8, 10, 0, 0xba], 0x1000);
  return image;
}

test("a field stop follows the name across disk changes, fires only at the checksum and has no inferred buffer", () => {
  const { machine } = createApple2Session();
  const files = createApple2DiskTrace(), activity = createApple2DiskActivity(4, files.verified);
  const first = new Dos33Disk(example("ANSWER")), other = new Dos33Disk(example("OTHER"));
  machine.disk.install(new Uint8Array(256));
  machine.disk.read(9); machine.disk.read(3); machine.disk.read(5); // Motor on, two half-steps to T1.
  [0xad, 0xec, 0xc0, 0x4c, 0, 2].forEach((byte, i) => machine.ram.write(0x200 + i, byte));
  machine.cpu = new Cpu6502(machine.memory, { ...machine.cpu.snapshot(), pc: 0x200 });
  files.setPoints([point]);
  function scan(disk: Dos33Disk) {
    machine.disk.insert(disk);
    files.connect(machine); activity.connect(machine.disk);
    assert.equal(files.hit, undefined);
    for (let i = 0; i < 420; i++) {
      machine.disk.advanceCpuClocks(32);
      for (let j = 0; j < 2; j++) {
        const step = activity.capture(apple2DebugLocation(machine), () => machine.cpu.step());
        const hit = files.observe(machine, step);
        if (hit) {
          assert.equal(activity.latestData?.number, activity.count);
          assert.equal(hit.record.before.pc, 0x200);
          assert.equal(hit.address, undefined);
          return [hit.index, hit.byte, hit.value];
        }
      }
    }
  }
  assert.deepEqual(scan(first), [16, 6, 0xba]);
  assert.equal(scan(other), undefined);
  assert.deepEqual(scan(first), [16, 6, 0xba]);
  files.setPoints([{ ...point, enabled: false }]);
  assert.equal(scan(other), undefined);
  assert.equal(scan(first), undefined);
});

test("a pending allocation needs the active DOS buffer, matching first list and dirty data pointer", () => {
  const image = [...example("ANSWER")];
  image[0xc60c] = 0;
  const { machine } = createApple2Session();
  function put(address: number, ...bytes: number[]) {
    bytes.forEach((value, i) => machine.ram.write(address + i, value));
  }
  put(0xb5c9, 0, 0x97, 0, 0x96);
  put(0xb5d1, 12, 6, 12, 6, 0xc2, 1, 0);
  put(0x970c, 1, 0); put(0x9600, 12, 0);
  const write = { machine, buffer: 0x9600 };
  assert.equal(apple2FileAt(image, 16, 6), undefined);
  assert.deepEqual(apple2FileAt(image, 16, 6, write), { name: "ANSWER", offset: 6, pending: true });
  assert.equal(apple2FileAt(image, 16, 14, write), undefined);
  assert.equal(apple2FileAt(image, 16, 6, { machine, buffer: 0x9500 }), undefined);
  for (const address of [0xb5d3, 0xb5d5, 0xb5d6, 0x970c]) {
    const value = machine.ram.read(address);
    put(address, 0);
    assert.equal(apple2FileAt(image, 16, 6, write), undefined);
    put(address, value);
  }
});
