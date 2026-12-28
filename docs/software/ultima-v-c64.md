# Ultima V on the PAL Commodore 64

Can the same party take a step, save inside Iolo’s hut and resume
on the new square in a second emulator? Follow the
[Drive 8 walkthrough](../../src/machines/6510/commodore-64.md#ultima-v-in-drive-8)
in the laboratory. The checks below use the original C64 program,
a single 1541 and the [laboratory ROMs](../machines/commodore-64.md).
No game files or checkpoints are distributed with Dromaios.

## Disks and character creation

The [Internet Archive item](https://archive.org/details/d64_Ultima_V_Warriors_of_Destiny_1988_Origin_Systems_Disk_1_of_4_Side_A)
lists seven standard 35-track images. Two are Program variants.
Use the one starting with `ULTIMA V`. The other starts with
`MEOW`. The two local C64 test copies retain the sector links but
omit the contents of the 47-sector C128 music file. These copies
are only for C64 testing. The five other sides match the archive
checksums. This set lacks the separate Towne and Castle sides.
Neither is needed for the hut.

Keep the following private D64s under `media/commodore-64/ultima-v/`.
The [Commodore player card](https://c64sets.com/ultima5/u5_reference_card_c64.pdf)
explains the one-drive exchanges and the distinction between C64
effects and C128 music.

| File | Role |
| --- | --- |
| `Unlabelled-C64.d64` | Program, read-only |
| `Underworld.d64`, `Britannia.d64` | Make writable copies during character creation. |
| `DROM-Underworld.d64`, `DROM-Britannia.d64` | Exports after character creation, before the first Journey Onward |
| `Dwelling.d64` | Iolo’s hut, read-only |
| `DROM-South.d64` | Britannia exported after moving south |

The supplied Britannia side already has a different party. In both
emulators create DROM, male, choosing A seven times. The drive asks
for Underworld, then Britannia, then Program. Export each writable
copy at the next disk request. The Underworld exports matched exactly,
as did all 48 bytes of the initial `PRTY.DATA` payload. The character
rolls can differ. Use copies of the **same** initialized Britannia for
the two movement runs so that the roster starts identical.

After building, run the opt-in test with the two read-only images
and the initialized Britannia. It boots Program twice and keeps all
changes in memory.

```sh
C64_ULTIMA_V_MEDIA=media/commodore-64 node --test dist/tests/site/c64-ultima-v.test.js
```

## Reference run

Use PAL x64sc 3.11 with [true drive emulation](ultima-iv-c64.md#reference-boot-and-exchange).
Attach disposable copies. Allow each disk change to settle before
pressing Space. Leave the C64 running between exchanges. A VICE
monitor snapshot taken during a read can resume against the wrong
medium if the next process starts with Program in the drive.

1. Load `"*",8,1`. The drive question matched all 384 × 272 colour
   indices. Choose 1. The loader resets Drive 8. In the drive monitor,
   trace stores to `8:$1C00` and execution at `8:$F3BB`. After `$F4`,
   DOS writes `$D4` at `$F35C`, reads a header and steps the head
   at `$FA75`. Requiring the exact recording density for every read
   previously left the drive on track 12 with error 74.
2. Hold J through the loader’s next read. Stop at `$2109` with
   `$C5 = $22`, release J and continue. The loader preserves the key
   on the stack and checks it at `$211A`. Insert the initialized
   Britannia, then Dwelling. Wait for DROM, Shamino and Iolo.
3. In the monitor use `trace store $d400 $d418` and
   `trace store $0003`. With no input there were no SID writes
   during the comparison interval. Give one slash (row 6, column 7).
   Use `-sound -sounddev wav -soundrate 48000 -sidenginemodel 256`
   without warp for the reSID 6581 comparison.
4. Save with Q and Y. Insert the same working Britannia when asked,
   press Space and wait for Done and the Dwelling request. Boot
   Program again with the exported Britannia, then supply Dwelling.

## What moved and what sounded

| Observation | Dromaios | VICE |
| --- | --- | --- |
| First and last volume store, PAL clocks from power-on | 258,524,529–258,575,978 | 261,936,225–261,996,387 |
| `$8558` stores the new Y coordinate | 258,615,650 | 262,036,058 |
| Live position at `$0002–$0003` | `0F 0F` → `0F 10` | `0F 0F` → `0F 10` |
| Top of the table in the 384 × 272 frame | (136,131) → (136,115) | (136,131) → (136,115) |

All 768 indices in the 48 × 16 table matched on both visits. The
party readout matched too. The full frames differ at the flickering
lights, cursor and wind indicator. On the first visit 37 of the
30,976 map dots differed, and 38 after the step.

In both runs `STA $D418` at `$6BF7` alternates 7 and 0, twice through
eight writes. The first and last stores are 51,449 clocks apart in
Dromaios and 60,162 in VICE. To see why pulse widths vary, trace
`$6258`. The game copies the result of its random-number routine at
`$5EEA` into X and counts down to zero before each store. At the
prompt the two bytes at `$5EE8` were `2E 38` here and `02 DD` in VICE.
The first delay counts were `17 0B 05` and `F8 FC FE` respectively.
Compare the two bursts and their register values across emulators.
In Dromaios, save just after the first store at clock 258,524,529.
Restoring there reproduced all 43,734 remaining samples through
clock 259,422,212 exactly.

With the voices silent, reSID peaks near +0.15 for a 0 to 7 volume change and
+0.29 for 0 to 15. Dromaios gives +0.14 and +0.30. See the
[6581 output model](../../src/components/devices/specifications/mos-6581.md).

## Recovering the write

On the measured run the drive wrote directory and allocation sectors
on track 18 before the first party sector. At C64 clock 274,264,502,
drive clock 278,371,031, the 6510 was at `$ED5A` and the 1541 at
`$F5C1`. The write gate was open with 1,320 bits recorded on 17/2.
The old sector still said 15. The replacement becomes visible when
the drive finishes the field and closes the gate.

| File | Check |
| --- | --- |
| `PRTY.DATA` | Sector 17/2 starts at image offset `$15200`. Skip two link bytes and `00 BC`. The new X and Y are at `$15204–$15205`. |
| `LIST` | The 512-byte payload records X at `+$40` and Y at `+$60`. Both agree with the new square. |
| `ROSTER` | The same three names appear at `$1000`. Saving this step preserved the complete 1,026-byte file. |

Restoring the compressed checkpoint reproduced the final machine
state and every byte of the 174,848-byte image. The browser also
restored the open gate after a page reload and downloaded the same
image. With a common starting disk the independent VICE save differed
at one byte, `$15225`
(`PRTY.DATA` payload `+$21`). It records the wind at `$0023` — calm
in the reference run and north in Dromaios. Both emulators booted
the Dromaios export at (15,16). One `@` took the party back to (15,15).
