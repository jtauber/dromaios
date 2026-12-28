# ProDOS on the Apple II Plus

Follow one byte from the keyboard to a floppy disk and back. Applesoft turns
`PRINT` into `$BA`. DOS 3.3 and ProDOS save the same instruction, but you
will find it at different offsets. The most useful place to pause is just
after ProDOS says it has written the program. At that moment the only copy
on the disk is an empty file.

## Start BASIC.SYSTEM

Use the 20 KiB Plus ROM container with the slot-6 bootstrap. In **Disk**
choose **Fresh boot** and **Insert writable copy**. Pick the 140 KiB
[ProDOS 2.4.3 image distributed with AppleWin](https://github.com/AppleWin/AppleWin/blob/master/bin/ProDOS_2_4_3.po).
Keep the `.po` extension. The [release notes](https://prodos8.com/releases/prodos-243/)
describe this version. Other disks can have a different launcher, file
order or free space. The stops below use the original disk and its export.

Choose **Walkthrough → ProDOS · Boot BASIC.SYSTEM**. Start at the first
checkpoint. For each stop, run the indicated action, read the observation
and select **Next**. **Unlimited** shortens disk waits. Leave the keyboard
alone when a button supplies the keys.

1. Bitsy Bye checks the processor at `$102C`. Step twice and watch the PC
   go to `$102E` and `$1034`. The Plus retains the zero flag through `C2 02`.
2. At the launcher, **Run with Down Down Down Return** selects BASIC.SYSTEM.
   This is a SYS file on the disk. Applesoft itself lives in ROM.
3. At `$12B7`, try **Step over**. The first instruction after the call is
   at `$12BD`. Open **MLI** to see a request for `$FF2B` bytes and a return
   of `$2800` bytes. The loader has read the entire 10,240-byte file.
4. Continue to `$2000`. Compare its `4C 47 20` with the first three bytes
   of BASIC.SYSTEM. The program installs the commands that let Applesoft
   work with ProDOS files. Wait for `PRODOS BASIC 1.7` and the `]` prompt.

## Read the call

Select **ProDOS · Save ANSWER**. The first two command buttons enter
`10 PRINT 6*7` and `SAVE ANSWER`. Pause at **Request 11 bytes**.

```text
BE82  20 00 BF   JSR $BF00
BE85  CB         WRITE
BE86  D5 BE      address of the parameter list
BE88  B0 01      BCS on error

BED5  04 01 01 08 0B 00 00 00
      │  │  └─┬─┘ └─┬─┘ └─┬─┘
      │  │   $0801  11    0 bytes transferred so far
      │  └─ file reference 1
      └─ four parameters
```

The [Machine Language Interface](https://prodos8.com/docs/techref/calls-to-the-mli/)
uses the three bytes after the JSR as data. The 6502 executes the real
ProDOS handler. Its `RTI` at `$BFB6` returns six bytes beyond the JSR,
with carry clear for success or set for an error code in A. **Step** enters
the interface, **Step over** follows the call to its continuation.

Open **MLI**. Select a call for its captured parameter list before and
after execution. The links show the **current** caller, parameter list,
path, buffer and file on the mounted disk. BASIC.SYSTEM reuses these
addresses. For a transfer the panel also keeps up to 16 bytes from
the source on entry or destination on return.

Try **MLI stops** with **Error**, **GET_FILE_INFO** and `ANSWER` before
the save. Error `$46` is expected on this fresh disk. Having established
that the file does not exist, BASIC.SYSTEM asks CREATE for an Applesoft
file (type `$FC`, auxiliary type `$0801`). OPEN assigns reference 1 and
uses a separate 1 KiB I/O buffer at `$9600`. Later calls use the reference
in place of the pathname. Disable the extra stop to run the tour uninterrupted.

## Interrupt a write

Continue to **Finish WRITE**. The count at `$BEDB` is now 11. Compare
`$0805` and `$9604`. Both hold `$BA`. CREATE has already initialized the
disk block, but its contents are still zeros. SET_EOF supplies the length
and CLOSE flushes the changes.

| Sector commits | What the driver writes on this disk |
| --- | --- |
| 1–2 | CREATE clears block 254 at T31 S3 and T31 S2. |
| 3–8 | CREATE writes directory blocks 3 and 2, then the allocation bitmap in block 6. |
| 9–10 | CLOSE writes the program from `$9600` and `$9700` to block 254. |
| 11–14 | CLOSE writes the directory blocks, including the updated EOF. |

At **Checkpoint during CLOSE** the driver is in Language Card bank 1
at `$D564`. Disk II has accepted 100 encoded bytes of the data field.
Save a state called **Mid-CLOSE**. At the next stop, `LDA $C08E,X` at
`$D5DF` switches the drive out of write mode. Step once to commit T31 S3.
The directory still shows zero length, so inspecting only the directory
at this point would miss the transfer.

Continue to **Export the closed file**. With the motor off, use
**Disk → Export disk image**. Now arm a **Write** file stop at
`/PRODOS.2.4.3/ANSWER` offset `04`, reload the page and restore
**Mid-CLOSE**. Run to catch that same byte at `$D5E2`. **Show buffer byte**
opens `$9604`. Continue to the CLOSE return and export again. Both copies
should match byte for byte.

## Cold boot and compare

Select **Fresh boot**, insert the exported `.po` read-only and repeat
**ProDOS · Boot BASIC.SYSTEM**. Choose **ProDOS · Load ANSWER**.
`LOAD ANSWER` opens the file, checks its length and requests 11 bytes.
Follow the **Saved PRINT** and **PRINT token** links to compare the
disk and RAM. At the last checkpoint `RUN` has printed `42`.

For a write-protection check, fresh boot the **original** image with
**Insert read-only**. Repeat the boot tour and enter the program line.
In **MLI stops** select **Error**, **CREATE** and `ANSWER`. Enter
`SAVE ANSWER` and run. The earlier `$46` lookup passes this filter.
CREATE returns at `$BE88` with carry set and `A = $2B`. Exporting this
disk gives the unchanged original image.

For the other half of the experiment, [save the same line under DOS 3.3](../../src/machines/6502/apple2.md#saving-answer-across-a-fresh-boot)
and choose [LOAD ANSWER · completed disk](../../src/machines/6502/apple2.md#following-load-answer).
Look for the same `BA 36 CA 37` sequence on both disks.

| Observation | DOS 3.3 System Master | ProDOS 2.4.3 |
| --- | --- | --- |
| How to find ANSWER | Catalogue → T12 S6 list → T12 S5 | Directory → seedling key block 254 → T31 S3 |
| Where the length lives | `0C 00` before the program | Directory EOF `0B 00 00` |
| File starts with | `0C 00 0A 08 0A 00 BA` | `0A 08 0A 00 BA` |
| PRINT in the file | `+$06` | `+$04` |
| PRINT in the export | `$0C506` in the `.dsk` | `$1FC04` in the `.po`, equivalent to `$1F304` in DOS order |
| First data write to watch | Commit 4 from `$9606`, list link pending | Commit 9 from `$9604`, directory EOF pending |
| Read stop | RWTS returns at `$B093` with `$BA` at `$9606` | MLI returns at `$BE88` with `$BA` at `$0805` |
| Program in Applesoft | `PRINT` at `$0805` | `PRINT` at `$0805` |

The two-byte offset difference comes from the DOS length word. There is
another difference at the end. On this run DOS saved 12 bytes after its
length word, including one extra byte beyond the terminating zero link.
ProDOS saved the 11 bytes through the link itself.

## Independent comparison

[Apple2js](https://github.com/whscullin/apple2js/tree/ee0aed25f73c69d0245e86a2a5fccb3324c3056c)
ran the same launcher and commands with its own 6502, Language Card and
Disk II. Its entire saved disk matched Dromaios after placing both in DOS
sector order. Apple2js also cold-booted the laboratory export in that order,
loaded ANSWER and printed `42`. This checks file contents and allocation.
The emulators need not rotate the disk at the same instant.

## Acceptance record

Set `APPLE2_ROM` to the ROM container and `APPLE2_PRODOS` to the original
`ProDOS_2_4_3.po`. After `npm run build`, run
`node --test dist/tests/site/apple2-prodos.test.js`. The
[session test](../../tests/site/apple2-prodos.test.ts) also compares the
entire machine state at the two returns from CLOSE.

The SHA-256 values below identify the input and exported `.po`, then
the independent DOS-order result. The laboratory uses the same named
stops as the local test. Disk conditions use DOS-order sector offsets.

```json
{
  "original": "398d333cb2ab92df9f8bb2cf64b946f2567116910eb8359cf4bdee5d4194f0fa",
  "saved": "6a78681a5c08226c1e7decd14821c754ab792bbd3b2f3f20e2b36511889731f1",
  "apple2js": "9d51dcd2a2d3fceff005a092f3ef3850dfc105cf1cb08ed6c48dae1dd1d69ea6",
  "stops": {
    "volume": {
      "diskOffset": 2820,
      "bytes": [252, 80, 82, 79, 68, 79, 83, 46, 50, 46, 52, 46, 51]
    },
    "testCPU": {
      "address": 4140,
      "bytes": [194, 2, 240, 4]
    },
    "keyboard": {
      "address": 64795,
      "bytes": [230, 78, 208],
      "space": "rom"
    },
    "loadBasic": {
      "address": 4791,
      "bytes": [32, 0, 191, 202, 120, 0]
    },
    "basic": {
      "address": 8192,
      "bytes": [76, 71, 32, 238, 238]
    },
    "create": {
      "address": 48770,
      "bytes": [32, 0, 191, 192, 160, 190]
    },
    "write": {
      "address": 48770,
      "bytes": [32, 0, 191, 203, 213, 190]
    },
    "read": {
      "address": 48770,
      "bytes": [32, 0, 191, 202, 213, 190]
    },
    "returned": {
      "address": 48776,
      "bytes": [176, 1, 96]
    },
    "shift": {
      "address": 54628,
      "bytes": [185, 0, 150, 200, 208, 233],
      "space": "lc-bank1"
    },
    "commit": {
      "address": 54751,
      "bytes": [189, 142, 192],
      "space": "lc-bank1"
    }
  },
  "walkthroughs": [
    {
      "id": "prodos-boot",
      "title": "ProDOS · Boot BASIC.SYSTEM",
      "setup": "Fresh boot a writable copy of ProDOS_2_4_3.po in Drive 1. Repeat this tour with the exported image before LOAD. Use Unlimited for the disk waits.",
      "requires": [
        "stops.volume"
      ],
      "steps": [
        {
          "stop": "stops.testCPU",
          "title": "Identify the processor",
          "prepare": "Run from power-on.",
          "observe": "Bitsy Bye tests the CPU here. On the Plus, C2 skips the byte 02 and preserves Z. BEQ then branches to $1034.",
          "inspect": [
            {
              "label": "CPU test",
              "address": 4140,
              "space": "ram"
            }
          ],
          "when": [],
          "limit": 6000000
        },
        {
          "stop": "stops.keyboard",
          "title": "Choose BASIC.SYSTEM",
          "prepare": "Continue to the launcher. Leave the first item selected.",
          "observe": "Find BASIC.SYSTEM as the fourth entry. The next step sends three Down arrows and Return.",
          "inspect": [
            {
              "label": "Menu text",
              "address": 1666,
              "space": "ram"
            },
            {
              "label": "BASIC.SYSTEM",
              "address": 0,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/BASIC.SYSTEM"
            }
          ],
          "when": [
            {
              "address": 1024,
              "bytes": [211, 182, 172, 196, 177, 186, 175, 208, 210, 207, 196, 207, 211, 174, 178, 174, 180, 174, 179]
            },
            {
              "address": 1666,
              "bytes": [194, 193, 211, 201, 195, 174, 211, 217, 211, 212, 197, 205]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.loadBasic",
          "title": "Read BASIC.SYSTEM",
          "prepare": "Send the menu keys once.",
          "observe": "JSR $BF00 is followed by CA and the pointer $0078. READ requests $FF2B bytes at $2000. Step over to see the shorter result in MLI.",
          "inspect": [
            {
              "label": "READ list",
              "address": 120,
              "space": "ram"
            },
            {
              "label": "BASIC.SYSTEM",
              "address": 0,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/BASIC.SYSTEM"
            }
          ],
          "when": [
            {
              "address": 120,
              "bytes": [4, 1, 0, 32, 43, 255]
            }
          ],
          "limit": 6000000,
          "key": [
            "ArrowDown",
            "ArrowDown",
            "ArrowDown",
            "\n"
          ]
        },
        {
          "stop": "stops.basic",
          "title": "Enter BASIC.SYSTEM",
          "prepare": "Continue to $2000.",
          "observe": "The loader received $2800 bytes. Compare the opening JMP $2047 with the first three bytes of the SYS file.",
          "inspect": [
            {
              "label": "Loaded SYS",
              "address": 8192,
              "space": "ram"
            },
            {
              "label": "BASIC.SYSTEM",
              "address": 0,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/BASIC.SYSTEM"
            }
          ],
          "when": [
            {
              "address": 126,
              "bytes": [0, 40]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.keyboard",
          "title": "Reach the Applesoft prompt",
          "prepare": "Let BASIC.SYSTEM install its commands.",
          "observe": "PRODOS BASIC 1.7 is ready. Choose Save ANSWER for the original disk or Load ANSWER after a fresh boot of the export.",
          "inspect": [
            {
              "label": "Banner",
              "address": 1036,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 1036,
              "bytes": [208, 210, 207, 196, 207, 211, 160, 194, 193, 211, 201, 195, 160, 177, 174, 183]
            }
          ],
          "limit": 6000000
        }
      ]
    },
    {
      "id": "prodos-save",
      "title": "ProDOS · Save ANSWER",
      "setup": "Start at the fresh BASIC.SYSTEM prompt on a writable copy without ANSWER. Each command button includes Return. The MLI panel records calls and results.",
      "requires": [
        "stops.volume"
      ],
      "steps": [
        {
          "stop": "stops.keyboard",
          "title": "Tokenize the line",
          "prepare": "Enter line 10.",
          "observe": "PRINT is BA at $0805, four bytes from the start of the program. Compare the same byte at DOS 3.3 file offset 06.",
          "inspect": [
            {
              "label": "Line 10",
              "address": 2049,
              "space": "ram"
            },
            {
              "label": "PRINT token",
              "address": 2053,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 2049,
              "bytes": [10, 8, 10, 0, 186, 54, 202, 55, 0, 0, 0]
            }
          ],
          "limit": 6000000,
          "key": "10 PRINT 6*7\n"
        },
        {
          "stop": "stops.create",
          "title": "Create ANSWER",
          "prepare": "Send SAVE ANSWER once.",
          "observe": "GET_FILE_INFO returned $46 because the file was absent. CREATE asks for type FC (BAS) and auxiliary type $0801.",
          "inspect": [
            {
              "label": "CREATE list",
              "address": 48800,
              "space": "ram"
            },
            {
              "label": "Path",
              "address": 48140,
              "space": "ram"
            }
          ],
          "when": [],
          "limit": 6000000,
          "key": "SAVE ANSWER\n"
        },
        {
          "stop": "stops.returned",
          "title": "Open the file",
          "prepare": "Continue through CREATE and OPEN.",
          "observe": "The final byte of the OPEN list now holds reference 1. ProDOS will use the caller’s I/O buffer at $9600.",
          "inspect": [
            {
              "label": "OPEN list",
              "address": 48843,
              "space": "ram"
            },
            {
              "label": "I/O buffer",
              "address": 38400,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 48773,
              "bytes": [200, 203, 190]
            },
            {
              "address": 48843,
              "bytes": [3, 12, 188, 0, 150, 1]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.write",
          "title": "Request 11 bytes",
          "prepare": "Stop before the JSR.",
          "observe": "The list at $BED5 names reference 1, source $0801 and length $000B. Step into the JSR to see the active call, or continue to its return.",
          "inspect": [
            {
              "label": "Transfer list",
              "address": 48853,
              "space": "ram"
            },
            {
              "label": "PRINT token",
              "address": 2053,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 48853,
              "bytes": [4, 1, 1, 8, 11, 0]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.returned",
          "title": "Finish WRITE",
          "prepare": "Continue to the instruction after the inline parameters.",
          "observe": "Eleven bytes were accepted. PRINT is now in the I/O buffer. The disk still contains the empty file that CREATE allocated.",
          "inspect": [
            {
              "label": "Transfer list",
              "address": 48853,
              "space": "ram"
            },
            {
              "label": "Buffered PRINT",
              "address": 38404,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 48773,
              "bytes": [203, 213, 190]
            },
            {
              "address": 48859,
              "bytes": [11, 0]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.shift",
          "title": "Checkpoint during CLOSE",
          "prepare": "Continue into the Language Card driver.",
          "observe": "Save a state named Mid-CLOSE here. Disk II has shifted 100 bytes of the data field. The request names slot 6, buffer $9600 and block 254.",
          "inspect": [
            {
              "label": "Driver request",
              "address": 66,
              "space": "ram"
            },
            {
              "label": "Buffered PRINT",
              "address": 38404,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 64,
              "bytes": [221, 190, 2, 96, 0, 150, 254, 0]
            }
          ],
          "limit": 6000000,
          "shifted": 100
        },
        {
          "stop": "stops.commit",
          "title": "Commit the first sector",
          "prepare": "Run from Mid-CLOSE. Step once here, or set a write stop on /PRODOS.2.4.3/ANSWER +04 and continue.",
          "observe": "LDA $C08E,X ends the write. T31 S3 gets BA from $9604 before the directory records the new EOF.",
          "inspect": [
            {
              "label": "Buffered PRINT",
              "address": 38404,
              "space": "ram"
            },
            {
              "label": "Driver request",
              "address": 66,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 64,
              "bytes": [221, 190, 2, 96, 0, 150, 254, 0]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.returned",
          "title": "Export the closed file",
          "prepare": "Continue until CLOSE returns. Export in Disk. Restore Mid-CLOSE and repeat the last two stops to compare exports.",
          "observe": "The motor is off. ANSWER now has 11 bytes. Follow PRINT to block 254 offset 04, at $1FC04 in the .po. Fresh boot this export and repeat Boot BASIC.SYSTEM.",
          "inspect": [
            {
              "label": "Saved PRINT",
              "address": 4,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/ANSWER"
            },
            {
              "label": "Buffered PRINT",
              "address": 38404,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 48773,
              "bytes": [204, 221, 190]
            }
          ],
          "limit": 6000000
        }
      ]
    },
    {
      "id": "prodos-load",
      "title": "ProDOS · Load ANSWER",
      "setup": "Fresh boot the exported .po and complete Boot BASIC.SYSTEM first. Use a new machine so the original program cannot supply the answer.",
      "requires": [
        "stops.volume"
      ],
      "steps": [
        {
          "stop": "stops.read",
          "title": "Read ANSWER",
          "prepare": "Enter LOAD ANSWER.",
          "observe": "After OPEN and GET_EOF, BASIC.SYSTEM asks READ for exactly 11 bytes at $0801. Compare the disk with the destination before continuing.",
          "inspect": [
            {
              "label": "Transfer list",
              "address": 48853,
              "space": "ram"
            },
            {
              "label": "Saved PRINT",
              "address": 4,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/ANSWER"
            },
            {
              "label": "PRINT token",
              "address": 2053,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 48853,
              "bytes": [4, 1, 1, 8, 11, 0]
            }
          ],
          "limit": 6000000,
          "key": "LOAD ANSWER\n"
        },
        {
          "stop": "stops.returned",
          "title": "Recover the PRINT token",
          "prepare": "Continue through READ.",
          "observe": "The returned count at $BEDB is 11. Compare file offset 04 with $0805. DOS 3.3 skips a two-byte length before loading the same token.",
          "inspect": [
            {
              "label": "Transfer list",
              "address": 48853,
              "space": "ram"
            },
            {
              "label": "PRINT token",
              "address": 2053,
              "space": "ram"
            },
            {
              "label": "Saved PRINT",
              "address": 4,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/ANSWER"
            }
          ],
          "when": [
            {
              "address": 48773,
              "bytes": [202, 213, 190]
            },
            {
              "address": 2049,
              "bytes": [10, 8, 10, 0, 186, 54, 202, 55, 0, 0, 0]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.keyboard",
          "title": "Return to the prompt",
          "prepare": "Wait for CLOSE.",
          "observe": "The BASIC line is in memory. The next step runs it without reading the disk again.",
          "inspect": [
            {
              "label": "Program",
              "address": 2049,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 1408,
              "bytes": [221, 204, 207, 193, 196, 160, 193, 206, 211, 215, 197, 210]
            },
            {
              "address": 2049,
              "bytes": [10, 8, 10, 0, 186, 54, 202, 55, 0, 0, 0]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.keyboard",
          "title": "Print 42",
          "prepare": "Enter RUN.",
          "observe": "Both operating systems leave Applesoft to evaluate 6*7. The screen bytes B4 B2 are the digits 4 and 2.",
          "inspect": [
            {
              "label": "Result",
              "address": 1792,
              "space": "ram"
            },
            {
              "label": "PRINT token",
              "address": 2053,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 1792,
              "bytes": [180, 178]
            }
          ],
          "limit": 6000000,
          "key": "RUN\n"
        }
      ]
    }
  ]
}
```
