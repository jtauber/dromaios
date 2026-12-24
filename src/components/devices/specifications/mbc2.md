# MBC2 · Four bits at a time

Why would a [Game Boy](../../../machines/sm83/game-boy.md) cartridge
with a saved game report **zero RAM** in its header? On an early
Nintendo MBC2 board the memory is part of the controller. There is
no separate RAM chip to describe. The silicon holds 512 four-bit
values, enough for a score table or a compact record of progress.
A battery can keep them alive while the Game Boy is off.

## A single address wire chooses the register

On [MBC1](mbc1.md) the CPU writes to `$2000` to change ROM banks.
Try that on MBC2 and you change the RAM gate instead. Below `$4000`
the controller looks at **A8**, the low bit of the high address
byte. Moving up one page to `$2100` changes the destination of the
write. Reads still fetch ROM.

| CPU writes | A14 | A8 | D3–D0 |
| --- | --- | --- | --- |
| `$0000`, `$0200`, …, `$3E00` and the rest of each page | 0 | 0 | RAMG, `$A` enables access |
| `$0100`, `$0300`, …, `$3F00` and the rest of each page | 0 | 1 | ROMB, upper ROM bank |
| `$4000–$7FFF` | 1 | Either | Ignored |

The [socket](../../../machines/sm83/cartridge.ts) passes the high
address byte as the local port. Bits 6 and 0 of that byte are A14
and A8. The gate starts closed and the upper window starts at bank
one. Resetting the controls leaves the memory cells alone.

```device
device "mbc2"

state {
  register RAMG: 4
  register ROMB: 4
  array CELLS: 4[512]
}
action initialize "Close the gate and select ROM bank one" {
  RAMG <- u4(0)
  ROMB <- u4(1)
}
source validState "Bank zero is translated to one on selection" : flag {
  bank = register ROMB
  return not(zero(bank))
}
source control "Decode A14 and A8 on a ROM write" (page: 8, byte: 8): flag {
  when not(bit(page, 6)) {
    value = bits(byte, 3, 0)
    when bit(page, 0) {
      ROMB <- select(zero(value), u4(1), value)
    }
    when not(bit(page, 0)) {
      RAMG <- value
    }
  }
  return 1
}
```

## Sixteen possible ROM banks

Four bank bits reach up to 256 KiB of ROM. The first 16 KiB stays
at `$0000`. Selecting zero in the upper window gives bank one.
This happens **before** the ROM drops unconnected lines. On a
64 KiB cartridge bank four therefore selects bank zero.

```device
source romOffset "Drive the connected ROM bank lines above A13" (address: 16, mask: 8): 32 {
  selected = register ROMB
  bank = select(bit(address, 14), and(extend(selected, 8), mask), u8(0))
  base = shiftBits(extend(bank, 32), left, 14)
  return or(base, extend(and(address, u16($3FFF)), 32))
}
```

## Sixteen views of one memory

Only A8–A0 select a cell in the `$A000–$BFFF` window. Write `$53`
to `$A000` with the gate open and the chip keeps `3`. Read `$A200`
or `$BE00` and you reach the same cell. The upper data bits are
undefined in [Pan Docs](https://gbdev.io/pandocs/MBC2.html). We read
them as ones, giving `$F3`, as checked by
[Mooneye's RAM test](https://github.com/Gekkio/mooneye-test-suite/blob/31510e1/emulator-only/mbc2/ram.s).
Software should mask them off.

The CPU reaches these cells only through the gate. The laboratory can
inspect them with the gate closed, and a battery import can populate
them before the CPU runs. Both paths use the same nine address lines.

```device
source ramEnabled "Match the RAM protection nibble" : flag {
  gate = register RAMG
  return equal(gate, u4($A))
}
source ramOffset "Identify the cell in any of the sixteen mirrors" (address: 16): 16 {
  return and(address, u16($01FF))
}
source readRam "The low four bits come from the cell" (address: 16): 8 {
  cell = array CELLS[and(address, u16($01FF))]
  return concat(u4($F), cell)
}
action storeRam "Connect only D3–D0 to the cell" (address: 16, byte: 8) {
  CELLS[and(address, u16($01FF))] <- bits(byte, 3, 0)
}

interface Mbc2 {
  size 128
  initialize initialize
  reset initialize
  validate validState
  write * control
  view romOffset
  view ramEnabled
  view ramOffset
  view readRam
  input storeRam
}
```

## A checkpoint and a game save

[Header type](https://gbdev.io/pandocs/The_Cartridge_Header.html)
`$05` has volatile cells. Type `$06` adds the battery. Both use RAM
size code `$00`. A checkpoint keeps the two registers and all 512
cells. A `.sav` file uses one byte per cell in address order. Only
the low nibble matters on import. Exports set the high nibble to
zero. A fresh power-on restores the cells with the gate closed.
