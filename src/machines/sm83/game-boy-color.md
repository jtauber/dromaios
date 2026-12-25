# Nintendo Game Boy Color

How can a processor with a 16-bit address bus see 32 KiB of work RAM
when there are only 8 KiB of addresses for it? And how can that
processor run twice as fast without making the display refresh twice as quickly?

Nintendo's 1998 Game Boy Color (CGB) kept the [SM83](../../components/cpus/specifications/sm83.md)
and the cartridge connector of the [Game Boy](game-boy.md). Two bank
selectors change which parts of memory the processor sees. A third
register lets a game change how much work fits between scanlines.

## What the cartridge asks for

Start where the [boot ROM][power] has just handed control to the game.
The accumulator tells the game that the console is a Color. The
[header byte at `$0143`][header] tells the console which features to
enable. The filename plays no part.

| Header | Example | Original Game Boy in Dromaios | Game Boy Color |
| --- | --- | --- | --- |
| Ordinary title byte | Tetris | DMG | Compatibility mode |
| `$80` | Pokémon Gold | DMG | Enhanced mode |
| `$C0` | Pokémon Crystal | Rejected at insertion | Enhanced mode |

The rejection is a convenience of our original [cartridge socket](cartridge.ts).
Real monochrome hardware can execute a Color-only cartridge's own
warning code. Bit 7 requests the enhancements and bit 6 marks a
Color-only game when bit 7 is set. Both machines share the ROM, MBC1, MBC2, MBC3 and
MBC5 board models, save formats and image identities.

```machine
components {
    cartridge = cgb-cartridge
    video = ram 4000
    work = ram 8000
    objects = ram A0
    high = ram 7F
    pixels = ram 5A00
    chip = dmg
    sound = dmg-sound
    color = cgb
}
```

Here are the enhanced-mode [entry registers][power]. In compatibility
mode DE is `$0008`. For Nintendo games B holds the low byte of the sum
of all 16 title bytes, otherwise it is zero. HL is `$991A` for sums
`$43` and `$58` and `$007C` otherwise. The [power-on routine](color.ts)
sets these values once. A checkpoint already contains them or whatever
the cartridge has written since.

```machine
cpu sm83 {
    A = 11  B = 00  C = 00  D = FF  E = 56  H = 00  L = 0D
    flags { Z = 1  N = 0  H = 0  C = 0 }
    SP = FFFE  PC = 0100
    ime = false  imePending = false  haltBug = false  halted = false  stopped = false
}
clock board 4.194304 MHz
reset { cpu }
```

## Two bytes at the same address

With the LCD off, write `$A0` to `$8123`. Select bank 1 by writing 1
to [VBK][registers] at `$FF4F` and write `$A1` at the same address.
The first byte is still in video RAM at offset `$0123`. The second is
at `$2123`. Selecting a bank only changes the high address line.

The two banks can hold different tile patterns. At `$9800–$9FFF`
the banks work together. Bank 0 holds tile numbers and bank 1 gives
the attributes of each entry. VBK controls the CPU's window, independently
of what the display controller needs for a particular tile.

```device
device "cgb"

state {
  latch LOCKED
  latch VIDEO
  register WORK: 8
  latch ARMED
  latch DOUBLE
  register WAIT: 16
}

action initialize "Start at normal speed with the first bank in each window" {
  LOCKED <- 0
  VIDEO <- 0
  WORK <- u8(0)
  ARMED <- 0
  DOUBLE <- 0
  WAIT <- u16(0)
}
action lockCompatibility "Leave the extra banks and clock switch inaccessible" {
  LOCKED <- 1
}
source compatibility "The boot ROM selected a monochrome cartridge" : flag {
  locked = latch LOCKED
  return locked
}
source highVideo "Drive address line 13 of video RAM" : flag {
  video = latch VIDEO
  return video
}
source readVideo "Only bit zero reaches the bank selector" : 8 {
  high = source highVideo()
  return select(high, u8($FF), u8($FE))
}
source selectVideo "Change the CPU window without copying video RAM" (value: 8): flag {
  locked = latch LOCKED
  when not(locked) {
    VIDEO <- bit(value, 0)
  }
  return 1
}
```

## Eight banks of work RAM

`$C000–$CFFF` always shows the first 4 KiB. [SVBK][work] at `$FF70`
selects one of the other seven banks for `$D000–$DFFF`. Writing
zero selects bank 1 too. The distinction survives a read of SVBK.
Zero reads back as `$F8` and one reads back as `$F9`.

```device
source readWork "Read back the three stored bank bits" : 8 {
  bank = register WORK
  locked = latch LOCKED
  return select(locked, u8($FF), or(u8($F8), bank))
}
source selectWork "Latch the low three lines of the data bus" (value: 8): flag {
  locked = latch LOCKED
  when not(locked) {
    WORK <- and(value, u8(7))
  }
  return 1
}
source workBank "Zero and one both connect bank one" : 8 {
  bank = register WORK
  return select(zero(bank), u8(1), bank)
}
source bank2 "Select work RAM bank 2" : flag {
  bank = source workBank()
  return equal(bank, u8(2))
}
source bank3 "Select work RAM bank 3" : flag {
  bank = source workBank()
  return equal(bank, u8(3))
}
source bank4 "Select work RAM bank 4" : flag {
  bank = source workBank()
  return equal(bank, u8(4))
}
source bank5 "Select work RAM bank 5" : flag {
  bank = source workBank()
  return equal(bank, u8(5))
}
source bank6 "Select work RAM bank 6" : flag {
  bank = source workBank()
  return equal(bank, u8(6))
}
source bank7 "Select work RAM bank 7" : flag {
  bank = source workBank()
  return equal(bank, u8(7))
}
```

## Changing speed

Write 1 to [KEY1][registers] at `$FF4D`. Bit 0 tells us the switch
is armed. Bit 7 still shows the current speed. Execute `STOP` (`10 00`)
and the CPU consumes the padding byte, switches speed and waits
2,050 machine cycles. A second armed STOP returns to normal speed.
An unarmed STOP retains the ordinary SM83 stopped state.

```device
source doubleSpeed "Read the clock multiplier" : flag {
  fast = latch DOUBLE
  return fast
}
source armed "The next STOP requests a speed switch" : flag {
  ready = latch ARMED
  return ready
}
source readSpeed "Report current speed and the pending request" : 8 {
  locked = latch LOCKED
  fast = latch DOUBLE
  ready = latch ARMED
  speed = select(fast, u8($FE), u8($7E))
  return select(locked, u8($FF), or(speed, select(ready, u8(1), u8(0))))
}
source prepareSpeed "Bit seven is read-only" (value: 8): flag {
  locked = latch LOCKED
  when not(locked) {
    ARMED <- bit(value, 0)
  }
  return 1
}
action stop "An armed STOP changes the multiplier once" {
  ready = latch ARMED
  when ready {
    fast = latch DOUBLE
    DOUBLE <- not(fast)
    ARMED <- 0
    WAIT <- u16(2050)
  }
}
source switching "Inhibit instruction fetch and the divider" : flag {
  remaining = register WAIT
  return not(zero(remaining))
}
action waitCycle "Retire one idle machine cycle" {
  remaining = register WAIT
  when not(zero(remaining)) {
    WAIT <- subtract(remaining, u16(1))
  }
}
source dots "Board clocks in one four-clock CPU cycle" : 8 {
  fast = latch DOUBLE
  return select(fast, u8(2), u8(4))
}
source frameSignal "Keep the audio sequencer on the same divider frequency" (divider: 8): flag {
  fast = latch DOUBLE
  mask = select(fast, u8($20), u8($10))
  return not(zero(and(divider, mask)))
}
source valid "Reject impossible bank and speed states" : flag {
  bank = register WORK
  video = latch VIDEO
  locked = latch LOCKED
  fast = latch DOUBLE
  ready = latch ARMED
  remaining = register WAIT
  waiting = source switching()
  banks: flag = and(zero(bank), not(video))
  idle: flag = not(or(fast, or(ready, waiting)))
  compatible: flag = or(not(locked), and(banks, idle))
  pause: flag = and(lessThan(remaining, u16(2051), unsigned), not(and(ready, waiting)))
  return and(compatible, and(pause, lessThan(bank, u8(8), unsigned)))
}

interface Cgb {
  size 256
  initialize initialize
  reset initialize
  validate valid
  input lockCompatibility
  view compatibility
  view highVideo
  view workBank
  view bank2
  view bank3
  view bank4
  view bank5
  view bank6
  view bank7
  view doubleSpeed
  view armed
  view switching
  view dots
  view frameSignal
  input stop
  input waitCycle
  read 77 readSpeed
  write 77 prepareSpeed
  read 79 readVideo
  write 79 selectVideo
  read 112 readWork
  write 112 selectWork
}
```

Each [step](runtime.ts) reports CPU clocks. The board clock measures
elapsed time in LCD dots. A NOP always takes four CPU clocks.

| One scanline | Normal | Double |
| --- | ---: | ---: |
| Board clocks | 456 | 456 |
| CPU clocks | 456 | 912 |
| NOPs | 114 | 228 |

The timer, serial divider and sprite DMA run on CPU time. The LCD,
sound generator and cartridge clock run on board time. Changing the
audio sequencer's input from divider bit 12 to bit 13 preserves its
512 Hz rate. During the speed change we count the pause at the new
rate with [DIV][timer] held at zero. A checkpoint can land partway
through the pause or halfway through a four-dot display step.

There is a second, independent speed choice at [the serial port][serial].
In enhanced mode SC bit 1 selects a shift every 16 CPU clocks instead
of 512. The clock comes from the same divider in either case. The
[shared serial circuit](game-boy.md#one-clock-wire-and-two-data-wires)
therefore sees these four rates when the console drives the wire.

| SC | Normal CPU | Double CPU |
| --- | ---: | ---: |
| `$81` | 8,192 bits/s | 16,384 bits/s |
| `$83` | 262,144 bits/s | 524,288 bits/s |

## Watching Pokémon Crystal change banks

The game clears both video banks at startup. The instruction at
`$0247` selects bank 1 and the one at `$024D` brings bank 0 back.
The two stores are only six bytes apart in the cartridge. They
finish 197,160 clocks apart because a call between them clears
8 KiB through the CPU window.

Later, in ROM bank 2, the instruction at `$58CD` selects work bank 5.
At `$58DC` the game writes `$F9` back to SVBK. Where did the high bits
come from? Look back to `$58C8`. The game read SVBK and saved the
result on the stack. The three connected lines see `001`, so the bank
it restores is 1. The bytes written to bank 5 are still there. Inspect
physical work RAM at offset `$5000` to see them without changing the
running program.

## Wiring the windows

Follow a write to `$F123`. The echo translates it to `$D123`, then
the bank selection determines which physical byte changes. The
echo ends at `$FDFF`. The sprite DMA controller uses the same bank
selection even when the CPU cannot access that RAM.

```machine
map 10000 {
    0000 = window 8000 {
        read = unmapped when chip.mainBlocked
        read = cartridge
        write = discard when chip.mainBlocked
        write = cartridge
    }
    8000 = window 2000 {
        read = unmapped when chip.videoReadBlocked
        read = video offset 2000 when color.highVideo
        read = video
        write = discard when chip.videoBlocked
        write = video offset 2000 when color.highVideo
        write = video
    }
    A000 = window 2000 {
        read = unmapped when chip.mainBlocked
        read = cartridge offset A000
        write = discard when chip.mainBlocked
        write = cartridge offset A000
    }
    C000 = window 1000 {
        read = unmapped when chip.mainBlocked
        read = work
        write = discard when chip.mainBlocked
        write = work
    }
    D000 = window 1000 {
        read = unmapped when chip.mainBlocked
        read = work offset 2000 when color.bank2
        read = work offset 3000 when color.bank3
        read = work offset 4000 when color.bank4
        read = work offset 5000 when color.bank5
        read = work offset 6000 when color.bank6
        read = work offset 7000 when color.bank7
        read = work offset 1000
        write = discard when chip.mainBlocked
        write = work offset 2000 when color.bank2
        write = work offset 3000 when color.bank3
        write = work offset 4000 when color.bank4
        write = work offset 5000 when color.bank5
        write = work offset 6000 when color.bank6
        write = work offset 7000 when color.bank7
        write = work offset 1000
    }
    E000 = window 1000 {
        read = unmapped when chip.mainBlocked
        read = work
        write = discard when chip.mainBlocked
        write = work
    }
    F000 = window E00 {
        read = unmapped when chip.mainBlocked
        read = work offset 2000 when color.bank2
        read = work offset 3000 when color.bank3
        read = work offset 4000 when color.bank4
        read = work offset 5000 when color.bank5
        read = work offset 6000 when color.bank6
        read = work offset 7000 when color.bank7
        read = work offset 1000
        write = discard when chip.mainBlocked
        write = work offset 2000 when color.bank2
        write = work offset 3000 when color.bank3
        write = work offset 4000 when color.bank4
        write = work offset 5000 when color.bank5
        write = work offset 6000 when color.bank6
        write = work offset 7000 when color.bank7
        write = work offset 1000
    }
    FE00 = window A0 {
        read = unmapped when chip.objectReadBlocked
        read = objects
        write = discard when chip.objectWriteBlocked
        write = objects
    }
    FF00 = window 10 {
        read = unmapped when chip.copying
        read = chip
        write = discard when chip.copying
        write = chip
    }
    FF10 = window 30 {
        read = unmapped when chip.copying
        read = sound
        write = discard when chip.copying
        write = sound
    }
    FF40 = window 6 {
        read = unmapped when chip.copying
        read = chip offset 40
        write = discard when chip.copying
        write = chip offset 40
    }
    FF46 = window 1 {
        read = chip offset 46
        write = chip offset 46
    }
    FF47 = window 5 {
        read = unmapped when chip.copying
        read = chip offset 47
        write = discard when chip.copying
        write = chip offset 47
    }
    FF4D = window 24 {
        read = unmapped when chip.copying
        read = color offset 4D
        write = discard when chip.copying
        write = color offset 4D
    }
    FF80 = high
    FFFF = window 1 {
        read = unmapped when chip.copying
        read = chip offset FF
        write = discard when chip.copying
        write = chip offset FF
    }
    unmapped = FF
}
```

## Limits of this model

This is a native hardware model. It starts after boot and omits the
boot animation, palette selection and special modes of nonstandard
headers. The current display is the [monochrome renderer](display.ts)
reading bank 0. Colour palettes, tile attributes, colour sprite
priority and transfers through HDMA are still to come. The model
inherits the original console's bus exclusions during sprite DMA,
LCD timing and ordinary STOP limitations. It does not simulate the
visual glitches during the clock transition, infrared or a linked
pair of Color consoles.

[header]: https://gbdev.io/pandocs/The_Cartridge_Header.html#0143--cgb-flag
[power]: https://gbdev.io/pandocs/Power_Up_Sequence.html
[registers]: https://gbdev.io/pandocs/CGB_Registers.html
[work]: https://gbdev.io/pandocs/Memory_Map.html
[timer]: https://gbdev.io/pandocs/Timer_and_Divider_Registers.html
[serial]: https://gbdev.io/pandocs/Serial_Data_Transfer_(Link_Cable).html
