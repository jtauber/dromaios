# PAL Commodore 64 reference audit and acceptance specification

Did `SAVE"ANSWER",8` work? On a blank disk and on a write-protected one,
BASIC printed `SAVING ANSWER` and returned to `READY.`. The difference
was visible inside a second computer. One 1541 wrote a directory entry
and a program. The other left error 26 at drive address `$02D5`.

**Status.** The [PAL laboratory](../../src/machines/6510/commodore-64.md#using-the-laboratory)
boots the three ROMs and evaluates `PRINT 6*7`. The [VICE comparison](#replay-the-processor)
covers both keyboard waits, the display, and restoration during the first
key scan across a page reload. [SID tone](#run-the-sid-through-a-video-delay)
follows a BASIC note through the third voice, including a mid-note
reload. The [1541 startup check](#boot-the-drive-and-read-channel-15)
runs the two computers together and reads the drive's greeting over IEC.
[Drive 8](#read-a-d64-in-drive-8) lists a read-only D64, loads `ANSWER`
and resumes the transfer after a browser reload. [Writable copies](#4-save-answer-and-load-it-on-a-fresh-machine)
let DOS save the program and load the exported disk in either emulator.

[The Hobbit](#the-hobbit) switches between a bitmap and text, then
saves an adventure on a third disk. Both loaders on the [Firebird PAL
rebuild of *Elite*](#5-fly-from-lave-and-save-a-commander) reach Lave.
The [flight check](#flight-check) compares steering, the sprite sight,
laser fire and SID writes with VICE. The [commander check](#commander-check)
follows a purchase through four 1541 writes and a cold boot.
[Ultima IV](../software/ultima-iv-c64.md) follows the exchange of Start
for Play, a two-character battle and a checkpoint halfway through replacing
a sector on track 19. VICE also loads the exported party after a cold boot.

## One PAL machine

Use the cycle-exact `x64sc` from [VICE 3.11][vice]. The release archive
`vice-3.11.tar.gz` has SHA-256
`e1a01e74b277e651b18a15a51d9a9c635bc976ce76ce678ca0009a1739250c96`.
The source paths below are relative to that release. Use the
[Commodore 64 Programmer's Reference Guide][guide] for the programming
interface and the [1541 service manual][drive] for drive electronics.

- Select `-model c64`. In `src/c64/c64model.c` this selects the original
  PAL board, two 6526 CIAs, a 6581 SID and revision 3 KERNAL. The video
  chip reports MOS6569R3. The `c64c` and `c64old` profiles differ.
- Use 64 KiB of main RAM and 1,024 separate four-bit colour locations.
  Leave the cartridge port empty. Start with a keyboard, joystick in
  port 2 and no drive for the standalone boot. Attach one stock 1541
  as device 8 for disk experiments. Defer tape, cartridges, RAM expansion,
  other drives and NTSC.
- Use the timing in `src/c64/c64.h`. At 985,248 clocks per second,
  63 clocks per line and 312 lines give 19,656 clocks per frame, about
  50.1234 frames per second. The 50 Hz mains input to the CIAs, the
  KERNAL keyboard timer and the drive's 1 MHz clock are independent.

| Local file under VICE's `data/` | Bytes | SHA-256 |
| --- | ---: | --- |
| `C64/basic-901226-01.bin` | 8,192 | `89878cea0a268734696de11c4bae593eaaa506465d2029d619c0e0cbccdfa62d` |
| `C64/kernal-901227-03.bin` | 8,192 | `83c60d47047d7beab8e5b7bf6f67f80daa088b7a6a27de0d7e016f6484042721` |
| `C64/chargen-901225-01.bin` | 4,096 | `fd0d53b8480e86163ac98998976c72cc58d5dd8eb824ed7b829774e74213b420` |
| `DRIVES/dos1541-325302-01+901229-05.bin` | 16,384 | `d1d45afb46fd4e2b48d93ca367b889d75654a3b7acf73044e51f6d880c09369e` |

Keep firmware, traces and disks local. Validate each image before use.
Each processor starts from its reset vector. Attach disks
without autostart, KERNAL traps, host filesystem access or program injection.

## Run the standalone machine

Place the three C64 files from the table in `media/commodore-64/C64/`
or use a directory with the same layout. From the repository root run

```sh
npm run build
node dist/scripts/replay-commodore-64.js media/commodore-64
```

This uses only the three ROMs and zero-filled RAM. The script allows
2,170,000 clocks for startup, then presses each key for 40,000 clocks
and leaves a gap of another 40,000. It saves a checkpoint with Return
held, restores it, and checks that every byte and pixel agrees after
releasing the key. It prints the first ten rows of screen memory.

```text
    **** COMMODORE 64 BASIC V2 ****

 64K RAM SYSTEM  38911 BASIC BYTES FREE

READY.
PRINT 6*7
 42

READY.
```

## Repeat the reference run

The audit used the headless build with reSID. From the Dromaios root
set `VICE` to the absolute path of the unpacked, built source tree.
Use [the project’s Node version](../../README.md#development).
The [capture script](../../scripts/capture-commodore-64.ts) creates a new
directory with monitor commands, boot and keyboard traces, six SID probes,
the two-processor drive trace, RAM dumps, device registers and unfiltered
BMP screenshots. Allow about 230 MiB. The
[comparison script](../../scripts/replay-commodore-64.ts) verifies the firmware hashes
and runs the same experiment in Dromaios.

```sh
capture="$(mktemp -d)/standalone"
npm run build
node dist/scripts/capture-commodore-64.js "$VICE" "$capture"
node dist/scripts/replay-commodore-64.js "$VICE/data" "$capture"
```

With a saved capture only the final command needs repeating after a build.
The standalone run uses `-drive8type 0 +trapdevice8`. At the first read
of CIA2 port A both CLK and DATA are high (`$C7`). The stock 1541
holds DATA low briefly during drive reset (`$47`). Use the following
invocation for the separate disk experiments. Place the monitor script
and local media in the working directory.

```sh
"$VICE/src/x64sc" -default -directory "$VICE/data" -model c64 -seed 1 \
  -drive8type 1541 -drive8truedrive +trapdevice8 -drive8idle 0 \
  -drive8wobbleamplitude 0 -warp +sound -console -silent -limitcycles 40000000 \
  -initbreak reset -moncommands boot.mon -monlog -monlogname boot.log
```

For each shorter monitor experiment keep the same options, replace
`boot.mon` and give the log a fresh name. Begin with `sidefx off` and
`until $e5cd` unless a different starting point is given. End with `quit`.
Use `r` for the clock and `chis` for instruction history. Monitor line and
cycle numbers are zero-based. An execution stop precedes the instruction.
A store watch reports the writer with the clock after the instruction.

### Replay the processor

The [6510](../../src/components/cpus/specifications/6510.md) resets
through the mapped bus. The two emulators share the firmware,
initial DRAM contents and a sequence of switch closures. The
[VIC-II](../../src/components/devices/specifications/mos-6569.md)
generates the raster, video bus holds and pixels. The two
[CIAs](../../src/components/devices/specifications/mos-6526.md) count
through the holds. All interrupt decisions are made on the board.

Check each PC, opcode, A, X, Y, SP, six stored flags and the board clock
before execution. At the first keyboard wait compare all 65,536 bytes of
underlying RAM. The monitor's `trace exec` records the start of the fetch
attempt, while `chis` records the successful fetch. A single held opcode
can have two different timestamps.

Ordinary instruction and interrupt clocks during boot account for
2,134,290 clocks. The remaining 7,492 clocks fall in 175 delays
of 40 to 43 clocks each.
The first stretches the interval from `STA ($F3),Y` at `$E4DD` to the
next opcode from six clocks to 49 (2,008,135 to 2,008,184). From the
keyboard wait the script restores the same CPU and board checkpoint for
each of the four timing probes below. Reset bus sequencing is checked
separately in the [CPU tests](../../tests/components/cpus/6510/bus.test.ts).

The fifth IRQ tests a subtle boundary. At clock 2,126,070, `LDA $64`
at `$BE72` begins two clocks before BA falls. The VIC-II holds the
data read for 43 clocks. CIA1 requests an interrupt during the hold.
The CPU takes it immediately after completing the load, reaching
`$FF48` at 2,126,123. Polling only on the last completed transfer before
the hold would let the next instruction run first.

| Measurement | Cold boot to first wait | From first wait through `PRINT 6*7` |
| --- | ---: | ---: |
| Instructions compared | 595,200 | 180,492 |
| IRQ entries | 5 | 38 |
| Held reads | 175 | 775 |
| Wait clocks | 7,492 | 33,060 |
| Clock at `$E5CD` | 2,141,788 | 2,751,975 |
| CIA1 timer A | `$02DD` | `$38F6` |
| Clock at screenshot | 2,159,645 | 2,770,752 |

At **both waits** all 65,536 RAM bytes, all 1,000 visible colour
nibbles and all 96 register reads matched VICE. The register comparison
uses side-effect-free reads of the two CIAs and the VIC-II. The
display is still catching up with the editor.
From each wait, advance a separate copy to the indicated screenshot
clock. All 104,448 palette indices matched, including the 320 × 200
text area and the border. The same greeting appeared with RAM filled
independently with `$00`, `$A5` and `$FF`.

## 1. Take the bus away from the processor

The [6510 chapter](../../src/components/cpus/specifications/6510.md)
uses the documented NMOS instruction definitions shared by the
[Apple II](../../src/machines/6502/apple2.md) and
[BBC Micro](../../src/machines/6502/bbc-micro.md). It enables
[discarded reads](../cpus/literate-specifications.md#clocked-bus-variants)
so a read can stall even when its byte has no architectural destination.
In `src/c64/c64cpusc.c`
each clock advances the VIC-II. In `src/mainc64cpu.c` opcode fetches
and reads can wait for the bus, while writes can finish. In
`src/viciisc/vicii-cycle.c` the VIC-II requests the bus in advance
of fetching screen data or sprites.

At the first keyboard wait use this isolated monitor probe. It places
`SEI`, `NOP` and `JMP $C001` in free RAM, then stops on line 52.

```text
> c000 78 ea 4c 01 c0
break exec $c001 if RL == $34
g $c000
chis 10
```

On line 51 the display needs the next row of screen codes and colours.
The jump at clock **2,145,727** reaches the next `NOP` at **2,145,773**.
The 46 clocks include the three ordinary jump clocks and 43 lost clocks.
The following jump takes three. In the boot trace some instructions
lose fewer clocks because of the bus phase at which the request arrives.

Two more runs separate the **write** from the **next opcode fetch**.
From the same initial wait, zero `$C100` with `> c100 00`. Substitute
one of the following loops for the original probe. Add
`trace store $c100 if RL == $33` before setting the execution break.
Stop on line 52 at the listed loop PC. Compare the second store report
on line 51 with `chis 5`. All clocks are decimal.

| Bytes at `$C000` | Loop PC | `INC $C100` starts | Store reported | Following `JMP` starts |
| --- | --- | ---: | ---: | ---: |
| `78 EE 00 C1 4C 01 C0` | `$C001` | 2,145,723 | 2,145,729 | 2,145,771 |
| `78 EA EE 00 C1 4C 02 C0` | `$C002` | 2,145,725 | 2,145,774 | 2,145,774 |

A single `NOP` before the loop moves the increment two clocks later.
In the first run it finishes in six clocks and the next fetch waits.
In the second the increment itself has to wait. Both leave `$B7` at
`$C100` by the stop. A RAM comparison alone misses the difference.

For a pending single write, use `78 EA EA EA EA 8D 00 C1 4C 05 C0`
and loop at `$C005`. At **2,145,725**, the same start as the second
increment, `STA $C100` needs only three reads. Its write completes at
**2,145,729**. The next fetch succeeds at **2,145,771**.

**Verified.** The [board tests](../../tests/machines/6510/commodore-64.test.ts)
check BA, RDY and AEC for a full PAL frame. Writes can complete during
the three warning periods, including both writes of an increment or
all three pushes of an IRQ. The board clock and attached timer advance
during the hold. A pending interrupt survives restoration. The scroll condition
is assumed stable within a line.

**Sprite DMA.** In x64sc run a loop of `JMP $C001` at `$C001` with
interrupts masked and all eight sprites enabled at Y = 51. The opcode
fetch at line 51 cycle 11 has to wait for the bad line and all sixteen
[sprite transfers](../../src/components/devices/specifications/mos-6569.md#eight-sprites-sharing-sixteen-bus-periods).
The read completes on line 52 cycle 10 and the next JMP starts at cycle
13. With X = 24, ink 1 through 8 and a single set bit shifted one place
right for each sprite, both machines show colours 1 through 8 at canvas
(32–39,36). The two-sprite priority case in the same tests gives
`5 5 4 4 7 7 2 2` with `$03` in each collision register in x64sc too.

## 2. Boot with three views of memory

The 6510 has a direction register at `$0000` and an I/O port at `$0001`.
The KERNAL writes `$E7` to the port at `$FDD7`, then `$2F` to the direction
register at `$FDDB`. Reading the port gives `$37`. With the cassette switch
released, bit 4 reads high. Distinguish the latch, pins and RAM visible to
a different bus master. See `src/c64/c64memsc.c`, `c64pla.c` and
`c64meminit.c`.

**CPU view.** With no cartridge, effective port bits 2–0 are CHAREN,
HIRAM and LORAM. At the prompt disable IRQs with `SEI` in RAM at `$C000`.
Set `$01` to `$33` and write `$5A` to each probe address. For each value
`$30–$37`, write it to `$01` and use CPU loads to read the three bytes.
The table shows the selected source and the byte VICE returned.

| Low bits | `$A000` | `$D000` | `$E000` |
| --- | --- | --- | --- |
| `000`, `100` | RAM `$5A` | RAM `$5A` | RAM `$5A` |
| `001` | RAM `$5A` | Character ROM `$3C` | RAM `$5A` |
| `010` | RAM `$5A` | Character ROM `$3C` | KERNAL `$85` |
| `011` | BASIC `$94` | Character ROM `$3C` | KERNAL `$85` |
| `101` | RAM `$5A` | VIC-II `$00` | RAM `$5A` |
| `110` | RAM `$5A` | VIC-II `$00` | KERNAL `$85` |
| `111` | BASIC `$94` | VIC-II `$00` | KERNAL `$85` |

**Underlying RAM.** All three markers survive in `bank ram`. Writes with
I/O selected reach devices instead. Probe VIC-II at `$D000`, SID at
`$D400`, colour RAM at `$D800`, CIA1 at `$DC00` and CIA2 at `$DD00`,
including register mirrors. Distinguish unused expansion windows at
`$DE00` and `$DF00` from RAM. An inspector peek must leave interrupt and
collision latches intact.

**VIC-II view.** The inverted low two bits of CIA2 port A select a
16 KiB bank. Check all four choices independently of the CPU map.
The VIC-II can see character ROM at `$1000–$1FFF` and `$9000–$9FFF`.
Register `$D018` selects the screen and glyph or bitmap bases within
the current bank. Test RAM beneath ROM and the separate colour inputs.

The [mapping tests](../../tests/machines/6510/commodore-64.test.ts)
run the eight-way probe with marker bytes, then check all four VIC banks,
I/O mirrors, colour RAM and side-effect-free inspection. Both CIAs
respond. The [SID](../../src/components/devices/specifications/mos-6581.md)
repeats every 32 bytes across `$D400–$D7FF`.
Repeating the probe with the three
VICE ROMs matched all 24 bytes at `$C100–$C117` and reached `$C030` at
clock 2,142,127. The board tracks the CIA2 output
and direction writes needed for video addressing. An undriven bus uses
a caller-supplied video byte, defaulting to zero.

### Cold-boot stops

| PC before execution | Clock | What to check in VICE |
| --- | ---: | --- |
| `$FCE2` | 6 | Vector `$FFFC` contains `E2 FC`. This is the monitor's first opcode time. |
| `$FD50` | 191 | Enter the RAM check. The CPU port reads `2F 37`. |
| `$FCF8` | 2,003,298 | The test fails to read its `$55` back at `$A000`. BASIC still reads `$94`, RAM holds `$55` and `$0281–$0284` contain `00 08 00 A0`. |
| `$FF5B` | 2,004,193 | Initialise the screen and distinguish PAL using the raster. |
| `$FCFF` | 2,060,431 | `JMP ($A000)` selects `$E394`. The first IRQ reaches `$FF48` at 2,060,443 before BASIC's first instruction. |
| `$A474` | 2,137,873 | BASIC prepares to print `READY.` |
| `$E5CD` | 2,141,788 | First keyboard wait, raster 300, cycle 40. PAL flag `$02A6` is 1. BASIC starts at `$0801` and reports 38,911 bytes free. |

The [machine chapter](../../src/machines/6510/commodore-64.md)
declares firmware, banking, clocks and reset. The SHA-256 of all 1,000
screen codes at `$0400–$07E7` before cursor blink is
`19273cbeb64f858da580206973f1701b433d27e166d1519335aefc3cf2766760`.

## 3. Type, steer and hear a voice

The KERNAL sets CIA1 timer A's latch to `$4025` on PAL. It scans the
keyboard on a timer IRQ, more often than once per video frame. CIA1 and
the VIC-II share IRQ. CIA2 and RESTORE need the NMI path. See
`src/c64/c64cia1.c`, `src/c64/c64cia2.c` and `src/core/ciacore.c`.

### Follow the first digit of 42

Use `km` (the monitor's `keymatrix`), which closes contacts directly.
For each ordinary character issue `km row column on`, run `until $ea31`
twice, issue `km clear` and run `until $ea31` twice again. Use these
`data/C64/gtk3_sym.vkm` coordinates in order.

```text
P    R    I    N    T   space  6    *    7   Return
5,1  2,1  4,1  4,7  2,6  7,4  2,3  6,1  3,0   0,1
```

For Return use `km 0 1 on`, `watch store $0519` and `x`. At the watch
use `km clear`, `delete` and `until $e5cd`. Compare the monitor with the
[named laboratory stops](../../src/machines/6510/commodore-64.md#follow-print-67).

| Stop | Observation |
| --- | --- |
| Scan P | The first `$EA31` is at 2,142,562. At the first `$EAAE` with A different from `$FF`, CIA1 ports `$DC00` and `$DC01` read `DF FD`. The load at `$EAAB` saw bit 1 low with bit 5 selected. |
| Queue P | At `$EB3C`, `STA $0277,X` stores PETSCII `$50` at `$0277`. The first screen code at `$04F0` becomes `$10`. |
| Print 4 | At `$EA1E`, `STA ($D1),Y` finishes writing `$34` to `$0519` at 2,746,675. `$051A` then receives `$32`. Both colours are `$0E`. |
| Wait for input | At 2,751,975 the answer occupies row 7, columns 1 and 2, counting from zero. The next `READY.` begins at `$0568`. |

The screen RAM SHA-256 at this stop is
`42d4cd56e021b65f6b2be2edae215d11ced7655a9772e173add220fcc82ce416`.
With the default character bank, the top row of the first digit comes
from character ROM offset `$01A0`. Its `$06` lights dots (13,56) and
(14,56) in colour 14 on background 6.

**Checkpoint.** Serialise the machine at `$EAAE` with P held. Run the
remaining contacts, then restore and repeat. Each run queued exactly
one P. Both ended with identical processor, device and memory state,
including the partially drawn screen and interrupt lines. At the separate
[bus probe](#1-take-the-bus-away-from-the-processor) stop, `joy 2 $14`
(left and fire) changed `$DC00` from `$7F` to `$6B`. `joy clear`
restored `$7F`. The board reproduces this change and the tests cover
simultaneous key closures on the same wires.

**Browser replay.** At **Scan P**, save **P held**. Run to **See 42**,
reload the page, restore **P held** and repeat with **Next stop**. In
Chromium, both runs finished at 2,770,752 clocks with identical saved
state. The 384 × 272 canvas matched all 104,448 RGB pixels of the VICE
capture at both **BASIC prompt** and **See 42**. The first matching
`$E5CD` at **Wait for input** is too early to compare the answer on screen.

For the [session test](../../tests/site/c64-laboratory.test.ts), run
`C64_MEDIA=media/commodore-64/C64 node --test dist/tests/site/c64-laboratory.test.js`
after building. It checks the ROM identities, each stop, the screen RAM
digest, both full frames against VICE and the first dot before and after
the beam passes it.

### Why did the light pen move?

The [keyboard matrix](../../src/machines/6510/commodore-64.md#from-a-switch-to-an-expression)
puts Space on PA7 and PB4. PB4 also connects to the
[light pen input](../../src/components/devices/specifications/mos-6569.md#why-does-the-space-bar-move-the-light-pen).
When the KERNAL leaves PA7 low, holding Space across the frame boundary
latches `D1 00` at `$D013–$D014` and sets bit 3 of `$D019`. Both emulators
read `00 00` and status `$71` at the first prompt, then `D1 00` and
status `$79` after the calculation. The light pen interrupt is masked.

To isolate the wire, restore the first prompt and drive PB4 low directly.
Write `$EF` to the port latch, then make the pins outputs.

```text
> c000 78 a9 ef 8d 01 dc a9 ff 8d 03 dc ea
break exec $c00b
g $c000
m d010 d01f
```

At clock 2,141,802 the beam is on line 300, cycle 54. The registers
read `A6 2C` in VICE and Dromaios. Acknowledge the event by writing
`$08` to `$D019`. The coordinates remain available.

### Run the SID through a video delay

For this probe replace `+sound` with
`-sound -sounddev dummy -soundrate 48000 -sidengine 1 -sidmodel 0`.
From a fresh keyboard wait generate a sawtooth on voice 3. The loop
copies oscillator and envelope reads to RAM. It runs while the VIC-II
is requesting the bus.

```text
> c000 78 a9 0f 8d 18 d4 a9 00 8d 0e d4 8d 13 d4 a9 20 8d 0f d4 a9 f0 8d 14 d4 a9 21 8d 12 d4
> c01d ad 1b d4 8d 00 c1 ad 1c d4 8d 01 c1 4c 1d c0
break exec $c01d if RL == $32
g $c000
m c100 c101
```

Delete the break and continue with `x` to the same PC on lines `$33`
and `$36` in turn. At clocks 2,145,662, 2,145,719 and 2,145,914 the
last completed pairs were `34 FF`, `3B FF` and `54 FF`. The frequency
word `$2000` advances one cycle in 2,048 clocks.

The capture script traces this loop and five variations. For triangle
and noise change the waveform. For pulse set the width to `$800`.
For hard sync and ring modulation set voice 2's frequency to `$3900`
and select synchronized saw or ring-modulated triangle on voice 3.
Each run matched VICE for 1,077 instructions, including all 213 OSC3
and 213 ENV3 loads and one 43-clock hold. The comparison checks A at
the next instruction, so a monitor peek cannot stand in for the CPU
read. Older captures without the SID loops still replay the boot checks.

The [SID tests](../../tests/components/devices/mos-6581.test.ts) exercise
all three voices together. The board tests restore between samples with
the filter active. Cutoff, resonance and gain are approximations. Use
the digital readings for comparison with VICE and compare audio samples
between two runs of the same machine.

**Pitch check.** To record the signal, use `+warp` in place of
`-warp` and add `-soundrecdev wav -soundrecarg pitch.wav`. Keep the
first line of the sawtooth probe and replace its read loop and break
with this delay. It increments a two-byte counter until it wraps.

```text
> c01d a9 00 85 02 85 03 e6 02 d0 fc e6 03 d0 f8 ea
break exec $c02b
g $c000
quit
```

Both machines reached `$C02B` at 2,698,002 clocks. In the last 20,000
samples of each recording, mark each downward crossing of half the
negative peak. The large falling edge crosses that threshold once
per cycle. Fitting a straight line to sample index against cycle
number gives a period in samples. Dividing 48,000 by that period
gave **481.08 Hz** for both VICE and Dromaios, as predicted by
985,248 ÷ 2,048.

### Restore a note in the browser

Follow [Play a tone in BASIC](../../src/machines/6510/commodore-64.md#play-a-tone-in-basic)
at Normal speed with Sound on. At **Read OSC3**, save **Mid-note**.
Continue with **Next stop** to **Release complete**, reload the page,
restore **Mid-note**, enable Sound again and repeat.

| Stop | Board clocks | Observation |
| --- | ---: | --- |
| Gate on | 6,716,230 | BASIC writes `$21` at `$D412`. |
| Read OSC3 | 9,085,465 | Phase is `$CA9555`. BASIC read `$CA`. |
| Read ENV3 | 9,102,228 | The second PEEK reads `$FF`. |
| Gate off | 10,184,359 | The screen shows 202 and 255. BASIC writes `$20` at `$D412`. |
| Release complete | 10,480,715 | The editor is waiting at `$E5CD` and ENV3 reads zero. |

In Chromium the two runs ended with identical saved state. Concatenating
the 48 kHz mono buffers sent to Web Audio after the first PEEK gave the
same 67,974 float samples, even though browser scheduling divided them
into different buffers. The [session test](../../tests/site/c64-laboratory.test.ts)
above also compares the mixer output before conversion to browser audio.

## Boot the drive and read channel 15

[Repeat the reference run](#repeat-the-reference-run) with the DOS ROM
in `DRIVES/` beside `C64/`. The `drive.mon` experiment enables a true
[1541](../../src/machines/6502/commodore-1541.md) without a disk. Its
two instruction traces share a log. The replay compares each on its own
clock, including PC, opcode, A, X, Y, SP and all six stored flags. Both
ROMs run from reset. The only communication between processors is the
[IEC wiring](../../src/machines/6502/commodore-1541.md#three-wires-and-two-different-views).

| Clock domain | Clock | Observation |
| --- | ---: | --- |
| Drive | 6 | Reset vector selects SEI at `$EAA0`. |
| Drive | 31 | DDRB at `$1802` enables the serial outputs. |
| C64 | 173 | LDA at `$EE8E` sees `$47` on CIA2 PA. |
| Drive | 1,003,752 | STA at `$F260` stops the motor and delivers the pending SO edge. |
| Drive | 1,018,810 | The first timer IRQ reaches `$FE67`. |
| C64 | 2,060,417 | The same CIA2 read now gives `$97`. |
| Drive | 2,173,846 | DOS idle loop at `$EC2D` after 650,073 instructions and 77 interrupt entries. |
| C64 | 2,141,788 | BASIC waits at `$E5CD` after 595,200 instructions, 5 interrupts and 7,492 video waits. |

At the drive stop all 2,048 RAM bytes and both 16-byte VIA register
sets match VICE with monitor side effects off. At the C64 stop all
64 KiB of RAM and the CIA2 readings match. VICE uses a fixed-point
rate of 66,517/65,536 in `src/drive/drivesync.c`. Dromaios uses the
declared clock rates and finishes each drive instruction. At the C64
stop the drive has reached 2,173,856 in Dromaios, ten clocks ahead of
the VICE stop. Compare at the indicated drive boundary in each run.

The monitor then runs a short caller at `$C000`. It selects the drive's
status channel using the KERNAL, receives one byte at a time into
`$C100–$C11A`, checks for end of information and releases the bus.
The compare script runs the same caller in Dromaios. Both receive
`73,CBM DOS V2.6 1541,00,00` and a carriage return, with X = 27 and
`$90 = $40`. Transfer completion at `$C01F` differs by 719 board clocks
(2,205,293 here, 2,206,012 in VICE). This is a byte comparison. The
individual bit transitions have not been matched cycle by cycle.
Restoring during the fourteenth byte reproduces the entire final
checkpoint, including the two clocks.

As a separate check, cold-boot and type the [two-line BASIC program](../../src/machines/6502/commodore-1541.md#ask-for-a-status-report)
through the keyboard matrix. I used 40,000 clocks per key and the same
gap in Dromaios, and two keyboard scans per press and gap in VICE.
Both displayed `73 CBM DOS V2.6 1541 0  0` and returned to `READY.`.
The only difference in the 1,000 screen codes was the flashing cursor
at `$05E0` when sampled at different times.

For the drive model see `iec/memiec.c`, `iec/via1d1541.c`,
`iecieee/via2d.c`, `rotation.c` and `drive.c` under VICE's `src/drive/`.
The [shared VIA](../../src/components/devices/specifications/mos-6522.md)
uses the initial timer values from `src/core/viacore.c`.

## Read a D64 in Drive 8

Use the [disk saved by VICE](#4-save-answer-and-load-it-on-a-fresh-machine).
Keep it as `media/commodore-64/answer.d64`, with the four ROMs in
`C64/` and `DRIVES/` under that same directory. To add both disk boots
to the [reference run](#repeat-the-reference-run), pass the same image
to both commands. The capture records its SHA-256 for the replay.

```sh
disk=media/commodore-64/answer.d64
capture="$(mktemp -d)/drive"
node dist/scripts/capture-commodore-64.js "$VICE" "$capture" "$disk"
node dist/scripts/replay-commodore-64.js "$VICE/data" "$capture" "$disk"
```

With `-attach8ro`, true drive emulation and no KERNAL traps, start at
reset for each row. Hold left Shift with 4 (1,3) for the dollar sign.
Release Return at `$FFD5`. Capture six bytes at the `$F51C` store to
`$0806`, the complete program at the next keyboard wait and all 1,000
screen codes after the second command. Dromaios matches each capture.

| Commands | Bytes at `$0801` | End in `$2D–$2E` | Screen |
| --- | ---: | --- | --- |
| `LOAD"$",8` then `LIST` | 94 | `$085F` | DROMAIOS, ID 64, one-block ANSWER PRG, 663 blocks free |
| `LOAD"ANSWER",8` then `RUN` | 12 | `$080D` | `42` at `$05E1–$05E2`, then `READY.` |

The directory arrives as BASIC lines. At the sixth byte the first
six are `01 01 00 00 12 22`. After LOAD, BASIC has replaced the first
two with `1F 08`, the address of the second line. The drive reads the
directory on track 18 and steps to track 17 for the PRG. The ROMs
handle the file chain, checksums and serial transfer.

| PAL clock at the keyboard wait | VICE | Dromaios |
| --- | ---: | ---: |
| After directory LOAD | 4,438,069 | 4,310,616 |
| After LIST | 4,754,383 | 4,639,195 |
| After program LOAD | 4,917,474 | 4,781,223 |
| After RUN | 5,131,561 | 5,000,182 |

Disk timings differ. A D64 supplies no index phase. The
[mechanism](../../src/machines/6502/commodore-1541.md#from-sectors-to-a-spinning-track)
starts at a fixed angle and runs at full speed when enabled. The replay
compares bytes at the same ROM visits and separately checks that restoring
the six-byte checkpoint reproduces the entire final machine on the same
clock in Dromaios. For the reference track layout see VICE's
`src/diskimage/fsimage-dxx.c` and `src/gcr.c`.

The [GCR inspector test](../../tests/site/c64-track.test.ts) checks all 35
tracks against VICE 3.11 without needing a game disk. At image offset
`i` use the low byte of `(i >> 8) XOR i`. To reproduce the reference,
load this 174,848-byte image with `fsimage_read_dxx_image` as a D64
in a 1541. Hash the first `size` bytes of each `gcr->tracks[2 * (t - 1)].data`
in one SHA-256 stream for tracks 1 through 35. The 252,004 bytes include
the gap filler and the position of each field relative to the start of
its track. Skip the empty half-tracks.

**Browser check.** Follow [Drive 8](../../src/machines/6510/commodore-64.md#read-a-disk-in-drive-8).
The laboratory uses 40,000 clocks per key and gap and waits for raster
line 300 at the two visible results. Compare those 1,000 screen cells with
the `*-visible.bin` captures in VICE. After RUN the cursor at `$0658`
has changed from a space to an inverted space by that line.
Directory stops at 4,873,941.
Trace ANSWER stops at 4,975,218 with `0B 08 0A 00 99 20` in RAM.
Save, finish and record the result. Reload the page, restore, then
finish again. Both runs reach 5,326,020 with identical CPU, VIA, IEC,
disk, keyboard, screen and raster state. To repeat the laboratory tests
with local media set `C64_DISK_MEDIA=media/commodore-64` for `npm test`.

### Load across a track boundary

A one-block file cannot test a link to the next sector. In a scratch
directory make a 6,000-byte pattern with a two-byte load address.
The high byte of the index makes adjacent pages different.

```sh
node -e 'const bytes = Uint8Array.from({ length: 6000 }, (_, i) => 79 * i + 47 * (i >> 8))
require("node:fs").writeFileSync("pattern.prg", Uint8Array.of(0, 0x60, ...bytes))'
"$VICE/src/c1541" -format "pattern,11" d64 pattern.d64 -write pattern.prg PATTERN -list
```

Cold-boot each emulator with this disk and type `LOAD"*",8,1`. The final
1 tells the KERNAL to use the file's own load address. DOS follows all
21 sectors of track 17, then moves from sector 19 to track 16, sectors
7, 17 and 5. All 6,000 bytes at `$6000–$776F` matched the source and VICE.
The SHA-256 of that memory range is
`c831006888174eb65bfae3e6063c884b16ebc115c04fee4ddd98d9534b274c94`.

## 4. Save ANSWER and load it on a fresh machine

Start with a standard 35-track, 174,848-byte D64. In the capture directory
run `"$VICE/src/c1541" -format "dromaios,64" d64 blank.d64` and copy
it to `answer.d64`. Add `-8 answer.d64` to the emulator options. Drive 8
has true drive emulation on, traps and idle skipping off, 300 rpm and
zero wobble amplitude. Run both ROMs. Observe ATN, CLK and DATA through
CIA2 port A. Keep the VIC-II bank bits on that same port working.

1. Enter `10 PRINT 6*7` and `SAVE"ANSWER",8`. KERNAL `SAVE` at `$FFD8`
   sees A = `$2B`, pointing to `$0801`, and X/Y give the exclusive end
   `$080D`. Arm `watch store 8:$1c01` there. The first match in the
   drive is `STA $1C01` at `8:$F5A7` with A = `$FF`. This is sync,
   before the program bytes. Use `device c:` to return to the computer,
   delete the watch and finish the save.
2. Wait for `READY.`, flush the disk and examine the image. Only three
   sectors changed. `c1541 answer.d64 -list` reports one closed PRG
   and 663 blocks free.
3. On a fresh machine attach the saved disk and type `LOAD"ANSWER",8`.
   At `$FFD5`, A = 0 and X/Y specify `$0801`. Arm `watch store $0806`.
   At `$F51C` the KERNAL writes the sixth payload byte, `$20`. Delete
   the watch and `dump "half.vsf"`. Continue to `$E5CD` and check all
   twelve bytes and the program end pointer. Enter `RUN`.
4. Repeat from `undump "half.vsf"` with the same disk attached. In the
   monitor run both paths reached `READY.` with `42` at `$05E1–$05E2`.
   The 1,000 screen bytes matched exactly. Use the same keyboard
   schedule in both runs.

| Track, sector | D64 offset | Evidence |
| --- | --- | --- |
| 18, 0 | `$16500` | The block allocation map marks track 17 sector 0 in use. |
| 18, 1 | `$16600` | The directory entry starts at offset 2 with `82 11 00`, then `ANSWER` padded with `$A0`. |
| 17, 0 | `$15000` | `00 0F` ends the chain. The PRG starts with `01 08`, then `0B 08 0A 00 99 20 36 AC 37 00 00 00`. |

The PRG header supplies the load address. In the payload, `$99` is
`PRINT` and `$AC` is multiplication. The blank image SHA-256 is
`95f3991f1541da733ec69b1984b6a383b370c68a47d18c4a13695ef71e57b245`.
The saved image gives
`4d6e609a03ec36c410e7aca8f38fb6c13cb0c30abd02ab6a962ee6bdb32ccb56`.

For the timed run use the [matrix schedule](#follow-the-first-digit-of-42)
for ordinary keys and Return after the numbered line. For `"` hold
left Shift (1,7) with 2 (7,3). Release Return after `SAVE` or `LOAD`
at the corresponding KERNAL entry. For `RUN` release Return after two
visits to `$EA31` and stop at the next `$E5CD`. The load snapshot resumed at
`$F51E` at clock 4,891,134. Both paths reached the input loop at
4,917,486 and again at 5,131,561 after `RUN`.

**Negative control.** Repeat the save with `-attach8ro` on a fresh
copy of the blank image. Check `8:$02D5` for
`26, WRITE PROTECT ON,18,01` and verify the entire disk is unchanged.

Dromaios also returns this error on the protected blank disk. BASIC
still prints `SAVING ANSWER` and returns to `READY.`. All 174,848 bytes
stay unchanged.

### Repeat both SAVE runs

Give the [capture script](../../scripts/capture-commodore-64.ts) the
formatted blank as its last argument. VICE writes only to a copy in
the new capture directory. It compares its save to the supplied
`answer.d64` and checks that the protected copy stays unchanged.

```sh
media=media/commodore-64
capture="$(mktemp -d)/drive"
node dist/scripts/capture-commodore-64.js "$VICE" "$capture" "$media/answer.d64" "$media/blank.d64"
node dist/scripts/replay-commodore-64.js "$VICE/data" "$capture" "$media/answer.d64"
```

The [replay](../../scripts/replay-commodore-64.ts) compares both status
buffers with VICE, checks the four writes and repeats the rest of SAVE
from the middle of the second write. It boots fresh machines with the
exported bytes for the directory and program comparisons above.
Four writes affect three sectors because DOS opens and then closes
the directory entry.

| Write | Track, sector | What changes |
| --- | --- | --- |
| 1 | 18, 1 | DOS stores `02` at image offset `$16602` for the open PRG. |
| 2 | 17, 0 | The program, including its load address, follows the final sector link. |
| 3 | 18, 1 | The entry becomes `82` and records a length of one block. |
| 4 | 18, 0 | The allocation map reserves the program sector. |

### Resume SAVE in the browser

Follow [Save a program in Drive 8](../../src/machines/6510/commodore-64.md#save-a-program-in-drive-8)
with `blank.d64`. At **Writing ANSWER** the C64 is at `$ED5A` after
6,351,027 PAL clocks. The drive is at `$F5C1`. Its checkpoint holds
1,320 recorded bits and the bit counter is at zero. The directory
already contains the open entry. The program sector still has its old
contents until the [write gate closes](../../src/machines/6502/commodore-1541.md#recording-a-sector).

Finish, export, reload the page, restore and finish again. Both paths
returned at 7,645,437 clocks with `00, OK,00,00` and identical complete
checkpoints. The two 174,848-byte exports matched VICE's saved disk
byte for byte. To repeat the reverse comparison, pass the browser export
as the `answer.d64` argument to the capture command above. Both the
laboratory and a fresh VICE session loaded the twelve program bytes and
printed `42`. The two screen captures at the keyboard wait and raster
line 300 matched all 1,000 cells in the respective VICE reference runs.

A D64 preserves logical sectors. Use a track image for tests that depend
on the exact magnetic layout.

## The Hobbit

The [laboratory walkthrough](../../src/machines/6510/commodore-64.md#the-hobbit-in-drive-8)
uses two 35-track images. Identify the edition by the disk contents.
The [archive entry](https://archive.org/details/Hobbit_The_1983_Melbourne_House_Side_A)
uses 1983 in the filenames. The [disk reference card](https://mocagh.org/tolkien/hobbit-alt6-refcard.pdf)
is dated 1985 and describes the two copies of the loader on A and
the pictures on B. The cassette edition is different.

| File | SHA-256 |
| --- | --- |
| `hobbit-a.d64` | `dca04d9cffd940fa38e989411b38376bbc48ee21d931dc76d74a6696f77ebb2c` |
| `hobbit-b.d64` | `ea04c00e79d613ae79cfb3f51928f694b79b40f8cfa372856e27ac74aa5218ab` |
| `blank.d64` | `95f3991f1541da733ec69b1984b6a383b370c68a47d18c4a13695ef71e57b245` |
| `hobbit-save.d64` | `73b8b8763b0b602e7aba0f6a85927abd1cde72433d3fb84172c7efdc401f7188` |

### The picture and the prompt

Use the [same PAL and true-drive settings](#read-a-d64-in-drive-8) as
the BASIC disk experiment, with a larger clock limit. Type `LOAD"*",8,1`.
The small first program loads the next stage at `$0600`. In x64sc the
first picture question reaches `$062A` at 168,821,710 clocks, compared
with 168,762,385 in Dromaios. Use the prompts to align the two runs.

Select pictures, insert B and press Return. In VICE, break at the
keyboard poll (`until $0f06`). Use `km` as in the BASIC experiment.
Leave each switch closed for two polls, then clear it for two. Give
the beam time for a complete frame after drawing stops. Capture with
`screenshot "hall.bmp"` before dismissing the picture. Read the
four-bit indices in display order, unpacking the high nibble first and
reversing the BMP row order. Compare all 384 × 272 indices, including
the border. The [replay tests](../../tests/site/c64-hobbit.test.ts)
hold the reference digests.

| Action | Observation in both machines |
| --- | --- |
| Wait for the hall | All 104,448 indices match. The hall frame starts with SHA-256 `086c152e864a`. |
| Space, then Space at `MORE` | The description gives way to a command prompt. Gandalf hands over a map. |
| `INVENTORY` | The player carries the map. |
| `OPEN CHEST` | The wooden chest opens. |
| `EAST` | The new picture matches the VICE frame with digest prefix `18862c18fd29`. |
| Space | The description identifies a gloomy empty land. Gandalf takes back the map. |

To follow the split, set `trace store $d011` and `trace store $d018`
while the picture is visible. The raster interrupt handler at `$13A6`
alternates the compare line between 0 and `$B9`. On the sampled frame,
`$1410` and `$1415` selected `$3B` and `$F9` on line 1. On line 186,
`$141E` and `$1423` restored `$1B` and `$E7`. The [VIC-II](../../src/components/devices/specifications/mos-6569.md#a-picture-above-the-text)
then interprets the same latched row as character codes until it
fetches the next row.

### Saving on a third disk

The reference card suggests saving on a copy of B. This image already
has a `POS1` file and reports zero blocks free. In VICE, saving in
position 2 on a writable copy failed. Use the [formatted blank](#4-save-answer-and-load-it-on-a-fresh-machine)
in both machines. Exchange disks only when prompted. DOS needs to see
the [write-protect sensor change](../../src/machines/6502/commodore-1541.md#how-does-dos-notice-a-disk-change)
even when the old and new disks have the same permission.

Allow the disk change to complete before confirming. In an uninterrupted
x64sc run, sending Return immediately after attaching the blank and then
selecting position 1 gave `SAVE FAILED`. Letting the keyboard routine at
`$0F06` run for another 80 polls (about 2.4 million C64 clocks) before
Return gave `SAVE O.K.`. In Dromaios the Drive 8 panel shows **Changing
disk…** during the exchange.

The resulting D64 matched
VICE byte for byte. `c1541 hobbit-save.d64 -read pos1 pos1.prg` extracts
an 18-block program. The first two bytes `8B 44` give the load address.
The remaining 4,365 bytes match RAM at `$448B–$5597` after saving and
again immediately after loading. Compare before typing the next command,
which can change this state.

Cold-boot A again in each emulator, reach the hall via B, then use
`LOAD` with the exported disk and select position 1. After `LOAD O.K.`
insert B again. The old description remains on screen until `LOOK`.
The picture, the description after Space and the empty inventory all
matched VICE. The map is now with Gandalf.

Keep all four disks alongside the `C64/` and `DRIVES/` ROM directories
outside Git. To repeat the two cold boots after a build, run

```sh
C64_HOBBIT_MEDIA=media/commodore-64 node --test dist/tests/site/c64-hobbit.test.js
```

The two tests can run independently. The save test compares every byte
of its export by digest. The load test checks that same digest on the
file exported from the laboratory before trying it on a fresh machine.

## 5. Fly from Lave and save a commander

### Two ways to load the same game

Use the [Drive 8 walkthrough](../../src/machines/6510/commodore-64.md#elite-in-drive-8).
The test image is Mark Moxon's [published rebuild][disk] of the
[Firebird GMA86 PAL release][variants]. Keep it read-only as
`media/commodore-64/elite-gma86-pal.d64`. Its 174,848 bytes have SHA-256
`fddb0819ddfb2c678885a2ddddd54b92d5668aa0a5796305643842b06bbb3d1c`.

Identify the loader as well as the game. The GMA1 file has CRC32
`b6adf486`, the [published check][files] for `gma1.unprot.bin`. It loads
GMA3 but skips its execution. This run establishes compatibility with
that rebuild. The protected retail disk remains untested.

These six PRGs supply the boot. The directory also lists BYEBYEJULIE
and a README. The lengths below exclude the two-byte load addresses.
The [replay](../../tests/site/c64-elite.test.ts) checks all six payloads
in RAM against captures from both VICE runs.

| PRG | First track, sector | Load address | Bytes | Stop before execution |
| --- | --- | --- | ---: | --- |
| FIREBIRD | 17, 0 | `$02A7` | 101 | `$02C4` at `LDA #$00` |
| GMA1 | 17, 2 | `$0334` | 1,040 | `$0334` at `JMP $0345` |
| GMA3 | 17, 5 | `$C800` | 292 | `$03B5`, A = 4 asking for GMA4 |
| GMA4 | 17, 6 | `$4000` | 18,016 | `$7596` at `CLD` in the game loader |
| GMA5 | 19, 0 | `$1D00` | 8,661 | `$03B5`, A = 6 asking for GMA6 |
| GMA6 | 20, 8 | `$6A00` | 25,312 | `$1D22` at `CLD` in the low part of the game |

Start x64sc 3.11 twice with the [PAL 1541 settings](#read-a-d64-in-drive-8),
`-attach8ro`, `-limitcycles 200000000` and matching power-on RAM. For
the latter use the following options.

```text
-raminitstartvalue 0 -raminitvalueinvert 0 -raminitpatterninvert 0
-raminitstartrandom 0 -raminitrandomchance 0
```

Why specify RAM? The code at `$7B9D` reads nine bytes under the KERNAL
at `$F925–$F92D`. With VICE's default pattern the stores at `$7BB3` and
`$7BC1` put `C3 9B` in `$04EA–$04EB`. With zeroed RAM both emulators put
`CC 92` there. This accounts for twelve different dots in the compass.

At `READY.` enter `LOAD"*",8,1` with the [keyboard matrix](#follow-the-first-digit-of-42).
The secondary address lets the [first file][first] replace all six BASIC
vectors at `$0300–$030B` with `$02C4`. Its call to `$FFD5` brings in GMA1.
At `$FFE4`, let two keyboard scans pass. The [loader question][fast]
uses a screen at `$0800`. Hold N (`km 4 7 on`) or Y (`km 3 1 on`) until
`$03B5` with A = 3. Use `km clear` and inspect `$0330–$0331`.

- **N** retains `A5 F4`. The next `$FFD5` reaches the KERNAL at
  `$F4A5`. The drive runs DOS and sends file bytes over ordinary IEC.
- **Y** installs `10 05`. The same call reaches `$0510` in RAM. On
  device 8, `break exec 8:$03b2` catches the uploaded program entering
  `JSR $D042`. The drive tests ATN at `$0382` and writes four pairs
  of bits to VIA port `$1800` at `$0396`, `$039C`, `$03A2` and `$03A8`.
  The C64 samples CIA2 `$DD00` at `$04F7`, `$04FD`, `$0503` and `$0509`,
  eight clocks apart. At `$050F`, A gives `00 C8 A9 00 85 FB` on six
  successive visits. The replay restores halfway through the sixth
  byte and compares both complete machines after the last pair.

The old cable ordering gave `$F7` for that sixth byte. The drive saw a
CIA2 change before it finished the previous interval. Compare
[publication of a store](../../src/machines/6510/commodore-64.md#what-changes-with-a-drive-attached)
with VICE's `src/c64/c64cia2.c` and `src/iecbus/iecbus.c`.

| C64 clock since reset | VICE N | Dromaios N | VICE Y | Dromaios Y |
| --- | ---: | ---: | ---: | ---: |
| `$7596` | 54,034,461 | 54,109,559 | 17,985,355 | 18,044,323 |
| `$1D22` | 140,876,601 | 140,962,537 | 37,468,124 | 37,527,095 |

Compare at these [execution points][map]. Key timing and the initial
angle of the simulated disk differ between runs.

### One bitmap and two screen matrices

The [video setup][display] puts the VIC-II in bank `$4000`. At the title
the interrupt writes `$D018` at `$A913` and `$D016` at `$A919`. Break at
`$A91C` to see the pair. The dashboard switch can finish just into line
195, before the first matrix fetch on that line.

| Raster line | `$D018` | `$D016` | Matrix | Bitmap at `$4000` |
| --- | --- | --- | --- | --- |
| 52 | `$81` | `$C0` | `$6000` | Single dots for the ship |
| 194 | `$91` | `$D0` | `$6400` | Two-dot colours for the dashboard |

Both matrices have sprite pointers `A0 A4 A5 A6 A5 A6 A5 A6` at
`$63F8` and `$67F8`. The title writes zero to `$D015` at `$8D5F`.
No sprite rendering is needed for these screens. The [narrow borders](../../src/components/devices/specifications/mos-6569.md#four-colours-in-a-bitmap-cell)
leave 304 dots visible across the bitmap.

After `$1D22`, use `until $8d5f` six times for the title. In VICE press
N to decline loading a commander, then Space (`km 7 4 on`) at the
second prompt. The rotating ship test waits for visit 100 before N,
then six more visits before Space. In both emulators the status page
shows Jameson docked at Lave, 7.0 light years of fuel, 100.0 credits,
Clean and Harmless, with a front pulse laser. Both halves now use
`$81` and `$C0`.

All 104,448 [palette indices](#the-picture-and-the-prompt) matched on
both paths at each of these stops. The browser canvas also matched
the VICE colours at the question, title and docked screen.

| Frame | SHA-256 prefix |
| --- | --- |
| Fast loader question | `332735168761` |
| Loading, at `$03B5` with A = 5 | `0078942da4ac` |
| Title, sixth visit | `8736a97c2868` |
| Docked at Lave | `5a4d08b5fc0a` |

For the moving ship compare the 10,240 bytes at `$4000–$67FF` on visit
100. All four runs give SHA-256 beginning `90be107e2eaa`. That agreement
doesn't guarantee the same scanout. With Y both beams reached the stop at line 108,
cycle 37. The frames at line 300 matched (`b75d2d186dff`). With N the stop
fell on line 121 in VICE and 241 here. At line 300, 41 dots differed
as the ship was being redrawn.

After building, run both loaders and the commander round trip from
the repository root. Keep the four ROMs, the game and the formatted
`blank.d64` in the local media directory.

```sh
C64_ELITE_MEDIA=media/commodore-64 node --test dist/tests/site/c64-elite.test.js
```

### Flight check

The [laboratory walkthrough](../../src/machines/6510/commodore-64.md#flying-from-lave)
holds each key until the indicated machine event. The comparison uses
the fast loader. Branch from visit six at the title, before the longer
ship test above. Hold N for one visit to `$8D5F`, release for five,
hold Space for one and release for sixteen. The status page is steady.

| Switch in x64sc | Hold until | Release and continue to |
| --- | --- | --- |
| Delete, `km 0 0 on` | `$8FA6` | `$8FA9`, paused |
| K, `km 4 5 on` | `$8FAC` | `$8FA9`, joystick flag `$1D0C = FF` |
| Home, `km 6 3 on` | `$8FE9` | `$8D5F`, resumed |
| F1, `km 0 4 on` | `$8FA2` | `$A717`, sight about to turn on |

Use `km clear` to release. Compare the [pause routine][pause] and
[option switch][options] with the code on this disk. At `$A717`
the store to `$D015` enables sprite 0, expanded in both directions
at VIC coordinates (161,101). The two matrices both point to `$6800`.
At canvas (191,90) the sight is yellow, colour 7.

Use `until $8d6a` twice, then save the running machine. The second
[port 2 read][keys] starts on line 239, cycle 22 in both emulators.
The frame hash begins `2e843bbfa178`. The two clocks differ by three
PAL frames, so measure elapsed C64 clocks from this point. Restore
before each row, set `joy 2` to the mask, step the read and stop at
the next four visits to the same instruction. Leave the contacts
closed through the fourth visit.

| Port 2 | Mask | A after LDA | Elapsed clocks at four polls | First frame SHA-256 prefix |
| --- | --- | --- | --- | --- |
| Idle | `$00` | `$7F` | 97,815 · 201,613 · 299,509 · 397,487 | `4794ab5b96e8` |
| Left | `$04` | `$7B` | 100,441 · 207,079 · 307,878 · 408,568 | `73c0a2d1317b` |
| Fire | `$10` | `$6F` | 114,246 · 219,206 · 333,639 · 432,030 | `b9a3e11381e2` |
| Left + Fire | `$14` | `$6B` | 117,310 · 224,387 · 341,249 · 442,523 | `1d7084eadb79` |

All 16 captures agree on the elapsed clock, all 104,448 dots and all
10,240 bytes at `$4000–$67FF`. At the first poll Left changes eight
dots compared with idle. The first difference in scan order is the
star at (73,68). The store at `$2972` puts `$30` at `$4529` where
idle gives `$60`. The star now covers (75,68). Fire changes 344 dots.
At `$ACAA`, `STA ($07),Y` writes `$20` at `$4E4C`. Bit 5 lights
(170,127) white. These coordinates include the border.

For sound, use `trace store d40e d414` and compare the completed
instruction's elapsed clock, PC, address and value. The [test](../../tests/site/c64-elite.test.ts)
hashes those four decimal fields separated by commas with LF after
each write. All 17 writes from the return at `$8FE9` through launch
agree, including `$81` at `$D412` for noise. Idle and Left give no
new writes. Both firing trials match all 78 writes each. At `$A97F`
voice 3 starts a pulse with `$41` after 17,066 clocks for Fire or
17,065 for Left + Fire. The pitch starts at `$1140`. At `$A9E4`
the gate falls to `$40` after 410,204 clocks in both trials.

In Chromium, save **Flight controls** and **Laser pulse** separately.
Reload the page before restoring each. All four **Run one poll** trials
match the same 16 VICE images when repeated four times apiece.
For a live input test, restore **Flight controls**, select **Joystick**
on the screen and run to **Steer left**. Holding Left and Space catches
`$8DC0`. Continuing to **Press fire** catches `$8DCC` even after releasing
both keys, since the game already sampled them together.
Following **Next stop** from either checkpoint to **Release the gate**
gives identical machine and drive snapshots and all 19,154 remaining
48 kHz samples from the pulse gate to release. This is a Dromaios
replay check. The independent SID comparison covers register timing
and values, without assuming identical analogue output.

### Commander check

Use [Save a commander](../../src/machines/6510/commodore-64.md#saving-a-commander)
with a fresh Jameson and the same [blank disk](#4-save-answer-and-load-it-on-a-fresh-machine)
as ANSWER. The game disk stays read-only. Compare the trade, the
individual writes and the reload separately. A return from SAVE alone
can miss a disk exchange that hasn't finished.

In x64sc take the fast loader to the sixth title scan at `$8D5F`. Hold
N to the next scan and release for five scans. Hold Space to the next
scan and release for 16. Use the same key matrix as in the flight check.

| From | Input in VICE | Release and continue |
| --- | --- | --- |
| Docked at Lave | 1 (`km 7 0 on`) | Clear at `$8FA2`, stop at `$8FF6` for the first quantity |
| Buy food | 1 then Return (`km 0 1 on`) | For each key clear at `$8FFB` and return to `$8FF6` |
| Buy textiles | X (`km 2 7 on`) | Clear at `$8FFB`, stop at `$8D5F` for inventory |
| Inventory | @ (`km 5 6 on`) | Clear at `$8FA2`, follow `SVE` at `$8AE7` to `$8FF6` |
| Tape menu | 3 (`km 1 0 on`) | Clear at `$8FFB`, return to `$8FF6` for disk access |

`trace store 04a2 04e8` shows `$7462` writing `$C4` to the low end
of the cash balance, leaving 964 tenths of a credit. Then `$6D92`
writes 1 to `$04B0` and `$6D9B` reduces stock at `$04CE` from 16 to 15.
The picture of the hold is a useful independent check after reloading.

Make a fresh copy of the blank disk as `commander.d64`. In the VICE
monitor, exchange the media and let the menu keep scanning while the
drive senses the change. The step count below is hexadecimal.

```text
detach 8
resset "AttachDevice8d0Readonly" "0"
attach "commander.d64" 8
step 91000
until $8ff6
trace store 8:1c03
trace store 8:1c0c
```

Type 2, V, I, C, Return (matrix positions 7/3, 3/7, 4/1, 2/4, 0/1).
Use the same `$8FFB` release and `$8FF6` wait between keys. After the
final release, follow `KERNALSETUP` at `$8BC0`. SETLFS selects logical
file 1, device 8, secondary address 0. SETNAM takes three bytes from
`$000E`. At `$FFD8`, A points to `$FD`, holding the start address
`$25B3`. X and Y give the exclusive end `$2600`.

The drive CPU changes port A to output at `$F596` and back to input
at `$F5D6`. Between them, stores of `$CE` and `$EE` to `$1C0C` at
`$F5A0` and `$F5D1` switch the write gate. These are **drive clocks**
from the cold VICE run. Different keyboard or swap timing can shift
them. The laboratory stops identify a recording by track, sector and
progress within the field.

| Track/sector | Gate opens | Gate closes | Result once recorded |
| --- | ---: | ---: | --- |
| 18/1 | 47,936,977 | 47,946,262 | Directory type `$02` at `$16602`, name VIC, first sector 17/0 |
| 17/0 | 48,654,365 | 48,662,984 | Final sector at `$15000` starts `00 50 B3 25`, then 77 bytes |
| 18/1 | 49,336,983 | 49,346,265 | Type `$82` closes the PRG, length one sector |
| 18/0 | 49,726,591 | 49,735,873 | `$16544–$16545` change from `15 FF` to `14 FE` as sector 0 is allocated |

Dromaios ran the same four stores in the same order for each of the
four recordings. With queued keys the gate stayed open for 9,282,
8,616, 9,282 and 9,285 drive clocks. The VICE intervals above differ by
at most three clocks in this comparison. The input and disk rotation
phases were independent, so this check compares sectors and data
without requiring equal absolute timestamps.

At **Write VIC** in Chromium, a checkpoint held 1,321 bits from the
second write. The directory was open and the data sector still matched
the blank. Finish, export and reload the page. Restore the checkpoint
and advance through the remaining four stops. Both runs ended with the
same computer and drive state. At `$8B86` carry was clear and drive
RAM at `$02D5` read `00, OK,00,00`. Both 174,848-byte exports matched
the VICE disk after `detach 8`, SHA-256
`2225c403d4e3efc20e03667d788c89d89bdbff09ab952888d3c64b3bd4b88f62`.

#### Interrupt a commander save

Follow [Interrupt the save](../../src/machines/6510/commodore-64.md#interrupt-the-save)
from **Call SAVE**. For the independent captures repeat the PAL save
in x64sc 3.11 with true drive emulation, a fresh copy of the formatted
blank and `break exec 8:$f5d4` after `until $ffd8`. This catches the
instruction following the gate release at `8:$F5D1`. Continue one,
two, three or four times and `detach 8` to flush that image. All
174,848 bytes of each capture matched its historical export in Chromium.
The [media test](../../tests/site/c64-interrupted.ts) pins the full
SHA-256 digests. The prefixes below distinguish the four images.

| Write | D64 SHA-256 | Cold LOAD at `$8C19` | Change made by VALIDATE | Cold LOAD after VALIDATE |
| --- | --- | --- | --- | --- |
| Open 18/1 | `df450088892e` | 60, WRITE FILE OPEN | `$16602` from `02` to `00` | 62, FILE NOT FOUND |
| Data 17/0 | `1c6b471beff0` | 60, WRITE FILE OPEN | Same single byte | 62, FILE NOT FOUND |
| Close 18/1 | `40554ca81a75` | VIC | `$16544–$16545` from `15 FF` to `14 FE` | VIC |
| BAM 18/0 | `2225c403d4e3` | VIC | No bytes changed | VIC |

Boot Elite from the game disk separately for each check in both
emulators, swap at the disk prompt and request VIC. Check carry and A
at `$8C19` and the drive message at `8:$02D5`. Both errors return
carry set with A = 4. On success the load ends at `$CF4D` with carry
clear. All eight pairs of 77-byte load buffers and 84-byte live records
agreed, including the unchanged Jameson on failure. On success the
live commander has 96.4 credits and one tonne of food at `$04B0`.

For the repair run, cold-start BASIC with a writable copy and send
`OPEN15,8,15,"V":CLOSE15`. All four outputs matched VICE. The first
two rewrite 18/1 and then 18/0. The type byte disappears even when
the data is intact. The last two rewrite only 18/0. **Every sector**
catches the unchanged map on disk 4. **Changed sectors** skips it.

On separate copies of disk 3, save `10PRINT6*7` as `NEXT` before
or after validation. The first order leaves VIC and NEXT sharing
17/0. The drive reports `00, OK,00,00` on a subsequent validation
and leaves that image byte-for-byte unchanged. In the opposite order
NEXT starts at 17/1 and VIC survives. Both emulators agree on all
three images. A successful load of VIC alone cannot establish that
the next save is safe.

**Checkpoint comparison.** From a laboratory checkpoint 1,320 bits
into 17/0 the next three stops reproduced drive clocks 48,567,502,
49,250,787 and 49,640,399 and the same three exports. Reloading the
page and restoring the checkpoint also worked. The history starts
afresh with the first directory entry already on disk.

In VICE, `dump` and immediately `undump` at the first `8:$F5D4`,
with the same disk attached. Run to `c:$8B86`. Three more writes,
clear carry, `00, OK` and image 4 agree with Dromaios. Reattaching
image 1 in a new process at this point changed the result. DOS
started another entry for VIC at 17/1. Keep the drive attached for
this control.

Now interrupt **inside** the second write. After the first directory
write, `break exec 8:$f5c4 if 8:Y == $5a` catches the data loop with
A = `$69`. The VICE result depends on the backing disk.

- Continuing after `dump` produced all the bytes of image 4 plus an
  all-good 683-byte error table. Immediately restoring on the same
  disk instead produced `21, READ ERROR` on track 17. Repeating on a
  raw G64 also left VIC open after restore. The uninterrupted G64
  closed VIC and reported `00, OK`.
- In a new process attach a writable copy of image 1, `undump` and
  run to `c:$8B86`. Carry cleared and the disk matched image 4. The
  drive job queue showed 17/0 twice, then 18/1 and 18/0. Drive RAM
  held `63, FILE EXISTS`. Dromaios recorded 17/0 once and finished
  with `00, OK`. The final image agrees, but the retry and drive status
  differ.

The laboratory models complete sectors in a 174,848-byte D64.
Its checkpoint retains the in-flight bits separately.

#### Reload the export

[Boot the game again](../../src/machines/6510/commodore-64.md#loading-a-commander-after-power-on)
on fresh machines. In x64sc answer Y at the title, select disk with
3 and attach the browser export read-only. Wait as above. Use 1 in
place of 2 and enter VIC. `LOD` at `$8C0D` calls the KERNAL with
X = 0, Y = `$CF`. At `$8C19` it returns with carry clear and X/Y
pointing to `$CF4D`. The two load-address bytes in the file have
already been consumed. All 77 payload bytes match the original save.

| Field | D64 offset | KERNAL buffer | Saved block | Live commander |
| --- | --- | --- | --- | --- |
| Cash `00 00 03 C4` | `$1500D` | `$CF09` | `$25BC` | `$04A2` |
| Food `01` | `$1501B` | `$CF17` | `$25CA` | `$04B0` |
| Last byte `05` | `$15050` | `$CF4C` | `$25FF` | Outside the live copy |

`$8C4D` copies the buffer backwards. `DFAULT` at `$88F5` copies the
eight-byte name area and the first 76 payload bytes to `$0491–$04E4`.
The name comes from the filename. The entire 84-byte live record
matched VICE. Press Space, then 9 (`km 4 0 on`) for inventory.
Both 384 × 272 images match VICE at every dot, including the tonne
of food, 96.4 credits, 7.0 light years of fuel and the forward pulse
laser. VIC is docked at Lave, Clean and Harmless.

Record each input relative to a named execution stop and compare at the
same subsequent event. Keep drive clocks separate from C64 clocks.
If runs diverge, locate the first different bank, register access, bus
delay or interrupt before comparing screenshots. Checkpoints should
preserve the current partial frame, pending interrupts, keys, audio
phase and both sides of any transfer. A successful cold boot must also
work without a checkpoint.

[vice]: https://vice-emu.sourceforge.io/
[guide]: https://www.commodore.ca/commodore-manuals/commodore-64-programmers-reference-guide/
[drive]: https://www.zimmers.net/anonftp/pub/cbm/schematics/drives/new/1541/service/index.html
[disk]: https://github.com/markmoxon/elite-source-code-commodore-64/blob/99b5ec798741dfbb18df84e4a5877471ca25a0ec/5-compiled-game-disks/elite-commodore-64-gma86-pal.d64
[variants]: https://elite.bbcelite.com/c64/releases.html
[files]: https://github.com/markmoxon/elite-source-code-commodore-64#building-the-firebird-gma86-pal-variant
[map]: https://elite.bbcelite.com/c64/articles/map_of_the_source_code.html
[first]: https://elite.bbcelite.com/c64/all/loader1.html
[fast]: https://elite.bbcelite.com/c64/disk_loader_2/subroutine/offerfastloader.html
[display]: https://elite.bbcelite.com/c64/game_loader/subroutine/elite_loader_part_4_of_7.html
[keys]: https://elite.bbcelite.com/c64/main/subroutine/rdkey.html
[pause]: https://elite.bbcelite.com/c64/main/subroutine/dk4.html
[options]: https://elite.bbcelite.com/c64/main/subroutine/dks3.html
