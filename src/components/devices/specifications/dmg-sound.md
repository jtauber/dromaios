# The original Game Boy sound circuit

The 1989 Game Boy has a single loudspeaker, but plug in headphones and
the two sides can carry quite different sounds. Its DMG chip makes four
signals in parallel. Two trace rectangular pulses, one plays a repeating
table of samples, and one uses a shift register to make noise. The CPU
programs the circuit and can then go to sleep. The oscillators keep time.

The [machine](../../../machines/sm83/game-boy.md) maps this device at
`$FF10–$FF3F`. Each of the four rows gets five addresses, even though
some of them have no register behind them. Here and throughout the chapter
the hardware channel numbers 1–4 correspond to array indices 0–3.

| Channel | First | Length | Level | Rate | Trigger |
| --- | --- | --- | --- | --- | --- |
| 1 · Pulse | NR10 sweep | NR11 duty | NR12 envelope | NR13 | NR14 |
| 2 · Pulse | — | NR21 duty | NR22 envelope | NR23 | NR24 |
| 3 · Wave | NR30 DAC | NR31 | NR32 shift | NR33 | NR34 |
| 4 · Noise | — | NR41 | NR42 envelope | NR43 polynomial | NR44 |

The [register descriptions](https://gbdev.io/pandocs/Audio_Registers.html)
give the programming interface. The [circuit notes](https://gbdev.io/pandocs/Audio_details.html)
explain why the counters, wave buffer and channel enables have to survive
between writes. A CPU read alone cannot tell us their values.

```device
device "dmg-sound"

state {
  array PORT: 8[32]
  array WAVE: 8[16]
  array RUNNING: 8[4]
  array DAC: 8[4]
  array LENGTH: 16[4]
  array LEVEL: 8[4]
  array ENVELOPE: 8[4]
  array TIMER: 16[4]
  array POSITION: 8[4]
  array PULSE_READY: 8[2]

  register SHADOW: 16
  register SWEEP_TIMER: 8
  latch SWEEPING
  latch SUBTRACTED
  register BUFFER: 8
  latch FETCHING
  register LFSR: 16
  register NOISE_TIMER: 32

  latch POWER
  latch DIV_HIGH
  register PHASE: 8
  register SAMPLES: 8
  array SUM: 16[2]
  array CHARGE: 32[2]
  array OUTPUT: 16[2]
  latch CONNECTED
}
source base "Offset of the first register in a channel" (channel: 8): 8 {
  return add(channel, shiftBits(channel, left, 2))
}
source frequency "Join the three high bits to the write-only low byte" (channel: 8): 16 {
  start = source base(channel)
  low = array PORT[and(add(start, u8(3)), u8(31))]
  high = array PORT[and(add(start, u8(4)), u8(31))]
  return concat(and(high, u8(7)), low)
}
source period "Ticks per oscillator step" (channel: 8): 16 {
  code = source frequency(channel)
  return subtract(u16(2048), code)
}
```

## Power and length

Bit 7 of NR52 connects power. Switching off clears the control registers,
but leaves the 16 wave bytes and, on this original model, the four length
counters intact. Even with power off a write can set the length. The
divider input and the stream going to the headphones run independently
of this switch.

```device
action powerDown "Clear the sequencer, controls and generators" {
  POWER <- 0
  PHASE <- u8(0)
  PORT[] <- u8(0)
  RUNNING[] <- u8(0)
  DAC[] <- u8(0)
  LEVEL[] <- u8(0)
  ENVELOPE[] <- u8(0)
  TIMER[] <- u16(0)
  POSITION[] <- u8(0)
  PULSE_READY[] <- u8(0)
  SHADOW <- u16(0)
  SWEEP_TIMER <- u8(0)
  SWEEPING <- 0
  SUBTRACTED <- 0
  BUFFER <- u8(0)
  FETCHING <- 0
  LFSR <- u16(0)
  NOISE_TIMER <- u32(0)
}
action initialize "Cartridge entry after the boot sound" {
  perform powerDown()
  POWER <- 1
  DIV_HIGH <- 0
  SAMPLES <- u8(0)
  SUM[] <- u16(0)
  CHARGE[] <- u32(0)
  OUTPUT[] <- u16(0)
  CONNECTED <- 0
  LENGTH[] <- u16(0)
  WAVE[] <- u8(0)
  PORT[u8(1)] <- u8($80)
  PORT[u8(2)] <- u8($F3)
  PORT[u8(20)] <- u8($77)
  PORT[u8(21)] <- u8($F3)
  DAC[u8(0)] <- u8(1)
  RUNNING[u8(0)] <- u8(1)
  TIMER[u8(0)] <- u16(2048)
}
source capacity "Wave has an eight-bit length field, the others six" (channel: 8): 16 {
  return select(equal(channel, u8(2)), u16(256), u16(64))
}
action countLength "Count down once and gate the generator at zero" (channel: 8) {
  count = array LENGTH[and(channel, u8(3))]
  when not(zero(count)) {
    LENGTH[and(channel, u8(3))] <- subtract(count, u16(1))
    when equal(count, u16(1)) {
      RUNNING[and(channel, u8(3))] <- u8(0)
    }
  }
}
action clockLength "Bit 6 enables automatic shutoff" (channel: 8) {
  start = source base(channel)
  control = array PORT[and(add(start, u8(4)), u8(31))]
  when bit(control, 6) {
    perform countLength(channel)
  }
}
```

## Pulse 1 can sweep its frequency

On a trigger, NR13 and NR14 supply a private copy of the frequency code.
The sweep divides that copy by a power of two and adds or subtracts
the result. Increasing the code **shortens** the period. A sum of 2048
or more kills the channel. The circuit checks once on trigger, and again
after each update to see whether the *next* step would overflow. Writing
the frequency directly during a sweep leaves the private copy alone.

```device
source pace "A zero timer field counts eight steps" (value: 8): 8 {
  return select(zero(value), u8(8), value)
}
source sweepPace "Bits 6–4 of NR10" : 8 {
  control = array PORT[u8(0)]
  return and(shiftBits(control, right, 4), u8(7))
}
action calculateSweep "Try the next frequency, optionally writing it back" (commit: flag) {
  control = array PORT[u8(0)]
  shift = and(control, u8(7))
  old = register SHADOW
  delta = iterate(shift, old) {
    return shiftBits(delta, right, 1)
  }
  decrease: flag = bit(control, 3)
  when decrease {
    SUBTRACTED <- 1
  }
  result = select(decrease, subtract(old, delta), add(old, delta))
  overflow: flag = bit(result, 11)
  when overflow {
    RUNNING[u8(0)] <- u8(0)
  }
  when and(commit, not(overflow)) {
    SHADOW <- result
    PORT[u8(3)] <- lowByte(result)
    high = array PORT[u8(4)]
    PORT[u8(4)] <- or(and(high, u8($F8)), highByte(result))
  }
}
action startSweep "Take a shadow copy and test for immediate overflow" {
  code = source frequency(u8(0))
  SHADOW <- code
  SUBTRACTED <- 0
  control = array PORT[u8(0)]
  rate = source sweepPace()
  reload = source pace(rate)
  SWEEP_TIMER <- reload
  shifted: flag = not(zero(and(control, u8(7))))
  SWEEPING <- or(shifted, not(zero(rate)))
  when shifted {
    perform calculateSweep(0)
  }
}
action clockSweep "Clock the sweep timer at 128 Hz" {
  enabled = latch SWEEPING
  when enabled {
    count = register SWEEP_TIMER
    SWEEP_TIMER <- subtract(count, u8(1))
    when equal(count, u8(1)) {
      rate = source sweepPace()
      reload = source pace(rate)
      SWEEP_TIMER <- reload
      when not(zero(rate)) {
        control = array PORT[u8(0)]
        shifted: flag = not(zero(and(control, u8(7))))
        perform calculateSweep(shifted)
        running = array RUNNING[u8(0)]
        when and(shifted, not(zero(running))) {
          perform calculateSweep(0)
        }
      }
    }
  }
}
```

## The slow clocks

The falling edge of bit 12 of the system divider occurs every 8192
clocks, or 512 times a second. Resetting DIV while that bit is high
also supplies an edge. PHASE records the step **about to run**.

| Step | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Length | ✓ | | ✓ | | ✓ | | ✓ | |
| Sweep | | | ✓ | | | | ✓ | |
| Envelope | | | | | | | | ✓ |

The envelope starts at the high nibble of the level register and
moves one unit at a time, stopping at 0 or 15. A zero pace holds the
level. Wave has a separate volume selector instead.

```device
action clockEnvelope "Move one step when the envelope timer expires" (channel: 8) {
  count = array ENVELOPE[and(channel, u8(3))]
  when not(zero(count)) {
    ENVELOPE[and(channel, u8(3))] <- subtract(count, u8(1))
    when equal(count, u8(1)) {
      start = source base(channel)
      control = array PORT[and(add(start, u8(2)), u8(31))]
      rate = and(control, u8(7))
      rising: flag = bit(control, 3)
      level = array LEVEL[and(channel, u8(3))]
      limit = select(rising, u8(15), u8(0))
      when and(not(zero(rate)), not(equal(level, limit))) {
        LEVEL[and(channel, u8(3))] <- select(rising, add(level, u8(1)), subtract(level, u8(1)))
        ENVELOPE[and(channel, u8(3))] <- rate
      }
    }
  }
}
action sequence "Distribute one DIV falling edge" {
  phase = register PHASE
  when not(bit(phase, 0)) {
    perform clockLength(u8(0))
    perform clockLength(u8(1))
    perform clockLength(u8(2))
    perform clockLength(u8(3))
    when bit(phase, 1) {
      perform clockSweep()
    }
  }
  when equal(phase, u8(7)) {
    perform clockEnvelope(u8(0))
    perform clockEnvelope(u8(1))
    perform clockEnvelope(u8(3))
  }
  PHASE <- and(add(phase, u8(1)), u8(7))
}
```
## The fast clocks

The two pulse counters advance once per machine cycle (four clocks).
Eight steps make a complete waveform. NR11 or NR21 selects one of
`00000001`, `10000001`, `10000111` and `01111110`. A trigger reloads
the timer without resetting the duty position. After power-up the first
step stays low until the timer has advanced.

```device
action tickPulse "Advance one duty sequencer" (channel: 8) {
  running = array RUNNING[and(channel, u8(3))]
  when not(zero(running)) {
    count = array TIMER[and(channel, u8(3))]
    TIMER[and(channel, u8(3))] <- subtract(count, u16(1))
    when equal(count, u16(1)) {
      reload = source period(channel)
      TIMER[and(channel, u8(3))] <- reload
      old = array POSITION[and(channel, u8(3))]
      POSITION[and(channel, u8(3))] <- and(add(old, u8(1)), u8(7))
      PULSE_READY[and(channel, u8(1))] <- u8(1)
    }
  }
}
source pulseLevel "Gate the envelope by the current duty bit" (channel: 8): 8 {
  start = source base(channel)
  duty = array PORT[and(add(start, u8(1)), u8(31))]
  step = array POSITION[and(channel, u8(3))]
  first: flag = zero(step)
  last: flag = equal(step, u8(7))
  ends: flag = or(first, last)
  eighth: flag = and(not(bit(duty, 6)), last)
  quarter: flag = and(bit(duty, 6), ends)
  half: flag = and(not(bit(duty, 6)), or(first, lessThan(u8(4), step, unsigned)))
  threeQuarters: flag = and(bit(duty, 6), not(ends))
  narrow: flag = and(not(bit(duty, 7)), or(eighth, quarter))
  wide: flag = and(bit(duty, 7), or(half, threeQuarters))
  high: flag = or(narrow, wide)
  ready = array PULSE_READY[and(channel, u8(1))]
  level = array LEVEL[and(channel, u8(3))]
  return select(and(high, not(zero(ready))), level, u8(0))
}
```

Wave plays 32 four-bit samples, high nibble first in each byte. Its
counter advances twice per machine cycle. On trigger the old sample
lingers while the timer starts up. The first new sample is number 1.
During playback the CPU can only get at wave RAM in the short window
when the generator fetches a byte. All 16 addresses then point at it.

Another peculiarity of the DMG is that a retrigger just as the channel
is about to read can overwrite the start of the table. The first four
bytes contribute just one byte. Later groups contribute all four.

```device
action tickWave "Advance the wave counter by two clocks" {
  FETCHING <- 0
  running = array RUNNING[u8(2)]
  when not(zero(running)) {
    count = array TIMER[u8(2)]
    TIMER[u8(2)] <- subtract(count, u16(1))
    when equal(count, u16(1)) {
      reload = source period(u8(2))
      TIMER[u8(2)] <- reload
      old = array POSITION[u8(2)]
      index = and(add(old, u8(1)), u8(31))
      POSITION[u8(2)] <- index
      pair = array WAVE[and(shiftBits(index, right, 1), u8(15))]
      BUFFER <- pair
      FETCHING <- 1
    }
  }
}
source waveLevel "Select a nibble and apply NR32's attenuation" : 8 {
  pair = register BUFFER
  index = array POSITION[u8(2)]
  sample = select(bit(index, 0), and(pair, u8(15)), shiftBits(pair, right, 4))
  control = array PORT[u8(12)]
  quiet = select(bit(control, 5), shiftBits(sample, right, 2), shiftBits(sample, right, 1))
  return select(bit(control, 6), quiet, select(bit(control, 5), sample, u8(0)))
}
action retriggerWave "Model the collision between a trigger and a fetch" {
  playing = array RUNNING[u8(2)]
  remaining = array TIMER[u8(2)]
  when and(not(zero(playing)), equal(remaining, u16(1))) {
    index = array POSITION[u8(2)]
    byte = and(shiftBits(add(index, u8(1)), right, 1), u8(15))
    group = and(byte, u8(12))
    when zero(group) {
      value = array WAVE[and(byte, u8(15))]
      WAVE[u8(0)] <- value
    }
    when not(zero(group)) {
      iterate(u8(4)) {
        offset: 8 = u8(0)
        step {
          value = array WAVE[and(add(group, offset), u8(15))]
          WAVE[and(offset, u8(3))] <- value
          next offset = add(offset, u8(1))
        }
      }
    }
  }
  reload = source period(u8(2))
  TIMER[u8(2)] <- add(reload, u16(3))
  POSITION[u8(2)] <- u8(0)
  FETCHING <- 0
}
```

Noise uses a linear feedback shift register. Equal low bits feed a one
into bit 14. In short mode the same bit also goes into bit 6, making a
much shorter repeating sequence. This is the complemented representation
of a register starting with all ones and using XOR feedback.

```device
source noisePeriod "NR43 divisor and power of two, in machine cycles" : 32 {
  control = array PORT[u8(18)]
  divisor = and(control, u8(7))
  base = select(zero(divisor), u8(2), shiftBits(divisor, left, 2))
  delay = iterate(shiftBits(control, right, 4), extend(base, 32)) {
    return shiftBits(delay, left, 1)
  }
  return delay
}
action tickNoise "Shift on timer expiry unless the shift field is 14 or 15" {
  running = array RUNNING[u8(3)]
  when not(zero(running)) {
    count = register NOISE_TIMER
    NOISE_TIMER <- subtract(count, u32(1))
    when equal(count, u32(1)) {
      reload = source noisePeriod()
      NOISE_TIMER <- reload
      control = array PORT[u8(18)]
      when lessThan(control, u8($E0), unsigned) {
        old = register LFSR
        feedback: flag = not(xor(bit(old, 0), bit(old, 1)))
        mask = select(bit(control, 3), u16($4040), u16($4000))
        shifted = and(shiftBits(old, right, 1), xor(mask, u16($FFFF)))
        LFSR <- or(shifted, select(feedback, mask, u16(0)))
      }
    }
  }
}
source noiseLevel "Gate the envelope by the output bit" : 8 {
  noise = register LFSR
  level = array LEVEL[u8(3)]
  return select(bit(noise, 0), level, u8(0))
}
```

## Starting a channel

Turning off a digital-to-analogue converter (DAC) immediately silences
its channel. A trigger only starts a channel whose DAC is connected.
Enabling length just after a length step can consume a count immediately.
A trigger with a zero counter reloads it, subject to that same timing rule.

```device
action trigger "Restart the selected generator" (channel: 8, shorten: flag) {
  count = array LENGTH[and(channel, u8(3))]
  when zero(count) {
    full = source capacity(channel)
    LENGTH[and(channel, u8(3))] <- select(shorten, subtract(full, u16(1)), full)
  }
  when equal(channel, u8(2)) {
    perform retriggerWave()
  }
  when not(equal(channel, u8(2))) {
    start = source base(channel)
    control = array PORT[and(add(start, u8(2)), u8(31))]
    LEVEL[and(channel, u8(3))] <- shiftBits(control, right, 4)
    phase = register PHASE
    reload = source pace(and(control, u8(7)))
    ENVELOPE[and(channel, u8(3))] <- add(reload, select(equal(phase, u8(7)), u8(1), u8(0)))
  }
  when lessThan(channel, u8(2), unsigned) {
    reload = source period(channel)
    TIMER[and(channel, u8(3))] <- reload
  }
  when equal(channel, u8(3)) {
    reload = source noisePeriod()
    NOISE_TIMER <- reload
    LFSR <- u16(0)
  }
  dac = array DAC[and(channel, u8(3))]
  RUNNING[and(channel, u8(3))] <- dac
  when zero(channel) {
    perform startSweep()
  }
}
action channelWrite "Decode a row of five registers" (address: 8, byte: 8) {
  lower = select(lessThan(address, u8(5), unsigned), u8(0), u8(1))
  upper = select(lessThan(address, u8(15), unsigned), u8(2), u8(3))
  channel = select(lessThan(address, u8(10), unsigned), lower, upper)
  start = source base(channel)
  field = subtract(address, start)
  wave: flag = equal(channel, u8(2))
  when equal(field, u8(1)) {
    full = source capacity(channel)
    length = and(extend(byte, 16), subtract(full, u16(1)))
    LENGTH[and(channel, u8(3))] <- subtract(full, length)
  }
  power = latch POWER
  when power {
    old = array PORT[and(address, u8(31))]
    PORT[and(address, u8(31))] <- byte
    subtracted = latch SUBTRACTED
    when and(zero(address), and(subtracted, not(bit(byte, 3)))) {
      RUNNING[u8(0)] <- u8(0)
    }
    when equal(field, select(wave, u8(0), u8(2))) {
      enabled: flag = not(zero(and(byte, select(wave, u8($80), u8($F8)))))
      DAC[and(channel, u8(3))] <- select(enabled, u8(1), u8(0))
      when not(enabled) {
        RUNNING[and(channel, u8(3))] <- u8(0)
      }
    }
    when equal(field, u8(4)) {
      phase = register PHASE
      shorten: flag = and(bit(phase, 0), bit(byte, 6))
      when and(shorten, not(bit(old, 6))) {
        perform countLength(channel)
      }
      when bit(byte, 7) {
        perform trigger(channel, shorten)
      }
    }
  }
}
```
## The bus

NR52 reports which generators are running independently of the mix.
Write-only bits read back as ones. Wave RAM has its own bus arbitration.

```device
source status "NR52 power and four active bits" : 8 {
  power = latch POWER
  one = array RUNNING[u8(0)]
  two = array RUNNING[u8(1)]
  three = array RUNNING[u8(2)]
  four = array RUNNING[u8(3)]
  low = or(one, shiftBits(two, left, 1))
  high = or(shiftBits(three, left, 2), shiftBits(four, left, 3))
  return or(select(power, u8($F0), u8($70)), or(low, high))
}
source waveAddress "Redirect to the current fetch or signal a blocked access with FF" (address: 8): 8 {
  running = array RUNNING[u8(2)]
  position = array POSITION[u8(2)]
  fetching = latch FETCHING
  current = select(fetching, shiftBits(position, right, 1), u8($FF))
  return select(zero(running), and(address, u8(15)), current)
}
source readByte "Apply the read masks to the programmed ports" (address: 8): 8 {
  byte = array PORT[and(address, u8(31))]
  sweep = select(zero(address), u8($80), u8($FF))
  duty: flag = or(equal(address, u8(1)), equal(address, u8(6)))
  pulse = select(duty, u8($3F), sweep)
  dac = select(equal(address, u8(10)), u8($7F), pulse)
  wave = select(equal(address, u8(12)), u8($9F), dac)
  pulseTrigger: flag = or(equal(address, u8(4)), equal(address, u8(9)))
  otherTrigger: flag = or(equal(address, u8(14)), equal(address, u8(19)))
  mask = select(or(pulseTrigger, otherTrigger), u8($BF), wave)
  envelope: flag = or(or(equal(address, u8(2)), equal(address, u8(7))), equal(address, u8(17)))
  mixer: flag = equal(and(address, u8($FE)), u8(20))
  full: flag = or(envelope, or(equal(address, u8(18)), mixer))
  port = select(full, byte, or(byte, mask))
  flags = source status()
  control = select(equal(address, u8(22)), flags, port)
  index = source waveAddress(address)
  value = array WAVE[and(index, u8(15))]
  sample = select(equal(index, u8($FF)), u8($FF), value)
  return select(bit(address, 5), sample, control)
}
source writeByte "Program a channel, the mixer, power or wave RAM" (address: 8, byte: 8): flag {
  when lessThan(address, u8(20), unsigned) {
    perform channelWrite(address, byte)
  }
  power = latch POWER
  when and(power, equal(and(address, u8($FE)), u8(20))) {
    PORT[and(address, u8(31))] <- byte
  }
  when equal(address, u8(22)) {
    when not(bit(byte, 7)) {
      perform powerDown()
    }
    POWER <- bit(byte, 7)
  }
  when bit(address, 5) {
    index = source waveAddress(address)
    when not(equal(index, u8($FF))) {
      WAVE[and(index, u8(15))] <- byte
    }
  }
  return 1
}
```

## Two mixes from four channels

Each DAC slopes down from +15 to −15 as its input goes from 0 to 15.
A stopped generator supplies digital zero to its DAC. Disconnecting the
DAC itself removes even that constant contribution. We add two readings
per machine cycle to include both wave steps. The other generators hold
their value over the pair.

NR51 has a switch for each channel in each ear. Bits 7–4 feed the left
mix and bits 3–0 the right. NR50 sets each side's gain from 1 to 8. To
mute a side, open its four switches. Turning its gain down to 1 still
lets a signal through.

```device
source convert "Sum two readings from one inverted DAC" (channel: 8, pair: 8): 16 {
  dac = array DAC[and(channel, u8(3))]
  running = array RUNNING[and(channel, u8(3))]
  digital = select(zero(running), u8(0), pair)
  analogue = subtract(u16(30), extend(shiftBits(digital, left, 1), 16))
  return select(zero(dac), u16(0), analogue)
}
action mix "Route four signed contributions and scale a single ear" (side: 8, switches: 8, volume: 8, one: 16, two: 16, three: 16, four: 16) {
  pulses = add(select(bit(switches, 0), one, u16(0)), select(bit(switches, 1), two, u16(0)))
  other = add(select(bit(switches, 2), three, u16(0)), select(bit(switches, 3), four, u16(0)))
  gain = add(and(volume, u8(7)), u8(1))
  scaled = truncate(multiply(add(pulses, other), extend(gain, 16)), 16)
  sum = array SUM[and(side, u8(1))]
  SUM[and(side, u8(1))] <- add(sum, scaled)
}
action listen "Collect one machine cycle for both outputs" (wavePair: 8) {
  pulse1 = source pulseLevel(u8(0))
  pulse2 = source pulseLevel(u8(1))
  noise = source noiseLevel()
  one = source convert(u8(0), add(pulse1, pulse1))
  two = source convert(u8(1), add(pulse2, pulse2))
  three = source convert(u8(2), wavePair)
  four = source convert(u8(3), add(noise, noise))
  routes = array PORT[u8(21)]
  volume = array PORT[u8(20)]
  perform mix(u8(0), shiftBits(routes, right, 4), shiftBits(volume, right, 4), one, two, three, four)
  perform mix(u8(1), routes, volume, one, two, three, four)
  CONNECTED <- 1
}
```

### From the mixer to the headphones

A coupling capacitor removes a constant voltage from each output. We
approximate this analogue stage at 65,536 stereo pairs per second. Each
pair integrates 64 clocks. The largest magnitude before filtering is
32 readings × 4 channels × 15 × 8 = 15,360. Even a full reversal fits
in a signed 16-bit word.

At this rate the DMG charge fraction per pair is approximately
`1 − 0.999958⁶⁴ ≈ 11/4096`. We store the capacitor voltage with twelve
fractional bits. Subtract the old voltage to find the audible difference,
then move the capacitor towards the current input. With all DACs off the
capacitors retain their charge. A checkpoint keeps both charges **and**
any partial sums, even if the host is discarding the output.

```device
action filter "Remove DC and retain the capacitor charge" (side: 8) {
  sum = array SUM[and(side, u8(1))]
  charge = array CHARGE[and(side, u8(1))]
  input = shiftBits(signExtend(sum, 32), left, 12)
  difference = subtract(input, charge)
  negative: flag = bit(difference, 31)
  magnitude = select(negative, subtract(u32(0), difference), difference)
  rounded = truncate(shiftBits(add(magnitude, u32(2048)), right, 12), 16)
  change = multiply(rounded, u16(11))
  connected = latch CONNECTED
  when connected {
    CHARGE[and(side, u8(1))] <- select(negative, subtract(charge, change), add(charge, change))
  }
  sample = select(negative, subtract(u16(0), rounded), rounded)
  OUTPUT[and(side, u8(1))] <- select(connected, sample, u16(0))
  SUM[and(side, u8(1))] <- u16(0)
}
action tick "Advance four clocks and publish a pair every sixteen cycles" (high: flag) {
  previous = latch DIV_HIGH
  DIV_HIGH <- high
  power = latch POWER
  when power {
    when and(previous, not(high)) {
      perform sequence()
    }
    perform tickPulse(u8(0))
    perform tickPulse(u8(1))
    perform tickNoise()
    perform tickWave()
    first = source waveLevel()
    perform tickWave()
    second = source waveLevel()
    a = array DAC[u8(0)]
    b = array DAC[u8(1)]
    c = array DAC[u8(2)]
    d = array DAC[u8(3)]
    when not(zero(or(or(a, b), or(c, d)))) {
      perform listen(add(first, second))
    }
  }
  samples = register SAMPLES
  SAMPLES <- and(add(samples, u8(1)), u8(15))
  when equal(samples, u8(15)) {
    perform filter(u8(0))
    perform filter(u8(1))
    CONNECTED <- 0
  }
}
source stereo "Last completed pair, signed left above signed right" : 32 {
  left = array OUTPUT[u8(0)]
  right = array OUTPUT[u8(1)]
  return concat(left, right)
}
source waveByte "Inspect the physical byte without taking the CPU bus" (index: 8): 8 {
  value = array WAVE[and(index, u8(15))]
  return value
}
```

## State and limits

We start with the [post-boot register values](https://gbdev.io/pandocs/Power_Up_Sequence.html),
pulse 1 enabled at zero envelope level, zeroed wave RAM and a reproducible
initial phase. We do not run the boot ROM or reproduce its sound.
The model excludes external cartridge audio (VIN), analogue distortion,
unit-specific power-up RAM, envelope glitches on live register writes and
sub-cycle variations between chip revisions.

```device
source validState "Check counter ranges and enabled channels" : flag {
  iterate(u8(4)) {
    channel: 8 = u8(0)
    valid: flag = 1
    step {
      running = array RUNNING[and(channel, u8(3))]
      dac = array DAC[and(channel, u8(3))]
      length = array LENGTH[and(channel, u8(3))]
      full = source capacity(channel)
      volume = array LEVEL[and(channel, u8(3))]
      envelope = array ENVELOPE[and(channel, u8(3))]
      position = array POSITION[and(channel, u8(3))]
      timer = array TIMER[and(channel, u8(3))]
      limit = select(equal(channel, u8(2)), u8(32), u8(8))
      start = source base(channel)
      enable = add(start, select(equal(channel, u8(2)), u8(0), u8(2)))
      control = array PORT[and(enable, u8(31))]
      mask = select(equal(channel, u8(2)), u8($80), u8($F8))
      expected = select(zero(and(control, mask)), u8(0), u8(1))
      active: flag = and(equal(dac, expected), not(lessThan(dac, running, unsigned)))
      level: flag = and(lessThan(volume, u8(16), unsigned), lessThan(envelope, u8(10), unsigned))
      maxTimer = select(equal(channel, u8(2)), u16(2051), u16(2048))
      pulseOrWave: flag = lessThan(channel, u8(3), unsigned)
      needsTimer: flag = and(pulseOrWave, not(zero(running)))
      ticking: flag = and(not(lessThan(maxTimer, timer, unsigned)), not(and(needsTimer, zero(timer))))
      timed: flag = and(lessThan(position, limit, unsigned), ticking)
      next channel = add(channel, u8(1))
      next valid = and(valid, and(and(active, level), and(timed, not(lessThan(full, length, unsigned)))))
    }
  }
  phase = register PHASE
  samples = register SAMPLES
  lfsr = register LFSR
  shadow = register SHADOW
  sweep = register SWEEP_TIMER
  timing: flag = and(lessThan(phase, u8(8), unsigned), lessThan(samples, u8(16), unsigned))
  pulse: flag = and(lessThan(shadow, u16(2048), unsigned), lessThan(sweep, u8(9), unsigned))
  remaining = register NOISE_TIMER
  playing = array RUNNING[u8(3)]
  noise: flag = and(not(bit(lfsr, 15)), or(zero(playing), not(zero(remaining))))
  return and(valid, and(timing, and(pulse, noise)))
}
interface DmgSound {
  size 48
  initialize initialize
  reset initialize
  validate validState
  input tick
  view frequency
  view period
  view noisePeriod
  view stereo
  view waveByte
  read * readByte
  write * writeByte
}
```
