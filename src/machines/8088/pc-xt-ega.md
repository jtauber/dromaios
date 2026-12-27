# IBM PC/XT with the Enhanced Graphics Adapter

This configuration fits the [same XT motherboard and drive A](pc-xt.md) with
one IBM EGA, 256 KiB of display memory and an Enhanced Color Display. The
motherboard switch byte is `0D`: the system BIOS leaves display initialization
to an expansion ROM. The card switches are off/on/on/off for a primary EGA
driving the 350-line monitor.

## Two buses into the card

The CPU sees the adapter through its memory aperture at `A0000–BFFFF` and
programs its registers through I/O ports. The separate 16 KiB firmware socket
begins at `C0000`. The XT BIOS checks the option ROM signature, length and
checksum before calling `C000:0003`. The IBM ROM installs INT 10h and takes
over display services, including the teletype output that DOS uses.

```machine
use board from pc-xt
use floppy from pc-xt
```

```machine
part ega
extend components {
    ega = ibm-ega
    option = rom 4000
}
extend map {
    A0000 = ega
    C0000 = option
}
image option external sha256 bf1583dd387d6e078ab3f5039bcb3f7020a66a63d5f0e57039883c5081dbbf9c
```

## Power-on

The adapter BIOS tests more than video RAM. In its POD14 diagnostic it
counts 350 display-enable pulses between vertical retraces and measures the
frame interval against the system timer. It fills text cells with bright
blocks, selects three pairs of colour pins in the attribute controller,
and polls status bits 4 and 5 to see each pair turn on and off. Input status
and the monitor sample the same text pixels. Reading a status port advances
the attribute controller’s protocol but leaves the beam where it is.
[IBM EGA Technical Reference, input status registers and POD14 listing](https://www.minuszerodegrees.net/oa/OA%20-%20IBM%20Enhanced%20Graphics%20Adapter.pdf).

The [EGA raster](../../components/devices/specifications/ibm-ega-raster.md)
advances from the same oscillator ticks as the timer and the 8088. In
mode 04h the visible picture ends after line 199. Bit 0 at `3DAh` stays
high through the vertical blank, but bit 3 goes high only on lines
225–227. A program waiting for bit 3 can miss that pulse and spend
almost another frame in its polling loop.

```machine
part ega
switches io = 0D
extend reset { ega }
```

## Display ports

The Miscellaneous Output register selects colour or monochrome CRTC ports.
Reading input status 1 resets the attribute index/data flip-flop. Writing the
sequencer and graphics controller changes which planes receive CPU stores.
In text mode, successive bytes at `B8000` select characters in plane 0 and
attributes in plane 1. To load its font, the BIOS temporarily switches the
window to `A0000` and enables plane 2 alone.

```machine
part ega
extend ports {
    out 3B4 = ega 3B4
    in 3B5 = ega 3B5
    out 3B5 = ega 3B5
    in 3BA = ega 3BA
    out 3C0 = ega 3C0
    out 3C1 = ega 3C1
    in 3C2 = ega 3C2
    out 3C2 = ega 3C2
    out 3C4 = ega 3C4
    out 3C5 = ega 3C5
    out 3CE = ega 3CE
    out 3CF = ega 3CF
    out 3D4 = ega 3D4
    in 3D5 = ega 3D5
    out 3D5 = ega 3D5
    in 3DA = ega 3DA
}
```

## DOS text display

Mode 03h gives 80×25 cells, each eight dots across and fourteen scan lines tall.
The adapter BIOS copies its font from ROM offset `2230` into plane 2, reserving
32 bytes for each character. The CRTC supplies the start address, stride and
cursor position. A character and attribute select glyph dots and palette
entries. Six colour wires carry the resulting red, green and blue levels to
the Enhanced Color Display.

## Four colours on an EGA

A program written for the CGA can ask the EGA BIOS for mode `04h`.
The CPU sees the familiar 320 × 200 bitmap at `B800:0000`. Each byte
holds four dots, with the leftmost in bits 7–6. Even scan lines start
at offset zero and odd lines at `2000h`. Each bank holds 100 rows
of 80 bytes.

How does the EGA produce that layout with four planes? The sequencer
routes even byte addresses to plane 0 and odd ones to plane 1. The
CRTC repeats each row twice and supplies the scan-line parity on its
address bit 12. The graphics controller selects
[interleaved shift mode](https://www.ibm-pc.se/manuals/ibm/options/Technical_Reference_Options_and_Adapters_Volume_2_Apr84.pdf#page=135).
For each plane address, four successive dots take pairs of bits from
planes 0 and 2, then four from planes 1 and 3. The Attribute Controller
enables only the low two bits. A character generator left in plane 2
therefore cannot colour the picture.

For example, the fifth dot on the first line comes from bits 7–6 of
`B800:0001`. In Inspect pixel this is plane 1, offset zero. In
[Elite](../../../docs/software/elite-xt.md) those bits are both set.
The program selects palette zero at high intensity. Entry 3 drives
`16h` on the monitor pins and the 5154 displays yellow.

## Sixteen-colour graphics

In modes `0Dh` and `10h`, each of the four planes contributes one bit to the colour of a
dot. Take pixel (0, 0): bit 7 of byte zero in planes 0 through 3 supplies its
four-bit palette index. The next dot uses bit 6 of the same four bytes.
The CRTC supplies the display start and row stride,
so the CPU can draw at `A000:8000` while page zero is on screen. Reading video
RAM fills four latches at once. A masked store can keep some of those bits and
replace others. Reading the Memory panel leaves the latches alone.

The palette entry drives six wires on the card. In 200-line mode the 5154
monitor takes primary red, green and blue plus the secondary green wire for
intensity. Palette value `06h` consequently appears brown. The monitor selects
this wiring from the polarity of vertical sync. The same six wires give
independent two-bit RGB components in 350-line mode.
[IBM Enhanced Color Display technical reference, pages 3–6](https://minuszerodegrees.net/oa/OA%20-%20IBM%20Enhanced%20Color%20Display%20%285154%29.pdf).

| IBM BIOS mode | Visible dots | Bytes per row per plane | Bytes visible per plane | Monitor input |
|---|---:|---:|---:|---|
| `0Dh` | 320 × 200 | 40 | 8,000 | RGB plus intensity |
| `10h` | 640 × 350 | 80 | 28,000 | Two bits each for red, green and blue |

The CPU requests mode `10h` with `AX=0010` and `INT 10h`. The ROM programs
the card. The emulator derives the picture from those registers. Horizontal
Display End `4Fh` counts 80 groups of eight dots, starting at zero. Vertical
Display End `5Dh` gets bit 8 from bit 1 of the Overflow register, so the
last scan line is `15Dh` (349). The Offset register holds `28h` in units
of two bytes. A scan line advances 80 bytes in each plane.

With the initial page and panning, dot (639,349) uses byte
`349 × 80 + 79 = 27,999` (`6D5Fh`), bit 0. The palette index selects
one of sixteen entries. On this raster each primary wire contributes 170
to its colour channel and each secondary wire adds 85. Palette value
`28h` uses only secondary red and blue. It appears purple (`#550055`)
here and black on the 200-line raster.

### Try the colour bars

Build a bootable 360 KiB disk from the selected [DOS system disk](../../../docs/machines/pc-xt.md#firmware-and-media-identity):

```sh
node scripts/make-xt-ega-bars.ts "/path/to/DISK01.IMG" "/path/to/EGA-BARS.IMG"
```

In the EGA laboratory, insert this image and choose **Quick boot**.
`BARS.COM` asks INT 10h for the adapter type and memory size, sets mode
`0Dh`, loads a reversed palette, and selects page zero. It sets Graphics
Controller write mode 2 and fills the screen with pixel indices 0 through 15.
In this write mode each low-order bit of the CPU byte supplies a whole byte
of dots to its corresponding plane. The program alternates 12-row and 13-row
bands to cover all 200 rows. Pause and choose **Inspect pixel** in the Screen
panel. Click the top band. All four plane bits are zero, but palette entry 0
drives `$17`, which the 5154 displays as white. On the bottom band all four
bits are one and palette entry 15 gives black. Use the arrow keys to move
one dot at a time. To return to DOS, choose **Run**, click the screen and press a key.

To catch the palette change, add a breakpoint at `0C5F:012F` before choosing
**Quick boot** with this disk. It lands on the program’s `INT 10h` with
`AX=1002h`. Save a checkpoint in **Session**. Choose **Inspect pixel**, select the top-left dot (0,0),
and choose **Run until this pixel changes**. The BIOS briefly blanks the
display to load its palette. At `C000:1DB4`, `OUT DX,AL` sends `20h` to
port `3C0h` and the picture returns. Compare **Before blanking** and
**Display re-enabled**. The four plane bytes are still zero, but palette
entry 0 now drives `$17` and the dot appears white.

In **Session**, choose **Compare with current state**. All 64,000 dots
changed from black to white while the screen was still filled with colour
index zero. Choose **Inspect (0,0)**, restore the checkpoint, and run until
that dot changes again. The before and after readouts both show
`P0–P3: 00 00 00 00` at plane offset zero.

Choose **Trace palette[0] write in Ports**. The entry shows the earlier
`OUT DX,AL` at `C000:1DB1`. It wrote `17h` to the same port while the
display was blank. Click its address to inspect the instruction in Disassembly.
The Screen result still links to the later output at `C000:1DB4`. The pixel
watch retains the palette write even when general port recording is off.

From that stop, select dot **(137,112)** and choose **Run until this pixel
changes** again. When `REP STOSB` reaches `A000:1191`, Screen shows
**AL = $09**, the accumulator byte captured before that repetition.
Write mode 2 expands bits 0 and 3 into full bytes. The plane enable
mask `0Fh` admits all four planes and the bit mask `FFh` admits all eight
dots. The Screen panel shows `00 00 00 00 → FF 00 00 FF` in plane order.
The selected dot changes from white to brown through reversed palette entry 9.

The same BIOS calls let [Ultima V select its EGA driver and draw the title menu](../../../docs/machines/pc-xt-ultima-v.md#native-ega-title-menu).
In [Journey Onward](../../../docs/machines/pc-xt-ultima-v.md#one-ega-step-in-iolos-hut),
watch the game update its Y coordinate and see the sixteen-colour map scroll
when the party walks south. The [save and resume walkthrough](../../../docs/machines/pc-xt-ultima-v.md#save-export-and-resume)
follows the party outdoors and checks the first westward step after a fresh boot.

### Try GRID.COM

Build a separate bootable floppy from the same DOS Disk 1.

```sh
node scripts/make-xt-ega-bars.ts "/path/to/DISK01.IMG" "/path/to/EGA-GRID.IMG" --grid
```

In the XT laboratory choose **EGA** and **Floppy**. Insert the image in
A and choose **Quick boot** to see the finished grid. `AUTOEXEC.BAT` runs
`GRID.COM`. Each swatch is 40 dots wide and 25 lines tall. Its top and
left edges are black. The starting colour advances once per row of
swatches. The final store turns just the bottom-right dot white.

To follow that write, choose **Fresh power-on** with the same floppy and
select **GRID.COM · The last EGA pixel** in Walkthrough. Run to the first
two checkpoints in order. Save a checkpoint before the latch read, inspect
(639,349) and choose **Run until this pixel changes**. Compare the saved
screen with the current one. The single changed dot links back to Inspect
pixel. Restore and repeat, or use the third stop to examine the pending
store before stepping once. Press Escape to leave inspection, then resume
and press Space to return to DOS.

On the [fixed disk XT](pc-xt-ega-fixed.md#run-a-graphics-program-from-c),
boot with A empty, insert the grid disk and type `COPY A:GRID.COM` at `C>`.
Eject A and run `GRID`. The picture is identical. DOS loads the program
at a different segment on this disk, so the named steps above are for
the floppy configuration. On the freshly formatted C drive, run to
`0C62:017F` for the latch read and `0C62:0184` for the store.

The [firmware check](../../../tests/machines/8088/pc-xt/rom-ega.test.ts)
compares all 224,000 monitor colours with a coordinate formula and a table
of expected RGB values. It also checks the plane bytes, the writer and the
replay. Set `XT_BIOS_ROM`, `XT_BASIC_ROM`, `XT_EGA_ROM` and `XT_DOS_DISK`
to the [local inputs](../../../docs/machines/pc-xt.md#firmware-and-media-identity)
and run the following after `npm run build`.

```sh
node --test --test-name-pattern=GRID.COM dist/tests/machines/8088/pc-xt/rom-ega.test.js
```

```json
{
  "id": "ega-grid",
  "title": "GRID.COM · The last EGA pixel",
  "adapter": "ega",
  "setup": "Insert EGA-GRID.IMG in A. Choose Fresh power-on, then Run to checkpoint. Unlimited shortens the wait through POST. These addresses assume the supplied floppy layout.",
  "steps": [
    {
      "title": "Set 640 × 350 graphics",
      "execution": "0C5F:0113",
      "boundaryLimit": 35000000,
      "prepare": "Start from power-on. DOS will run GRID.COM automatically.",
      "observe": "AX is 0010. INT 10h hands control to the IBM EGA ROM. The next instruction runs with the new raster.",
      "file": "GRID.COM", "fileRange": { "offset": 19, "length": 2 }, "memory": "0C703",
      "expect": { "bytes": { "address": "0C703", "value": "CD 10" }, "registers": { "ax": "0010" } }
    },
    {
      "title": "Load the four latches",
      "execution": "0C5F:017F",
      "prepare": "Run from the mode request through the colour fills and the black grid lines.",
      "observe": "Save a checkpoint. The next read at A000:6D5F loads 00 00 FF FF into the four latches. Inspect (639,349) and run until it changes, or continue to the store.",
      "expect": { "bytes": { "address": "0C76F", "value": "26 8A 1D B0 0F AA" },
        "registers": { "es": "A000", "di": "6D5F" },
        "egaPixel": { "mode": "10h", "x": 639, "y": 349, "index": 12, "pins": 40 } }
    },
    {
      "title": "Light the last dot",
      "execution": "0C5F:0184",
      "prepare": "Run from the latch read. If you already ran until the pixel changed, restore the saved checkpoint first.",
      "observe": "Step once. STOSB sends AL = 0F to the adapter. Write mode 2 sets all four bits of the colour, but the mask 01 admits only bit 0. The other seven dots retain their latched values.",
      "expect": { "bytes": { "address": "0C774", "value": "AA 31 C0" },
        "registers": { "ax": "010F", "es": "A000", "di": "6D5F" },
        "egaPlane": { "plane": 0, "offset": "6D5F", "value": "00" },
        "egaPixel": { "mode": "10h", "x": 639, "y": 349, "index": 12, "pins": 40 } }
    }
  ]
}
```

## Follow a mouse packet

The XT runs [CuteMouse 1.9](https://www.ibiblio.org/pub/micro/pc-stuff/freedos/files/dos/cutemouse/1.9/),
an independent DOS driver built for the 8086 instruction set. Extract
`CTMOUSE.EXE` from the root of `ctmous19.zip`. The [disk builder](../../../scripts/make-xt-mouse.ts)
checks that file and the DOS system image before making a new floppy.

```sh
node scripts/make-xt-mouse.ts "/path/to/DISK01.IMG" "/path/to/CTMOUSE.EXE" "/path/to/XT-MOUSE.IMG"
```

Choose **EGA** and **Floppy**, insert `XT-MOUSE.IMG` in A and choose
**Quick boot**. DOS runs `CTMOUSE /S1 /R1` to probe COM1 with fixed
sensitivity. `POINT.COM` switches to mode `10h`, sets equal motion ratios
and shows the pointer at (320,175). Choose **Capture mouse** while running.
Left draws white dots and right erases them. Escape releases capture.
If the browser cannot lock the pointer, move within the screen. Pause or
loss of focus releases captured buttons. Press Space in the XT to exit.

The driver draws the pointer in video RAM. The application polls `INT 33h`
function 3 and stores BX (buttons), CX (X) and DX (Y) at `0D2F:0200`.
It hides the pointer before writing a dot through the IBM video BIOS and
shows it again afterwards. Moving away reveals what was drawn underneath.

For the trace, start again with **Fresh power-on**. Use **Run to checkpoint**
on each step below. The stops assume the supplied floppy layout. Disable
other event stops first. Leave capture off and use the COM1 form exactly
once. After the header, save a named checkpoint. Even after reloading the
page, restoring it and repeating the final two steps needs no further input.
Choose **Release buttons** before resuming free movement.

Watch the instruction just after `IN AL,DX` at `0C5F:0256`. CuteMouse
stores its byte count in the following `MOV CX` instruction itself.
Its immediate operand at `0C847 + 1` changes from `0000` to `0001` and
then `0002` as the driver handles this first report. The two stops at
`0C5F:0257` distinguish those visits by checking the instruction bytes.

```json
{
  "id": "ega-mouse",
  "title": "POINT.COM · A mouse packet",
  "adapter": "ega",
  "setup": "Insert XT-MOUSE.IMG in A. Choose Fresh power-on and run to each checkpoint. Keep mouse capture off. Unlimited shortens POST.",
  "steps": [
    {
      "title": "Identify the mouse",
      "execution": "0C5F:0F41", "boundaryLimit": 35000000,
      "prepare": "Start from power-on. CuteMouse drops and raises the control lines.",
      "observe": "IN AL,DX read 4D (M) at 03F8. In COM1, check 1200 baud and 7N1. OUT2 is still low during detection.",
      "expect": { "bytes": { "address": "0D531", "value": "3C 08 74 16" }, "registers": { "dx": "03F8" } }
    },
    {
      "title": "Centre the pointer",
      "execution": "0D2F:013C",
      "prepare": "Continue through driver installation and the switch to EGA graphics.",
      "observe": "BX is zero. CX and DX hold (320,175). Open COM1 and send ΔX 12, ΔY −5, Left once. Look for 6C 0C 3B on the wire.",
      "file": "POINT.COM", "fileRange": { "offset": 60, "length": 2 }, "memory": "0D42C",
      "expect": { "bytes": { "address": "0D42C", "value": "08 DB" }, "registers": { "bx": "0000", "cx": "0140", "dx": "00AF" } }
    },
    {
      "title": "Read the header",
      "execution": "0C5F:0257",
      "prepare": "Run after sending the movement. Leave the buttons alone until the final stop.",
      "observe": "IRQ4 brought the driver to IN AL,DX. AL holds 6C. Save a checkpoint here. COM1 still has 0C and 3B to transmit.",
      "expect": { "bytes": { "address": "0C847", "value": "B9 00 00" }, "registers": { "ax": "006C", "dx": "03F8" } }
    },
    {
      "title": "Complete the report",
      "execution": "0C5F:0257",
      "prepare": "Continue from the header or restore its checkpoint. Do not send the movement again.",
      "observe": "The driver has changed MOV CX,0000 to MOV CX,0002. AL now holds 3B. The high Y bits from the header complete FB, or −5.",
      "expect": { "bytes": { "address": "0C847", "value": "B9 02 00" }, "registers": { "dx": "03F8" } }
    },
    {
      "title": "See the pointer move",
      "execution": "0D2F:013C",
      "prepare": "Return to POINT.COM and let it poll INT 33h.",
      "observe": "The six bytes at 0D4F0 are 01 00 4C 01 AA 00. Left is down at (332,170). Inspect the white dot inside the arrow, then release the buttons in COM1.",
      "expect": { "bytes": { "address": "0D42C", "value": "08 DB" }, "registers": { "bx": "0001", "cx": "014C", "dx": "00AA" },
        "egaPixel": { "mode": "10h", "x": 333, "y": 171, "index": 15, "pins": 63 } }
    }
  ]
}
```

## Model limits

Graphics scanout covers the CGA-compatible 320×200 four-colour layout
and the 320×200 and 640×350 planar configurations programmed by the IBM ROM, with a
single full-screen page and CRTC-controlled start and stride. Other graphics
modes, split screens, alternate monitors, light-pen capture, feature cards
and vertical-retrace interrupts are outside this profile. The Changes panel
observes conventional RAM.
