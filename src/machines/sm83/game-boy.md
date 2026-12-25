# Nintendo Game Boy

What happens between switching on a Game Boy and seeing a game? Start
where the internal boot ROM hands control to the cartridge. Before
*Tetris* draws anything it writes thousands of zeros to RAM. We can
follow every one of those writes and predict the time they take.
Then we can follow the first interrupt into a routine that moves
a sprite table while the CPU continues to run. Finally, hold Left and
watch four changes to that table reach the screen.

## Inside the original Game Boy

Nintendo's 1989 handheld is known by its model code, **DMG**. The
[Sharp SM83](../../components/cpus/specifications/sm83.md) inside the
DMG chip sees 65,536 byte addresses. The first half of that space
belongs to the cartridge. The console supplies the processor and work
RAM even when the cartridge has no RAM of its own.

The [cartridge header][header] at `$0147–$0149` tells us what is
plugged into the socket. Read the three bytes as controller type, ROM
size and RAM size. *Tetris* has three zeroes. Its two 16 KiB windows
at `$0000` and `$4000` always show consecutive halves of a 32 KiB ROM.

How can a 2 MiB game fit through the same connector? On an
[MBC1 board](../../components/devices/specifications/mbc1.md) the CPU
can change which **bank** of 16 KiB it sees. The read and write wires
do different jobs even at the same address.

| CPU address | Read | Write on MBC1 |
| --- | --- | --- |
| `$0000–$3FFF` | Lower ROM window | Enable RAM or select the primary bank |
| `$4000–$7FFF` | Upper ROM window | Select the secondary bank or mode |
| `$A000–$BFFF` | Selected cartridge RAM, or `$FF` with the gate closed | Store in RAM if fitted and enabled |

Type `$01` has the controller alone. Type `$02` adds RAM and `$03`
keeps it powered by a battery when the console switches off.

The [MBC2](../../components/devices/specifications/mbc2.md) on types
`$05` and `$06` contains its own RAM. Each of its 512 cells stores
just four bits. Type `$06` keeps them powered. When a game writes below
`$4000`, address line A8 selects the register. A write to `$2000`
controls the RAM gate and a write to `$2100` selects a ROM bank.

The [clockless MBC3](../../components/devices/specifications/mbc3.md)
has the same three options at `$11–$13`. Its lower ROM window always
shows bank zero. A write to `$2000–$3FFF` replaces the whole seven-bit
ROM selection, and `$4000–$5FFF` selects one of four RAM banks.
A game can keep its save data in view as it calls into a different
part of the ROM.

On types `$0F` and `$10` a [real-time clock](../../components/devices/specifications/mbc3-rtc.md)
also runs on the cartridge. Select one of its five registers with
`$08–$0C` in place of a RAM bank. Type `$0F` has only the clock behind
the gate. Type `$10`, used in *Pokémon Gold*, has both RAM and a clock.

The [MBC5](../../components/devices/specifications/mbc5.md) on types
`$19–$1E` splits the upper bank number across two registers. Nine bits
select any of 512 banks in an 8 MiB ROM, including bank zero. Four
more bits select up to sixteen banks of RAM. A rumble cartridge uses
one of those four lines to drive a motor instead.

The [socket](cartridge.ts) checks these combinations and the image length
at insertion. Both windows and the RAM share one controller. The
`A000` offset below passes the original address to that same board.

```machine
components {
    cartridge = dmg-cartridge
    video = ram 2000
    work = ram 2000
    objects = ram A0
    high = ram 7F
    pixels = ram 5A00
    chip = dmg
    sound = dmg-sound
}
```

The last RAM, `pixels`, belongs to the emulator. It holds the 160 × 144
shades sent to the LCD, one byte per dot. It has no CPU address.
Including it in a checkpoint keeps the part of a picture already
drawn, even if the program has since changed the tiles in video RAM.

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
    A000 = window 2000 {
        read = unmapped when chip.mainBlocked
        read = cartridge offset A000
        write = discard when chip.mainBlocked
        write = cartridge offset A000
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
even if the second write has since changed the enabled set. Clear it
after 16 clocks. A request on the same line during the last four
clocks remains pending.

```device
device "dmg"

state {
  register IE: 8
  register IF: 8
  register SB: 8
  register SC: 8
  latch COLOR_SERIAL
  register SHIFTED: 8
  latch HALF_BIT
  latch DIV_RESET
  latch SERIAL_FALL
  register ROWS: 8
  register KEYS: 8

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
  array SLOT: 8[16]
  register FRAME: 32
  register OUTPUT: 8
  latch DRAWN
  latch WY_MATCH
  latch WINDOW_USED
  register WINDOW_ROW: 8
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

## Eight buttons on four wires

At `$FF00` the [joypad][joy] presents two rows of four switches.
Write a zero to select a row. A closed switch pulls its column low.

| Write | Row | D3 | D2 | D1 | D0 |
| --- | --- | --- | --- | --- | --- |
| `$20` | Directions | Down | Up | Left | Right |
| `$10` | Buttons | Start | Select | B | A |

With Left held, reading the direction row gives `$ED`. Select the
buttons instead and the same four wires read high, giving `$DF`.
Selecting both rows connects both switches in each column. The
controller remembers all eight positions even when neither row is
selected. In the host input byte a one means pressed, with directions
in the low nibble and buttons in the high nibble.

```device
source joypad "Read selected rows with active-low columns" : 8 {
  selectRows = register ROWS
  keys = register KEYS
  directions = select(bit(selectRows, 4), u8(0), and(keys, u8(15)))
  buttons = select(bit(selectRows, 5), u8(0), shiftBits(keys, right, 4))
  columns = xor(or(directions, buttons), u8(15))
  return or(u8($C0), or(selectRows, columns))
}
action checkJoypad "Request an interrupt on a falling column" (previous: 8) {
  current = source joypad()
  falling = and(previous, xor(current, u8($FF)))
  when not(zero(and(falling, u8(15)))) {
    perform request(u8($10))
  }
}
source selectRows "Connect either, both or neither row" (value: 8): flag {
  previous = source joypad()
  ROWS <- and(value, u8($30))
  perform checkJoypad(previous)
  return 1
}
action buttons "Set the eight physical switches" (pressed: 8) {
  previous = source joypad()
  KEYS <- pressed
  perform checkJoypad(previous)
}
```

The [interrupt][stat] is sensitive to the wires the CPU can see.
Selecting a row with a key already held can request service. Pressing
another switch on a column already low leaves that column unchanged.

## One clock wire and two data wires

A [Game Link Cable](https://gbdev.io/pandocs/Serial_Data_Transfer_(Link_Cable).html)
crosses the data wires. Each console's output reaches the other's
input. Both see a single clock. One console supplies it. With two
external clocks selected neither end can make progress.

| Address | Register | Role |
| --- | --- | --- |
| `$FF01` | SB | At first the outgoing byte, then a mixture, finally the incoming byte |
| `$FF02` | SC | Bit 7 arms the port. Bit 0 selects internal (1) or external (0) clock. Bits 6–1 read high. |

Load `$A5` on one side and `$3C` on the other. Write `$80` to SC on
the waiting side and `$81` on the clock source. The most significant
bits are 1 and 0. Sample **both** before changing either register.
After one shift the ports hold `$4A` and `$79`. After four shifts
they hold `$53` and `$CA`. At eight they have exchanged bytes.

```device
source serialData "Read the shift register, even partway through a byte" : 8 {
  data = register SB
  return data
}
source setSerialData "Load the eight data stages" (value: 8): flag {
  SB <- value
  return 1
}
source enhanced "The Color boot setting connects both fast serial and LCD priority" : flag {
  color = latch COLOR_SERIAL
  return color
}
source serialControl "Only enable and clock selection are wired on DMG" : 8 {
  control = register SC
  color = source enhanced()
  return or(control, select(color, u8($7C), u8($7E)))
}
source setSerialControl "Arm a fresh byte or cancel the current transfer" (value: 8): flag {
  color = source enhanced()
  SC <- and(value, select(color, u8($83), u8($81)))
  SHIFTED <- u8(0)
  HALF_BIT <- 0
  return 1
}
source serialBits "Count the bits received so far" : 8 {
  count = register SHIFTED
  return count
}
source serialOut "Drive the high data bit when armed, otherwise idle high" : flag {
  control = register SC
  data = register SB
  return or(not(bit(control, 7)), bit(data, 7))
}
```

At 8,192 bits per second each bit takes 512 T-cycles. A free-running
divider provides a transition every 256 clocks. Starting a byte
selects the next two transitions for its first bit. It does not restart
the divider. The [Mooneye alignment test](https://github.com/Gekkio/mooneye-test-suite/blob/31510e1/acceptance/serial/boot_sclk_align-dmgABCmgb.s)
places the first transition 52 clocks after cartridge entry. We keep
the measured serial phase separately from the initial timer phase.
Writing DIV brings the two into alignment. Clearing the divider while
bit 7 is high produces a falling edge of its own.

The clock source shifts on every second transition. An external
receiver shifts only on a pulse from its partner. With the cable
unplugged the clock source receives ones and the receiver waits.
On the eighth shift each participating console clears its own start
bit and raises IF bit 3, even if its CPU is asleep.

The [Color machine](game-boy-color.md#changing-speed) also uses this
shift register. Only its enhanced mode connects SC bit 1. Selecting
the fast link clock moves the transition from divider bit 7 to bit 2,
giving a shift every 16 CPU clocks. At the original speed a byte
therefore takes 128 clocks on the fast link instead of 4,096.

```device
source serialPhase "Count T-cycles since the previous divider transition" : 8 {
  divider = register DIVIDER
  cleared = latch DIV_RESET
  low = lowByte(divider)
  return select(cleared, low, subtract(low, u8(52)))
}
source serialTransition "Detect the falling edge of the selected divider bit" : flag {
  phase = source serialPhase()
  control = register SC
  mask = select(bit(control, 1), u8(7), u8($FF))
  forced = latch SERIAL_FALL
  return or(forced, zero(and(phase, mask)))
}
source serialDriver "An armed internal clock drives the wire" : flag {
  control = register SC
  return equal(and(control, u8($81)), u8($81))
}
source serialClock "Supply a shift pulse at the next transition" : flag {
  driver = source serialDriver()
  half = latch HALF_BIT
  return and(driver, half)
}
action shiftSerial "Latch a data bit and count toward the interrupt" (incoming: flag) {
  data = register SB
  count = register SHIFTED
  control = register SC
  SB <- shiftLeft(data, incoming)
  SHIFTED <- and(add(count, u8(1)), u8(7))
  when equal(count, u8(7)) {
    SC <- and(control, u8(3))
    perform request(u8(8))
  }
}
action serialPulse "Toggle the local clock at a falling divider edge" (incoming: flag) {
  SERIAL_FALL <- 0
  driver = source serialDriver()
  half = latch HALF_BIT
  when driver {
    HALF_BIT <- not(half)
    when half {
      perform shiftSerial(incoming)
    }
  }
}
action serialReceive "Sample the wire on the partner's clock" (incoming: flag) {
  control = register SC
  when equal(and(control, u8($81)), u8($80)) {
    perform shiftSerial(incoming)
  }
}
source validSerial "Only an armed internal port can be halfway through a bit" : flag {
  control = register SC
  count = register SHIFTED
  half = latch HALF_BIT
  color = source enhanced()
  driver = source serialDriver()
  wired: flag = zero(and(control, select(color, u8($7C), u8($7E))))
  progress: flag = or(bit(control, 7), zero(count))
  phase: flag = or(not(half), driver)
  return and(and(wired, phase), and(progress, lessThan(count, u8(8), unsigned)))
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
  phase = source serialPhase()
  control = register SC
  mask = select(bit(control, 1), u8(4), u8($80))
  SERIAL_FALL <- not(zero(and(phase, mask)))
  DIV_RESET <- 1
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
Fine horizontal scrolling, starting the window and fetching sprites
can extend mode 3 at the expense of mode 0. Ten more lines in vertical blank (mode 1) bring
the total to 70,224 dots.

We sample these transitions in four-dot steps. The low three bits of
SCX count discarded background dots. We allow whole machine cycles
of sprite delay, add six dots when switching to the window and sample
the end of drawing at the next boundary.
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
source masterPriority "LCDC bit zero enables priority on Color" : flag {
  control = register LCDC
  return bit(control, 0)
}
source backgroundEnabled "Color always draws the background and DMG uses bit zero as an enable" : flag {
  color = source enhanced()
  enabled = source masterPriority()
  return or(color, enabled)
}
source windowStart "WX when the window is visible, FF when hidden" : 8 {
  control = register LCDC
  reached = latch WY_MATCH
  wx = register WX
  layers = source backgroundEnabled()
  enabled: flag = and(layers, bit(control, 5))
  visible: flag = and(reached, lessThan(wx, u8(167), unsigned))
  return select(and(enabled, visible), wx, u8($FF))
}
source transferEnd "First dot of horizontal blank" : 16 {
  scroll = register SCX
  stall = register STALL
  wx = source windowStart()
  windowDelay = select(equal(wx, u8($FF)), u8(0), u8(6))
  extra = add(add(and(scroll, u8(7)), and(stall, u8($FC))), windowDelay)
  return add(u16(252), extend(extra, 16))
}
source outputLine "Completed scanline this cycle, or FF" : 8 {
  value = register OUTPUT
  return value
}
source frame "Number of VBlanks since cartridge entry" : 32 {
  value = register FRAME
  return value
}
source mode "LCD bus phase" : 8 {
  enabled = source lcdEnabled()
  line = register LINE
  dot = register DOT
  restart = latch RESTART
  done = latch DRAWN
  drawing = select(done, u8(0), u8(3))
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
  SLOT[] <- u8(0)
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
source spriteHeight "Height of every object in this configuration" : 8 {
  control = register LCDC
  return select(bit(control, 2), u8(16), u8(8))
}
action examine "Test one sprite in OAM order" (slot: 8, y: 8, x: 8) {
  count = register COUNT
  line = register LINE
  height = source spriteHeight()
  row = subtract(add(line, u8(16)), y)
  when and(lessThan(count, u8(10), unsigned), lessThan(row, height, unsigned)) {
    SLOT[and(count, u8(15))] <- slot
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
action startPicture "Restart window matching and the window line counter" {
  WY_MATCH <- 0
  WINDOW_ROW <- u8(0)
  WINDOW_USED <- 0
  DRAWN <- 0
  OUTPUT <- u8($FF)
}
action tickLcd "Advance the raster by four dots" {
  OUTPUT <- u8($FF)
  enabled = source lcdEnabled()
  when enabled {
    old = source statLine()
    dot = register DOT
    line = register LINE
    when zero(dot) {
      wy = register WY
      when equal(line, wy) {
        WY_MATCH <- 1
      }
    }
    next = add(dot, u16(4))
    end: flag = equal(next, u16(456))
    DOT <- select(end, u16(0), next)
    drawn = latch DRAWN
    visible: flag = lessThan(line, u8(144), unsigned)
    when and(visible, and(not(drawn), not(lessThan(next, u16(252), unsigned)))) {
      finish = source transferEnd()
      when not(lessThan(next, finish, unsigned)) {
        DRAWN <- 1
        OUTPUT <- line
        wx = source windowStart()
        WINDOW_USED <- not(equal(wx, u8($FF)))
      }
    }
    when end {
      used = latch WINDOW_USED
      when used {
        row = register WINDOW_ROW
        WINDOW_ROW <- add(row, u8(1))
      }
      WINDOW_USED <- 0
      DRAWN <- 0
      perform clearSearch()
      RESTART <- 0
      following = add(line, u8(1))
      LINE <- select(equal(following, u8(154)), u8(0), following)
      when equal(following, u8(154)) {
        perform startPicture()
      }
      when equal(following, u8(144)) {
        frame = register FRAME
        FRAME <- add(frame, u32(1))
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
    perform startPicture()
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

## From tile numbers to shades

The LCD displays 160 × 144 dots. The [background][maps] is larger,
a square of 32 × 32 tiles, each eight dots wide and eight tall.
Adding SCX and SCY to a screen coordinate gives the position on
this 256 × 256 sheet. Eight-bit arithmetic takes care of wrapping.

The window replaces the background from `WX − 7` to the right edge.
Once the line number has matched WY, the window has its own vertical
counter. Only a line that showed the window advances the counter.
Move WX off screen and bring it back, and the window continues where
it left off. This is how [dmg-acid2][acid] draws one eye and part
of the chin from successive rows of the same window.

### Two maps and two ways to count tiles

Each map holds 1,024 one-byte tile numbers. LCDC chooses the maps
independently. The addresses below are offsets from the start of
video RAM at `$8000`. For example, the top left tile number of the
first map lives at offset `$1800`, or CPU address `$9800`.

```device
source backgroundY "Scrolled row on the wrapping sheet" : 8 {
  line = register LINE
  scroll = register SCY
  return add(line, scroll)
}
source windowY "Number of window rows already displayed" : 8 {
  row = register WINDOW_ROW
  return row
}
source mapOffset "Tile number at a pixel coordinate in one layer" (x: 8, y: 8, window: flag): 16 {
  control = register LCDC
  background = select(bit(control, 3), u16($1C00), u16($1800))
  foreground = select(bit(control, 6), u16($1C00), u16($1800))
  base = select(window, foreground, background)
  row = shiftBits(extend(shiftBits(y, right, 3), 16), left, 5)
  column = extend(shiftBits(x, right, 3), 16)
  return add(base, add(row, column))
}
```

[Tile data][tiles] uses 16 bytes per tile. LCDC bit 4 chooses
whether to count upwards from `$8000` or in both directions from
`$9000`. Tile `$FF` starts at `$8FF0` either way. Tile zero can
start at `$8000` or `$9000`.

```device
source tileRow "Offset of the low plane byte for one background or window row" (tile: 8, y: 8): 16 {
  control = register LCDC
  positive = shiftBits(extend(tile, 16), left, 4)
  relative = shiftBits(signExtend(tile, 16), left, 4)
  base = select(bit(control, 4), positive, add(u16($1000), relative))
  row = extend(and(y, u8(7)), 16)
  return add(base, add(row, row))
}
source colour "Two adjacent bytes supply the low and high bit of each dot" (low: 8, high: 8, x: 8): 8 {
  mask = iterate(and(x, u8(7)), u8($80)) {
    return shiftBits(mask, right, 1)
  }
  lowBit = select(zero(and(low, mask)), u8(0), u8(1))
  highBit = select(zero(and(high, mask)), u8(0), u8(2))
  return or(highBit, lowBit)
}
```

Bit 7 of each byte supplies the leftmost dot. With low byte `$50`
and high byte `$30` the first four colour numbers are 0, 1, 2 and 3.
They still have to go through a palette.

### Which sprite wins?

Use the entries selected by sprite search above. [OAM][objects] stores
Y plus 16, X plus 8, a tile number and an attribute byte. A tall sprite
uses a pair of tiles starting with an even number. Vertical reversal
exchanges the halves as well as flipping each one.

```device
source spriteCount "Number of selected sprites still enabled for display" : 8 {
  control = register LCDC
  count = register COUNT
  return select(bit(control, 1), count, u8(0))
}
source spriteOffset "Start of a selected entry in OAM" (index: 8): 8 {
  slot = array SLOT[and(index, u8(15))]
  return slot
}
source spritePatternRow "Objects always use unsigned tile numbers" (offset: 8, tile: 8, attributes: 8): 16 {
  height = source spriteHeight()
  first = select(equal(height, u8(16)), and(tile, u8($FE)), tile)
  last = subtract(height, u8(1))
  row = and(offset, last)
  flipped = select(bit(attributes, 6), subtract(last, row), row)
  base = shiftBits(extend(first, 16), left, 4)
  return add(base, extend(add(flipped, flipped), 16))
}
source spriteRow "Row of a selected object at the current scanline" (y: 8, tile: 8, attributes: 8): 16 {
  line = register LINE
  offset = subtract(add(line, u8(16)), y)
  address = source spritePatternRow(offset, tile, attributes)
  return address
}
source patternColour "Reverse the eight columns when bit five is set" (low: 8, high: 8, column: 8, attributes: 8): 8 {
  x = select(bit(attributes, 5), xor(column, u8(7)), column)
  value = source colour(low, high, x)
  return value
}
```

Compare sprites first. The smallest X wins, with ties going to the
earlier OAM entry. Colour zero is transparent, so keep looking until
there is an opaque sprite dot. Only then consult its priority bit.
If the background hides that dot, no other sprite can shine through.

Each [palette][palettes] holds four pairs of bits. For example,
`$E4` maps colour numbers directly to shades from white (0) to black
(3). A sprite behind the background shows through **colour number
zero**, even if the palette makes that colour black.

```device
source paletteShade "Read one pair of bits from a palette" (palette: 8, index: 8): 8 {
  pair = iterate(and(index, u8(3)), palette) {
    return shiftBits(pair, right, 2)
  }
  return and(pair, u8(3))
}
source spriteWins "Resolve priority using the colour numbers" (background: 8, sprite: 8, attributes: 8): flag {
  enabled = source backgroundEnabled()
  behind: flag = and(bit(attributes, 7), and(enabled, not(zero(background))))
  return not(or(zero(sprite), behind))
}
source shade "Map the winning colour to an LCD shade" (background: 8, sprite: 8, attributes: 8): 8 {
  enabled = source backgroundEnabled()
  show = source spriteWins(background, sprite, attributes)
  bg = register BGP
  first = register OBP0
  second = register OBP1
  object = select(bit(attributes, 4), second, first)
  palette = select(show, object, select(enabled, bg, u8(0)))
  index = select(show, sprite, background)
  result = source paletteShade(palette, index)
  return result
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
  SB <- u8(0)
  SC <- u8(0)
  COLOR_SERIAL <- 0
  SHIFTED <- u8(0)
  HALF_BIT <- 0
  DIV_RESET <- 0
  SERIAL_FALL <- 0
  ROWS <- u8($30)
  KEYS <- u8(0)
  FRAME <- u32(0)
  perform startPicture()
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
action colorEntry "Set the Color serial control and divider at cartridge entry" (enhanced: flag) {
  COLOR_SERIAL <- enhanced
  SC <- select(enhanced, u8(3), u8(1))
  DIVIDER <- u16($2678)
  DIV_RESET <- 1
}
action tick "Advance one machine cycle" {
  perform tickTimer()
  perform tickLcd()
  perform tickDma()
}
source validPicture "Check the output line and captured OAM offsets" : flag {
  iterate(u8(16)) {
    index: 8 = u8(0)
    valid: flag = 1
    step {
      slot = array SLOT[and(index, u8(15))]
      address: flag = and(zero(and(slot, u8(3))), lessThan(slot, u8(160), unsigned))
      next index = add(index, u8(1))
      next valid = and(valid, address)
    }
  }
  windowRow = register WINDOW_ROW
  output = register OUTPUT
  line = register LINE
  drawn = latch DRAWN
  complete: flag = and(drawn, and(equal(output, line), lessThan(line, u8(144), unsigned)))
  ready: flag = or(equal(output, u8($FF)), complete)
  return and(valid, and(ready, lessThan(windowRow, u8(145), unsigned)))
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
  picture = source validPicture()
  rows = register ROWS
  pins: flag = zero(and(rows, u8($CF)))
  serial = source validSerial()
  return and(and(and(picture, pins), serial), and(and(registers, validTimer), and(aligned, counters)))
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
  input colorEntry
  input tickTimer
  input tickLcd
  input tickDma
  view divider
  view lcdEnabled
  view frame
  view outputLine
  view masterPriority
  view backgroundEnabled
  view backgroundY
  view readSCX
  view windowStart
  view windowY
  view mapOffset
  view tileRow
  view colour
  view paletteShade
  view spriteHeight
  view spriteCount
  view spriteOffset
  view spritePatternRow
  view spriteRow
  view patternColour
  view spriteWins
  view shade
  view searchOffset
  input examine
  input buttons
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
  read 0 joypad
  write 0 selectRows
  read 1 serialData
  write 1 setSerialData
  read 2 serialControl
  write 2 setSerialControl
  view serialPhase
  view serialTransition
  input serialReceive
  view serialBits
  view serialOut
  view serialClock
  input serialPulse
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

## From the divider to the headphones

How can a pulse keep changing while the SM83 waits in HALT? The
[sound circuit](../../components/devices/specifications/dmg-sound.md)
shares the clock, but has its own counters. The processor writes a
period and a trigger. The circuit steps through a pattern at that rate
until the cartridge changes it or a hardware counter stops it.

| Addresses | Generator | What to watch |
| --- | --- | --- |
| `$FF10–$FF14` | Pulse 1 | The sweep changes the period without another CPU write. |
| `$FF16–$FF19` | Pulse 2 | Duty controls how much of each cycle stays high. |
| `$FF1A–$FF1E` | Wave | Each of the 16 bytes at `$FF30–$FF3F` supplies two four-bit samples. |
| `$FF20–$FF23` | Noise | A shift register feeds its own output back into the pattern. |

Every four processor clocks the board advances both pulses, the noise
timer and **two** wave steps. Falling edges of DIV bit 4 supply a slower
512 Hz clock. Over eight steps it clocks length four times, frequency
sweep twice and volume envelopes once. Even a write to DIV can advance
this sequence if the reset brings that bit low.

Look at NR51 (`$FF25`) to trace a channel into the mix. For instance,
`$5A` is `0101 1010` in binary. The upper four bits send pulse 1 and
wave to the left. The lower four send pulse 2 and noise to the right.
NR50 (`$FF24`) sets the two gains. NR52 (`$FF26`) reports which channels
are running, even those routed to neither output. One stereo pair
covers 64 processor clocks, so an LCD frame of 70,224 clocks ends
partway through a pair. Saving only whole frames of sound would lose
the beginning of that pair.

## Using the laboratory

Choose **Load cartridge** for a local ROM-only, MBC1, MBC2, MBC3 or MBC5
image, or **Library** for a cartridge you have used before. The laboratory
starts at `$0100`. **Power on** returns to cartridge entry.
**Run** gives the screen keyboard focus. Use
the arrow keys, X for A, Z for B, Enter for Start and Shift for Select.
The controls below the LCD work with a mouse or touch. Pausing or
leaving the screen releases live input.

Use **Step** for one CPU boundary and **Next frame** to reach the next
VBlank. A dot beside an instruction toggles a breakpoint before its
fetch. Memory shows physical storage, including video RAM and OAM while
the CPU is locked out. The debugger watches CPU data accesses, including
attempts during lockout. DMA is a separate bus master.

In **Execution**, enable **Sound** and use **Normal** speed to listen.
Pausing or selecting **Unlimited** silences browser playback. The
circuit still advances whenever the machine runs.

Open the **Sound** tab beside **LCD & joypad**. The first row shows
power, the next sequencer step, left and right gains and the routing
byte. Read down the columns to see which channels reach each ear.
**Off** means the converter is disconnected. **Idle** means the
generator has stopped with the converter still on. **Hold** disables
length expiry. The arrows show the programmed envelope and sweep
directions. The frequency for noise is its shift rate.

Select a channel or register to open Memory there. The 32 bars show
the programmed wave, with its current position outlined during playback.
Select a bar to see its byte in Memory. The inspector sees the physical
wave table even when the CPU can only access the byte being fetched.
Use **Watch writes** on `$FF25` to catch a change of routing.

Named checkpoints retain the cartridge digest, CPU, memories, partial
display, chip registers, sound counters, partial stereo pair, filter
charges, clock and scheduled button presses. The cartridge
must still match after a reload. Live host keys have no matching release
on another computer, so only scheduled presses travel with a checkpoint.

### Switching cartridges

Pause and open **Library** in the Cartridge panel. **Insert** starts
the selected game from cartridge entry. The library stores one copy of
each ROM in this browser. Two files with the same name can contain
different games. Compare the title, size and first eight digits of
the SHA-256 digest to tell them apart.

At power-on, choose **Link two** and open **Library** again. Green
marks the cartridge in each console. Choose **P1** or **P2** beside
a game to change just that slot. Both consoles restart. Try loading
*Tetris* for P1 and *Pokémon Red* for P2. Reload the page, then choose
**Link two** again. Each console has its own game. Put *Pokémon Red*
in both slots to see two independent battery saves for one ROM.

**Remove** deletes the library copy and its remembered selections.
An inserted cartridge stays in use until you switch or reload. The
saved games and named checkpoints stay in this browser. To use them
again, load the same file. For a paired checkpoint, match the original
cartridge in each slot before restoring.

The laboratory imports files remembered by earlier versions. If the
browser cannot store a cartridge, you can still play it for this
session. Keep the original file and export any saves you want to keep.

### Following a bank switch

In **Cartridge**, compare the register values with the bank
numbers below them. All are hexadecimal. On MBC1 at power-on BANK1 reads
`00` in the inspector but the upper ROM window shows bank `01`.
The controller substitutes one before it drives the address lines.

Select **BANK1** to open Memory at `$2000`. Choose **Watch writes**
and run a program that stores there. A write of `$02` selects bank
`02` on a sufficiently large board. Select **$4000** and the first
byte now comes from file offset `$8000`. Hover over the window to
see that offset. A watch covers a single CPU address. A program can
also set BANK1 by writing anywhere else through `$3FFF`.

Try combining BANK1 = `02` and BANK2 = `1` on a standard 1 MiB board.
The upper window shows bank `22`. Switch MODE from `0` to `1` and
the lower window changes from `00` to `20`. Even the next instruction
fetch can come from a different bank. Sprite DMA sees the same mapping.

On MBC2, select **ROMB** to watch `$2100`. Try the
[three-star save](../../../docs/machines/game-boy.md#11-save-three-stars-in-four-bit-memory).
The game writes `$03` to `$A01A`. Inspect `$A01A` and `$A21A` in
Memory. Both show `$F3` because they reach the same four-bit cell.
You can find that cell sixteen times through `$BFFF`.

On MBC3, select **ROMB** to watch `$2000`. Compare **RAMB**
with the bank at `$A000`. The bank number stays visible even when
**RAMG** closes the gate.

On MBC5, **ROMB0** opens `$2000` and **ROMB1** opens `$3000`.
When ROMB0 reads `00` and ROMB1 reads `1` on an 8 MiB board, try
breaking at `100:4000`. Change just the low byte to `FF` to reach
`1FF:4000`. On a rumble board watch how RAMB changes from `0` to `8`
when the motor line goes high while RAM bank `00` stays selected.

**Disassembly** labels a banked address with two numbers. In
`03:4567`, `03` selects the physical ROM bank and `4567` is the
address the SM83 puts on the bus. The same notation applies to the
cartridge RAM window. The three executed rows keep the banks and
bytes seen at fetch time. Selecting an address opens **Memory** at
that CPU address using the current mapping.

Select the dot beside an instruction to break in the displayed bank.
In **Debugger**, enter `03:4567` to stop in that bank or `4567` to
stop in any bank. The latter is useful when you know the entry address
of a routine shared by several banks. Read and write watches follow
the CPU address across all mappings.

Open **Bank history** from Cartridge. Each entry identifies the frame,
the instruction with its original bank, what it wrote and which windows
changed. The newest entry appears first. Writes that leave the same
banks visible do not fill the list. A store that spans two controller
registers appears as one instruction with both writes.

Try the dot beside a switch, restore an earlier checkpoint and repeat
the input. The list holds 64 entries. Power-on and restore clear the history
and keep your breakpoints. When the machine stops, inspect the window, **Step**
once and compare the bytes. [Nineline switches from level data to hints](../../../docs/machines/game-boy.md#7-follow-nineline-into-the-next-puzzle)
this way even though the instruction itself stays in bank zero.

### Reading the cartridge clock

In **Cartridge**, **Live** follows the counters inside the chip.
**Latched** holds the last reading the game requested. Select
**Latch · $6000** to open Memory and watch writes. On a write of
`$00` followed by `$01` the second row catches up with the first.
Inspect **Bank history** as the game moves between RAM and the clock.
When RAMB is `08`, select **$A000** to see the captured seconds.

Why does *Pokémon Gold* show a different hour? The chip counts elapsed
time. The game adds the starting day and time you chose. In the
[overnight replay](../../../docs/machines/game-boy.md#9-keep-time-in-pokémon-gold)
the live clock reads 12:09:01 when the machine powers on again. The
game adds 11:56:40, carrying into Monday just after midnight.

A running machine counts emulated cycles. Unlimited speed advances
the clock along with the game. Pausing freezes both. On power-up the
laboratory adds the wall time since the battery save, in whole seconds,
unless software halted the timer. Restoring a checkpoint takes you
back to the exact clock state at that instruction, even if a day
has passed in the meantime.

### Keeping a game save

On a battery board the laboratory remembers the RAM by the digest of
the entire ROM. **Power on** resets the controller and starts at `$0100`
with the saved bytes in place. Select **$A000** to see physical RAM in
Memory even when its gate is closed. Each player keeps a separate
battery for the same [library cartridge](#switching-cartridges).

Changed RAM is saved locally during play and on pause. Use **Export .sav**
to keep a separate copy of the raw bytes in bank order, especially if
the browser reports that storage is unavailable or full. MBC2 saves
use 512 bytes, one per cell. The low four bits carry the value. The
upper four read as ones on the bus and export as zeros in the file.

To move a save to a new browser, load the same cartridge, pause and
choose **Import .sav…**. The file contains the fitted RAM and, on
timer boards only, a [48-byte clock trailer](https://bgb.bircd.org/rtcsave.html).
For Gold this is 32,816 bytes. A file with just 32 KiB of RAM lacks
the clock. There is no game identifier in the file, so check which game
the file belongs to. A valid import starts the game at cartridge entry
with those bytes. A file of the wrong size leaves the session untouched.

Timer imports and restored timer checkpoints always start with autosave
off. Other boards do this when the RAM differs from the battery save.
**Use this save** keeps the current RAM and clock, including
any play since import. **Power on** discards the preview.

A checkpoint also captures the bank selections, gate and any partially
completed latch command. You can explore an earlier point in play,
then return to the existing battery save with **Power on**.

For a short example, [follow the high score in *2048-gb*](../../../docs/machines/game-boy.md#6-switch-banks-and-keep-a-game-save)
from a write at `$0473` to a read at `$0453` on the next boot.

In *Pokémon Red*, break at `0F:6F12` before leaving Oak’s lab with
your starter. Open **Bank history** when the rival challenges you.
The store at `00:35DC` selected bank `0F` so the game could call its
battle routine. After the battle, [follow the party into RAM bank 01](../../../docs/machines/game-boy.md#8-save-a-party-in-pallet-town)
and back through **Continue**.

## From Left to four moving blocks

Why does a button press change RAM before it changes the picture?
*Tetris* prepares a list of sprites in work RAM. The LCD reads a
different copy in OAM. The VBlank routine copies the old list **before**
it polls the joypad.

The walkthrough recognises *Tetris (World) (Rev 1)* by SHA-256
`0d6535aef23969c7e5af2b077acaddb4a445b3d0df7bf34c8acef07b51b015c3`.
At cartridge entry, choose **Prepare first piece**. The first three
presses below accept the defaults. Each number counts VBlanks since
cartridge entry, including intervals when the CPU masks interrupts.

| Button | Press after VBlank | Release after VBlank |
| --- | --- | --- |
| Start | 520 | 523 |
| Start | 550 | 553 |
| Start | 580 | 583 |
| Left | 600 | 602 |

Save **First piece** when the machine pauses at frame 600. Choose
**Finish frame 602** without pressing anything, then reload the page
and restore the checkpoint. Choose the three stops in order. **Read Left**
supplies one timed press. Even if you pause between stops it will be
released at frame 602. Each stop follows the instruction that made the
specified access. The frame distinguishes the new transfer from the
one that copied the old positions.

| Tetris stop | Frame | PC | Access | Value | What to look for |
| --- | --- | --- | --- | --- | --- |
| Read Left | 600 | `$29AA` | Read `$FF00` | `$ED` | Left pulls bit 1 low. At rest the read would give $EF. |
| Update sprite X | 600 | `$2B4B` | Write `$C011` | `$28` | Work RAM moves first. The LCD still sees $30 in OAM. |
| Start sprite DMA | 601 | `$FFB8` | Write `$FF46` | `$C0` | The next DMA copies page $C0 into OAM. Step to see each byte arrive. |

Choose **Finish frame 602** again and compare the four blocks. Use the
Memory links to compare the first X byte at `$C011` with its copy at
`$FE11`. The latter changes 88 clocks after the start of the instruction
at `$FFB8`.

The four X bytes are four positions apart because each sprite takes
four bytes. Subtract eight from an OAM X value to get its screen
coordinate. For example, `$30` places the left edge at 40 and `$28`
places it at 32.

| After VBlank | X bytes in work RAM with Left | X bytes in OAM with Left | What the LCD shows |
| ---: | --- | --- | --- |
| 600 | `30 38 38 40` | `30 38 38 40` | Before the press |
| 601 | `28 30 30 38` | `30 38 38 40` | The same picture |
| 602 | `28 30 30 38` | `28 30 30 38` | All four blocks eight dots left |

The idle run keeps the same picture throughout. The
[comparison with the earlier emulator](../../../docs/machines/game-boy.md#3-draw-and-move)
explains why a change to the timing of the LCD can change which piece
the cartridge chooses.

## Inspecting tiles, maps and sprites

When the piece moves left, does every dot it covered change shade?
Restore **First piece** and choose **Inspect pixel** on the paused P1
screen. Click near the top of the piece, then use the
arrow keys to select **(48,8)**. The LCD shows shade 3. Follow the
links under **Current layers** to find out why.

1. **BG `$9826`** opens **Tile map** at column 6, row 1. This byte is
   `$2F`. Choose **`$2F` → #47** to see its pattern in **Tiles**.
   All sixteen bytes at `$82F0` are zero. The background alone would
   leave this dot white.
2. **Sprite 5** opens **Sprites** at OAM entry `$FE14`. Its X byte at
   `$FE15` holds `$38`, placing the left edge at 48. The flags byte
   `$80` puts this sprite behind nonzero background colours. Here the
   background colour number is zero, so the sprite wins.
3. **Tile #130** shows the sprite pattern with palette OBP0. Choose
   **Row `$8820`** to inspect its top row in Memory. Both bytes hold
   `$FF`. The top left dot takes bit 7 from each byte, giving colour
   number 3. OBP0 maps that to shade 3.

Choose **Read Left**, **Update sprite X** and **Start sprite DMA**.
Save a checkpoint here. **Run until this pixel changes** stops at
43,399,264 T-cycles, during frame 601. The next PC is `$1BED`. The
X byte is now `$30` and the LCD shows shade 0. Restore the checkpoint
and repeat. Compare **(40,8)** before and after the same transfer.
Sprite 5 replaces sprite 4 there, so the shade stays 3.

The stop tests the displayed shade after each CPU step. The PC tells
you where the CPU was when the display changed. The write that set up
the change happened earlier. **Current layers** reconstructs the dot
from the present tile bytes, sprites, scroll and window origin
`(WX − 7, WY)`. Mid-frame changes can make this reconstruction differ
from the last scan, especially if the game switched the window on and
off. When the shades differ, **LCD** shows the stored shade and **now**
shows the reconstruction.

The three panels also work independently beside **Disassembly**.
Hover over a tile or a map cell to preview it, click to keep it selected
and move the selection with the arrow keys. With **Inspect pixel** off
and **Tiles** visible, hovering over the paused screen previews the
background or window pattern under the pointer.

- **Tiles** shows all 384 physical patterns. **Raw** shows the colour
  numbers in order. **BGP**, **OBP0** and **OBP1** apply the four shade
  choices in the corresponding register. Click any row byte to open Memory.
- **Tile map** follows the background or window selection, or stays at
  `$9800` or `$9C00`. The outline follows the scrolling background across
  both edges. Each cell shows how its signed or unsigned number selects
  a physical tile.
- **Sprites** shows all 40 OAM entries with their flips, palette and
  transparent dots. **On screen only** checks whether the rectangle
  intersects the screen. A sprite can still be hidden by another layer
  or miss the ten slots for a line. Green marks entries selected by the
  LCD search. Click a coordinate or the flags to inspect its byte in Memory.

## Two players on one cable

Load the same *Tetris* revision as above. At cartridge entry choose
**Link two** in Execution. If you have already run the cartridge,
choose **Power on** first. The laboratory uses two independent consoles,
each starting with the same game unless you selected another cartridge
for P2. Each player keeps a separate battery save. The debugger and
speaker follow P1. The cable inspector observes both players.

Try **Prepare match** in the walkthrough. Both games offer `$55`
and wait for a clock at the title screen. Pressing Right and then
Start on just the first Game Boy makes it supply the clock. At
38,782,516 T-cycles it has sent `$29` and received `$55`. The other
Game Boy now holds `$29`. The game itself negotiates the match.

The following table drives the demonstration. Each row describes
the buttons held from that VBlank until the next row. Both inputs
use the first LCD as their time reference. A dash releases all buttons.

| P1 VBlank | Player 1 | Player 2 | Pause |
| --- | --- | --- | --- |
| 520 | Right | — | — |
| 523 | — | — | — |
| 540 | Start | — | — |
| 543 | — | — | — |
| 570 | Start | — | — |
| 573 | — | — | — |
| 600 | Start | — | — |
| 603 | — | — | — |
| 640 | — | — | Half a byte |
| 740 | Left | Right | — |
| 743 | — | — | — |
| 750 | — | — | Both pieces moved |

**Save a checkpoint at Half a byte.** At 46,293,412 T-cycles both
shift registers have seen four bits. SB reads `$80` and `$01`.
Try **Next bit** four times to follow the rest of the transfer.
Restore the checkpoint and choose **Move both**. Watch the four
blocks on the left screen move eight dots left and those on the right
move eight dots right. Reload, restore and repeat. Both screens
should match their own first run.

For manual play, focus either screen and use the arrow keys, Z / X,
Shift and Enter for player one. Player two uses W A S D, C / V, Q
and E for directions, B / A, Select and Start respectively. Both
sets of on-screen buttons work too. Pause releases live input.

### How the clocks meet

An LCD can stop while a game prepares a picture. Matching VBlank
counts would let one machine run ahead. The [link](link.ts) instead
runs both SM83s against the same 4,194,304 Hz time base. At each
scheduled shift the first CPU waits **inside its instruction** for
the second to reach the same four-clock cycle. The cable samples
both outputs and delivers one bit to each receiver before either
CPU continues. Between shifts the CPUs can finish different instructions. Their displayed instruction clocks can differ
by up to 20 T-cycles. That difference does not accumulate.

The checkpoint contains both clocks, half-bit latches, bit counts,
data registers, interrupt requests and scheduled presses. The cable
has no hidden byte queue. At the second stop both clocks read
54,018,052 even though the second LCD is one frame behind.

## Trading over the cable

With **Link two** selected, use **P1** and **P2** in Cartridge to
choose each player's image and save. P2 initially uses P1's ROM.
Loading a different cartridge or importing RAM starts both machines
from cartridge entry. Each slot remembers its own battery by cartridge
digest. Importing two different saves for the same game is safe.
Leave **Use this save** alone to experiment without replacing the
stored game. **Export .sav** always exports the selected player's RAM.

Open **Serial history** under the two screens. One row follows eight
pulses of the clock source. P1 and P2 show the bits each player *sent*.
The two consoles sample each other simultaneously, so one side can
receive a command while it is still sending the previous response.
**Next byte** finishes the current byte or waits for the next one.
The newest 1,024 exchanges, including a partial byte, travel with a
paired checkpoint.

### Two trainers at the counter

The walkthrough uses two local copies of Pokémon Red with SHA-256
`5ca7ba01642a3b27b0cc0b5349b52792795b62d3ed977e98a09390659af96b7b`.
It expects the [prepared saves](../../../docs/machines/game-boy.md#13-trade-between-two-trainers)
for RED and ASH, in that order. Both are in the Viridian Pokémon
Center at (11,3), facing away from the Cable Club attendant after
Continue. RED has Charmander and ASH has Squirtle.

When paused, compare the first Pokémon in each player's party with
the battery copy. The two records have the same layout. The lab checks
the entire record, including unused slots, moves and original trainers.

| Party in RAM | Save offset | Bytes | First species | First level | First trainer ID |
| --- | --- | --- | --- | --- | --- |
| `$D163` | `$2F2C` | 404 | `+$08` | `+$29` | `+$14` |

A species byte of `$B0` means Charmander and `$B1` means Squirtle.
The trainer ID uses two bytes, high byte first. It travels with the
Pokémon, so RED should receive a starter with ASH's ID (`$5678`)
and ASH should receive one with RED's (`$9434`).

The two players face the counter. RED speaks first and supplies the
clock. The first exchange sends `$01` from RED and `$02` from ASH.
Both games ask to save. Choose Trade Center, face the other trainer
and press A. Before either trainer offers a Pokémon, each game sends
its party to the other so both can display the two lists.

The laboratory reads these presses from the table. Each number in the
first column is a P1 VBlank count. Release each button after the stated
number of frames. A dash leaves that joypad alone.

| Press at P1 VBlank | P1 | P2 | Frames held |
| --- | --- | --- | --- |
| 80, 168, 256, 324, 382, 440, 498 | Start | Start | 8 |
| 556, 714, 842 | A | A | 8 |
| 1050 | Up | Up | 5 |
| 1075 | A | — | 7 |
| 1100 | — | A | 7 |
| 1237, 1273, 1309, 1345, 1381, 1417, 1453, 1489, 1525, 1561, 1597, 1633, 1669, 1705 | A | A | 6 |
| 1741 | Right | Left | 9 |
| 1790, 2177 | A | A | 7 |
| 2254 | Right | Right | 6 |
| 2275, 2422, 2549, 2636 | A | A | 7 |

Pause at each of the following points. When a press starts on the
same frame as a pause, it belongs to the next step.

| Trade step | Stop at P1 VBlank | What to inspect |
| --- | --- | --- |
| Continue both games | 1050 | Check both trainers at the counter. After a fresh boot inspect the parties here. |
| Exchange parties | 1991 | Save a checkpoint at the half-byte stop. Use Next byte in Serial history to finish the R in CHARMANDER. |
| Offer both starters | 2636 | Both games ask for confirmation. Each trainer still has the original party. |
| Confirm trade | 4043 | The parties have changed in RAM. The battery saves still contain the original Pokémon. |
| Finish trade | 5753 | Check the swapped party lists. Export each player's save before powering on. |

At frame 1,991 look back in Serial history for `$B0` (Charmander) and
`$B1` (Squirtle). The species arrive one byte apart. The current row
shows the prefixes `1001` and `0101`. **Next byte** completes `$91`
and `$50` at 142,135,860 T-cycles. Restore the checkpoint and repeat.
After confirmation the cartridge changes the party in work RAM. Let
the entire animation finish so that the game also saves the party.

## What this machine models

Verify the local image with `const cartridge = await GameBoyImage.verify(bytes, sha256)`
and pass it to `createSm83GameBoy({ cartridge })`. Use
`machine.cartridge.batteryBytes(savedAt)` to export a battery save and
`machine.cartridge.loadBattery(bytes, now)` before the first step of a
fresh machine. Both timestamps are Unix seconds. Omit them to transfer
the saved counters without advancing time. Volatile RAM starts at zero.

Use `stepGameBoy(machine)` to run one instruction, interrupt entry or
idle step with peripherals. The generated machine's bare `step()` advances
the CPU and its clock alone. The [runtime](runtime.ts) connects physical
memory to the controller, positions stack accesses and advances one
machine cycle at a time. An optional observer receives each completed
DMA byte with its clock and both addresses. To collect audio, call
`stepGameBoy(machine, onTransfer, onSample)`. The third argument
receives normalized left and right samples at 65,536 Hz. Either
observer can be `undefined` without affecting machine state.

Pass the complete set of held switches to `setGameBoyButtons(machine,
["Left"])`. An empty list releases them. `machine.chip.frame()` counts
VBlanks, including those that arrive while interrupts are disabled.
[Read the screen](display.ts) with `renderGameBoyScreen(machine)` to
get a detached array of 23,040 shades in reading order. To save and
restore, pass `machine.snapshot()` as the second argument to
`createSm83GameBoy({ cartridge }, snapshot)`.

The [headless model](../../../docs/machines/game-boy.md) draws each
line at the end of pixel transfer. It uses the tile bytes, palettes
and selected sprite attributes at that point. It does not simulate
the pixel FIFO, mid-line register effects, the first blank picture
after LCD startup, OAM corruption or conflicts between DMA and sprite
search. The window uses the ordinary WX offset, without special edge
glitches. Joypad lines settle immediately. Interrupts are sampled at
instruction boundaries, with the stack write exception described above.
The link assumes one clock source and ideal, delay-free wires. If a
DIV write forces an early shift during a simultaneous access on the
other CPU, that side's pins can be sampled up to one instruction away.

Unmapped reads give `$FF`. Writes to unmapped
addresses and to ROM-only cartridges have no effect. The socket supports
the monochrome console with types `$00–$03`, `$05–$06`, `$0F–$13` and
`$19–$1E`. A `.gbc` file works when its cartridge also supports the
original Game Boy. The [Game Boy Color](game-boy-color.md) shares this
socket design and adds a mode for Color-only games.

[joy]: https://gbdev.io/pandocs/Joypad_Input.html
[maps]: https://gbdev.io/pandocs/Tile_Maps.html
[tiles]: https://gbdev.io/pandocs/Tile_Data.html
[objects]: https://gbdev.io/pandocs/OAM.html
[palettes]: https://gbdev.io/pandocs/Palettes.html
[acid]: https://github.com/mattcurrie/dmg-acid2#guide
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
