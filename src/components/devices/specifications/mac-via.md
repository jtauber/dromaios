# Macintosh 128K VIA

The 6522 connects the processor to the display, sound, keyboard, clock and
mouse. Two port A outputs matter before the first disk read. PA4 places ROM
at zero during reset. PA6 chooses which part of RAM the display scans. Both
are released high in this board profile until firmware enables their output
drivers. PB3 reads high for the released mouse button. PB4 and PB5 sample the second
quadrature signals on the horizontal and vertical axes. The remaining external
port B inputs are held low, including the real-time clock data line.

This profile implements port direction and data, CA1 vertical blank,
Timer 2 interval counting, keyboard byte transfers and interrupt masking.
PA3 selects the page holding sound samples and disk-speed codes. The board
places both this page and the screen in the uppermost 128 KiB of RAM. PA0–PA2
set the speaker volume. The ROM drives PB7 low to enable the speaker and
high to mute it. Timer 1 square-wave output and RTC transactions remain unmodeled.
[Apple's Macintosh Hardware, “The Versatile Interface Adapter”][hardware]

```device
device "mac-via"

state {
  register ORA: 8
  register ORB: 8
  register DDRA: 8
  register DDRB: 8
  register SR: 8
  register SHIFT_BYTE: 8
  register SHIFT_CLOCKS: 8
  latch SHIFT_PENDING
  register ACR: 8
  register PCR: 8
  register IER: 8
  latch CA1_PENDING
  latch BUTTON_DOWN
  latch X2
  latch Y2
  register T2_LOW: 8
  register T2: 16
  latch T2_ARMED
  latch T2_PENDING
}

action reset "Release the ports and clear the interrupt logic" {
  ORA <- u8(0)
  ORB <- u8(0)
  DDRA <- u8(0)
  DDRB <- u8(0)
  SR <- u8(0)
  SHIFT_BYTE <- u8(0)
  SHIFT_CLOCKS <- u8(0)
  SHIFT_PENDING <- 0
  ACR <- u8(0)
  PCR <- u8(0)
  IER <- u8(0)
  CA1_PENDING <- 0
  T2_LOW <- u8(0)
  T2 <- u16(0)
  T2_ARMED <- 0
  T2_PENDING <- 0
}

source validState "All stored values fit their hardware fields" : flag {
  enables = register IER
  clocks = register SHIFT_CLOCKS
  return and(not(bit(enables, 7)), lessThan(clocks, u8(9), unsigned))
}

source pins "Combine output drivers and external inputs" (output: 8, direction: 8, external: 8): 8 {
  return or(and(output, direction), and(external, xor(direction, u8($FF))))
}

source pinsA "Read port A without acknowledging CA1" : 8 {
  output = register ORA
  direction = register DDRA
  pins = source pins(output, direction, u8($D0))
  return pins
}

source overlay "PA4 selects the startup map" : flag {
  pins = source pinsA()
  return bit(pins, 4)
}

source screenBase "PA6 selects the screen offset in the top 128 KiB" : 32 {
  pins = source pinsA()
  return select(bit(pins, 6), u32($1A700), u32($12700))
}

source diskSelect "PA5 selects the Sony sense input" : flag {
  pins = source pinsA()
  return bit(pins, 5)
}

source speedBuffer "PA3 selects the sound and disk-speed page" : 32 {
  pins = source pinsA()
  return select(bit(pins, 3), u32($1FD00), u32($1A100))
}

source speakerEnabled "PB7 drives the active-low sound enable" : flag {
  direction = register DDRB
  output = register ORB
  return and(bit(direction, 7), not(bit(output, 7)))
}

source speakerVolume "PA0–PA2 select one of eight volume settings" : 8 {
  pins = source pinsA()
  return and(pins, u8(7))
}

action setMouseButton "Sample the switch on PB3" (down: flag) {
  BUTTON_DOWN <- down
}

action setMousePhase "Sample the second optical signal on PB4 or PB5" (horizontal: flag, high: flag) {
  when horizontal {
    X2 <- high
  }
  when not(horizontal) {
    Y2 <- high
  }
}

source pinsB "Combine the button and movement pins with the VIA outputs" : 8 {
  output = register ORB
  direction = register DDRB
  down = latch BUTTON_DOWN
  x = latch X2
  y = latch Y2
  external = pack<8>(0, 0, y, x, not(down), 0, 0, 0)
  pins = source pins(output, direction, external)
  return pins
}
```

## Vertical blank and interrupts

Each vertical-blank pulse contains the active CA1 edge. It latches IFR bit
1 even if masked. IER bit 1 gates the VIA's level-1 interrupt output. The
ROM can poll IFR, clear the flag by writing a one, or acknowledge CA1
through the handshaking port A register. Its other port A address, register
15, preserves the pending flag.

```device
action verticalBlank "Latch a vertical-blank pulse on CA1" {
  CA1_PENDING <- 1
}

source irq "Enabled CA1, shift register or Timer 2 requests assert interrupt level 1" : flag {
  pending = latch CA1_PENDING
  enables = register IER
  timer = latch T2_PENDING
  shift = latch SHIFT_PENDING
  return or(and(shift, bit(enables, 2)), or(and(pending, bit(enables, 1)), and(timer, bit(enables, 5))))
}

source flags "Read IFR with its summary in bit 7" : 8 {
  active = source irq()
  pending = latch CA1_PENDING
  timer = latch T2_PENDING
  shift = latch SHIFT_PENDING
  return pack<8>(active, 0, timer, 0, 0, shift, pending, 0)
}

source clearFlags "Writing a one to IFR acknowledges that source" (byte: 8): flag {
  when bit(byte, 2) {
    SHIFT_PENDING <- 0
  }
  when bit(byte, 5) {
    T2_PENDING <- 0
  }
  when bit(byte, 1) {
    CA1_PENDING <- 0
  }
  return 1
}

source enables "Read IER with bit 7 set" : 8 {
  mask = register IER
  return or(u8($80), mask)
}

source changeEnables "Bit 7 chooses set or clear for the selected enables" (byte: 8): flag {
  mask = register IER
  bits = and(byte, u8($7F))
  IER <- select(bit(byte, 7), or(mask, bits), and(mask, xor(bits, u8($7F))))
  return 1
}

source readHandshakeA "Read port A and acknowledge CA1" : 8 {
  pins = source pinsA()
  CA1_PENDING <- 0
  return pins
}

source writeHandshakeA "Drive port A and acknowledge CA1" (byte: 8): flag {
  ORA <- byte
  CA1_PENDING <- 0
  return 1
}
```

## Timer 2 and the Sony driver

Writing the low latch and then the high counter starts a 16-bit countdown.
The transition from zero to $FFFF sets IFR bit 5 once per load. Reading the
low counter or writing IFR bit 5 acknowledges it. The counter continues to
wrap after the interrupt. The ROM uses the count both to schedule disk work
and to measure the interval between tachometer pulses. ACR bit 5 selects
external PB6 counting, for which this profile supplies no pulses. PA7 is
released high because the idle SCC has no received character waiting.

```device
action tickTimer2 "One VIA E clock in interval mode" {
  acr = register ACR
  when not(bit(acr, 5)) {
    timer = register T2
    armed = latch T2_ARMED
    when and(armed, zero(timer)) {
      T2_PENDING <- 1
      T2_ARMED <- 0
    }
    T2 <- subtract(timer, u16(1))
  }
}

source timerLow "Read low count and acknowledge expiration" : 8 {
  timer = register T2
  T2_PENDING <- 0
  return lowByte(timer)
}

source timerHigh "Read high count" : 8 {
  timer = register T2
  return highByte(timer)
}

source latchLow "Latch the next counter low byte" (byte: 8): flag {
  T2_LOW <- byte
  return 1
}

source loadTimer "Load and arm the counter on the high-byte write" (byte: 8): flag {
  low = register T2_LOW
  T2 <- or(shiftBits(extend(byte, 16), left, 8), extend(low, 16))
  T2_ARMED <- 1
  T2_PENDING <- 0
  return 1
}
```

## The keyboard serial link

The M0110 supplies the clock in both directions. In ACR bits 4–2,
mode 7 shifts the Macintosh command out and mode 3 shifts the reply in.
Each completed byte raises IFR bit 2. Accessing SR acknowledges it.
The board advances eight shift clocks per byte, one per instruction
boundary while a transfer is active. This preserves transfer order and
interrupts. Individual CB1/CB2 waveforms and their timing are unmodeled.

```device
source shiftMode "Shift direction and clock source" : 8 {
  acr = register ACR
  return and(acr, u8($1C))
}

source shifting "A byte is still on the wire" : flag {
  clocks = register SHIFT_CLOCKS
  return not(zero(clocks))
}

action beginShift "Clock eight bits between the keyboard and SR" (byte: 8) {
  SHIFT_BYTE <- byte
  SHIFT_CLOCKS <- u8(8)
}

action tickShift "Latch the byte and request an interrupt on the eighth clock" {
  clocks = register SHIFT_CLOCKS
  when not(zero(clocks)) {
    SHIFT_CLOCKS <- subtract(clocks, u8(1))
    when equal(clocks, u8(1)) {
      byte = register SHIFT_BYTE
      SR <- byte
      SHIFT_PENDING <- 1
    }
  }
}

source readSR "Acknowledge the shift interrupt and read SR" : 8 {
  value = register SR
  SHIFT_PENDING <- 0
  return value
}

source writeSR "Acknowledge SR and transmit in external-clock output mode" (byte: 8): flag {
  SR <- byte
  SHIFT_PENDING <- 0
  mode = source shiftMode()
  when equal(mode, u8($1C)) {
    perform beginShift(byte)
  }
  return 1
}
```

## Register bindings

The ROM uses the documented register numbers. The machine chapter supplies
their physical spacing on the upper byte lane.

```device
source writeORA "Write ORA" (byte: 8): flag {
  ORA <- byte
  return 1
}

source writeORB "Write ORB" (byte: 8): flag {
  ORB <- byte
  return 1
}

source readDDRA "Read DDRA" : 8 {
  value = register DDRA
  return value
}

source writeDDRA "Write DDRA" (byte: 8): flag {
  DDRA <- byte
  return 1
}

source readDDRB "Read DDRB" : 8 {
  value = register DDRB
  return value
}

source writeDDRB "Write DDRB" (byte: 8): flag {
  DDRB <- byte
  return 1
}

source readACR "Read ACR" : 8 {
  value = register ACR
  return value
}

source writeACR "Write ACR" (byte: 8): flag {
  previous = source shiftMode()
  when not(equal(previous, and(byte, u8($1C)))) {
    SHIFT_CLOCKS <- u8(0)
  }
  ACR <- byte
  return 1
}

source readPCR "Read PCR" : 8 {
  value = register PCR
  return value
}

source writePCR "Write PCR" (byte: 8): flag {
  PCR <- byte
  return 1
}

interface MacVia {
  size 16
  initialize reset
  reset reset
  validate validState
  view overlay
  view screenBase
  view irq
  view diskSelect
  view speedBuffer
  view speakerEnabled
  view speakerVolume
  input setMouseButton
  input setMousePhase
  view shifting
  view shiftMode
  input beginShift
  input tickShift
  input tickTimer2
  input verticalBlank
  read 0 pinsB
  write 0 writeORB
  read 1 readHandshakeA
  write 1 writeHandshakeA
  read 2 readDDRB
  write 2 writeDDRB
  read 3 readDDRA
  write 3 writeDDRA
  read 8 timerLow
  write 8 latchLow
  read 9 timerHigh
  write 9 loadTimer
  read 10 readSR
  write 10 writeSR
  read 11 readACR
  write 11 writeACR
  read 12 readPCR
  write 12 writePCR
  read 13 flags
  write 13 clearFlags
  read 14 enables
  write 14 changeEnables
  read 15 pinsA
  write 15 writeORA
}
```

[hardware]: https://mirrors.apple2.org.za/www.bitsavers.org/pdf/apple/mac/Inside_Macintosh_Hardware_198502.pdf
