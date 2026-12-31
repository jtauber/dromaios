# BBC Micro Model B reference audit and acceptance specification

Press **A** in *Elite* and follow a single dot of the laser. The keyboard
returns `$C1` instead of `$41`. At `$17F1` the 6502 sets bit 7 of `$7727`,
lighting **(32,191)** just above the colour dashboard. The same instruction
erases it a moment later. Looking only at RAM after the shot misses the dot.

**Status.** The [Model B laboratory](../../src/machines/6502/bbc-micro.md#using-the-laboratory)
boots BBC BASIC, scans the keyboard and displays `42` in MODE 7. The
[board check](#native-board-check) matches [jsbeeb][ref] from reset through
the answer. The [sound and tape check](#sound-and-tape-check) follows a
tone and a BBC BASIC program saved to cassette through a cold boot.
The [browser check](#browser-laboratory-check) repeats these experiments
across page reloads. The [disc read check](#disc-read-check) matches
`*CAT` and *Elite* through the docked program at Lave. The [flight check](#flight-check)
compares the split display, controls and laser sound. The
[commander check](#commander-check) matches a complete exported SSD
and both screens after a cold boot. [Interrupting the save](#interrupted-commander-writes)
shows which earlier images boot and why Elite can reject a readable file.
[The Hobbit](#the-hobbit) boots
from disc and moves a saved adventure between machines on tape. A separate
[CPU replay](#what-the-cpu-replay-establishes) checks the processor.

## One machine and one disc

Use a UK Model B with 32 KiB of RAM, a 2 MHz NMOS 6502, four sideways ROM
sockets, two 6522 VIAs, a 6845, Video ULA, SAA5050 Teletext, keyboard,
SN76489 sound, cassette interface and an Intel 8271 with one 80-track drive.
Leave out sideways RAM, Tube, Econet, speech and the later 1770 controller.
The [Acorn service manual][service], section 1, §§3.1–3.10, describes the
connections. Use the [Disc System User Guide][dfs], chapter 11, for the
catalogue and boot option.

Use [jsbeeb 3.6.0][ref] at `3e4fb79f160f8edbf4b89030672b7ef10143d4a7`.
Choose [`B-stock`][models] explicitly. Its four sockets are selected by
the low two bits of ROMSEL. The similarly named `B-DFS1.2` models 16 banks
including eight RAM banks. It also reaches the BASIC prompt, but takes a
different path through the ROM scan.

| File under jsbeeb's `public/` | Bytes | SHA-256 |
| --- | ---: | --- |
| `roms/os.rom` (OS 1.20) | 16,384 | `2d9fea69017864f6962704481829f95fee08446c8c3a13826d5d4e44000ac9de` |
| `roms/BASIC.ROM` (BASIC II) | 16,384 | `45bd55dc0f6f0f8f1fe9e2481de7def206565eec8f600ba3068b849ca4132079` |
| `roms/b/DFS-1.2.rom` | 16,384 | `e745e34895225a6650b712c1dd0656cb0b0b15f072a8ae6d9ea8d1ac257eb3d6` |
| `discs/elite.ssd` | 115,456 | `548dc8f36378d4f216bb882e465a4fa07474724fae2de8f3af4d08727019d6e6` |

This is the [repaired Ian Bell disc][image]. Its repair concerns precisely
the change between docked and flight code. Keep the cassette, HFE and
other releases separate. Use the [annotated disc disassembly][elite] for
names and algorithms, checking addresses against the running image.
Keep all external images local. Verify firmware size and digest before
power-on, use a writable copy for saving and leave the input disc unchanged.

## Repeating the reference runs

Use Node 24.15 or later in a separate checkout of the pinned jsbeeb
revision. Run `npm ci --omit=dev --omit=optional --ignore-scripts` there.
Save this example as `flight.mjs` at its root and run `node flight.mjs`.
The example uses [video and sound-register events][bench] and the
[keyboard matrix][keys]. It boots the game from drive 0.

```js
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { newBenchmarkMachine } from "./src/benchmark-machine.js"
import { BBC } from "./src/keymap.js"

const sound = []
const machine = await newBenchmarkMachine("B-stock", {}, {
  drainKind: "js",
  onSoundEvent(event) { if (event.kind === "poke") sound.push(event) }
})
const cpu = machine.processor
const run = clocks => machine.runFor(clocks)
async function press(key, down, up) {
  cpu.sysvia.keyDownRaw(BBC[key])
  await run(down)
  cpu.sysvia.keyUpRaw(BBC[key])
  await run(up)
}

machine.loadDiscData(readFileSync("public/discs/elite.ssd"), "elite.ssd")
await press("SHIFT", 2_000_000, 24_000_000)
await press("N", 400_000, 4_000_000)
await press("F0", 400_000, 16_000_000)
const flight = machine.snapshot()
async function fire() {
  sound.length = 0
  await press("A", 600_000, 0)
  const ram = cpu.ramRomOs.subarray(0, 0x8000)
  const digest = createHash("sha256").update(ram).digest("hex")
  return { clocks: machine.elapsedCycles, pc: cpu.pc, digest, writes: sound.slice() }
}
const shot = await fire()
console.log(shot.clocks, shot.pc.toString(16), shot.writes.length, shot.digest)
machine.restore(flight)
assert.deepEqual(await fire(), shot)
```

All intervals are **budgets** in 2 MHz clocks. The [runner][runner] carries
instruction overshoot into the next interval. Read elapsed clocks at the
completed boundary. Count instructions from 1, separately from interrupts.
Observe `debugInstruction` before execution, `debugInterrupt` after entry
and `debugRead` / `debugWrite` with `instructionPc` for the bus access.
Sample completed fields in `cpu.video.paint_ext`. The working framebuffer
can already be cleared when an instruction budget expires.

## 1. From reset to the BASIC prompt

Start with no disc and no keys. For this comparison only, fill zero page
with zero and the remaining RAM with `$FF`, matching [jsbeeb's reset][cpu].
The initial A, X and Y are zero, SP is `$FD` after reset and I is set.
Start the clock at the first opcode fetch. Test a second RAM pattern
separately so the ROM must still initialise the machine.

| Addresses | Wiring to prove |
| --- | --- |
| `$0000–$7FFF` | Main RAM, also read by the display. Writes to video memory must remain ordinary RAM writes. |
| `$8000–$BFFF` | ROMSEL values ending in binary `00` and `01` select BASIC and DFS, shown as banks 12 and 13 in jsbeeb. The other two sockets are empty. Check aliases and ensure writes cannot change ROM. |
| `$C000–$FBFF`, `$FF00–$FFFF` | OS ROM, including the three vectors. Decode the intervening I/O pages ahead of ROM. |
| `$FC00–$FEFF` | FRED, JIM and SHEILA. Probe unused expansion reads, including the OS Tube probe at `$FEE0`. Preserve the distinction between empty sockets and device reads. |

Within SHEILA, test the 6845 at `$FE00/01`, ACIA at `$FE08/09`, serial
ULA at `$FE10`, Video ULA at `$FE20/21` and ROMSEL at `$FE30`. The system
and user VIAs occupy `$FE40–$FE5F` and `$FE60–$FE7F` respectively. Test
both copies of each register and keep their interrupt sources separate.
The 8271 starts at `$FE80`. Include the ADC at `$FEC0` in the boot probes.

The reset vector `CD D9` selects `$D9CD`. The seventh instruction at
`$D9D7` reads `$80` from the system VIA's interrupt enable register
`$FE4E`. Its four nominal clocks take five. The OS writes ROMSEL at
`$FE30` from `$DC18`, probes ROM headers, starts DFS, then enters BASIC
at `$8000` on instruction 222,845 (752,554 clocks). The first visit to
the OS input loop at `$E581` is instruction 223,814 (755,700 clocks).

### The first interrupt

The OS briefly opens a window for a pending IRQ. With no keys or disc,
the reference reaches `CLI` at `$F12C` followed immediately by `SEI` at
`$F12D`. At entry to `SEI`, I is clear, SP is `$E9` and the system
VIA reports IFR `$C2` and IER bits `$72`. IRQ is sampled before `SEI`
sets I. On completion of instruction 214,330 the processor takes the
IRQ, stacking `F1 2E 25` at `$01E9` down to `$01E7`. At 724,204 clocks
PC is `$DC1C`, SP is `$E6`, and the saved status has **I set**.

An explicit offer after SEI correctly declines a new IRQ with I set.
[Sampling](../../src/components/cpus/specifications/6502.md#sampled-interrupts)
recognises the earlier request and preserves it through a checkpoint.
This is the [NMOS CLI/SEI behaviour][irq] that the BBC OS relies on.

### Native board check

With the pinned jsbeeb checkout prepared above, run these commands from
Dromaios using Node 24.

```sh
npm run build
node dist/scripts/check-bbc-micro.js /path/to/jsbeeb
```

The [check](../../scripts/check-bbc-micro.ts) supplies both machines with
the same three ROMs and physical switch changes. Dromaios calculates its
own bus values, waits, video timing and interrupts. It checks PC, SP, A,
X, Y, six flags and elapsed clocks at every instruction boundary. It also
compares the address, direction, value and completion clock of every
peripheral transfer, including provisional indexed reads.

| Stop | PC | Instructions | IRQs | I/O transfers | Wait clocks | Elapsed clocks | Different RAM bytes |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| First prompt | `$DEED` | 1,123,069 | 405 | 15,649 | 5,252 | 4,000,003 | 0 / 32,768 |
| After `PRINT 6*7` | `$E584` | 2,230,423 | 907 | 29,173 | 29,818 | 8,000,001 | 0 / 32,768 |

Both boards use the same local SAA5050 character shapes. The native
renderer produces the picture directly from RAM and CRTC state. At the
last completed field before each stop, compare all 480 × 500 logical
dots with the reference's antialiased output. The active area begins at
(216,64) in its 1,024-wide buffer. Sample the centre of each logical
dot and classify by majority coverage. Both fields matched, including
the hidden cursor at (1,7) and the visible cursor at (1,9) in cell
coordinates. These checks cover steady pictures.

The run reconstructs the native board from JSON twice, just after the
first `SEI` and during the P scan at 4,000,623 clocks. A second cold boot
uses zero throughout RAM and reaches the prompt without running jsbeeb.

### What the CPU replay establishes

With the pinned jsbeeb checkout prepared as above, run these commands from
Dromaios with Node 24. The [comparison script](../../scripts/replay-bbc-micro.ts)
runs both workloads. No ROMs or disc images need to be copied into Dromaios.

```sh
npm run generate:cpus
node scripts/replay-bbc-micro.ts /path/to/jsbeeb
```

Dromaios has separate RAM, reads the three ROMs and selects its own bank
on ROMSEL writes. The reference supplies device and empty-socket reads,
bus wait times and the **inputs** to interrupt polling. The probe records
IRQ level and the NMI edge latch before [jsbeeb][cpu] tests I, plus the
edge latch after four clocks of entry. The 6502 chapter chooses when
to poll and which interrupt to take. The reference interrupt hook checks
the result. No entry is forced.

At the first IRQ, reconstruct the CPU from a JSON snapshot and copy RAM
after SEI but before delivery. Check the three stacked bytes, handler,
SP and clock above. Holding Shift for the disc boot moves this checkpoint
to instruction 214,338 and handler arrival to clock 724,220. Compare PC,
A, X, Y, SP, six stored flags and elapsed clocks at every instruction
boundary. Check writes in order and all 32,768 RAM bytes at each final
stop. The models differ in dummy reads and repeated old-value RAM writes.

| Stop | Instructions | IRQs | IRQs with I set at entry | NMIs | CPU clocks including entries | Extra bus clocks | Elapsed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| BASIC answer | 2,230,423 | 907 | 22 | 0 | 7,970,183 | 29,818 | 8,000,001 |
| Laser shot | 14,030,359 | 3,210 | 138 | 52,776 | 47,078,354 | 321,648 | 47,400,002 |

In BASIC the mask changes at `$F12D` and `$E465`. In flight the corresponding
IRQs follow three visits to `$F12D`, one to `$F0AD` and **134 executions
of DFS's PLP at `$AB6E`**. Another **19** requests start as IRQs but an
NMI edge redirects entry before vector selection. These count once each
among the NMIs. Both workloads use documented instructions throughout.

Measure slow accesses at the bus, including their phase. In the reference
`$FC00–$FE1F`, `$FE40–$FE7F` and `$FEC0–$FEDF` stretch the access by one
clock if its nominal end is even and two if odd. The 8271 and Video ULA
stay fast. Counting the extensions in [`polltimeAddr`][cpu] gave 3,358
single and 13,230 double waits in BASIC, 38,210 single and 141,719 double
in flight. The native check reproduces the BASIC counts.
A fixed surcharge per instruction cannot reproduce them.

## 2. Type a calculation and hear the machine

Run to a budget of 4,000,000 clocks without pressing Shift. The MODE 7
screen shows `BBC Computer 32K`, `Acorn DFS`, `BASIC` and `>`. Hashing
`$7C00–$7FFF` in order, including the 24 bytes after the 40 × 25 cells,
gives `c6ade955d0b9d69c8c3381b1fb969aed7932ec5692c86f4e398dca6d5c2cad67`
(SHA-256). Verify the actual Teletext display and cursor independently.

Hold each switch for 140,000 clocks and release for 120,000. Enter
`PRINT 6*7` and Return. Use `K6`, Shift with `COLON_STAR`, and `K7`
for the expression. Run another 1,400,000 clocks.

- **Scan P.** At `$F10B`, the read of `$FE4F` returns `$B7` at
  4,000,623 clocks. Column 7 and row 3 select P. Bit 7 is the key.
- **Write 42.** At `$CFE6` the ROM writes `$34` to `$7D48` and `$32`
  to `$7D49`. These are columns 8 and 9 of row 8, counting from zero.
  The next prompt appears at `$7D68`. The same screen hash is now
  `c9dc2fd2fa7deddc5eb7cea5d09b1c2f2ed00da743be0e7dfc9546234c927b5a`.
- **Listen.** Follow the shared slow data bus and IC32 to the
  [SN76489](../../src/components/devices/specifications/sn76489.md).
  Check pitch, silence and exact sample replay. Repeat with the laser
  when the game boots on the native board.

### Sound and tape check

After building, use the same local jsbeeb checkout as for the board check.
The optional final argument saves the verified tape to a new file.

```sh
node dist/scripts/check-bbc-media.js /path/to/jsbeeb ANSWER.uef
```

The [script](../../scripts/check-bbc-media.ts) runs each machine on its
own clock. Compare CPU registers, flags and clocks at input boundaries,
then RAM, timestamped sound writes and every serial access at each stop.
For audio, compare the chip writes with jsbeeb and the native samples
with a second native machine restored from JSON.

Enter `SOUND 1,-10,101,10` in place of the calculation on a fresh boot.
The observed writes were `D5 CA 0E DF DF DF`. The first `$DF` silenced
the channel 979,896 clocks after `$D5`. Counting rising edges gave
534.21 Hz, within 0.1 Hz of the programmed frequency. From a budget of
9,200,000 clocks through 12,740,000, the restored board reproduced all
84,960 remaining samples at 48 kHz, including silence after the mute.

## 3. Round-trip a BBC BASIC program on tape

On another cold boot enter `*TAPE`, `10 PRINT 6*7` and `SAVE "ANSWER"`,
each followed by Return. Press Return at the recording prompt. The ROM
controls the motor through the serial ULA at `$FE10` and writes the block
via the ACIA at `$FE09` from `$F5A5`. These are the 41 bytes from the
synchronisation byte through the data CRC, excluding carrier and padding.

```text
2A 41 4E 53 57 45 52 00  00 19 FF FF 23 80 FF FF
00 00 0C 00 80 00 00 00  00 C8 4D
0D 00 0A 0A 20 F1 20 36  2A 37 0D FF 01 DE
```

Arm the [native recorder](../../src/machines/6502/bbc-micro.md#saving-answer-and-loading-it-on-a-fresh-machine)
at a budget of 14,080,000 clocks. At 24,290,147 clocks the ROM writes
the sync byte. At 26,961,933 it writes the final `$DE`. Further repeats of
that byte belong to the trailer. The motor turns off at 37,690,801.
Restore at a budget of 25,400,000, during transmission, and require
identical machine state and identical exports at the 38,720,000 stop.

The 75-byte UEF 0.10 export contains a carrier chunk (`$0110`, 6,126
cells), an implicit data chunk (`$0100`, all 41 bytes above) and another
carrier chunk (6,397 cells). The counts come from the time outside the
block. The earlier reference probe used fixed counts of 7,500 and 1,200.
The native export's SHA-256 is
`2ce9065c3192a452401200044c98257204cfb3c9fcd8dbb23df9be18b67fbacb`.

On fresh boots of both machines enter `*TAPE`, mount that same export in
the native and [jsbeeb][tape] readers, then enter `LOAD "ANSWER"`.
The ROM reads the sync byte at 19,210,703 clocks and the final CRC byte
at 19,877,105. Restore at 19,700,000 budgeted clocks, during a program
character. Both native runs finish with identical state and tape
position. At 27,200,000 budgeted clocks the twelve bytes at
`$1900–$190B` match the program above. Enter `RUN` and check for **42**.

| Stop | Elapsed clocks | Serial accesses | Different RAM bytes vs jsbeeb |
| --- | ---: | ---: | ---: |
| Tone finished | 12,740,003 | 2,107 | 0 |
| SAVE finished | 38,720,001 | 7,248 | 0 |
| LOAD finished | 27,200,001 | 4,755 | 0 |
| RUN printed 42 | 30,040,001 | 5,253 | 0 |
| Corrupt data CRC | 27,200,000 | 4,759 | 0 |

For the last run, flip bit 0 of image byte 66. Both ROMs print `Data?`,
`Rewind tape` and `Searching`, with the motor running. The tape reader
leaves the damaged CRC intact for the guest to diagnose.

### Browser laboratory check

Use the [laboratory walkthroughs](../../src/machines/6502/bbc-micro.md#using-the-laboratory)
with the three ROMs and Teletext character generator. Start each experiment
at a fresh BASIC prompt. In Chromium, save named checkpoints at the
following stops and reload the page before restoring each one.

- **Scan P** stops at 4,000,623 clocks with the key still down.
  **Next stop** reaches **Write 42** at 6,401,825. Compare RAM, registers
  and clock with uninterrupted execution. Repeat with a write watch on
  `$7D48` to catch the first digit instead.
- **SOUND** pauses mid-tone. At Normal speed, compare the next 84,960
  samples sent to Web Audio with the same interval on replay.
- **Send PRINT** stops with the serial frame incomplete. Continue to
  **Saved** and compare both downloads with the 75-byte native export.
- After a fresh power-on, eject the rewound tape and import the download.
  At **Receive PRINT** the ROM has read `$F1` from the ACIA. Continue to
  **Restore PRINT** at `$1905`, then **Loaded**. Compare all twelve program
  bytes and run the program. Both paths print **42** with identical state.

The [laboratory tests](../../tests/site/bbc-laboratory.test.ts) exercise
ROM socket breakpoints, interrupt entry, read and write watches, Step over
and Step out. Reading a VIA, ACIA or 8271 in Memory must leave its interrupt
pending. Set `BBC_MICRO_MEDIA` to the directory containing the four files
when running `npm test` to include the firmware replays.

## 4. Boot the disc and follow the two versions of the game

Use drive 0. A single-sided DFS disc has ten 256-byte sectors per track.
The catalogue declares 800 sectors, boot option 3 and 26 files. The
input SSD ends after sector 450. Supply zeros for the unrecorded tail
and allow writes through sector 799 on a copy. Reject a partial sector.
Keep file names, allocation and boot logic in the guest. The laboratory
can decode the catalogue independently for inspection.

First boot without Shift and use `*CAT` to check the catalogue. The
reference displayed `Elite (05)` and `Option 3 (EXEC)`. Then start
from reset with Shift held as in the example. Follow [8271][fdc] requests
through NMI at `$0D00`. Early NMIs precede the first catalogue byte.
The trace distinguishes the command, the byte at the controller and its
destination in RAM.

| Stop | Reference observation |
| --- | --- |
| Read catalogue | At `$ACA0` DFS sends `$53` to `$FE80`. At `$AC8E` it sends parameters `00 00 22` to `$FE81` for two sectors starting at track 0, sector 0. |
| First byte | At 2,246,615 clocks `$0D0A` reads `$45` (E of Elite) from `$FE84`. At 2,246,633 clocks `$0D1B` stores it at `$0E00`. At 2,314,362 clocks all 512 bytes at `$0E00–$0FFF` match the catalogue because the remaining padding is already zero. The last store completes at 2,319,521. |
| Execute `$.!BOOT` | `53 00 02 21` reads sector 2. Its 14-byte script selects BASIC and chains `$.LOAD` from sectors 449–450. |
| Enter the docked program | `T.CODE` starts in sector 267 (track 26, sector 7). The first visit to `$11E6` at 19,189,400 clocks jumps to `$11FB`. Compare **19,997 bytes** starting at `$11E3` with image offset `$10B00`. |
| Launch | Answer **N** to start with Jameson at Lave. Press **f0**. DFS reads `D.CODE` from sector 198 (track 19, sector 8) over the docked program. At 39,173,186 clocks `$11E3` jumps to `$1201`. Compare **17,437 bytes** at the same RAM address with image offset `$C600`. |

Both complete file comparisons passed at entry in jsbeeb. Later the docked code
alters two bytes in its first sector. Sampling at the status screen is
too late. Breakpoints in the overlapping area should identify the
resident code by its bytes. The processor's ROM bank alone cannot do so.

### Disc read check

After the [native build](#native-board-check), run the [Drive 0 comparison](../../scripts/check-bbc-disc.ts).
It sets write protection in jsbeeb to match the protected original in Dromaios.
Both machines boot the original ROMs. The [8271](../../src/components/devices/specifications/intel-8271.md)
and [drive](../../src/machines/6502/bbc-micro/drive.ts) supply the bytes
to DFS. Neither uses the file list in the laboratory.

```sh
node dist/scripts/check-bbc-disc.js /path/to/jsbeeb
```

Compare CPU state and elapsed clocks at every instruction and check
each peripheral transfer against jsbeeb. In each run restore Dromaios
alone after the 128th data read, with the next byte waiting and its NMI
recognised. Continue against uninterrupted jsbeeb and compare all
32 KiB of RAM at the catalogue, keyboard and program checkpoints.

| Cold boot | Bytes read at `$FE84` | NMIs | Result |
| --- | ---: | ---: | --- |
| BASIC, then `*CAT` | 512 | 515 | First byte at 6,576,563 clocks. Both sectors in RAM at 6,649,465. MODE 7 lists all 26 files. |
| Shift held, then **N** | 30,976 | 31,000 | All 19,997 bytes of `T.CODE` match at entry. After **N**, RAM still agrees at 30,400,002 clocks. |

In [Drive 0](../../src/machines/6502/bbc-micro.md#booting-a-disc-in-drive-0)
load the pinned `elite.ssd`. From a fresh prompt, **\*CAT** reaches the
next prompt at 7,455,678 clocks. Enable **Pause at first stop** and
use **Shift-Break**. Save at **Half a sector**, after the store to
`$0E7F` at 2,263,020 clocks. Follow the remaining stops to **Enter
docked code**. Eject the disc, reload the page and restore. The same
disc and remaining 128 bytes of sector 0 must be available. In Chromium,
the restored run, uninterrupted run and direct Shift-Break produced
identical checkpoints before `JMP $11FB`. Choose **Next stop** to reach
the title screen.

Include `elite.ssd` alongside the four firmware files in
`BBC_MICRO_MEDIA` to run the [lab replay](../../tests/site/bbc-laboratory.test.ts)
with `npm test`. The [controller tests](../../tests/machines/6502/bbc-disc.test.ts)
exercise seek, rotation, missed bytes and error results without external media.

## 5. Fly, fire and recover a checkpoint

Save **Docked** after N at 30,400,002 clocks. View `$87` is `$08` and
the docked flag `$8E` is `$FF`. Save **Flight** after f0 at 46,800,002
clocks. Both bytes are zero, PC is `$1782` and the main loop counter at
`$8A` is `$F6`. Check that it continues changing.

### Two modes in one field

The [split screen][split] uses a 32-column, 31-row CRTC layout starting
at character address `$0C00` (RAM `$6000`). Check registers R0–R13
against `3F 20 2D 24 26 00 1F 22 01 07 20 08 0C 00`. The top 192 lines
use monochrome pixels and the dashboard below uses wider colour pixels.

| Clock | Instruction | Observable effect |
| ---: | --- | --- |
| 46,818,225 | `$1120` | Write `$1E` to system VIA Timer 1 low at `$FE44`. |
| 46,818,233 | `$1125` | Write `$39` to `$FE45`, starting the counter at `$391E`. |
| 46,818,245 | `$112F` | Write `$08` to Video ULA control at `$FE20` for the space view. |
| 46,847,533 | `$1159` | Write `$04` to the same register for the dashboard. |

Trace vertical sync to CA1, then Timer 1 to the second IRQ. Preserve
pixels already scanned when the ULA changes mode. A renderer that uses
one mode for the entire field cannot pass this check.

### A key, a dot and a sound

From **Flight**, run 600,000 clocks with A held and again with no keys.
The coordinates below count from the top left of the active picture.

1. At 47,012,007 clocks `LDX $FE4F` at `$4447` reads `$C1` for A held and
   `$41` for A released. Both reads select row 4, column 1.
2. At 47,017,595 clocks `STA ($07),Y` at `$17F1` changes `$7727` from
   `$00` to `$80`. For (32,191) the byte is
   `$6000 + 23 × 256 + 4 × 8 + 7`. Bit 7 is the leftmost dot.
3. In the completed field around 47,058,000 clocks that dot is white,
   and is black in the idle run. In jsbeeb's 1,024-wide buffer sample (328,462).
   The first sound write is `$BE` at 47,048,915 clocks. Count 19 sound
   writes during the shot and zero during the idle run.
4. At 47,239,979 clocks the same store clears the bit. The idle run
   never wrote that byte. The shot ends at 47,400,002 clocks, PC
   `$285C`, with SHA-256 over `$0000–$7FFF` of
   `24277ffe352989e4e00cee5bc27a27562fe67c9f9e87d42a46e99d8358187eea`.

### Flight check

After the [native build](#native-board-check), run the
[flight comparison](../../scripts/check-bbc-flight.ts) with the same
write-protected disc as the read check.

```sh
node dist/scripts/check-bbc-flight.js /path/to/jsbeeb
```

The check takes jsbeeb’s completed field before the display buffer is
cleared. It discards the border and duplicate scanlines, keeping **512 × 248**
RGB dots. Compare every dot at the title, docked view, flight and in
each of 15 fields during the shot. Compare CPU registers, flags, clocks,
all RAM and the ordered sound writes at the observation points. Check
the complete D.CODE payload at launch before allowing the jump.

Restore **Flight** for each held key. At the end of the same 600,000-clock
interval, compare the picture and RAM with jsbeeb. These bytes help
identify the different responses.

| Hold | RAM byte | First key | Second key |
| --- | --- | ---: | ---: |
| Space or slash | `$007D` | `$0E` | `$0A` |
| Comma or full stop | `$008D` | `$01` | `$81` |
| S or X | `$007B` | `$80` | `$00` |

In the [browser](../../src/machines/6502/bbc-micro.md#flying-from-lave),
**Idle replay** from **Flight** leaves the dot black. At **Laser on
screen** the same dot is white at 47,058,002 clocks. Save here, continue
to **End of shot**, reload the page and restore. In Chromium both runs
produced identical CPU and device state, RAM, canvas pixels and all
**8,208** remaining samples at 48 kHz. Enable Normal speed and Sound for
both runs. The cross-emulator comparison checks the timestamped register
writes. The sample comparison checks Dromaios against its own replay.

Also hold Space and comma together during free flight. Verify the speed
increases, then move focus away and check that all switches open. The
[video tests](../../tests/machines/6502/bbc-video.test.ts) exercise
mid-byte palette writes, fetches overlapping CPU stores and a restore
between the halves of a 1 MHz character without external media.

## 6. Save a changed commander and start again

Use a fresh writable copy. From **Docked** buy one tonne of food for
3.6 Cr, then save as **BEEB**. This distinguishes a successful load from
a new commander with a familiar name. The following reference schedule
uses units of 100,000 clocks. Each pair gives time pressed and released.

| Action | Keys and budgets |
| --- | --- |
| Buy food and return to status | f1 (2,6), 1 (2,6), Return (2,35), f8 (2,10) |
| Save commander | @ (2,6), 2 (2,6), B E E B (each 1.4,1.2), Return (2,6), 0 (2,120) |
| Cold boot the export | Hold Shift as before. At the title use Y (2,12), 1 (2,6), B E E B (each 1.4,1.2), Return (2,6), 0 (2,70), Space (2,8), f9 (2,8). |

DFS writes the catalogue with `4B 00 00 22`, then the data with
`4B 2D 01 21`. Compare the export with the zero-extended original.
Only sectors **0, 1 and 451** changed. The new entry `E.BEEB` is 256
bytes at track 45, sector 1, image offset `$1C300`. This is the first
sector beyond the original file. At 44,040,000 budgeted clocks the
directory entry was already present but the sector was still zero.
Require the data transfer to finish before accepting the export.

| [Commander data][save] | Live RAM | Offset within file | Before → after |
| --- | --- | --- | --- |
| Cash in tenths of a credit, high byte first | `$0361–$0364` | `$09–$0C` | `00 00 03 E8` → `00 00 03 C4` |
| Food in hold | `$036F` | `$17` | 0 → 1 |
| Food on market | `$038D` | `$35` | 16 → 15 |

### Commander check

Run the [commander comparison](../../scripts/check-bbc-commander.ts)
after the [native build](#native-board-check). It uses the original
disc in memory and needs no existing save.

```sh
node dist/scripts/check-bbc-commander.js /path/to/jsbeeb
```

Compare CPU state, clocks and all RAM at each input boundary. Match
the clocks, instructions and values of the controller writes and
result reads with jsbeeb. The 768 stores to `$FE84` supply the two
catalogue sectors and one data sector in that order. On the protected
original DFS instead reads `$12` on clock 43,662,125. Its retries
leave both images unchanged.

| Stop on the writable copy | Board clock | Observation |
| --- | ---: | --- |
| Catalogue on disc | 43,742,673 | DFS reads success for the first two sectors. The data sector still contains zeroes. |
| Cash to disc | 46,309,789 | The store at `$0D1A` supplies `$C4` from the commander's cash balance. |
| Half written | 46,324,764 | 128 bytes have reached the surface. The 129th is in the shifter and the 130th in the host register. |
| Write complete | 46,341,580 | `$ACAA` reads result zero after the CRC and trailing byte. |
| BEEB saved | 52,540,002 | The restarted and uninterrupted runs match in all state. Export the SSD here. |

The full 204,800 bytes match [jsbeeb's export][disc], SHA-256
`6976334a81b49ead6458a009eebce7e94c828266d063ad242b7464839a25fe8b`.
The new sector's SHA-256 is
`aff8c270867c7f17f6aecbef92ecf9c9d5d28865718ebb5d23f8c6c8254cb62a`.
Cold-boot that export on both machines. The extra catalogue entry
moves the first `T.CODE` instruction to 19,189,784 clocks and the
title stop to `$184F`. At 35,640,407 clocks all 256 bytes match RAM
at `$0B00`. The first 75 then match `$0358–$03A2`. The name at
`$0350` comes from the filename. Compare all 126,976 dots of the
**BEEB** status screen at Lave with **96.4 Cr** at 38,240,002 clocks
and the **one tonne of food** inventory at 39,240,002.

In the [laboratory walkthrough](../../src/machines/6502/bbc-micro.md#saving-a-commander)
save **Half written**, finish the write and export. Reload the page
and restore that checkpoint. Check write permission and the byte count
before continuing. Both Chromium downloads matched the native export
byte for byte. Reinserting the download as a protected disc reproduced
the file buffer, status and inventory. The [drive tests](../../tests/machines/6502/bbc-disc.test.ts)
also use a varying byte pattern to catch a shifted or lost byte where
the commander file has trailing zeroes.

The [file-stop replay](../../src/machines/6502/bbc-micro.md#follow-one-tonne-of-food)
uses the same purchase. At 46,311,197 clocks the 6502 has supplied the
food byte to the controller, but SSD `$1C317` still holds zero. Check
that the write stop waits for the surface change. The two bytes pending
at **Half written** stop at 46,324,852 and 46,324,979 clocks on both
sides of a browser reload. The [lab test](../../tests/site/bbc-laboratory.test.ts)
also restores a checkpoint at 35,610,692 clocks during the cold load,
with the food byte in A. The RAM link must appear only after the store
18 clocks later. These are Dromaios instruction boundaries. The
independent comparison checks the controller traffic and exported SSD.

### Interrupted commander writes

The same [commander comparison](../../scripts/check-bbc-commander.ts)
stops both boards at the end of each recording. The 8271 can still be
busy after a complete sector. Wait for the trailing byte at position
305 in the [write pipeline](../../src/components/devices/specifications/intel-8271.md#writing-ahead-of-the-head).
The CPU pauses at the next instruction boundary. The first two records
share a command and a result. The third ends 89 clocks before DFS
reads the result at `$ACAA`.

At each boundary compare all 204,800 bytes with `toSsdOrDsd` on the
running jsbeeb drive. Cold-boot each image separately on both machines
with the same Shift interval. The prefixes identify the SHA-256 digests
checked by the [laboratory test](../../tests/site/bbc-laboratory.test.ts).

| Sector | Clock | Changed bytes | SHA-256 prefix | Cold boot |
| ---: | ---: | ---: | --- | --- |
| 0 | 43,702,902 | 67 | `536008a3c574` | MODE 7 screen RAM contains `File not found`. The original `$.!BOOT` data survives at sector 2 but the active catalogue now calls it `B.Elite`. |
| 1 | 43,742,582 | 87 | `34553de6231f` | The count rises from 26 to 27 and `$.!BOOT` is visible. The 256-byte record returned to `$0B00` is all zeroes. |
| 451 | 46,341,491 | 31 | `6976334a81b4` | The SSD already matches the final export. The file loads and passes both commander screens. |

On the last two discs check the first `BNE` at `$38CC` at 35,644,772
clocks. The comparison at `$38C9` tests the calculated byte in A against
`$11D4`. For the empty record A is `$49` and the stored byte is zero.
Expect `$38C6` three clocks later and another visit to `$38CC` at
35,645,745. At 37,240,001 clocks the disk access menu is still on
screen. All 126,976 dots agree with jsbeeb. The finished record gives
`$9F` in both places. The branch falls through to `$38CE` in two clocks.

At 46,324,764 clocks during the **save**, take a Dromaios checkpoint
and a separate jsbeeb processor snapshot including the drive. Finish
both runs, restore each snapshot in its own emulator and repeat to the
52,540,000 clock budget. Check the CPU, all 32 KiB of RAM and the SSD
at 52,540,002 clocks. Also compare both complete Dromaios snapshots.

There is a trap in comparing the payload alone. At **Half written**,
the last 128 bytes of both the commander record and the old sector are
zero. The raw FM data already matches the finished record. In jsbeeb
inspect sector 1 in `disc.getTrack(false, 45).findSectors()`. Its
`hasDataCrcError` is true, so the sector reader withholds `sectorData`.
Read the 256 bytes at `dataPosBitOffset` directly from the track to
compare them. Both the continuous run and the restored run have 126
more stores to `$FE84` at `$0D1A`, from clocks 46,324,891 to 46,340,891.
Two bytes were already in the controller. At 46,341,491 the CRC is
valid on both runs. This check is separate from Elite's own checksum
on the commander.

In the [browser replay](../../src/machines/6502/bbc-micro.md#interrupt-the-save),
export the second image while sector 451 is half written and again
after it finishes. Both retain an empty sector 451. After a page
reload restore **Half written**. Check the same completion clock and
31 changes, including those before the checkpoint. The three historical
downloads and the replayed final download all matched jsbeeb.
An older checkpoint without the overwritten bytes also reproduced the
SSD. Its change list covers only the part observed since restore.
The [Drive 0 inspector](../../site/interactive/bbc-sector-writes.ts)
keeps completed boundaries separately from the live byte stream. SSDs
do not encode a torn CRC or a damaged track.

## The Hobbit

Use the [archive's HOB-L disc](https://bbcmicro.co.uk/game.php?id=1681),
`Disc094-HobbitSTT.ssd`, 204,800 bytes, SHA-256
`34908c74f714be36ba10b8f3f5eff95322ddc2385ad92f0bc845e0b3070ad651`.
The [comparison](../../scripts/check-bbc-hobbit.ts) takes the pinned
jsbeeb checkout, that SSD and optionally a new path for the exported
tape. Run it after the [native build](#native-board-check).

```sh
node dist/scripts/check-bbc-hobbit.js /path/to/jsbeeb /path/to/hobbit.ssd HILLS.uef
```

Both boards cold-boot with the disc write-protected. Compare clocks,
registers and all 32 KiB of RAM at every key transition. Compare the
480 × 500 MODE 7 dots with the completed jsbeeb field at each scene,
including the title mosaics and the two coloured text windows. With
the scripted key timings the following observations repeat.

| Board clock | Observation |
| ---: | --- |
| 29,000,001 | In the hall Gandalf gives the player a map. |
| 36,800,002 | `INVENTORY` lists the map. |
| 45,800,000 | `OPEN CHEST` succeeds and Gandalf goes east. |
| 56,600,001 | `EAST` reaches the hills. Gandalf takes back the map. |
| 435,400,000 | The motor is off and the game reports a successful save. |

`SAVE` asks for a name. Enter `HILLS`. The game calls OSBPUT at
`$0763` for 3,623 bytes, taken in order from `$35BE–$35D5`,
`$24B8–$2A0D`, `$326A–$355A` and `$2AB8–$307F`. Check the 14 full
blocks of 256 bytes and the last 39 bytes against RAM. Compare each
block from sync through both CRCs with jsbeeb's writes to `$FE09`.
The scripted export is 4,273 bytes, SHA-256
`c99125119dd658b2609040f24e7229f1e713a22187612e015b92c80e76500eae`.
Manual key timing can change the carrier lengths.

Start both boards again from the original SSD. Mount the exported UEF,
choose `LOAD` and supply the same name. The first block includes the
byte at file offset 10. Follow it through the
[three laboratory stops](../../src/machines/6502/bbc-micro.md#the-hobbit-from-disc-to-tape).

| Stop | Store | $35C8 | $00C8 |
| --- | --- | --- | --- |
| Hills from tape | $0737 | $04 | $44 |
| Hills in zero page | $0709 | $44 | $04 |
| Hills back in workspace | $0706 | $04 | $04 |
| One step later | $0709 | $04 | $44 |

At 264,800,003 clocks all 3,623 bytes match the four ranges above.
If paused elsewhere the first 24 may be at `$00BE–$00D5` instead.
`LOOK` shows the hills and Gandalf with the map. `INVENTORY` is empty.

Repeat from serialised checkpoints in the eighth block, after 2,160
recorded frames and partway through playback of the same block.
Compare the complete resumed machine with the uninterrupted run.

In Chromium the recording resumed after a page reload at 1,861 frames.
Both emulators cold-booted and loaded that download. In jsbeeb, tracing
the stores through the pointer at `$008A` at instruction `$0737` gave
the four address ranges above in order. The 3,623 bytes had SHA-256
`6e1c28d47b4416bf5b5fea44bbffbc819eab0cf7501670c1ca9383f1e7f933be`
in both runs. Restoring **Hills from tape** after a second page reload
reproduced the last two stops with identical state and clocks.

[service]: https://acorn.huininga.nl/pub/docs/manuals/Acorn/BBC%20B/BBC%20Microcomputer%20Service%20Manual.pdf
[dfs]: https://chrisacorns.computinghistory.org.uk/docs/Acorn/Manuals/Acorn_DiscSystemUG.pdf#page=81
[irq]: https://www.modelb.bbcmicro.com/tech-6502interrupts.html
[ref]: https://github.com/mattgodbolt/jsbeeb/tree/3e4fb79f160f8edbf4b89030672b7ef10143d4a7
[models]: https://github.com/mattgodbolt/jsbeeb/blob/3e4fb79f160f8edbf4b89030672b7ef10143d4a7/src/models.js
[image]: https://github.com/mattgodbolt/jsbeeb/blob/3e4fb79f160f8edbf4b89030672b7ef10143d4a7/public/discs/README.elite
[bench]: https://github.com/mattgodbolt/jsbeeb/blob/3e4fb79f160f8edbf4b89030672b7ef10143d4a7/src/benchmark-machine.js
[keys]: https://github.com/mattgodbolt/jsbeeb/blob/3e4fb79f160f8edbf4b89030672b7ef10143d4a7/src/keymap.js
[runner]: https://github.com/mattgodbolt/jsbeeb/blob/3e4fb79f160f8edbf4b89030672b7ef10143d4a7/src/test-machine.js
[cpu]: https://github.com/mattgodbolt/jsbeeb/blob/3e4fb79f160f8edbf4b89030672b7ef10143d4a7/src/6502.js
[fdc]: https://github.com/mattgodbolt/jsbeeb/blob/3e4fb79f160f8edbf4b89030672b7ef10143d4a7/src/intel-fdc.js
[disc]: https://github.com/mattgodbolt/jsbeeb/blob/3e4fb79f160f8edbf4b89030672b7ef10143d4a7/src/disc.js
[tape]: https://github.com/mattgodbolt/jsbeeb/blob/3e4fb79f160f8edbf4b89030672b7ef10143d4a7/src/tapes.js
[elite]: https://github.com/markmoxon/elite-source-code-bbc-micro-disc
[split]: https://elite.bbcelite.com/deep_dives/the_split-screen_mode.html
[save]: https://elite.bbcelite.com/deep_dives/commander_save_files.html
