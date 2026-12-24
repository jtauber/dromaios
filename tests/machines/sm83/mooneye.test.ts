import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createSm83GameBoy } from "../../../src/machines/generated/sm83/game-boy.js";
import { stepGameBoy } from "../../../src/machines/sm83/runtime.js";
import { verifyCartridge } from "./cartridge.js";

// Original DMG, ROM-only cartridges. The separate sources-GS test requires MBC5.
const cartridges = [
  "boot_regs-dmgABC", "bits/mem_oam", "bits/reg_f", "instr/daa",
  "add_sp_e_timing", "ld_hl_sp_e_timing", "call_cc_timing", "call_cc_timing2", "call_timing", "call_timing2",
  "jp_cc_timing", "jp_timing", "pop_timing", "push_timing", "ret_cc_timing", "ret_timing", "reti_timing", "rst_timing",
  "di_timing-GS", "ei_sequence", "ei_timing", "rapid_di_ei", "if_ie_registers", "interrupts/ie_push",
  "intr_timing", "reti_intr_timing", "halt_ime0_ei", "halt_ime0_nointr_timing", "halt_ime1_timing", "halt_ime1_timing2-GS",
  "div_timing", "timer/div_write", "timer/rapid_toggle", "timer/tima_reload", "timer/tima_write_reloading",
  "timer/tma_write_reloading", ...["00", "01", "10", "11"].flatMap(bits => [
    `timer/tim${bits}`, `timer/tim${bits}_div_trigger`,
  ]),
  "oam_dma/basic", "oam_dma/reg_read", "oam_dma_restart", "oam_dma_start", "oam_dma_timing",
  "ppu/hblank_ly_scx_timing-GS", "ppu/intr_1_2_timing-GS", "ppu/intr_2_0_timing", "ppu/intr_2_mode0_timing",
  "ppu/intr_2_mode0_timing_sprites", "ppu/intr_2_mode3_timing", "ppu/intr_2_oam_ok_timing",
  "ppu/lcdon_timing-GS", "ppu/lcdon_write_timing-GS", "ppu/stat_irq_blocking", "ppu/stat_lyc_onoff",
  "ppu/vblank_stat_intr-GS",
];

const mbc1 = [
  "bits_bank1", "bits_bank2", "bits_mode", "bits_ramg", "ram_64kb", "ram_256kb", "rom_512kb",
  "rom_1Mb", "rom_2Mb", "rom_4Mb", "rom_8Mb", "rom_16Mb", "multicart_rom_8Mb",
];

function diagnostics(label: string, directory: string | undefined, names: readonly string[]) {
  test(label, { skip: !directory }, async t => {
    for (const name of names) {
      await t.test(name, async () => {
        const bytes = readFileSync(join(directory!, name + ".gb"));
        const cartridge = await verifyCartridge(bytes);
        const machine = createSm83GameBoy({ cartridge });
        // bits_ramg checks the entire 8 KiB register window and runs past 20 million clocks.
        while (machine.clock.ticks < 30_000_000) {
          const step = stepGameBoy(machine);
          // Mooneye reports pass or failure in six registers at LD B,B.
          if (step.instruction?.bytes[0] !== 0x40) continue;
          const { bc, de, hl } = step.after;
          if (bc !== 0x0305 && bc !== 0x4242) continue;
          assert.deepEqual([bc, de, hl], [0x0305, 0x080d, 0x1522]);
          return;
        }
        assert.fail(`Missing result at PC $${machine.cpu.snapshot().pc.toString(16)}`);
      });
    }
  });
}

diagnostics("Game Boy passes the DMG timing cartridges from Mooneye", process.env.GAME_BOY_MOONEYE, cartridges);
diagnostics("MBC1 passes the Mooneye bank and wiring diagnostics", process.env.GAME_BOY_MBC1, mbc1);
