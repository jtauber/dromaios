# MBC5 · A ninth ROM bank bit

The [Game Boy](../../../machines/sm83/game-boy.md) has eight data
lines. How can one instruction select any of 512 banks? It usually
doesn't. Nintendo's MBC5 splits the bank number across two registers.
A game can spend most of its time in the first 4 MiB, switching banks
with a single byte, and only touch the ninth bit to cross that boundary.

MBC5 arrived in the Game Boy Color era. A cartridge can use the new
controller and still run on the original monochrome machine. The
[header](https://gbdev.io/pandocs/The_Cartridge_Header.html) describes
the controller and the colour requirement separately.

## Writing the controller

Reads below `$8000` still fetch ROM. On writes the chip watches address
lines A14–A12. A12 matters only in `$2000–$3FFF`.
Where [MBC3](mbc3.md) has one register, MBC5 uses A12 to select
which end of the bank number to replace.

| CPU writes | Register | Data lines |
| --- | --- | --- |
| `$0000–$1FFF` | RAMG | D3–D0, `$A` enables RAM |
| `$2000–$2FFF` | ROMB0 | D7–D0, bank bits 7–0 |
| `$3000–$3FFF` | ROMB1 | D0, bank bit 8 |
| `$4000–$5FFF` | RAMB | D3–D0, RAM bank or rumble and RAM bank |
| `$6000–$7FFF` | — | No effect |

```device
device "mbc5"

state {
  register RAMG: 8
  register ROMB0: 8
  register ROMB1: 8
  register RAMB: 8
}
action initialize "Protect RAM and start with ROM banks zero and one" {
  RAMG <- u8(0)
  ROMB0 <- u8(1)
  ROMB1 <- u8(0)
  RAMB <- u8(0)
}
source validState "Only connected data bits survive" : flag {
  gate = register RAMG
  high = register ROMB1
  ram = register RAMB
  nibbles: flag = and(lessThan(gate, u8(16), unsigned), lessThan(ram, u8(16), unsigned))
  return and(nibbles, lessThan(high, u8(2), unsigned))
}
source enableRam "Latch the RAM protection nibble" (byte: 8): flag {
  RAMG <- and(byte, u8(15))
  return 1
}
source selectLow "Replace only the low eight ROM bank bits" (byte: 8): flag {
  ROMB0 <- byte
  return 1
}
source selectHigh "Replace only the ninth ROM bank bit" (byte: 8): flag {
  ROMB1 <- and(byte, u8(1))
  return 1
}
source selectRam "Latch the four RAM bank outputs" (byte: 8): flag {
  RAMB <- and(byte, u8(15))
  return 1
}
source ignore "No register here" (byte: 8): flag {
  return 1
}
```

## Two views of bank zero

Write `$00` to `$2000` after power-on. Now `$0000` and `$4000`
fetch the **same byte**. MBC5 accepts bank zero in the upper window.
Write `$01` to `$3000` and the next fetch at `$4000` comes from
bank `100`, file offset `$400000` on an 8 MiB board. The lower
window stays put throughout. A smaller ROM leaves some of the high
address lines unconnected, so the socket supplies a mask.

```device
source romOffset "Combine the nine bank bits above the fourteen address bits" (address: 16, mask: 16): 32 {
  high = register ROMB1
  low = register ROMB0
  bank = select(bit(address, 14), and(concat(high, low), mask), u16(0))
  base = shiftBits(extend(bank, 32), left, 14)
  return or(base, extend(and(address, u16($3FFF)), 32))
}
```

## Save RAM and the motor

Types `$19–$1B` provide the controller alone, with RAM, or with
battery-backed RAM respectively. Sixteen 8 KiB banks give a maximum
of 128 KiB. Types `$1C–$1E` follow the same sequence but connect
RAMB bit 3 to a motor driver. Only three bank bits reach RAM, so
the [socket](../../../machines/sm83/cartridge.ts) limits those
boards to 64 KiB. The laboratory shows the motor control line.
It doesn't simulate vibration.

RAMG guards the chip independently of the selected address. A
checkpoint preserves both registers and memory. A battery save
keeps just the RAM bytes in physical order.

```device
source ramEnabled "Decode the low nibble of the protection register" : flag {
  gate = register RAMG
  return equal(gate, u8($0A))
}
source ramOffset "Drive the connected lines above the 8 KiB window" (address: 16, mask: 32): 32 {
  bank = register RAMB
  base = shiftBits(extend(bank, 32), left, 13)
  return and(or(base, extend(and(address, u16($1FFF)), 32)), mask)
}
source motor "Output to the motor on rumble boards" : flag {
  bank = register RAMB
  return bit(bank, 3)
}

interface Mbc5 {
  size 8
  initialize initialize
  reset initialize
  validate validState
  write 0 enableRam
  write 1 enableRam
  write 2 selectLow
  write 3 selectHigh
  write 4 selectRam
  write 5 selectRam
  write 6 ignore
  write 7 ignore
  view romOffset
  view ramEnabled
  view ramOffset
  view motor
}
```

See [Pan Docs on MBC5](https://gbdev.io/pandocs/MBC5.html) for the
register wiring and rumble control. The [acceptance checks](../../../../docs/machines/game-boy.md#10-follow-the-ninth-mbc5-bank-bit)
follow a switch into bank `100` and compare two games across power cycles.
