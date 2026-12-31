# Random access with ProDOS

Suppose you change four letters in the middle of a file. When the
operating system says it has finished writing, how many of those letters
are on the disk?

Here the answer is two. We will catch the moment when `AB` has reached
the floppy and `CD` is waiting in RAM. Then we will add an exclamation
mark so far beyond the original end that ProDOS leaves a gap. We can
read every byte of the gap even though it has no data sectors.

## Start with two files

[Boot BASIC.SYSTEM](prodos-apple2.md#start-basicsystem) on a fresh
**writable copy** of the original `ProDOS_2_4_3.po`. Earlier experiments
on the same volume will change the block numbers. Use **Unlimited** and
leave other stops off for the first run.

Choose **Walkthrough → ProDOS · Edit across two blocks**. Enter the
Monitor and let it type [the listing](#monitor-program). Open
**Disassembly** at `$4000`. The next button sends `4000G`, which starts
our 6502 program. It calls the ProDOS Machine Language Interface (MLI)
directly. BASIC.SYSTEM has already started ProDOS for us.

Read the first nine bytes in three groups.

| Address | Bytes | What happens |
| --- | --- | --- |
| `$4000` | `20 00 BF` | `JSR $BF00` enters the MLI. |
| `$4003` | `C0 30 42` | ProDOS reads command `$C0` (CREATE) and a pointer to the list at `$4230`. |
| `$4006` | `90 01 60` | On success, `BCC` skips the `RTS` and the next call begins at `$4009`. |

Try **Step over** on the first JSR. The PC lands at `$4006`. The three
bytes after the JSR were arguments. Select CREATE in **MLI** and follow
**Parameters** to see how ProDOS found the pathname. The first byte at
`$4200` gives its length, followed by `/PRODOS.2.4.3/SIDE`.

At **Keep two files open**, look at the last byte of each OPEN list.
The 6502 copies the two reference numbers into the argument lists for
later calls. Each reference has a separate 1 KiB I/O buffer and a *mark*,
the file offset where the next read or write will begin.

| File | OPEN returns | Buffer | Open file record in Language Card bank 1 |
| --- | --- | --- | --- |
| `SIDE` | 1 at `$424D` | `$8000–$83FF` | `$D800` |
| `RANDOM.DATA` | 2 at `$4253` | `$8400–$87FF` | `$D820` |

The program writes `OK` to SIDE. Watch its mark stay at 2 as we edit
RANDOM.DATA. The next WRITE fills RANDOM.DATA with 1,024 alternating
`AA 55` bytes. FLUSH writes the data and its index while leaving both
references open.

## Split one edit across two blocks

Each data block holds 512 bytes. `SET_MARK` moves reference 2 to offset
`$01FE` (510). `GET_MARK` returns `FE 01 00`, least significant byte first.
The first READ takes two bytes from each block. What mark will WRITE use
if we leave it there?

The answer is `$0202`. Reading advanced the mark by four bytes. At
`$4099` the program repeats the seek. At `$40A2` the WRITE takes `ABCD`
from `$6902`. Select this call in **MLI** to see the two parts.

Both pairs originally contained `AA 55`. How can we tell which pair
came from the drive during READ? Select `$4090` and follow **Cache source ·
SET_MARK $407E**. The seek filled the buffer with block 255. Follow
**Replaced by READ $4090** to see block 257 take its place. The first
pair was already in RAM when READ began.

| File offsets | Caller | Bytes | Drive buffer | Destination | Saved `.po` offset |
| --- | --- | --- | --- | --- | --- |
| `$01FE–$01FF` | `$6902` | `41 42` | `$85FE` | Block 255, T31 S15 | `$1FFFE` |
| `$0200–$0201` | `$6904` | `43 44` | `$8400` | Block 257, T32 S13 | `$20200` |

Block 256 between them is the index. The first two pointers are `$00FF`
and `$0101`. Follow **Low** and **High** in **MLI** to find their bytes
on the two pages of the index.

1. At **Checkpoint during the overwrite**, save a state named **Mid-edit**.
   The 6502 is at `$D564`. Disk II has accepted 100 encoded bytes of
   sector commit 34. **MLI** shows the active WRITE. Select the earlier
   READ at `$4090` to see the original `AA 55` pair in both blocks.
2. Continue through **Commit AB** to **Find CD in the buffer**. The first
   disk link now shows `41 42`. The second still shows `AA 55`. Compare
   it with `43 44` at `$8400`. The WRITE has returned a count of four.
3. At **Compare the two marks**, check `$425E` and `$4279`. Reference 1
   is at `$0002` and reference 2 is at `$0202`.
4. Continue through FLUSH to **Compare both pairs**. Select the WRITE
   at `$40A2` again. Under **Directory at MLI return**, block 257 still
   shows `AA 55` on disk and `43 44` in the buffer. Under **Directory now**
   the same block shows `43 44` on disk. Block 255 shows `41 42` in both
   views. Continue with **ProDOS · Leave a hole**.

## Leave a hole

At `$40C6` we deliberately ask for a mark of `$0800` in a file whose end
is `$0400`. This call uses `BCS` to continue on error. ProDOS sets carry
and returns `$4D` in A. The program stores it at `$42B0`. The next
GET_MARK confirms that the rejected seek left the mark at `$0202`.

At `$40DB`, SET_EOF changes the logical length to `$0801`. The very same
seek now succeeds. WRITE puts a single `21`, the exclamation mark, at
offset `$0800`. FLUSH commits that byte and the new index. The directory
now reports 2,049 bytes but only four blocks in use, including the index.

Select the WRITE at `$40F6` after the flush. When it returned, the
directory still reported 1,024 bytes. The open file already reported
2,049 and its buffered index pointed to block 258. That pending block
now has a published pointer. Follow **Low** and **High** to check it.

| File offsets | Index low | Index high | Data block | Cold BLOAD destination |
| --- | --- | --- | --- | --- |
| `$0000–$01FF` | `FF` | `00` | 255 | `$6000–$61FF` |
| `$0200–$03FF` | `01` | `01` | 257 | `$6200–$63FF` |
| `$0400–$05FF` | `00` | `00` | Hole | `$6400–$65FF` |
| `$0600–$07FF` | `00` | `00` | Hole | `$6600–$67FF` |
| `$0800` | `02` | `01` | 258 | `$6800` |

Select RANDOM.DATA in **Disk** and enter `0400` in **File offset**.
The lab selects the low byte of pointer 2 in block 256. At this position
a zero pointer means ProDOS supplies zeros when reading. A zero pointer
past EOF has a different meaning. That part of the index is unused.

### Read across the gap

At `$411A` the program asks for `$0610` bytes starting at `$01FC`.
Only `$0801 − $01FC = $0605` bytes remain. READ succeeds and reports the
shorter count. At **Read through both holes** inspect these locations.

| RAM | Contents |
| --- | --- |
| `$7000–$7007` | `AA 55 41 42 43 44 AA 55`. Both pairs changed and their neighbours survived. |
| `$7204–$7603` | 1,024 zero bytes supplied by ProDOS. |
| `$7604` | `21`, the last file byte. |
| `$7605–$760F` | Eleven `EE` bytes that were in the buffer before READ. |

After CLOSE on reference 2, the program asks reference 1 for its mark
one last time. It is still 2. Closing SIDE finally writes `OK` to
block 254. At **Export both files**, use **Disk → Export disk image**.
This is the end of the 60 sector commits.

## Replay the edit

Open **Disk → File stops**. Add these three stops on
`/PRODOS.2.4.3/RANDOM.DATA`. Reload the page, restore **Mid-edit** and
press **Run** after each pause. Restoring brings back the earlier READ
and the unfinished WRITE. The later FLUSH will reappear when it runs.

| Operation | Hex offset | What to look for |
| --- | --- | --- |
| Write | `01FE` | `$41` from `$85FE` reaches block 255 during WRITE. |
| Write | `0200` | `$43` from `$8400` reaches block 257 during FLUSH. |
| Read | `0400` | `RTI` at `$BFB6` returns to `$4120` with a zero at `$7204`. |

Both writes stop just after `LDA $C08E,X` at `$D5DF`. For the read,
compare **Inspect zero pointer** with **Show buffer byte**. The pointer
is on disk, while the returned byte exists in RAM. Resume the walkthrough
at **Close only RANDOM.DATA**, finish both closes and export again.
The two exports should be identical.

## Cold boot

Disable the file stops. Use **Fresh boot**, insert the export read-only
and repeat **ProDOS · Boot BASIC.SYSTEM**. Select **ProDOS · Reload the
sparse file**. The Monitor fills the destination with `EE` first. That
makes a zero written by READ distinguishable from untouched memory.

`BLOAD RANDOM.DATA` restores the four letters at `$61FE–$6201`. The
gap is zero, `$6800` holds the exclamation mark and `$6801` is still
`EE`. To catch the gap again, enable the read stop before BLOAD.
The same file offset now arrives at `$6400` as BASIC.SYSTEM regains
control at `$BE88`. Finish with `BLOAD SIDE` and check for `4F 4B` at
`$6900`.

## Read the same byte twice

How often does the drive have to read the `C` in `ABCD` if we ask for
it twice? Boot the exported disk read-only, finish **ProDOS · Boot
BASIC.SYSTEM** and choose **ProDOS · Read the same byte twice**. The
Monitor enters the same listing. This time `4300G` opens the existing
file and leaves the disk unchanged.

At **Before the first READ**, save **Before READ**. The file mark is
`$01FE`. OPEN already brought block 255 into the buffer. Its last two
bytes at `$85FE` are `41 42`. The first READ needs two more bytes from
block 257.

1. At **Halfway through block 257**, save **Half a block**. The first
   sector has replaced the first half of the buffer. `$8400` holds
   `43 44`. The caller at `$7000` still has `41 42 EE EE`.
2. At **Complete the block**, compare the last two entries in **Disk →
   Sector read trace**. The driver returned T32 S13 to `$8400` and T32
   S12 to `$8500`. Each entry holds 256 bytes.
3. At **Deliver ABCD**, follow **Cache source · OPEN $4300** in **MLI**.
   The second sector of block 255, T31 S15, supplied `AB`. Follow
   **Replaced by READ $432A**. That READ copied `AB` to the caller
   before it replaced the buffer with block 257. **Read from $85FE**
   opens live RAM, so the original `AB` is already gone.
4. At **Read CD again**, the READ at `$433C` copied the same two bytes
   from `$8400` to `$7004`. Follow **Cache source · READ $432A** and
   select **T32 S13** to see `43 44` on disk. The intervening seek at
   `$4333` stayed within block 257 and fetched nothing.
5. At **Read two sparse zeros**, observe `00 00` at `$7006` and `EE`
   at `$7008`. Select `$432A` again and follow **Replaced by SET_MARK
   $4345**. Seeking into the hole cleared the buffer without reading
   a sector. The open file record still names block 257.
6. Reload the page, restore **Half a block** and resume at **Complete
   the block**. Only T32 S12 arrives after the restore. Repeat the two
   reads and follow the links back through `$432A` to `$4300`.

### Stop at the drive and at the caller

Restore **Before READ**. In **Disk → File stops** use the path
`/PRODOS.2.4.3/RANDOM.DATA`. Arm both **ProDOS sector read** and
**Read into RAM / MLI delivery** at offset `0200`. Add the same stops
at `0400`. Press **Run** after each pause.

| Instruction | Next PC | File offset | What arrived |
| --- | --- | --- | --- |
| `$D0F3 RTS` | `$D024` | `$0200` | The sector containing `43` at `$8400`. |
| `$BFB6 RTI` | `$4330` | `$0200` | The first READ delivered `43` to `$7002`. |
| `$BFB6 RTI` | `$4342` | `$0200` | The repeated READ delivered `43` from cache to `$7004`. |
| `$BFB6 RTI` | `$4354` | `$0400` | ProDOS supplied zero at `$7006`. The hole has no data sector. |

At `$4342`, **Show cache source** goes straight to the earlier READ in
MLI history. Its sector buttons open the current disk at the two
halves of block 257.

Compare this with the longer READ at `$411A` in **Leave a hole**.
That call requested all 512 bytes of block 257. The driver delivered
the sectors straight into `$7004` and `$7104` in the caller's buffer.

To see what becomes of the two blocks holding `ABCD`, keep the exported
disk and try [Replacing a file under ProDOS](prodos-replacement.md).

## Monitor program

The laboratory types the commands below through the Apple II keyboard.
It strips the comments and sends Return after each line. The first two
Monitor moves copy overlapping ranges forward to repeat a pattern.
The lists and code follow. Start at `$4000` to create and edit the file
or at `$4300` to read the saved file.

```monitor
6000:AA 55
6002<6000.63FDM
6900:4F 4B 41 42 43 44 21
7000:EE
7001<7000.760EM

4200:12 2F 50 52 4F 44 4F 53 2E 32 2E  ; SIDE path
420B:34 2E 33 2F 53 49 44 45 00
4214:19 2F 50 52 4F 44 4F 53 2E 32 2E  ; RANDOM.DATA path
421F:34 2E 33 2F 52 41 4E 44 4F 4D 2E
422A:44 41 54 41 00 00
4230:07 00 42 C3 06 00 69 01 00 00 00  ; CREATE SIDE, BIN at $6900
423B:00
423C:07 14 42 C3 06 00 60 01 00 00 00  ; CREATE RANDOM.DATA, BIN at $6000
4247:00
4248:03 00 42 00 80 00                 ; OPEN SIDE, buffer $8000
424E:03 14 42 00 84 00                 ; OPEN RANDOM.DATA, buffer $8400
4254:04 00 00 69 02 00 00 00           ; WRITE OK
425C:02 00 00 00 00                    ; GET_MARK for SIDE
4261:01 00                             ; CLOSE SIDE
4263:01 00                             ; FLUSH or CLOSE RANDOM.DATA
4265:02 00 00 04 00                    ; SET_EOF $0400
426A:04 00 00 60 00 04 00 00           ; WRITE $0400 bytes
4272:02 00 FE 01 00                    ; SET_MARK $01FE
4277:02 00 00 00 00                    ; GET_MARK for RANDOM.DATA
427C:04 00 00 70 04 00 00 00           ; READ four bytes to $7000
4284:04 00 02 69 04 00 00 00           ; WRITE ABCD from $6902
428C:02 00 00 08 00                    ; SET_MARK $0800
4291:02 00 01 08 00                    ; SET_EOF $0801
4296:04 00 06 69 01 00 00 00           ; WRITE ! from $6906
429E:02 00 FC 01 00                    ; SET_MARK $01FC
42A3:04 00 00 70 10 06 00 00           ; READ up to $0610 bytes to $7000
42AB:02 00 00 00 00                    ; GET_EOF

42B1:02 00 00 02 00                    ; SET_MARK $0200
42B6:04 00 04 70 02 00 00 00           ; READ two bytes to $7004
42BE:02 00 00 04 00                    ; SET_MARK $0400
42C3:04 00 06 70 02 00 00 00           ; READ two bytes to $7006

4300:20 00 BF C8 4E 42 90 01 60        ; OPEN existing RANDOM.DATA
4309:AD 53 42 8D 73 42 8D 7D 42        ; Copy reference into each list
4312:8D B2 42 8D B7 42 8D BF 42
431B:8D C4 42 8D 64 42
4321:20 00 BF CE 72 42 90 01 60        ; SET_MARK $01FE
432A:20 00 BF CA 7C 42 90 01 60        ; READ ABCD, crossing into block 257
4333:20 00 BF CE B1 42 90 01 60        ; SET_MARK $0200
433C:20 00 BF CA B6 42 90 01 60        ; READ CD again
4345:20 00 BF CE BE 42 90 01 60        ; SET_MARK $0400
434E:20 00 BF CA C3 42 90 01 60        ; READ the first two bytes of the gap
4357:20 00 BF CC 63 42 90 01 60        ; CLOSE RANDOM.DATA
4360:4C D0 03                          ; Warm start

4000:20 00 BF C0 30 42 90 01 60        ; CREATE SIDE, BIN at $6900
4009:20 00 BF C0 3C 42 90 01 60        ; CREATE RANDOM.DATA, BIN at $6000
4012:20 00 BF C8 48 42 90 01 60        ; OPEN SIDE, buffer $8000
401B:AD 4D 42 8D 55 42 8D 5D 42        ; Copy reference
4024:8D 62 42                          ; Fill lists
4027:20 00 BF C8 4E 42 90 01 60        ; OPEN RANDOM.DATA, buffer $8400
4030:AD 53 42 8D 64 42 8D 66 42        ; Copy reference
4039:8D 6B 42 8D 73 42 8D 78 42        ; Fill lists
4042:8D 7D 42 8D 85 42 8D 8D 42        ; Fill lists
404B:8D 92 42 8D 97 42 8D 9F 42        ; Fill lists
4054:8D A4 42 8D AC 42                 ; Fill lists

405A:20 00 BF CB 54 42 90 01 60        ; WRITE OK
4063:20 00 BF D0 65 42 90 01 60        ; SET_EOF $0400
406C:20 00 BF CB 6A 42 90 01 60        ; WRITE $0400 bytes
4075:20 00 BF CD 63 42 90 01 60        ; FLUSH RANDOM.DATA

407E:20 00 BF CE 72 42 90 01 60        ; SET_MARK $01FE
4087:20 00 BF CF 77 42 90 01 60        ; GET_MARK for RANDOM.DATA
4090:20 00 BF CA 7C 42 90 01 60        ; READ four bytes to $7000
4099:20 00 BF CE 72 42 90 01 60        ; SET_MARK $01FE
40A2:20 00 BF CB 84 42 90 01 60        ; WRITE ABCD from $6902
40AB:20 00 BF CF 77 42 90 01 60        ; GET_MARK for RANDOM.DATA
40B4:20 00 BF CF 5C 42 90 01 60        ; GET_MARK for SIDE
40BD:20 00 BF CD 63 42 90 01 60        ; FLUSH RANDOM.DATA

40C6:20 00 BF CE 8C 42 B0 01 60        ; SET_MARK $0800 (expect failure)
40CF:8D B0 42                          ; Save error
40D2:20 00 BF CF 77 42 90 01 60        ; GET_MARK for RANDOM.DATA
40DB:20 00 BF D0 91 42 90 01 60        ; SET_EOF $0801
40E4:20 00 BF D1 AB 42 90 01 60        ; GET_EOF
40ED:20 00 BF CE 8C 42 90 01 60        ; SET_MARK $0800
40F6:20 00 BF CB 96 42 90 01 60        ; WRITE ! from $6906
40FF:20 00 BF CF 77 42 90 01 60        ; GET_MARK for RANDOM.DATA
4108:20 00 BF CD 63 42 90 01 60        ; FLUSH RANDOM.DATA

4111:20 00 BF CE 9E 42 90 01 60        ; SET_MARK $01FC
411A:20 00 BF CA A3 42 90 01 60        ; READ up to $0610 bytes to $7000
4123:20 00 BF CC 63 42 90 01 60        ; CLOSE RANDOM.DATA
412C:20 00 BF CF 5C 42 90 01 60        ; GET_MARK for SIDE
4135:20 00 BF CC 61 42 90 01 60        ; CLOSE SIDE
413E:4C D0 03                          ; Warm start
```

## Acceptance record

[Apple2js](https://github.com/whscullin/apple2js/tree/ee0aed25f73c69d0245e86a2a5fccb3324c3056c)
ran the listing on a separate writable copy of the original ProDOS
2.4.3 disk. It returned the same `$4D` for the failed seek, the same
`$0202` mark afterwards and the same short read. All 143,360 bytes
matched both laboratory exports. A separate run in DOS sector order
also matched. Apple2js then cold-booted the replay export, loaded all
2,049 bytes of RANDOM.DATA and recovered SIDE.

The [native test](../../tests/site/apple2-prodos.test.ts) uses the same
listing and walkthrough stops. It compares the final machine state
after both the uninterrupted run and the restored write, including the
remaining 27 sector commits. Set `APPLE2_ROM` and `APPLE2_PRODOS` as
in the [BASIC.SYSTEM guide](prodos-apple2.md#acceptance-record) and run
`node --test dist/tests/site/apple2-prodos.test.js` after `npm run build`.
The SHA-256 digests identify the block-order export, the independent
DOS-order image and the complete logical contents of RANDOM.DATA.

```json
{
  "saved": "fc5cd8e90c0e22499dcd2d9cee52b2e6ab4908c1d82854448ae283b53b2cf2fa",
  "apple2js": "7754af649dff89b0c8597565532e5d81d5db4796888209cf79077e928882a785",
  "payload": "faae5f9bb653f1e8a6feab56af033e0339a045dd2e725b6412187fb963d8b2a4",
  "stops": {
    "volume": {
      "diskOffset": 2820,
      "bytes": [252, 80, 82, 79, 68, 79, 83, 46, 50, 46, 52, 46, 51]
    },
    "keyboard": { "address": 64795, "bytes": [230, 78, 208], "space": "rom" },
    "commit": { "address": 54751, "bytes": [189, 142, 192], "space": "lc-bank1" },
    "returned": { "address": 48776, "bytes": [176, 1, 96] },
    "read": { "address": 48770, "bytes": [32, 0, 191, 202, 213, 190] },
    "createSide": { "address": 16384, "bytes": [32, 0, 191, 192, 48, 66] },
    "twoOpen": { "address": 16429, "bytes": [144, 1, 96] },
    "baseWritten": { "address": 16507, "bytes": [144, 1, 96] },
    "position": { "address": 16525, "bytes": [144, 1, 96] },
    "original": { "address": 16534, "bytes": [144, 1, 96] },
    "patch": { "address": 16546, "bytes": [32, 0, 191, 203, 132, 66] },
    "writing": { "address": 54628, "bytes": [185, 0, 133, 200, 208, 233], "space": "lc-bank1" },
    "buffered": { "address": 16552, "bytes": [144, 1, 96] },
    "twoMarks": { "address": 16570, "bytes": [144, 1, 96] },
    "published": { "address": 16579, "bytes": [144, 1, 96] },
    "rejected": { "address": 16588, "bytes": [176, 1, 96] },
    "unchanged": { "address": 16600, "bytes": [144, 1, 96] },
    "extended": { "address": 16618, "bytes": [144, 1, 96] },
    "retry": { "address": 16627, "bytes": [144, 1, 96] },
    "newEnd": { "address": 16645, "bytes": [144, 1, 96] },
    "saved": { "address": 16654, "bytes": [144, 1, 96] },
    "shortRead": { "address": 16672, "bytes": [144, 1, 96] },
    "oneOpen": { "address": 16690, "bytes": [144, 1, 96] },
    "closed": { "address": 16699, "bytes": [144, 1, 96] },
    "savedPair": { "diskOffset": 134400, "bytes": [67, 68] },
    "across": { "address": 17194, "bytes": [32, 0, 191, 202, 124, 66] },
    "firstHalf": { "address": 53284, "space": "lc-bank1", "bytes": [104, 176, 9] },
    "secondHalf": { "address": 53294, "space": "lc-bank1", "bytes": [198, 69, 173] },
    "firstReturn": { "address": 17200, "bytes": [144, 1, 96] },
    "secondReturn": { "address": 17218, "bytes": [144, 1, 96] },
    "holeReturn": { "address": 17236, "bytes": [144, 1, 96] },
    "readClose": { "address": 17245, "bytes": [144, 1, 96] }
  },
  "walkthroughs": [
    {
      "id": "prodos-random",
      "title": "ProDOS · Edit across two blocks",
      "setup": "Begin after Boot BASIC.SYSTEM on an untouched writable ProDOS_2_4_3.po. Disable other stops. The Monitor enters the listing from the random-access guide.",
      "requires": [
        "stops.volume"
      ],
      "steps": [
        {
          "stop": "stops.keyboard",
          "title": "Enter the Monitor",
          "prepare": "Send CALL -151 at the Applesoft prompt.",
          "observe": "The asterisk is the Monitor prompt.",
          "inspect": [
            { "label": "Prompt", "address": 1664, "space": "ram" }
          ],
          "when": [
            { "address": 1664, "bytes": [170] }
          ],
          "limit": 6000000,
          "key": "CALL -151\n"
        },
        {
          "stop": "stops.keyboard",
          "title": "Enter the direct MLI program",
          "prepare": "Let the Monitor deposit the program, lists and test data.",
          "observe": "The code starts at $4000. The paths start at $4200. AA 55 fills two blocks and OK ABCD ! supplies the small writes.",
          "inspect": [
            { "label": "Program", "address": 16384, "space": "ram" },
            { "label": "Paths", "address": 16896, "space": "ram" },
            { "label": "New bytes", "address": 26882, "space": "ram" }
          ],
          "when": [
            { "address": 16384, "bytes": [32, 0, 191, 192, 48, 66] },
            { "address": 26880, "bytes": [79, 75] },
            { "address": 16702, "bytes": [76, 208, 3] }
          ],
          "limit": 6000000,
          "monitor": true
        },
        {
          "stop": "stops.createSide",
          "title": "Call ProDOS directly",
          "prepare": "Send 4000G.",
          "observe": "The next JSR $BF00 is followed by C0 and 30 42. The first CREATE uses the list at $4230. Compare Caller in MLI after the call.",
          "inspect": [
            { "label": "Code", "address": 16384, "space": "ram" },
            { "label": "CREATE list", "address": 16944, "space": "ram" },
            { "label": "Path", "address": 16896, "space": "ram" }
          ],
          "when": [
            { "address": 16702, "bytes": [76, 208, 3] }
          ],
          "limit": 6000000,
          "key": "4000G\n"
        },
        {
          "stop": "stops.twoOpen",
          "title": "Keep two files open",
          "prepare": "Continue through both OPEN calls.",
          "observe": "The last bytes of the two lists hold references 1 and 2. Compare the $8000 and $8400 buffers in MLI. The program copies the returned references into later calls.",
          "inspect": [
            { "label": "SIDE list", "address": 16968, "space": "ram" },
            { "label": "RANDOM.DATA list", "address": 16974, "space": "ram" },
            { "label": "SIDE buffer", "address": 32768, "space": "ram" },
            { "label": "Data buffer", "address": 33792, "space": "ram" }
          ],
          "when": [
            { "address": 16973, "bytes": [1] },
            { "address": 16979, "bytes": [2] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.baseWritten",
          "title": "Flush just the second file",
          "prepare": "Continue to the first FLUSH return.",
          "observe": "RANDOM.DATA has 1,024 alternating bytes in blocks 255 and 257. SIDE still holds OK at $8000. FLUSH has left both files open.",
          "inspect": [
            { "label": "End of first block", "address": 511, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" },
            { "label": "Start of second", "address": 512, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" },
            { "label": "SIDE buffer", "address": 32768, "space": "ram" }
          ],
          "when": [
            { "address": 32768, "bytes": [79, 75] },
            { "address": 17008, "bytes": [0, 4] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.position",
          "title": "Seek to byte 510",
          "prepare": "Run SET_MARK and GET_MARK.",
          "observe": "FE 01 00 is a three-byte mark. Only two bytes remain in this block.",
          "inspect": [
            { "label": "Data mark", "address": 17017, "space": "ram" },
            { "label": "First byte", "address": 510, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" }
          ],
          "when": [
            { "address": 17017, "bytes": [254, 1, 0] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.original",
          "title": "Read across the boundary",
          "prepare": "Continue to the four-byte READ return.",
          "observe": "The caller received AA 55 from each block. Follow Cache source · SET_MARK $407E in MLI to see which pair was already in RAM. READ advanced the mark to $0202.",
          "inspect": [
            { "label": "Original pair", "address": 28672, "space": "ram" },
            { "label": "First pair", "address": 510, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" },
            { "label": "Second pair", "address": 512, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" }
          ],
          "when": [
            { "address": 28672, "bytes": [170, 85, 170, 85] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.patch",
          "title": "Overwrite four bytes",
          "prepare": "Continue through the second SET_MARK.",
          "observe": "The next WRITE takes 41 42 43 44 from $6902. Look for AB in the first block and CD in the next.",
          "inspect": [
            { "label": "New bytes", "address": 26882, "space": "ram" },
            { "label": "WRITE list", "address": 17028, "space": "ram" }
          ],
          "when": [
            { "address": 17028, "bytes": [4, 2, 2, 105, 4, 0] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.writing",
          "title": "Checkpoint during the overwrite",
          "prepare": "Run to the second sector of block 255.",
          "observe": "Save a state named Mid-edit. Disk II has shifted 100 bytes at T31 S15. The final two bytes at $85FE are AB. MLI shows both references and the active WRITE on #2.",
          "inspect": [
            { "label": "AB in driver", "address": 34302, "space": "ram" },
            { "label": "New bytes", "address": 26882, "space": "ram" },
            { "label": "SIDE record", "address": 55296, "space": "lc-bank1" },
            { "label": "RANDOM.DATA record", "address": 55328, "space": "lc-bank1" }
          ],
          "when": [
            { "address": 66, "bytes": [2, 96, 0, 133, 255, 0] },
            { "address": 34302, "bytes": [65, 66] }
          ],
          "limit": 6000000,
          "shifted": 100
        },
        {
          "stop": "stops.commit",
          "title": "Commit AB",
          "prepare": "Continue to the end of the field.",
          "observe": "Step once or continue to the next checkpoint. LDA $C08E,X commits the sector. The directory already identifies this block.",
          "inspect": [
            { "label": "AB in driver", "address": 34302, "space": "ram" },
            { "label": "File position", "address": 510, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" }
          ],
          "when": [
            { "address": 66, "bytes": [2, 96, 0, 133, 255, 0] },
            { "address": 34302, "bytes": [65, 66] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.buffered",
          "title": "Find CD in the buffer",
          "prepare": "Continue to the WRITE return.",
          "observe": "In MLI, compare the two ranges at WRITE return. Block 255 holds 41 42. Block 257 still holds AA 55. Follow Buffer $8400 to see 43 44.",
          "inspect": [
            { "label": "AB on disk", "address": 510, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" },
            { "label": "Old pair", "address": 512, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" },
            { "label": "Buffered CD", "address": 33792, "space": "ram" }
          ],
          "when": [
            { "address": 33792, "bytes": [67, 68, 170, 85] },
            { "address": 17034, "bytes": [4, 0] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.twoMarks",
          "title": "Compare the two marks",
          "prepare": "Run both GET_MARK calls.",
          "observe": "SIDE is still at $0002. RANDOM.DATA is at $0202. Neither seek moved the other file.",
          "inspect": [
            { "label": "SIDE mark", "address": 16990, "space": "ram" },
            { "label": "Data mark", "address": 17017, "space": "ram" }
          ],
          "when": [
            { "address": 17017, "bytes": [2, 2, 0] },
            { "address": 16990, "bytes": [2, 0, 0] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.commit",
          "title": "Follow CD through FLUSH",
          "prepare": "Continue into FLUSH on reference 2.",
          "observe": "The first sector of block 257 is T32 S13. It begins with CD. The caller finished WRITE before this sector reached the disk.",
          "inspect": [
            { "label": "Buffered CD", "address": 33792, "space": "ram" },
            { "label": "SIDE record", "address": 55296, "space": "lc-bank1" },
            { "label": "RANDOM.DATA record", "address": 55328, "space": "lc-bank1" }
          ],
          "when": [
            { "address": 66, "bytes": [2, 96, 0, 132, 1, 1] },
            { "address": 33792, "bytes": [67, 68, 170, 85] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.published",
          "title": "Compare both pairs",
          "prepare": "Run to the FLUSH return.",
          "observe": "Reselect WRITE at $40A2 in MLI. Block 257 held AA 55 at return and holds 43 44 now. Restore Mid-edit to replay the first commit, or continue with ProDOS · Leave a hole.",
          "inspect": [
            { "label": "AB on disk", "address": 510, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" },
            { "label": "CD on disk", "address": 512, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" },
            { "label": "New bytes", "address": 26882, "space": "ram" }
          ],
          "when": [
            { "address": 17017, "bytes": [2, 2, 0] }
          ],
          "limit": 6000000
        }
      ]
    },
    {
      "id": "prodos-sparse",
      "title": "ProDOS · Leave a hole",
      "setup": "Continue at Compare both pairs. Follow the rejected seek, extend the file, and inspect the gap. This tour ends with both files closed.",
      "requires": [
        "stops.volume"
      ],
      "steps": [
        {
          "stop": "stops.rejected",
          "title": "Try to seek past EOF",
          "prepare": "Run SET_MARK with $0800.",
          "observe": "ProDOS returns carry set and A = $4D. The file is only $0400 bytes long. Here BCS skips RTS because the error is expected.",
          "inspect": [
            { "label": "Requested mark", "address": 17038, "space": "ram" },
            { "label": "Error branch", "address": 16588, "space": "ram" }
          ],
          "when": [
            { "address": 17038, "bytes": [0, 8, 0] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.unchanged",
          "title": "Check the rejected seek",
          "prepare": "Let the program store the error and call GET_MARK.",
          "observe": "$42B0 holds $4D. The mark is still $0202.",
          "inspect": [
            { "label": "Saved error", "address": 17072, "space": "ram" },
            { "label": "Data mark", "address": 17017, "space": "ram" }
          ],
          "when": [
            { "address": 17072, "bytes": [77] },
            { "address": 17017, "bytes": [2, 2, 0] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.extended",
          "title": "Extend the logical file",
          "prepare": "Run SET_EOF followed by GET_EOF.",
          "observe": "The open length is $0801 (2,049 bytes). Compare it with the older directory length. No caller data was written into the gap.",
          "inspect": [
            { "label": "Returned length", "address": 17069, "space": "ram" }
          ],
          "when": [
            { "address": 17069, "bytes": [1, 8, 0] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.retry",
          "title": "Repeat the same seek",
          "prepare": "Run SET_MARK again.",
          "observe": "The same list at $428C now succeeds. The mark is $0800, one byte before the new EOF.",
          "inspect": [
            { "label": "Requested mark", "address": 17038, "space": "ram" },
            { "label": "Tail byte", "address": 26886, "space": "ram" }
          ],
          "when": [
            { "address": 17072, "bytes": [77] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.newEnd",
          "title": "Write an exclamation mark",
          "prepare": "Continue through WRITE and GET_MARK.",
          "observe": "The mark is $0801. Pointer 4 is 02 01, block 258. Pointers 2 and 3 are zero in both pages. Select WRITE in MLI.",
          "inspect": [
            { "label": "Low pointers", "address": 34304, "space": "ram" },
            { "label": "High pointers", "address": 34560, "space": "ram" },
            { "label": "Buffered !", "address": 33792, "space": "ram" }
          ],
          "when": [
            { "address": 17017, "bytes": [1, 8, 0] },
            { "address": 34304, "bytes": [255, 1, 0, 0, 2] },
            { "address": 34560, "bytes": [0, 1, 0, 0, 1] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.commit",
          "title": "Flush the last byte",
          "prepare": "Run to the first sector of block 258.",
          "observe": "The driver is about to commit $21 from $8400 to T32 S11. The on-disk length still ends before the new byte.",
          "inspect": [
            { "label": "Buffered !", "address": 33792, "space": "ram" },
            { "label": "SIDE record", "address": 55296, "space": "lc-bank1" },
            { "label": "RANDOM.DATA record", "address": 55328, "space": "lc-bank1" }
          ],
          "when": [
            { "address": 66, "bytes": [2, 96, 0, 132, 2, 1] },
            { "address": 33792, "bytes": [33] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.saved",
          "title": "Inspect the sparse sapling",
          "prepare": "Continue to the return from FLUSH.",
          "observe": "Five logical blocks use only three data blocks and one index. Enter 0400 in Disk’s file offset field to find the first zero pointer.",
          "inspect": [
            { "label": "Final byte", "address": 2048, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" },
            { "label": "Low pointers", "address": 34304, "space": "ram" },
            { "label": "High pointers", "address": 34560, "space": "ram" }
          ],
          "when": [
            { "address": 17017, "bytes": [1, 8, 0] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.shortRead",
          "title": "Read through both holes",
          "prepare": "Run a READ of $0610 bytes from offset $01FC.",
          "observe": "READ returned $0605 bytes. Follow the two zero pointers in MLI and check 21 EE at $7604. Reselect WRITE at $40F6 to see how block 258 went from pending to published.",
          "inspect": [
            { "label": "ABCD", "address": 28674, "space": "ram" },
            { "label": "First hole", "address": 29188, "space": "ram" },
            { "label": "Second hole", "address": 29700, "space": "ram" },
            { "label": "End and sentinel", "address": 30212, "space": "ram" }
          ],
          "when": [
            { "address": 17065, "bytes": [5, 6] },
            { "address": 28674, "bytes": [65, 66, 67, 68] },
            { "address": 30212, "bytes": [33, 238] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.oneOpen",
          "title": "Close only RANDOM.DATA",
          "prepare": "Run CLOSE #2 and GET_MARK #1.",
          "observe": "The only remaining file is SIDE. Its mark is still 2 and OK remains in its buffer.",
          "inspect": [
            { "label": "SIDE mark", "address": 16990, "space": "ram" },
            { "label": "SIDE buffer", "address": 32768, "space": "ram" }
          ],
          "when": [
            { "address": 16990, "bytes": [2, 0, 0] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.closed",
          "title": "Export both files",
          "prepare": "Continue to the final CLOSE return.",
          "observe": "The open list is empty. Export the .po and repeat Boot BASIC.SYSTEM from a fresh boot with the export read-only. Choose ProDOS · Reload the sparse file.",
          "inspect": [
            { "label": "SIDE", "address": 0, "space": "prodos", "file": "/PRODOS.2.4.3/SIDE" },
            { "label": "AB", "address": 510, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" },
            { "label": "CD", "address": 512, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" },
            { "label": "!", "address": 2048, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" }
          ],
          "when": [
            { "address": 30212, "bytes": [33, 238] },
            { "address": 17072, "bytes": [77] }
          ],
          "limit": 6000000
        }
      ]
    },
    {
      "id": "prodos-reread",
      "title": "ProDOS · Reload the sparse file",
      "setup": "Fresh boot the exported .po read-only. Finish Boot BASIC.SYSTEM. The first steps fill the destination with EE so untouched RAM is easy to recognize.",
      "requires": [
        "stops.volume"
      ],
      "steps": [
        {
          "stop": "stops.keyboard",
          "title": "Enter the Monitor",
          "prepare": "Send CALL -151 at the Applesoft prompt.",
          "observe": "The asterisk is the Monitor prompt.",
          "inspect": [
            { "label": "Prompt", "address": 1664, "space": "ram" }
          ],
          "when": [
            { "address": 1664, "bytes": [170] }
          ],
          "limit": 6000000,
          "key": "CALL -151\n"
        },
        {
          "stop": "stops.keyboard",
          "title": "Set the first sentinel",
          "prepare": "Enter EE at $6000.",
          "observe": "The next Monitor move will repeat this byte.",
          "inspect": [
            { "label": "First sentinel", "address": 24576, "space": "ram" }
          ],
          "when": [
            { "address": 24576, "bytes": [238] }
          ],
          "limit": 6000000,
          "key": "6000:EE\n"
        },
        {
          "stop": "stops.keyboard",
          "title": "Fill the destination",
          "prepare": "Repeat the sentinel through $6900.",
          "observe": "The two hole destinations and the byte just past EOF now contain EE.",
          "inspect": [
            { "label": "First hole", "address": 25600, "space": "ram" },
            { "label": "End", "address": 26624, "space": "ram" }
          ],
          "when": [
            { "address": 26624, "bytes": [238, 238] }
          ],
          "limit": 6000000,
          "key": "6001<6000.6900M\n"
        },
        {
          "stop": "stops.keyboard",
          "title": "Warm start BASIC.SYSTEM",
          "prepare": "Send 3D0G.",
          "observe": "The Applesoft prompt is back. Leave the sentinel bytes in place.",
          "inspect": [
            { "label": "Prompt", "address": 1064, "space": "ram" }
          ],
          "when": [
            { "address": 1064, "bytes": [221] },
            { "address": 26624, "bytes": [238, 238] }
          ],
          "limit": 6000000,
          "key": "3D0G\n"
        },
        {
          "stop": "stops.returned",
          "title": "Load all 2,049 bytes",
          "prepare": "Send BLOAD RANDOM.DATA.",
          "observe": "READ filled $6400–$67FF with zeros. $6800 holds 21 and $6801 still holds EE. The two sparse rows in MLI link to zero pointers.",
          "inspect": [
            { "label": "ABCD", "address": 25086, "space": "ram" },
            { "label": "First hole", "address": 25600, "space": "ram" },
            { "label": "Second hole", "address": 26112, "space": "ram" },
            { "label": "End", "address": 26624, "space": "ram" }
          ],
          "when": [
            { "address": 48853, "bytes": [4, 1, 0, 96, 1, 8, 1, 8] },
            { "address": 26624, "bytes": [33, 238] }
          ],
          "limit": 6000000,
          "key": "BLOAD RANDOM.DATA\n"
        },
        {
          "stop": "stops.keyboard",
          "title": "Finish BLOAD",
          "prepare": "Wait for the prompt.",
          "observe": "Compare the overwritten range in RAM against blocks 255 and 257.",
          "inspect": [
            { "label": "ABCD", "address": 25086, "space": "ram" },
            { "label": "AB", "address": 510, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" },
            { "label": "CD", "address": 512, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" }
          ],
          "when": [
            { "address": 1192, "bytes": [221] },
            { "address": 25086, "bytes": [65, 66, 67, 68] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.keyboard",
          "title": "Reload SIDE",
          "prepare": "Send BLOAD SIDE.",
          "observe": "The bytes 4F 4B at $6900 spell OK. Both files survived independently.",
          "inspect": [
            { "label": "OK", "address": 26880, "space": "ram" },
            { "label": "SIDE", "address": 0, "space": "prodos", "file": "/PRODOS.2.4.3/SIDE" }
          ],
          "when": [
            { "address": 26880, "bytes": [79, 75] },
            { "address": 1320, "bytes": [221] }
          ],
          "limit": 6000000,
          "key": "BLOAD SIDE\n"
        }
      ]
    },
    {
      "id": "prodos-cache",
      "title": "ProDOS · Read the same byte twice",
      "setup": "Boot the exported RANDOM.DATA disk read-only and finish Boot BASIC.SYSTEM. Leave other stops off until you save the first checkpoint.",
      "requires": ["stops.volume", "stops.savedPair"],
      "steps": [
        {
          "stop": "stops.keyboard",
          "title": "Return to the Monitor",
          "prepare": "Send CALL -151 at the Applesoft prompt.",
          "observe": "The asterisk is the Monitor prompt.",
          "inspect": [{ "label": "Prompt", "address": 1664, "space": "ram" }],
          "when": [{ "address": 1664, "bytes": [170] }],
          "limit": 6000000,
          "key": "CALL -151\n"
        },
        {
          "stop": "stops.keyboard",
          "title": "Prepare the read experiment",
          "prepare": "Enter the shared Monitor listing.",
          "observe": "This time we will start at $4300. The destination at $7000 is full of EE.",
          "inspect": [{ "label": "Read program", "address": 17152, "space": "ram" }],
          "when": [
            { "address": 17152, "bytes": [32, 0, 191, 200, 78, 66] },
            { "address": 16702, "bytes": [76, 208, 3] }
          ],
          "limit": 6000000,
          "monitor": true
        },
        {
          "stop": "stops.across",
          "title": "Before the first READ",
          "prepare": "Send 4300G to open RANDOM.DATA and seek to $01FE.",
          "observe": "OPEN has brought block 255 into the buffer. Save a checkpoint named Before READ. File offset $0200 is in the next block.",
          "inspect": [
            { "label": "AB in cache", "address": 34302, "space": "ram" },
            { "label": "C on disk", "address": 512, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" }
          ],
          "when": [
            { "address": 34302, "bytes": [65, 66] },
            { "address": 28672, "bytes": [238, 238, 238, 238] }
          ],
          "limit": 6000000,
          "key": "4300G\n"
        },
        {
          "stop": "stops.firstHalf",
          "title": "Halfway through block 257",
          "prepare": "Follow the first sector return from $D0F3.",
          "observe": "Save a checkpoint named Half a block. T32 S13 has delivered CD to $8400. The caller has AB but still sees EE EE at $7002.",
          "inspect": [
            { "label": "Driver request", "address": 66, "space": "ram" },
            { "label": "First sector", "address": 33792, "space": "ram" },
            { "label": "Caller", "address": 28672, "space": "ram" }
          ],
          "when": [
            { "address": 66, "bytes": [1, 96, 0, 132, 1, 1] },
            { "address": 28672, "bytes": [65, 66, 238, 238] },
            { "address": 33792, "bytes": [67, 68] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.secondHalf",
          "title": "Complete the block",
          "prepare": "Wait for the other sector.",
          "observe": "T32 S12 has arrived at $8500. The caller is still waiting for CD.",
          "inspect": [{ "label": "Second sector", "address": 34048, "space": "ram" }],
          "when": [
            { "address": 66, "bytes": [1, 96, 0, 133, 1, 1] },
            { "address": 28674, "bytes": [238, 238] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.firstReturn",
          "title": "Deliver ABCD",
          "prepare": "Continue to the MLI return.",
          "observe": "In MLI, follow Cache source · OPEN $4300 for AB, then Replaced by READ $432A to see how CD arrived in the same buffer.",
          "inspect": [{ "label": "ABCD", "address": 28672, "space": "ram" }],
          "when": [{ "address": 28672, "bytes": [65, 66, 67, 68, 238, 238] }],
          "limit": 6000000
        },
        {
          "stop": "stops.secondReturn",
          "title": "Read CD again",
          "prepare": "Seek back two bytes and repeat the read.",
          "observe": "CD arrives at $7004 from $8400. Follow Cache source · READ $432A back to T32 S13. The sector trace has not grown.",
          "inspect": [{ "label": "Second CD", "address": 28676, "space": "ram" }],
          "when": [{ "address": 28676, "bytes": [67, 68, 238, 238] }],
          "limit": 6000000
        },
        {
          "stop": "stops.holeReturn",
          "title": "Read two sparse zeros",
          "prepare": "Seek to $0400 and read two bytes.",
          "observe": "The two EE bytes become zeros. Select $432A in MLI and follow Replaced by SET_MARK $4345. The hole cleared the buffer without a sector read.",
          "inspect": [{ "label": "Zeros", "address": 28678, "space": "ram" }],
          "when": [{ "address": 28672, "bytes": [65, 66, 67, 68, 67, 68, 0, 0, 238] }],
          "limit": 6000000
        },
        {
          "stop": "stops.readClose",
          "title": "Close the file",
          "prepare": "Finish CLOSE.",
          "observe": "Select the three READs in MLI. The evidence survives CLOSE. Restore Half a block and continue from Complete the block to replay the transfer.",
          "inspect": [{ "label": "Result", "address": 28672, "space": "ram" }],
          "when": [{ "address": 28672, "bytes": [65, 66, 67, 68, 67, 68, 0, 0] }],
          "limit": 6000000
        }
      ]
    }
  ]
}
```
