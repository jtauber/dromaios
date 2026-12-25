# IBM PC/XT fixed disk adapter

IBM's first XT adapter couples an 8088 option ROM to a Xebec controller.
The ROM speaks the six-byte command protocol in the [XT Technical Reference,
Fixed Disk Adapter, pp. 1-179 onward][ibm]. This chapter models the controller
on the other side of those ports. The [machine](../../../machines/8088/pc-xt-fixed.md)
connects its interrupt and DMA pins and supplies the sector buffer and media.
It runs the adapter BIOS, without emulating the controller's internal processor.

## Bus handshake

PHASE supplies the low five status bits. From idle (0), a select pulse
requests command bytes (D). While busy (8) the controller drops REQ.
It can then receive drive parameters (9), send sense bytes (B), transfer
by DMA (18 or 1A), or offer completion status (F). Bit 5 signals an
interrupt. Acknowledging the PIC leaves the status pending until the
CPU reads the completion byte. Port, phase and command numbers here
are hexadecimal.

```device
device "ibm-xt-fixed-disk"

state {
  register PHASE: 8
  register MASK: 8
  register INDEX: 8
  register DELAY: 16
  array COMMAND: 8[8]
  array PARAMETERS: 8[8]
  array SENSE: 8[4]
  register RESULT: 8
  register SECTOR: 16
  register POSITION: 16
  register COUNT: 8
  latch PRESENT
}

source irq "Completion enabled by mask bit 1" : flag {
  phase = register PHASE
  mask = register MASK
  return and(equal(phase, u8($0F)), bit(mask, 1))
}

source dreq "Channel 3 request enabled by mask bit 0" : flag {
  phase = register PHASE
  mask = register MASK
  return and(bit(phase, 4), bit(mask, 0))
}

source status "Port 321 reports the phase and the pending interrupt" : 8 {
  phase = register PHASE
  interrupt = source irq()
  return or(phase, select(interrupt, u8($20), u8(0)))
}

source switches "Port 322 selects parameter table entry 3 for both units" : 8 {
  return u8($0F)
}

action clear "Abort any command but preserve the attached drive" {
  PHASE <- u8(0)
  MASK <- u8(0)
  INDEX <- u8(0)
  DELAY <- u16(0)
  RESULT <- u8(0)
  COMMAND[] <- u8(0)
  PARAMETERS[] <- u8(0)
  SENSE[] <- u8(0)
  POSITION <- u16(0)
  SECTOR <- u16(0)
  COUNT <- u8(0)
}

action attach "Connect drive zero before starting the machine" (present: flag) {
  perform clear()
  PRESENT <- present
}

source resetPort "Any write to 321 resets the controller" (byte: 8): flag {
  perform clear()
  return 1
}

source selectController "Port 322 selects the command register" (byte: 8): flag {
  PHASE <- u8($0D)
  INDEX <- u8(0)
  DELAY <- u16(0)
  return 1
}

source enable "Port 323 gates DMA and interrupt independently" (byte: 8): flag {
  MASK <- and(byte, u8(3))
  return 1
}
```

## Commands, addressing and status

Drive 0 has 306 cylinders, four heads and 17 sectors per track, all
zero-based. Byte 1 selects unit and head. Byte 2 combines the high two
cylinder bits and six sector bits. Byte 3 supplies the low cylinder byte.
Byte 4 counts sectors (zero wraps to 256). Byte 5 carries retry and step
options, which have no effect on a defect-free image.

```device
action complete "Return the unit in bit 5 and check condition in bit 1" (error: 8) {
  unitHead = array COMMAND[u8(1)]
  unit = and(unitHead, u8($20))
  RESULT <- or(unit, select(zero(error), u8(0), u8(2)))
  PHASE <- u8($0F)
  SENSE[] <- u8(0)
  when not(zero(error)) {
    high = array COMMAND[u8(2)]
    low = array COMMAND[u8(3)]
    SENSE[u8(0)] <- error
    SENSE[u8(1)] <- unitHead
    SENSE[u8(2)] <- high
    SENSE[u8(3)] <- low
  }
}

source bufferOnly "Read or write the internal 512-byte buffer without touching a platter" : flag {
  op = array COMMAND[u8(0)]
  return or(equal(op, u8($0E)), equal(op, u8($0F)))
}

source writing "Memory supplies the data for Write and Write Sector Buffer" : flag {
  op = array COMMAND[u8(0)]
  return or(equal(op, u8($0A)), equal(op, u8($0F)))
}

source ready "Only the first drive is wired" : flag {
  unitHead = array COMMAND[u8(1)]
  present = latch PRESENT
  return and(present, not(bit(unitHead, 5)))
}

source inRange "The entire request fits in 306 × 4 × 17 sectors" (first: 16, count: 8): flag {
  blocks = select(zero(count), u16(256), extend(count, 16))
  return and(lessThan(first, u16(20808), unsigned), not(lessThan(u16(20808), add(first, blocks), unsigned)))
}

source sectorTransfer "Read or write one or more sectors" : flag {
  op = array COMMAND[u8(0)]
  return or(equal(op, u8(8)), equal(op, u8($0A)))
}

action beginDma "Start with the first byte of a fresh sector" (first: 16, count: 8) {
  writing = source writing()
  POSITION <- u16(0)
  SECTOR <- first
  COUNT <- count
  PHASE <- select(writing, u8($18), u8($1A))
}

action addressDisk "Seek needs only a track; Verify checks the same range as Read and Write" {
  op = array COMMAND[u8(0)]
  unitHead = array COMMAND[u8(1)]
  high = array COMMAND[u8(2)]
  low = array COMMAND[u8(3)]
  count = array COMMAND[u8(4)]
  head = and(unitHead, u8(31))
  cylinder = or(shiftBits(extend(and(high, u8($C0)), 16), left, 2), extend(low, 16))
  sector = and(high, u8(63))
  track = add(shiftBits(cylinder, left, 2), extend(head, 16))
  first = add(truncate(multiply(track, u16(17)), 16), extend(sector, 16))
  inRange = source inRange(first, count)
  tracksValid: flag = and(lessThan(cylinder, u16(306), unsigned), lessThan(head, u8(4), unsigned))
  sectorsValid: flag = and(lessThan(sector, u8(17), unsigned), inRange)
  valid: flag = and(tracksValid, or(equal(op, u8($0B)), sectorsValid))
  transfer = source sectorTransfer()
  when not(valid) {
    perform complete(u8($A1))
  }
  when and(valid, transfer) {
    perform beginDma(first, count)
  }
  when and(valid, not(transfer)) {
    perform complete(u8(0))
  }
}
```

The ROM tests the controller RAM (E0) and controller (E4), checks drive
readiness (00), recalibrates (01) and sends drive parameters (0C). Its
sector-buffer check (0F) must work without changing sector zero. The disk
commands are Read (08), Write (0A), Verify (05), Seek (0B) and drive
diagnostic (E3). A missing drive reports 04. An out-of-range request reports
21 with the address-valid bit set. Sense data survives the next selection
until the host has read it.

```device
action execute "Decode the completed command after releasing REQ" {
  op = array COMMAND[u8(0)]
  sense: flag = equal(op, u8(3))
  initialize: flag = equal(op, u8($0C))
  diagnostic: flag = or(equal(op, u8($E0)), equal(op, u8($E4)))
  check: flag = or(or(zero(op), equal(op, u8(1))), equal(op, u8($E3)))
  transfer = source sectorTransfer()
  addressed: flag = or(transfer, or(equal(op, u8(5)), equal(op, u8($0B))))
  ready = source ready()
  buffer = source bufferOnly()
  INDEX <- u8(0)
  when sense {
    PHASE <- u8($0B)
  }
  when initialize {
    PHASE <- u8(9)
  }
  when buffer {
    perform beginDma(u16(0), u8(1))
  }
  when diagnostic {
    perform complete(u8(0))
  }
  when and(or(check, addressed), not(ready)) {
    perform complete(u8(4))
  }
  when and(check, ready) {
    perform complete(u8(0))
  }
  when and(addressed, ready) {
    perform addressDisk()
  }
  recognized: flag = or(or(sense, initialize), or(buffer, diagnostic))
  when not(or(recognized, or(check, addressed))) {
    perform complete(u8($20))
  }
}
```

## Programmed I/O

The ROM sends the sixth command byte at `C800:058A` and checks at
`C800:0590` that REQ has fallen. During `FORMAT`, IRQ0 can take the CPU
between those two instructions. If the controller has already raised REQ
again, the ROM reports a controller failure. The model holds busy for one
millisecond to allow the timer handler to return. This deterministic
handshake delay leaves rotational latency unmodeled.

Initialize Drive Characteristics (0C) accepts eight more bytes, even for
the unpopulated second unit. The selected ROM sends `01 32 04 01 32 00
00 0B`. The first three bytes describe 306 cylinders and four heads. The
model keeps that geometry fixed. Request Sense (03) returns four bytes
before its own completion status.

```device
action advanceMicroseconds "Release the busy interval using board time" (elapsed: 32) {
  delay = register DELAY
  when not(zero(delay)) {
    due: flag = not(lessThan(elapsed, extend(delay, 32), unsigned))
    DELAY <- select(due, u16(0), subtract(delay, truncate(elapsed, 16)))
    when due {
      perform execute()
    }
  }
}

source writeData "Collect a command or the following drive parameters" (byte: 8): flag {
  phase = register PHASE
  index = register INDEX
  when equal(phase, u8($0D)) {
    COMMAND[and(index, u8(7))] <- byte
    INDEX <- add(index, u8(1))
    when equal(index, u8(5)) {
      PHASE <- u8(8)
      DELAY <- u16(1000)
    }
  }
  when equal(phase, u8(9)) {
    PARAMETERS[and(index, u8(7))] <- byte
    INDEX <- add(index, u8(1))
    when equal(index, u8(7)) {
      perform complete(u8(0))
    }
  }
  return 1
}

source readData "Consume a sense byte or the final command status" : 8 {
  phase = register PHASE
  result = register RESULT
  index = register INDEX
  value = array SENSE[and(index, u8(3))]
  when equal(phase, u8($0B)) {
    INDEX <- add(index, u8(1))
    when equal(index, u8(3)) {
      perform complete(u8(0))
    }
  }
  when equal(phase, u8($0F)) {
    PHASE <- u8(0)
  }
  return select(equal(phase, u8($0B)), value, select(equal(phase, u8($0F)), result, u8($FF)))
}
```

## Data transfers

The bus grants one byte per DACK3. The last byte of the last sector must
coincide with terminal count. This model treats a count mismatch as an
invalid command (20). A short write never commits a partial sector.
The image includes cylinder 305, reserved by IBM for diagnostics.

```device
source mediaOffset "Locate the next DMA byte in cylinder, head, sector order" : 32 {
  sector = register SECTOR
  position = register POSITION
  return add(shiftBits(extend(sector, 32), left, 9), extend(position, 32))
}

action acknowledgeByte "Count bytes within sectors and sectors within commands" (terminal: flag) {
  request = source dreq()
  when request {
    position = register POSITION
    count = register COUNT
    sector = register SECTOR
    last: flag = equal(position, u16(511))
    done: flag = and(last, equal(count, u8(1)))
    when not(last) {
      POSITION <- add(position, u16(1))
    }
    when and(last, not(done)) {
      SECTOR <- add(sector, u16(1))
      POSITION <- u16(0)
      COUNT <- subtract(count, u8(1))
    }
    when or(terminal, done) {
      perform complete(select(and(terminal, done), u8(0), u8($20)))
    }
  }
}

source validState "Bound each cursor by the phase that uses it" : flag {
  phase = register PHASE
  mask = register MASK
  index = register INDEX
  delay = register DELAY
  position = register POSITION
  sector = register SECTOR
  count = register COUNT
  ready = source ready()
  transfer = source sectorTransfer()
  buffer = source bufferOnly()
  writing = source writing()
  idle: flag = or(zero(phase), equal(phase, u8(15)))
  command: flag = and(equal(phase, u8(13)), lessThan(index, u8(6), unsigned))
  parameters: flag = and(equal(phase, u8(9)), lessThan(index, u8(8), unsigned))
  sense: flag = and(equal(phase, u8(11)), lessThan(index, u8(4), unsigned))
  busy: flag = equal(phase, u8(8))
  timing: flag = and(not(lessThan(u16(1000), delay, unsigned)), or(and(busy, not(zero(delay))), and(not(busy), zero(delay))))
  inRange = source inRange(sector, count)
  buffered: flag = and(buffer, and(zero(sector), equal(count, u8(1))))
  target: flag = or(buffered, and(transfer, and(ready, inRange)))
  dma: flag = and(equal(phase, select(writing, u8($18), u8($1A))), target)
  bounds: flag = and(lessThan(mask, u8(4), unsigned), lessThan(position, u16(512), unsigned))
  return and(and(bounds, timing), or(or(idle, busy), or(or(parameters, sense), or(command, dma))))
}

interface IbmXtFixedDisk {
  size 4
  initialize clear
  reset clear
  validate validState
  input attach
  input advanceMicroseconds
  input acknowledgeByte
  view dreq
  view irq
  view status
  view mediaOffset
  view writing
  view bufferOnly
  read 0 readData
  read 1 status
  read 2 switches
  write 0 writeData
  write 1 resetPort
  write 2 selectController
  write 3 enable
}
```

Seek, recalibration and diagnostics report success for a healthy drive.
Low-level formatting, track defects, ECC, long transfers, programmed-I/O
sector data and mechanical timings are outside this model. Unsupported
opcodes report an invalid command. DOS FORMAT operates on logical sectors
of an already low-level formatted drive.

[ibm]: https://minuszerodegrees.net/manuals/IBM_5160_Technical_Reference_APR83.pdf#page=191
