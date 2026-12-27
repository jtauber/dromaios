# Elite on the IBM PC/XT

The XT has an EGA card. Why does Elite draw in just four colours? Follow
the program into the video BIOS, fly out of Lave and listen to a pulse
laser. Then restore the docked ship and follow a purchase all the way
onto a floppy.

## Prepare Drive A

Use the [floppy XT with IBM EGA](../../src/machines/8088/pc-xt-ega.md)
and the original PC release from [Ian Bell’s archive](http://www.elitehomepage.org/pc/index.htm).
Supply the 74,576-byte `ELITE.EXE` and the Microsoft MS-DOS 3.30
360 KiB system disk used in the [XT checks](../machines/pc-xt.md).
The following command makes a new disk with the three DOS system files,
an AUTOEXEC.BAT that starts Elite and the unchanged executable.

```sh
node scripts/make-xt-elite.ts DISK01.IMG ELITE.EXE ELITE.IMG
```

Open [the EGA laboratory](https://microcomputer.world/machines/ibm-pc-xt/laboratory/ega/).
Load the November 1982 XT BIOS, BASIC C1.10 and September 1984 EGA ROM.
Mount a writable copy of ELITE.IMG in Drive A. The addresses below
depend on the DOS load layout. Start with a clean image so the first
free cluster is 153. No game, ROM or disk image is included here.

## Two trips from one checkpoint

Choose **Elite · Launch and save at Lave** in Walkthrough. Use **Run to
checkpoint** to stop before the video BIOS call and again at the first
retrace wait. Click the screen to send keys. Press Space, run to Lave
and save a laboratory checkpoint called **Docked**.

* Press F1 and run to the flight loop. Try Left to roll and A to pitch.
  Choose Normal speed and enable sound. Hold Space during flight to
  fire. Inspect pixel (216,137) where the beam leaves the cockpit.
  In this mode a single byte describes four adjacent dots. At
  `B800:3576` the high two bits select this dot's colour.
* Restore **Docked**. Run and press F3. Food is selected. Press B, wait
  for the quantity prompt, type 1 and press Enter. Press F10 to see the
  cargo. The purchase leaves 97.2 credits and one tonne of food.
* Press Escape, then S. At FILENAME? type VIC. Pause before pressing
  Enter and use the save stops below. After restoring **Saving VIC** and
  finishing the write again, let the disk motor stop. Export Drive A as
  ELITE-VIC.IMG.
* Mount the export and use **Fresh power-on**. Press Space at the title,
  then Escape and L at Lave. Type VIC and press Enter. Use F10 to check
  the cargo again. This time the floppy is all that crossed the power cycle.

```json
{
  "id": "elite-xt",
  "adapter": "ega",
  "title": "Elite · Launch and save at Lave",
  "setup": "Use the floppy EGA XT with a writable copy of ELITE.IMG made from MS-DOS 3.30 and Ian Bell’s PC release. Save Docked at Lave to try flight and trading separately.",
  "steps": [
    {
      "title": "Ask the EGA for four colours",
      "execution": "0C6F:7D11",
      "boundaryLimit": 35000000,
      "prepare": "Start with a fresh XT and ELITE.IMG in A. Choose Fresh power-on and Run to checkpoint. Unlimited shortens the wait for the BIOS memory test.",
      "observe": "AX is 0004. INT 10h asks the IBM EGA ROM for a CGA-compatible 320 × 200 screen.",
      "expect": { "bytes": { "address": "14401", "value": "CD 10 BB 00 01" }, "registers": { "ax": "0004" } }
    },
    {
      "title": "See the first flight instruments",
      "execution": "0C6F:460F",
      "prepare": "Run from the video call without pressing a key.",
      "observe": "Elite is about to poll port $3DA. Inspect (4,0). The top pair of bits in plane 1 selects yellow.",
      "expect": { "bytes": { "address": "10CFF", "value": "BA DA 03 EC 24 08" },
        "egaPixel": { "mode": "04h", "x": 4, "y": 0, "index": 3, "pins": 22 } }
    },
    {
      "title": "Docked at Lave",
      "execution": "0C6F:60C6",
      "prepare": "Click the screen, press Space once and run here.",
      "observe": "Commander Jameson has 100.0 credits. Save a laboratory checkpoint named Docked here before choosing a trip.",
      "expect": { "bytes": { "address": "127B6", "value": "E8 5D 15 74 FB" },
        "screen": { "contains": "  System:       LAVE", "lastLine": "  Pulse Laser (Fore)" } }
    },
    {
      "title": "Launch from Lave",
      "execution": "0C6F:7EB4",
      "prepare": "At Docked press F1 and run here. The station exit takes several seconds.",
      "observe": "The planet is green at (160,75). This call starts each flight pass. Run and hold Left to roll, then A to pitch.",
      "expect": { "bytes": { "address": "145A4", "value": "E8 A8 A6 E8 7B BE" },
        "egaPixel": { "mode": "04h", "x": 160, "y": 75, "index": 1, "pins": 18 } }
    },
    {
      "title": "Toggle the speaker",
      "execution": "0C6F:7AD0",
      "prepare": "Pause in flight. Choose Normal, enable sound, run to this stop and hold Space on the screen until the XT pauses.",
      "observe": "OUT $61,AL toggles bit 1. The timer interrupt sets the spacing between edges. Step once and see the write in Ports.",
      "expect": { "bytes": { "address": "141C0", "value": "E6 61 C3" } }
    },
    {
      "title": "Catch the laser",
      "execution": "0C6F:7EB4",
      "prepare": "Continue from the speaker stop. Hold Space again if needed.",
      "observe": "One ray starts at (216,137). Inspect the yellow dot just above the cockpit, then restore Docked to trade.",
      "expect": { "bytes": { "address": "145A4", "value": "E8 A8 A6 E8 7B BE" },
        "egaPixel": { "mode": "04h", "x": 216, "y": 137, "index": 3, "pins": 22 } }
    },
    {
      "title": "Check the cargo",
      "execution": "0C6F:60C6",
      "prepare": "Restore Docked. Run, press F3 then B. At Quantity? type 1 and Enter. Pause after the purchase, press F10 and run here. Repeat F10 after loading VIC.",
      "observe": "One tonne of food cost 2.8 credits. Compare this inventory with the one after a fresh boot.",
      "expect": { "bytes": { "address": "127B6", "value": "E8 5D 15 74 FB" },
        "screen": { "contains": "  Cash: 97.2 Credits", "lastLine": "  Food              1 t" } }
    },
    {
      "title": "Write VIC.CDR",
      "execution": "0C6F:038C",
      "prepare": "Run, press Escape and S, then type VIC at FILENAME? Pause, press Enter and run here.",
      "observe": "DOS function 40h is about to write $D1 bytes from 1563:776B to handle 5. Inspect the first bytes of the commander in Memory.",
      "memory": "1CD9B", "file": "VIC.CDR", "fileRange": { "offset": 0, "length": 16 },
      "expect": { "bytes": { "address": "0CA7C", "value": "CD 21 72 1B" },
        "registers": { "ax": "4005", "bx": "0005", "cx": "00D1", "ds": "1563", "dx": "776B" },
        "ramByte": { "address": "1CD9B", "value": "43" } }
    },
    {
      "title": "Halfway through the commander",
      "execution": "F000:EF3A",
      "prepare": "Continue from the DOS write. DMA channel 2 now reads the sector buffer.",
      "observe": "Byte 104 of 209 just crossed into A at $27467. Save a checkpoint called Saving VIC. The rest of the sector and the final directory update are still pending.",
      "event": { "kind": "dma", "channel": 2, "disk": { "offset": 160871, "direction": "memory-to-disk", "value": 2 } }
    },
    {
      "title": "Finish saving VIC",
      "execution": "0C6F:6670",
      "prepare": "Run here, restore Saving VIC and run here again.",
      "observe": "SAVED: VIC. Inspect VIC.CDR in Files. If the motor is running, resume until it stops. Export A as ELITE-VIC.IMG. Mount the export and use Fresh power-on.",
      "expect": { "bytes": { "address": "12D60", "value": "E8 B3 0F 74 FB" },
        "screen": { "contains": "  DISC/CONTROL     SAVED: VIC", "lastLine": "  C...Catalogue Disc   E...Exit to DOS" } }
    },
    {
      "title": "Read VIC from the export",
      "execution": "0C6F:6670",
      "prepare": "On the new boot press Space at the title, Escape at Lave and L to load. Type VIC, pause, press Enter and run here.",
      "observe": "LOADED: VIC. Press F10 and use Check the cargo to verify the food and credits.",
      "relatedCheckpoint": "Check the cargo",
      "expect": { "bytes": { "address": "12D60", "value": "E8 B3 0F 74 FB" },
        "screen": { "contains": "  DISC/CONTROL     LOADED: VIC", "lastLine": "  C...Catalogue Disc   E...Exit to DOS" } }
    }
  ]
}
```

## Reference run

The [acceptance test](../../tests/machines/8088/pc-xt/rom-elite.test.ts)
uses a real BIOS boot on each side of the export. After building, set
`XT_BIOS_ROM`, `XT_BASIC_ROM`, `XT_EGA_ROM` and `XT_ELITE_DISK` to the
three firmware paths and the clean floppy, then run
`node --test dist/tests/machines/8088/pc-xt/rom-elite.test.js`.

For the independent run use [PCjs PCx86](https://github.com/jeffpar/pcjs/tree/99621d6396a085f785d0090b7ce2e820ed1b5e66/machines/pcx86/modules/v2)
with its IBM 5160 configuration, 8088, 640 KiB, US83 keyboard, a 360 KiB
drive and the same firmware. Select the 256 KiB EGA with switches
`0110` and motherboard SW1 `01001111`. PCjs skipped the RAM count.
Both machines booted DOS from A and ran the same executable.

### Flight and display

Elite requests mode `04h` at `0C6F:7D11`, then calls the BIOS with
`AH=0B` and `BX=0100`. The four palette entries drive monitor pins
`00 12 14 16` in hex. For the independent picture, read 80 bytes from
PCjs at `B800:0000` plus `8192 × (y mod 2) + 80 × floor(y / 2)` for each
visible line. Expand each byte into four pairs, high pair first. Use
each pair to index the PCjs Attribute Controller palette. Compare these
64,000 values with Dromaios’s active output pins in raster order.

Compare the first instruments at `0C6F:460F` and the launch view at
`0C6F:7EB4`. Then take one picture on each return to the flight loop
from its own back edge. A keyboard interrupt can return to this same
address without completing a pass. Deliver these XT scan bytes at
successive stops, advancing the indicated number of passes after each.

| Input | Scan byte | Passes |
| --- | --- | ---: |
| Hold Left | 4B | 4 |
| Release Left | CB | 2 |
| Hold A | 1E | 4 |
| Release A | 9E | 2 |
| Hold Space | 39 | 6 |
| Release Space | B9 | 10 |

The left edge of the planet on line 20 moves from x=60 to x=66, while
on line 130 it moves from x=60 to x=47. In pass 17 the laser changes
both (216,137) and (180,100) from green to yellow. The walkthrough
checks the first dot because the ray can cross line 100 at a different
column when the pilot varies the steering. Both implementations agree on
every dot at launch and over the following 28 passes. Repeat from
launch, holding Space for just two passes and advancing 14 after its
release. This second sequence also agrees on every dot.

### Speaker

Elite programs PIT channel 0 with divisor 1,193. At `0C6F:7AD0` the
timer handler alternates `4A` and `48` on port `61h`, switching the
speaker data bit directly. Limit the comparison to writes from that
instruction so keyboard acknowledgements on the same port stay out
of the trace.

The short press gives one isolated shot. All 88 writes match in order.
At first 84 of the 87 intervals agreed to the nearest timer period.
PCjs took six extra periods on intervals 26, 53 and 73. Each gap
coincided with the same `REP STOSW` at `0C6F:0629` clearing 4,096 words.
[PCjs batches the stores](https://github.com/jeffpar/pcjs/blob/99621d6396a085f785d0090b7ce2e820ed1b5e66/machines/pcx86/modules/v2/x86ops.js#L2945-L2965)
before the timer gets another turn.

Repeat with PCjs write checks on the three RAM blocks containing
`$15630`, `$16000` and `$17000` at launch. Calling
`cpu.addMemBreak(address, true, true)` in the headless reference makes
PCjs handle the stores individually. All 87 intervals now agree to
the nearest timer period. The shot starts with 20 gaps of two periods
each, then 20 of three, 18 of four, 16 of five and 13 of six. One
period lasts about a millisecond.

### Holding the trigger

Hold Space for six passes. Elite fires three times. The next shot
interrupts each of the first two sweeps. The third plays to completion.
All 29 pictures agree, including the beam at (180,100).

| Run | Speaker changes | First to last change in timer periods, rounded |
| --- | ---: | ---: |
| PCjs with batched stores | 218 | 782 |
| PCjs with individual stores | 230 | 798 |
| Dromaios | 233 | 815 |

At `0C6F:0629`, follow the 4,096 words of `REP STOSW`. Dromaios charges
[25 clocks for the first store and 14 for each continuation](../../src/components/cpus/specifications/8088.md#instruction-clocks).
IRQ0 can still interrupt the clear. After IRET the next store costs 25
clocks again. On pass 17 the timer interrupted the clear 15 times. The
same run with setup charged on every word gave 256 speaker changes.

### Waiting for vertical retrace

The two machines have the same CRT controller registers. In mode 04h
each scan takes 57 character clocks × 8 dots × 2 oscillator ticks per
dot. Divide by three for 304 CPU clocks. The [IBM EGA raster](../../src/components/devices/specifications/ibm-ega-raster.md)
counts 262 scans per frame. Retrace starts at 225 and ends at 228,
so bit 3 stays high for 912 of the 79,648 CPU clocks.
[PCjs derives the pulse from its monitor timing](https://github.com/jeffpar/pcjs/blob/99621d6396a085f785d0090b7ce2e820ed1b5e66/machines/pcx86/modules/v2/video.js#L7650-L7665).
Its frame takes 79,479 clocks. Subtract 76,300 active clocks and
1,589 clocks of front porch to get 1,590 clocks high.

To see where time still differs, start counting passes at 1 after
launch. At `0C6F:4612` Elite reads port `3DAh` until bit 3 indicates
vertical retrace. Count completed reads, excluding interrupt entries.

| Pass | Dromaios reads | PCjs reads with individual stores | Dromaios pass clocks | PCjs pass clocks |
| --- | ---: | ---: | ---: | ---: |
| 17 | 2,112 | 368 | 637,546 | 558,012 |
| 19 | 2,136 | 363 | 639,018 | 556,783 |

To check the pulse independently of the polling loop, sample bit 3 at
every CPU clock for one frame with the 25 CRT registers captured at
launch. Dromaios counts from the top of the picture and returns high
at clocks 68,400 through 69,311. PCjs counts from the leading edge and
returns high at clocks 0 through 1,589.

At the first `IN` on both passes Dromaios is already on line 234,
more than 2,700 clocks past the leading edge. Even the longer PCjs
pulse would have ended. PCjs reaches that instruction about 66,600
clocks after its last leading edge. The wait from the first completed
read to the last on pass 17 is 76,641 clocks here and 12,901 in PCjs.
The difference in phase is present before the first read.

The first sweep follows the first 70 intervals of the isolated shot in
both runs. The second follows 73 in Dromaios and 70 in PCjs. Both finish
with all 87 intervals of the last sweep. The regression checks this
remaining difference and compares every speaker level and timestamp
after restoring the launch checkpoint and again inside the pulse on pass 17.

### Commander on disk

The create call at `0C6F:0378` gives DOS the name at `1563:8898`.
The write uses handle 5 and a 209-byte buffer at physical `$1CD9B`.
DOS allocates cluster 153. Its first sector is sector 314 counting from
zero, or cylinder 17, head 0, sector 9. DMA2 reads the sector buffer at
`$0B1C0` and writes the file starting at image offset `$27400`.
The stop at `$27467` includes the first 104 bytes. The next 105 bytes
are still zero. The final directory entry at `$00AA0` records size
`$D1` after close.

The browser restored **Saving VIC** across a page reload with the drive
still writable. Continuing from that checkpoint reproduced every byte
of the uninterrupted 360 KiB export. PCjs’s independently saved image
differed in one DOS timestamp byte. Both machines cold-booted the
browser export and loaded VIC with 97.2 credits and one tonne of food.
