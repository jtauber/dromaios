# Microsoft two-button serial mouse

The mouse turns displacement and switch positions into characters. The
[8250](ins8250.md) receives them. DOS software decides where a pointer
belongs, how far it moves and which pixels to invert. The same bytes can
therefore drive a text cursor or a graphics cursor.

## Detection and transmission

The mouse takes power from the serial control lines. Asserting both DTR
and RTS starts identification. Lowering either line interrupts transmission.
A two-button mouse answers with ASCII `M` (`4D`), with no extension bytes.
Each character occupies nine bit times at 1,200 bits/s, one start bit,
seven data bits and one stop bit. That is 7,500 µs per character, or
22,500 µs for one report. This profile starts immediately on power-up.
It omits analogue settling time and electrical line transitions.

```device
device "microsoft-serial-mouse"

state {
  latch POWERED
  register FIRST: 8
  register SECOND: 8
  register THIRD: 8
  register COUNT: 8
}

action clear "Disconnect and discard the current report" {
  POWERED <- 0
  FIRST <- u8(0)
  SECOND <- u8(0)
  THIRD <- u8(0)
  COUNT <- u8(0)
}

action power "Start identification on the rising edge of power" (enabled: flag) {
  old = latch POWERED
  when not(enabled) {
    perform clear()
  }
  when and(enabled, not(old)) {
    POWERED <- 1
    FIRST <- u8($4D)
    COUNT <- u8(1)
  }
}
```

## Reading a report

The X and Y counts are signed eight-bit displacements, positive to the
right and down. Bit 6 marks the first byte. Its low nibble carries the
two high bits of each axis. A press with no movement still sends all
three characters. For example, left down with X = +12 and Y = −5
gives `6C 0C 3B`. The next header resynchronizes the driver after a lost byte.

| Character | 6 | 5 | 4 | 3 | 2 | 1 | 0 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| First | 1 | Left | Right | Y7 | Y6 | X7 | X6 |
| Second | 0 | X5 | X4 | X3 | X2 | X1 | X0 |
| Third | 0 | Y5 | Y4 | Y3 | Y2 | Y1 | Y0 |

```device
action report "Latch one sample while the serializer is idle" (x: 8, y: 8, left: flag, right: flag) {
  active = latch POWERED
  count = register COUNT
  when and(active, zero(count)) {
    FIRST <- pack<8>(0, 1, left, right, bit(y, 7), bit(y, 6), bit(x, 7), bit(x, 6))
    SECOND <- and(x, u8($3F))
    THIRD <- and(y, u8($3F))
    COUNT <- u8(3)
  }
}

source data "The character on the wire" : 8 {
  value = register FIRST
  return value
}

source pending "Characters including the one on the wire" : 8 {
  count = register COUNT
  return count
}

action sent "Advance when the stop bit leaves the wire, even if the host misses it" {
  count = register COUNT
  when not(zero(count)) {
    second = register SECOND
    third = register THIRD
    FIRST <- second
    SECOND <- third
    THIRD <- u8(0)
    COUNT <- subtract(count, u8(1))
  }
}

source validState "Only a powered mouse can drive one to three seven-bit characters" : flag {
  powered = latch POWERED
  count = register COUNT
  first = register FIRST
  second = register SECOND
  third = register THIRD
  idle: flag = and(zero(count), zero(or(or(first, second), third)))
  last: flag = and(equal(count, u8(1)), and(zero(or(second, third)), or(not(bit(first, 6)), equal(first, u8($4D)))))
  pair: flag = and(equal(count, u8(2)), and(zero(third), not(bit(first, 6))))
  header: flag = and(equal(count, u8(3)), bit(first, 6))
  width: flag = and(not(bit(first, 7)), lessThan(or(second, third), u8(64), unsigned))
  return or(idle, and(and(powered, width), or(header, or(pair, last))))
}

interface MicrosoftSerialMouse {
  size 1
  initialize clear
  reset clear
  validate validState
  input power
  input report
  input sent
  view pending
  view data
}
```

The [XT adapter](../../../machines/8088/pc-xt/serial.ts) samples movement,
splits long journeys into signed counts and retains button transitions
until the serializer can accept them. A report in flight is immutable.
The laboratory captures relative movement, never guest screen coordinates.

Protocol and independent receiver reference: `doc/ctmouse/protocol.txt`
and `source/ctmouse/CTMOUSE.ASM` in the
[FreeDOS CuteMouse 2.1 beta 4 archive](https://www.ibiblio.org/pub/micro/pc-stuff/freedos/files/dos/cutemouse/2.1beta4/).
