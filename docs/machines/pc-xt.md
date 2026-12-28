# IBM PC/XT target

The IBM PC/XT uses Dromaios's generated
[8088](../../src/components/cpus/specifications/8088.md). **dromaios-pc**
is the primary implementation reference. IBM's hardware documentation
is the authority for the board and its adapters.

The first native
[keyboard-interrupt example](../../src/machines/8088/xt-keyboard.md) connects
the generated 8088, PIC, PPI, and keyboard receiver. The
[timer example](../../src/machines/8088/xt-timer.md) adds the 8253, saved
oscillator phase, and native IRQ0 handling. The [refresh example](../../src/machines/8088/xt-refresh.md)
adds the 8237A register file, timer-to-DMA request latch, and four-clock refresh
grants. Instruction-driven time passes isolated original BIOS counter, DMA
register/refresh, and interrupt timing checks. The executable
[PC/XT machine chapter](../../src/machines/8088/pc-xt.md) now owns the firmware
map, board check/NMI controls, and native startup into ROM BASIC or MS-DOS.
The original BIOS tests base RAM, discovers 640 KiB, installs
its vectors, receives the keyboard self-test response through IRQ1, and passes
CGA initialization, video-memory and retrace checks. CGA text rendering uses
the selected original character ROM. The original BIOS's text, cursor,
page-selection, and scrolling services have timed acceptance tests, including
restoration during a scroll. The adapter passes the original diskette POST and
empty-drive timeout. Original INT 13h [reads sectors](../../src/machines/8088/pc-xt.md#reading-a-diskette-through-int-13h)
and [writes them to writable images](../../src/machines/8088/pc-xt.md#writing-a-diskette-through-int-13h)
through DMA channel 2 and IRQ6. Timed keyboard self-test delivery
also passes the second keyboard reset. Original firmware completes POST,
falls back from an empty drive, and runs [repeatable ROM BASIC sessions](../../src/machines/8088/pc-xt.md#rom-basic-sessions)
with stored programs and native keyboard input. The
[laboratory](../../src/machines/8088/pc-xt.md#using-the-laboratory) runs
that session in the browser or boots from a local 360 KiB disk in drive A. The
[native cold-boot test](../../src/machines/8088/pc-xt.md#cold-booting-ms-dos-330)
reaches the DOS prompt and runs `VER` and `DIR`. DOS also loads
[Ultima V from a 360 KiB disk](pc-xt-ultima-v.md#native-launch).
The browser laboratory displays the game's four-colour CGA title menu. The
native XT can also [resume the party and walk in Britannia](pc-xt-ultima-v.md#journey-onward).
The [EGA configuration](../../src/machines/8088/pc-xt-ega.md) cold-boots DOS and draws the [sixteen-colour title menu](pc-xt-ultima-v.md#native-ega-title-menu).
The [fixed disk configuration](../../src/machines/8088/pc-xt-fixed.md) runs
IBM's adapter ROM and boots MS-DOS 3.30 from C with the floppy drive empty
on both CGA and [EGA](../../src/machines/8088/pc-xt-ega-fixed.md).

## Selected first configuration

Target an **IBM 5160 PC/XT**, with the original **11/08/82 BIOS**, IBM ROM BASIC
**C1.10**, an 8088 at the nominal **4.77 MHz** clock, **640 KiB RAM** (256 KiB on
the system board and 384 KiB expansion), an **83-key XT keyboard**, and **CGA**.
Select 80-column colour display and one floppy drive in the
equipment switches. The disk milestone uses a **360 KiB drive**, with 40
cylinders, two heads, nine 512-byte sectors per track, and the XT diskette adapter.

CGA supports 40/80-column text and BIOS graphics modes `04h` and `05h`. The alternative
is IBM’s 256 KiB EGA and Enhanced Color Display. Either can be paired with
a 10 MB fixed disk. All four configurations include an 8250 at COM1 with
a two-button Microsoft mouse. They omit the 8087, AT keyboard controller
and later x86 extensions.

IBM's [April 1983 Technical Reference][ibm] describes the system board, port map,
keyboard, CGA, diskette adapter, and BIOS listing. Its printed pages 1-3 through
1-10 establish the board and device connections; Appendix A contains the BIOS.
The 8088 clock is derived from the 14.31818 MHz oscillator divided by three,
and the PIT input from the same oscillator divided by twelve. The timed CPU subset
reports nominal instruction clocks; prefetch and bus-cycle timing remain outside
that model.

## Pinned reference audit

Audit the committed source at
[`a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54`][ref-commit], also the GitHub default
branch when checked on 2026-10-30. The repository is private; its source links
require access. The local checkout additionally contains uncommitted AT/286,
serial-mouse, and other changes. Those were inventoried separately and were not
used for these checks. The committed AT page still loads XT components; it is
not evidence of working 286 support.

| Area | Reference behavior | Treatment in Dromaios |
| --- | --- | --- |
| CPU | A handwritten 8088 core with interrupt hooks and some later x86 instructions/prefix aliases. | Keep the native original-8088 model and its independently checked instruction contracts. Do not import later instructions to satisfy a software title. |
| Firmware and boot | JavaScript initializes the interrupt vector table and BIOS data area. Boot copies a sector to `0000:7C00` and sets registers directly; BIOS interrupts are serviced by host code. | Start at the hardware reset vector and execute the selected ROM. Firmware must initialize its own RAM and reach the bootstrap without host service traps. |
| Memory | 640 KiB RAM, EGA memory at `A0000`, 32 KiB text backing at `B8000`, and a simplified ROM region. Expansion ROM space is not implemented. | Declare the selected physical map, ROM mirrors, CGA's 16 KiB storage and aliases, and unmapped-read policy. Add option ROMs only with a selected controller. |
| Keyboard and PPI | A scan-code latch at port `60` and partial port `61`; a generated IRQ handler sends bytes to a host translator through invented port `E0`. | Model XT keyboard signalling and the 8255 ports/switches. The original IRQ1 ROM routine performs scan-code translation. Do not substitute an AT 8042. |
| PIC | Fixed-priority requests, masks, in-service state, and EOI, but initialization assumes a cascaded controller. | Implement the XT's single 8259A initialization and acknowledge/EOI behavior, including masked pending requests. |
| PIT and time | Browser time advances channel 0; other channels are incomplete. Running and manual stepping use different interrupt paths. | Use one machine execution path and an explicit, saved emulated-time contract. Model the channels needed by POST, refresh, IRQ0, and speaker control. |
| Video | EGA planes/latches and several display modes; text uses a host monospace font. Status port `3DA` is constant; cursor blinking uses browser time. | Preserve useful EGA algorithms for later checks, not as proof of CGA or retrace fidelity. Use the selected character set and pure display observation. |
| Storage | Host INT 13h services copy CHS sectors directly. FAT12 helpers and IndexedDB manage images. | Guest BIOS code programs the diskette or fixed disk adapter and the 8237A. Offline image inspection remains a separate tool. |
| Sessions | Disk persistence, but no complete machine snapshots. Reset clears RAM/device state without fully rebuilding the BIOS scaffold. | Distinguish CPU reset, fresh power-on, and firmware warm boot. Save the complete machine and input schedule, not just disk bytes. |

Sources: [CPU][ref-cpu], [memory][ref-memory], [BIOS services][ref-bios],
[PIC][ref-pic], [PIT][ref-pit], [EGA][ref-ega], [application][ref-main], and
[reference architecture][ref-architecture]. These are comparison material,
not authority for hardware behavior.

### Fixed disk reference audit

The pinned [BIOS implementation][ref-bios] provides a useful comparison
for what DOS sees. Its disk loader recognizes a signed master boot record
on drive `80h`, reads the first partition's boot sector and derives the
geometry from its BIOS parameter block. It builds a fixed disk parameter
table at `F000:E100`, points INT 41h there and writes one drive at physical
`0475`. The host INT 13h handler translates cylinder, head and sector to
an image offset and copies bytes between the image and guest memory.
This path needs no adapter ROM, controller commands, DMA or IRQ5.

An unpartitioned drive has no DOS geometry to read. The new configuration
therefore starts with the [first IBM/Xebec adapter][xebec], the
[5000059 host ROM][rom-inventory] and a single 306-cylinder drive.
The card switches select the geometry before any partition exists.
The [IBM Technical Reference][ibm], pp. 1-179 onward, describes the
command and sense bytes and the reserved diagnostic cylinder. The
[machine chapter](../../src/machines/8088/pc-xt-fixed.md#the-option-rom)
identifies the interrupt vectors observed before DOS takes over.
The acceptance check requires DOS itself to partition the blank drive,
transfer the operating system and boot a fresh machine.

### Executed checks

Temporary Node.js 24 harnesses loaded an archive of the unmodified pinned
source. The initial checks below exercised the CPU, devices, and DOS. A
[later game trace](pc-xt-ultima-v.md#reference-launch) inspected the EGA planes
directly. Browser controls, canvas rendering, and Windows were outside both runs.

- The reference's [`node test.js` suite][ref-tests] passed **168 unit tests and
  six demo smoke tests**.
  This establishes those cases, not complete PC compatibility.
- The committed DOS image reached `A>` within a 500,000-instruction sample.
  Keyboard make/break input then ran `VER` and `DIR`, producing
  `MS-DOS Version 3.30` and a complete five-file listing before another prompt.
  The run used 1,240,000 instructions in total and 103 host INT 13h calls, with
  no diskette-controller or DMA accesses. DOS's own INT 21h implementation ran;
  the BIOS services remained host code. No timer ticks were supplied, and the
  input schedule used 12,000 instructions after each make and break code solely
  as an audit scaffold, with another 500,000 after the DIR sample to reach its
  completed listing. These budgets are not measured hardware time.
- The image's banner identifies **NEC's MS-DOS 3.30**, not IBM PC DOS. Its BPB
  describes a **1.44 MB** floppy: 80 cylinders, two heads, 18 sectors per track.
  It is not a valid acceptance disk for the selected 360 KiB drive.

Focused probes exposed these gaps relevant to native firmware:

| Probe | Observed result | Acceptance requirement |
| --- | --- | --- |
| Original BIOS PIC initialization | Writes `13` to port `20`, then `08`, `09`, `FF` to port `21`, leave IMR=`00`. The reference consumes an ICW3 even in single-controller mode. | Match the ROM's sequence: ICW4 follows ICW2, and the final `FF` masks all IRQs. IBM's listing is on printed page A-9. |
| PIT mode 0 | Count 10 followed by a 1 ms update produces ten reported IRQs, capped by the reference, rather than one terminal-count event. | Test modes and output transitions independently of the browser. |
| Two unconsumed keys | Make codes `1E`, then `30`, leave only `30` in the latch. | Preserve the keyboard's transfer/acknowledgement sequence; do not overwrite an unconsumed code. |
| Empty blocking BIOS input | INT 16h/AH=`00` returns AX=`0000` immediately. | The original ROM must wait for a key; no host approximation of the BIOS call. |
| Out-of-range sector | Reads return zeroes and success; writes are ignored but mark the image dirty and report success. | Reject invalid geometry/access and expose real controller errors and write protection. |
| Default interrupt stub | IVT entries point to `F000:EF00`, but the intended IRET byte was written through ROM protection and remains `00`. | Firmware owns valid vectors and handler code; no injected stub hidden by host traps. |
| Reset | CPU IF becomes true, PIC mask is `FF`, and the cleared IVT/BDA are not reconstructed. | Check each reset operation against its declared scope. |

A separate probe connected Dromaios's generated 8088 to the selected ROMs,
RAM, and disconnected I/O. Reset fetched `EA 5B E0 00 F0` at physical `FFFF0`
and entered `F000:E05B`. After 100,000 steps it was still polling PIT channel 1
during POST. This confirms the reset entry and an immediate hardware dependency;
it does **not** establish successful native POST or ROM BASIC.

## Firmware and media identity

The audited firmware was decoded from PCjs's numeric ROM dumps. Keep firmware
and software images external to the public repository and published site;
identify exact bytes rather than accepting a filename as proof of version.

| Image | Bytes | SHA-256 |
| --- | ---: | --- |
| [XT BIOS, 11/08/82][bios-image] | 8,192 | `2798f8a9a7dcab651ede40373d35269ad573b75acf811115c263e034ef80a1f2` |
| [IBM ROM BASIC C1.10][basic-image] | 32,768 | `3033d1a54c99d7e2aa1fc7c8c2e51a56ae1b61bf4e70e8aa580f43c43e37a63e` |
| [IBM MDA/CGA character ROM][font-image] | 8,192 | `37527f661580e5a09710051cec67422abfadf31c61b841537a91e7f27be19304` |
| [IBM EGA option ROM, 09/13/84](pc-xt-ultima-v.md#native-ega-acceptance) | 16,384 | `bf1583dd387d6e078ab3f5039bcb3f7020a66a63d5f0e57039883c5081dbbf9c` |
| [IBM fixed disk adapter option ROM, 5000059][rom-inventory] | 8,192 | `63119ba238f27a602ef893f447fae96e138d3e59803a298ee678b7b4fbdfe2db` |
| Microsoft MS-DOS 3.30 Disk 1 (`MS330PP01`) | 368,640 | `d79f283ebd2cd68e8dede44ed876da13c25024f7000bcb576177820388c424f4` |
| Reference `disks/Dos3.3.img` (NEC MS-DOS 3.30) | 1,474,560 | `dcde53d1a4e4c1abed2d30f05a4674730eac14f4504924b83c97262d0f8c58d2` |

The [executable machine map](../../src/machines/8088/pc-xt.md#physical-storage-and-firmware)
owns BIOS/BASIC placement, original-board aliases, write protection, and external
image binding. The [ROM layout notes][rom-layout] distinguish the selected
arrangement from later 64 KiB XT firmware.

The [CGA chapter](../../src/components/devices/specifications/ibm-cga.md) describes
the selected font bank and the RGBI text and graphics profiles. The native DOS session uses
the original geometry of the Microsoft disk. The reference's NEC disk and
`ultima5.img` are both 1,474,560 bytes. The
[Ultima V media inventory](pc-xt-ultima-v.md#media) identifies the executable
and the files used to make a 360 KiB launch disk.

## Native implementation boundaries

Author the machine composition and hardware explanation together in an
executable chapter under `src/machines/8088/`, using the existing
[machine](definitions.md) and [device](../devices/literate-specifications.md)
guides. Move implemented contracts and acceptance programs there as they land;
this document retains the reference comparison and acceptance criteria.
Prefer concrete device models and board wiring. Do not build a general
peripheral language from the XT alone.

The first board needs these observable behaviors:

- **8259A:** single-controller initialization, request/mask/in-service registers,
  priority, acknowledgement, and EOI. Offer INTR at CPU boundaries, and supply
  the vector only when the 8088 accepts it. An interrupt deferred by IF or an
  instruction's interrupt shadow must not consume the PIC request. Connect
  timer IRQ0, keyboard IRQ1, and diskette IRQ6 explicitly.
- **8255 and XT keyboard:** ports `60–63`, direction changes, equipment switches,
  keyboard clock/clear, reset/self-test, and make/break delivery. POST first uses
  diagnostic configurations before normal keyboard input. Port `61` connects
  timer gate, speaker, parity controls, and keyboard signals; port `62` exposes
  the selected switches and status lines. Follow IBM's wiring rather than
  treating these as independent byte registers.
- **8253 and 8237A:** implement the timer and DMA register behavior used by POST
  and DRAM refresh. RAM need not physically decay, but the observable refresh
  and controller state must be consistent. Diskette reads use DMA channel
  2, including address/count, page selection, direction, and terminal count.
- **Board glue:** the [machine chapter](../../src/machines/8088/pc-xt.md#board-ports-checks-and-interrupts)
  now declares NMI/check controls and unanswered-device behavior. Retain those
  concrete board contracts while adding devices; do not hide them in the CPU or BIOS.
- **CGA:** the [device chapter](../../src/components/devices/specifications/ibm-cga.md)
  and [machine display contract](../../src/machines/8088/pc-xt.md#cga-text-output)
  own text decoding, mode/cursor/start registers, oscillator-driven status and
  blink, the selected font, pure rendering, and explicit graphics limits.
- **Diskette adapter:** the [adapter chapter](../../src/components/devices/specifications/ibm-xt-diskette.md)
  owns controller command/result phases, reset, drive selection, timed seeks,
  and IRQ behavior. The board chapter covers [empty-drive BIOS timeouts](../../src/machines/8088/pc-xt.md#empty-diskette-drive)
  and [sector transfers through DMA](../../src/machines/8088/pc-xt.md#reading-a-diskette-through-int-13h).
- **Fixed disk adapter:** the [controller chapter](../../src/components/devices/specifications/ibm-xt-fixed-disk.md)
  defines the six-byte command protocol, status, sense and sector sequencing.
  The [board](../../src/machines/8088/pc-xt-fixed.md#from-a-bios-request-to-a-sector)
  connects ports `320–323`, DMA channel 3, its page latch and IRQ5.

### Time is a prerequisite for firmware acceptance

Unlike the untimed CoCo BASIC profile, XT POST immediately checks the PIT and
refresh system. Before accepting ROM startup, define and independently test how
execution advances machine time: instruction and interrupt costs, halted CPU
progress, scheduled device events, and saved clock phase. Keep device ticks
integer and independent of rendering, host dates, and browser batch size.

The [timer chapter](../../src/machines/8088/xt-timer.md) now owns the explicit
oscillator clock, device-event ordering, and saved-phase contract. Its timed
path now consumes nominal clock declarations from the 8088 chapter and passes
the original BIOS’s channel-1 counter and channel-0 interrupt timing checks.
The [refresh chapter](../../src/machines/8088/xt-refresh.md) adds instruction-boundary
DMA grants and passes the BIOS's register and refresh checks. Timing coverage
is partial; prefetch overlap and instruction-interior bus arbitration remain omitted.
The [full board startup test](../../tests/machines/8088/pc-xt/startup.test.ts)
restores a checkpoint with four elements left in the BIOS RAM clear.
The [8088 timing rules](../../src/components/cpus/specifications/8088.md#instruction-clocks)
keep each element interruptible and charge setup once per uninterrupted run.
Manual device ticks remain useful in component tests. An arbitrary tick per instruction or host-frame
timer is not evidence that POST or software timing is correct. Full electrical
simulation need not precede a documented, tested timing model.

## Acceptance checkpoints

### 1. Board and firmware startup

Use synthetic ROMs and independent expected values for the physical map,
segment/address wrap, port routing, PPI switch/keyboard behavior, PIC sequences,
PIT modes, DMA state, and CGA observation. Include interrupt masking, EOI,
keyboard acknowledgement, and idle CPU progress. Inspection must not consume
input, acknowledge requests, or advance clocks.

Then start the exact original firmware at `FFFF:0000`. Require POST to complete
without unexpected diagnostic errors, execute INT 19h's unsuccessful disk boot
with an empty drive, and enter ROM BASIC through INT 18h. Capture the firmware
path, configured memory/display, and prompt. Do not seed the IVT/BDA, intercept
BIOS calls, patch ROM, or jump directly to a convenient entry point. Publish
any expected diagnostics of the selected configuration explicitly.

### 2. ROM BASIC and repeatable sessions

The [executable session contract](../../src/machines/8088/pc-xt.md#rom-basic-sessions)
owns the headless acceptance programs, editing and break behavior, firmware warm
boot versus CPU reset and power-on, and saved-program/input replay. The browser
laboratory uses the same receiver for typing, paste, and restart chords.

### 3. Shared laboratory

Reuse the docking workspace, execution controls, debugger, change log, watches,
and history tools already shared by Apple II and CoCo. Add adapters for 8088
state, disassembly, instruction explanations, and PC devices. Keep hardware,
tools, and workspace layout separate.

The PC extends the shared tools to handle a 20-bit physical memory space,
logical segment:offset addresses, and a separate 16-bit port space.
Show both `CS:IP` and its physical address; retain `SS:SP` and segment context
for near/far calls, interrupts, RET/RETF/IRET, and stack inspection. Define
whether a breakpoint matches a logical execution location or a physical byte.
Do not merge aliased logical addresses or wrap memory displays at 64 KiB.
Account for the native CPU's recorded REP iterations when stepping and logging.

Exercise watchpoints and before/after values for RAM, video, and I/O separately.
Disassembly and preview must not execute device reads. With an IRQ pending and
a key held, opening, freezing, hiding, and repainting every panel must leave the
machine unchanged. Preserve both existing laboratories' behavior when extending
shared address and execution interfaces.

### 4. DOS through the diskette controller

The [cold-boot session](../../src/machines/8088/pc-xt.md#cold-booting-ms-dos-330)
passes the prompt, `VER` and `DIR` checks through the original INT 13h handler,
IRQ6 and DMA channel 2. The [read-only session](../../src/machines/8088/pc-xt.md#changing-disks-at-the-dos-prompt)
continues with a disk exchange in drive A. DOS displays the new disk's text
file with `TYPE`, loads and runs its COM program, and accepts `DIR` after the
program exits. Device checks also cover empty-drive and invalid-sector errors,
write protection, reset, and snapshot continuation during a transfer.
The laboratory displays the inserted filename and motor state. Fresh power-on
retains the inserted disk, and restoring a checkpoint returns both the saved
disk and the controller to their positions in the session.

The [BIOS sector-write check](../../src/machines/8088/pc-xt.md#writing-a-diskette-through-int-13h)
writes to a disposable image, reads the sector back, and verifies that a
protected disk rejects the write without a DMA transfer. The
[DOS file check](../../src/machines/8088/pc-xt.md#saving-a-dos-file-across-a-fresh-boot)
creates a file, exports the disk, reads it after a fresh boot, and deletes it
from the reinserted copy.

### 5. Ultima V on the XT

The [launch audit](pc-xt-ultima-v.md) pins the game and adapter ROM. The
XT boots DOS and selects the installed graphics driver. The CGA and EGA
laboratories both reach the title menu and [exchange disks for Journey
Onward](pc-xt-ultima-v.md#disk-exchange-in-the-laboratory).

On both adapters, the party can leave Iolo’s hut, save at (46,62) in
Britannia, and resume there from the exported Player disk after a fresh
boot. The first westward step moves the party to (45,62) and redraws the
map. [Save and resume walkthrough](pc-xt-ultima-v.md#save-export-and-resume).

### 6. MS-DOS from a fixed disk

The [three-boot test](../../src/machines/8088/pc-xt-fixed.md#booting-dos-from-c)
uses `FDISK` and `FORMAT C: /S` from the Microsoft floppy. The third XT
has only the exported fixed disk. Verify the two sector transfers into
`0000:7C00` and the interrupt after each, then check `VER` and `DIR` at
the root of C.

### 7. Persistent disk library

Repeat the [drive C exercise](../../src/machines/8088/pc-xt-fixed.md#drive-c-in-the-laboratory)
in the browser. After a reload, verify that the original BIOS and adapter
ROM boot the remembered image with A empty. Create a file, export C and
read the file back after another reload. Restore the earlier checkpoint
and compare both versions byte for byte. The [library tests](../../tests/site/xt-fixed-library.test.ts)
also restore a write after 256 DMA grants and check that all 512 bytes
reach the disk. Check that each XT configuration remembers its own floppy
and write permission.

### 8. EGA and fixed disk

Follow the [combined board](../../src/machines/8088/pc-xt-ega-fixed.md)
through both option ROMs. Restore the first sector read halfway through,
then run `BARS.COM` from C with A empty. Replay the drawing from a second
checkpoint and compare the entire image and oscillator count.

### 9. 640×350 EGA

Boot [GRID.COM](../../src/machines/8088/pc-xt-ega.md#try-gridcom) and follow
the IBM BIOS into mode `10h`. Check all 224,000 dots against the expected
swatches and grid lines using the 5154's six colour inputs. Restore the
checkpoint before the latch read and watch (639,349). Verify that `STOSB`
at `0C5F:0184` turns only that dot from purple to white, then return to DOS.

### 10. Microsoft serial mouse

Follow [one packet](../../src/machines/8088/pc-xt-ega.md#follow-a-mouse-packet)
from a cold boot of DOS 3.30. Verify that POST reports COM1, CuteMouse
1.9 receives `4D` and three IRQ4 entries deliver `6C 0C 3B`. Restore after
the first byte. Both runs must report left down at (332,170), starting at
(320,175), with identical remaining read times and machine state. Release
and move away to expose the white dot, then erase it with the right button.

Set `XT_CTMOUSE` to the extracted driver alongside `XT_BIOS_ROM`, `XT_BASIC_ROM`,
`XT_EGA_ROM` and `XT_DOS_DISK`. Run the firmware check after `npm run build`.

```sh
node --test --test-name-pattern=POINT.COM dist/tests/machines/8088/pc-xt/rom-ega.test.js
```

### 11. Windows 2.0

Use the [five-disk installation](../../src/machines/8088/pc-xt-ega-fixed.md#install-windows-20)
on a fresh copy of the preceding DOS fixed disk. Boot from C with A empty.
Move and resize MS-DOS Executive from the same checkpoint. Use the
[Write walkthrough](../../src/machines/8088/pc-xt-ega-fixed.md#a-page-in-windows-write)
to double-click Write, type a line, and choose File → Save.

Restore partway through the sector write. Require the same machine state
and identical exported bytes. After a fresh boot of the export, double-click
the saved document and check both the file bytes in RAM and all 920 pixels
in the text rectangle. The browser check also reloads the laboratory before
restoring the named checkpoint.

For the [firmware test](../../tests/machines/8088/pc-xt/rom-windows.test.ts),
set `XT_BIOS_ROM`, `XT_BASIC_ROM`, `XT_EGA_ROM`, `XT_FIXED_ROM`,
`XT_FIXED_DISK` (the freshly formatted DOS disk), `XT_CTMOUSE` and
`XT_WINDOWS` (the five-image directory). After building, run
`node --test dist/tests/machines/8088/pc-xt/rom-windows.test.js`.
All installation and document writes stay in private copies.

### 12. The Hobbit

Use **CGA, floppy only** and the [laboratory procedure](../../src/machines/8088/pc-xt.md#the-hobbit).
The audited `thobbit/hobbit.dat` in the [PC edition](https://archive.org/details/msdos_Hobbit_The_1983)
contains 700 sectors starting with a boot sector. Append 20 zero sectors to
reach 368,640 bytes. The XT boots that image directly without the DOS launcher.
Keep both disks and the firmware outside version control.

| Image | SHA-256 |
| --- | --- |
| 358,400-byte original | `154f8c67a226deff516171778318e95a16bdae4902869d7ad1bc07503af4131c` |
| 360 KiB boot disk | `917db7ff46463345d83d7f06228681c62d728e1d6b993c4d6ffaa3512d1c8288` |

The independent run used [PCjs PCx86](https://github.com/jeffpar/pcjs/tree/99621d6396a085f785d0090b7ce2e820ed1b5e66/machines/pcx86/modules/v2)
with the same XT BIOS, BASIC and CGA ROMs, 640 KiB, an 83-key keyboard and
one 360 KiB drive. At each picture prompt capture the 16 KiB at `B800:0000`
and the CGA mode and colour registers. For each scan line `y`, read 80 bytes
at `(y % 2) * 8192 + floor(y / 2) * 80`. Expand each byte from bits 7–6 down
to 1–0 using the four RGBI indices below. The
[acceptance test](../../tests/machines/8088/pc-xt/rom-hobbit.test.ts) hashes
the resulting 64,000 bytes in screen order. This compares the active picture
independently of browser scaling and the reference emulator's RGB conversion.

| Stop | Ports `3D8` / `3D9` (hex) | RGBI indices (decimal) |
| --- | --- | --- |
| Monitor question | `2E` / `30` | 0, 11, 12, 15 |
| Opening hall | `0A` / `00` | 0, 2, 4, 6 |
| East and restored `LOOK` | `0A` / `01` | 1, 2, 4, 6 |

Both runs showed the round green door and the wooden chest. Gandalf gave
the player the curious map, `INVENTORY` listed it, and `OPEN CHEST` succeeded.
`EAST` led to the hills with exits east, north and northeast. Gandalf took
the map back. Incidental dialogue and the wording of the exits varied.

Slot 1 on a blank disk wrote one index sector at C0/H1/R1, nine sectors at
C0/H0/R1–9 and three at C1/H0/R1–3. Restore once after 18 ID bytes during
the first format and again 2,304 bytes into the nine-sector write. Both
continuations must reproduce the uninterrupted machine snapshot and export.
The laboratory also restored the second stop (DMA2 at `108FF`) across a page
reload with the motor running and the disk writable. The exports matched
across all 368,640 bytes.
Cold-boot a new XT, load position 1, reinsert the game disk and check the
hills picture, the map with Gandalf and an empty inventory.

The laboratory export also loaded in a fresh PCjs session. Use the Dromaios
export for this cross-check. The game's final format leaves C0/H0 in IDs
4–9 while the head is on cylinder 1. This revision of
[PCjs writeFormat](https://github.com/jeffpar/pcjs/blob/99621d6396a085f785d0090b7ce2e820ed1b5e66/machines/pcx86/modules/v2/fdc.js#L3889-L3915)
uses those ID fields to address the image and overwrote six earlier sectors
with `F6` in its own save. The [XT controller](../../src/components/devices/specifications/ibm-xt-diskette.md#formatting-a-track)
fills the physically selected track.

Set `XT_BIOS_ROM`, `XT_BASIC_ROM`, `XT_CGA_ROM` and `XT_HOBBIT_DISK` (the
padded boot disk). After building, run
`node --test dist/tests/machines/8088/pc-xt/rom-hobbit.test.js`.
The test creates its own blank disk in memory.

### 13. Elite on the EGA

Follow [the flight and commander walkthrough](../software/elite-xt.md).
Check the four-colour raster against PCjs at launch and through steering
and laser fire. Compare the speaker transitions for one shot and for
[six passes with Space held](../software/elite-xt.md#holding-the-trigger).
Restore the docked checkpoint, trade, then restore during a DMA2 write
and verify the exported commander on a fresh XT.

### 14. Ultima IV on the EGA and fixed disk

Follow [Iolo from Britain to the party file](../software/ultima-iv-xt.md).
Compare the title, illustrated story, recruitment and bridge fight
with PCjs. Restore during a channel 3 write, then cold-boot the export
and compare the complete DOS read buffer.

[ibm]: https://minuszerodegrees.net/manuals/IBM_5160_Technical_Reference_APR83.pdf
[xebec]: https://minuszerodegrees.net/ibm_xebec/ibm_xebec.htm
[rom-inventory]: https://www.minuszerodegrees.net/rom/rom.htm
[rom-layout]: https://www.pcjs.org/machines/pcx86/ibm/5160/rom/
[bios-image]: https://www.pcjs.org/machines/pcx86/ibm/5160/rom/bios/1982-11-08/XTBIOS-REV1.json5
[basic-image]: https://www.pcjs.org/machines/pcx86/ibm/5160/rom/basic/BASIC110.json5
[font-image]: https://www.pcjs.org/machines/pcx86/ibm/video/cga/IBM-CGA.json5
[ref-commit]: https://github.com/jtauber/dromaios-pc/commit/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54
[ref-architecture]: https://github.com/jtauber/dromaios-pc/blob/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54/ARCHITECTURE.md
[ref-cpu]: https://github.com/jtauber/dromaios-pc/blob/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54/js/cpu_8088.js
[ref-memory]: https://github.com/jtauber/dromaios-pc/blob/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54/js/mem_xt.js
[ref-bios]: https://github.com/jtauber/dromaios-pc/blob/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54/js/bios.js
[ref-pic]: https://github.com/jtauber/dromaios-pc/blob/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54/js/pic.js
[ref-pit]: https://github.com/jtauber/dromaios-pc/blob/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54/js/pit.js
[ref-ega]: https://github.com/jtauber/dromaios-pc/blob/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54/js/ega.js
[ref-main]: https://github.com/jtauber/dromaios-pc/blob/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54/js/main.js
[ref-tests]: https://github.com/jtauber/dromaios-pc/blob/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54/test.js
