# Apple II Plus: target and acceptance plan

The Apple II target is an **Apple II Plus**, using
[dromaios-apple2][reference] as the primary reference for behavior, devices,
browser interaction, and software targets. The initial
[executable chapter](../../src/machines/6502/apple2.md) now boots ROM and runs
BASIC programs with browser text and both graphics resolutions, Language Card
banking, and DOS 3.3. The native Disk II can save an Applesoft file and
recover it from the exported disk after a fresh boot.
ApplePy remains a
historical reference; it is not the migration baseline.

The first interactive checkpoint is ROM boot, keyboard input, and a text screen.
The selected machine then grows through graphics and DOS 3.3 to writable disks
and sound. This gives “fully working” a concrete scope beyond reaching a prompt.

## Selected configuration

| Part | Target |
| --- | --- |
| Processor | Existing generated MOS 6502 model. |
| Main memory | 48 KiB RAM at `0000`–`BFFF`. |
| Firmware | Apple II Plus Applesoft/Autostart ROM, 12 KiB at `D000`–`FFFF`; exact media identity below. |
| Language Card | 16 KiB expansion: two 4 KiB banks at `D000`–`DFFF`, with 8 KiB shared at `E000`–`FFFF`. Independent read selection and write protection. |
| Keyboard | Seven-bit character latch and strobe; host delivery is separate from the emulated latch. |
| Display | 40-column text, normal/inverse/flashing characters, both pages, low- and high-resolution graphics, and mixed text/graphics. |
| Storage | Slot-6 Disk II with the 16-sector bootstrap and one attached drive; 143,360-byte DOS-order `.dsk` and `.do` or block-order `.po` images. |
| Sound | Built-in speaker transitions, with host audio driven by emulated time. |
| Initial software | Applesoft programs and the pinned DOS 3.3 System Master below. |

ROM-only bring-up omits the Disk II card, rather than leaving its bootstrap
waiting for an absent disk. Language Card and disk support enter at their
own checkpoints. The full configuration above is the target of the sequence.

This first target excludes IIe features, additional cards or drives, cassette
loading, game-controller input, protected/custom disk formats, and electrical
or complete video-signal simulation. Ultima IV is a subsequent software target
after its exact media set, disk changes, controls, and save workflow are selected.
It is not evidence that the initial DOS configuration is complete.

## Reference audit

The audit used dromaios-apple2 v0.2.0, commit
[`569baf98006f61e80ed93c36aa4f8d9ae23011d3`][reference], on 2026-10-01.
Its [architecture document][reference-architecture] describes the intent;
the implementation and the probes below distinguish that intent from behavior.
The reference repository requires access for its private source links.

| Area | Present in the pinned reference | Migration consequence |
| --- | --- | --- |
| Memory and firmware | RAM, ROM selection, Language Card latches and banks, mapped keyboard/display/disk switches. | Separate storage, address routing, and device effects into executable descriptions. |
| Display and keyboard | Canvas text/graphics renderer; uppercase keyboard translation and strobe acknowledgement. | Preserve the useful interaction, with independently checked address/character decoding. |
| Disk boot | Slot-6 bootstrap, DOS-order sector encoding into nibble streams, head/phase and Q6/Q7 state. DOS 3.3 boots. | Preserve execution through the controller and real boot software; do not substitute a DOS routine trap. |
| Disk writes and drives | Write mode has no media-writing implementation. Drive 2 selects a label but continues using the same stream. Write-protect sense reports writable. | A read-only milestone must report write protection honestly. Saving and media export are separate required work. An absent drive must not alias drive 1. |
| Sound and paddles | Speaker state toggles, but no audio output is connected. Two paddle values use a CPU counter. | The laboratory plays speaker audio and models four independent paddle timers and three buttons. |
| Time | CPU adds static instruction costs; disk advances on reads, and motor spin-down counts browser frames. | These are approximations, not an accurate clock contract. Keep device time independent of browser refresh. |
| Inspection | Memory, disassembly, instruction explanations, stack, switches, and disk views. Applesoft listing, variables, execution state, stepping, breakpoints, history, and profiling hooks. | Use these as references for the current ROM/DOS understanding work. Inspection must not perform guest device accesses; software-specific interpretation belongs to a versioned guide. |
| Software evidence | ROM and DOS 3.3 System Master are tracked. Ultima IV and Akalabeth names occur in the startup choices, but their images are absent from this revision. | Use the checked DOS fixture for the first disk acceptance. A named game is not a demonstrated working session. |

Sources: [memory/I/O][reference-memory], [video][reference-video],
[keyboard][reference-keyboard], [disk controller][reference-disk],
[sector encoding][reference-nibble], [browser controller][reference-main],
and [Applesoft instrumentation][reference-applesoft].

### Executed checks

A temporary headless adapter exercised the reference's unchanged memory,
Language Card, disk controller, and media with each of two CPUs: its original
CPU and Dromaios's generated 6502. For the adapter's motor countdown only, both
runs used the reference's static opcode costs and 17,050-cost frame budget.
That compatibility scaffold does not add timing support to Dromaios.

Four sessions covered both CPU choices in each configuration:

- ROM-only boot, followed by `NEW`, `10 PRINT 2+3`, `20 END`, `LIST`, and
  `RUN`: the program was stored/listed and printed `5`.
- ROM plus disk boot to the DOS 3.3 System Master banner, `CATALOG`, then
  the same stored-program check. Catalogue pagination required a key to
  continue before the next command could be entered.

The no-disk and disk boots took 52,032 and 7,574,808 instructions respectively
under the probe's keyboard-wait stopping condition, identically with either
CPU. These are audit observations, not timing guarantees or future test limits.
The checks establish a useful CPU compatibility baseline; they do not validate
every opcode, independently validate the shared reference hardware, test canvas
rendering, or constitute a native Dromaios Apple II composition.

Focused probes also confirmed:

- Calling the reference explainer for `STA $C010` at `0200` clears an offered
  `41` key's strobe (`C1` becomes `41`) without stepping the CPU. This reproduces
  the [existing inspection concern](../pedagogy.md#inspection-without-side-effects).
- Two **writes** to `C081` enable Language Card writes. Its handler treats
  reads and writes alike, despite its comment describing successive reads.
  Check the access-direction and reset rules against hardware sources when
  implementing the card; do not inherit this shared handler unexamined.
- Selecting drive 2 still advances the loaded drive-1 stream. Entering write
  mode and offering write data leaves the track bytes unchanged, while the
  controller reports no write protection.

### Audit media

The [machine chapter](../../src/machines/6502/apple2.md#firmware-supplied-by-the-caller)
owns the audited ROM identities and normalization contract. Neither ROM nor disk
bytes are embedded in Dromaios. The same chapter now owns the selected DOS disk
and bootstrap identities, as well as the browser's local-media verification contract.

The reference accepts several ROM lengths permissively. Dromaios verifies the
declared image instead. Browser loading should stay local, as with Altair BASIC;
a rejected selection must preserve the current machine.

## Literate implementation boundaries

The executable machine chapter owns the implemented components, ROM requirements, the
memory map, reset wiring, selected device profiles, and acceptance conversations.
Device chapters own keyboard, display-switch, and Language Card state
transitions. Disk II uses focused TypeScript controller and media classes, with
wiring, contracts, and limitations in the machine chapter. Keep this concrete
until more peripheral examples justify shared representations; do not extend
the device language solely to make this one implementation declarative.
Browser code owns file selection, keyboard events, canvas/audio
delivery, and scheduling host work.

| Need | Existing support and concrete gap |
| --- | --- |
| 6502 with ROM and mapped devices | Implemented through the existing byte bus, with an explicit unanswered-bus policy in the chapter. |
| Caller-supplied ROM | External image declarations accept a verified binding or explicit absence. Hardware can be inspected before firmware installation; snapshots retain ROM identity or absence. Browser selection verifies the complete file before installation. |
| Keyboard and display switches | Keyboard and display switches generate from device chapters, with state, offers, effects, reset, and snapshots. |
| Banked memory | Conditional windows now select independent read/write destinations through pure device views. The machine chapter names both lower banks and common upper storage. |
| Video | Read-only generated views own text and graphics addresses, character attributes, colour decoding, and visible rows. The host reads RAM and draws decoded cells; the chapter declares its high-resolution colour-pair approximation. |
| Disk and speaker time | Speaker audio now samples the output latch at completed instruction boundaries. Disk II now rotates canonical bytes from CPU clocks; motor delays and bit-level disk behavior remain approximate; individual bus-cycle timestamps remain unmodeled. |
| Inspection | Use captured CPU records and device snapshots. The laboratory previews mapped storage directly; unavailable device bytes are marked explicitly instead of masquerading as read results. |

Do not copy the reference's CPU, DOM-dependent device logging, or global
instrument registry into the simulation. Keep the existing generated 6502.
Use [machine](definitions.md) declarations for composition and existing
[device](../devices/literate-specifications.md) generation where it fits. Choose
new shared syntax from repeated concrete needs, rather than requiring every
peripheral to fit a declarative framework immediately.

Primary hardware references are Apple's [Apple II Reference Manual][hardware],
especially memory/I/O and display descriptions, the [Language Card manual][language-card]
Appendix D, and [The DOS Manual][dos-manual] for software-visible commands.
The reference emulator is evidence to compare, not the authority for unresolved
hardware behavior. The Language Card chapter records the hardware checks and
differences from the reference; apply the same scrutiny to the disk controller.

## Acceptance checkpoints

### 1. ROM, keyboard, and text

The [chapter's acceptance checks](../../src/machines/6502/apple2.md#headless-acceptance)
now cover native ROM boot, keyboard input, stored BASIC programs, editing,
Control-C, and snapshot continuation. Its declarations own the implemented
memory, media, and reset contracts.

The production display decoder has independent checks for every text cell on
both pages and all normal/inverse/flashing character codes. Browser-session
acceptance covers file verification, queued input, stored programs, editing,
pause/resume, Step, reset, and power-on. The chapter describes the visible
controls and remaining presentation approximations. Inspection preserves the
keyboard and execution state.

### 2. Graphics and Language Card

Both graphics resolutions now have generated decoding for both pages and
full/mixed modes, independent address and colour expectations, and real Applesoft
drawing programs. The chapters own the examples and rendering limitations:
fixed RGB palettes and high-resolution even/odd colour pairs, without a scanner
or composite-signal model.

The [Language Card chapter](../../src/components/devices/specifications/apple2-language-card.md)
and machine windows now cover both banks, shared upper RAM, independent reads
and writes, protection, reset, and restoration. Hardware-based tests distinguish
control reads from writes. A real-ROM check copies Applesoft into card RAM and
continues executing there. The chapters own the transfer-level and undriven-bus
limitations.

### 3. Read-only DOS 3.3

The [machine chapter](../../src/machines/6502/apple2.md#booting-dos-33) now owns
this completed checkpoint: native boot through slot-6 Disk II, CATALOG
pagination, LOAD/LIST HELLO, and a stored BASIC program under DOS. SAVE reports
write protection. Its controller and encoding checks cover independent known
vectors, stream restoration, head movement, missing media, and absent drive 2.

The browser accepts the selected local media, remains schedulable during disk
polling, and preserves controller state during pause and inspection. The chapter
describes clock-driven canonical bytes, a simplified head and the controller's
delayed motor stop. Rotational timing and copy-protected formats remain outside
the acceptance criteria.

### 4. Writable disks and sound

DOS now [writes and reads back one sector](../../src/machines/6502/apple2.md#writing-a-dos-sector)
on a writable copy. The exported image changes only at the expected DOS-order offset.

The [ANSWER session](../../src/machines/6502/apple2.md#saving-answer-across-a-fresh-boot)
covers the native machine and browser laboratory. DOS catalogues the program
and loads it after a cold boot from the downloaded disk. A named checkpoint
restores the edited bytes and write permission so DOS can save another file.
The [interrupted SAVE check](../../src/machines/6502/apple2.md#interrupting-save-answer)
compares checkpoint continuation and fresh power-on during the same sector write.

The [ProDOS 2.4.3 comparison](../software/prodos-apple2.md) boots BASIC.SYSTEM,
traces the Machine Language Interface and recovers a checkpoint inside CLOSE.
The [binary walkthrough](../software/prodos-apple2.md#three-blocks-for-two-digits)
resumes WRITE as a seedling becomes a sapling, then checks BLOAD and BRUN.
Both exported disks match Apple2js in sector order and boot in both emulators.
The [direct MLI program](../software/prodos-random-access.md) keeps two files
open, changes four bytes across a block boundary and reads through a sparse
gap. Its mid-write replay and its Apple2js run produce identical disk images.

The [speaker contract](../../src/machines/6502/apple2.md#speaker-sound) samples
the chapter-defined output latch at instruction-end CPU clocks. Independent
checks cover a 500 Hz software loop, the real Monitor bell, batching, checkpoint
replay, and bounded cancellable audio. Sound is opt-in during Normal Run; Pause,
reset, restore, and Unlimited are silent. This does not claim within-instruction
edge timing or an electrical model of the speaker.

### 5. Game port and subroutine timing

Run the [game port example](../../src/machines/6502/apple2.md#the-game-port)
using the Apple II Plus ROM. The Monitor returned every setting from 0 to
255 on each of the four inputs. Save after the trigger and restore after a
page reload. The same buttons should be down and the interrupted measurement
should finish with the same count. The [timer tests](../../tests/machines/6502/apple2-game-port.test.ts)
check simultaneous pulses and retriggering. The [Monitor replay](../../tests/site/apple2-saved-state.test.ts)
also compares the rest of the measurement from the middle of the sampling loop.

Run the [nested GOSUB example](../software/apple2p-rom.md#profiling-applesoft-subroutines)
at both speeds. The outer call includes the time spent in the inner routine.
Subtract that time once to get the outer routine's own cost. The
[ROM tests](../../tests/site/apple2.test.ts) check the profile against
the clocks consumed by the interpreter.

## Software exploration

The **ROM execution explorer** and its
[versioned walkthrough](../software/apple2p-rom.md#rom-walkthrough) now provide
the first observation tools. The software guide owns its routine annotations,
stops, and acceptance path. Captured CPU records explain completed instructions;
the laboratory's Disassembly panel also decodes current mapped storage, follows PC or Memory, and
browses addresses without guest device reads. Run-to-address and ROM routine stops
are bounded, one-shot requests. The laboratory also has saved instruction
breakpoints and Step over / Step out, with explicit stop reasons and caller
tracking from completed execution records. The tested path follows reset to the Applesoft prompt, then a keypress
through acknowledgement and echo.

### The Hobbit in drive 1

The [cross-machine comparison](../software/ports.md#the-hobbit) uses the
same opening moves on the Spectrum and Apple II. Both Apple disk images
are 143,360-byte DOS-order files. Keep them protected.

| Side | File | SHA-256 |
| --- | --- | --- |
| A | `hobbit_1.dsk` | `b65fa55e9e68d1f6694351058ca801bd3c2c920037cdc4b34f9930fb26292347` |
| B | `hobbit_2.dsk` | `06e9b48f2051fc721b0aa6021e10f0b83a474f4bca037554b53f40ba425ad44e` |

1. Boot side A. Answer `N` to lower case and `N` to pictures. Press
   Space at `MORE` and save a checkpoint at the first command prompt.
2. Enter `INVENTORY`, `OPEN CHEST` and `EAST`. In the recorded run,
   Gandalf had given us the map, the wooden chest opened and we entered
   the gloomy empty land. Restoring the checkpoint and repeating the
   commands at the same intervals reproduced the entire machine state.
3. Insert a writable copy of a separate blank disk (143,360 zero bytes).
   Enter `SAVE`. Only on this blank copy, answer `Y` to using it as a
   saved-game disk. Wait for the data area prompt and press `1`. Export
   the disk when the command prompt returns.
4. Cold-boot side A again with both answers set to `N`. At the command
   prompt exchange disks for the exported image, enter `LOAD` and select
   area `1`. Use `LOOK` to redisplay the restored location. It showed the
   gloomy empty land. `INVENTORY` was empty in both runs because Gandalf
   had taken the map back before the save.

For a separate check, answer `Y` to pictures. When asked for disk B,
exchange disks without rebooting and press Space. The opening hall uses
mixed high-resolution graphics with text underneath. Press Space again
to continue the description.

## Classroom and laboratory

The goal is to replace dromaios-apple2 with the new Dromaios implementation,
then extend it to other Apple II software and other machines. The two views
serve different purposes:

- **Classroom:** a guided explanation with embedded experiments and executable
  machine and software descriptions.
- **Laboratory:** a separate, dark workspace for running the machine and inspecting
  its screen, processor, memory, and devices together.

Both use the same generated machine, host session, execution controller, and
ROM exploration controls. They currently start independent sessions; opening
the classroom from the laboratory preserves the laboratory tab, but does not
transfer its machine state. Both views share the remembered ROM file in browser
local storage, reverified on each visit. Named experiments can explicitly save
and restore the machine, including RAM, queued input, and selected disk. Reload
starts a fresh machine; saved experiments do not resume automatically.

The laboratory starts with the reference's three-column layout: screen and CPU
instruments on the left, memory instruments in the middle, and tabbed tools on
the right. It is designed for a large screen; smaller windows scroll across the
workspace. Panels can be rearranged into split areas and tab groups, or collapsed
to their headers, with the layout remembered independently of the machine. The
[workspace guide](../../site/README.md#apple-ii-plus) describes pointer and
keyboard controls. The Apple II storage inspector is deliberately concrete:
it follows the chapter's RAM/ROM/Language Card mapping, reads the installed card
ROM from a snapshot, and marks other device-space bytes unavailable. It never
uses the guest bus. Additional machines should supply their own observation
paths before a shared peripheral-inspection abstraction is designed.

### Replacement progress

The [machine parity report](parity.md) compares working laboratory tools
against the pinned reference.

| Capability | Current Dromaios laboratory | Remaining reference parity |
| --- | --- | --- |
| Workspace | Dark workspace with draggable panels, resizable splits, tab groups, collapse/expand and close/reopen controls, keyboard arrangement, saved layout, and per-inspector Live toggles. | — |
| Execution and display | Reference bitmap characters, shared text/graphics raster, colour/green monochrome and scanline toggles, direct screen typing, text-cell inspection with Memory/write-watch navigation and last-writer attribution, local media selection, a dockable Execution panel with clock measurements and Normal/Unlimited Run speed below Screen by default. | Device timing remains approximate; nominal CPU pacing does not time individual bus accesses. |
| CPU inspection | Registers and flags with last-instruction change highlights and previous values; paused register editing; next-instruction preview with branch tests, address calculations, declared assignments, and chapter-derived explanations; disassembly with PC/MEM selection, address browsing, run-to stops and saved mapping-aware breakpoints; Step over / Step out with bounded observed caller tracking, a dockable Call stack with address links and ROM labels, and explicit stop reasons; captured disassembly of the last twelve instructions, selectable captured changes and ordered accesses for each retained step. | — |
| Memory | Zero page, full-address-space scrolling memory with a header address field and fixed/PC/changed-RAM following, stack entries/full-page toggle and push/pull addresses; per-panel 8/16-byte rows with optional Apple II characters; last-instruction changes and next-instruction fetch/read/write marks across all three views, including named workspace words and pending stack accesses; paused editing of visible physical RAM; clickable operand addresses and saved byte/word watches with pointer navigation, captured access history per watch, and data-read, bus-write, and changed-RAM stops, independent of display refresh and log recording; shared back/forward address browsing across Memory, Disassembly, and ROM. | — |
| Saved experiments | Named browser states, validated paused restoration, and captured comparisons of CPU, physical RAM, device fields, and queued keys; workspace and stop preferences retained. | — |
| Change history | Instruction-attributed before/after values for registers, flags, PC, and physical RAM, including Language Card banks; bounded history with recording and display filters, and explicitly identified user RAM edits. | — |
| ROM and system | Searchable Monitor reference with PC/Memory following, mapping-aware context, and navigation to Disassembly and Memory; guide-owned routine contracts, byte-checked instruction comments, and five in-lab walkthroughs (reset/echo, carriage return, scrolling, cursor editing, and output-hook redirection) using versioned ROM-only stops; live read/write memory map and structured keyboard, display, and Language Card state with change highlights; bounded instruction-linked device-access history with specification descriptions; disk snapshots. | Further annotations driven by walkthroughs. |
| Game port | [Four paddle timers and three buttons](../../src/machines/6502/apple2.md#the-game-port), manual controls, keyboard and gamepad input, read watches and checkpoint replay. | — |
| Applesoft tools | Live listing with statement stepping, breakpoints, optional per-statement visit counts, keyword links to Memory, and highlights for the text pointer and LIST reads. Saved DATA cursor links to Memory and its containing statement, with a READ/RESTORE walkthrough. ONERR handler and saved error workspace link to source and Memory, with a division-by-zero/RESUME walkthrough. CONT workspace links to its saved cursor and next statement, with a STOP/CONT walkthrough through a loop and subroutine. Scalar variables and expandable arrays with Memory links to records, elements, and string contents. Memory layout shows program, scalar, array, free-space, and string-heap regions with byte counts and Memory links. FOR and GOSUB frames link to stack bytes and resuming statements. The last 32 numbered statement visits link back to the listing. [Subroutine profiles](../software/apple2p-rom.md#profiling-applesoft-subroutines) link callers and targets, count calls and returns, and measure completed calls in CPU clocks and milliseconds. The last 200 PEEK/POKE, completed READ assignments and explicit RESTORE events retain values, source and Memory links, with independent Record and Live controls; partial READ failures retain earlier assignments. Optional To/From links show literal branch and call destinations, ordered ON choices and ONERR handlers, with missing/unresolved targets and stale-link protection. | — |
| Disk tools | DOS-order and block-order disk insertion, [ProDOS MLI inspection and stops](../../src/machines/6502/apple2.md#following-prodos-calls), writable copies, export and re-import, checkpoint restoration, controller state, DOS 3.3 and [ProDOS file inspection](../../src/machines/6502/apple2.md#inspecting-prodos-files), [file read, write and field stops](../../src/machines/6502/apple2.md#stopping-on-a-file-byte), committed-write history, and captured DOS and Ultima V sector transfers with live Memory links. Encoded-track snapshots expose address/data fields, physical-to-DOS sector mapping, checksums, whole-track bytes, and comparisons with captured transfers. A head-following stored-byte window, bounded instruction-linked read/write-shift history, and physical/DOS sector map distinguish observed address verification, consumed data/checksum verification, and DOS returns. Record and Live are independent. | — |
| Software selection | Verified Applesoft ROM and pinned DOS System Master. | Explicit software/media profiles and acceptance for additional disks and programs. |

The core workspace, CPU, and memory tools have reached the reference's useful
scope, with independently tested inspection boundaries. Disk writing, export,
and checkpoint continuation go beyond its read-only implementation. The
reference's absent audio and incorrect writable/drive-2 behavior remain
governed by the hardware acceptance checkpoints above. The reference sector
map marks address fields as found by peeking ahead in the stored stream; its
`sectorsRead` flags are never set. Retain the useful visualization, but derive
any future read activity from observed transfers rather than those flags.

## Next implementation slices

[Elite](../software/elite-apple2.md) follows launch and laser fire through
the speaker, then a commander save through DOS and the Disk II write latch
to a cold reload. Apple2js provides the independent comparison.

The first [Mystery House session](../software/mystery-house.md) now cold-boots
the selected disk and reaches the entry hall through three player commands.
Its pictures and saved game bytes match an independent game runner. A laboratory
checkpoint replays the first move exactly; the game's own `SAVE GAME` survives
disk export and a cold boot, and `RESTORE GAME` returns to the hall before a move
to the library. The software guide owns this acceptance record; later play
remains a concrete compatibility target.

The [machine clock](../../src/machines/6502/apple2.md#cpu-clocks) now accumulates
the 6502's instruction and interrupt clocks, with explicit pause, reset, and
checkpoint rules. The browser uses it for measured execution intervals and
Normal/Unlimited Run pacing at the chapter's nominal CPU frequency, with speaker
audio sampled at instruction boundaries. Disk II now advances its canonical track
and read-ready window from those clocks. Motor delays and bit-level sequencing
remain possible refinements; instruction totals alone do not timestamp individual bus accesses.

The [executable chapter](../../src/machines/6502/apple2.md) already contains
verified boot, RWTS, Disk II byte activity, LOAD, SAVE, binary execution,
and Integer BASIC walkthroughs. The [ROM guide](../software/apple2p-rom.md) owns Applesoft
interpreter state and its examples, including DATA/READ, ONERR/RESUME, and
STOP/CONT. Extend those guides when a new observation needs an annotation or
acceptance path; completed walkthroughs are not future milestones.

Keep the CPU's encoding knowledge in its executable specification; avoid a
second handwritten opcode table for the explorer. ROM/DOS symbols, comments,
data interpretations, and walkthrough stops belong to guides tied to the exact
software identities, not to the CPU or peripheral models. DOS labels must
account for the loaded image and its location; an address alone does not prove
which software occupies RAM. The [pedagogy plan](../pedagogy.md#inspection-without-side-effects)
owns the observation boundary: completed-step explanations use captured records,
and live previews require explicit side-effect-free inspection. Tests must show
that opening a view cannot acknowledge a key, consume a disk byte, or change a bank.

Use these concrete examples to discover shared instruments. Keep machine wiring
and hardware contracts in the executable machine chapter, with software
walkthroughs linking to them. Do not introduce a general plugin framework or
extend the peripheral language merely to host these first tools.

As implementation lands, move hardware/reset/media contracts and acceptance
details into the executable chapter alongside their declarations. Keep this
document as the migration plan and pinned audit; avoid maintaining duplicate
implemented contracts here.

[reference]: https://github.com/jtauber/dromaios-apple2/tree/569baf98006f61e80ed93c36aa4f8d9ae23011d3
[reference-architecture]: https://github.com/jtauber/dromaios-apple2/blob/569baf98006f61e80ed93c36aa4f8d9ae23011d3/ARCHITECTURE.md
[reference-memory]: https://github.com/jtauber/dromaios-apple2/blob/569baf98006f61e80ed93c36aa4f8d9ae23011d3/js/apple2.js
[reference-video]: https://github.com/jtauber/dromaios-apple2/blob/569baf98006f61e80ed93c36aa4f8d9ae23011d3/js/video.js
[reference-keyboard]: https://github.com/jtauber/dromaios-apple2/blob/569baf98006f61e80ed93c36aa4f8d9ae23011d3/js/keyboard.js
[reference-disk]: https://github.com/jtauber/dromaios-apple2/blob/569baf98006f61e80ed93c36aa4f8d9ae23011d3/js/disk.js
[reference-nibble]: https://github.com/jtauber/dromaios-apple2/blob/569baf98006f61e80ed93c36aa4f8d9ae23011d3/js/nibble.js
[reference-main]: https://github.com/jtauber/dromaios-apple2/blob/569baf98006f61e80ed93c36aa4f8d9ae23011d3/js/main.js
[reference-applesoft]: https://github.com/jtauber/dromaios-apple2/blob/569baf98006f61e80ed93c36aa4f8d9ae23011d3/instruments/applesoft.js
[hardware]: https://www.applelogic.org/files/AIIREF.pdf
[language-card]: https://www.applelogic.org/files/LANGCARDMAN.pdf
[dos-manual]: https://www.applelogic.org/files/AIIDOS.pdf
