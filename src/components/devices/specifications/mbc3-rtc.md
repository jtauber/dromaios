# MBC3 · Keeping time on the cartridge

An [MBC3](mbc3.md) board with a timer has a 32,768 Hz crystal of
its own. The battery powers it when the console is switched off.
Reading the time takes several instructions. What if the seconds
roll over between the first and last reads? The controller takes
a copy of all five bytes on a single command. Games can read that
copy at leisure while the live counters continue.

| Selector | Counter | Stored bits |
| --- | --- | --- |
| `08` | Seconds | 5–0 |
| `09` | Minutes | 5–0 |
| `0A` | Hours | 4–0 |
| `0B` | Days, low byte | 7–0 |
| `0C` | Day high bit, halt and day carry | 0, 6, 7 |

The five addresses below are offsets from selector `08`. The laboratory
can inspect both copies without issuing a latch command.

```device
device "mbc3-rtc"

state {
  array LIVE: 8[5]
  array CAPTURE: 8[5]
  register PHASE: 32
  latch ARMED
}
action initialize "Start an empty clock" {
  LIVE[] <- u8(0)
  CAPTURE[] <- u8(0)
  PHASE <- u32(0)
  ARMED <- 0
}
source validTime "Check the connected bits in a set of counters" (seconds: 8, minutes: 8, hours: 8, control: 8): flag {
  short: flag = lessThan(or(seconds, minutes), u8(64), unsigned)
  return and(short, and(lessThan(hours, u8(32), unsigned), zero(and(control, u8($3E)))))
}
source validState "Both copies fit the registers and the divider is below one second" : flag {
  liveSeconds = array LIVE[u8(0)]
  liveMinutes = array LIVE[u8(1)]
  liveHours = array LIVE[u8(2)]
  liveControl = array LIVE[u8(4)]
  live = source validTime(liveSeconds, liveMinutes, liveHours, liveControl)
  savedSeconds = array CAPTURE[u8(0)]
  savedMinutes = array CAPTURE[u8(1)]
  savedHours = array CAPTURE[u8(2)]
  savedControl = array CAPTURE[u8(4)]
  saved = source validTime(savedSeconds, savedMinutes, savedHours, savedControl)
  phase = register PHASE
  return and(and(live, saved), lessThan(phase, u32(1048576), unsigned))
}
action latchClock "A zero followed by a one captures all five registers" (byte: 8) {
  armed = latch ARMED
  when and(armed, equal(byte, u8(1))) {
    seconds = array LIVE[u8(0)]
    CAPTURE[u8(0)] <- seconds
    minutes = array LIVE[u8(1)]
    CAPTURE[u8(1)] <- minutes
    hours = array LIVE[u8(2)]
    CAPTURE[u8(2)] <- hours
    days = array LIVE[u8(3)]
    CAPTURE[u8(3)] <- days
    control = array LIVE[u8(4)]
    CAPTURE[u8(4)] <- control
  }
  ARMED <- zero(byte)
}
source readCounter "Read the last capture" (index: 8): 8 {
  stored = array CAPTURE[and(index, u8(3))]
  control = array CAPTURE[u8(4)]
  return select(bit(index, 2), control, stored)
}
source writeCounter "Only a seconds write resets the divider" (index: 8, byte: 8): flag {
  short = select(lessThan(index, u8(2), unsigned), u8($3F), u8($1F))
  mask = select(equal(index, u8(3)), u8($FF), short)
  when bit(index, 2) {
    LIVE[u8(4)] <- and(byte, u8($C1))
  }
  when not(bit(index, 2)) {
    LIVE[and(index, u8(3))] <- and(byte, mask)
  }
  when zero(index) {
    PHASE <- u32(0)
  }
  return 1
}
```

## What counts as a rollover?

The usual second after 59 is zero with a carry to the next counter.
The six physical bits can also store 60 through 63. A counter set to
63 wraps to zero on the next tick **without** carrying. The five hour
bits behave similarly above 23. These edge cases are observable in
[rtc3test](https://github.com/aaaaaa123456789/rtc3test/blob/master/tests.md).

For time spent switched off we can feed the counters whole days,
hours, minutes and seconds in one operation. Each increment below is
at most a whole period including an incoming carry. A counter already
past its normal range can therefore wrap at most once without carrying.

```device
source advanceCounter "Add one component and report a normal carry" (index: 8, amount: 8, period: 8, mask: 8): 8 {
  old = array LIVE[and(index, u8(3))]
  total = add(old, amount)
  carry: flag = and(lessThan(old, period, unsigned), not(lessThan(total, period, unsigned)))
  LIVE[and(index, u8(3))] <- select(carry, subtract(total, period), and(total, mask))
  return select(carry, u8(1), u8(0))
}
action advance "Add elapsed time unless the clock is halted" (days: 32, hours: 8, minutes: 8, seconds: 8) {
  control = array LIVE[u8(4)]
  when not(bit(control, 6)) {
    minute = source advanceCounter(u8(0), seconds, u8(60), u8(63))
    hour = source advanceCounter(u8(1), add(minutes, minute), u8(60), u8(63))
    day = source advanceCounter(u8(2), add(hours, hour), u8(24), u8(31))
    low = array LIVE[u8(3)]
    count = concat(and(control, u8(1)), low)
    total = add(add(extend(count, 32), days), extend(day, 32))
    overflow: flag = or(bit(control, 7), not(lessThan(total, u32(512), unsigned)))
    LIVE[u8(3)] <- truncate(total, 8)
    LIVE[u8(4)] <- or(select(overflow, u8(128), u8(0)), select(bit(total, 8), u8(1), u8(0)))
  }
}
```

## One second on two oscillators

At nominal speed the console completes 1,048,576 four-clock cycles
in one second. We count those cycles while running, including during
CPU HALT. We assume ideal oscillators and ignore crystal drift.
Setting bit 6 in the cartridge control register freezes even a partial
second. Clearing it resumes the same interval. Bit 7 stays set after
day 511 until software clears it.

```device
action tick "One four-clock console cycle" {
  control = array LIVE[u8(4)]
  when not(bit(control, 6)) {
    phase = register PHASE
    next = add(phase, u32(1))
    PHASE <- and(next, u32($FFFFF))
    when bit(next, 20) {
      perform advance(u32(0), u8(0), u8(0), u8(1))
    }
  }
}

interface Mbc3Rtc {
  size 5
  initialize initialize
  reset initialize
  validate validState
  input latchClock
  input tick
  input advance
  read * readCounter
  write * writeCounter
}
```
## When power returns

The [battery file](../../../machines/sm83/rtc-save.ts) follows the
[48-byte BGB format](https://bgb.bircd.org/rtcsave.html). After the
physical RAM come five live and five captured values, each in a
little-endian 32-bit field, then a 64-bit Unix timestamp in seconds.
The browser supplies the timestamp. On power-up only the live counters
advance. Future or unknown timestamps add no time. A halted clock
stays halted. Battery files have whole-second precision.

A checkpoint retains PHASE and ARMED along with both sets of counters.
It never consults the host clock. The [machine guide](../../../machines/sm83/game-boy.md#reading-the-cartridge-clock)
shows how to follow a capture in the laboratory. See also
[Pan Docs](https://gbdev.io/pandocs/MBC3.html) for the register map.
