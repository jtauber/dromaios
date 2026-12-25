# Apple II game port

A joystick is a pair of variable resistors and some switches. The
Apple II Plus can read a switch in a single instruction. To find the
position of a stick it has to measure time. The motherboard connects
four paddle inputs to four sections of a 558 timer. Each resistance
sets the charging time of a capacitor. The timer output stays high
until the capacitor reaches the threshold.

The [machine](../../../machines/6502/apple2.md#the-game-port) supplies
completed 6502 clocks. The model stores the knob settings separately
from remaining pulse widths. Paddles 0 and 1 start centred, with 2
and 3 at zero. Buttons start released. CPU reset leaves the port alone.
A checkpoint includes the positions, switches and unfinished pulses.

```device
device "apple2-game-port"

state {
  array POSITION: 8[4]
  array LEFT: 16[4]
  latch PB0
  latch PB1
  latch PB2
}

action setPaddles "Set the four resistances in Monitor counts" (x: 8, y: 8, third: 8, fourth: 8) {
  POSITION[u8(0)] <- x
  POSITION[u8(1)] <- y
  POSITION[u8(2)] <- third
  POSITION[u8(3)] <- fourth
}

action setButtons "Drive the three push button inputs" (first: flag, second: flag, third: flag) {
  PB0 <- first
  PB1 <- second
  PB2 <- third
}

action initialize "Start with the stick centred and no pulses" {
  perform setPaddles(u8(128), u8(128), u8(0), u8(0))
  perform setButtons(0, 0, 0)
  LEFT[] <- u16(0)
}

action reset "CPU reset does not discharge the timing capacitors" {
}
```

## Four pulses, one trigger

A read or write anywhere in C070–C07F sends the same edge to all
four timers. A section still timing ignores the edge. For example,
after reading a short X pulse the Y timer may still be high. A second
trigger will restart X, but software measuring Y will see only the
tail of its first pulse.

The Monitor routine at FB1E tests a paddle every eleven CPU clocks.
Like [dromaios-apple2][reference], we calibrate the controls in
units of one pass through that loop. A setting of 128 gives a
1,408-clock pulse. Zero expires immediately. We sample the resistance
at the trigger and omit component tolerances and analogue changes
during a pulse. A setting can change before the old pulse expires,
so the upper bound for **any** remaining interval is 255 × 11.

```device
source duration "One eleven-clock loop per paddle count" (position: 8): 16 {
  return truncate(multiply(extend(position, 16), u16(11)), 16)
}

source validState "Every pulse fits a full sweep" : flag {
  limit = source duration(u8(255))
  a = array LEFT[u8(0)]
  b = array LEFT[u8(1)]
  c = array LEFT[u8(2)]
  d = array LEFT[u8(3)]
  first: flag = or(lessThan(limit, a, unsigned), lessThan(limit, b, unsigned))
  second: flag = or(lessThan(limit, c, unsigned), lessThan(limit, d, unsigned))
  return not(or(first, second))
}

action startTimer "An active section ignores a new edge" (index: 8) {
  left = array LEFT[and(index, u8(3))]
  when zero(left) {
    position = array POSITION[and(index, u8(3))]
    width = source duration(position)
    LEFT[and(index, u8(3))] <- width
  }
}

action trigger "Pulse the common trigger line" {
  perform startTimer(u8(0))
  perform startTimer(u8(1))
  perform startTimer(u8(2))
  perform startTimer(u8(3))
}

action elapse "An expired pulse stays low" (index: 8, clocks: 16) {
  left = array LEFT[and(index, u8(3))]
  when not(zero(left)) {
    LEFT[and(index, u8(3))] <- select(lessThan(left, clocks, unsigned), u16(0), subtract(left, clocks))
  }
}

action advanceCpuClocks "Advance all four sections together" (clocks: 16) {
  perform elapse(u8(0), clocks)
  perform elapse(u8(1), clocks)
  perform elapse(u8(2), clocks)
  perform elapse(u8(3), clocks)
}
```

## Data bit 7

The selector uses A0–A2, so C068–C06F repeat C060–C067. Input 0
is the unmodelled cassette. Inputs 1–3 report switches directly and
inputs 4–7 report timer outputs. The undriven bits read as zero.
Only a guest access to the trigger range starts a measurement.

```device
source sense "Inspect a button or timer without triggering it" (address: 8): 8 {
  input = and(address, u8(7))
  first = latch PB0
  second = latch PB1
  third = latch PB2
  pb0: flag = and(equal(input, u8(1)), first)
  pb1: flag = and(equal(input, u8(2)), second)
  pb2: flag = and(equal(input, u8(3)), third)
  left = array LEFT[and(address, u8(3))]
  pulse: flag = and(bit(input, 2), not(zero(left)))
  return select(or(or(pb0, pb1), or(pb2, pulse)), u8($80), u8(0))
}

source readPort "Sample bit 7 at C06x or trigger the paddles at C07x" (address: 8): 8 {
  when bit(address, 4) {
    perform trigger()
  }
  byte = source sense(address)
  return select(bit(address, 4), u8(0), byte)
}

source writePort "Only C07x triggers the paddles" (address: 8, byte: 8): flag {
  when bit(address, 4) {
    perform trigger()
  }
  return 1
}

interface Apple2GamePort {
  size 32
  initialize initialize
  reset reset
  validate validState
  input setPaddles
  input setButtons
  input advanceCpuClocks
  view sense
  read * readPort
  write * writePort
}
```

See the [Apple II Reference Manual][manual] for the game I/O connector
and [The Apple II Circuit Description][circuit], pages 97–102, for the
selector, the 558 and the overlapping pulses in figure 7-14.

[manual]: https://apple2history.org/dl/Apple_II_Redbook.pdf#page=134
[circuit]: https://mirrors.apple2.org.za/ftp.apple.asimov.net/documentation/hardware/machines/The%20Apple%20II%20Circuit%20Description.pdf#page=97
[reference]: https://github.com/jtauber/dromaios-apple2/blob/569baf98006f61e80ed93c36aa4f8d9ae23011d3/js/apple2.js
