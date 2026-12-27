# Macintosh 128K reference audit and acceptance specification

The Macintosh 128K has met its selected software milestone. The
[generated 68000](../../src/components/cpus/specifications/68000.md)
boots the original ROM and runs Finder, Note Pad, MacPaint and MacWrite.
The [native chapter](../../src/machines/68000/mac-128k.md) owns the hardware
description, laboratory walkthroughs and [model limits](../../src/machines/68000/mac-128k.md#what-this-machine-models).

There are two kinds of evidence here. The pinned [dromaios-mac reference][ref]
opened and closed System Disk in Chromium on 2026-11-28. Its screens give
us an independent comparison through that interaction. Beyond Finder we
check the native machine against the files, pixels and sounds the guest
produces, including what survives a fresh boot.

## Configuration and media

Use the original 128 KiB machine with its 64 KiB ROM, 512 × 342 monochrome
screen, one-button mouse, M0110 keyboard, and one internal single-sided Sony
3½-inch drive. For the [two-disk desktop](../../src/machines/68000/mac-128k.md#two-disks-on-the-desktop),
connect a second Sony drive with Write/Paint before power-on. The hardware
clocks the MC68000 at 7.8336 MHz. Apple's hardware chapter describes
the VIA-controlled reset overlay, display fetches, vertical blank, and the IWM
floppy interface. Use it as the authority for the board wiring. [Macintosh Hardware][hardware] · [Reference memory map][mem]

The ROM and System Disk come from reference commit `9fa206830687b3ccdec4943d7ea5e318d6ba05ee`.
Keep the working copies in the ignored local media directory. Start each
reference run with the original bytes.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `mac128.rom` | 65,536 | `13fe8312cf6167a2bb4351297b48cc1ee29c523b788e58270434742bfeda864c` |
| `system1.img` | 409,600 | `3c7c39de0c830924657b075d666159e0df6513058de4a67bb6771a04e6eb31dc` |

System Disk contains 800 logical blocks of 512 bytes. Blocks 0 and 1 contain
the boot code. Block 2 contains the Macintosh File System (MFS) master
directory block with signature `$D2D7` and volume name `System Disk`.

## Native acceptance beyond the desktop

Start each exercise with the originals above. For the application and
disk-exchange tests, add the [raw Write/Paint image](../../src/machines/68000/mac-128k.md#drawing-a-pencil-stroke-in-macpaint).
The [test command](../../src/machines/68000/mac-128k.md#reproducing-the-boot)
enables these checks with local media. Use a writable copy for edits.
Restore a checkpoint to test an interrupted operation. To test persistence,
boot the exported disk on a fresh machine with no saved RAM.

| Exercise | What demonstrates success |
| --- | --- |
| [Note Pad](../../src/machines/68000/mac-128k.md#hearing-a-protected-note-pad-keypress) | On protected media the [mid-beep replay](../../tests/machines/68000/mac-128k-sound.test.ts) reproduces the remaining samples. On a writable copy [page two survives export](../../tests/machines/68000/mac-128k-note-pad-save.test.ts). |
| [Finder file operations](../../src/machines/68000/mac-128k.md#duplicating-system-in-finder) | [Duplicate and empty Trash](../../tests/machines/68000/mac-128k-finder-duplicate.test.ts) preserve both original forks. Emptying Trash returns all 140 blocks allocated to the copy. |
| [Copy Sample Memo](../../src/machines/68000/mac-128k.md#opening-the-copied-memo-with-one-drive) | [One drive with swaps](../../tests/machines/68000/mac-128k-swap.test.ts) and [two drives](../../tests/machines/68000/mac-128k-macwrite.test.ts) produce matching forks and the same page. The open file records identify the copy on System Disk even when Write/Paint is back in the drive. |
| [MacPaint](../../src/machines/68000/mac-128k.md#saving-and-reopening-pencil-test) | The [Pencil Test round trip](../../tests/machines/68000/mac-128k-macpaint.test.ts) finds all 17 black dots in the data fork and compares the entire reopened canvas. |
| [MacWrite](../../src/machines/68000/mac-128k.md#revising-sample-memo-in-macwrite) | [Revised Memo](../../tests/machines/68000/mac-128k-macwrite.test.ts) reopens addressed to Robin. Sample Memo still reads Robert and retains both original forks. |
| [Transfer a picture](../../src/machines/68000/mac-128k.md#copying-a-picture-from-macpaint-to-macwrite) | The [clipboard check](../../tests/machines/68000/mac-128k-clipboard.ts) follows all 184 PICT bytes through Clipboard File into Illustrated Memo and verifies the picture after reboot. |

For a debugger check, follow [MacPaint's title](../../src/machines/68000/mac-128k.md#purging-and-reloading-macpaints-title)
through a purge and reload. The same master pointer first becomes empty,
then points to newly allocated space. Only after the guest reads the
resource should all 26 bytes match its fork. This distinguishes allocation
from a completed reload.

## The Hobbit

**Version 1.1 fails on the 128K.** The box in `docs/Package.pdf`, page 3
of the [Macintosh archive](https://macintoshgarden.org/games/the-hobbit),
lists the 512Ke, Plus, SE and II and a double-sided disk. The 800 KiB HFS
image cannot boot on the original drive. To test the RAM requirement
independently, [prepare a 400 KiB MFS disk](../../src/machines/68000/mac-128k.md#the-hobbit).
Use the original ROM and protected System Disk above in both configurations.
Finder creates its own DeskTop file on the writable external volume.

The [conversion](../../scripts/make-mac-hobbit.ts) accepts only
`TheHobbit_1_1.dsk` with SHA-256
`0e0059327e2fe3d16c65745833a8026b26025b5990eb50845f2d139103797a3a`.
The [acceptance test](../../tests/machines/68000/mac-128k-hobbit.test.ts)
follows the MFS chains and checks the original 236,927 data and 48,655
resource bytes by hash. No executable, resource, System or ROM patch is
needed.

On the 128K, break at RAM `$0096B8` with D0 equal to `$5580`. The first
`_NewPtr` returns `$00F650` in A0. The game calls `_CopyBits` and requests
another screen. Save a checkpoint at the second visit. At `$0096BA`, A0
is zero and D0 is `$FFFFFF94` (−108, `memFullErr`). The application heap
has reached `ApplLimit` at `$01743C`. The largest free block is 7,752 bytes
out of 8,122 free. Replaying the allocation reaches the same system error
ID 04. Rows 104–341, including the dialog and excluding the pointer, match
the independent 128K display.

### Independent run and disk exchange

Use [Mini vMac](https://github.com/minivmac/minivmac/tree/6860a9a7f372c461b25dc42974b191a453ebcfb2)
with `-m 128K`, then with `-m 128K -mem 512K`. The reference run used a
host adapter for frame stepping, disk insertion, mouse and key events and
reading the monochrome framebuffer. Insert Adventure once Finder starts.
The [512K board](../../src/machines/68000/mac-512k.md) keeps the 64 KiB ROM
and single-sided drives. This tests the copied application under System 1.
The original HFS distribution still needs different hardware and software.

| Action | Comparison with Mini vMac at 512 KiB |
| --- | --- |
| Start with pictures | All 480 × 256 dots from (16,24) match in the hall. |
| `INVENTORY`, then `OPEN CHEST` | Match the lines describing the carried map and opening the wooden chest. Other characters’ remarks can shift these lines. |
| `EAST` | Match the entire second illustration and the six lines describing the move and exits. Gandalf takes the map. |
| Save `hills` | Both games create a `DATA` file with creator `HOBB` and a 20,175-byte data fork in 20 allocation blocks. Independent runs can have different character state. |
| Load after a cold boot | The player is in the Lonelands with empty inventory. Gandalf has the map. Each emulator also loaded the other’s exported disk. |

The two independent saves differed in 61 of 20,175 bytes. Both restored the
same location and inventory in both emulators. Require byte equality when
replaying the *same* machine state.

During the 21st sector write of the save, capture the external drive on
track 56 with 360 bytes of the encoded field already shifted. Finish,
export, restore and finish again. Require identical CPU registers and
all 409,600 exported bytes. Boot a new machine with only the exported
disk, the original ROM and System Disk. The location and inventory checks
must pass without restoring RAM.

After `npm run build`, run the two media-dependent checks with local files.

```sh
MAC128_ROM=media/mac-128k/mac128.rom \
MAC128_DISK=media/mac-128k/system1.img \
MAC_HOBBIT_DISK=media/mac-128k/adventure.img \
node --test dist/tests/machines/68000/mac-128k-hobbit.test.js
```

## The first disk operation the reference performs for the ROM

ROM code at **`$4004E8`** executes **`$A002` (`_Read`)**. It asks the
Sony driver for the first two boot blocks. The reference's CPU recognizes
the trap and driver reference number, copies the bytes from its flat image
to guest RAM, completes the parameter block, and resumes at `$4004EA`.
The later `_MountVol` at `$01016C` is a separate intervention. [Raw transfer][transfer] · [Volume mounting][mount]

| At the first read | Observed value |
| --- | --- |
| Parameter block | `A0 = $00FC00`, drive 1, `ioRefNum = $FFFB` (−5) |
| Request | `ioPosMode = 1` (from start), `ioPosOffset = 0`, `ioReqCount = $400`, `ioBuffer = $010000` |
| Completion | `ioResult = 0`, `ioActCount = $400`, `ioPosOffset = $400` |
| Data | Image `$0000–$03FF` matched RAM `$010000–$0103FF` byte for byte. SHA-256 of the 1,024 bytes was `0db97536cc03a892ab97bf96845a563e749b89602cdf1116c8dd243cf4d61b98`. |
| Handoff | The first word is `$4C4B` (“LK”). Execution reached the branch at `$010002` and its destination `$01008A`. |

Earlier ROM code issues driver setup traps and touches IWM registers. A
cold-boot probe counted eight IWM register reads and one write before the
transfer. Those counts stayed unchanged across the copy, and the IWM
`readData` count was zero. This distinguishes the first **sector transfer**
from earlier drive setup.

To reproduce it, break on the first line after the driver guard in
[`_transferDiskImage`][transfer] (line 1001) and reload the reference page.
Inspect the request above. At the successful return (line 1051), evaluate
`mem.ram.subarray(buffer, buffer + count).every((b, i) => b === disk[offset + i])`.
It returned `true` on the audited boot.

## Finder double-click

Serve the pinned checkout locally with `python3 -m http.server 8025 --bind 127.0.0.1`
and open its index page. The reference loads both images automatically. Wait
for the menu bar, **System Disk**, and **Trash**. Positions below are guest
pixels measured from the canvas's top-left corner.

1. Single-click the **System Disk** icon at **(471,45)** and wait. Finder
   selects it and leaves the desktop as the front window.
2. Double-click the same icon. The browser delivered down, up, down, up at
   (471,45). Finder opened **System Disk**, with a close box and the two
   entries **System Folder** and **Empty Folder**. The header read
   **2 items**, **219K in disk**, and **181K available**.
3. Click the close box at **(15,30)**. The directory window closes and the
   desktop returns. The guest window-list head at `$09D6` stayed at
   `$019C5E` after the single click, changed to `$019D08` when the window
   opened, and returned to `$019C5E` on close. These addresses identify this
   reference run. The visible contents and window transitions are the native
   acceptance checks.

The reference suite passed all 58 tests under Node 24. Its input test follows
the four edges into the guest event queue. Its window test checks the title
and close box in the framebuffer. Run `node --test tests/*.test.cjs` in the
pinned checkout to repeat them. [Input check][mouse] · [Window check][window] · [Frame loop and input][main]

The native cold boot drives the mouse pins and follows the ROM posting all
four events at (471,45). From an independent restore, one click leaves the
disk selected beyond the double-click interval. The selected desktop, open
directory and closed desktop each match all 175,104 reference pixels, with
the pointer moved to (256,171) for the post-close comparison in both machines.
Restoring the checkpoint taken before the first press was sampled reproduces
the open and close, including the final machine and disk state.
[Native mouse walkthrough](../../src/machines/68000/mac-128k.md#opening-system-disk-with-the-mouse)

To repeat the browser acceptance, save **Finder desktop**, reload the page,
and check that the ROM and disk filenames return. Eject the disk, restore
the checkpoint, and confirm the drive again contains System Disk. Run the
three clicks above. The laboratory canvas matches the reference across
the full screen after selection, after opening, and after closing with the
pointer returned to (256,171).
[Local media and laboratory controls](../../src/machines/68000/mac-128k.md#using-the-laboratory)

## Comparing the native boot with the reference

Two reference shortcuts matter even before Finder loads. The CPU can redirect
the Sad Mac path at `$4000F4` to the RAM-test success path. In this run it
reached `$40026C` without taking that redirect. After the boot-block read,
the hook at `$400546` changed the stack from `$00FC00` to `$01A300`.
Treat these as reference implementation details when comparing traces.

| Area | Evidence from the reference | Native acceptance |
| --- | --- | --- |
| Reset and memory | The ROM supplies `$28BA61CE` at address 0 and `$0040002A` at address 4. A reset-only probe with Dromaios's 68000 read bytes 0–7 and loaded those exact SSP and PC values. The reference later clears the overlay with VIA port A = `$68`. | Declare the ROM, RAM, and board mappings in a literate machine chapter. Verify reset vectors, protected ROM, RAM at `$600000` during startup, and low RAM after the ROM clears VIA port A bit 4. |
| First screen | Immediately before the first `_Read`, `ScrnBase` at `$0824` held `$01A700`. Decoding 64 bytes per row, most significant bit first, showed the Happy Mac on a stippled background. | Boot to that first recognizable screen. Connect observed 68000 writes to the RAM the display actually scans. Preserve the ROM's own RAM-test result and screen drawing. |
| Disk | The reference models drive-control lines but uses the CPU-level copy above for the boot blocks. Later it also constructs an MFS volume control block and supplies some resource and file operations in JavaScript. | Let the guest trap dispatcher and Sony driver run. Trace the IWM reads supplying both blocks, independently compare all 1,024 destination bytes, then follow the branch into boot code. Exercise the empty-drive path separately. |
| Input and Finder | The browser queues button edges. Vertical blank raises VIA CA1 so the ROM can sample the button and post events. The reference also writes absolute mouse coordinates into low memory and has targeted ROM/heap workarounds. | Wire mouse and vertical blank to the guest. Run the directory interaction above through System and Finder. Restore a desktop checkpoint with its disk and pending input state, then repeat the double-click and close. |

The [native boot acceptance](../../tests/machines/68000/mac-128k.test.ts) checks
the taken branch at `$4000F0`, its failure when a test byte is corrupted,
and the `$68` overlay write from `$4002A8`. At `$4004E8` the packed
framebuffer's SHA-256 was
`7d1c799cb8ca3d08d98687c74cb9271971ef47dbbe93f0b850fdd381c59c2121`
in both machines. To reproduce the independent display comparison, pause the
reference at the transfer breakpoint above, call `app.video.render()`, and compare the 512 × 342 pixels in
row order, normalizing black to 0 and the lit phosphor to 255.

The [native disk acceptance](../../tests/machines/68000/mac-128k-disk.test.ts)
follows real IWM data reads and guest stores into all 1,024 destination
addresses. Both blocks match the source image and the guest takes the
branch to `$01008A`. The ROM leaves `ioPosOffset` at the requested zero.
The reference advances that field to `$400`. Both report `$400` bytes
transferred. An empty internal drive returns −65 and the ROM retries.

At `_MountVol` the native acceptance compares all of block 2 in RAM with
the disk image, follows the ROM’s copy into its volume control block, and
checks the default volume and queue after return. The mounted record names
`System Disk` and retains the MFS signature `$D2D7`. A disk with a damaged
signature reaches the same ROM comparison and returns error −57. The
[mount walkthrough](../../src/machines/68000/mac-128k.md#mounting-system-disk)
gives the instruction and memory addresses for both outcomes.

The reference handles the System resource-fork open in its CPU and assigns
file reference 100. The native ROM finds `System` in directory block 4,
creates a file control block and returns reference 2. The acceptance follows
that reference through a 16-byte file read, compares the caller’s buffer with
image offset `$4800`, and checks the reference returned by `_InitResources`
to the boot code. [Reference open][openrf] ·
[Native resource-fork walkthrough](../../src/machines/68000/mac-128k.md#opening-the-system-resource-fork)

The same cold boot follows all 32 `_GetResource('INIT', id)` calls. For IDs
0–2 it compares each payload with the disk, then checks the installed
pointers and the two rewritten instruction words. For IDs 3–31 it follows
each zero result through the skip branch. The loop exits at `$010292`.
[Startup resource lookup](../../src/machines/68000/mac-128k.md#executing-the-first-system-startup-resource) ·
[Installer and loop walkthrough](../../src/machines/68000/mac-128k.md#what-the-init-loop-installs)

The Finder acceptance follows the name pointer from `_GetFileInfo` through
`_Launch` to the open resource fork. It compares all of `CODE` 0 and 1 in
RAM with the image, checks the jump-table entries patched by the ROM and
steps the first subroutine call in Finder’s code.
[Finder launch walkthrough](../../src/machines/68000/mac-128k.md#launching-finder)

## Comparing the first desktop rectangle

On the same ROM and System disk, Finder reaches `_InitGraf` at `$004E9A`
in Dromaios and `$016D54` in the pinned reference. Both enter the same ROM
`_PaintRect` at `$40BC76`. This gives both machines a common breakpoint
regardless of where they loaded Finder or which video frame they are on.
[Native pixel walkthrough](../../src/machines/68000/mac-128k.md#finders-first-desktop-rectangle)

| Capture in both machines | Black dots in the 512 × 12 rectangle | SHA-256 of the rendered rectangle |
| --- | ---: | --- |
| Before the first store at `$40763E`, A5 = `$01A700` | 3,084 | `70e80fa1881694f90e583318ccedd2cd842e7fcc1527a000ecf6325e9d5ea39d` |
| Immediately after it, at `$407640`, A5 = `$01A702` | 3,090 | `e75bac3df6c53393a6c33854a66bc445005da8007e6a984755f8ad50a78c88cc` |
| On return to `$40BC78` | 6,144 | `fd9243e1ba57263ed469c3bdbd7ade6ec5254e7ed924a9f5737fa44749933cc0` |

To repeat the captures, cold-boot the [pinned reference][ref], pause at
Finder’s `_InitGraf`, then at the ROM PCs above. Call `app.video.render()`
at each stop. Take the red channel of `app.video.pixels` for rows 0–11 in
row order, mapping zero to 0 and lit phosphor to 255. Compare those 6,144
bytes with the first 6,144 bytes from `renderMac128kScreen`.

The rectangle had zero differing pixels at all three stops. Elsewhere on
the screen, 28,897 pixels already differed at `_InitGraf`; those same
differences remained when this call returned.

## Comparing the Finder desktop

Cold-boot both machines with the media above and leave the mouse untouched.
At the stops below, render the full screen and compare the same normalized
luminance values used for the first rectangle. ROM addresses agree, but
Finder loads at different addresses. Stop on the corresponding instruction
in each emulator to capture the same drawing operation.
[Native menu and icon walkthrough](../../src/machines/68000/mac-128k.md#drawing-the-finder-desktop)

| Drawing boundary | Dromaios PC | Reference PC | Differing pixels out of 175,104 |
| --- | --- | --- | ---: |
| Before the desktop `_FillRoundRect` | `$40BC90` | `$40BC90` | 28,897 |
| After the fill | `$40BC92` | `$40BC92` | 0 |
| Finder calls `_DrawMenuBar` | `$00E2AE` | `$00EE16` | 0 |
| Return with the five menu titles visible | `$00E2B0` | `$00EE18` | 0 |
| Return from the final System Disk highlight | `$00CD84` | `$0159EE` | 0 |

For the final stop, follow the three label draws at ROM `$40F7C8`. After
the second **System Disk** label, let the XOR `_CopyBits` return. That
synchronizes both the disk selection and the pointer position. These five
regions were compared individually before checking the whole desktop.
Coordinates start at the upper left.

| Desktop region | Top-left pixel | Width × height | Differing pixels |
| --- | --- | --- | ---: |
| Menu bar | (0,0) | 512 × 20 | 0 |
| System Disk icon | (456,28) | 32 × 32 | 0 |
| System Disk label | (441,60) | 62 × 12 | 0 |
| Trash icon | (456,284) | 32 × 32 | 0 |
| Trash label | (456,316) | 32 × 12 | 0 |

The [cold-boot test](../../tests/machines/68000/mac-128k-disk.test.ts) checks
the reference digest for each region and for the full 512 × 342 desktop.

[ref]: https://github.com/jtauber/dromaios-mac/tree/9fa206830687b3ccdec4943d7ea5e318d6ba05ee
[transfer]: https://github.com/jtauber/dromaios-mac/blob/9fa206830687b3ccdec4943d7ea5e318d6ba05ee/js/cpu.js#L995-L1051
[mount]: https://github.com/jtauber/dromaios-mac/blob/9fa206830687b3ccdec4943d7ea5e318d6ba05ee/js/cpu.js#L885-L991
[openrf]: https://github.com/jtauber/dromaios-mac/blob/9fa206830687b3ccdec4943d7ea5e318d6ba05ee/js/cpu.js#L3133-L3172
[mem]: https://github.com/jtauber/dromaios-mac/blob/9fa206830687b3ccdec4943d7ea5e318d6ba05ee/js/mem.js#L170-L213
[main]: https://github.com/jtauber/dromaios-mac/blob/9fa206830687b3ccdec4943d7ea5e318d6ba05ee/js/main.js
[mouse]: https://github.com/jtauber/dromaios-mac/blob/9fa206830687b3ccdec4943d7ea5e318d6ba05ee/tests/io.test.cjs#L465
[window]: https://github.com/jtauber/dromaios-mac/blob/9fa206830687b3ccdec4943d7ea5e318d6ba05ee/tests/windows.test.cjs
[hardware]: https://mirrors.apple2.org.za/www.bitsavers.org/pdf/apple/mac/Inside_Macintosh_Hardware_198502.pdf
