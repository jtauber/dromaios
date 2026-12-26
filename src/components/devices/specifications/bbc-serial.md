# BBC Micro cassette interface

The [Model B](../../../machines/6502/bbc-micro.md) shares its Motorola
MC6850 between a cassette recorder and the RS423 socket. IC7, the serial
ULA, selects the path, switches the motor relay and supplies clocks.
IC4, the ACIA, signals the 6502 when a byte is ready. This is the
interrupt-driven connection in §3.5 of the [Acorn service manual][service].
The [Altair polling profile](mc6850-polling.md) uses the same register
pair with different external signals and no timing.

## Selection and control

$FE08 writes the ACIA control byte and reads status. $FE09 transmits
or receives a character. A control word ending in binary 11 resets
the handshakes. The previous format remains selected, as in the
[reference ACIA][acia]. $FE10 selects the serial path. Bits 7 and 6
control the relay and RS423 respectively. Bits 5–3 select the external
receive clock and bits 2–0 select the transmit rate.

```device
device "bbc-serial"

state {
  register ULA: 8
  register CONTROL: 8
  register TX: 8
  register RATE: 16
  register REMAINING: 32
  register RX: 8
  latch FULL
  latch OVERRUN
  register LEADER: 16
  latch DETECTED
}

action masterReset "Clear active transfers and pending receive events" {
  REMAINING <- u32(0)
  FULL <- 0
  OVERRUN <- 0
  DETECTED <- 0
}

action reset "Motor off and no input" {
  ULA <- u8(0)
  CONTROL <- u8(0)
  TX <- u8(0)
  RATE <- u16(19200)
  RX <- u8(0)
  LEADER <- u16(0)
  perform masterReset()
}

source motor "Relay contact" : flag {
  ula = register ULA
  return bit(ula, 7)
}

source cassette "Cassette selected rather than RS423" : flag {
  ula = register ULA
  return not(bit(ula, 6))
}

source baud "Serial ULA rate code" (code: 8): 16 {
  first = select(bit(code, 0), u16(1200), u16(19200))
  second = select(bit(code, 0), u16(150), u16(4800))
  third = select(bit(code, 0), u16(300), u16(9600))
  fourth = select(bit(code, 0), u16(75), u16(2400))
  low = select(bit(code, 1), second, first)
  high = select(bit(code, 1), fourth, third)
  return select(bit(code, 2), high, low)
}
```

## Transmitting

One start bit, eight data bits and one stop bit take ten bit periods.
The other formats take ten or eleven depending on parity and stop bits.
Count in units of baud times CPU clocks. A frame ends on the last whole
clock of its duration. For example $85 chooses 300 baud, so a ten-bit
frame keeps TDRE low for 66,666 clocks. The adapter latches the rate at
the start of the frame. The recorder samples only completed characters.

```device
action transmit "Begin a serial frame" (byte: 8) {
  ula = register ULA
  rate = source baud(ula)
  control = register CONTROL
  format = and(control, u8($1C))
  short: flag = or(equal(and(format, u8($18)), u8(8)), equal(format, u8($14)))
  RATE <- rate
  REMAINING <- select(short, u32(20000000), u32(22000000))
  TX <- byte
}

source completing "Last complete processor clock of a frame" : flag {
  left = register REMAINING
  rate = register RATE
  return and(not(zero(left)), lessThan(left, extend(add(rate, rate), 32), unsigned))
}

source transmitted "Value on the transmit shift register" : 8 {
  byte = register TX
  return byte
}

action tick "One 2 MHz clock" {
  left = register REMAINING
  when not(zero(left)) {
    rate = register RATE
    done = source completing()
    REMAINING <- select(done, u32(0), subtract(left, extend(rate, 32)))
  }
}
```

## Carrier and incoming characters

The ULA recognises a sustained leader before the first start bit.
Follow [jsbeeb's Issue 3 measurement][acia] by pulsing DCD on the
209th continuous carrier cell. A data cell resets the detector.
The edge remains pending until the processor reads the data register.
If the next byte arrives before the current one is read, the earlier
byte survives and the overrun flag is set.

```device
action carrier "One cell from the tape demodulator" (high: flag) {
  count = register LEADER
  long: flag = lessThan(count, u16(210), unsigned)
  next = select(long, add(count, u16(1)), count)
  LEADER <- select(high, next, u16(0))
  when and(high, equal(count, u16(208))) {
    DETECTED <- 1
  }
}

action receive "Latch a completed character or flag a lost byte" (byte: 8) {
  occupied = latch FULL
  control = register CONTROL
  when not(occupied) {
    RX <- select(bit(control, 4), byte, and(byte, u8($7F)))
  }
  OVERRUN <- occupied
  FULL <- 1
}

source irq "Transmit empty or enabled receive event" : flag {
  control = register CONTROL
  left = register REMAINING
  full = latch FULL
  detected = latch DETECTED
  connected = source cassette()
  transmit: flag = and(equal(and(control, u8($60)), u8($20)), and(connected, zero(left)))
  return or(transmit, and(bit(control, 7), or(full, detected)))
}

source status "Inspect flags without acknowledgement" : 8 {
  active = source irq()
  left = register REMAINING
  full = latch FULL
  lost = latch OVERRUN
  detected = latch DETECTED
  leader = register LEADER
  connected = source cassette()
  tx = select(connected, select(zero(left), u8(2), u8(0)), u8(8))
  rx = or(select(full, u8(1), u8(0)), select(lost, u8($20), u8(0)))
  dcd = select(or(detected, equal(leader, u16(209))), u8(4), u8(0))
  return or(or(tx, rx), or(dcd, select(active, u8($80), u8(0))))
}

source readPort "Reading data clears the receive interrupt" (address: 8): 8 {
  byte = register RX
  status = source status()
  when and(not(bit(address, 3)), bit(address, 0)) {
    FULL <- 0
    OVERRUN <- 0
    DETECTED <- 0
  }
  return select(bit(address, 3), u8(0), select(bit(address, 0), byte, status))
}

source writePort "Control, data or serial ULA" (address: 8, byte: 8): flag {
  when bit(address, 3) {
    ULA <- byte
    when or(bit(byte, 6), not(bit(byte, 7))) {
      LEADER <- u16(0)
    }
  }
  when not(bit(address, 3)) {
    when bit(address, 0) {
      perform transmit(byte)
    }
    when not(bit(address, 0)) {
      reset: flag = equal(and(byte, u8(3)), u8(3))
      when reset {
        perform masterReset()
      }
      when not(reset) {
        CONTROL <- byte
      }
    }
  }
  return 1
}

source valid "Carrier and transmitter ranges" : flag {
  left = register REMAINING
  rate = register RATE
  leader = register LEADER
  full = latch FULL
  lost = latch OVERRUN
  frame: flag = and(lessThan(left, u32(22000001), unsigned), or(zero(left), not(lessThan(left, extend(rate, 32), unsigned))))
  speed: flag = and(not(zero(rate)), lessThan(rate, u16(19201), unsigned))
  return and(and(frame, speed), and(lessThan(leader, u16(211), unsigned), or(full, not(lost))))
}

interface BbcSerial {
  size 16
  initialize reset
  reset reset
  validate valid
  input tick
  input carrier
  input receive
  view motor
  view cassette
  view baud
  view completing
  view transmitted
  view status
  view irq
  read * readPort
  write * writePort
}
```

The [recorder](../../../machines/6502/bbc-micro/cassette.ts) exchanges
UEF carrier cells and framed bytes with this profile. RS423 has no
peripheral attached, so CTS inhibits transmit ready. Analogue tape
waveforms, parity and framing faults, break and an external serial
peer are outside this model.

[service]: https://acorn.huininga.nl/pub/docs/manuals/Acorn/BBC%20B/BBC%20Microcomputer%20Service%20Manual.pdf
[acia]: https://github.com/mattgodbolt/jsbeeb/blob/3e4fb79f160f8edbf4b89030672b7ef10143d4a7/src/acia.js
