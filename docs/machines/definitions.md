# Machine definitions

Examples use the same [machine language](language.md) for the CPU model, all
initial state, addressed byte images, and an optional caller completion address.
Composed definitions also name RAM, ROM, and byte devices and declare their
memory, port, and reset connections. Component-only lessons can omit the CPU. The
[example catalog](../README.md#cpu-examples) links to specifications, each with
its source definition and tests.

Flat-RAM files explicitly declare their CPU's RAM size: 16 KiB for the 8008,
1 MiB for the 8088, 16 MiB for the 68000, and 64 KiB for the other current models. Unspecified memory
is zero; blocks load in source order, with later bytes overwriting earlier ones where they
overlap. Reset vectors are ordinary byte blocks. Initial state includes every
stored field for that CPU. The optional `end` declaration supplies a completion
address for the caller; it does not make the CPU stop there automatically.
Flat-RAM images use physical RAM addresses; named `image` blocks use local
component offsets. Completion compares `snapshot().pc`: a
physical address for the [8088](../../src/components/cpus/specifications/8088.md#logical-and-physical-addresses),
but the full 32-bit register for the [68000](../../src/components/cpus/specifications/68000.md#logical-and-physical-addresses).

## RAM and CPU ownership

The CPU owns its registers, flags, and any control latches. RAM owns the bytes.
Example setup owns allocation, program loading, and deterministic
initialization; these setup accesses do not appear in CPU execution records.
The CPU accesses memory through byte reads and writes and does not own example
restart. A machine may explicitly compose CPU and device resets.

The [memory API](../../src/components/memory/ram.ts) is `new Ram(size)`, with
a readonly `size` getter, `read(address)`, and `write(address, value)`.
Storage is private and initially zeroed. Size must be a positive safe integer;
addresses must be integers within the allocated memory, and byte values must
be integers from `00` through `FF`. Invalid arguments throw `RangeError`.
RAM rejects invalid host values instead of wrapping them to hardware widths.
The [RAM tests](../../tests/components/memory/ram.test.ts) check these bounds.

## Composed machines

The [68000 ROM-boot example](../cpus/68000/examples/rom-boot.md) names separate
ROM and RAM and connects them through a fixed map in its `.machine` definition.
The [memory-map contract](memory-map.md) defines region bounds, ownership, ROM
protection, and unmapped-access behavior.
The [Altair BASIC chapter](../../src/machines/8080/altair-basic.md) maps 4 KiB of
RAM into the 8080 address space and declares the response to unused memory and
ports. Its bootstrap and sense-switch wiring are part of the same executable source.
The [Apple II chapter](../../src/machines/6502/apple2.md) adds conditional memory
windows: device views choose separate read/write destinations, including RAM
behind ROM. Windows own no storage or snapshot fields. The generated closures
route transfers directly, and the chapter owns the hardware's bank-selection rules.
The [BBC Micro chapter](../../src/machines/6502/bbc-micro.md) connects two
instances of the same VIA and four sideways ROM sockets. The
[board runtime](../../src/machines/6502/bbc-micro/runtime.ts) combines
the chapter's bus waits with the 6502's interrupt sampling points.
The [Commodore 64 chapter](../../src/machines/6510/commodore-64.md)
uses conditional windows with the 6510. Its
[clocked bus](../../src/machines/6510/commodore-64/bus.ts) advances a
board clock on each transfer and each wait. Use `C64Bus.powerOn(roms)`
and `bus.step()` for execution with the two CIAs and VIC-II connected.
Use `C64Bus.powerOn({ ...roms, drive: dos })` with a verified DOS ROM
to attach the [1541](../../src/machines/6502/commodore-1541.md). Its
generated factory owns a separate CPU, map, clock and pair of VIAs.
Mount a read-only [D64](../../src/machines/6502/commodore-1541/disk.ts)
with `bus.drive.mount(new D64(bytes, name))`. Use `bus.drive.makeWritable()`
for a private copy and `bus.drive.disk.exportD64()` after DOS finishes.
Use `bus.drive.mount(null)` to eject it. The checkpoint includes the
second machine, its disk and any write in progress.
The [CoCo chapter](../../src/machines/6809/coco.md) composes the generated 6809,
PIAs, SAM, and VDG with physical RAM and an externally verified Color BASIC ROM.
Its concrete board helpers sample interrupt levels and render physical RAM;
they do not require a general-purpose peripheral wiring language.
The [XT keyboard example](../../src/machines/8088/xt-keyboard.md) adds 8088
port bindings and concrete PIC/PPI/keyboard wiring. Its CPU-boundary helper
acknowledges the PIC only when the processor accepts INTR.
The [PC/XT machine chapter](../../src/machines/8088/pc-xt.md) combines those
devices with a 20-bit memory map, verified BIOS/BASIC images and ROM aliases,
and board NMI controls. Its startup acceptance begins at the hardware reset vector.

The [68000 ROM-output example](../cpus/68000/examples/output.md) also maps a
byte-output register and connects device reset to the CPU's RESET instruction.
The [8080 output example](../cpus/8080/examples/output.md) connects one output
port to the same device and declares a machine reset. Generated factories accept
named host callbacks and expose the concrete components and CPU connections.
Device behavior stays in the [device](../devices/byte-output.md). The
[serial example](../../src/machines/8080/altair-serial.md) connects the generated
MC6850 polling profile; its chapter supplies register capabilities and factory metadata.

The [8080 echo](../cpus/8080/examples/echo.md) and
[68000 echo](../cpus/68000/examples/echo.md) declare both input and output devices.
Their machine reset clears device latches as well as resetting the CPU;
CPU-only reset preserves the devices. Host input offers and output history
remain outside the machine definitions. The
[language reference](language.md#named-components-and-wiring) specifies the
supported connections and distinguishes machine reset from guest RESET.

## Directory organization

CPU machine definitions live under `src/machines/<cpu>/`, with matching tests
under `tests/machines/<cpu>/`. For example, `8080/stack-example.machine`
has a corresponding `8080/stack-example.test.ts`.

The parser entry point and RAM setup helper stay at the `machines/` root;
`machines/language/` contains token reading and composition validation. Their
tests live at the `tests/machines/` root. Additional subfolders can group examples
as needed; the build discovers definitions recursively. Folder names organize the files; each
definition's `cpu` declaration still selects its processor model.

## Literate machine chapters

A `.md` source can combine explanations and executable `machine` fences. The
[polling lesson](../../src/machines/8080/altair-polling-lesson.md) keeps its
components, CPU state, connections, program, and reset declarations alongside
the explanation and acceptance criteria. Its generated factory has the same
name and behavior as the former standalone definition.

Use unindented backtick or tilde fences with exactly `machine` as the language
tag. Their contents form one definition in document order, using the
[machine language](language.md). Prose and fence delimiters are blanked before
parsing, so diagnostics retain the Markdown filename, line, column, and code
text. Declarations can refer to earlier fences just as they can to earlier
lines in a standalone file.

A chapter may also declare a board-specific device using the
[literate device language](../devices/literate-specifications.md). Device
generation reads those `device` fences before the machine factory binds the
component by name. Both parsers skip quoted or indented fences and examples
nested inside longer fences. An unclosed executable fence is an error at its
opening line. Every `.md` file under `src/machines/` is a machine chapter and
must contain at least one executable fence; keep other documentation in `docs/`.
Put complete declarations in each fence so readers and editor highlighting
can follow them independently.

### Sharing parts between configurations

The [XT chapter](../../src/machines/8088/pc-xt.md) describes the board,
display and storage in separate groups of fences. Write `part board` on
the first line of each fence that describes the motherboard. Its contents
still belong to the machine in that chapter. A sibling chapter can now
select just those fences. The complete wiring of the
[EGA XT with a fixed disk](../../src/machines/8088/pc-xt-ega-fixed.md) is:

```machine
use board from pc-xt
use ega from pc-xt-ega
use fixed from pc-xt-fixed
```

Each `use` occupies a line of its own before any local declarations,
outside named parts. The last word names a sibling Markdown file without
the extension. The generator takes the selected fences in document order,
ignoring the sibling's own `use` lines and all its other fences. This lets
us fit the EGA without also picking up the floppy-only configuration.
Each part can be selected once. Diagnostics point to the chapter that
supplied the declaration.

Keep the base wiring in one place. A part can
[extend a block](language.md#extending-the-wiring) and refer to components
provided by other parts. The generator checks the whole configuration
before emitting a standalone factory.

## Component-only lessons

A definition can contain named components and images without a CPU. The
[eight-byte memory lesson](../../src/machines/lessons/eight-byte-memory.machine)
needs only:

```text
components {
    ram = ram 08
}
```

Its generated `createLessonsEightByteMemory()` factory returns `{ ram }`, with a
fresh eight-byte `Ram` on every call. These definitions live under
`src/machines/lessons/`; CPU examples keep their processor directories.
Components own their state. The lesson owns its selected address, controls,
number representations, and prompts; those do not belong in the machine file.

## Generated factories

The [build script](../../scripts/generate-machines.ts) discovers `.machine` and
`.md` sources recursively under `src/machines/`,
excluding the generated output directory, and mirrors their relative paths under
`src/machines/generated/`. For example, `8080/stack-example.machine` generates
`generated/8080/stack-example.ts`, exporting `create8080StackExample()` and
`create8080StackExampleMemory()`. No per-example TypeScript wrapper or registration
entry is needed.

Use lowercase letters, digits, and single hyphens between words in both folder
and file names. Factory names combine the relative path segments and filename
words, capitalizing each part after `create`. Definitions in different folders
can share a filename because their generated modules preserve those folders.
Two definitions with the same path stem, such as `lesson.machine` and
`lesson.md`, are rejected before replacing any generated output.

The [parser](../../src/machines/machine-language.ts) checks syntax, complete CPU
state, numeric ranges, image bounds, and connection targets, reporting errors
with source locations.
It imports [stored-state descriptions](../cpus/implementation.md#stored-state-descriptions)
from the CPU modules, which also use them for constructor validation and
snapshot copying. The parser owns the text syntax and source diagnostics.
Flat-RAM code calls [defineRamExample](../../src/machines/ram-example.ts) with the
selected CPU and a numeric definition. Composed machines generate direct component
construction, image loading, port routing, and reset closures. TypeScript checks
each generated call against its actual constructor.
The example tests independently check full memory images, initial state, and
execution.

The helper accepts `ramSize`, defaulting to 64 KiB for direct TypeScript
callers. Generated factories always supply the parsed size.

Factories remain synchronous. Every call creates fresh components in their
declared initial state, without CPU reset, execution, or host notification;
the flat-RAM memory-only factory does not
construct a CPU. Return types retain the concrete CPU and component types and
include `endAddress` only when declared. Generated modules require no parser or
file access when imported or used.

A composed definition generates one factory, with no memory-only counterpart.
It returns every component under its declared name and `cpu` when declared, plus `memory` for
a map, `ports` for an explicit port block, `reset` for a machine-reset list, and
`snapshot()` for the mutable hardware state. `snapshot` is a reserved component name.
These connection objects can also be used when reconstructing a CPU from a
snapshot. If host controls replace `machine.cpu` with a restored CPU, the
generated `machine.reset()` follows that current CPU before resetting the
declared devices. Reuse the existing connections when restoring state.

A [`clock cpu` declaration](language.md#cpu-clock) also returns `clock`,
`step()`, and `interrupt(source)`. These entry points follow the current CPU,
accumulate its returned clock counts, and include the total in snapshots.
An optional frequency, as in `clock cpu 1.023 MHz`, also sets `clock.hertz`;
this configuration comes from the chapter, not the snapshot.
An optional device list, as in `clock cpu 1.023 MHz { disk }`, sends each
completed boundary's clocks to those devices after updating the total.
Use them for clocked machine execution; calling `cpu.step()` directly bypasses
the machine clock and connected devices. The [Apple II chapter](../../src/machines/6502/apple2.md#cpu-clocks)
defines how its browser controls and saved experiments use this boundary.

For a variable CPU rate, `clock board 1.7897725 MHz` instead returns a fixed
timebase that the machine runtime advances. Its generated `step`/`interrupt`
methods return timed CPU records without changing the counter. The
[CoCo runtime](../../src/machines/6809/coco.md#clock-and-sync-schedule) converts
those cycles into board ticks before delivering device events.

Every component with an output callback requires a named binding in the factory argument.
A machine with no outputs or external ROM images needs no bindings argument. For example:

```typescript
const bytes: number[] = [];
const machine = create8080EchoExample({ output: value => { bytes.push(value); } });
machine.reset();
machine.input.offer(0x41);
```

With multiple outputs, each callback is keyed by its component name. There are
no host expressions or callbacks inside a `.machine` file; host code supplies
functions and decides when to offer input, reset, or execute.

Composed factories also accept an optional complete hardware snapshot, after
the bindings argument when outputs or external ROM images exist. `machine.snapshot()` copies the current
CPU, every RAM byte, and each device's snapshot under the declared component names.
Restoration constructs fresh components and validates their state without executing
instructions, resetting the CPU, or notifying output callbacks. ROM, aliases,
maps, and port connections are rebuilt from the definition; snapshots contain
no wiring or callbacks. Missing components and wrong-sized RAM images are errors.

```typescript
const saved = machine.snapshot();
const resumed = create8080EchoExample({ output: value => { bytes.push(value); } }, saved);
```

Use snapshots with the same machine definition. The host owns format versioning,
transport queues, terminal state, and when execution resumes. Flat-RAM examples
retain their existing CPU snapshot and memory APIs.

### External ROM images

The [Apple II chapter](../../src/machines/6502/apple2.md) declares an external
image for its `firmware` ROM. Its factory accepts a verified `RomImage` or
explicit `null` (not installed) under that component name, alongside any output
callbacks. Omitting the binding is an error. The generated module
exports `romImages`, with each external component's declared `size` and
either `sha256` for fixed firmware or `offset` and `match` for a cartridge
header. Both forms use the full image digest for restoration.

An image-backed device can also take a verified image as its first
constructor argument. The [Game Boy](../../src/machines/sm83/game-boy.md#what-this-machine-models)
uses `GameBoyImage.verify(bytes, sha256)` to check the board type and
sizes together. Bind the result or `null` as `cartridge`. The device
owns its controller registers and RAM, which travel with its snapshot.

```typescript
const machine = create6502Apple2({ firmware: null }); // Allocate hardware without firmware.
const firmware = await RomImage.verify(bytes, romImages.firmware, sha256);
machine.firmware.install(firmware);                // No reset or execution.
machine.reset();                                   // Read the installed reset vector.
const resumed = create6502Apple2({ firmware }, machine.snapshot());
```

Here `bytes` is a `Uint8Array` and `sha256` is a trusted host function taking a
byte array and returning a promise for its lowercase hexadecimal digest. The
[verification helper](../../src/machines/rom-image.ts) has no file, network, or
cryptography dependency: the host supplies hashing, for example Web Crypto in
a browser. It checks size and any required header before hashing, and copies
bytes before yielding.
Neither the caller nor the hashing function retains access to verified storage.
Each external component is an `ExternalRom` connection with a fixed size and
declared image requirements. Its `loaded` getter distinguishes installed firmware from
absence. `install(image)` validates and copies the verified image before
replacing its private ROM, without changing RAM, CPU state, device state, or
connections. Supplying an image in the factory argument installs it during
construction. Installed ROM bytes are immutable; guest writes cannot load or
change them. An empty component returns `bus-error`, resolved by the machine's
declared bus policy. Inspection must show missing bytes as unavailable instead
of displaying the bus fallback as stored ROM. A wrong size,
digest, unverified binding, or binding for another image is rejected.

External ROM snapshots store their digest under the component name, or `null`
when uninstalled, never ROM bytes. Restore requires that field and checks it
against the supplied binding: a loaded snapshot needs the same verified image,
and an unloaded snapshot needs `null`. Neither state can silently become the
other during restoration. Embedded ROMs retain their existing
snapshot behavior. Verification and any declared file normalization happen
before the caller replaces its current machine; constructors remain synchronous.

## Editing and building

Edit the `.machine` source or `.md` chapter and run `npm test`, `npm run build`, or
`npm run check:src`; each regenerates factories before type checking.
`npm run generate:machines` only regenerates them. It parses every definition
before replacing the generated directory and removes outputs for deleted or
renamed definitions, including obsolete subdirectories. Both
`src/machines/generated/` and compiled `dist/` output are ignored by Git and
removed by `npm run clean`.

After a clean or a change to chapter-owned contracts, run `npm run generate:cpus`
and `npm run generate:devices` first so the parser has current schemas and device
capabilities. The full build and checks
already run these stages in order.

The generator runs directly as TypeScript under Node.js 24. Its runtime import
path includes the parser, CPU descriptions, and shared helpers; importing these
modules performs no CPU construction or execution. The parser and CPU modules
use no external runtime dependencies or host APIs and pass the simulation's
check without Node or browser ambient types.
