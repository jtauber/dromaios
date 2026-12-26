# BBC Micro Model B

The first byte the Model B asks for is in the operating system. The first
byte it **prints** comes much later, after it has tested memory and
programmed the display. In between, the CPU
has to learn which sockets respond, how fast a peripheral can answer and
when the keyboard needs attention.

Acorn built the BBC Micro for the BBC Computer Literacy Project. This
chapter follows the UK 32 KiB Model B with OS 1.20, BASIC II and Acorn
DFS 1.2. The [service manual][service] describes the circuits. The
[reference audit](../../../docs/machines/bbc-micro.md) identifies the ROMs,
disc and comparison procedure.

## Using the laboratory

Choose **Load files** and select the three 16 KiB ROMs (`os.rom`,
`BASIC.ROM`, `DFS-1.2.rom`) and `saa5050.bin` in any order. The laboratory
checks the contents and remembers them in this browser. The character
generator is the 5,760-byte dot array described below, with SHA-256
`788c559e1b819770541762ee1a790cfe8c41d1ca10648fa600dbb8d46bc3d478`.
No firmware travels with the page.

**Start BASIC** runs the boot sequence and pauses at the first prompt
after two seconds of machine time. For free typing, press **Run** and
click the screen. Letters enter in capitals. Enter sends Return, Backspace
sends Delete and you can paste several lines. Each key closes for 140,000
clocks followed by a gap of 120,000. Pausing freezes the queue.

For a guided experiment start at a fresh prompt. Choose **PRINT 6*7**.
At **Scan P**, bit 7 is high because the P switch is closed. Choose
**Next stop** to let BASIC finish the calculation. Click the address
of the second digit and look one byte to its left in Memory. Try
**Watch writes** there, then restore a checkpoint saved before the
calculation and repeat it. Watches survive restoration.

**Step** advances one instruction or interrupt entry. **Over** follows
a subroutine to its return. **Out** needs a call observed since boot or
restore. Select an address in Disassembly to inspect it in Memory or use
the circle to set a breakpoint. In the paged area, `BASIC:8000` and
`DFS:8000` distinguish physical sockets. A bare `8000` matches either.
Memory shows VIA pins and serial latches without acknowledging interrupts.
A dash marks an unavailable byte. An I/O watch uses the actual bus transfer.

For sound, select **Normal**, enable **Sound** and try **SOUND** at a
fresh prompt. The laboratory pauses partway through the tone. Save a
named checkpoint, reload the page, restore it and press **Run** to hear
the rest. Unlimited speed still clocks the chip with the speaker muted.

## Following ANSWER through the cassette interface

1. Choose **Fresh power-on**, then **Start BASIC**. Eject any previous
   tape after exporting it. Choose **Save ANSWER**. The keyboard enters
   `*TAPE`, the numbered line and the SAVE command. Follow **Next stop**
   to the recording prompt. Choose **Record + Return** to start a new tape.
2. Follow the block marker and the PRINT token. Save a checkpoint during
   transmission. Continue to **Saved** and **Export UEF**. Restore the
   checkpoint after a page reload and complete the same recording again.
3. Power on again. A finished recording becomes a rewound tape. To test
   the exported file, eject the tape and choose **Load UEF**. Start BASIC
   and choose **Load ANSWER**. The OS controls the motor. Stop at
   **Receive PRINT** and save another checkpoint. The next stop shows
   the token in RAM. Continue to **Loaded**, then choose **Run ANSWER**.

Each stop below observes a completed instruction. The letter following
the PC tells whether the CPU read or wrote the byte. The laboratory
uses the table itself to match the instruction, direction, address and
value. Screen addresses assume each example starts at a fresh prompt.
For **Recording prompt** let the final Return go and give the operator
three quarters of a second, as in the native comparison. At or after
14,080,000 clocks we catch the OS polling for input with the motor on.
This keeps the wait for the operator out of the recorded leader.

| Walkthrough | Stop | PC | Access | Byte | What to look for |
| --- | --- | --- | --- | --- | --- |
| PRINT | Scan P | F10B | R FE4F | B7 | The OS selected row 3, column 7. Bit 7 carries the closed contact. |
| PRINT | Write 42 | CFE6 | W 7D49 | 32 | The 2 follows the 4 at $7D48. The display reads both codes from RAM. |
| SAVE | Tokenise PRINT | BASIC:BD0A | W 1905 | F1 | BASIC replaced the five letters of PRINT with one byte in line 10. |
| SAVE | Recording prompt | E581 | R 0268 after 14080000 | 00 | The OS is waiting for a key at RECORD then RETURN. Arm the recorder now. |
| SAVE | Start block | F5A5 | W FE09 | 2A | The serial data register accepts the marker before the filename. |
| SAVE | Send PRINT | F5A5 | W FE09 | F1 | The token from $1905 is in flight. Its frame is still incomplete. |
| SAVE | Saved | CFE6 | W 7DE0 | 3E | The motor has stopped and the prompt has returned. Export the tape. |
| LOAD | Read block | F5A9 | R FE09 | 2A | The receiver has recognised the marker. The filename comes next. |
| LOAD | Receive PRINT | F5A9 | R FE09 | F1 | The ROM has read the PRINT token. Watch where it puts it next. |
| LOAD | Restore PRINT | F5FE | W 1905 | F1 | The token is back at $1905. The rest of the line and CRC still follow. |
| LOAD | Loaded | CFE6 | W 7E30 | 3E | The prompt returns after the OS checks the block. Inspect $1900 through $190B. |
| RUN | Run ANSWER | CFE6 | W 7E61 | 32 | BASIC executed the reloaded line. The final digit of 42 is on screen. |

## The address decoder

A15 low selects RAM. With A15 high, A14 distinguishes the paged socket
from the operating system. FRED, JIM and SHEILA take three pages out of
the OS range. The last page still belongs to the OS, including the reset
vector at `$FFFC`. Only ROMSEL bits 0 and 1 reach the four sockets on
this board. The OS searches sixteen logical numbers and finds aliases.

```machine
components {
    ram = ram 8000
    basic = rom 4000
    dfs = rom 4000
    os = rom 4000
    board = bbc-io
    system = bbc-via
    user = bbc-via
    video = bbc-video
    sound = sn76489
    serial = bbc-serial
}

image os external sha256 2d9fea69017864f6962704481829f95fee08446c8c3a13826d5d4e44000ac9de
image basic external sha256 45bd55dc0f6f0f8f1fe9e2481de7def206565eec8f600ba3068b849ca4132079
image dfs external sha256 e745e34895225a6650b712c1dd0656cb0b0b15f072a8ae6d9ea8d1ac257eb3d6

map 10000 {
    0000 = ram
    8000 = window 4000 {
        read = basic when board.basicSelected
        read = dfs when board.dfsSelected
        read = board mirror 1
        write = discard
    }
    C000 = window 3C00 {
        read = os
        write = discard
    }
    FE00 = window 8 {
        read = video mirror 2
        write = video mirror 2
    }
    FE08 = window 10 {
        read = serial
        write = serial
    }
    FE18 = window 8 {
        read = board offset 18
        write = board offset 18
    }
    FE20 = window 10 {
        read = video offset 2 mirror 2
        write = video offset 2 mirror 2
    }
    FE30 = window 10 {
        read = board offset 30
        write = board offset 30
    }
    FE40 = window 20 {
        read = system mirror 10
        write = system mirror 10
    }
    FE60 = window 20 {
        read = user mirror 10
        write = user mirror 10
    }
    FE80 = window 80 {
        read = board offset 80
        write = board offset 80
    }
    FF00 = window 100 {
        read = os offset 3F00
        write = discard
    }
    unmapped = FF
}
```

The ROMs are verified external images. A comparison power-on fills RAM
above zero page with `$FF`, matching the reference's starting conditions.
The reset sequence subtracts three from the chosen initial stack pointer
and reads `CD D9` from the vector. The first instruction is at `$D9CD`.

```machine
cpu 6502 {
    A = 00  X = 00  Y = 00  SP = 00  PC = 0000
    flags { N = 0  V = 0  D = 0  I = 0  Z = 0  C = 0 }
}
clock cpu 2 MHz
reset { cpu }
```

## Crossing the 1 MHz bus

A fast transfer uses one 2 MHz clock. A slow transfer has to occupy a
whole peripheral period and finish on the correct phase. A nominal end
on an even tick adds one clock. An odd end adds two. FRED and JIM always
use the slow bus. On SHEILA, the 6845, serial interfaces, both VIAs and
the ADC are slow. The Video ULA, paging latch and disc controller stay fast.

The [board runtime](bbc-micro/runtime.ts) counts the 6502's transfers
from the opcode fetch. On indexed stores the processor reads the
provisional address while it corrects the high byte. That read and the
final write can **both** stretch. Each extra clock advances both VIAs,
the video counters, keyboard scanner, ADC, sound chip and serial interface.

The processor samples IRQ before the end of most instructions. If the
last access has already cleared a flag when the CPU asks for its sample,
the board returns the level recorded at the earlier clock. For example,
the OS's `CLI` followed immediately by `SEI` can accept an interrupt even
though I is set by the time the CPU pushes its status.

```device
device "bbc-io"

state {
  register ROMSEL: 8
  register IC32: 8
  register ADC: 8
  register CONVERSION: 16
  register RESULT: 8
  register PARAMETERS: 8
  latch COMMAND
  register FLOATING: 8
  array KEYS: 8[16]
}

action reset "Release all switches and leave the converters idle" {
  ROMSEL <- u8(0)
  IC32 <- u8(0)
  ADC <- u8($40)
  CONVERSION <- u16(0)
  RESULT <- u8(0)
  PARAMETERS <- u8(0)
  COMMAND <- 0
  FLOATING <- u8(0)
  KEYS[] <- u8(0)
}

source valid "The command parser accepts at most four parameters" : flag {
  remaining = register PARAMETERS
  count = register CONVERSION
  return and(lessThan(remaining, u8(5), unsigned), lessThan(count, u16(20001), unsigned))
}

source waitClocks "Stretch a slow transfer to the trailing edge of the peripheral clock" (address: 16, odd: flag): 8 {
  page = highByte(address)
  group = and(lowByte(address), u8($E0))
  expansion: flag = equal(and(page, u8($FE)), u8($FC))
  slow: flag = or(or(zero(group), equal(and(group, u8($C0)), u8($40))), equal(group, u8($C0)))
  stretched: flag = or(expansion, and(equal(page, u8($FE)), slow))
  return select(stretched, select(odd, u8(2), u8(1)), u8(0))
}

source socket "Only the low two ROMSEL bits reach the sockets" : 8 {
  bank = register ROMSEL
  return and(bank, u8(3))
}

source basicSelected "Socket 0" : flag {
  bank = source socket()
  return zero(bank)
}

source dfsSelected "Socket 1" : flag {
  bank = source socket()
  return equal(bank, u8(1))
}

action videoByte "Video RAM last drove the shared bus" (value: 8) {
  FLOATING <- value
}
```

## The slow data bus

System VIA port B selects a bit of the addressable latch IC32. PB3 is
the data, PB0–2 are the address. Output 3 high allows automatic keyboard
scanning. Low lets the OS put a column on PA0–3 and a row on PA4–6,
then read the selected contact on PA7. Each column below is a byte of
physical switches. The modifier row can be read but does not request
an interrupt by itself.

The [key matrix](bbc-micro/keyboard.ts) advances one column every two
CPU clocks. The counter visits all sixteen positions, including six
empty ones. Pressing P starts the pulse train. When the OS takes over,
it writes `$37` to select row 3, column 7. A read at `$F10B` returns
`$B7` while the switch is down. Neither the host nor the board writes
the character into the OS buffer.

```device
action latchOutput "Update one IC32 output" (pins: 8) {
  previous = register IC32
  index = and(pins, u8(7))
  low = select(bit(index, 0), u8(2), u8(1))
  pair = select(bit(index, 1), shiftBits(low, left, 2), low)
  mask = select(bit(index, 2), shiftBits(pair, left, 4), pair)
  IC32 <- select(bit(pins, 3), or(previous, mask), and(previous, xor(mask, u8($FF))))
}

source autoscan "IC32 output 3" : flag {
  outputs = register IC32
  return bit(outputs, 3)
}

source soundEnabled "IC32 output 0 is active low" : flag {
  outputs = register IC32
  return not(bit(outputs, 0))
}

action setColumn "Physical contacts in one keyboard column" (index: 8, rows: 8) {
  KEYS[and(index, u8(15))] <- rows
}

source column "Sense the selected column" (index: 8): 8 {
  rows = array KEYS[and(index, u8(15))]
  return rows
}
```

## What else does a disc-less boot need?

The OS enables analogue conversions even with no joystick. A conversion
pulls CB1 high until completion, then returns a centred input (`$8000`).
The [6522](../../components/devices/specifications/bbc-via.md) latches
the falling edge. DFS initialises
the 8271 with Specify and Write Special Register. This profile accepts
their command and parameter bytes only. Sector data, the disc motor
and drive timing are outside this profile.

```device
source busy "CB1 level from the converter" : flag {
  remaining = register CONVERSION
  return not(zero(remaining))
}

action tick "One CPU clock of an analogue conversion" {
  remaining = register CONVERSION
  when not(zero(remaining)) {
    CONVERSION <- subtract(remaining, u16(1))
    when equal(remaining, u16(1)) {
      previous = register ADC
      ADC <- or(and(previous, u8($0F)), u8($60))
      RESULT <- u8($80)
    }
  }
}

source readPort "SHEILA and the undriven socket latch" (address: 8): 8 {
  waiting = register PARAMETERS
  command = latch COMMAND
  status = register ADC
  high = register RESULT
  bus = register FLOATING
  adc = and(address, u8($E3))
  data = select(equal(adc, u8($C1)), high, select(equal(adc, u8($C2)), u8(0), u8($40)))
  analogue = select(equal(adc, u8($C0)), status, data)
  fdc = select(zero(waiting), u8(0), select(command, u8($90), u8($80)))
  idle = select(lessThan(address, u8($20), unsigned), u8($FF), u8($FE))
  controller = select(zero(and(address, u8(7))), fdc, u8(0))
  other = select(equal(and(address, u8($E0)), u8($80)), controller, idle)
  result = select(equal(and(address, u8($E0)), u8($C0)), analogue, other)
  return select(zero(address), bus, result)
}

source writePort "ROM paging, command handshakes and analogue selection" (address: 8, byte: 8): flag {
  when equal(and(address, u8($F0)), u8($30)) {
    ROMSEL <- and(byte, u8(15))
  }
  port = and(address, u8($E7))
  when equal(port, u8($80)) {
    command = and(byte, u8($3F))
    COMMAND <- 1
    PARAMETERS <- select(equal(command, u8($35)), u8(4), select(equal(command, u8($3A)), u8(2), u8(0)))
  }
  when equal(port, u8($81)) {
    remaining = register PARAMETERS
    COMMAND <- 0
    when not(zero(remaining)) {
      PARAMETERS <- subtract(remaining, u8(1))
    }
  }
  when equal(and(address, u8($E3)), u8($C0)) {
    ADC <- or(and(byte, u8(15)), u8($80))
    CONVERSION <- select(bit(byte, 3), u16(20000), u16(8000))
  }
  return 1
}

interface BbcIo {
  size 256
  initialize reset
  reset reset
  validate valid
  input latchOutput
  input setColumn
  input videoByte
  input tick
  view socket
  view basicSelected
  view dfsSelected
  view autoscan
  view soundEnabled
  view column
  view waitClocks
  view busy
  read * readPort
  write * writePort
}
```

## From a keystroke to a MODE 7 dot

The [6845 and Video ULA](../../components/devices/specifications/bbc-video.md)
control the field timing, start address and cursor. The SAA5050 receives
the low seven bits of each character. A row begins in steady white on
black. A spacing control uses a cell to change colour, flash, height or
graphics for the rest of the line. In graphics mode a character can
describe six blocks in two columns. Hold graphics lets a colour change
occupy a cell without leaving a gap in a picture.

At the BASIC prompt enter `PRINT 6*7` and Return. The OS writes the two
digits at `$CFE6`. Row 8 starts at `$7C00 + 8 × 40 = $7D40`. Columns
8 and 9 contain `$34 $32`, the character codes for **42**. The next
prompt starts at `$7D68`. The blinking cursor is one cell to its right.
The cursor inverts dots at display time without changing that RAM.

The [renderer](bbc-micro/display.ts) takes a character generator as
96 glyphs in code order from `$20` to `$7F`, each ten rows of six
one-byte dots, left to right. It expands each dot in both directions
and rounds diagonal edges. The result is a detached 480 × 500 picture
with three-bit colour indices. It reconstructs a steady screen from
current memory. Changes partway through a field are outside this model.

## Hearing a BBC BASIC tone

Type `SOUND 1,-10,101,10`. The BASIC interpreter asks the OS to play a
note. The OS uses **the same eight wires** as the keyboard. It puts a
byte on system VIA port A and drives output 0 of IC32 low. The
[SN76489](../../components/devices/specifications/sn76489.md) samples
those pins after the write-enable delay. It has no address of its own
in SHEILA.

| Board clock | Byte | What the sound chip hears |
| ---: | --- | --- |
| 8,732,913 | `$D5` | Select the third tone generator, BASIC channel 1, and set attenuation to 5. |
| 8,733,535 | `$CA` | Set the low four period bits to `$A`. |
| 8,733,635 | `$0E` | Supply the upper six bits. The period is now `$0EA`, or 234. |
| 9,712,809 | `$DF` | Silence the channel. The divider continues to run. |

Two trips through the counter make one full wave. The frequency is
4,000,000 ÷ (16 × 234 × 2), about **534.19 Hz**. The first mute comes
979,896 processor clocks after the first volume write. The OS schedules
the end of the note on its own timer, so the interval depends on where
the command landed within a timer period.

The [audio adapter](bbc-micro/sound.ts) accepts optional `write(tick, byte)`
and `sample(value)` callbacks as the third constructor argument to
`BbcMicro`. Signed mono samples come from the four channel levels at
48 kHz. A disconnected listener can rejoin at the current clock phase.

## Saving ANSWER and loading it on a fresh machine

On a cold boot enter the following lines.

```text
*TAPE
10 PRINT 6*7
SAVE "ANSWER"
```

At `RECORD then RETURN`, arm the recorder with `bbc.tape.record()`
and press Return. The OS drives the motor through bit 7 at `$FE10`.
The [serial ULA and ACIA](../../components/devices/specifications/bbc-serial.md)
control when the next character can go out. A write at `$F5A5` puts
`$2A` at `$FE09` to begin the block. The OS provides the filename,
addresses, block number, length, flags, both CRCs and the program itself.
The [recorder](bbc-micro/cassette.ts) sees completed serial frames
and motor time. It cannot inspect the BASIC program in RAM.

Once the motor stops, `bbc.tape.exportUef()` returns an uncompressed
UEF 0.10 image. This [logical tape format](bbc-micro/uef.ts) preserves
the bytes from sync through the final CRC. The block length distinguishes
the data from the transmitter's repeated padding. Time outside the blocks
becomes carrier chunks (`$0110`). Implicit data chunks (`$0100`) use
the reference reader's standard 1,200-cell-per-second playback even
when the transmitter selected 300 baud. This models program interchange.
The exact analogue recording, nonstandard loaders, other data formats and
compressed images are outside this profile.

Power on a **new** board, enter `*TAPE`, then use
`bbc.tape.mount(image)` before typing `LOAD "ANSWER"`. The motor starts
and the carrier detector interrupts the CPU. The ROM reads characters
from `$FE09` at `$F5A9`, checks each CRC and places twelve program bytes at
`$1900`. Type `RUN` to see **42**. Change one bit in the last CRC and
the same ROM displays `Data?`, asks for a rewind and resumes searching.
Mounting the image again starts at its beginning. Use `bbc.tape.eject()`
to remove it before making a new recording.

## Running and restoring the board

Supply verified `os`, `basic` and `dfs` images to `new BbcMicro(roms)`.
Use its `step()` for an instruction or accepted interrupt. The returned
`clocks` include `waits`, and `transfers` lists peripheral accesses at
their actual completion ticks. Use `runUntil(tick)` for absolute deadlines.
The board finishes the instruction and any recognised interrupt before
returning. Use `setKey("P", true)` and `setKey("P", false)` to close
and open a switch. Pass `bbc.machine` and the glyphs to `renderMode7`.

At a completed step, `new BbcMicro(roms, bbc.snapshot())` restores the
clock, CPU (including a recognised IRQ), RAM, physical keys, VIA pins,
timer phases, converter, video counters, sound divider and noise state,
ACIA handshakes and the cassette. A recording includes completed frames
and the in-flight transmit clock. Playback includes the image and the
position within the current cell. Supply the same ROMs and reconnect any
audio callbacks when restoring.
The [comparison procedure](../../../docs/machines/bbc-micro.md#native-board-check)
tests both the first IRQ and a key held across a restore.

[service]: https://acorn.huininga.nl/pub/docs/manuals/Acorn/BBC%20B/BBC%20Microcomputer%20Service%20Manual.pdf
