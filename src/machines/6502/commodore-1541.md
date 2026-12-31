# Commodore 1541 | A second computer on the cable

When the [Commodore 64](../6510/commodore-64.md) asks device 8 to
listen, who is listening? The 1541 has a [6502](../../components/cpus/specifications/6502.md)
of its own. Its ROM contains both Commodore DOS and the routines that
operate the mechanism. Even with the door open and no disk, that
processor has work to do. It tests RAM, checks the ROM, sets up the
ports and responds to attention from the computer.

This chapter describes a stock drive strapped as device 8 with the
325302-01 and 901229-05 ROM pair. The [service manual][manual] shows
the wiring. The [reference experiments](../../../docs/machines/commodore-64.md)
use the true drive in VICE with KERNAL traps and drive idle skipping
disabled. The drive runs its own instructions throughout.

## What the drive sees

The two [6522 VIAs](../../components/devices/specifications/mos-6522.md)
serve different masters. The serial cable reaches the first at `$1800`.
The disk mechanism reaches the second at `$1C00`. Only the bottom four
address lines select registers inside either adapter, so each set of
sixteen repeats across its 1 KiB window.

```machine
components {
    ram = ram 800
    dos = rom 4000
    serial = mos-6522
    controller = mos-6522
    board = board-1541
}

image dos external sha256 d1d45afb46fd4e2b48d93ca367b889d75654a3b7acf73044e51f6d880c09369e
```

With A15 low the decoder ignores A14 and A13. The four appearances of
the RAM and VIAs below therefore share physical storage. With A15 high
the 16 KiB ROM appears twice. Unselected reads use a fixed open-bus
value in this model.

```machine
map 10000 {
    0000 = ram
    1800 = window 400 {
        read = serial mirror 10
        write = serial mirror 10
    }
    1C00 = window 400 {
        read = controller mirror 10
        write = controller mirror 10
    }
    2000 = ram
    3800 = window 400 {
        read = serial mirror 10
        write = serial mirror 10
    }
    3C00 = window 400 {
        read = controller mirror 10
        write = controller mirror 10
    }
    4000 = ram
    5800 = window 400 {
        read = serial mirror 10
        write = serial mirror 10
    }
    5C00 = window 400 {
        read = controller mirror 10
        write = controller mirror 10
    }
    6000 = ram
    7800 = window 400 {
        read = serial mirror 10
        write = serial mirror 10
    }
    7C00 = window 400 {
        read = controller mirror 10
        write = controller mirror 10
    }
    8000 = window 8000 {
        read = dos mirror 4000
        write = discard
    }
    unmapped = FF
}

cpu 6502 {
    A = 00  X = 00  Y = 00  SP = 03  PC = 0000
    flags { N = 0  V = 1  D = 0  I = 0  Z = 1  C = 0 }
}
clock cpu 1 MHz
reset { cpu }
```

The ROM supplies `A0 EA` at `$FFFC`. The first instruction at `$EAA0`
is SEI. Reset has decremented SP three times to zero. The initial V,
Z and stack values are comparison choices for the VICE startup trace.

## One cable, two clocks

The PAL computer counts 985,248 board clocks per second. The drive
counts 1,000,000. Even if video delays a 6510 read, time continues
to pass in the drive. After each board clock, convert all elapsed
time to whole drive clocks. Run the drive to the first instruction
boundary at or beyond that target. The next comparison uses the same
time origin, so any lead is paid back on the next few clocks.

At the shared reset origin both processors reach their first fetch
at clock six on their respective counters. The model exchanges signals
at drive instruction boundaries. An output can appear up to six drive
clocks early. A checkpoint keeps the two counters, both CPU states,
the interrupt polls, VIA timers and the levels at both ends of the cable.

### Stepping the drive

Choose **1541 CPU** alongside the screen in the [laboratory](../6510/commodore-64.md#using-the-laboratory).
The registers and last three executed instructions belong to the drive.
Click a circle to break before a 6502 fetch or an address to open the
drive's memory. The **1541 stops** list uses exact 16-bit addresses.
For example, a read watch on `$1800` ignores a read of the same latch
through its mirror at `$3800`. A C64 breakpoint at the same numeric
address is independent.

**Step 1541** advances the whole machine until the drive completes one
instruction or interrupt entry. **Over** follows a call to its return.
**Out** uses the most recent caller observed since power-on or restore.
Watchpoints cover the 6502's [recorded data accesses](../../components/cpus/specifications/6502.md),
excluding instruction bytes. They report the instruction, address and
value even for a store that leaves the byte unchanged. Breakpoints and
watches are browser settings and survive restoring either computer.

Sometimes the 6510 is partway through an instruction at a drive stop.
Its registers still show the last completed boundary. **Execution**
shows the number of elapsed host clocks. **Step** finishes that
instruction. The inspector saves the initial registers, completed bus
cycles, IRQ levels and any consumed NMI together with the live hardware.
On resume the processor reconstructs the unfinished instruction from
those observations. Only new periods reach the devices. This matters
for a destructive register read, two successive writes to a port, and
the long interval when the VIC-II holds a 6510 read.

**VIA1** shows the serial port beside the resolved cable levels.
**VIA2** shows the disk port beside head position and read/write mode.
Compare the output latch with the direction mask, external inputs and
the value a read would return. The counters and interrupt flags can be
inspected without acknowledging them. Try the [two loaders](../6510/commodore-64.md#two-bits-at-a-time)
to watch the same file byte travel under different protocols.

## Three wires and two different views

The serial bus uses pull-ups. Any low driver wins. The computer uses
CIA2 port A. PA3 asserts ATN, PA4 pulls CLK low and PA5 pulls DATA low.
A released output contributes nothing. PA6 and PA7 see the resulting
CLK and DATA levels. PA0 and PA1 still select the VIC-II bank.

The drive sees the **inverted** levels on port B of the first VIA.

| Pin | Connection |
| --- | --- |
| PB0 | DATA in, high for an asserted line |
| PB1 | DATA out, high pulls low |
| PB2 | CLK in, high for an asserted line |
| PB3 | CLK out, high pulls low |
| PB4 | ATNA, the drive's acknowledgement of ATN |
| PB5, PB6 | Address straps, both low for device 8 |
| PB7 | ATN in, also wired to CA1 |

ATN need not wait for the next drive instruction. If the level at PB7
differs from PB4, an exclusive-OR gate immediately holds DATA low. DOS
can then change PB4 to match ATN and take over the handshake with PB1.

```device
device "board-1541"

state {
  register HOST: 8
  latch BYTE_READY
  register HEAD: 8
  register SHIFT: 16
  register BITS: 8
  register DATA: 8
}

action reset "Release the computer's three drivers" {
  HOST <- u8(0)
  HEAD <- u8(36)
  SHIFT <- u16(0)
  BITS <- u8(0)
  DATA <- u8($11)
  BYTE_READY <- 1
}

action computer "Only enabled CIA2 output pins can pull a line low" (port: 8, direction: 8) {
  HOST <- and(and(port, direction), u8($38))
}

source outputs "Host drives in CIA2 bit positions" : 8 {
  host = register HOST
  return host
}

source valid "Check IEC drivers, head limits and shift register widths" : flag {
  host = register HOST
  head = register HEAD
  count = register BITS
  value = register SHIFT
  validHead: flag = and(lessThan(u8(1), head, unsigned), lessThan(head, u8(85), unsigned))
  framing: flag = and(lessThan(count, u8(8), unsigned), lessThan(value, u16(1024), unsigned))
  return and(zero(and(host, u8($C7))), and(validHead, framing))
}

source attention "Inverted ATN at CA1" : flag {
  host = register HOST
  return bit(host, 3)
}

source drivePins "Receiver levels and device 8 straps on VIA port B" (via: 8): 8 {
  host = register HOST
  atn: flag = bit(host, 3)
  acknowledge: flag = xor(atn, bit(via, 4))
  clock: flag = or(bit(host, 4), bit(via, 3))
  data: flag = or(acknowledge, or(bit(host, 5), bit(via, 1)))
  return pack<8>(atn, 0, 0, 1, 1, clock, 1, data)
}

source computerPins "Physical DATA and CLK at PA7 and PA6" (via: 8): 8 {
  pins = source drivePins(via)
  return pack<8>(not(bit(pins, 0)), not(bit(pins, 2)), 1, 1, 1, 1, 1, 1)
}

source motor "PB2 drives the spindle motor" (pins: 8): flag {
  return bit(pins, 2)
}

source byteReady "Pending byte-ready edge on the mechanism board" : flag {
  ready = latch BYTE_READY
  return ready
}

action consume "Deliver one edge to SO" {
  BYTE_READY <- 0
}

```

### Reading a byte on the cable

In the [C64 laboratory](../6510/commodore-64.md#follow-one-tonne-of-food)
choose **IEC** in Drive 8. The signals in the diagram are the physical
levels on the cable. A **1** means high. The spacing between transitions
follows elapsed PAL clocks. The history lists the newest changes first.
A timestamp records when this model publishes a line change to the
computer. The two processors still finish their own instructions, so
the PC shown at a stop may be a few clocks later.

With ATN low the C64 sends commands. Follow a load from the disk in
drive 8. `$28` asks the drive to listen, `$F0` opens channel 0, and
the C64 releases ATN to send the filename. A subsequent `$3F` ends
listening. `$48` asks the drive to talk and `$60` selects channel 0.
Watch who changes CLK once the drive starts sending data.

The talker releases CLK and waits for the listener to release DATA.
After both lines are high the talker pulls CLK low to start the byte.
The listener samples DATA on the next eight rising edges of CLK, least
significant bit first. After the eighth bit, with CLK low, the listener
pulls DATA low to acknowledge receipt. **Bytes** records the byte at
this acknowledgement. On the last byte, the talker prolongs the ready
interval and the listener pulses DATA low before the first bit. The
inspector marks this handshake **EOI** (end of information).

**Signals** retains up to 4,096 changes of ATN, CLK or DATA. A checkpoint
keeps those changes and the decoder state at their start. Restoring it
replays the trace into the inspector alone, including any unfinished
byte. Older checkpoints resume observation at the saved line levels.

The decoder follows the ordinary device 8 handshake. Byte offsets start
at zero each time ATN changes. They correspond to file offsets during
a single continuous PRG transfer. The last literal OPEN name can label
bytes on the matching channel. The **Files** link compares that offset
on the currently mounted disk. Wildcards, overlapping open files,
repositioning and custom fast-loader protocols require inspecting the
signals directly. The monitor never supplies data to either processor.

## Moving between tracks

On the second VIA, PB0 and PB1 select one of four stepper coils. The
first track corresponds to phase zero. While PB2 powers the motor,
selecting the adjacent phase moves the head half a track. A D64 has
no recording between tracks. We begin over track 18 and preserve the
angle of the spindle when the head moves. PB3 drives the activity lamp.

```device
source head "Twice the track number" : 8 {
  position = register HEAD
  return position
}

action seek "Follow the next or previous coil while the motor runs" (pins: 8) {
  position = register HEAD
  previous = subtract(position, u8(2))
  delta = and(subtract(pins, previous), u8(3))
  when bit(pins, 2) {
    when and(equal(delta, u8(1)), lessThan(position, u8(84), unsigned)) {
      HEAD <- add(position, u8(1))
    }
    when and(equal(delta, u8(3)), lessThan(u8(2), position, unsigned)) {
      HEAD <- subtract(position, u8(1))
    }
  }
}

source lamp "PB3 lights the activity LED" (pins: 8): flag {
  return bit(pins, 3)
}

source density "PB6 and PB5 select the read clock" (pins: 8): 8 {
  return and(shiftBits(pins, right, 5), u8(3))
}
```

## From sectors to a spinning track

The disk turns five times per second. Outer tracks have room for more
bits at the same linear density. The drive changes the bit period in
quarter-microsecond steps. A standard 35-track D64 contains the 683
logical sectors in track order. It has no timing marks or gaps, so we
construct one possible recording from the 256 bytes of each sector.

| Tracks | Density | Clocks per byte | Sectors | Bytes per turn | Gap after data |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1–17 | 3 | 26 | 21 | 7,692 | 8 |
| 18–24 | 2 | 28 | 19 | 7,142 | 17 |
| 25–30 | 1 | 30 | 18 | 6,666 | 12 |
| 31–35 | 0 | 32 | 17 | 6,250 | 9 |

```device
source zone "Recording density from outer to inner tracks" (track: 8): 8 {
  outer: flag = lessThan(track, u8(18), unsigned)
  middle: flag = lessThan(track, u8(25), unsigned)
  inner: flag = lessThan(track, u8(31), unsigned)
  return select(outer, u8(3), select(middle, u8(2), select(inner, u8(1), u8(0))))
}

source sectors "Logical sectors on one D64 track" (zone: 8): 8 {
  return select(equal(zone, u8(3)), u8(21), add(u8(17), zone))
}

source gap "Filler bytes between sectors" (zone: 8): 8 {
  slow = select(zero(zone), u8(9), u8(12))
  fast = select(equal(zone, u8(2)), u8(17), u8(8))
  return select(bit(zone, 1), fast, slow)
}

source byteClocks "Eight bit cells at 16 minus density quarter clocks each" (zone: 8): 8 {
  return shiftBits(subtract(u8(16), zone), left, 1)
}

source revolution "Drive clocks per turn at 300 rpm" : 32 {
  return u32(200000)
}
```

## Recovering a byte

Group-coded recording (GCR) trades space for reliable timing. The
[D64 encoder](commodore-1541/disk.ts) replaces each nibble with
a five-bit group, high nibble first. Four bytes become five. No legal
sequence produces ten consecutive ones, so the drive can find a block
even if it starts reading in the middle of a byte. For example, the
header marker `$08` becomes `01010 01001`. The first eight bits form
`$52` on port A. The last two belong to the next encoded byte.

| Nibble | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Code | 01010 | 01011 | 10010 | 10011 | 01110 | 01111 | 10110 | 10111 |
| **Nibble** | **8** | **9** | **A** | **B** | **C** | **D** | **E** | **F** |
| Code | 01001 | 11001 | 11010 | 11011 | 01101 | 11101 | 11110 | 10101 |

Each sector starts with five `$FF` sync bytes. The eight header bytes
before encoding are `08`, XOR checksum, sector, track, the disk ID in
reverse order and two `0F` bytes. After nine `$55` bytes and another
sync come `07`, the sector contents, their XOR and two zeroes.
The remaining space is filled with `$55`. The ID comes from offsets
`$A2` and `$A3` of track 18 sector 0.

PB7 goes low on sync. The first zero after sync starts a new byte.
Every eight bits the shift register presents a byte on port A. CA2
enables byte-ready edges on the 6502's SO input. CB2 selects read
or write, and PB4 reads low for a protected disk. With no disk the
sensor is unobstructed and PA reads `$11` in the reference profile.

### Inspect a revolution

In the [laboratory](../6510/commodore-64.md#using-the-laboratory), mount
a D64 in **Drive 8** and choose **GCR**. The drive sees the same stream
as this window. A D64 preserves logical sectors. The placement of marks,
gaps and sectors on the circle is reconstructed here. The byte number
starts at the model's zero angle, which can fall inside a field.

**Follow head** keeps the next bit cell in view. The gold outline marks
the head and the blue selection controls the decoder. Pick a byte, field
or map square to hold the selection while the motor turns. The grid has
one column per track and one row per sector. The shorter columns toward
the centre of the disk show how the recording density changes. A
half-track has no recording in this model.

Try **Header**. The five bytes around the selection expand into four.
Select any of those four to see exactly which ten bits supply it. The
header check covers track, sector and disk ID. **Data** has a separate
checksum over all 256 payload bytes, including both link bytes. A file
link opens the logical byte when its owner is known. A drive RAM link
checks the job header and all 256 buffer bytes. Some fast loaders put
the data in a different page. After a read, **Matches 1541** identifies
a unique page with identical contents, without inferring which code
put them there.

Four kinds of stops separate the moving medium from the software.

| Stop | Observation |
| --- | --- |
| Header or data SYNC | The shift register first reaches ten consecutive ones in the selected mark. |
| Byte ready | The selected encoded byte reaches the read latch with CA2 enabled. SO sets the processor's overflow flag. The CPU may still be polling. |
| Sector decoded | The processor has read all 325 data bytes in order through VIA2. The inspector independently recovers the marker, payload and checksum. |
| Write accepted | The write gate has closed and a complete, valid field has been committed to the writable D64. |

**Signals** lists recent marks, byte-ready pulses and sector completions.
Their clocks identify the actual events. Execution pauses at the end of
the corresponding 1541 instruction. A read on the map means a complete
checked transfer through port A. Merely rotating past a sector leaves
its count unchanged. The ROM can take thousands more clocks to unpack
the bytes into RAM, as in [Elite's fast loader](../6510/commodore-64.md#find-the-operand-on-the-track).
An in-progress write leaves the previous reconstruction visible until
the gate closes. Checkpoints retain the map, the pending byte and any
partial field. Changing the disk starts a fresh map.

### How does DOS notice a disk change?

An opaque disk jacket crosses the light beam at the write-protect notch
as it passes through the slot. Even two writable disks produce a pulse.
Without it DOS can reuse the old directory or allocation map when the
next disk arrives. The emulated computer has no direct access to either.

For a running drive we use the three intervals from VICE 3.11
(`drive.h` and `drive-writeprotect.c`). During a swap PB4 goes low as the
old disk leaves, high with the slot clear, then low as the new disk enters.
Each interval lasts 600,000 drive clocks. The head sees no cells until the
new disk is seated. Its notch then determines PB4. These are repeatable
delays for a manual operation, not a measured motor speed. A disk already
in the slot at power-on starts seated.

```device
source sync "Ten consecutive ones hold the byte counter at zero" : flag {
  value = register SHIFT
  return equal(value, u16($3FF))
}

source data "Parallel read byte or the remaining write bits" : 8 {
  value = register DATA
  return value
}

source changePhase "Time for one stage of a disk exchange" : 32 {
  return u32(600000)
}

source sensors "Active-low sync and write protection on PB7 and PB4" (protected: flag, remaining: 32): 8 {
  mark = source sync()
  phase = source changePhase()
  gap: flag = and(lessThan(phase, remaining, unsigned), not(lessThan(add(phase, phase), remaining, unsigned)))
  settled: flag = zero(remaining)
  blocked: flag = or(and(settled, protected), not(or(settled, gap)))
  return and(select(blocked, u8($EF), u8($FF)), select(mark, u8($7F), u8($FF)))
}

source reading "CB2 is not forced low" (control: 8): flag {
  return not(equal(and(control, u8($E0)), u8($C0)))
}

source parallel "Release the read drivers while the VIA drives port A" (control: 8): 8 {
  read = source reading(control)
  data = register DATA
  return select(read, data, u8($FF))
}

source enabled "CA2 is driven high for byte-ready pulses" (control: 8): flag {
  return equal(and(control, u8(14)), u8(14))
}

action loseSync "Lose framing when the head has no readable signal" {
  SHIFT <- u16(0)
  BITS <- u8(0)
  DATA <- u8($11)
}

action receive "Shift one recorded bit into the read channel" (level: flag, gate: flag) {
  previous = register SHIFT
  count = register BITS
  shifted = and(shiftBits(previous, left, 1), u16($3FF))
  value = or(shifted, select(level, u16(1), u16(0)))
  SHIFT <- value
  BYTE_READY <- 0
  mark: flag = equal(value, u16($3FF))
  BITS <- select(mark, u8(0), and(add(count, u8(1)), u8(7)))
  when and(not(mark), equal(count, u8(7))) {
    DATA <- lowByte(value)
    BYTE_READY <- gate
  }
}

```

## Recording a sector

For a read, port A listens to the shift register. For a write, the
drive's 6502 puts eight bits on that same port and CB2 goes low.
The current byte shifts out first, most significant bit first. Every
eighth bit the mechanism samples the pins again. CA2 enables the same
SO pulses in both directions. The counter keeps running through a
string of ones so DOS can write a sync mark.

Follow the stock DOS ROM through one write. At `$F596` it makes all
of port A an output. At `$F5A0` it stores `$CE` in `$1C0C`, enabling
byte-ready pulses and selecting write mode. At `$F5A7` a single store
of `$FF` to `$1C01` supplies a run of ones. The ROM counts pulses
with `BVC` and `CLV` while the hardware repeatedly samples that value.
Then `$F5B9` and `$F5C4` supply the 325 encoded bytes from two buffers.
At `$F5D1` the ROM releases the write gate. `$F5D6` returns port A to
input so the drive can verify the recording.

```device
source outgoing "Next bit under the write head" : flag {
  value = register DATA
  return bit(value, 7)
}

action transmit "Shift a cell and reload from the VIA every eighth bit" (pins: 8, gate: flag) {
  count = register BITS
  value = register DATA
  reload: flag = equal(count, u8(7))
  SHIFT <- u16(0)
  BITS <- and(add(count, u8(1)), u8(7))
  DATA <- select(reload, pins, shiftBits(value, left, 1))
  BYTE_READY <- and(reload, gate)
}

interface Board1541 {
  size 1
  initialize reset
  reset reset
  validate valid
  input seek
  input receive
  input transmit
  view outgoing
  input loseSync
  view head
  view lamp
  view zone
  view density
  view sectors
  view gap
  view byteClocks
  view revolution
  view sync
  view changePhase
  view sensors
  view data
  view reading
  view parallel
  view enabled
  input computer
  input consume
  view motor
  view byteReady
  view outputs
  view attention
  view drivePins
  view computerPins
}
```

The [D64 image](commodore-1541/disk.ts) can store a replacement sector
under an existing header. When the gate closes, work back from the
spindle angle by the number of bits written. Locate sync and the `07`
marker, decode the five-bit groups and check the XOR. Replace the 256
payload bytes only if that field fits the sector. A protected disk or
an incomplete or invalid field leaves the image unchanged. A real drive
can damage a sector with a partial write. A standard D64 has nowhere
to preserve that damage.

See [Save a program in Drive 8](../6510/commodore-64.md#save-a-program-in-drive-8)
to stop on track 17 with seven bits of the current byte already shifted.

Each bit is sampled at its angular position on the reconstructed track.
Changing density drops sync. To find its position after a reset, DOS
can select the directory density while the head is still on an outer
track. For example, after loading Ultima V the drive reads a track 12
header at density 2, then steps towards track 18. The D64 model lets
the reader regain sync one density step either side of the recorded
rate, using the track's own cell boundaries. This approximates clock
recovery. A larger mismatch or a half-track yields no bits. Writing
still requires the exact density.
This model omits motor acceleration, analog noise, protection schemes
and formatting. A checkpoint keeps the spindle angle, head position,
partly shifted byte, bits already recorded, write permission and
private disk image. Encoded tracks are derived again on restore.

In the VICE startup profile one byte-ready edge is already pending.
Switching off the motor delivers it and sets V, even with no disk.

Timer 1 keeps the drive operating system alive between requests. DOS
writes `$3A00` and enables continuous interrupts on the controller
VIA. Both VIAs can request the same CPU interrupt. The handler at
`$FE67` tests the serial flags first and can service the timer in
the same visit.

## Ask for a status report

The 1541 can answer without a disk. On a freshly started C64 with
the drive attached, the first message is waiting on channel 15.

```text
10 OPEN1,8,15:INPUT#1,A,B$,C,D
20 PRINT A;B$;C;D:CLOSE1
RUN
```

The three numbers in OPEN have different jobs. BASIC calls the file
1, sends the request to device 8 and asks for channel 15 on that device.
INPUT# splits the reply at commas. It puts the status number in A, the
message in B$ and the track and sector in C and D.

```text
 73 CBM DOS V2.6 1541 0  0
```

How do the bytes get there? At the KERNAL level, call TALK
with device 8, then TKSA with `$6F` for secondary address 15, the
command and status channel. The KERNAL releases ATN and turns the bus
around. Now the drive supplies the clock. Each ACPTR call assembles
another byte, least significant bit first. Check the end-of-information
bit in the KERNAL status byte at `$90` after saving the received byte.
UNTALK releases the channel.

The [reference run](../../../docs/machines/commodore-64.md#boot-the-drive-and-read-channel-15)
receives `73,CBM DOS V2.6 1541,00,00` and a carriage return. The 73
identifies the power-on greeting. The message comes from the drive ROM.
Neither the serial wiring nor the host interprets DOS commands.

## From a directory to a program

Try [Drive 8 in the C64 laboratory](../6510/commodore-64.md#read-a-disk-in-drive-8).
For the directory, DOS reads track 18. For `ANSWER`, it follows the
directory entry to track 17, sector 0. Watch the density change from
2 to 3. One encoded byte now passes the head in 26 drive clocks.
The controller presents those bytes at `$1C01`. The 6502 checks and
decodes them before sending the program over the serial cable.

### Where does one file byte live?

The block allocation map at 18/0 records free sectors. Its first two
bytes point to the directory at 18/1. Each directory sector has eight
32-byte slots. Bytes 0 and 1 of the sector link to the next directory
sector. Within each slot the type is at +2, the first data track and
sector at +3 and +4, the padded PETSCII name at +5 and the block count
at +30. Bit 7 of the type marks a closed file. During SAVE you can see
the name before the final size or allocation map is on disk.

Each data sector also starts with a link. A nonzero track leaves 254
file bytes in this sector. A zero track ends the chain and the second
byte gives the index of the last used byte. A final link of `00 03`,
for instance, leaves two file bytes at offsets 2 and 3. The
[Files inspector](../6510/commodore-64.md#follow-a-file-from-disk-to-ram)
follows PRG, SEQ and USR chains. An open chain is provisional because
a new link may still lead to old data. The inspector flags broken
closed chains and does not interpret REL side sectors.

### When did the drive transfer the sector?

On this DOS ROM a READ job in slot *n* starts with `$80` at RAM
address *n*, for *n* from 0 to 4. The requested track and sector are at
`$06 + 2n` and `$07 + 2n`. The decoded buffer starts at `$0300 + $100n`.
At `$F96B`, `STA $0000,Y` stores the result. A read stop requires
success (`$01`) and all 256 buffer bytes to agree with the mounted
sector. A verify job, a failed read, a cached byte or a custom loader
bypassing the DOS job queue will not produce that stop.

For a write, wait for the [write gate](#recording-a-sector) to close.
In the examples the store at `$F5D1` changes the control register at
`$1C0C`. The stop requires the D64 to accept a complete sector. The
link bytes and payload are then available even while the directory
entry is still open. Restoring a checkpoint midway through recording
resumes with the saved bits and spindle position. Both kinds of stop
pause the C64 at the next instruction boundary, so Execution shows a
C64 program counter as well as the instruction in the drive.

**Sector writes** in Drive 8 records every accepted field, including
directory and allocation map writes without an open file to watch.
It saves the previous 256 bytes so the laboratory can undo later
writes on a private copy of the image. An [interrupted save](../6510/commodore-64.md#interrupt-the-save)
therefore shows the disk after a whole sector. Only the checkpoint
captures bits still passing under the head. This D64 model cannot
represent a damaged track left by losing power with the gate open.

[manual]: https://www.zimmers.net/anonftp/pub/cbm/schematics/drives/new/1541/service/index.html
