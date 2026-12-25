# IBM PC/XT with IBM fixed disk adapter

How does a machine whose motherboard BIOS boots a floppy end up at
`C:\>`? A second BIOS on an expansion card takes over disk services
and bootstrap. It tries the motherboard floppy handler first, then asks its own
controller for the first sector of drive 80h. The master boot record in
that sector knows about partitions. Neither BIOS has to understand FAT.

This configuration adds the [IBM/Xebec adapter](../../components/devices/specifications/ibm-xt-fixed-disk.md)
to the [CGA XT](pc-xt.md). The keyboard, display, 360 KiB floppy drive,
640 KiB of RAM and oscillator are unchanged. The original CGA and
[EGA](pc-xt-ega.md) configurations still have no fixed disk. See the
[reference audit](../../../docs/machines/pc-xt.md#fixed-disk-reference-audit)
for the differences from the earlier emulator.

## The option ROM

The motherboard scans expansion memory during POST. At physical `C8000`
it finds `55 AA 10`. The length byte counts sixteen 512-byte units. The
8 KiB image sums to zero modulo 256, so the 8088 enters at `C800:0003`.
Use IBM part **5000059**, the host option ROM for the first adapter.
The controller's own internal microcode is a different image.

```machine
components {
    ram = ram A0000
    video = ram 4000
    cga = ibm-cga
    font = rom 2000
    bios = rom 2000
    basic = rom 8000
    adapter = rom 2000
    io = xt-fixed-io
}

map 100000 {
    00000 = ram
    B8000 = video
    BC000 = video
    C8000 = adapter
    F0000 = window 2000 {
        read = basic
        write = discard
    }
    F2000 = window 2000 {
        read = basic
        write = discard
    }
    F4000 = window 2000 {
        read = basic
        write = discard
    }
    F6000 = basic
    FE000 = bios
    unmapped = FF
}

image bios external sha256 2798f8a9a7dcab651ede40373d35269ad573b75acf811115c263e034ef80a1f2
image basic external sha256 3033d1a54c99d7e2aa1fc7c8c2e51a56ae1b61bf4e70e8aa580f43c43e37a63e
image font external sha256 37527f661580e5a09710051cec67422abfadf31c61b841537a91e7f27be19304
image adapter external sha256 63119ba238f27a602ef893f447fae96e138d3e59803a298ee678b7b4fbdfe2db
```

Construct `create8088PcXtFixed({ bios, basic, font, adapter })` with the
verified images. The headless check reads CGA character cells directly
and can leave `font` empty. Connect a drive before reset with
`io.setFixedDisk(bytes)`. The board owns a writable copy of the raw
10,653,696-byte image. A zero-filled image represents a blank drive
with readable sectors. Passing `null` disconnects the drive.
`io.exportFixedDisk()` returns a separate copy or `null`.

Reset preserves attached media and starts at `FFFF:0000`. The board
initializes neither interrupt vectors nor BIOS variables. The adapter
ROM itself saves the motherboard disk handler at INT 40h, hooks INT 13h
and INT 19h, and installs the IRQ5 handler and drive table. Inspect these
values on entry to the bootstrap, before DOS installs its own handlers.

| Interrupt | Segment and offset | Purpose |
| --- | --- | --- |
| 0Dh | `C800:0760` | IRQ5 completion |
| 13h | `C800:0256` | Dispatch floppy and fixed disk services |
| 19h | `C800:0186` | Try A, then drive 80h |
| 40h | `F000:EC59` | Original floppy service |
| 41h | `C800:03E7` | Base of the drive parameter tables |

```machine
cpu 8088 {
    AX = 0000  BX = 0000  CX = 0000  DX = 0000
    SP = 0000  BP = 0000  SI = 0000  DI = 0000
    CS = 0000  DS = 0000  SS = 0000  ES = 0000  IP = 0000
    halted = false waiting = false interruptDeferred = false recognitionDeferred = false trapPending = false
    flags { CF = 0  PF = 0  AF = 0  ZF = 0  SF = 0  TF = 0  IF = 0  DF = 0  OF = 0 }
}
reset { cpu io cga }
```

## From a BIOS request to a sector

The ROM selects the controller, sets the DMA and interrupt mask and
sends six bytes. Its INT 13h handler converts the BIOS's one-based
sector number into a zero-based sector in the controller command.
Read and write share one data port. The other ports change meaning
with direction.

| XT port | Read | Write |
| --- | --- | --- |
| `82` | Unconnected | Channel 3 page, A19–A16 |
| `320` | Sense data or completion | Command or initialization data |
| `321` | Controller status | Reset |
| `322` | Drive switches | Select |
| `323` | Unconnected | Enable DMA and IRQ |

Switches select entry 3 at `C800:0417`. It describes 306 cylinders,
four heads and 17 sectors per track. The ROM programs the adapter,
tests its sector buffer by sending it the first 512 bytes of the ROM,
and probes the second unit. Only drive zero is present. The ROM leaves
one drive at `0040:0075`. The buffer test never writes the platter.

For Read, the ROM sets the [8237A](../../components/devices/specifications/i8237a.md)
to `47`, a channel 3 write **to memory**. For Write it sets `4B`, a
read **from memory**. Each grant advances the address within the latched
64 KiB page. Refresh and diskette requests have priority. IRQ5 reaches
the 8259A on completion. The handler masks channel 3 and sends EOI.
The controller still has a status byte waiting at `320`.

```machine
ports {
    in 00 = io 00
    out 00 = io 00
    in 01 = io 01
    out 01 = io 01
    in 02 = io 02
    out 02 = io 02
    in 03 = io 03
    out 03 = io 03
    in 04 = io 04
    out 04 = io 04
    in 05 = io 05
    out 05 = io 05
    in 06 = io 06
    out 06 = io 06
    in 07 = io 07
    out 07 = io 07
    in 08 = io 08
    out 08 = io 08
    out 09 = io 09
    out 0A = io 0A
    out 0B = io 0B
    out 0C = io 0C
    in 0D = io 0D
    out 0D = io 0D
    out 0E = io 0E
    out 0F = io 0F
    in 20 = io 20
    out 20 = io 20
    in 21 = io 21
    out 21 = io 21
    in 40 = io 40
    out 40 = io 40
    in 41 = io 41
    out 41 = io 41
    in 42 = io 42
    out 42 = io 42
    out 43 = io 43
    in 60 = io 60
    out 60 = io 60
    in 61 = io 61
    out 61 = io 61
    in 62 = io 62
    out 62 = io 62
    out 63 = io 63
    out 81 = io 81
    out 82 = io 82
    out A0 = io A0
    in 320 = io D0
    out 320 = io D0
    in 321 = io D1
    out 321 = io D1
    in 322 = io D2
    out 322 = io D2
    out 323 = io D3
    out 3D0 = cga 0
    in 3D1 = cga 1
    out 3D1 = cga 1
    out 3D2 = cga 2
    in 3D3 = cga 3
    out 3D3 = cga 3
    out 3D4 = cga 4
    in 3D5 = cga 5
    out 3D5 = cga 5
    out 3D6 = cga 6
    in 3D7 = cga 7
    out 3D7 = cga 7
    out 3D8 = cga 8
    out 3D9 = cga 9
    in 3DA = cga A
    out 3F2 = io F2
    in 3F4 = io F4
    in 3F5 = io F5
    out 3F5 = io F5
    unmapped = FF
}
```

`stepTimedXtCpu` reports a channel-3 transfer with its direction, address,
byte, offset and terminal count. Buffer-only commands use offsets within
the controller buffer. `io.fixedDiskState()` inspects the controller and
page without reading a port. A checkpoint preserves the partial command,
sector buffer, DMA registers, pending interrupt, and disk contents.
The ROM identities must match on restore.

## Booting DOS from C

The [firmware test](../../../tests/machines/8088/pc-xt/rom-fixed-disk.test.ts)
starts three fresh machines. It uses Microsoft MS-DOS 3.30 Disk 1
(`MS330PP01`) and the [selected ROMs](../../../docs/machines/pc-xt.md).
Only complete disk images cross power cycles.

1. Boot A with a blank fixed disk. Run `FDISK` and accept the defaults
   for a maximum-size active primary partition. Follow the master boot
   record from guest RAM through channel 3 and compare every byte with
   the exported disk. The FAT12 partition begins at sector 17 and
   occupies 20,723 sectors. Cylinder 305 is reserved for diagnostics.
2. Boot A again with the partitioned image. `FORMAT C: /S` verifies the
   tracks, writes the filesystem and transfers DOS. Check the partition
   boot sector and its geometry before exporting the drive.
3. Leave A empty. The ROM tries the floppy, then calls INT 13h with
   `DL=80h` at `C800:01F0`. The master boot record arrives at
   `0000:7C00`. Its code relocates and requests the active partition's
   first sector, which arrives at the **same address**. Compare all
   512 bytes for each transfer with image offsets `0000` and `2200`.
   Both transfers end with terminal count and an accepted IRQ5 before
   control reaches `7C00`. No diskette DMA takes place.

Press Enter at the date and time prompts. The default prompt is `C>`.
`PROMPT $P$G` includes the path. `VER` reports `MS-DOS Version 3.30`
and `DIR` lists `COMMAND.COM` in the root of C.

An independent FAT12 check of the exported drive found identical FAT
copies. With eight sectors per cluster, `IO.SYS` occupies clusters 2–7,
`MSDOS.SYS` occupies 8–15 and `COMMAND.COM` occupies 16–22. The three
files match the floppy byte for byte. Only `COMMAND.COM` appears in the
ordinary directory listing because DOS hides the two system files.

### Drive C in the laboratory

Choose **CGA + fixed disk** in Firmware. Load the same BIOS, BASIC and CGA
character ROM as for the original XT, plus the 8 KiB IBM 5000059 adapter
ROM. In **Drives**, mount the exported 10,653,696-byte image in C and
leave A empty. Alternatively, choose **Blank 10 MB** in **Disk library**,
mount it in C and follow the two preparatory floppy boots above.

Reload the page and check the four verified sockets, the empty A drive
and the name of the disk in C. Choose **Fresh power-on** and **Run**.
Check the prompt, version and directory as above. Pause at the prompt
and save a checkpoint. Resume, enter `ECHO DROMAIOS>CHECK.TXT` and wait for
**Saved locally**. Export C. Reload, choose **Quick boot** and use
`TYPE CHECK.TXT` to check the file. Restoring the checkpoint now gives
the earlier disk back. Compare its export with the original and the
other library entry with the edited export.

**Port trace** distinguishes DMA3 controller-buffer traffic during POST
from disk offsets. A **DMA channel 3** event stop at physical `07C00`
can catch the first byte of either boot sector. **DMA / diskette** and
its FAT12 file view still describe A alone.

The laboratory adds these port names and the IRQ5 source to the
[system board’s guide](pc-xt.md#using-the-laboratory) only for this configuration.

```json
{
  "irq5": "Fixed disk",
  "ports": [
    {"address": "0006", "input": "8237A · channel 3 current address", "output": "8237A · channel 3 base/current address"},
    {"address": "0007", "input": "8237A · channel 3 current count", "output": "8237A · channel 3 base/current count"},
    {"address": "0082", "output": "DMA channel 3 · address page"},
    {"address": "0320", "input": "Fixed disk · sense data / completion", "output": "Fixed disk · command / initialization"},
    {"address": "0321", "input": "Fixed disk · status", "output": "Fixed disk · reset"},
    {"address": "0322", "input": "Fixed disk · drive switches", "output": "Fixed disk · select"},
    {"address": "0323", "output": "Fixed disk · DMA and IRQ enable"}
  ]
}
```

### Running the firmware test

Run the check after `npm run build`. Set `XT_BIOS_ROM`, `XT_BASIC_ROM`,
`XT_FIXED_ROM` and `XT_DOS_DISK` to local file paths. Optionally set
`XT_FIXED_EXPORT` to a **new** file to retain the verified drive. The
test never overwrites an existing file.

```sh
node --test dist/tests/machines/8088/pc-xt/rom-fixed-disk.test.js
```
