# Machine language

Dromaios uses `.machine` files or executable `machine` fences in Markdown
for CPU state, byte images, and component wiring. Markdown adds
[`part` and `use`](definitions.md#sharing-parts-between-configurations)
to share declarations between chapters.
A flat-RAM definition uses `ram`, `cpu`, `memory`, and optional `end`. A composed
definition instead names its components and connects memory and devices explicitly.
A component-only definition omits the CPU and its wiring.
Numeric data is hexadecimal, except unit-bearing clock frequencies, which are decimal. Register and flag names are uppercase by
convention; flags use `1` for set and `0` for clear.

See [machine definitions](definitions.md) for example source files and
the build workflow.

## Flat-RAM example

The [6502 lesson](../cpus/6502/examples/arithmetic.md) supplies a reset vector as a second memory
block. `end` records the caller's completion address, one byte past the program.

```text
ram 10000

cpu 6502 {
    A = 00  X = 00  Y = 00
    PC = 0200  SP = FF
    flags { N = 0  V = 0  D = 0  I = 1  Z = 0  C = 1 }
}

memory 0200 {
    18          // CLC
    A9 02       // LDA #2
    69 03       // ADC #3
    8D 80 00    // STA $0080
}

memory FFFC {
    00 02       // Reset vector: 0200, low byte first
}

end 0208
```

## Components without a CPU

For a lesson that only needs memory, this is a complete definition:

```text
components {
    ram = ram 08
}
```

There is exactly one nonempty `components` block, with optional `image` blocks.
All the existing component kinds and image rules apply, including forward
references, zero-filled RAM/ROM, and local bounds checks. For example,
`image ram 03 { C8 }` starts address 3 at decimal 200. Omitting images leaves
all eight bytes zero.

Without a CPU, `memory =`, `map`, `ports`, `reset`, `reset-devices`, `clock`, and `end`
are errors. Flat `ram` and `memory address { ... }` shorthand still requires a
CPU and cannot be mixed with named components. Adding a CPU requires its complete
state and memory connection, as described below.

## Common rules and flat-RAM shorthand

- A CPU machine has exactly one `cpu` declaration and at most one `end`.
  The flat-RAM shorthand has exactly one `ram` declaration
  and zero or more `memory` byte blocks. Top-level declarations can appear in any
  order. Byte blocks are applied in their source order.
- `ram` gives the byte count: `4000` (16 KiB) for the 8008, `100000`
  (1 MiB) for the 8088, `1000000` (16 MiB) for the 68000, or `10000` (64 KiB)
  for the other current CPUs.
  The declared size must match the model.
  RAM starts at address zero and is filled with zero before loading images.
- `cpu` selects the model by name: `8008`, `8080`, `6502`, `6800`, `6809`, `z80`,
  `8088`, `68000`, or `sm83`. Its block contains the initial state. Stored registers
  and control latches use `name = value`;
  `flags { ... }` groups assignments to the flags. The Z80's `alternate { ... }`
  block contains another register bank and its own `flags` block. CPU model
  names are case-sensitive identifiers, not numeric data.
- CPU state field names are case-insensitive. Uppercase is the convention for
  registers and flags: `A`, `PC`, `SP`, `N`, `CY`. Keywords such as `cpu`, `flags`,
  `alternate`, and `memory` are lowercase. Descriptive control fields retain the
  spellings `interruptEnabled`, `interruptDeferred`, `recognitionDeferred`, `trapPending`, `tracePending`, `nmiDeferred`, `iff1`, `iff2`, `halted`, `waiting`, `waitMode`, and `nmiArmed`; the 8008 uses
  `addressStack` and `stackIndex` for its address registers and selector, and the
  68000 uses `interruptMask`. Duplicate detection ignores case, so assigning
  both `PC` and `pc` is an error. Register and flag names are resolved within
  their respective blocks for the selected CPU.
- Inside `flags`, each assignment supplies a bit value: `1` means set and `0`
  means clear. Every flag must appear exactly once; assignments can appear in
  any order. Missing flags, unknown names, repeated names, and values other
  than zero or one are errors.
- State is complete and explicit. Missing fields, duplicate fields, unknown
  fields, derived register views, wrong value types, and out-of-range values
  are errors. Control latches such as `interruptEnabled` and `halted` use the
  Boolean values `true` and `false`. Numeric flag bits map to the same Boolean
  state internally.
- CPU and memory data is unsigned hexadecimal. Thus bare `10` means sixteen,
  `100` means 256, and `FF` means 255. This applies equally to registers,
  addresses, RAM size, and bytes. Leading zeros affect presentation only.
  Only clock frequencies use decimal notation, with an explicit unit.
- Outside memory and image byte bodies, explicit forms are optional aliases: `0x100`,
  `0X100`, `$100`, `100h`, and `100H` mean the same as bare `100`, for every CPU.
  Suffix-form numbers start with a decimal digit (`0FFH`); the preferred bare
  form is simply `FF`.
- Hexadecimal digits accept either letter case. By convention, examples use
  uppercase digits `A` through `F`, two digits for byte registers, four for
  word registers and 16-bit addresses, five for 8088 physical addresses, six for
  68000 physical addresses, eight for long registers, and a single digit for flag
  bits. Register ranges come from the CPU model; padding does not determine a
  register's width.
- Inside a memory or image body, every token is exactly two bare hexadecimal digits.
  Single digits, prefixed or suffixed numbers, and tokens longer than two
  digits are errors. No encoding keyword is needed.
- The 8008's `addressStack = [ ... ]` contains exactly eight hexadecimal
  addresses in physical slot order, each in `0000`–`3FFF`. Values are separated
  by whitespace, without commas; comments and hexadecimal aliases are allowed.
  `stackIndex` selects a slot in `0`–`7`. PC is derived from that slot.
- Braces delimit blocks; whitespace separates tokens. Indentation and line
  breaks are for readability. Assignments can share a line or occupy separate
  lines. Bytes continue across lines without commas, quotes, or continuation
  characters. An empty byte block contributes no bytes; its starting address must still be in range.
- `//` starts a comment through the end of the line. Assembly in comments
  explains the bytes; it does not generate or validate them. Instruction
  boundaries are determined by the CPU when executing, regardless of layout.
- `memory` gives a starting address. Bytes are written consecutively without
  address wrapping. Block starts must be within RAM and whole blocks must fit.
  Where blocks overlap, later bytes overwrite earlier ones.
  The 8088 uses physical addresses in `00000`–`FFFFF` for both `memory` and `end`;
  its logical code address is supplied separately through `CS` and `IP`.
- `end` is an optional caller completion address in the range of `snapshot().pc`.
  For the 68000, `memory` addresses are in `000000`–`FFFFFF`, while `PC` and
  `end` retain all 32 bits (`00000000`–`FFFFFFFF`). Other current models require
  completion addresses within the CPU's address space. It maps to the
  `endAddress` field. It neither executes instructions nor halts the CPU;
  the caller can stop stepping when PC reaches it. Omission leaves this
  metadata absent, as in the 8008 and 8080 lessons that use HLT and the Z80 lesson that
  uses HALT.

Constructing a machine allocates its components, loads RAM and ROM images, and
constructs the CPU, when declared, with the supplied state. Every instance is fresh; construction
performs no CPU reset, execution, or host output callback.

## Named components and wiring

The [8080 echo definition](../../src/machines/8080/echo-example.machine) pairs its
ordinary `cpu 8080 { ... }` state block with this wiring:

```text
components {
    ram = ram 10000
    input = byte-input
    output = byte-output
}

memory = ram

ports {
    in 00 = input 0     // Status register
    in 01 = input 1     // Consuming data register
    out 01 = output 0   // The same port number in the other direction
}

image ram 0000 {
    DB 00 B7 CA 00 00 DB 01 D3 01 FE 0A C2 00 00 76
}

reset { cpu input output }
```

A composed definition has exactly one nonempty `components` block. If it declares
a CPU, it also requires exactly one CPU memory connection: either `memory = name` or a `map` block. It cannot also use
the flat `ram` declaration or `memory address { bytes }` shorthand. All references
are resolved after parsing, so images and connections may precede their targets.

Component names are case-sensitive: a lowercase letter followed by lowercase
letters, digits, or underscores. `cpu`, `memory`, `ports`, `reset`, `snapshot`,
`clock`, `step`, and `interrupt` are reserved
for the factory API; `window`, `discard`, and `unmapped` are reserved routing words. Every component name is unique within the machine. The
available kinds are:

| Kind | Declaration | Local addresses |
| --- | --- | --- |
| RAM | `ram = ram 1000` | `000`–`FFF`, initially zero |
| ROM | `rom = rom 0400` | `000`–`3FF`, initially zero before images |
| [Byte input](../devices/byte-input.md) | `input = byte-input` | `0` status, `1` consuming data |
| [Byte output](../devices/byte-output.md) | `output = byte-output` | `0` output register |
| [MC6850 polling profile](../../src/components/devices/specifications/mc6850-polling.md) | `serial = mc6850-polling` | `0` status/control, `1` receive/transmit |
| [Altair sense switches](../../src/components/devices/specifications/altair-sense-switches.md) | `sense = altair-sense-switches` | `0` positions, read-only |
| [Apple II video](../../src/components/devices/specifications/apple2-video.md) | `video = apple2-video` | `0`–`7` display switches; read-only display views |
| [Apple II Language Card](../../src/components/devices/specifications/apple2-language-card.md) | `language = apple2-language-card` | `0`–`F` control switches; pure routing views |
| [Apple II keyboard](../../src/components/devices/specifications/apple2-keyboard.md) | `keyboard = apple2-keyboard` | `00`–`0F` data, `10`–`1F` acknowledgement |

RAM and ROM sizes are positive hexadecimal byte counts, at most `1000000`
(16 MiB). `image name address { bytes }` loads a named RAM or ROM component at a
**local offset**. The start and whole block must fit; overlapping images apply in
source order. ROM is constructed from the completed image and then remains
read-only. Images cannot initialize devices; each device defines its initial state.

`image name external sha256 digest` instead declares the identity of a caller-supplied ROM
image covering that component's entire declared size. The digest is exactly
64 bare hexadecimal digits, normalized to lowercase. There can be only one
external image per component; it cannot be combined with embedded images or
target RAM/devices. References may precede component declarations. This syntax
also works for component-only definitions. It declares an identity, not a path,
download, or asynchronous constructor. The [factory API](definitions.md#external-rom-images)
accepts verified images or an explicit uninstalled binding (`null`), supports
later installation, and binds snapshots to the installed identity or absence.

For interchangeable cartridges, `image name external match offset { bytes }`
checks the declared size and a nonempty sequence at a ROM-relative offset.
The sequence must fit inside the ROM. For example, `match 0147 { 00 00 00 }`
selects a fixed 32 KiB Game Boy ROM with no cartridge RAM. The full digest
still identifies the image in a checkpoint.

The [Game Boy](../../src/machines/sm83/game-boy.md) uses
`cartridge = dmg-cartridge` to support multiple board layouts in one
socket. Its [factory binding](definitions.md#external-rom-images) accepts
a verified cartridge. Map reads and writes to the same device so stores
in the ROM windows can select banks.

`memory = name` connects a full-sized RAM directly to any supported CPU, using
the same CPU-specific sizes as the flat shorthand. The 68000 additionally accepts
a fixed map, as in the [echo definition](../../src/machines/68000/echo-example.machine):

```text
map 1000000 {
    000000 = rom
    010000 = ram
    020000 = output
    030000 = input
}

reset { cpu input output }
reset-devices { input output }
```

A simple region entry maps the whole named component beginning at local address zero.
Regions must fit the CPU's address space and must not overlap. Mapping one
component at two disjoint addresses explicitly aliases the same instance.
Unmapped accesses and ROM writes follow the [memory-map contract](memory-map.md).
Mapping a device preserves its read/write side effects.

The 8080, 6502, 6809, Z80, 8088 and SM83 also accept maps and require an explicit unanswered-bus value.

```text
map 10000 {
    0000 = ram
    unmapped = FF
}
```

The map size remains 10000 even when `ram` is only 1000 bytes; an 8088 map instead
spans its full 20-bit physical address space, `100000`. `unmapped` is a
byte in the usual hexadecimal notation and may occur once anywhere in the
block. Unanswered reads return it; unanswered writes are discarded. This
includes a mapped component's `bus-error` response, such as a ROM write refusal.
Thrown host errors still propagate. A 68000 map without this declaration
reports bus errors. A board can instead select a fixed unanswered byte.
Other CPUs do not yet accept maps in this language.

A component mapping can space its bytes apart. For example,
`EFE1FE = via stride 200` places register 0 at EFE1FE, register 1 at EFE3FE,
and register 15 at EFFFFE. Intermediate bytes are unanswered. The component
occupies the region through its last register. The same suffix after a
window’s closing brace spaces its logical addresses before routing each
access. The window’s size and target offsets count registers.

### Memory windows

A region can instead declare a fixed-size window with independent read and
write routes. For example, the Apple II's shared upper Language Card RAM uses:

```text
E000 = window 2000 {
    read = upper when language.ramRead
    read = firmware offset 1000
    write = upper when language.ramWrite
    write = discard
}
```

Each direction selects its **first matching route**, in source order, on every
transfer. A condition calls a zero-input flag `view` declared by a device;
`when card.ramRead and card.bank2` requires both views to return true.
Conditions cannot read guest registers or run arbitrary host expressions.
Each direction must end with exactly one unconditional route, and no routes
in that direction may follow it. A failed selected transfer propagates its
result; it does not try another route.

A destination is a component with an optional hexadecimal `offset` (default
zero), `discard` for writes only, or `unmapped` for reads only. An unmapped
read returns a failed transfer to the board bus, which applies its declared
undriven value or propagates a bus error. Normally the whole window must fit
its destination from that offset. An optional `mirror` after the component
and any offset specifies a power-of-two span that divides the window size.
For example, `read = ram mirror 20000` repeats the same 128 KiB of RAM
throughout the window. Only the repeated span must fit the destination. The
window itself must fit the map without overlapping other regions.
A write to `discard` succeeds without touching storage; a write routed to ROM
retains ROM's normal refusal. A window owns no bytes, latches, or snapshot state:
named components retain that ownership. Generated factories emit ordinary typed
closures, with no runtime parser or rule interpreter.

### Ports and reset

The optional `ports` block connects 8080, Z80 or 8088 byte-wide transfers. `in` entries
require readable device registers and `out` entries require writable registers.
Generated device chapters supply these capabilities to the parser. Port
numbers are `00`–`FF` on the 8080 and `0000`–`FFFF` on the Z80 and 8088. Local addresses
must fit the device. Each direction may
bind a port once, independently of the other direction. Unconnected accesses
throw a host error before touching a device. Omitting `ports` retains the CPU's
default unconnected-port behavior. An explicit `unmapped = FF` inside `ports`
instead returns that byte for unconnected input ports and ignores unconnected
output writes. The value may be any byte, with only one declaration per block.
Connected registers retain their own behavior. Port numbers and output bytes
are validated even when there is no connected device. The
[Altair BASIC chapter](../../src/machines/8080/altair-basic.md) uses this policy.
The [XT keyboard example](../../src/machines/8088/xt-keyboard.md) uses the
8088 connection. Word IN/OUT instructions remain two byte transfers performed
by the CPU, including wrap from port `FFFF` to `0000`; a binding is always to
a byte device register.

By default the port number must match exactly. A `mask` selects which
address lines a device decodes. The [Spectrum](../../src/machines/z80/spectrum-48k.md#why-port-fe-has-so-many-names)
tests just the low bit.

```text
ports {
    in  0000 mask 0001 = ula high
    out 0000 mask 0001 = ula 00
    unmapped = FF
}
```

A binding matches when `(port & mask)` equals the declared number. Both
values must fit the CPU's port width. The number must be zero outside the
mask. Any overlap in the same direction is an error, even between a masked
and an exact binding. On a 16-bit port, `high` passes A8–A15 as the local
device address. The device must support all 256 addresses for that direction.
Here an input at `$DFFE` reads local address `$DF`, while an output at
`$07FE` writes local address zero.

Reset wiring is explicit and optional:

- `reset { cpu ... }` adds a machine `reset()` method. The CPU must come first,
  so its execution-boundary check precedes changes to devices. Remaining names
  are devices, reset in the listed order. The method returns the CPU reset record;
  that record does not include device resets. CPU-only `cpu.reset()` leaves
  devices alone. RAM, ROM, and host transcripts survive either operation.
- `reset-devices { ... }` connects the 68000's guest RESET instruction to the
  listed devices, independently of machine reset. It does not reset the CPU.
  An empty list explicitly connects a no-op; omitting the declaration leaves the
  CPU's existing unconnected RESET behavior. Other CPU models reject it.

A name cannot occur twice in either reset list. Neither declaration invokes a
reset during construction. Input offers and output callbacks remain host code;
see [generated factories](definitions.md#generated-factories) for the binding API.

### CPU clock

`clock cpu` opts a composed machine into clocked execution. It requires a CPU
with declared instruction and interrupt timing, currently the 6502, 6809, Z80 and SM83.
It adds `machine.clock`, `machine.step()` and `machine.interrupt(...)`. The
interrupt arguments follow the CPU contract. For example, the Z80 takes
`machine.interrupt("nmi")` or `machine.interrupt("irq", acknowledge)`.
The [Spectrum board](../../src/machines/z80/spectrum/runtime.ts) decides when
to offer IRQ by sampling the ULA before each instruction or HALT refresh.
Each successful call adds the returned record's `clocks` to `clock.ticks`.
Ignored interrupts add zero; a throwing CPU call adds nothing and retains its
completed effects. Direct CPU calls bypass this counter. The declaration
appears at most once and cannot be used in flat-RAM examples or component-only
definitions. The 8088's separate board clock and interrupt-acknowledgement wiring
are not yet expressed by this declaration.

The counter starts at zero, survives machine reset, and is included as
`clock: { ticks }` in complete machine snapshots. Restoration requires a
nonnegative safe integer. Counts beyond JavaScript's exact integer range throw
without changing the counter; the just-completed CPU effects remain visible.
An optional decimal frequency follows the CPU selector: `clock cpu 1.023 MHz`.
Units are `Hz`, `kHz`, or `MHz`, with exactly that capitalization. Values are
positive decimal integers or fractions (no sign, exponent, or hexadecimal aliases),
at most 9,007,199,254,740,991 Hz. `1.023 MHz`, `1023 kHz`, and `1023000 Hz` mean
the same rate. The generated `clock.hertz` exposes this fixed configuration;
it is undefined for plain `clock cpu` and is not stored in snapshots.

Host runners may use the frequency to pace execution; the generated machine
never waits on host time. An optional target list connects completed CPU clocks
to devices, as in `clock cpu 1.023 MHz { disk game }`. Targets must be distinct
components with the `advanceCpuClocks` capability. A [device chapter](../devices/literate-specifications.md)
declares that capability with `input advanceCpuClocks` taking one 16-bit count. After
each successful instruction or interrupt, generation updates the machine clock
and then calls each listed device with the elapsed count, in declaration order.
Device effects during an instruction see the preceding boundary; there are no
per-access timestamps. Direct CPU calls bypass both the counter and these devices.
An empty or omitted list connects no devices. A device failure preserves earlier
effects and propagates; the host must stop rather than retry the boundary.
CPU reset has no declared duration and adds no time.

`clock board 1.7897725 MHz` provides the same counter and timed CPU entry
points, but leaves time advancement to the machine runtime. A frequency is
required and a device list is not allowed. Use this when CPU cycles have
different durations: the [CoCo](../../src/machines/6809/coco.md#clock-and-sync-schedule)
converts each instruction's cycles to fixed board ticks using the SAM's address
decoder, then advances its devices. Raw `step()` and `interrupt()` calls return
CPU cycle counts without advancing this clock. The runtime must account for
each boundary exactly once; consumers use `clock.hertz` for physical durations.

### Extending the wiring

`extend` appends entries to an earlier `components`, `map`, `ports` or
`reset` declaration. The original map sets the address-space size once.
For example, the [XT fixed disk adapter](../../src/machines/8088/pc-xt-fixed.md)
adds a ROM socket and maps it into a gap on the board:

```machine
extend components { adapter = rom 2000 }
extend map { C8000 = adapter }
```

Component names, memory ranges, port decoders, unmapped bus values and
reset targets have the same uniqueness rules across extensions as within
one block. Reset targets run in the resulting order. A second ordinary
declaration of the same block remains an error.

`switches io = 0D` selects a byte of equipment switches on a device
that supports them. The XT uses `2D` for CGA and `0D` for EGA with either
storage option. A machine can declare the byte once. Fresh construction
sets it before reset. A restored machine keeps the saved switch positions.

## CPU state fields

All fields listed for the selected CPU are required, including every flag.

| CPU | Byte registers | Word registers | Flags | Control state |
| --- | --- | --- | --- | --- |
| 8008 | A, B, C, D, E, H, L | Eight 14-bit address-stack entries | S, Z, P, C | halted |
| 8080 | A, B, C, D, E, H, L | PC, SP | S, Z, AC, P, CY | interruptEnabled, interruptDeferred, halted |
| 6502 | A, X, Y, SP | PC | N, V, D, I, Z, C | — |
| 6800 | A, B | X, SP, PC | H, I, N, Z, V, C | waiting |
| 6809 | A, B, DP | X, Y, S, U, PC | E, F, H, I, N, Z, V, C | waitMode (none/sync/cwai), nmiArmed |
| z80 | A, B, C, D, E, H, L in both banks; I, R | IX, IY, PC, SP | S, Z, Y, H, X, PV, N, C in both banks | iff1, iff2, interruptDeferred, nmiDeferred, halted |
| sm83 | A, B, C, D, E, H, L | PC, SP | Z, N, H, C | ime, imePending, haltBug, halted, stopped |
| 8088 | — | AX, BX, CX, DX, SP, BP, SI, DI, CS, DS, SS, ES, IP | CF, PF, AF, ZF, SF, TF, IF, DF, OF | `halted`, `waiting`, `interruptDeferred`, `recognitionDeferred`, `trapPending` |

The 8008 also requires its complete address stack and selector. There is no
separate PC assignment or RAM stack pointer:

```text
cpu 8008 {
    A = 00  B = 00  C = 00  D = 00  E = 00  H = 00  L = 00
    flags { S = 0  Z = 0  P = 0  C = 0 }
    addressStack = [0000 0000 0000 0000 0000 0000 0000 0000]
    stackIndex = 0  halted = false
}
```

The [8008 example](../cpus/8008/examples/arithmetic.md) pairs this state with
`ram 4000`. `PC` and raw `HL` are derived snapshot views and cannot be assigned.

The Z80 also requires `IM`, an integer in `0`–`2`, for its interrupt mode.
Its `interruptDeferred` and `nmiDeferred` Boolean fields preserve instruction-boundary
inhibition; ordinary examples initialize both to false.
`PV` names the manual's P/V flag. `Y` and `X` are bits 5 and 3 of F.
The alternate bank uses the same register and flag names in a separate scope.

```text
cpu z80 {
    A = 00  B = 00  C = 00  D = 00  E = 00  H = 00  L = 00
    flags { S = 0  Z = 0  Y = 0  H = 0  X = 0  PV = 0  N = 0  C = 0 }
    alternate {
        A = 00  B = 00  C = 00  D = 00  E = 00  H = 00  L = 00
        flags { S = 0  Z = 0  Y = 0  H = 0  X = 0  PV = 0  N = 0  C = 0 }
    }
    IX = 0000  IY = 0000  PC = 0000  SP = 0000  WZ = 0000
    I = 00  R = 00  IM = 0
    iff1 = false  iff2 = false  halted = false
    interruptDeferred = false  nmiDeferred = false
}
```

The 6809 requires `waitMode = none`, `sync`, or `cwai`, plus Boolean
`nmiArmed = false` or `true`. Named alternatives are case-sensitive values
from the CPU's state description; field names follow the usual case-insensitive
rule. Wait and NMI state are explicit even when a program does not use interrupts.
See the [6809 control-state contract](../../src/components/cpus/specifications/6809.md#nmi-arming).

Derived views such as 8080/Z80/SM83 `BC`, `DE`, and `HL`, and 6809 `D`, cannot be assigned,
including inside the Z80's alternate bank.
Supply their stored byte registers instead. The parser resolves names to the
CPU's existing TypeScript fields, for example `PC` to `pc` and `CY` to `cy`,
and converts numeric flag bits to Booleans.

The 8088 instead stores word registers: byte views such as `AL` and `AH`
derive from `AX`. Its physical `PC` derives from `CS:IP`. Neither the byte
views nor `PC` can be assigned. See the [8088 example](../cpus/8088/examples/arithmetic.md)
for a complete definition using different code and data segments.

The 68000 stores `D0`–`D7`, `A0`–`A6`, `USP`, `SSP`, and `PC` as unsigned
32-bit values, plus 16-bit `IR`, `interruptMask` in `0`–`7`, flags
`X/N/Z/V/C/T/S`, and the Boolean `halted`, `faulted`, and `tracePending` latches.
All are required: ordinary running examples set all three latches to `false`.
The required `entry` group preserves exception-fetch context; ordinary initial
state uses `entry { kind = none  vector = 00 }`. Its other named kinds are
`reset`, `fault`, `exception`, and `trap`; `vector` is an unsigned byte. T enables
tracing of an instruction; `tracePending` represents a trace already owed.
`A7` and `physicalPc` are derived and cannot be assigned. The original processor
has one trace bit and no master-mode bit. See the
[68000 example](../cpus/68000/examples/arithmetic.md) for a complete definition.

## Errors

The [parser](../../src/machines/machine-language.ts) validates syntax, complete CPU
state, register widths, flag bits, image bounds, and component wiring before
generating code. Unknown components, duplicate bindings, and overlapping regions
are errors.
Errors identify the filename, line, and column, with the offending source line
and a caret. For example, a block that runs past the end of RAM reports:

```text
lesson.machine:3:6: Memory block extends beyond address FFFF
  AA BB
     ^
```

## Scope and future extensions

This version describes named components with an optional CPU, RAM/ROM images,
6502/6809/8080/Z80/8088/68000/SM83 memory maps with conditional windows, 8080/Z80/8088 byte ports,
chapter-defined devices, explicit reset wiring, and a CPU instruction clock with
explicit device recipients. Interrupt wiring, independent device clocks, event
scheduling, and scripted host input are not currently expressed. The
[Apple II target](apple2.md) drives the next extensions:
declarative hardware descriptions and connections, with shared
TypeScript support for execution and host interaction. The language does not
define instruction behavior or assemble the comments beside the bytes.

Repeated addresses remain a future design question. In the 6502, 6800, and 6809
examples, the starting address appears in PC, the program origin, and the
reset-vector bytes. The end address must also track the program length. Named
images with start/end references could reduce that maintenance, but would
introduce symbol resolution and address encoding. For now, literal byte images
keep the two reset-vector byte orders explicit.
