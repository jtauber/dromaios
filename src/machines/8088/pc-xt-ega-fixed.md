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
