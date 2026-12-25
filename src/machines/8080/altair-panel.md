# Altair 8800: the front panel

On the [4K BASIC machine](altair-basic.md) the operator enters a loader
and lets the serial board do the rest. Here the switches and lights are
the entire conversation. Start with **Kill the Bit** already in memory,
or choose **Blank RAM** to enter a program of your own.

## A full address space

Sixteen address lines select 65,536 bytes. This configuration fills
every address with writable RAM. There is no ROM, tape, serial board
or interrupt source. The [8080](../../components/cpus/specifications/8080.md)
starts at 0000. The [sense switches](../../components/devices/specifications/altair-sense-switches.md)
are its one input device.

```machine
components {
    ram = ram 10000
    sense = altair-sense-switches
}

cpu 8080 {
    A = 00  B = 00  C = 00  D = 00  E = 00  H = 00  L = 00
    PC = 0000  SP = 0000
    flags { S = 0  Z = 0  AC = 0  P = 0  CY = 0 }
    interruptEnabled = false  interruptDeferred = false  halted = false
}

memory = ram

ports {
    unmapped = FF
    in FF = sense 0
}

reset { cpu sense }
```

An `IN FF` samples A15 through A8 as bits 7 through 0. Other ports
read FF. No board accepts output. The laboratory can still see the
port and byte in each completed `OUT` transfer. It holds that byte on
the data lights until another output or a panel operation replaces it.
This follows the [original laboratory's display][panel]. A light can
therefore stay on long after the CPU has changed A.

## Enter a program by hand

**Blank RAM** clears the whole machine. Raise A0 and choose **Examine**.
The address lights show 0001. **Examine next** advances to 0002. Lower
A0 and examine again to return to 0000. Now enter this five-byte program
with the low switches. Use **Deposit** for the first byte and
**Deposit next** for the rest. Up is 1.

| Address | Switches A7…A0 | Hex | Purpose |
| --- | --- | --- | --- |
| 0000 | 00111110 | 3E | MVI A, followed by its operand |
| 0001 | 01010101 | 55 | Four alternating lights |
| 0002 | 11010011 | D3 | OUT, followed by its port |
| 0003 | 11111111 | FF | Port FF |
| 0004 | 01110110 | 76 | HLT |

**Reset** returns PC to zero and releases HALT, preserving RAM and
the switch positions. **Step** three times. Watch A take 55, then
the output lights take 55, then HLTA come on with PC at 0005.
Examining and depositing use the same [PC rules](altair-basic.md#front-panel-and-execution-state)
as the BASIC panel, including wrap from FFFF to 0000. They require a
stopped machine. The switches themselves work during execution.

## Reading the lamps

The address row follows PC. The data row shows the memory byte at
PC until the first output. Examine or deposit to inspect RAM again.
The port readouts retain the most recent input and output separately.
The status lights summarize the last executed instruction and the
current CPU state. They are observations at instruction boundaries.
The laboratory does not simulate the electrical bus phases or pace
execution to a physical clock.

| Lamp | Meaning here |
| --- | --- |
| M1, MEMR | Instruction fetch and memory read, including the fetch |
| INP, OUT | A port read or write occurred in this instruction |
| STACK | A stack transfer actually occurred, including a taken conditional call or return |
| WO | A memory or port write occurred, shown lit for a write |
| INTE, HLTA | Interrupt enable and halted state after the instruction |
| WAIT | The laboratory has stopped advancing the CPU |

The **Intel 8080** panel shows the registers and flags. In **Disassembly**,
the rows above PC are instructions actually executed. Choose an address
to see it in **Memory**. The debugger stops before a breakpoint or after
a watched data transfer. The memory viewer never samples the switches.

## Kill the Bit

This is the 28-byte [program in dromaios-altair][program]. The branch
at 0012 is important. It goes to **0005**, so each trip through the
delay loop displays the pattern and samples the switches again.

```machine
image ram 0000 {
    21 00 00    // 0000  LXI H,0000
    16 80       // 0003  MVI D,80
    7A          // 0005  MOV A,D
    D3 FF       // 0006  OUT FF
    DB FF       // 0008  IN FF
    AA          // 000A  XRA D
    57          // 000B  MOV D,A
    CA 1B 00    // 000C  JZ 001B
    2B          // 000F  DCX H
    7C          // 0010  MOV A,H
    B5          // 0011  ORA L
    C2 05 00    // 0012  JNZ 0005
    7A          // 0015  MOV A,D
    07          // 0016  RLC
    57          // 0017  MOV D,A
    C3 05 00    // 0018  JMP 0005
    76          // 001B  HLT
}
```

Choose **Load Kill the Bit** for a fresh machine with all switches
down. **Run** lets you play freely. Raise the switch directly below
a lit data bit to cancel it. A different switch adds a bit. A held
switch participates in every subsequent XOR, so it can toggle a bit
many times before the next screen refresh.

## Follow one rotation

For a repeatable experiment, reload the program. The buttons in
**Kill the Bit** use these stops. Each stops *before* the indicated
instruction, after the preceding one has taken effect.

| Stop | PC | Test | What to look for |
| --- | --- | --- | --- |
| First output | 0008 | D=80 | OUT has lit D7. Leave all switches down. |
| Next light | 0008 | D=01 | RLC moved D7 to D0. Save a checkpoint here, then raise A8. |
| Sample switches | 000A | A=01 | IN has read A8. A and D both hold 01. |
| Cancel the bit | 000B | A=00 | XRA D set Z. Step to copy zero into D, then Run to halt. |

HL starts at zero. Its first decrement produces FFFF. Only after 65,536
decrements does it return to zero and let the rotate execute. A8 supplies
the low bit, underneath D0. After the matching input the jump at 000C
takes the CPU to 001B. HLT leaves PC at **001C**, D at **00** and Z set.
D0 is **still lit**. The program never sends the zero to the output port.

## Replay the switch press

In **Checkpoints**, save *D0 lit* at **Next light**, before raising A8.
Reload the page and restore it. RAM, CPU, switches, the held display,
port readings and instruction count return together, paused. The
inspector layout and debugger preferences stay independent. The recent
instruction trace starts afresh. With A8 down a single step reads zero.
Restore again, raise A8 and step. The same instruction reads one.
Run to the halt and compare it with the first finish.

[panel]: https://github.com/jtauber/dromaios-altair/blob/09e3fa0bc527e51a49db2ecdf98ff8014473e83d/js/panel.js
[program]: https://github.com/jtauber/dromaios-altair/blob/09e3fa0bc527e51a49db2ecdf98ff8014473e83d/js/main.js
