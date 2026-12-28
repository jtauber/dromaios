# Roadmap

The destination is one pedagogical platform that can replace the existing
emulators and power the microcomputer tutorial through reusable components.

This is a direction of travel, not a schedule. Each stage will be divided into
small changes with time for review, questions, and revision. Finishing a change
is a point to discuss the next slice. Later stages are provisional.
Every commit requires maintainer review and an explicit go-ahead.

The introductory examples were built in the order **8080 → 6502 → 6809**.
All ten CPU models have **complete documented opcode coverage** and
use executable literate specifications that generate execution and explanations.
[CPU implementation coverage](docs/cpus/coverage.md) tracks current support,
source footprint, validation evidence, and remaining fidelity limits.

The initial language and generation refinement pass and the introductory BASIC
learning path are complete. The main development priority is now complete,
usable historical-machine emulators within Dromaios, building on the existing
CPU models. Further language and browser refinement will follow concrete
machine and teaching needs.
Reusable memory and byte-I/O compositions also work in simulation. The
[microcomputer.world site](site/README.md) now presents the executable CPU
chapters with Sauvignon diagrams, lessons from bits through 8080 programs, and
a working Altair 8800 running the original 4K BASIC. The first historical-machine
milestone is complete at its declared instruction-level fidelity. The stages overlap:
browser work can build on these foundations while CPU and component work continues.
Implementation order is independent of the tutorial's historical teaching
order. See [CPU scope](docs/cpus/scope.md) for the rationale,
eventual targets, and current reference coverage.

## 0. Establish the starting point — complete

- Review the purpose, design principles, and proposed repository structure.
- Review the [8080 example specification](docs/cpus/8080/examples/arithmetic.md): an eight-byte
  8080 program with its complete expected state changes and access records.
- Choose the minimal development/test setup for TypeScript, the selected
  implementation language.
- Review its CPU–memory interaction, stepping, reset versus lesson restart,
  visible state, and unsupported-instruction behavior.

**Review point:** We can explain the first example and the responsibilities of
its parts before implementing them.

The 8080 example specification has been reviewed. Development uses TypeScript
compiled to ES modules, npm, and Node.js 24's built-in test runner.

[Editor tooling](editors/zed/README.md) has its own build and CI checks, allowing
language support to develop alongside the machine format and eventual CPU DSL.

## 1. Follow a tiny 8080 program — complete

- Introduce RAM and the 8080, implementing instructions incrementally.
- Load a small program and advance it one instruction at a time.
- Expose the state and memory changes needed to explain each step.
- Check instruction behavior and the example's expected result independently
  of the browser UI.
- Add the MIT license alongside the first code.

**Review point:** We can account for what each instruction reads and changes.
The initial instruction subset and execution granularity are documented.

Current support is tracked in [CPU implementation coverage](docs/cpus/coverage.md).
Acceptance checks are defined in the [8080 example specification](docs/cpus/8080/examples/arithmetic.md).

## 2. Develop literate CPU specifications — established

Opcode expansion and whole-model migration are complete for the initial eight
CPUs. Their specifications own instructions, state, reset, execution, external
events, and public interfaces. The
[literate specification guide](docs/cpus/literate-specifications.md) describes
the implemented language; the
[coverage report](docs/cpus/coverage.md#model-ownership-and-validation) records
model ownership, validation evidence, and current source footprint.

The refinement pass followed these priorities, which continue to guide changes
as new uses expose a need:

1. **Make the specification language clear and elegant.** Review terminology,
   syntax, scoping, and the relationships between declarations, expressions,
   and ordered effects. Compare concrete before-and-after definitions across
   the CPU chapters, from simple instructions to complex addressing and exception
   entry. Reduce special cases and unnecessary concepts while keeping encodings,
   widths, flag rules, access order, and partial failures visible. Add shared
   definitions only where they improve the explanation; reuse is a means to
   clarity, not the starting point for the language design.
2. **Improve generation clarity and performance.** Once the language changes
   are settled, simplify parsing, validation, representation, and code emission
   around them. Make errors identify the relevant source definition. Measure
   generation time and peak memory separately from TypeScript compilation and
   test execution, then address demonstrated costs without obscuring the code.
3. **Clean up the repository and documentation.** Remove superseded migration
   plans, experiment reports, and development-only status lists after moving
   any still-useful contracts or rationale into the maintained guides. Keep
   hardware references, model limitations, and acceptance criteria with their
   specifications. Repair links and the documentation index as files disappear;
   Git history retains the development record.

**Review points:** Specifications are easier to read and author through a
coherent vocabulary, and generated behavior still passes independently authored
checks. Compare total maintained specifications, shared support, and generation
machinery; moving complexity between them is not a reduction. Report measured
generation improvements and keep generated output separate from authored source.
Judge changes by
[correctness, clarity, elegance, then performance](AGENTS.md#priorities-for-source-code).

### CPU-only checkpoint

This completed checkpoint established explicit state, detached snapshots,
stepping, reset, and combined CPU-and-RAM programs for all eight initial targets.
Those programs exercised arithmetic, memory, branches, calls/returns, and native
stack conventions through the shared runner. The [example catalog](docs/README.md#cpu-examples)
links their specifications and independent acceptance checks. Complete opcode
coverage and external-event support followed this intermediate milestone.

### Complete opcode coverage for all eight

This milestone is complete for all eight, including their documented I/O,
interrupt-control, and system instructions. The models also provide explicit
interrupt and exception delivery and the external connections required by
their declared contracts. The [coverage inventory](docs/cpus/coverage.md) owns
current counts and links to each model's limits and acceptance evidence.

Timing, signal scheduling, full bus behavior, and other processor features
remain separate work. Complete opcode coverage establishes the instruction
inventory at the declared modeling fidelity; machine accuracy still needs
validation against each machine's requirements.

### Shared instruction definitions

The instruction sets are defined in the CPU chapters. The [typed definitions](docs/cpus/instruction-semantics.md)
generate execution and explanations. Chapter execution contracts bind decoding,
reset, retirement, and external-event policies to shared runtimes. All ten
chapters generate their public interfaces and integration metadata, with
no CPU-specific handwritten implementation remaining. Refining the literate
authoring format and simplifying shared generation remain ongoing work; the
[CPU language design notes](docs/cpus/design.md) preserve the rationale and
open questions. Neither further language work nor another CPU target is a
prerequisite for browser or machine development.

## 3. Make the examples explorable in the browser

The introductory browser path connects byte and memory explorations to real
8080 instructions, loops, and Altair panel operations. Stepping and paced
running with STOP/resume now work, with captured records and bounded history.
Register preservation and the [tiny command prompt](docs/machines/command-prompt-lesson.md)
now complete this introductory path. The capstone prints a prompt, reads a line,
chooses a response, and repeats. The complete path has had a consistency and
walkthrough review. Keep browser pacing distinct from emulated machine time.

The introductory BASIC path is complete through
[A ticket desk of your own](site/content/basic/a-ticket-desk-of-your-own.md):
plan a small program, check its behavior, change its price, and use the preceding
debugging lesson to investigate mistakes. The path has had a consistency review;
its authored conversations pass against the original interpreter both from
fresh boots and through saved sessions between lessons. The same Markdown
supplies the published examples and acceptance checks. The main development
effort now moves to the working emulators described in milestone 6. Further
lessons can grow from the machines and software being implemented. Introduce
the 8080/6502 comparison when useful during the Apple II work.

The [pedagogical roadmap](docs/pedagogy.md#pedagogical-roadmap) defines the
learning milestones and review points, beginning with an arithmetic explorer
connected to a real CPU instruction and extending into device work and
guided analysis of substantial software.
The [web design plan](docs/web-design.md) proposes the sitemap and shared
workspace, with delivery steps from page sketches and one working example to
learning paths and machine exploration. Its browser checkpoints develop
alongside the learning milestones and build on the composition work below.

- Review page sketches for an introductory instruction lesson and a substantial
  software-analysis chapter alongside the CPU overview and example workspace.
  Exercise both short explanations and sustained reading connected to execution.
- Add a small interface for stepping, resetting, and inspecting state.
- Introduce register, memory, and instruction views that serve the
  examples while preserving each CPU's distinctions.
- Extend the established running and pausing controls as longer programs need
  faster execution, keeping execution separate from display updates.
- Turn the examples into short lessons using the same simulation components.

**Review point:** A learner can follow the program and connect the explanation
to actual execution. Inspection does not alter the machine's behavior.

## 4. Prove reuse with another composition

The simulation milestone is complete; browser inspection remains planned.
The [ROM-boot example](docs/cpus/68000/examples/rom-boot.md) connects separate
ROM and RAM through a fixed memory map. The
[8080](docs/cpus/8080/examples/echo.md) and
[68000](docs/cpus/68000/examples/echo.md) echo examples reuse the same byte-input
and byte-output devices through port and memory-mapped connections.
[Machine definitions](docs/machines/definitions.md) now describe these
components, images, connections, and reset behavior.

- Make those connections and device interactions visible in the browser.
- Reuse inspection views where they fit, without triggering device reads or
  other side effects during inspection.
- Revisit the interfaces when another concrete device or composition exposes
  a new requirement.

**Review point:** Shared components retain their behavior across compositions.
Learners can explain the differences through configuration and connections,
and follow their effects during execution.

## 5. Build the first complete machine incrementally

**First BASIC milestone complete:** a usable **Altair 8800 with BASIC**, using the
[selected configuration and acceptance criteria](docs/machines/altair-basic.md).
The initial target is 4K BASIC 3.2 with an 88-2SIO serial interface and paper-tape
loading. The executable chapter and generated devices now boot that tape and
run the BASIC program/editing transcript, with a browser terminal, execution
controls, and front-panel memory/sense switches alongside the published guide.
The integrated loading, editing, execution, Break, inspection, reset, and reload
workflow has been exercised in the browser and through automated acceptance.
Gentle programming lessons now build on this configuration. The earlier
introductory lessons retain their simplified teaching devices.

The [64 KiB front-panel laboratory](src/machines/8080/altair-panel.md)
also runs the original Dromaios *Kill the Bit* example. Its walkthrough
combines live 8080 inspection, switch input and replay from a named checkpoint.

- Author a literate machine chapter that explains and declares its components,
  memory and port maps, reset behavior, panel connections, and loading setup.
  Use the existing machine language's executable Markdown fences;
  keep the chapter as the source for generated composition and published explanation.
- Describe new devices declaratively alongside their hardware explanations,
  extending shared generation and runtimes for the behavior this machine needs.
  Develop the language through the Altair's concrete requirements.
- Connect the CPU, memory, and devices, adding machine-specific behavior and
  timing in small steps with explanations and appropriate checks.
- Build on existing ROM, program-image, and input/output support, extending
  loading and device behavior as the target software requires.
- Identify the existing emulator behavior that the new machine can replace.
- Add further peripherals and tighter timing fidelity when selected software or
  a lesson requires them; these are separate milestones beyond the first BASIC.

**Review point:** The historical loader brings BASIC to its prompt; users can
enter, list, edit, and run programs, interrupt them, and inspect the machine.
The executable descriptions explain the modeled hardware and its limitations.
This checkpoint is met for the selected configuration. It does not imply
cycle-level timing, full electrical behavior, or support for other peripherals.

## 6. Broaden the platform

**Current priority:** bring historical-machine
emulators into regular use within Dromaios. Choose one configuration and a set
of representative software for each machine, then carry it through boot,
loading, interaction, and repeatable use. Agree those acceptance criteria before
implementation, using existing emulators and hardware documentation as references.

When software works on one machine, bring up its ports on every other
supported machine that had one. Revisit that list when adding a machine.
[The Hobbit](docs/software/ports.md#the-hobbit) is the first comparison,
using the same adventure and save experiment across editions.

The [PAL Commodore 64 laboratory](src/machines/6510/commodore-64.md#using-the-laboratory)
boots BASIC, traces `PRINT 6*7` through the keyboard and VIC-II, and
[replays the calculation](docs/machines/commodore-64.md#follow-the-first-digit-of-42)
after a page reload. Its [three-voice SID](docs/machines/commodore-64.md#run-the-sid-through-a-video-delay)
[resumes a BASIC tone](docs/machines/commodore-64.md#restore-a-note-in-the-browser) mid-note.
The [1541](src/machines/6502/commodore-1541.md) boots alongside the C64
and [returns its DOS greeting over IEC](docs/machines/commodore-64.md#boot-the-drive-and-read-channel-15).
[Drive 8](docs/machines/commodore-64.md#read-a-d64-in-drive-8) reads
GCR tracks reconstructed from a D64, lists the directory and resumes
a program load after a page reload. It can also [save a program and boot
the exported disk](docs/machines/commodore-64.md#4-save-answer-and-load-it-on-a-fresh-machine)
in both emulators. [The Hobbit](docs/machines/commodore-64.md#the-hobbit)
switches from bitmap to text each frame and restores an exported adventure.
Both loaders on the [Firebird PAL rebuild of *Elite*](docs/machines/commodore-64.md#5-fly-from-lave-and-save-a-commander)
reach Lave. [Launch and fire](src/machines/6510/commodore-64.md#flying-from-lave)
to follow a joystick read to the bitmap and SID while the VIC-II draws the sight.
[Buy cargo and save a commander](src/machines/6510/commodore-64.md#saving-a-commander),
restore a checkpoint during the 1541 write and reload the exported disk after a cold boot.

The [BBC Micro Model B laboratory](src/machines/6502/bbc-micro.md#using-the-laboratory)
traces BBC BASIC from keyboard to MODE 7 and [replays sound and tape](docs/machines/bbc-micro.md#browser-laboratory-check)
across a page reload. [Drive 0](src/machines/6502/bbc-micro.md#booting-a-disc-in-drive-0)
boots *Elite* through the 8271. [Launch from Lave](src/machines/6502/bbc-micro.md#flying-from-lave),
steer and trace a laser shot through the split display and sound chip.
The [commander round trip](docs/machines/bbc-micro.md#commander-check)
follows DFS writes through a mid-sector checkpoint, SSD export and a cold
boot. This completes the initial Model B acceptance checks.

The original [Nintendo Game Boy](src/machines/sm83/game-boy.md) now runs
*Tetris* from cartridge entry through [moving the first piece](src/machines/sm83/game-boy.md#from-left-to-four-moving-blocks).
Its four-shade display matches [dmg-acid2](docs/machines/game-boy.md#3-draw-and-move).
The [laboratory](src/machines/sm83/game-boy.md#using-the-laboratory)
can [replay a move](docs/machines/game-boy.md#4-replay-the-movement-in-the-laboratory)
across a page reload, stopping on the joypad read, RAM store and sprite
transfer. Its [four sound channels](src/components/devices/specifications/dmg-sound.md)
share the divider with the timer. A [mid-sound checkpoint](docs/machines/game-boy.md#5-restore-sound-between-samples)
reproduces the remaining stereo samples exactly. The
[MBC1 controller](src/components/devices/specifications/mbc1.md) switches
ROM and RAM banks. [A fresh boot](docs/machines/game-boy.md#6-switch-banks-and-keep-a-game-save)
recovers the high score from battery-backed RAM. The
[MBC2](src/components/devices/specifications/mbc2.md) stores
[Nineline’s progress](docs/machines/game-boy.md#11-save-three-stars-in-four-bit-memory)
in its own four-bit memory. The
[MBC3](src/components/devices/specifications/mbc3.md) keeps
the ROM and RAM selectors independent. Follow the [first rival battle
and save in *Pokémon Red*](docs/machines/game-boy.md#8-save-a-party-in-pallet-town)
through a fresh boot from exported cartridge RAM. Its optional
[real-time clock](src/components/devices/specifications/mbc3-rtc.md)
keeps time across [a night in *Pokémon Gold*](docs/machines/game-boy.md#9-keep-time-in-pokémon-gold).
The [MBC5](src/components/devices/specifications/mbc5.md) extends the
[bank-aware debugger](src/machines/sm83/game-boy.md#following-a-bank-switch)
to 512 ROM banks and 16 RAM banks. The [Game Link Cable](docs/machines/game-boy.md#12-exchange-bits-between-two-game-boys)
connects two consoles. Restore a two-player *Tetris* match halfway through
a byte and replay both players’ moves. [Trade two starters in Pokémon Red](docs/machines/game-boy.md#13-trade-between-two-trainers)
and verify each player’s independent battery save after a cold boot.

The [Game Boy Color](src/machines/sm83/game-boy-color.md) shares the SM83
and cartridge controllers. Its [hardware checks](docs/machines/game-boy-color.md)
cover cartridge modes, banked RAM, double speed, colour rendering and
video DMA. The [shared laboratory](src/machines/sm83/game-boy-color.md#using-the-laboratory)
inspects both models and restores each checkpoint on its original hardware.
In *Pokémon Crystal*, the title and main menu match the original emulator.
The [starter and save walkthrough](docs/machines/game-boy-color.md#3-laboratory-and-software)
continues after a cold boot. Link play still uses two original Game Boys.

The [Sinclair ZX Spectrum 48K laboratory](src/machines/z80/spectrum-48k.md#using-the-laboratory)
boots the original ROM and runs `PRINT 6*7` through interrupt-driven keyboard
scans on its own clock. Its walkthroughs trace [a keypress to the display](src/machines/z80/spectrum-48k.md#following-print-from-the-keyboard-to-the-screen)
and [a BASIC tone to the speaker](src/machines/z80/spectrum-48k.md#hearing-the-speaker).
It can [save a BASIC program to tape](src/machines/z80/spectrum-48k.md#saving-a-program)
and [restore an adventure in The Hobbit](docs/machines/zx-spectrum-48k.md#5-save-and-restore-the-hobbit)
from an exported recording after a cold boot. Held keys let you
[walk between rooms and replay a jump in Jet Set Willy](src/machines/z80/spectrum-48k.md#playing-jet-set-willy).
In *Elite* you can [launch from Lave and replay a laser shot](src/machines/z80/spectrum-48k.md#launching-from-lave-in-elite)
or [buy cargo and save a commander](src/machines/z80/spectrum-48k.md#saving-a-commander-in-elite)
to a tape you can reload after a cold boot.
An optional Kempston interface lets you compare keyboard and joystick
input in [Daley Thompson’s Decathlon](docs/machines/zx-spectrum-48k.md#8-run-the-100-metres).

The **Macintosh 128K** has met its [desktop and application milestone](docs/machines/mac-128k.md).
The ROM boots Finder through the Sony driver. With one or two drives, the
user can copy documents, draw in MacPaint, paste into MacWrite and reopen
saved work after a cold boot. The [laboratory](src/machines/68000/mac-128k.md#using-the-laboratory)
connects those actions to traps, heap objects, disk transfers and pixels.
The [512K configuration](src/machines/68000/mac-512k.md) runs [The Hobbit](docs/machines/mac-128k.md#the-hobbit)
with the same ROM and drives.
Return to [timing and peripheral fidelity](src/machines/68000/mac-128k.md#what-this-machine-models)
when a specific program or hardware comparison calls for it.

The [TRS-80 Color Computer](docs/machines/coco.md) has completed its initial
ROM BASIC milestone, using **dromaios-coco** as its primary reference and the
existing generated 6809. The [native executable chapter](src/machines/6809/coco.md)
now owns a clocked 32 or 64 KiB model with Extended and Disk BASIC, cassette,
ROM cartridges, sound, joysticks, and independently produced software acceptance.
The laboratory combines shared debugger tools with device inspection and saved
sessions. Physical DRAM aliasing, bus-cycle timing and contention, and
additional peripheral hardware remain separate fidelity milestones.

The **IBM PC/XT** runs the generated 8088 and uses **dromaios-pc** as its
primary reference. Its
[reference audit and acceptance specification](docs/machines/pc-xt.md) select
original XT firmware reaching ROM BASIC with CGA text, then DOS through a native
360 KiB floppy-controller/DMA path. The reference's host BIOS services establish
useful software examples but do not establish native hardware boot. The generated
board now passes original POST and empty-drive bootstrap, reaching ROM BASIC
with [stored programs and repeatable keyboard sessions](src/machines/8088/pc-xt.md#rom-basic-sessions).
Its laboratory runs these sessions with segmented 8088 inspection, a BIOS
walkthrough, and shared change/watch histories. The board also
[cold-boots MS-DOS 3.30 from a 360 KiB floppy](src/machines/8088/pc-xt.md#cold-booting-ms-dos-330)
and runs `VER` and `DIR`. After a [disk exchange](src/machines/8088/pc-xt.md#changing-disks-at-the-dos-prompt),
DOS can display a text file and run a COM program. The laboratory's drive A
accepts local disks and includes the mounted disk in its checkpoints. DOS can
[create a file on a writable copy and read it after exporting the image and booting afresh](src/machines/8088/pc-xt.md#saving-a-dos-file-across-a-fresh-boot).
The [fixed disk adapter](src/machines/8088/pc-xt-fixed.md) boots DOS
from C through IBM's ROM and DMA channel 3 with either display. The
[combined configuration](src/machines/8088/pc-xt-ega-fixed.md) runs an
EGA graphics program from C. The [640×350 EGA exercise](docs/machines/pc-xt.md#9-640350-ega)
checks every pixel and traces the instruction that changes the last one. The
[persistent disk library](docs/machines/pc-xt.md#7-persistent-disk-library)
retains images and edits across reloads. The [Microsoft mouse](docs/machines/pc-xt.md#10-microsoft-serial-mouse)
drives a DOS application through COM1 and IRQ4. The
[Windows 2.0 walkthrough](src/machines/8088/pc-xt-ega-fixed.md#a-page-in-windows-write)
brings those devices together. Microsoft Setup installs Windows on C, the
mouse opens Write, and an exported disk reopens the document after a cold boot.
The XT has reached its [playable Ultima V milestone](docs/machines/pc-xt-ultima-v.md#journey-onward)
on CGA and EGA. Journey Onward loads the party from the Player disk, lets
the player leave Iolo’s hut for Britannia, and resumes a saved game after a
fresh boot. The laboratory walkthrough connects the disk exchange, a step
south and the reloaded party to the DOS calls and RAM bytes behind them.
Introduce further abstractions through concrete requirements.

The [Apple II Plus](docs/machines/apple2.md) already has ROM BASIC, graphics,
Language Card banking, DOS 3.3, [ProDOS](docs/software/prodos-apple2.md) and a laboratory. Native DOS can
[save an Applesoft program and run it after a fresh boot from the exported disk](src/machines/6502/apple2.md#saving-answer-across-a-fresh-boot).
The laboratory’s drive controls run the same session with writable copies,
downloaded disks, and checkpoints that retain disk edits. CPU clocks now drive
Run pacing, speaker audio, the Disk II byte stream, and the
[paddle timers](src/machines/6502/apple2.md#the-game-port). The Applesoft
[subroutine profiler](docs/software/apple2p-rom.md#profiling-applesoft-subroutines)
uses the same clock to separate a routine's own time from nested calls. The selected
[Mystery House opening](docs/software/mystery-house.md) boots through DOS and
reaches the entry hall, with independently checked pictures and checkpoint replay.
Extend compatibility through complete software sessions, including game-level
save/restore, rather than treating this opening as a finished game acceptance.
New hardware behavior should be authored in executable
machine and device chapters where the existing language expresses it clearly.

"Fully working" is measured against that selected configuration and software:
the required display, keyboard, sound, storage, and other devices work together,
with usable browser controls and regression checks for complete sessions.
Record any remaining fidelity limits in the executable machine and device
chapters. Author the hardware declaratively and literately, developing shared
components through the requirements of these working machines.

- Add machines in an order we choose as the component library develops,
  using the selected software targets in [CPU scope](docs/cpus/scope.md#intended-eventual-scope)
  to guide each machine's milestones.
- Grow reusable device models, teaching views, and specialist instruments.
- Bring tutorial examples onto the same components used by complete machines.
- Add further CPU models and variants from the [intended scope](docs/cpus/scope.md#intended-eventual-scope),
  beyond the initial eight, when selected machines need them. Test shared execution
  and inspection conventions against each new case; their implementation order remains open.
- Develop [detailed software guides](docs/pedagogy.md#7-understand-substantial-software-through-guided-execution)
  that connect program and subsystem analysis, line-by-line commentary, and
  interactive demonstrations to execution. Individual routine studies can
  begin earlier as their requirements become available.

**Review point for each addition:** The new case works, existing cases still
work, and shared abstractions remain understandable.

## 7. Replace the existing projects gradually

For each emulator and tutorial section, agree what replacement requires:
software behavior, input/output, inspection features, and learning experience.
Validate those requirements before treating that part of the migration as done.

The migration order will follow what we learn. The end state is a single
Dromaios platform with machine compositions, reusable components, and lessons
that expose how those machines work.
