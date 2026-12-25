# Literate device specifications

Device chapters under `src/components/devices/specifications/` combine hardware
explanations, modeled limitations, and executable `device` fences. The
[MC6850 polling profile](../../src/components/devices/specifications/mc6850-polling.md)
is the first example. Its generated public class, state schema, effects, and
machine-wiring metadata all come from that chapter. A machine chapter can
also own one device in its `device` fences. The [Macintosh raster](../../src/machines/68000/mac-128k.md#one-raster-for-display-sound-and-vertical-blank)
uses this form to keep board timing beside the machine wiring. Its declared
device name supplies the generated module name.

## Language

Fence extraction follows the [machine chapter rules](../machines/definitions.md#literate-machine-chapters):
unindented fences, exact language tag, document order, and Markdown diagnostics.
Declarations do not cross fence boundaries; several complete declarations may
share a fence. The first declaration is `device "model-name"`. Model names use lowercase
letters, digits, and hyphens; RAM, ROM, and the existing teaching-device names
are reserved.

A `state` block declares uppercase registers, fixed-length register arrays, and Boolean latches.
It uses the [CPU state syntax](../cpus/literate-specifications.md#state-ownership),
currently limited to those three field kinds. Arrays such as `array ADDRESS: 16[4]`
start with zeroed elements and use the CPU language's indexed reads, writes,
and whole-array fills. Snapshots validate their length and element widths and
copy their contents. An explicit empty `state` block
describes a combinational device with no retained state, as in the
[MC6847 decoder](../../src/components/devices/specifications/mc6847.md).
`source` and `action` declarations
reuse the CPU language's typed captures, expressions, and ordered state effects.
Sources return a typed value; actions have no result. Declare referenced sources
and actions before using them. Device behavior cannot fetch instructions, access
memory/ports, or invoke CPU execution boundaries.

The final `interface ClassName` block selects public operations:

| Binding | Required definition | Generated behavior |
| --- | --- | --- |
| `size n` | A decimal size from 1 to 256 | Local register address space; declare before register bindings. |
| `initialize action` | An action without inputs | Called on fresh construction after fields are zero/clear. |
| `reset action` | An action without inputs | Called by the device's `reset()` method. |
| `validate source` | A read-only flag source without inputs | Checks initialized or restored state; false rejects construction. |
| `view source` | A read-only source, with optional typed inputs | Public method with the source's name, input types, and result type. |
| `input action` | An action with optional typed inputs | Public method with the action's name and input types, returning nothing; applies an external event without a guest register transfer. |
| `offer source` | A flag source with one eight-bit input | Optional host `offer(value)` operation; returns acceptance. |
| `read address source` | An eight-bit source without inputs | Read the selected local register. |
| `write address source` | A flag source with one eight-bit input | Write the register; false throws `RangeError`. |
| `read * source` | An eight-bit source with one eight-bit address input | Bind every local address, passing its offset. |
| `write * source` | A flag source with two eight-bit inputs: address, byte | Bind every local address; supports `notify` too. |
| `write address source notify` | As above | After acceptance, call the host output callback with the written byte. |

Initialization, reset, validation, and size are required. Register addresses
cannot repeat within a direction, including overlaps with `*`; read and write may select different behavior
at the same address. The chapter owns the effects of rejection; it must preserve
state when its contract promises that. Host values and addresses are validated
before any declared effect. Unbound addresses within the device return
`bus-error`; machine port validation rejects bindings to unimplemented directions.

Views may read fields and call other read-only sources, but cannot mutate state,
including through nested calls. Their names cannot replace built-in device
methods. Zero-input flag views also become named selectors for
[machine memory windows](../machines/language.md#memory-windows). Numeric views
and views requiring inputs cannot be routing conditions. Inputs are checked before evaluation: unsigned values must fit their
declared widths and flags must be Boolean. The
[Apple II video chapter](../../src/components/devices/specifications/apple2-video.md)
uses views for text addresses and character attributes, keeping hardware decoding
in the specification without exposing guest register reads to inspection.

Construction takes an output callback when any write binding uses `notify`,
followed by an optional snapshot. Other devices take only the optional snapshot.
Restoration copies and validates stored fields and calls the read-only validator;
it does not initialize or reset them. Snapshots are detached, readonly views.
Notification follows the declared effects. A throwing callback propagates without
undoing effects or retrying the notification. Host queues, clocks, and output
history are not implicit device state.

The [MC6821 chapter](../../src/components/devices/specifications/mc6821.md)
uses `input` methods for external port and control-pin levels. Every argument
is checked before the action runs, including multi-argument actions; invalid
inputs cannot partially change state. Input methods have the same reserved-name
and uniqueness rules as views. They return no rejection outcome, so actions
that can reject through byte matches cannot be bound as inputs, including
through nested calls. They do not become memory-window selectors or
imply clocks, callbacks, queued events, or automatic connections between devices.
The machine owns when inputs change and how it samples output views.

The [Apple II game port](../../src/components/devices/specifications/apple2-game-port.md)
declares `input advanceCpuClocks` with one unsigned 16-bit argument.
This input makes a component eligible for a [CPU clock connection](../machines/language.md).
Only devices named in the machine's clock declaration receive those calls.

## Generation and validation

`npm run generate:devices` reads all chapters before replacing
`src/components/devices/generated/`. It emits state, effects, and public modules
plus a small catalogue containing class/module names, size, readable/writable
registers, zero-input flag selectors, and output-callback requirements. The machine language uses this
catalogue through `devices/models.ts`, alongside the teaching devices and the
focused handwritten Disk II implementation. Machine declarations can use either;
a device need not acquire new declarative syntax before it can be composed.
Registering a generated device does not require handwritten constructor or
port-routing cases.

The parser and generator reuse the state/effect machinery currently under
`cpus/semantics/`; there is no device opcode table or CPU execution loop. This is
a bounded first extension of that language, not a separate host-code evaluator.
Additional device capabilities should follow concrete hardware requirements.

The normal build generates CPUs, then devices, then machines. Generated sources
are ignored and cleaned by the build. `npm test` checks the full pipeline,
including a chapter edit reaching the generated public API and failed generation
preserving previous output. Device tests supply independent expected register
results; machine tests exercise the CPU-to-device connections.
