# Architecture sketch

This describes the current simulation architecture and the planned browser and
teaching layers. Interfaces continue to develop through concrete examples.

The introductory examples were built for the **8080, 6502, and 6809**, in that
order. Their differences inform shared interfaces; see
[CPU scope](cpus/scope.md) for the selection rationale and intended targets.

## Implementation language and future definition languages

The implementation uses **TypeScript** for component models, shared instruction
definitions, validation, and generation. The `.machine` language describes
example state, byte images, and component wiring. Definitions already drive
state validation, execution, and explanations; disassembly and richer inspection
tools remain possible additional consumers. Expected behavior is checked
independently against hardware documentation.

The CPU language implements **literate programming**: each
[executable chapter](cpus/literate-specifications.md) combines explanations with
formal definitions in Markdown `cpu` fences. All ten current models are
authored entirely in these chapters at their declared instruction-level fidelity,
including state, instruction behavior, lifecycle policies, and public APIs.
The chapters are both readable documentation and the sole processor-specific
implementation sources. Validation reports diagnostics against the document;
generation binds the definitions to shared TypeScript runtimes. Refining the
language and its explanations through these architectures remains active
work, as does expanding the hardware behavior that the models represent.

This approach also defines the working
[Altair with BASIC](machines/altair-basic.md): a readable machine chapter with
executable composition fences, plus device descriptions that declare state,
registers, and transitions beside their explanations. The machine generator
accepts standalone `.machine` files and Markdown `machine` fences, sharing
fence extraction with CPU chapters. Related configurations can
[share named parts](machines/definitions.md#sharing-parts-between-configurations).
For example, the XT selects a display and storage controller at build
time, then checks all wiring together. The
[polling lesson](../src/machines/8080/altair-polling-lesson.md) proves this authoring
path. The [MC6850 polling profile](../src/components/devices/specifications/mc6850-polling.md)
now generates a serial device through shared typed state/effect definitions;
its chapter also declares the public API and wiring capabilities. The
[device guide](devices/literate-specifications.md) describes this bounded extension.
Extend the language
and the shared generation machinery as the Altair requires them,
preserving source locations and avoiding parallel handwritten definitions.

The current [stored-state descriptions](cpus/implementation.md#stored-state-descriptions)
are one such example: CPU-owned fields and constraints drive constructor
validation, snapshot copying, machine parsing, and public state types. The
types are derived from those descriptions. Chapters can also define read-only
snapshot views and actions on stored state, using the same ordered representation
and generator as instructions. Runtime boundaries invoke those operations and
assemble public snapshots and records.

The [instruction definitions](cpus/instruction-semantics.md) cover the documented
instructions of all ten models, pairing formal behavior with prose. Validation
and generation produce both expanded explanations and
typed TypeScript bodies. Generated tables bind those bodies to stored state and
narrow execution contexts. Chapter execution contracts select shared byte,
segmented, or word execution and entry sequencing, supplying processor-specific
decoding, state transitions, and exception policies. Public classes, recording,
and boundary guards are generated or shared; no handwritten CPU core remains.
Chapter state blocks generate stored-state schemas and types; partial chapters
used in language tests can validate references to externally supplied schemas.
Schema generation precedes instruction generation and machine parsing, while
runtime consumers load small schema modules separately from expanded instruction data.

The rule of three applies to these generalizations too. The 8080, 6502, and
6809 examples established the first comparisons; all ten CPUs now exercise
the shared definitions. Further language and component descriptions should
likewise develop through concrete examples that preserve hardware distinctions.

The [Zed extension](../editors/zed/README.md) uses Tree-sitter grammars
for editing machine definitions and `cpu` fences. The application parsers and CPU state descriptions
own validation; editor tooling recognises syntax and is built independently.

## The pieces

**Components** model CPUs, memory, and devices. Each owns its relevant state and
exposes the operations and connections that other components need. A CPU's
registers, flags, instruction semantics, and timing remain specific to that CPU.

**Machine compositions** select components and connect them. Current definitions
describe memory maps, device connections, reset wiring, clocks and initial
state. The [Apple II](../src/machines/6502/apple2.md) and
[BBC Micro](../src/machines/6502/bbc-micro.md) share the generated 6502.
The BBC's [board runtime](../src/machines/6502/bbc-micro/runtime.ts)
advances peripherals during slow bus transfers and supplies the IRQ
level and latched NMI edge at each CPU poll. Its [drive](../src/machines/6502/bbc-micro/drive.ts)
presents rotating sector records to the [8271](../src/components/devices/specifications/intel-8271.md).
Acorn DFS runs in sideways ROM and installs an NMI routine in RAM
to transfer each byte. On writes the controller requests data two
byte times ahead of the head. Checkpoints retain both pending bytes
and the partly written private surface.
The [Video ULA](../src/components/devices/specifications/bbc-video.md)
supplies fetch addresses, pixel timing and colours. The
[bitmap renderer](../src/machines/6502/bbc-micro/bitmap.ts) runs on the
board clock even when the screen panel is hidden. Preserving both the
completed field and the partly scanned field makes a mid-screen mode
change reproducible across restores.

The [PAL Commodore 64 audit](machines/commodore-64.md#1-take-the-bus-away-from-the-processor)
shows why the [6510](../src/components/cpus/specifications/6510.md) needs
individual bus transfers. It shares the 6502 instruction definitions.
The compiler includes discarded reads for the 6510, leaving the Apple II
and BBC Micro with their instruction-level access records. The
[board](../src/machines/6510/commodore-64/bus.ts) advances the
[PAL raster](../src/components/devices/specifications/mos-6569.md)
and [CIA timers](../src/components/devices/specifications/mos-6526.md)
during held reads as well as completed transfers. The
[machine chapter](../src/machines/6510/commodore-64.md) maps CPU memory
through the processor port. CIA2 selects the independent VIC-II bank.
The [laboratory](../src/machines/6510/commodore-64.md#using-the-laboratory)
shares the BBC Micro's register, instruction and disassembly views. Its
memory inspector can follow either chip or show physical RAM. It reads
CIA state without acknowledging interrupts.
A checkpoint includes the current row of screen codes, ink colours
and partially drawn display, alongside the keyboard contacts and pending
interrupts.

The current flat-RAM examples use [defineRamExample](../src/machines/ram-example.ts)
to share setup code. Each definition supplies a concrete CPU constructor,
initial state, RAM size, addressed byte blocks (including any reset vector),
and an optional caller completion address. The helper creates fresh RAM and
CPU instances without reset or execution; each CPU constructor still owns
copying and validating its state. Example exports retain their concrete CPU
types. More complex machine wiring should extend these descriptions as it develops.

The setups are [machine definitions](machines/definitions.md) written in a small
language for CPU state, hexadecimal byte images, and component wiring. Definitions
and their tests are grouped by CPU; generated factories mirror their folders.
A build step validates the definitions, generating calls to the shared helper
for flat RAM or direct constructors and connections for composed machines. The
parser imports stored-state descriptions from the CPU modules. TypeScript
checks generated calls against the selected CPU and component types. The
generated factories are ordinary ES modules, so loading a machine requires no
parser, file access, or asynchronous initialization.

The [first mapped composition](cpus/68000/examples/rom-boot.md) connects
owned ROM and RAM through a [fixed memory map](machines/memory-map.md). Regions
translate physical addresses into local component addresses; holes and ROM
writes report bus errors. The map owns routing and components own storage.
The [Apple II composition](../src/machines/6502/apple2.md) uses fixed-size
[memory windows](machines/language.md#memory-windows) to select separate read
and write destinations through pure device views. The generator emits direct
closures; device chapters own the selection latches and storage remains in
named RAM/ROM components. Addressed device bindings let a chapter decode local
address bits once instead of listing a separate source for each switch alias.
The 8080, Z80 and 8088 have directional byte-port connections. A
[port mask](machines/language.md#ports-and-reset) lets a device respond to
aliases. The [Spectrum](../src/machines/z80/spectrum-48k.md) selects the ULA
on every even port and passes the upper address lines to its keyboard inputs.
The [Game Boy](../src/machines/sm83/game-boy.md) selects compatible cartridges
by size and header. Its cartridge device receives a verified image at
construction. The [cartridge controller](../src/machines/sm83/cartridge.ts)
directs both CPU and DMA reads to the selected banks.
Each snapshot identifies the installed image by its full
digest, just as it does for [fixed firmware](machines/definitions.md#external-rom-images).
The [Game Boy Color](../src/machines/sm83/game-boy-color.md#changing-speed)
uses the same SM83 and cartridge controllers with a fixed board clock.
The [shared runtime](../src/machines/sm83/runtime.ts) counts two or four
LCD dots per CPU machine cycle, so changing speed leaves the LCD, audio
and cartridge clock on the same timebase.
The [serial ports](../src/machines/sm83/game-boy.md#one-clock-wire-and-two-data-wires)
own the partially shifted bytes. The [link cable](../src/machines/sm83/link.ts)
brings two CPUs to each scheduled shift on a common clock, samples both
outputs and crosses the data lines. A paired checkpoint stores the two
machine snapshots together. The laboratory retains a bounded trace of
both data lines, including any partially observed byte. That trace is
independent of the state that drives the cable.

The language also supports explicit machine reset and 68000 device-reset lists. Host output
callbacks are named factory arguments; input offers and execution remain host
operations. More elaborate devices and interrupt wiring should follow the same
literate, declarative direction, with shared TypeScript support where needed.

The [byte-output device](devices/byte-output.md) uses the same memory connection.
It owns a single register and notifies a host callback on each write; the host
owns the output stream. The [ROM-output composition](cpus/68000/examples/output.md)
maps the register and connects the CPU's RESET instruction to device reset.
The [byte-input device](devices/byte-input.md) owns a pending-byte latch with
readiness and consuming reads. The [8080](cpus/8080/examples/echo.md) and
[68000](cpus/68000/examples/echo.md) echo examples reuse both devices through
port and memory-mapped connections. Host code supplies input and retains output
history; machine reset and CPU-only reset have distinct effects.

**Execution support** coordinates stepping, running, pausing, and eventually
emulated time. Browser display updates should not define the machine's timing.
The execution granularity and fidelity of each model need to be explicit.
The [CPU runner](runtime/runner.md) provides synchronous execution with an
explicit step budget, caller completion addresses, and CPU-specific records.
It stops on completion, halt, waiting, unsupported attempts, or the step limit.
The [serial session](runtime/serial-session.md) owns host tape/keyboard queues,
captures raw output, and runs bounded batches around a generated machine.
Its STOP/resume and reset/reload controls are separate from guest software commands.
The [browser serial scheduler](../site/interactive/serial-execution.ts) yields
between bounded batches for the 4 KiB Altair, with a bounded printing
terminal and recent trace. The site publishes the executable machine chapter
alongside these controls; the chapter also owns the selected media identity.

The [64 KiB Altair](../src/machines/8080/altair-panel.md) shares the panel's
PC controls and the sense-switch device. The laboratory derives status and
held output from completed CPU accesses, so even output to an unconnected
port can be inspected. Named checkpoints retain those observations alongside
the machine snapshot.

The site's [paced execution controller](../site/interactive/execution-controller.ts)
adds cancellable scheduling between individual instructions and bounded recent
records, independent of the DOM and CPU model. The
[Altair running lesson](machines/altair-running.md) supplies its browser timers
and readiness policy. This reading pace does not model the machine's clock.

**Inspection** exposes state and activity for exploration. Common views should
work across components where meaningful, with specific views for distinctive
hardware. Reading a device for inspection must not accidentally trigger the
side effects of a CPU access, such as clearing an interrupt. The CPU models
expose detached state snapshots and instruction access records. Both byte devices
likewise expose detached snapshots without consuming input or emitting output.

**The browser interface** begins with byte, arithmetic, and memory lessons in
`site/interactive/`. The memory lesson imports a generated component-only
`.machine` factory and reads and writes its real RAM. Selection, representation,
and prompts remain in the lesson; machine definitions describe components and
initial contents. The register lesson loads a generated 8080 machine, advances
one instruction per action, and displays detached snapshots and execution
records. Its memory editor exposes a small data range, keeping program bytes
outside that range. Broader controls, displays, and inspectors remain planned.
Components remain usable without the DOM or a browser render loop. Specialist
instruments, such as an Applesoft BASIC inspector, can add software knowledge
through the inspection interface.

**Lessons** combine small programs, machine compositions, views, and explanatory
content. A lesson can expose only the parts needed for its concept while using
the same underlying models as a complete machine. BASIC lessons are Markdown
documents whose authored input/output conversations supply both the rendered
examples and tests against the original interpreter. A shared page template
embeds the Altair controls; the browser does not execute lesson transcripts
on the learner's behalf. The [site authoring guide](../site/README.md#authoring-a-basic-lesson)
owns the current bounded format.

**Software guides** connect program architecture and line-by-line source or
disassembly analysis to lessons, instruments, and execution. Guides own their
program-version associations, symbols, data interpretations, and annotations;
CPU and device models retain their hardware responsibilities. Isolated routine
studies use explicit starting states and execution requirements, while
explanations of completed steps use captured records. The
[pedagogical roadmap](pedagogy.md#7-understand-substantial-software-through-guided-execution)
describes how these studies can grow into comprehensive guides.

Software inspectors interpret state as program structures such as maps,
objects, and variables, with links to their underlying memory representation.
Their interpretations and prepared execution scenarios belong to the selected
software version. Navigation between prose, annotated code, and instruments
should preserve reading and experiment context; loading or restarting a
scenario is an explicit execution action. The
[software-guide design](web-design.md#detailed-software-guides) describes these
interactions and their layout requirements.

The first Apple II views distinguish **classroom** (guided prose and experiments)
from **laboratory** (a standalone machine workspace). They share the generated
machine and host execution/session controls; each page currently owns an
independent session. The laboratory has three distinct layers:

- **Workspace:** `site/interactive/workspace/` owns an immutable layout tree,
  tabs, split areas, collapse state, pointer and keyboard interactions, and
  saved layout preferences. It accepts panel identities and existing content
  elements, with no dependency on a machine, CPU, device, or inspector.
- **Tools:** inspectors own their rendering, navigation, filters, and captured
  history. Moving, collapsing, or closing a panel preserves its content and
  tool state; visibility notifications allow a newly visible tool to refresh. Machine
  inspectors use explicit observation paths; software guides own versioned
  interpretations such as BASIC variables and ROM routine names.
- **Simulation:** generated machines, CPUs, and devices remain headless.
  Host sessions and execution controllers connect them to tools. Layout
  operations do not pause, reset, or otherwise operate the machine.

`site/interactive/apple2-laboratory.ts` composes the Apple II tools with a
default arrangement and connects visibility notifications to display refresh.
The classroom mounts the same machine controls without the docking workspace.
Workspace preferences contain only geometry, panel membership, collapse state,
and active tabs; saving a layout does not save an emulation session. The workspace is
implemented in this repository, without a third-party docking dependency.

The Apple II and [BBC Micro](../site/interactive/bbc-laboratory.ts) share
[6502 instruction previews](../site/interactive/6502-instruction-preview.ts)
and [call tracking](../site/interactive/6502-debugger.ts). Each machine
supplies safe memory observations and identifies the mapping in use when
the processor fetched the instruction.

The [CoCo](../site/interactive/coco-keyboard-transport.ts),
[Spectrum](../site/interactive/spectrum-session.ts) and
[BBC Micro](../site/interactive/bbc-session.ts) share a
[keyboard queue](../site/interactive/keyboard-transport.ts). Each board
supplies its own switch matrix and timing for key presses and gaps. Completed machine clocks
advance a press or release, including time spent waiting for interrupts.
On restore the queue checks its current chord against the saved switches
before the laboratory replaces the running session. The Spectrum and BBC
Micro also combine live key holds by physical switch. Only clocked input
survives a checkpoint, since the restoring host may never see a key release.

The [web design plan](web-design.md) proposes Learn, Explore, Reference, and
About as the site's main navigation, with CPUs, Machines, and Software as
peers under Explore. Lessons, examples, machine pages, and software guides
arrange shared workspace views around those same models and inspection tools.
It describes page roles, visual direction, and delivery steps; concrete UI
interfaces and route names remain open to review through the first examples.

## Proposed repository layout

The tree combines existing directories with explicitly marked planned paths.
CPU definitions and generated bodies are separate from the cores that bind them.
No package or framework boundaries are implied. Build and test commands are in the
[development instructions](../README.md#development).

```text
dromaios/
├── AGENTS.md
├── README.md
├── ROADMAP.md
├── docs/                  Design, CPU specifications, examples, and machine guides
├── editors/zed/           Machine-language editor support and its own toolchain
├── scripts/               CPU/machine generation, explanations, and test selection
├── src/
│   ├── components/
│   │   ├── cpus/          CPU cores, encoding inventories, and shared helpers
│   │   │   ├── state/     Stored-state declarations and derived types
│   │   │   ├── semantics/ Authored definitions, builders, validation, and generation
│   │   │   └── generated/ Generated instruction bodies (ignored by Git)
│   │   ├── memory/        RAM, ROM, memory connections, and fixed maps
│   │   └── devices/       Byte-input and byte-output models
│   ├── machines/          Machine definitions/chapters, parser, setup, and generated factories
│   ├── runtime/           Bounded CPU runner
│   ├── inspection/        Planned: shared observation tools and descriptions
│   └── ui/                Planned: browser shell, controls, and reusable views
├── lessons/               Planned: teaching scenarios, programs, and explanations
└── tests/
    ├── components/        CPU, memory, and device behavior
    ├── machines/          Parser, generation, and example integration checks
    ├── runtime/           Runner and example execution
    └── types/             Public TypeScript contracts
```

The [documentation index](README.md) provides navigation within `docs/`.

A component should belong to its hardware model rather than to the first
machine that uses it. Machine wiring belongs with the composition. Presentation
belongs with the UI; explanations belong with the relevant lesson or docs.
We will give specialist instruments a home when we introduce the first one.

## Generalization through three CPUs

The 8080, 6502, and 6809 examples first exercised the differences that a shared
interface must represent: register widths and aliases, stack conventions,
addressing modes, and memory accesses. All eight models subsequently met the
[CPU-only checkpoint](../ROADMAP.md#cpu-only-checkpoint) and completed their
documented instruction inventories, including I/O and interrupt controls.
Their model contracts describe implemented delivery policies and timing limits.

Continue testing shared execution and inspection conventions against those
differences. The rule of three does not require every operation to have
a common implementation or every helper to have three users. Decoding, flags,
addressing, and timing can retain the structure that explains each CPU best.

Three examples are a review point, not a claim of universality. Later CPU
models, variants, and machine compositions can still require revisions.

The 8008 and 8080 bind chapter-defined state and execution policies to shared
[byte execution](../src/components/cpus/byte-execution.ts). The 8080 chapter
selects interrupt recognition and EI retirement and defines its complete
instruction inventory. The 6502 and 6800 select [named vector entry](../src/components/cpus/vector-execution.ts),
with reset bus reads, mask decisions, and stacking defined in their chapters.
The 6800 also declares WAI suspension and frame reuse on wake-up. The 6809
uses the same vector runtime with named wait modes, NMI arming, and masked
SYNC release; chapter actions choose full/short frames and reuse CWAI frames. Both
execution paths reuse byte fetch/dispatch and recording, with distinct interrupt
APIs and record types. The [Z80 chapter](../src/components/cpus/specifications/z80.md)
owns its complete model and public interface, including all prefix layouts and
both banks' snapshot views. Shared decoded execution validates complete encodings
before committing PC/refresh. Chapter-defined interrupt entries combine direct
NMI vectors, IRQ mode selection, and supplied instructions through that same
decoder and retirement boundary. The [Spectrum](../src/machines/z80/spectrum/runtime.ts)
samples ULA interrupts on the shared machine clock. Timed instructions,
interrupt entry and HALT refresh periods all advance that clock.
The [C64 and 1541](../src/machines/6502/commodore-1541.md#one-cable-two-clocks)
have separate processors, memories and clocks. Each C64 board tick advances
the drive to the corresponding instruction boundary. The two boards exchange
IEC pin levels and share one checkpoint. The drive turns a
sector image into [GCR tracks](../src/machines/6502/commodore-1541.md#recovering-a-byte).
Its DOS sees the recovered bytes through the controller VIA. In the other
direction, the [write channel](../src/machines/6502/commodore-1541.md#recording-a-sector)
records bits and the image accepts complete sectors on writable copies.
Paired programs expose common encodings alongside their different flag semantics.
The [segmented runtime](../src/components/cpus/segmented-execution.ts) advances
the live word counter after each successful fetch. External vector offers
use ordered chapter gates and acceptance actions, then fixed or acknowledged
vector entry. The shared offer service records accesses; the chapter owns
masks, delays, wake-up effects, and frame construction. The 8088 chapter selects
segment projection, replaceable prefix captures, waiting continuations,
trap/fault entry, and sampled retirement; the runtime supplies guarding and
records. This preserves byte-by-byte commitment and retained host failures
without imposing decode-before-execution on segmented instructions.
The 6800 and 6809 chapters express accumulator operations,
transfers, and control flow through the same instruction representation, retaining
their distinct addressing and stack rules. Shared arithmetic, status, memory, and stack construction also serves
other CPUs where their effect sequences agree. Reuse follows those relationships
and explicit CPU policies rather than requiring a common inheritance hierarchy.

The [CPU source organization guide](cpus/implementation.md) defines a common
reading order and encoding-table conventions while preserving each processor's
distinct decoding and execution rules.

## Model contracts and example specifications

The [example catalog](README.md#cpu-examples) links to program specifications
and acceptance checks. Each records initial state, instruction behavior, and
expected execution. The [CPU model contracts](README.md#cpu-models) define
state ownership, record formats, unsupported-instruction policies, and reset.
The [coverage tracker](cpus/coverage.md) records current CPU implementation support.
These questions guide review of the focused examples as they develop:

1. Which instructions and program demonstrate the example, and what is
   the expected state after each instruction?
2. How does the CPU access memory, and which object owns each piece of state?
3. What does one step mean, and what execution information does it return?
4. How are initial state, CPU reset, and restarting the lesson defined?
5. How do we inspect state and accesses without changing execution?
6. What happens on an unsupported instruction, and how is it reported?

Execution records should describe the accesses that occurred while stepping.
Re-reading memory or devices afterward cannot reliably reconstruct them. The
record must make its granularity clear; an instruction-level model does not
automatically provide a complete cycle-by-cycle bus trace.

The concrete CPU models take explicit initial state and memory. `Cpu8008`
requires a 16 KiB address space; `Cpu8088` requires 1 MiB; `Cpu8080`, `Cpu6502`, `Cpu6800`,
`Cpu6809`, `CpuZ80` and `CpuSm83` require 64 KiB. `Cpu68000` takes a 16 MiB
[MemoryConnection](../src/components/memory/connection.ts), which plain `Ram`
also satisfies. A connection can return an explicit `"bus-error"` result; thrown
host errors propagate. Other cores accept `ByteMemoryConnection`, with successful
byte reads and writes; `Ram` satisfies both interfaces. A machine can resolve
unanswered transfers through the [byte-bus adapter](machines/memory-map.md#byte-buses),
as the four-kilobyte Altair does. Address-space size is independent of allocated storage.
They copy only declared state
fields, including flags and any nested banks or address arrays, and expose
`snapshot()` and `step()`.
Public snapshots and records have readonly TypeScript types and own detached values. Internal CPU
state stays mutable. Models use CPU-specific step records and retain no execution
history. Outcome unions and optional exception metadata reflect each model's
contract. The 8008 derives PC from its selected internal
address register. The 8088 derives physical PC from CS:IP and byte-register
views from word registers; records use physical RAM addresses and retain the
logical registers in their snapshots. The 68000 preserves its full 32-bit PC,
uses the low 24 bits for RAM access, and derives A7 from USP/SSP and supervisor
mode. The runner compares each model's `snapshot().pc`; a 68000 completion
address therefore retains all 32 bits. Alignment faults and reported memory
failures enter the 68000's address-error and bus-error vectors. Its model contract
defines the shared extended frame, retained partial effects, and terminal halt
on failed error/reset entry. Snapshots preserve pending entry context through
the first handler fetch.
Restarting an example creates fresh components.

Reset behavior, step outcomes, and lesson completion remain specific to each
CPU and example. Their specifications describe the implemented behavior and
planned additions. Shared record fields and the runner retain CPU-specific
types; focused examples continue to test execution and inspection conventions.

Checks use small programs with explicit expected behavior.
Existing emulator implementations can help identify cases to examine; their
outputs should be checked against the relevant hardware documentation before
being treated as correctness references.

## Decisions to defer

Worker placement, performance optimizations, cycle-level bus simulation,
complete machine save states, reverse execution, a public plugin API, the
final form of the literate CPU language, and richer device and wiring descriptions
remain open. CPU snapshots, typed instruction definitions, the first executable
chapter, and the current `.machine` language already provide foundations; extend them when concrete examples
justify the next capability.
