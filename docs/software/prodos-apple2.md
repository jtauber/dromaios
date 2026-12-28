# ProDOS on the Apple II Plus

Follow one byte from the keyboard to a floppy disk and back. Applesoft turns
`PRINT` into `$BA`. DOS 3.3 and ProDOS save the same instruction, but you
will find it at different offsets. The most useful place to pause is just
after ProDOS says it has written the program. At that moment the only copy
on the disk is an empty file.

For a machine-language program, start with [Three blocks for two digits](#three-blocks-for-two-digits).
The program needs just 15 bytes of code. Where it keeps its two digits
makes ProDOS change the way it stores the file.

To write at a particular position, try [Random access with ProDOS](prodos-random-access.md).
The 6502 calls ProDOS directly to edit two blocks and leave a gap in a file.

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

## Three blocks for two digits

Start [BASIC.SYSTEM](#start-basicsystem) on a fresh writable copy of the
**original** disk. Saving ANSWER first would change which blocks are free.
Choose **ProDOS · Build THREE.BLOCKS**. The walkthrough types these lines
at the Applesoft and Monitor prompts.

```text
CALL -151
6000:AD 00 62 20 ED FD AD 00 64
6009:20 ED FD 4C 8E FD AA 55
6011<600F.63FDM
6200:B4
6400:B2
3D0G
```

Read the program in **Disassembly** at `$6000`. Each `LDA` takes a
character from memory and each `JSR $FDED` prints it. The final
`JMP $FD8E` prints a carriage return. The Monitor's move command copies
forward, so it reads back the `AA 55` pairs it just wrote. This fills the
gap through `$63FF` with a pattern you can check after loading.

ProDOS stores 512 bytes per block. The `4` at `$6200` is the first byte
of the second block. The `2` at `$6400` is the only byte of the third.
Both have the high bit set for the Apple II display.

### Watch the seedling become a sapling

Choose **ProDOS · BSAVE a sapling**. Run `BSAVE THREE.BLOCKS,A$6000,L$401`
once. CREATE supplies type BIN (`$06`) and auxiliary type `$6000`, the
address BASIC.SYSTEM will use to reload the program. The new file is a
*seedling*. Its directory entry points directly to data block 254.

After OPEN and SET_EOF, look at **MLI → WRITE**. The parameter list at
`$BED5` reads `04 01 00 60 01 04 00 00`. Reference 1 takes `$0401` bytes
from `$6000`. The final two bytes will hold the transferred count.

ProDOS writes the first 512 bytes to block 254. To reach the next block
it makes a *sapling*. The key now points to an index block, 255, whose
first pointer points back to block 254. The low bytes occupy one page
and the high bytes another. Select **Low** and **High** in **MLI** to see
the two halves in RAM while the index is pending and on disk after CLOSE.

| File offsets | RAM | Pointer low and high | Data block | Start in the exported `.po` |
| --- | --- | --- | --- | --- |
| `$0000–$01FF` | `$6000–$61FF` | `FE` and `00` | 254 | `$1FC00` |
| `$0200–$03FF` | `$6200–$63FF` | `00` and `01` | 256 | `$20000` |
| `$0400` | `$6400` | `01` and `01` | 257 | `$20200` |

### Interrupt the second block

1. At **Checkpoint inside WRITE**, save **Mid-BSAVE**. Fourteen sectors
   have been committed and the drive has accepted 100 encoded bytes of
   the next field. The 6502 is at `$D564` in Language Card bank 1.
2. Compare the three views in **MLI**. The directory still says seedling,
   key 254, length zero. The open file at `$D800` already says sapling,
   key 255, mark `$0200` and length `$0401`. The MLI mark remains zero
   because the call has yet to return. Follow `$9801` and `$9901` to see
   the pointer to block 256. The third pointer is still missing.
3. Continue to **Inspect the buffered tail**. WRITE has returned `01 04`,
   but the last digit is still in the I/O buffer at `$9600`. CLOSE writes
   block 257, the bitmap, the completed index and the directory. At
   **Export THREE.BLOCKS** check the four allocated blocks in **Disk**.
   Export the `.po` after all 30 sector commits.
4. Arm a **Write** file stop at `/PRODOS.2.4.3/THREE.BLOCKS` offset `0200`.
   Reload the page, restore **Mid-BSAVE** and press **Run**. The instruction
   at `$D5DF` commits `$B4` from `$9600` to T32 S0. At `$D5E2` the directory
   still has no link to this block. Select **Inspect file byte** to confirm
   the pending attribution. Resume the walkthrough at **Inspect the buffered
   tail** and export again. Both images should be identical.

### Load, erase and run

Use **Fresh boot**, insert the export read-only and repeat **ProDOS · Boot
BASIC.SYSTEM**. Select **ProDOS · BLOAD and BRUN**. `BLOAD THREE.BLOCKS`
needs no address or length. BASIC.SYSTEM obtains them from GET_FILE_INFO
and GET_EOF. At the READ return, select **Block 257** to see `$B2` on disk
and **RAM $6400** to see it in memory.

The next experiment distinguishes loading a file from jumping to bytes
already in RAM. `POKE 25600,0` erases the second digit. Run `BRUN THREE.BLOCKS`
and pause at `$AE38`. The digit has returned. `JMP ($BED7)` uses the READ
buffer address to enter the program at `$6000`. At `$6006` watch the
accumulator take `$B2` from `$6400`. The first digit is already on screen.
Continue to see `42` above the prompt.

## Independent comparison

[Apple2js](https://github.com/whscullin/apple2js/tree/ee0aed25f73c69d0245e86a2a5fccb3324c3056c)
ran the same launcher and commands with its own 6502, Language Card and
Disk II. Its entire saved disk matched Dromaios after placing both in DOS
sector order. Apple2js also cold-booted the laboratory export in that order,
loaded ANSWER and printed `42`.

In a separate run Apple2js entered the Monitor commands and saved
THREE.BLOCKS. All 143,360 bytes matched the browser export directly in
`.po` format. A second comparison in DOS sector order also matched.
Apple2js then cold-booted the exported `.po`. All 1,025 bytes
matched after BLOAD and again after the POKE and BRUN experiment, which
printed `42`. This checks file contents and allocation.
The emulators need not rotate the disk at the same instant.

## Acceptance record

Set `APPLE2_ROM` to the ROM container and `APPLE2_PRODOS` to the original
`ProDOS_2_4_3.po`. After `npm run build`, run
`node --test dist/tests/site/apple2-prodos.test.js`. The
[session test](../../tests/site/apple2-prodos.test.ts) also compares the
entire machine state after each uninterrupted save and its checkpoint replay.

The SHA-256 values below identify the input and exported `.po`, then
the independent DOS-order result for ANSWER. The `binary` record gives
the corresponding export and independent result for THREE.BLOCKS plus
the digest of the 1,025 program bytes. The laboratory uses the same named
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
    },
    "runBinary": {
      "address": 44600,
      "bytes": [108, 215, 190]
    },
    "firstDigit": {
      "address": 24576,
      "bytes": [173, 0, 98]
    },
    "secondDigit": {
      "address": 24582,
      "bytes": [173, 0, 100]
    }
  },
  "walkthroughs": [
    {
      "id": "prodos-boot",
      "title": "ProDOS · Boot BASIC.SYSTEM",
      "setup": "Fresh boot a writable copy of ProDOS_2_4_3.po in Drive 1. Repeat with the read-only export before LOAD or BLOAD. Use Unlimited for the disk waits.",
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
          "observe": "PRODOS BASIC 1.7 is ready. On the original disk choose Save ANSWER or Build THREE.BLOCKS. On an export choose Load ANSWER or BLOAD and BRUN.",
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
    },
    {
      "id": "prodos-binary",
      "title": "ProDOS · Build THREE.BLOCKS",
      "setup": "Begin at the prompt after Boot BASIC.SYSTEM on the original writable disk, before saving ANSWER. Each button enters a Monitor command or a BASIC line including Return.",
      "requires": [
        "stops.volume"
      ],
      "steps": [
        {
          "stop": "stops.keyboard",
          "title": "Enter the Monitor",
          "prepare": "Send CALL -151.",
          "observe": "The asterisk replaces the Applesoft prompt. The next steps enter a 15-byte program followed by two filler bytes.",
          "inspect": [
            {
              "label": "Monitor prompt",
              "address": 1664,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 1664,
              "bytes": [170]
            }
          ],
          "limit": 6000000,
          "key": "CALL -151\n"
        },
        {
          "stop": "stops.keyboard",
          "title": "Load and print the first digit",
          "prepare": "Deposit nine bytes.",
          "observe": "LDA $6200 reads the first byte of the second block. JSR $FDED prints it. Another LDA will read the one byte in the third block.",
          "inspect": [
            {
              "label": "Entry",
              "address": 24576,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 24576,
              "bytes": [173, 0, 98, 32, 237, 253, 173, 0, 100]
            }
          ],
          "limit": 6000000,
          "key": "6000:AD 00 62 20 ED FD AD 00 64\n"
        },
        {
          "stop": "stops.keyboard",
          "title": "Finish the program",
          "prepare": "Deposit the remaining instructions and AA 55.",
          "observe": "The second JSR prints the other digit. JMP $FD8E prints a carriage return. The two bytes after it seed a repeating pattern.",
          "inspect": [
            {
              "label": "Second JSR",
              "address": 24585,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 24585,
              "bytes": [32, 237, 253, 76, 142, 253, 170, 85]
            }
          ],
          "limit": 6000000,
          "key": "6009:20 ED FD 4C 8E FD AA 55\n"
        },
        {
          "stop": "stops.keyboard",
          "title": "Fill two blocks",
          "prepare": "Move the bytes forward by two places.",
          "observe": "The Monitor copies from low addresses to high. Each pair it writes supplies the next pair, all the way through $63FF.",
          "inspect": [
            {
              "label": "Last pair",
              "address": 25598,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 25596,
              "bytes": [85, 170, 85, 170]
            }
          ],
          "limit": 6000000,
          "key": "6011<600F.63FDM\n"
        },
        {
          "stop": "stops.keyboard",
          "title": "Put 4 in block two",
          "prepare": "Change the byte at $6200.",
          "observe": "The high-bit character B4 replaces 55 exactly 512 bytes after the entry point.",
          "inspect": [
            {
              "label": "Digit 4",
              "address": 25088,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 25088,
              "bytes": [180]
            }
          ],
          "limit": 6000000,
          "key": "6200:B4\n"
        },
        {
          "stop": "stops.keyboard",
          "title": "Put 2 in block three",
          "prepare": "Deposit the last byte.",
          "observe": "The program now spans $6000–$6400 inclusive. B2 is byte 1,025.",
          "inspect": [
            {
              "label": "Digit 2",
              "address": 25600,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 25600,
              "bytes": [178]
            }
          ],
          "limit": 6000000,
          "key": "6400:B2\n"
        },
        {
          "stop": "stops.keyboard",
          "title": "Return to BASIC.SYSTEM",
          "prepare": "Run the warm start vector at $03D0.",
          "observe": "The ] prompt is back. Select ProDOS · BSAVE a sapling to save all three blocks.",
          "inspect": [
            {
              "label": "Entry",
              "address": 24576,
              "space": "ram"
            },
            {
              "label": "Digit 4",
              "address": 25088,
              "space": "ram"
            },
            {
              "label": "Digit 2",
              "address": 25600,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 1448,
              "bytes": [221]
            },
            {
              "address": 24576,
              "bytes": [173, 0, 98, 32, 237, 253, 173, 0, 100]
            },
            {
              "address": 25600,
              "bytes": [178]
            }
          ],
          "limit": 6000000,
          "key": "3D0G\n"
        }
      ]
    },
    {
      "id": "prodos-bsave",
      "title": "ProDOS · BSAVE a sapling",
      "setup": "Continue from Build THREE.BLOCKS. Leave other stops off for the first pass. Inspect the active WRITE and the open file in MLI as you go.",
      "requires": [
        "stops.volume"
      ],
      "steps": [
        {
          "stop": "stops.create",
          "title": "Create a binary file",
          "prepare": "Send BSAVE once.",
          "observe": "The CREATE list names a BIN file (06) with auxiliary type $6000. The directory initially points straight to one data block.",
          "inspect": [
            {
              "label": "CREATE list",
              "address": 48800,
              "space": "ram"
            },
            {
              "label": "Entry",
              "address": 24576,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 48804,
              "bytes": [6, 0, 96]
            }
          ],
          "limit": 6000000,
          "key": "BSAVE THREE.BLOCKS,A$6000,L$401\n"
        },
        {
          "stop": "stops.write",
          "title": "Write 1,025 bytes",
          "prepare": "Continue past OPEN and SET_EOF.",
          "observe": "The source is $6000. The requested count 01 04 means $0401. A single MLI WRITE will need multiple driver requests.",
          "inspect": [
            {
              "label": "Transfer list",
              "address": 48853,
              "space": "ram"
            },
            {
              "label": "Entry",
              "address": 24576,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 48853,
              "bytes": [4, 1, 0, 96, 1, 4]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.commit",
          "title": "Write the seedling",
          "prepare": "Stop at the end of the first data field.",
          "observe": "The driver is writing block 254 from $9600. The first instruction is AD 00 62. The open file still has a direct pointer.",
          "inspect": [
            {
              "label": "Open file",
              "address": 55296,
              "space": "lc-bank1"
            },
            {
              "label": "Data buffer",
              "address": 38400,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 64,
              "bytes": [213, 190, 2, 96, 0, 150, 254, 0]
            },
            {
              "address": 38400,
              "bytes": [173, 0, 98]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.commit",
          "title": "Allocate an index",
          "prepare": "Continue to the first half of block 255.",
          "observe": "The new index points back to the original block. FE at $9800 and 00 at $9900 encode 254. The disk directory has yet to change.",
          "inspect": [
            {
              "label": "Index low",
              "address": 38912,
              "space": "ram"
            },
            {
              "label": "Index high",
              "address": 39168,
              "space": "ram"
            },
            {
              "label": "Open file",
              "address": 55296,
              "space": "lc-bank1"
            }
          ],
          "when": [
            {
              "address": 64,
              "bytes": [213, 190, 2, 96, 0, 152, 255, 0]
            },
            {
              "address": 38912,
              "bytes": [254, 0]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.shift",
          "title": "Checkpoint inside WRITE",
          "prepare": "Continue into block 256.",
          "observe": "Save a state named Mid-BSAVE. Disk II has shifted 100 bytes. The open mark is $0200. Pointer 1 is 00 at $9801 and 01 at $9901. Look for B4 at $9600.",
          "inspect": [
            {
              "label": "Open file",
              "address": 55296,
              "space": "lc-bank1"
            },
            {
              "label": "Pointer 1 high",
              "address": 39169,
              "space": "ram"
            },
            {
              "label": "Data buffer",
              "address": 38400,
              "space": "ram"
            },
            {
              "label": "Digit 4",
              "address": 25088,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 64,
              "bytes": [213, 190, 2, 96, 0, 150, 0, 1]
            },
            {
              "address": 39168,
              "bytes": [0, 1]
            }
          ],
          "limit": 6000000,
          "shifted": 100
        },
        {
          "stop": "stops.commit",
          "title": "Commit the second block",
          "prepare": "Continue from Mid-BSAVE. Step once to commit T32 S0.",
          "observe": "The driver writes B4 from $9600. A write stop at /PRODOS.2.4.3/THREE.BLOCKS +0200 can catch this sector before the directory points to it.",
          "inspect": [
            {
              "label": "Digit 4",
              "address": 25088,
              "space": "ram"
            },
            {
              "label": "Data buffer",
              "address": 38400,
              "space": "ram"
            },
            {
              "label": "Open file",
              "address": 55296,
              "space": "lc-bank1"
            }
          ],
          "when": [
            {
              "address": 64,
              "bytes": [213, 190, 2, 96, 0, 150, 0, 1]
            },
            {
              "address": 38400,
              "bytes": [180]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.returned",
          "title": "Inspect the buffered tail",
          "prepare": "Run to the return from WRITE.",
          "observe": "All 1,025 bytes were accepted. Only the last byte, B2, is waiting in the data buffer. The index now has three pointers. Select WRITE in MLI.",
          "inspect": [
            {
              "label": "Transfer list",
              "address": 48853,
              "space": "ram"
            },
            {
              "label": "Digit 2",
              "address": 25600,
              "space": "ram"
            },
            {
              "label": "Data buffer",
              "address": 38400,
              "space": "ram"
            },
            {
              "label": "Index low",
              "address": 38912,
              "space": "ram"
            },
            {
              "label": "Index high",
              "address": 39168,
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
              "bytes": [1, 4]
            },
            {
              "address": 38400,
              "bytes": [178]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.commit",
          "title": "Flush byte 1,025",
          "prepare": "Continue into CLOSE.",
          "observe": "Block 257 contains one file byte. The other 511 bytes lie beyond EOF. The open mark and length are both $0401.",
          "inspect": [
            {
              "label": "Open file",
              "address": 55296,
              "space": "lc-bank1"
            },
            {
              "label": "Digit 2",
              "address": 25600,
              "space": "ram"
            },
            {
              "label": "Data buffer",
              "address": 38400,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 64,
              "bytes": [221, 190, 2, 96, 0, 150, 1, 1]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.commit",
          "title": "Publish the index",
          "prepare": "Continue to the second half of block 255.",
          "observe": "The low bytes FE 00 01 and high bytes 00 01 01 point to 254, 256 and 257. The next directory write will publish this index.",
          "inspect": [
            {
              "label": "Index low",
              "address": 38912,
              "space": "ram"
            },
            {
              "label": "Index high",
              "address": 39168,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 64,
              "bytes": [221, 190, 2, 96, 0, 153, 255, 0]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.returned",
          "title": "Export THREE.BLOCKS",
          "prepare": "Wait for CLOSE, then export. Restore Mid-BSAVE and repeat from Commit the second block for a second export.",
          "observe": "In MLI select WRITE again. Follow each RAM address, data block and pair of index bytes. In Disk the BIN file occupies four blocks with EOF 1,025.",
          "inspect": [
            {
              "label": "Code",
              "address": 0,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/THREE.BLOCKS"
            },
            {
              "label": "Digit 4",
              "address": 512,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/THREE.BLOCKS"
            },
            {
              "label": "Digit 2",
              "address": 1024,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/THREE.BLOCKS"
            }
          ],
          "when": [
            {
              "address": 48773,
              "bytes": [204, 221, 190]
            },
            {
              "address": 24576,
              "bytes": [173, 0, 98, 32, 237, 253, 173, 0, 100]
            },
            {
              "address": 25600,
              "bytes": [178]
            }
          ],
          "limit": 6000000
        }
      ]
    },
    {
      "id": "prodos-brun",
      "title": "ProDOS · BLOAD and BRUN",
      "setup": "Fresh boot the THREE.BLOCKS export read-only and repeat Boot BASIC.SYSTEM. The program and its digits must come from this disk.",
      "requires": [
        "stops.volume"
      ],
      "steps": [
        {
          "stop": "stops.read",
          "title": "Read the binary",
          "prepare": "Send BLOAD without an address.",
          "observe": "GET_FILE_INFO supplied the load address $6000 and GET_EOF supplied $0401. READ requests the entire binary.",
          "inspect": [
            {
              "label": "Transfer list",
              "address": 48853,
              "space": "ram"
            },
            {
              "label": "Entry",
              "address": 24576,
              "space": "ram"
            },
            {
              "label": "First byte",
              "address": 0,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/THREE.BLOCKS"
            }
          ],
          "when": [
            {
              "address": 48853,
              "bytes": [4, 1, 0, 96, 1, 4]
            }
          ],
          "limit": 6000000,
          "key": "BLOAD THREE.BLOCKS\n"
        },
        {
          "stop": "stops.returned",
          "title": "Follow all three ranges",
          "prepare": "Continue through READ.",
          "observe": "In MLI compare the three file ranges with $6000, $6200 and $6400. The returned count is 01 04. Each low or high link selects the corresponding index byte on disk.",
          "inspect": [
            {
              "label": "Entry",
              "address": 24576,
              "space": "ram"
            },
            {
              "label": "Digit 4",
              "address": 25088,
              "space": "ram"
            },
            {
              "label": "Digit 2",
              "address": 25600,
              "space": "ram"
            },
            {
              "label": "Final byte",
              "address": 1024,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/THREE.BLOCKS"
            }
          ],
          "when": [
            {
              "address": 48773,
              "bytes": [202, 213, 190]
            },
            {
              "address": 48859,
              "bytes": [1, 4]
            },
            {
              "address": 24576,
              "bytes": [173, 0, 98, 32, 237, 253, 173, 0, 100]
            },
            {
              "address": 25088,
              "bytes": [180]
            },
            {
              "address": 25600,
              "bytes": [178]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.keyboard",
          "title": "Wait for BLOAD",
          "prepare": "Continue to the prompt.",
          "observe": "BLOAD has returned without executing the program.",
          "inspect": [
            {
              "label": "Entry",
              "address": 24576,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 1408,
              "bytes": [221, 194, 204, 207, 193, 196, 160, 212, 200, 210, 197, 197, 174, 194, 204, 207, 195, 203, 211]
            },
            {
              "address": 1536,
              "bytes": [221]
            },
            {
              "address": 25600,
              "bytes": [178]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.keyboard",
          "title": "Erase the last digit",
          "prepare": "POKE zero into decimal address 25600.",
          "observe": "$6400 now contains 00. Block 257 on disk still begins with B2. If BRUN merely jumped to the old code it could not print both digits.",
          "inspect": [
            {
              "label": "Digit 2",
              "address": 25600,
              "space": "ram"
            },
            {
              "label": "Saved 2",
              "address": 1024,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/THREE.BLOCKS"
            }
          ],
          "when": [
            {
              "address": 1792,
              "bytes": [221]
            },
            {
              "address": 25600,
              "bytes": [0]
            }
          ],
          "limit": 6000000,
          "key": "POKE 25600,0\n"
        },
        {
          "stop": "stops.runBinary",
          "title": "Catch the handoff",
          "prepare": "Run BRUN THREE.BLOCKS.",
          "observe": "BRUN has reloaded B2 and closed the file. JMP ($BED7) takes its destination from the READ buffer pointer 00 60.",
          "inspect": [
            {
              "label": "Jump pointer",
              "address": 48855,
              "space": "ram"
            },
            {
              "label": "Digit 2",
              "address": 25600,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 48855,
              "bytes": [0, 96]
            },
            {
              "address": 25600,
              "bytes": [178]
            }
          ],
          "limit": 6000000,
          "key": "BRUN THREE.BLOCKS\n"
        },
        {
          "stop": "stops.firstDigit",
          "title": "Execute at $6000",
          "prepare": "Continue to the entry point.",
          "observe": "The first LDA will fetch the 4 from the start of the second data block.",
          "inspect": [
            {
              "label": "Entry",
              "address": 24576,
              "space": "ram"
            },
            {
              "label": "Digit 4",
              "address": 25088,
              "space": "ram"
            },
            {
              "label": "Saved 4",
              "address": 512,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/THREE.BLOCKS"
            }
          ],
          "when": [
            {
              "address": 25088,
              "bytes": [180]
            },
            {
              "address": 25600,
              "bytes": [178]
            }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.secondDigit",
          "title": "Read byte 1,025",
          "prepare": "Run through the second LDA.",
          "observe": "The accumulator now contains B2 from $6400. The first digit is already on the screen. JSR $FDED prints the second.",
          "inspect": [
            {
              "label": "Digit 2",
              "address": 25600,
              "space": "ram"
            },
            {
              "label": "Saved 2",
              "address": 1024,
              "space": "prodos",
              "file": "/PRODOS.2.4.3/THREE.BLOCKS"
            }
          ],
          "when": [
            {
              "address": 25600,
              "bytes": [178]
            }
          ],
          "limit": 6000000,
          "after": {
            "pc": 24585,
            "access": {
              "kind": "read",
              "address": 25600,
              "value": 178
            }
          }
        },
        {
          "stop": "stops.keyboard",
          "title": "See 42",
          "prepare": "Return to the prompt.",
          "observe": "The two digits come from different blocks. Compare B4 B2 on screen with the bytes at $6200 and $6400.",
          "inspect": [
            {
              "label": "Result",
              "address": 1920,
              "space": "ram"
            },
            {
              "label": "Digit 4",
              "address": 25088,
              "space": "ram"
            },
            {
              "label": "Digit 2",
              "address": 25600,
              "space": "ram"
            }
          ],
          "when": [
            {
              "address": 1920,
              "bytes": [180, 178]
            }
          ],
          "limit": 6000000
        }
      ]
    }
  ],
  "binary": {
    "saved": "2c2815c9e601b62af4885ce5c6594ab935f8968aad56ee5d56b4601a80d9fee8",
    "apple2js": "83d32d346154cf343bb5e4368b69a9813f8e0c0ab6914639aac392088bd82cb1",
    "payload": "c64b3554cde42af870b2c296911c0a5ebcea9c7d80db268dd6aaa70ed63ecbb2"
  }
}
```
