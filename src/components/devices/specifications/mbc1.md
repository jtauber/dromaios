# MBC1 · More memory behind the same addresses

The original [Game Boy](../../../machines/sm83/game-boy.md) gives a
cartridge 32 KiB of ROM space. A cartridge can contain much more.
Nintendo put the Memory Bank Controller **on the cartridge**, alongside
the ROM and, on some boards, a separate RAM chip and battery. This let
a larger game run in the same handheld as a two-bank game like *Tetris*.

Imagine stopping the processor at `$4000`. Write `$02` to `$2000` and
read `$4000` again. The address on the console connector hasn't changed.
The controller has changed the high address lines on the ROM chip.
This time the first byte comes from file offset `$8000`.

## Four writes, no register reads

ROM ignores a store, but the controller can still see the data. Two
address lines, A14 and A13, select the register. Every address within
one row does the same job. The laboratory can inspect these fields
directly. The CPU always reads ROM here.

| A14 A13 | CPU writes | Field | Connected data lines |
| --- | --- | --- | --- |
| 00 | `$0000–$1FFF` | RAMG | D3–D0, `$A` opens the RAM gate |
| 01 | `$2000–$3FFF` | BANK1 | D4–D0, primary ROM selection |
| 10 | `$4000–$5FFF` | BANK2 | D1–D0, secondary selection |
| 11 | `$6000–$7FFF` | MODE | D0, simple or advanced banking |

```device
device "mbc1"

state {
  register RAMG: 8
  register BANK1: 8
  register BANK2: 8
  latch MODE
}
action initialize "Power up with the gate closed and all bank inputs low" {
  RAMG <- u8(0)
  BANK1 <- u8(0)
  BANK2 <- u8(0)
  MODE <- 0
}
source validState "Only connected data bits can be latched" : flag {
  gate = register RAMG
  primary = register BANK1
  secondary = register BANK2
  banks: flag = and(lessThan(primary, u8(32), unsigned), lessThan(secondary, u8(4), unsigned))
  return and(lessThan(gate, u8(16), unsigned), banks)
}
source enableRam "Latch the four RAM protection bits" (byte: 8): flag {
  RAMG <- and(byte, u8(15))
  return 1
}
source selectPrimary "Latch the five low ROM bank bits" (byte: 8): flag {
  BANK1 <- and(byte, u8(31))
  return 1
}
source selectSecondary "Latch the two shared bank bits" (byte: 8): flag {
  BANK2 <- and(byte, u8(3))
  return 1
}
source setMode "Select advanced banking with D0" (byte: 8): flag {
  MODE <- bit(byte, 0)
  return 1
}
```

## The two ROM windows

The lower 14 address lines pass through unchanged. How do we supply the
remaining bits? On a 2 MiB board we need seven more, enough to select
one of 128 banks. Let `ss` be BANK2 and `ppppp` the primary selection.

| CPU address | Simple (0) | Advanced (1) |
| --- | --- | --- |
| `$0000–$3FFF` | `00 00000` | `ss 00000` |
| `$4000–$7FFF` | `ss ppppp` | `ss ppppp` |

A zero in BANK1 selects one. This comparison uses **all five bits**
before discarding unconnected lines. On a 256 KiB cartridge writing
`$10` can therefore expose bank zero in the upper window. Writing zero
selects bank one. On a 2 MiB cartridge setting BANK2 to 1 and BANK1 to
zero gives `$21` upstairs. To reach `$20`, switch the lower window to
advanced mode.

Some 1 MiB compilations use the MBC1M wiring. The secondary bits move
down one place and the ROM sees `ss pppp`. Bit 4 still participates
in the zero comparison inside the chip.

```device
source romOffset "Form the physical ROM address from the connected bank lines and A13–A0" (address: 16, mask: 8, multicart: flag): 32 {
  primary = register BANK1
  secondary = register BANK2
  advanced = latch MODE
  upper: flag = bit(address, 14)
  translated = select(zero(primary), u8(1), primary)
  group = select(multicart, shiftBits(secondary, left, 4), shiftBits(secondary, left, 5))
  member = select(multicart, and(translated, u8(15)), translated)
  lower = select(advanced, group, u8(0))
  bank = and(select(upper, or(group, member), lower), mask)
  base = shiftBits(extend(bank, 32), left, 14)
  return or(base, extend(and(address, u16($3FFF)), 32))
}
```

## RAM, the gate and the battery

The console provides a single 8 KiB window at `$A000–$BFFF`. On boards
with 32 KiB of RAM, advanced mode connects BANK2 to its two high
address lines. Simple mode always uses the first 8 KiB. Smaller chips
ignore the unused lines. A large ROM uses BANK2 itself, leaving room
for at most one 8 KiB RAM bank in this profile.

Closing the gate prevents further CPU reads and writes. The battery
preserves the bytes behind it when power is removed. All four control
registers still start at zero on the next boot.

```device
source ramEnabled "Decode the low nibble independently of the banking mode" : flag {
  gate = register RAMG
  return equal(gate, u8($0A))
}
source ramOffset "Form the physical RAM address even for a probe behind the gate" (address: 16, mask: 16): 16 {
  secondary = register BANK2
  advanced = latch MODE
  bank = select(advanced, secondary, u8(0))
  base = shiftBits(extend(bank, 16), left, 13)
  return and(or(base, and(address, u16($1FFF))), mask)
}

interface Mbc1 {
  size 4
  initialize initialize
  reset initialize
  validate validState
  write 0 enableRam
  write 1 selectPrimary
  write 2 selectSecondary
  write 3 setMode
  view romOffset
  view ramEnabled
  view ramOffset
}
```

## Recognizing a board

The [cartridge socket](../../../machines/sm83/cartridge.ts) checks the
[header](https://gbdev.io/pandocs/The_Cartridge_Header.html) and file
length. It supplies the masks for the fitted chips. Header type `$01`
has ROM, `$02` adds volatile RAM and `$03` adds a battery. For older
homebrew using RAM size code `$01` we model 2 KiB repeated four times.
The cartridge type alone cannot distinguish MBC1M. We infer that wiring
from a second header at the next 256 KiB boundary in a 1 MiB image.

The [MBC1 description in Pan Docs](https://gbdev.io/pandocs/MBC1.html)
and the [Mooneye test suite](https://github.com/Gekkio/mooneye-test-suite/tree/main/emulator-only/mbc1)
are the references for these rules. The board models a closed gate
as an undriven bus, with `$FF` supplied by the handheld. It omits
electrical decay, battery failure and nonstandard board wiring.
