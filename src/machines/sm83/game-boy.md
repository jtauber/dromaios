# Nintendo Game Boy

What happens between switching on a Game Boy and seeing a game? Start
where the internal boot ROM hands control to the cartridge. Before
*Tetris* draws anything it writes thousands of zeros to RAM. We can
follow every one of those writes and predict the time they take.
Then we can follow the first interrupt into a routine that moves
a sprite table while the CPU continues to run.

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
    chip = dmg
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
    0000 = window 8000 {
        read = unmapped when chip.mainBlocked
        read = cartridge
        write = discard when chip.mainBlocked
        write = cartridge
    }
    8000 = window 2000 {
        read = unmapped when chip.videoReadBlocked
        read = video
        write = discard when chip.videoBlocked
        write = video
    }
    C000 = window 2000 {
        read = unmapped when chip.mainBlocked
        read = work
        write = discard when chip.mainBlocked
        write = work
    }
    E000 = window 1E00 {
        read = unmapped when chip.mainBlocked
        read = work
        write = discard when chip.mainBlocked
        write = work
    }
    FE00 = window A0 {
        read = unmapped when chip.objectReadBlocked
        read = objects
        write = discard when chip.objectWriteBlocked
        write = objects
    }
    FF00 = window 46 {
        read = unmapped when chip.copying
        read = chip
        write = discard when chip.copying
        write = chip
    }
    FF46 = window 1 {
        read = chip offset 46
        write = chip offset 46
    }
    FF47 = window 39 {
        read = unmapped when chip.copying
        read = chip offset 47
        write = discard when chip.copying
        write = chip offset 47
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
    ime = false  imePending = false  haltBug = false  halted = false  stopped = false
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

## Requests and the master switch

A VBlank can happen while the SM83 is busy clearing RAM. How can the
cartridge find out about it later? The DMG chip latches the request
in IF at `$FF0F`. IE at `$FFFF` enables individual sources. IME lives
in the CPU and decides whether it will accept one of them.

| Bit | Source | Vector |
| ---: | --- | --- |
| 0 | Vertical blank | `$0040` |
| 1 | LCD status | `$0048` |
| 2 | Timer overflow | `$0050` |
| 3 | Serial transfer | `$0058` |
| 4 | Joypad | `$0060` |

The [interrupt controller][irq] selects the lowest numbered enabled
request. The least significant set bit survives AND with the two's
complement of the mask. Only an accepted interrupt clears that bit.
Software can write either register directly. All the control registers
below belong to the same DMG chip, so the timer and LCD can raise
requests even when the CPU is asleep.

If IME is clear, a pending request can still wake a sleeping processor.
If the request was already present when the processor executed HALT,
the [HALT bug](../../components/cpus/specifications/sm83.md#the-halt-bug)
affects the next fetch instead. The board passes the pending signal
to the processor in both cases. The SM83 knows which came first.

A dispatch takes 20 clocks. With SP at zero the first stack write goes
to IE itself. The high byte of the return address can select a different
request or cancel dispatch to the vector. A write of the low byte to IE
with SP at one comes too late. Keep the selected bit for acknowledgement,
even if the second write has since changed the enabled set.

```device
device "dmg"

state {
  register IE: 8
  register IF: 8

  register DIVIDER: 16
  register TIMA: 8
  register TMA: 8
  register TAC: 8
  latch OVERFLOW
  latch RELOADED

  register LCDC: 8
  register STAT: 8
  register LINE: 8
  register DOT: 16
  register LYC: 8
  latch FROZEN
  latch RESTART
  register COUNT: 8
  register STALL: 8
  array WAIT: 8[32]
  register SCY: 8
  register SCX: 8
  register BGP: 8
  register OBP0: 8
  register OBP1: 8
  register WY: 8
  register WX: 8

  register DMA: 8
  register PAGE: 8
  register INDEX: 8
  latch WRITTEN
  latch STARTING
}

source enables "Read interrupt enables" : 8 {
  value = register IE
  return value
}
source setEnables "Replace interrupt enables" (value: 8): flag {
  IE <- value
  return 1
}
source requests "Read latched requests with unused bits high" : 8 {
  value = register IF
  return or(value, u8($E0))
}
source setRequests "Write the five request bits" (value: 8): flag {
  IF <- and(value, u8($1F))
  return 1
}
action request "Latch requests independently of IE" (mask: 8) {
  previous = register IF
  IF <- or(previous, and(mask, u8($1F)))
}
source priority "First request for a given enable mask" (enabled: 8): 8 {
  requested = register IF
  mask = and(enabled, requested)
  return and(mask, subtract(u8(0), mask))
}
source pending "Highest priority enabled request, or zero" : 8 {
  enabled = register IE
  selected = source priority(enabled)
  return selected
}
action acknowledge "Clear the selected request" (selected: 8) {
  requested = register IF
  IF <- and(requested, xor(selected, u8($FF)))
}
```

## From the divider to a timer interrupt

One SM83 machine cycle spans four T-cycles. The high byte of a
free-running 16-bit counter appears at DIV. The two low bits of TAC
select which divider bit feeds TIMA when TAC bit 2 is set.

| TAC | Divider bit | T-cycles per increment |
| --- | ---: | ---: |
| 00 | 9 | 1,024 |
| 01 | 3 | 16 |
| 10 | 5 | 64 |
| 11 | 7 | 256 |

TIMA counts **falling edges**. Clearing DIV, changing the selected
bit or switching the timer off can produce the same transition as
advancing the divider. The [timer circuit][timer] first overflows to
zero. One machine cycle later it copies TMA and raises IF bit 2.
Writing TIMA in the gap cancels the reload. At reload a TIMA write
is ignored and a TMA write also changes the reloaded counter.

```device
source timerSignal "Selected divider bit gated by TAC" : flag {
  counter = register DIVIDER
  control = register TAC
  low = select(bit(control, 0), u16($0008), u16($0200))
  high = select(bit(control, 0), u16($0080), u16($0020))
  mask = select(bit(control, 1), high, low)
  return and(bit(control, 2), not(zero(and(counter, mask))))
}
action countEdge "Increment TIMA on a falling edge" (previous: flag) {
  current = source timerSignal()
  when and(previous, not(current)) {
    value = register TIMA
    next = add(value, u8(1))
    TIMA <- next
    OVERFLOW <- zero(next)
  }
}
action tickTimer "Advance four divider ticks and finish a pending reload" {
  due = latch OVERFLOW
  RELOADED <- due
  when due {
    value = register TMA
    TIMA <- value
    OVERFLOW <- 0
    perform request(u8($04))
  }
  previous = source timerSignal()
  divider = register DIVIDER
  DIVIDER <- add(divider, u16(4))
  perform countEdge(previous)
}
source divider "Read the upper byte of the divider" : 8 {
  counter = register DIVIDER
  return highByte(counter)
}
source clearDivider "Any DIV write resets the entire divider" (value: 8): flag {
  previous = source timerSignal()
  DIVIDER <- u16(0)
  perform countEdge(previous)
  return 1
}
source timer "Read TIMA" : 8 {
  value = register TIMA
  return value
}
source setTimer "Write TIMA outside the reload cycle" (value: 8): flag {
  reloaded = latch RELOADED
  when not(reloaded) {
    TIMA <- value
    OVERFLOW <- 0
  }
  return 1
}
source modulo "Read TMA" : 8 {
  value = register TMA
  return value
}
source setModulo "Write the reload value" (value: 8): flag {
  TMA <- value
  reloaded = latch RELOADED
  when reloaded {
    TIMA <- value
  }
  return 1
}
source control "Read TAC" : 8 {
  value = register TAC
  return or(value, u8($F8))
}
source setControl "Change the divider tap and enable gate" (value: 8): flag {
  previous = source timerSignal()
  TAC <- and(value, u8(7))
  perform countEdge(previous)
  return 1
}
```

## Following the beam

A [scanline][lines] lasts 456 dots, one dot per T-cycle. For each of
the 144 visible lines, start with 80 dots for sprite search (mode 2),
172 for pixel transfer (mode 3) and 204 for horizontal blank (mode 0).
Fine horizontal scrolling and sprite fetches can extend mode 3 at the
expense of mode 0. Ten more lines in vertical blank (mode 1) bring
the total to 70,224 dots.

We sample these transitions in four-dot steps. The low three bits of
SCX count discarded background dots. We allow whole machine cycles
of sprite delay and sample the end of drawing at the next boundary.
The [scroll][scroll] and [sprite][sprites] tests exercise these two
effects independently.

The raster position and the value a program sees at LY can differ.
In the last machine cycle before another visible line, a read sees the
next line number while the comparison with LYC is settling. On line
153 LY reads zero after the first four dots, still in VBlank. Turning
the LCD off resets the counters and releases display memory. The
[comparison result][lyc] stays latched until the LCD restarts. On the
[first line after restart][lcdon] the controller reports mode 0 in
place of sprite search, then goes straight to mode 3.

```device
source lcdEnabled "LCDC bit 7 starts the raster" : flag {
  control = register LCDC
  return bit(control, 7)
}
source mode "LCD bus phase" : 8 {
  enabled = source lcdEnabled()
  line = register LINE
  dot = register DOT
  restart = latch RESTART
  scroll = register SCX
  stall = register STALL
  extra = add(and(scroll, u8(7)), and(stall, u8($FC)))
  finish = add(u16(252), extend(extra, 16))
  drawing = select(lessThan(dot, finish, unsigned), u8(3), u8(0))
  search = select(restart, u8(0), u8(2))
  visible = select(lessThan(dot, u16(80), unsigned), search, drawing)
  phase = select(lessThan(line, u8(144), unsigned), visible, u8(1))
  return select(enabled, phase, u8(0))
}
source beforeSearch "Last machine cycle before the next visible line" : flag {
  line = register LINE
  dot = register DOT
  return and(equal(dot, u16(452)), lessThan(line, u8(143), unsigned))
}
source ly "Line number visible at FF44" : 8 {
  line = register LINE
  dot = register DOT
  early: flag = and(equal(line, u8(153)), not(zero(dot)))
  advance = source beforeSearch()
  sampled = select(advance, add(line, u8(1)), line)
  return select(early, u8(0), sampled)
}
source coincidence "Compare the visible LY with LYC" : flag {
  current = source ly()
  target = register LYC
  enabled = source lcdEnabled()
  held = latch FROZEN
  settling = source beforeSearch()
  match: flag = and(equal(current, target), not(settling))
  return or(and(enabled, match), and(not(enabled), held))
}
source status "Combine interrupt enables, coincidence and current mode" : 8 {
  enables = register STAT
  phase = source mode()
  same = source coincidence()
  return or(or(enables, phase), select(same, u8($84), u8($80)))
}
```

### How long does sprite search cost us?

In 80 dots the LCD can examine all 40 OAM entries, two per machine
cycle. Only the first ten whose vertical span includes this line get
a place, even if some are beyond the right edge. The search always
takes the same time. Fetching the selected patterns later costs time
**during pixel transfer**, shortening HBlank by the same amount.

Each fetch takes six dots. The [background fetch][lines] can make
the first sprite on a tile wait up to five more. The leftmost sprite
has the longest wait. Remembering the maximum for each tile gives
the same total even if the sprites are in reverse order in OAM.

```device
action clearSearch "Start a new line with all ten slots free" {
  COUNT <- u8(0)
  STALL <- u8(0)
  WAIT[] <- u8(0)
}
source searchOffset "First of two OAM entries this cycle, or FF for no search" : 8 {
  control = register LCDC
  count = register COUNT
  phase = source mode()
  dot = register DOT
  search: flag = and(bit(control, 1), equal(phase, u8(2)))
  needed: flag = and(search, lessThan(count, u8(10), unsigned))
  return select(needed, lowByte(add(dot, dot)), u8($FF))
}
action examine "Test one sprite in OAM order" (y: 8, x: 8) {
  count = register COUNT
  line = register LINE
  control = register LCDC
  height = select(bit(control, 2), u8(16), u8(8))
  row = subtract(add(line, u8(16)), y)
  when and(lessThan(count, u8(10), unsigned), lessThan(row, height, unsigned)) {
    COUNT <- add(count, u8(1))
    when lessThan(x, u8(168), unsigned) {
      scroll = register SCX
      position = select(zero(x), u8(0), add(x, and(scroll, u8(7))))
      tile = bits(extend(position, 16), 10, 3)
      offset = and(position, u8(7))
      wait = select(lessThan(offset, u8(5), unsigned), subtract(u8(5), offset), u8(0))
      previous = array WAIT[and(tile, u8(31))]
      longest = select(lessThan(previous, wait, unsigned), wait, previous)
      WAIT[and(tile, u8(31))] <- longest
      stall = register STALL
      STALL <- add(add(stall, u8(6)), subtract(longest, previous))
    }
  }
}
```

The four [STAT sources][stat] share one wire. A rising edge requests
an interrupt. A second source going high while another holds the
line high cannot request a second interrupt. Even clearing IF leaves
the wire alone. Compare its old and new levels across each transition,
including writes to the enables or the comparison line. The mode 2
enable also sees a [short pulse][stat-pulse] at the start of line 144,
even though STAT reports mode 1.

```device
source statLine "The combined LCD status interrupt line" : flag {
  enabled = source lcdEnabled()
  phase = source mode()
  same = source coincidence()
  mask = register STAT
  hblank: flag = and(equal(phase, u8(0)), bit(mask, 3))
  vblank: flag = and(equal(phase, u8(1)), bit(mask, 4))
  line = register LINE
  dot = register DOT
  start: flag = and(equal(line, u8(144)), zero(dot))
  search: flag = and(or(equal(phase, u8(2)), start), bit(mask, 5))
  compare: flag = and(same, bit(mask, 6))
  return or(compare, and(enabled, or(or(hblank, vblank), search)))
}
action checkStat "Latch a rising edge of the shared line" (old: flag) {
  current = source statLine()
  enabled = source lcdEnabled()
  when and(enabled, and(not(old), current)) {
    perform request(u8(2))
  }
}
action tickLcd "Advance the raster by four dots" {
  enabled = source lcdEnabled()
  when enabled {
    old = source statLine()
    dot = register DOT
    next = add(dot, u16(4))
    end: flag = equal(next, u16(456))
    DOT <- select(end, u16(0), next)
    when end {
      perform clearSearch()
      RESTART <- 0
      line = register LINE
      following = add(line, u8(1))
      LINE <- select(equal(following, u8(154)), u8(0), following)
      when equal(following, u8(144)) {
        perform request(u8(1))
      }
    }
    perform checkStat(old)
  }
}
source lcdControl "Read LCDC" : 8 {
  value = register LCDC
  return value
}
source setLcdControl "Stop or restart the raster" (value: 8): flag {
  old = source statLine()
  same = source coincidence()
  LCDC <- value
  when not(bit(value, 7)) {
    FROZEN <- same
    perform clearSearch()
    RESTART <- 1
    DOT <- u16(0)
    LINE <- u8(0)
  }
  perform checkStat(old)
  return 1
}
source setStatus "Write the four STAT enables" (value: 8): flag {
  old = source statLine()
  STAT <- and(value, u8($78))
  perform checkStat(old)
  return 1
}
source compareLine "Read LYC" : 8 {
  value = register LYC
  return value
}
source setCompareLine "Write LYC and reevaluate the line" (value: 8): flag {
  old = source statLine()
  LYC <- value
  perform checkStat(old)
  return 1
}
```

## Moving the sprites

The sprite table is also called object attribute memory, or OAM.
Writing `$C0` to [DMA][dma] at `$FF46` selects addresses
`$C000–$C09F`. After the write cycle and [one startup cycle][startup],
the controller copies one byte to OAM every four clocks. The 160
transfers take 640 clocks. A second write during a copy changes the
page after the same startup delay. Until then the old page keeps
supplying bytes.

```device
source dmaPage "Read the last page written" : 8 {
  value = register DMA
  return value
}
source startDma "Queue a new page without disturbing the current transfer" (value: 8): flag {
  DMA <- value
  WRITTEN <- 1
  return 1
}
source copying "DMA owns the external bus" : flag {
  index = register INDEX
  return lessThan(index, u8(160), unsigned)
}
source mainBlocked "DMA from video RAM leaves the main bus free" : flag {
  active = source copying()
  page = register PAGE
  video: flag = equal(and(page, u8($E0)), u8($80))
  return and(active, not(video))
}
source dmaAddress "Source byte for the next OAM slot" : 16 {
  page = register PAGE
  index = register INDEX
  // On the DMG the high pages E0–FF select work RAM again.
  bank = select(lessThan(page, u8($E0), unsigned), page, and(page, u8($DF)))
  return concat(bank, index)
}
action tickDma "Retire a byte before activating any replacement transfer" {
  active = source copying()
  when active {
    index = register INDEX
    INDEX <- add(index, u8(1))
  }
  starting = latch STARTING
  when starting {
    page = register DMA
    PAGE <- page
    INDEX <- u8(0)
  }
  written = latch WRITTEN
  STARTING <- written
  WRITTEN <- 0
}
source videoBlocked "Only pixel transfer or DMA prevents CPU access to VRAM" : flag {
  phase = source mode()
  active = source copying()
  return or(active, equal(phase, u8(3)))
}
source endSearch "Last machine cycle of sprite search" : flag {
  phase = source mode()
  dot = register DOT
  return and(equal(phase, u8(2)), equal(dot, u16(76)))
}
source videoReadBlocked "VRAM reads close one cycle before transfer" : flag {
  busy = source videoBlocked()
  last = source endSearch()
  return or(busy, last)
}
source objectReadBlocked "OAM reads close one cycle before sprite search" : flag {
  before = source beforeSearch()
  phase = source mode()
  active = source copying()
  return or(before, or(active, bit(phase, 1)))
}
source objectWriteBlocked "OAM accepts a write on the last search cycle" : flag {
  phase = source mode()
  active = source copying()
  last = source endSearch()
  return or(active, and(bit(phase, 1), not(last)))
}
```

The [board runtime](runtime.ts) reads the [source page][sources] through
the cartridge or the physical RAM, bypassing CPU access restrictions.
It writes the byte directly to OAM before advancing the transfer index.
The CPU can keep executing from high RAM and can still read or
rewrite `$FF46`. A copy from video RAM leaves the main bus available.
Try a [jump across the end of work RAM][jump] to see one instruction
fetch bytes from two buses just as DMA finishes.

The CPU access windows also depend on the raster. Reads from video RAM
close a cycle before pixel transfer. A [write][lcd-write] to OAM can
get through on the last cycle of sprite search. The memory map uses
different selectors for reads and writes to show these boundaries.
Blocked reads return `$FF` and blocked writes have no effect.

## The register file at cartridge entry

The divider starts at `$AB00` and IF reads `$E1`. We choose the same
divider phase and first scanline as the reference. The scroll, palette
and window registers retain their values for the display hardware.

```device
action initialize "Enter the cartridge with the LCD on and DMA idle" {
  IE <- u8(0)
  IF <- u8(1)
  DIVIDER <- u16($AB00)
  TIMA <- u8(0)
  TMA <- u8(0)
  TAC <- u8(0)
  OVERFLOW <- 0
  RELOADED <- 0
  LCDC <- u8($91)
  STAT <- u8(0)
  LINE <- u8(0)
  DOT <- u16(0)
  LYC <- u8(0)
  perform clearSearch()
  FROZEN <- 0
  RESTART <- 0
  SCY <- u8(0)
  SCX <- u8(0)
  BGP <- u8($FC)
  OBP0 <- u8(0)
  OBP1 <- u8(0)
  WY <- u8(0)
  WX <- u8(0)
  DMA <- u8(0)
  PAGE <- u8(0)
  INDEX <- u8(160)
  WRITTEN <- 0
  STARTING <- 0
}
action tick "Advance one machine cycle" {
  perform tickTimer()
  perform tickLcd()
  perform tickDma()
}
source validState "Check counter ranges and writable bits on restore" : flag {
  requests = register IF
  control = register TAC
  stat = register STAT
  line = register LINE
  dot = register DOT
  enabled = source lcdEnabled()
  index = register INDEX
  divider = register DIVIDER
  pending = latch OVERFLOW
  timer = register TIMA
  count = register COUNT
  stall = register STALL
  search: flag = and(lessThan(count, u8(11), unsigned), lessThan(stall, u8(111), unsigned))
  masks: flag = and(lessThan(requests, u8(32), unsigned), lessThan(control, u8(8), unsigned))
  raster: flag = and(lessThan(line, u8(154), unsigned), lessThan(dot, u16(456), unsigned))
  origin: flag = or(enabled, and(zero(line), zero(dot)))
  aligned: flag = zero(and(or(dot, divider), u16(3)))
  validTimer: flag = or(not(pending), zero(timer))
  registers: flag = and(masks, and(zero(and(stat, u8($87))), lessThan(index, u8(161), unsigned)))
  counters: flag = and(search, and(origin, raster))
  return and(and(registers, validTimer), and(aligned, counters))
}
source readSCY "Read SCY" : 8 {
  value = register SCY
  return value
}
source writeSCY "Store SCY" (value: 8): flag {
  SCY <- value
  return 1
}
source readSCX "Read SCX" : 8 {
  value = register SCX
  return value
}
source writeSCX "Store SCX" (value: 8): flag {
  SCX <- value
  return 1
}
source readBGP "Read BGP" : 8 {
  value = register BGP
  return value
}
source writeBGP "Store BGP" (value: 8): flag {
  BGP <- value
  return 1
}
source readOBP0 "Read OBP0" : 8 {
  value = register OBP0
  return value
}
source writeOBP0 "Store OBP0" (value: 8): flag {
  OBP0 <- value
  return 1
}
source readOBP1 "Read OBP1" : 8 {
  value = register OBP1
  return value
}
source writeOBP1 "Store OBP1" (value: 8): flag {
  OBP1 <- value
  return 1
}
source readWY "Read WY" : 8 {
  value = register WY
  return value
}
source writeWY "Store WY" (value: 8): flag {
  WY <- value
  return 1
}
source readWX "Read WX" : 8 {
  value = register WX
  return value
}
source writeWX "Store WX" (value: 8): flag {
  WX <- value
  return 1
}

interface Dmg {
  size 256
  initialize initialize
  reset initialize
  validate validState
  input tick
  view searchOffset
  input examine
  input request
  input acknowledge
  view priority
  view pending
  view ly
  view mode
  view statLine
  view copying
  view mainBlocked
  view dmaAddress
  view videoBlocked
  view videoReadBlocked
  view objectReadBlocked
  view objectWriteBlocked
  read 4 divider
  write 4 clearDivider
  read 5 timer
  write 5 setTimer
  read 6 modulo
  write 6 setModulo
  read 7 control
  write 7 setControl
  read 15 requests
  write 15 setRequests
  read 64 lcdControl
  write 64 setLcdControl
  read 65 status
  write 65 setStatus
  read 66 readSCY
  write 66 writeSCY
  read 67 readSCX
  write 67 writeSCX
  read 68 ly
  read 69 compareLine
  write 69 setCompareLine
  read 70 dmaPage
  write 70 startDma
  read 71 readBGP
  write 71 writeBGP
  read 72 readOBP0
  write 72 writeOBP0
  read 73 readOBP1
  write 73 writeOBP1
  read 74 readWY
  write 74 writeWY
  read 75 readWX
  write 75 writeWX
  read 255 enables
  write 255 setEnables
}
```

## The first interrupt in Tetris

When the first VBlank starts at clock 65,664, the CPU is halfway
through a store in the RAM clear. At 65,668 it reaches `$0215` with
IE and IME both clear. IF already held a VBlank request at cartridge
entry. The latch can remember a request, but cannot count frames.

After the loop, *Tetris* writes `$01` to IF and IE, waits for LY to
reach 148 and switches the LCD off. It sets up the screen, writes
`$09` to IE and restarts the LCD. The request is still there. Watch
what happens when the cartridge finally enables service.

| Clock | What has just happened |
| ---: | --- |
| 494,900 | EI at `$02BA` has scheduled the change to IME. |
| 494,904 | The instruction at `$02BB` has finished. The CPU can accept the request. |
| 494,924 | The SM83 has pushed `$02` to `$CFFE` and `$BC` to `$CFFD`. PC is `$0040` and IF reads `$E0`. |
| 496,344 | PC has reached `$FFB8` in high RAM. The next instruction is `LDH ($46),A`. |
| 496,356 | That instruction has written `$C0` to `$FF46`. The startup cycle comes next. |
| 496,364 | The first byte has crossed from `$C000` to `$FE00`. |
| 497,000 | The last byte has crossed from `$C09F` to `$FE9F`. |
| 497,016 | RET at `$FFBF` has returned to `$01D8`. |

Every byte in this first transfer is zero. To tell a successful copy
from a skipped one, the [board tests](../../../tests/machines/sm83/game-boy.test.ts)
also use a different byte at every position. They restore a checkpoint
halfway through and compare the last 80 transfers one at a time.

## What this machine models

Use `stepGameBoy(machine)` to run one instruction, interrupt entry or
idle step with peripherals. The generated machine's bare `step()` advances
the CPU and its clock alone. The [runtime](runtime.ts) connects physical
memory to the controller, positions stack accesses and advances one
machine cycle at a time. An optional observer receives each completed
DMA byte with its clock and both addresses.

This [headless configuration](../../../docs/machines/game-boy.md) times
scanlines and memory access. It does not yet draw pixels or implement
the window fetch delay, a pixel FIFO, OAM corruption or conflicts between
simultaneous DMA and sprite search. Interrupts are sampled at instruction
boundaries. The board accounts for the two stack writes to IE but does
not resample every signal during interrupt entry. Serial and joypad
requests can be supplied by a host. There is no link cable, joypad or
sound unit here. Unmapped reads give `$FF`, and writes to ROM or
unmapped addresses have no effect.

[map]: https://gbdev.io/pandocs/Memory_Map.html
[header]: https://gbdev.io/pandocs/The_Cartridge_Header.html
[power]: https://gbdev.io/pandocs/Power_Up_Sequence.html
[irq]: https://gbdev.io/pandocs/Interrupts.html
[timer]: https://gbdev.io/pandocs/Timer_Obscure_Behaviour.html
[lines]: https://gbdev.io/pandocs/Rendering.html
[stat]: https://gbdev.io/pandocs/Interrupt_Sources.html
[dma]: https://gbdev.io/pandocs/OAM_DMA_Transfer.html
[startup]: https://github.com/Gekkio/mooneye-test-suite/blob/main/acceptance/oam_dma_start.s
[sources]: https://github.com/Gekkio/mooneye-test-suite/blob/main/acceptance/oam_dma/sources-GS.s
[scroll]: https://github.com/Gekkio/mooneye-test-suite/blob/main/acceptance/ppu/hblank_ly_scx_timing-GS.s
[sprites]: https://github.com/Gekkio/mooneye-test-suite/blob/main/acceptance/ppu/intr_2_mode0_timing_sprites.s
[lyc]: https://github.com/Gekkio/mooneye-test-suite/blob/main/acceptance/ppu/stat_lyc_onoff.s
[lcdon]: https://github.com/Gekkio/mooneye-test-suite/blob/main/acceptance/ppu/lcdon_timing-GS.s
[lcd-write]: https://github.com/Gekkio/mooneye-test-suite/blob/main/acceptance/ppu/lcdon_write_timing-GS.s
[stat-pulse]: https://github.com/Gekkio/mooneye-test-suite/blob/main/acceptance/ppu/vblank_stat_intr-GS.s
[jump]: https://github.com/Gekkio/mooneye-test-suite/blob/main/acceptance/jp_timing.s
