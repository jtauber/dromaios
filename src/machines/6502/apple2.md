# Apple II Plus: BASIC, graphics, and DOS

The Apple II Plus pairs a MOS 6502 with memory-mapped input and display hardware.
Unlike the Altair's serial terminal, its text output lives in RAM, where video
hardware fetches character codes. Applesoft and the Autostart Monitor occupy
the upper 12 KiB of the address space.

This is the first native composition in the [Apple II Plus plan](../../../docs/machines/apple2.md):
48 KiB of main RAM, caller-supplied firmware, the keyboard latch, and text and
graphics displays, plus a 16 KiB Language Card and an optional slot-6 Disk II.
It runs BASIC and boots DOS 3.3 and [ProDOS 2.4.3](#following-prodos-calls).
Both systems can save an Applesoft program to a writable disk copy and
load it after a fresh boot from the exported disk.
The main reference is the pinned [dromaios-apple2 implementation][reference];
Apple's [Reference Manual][manual] supplies the hardware background.

## Components and address decoding

Main RAM fills 0000–BFFF; page-one text uses 0400–07FF within that same storage.
The [keyboard chapter](../../components/devices/specifications/apple2-keyboard.md)
owns character/strobe state and all C000–C01F aliases. The
[video chapter](../../components/devices/specifications/apple2-video.md) owns
C050–C057 display switches, interleaved display addresses, character attributes,
and low- and high-resolution colour decoding.
The [speaker chapter](../../components/devices/specifications/apple2-speaker.md)
owns the output latch toggled by reads or writes throughout C030–C03F.
The [game port](../../components/devices/specifications/apple2-game-port.md)
connects three push buttons and four paddle timers at C060–C07F.
The [Language Card chapter](../../components/devices/specifications/apple2-language-card.md)
owns C080–C08F selection and write-protection latches. Two 4 KiB RAM banks
share D000–DFFF, followed by 8 KiB of common RAM at E000–FFFF. ROM supplies
reads at power-on; RAM can receive writes behind it. The windows below select
the first matching rule independently for reads and writes. The common upper
window includes interrupt and reset vectors, so enabling RAM reads also selects
the vectors stored in RAM. Disk II uses C0E0–C0EF for control and C600–C6FF
for its bootstrap. The device starts uninstalled: without a host-supplied
bootstrap, both windows are unanswered and the Monitor falls through to Applesoft.

```machine
components {
    ram = ram C000
    keyboard = apple2-keyboard
    speaker = apple2-speaker
    video = apple2-video
    game = apple2-game-port
    firmware = rom 3000
    language = apple2-language-card
    bank1 = ram 1000
    bank2 = ram 1000
    upper = ram 2000
    disk = apple2-disk-ii
}

map 10000 {
    0000 = ram
    C000 = keyboard
    C030 = speaker
    C050 = video
    C060 = game
    C080 = language
    C0E0 = window 10 {
        read = disk
        write = disk
    }
    C600 = window 100 {
        read = disk offset 100
        write = discard
    }
    D000 = window 1000 {
        read = bank2 when language.ramRead and language.bank2
        read = bank1 when language.ramRead
        read = firmware
        write = bank2 when language.ramWrite and language.bank2
        write = bank1 when language.ramWrite
        write = discard
    }
    E000 = window 2000 {
        read = upper when language.ramRead
        read = firmware offset 1000
        write = upper when language.ramWrite
        write = discard
    }
    unmapped = 00
}
```

Unanswered reads return 00 and unanswered writes are discarded. Protected
Language Card writes are discarded; enabled writes change the selected RAM
even while reads still see ROM. Firmware bytes never change. This explicit byte-bus policy is an approximation, not a model
of the Apple II video scanner's floating bus. Unimplemented soft switches have
no effect. Programs that depend on them are outside this initial composition.

## Firmware supplied by the caller

The executable declaration identifies the exact 12,288 bytes mapped at D000.
No firmware bytes are downloaded, generated, or committed here.

```machine
image firmware external sha256 378ba00c86a64cca49cedaca7de8d5d351983ebc295d9d11e0752febfc346249
```

The generated module exports `romImages.firmware` (size and SHA-256). The host
uses `RomImage.verify` with its SHA-256 implementation before calling
`create6502Apple2({ firmware })`. To allocate hardware before firmware is
available, use `create6502Apple2({ firmware: null })`. RAM and devices exist
immediately; `machine.firmware.loaded` is false. The empty ROM connection
returns an unanswered transfer, which the declared bus resolves to 00. This is
absence of firmware, not a stored zero-filled ROM image.

After verification, `machine.firmware.install(firmware)` installs an owned,
immutable image without replacing RAM, resetting the CPU, or changing devices.
Call `machine.reset()` separately to read the reset vector and prepare to boot.
Factories remain synchronous. These operations are also described in the
[external ROM contract](../../../docs/machines/definitions.md#external-rom-images).

The reference's `roms/apple2p.rom` is a container. This record gives its byte
count, SHA-256, and the decimal offset of the mapped ROM, followed by the
Disk II bootstrap slice and selected DOS disk identity. The browser uses this
record directly; none of these files is bundled with the site:

```json
{
  "bytes": 20480,
  "sha256": "92c4bef609920842ea472d21b661a0d35dbda6cd90963b8b734a205e22d84108",
  "offset": 8192,
  "bootstrap": {
    "bytes": 256,
    "sha256": "de1e3e035878bab43d0af8fe38f5839c527e9548647036598ee6fe7ec74d2a7d",
    "offset": 1536
  },
  "disk": {
    "bytes": 143360,
    "sha256": "06075b2b73922cfa292c5c36de5a27b17f9fbf21ef0450a3dc00b53a6bf55d17"
  }
}
```

A host accepting that file must validate the **whole file** before extracting
hexadecimal offsets 2000–4FFF, then verify the normalized image above. The exact 12 KiB image
is also accepted directly. Other sizes or altered files are rejected before
replacing an existing machine.

Disk boot also extracts the 256-byte P5 bootstrap at container offsets
0600–06FF and verifies its separate digest. The browser's disk option requires
this container; a bare 12 KiB motherboard image still supports ROM-only use.
The classroom verifies the size and whole-file digest of the reference's
`disks/dos33-master.dsk`. The laboratory also accepts other 143,360-byte
images in DOS sector order (`.dsk` or `.do`) or ProDOS block order (`.po`).
The extension selects the order. The laboratory converts block order at
the file boundary and exports in the original order, using `.dsk` for
both DOS extensions. It identifies the verified System Master by digest. The host calls
`disk.install(bootstrap)` and `disk.insert(new Dos33Disk(bytes))` for protected
media. Passing `{ writable: true }` to the disk constructor creates a writable
copy. `disk.exportImage()` returns an independent DOS-order byte image of the
mounted disk.

In the laboratory, **Fresh boot** makes either insertion button start a new,
paused machine with the selected disk. **Swap disk** instead exchanges drive-one
media in the existing machine. CPU state, RAM banks, device latches, CPU clocks,
queued keyboard input and execution history survive; Run resumes the program.
The controller retains head position, phase, motor, drive selection and Q6/Q7.
Insertion resets the new medium's byte position, fractional byte clocks and latch,
and discards an incomplete write stream. This deterministic insertion phase is a
model convention, not physical disk alignment. A swap requires an installed
Disk II card, including an empty drive after ejecting. The laboratory retains
inserted and ejected media in a host-owned disk set; the controller borrows its
mounted `Dos33Disk` through `medium`. Fresh power-on creates new hardware while
retaining that same medium. The disk set does not add an emulated drive.

### Keeping a disk set in the laboratory

The **Disk set** list retains up to 16 local images. **Add disks…** accepts multiple
files read-only without changing drive 1. Both existing insertion buttons also
add their file to the set. A batch is added only after every file validates;
a failed or cancelled selection preserves the current machine and existing set.
Files with the same name are separate entries, distinguished by their list numbers.

Choose a disk and **Insert selected**, using **Fresh boot** or **Swap disk** above.
Restoring a checkpoint with the controller installed selects **Swap disk**
so the next insertion preserves the restored program.
**Eject disk** leaves it in the set. **Make writable copy** adds a separate writable
copy of the selected disk's current bytes, preserving the original; insert that
copy when ready to edit it. Swapping back to it retains all accepted sector writes.
**Export selected** also works on an unmounted disk. For a mounted disk,
**Make writable copy** and **Export selected** require the motor to be off.
At a [ProDOS sector stop](#stopping-at-a-prodos-sector-write), **Export
committed sectors** can save a snapshot while the motor is still running.
**Remove from set** is available only for an ejected disk and removes its
in-memory copy. Export edits first.

The set belongs to the current laboratory session. Reset, fresh power-on, disk
boot, and ROM replacement retain it. To retain it across page reloads, save a
named state; restoring that state replaces the whole set, including which disk
is mounted. Export individual `.dsk` or `.po` files for use outside the laboratory.

## Construction, reset, and restoration

Construction provides zero-filled RAM and deterministic CPU, keyboard, game port, display,
Language Card, and disk-controller state.
It does not execute or reset the CPU. Call `reset()` to perform the processor's
real reset-vector reads at FFFC and FFFD; at power-on these read ROM, which
points to FA62. Later resets follow the card's current RAM/ROM selection.
The initial PC below is not a shortcut into the ROM.

```machine
cpu 6502 {
    A = 00  X = 00  Y = 00
    PC = 0000  SP = FF
    flags { N = 0  V = 0  D = 0  I = 0  Z = 0  C = 0 }
}

reset { cpu }
clock cpu 1.023 MHz { disk game }
```

CPU reset preserves RAM, firmware, the keyboard and speaker latches, game inputs and timers, display switches, all
Language Card latches, and the disk controller, head, and stream position. It follows the
[6502 reset contract](../../components/cpus/specifications/6502.md#reset-and-instruction-boundaries),
including its stack-pointer and interrupt-mask changes. Firmware may then
clear the strobe and initialize its own workspace. Fresh construction, followed
by reset, represents power-on in this deterministic model.

### CPU clocks

`clock cpu 1.023 MHz` gives the machine a clock measured in 6502 clock periods,
with a nominal rate of 1,023,000 periods per second. The frequency uses decimal
notation and an explicit unit; register values and addresses remain hexadecimal.
This is the nominal processor rate in Apple's
[reference manual, hardware timing section](https://apple2history.org/dl/Apple_II_Redbook.pdf).
It is a pacing target, not a model of the motherboard's individual clock waveforms
or video-related clock stretching. The generated `machine.clock.hertz` exposes
this chapter configuration; only elapsed ticks belong in a checkpoint.

Call
`machine.step()` to execute an instruction and add its declared duration to
`machine.clock.ticks`; the returned record includes `clocks`. The same path is
used by Step and every instruction in a Run batch. Pausing, inspecting hardware,
and editing registers or RAM consume no CPU clocks. CPU reset preserves the
total and adds no time: the CPU's reset contract does not yet declare a duration.
Fresh power-on starts at zero. These are emulated clocks, independent of the
browser's speed and the instruction-history counter.

`machine.interrupt("irq" | "nmi")` also counts the CPU's declared boundary:
seven clocks for accepted entry, zero for an ignored IRQ. This entry point does
not wire any Apple II device to an interrupt line. Direct calls to `machine.cpu`
remain available for isolated CPU work but bypass the machine clock; machine
runners must use the machine entry points. Unsupported instructions and failed
steps add no time and preserve any completed CPU or device effects.

The clock belongs to the hardware snapshot and restores exactly. It counts
completed execution boundaries; it does not timestamp individual bus accesses or advance video by elapsed time.
The `{ disk game }` connection advances Disk II and the paddle timers after each completed boundary,
including interrupts, by the same CPU-clock count. Browser Run pacing uses the declared nominal frequency; speaker
audio samples the output latch at completed instruction boundaries.

`snapshot()` captures CPU, all four RAM components, keyboard, speaker, game port, display and Language Card latches,
the CPU clock, the disk controller with its bootstrap and media bytes, and the firmware digest
(or `null` when not installed). Restoration requires a matching binding: the
same verified image for a digest, or `null` for absence. It creates independent
hardware without resetting or executing. Snapshot inspection performs no
guest device reads. There is no generic safe preview of mapped I/O: inspect
device snapshots and read-only views, and read RAM or ROM directly instead.

## Using the browser machine

The **classroom** presents this guide alongside an embedded machine. Its
**laboratory** link opens a separate dark workspace with the screen, CPU and
instruction preview, execution history, memory, stack, and Disassembly/Changes/ROM/System/Disk tools.
Panels can be moved, resized, grouped into tabs, or collapsed to their headers.
Moving a standalone panel within a row or column reorders it without changing
the panels' sizes. Drop between panels at the insertion line, or use **Arrange
panels** with **Above**, **Below**, **Left of**, or **Right of**. Each divider
resizes only its two neighbours.
Closing a panel hides its tool; it does not stop the machine or its capture.
**Reset layout** restores the arrangement while preserving the current experiment.
Each inspector header has a **Live** toggle: a green square enables automatic
updates during Run; an empty square holds that view. Pause, Step, and opening a panel
refresh it regardless of Live. Its own navigation and filtering controls also
refresh on demand. These switches never stop execution or history capture, and
are remembered separately from the layout. All inspectors start Live except Memory.
The screen and machine/media controls always stay current.
The **Execution** panel contains Run, Pause, Step, Reset CPU, Fresh power-on,
the instruction count, elapsed CPU clocks, and status messages. Below Screen, it shares a narrow
column with MOS 6502 and Instruction; Disassembly spans the height beside them.
It can be moved, collapsed, or reopened through **Panels**, like the other tools.

**Normal** is the default Run speed, limiting execution to the chapter's nominal
CPU clock rate. **Unlimited** removes that limit. Both modes yield between
batches, after at most 10,000 instructions or about 8 milliseconds of CPU/debugger
work; rendering inspectors adds host time. A busy browser or expensive inspectors
can make either mode slower than the target. Individual instructions finish
before yielding, and their clocks count identically in both modes. Step is
immediate; Step over, Step out, and run-to stops use the selected Run speed.

Speed can change while running. Pause, returning from a hidden tab, restoring a
checkpoint, and changing speed never accrue a catch-up debt: a new Run starts
its host-time budget at the current machine clock. Late callbacks retain at most
16 milliseconds of clock budget. Speed is a view setting, preserved across reset
and restoration but starting at Normal when the page opens; it is not saved in
hardware checkpoints. CPU reset still adds no emulated time.

### The game port

The **Game port** panel in the laboratory lets you try the two ways
the Apple II reads a controller. A button can be sampled directly.
A paddle turns a position into a pulse. The 6502 has to count how
long the pulse lasts. The [game port chapter](../../components/devices/specifications/apple2-game-port.md)
defines the four timers and the common trigger.

At the Applesoft prompt, choose **Manual** and set the four paddles
to 32, 192, 0 and 255. Press PB0 and PB2. Enter each line separately.

```basic
PRINT PDL(0);",";PDL(1)
PRINT PDL(2);",";PDL(3)
PRINT PEEK(-16287);",";PEEK(-16286);",";PEEK(-16285)
```

The first two lines print `32,192` and `0,255`. The last prints `128,0,128`.
Those three negative addresses select `$C061–$C063`. A pressed
button drives bit 7 high, giving 128 in this model. Manual buttons
stay down until you click them again. PDL 2 and 3 work independently.

Now choose **Watch trigger read** and enter `PRINT PDL(1)`.
The Monitor routine `PREAD` at `$FB1E` reads `$C070`. After the
four-clock instruction the PC is `$FB21`. The four timers have
348, 2,108, 0 and 2,801 clocks left. Save a state here. Run to the prompt,
restore the state and run again. Both measurements should give 192.
To watch the count itself, select `$C065` in **Game port**. The
instruction at `$FB25` reads `$C064,X` with X set to 1. Y counts
the high samples. Disable the read stop to finish the loop.

The first sample comes ten clocks after the trigger. Each additional
sample costs eleven clocks. At position 192 the pulse lasts 2,112
clocks. The sample at 2,111 still sees bit 7 set and the one at
2,122 sees it clear.

For play, choose **Keyboard** and focus the running screen. Arrow
keys move the first two paddles. Z, X and C operate the buttons.
**Gamepad** uses the first standard controller's left stick or
D-pad and its first three face buttons. Centre the stick and release
the buttons before starting. Pausing or losing focus releases live
controls. Restoring a saved state returns to **Manual** at the saved
levels so a controller cannot change a restored measurement.

#### Why can the second reading be short?

Leave the first two paddles at 32 and 192 and disable the read stops.
At the Applesoft prompt, enter these lines one at a time. The first
enters the Monitor. The next deposits a short program at `$0300`.

```text
CALL -151
300:A2 00 20 1E FB 8C 20 03 A2 01 20 1E FB 8C 21 03 60
300G
320.321
E003G
```

The program calls `PREAD` twice, first with X = 0 and then with X = 1.
Each `STY` saves the count in Y. Examine the two bytes with `320.321`.
The Monitor prints `0320- 20 9C`, or 32 and **156** in decimal.
The first trigger started both timers. The second trigger comes 387
clocks later, while the second timer is still high. It ignores that
trigger. The second call measures only the remaining 1,725 clocks.
`E003G` returns to Applesoft.

### Speaker sound

**Sound** is initially off. Enable it with a click, then use **Normal** Run to
hear the guest's speaker output. It uses the chip's declared clock rate, not
the number of instructions or browser frames. **Unlimited** is muted and
accumulates no sound for later playback. Manual Step is silent; Step over,
Step out, and run-to requests can sound while they run at Normal speed.
Pause, any debugger stop, execution failure, reset, fresh power-on, restore,
media replacement, and hiding the page cancel queued audio immediately.
Re-enabling or resuming starts at the current output level without inventing
a toggle. Playback preferences and audio queues are never checkpoint state.

The browser observes the latch after every successful instruction. A changed
level takes effect at that instruction's ending CPU clock; two or more accesses
within one instruction retain only their net level in the audible waveform.
The hardware device still performs each modeled toggle. The **System** panel
shows the latch without accessing C030, and **Device activity → Speaker** shows
the actual transfers with their instruction-end clock counts. Repeated accesses
may be grouped, retaining their count and first/last clock boundaries.

Audio samples average the held level over each sample interval, preserving phase
across Run batches. Browser output uses modest fixed gain and an 80 Hz high-pass
filter to remove the held DC level; this is a listening approximation, not an
electrical model of the original amplifier and cone. Playback retains at most
120 milliseconds of queued sound. If the host cannot keep up with the nominal
CPU rate, there can be gaps; it does not stretch a tone to conceal slow execution.
An unavailable or suspended audio device never stops the emulated CPU. Toggle
Sound off and on to retry after a browser audio interruption.

A simple independent timing check is this loop, placed at 0200:

```asm
0200  BIT $C030
0203  LDX #$CB
0205  DEX
0206  BNE $0205
0208  JMP $0200
```

Between speaker accesses it consumes `2 + 203×2 + 202×3 + 2 + 3 + 4 = 1023`
CPU clocks. That is one millisecond at the declared rate: two toggles complete
a **500 Hz** period. The [speaker tests](../../../tests/machines/6502/apple2-speaker.test.ts)
check the edge clocks and sampled waveform with different batch sizes. With the
verified ROM, they also call the Monitor's BELL2 at FBDD, whose `LDY #$C0` loop
toggles the speaker 192 times, and replay it from a checkpoint. This is sound
produced by executing the ROM, not a prerecorded bell.

To hear it in the laboratory, enable Sound, select Normal, and use **Fresh
power-on → Run**. The startup path calls the Monitor bell before Applesoft's
prompt. With Applesoft already waiting for input, type `PRINT CHR$(7)` and
press Return. Use Pause, then **Device activity → Speaker**, to inspect its
accesses; the CPU clock marker can measure the surrounding execution too.

### Clock measurements

**Mark clock** records the current total while paused. **Since marker** then
shows clocks consumed by subsequent execution, including ordinary Run; pausing
adds nothing. Mark again to start a new interval, or use **Clear marker**.
The marker survives CPU reset and host register/RAM edits, which leave the
machine clock intact. Fresh power-on, replacing ROM or disk in a fresh machine,
and restoring a checkpoint clear the marker, even if the restored clock is later.
Markers are inspector state and are not saved in checkpoints.

**Step**, **Step over**, and **Step out** also report the clocks consumed by
that request. Step over includes the call instruction, nested work, and the
matching return; on an ordinary instruction it measures one step. Step out
measures from the current boundary through the observed caller's return, without
charging the work already executed before the request. While a request runs,
its total updates with each batch. Breakpoints, watchpoints, Pause, instruction
limits, or lost caller tracking report **stopped** rather than **complete**;
execution errors report **failed** and count only completed CPU boundaries.
The debugger's status gives the stop reason. The last measurement stays fixed
during later Run; a new step replaces it. Clearing execution history, including
CPU reset or host edits, clears this last-step measurement.

For a short ROM check, use Fresh power-on with no disk and Mark clock. Step at
FA62 executes CLD in **2 clocks**. Step over the JSR at FA63 executes SETNORM
and returns to FA66 in **17 clocks**, bringing Since marker to **19**. Its
instructions are JSR (6), LDY #$FF (2), STY $32 (3), and RTS (6). Alternatively,
Step into that JSR for **6 clocks**, then Step out for the remaining **11**.
The classroom's execution controls share the marker and single-step readout.

The screen accepts typing and pasting
directly, including Enter and Ctrl-C; the classroom also has an explicit keyboard
field. Disassembly owns run-to-address and run-to-routine controls; ROM owns firmware
selection and its searchable Monitor reference, with PC/Memory following and
navigation to the other inspectors. Browsing a reference entry never executes it;
the [ROM guide](../../../docs/software/apple2p-rom.md#exploring-the-rom-reference)
owns the annotation and mapping contracts.
Both use the same machine implementation, but each page starts its own session.
Hardware is created immediately, before any ROM selection. RAM, stack memory,
registers, and device state are inspectable in their deterministic initial state:
RAM is zero, PC is 0000, and SP is FF; no reset has occurred. The screen also
reflects this uninitialized text RAM: zero is an inverse `@` character, until
firmware fills the display. The browser's Run, Step, keyboard, and Reset CPU
controls wait for verified firmware; Fresh power-on is available without it.
This is a host boot workflow, not a hardware requirement for executing code in RAM.
The laboratory's memory and **Disassembly** views read mapped storage without operating
devices; `--` denotes unavailable bytes, including soft switches. Disassembly's
**PC / MEM** header toggle selects the next instruction or Memory's selected
address, while **Execution history** preserves the
bytes actually fetched. The [live disassembly guide](../../../docs/software/apple2p-rom.md#live-disassembly)
explains navigation and address stops.

Memory's **FIX / PC / CHG** header toggle controls its position. **FIX** starts
at a fixed address. **PC** keeps the next instruction's address visible;
**CHG** follows the last byte of visible RAM actually
changed by an executed instruction, including earlier instructions in a running
batch and writes captured while Changes recording is off. Hidden Language Card
writes, unchanged stores, and device accesses do not move it. A later bank switch
can hide its last target; the inspector waits for a visible changed byte.
Zero page, Memory, and the full stack page each have a compact **8 / 16**
header toggle for bytes per row, remembered separately. Reformatting preserves
held values and change highlights. Memory scrolls through the complete 64K
address space, rendering only the visible rows and a small margin. Its header
address field selects a byte on Enter; scrolling selects the first visible row.
Both return to Fixed. With Live off, even newly scrolled rows come from the
same captured storage image; scrolling does not read newer machine values.

Following moves the viewport only when the target leaves it, aligning the
new start to the selected row width and stopping at FFFF. Following controls
position independently of Live: with Live off, the viewport catches up when
paused, stepped, or explicitly refreshed. Reset, fresh power-on, and successful
media replacement forget the last change target but keep the following mode;
fixed views retain their address. Position and mode last for this visit.

**Stack** shows one byte per line from SP+1 through 01FF, with the next pull
marked. This is a conventional view above SP, not a claim that the 6502 tracks
stack depth: wrapping and software writes can use any byte in page 01. **PAGE**
shows all 256 bytes, including the next push slot. The status gives both push
and pull addresses, wrapping the pull within page 01.

**Instruction** previews the next instruction's register and flag changes,
write requests, destination PC, and ordered memory accesses. For conditional
branches it names the flag and required value, shows the current value, and
explains whether the branch is taken. Conditions come from the CPU chapter;
BEQ tests Z, without assuming which earlier instruction set it.
It runs a copy of
the generated CPU against storage observations and private RAM writes; it never
executes on the guest machine. Device or unavailable reads stop the preview
with an explicit explanation. Writes to mapped devices are shown as requests,
without predicting peripheral effects. This keeps instruction behavior owned
by the CPU specification while **Execution history** describes actual execution.

Execution history lists the latest twelve captured instructions, newest first,
and shows the selected instruction's register/flag changes and ordered memory
accesses. **Follow latest** initially selects the newest step. Selecting an entry
pins its record, including when it leaves the recent twelve; the view labels
that case and retains only that one extra record. Follow latest resumes tracking.
Selection never executes an instruction or changes the live inspectors. Reset,
fresh power-on, and successful media replacement clear this selection and history;
failed replacements leave them intact. Execution history and Changes start in one
tab group, but either can be docked separately.

Register and flag highlights compare the last completed instruction's recorded
before-and-after values, including flags cleared to zero. They remain visible
while paused, with the old value on hover, until the next instruction replaces
them. While running, only the latest completed instruction is represented.
Reset, fresh power-on, and an execution error clear the highlights; the values
themselves always show the current processor state.

The laboratory's zero page, stack page, and memory window use the same
last-instruction highlight and previous-value tooltip for changed RAM bytes.
Overlapping windows highlight the same byte consistently. The highlights
remain when browsing memory or clearing or pausing the log, and are replaced
by the next instruction. They reflect actual stores to the visible RAM bank;
a bank switch alone does not highlight newly visible bytes, and writes behind
ROM do not highlight the ROM. Multiple stores to one byte compare its first
before-value with its final value, so a byte restored by the instruction is
not highlighted. Reset, fresh power-on, and execution errors clear these
highlights along with those on the processor.

The laboratory's **Changes** records every instruction while **Record changes** is
enabled, including steps between display refreshes and while another tab is
selected. It retains the latest 500 events (instructions or explicit RAM edits),
newest first, and reports how many older events were discarded. Each CPU group identifies the
instruction's starting address and fetched bytes decoded as assembly. Register,
flag, and PC changes compare instruction boundaries; memory changes preserve
the order of actual stores. Values are hexadecimal, with flags shown as 0 or 1.
RAM observation captures the old byte at the store itself, without a guest
read. Language Card bank 1, bank 2, and common upper RAM are labeled separately,
even when writes occur behind mapped ROM. Unchanged stores, ignored ROM writes,
and device accesses are not RAM changes; device state remains in **System**.
Filters change only the display, not capture. Pausing recording preserves the
history while execution continues; instruction numbers leave gaps for unrecorded
steps. **Clear log** restarts numbering. Reset, fresh power-on, and successful
ROM or disk replacement clear the history. A failed replacement preserves it.
Execution errors retain completed effects, marked as interrupted if no complete
CPU record was returned; they are not presented as successful instructions.

The browser also provides **Explore the ROM**, with recorded instructions,
register and flag changes, memory accesses, and one-shot address or ROM routine
stops. Follow the [ROM walkthrough](../../../docs/software/apple2p-rom.md#rom-walkthrough)
from reset to the Applesoft prompt, then trace a keypress to its screen write.
The software guide owns the versioned labels and walkthrough; these do not
change the machine's wiring or firmware execution.

For game startup and play, follow [Elite](../../../docs/software/elite-apple2.md),
[Mystery House](../../../docs/software/mystery-house.md),
[Ultima IV](../../../docs/software/ultima-iv.md)
or [Ultima V](../../../docs/software/ultima-v-apple2.md). Their guides identify the
selected images and accepted paths through the same machine and laboratory.

Use **Load ROM…** to choose the matching local file, then **Run**. The file
picker stays hidden behind the button; the separate loaded-file status identifies
the installed ROM, including one restored from browser storage. Once loaded,
the button becomes **Replace ROM…**. Disk selection uses the same Load/Replace
pattern. Canceling a picker or rejecting an invalid file retains the loaded media.
Nothing is uploaded or fetched.
The browser remembers the verified file in local storage, including the Disk II
bootstrap when the selected file is the 20 KiB container. On later visits, both
the classroom and laboratory reverify that saved copy and prepare a fresh,
paused machine automatically. This is shared within the same browser and site;
the local preview and public site have separate storage. **Forget saved ROM**
removes that copy without unloading firmware from an already open machine.
If storage is unavailable or the saved copy fails verification, a message explains
the failure and you can still choose a local file. A rejected file selection does
not replace the saved ROM.

Wait for the `APPLE ][` banner and Applesoft's `]` prompt, click the keyboard
field, and type `PRINT 2+3`, then Enter. The reply is `5`. The display reads the
same RAM the CPU writes; output does not pass through a host BASIC interpreter.

Try a stored program, entering one line at a time and waiting for the next prompt:

```text
20 END
10 PRINT 2+3
LIST
RUN
```

LIST puts line 10 before line 20; RUN prints 5. Lowercase letters become uppercase
before delivery to the original seven-bit keyboard. Backspace or Left Arrow
backs up over a character; Right Arrow reuses the character under the cursor.
Up and Down Arrow deliver control codes `0B` and `0A`, as in the reference's
keyboard adapter; games such as Ultima IV use them for movement.
Enter and Control-C have buttons as well as keyboard shortcuts. Escape is passed
to the firmware. Paste accepts one ASCII line with an optional final newline;
multiple lines and non-ASCII text are rejected as a whole. There is no local echo:
the ROM decides how keys affect the screen.

The host queues at most 4,096 characters and offers them through the hardware
latch. Queued keys are delivered only during execution. **Pause** freezes the CPU
and flashing phase; **Step** executes one instruction. **Run** resumes in bounded
batches, with no claim of original-machine speed. Hiding the page pauses it;
returning requires Run. Inspection reads CPU records, snapshots, and RAM without
acknowledging keys or changing display switches.

**Reset CPU** discards the host input queue and performs the reset-vector reads,
preserving RAM and device latches immediately. The firmware's subsequent actions
are separate from that reset. **Fresh power-on** replaces the machine with empty
RAM and fresh devices using the retained verified ROM and selected disk; the old program is lost.
A failed ROM selection preserves the previous machine, paused. A successful
first selection installs firmware into the existing hardware, then resets the
CPU without changing RAM or devices. Selecting a ROM again prepares a fresh,
paused machine, as does disk selection. Refreshing or leaving the page loses
the current experiment unless you explicitly save it in the laboratory. The ROM
is remembered independently; saved states never resume automatically.

For DOS, open **Boot DOS 3.3 from disk** and choose the matching local image.
A successful selection replaces the running machine with a fresh, paused disk
configuration. A rejected file preserves the previous machine, paused. **Run**
then boots DOS; **Fresh power-on** retains the selected disk and starts it again.
**Eject disk** pauses and removes the medium while preserving RAM and controller
latches. Run can continue resident software, but disk reads cannot complete
without media. Fresh power-on after eject returns to ROM-only Applesoft.
Replacing the ROM clears the disk selection. All media stays on your computer.

Both text pages support normal, inverse, and flashing characters, using the
same bitmap character set as dromaios-apple2. Text remains selectable. The
**Scanlines** control toggles the display effect, including while paused.
**Monochrome** switches text and graphics to a green display; both controls work
independently, redraw while paused, and leave the machine state unchanged.
Low-resolution graphics draws coloured blocks; high-resolution graphics uses
the reference's approximate colour pairs. Mixed mode keeps four text rows. The
video chapter defines those choices, the RGB palettes, and host flashing.

### Editing RAM

In the laboratory, **EDIT** in Memory, Zero page, or Stack enables byte editing
while paused. Select a byte, enter a hexadecimal value from `00` to `FF`
(an optional `$` is accepted), and choose **Apply** or press Enter. Cancel or
Escape discards the draft. In named Zero page, **Bytes** exposes each byte of a
workspace value, low byte first. Outside Edit mode, byte clicks retain their
usual watch action; the explicit **Watch** links also remain available in Names.

Edits write the physical RAM currently displayed: main RAM, the selected
Language Card bank, or its common upper RAM. ROM, bootstrap, and device addresses
are read-only. A debugger edit can change visible Language Card RAM even when
CPU writes are protected; it neither changes that protection nor operates the
guest bus. The editor rejects a draft whose byte, mapped bank, or machine has
changed. Starting Run or selecting media leaves Edit mode and cancels its draft.
RAM editing is available even without firmware.

A changed byte clears execution history, observed calls, device activity,
temporary execution targets, and screen-writer attribution, and restarts the
instruction count. Changes starts a new history with **User RAM edit**, naming
the physical bank and before/after values without inventing an instruction
address. This explicit action is recorded even with instruction recording off.
An unchanged value has no effect on history. Other RAM, registers, device
latches, queued keyboard input, and saved states are preserved. Save an
experiment first to restore it after editing; the
[cursor walkthrough](../../../docs/software/apple2p-rom.md#rom-walkthrough)
demonstrates this with the Monitor's `CH` workspace byte.

### Saving and comparing an experiment

The laboratory's **Saved states** panel stores named experiments in this
browser and site origin. Pause, give the state a name, and choose **Save new
state**. Each state includes the complete hardware snapshot, the host keyboard
queue, the complete disk set with filenames and write permissions, the mounted
selection, and paused flashing phase. Main RAM, both Language Card banks and
common upper RAM are included even when hidden by the current mapping. Panel
arrangement, watches, breakpoints, and display preferences belong
to the workspace and are not part of the saved machine.

**Restore** checks the saved machine version, complete component state, firmware
identity, and any stored bootstrap/disk identities before replacing the current
experiment. Version 7 adds the game port, including the remaining clocks
of each paddle pulse. Versions 1–6 restore with the stick centred, the
other two paddles at zero, buttons released and timers idle.
Version 6 introduced the disk set. Unmounted images are stored as base64
with individual SHA-256 digests; the mounted image appears only in the hardware
snapshot, with its existing digest. Restoration validates every disk before
replacing the experiment and connects the mounted entry to the restored medium
without inserting it again. This preserves rotation and an in-progress sector
write. Versions 1–5 become a one-disk set, or an empty set when no disk was mounted.
Version 5 saves Disk II byte phase and the anchor of any pending sector write.
Versions 1–4 resume with zero byte phase; their unclocked read latch is cleared,
and a pending write retains its loaded latch and recovers its anchor
from the old position and shifted-byte count. Old states cannot reproduce elapsed
rotation they never recorded. Version 4 introduced the speaker latch; restoring versions 1–3
initializes that previously unmodeled latch to low. Version 3 introduced elapsed
CPU clocks. Version 2 introduced the SHA-256 of the disk at capture time, so a
file written by DOS survives restoration. Version 1 states still verify their
disk against the original System Master digest. Versions 1 and 2 did not record
clocks, so restoring them starts the clock at zero. Load the matching verified
ROM first; its bytes are not duplicated
inside a saved state. Restoration executes no instruction or reset and always
leaves the machine paused. It clears executed-instruction history, the Changes
log, observed calls, device activity, last-writer attribution, and temporary
run-to requests. The instruction counter restarts at zero; the CPU clock resumes
from the saved total. Layout and saved
breakpoint/watchpoint preferences remain; Fresh power-on uses the restored
experiment's media selection. Invalid data or failed verification leaves the
current machine and its queued input untouched.

**Compare** captures saved → current differences while paused: registers,
flags, physical RAM bytes, elapsed CPU clocks, device fields, and the host input queue. It does not
change either machine. This is a net comparison, so a byte changed and then
restored to its saved value is absent. For mounted disks, Compare shows a
change in write permission and the first file byte that differs. Compare covers
the active machine; unmounted disks are restored but are not part of this diff.
Memory links browse the current mapped
bank; a link to hidden Language Card RAM explains the mismatch without changing
mapping. Large differences show 128 RAM bytes at a time, with **Show more** for
the rest. The result stays a captured comparison until Compare is pressed
again; replacing the machine clears it. Use the Changes log for instruction
attribution.

Saved states survive reloads but do not replace the machine until Restore is
pressed. Names must be unique. **Delete saved state** removes only the selected
saved copy; it does not affect the current machine. A failed save reports the
storage problem and retains existing states. Browser storage limits apply,
especially to states containing disk images. Clearing this site's browser data
removes the states. Incompatible future machine versions are rejected rather
than partially restored.

Stop at KEYIN2 (`FD21`) with no key queued and save a state named **Idle**.
Type A while paused and save a second state named **A queued** before
executing BIT. Step twice, then Compare: the queue has delivered
its character, the keyboard strobe is set, flags reflect BIT, and PC has passed
the branch. Restore, then repeat those steps; the same results should appear.
A reload followed by Restore must reproduce the same continuation.

To catch the read on replay, watch `$C000` before stepping. In Watches, open
its History. Under **Stop on this access** beside the ROM read at `$FD21`,
choose **This value ($C1)**. **Any value** also catches idle keyboard polls.
Remove the original `$C000` watch, restore **A queued**, and press Run.
The debugger pauses at `$FD24`
after `BIT $C000` reads `$C1`. The stop remembers the instruction mapping,
read or write direction, addressed byte, and selected value. To try it live,
restore **Idle** and Run. The monitor keeps polling until you
press A on the screen. The same instruction at `$FD21`
in Language Card RAM can read the keyboard without hitting this ROM stop.
Access stops survive Restore, removing the original watch, and a browser
reload. Disable or remove them in Watches.

## Drawing with Applesoft

At the Applesoft prompt, type `NEW` to clear the earlier program, then enter
these lines one at a time. `RUN` draws sixteen horizontal colour bands, a white
vertical line at the lower left, and a white block at the lower right:

```basic
10 GR
20 FOR C=0 TO 15
30 COLOR=C
40 HLIN 0,39 AT C*2
50 HLIN 0,39 AT C*2+1
60 NEXT C
70 COLOR=15
80 VLIN 32,39 AT 0
90 PLOT 39,39
100 PRINT "16 COLOURS"
110 END
```

`GR` selects the primary page in mixed low-resolution mode and clears its
40-by-40 graphics area. Each byte holds two blocks, so the two HLIN commands
fill one complete byte row with the chosen colour. VLIN and PLOT alter only
the selected blocks. The bottom four text rows show the caption and prompt.
The acceptance test enters this exact fenced program into the real interpreter
and checks every graphics block, with no drawing commands executed by the host.

`TEXT` returns to text mode. Switching does not erase graphics memory: its bytes
can become unusual characters until the firmware overwrites them. Pause and
Step work in graphics as in text; observing a frame changes no guest state.

The hardware supports a second page and full-screen low-resolution graphics.
BASIC's ordinary drawing routines still use the primary page; changing the
PAGE2 display switch alone does not redirect their writes. **Page two overlaps
Applesoft program storage**, so arbitrary POKEs there can damage the program.
The checks temporarily change 0800 (the leading zero byte required by Applesoft)
and 0BF7 (beyond this short program), select the second page through C055, and
verify the upper and lower nibbles. C052 then reveals the bottom eight block
rows; C054 and C053 restore page one and mixed mode. The check restores 0800
to zero before running the program again. All of these changes pass through real CPU accesses.
The video chapter owns the addresses, mode rules, and colour interpretation.

## Drawing at high resolution

Type `TEXT`, then `NEW`, and enter this program one line at a time. `RUN` draws
five narrow bands: green, violet, white, orange, and blue. The gap between white
and orange is a sixth, black band against the black background.

```basic
10 HGR
20 FOR C=1 TO 6
30 HCOLOR=C
40 FOR Y=C*20 TO C*20+7
50 HPLOT 14,Y TO 265,Y
60 NEXT Y
70 NEXT C
80 PRINT "HIGH RESOLUTION"
90 END
```

`HGR` clears the first high-resolution buffer and selects mixed mode. `HPLOT`
draws a dot or a line between coordinates; here it draws horizontal lines.
`HCOLOR` uses a different numbering from low-resolution `COLOR`: 0 and 4 are
black, 1 green, 2 violet, 3 and 7 white, 5 orange, and 6 blue. The two groups
differ in the byte's phase bit. The [video chapter](../../components/devices/specifications/apple2-video.md#colour-hardware-and-the-chosen-approximation)
explains how dots become colour and the renderer's approximation.

Now type `HGR2`, then `HCOLOR=3`, then `HPLOT 0,191 TO 279,191`. These clear the
second high-resolution buffer, select full-screen graphics, and draw a white
line at its bottom edge. Full-screen graphics hides the prompt; the keyboard
still accepts commands. `POKE 49235,0` selects mixed mode and hides those last
32 graphics lines. `POKE 49236,0` switches back to page one, revealing the
earlier bands. Neither switch clears a buffer or redirects subsequent HPLOT
drawing: Applesoft's drawing-page choice is separate from the display switch.
`TEXT` restores the text display, and `RUN` draws the first program again.

Both graphics buffers occupy main RAM. This short program stays below 2000;
larger programs and variables need a memory plan to avoid overwriting graphics
or being overwritten by them. The [graphics acceptance test](../../../tests/site/apple2-graphics.test.ts)
runs the exact published program through Applesoft, checks independently
specified byte patterns and every displayed colour pair, and exercises page
and mode changes without modifying the firmware.

In the laboratory, **Inspect** shows which bits supply a high-resolution
dot. Select `(6,0)` on page one. Its bit is the last dot in `$2000`
(bit 6), and the next dot uses bit 0 of `$2001`. With `$40` and `$00`
in those bytes the pair appears violet. A store of `$01` to `$2001`
makes the pair white, so **Run until this pixel changes** catches the
store even when you select the left dot. Switch to **Monochrome** and
the same left dot stays green throughout that store. The inspector links
each contributing byte to Memory and the instruction at a pixel stop to
Disassembly.

## Booting DOS 3.3

The Disk II controller leaves much of the work to software. Its small slot ROM
finds and reads the first disk sectors; code loaded from those sectors loads
DOS; DOS runs the disk's HELLO program. In this machine the same 6502 executes
every stage. No host routine intercepts a ROM call or supplies a DOS command.

Select the ROM container and System Master, then Run. Wait for
`DOS VERSION 3.3` and the System Master banner. The [startup walkthrough](#how-dos-starts-hello)
shows how DOS finds HELLO and starts its first line. HELLO detects the Language Card
and [loads Integer BASIC into it](#how-hello-loads-integer-basic) before returning to the Applesoft `]` prompt.
This takes substantially longer than a ROM-only boot; the browser yields
between bounded instruction batches so Pause remains available.

Enter `CATALOG`. DOS shows `DISK VOLUME 254` and entries including
`*A 006 HELLO` and `*A 009 COLOR DEMOSOFT`. A full screen pauses the catalogue:
press Enter to continue until `]` returns. Then enter these commands separately:

```text
NEW
LOAD HELLO
LIST
```

LIST displays the program from disk, including the Language Card detection
and `BLOAD INTBASIC,A$D000` command. Next use `NEW`, enter the earlier two-line
arithmetic program, and try LIST and RUN again. DOS and Applesoft work together;
RUN still prints 5. On the protected System Master, `SAVE TEST` reports
`WRITE PROTECTED`.

### From slot 6 to the first instruction on disk

In the laboratory, load the 20 KiB Apple II Plus ROM container and insert
the DOS 3.3 System Master read-only. Choose **Fresh power-on** and leave
the CPU paused. In **Walkthrough**, select **Booting from slot 6** and choose
**Run to checkpoint**. Use **Next** and **Run to checkpoint** to follow
the boot from the Monitor through the DOS loader's 27 reads. No keystrokes are needed.

| Disk | Command | Stop | PC | Last observation | Inspect RAM | What to look for |
| --- | --- | --- | --- | --- | --- | --- |
| Disk II | Boot | The Monitor enters slot 6 | $C600 in slot 6 | JMP ($0000) at $FAD2 | $0000 | The pointer contains 00 C6. Browse code to see LDX #$20, the first instruction in the Disk II card's ROM. |
| Disk II | Boot | The first sector is in RAM | $C6F8 in slot 6 | T0 S0 in RAM at $0800 after $C6F6 | $0800 | All 256 bytes at $0800–$08FF match the disk. The next instruction, JMP $0801, is still in the card's ROM. |
| Disk II | Boot | Disk code takes control | $0801 | JMP $0801 at $C6F8 | $0801 | The jump has completed. Step once to execute LDA $27 from disk. A becomes $09 and PC advances to $0803. |

At the first stop the Monitor has found the card during its slot scan. The
card's ROM reads encoded disk bytes through the slot-6 data latch at `$C0EC`.
Its store at `$C6C6` fills a page starting at `$0800` with six bits per byte.
The store at `$C6E6` writes each byte again after rotating in the other two
bits. These latch reads happen before DOS has installed its sector-read routine.

At the second stop, open **Disk → Volume and catalogue → Boot sector** to
see track 0, sector 0. Compare its opening bytes, `01 A5 27 C9 09`, with
**Inspect RAM $0800** in the walkthrough. The first byte tells the card
how many sectors to load. On this disk it is `01`, so the branch at `$C6F6`
falls through to the jump. Select the third stop to cross that jump. The
first opcode is the second byte of the sector, `A5`. Its operand, `27`,
addresses the high byte of the loader's destination pointer, which has
advanced from page `$08` to page `$09`.

#### How the first sector loads the next ten

The code at `$0801` uses the card again. It puts a destination address in
`$26–$27` and a sector ID in `$3D`, then jumps through `$3E–$3F` into the
card's reader at `$C65C`. Each time the card finishes, its familiar
`JMP $0801` gives control back to the boot sector to set up another read.

| Disk | Command | Stop | PC | Last observation | Inspect RAM | What to look for |
| --- | --- | --- | --- | --- | --- | --- |
| Disk II | Boot | The boot sector calls the card back | $C65C in slot 6 | JMP ($003E) at $0836 for sector ID 12 into $3F00 | $0026 | The pointer at $26–$27 contains 00 3F. At $3D the requested ID is $0C. The card will read track 0 into page $3F. |
| Disk II | Boot | Ten sectors form the next loader | $084A | T0 S0–S9 in RAM at $3600 after $0848 | $3600 | All 2,560 bytes at $3600–$3FFF match the disk. The first page is another copy of sector zero. The pointer at $08FD–$08FE now contains 00 37. |
| Disk II | Boot | The next loader takes control | $3700 | JMP ($08FD) at $084A | $37E9 | Browse code to see STX $37E9, the first instruction from image sector 1. Step once to store X ($60) there and advance to $3703. |

The card recognizes the sector ID recorded in each address field on the
track. The `.dsk` file stores the same sectors in DOS order. For the first
read, the boot sector indexes its table at `$084D` with 9 and finds
`$0C`. The card therefore looks for ID 12, and the bytes it reads are at
image offset `$0900`. Both sector columns below use decimal numbers.

| Read | Sector ID on track 0 | DOS-order image sector | RAM destination |
| ---: | ---: | ---: | --- |
| 1 | 12 | 9 | `$3F00–$3FFF` |
| 2 | 14 | 8 | `$3E00–$3EFF` |
| 3 | 1 | 7 | `$3D00–$3DFF` |
| 4 | 3 | 6 | `$3C00–$3CFF` |
| 5 | 5 | 5 | `$3B00–$3BFF` |
| 6 | 7 | 4 | `$3A00–$3AFF` |
| 7 | 9 | 3 | `$3900–$39FF` |
| 8 | 11 | 2 | `$3800–$38FF` |
| 9 | 13 | 1 | `$3700–$37FF` |
| 10 | 0 | 0 | `$3600–$36FF` |

Both the image-sector number and the destination page count down, so
ascending RAM addresses hold the sectors in image order. The last read
puts a fresh copy of sector zero at `$3600`, while the boot code still
executes at `$0801`. Its jump at `$084A` selects the next page, `$3700`,
where sector 1 begins.

#### How the DOS loader reads the next 27 sectors

At `$3700` the loader already has a copy of DOS's Read/Write Track/Sector
routine (RWTS) in RAM. It describes one read in an I/O block at `$37E8`
and passes the block's address in A (high byte) and Y (low byte). In this
block `$37E9` holds the slot (`60` for slot 6), `$37EA` the drive,
`$37EC–$37ED` the track and DOS-order sector, `$37F0–$37F1` the destination
(low byte first), and `$37F4` the command (`01` for read).

| Disk | Command | Stop | PC | Last observation | Inspect RAM | What to look for |
| --- | --- | --- | --- | --- | --- | --- |
| Disk II | Boot | The loader requests its first sector | $37B5 | request at $37E8 for T2 S4 → $3500 | $37E8 | JSR at $3799 has entered RWTS. A=$37 and Y=$E8 point to the request. Find 02 04 for the track and sector, then 00 35 for the destination. |
| Disk II | Boot | The first read returns | $379C | T2 S4 → $3500 | $3500 | Carry is clear. The 256 bytes now at $3500–$35FF came from disk image offset $02400. Open Disk → DOS sector read trace to inspect the captured bytes. |
| Disk II | Boot | All 27 reads are complete | $3741 | T0 S10–T2 S4 in RAM at $1B00 after $373E | $1B00 | The last read put track 0, sector 10 at $1B00. All 6,912 bytes in the loaded block match the disk. Step once to execute JMP $3FC8. |

Every successful read returns to `$379C`. The loader moves the destination
down one page and requests the preceding sector. After sector 0 it continues
at sector 15 of the previous track. The Disk panel keeps each completed
read with its track, sector and destination, so you can inspect the three
parts of the transfer even after the loader has reused the I/O block.

| Reads | Track | DOS-order sectors, in read order | Destination pages, in read order |
| --- | ---: | --- | --- |
| 1–5 | 2 | 4 down to 0 | `$3500` down to `$3100` |
| 6–21 | 1 | 15 down to 0 | `$3000` down to `$2100` |
| 22–27 | 0 | 15 down to 10 | `$2000` down to `$1B00` |

The result occupies `$1B00–$35FF`, immediately below the ten pages the
boot sector loaded earlier. The jump to `$3FC8` takes execution into
those earlier pages while the new block is still intact.

### Relocating DOS into high RAM

With the Apple II Plus ROM container and the read-only System Master
mounted, select **Relocating DOS into high RAM** in **Walkthrough**.
Start at **Fresh power-on**, or continue directly from **All 27 reads are
complete** in **Booting from slot 6**. Choose **Run to checkpoint** for
the first stop, then **Next** and **Run to checkpoint** for each of the
other two.

Follow one instruction from track 0, sector 12, offset `$84` within the
sector. The loader put its three bytes, `AD E9 37`, at `$1D84`. The 6502
reads the low address byte first, so this is `LDA $37E9`. Its operand
points to the slot byte in the DOS I/O block. The instruction and the I/O
block are both moving up by `$8000`. To keep reading the same slot byte,
the operand must change to `$B7E9`.

| Disk | Command | Stop | PC | Last observation | Inspect RAM | What to look for |
| --- | --- | --- | --- | --- | --- | --- |
| DOS relocation | Boot | Enter the code just loaded from disk | $1B03 | JMP $1B03 at $3747 | $1D84 | Inspect RAM at $1D84. AD E9 37 still encodes LDA $37E9, just as it does on disk. |
| DOS relocation | Boot | Watch DOS patch the operand | $1BDC | write $1D86 = $B7 | $1D84 | The store at $1BDA has changed the high byte from 37 to B7. The instruction is still at $1D84 and now reads AD E9 B7. |
| DOS relocation | Boot | Execute the relocated instruction | $9D84 | JMP $9D84 at $1E54 | $B7E9 | Browse code to see AD E9 B7 at $9D84. Inspect $B7E9, then Step once. LDA reads the slot byte, A becomes $60 and PC advances to $9D87. |

The second stop catches the particular write to `$1D86`. The same
`STA ($40),Y` at `$1BDA` patches many other operands. Later,
`STA ($42),Y` at `$1C15` copies the three patched bytes to
`$9D84–$9D86`. The jump at `$1E54` has itself been patched from
`JMP $1D84` to `JMP $9D84`. At that handoff, the public RWTS entry at
`$03D9–$03DB` still contains `00 00 00`.

### Installing and calling RWTS

How can a program ask DOS to read a sector without knowing where DOS
ended up in RAM? The [DOS Manual][dos-manual] gives callers a fixed
address, `$03D9`. During startup DOS copies a small table to page three.
The three bytes at that address become a jump to the resident Read/Write
Track/Sector routine (RWTS).

Select **Installing and calling RWTS** in the laboratory. Start at fresh
power-on with the read-only DOS 3.3 System Master, or continue from the
last relocation stop. Use **Run to checkpoint** at each stop.

| Disk | Command | Stop | PC | Last observation | Inspect RAM | What to look for |
| --- | --- | --- | --- | --- | --- | --- |
| RWTS | Boot | Before DOS installs the entry | $9E2A | read $9E5C = $B7 | $03D9 | The entry still reads 00 00 00. X is $0B. Step once through STA $03D0,X to see $B7 appear at $03DB. |
| RWTS | Boot | The public entry becomes executable | $9E2D | write $03D9 = $4C | $03D9 | DOS copied the bytes backwards. Read them forwards at $03D9 and you get 4C B5 B7, or JMP $B7B5. |
| RWTS | Boot | DOS calls its own disk routine | $B7B5 | JSR at $B090 with request at $B7E8 for T17 S0 → $B3BB | $B7E8 | DOS called RWTS directly. A=$B7 and Y=$E8 point to its I/O block. The request reads track 17, sector 0 into $B3BB. |

For the second half, choose **Run** in Execution and let HELLO finish at
the Applesoft `]` prompt, then **Pause**. With screen **Inspect** off,
paste each line separately on the Apple II screen and press Return after
each one. Input stays queued until you choose **Run to checkpoint**.
Applesoft enters the Monitor, which deposits three groups of bytes in
RAM and starts the caller with `300G`.

#### Sector-read caller

```text
CALL -151
300:A9 03 A0 80 20 D9 03 60
380:01 60 01 00 12 06 A0 03 00 21 00 00 01 00 00 00 00
3A0:00 01 EF D8
300G
```

The Monitor takes hexadecimal input. The eight bytes at `$0300` are
`LDA #$03`, `LDY #$80`, `JSR $03D9`, and `RTS`. A and Y pass the
address of our I/O block, `$0380`. Its `12 06` selects track 18
(decimal), logical sector 6. The block points to the device table at
`$03A0`, gives `$2100` as the destination, and requests a read with
command byte `01` at `$038C`.

| Disk | Command | Stop | PC | Last observation | Inspect RAM | What to look for |
| --- | --- | --- | --- | --- | --- | --- |
| RWTS | 300G | The caller enters at the fixed address | $03D9 | JSR at $0304 with request at $0380 for T18 S6 → $2100 | $0380 | Browse code to see the jump DOS installed. A=$03 and Y=$80 point to our request. |
| RWTS | 300G | The public jump reaches RWTS | $B7B5 | JMP $B7B5 at $03D9 | $03D9 | This is the same routine DOS called during boot. JMP leaves the stack alone, so RWTS will return straight to our caller. |
| RWTS | 300G | The sector returns to the caller | $0307 | T18 S6 → $2100 | $2100 | Carry is clear. The Disk panel's DOS sector read trace shows the 256 bytes now at $2100–$21FF. Step through RTS to return to the Monitor. |

In a DOS-order image the sector begins at `(18 × 16 + 6) × 256 = $12600`.
On the System Master its first four bytes are `20 22 3A AB`. Compare
them with RAM at `$2100` after the return. The caller contains the fixed
address `$03D9` and no reference to `$B7B5`.

### Inspecting the encoded track

After the sector-read caller returns, choose **Disk → DOS sector read
trace**, select **T18 S6 → $2100**, and open **Encoded track**. The upper
dump keeps the bytes DOS returned; **Browse live RAM** opens their
destination. The encoded view inspects the mounted medium without reading
the controller or advancing the CPU.

The address field identifies **physical sector 3**, which DOS maps to
**logical sector 6**. These are two numbers for the same sector. The
inspector decodes its four-and-four pairs and verifies the XOR checksum.
It then decodes the six-and-two data field and checks all 256 bytes against
both the displayed image and the captured read.

| Part | Encoded-track offset | What to look for |
| --- | --- | --- |
| Address field | $04AD | `D5 AA 96`, four pairs for volume 254, track 18, physical sector 3, and checksum $EF, then `DE AA EB`. |
| Data field | $04C1 | `D5 AA AD`, 342 translated values, one checksum byte, then `DE AA EB`. |
| Data checksum | $061A | The final translated XOR value; the inspector verifies it before accepting decoded bytes. |
| Decoded sector | Image $12600 or RAM $2100 | The first four bytes on the System Master are `20 22 3A AB`; all 256 bytes should match the captured read. |

**Whole track** expands the complete stored stream. To browse without
running DOS, choose **Track sectors**, enter a decimal track number from
0 to 34, and select its DOS sector. The encoded offsets always start at
zero for that track; they are neither image offsets nor RAM addresses.

The address and data formats follow the
[16-sector GCR layout](https://ciderpress2.com/formatdoc/Nibble-notes.html).
Our canonical stream has fixed byte gaps and 6,162 bytes per track. It
does not preserve physical sync-bit lengths, flux, or copy protection.
The encoded view is a snapshot of that stream, not a history of controller
reads. After a write, an older read or write row may differ from the current
encoding; the comparison reports that difference. With **Live** off during
Run, already captured tracks remain held. If the disk changes before another
track is captured, the inspector asks you to enable Live rather than mixing
versions. Pause or Step refreshes the view, as with the other inspectors.
Eject, fresh power-on, and checkpoint restore discard the old snapshots.

### Inspecting ProDOS files

The Disk inspector reads the committed disk image without operating the
drive. A DOS-order image can hold either a DOS 3.3 catalogue or a ProDOS
directory. The order describes how the host file stores sectors. ProDOS
numbers **blocks** of 512 bytes, each made of two 256-byte sectors.
On each track, pair the even physical sector IDs first (`0,2` through
`12,14`), then the odd IDs (`1,3` through `13,15`). Translate each ID
separately to find its sector in a DOS-order image.

Open **Disk → File or trace** on a ProDOS disk. The root directory starts
at block 2. Follow its linked blocks or select a file by its full path,
including any subdirectories. **Directory entry** selects the first of
39 bytes describing the file. The storage type determines how to read
the key block.

| Storage | Where to find a file byte |
| --- | --- |
| Seedling | The key block contains the data. |
| Sapling | The key block indexes up to 256 data blocks. Pointer `i` combines byte `i` with the high byte at `i + 256`. Select either byte to follow the pointer. |
| Tree | The master index points to index blocks. Each covers 128 KiB of file offsets, including any holes. |

Enter a hexadecimal **File offset** and press Enter to locate its block,
sector and image byte. In a sapling hole the inspector selects the zero
pointer in the index. The file has no data sector there.
The inspector reports unallocated offsets, a sector's
unused tail beyond EOF and inconsistent allocation counts separately.
In **ProDOS blocks**, the volume bitmap reports one bit per block, high
bit first, with a set bit meaning free. Some captures omit unused or
unvisited sectors, so the bitmap and index blocks may be incomplete.

**Activity** pins the sector map to that track and marks the physical
sector. **Follow head** releases the map. The drive head keeps moving
independently. The read and write links select the latest recognized
transfer of this sector on this mount, preserving the byte offset.
Memory shows the live address. A BIN file's auxiliary type alone cannot
establish that the game used that address.

[Ultima V's save](../../../docs/software/ultima-v-apple2.md#from-zero-page-to-the-exported-image)
uses its own sector driver. The laboratory recognizes its call in
Language Card bank 1, captures successful reads at the branch at `$D3C9`
and checks its request at `$D5EA` against the physical sector on write
commit. This works even when a checkpoint starts partway through a write.
The file view is read-only. It reports both DOS-order and `.po` offsets
on 140 KiB ProDOS disks. Extended files are outside this model. See [Beneath Apple ProDOS, chapter 4](https://mirrors.apple2.org.za/Apple%20II%20Documentation%20Project/Books/Beneath%20Apple%20ProDOS.pdf#page=26)
for the directory layout.

### Following ProDOS calls

[Save the same ANSWER program under ProDOS](../../../docs/software/prodos-apple2.md)
to see the difference between returning from a file call and writing a sector.
The **MLI** panel follows `JSR $BF00` from main RAM, reads the command byte
and little-endian parameter pointer after it, and pairs the call with
the `RTI` back to the caller's original stack depth. **Step over** accounts
for all six bytes. The 6502 runs the interface, file manager and disk driver.

**MLI stops** can pause at entry, return or error. Narrow a stop to a
service and a filename or absolute path. **Stop on this call** copies
the selected service and observed name. The panel follows file references
from OPEN through CLOSE and records the mark for each transfer. Read and
write counts belong to the caller. The Disk panel measures sector commits,
including directory and bitmap updates.

Try [saving a 1,025-byte binary](../../../docs/software/prodos-apple2.md#three-blocks-for-two-digits).
Select a READ or WRITE to follow each part of the transfer from its
caller address to a 512-byte block. For a sapling, **Low** and **High**
locate the two bytes of each block pointer. Reselect WRITE after CLOSE.
**Directory at MLI return** still shows the seedling. **Directory now**
shows a sapling. The links follow the current disk and memory.

Checkpoints keep the last 64 returns, any call in progress and the open
references. Each completed transfer records its actual ranges, split at
block boundaries and the directory's end of file. For each known block
the panel keeps up to eight bytes from the disk and, when that block
occupies the open file's data buffer, the corresponding bytes from RAM.
An allocated block can still contain old bytes. Matching samples alone
cannot tell us whether the drive handled a request.

In [Random access with ProDOS](../../../docs/software/prodos-random-access.md)
the 6502 calls the MLI directly. Watch reference 2 seek across a block
boundary while reference 1 keeps its place. Each open file has its own
mark and buffer. The mark advances by the count actually returned. A
failed seek leaves it unchanged. FLUSH writes buffered changes and keeps
the reference open. CLOSE releases it.

Inspection covers main RAM parameter lists and buffers. It relies on calls
seen since insertion or restored with the checkpoint. Exchanging disks
clears these associations. Private sector drivers need their own evidence
for RAM links. For ProDOS 2.4.3 writes, the inspector checks the slot-6
driver in Language Card bank 1, the block request at `$42–$47` and all
256 source bytes against the committed data. Only then does it link
a main RAM buffer. The lab inspects 32-byte open file records within
the `$D800` page in bank 1. The walkthroughs exercise records 1 and 2 at
`$D800` and `$D820`. It checks the reference, unit, directory slot and
key before following the buffered index. It omits pending pointers if
the allocation is ambiguous. The live mark can advance during WRITE
while the MLI mark still reflects the last completed call.

### Where did a READ get its bytes?

[Read the same byte twice](../../../docs/software/prodos-random-access.md#read-the-same-byte-twice)
to compare a sector delivery, a cache hit and a sparse zero. ProDOS
2.4.3 can bring a block into the open file's buffer during OPEN or
SET_MARK. READ can then copy just the bytes it needs. It can also
send a complete block straight to the caller.

The slot-6 driver calls `$D038` twice. Its successful `RTS` at `$D0F3`
returns to `$D024` for the first sector and `$D02E` for the second.
The lab checks the code in Language Card bank 1, carry, command and
unit at `$42–$43`, buffer at `$44–$45` and block at `$46–$47`. It compares
all 256 bytes at that destination with the corresponding sector before
recording a read. A passing data field on the rotating track alone
cannot establish delivery.

For a buffered copy the lab follows `LDA ($4C),Y` at `$F0DF` and
`STA ($4E),Y` at `$F0E1`. A cache hit needs the right block resident
at entry and an observed copy before another sector replaces it.
**Cache source** links a hit to the OPEN, SET_MARK or READ that filled
the data buffer. The lab checks both sector returns, the open file's
block map and all 512 bytes in RAM. A seek within the block keeps the
original source. A write or a buffer change invalidates it. A seek
into a sparse hole can clear all 512 bytes while the file record still
names the previous block.

The return clock identifies a particular execution of the call, even
when a loop reuses the same address. Select **Replaced by** to follow
the next observed fill or sparse clear. Checkpoints keep the open
file's source and any transfer in progress even when the sector list
starts over. After the source leaves the 64-call history its name and
address remain visible. Other driver versions may leave the source
unidentified.

### Following a name or a block

[Replace RANDOM.DATA](../../../docs/software/prodos-replacement.md) and
watch two things that initially refer to the same data. **Watch filename**
stops when a full path appears or disappears, or its directory key or
length changes. **Watch block** follows one decimal block number on the
named volume. It stops on changes of owner, role, file offset or allocation
state. Select a byte in **Disk** or enter either watch in **MLI stops**.
You can watch a path before it exists.

The lab compares the directory, index pointers and bitmap at the call
and successful return of CREATE, DESTROY, RENAME, WRITE, CLOSE, FLUSH
and SET_EOF. A block marked in use without a published owner appears
as **reserved**. A checkpoint in the middle of a call keeps its entry
snapshot even if the directory and bitmap temporarily disagree. The lab
skips comparisons with ambiguous paths or allocation warnings. To catch
changes before the call returns, watch individual sector writes.

### Stopping at a ProDOS sector write

ProDOS works in 512-byte blocks. The Disk II writes each half separately.
In [Interrupt a deletion](../../../docs/software/prodos-replacement.md#interrupt-a-deletion),
the two halves of an index block hold the low and high bytes of the same
pointers. A pause between them reveals a file that reads successfully
but delivers the wrong last byte.

In **MLI stops**, select **Sector write**. Filter by service, path or
sector contents. **Changed bytes only** skips identical rewrites.
**Stop on this write** in a call's history singles out one visit to a
sector by its position in that call, counting every write from one.
**Export committed sectors** saves the disk up to that point without
ejecting it or advancing the CPU. The image represents complete sectors
and cannot capture a partially written magnetic field.

The ProDOS 2.4.3 driver ends a data field with `LDA $C08E,X` at `$D5DF`
in Language Card bank 1. At `$D5E2` the lab checks the instruction, the
slot 6 request at `$42–$47` and all 256 bytes against the corresponding
half of the buffer in main RAM or bank 1. It uses the layout at call
entry to identify index, bitmap, directory and data blocks even while
the on-disk pointers change. During `WRITE` it also checks the open file
record and buffer for new allocations.

During [file creation](../../../docs/software/prodos-replacement.md#interrupt-file-creation)
there is no open file record yet. For a seedling, the lab checks that
the buffer at `$DC00` contains 512 zeros and that the bitmap at `$DA00`
in bank 1 reserves exactly one more block than it did on disk at entry.
If that block is the one being written, the lab can identify **Data**
before the name appears. Unverified roles appear as **Unclassified**.

Each call retains the last 64 writes with the first eight byte changes
per sector. **Captured sector** shows the full bytes while the write
remains in the drive trace. **Disk now** and the buffer link show current
contents. Restoring a checkpoint preserves the call and its byte changes
and starts a new drive trace.

### Stopping on a file byte

In **Disk**, select a file under **File or trace**. Enter a hexadecimal
**File offset** and press Enter, or select a byte in the sector dump.
On DOS 3.3, the first word at `+$05` in each track/sector list numbers
its first file sector. Each of the 122 pairs from `+$0C` accounts for
256 file positions, even when the pair is empty. In a hole the inspector
selects the empty pair. There is no data byte there to watch. BASIC and
binary headers supply an exact length. For text, the inspector can
follow the allocation through the last stored sector.

Choose a stop on the selected byte.
Or open **File stops** to enter a DOS 3.3 filename or a full ProDOS path
before the disk is mounted or the file exists. Offsets are hexadecimal
and count from the start of the file, including the two-byte BASIC or
four-byte binary header on DOS 3.3. A stop covers a transfer containing that byte. Another transfer of the same value still
counts. A later CPU read from an already loaded buffer does not.

| Stop | Instruction boundary |
| --- | --- |
| ProDOS sector read | The ProDOS 2.4.3 driver has delivered the 256-byte sector containing the file byte. This can happen during OPEN or a seek. |
| Read into RAM / MLI delivery | ProDOS READ has delivered the byte to its caller, including a cache hit or sparse zero. DOS RWTS and Ultima V stop at their own sector returns. |
| [Watch BLOAD](#watch-bload) | DOS 3.3 has stored the selected binary payload byte in main RAM or Language Card RAM during BLOAD or BRUN. |
| Write | The card has accepted the complete encoded data field and committed the sector to the writable copy. |
| Field | The lab has verified the address and data checksum from bytes the CPU consumed. Keep **Record transfers** on. A driver scanning for another sector can pass this test without returning the data to a caller. |

**Execution** identifies the instruction that just ran and the next PC.
Choose **Show instruction** or **Inspect file byte**. For a recognized
buffer, use **Show buffer byte** to compare the capture with live RAM. The disk
image cannot tell us a custom driver's RAM address. Field stops show
the sector, without assuming any buffer.

Stops persist in the browser independently of saved machine states.
Use the checkboxes to disable them or × to remove them. A disk exchange
clears transfer history and resolves names on the new disk. A DOS name
applies to any disk containing that name. A ProDOS path includes the
volume. Ambiguous names cannot trigger a stop. A sparse sapling read
can stop at the MLI return when the directory and live index agree on
a hole and RAM receives zero. **Inspect zero pointer** shows the index
entry. The hole itself has no sector for a write or field stop. A write
beyond the on-disk EOF can match while WRITE, CLOSE or FLUSH commits a known
open file. The inspector requires its I/O buffer, pending length and
block ownership to agree and labels the directory EOF pending.
Restoring a checkpoint clears the read and write lists. It retains the
most recent BLOAD's observed stores and any byte in flight. A field stop needs a
complete address and data field observed since the restore. A read or
write can still stop at the end of a transfer that was in progress.

Try these experiments with one stop enabled at a time.

* **DOS 3.3.** Boot a writable System Master. Enter `NEW` and
  `10 PRINT 6*7`. Arm a write on `ANSWER` offset `06`, then enter
  `SAVE ANSWER`. The fourth sector commit catches the PRINT token
  `$BA` from `$9606` at T12 S5, image `$0C506`. At this point the on-disk
  list still has no data pointer. The file manager's dirty first list
  at `$9700` already names T12 S5 at `+$0C`. The inspector checks it
  against the catalogue and active request and labels the link pending.
  Continue to the prompt, arm a read at the same offset, then enter
  `NEW` and `LOAD ANSWER`. RWTS returns at `$B093`. Continue and enter
  `RUN` to see `42`.
* **ProDOS.** In [the BASIC.SYSTEM tour](../../../docs/software/prodos-apple2.md#interrupt-a-write),
  arm a write on `/PRODOS.2.4.3/ANSWER` offset `04`. CLOSE commits `$BA`
  from `$9604` at T31 S3. After a fresh boot a read stop on the same
  byte follows it to `$0805` at the return to `$BE88`.
* **Mystery House.** Arm a field and a read on `BLOCK1` offset `72`
  before [requesting the picture data](../../../docs/software/mystery-house.md#trace-block1-from-a-cold-boot).
  Save a checkpoint at the field stop. Run to the read, restore and
  repeat. The RTS at `$B7BE` returns `$DC` at `$98C5`. After a restore
  inside the DOS file manager's read, the lab checks the caller,
  active I/O block and all 256 returned bytes against the mounted sector.
* **Ultima V.** Arm a write on `/BRITANNIA/PRTY.DATA` offset `03`.
  Follow [the save walkthrough](../../../docs/software/ultima-v-apple2.md#from-zero-page-to-the-exported-image).
  The stop survives Dwelling and the return to Britannia. From the
  in-flight checkpoint, Run catches `$D8B1` committing `$10` from `$0003`.
  Continue through **Finish the party block** and **Finish the save**
  at `$92E7` before exporting. The game also writes the lists and roster.

### Watch BLOAD

The first four bytes of a DOS binary give its suggested load address and
length, low byte first. The caller can supply a different address with
`,A`. **Watch BLOAD** follows the byte to the instruction that actually
stores it. It also works during the load phase of **BRUN**.

1. In **Disk → File stops**, enter `BLOCK1` and offset `72`. Add both
   **Read into RAM** and **Watch BLOAD**. You can also select the byte
   in the disk inspector. Offset `04` is the first payload byte.
2. Follow [Mystery House's cold boot](../../../docs/software/mystery-house.md#trace-block1-from-a-cold-boot).
   The command `BLOAD BLOCK1,A$7D00` overrides the header's `$4400`.
   **Read** stops when RWTS returns T34 S0. At this point `$DC` is at
   `$98C5` and the four bytes at `$7D6E` are still zero. Save a checkpoint.
3. Run. At `$BEE8`, `LDA ($42),Y` reads `$DC`. At `$BEEA`, `STA ($48),Y`
   writes it. The payload offset is `$72 − $04 = $6E`, so the destination
   is `$7D00 + $6E = $7D6E`. **Watch BLOAD** stops with PC at `$BEEC`.
4. Choose **Inspect file byte**. Follow the LDA and STA links into
   Disassembly and the buffer and destination links into Memory. Restore
   and Run to repeat the store. A later `OPEN DOOR` reads the cached
   drawing commands without loading the file again.

Try these stops one at a time. The offsets include the four-byte header.

| Binary | File offset | Disk | Byte | Buffer read | Store → RAM |
| --- | --- | --- | --- | --- | --- |
| `BLOCK1` | `$72` | T34 S0 | `$DC` | `$BEE8` reads `$98C5` | `$BEEA → $7D6E` |
| `CONR` | `$04` | T19 S12 | `$06` | `$ACA5` reads `$9AAA` | `$AC9B → $0240` |
| `BEACON` | `$012F` | T12 S4 | `$AA` | `$ACAD` reads `$962F` | `$ACA3 → $612B` |

**Ultima IV** loads the bridge battlefield from `CONR` on
[Britannia](../../../docs/software/ultima-iv.md). Its DOS passes the low
byte of the RWTS request address in A, the high byte in Y and calls
`$BA00`. The file manager returns from RWTS at `$B08B`. Its byte-copy
loop runs eight bytes earlier in memory than the System Master's. The
192 map bytes land at `$0240–$02FF`, overriding the header's `$0840`.

**BEACON** uses the [System Master example](#following-a-dos-binary-into-execution).
Try offset `FF` and then `100` to see DOS reuse the same buffer.
On the last byte, compare `BLOAD BEACON` with `BRUN BEACON`. Both store
`$AA` at `$612B`. Only BRUN then jumps through `$AA72` to `$6000`,
where the program reads that byte and draws a star.

The ordinary byte reader saves A twice on the stack while advancing the
file and destination pointers. The lab follows both pushes and pulls.
Mystery House accelerates the 874-byte load. It copies 252 bytes from
the first buffer, directs RWTS to unpack two complete sectors straight
into `$7DFC` and `$7EFC`, then copies the last 110 bytes at `$BF4E`.
For a direct transfer, **Watch BLOAD** catches `STA ($3E),Y` at `$B8D4`
before the sector returns. The destination itself is the RWTS buffer.

The inspector recognizes these DOS routines, main RAM below `$C000` and
the [Language Card behind ROM](#how-hello-loads-integer-basic). For the
card it requires a physical RAM write. A protected write is discarded
even if the bus carries the expected address and value.
It keeps up to 256 consecutive ranges for the latest binary. Links open
live memory, which can change as DOS reuses a buffer. Exchanging or
writing the disk clears these links. Header bytes, padding and unrelated
stores do not trigger this stop.

### Following Disk II activity

The Disk panel's **Disk II activity** view connects the stored track to
actual controller transfers. Its head window follows the selected track
and places an outline around the **next** stream position. Byte phase shows
0–31 elapsed clocks within that position; rotation continues between CPU reads. The 32 bytes
before that position and the 32 starting there wrap around the track end.
Address fields, data, and checksums have distinct colours. This window
inspects stored bytes; a byte being visible does not mean the CPU read it.
After the motor switch goes off, the head window counts down the remaining
clocks until rotation stops. The window also distinguishes read, write and
write-protect sensing. Selecting the absent drive 2 hides the stream.

The sixteen map cells use physical address-field order and also name the
corresponding DOS sector. **A** counts verified address fields: the inspector
must receive their prologue, all four-and-four pairs, checksum, and `DE AA`.
**D** counts data fields whose 342 translated values and checksum were
consumed consecutively and decoded successfully. These checks use captured
transfers; they do not peek at unread bytes. DOS checks only the first two
address-epilogue bytes, and the data count is established at the checksum,
before any data epilogue is read. The stored-track inspector separately
checks the complete canonical field, including `DE AA EB`.

Ultima V stops reading the address after `DE`. The decoder uses the
observed track, sector, checksum and `DE` to identify the following data
field when the drive rotates past `AA`. This can add to **D** without
adding to **A**. A sampled but incorrect `AA`, a missing checksum or
a missing `DE` invalidates the association.

Repeated samples of the same ready byte remain in the history but enter the
field decoder only once. Rotation distance lets the decoder cross unread gap
bytes while retaining a verified address. Missing a field byte abandons that
partial field; moving beyond the sector span or a full revolution discards the
old address. The history never fills gaps by reading the stored track.

Repeat the **Sector-read caller** above, with **Record transfers** checked:

1. At the Applesoft prompt, pause and choose **Clear activity**. Queue the
   Monitor commands, then use the RWTS walkthrough's final checkpoint to
   stop at `$0307` after the read returns.
2. The map on track 18 shows verified address and data activity for
   **P3 → DOS6**. Other cells may also have counts: RWTS reads through the
   stream while searching for its requested sector. A verified data field
   alone does not prove DOS copied that sector to RAM.
3. Expand **Instruction-linked byte history**. The data-check row identifies
   the checksum at track offset `$061A`, its captured value, and the actual
   `LDY $C08C,X` instruction at `$B925`. X selects slot 6, so this reads `$C0EC`.
   Select its PC to browse the responsible code in Disassembly. The row
   keeps the original instruction bytes even if RAM later changes; navigation
   uses current storage and refuses an incompatible memory mapping.
4. Select the **P3 → DOS6** map cell to open the stored sector and encoded
   fields. Then select the completed DOS read below and **Browse live RAM**.
   Its 256 captured bytes at `$2100–$21FF` match the data decoded from the
   observed stream. This joins the controller-level evidence to DOS's return.

The byte history retains 512 transfers, displayed 64 at a time; **Older**,
**Newer**, and **Follow latest** control browsing. Each row names the
instruction, stream offset, value, and direction. **Shift write** records
a byte leaving the write latch, even when an incomplete or invalid field
never commits a sector. The existing sector-write trace records commits.

Record and Live are independent. Closing a view or turning Live off during
Run does not stop collection. Record off stops collection and discards any
partial field; resuming cannot join bytes across that gap. Clear resets the
history and all sector totals. Eject, media replacement, fresh power-on,
checkpoint restoration, and execution-history reset start new activity.
Neither history nor map counters belong to a machine checkpoint. Track
changes, write shifts, missing bytes, and unobserved host transfers interrupt
field recognition. Reading these tools never consumes a controller byte.

### Saving ANSWER across a fresh boot

In the laboratory’s **Disk** panel, choose **Insert writable copy…** and
select `dos33-master.dsk`. Choose **Run** and wait for the Applesoft prompt.
The native acceptance test uses the same media and commands.

```text
NEW
10 PRINT 6*7
SAVE ANSWER
CATALOG
```

Page through the catalogue to `A 002 ANSWER`. The `A` identifies an
Applesoft program. The two sectors belonging to the file are its track/sector
list and its program data. In the exported image from this run, the catalogue
entry on track 17, sector 12 points to track 12, sector 6. That sector lists
track 12, sector 5 as the location of the program. Those three sectors and
the volume allocation map on track 17, sector 0 are the only sectors that
changed (track and sector numbers here are decimal).

Enter `NEW`, then `LOAD ANSWER` and `RUN`. Applesoft prints `42`.
When drive 1 shows **motor switch off**, choose **Export disk image**. The browser
downloads `dos33-master-saved.dsk`, the 143,360-byte result of
`disk.exportImage()`. Select **Fresh boot**, choose **Insert read-only…**, and select that download.
Press **Run** to cold-boot the newly constructed Apple II. After the DOS 3.3
banner and Applesoft prompt appear, repeat `NEW` and `LOAD ANSWER`. `LIST`
shows `10 PRINT 6 * 7`, and `RUN` prints `42` again.

To continue editing, pause with the writable copy mounted and use **Saved
states → Save new state**. Eject the disk or reload the page, then restore
that state. Drive 1 shows the original filename and **writable copy**. Run,
load `ANSWER`, and enter `SAVE RESTORED`. The catalogue now lists both files.

### Following the sector writes

In the **Disk** panel, select **Sector write trace** under **File or trace**.
Each row represents one accepted data field. Selecting it shows the 256 bytes
committed at that moment. The inspector keeps the last 64 writes since the
disk was mounted, including repeated writes to the same sector. **Clear
write trace** starts a new recording. Fresh power-on or restoring a checkpoint
starts a new trace with the mounted medium.

On the verified System Master, `SAVE ANSWER` writes four distinct sectors
in seven operations. All track and sector numbers in this table are decimal.

| Write | Track | DOS sector | What changed |
| ---: | ---: | ---: | --- |
| 1 | 17 | 0 | DOS updates the allocation map and selects track 12. |
| 2 | 17 | 12 | The catalogue now names `ANSWER`, points to its list at T12 S6, and counts one sector. |
| 3 | 12 | 6 | DOS initializes the empty track/sector list. |
| 4 | 12 | 5 | DOS writes the Applesoft program data. |
| 5 | 12 | 6 | The pair at +$0C changes from `00 00` to `0C 05`, linking the program data. |
| 6 | 17 | 0 | DOS records the remaining free sectors on track 12. |
| 7 | 17 | 12 | The catalogue entry’s sector count changes from one to two. |

To follow the finished file, choose **A 002 ANSWER** instead of the trace.
Select its catalogue entry, T/S list, and file sector 0 in turn. At image
offset `$0C500`, the bytes `0C 00` give the 12-byte Applesoft program
length. The following bytes include line number 10 and the tokenized
expression. These views use an immutable image of the committed sectors.
Opening a file or selecting a write never steps the CPU, moves the head,
or consumes the next disk byte. The linked sector layouts are described
in [Beneath Apple DOS, chapter 4][beneath-dos].

### Interrupting SAVE ANSWER

The [disk acceptance test](../../../tests/site/apple2-disk.test.ts) pauses
after 100 bytes have shifted into the fifth write, while Q7 is still high.
The program-data sector is already on disk. The previously committed list
still has `00 00` where its pointer to that data will go.

* **Restore and continue.** The checkpoint includes the partially shifted
  field. DOS finishes writes 5–7, and every byte of the exported disk matches
  the uninterrupted save.
* **Cut power there.** Fresh power-on retains the four completed writes
  and discards the pending field. After a cold boot, `CATALOG` shows
  `A 001 ANSWER`. `NEW` followed by `LOAD ANSWER` returns to the prompt
  without an error. `LIST` shows no lines, and `RUN` prints nothing. The
  data is present at T12 S5, but the file’s list does not point to it.

This result describes this interruption point and the Disk II model’s
whole-sector commit rule. A physical drive interrupted mid-write can also
leave a damaged data field.

## Following LOAD ANSWER

Boot the [completed or interrupted export](#interrupting-save-answer) made
above as a read-only disk. Run `NEW` at the Applesoft prompt. Pause, open
**Walkthrough**, and choose **LOAD ANSWER · completed disk** or **LOAD ANSWER ·
interrupted disk**. In **Disk → DOS sector read trace**, clear any boot reads.
With the CPU paused, type `LOAD ANSWER` and press Return on the Apple II screen.
Choose **Run to checkpoint** for each named stop in turn. For the final stop,
queue `LIST` and press Return while still paused. Then resume and enter `RUN`.

Here is the whole read sequence on these two System Master exports. Sector
numbers are decimal. Addresses and bytes are hexadecimal. Each row is a
successful DOS RWTS read of 256 bytes into main RAM. The file manager resumes
at `$B093` after every read.

| Read | DOS sector | RAM destination | What arrives |
| ---: | --- | --- | --- |
| 1 | T17 S0 | `$B3BB–$B4BA` | Volume table. The first catalogue sector is T17 S15. |
| 2 | T17 S15 | `$B4BB–$B5BA` | First catalogue sector. |
| 3 | T17 S14 | `$B4BB–$B5BA` | Next catalogue sector overwrites the same buffer. |
| 4 | T17 S13 | `$B4BB–$B5BA` | Search continues. |
| 5 | T17 S12 | `$B4BB–$B5BA` | The ANSWER entry starts at offset $DD, now in RAM at $B598. |
| 6 | T12 S6 | `$9700–$97FF` | The first data pointer at $970C is `0C 05` on the completed disk and `00 00` on the interrupted disk. |
| 7 | T12 S5 | `$9600–$96FF` | Completed disk only. The first two bytes, `0C 00`, give the file's 12-byte payload length. |

DOS strips that two-byte length and copies `$9602–$960D` into
`$0801–$080C`, one byte at a time with the store at `$ACA3`.
The first BASIC line starts with its link to `$080A` and the line number
10. The expression is `BA 36 CA 37` (`PRINT`, `6`, `*`, `7`), followed
by a zero terminator. The zero link at `$080A–$080B` ends the program;
the twelfth byte `0A` is beyond that link. During `LIST`, Applesoft reads
the token at `$0805` and prints `10 PRINT 6 * 7`. At the final stop, open
**Applesoft listing** beside **Disassembly**. Select the highlighted `PRINT`
to inspect `$BA` at `$0805`, or select `*` to inspect `$CA` at `$0807`.
Resume to compare the line with the Apple II screen. `RUN` prints `42`.

On the interrupted disk, the data at T12 S5 is identical. DOS finds no
pointer to it, so it never reads that sector or copies its payload.
After `NEW` the zero link at `$0801–$0802` still ends the program. `LIST`
tests its high byte and prints no line. `RUN` returns to the prompt.

### Laboratory stops

The laboratory uses this table to build both tours. Each stop is immediately
*after* the indicated read or write, at the next instruction's PC. **Inspect
RAM** opens the live bytes at the selected address. The Disk panel retains
the last 64 successful reads with the bytes as they were on return, even
when DOS has since reused the buffer. The trace recognizes the loader and
resident copies of RWTS in this System Master for slot 6, drive 1 reads into main RAM. The
slot bootstrap's direct nibble reads are outside that interface.

| Disk | Command | Stop | PC | Last observation | Inspect RAM | What to look for |
| --- | --- | --- | --- | --- | --- | --- |
| Both | LOAD ANSWER | Find ANSWER in the catalogue | $B093 | T17 S12 → $B4BB | $B598 | The first two entry bytes, 0C 06, point to the list at T12 S6. The high-bit filename starts three bytes later. |
| Completed | LOAD ANSWER | Follow the data pointer | $B093 | T12 S6 → $9700 | $970C | The pair 0C 05 names the sector allocated to file position zero. |
| Interrupted | LOAD ANSWER | Find the missing pointer | $B093 | T12 S6 → $9700 | $970C | Both bytes are zero. This is the last disk read of LOAD. |
| Completed | LOAD ANSWER | Read the program sector | $B093 | T12 S5 → $9600 | $9600 | The length is 0C 00. The line link, line number and PRINT token follow it. |
| Completed | LOAD ANSWER | Finish copying to Applesoft | $ACA5 | write $080C | $0801 | Twelve bytes have moved from the file buffer into Applesoft's program area. Compare them with the captured read. |
| Completed | LIST | LIST reads the PRINT token | $D715 | read $0805 = $BA | $0805 | Applesoft has read the PRINT token in line 10. Resume to see LIST expand it. |
| Interrupted | LIST | LIST finds the empty program | $D6DE | read $0802 = $00 | $0801 | The high byte of the first link is zero. Resume to see LIST return to the prompt without a line. |

## Following a DOS binary into execution

`BEACON` is a 300-byte machine-language program. Its first instruction reads
the **last** byte of the file, so the star it draws depends on both data sectors
having made it into RAM. To make the disk, boot a writable copy of the selected
System Master. At the Applesoft prompt, enter these lines one at a time:

```text
NEW
10 FOR I=0 TO 299:POKE 24576+I,I-256*INT(I/256):NEXT
20 FOR I=0 TO 6:READ B:POKE 24576+I,B:NEXT
30 DATA 173,43,97,141,148,7,96
40 POKE 24875,170
RUN
BSAVE BEACON,A$6000,L$012C
```

Line 10 fills the range with each offset's low byte, which makes a skipped
or transposed byte visible in a comparison. Lines 20–30 install three
instructions at `$6000`. Line 40 puts `$AA`, the Apple II text code for
`*`, at `$612B`.

| Address | Bytes | Instruction | Effect |
| --- | --- | --- | --- |
| $6000 | AD 2B 61 | LDA $612B | Read the marker from byte 300. |
| $6003 | 8D 94 07 | STA $0794 | Put the star on text page one, row 8, column 21 (counting from one). |
| $6006 | 60 | RTS | Return to DOS. |

When the motor stops, **Export disk image**, select **Fresh boot**, then
**Insert read-only…** and select the export. Run until DOS reaches the
Applesoft prompt, then pause. Select **BLOAD and BRUN BEACON** in **Walkthrough**.
Clear the **DOS sector read trace** in **Disk** to separate the load from the
boot reads. Queue `BLOAD BEACON` with Return on the screen while paused.

On this export the catalogue entry is `B 003 BEACON`: one T/S list and
two data sectors. Both `BLOAD` and `BRUN` made two passes through T17 S0,
T17 S15, S14, S13, S12, and T12 S6 before reading the data. The trace
keeps each return, even when DOS reuses the same buffer.

| File sector | DOS read on this disk | Bytes in the $9600 buffer | Bytes DOS copies into RAM |
| --- | --- | --- | --- |
| 0 | T12 S5 | `00 60 2C 01` gives address $6000 and length $012C, followed by 252 payload bytes | $9604–$96FF → $6000–$60FB |
| 1 | T12 S4 | The remaining 48 bytes start at offset zero and end with AA at $962F | $9600–$962F → $60FC–$612B |

The [native acceptance test](../../../tests/site/apple2-disk.test.ts) replaces
all 300 destination bytes with their complements before `BLOAD`. It compares
the restored bytes with the original program, checks the adjacent bytes, and
observes each store in order across the sector boundary. `BLOAD` returns to
the prompt without entering the program.

Use **Run to checkpoint** for each stop. At the second stop, queue `BRUN BEACON`
with Return. DOS reads the file again, places `00 60` at `$AA72–$AA73`, and
executes `JMP ($AA72)` at `$A394`. The last stop is **before** the instruction
at `$6000`. Step twice to see the accumulator receive `$AA` and the star
appear on the screen. Resume to return to the Applesoft prompt.

| Disk | Command | Stop | PC | Last observation | Inspect RAM | What to look for |
| --- | --- | --- | --- | --- | --- | --- |
| BEACON | BLOAD BEACON | Finish the first data sector | $ACA5 | write $60FB = $FB | $60FB | DOS has copied 252 bytes from the first sector. The second sector continues at $60FC. |
| BEACON | BLOAD BEACON | Finish loading all 300 bytes | $ACA5 | write $612B = $AA | $612B | The star byte has arrived from the second sector. BLOAD will return without executing the program. |
| BEACON | BRUN BEACON | DOS hands control to BEACON | $6000 | JMP ($AA72) at $A394 | $6000 | The DOS jump has completed. The next instruction is LDA $612B, and the program has yet to draw the star. |

## How DOS starts HELLO

On the DOS 3.3 System Master, the startup filename is part of the DOS
image. At track 1, sector 9, offset `$75` (disk image offset `$01975`),
the bytes `C8 C5 CC CC CF` spell HELLO with the high bit set. Spaces
(`A0`) fill the rest of the 30-byte field. The loader brings this name
into RAM at `$2A75`, and the relocation loop copies it to `$AA75`.

Insert the read-only System Master, choose **Fresh power-on**, and
select **How DOS starts HELLO** in **Walkthrough**. You can also continue
from **The public entry becomes executable** in the RWTS walkthrough.
Use **Run to checkpoint** at each of the three stops, without typing
anything on the Apple II screen.

| Disk | Command | Stop | PC | Last observation | Inspect RAM | What to look for |
| --- | --- | --- | --- | --- | --- | --- |
| HELLO | Boot | DOS chooses RUN and the startup filename | $9E4D | write $AA5F = $06 | $AA75 | The store at $9E4A selected RUN. Inspect the filename already in RAM. The next jump takes DOS to its command dispatcher. |
| HELLO | Boot | DOS finds HELLO in the catalogue | $ABB5 | read $B4C8 = $82 for `HELLO` | $B4C6 | The first entry reads 13 0F 82 followed by the name. Its track/sector list is on track 19, sector 15. The type byte marks a locked Applesoft program. |
| HELLO | Boot | Applesoft reads the first token of line 10 | $00BA | read $0805 = $B2 | $0801 | Read 19 08 (next line at $0819), 0A 00 (line 10), then B2 (REM). A holds B2. The comment text follows the token in RAM. |

During startup DOS writes its internal RUN command number, `06`, to
`$AA5F`. The dispatcher
at `$A180` takes the same path to `$A4D1` as it would for a typed
`RUN HELLO`. The name at `$AA75` tells DOS what to look for. The
catalogue tells it where to find the file.

At the third stop, open **Disk → DOS sector read trace** to follow the
file from its catalogue entry into RAM. Sector numbers here are decimal.

| DOS sector | RAM destination | What to look for |
| --- | --- | --- |
| T17 S15 | `$B4BB` | HELLO is the first catalogue entry, at offset `$0B`. |
| T19 S15 | `$9700` | Five track/sector pairs at `$970C` point to the program sectors. |
| T19 S14 through S10 | `$9600`, reused for each read | In the captured S14 read, `71 04` gives the 1,137-byte file payload length. The line starts at `$9602` and its REM token is at `$9606`. |

DOS skips the two length bytes and copies the program to `$0801`.
At the third stop, Applesoft has put 10 in its current line number at
`$0075–$0076`. Its zero-page instruction at `$00B7` now reads
`LDA $0805`. The byte it fetched came from disk image offset `$13E06`.
Open **Applesoft listing** beside **Disassembly**. Line 10 shows the
highlighted `REM`. Select it to open `$0805` in **Memory**.
`REM` tells Applesoft to skip the comment `-- DOS 3.3 HELLO` and
continue at line 20. To follow the program past its opening comments,
switch to [HELLO, INT and FP](#how-hello-loads-integer-basic) and run
to **HELLO requests Integer BASIC**.

## How HELLO loads Integer BASIC

On the DOS 3.3 System Master, the `HELLO` startup program prints
`(LOADING INTEGER INTO LANGUAGE CARD)` and sends DOS the command
`BLOAD INTBASIC,A$D000`. To follow it, insert the System Master read-only
in the laboratory. Leave the CPU paused at fresh power-on, select
**HELLO, INT and FP** in **Walkthrough**, and choose **Run to checkpoint**.
The first five stops follow the boot without keyboard input.

At the first stop DOS has reached its binary-load handler. The buffer at
`$0200` holds Ctrl-D, the command, and Return, all with the high bit set.
In **Disk**, select **B 050 INTBASIC** (locked) and **File sector 0**.
The first four bytes at T15 S14 are `00 10 00 30`: a load address of
`$1000` and a length of `$3000` (12,288 bytes). The address in HELLO's
command overrides the one in the file. The 50 sectors comprise a
track/sector list and 49 data sectors.

At the second stop, the store at `$ACA3` has copied the first payload byte
to `$D000`. HELLO's setup code read `$C081` twice to select bank 2 and
enable RAM writes with ROM still supplying reads. The walkthrough shows
the physical byte in bank 2 alongside the ROM byte. Browsing the ordinary
Memory panel at this stop shows `6F` from ROM.

| Payload offsets | CPU addresses DOS writes | Physical destination |
| --- | --- | --- |
| $0000–$0FFF | $D000–$DFFF | Language Card bank 2, starting with `A9 20` |
| $1000–$2FFF | $E000–$FFFF | Shared upper RAM, starting with `20 00 F0` |

### Following the bank boundary

The boundary falls **inside one sector**. The four-byte header pushes the
last byte of bank 2 and the first byte of upper RAM to positions 3 and 4
of file sector 16. The buffer stays at `$9600`. For both bytes, DOS reads
with `LDA ($42),Y` at `$ACAD` and stores with `STA ($42),Y` at `$ACA3`
after changing the pointer.

| INTBASIC file offset | Sector | Buffer | Physical store | ROM at the same address |
| --- | --- | --- | --- | --- |
| `$0004` | T15 S14 | `$9604` | Bank 2 `$D000 = $A9` | `$6F` |
| `$1003` | T6 S11 | `$9603` | Bank 2 `$DFFF = $E0` | `$E0` |
| `$1004` | T6 S11 | `$9604` | Upper RAM `$E000 = $20` | `$4C` |
| `$3003` | T8 S11 | `$9603` | Upper RAM `$FFFF = $FA` | `$FF` |

1. Run to **Last byte in bank 2**. Choose **Inspect loaded file byte**.
   The Disk inspector shows 4,096 bytes traced. The two values at `$DFFF`
   happen to agree. The write to bank 2 is what identifies the destination.
2. Save a checkpoint here. In Disk select file offset `1004` and choose
   **Watch BLOAD**. Run. After 70 instructions the next store takes the
   count to 4,097. **Inspect file byte** shows `$20` in upper RAM.
   **Show mapped byte** shows the `$4C` still visible to the CPU.
3. Restore the checkpoint and run again. The watch stays armed and the
   saved buffer supplies the same byte without another sector read.
   Continue to **Last byte in upper RAM**. All 12,288 bytes have now
   been traced, 4,096 in bank 2 and 8,192 in upper RAM.

### Choosing the interpreter

Resume with **Run**. When the Applesoft `]` prompt appears, DOS has
finished the load and the card is write-protected. Pause and queue
`INT` with Return. Follow the next two stops without typing again.

DOS identifies the interpreter by its first opcode. It puts the desired
opcode in A and executes `CMP $E000` at `$A5B2`. For `INT` it wants
`$20` but finds `$4C` in ROM. At `$A5B7`, `STA $C080` selects RAM for
reads. The address of the switch selects the mapping. The value in A
is still available for the next comparison at `$A5BA`. This time it
matches. DOS jumps through the word at `$9D5C`. At `$E000` the 6502
is about to fetch `20 00 F0` (`JSR $F000`) from upper RAM. Resume,
wait for Integer BASIC's `>` prompt, and enter `PRINT 6*7` to print `42`.

Pause and queue `FP` with Return for the last three stops. DOS wants
`$4C` now. It tries `$C080` again, finds the same `$20` in RAM, then
selects ROM with `STA $C081` at `$A5BF`. At `$A5C2` the comparison
succeeds. The same jump at `$9DE7` reaches the same address, `$E000`,
where the first three ROM bytes are `4C 28 F1` (`JMP $F128`). Resume
and enter `PRINT 3/2` at the Applesoft `]` prompt. It prints `1.5`.
Switching back to ROM leaves the loaded RAM bytes intact.
At both interpreter stops, **Inspect loaded file byte** leads back to
`INTBASIC` offset `$1004`. Compare the physical byte with **Inspect mapped
memory** to see which instruction the processor will fetch.

| Disk | Command | Stop | PC | Last observation | Inspect RAM | What to look for |
| --- | --- | --- | --- | --- | --- | --- |
| System Master | Boot | HELLO requests Integer BASIC | $A35D | DOS command `BLOAD INTBASIC,A$D000` | $0200 | Ctrl-D starts the DOS command. Compare its destination with the address in the disk header. |
| System Master | Boot | First byte lands in bank 2 | $ACA5 | write bank 2 $D000 = $A9 | $D000 | The physical store put A9 in bank 2 while reads at D000 still return 6F from ROM. |
| System Master | Boot | Last byte in bank 2 | $ACA5 | write bank 2 $DFFF = $E0 | $DFFF | Save a checkpoint. File offset $1003 and ROM both hold E0. The next byte goes to shared upper RAM. |
| System Master | Boot | First byte in upper RAM | $ACA5 | write upper RAM $E000 = $20 | $E000 | DOS copied file offset $1004 from the same sector. Compare 20 in RAM with 4C in ROM. |
| System Master | Boot | Last byte in upper RAM | $ACA5 | write upper RAM $FFFF = $FA | $FFFF | File offset $3003 completes the 12,288-byte load. ROM still supplies reads. |
| System Master | INT | Select RAM for Integer BASIC | $A5BA | write $C080 = $20 | $E000 | STA at $A5B7 selected RAM. The next CMP will find the opcode in A, $20. |
| System Master | INT | Enter Integer BASIC in upper RAM | $E000 in LC upper | JMP ($9D5C) at $9DE7 | $E000 | The loaded bytes 20 00 F0 are now visible. Step to execute JSR $F000. |
| System Master | FP | Try RAM for Applesoft | $A5BA | write $C080 = $4C | $E000 | The same STA leaves RAM selected. The next CMP will compare $4C in A with $20 in RAM. |
| System Master | FP | Select ROM for Applesoft | $A5C2 | write $C081 = $4C | $E000 | STA at $A5BF selected ROM. The next CMP will find $4C. Upper RAM still holds $20. |
| System Master | FP | Return to Applesoft ROM | $E000 in ROM | JMP ($9D5C) at $9DE7 | $E000 | At the same address the processor now sees 4C 28 F1. Step to execute JMP $F128. |

The [disk acceptance test](../../../tests/site/apple2-disk.test.ts) follows the
catalogue pointer and the 49 sector pointers in the System Master
image, removes the four-byte header, and compares every payload byte with
its physical bank. It checks the first instruction fetch and the prompt in
each interpreter. The [Language Card chapter](../../components/devices/specifications/apple2-language-card.md)
describes the independent read and write controls.

## Running COLOR DEMO from disk

Boot the DOS 3.3 System Master read-only. At the first Applesoft `]` prompt,
pause with `DOS VERSION` still in the top-left corner. Choose **RUN COLOR DEMO**
in **Walkthrough**, type `RUN COLOR DEMO` on the Apple II screen, and press
Return. Use **Run to checkpoint** for the first stop, then **Next** and
**Run to checkpoint** for each of the other two. This is the Integer BASIC
program `COLOR DEMO`. The disk also carries an Applesoft program named
`COLOR DEMOSOFT`.

| Disk | Command | Stop | PC | Last observation | Inspect RAM | What to look for |
| --- | --- | --- | --- | --- | --- | --- |
| COLOR DEMO | RUN COLOR DEMO | DOS recognizes COLOR DEMO | $ABB5 | read $B50E = $81 for `COLOR DEMO` | $B50C | DOS has matched the filename. The entry starts with 1C 0F (track 28, sector 15), then 81 (locked Integer BASIC), then the name. |
| COLOR DEMO | RUN COLOR DEMO | Integer BASIC reads line 30's DIM token | $E686 in LC upper | read $8E82 = $4E | $8E7F | The first line begins 47 1E 00 4E. Its length is 71 bytes, its number is 30, and the interpreter has just read DIM. |
| COLOR DEMO | RUN COLOR DEMO | HOME erases the D in DOS VERSION | $FCA2 in LC upper | page 1 text (0,0) $C4 → $A0 | $0400 | Look at the top-left cell. D has become a space. OS VERSION is still visible to its right. |

In **Disk**, select **\*I 009 COLOR DEMO**. Its catalogue entry is at offset
`$51` in T17 S14. DOS reads that sector into `$B4BB`, placing the entry at
`$B50C`. It opens the file, switches from Applesoft to the Integer BASIC that
[HELLO loaded](#how-hello-loads-integer-basic), then looks up the file again.
The brief `>` on screen comes from starting the interpreter.

T28 S15 lists eight data sectors on the same track, S14 down to S7. In
**File sector 0**, the first two bytes, `81 07`, give the length of the
tokenized program. DOS copies the following 1,921 bytes into main RAM at
`$8E7F–$95FF`. At the second stop the 6502 is running the interpreter
in upper RAM. Its `LDA ($E0),Y` at `$E684` reads the token at `$8E82` for
the first statement, `DIM A$(40)`. The 6502 executes the interpreter's
instructions while Integer BASIC reads the program as data.

Line 30 also sets `C=-936`, the signed address of the Monitor's HOME routine
(`$FC58`). Line 200 starts with `TEXT : CALL C`. The display is already in
text mode. HOME's store at `$FCA0` changes the first character on page one,
which is the program's first visible effect. Resume with **Run** to see
`APPLE DEMONSTRATION PROGRAMS` and the prompt `WHICH WOULD YOU LIKE?`.
Choose `5` to exit, then try `LIST 30` and `LIST 200` at the `>` prompt
to read the two lines you followed.

### Kaleidoscope draws its first pair

At `WHICH WOULD YOU LIKE?`, pause, turn Screen **Inspect** off for typing,
and enter `3` with Return. Continue the **RUN COLOR DEMO** walkthrough.
The menu dispatches with `GOTO 400+N*100`, so choice 3 starts at line 700.

| Disk | Command | Stop | PC | Last observation | Inspect RAM | What to look for |
| --- | --- | --- | --- | --- | --- | --- |
| COLOR DEMO | 3 | Enter Kaleidoscope on line 700 | $E686 in LC upper | read $92C4 = $4C | $92C1 | Integer BASIC has fetched GR. The menu is still visible. Continuing switches the display to mixed low-resolution graphics and clears the drawing area. |
| COLOR DEMO | 3 | PLOT draws the first coloured point | $F818 in LC upper | page 1 lores (1,3) $0 → $1 | $0481 | Line 760's PLOT I,K changes bits 7–4 of $0481. The point at (1,3) is magenta and its neighbour at (1,2) is still black. |
| COLOR DEMO | 3 | PLOT draws the mirror across the diagonal | $F818 in LC upper | page 1 lores (3,1) $0 → $1 | $0403 | The next statement on line 760 is PLOT K,I. It swaps the coordinates, colouring (3,1) while (1,3) stays visible. |

Line 700 starts the loops with `W=3` and `I=1`, and sets `K=I+J`. Line 750
chooses the colour with `COLOR=J*3/(I+3)+I*W/12`. Integer division gives
zero on the first two passes (`J=0` and `J=1`). Each pass plots eight points
in black on a black background. At `J=2`, the colour is 1 and `K=3`.
The first two statements on line 760 draw `(1,3)` and `(3,1)`.

At either pixel stop, choose **Inspect pixel** in the walkthrough, or turn
on **Inspect** beside the screen and click the coloured square.
Coordinates count from zero at the top left. Two vertically adjacent squares
share a byte. The even row uses bits 3–0 and the odd row uses bits 7–4.
Both points in this pair are on odd rows, so the store changes `$00` to
`$10`. Use the arrow keys to inspect the other half of the byte.

To find the first point from a saved screen, run from **Enter Kaleidoscope
on line 700** to address `$EE4B`, the Integer BASIC handler's call to PLOT.
Save a state here, then run to **PLOT draws the first coloured point**.
In **Saved states**, choose **Compare**. The 28 highlighted raster dots
form one low-resolution pixel, seven dots wide and four high. Choose
**Inspect pixel (1,3)**, restore the state, and choose **Run until this
pixel changes**. The black plots run through. The debugger pauses at
`$F818`, just after `STA ($26),Y` at `$F816` turns the high nibble of
`$0481` from 0 to 1. Press Up with the screen focused to inspect
`(1,2)`. It uses the low nibble of the same byte and is still black.

**Last colour change** links to the 6502 store that changed the selected
four bits. At both stops it is `STA ($26),Y` at `$F816`. The **PLOT**
token link distinguishes the BASIC statements behind that same instruction.
Integer BASIC fetched the first token at `$9319` and the second at `$931E`.
Its handler at `$EE4B` jumped to the Monitor's plotting routine at `$F800`
in each case. The inspector retains these observed origins even as later
instructions update other points. Press **Escape** to return to typing. Run
to watch the pattern grow, then press Return to go back to the menu.

## Disk II controller and media profile

The machine fence above owns slot placement. A focused
[TypeScript controller](../../components/devices/apple2-disk-ii.ts) owns the
switch effects; [DOS-order media](../../components/devices/dos33-disk.ts) owns
sector encoding. These remain ordinary device implementations while we gather
more peripheral examples. The machine description does not require a new
general language for rotating media.

Each access first selects its switch, whether the CPU reads or writes:

| Slot-6 address | Effect |
| --- | --- |
| C0E0–C0E7 | Four pairs: phase 0 off/on, phase 1 off/on, phase 2 off/on, phase 3 off/on. |
| C0E8 / C0E9 | Request delayed motor stop / turn on and cancel any pending stop. |
| C0EA / C0EB | Select drive 1 / drive 2. Only drive 1 exists in this profile. |
| C0EC / C0ED | Q6 low / high. |
| C0EE / C0EF | Q7 low / high. |

Q7 selects read or write operation; Q6 selects shifting or loading/sensing:

| Q7 | Q6 | Modeled result |
| ---: | ---: | --- |
| 0 | 0 | Even-address reads sample the clocked latch. Bit 7 marks a complete byte during its ready window; C0EC reads also enter the byte-access history. |
| 0 | 1 | An even-address read returns 00 for writable media in drive 1, otherwise 80. |
| 1 | 0 | Lowering Q6 shifts one latch byte on writable drive 1 with its motor on. |
| 1 | 1 | A CPU write loads the latch for the next shift. |

Odd addresses do not drive the data bus; this model returns 00. In particular,
DOS senses protection by reading C0ED and then C0EE: the first access selects
Q6 high, and the second supplies bit 7. Reporting protection only on C0ED would
miss DOS's actual test. This follows Sather's controller explanation and RWTS
listing in [Understanding the Apple II][disk-hardware], rather than the
reference emulator's writable indication.

The controller stores the selected drive (initially 1), motor/Q6/Q7 booleans
(all initially false), phase (0), half-track position (0), byte-stream position
(0), byte phase in CPU clocks (0–31, initially 0), remaining motor-off delay
(initially zero), and data latch (00). Bootstrap and media start absent. CPU reset preserves
all of these. Snapshot restoration validates the fields, owns the bootstrap
and disk data, and resumes at the same byte without executing a guest access.
It preserves write permission, bytes already shifted during an open write, and
the track position at its first shift. Restoring at a fractional byte boundary
therefore resumes both the rotation and the pending field.
`inspect()` reveals control state without copying the medium or advancing it.
`inspectMedium().inspectTrack(track)` returns an immutable copy of the stored
encoded bytes. Subsequent writes leave that copy unchanged; inspecting it
does not touch the motor, head, latch, stream position, or pending write.
`observeTransfers()` reports an immutable event for a C0EC read of a ready byte
or a write shift: direction, half-track and track, encoded position, track length,
and value. Read events also report the rotation distance since the previous
ready-byte read, capped at a full track. This observation metadata is not hardware
state; a new or restored controller starts a new history. A read identifies the byte that most recently passed the head; a
write identifies the position at that shift. Rotation itself emits no transfer,
so a CPU instruction that merely takes time is never credited with reading a
sector. Repeated reads within one ready window can report the same position;
missed bytes leave gaps. It emits nothing for not-ready or inactive reads, absent
drive/media, latch loads, or switches that do not shift a byte. Write shifts
are reported independently of whether their field will commit. Host observers
are not serialized or restored with the machine and must not access the guest
bus or throw. The laboratory attaches CPU instruction attribution outside the
device, keeping hardware and debugger responsibilities separate.
Insertion and eject reset the byte position, phase, and latch, preserving head and controls.

The selected image has 35 tracks of sixteen 256-byte sectors in DOS file order.
The encoder builds address fields containing volume 254, track, physical sector,
and XOR checksum using four-and-four encoding. Physical sectors 0–15 draw from
file sectors 0, 7, 14, 6, 13, 5, 12, 4, 11, 3, 10, 2, 9, 1, 8, 15. Each data
field separates the high six bits of every byte from its reversed low-bit pair.
Three groups of low pairs pack into 86 auxiliary values; those precede the 256
high-bit values. An XOR chain and the 64-entry disk-byte translation table
produce 343 encoded bytes, including the checksum. Address and data prologues,
epilogues, and fixed FF gaps make a circular 6,162-byte track stream.

### Writing a DOS sector

DOS's Read/Write Track/Sector routine (RWTS) first reads the address field
to find its sector. On the selected System Master it reads through DE AA of
the address epilogue, senses write protection, then raises Q7. It loads a
byte with Q6 high and lowers Q6 to shift it. Sync bytes precede the data
prologue D5 AA AD. Lowering Q7 ends the write.

The controller captures the first write-shift position on the track to identify
which existing sector follows that address field. That anchor is independent of
the continuing rotation and the number of bytes subsequently loaded. The media model decodes the
342 values, checks the chained checksum and the DE AA EB epilogue, and
replaces the sector in the DOS-order image. The next read sees its newly
encoded track. An incomplete or malformed field leaves the previous sector
intact. This is the unit of write supported by a sector image.

The [native check](../../../tests/site/apple2-disk.test.ts) uses the
[DOS Manual’s RWTS interface][dos-manual]. A 6502 caller enters DOS at
03D9 with an I/O block for slot 6, drive 1, track 18, logical sector 6
(decimal). DOS finds physical address field 3 and writes 256 bytes from
2000. A second call reads them into 2100. Both return with carry clear.
In the exported 143,360-byte image the payload occupies **12600–126FF**
(hexadecimal), because `(18 × 16 + 6) × 256 = 12600h`. Every other byte
matches the System Master. Remounting the export as a protected disk and
reading the sector into 2200 recovers the same payload.

### Timing and format limits

This is a **clock-driven canonical-byte model**. While the disk turns, drive 1
is selected, and media is present, one encoded byte passes the head every **32
CPU clocks**, even when the CPU is executing unrelated instructions. Position
wraps at the end of the track. Polling cannot speed up rotation. Read mode makes
the latest byte available with bit 7 set for the first **8 clocks** after its
arrival, then returns 00 while the next byte is incomplete. Reads do not clear
or prolong that window. Unread bytes are overwritten; there is no queued backlog.
Write-protect sensing and writing continue rotation but do not fill the read latch.

Sather's [controller description, chapter 9][disk-hardware] explains the four-CPU-
clock write bit, 32-clock byte, and sequencer holding a completed byte while the
next byte begins. This profile uses a fixed eight-clock ready window in place of
the actual data-dependent sequencer. It omits partial shift-register values,
self-sync extra zero bits, oscillator jitter, and media speed variations. At this
machine's declared 1.023 MHz, the canonical 6,162-byte track wraps after 197,184
CPU clocks (about 193 ms); this is not a claim of an exact 300 rpm physical track.

The machine advances the device **after** executing each instruction or interrupt.
All bus transfers within that instruction see the preceding boundary, and its
final switch settings apply to the elapsed interval. This approximation can
place a switch transition several clocks early. Pausing, inspecting, and CPU reset
add no time; snapshots retain the remaining byte phase. Tests compare different
polling and batch patterns at equal elapsed clocks, then replay a checkpoint.

Why can DOS still read a byte after selecting motor off? The controller's
[556 timer](https://quartdepomme.fr/quartdepomme/Hardware_maintenance/Pages/5_1_4_Drives_for_Apple_II_files/Disk%20Drive%20II%20Maintenance.pdf#page=45)
keeps the motor running for about two thirds of a second. DOS samples the latch
to decide whether it needs to wait for spin-up on the next request. You can
see the effect during Elite's many short reads.

Here the motor switch goes low at $C0E8. Rotation and reading continue for
682,000 CPU clocks at 1.023 MHz. Another off access leaves the deadline alone.
$C0E9 cancels it. Checkpoints preserve the remaining clocks, including while
the drive is empty. The motor switch still gates stepping and writing, and
switching off discards a partial write. We omit mechanical acceleration and
coasting. At expiry the latch clears and the disk stops at its current phase.

An empty drive 1 or a stopped controller returns 00. With the motor enabled,
the disconnected drive 2 reads as a steady FF at $C0EC. This is a byte-level
approximation. A drive probe can distinguish that constant from the changing
values of a rotating disk in drive 1. Sampling the unused connector never
produces a transfer or moves drive 1's head. Selecting a drive clears the latch and
preserves rotation phase. Fresh power-on and media replacement start at
zero position and phase.

Writing remains the documented sector-image transaction above: Q6 transitions
collect complete bytes, with no bit-shift, underrun, erase, or splice simulation.
A valid field commits to its captured sector even though rotation continues.
This change verifies DOS SAVE/export/restore as well as boot and reads; it does
not establish compatibility with formatting or timing-sensitive write tricks.

Head movement follows the reference's simplified phase sequence: energizing
an adjacent phase moves one half track; the phase-difference table resolves
opposite phases. Phase-off accesses do not move the head. The range is clamped
to tracks 0–34; odd half tracks read the lower whole track. This is not a model
of simultaneous phase currents, head settling, physical rotational variation, bit timing,
the sequencer, or flux transitions. Formatting tracks, custom formats, copy
protection, other disk sizes, and drive 2 are outside this profile.

## Headless acceptance

[Synthetic tests](../../../tests/machines/6502/apple2.test.ts) exercise the
generated map using independently supplied ROM code: real reset-vector reads,
keyboard polling and acknowledgement through CPU instructions, recorded bus
accesses, ROM immutability, reset preservation, and snapshot continuation.
The [Language Card checks](../../../tests/machines/6502/apple2-language-card.test.ts)
exercise bank isolation, shared upper RAM, protection, writes behind ROM,
restoration between enable reads, and RAM-selected reset vectors. A short
6502 program probes and copies banks while executing from main RAM.
The synthetic definition uses its own declared digest; it cannot impersonate
this firmware binding.

The [external-ROM test](../../../tests/machines/6502/apple2-rom.test.ts) boots
the selected firmware without the reference emulator's devices or routine traps.
It checks the APPLE ][ banner and Applesoft prompt, enters a stored two-line
program out of order, checks ordered LIST output, and executes RUN to print 5.
It also checks a line-editing backspace, Control-C from a loop, and independent
continuation from a hardware snapshot. A CPU copy loop then reads all 12 KiB
of firmware into RAM behind ROM, selects the protected RAM copy, and returns
to Applesoft there. `PRINT 6*7` must still print 42; a subsequent reset must
fetch the copied reset vector. This exercises real code in banked RAM, beyond
latch inspection. Characters pass through the generated
keyboard; output is decoded from RAM, not intercepted at a ROM routine.

```sh
APPLE2_ROM=/path/to/apple2p.rom node --test dist/tests/machines/6502/apple2-rom.test.js
```

Set the same variable for `npm test` to include the real-ROM acceptance run.
Without it, that test is explicitly skipped; synthetic machine, device, and
media-verification checks still run. No test downloads firmware.

The [disk acceptance test](../../../tests/site/apple2-disk.test.ts) uses the
same host media verification and keyboard queue as the browser. It cold-boots
DOS, restores and compares instruction records while the bootstrap is reading,
finishes CATALOG pagination, clears BASIC before LOAD/LIST HELLO, and runs the
arithmetic program under DOS. SAVE must report protection on the original
disk. On a writable copy, the test checks the ANSWER catalogue entry and
boots another Apple II from the export to load and run it. Reset, eject, and
fresh power-on check media retention separately.

```sh
APPLE2_ROM=/path/to/apple2p.rom APPLE2_DISK=/path/to/dos33-master.dsk npm test
```

This test requires the 20 KiB ROM container and is explicitly skipped when either
variable is absent. The [encoding vectors](../../../tests/components/devices/dos33-disk.test.ts)
independently specify sector order, address fields, low-pair packing, shortened
auxiliary groups, and checksums. [Controller checks](../../../tests/components/devices/apple2-disk-ii.test.ts)
cover switch direction, circular reads, head bounds, sense/write modes, missing
media/drive, snapshot continuation, and invalid input without depending on firmware.

For these checks, text rows use the independently transcribed page-one base
addresses 0400, 0480, …, 0780; 0428, 04A8, …, 07A8; then 0450, 04D0, …, 07D0.
Each row contains forty characters. Low six bits select the original uppercase
character set; inverse/flashing attributes are retained in RAM but not rendered
by this test. The independent [video tests](../../../tests/components/devices/apple2-video.test.ts)
check both pages and all attributes. The [browser-session tests](../../../tests/site/apple2.test.ts)
use the production file verifier, keyboard queue, scheduler, and frame decoder
with the real ROM, including paste, editing, stored programs, pause/resume, and
Control-C. Manual browser checks also cover file selection, keyboard focus,
reset/power-on, failed replacement, page hiding, and wide/narrow layouts.

[manual]: https://www.applelogic.org/files/AIIREF.pdf
[reference]: https://github.com/jtauber/dromaios-apple2/tree/569baf98006f61e80ed93c36aa4f8d9ae23011d3
[disk-hardware]: https://archive.org/details/understanding_the_apple_ii
[dos-manual]: https://www.applelogic.org/files/AIIDOS.pdf
[beneath-dos]: https://archive.org/details/Beneath_Apple_DOS_alt/
