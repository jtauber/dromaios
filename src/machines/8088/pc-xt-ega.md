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

## Model limits

The model rounds each scan line to an XT oscillator tick. Graphics scanout
covers the 320×200 and 640×350 planar configurations programmed by the IBM ROM, with a
single full-screen page and CRTC-controlled start and stride. Other graphics
modes, split screens, alternate monitors, light-pen capture, feature cards
and vertical-retrace interrupts are outside this profile. The Changes panel
observes conventional RAM.
