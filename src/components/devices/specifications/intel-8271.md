# Intel 8271 floppy disc controller

On the [BBC Micro Model B](../../../machines/6502/bbc-micro.md), Acorn
DFS runs on the 6502. It knows about names, catalogues and allocation.
The 8271 knows about tracks and numbered sectors. It can ask for more
than one sector at a time, but the computer must supply or collect
**every byte** on time. In the BBC's non-DMA mode an interrupt on
the 6502's NMI pin calls a short routine in RAM to do that work.

This profile follows DFS 1.2 with one single-density drive. Discs
start write-protected. A writable copy enables the write gate. The
controller models the register protocol and transfer timing. It accepts
parameters immediately like the [reference controller][fdc]. The chip's
internal microcode, arbitrary flux patterns, deleted marks, bad tracks,
and formatting are outside this profile.

## Two reasons for the same interrupt

The controller occupies eight addresses repeated across $FE80–$FE9F.
Read $FE80 to distinguish a request for a byte transfer at $FE84
(status $8C) from a result waiting at $FE81 ($18). Transferring the
byte or reading the result lowers the interrupt line. A new rising edge stays latched
until the processor recognises it, even if software reads the byte first.

```device
device "intel-8271"

state {
  register COMMAND: 8
  register PARAMETERS: 8
  register RECEIVED: 8
  array PARAM: 8[4]
  array SPECIAL: 8[64]
  register RESULT: 8
  register DATA: 8
  latch BUSY
  latch RESULT_READY
  latch REQUEST
  latch INTERRUPT
  latch EDGE
  register HEAD: 8
  register DELAY: 32
  latch SETTLING
  latch SEARCH
  latch MATCHED
  register SECTOR: 8
  register SECTORS: 8
  register COUNT: 16
  register REVOLUTIONS: 8
  latch INDEX
  latch PRESENT
  latch WRITABLE
  register SHIFTER: 8
  latch READY
  latch QUALIFIED
  latch RESELECTED
}

action reset "Release the interface without moving the head" {
  COMMAND <- u8(0)
  PARAMETERS <- u8(0)
  RECEIVED <- u8(0)
  PARAM[] <- u8(0)
  SPECIAL[] <- u8(0)
  RESULT <- u8(0)
  DATA <- u8(0)
  SHIFTER <- u8(0)
  BUSY <- 0
  RESULT_READY <- 0
  REQUEST <- 0
  INTERRUPT <- 0
  EDGE <- 0
  DELAY <- u32(0)
  SETTLING <- 0
  SEARCH <- 0
  MATCHED <- 0
  SECTOR <- u8(0)
  SECTORS <- u8(0)
  COUNT <- u16(0)
  REVOLUTIONS <- u8(0)
  READY <- 0
  QUALIFIED <- 0
  RESELECTED <- 0
}

source status "Busy, result ready, interrupt and data request" : 8 {
  busy = latch BUSY
  result = latch RESULT_READY
  irq = latch INTERRUPT
  request = latch REQUEST
  high = or(select(busy, u8($80), u8(0)), select(result, u8($10), u8(0)))
  low = or(select(irq, u8(8), u8(0)), select(request, u8(4), u8(0)))
  return or(high, low)
}

action signal "Raise INTRQ and remember a rising edge" {
  previous = latch INTERRUPT
  when not(previous) {
    EDGE <- 1
  }
  INTERRUPT <- 1
}

source pending "Unobserved NMI edge" : flag {
  edge = latch EDGE
  return edge
}

action acknowledge "The CPU has recognised the edge" {
  EDGE <- 0
}

source inspect "Drive the bus without consuming the byte" (address: 8): 8 {
  status = source status()
  result = register RESULT
  data = register DATA
  left = register COUNT
  halves = select(lessThan(u16(128), left, unsigned), u8(1), u8(0))
  count = select(zero(left), u8(0), add(and(subtract(lowByte(left), u8(1)), u8(127)), u8(1)))
  counter = select(bit(address, 0), count, halves)
  port = select(bit(address, 0), result, status)
  return select(bit(address, 2), data, select(bit(address, 1), counter, port))
}

source readPort "Acknowledge only result and data reads" (address: 8): 8 {
  value = source inspect(address)
  when equal(address, u8(1)) {
    RESULT_READY <- 0
    INTERRUPT <- 0
  }
  when bit(address, 2) {
    REQUEST <- 0
    INTERRUPT <- 0
  }
  return value
}
```

## Selecting a drive

The drive output register ($23) selects drive 0 with bit 6 and loads
its head with bit 3. On the Model B the latter also switches on the
motor. The board derives Ready from two successive index pulses no
more than 524,288 CPU clocks apart. Read Drive Status first samples
the latched input, then refreshes it. A transition to ready can thus
take another poll to appear. A stationary disc does not supply pulses.

```device
source reselected "A change of drive select since the last pin update" : flag {
  changed = latch RESELECTED
  return changed
}

source motor "Drive 0 selected and head loaded" : flag {
  pins = array SPECIAL[u8($23)]
  return equal(and(pins, u8($C8)), u8($48))
}

source head "Current physical track" : 8 {
  track = register HEAD
  return track
}

source writable "Write protection is absent on this copy" : flag {
  enabled = latch WRITABLE
  return enabled
}

source driveIn "Index, write protect, ready and track zero" : 8 {
  loaded = source motor()
  track = register HEAD
  index = latch INDEX
  ready = latch READY
  disc = latch PRESENT
  writable = source writable()
  protected: flag = and(disc, not(writable))
  flags = or(select(index, u8(16), u8(0)), select(protected, u8(8), u8(0)))
  sense = or(select(ready, u8(4), u8(0)), select(zero(track), u8(2), u8(0)))
  return or(u8($81), select(loaded, or(flags, sense), u8(0)))
}

action pins "Signals from the drive and board ready circuit" (present: flag, index: flag, ready: flag, writable: flag) {
  RESELECTED <- 0
  PRESENT <- present
  WRITABLE <- and(present, writable)
  INDEX <- index
  READY <- ready
  when not(ready) {
    QUALIFIED <- 0
  }
}

action selectDrive "Changing drive selection clears ready" (value: 8) {
  old = array SPECIAL[u8($23)]
  when not(equal(and(old, u8($C0)), and(value, u8($C0)))) {
    RESELECTED <- 1
    READY <- 0
    QUALIFIED <- 0
  }
  SPECIAL[u8($23)] <- value
}

action idle "Unload after the specified number of index pulses" {
  timing = array SPECIAL[u8($0F)]
  unload = shiftBits(timing, right, 4)
  REVOLUTIONS <- select(equal(unload, u8(15)), u8(0), unload)
  when zero(unload) {
    perform selectDrive(u8(0))
  }
  BUSY <- 0
  SEARCH <- 0
  MATCHED <- 0
  DELAY <- u32(0)
  SETTLING <- 0
}

action complete "Finish a mechanical command with a result interrupt" (code: 8) {
  perform idle()
  RESULT <- code
  RESULT_READY <- 1
  REQUEST <- 0
  perform signal()
}
```

## From a seek to a sector

DFS sends Specify with $0D, $0C, $0A, $C8. The first parameter is a
register number. The next three set a 24 ms step, 20 ms settle and
12 revolutions before unloading. The first step happens immediately.
The head must still wait one step interval after the last movement.
A seek with no movement can complete on the last parameter write.

```device
action settled "Test the pins after the last step" {
  ready = latch READY
  command = register COMMAND
  operation = and(command, u8($3C))
  seek: flag = equal(operation, u8($28))
  read: flag = or(equal(and(operation, u8($38)), u8($10)), equal(operation, u8($1C)))
  writable = source writable()
  write: flag = and(equal(operation, u8($08)), writable)
  transfer: flag = or(read, write)
  when not(ready) {
    perform complete(u8($10))
  }
  when ready {
    when seek {
      perform complete(u8(0))
    }
    when transfer {
      SEARCH <- 1
      REVOLUTIONS <- u8(3)
      COUNT <- u16(256)
    }
    when not(or(seek, transfer)) {
      perform complete(select(writable, u8($18), u8($12)))
    }
  }
}

action stepHead "One pulse towards the selected track" {
  track = register HEAD
  target = array PARAM[u8(0)]
  rate = array SPECIAL[u8($0D)]
  inward: flag = lessThan(track, target, unsigned)
  HEAD <- select(inward, add(track, u8(1)), subtract(track, u8(1)))
  DELAY <- select(zero(rate), u32(6000), multiply(extend(rate, 16), u16(4000)))
  drive = array SPECIAL[u8($23)]
  SPECIAL[u8($23)] <- or(and(drive, u8($EB)), or(select(inward, u8(4), u8(0)), select(lessThan(u8(42), target, unsigned), u8($10), u8(0))))
}

action seek "Position the head before searching for an ID" {
  track = register HEAD
  target = array PARAM[u8(0)]
  sector = array PARAM[u8(1)]
  size = array PARAM[u8(2)]
  count = and(size, u8($1F))
  SECTOR <- sector
  SECTORS <- select(zero(count), u8(32), count)
  REVOLUTIONS <- u8(0)
  SPECIAL[u8($12)] <- target
  outside: flag = not(lessThan(target, u8(80), unsigned))
  when outside {
    perform complete(u8($18))
  }
  when not(outside) {
    when equal(track, target) {
      perform settled()
    }
    when not(equal(track, target)) {
      perform stepHead()
    }
  }
}

source timing "Step or settling timer running" : flag {
  left = register DELAY
  return not(zero(left))
}

action tick "One CPU clock of mechanical delay" {
  left = register DELAY
  when not(zero(left)) {
    DELAY <- subtract(left, u32(1))
  }
  when equal(left, u32(1)) {
    target = array PARAM[u8(0)]
    track = register HEAD
    settling = latch SETTLING
    interval = array SPECIAL[u8($0E)]
    when not(equal(track, target)) {
      perform stepHead()
    }
    when equal(track, target) {
      when or(settling, zero(interval)) {
        SETTLING <- 0
        perform settled()
      }
      when not(or(settling, zero(interval))) {
        SETTLING <- 1
        DELAY <- multiply(extend(interval, 16), u16(4000))
      }
    }
  }
}
```

## A byte at a time

The [drive](../../../machines/6502/bbc-micro/drive.ts) presents sector
IDs, data and the end of the two CRC bytes in rotational order. An SSD
holds only the payload, so the reconstructed ID and CRC are always good.
After three index pulses without finding the ID the result is $18.
While transferring, the next byte arriving before acknowledgement gives
$0A, late DMA. Reading the last byte does not finish the command. The
two CRC positions still have to pass the head.

```device
action revolution "A leading index edge while selected" {
  left = register REVOLUTIONS
  active = latch SEARCH
  when not(zero(left)) {
    REVOLUTIONS <- subtract(left, u8(1))
    when equal(left, u8(1)) {
      when active {
        perform complete(u8($18))
      }
      when not(active) {
        perform selectDrive(u8(0))
      }
    }
  }
}

action header "Recognise the requested 256-byte record" (sector: 8) {
  active = latch SEARCH
  wanted = register SECTOR
  drive = array SPECIAL[u8($23)]
  size = array PARAM[u8(2)]
  format: flag = equal(and(size, u8($E0)), u8($20))
  MATCHED <- and(and(active, format), and(not(bit(drive, 5)), equal(sector, wanted)))
}

action requestByte "Ask the non-DMA routine to service the data port" {
  REQUEST <- 1
  perform signal()
}

action late "Abort and raise a new edge for the error result" {
  INTERRUPT <- 0
  perform complete(u8($0A))
}

action receive "Present one byte to the non-DMA service routine" (byte: 8) {
  selected = latch MATCHED
  command = register COMMAND
  when selected {
    left = register COUNT
    COUNT <- subtract(left, u16(1))
    when not(equal(and(command, u8($3C)), u8($1C))) {
      full = latch REQUEST
      when full {
        perform late()
      }
      when not(full) {
        DATA <- byte
        perform requestByte()
      }
    }
  }
}

action endRecord "The second CRC byte has passed the head" {
  selected = latch MATCHED
  when selected {
    left = register SECTORS
    current = register SECTOR
    SECTORS <- subtract(left, u8(1))
    MATCHED <- 0
    when equal(left, u8(1)) {
      perform complete(u8(0))
    }
    when not(equal(left, u8(1))) {
      SECTOR <- add(current, u8(1))
      COUNT <- u16(256)
      REVOLUTIONS <- u8(3)
    }
  }
}
```

## Writing ahead of the head

DFS issues **Write Data** ($4B) with the same track, sector and size/count
parameters as Read Data. Once the head settles, an empty drive returns
$10 and a write-protected disc returns $12. Neither requests a data byte.
With a writable disc the 8271 finds the ID, writes a synchronising run
and marks the start of ordinary data. A sector image stores only the 256
payload bytes. The mark, CRC and gap occupy time on the track.

There are **two bytes in flight**. DFS writes the host register DATA at
$FE84. One byte time later the controller transfers it into the serial
output register SHIFTER. The drive records that byte at the following
position, before the next shift. These positions are relative to the
start of the 310-byte slot in the [drive model](../../../machines/6502/bbc-micro/drive.ts).

| Position | Under the head | Controller action |
| ---: | --- | --- |
| 45 | Last sync byte | Request byte 0 by NMI |
| 46 | Data mark | Latch byte 0, request byte 1 |
| 47 | Byte 0 | Latch byte 1, request byte 2 |
| 300 | Byte 253 | Latch byte 254, request byte 255 |
| 301 | Byte 254 | Latch byte 255 |
| 302 | Byte 255 | No more requests |
| 303–304 | CRC | Keep the gate open |
| 305 | Trailing $FF | Advance to the next sector or signal the result |

The write routine at $0D1A acknowledges each request. COUNT is the
number of bytes left to latch. A missed deadline ends the command with
$0A. Already recorded bytes stay on the disc. Restore both registers
and the angular position to continue from a checkpoint.

```device
source writing "A matched ordinary write with the gate enabled" : flag {
  matched = latch MATCHED
  writable = source writable()
  command = register COMMAND
  return and(and(matched, writable), equal(and(command, u8($3F)), u8($0B)))
}

source outputByte "Payload byte now under the head" : 8 {
  data = register SHIFTER
  return data
}

action writeCell "Clock the write pipeline after recording the current position" (position: 16) {
  when equal(position, u16(45)) {
    perform requestByte()
  }
  when and(lessThan(u16(45), position, unsigned), lessThan(position, u16(302), unsigned)) {
    waiting = latch REQUEST
    when waiting {
      perform late()
    }
    when not(waiting) {
      data = register DATA
      left = register COUNT
      SHIFTER <- data
      COUNT <- subtract(left, u16(1))
      when not(equal(left, u16(1))) {
        perform requestByte()
      }
    }
  }
  when equal(position, u16(305)) {
    perform endRecord()
  }
}
```

## The command port

In $53 the top bits select drive 0, the operation is Read Data and
the low two bits ask for three parameters. For track 0, sector 0 and
two 256-byte sectors DFS writes $00 $00 $22. The last byte gives a
size code of 1 (128 shifted left once) and a count of 2. Specify ($35)
takes a register address followed by three values. Read and Write
Special Register ($3D and $3A before drive selection) address one
register. Drive Status ($2C) needs no parameters.

```device
action dispatch "Execute only after receiving the complete parameter list" {
  command = register COMMAND
  selection = and(command, u8($C0))
  op = and(command, u8($3F))
  drive = array SPECIAL[u8($23)]
  when not(equal(selection, and(drive, u8($C0)))) {
    perform selectDrive(or(selection, and(drive, u8($20))))
  }
  first = array PARAM[u8(0)]
  second = array PARAM[u8(1)]
  index = and(first, u8($3F))
  when equal(op, u8($35)) {
    third = array PARAM[u8(2)]
    fourth = array PARAM[u8(3)]
    SPECIAL[and(index, u8(63))] <- second
    SPECIAL[and(add(index, u8(1)), u8(63))] <- third
    SPECIAL[and(add(index, u8(2)), u8(63))] <- fourth
    perform idle()
  }
  when equal(op, u8($3A)) {
    when equal(index, u8($23)) {
      perform selectDrive(second)
    }
    when not(equal(index, u8($23))) {
      SPECIAL[and(index, u8(63))] <- second
    }
    BUSY <- 0
  }
  when equal(op, u8($3D)) {
    value = array SPECIAL[and(index, u8(63))]
    pins = source driveIn()
    RESULT <- select(equal(index, u8($22)), pins, value)
    RESULT_READY <- 1
    perform idle()
  }
  when equal(op, u8($2C)) {
    pins = source driveIn()
    previous = latch QUALIFIED
    ready = latch READY
    RESULT <- select(previous, pins, and(pins, u8($FB)))
    QUALIFIED <- ready
    RESULT_READY <- 1
    perform idle()
  }
  reading: flag = or(or(equal(op, u8($13)), equal(op, u8($17))), equal(op, u8($1F)))
  positioning: flag = or(equal(op, u8($29)), reading)
  writing: flag = or(equal(op, u8($0B)), equal(op, u8($0F)))
  when or(positioning, writing) {
    perform seek()
  }
  simple: flag = or(or(equal(op, u8($35)), equal(op, u8($3A))), or(equal(op, u8($3D)), equal(op, u8($2C))))
  when not(or(simple, or(positioning, writing))) {
    perform complete(u8($18))
  }
}

source writePort "Command, parameters, reset and data" (address: 8, byte: 8): flag {
  busy = latch BUSY
  when and(zero(address), not(busy)) {
    COMMAND <- byte
    BUSY <- 1
    RESULT <- u8(0)
    RESULT_READY <- 1
    RECEIVED <- u8(0)
    PARAM[] <- u8(0)
    needed = select(equal(and(byte, u8(63)), u8($35)), u8(4), and(byte, u8(3)))
    PARAMETERS <- needed
    when zero(needed) {
      perform dispatch()
    }
  }
  when equal(address, u8(1)) {
    left = register PARAMETERS
    count = register RECEIVED
    RESULT_READY <- 0
    when not(zero(left)) {
      PARAM[and(count, u8(3))] <- byte
      RECEIVED <- add(count, u8(1))
      PARAMETERS <- subtract(left, u8(1))
      when equal(left, u8(1)) {
        perform dispatch()
      }
    }
  }
  when and(equal(address, u8(2)), bit(byte, 0)) {
    perform reset()
  }
  when bit(address, 2) {
    DATA <- byte
    REQUEST <- 0
    INTERRUPT <- 0
  }
  return 1
}

source valid "Head travel, counter bounds and handshake consistency" : flag {
  head = register HEAD
  remaining = register PARAMETERS
  count = register RECEIVED
  left = register COUNT
  records = register SECTORS
  busy = latch BUSY
  request = latch REQUEST
  search = latch SEARCH
  matched = latch MATCHED
  timer = source timing()
  present = latch PRESENT
  writable = source writable()
  command = register COMMAND
  saving: flag = and(search, equal(and(command, u8($3F)), u8($0B)))
  permission: flag = and(or(present, not(writable)), or(writable, not(saving)))
  total = add(extend(remaining, 16), extend(count, 16))
  params: flag = lessThan(total, u16(5), unsigned)
  sizes: flag = and(lessThan(left, u16(257), unsigned), lessThan(records, u8(33), unsigned))
  transfer: flag = and(or(not(or(matched, request)), search), or(not(search), not(zero(records))))
  active: flag = or(not(zero(remaining)), or(timer, search))
  bounds: flag = and(lessThan(head, u8(80), unsigned), and(params, sizes))
  return and(and(permission, bounds), and(transfer, not(xor(active, busy))))
}

interface Intel8271 {
  size 8
  initialize reset
  reset reset
  validate valid
  input pins
  input tick
  input revolution
  input header
  input writeCell
  input receive
  input endRecord
  input acknowledge
  view writable
  view writing
  view outputByte
  view motor
  view reselected
  view head
  view timing
  view pending
  view status
  view inspect
  read * readPort
  write * writePort
}
```

[fdc]: https://github.com/mattgodbolt/jsbeeb/blob/3e4fb79f160f8edbf4b89030672b7ef10143d4a7/src/intel-fdc.js
