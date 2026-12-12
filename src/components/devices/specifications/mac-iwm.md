# Macintosh IWM and the Sony drive interface

The original Macintosh talks to its Sony drive through the Integrated Woz
Machine. An access changes a control line according to its **address**.
Software then reads or writes the register selected by the new Q6/Q7 levels.
During startup the ROM turns the motor off, programs the five mode bits and
reads them back. The Sony driver subsequently uses the same addresses to select a drive,
command its head and spindle, sample sense and transfer disk bytes. This
chapter describes the controller side of those transactions. [Apple's Macintosh Hardware, “The Disk Interface”][hardware]

```device
device "mac-iwm"

state {
  latch MOTOR
  latch Q6
  latch Q7
  register PHASE: 8
  latch STROBE
  latch EXTERNAL
  register MODE: 8
}

action reset "Disable the drive and clear the controller" {
  MOTOR <- 0
  Q6 <- 0
  Q7 <- 0
  PHASE <- u8(0)
  STROBE <- 0
  EXTERNAL <- 0
  MODE <- u8(0)
}

source validState "Every retained control-line combination is valid" : flag {
  mode = register MODE
  phase = register PHASE
  return and(zero(and(mode, u8($E0))), lessThan(phase, u8(8), unsigned))
}

action selectLines "Even switches clear and odd switches set their line" (address: 8) {
  pair = and(address, u8($0E))
  high: flag = bit(address, 0)
  phase = register PHASE
  when equal(pair, u8(0)) {
    PHASE <- or(and(phase, u8(6)), select(high, u8(1), u8(0)))
  }
  when equal(pair, u8(2)) {
    PHASE <- or(and(phase, u8(5)), select(high, u8(2), u8(0)))
  }
  when equal(pair, u8(4)) {
    PHASE <- or(and(phase, u8(3)), select(high, u8(4), u8(0)))
  }
  when equal(pair, u8(6)) {
    STROBE <- high
  }
  when equal(pair, u8(10)) {
    EXTERNAL <- high
  }
  when equal(pair, u8(8)) {
    MOTOR <- high
  }
  when equal(pair, u8(12)) {
    Q6 <- high
  }
  when equal(pair, u8(14)) {
    Q7 <- high
  }
}

source readSwitch "Read status or the ready write handshake" (address: 8): 8 {
  perform selectLines(address)
  q6 = latch Q6
  q7 = latch Q7
  motor = latch MOTOR
  mode = register MODE
  status = or(select(motor, u8($20), u8(0)), mode)
  handshake: flag = and(q7, not(q6))
  return select(handshake, u8($C0), select(and(q6, not(q7)), status, u8(0)))
}

source writeSwitch "Q6 and Q7 high with the drive disabled select mode" (address: 8, byte: 8): flag {
  perform selectLines(address)
  q6 = latch Q6
  q7 = latch Q7
  motor = latch MOTOR
  when and(and(q6, q7), not(motor)) {
    MODE <- and(byte, u8($1F))
  }
  return 1
}

source internalDrive "Internal drive enable output" : flag {
  enabled = latch MOTOR
  external = latch EXTERNAL
  return and(enabled, not(external))
}

source externalDrive "External drive enable output" : flag {
  enabled = latch MOTOR
  external = latch EXTERNAL
  return and(enabled, external)
}

source strobe "LSTRB line" : flag {
  high = latch STROBE
  return high
}

source phases "CA2:CA0 drive register address" : 8 {
  phase = register PHASE
  return phase
}

source statusSelected "The sense input appears in status bit 7" : flag {
  q6 = latch Q6
  q7 = latch Q7
  return and(q6, not(q7))
}

source writeGate "Q7 enables writing on the selected drive" : flag {
  enabled = latch MOTOR
  q7 = latch Q7
  return and(enabled, q7)
}

source writeDataSelected "Q6 high selects the write-data register while writing" : flag {
  writing = source writeGate()
  q6 = latch Q6
  return and(writing, q6)
}

source dataSelected "Q6 and Q7 low select the data register" : flag {
  q6 = latch Q6
  q7 = latch Q7
  return not(or(q6, q7))
}

interface MacIwm {
  size 16
  initialize reset
  reset reset
  validate validState
  view internalDrive
  view externalDrive
  view phases
  view strobe
  view statusSelected
  view writeGate
  view writeDataSelected
  view dataSelected
  read * readSwitch
  write * writeSwitch
}
```

The IWM enable line (historically called MOTOR) enables the selected drive.
Switch 10 chooses the internal connector and switch 11 the external one.
With MOTOR low both enable outputs are low. With MOTOR high exactly one
drive can answer. A disconnected external connector reads high on the
sense line. A connected drive with no disk can still answer the installed
drive test.
A separate command starts the Sony spindle. The
[drive chapter](sony-400k.md) defines those commands and sense signals.
The board combines the selected sense bit with IWM status, and connects the
data register to the selected head. An empty drive supplies no data bytes.

With either drive enabled, raising Q7 opens the write gate. Q6 high
selects the data register for a CPU write. Q6 low selects the handshake
register for a CPU read. The Sony driver polls bit 7 for room for another
byte and checks bit 6 for an underrun at the end of the field. This
byte-level model accepts each byte immediately and returns `$C0` on
handshake reads. It models neither shift-register delays nor timing
underruns. Lowering Q7 ends the burst. [Apple IWM specification, register set][iwm]

[iwm]: https://mirrors.apple2.org.za/ftp.apple.asimov.net/documentation/hardware/storage/disks/Apple%202%20IWM%20Spec%201982.pdf#page=15
[hardware]: https://mirrors.apple2.org.za/www.bitsavers.org/pdf/apple/mac/Inside_Macintosh_Hardware_198502.pdf
