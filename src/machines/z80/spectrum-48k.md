# Sinclair ZX Spectrum 48K

Look at the bottom of the screen just after power-on. The little copyright
sign in **© 1982 Sinclair Research Ltd** is eight dots wide. The Z80 has
copied its shape from the ROM into RAM. To see the sign, we need to follow
two paths through the same memory, one for writing the dots and one for
turning them into a picture.

## The board at power-on

The UK 48K Spectrum fits all its memory into the Z80's 16-bit address
space. The bottom 16 KiB hold Sinclair's ROM, including BASIC and the
character shapes. The next 16 KiB are shared with the uncommitted logic
array (ULA). The remaining 32 KiB take the machine to its full 48 KiB of
RAM. The [service manual][service] describes the two groups of RAM chips.
They form one continuous region in this model.

| CPU address | Contents |
| --- | --- |
| `$0000–$3FFF` | Read-only firmware, with the reset entry at `$0000` |
| `$4000–$57FF` | 6,144 bytes of dots |
| `$5800–$5AFF` | 768 colour attributes |
| `$5B00–$FFFF` | Remaining RAM, including the system variables, BASIC program and stack |

```machine
components {
    firmware = rom 4000
    ram = ram C000
    ula = spectrum-ula
    joystick = kempston
}

image firmware external sha256 d55daa439b673b0e3f5897f99ac37ecb45f974d1862b4dadb85dec34af99cb42

map 10000 {
    0000 = firmware
    4000 = ram
    unmapped = FF
}
```

Construction starts with zeroed RAM, both register banks clear, interrupts
disabled and no keys held. These are repeatable starting conditions for
the model. The real ROM tests RAM for itself. Resetting the CPU leaves
the RAM and ULA alone. Construct a fresh machine for another power-on.
Only the identity of the external ROM travels with a checkpoint.

```machine
cpu z80 {
    A = 00  B = 00  C = 00  D = 00  E = 00  H = 00  L = 00
    flags { S = 0  Z = 0  Y = 0  H = 0  X = 0  PV = 0  N = 0  C = 0 }
    alternate {
        A = 00  B = 00  C = 00  D = 00  E = 00  H = 00  L = 00
        flags { S = 0  Z = 0  Y = 0  H = 0  X = 0  PV = 0  N = 0  C = 0 }
    }
    IX = 0000  IY = 0000  PC = 0000  SP = 0000  WZ = 0000
    I = 00  R = 00  IM = 0
    interruptDeferred = false  nmiDeferred = false
    iff1 = false  iff2 = false  halted = false
}

clock cpu 3.5 MHz
reset { cpu }
```

## Why port FE has so many names

The seventh instruction of the boot is `OUT ($FE),A`. With 7 in A, the Z80
places `$07FE` on its address lines and `$07` on its data lines. The ULA
only checks that A0 is low. Writing to `$0700` has the same effect. On a
read, the upper eight address lines also select keyboard switches.

An optional [Kempston interface][kempston] gives a joystick its own
port. We model the common `IN 31` address, matching the low byte
`$1F` whatever the high byte. The five switches are active high.
Right contributes 1, left 2, down 4, up 8 and fire 16. A centred
stick reads zero. With the interface unplugged, the same instruction
can pick up a byte on the [floating bus](#reading-the-floating-bus).

```machine
ports {
    in  0000 mask 0001 = ula high
    in  001F mask 00FF = joystick 00
    out 0000 mask 0001 = ula 00
    unmapped = FF
}
```

An even port selects the same five output bits whatever the high byte.
The bottom three are blue, red and green in order from bit 0, so 7 gives
us a white border. Bits 3 and 4 drive MIC and the speaker. The laboratory
plays [the speaker](#hearing-the-speaker) from bit 4 and records
[cassette pulses](#the-cassette-sockets) from bit 3.

```device
device "spectrum-ula"

state {
  register OUTPUT: 8
  array KEYS: 8[8]
  latch PLAYING
  latch SIGNAL
}

action powerOn "Clear the latch and release every switch" {
  OUTPUT <- u8(0)
  KEYS[] <- u8(0)
  PLAYING <- 0
  SIGNAL <- 0
}

source validState "Only five output bits are connected" : flag {
  value = register OUTPUT
  return lessThan(value, u8($20), unsigned)
}

source writeOutput "Latch border, MIC and speaker together" (value: 8): flag {
  OUTPUT <- and(value, u8($1F))
  return 1
}

source border "The colour currently in the border latch" : 8 {
  value = register OUTPUT
  return and(value, u8(7))
}

source mic "Cassette output level" : flag {
  value = register OUTPUT
  return bit(value, 3)
}

source speaker "Speaker drive level" : flag {
  value = register OUTPUT
  return bit(value, 4)
}
```

## Reading the keyboard

Each zero in the high byte selects one half-row of five keys. A pressed
switch pulls its column low. For example, P and Symbol Shift are on
different half-rows. Reading `$5FFE` selects both. Holding both keys pulls
D0 and D1 low together. With the white border value still latched, the
result is `$BC` instead of `$BF`.

The input to each half-row is a mask of pressed switches, with D0–D4
connected. Rows 0–7 correspond to A8–A15. Bits 5 and 7 of the result read
high. With no cassette connected we approximate the settled Issue 3 EAR
input on bit 6 from output bit 4, as described in the
[48K technical reference][hardware].

```device
action setKeys "Supply the pressed switches on one half-row" (row: 3, pressed: 8) {
  KEYS[row] <- pressed
}

source columns "Unselected rows leave all columns high" (row: 3, unselected: flag): 8 {
  keys = array KEYS[row]
  return select(unselected, u8($1F), xor(and(keys, u8($1F)), u8($1F)))
}

action setTape "Connect the player and supply the current pulse level" (playing: flag, high: flag) {
  PLAYING <- playing
  SIGNAL <- high
}

source ear "The player drives EAR during playback" : flag {
  playing = latch PLAYING
  signal = latch SIGNAL
  speaker = source speaker()
  return or(and(playing, signal), and(not(playing), speaker))
}

source readInput "Combine the selected rows with EAR and the two high bits" (rows: 8): 8 {
  a8 = source columns(u3(0), bit(rows, 0))
  a9 = source columns(u3(1), bit(rows, 1))
  a10 = source columns(u3(2), bit(rows, 2))
  a11 = source columns(u3(3), bit(rows, 3))
  a12 = source columns(u3(4), bit(rows, 4))
  a13 = source columns(u3(5), bit(rows, 5))
  a14 = source columns(u3(6), bit(rows, 6))
  a15 = source columns(u3(7), bit(rows, 7))
  left = and(and(a8, a9), and(a10, a11))
  right = and(and(a12, a13), and(a14, a15))
  ear = source ear()
  return or(and(left, right), select(ear, u8($E0), u8($A0)))
}
```

## The cassette sockets

The recorder has no connection to RAM. To save one bit the ROM switches
MIC twice. To load it the ROM keeps reading bit 6 of port FE and counts
how long it takes EAR to change twice. The keyboard still works on those
same reads, so the ROM can also test for BREAK.

The [standard tape format][tape] starts each block with a pilot tone.
A long train of equal pulses gives the loader time to find the signal.
Two short pulses mark the change to data. A pair of short data pulses
means zero, a pair twice as long means one. The most significant bit
comes first. These timings in T-states describe the ROM's convention
at the ULA pins. The ULA itself has no byte decoder.

```device
source pilotPulses "The flag byte selects a long or short pilot" (first: 8): 16 {
  return select(bit(first, 7), u16(3223), u16(8063))
}

source pilotClocks "One half-period of the pilot tone" : 16 {
  return u16(2168)
}

source syncClocks "Two unequal pulses mark the end of the pilot" (second: flag): 16 {
  return select(second, u16(735), u16(667))
}

source bitClocks "Each bit takes two pulses of this length" (one: flag): 16 {
  return select(one, u16(1710), u16(855))
}
```

The laboratory samples EAR at the start of an instruction and records
MIC changes at the end. Its external recorder recognises standard pulses
and stores complete blocks in [TAP format][tap]. Each starts with a
little-endian length counting the flag, payload and checksum. Playback
regenerates the pulses with a tenth of a second of initial silence and
one second between blocks. The ROM checks the checksum itself.

Some programs replace the ROM reader as soon as the first few blocks
have loaded. A [TZX recording][tzx] can describe the faster pulses and
the pauses such a program expects. The deck plays three kinds of data
block from TZX 1.x.

| Block | How the deck produces the signal |
| --- | --- |
| Standard speed (`$10`) | Use the ROM timings above and the pause specified in the file. |
| Turbo speed (`$11`) | Read the pilot count and the lengths of the pilot, sync and data pulses from the file. |
| Pure data (`$14`) | Start directly with the first bit, using the supplied pulse lengths. |

The last byte of a turbo or pure data block can end after just its
first few bits. A zero pause joins two blocks without a break in the
signal. In particular, a pure data block can continue a turbo block
without giving the reader another pilot tone to lock on to.

The deck skips group markers, descriptions and archive information.
It rejects other block types, including loops and direct recordings.
Export preserves the original TZX bytes. New recordings use TAP.
The model does not simulate the analogue behaviour of the sockets.

## When the keyboard gets read

The ULA asserts INT at the start of each PAL frame. A line lasts 224
Z80 clock periods (T-states), and there are 312 lines. That gives 69,888
T-states per frame, about 50.08 frames per second at 3.5 MHz. The pulse
lasts only the first 32 T-states. See the [48K timing reference][hardware].

```device
source lineClocks "One PAL line in Z80 T-states" : 16 {
  return u16(224)
}

source frameClocks "One PAL frame in Z80 T-states" : 32 {
  line = source lineClocks()
  return multiply(line, u16(312))
}

source interruptActive "INT is low for the first 32 T-states of a frame" (phase: 32): flag {
  return lessThan(phase, u32(32), unsigned)
}

source interruptByte "No peripheral drives the acknowledge bus" : 8 {
  return u8($FF)
}
```

At each instruction boundary, divide the elapsed clock count by the
frame length. The quotient gives the frame for FLASH and the remainder
gives the phase for INT. An instruction that ends three clocks into a
new frame leaves only 29 clocks of the pulse. A masked pulse expires
even if the CPU never accepts it. The same calculation works after a
checkpoint restore and while the CPU is halted.

In interrupt mode 1 an accepted request takes 13 T-states and passes
control to `$0038`. The [ROM interrupt routine][interrupt] increments
the three-byte FRAMES counter at `$5C78` and calls the keyboard scanner.
The instruction at `$0296` reads each half-row in turn. Here are the
switches in order from D0 to D4.

| Port | D0 | D1 | D2 | D3 | D4 |
| --- | --- | --- | --- | --- | --- |
| `$FEFE` | Caps Shift | Z | X | C | V |
| `$FDFE` | A | S | D | F | G |
| `$FBFE` | Q | W | E | R | T |
| `$F7FE` | 1 | 2 | 3 | 4 | 5 |
| `$EFFE` | 0 | 9 | 8 | 7 | 6 |
| `$DFFE` | P | O | I | U | Y |
| `$BFFE` | Enter | L | K | J | H |
| `$7FFE` | Space | Symbol Shift | M | N | B |

## When the ULA needs RAM first

The Z80 and the ULA share the **whole** lower bank of RAM. A program
writing to `$7000` competes with the display just as a program writing
to `$4000` does. The ULA has to deliver the next dots on time. If the
Z80 asks for this bank while the ULA needs it, the ULA holds up the
processor clock.

Count from zero at the start of the frame. The first request comes
one T-state before line 64, at `64 × 224 − 1 = 14,335`. Take that as
the origin for the following 192 display rows. On each row, the first
128 T-states contain sixteen groups of eight. For the other 96 T-states
the processor has the bank to itself.

| Frame T-state | 14,335 | 14,336 | 14,337 | 14,338 | 14,339 | 14,340 | 14,341 | 14,342 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Extra T-states | 6 | 5 | 4 | 3 | 2 | 1 | 0 | 0 |

```device
source pictureStart "Top left of the picture, 64 lines after INT" : 32 {
  line = source lineClocks()
  return multiply(u16(64), line)
}

source contentionStart "One clock before the first display line" : 32 {
  first = source pictureStart()
  return subtract(first, u32(1))
}

source sharedBank "A15 low and A14 high select the lower RAM bank" (address: 16): flag {
  return equal(and(address, u16($C000)), u16($4000))
}

source displayDelay "Clocks until the ULA finishes fetching display data" (row: 16, column: 16): 8 {
  active: flag = and(lessThan(row, u16(192), unsigned), lessThan(column, u16(128), unsigned))
  slot = truncate(and(column, u16(7)), 8)
  busy: flag = and(active, lessThan(slot, u8(6), unsigned))
  return select(busy, subtract(u8(6), slot), u8(0))
}

source memoryDelay "Wait for the ULA to release the lower RAM bank" (address: 16, row: 16, column: 16): 8 {
  shared = source sharedBank(address)
  delay = source displayDelay(row, column)
  return select(shared, delay, u8(0))
}
```

Look at the address lines at the **start of each cycle**. For example,
let `LD A,(HL)` start at `$6000` with HL pointing to `$4000` at T-state
14,335. The opcode fetch waits six clocks, then takes four. The data
read therefore starts at 14,345, in slot 2 of the next group. It waits
four more clocks, then takes three. The instruction takes **17 T-states**
instead of seven.

The address lines also matter during [internal cycles][contention].
For example, `INC (HL)` holds HL on the bus for one clock between its
read and write. The ULA can delay that clock too. The machine follows
the Z80's recorded transfers and accounts for these holds without
reading memory again. The ULA issues interrupts during the top border,
outside the contention window.

## When a port has to wait

The Z80 spends four clocks on a port transfer. Two parts of the
[port address][io-contention] determine which of those clocks can wait.
On the first clock, the ULA sees the same high address lines as it
would for a memory access. On an even port, A0 selects the ULA itself.
It can delay the second clock, then lets the last two through. On an
odd port, the high address lines matter on all four clocks.

| Port | Example | Clocks that check for a delay |
| --- | --- | --- |
| Even, outside `$4000–$7FFF` | `$1FFE` | 2 |
| Even, inside | `$7FFE` | 1, 2 |
| Odd, outside | `$FFFD` | None |
| Odd, inside | `$40FF` | 1, 2, 3, 4 |

```device
source portDelay "Check the display before this clock of an IN or OUT" (port: 16, clock: 3, row: 16, column: 16): 8 {
  shared = source sharedBank(port)
  first: flag = equal(clock, u3(1))
  second: flag = equal(clock, u3(2))
  odd: flag = bit(port, 0)
  bankCheck: flag = and(shared, or(first, odd))
  ulaCheck: flag = and(not(odd), second)
  delay = source displayDelay(row, column)
  return select(or(bankCheck, ulaCheck), delay, u8(0))
}
```

For example, start a read of `$40FF` at frame T-state 14,335. Clock 1
waits six T-states. Clock 2 starts at 14,342 and goes straight through.
Clock 3 now falls at 14,343 and waits another six. Clock 4 samples
the [floating bus](#reading-the-floating-bus) at 14,350 and completes
the transfer in a total of 16 T-states.

## Painting the border

The ULA sends two dots to the television per T-state. Each line starts
with 128 T-states of picture, followed by 24 of right border, 48 for
retrace and 24 of left border for the **next** line. Above and below
the picture, the border colour fills the picture interval too.

The latch can change partway along a line. The [48K measurements][hardware]
place an `OUT` ending at T-state 14,339 through 14,342 in the first
eight-dot group of the picture. The next group starts at 14,343.
This gives us a four-clock step and a phase of three relative to
the picture origin at 14,336. Ink and paper hide the border here,
but we can see the same timing one line higher.

```device
source borderGroupClocks "Eight border dots at two dots per T-state" : 16 {
  return u16(4)
}

source borderPhase "First OUT completion in group zero, relative to INT" : 16 {
  return u16(3)
}
```

For example, start `OUT ($FE),A` at 14,104 with A set to 2. It finishes
11 clocks later at 14,115, exactly one line before 14,339. The first
red group begins above the left edge of the picture. Start four clocks
later and the red begins eight dots further right. Count any memory
or port waits up to the end of the output cycle. The extra clocks
that let `OTIR` repeat come **after** the colour change.

The laboratory keeps the last colour scanned at each position. Pause
mid-frame and the beam has replaced only the groups it has reached.
A checkpoint preserves the rest from the previous sweep. The visible
crop includes 32 border dots on either side and 24 lines above and
below the picture, giving 320 × 240 dots.

## Finding a row of dots

The picture has 192 scan lines of 256 dots each. The ULA reads 32 bytes
per line, leftmost dot first in bit 7. Divide the picture into thirds
of 64 lines each. Within a third, memory holds the first scan line of
each character row, then the second scan line of each, and so on.

| Scan line | First byte | What begins here |
| --- | --- | --- |
| 0 | `$4000` | Top of the first character row |
| 1 | `$4100` | Second line of the same characters |
| 8 | `$4020` | Top of the next character row |
| 64 | `$4800` | Start of the middle third |
| 184 | `$50E0` | Top of the copyright sign |

The following views give offsets into physical RAM, whose first byte
appears at `$4000` on the CPU bus. Each of the 32 columns of an eight-line
character row shares a single attribute down those eight lines. The
attributes follow the bitmap in ordinary left-to-right, top-to-bottom order.

```device
source bitmapRow "Interleave the three parts of the scan line number" (y: 8): 16 {
  third = shiftBits(extend(and(y, u8($C0)), 16), left, 5)
  line = shiftBits(extend(and(y, u8($07)), 16), left, 8)
  row = shiftBits(extend(and(y, u8($38)), 16), left, 2)
  return or(third, or(line, row))
}

source attributeRow "Each group of eight lines shares 32 attributes" (y: 8): 16 {
  row = extend(shiftBits(y, right, 3), 16)
  return add(u16($1800), shiftBits(row, left, 5))
}
```

## Reading the floating bus

What does `IN A,($FF)` read when the machine has nothing plugged in?
An odd port leaves the keyboard and EAR disconnected. Resistors link
the processor's data lines to the ULA's RAM bus. While the ULA is
fetching the picture, the Z80 can pick up the byte on those lines.
Between fetches the lines float high, giving the `FF` in the
[port map](#why-port-fe-has-so-many-names). A direct read of the
port map gives that default. The board's `stepSpectrum` supplies
the timed sample when the processor executes an input instruction.

Count T-states from the falling edge of INT. We use the [48K fetch
timing in Fuse][floating] and sample on the [last clock of the port
read][port-read]. The first bitmap byte appears at 14,338, three
clocks after contention begins. Here is one complete eight-clock
group, followed by the start of the next.

| Frame T-state | On the bus | RAM address |
| ---: | --- | --- |
| 14,338 | Bitmap, column 0 | `$4000` |
| 14,339 | Attribute, column 0 | `$5800` |
| 14,340 | Bitmap, column 1 | `$4001` |
| 14,341 | Attribute, column 1 | `$5801` |
| 14,342–14,345 | Idle | — |
| 14,346 | Bitmap, column 2 | `$4002` |

Each group supplies two character columns. Clock bit 2 separates the
four idle clocks from the four fetches. Bit 1 picks the second column
of the pair and bit 0 selects its attribute. Sixteen groups supply a
row. The next row starts 224 clocks later at `$4100`, sharing the
first row's attributes. Zero below means no RAM address is driven.

```device
source fetchStart "First bitmap byte on the bus after INT" : 32 {
  first = source pictureStart()
  return add(first, u32(2))
}

source fetchAddress "Display byte on the bus, or zero when idle" (row: 16, clock: 16): 16 {
  active: flag = and(lessThan(row, u16(192), unsigned), lessThan(clock, u16(128), unsigned))
  fetching: flag = and(active, not(bit(clock, 2)))
  pair = shiftBits(clock, right, 3)
  column = add(shiftBits(pair, left, 1), select(bit(clock, 1), u16(1), u16(0)))
  bitmap = source bitmapRow(truncate(row, 8))
  attributes = source attributeRow(truncate(row, 8))
  base = select(bit(clock, 0), attributes, bitmap)
  address = add(u16($4000), add(base, column))
  return select(fetching, address, u16(0))
}
```

In the absence of waits, start `IN A,($FF)` at 14,328. Four clocks
fetch the opcode and three read the operand. The port occupies four
more, so the Z80 samples `$4000` at 14,338 and finishes at 14,339.
Now try a port such as `$40FF` with **RAM + I/O** enabled. The ULA
can delay the input long enough to expose a different byte.

### Catching a fetch from BASIC

Start with **Nominal** timing and use **Run to stop** in Walkthrough
to reach **Copyright screen**. In **ULA**, choose **Queue IN loop**.
The keyboard types this direct command when the processor runs.

```basic
FOR n=1 TO 20: PRINT IN 255: NEXT n
```

Choose **Next floating read**. At `$34A8` the ROM executes `IN A,(C)`
with BC = `$00FF`. On the first visit the bus is idle. A holds `$FF`
and BASIC will print 255 when you continue. **Bus now** shows the
current clock. The line below keeps the byte actually read, even if
the ULA has already moved on.

Tick **Skip idle** and choose **Next floating read** again. The fourth
visit catches attribute `$588F` at frame T-state 21,789. Select the
address to open Memory. The byte is `$38`, white paper and black ink,
so BASIC will print 56. Save a checkpoint here. The next two stops
catch another attribute and then bitmap byte `$4ED6` at 40,858.
That byte is zero. Restore the checkpoint and repeat the two stops,
or choose **Run** to finish the twenty lines.

The loop depends on the clock at which you start typing. With **RAM +
I/O** set from power-on the first attribute is `$5ADF` on visit three.
The timing choice changes when we sample the same display schedule.

## Ink, paper and flashing colours

A set bit normally selects ink, a clear bit paper. Bits 0–2 of the
attribute specify ink and bits 3–5 specify paper in the same colour
order as the border. BRIGHT (bit 6) affects both. Black has only one
intensity. The returned palette index uses bit 3 for bright colours.

FLASH (bit 7) exchanges ink and paper every 16 frames. Try `$80` at
`$4000` and `$CA` at `$5800`. The top left dot is bright red and its
neighbour bright blue. At frame 16 they trade places without either
byte changing. At frame 32 the original colours return.

```device
source colour "Select ink or paper and apply the shared brightness" (attribute: 8, dot: flag, frame: 32): 8 {
  flash: flag = and(bit(attribute, 7), bit(frame, 4))
  ink = and(attribute, u8(7))
  paper = and(shiftBits(attribute, right, 3), u8(7))
  base = select(xor(dot, flash), ink, paper)
  bright: flag = and(bit(attribute, 6), not(zero(base)))
  return select(bright, or(base, u8(8)), base)
}

interface SpectrumUla {
  size 256
  initialize powerOn
  reset powerOn
  validate validState
  read * readInput
  write 0 writeOutput
  input setKeys
  input setTape
  view ear
  view pilotPulses
  view pilotClocks
  view syncClocks
  view bitClocks
  view border
  view mic
  view speaker
  view lineClocks
  view frameClocks
  view pictureStart
  view borderGroupClocks
  view borderPhase
  view interruptActive
  view interruptByte
  view contentionStart
  view memoryDelay
  view portDelay
  view bitmapRow
  view attributeRow
  view fetchStart
  view fetchAddress
  view colour
}
```

## Two colours in one cell

How can an empty character cell be white at the top and bright cyan
at the bottom? It has just one attribute byte, but the ULA reads it
**eight times**, once for each scan line. A single store between the
fourth and fifth reads can split the cell in half.

The laboratory uses the [floating bus schedule](#reading-the-floating-bus)
for the picture too. The bitmap fetch holds the shape of eight dots.
When the attribute fetch completes, the model paints those dots together,
using the FLASH phase of that sweep. A CPU store finishing at T is
available to a fetch starting at T. Each store has its own completion
time, including any waits, even when one instruction writes two bytes.
This models the fetches at T-state resolution and the display in groups
of eight dots. It omits the individual shifts to the television.

1. Choose **Nominal** timing, then **Fresh power-on**. In **Walkthrough**
   run to **Copyright screen**. Queue **POKE 22956,104** and choose
   **Run to stop**. These keystrokes need to start at this exact stop.
2. The ROM has written `$68` to `$59AC`, the attribute for x = 96–103,
   y = 104–111. The whole cell is still white. Choose **Inspect pixel**
   and select (96,108). The picture still uses `$38`. Follow the address
   to Memory to see what the ULA will read next.
3. Choose **Run until this pixel changes**. One bright cyan stripe
   appears. Save a checkpoint called **First cyan row**.
4. Select (96,111) and run until that dot changes. Use the arrow keys
   on the paused screen to compare (96,107) and (96,108). Both link to
   the same RAM byte. Restore **First cyan row** and repeat the stop.
   Continue to the next sweep to see the whole cell turn bright cyan.

| POKE stop | ROM PC | Test | Value | What to look for |
| --- | --- | --- | --- | --- |
| Change the paper | `$1E83` | Write `$59AC` | `$68` | Inspect (96,108) and run until it changes. Save here, then try (96,111) to see the split cell. |

| Frame 147 T-state | Event | Attribute |
| ---: | --- | --- |
| 38,355 | ULA reads row 107 | `$38` white paper |
| 38,372 | Z80 finishes `LD (BC),A` | `$68` in RAM |
| 38,579 | ULA reads row 108 | `$68` bright cyan paper |
| 39,251 | ULA reads row 111 | `$68` bright cyan paper |

A checkpoint keeps the last pair of bytes for every group, including
those still visible from the preceding sweep. Between the two fetches
it also keeps the pending bitmap byte. Older checkpoints start with
the picture reconstructed from RAM.

## The first screen

Watch the ROM write `$02` to `$FFFF` at `$11DC` as it tests the top of
memory. By the first visit to `$15D4` it has set RAMTOP to `$FF57` and
written the copyright line to RAM. At this stop the beam can still be
catching up. Look at `$50E0`, then `$51E0`, through `$57E0`.
These eight bytes are the shape of the copyright sign from `$3FF8–$3FFF`
in ROM. Its attribute at `$5AE0` is `$38`, black ink on white paper.

## Getting 42 onto the screen

Press **P**. In keyword mode that single switch enters the entire
`PRINT` token. Release it and press **6**, then **Symbol Shift + B**
together for multiplication, **7**, and finally **Enter**. In the
multiplication chord, two switches in the same half-row pull D1 and
D4 low. The ROM reads `$AD` at `$7FFE`.

The ROM evaluates `PRINT 6*7` and draws **42** at the top left. The
line at the bottom reads `0 OK, 0:1`. Look at dot (4,1) of the 4.
Bit 3 of the byte at `$4100` is set and the attribute at `$5800` is
`$38`, giving black ink on white paper.

The model offers nominal Z80 timing, RAM contention alone, or RAM and
I/O contention together. All three use the same beam timing for the
border and the [active picture](#two-colours-in-one-cell). Keyboard
ghosting remains outside the model.

## Using the laboratory

Choose **Load ROM** and select the original 16 KiB UK Spectrum ROM
(`48.rom`). The laboratory verifies the image and remembers it in this
browser. Choose **Run** and wait for the copyright line. The first few
seconds are the ROM testing RAM. The number beside **Border latch**
gives the current colour. The [border](#painting-the-border) itself
shows where the ULA used each colour.

Click the screen and type **P**, **6**, **\***, **7**, **Enter**.
You can also use the pictured keyboard. Select **Symbol Shift** once,
then **B**, for the asterisk. A second tap on the same shift key cancels
it. Both keyboards operate switches. Sinclair BASIC decides when P means
`PRINT` and when it means a letter. Backspace presses Caps Shift with 0.
The host arrows press Caps Shift with 5, 6, 7 or 8. Escape presses Caps
Shift with Space for BREAK.

In **Keyboard**, **Tap** is the default. Each tap closes the switches
for three frames and releases them for
at least three, measured at CPU boundaries. Allow four frames when the
same key could come next so the ROM recognises a second press. Try the
two quotes in `LOAD ""`. Host key repeat is ignored.
Pause freezes delivery. Switching away from the browser window pauses the
machine and releases queued input. **Normal** limits execution to the board
clock. **Unlimited** removes that limit. Neither setting advances the
machine while paused.

For games, choose **Hold** and run the machine. Click the screen to use
your keyboard, or press several pictured keys at once on a touchscreen.
Watch the gold switches in **ULA**. Each stays closed until you let go.
Pausing, leaving the display or switching modes releases live keys.
Only timed taps travel with a checkpoint.

**Kempston** in **Keyboard** plugs in a joystick. While the machine
is running with the display focused, use the arrows and Space, or a
standard gamepad's left stick or D-pad and bottom face button. Watch
**IN 31** change as you press them. The other keys still reach the
keyboard. A checkpoint remembers the connection and centres the stick
on restore. Release a held controller before using it again.

Pause at the copyright line and save a named checkpoint. Run the example,
then pause and restore. The clock, RAM, CPU, ULA and any unfinished taps
return together. A checkpoint records the ROM identity, so keep the same
image loaded. The Z80 panel shows the shared [WZ address latch](../../components/cpus/specifications/z80.md#the-wz-address-latch)
in either bank. Older checkpoints supply zero for a missing WZ and for
missing X and Y flags in both banks. **Reset CPU** retains memory and elapsed time. **Fresh
power-on** starts again with zeroed RAM and the installed ROM.

**Step** advances one instruction, interrupt entry or halted refresh period.
The Z80 panel can show either register bank. Disassembly follows **PC**,
with the previous three instructions above it. Select **MEM** to follow the
address in Memory. Click the circle by an instruction to break just before
it executes. **Watch reads** in Memory catches data reads, including reads
from ROM. It ignores instruction fetches. **Watch writes** catches RAM
stores even when the value stays the same. Both pause after the instruction.
Manage all three lists in **Debugger**. They survive a checkpoint restore.

### Catching the first RAM wait

The laboratory starts with nominal timing, as do the tape examples
below. To try [shared RAM timing](#when-the-ula-needs-ram-first), choose
**Fresh power-on**, open the **ULA** panel and choose **RAM**.
You can change this setting while paused. It survives a fresh power-on,
and restoring a checkpoint restores the timing used to save it.
Earlier checkpoints retain their original nominal or RAM-only timing.

1. Choose **Next wait**. The ROM has been testing memory downwards.
   At `$11DC`, `LD (HL),$02` writes to `$7E4A`. The write starts at
   T-state 14,345 of its frame. Four clocks of waiting bring the
   instruction from 10 to 14 T-states.
2. Save **First wait**. Choose **Next wait** again. At `$11E9`,
   `DEC (HL)` reads `$4000`, holds that address for one internal clock
   and writes the result. The panel lists two delays of five T-states
   each, at 35,472 and 35,480. The write gets through without waiting.
3. Restore **First wait** and repeat. The same instruction should take
   21 T-states again, including both waits.

The stop comes after the instruction. Each entry gives the frame
position just before a delay, the address on the bus and the number of
extra clocks. A **hold** transfers no data and triggers no memory watch.

### Catching a port wait

1. Choose **RAM + I/O** in **ULA**, then **Fresh power-on**. In
   **Walkthrough**, run to **Copyright screen** and save a checkpoint.
2. Choose **Queue PRINT 6*7**. In **ULA**, choose **Next I/O wait**.
   This skips RAM waits. At `$03E1`, the ROM clicks the speaker for P.
   Clock 2 of the write to `$1FFE` starts at frame T-state 17,576.
   Five extra clocks bring the instruction from 11 to 16 T-states.
3. Choose **Next I/O wait** again. At `$1F56`, the ROM reads `$7FFE`.
   Clock 1 waits one T-state at 30,556. Clock 2 goes straight through.
   The instruction takes 12 T-states.
4. Run to the final **PRINT** stop to see **42**. Restore the checkpoint
   and repeat the two stops. This time watch how the high byte of the
   port changes which clocks can wait.

## Following PRINT from the keyboard to the screen

Open **Walkthrough** after a fresh power-on. Choose **Run to stop** for
the copyright screen. Save a checkpoint here, before pressing P. In
**Walkthrough**, choose **Queue PRINT 6*7** and **Run to stop**. The five
taps go through the same switches as the pictured keys. **Next stop**
continues with the remaining taps. To skip ahead, select any later stop
and run to it. These addresses assume an empty BASIC program.

The ROM visits `$15D4` many times. The first and last stops check RAM
on entry so they can tell the blank screen from the result. The second
row of the digit 2 is `$3C` at `$4101`. The **A** test also stops before
execution. **IN**, **Read** and **Write** show the completed transfer.

| PRINT stop | ROM PC | Test | Value | What to look for |
| --- | --- | --- | --- | --- |
| Copyright screen | `$15D4` | RAM `$4101` | `$00` | Save a checkpoint here. Queue an example or open Cassette to try SAVE and LOAD. |
| Scan P | `$0296` | IN `$DFFE` | `$BE` | A13 selects the P half-row. P pulls D0 low. Look at the ULA matrix. |
| Decode PRINT | `$0308` | Write `$5C08` | `$F5` | The interrupt routine puts the PRINT token into LAST_K. |
| Collect the key | `$10B5` | Read `$5C08` | `$F5` | The editor picks up the token after the interrupt. |
| Insert PRINT | `$0F8B` | Write `$5CCC` | `$F5` | One byte in the edit line stands for the entire keyword. |
| Scan Symbol Shift + B | `$0296` | IN `$7FFE` | `$AD` | D1 and D4 go low together to give the multiplication sign. |
| Finish the expression | `$0F8B` | Write `$5CCF` | `$37` | Read from $5CCC. F5 36 2A 37 means PRINT, 6, asterisk, 7. |
| Interpret PRINT | `$007B` | Read `$5CCC` | `$F5` | After Enter the ROM reads the token again to interpret the line. |
| First operand | `$2D82` | Read `$5CE0` | `$06` | The calculator reads the number 6. The character 6 was $36. |
| Second operand | `$2D82` | Read `$5CE5` | `$07` | Each calculator value takes five bytes, so 7 is five bytes further on. |
| Store the product | `$2D97` | Write `$5CE0` | `$2A` | The result replaces the first operand. Here $2A means 42. |
| Print the first digit | `$09F4` | A | `$34` | The print routine receives the character code for 4 in A. |
| Read the glyph | `$0BBA` | Read `$3DA1` | `$08` | XOR combines the second row of the ROM glyph with the blank bitmap byte. |
| Draw the dot | `$0BBC` | Write `$4100` | `$08` | Bit 3 becomes 1 in RAM. The beam has already passed (4,1) on this sweep. |
| Set the colours | `$0C08` | Write `$5800` | `$38` | The ROM writes the same black ink and white paper back to the cell. |
| Back to the editor | `$15D4` | RAM `$4101` | `$3C` | Look for 42. Continue to let the beam finish the report at the bottom. |

Try saving a second checkpoint at **Scan Symbol Shift + B**. In Memory
watch writes to `$5CE0` and run. Why does the debugger stop before the
multiplication? The ROM reuses this part of RAM as it builds the line and
evaluates it. Four stores write zero over zero. Then `LDDR` at `$1661`
writes 7 and `LDIR` at `$33C3` writes 6. Only the seventh store puts 42
there. The **Store the product** stop picks it out by matching the
instruction address and byte. Disable the general watch to try that
shortcut from the same checkpoint.

Restore the copyright checkpoint and try **Next interrupt** in **ULA**. This stops
after the Z80 accepts INT, before the handler increments FRAMES. Compare
the three bytes at `$5C78` with the frame count since power-on. The ROM
counts serviced interrupts and misses pulses while it tests RAM. The
matrix shows switches held now. The highlighted rows show which address
lines were low on the last ULA read.

For a shorter replay, restore the copyright screen, queue the keys and
choose **Inspect pixel** while paused. Select (4,1) or use the arrows to move
one dot at a time. Arm **Watch writes** for the bitmap and the attribute.
Run to the bitmap store at `$0BBC`. Dot (4,1) is still white. Run again
to see `$0C08` write the same colours back. Disable both watches and
choose **Run until this pixel changes**. On the next sweep the ULA
fetches `$08` from `$4100` at T-state 14,562 and `$38` from `$5800` at
14,563. Now the dot is black. The debugger pauses at the first CPU
boundary after the colour change.

## Hearing the speaker

The ULA can hold the speaker high or low. How does one bit make a note?
Try `BEEP 1,0` for one second of middle C. In **Execution**, choose
**Normal** and enable **Sound**. Pause and Unlimited are silent. In
**Walkthrough**, run to **Copyright screen**, choose **Queue BEEP 1,0**
and press **Run**. Listen for the short key clicks before the longer tone.

To enter the same command with the pictured keys, tap **Caps Shift** then
**Symbol Shift**. The two switches close together, putting the editor in
extended mode. Now tap **Symbol Shift** then **Z** for BEEP. Finish with
**1**, **Symbol Shift** then **N** for the comma, **0** and **Enter**.

The ROM uses the same routine at `$03B5` for the clicks and the note.
It disables interrupts so the keyboard scan cannot interrupt the delay
loop. At `$03DF`, `XOR $10` changes just bit 4. At `$03E1`, `OUT ($FE),A`
writes the new level to the ULA. With the white border, A alternates
between `$1F` and `$0F`. Watch the latch in **ULA**. Both values leave the
border white and MIC high.

For the note, the ROM starts with HL = `$066A` and DE = `$0105`. With
nominal timing it spends 6,686 T-states between changes of level. Two
changes make one period, so the frequency is 3,500,000 ÷ 13,372, about
261.74 Hz. DE counts down through zero for 262 periods. The clicks
start with DE = 0 and use a much shorter delay.

Restore a **Nominal** copyright checkpoint, queue the command and use
**Run to stop** and **Next stop** to follow the four stops below. Save a
checkpoint at **Halfway through BEEP**. Run to **Return from BEEP**,
restore, then choose that same return stop and run to it again.

| BEEP stop | ROM PC | Test | Value | What to look for |
| --- | --- | --- | --- | --- |
| Decode BEEP | `$0308` | Write `$5C08` | `$D7` | Extended mode and Symbol Shift + Z give the BEEP token in LAST_K. |
| Start the tone | `$03B5` | DE | `$0105` | The key clicks have finished. Set Normal speed and turn on Sound before continuing. |
| Halfway through BEEP | `$03E3` | DE | `$0082` | The speaker has just gone high. Save a checkpoint here and mark the clock. |
| Return from BEEP | `$1B76` | DE | `$0000` | The speaker is low again. At nominal timing the last part takes 1,745,103 T-states. Run to see the BASIC report. |

Now restore the **RAM + I/O** copyright checkpoint from the
[port experiment](#catching-a-port-wait). Choose **Queue BEEP 1,0**
and **Next I/O wait**. The first delay comes eight transitions into
the note, when `$03E1` writes `$0F` to `$0FFE`. The ULA holds up clock 2
for five T-states. Over the whole note, 163 of the 524 writes have to
wait, adding 429 T-states to the tone routine.

The laboratory treats the level as held until an instruction completes.
Each of the 48,000 samples per second measures the fraction of that
interval spent high. At the halfway stop the current sample has already
spent part of its time low. The checkpoint keeps its accumulated high
time. The machine clock gives the position within the sample, and the
ULA latch gives the next level. Browser playback buffers stay outside
the checkpoint. For older checkpoints that lack the high time, the
laboratory assumes the saved level held for the whole partial sample.

## Saving a program

In **Walkthrough**, run to **Copyright screen** on a fresh machine. Open
**Cassette** beside **Checkpoints**, choose **New blank**, then **Record**.
The recorder listens to MIC. It ignores the clicks made by typing.

Choose **Queue SAVE "a"** in **Walkthrough**. This types the two lines
below, including Enter after each, then presses A at the recorder prompt.
To do it yourself, press P for PRINT and S for SAVE. The quote is
Symbol Shift + P. The filename is a lower-case a.

```text
10 PRINT 6*7
SAVE "a"
```

Choose **Run to stop**, then **Next stop**. At **Midway through SAVE**
save a checkpoint while the recorder is still running. Continue to
**SAVE complete**. Choose **Stop** in Cassette, then **Export TAP**.
Restore the checkpoint and run to the same final stop. Both recordings
should be identical.

| SAVE stop | ROM PC | Test | Value | What to look for |
| --- | --- | --- | --- | --- |
| Send the header | `$04C2` | DE | `$0011` | IX points to the 17-byte header. The pilot tone comes first. |
| Midway through SAVE | `$0511` | DE | `$000A` | Pause inside a pulse pair in the header. Checkpoint now, leaving Record on. |
| Send the program | `$04C2` | DE | `$0015` | The header is on tape. IX now points to the 21 bytes of line 10. |
| Read the six | `$0502` | Read `$5CD4` | `$06` | This is the binary value of 6 inside the program. The earlier digit was $36. |
| SAVE complete | `$15D4` | RAM `$5CDF` | `$0D` | The last program byte is Enter. Look for 0 OK, stop the recorder and export both blocks. |

Why 46 bytes? The header needs 17 and the program needs 21. Each gains
a flag, a checksum and two length bytes. The header block occupies the
first 21 bytes of the file. The next 25 hold the program block, starting
with `17 00 FF` and ending in checksum `36`.

## Loading the recording

Choose **Eject**, then **Fresh power-on**. Choose **Load TAP / TZX…** and open
the exported file. Run to **Copyright screen**. Choose **Queue LOAD ""**
and **Run to stop**. The two empty quotes tell the ROM to accept the
first program it finds. To type it yourself, press J, Symbol Shift + P
twice and Enter.

At **Listen for the header** choose **Play** in Cassette, then **Next
stop** in Walkthrough. Watch the red and cyan stripes of the pilot tone
give way to blue and yellow as the ROM reads the data. At **Midway
through LOAD**, look at the top and sides of the border. Why are all
four colours visible when the latch holds only one? The beam has yet
to replace some of the [previous sweep](#painting-the-border).

Save a checkpoint here. Continue to **LOAD complete**,
choose **Queue RUN** and **Run to stop**. Try the same steps after restoring
the checkpoint. Playback resumes on its own when the CPU runs.

| LOAD stop | ROM PC | Test | Value | What to look for |
| --- | --- | --- | --- | --- |
| Listen for the header | `$0556` | DE | `$0011` | Choose Play in Cassette. The ROM is waiting for a header. |
| Midway through LOAD | `$05AE` | Write `$5CE3` | `$61` | The first letter of the filename is in RAM. Save a checkpoint and compare the stripes with the border latch. |
| Listen for the program | `$0556` | DE | `$0015` | The header told the ROM to expect 21 bytes. Look at IX for their destination. |
| Restore the six | `$05AE` | Write `$5CD4` | `$06` | Compare the six with the byte read by SAVE at the same address. |
| LOAD complete | `$15D4` | RAM `$5CDF` | `$0D` | Check the report for 0 OK before queuing RUN. A bad checksum can still leave all the program bytes in RAM. |

| RUN stop | ROM PC | Test | Value | What to look for |
| --- | --- | --- | --- | --- |
| Run line 10 | `$15D4` | RAM `$4101` | `$3C` | Look for 42 and the report 0 OK, 10:1. The 10 is the line number of the loaded program. |

**Pause** freezes the CPU and recorder together. **Stop** on the recorder
disconnects playback or ends a recording, discarding any incomplete block.
**Rewind** returns to the first block. **Fresh power-on** keeps the tape
mounted and rewinds it. To record again, export any blocks you want to
keep, eject the tape and start with a new blank. A checkpoint includes
the tape bytes, position within a pulse and any partly recorded byte.

## Saving an adventure in The Hobbit

You need two tapes. The first holds the game. The second holds your
place in the story. Keep both, because only the game knows where the
bytes on the second tape belong.

1. On a fresh machine, open **Cassette** and load the 48K version 1.2
   TAP of *The Hobbit*. In **Walkthrough**, run to **Copyright screen**,
   choose **Queue LOAD ""**, then **Run to stop**.
2. At **Listen for the header**, choose **Play** in Cassette and **Run**
   in Execution. The dragon appears while the game is still loading.
   Wait for **End of tape** and a black border. At Normal speed the
   six blocks take about four and a half minutes.
3. Click the screen and press Enter. Let the hall with the round green
   door finish drawing. Press Enter again to read the description.
   At the prompt, type `I` and press Enter to see the map Gandalf gave
   you. Once the door is open, type `EAST`. Wait for the hills to finish
   drawing and press Enter. You can pause while deciding what to do.
4. **Pause**, eject the game, choose **New blank**, then **Record**.
   Run and type `SAVE` in the game. Press Enter at the request to start
   the tape. Wait for the game to ask you to rewind.
5. **Pause**, choose **Stop** in Cassette and check for **4 blocks · 3290
   bytes**. Choose **Rewind** and **Play**, press Enter on the Spectrum
   and **Run**. The game reads the recording back to check it. When the
   prompt returns, pause and **Export TAP**.
6. Eject the recording, choose **Fresh power-on** and load the game again.
   At the first command prompt in the hall, pause and replace the game
   tape with your exported TAP. Run, type `LOAD` and press Enter. Choose
   **Play**. When the prompt returns, type `LOOK` to redraw the scene.
   You should see the hills again, with the green door to the west.

Sinclair BASIC saves a header to describe each block of data. The game
calls the same ROM routines directly. It supplies the start address in
IX and the length in DE for each of four blocks. Each call to `$04C2`
sends a flag byte, the data and a checksum. The recorder adds a two-byte
length. That is how 3,274 bytes of adventure state become 3,290 bytes
in the file. On the way back, the carry flag tells `$0556` whether to
compare the bytes with RAM (clear) or load them into RAM (set).

The game can finish drawing before the television catches up. Try a
breakpoint at `969B`, where the game waits for a key after drawing the
hills. In one run **Inspect pixel** showed a yellow dot at (172,75).
The ULA had fetched `$F7` from `$4B35`. **Memory** already showed
`$FF`, making bit 3 green on the next sweep. The exact dot depends on
when you typed `EAST`.

## Playing Jet Set Willy

The ROM scans for new keypresses so you can type a line of BASIC. A
game can read the switches directly. Try keeping a direction pressed
while you start a jump.

1. Use **Fresh power-on** with the ROM loaded. In **Cassette**, choose
   **Load TAP / TZX…** and select the original 48K `JETSET.TAP`. Run to
   **Copyright screen** in **Walkthrough**, choose **Queue LOAD ""**
   and **Run to stop**. At **Listen for the header**, choose **Play**
   in Cassette and **Run** in Execution. Allow about three minutes at
   Normal speed for all four blocks.
2. Leave **Tap** selected. Look up the requested square on the game's
   colour sheet. Click the screen and enter the four digits using the
   on-screen colour key, then press Enter. Choose **Normal** and enable
   **Sound** to hear the title tune.
3. Choose **Hold**, then hold Enter until **The Bathroom** appears.
   Release Enter. Hold **O** to walk left into **Top Landing**.
   Hold **P** to walk back. **H** switches the in-game music off and on.
4. Back in the middle of The Bathroom, start walking left and press
   **Space** as well. Release both keys once Willy leaves the floor.
   Pause while he is still rising and save a checkpoint called **Jump**.

To follow the arc, add `89AD` to **Breakpoints** in **Debugger**. Choose
**Run** once per game update. Look in **Memory** at `$85CF`, twice
Willy's distance in pixels from the top of the playfield. It falls to
`$A8` (168) at the top of this jump and returns to `$D0` (208) on the
floor. The byte at `$85D1` returns to zero when he lands. Restore **Jump** and run to
the same stops. The game remembers the direction of the jump, even
though you have let go of both keys.

A game update and a television frame have different boundaries. Pause
at `$89AD` during the jump and compare Willy's outline in
**Inspect pixel** with the corresponding bitmap byte in **Memory**.
If Willy has moved since the fetch, you can still see part of his old
outline. A checkpoint keeps both versions.

## Launching from Lave in Elite

The first blocks of the original 48K *Elite* tape sound ordinary.
Then the program takes over from the ROM. Its reader measures pulses
of 673 or 1,346 T-states in place of the usual 855 or 1,710. Watch
the block number in **Cassette** as the picture takes shape.

1. With the 48K ROM loaded, choose **Fresh power-on**. Eject any
   previous tape. In **Cassette**, choose **Load TAP / TZX…** and open
   the original Firebird 48K TZX. In **Walkthrough**, run to **Copyright
   screen**, choose **Queue LOAD ""**, then **Run to stop**.
2. At **Listen for the header**, choose **Play** in Cassette and **Run**
   in Execution. Allow about five and a half minutes at Normal speed
   for all 34 blocks. You can pause during the fast section, save a
   checkpoint and resume from inside the same pulse.
3. When the striped pattern appears, open **Elite · Lenslok viewer**
   in Cassette. The original game came with a small lens to hold
   against the television. The [viewer][lens] samples strips of the
   displayed picture at the game's default size. Leave the pattern
   at that size. With **Tap** selected, wait for **OK** in the viewer,
   click the Spectrum screen and press Enter. At **ENTER CODE**, type
   the two characters now visible in the viewer.
4. At the rotating ship, choose **Normal**, enable **Sound** and switch
   the keyboard to **Hold**. Click the screen, press **N** to decline
   loading a commander, then **Space**. Check that Commander Jameson
   is at Lave with 100 credits and a front pulse laser.
5. Press **1** to launch. Listen for the launch sound and wait for
   the rings to clear. Pause at **Front View** and save **Flight**.

Run from **Flight** for each experiment. Hold **N** or **M** and watch
the roll needle (RL). Try **S** and **X** for pitch (DC). **Space**
increases speed (SP) and **Symbol Shift** on the on-screen keyboard
slows the ship. Press **2** to look back at the station and **1** to
face forward. Hold **A** to fire the pulse laser.

To hear the same part of a shot twice, restore **Flight** and add
`9638` under **Breakpoints** in **Debugger**. Run and hold **A**.
When the Z80 stops at `OUT ($FE),A`, release **A** and choose **Step**
once. Save **Midshot** at `$963A`. Disable the first breakpoint, add
`9610` and run. Look for the two beams converging on the sight.
Restore **Midshot** and run to the same stop again without pressing A.

Where does the Z80 keep its flags during a shot? Restore **Midshot**
and add a breakpoint at `FF30`. If an interrupt arrives before `$9610`,
the machine stops at `PUSH AF`. Read the **Main** flags from left to
right as bits 7 to 0 of F. Choose **Step** and look in **Memory** at
the new SP. The first byte is F and the next is A.

The exact values depend on when you fire. In our run the last `INC D`
left D at `$4C`. Only X was set, so the stack held `08 03` at `$FFB7`.
Bit 3 of the result had travelled all the way from D into RAM.

Even the cockpit instruments can show the [delay between a store and
a fetch](#two-colours-in-one-cell). Half a million T-states into one
shot, (79,176) was still white. The ULA had read `$01` at `$50C9` on
the previous sweep. The Z80 had cleared that byte, but the next sweep
had yet to reach the instrument panel.

## Saving a commander in Elite

At the station you can buy cargo and hear the bits that carry it to
tape. Keep the original game on its own tape. The recording holds just
the commander, so you need both tapes to return to Lave.

Follow [Launching from Lave](#launching-from-lave-in-elite) up to
Jameson's status screen. **Pause** before launching. In **Walkthrough**
choose **Elite · Save a commander** → **Docked at Lave**, then **Run to
stop**. Use **Next stop** for each row. The laboratory presses the
indicated key through the keyboard matrix. Leave the keys to it.

Why wait for the next question before typing? The game waits through
20 interrupts between letters. A second tap can end before the game
listens again. At `$E1FA` the return address on top of the stack tells
us which question called the keyboard routine. **Return to** checks that
address while the question is still on the screen. **After frame** gives
the beam a full sweep after the screen number matches.

| Elite save stop | PC | Test | Value | Input | What to look for |
| --- | --- | --- | --- | --- | --- |
| Docked at Lave | `$71F3` | After frame `$70E3` | `$0B` | — | Start with Jameson, 100.0 credits and a front pulse laser. |
| Price of food | `$E1FA` | Return to | `$E780` | 2 | Food costs 3.6 credits per tonne. Look at the first quantity prompt. |
| Pay for food | `$D41B` | Write `$D068` | `$C4` | 1 | The first digit already pays for the cargo. E8 03 becomes C4 03, or 964 tenths of a credit. |
| Make room | `$E807` | Write `$D07C` | `$13` | — | Free space falls from 20 tonnes to 19. |
| Load one tonne | `$E80F` | Write `$D06B` | `$01` | — | The food byte changes from zero to one. |
| Finish buying | `$E1FA` | Return to | `$E7A5` | — | The game is waiting for another digit. X ends buying and shows the hold. |
| Check inventory | `$71F3` | After frame `$70E3` | `$0C` | X | Check Food 1t, 96.4 credits and fuel for 7.0 light years. |
| Access menu | `$E1FA` | Return to | `$D92E` | Symbol Shift | While docked, Symbol Shift opens the menu. Option 2 saves a commander. |
| Name the commander | `$E1FA` | Return to | `$E3F0` | 2 | The game will replace JAMESON in the block starting at $D054. |
| Type V | `$E1FA` | RAM `$E394` | `$01` | V | One letter accepted. The first byte at $D054 is now $56. |
| Type I | `$E1FA` | RAM `$E394` | `$02` | I | The name length is two. |
| Type C | `$E1FA` | RAM `$E394` | `$03` | C | Check VIC before sending Enter. A zero will mark the end of the name. |
| Start the recorder | `$E1FA` | Return to | `$D999` | Enter | In Cassette, eject the game, choose New blank and Record. Leave Record on until Commander saved. |
| Send the commander | `$04C6` | DE | `$0066` | Record + Space | The ROM takes 102 bytes from IX = $D054. The flag in A is $FF. |
| Send the name | `$0502` | Read `$D054` | `$56` | — | The pilot, sync pulses and flag have gone out. The first data byte is V. |
| Send the balance | `$0502` | Read `$D068` | `$C4` | — | The first byte of the balance follows 20 payload bytes. |
| Send the food | `$0502` | Read `$D06B` | `$01` | — | Follow the same byte that changed at Load one tonne. |
| Halfway through VIC | `$0511` | DE | `$0033` | — | Save a checkpoint here. The recorder has 52 whole bytes and the first pulse of the next bit. |
| Return from the ROM | `$D99F` | DE | `$FFFF` | — | Carry is set. The checksum has gone out. Wait for the recorder to recognize the gap. |
| Commander saved | `$E1FA` | Return to | `$D92E` | — | Look for Commander Saved, then Stop in Cassette. Check 1 block and 106 bytes before Export TAP. |

At **Halfway through VIC** save a checkpoint with the recorder running.
Finish and export the tape. Reload the page, restore the checkpoint and
use **Next stop** twice. Stop and export again. The two files should
match byte for byte, even though the checkpoint split a pair of pulses.

The first two bytes of the TAP are `68 00`. They count 104 bytes, one
flag, 102 bytes from `$D054–$D0B9` and one checksum. There is no BASIC
header. The name belongs to the data. The game stops reading the name
at the zero after VIC, so some old letters from JAMESON remain on tape.

## Reloading a commander in Elite

Eject the recording and choose **Fresh power-on**. Load the original
game again. Pause at **Load New Commander** on the rotating ship
before choosing Y or N. In **Walkthrough** select **Elite · Reload a
commander** → **Load at the title**. Choose **Run to stop**, then
**Next stop**. Keep the game tape mounted until **Listen for VIC**.

| Elite reload stop | PC | Test | Value | Input | What to look for |
| --- | --- | --- | --- | --- | --- |
| Load at the title | `$7384` | RAM `$FC0D` | `$FF` | — | The game is asking whether to load a commander. No key is down. |
| Choose to load | `$7384` | Read `$FC0D` | `$59` | Hold Y | The game reads Y from the byte filled by its interrupt handler. |
| Load menu | `$E1FA` | Return to | `$D92E` | — | At the access menu, option 1 asks for a name. |
| Request a name | `$E1FA` | Return to | `$E3F0` | 1 | The requested name starts at $DED0, separate from the incoming block. |
| Request V | `$E1FA` | RAM `$E394` | `$01` | V | Check the first letter at $DED0. |
| Request I | `$E1FA` | RAM `$E394` | `$02` | I | The second letter is at $DED1. |
| Request C | `$E1FA` | RAM `$E394` | `$03` | C | Check the name before Enter. |
| Listen for VIC | `$0562` | DE | `$0066` | Enter | IX points to $D054. Eject the game, mount the exported 106-byte TAP and choose Play in Cassette. |
| Receive the name | `$05AE` | Write `$D054` | `$56` | Play | The ROM has accepted the flag. V arrives at the start of the commander block. |
| Receive the balance | `$05AE` | Write `$D068` | `$C4` | — | The balance comes back low byte first. |
| Receive the food | `$05AE` | Write `$D06B` | `$01` | — | The tonne of food is back in RAM. The ROM still has to check the rest of the block. |
| Return from LOAD | `$D957` | DE | `$0000` | — | Carry is set. IX has advanced to $D0BA, just beyond the 102 bytes. |
| Accept the block | `$D95D` | Write `$D907` | `$01` | — | The tape read succeeded. The game still has to compare the names. |
| Keep the cargo | `$DA11` | Write `$D249` | `$01` | — | The names match. LDIR copies the food byte from $D06B into the backup starting at $D232. |
| Found commander VIC | `$E1FA` | Return to | `$D92E` | — | The menu confirms the name. Option 3 exits. |
| Return to the ship | `$73ED` | RAM `$FC0D` | `$FF` | 3 | The game asks for Space to start. |
| Start with VIC | `$73ED` | Read `$FC0D` | `$20` | Hold Space | The ship loop has seen Space. |
| VIC at Lave | `$71F3` | After frame `$70E3` | `$0B` | — | Check Commander VIC at Lave with 96.4 credits, 7.0 light years, Clean, Harmless and Front Pulse Laser. |
| Verify the cargo | `$71F3` | After frame `$70E3` | `$0C` | Enter | The inventory should match Check inventory before the save. |

The [commander check](../../../docs/machines/zx-spectrum-48k.md#commander-check)
maps each field to the TAP and compares the signal with SkoolKit.

## Running the 100 metres in Daley Thompson’s Decathlon

How can the same race work with two opposite electrical conventions?
The [game][decathlon] changes its own instructions when you choose
the controls. Save a checkpoint before that choice to try both.

1. Load `DECATHLN.TAP` in **Cassette** after a **Fresh power-on** with
   the 48K ROM. Run to **Copyright screen** in **Walkthrough**, choose
   **Queue LOAD ""**, then **Run to stop**. At **Listen for the header**,
   add `5B00` to **Breakpoints** in **Debugger**. Choose **Play** in
   Cassette and **Run** in Execution. **Unlimited** speeds up the wait.
2. At `$5B00` choose **Stop** in Cassette. The first five blocks have
   loaded day one. Leave the second half of the tape for day two.
   Save **Day one**, disable the breakpoint and run to the menu.
3. Choose **Normal** speed. In **Keyboard** enable **Kempston** and
   press **2** in the game. With the display focused, use Space to
   accept each of the three initials. Wait for the starting gun, then
   alternate Left and Right quickly. Starting early risks a false start.
4. Restore **Day one** and try **1** for keyboard instead. Press **N**
   to keep the original controls. Choose **Hold** and press Right Shift
   (Symbol Shift) three times, releasing it between initials. Alternate
   **N** and **M** to run.

Break at `5FB0` while entering initials. With the keyboard, the Z80
reads `$7FFE` and tests for a **zero** in bit 1. With Kempston, it
reads `$001F` and tests for a **one** in bit 4. During the race,
the interrupt handler at `$AB09` and `$AB11` tests the two running
switches. Holding one direction gives the game no alternation to count.

To compare finishes, break at `5D3E`. Read six characters at `$AC9C`
in **Memory** for the time, then seven at `$8624` for the points.
For example, `010:70` and `0002800` mean 10.70 seconds and 2,800 points.

[decathlon]: https://worldofspectrum.net/item/0001217/
[kempston]: https://worldofspectrum.net/pub/sinclair/hardware-info/k/KempstonJoystickInterface.pdf
[interrupt]: https://skoolkit.ca/disassemblies/rom/hex/asm/0038.html
[service]: https://oldcrap.org/wp-content/uploads/2023/04/sinclair-zx-spectrum-service-manual.pdf
[contention]: https://sinclair.wiki.zxnet.co.uk/wiki/Contended_memory
[io-contention]: https://sinclair.wiki.zxnet.co.uk/wiki/Contended_I/O
[floating]: https://github.com/fuse-emulator/fuse/blob/master/spectrum.c#L211-L270
[port-read]: https://github.com/fuse-emulator/fuse/blob/master/periph.c#L248-L264
[hardware]: https://worldofspectrum.net/faq/reference/48kreference.htm
[tape]: https://sinclair.wiki.zxnet.co.uk/wiki/Spectrum_tape_interface
[tap]: https://worldofspectrum.org/faq/reference/formats.htm
[tzx]: https://k1.spdns.de/Develop/Projects/zasm/Info/TZX%20format.html
[lens]: https://simonowen.com/spectrum/lenskey/
