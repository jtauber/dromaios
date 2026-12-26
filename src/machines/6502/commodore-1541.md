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
}

action reset "Release the computer's three drivers" {
  HOST <- u8(0)
  BYTE_READY <- 1
}

action computer "Only enabled CIA2 output pins can pull a line low" (port: 8, direction: 8) {
  HOST <- and(and(port, direction), u8($38))
}

source outputs "Host drives in CIA2 bit positions" : 8 {
  host = register HOST
  return host
}

source valid "Only ATN, CLK and DATA have drivers" : flag {
  host = register HOST
  return zero(and(host, u8($C7)))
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

interface Board1541 {
  size 1
  initialize reset
  reset reset
  validate valid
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

## The mechanism with no disk

On the second VIA, PB0 and PB1 select the stepper phase, PB2 the motor
and PB3 the activity light. PB5 and PB6 select the recording density.
The write-protect sensor on PB4 is unobstructed. PB7 sees no sync mark.
Port A sees the empty-drive value `$11` used by VICE. The drive connects
byte-ready to the processor's SO pin, so the drive can test for a byte
with BVC. In the VICE startup profile one edge is already pending.
Switching off the motor delivers it and sets V, even with no disk.
This is a choice of initial state. No further bytes arrive here.
Track rotation, GCR data, head travel and disk images belong to the
media model.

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

[manual]: https://www.zimmers.net/anonftp/pub/cbm/schematics/drives/new/1541/service/index.html
