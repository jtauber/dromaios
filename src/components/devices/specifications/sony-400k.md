# Sony 400K single-sided Macintosh drive

Each Sony drive presents one read line to the IWM. The three CA
lines and the VIA's SEL pin determine what that line carries. At one
address it reports disk insertion, at another it pulses with spindle speed,
and at another it carries the magnetic recording from the lower head.
[Apple drive specification, sections 2.17 and 3][drive]

## Head and spindle

With SEL low, the falling edge of LSTRB latches CA2 into the command selected
by CA1:CA0. Zero starts the motor or steps the head. A zero direction moves
toward track 79. The physical head stays on its track when the drive is
disabled. The model completes a step immediately and leaves settling delays
to the ROM's timer. Mounted images default to write-protected. The native
board can also mount a writable copy.

```device
device "sony-400k"

state {
  register TRACK: 8
  latch OUTWARD
  latch SPINNING
}

action disable "Release the drive without moving the head" {
  OUTWARD <- 0
  SPINNING <- 0
}

action initialize "Start at the outermost track" {
  TRACK <- u8(0)
  perform disable()
}

source validState "A single-sided drive has eighty cylinders" : flag {
  track = register TRACK
  return lessThan(track, u8(80), unsigned)
}

action command "Latch a drive command on the strobe's falling edge" (phases: 8, inserted: flag) {
  pair = and(phases, u8(3))
  high: flag = bit(phases, 2)
  when zero(pair) {
    OUTWARD <- high
  }
  when and(equal(pair, u8(1)), not(high)) {
    track = register TRACK
    outward = latch OUTWARD
    when and(outward, not(zero(track))) {
      TRACK <- subtract(track, u8(1))
    }
    when and(not(outward), lessThan(track, u8(79), unsigned)) {
      TRACK <- add(track, u8(1))
    }
  }
  when equal(pair, u8(2)) {
    SPINNING <- and(inserted, not(high))
  }
}

source cylinder "Current physical track" : 8 {
  track = register TRACK
  return track
}

source spinning "The motor is running" : flag {
  running = latch SPINNING
  return running
}
```

## Ejecting a disk

EJECT is the exception to the latch rule. With the drive enabled, SEL low
and all three CA lines high, the drive receives the pulse for as long as
LSTRB stays high. The host should hold it for 750 ± 25 ms. Reading the
EJECT line always returns one. To find out whether the disk is still
there, read the disk-in-place signal instead.
[Apple drive specification, sections 2.18, 3.1.2 and 3.2.8][drive]

The board counts uninterrupted VIA E periods. At the falling edge it
releases the disk if the pulse reached the minimum duration. This model
omits mechanical travel after the pulse and treats longer pulses as
sufficient.

```device
source ejectSignal "EJECT selected while LSTRB is high" (phases: 8, sel: flag): flag {
  return and(not(sel), equal(phases, u8(7)))
}

source minimumEjectMs "Shortest accepted eject pulse in milliseconds" : 16 {
  return u16(725)
}
```

## The sense multiplexer

SEL chooses a bank of eight inputs and CA2:CA0 selects the input within that bank.
A connected drive reports active-low disk-in-place and track-zero signals.
With SEL high and CA2:CA0 = 001, the active-low write-protect sense line
is low for a protected disk and high for a writable copy. STEP reads high once a step has completed,
and the single-sided and drive-installed signals read low. The board
supplies TACH and the disk bytes separately.

```device
source sense "Multiplex the drive signals onto the read line" (phases: 8, sel: flag, inserted: flag, writable: flag, tach: flag): flag {
  outward = latch OUTWARD
  running = latch SPINNING
  track = register TRACK
  direction: flag = and(equal(phases, u8(0)), outward)
  stepDone: flag = equal(phases, u8(1))
  motorOff: flag = and(equal(phases, u8(2)), not(running))
  released: flag = or(equal(phases, u8(3)), equal(phases, u8(5)))
  low: flag = or(or(direction, stepDone), or(motorOff, released))

  empty: flag = and(equal(phases, u8(0)), not(inserted))
  writeEnabled: flag = and(equal(phases, u8(1)), writable)
  awayFromZero: flag = and(equal(phases, u8(2)), not(zero(track)))
  pulse: flag = and(equal(phases, u8(3)), and(running, tach))
  unusedHigh: flag = or(equal(phases, u8(5)), equal(phases, u8(6)))
  high: flag = or(writeEnabled, or(or(empty, awayFromZero), or(pulse, unusedHigh)))
  return or(and(sel, high), and(not(sel), low))
}

interface Sony400k {
  size 1
  initialize initialize
  reset disable
  validate validState
  input command
  view cylinder
  view spinning
  view ejectSignal
  view minimumEjectMs
  view sense
}
```

## How the ROM measures speed

The drive produces sixty tachometer pulses per revolution. At 400 RPM that
gives 400 pulses per second. The ROM times the pulses with VIA Timer 2,
changes the low bytes of the sound buffer and measures again. A six-bit
seed in each byte sets the pulse width for one scanline. Ten successive
widths let the ROM request intermediate settings. The board approximates
motor speed by interpolating between the midpoints of Apple's two specified
speed ranges. It responds after ten samples and omits mechanical inertia.
[Apple drive specification, sections 2.17 and 3.2.4][drive] ·
[MAME's Macintosh PWM decoding](https://github.com/mamedev/mame/blob/master/src/mame/apple/mac128.cpp)

## What the head reads

A 400 KiB image provides 800 logical blocks. Each band of sixteen tracks
holds one fewer sector per track, from twelve on track 0 down to eight on
track 79. Each reconstructed address field carries the track, sector, side
and format plus their XOR check byte. Each data field carries the sector
number, twelve tag bytes, 512 payload bytes and a three-byte running
checksum. A raw sector image omits tags, so this profile supplies twelve
zeros when mounting a raw image. The Sony driver decodes the six-and-two disk bytes and compares
the checksums itself. Each lower-head data read consumes the next ready byte.
The model represents synchronization gaps with ready sync bytes, advances
the stream on reads and starts at the beginning of a track after a seek.
It does not simulate bit-cell timing or flux transitions. [Disk encoding](../mac-400k-disk.ts) ·
[Apple drive specification, section 5][drive]

## What the head writes

The Sony driver finds a sector by reading its address field. With the lower
head still on that sector it switches the IWM to write mode. The stream
starts with sync and `D5 AA AD`, followed by the translated sector number.
Groups of four GCR bytes carry three original bytes, with their three high
pairs packed into the first code. The rolling checksum also changes how
the next group decodes. The last group holds two bytes. Four checksum
codes and the `DE AA` epilogue complete the field.

When the write gate closes, the sector-image model checks the physical
slot, sector number, GCR codes, checksum and epilogue before replacing
one block. An interrupted or damaged field leaves the previous block in
place. The twelve tags survive subsequent reads and checkpoints with the
mounted medium. Only the 512 payload bytes belong to the raw image.
Formatting a track and recording damaged magnetic fields are outside this
sector-image model. [Sector encoder and decoder](../mac-400k-disk.ts)

[drive]: https://mirrors.apple2.org.za/www.bitsavers.org/pdf/apple/disk/sony/699-0285-A_400K_Disk_Dec84.pdf
