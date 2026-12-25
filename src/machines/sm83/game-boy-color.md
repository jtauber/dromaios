# Nintendo Game Boy Color

How can a processor with a 16-bit address bus see 32 KiB of work RAM
when there are only 8 KiB of addresses for it? And how can that
processor run twice as fast without making the display refresh twice as quickly?

Nintendo's 1998 Game Boy Color (CGB) kept the [SM83](../../components/cpus/specifications/sm83.md)
and the cartridge connector of the [Game Boy](game-boy.md). Two bank
selectors change which parts of memory the processor sees. A third
register lets a game change how much work fits between scanlines.
The LCD can read from both video banks at once, and a second DMA
controller can replace a tile between one line and the next.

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
    pixels = ram B400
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
  register BGPI: 8
  register OBPI: 8
  array PALETTE: 8[128]
  latch OPRI
  register FROM: 16
  register TO: 16
  register BLOCKS: 8
  latch ACTIVE
  latch HORIZONTAL
  latch SERVED
}

action initialize "Start at normal speed with the first bank in each window" {
  LOCKED <- 0
  VIDEO <- 0
  WORK <- u8(0)
  ARMED <- 0
  DOUBLE <- 0
  WAIT <- u16(0)
  BGPI <- u8(0)
  OBPI <- u8(0)
  PALETTE[] <- u8($FF)
  OPRI <- 0
  FROM <- u16(0)
  TO <- u16(0)
  BLOCKS <- u8(0)
  ACTIVE <- 0
  HORIZONTAL <- 0
  SERVED <- 0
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

## From two bits to 32,768 colours

The [two bitplanes](game-boy.md#from-tile-numbers-to-shades) still give
us a number from 0 to 3. But now each tile and each object chooses
one of eight [palettes][palettes]. Background and window share one
set of eight. Objects have another. That makes 64 entries, each a
little-endian pair of bytes with five bits each for red, green and
blue. Red is in the low bits. The top bit is stored but never lit.

Try writing `$82` to `$FF68`, then `$1F` and `$00` to `$FF69`.
You just made colour 1 of background palette 0 bright red. The
index now reads `$C4`. Bit 6 reads high and bit 7 advances the
six-bit address after **writes**. Reading data leaves the index alone.
`$FF6A` and `$FF6B` do the same for objects. We place those 64 bytes
immediately after the background colours in the model.

```device
source readBackgroundIndex "BCPS, including auto-increment" : 8 {
  index = register BGPI
  locked = latch LOCKED
  return select(locked, u8($FF), or(index, u8($40)))
}
source readObjectIndex "OCPS, including auto-increment" : 8 {
  index = register OBPI
  locked = latch LOCKED
  return select(locked, u8($FF), or(index, u8($40)))
}
source indexBackground "Select a background or window byte" (value: 8): flag {
  locked = latch LOCKED
  when not(locked) {
    BGPI <- and(value, u8($BF))
  }
  return 1
}
source indexObject "Select an object byte" (value: 8): flag {
  locked = latch LOCKED
  when not(locked) {
    OBPI <- and(value, u8($BF))
  }
  return 1
}
source readBackgroundData "BCPD" : 8 {
  index = register BGPI
  value = array PALETTE[and(index, u8(63))]
  locked = latch LOCKED
  return select(locked, u8($FF), value)
}
source readObjectData "OCPD" : 8 {
  index = register OBPI
  value = array PALETTE[and(or(index, u8(64)), u8(127))]
  locked = latch LOCKED
  return select(locked, u8($FF), value)
}
source advanceBackground "Advance BCPS even if the LCD owns the data port" (value: 8): flag {
  index = register BGPI
  when bit(index, 7) {
    BGPI <- and(add(index, u8(1)), u8($BF))
  }
  return 1
}
source advanceObject "Advance OCPS even if the LCD owns the data port" (value: 8): flag {
  index = register OBPI
  when bit(index, 7) {
    OBPI <- and(add(index, u8(1)), u8($BF))
  }
  return 1
}
source writeBackgroundData "Write a background byte before advancing" (value: 8): flag {
  index = register BGPI
  locked = latch LOCKED
  when not(locked) {
    PALETTE[and(index, u8(63))] <- value
  }
  written = source advanceBackground(value)
  return written
}
source writeObjectData "Write an object byte before advancing" (value: 8): flag {
  index = register OBPI
  locked = latch LOCKED
  when not(locked) {
    PALETTE[and(or(index, u8(64)), u8(127))] <- value
  }
  written = source advanceObject(value)
  return written
}
```

### Which dot reaches the glass?

Follow one [map entry][maps] across the two banks. The tile number
in bank 0 still uses the signed or unsigned addressing chosen by LCDC.
The byte at the same offset in bank 1 tells us how to draw it.

| Bit | 7 | 6 | 5 | 4 | 3 | 2–0 |
| --- | --- | --- | --- | --- | --- | --- |
| Background or window | In front | Flip Y | Flip X | Unused | Pattern bank | Palette |
| Object | Behind | Flip Y | Flip X | Unused | Pattern bank | Palette |

Flipping a tile vertically reverses the low three row bits. For a tall
object the [shared sprite circuit](game-boy.md#following-the-beam)
reverses all sixteen rows together. The same horizontal flip applies
to either layer. Neither pattern bank depends on VBK.

```device
source pattern "Bit three selects a physical bank for either layer" (row: 16, attributes: 8): 16 {
  return or(row, select(bit(attributes, 3), u16($2000), u16(0)))
}
source tileY "Reverse the eight rows inside this tile" (y: 8, attributes: 8): 8 {
  return select(bit(attributes, 6), xor(y, u8(7)), y)
}
source readPriority "Read object priority mode" : 8 {
  position = latch OPRI
  locked = latch LOCKED
  return select(or(locked, position), u8($FF), u8($FE))
}
source setPriority "Retain the written bit after boot" (value: 8): flag {
  locked = latch LOCKED
  when not(locked) {
    OPRI <- bit(value, 0)
  }
  return 1
}
```

Take the first opaque object dot in OAM order. Compatibility mode
keeps the original left-to-right order. We model [OPRI][registers]
as readable and writable in enhanced mode, with no change to the
ordering once the boot ROM has handed over. Then compare
that one dot with the background or window. If either priority bit
favours the background, it wins **unless** its colour number is zero
or [LCDC bit 0][lcdc] is clear. Clearing that master priority bit
leaves the scenery visible wherever no object covers it.

```device
source objectWins "Compare the winning object with this tile" (master: flag, background: 8, tile: 8, sprite: 8, object: 8): flag {
  priority: flag = or(bit(tile, 7), bit(object, 7))
  behind: flag = and(master, and(priority, not(zero(background))))
  return and(not(zero(sprite)), not(behind))
}
source paletteColour "Each of the sixteen palettes occupies eight bytes" (palette: 8, colour: 8): 16 {
  base = shiftBits(and(palette, u8(15)), left, 3)
  address = or(base, add(colour, colour))
  low = array PALETTE[and(address, u8(126))]
  high = array PALETTE[and(or(address, u8(1)), u8(127))]
  return concat(and(high, u8($7F)), low)
}
source pixel "Resolve priority before looking up the 15-bit colour" (master: flag, background: 8, tile: 8, sprite: 8, object: 8): 16 {
  visible = source objectWins(master, background, tile, sprite, object)
  attributes = select(visible, object, tile)
  colour = select(visible, sprite, background)
  palette = or(select(visible, u8(8), u8(0)), and(attributes, u8(7)))
  rgb = source paletteColour(palette, colour)
  return rgb
}
```

### Follow one yellow dot

Look at `(56, 40)` in [cgb-acid2][acid], counting from the upper left.
On the third frame the background has scrolled up 32 lines. The dot
comes from `(56, 72)` on the map, the first column and first row of
the tile at column 7, row 9.

1. The map address is `$9800 + 9 × 32 + 7 = $9927`. Bank 0 holds
   tile `$03`. Bank 1 holds `$0B`, selecting pattern bank 1 and
   background palette 3.
2. Read `$8030–$8031` in bank 1. The bytes are `$FF $03`. Take the
   leftmost bit of each, low plane first. They give 1 and 0, so
   the background colour number is 1.
3. There is also an opaque object dot here, colour 3. Its attribute
   byte `$82` places it behind the background. Master priority is
   enabled and the background colour number is nonzero.
4. Background palette bytes `3 × 8 + 1 × 2 = 26` and `27` give
   `$03FF`. Red and green are both 31, blue is zero. The dot is yellow.

The [scanline renderer](display.ts) saves the **resolved colour**.
Changing palette 3 in horizontal blank can affect the next line.
It cannot recolour the dot we just traced.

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

## Moving a tile without a copy loop

The [video DMA controller][vdma] moves sixteen bytes at a time,
exactly one tile. Write the source address to `$FF51–52`, high byte
first, and the destination to `$FF53–54`. Both addresses round down
to a block boundary. These four ports are write-only. Only thirteen
destination lines reach the video bank selected by VBK. The source
can be cartridge ROM, cartridge RAM or work RAM. The bank selectors
apply at the time of the transfer.

```device
source sourceHigh "HDMA1" (value: 8): flag {
  address = register FROM
  FROM <- concat(value, lowByte(address))
  return 1
}
source sourceLow "HDMA2" (value: 8): flag {
  address = register FROM
  FROM <- concat(highByte(address), and(value, u8($F0)))
  return 1
}
source destinationHigh "HDMA3" (value: 8): flag {
  address = register TO
  TO <- concat(value, lowByte(address))
  return 1
}
source destinationLow "HDMA4" (value: 8): flag {
  address = register TO
  TO <- concat(highByte(address), and(value, u8($F0)))
  return 1
}
```

Now write the number of blocks **minus one** to `$FF55`. With bit 7
clear, general DMA holds the processor until the whole copy finishes.
With bit 7 set, HBlank DMA borrows the processor for just one block
after each visible line. No new blocks start during vertical blank.
Read `$FF55` to see how much remains. For instance, start two blocks
with `$81`. After one block the status reads `$00`. Write zero now
to cancel the second block and it reads `$80`. Let it finish instead
and it reads `$FF`. A cancellation writes the seven length bits too.
Try cancelling with three blocks left. The status changes from
`$02` to `$80` on a write of zero, as measured by [SameSuite][suite].

```device
source startVideoDma "HDMA5 starts a copy or cancels pending HBlanks" (value: 8): flag {
  active = latch ACTIVE
  horizontal = latch HORIZONTAL
  cancel: flag = and(and(active, horizontal), not(bit(value, 7)))
  BLOCKS <- add(and(value, u8(127)), u8(1))
  HORIZONTAL <- bit(value, 7)
  ACTIVE <- not(cancel)
  SERVED <- 0
  return 1
}
source videoStatus "Bit seven is low while a transfer is active" : 8 {
  blocks = register BLOCKS
  active = latch ACTIVE
  length = subtract(blocks, u8(1))
  return or(length, select(active, u8(0), u8($80)))
}
source videoActive "Either transferring or waiting for horizontal blank" : flag {
  active = latch ACTIVE
  return active
}
action horizontalBlank "A newly drawn line allows another block" {
  SERVED <- 0
}
source videoCycle "Finish a started block even if the display changes mode" (mode: 8, halted: flag): flag {
  active = latch ACTIVE
  horizontal = latch HORIZONTAL
  served = latch SERVED
  address = register FROM
  partial: flag = not(zero(and(address, u16(15))))
  ready: flag = and(zero(mode), not(or(served, halted)))
  return and(active, or(not(horizontal), or(partial, ready)))
}
source videoSource "Next byte on the main bus" : 16 {
  address = register FROM
  return address
}
source videoDestination "Next byte in physical video RAM" : 16 {
  address = register TO
  high = latch VIDEO
  bank = select(high, u16($2000), u16(0))
  return or(bank, and(address, u16($1FFF)))
}
action advanceVideo "Count bytes within a block and blocks within a transfer" {
  from = register FROM
  to = register TO
  following = add(to, u16(1))
  FROM <- add(from, u16(1))
  TO <- following
  when zero(and(following, u16(15))) {
    blocks = register BLOCKS
    left = subtract(blocks, u8(1))
    BLOCKS <- left
    SERVED <- 1
    ACTIVE <- not(or(zero(left), zero(following)))
  }
}
```

Starting in mode 0 can transfer the first block immediately. With
the LCD off there is no second horizontal blank until the raster
restarts. HALT also suspends HBlank transfers. Each byte costs two
LCD dots, so a block holds the CPU for eight normal machine cycles
or sixteen double-speed cycles. The timer, display and sound keep
running. A checkpoint keeps both address counters, including the
position within the tile. The next request can continue from the
advanced addresses without programming them again.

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
source validVideo "The counters agree on the byte within this block" : flag {
  from = register FROM
  to = register TO
  blocks = register BLOCKS
  active = latch ACTIVE
  fast = latch DOUBLE
  bg = register BGPI
  obj = register OBPI
  locked = latch LOCKED
  same: flag = zero(and(xor(from, to), u16(15)))
  aligned: flag = or(active, zero(and(from, u16(15))))
  paired: flag = or(fast, not(bit(from, 0)))
  counters: flag = and(same, and(aligned, paired))
  length: flag = and(lessThan(blocks, u8(129), unsigned), not(and(active, zero(blocks))))
  indices: flag = not(bit(or(bg, obj), 6))
  return and(counters, and(length, and(indices, not(and(locked, active)))))
}
source valid "Reject impossible bank, video and speed states" : flag {
  graphics = source validVideo()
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
  return and(graphics, and(compatible, and(pause, lessThan(bank, u8(8), unsigned))))
}

interface Cgb {
  size 256
  initialize initialize
  reset initialize
  validate valid
  input lockCompatibility
  view compatibility
  view highVideo
  view pattern
  view tileY
  view objectWins
  view paletteColour
  view pixel
  view videoActive
  view videoCycle
  view videoSource
  view videoDestination
  input horizontalBlank
  input advanceVideo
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
  write 81 sourceHigh
  write 82 sourceLow
  write 83 destinationHigh
  write 84 destinationLow
  read 85 videoStatus
  write 85 startVideoDma
  read 104 readBackgroundIndex
  write 104 indexBackground
  read 105 readBackgroundData
  write 105 writeBackgroundData
  read 106 readObjectIndex
  write 106 indexObject
  read 107 readObjectData
  write 107 writeObjectData
  read 108 readPriority
  write 108 setPriority
  read 112 readWork
  write 112 selectWork
  write 233 advanceBackground
  write 235 advanceObject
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

Now follow the first video transfer. After 48 VBlanks, the instruction
at `$4238` writes `$81` to `$FF55` during sprite search on line 6.
At the end of drawing, the CPU yields the bus for 32 dots. The block
at `$D000–$D00F` arrives at `$9600–$960F` in video bank 0. On line 7,
`$424A` writes zero to the same port before the next horizontal blank.
How many tiles did the game transfer? Just one. The counters point to
`$D010` and `$9610` and the status reads `$80`.

## Wiring the windows

Follow a write to `$F123`. The echo translates it to `$D123`, then
the bank selection determines which physical byte changes. The
echo ends at `$FDFF`. The sprite DMA controller uses the same bank
selection even when the CPU cannot access that RAM.

During pixel transfer the LCD owns the palette data ports. Reads
return `$FF`. A write can still clock the index. The internal offsets
`$E9` and `$EB` below route these strobes to the counters alone.
They have no separate addresses on the CPU bus.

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
    FF4D = window 4 {
        read = unmapped when chip.copying
        read = color offset 4D
        write = discard when chip.copying
        write = color offset 4D
    }
    FF51 = window 5 {
        read = unmapped when chip.copying
        read = unmapped when color.compatibility
        read = color offset 51
        write = discard when chip.copying
        write = discard when color.compatibility
        write = color offset 51
    }
    FF68 = window 1 {
        read = unmapped when chip.copying
        read = color offset 68
        write = discard when chip.copying
        write = color offset 68
    }
    FF69 = window 1 {
        read = unmapped when chip.videoBlocked
        read = color offset 69
        write = discard when chip.copying
        write = color offset E9 when chip.videoBlocked
        write = color offset 69
    }
    FF6A = window 1 {
        read = unmapped when chip.copying
        read = color offset 6A
        write = discard when chip.copying
        write = color offset 6A
    }
    FF6B = window 1 {
        read = unmapped when chip.videoBlocked
        read = color offset 6B
        write = discard when chip.copying
        write = color offset EB when chip.videoBlocked
        write = color offset 6B
    }
    FF6C = window 5 {
        read = unmapped when chip.copying
        read = color offset 6C
        write = discard when chip.copying
        write = color offset 6C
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

## Using the laboratory

The two consoles share one laboratory and one cartridge library.
Load a local `.gbc` or `.gb` file. The header selects the original
Game Boy for monochrome games and Color for enhanced games. Change
the console in **Cartridge** while paused to power on with the other
hardware. The laboratory remembers the choice for that cartridge.
Color-only games require Color. Link play uses two original Game Boys.

Try **Inspect pixel** on the paused screen. Click a dot, then use
the arrow keys to move one dot at a time. The LCD value is the colour
last drawn. The links describe the current hardware. If those bytes
have changed since the scan, a second value shows what they would
draw now. **Run until this pixel changes** watches the LCD itself.

- **Tile map** shows the map entry in bank 0 and its attributes in
  bank 1. Follow the tile number into **Tiles** to see the pattern
  before flipping, with the bank and palette already selected.
- **Sprites** lists the objects in OAM order. The prefix before a
  tile number identifies the bank. Choose the number to see its bytes.
- **Palettes** shows eight rows for the background and eight for
  objects. Select a swatch to read its byte offsets and RGB components.
- **Memory** can show either video bank independently. Select
  **VRAM · CPU** to return to the bank the game sees. The debugger
  and disassembly always follow the CPU.
- **LCD & joypad** shows the current speed, both bank selectors and
  the video DMA counters. Execution measures board clocks. At double
  speed two CPU clocks fit into one board clock.

The battery save belongs to the cartridge and player. A checkpoint
also remembers the console, the scanned dots and any unfinished DMA
block. Restore it with the same cartridge loaded. If the restored
battery is a preview, **Use this save** replaces the local save.
**Power on** discards the preview.

## Limits of this model

This model starts after boot. We initialise both palette
memories to white and use neutral greys for monochrome games. We
omit the boot animation, title-specific colourisation, special header
modes and the physical LCD's colour response.

We sample a whole line at the end of pixel transfer on the shared
four-dot LCD clock. We do not model mid-line changes dot by dot.
Video DMA takes the bus between instructions. General DMA writes
during pixel transfer are discarded. Unsupported source addresses
return `$FF`. We stop on overflow of the destination counter and
omit bus conflicts with sprite DMA. These are modelling choices
for cases outside the usual transfer windows.

The model shares the original console's sprite DMA bus exclusions
and ordinary STOP limitations. It does not simulate the visual
glitches during the clock transition, infrared or a linked pair of
Color consoles.

[header]: https://gbdev.io/pandocs/The_Cartridge_Header.html#0143--cgb-flag
[power]: https://gbdev.io/pandocs/Power_Up_Sequence.html
[registers]: https://gbdev.io/pandocs/CGB_Registers.html
[work]: https://gbdev.io/pandocs/Memory_Map.html
[timer]: https://gbdev.io/pandocs/Timer_and_Divider_Registers.html
[serial]: https://gbdev.io/pandocs/Serial_Data_Transfer_(Link_Cable).html
[palettes]: https://gbdev.io/pandocs/Palettes.html
[maps]: https://gbdev.io/pandocs/Tile_Maps.html
[lcdc]: https://gbdev.io/pandocs/LCDC.html
[vdma]: https://gbdev.io/pandocs/VDMA.html
[suite]: https://github.com/LIJI32/SameSuite/tree/master/dma
[acid]: https://github.com/mattcurrie/cgb-acid2
