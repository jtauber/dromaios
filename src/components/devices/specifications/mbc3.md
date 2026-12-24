# MBC3 · Independent ROM and RAM banks

A [Game Boy](../../../machines/sm83/game-boy.md) cartridge may need
to fetch code from a large ROM while keeping the same saved party
in view. Nintendo's MBC3 gives each chip a separate bank register.
The lower 16 KiB of ROM always stays connected. A routine there can
switch the upper window, call code in it and restore the old mapping.

The [MBC1](mbc1.md) shares two lines between ROM and RAM. On MBC3,
writing `$20` to `$2000` selects ROM bank `20` directly, and a store
to `$4000` changes only the RAM window. A 2 MiB ROM and 32 KiB RAM
can coexist. The original *Pokémon Red* cartridge in the
[acceptance run](../../../../docs/machines/game-boy.md#8-save-a-party-in-pallet-town)
uses half that ROM capacity and all four RAM banks.

## What the board decodes

The CPU sees ROM on reads below `$8000`. On writes the controller
decodes A14 and A13. All addresses in a row select the same function.

| CPU writes | Field | Connected data lines in this model |
| --- | --- | --- |
| `$0000–$1FFF` | RAMG | D3–D0, `$A` opens the RAM and timer gate |
| `$2000–$3FFF` | ROMB | D6–D0 select the upper ROM bank |
| `$4000–$5FFF` | RAMB | D1–D0 select RAM on clockless boards, D3–D0 select RAM or a timer register on timer boards |
| `$6000–$7FFF` | Clock latch | Timer boards capture the time on `00` followed by `01` |

The [cartridge socket](../../../machines/sm83/cartridge.ts) routes the
last two rows according to the board. On a clockless cartridge `selectRam`
keeps just the two bank lines and `ignoreLatch` accepts the unused write.
A cartridge with a timer uses `selectWindow` instead, and routes the
last row directly to the [clock](mbc3-rtc.md).

```device
device "mbc3"

state {
  register RAMG: 8
  register ROMB: 8
  register RAMB: 8
}
action initialize "Start with RAM protected and ROM bank one selected" {
  RAMG <- u8(0)
  ROMB <- u8(1)
  RAMB <- u8(0)
}
source validState "Only connected bank and gate bits survive a write" : flag {
  gate = register RAMG
  rom = register ROMB
  ram = register RAMB
  banks: flag = and(lessThan(rom, u8(128), unsigned), lessThan(ram, u8(16), unsigned))
  return and(lessThan(gate, u8(16), unsigned), banks)
}
source enableRam "Latch the four RAM protection bits" (byte: 8): flag {
  RAMG <- and(byte, u8(15))
  return 1
}
source selectRom "Latch all seven ROM bank bits together" (byte: 8): flag {
  ROMB <- and(byte, u8(127))
  return 1
}
source selectRam "Only two RAM bank lines reach the chip" (byte: 8): flag {
  RAMB <- and(byte, u8(3))
  return 1
}
action selectWindow "Timer boards decode four selector bits" (byte: 8) {
  RAMB <- and(byte, u8(15))
}
source window "The selected RAM bank or clock register" : 8 {
  selected = register RAMB
  return selected
}
source ignoreLatch "No real-time clock is fitted" (byte: 8): flag {
  return 1
}
```

## From a CPU address to a byte

ROMB zero selects one. This substitution happens before the ROM
ignores any unconnected high address lines. On a 1 MiB cartridge
`$40` can therefore expose bank zero in the upper window. Writing
`$00` there selects one. Neither changes the lower window.

The RAM chip receives A12–A0 from the console and up to two more
lines from RAMB. Its gate controls CPU access independently of
the address. A physical probe can still see the selected bytes
while the gate is closed.

```device
source romOffset "Keep bank zero fixed and switch the upper 16 KiB" (address: 16, mask: 8): 32 {
  selected = register ROMB
  translated = select(zero(selected), u8(1), selected)
  bank = select(bit(address, 14), and(translated, mask), u8(0))
  base = shiftBits(extend(bank, 32), left, 14)
  return or(base, extend(and(address, u16($3FFF)), 32))
}
source ramEnabled "Decode the low nibble of the protection register" : flag {
  gate = register RAMG
  return equal(gate, u8($0A))
}
source ramOffset "Select an 8 KiB page independently of ROMB" (address: 16, mask: 16): 16 {
  bank = register RAMB
  base = shiftBits(extend(bank, 16), left, 13)
  return and(or(base, and(address, u16($1FFF))), mask)
}

interface Mbc3 {
  size 4
  initialize initialize
  reset initialize
  validate validState
  write 0 enableRam
  write 1 selectRom
  write 2 selectRam
  write 3 ignoreLatch
  input selectWindow
  view window
  view romOffset
  view ramEnabled
  view ramOffset
}
```

## Which MBC3?

The [header](https://gbdev.io/pandocs/The_Cartridge_Header.html)
identifies a controller alone (`$11`), a controller with RAM (`$12`)
or a board that also powers RAM from a battery (`$13`). On power-up
the registers reset even when the RAM survives. A checkpoint keeps both.

Type `$0F` powers a timer without a RAM chip. Type `$10` powers both.
On these boards the low nibble selects `00–03` for RAM or `08–0C`
for the five clock registers. The other selections leave the window
unmapped. With a time register selected, every address in `$A000–$BFFF`
reaches that one register. The gate controls access to the register,
while the oscillator runs independently.

The larger MBC30 remains outside this model. For clockless boards
we follow [SameBoy’s memory decoder](https://github.com/LIJI32/SameBoy/blob/master/Core/memory.c)
in ignoring the upper RAM selector bits. See also the
[MBC3 chapter in Pan Docs](https://gbdev.io/pandocs/MBC3.html).
