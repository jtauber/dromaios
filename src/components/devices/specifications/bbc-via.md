# The Model B's two 6522s

The system VIA and user VIA run from the 1 MHz peripheral clock. They have
separate interrupt flags, enables, port directions and timers. A pin on
one VIA cannot acknowledge an interrupt on the other. The
[board](../../../machines/6502/bbc-micro.md) joins their IRQ outputs.

The register numbers follow the [MOS 6522 data sheet][via]. The array holds
the two output latches, direction masks, timer latches, shift register,
control registers, IFR and IER. Bit 7 of IFR is computed on demand. Keeping
that bit out of storage means that enabling a previously flagged source
immediately asserts IRQ.

```device
device "bbc-via"

state {
  array R: 8[16]
  register INPUT_A: 8
  register INPUT_B: 8
  register T1: 32
  register T2: 32
  latch ARMED1
  latch ARMED2
  latch HIT1
  latch HIT2
  latch CA1
  latch CA2
  latch CB1
}

action reset "Release ports, inhibit interrupts and leave both timers disarmed" {
  R[] <- u8(0)
  R[u8(6)] <- u8($FF)
  R[u8(7)] <- u8($FF)
  INPUT_A <- u8($FF)
  INPUT_B <- u8($FF)
  T1 <- u32(131072)
  T2 <- u32(131072)
  ARMED1 <- 0
  ARMED2 <- 0
  HIT1 <- 0
  HIT2 <- 0
  CA1 <- 0
  CA2 <- 0
  CB1 <- 0
}

source valid "Only seven flags and enables are stored" : flag {
  flags = array R[u8(13)]
  enabled = array R[u8(14)]
  first = register T1
  second = register T2
  t1Valid: flag = lessThan(first, u32(131075), unsigned)
  t2Valid: flag = and(not(zero(second)), lessThan(second, u32(131075), unsigned))
  return and(not(bit(or(flags, enabled), 7)), and(t1Valid, t2Valid))
}

source irq "An enabled source is pending" : flag {
  flags = array R[u8(13)]
  enabled = array R[u8(14)]
  return not(zero(and(flags, enabled)))
}

action raise "Latch events independently of IER" (mask: 8) {
  flags = array R[u8(13)]
  R[u8(13)] <- or(flags, and(mask, u8($7F)))
}

action acknowledge "A simultaneous timeout wins over clearing its flag" (mask: 8) {
  flags = array R[u8(13)]
  first = latch HIT1
  second = latch HIT2
  keep = or(select(first, u8($40), u8(0)), select(second, u8($20), u8(0)))
  R[u8(13)] <- and(flags, or(keep, xor(mask, u8($FF))))
}
```

## Control inputs

PCR bits 0 and 4 select rising (1) or falling (0) edges on CA1 and CB1.
CA2 is an input in PCR modes 0–3. With the keyboard scanner running,
an entire pulse can pass between register accesses.

```device
action verticalSync "Connect the CRTC to CA1" (high: flag) {
  old = latch CA1
  control = array R[u8(12)]
  when and(xor(old, high), not(xor(high, bit(control, 0)))) {
    perform raise(u8(2))
  }
  CA1 <- high
}

action conversion "Connect the ADC busy signal to CB1" (high: flag) {
  old = latch CB1
  control = array R[u8(12)]
  when and(xor(old, high), not(xor(high, bit(control, 4)))) {
    perform raise(u8($10))
  }
  CB1 <- high
}

action keyboard "Drive CA2 from a selected keyboard column" (high: flag) {
  old = latch CA2
  control = array R[u8(12)]
  when and(not(bit(control, 3)), and(xor(old, high), not(xor(high, bit(control, 2))))) {
    perform raise(u8(1))
  }
  CA2 <- high
}

action keyPulse "A complete autoscan pulse includes both edges" {
  control = array R[u8(12)]
  when not(bit(control, 3)) {
    perform raise(u8(1))
  }
}

action scanning "Start or stop the train of keyboard pulses" (active: flag) {
  running = latch CA2
  when and(active, not(running)) {
    perform keyPulse()
  }
  CA2 <- active
}

action disconnect "The scan selector rests low between modes" {
  CA2 <- 0
}

source risingKey "Autoscan edge polarity" : flag {
  control = array R[u8(12)]
  return bit(control, 2)
}
```

## Timers

Time is measured in half periods of the VIA clock so a reload has a
well-defined phase relative to the CPU. Writing the high counter byte
starts a timer. The delay to underflow is twice the loaded value plus
four CPU clocks. Timer 1 repeats when ACR bit 6 is set. Timer 2 in
interval mode flags only the first timeout and keeps counting.

```device
source period "Include the loading and underflow cycles" (low: 8, high: 8): 32 {
  return add(shiftBits(extend(concat(high, low), 32), left, 1), u32(4))
}

source reload "Timer 1 reloads from its separate latch" : 32 {
  low = array R[u8(6)]
  high = array R[u8(7)]
  result = source period(low, high)
  return result
}

action tick "One 2 MHz board clock" {
  first = register T1
  second = register T2
  control = array R[u8(11)]
  HIT1 <- 0
  HIT2 <- 0
  T1 <- subtract(first, u32(1))
  when zero(first) {
    next = source reload()
    T1 <- subtract(next, u32(1))
  }
  when equal(first, u32(1)) {
    armed = latch ARMED1
    when armed {
      perform raise(u8($40))
      HIT1 <- 1
      ARMED1 <- bit(control, 6)
    }
  }
  when not(bit(control, 5)) {
    T2 <- subtract(second, u32(1))
    when equal(second, u32(1)) {
      T2 <- u32(131072)
      armed = latch ARMED2
      when armed {
        perform raise(u8($20))
        HIT2 <- 1
        ARMED2 <- 0
      }
    }
  }
}
```

## Ports and the register file

A direction bit of 1 enables the output driver. The system keyboard can
pull PA7 low even while the output is high. Reading or writing register 1
acknowledges the port A handshake. Register 15 accesses the same latch
without acknowledging it. Register 0 acknowledges the B handshake.

```device
action inputs "External levels on released pins" (a: 8, b: 8) {
  INPUT_A <- a
  INPUT_B <- b
}

source portA "Port A with released pins pulled up" : 8 {
  direction = array R[u8(3)]
  output = array R[u8(1)]
  return or(output, xor(direction, u8($FF)))
}

source portB "Port B pins" : 8 {
  direction = array R[u8(2)]
  output = array R[u8(0)]
  input = register INPUT_B
  return or(and(output, direction), and(input, xor(direction, u8($FF))))
}

action handshake "Port and counter acknowledgement" (address: 8) {
  control = array R[u8(12)]
  when zero(address) {
    perform acknowledge(select(equal(and(control, u8($A0)), u8($20)), u8($10), u8($18)))
  }
  when equal(address, u8(1)) {
    perform acknowledge(select(equal(and(control, u8($0A)), u8(2)), u8(2), u8(3)))
  }
}

source inspect "Read registers without acknowledging interrupts" (address: 8): 8 {
  raw = array R[and(address, u8(15))]
  a = source portA()
  input = register INPUT_A
  b = source portB()
  active = source irq()
  first = register T1
  second = register T2
  count = select(bit(address, 3), second, first)
  value = truncate(shiftBits(subtract(count, u32(2)), right, 1), 16)
  timer: flag = or(equal(and(address, u8($FE)), u8(4)), equal(and(address, u8($FE)), u8(8)))
  pins = select(zero(address), b, select(or(equal(address, u8(1)), equal(address, u8(15))), and(a, input), raw))
  status = select(equal(address, u8(13)), or(raw, select(active, u8($80), u8(0))), pins)
  result = select(equal(address, u8(14)), or(raw, u8($80)), status)
  return select(timer, select(bit(address, 0), highByte(value), lowByte(value)), result)
}

source readRegister "Low counter reads acknowledge timeouts" (address: 8): 8 {
  perform handshake(address)
  when equal(address, u8(4)) {
    perform acknowledge(u8($40))
  }
  when equal(address, u8(8)) {
    perform acknowledge(u8($20))
  }
  result = source inspect(address)
  return result
}

source writeRegister "Writes to IFR clear flags and IER bit 7 chooses set or clear" (address: 8, byte: 8): flag {
  perform handshake(address)
  when equal(address, u8(13)) {
    perform acknowledge(byte)
  }
  when equal(address, u8(14)) {
    previous = array R[u8(14)]
    R[u8(14)] <- select(bit(byte, 7), or(previous, and(byte, u8($7F))), and(previous, xor(byte, u8($FF))))
  }
  when lessThan(address, u8(13), unsigned) {
    R[and(address, u8(15))] <- byte
  }
  when equal(address, u8(15)) {
    R[u8(1)] <- byte
  }
  when equal(address, u8(4)) {
    R[u8(6)] <- byte
  }
  when equal(address, u8(5)) {
    R[u8(7)] <- byte
    next = source reload()
    T1 <- next
    ARMED1 <- 1
  }
  when or(equal(address, u8(5)), equal(address, u8(7))) {
    perform acknowledge(u8($40))
  }
  when equal(address, u8(9)) {
    low = array R[u8(8)]
    next = source period(low, byte)
    T2 <- next
    ARMED2 <- 1
    perform acknowledge(u8($20))
  }
  return 1
}

interface BbcVia {
  size 16
  initialize reset
  reset reset
  validate valid
  input inputs
  input tick
  input verticalSync
  input conversion
  input keyboard
  input keyPulse
  input scanning
  input disconnect
  view irq
  view risingKey
  view portA
  view portB
  view inspect
  read * readRegister
  write * writeRegister
}
```

The BBC profile covers the programmed ports, control inputs and interval
timers. The shift register is storage only. External pulse counting,
handshake outputs, input latching and Timer 1 output on PB7 remain outside
the model. The [Macintosh profile](mac-via.md) has different keyboard and
shift-clock wiring.

[via]: https://archive.6502.org/datasheets/mos_6522_preliminary_nov_1977.pdf
