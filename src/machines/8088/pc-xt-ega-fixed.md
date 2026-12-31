# IBM PC/XT with EGA and a fixed disk

The two expansion cards occupy different parts of the XT bus. The
[EGA](pc-xt-ega.md) decodes video memory and carries a BIOS at `C0000`.
The [fixed disk adapter](pc-xt-fixed.md) uses DMA channel 3, IRQ5 and an
option ROM at `C8000`. Both plug into the same [motherboard](pc-xt.md).
The EGA part selects equipment switch byte `0D`. The storage part
retains the floppy controller and adds the 10 MB drive.

```machine
use board from pc-xt
use ega from pc-xt-ega
use fixed from pc-xt-fixed
```

## What the motherboard discovers

The switch byte tells the motherboard to look for a display BIOS. It
doesn't tell DOS where to find a hard disk. During a cold start the
8088 executes both option ROMs and the cards install their own services.

| Stop at | What to look for |
|---|---|
| `C000:0003` | Entry to the IBM EGA ROM. The motherboard still owns INT 10h. |
| `C800:0003` | Entry to IBM 5000059. INT 10h at physical `00040` now contains `D7 0C 00 C0`, pointing to `C000:0CD7`. |
| `C800:0186` | INT 19h now points here. INT 13h points to `C800:0256` and INT 40h retains the original diskette service. |
| `0000:7C00` | With A empty, first the master boot record runs here, then the partition boot sector from disk offset `2200`. |

Each sector arrives through channel 3. The second transfer overwrites
the first at the same address. The disk offset distinguishes the two.

## Run a graphics program from C

1. In **Firmware**, choose **EGA** and **Floppy + fixed**. Supply the
   XT BIOS dated 11/08/82, IBM BASIC C1.10, the IBM EGA ROM dated
   09/13/84 and the 5000059 fixed disk ROM. The EGA supplies its own
   character generator.
2. Mount a [bootable DOS 3.30 disk](pc-xt-fixed.md#booting-dos-from-c)
   in C. Leave A empty. Add a **DMA channel 3** stop at RAM `07CFF`.
   Choose **Fresh power-on** and **Run**. Save a checkpoint on the first
   hit. The adapter has delivered 256 bytes of the master boot record.
3. Reload the page, restore the checkpoint, disable the stop and resume.
   Accept the date and time with Enter. Check `VER` and `DIR` at `C>`.
4. Pause and mount the [colour bars disk](pc-xt-ega.md#try-the-colour-bars)
   in A. Resume and type `COPY A:BARS.COM`. When DOS reports one file
   copied, pause and eject A. The program must now come from C.
5. While paused, click the screen, type `BARS` and press Enter to queue it.
   In **Debugger**, run to `0C62:0153`, just after the first `REP STOSB`.
   Save another checkpoint. Run to `0C62:015B` before the keyboard wait.
   Restore the checkpoint and run to the same address again. Both
   runs should show the same sixteen horizontal bands, white at the top
   and black at the bottom, at the same oscillator count. The load
   segment `0C62` applies to this freshly formatted disk and can vary
   with the DOS configuration.
6. Resume and press Space. The adapter returns to text mode and DOS
   prints `C>`. Reload and boot again with A empty. `BARS` should still run.

## Repeating the firmware check

The [combined test](../../../tests/machines/8088/pc-xt/rom-fixed-disk.test.ts)
uses the [fixed disk test's four inputs](pc-xt-fixed.md#running-the-firmware-test)
plus `XT_EGA_ROM` and `XT_FIXED_DISK`, the raw image exported by that test.
After `npm run build`, select the combined check with the following command.

```sh
node --test --test-name-pattern="Combined XT" dist/tests/machines/8088/pc-xt/rom-fixed-disk.test.js
```

It checks the boot sectors byte by byte, then takes a checkpoint during
the repeated store for band 9. Both executions must reach the keyboard
wait with identical CPU state, oscillator count and disk contents.
The expected palette and band heights determine all 64,000 pixels.

## Install Windows 2.0

The five source disks are 720 KiB each. Our XT has a 360 KiB drive.
Microsoft's `SETUP.INF` describes another way to supply the files. Each
number in its `[harddisk]` section can stand for a directory on C. The
[media builder](../../../scripts/make-xt-windows.ts) copies the root
files into `C:\INSTALL` and adds the five directory assignments to that
copy of the configuration file. The optional PIF subdirectory is omitted.
The installer selects the modules, builds Windows and writes the installed
files through DOS, the IBM adapter ROM and DMA channel 3.

Start with the unmodified [DOS disk](pc-xt-fixed.md#booting-dos-from-c),
[CuteMouse 1.9](pc-xt-ega.md#follow-a-mouse-packet) and a directory
containing `windows20_disk1.img` through `windows20_disk5.img`. The builder
checks the exact inputs used here and refuses to overwrite an existing image.

```sh
node scripts/make-xt-windows.ts XT-C.IMG CTMOUSE.EXE windows XT-SETUP.IMG
```

1. Select **EGA** and **Floppy + fixed**. Supply the four ROMs listed
   [above](#run-a-graphics-program-from-c). Leave A empty throughout.
   Mount `XT-SETUP.IMG` on C and choose **Quick boot**. DOS starts Setup.
2. Press Enter at the welcome screen, accept **Install on a hard disk**
   and accept `C:\WINDOWS`. Select **IBM PC, XT, AT** with two Down presses
   and Enter. Accept **EGA (> 64K) with Enhanced Color Display**, **US
   keyboard** and **Microsoft Mouse (Bus or Serial)**. Confirm **No Change**.
3. Let Setup copy the files. Press **C** to skip the printer, accept
   **United States**, and press **F** to finish when offered the README
   files. Wait for the installation confirmation and `C>`. Pause, then
   **Export** C as `XT-WINDOWS.IMG`. Keep that copy for repeating the tour.
4. On subsequent boots, `AUTOEXEC.BAT` loads `CTMOUSE /S1 /R1`, changes
   to `C:\WINDOWS` and runs `WIN`. Windows uses the resident driver's mouse
   services. A three-byte report still crosses the 8250 one character
   at a time. Windows draws the pointer and every window in EGA mode 10h.

## Move and resize a window

Choose **Capture mouse** while running. Drag the title bar of MS-DOS
Executive. Windows draws an outline until you release the button. Drag
the lower right corner inward and the directory arranges itself into
shorter columns. Escape releases the host pointer.

For a repeatable comparison, restore the **Executive** checkpoint from
the walkthrough before each experiment. Leave capture off. In **COM1**
send each row separately, running briefly between reports. A **Left**
report keeps the button down until **Release buttons**.

| Experiment | Reports in order | Visible result after release |
|---|---|---|
| Move | Up (−100,−80), Left (0,0), Left (16,10), release | The upper left corner moves from (2,2) to (34,22). |
| Size | Up (79,34), Up (79,33), Left (0,0), Left (−40,−20), release | The right edge moves from x=637 to x=557 and the bottom from y=311 to y=271. |

## A page in Windows Write

Mount the installed image and choose **Windows 2.0 · Save and reopen a
page** in **Walkthrough**. Use **Run to checkpoint** for each stop.
Windows revisits the same input loop at `0E9D:24DF` in different windows.
An instruction signature and an EGA pixel distinguish the views. The
coordinates assume the original window positions, directory contents
and mouse settings. Restore **Executive** after experimenting with the windows.

**Click** and **Double-click** in COM1 send the movement first, then one
or two pairs of press and release reports. That order matters. A single
report that moves with the button down can start a selection in the
document instead of opening the File menu.

### Which copy of the text survives?

Write also puts the text in a temporary file. Find `XT.WRI` through
its directory entry in the exported image to identify the saved copy.
These are zero-based offsets from the start of this particular drive C.

| On disk | What to follow |
|---|---|
| `$44C0` | The WINDOWS root entry names cluster 824. Its directory starts at `$33E400`. |
| `$33E840` | The XT.WRI entry gives cluster 906 and a length of 640 bytes. |
| `$390400` | The Write file begins with `31 BE`. Cluster 2 starts at sector 66, so cluster 906 starts at sector 66 + (906 − 2) × 8 = 7298. |
| `$390480` | The 14 characters of `Hello Dromaios` start 128 bytes into the file and end at `$39048D`. |

The two DMA stops follow the same disk byte in opposite directions.
**Inspect transferred byte** opens the actual RAM address for that transfer.
The address can change with buffer allocation. Saving a checkpoint at the
write preserves the unfinished sector. Wait for the next stop before
exporting C. Reload the page, restore the checkpoint and finish the save
again. Finally mount the exported disk and start a fresh XT to read it.
This last boot uses no RAM or controller state from the checkpoint.

At **Read the final s**, choose **Locate in Files**. The byte belongs to
`C:\WINDOWS\XT.WRI` at file offset `$8D`. Enter `80` under **File offset**
to see the whole line in the file. Continue to **Read the reopened page**.
Compare the two DOS reads starting at offset zero. The first takes 128 bytes
from a sector delivered to DOS by channel 3. The next delivers 142 bytes,
including the text, without another disk transfer. The two program buffers
and the DMA buffer have different addresses. For a closer look, arm two
**Watch reads** at `8D`, one for each **Stop at** option, before replaying
the double-click. Follow `73` into the DMA buffer at `$0A44D` and then into
the program buffer at `$3D715` on the second DOS return.

#### Who wrote the final s?

Save a checkpoint at the file name dialog, before typing. In **Debugger →
Event stops**, add a **File byte** write stop at `C:\WINDOWS\XT.WRI`,
offset `8D`, with **Disk transfer or rename** selected. Enter `xt.wri`,
press Enter and run. The first stop for the final name is a rename. At
`8719:0148` Write called DOS with AH = 56. Inspect **DOS call** for the
two paths. The old one in the reference run was `C:\WINDOWS\~WRI352C.TMP`.
Use the name captured in your own run.

Select **Watch source write**, restore the dialog checkpoint and repeat the
same input. Now the earlier transfer stops first. Write supplied `73` from
`$3EAD5`. DOS has assigned cluster 906 while the directory still describes
an empty temporary file. Save a checkpoint here. Running from it reaches the
rename at `8719:014A` with the same `73` at image offset `$39048D`.
Use **Show file byte** to inspect the file under its final name.
Disable the watches before repeating the uninterrupted walkthrough.

#### Interrupt the first save

Restore the checkpoint at **Choose Save** and enter `xt.wri` again.
In **DMA / disks → C writes** choose **Changed sectors** and run, or
leave stops off and select an earlier write after pausing. **Sector
number** takes a decimal sector from the start of the image, including
the partition table at sector zero. **Every sector** also catches writes
that leave all 512 bytes unchanged.

The XT commits one sector when DMA channel 3 supplies its last byte.
**Write the final s** is only 142 bytes into that transfer. Save a
checkpoint there and run to sector 7298 to see the difference.
**Export disk at this write** copies C as it stood just after the selected
commit. It undoes later writes on the copy, even repeated writes to the
same sector. The laboratory retains the latest 128 commits. Export before
restoring a checkpoint or changing disks. Restore starts a new history
and keeps the stop armed. RAM links show live memory.

Count every commit starting at the dialog. Temporary names depend on
timing. These results came from cold-booting each changed image.
For the directory checks a test routine in RAM called DOS open, read
and close just before DOS launched `COMMAND.COM`. Separate boots ran
Executive and Write unchanged to check both published documents.

| Write | Sector | What survived |
|---|---|---|
| 9 | 6644 | DOS opens `C:\WINDOWS\~WRI352C.TMP` as an empty file. |
| 10 | 7298 | The first 512 document bytes are on disk. DOS still reads an empty file. |
| 14, 15 | 20, 28 | FAT 1 allocates clusters 842 and 906 for the scratch file and document. FAT 2 catches up one write later. |
| 16 | 7299 | The last 128 document bytes reach disk. The directory still reports zero bytes. |
| 18 | 6644 | DOS reads all 640 bytes under the temporary name. |
| 19 | 6644 | A rename publishes `XT.WRI` in the same slot. Double-clicking it in Executive reopens `Hello Dromaios`. |

#### Replace XT.WRI

At **Finish saving XT.WRI** stay in Write. Append `!` and run until it
appears. Pause, send **Click** with movement (0,−19) in COM1 and run to
**Open the File menu**. Save a checkpoint. Set a sector stop at 34,
send **Click** (0,19) and run four times. Save another checkpoint when
the inspector warns that two names share cluster 906.

| Write after the menu | Sector | What survived |
|---|---|---|
| 1 | 6644 | Write creates `C:\WINDOWS\~WRI3906.TMP` for the revision. |
| 6 | 34 | During rename, `C:\~WRI3917.TMP` and `C:\WINDOWS\XT.WRI` both open the original 640 bytes. |
| 7 | 6644 | DOS removes the old slot at `$33E840`. Opening `XT.WRI` returns error 2, file not found. The root copy remains readable. |
| 8 | 9410 | The exclamation mark reaches `$49848E` in cluster 1170. |
| 9, 10 | 21, 29 | Each FAT marks cluster 1170 as the end of a chain. |
| 13 | 9411 | The revised document's second sector reaches disk. |
| 15 | 6644 | The new temporary file has all 640 bytes. `XT.WRI` is still missing. |
| 16 | 6644 | The second rename publishes `XT.WRI` at `$33E860`. The original remains under its root name at this instant. |

Set the sector stop to 6644. The next three stops are writes 7, 15 and
16. Export each, restore the checkpoint at write 6 and repeat. Each pair
should match byte for byte. At write 9 the FAT changes during the close
of a different file. **During** identifies the active DOS call. Use the
cluster and directory history to identify whose bytes reached disk.

Cold-boot the write 16 export with A empty. Use **Find the saved document**
and double-click as before, then go straight to **Read the reopened page**.
The earlier disk byte stop still points into cluster 906. The 199 black
pixels of the original letters are unchanged. The dot of the new `!`
turns pixel (123,50) from white to black.

```json
{
  "id": "windows-write",
  "title": "Windows 2.0 · Save and reopen a page",
  "adapter": "ega-fixed",
  "setup": "Use the installed XT-WINDOWS.IMG, with no XT.WRI yet. Keep Capture mouse off. Send each COM1 action once while paused, then choose Run to checkpoint.",
  "steps": [
    {
      "title": "Prepare the Windows stack",
      "execution": "692E:817F",
      "boundaryLimit": 36000000,
      "prepare": "Start with A empty and a fresh copy of XT-WINDOWS.IMG on C. Select Fresh power-on and Unlimited.",
      "observe": "The loader is about to set bit 0 of BX. The next instructions disable interrupts, load SS and change SP.",
      "expect": { "bytes": { "address": "7145F", "value": "83 CB 01 FA 8E D3 8B E6 FB" } }
    },
    {
      "title": "Find Write in MS-DOS Executive",
      "execution": "0E9D:24DF",
      "prepare": "Continue without moving the mouse. Save a checkpoint here called Executive.",
      "observe": "The mouse is centred at (320,175). The first black dot of the W at (128,118) belongs to WRITE.EXE in the second column.",
      "expect": { "bytes": { "address": "10EAF", "value": "2E A1 1E 00 0B C0" }, "egaPixel": { "mode": "10h", "x": 128, "y": 118, "index": 8, "pins": 0 } }
    },
    {
      "title": "Double-click Write",
      "execution": "0E9D:24DF",
      "prepare": "In COM1 send ΔX −82, ΔY −27, Double-click once. Run to this checkpoint.",
      "observe": "The pointer lands at (156,121). Write is open. The selected white dot is in the word Untitled.",
      "expect": { "bytes": { "address": "10EAF", "value": "2E A1 1E 00 0B C0" }, "egaPixel": { "mode": "10h", "x": 334, "y": 12, "index": 7, "pins": 63 } }
    },
    {
      "title": "Type a line",
      "execution": "0E9D:24DF",
      "prepare": "Click the XT screen and paste Hello Dromaios without a line break. Keep capture off.",
      "observe": "The final s has black ink at (118,45). Windows is waiting for input.",
      "expect": { "bytes": { "address": "10EAF", "value": "2E A1 1E 00 0B C0" }, "egaPixel": { "mode": "10h", "x": 118, "y": 45, "index": 0, "pins": 0 } }
    },
    {
      "title": "Open the File menu",
      "execution": "0E9D:24DF",
      "prepare": "In COM1 send −62, −46, Click. Run to this checkpoint.",
      "observe": "The pointer reaches File. New is highlighted in red. Save is two rows below.",
      "expect": { "bytes": { "address": "10EAF", "value": "2E A1 1E 00 0B C0" }, "egaPixel": { "mode": "10h", "x": 12, "y": 44, "index": 9, "pins": 60 } }
    },
    {
      "title": "Choose Save",
      "execution": "0E9D:24DF",
      "prepare": "In COM1 send 0, 19, Click. Run to this checkpoint.",
      "observe": "The blue border belongs to the Save File Name As dialog. Leave both check boxes clear. Save a checkpoint here to replay the temporary file write.",
      "expect": { "bytes": { "address": "10EAF", "value": "2E A1 1E 00 0B C0" }, "egaPixel": { "mode": "10h", "x": 66, "y": 85, "index": 4, "pins": 57 } }
    },
    {
      "title": "Write the final s",
      "execution": "C800:0774",
      "prepare": "Click the screen, type xt.wri and press Enter while paused. Run to this checkpoint.",
      "observe": "DMA channel 3 took $73 from RAM for $39048D. Save a checkpoint called Saving XT. The sector is still in progress. On replay choose DMA / disks → C writes and stop on sector 7298 to see it reach disk.",
      "event": { "kind": "dma", "channel": 3, "disk": { "offset": 3736717, "direction": "memory-to-disk", "value": 115 } }
    },
    {
      "title": "Finish saving XT.WRI",
      "execution": "0E9D:24DF",
      "prepare": "Continue without more input. Restore Saving XT and run to this stop again to compare.",
      "observe": "The title now reads Write – XT.WRI. In C writes find the rename in slot 2 of sector 6644. For a replacement, append ! and save again while watching root sector 34. To reopen the original, export C now and mount the copy with A empty.",
      "expect": { "bytes": { "address": "10EAF", "value": "2E A1 1E 00 0B C0" }, "egaPixel": { "mode": "10h", "x": 316, "y": 13, "index": 7, "pins": 63 } }
    },
    {
      "title": "Find the saved document",
      "execution": "0E9D:24DF",
      "boundaryLimit": 36000000,
      "prepare": "With the exported copy on C choose Fresh power-on, then run to this checkpoint.",
      "observe": "The X of XT.WRI now appears below WRITE.EXE. The pointer is back at (320,175).",
      "expect": { "bytes": { "address": "10EAF", "value": "2E A1 1E 00 0B C0" }, "egaPixel": { "mode": "10h", "x": 132, "y": 128, "index": 8, "pins": 0 } }
    },
    {
      "title": "Read the final s",
      "execution": "C800:0774",
      "prepare": "In COM1 send −87, −22, Double-click once. Run to this checkpoint.",
      "observe": "The same $73 now travels from C to RAM. Inspect the transferred byte and compare the buffer with the one used to save.",
      "event": { "kind": "dma", "channel": 3, "disk": { "offset": 3736717, "direction": "disk-to-memory", "value": 115 } }
    },
    {
      "title": "Read the reopened page",
      "execution": "0E9D:24DF",
      "prepare": "Continue without more input.",
      "observe": "Write shows XT.WRI again. Compare the final s at (118,45) with the dot seen before saving.",
      "expect": { "bytes": { "address": "10EAF", "value": "2E A1 1E 00 0B C0" }, "egaPixel": { "mode": "10h", "x": 118, "y": 45, "index": 0, "pins": 0 } }
    }
  ]
}
```
