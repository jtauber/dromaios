# Macintosh 128K

The first thing the original Macintosh shows us about itself is a picture.
Its 68000, ROM and 128 KiB of RAM are enough to draw the Happy Mac before a
single block arrives from floppy disk. Follow that boot from the first vector
fetch to the instruction that asks the Sony driver to read blocks 0 and 1.

## Reset places ROM at address zero

The 68000 begins by reading two big-endian longs at addresses 0 and 4. The
Mac normally uses those addresses for writable vectors in RAM. At power-on
the board solves this by presenting its 64 KiB ROM twice. The low copy
supplies the vectors. The high copy supplies the instructions, beginning
at `$40002A`, and stays visible when the low copy disappears.
[Apple's Macintosh Hardware, “System Startup”][hardware]

```machine
components {
    firmware = rom 10000
    ram = ram 20000
    via = mac-via
    iwm = mac-iwm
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

reset-devices { via iwm }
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
map 1000000 {
    000000 = window 400000 {
        read = firmware mirror 10000 when via.overlay
        read = ram mirror 20000
        write = discard when via.overlay
        write = ram mirror 20000
    }
    400000 = window 100000 {
        read = firmware mirror 10000
        write = discard
    }
    600000 = window 200000 {
        read = ram mirror 20000 when via.overlay
        read = unmapped
        write = ram mirror 20000 when via.overlay
        write = discard
    }
    DFE1FF = iwm stride 200
    EFE1FE = via stride 200
    unmapped = 00
}
```

The map names the documented I/O addresses used by the ROM. Successive
registers are $200 bytes apart, the VIA on the even byte lane and the IWM on
the odd lane. Unanswered reads return a fixed zero and unanswered writes
are discarded. This boot profile omits electrical bus-hold effects, further
I/O aliases, the serial controller and the debugger socket.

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

The [VIA](../../components/devices/specifications/mac-via.md) latches a
vertical blank on CA1. The ROM polls it early in startup and later enables
level-1 interrupts. The [board runtime](mac-128k/board.ts) samples the VIA
between instructions and lets the 68000 take its own autovector. The boot
test supplies one vertical-blank pulse per 10,000 execution boundaries for
repeatability. This is an external stimulus until the board has a timed
7.8336 MHz CPU and a raster clock.

The ROM has already programmed the [IWM](../../components/devices/specifications/mac-iwm.md)
when it reaches the stop. The test runs with only the ROM attached. It
compares all 21,888 screen bytes and the decoded 512 × 342 dots with the
pinned reference at the same PC. It also checks the request while its trap
is still the next instruction. The [reference audit](../../../docs/machines/mac-128k.md)
describes what the other emulator does when it executes that trap.

Run the [boot acceptance](../../../tests/machines/68000/mac-128k.test.ts)
with the locally supplied ROM:

```sh
MAC128_ROM=media/mac-128k/mac128.rom npm test -- 68000
```

[hardware]: https://mirrors.apple2.org.za/www.bitsavers.org/pdf/apple/mac/Inside_Macintosh_Hardware_198502.pdf
