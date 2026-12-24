# Kempston joystick interface

A Spectrum can read five switches without scanning the keyboard.
The [Kempston instructions](https://worldofspectrum.net/pub/sinclair/hardware-info/k/KempstonJoystickInterface.pdf)
suggest trying `PRINT IN 31`. With the interface attached and the stick
centred the answer is zero. Push right and press fire together and the
answer is 17. Each closed switch contributes a power of two.

| D4 | D3 | D2 | D1 | D0 |
| --- | --- | --- | --- | --- |
| Fire | Up | Down | Left | Right |
| 16 | 8 | 4 | 2 | 1 |

The socket presents the current switch levels. Reading leaves them alone.
The host supplies a direction and a button level together so diagonals
and fire arrive in the same sample.

```device
device "kempston"

state {
  latch CONNECTED
  register CONTACTS: 8
}

action disconnect "Remove the interface" {
  CONNECTED <- 0
  CONTACTS <- u8(0)
}

action connect "Attach a centred joystick" {
  CONNECTED <- 1
  CONTACTS <- u8(0)
}

action move "Drive the five active-high lines" (left: flag, right: flag, up: flag, down: flag, fire: flag) {
  attached = latch CONNECTED
  horizontal = or(select(left, u8(2), u8(0)), select(right, u8(1), u8(0)))
  vertical = or(select(up, u8(8), u8(0)), select(down, u8(4), u8(0)))
  value = or(or(horizontal, vertical), select(fire, u8(16), u8(0)))
  CONTACTS <- select(attached, value, u8(0))
}

source attached "Is the interface driving the bus?" : flag {
  connected = latch CONNECTED
  return connected
}

source validState "Only the five switches can drive the data lines" : flag {
  connected = latch CONNECTED
  value = register CONTACTS
  return and(lessThan(value, u8(32), unsigned), or(connected, zero(value)))
}

source sample "Read all five switches together" : 8 {
  connected = latch CONNECTED
  value = register CONTACTS
  return select(connected, value, u8($FF))
}

interface Kempston {
  size 1
  initialize disconnect
  reset disconnect
  validate validState
  input connect
  input disconnect
  input move
  view attached
  read 0 sample
}
```

This model uses the standard five-bit layout. It omits extra buttons
and the additional port aliases found on some interfaces. A disconnected
interface leaves the board's default `$FF` undisturbed. On the clocked
Spectrum the ULA can then supply a [floating bus byte](../../../machines/z80/spectrum-48k.md#reading-the-floating-bus).
