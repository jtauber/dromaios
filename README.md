# Dromaios

An in-browser emulation platform for exploring how computers work.

The platform lives at [jtauber/dromaios](https://github.com/jtauber/dromaios).

Dromaios brings together the existing Altair, TRS-80 Color Computer, Game Boy,
Apple II, Macintosh, IBM PC, and microcomputer tutorial projects. Each machine
will be built primarily by configuring and connecting reusable components.
The eventual aim is for this platform to replace the separate emulators.

In the [BBC Micro Model B laboratory](src/machines/6502/bbc-micro.md#using-the-laboratory),
trace `PRINT 6*7` from the keyboard to the MODE 7 screen. Restore a tone
mid-note or [follow a BASIC program onto tape and back](src/machines/6502/bbc-micro.md#following-answer-through-the-cassette-interface).
Both Dromaios and jsbeeb [load the exported tape](docs/machines/bbc-micro.md#sound-and-tape-check)
and print `42`. On [Drive 0](src/machines/6502/bbc-micro.md#booting-a-disc-in-drive-0),
follow `*CAT` through Acorn DFS or use Shift-Break to boot *Elite*.
[Launch from Lave](src/machines/6502/bbc-micro.md#flying-from-lave) and trace
a laser shot from the keyboard to a white pixel above the colour dashboard.
Or [save a commander](src/machines/6502/bbc-micro.md#saving-a-commander),
replay half a sector write and boot the exported disc. See
[CPU and machine scope](docs/cpus/scope.md#intended-eventual-scope) for the
full target list and selected software targets.

In the [PAL Commodore 64 laboratory](src/machines/6510/commodore-64.md#using-the-laboratory),
boot BASIC V2 and [follow `PRINT 6*7`](src/machines/6510/commodore-64.md#follow-print-67)
from the P key to the VIC-II character bitmap. Save a checkpoint with P
held and replay the calculation after a page reload. Both the prompt
and the answer [match VICE pixel for pixel](docs/machines/commodore-64.md#follow-the-first-digit-of-42).
[Play a tone in BASIC](src/machines/6510/commodore-64.md#play-a-tone-in-basic)
and inspect the SID while the note sounds. In the
[1541 chapter](src/machines/6502/commodore-1541.md), follow the second
processor from reset to [the drive’s first reply](docs/machines/commodore-64.md#boot-the-drive-and-read-channel-15).
[Mount a read-only D64](src/machines/6510/commodore-64.md#read-a-disk-in-drive-8)
in Drive 8, list its directory and resume halfway through loading `ANSWER`.
Or [save the program](src/machines/6510/commodore-64.md#save-a-program-in-drive-8)
on a private copy and load the exported disk in VICE.
In [*Elite*](src/machines/6510/commodore-64.md#flying-from-lave), launch
from Lave and follow one joystick read to the laser beam and SID pulse.

The purpose is primarily pedagogical. Users should be able to follow an
instruction, inspect registers and memory, understand a device, and explore how
the parts of a machine interact. Running software gives those explorations a
concrete setting.

An eventual goal is detailed software guides that connect program architecture
and line-by-line analysis to interactive demonstrations and live execution.
The [pedagogical roadmap](docs/pedagogy.md#pedagogical-roadmap) develops this
path from individual calculations to understanding substantial programs.

## Processor guides

[microcomputer.world](site/README.md) presents guides to all ten processors,
drawn directly from their executable specifications. Ryland builds the pages;
Sauvignon renders architecture diagrams and state maps derived from the
specifications. Build and preview it locally with the separate site toolchain.
GitHub Actions validates and publishes pushes to `main` through GitHub Pages.
Introductory lessons include real 8080 execution with visible register and memory state.

## The name

**emulator → emu → Dromaius → Greek δρομαῖος (dromaios)**

An emu pun with a Greek connection. Dromaius is the emu's genus; its name derives
from δρομαῖος, meaning swift-running.

## How we will build it

This is a fresh start, developed slowly in small, reviewable pieces. Design,
implementation, and explanation are part of the same work. Each change should
be small enough to understand before we build on it.

- **Compose machines from components.** Reuse CPU, memory, and device models
  where the hardware permits it, with explicit machine wiring and configuration.
- **Make descriptions executable.** Extend the literate CPU approach to machine
  compositions and devices, keeping explanations beside the declarations that
  generate their implementation.
- **Make execution observable.** State changes and interactions should support
  inspection and teaching from the beginning.
- **Keep hardware distinctions visible.** Shared conventions should preserve
  the differences between CPUs, devices, and machines.
- **Separate simulation from the browser interface.** The same models should
  support automated checks, interactive lessons, and a complete machine UI.
- **Develop abstractions through concrete examples.** Exercise shared CPU and
  inspection interfaces across distinct architectures. Use a rule of three to
  judge generalizations, including examples that expose hardware differences.
- **Explain the model's limits.** Teaching views should make clear what is
  simulated, simplified, or still missing.

## AI declaration

Dromaios is being agentically coded with close human review. AI agents help
write code, tests, and documentation; the human maintainer directs the design,
reviews changes, and makes the final decisions. Development proceeds in small
steps so that understanding the implementation remains central to the process.

Every commit waits for the maintainer's review and explicit go-ahead. Coding
agents follow this rule in [AGENTS.md](AGENTS.md).

## Status

The platform has instruction-level models with complete documented opcode coverage
for the 8008, 8080, 6800, 6502, Z80, 6809, 8088, 68000, 6510 and SM83. Small examples cover
CPU-and-RAM programs, ROM boot, mapped memory, and shared byte-input and
byte-output devices. They run through a shared CPU runner and are tested
independently of the browser. The [example catalog](docs/README.md#cpu-examples)
links to their specifications. The [website](site/README.md) includes
introductory byte and memory explorations and a register lesson running the 8080
in the browser. The teaching path now reaches the
[Altair 8800's memory controls](docs/machines/altair-memory.md) and
[manual program entry and execution](docs/machines/altair-program.md), and continues
through text, buffers, and subroutines to a small command prompt. The first
historical-machine milestone, a [working Altair with BASIC](docs/machines/altair-basic.md),
is complete at its declared fidelity. Its generated machine loads the original
tape and runs BASIC headlessly and in the browser, with a terminal and front-panel
memory and sense-switch controls. Literate BASIC lessons use that machine, with
authored conversations checked against the interpreter. The separate
[64 KiB Altair laboratory](src/machines/8080/altair-panel.md) lets you enter
a program by hand or follow *Kill the Bit* from the switches to the 8080
and back to the data lights. The earlier introductory lessons retain their
teaching devices.

The [Apple II Plus](docs/machines/apple2.md) runs Applesoft BASIC, DOS 3.3 and
[ProDOS with BASIC.SYSTEM](docs/software/prodos-apple2.md).
Its laboratory supports writable disk copies, paddle and button input, and
[subroutine timing](docs/software/apple2p-rom.md#profiling-applesoft-subroutines). The
[TRS-80 Color Computer](src/machines/6809/coco.md) has a clocked 32 or 64 KiB
profile with ROM BASIC, keyboard and joystick input, sound, cassette, disk, and
ROM cartridges. Its laboratory provides shared debugger tools, CPU/memory/device
inspection, local media loading, and repeatable snapshots. The executable chapter
owns the current model and software acceptance; the
[reference audit](docs/machines/coco.md) records the initial comparison.
The [IBM PC/XT](docs/machines/pc-xt.md) now runs original firmware through POST
and empty-drive bootstrap into ROM BASIC on the existing 8088. Native keyboard
input edits, lists, and runs stored programs, with Ctrl-Break, firmware warm boot,
and repeatable [saved sessions](src/machines/8088/pc-xt.md#rom-basic-sessions).
With a 360 KiB system disk, the XT
[cold-boots MS-DOS 3.30](src/machines/8088/pc-xt.md#cold-booting-ms-dos-330)
and runs `VER` and `DIR`. A separate [fixed disk configuration](src/machines/8088/pc-xt-fixed.md)
uses IBM's adapter ROM to partition, format and boot drive C under DOS.
The [XT laboratory](src/machines/8088/pc-xt.md#using-the-laboratory)
shares a persistent disk library across CGA and EGA, each with or without a
[fixed disk](src/machines/8088/pc-xt-ega-fixed.md).
The [serial mouse walkthrough](src/machines/8088/pc-xt-ega.md#follow-a-mouse-packet)
follows a movement through COM1 and a DOS driver to the EGA pointer.
The [Windows 2.0 walkthrough](src/machines/8088/pc-xt-ega-fixed.md#a-page-in-windows-write)
follows a line in Write to drive C and back after a cold boot. Checkpoints
restore mounted images and transfers in progress, including a partial mouse
packet or a sector being written.

The [Macintosh 128K and 512K laboratory](src/machines/68000/mac-128k.md#using-the-laboratory)
boots into Finder with one or two 400 KiB drives. Draw in MacPaint, paste the
picture into MacWrite and reopen the saved letter after booting the exported
disk. Follow the [picture](src/machines/68000/mac-128k.md#copying-a-picture-from-macpaint-to-macwrite)
through the clipboard, RAM and the document on disk. Switch to 512 KiB to
[save and restore The Hobbit](src/machines/68000/mac-128k.md#the-hobbit).

The [ZX Spectrum 48K laboratory](src/machines/z80/spectrum-48k.md#using-the-laboratory)
boots the original Sinclair ROM. [Follow `PRINT 6*7`](src/machines/z80/spectrum-48k.md#following-print-from-the-keyboard-to-the-screen)
from a keyboard switch through the BASIC calculator to one dot of the 4.
Inspect the ULA, set Z80 breakpoints and watch memory accesses.
[Save the same calculation on tape](src/machines/z80/spectrum-48k.md#saving-a-program)
and run it after a cold boot. Named checkpoints can resume midway through
a keystroke, a tone or a tape transfer.

The [Nintendo Game Boy laboratory](src/machines/sm83/game-boy.md#using-the-laboratory)
starts at cartridge entry with a local ROM-only, MBC1, MBC2, MBC3 or MBC5 image. Inspect
[bank switches and battery saves](src/machines/sm83/game-boy.md#following-a-bank-switch)
or follow the
[Sharp SM83](src/components/cpus/specifications/sm83.md) through the first
4,096 stores in *Tetris* and the [first interrupt](src/machines/sm83/game-boy.md#the-first-interrupt-in-tetris).
Save the first piece, [trace a press of Left](src/machines/sm83/game-boy.md#from-left-to-four-moving-blocks)
from the joypad through work RAM to the display and replay it from the
same checkpoint after a page reload. The [Sound inspector](src/machines/sm83/game-boy.md#from-the-divider-to-the-headphones)
shows all four channels and the path from wave RAM to the stereo outputs.
[Link two Game Boys](src/machines/sm83/game-boy.md#two-players-on-one-cable)
to follow a two-player match one bit at a time.

The [Game Boy Color](src/machines/sm83/game-boy-color.md) adds banked
video and work RAM, a second CPU speed, colour palettes and video DMA.
Both models share [one laboratory](src/machines/sm83/game-boy-color.md#using-the-laboratory).
Follow a dot back to its tile and palette, [continue a saved game](docs/machines/game-boy-color.md#3-laboratory-and-software)
in *Pokémon Crystal* or switch back to *Tetris* on the original hardware.

All ten models use shared instruction definitions that generate
execution and explanations. [CPU implementation coverage](docs/cpus/coverage.md)
tracks literate authoring, source footprint, supported features, and remaining
gaps, including timing. Executable [literate CPU chapters](docs/cpus/literate-specifications.md)
define all ten models, including public classes and integration
metadata; no CPU-specific handwritten implementation remains. The [roadmap](ROADMAP.md) describes the
development stages.

The implementation uses **TypeScript**, compiled to JavaScript ES modules,
with **Node.js 24 LTS** and its built-in test runner for development.

Each example has a deliberately small scope: a short program, the components
it needs, and a way to step through it and inspect what changes.

## Development

Use Node.js 24 and its bundled npm. With nvm, run `nvm install` and `nvm use`
from this directory; [.nvmrc](.nvmrc) selects the major version. Other Node
version managers work too. For a Homebrew `node@24` installation, select it
for the current shell with `export PATH="$(brew --prefix node@24)/bin:$PATH"`.

```sh
npm ci
npm test
```

`npm ci` installs the locked development dependencies. `npm test` cleans generated
code, generates instruction bodies from the [CPU specifications](docs/cpus/literate-specifications.md),
devices from their [literate specifications](docs/devices/literate-specifications.md),
and factories from the [machine definitions](docs/machines/definitions.md),
checks the simulation without Node or browser ambient types, compiles the source,
scripts, and tests, and runs the compiled tests.
`npm run build` performs the same checks and compilation without running tests.
`npm run check:src` regenerates all three outputs and runs the simulation check
using [tsconfig.src.json](tsconfig.src.json), without emitting JavaScript.
`npm run generate:cpus` compiles literate chapters and refreshes generated state schemas, instruction bodies, execution bindings, and chapter-declared public CPU modules.
`npm run generate:devices` refreshes device classes and their construction/wiring catalogue.
`npm run generate:machines` refreshes just the generated TypeScript factories.
Run CPU and device generation first after a clean or a change to their chapter-owned contracts.

The tracked [expanded instruction listing](docs/cpus/semantic-examples.md) is
generated separately. After changing definitions or their descriptions, run
`node scripts/describe-cpu-semantics.ts` and review the resulting documentation.
Add `--check` to check freshness without writing; the full test suite also
checks this listing, but the build does not refresh it.

Optional [Zed language support](editors/zed/README.md) adds syntax highlighting
and bracket matching for `.machine` files, literate `machine` and `cpu` fences,
and `.cpu` snippets. Its build and tests use a separate, locked editor toolchain; the
simulation workflow above stays independent.

For focused checks, select a CPU and optionally filter test names:

```sh
npm test -- z80
npm test -- 8008 --test-name-pattern=interrupt
npm run test:built -- z80 --test-name-pattern=interrupt
```

A CPU selection includes its component tests and machine examples, but omits
shared-helper and semantics tests. `test:built` skips the build; use it only
while the compiled output is current. With no CPU, name, or shard selection,
either command runs the whole suite, including shared helpers, semantics,
the parser, generators, and runner. Keep `npm test` as the final regression
check; focused runs retain the selected tests' exhaustive cases and assertions.

CPU tests can use topic files under `tests/components/cpus/<cpu>/`, as the Z80
does for arithmetic, transfers, control flow, prefixes, ports, and interrupts.
This lets Node run independent topics in separate processes. Shared fixtures
and independent expected-value calculations belong in `helpers.ts`, which
registers no tests. Smaller CPU suites can keep their existing single file.

Generated TypeScript, compiled output, and `node_modules/` are ignored by Git;
the generated instruction listing is tracked. There are no runtime dependencies;
machine parsing happens during the build. The simulation source uses no Node or
browser APIs.

The [GitHub Actions workflow](.github/workflows/ci.yml) runs `npm ci` and
`npm test` on pushes and pull requests, using the Node version in `.nvmrc`.
Four parallel jobs use Node's `--test-shard` option to divide the complete test
file list, including shared-helper and semantics tests. Each file runs in one
job; newly added tests are included automatically. Each job has a 30-minute
limit, and a failure leaves the other jobs running so their results are available.
To reproduce one job locally, use `npm test -- --test-shard=1/4` (or `2/4`,
`3/4`, `4/4`); run all four shards or plain `npm test` for the full suite.
A separate job installs and tests the Zed editor tooling.

Runtime imports along the generator's native TypeScript path use `.ts`
extensions: the build script, parser, CPU modules, and their shared helpers.
TypeScript rewrites those extensions to `.js` when compiling. Other imports
use `.js`, resolving to the same compiled ES modules.
Tests live under `tests/` and state expected behavior independently of the code
they exercise. Files under `tests/types/` check public TypeScript contracts
during compilation; they are not executed as runtime tests.

## License

Released under the [MIT license](LICENSE).

## Repository guide

- [ROADMAP.md](ROADMAP.md) describes the stages and review points.
- [Web design and site structure](docs/web-design.md) proposes the sitemap,
  exploration workspace, detailed software-guide layouts, visual direction,
  and steps toward the website.
- [Documentation](docs/README.md) is the entry point for architecture, CPU
  scope, model contracts and coverage, example specifications, machine
  definitions, and reference notes.
- [src/components/memory/](src/components/memory/) contains RAM, ROM, memory
  connections, and fixed memory maps.
- [src/components/cpus/](src/components/cpus/) contains the CPU models,
  stored-state descriptions, authored instruction definitions, shared helpers,
  detached snapshots, and step records.
- [src/components/devices/](src/components/devices/) contains the shared byte-input
  and byte-output devices.
- [src/machines/](src/machines/) contains `.machine` definitions, their parser,
  and example setup support for CPU, memory, and device compositions.
- [src/runtime/](src/runtime/) provides bounded CPU execution with retained
  step records.
- [tests/](tests/) checks component behavior, instruction definitions and
  generation, machine parsing and examples, execution support, and public types.

## Existing work

The [machine parity report](docs/machines/parity.md) tracks which workflows
have working replacements and which still need the earlier emulators.

These projects are our primary references for behavior, teaching ideas,
inspection tools, and examples:

| Project | Reference repository |
| --- | --- |
| Altair 8800 | `dromaios-altair` |
| TRS-80 Color Computer (CoCo) | `dromaios-coco` |
| Game Boy and Game Boy Color | `dromaios-gameboy` |
| Apple II | `dromaios-apple2` |
| Macintosh 128K | [dromaios-mac comparison and native acceptance](docs/machines/mac-128k.md) · [From Happy Mac to Finder, MacPaint and MacWrite](src/machines/68000/mac-128k.md) |
| IBM PC XT, with an AT scaffold | `dromaios-pc` |
| Microcomputer tutorial | `microcomputer-tutorial` |

CPUjs and applepy are historical references only. The new platform's design
will develop from the small examples we build here; existing implementations
are evidence to examine, including their assumptions and limitations.
