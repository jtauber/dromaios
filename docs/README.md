# Documentation

Dromaios documentation covers the platform's design, implemented CPU behavior,
small example programs, and machine definitions. For setup and test commands,
see the [development instructions](../README.md#development).

## Design and scope

- [Project roadmap](../ROADMAP.md): development stages and review points.
- [Architecture](architecture.md): component responsibilities, execution and
  inspection boundaries, and the implementation language.
- [Web design and site structure](web-design.md): proposed sitemap, shared
  exploration workspace, detailed software-guide layouts, visual direction,
  and website delivery steps.
- [Pedagogical explorations](pedagogy.md): teaching principles, reusable
  instruments, and learning milestones from arithmetic to detailed software guides.
- [CPU scope](cpus/scope.md): intended CPU targets, existing reference work,
  and the reasons for testing generalizations across three architectures.
- [CPU implementation coverage](cpus/coverage.md): literate authoring progress,
  source footprint, supported forms, features, and remaining gaps.
  The [68000 count audit](cpus/68000/opcode-count.md) details its denominator.
- [Machine parity](machines/parity.md) compares working software and
  laboratory tools with each original Dromaios emulator.
- [Filesystem inspection](machines/filesystem-inspection.md) compares disk
  inspectors, file-aware stops and opportunities to share code across laboratories.
- [Literate CPU language](cpus/literate-specifications.md): authoritative syntax
  reference and guidance for executable Markdown specifications.
- [CPU implementation guide](cpus/implementation.md): source map, generation
  pipeline, shared runtimes, opcode helpers, and contributor workflow.
- [Instruction representation contract](cpus/instruction-semantics.md): typed
  data, capture scopes, ordered effects, validation, and
  [generated explanations](cpus/semantic-examples.md).
- [CPU language design](cpus/design.md): enduring rationale and open work on
  reusable libraries, future processors, component interfaces, and further outputs.
- [Boundary probes](cpus/boundary-probes.md): difficult ordering/failure cases
  and acceptance traces for future 6507 and 4004 models.

## CPU models

- [Intel 8008](../src/components/cpus/specifications/8008.md)
- [Intel 8080](../src/components/cpus/specifications/8080.md)
- [MOS 6502](../src/components/cpus/specifications/6502.md)
- [MOS 6510](../src/components/cpus/specifications/6510.md)
- [Motorola 6800](../src/components/cpus/specifications/6800.md)
- [Motorola 6809](../src/components/cpus/specifications/6809.md)
- [Zilog Z80](../src/components/cpus/specifications/z80.md)
- [Intel 8088](../src/components/cpus/specifications/8088.md)
- [Motorola 68000](../src/components/cpus/specifications/68000.md)
- [Sharp SM83](../src/components/cpus/specifications/sm83.md)

All ten are complete executable specifications. Each keeps its stored state,
initialization, snapshots, execution records, unsupported-instruction policies,
reset contract, and hardware references alongside the formal definitions.
Coverage stays in the combined tracker, while program behavior and acceptance
criteria belong with the examples. Chapters retain pinned reference comparisons
and their limitations alongside hardware sources. Some earlier reference
repositories are private; their GitHub links require access.

## CPU examples

Each specification defines its program, initial state, expected records, and
acceptance checks, and links to its model contract, machine definition, and tests.
The arithmetic examples provide a starting point for following execution.

| CPU | Arithmetic | Register pairs | Stack | Addressing | Transfers | Control flow |
| --- | --- | --- | --- | --- | --- | --- |
| Intel 8008 | [Load, add, and store through H:L](cpus/8008/examples/arithmetic.md); [carry, borrow, and logic](cpus/8008/examples/alu.md); [rotations, carry, and restart calls](cpus/8008/examples/carry.md) | — | [Nested calls and circular address registers](cpus/8008/examples/stack.md) | — | [Copying bytes and changing H:L](cpus/8008/examples/transfers.md) | [Conditional loop and subroutine](cpus/8008/examples/control-flow.md) |
| Intel 8080 | [Add one in A (browser lesson)](cpus/8080/examples/add-one.md); [load, add, and store](cpus/8080/examples/arithmetic.md); [carry, borrow, and logic](cpus/8080/examples/alu.md); [rotates and carry](cpus/8080/examples/rotates.md); [packed-decimal addition](cpus/8080/examples/decimal.md) | [HL and register views](cpus/8080/examples/register-pairs.md) | [Save and restore BC](cpus/8080/examples/stack.md); [A and flags (PSW)](cpus/8080/examples/psw.md) | [Memory through HL](cpus/8080/examples/addressing.md) | [A working register (browser lesson)](cpus/8080/examples/register.md); [registers, memory, and exchanges](cpus/8080/examples/transfers.md) | [Instructions and PC (browser lesson)](cpus/8080/examples/program.md); [edit an operand (browser lesson)](cpus/8080/examples/change-program.md); [choose a jump destination (browser lesson)](cpus/8080/examples/jump.md); [repeat with a backward jump (browser lesson)](cpus/8080/examples/loop.md); [leave a loop using carry (browser lesson)](cpus/8080/examples/conditional-loop.md); [count down using zero (browser lesson)](cpus/8080/examples/countdown.md); [compare with a target (browser lesson)](cpus/8080/examples/comparison.md); [loop and subroutine](cpus/8080/examples/control-flow.md); [counted loop](cpus/8080/examples/counted-loop.md) |
| MOS 6502 | [Load, add, and store](cpus/6502/examples/arithmetic.md); [decimal carry and borrow](cpus/6502/examples/decimal.md); [shifts and memory counters](cpus/6502/examples/shifts.md) | — | [Save and restore A](cpus/6502/examples/stack.md); [status preservation and indirect dispatch](cpus/6502/examples/status.md) | [Zero page](cpus/6502/examples/addressing.md); [indexed buffer processing](cpus/6502/examples/buffer.md) | — | [Counted loop](cpus/6502/examples/counted-loop.md); [nested subroutines](cpus/6502/examples/subroutines.md); [comparisons and flags](cpus/6502/examples/flags.md) |
| Motorola 6800 | [Load, add, and store](cpus/6800/examples/arithmetic.md); [logic and bit tests](cpus/6800/examples/logic.md); [signed word transformation](cpus/6800/examples/word-transform.md); [decimal addition and stack inspection](cpus/6800/examples/decimal.md) | — | [Nested calls and saved accumulators](cpus/6800/examples/stack.md) | [Addressing, carry, and borrow](cpus/6800/examples/addressing.md) | — | [Counted loop](cpus/6800/examples/counted-loop.md) |
| Motorola 6809 | [Load, add, and store](cpus/6809/examples/arithmetic.md); [sum of squares with stack locals](cpus/6809/examples/sum-of-squares.md) | — | [Two stack pointers](cpus/6809/examples/stack.md) | [Configurable direct page](cpus/6809/examples/addressing.md); [Indexed word copy](cpus/6809/examples/indexed-copy.md) | [Word addition through nested calls](cpus/6809/examples/word-addition.md) | [Counted loop](cpus/6809/examples/counted-loop.md) |
| Zilog Z80 | [Arithmetic and 8080 comparison](cpus/z80/examples/arithmetic.md); [two-byte checksum](cpus/z80/examples/checksum.md); [decimal total and alternate banks](cpus/z80/examples/decimal-total.md) | — | [Bit counting and nested calls](cpus/z80/examples/bit-count.md) | [Indexed buffer and block search](cpus/z80/examples/indexed-buffer.md) | [Buffer fill and readback](cpus/z80/examples/transfers.md) | [Counted loop](cpus/z80/examples/counted-loop.md) |
| Intel 8088 | [Word arithmetic and segmented addressing](cpus/8088/examples/arithmetic.md); [signed word transformation](cpus/8088/examples/word-transform.md) | — | — | — | [Byte and word registers](cpus/8088/examples/transfers.md) | [Loop with nested calls](cpus/8088/examples/control-flow.md) · [Masked word sum](cpus/8088/examples/word-sum.md) · [Segmented decimal buffer](cpus/8088/examples/decimal-buffer.md) |
| Motorola 68000 | [Long arithmetic and physical addressing](cpus/68000/examples/arithmetic.md); [immediate arithmetic and logic](cpus/68000/examples/alu.md); [word-buffer sums](cpus/68000/examples/word-sum.md); [masked buffer merge](cpus/68000/examples/logic.md); [word classification and multi-precision negation](cpus/68000/examples/unary.md); [packed samples and multi-word shifts](cpus/68000/examples/shifts.md); [register and byte bitmaps](cpus/68000/examples/bits.md); [multiword arithmetic and buffer comparison](cpus/68000/examples/extended.md); [decimal pipeline and status control](cpus/68000/examples/decimal-pipeline.md) | — | [Stack frames and register lists](cpus/68000/examples/stack-frame.md) | [Mixed-size transfers and effective addresses](cpus/68000/examples/addressing.md); [ROM boot and mapped memory](cpus/68000/examples/rom-boot.md) | [Data registers and quick immediates](cpus/68000/examples/transfers.md) | [Buffer processing through nested calls](cpus/68000/examples/control-flow.md) |

A dash means there is no separate example for that topic. Supported instructions
and processor features are tracked in the coverage document.

The [8080 port-output](cpus/8080/examples/output.md) and
[68000 ROM-output](cpus/68000/examples/output.md) examples send the same short
message through a shared device, using port and memory-mapped connections.
The [8080 echo](cpus/8080/examples/echo.md) and [68000 echo](cpus/68000/examples/echo.md)
examples add polling and consuming input reads with the same devices.

## Devices

- [Literate device specifications](devices/literate-specifications.md): executable
  state, register operations, and generated device APIs.
- [Intel 8253](../src/components/devices/specifications/i8253-counter.md): shared
  binary counter specification for XT timer, refresh, and speaker signals.
- [Intel 8237A](../src/components/devices/specifications/i8237a.md): DMA register
  pairs, masks, terminal count, and single read/write/verify transfer accounting.
- [Intel 8259A](../src/components/devices/specifications/i8259a.md): the XT's
  single interrupt controller, priorities, masking, acknowledgement, and EOI.
- [Intel 8255A](../src/components/devices/specifications/i8255a.md): mode-0
  parallel ports, directions, and port-C bit set/reset.
- [IBM XT keyboard](../src/components/devices/specifications/ibm-xt-keyboard.md):
  scan-code reception, receiver clear, and the explicit reset-pulse profile.
- [IBM XT system control](../src/components/devices/specifications/ibm-xt-system-control.md):
  parity/channel-check latches and NMI enable.
- [IBM XT diskette adapter](../src/components/devices/specifications/ibm-xt-diskette.md):
  command/result phases, IRQ6, timed seeks and channel 2 transfers.
- [IBM XT fixed disk adapter](../src/components/devices/specifications/ibm-xt-fixed-disk.md):
  six-byte commands, sense data, IRQ5 and channel 3 transfers.
- [IBM CGA](../src/components/devices/specifications/ibm-cga.md): text registers,
  scan/status timing, RGBI attributes, cursor, and saved blink phase.
- [MC6850 polling profile](../src/components/devices/specifications/mc6850-polling.md):
  the first 88-2SIO serial channel's chip behavior and explicit fidelity limits.
- [Apple II keyboard](../src/components/devices/specifications/apple2-keyboard.md):
  character/strobe latch, guest acknowledgement, aliases, and paced host input.
- [Apple II video](../src/components/devices/specifications/apple2-video.md): display
  switches, text attributes, and low- and high-resolution graphics decoding.
- [MOS 6522 VIAs](../src/components/devices/specifications/mos-6522.md) cover
  port directions, control inputs, timers and IRQ on the BBC Micro and 1541.
- [BBC Micro video](../src/components/devices/specifications/bbc-video.md) follows
  6845 timing, interlace, hardware scrolling and the Video ULA’s bitmap output.
- [SN76489](../src/components/devices/specifications/sn76489.md) explains the
  write strobe, three tones, noise feedback and attenuation.
- [Intel 8271](../src/components/devices/specifications/intel-8271.md) follows
  drive selection, seek timing and sector reads and writes through the 6502’s NMI input.
- [BBC Micro serial interface](../src/components/devices/specifications/bbc-serial.md)
  connects the serial ULA and MC6850 to the cassette recorder.
- [Byte input](devices/byte-input.md): a pending-byte latch, readiness, consuming
  reads, host offers, and detached inspection.
- [Byte output](devices/byte-output.md): a write-only register, host notifications,
  detached inspection, and device reset.

## Execution support

- [CPU runner](runtime/runner.md): bounded execution, completion and stopping
  rules, retained records, and CPU-specific result types.
- [Serial sessions](runtime/serial-session.md): tape/keyboard queues, raw output,
  bounded batches, STOP/resume, and reset/reload for generated machines.

## Machine definitions

- [Nintendo Game Boy](../src/machines/sm83/game-boy.md) follows the SM83 from
  cartridge entry through the first movement in *Tetris*. Use the
  [laboratory](../src/machines/sm83/game-boy.md#using-the-laboratory)
  to replay one press of Left from a saved first piece. The
  [reference audit](machines/game-boy.md#3-draw-and-move) compares the
  rendered pictures and explains how LCD timing affects piece selection.
- [Nintendo Game Boy Color](../src/machines/sm83/game-boy-color.md) explains
  how a cartridge selects RAM banks and changes CPU speed. The
  [reference audit](machines/game-boy-color.md) follows the first bank
  changes in *Pokémon Gold* and *Crystal*.
- [Sinclair ZX Spectrum 48K](../src/machines/z80/spectrum-48k.md) follows the
  first screen and five keystrokes through the Z80, ULA and Sinclair BASIC.
  Try the [laboratory](../src/machines/z80/spectrum-48k.md#using-the-laboratory)
  or compare the result with the [reference audit](machines/zx-spectrum-48k.md).
- [IBM PC/XT target](machines/pc-xt.md): pinned dromaios-pc audit, selected XT
  firmware and hardware, and acceptance from ROM BASIC to DOS on floppy and fixed disk.
- [IBM PC/XT with fixed disk](../src/machines/8088/pc-xt-fixed.md):
  the 5000059 option ROM, partitioning and a native boot from C.
- [IBM PC/XT machine](../src/machines/8088/pc-xt.md): executable firmware map
  and native startup through POST, empty-drive bootstrap, and ROM BASIC keyboard input.
- [XT keyboard-interrupt example](../src/machines/8088/xt-keyboard.md): an
  executable 8088 composition with native PIC/PPI wiring and IRQ1 handling.
- [XT timer and device-clock example](../src/machines/8088/xt-timer.md):
  integer oscillator phase, PIT wiring, and native IRQ0 acceptance.
- [XT refresh example](../src/machines/8088/xt-refresh.md): timer-to-DMA requests,
  timed bus grants, automatic reload, and saved continuation.
- [TRS-80 Color Computer target](machines/coco.md): selected first configuration,
  pinned dromaios-coco audit, real-ROM comparison, and acceptance checks.
- [Macintosh 128K acceptance](machines/mac-128k.md) compares the boot and Finder
  desktop with dromaios-mac and links the one- and two-drive application checks.
- [Macintosh 128K chapter](../src/machines/68000/mac-128k.md) follows the original
  ROM into Finder, Note Pad, MacPaint and MacWrite, with laboratory walkthroughs
  and [hardware limits](../src/machines/68000/mac-128k.md#what-this-machine-models).
- [TRS-80 Color Computer chapter](../src/machines/6809/coco.md): native 6809,
  PIAs, SAM, text/semigraphics, and the verified Color BASIC transcript.
- [CoCo with Disk BASIC](../src/machines/6809/coco-disk.md): FD-502 cartridge,
  timed sector reads, HALT/NMI wiring, and original-ROM file loading.
- [Software across machines](software/ports.md) tracks ports, starting with *The Hobbit*.
- [Apple II Plus ROM walkthrough](software/apple2p-rom.md): versioned routine stops
  and an execution path from reset to the prompt, keyboard acknowledgement, and echo.
- [Mystery House](software/mystery-house.md): selected disk, native cold boot,
  independently checked opening scenes, and saved-session replay.
- [Ultima IV](software/ultima-iv.md): first boot, Boot/Britannia disk exchange,
  independently checked world map, and saving and resuming through an exported disk.

- [Apple II Plus chapter](../src/machines/6502/apple2.md): executable ROM/keyboard/video
  composition, external firmware identity, and browser BASIC controls.
- [Apple II Plus target](machines/apple2.md): selected configuration, pinned
  dromaios-apple2 audit, literate implementation gaps, and acceptance checkpoints.
- [BBC Micro Model B laboratory](../src/machines/6502/bbc-micro.md#using-the-laboratory)
  traces a calculation, a cassette recording and a disc boot. Compare
  [MODE 7 output](machines/bbc-micro.md#native-board-check),
  [sound and tape](machines/bbc-micro.md#sound-and-tape-check),
  [loading *Elite*](machines/bbc-micro.md#disc-read-check),
  [flight from Lave](machines/bbc-micro.md#flight-check) and the
  [commander save and reload](machines/bbc-micro.md#commander-check) with jsbeeb.
- [PAL Commodore 64](../src/machines/6510/commodore-64.md) connects the
  [6526 CIAs](../src/components/devices/specifications/mos-6526.md),
  [6581 SID](../src/components/devices/specifications/mos-6581.md) and
  [VIC-II](../src/components/devices/specifications/mos-6569.md). Trace
  [the first digit of `42` in the laboratory](../src/machines/6510/commodore-64.md#follow-print-67). Compare
  [boot and keyboard input](machines/commodore-64.md#replay-the-processor)
  and [SID reads](machines/commodore-64.md#run-the-sid-through-a-video-delay)
  with VICE.
- [Commodore 1541](../src/machines/6502/commodore-1541.md) runs its own
  processor and [answers on channel 15](machines/commodore-64.md#boot-the-drive-and-read-channel-15).
  [List a D64 and load ANSWER](machines/commodore-64.md#read-a-d64-in-drive-8)
  in Drive 8. [Save and export a copy](machines/commodore-64.md#4-save-answer-and-load-it-on-a-fresh-machine)
  and resume a sector write after a page reload.
- [Altair serial example](../src/machines/8080/altair-serial.md): an executable
  composition that polls and echoes through the historical serial port pair.
- [Altair BASIC chapter](../src/machines/8080/altair-basic.md): executable
  hardware composition, historical bootstrap, and real-tape acceptance.
- [Altair 64 KiB front panel](../src/machines/8080/altair-panel.md) covers
  manual entry, the status lights and checkpoint replay in *Kill the Bit*.
- [Altair with BASIC](machines/altair-basic.md): the historical-machine
  target, literate authoring direction, implementation gaps, and acceptance criteria.
- [Altair memory-controls lesson](machines/altair-memory.md): switches, lights,
  EXAMINE and DEPOSIT, with explicit limits of the current panel model.
- [Entering an Altair program](machines/altair-program.md): deposit instruction
  bytes, read them back, execute them on the 8080, and edit an operand.
- [Letting the Altair run](machines/altair-running.md): paced execution, stopping
  and resuming, and a bounded instruction history.
- [Sending a byte out](machines/altair-output.md): a separate lamp device,
  output ports versus RAM, and retained device state.
- [Receiving a byte](machines/altair-input.md): prepare and send input, receive
  it into A, and echo it to the lamp device.
- [Waiting for a byte](machines/altair-polling.md): poll readiness, receive and
  echo arriving bytes, and return to check again.
- [Typing to the computer](machines/terminal-lesson.md): send one ASCII character
  and let the polling program echo it to a text display.
- [A different reply](machines/reply-lesson.md): compare a received character,
  replace it on one path, and echo it unchanged on the other.
- [Printing a message](machines/message-lesson.md): follow HL through text in
  RAM, count bytes in B, and finish with HLT.
- [Where does a message end?](machines/terminated-message-lesson.md): test for
  a zero terminator before output, without a separate length counter.
- [Remembering what you type](machines/buffer-lesson.md): write received
  characters through HL into a bounded buffer, then read them back for output.
- [Remembering where to return](machines/subroutine-lesson.md): call one printing
  routine twice and follow its saved return addresses in RAM.
- [A routine inside a routine](machines/nested-call-lesson.md): follow two
  pending return addresses as a printing routine calls a character routine.
- [Keeping a value across a call](machines/save-registers-lesson.md): preserve
  the caller's message pointer with PUSH H and POP H, alongside the return address.
- [A tiny command prompt](machines/command-prompt-lesson.md): collect a bounded
  command line, select a reply, and repeat using shared receive/print routines.
- [Definition guide](machines/definitions.md): initial state and memory images,
  directory conventions, generated factories, and the editing/build workflow.
- [Memory components and maps](machines/memory-map.md): RAM/ROM ownership,
  fixed regions, address translation, and explicit bus faults.
- [Language reference](machines/language.md): syntax, hexadecimal notation,
  CPU state fields, validation, and diagnostics.
