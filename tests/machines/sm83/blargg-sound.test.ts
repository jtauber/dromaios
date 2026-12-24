import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { verifyCartridge } from "./cartridge.js";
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
    await t.test(name, async () => {
      const cartridge = await verifyCartridge(readFileSync(join(directory!, name + ".gb")));
      const machine = createSm83GameBoy({ cartridge });
      const status = () => machine.cartridge.inspect(0xa000);
      let started = false;
      while (machine.clock.ticks < 100_000_000) {
        stepGameBoy(machine);
        if (status() === 0x80) started = true;
        else if (started) break;
      }
      const mailbox = Buffer.from(machine.cartridge.batteryBytes());
      assert.equal(mailbox.toString("hex", 1, 4), "deb061");
      assert.equal(mailbox[0], 0, mailbox.toString("ascii", 4, mailbox.indexOf(0, 4)));
    });
  }
});
