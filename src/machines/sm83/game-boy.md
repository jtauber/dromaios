# Nintendo Game Boy

What happens between switching on a Game Boy and seeing a game? Start
where the internal boot ROM hands control to the cartridge. Before
*Tetris* draws anything it writes thousands of zeros to RAM. We can
follow every one of those writes and predict the time they take.

## Inside the original Game Boy

Nintendo's 1989 handheld is known by its model code, **DMG**. The
[Sharp SM83](../../components/cpus/specifications/sm83.md) inside the
DMG chip sees 65,536 byte addresses. The first half of that space
belongs to the cartridge. The console supplies the processor and work
RAM even when the cartridge has no RAM of its own.

This first configuration takes a [ROM-only cartridge][header]. The
two 16 KiB regions at `$0000` and `$4000` present consecutive halves
of the same 32 KiB chip. There is no bank switch to operate.
Three consecutive bytes in the header specify the cartridge type,
ROM size and external RAM size. All three are zero here. Check those
fields when inserting a cartridge and retain the digest of the entire
image for checkpoint restoration.

```machine
components {
    cartridge = rom 8000
    video = ram 2000
    work = ram 2000
    objects = ram A0
    high = ram 7F
}
image cartridge external match 0147 { 00 00 00 }
```

## Two addresses for the same byte

The [memory map][map] gives work RAM a second set of addresses.
Write `$C123` and read `$E123` to see the same byte. That echo ends
at `$FDFF`, corresponding to `$DDFF`. The top 512 bytes of work RAM
have no echo. At `$FE00` the processor encounters the sprite table
instead. The 127 bytes of high RAM begin at `$FF80` and end at `$FFFE`.

```machine
map 10000 {
    0000 = cartridge
    8000 = video
    C000 = work
    E000 = window 1E00 {
        read = work
        write = work
    }
    FE00 = objects
    FF80 = high
    unmapped = FF
}
```

## The cartridge takes over

On power-up the [boot ROM][power] occupies the low addresses until
it disables its own mapping. Here we start directly at `$0100` with
the register values used in the reference run. AF is `$01B0`, so
Z, H and C are set. The stack begins in high RAM. Construct the
machine to enter the cartridge. A CPU reset alone sets PC to zero
and cannot reinstate the missing boot ROM.

```machine
cpu sm83 {
    A = 01  B = 00  C = 13  D = 00  E = D8  H = 01  L = 4D
    flags { Z = 1  N = 0  H = 1  C = 1 }
    SP = FFFE  PC = 0100
    ime = false  imePending = false  halted = false  stopped = false
}
clock cpu 4.194304 MHz
reset { cpu }
```

## Clearing 4 KiB in Tetris

Use *Tetris (World) (Rev 1)* for this trace. The entry point executes
NOP and two absolute jumps. PC reaches `$020C` after 36 clocks. The
cartridge clears A, sets HL to `$DFFF` and C to 16. At `$0212` it
loads B with zero. That sounds like no work at all, but the loop
tests the counter **after** decrementing it. Zero becomes 255 on the
first pass. Only the 256th decrement brings it back to zero.

| PC | Operation | T-cycles | What to watch |
| --- | --- | ---: | --- |
| `$0212` | `LD B,0` | 8 | Set B once, before the first group |
| `$0214` | `LD (HL-),A` | 8 | Write one zero and count down through memory |
| `$0215` | `DEC B` | 4 | Set Z at the end of the group |
| `$0216` | `JR NZ,$0214` | 12 or 8 | Repeat until B reaches zero |
| `$0218` | `DEC C` | 4 | Count the finished group |
| `$0219` | `JR NZ,$0214` | 12 or 8 | Start another group or leave the loop |

The first store ends at clock 76. Each group finishes with B already
zero, so **both** branches go back to the store. A group costs
`255 × 24 + 20 + 4 + 12 = 6,156` clocks if it branches back.
The last group saves four clocks on the outer branch. Include
the 68 clocks before the first store and we have
**68 + 16 × 6,156 − 4 = 98,560** clocks.

The final store to `$D000` finishes at 98,536. Four instructions later
we reach `$021B` with HL pointing just below the cleared area at
`$CFFF`, both counters zero and F equal to `$C0`. Z and N record the
last decrement. That leaves `$C000–$CFFF` undisturbed.

## What this machine models

The [acceptance checks](../../../docs/machines/game-boy.md) distinguish
this headless cartridge-entry model from the reference emulator.
The display and sprite memories are accessible RAM. No display controller,
timers, DMA, joypad, interrupt controller or sound unit runs yet. An
unmapped read gives `$FF`, and writes to ROM or unmapped addresses have
no effect. The trace stops before the first I/O access.

[map]: https://gbdev.io/pandocs/Memory_Map.html
[header]: https://gbdev.io/pandocs/The_Cartridge_Header.html
[power]: https://gbdev.io/pandocs/Power_Up_Sequence.html
