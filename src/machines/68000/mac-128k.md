# Macintosh 128K

The first thing the original Macintosh shows us about itself is a picture.
Its 68000, ROM and 128 KiB of RAM are enough to draw the Happy Mac before a
single block arrives from floppy disk. Follow that boot from the first vector
fetch through the Sony driver and the System file’s startup resources to
Finder drawing its desktop and opening System Disk when you double-click.
From there, try [editing a Note Pad page](#saving-a-note-pad-page-across-a-fresh-boot),
[copying a document with one drive](#copying-sample-memo-with-one-drive)
or [drawing in MacPaint](#drawing-a-pencil-stroke-in-macpaint) and
[pasting the picture into MacWrite](#copying-a-picture-from-macpaint-to-macwrite).

## Using the laboratory

Leave **RAM at power-on** at **128 KiB** for the original machine and
the named debugger stops in this guide. The [512K](mac-512k.md) can run
[The Hobbit](#the-hobbit). Finder and other applications can load at
different addresses with more RAM. A checkpoint restores its own capacity.

Load the original 64 KiB ROM (`mac128.rom`) and insert the raw 400 KiB System
Disk (`system1.img`) in the internal drive. Leave the external drive empty
for this first walkthrough, or follow [Two disks on the desktop](#two-disks-on-the-desktop)
to add Write/Paint. Choose **Fresh power-on** and **Run**. The ROM tests RAM before showing
the Happy Mac. When Finder has drawn the menu bar, System Disk and Trash,
choose **Pause** and save a checkpoint named **Finder desktop**.

Choose **Run** again. Click System Disk once to select it, double-click to
open the directory, and click the close box at the upper left of the window
to return to the desktop. The browser feeds optical motion and button edges
to the SCC and VIA. The ROM posts mouse events and Finder decides what to
open. The same scanline clock drives the speaker and the vertical-blank
interrupt that lets the ROM sample the mouse.

In the Execution panel, **Normal** limits Run to the chapter’s raster rate,
about 60.15 frames per second. **Unlimited** lets the browser run ahead,
which is useful for booting or running to a distant stop. Sound plays
during Normal Run when enabled. Both speeds advance the same scanlines.

The browser remembers your local ROM and the image in each drive.
**Fresh power-on** starts from reset with those disks. Restoring a named
checkpoint also recovers each drive’s position and write permission,
pending mouse input, keyboard switches, outstanding keyboard transfer and
position within the frame.

In **Disassembly**, click an instruction address to toggle a breakpoint.
To enter an address yourself, expand **Breakpoints**, enter an even
hexadecimal address, choose **ROM** or **RAM** and click **Set breakpoint**.
The low addresses read from ROM at reset and from RAM after the VIA removes
the overlay. A breakpoint matches both the 24-bit address and the chosen
mapping. Each mirror has its own address.

Leave **When** at **Always** to stop on every visit. To stop only when a
register has a particular value, choose D0–D7 or A0–A7 and enter the value
in hexadecimal. The comparison uses all 32 bits, including the high byte
of an address register. A diamond marks a conditional breakpoint. **Edit**
loads its settings back into the form. Setting a breakpoint again at the
same address and mapping replaces its condition.

**Run** pauses before the instruction. **Step** executes it once.
**Run** from a breakpoint continues through that visit and stops on the
next match. The browser remembers breakpoints and their conditions
separately from the machine, so you can set one and restore an earlier
checkpoint.

### Toolbox trap catalogue

The 68000 takes a Line-A exception when it fetches a Toolbox trap word.
The Macintosh ROM dispatcher at `$401018` uses that word to select the
routine. Disassembly, Call Stack and Trap History take their names from
this table.

| Toolbox trap | Inline opcode | Purpose |
| --- | --- | --- |
| `_DrawString` | `$A884` | Draw a Pascal string at the pen. |
| `_DrawText` | `$A885` | Draw a range of bytes from a text buffer. |
| `_TextWidth` | `$A886` | Measure a range of bytes from a text buffer. |
| `_StringWidth` | `$A88C` | Measure a Pascal string. |
| `_PaintRect` | `$A8A2` | Paint a rectangle with the current pen pattern. |
| `_FillRect` | `$A8A5` | Fill a rectangle with a supplied pattern. |
| `_CopyBits` | `$A8EC` | Combine a source bitmap with a destination bitmap. |
| `_MoveWindow` | `$A91B` | Move a window to a new position. |
| `_TrackGoAway` | `$A91E` | Track a close-box press until the mouse button comes up. |
| `_BeginUpdate` | `$A922` | Prepare to redraw a window's update region. |
| `_DragWindow` | `$A925` | Track a window dragged by its title bar. |
| `_FindWindow` | `$A92C` | Identify the window and part under a point. |
| `_CloseWindow` | `$A92D` | Remove a window from the window list. |
| `_DrawMenuBar` | `$A937` | Draw the current menu bar. |
| `_GetNextEvent` | `$A970` | Return the next matching event to the caller. |
| `_InitResources` | `$A995` | Initialize the Resource Manager and open the System resource file. |
| `_GetResource` | `$A9A0` | Look up a resource by type and ID. |
| `_SysBeep` | `$A9C8` | Sound the system alert. |
| `_LoadSeg` | `$A9F0` | Load a code segment and patch its jump-table entries. |
| `_Launch` | `$A9F2` | Launch an application. |

Bit 10 (`$0400`) selects the auto-pop form. Both forms call the same
routine. An inline call such as Note Pad's `_SysBeep $A9C8` resumes at
the following word. Finder calls a short assembly stub with `JSR`.
Its `_GetNextEvent $AD70 (auto-pop)` returns to the address that `JSR`
pushed. All three panels show the word the guest actually executed.

In Disassembly, choose a routine under **Stop on this trap** and
choose **Run**. Execution pauses at the caller with the trap word still
at the program counter. Either form of the routine triggers the same stop.
Restoring a checkpoint keeps the selection. **Run** continues through this
call and stops at the next matching call. Choose **Off** to clear the stop.

The stack offsets below start at A7 for an inline call and at A7+4 for
an auto-pop call. The extra four bytes hold the stub's return address.
Pascal pushes arguments in declaration order, so the last argument sits
at offset +0 when the trap executes.

| Toolbox trap | Argument | Stack offset | Representation |
| --- | --- | --- | --- |
| `_DrawString` | `s` | +0 | text pointer |
| `_DrawText` | `textBuf` | +4 | text pointer |
| `_DrawText` | `firstByte` | +2 | signed word |
| `_DrawText` | `byteCount` | +0 | signed word |
| `_TextWidth` | `textBuf` | +4 | text pointer |
| `_TextWidth` | `firstByte` | +2 | signed word |
| `_TextWidth` | `byteCount` | +0 | signed word |
| `_StringWidth` | `s` | +0 | text pointer |
| `_PaintRect` | `r` | +0 | address of Rect |
| `_FillRect` | `r` | +4 | address of Rect |
| `_FillRect` | `pat` | +0 | address of Pattern |
| `_CopyBits` | `srcBits` | +18 | address of BitMap |
| `_CopyBits` | `dstBits` | +14 | address of BitMap |
| `_CopyBits` | `srcRect` | +10 | address of Rect |
| `_CopyBits` | `dstRect` | +6 | address of Rect |
| `_CopyBits` | `mode` | +4 | source mode |
| `_CopyBits` | `maskRgn` | +0 | region handle |
| `_SysBeep` | `duration` | +0 | signed word in ticks |
| `_GetNextEvent` | `eventMask` | +4 | hex word |
| `_GetNextEvent` | `theEvent` | +0 | address of EventRecord |
| `_FindWindow` | `thePoint` | +4 | Point |
| `_FindWindow` | `theWindow` | +0 | address of WindowPtr |
| `_TrackGoAway` | `theWindow` | +4 | WindowPtr |
| `_TrackGoAway` | `thePoint` | +0 | Point |
| `_CloseWindow` | `theWindow` | +0 | WindowPtr |
| `_DragWindow` | `theWindow` | +8 | WindowPtr |
| `_DragWindow` | `startPt` | +4 | Point |
| `_DragWindow` | `boundsRect` | +0 | address of Rect |
| `_MoveWindow` | `theWindow` | +6 | WindowPtr |
| `_MoveWindow` | `hGlobal` | +4 | signed word |
| `_MoveWindow` | `vGlobal` | +2 | signed word |
| `_MoveWindow` | `front` | +0 | Boolean byte |
| `_GetResource` | `theType` | +2 | resource type |
| `_GetResource` | `theID` | +0 | resource ID |

The mask selects the event kinds Finder is willing to receive. A Point
stores two signed words, vertical first. Disassembly shows them as (x,y).
The Resource Manager looks up a pair, a four-character type such as
`'INIT'` and a signed 16-bit ID. Disassembly links each argument to its
stack slot in Memory.

A `WindowPtr` is the address of the window record itself. Select its
address to open Memory or its title to find the corresponding row in
**Windows**, even if the window is hidden. For `_FindWindow`, the caller
supplies the address of a slot where the routine writes a `WindowPtr`.

A Rect holds four signed words in top, left, bottom, right order.
`_DragWindow` takes the address of the rectangle that limits the drag.
`_MoveWindow` takes the new horizontal and vertical coordinates of the
content origin separately. Its last argument, `front`, tells the Window
Manager whether to bring the window to the front. Only the first byte
of its two-byte stack slot carries the Boolean.

### Reading a QuickDraw call

A rectangle gives four edges, but we also need to know which bitmap it
belongs to. A `BitMap` record contains the address of the first byte,
the number of bytes between rows and a bounding Rect. Its top left is
the coordinate of the first bit. Two rectangles with identical edges
can refer to different parts of memory.

| QuickDraw trap | Role | Rectangle | Bitmap | Pattern |
| --- | --- | --- | --- | --- |
| `_PaintRect` | Paint | `r` | `portBits` | `pnPat` |
| `_FillRect` | Fill | `r` | `portBits` | `pat` |
| `_CopyBits` | Source | `srcRect` | `srcBits` | — |
| `_CopyBits` | Destination | `dstRect` | `dstBits` | — |

`portBits` and `pnPat` come from the current drawing port. The
[GrafPort layout](https://vintageapple.org/macprogramming/pdf/Macintosh_Revealed_2nd_Edition_Volume_One_1987.pdf#page=176)
places the bitmap at byte 2 and the pen pattern at byte 58.
`_PaintRect` uses that pattern and the current pen mode. `_FillRect`
gets its own pattern from the caller. Read the eight rows from top to
bottom, with the most significant bit on the left. The preview shows
the pattern bits before the pen mode or clipping affects the screen.

For `_CopyBits`, the source and destination rectangles each use their
own bitmap coordinates. A nonzero `maskRgn` is a handle to an additional
clipping region. The [source modes](https://vintageapple.org/macprogramming/pdf/Programming_C_On_The_Macintosh_1986.pdf#page=172)
combine one source bit and one destination bit at a time.

| Source mode | Code | Effect on the destination |
| --- | --- | --- |
| `srcCopy` | 0 | Replace with the source bit. |
| `srcOr` | 1 | Set where the source is one. |
| `srcXor` | 2 | Invert where the source is one. |
| `srcBic` | 3 | Clear where the source is one. |
| `notSrcCopy` | 4 | Replace with the inverse of the source bit. |
| `notSrcOr` | 5 | Set where the source is zero. |
| `notSrcXor` | 6 | Invert where the source is zero. |
| `notSrcBic` | 7 | Clear where the source is zero. |

In Disassembly or Trap History, select a bitmap record or its base
address to open Memory. The lab copies patterns and small bitmaps (up to
32 × 32) from RAM at entry so their previews survive reuse of the buffer.
A set bit appears black. Select **Regions** beside a rectangle to
see its bounds. A screen bitmap can also show the rectangle as a tint
over the display. An offscreen source has its own coordinates.

At a pending paint or fill, Regions checks the rectangle against the live
visible and clip regions. A historical rectangle shows its geometry at
entry. The tint covers the area requested, including any parts that
clipping kept QuickDraw from changing.

### Drawing text at the pen

The menu title **File** takes five bytes in memory. The first is `04`,
the length. The remaining four, `46 69 6C 65`, spell the title. With
`_DrawString`, the pointer addresses that length byte. With `_DrawText`,
the caller chooses a range inside a buffer. Passing the same pointer
with `firstByte` set to 1 and `byteCount` set to 4 would draw the same word.

| QuickDraw text trap | Pointer | First byte | Byte count |
| --- | --- | --- | --- |
| `_DrawString` | `s` | 1 | length byte |
| `_DrawText` | `textBuf` | `firstByte` | `byteCount` |
| `_StringWidth` | `s` | 1 | length byte |
| `_TextWidth` | `textBuf` | `firstByte` | `byteCount` |

The [QuickDraw text routines](https://puyoman.net/documentation/Inside_Macintosh.pdf#page=182)
come in pairs. `_StringWidth` and `_TextWidth` return how far the pen
would advance, in pixels. They leave the pen where it is. `_DrawString`
and `_DrawText` move the pen to the right as they draw.
The pen's baseline position, `pnLoc`, is a Point at byte 48 of the
current GrafPort. **Disassembly** shows its local (x,y) coordinates.
Choose **Step over** to see where the pen finished. **Trap History**
keeps both readings with the text that was present at entry.

Select the pointer to inspect the original buffer in **Memory** or the
address beside **text** to jump to the first character. The lab previews
up to 255 bytes from RAM as Mac Roman and shows control bytes in hex.
Select a character to inspect its glyph. Compare [the fonts Finder uses](#which-font-draws-the-name)
for the same text on the desktop and in a title bar.

### Toolbox results and output parameters

When Finder asks which part of a window you clicked, it needs two
answers. The function result tells it which part. The output parameter
tells it which window.

Before pushing the arguments, the caller reserves space for the function
result. When the routine removes its arguments and returns, A7 points
at that result. A Boolean occupies the first byte of a two-byte slot.
Some routines also write through a pointer supplied by the caller.

| Toolbox trap | Result at A7 | Output parameter |
| --- | --- | --- |
| `_StringWidth` | signed width in pixels | — |
| `_TextWidth` | signed width in pixels | — |
| `_GetNextEvent` | Boolean byte | `theEvent` |
| `_FindWindow` | window part word | `theWindow` |
| `_TrackGoAway` | Boolean byte | — |
| `_GetResource` | resource handle | — |

For `_GetNextEvent`, `theEvent` points to a 16-byte EventRecord.
For `_FindWindow`, `theWindow` points to a four-byte variable that
receives the address of a window record. The ROM
can reuse the argument slots before it returns, so the lab remembers
these pointers on entry. On return, Disassembly links the result and the
output to Memory until the caller executes its next instruction.

`_TrackGoAway` returns true if the user releases the mouse button inside
the close box. Finder reads that byte before deciding whether to close
the window. Releasing outside the box cancels the close.

`_GetResource` returns a four-byte handle directly on the stack. A
handle points to a master pointer, which in turn points to the data.
If the Memory Manager moves the data it can update that one pointer
and leave the handle alone. A `NIL` handle means the call returned
no resource. A valid handle with a zero data address means the bytes
are not resident in RAM. [Watch the File menu move](#following-a-handle-through-the-heap)
while Finder starts up.

These are the window parts used in the Finder walkthroughs. Other
parts are shown by number.

| Window part | Code | Hit location |
| --- | --- | --- |
| `inContent` | 3 | Inside the window |
| `inDrag` | 4 | Title bar |
| `inGoAway` | 6 | Close box |

### Operating-system traps

When MacWrite reads a document, how does it tell the Macintosh where
to put the bytes? A0 points to a **parameter block** in RAM. The caller
fills in the inputs. The operating system writes the results back into
the same block. In Disassembly, follow the A0 link to the block, a field
address to its slot or the buffer address to the bytes themselves.

The Macintosh uses the same Line-A vector for both kinds of trap.
Bit 11 is clear for an operating-system call. The low byte selects the
routine. For the file transfers below, bit 10 requests asynchronous
I/O. Both `_Read $A002` and `_Read $A402` return to the next instruction
with A7 restored. Only the Toolbox form uses bit 10 for auto-pop.
[Inside Macintosh, Using Assembly Language](https://vintageapple.org/inside_o/pdf/Inside_Macintosh_Volume_I_1985.pdf#page=101)
and [Device Manager Routines](https://puyoman.net/documentation/Inside_Macintosh.pdf#page=748)
describe the two conventions.

The lab reads the following tables to name the calls and select which
fields to show. **Stop on this trap** offers separate stops for the
ordinary and asynchronous forms. **Step over** follows a call until
the caller resumes. From inside the dispatcher or driver, select the
call in **Call Stack** and choose **Step out**. Other operating-system
traps retain their hexadecimal words and can also be stepped through.

| File Manager trap | Opcode | Extra async inputs | Inputs | Outputs |
| --- | --- | --- | --- | --- |
| `_Open` | `$A000` | — | ioNamePtr, ioVRefNum | ioResult, ioRefNum |
| `_Close` | `$A001` | — | ioRefNum | ioResult |
| `_Read` | `$A002` | ioVRefNum, ioCompletion | ioRefNum, ioBuffer, ioReqCount, ioPosMode, ioPosOffset | ioResult, ioActCount, ioPosOffset, ioBuffer |
| `_Write` | `$A003` | ioVRefNum, ioCompletion | ioRefNum, ioBuffer, ioReqCount, ioPosMode, ioPosOffset | ioResult, ioActCount, ioPosOffset |
| `_Create` | `$A008` | — | ioNamePtr, ioVRefNum | ioResult |
| `_Delete` | `$A009` | — | ioNamePtr, ioVRefNum | ioResult |
| `_OpenRF` | `$A00A` | — | ioNamePtr, ioVRefNum | ioResult, ioRefNum |
| `_Rename` | `$A00B` | — | ioNamePtr, ioVRefNum, ioNewName | ioResult |
| `_MountVol` | `$A00F` | — | ioVRefNum | ioResult, ioVRefNum |
| `_SetEOF` | `$A012` | — | ioRefNum, ioMisc | ioResult |
| `_FlushVol` | `$A013` | — | ioNamePtr, ioVRefNum | ioResult |
| `_Eject` | `$A017` | — | ioNamePtr, ioVRefNum | ioResult |

| Parameter block field | Offset from A0 | Representation |
| --- | --- | --- |
| `ioCompletion` | +12 | code pointer |
| `ioResult` | +16 | result word |
| `ioNamePtr` | +18 | string pointer |
| `ioVRefNum` | +22 | signed word |
| `ioRefNum` | +24 | file reference |
| `ioMisc` | +28 | byte count |
| `ioNewName` | +28 | string pointer |
| `ioBuffer` | +32 | buffer pointer |
| `ioReqCount` | +36 | byte count |
| `ioActCount` | +40 | byte count |
| `ioPosMode` | +44 | position mode |
| `ioPosOffset` | +46 | signed offset |

A positive file reference is a byte offset into the open file table at
the pointer in `$034E`. Its record identifies the MFS file and volume.
A negative reference selects a driver. The caller can reuse a block, so
a name left behind by `_Open` would be misleading on a later `_Read`.
The lab follows the file reference for that read.
For `_SetEOF`, the four bytes at `ioMisc` are the desired length of
that fork. The file mark and the number of allocated bytes are separate
fields in its open file record.
For `_Rename` that same slot instead points to the new Pascal string.
The table calls this use `ioNewName`. The old name remains at the
address in `ioNamePtr`, just as it does for `_Delete`.

The low word of D0 reports the result at return. For an asynchronous
request D0 can be zero while `ioResult` is still 1 (in progress).
**Trap History** preserves that return. **Disk I/O** follows the driver
until it replaces the 1 with a result. The [Sample Memo read](#following-sector-450)
shows both moments in a single sector transfer.

### Trap History

Run a gesture to completion, pause, then open **Trap History** from
Disassembly. The lab records the last 2,048 calls named in the catalogue,
even when the panel is closed. Each row shows the trap word and its address
in the caller. The arrow points to the instruction where execution resumed.
Rows follow the order of entry, so a call appears before any calls it made.
Finder repeatedly measures menu items while it waits for input. Pause
promptly to keep the earlier calls in view.

The lab captures arguments on entry and results on return. A stack slot
can serve several purposes during one click. The values in the rows stay
as they were, while the links show the current contents of Memory. A
window title links to **Windows** while the matching record is still
listed. **Find on disk** uses the handle returned by `_GetResource` to
look for a matching resource on the internal disk. To explore the external
disk directly, choose its **Inspect files** button in **Media**.

**Hide idle polls** filters out `_GetNextEvent` calls that returned false.
Select a Toolbox trap to see its inline and auto-pop forms together, or choose
**Window calls** to follow routines with a `WindowPtr` argument or output.
Choose **File Manager calls** to include the asynchronous driver requests.
**Clear**, fresh power-on and checkpoint restore each start a new history.

## Reset places ROM at address zero

The 68000 begins by reading two big-endian longs at addresses 0 and 4. The
Mac normally uses those addresses for writable vectors in RAM. At power-on
the board solves this by presenting its 64 KiB ROM twice. The low copy
supplies the vectors. The high copy supplies the instructions, beginning
at `$40002A`, and stays visible when the low copy disappears.
[Apple's Macintosh Hardware, “System Startup”][hardware]

```machine
part board
components {
    firmware = rom 10000
    scc = mac-scc
    raster = mac-raster
    via = mac-board-via
    iwm = mac-floppy
}

image firmware external sha256 13fe8312cf6167a2bb4351297b48cc1ee29c523b788e58270434742bfeda864c

cpu 68000 {
    D0 = 00000000  D1 = 00000000  D2 = 00000000  D3 = 00000000
    D4 = 00000000  D5 = 00000000  D6 = 00000000  D7 = 00000000
    A0 = 00000000  A1 = 00000000  A2 = 00000000  A3 = 00000000
    A4 = 00000000  A5 = 00000000  A6 = 00000000
    USP = 00000000  SSP = 00000000  PC = 00000000  IR = 0000
    interruptMask = 7
    halted = false  faulted = false  tracePending = false
    entry { kind = none  vector = 00 }
    flags { X = 0  N = 0  Z = 0  V = 0  C = 0  T = 0  S = 1 }
}

reset-devices { via scc iwm }
```

Fresh power-on creates zeroed RAM and attaches a verified ROM image. The
new VIA releases its port pins before the CPU fetches its vectors. Use a fresh
board for power-on. Calling `cpu.reset()` alone preserves the device pins. The
first eight reads return `28 BA 61 CE 00 40 00 2A`. The first long doubles as
the ROM checksum. It lands in SSP because of the processor's reset sequence.
The boot code initially uses jumps through address registers for subroutine
returns, so it can test RAM before relying on a stack there.

## One bank of RAM, two maps

During self-test the ROM can write the RAM starting at `$600000`. Its
startup screen address `$67A700` wraps to offset `$1A700` in the 128 KiB
bank. The ROM can use the same address on a 512 KiB Macintosh. On the 128K,
the upper address lines do not select additional storage. The display and
the CPU see the very same bytes. [Apple's screen and sound address constants][hardware]

```machine
part board
map 1000000 {
    400000 = window 100000 {
        read = firmware mirror 10000
        write = discard
    }
    9FFFF8 = window 2 {
        read = scc
        write = discard
    } stride 2
    BFFFF9 = window 2 {
        read = unmapped
        write = scc
    } stride 2
    DFE1FF = window 10 {
        read = iwm offset 10 when via.diskSelect
        read = iwm
        write = iwm offset 10 when via.diskSelect
        write = iwm
    } stride 200
    EFE1FE = via stride 200
    unmapped = 00
}
```

The [512K configuration](mac-512k.md) shares this board. Only the RAM
capacity and the distance between its mirrors change.

```machine
extend components { ram = ram 20000 }
extend map {
    000000 = window 400000 {
        read = firmware mirror 10000 when via.overlay
        read = ram mirror 20000
        write = discard when via.overlay
        write = ram mirror 20000
    }
    600000 = window 200000 {
        read = ram mirror 20000 when via.overlay
        read = unmapped
        write = ram mirror 20000 when via.overlay
        write = discard
    }
}
```

The map names the documented I/O addresses used by the ROM. Successive
registers are $200 bytes apart, the VIA on the even byte lane and the IWM on
the odd lane. The IWM selects the internal connector at `$DFF5FF` and
the external one at `$DFF7FF`. VIA PA5 sets SEL, which chooses a bank of
sense signals on the selected drive. The two drives share the IWM and
spindle speed control. Each keeps its own head position, tachometer phase,
track stream, pending write and disk. Unanswered reads return a fixed zero and unanswered writes
are discarded. This boot profile omits electrical bus-hold effects, further
I/O aliases, serial data transfer and the debugger socket.

Follow the ROM through these three boundaries:

| PC | What to observe |
| --- | --- |
| `$4000F0` | After writing and checking patterns in startup RAM, the ROM takes its own `BEQ.W` to `$40026C`. A failed test can reach the Sad Mac path at `$4000F4`. |
| `$4002A8` | The ROM writes `$68` to VIA port A at `$EFFFFE`. PA4 goes low. The next low-memory access sees RAM, while instruction fetches continue in high ROM. |
| `$4004E8` | Stop **before** executing `$A002` (`_Read`). A0 points to the Sony parameter block at `$FC00`. Drive 1, driver reference −5, position mode 1, offset 0 and count $400 request the first two blocks into `$010000`. |

## From RAM to the Happy Mac

The display scans 342 rows of 64 bytes. The most significant bit of each
byte is the leftmost of eight dots, and a set bit is black. PA6 high selects
`$01A700–$01FC7F`. PA6 low selects the alternate buffer at `$012700`.
The display follows the pin even if software changes its `ScrnBase` variable
at `$0824`. At the first read request, the ROM's variable and the selected
hardware address agree. The screen shows a Happy Mac on the stippled desktop.

You can also see how the picture depends on the self-test. At `$400744`
the ROM starts reading back a twelve-byte pattern beginning `DB 6D B6 DB`
at `$600000`. Flip bit 0 of the first byte in a separate snapshot and resume.
The same ROM now takes the Sad Mac path at `$4000F4`. The boot acceptance
runs both paths from that point.

### One raster for display, sound and vertical blank

A line lasts 352 clocks at 7.8336 MHz. Each of the 370 lines supplies one
sound-buffer word, including the 28 lines of vertical blank. The model
starts at visible row zero. At each line ending it fetches that row's
speaker sample and disk-speed byte. Entering row 342 pulses the
[VIA](../../components/devices/specifications/mac-via.md) CA1 input.
This gives 22,254.55 samples per second and 60.15 vertical blanks per second.
[Apple’s Macintosh Hardware, screen and sound timing][hardware]

```device
device "mac-raster"

state {
  register LINE: 16
  register PHASE: 16
}

source clockHz "Processor clock periods per second" : 32 {
  return u32(7833600)
}
source clocksPerLine "Processor clocks per horizontal scan" : 16 {
  return u16(352)
}
source visibleLines "The vertical blank begins after the last visible row" : 16 {
  return u16(342)
}
source frameLines "Sound continues through the blank lines" : 16 {
  return u16(370)
}
source clocksPerE "One VIA E period in processor clocks" : 16 {
  return u16(10)
}
source line "Current scanline" : 16 {
  row = register LINE
  return row
}
source phase "Clocks elapsed within this scanline" : 16 {
  elapsed = register PHASE
  return elapsed
}
source validState "The beam lies within the frame" : flag {
  row = source line()
  elapsed = source phase()
  lines = source frameLines()
  clocks = source clocksPerLine()
  return and(lessThan(row, lines, unsigned), lessThan(elapsed, clocks, unsigned))
}
action powerOn "Begin the first visible line" {
  LINE <- u16(0)
  PHASE <- u16(0)
}
action tick "Advance one VIA E period, carrying the fraction into the next line" {
  elapsed = source phase()
  period = source clocksPerE()
  clocks = source clocksPerLine()
  total = add(elapsed, period)
  PHASE <- total
  when not(lessThan(total, clocks, unsigned)) {
    PHASE <- subtract(total, clocks)
    row = source line()
    nextRow = add(row, u16(1))
    lines = source frameLines()
    LINE <- select(equal(nextRow, lines), u16(0), nextRow)
  }
}

interface MacRaster {
  size 1
  initialize powerOn
  reset powerOn
  validate validState
  input tick
  view line
  view phase
  view clockHz
  view clocksPerLine
  view clocksPerE
  view frameLines
  view visibleLines
}
```

The [board runtime](mac-128k/board.ts) advances one E period per execution
boundary. It presents CA1 before the CPU samples interrupts on that boundary.
One frame takes 13,024 E periods. The ROM polls CA1 early in startup and
later enables level-1 interrupts. A checkpoint keeps the row and the clocks
already spent on it, so restoring partway through a line preserves both
the next sample and the next interrupt. The [timing test](../../../tests/machines/68000/mac-128k-sound.test.ts)
checks this four processor clocks before vertical blank.
This model approximates 68000 instruction duration. Pausing, drawing a
browser frame and muting the speaker leave the raster phase alone.

The ROM has already programmed the [IWM](../../components/devices/specifications/mac-iwm.md)
when it reaches the stop. The test runs with only the ROM attached. It
compares all 21,888 screen bytes and the decoded 512 × 342 dots with the
pinned reference at the same PC. It also checks the request while its trap
is still the next instruction. The [reference audit](../../../docs/machines/mac-128k.md)
describes what the other emulator does when it executes that trap.

## From the Sony driver to the boot blocks

At `$4004E8` the ROM executes `_Read`. The 68000 takes the line-A
exception to `$401018`. The trap dispatcher calls the Device Manager at
`$4013BA`, which uses driver reference −5 to reach the ROM's Sony driver.
Its parameter block at `$FC00` asks for two consecutive 512-byte blocks.
The following points are observable on the original 64 KiB ROM with
`system1.img` mounted in the internal drive.

| Guest PC | What crosses the bus |
| --- | --- |
| `$401B9E` | Read IWM status at `$DFFDFF`. Bit 7 carries the sense signal selected by CA2:CA0 and VIA PA5. The driver uses this routine to test whether the disk is inserted. |
| `$401F9C`, `$401FBC` | With TACH selected on that same status bit, wait for low and high. At `$401F72` the ROM reads the high byte of VIA Timer 2, then the low byte at `$401F76`, to measure elapsed time. |
| `$4020E8` | Poll the lower-head data register at `$DFF9FF` for the address mark `D5 AA 96`. The following field identifies the track and sector. |
| `$40218A`, `$4021A4` | Find the data mark `D5 AA AD`, then read the sector number again. The two accepted fields begin with encoded sector bytes `$96` and `$97` (sectors 0 and 1). |
| `$402236`, `$40224A`, `$402266` | The ROM translates the GCR groups, updates its running checksum and stores decoded bytes through `(A0)+`. Block 0 fills `$010000–$0101FF`. Block 1 fills `$010200–$0103FF`. |
| `$4004EA`, `$400546` | The completed request returns zero in D0 and `ioResult`, with `ioActCount = $400`. The ROM branches to its check for the `LK` signature (`$4C4B`). |
| `$010002` | The disk supplies `60 00 00 86` (`BRA.W`). Its destination is `$01008A`, the first instruction of boot-block startup. |

The physical head streams a repeating track. The [Sony drive](../../components/devices/specifications/sony-400k.md)
describes how the raw image becomes address fields, tagged sectors and checksums.
The board advances the VIA timer and spindle feedback by one E clock per
execution boundary. The drive supplies one ready byte for each read with
the lower head selected. This gives repeatable driver behaviour with
instruction-level timing.

### With the drive empty

The same ROM call takes the same trap. Drive 1 reports no disk, and the
Sony driver returns −65 (`$FFBF`) with zero bytes transferred. The branch
at `$4004EA` falls through to `$4004EE`. After its delay loop at
`$400530`, the ROM tries drive 2, gets −64 (`$FFC0`) for the absent
external drive, and tries drive 1 again. The destination buffer retains its
original contents throughout all three requests.

## Mounting System Disk

The boot blocks have given the processor code to execute. To open files by
name, that code first asks the ROM File Manager to mount drive 1. There are
two parameter blocks to follow. The boot code passes its mount request on
the stack. The File Manager makes a separate read request for the Macintosh
File System (MFS) master directory block, logical block 2.

| Guest PC | What to inspect on a cold boot of `system1.img` |
| --- | --- |
| `$01016C` | `_MountVol` (`$A00F`) takes the line-A vector to `$401018`. A0 points to the caller’s parameter block at `$00FBCA`, with drive 1 at offset 22. The dispatcher reaches the ROM mount routine at `$4039B8`. |
| `$4045E4` | The File Manager calls `_Read` (`$A402`) with its own parameter block at `$0003A4`. It requests 512 bytes from disk offset `$400` into `$00122C`. At `$4021A4` the Sony driver reads `$9A` from the IWM, the GCR code for sector 2. |
| `$403A1E` | Inspect `(A5)` before the ROM compares its first word with `$D2D7`. All 512 bytes at `$00122C–$00142B` match image offsets `$400–$5FF`. Later reads reuse this buffer. |
| `$403A3A` | `MOVE.W (A1)+,(A0)+` copies 32 words from the master directory block into the volume control block (VCB) at A2 + 8. In this run A2 is `$0011BC`. The signature lands at `$0011C4` and the length-prefixed name at `$0011E8`. |
| `$01016E` | The trap returns with D0 and `ioResult` both zero. The caller’s `ioVRefNum` now holds −1, the reference for the mounted volume. The boot code continues at `$010172`. |

The VCB outlives the disk buffer. The ROM copies the 587-byte allocation map
from the remainder of block 2 and the start of block 3, then scans the
directory. On return, the default-volume pointer at `$0352` and both links in
the volume queue (`$0358` and `$035C`) point to the same VCB. Follow any of
them and inspect offset 8 for `$D2D7`, then offset 44 for `$0B` followed by
the eleven characters of **System Disk**.

Changing just the signature to `$D2D6` in a copy of the image still gives
a successful 512-byte read. This time the comparison at `$403A1E` fails,
the ROM returns error −57 (`$FFC7`), the volume queue stays empty, and the
boot code takes its error branch to `$01031A`.

## Opening the System resource fork

The boot code calls `_InitResources` (`$A995`) at `$0101C6`. The Resource
Manager needs the `System` file’s resource fork, which holds resources such
as fonts and menus. The boot blocks supplied the length-prefixed file name
at `$01000A` and copied it to `$0AD8`. The ROM can now ask the File Manager
to open that name on the default volume.

| Guest PC | What to inspect |
| --- | --- |
| `$40D86A` | `_OpenRF` receives A0 = `$00FBBE`. The name pointer at offset 18 leads to `06 53 79 73 74 65 6D` (System). Volume reference zero requests the default volume. |
| `$403F38` | The directory search has taken the equal-name branch at `$404362` and returned the matching entry in A5 = `$001266`. Block 4 is already in RAM at `$00122C` from the earlier lookup for `StartUpScreen`. The entry lies at offset `$3A` in that block (image `$083A`), and records allocation block 12 and length 137,728 for the resource fork. |
| `$40D86C` | `_OpenRF` has returned. Both D0 and `ioResult` are zero, and `ioRefNum` at parameter-block offset 24 is **2**. Add that reference to the file control block table base (`$00104A`) to find the open record at `$00104C`. It contains the fork’s starting block and length. |
| `$40DEEA` | The Resource Manager calls `_Read` with file reference 2, fork offset zero, count 16 and destination `$00177A`. The File Manager issues a 512-byte Sony read at `$4045E4`. |
| `$404780` | The sector buffer now contains disk block 36. `_BlockMove` copies its first 16 bytes from `$00122C` to `$00177A`. At `$40DEEC` the file read reports 16 bytes transferred. |

The volume’s allocation area begins at disk block 16. Each allocation block
holds two 512-byte sectors, and MFS numbers allocation blocks starting at 2.
So allocation block 12 starts at disk block `16 + (12 − 2) × 2 = 36`,
or byte offset `$4800` in `system1.img`.

At `$40DEEC`, RAM `$00177A–$001789` matches image `$4800–$480F` byte
for byte. Its four big-endian longs describe the layout of the fork.

| RAM address | Bytes | Meaning |
| --- | --- | --- |
| `$00177A` | `00 00 01 00` | Resource data starts at fork offset `$100`. |
| `$00177E` | `00 02 12 00` | Resource map starts at fork offset `$21200`. |
| `$001782` | `00 02 11 00` | Resource data length is `$21100` bytes. |
| `$001786` | `00 00 06 EA` | Resource map length is `$6EA` bytes. |

To see the disk side in the laboratory, insert `system1.img` and choose
**Media → Inspect files**. Select **System**, **Resource**, offset `$0000`
and **16** bytes. The header starts in allocation block 12, sector 36.
Now select type **INIT**, ID **0**. Choose **Type entry** to inspect the
eight map bytes at fork offset `$212DE` (`49 4E 49 54 00 02 06 0A`).
**Reference** opens the ID’s twelve-byte record at `$21826`. **Payload**
returns to the resource data at `$0104`, just after its four-byte length.
These offsets are measured in the logical fork, so the same controls work
when the allocation chain is fragmented. [Apple’s resource map layout](https://vintageapple.org/inside_o/pdf/Inside_Macintosh_Volume_I_1985.pdf#page=142)

The Resource Manager uses this header to read the map. When `_InitResources`
returns to the boot code at `$0101C8`, the Pascal result word on the stack
at `$00FBF8` holds the same file reference, 2.

### Welcome to Macintosh

The ROM draws a greeting before Finder starts. Run to **Draw the welcome
message** with `system1.img` mounted. The pointer on the stack is
`$A00016E6`. The 68000 places its low 24 bits on the address bus, so
the **text** link opens RAM at `$0016E6`. Read the 21 bytes ending
with the full stop.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Draw the welcome message | ROM | `$400A24` | `A8 85` | — | Follow the 21 bytes at RAM $0016E6. Step over _DrawText to see the greeting and the final pen position. |

At this point `CurA5` at `$0904` still holds `$FFFFFFFF`. Follow the
live A5 register instead. RAM at `$00FBB8` points to `$00FBB4`, which
holds the drawing port address `$00FA62`. **Step over** returns to
`$400A26`. The pen at `$00FA92` moves from (192,108) to (345,108)
and 508 dots change on screen.

## Executing the first System startup resource

At `$01026E` the boot code calls `_GetResource('INIT', 0)` (`$A9A0`).
The System file stores several startup routines under the four-character
type `INIT`. The word at the top of the stack selects ID 0. Immediately
above it are the four type bytes (`49 4E 49 54`) and a four-byte slot
where the ROM will return a handle.

| Guest PC | Following the lookup on System Disk |
| --- | --- |
| `$40DC82` | A4 holds the map handle `$000B98`. Dereferencing it gives the map at `$0032AA`. Its file reference is 2 and its type list begins at map offset `$1C`, or `$0032C6`. |
| `$40DCC8` | The ROM compares four type bytes at a time. The matching entry at `$003388` reads `49 4E 49 54 00 02 06 0A`. The count field stores two for three resources. Add `$060A` to the **start of the type list** to reach the first reference at `$0038D0`. |
| `$40DCB6` | The first reference matches ID 0. Its twelve bytes are `00 00 FF FF 50 00 00 00 00 00 00 00`. After the ID come the name offset (`$FFFF` means unnamed), the attributes (`$50`), a three-byte offset of zero into the resource data, and an empty four-byte handle field. The same record begins at image offset `$26026`. |
| `$40DE1E` | The ROM has read the length prefix at fork offset `$100` (image `$4900`), allocated 650 bytes and received handle `$000B94`. It writes that handle to the reference at `$0038D8`. |
| `$40DEEA` | For the payload, the file read requests `$28A` bytes starting at fork offset `$104`, with destination `$0023FE`. On return at `$40DEEC`, all 650 bytes in RAM through `$002687` match image offsets `$4904–$4B8D`. |

The boot code needs a second dereference to call the routine. At `$010270`
it copies the returned handle from `$00FBFC` into D7. That handle points
to a *master pointer* whose high byte records heap flags. At this point
the pointer contains `$A00023FE`. The `_DetachResource` call at `$010276`
clears the map’s handle field and the resource bit in the master pointer.
The block stays locked, so the pointer now reads `$800023FE`. The 68000
uses its low 24 bits to address the bus.

### Follow a resource handle from the stack to disk

With `system1.img` mounted, choose **Fresh power-on**. Leave **Stop on
this trap** off and run to **Look up a startup resource**. The
ROM has already used `_GetResource` for several other types. This stop
takes you straight to the boot loop. Check `theType` and `theID`, then
choose **Step over**. The dispatcher has overwritten the four type bytes
with the return address. Disassembly remembers the pair from entry.

Follow the links from result slot `$00FBFC` to handle `$000B94` and
data `$0023FE`. Before stepping again, choose **Compare with disk**.
**MFS disk** opens **System → Resource → INIT → 0** and compares all
650 payload bytes, including those in the next disk sector.

How does the lab know which file to open? Two files can both have a
resource with the same type and ID. Starting at `TopMapHndl` (`$0A50`),
the lab follows the open maps. Each map holds the next map handle at +16
and a file reference at +20. Adding the reference to the table address
at `$034E` gives the file control block. The lab checks the file number,
fork start and length against the mounted volume, then checks the handle
in the live copy of the resource reference. Here the longword at
`$0038D8` holds the same `$000B94` as the stack.

Repeat **Run to stop** and **Step over** for IDs 1, 2 and 3. ID 3
returns `NIL`. There is no master pointer to follow. Continue to
**Look up Finder CODE 0** to see a handle from a different file.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Look up a startup resource | RAM | `$01026E` | `A9 A0` | — | Check the signed ID at RAM $00FBF6 and the four bytes of INIT at RAM $00FBF8. Step over to see the handle or NIL. |
| Return from startup GetResource | RAM | `$010270` | `2E 17` | — | On the first return, RAM $00FBFC holds handle $000B94. Inspect RAM $000B94 for the tagged master pointer, then RAM $0023FE for INIT 0. Step to copy the handle into D7. |

| Guest PC | Transfer of control |
| --- | --- |
| `$010278`, `$01027A` | `MOVEA.L D7,A0` puts the handle in A0. `MOVEA.L (A0),A0` follows it to `$800023FE`. |
| `$01027C` | `JSR (A0)` pushes return address `$01027E` at `$00FBFC`. The new PC is `$800023FE` and the first instruction comes from physical RAM at `$0023FE`. |
| `$0023FE` (physical) | The resource begins with `60 00 02 7E` (`BRA.W`). The displacement is relative to the extension word at `$002400`, so the next fetch is at `$00267E`, offset `$280` within the loaded code. The stacked return address is still in place. |

## What the INIT loop installs

The branch at the start of each of the three resources jumps over its body
to a ten-byte installer at the end. The installer uses `LEA` to take the
address of the body (entry + 4), writes that address to a longword in low
memory, then executes `RTS`. The installed pointer retains the lock bit
in its high byte. Apple identifies the three low-memory locations in its
[table of Macintosh globals][globals].

| ID | Payload in `system1.img` | Entry in physical RAM | Installer’s `MOVE.L A0` (physical PC) | Low-memory result |
| --- | --- | --- | --- | --- |
| 0 | `$4904` · 650 bytes | `$0023FE` | `$002682` | `$029E` (`Key1Trans`) receives `$80002402`, the keyboard translation routine. |
| 1 | `$4B92` · 100 bytes | `$001688` | `$0016E6` | `$02A2` (`Key2Trans`) receives `$8000168C`, the numeric keypad translation routine. It selects one of two byte tables and indexes it with the low five bits of D2. |
| 2 | `$4BFA` · 870 bytes | `$002692` | `$0029F2` | `$02BA` (`DSAlertTab`) receives `$80002696`, the system error alert table. Its body starts with the word `$0015` and contains the text “Sorry... A serious system error has occurred.” |

Each `RTS` returns to `$01027E`. The boot code follows the handle in D7
back to the resource entry and loads D0 with `$4E71`, the opcode for
`NOP`. At `$010286` and `$010288`, two `MOVE.W D0,(A0)+` instructions
overwrite the opening branch and its displacement. For `INIT` 0, the
words at `$0023FE` and `$002400` change from `6000 027E` to `4E71 4E71`.
The keyboard translator begins at the very next word, `$002402`. For all
three resources, the bytes from entry + 4 to the end still match the disk
image when the loop finishes.

The boot code tries every ID through 31. For each ID from 3 through 31,
`_GetResource` returns a zero handle at `$00FBFC`. The `BEQ` at
`$010272` takes the skip path to `$0102D8`, which discards the four-byte
result and rejoins the loop at `$01028A`. After ID 31 the increment leaves
D6 at 32. The `BLT` at `$010290` falls through to **`$010292`** with
A7 back at `$00FC00` and all three installed pointers intact.

## Launching Finder

The boot blocks contain two Pascal strings spelling `Finder`. At
`$0102B8` the boot code puts the address of the first candidate,
`$01005A`, in A3. The file lookup and the branch on its result tell us
which name actually reaches the launcher.

| Guest PC | What to inspect on a cold boot of `system1.img` |
| --- | --- |
| `$010330` | `_GetFileInfo` (`$A00C`) receives A0 = `$00FBAC`. Its name pointer at offset 18 is `$01005A`. |
| `$40439E` | The successful directory search leaves A5 at `$0012A0`, offset `$74` in cached disk block 4. The entry at image offset `$0874` names Finder, file number 3, with type `FNDR`, creator `MACS` and a 45,568-byte resource fork starting at allocation block 147. |
| `$0102BE` | The lookup returned zero. `BEQ` goes directly to `$0102C8`, skipping the second candidate at `$01001A`. |
| `$0102D0` | `_Launch` (`$A9F2`) takes A0 = A7 = `$00FBF6`. The block holds the selected name pointer followed by six zero bytes (`00 01 00 5A 00 00 00 00 00 00`). The trap enters the ROM through `$401018`. |
| `$404C98` | The ROM has copied the name to `CurApName` at `$0910` and passes that address to `_OpenResFile`. Its `_OpenRF` call finds the same MFS entry and returns file reference 32 (`$0020`). On this volume the fork begins at image offset `$26400`. |

### From two CODE resources to the first instruction

Two resources supply the startup path. `CODE` 0 describes the application’s
jump table. `CODE` 1 contains the first routines reached through that table
and arrives in RAM first.

| Resource | When it is read | Fork offset | Image offset | Destination and size |
| --- | --- | --- | --- | --- |
| `CODE` 1 | Its map entry has attributes `$34`, including preload. The Resource Manager reads it while opening Finder. | `$02B8` | `$266B8` | `$004E44`, 3,704 bytes |
| `CODE` 0 | After the open returns, the launcher requests `_GetResource('CODE', 0)` at `$404BB4`. | `$0104` | `$26504` | `$0079E0`, 432 bytes |

Both buffers match the disk byte for byte at the return from the ROM file
read (`$40DEEC`). The first 16 bytes of `CODE` 0 give the space to
reserve above and below A5 (`$1C0` and `$9BE`), the jump-table size
(`$1A0`), and its offset from A5 (`$20`). The ROM sets A5 to `$01A540`.
At `$404CEC`, `_BlockMove` copies the remaining 416 bytes to `$01A560`.

In **MFS disk**, select **Finder → Resource → CODE**. Select IDs **0**
and **1** to see the two payloads above. The same map also lists **2**
(710 bytes at image `$27534`) and **3** (32,298 bytes at `$277FE`).
Run to **Look up Finder CODE 0**. Check `'CODE'` and ID 0, then choose
**Step over**. The result at `$01A6F8` is handle `$004D94`. Its master
pointer is `$600079E0`, so the data starts at `$0079E0`. Choose
**Compare with disk** to check all 432 bytes against Finder’s resource
fork before the launcher consumes the result. Save a checkpoint here
as **Finder before the jump table**.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect | Disk bytes |
| --- | --- | --- | --- | --- | --- | --- |
| Look up Finder CODE 0 | ROM | `$404BB4` | `A9 A0` | Finder | Inspect the type at RAM $01A6F4 and the ID at RAM $01A6F2. Step over to see the returned handle. | Finder / `CODE 0 +$0000` |
| Return from Finder CODE lookup | ROM | `$404BB6` | `20 5F` | Finder | On launch, the stack holds the handle for CODE 0. Compare it with the selected resource before stepping the MOVEA.L (A7)+,A0. | Finder / `CODE 0 +$0000` |
| Push the Finder segment ID | RAM | `$01A562` | `3F 3C 00 01` | Finder | Compare the eight-byte entry at RAM $01A560 with CODE 0 on disk. The PC is two bytes into the entry. MOVE.W pushes segment ID 1, then _LoadSeg patches the table. | Finder / `CODE 0 +$0010` |
| Jump into Finder CODE 1 | RAM | `$01A562` | `4E F9 00 00 4E 48` | Finder | Read the patched entry at RAM $01A560. Compare its destination at RAM $004E48 with CODE 1 on disk, then step the JMP. | Finder / `CODE 1 +$0004` |

From the checkpoint, run to **Push the Finder segment ID** and then **Jump
into Finder CODE 1**. Open the same Memory link at each stop to see what
changed. To replay the patch in one run, restore that checkpoint and run
straight to **Jump into Finder CODE 1**. The first visit passes through
because the entry still contains the push instruction.

1. **Execute the first jump-table entry.** At `$404D0C`, `JSR (A3)`
   enters the table two bytes past its start. The first Finder-supplied
   instruction is `MOVE.W #1,-(SP)` at `$01A562` (image `$26516`).
   It pushes the segment ID. The next word, `$A9F0`, calls `_LoadSeg`.
2. **Patch the table.** The ROM obtains the existing `CODE` 1 handle,
   `$004E1C`. The segment’s first four bytes, `00 00 00 18`, specify
   jump-table offset zero and 24 entries. The ROM rewrites those entries.
   The first changes from `00 00 3F 3C 00 01 A9 F0` to
   `00 01 4E F9 00 00 4E 48`. When the loader returns to `$01A562`,
   the instruction there is now `JMP $004E48`.
3. **Execute the first instruction in the segment.** The 68000 fetches
   `4E BA 0E 5C` at `$004E48`, four bytes into `CODE` 1, matching
   image offset `$266BC`. This PC-relative `JSR` pushes `$004E4C`
   and enters Finder’s subroutine at `$005CA6`.

### Following a handle through the heap

How can Finder keep using a menu if the Memory Manager moves it? Start
with the internal `system1.img` and an empty external drive. Run to
**Return from Finder CODE lookup** and save **Finder before the jump
table**. Open **Heap** from Disassembly. The block list shows physical
RAM while paused. Each underlined address opens **Memory**.

Choose **Application**. The first 52 bytes at the zone base describe
the heap. The first longword points to the trailer. Between those two
records the inspector walks from one header to the next by adding each
block's physical size. This includes the eight-byte header and any
unused bytes at the end. At this stop the application zone at `$004D00`
has 38 blocks with 356 bytes free. Switch to **System** to see a
separate zone at `$000B00`. The two zone pointers live at `$02AA`
and `$02A6` respectively. `TheZone` at `$0118` tells us which is current.
[Inside Macintosh, Volume II, Memory Manager data structures][heap-layout]

The strip above the table runs from low addresses to high. Each band
represents a block, sized by the space it occupies. Green marks free
space, blue marks relocatable blocks and grey marks fixed blocks.
Click a band to find its row. Gold marks the resource you are following.

In **Follow**, select **Finder / CODE 0**, then **Finder / CODE 1**.
You can also select a resource in **MFS disk** and choose **Follow in
Heap**. The inspector checks the open file's drive and file number.
The Resource Manager's live map holds the handle in a four-byte slot.
Read the master pointer at that handle. Its low 24 bits give the data
address. In its high byte, `$80` locks the block, `$40` marks it
purgeable and `$20` marks a resource. A lock keeps a purgeable block
in place while the lock is held.

| Resource | Map slot | Handle | Master pointer | Block header | Data | Data bytes |
| --- | --- | --- | --- | --- | --- | ---: |
| `CODE` 0 | `$005FB4` | `$004D94` | `$600079E0` | `$0079D8` | `$0079E0` | 432 |
| `CODE` 1 | `$005FC0` | `$004E1C` | `$E0004E44` | `$004E3C` | `$004E44` | 3,704 |

Try reading the chain backwards. The second longword of the `CODE` 0
header is `$00000094`. Add it to the zone base to recover handle
`$004D94`. Follow **Finder / CODE 0**, select **History** and check
**Move** under **Stop on**. Run to **Push the Finder segment ID**.
The launcher has copied the jump table and released `CODE` 0. The free
count has risen by 440 bytes. Why didn't the move stop fire?

At `$403286` the ROM writes `$004D90` into the old handle. That address
links free master pointers. A move requires a new relocatable block whose
header points back to the same handle. History keeps the last valid
pointer and records **Released** when `CLR.L 8(A2)` at `$40E026` clears
map slot `$005FB4`. Later writes to the recycled handle belong to another
allocation. A **Purged** entry means the slot still holds the handle but
its data address has become zero.

Now follow **Finder / MENU 2**, the File menu. The same 125 bytes
occupy two locations briefly during startup. The physical block takes
134 bytes, including one unused byte after the menu. The disk links
below open the original menu in **MFS disk**.

Check **Move** for the menu. Restore **Finder
before the jump table** and choose **Run**. Execution pauses just after
`$4033B4`. In **History**, compare the two data addresses, `$005D24`
and `$007A40`. Both lead to the same 125 bytes at this instant. Choose
**Step** once. The next **Flags** entry restores the resource bit without
moving the menu again.

Keep choosing **Run** to see a different order during compaction. On
the sixth move, `MOVE.L A4,(A3)` at `$403094` redirects the handle from
`$00F218` to `$00E9CE` **before** copying the block. The stop waits until
`$403496` copies the header that confirms the move. History still names
the instruction that wrote the pointer. Uncheck the move stop and
restore the checkpoint before trying the stops below.

History keeps the latest 64 changes to the selected resource, newest
first. Its links open the current contents of RAM at the recorded
addresses. Changing resources starts a new history. Restoring a checkpoint
starts a new history too, keeping the selection and stops if the same
resource is present. The inspector checks the live map and destination
header after relevant instructions. It can miss a move if the map is
unreadable or the header never points back to the handle.

To see why the Resource Manager keeps an empty handle, follow
[MacPaint's title through a purge and reload](#purging-and-reloading-macpaints-title).

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect | Disk bytes |
| --- | --- | --- | --- | --- | --- | --- |
| Before moving the File menu | ROM | `$403388` | `08 92 00 06` | Finder, `A2 = $004E10`, `RAM long $004E10 = $20005D24` | In Heap follow Finder / MENU 2. Its handle at RAM $004E10 points to RAM $005D24. | Finder / `MENU 2 +$0000` |
| Redirect the File menu handle | ROM | `$4033B4` | `24 89` | Finder, `A2 = $004E10`, `RAM long $004E10 = $20005D24` | The new header at RAM $007A38 already names the handle. Step twice to redirect the master pointer and restore the resource flag. | Finder / `MENU 2 +$0000` |
| Free the old File menu block | ROM | `$4033BC` | `70 00` | Finder, `A2 = $004E10`, `RAM long $004E10 = $20007A40` | The old header at RAM $005D1C now marks a free block. Follow the same handle to RAM $007A40. | Finder / `MENU 2 +$0000` |
| Inspect Finder's loaded segments | RAM | `$00E2AE` | `A9 37` | Finder | Follow CODE 1, 2 and 3 in Heap just before Finder draws the menu bar. | Finder / `CODE 3 +$0000` |

At **Redirect the File menu handle**, Heap reports a pointer mismatch.
The new header identifies the handle, but the master still points to
the old bytes. `MOVE.L A1,(A2)` writes `$00007A40` at `$004E10`.
The next instruction, `MOVE.B D1,(A2)`, restores the high byte to
give `$20007A40`. The map slot at `$005F6C` holds `$004E10` throughout.
This is a relocation. The menu remains available through the same handle.
At **Free the old File menu block** the old bytes can still be read,
but their block is available for reuse.

To catch the store yourself, add a **ROM** breakpoint at `$4033B4`.
Restore **Finder before the jump table** and choose **Run**. Check A2
each time the ROM pauses at `MOVE.L A1,(A2)`. The first two visits move
`FNDR` 0 (`$004E18`) and `MENU` 1 (`$004E14`). On the third visit A2
holds the File menu handle `$004E10`.

To skip straight to that third visit, **Edit** the breakpoint. Choose
**A2** under **When**, enter `$004E10` under **Equals** and click **Set
breakpoint**. Restore **Finder before the jump table** and choose **Run**
once. A1 holds `$007A40`, but the master pointer in **Heap** still reads
`$20005D24`. Step twice to see it change, then disable the breakpoint.

To catch the write from the other end, select `$004E12` in **Memory**
and enable **Watch writes**. Restore **Finder before the
jump table** and choose **Run**. The watch catches `$5D` changing to
`$7A` at `$4033B4`. The watch leaves you just after the store. Step
once to see the resource flag return and turn off the watch.

Continue to **Inspect Finder's loaded segments**. `CODE` 1 is still at
`$004E44`. `CODE` 2 and 3 now have handles `$00624C` and `$006250`,
with data at `$00E092` and `$006260`. All three match their on-disk
payloads byte for byte.

## Finder’s first desktop rectangle

Finder calls `_InitGraf` at `$004E9A`, `_InitFonts` at `$004E9C` and
`_InitWindows` at `$004E9E`. Watching the selected video page from
`_InitGraf` onward shows when initialization first leaves a visible mark.
The Window Manager calls QuickDraw’s `_PaintRect` to paint the top twelve
scanlines black. The existing dither makes the first store visible.

With System Disk mounted, choose **Fresh power-on**, then run to
**Paint the top of the desktop**. The pen preview is solid black.
Choose **Regions** beside `r` and compare (5,0) with (5,12).
**Step over** returns just after QuickDraw finishes this rectangle.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Paint the top of the desktop | ROM | `$40BC76` | `A8 A2` | Finder | _PaintRect takes its rectangle from RAM $0009FA and its pen pattern from the drawing port at RAM $005CC4. |

| Guest PC | What to inspect |
| --- | --- |
| `$40BC76` | At `_PaintRect` (`$A8A2`), the longword on the stack points to a QuickDraw rectangle at `$09FA`. Its four words give top 0, left 0, bottom 12, right 512. The bottom and right coordinates are exclusive. No screen pixel has changed yet. |
| `$40763E` | `MOVE.W D0,(A5)+` (`$3AC0`) writes `$FFFF` over `$FAAA` at `$01A700`, the first word of the active framebuffer. A5 advances to `$01A702`. |
| `$407640` | Pixel **(5,0)** is the first changed dot from the left. The display reads each byte most significant bit first. For x = 5 the mask is `$04`. It was clear in `$FA` (white) and is set in `$FF` (black). The same word store turns five other white dots black. |
| `$40BC78` | On return from `_PaintRect`, all 6,144 pixels in rows 0–11 are black. The call changed 3,060 dots and preserved every row below the rectangle. |

The [reference comparison](../../../docs/machines/mac-128k.md#comparing-the-first-desktop-rectangle)
follows the same ROM store and compares both renderers at these three boundaries.

## Drawing the Finder desktop

The black strips along the top and bottom of the screen are temporary.
Still inside `_InitWindows`, the ROM calls `_FillRoundRect` at `$40BC90`.
Its rectangle spans the whole 512 × 342 screen, with 16 × 16 corner ovals.
The eight bytes at `$0A3C` alternate `$AA` and `$55`. Moving down one row
reverses the black and white dots, giving the desktop its grey appearance.
On return at `$40BC92`, all 28,897 pixels that differed between the two
emulators at `_InitGraf` agree.

### From menu titles to icon labels

The Menu Manager first draws an empty bar during `_InitMenus`. Once Finder
has installed its menus, it calls `_DrawMenuBar` (`$A937`) at `$00E2AE`.
The 68000 enters the ROM trap dispatcher at `$401018`.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Draw a menu title | ROM | `$40C91C` | `A8 84` | Finder | The first string holds $14, the Apple menu glyph. Step over _DrawString to see the pen advance. Run to this stop again for File. |
| Draw an icon label | ROM | `$40F7C8` | `A8 85` | Finder | Compare textBuf, firstByte and byteCount with the text in Memory. Step over _DrawText to see the label appear. |

From **Paint the top of the desktop**, run to **Draw a menu title**.
Step over the first call, then repeat for the other four. At **File**,
open `s` at `$0111F8` and compare it with **text** at `$0111F9`.
The first black dot of the F lies to the right of the starting pen.
The pen also leaves room after the last letter.

| Menu title | Pen before | Pen after | Dots changed |
| --- | --- | --- | --- |
| Apple glyph (`$14`) | (18,14) | (29,14) | 63 |
| File | (42,14) | (65,14) | 84 |
| Edit | (78,14) | (103,14) | 96 |
| View | (116,14) | (148,14) | 121 |
| Special | (161,14) | (207,14) | 167 |

At `$00E2B0` the five calls account for all 531 changed pixels in the
menu bar. Filter **Trap History** to `_DrawString` to compare them.

Finder draws the icons and their labels in separate operations. Break on
the bitmap copy and the text call to see which object Finder is drawing.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Copy the icon bits | RAM | `$00CD82` | `A8 EC` | Finder | Compare srcBits and dstBits. Step over _CopyBits, then run to this stop again for the next transfer. |

After the last menu title, run to **Copy the icon bits** twice, stepping
over each call. Stop at **Draw an icon label** and step over it. Then
return to **Copy the icon bits** for the third pass. Step over it and
filter **Trap History** to `_CopyBits`. Finder reuses the same source
bitmap record. The base address reveals which image it described each time.

| System Disk pass | Source in RAM | Mode | Dots changed |
| --- | --- | --- | --- |
| Clear the silhouette | `$0120F0` | `srcBic` (3) | 508 |
| Draw the icon | `$012070` | `srcOr` (1) | 301 |
| Highlight the selection | `$0120F0` | `srcXor` (2) | 1,015 |

The silhouette is itself the source in the first and third passes.
`maskRgn` is `NIL` in all three. Each source row spans four bytes.
The destination starts at screen address `$01AE39` (row 28, byte 57)
and advances 64 bytes per row. Select **Regions** beside `dstRect` to
see the 32 × 32 destination on screen.

Switch the filter to `_DrawText` to see the label between the second
and third passes. The first call reads 11 bytes starting at `$012F1E`.
Here `firstByte` is zero, so the pointer and the text links lead to the
same byte, `$53` for S. Run to **Draw an icon label** twice more and
step over each call. The last call uses a different buffer to draw the
same label in the same place.

| Icon label | Text in RAM | Byte count | Pen before | Pen after | Dots changed |
| --- | --- | --- | --- | --- | --- |
| System Disk | `$012F1E` | 11 | (444,70) | (500,70) | 121 |
| Trash | `$00ED5C` | 5 | (459,326) | (485,326) | 54 |
| System Disk | `$0106F2` | 11 | (444,70) | (500,70) | 121 |

| Guest PC | What to inspect |
| --- | --- |
| `$00CD82` | At `_CopyBits`, the word at SP + 4 gives the transfer mode. The pointer at SP + 6 leads to the destination rectangle. Each icon is 32 × 32, with its top-left corner at (456,28) for System Disk or (456,284) for Trash. Mode 3 clears the silhouette with its mask. Mode 1 draws the icon into that space. |
| `$40F7C8` | At `_DrawText`, the stack holds a byte count, a starting index and a text pointer. Reading the indicated bytes gives **System Disk**, then **Trash**, then **System Disk** as Finder redraws the selected disk. |
| `$00CD84` | After each System Disk label, Finder makes one more `_CopyBits` call in mode 2 (XOR) to highlight the icon. The return from the second highlight is the comparison point for the finished desktop. |

The complete desktop, including the pointer at the upper left, matches the
reference at that return. The [desktop comparison](../../../docs/machines/mac-128k.md#comparing-the-finder-desktop)
gives the corresponding breakpoints in both emulators.

### Two disks on the desktop

In **Media**, load `mac128.rom`. Insert `system1.img` in the internal
drive and [`write-paint.img`](#drawing-a-pencil-stroke-in-macpaint) in the
external drive. Leave both write-protected. Choose **Fresh power-on** and
run to the stops below. You can also run straight to **See both disks in
Finder**. Keep the pointer outside the Macintosh screen until it stops.

The Macintosh boots from drive 1. At Finder’s first event poll only
**System Disk** and **Trash** are visible. The Sony driver has a periodic
task on the vertical blank queue. After the internal drive winds down,
that task checks drive 2. At `$401E5E`, `A0 = $DFE1FF` and the index in
D0 is `$1600`. The resulting read at `$DFF7FF` selects the external
connector. The driver finds a disk and posts event 7 at `$40202E`.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Read the external volume | ROM | `$403A1E` | `0C 55 D2 D7` | Finder, `A5 = $002A0A` | Compare RAM $002A0A with block 2 of Write/Paint. The first word is the MFS signature. |
| Receive the disk event | RAM | `$006572` | `2F 2E FF FA` | Finder, `RAM word $019B66 = $0007` | Events shows diskEvt. The message identifies the drive, 1 for internal or 2 for external. Finder has yet to redraw the icons. |
| See both disks in Finder | RAM | `$006576` | `4E BA 04 4A` | Finder, `RAM word $01BFBA = $00F9` | System Disk is above Write/Paint. The word in screen RAM is part of the selected lower icon. With one drive the upper icon is dim. |

During `_GetNextEvent` the ROM mounts drive 2. Compare the 512 bytes
at `$002A0A` with image offsets `$0400–$05FF`. The volume queue now
links System Disk (`$0011BC`) to Write/Paint (`$0016F4`). At offset 44
in each record you can read its length-prefixed name. At offset 72
the drive numbers are 1 and 2. Both use the same Sony driver, −5.

After the event returns, Finder redraws System Disk at (456,28), then
draws Write/Paint at (456,92) and highlights it. Each icon spans 32 × 32
dots. Switch **Drive** in **MFS disk** to compare the two directories
without changing the guest’s drive selection. On a fresh power-on with
no external image, the connector is disconnected. Ejecting the external
disk during a session leaves its drive connected and empty.

The [two-drive test](../../../tests/machines/68000/mac-128k-external.test.ts)
uses `MAC128_ROM`, `MAC128_DISK` and `MAC128_MACPAINT_DISK` for the three
files above. It restores the checkpoint at the disk event and compares
the entire redrawn screen with the first run.

### Ejecting and reinserting Write/Paint

Start at **See both disks in Finder** with Write/Paint selected. Choose
**Ask Finder to eject** and **Run to stop**. Click **Command** below the
display, type **E**, then click **Command** again to release it. Leave
the pointer outside the screen so you can compare the desktop on return.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Ask Finder to eject | RAM | `$00CF32` | `A0 17` | Finder | Finder calls _Eject. The volume reference at A0 + 22 is $FFFF (−1) for System Disk or $FFFE (−2) for Write/Paint. |
| Start the eject pulse | ROM | `$4017B4` | `4A 28 0E 00` | Finder | The volume's drive number is already zero. Step to read $DFEFFF and raise LSTRB. |
| Release the disk | ROM | `$4017C6` | `4A 28 0C 00` | Finder | Step to read $DFEDFF and lower LSTRB. Media now offers Reinsert on the selected drive. |
| See the offline disk | RAM | `$00656C` | `4E BA 77 8E` | Finder, `RAM word $01BFBA = $0071` | Finder has dimmed Write/Paint and is about to poll for another event. The volume record at RAM $0016F4 still names the disk. |

Why does the icon stay on screen? The File Manager flushes the volume
at `$001BD6` and clears its drive number. The volume remains in the queue.
The [Sony drive](../../components/devices/specifications/sony-400k.md#ejecting-a-disk)
still holds the disk until the driver finishes the eject pulse. Mark the
clock just after raising LSTRB. On this run the falling edge comes
583,569 VIA E periods later, about 745 ms.

At **See the offline disk**, save a checkpoint. In **Media** choose
**Reinsert** on the external drive, then run to **Receive the disk
event**. The ROM has restored drive number 2 at `$00173C`. The icon
is still dim. Run to **See both disks in Finder** to watch it light
up again. Restore the checkpoint to repeat the exchange.

The lab keeps the ejected image available for **Reinsert** or, for a
writable copy, **Export disk**. The **Eject** button in Media removes a
disk directly and bypasses Finder’s flush. Use Command-E for the exchange
below.

### Swapping disks in one drive

How can Finder show two disks when the Macintosh has only one drive?
Start with `mac128.rom` and `system1.img` in the internal drive. Leave
the external drive empty and both images write-protected. Choose **Fresh
power-on** and run to **Enter Finder's event trap**. Run to **Dim System
Disk** and type Command-E as above.

In the internal drive choose **Insert disk** and load `write-paint.img`.
The lab sets `system1.img` aside. Run to **Receive the disk event** and
check the message is 1. Run to **See both disks in Finder**. The volume
queue at `$0358` still starts with System Disk at `$0011BC`. Its drive
number at `$001204` is zero. Write/Paint follows at `$001222`, with 1
at `$00126A`. These two records share a physical drive over time.

Choose **Open the offline directory**, start **Run to stop** and
double-click the dimmed System Disk icon at (472,44). Finder already has
enough information in RAM to show System Folder and Empty Folder. Check
**Windows** for System Disk and **Media** for Write/Paint, still in the
drive. Opening this window alone needs no disk exchange.

Choose **Wait for System Disk**, start **Run to stop** and drag from the
Apple menu at (20,10) to [Note Pad](#opening-and-closing-note-pad) at
(62,91). Release there. This time the Macintosh needs System Disk. It
draws the request and ejects Write/Paint itself.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Dim System Disk | RAM | `$006562` | `42 67` | Finder, `RAM word $01AFBA = $0071` | The upper icon is dim and selected. Insert Write/Paint in the same drive. |
| Open the offline directory | RAM | `$006564` | `3F 3C FF FF` | Finder, `RAM word $01BE04 = $4444` | The grey System Folder is visible. Drive number $001204 remains zero. |
| Wait for System Disk | RAM | `$001AAE` | `A0 31` | Finder, `A2 = $0011BC` | The disk event mask in D0 is $0080. A2 + 44 points to the requested volume name. Save the prompt here. |
| Recognise System Disk | RAM | `$001AC2` | `0C 40 FF 94` | Finder, `RAM word $001204 = $0001` | _MountVol returned zero in D0. The original System Disk record once again names drive 1. |
| Wait for Write/Paint | RAM | `$001AA8` | `30 3C 00 80` | Finder, `A2 = $001222` | The drive is empty. Follow the volume name at RAM $00124E and reinsert Write/Paint. |
| Resume Finder after the swap | RAM | `$006568` | `48 6E FF F0` | Finder, `RAM word $01BC06 = $0008` | Finder has redrawn System Folder at full contrast. Note Pad shows its first page and Write/Paint is dim. |

Save a checkpoint at the first **Wait for System Disk**. Try reinserting
`write-paint.img` and run to **Release the disk**. The Macintosh has
recognised the wrong volume and is ejecting it again. Restore the
checkpoint. Both images are outside the drive, just as they were when
you saved it.

1. Reinsert the image set aside, `system1.img`. Run to **Recognise System
   Disk**. The prompt is still visible at the return from `_MountVol`.
2. Run to **Wait for Write/Paint**. Reinsert `write-paint.img` and run
   to **Wait for System Disk** again.
3. Reinsert `system1.img` and run to **Resume Finder after the swap**.
   The System Disk window is behind Note Pad. The two drive numbers
   now read 1 and 0.

The [single-drive test](../../../tests/machines/68000/mac-128k-swap.test.ts)
checks each mount against block 2 of the inserted image and compares the
three prompts and the final screen. The lab keeps one disk set aside per
drive. Checkpoints retain both images, including writes and sector tags.
Export edits before removing a copy or leaving the page.

### Copying Sample Memo between disks

Can the Macintosh run an application from one disk and open a document
on the other? Start with a writable **System Disk** in the internal drive
and the original, write-protected **Write/Paint** in the external drive.
Choose **Fresh power-on**, then **See both disks in Finder**. Resume,
double-click Write/Paint and pause when its six items appear.

Choose **Read a memo fork** and **Run to stop**. Drag **Sample Memo**
from (237,87) to the System Disk icon at (472,44) and release. Finder
reads both forks before writing either one. Run to the same stop a
second time for the resource fork. Then run to **Write a memo fork**
twice and **Finish the memo copy** once.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Read a memo fork | RAM | `$005636` | `66 00 00 2E` | Finder | _Read has returned. A0 + 32 holds the buffer address and A0 + 40 the byte count. With two drives the buffers start at RAM $006260 and RAM $006A42. |
| Write a memo fork | RAM | `$0056FE` | `A0 03` | Finder | _Write reuses each buffer. The volume reference at A0 + 22 has changed from −2 to −1. |
| Finish the memo copy | RAM | `$00539E` | `42 68 00 1C` | Finder, `D0 = $00000000` | Finder’s _FlushVol has returned. Export System Disk from its drive or, after a single-drive exchange, from the disk set aside. |

Finder’s two parameter blocks start at `$01574A` and `$0157FC`. Offset 22
holds the volume reference. It changes from −2 (Write/Paint) to −1
(System Disk). The buffer address at offset 32 and byte count at offset
36 stay the same. In the Sony driver at `$401822`, offset 22 of its
own parameter block holds a **drive number**, 2 for the reads and 1
for the writes.

| Fork | Bytes | Write/Paint blocks | Source sectors | System Disk blocks | Destination sectors |
| --- | ---: | --- | --- | --- | --- |
| Data | 2,018 | 346 → 347 | 704–707 | 219 → 220 | 450–453 |
| Resource | 719 | 348 | 708–709 | 221 | 454–455 |

The first 1,536 data bytes go directly into Finder’s buffer. Sector 707
passes through the external volume buffer at `$002A0A`, since Finder needs
only 482 of its 512 bytes. The resource fork ends with a similar 207-byte
tail. On the way out the File Manager uses `$00122C` to preserve the
unused part of each final sector.

**When is the copy safe to export?** At `$00539C`, directory sector 4
already contains file 8 at image offset `$09B0`. The disk still reports
seven files and 177 free blocks. Step over `_FlushVol` to write sectors
2 and 3. Now eight files share the disk, with 174 blocks free.

1. Choose **Inspect files** on the internal drive. Select **Sample Memo**
   in **MFS disk**, then **Compare both forks with the other disk**.
   The inspector follows each allocation chain to its logical end. Both
   forks match file 13 on Write/Paint, whose entry is at `$0A82`.
2. **Export disk** from the internal drive and insert the download in
   that drive. Leave both images write-protected. Choose **Fresh power-on**
   and run to **See both disks in Finder**. Resume, double-click System
   Disk and pause when you see its three items.
3. Run to **Launch MacWrite** and double-click the third icon, **Sample
   Memo** (173,87). Follow the next three stops to see which copy opens.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Launch MacWrite | RAM | `$00512C` | `A9 F2` | Finder | The _Launch block points to MacWrite at RAM $019554. The default volume pointer at RAM $000352 selects Write/Paint. |
| Read the copied memo | RAM | `$00CACA` | `A0 02` | MacWrite | File reference 92 at RAM $018968 identifies the internal copy. Run to See the memo header for the return from _Read. |
| See the memo header | RAM | `$00CACC` | `1B 5F FE 28` | MacWrite | D0 is zero. Compare the first 20 bytes at RAM $019E14 with the start of Sample Memo’s data fork on System Disk. |
| MacWrite event loop | RAM | `$00A12A` | `A9 70` | MacWrite | MacWrite has drawn the page and is ready for input. Look for Robert and the subject Finance Meeting Agenda. |

Both documents have type `WORD` and creator `MACA`. Both display the
same text. The open files tell us which disk supplied it. The file
control block table starts at `$00104A`. Add the file reference in
bytes and follow the pointer at offset 20 to its volume control block.

| Open fork | Reference | File number | Volume | First sector |
| --- | ---: | ---: | --- | ---: |
| MacWrite resources | 32 | 5 | Write/Paint (`$0016F4`) | 514 |
| Sample Memo data | 92 | 8 | System Disk (`$0011BC`) | 450 |
| Sample Memo resources | 122 | 8 | System Disk (`$0011BC`) | 454 |

The resource fork closes before MacWrite reads the document header.
The [copy test](../../../tests/machines/68000/mac-128k-macwrite.test.ts)
checks all three records while open, compares both exported forks with
the source and matches the visible page against the [original memo](#revising-sample-memo-in-macwrite).

### Copying Sample Memo with one drive

Where is the memo while the drive is empty? Load `mac128.rom` and insert
`system1.img` in the internal drive. Leave the external drive empty.
Choose **Make writable copy**, then **Fresh power-on**. Run to **Enter
Finder's event trap**. Run to **Dim System Disk** and use [Command-E in
Finder](#swapping-disks-in-one-drive). Insert the write-protected
`write-paint.img` in the same drive and run to **See both disks in Finder**.

Run to **Find the source memo** and double-click Write/Paint at (472,108).
Choose **Hold both memo forks in RAM**, start **Run to stop** and drag
Sample Memo from (237,87) to the dimmed System Disk at (472,44). With
**Files remaining to copy** still showing 1, the Macintosh ejects
Write/Paint and asks for System Disk. Save a checkpoint named **Memo in
RAM**. Both disks are outside the drive.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Find the source memo | RAM | `$00657C` | `48 6E FF F0` | Finder, `RAM word $01C29C = $A548` | Sample Memo is the fourth icon in Write/Paint. Drag it to System Disk. |
| Hold both memo forks in RAM | RAM | `$001AAC` | `20 4F` | Finder, `RAM word $0151DE = $02CF` | Save the prompt. RAM $00E092 holds 2,018 data bytes and RAM $00E874 holds 719 resource bytes. The two parameter blocks start at RAM $015102 and RAM $0151B4. |
| Flush System Disk on eject | RAM | `$001BD8` | `61 72` | Finder, `RAM word $001204 = $0001` | The eject routine has flushed sectors 2 and 3. System Disk is still in drive 1. Inspect file 8 and compare both forks with Write/Paint. |
| See the memo after reboot | RAM | `$00657A` | `42 67` | Finder, `RAM word $01C294 = $A548` | Finder has drawn the Sample Memo label under the third icon in System Disk. Inspect the exported image in MFS disk. |

The two buffers touch. Add `$07E2` to `$00E092` to find the start of the
resource fork. Its actual byte count at `$0151DC` is `$000002CF`. The
[sector numbers](#copying-sample-memo-between-disks) are the same as in
the two-drive copy. This time the Sony driver reads **and** writes on
drive 1. The source’s partial sectors pass through `$001292` and the
destination’s through `$0012F8`.

1. Reinsert `system1.img` and run to **Write a memo fork** twice. The
   first fork has now been written. Restore **Memo in RAM**. Check that
   the drive is empty again and both buffers still contain the memo.
2. Reinsert `system1.img` and run to **Flush System Disk on eject**.
   The Macintosh already asks for Write/Paint. Before releasing System
   Disk, the eject routine calls `_FlushVol` at `$001BD6`. This writes
   the allocation map that connects the directory entry to both forks.
3. Run to **Wait for Write/Paint**, reinsert `write-paint.img`, then
   run to **Finish the memo copy**. In **Media** use **Export copy**
   beside the set-aside System Disk. Keep the download.
4. Restore **Memo in RAM** again. Choose **Remove** beside the original,
   pre-copy `system1.img` to make room for the download. **Insert disk**
   with the exported image. Write/Paint is now set aside. Choose **Fresh
   power-on** and run to **Enter Finder's event trap**.
5. Run to **See the memo after reboot** and double-click System Disk.
   Choose **Inspect files**, select **Sample Memo**, then **Compare both
   forks with the disk set aside**. File 8 on System Disk and file 13 on
   Write/Paint match for all 2,018 data bytes and 719 resource bytes.

The [single-drive test](../../../tests/machines/68000/mac-128k-swap.test.ts)
restores the checkpoint after a write, checks both buffers, follows the
sector transfers and boots the export in a new Macintosh with only one
disk. The [fork checks](../../../tests/machines/68000/mac-128k-memo.ts)
follow both allocation chains independently of Finder.

### Opening the copied memo with one drive

Boot the [exported System Disk](#copying-sample-memo-with-one-drive)
in the internal drive with the external drive empty. Leave both images
write-protected. Run to **Enter Finder's event trap** and save a checkpoint.
Try opening System Disk and double-clicking Sample Memo. Finder reports
“An application can't be found to open this file.” The document names
its creator, `MACA`, but Finder has yet to see MacWrite.

1. Restore the checkpoint. Run to **Dim System Disk** and use
   [Command-E](#swapping-disks-in-one-drive). In **Media** reinsert
   Write/Paint if it is set aside, or insert `write-paint.img`. Run to
   **See both disks in Finder**.
2. Run to **Open the offline directory** and double-click the dimmed
   System Disk at (472,44). Run to **Launch MacWrite** and double-click
   the third icon, Sample Memo at (173,87). Finder launches MacWrite
   from Write/Paint. The pointer at `$000352` is now `$001222`.
3. Run to **MacWrite disk request**. A2 points to System Disk. Choose
   **Reinsert** beside the exported disk set aside, then run to
   **Check both memo forks**.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| MacWrite disk request | RAM | `$001AA4` | `9E FC 00 10` | MacWrite | The drive is empty. A2 points to the requested volume. Read its name at RAM $0011E8 for System Disk or RAM $00124E for Write/Paint. Reinsert the disk set aside. |
| Check both memo forks | ROM | `$40DEEA` | `A0 02` | MacWrite, `RAM word $0010C6 = $0008` | Before the resource header read, compare the data record at RAM $0010A6 and resource record at RAM $0010C4. Both start with file number 8. |

Both disks contain the same letter. Which one did MacWrite open?
At `$00CA96` it called `_Open` for Sample Memo on volume −1. Each open
fork now points to System Disk (`$0011BC`) at offset 20 in its record.
The [two-drive file references](#copying-sample-memo-between-disks)
still apply. File 13 on Write/Paint is the original.

Run to **Read the copied memo**. MacWrite has read sectors 454 and 455
and closed the resource fork. Run to **See the memo header** for the
first 20 bytes from sector 450. Run to **MacWrite disk request** again.
After reading through sector 453, the Macintosh asks for Write/Paint.
Why does it need another disk when it has already read the letter?

The Resource Manager wants a package from the open **System** file.
File reference 2 at `$00104C` points to Write/Paint (`$001222`) at
offset 20. The pending read at `$018814` asks for the four-byte length
at resource fork offset `$019794`. Reinsert Write/Paint and run to
**Load PACK 7**.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect | Disk bytes |
| --- | --- | --- | --- | --- | --- | --- |
| Load PACK 7 | ROM | `$40DEEC` | `60 0A` | MacWrite, `RAM word $018844 = $9868` | Compare RAM $01009E with the 208 bytes at fork offset $019798 in sectors 239 and 240. The file position at RAM $018842 has advanced to $019868. | System / `PACK 7 +$0000` |

Run to **MacWrite event loop**. The first page shows “Finance Meeting
Agenda” with Write/Paint in the drive and System Disk set aside. The
[single-drive test](../../../tests/machines/68000/mac-128k-swap.test.ts)
checks each disk request and all 208 package bytes. With the pointer
parked at (72,10), the [two runs](../../../tests/machines/68000/mac-128k-memo.ts)
match across the 490 × 236 paper area and the entire 512 × 342 display.

### Stepping through the memo read

Follow [Opening the copied memo with one drive](#opening-the-copied-memo-with-one-drive)
to **Read the copied memo** at `$00CACA`. Leave trap stops off and save
a checkpoint here. MacWrite has put the address `$018950` in A0. The
block asks to read 20 bytes from the current mark of file reference 92.
Follow the reference to file 8 on System Disk and the buffer to `$019E14`.

1. Choose **Step over**. At `$00CACC` the low word of D0 and `ioResult`
   both read zero. The actual count and the file mark are both 20.
   The buffer begins `00 03 01 DA`.
2. Restore the checkpoint. Choose **_Read (async)** under **Stop on this
   trap** and run. The ROM stops at `$4045E4`. Its second block at
   `$0003A4` asks driver −5 for 512 bytes at disk offset `$038400`
   (sector 450) into `$0012F8`.
3. Switch the trap stop off and choose **Step over**. At `$4045E6`
   the driver request is still in progress. In **Call Stack**, follow
   **A0 $018950** to MacWrite's original block, even though the ROM
   has reused A0. Select **_Read $A002** and choose **Step out**. The
   outer read returns to `$00CACC` with the same 20 bytes. In **Trap
   History**, look under **File Manager calls** to compare the two requests.

How can one drive have two volumes? At either **MacWrite disk request**,
reinsert the requested disk, select **_MountVol** under **Stop on this
trap** and choose **Run**. At `$001AC0`, `ioVRefNum` holds the drive
number, 1. Switch the stop off and choose **Step over**. At `$001AC2`
the same field holds a volume reference, −1 for System Disk or −2 for
Write/Paint. In the recorded run each mount made 14 asynchronous reads.

### Following sector 450

MacWrite asked for 20 bytes. Why did the Sony driver read 512?
The drive reads a whole sector into a buffer owned by the File Manager.
The ROM then copies the part MacWrite requested into a different buffer.

Restore **Read the copied memo** at `$00CACA` in the
[single-drive run](#opening-the-copied-memo-with-one-drive). Leave trap
stops off. Run to **Halfway through sector 450** and save a checkpoint.
Open **Disk I/O** from Disassembly. The first 256 bytes are already in
RAM at `$0012F8–$0013F7`, yet `ioActCount` is still zero. The ROM
updates that count only after it has decoded and checked the sector.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Halfway through sector 450 | ROM | `$40224A` | `10 C2` | MacWrite, `A0 = $0013F8`, `RAM long $0003D2 = $00038400` | The next store writes byte 257. The first half starts at RAM $0012F8. In Disk I/O enable Stop on completion and run. |
| Copy the memo header | ROM | `$403454` | `23 20` | MacWrite, `A0 = $00130C`, `RAM long $0003D2 = $00038400` | Five longword moves copy 20 bytes backwards from RAM $0012F8 to RAM $019E14. A0 and A1 start just past the two ranges. |

1. Select **Stop on completion** and choose **Run**. At `$401AE2`
   the driver adds 512 to the count at `$0003CC`. At `$401170`,
   `MOVE.W D0,16(A0)` changes `ioResult` at `$0003B4` from 1 to 0.
   The stop leaves the PC at `$401174`, before the ROM calls the
   completion routine at `$4045E8`. Restore the halfway checkpoint and
   repeat. Both runs fill `$0012F8–$0014F7` with the same sector.
2. Turn off **Stop on completion** and choose **Find in MFS**. Sector
   450 starts at image offset `$38400`, the first byte of allocation
   block 219 and of Sample Memo’s data fork on System Disk. Enter
   `0013` in **Offset (hex)** and choose **Stop on sector read**. This selects
   the last byte of the 20-byte header. **Bytes** controls the preview.
3. Restore the halfway checkpoint and choose **Run**. The stop catches
   the same completion at `$401170`. In **Disk I/O**, the **File stop**
   row links image `$38413` to driver RAM `$00130B`. Its value is `$01`.
   The enclosing `_Read` still has a result of 1 (in progress). Try
   arming offset `0014` too. Both bytes arrive in the sector, but the
   second one falls just outside the header.
4. Run to **Copy the memo header**.
   Step once. `MOVE.L -(A0),-(A1)` copies the last four bytes first,
   from `$001308` to `$019E24`. Four more visits to the same instruction
   work back to the start. In **Disk I/O**, watch **Caller RAM now**
   from right to left. The first two moves write values already in RAM,
   so the preview first changes on the third move.
5. Run to **See the memo header** at `$00CACC`. The 20 bytes at
   `$019E14` now match the start of the data fork, in five groups of four.

   ```text
   00 03 01 DA   00 19 00 02   00 02 00 00   00 00 00 00   00 00 00 01
   ```

### Following a File Manager read

The last header byte reached `$019E27` in the first move. When can
MacWrite use it? Disable the sector stops. In **MFS disk**, choose
Sample Memo’s **Data** fork and arm **Watch Read** twice, once at
`0013` and once at `0014`. Restore **Halfway through sector 450**.

1. Choose **Run**. At `$00CACC` MacWrite has the header. In **Disk I/O**
   the **File Manager** section shows the 20 bytes at return. Follow
   `+$0013` from image `$38413` through cache byte `$00130B` to caller
   RAM `$019E27`. All three hold `$01`. This was a **Cache refill**.
2. Run to **Reuse sector 450**. Check **Pending** and **Cache now**,
   then step once to see the copy request. Choose **Run**. The call
   at `$00CAFE` returns to `$00CB00`
   with 120 bytes, starting at `+$0014`. Its first byte, `$00`, went
   from `$00130C` to `$0189CC`. The file mark is now `$8C`. This was
   a **Cache hit**. The Sony driver has done no more work.
3. Try `03FF` and `0400`. One read returns at `$00CD48` with both
   bytes. It takes 76 bytes from sector 451 already in the cache
   and refills the buffer with sector 452 for the remaining 56.
4. For the other fork, arm **Watch Read** at **Resource** offset
   `0007` before opening the document. MacWrite reads this header
   first. At `$40DEEC` its `$74` has travelled from sector 454, image
   `$38C07`, through `$0012FF` to `$00DB6B`. The file reference is
   122. The data fork uses 92.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Reuse sector 450 | ROM | `$404780` | `A0 2E` | MacWrite, `A0 = $00130C`, `RAM word $0012F6 = $01C2` | A0 points 20 bytes into the cache. A1 points to RAM $0189CC. D0 holds $78. Step into _BlockMove and look in Disk I/O. |

The file control block (FCB) names the file number, fork and volume.
The ROM follows the volume control block (VCB) at offset 20 in the
FCB. At VCB offset 84 it finds the sector buffer. The word immediately
before the buffer holds the sector number in its low 15 bits. At
`$40430E` the ROM reads that word and masks off the dirty bit.
In this run `$0012F6` holds `$01C2` for sector 450.

The lab follows `_BlockMove` at `$404780` from A0 to A1 for D0 bytes.
It checks the tag and both addresses against the returned fork range.
A hit requires evidence that the sector was already present. A refill
requires a matching Sony read. **Source unconfirmed** means that the
File Manager returned bytes but the lab could not establish their path.
After a disk exchange the System can retry the same parameter block.
Watch Read waits for the original caller to resume.

To see this retry, save a checkpoint at the [MacWrite disk request](#opening-the-copied-memo-with-one-drive)
for Write/Paint. Reinsert Write/Paint. In **MFS disk**, select **System**,
**Resource**, offset `19794` and choose **Watch Read**. Restore the
checkpoint, reinsert the same disk and run. The retry at `$001AE8`
returns first. The stop comes at `$40DEEC` with `00 00 00 D0` in
`$0187C2`, the length of PACK 7. System Disk also has a System file,
but the watch belongs to Write/Paint.

To follow bytes in the opposite direction, [save a Note Pad page](#saving-a-note-pad-page-across-a-fresh-boot).
**Watch Write** catches the return to Note Pad. **Stop on sector
write** catches the later transfer to the drive.

The inspector follows asynchronous reads and writes to driver −5 with
absolute disk offsets on drives 1 and 2. A request enters the panel
when its trap returns in progress. **Stop on completion** catches both
success and error results. Sector stops require success. **Watch Read**
uses the synchronous `_Read` result, including a short read at end of
file. **Watch Write** uses a successful synchronous `_Write` result.
Subtracting `ioActCount` from the returned file mark gives the
first fork offset. All four stops check the actual count and the
drive, volume name and creation date, file name and number, fork and
current allocation. It skips ambiguous or unpublished bytes. A cached
read alone cannot trigger a sector stop.

The browser remembers file stops separately from checkpoints. The
panel retains the last 32 file transfers and 32 driver completions. A checkpoint
keeps pending requests, copies awaiting a flush and their transfer evidence. It starts fresh
histories. **At return** captures up to 32 caller bytes. **Cache now**
and the Memory links show live RAM, which later calls can reuse.

### From the F in File to one screen dot

How does the character `$46` become a black dot at (43,5)? Start with
System Disk and run to **Draw a menu title**. Step over the Apple glyph,
then run to the same stop again. Save a checkpoint here, before
`_DrawString` reads `04 46 69 6C 65` at `$0111F8`. The length byte is four.
The next byte is the F in File.

Run to the following stops in order. Each **System / FONT 12** link opens
the glyph in **MFS disk**. Select a dot to see its bit in the font, then
follow the row to disk or to the matching copy in Memory.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect | Disk bytes |
| --- | --- | --- | --- | --- | --- | --- |
| Read the F in File | ROM | `$40633E` | `10 18` | Finder, `A0 = $0111F9` | Step to read $46 into D0. The Chicago 12 handle at RAM $000B90 leads to RAM $0031D6. | System / `FONT 12 +$0000` · glyph `$46` |
| Read the F metrics | ROM | `$406372` | `3A 30 00 00` | Finder, `D0 = $0000008C` | The word at RAM $003C2A is $0107. Leave one dot before the F and advance the pen by seven. | System / `FONT 12 +$0A54` · glyph `$46` |
| Locate the F bitmap | ROM | `$40637C` | `32 31 00 00` | Finder, `D0 = $0000008C` | Step twice. The words at RAM $003A74 put columns 215 and 220 in D1 and D2. The second boundary is exclusive. | System / `FONT 12 +$089E` · glyph `$46` |
| Read the first ink row | ROM | `$406458` | `20 14` | Finder, `A4 = $0033A0` | Step to load the row. The five dots begin at bit 0 of RAM $0033A2 and continue in the high nibble of RAM $0033A3. | System / `FONT 12 +$01CC` · glyph `$46` |
| Draw the F in File | ROM | `$40645E` | `81 5D` | Finder, `A5 = $01A844` | Inspect pixel (43,5) before stepping. OR.W D0,(A5)+ writes $1F to RAM $01A845 on the original disk and $0F on the one-bit copy. | System / `FONT 12 +$01CC` · glyph `$46` |

System’s `FONT` 0 names the Chicago family. `FONT` 12 holds its 12-point
bitmap. At `$40610A` QuickDraw follows the handle to `$200031D6`.
The high byte carries flags, leaving `$0031D6` as the physical address.
All 2,940 bytes match the payload at image offset `$15BF0`.

The [classic font record](https://puyoman.net/documentation/Inside_Macintosh.pdf#page=241)
stores the characters side by side in a single wide bitmap. This font
starts at character zero, so doubling `$46` gives the byte index `$8C`
in both word tables. The location table gives the width, `220 − 215 = 5`.
The metrics put the left edge at `42 + 1 = 43` and the next pen at
`42 + 7 = 49`. The baseline is at y=14. Subtract the ascent of 12 to
get y=2, then skip three blank rows to reach y=5.

Each row spans 136 bytes. After the 26-byte header, row 3, column 215
starts at payload offset `26 + 3 × 136 + 26 = 460` (`$01CC`). Select
**Row 3** to find `BF F7` at fork offset `$115BC`, allocation block 81,
sector 174 +`$1BC`, image offset `$15DBC`. Read the bits from left to right.
The F starts at the last bit of `10111111` and continues through the first
four bits of `11110111`. Press Right on the glyph to cross the byte boundary.

| Instruction | Effect |
| --- | --- |
| `$406458  MOVE.L (A4),D0` | Read four bytes starting two bytes before `BF F7`. |
| `$40645A  LSR.L D5,D0` | Shift right four places to get `$0F9EFBFF`. |
| `$40645C  AND.W D3,D0` | Mask the low word with `$001F` to keep the five dots. |
| `$40645E  OR.W D0,(A5)+` | The screen word at `$01A844` changes from `$0000` to `$001F`. |

Restore the checkpoint and select **Draw the F in File**. Use **Inspect
pixel (43,5)** and **Run until this pixel changes** to catch the same
instruction just after it writes. The five dots from x=43 through x=47
turn black together. Their immediate neighbours stay white.

### Change one bit in Chicago

What happens if the F starts with a white dot? Try changing the font
while keeping the ROM, Finder and the string `04 46 69 6C 65` identical.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Compare the menu bars | RAM | `$00E2B0` | `48 6D 01 5A` | Finder | Inspect pixel (43,5) after _DrawMenuBar returns. Save the original screen here, then compare it with the same stop on the modified disk. |

1. Boot the original System Disk. Run to **Draw a menu title** twice,
   stepping over the Apple glyph. In **Disassembly**, select the **F** in
   **File**. In **MFS disk**, check that glyph dot (0,3) is black and
   points to bit 0 of `$BF`. Choose **Export disk with this dot flipped**.
   The download is a separate 400 KiB image. The mounted disk stays intact.
2. Run to **Draw the F in File**, inspect (43,5) and step once. Run to
   **Compare the menu bars** and save a checkpoint named **Original menu**.
3. In **Media**, insert the downloaded image and choose **Fresh power-on**
   so the Macintosh loads the changed font. Run to **Draw a menu title**
   twice as before. Run to **Draw the F in File**, inspect (43,5) and
   step once. This time the dot stays white.
4. Run to **Compare the menu bars**. In **Checkpoints**, select **Original
   menu** and choose **Compare with current state**. The only difference
   is (43,5). Restoring the checkpoint also restores the original disk.

| Observation | Original | Copy |
| --- | --- | --- |
| Image `$15DBC` and RAM `$0033A2` | `$BF` | `$BE` |
| Longword read at `$406458` | `$F9EFBFF7` | `$F9EFBEF7` |
| Screen byte `$01A845` after `$40645E` | `$1F` | `$0F` |
| Dots changed by drawing File | 84 | 83 |
| Pen before and after File | (42,14) → (65,14) | (42,14) → (65,14) |

The changed bit moves from bit 8 of the longword to bit 4 of the screen
byte during the four-place shift. The four dots to its right stay black.
The metrics still give the F a seven-dot advance, so the i stays put.

## Opening System Disk with the mouse

The mouse sends movement counts. The ROM turns those counts into screen
coordinates. Each axis has two optical signals a quarter-cycle apart. An
edge on the first reaches the [SCC](../../components/devices/specifications/mac-scc.md)
and requests a level-2 interrupt. The second reaches VIA PB4 (horizontal)
or PB5 (vertical). Its level at the instant of the edge gives the direction.
The button has its own wire to PB3. Pressing it pulls PB3 low.
[Apple’s Macintosh Hardware, “The Mouse”][hardware]

| Guest PC | What to inspect |
| --- | --- |
| `$400BBC` | The level-2 handler selects SCC register 2 at `$BFFFF9` and reads it at `$9FFFF8`. Bits 3–1 identify channel A for horizontal motion or B for vertical. The handler reads that channel’s RR0 and acknowledges its status change. |
| `$400F02` / `$400F2A` | The horizontal and vertical routines read VIA port B and combine the quadrature bit with the DCD bit from RR0. They add one to or subtract one from the horizontal word at `$082A` or the vertical word at `$0828`. The ROM’s first status sample on each axis establishes its comparison value. |
| `$400F54` | The cursor task applies the ROM’s acceleration and screen bounds, updates the point at `$0830` and redraws the pointer. A slow movement lets you follow one count at a time. |
| `$400C68` | On even vertical-blank ticks the ROM samples PB3. It accepts a changed button after at least three ticks since the preceding transition and records its state at `$0172`. |

Restore **Finder desktop**. In Disassembly select **Post mouse event**,
choose **Run to stop**, and click System Disk once at (471,45). The arrow
marks the next instruction. The three rows above it show executed instructions
using their captured bytes. **Step** advances one 68000 boundary, including
an interrupt or exception entry if one is due.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Post mouse event | ROM | `$400CA2` | `A0 2F` | — | The ROM calls `_PostEvent`. Step once to enter the Line-A exception handler at `$401018`. |
| Enter Finder's event trap | RAM | `$00DCFC` | `AD 70` | Finder | Finder's event stub uses the auto-pop form of _GetNextEvent. Its caller at $00656C pushed the return address $006570. |
| Read queued event | ROM | `$400CA4` | `10 38 01 6D` | — | Run to this return. The event queue tail at `$0150` points to the new record. For the press at (471,45), expect kind 1 (mouseDown) at +6, the tick at +12, and vertical 45 and horizontal 471 at +16 and +18. |
| Count the click | RAM | `$0065F0` | `67 06` | Finder | Step the BEQ. The first press branches to `$0065F8` to set the count to one. A second press close enough in time and position falls through to `$0065F2` to increment it. |
| Count a second press | RAM | `$0065F2` | `52 6D FF 2A` | Finder | Arm this stop before double-clicking. Both presses reach Finder without a pause between them. The preceding BEQ has fallen through. Step to increment the count from one to two. |
| Choose the icon action | RAM | `$008CD2` | `66 AC` | Finder | On System Disk, Step the BNE. One click continues at `$008CD4` with the desktop in front. Two clicks branch to `$008C80` on the way to opening the directory. |
| Set the front window | ROM | `$40BDF2` | `21 CB 09 D6` | — | Open WindowList in Disassembly and compare the first record with A3. Step the store to put A3 at the head of the list. Resume and pause after Finder draws the window to inspect its title. |
| Translate key transition | ROM | `$4015F2` | `74 7F` | — | D0.B holds the switch byte just read from the VIA. Command sends $6F on press and $EF on release. O sends $3F and $BF. |
| Post key event | ROM | `$40163C` | `A0 2F` | — | For O down, A0 is 3 and D0.W is $1F6F. The ROM has translated the switch into a key code and a character. |
| Read drive write protection | ROM | `$401874` | `5A F1 10 02` | — | During the first boot read, the Sony driver has sampled /WRTPRT. D0.B is $3F. Step the SPL to record $FF for a protected disk. |
| Check volume write protection | ROM | `$403ED2` | `4A 2A 00 13` | — | The File Manager tests bit 7 of the byte at A2+19. Step the test and the BMI. A set bit returns the hardware write-protection error already in D0 (−44). |
| Create the file copy | RAM | `$00CB68` | `A0 08` | Finder | Finder calls `_Create`. A0 points to the parameter block. Its name pointer at +18 identifies the new file. |
| Flush the copied file | RAM | `$00CB42` | `A0 13` | Finder | Finder has copied both forks. The File Manager still holds the new allocation map in RAM. This `_FlushVol` writes it to System Disk. |
| Finish the desktop flush | RAM | `$00D0BC` | `61 00 F8 C6` | Finder | Finder has returned from `_FlushVol` after updating its desktop information. D0 is zero on success. Export the disk here. |
| Delete the trashed file | RAM | `$00D724` | `A0 09` | Finder | Empty Trash calls `_Delete`. The parameter block at A0 identifies the file by name (+18) and volume (+22). |
| Store an allocation link | ROM | `$404B1A` | `25 86 00 00` | — | During deletion D3.W is the allocation block being freed. Step the longword store to clear its packed 12-bit link in the RAM map. |
| Return from file deletion | RAM | `$00D726` | `3D 40 00 0E` | Finder | D0 holds the File Manager result. The ROM has updated its allocation map and cached directory sector in RAM. |
| Finish the Trash flush | RAM | `$00D09A` | `28 54` | Finder | The Sony driver has written the directory and allocation map. D0 is zero on success. Export the disk at this stop. |

The Disassembly panel reads the queue tail from guest RAM. Run to the first
pair of stops again and the release appears as kind 2 (mouseUp).

Choose **Delivered event** in Disassembly to open **Events**. When the guest
calls `_GetNextEvent`, the inspector follows the EventRecord pointer passed
on the stack. On a successful return it captures the kind, message, tick,
mouse position and modifiers. The address opens the 16 bytes in **Memory**.
Finder reuses that buffer on its next poll. The panel retains the last
delivered event even when an idle poll has overwritten the bytes in RAM.
[Apple’s EventRecord layout](https://macrewind.com/techpubs/mac-toolbox/the-event-record/)

### Follow the click into Finder

Restore **Finder desktop**, select **_GetNextEvent** under **Stop on this
trap**, and choose **Run** without clicking the Macintosh screen.
At `$00DCFC`, choose **Step over**. At `$006570`, Disassembly shows
**false** (`$00`) at `$019A34` and a `nullEvent` at `$019B66`. This is
the current poll. **Delivered event** keeps the last successful delivery.

Switch the trap stop to **Off** and restore **Finder desktop**. Choose **Post
mouse event**, select **Run to stop**, and click System Disk once at
(471,45). Run from there to **Read queued event** and check the queue
tail for mouseDown. The first stop matters because the ROM also reaches
`$400CA4` on vertical blanks with no button change.

Select **_GetNextEvent** under **Stop on this trap** and choose
**Run**. At `$00DCFC`, Disassembly shows
`_GetNextEvent $AD70 (auto-pop)`. The return address occupies (A7).
The pointer at A7+4 names EventRecord `$019B66`, and the mask at A7+8
is `$FFFF` (all events). Open the record in Memory to follow the same
buffer across the call.

Choose **Step** to enter the dispatcher, then select that trap in **Call
Stack** and choose **Step out**. Finder resumes at `$006570`, where
`MOVE.B (A7)+,D7` is about to read **true** (`$01`) at `$019A34`.
Follow `theEvent` back to `$019B66`. Its first word is now `$0001`
(mouseDown), and the words at +10 and +12 hold vertical 45 and horizontal
471. Switch the trap stop to **Off** before the next trial.

Restore **Finder desktop** before each trial. Select **Count the click**,
choose **Run to stop**, and click System Disk once at (471,45). At
`$00656C` Finder has passed an all-events mask and the address of a
16-byte event record on its stack. On return at `$006570`, the result byte
is true and the record at A6−16 holds kind 1, the press tick and the
coordinates. Finder dispatches this mouseDown to `$0065C4`.

Two tests feed the branch at **Count the click**. Finder doubles the low
word of the system’s `DoubleTime` at `$02F2` and keeps that interval at
A5−212. On this disk it is 64 ticks. The new press must precede the
previous press tick plus that interval. The routine at `$00C8D0` also
compares the two positions. It adds the larger absolute axis displacement
to half the smaller (rounded down), and Finder requires a result below four.
The same spot scores zero. Step the branch, then run to **Choose the icon
action** and step again. The single click leaves System Disk selected.

Restore the same checkpoint. Choose **Count a second press**, run to the
stop, and double-click the disk icon. The executed row above the arrow
shows the very same BEQ at `$0065F0`, this time falling through. Step to
increment the word at A5−214. At `$007C70` it reads this count,
compares it with one and passes the resulting Boolean to the icon handler.
At **Choose the icon action**, Z is now clear. Step, then run to **Set the
front window**. The Window Manager links the old head
into the new window at A3+144 and stores A3 at `$09D6` (`WindowList`).
On the reference boot the head changes from `$019C5E` to `$019D08`.

Resume drawing. The **System Disk** window contains **System Folder** and
**Empty Folder** and reports **2 items**, **219K in disk**, and **181K
available**. Click its close box at (15,30). At `$40B8EE` the ROM executes
`MOVE.L 144(A1),144(A0)` to copy the next link over the head.
Pause to see the hidden Clipboard window at the head of the list again.

The [interaction test](../../../tests/machines/68000/mac-128k-finder.ts)
saves the desktop with the disk mounted and the button down, before the
ROM samples it. It also retains the phase of its external vertical-blank
clock so each restored run samples that same press at the same boundary.
The [board restore function](mac-128k/checkpoint.ts) retains the SCC’s
pending interrupts and both chips’ pin levels. It also accepts earlier
stationary-mouse checkpoints from the ROM boot. The test checks the event
records as well as the rendered windows. The
[reference audit](../../../docs/machines/mac-128k.md#finder-double-click)
gives the corresponding browser interaction.

## Opening System Disk with the keyboard

The original U.S. M0110 plugs into the front of the Macintosh. It clocks a
command from the VIA's shift register, then clocks a reply back. The ROM
asks for the keyboard model ($16), then repeatedly sends Inquiry ($10).
Each inquiry returns one switch transition, or $7B after about a quarter
second of inactivity. The emulated keyboard uses 15 vertical blanks for
that timeout. The optional numeric keypad is outside this profile.
[Apple’s Macintosh Hardware, “The Keyboard”][hardware]

Single-click System Disk, then use the physical keyboard with the screen
focused. The **Command** button also holds or releases the guest key so
you can type the letter separately if your browser reserves the shortcut.
Use it to save a **Command held** checkpoint. The button shows the physical
switch and the Disassembly panel shows the ROM’s KeyMap. Restoring the
checkpoint restores both states as well as any queued or partially shifted
byte. Release Command and resume to see the ROM clear KeyMap.

In **MFS disk**, choose **Finder → Resource → MENU → 2** to read the File
menu as stored on disk. Its shortcuts are **Command-D** for Duplicate,
**Command-I** for Get Info and **Command-E** for Eject. Select **Open** to
see its `$00` shortcut byte at fork offset `$929C`, image offset `$2F69C`.
Select **Get Info** to see `$49` (I) at image offset `$2F6B7`.
Each item has a Pascal string followed by four bytes for the icon, keyboard
equivalent, mark and style. Dividers count as items when interpreting the
result from the Menu Manager. [Apple’s MENU resource format](https://macrewind.com/techpubs/mac-toolbox/the-menu-resource/)

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect | Disk bytes |
| --- | --- | --- | --- | --- | --- | --- |
| Read keyboard menu choice | RAM | `$006896` | `2D 5F FF FA` | Finder | Stack (A7) shows the menu ID in the high word and item number in the low word. Compare the result with Finder’s File menu on disk. | Finder / `MENU 2 +$0019` |

1. Choose **Translate key transition** and press Command. The VIA first
   signals the outgoing byte, then raises IFR bit 2 again for the reply.
   At `$4015C2` the ROM reads $6F from SR at `$EFF5FE`. It strips bits
   7 and 0 to obtain key $37, then sets bit 7 of KeyMap byte `$017A`.
   The modifier alone produces no character event.
2. Run to **Post key event** and press O. The next inquiry returns $3F.
   The System keyboard translator produces character $6F (lowercase o).
   The ROM posts a keyDown with message `$00001F6F`. At Finder’s return
   from GetNextEvent at `$006570`, the event carries modifiers $0180
   (Command held and mouse button up).
3. Run to **Read keyboard menu choice** and inspect **Stack (A7)**.
   The original System Disk leaves
   the command-key field of **File → Open** empty. MenuKey returns zero
   and the disk stays selected. Try Command-I from the same selection:
   at **Read keyboard menu choice**, open **Events**. The keyDown message
   is `$00002269` (key $22, character “i”) and modifiers are $0180.
   **File → Get Info** returns `$00020003`. Resume to open **Information about System Disk**.
4. To follow Command-O through **Open**, make a separate copy of the
   verified `system1.img` and set its byte at `$2F69C` from $00 to $4F
   (uppercase O). This is the command-key field of the Open item in
   Finder’s MENU resource 2. Cold-boot that copy so Finder loads its
   menu, select System Disk and repeat. MenuKey now returns `$00020001`
   (File, Open). **Set the front window** catches the same store as the
   double-click. The open directory shows System Folder and Empty Folder.
5. Restore **Command held** and release it. At **Translate key transition**,
   D0.B is $EF. The ROM executes `BCLR.B D2,(A0)` at `$401650` and
   the Command bit at `$017A` clears. Press O on its own and Finder
   receives the same message with modifiers $0080.

### Two windows from one checkpoint

Single-click System Disk on the original disk, let the double-click interval
expire, then pause and save **System Disk selected** with Command released.
Open **Windows** from **WindowList** in Disassembly. The panel reads the list
at `$09D6` from front to back while paused. At this checkpoint it contains
only **Clipboard**, whose visibility byte at record offset 110 is zero.
Follow **Record** into Memory to find the title handle at offset 134 and
the next window at offset 144.
**Title handle** opens the master pointer. **Title bytes** opens the Pascal
string, starting with its length. [Apple’s WindowRecord layout](https://vintageapple.org/inside_o/pdf/Inside_Macintosh_Volume_IV_1986.pdf#page=64)

1. Restore **System Disk selected**. Arm **Set the front window** and press
   Command-I. Before the store at `$40BDF2`, the head is `$019C5E`. Step
   once. The new first record, `$019D08`, is still hidden and links back to
   Clipboard. Resume until Finder draws the window, then pause. Follow
   handle `$005FDC` to read **Information about System Disk** at `$013A0A`.
2. Restore the same checkpoint and arm the same stop. Double-click System
   Disk at (471,45). Step the store and resume drawing. The records occupy
   the same addresses in the same order. This time handle `$005FE4` leads to
   **System Disk** at `$00ED46`. The directory contains **System Folder** and
   **Empty Folder**.

### Which font draws the name?

The same eleven bytes spell **System Disk** under the icon and in the
window title. The caller supplies the characters. QuickDraw gets the
[text settings](https://puyoman.net/documentation/Inside_Macintosh.pdf#page=181)
from the current GrafPort.

| Field | Offset | Meaning |
| --- | --- | --- |
| `txFont` | +68 | A word naming the family. Zero selects the system font, Chicago here. One asks for the application font in `ApFontID` at `$0984`. |
| `txFace` | +70 | A byte of style bits. Zero means plain. |
| `txSize` | +74 | A word giving the size in points. Zero requests the system size of 12 points. |

| Text style | Bit | Effect |
| --- | --- | --- |
| `bold` | 0 | Thicken the strokes. |
| `italic` | 1 | Slant the letters. |
| `underline` | 2 | Draw a line under the text. |
| `outline` | 3 | Draw the outlines of the letters. |
| `shadow` | 4 | Add a shadow. |
| `condense` | 5 | Reduce the spacing. |
| `extend` | 6 | Increase the spacing. |

**Disassembly** and **Trap History** show the settings when QuickDraw
measures or draws text. Select a character to inspect its base
bitmap in **MFS disk**. The lab follows `SysMapHndl` at `$0A54` to the
System resource map. The family name comes from `FONT` number
`128 × family`. Adding the size gives the ID of an exact-size bitmap.
The links cover those bitmaps on the mounted System disk. The inspector
leaves scaling, font substitution and style effects to QuickDraw.

| Finder draws | Call site | Font | Style | Base bitmap |
| --- | --- | --- | --- | --- |
| Apple glyph and menu titles | `$40C91C` | Chicago 12 | plain | `FONT` 12 |
| Labels under disk, Trash and folder icons | `$40F7C8` | Geneva 9 | plain | `FONT` 393 |
| System Disk and System Folder window titles | `$0114B2` | Chicago 12 | plain | `FONT` 12 |
| Item and space counts in the window | `$009720` | Geneva 9 | bold | `FONT` 393 |

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Draw a window title | RAM | `$0114B2` | `A8 84` | Finder | Select the S in System Disk. Compare its Chicago 12 glyph with the Geneva 9 S from Draw an icon label. |
| Draw a window count | RAM | `$009720` | `A8 84` | Finder | The first count says 2 items. The bold bit is set. Select a letter to see the plain Geneva 9 bitmap that QuickDraw starts with. |

From **Finder desktop**, run to **Draw a window title** and double-click
System Disk. Compare its S with the S in the preceding `_DrawText` call
in **Trap History**. The Chicago S advances the pen by seven dots.
The Geneva S advances it by six. Run to **Draw a window count** three
times. Finder reuses the buffer at `$0198CD` for all three counts.
Choose any character in the first history entry to inspect the original
byte even after the guest has replaced the text in Memory.

### Centring System Disk

The icon sits between x=456 and x=488. How can Finder put a label
under its centre at x=472 before it has drawn a single letter?

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect | Disk bytes |
| --- | --- | --- | --- | --- | --- | --- |
| Measure the disk label | ROM | `$40F6A2` | `A8 86` | Finder, `A7 = $0191D2` | Step over _TextWidth. The width at RAM $0191DA is for all eleven characters of System Disk in Geneva 9. | System / `FONT 393 +$0759` · glyph `$53` |
| Centre the disk label | ROM | `$40F664` | `92 40` | Finder, `A7 = $0191E8` | D1 holds the available width. Step SUB.W D0,D1 to subtract the label width. The horizontal pen position is at RAM $01A3EA. | System / `FONT 393 +$0759` · glyph `$53` |
| Measure the window title | ROM | `$40BD82` | `A8 8C` | Finder, `A2 = $019D92` | Step over _StringWidth. Step once more to copy the result from RAM $019312 to the window record at RAM $019D92. | System / `FONT 12 +$0A6F` · glyph `$53` |
| Centre the window title | RAM | `$011464` | `96 6B 00 8A` | Finder, `A3 = $019D08` | Step SUB.W 138(A3),D3 and ASR.W #1,D3. The cached width at RAM $019D92 leaves 349 pixels to share between the two sides. | System / `FONT 12 +$0A6F` · glyph `$53` |

1. Boot the original System Disk to **Measure the disk label**. The ROM
   uses this instruction several times. The stack condition picks the
   measurement used for centring. Select the S in **Disassembly**.
   **MFS disk** adds the eleven advances from `FONT` 393, including the
   space. **Step over** returns the ROM’s answer in the caller’s slot.
2. Run to **Centre the disk label**. The line is 62 pixels wide and
   starts at x=441. Subtracting 56 leaves six. The ROM subtracts one,
   halves the remainder and adds one back, moving the pen three pixels.
   At **Draw an icon label**, step over `_DrawText`. The pen moves from
   (444,70) to (500,70). The midpoint is 472.
3. Run to **Enter Finder's event trap** to finish drawing the desktop.
   Run to **Measure the window title** and double-click the disk icon.
   This time the caller passes a Pascal string. Select the S to see
   Chicago 12. Step over the call, then step `MOVE.W (A7)+,(A2)+`.
   The Window Manager keeps the width in the window record, 138 bytes
   after its start.
4. Run to **Centre the window title**. The left and right coordinates
   are 1 and 429. Subtracting the title width from 428 and halving
   gives 174 whole pixels on the left. Adding the left coordinate puts
   the pen at x=175. At **Draw a window title**, step over `_DrawString`
   to see it finish at (254,35).

### Change the spacing without changing the ink

After stepping over the window title, save a checkpoint named
**Original spacing**. In **Trap History**, filter by `_TextWidth`
and select the S in an
eleven-character **System Disk** row. In **MFS disk**, change **Advance**
from 6 to 8 and choose **Export disk with this advance**. Insert the
downloaded copy and choose **Fresh power-on**. Repeat the four stops
and step over the title again. In **Checkpoints**, select **Original
spacing** and choose **Compare with current state**.

| System Disk | Base advances | Width | Pen x before → after |
| --- | --- | --- | --- |
| Geneva 9, original | 6 + 6 + 5 + 4 + 5 + 8 + 3 + 6 + 3 + 5 + 5 | 56 | 444 → 500 |
| Geneva 9, copy | 8 + 6 + 5 + 4 + 5 + 8 + 3 + 6 + 3 + 5 + 5 | 58 | 443 → 501 |
| Chicago 12, both | 7 + 8 + 7 + 6 + 8 + 12 + 4 + 8 + 4 + 7 + 8 | 79 | 175 → 254 |

The copy changes just one byte, the low byte of the S metric at
`FONT 393 +$0759` (image `$0A4D3`). The five ink columns of the S move one
pixel left. The following letters move one right. The label is still
centred and the Chicago window title is unchanged. All 184 changed
dots lie in the label beneath the icon.

The inspector sums base advances for complete strings. QuickDraw can
adjust the result for style and spacing, as the bold text below illustrates.

### How QuickDraw makes the 2 bold

Restore **Finder desktop** on the original System Disk. Run to **Draw a
window count** and double-click System Disk at (471,45). Select the 2 in
**2 items**. The first row with ink in Geneva 9 has three black dots.
Where does the fourth dot on screen come from?

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect | Disk bytes |
| --- | --- | --- | --- | --- | --- | --- |
| Read the Geneva 2 | ROM | `$406478` | `20 14` | Finder, `A4 = $013156` | Step to load $0172E70B into D0. The five dots straddle RAM $013157 and $013158. | System / `FONT 393 +$0159` · glyph `$32` |
| Thicken the 2 | ROM | `$4064D2` | `81 98` | Finder, `A0 = $01966C` | Step OR.L D0,(A0)+. The temporary row at RAM $01966D changes from $70 to $78. The screen is still white here. | System / `FONT 393 +$0159` · glyph `$32` |
| Draw the bold 2 | ROM | `$4075BA` | `81 55` | Finder, `A5 = $01B240` | Inspect pixel (12,45) before stepping. OR.W D0,(A5) writes $78 to RAM $01B241. The extra dot turns black. | System / `FONT 393 +$0159` · glyph `$32` |

The window’s `txFace` byte at `$019D4E` is `$01`. QuickDraw uses the same
`FONT` 393 as the plain icon label. The handle at `$006230` leads to
`$012FFE`. Row 3 starts at bit 0 of `$72` and continues in the high four
bits of `$E7`. A shift right by nine and a mask of `$00F8` put those five
bits into a temporary bitmap, with room for an extra dot on the right.

| Row at screen y=45 | Bits from x=8 to x=15 | Byte |
| --- | --- | --- |
| Plain 2 | `01110000` | `$70` |
| Copy shifted right one dot by `LSR.L` at `$4064D0` | `00111000` | `$38` |
| Original OR shifted copy | `01111000` | `$78` |

The first two stops work on the font and the temporary bitmap. Only the
last one writes to the screen. The local pen starts at (6,12), which
falls at (8,52) on screen. The ascent is ten dots, so row 3 appears at
y=52 − 10 + 3 = 45. When `_DrawString` returns to `$009722`, the pen is
at (47,12) and the seven characters have changed 114 dots.

### Bringing a rear window forward and closing it

On the original System Disk, double-click the disk icon at (471,45), then
**System Folder** at (46,95). Leave both windows where Finder puts them.
When drawing finishes, pause and save **Two Finder windows**. Restore that
checkpoint and open **Windows**. From front to back the list contains System
Folder (`$019DB2`), System Disk (`$019D08`) and the hidden Clipboard
(`$019C5E`). The disk window has room above the folder for a click at (105,114).

For an overview, turn off trap stops and try each gesture from **Two Finder
windows**. Let Finder finish before pausing. In **Trap History**, choose
**Window calls**. Finder uses the same `_FindWindow` stub at `$00DC7E` to
check the cursor and to handle a press. The cursor check returns to
`$006A02`. Look for the press returning to `$006618`.

| Gesture | What to look for in entry order |
| --- | --- |
| Bring System Disk forward at (105,114), then click its close box at (15,30) | `_FindWindow` returns `inGoAway`. `_TrackGoAway` returns true. `_CloseWindow` receives the hidden System Disk record. |
| Bring it forward again, press the close box and release at (70,65) | The same hit test leads to a false `_TrackGoAway` result. Finder skips `_CloseWindow`. |
| Drag System Folder by its title bar from (307,258) to (211,72) | `_FindWindow` returns `inDrag`. Inside `_DragWindow`, the ROM calls `_MoveWindow` with the new content origin (10,82). |

To follow the individual writes, restore the checkpoint and use these stops.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Bring a window to the front | ROM | `$40C262` | `24 8B` | Finder | A2 points to WindowList at $09D6. Step MOVE.L A3,(A2) and compare the order in Windows. A3 holds the existing window being brought forward. |
| Close the Finder window | RAM | `$00909E` | `A9 2D` | Finder | Finder calls _CloseWindow. The longword at the top of the stack points to the hidden window that is still in the list. |
| Unlink the disk window | ROM | `$40B8EE` | `21 69 00 90 00 90` | Finder, `A1 = $019D08` | A0 holds the preceding record. Step to copy the disk window’s next link at A1+144 over the link at A0+144. |
| Release the window title | ROM | `$40BE22` | `A0 23` | Finder | The Window Manager calls _DisposeHandle with the closed window’s title handle in A0. |
| Mark the window slot unused | RAM | `$00DA5C` | `22 BC FF FF FF FF` | Finder, `A1 = $019D08` | Open $019D08 in Memory. Step to write $FFFFFFFF into the first longword of the old record. |

1. Select **Bring a window to the front**, choose **Run to stop**, and click
   (105,114) once. When the store is about to execute, the ROM has already
   detached System Disk and set its next link to System Folder. **Step**.
   The four bytes at `$09D6` now read `00 01 9D 08`. Windows shows **System
   Disk → System Folder → Clipboard**. Continue until the disk’s title bar
   is active, then pause.
2. Arm **Bring a window to the front** again and click the disk window’s
   close box at (15,30). This time A3 holds System Folder. **Step** and the
   order becomes **System Folder → System Disk (hidden) → Clipboard**.
   The disk window has disappeared from view but still has its record and title.
3. Run to **Close the Finder window**. In Disassembly, select **System
   Disk (hidden)** beside `_CloseWindow`’s `theWindow` argument to find
   the record in Windows. Select `WindowPtr $019D08` to see the same
   record in Memory. Run to **Unlink the disk window**.
   **Step** the unlink. The folder’s next link at `$019E42` changes from
   `$019D08` to `$019C5E`, leaving just System Folder and Clipboard in
   Windows. The head at `$09D6` still points to System Folder.
4. Run to **Release the window title**. A0 holds `$005FE4`, the handle that
   supplied “System Disk”. Run to **Mark the window slot unused** and step.
   Memory still shows bytes at `$019D08`, now beginning with `FF FF FF FF`.
   Resume and double-click the disk icon again. Finder reuses `$019D08` for
   the visible disk window, ahead of the same folder and Clipboard records.

### How Finder decides whether to close a window

Restore **Two Finder windows**. For each mouseDown, Finder passes the
press coordinates and the address of a local WindowPtr to `_FindWindow`.
The Window Manager writes the window pointer through that argument and
returns a part code on the stack. The press at (105,114) and the close box
at (15,30) belong to the same System Disk window. Its content and its
close box send Finder down different paths.
[Window Manager part codes in *Inside Macintosh*](https://puyoman.net/documentation/Inside_Macintosh.pdf#page=297)

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Hit-test the mouse press | RAM | `$006614` | `4E BA 76 68` | Finder | Step into the _FindWindow stub at $00DC7E. On entry, A7+4 points to the WindowPtr output, and A7+8 holds the press point as vertical and horizontal words. |
| Read the window part | RAM | `$006618` | `3C 1F` | Finder | Read the returned WindowPtr at RAM $019A5E (A6−280 on this boot). Step to load the part code from the stack into D6.W. |
| Read the close-box result | RAM | `$0066EC` | `10 1F` | Finder | The mouse button is up. Read the Boolean returned by _TrackGoAway at RAM $019A34 before MOVE.B (A7)+,D0 consumes it. |
| Decide whether to close | RAM | `$0066EE` | `67 04` | Finder | D0.B holds the result of _TrackGoAway. Step the BEQ. A zero skips the close call. A one falls through to the JSR at $0066F0. |

1. Run to **Hit-test the mouse press** and click the exposed disk window at
   (105,114). Step into the stub and check `thePoint` in Disassembly.
   **Step over** to **Read the window part**. Follow `theWindow` to
   the output slot at `$019A5E` and the window record at `$019D08`.
   Step once to load `inContent` (3) from `$019A34` into D6.W.
   Run to **Bring a window to the front**, step
   the store, and resume until System Disk’s title bar is active. Pause.
2. Run to **Hit-test the mouse press** and click the close box at (15,30),
   releasing inside. Step into the stub and **Step over** again.
   The WindowPtr is still `$019D08`. This time D6.W receives **6**
   (`inGoAway`). Choose `_TrackGoAway` under **Stop on this trap**
   and run. At `$00DC62`, Disassembly shows **System Disk** and the
   original press point (15,30). **Step over** to `$0066EC`. The result
   is `true ($01)` at `$019A34`. Turn the trap stop off and step once.
   `MOVE.B (A7)+,D0` takes `$01` from the stack and clears Z.
   Step to `$0066F0`, then step
   the JSR to `$00717E`. Finder has committed to closing. Continue to
   **Close the Finder window** and **Mark the window slot unused** to
   follow the record through its removal.
3. Restore **Two Finder windows** and bring System Disk forward with the
   same click at (105,114). Pause after the title bar becomes active.
   Arm **Read the close-box result** before pressing the close box. Keep
   the button down, move to (70,65) inside the window content, then
   release. Let the gesture run uninterrupted because pausing the lab
   releases the mouse. This time `_TrackGoAway` returns `false ($00)`.
   Step once to load `$00` into D0.B and set Z. Step again to
   `$0066F4`, which branches back to Finder’s event loop. **Windows**
   still shows System Disk in front of System Folder and the hidden
   Clipboard. All 156 bytes at `$019D08` match the record before the
   close-box press, including its visibility, highlight and title handle.

### Moving System Folder and uncovering the desktop

Restore **Two Finder windows**. System Folder is already in front at
`$019DB2`. Its frame extends below the screen. Drag its title bar from
(307,258) to (211,72), a displacement of 96 pixels left and 186 up.
While the button is down a dotted outline follows the pointer. The window
moves on release. [Apple’s description of DragWindow](https://puyoman.net/documentation/Inside_Macintosh.pdf#page=299)

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Enter the title-bar drag | RAM | `$00DC70` | `AD 25` | Finder | Finder calls _DragWindow. At A7+4 is a pointer to the drag limits, at +8 the vertical and horizontal press coordinates, and at +12 the window record. |
| Move the folder after release | ROM | `$40C3FE` | `A9 1B` | Finder, `A3 = $019DB2` | The button is up. _DragWindow now calls _MoveWindow. D5 contains the displacement as two signed words, horizontal $FFA0 and vertical $FF46. |
| Move the frame’s top edge | ROM | `$409014` | `D3 58` | Finder, `A1 = $40BFE2` | A0 points to the structure region’s top edge. Step ADD.W D1,(A0)+ to change the word from $00F9 to $003F. The following three adds move the other edges. |
| Fill the exposed desktop | RAM | `$00CF74` | `A8 A5` | Finder | Finder calls _FillRect during the repaint. The pointer at A7 addresses the eight pattern bytes. The pointer at A7+4 addresses the fill rectangle. |
| Redraw desktop dot (232,300) | ROM | `$407C54` | `2A C0` | Finder, `A5 = $01F21C` | Step MOVE.L D0,(A5)+. The second byte lands at RAM $01F21D. Its high bit turns (232,300) black. |

1. To inspect the press, run to **Read the window part** and press the
   title bar at (307,258). The returned WindowPtr is `$019DB2`. Step to
   read part **4** (`inDrag`) in D6.W, then run to **Enter the title-bar
   drag**. Below the stub’s return address `$00667C`, `_DragWindow`
   receives **System Folder**, `startPt` (307,258) and `boundsRect`.
   Select the Rect at `$01A3B0` to see the drag limits in Memory.
   Its bounds (0,0,342,512) cover the screen.
2. Restore **Two Finder windows** for the full gesture. Arm **Move the
   folder after release** before pressing. Hold at (307,258), move to
   (211,72), wait for the outline to catch up, then release. Pausing the
   laboratory during tracking releases the button. At the stop,
   `_MoveWindow` has `hGlobal = 10`, `vGlobal = 82` and `front = true ($FF)`.
   These coordinates give the new content origin. Select **System Folder**
   to check that `$019DB2` is already first in Windows. The old frame
   is still in RAM. The longword at record offset 114 is its
   structure-region handle. Follow the handle in Memory and skip the
   two-byte region size to reach the four bounds words.
3. Run to **Move the frame’s top edge**. The first store changes only
   the top word. Step four times in total to see the whole translation.
   In top, left, bottom, right order, the frame moves from
   **(249,105,367,518)** to **(63,9,181,422)**. The content region,
   reached through the handle at offset 118, follows it from
   **(268,106,365,516)** to **(82,10,179,420)**. **WindowList** at
   `$09D6` continues to point to System Folder throughout the drag.
4. The old folder covered (232,300). Moving it exposes the desktop there.
   At `$40C03C` the Window Manager calls `_PaintBehind`. Run to **Fill
   the exposed desktop**. Finder has requested pattern 16 with
   `_GetPattern` at `$00CF6A`. Its rows are `AA 55 AA 55 AA 55 AA 55`.
   The checkerboard beside `pat` shows how these rows alternate. Select
   **Regions** beside `r` and compare the fill rectangle with
   the Window Manager's **Clip** region. The rectangle and the visible
   region cover the screen. The 60-byte clip at `$01267A` has bounds
   **(249,105,342,512)** in top, left, bottom, right order. Click its
   Memory link to see the size, bounds and edge changes that describe
   its shape.

   Choose **Show on screen** beside **Clip**. The tint follows the
   region’s edges. Select **(232,300)** in QuickDraw Regions. The tint
   covers this exposed dot, and **Inspect pixel** still reads it as white
   before the store.
   At **(232,100)** the rectangle still includes the dot, but the clip
   excludes it. In **Windows**, open **Regions** on the **System Folder**
   row. Show its **Content** region to see (232,100) inside the moved
   folder. For a point inside the clip's bounds but outside its shape, return to
   **Current drawing port**, show **Clip** again, and try **(511,341)**
   at the rounded corner. The overlay leaves that dot clear.
5. Run to **Redraw desktop dot (232,300)**. Select that dot with **Inspect
   pixel**. Row 300 begins at `$01F200`, so x = 232 selects bit 7 of
   `$01F21D`. The dot is white. **Step** writes `$AAAAAAAA` starting at
   `$01F21C`. The selected byte becomes `$AA`, the dot turns black, and
   its neighbour at (233,300) stays white. A later fill with the same
   pattern leaves the dot black.

### Watching Finder repaint System Disk

Resume until System Folder has finished drawing in its new position, then
pause and save **Before closing System Folder**. Its close box is now at
(16,72). Closing the folder uncovers the
System Disk window beneath it. The Window Manager records what needs painting
in the disk window’s **Update** region.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Receive the close-box press | RAM | `$006570` | `1E 1F` | Finder, `RAM word $019B66 = $0001` | _GetNextEvent has returned a mouseDown. Open RAM $019B66 for the 16-byte EventRecord at A6−16. The result byte at (A7) is true. |
| Mark System Disk for repaint | ROM | `$408F82` | `22 D8` | Finder, `A1 = $010E3C` | Step the last MOVE.L (A0)+,(A1)+ of the 44-byte region copy. It writes the two $7FFF terminators. The Update region at RAM $010E14 now includes (46,95). |
| Dispatch the System Disk redraw | RAM | `$00C224` | `4E BA BD F2` | Finder, `A3 = $019D08` | Finder tested System Disk’s Update handle with _EmptyRgn. The region has work to do. Step JSR to enter the drawing routine at $008018 with the WindowPtr on the stack. |
| Begin the System Disk update | RAM | `$00DC6A` | `AD 22` | Finder, `A4 = $019D08` | Finder calls _BeginUpdate for System Disk. Show its Update region to see the area waiting for repaint. |
| Draw the System Disk update | RAM | `$00805C` | `41 EE FF EE` | Finder, `A4 = $019D08` | _BeginUpdate has returned. Update is empty and Visible limits Finder’s drawing to the part that needs repainting. |
| Finish the System Disk update | RAM | `$008100` | `2F 2E FF F6` | Finder, `A4 = $019D08` | _EndUpdate has returned. Visible once again includes the strip of window content above the old folder. |

1. Restore **Before closing System Folder**, arm **Receive the close-box
   press**, and click (16,72) once. Open **Events** and follow its
   EventRecord link to RAM $019B66. The record
   starts with `00 01` (mouseDown), four zero message bytes, and the
   four-byte tick count. The last six bytes, `00 48 00 10 00 00`,
   give y = 72, x = 16 and modifiers = 0. Finder branches to its mouseDown
   handler at `$0065C4`.
2. Run to **Mark System Disk for repaint**. The first longword of the
   copy changed the region header from 10 bytes to 44. The final
   longword completes its shape. Step once and inspect System Disk’s
   **Update** region. Its first bounds are **(63,9,181,422)**, the
   folder’s former frame. The ROM expands the region later in the close.
3. Run to **Dispatch the System Disk redraw**. Finder is still handling
   the click. It walks WindowList from `$09D6`, takes the Update handle
   at offset 122 of each eligible window, and calls `_EmptyRgn` at
   `$00C21C`. For System Disk the result is false. Finder pushes
   WindowPtr `$019D08` and calls `$008018` directly.
   [QuickDraw region traps in *Macintosh Revealed*](https://vintageapple.org/macprogramming/pdf/Macintosh_Revealed_2nd_Edition_Volume_One_1987.pdf#page=194).
4. Run to **Begin the System Disk update**.
   In **Windows**, open **Regions** for **System Disk** and show **Update**.
   The tint covers (46,95), which the folder had obscured. It leaves
   (46,50) clear in the strip that was already visible. Save a checkpoint
   named **Before System Disk repaint** here, just before `_BeginUpdate`.
5. Run to **Draw the System Disk update**. The tint disappears because
   the update region is now empty. Show **Visible**. It includes (46,95)
   and excludes (46,50) while Finder draws.
6. Leave **Visible** on and run to **Finish the System Disk update**.
   Both dots are tinted. The ROM has restored the window’s visible region.
   With the mouse released, the next poll at `$006570` returns false
   and the record’s kind is zero (a null event).

While paused at **Finish the System Disk update** (`$008100`), select
**Before System Disk repaint** in **Checkpoints** and choose **Compare with
current state**. The saved Update region covered 56,146 dots. The comparison
highlights 1,819 that were white at the start and black at the end. Every
highlight is inside that region. The already-visible dot at **(46,50)**
stayed black throughout.

Select the highlighted dot at **(46,95)** on the System Folder icon.
For precise positioning, enter X and Y in **QuickDraw Regions** after
selecting a nearby highlight.
**Inspect pixel** shows bit 1 of RAM `$01BEC5`, now black. Restore
**Before System Disk repaint**. The inspector keeps the same dot, now
white, and the byte reads `$00`. Choose **Run until this pixel changes**.
The lab stops just after QuickDraw executes **`$407C10  EOR.L D0,(A5)`**.
A5 points to `$01BEC2`, so the selected byte is the last of the four in the longword.
Earlier drawing had brought it to `$11`, leaving bit 1 clear. The low
byte of D0 (`$FF`) inverts it to `$EE`, setting bit 1 and turning the dot black.

Look one dot to the right. **(47,95)** is bit 0 of the same byte. It was
white at both ends of the repaint, but `$11` made it black and `$EE` made it white
again. Across the whole repaint, 2,317 distinct dots changed at least once.
The 498 that returned to their starting colour leave no highlight on the map.

To see Finder repaint in response to an **updateEvt**, restore **Two Finder
windows**, arm **Begin the System Disk update** and double-click the System
Disk icon at (471,45). The disk window comes to the front. Open **Events**.
The message is `$00019D08`, the System Disk record in **Windows**. At the
stop, the same WindowPtr is on the stack at 4(A7), the argument Finder is
passing to `_BeginUpdate`.

To catch that delivery yourself, choose **Stop on this event** in **Events**
with **Only this window ($019D08)** checked. Restore **Two Finder windows**,
choose **Run** and double-click System Disk again. The mouse and activation
events pass through. Execution pauses at `$006570`, just after
`_GetNextEvent` returns to Finder. Follow the EventRecord link to RAM
`$019B66`: the first six bytes are `00 06 00 01 9D 08` (kind and WindowPtr).
Run to **Begin the System Disk update** to find that pointer at 4(A7).
Clear **Only this window** before adding a stop to match that event kind for
any window. The **Event stops** list lets you disable or remove either stop.

## Opening and closing Note Pad

From the Finder desktop, press and hold the Apple menu at (20,10), drag
to **Note Pad** at (62,91), and release. The first page explains that the
pad holds eight pages. Click the folded corner at (115,279) to turn to
the blank second page, click in the page, and type `hello`. On this
write-protected System Disk, all five letters reach the accessory. Each
one takes its beep path and the page stays blank. Click the close box at
(113,60) to return to Finder.

**Where does the Macintosh first learn that the disk is protected?**
Choose **Read drive write protection** on a fresh boot. While reading the
boot blocks, the Sony driver selects drive sense 6 (CA0 and SEL high).
At `$401B9E` it reads `$3F` from the IWM at `$DFFDFF`. Bit 7 is clear:
the drive’s active-low `/WRTPRT` signal is asserted. At the stop,
`SPL 2(A1,D1.W)` records `$FF` at `$0CF8` in the driver’s state.
Later, during `_MountVol`, the ROM calls `_Status` at `$403B70`, reads
that `$FF` in the returned drive status at `$03C2`, and sets bit 7 in
the mounted volume’s attribute word. This bit comes from the drive.
[Apple 400K Disk Drive, interface signals][drive-signals]

**What does Note Pad do with that information?** Restore **Finder desktop**,
choose **Check volume write protection**, select **Run to stop**, and open
Note Pad. A2 points to the System Disk volume control block. The following
addresses in RAM are from this cold boot of the verified System Disk.
The accessory is a relocatable `DRVR` resource in the System file.

| Guest PC | What happens |
| --- | --- |
| `$0138BE`, `$0138CE` | Note Pad calls `_GetFileInfo` and `_Open` on **Note Pad File**. The MFS entry at image offset `$08EC` identifies file 5, type `ZSYS`, creator `MACS`. Default permission opens its data fork successfully, returning reference `$005C`. The accessory itself has driver reference −17. |
| `$0138DC` | The accessory calls `_SetEOF` on that file. It asks for eight 256-byte pages, exactly the existing length of `$0800`. This is its first request that requires a writable volume. |
| `$403ED2` | The ROM has checked the software-lock bit and loaded −44 into D0. At **Check volume write protection**, `TST.B 19(A2)` reads `$C0` at `$11CF`. Step the `BMI` to `$403EDA`. Both D0 and the parameter block’s `ioResult` report `wPrErr` on return to `$0138DE`. |
| `$0138F4`, `$013D88` | Note Pad sets byte 9 of its private storage to one, then opens the window. For each key it tests that byte and calls `_SysBeep` at `$013C1C`. The editing path would mark the page dirty and pass the character to TextEdit with `_TEKey` at `$013C08`. |
| `$013FD2`, `$01392A`, `$013A68` | Closing tests and clears the page’s dirty bit. The page is clean, so the branch skips the write. `_FlushVol` and `_Close` both return zero, Finder’s desktop becomes the front window again, and the disk image is byte-for-byte unchanged. |

**What would closing an edited page try to write?** The
[Note Pad acceptance](../../../tests/machines/68000/mac-128k-note-pad.ts)
replays page two from a separate checkpoint. It clears just the accessory’s
private read-only byte in RAM. The drive and the File Manager still report
a protected disk. Now `hello` appears on the page. Closing reaches
`$014042` (`_Write`) with file reference `$005C`, a count of 256 and a
position of `$0100` from the beginning of the file. The buffer starts
with `68 65 6C 6C 6F` and the remaining 251 bytes are zero. On disk
this page would start at image offset `$35D00`. The same ROM protection
test returns −44 at `$014044` before the Sony driver receives a write.
The original page on disk still contains 256 zero bytes.

## Hearing a protected Note Pad keypress

In the laboratory, open Note Pad on the write-protected System Disk, turn
to the blank second page and click in the text area. Enable **Sound** in
Execution. In Disassembly, select **_SysBeep** under **Stop on this
trap**, choose **Run**, and press H once. Note Pad stops at
`$013C1C` before executing `_SysBeep $A9C8`. The word on the stack
requests a ten-tick beep. Disassembly shows **duration = 10 ticks**.
Open its stack address in Memory to see the bytes `00 0A`.
Release the key. Run to **Write a beep sample** and follow RAM $01FD00
in Memory. Step to see the ROM write `$FA`. The next two stores put
`$BD` and `$43` two bytes apart. The intervening bytes still control the drive.
At `$4001F4` the ROM cleared PB7 to open the speaker gate. It filled
the buffer at `$40020C`, then calculated the first 74 samples. At
`$400244` it copies earlier samples forward to fill the other 296 rows.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Request the Note Pad beep | RAM | `$013C1C` | `A9 C8` | Finder | The protected Note Pad calls _SysBeep with a duration of ten ticks on the stack. |
| Write a beep sample | ROM | `$400238` | `10 82` | Finder, `A0 = $07FD00` | MOVE.B D2,(A0) writes to the main sound buffer at RAM $01FD00. The ROM has driven VIA PB7 low and filled the 370 even bytes with $06. |
| Halfway through the beep | ROM | `$40025C` | `1B 7C 00 02 1A 00` | Finder, `D3 = $00000005` | The ROM has five more passes to make through the sound buffer. Save a checkpoint here, then Run to hear the remainder. |
| Return to Note Pad after the beep | RAM | `$013C1E` | `4E 75` | Finder | The ROM has closed the speaker gate and returned from _SysBeep. Note Pad is about to execute RTS. |

To follow the whole call, save a checkpoint at **Request the Note Pad beep**
with H released. Choose **Step over** in Execution. The ROM consumes the
two-byte duration argument and executes `JMP (A0)` at `$400942`. Execution
pauses at `$013C1E`, before Note Pad's `RTS`. Restore the checkpoint, mark
the clock, and run to **Return to Note Pad after the beep**. From the
recorded trap checkpoint both paths take **144,063 VIA E periods (183.9 ms)**
and produce the same CPU state, screen and 4,093 sound samples.

Step over also follows `JSR` and `BSR` through nested calls and interrupts.
An inline Toolbox trap resumes at the following word. The auto-pop form,
used in assembly glue, resumes at the return address on the caller's stack.
[Operating-system traps](#operating-system-traps) resume at the next word.
For other instructions, Step over executes the selected instruction once.

Choose **Halfway through the beep** and run to the stop. D3 holds the
remaining loop count. Save a checkpoint here. Restore it, choose **Normal**,
and click **Mark clock** in Execution. Run to **Return to Note Pad after the
beep**. From the recorded laboratory checkpoint the marker reads **64,561
VIA E periods (82.4 ms)** at the modeled 783,360 periods per second.
Restoring a checkpoint or powering on clears the
marker. Restore the same checkpoint, choose **Unlimited**, mark the clock
again, and run to the same stop. Both readings agree. The ROM raises PB7 at
`$400266` and returns to `$013C1E` with identical registers, screen pixels,
and scanned speaker samples. Unlimited mutes browser playback, and pausing
clears queued audio. The page stays blank. To hear the remaining samples,
restore the midpoint and choose **Run** in Normal. Pressing H during Normal
Run plays the whole beep, about 184 ms in the [original-ROM
acceptance](../../../tests/machines/68000/mac-128k-sound.test.ts).

To find the return from inside the ROM, start at **Request the Note Pad
beep** and run to **Halfway through the beep** at `$40025C`. In **Call Stack**,
select **`_SysBeep`**. Its row shows the trap at `$013C1C`, the Line-A
dispatcher at `$401018`, and the return to Note Pad at `$013C1E`. Mark the
clock and choose **Step out** in Execution. Five interrupts run before Note
Pad regains control. From the recorded midpoint, the named return stop and
Step out scan the same 1,834 remaining speaker samples in 64,561 VIA E periods.

The panel lists observed subroutine calls, Line-A traps and hardware
interrupts, innermost first. Choose an outer frame to run until its caller
resumes. Checkpoints retain their observed frames across a page reload.
For an older checkpoint without call history, restore a point before the
call and run through its entry to see the frame.

The sound circuit fetches one word for each of 370 scanlines. The upper
byte is an unsigned speaker sample, centred at `$80`. The lower byte
supplies the floppy spindle-speed code. VIA PA3 selects the main buffer
at `$01FD00` or the alternate at `$01A100`. One sample per 352 processor
clocks at 7.8336 MHz gives 22,254.55 samples per second. The model uses
the raster declared above, so each interval between CA1 pulses contains
exactly 370 samples. Its eight volume settings approximate the hardware's
20 dB range with equal steps in decibels. Timer 1 square-wave sound and
the analogue speaker response remain unmodeled. [Macintosh Hardware][hardware] · [Burrell Smith, “Macintosh System Architecture”](https://vintageapple.org/byte/pdf/198402_Byte_Magazine_Vol_09-02_Benchmarks.pdf#page=34)

## Writing one sector through the Sony driver

The first two 256-byte pages of Note Pad File share logical block 430,
at image offsets `$35C00–$35DFF`. On the 400K Sony drive this is track
38, sector 2. That track has ten sectors. The 2:1 interleave places
sector 2 in physical slot 4, counting from zero.

The [native sector acceptance](../../../tests/machines/68000/mac-128k-sector-write.test.ts)
mounts a writable copy of `system1.img` before power-on. When the original
ROM has read the boot blocks and branches to `$01008A`, the test supplies
a small caller in guest RAM. It issues a synchronous `_Write` and `_Read`
to drive 1, driver reference −5. Both parameter blocks request 512 bytes
from the beginning of block 430. The source at `$011000` contains a known
pattern, and the destination at `$011400` starts filled with `$CC`.

| Guest PC | What crosses the bus |
| --- | --- |
| `$010090` | `_Write` enters the ROM through the line-A vector. The driver seeks the track and reads its address fields until it finds sector 2. |
| `$4023E6` | With Q6 high, the first store of `$FF` to `$DFFFFF` raises Q7 and starts writing just past the address epilogue. |
| `$4023F2`, `$4023F6` | A read at `$DFF9FF` lowers Q6 to check the write handshake. A store at `$DFFBFF` raises Q6 to send the next byte. Across the whole burst the ROM makes 716 ready checks after the first store. The stream begins `FF 3F CF F3 FC FF D5 AA AD 9A`. The final `9A` is the GCR code for sector 2. |
| `$4024EE`, `$402504` | The ROM emits `DE AA FF FF` and lowers Q7. The 717-byte burst contains the twelve tags, the 512 payload bytes and their checksum. The mounted image replaces one sector. At `$010092` the guest sees zero in D0 and `ioResult`, with `ioActCount` equal to 512. |
| `$010098` | `_Read` requests the same block into the second buffer. The ROM decodes the disk stream again. Its stores at `$402236`, `$40224A` and `$402266` fill `$011400–$0115FF`. Every byte matches the source. |

Restoring a checkpoint after the 360th write byte resumes the partial field
and reproduces the finished disk and CPU state. Repeating the guest calls
with the default protected mount returns −44 for the write, transfers zero
bytes and reads the original sector. The native write test compares all
409,600 bytes of the writable copy against the original with just block
430 replaced.

## Saving a Note Pad page across a fresh boot

When Note Pad returns from `_Write`, can you turn the power off yet?
The answer depends on where the bytes are. Note Pad writes a 256-byte
page. The Sony drive writes a whole 512-byte sector. The File Manager
keeps the first page in the cache while it replaces the second.

1. In **Media** insert `system1.img`, choose **Make writable copy**,
   then **Fresh power-on** and **Run**. The ROM checks write protection
   at mount time. Open Note Pad from the Apple menu. Turn the folded
   corner, click on page two, type `hello` and pause before closing it.
2. In **MFS disk**, select **Note Pad File**, **Data**, offset `0100`.
   Arm **Watch Write** and **Stop on sector write**. Run to **Write
   Note Pad page two** and click the close box while the machine runs.
   The page starts at RAM `$00E1AE`. The top byte of the buffer pointer
   is `$80`, outside the 68000’s 24 address lines.
3. Choose **Run**. Watch Write stops at `$0140E8`. Open **Disk I/O**.
   Follow `_BlockMove` at `$404780` from the caller to RAM `$00132C`.
   The cache holds `68 65 6C 6C 6F`, but image `$35D00` still holds
   zero. The ROM has set bit 15 of the tag at RAM `$00122A`, changing
   `$01AE` (430) to `$81AE`. Save a checkpoint here. An export now
   would lose the edit.
4. Run to **Flush Note Pad** and then **Commit sector 430**. Step once
   to lower the write gate. **Disk now** shows the new bytes. Choose
   **Run** to catch Sony completion at `$401174`. **Last flush** links
   the original page buffer to the cache and the image. All 256 bytes
   match. The ROM still has to clear the dirty bit.
5. Restore the checkpoint and choose **Run**. The sector stop should
   repeat without another Watch Write. Run to **Finish the Note Pad
   flush**. Select the sector 430 request again. Its enclosing
   `_FlushVol` has returned zero after writing the directory too.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Write Note Pad page two | RAM | `$0140E6` | `A0 03` | Finder, `RAM word $00122A = $01AE` | The 256-byte page at RAM $00E1AE begins with hello. Watch Write at data offset $0100 catches the return to Note Pad. |
| Flush Note Pad | RAM | `$0139CE` | `A0 13` | Finder, `RAM word $00122A = $81AE` | The high bit of the tag marks the sector dirty. Compare RAM $00132C with image $35D00 in Disk I/O. |
| Commit sector 430 | ROM | `$402504` | `4A 39 00 DF FD FF` | Finder, `RAM long $0003D2 = $00035C00`, `RAM word $00122A = $81AE` | Step once. TST.B $DFFDFF lowers Q7. The image now contains the new page, before the driver reports completion. |
| Finish the Note Pad flush | RAM | `$0139D0` | `4E 75` | Finder, `RAM word $00122A = $0004` | Check D0 and select sector 430 in Disk I/O. The same buffer now holds directory sector 4. |

| Guest PC on the writable boot | What happens when the window closes |
| --- | --- |
| `$0140E6` | Note Pad calls `_Write` with file reference `$005C`, position `$0100` from the start, and 256 bytes at `$00E1AE`. The first five are `68 65 6C 6C 6F` and the rest are zero. The accessory loaded at `$013912` on this boot. The same instruction was at `$014042` on the protected boot. |
| `$0140E8` | The call returns zero with `ioActCount = 256` and the file position advanced to `$0200`. Block 430 is in the volume’s sector buffer at `$00122C`. Its first half still holds page one. Its second half holds the edited page. The mounted image still contains a blank page two. |
| `$0139CE`, `$40467A` | Note Pad calls `_FlushVol`. The File Manager issues a 512-byte asynchronous `_Write` to Sony driver −5 with that same buffer and disk offset `$35C00`. The driver selects track 38, sector 2. At `$402504` it lowers the IWM write gate and the new page appears at image offset `$35D00`. |
| `$0139D0`, `$013B0E` | The flush also writes directory block 4. Both `_FlushVol` and `_Close` return zero and Finder regains the desktop. |

The lab links a buffered write to a successful Sony request only while
the same disk, fork allocation, cache address and copied bytes agree.
It compares the whole copied range with the image at completion. A
replacement disk or an overlapping edit breaks the earlier link.
**At _Write** preserves the first eight bytes for comparison, even
after the directory reuses the buffer. Memory links always show live RAM.

The [save and reopen acceptance](../../../tests/machines/68000/mac-128k-note-pad-save.test.ts)
compares the entire exported image with its source. The five letters appear
at `$35D00–$35D04`. The other four changed bytes, `$091A–$091D`, hold the
MFS modification date of **Note Pad File**, which the guest sets to zero
on this boot. All 256 bytes of page one survive.

A second Macintosh starts from reset with just the ROM and this exported
400 KiB image mounted read-only. Opening Note Pad reads the original
first page. Turning its folded corner reads file position `$0100` into a
new buffer and draws `hello` on screen.

To repeat the check in the laboratory, wait for the Note Pad window to close,
pause, and choose **Export disk**. Insert the downloaded `system1-saved.img`
and choose **Fresh power-on**. Open Note Pad and turn to page two again.
A checkpoint also remembers the disk’s write permission, sector tags and
any write still in progress. The raw export contains the committed sector payloads.

## Duplicating System in Finder

Boot a writable copy of the original System Disk. Double-click **System Disk**,
then **System Folder**. Drag the folder’s title bar up so its contents are in
view. Select **System** and choose **File → Duplicate** (Command-D). Finder
names the seventh item **Copy of System**. Enlarge the window with the
bottom-right size box to see the second row of icons.

System gives the copy operation two different jobs. Its data fork is
4,608 bytes. Its resource fork is 137,728 bytes and includes the resources
the Macintosh used during startup. Finder copies both through the ROM File
Manager, using a buffer small enough to fit in the 128K machine.

| Finder instruction | What to follow |
| --- | --- |
| `$00CB68` · `_Create` | Finder has read the source data fork. Its parameter block now names **Copy of System**. The call returns zero. The new MFS directory entry receives file number 8. |
| `$00CBD4` · `_Write` | Finder writes all 4,608 data bytes in one call. The Sony drive writes logical sectors 450–458. At this point the master directory block on disk still reports seven files. |
| `$00CB7C` · `_OpenRF` | Finder opens the resource fork of **System**, then that of **Copy of System**. It returns to the same `_Write` instruction ten times with 13,312 bytes and once with the final 4,608. |
| `$00CB42`, `$00D0BA` · `_FlushVol` | Finder flushes the file copy, then its desktop information. The exported volume records eight files, next file number 9, and 37 free allocation blocks, down from 177. |

Just before the first flush, the on-disk entry already names **Copy of System**
and points to data block 219, but its resource-fork pointer is still zero.
In RAM the volume control block at `$11BC` already counts eight files and
holds a pointer to the 587-byte allocation map at `$1434`. When the flush
returns at `$00CB44`, that map matches the bytes in disk sectors 2 and 3,
and the directory entry points to resource block 224.

Both directory entries are in logical sector 4. **System** is file 2 at
image offset `$083A`. **Copy of System** is file 8 at `$09B0`. Both have
type `ZSYS` and creator `MACS`. Each entry gives the first allocation
block and length of each fork. To find the subsequent blocks, follow the
packed 12-bit links starting at image offset `$0440`. A link of 1 ends the
chain. On this 400 KiB image each allocation block spans two 512-byte sectors.

| Fork | Logical bytes | System allocation chain | Copy of System allocation chain |
| --- | ---: | --- | --- |
| Data | 4,608 | 7 through 11 | 219 through 223 |
| Resource | 137,728 | 12 through 146 | 224 through 358 |

To replay the sequence, pause with **System** selected, run to **Create the
file copy**, and press Command-D. From that stop, run to **Flush the copied
file**, then **Finish the desktop flush**. If the long copy reaches the
laboratory’s instruction limit, choose **Run to stop** again to continue.
At the last stop choose **Export disk**. Insert the download and choose
**Fresh power-on**, then **Run**. Finder restores the seven-item System Folder.
Enlarge it to see both names.
The [duplicate-file acceptance](../../../tests/machines/68000/mac-128k-finder-duplicate.test.ts)
checks the rendered labels and follows all four allocation chains on the
newly booted disk, comparing each fork byte for byte with the original image.

## When does the Trash free the blocks?

Insert the preceding walkthrough’s exported disk, choose **Make writable copy**,
and boot it. Drag the bottom-right corner of System Folder down far enough
to see **Copy of System**. Leave the Trash icon visible. Drag the copy to the
Trash, then double-click the Trash. Its window shows **Copy of System** and
**1 item**. System Folder now shows **6 items**, and available space still
reads **37K**. Close the Trash window. At this point an export matches the
starting image byte for byte. File 8 still owns blocks 219–223 and 224–358.

1. Pause and run to **Delete the trashed file**. Choose **Special → Empty
   Trash**. At `$00D724` Finder passes `_Delete` the name **Copy of System**
   and volume reference `$FFFF`.
2. Run to **Store an allocation link**. On the first visit D3.W is `$00DB`
   (block 219). At `$1578` the ROM changes `00 10 DC 0D` to `00 10 00 0D`.
   The link to block 220 is now zero, the MFS code for free.
   The surrounding bits belong to other blocks. The store runs five times
   for the data fork and 135 times for the resource fork.
3. Run to **Return from file deletion**. D0 is zero. The volume control block
   in RAM reports seven files and 177 free blocks. The File Manager has cleared
   the copy’s directory entry at `$13DC` in its sector buffer. The buffer’s
   sector word is `$8004`, marking sector 4 for writing. The mounted image
   still has an active entry at `$09B0` and only 37 free blocks.
4. Run to **Finish the Trash flush**. Finder’s `_FlushVol` at `$00D098`
   sent three 512-byte writes to the Sony driver. It wrote directory sector 4
   first, then sectors 2 and 3 with the volume header and allocation map. The next
   file number remains 9. The 140 released blocks keep their old payload
   bytes until MFS allocates and writes them again.

Choose **Export disk**, insert the download, and use **Fresh power-on** and
**Run**. Finder restores System Folder with six items, including **System**,
and reports **181K available**. The [Trash acceptance](../../../tests/machines/68000/mac-128k-finder-trash.ts)
checks each released link, the directory write, and the cold-booted original’s
4,608 data bytes and 137,728 resource bytes against the original System Disk.

## Drawing a pencil stroke in MacPaint

The January 1984 **Write/Paint** disk boots its own copy of Finder and includes
MacPaint 1.0. In the Finder 1.0 archive, the Disk Copy image is named
`Write:Paint.image`. Its raw sector data starts at byte 84. Copy the next 409,600 bytes to
`write-paint.img` for the laboratory. The SHA-256 of that raw image is
`3e84410645da6251d2a96f1f76bc170b40015a95cbd277f84b5f62393ad400c0`.
[Early Macintosh disk archive](https://earlymacintosh.org/disk_images.html)

1. Load `mac128.rom`, insert `write-paint.img`, and choose **Make writable
   copy**, **Fresh power-on**, then **Run**.
2. Double-click **Write/Paint**, then **MacPaint**, the second icon in the
   top row. While the title reads **MacPaint by Bill Atkinson**, the program
   is still starting. It creates two scratch files, **Paint1** and **Paint2**.
   Wait until the window says **untitled** and the **Goodies** menu appears.
3. Click the pencil at screen **(54, 105)**, just to the right of the brush.
   Drag horizontally from screen **(144, 112)** to **(160, 112)**. Release
   the button and move the pointer off the paper to see both ends of the line.

The paper on screen starts at **(80, 48)** and shows 416 × 240 pixels. The
stroke therefore runs from **(64, 64)** to **(80, 64)** within the visible
canvas. MacPaint’s working bitmap has its own origin at page **(80, 120)**.
The same stroke runs from **(144, 184)** to **(160, 184)** on the page.

Each row of the working bitmap occupies 52 bytes. On this boot the pencil
changes three bytes at `$01473E` from `00 00 00` to `FF FF 80`. In screen
memory the same three bytes appear at `$01C312`. Each set bit is one black
pixel, giving 17 in all. The [pencil acceptance](../../../tests/machines/68000/mac-128k-macpaint.test.ts)
checks the whole visible canvas and its working bitmap before and after the
drag. Set `MAC128_ROM` and `MAC128_MACPAINT_DISK` to the ROM and raw Write/Paint
image to include it in the 68000 tests.

### Purging and reloading MacPaint's title

The title **MacPaint by Bill Atkinson** lives in a 26-byte resource.
Its first byte, `$19`, counts the 25 characters that follow. The type
code is four bytes long, so `STR` ends with a space. The disk holds
one copy. Watch what happens to the copy in the application heap.

1. Boot the writable **Write/Paint** copy as above. Open the disk in
   Finder, pause, then run to **Before MacPaint purges its title**.
   Double-click MacPaint while the machine runs. Save a checkpoint here.
2. Click the stop's **MacPaint / STR 2201** link and choose **Follow in
   Heap**. Check **Purge** and **Reload** under **Stop on**. Open
   **History** and choose **Run**. At `$402E40`, `CLR.L (A1)` empties
   master pointer `$004DF4`. Its map slot at `$00C660` still holds the
   handle. The old data at `$00C224` can now be reused.
3. Choose **Run** again. The ROM writes `$00CFE0` into the same handle at
   `$402FDA`. **Allocated** means that space is ready. The bytes there
   still differ from the title. The Resource Manager calls `_Read` at
   `$40DEEA` with that buffer and a count of 26. At `$40DE64`,
   `OR.B D1,(A0)` sets the resource and purgeable bits. **Reload** stops
   here. The map has moved too, so the slot is now at `$00C276`.
4. Choose **Compare with disk**. The MFS inspector follows the live
   handle to `$00CFE0` and compares all 26 bytes with MacPaint's resource
   fork at `$B0FE` (image `$3C8FE`). The **Heap handle** and **RAM**
   addresses open Memory.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect | Disk bytes |
| --- | --- | --- | --- | --- | --- | --- |
| Before MacPaint purges its title | RAM | `$00B09C` | `A0 2D` | MacPaint, `RAM long $004DF4 = $6000C224` | Follow the title in Heap. Arm Purge and Reload for the handle at RAM $004DF4. Compare the original string at RAM $00C224 with the bytes on disk. | MacPaint / `STR  2201 +$0000` |

An empty handle may also belong to a resource that has never been read.
**Reload** requires a purge observed while following this resource. A
checkpoint saved between the two stops remembers that purge, even if you
clear History. Releasing or replacing the handle ends the sequence.

Finder can do this too. On **System Disk**, follow **Finder / STR# 128**
from the desktop and open **Note Pad**, **Alarm Clock** and **Calculator**
from the Apple menu, letting each finish opening. On this run, making
room for Calculator purged Finder's string list. Double-clicking System
Disk brought the list back through handle `$004DC4`. Its 1,016 bytes
matched the Finder resource fork at `$9839`. Finder expands its map in
RAM, so the inspector looks up the type and ID in each map independently.

### Catching the instruction that lights the first dot

Select the pencil in the blank **untitled** window, park the pointer off
the paper at (72,24), pause, and save **Blank canvas**. Run and draw from
(144,112) to (160,112). Release the button, return the pointer to the same
parking spot, let it settle, and pause. The Macintosh draws its cursor
into screen RAM, so leaving it elsewhere also changes the screen comparison.

1. In **Checkpoints**, select **Blank canvas** and choose **Compare with
   current state**. The map highlights the 17 dots of the stroke. The first
   dot changed from white (`#FFFFFF`) to black (`#000000`).
   Choose **Inspect (144,112)** to open the left end of the stroke. The readout shows
   **RAM $01C312 = $FF · bit 7 · black**. Each row occupies 64 bytes, so
   the address is the main screen base `$01A700` plus 112 rows and 18 bytes.
2. Restore **Blank canvas**. The inspector keeps the selected coordinates
   and reads the restored RAM. Now the byte is `$00` and the dot is white.
3. Choose **Run until this pixel changes** and start the same pencil drag
   at **(144,112)**. The Mac accepts the mouse press. Execution stops just
   after **`$00A9E4  MOVEM.L D0-D7/A2-A6,(A1)`**. The byte at `$01C312`
   changed from **`$00` to `$80`**, lighting the leftmost dot. Disassembly
   shows the completed store and the next PC, `$00A9E8`.

### Three stops for one pencil press

Restore **Blank canvas**. In **Inspect pixel**, select **(144,112)** while
paused. In **Disassembly**, choose **Set the pencil bit** and **Run to stop**.
Press the pencil once at **(144,112)**. The arrow marks the instruction
about to execute.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Set the pencil bit | ROM | `$406DAA` | `8D 54` | MacPaint, `A4 = $01473E` | Open the A4 link in Memory. Step QuickDraw’s OR.W to change the working byte from $00 to $80. The dot on screen stays white. |
| Load the bitmap row | RAM | `$00A9E0` | `4C D0 7C FF` | MacPaint, `A0 = $014736` | Step the MOVEM.L. The working byte is eight bytes into the row. D2 now holds $80000000 and the dot is still white. |
| Copy the row to the screen | RAM | `$00A9E4` | `48 D1 7C FF` | MacPaint, `A1 = $01C30A` | Step the MOVEM.L. The high byte of D2 reaches screen RAM at $01C312. Bit 7 turns the dot black. |

At each stop, choose **Step** to see its effect, then select the next
stop and choose **Run to stop**. All three follow the same press. The
screen copy immediately follows the row load, so its stop is already
at the arrow after you step the load.

The **When** column names the current application (the Pascal string
`CurApName` at `$0910`). The address register selects the working byte
or row for this drawing on the Write/Paint disk. The 68000 presents the
low 24 bits of each pointer on its address bus.

### Following the bit from QuickDraw to the screen

The address in **Inspect pixel** opens **Memory** at the selected screen
byte. Memory shows the entire physical RAM bank, including during the ROM
overlay. **Watch writes** stops after a CPU instruction or interrupt entry
stores to the selected byte through any RAM mirror. Storing the same value
also stops. **Watch reads** follows CPU data reads, including PC-relative
operands, stack bytes and exception vectors. Fetching an opcode or extension
word runs through. You can watch one byte for reads and one for writes.
Each watch survives checkpoint restore. Select its address and toggle the
same button again to clear it.

1. Click **$01C312** in the pixel readout. In the Memory header enter
   **$01473E**, press Return and choose **Watch writes**. Restore **Blank
   canvas**. Both bytes now hold `$00`, the dot is white, and the watch is still armed.
2. Choose **Run** and press the pencil at **(144,112)**. The first stop is
   QuickDraw’s **`$406DAA  OR.W D6,(A4)`** in ROM. A4 points to `$01473E`.
   The low word of D6 is `$8000`, so the store sets bit 7 of the first
   byte, **`$00 → $80`**. The screen readout still shows a white dot.
3. Keep **$01473E** selected, choose **Watch reads**, then **Run**. The same
   pencil press now stops just after **`$00A9E0  MOVEM.L (A0),D0-D7/A2-A6`**.
   MacPaint read one 52-byte row from A0 (`$014736`). D0 and D1 took the
   first eight bytes. D2 took the next four, `80 00 00 00` at `$01473E`.
   Registers shows **D2 = `$80000000`**. The next PC is `$00A9E4`, and
   Inspect pixel still shows **`$01C312 = $00`**, white.
4. Choose **Step** once. **`$00A9E4  MOVEM.L D0-D7/A2-A6,(A1)`** copies
   that row to the screen starting at A1 (`$01C30A`). Eight bytes later,
   at **`$01C312`**, the high byte of D2 changes **`$00 → $80`**.
   Bit 7 is set, the dot is black, and the next PC is `$00A9E8`.

The pencil at **(145,112)** sets bit 6 of the same byte that **(144,112)**
uses for bit 7. Both presses reach the same `MOVEM.L` instruction. You can
tell them apart by the byte it reads.

1. Beside the `$00A9E0` read in Memory, choose **This value ($80)** and
   **Any value**. Under **Instruction access stops**, disable the entry
   without `= $80`. Turn off **Watch reads** and **Watch writes** at
   `$01473E`. The two saved stops survive checkpoint restore and page reload.
2. Restore **Blank canvas**, choose **Run**, and press at **(144,112)**.
   QuickDraw sets the bit in the working bitmap. MacPaint stops after
   reading `$80` at `$00A9E0`. D2 holds **`$80000000`**, the next PC is
   **`$00A9E4`**, and the screen byte is still **`$00`**, white.
3. Restore **Blank canvas** and select **(145,112)** in **Inspect pixel**.
   Choose **Run until this pixel changes** and press there once. The read
   of `$40` runs through the `$80` stop. The following store at `$00A9E4`
   changes `$01C312` to **`$40`** and the selected dot turns black.
4. Enable the **Any value** entry, restore **Blank canvas**, choose **Run**,
   and press at **(145,112)** again. This time the read of `$40` stops at
   `$00A9E0`, with **D2 = `$40000000`** and the dot still white.

## Saving and reopening Pencil Test

### Trace File → Save

With the 17-pixel stroke on screen and a writable Write/Paint disk mounted,
choose **File → Save** and type `Pencil Test`. Pause with the dialog still
open. In **Disassembly**, choose **Pack row 184** and **Run to stop**, then
click **Save** in MacPaint.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Pack row 184 | ROM | `$409D5C` | `10 18` | MacPaint, `A1 = $012F9A` | PackBits is about to read the first of 72 bytes from RAM $01296A through A0. The stroke starts 18 bytes into the row. A1 points to the packed destination. |
| Write the packed row | RAM | `$00AD16` | `A0 03` | MacPaint, `A0 = $011D46` | MacPaint calls _Write. The parameter block at A0 points to the write buffer at RAM $012C2A. Open RAM $012F9A to see row 184 inside it. |

At the first stop, `MOVE.B (A0)+,D0` reads the row’s first white byte.
The preceding 184 white rows each took two packed bytes. Together with the
512-byte header they put row 184 at fork offset `$0200 + 184 × 2 = $0370`.
Choose **Write the packed row** and **Run to stop**. MacPaint passes the
whole document to the File Manager in one call. In the parameter block,
`ioBuffer` (+32) points to `$012C2A`, `ioReqCount` (+36) is 2,048, and
`ioPosOffset` (+46) is zero from the start of the fork. Follow the row
link in Memory and read the eight bytes at `$012C2A + $0370 = $012F9A`.

### Watch Pencil Test by name

How can you follow a byte before its file has a number? Try the same save
from the dialog, with the drawing still untitled. In **MFS disk → File
stops**, enter `Pencil Test` exactly, choose **Data**, set the offset to
`0370` and choose **Watch creation**. The watch belongs to the selected
drive and volume. Choose **Run**, click **Save** and open **Disk I/O**.
Choose **Run** after each stop unless you want to inspect a step more closely.

| First save on Write/Paint | What the watch follows |
| --- | --- |
| `_Create` at `$00AC2E` | On return, file 16 has a directory entry at RAM `$001360` in the dirty copy of sector 5. The corresponding position in the image is `$0B34`. The disk still has no entry there. |
| `_Open` at `$00AC8A` | Reference 152 points to the file control block at `$0010E2`. Both length and allocated space are zero. The first directory write publishes an empty file. |
| Sector 719 at `$402504` | The Sony driver is writing four sectors beginning at 718. The second data field now contains the eight bytes from RAM `$012F9A` at image offset `$59F70`. The directory still says zero bytes. |
| `_Write` at `$00AD16` | All four sectors have been written. The File Manager returns a count of 2,048 and advances the mark to `$0800`. |
| `_SetEOF` at `$00ACD2` | MacPaint sets the logical length to 2,048. Both allocation blocks are already in use. |
| `_FlushVol` at `$00A1D0` | Sector 5 publishes the length. Sectors 2 and 3 carry the volume header and allocation map. Only now can the on-disk chain verify the row. Choose **Find in MFS**. |
| `_Close` at `$00ACB0` | The File Manager clears the open record. Disk I/O keeps the captured addresses, allocation and bytes. Memory links show the current contents. |

After `_Open`, try **Run to stop** with the following stop selected.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Commit the packed row | ROM | `$402504` | `4A 39 00 DF FD FF` | MacPaint, `RAM long $0003D2 = $00059C00`, `RAM word $0003CE = $0200` | The driver has finished 512 bytes. Save a checkpoint and step once to lower the write gate for sector 719. Compare RAM $012F9A with image $59F70 in Disk I/O. |

Restore that checkpoint and choose **Run**. The sector stop should repeat.
In the open record, offsets +6, +8 and +12 give the first block, logical
length and allocated length. The volume control block points to the
live allocation map at `$001434`. Each pair of 12-bit entries occupies
three bytes. Block 353 is the odd entry at index 351, so the low twelve
bits at `$001642` give `$162` (354). The next entry is 1, the end of
the chain. The inspector follows these links in RAM while the disk
still describes an empty file.

The watch follows the first matching open through close. It shows up
to eight bytes from the selected offset within one directly written
sector. A buffered file such as [Note Pad](#saving-a-note-pad-page-across-a-fresh-boot)
has a separate cache path. Quit releases MacPaint’s scratch files and
the directory entry moves to `$0AC0`. File 16 still identifies the drawing.

### Compare the exported drawing

Choose **Run**. When the document title changes to **Pencil Test**, choose
**File → Quit**. Finder shows the drawing as the fifth icon in the top row
of **Write/Paint**. Pause the laboratory and choose **Export disk**.

In this export the drawing is file 16. Its MFS directory entry at `$0AC0`
has type `PNTG` and creator `MPNT`, the signature that associates it with
MacPaint. The resource fork is empty. The 2,048-byte data fork occupies
allocation blocks 353 and 354, or disk sectors 718 through 721.

In the laboratory, insert the exported disk and choose **Media → Inspect
files**. Select **Pencil Test**, **Data**, offset `$0370` and **8** bytes.
Expand **Allocation chain** to see `353 → 354`. Offset `$0370` is still
in the first 1,024-byte allocation block. Its first sector is
`16 + (353 − 2) × 2 = 718`. The requested byte is in the second sector,
at `719 × 512 + $170 = $59F70` in the image. The inspector reads the mounted
disk even before power-on. After a guest write, pause to inspect the updated
sectors. [Apple’s MFS directory and allocation map](https://vintageapple.org/inside_o/pdf/Inside_Macintosh_Volume_IV_1986.pdf#page=173)

The first 512 bytes hold the MacPaint header. Then come 720 separately
packed rows, each expanding to 72 bytes for a full page width of 576 pixels.
On row 184, fork offset `$0370` (image offset `$59F70`) holds the same eight bytes as the write buffer,
`EF 00  02 FF FF 80  CE 00`. These three PackBits runs produce 18 zero
bytes, the three literal bytes `FF FF 80`, and another 51 zero bytes.
Bit 7 is the leftmost pixel in each byte. That places the first black pixel
at x = 144 and the last at x = 160. Every other row decodes entirely to
white. The packed picture ends at fork offset `$07A6` (exclusive), leaving
90 trailing bytes outside the picture. [Apple’s MacPaint document format](https://leopard-adc.pepas.com/technotes/pt/pt_24.html)

### Trace Finder reopening Pencil Test

Insert the exported image, choose **Make writable copy** for MacPaint’s
scratch files, then **Fresh power-on** and **Run**. When Finder restores
the Write/Paint window, pause. In **Disassembly**, choose **Read the packed
row** and **Run to stop**. Double-click **Pencil Test** at screen **(301, 87)**
once. Both stops follow that document open.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Read the packed row | RAM | `$005F4C` | `3E 1F` | MacPaint, `A3 = $00DC30` | The File Manager has filled the read buffer at RAM $00DC30. Open RAM $00DDA0 to see the eight bytes from fork offset $0370. Step to load the end-of-file result into D7.W. |
| Unpack row 184 | ROM | `$409E14` | `20 08` | MacPaint, `A0 = $00DDA8` | UnpackBits has consumed all eight bytes. Open RAM $012A62 for the 72-byte decoded row, or RAM $012A74 for the three bytes containing the stroke. A0 and A1 point just past the input and output. |

MacPaint first reads the 512-byte header. Its next `_Read` requests 12,800
bytes starting at fork offset `$0200`. The File Manager delivers the
remaining 1,536 bytes and returns `eofErr` (−39, `$FFD9`). MacPaint accepts
that short read. Row 184 starts `$0370 − $0200 = $0170` bytes into this
buffer. At `$00DC30 + $0170 = $00DDA0`, Memory shows `EF 00 02 FF FF 80 CE 00`.

Choose **Unpack row 184** and **Run to stop**. The ROM has written 18 zero
bytes, the literals `FF FF 80`, and 51 more zero bytes. A1 has advanced
from `$012A62` to `$012AAA`. Choose **Run** and move the pointer off the
paper. The restored stroke spans screen **(144,112)** through **(160,112)**,
or x = 64 through 80 on visible canvas row 64.
The [round-trip acceptance](../../../tests/machines/68000/mac-128k-macpaint.test.ts)
checks the entire page in the exported data fork and compares all 416 × 240
visible pixels after the fresh boot.

## Revising Sample Memo in MacWrite

The [Write/Paint disk](#drawing-a-pencil-stroke-in-macpaint) also contains
MacWrite and a formatted letter, **Sample Memo**. Its Finder type is
`WORD` and its creator is `MACA`. Double-clicking the document opens it
in MacWrite. The first page is dated July 16, 1984, from Elizabeth to
Robert, with the subject “Finance Meeting Agenda.”

1. Load `mac128.rom`, insert the original `write-paint.img`, and choose
   **Make writable copy**, **Fresh power-on**, then **Run**.
   Double-click **Write/Paint**, then **Sample Memo**, the fourth icon on
   the top row at (237,87). Wait for the text to appear.
2. Double-click **Robert** on the **To** line at (111,179) and type
   `Robin`. The selection covers just the recipient’s name. The sender,
   subject, and line breaks below it stay in place.
3. Choose **File → Save As…**. The filename **Sample Memo** is already
   selected. Type `Revised Memo`, keep **Entire Document** selected, and
   click **Save**. When the window title reads **Revised Memo**, choose
   **File → Quit**. Wait until Finder shows both memos, then pause and
   choose **Export disk**.
4. Insert the exported image, choose **Make writable copy**, and use
   **Fresh power-on** and **Run**. Pause when Finder shows both documents
   and save a checkpoint. Run and double-click **Revised Memo** at
   (301,87) to see **Robin**. Restore that Finder checkpoint, run, and
   double-click **Sample Memo** at (237,87) to see **Robert**.

To find the edit on disk, choose **Inspect files**, select either memo’s
**Data** fork, set **Offset (hex)** to `028B`, and leave **Bytes** at 8.
The first six bytes in the original are `52 6F 62 65 72 74` (“Robert”). The copy starts with
`52 6F 62 69 6E 0D` (“Robin” and the paragraph’s carriage return).
Both data forks occupy 2,018 bytes. The two-byte paragraph length at
`$027E` falls from `$0012` to `$0011`.

The [MacWrite acceptance](../../../tests/machines/68000/mac-128k-macwrite.test.ts)
compares both original forks byte for byte with the supplied disk. After
booting the export, it checks each document against its own 490 × 236
screen area captured before quitting, including the surrounding text and spacing.

## Copying a picture from MacPaint to MacWrite

The original Macintosh runs one application at a time. To put the pencil stroke
into a letter, MacPaint has to leave behind something MacWrite can draw after
MacPaint quits. The disk’s **Clipboard File** carries a QuickDraw picture
between them.

1. Insert the writable disk exported in [Pencil Test](#saving-and-reopening-pencil-test),
   choose **Fresh power-on** and **Run**, then double-click **Pencil Test** at
   (301,87). In MacPaint choose the dotted rectangular selection tool at (55,39).
   Drag from (136,104) to (168,120) to enclose the stroke in a 33 × 17 rectangle.
   Choose **Edit → Copy**, then **File → Quit**.
2. In Finder, double-click **Sample Memo** at (237,87). Click the blank line
   beneath “Finance Meeting Agenda” at (43,244) and choose **Edit → Paste**.
   The 17 black dots now run from (51,243) to (67,243). The text below moves
   down to make room for the picture.
3. Choose **File → Save As…**, type `Illustrated Memo`, keep **Entire Document**
   selected, and click **Save**. Choose **File → Quit**. In Finder, pause and
   **Export disk**. Insert the export, choose **Make writable copy**, **Fresh
   power-on** and **Run**, then double-click **Illustrated Memo** at (365,87).
   The picture reappears below the subject. **Sample Memo** still opens as
   the original letter.

In **Inspect files**, select the **Data** fork of **Clipboard File**. Its
first eight bytes are `50 49 43 54 00 00 00 B8` — the type `PICT` and the
length, 184 bytes. The picture starts at offset `$0008`. Its frame retains
the selection’s position on MacPaint’s page, with top 176, left 136, bottom
193 and right 169. Two QuickDraw `BitsRect` operations carry the first nine
bitmap rows and the last eight. On the ninth row, `FF FF 80` gives sixteen
set bits and one more in the high bit of the third byte.

| What to inspect | Where the picture begins | Where to find `FF FF 80` |
| --- | --- | --- |
| **Clipboard File** data fork | `$0008` | `$006D` |
| Picture returned by the Scrap Manager | Offset `$0000` in the handle’s data | Offset `$0065` |
| **Illustrated Memo** data fork | `$0320` | `$0385` |

On this disk, MacPaint writes the `PICT` type with the File Manager’s
`_Write` at `$00AD16`. MacWrite asks for that type as soon as it opens
**Sample Memo**. At `$006B3A`, `_GetScrap` with a null destination handle
reports 184 bytes available. At `$006C06` MacWrite supplies a handle and
receives the picture. **Paste** later calls `_DrawPicture` at `$007A88`
with a new destination rectangle of the same size. **Save As** embeds that
picture in the memo. The [clipboard acceptance](../../../tests/machines/68000/mac-128k-clipboard.ts)
compares all 184 bytes across the transfer and checks the picture and
surrounding text after a fresh boot.

### Following the public clipboard

Open **Panels → Clipboard** and pause the Macintosh after each action. The
panel follows the Scrap Manager’s record at `$0960`. Each row shows a
four-character type, its payload length, a preview and a link to the bytes.
A RAM link opens **Memory**. A fork link opens **MFS disk** at the payload in
the file named by `ScrapName`. The Scrap Manager can keep the public scrap in
memory or on disk. An application can also keep its own private copy.
[*Inside Macintosh*, Volume I, “The Scrap Manager”](https://puyoman.net/documentation/Inside_Macintosh.pdf#page=467).

1. Follow the Pencil Test selection above. After **Edit → Copy**, wait for
   MacPaint to finish, then pause. Clipboard shows one `PICT`, **184 bytes**,
   with a **33 × 17** frame. Follow **Fork $0008** to the start of the picture
   in **Clipboard File**. The first ten bytes are `00 B8 00 B0 00 88 00 C1 00 A9`.
2. Run, choose **File → Quit**, and pause when Finder finishes drawing.
   The same row now links to RAM. Follow it to see the same picture header.
   Leave Finder paused. The next stop catches MacWrite fetching the picture
   as it opens, before you choose **Paste**.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Receive the 184-byte picture | RAM | `$006C08` | `20 1F` | MacWrite, `RAM word $0189A4 = $00B8` | _GetScrap has returned. A3 holds the destination handle at RAM $004E20. Open RAM $010334 for MacWrite’s 184-byte picture. Step to pop the byte count into D0. |

To catch the handoff, arm **Receive the 184-byte picture** in Finder and
double-click **Sample Memo**. At the stop the public `PICT` is on disk and
MacWrite has its own copy in RAM. Resume until the memo opens. To inspect
what MacWrite publishes, leave the memo as opened and drag across its subject
from **(93,226)** to **(244,226)**. Choose **Edit → Copy** and pause.
The public clipboard still contains the picture. MacWrite keeps the new
selection private until **File → Quit**. Resume, quit, then pause in Finder.

| Published type | Payload | What MacWrite supplied |
| --- | --- | --- |
| `TEXT` | 22 bytes at scrap offset `$0008` | The characters of “Finance Meeting Agenda”, without a carriage return. |
| `MWRT` | 42 bytes at scrap offset `$0026` | MacWrite’s own representation. The same 22 characters begin 12 bytes into the payload. |

During Quit, MacWrite calls `_PutScrap` at `$006A70` for `TEXT` and at
`$006ACE` for `MWRT`. Each entry has an eight-byte header, bringing the
total to 80 bytes. Follow either payload into Finder’s RAM, or inspect
`Clipboard File` on disk at the corresponding offset.

## Saving a document again

What does **File → Save** replace? The directory can look identical
before and after a save even if the ROM freed every block of a fork in
between. Try these two experiments on separate writable copies of the
**Write/Paint** exports made above. Start each from Finder.

1. In **MFS disk**, select the document and choose **Watch changes**.
   The watch follows the file number on this drive and volume, across
   both forks and any change of name. A different file given the old
   name has its own number.
2. Double-click the document, make the edit below and choose **File →
   Save**. In **Disk I/O → File changes**, compare the live chains with
   **Disk now**. Choose **Run** to continue. The history keeps the last
   32 changes. The address links open the parameter block and packed
   allocation map in Memory. Their contents can change as you run.
3. After the save, quit to Finder, export the disk and keep this version.
   Insert the export, make a writable copy and choose **Fresh power-on**.
   Open the document again to check the edit.

### Pencil Test in MacPaint

Select the pencil, then drag from (161,112) to (176,112). The existing
line now has 33 dots. MacPaint tries `_Create` at `$00AC2E`. The ROM
returns −48 because **Pencil Test** exists. The application opens file
16 and writes 2,048 bytes from the beginning at `$00AD16`. Both before
and after, the data fork owns blocks 353 → 354. Check row 184 in sector
719 at fork offset `$0370`. The new bytes are `EF 00 FD FF 00 80 D0 00`.
The run of four `FF` bytes gives 32 dots and the high bit of `80` adds one.
The files **Paint1** and **Paint2** disappear on Quit. They are scratch
files and neither becomes the drawing.

### Illustrated Memo in MacWrite

Double-click **Robert** at (111,179) and type `Robin`. Follow file 19.
The two forks take different paths.

| Caller | What changes in RAM |
| --- | --- |
| `_SetEOF` at `$011F50` | MacWrite truncates the data fork from 2,222 bytes to zero. Blocks 361, 362 and 363 become free. The old directory on disk still says 2,222. |
| `_Write` at `$011F8E` | The first ten bytes reclaim block 361. |
| `_Write` at `$0120BA` | Writes of 76 bytes at offset 1,008 and 34 bytes at 2,038 reclaim blocks 362 and 363. The data fork eventually reaches 2,222 bytes again. |
| `_SetEOF` in the ROM | The resource fork keeps block 360. It borrows block 364 at lengths 1,319 and 1,055, releasing it at 707 and 719 bytes respectively. |

After reopening, check the new recipient and the 17 dots under the
subject. All 184 picture bytes at data offset `$0320` survive the rewrite.
Neither application renamed its document during Save.

### Renaming and emptying the Trash

On a spare writable copy, arm the same watch in Finder. Select the icon,
click at the end of its label, type a space and `2`, then click elsewhere.
At `_Rename` (`$00D79A`) the two names point to the same file number
in successive versions of the directory. Both chains stay intact. The
old label remains on disk until Finder writes directory sector 5.

Drag the renamed icon to the Trash. Its blocks are still occupied. Now
choose **Special → Empty Trash**. At the return from `_Delete` (`$00D724`)
the ROM has cleared the packed links for both forks and removed the
directory entry in RAM. Save a checkpoint here. Run to **Finish the
Trash flush**. Finder’s `_FlushVol` at `$00D098` publishes sectors 5,
2 and 3. **Disk now**
shows two freed blocks for the drawing or four for the memo. Restore
the checkpoint and repeat the flush, then export and cold-boot this
copy. The renamed document is gone and **Sample Memo** remains.

The watch stops on successful synchronous calls that rename or delete
the file, change its length with `_SetEOF`, or write at offset zero or
across a new allocation boundary. Use **Watch Write** for a particular
byte within an existing block.

## Replacing Sample Memo in Finder

Does a filename still identify the same file after you click **Replace**?
MFS gives each new file a number. The number survives a rename, while
the name can pass to a new file. Try the two buttons beside **File** in
**MFS disk** on separate runs.

* **Watch changes** follows the selected number. It stops when Finder
  deletes that file and ignores a new file with the same name.
* **Watch filename** follows the exact spelling on this drive and volume.
  It catches renames away from and back to the name, creation, deletion
  and the same fork changes as **Watch changes**. Both use the last 32
  events in **Disk I/O**. The inspector compares owners when it has seen
  the name leave one file and arrive at another.

### Try Save As first

Make writable copies for these experiments. Choose **File → Save As…**
in MacPaint with **Pencil Test** open, leave its name unchanged and
answer **Yes**. The application tries `_Create` at `$00AC2E`, gets −48
and writes file 16. Choosing **Sample Memo** instead brings up a warning
that the existing file is not a MacPaint document.

Now open **Illustrated Memo** on the [disk with the pasted picture](#copying-a-picture-from-macpaint-to-macwrite).
Change Robert to Robin. In **MFS disk**, select **Sample Memo** and choose
**Watch filename**. Choose **File → Save As…**, enter `Sample Memo`, keep
**Entire Document**, click **Save** and confirm the replacement. MacWrite
truncates the existing file 13 at `$011F50`, releasing data blocks 346
and 347. The new data occupies blocks 364 → 365 → 366. The resource
fork still starts at 348. **Illustrated Memo** remains file 19. Quit,
export **Write/Paint** and keep the original application disk for the
final check.

### Replace the internal copy

1. Use the [two-drive copy](#copying-sample-memo-between-disks) to put the
   original **Sample Memo** on **System Disk**. Boot that export internally
   as a writable copy. In **MFS disk**, select internal **Sample Memo**,
   file 8, and choose **Watch filename**. Save a desktop checkpoint.
2. Try renaming the memo to `Sample Memo 2` and back in Finder. Both
   `_Rename` calls at `$00D79A` keep file 8. Restore the checkpoint.
3. Insert the revised **Write/Paint** externally. Double-click its icon,
   then drag its **Sample Memo** onto the **System Disk** icon. Save a
   checkpoint at “Replace items with the same names”. **Cancel** leaves
   file 8 alone. Restore and click **OK**. Run through the deletion and
   creation, then pause inside the first write as described below.

| Caller | What happens to the internal name |
| --- | --- |
| `_Delete` at `$00D724` | File 8 loses data blocks 219 → 220 and resource block 221. The ROM has removed the entry in its cached directory. The old file is still visible on disk. |
| `_Create` at `$0056CC` | File 9 takes the same name and directory position, `$09B0`. Both forks are empty. A second attempt to create the file returns −48 and produces no extra stop. |
| `_Write` at `$0056FE` | The 2,222 data bytes from `$006260` need three blocks. Block 221, formerly part of the resource fork, now holds the end of the data fork. |
| `_Write` at `$0056FE` | The 719 resource bytes from `$006B0E` take block 222. Both open records show their lengths before the directory has caught up. |

Finder made this exchange without a `_Rename`. After `_Create`, run to
**Write the replacement memo** and save a second
checkpoint. The Sony driver is [sending the first sector](#writing-one-sector-through-the-sony-driver)
of the data fork. The IWM has received 359 of 717 encoded bytes. The
sector at image offset `$38400` still holds the start of the old letter.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Write the replacement memo | ROM | `$40243C` | `16 B2 00 00` | Finder, `D4 = $00000102`, `RAM word $0003BA = $0001`, `RAM long $0003D2 = $00038400` | The next store sends byte 360 to the IWM. Save a checkpoint here. Disk I/O shows a pending write to sector 450 on the internal drive. |

Choose **Run** twice for the two fork returns. Run to **Finish the memo
copy** at `$00539E` and export **System Disk**. The directory, both fork
lengths and the allocation map now agree. Restore the second checkpoint,
finish the copy again and compare the two exports.
For a cold boot, insert the new **System Disk** internally and the
**original** Write/Paint externally. Open **System Disk → Sample Memo**.
MacWrite comes from the disk with Robert’s letter, but the internal
copy shows Robin and the picture under the subject.

### What survives in block 221?

Restore the [replacement prompt](#replace-the-internal-copy) and pause.
In **MFS disk**, choose the internal drive and turn off the other file
stops. Select **Sample Memo**, choose its resource fork and click
**Block 221** below the file controls. You can also expand **Allocation
block** and enter `221` directly. MFS counts blocks from 2. On this disk
the allocation area starts at sector 16 and each block spans two sectors.
So block 221 starts at sector 16 + (221 − 2) × 2 = 454, image offset
`$38C00`. File 8 uses the first 719 bytes of this block.

Choose **Watch block**, resume and click **OK**. Follow the three stops
with **Run**. If you want to replay the write itself, use the named stop
below between the second and third stops.

| Watch block | File Manager | On disk |
| --- | --- | --- |
| Released · `_Delete` at `$00D724` | Block 221 is free. Its packed 12-bit link in RAM at `$00157C` has changed from 1 to 0. | The directory still lists file 8. The inspector keeps a copy of the block at release. |
| Allocated · `_Write` at `$0056FE` | Open record `$0010C4` assigns the block to file 9. Its data fork has 2,222 bytes. The last 174 start at fork offset `$0800` in the dirty sector buffer at `$00122C`. | Finder has written the empty entry for file 9. The disk map still marks 221 allocated, but the directory gives it no owner yet. All 1,024 bytes match the released block. |
| Written · ROM `$402504` | During the resource fork write, the Sony driver commits **data** sector 454. | Of the 174 replacement bytes, 131 differ and 43 match by coincidence. Sector 455 was never written. |

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Halfway through writing block 221 | ROM | `$402440` | `10 19` | Finder, `D4 = $00000102`, `RAM word $0003BA = $0001`, `RAM long $0003D2 = $00038C00` | The IWM has received 360 of 717 encoded bytes for sector 454. Save a checkpoint and run to the sector write. |

Run to **Finish the memo copy** and export System Disk. Restore the
checkpoint, repeat the last stop and compare exports. Once the directory
and map reach disk, both views agree that file 9 owns block 221.

The boundary between the new data and the old resource bytes is **inside**
sector 454. In **Allocation block**, click `$00AE–$02CE` to see the 545
bytes that survive past the new end of file. These comprise 338 bytes in
sector 454 and 207 in sector 455. Try offset `$02C6` and switch between
**At release** and **On disk**. The length byte `08` and the text
`New York` survive in both. The final 305 bytes were already padding.
Opening the new fork stops at its logical end, keeping those 850 bytes
out of the document.

The watch follows this block on the chosen drive and volume. It checks
ownership on successful `_Delete`, `_SetEOF` and `_Write` returns and
stops on sector writes accepted by the IWM during a Sony driver request.
The comparison needs an observed release on this mounted disk. The
checkpoint retains that evidence. An exported image contains only the
sectors themselves.

### Interrupt the Sample Memo replacement

When could you turn off the Macintosh and still get Robin’s whole
document back? Watch the directory, the allocation map and the two
forks reach the disk at different times.

1. Restore the [replacement prompt](#replace-the-internal-copy). Keep
   **System Disk** writable internally and the revised **Write/Paint**
   in the external drive. Disable the other watches and **Stop on
   completion**. In **Disk I/O → Sector writes**, choose **Every sector**.
   Resume and click **OK**.
2. At `$402504` the ROM reads `$DFFDFF` to lower Q7. Each stop follows
   acceptance of a complete data field at this instruction. **Run**
   continues to the next sector. The first request
   covers four sectors. Sector 453 comes round first, so the first
   RAM link is `$006860`, 1,536 bytes into the buffer at `$006260`.
3. Use **Export disk at this write** for each stop. You can also run to
   **Finish the memo copy** with sector stops off and pick earlier writes
   from the last 32 in the list. The lab undoes later writes on a private
   copy. Keep the disk mounted and export before restoring a checkpoint.
   History and write numbering start again on restore. **Sector number**
   follows one decimal sector on either drive, including repeated writes
   to directory sector 4.

The numbers below count from the replacement prompt. Each row describes
the image immediately after the **last** sector listed. Disk sectors
start at zero. The 400 KiB image contains 512 bytes per sector. It omits
the twelve Sony tag bytes and any incomplete field still in the IWM.

| Write | Sector | What has reached the disk | What a fresh Macintosh reads |
| --- | --- | --- | --- |
| 1–3 | 453, 450, 451 | File 8 still owns blocks 219–221. Its data is being overwritten in place. | After each write the 2,018 data bytes mix old and new. The 719 resource bytes still match the old file. |
| 4 | 452 | The first 2,048 new data bytes are in place. | File 8 exposes just the first 2,018 of them with its old resource fork. |
| 5 | 4 | Directory slot `$09B0` now names file 9 with two empty forks. | Both opens succeed. Each one-byte read returns EOF (−39) with a count of zero. |
| 6–8 | 456, 454, 457 | The driver writes the first resource sector, the last 174 data bytes, then the second resource sector. | Both forks still read as empty after each write. All the new bytes are present by write 8. |
| 9 | 4 | The directory claims 2,222 data bytes and no resource bytes. The map ends the data chain at block 220. | Mount fails on a protected disk. A writable copy recovers 2,048 data bytes and an empty resource fork. |
| 10 | 4 | The directory adds 719 resource bytes at block 222. The map still marks 222 free. | The same failure or repair as write 9. |
| 11 | 2 | `_FlushVol` writes the header and the first part of the map. | Both forks match the external file byte for byte, even on a protected disk. |
| 12 | 3 | The rest of the map reaches disk. Three bytes change beyond the last allocation link. | Both forks still match. |

#### Replay the volume flush

Restore the prompt. Turn off sector stops and run to the first stop
below, clicking **OK** as before. Finder calls `_FlushVol` with A0 at
`$0199C4`. The ROM makes two asynchronous Sony writes at `$40467A`
using the same buffer at `$00122C`. Run to the second stop and save
a checkpoint with 360 of 717 encoded bytes sent.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Flush the memo volume | RAM | `$00539C` | `A0 13` | Finder | Compare the directory lengths in sector 4 with the short data chain and free block 222 on disk. |
| Halfway through writing the allocation map | ROM | `$402440` | `10 19` | Finder, `D4 = $00000102`, `RAM word $0003BA = $0001`, `RAM long $0003D2 = $00000400` | The Sony driver is writing sector 2 on the internal drive. The old map is still on disk. |

Choose **`_FlushVol` writes**. Run twice, exporting each image, then
run to **Finish the memo copy** at `$00539E`. Both requests show
a zero return from `_FlushVol`. Restore the checkpoint and repeat.
Each pair of exports should agree across all 409,600 bytes.

At write 11, next file number advances from 9 to 10 and free blocks
fall from 174 to 173. The packed links at image offsets `$0587–$058B`
change 220 from end to 221 and 222 from free to end. Block 221 already
held an end marker. The chains are now 219 → 220 → 221 and 222.
This disk has 391 allocation blocks, so the map ends just before
`$068B`. Write 12 changes `$0787`, `$0788` and `$078B` in the padding.

#### Cold boot each export

Insert each export internally with the external drive empty. Choose
**Fresh power-on** and run to the stop below with the disk protected.

| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |
| --- | --- | --- | --- | --- | --- |
| Check the boot volume mount | RAM | `$01016E` | `66 00 01 AA` | — | Compare the low word of D0 with ioResult at $00FBDA. The branch takes the error path when _MountVol fails. |

For writes 9 and 10 the ROM tries to correct directory sector 4. The
write fails. At `$4045B2` the ROM reports −36, and `_MountVol` returns
`$FFDC` with no volume mounted. Choose **Make writable copy**, set **Sector
number** to 4, then choose **Fresh power-on** and **Run**. This time
the stop catches the ROM repairing the directory. Inspect **Sample
Memo** in **MFS disk**. The ROM has shortened the data fork to the two
linked blocks and cleared the resource descriptor. Sector 454 still
holds the missing data tail. Sectors 456 and 457 still contain the
resource bytes. Run to **Check the boot volume mount** again. D0 is zero.

The [cold-boot check](../../../tests/machines/68000/mac-128k-interrupted.ts)
calls `_Open` and `_OpenRF` separately after mount, asks `_GetEOF` for
each length and compares every byte returned by `_Read`. At write 11
you can also reinsert the revised **Write/Paint** in the external drive
and use **Compare both forks with the other disk**.

Compare [interrupted creation on ProDOS](../../../docs/software/prodos-replacement.md#interrupt-file-creation).
There, `CLOSE` writes a 512-byte directory block in two 256-byte sectors.
After the first half, the entry has a zero key block. The second half
makes all 1,025 bytes readable. Here the whole MFS entry fits in one
sector. A complete directory write can still disagree with the separate
allocation map, and the ROM can shorten the file during the next mount.

## The Hobbit

The [Macintosh edition](https://macintoshgarden.org/games/the-hobbit)
shows why a program’s size on disk tells you little about how much RAM it
will need. Its application fits on a single-sided disk. But at launch it
asks for two more copies of the screen. Each one needs 64 bytes per row
for 342 rows, or 21,888 bytes. On a 128K the second request fails before
you can choose text or pictures. The [compatibility test](../../../docs/machines/mac-128k.md#the-hobbit)
follows both requests through the Memory Manager.

The supplied double-sided disk cannot go in either 400 KiB drive. With
your own copy of version 1.1, [copy both forks](../../../scripts/make-mac-hobbit.ts)
of the application to a new MFS disk. The script checks the source image
before using its file offsets and requires a new output filename.

```sh
node scripts/make-mac-hobbit.ts media/mac-128k/TheHobbit_1_1.dsk media/mac-128k/adventure.img
```

1. In **Execution**, set **RAM at power-on** to **512 KiB**. Load the
   original ROM, put System Disk in the internal drive and `adventure.img`
   in the external drive. Choose **Make writable copy** on the external
   drive, then **Fresh power-on** and **Run**.
2. Double-click **Adventure**, then **Hobbit**. Press Space at the title,
   leave **Pictures** selected and click **Start Game**. Look for the round
   door and the chest. Press Space to dismiss the picture before typing.
3. Enter `INVENTORY`, `OPEN CHEST` and `EAST` in turn, pressing Return
   after each. Check for the map and the open chest, then the picture of
   the Lonelands. Press Space again. Watch who takes the map.
4. Choose **File → Save Current Game**, type `hills` and press Return.
   Wait for the prompt to return. Pause and use **Inspect files** on the
   external drive to check that `hills` has 20,175 data bytes. The dialog
   closes before the last directory write. Choose **Export disk**.
5. Boot afresh with System Disk and the exported external disk, keeping
   **512 KiB** selected. Start a game as before. Dismiss the opening picture,
   choose **File → Load Saved Game**, select **hills** and click **Open**.
   Check the location and use `INVENTORY` to see what you carried across
   the restart. In the reference run Gandalf now has the map.

## What this machine models

The ROM and applications run on the 68000. The laboratory can explain a
trap or decode a disk directory while the machine is paused. The guest
still dispatches the trap, manages the heap and transfers the disk bytes.
Three boundaries matter when comparing a run with hardware.

- **Time and display.** The [raster](#one-raster-for-display-sound-and-vertical-blank)
  keeps sound and vertical blank in step. The [board](mac-128k/board.ts)
  charges one VIA E period per CPU boundary regardless of instruction.
  The screen shows the currently selected RAM page. A clock measurement
  can reproduce a run, but cannot predict instruction timing, video bus
  contention or the effects of changing pages partway through a scan.
- **Disks.** The [Sony drive](../../components/devices/specifications/sony-400k.md#what-the-head-reads)
  supplies encoded bytes as the driver reads them. It approximates spindle
  response and omits bit-cell timing and track formatting. A checkpoint
  retains tags and a pending write. A raw export keeps only committed
  512-byte sector payloads.
- **Other ports.** The [SCC](../../components/devices/specifications/mac-scc.md)
  handles mouse motion. Serial data transfer, the real-time clock and
  [VIA](../../components/devices/specifications/mac-via.md) Timer 1 sound
  remain outside this profile. The keyboard exchanges command and reply
  bytes without reproducing individual signal edges.

## Reproducing the boot

Run the [boot acceptance](../../../tests/machines/68000/mac-128k.test.ts)
and the [System Disk startup acceptance](../../../tests/machines/68000/mac-128k-disk.test.ts)
with the locally supplied ROM and disk:

```sh
MAC128_ROM=media/mac-128k/mac128.rom \
MAC128_DISK=media/mac-128k/system1.img \
MAC128_MACPAINT_DISK=media/mac-128k/write-paint.img \
npm test -- 68000
```

Omit the third assignment for System Disk alone. The extra image enables
the disk exchanges, MacPaint and MacWrite. The tests edit copies in memory.
Without local media the hardware checks still run and the file-dependent
tests report skips.

[hardware]: https://mirrors.apple2.org.za/www.bitsavers.org/pdf/apple/mac/Inside_Macintosh_Hardware_198502.pdf
[heap-layout]: https://mirrors.apple2.org.za/www.bitsavers.org/pdf/apple/mac/Inside_Macintosh_Vol_2_1984.pdf#page=114
[globals]: https://mirrors.apple2.org.za/www.bitsavers.org/pdf/apple/mac/a_ux/aux_2.0/030-0787-A_AUX_Toolbox_Macintosh_ROM_Interface_1990.pdf

[drive-signals]: https://mirrors.apple2.org.za/www.bitsavers.org/pdf/apple/disk/sony/699-0285-A_400K_Disk_Dec84.pdf#page=19
