# BBC Micro video timing and bitmap output

The [Model B](../../../machines/6502/bbc-micro.md) has two different uses
for the 6845. Its addresses tell the display which bytes to fetch. Its
vertical sync output tells the operating system when to count a field.
The second job starts **before** the OS has set up the first one.

## The 6845 and Video ULA

The 6845 takes an index at $FE00 and data at $FE01. Its address registers
can be read back. The Video ULA selects the character clock with bit 4
and the SAA5050 teletext path with bit 1. Its palette latch stores the
bitmap-mode colours, which do not affect teletext.

```device
device "bbc-video"

state {
  register INDEX: 8
  array CRTC: 8[16]
  register ULA: 8
  array PALETTE: 8[16]
  register H: 8
  register V: 8
  register RASTER: 8
  register EXTRA: 8
  register SYNC: 8
  register FIELD: 8
  register FLASH: 8
  latch STARTED
}

action reset "Unprogrammed counters, full rate" {
  INDEX <- u8(0)
  CRTC[] <- u8(0)
  ULA <- u8($10)
  PALETTE[] <- u8(0)
  H <- u8(0)
  V <- u8(0)
  RASTER <- u8(0)
  EXTRA <- u8(0)
  SYNC <- u8(0)
  FIELD <- u8(0)
  FLASH <- u8(0)
  STARTED <- 0
}

source valid "Counter widths" : flag {
  index = register INDEX
  row = register V
  line = register RASTER
  extra = register EXTRA
  sync = register SYNC
  return and(and(lessThan(or(index, line), u8(32), unsigned), not(bit(row, 7))), and(lessThan(extra, u8(33), unsigned), lessThan(sync, u8(17), unsigned)))
}

source readPort "Address registers only" (address: 8): 8 {
  index = register INDEX
  byte = array CRTC[and(index, u8(15))]
  readable: flag = equal(and(index, u8($1C)), u8(12))
  data = select(and(equal(address, u8(1)), readable), byte, u8(0))
  return select(bit(address, 1), u8($FF), data)
}

source writePort "Select, program or change video mode" (address: 8, byte: 8): flag {
  when zero(address) {
    INDEX <- and(byte, u8(31))
  }
  index = register INDEX
  when and(equal(address, u8(1)), not(bit(index, 4))) {
    vertical: flag = equal(and(index, u8(12)), u8(4))
    raster: flag = or(equal(index, u8(5)), or(equal(index, u8(9)), equal(index, u8(11))))
    high: flag = equal(and(index, u8(13)), u8(12))
    mask = select(high, u8($3F), select(equal(index, u8(8)), u8($F3), u8($FF)))
    limit = select(raster, u8($1F), select(or(vertical, equal(index, u8(10))), u8($7F), mask))
    CRTC[and(index, u8(15))] <- and(byte, limit)
  }
  when equal(address, u8(2)) {
    ULA <- byte
  }
  when equal(address, u8(3)) {
    PALETTE[and(shiftBits(byte, right, 4), u8(15))] <- and(byte, u8(15))
  }
  return 1
}
```

## From characters to fields

R0 counts through the last character of a line. R9 counts through the
last raster of a row. Interlaced video advances by two rasters at once.
At the end of row R4 the vertical adjust register R5 adds individual
lines. An interlaced pair has one more line in its second field.

In MODE 7, 64 characters × 2 clocks × (31 rows × 10 lines + 2)
gives 39,936 clocks. The extra line adds 128 clocks on alternate fields.
Displacing one sync pulse by half a line spaces them 40,000 clocks apart.
The pulse starts at row R7 and lasts the number of lines in R3's upper
nibble (zero encodes sixteen). The OS counts its falling edge on CA1.

```device
action startField "Reload the vertical counters" {
  field = register FIELD
  started = latch STARTED
  FIELD <- select(started, add(field, u8(1)), field)
  STARTED <- 1
  V <- u8(0)
  RASTER <- u8(0)
}

action endLine "Advance raster, row or vertical adjust" {
  extra = register EXTRA
  when not(zero(extra)) {
    EXTRA <- subtract(extra, u8(1))
    when equal(extra, u8(1)) {
      perform startField()
    }
  }
  when zero(extra) {
    mode = array CRTC[u8(8)]
    last = array CRTC[u8(9)]
    line = register RASTER
    interlace: flag = equal(and(mode, u8(3)), u8(3))
    next = select(interlace, and(add(line, u8(2)), u8(30)), and(add(line, u8(1)), u8(31)))
    RASTER <- next
    when equal(line, last) {
      row = register V
      RASTER <- u8(0)
      V <- and(add(row, u8(1)), u8(127))
      total = array CRTC[u8(4)]
      width = array CRTC[u8(0)]
      when and(not(zero(width)), equal(row, total)) {
        adjust = array CRTC[u8(5)]
        field = register FIELD
        started = latch STARTED
        dummy: flag = and(started, and(bit(mode, 0), not(bit(field, 0))))
        count = add(adjust, select(dummy, u8(1), u8(0)))
        EXTRA <- count
        when zero(count) {
          perform startField()
        }
      }
    }
  }
}

action tick "One board clock, with phase from the shared clock" (odd: flag) {
  control = register ULA
  when or(odd, bit(control, 4)) {
    last = array CRTC[u8(0)]
    column = register H
    mode = array CRTC[u8(8)]
    field = register FIELD
    half: flag = and(bit(mode, 0), not(bit(field, 0)))
    midpoint = add(shiftBits(last, right, 1), and(last, u8(1)))
    when equal(column, select(half, midpoint, u8(0))) {
      remaining = register SYNC
      row = register V
      target = array CRTC[u8(7)]
      line = register RASTER
      extra = register EXTRA
      when not(zero(remaining)) {
        SYNC <- subtract(remaining, u8(1))
        when equal(remaining, u8(1)) {
          flash = register FLASH
          FLASH <- and(add(flash, u8(1)), u8(63))
        }
      }
      when and(and(equal(row, target), zero(or(line, extra))), zero(remaining)) {
        widths = array CRTC[u8(3)]
        width = shiftBits(widths, right, 4)
        SYNC <- select(zero(width), u8(16), width)
      }
    }
    H <- add(column, u8(1))
    when equal(column, last) {
      H <- u8(0)
      perform endLine()
    }
  }
}

source verticalSync "CA1 level" : flag {
  remaining = register SYNC
  return not(zero(remaining))
}
```

## What address does the display put on the bus?

The OS programs $2800 into R12:R13. MA13 selects character addressing,
MA11 selects the top 1 KiB of the 32 KiB bank, and only the bottom ten
bits advance through the screen. Thus a scroll can wrap in the middle of
a row. R14:R15 identify the cursor in **CRTC** coordinates, before this
translation. The same address generator supplies data on an empty ROM
socket read. At reset, before MODE 7, all the counters address RAM byte 0.

```device
source character "Address of a displayed cell" (column: 8, row: 8): 16 {
  high = array CRTC[u8(12)]
  low = array CRTC[u8(13)]
  width = array CRTC[u8(1)]
  offset = add(multiply(row, width), extend(column, 16))
  return and(add(concat(high, low), offset), u16($3FFF))
}

source teletext "Physical character byte in the Model B" (address: 16): 16 {
  base = select(bit(address, 11), u16($7C00), u16($3C00))
  return or(base, and(address, u16($03FF)))
}

```

## Bitmap addressing and hardware scrolling

In a bitmap the 6845 supplies one address for each group of eight bytes
stacked vertically. MA0–MA11 select the group and RA0–RA2 the byte.
The next byte along a scanline is **eight** addresses away. With 32
columns starting at MA $0C00, the first row starts at $6000, the
second scanline at $6001 and the next character row at $6100.

On crossing $8000 the screen must wrap to the start of **screen**
memory. MA12 signals that carry. The system VIA sets IC32 outputs 4
and 5 to select the amount to subtract. In order 00, 01, 10, 11 these
are 16, 8, 20 and 10 KiB. Only the high four RAM address bits change.

```device
source bitmapAddress "Wire the CRTC and screen size latch to RAM" (ma: 16, raster: 8, size: 8): 16 {
  small = select(bit(size, 0), u16($2000), u16($4000))
  large = select(bit(size, 0), u16($2800), u16($5000))
  span = select(bit(size, 1), large, small)
  group = shiftBits(ma, left, 3)
  wrapped = select(bit(ma, 12), subtract(group, span), group)
  return or(and(wrapped, u16($7FF8)), extend(and(raster, u8(7)), 16))
}

source fetchAddress "RAM address on the video half-cycle" (size: 8): 16 {
  column = register H
  row = register V
  raster = register RASTER
  address = source character(column, row)
  text = source teletext(address)
  bitmap = source bitmapAddress(address, raster, size)
  return select(bit(address, 13), text, bitmap)
}

source cursor "Enable the cursor for this field" : flag {
  start = array CRTC[u8(10)]
  field = register FIELD
  mask = select(bit(start, 5), u8(16), u8(8))
  flashing: flag = and(bit(start, 6), not(zero(and(field, mask))))
  return or(zero(and(start, u8($60))), flashing)
}

```

## Shifting a byte through the Video ULA

The 2 MHz board clock spans eight positions at the 16 MHz dot rate.
A 2 MHz character lasts eight dots. A 1 MHz character lasts sixteen,
with a new fetch on odd CPU clocks only. The CRTC still advances in
blanking. The visible rectangle ends at R1 columns and R6 rows.

```device
source bitmapFetch "Width of a visible bitmap fetch, or zero" (odd: flag): 8 {
  control = register ULA
  column = register H
  row = register V
  extra = register EXTRA
  columns = array CRTC[u8(1)]
  rows = array CRTC[u8(6)]
  fast: flag = bit(control, 4)
  visible: flag = and(lessThan(column, columns, unsigned), lessThan(row, rows, unsigned))
  fetch: flag = and(or(odd, fast), and(not(bit(control, 1)), zero(extra)))
  return select(and(fetch, visible), select(fast, u8(8), u8(16)), u8(0))
}

source bitmapColumn "Horizontal character counter" : 8 {
  column = register H
  return column
}

source bitmapLine "Raster from the top of the active picture" : 16 {
  last = array CRTC[u8(9)]
  row = register V
  line = register RASTER
  return add(multiply(row, add(last, u8(1))), extend(line, 16))
}

source bitmapBlank "The two gap lines in MODE 3 and MODE 6" : flag {
  line = register RASTER
  mode = array CRTC[u8(8)]
  return or(bit(line, 3), equal(and(mode, u8($30)), u8($30)))
}
```

Bits 3–2 of the control register select how many times to repeat a
pixel. The four taps at bits 7, 5, 3 and 1 select a logical colour.
Each shift feeds a one into the low end. In the 256-pixel space view
the ULA shifts eight times per byte, repeating each pixel twice. In the
dashboard it shifts four times and repeats each pixel four times. The
palette determines which taps actually matter.

The palette register takes the logical index in the high nibble.
The three physical colour wires are active low. An entry with bit 3 set
alternates between complementary colours as software toggles control bit 0.

```device
source dotPeriod "16 MHz dots per logical pixel" : 8 {
  control = register ULA
  slow = select(bit(control, 2), u8(4), u8(8))
  fast = select(bit(control, 2), u8(1), u8(2))
  return select(bit(control, 3), fast, slow)
}

source writeEdge "Dots already emitted in the clock of a ULA write" : 8 {
  period = source dotPeriod()
  return select(lessThan(period, u8(4), unsigned), subtract(u8(4), period), u8(0))
}

source bitmapColour "Map four shift register taps to three RGB bits" (data: 8): 8 {
  high = or(and(shiftBits(data, right, 4), u8(8)), and(shiftBits(data, right, 3), u8(4)))
  low = or(and(shiftBits(data, right, 2), u8(2)), and(shiftBits(data, right, 1), u8(1)))
  entry = array PALETTE[and(or(high, low), u8(15))]
  control = register ULA
  flash: flag = and(bit(entry, 3), bit(control, 0))
  rgb = and(entry, u8(7))
  return select(flash, rgb, xor(rgb, u8(7)))
}

source shiftPixel "Shift left, feeding a one into bit zero" (data: 8): 8 {
  return or(shiftBits(data, left, 1), u8(1))
}

interface BbcVideo {
  size 4
  initialize reset
  reset reset
  validate valid
  input tick
  view verticalSync
  view character
  view teletext
  view bitmapAddress
  view fetchAddress
  view bitmapFetch
  view bitmapColumn
  view bitmapLine
  view bitmapBlank
  view dotPeriod
  view writeEdge
  view bitmapColour
  view shiftPixel
  view cursor
  read * readPort
  write * writePort
}
```

The [board renderer](../../../machines/6502/bbc-micro/bitmap.ts) samples RAM
at each fetch. A control or palette write changes the remaining dots of
that byte. The edge follows the [jsbeeb timing convention][video] of
four dots minus the old pixel period, bounded below by zero. This
convention is based on Master measurements. It is an approximation
for the Model B.

The bitmap path covers the standard character rates, palette changes
and the split display in *Elite*. It assumes stable geometry within a
field. Bitmap cursor shapes, interlaced bitmap video, clock-rate changes
within a character, the light pen and analogue output are outside this model.

[video]: https://github.com/mattgodbolt/jsbeeb/blob/3e4fb79f160f8edbf4b89030672b7ef10143d4a7/src/video.js
