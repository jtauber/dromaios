# Sinclair ZX Spectrum 48K reference audit and acceptance specification

The first milestone is a PAL 48K Spectrum that boots its own ROM, accepts
the five keystrokes for `PRINT 6*7` and displays **42**. The second is a
stored program that survives a trip through the cassette sockets. Both
should work headlessly and in the laboratory.

**Audit result.** The existing Dromaios [Z80](../../src/components/cpus/specifications/z80.md)
ran the ROM and printed 42 in a temporary test harness. An independent
simulator supplied the interrupt schedule. The cassette round trip ran in
that simulator alone. The Spectrum board, ULA and laboratory remain to be built.

## Selected hardware and references

Use the UK 48K rubber-key machine with Issue 3 keyboard and EAR behaviour,
a 3.5 MHz Z80A, 16 KiB ROM and 48 KiB RAM. The uncommitted logic array
(ULA) shares the lower 16 KiB of RAM with the CPU. It reads the display,
scans the keyboard under CPU control, drives the border and speaker and
connects the cassette sockets. Keep 128K paging, AY sound, joysticks and
expansion interfaces out of this first configuration.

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
Keep it locally as `media/spectrum/48.rom`. The future chapter should
declare it as an [external image](../../src/machines/rom-image.ts).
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
The [keyboard circuit](#2-run-basic-on-the-machines-own-clock) below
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

| Reference schedule | Instructions before first IRQ | First visit to `$15D4` | Instructions before IRQ 65 |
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

At IRQ 65 all 49,152 RAM bytes matched in the nominal replay. With
contention, one byte differed. The previous interrupt’s `PUSH AF` left
`$54` at `$FF44` in Dromaios and `$5C` in SkoolKit. This is
[unmodeled F bit 3](../../src/components/cpus/specifications/z80.md#flags-distinguish-parity-from-overflow).
The refresh register also diverged. At `$1303` the contended reference
spent 9,765 extra four-clock cycles in HALT. Advancing the low seven bits
of Dromaios’s final R (`$5F`) that many times gives the reference `$04`.
These counts describe the probe. A native machine must generate its own
interrupts, including when the CPU is waiting.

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

The [composition parser](../../src/machines/language/composition.ts)
accepted direct Z80 RAM but rejected separate probes for `map`, `ports`
and `clock cpu 3.5 MHz`. The [generator](../../scripts/compile-composition.ts)
uses exact port matches and gives only the 8088 a 16-bit range check.
The [Z80 port interface](../../src/components/cpus/specifications/z80.md#port-input-and-output)
already passes the full address. Preserve that address through the binding.

Start with a [literate machine](definitions.md) mapping ROM at
`$0000–$3FFF` and RAM at `$4000–$FFFF`. Verify writes on both sides of
the boundary and at `$FFFF`. A write to `$3FFF` leaves ROM unchanged.
Decode **every even port** at the ULA, including `$07FE` and an alias
such as `$0700`. Odd ports initially read
`$FF` and ignore writes. The output latch holds border bits 0–2, MIC
bit 3 and speaker bit 4. Keep these rules in a [device chapter](../devices/literate-specifications.md).
Reproduce the interrupt-free control run. Confirm a CPU reset preserves
RAM and a fresh power-on restores the initial machine.

Use the same physical RAM for CPU and display. For a dot `(x,y)` measured
from the top left of the 256 × 192 picture, let `column = x >> 3`.

```text
bitmap    = $4000 + ((y & $C0) << 5) + ((y & 7) << 8) + ((y & $38) << 2) + column
bit       = 7 - (x & 7)
attribute = $5800 + 32 * (y >> 3) + column
```

Check the first bytes of rows 0, 1, 8 and 64 at `$4000`, `$4100`,
`$4020` and `$4800`. The last dot uses `$57FF` bit 0 and `$5AFF`.
Set `$4000 = $80` and `$5800 = $CA`. Expect bright red at (0,0) and
bright blue at (1,0). The [attribute][colour] selects FLASH with bit 7
and BRIGHT with bit 6.
With the clock running, FLASH swaps ink and paper after 16 frames and
swaps them back after 32, leaving both RAM bytes untouched.

### 2. Run BASIC on the machine’s own clock

Declare nominal instruction and interrupt T-states in the Z80 chapter.
Test taken and untaken branches, prefixes, repeating and final block
iterations, EI inhibition, 13-clock IM 1 entry and four-clock HALT waits
with refresh. Keep [existing CPU checks](../../tests/components/cpus/z80/interrupts.test.ts)
and distinguish an idle period from executing another HALT instruction.

Use 224 T-states per line and 312 lines per frame, or 69,888 T-states.
Assert INT for the first 32 T-states, sample it at CPU boundaries and let a
masked pulse expire. Preserve overshoot into the next frame. The ULA keeps
time during DI and HALT. Only the ROM advances `FRAMES`. Compare with the
nominal schedule first. Later test contention in `$4000–$7FFF` and I/O,
starting with the six-clock delay at frame position 14,335. Floating bus
reads and mid-line border effects need separate evidence.

At `$0296` expect `IN A,(C)` to scan `FEFE FDFE FBFE F7FE EFFE DFFE BFFE 7FFE`
in order. Each zero on A8–A15 selects a half-row. AND the five active-low
key columns across selected rows. Bits 5 and 7 read high. With no tape,
approximate settled Issue 3 EAR on bit 6 from output bit 4. Check `$BF`
with no keys and the white border latch, then `$BC` at `$5FFE` for Symbol
Shift + P. Replay the five keystrokes above using only switch changes.
Check the three display hashes and verify the 4’s dot at (4,1) comes from
`$4100 = $08` and `$5800 = $38`.

### 3. Use the laboratory

Run the same board under the shared execution, memory, watch and checkpoint
tools. Show the Z80 registers, current instruction, ULA latch, selected
keyboard rows and frame position. Link an inspected pixel to both RAM bytes.
Restore a checkpoint from before P, catch the read of `$BE` at `$DFFE`
and follow the edit line into the result. Release host keys on focus loss.
Check [BEEP](https://worldofspectrum.org/ZXBasicManual/zxmanchap19.html)
with `BEEP 1,0`. Compare speaker transitions and remaining samples after
restoring mid-tone. Browser refresh, mute and Run speed must leave guest
time and output at a chosen stop unchanged.

### 4. Save, export and load through the cassette sockets

Repeat the reference save and compare the entire TAP above. On a fresh
boot reproduce both the successful load and the corrupt-checksum failure.
Reject a truncated TAP before playback. For standard-speed playback use
8,063 header or 3,223 data pilot pulses of 2,168 T-states, sync pulses of
667 and 735, then two pulses of 855 for zero or 1,710 for one. Let the ROM
measure the edges and decide whether the data is valid.

Borrow the [CoCo transport](../../src/components/devices/specifications/coco-cassette.md)
controls where useful. Preserve the tape, position within a pulse, signal
level and partial recording across a checkpoint. Restore halfway through
both SAVE and LOAD and repeat the comparisons. A TAP preserves blocks.
Custom timings and analogue recordings require other media formats.

For the first independent software check, try Sinclair’s
[Horizons starter cassette][horizons]. Pin the image and verify its block
format before adopting it. Use `LOAD "sideb"`, select **Thro’ the Wall**
and compare bat motion with no key held and with a movement key held from
the same checkpoint. This is a proposed follow-up, still untested.

[service]: https://oldcrap.org/wp-content/uploads/2023/04/sinclair-zx-spectrum-service-manual.pdf
[memory]: https://worldofspectrum.org/ZXBasicManual/zxmanchap24.html
[variables]: https://worldofspectrum.org/ZXBasicManual/zxmanchap25.html
[colour]: https://worldofspectrum.org/ZXBasicManual/zxmanchap16.html
[hardware]: https://worldofspectrum.org/faq/reference/48kreference.htm
[skoolkit]: https://pypi.org/project/skoolkit/10.0/
[commands]: https://skoolkit.ca/docs/skoolkit/commands.html#tap2sna-py
[rom]: https://skoolkit.ca/disassemblies/rom/
[interrupt]: https://skoolkit.ca/disassemblies/rom/hex/asm/0038.html
[tap]: https://worldofspectrum.org/faq/reference/formats.htm
[tape]: https://sinclair.wiki.zxnet.co.uk/wiki/Spectrum_tape_interface
[horizons]: https://s3.eu-west-2.amazonaws.com/media.lostretrotapes.com/lostretrotapes/content/2023/01/07185019/horizons-tape.pdf
