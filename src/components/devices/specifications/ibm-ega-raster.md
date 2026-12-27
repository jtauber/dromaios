# IBM Enhanced Graphics Adapter raster timing

The [XT with the EGA](../../../machines/8088/pc-xt-ega.md) can drive the
IBM 5154 in two ways. A 200-line picture uses the PC's oscillator. For
350 lines the adapter supplies a faster clock. The display recognizes
the two scan rates by the polarity of vertical sync. Software can watch
the pulse at either rate through the same status bit.

The [IBM adapter reference][ega] describes the two rates on page 6,
the status ports on pages 15–16, the sequencer on pages 19–20 and
the CRT controller on pages 25–43. The [display reference][display],
pages 1–3, describes the monitor. Its physical flyback time and the
width of the sync pulse at the connector are different quantities.

## From the oscillator to a dot

The adapter retains the registers and beam position. This decoder takes
the current register bytes as inputs, so reading a status port never
advances the clock. Miscellaneous Output bits 3–2 select the clock.
The two internal rates are 14,318,180 and 16,257,000 Hz. Divide both by
20 to work in integers. One master clock occupies 715,909 units of
phase. An XT oscillator tick advances the beam by 715,909 units on the
system clock or 812,850 on the enhanced clock. External clock sources
are absent here. The other two selector values retain the corresponding
internal rate during the BIOS switch test.

```device
device "ibm-ega-raster"

state {
}

action reset "The register decoder retains no state" {
}

source validState "All timing inputs come from the adapter" : flag {
  return 1
}

source masterPeriod "Phase units per period of the selected master clock" : 32 {
  return u32(715909)
}

source tickAdvance "Phase units per XT oscillator tick" (misc: 8): 32 {
  system = source masterPeriod()
  return select(bit(misc, 2), u32(812850), system)
}

source dotPeriod "Sequencer Clocking Mode bit 3 divides the dot clock by two" (clocking: 8): 32 {
  period = source masterPeriod()
  return select(bit(clocking, 3), add(period, period), period)
}

source characterDots "Sequencer Clocking Mode bit 0 selects eight or nine dots" (clocking: 8): 8 {
  return select(bit(clocking, 0), u8(8), u8(9))
}
```

## From the character clock to a frame

CR00 counts character periods. CR06 and CR07 bit 0 give the vertical
total. We use a two-count offset for both totals. IBM specifies this
offset for CR00 but describes CR06 without spelling out its bias.
The vertical offset is a model assumption shared with
[86Box's EGA timing calculation][86box]. It gives 262 scans in the IBM
ROM's 200-line modes and 366 in its 350-line modes. The display-enable
end in CR12 is inclusive. CR17 bit 2 can clock the vertical counter
once every two horizontal scans. Each scan still starts at dot zero.

```device
source lineDots "CR00 counts two fewer character periods than one scan" (total: 8, clocking: 8): 16 {
  width = source characterDots(clocking)
  characters = add(extend(total, 16), u16(2))
  return truncate(multiply(characters, extend(width, 16)), 16)
}

source scansPerCount "CR17 can divide the vertical counter input by two" (mode: 8): 16 {
  return select(bit(mode, 2), u16(2), u16(1))
}

source frameCounts "Nine-bit vertical total plus two" (total: 8, overflow: 8): 16 {
  high = select(bit(overflow, 0), u16(256), u16(0))
  return add(add(high, extend(total, 16)), u16(2))
}

source displayCounts "One past the last enabled counter value" (last: 8, overflow: 8): 16 {
  high = select(bit(overflow, 1), u16(256), u16(0))
  return add(add(high, extend(last, 16)), u16(1))
}
```

The [adapter](../ibm-ega.ts) multiplies the periods and advances the
resulting frame position with integer arithmetic. It carries excess
phase across the frame boundary and counts fields for blink and cursor
timing. Even the largest 32-bit tick interval fits exactly in a JavaScript
integer with these units. Checkpoints store whole XT ticks into the frame
and the remaining phase units. Earlier checkpoints used a rounded tick
count per scan. Restore those at the same scan and relative dot position.

## Watching the vertical pulse

CR10 and CR07 bit 2 select the first count of retrace. Only the low
four bits of CR11 select its end. For example, a start of 350 has low
nibble E. An end of B therefore gives a width of 13, finishing at 363.
The upper bits of CR11 control interrupt handling. This profile polls
status and does not deliver a vertical interrupt.

```device
source retraceStart "CR07 bit 2 is the ninth bit of CR10" (start: 8, overflow: 8): 16 {
  high = select(bit(overflow, 2), u16(256), u16(0))
  return add(high, extend(start, 16))
}

source retraceWidth "Distance to the end comparison, modulo sixteen" (start: 8, end: 8): 16 {
  return extend(and(subtract(end, start), u8(15)), 16)
}

source inRetrace "From the start count up to the end comparison" (line: 16, start: 16, width: 16): flag {
  return lessThan(subtract(line, start), width, unsigned)
}

source statusZero "Input Status 0 bit 7 goes low during retrace" (pulse: flag): 8 {
  return select(pulse, u8(0), u8($80))
}

source statusOne "Input Status 1 reports retrace, open pen switch and display inactivity" (pulse: flag, active: flag): 8 {
  base = select(pulse, u8($0C), u8($04))
  return select(active, base, or(base, u8(1)))
}

interface IbmEgaRaster {
  size 1
  initialize reset
  reset reset
  validate validState
  view tickAdvance
  view dotPeriod
  view characterDots
  view lineDots
  view scansPerCount
  view frameCounts
  view displayCounts
  view retraceStart
  view retraceWidth
  view inRetrace
  view statusZero
  view statusOne
}
```

Input Status 1 is at `3DAh` or `3BAh`. Bit 3 marks the pulse.
Reading the active port also resets attribute programming to the index
phase. Input Status 0 at `3C2h` combines the opposite pulse polarity
with the selected monitor switch.

There is a discrepancy on bit 0 of Input Status 1. Page 16 of the
August 1984 reference says it goes low during retrace. Here it goes
high outside the enabled picture, including the time on either side
of the pulse. With that polarity the September IBM ROM's
[power-on diagnostic](../../../machines/8088/pc-xt-ega.md#power-on)
reaches its success exit at `C000:0466`. Invert only bit 0 and the ROM
keeps repeating the scan check at `C000:03A0` and `C000:03BE`.

## Two measurements

These are the timings programmed by the September 1984 IBM ROM.
Count the first scan as zero and include both endpoints in the
bit 3 column. The scan periods below use the oscillator frequencies,
so the refresh rates differ slightly from the nominal 60 Hz.

| BIOS mode | Master clocks per scan | Scans per frame | Bit 3 high | Pulse duration | Refresh rate |
| --- | ---: | ---: | --- | ---: | ---: |
| 04h and 0Dh | 912 | 262 | 225–227 | 191 µs | 59.92 Hz |
| 10h | 744 | 366 | 350–362 | 595 µs | 59.70 Hz |

In mode 10h, 744 master clocks take about 655.27 XT ticks. Rounding
every scan to 655 would lose nearly 99 ticks per frame. In mode 04h
the clocks already agree exactly. See [Elite's retrace wait](../../../../docs/software/elite-xt.md#waiting-for-vertical-retrace)
for a comparison with PCjs at the instruction that samples bit 3.

## Model limits

The model samples status at the instruction boundary. It applies register
changes immediately, wraps position to the programmed frame and treats
equal start and end nibbles as zero width. It covers pulses wholly within
a frame. It does not simulate the analog beam or latch a pulse through
reprogramming or across a frame reset.

[ega]: https://bitsavers.org/pdf/ibm/pc/cards/Technical_Reference_Options_and_Adapters_Volume_2_Apr84.pdf
[display]: https://minuszerodegrees.net/oa/OA%20-%20IBM%20Enhanced%20Color%20Display%20%285154%29.pdf
[86box]: https://github.com/86Box/86Box/blob/master/src/video/vid_ega.c
