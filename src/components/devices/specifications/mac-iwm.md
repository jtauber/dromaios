# Macintosh IWM startup registers

The original Macintosh talks to its Sony drive through the Integrated Woz
Machine. An access changes a control line according to its **address**.
Software then reads or writes the register selected by the new Q6/Q7 levels.
During startup the ROM turns the motor off, programs the five mode bits and
reads them back. This chapter covers that exchange. Drive selection, phase
outputs, sense signals and the encoded disk stream await the Sony driver
milestone. [Apple's Macintosh Hardware, “The Disk Interface”][hardware]

```device
device "mac-iwm"

state {
  latch MOTOR
  latch Q6
  latch Q7
  register MODE: 8
}

action reset "Disable the drive and clear the controller" {
  MOTOR <- 0
  Q6 <- 0
  Q7 <- 0
  MODE <- u8(0)
}

source validState "Every retained control-line combination is valid" : flag {
  mode = register MODE
  return zero(and(mode, u8($E0)))
}

action selectLines "Even switches clear and odd switches set their line" (address: 8) {
  pair = and(address, u8($0E))
  high: flag = bit(address, 0)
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

source readSwitch "Status carries the drive enable and five mode bits" (address: 8): 8 {
  perform selectLines(address)
  q6 = latch Q6
  q7 = latch Q7
  motor = latch MOTOR
  mode = register MODE
  status = or(select(motor, u8($20), u8(0)), mode)
  return select(and(q6, not(q7)), status, u8(0))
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

interface MacIwm {
  size 16
  initialize reset
  reset reset
  validate validState
  read * readSwitch
  write * writeSwitch
}
```

With no disk stream connected, data reads return zero. The Happy Mac
acceptance ends at the ROM's first driver read request, before the drive
must supply any boot-block data.

[hardware]: https://mirrors.apple2.org.za/www.bitsavers.org/pdf/apple/mac/Inside_Macintosh_Hardware_198502.pdf
