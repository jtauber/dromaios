# Sinclair ZX Spectrum 48K reference audit and acceptance specification

The first milestone is a PAL 48K Spectrum that boots its own ROM, accepts
the five keystrokes for `PRINT 6*7` and displays **42**. The second is a
stored program that survives a trip through the cassette sockets.

**Native result.** The [executable Spectrum chapter](../../src/machines/z80/spectrum-48k.md)
now runs Sinclair BASIC headlessly and in the browser on its own clock.
At the reference stop, all 48 KiB of RAM match [SkoolKit][skoolkit] with
nominal timing, [RAM waits alone](#ram-contention) and
[RAM and I/O waits together](#port-contention). The
[cassette round trip](#4-save-export-and-load-through-the-cassette-sockets)
also reproduces the independent recording byte for byte. In the laboratory,
[The Hobbit](#5-save-and-restore-the-hobbit) loads from tape and restores
a saved adventure after a cold boot. [Jet Set Willy](#6-replay-a-jump-in-jet-set-willy)
exercises simultaneous keys, room changes and music. [Elite](#7-launch-from-lave-in-elite)
loads a mixture of standard and turbo blocks, resumes in the middle
of a laser shot and [saves a commander to tape](#commander-check).
All three games exercise [partial frames and checkpoint
recovery](#checking-the-picture-and-the-cost-of-inspection).
[Daley Thompson’s Decathlon](#8-run-the-100-metres) exercises the same
race through the keyboard matrix and an optional joystick. The earlier
audit below used a reference interrupt schedule to check the CPU in isolation.

## Selected hardware and references

Use the UK 48K rubber-key machine with Issue 3 keyboard and EAR behaviour,
a 3.5 MHz Z80A, 16 KiB ROM and 48 KiB RAM. The uncommitted logic array
(ULA) shares the lower 16 KiB of RAM with the CPU. It reads the display,
scans the keyboard under CPU control, drives the border and speaker and
connects the cassette sockets. The only expansion is an optional
[Kempston joystick](../../src/components/devices/specifications/kempston.md)
on low port byte `$1F`. Leave it detached by default. Keep 128K paging
and AY sound outside this configuration.

- Use Sinclair’s [service manual][service], sections 1.3–1.8, for the
  board and [BASIC manual][memory] for the programmer’s memory map.
  The [48K technical reference][hardware] gives the port aliases, Issue 3
  readback, frame timing and contention patterns.
- With no Spectrum project among the [existing references](../../README.md#existing-work),
  use [SkoolKit 10.0][skoolkit] as an independent execution reference.
  Its Python `Simulator` counts nominal Z80 clocks. `CMIOSimulator` also
  delays memory and I/O accesses for ULA contention. Comparing both shows
  how those delays change the point at which the CPU accepts an interrupt.
- Use the [ROM disassembly][rom] to locate routines. Check the addresses
  against the running ROM. SkoolKit’s [tape converter][commands] can
  preconfigure RAM and fast-load blocks. Its default path would bypass
  the two operations we want to observe, reset and sampling EAR.

The audit used the 16,384-byte `skoolkit/resources/48.rom` from that
release. Its SHA-256 is
`d55daa439b673b0e3f5897f99ac37ecb45f974d1862b4dadb85dec34af99cb42`.
Keep it locally as `media/spectrum/48.rom`. The chapter
declares it as an [external image](../../src/machines/rom-image.ts).
Reject truncation and a single changed byte before power-on. Keep the
ROM out of Git, the published site and saved machine state.

## What ran in the audit

### The first screen needs no keyboard

Connect [ROM and RAM](memory-map.md#byte-buses) directly to `CpuZ80`
through `MemoryMap` and `ByteMemoryBus`. Start with zero RAM and the
[all-zero register state](../../src/machines/z80/example.machine), then
reset. Leave interrupts disconnected for this control run.

| Boundary | Observation |
| --- | --- |
| Reset | PC is `$0000`. The first four instructions are `DI`, `XOR A`, `LD DE,$FFFF` and `JP $11CB`. |
| Instruction 7 at `$11CE` | `OUT ($FE),A` writes `$07` to **`$07FE`**. This selects a white border. |
| Instruction 18 at `$11DC` | The RAM test starts by storing `$02` at `$FFFF`. |
| After 654,765 instructions | PC first reaches `$15D4`. The copyright line occupies character row 23. [RAMTOP and P RAMT][variables] at `$5CB2–$5CB5` read `57 FF FF FF`. |
| After 800,000 instructions | Interrupt mode 1 is enabled. There has been one port write and **no port reads**. |

This is a useful negative control. A correct-looking screen can sit forever
without reading a key. The [ROM interrupt routine][interrupt] increments
`FRAMES` at `$5C78` and calls the keyboard scanner.

### From a key switch to 42

For each SkoolKit simulator, start again with all registers, interrupt mode,
RAM and elapsed clocks zero. Override its usual SP, I and IY defaults.
Run one instruction or block iteration at a time with loop acceleration
off. After each step offer INT when elapsed T-states modulo 69,888 is
less than 32. Count accepted interrupts from 1. At entry to `$0038` change
the held keys according to the table, releasing all switches between groups.
The [keyboard circuit](../../src/machines/z80/spectrum-48k.md#reading-the-keyboard)
describes the port values used in both simulations.

| IRQs with key down | Key or chord | Read at `$0296` | Meaning |
| --- | --- | --- | --- |
| 20–22 | P | `$DFFE → $BE` | Insert the PRINT token |
| 27–29 | 6 | `$EFFE → $AF` | First operand |
| 34–36 | Symbol Shift + B | `$7FFE → $AD` | Multiply |
| 41–43 | 7 | `$EFFE → $B7` | Second operand |
| 48–50 | Enter | `$BFFE → $BE` | Execute the line |

Replay each schedule on Dromaios by offering [IRQ](../../src/components/cpus/specifications/z80.md#external-interrupt-delivery)
with acknowledge byte `$FF` after the corresponding number of instructions.
Count HALT once and exclude repeated idle cycles and interrupt entry from
the instruction count. Each run used its own memory and port callbacks.
No reference RAM, register values or instruction results went into Dromaios.

| Reference schedule | Instructions before first IRQ | Instruction at first visit to `$15D4` | Instructions before IRQ 65 |
| --- | ---: | ---: | ---: |
| Nominal | 641,030 | 655,069 | 1,092,562 |
| With contention | 640,776 | 655,170 | 1,072,733 |

Both replays matched **every instruction address, 513 port reads and
11 port writes**. The ROM produced five key clicks with pairs of writes at
`$03E1` (`$1F` then `$0F`). For each comparison below, stop on entry to
`$0038` before `PUSH AF`. Hash the 6,912 consecutive bytes `$4000–$5AFF`
in address order. Both schedules and both CPUs gave these SHA-256 values.

| IRQ | Visible result | SHA-256 |
| ---: | --- | --- |
| 20 | Sinclair copyright line, also seen in the control run | `c2c7ee9cb8d9d65b84c1e3aa806d4d53a9f64f7054608051665361f6d61abc18` |
| 26 | PRINT and the L cursor | `dda3c7cedd7348e8ae9b9087d2c5fc99768c8913a0175da1e8fdedb812e02701` |
| 65 | 42 at top left and `0 OK, 0:1` below | `00d98b1173d10f2b5ff4d09b2b5f5677e87d376159a4cce5536370474520a111` |

At IRQ 65 all 49,152 RAM bytes matched in both replays. In the contended
schedule, the previous interrupt’s `PUSH AF` left `$5C` at `$FF44`,
including [F bit 3](../../src/components/cpus/specifications/z80.md#the-two-other-bits-in-f).
The refresh register still differed. At `$1303` the contended reference
spent 9,765 extra four-clock cycles in HALT. Advancing the low seven bits
of Dromaios’s final R (`$5F`) that many times gives the reference `$04`.
These counts describe the original probe. The [clocked run](#2-run-basic-on-the-machines-own-clock)
includes the refresh periods spent waiting.

### A tape made by the ROM

In a separate cold boot of SkoolKit’s `CMIOSimulator`, enter
`10 PRINT 6*7`, then `SAVE "a"`. Press A at the tape prompt. Capture
bit 3 transitions on even-port writes. At `$04C2` the ROM sends a 17-byte
header from `$5CE7`, then 21 bytes from `$5CCB`. Decode the pulse pairs at
`$051C` most significant bit first. For each block prepend the little-endian
count including flag and checksum, as specified by the [TAP format][tap].

The resulting `media/spectrum/answer.tap` is 46 bytes. The two rows below
are the complete file, so a test can reconstruct it without the original
recording. Each block XORs to zero after excluding its two length bytes.

```text
13 00  00 00 61 20 20 20 20 20 20 20 20 20 15 00 80 80 15 00 41
17 00  FF 00 0A 11 00 F5 36 0E 00 00 06 00 00 2A 37 0E 00 00 07 00 00 0D 36
```

On a fresh reference boot, `LOAD ""` reached `$0556` twice. Present the
[standard pulses][tape] on EAR, starting 350,000 T-states after the first
entry and leaving 3,500,000 T-states between blocks. The ROM restored
all 21 program bytes at `$5CCB`. `RUN` printed **42** and `0 OK, 10:1`.
Changing only the last byte from `$36` to `$37` gave `R Tape loading error`.
The data had already arrived in RAM when the check failed.

## Native acceptance in implementation order

### 1. Boot the ROM and inspect the first screen

The [machine and ULA](../../src/machines/z80/spectrum-48k.md) now pass
the interrupt-free control run. To include the original ROM in the
[Spectrum tests](../../tests/machines/z80/spectrum-48k.test.ts), run
`SPECTRUM_ROM=media/spectrum/48.rom npm test -- z80`. Without the local
image the wiring, reset, keyboard matrix and [display](../../src/machines/z80/spectrum/display.ts)
checks still run.

With interrupts disconnected in both machines, SkoolKit’s `Simulator`
and Dromaios followed the same 654,765 instruction addresses from reset
to the first visit to `$15D4`. All 48 KiB of RAM agreed at that point.

The 6,912 display bytes also matched both SkoolKit captures at IRQ 20.
Decode each capture with SkoolKit 10.0's
`scr_udgs(snapshot, 0, 0, 32, 24)`. Walk the eight scan lines in each
character row, expanding the 32 bytes on each line from bit 7 to bit 0.
Every attribute is `$38`. Write one byte per dot, 0 for ink and 7 for
paper. The 49,152-byte picture has **307 black dots** and SHA-256
`bca0c2ddb0f3a6f1f6b0a76660d06ce8f67e8e85622a6d211e217e4870aa90df`.
All dots matched. The test also checks the bottom line independently
against the ROM glyphs for `© 1982 Sinclair Research Ltd` and four spaces.

The [port bindings](language.md#ports-and-reset) decode all even addresses
and carry A8–A15 through to the input. The tests exercise every port,
the ROM/RAM boundary, `$FFFF`, reset, checkpoint restoration, scan line
interleave and [colour attributes][colour]. FLASH follows the board clock.

### 2. Run BASIC on the machine’s own clock

The [Z80 chapter](../../src/components/cpus/specifications/z80.md#instruction-clocks)
supplies nominal T-states. The [CPU tests](../../tests/components/cpus/z80/timing.test.ts)
cover all 698 documented forms and 92 index-byte operations, both paths through
conditional instructions, block iterations, interrupt entry and HALT refresh.
At each boundary
[`stepSpectrum`](../../src/machines/z80/spectrum/runtime.ts) samples the
[ULA pulse](../../src/machines/z80/spectrum-48k.md#when-the-keyboard-gets-read).
The [board tests](../../tests/machines/z80/spectrum-clock.test.ts) check
the edges of the pulse, EI inhibition, a missed interrupt, waking from
HALT and restoring a checkpoint across a frame boundary.

Cold-boot with the original ROM using the test command above. Change only
the [held switches](../../src/machines/z80/spectrum/keyboard.ts) at the
[five keypresses](#from-a-key-switch-to-42). The ROM's `IN A,(C)` at
`$0296` scans all eight half-rows in order. Record the following counts
on arrival at `$0038`, including the 13 T-states for entry. The instruction
count excludes interrupt entries and idle refresh periods.

| Accepted IRQ | Instructions | T-states since reset | Observation |
| ---: | ---: | ---: | --- |
| 1 | 641,030 | 5,730,833 | First interrupt accepted |
| 20 | 771,607 | 7,058,703 | Copyright line, ready to press P |
| 26 | 814,644 | 7,478,030 | PRINT and the L cursor |
| 65 | 1,092,562 | 10,203,667 | 42 and `0 OK, 0:1` |

The native run matched SkoolKit’s `Simulator` at every instruction address,
including the clock cost of each instruction and all 11,522 idle refresh
periods. All 513 port reads, 11 writes and 65 interrupt entries agreed.
At IRQ 65, R was `$12` and the ROM had incremented `FRAMES` 64 times. The
test checks all RAM by SHA-256, compares both lines with the ROM glyphs and
checks the [dot at (4,1)](../../src/machines/z80/spectrum-48k.md#getting-42-onto-the-screen).

Restore the checkpoint at IRQ 20 before pressing P. Replaying all five
keystrokes reproduced the entire machine snapshot at IRQ 65. Leaving every
switch open through IRQ 65 kept the copyright screen unchanged.

#### RAM contention

The [ULA timing rules](../../src/machines/z80/spectrum-48k.md#when-the-ula-needs-ram-first)
select the 48K machine whose first delay falls at frame T-state 14,335.
The [board](../../src/machines/z80/spectrum/contention.ts) places the
Z80's recorded transfers and internal address holds in time. Each wait
changes the start of the next cycle. An internal hold does not add a
memory access to the debugger.

To isolate memory, run SkoolKit 10.0's `CMIOSimulator` with
`sim.io_contention = lambda port: ((0, 4),)`. This leaves all four port
clocks in place with no wait, including in block instructions. Keep
SkoolKit's memory contention and interrupt timing intact.

The [cycle tests](../../tests/machines/z80/spectrum-contention.test.ts)
check the delay for a lower-bank fetch at all 69,888 frame positions and
individual delays within instructions. A separate comparison exercised
all 790 supported forms at the eight starting positions from 14,335 to
14,342 with four sets of registers and addresses. All 25,280 steps
matched, including 27,816 waits. The cases put the program counter in
shared RAM, at its last byte, and in the upper bank, with both taken
and untaken paths.

Cold-boot both machines with the same five key chords as above. Use
`stepSpectrum(machine, "ram")` to enable RAM contention. Dromaios schedules
INT from its own clock. Each column below is an observation at entry to
`$0038`.

| Accepted IRQ | Instructions | T-states since reset | Observation |
| ---: | ---: | ---: | --- |
| 1 | 640,776 | 5,800,724 | First interrupt accepted |
| 20 | 762,613 | 7,128,603 | Copyright line |
| 26 | 804,152 | 7,547,920 | PRINT and the L cursor |
| 65 | 1,072,733 | 10,273,560 | 42 and `0 OK, 0:1` |

Across 41,249 delayed steps the ULA imposed **70,387 waits** totalling
269,171 T-states. Each wait matched by step, address, frame position
and length. The [ROM test](../../tests/machines/z80/spectrum-48k.test.ts)
checks the SHA-256 of that sequence. For each nonzero delay append the
zero-based step number (four bytes), address (two), frame T-state before
the delay (two) and delay (one), all little-endian. Count HALT refresh
periods as steps and omit interrupt entries.

All instruction addresses and costs, 9,765 HALT refresh periods, 65
interrupt entries, 513 reads and 11 writes on the ports agreed. At IRQ
65, R was `$04` and the full 48 KiB of RAM matched.

#### Port contention

Use `stepSpectrum(machine, "ram+io")` and an unmodified SkoolKit 10.0
`CMIOSimulator`. Observe its calls to `io_contention_48k` and
`contend_48k` with Python's profiler. Keep the actual port address for
the trace. SkoolKit uses `$4000` internally to request a contention
check even for ports such as `$1FFE`. For each group of clocks, ask
`contend_48k` for the delay at the current time, then advance by that
delay and the length of the group. Check the sum against the delay
SkoolKit applied to the instruction.

The [four port patterns](../../src/machines/z80/spectrum-48k.md#when-a-port-has-to-wait)
are represented by `$1FFE`, `$7FFE`, `$FFFD` and `$40FF`. For each port,
the cycle tests check all 69,888 starting positions. Hash four bytes per
position, one delay before each port clock, including zeroes. Repeating
the 25,280 instruction cases above with I/O contention enabled matched
all 28,176 waits, including the port clock within each transfer.

With the same five chords scheduled by IRQ, the ROM reaches the four
stops in the RAM-only table at exactly the same times. The individual
waits show the difference. At `$1F56`, clock 1 of `IN A,($FE)` on port
`$7FFE` waits one T-state at frame position 30,532. The next RAM wait,
at `$5C44`, starts at 30,580 instead of 30,579 and takes one clock
instead of two. Both runs spend 269,171 T-states waiting.

All **70,388 waits** across 41,250 delayed steps matched. The ROM test
uses the same trace format as the RAM check. All instruction addresses,
clock costs, interrupts, port transfers and the final 48 KiB of RAM
agreed.

#### Floating bus reads

Follow [the IN loop](../../src/machines/z80/spectrum-48k.md#catching-a-fetch-from-basic)
from a fresh copyright stop. The [bus tests](../../tests/machines/z80/spectrum-floating-bus.test.ts)
check the driven address at each of the 69,888 frame positions. Build
the reference table in bitmap address order. For each of the 6,144
bytes, recover its scan line and column. The [Fuse 48K schedule][floating]
places each pair at 14,338 plus 224 times the line and eight times the
pair number. Place the odd column two clocks after its even partner,
and each attribute one clock after its bitmap byte. Leave zero at idle
positions. An actual fetch of `$FF` still has a source address.

SkoolKit supplies the CPU and wait times. The independent port tracer
supplies the floating byte from that table. On each `IN A,(C)` at
`$34A8`, both ROM fetches and port `$00FF` are uncontended, so sample
at the instruction's start plus 11 clocks. Compare all twenty reads
and all 48 KiB of RAM on return to `$15D4`.

| Timing | Visit | Sample T-state | Source | A | BASIC prints |
| --- | ---: | ---: | --- | --- | ---: |
| Nominal | 1 | 3,070 | Idle | `$FF` | 255 |
| Nominal | 4 | 21,789 | Attribute `$588F` | `$38` | 56 |
| Nominal | 7 | 39,725 | Attribute `$59D3` | `$38` | 56 |
| Nominal | 11 | 40,858 | Bitmap `$4ED6` | `$00` | 0 |
| RAM + I/O | 3 | 54,557 | Attribute `$5ADF` | `$38` | 56 |

Also check `$40FF` with RAM and I/O waits enabled. Start the port
cycle at 14,334. Clocks 2 and 4 each wait six T-states. The sample
at 14,349 catches `$5803`. Starting one clock later moves the waits
to clocks 1 and 3 and the sample to an idle clock at 14,350.

#### Border timing

Use the [border timing](../../src/machines/z80/spectrum-48k.md#painting-the-border)
to place the output at the end of its port cycle. The
[raster tests](../../tests/machines/z80/spectrum-border.test.ts) run
`OUT ($FE),A` with A = 2 above the picture. End the instruction at
14,115, 14,116, 14,117 or 14,118 T-states. Each must turn dots 32–39
red on row 23 of the 320 × 240 crop. One clock earlier selects dots
24–31 and one clock later selects dots 40–47. Also check the right
border with a delayed fetch and the output before an `OTIR` repeat.

#### Active picture

The [picture tests](../../tests/machines/z80/spectrum-picture.test.ts)
place a store on either side of the attribute fetch at 14,339. A write
completing at 14,339 affects the first line. At 14,340 it first affects
the second. Check separate writes in a word store, block input and copy,
interrupt stack writes, contention and FLASH. Between a bitmap and its
attribute, a checkpoint can hold three distinct values for one address
in the displayed picture, the pending fetch and RAM.

Run [POKE 22956,104](../../src/machines/z80/spectrum-48k.md#two-colours-in-one-cell)
from the first nominal copyright stop. For the independent reference,
run SkoolKit with the same taps, allowing four frames between the two
2s. Sample RAM using the floating bus table above for frames 146 and
147. Replace eight dots after each attribute fetch and retain the other
groups from the preceding sweep. The [laboratory tests](../../tests/site/spectrum-debugger.test.ts)
compare all 49,152 palette indices at three CPU boundaries.

| Stop | Total T-states | Bright cyan rows at x = 96–103 |
| --- | ---: | --- |
| `$1E83` stores `$68` at `$59AC` | 10,311,908 | None |
| Pixel (96,108) changes | 10,312,123 | 108 |
| Pixel (96,111) changes | 10,312,788 | 108–111 |

Save after the first cyan row, reload the page and restore. The same
pixel stop must reproduce the four white and four cyan rows. In
Chromium, the full picture matched the reference before and after
restore. The next sweep replaces the white rows too.

### 3. Use the laboratory

For the [RAM wait experiment](../../src/machines/z80/spectrum-48k.md#catching-the-first-ram-wait),
choose **RAM** in **ULA** before starting. The first **Next wait**
stops after the write to `$7E4A` at 1,062,672 T-states. Save a checkpoint.
The second stops after `DEC (HL)` at 1,573,025. Reloading the page and
restoring the checkpoint must reproduce both waits in that instruction
and the final clock.

For the [port experiment](../../src/machines/z80/spectrum-48k.md#catching-a-port-wait),
start afresh with **RAM + I/O**. Save the first copyright stop at
6,050,448 T-states. The lab queues taps from this point, earlier than
the IRQ 20 schedule above. Choose **Queue PRINT 6*7** and use
**Next I/O wait** twice.

| Instruction | Port | Port clock | Frame T-state | Wait | End of instruction |
| --- | --- | ---: | ---: | ---: | ---: |
| `$03E1 OUT ($FE),A` | `$1FFE` | 2 | 17,576 | 5 | 6,097,840 |
| `$1F56 IN A,($FE)` | `$7FFE` | 1 | 30,556 | 1 | 7,858,017 |

Chromium reproduced both stops after a reload and restore. All 49,152
dots match once the beam finishes the report line. The same queued taps
in SkoolKit matched all 47,402 waits and the final RAM at 7,935,133
T-states. Use **Nominal** for the following examples unless specified.

Open the [laboratory](../../src/machines/z80/spectrum-48k.md#using-the-laboratory)
and verify the original ROM. In Chromium, Normal execution reached the
copyright screen. Save a checkpoint there. Type P, 6, *, 7 and Enter with
the screen focused. Save the result, reload the page and restore the first
checkpoint. Switch to Unlimited and replay with the on-screen keys, using
Symbol Shift then B. Both paths drew **42** and `0 OK, 0:1`. All 49,152
active dots matched the nominal reference. The SHA-256 of the palette
indices in scan order was
`97831c8a351160b4ff55bd52cde8e9cbf88fc9f2217846e3d6707849aea83bc4`.

The [session tests](../../tests/site/spectrum-laboratory.test.ts) also
restore during the multiplication chord. Check that the entire final
machine and input queue match uninterrupted execution. The
[disassembly checks](../../tests/site/z80-disassembly.test.ts) compare all
790 instruction lengths with CPU fetches. In Memory, select `$0296` and
switch Disassembly to MEM to see `IN A,(C)`.

The [PRINT walkthrough](../../src/machines/z80/spectrum-48k.md#following-print-from-the-keyboard-to-the-screen)
starts at the first visit to `$15D4`. In Chromium, save here and use
**Next interrupt**. At frame 85 the CPU accepted INT two T-states into
the pulse at `$15F8`. Entry took 13 T-states and left PC at `$0038`.
Restore and queue the five taps. Check that the selected row at `$0296`
contains P and the input is `$BE`. Follow all 16 stops through the edit
line and calculator. At the final stop, 42 is visible and the report
is in RAM. Continue through the bottom of the picture before comparing
the display with the hash above.

Restore again and watch writes to `$4100` and `$5800`. At 7,706,984
T-states the bitmap changes in RAM. At 7,707,625 the unchanged attribute
also triggers a watch. The beam replaces the white dot (4,1) with black
on the following sweep. The [debugger tests](../../tests/site/spectrum-debugger.test.ts)
compare the entire snapshot at that pixel stop (7,772,152 T-states) with
an uninterrupted replay from the copyright stop. Reload the page
with a watch on LAST_K, restore, and verify that the editor reads `$F5`.
From a second checkpoint with Symbol Shift and B held, the named product
stop and the seventh write to `$5CE0` both paused at 7,680,041 T-states.
Run the ROM checks with `SPECTRUM_ROM=media/spectrum/48.rom npm test`.

**Speaker playback.** From that same copyright checkpoint, queue
[`BEEP 1,0`](../../src/machines/z80/spectrum-48k.md#hearing-the-speaker).
Check the [BASIC manual](https://worldofspectrum.org/ZXBasicManual/zxmanchap19.html)
for the duration and pitch arguments. With nominal timing, SkoolKit and
Dromaios agreed on all 534 transitions. The first ten were keyboard clicks.
The first rising edge of the note came at 8,150,836 T-states. Each of the
next 523 edges followed 6,686 T-states later.

In Chromium, capture the 48 kHz mono samples submitted to Web Audio before
gain, filtering and host resampling. From the tone entry to the ROM return
there were 47,959 samples. At **Halfway through BEEP** save a checkpoint.
After a page reload and restore, all 23,933 remaining samples matched the
uninterrupted suffix byte for byte, including the first partially filled
sample. With Sound off or Unlimited selected the same return occurred at
11,647,671 T-states without scheduling audio. The [replay test](../../tests/site/spectrum-debugger.test.ts)
also compares every remaining edge and the entire saved state.

Restore the **RAM + I/O** copyright stop and queue the same BEEP command.
All 51,730 waits and all 534 speaker transitions, including the five
key clicks, matched SkoolKit. The note starts at 8,298,017 T-states.
**Next I/O wait** catches its eighth transition at `$03E1` after a
five-clock wait on `$0FFE`. Of the 524 writes in the note, 163 wait
on port clock 2, adding 429 T-states in total. The replay test hashes
the 524 transition times as little-endian 32-bit clocks since power-on.
Both the browser and SkoolKit returned to `$1B76` at 11,795,481 T-states.

### 4. Save, export and load through the cassette sockets

Follow [Saving a program](../../src/machines/z80/spectrum-48k.md#saving-a-program)
in Chromium, beginning at the copyright stop. The [recorder](../../src/machines/z80/spectrum/cassette.ts)
measures transitions on MIC. At `$0511`, 28,595,308 T-states after power-on,
the recorder has eight bytes of the header block. The first pulse of a
zero has finished and 19 clocks of its partner have elapsed. Save a
checkpoint, finish recording, stop and export. Reload the page, restore
and finish again. Both 46-byte downloads matched the [reference TAP](#a-tape-made-by-the-rom).

Eject the tape, power on afresh and mount the download. Follow
[Loading the recording](../../src/machines/z80/spectrum-48k.md#loading-the-recording).
Start Play on entry to `$0556`. At the `$05AE` store of `$61` to `$5CE3`,
the player is 235 clocks into pulse 8,114 of the first block. Save here.
On the next call to `$0556`, IX is `$5CCB` and DE is 21. Check all 21 bytes
there against file offsets 24–44. Run line 10 and check the rendered **42**
and `0 OK, 10:1`. After a page reload and restore, both the LOAD and RUN
stops reproduced the full saved state, including the clock and display.

Check the border at **Midway through LOAD** before and after restore.
From power-on to this stop, the PCs, completion clocks and colours of
all 6,512 outputs matched SkoolKit in each timing mode below. For each
visible group of eight dots, take its most recent four-clock window,
ending early if paused inside it. Look up the last colour written by
the end of that window. All 27,648 border dots agreed in each run.

| Timing from power-on | Reference | Elapsed T-states | First mid-line change from blue to yellow in the 320 × 240 crop |
| --- | --- | ---: | --- |
| Nominal | `Simulator` | 25,181,081 | (232,1) |
| RAM + I/O | `CMIOSimulator` | 25,326,904 | (104,13) |

Both runs stop with a blue latch and four colours still visible.
With nominal timing expect 9,600 blue, 11,040 yellow, 3,528 red and
3,480 cyan dots.

Removing the last byte prevented mounting. Changing it to `$37` instead
let the ROM read the program and report `R Tape loading error, 0:1`.
The [pulse tests](../../tests/machines/z80/spectrum-cassette.test.ts)
check both pilots, sync, data and the one-second gap without firmware.
Run `SPECTRUM_ROM=media/spectrum/48.rom npm test` to include the
[ROM replay](../../tests/site/spectrum-debugger.test.ts).

### 5. Save and restore The Hobbit

Use the 48K release of [The Hobbit 1.2][hobbit] from Melbourne House.
Keep the game and recordings under `media/spectrum/`, outside Git and the
site. The 47,178-byte TAP has SHA-256
`541544784b649cf18a2801eb4c0d6b62e5674eca5dc99bc7d946e4df49b87e05`.
All six blocks match the standard-speed blocks of the archived TZX,
including flags and checksums. The three header/data pairs contain a
191-byte BASIC loader, a 6,912-byte screen and 40,000 bytes of game code
and data at `$6000`. The loader starts the game at `$6C00`.

Follow [Saving an adventure](../../src/machines/z80/spectrum-48k.md#saving-an-adventure-in-the-hobbit)
in Chromium. Both boots ran from reset through the ROM tape routines.
For an independent picture, use [SkoolKit][commands] to load the TZX
up to `$6C00`, then run its simulator and press Enter at the title.
At the key wait at `$969B`, before dismissing the picture of the hall,
all 6,912 bytes at `$4000–$5AFF` matched both browser runs. The SHA-256 was
`3debe74a3de7a684a7198e4b7c72afab41533d04e6a63bba8c9ca04b731f60c5`.

Advance past the picture. `I` showed the map and Gandalf opened the door.
From that checkpoint, `OPEN CHEST` opened the chest. Restore the checkpoint
and go `EAST` instead. Advance past the hills and follow the
[manual’s SAVE and verification sequence][hobbit-manual]. Each row below
is one call to the ROM writer at `$04C2`. File offsets point to the
two-byte TAP lengths. There are no BASIC headers.

| Z80 CALL | File offset | IX | DE (bytes) |
| --- | --- | --- | ---: |
| `$84EF` | `$0000` | `$B6EB` | 29 |
| `$84FB` | `$0021` | `$C11B` | 1,557 |
| `$8507` | `$063A` | `$CA84` | 191 |
| `$8513` | `$06FD` | `$BA8A` | 1,497 |

Compare each payload with RAM at the record prompt and check its `$FF`
flag and XOR checksum. The 3,290-byte export also passed the game’s own
verification through `$0556` and returned to the prompt. After a fresh
power-on, load the game again, swap tapes and type `LOAD`. The same
four ranges matched all 3,274 saved bytes. `LOOK` reproduced the
4,096 bitmap bytes and 512 attributes of the hills. The command history
below the picture differs. `WEST` took us back to the hall.

Replay both transfers from inside the second block. A checkpoint with
588 bytes received on MIC produced an identical export. Restoring at
pulse 8,865 on EAR and letting playback finish restored all four ranges
again without rewinding or retyping `LOAD`.

The [opt-in session test](../../tests/site/spectrum-hobbit.test.ts) plays
the whole game tape once, then reuses the untouched hall checkpoint for
the restore. Run it with
`SPECTRUM_ROM=media/spectrum/48.rom SPECTRUM_HOBBIT=media/spectrum/HOBBIT12.TAP npm test`.

### 6. Replay a jump in Jet Set Willy

Use the [original Software Projects tape][jsw] and its colour sheet.
The 33,154-byte `JETSET.TAP` has SHA-256
`e931c1d6019b3283e6778c5219ac804b875482a53b79571abad3e11632511a94`.
The four blocks have lengths 19, 338, 19 and 32,770 including flags
and checksums. Each XORs to zero. The 336-byte BASIC loader starts at
line 10 and loads 32 KiB at `$8000`. During the colour check the Z80
executes `DD 7D` at `$8734`. This [undocumented load](../../src/components/cpus/specifications/z80.md#loading-the-halves-of-ix-and-iy)
copies IXL to A in eight T-states.

Follow [Playing Jet Set Willy](../../src/machines/z80/spectrum-48k.md#playing-jet-set-willy).
Use the [game state][jsw-state] and [routine addresses][jsw-routines]
to check the display independently.

- Chromium played both tunes through Web Audio. Holding O took Willy
  from The Bathroom to Top Landing and P brought him back. The room
  number at `$8420` went from 33 to 34 to 33. All seven lives at
  `$85CC` remained. Check that H stops the speaker transitions and
  a second press restarts them.
- Save after releasing O and Space with `$85D5` (jump counter) at 3.
  At each visit to `$89AD`, capture the checkpoint and displayed pixels.
  Restore and compare every visit through landing. All 15 pairs matched,
  including the full machine state. The vertical coordinate at `$85CF`
  went from 186 at the save to 168 at the apex and 208 on landing.
- Hold O and Space with two touches. Cancelling the touches, pausing
  execution or moving focus away must leave no switches stuck. Return to
  Tap and repeat the BASIC check after power-on.

For an independent replay, start [SkoolKit 10.0][skoolkit]'s nominal
Z80 simulator from the same browser checkpoint at PC `$89C4`, partway
through an LDIR. Supply the ROM, RAM, both register banks, elapsed
T-states and ULA output latch. Leave every key up and feed speaker
bit 4 back to EAR on bit 6. At all 15 visits to `$89AD`, the T-state
count, documented register values, output latch and all 49,152 bytes
of RAM matched the browser. The two simulators also agreed on all
532 speaker transitions through landing, comparing the address and
start time of each OUT instruction and the level it wrote.

The [opt-in test](../../tests/site/spectrum-jet-set-willy.test.ts) runs
from reset with the ROM tape routines. It saves one update later at
jump counter 4, then compares movement and pixels for 14 updates, all
audio samples and the final checkpoint. Set `SPECTRUM_ROM` to the ROM
path, `SPECTRUM_JSW` to the TAP path and `SPECTRUM_JSW_COLOURS` to
the four digits for I4 on the sheet before running `npm test`.

### 7. Launch from Lave in Elite

Use the [original Firebird 48K release][elite] by Torus. The 65,242-byte
TZX 1.13 image has SHA-256
`aae9e7081e09a15ad2d9818e9655d135a9eabe6a27ee07c8015fbf4129632fb4`.
Keep the ROM and tape in `media/spectrum/`. Follow
[Launching from Lave](../../src/machines/z80/spectrum-48k.md#launching-from-lave-in-elite)
in the laboratory. The machine starts at reset and reads EAR throughout.

The deck counts 34 data blocks. The archive information and two group
markers carry no signal.

| Blocks | Reader and signal |
| --- | --- |
| 1–2 | The ROM loads the header for `E L I T E` and 387 bytes of BASIC. Line 0 starts the loader. |
| 3 | The loader listens for 8,101 pilot pulses of 2,165 T-states, sync pulses of 667 and 735, then 7,170 bytes. |
| 4–32 | The same signal continues through 29 pure data blocks with no intervening gaps. Each bit takes two pulses of 673 or 1,346 T-states. The final pause lasts 4,315 ms. |
| 33–34 | Two standard-speed blocks of 12,016 and 1,354 bytes complete the recording. |

At `$5DB0` the loader executes `DD BC` (`CP IXH`). Check that the Z80
[compares A with the high byte of IX](../../src/components/cpus/specifications/z80.md#increment-decrement-and-accumulator-operations)
in eight T-states. Neither operand changes and no displacement follows.
In Chromium, restore at T-state 465,386,608, 581 T-states into pulse
177,240 of the block at file offset 16,725. Check that the tape
finishes without another pilot between the pure data blocks.

For an independent picture use [SkoolKit 10.0][commands] with fast
loading and acceleration disabled (`fast-load=0`, `accelerator=none`,
`pause=0`, `finish-tape=1`, `timeout=410`). All 6,912 display bytes in
the Torus picture matched the Dromaios capture during the final
standard-speed section. Their SHA-256 was
`c61e6b4f507d056c619316ec435f644aabb7172a7eb1fa3e9275192c036c1651`.

Use the lens at the original scale, start a new commander and launch.
Chromium played the launch sound and showed the station in Rear View.
From the same **Flight** checkpoint, compare the gauges after about
half a second of holding each key. Measure from x = 192 on the
256 × 192 display. The first red dot on row 139 marks the end of the
speed bar. The white needles on rows 147 and 155 show roll and pitch.

| Gauge | No keys held | First direction | Opposite direction |
| --- | ---: | --- | --- |
| Speed | 16 | Space → 30 | Symbol Shift → 1 |
| Roll | 19 | N → 4 | M → 34 |
| Pitch | 19 | S → 26 | X → 12 |

Hold A for the front pulse laser. Save just after the speaker write at
`$9638` and compare two runs to `$9610`. In Chromium each took 233,065
T-states. Both drew the same beams and produced identical checkpoints
and 3,196 identical Web Audio samples, including 29 rising edges.

For nominal timing, start [SkoolKit 10.0][skoolkit]'s `CMIOSimulator`
from the same **Midshot** checkpoint at `$963A` with all keys up. Set
`sim.t1 = 0` to disable contention while keeping WZ behavior. Compare PC,
elapsed T-states, WZ, both flag bytes and the SHA-256 of `$4000–$FFFF` after each instruction
and interrupt entry. All 18,079 instructions and one accepted interrupt
matched. At `$9610` compare the full RAM images byte for byte. All 49,152
bytes matched, as did the 58 speaker transitions by instruction address,
start time and level.

The interrupt makes an otherwise invisible bit easy to check. Two
`INC D` instructions at `$802C` and `$802D` take D from `$4A` to `$4C`.
Only [X, bit 3 of F](../../src/components/cpus/specifications/z80.md#the-two-other-bits-in-f),
is set. `LD H,D` preserves it. The interrupt handler's `PUSH AF` at
`$FF30` leaves `08 03` at `$FFB7–$FFB8`.

The [session test](../../tests/site/spectrum-elite.test.ts) uses fixed
intervals of 1,600,000 T-states for the controls, so the gauge readings
are repeatable even on a slow host. Set `SPECTRUM_ROM` and
`SPECTRUM_ELITE` to the ROM and TZX paths before running `npm test`.
The tape check ends at the calibration picture. For trade and flight,
also set `SPECTRUM_ELITE_LENS` to the two characters shown after pressing
Enter at the first instruction boundary at or beyond 1,180,000,000
T-states. The challenge depends on when Enter is pressed. For the RAM
check the test waits 31 frame periods after **Flight** before firing.
This puts the interrupt at the same point in the drawing loop as in
the browser capture. Each run uses its own starting RAM for the comparison.

#### Switching on contention during the laser shot

Restore the same nominal **Midshot** checkpoint, then select **RAM + I/O**
in **ULA**. This changes timing from `$963A` onwards. **Next I/O wait**
catches `$9632 OUT ($FE),A` writing `$30` to `$30FE`. Clock 2 waits one
T-state at frame position 16,452.

From that starting state, Chromium and SkoolKit's `CMIOSimulator` reached
`$9610` after 17,704 instructions, one interrupt and 233,094 T-states.
All 1,254 waits matched, including 19 port waits totalling 67 T-states.
All 58 speaker transitions and every RAM byte agreed. Two uninterrupted
browser replays reproduced the same image, checkpoint and 3,197 samples.

With the unmodified `CMIOSimulator`, WZ and both flag bytes agreed at
all 17,705 boundaries. In the **Z80** panel, follow the taken `JR Z`
at `$FC95`. It leaves `$FCA1` in [WZ](../../src/components/cpus/specifications/z80.md#the-wz-address-latch).
At `$FCA9`, `BIT 6,(HL)` reads zero at `$FC08`, takes X and Y from
`$FC` and leaves F = `$7C`. The return at `$FCAB` is taken.

The flight test replays **Midshot** with **RAM + I/O** as well. Its
reference digest covers four bytes per boundary in order, F, F′, the
low byte of WZ and the high byte of WZ. The browser checkpoint predates
X and Y, so F′ at the BIT is `$11` there and `$19` in the fresh flight.
Compare each run with SkoolKit starting from its own saved state.

#### Commander check

Follow [Saving a commander](../../src/machines/z80/spectrum-48k.md#saving-a-commander-in-elite)
at nominal timing. Buy one tonne of food for 3.6 credits at Lave. The
first digit commits the purchase. Watch `$D41B` debit the balance,
`$E807` reduce the free space and `$E80F` add the food. Check the
inventory, then name the commander `VIC`.

The game calls the ROM at `$04C6` with A = `$FF`, IX = `$D054` and
DE = `$0066`. The table counts from the beginning of the exported TAP,
including the two-byte length and the flag.

| Field | RAM | TAP offset | Recorded bytes |
| --- | --- | --- | --- |
| Name and terminator | `$D054` | `$03` | `56 49 43 00` |
| Balance in tenths of a credit | `$D068` | `$17` | `C4 03 00` |
| Tonnes of food | `$D06B` | `$1A` | `01` |
| Tonnes free | `$D07C` | `$2B` | `13` |

In Chromium, save **Halfway through VIC** at `$0511`, DE = `$0033`.
The recorder has the flag and 51 payload bytes. It is 19 T-states into
the second pulse of the next bit. At `$D99F` all 104 bytes are pending.
Wait for the gap, then stop and export. Reload the page, restore and
complete the last two stops. Compare the entire checkpoint at **Commander
saved** and both 106-byte exports. The two recordings matched, including
the final XOR checksum `$50`. Their SHA-256 was
`3f25d1eb615f25b7aaecb81bbdff8e821d50464c6322f3a15c849e0613f1c161`.

For [the reload](../../src/machines/z80/spectrum-48k.md#reloading-a-commander-in-elite),
start at reset and read all 34 game blocks again. Choose Y at the
rotating ship. Mount the exported TAP at `$0562`. At `$D957` check
carry, IX = `$D0BA`, DE = 0 and all 102 payload bytes against RAM.
After the name matches, `LDIR` at `$DA11` copies the food byte to
`$D249`. Check VIC at Lave with 96.4 credits, then compare all 49,152
inventory pixels with the picture before saving. Both the browser
and the [media test](../../tests/site/spectrum-elite.test.ts) made this
round trip from a cold boot.

For an independent comparison, start [SkoolKit 10.0][skoolkit]'s
`Simulator` from the Dromaios snapshots at Jameson's status screen
and the fresh rotating ship. Replay the matrix contacts at the same
T-states. Record changes to MIC on even-port writes. Between pilot
edges we measured 3,223 intervals of 2,168 T-states, followed by 667
and 735 for sync. Classify the 1,664 data pulses as short or long at
1,200 T-states. Every pair agreed. Pack the bits high first and prefix
the length. The resulting file matched both exports byte for byte.
In the other direction, feed the exported block back through EAR with
standard ROM pulse lengths. All 48 KiB of RAM matched at 15 comparisons
across the two runs, including the split pulse, both ROM returns and
the final inventory.

### 8. Run the 100 metres

Use the two-day [Daley Thompson’s Decathlon](https://worldofspectrum.net/item/0001217/)
TAP, 97,700 bytes with SHA-256
`85263625d53c25841219eb79093a9d8858541083f24fe2eebf23490b88f00ffa`.
The [laboratory walkthrough](../../src/machines/z80/spectrum-48k.md#running-the-100-metres-in-daley-thompsons-decathlon)
covers the first event. The remaining events and the day two load are
outside this check.

1. Use the ROM loader at nominal timing. The 112-byte BASIC program
   loads the 100-byte `olympics` routine at `$FDE8`. It calls `$0556`
   to read a headerless 48,616 bytes into `$4000–$FDE7`. Stop at
   `$5B00` after block five and save. Day two begins at file offset 48,882.
2. From that save, choose keyboard or connect Kempston and choose joystick.
   At `$5FB0` accept each initial with Symbol Shift (`$7FFE`, D1 low)
   or fire (`$001F`, D4 high). Release at `$6069`. Check the actual
   port access on each visit. Leave the running controls alone until
   `$A063`, past the false-start test.
3. Alternate N and M or Left and Right, changing every five 69,888-clock
   frames relative to that stop. Save after 250 frames, release after
   600 and run to `$5D3E`. Restore, reapply the remaining inputs and
   compare the complete session and rendered picture. A live hand on
   the stick never becomes a stuck key in a saved game.

| Input | Clock at `$A063` | Further T-states to `$5D3E` | Time at `$AC9C` | Points at `$8624` |
| --- | ---: | ---: | --- | --- |
| N then M | 1,026,289,813 | 77,870,988 | `010:70` | `0002800` |
| Left then Right | 1,025,935,541 | 82,767,982 | `012:14` | `0001360` |

The two menus leave the CPU at different phases of the frame. For each
row, initialise [SkoolKit][skoolkit]'s nominal simulator with the registers,
clock and RAM at `$A063`. Assert INT for the first 32 clocks of each
frame. Supply the switches above on the first instruction boundary at
or after each deadline. Releasing at frame 600 matters even while the
game shows the score. The [race test](../../tests/site/spectrum-decathlon.test.ts)
checks each elapsed time and the SHA-256 of all 48 KiB of final RAM
against that independent replay. Set `SPECTRUM_ROM` and `SPECTRUM_DECATHLON`
to the local ROM and TAP paths before running `npm test`.

As a separate timing check, restore **Day one** and switch to **RAM + I/O**
before choosing controls. Repeat each race with the same five-frame
cadence. Starting at the resulting `$A063` boundaries, SkoolKit's
`CMIOSimulator` matched the clock and all 48 KiB of RAM after 250 frames
and at the finish. The keyboard run took another 75,887,867 T-states
(10.90 seconds on the scoreboard), the joystick run 86,906,968 (12.50).

The [port checks](../../tests/machines/z80/spectrum-floating-bus.test.ts)
cover plugged and unplugged reads during a ULA fetch. The
[control tests](../../tests/site/spectrum-joystick.test.ts) exercise live
keys, neutral gamepad reports and restored input. In Chromium, a page
reload and restore partway through a Kempston run still gave a qualifying
11.88 seconds and 1,620 points. Human timing can change the result.

## Checking the picture and the cost of inspection

The games [start from reset](../../tests/helpers/spectrum-game.ts). The
tests use the laboratory’s named checkpoint storage and compare the
restored session with the saved one before executing another instruction.
They check the displayed picture separately from RAM. For independent
reference pictures, replay the Z80 in [SkoolKit][skoolkit] and sample
the [active picture](#active-picture) at the ULA fetch times. Hash one
palette index per dot, left to right and top to bottom. Include all
49,152 dots, excluding the border.

| Restored checkpoint | Replay in the laboratory | What the beam still shows |
| --- | --- | --- |
| The Hobbit, **Inventory** | Restore at 1,004,097,109 T-states, between the bitmap and attribute fetches. Type `EAST` and break at `$969B`. | At 1,047,445,423 T-states (172,75) is yellow. After another sweep it is green. Compare the top 128 lines with `LOOK` after loading the saved adventure. |
| Jet Set Willy, **Jump** | The checkpoint is already at `$89AD`. Continue to the next 14 visits and hash the pictures in order. | On the third return, (145,100) is white. The ULA fetched `$70` at `$4C92`, where RAM now holds `$31`. Ten of the 14 pictures differ from a fresh reading of RAM. |
| Elite, **Flight** | Hold A for 500,000 T-states. | At (79,176) the last bit of `$50C9` is white. RAM already holds zero. |

At each of the three dots, save in Chromium, reload the page and
restore. Choose **Inspect pixel** and **Run until this pixel changes**.
On the next sweep the three dots turned green, black and black respectively.
For Elite also restore **Midshot** and break at `$9610` under both timing
settings. Check the two pictures independently. Nominal timing took
233,065 T-states and RAM + I/O took 233,094.

### Repeating the measurements

Set the ROM, tape and game-specific environment variables described
above. Keep the checkpoints under ignored `media/` because they include
RAM and mounted tapes. Regenerate them after changing the setup.

```sh
SPECTRUM_PERFORMANCE_CHECKPOINTS=media/benchmarks/spectrum npm test
node dist/scripts/benchmark-spectrum.js media/benchmarks/spectrum/*.json
```

The [benchmark](../../scripts/benchmark-spectrum.ts) restores each
checkpoint for 120,000 CPU boundaries with nominal timing, then repeats
with RAM + I/O contention. It measures the session alone, adds debugger
observation, then renders the screen and border every 5,000 boundaries
and captures memory every 25,000. For each timing setting, all three
runs must agree on elapsed clocks, the full session, final picture and
48 kHz samples. Compare the checksums across builds before comparing
host times. The measurements exclude startup, checkpoint decoding and
browser layout.

In the browser use **Unlimited**, keeping the screen live. Compare
elapsed T-states per wall second with live updates for Registers,
Disassembly, Memory and ULA first on, then off. Use the same starting
checkpoint on each run. **Normal** deliberately limits the machine
to 3.5 million T-states per second.

### Results with generated CPU snapshots

On an Apple M5 Max, copying CPU state took 64% of the samples in a
Node tape-loading profile. The [interface generator](../../src/components/cpus/semantics/literate/interface-shapes.ts)
now emits a direct copy from the chapter’s state layout. The nine
checkpoints gave 54 combinations of starting state, timing and inspection.
All checksums and clocks matched before and after the change.

| Measurement | Previous | Generated copy |
| --- | ---: | ---: |
| Node 24.20.0, total time across 54 runs | 13.15 s | 2.96 s |
| Chromium, live inspectors, median million T-states/s | 4.21 | 13.69 |
| Chromium, paused inspectors, median million T-states/s | 4.40 | 14.32 |

Run the previous build, the new build twice, then the previous build
again. Average the two results for each build. The browser comparison
used 1.3-second runs at 1500 × 960 with sound off. Start The Hobbit
and Jet Set Willy at 45 million T-states during loading and Elite at
**Turbo**. For play, use **Inventory**, the fourth return to `$89AD`
after **Jump**, and the 500,000 T-state shot above. Each browser median
covers these six starts under both timing settings. These measurements
depend on the host and the browser.

[elite]: https://worldofspectrum.net/item/0001601/
[jsw]: https://worldofspectrum.net/item/0002589/
[jsw-state]: https://skoolkit.ca/disassemblies/jet_set_willy/buffers/gbuffer.html
[jsw-routines]: https://skoolkit.ca/disassemblies/jet_set_willy/maps/routines.html
[service]: https://oldcrap.org/wp-content/uploads/2023/04/sinclair-zx-spectrum-service-manual.pdf
[memory]: https://worldofspectrum.org/ZXBasicManual/zxmanchap24.html
[variables]: https://worldofspectrum.org/ZXBasicManual/zxmanchap25.html
[colour]: https://worldofspectrum.org/ZXBasicManual/zxmanchap16.html
[hardware]: https://worldofspectrum.net/faq/reference/48kreference.htm
[floating]: https://github.com/fuse-emulator/fuse/blob/master/spectrum.c#L211-L270
[skoolkit]: https://pypi.org/project/skoolkit/10.0/
[commands]: https://skoolkit.ca/docs/skoolkit/commands.html#tap2sna-py
[rom]: https://skoolkit.ca/disassemblies/rom/
[interrupt]: https://skoolkit.ca/disassemblies/rom/hex/asm/0038.html
[tap]: https://worldofspectrum.org/faq/reference/formats.htm
[tape]: https://sinclair.wiki.zxnet.co.uk/wiki/Spectrum_tape_interface
[hobbit]: https://worldofspectrum.net/item/0006440/
[hobbit-manual]: https://www.mocagh.org/tolkien/hobbit-alt-spectrummanual.pdf#page=7
