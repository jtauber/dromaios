import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CpuSm83 } from "../../../src/components/cpus/generated/sm83-cpu.js";
import { createSm83GameBoy } from "../../../src/machines/generated/sm83/game-boy.js";
import { stepGameBoy } from "../../../src/machines/sm83/runtime.js";

const directory = process.env.GAME_BOY_DMG_SOUND;
const names = [
  "01-registers", "02-len ctr", "03-trigger", "04-sweep", "05-sweep details", "06-overflow on trigger",
  "07-len sweep period sync", "08-len ctr during power", "09-wave read while on", "10-wave trigger while on",
  "11-regs after power", "12-wave write while on",
];

test("Blargg's original Game Boy sound diagnostics", { skip: !directory }, async t => {
  for (const name of names) {
    await t.test(name, () => {
      // The unmodified single-test ROMs fit in two fixed banks. Their only
      // extra storage is the test result mailbox in cartridge RAM. Keep this
      // fixture separate from the laboratory's ROM-only cartridge socket.
      const rom = readFileSync(join(directory!, name + ".gb"));
      assert.equal(rom.length, 0x8000);
      const mailbox = Buffer.alloc(0x2000);
      const machine = createSm83GameBoy({ cartridge: null });
      machine.cpu = new CpuSm83({
        size: 0x10000,
        read(address) {
          if (address < 0x8000) return rom[address]!;
          if (address >= 0xa000 && address < 0xc000) return mailbox[address - 0xa000]!;
          return machine.memory.read(address);
        },
        write(address, value) {
          if (address < 0x8000) return;
          if (address >= 0xa000 && address < 0xc000) mailbox[address - 0xa000] = value;
          else machine.memory.write(address, value);
        },
      }, machine.cpu.snapshot());
      let started = false;
      while (machine.clock.ticks < 100_000_000) {
        stepGameBoy(machine);
        if (mailbox[0] === 0x80) started = true;
        else if (started) break;
      }
      assert.equal(mailbox.toString("hex", 1, 4), "deb061");
      assert.equal(mailbox[0], 0, mailbox.toString("ascii", 4, mailbox.indexOf(0, 4)));
    });
  }
});
