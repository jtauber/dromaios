import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { powerOnMac128k, renderMac128kScreen, stepMac128k } from "../../../src/machines/68000/mac-128k/board.js";
import { create68000Mac128k, romImages } from "../../../src/machines/generated/68000/mac-128k.js";
import { RomImage } from "../../../src/machines/rom-image.js";

test("Macintosh RAM aliases, port direction and the video page follow the VIA pins", () => {
  const machine = create68000Mac128k({ firmware: null });
  const { memory, via } = machine;
  memory.write(0x67a700, 0x81);
  assert.equal(memory.read(0x61a700), 0x81);
  memory.write(0x01a700, 0xff);
  assert.equal(machine.ram.read(0x1a700), 0x81);
  assert.deepEqual([...renderMac128kScreen(machine).slice(0, 8)], [0, 255, 255, 255, 255, 255, 255, 0]);
  memory.write(0xeffffe, 0); // Output latch changes while the pins are still inputs.
  assert.equal(via.overlay(), true);
  memory.write(0xefe7ff, 0x50); // The adjacent byte lane is disconnected.
  assert.equal(via.overlay(), true);
  memory.write(0xefe7fe, 0x50); // PA4 and PA6 now drive low.
  assert.equal(via.overlay(), false);
  assert.equal(via.screenBase(), 0x12700);
  assert.equal(memory.read(0x07a700), 0x81);
  memory.write(0x67a700, 0xff);
  assert.equal(memory.read(0x01a700), 0x81);
  memory.write(0x012700, 0x40);
  assert.deepEqual([...renderMac128kScreen(machine).slice(0, 2)], [255, 0]);
  via.reset();
  assert.equal(via.overlay(), true);
  assert.equal(via.screenBase(), 0x1a700);
});

test("vertical blank latches while masked and only handshaking port A acknowledges it", () => {
  const { via, memory } = create68000Mac128k({ firmware: null });
  via.verticalBlank();
  assert.equal(memory.read(0xeffbfe), 0x02);
  memory.write(0xeffdfe, 0x82);
  assert.equal(via.irq(), true);
  assert.equal(memory.read(0xeffbfe), 0x82);
  memory.read(0xeffffe);
  assert.equal(via.irq(), true);
  memory.read(0xefe3fe);
  assert.equal(via.irq(), false);
  via.verticalBlank();
  memory.write(0xeffdfe, 0x02);
  assert.equal(memory.read(0xeffdfe), 0x80);
  assert.equal(memory.read(0xeffbfe), 0x02);
  memory.write(0xeffbfe, 0x02);
  assert.equal(memory.read(0xeffbfe), 0);
});

test("the IWM changes Q6/Q7 on access and accepts mode writes with the motor off", () => {
  const { memory } = create68000Mac128k({ firmware: null });
  memory.read(0xdffbff); // Q6 high
  memory.write(0xdfffff, 0xfc); // Q7 high, write mode
  assert.equal(memory.read(0xdffdff), 0x1c); // Q7 low, read status
  memory.read(0xdff3ff); // motor on
  memory.write(0xdfffff, 0);
  assert.equal(memory.read(0xdffdff), 0x3c);
  assert.equal(memory.read(0xdff1ff), 0x1c); // motor off
});

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

test("the original Macintosh ROM passes its RAM test and draws the reference Happy Mac before _Read", {
  skip: !process.env.MAC128_ROM && "Set MAC128_ROM to the original 64 KiB Macintosh ROM.",
}, async () => {
  const firmware = await RomImage.verify(readFileSync(process.env.MAC128_ROM!), romImages.firmware, async bytes => sha256(bytes));
  const { machine, reset } = powerOnMac128k(firmware);
  const { cpu, memory, ram, via } = machine;
  const vectors = [0x28, 0xba, 0x61, 0xce, 0, 0x40, 0, 0x2a];
  assert.deepEqual(reset.accesses, vectors.map((value, address) => ({ kind: "read", address, value })));
  assert.equal(reset.after.ssp, 0x28ba61ce);
  assert.equal(reset.after.pc, 0x40002a);
  memory.write(0x410000, 0); // Permanent ROM mirror.
  assert.equal(memory.read(0x400000), 0x28);

  let pc = reset.after.physicalPc, boundaries = 0;
  let iwmReads = 0, iwmWrites = 0, screenStores = 0, interrupts = 0;
  function step() {
    if (++boundaries % 10_000 === 0) via.verticalBlank();
    const record = stepMac128k(machine);
    pc = record.after.physicalPc;
    if (record.outcome === "halted" || boundaries > 2_000_000) assert.fail(`Boot stalled at $${pc.toString(16)}`);
    if (record.outcome === "accepted") {
      assert.equal(record.vector, 25);
      interrupts++;
    }
    for (const access of record.accesses) {
      if (access.kind !== "read" && access.kind !== "write") continue;
      if (access.address >= 0xdfe1ff && access.address <= 0xdfffff) {
        if (access.kind === "read") iwmReads++;
        else iwmWrites++;
      }
      if (access.kind === "write" && access.address >= 0x1a700 && access.address < 0x1fc80) screenStores++;
    }
    return record;
  }
  function until(target: number) {
    while (pc !== target) {
      if (pc === 0x4000f4) assert.fail("The ROM took the Sad Mac path.");
      step();
    }
  }

  // The ROM's MOVEM.L reads back the twelve bytes it wrote from its pattern table.
  until(0x400744);
  const pattern = [0xdb, 0x6d, 0xb6, 0xdb, 0x6d, 0xb6, 0xdb, 0x6d, 0xb6, 0xdb, 0x6d, 0xb6];
  const damaged = create68000Mac128k({ firmware }, machine.snapshot());
  damaged.ram.write(0, damaged.ram.read(0) ^ 1);
  assert.deepEqual(step().accesses.slice(-12), pattern.map((value, i) => ({ kind: "read", address: 0x600000 + i, value })));
  let failure = damaged.cpu.snapshot().pc;
  for (let i = 0; i < 1_000_000 && failure !== 0x4000f4; i++) failure = stepMac128k(damaged).after.pc;
  assert.equal(failure, 0x4000f4);

  until(0x4000f0);
  assert.equal(step().after.pc, 0x40026c);
  until(0x4002a8);
  assert.equal(via.overlay(), true);
  assert.deepEqual(step().accesses.at(-1), { kind: "write", address: 0xeffffe, value: 0x68 });
  assert.equal(via.overlay(), false);
  assert.equal(memory.read(0), ram.read(0));

  until(0x4004e8);
  const word = (at: number) => memory.read(at) * 256 + memory.read(at + 1);
  const long = (at: number) => word(at) * 65536 + word(at + 2);
  assert.equal(word(pc), 0xa002);
  const pb = cpu.snapshot().a0;
  assert.equal(pb, 0xfc00);
  assert.deepEqual([word(pb + 22), word(pb + 24), long(pb + 32), long(pb + 36), word(pb + 44), long(pb + 46)],
    [1, 0xfffb, 0x10000, 1024, 1, 0]);
  assert.deepEqual([iwmReads, iwmWrites], [8, 1]);
  assert.ok(interrupts > 0 && screenStores > 0);
  assert.equal(long(0x824), 0x1a700);
  assert.equal(via.screenBase(), 0x1a700);
  // Independent oracles from dromaios-mac 9fa2068, stopped at the same trap.
  const packed = Uint8Array.from({ length: 64 * 342 }, (_, i) => ram.read(0x1a700 + i));
  assert.equal(sha256(packed), "7d1c799cb8ca3d08d98687c74cb9271971ef47dbbe93f0b850fdd381c59c2121");
  assert.equal(sha256(renderMac128kScreen(machine)), "cc1f4ca706768ac929c02e5154fafe4254d1f988cc5296680e5330541cfb6f3f");
});
