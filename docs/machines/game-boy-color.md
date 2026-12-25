# Game Boy Color reference audit and acceptance specification

How much of the original Game Boy can we keep? A cartridge can use
exactly the same SM83 instructions while seeing different bytes at the
same address, or finishing twice as many instructions before the next
scanline. The [Color chapter](../../src/machines/sm83/game-boy-color.md)
defines the banks, register wiring, mode lock, clock switch, colour
composition and video DMA. The [DMG chapter](../../src/machines/sm83/game-boy.md)
supplies the shared timer, display timing, sprite DMA, serial and
interrupt circuits.

The [laboratory](../../src/machines/sm83/game-boy-color.md#using-the-laboratory)
runs both models. The checks below follow *Pokémon Crystal* from its
first bank switches to a saved game in Professor Elm’s lab.

## What the reference does

The comparison uses [dromaios-gameboy][ref] at `1de1b072`. Its
[Color page][page] uses the original [CPU][cpu], [instructions][ops]
and [cartridge code][cart] with a different memory controller and
display. To repeat the headless checks, connect the components as in
the [DMG audit](game-boy.md#what-the-reference-does), substituting
`mem_cgb.js` and `ppu_cgb.js`. After reset set A to `$11` as in
[main_cgb.js][main]. Record PC before each step and log the subsequent
writes to `$FF4F` and `$FF70`. No browser save or audio unit is needed.

| Part | Reference observation | Check independently |
| --- | --- | --- |
| [Boot and cartridge selection][main] | Sets A after the DMG reset. The header changes the text beside the screen. | Check the other entry registers and prevent an older game from enabling the extra hardware. |
| [Video and work memory][mem] | Both banks of video RAM, fixed and switchable work RAM, and the partial echo are present. SVBK stores the effective bank. | Read back zero after selecting it, while still seeing the bytes of bank 1. |
| [Clock switch][ops] | STOP sets `stopped`. Nothing calls the memory controller's `doSpeedSwitch`. The main loop supplies the same cycle count to the timer, display and sound. | Measure elapsed board time as well as instruction cost. |
| [Display][ppu] | Packed 15-bit colours, background attributes, sprite banks, palette ports and OAM priority. A neutral palette stands in for boot colourisation. | Compare pixels with an independent test image, including priority, flipping and window boundaries. |
| [Video DMA][mem] | General DMA copies immediately. The display requests one block per HBlank. | Check CPU stalls, block boundaries, cancellation and resumption. |

## 1. Banked memory and two CPU rates

Use [`GameBoyImage.verify(bytes, digest, "cgb")`](../../src/machines/sm83/cartridge.ts)
to check a cartridge, then [`createGameBoyColor(image, snapshot?)`](../../src/machines/sm83/color.ts)
to finish the boot handoff or restore the machine. Call
[`stepGameBoy`](../../src/machines/sm83/runtime.ts) for each instruction,
interrupt or idle cycle. The low-level generated composition supplies
the wiring. The power-on routine also applies the title-dependent
compatibility registers and the initial serial and divider phase.

### Independent checks

- The [Mooneye tests](https://github.com/Gekkio/mooneye-test-suite/tree/31510e1/misc)
  `boot_regs-cgb` and `boot_div-cgbABCDE` both pass. Both have a
  monochrome header. The latter checks six DIV readings from a
  reproducible starting phase of `$2678`. This targets revisions A–E,
  excluding the original CGB-0.
- All **36** [Gambatte serial cases][suite] reach `$7000` with A
  equal to the `cgb04c` expectation. Run the unmodified ROMs, including
  the four `start83` cases. The `trigger_int8` tests distinguish a
  serial request arriving in the last interrupt entry cycle. The
  Color acknowledges it, while the DMG leaves it pending.
- In compatibility mode [dmg-acid2](game-boy.md#check-the-display-independently)
  matched all 23,040 shade indices on frames 3 through 40, including
  restoration after frame 18. This checks monochrome composition.
  The boot ROM's choice of colours for those shades is still outside
  the model.

The [guest diagnostic][test] runs from `$0100`, switches both RAM
windows, reads through the echo, changes speed twice and halts.
Run its 32 KiB image in [PyBoy 2.9.1](https://pypi.org/project/pyboy/2.9.1/)
with `cgb=True` and inspect `$C000–$C015`. All **22 bytes** match.

| Output | Observed bytes | Meaning |
| --- | --- | --- |
| `$C000–$C003` | `FE A0 FF A1` | VBK followed by the byte read from `$8123` in each bank |
| `$C004–$C013` | `F8 B1 F9 B1 FA B2 FB B3 FC B4 FD B5 FE B6 FF B7` | SVBK followed by the echo at `$F123` of the byte stored at `$D123` |
| `$C014–$C015` | `80 00` | KEY1 bits 7 and 0 after each switch |

The original emulator produced `F9 B1` for both of the first two work
bank selections and stopped at `$0226` with KEY1 still reading `$7F`.
The PyBoy comparison covers the two speed results. For the pause
duration we use the [documented 2,050 cycles][regs].

To test the actual speed as well as KEY1, start with interrupts
disabled and the LCD off. Write `$91` to LCDC, execute 1,180 NOPs,
read LY and turn the LCD off again. Repeat after each of two armed
STOPs. PyBoy and Dromaios both returned **10, 5, 10**. The identical
instruction sequence spans half as many scanlines at double speed.

### Clock and checkpoint checks

Save after 1,025 idle cycles on the way to double speed. DIV is zero,
PC points past STOP and 1,025 cycles remain. A restored machine and
the uninterrupted one must have identical snapshots after both speed
changes. A plain STOP must stay asleep. During the pause the display
keeps time even when DIV is stationary.

Reset DIV, start a serial transfer and restore after thirteen machine
cycles. With SC set to `$81` and `$83` respectively the byte completed
after 4,096 and 128 board clocks in normal speed, then 2,048 and 64
in double speed. This exercises the [four internal rates](https://gbdev.io/pandocs/Serial_Data_Transfer_(Link_Cable).html)
with an unplugged port.

Measure a full frame after the switch. Expect **70,224 board clocks**
at either rate and **70,224 or 140,448 CPU clocks**. Check LY and
frame progression, timer increments, serial shifts, audio sequencer
and sample counts, and the cartridge clock. Read the selected video
bank and work bank through sprite DMA. Each copy must write 160 bytes
at two board clocks per byte in double speed.

### Three cartridges

- **Tetris (World, Rev 1)** starts in compatibility mode with BC
  `$DB00`. Pre-fill the upper 4 KiB of work RAM with `$A5`. The game
  clears every byte and reaches `$021B` at clock 98,560, as on the
  [original Game Boy](game-boy.md#from-cartridge-entry-to-the-first-transfer).
  Repeat the [three Start presses](game-boy.md#one-press-of-left)
  and save at frame 600. This time the four X coordinates in OAM are
  48, 56, 64 and 72. Restore and press Left. At frame 602 the four
  coordinates are 40, 48, 56 and 64. Against an idle replay, all four
  8 × 8 images moved eight dots left. Repeating the press reproduced
  the entire machine snapshot.
- **Pokémon Gold** requests enhancements with `$80`. Its first VBK
  stores at `$5D03` and `$5D11` select banks 1 and 0.
- **Pokémon Crystal (USA)** requests Color hardware with `$C0`.
  Use SHA-256 `d6702e353dcbe2d2c69183046c878ef13a0dae4006e8cdff521cca83dd1582fe`.
  These first eight writes agree with the reference. Times are native
  board clocks at instruction completion.

| PC | Register | Byte | Board clocks |
| --- | --- | ---: | ---: |
| `$025D` | SVBK | `$01` | 266,124 |
| `$01D7` | SVBK | `$01` | 364,800 |
| `$0247` | VBK | `$01` | 364,844 |
| `$024D` | VBK | `$00` | 562,004 |
| `02:5896` | VBK | `$01` | 765,156 |
| `02:58A4` | VBK | `$00` | 962,280 |
| `02:58CD` | SVBK | `$05` | 965,960 |
| `02:58DC` | SVBK | `$F9` | 972,240 |

At `02:58DE` both video banks are clear. Work bank 5 contains 256
nonzero bytes. Its complete 4 KiB agrees with the reference, SHA-256
`8e344d75da9e117156634db93a1c5c15055dd9eb1d51e63c8af249b0d735aeba`.
The [chapter](../../src/machines/sm83/game-boy-color.md#watching-pokémon-crystal-change-banks)
follows the bank number onto the stack and back.

Run the local checks with `npm test -- sm83`. To include the
independently authored software, supply the matching local paths.

```sh
GAME_BOY_CGB_MOONEYE=/path/to/misc \
GAME_BOY_CGB_ACID2=/path/to/cgb-acid2.gbc \
GAME_BOY_SAMESUITE_DMA=/path/to/same-suite/dma \
GAME_BOY_GAMBATTE_SERIAL=/path/to/gambatte/serial \
GAME_BOY_TETRIS=/path/to/tetris.gb \
GAME_BOY_GOLD=/path/to/gold.gbc \
GAME_BOY_CRYSTAL=/path/to/crystal.gbc npm test -- sm83
```

## 2. Colour display and video DMA

### An independent picture

Run [cgb-acid2 v1.1](https://github.com/mattcurrie/cgb-acid2/releases/tag/v1.1)
from cartridge entry. Count actual VBlanks, since a game can leave
the LCD off. At each one, [read the screen](../../src/machines/sm83/display.ts)
with `renderGameBoyColorScreen`. Expand each five-bit channel `c`
to `(c << 3) | (c >> 2)`, in red, green, blue order.

All **23,040 pixels** match the author's [reference image][image]
on every frame from 3 through 40. Frame 2 still differs at 62 dots.
The [picture test][picture] checks the SHA-256 of all 69,120 decoded
RGB bytes, `df86492849e620d0cd2d421013795997d083ddc2a1ef216b44bf6b9b2f603803`.
Follow [one yellow dot](../../src/machines/sm83/game-boy-color.md#follow-one-yellow-dot)
at `(56, 40)` through its map entry, priority comparison and palette.

### Holding the bus

All four [SameSuite DMA cartridges](https://github.com/LIJI32/SameSuite/tree/master/dma)
in [test collection v7.0][suite] report `03 05 08 0D 15 22` in
B, C, D, E, H and L at `LD B,B`. Run `gbc_dma_cont`, `gdma_addr_mask`,
`hdma_lcd_off` and `hdma_mode0`. The last two distinguish cancelling
with zero from simply setting bit 7 of the old length. After one
block of four, `$FF55` reads `$02` before cancellation and `$80` after.

The [transfer tests][display] copy from work bank 5 into each video
bank. Two blocks of general DMA take 64 board clocks at either speed.
Each `video-dma` step consumes four CPU clocks without fetching an
instruction. For HBlank DMA, save halfway through the first block
from `$C000` to bank 1 at `$8000`. The original and restored machines
agree on the remaining 24 bytes, their write times, the remaining
48 dots of CPU stalls and the entire snapshot at VBlank. The first
line retains the old pattern. The second uses the new one.

### Pokémon Crystal

Start the USA cartridge above in both emulators without a battery
save. Press Start after VBlank 300, release after 303, press again
after 650 and release after 653. Count `frameReady` in the reference
and `chip.frame()` here. Compare the reference framebuffer directly
with the native screen before any canvas colour transformation. The
[regression test][picture] hashes the 23,040 little-endian LCD words
and independently reads **NEW GAME** and **OPTION** from map rows 2
and 4.

| Screen | VBlank | Reference clocks | Native clocks | Identical dots |
| --- | ---: | ---: | ---: | ---: |
| Animated title | 600 | 43,522,200 | 43,522,688 | 23,040 |
| Main menu | 750 | 54,055,800 | 54,056,288 | 23,040 |

To replay from the first transfer, take a checkpoint at 4,068,388
board clocks. The PC is `$4241`, the raster is on line 6 and the next
byte goes from `$D008` to `$9608`. Restore the checkpoint after a JSON
round trip and repeat the same button presses. The full machine
snapshots agreed at VBlanks 49, 600 and 750, including the two
screens above.

Across the first 760 frames, 756 matched in full. Frames 345, 347,
351 and 353 each differed at two dots on line 18 during the scrolling
transition. On frame 345 the instruction at `$055E` reads `$D111`
before `$62D8` replaces `$34` with `$CC` here. The reference sees
the write first. This changes the value sent to SCX at `$0564`.
The reference uses a fixed 172-dot transfer phase. The native model
includes scroll, window and sprite delays. Neither run establishes
the exact timing of this race on hardware.

## 3. Laboratory and software

Open `/machines/game-boy/laboratory/` in a clean browser profile so
the new game has its own battery. Load the USA cartridge above.
**Cartridge** selects Game Boy Color and the clock starts at zero.
Run at either speed. **Unlimited** shortens the opening sequence.

### Inspect the title

In Chromium the canvas matched all 23,040 dots of the independent
*cgb-acid2* image at frame 5. Repeating the two Start presses above
with *Crystal* matched every dot of the original emulator’s title and
main menu after expanding each five-bit channel to eight bits.

Pause at frame 600 and use **Inspect pixel** at (79,71). The LCD
word is `$343F`. **Tile map** shows attribute `$01` in bank 1.
Follow the pattern into **Tiles** to see tile 257 in bank 0. The dot
uses colour 3 of BG 1. Select the palette link to see bytes
`$0E–$0F` of background palette RAM and RGB (255, 8, 107).
Opening the attribute in **Memory** selects VRAM 1 for inspection.
**LCD & joypad** still shows the game using VRAM 0 and WRAM 5.

Save the title at frame 600. Advance three frames without pressing
a button. The dot stays `$343F`. Restore the checkpoint, choose
**Run until this pixel changes** and press Start. In the browser
replay, the LCD changed to white (`$7FFF`) during frame 602 at
43,700,324 board clocks. The PC was `00:0460` at the stop.

### Choose a starter and continue

1. Select **NEW GAME**, choose the boy and use the name CHRIS.
   Go downstairs, talk to Mom and leave the house. Walk west into
   Professor Elm’s lab. Choose Cyndaquil and decline a nickname.
2. Press Start and select **SAVE**. Wait for the game to finish
   writing. Export the battery and save a checkpoint named **Elm**.
3. Reload the page. Check for frame 0, then choose **CONTINUE**
   in the game. Leave the checkpoint alone. Expect a level-5
   Cyndaquil with 19/19 HP in the lab at (5,3).
4. Load *Tetris* (World, Rev 1). The console switches to the
   original Game Boy. Prepare the first piece at frame 600. Check
   that the *Crystal* battery and **Elm** checkpoint are intact.

The [joypad replay](../../tests/site/game-boy-pokemon-crystal.test.ts)
finishes saving at frame 16,353. The exported 32,816 bytes contain
32 KiB of RAM and a 48-byte clock trailer. Both copies of the 428
party bytes at file offsets `$1A65` and `$2865` matched work bank 1
at `$DCD7`. The sum of `$2009–$2D0C` modulo 65,536 matched the
little-endian checksum at `$2D0D`. After Continue, frame 703 matched
the saved scene, party and map bytes (`18 05 03 05` at `$DCB5`,
in group, map, Y, X order). Chromium followed the same inputs with
the same host clock and exported an identical save.

With current compiled output, run the longer replay separately.

```sh
GAME_BOY_POKEMON_CRYSTAL=/path/to/crystal.gbc \
GAME_BOY_TETRIS=/path/to/tetris.gb \
node --test dist/tests/site/game-boy-pokemon-crystal.test.js
```

The [library checks](../../tests/site/game-boy-library.test.ts) also
restore an older two-player checkpoint with a dual-mode cartridge.
It resumes on two original Game Boys. For cartridges with a clock,
the restored state stays separate from the current battery until
you choose **Use this save**.
The [debugger checks](../../tests/site/game-boy-laboratory.test.ts)
restore Color halfway through a DMA block and stop at the pending
instruction only after the remaining eight bytes arrive.

[ref]: https://github.com/jtauber/dromaios-gameboy/tree/1de1b072de773bc866a25dfa8289ab73d8c72ede
[page]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/index_cgb.html
[main]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/main_cgb.js
[cpu]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/cpu.js
[ops]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/instructions.js
[cart]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/cartridge.js
[mem]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/mem_cgb.js
[ppu]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/ppu_cgb.js
[regs]: https://gbdev.io/pandocs/CGB_Registers.html#ff4d--spd-cgb-mode-only-prepare-speed-switch
[suite]: https://github.com/c-sp/game-boy-test-roms/releases/tag/v7.0
[test]: ../../tests/machines/sm83/game-boy-color.test.ts
[image]: https://github.com/mattcurrie/cgb-acid2/blob/master/img/reference.png
[display]: ../../tests/machines/sm83/color-display.test.ts
[picture]: ../../tests/machines/sm83/picture.test.ts
