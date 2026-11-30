# Macintosh SCC mouse inputs

The Z8530 serial controller also receives motion from the mouse. One
optical signal on each axis drives a data-carrier-detect (DCD) input. The
ROM enables external/status interrupts in WR1 and DCD edges in WR15, then
enables the shared interrupt output in WR9. The Macintosh uses the 68000
level-2 autovector. In the handler the ROM reads RR2 on channel B to find
which channel changed. Channel A (horizontal) has priority over B (vertical).
[Apple’s Macintosh Hardware, “The Mouse”][hardware] · [Zilog SCC User Manual, chapters 2 and 5][scc]

This profile models the two control ports and the mouse-related interrupt
registers. Serial transmission, reception and their interrupts are outside
its scope. Each channel has its own external/status latch. Its first enabled
DCD transition freezes the reported level until the guest acknowledges it.
RR0 bit 3 then reports that sample. The idle transmitter contributes the
transmit-buffer-empty and underrun bits (`$44`). If the pin changes again
while the latch is closed, acknowledging the first sample exposes the new
level. A second acknowledgment clears the request once the pin is stable.

```device
device "mac-scc"

state {
  register POINTER: 8
  register VECTOR: 8
  register MASTER: 8
  array WR1: 8[2]
  array WR15: 8[2]
  array DCD: 8[2]
  array STATUS: 8[2]
  array LATCHED: 8[2]
  array PENDING: 8[2]
}

action resetChannel "Reset the channel interrupt controls and release its status latch" (channel: 8) {
  WR1[and(channel, u8(1))] <- u8(0)
  WR15[and(channel, u8(1))] <- u8($F8)
  LATCHED[and(channel, u8(1))] <- u8(0)
  PENDING[and(channel, u8(1))] <- u8(0)
  level = array DCD[and(channel, u8(1))]
  STATUS[and(channel, u8(1))] <- level
}

action reset "Reset both channels and the shared registers" {
  POINTER <- u8(0)
  VECTOR <- u8(0)
  MASTER <- u8(0)
  perform resetChannel(u8(0))
  perform resetChannel(u8(1))
}

source validChannel "Saved pin and latch values are single bits" (channel: 8): flag {
  pin = array DCD[and(channel, u8(1))]
  status = array STATUS[and(channel, u8(1))]
  pending = array PENDING[and(channel, u8(1))]
  latched = array LATCHED[and(channel, u8(1))]
  bits = or(or(pin, status), or(latched, pending))
  openValid: flag = and(equal(status, pin), zero(pending))
  return and(zero(and(bits, u8($FE))), or(bit(latched, 0), openValid))
}

source validState "Check the register pointer and both external/status latches" : flag {
  pointer = register POINTER
  master = register MASTER
  b = source validChannel(u8(0))
  a = source validChannel(u8(1))
  sharedValid: flag = zero(or(and(pointer, u8($F0)), and(master, u8($C0))))
  return and(sharedValid, and(b, a))
}

source dcd "The current active-low pin expressed as the RR0 asserted bit" (channel: 8): flag {
  pin = array DCD[and(channel, u8(1))]
  return bit(pin, 0)
}

action setDcd "Apply an optical edge to the selected channel" (channel: 8, asserted: flag) {
  old = source dcd(channel)
  mask = array WR15[and(channel, u8(1))]
  latched = array LATCHED[and(channel, u8(1))]
  enables = array WR1[and(channel, u8(1))]
  level = select(asserted, u8(1), u8(0))
  DCD[and(channel, u8(1))] <- level
  when zero(latched) {
    STATUS[and(channel, u8(1))] <- level
    when and(xor(old, asserted), bit(mask, 3)) {
      LATCHED[and(channel, u8(1))] <- u8(1)
      PENDING[and(channel, u8(1))] <- and(enables, u8(1))
    }
  }
}

source requested "A latched channel with its external/status interrupt enabled" (channel: 8): flag {
  pending = array PENDING[and(channel, u8(1))]
  enables = array WR1[and(channel, u8(1))]
  return and(bit(pending, 0), bit(enables, 0))
}

source irq "Either channel can assert the master interrupt output" : flag {
  master = register MASTER
  a = source requested(u8(1))
  b = source requested(u8(0))
  return and(bit(master, 3), or(a, b))
}
```

The control ports share one register pointer. A WR0 Point High command
selects registers 8–15. The next control access returns the pointer to
zero. RR2B identifies external/status interrupts with code 5 for A or
1 for B. Code 3 means no interrupt is pending.

```device
source readControl "Return RR0 status or the selected register" (channel: 8): 8 {
  pointer = register POINTER
  POINTER <- u8(0)
  status = array STATUS[and(channel, u8(1))]
  vector = register VECTOR
  master = register MASTER
  a = source requested(u8(1))
  b = source requested(u8(0))
  code = select(a, u3(5), select(b, u3(1), u3(3)))
  reversed = pack<3>(bit(code, 0), bit(code, 1), bit(code, 2))
  modified = select(bit(master, 4), withBits(vector, 6, 4, reversed), withBits(vector, 3, 1, code))
  rr2 = select(bit(channel, 0), vector, modified)
  enables = array WR15[and(channel, u8(1))]
  pin = array DCD[and(channel, u8(1))]
  reported = select(bit(enables, 3), status, pin)
  rr0 = or(u8($44), shiftBits(reported, left, 3))
  return select(zero(pointer), rr0, select(equal(pointer, u8(2)), rr2, select(equal(pointer, u8(15)), enables, u8(0))))
}

source writeControl "Select a register, program an interrupt mask or acknowledge status" (channel: 8, byte: 8): flag {
  pointer = register POINTER
  POINTER <- u8(0)
  when zero(pointer) {
    command = and(byte, u8($38))
    POINTER <- and(byte, select(equal(command, u8(8)), u8(15), u8(7)))
    when equal(command, u8($10)) {
      pin = array DCD[and(channel, u8(1))]
      frozen = array STATUS[and(channel, u8(1))]
      latched = array LATCHED[and(channel, u8(1))]
      mask = array WR15[and(channel, u8(1))]
      enables = array WR1[and(channel, u8(1))]
      changedAgain: flag = and(and(bit(latched, 0), bit(mask, 3)), not(equal(pin, frozen)))
      LATCHED[and(channel, u8(1))] <- select(changedAgain, u8(1), u8(0))
      PENDING[and(channel, u8(1))] <- select(changedAgain, and(enables, u8(1)), u8(0))
      STATUS[and(channel, u8(1))] <- pin
    }
  }
  when equal(pointer, u8(1)) {
    WR1[and(channel, u8(1))] <- byte
  }
  when equal(pointer, u8(2)) {
    VECTOR <- byte
  }
  when equal(pointer, u8(9)) {
    when bit(byte, 6) {
      perform resetChannel(u8(0))
    }
    when bit(byte, 7) {
      perform resetChannel(u8(1))
    }
    MASTER <- and(byte, u8($3F))
  }
  when equal(pointer, u8(15)) {
    WR15[and(channel, u8(1))] <- byte
  }
  return 1
}

interface MacScc {
  size 2
  initialize reset
  reset reset
  validate validState
  view irq
  view dcd
  input setDcd
  read * readControl
  write * writeControl
}
```

[hardware]: https://mirrors.apple2.org.za/www.bitsavers.org/pdf/apple/mac/Inside_Macintosh_Hardware_198502.pdf
[scc]: https://zilog.com/docs/serial/UM0109.pdf
