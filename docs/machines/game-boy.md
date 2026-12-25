# Nintendo Game Boy reference audit and acceptance specification

A player presses Left. The cartridge sees one bit change, rewrites four
sprite positions in work RAM and starts a transfer to the display hardware.
The next picture shows the piece one square to the left. That short path
through *Tetris* is the first interactive check for the original Game Boy.

The reference measurements come from the DMG version of
[dromaios-gameboy][reference] at `1de1b072`. The [native Game Boy](../../src/machines/sm83/game-boy.md)
now runs the game on its own [Sharp SM83](../../src/components/cpus/specifications/sm83.md)
from cartridge entry through [moving the first piece](#3-draw-and-move).
The measurements below distinguish the original reference from the native
run, including the effect of LCD restart timing on piece selection.

## A small first machine

Start with a monochrome DMG and a 32 KiB ROM-only cartridge. The console
supplies the CPU, timer, display controller, sound, joypad and RAM. The cartridge
supplies all the code after the boot ROM hands over. Both test cartridges
below fit in the two fixed 16 KiB windows. Neither needs a bank controller
or cartridge RAM.

Real hardware [starts at `$0000`][power]. The reference skips the internal
boot ROM. Call its starting point **cartridge entry** in the laboratory.
A later boot-ROM configuration can test the overlay and its removal at
`$FF50` against the same entry point. The [banked cartridge checks](#6-switch-banks-and-keep-a-game-save)
extend this first configuration. A [Game Link Cable](#12-exchange-bits-between-two-game-boys)
connects two such machines. The [Game Boy Color audit](game-boy-color.md)
compares the separate Color configuration with the same reference project.

## What the reference does

The [DMG controller][controller] wires the parts together. All 139
assertions in the [reference tests][tests] passed headlessly. The cartridge
runs used the same component classes without the UI or audio unit.
Sound-register reads returned `$FF` and writes were discarded. No game
code, saved state or boot logo is embedded here.

| Part | Useful comparison | Where to check the hardware independently |
| --- | --- | --- |
| [SM83][cpu] and [instructions][instructions] | Registers, flags, base and CB decoding, two stack writes and 20 clocks for interrupt dispatch | The eleven unused opcodes warn and continue. HALT always sets a latch. Test the fetch after HALT with a pending interrupt and IME clear. |
| [Cartridge][cart] and [memory][memory] | Header, fixed ROM windows, work RAM echo, high RAM and device addresses | CPU reads and writes have unrestricted access to video RAM and sprite memory in the reference. |
| [Timer][timer] | The selected divider bit drives the counter on falling edges | The reference reloads on overflow immediately. Check the [reload delay and write conflicts][timer-details] separately. |
| [Display controller][ppu] | Four shades, tiles, window, sprites, line interrupts and vertical blank | Pixel transfer takes a fixed 172 dots there. A write to `$FF46` copies all 160 sprite bytes immediately. Neither shortcut measures the duration on a DMG. |
| [Joypad][joypad] | Two active-low rows, Start on Enter and Left on the left arrow | The callback fires on a new key even with both rows deselected. Test transitions on the selected input lines, including a selection write with a key already held. |

### How to repeat the run

Use a fresh cartridge, memory, CPU, display controller, timer and joypad
for each run. Load the ROM with `Cartridge.load` and reset the components
as in the [controller][controller]. Connect VBlank, LCD status, timer and
joypad to interrupt request bits 0, 1, 2 and 4 respectively.

The reference starts at PC `$0100`, SP `$FFFE`, AF `$01B0`, BC `$0013`,
DE `$00D8` and HL `$014D`. IME and IE are clear. IF reads `$E1`, the
divider counter is `$AB00`, LCDC is `$91` and LY is zero in mode 2.
These are reproducible initial conditions for this comparison. In
particular, zero-filled RAM and the divider phase are choices of the model.

Count T-cycles from zero. After each `cpu.step()`, pass its cycle count
to `timer.tick` and then `ppu.tick`. On `ppu.frameReady`, clear the
flag, increment the frame number, sample the picture and apply any key
change before the next instruction. Use the actual VBlank transitions.
The cartridge can turn the display off, so dividing elapsed time by
70,224 gives the wrong input schedule. All picture digests below are
SHA-256 over 160 × 144 bytes in reading order, 0 for white to 3 for black.

### Check the display independently

Run [dmg-acid2 v1.0][acid] (ROM SHA-256
`464e14b7d42e7feea0b7ede42be7071dc88913f75b9ffa444299424b63d1dff1`).
The third completed picture matched the project's [DMG reference][expected]
at all **23,040 dots** and remained unchanged through frame 40. The
cartridge reached its `LD B,B` marker at `$02D7` after 11 VBlanks.
For an eight-bit grayscale sample `g`, compare `(255 - g) / 85` to the
shade byte. The expected digest is
`f844ea760a6f1fe137f7f992c7ab1c72d34c7fcd3a807b4174a78eb04a32a458`.

This checks the composition of scanlines, including window positioning,
object priority and the ten-object limit. It leaves timing within a
scanline open. The test deliberately permits a line renderer.

### From cartridge entry to the first transfer

Use a local *Tetris (World) (Rev 1)*, SHA-256
`0d6535aef23969c7e5af2b077acaddb4a445b3d0df7bf34c8acef07b51b015c3`.
The [header][header] names `TETRIS`. Bytes `$0147–$0149` are all zero.
Version is 1, header checksum `$0A` and global checksum `$16BF`.
Both sums checked against the file.

| Before | Instruction | Next PC | Elapsed T-cycles |
| --- | --- | --- | ---: |
| `$0100` | `NOP` | `$0101` | 4 |
| `$0101` | `JP $0150` | `$0150` | 20 |
| `$0150` | `JP $020C` | `$020C` | 36 |
| `$020C` | `XOR A` | `$020D` | 40 |

The first useful CPU test ends before the game needs any I/O. At
`$0214` the cartridge uses `LD (HL-),A` to clear 4 KiB of work RAM
backwards. The first store to `$DFFF` ends at clock 76. The 4,096th,
to `$D000`, ends at 98,536. At `$021B` both loops have finished,
HL is `$CFFF`, BC is zero, F is `$C0` and 98,560 clocks have elapsed.
A second run with work RAM filled with `$A5` confirmed every write in
order. The lower 4 KiB retained `$A5` throughout.

The first VBlank was observed after the instruction ending at
`$0215` at 65,668 T-cycles. A request can wait for the CPU to accept it.
The first dispatch to `$0040` saved return address `$02BC` and ended
at 494,924. At 496,344 the instruction at `$FFB8` began. It wrote
`$C0` to `$FF46` to start the first sprite transfer. It runs in high RAM,
which is accessible while [DMA][dma] occupies the bus.

### One press of Left

Let the title settle. Call `joypad.keyDown("Enter")` after frames 520,
550 and 580, releasing with `keyUp` after 523, 553 and 583 respectively.
This accepts the defaults. At frame 600 compare two fresh runs. Leave
one idle and hold `ArrowLeft` on the other from just after 600 until
just after 603. Repeating the input from reset reproduced the same clock,
PC, picture and sampled sprite bytes at every observation.

| Frame | Reference observation | T-cycles | Picture SHA-256 |
| ---: | --- | ---: | --- |
| 506 | Title with selection cursor | 36,381,912 | `4facb9a12a821dc8437afeb167dd690c481cc9bc4182e4085e2c5c741aab1296` |
| 600 | Before Left | 43,327,004 | `5f70c7b93ec5b202a8dd728228afca8f28232c14072819ce8a50d63ba2e7cc34` |
| 601 | Same picture on both paths | 43,397,224 | Same as 600 |
| 602 | Idle | 43,467,448 | Same as 600 |
| 602 | Left | 43,467,448 | `9d73270f8571d32666d3a32276f6d8a35ebb4827fbe9cf4244f61cf7e8df9dea` |

The delay becomes visible by watching two copies of one byte. Clock
counts for stores below identify the start of the instruction.

1. At `$29A8` the program writes `$20` to [JOYP][joy] at `$FF00` to
   select directions. At `$29AA` it reads `$ED` instead of `$EF`.
   Left has pulled D1 low. The button row still reads `$DF`.
2. At 43,332,680 T-cycles the store at `$2B4B` (`LD (HL+),A`) puts
   `$28` in work RAM at `$C011`. At frame 601 the sprite byte at
   `$FE11` is still `$30`.
   The previous transfer had already started before the input poll.
3. At 43,398,664 T-cycles the instruction at `$FFB8` starts the next
   transfer from `$C000–$C09F` to object attribute memory (OAM) at
   `$FE00–$FE9F`. At frame 602 the X bytes at `$FE11`, `$FE15`,
   `$FE19` and `$FE1D` read `28 30 38 30` in hex. The idle run
   still reads `30 38 40 38`. All four have moved left eight dots.

## Native acceptance checks

### 1. Start the SM83 at cartridge entry

The [board tests](../../tests/machines/sm83/game-boy.test.ts) include a
small original program and can also run the exact cartridge identified
above. The [CPU tests](../../tests/components/cpus/sm83.test.ts) run
without external files. The handover values belong to the machine.
Run both sets with `npm test -- sm83`. To include the local cartridge
and [SingleStepTests v1][vectors], set either or both environment variables.

```sh
GAME_BOY_TETRIS=/path/to/tetris.gb SM83_VECTORS=/path/to/sm83/v1 npm test -- sm83
```

The [loop calculation](../../src/machines/sm83/game-boy.md#clearing-4-kib-in-tetris)
predicts 98,560 T-cycles. A comparison with the reference reached `$021B`
after 12,327 instructions in both runs, first with zeroed work RAM and
then with `$A5` in every byte. At each instruction boundary we compared
AF, BC, DE, HL, SP, PC, the interrupt and sleep latches, the instruction
cost and the running clock. All matched. So did 16,447 instruction and
operand reads, 4,096 stores and the final 8 KiB of work RAM. The reference
also polls IE and IF before every step. Those two host reads are excluded
from the instruction trace. Restoring a native snapshot after the 2,048th
store at clock 49,288 reproduced the final machine snapshot in both runs.

The CPU comparison passed 498,000 cases. See the [separate HALT and STOP
checks](../../src/components/cpus/specifications/sm83.md#what-a-step-tells-us).

### 2. Run the board on one clock

The [board runtime](../../src/machines/sm83/runtime.ts) advances the
[controller](../../src/machines/sm83/game-boy.md#requests-and-the-master-switch)
every four T-cycles, including during interrupt service and HALT.
The [device tests](../../tests/machines/sm83/dmg.test.ts) exercise all four
[timer rates][timer-registers], reload conflicts, LCD shutdown and restart,
STAT edges and a complete frame. The board tests include the distinction
between a request arriving during HALT and the exceptional fetch when the
request was already pending.

In the native [Tetris trace](../../src/machines/sm83/game-boy.md#the-first-interrupt-in-tetris)
the first VBlank service ends at clock **494,924**. It saves `$02BC` on
the stack. The first DMA instruction begins at `$FFB8` at **496,344**.
Both agree with the reference. The native transfer continues over the
next 160 bus cycles after startup. Byte 1 arrives at 496,364 and byte
160 at 497,000. A separate high-RAM program copies 160 distinct values.
Restoring after byte 80 reproduces every remaining write, its clock and
both addresses, and the entire final snapshot.

Through the return at clock 497,016, all 61,337 steps matched the
reference in PC and elapsed clocks, with RAM initially filled with
either zero or `$A5`. The reference reads LY at the start of the
instruction. The native board reads it after fetching the opcode and
operand. In the loop at `$0233`, 20 reads started at dot 444 and
sampled the next visible line at dot 452. Another 22 started at dot
452 and sampled after the line ended. These 42 differences temporarily
changed AF, but both runs left the loop on the same iteration. The
first instruction boundary after the 80th DMA byte was at 496,684,
with 81 bytes copied. Restoring there reproduced the remaining 79
transfers and the complete final snapshot.

A separate comparison used the 498,000 [SingleStepTests][vectors] cases
with flat RAM in place of the memory map. Number the calls to the
controller's `tick()` within each step. For each read or write, compare
that cycle index, the address, direction and byte with the vector. All
957,914 bus accesses and 44,942 internal cycles matched. The sleep
instructions and interrupt entries have separate checks.

For the [independent timing checks](../../tests/machines/sm83/mooneye.test.ts)
set `GAME_BOY_MOONEYE` to the extracted `acceptance` directory from
[Mooneye][mooneye]. The 63 selected ROMs passed at revision
[31510e1](https://github.com/Gekkio/mooneye-test-suite/tree/31510e1).
They include [interrupt selection during stack writes][ie-push], all the
timer cases, serial clock alignment, DMA startup and restart, LCD transitions and sprite fetch
delays. The [DMA source test](https://github.com/Gekkio/mooneye-test-suite/blob/31510e1/acceptance/oam_dma/sources-GS.s)
uses an MBC5 board with 8 KiB of RAM. It checks transfers from both
ROM windows, video RAM, cartridge RAM, work RAM and its high aliases.

```sh
GAME_BOY_MOONEYE=/path/to/acceptance GAME_BOY_TETRIS=/path/to/tetris.gb npm test -- sm83
```

### 3. Draw and move

The [display tests](../../tests/machines/sm83/display.test.ts) exercise
map wrapping, signed tile numbers, flipped 8 × 16 sprites, the ten-object
limit, priority and the window line counter. A checkpoint preserves
earlier lines even after the program rewrites a tile. The
[joypad tests](../../tests/machines/sm83/joypad.test.ts) cover both rows,
shared columns, selection changes, interrupt entry and restoring a held key.

Run the [cartridge tests](../../tests/machines/sm83/picture.test.ts) with
either or both local files. They check the digests given above.

```sh
GAME_BOY_DMG_ACID2=/path/to/dmg-acid2.gb GAME_BOY_TETRIS=/path/to/tetris.gb npm test -- sm83
```

**dmg-acid2.** All 23,040 shades in the third picture matched the decoded
[DMG reference PNG][expected] byte for byte. The test compares the full
picture digest on every frame from 3 through 40. The cartridge reached
its `LD B,B` marker at `$02D7` after 11 VBlanks. The
[scanline renderer](../../src/machines/sm83/game-boy.md#from-tile-numbers-to-shades)
samples video RAM at the end of pixel transfer, so this check does
not establish how the display would respond to a mid-line palette write.

**Tetris.** From cartridge entry, use the same three Start presses as
the reference. Save after VBlank 600, then run once without input and
twice with Left held. Both Left runs produced identical machine snapshots
at frame 602, including the screen. The idle run kept the frame 600
picture. The [movement walkthrough](../../src/machines/sm83/game-boy.md#from-left-to-four-moving-blocks)
follows the four X bytes through work RAM and OAM.

| Event | Native T-cycles | Observation |
| --- | ---: | --- |
| Title, frame 506 | 36,382,676 | Same title and cursor as the original reference |
| Before input, frame 600 | 43,320,552 | X positions on screen are 40, 48, 48 and 56 |
| Read at `$29AA` | 43,322,988 | `$ED` with Left held, `$EF` at rest |
| First store at `$2B4B` | 43,326,212 | `$C011` receives `$28` |
| Frame 601 | 43,390,780 | All four X bytes in OAM still have their old values |
| DMA instruction at `$FFB8` | 43,392,220 | Page `$C0` selected |
| First X byte arrives | 43,392,308 | `$FE11` receives `$28` |
| Frame 602 | 43,461,004 | X positions are 32, 40, 40 and 48 with Left held |

Instruction times identify the start of the instruction. The DMA byte
time records completion. All four 8 × 8 patterns moved left by eight
dots without changing Y. In total 256 screen dots changed.

#### Why the first piece differs

The unmodified [reference display controller][ppu] restarts in mode 0
and counts just 204 dots before advancing to line 1. The native LCD
also reports mode 0 at first, but still spends 456 dots on line 0.
By frame 582 the difference across several LCD restarts affects the
cartridge's reads of DIV at `$2043`. The reference saw `0E 23 3D 4B 5B`
and dealt a T. The native run saw `13 29 45` and dealt a Z.

Two control runs isolated the cause. In the reference harness, extend
the first line by 252 dots each time the LCD changes from off to on.
This alone reproduces the native piece and both picture digests below.
Then allow another eight clocks before starting the LCD, since the
SM83 fetches the opcode and operand before writing LCDC. The reference
then also agrees on the DIV read times and the clocks at frames 506,
600 and 602. These controls changed only the reference timing. Both
emulators used the original cartridge, zeroed RAM and the same inputs.

| Native picture | SHA-256 of shade bytes |
| --- | --- |
| Frame 600, both 601s and idle 602 | `1a8bee47509bb4de3175374063c0bae0615f256d8dac90c1b477ba0d45f4446b` |
| Frame 602 after Left | `5206e20b2ad5fcd74ab9628bab65cc858b061dec752031c364539f1bd132e2ba` |

### 4. Replay the movement in the laboratory

Open `/machines/game-boy/laboratory/` and load the same cartridge.
Follow the [instructions in the chapter](../../src/machines/sm83/game-boy.md#from-left-to-four-moving-blocks)
to save the first piece. The laboratory reads real bus accesses. Each
stop leaves the next PC in the registers and the instruction just executed
in Disassembly. Click either X row to open the corresponding byte in Memory.

| Chromium and WebKit | Frame | T-cycles after instruction | Next PC | CPU access |
| --- | ---: | ---: | --- | --- |
| Read Left | 600 | 43,323,000 | `$29AC` | `$29AA` read `$ED` from `$FF00` |
| Update sprite X | 600 | 43,326,220 | `$2B4C` | `$2B4B` wrote `$28` to `$C011` |
| Start sprite DMA | 601 | 43,392,232 | `$FFBA` | `$FFB8` wrote `$C0` to `$FF46` |

An idle run to VBlank 602 kept the original picture. The guided run and
its replay after a page reload reached the three stops in this order
and finished at 43,461,004 T-cycles. Both matched the native frame 602
digest for Left. The two saved states matched in full, as did all 23,040
canvas pixels. The X coordinates changed from 40, 48, 48, 56 to 32, 40,
40, 48. Each block kept its original Y and all eight rows of its pattern.

A checkpoint after the RAM store and another during DMA in Chromium both reproduced
the final state. At 43,392,308 T-cycles, the transfer had completed 18 of
160 bytes. Only the first X byte had reached OAM. Reloading the page and
restoring at that point preserved X positions 32, 48, 48, 56, the old
picture and the next transfer from `$C012` to `$FE12`.

Loading dmg-acid2 instead prevented restoration of the
*Tetris* checkpoint. The [automated tests](../../tests/site/game-boy-laboratory.test.ts)
use a short polling program to exercise these paths without a game image.

The [graphics walkthrough](../../src/machines/sm83/game-boy.md#inspecting-tiles-maps-and-sprites)
follows the same transfer from OAM to the LCD. At frame 600 the map and
sprite previews together reproduced all 23,040 dots, including 496
supplied by sprites. The [graphics tests](../../tests/site/game-boy-graphics.test.ts)
compare all 64 dots of sprite 5 with its tile and the LCD.

In Chromium and WebKit, **Run until this pixel changes** at (48,8)
stopped at 43,399,264 T-cycles with the next PC at `$1BED`. Restoring
**Start sprite DMA** after a page reload reproduced the entire saved
state at the stop and every dot on the canvas. Both runs then matched
the frame 602 digest above. At (40,8) a different sprite supplied the
same shade.

### 5. Restore sound between samples

Two checks cover different parts of the [DMG sound circuit](../../src/components/devices/specifications/dmg-sound.md).
The first asks what the CPU sees. All twelve of
[Blargg’s DMG sound diagnostics](https://github.com/retrio/gb-test-roms/tree/c240dd7d700e5c0b00a7bbba52b53e4ee67b5f15/dmg_sound)
report success. They cover register masks, power, length, triggers,
sweep timing and overflow, and wave RAM reads, writes and retrigger
collisions. The [fixture](../../tests/machines/sm83/blargg-sound.test.ts)
runs all twelve individual ROMs unchanged. Each reports its result in
the cartridge RAM beginning at `$A000` through the normal MBC1 mapping.

```sh
GAME_BOY_DMG_SOUND=/path/to/dmg_sound/rom_singles npm test -- sm83
```

The second check measures the samples themselves. A
[short diagnostic cartridge](../../tests/machines/sm83/cartridge.ts)
starts all four generators, waits for their lengths to expire, then
switches off NR52. After a test build, write it to a local file with

```sh
node --input-type=module -e 'import { soundCartridge } from "./dist/tests/machines/sm83/cartridge.js"; process.stdout.write(soundCartridge())' > /tmp/dmg-sound.gb
```

1. Load that file in the [laboratory](../../src/machines/sm83/game-boy.md#using-the-laboratory).
   Choose **Next frame** and then **Step**. Save **Mid sound** at
   65,672 T-cycles. Eight of the next pair’s 64 clocks have elapsed.
2. Open **Sound**. NR51 reads `$5A`. Pulse 1 and wave feed the left
   output at gain 7. Pulse 2 and noise feed the right at gain 4.
   The four lengths are 8, 10, 12 and 5. Select wave sample 15 to open
   Memory at `$FF37`. The stored byte is `$78` while a CPU read gives `$FF`.
3. Enable **Sound** at **Normal** speed. Advance four more frames.
   At 346,560 T-cycles the SM83 has halted and all channels are off.
4. Reload the page, restore **Mid sound**, enable playback and repeat.
   Compare the two channels from the first completed pair through the
   final silence, independently of how the browser batches playback.

Chromium and WebKit agreed on all 4,389 left samples and all 4,389
right samples at the Web Audio buffer input, before host resampling.
Each browser reproduced its final snapshot exactly. Delaying WebKit’s
audio startup by a whole frame still queued all 1,097 pairs in that
frame. **Unlimited** reached the same state without queuing audio.
The [regression test](../../tests/site/game-boy-laboratory.test.ts)
uses a fresh checkpoint reader and compares every sample. The
[channel tests](../../tests/machines/sm83/dmg-sound.test.ts) check duty
sequences, wave nibbles, noise feedback, envelopes, routing, filter
response and timing independently of replay.

Checkpoints saved by the earlier laboratory contain no sound registers.
They restore with fresh audio state aligned to the saved divider and
sample clock. Exact audio replay begins with checkpoints saved by the
sound-capable laboratory.

### 6. Switch banks and keep a game save

Run the [banking checks](../../tests/machines/sm83/mbc1.test.ts) on every
build. The [independent diagnostics](../../tests/machines/sm83/mooneye.test.ts)
use the unmodified [Mooneye MBC1 set](https://github.com/Gekkio/mooneye-test-suite/tree/31510e1/emulator-only/mbc1).
All thirteen report `03 05 08 0D 15 22` in B through L. Four exercise
register decoding, two cover 8 and 32 KiB RAM, six cover 64 KiB through
2 MiB ROM and one checks the different bank wiring of a 1 MiB multicart.

For the [battery replay](../../tests/site/game-boy-cartridge.test.ts)
use [Sanqui’s 2048-gb](https://github.com/Sanqui/2048-gb).
The [author’s cartridge](https://sanqui.rustedlogic.net/etc/2048.gb)
has SHA-256 `3ea2376b15b34bd26b10e6b31d2753bf8b086098dbdb5ee84d9c0f03d66d3d7f`.
It uses only two ROM banks. Its `03 00 01` header selects MBC1 with
a battery and the older 2 KiB RAM convention. The game tests persistence
independently of the large-ROM diagnostics.

```sh
GAME_BOY_MBC1=/path/to/emulator-only/mbc1 GAME_BOY_2048=/path/to/2048.gb npm test
```

Start with empty battery RAM. Count VBlanks from cartridge entry. Wait
30, press Start for three and release for 18. Press Left, Up, Right
and Down in order, holding each for three and releasing for ten.
Wait 20 more for the score to finish drawing.

| Observation | Expected result |
| --- | --- |
| Watch writes at `$A004` | `$0473` stores `$04` at frame 77 and `$08` at frame 90 |
| Export at frame 123 | 2,048 bytes starting `20 48 00 00 08 00 00`, the signature followed by the high score and win count |
| Power on, watch reads at `$A004` | `$0453` reads `$08` at frame 1 with fresh controller state |
| Wait until frame 30, hold Start for three, release for 31 | At frame 64 the current score is zero and the high score is eight. The digit at (152,136) matches all 64 dots before power-off |

In the [laboratory](../../src/machines/sm83/game-boy.md#keeping-a-game-save),
repeat after reloading the page. Compare all 2,048 bytes to the export.
Restore a checkpoint from frame 30 of the first run. The older RAM
appears with autosave off. Power on again to check that the eight survived.

### 7. Follow Nineline into the next puzzle

The [Nineline test](../../tests/site/game-boy-nineline.test.ts) plays the
first Adventure level with joypad input. The level definitions and hint
paths occupy different banks. Completing a puzzle records a rating that
determines where Continue resumes.

**Cartridge.** Use the [MIT-licensed game code](https://github.com/planatscher/nineline/tree/5753d62cf9deef32087e8e8c3f1e1f43fa166ca5)
at `5753d62` and [GBDK 4.5.0](https://github.com/gbdk-2020/gbdk-2020/releases/tag/4.5.0).
This local build omits the separately licensed music and its player.
The original level, hint, input, banking and save code are unchanged.
Take `main.c`, `gen_tiles.py`, `levels.c`, `levels.h`, `paths.c`,
`paths.h` and `LICENSE` from that revision. In a copy of
[main.c](https://github.com/planatscher/nineline/blob/5753d62cf9deef32087e8e8c3f1e1f43fa166ca5/main.c)
named `silent.c`, omit the player include (line 18) and the track
declarations and tables (27–37). Leave the bodies of `music_update`
and `play_song` empty (366 and 369–373).

```sh
python3 gen_tiles.py
lcc -Wl-yt0x03 -Wl-yo8 -Wm-ya1 -Wl-j -Wl-m -Wm-ynNINELINE -o nineline.gb silent.c levels.c paths.c
```

The result has 128 KiB ROM and 8 KiB battery RAM. The test checks
SHA-256 `ada0f4801fc13e492dc2a059a3767cd73754f4cbc11b0e2b1e3f80e98e3fcd6f`.
Run `GAME_BOY_NINELINE=/path/to/nineline.gb npm test` from Dromaios.

**Play.** Begin with empty RAM. At VBlanks 60, 95 and 130 press A
for five frames each to choose Adventure and Continue. At frame 195
follow the 63 directions in the cartridge’s first hint path, holding
each for four frames and releasing for five. The test reads the path
from the file and checks that every press extends the path by one cell.
At frame 787 save a checkpoint on the completed board and export the
battery RAM. Press A for five frames and release for 60.

| Frame | Instruction | Observation |
| --- | --- | --- |
| 723 | `00:1A59`, `00:1A6A` | The game writes the format marker `$51` to `$A00C` and three stars (`$03`) to `$A00D`. |
| 787 | `00:22AC` | Selecting bank `02` again leaves the mapping unchanged. The second level starts at `02:401A`. |
| 791 | `00:25C1` | `LD (HL),$03` writes `$03` to `$2000`. At `$4010` the byte changes from `$46` at file offset `$8010` to `$55` at `$C010`. |
| 791 | `00:2610` | `LD A,(DE)` reads the packed hint directions at `03:4010`. |
| 791 | `00:2662` | `LD (HL),$02` restores the level bank. |
| 852 | Waiting for input | Level 2 is visible. Its zero-based index at `$C277` is one. |

**Replay.** In [Bank history](../../src/machines/sm83/game-boy.md#following-a-bank-switch)
choose the dot beside `00:25C1`. Restore the solved board and press A.
Break at 55,601,248 T-cycles, before the store. Step once to see bank
`03` and the first new history entry. Disable the breakpoint.

**Fresh boot.** Load the cartridge in a clean browser, import the exported
`.sav` and choose **Use this save**. Power on, reload the page and repeat
the three menu presses. At frame 11 the game reads the three stars from
`$A00D` at `00:1A32`. At frame 195 compare the entire second board with
frame 852 of the uninterrupted run. All 23,040 shades and all 8,192
battery bytes must agree.

### 8. Save a party in Pallet Town

The [MBC3](../../src/components/devices/specifications/mbc3.md) on
*Pokémon Red* has a fixed ROM bank and two independent selectors. The
[board checks](../../tests/machines/sm83/mbc3.test.ts) exercise all
256 ROM selector values, the four RAM banks, protection and power-on.
For independent checks put these two files in the same directory.

- `mbc3-tester.gb` from [the v7.0 test collection](https://github.com/c-sp/game-boy-test-roms/releases/tag/v7.0).
  [HyperHacker’s tester](https://github.com/EricKirschenmann/MBC3-Tester-gb)
  marks each bank separately. At frame 65 the 127 cells for `01–7F`
  show tile `$25`. The 128 cells for `80–FF` show `$26`.
- `MBC3_Test.gbc` from [ZoomTen v1.1](https://github.com/ZoomTen/mbc30test/releases/tag/v1.1).
  Read `MBC3 ROM OK!` at frame 300. Hold A for six frames and release
  for 450. Read `MBC3 SRAM OK!`.

Both distributions also probe MBC30. The harness verifies each original
file by digest, takes its first 2 MiB and sets the header capacities to
the fitted ROM and RAM. It leaves the test programs intact. A standard
MBC3 cannot select a distinct bank above `7F`. This accounts for every
cell that differs from the collection’s 4 MiB reference picture.

```sh
GAME_BOY_MBC3=/path/to/diagnostics GAME_BOY_POKEMON_RED=/path/to/red.gb npm test
```

**Start a new game.** Use a local English Red cartridge with header
`13 05 03` and SHA-256
`5ca7ba01642a3b27b0cc0b5349b52792795b62d3ed977e98a09390659af96b7b`.
It has 64 ROM banks and four battery-backed RAM banks. The
[replay](../../tests/site/game-boy-pokemon-red.test.ts) starts with
empty RAM and uses button presses timed by VBlank. Choose fast text,
RED and BLUE. Walk north from Pallet Town, follow Oak, take Charmander
and decline the nickname. BLUE takes Squirtle.

**Follow the bank switch.** Set an execution breakpoint at `0F:6F12`
and walk towards the lab door. Advance the challenge dialogue.
[The disassembly](https://github.com/pret/pokered) names the caller
`Bankswitch` and the destination `InitBattle`. In the timed replay
both are visible in frame 8,692.

| T-cycles since entry | What to inspect |
| ---: | --- |
| 613,657,072 | Before `00:35DC`, A holds `$0F` and HL holds `$6F12`. The upper window shows bank `07`. |
| 613,657,088 | **Bank history** records `LD ($2000),A`. ROMB changes the upper window to `0F`. The CPU continues in bank zero. |
| 613,657,120 | `JP HL` has reached the breakpoint. `$6F12` now reads file offset `$3EF12` in place of `$1EF12`. |
| 613,657,136 | Step once. Compare all three fetched bytes against the new bank. The next PC is `$6F15`. |

**Fight and save.** Use Fight and Scratch. Squirtle falls from 20 HP
to zero. Charmander reaches level 6 with 10 HP, then heals to 21/21.
Leave the lab. At Pallet Town (12,12) choose **Start → Save → Yes**.
The [work RAM](https://github.com/pret/pokered/blob/master/ram/wram.asm)
and [battery RAM](https://github.com/pret/pokered/blob/master/ram/sram.asm)
addresses let us check the export independently of the Continue screen.

| Field | Work RAM | Cartridge RAM | Raw save offset |
| --- | --- | --- | --- |
| Map, Y, X | `$D35E`, `$D361`, `$D362` | `01:A60A`, `01:A60D`, `01:A60E` | `$260A`, `$260D`, `$260E` |
| Party, including trainer names and nicknames | `$D163–$D2F6` | `01:AF2C–B0BF` | `$2F2C–$30BF` |
| Main checksum | | `01:B523` | `$3523` |

At frame 13,422 the store at `00:00B6` writes the party count `$01`
to `01:AF2C`. At frame 13,426 the final store at `1C:783D` writes `$71`
to `01:B523`. Export all 32,768 bytes. The low byte of the sum from
`$2598` through `$3523` inclusive must be `$FF`.

**Cold boot.** Import just that export into a clean laboratory,
choose **Use this save**, power on and reload the page. At frame 653
the game reads the party count at `00:00B5` and copies it to `$D163`.
Choose **Continue** and confirm the trainer. Compare all 404 party
bytes and the three location bytes with the export. Confirm a single
level 6 Charmander at full health, then walk left to (11,12).

### 9. Keep time in Pokémon Gold

How does a game know that midnight passed while it was switched off?
There are two clocks to inspect. The [cartridge](../../src/components/devices/specifications/mbc3-rtc.md)
counts elapsed time. The game adds the day and time the player set.
The [laboratory](../../src/machines/sm83/game-boy.md#reading-the-cartridge-clock)
shows the live counters and the last five bytes the game latched.

**Independent checks.** Point `GAME_BOY_RTC` at an unpacked
[c-sp v7.0 collection](https://github.com/c-sp/game-boy-test-roms/releases/tag/v7.0).
The [tests](../../tests/machines/sm83/mbc3-rtc.test.ts) verify both
cartridge digests and run the unmodified ROMs from `$0100`.

- Run [rtc3test](https://github.com/aaaaaa123456789/rtc3test) three
  times. Wait 70 frames, press Down zero, one or two times, then A.
  Each press lasts six frames with six released between presses.
  After releasing A, wait 800, 500 or 1,600 frames respectively.
  Compare all 23,040 shades with the corresponding DMG reference for
  basic operation, out-of-range values and sub-second writes.
- Run Mealybug’s `mbc/mbc3_rtc.gb` for 100 frames. The first six
  characters of tile row 14 spell `Passed`.

**Save at noon.** The [button replay](../../tests/site/game-boy-pokemon-gold.test.ts)
uses a local English Gold image with header `10 06 03`, 2 MiB of
ROM and 32 KiB of RAM. Its SHA-256 is
`fb0016d27b1e5374e1ec9fcad60e6628d8646103b5313ca683417f52b97e7e4e`.

```sh
GAME_BOY_RTC=/path/to/test-roms GAME_BOY_POKEMON_GOLD=/path/to/gold.gbc npm test
```

Start with empty battery RAM. Choose 11:57 a.m., GOLD, Sunday and no
daylight saving. Walk to Professor Elm’s lab in New Bark Town. Take
the leftmost ball, accept Cyndaquil and decline a nickname. Save
at (5,3) using **Start → Save → Yes**. At frame 14,425 the game
shows Sunday 12:00:41. Export the battery file.

| Check | Expected in the 32,816-byte export |
| --- | --- |
| Map group, map number, Y, X | `18 05 03 05` at `$2868` |
| Party and names | `$288A–$2A35` matches `$DA22–$DBCD`, all 428 bytes |
| Main checksum | Sum `$2009–$2D68` modulo 65,536, stored low byte first at `$2D69` |
| Live and captured clocks | Both show day 0, 00:04:01 in the [trailer](https://bgb.bircd.org/rtcsave.html) at `$8000` |

**Boot twice.** Use the same export and the same inputs each time.
Inject the saved timestamp for the control run, then a timestamp
43,500 seconds later to simulate 12 hours and 5 minutes switched off.
Neither run uses a checkpoint. The game’s start offset at `$D1DC–$D1DF`
is day 0, 11:56:40, reflecting the 20 seconds the cartridge had already
counted when the player confirmed the time.

| Stop | Immediate boot | Overnight boot |
| --- | --- | --- |
| Before the first instruction | RTC 00:04:01 | RTC 12:09:01 |
| Continue menu, frame 422 | Sunday 12:00:48 | Monday 00:05:48 |
| Back in Elm’s lab, frame 703 | Sunday 12:00:53 | Monday 00:05:53 |

At frame 1 watch the writes of `00` and `01` to `$6000` at `00:045E`
and `00:0463`. The next time the game reads the full clock, the
instructions at `00:0487`, `00:048E` and `00:0495` all read `$A000`.
On the overnight boot the bytes are `01 09 0C` as RAMB selects
seconds, minutes and hours. Inspect `$D1F2` for the day and `$FF96`,
`$FF98` and `$FF9A` for the game’s hour, minute and second.

Choose **Continue** and confirm the trainer. At frame 437 the copy
at `00:311E–311F` reads the party count from `01:A88A` and writes
it to `$DA22`. Compare the entire party with the save on both boots.
Each must restore a single level 5 Cyndaquil with 19/19 HP in the
same spot. See the [Gold and Silver disassembly](https://github.com/pret/pokegold)
for the RAM labels.

### 10. Follow the ninth MBC5 bank bit

Run the eight [Mooneye MBC5 cartridges](https://github.com/Gekkio/mooneye-test-suite/tree/31510e1/emulator-only/mbc5)
from 512 Kbit to 64 Mbit. Each must report `03 05 08 0D 15 22` in
B, C, D, E, H and L at `LD B,B`. Run the DMG timing checks above
from the same distribution.

```sh
GAME_BOY_MOONEYE=/path/to/acceptance GAME_BOY_MBC5=/path/to/emulator-only/mbc5 npm test -- sm83
```

There is a limit to what the largest cartridge checks. The
[guest loop](https://github.com/Gekkio/mooneye-test-suite/blob/31510e1/common/harness/mbc5_rom.s)
ends when the counter reaches `$0100`. Every physical bank carries
its own two-byte number, so the [additional check](../../tests/machines/sm83/mooneye.test.ts)
selects all 512 banks through the machine bus. Read `00 01` at
`$4000` for bank `100` and `FF 01` for `1FF`. The pair at `$0000`
must stay `00 00` throughout.

**Break in the upper half.** The [debugger test](../../tests/site/game-boy-laboratory.test.ts)
uses a short program in an 8 MiB image. Each bank replaces itself
and the incoming bank jumps back to `$4000`. After a test build, write
the [diagnostic](../../tests/machines/sm83/cartridge.ts) to a local file.

```sh
node --input-type=module -e 'import { mbc5Cartridge } from "./dist/tests/machines/sm83/cartridge.js"; process.stdout.write(mbc5Cartridge())' > /tmp/mbc5.gb
```

Load it in the laboratory. Enter `100:4000`, `1FF:4000` and `0F:A000`
in Debugger before the first fetch.

| Writer | Store | Next instruction | Stop |
| --- | --- | --- | --- |
| `01:4002` | `$00` to `$2000` | `00:4005` | Run through `00:4000` |
| `00:4002` | `$01` to `$3000` | `100:4005` | `100:4000` at 96 T-cycles |
| `100:4002` | `$FF` to `$2000` | `1FF:4005` | `1FF:4000` at 136 T-cycles |

Check the [controller](../../src/components/devices/specifications/mbc5.md)
against the physical windows in Cartridge. Save a checkpoint at
`1FF:4000`, power on and restore it. Confirm ROMB1 still reads `1`.
**Step** past the restored breakpoint, then **Run**. Bank `1FF` puts
`HALT` in the last RAM bank and jumps there. At `0F:A000` (240 T-cycles)
look for `$76` in Memory and at byte `$1E000` of the 128 KiB export.
Separate [board checks](../../tests/machines/sm83/mbc5.test.ts) exercise all
sixteen RAM banks and the motor line on rumble boards.

**Compare two boards with one game.** Repeat the [Nineline build and
replay](#7-follow-nineline-into-the-next-puzzle), changing only the
cartridge flag to `-Wl-yt0x1B` and the output name to `nineline-mbc5.gb`.
Only the header type and its checksum differ in the two images.
The breakpoint at `00:25C1` must still precede the change from bank
`02` to `03` at 55,601,248 T-cycles. After importing the three-star
save in a clean browser and reloading, compare every pixel of level
two and all 8,192 save bytes with the uninterrupted run.

**Play GB-Wordyl.** This game uses MBC5 for the RAM gate alone. Build
the [English 1.0.8 source](https://github.com/bbbbbr/gb-wordyl/tree/8a4d005753b22d4d327c021c75d58fd8a5c2e5f1)
with GBDK 4.5.0 using `make gb GBDK_HOME=/path/to/gbdk/ CART_TYPE=mbc5 LANG_CODE=en`.
The header `1B 00 02` selects 32 KiB ROM and 8 KiB battery RAM.
Keep all images local.

```sh
GAME_BOY_NINELINE=/path/to/nineline.gb GAME_BOY_NINELINE_MBC5=/path/to/nineline-mbc5.gb \
  GAME_BOY_WORDYL=/path/to/gb-wordyl_1.0.8_mbc5_en.gb npm test
```

The [replay](../../tests/site/game-boy-wordyl.test.ts) begins with
empty RAM. Press Start at frame 488 and dismiss the three messages
with A at frames 637, 726 and 815. The [USB keyboard probe](https://github.com/bbbbbr/gb-wordyl/blob/8a4d005753b22d4d327c021c75d58fd8a5c2e5f1/src/gameboy/usb_keyboard.c)
starts an internal transfer. With no cable, SC clears bit 7 and SB
reads `$FF`. The time spent polling SC affects the divider value the
game uses to choose the puzzle.

- At frame 904, verify `THIEF` at `$C101`. Use the on-screen keyboard
  to enter `PAINT`, then `THIEF`. Press Start to submit each guess.
- Dismiss the win message at frame 1563. Check the [save record](https://github.com/bbbbbr/gb-wordyl/blob/8a4d005753b22d4d327c021c75d58fd8a5c2e5f1/src/common.h)
  at `$A000`. The first four bytes are `0F A5 78 1E`. The next seven
  little-endian words are `1, 1, 0, 1, 2, 2, 2` for games, wins, losses,
  streak, least, most and total guesses.
- Export, import in a clean browser, select **Use this save** and reload.
  This time there are only two messages to dismiss. Press Select three
  times, Up four times and A to show statistics. Compare the entire
  window from line 56 to the bottom of the LCD with the winning game.
  The puzzle above it can change. All 8,192 bytes must survive.

### 11. Save three stars in four-bit memory

Run all seven [Mooneye MBC2 cartridges](https://github.com/Gekkio/mooneye-test-suite/tree/31510e1/emulator-only/mbc2)
unchanged. Check `bits_ramg`, `bits_romb` and `bits_unused` for register
selection, `ram` for the data lines and mirrors, and `rom_512kb`,
`rom_1Mb` and `rom_2Mb` for the three ROM sizes. Each must report
`03 05 08 0D 15 22` at `LD B,B`.

```sh
GAME_BOY_MBC2=/path/to/emulator-only/mbc2 npm test -- sm83
```

**Cartridge.** Start with the [silent Nineline build](#7-follow-nineline-into-the-next-puzzle).
A header change alone would send bank selections to the RAM gate and
lose half of each save byte. For this local [MBC2](../../src/components/devices/specifications/mbc2.md)
port, copy `silent.c` to `mbc2.c` and replace the `SRAM` definition with
the following cartridge interface.

```c
#undef rROMB0
#define rROMB0 (*(volatile uint8_t *)0x2100)
#define CELLS ((volatile uint8_t *)0xA000)

uint8_t read_save(uint16_t i) {
    return (CELLS[2 * i] & 15) | (CELLS[2 * i + 1] << 4);
}

void write_save(uint16_t i, uint8_t value) {
    CELLS[2 * i] = value & 15;
    CELLS[2 * i + 1] = value >> 4;
}
```

Replace each `SRAM[i] = value;` with `write_save(i, value);` and
each remaining `SRAM[i]` with `read_save(i)`. Keep the game logic, levels
and hints unchanged. Build with the internal RAM type and no external RAM.

```sh
lcc -Wl-yt0x06 -Wl-yo8 -Wl-j -Wl-m -Wm-ynNINELINE -o nineline-mbc2.gb mbc2.c levels.c paths.c
```

Check header `06 02 00` and SHA-256
`7c377cea6911486cbfbc97effa9b451c9faf7fd6f4fa4194241707366deed802`.
Run `GAME_BOY_NINELINE_MBC2=/path/to/nineline-mbc2.gb npm test`.

**Play and replay.** Repeat the same 63 moves as on MBC1. At frame
753, `00:1928` writes the low nibble of each byte and `00:1933` the
high nibble. The marker `$51` and rating `$03` occupy four cells at
`$A018–$A01B`. In Memory expect `F1 F5 F3 F0`. At frame 787 save a
checkpoint and export. The file must contain `01 05 03 00` at offsets
`$18–$1B` and zeros in all other cells.

Press A for five frames and release for 60. In **Bank history** set
a breakpoint on `00:2627` and restore the checkpoint. Replay A to stop
at 55,601,248 T-cycles. Step through `LD (HL),$03`. The write to
`$2100` changes `$4010` from `$46` to `$55`. At `00:2676` the game reads
that hint byte. At `00:26C8` it switches back to bank `02`.

**Cold boot.** Import just the 512-byte file in a fresh browser,
select **Use this save**, power on and reload. Watch reads at `$A01A`.
In frame 11, `00:0208` reads `$F3`. Continue with the same three A
presses starting at frame 60. At frame 195 compare all 23,040 dots
with level two at frame 852 of uninterrupted play on all three boards.
Check three stars at `$C291`, level index one at `$C277` and every
byte of the new export against the original.

### 12. Exchange bits between two Game Boys

The [serial port](../../src/machines/sm83/game-boy.md#one-clock-wire-and-two-data-wires)
works with or without a partner. The [cable tests](../../tests/machines/sm83/link.test.ts)
run unlike instructions on the two CPUs. Make each side the clock source
in turn. Check the partial bytes, a data write in the cycle of a shift,
independent DIV resets, and the two serial interrupts waking halted CPUs.

**Independent checks.** Use the [Mooneye set](#2-run-the-board-on-one-clock)
above. In `serial/boot_sclk_align-dmgABCmgb` the first byte completes at
4,148 T-cycles. Interrupt entry reaches `$0058` at 4,168. Continue to
the six-register pass signature.

- Run all 36 DMG cases from `gambatte/serial` in the
  [v7.0 diagnostic collection](https://github.com/c-sp/game-boy-test-roms/releases/tag/v7.0).
  At `$7000` compare A with the DMG result in each filename. Four
  `start83` cases specify a DMG result but carry a Color-only flag.
  In the test copy in memory only, change header byte `$0143` from
  `$C0` to `$80`. The program and expected result stay unchanged.
- Put [Blargg’s](https://github.com/retrio/gb-test-roms/tree/c240dd7d700e5c0b00a7bbba52b53e4ee67b5f15)
  `cpu_instrs/individual/02-interrupts.gb` and `instr_timing/instr_timing.gb`
  together in one directory. Connect each to a halted receiver.
  After each serial request, read the receiver’s SB and arm it again.
  Expect the test name, three line feeds and `Passed`.

```sh
GAME_BOY_MOONEYE=/path/to/acceptance GAME_BOY_GAMBATTE_SERIAL=/path/to/gambatte/serial \
  GAME_BOY_SERIAL=/path/to/blargg-pair GAME_BOY_TETRIS=/path/to/tetris.gb npm test
```

**Two-player replay.** Follow [Two players on one cable](../../src/machines/sm83/game-boy.md#two-players-on-one-cable).
At the halfway checkpoint both clocks read 46,293,412. Use **Next bit**
four times. The final four shifts occur at 46,293,812, 46,294,324,
46,294,836 and 46,295,348. The inspector reports the shift clock even
when the instruction finishes later. The second SB progresses from
`$01` through `$03`, `$06` and `$0C` to `$18`. Both start bits clear.

Restore, choose **Move both** and record both pictures. Reload the page,
restore and repeat. The [replay test](../../tests/site/game-boy-link.test.ts)
compares all 1,252 subsequent exchanges and both complete machine states.
At 54,018,052 T-cycles the first LCD has reached frame 750 and the
second frame 749. From starting X positions `40, 48, 56, 56`, the four
blocks reach `32, 40, 48, 48` on one screen and `48, 56, 64, 64` on the other.

### 13. Trade between two trainers

Use the same [Pokémon Red cartridge](#8-save-a-party-in-pallet-town) in
both slots. The [laboratory walkthrough](../../src/machines/sm83/game-boy.md#trading-over-the-cable)
reads a schedule from the machine chapter. The [acceptance test](../../tests/site/game-boy-trade.test.ts)
presses the two joypads independently of the site. Neither changes guest
memory during the trade.

**Prepared saves.** Keep both 32,768-byte files local. They are test
fixtures for the Cable Club, not complete playthroughs. Start with a
copy of RED’s Pallet Town save. Walk north to Viridian City and save at
(11,3) inside the Pokémon Center, map `$29`. Use that position for both
players. Set the Pokédex event (bit 5 of `$29F7`) in each test copy so
the [receptionist](https://github.com/pret/pokered/blob/master/engine/link/cable_club_npc.asm)
will admit both trainers. The second player’s name, party and Pokédex
come from a separate start as ASH, choosing Squirtle in Oak’s lab.
Assign ASH and his starter matching trainer IDs of `$5678`. Recompute
the [save checksum](#8-save-a-party-in-pallet-town) in both copies.

| Player | Input | Starter | Trainer ID |
| --- | --- | --- | --- |
| P1 | `trade-red.sav` | Charmander, level 6, 21 HP | `$9434` |
| P2 | `trade-ash.sav` | Squirtle, level 5, 19 HP | `$5678` |

<details>
<summary>Reproduce the two local fixtures</summary>

Use the [joypad helper](../../tests/site/game-boy-replay.ts). In the
sequences below `L42+24` holds Left for 42 VBlanks then releases for
24. `×3` repeats a press and release three times. A number alone waits
that many frames. S means Start.

1. Continue RED with the [existing title sequence](../../tests/site/game-boy-pokemon-red.test.ts)
   through frame 1,050. Walk to the counter and save with the following
   inputs. The timing avoids wild encounters.

```text
L42+24 U240+30 R12+20 U290+30 L26+15 U294+26 13 R62+16 U95+15
L42+18 U185+30 R76+17 U55+20 L90+17 U200+20 R29+17 U145+20
R62+17 U62+19 L61+20 U180+25 L12+12 U26+14 R59+15 U12+95
U43+20 R122+20 U10+12 S8+75 B8+70 R12+20 U4+15 S8+75 D6+16×3 A8+150 A8+250
```

2. From empty RAM repeat the original new game through the player
   name menu. Press Down twice instead of once for ASH. Continue the
   original sequence through the 137 B presses in Oak’s lab. From
   there use the following inputs to obtain Squirtle.

```text
D12+25 R12+26 U4+15 B8+5×65 D12+25 R29+26 U4+15 A8+80 B8+5×6
110 A8+100 A8+110 B8+5×68
```

3. Copy ASH’s `$D158–$D162`, `$D163–$D2F6` and `$D2F7–$D31C` to
   the second file at `$2598`, `$2F2C` and `$25A3` respectively.
   Write `56 78` at `$2605` and `$2F40`. Apply the event and checksum
   changes above. The input SHA-256 digests in P1, P2 order are

```text
5e9ad8ea2d3a695daee304e495f10b119fe2202471943068fa179c8c0bb97464
e706126d025cc8b84ed3b8a3c5591f96d9859fd3ecd3093f8df40f046f2f24ef
```

</details>

```sh
GAME_BOY_POKEMON_RED=/path/to/pokemon-red.gb GAME_BOY_TRADE=/path/to/fixture-directory npm test
```

**Observe both directions.** Choose **Link two** and import each
save in its slot. Leave both previews detached. Choose **Continue both
games**, then **Exchange parties**. Compare these wire samples with
the [game’s exchange routine](https://github.com/pret/pokered/blob/master/engine/link/cable_club.asm).
T-cycles count from cartridge entry. The clock marks the last observed
bit of that row.

| T-cycle | P1 sent | P2 sent | Interpretation |
| ---: | --- | --- | --- |
| 80,911,412 | `$01` | `$02` | P1 supplies the clock |
| 140,292,660 | `$00` | `$B1` | Squirtle in ASH’s party record |
| 140,298,036 | `$B0` | `$00` | Charmander in RED’s party record |
| 142,133,812 | `1001` | `0101` | Four bits of the final R and a string terminator |
| 142,135,860 | `$91` | `$50` | The two completed bytes |

Save a checkpoint on the four-bit row at frame 1,991. Both machine
clocks read 142,134,168. SB holds `$15` and `$09`. Use **Next byte**,
reload the page, restore the checkpoint and repeat. Compare the
remaining 8,316 wire samples and both complete machine snapshots
through frame 5,753 with uninterrupted play.

**Distinguish work RAM from the battery.** At frame 2,636 the two
trainers have offered their starters. Confirm. At frame 4,043 the two
404-byte party records at `$D163` have exchanged places, but each raw
save at offset `$2F2C` still contains its original party. Finish the
animation. At frame 5,753 check that both party lists agree and both
save records now match work RAM.

Export P1 and P2 separately. In a clean browser load the two exports,
choose **Use this save** in each slot, reload, link and continue. Both
trainers must return to the counter. Compare the full party records,
including level, HP, original trainer and nickname, against the opposite
trainer’s starting record. Loading a checkpoint would bypass this check.

### 14. Switch cartridges independently

The [library](../../src/machines/sm83/game-boy.md#switching-cartridges)
uses the whole ROM digest to identify a cartridge. Battery saves also
identify the player. A paired checkpoint requires both ROM digests in
the original order.

For an upgrade check, start in the earlier laboratory at `6d7ecd7c`.
Load *Pokémon Red*, link two consoles and keep the two [trainer saves](#13-trade-between-two-trainers)
in their respective slots. Advance one frame and save **Two trainers**.
Load *Tetris* for P2, advance one frame and save **Mixed pair**. Open the
new version on the same origin. Check that the library has two entries
and that both checkpoints and both battery records are unchanged.

In Chromium and WebKit, reload after each change and choose **Link two**.
Check both slot names. Whenever *Pokémon Red* is present, export its
32,768 bytes and compare with the original file for that player.

| Library action | P1 | P2 | Check |
| --- | --- | --- | --- |
| Import the original selections | Pokémon Red | Tetris | Restore **Mixed pair** |
| Insert Red in P2 | Pokémon Red | Pokémon Red | Restore **Two trainers** and compare both saves |
| Insert Tetris in P1 | Tetris | Pokémon Red | Refuse **Mixed pair** with the cartridges reversed |
| Insert Tetris in P2 | Tetris | Tetris | Both slots use one ROM |
| Insert Red in P1 | Pokémon Red | Tetris | Restore **Mixed pair** again |

Both browsers reproduced the complete saved states on recapture.
At the first VBlank after a fresh start, each console reached 65,668
T-cycles with its own PC at `$0215` for Tetris or `$006D` for Red.
Removing Red, reloading and adding the same file again preserved both
trainer saves and the mixed checkpoint. The [8 MiB MBC5 diagnostic](#10-follow-the-ninth-mbc5-bank-bit)
also survived a reload in P2 alongside Red in P1.

For an in-game check in Chromium, put Tetris in both slots, reload,
link and choose **Prepare match**. The cable paused four bits into
the transfer at frame 640. Switch both slots to Red in the library,
reload, link and continue both games. At frame 1,050 each player's
404 party bytes in work RAM matched their own save. P1 still had
Charmander and P2 still had Squirtle.

The [library tests](../../tests/site/game-boy-library.test.ts) exercise
duplicate filenames, content identity, interrupted migration, damaged
images and recovery of a paired checkpoint without game files.

[reference]: https://github.com/jtauber/dromaios-gameboy/tree/1de1b072de773bc866a25dfa8289ab73d8c72ede
[controller]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/main_dmg.js
[tests]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/test.js
[cpu]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/cpu.js
[instructions]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/instructions.js
[cart]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/cartridge.js
[memory]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/mem_dmg.js
[timer]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/timer.js
[ppu]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/ppu_dmg.js
[joypad]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/js/joypad.js
[power]: https://gbdev.io/pandocs/Power_Up_Sequence.html
[header]: https://gbdev.io/pandocs/The_Cartridge_Header.html
[map]: https://gbdev.io/pandocs/Memory_Map.html
[joy]: https://gbdev.io/pandocs/Joypad_Input.html
[timer-registers]: https://gbdev.io/pandocs/Timer_and_Divider_Registers.html
[timer-details]: https://gbdev.io/pandocs/Timer_Obscure_Behaviour.html
[interrupts]: https://gbdev.io/pandocs/Interrupts.html
[dma]: https://gbdev.io/pandocs/OAM_DMA_Transfer.html
[rendering]: https://gbdev.io/pandocs/Rendering.html
[acid]: https://github.com/mattcurrie/dmg-acid2/releases/tag/v1.0
[expected]: https://github.com/mattcurrie/dmg-acid2#reference-image
[vectors]: https://github.com/SingleStepTests/sm83
[mooneye]: https://github.com/Gekkio/mooneye-test-suite
[ie-push]: https://github.com/Gekkio/mooneye-test-suite/blob/main/acceptance/interrupts/ie_push.s
