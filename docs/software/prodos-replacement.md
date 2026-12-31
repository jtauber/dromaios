# Replacing a file under ProDOS

At the start of this experiment, asking for byte 512 of `RANDOM.DATA`
takes us to block 257. At the end, `RANDOM.DATA` is too short to have a
byte 512. The old directory slot, the old index and all three old data
blocks belong to a third file. Which one should the debugger follow?

## Start with the sparse file

Use the disk you exported at the end of
[Random access with ProDOS](prodos-random-access.md#leave-a-hole).
Keep the original export. The program below **deletes the original file
on the working copy**. In **Disk** choose **Fresh boot** and **Insert
writable copy**. Complete [Boot BASIC.SYSTEM](prodos-apple2.md#start-basicsystem).
Leave other stops off and choose **Unlimited**.

Select **ProDOS · Replace RANDOM.DATA** in **Walkthrough**. The first
two steps enter the Monitor and type the [program](#monitor-program).
The third sends `4400G`. Save a checkpoint called **Before replacement**
at `$442D`. The program has created `NEW.DATA` and closed it.

| Name | Slot in directory block 3 | Key | Length | Data blocks in file order |
| --- | --- | --- | --- | --- |
| `SIDE` | `+$0C7` | 254 | 2 | 254 |
| `RANDOM.DATA` | `+$0EE` | 256 | 2,049 | 255, 257, hole, hole, 258 |
| `NEW.DATA` | `+$115` | 259 | 4 | 259 |

Choose **Original CD** to open the two bytes at the start of block 257.
They are the second half of the `ABCD` edit. **NEW!** opens the replacement
bytes at the start of block 259.

## Why two renames?

Follow the next three steps in **MLI**. Both path links point into the
program's four length-prefixed strings at `$4600`. The first `RENAME` tries
to give `NEW.DATA` an occupied name. ProDOS returns with carry set and
`$47` in A. The program stores that error at `$468D`. No disk sector changed.

The program moves `RANDOM.DATA` aside as `OLD.DATA`. There is now a short
interval in which neither entry is called `RANDOM.DATA`. The same parameter
list at `$4680` that failed a moment ago now succeeds. The new name points
to key 259. No file data had to move during either rename.

## Catch a deletion in progress

At **Deleting OLD.DATA**, save a second checkpoint. `DESTROY` has written
bitmap block 6 and the drive has shifted 100 encoded bytes of the next
sector. Compare `$DCEE` in the Language Card with block 3 at `+$0EE` on
disk. Both contain the letters `OLD.DATA`. In RAM the byte just before
the letters has changed from `$28` (sapling, eight letters) to `$00`
(deleted). The disk still has `$28`.

The Disk inspector can report an out-of-range block here. On this run
the two halves of the old index in block 256 have traded places. Reading
the first pointer through the old directory entry gives `$FF00` instead
of `$00FF`. The checkpoint keeps the ownership map from entry to
`DESTROY` so the debugger can still identify the blocks the file owned.

Let `DESTROY` finish. Follow **Block 257** from the MLI changes. It is
free, yet the bytes still read `43 44`. Follow **Bitmap 6 +$20**. In that
byte, bit 7 describes block 256 and bit 6 describes block 257. A set
bit means free.

`CREATE` now uses the old slot for `REUSE.DATA`. Its first block is 255.
As `WRITE` fills that block, ProDOS needs an index and another data
block. At the return from `WRITE`, the disk already holds `A5 5A` in
block 257. The bitmap marks it in use, but the directory still describes
an empty seedling. The lab calls this state **reserved**. Only after
`CLOSE` can a fresh reader follow the new index to all 1,025 bytes.

Try predicting which blocks will differ if you compare the two disk
images. Block 258 belonged to the old file at `+$0800`. It now belongs to
`REUSE.DATA` at `+$0400`. In both files that last block holds just `!`.
The drive wrote both sectors again during `CLOSE` and all 512 bytes
match the original. **Watch block** can catch a change of ownership
that a byte comparison would miss.

## Replay with two watches

Export the finished disk as a new `.po`. Restore **Before replacement**
and open **MLI → MLI stops**. Enter `/PRODOS.2.4.3/RANDOM.DATA` and choose
**Watch filename**. Enter `257` and choose **Watch block**. You can also
set both watches directly in **Disk** while looking at the original `CD`.

Use **Run** five times. Each stop is just after the return to the
program. Choose **Inspect ProDOS changes** to see the captured transition.
The slot, block and bitmap buttons open the current disk.

| PC | Returning call | Filename watch | Block 257 watch |
| --- | --- | --- | --- |
| `$443F` | `RENAME` | Original leaves the name | `RANDOM.DATA` → `OLD.DATA` |
| `$4448` | `RENAME` | Replacement takes the name | |
| `$4451` | `DESTROY` | | `OLD.DATA` → free |
| `$4475` | `WRITE` | | free → reserved |
| `$447E` | `CLOSE` | | reserved → `REUSE.DATA` at `+$0200` |

Restore **Deleting OLD.DATA**. The last three stops should repeat,
including the old owner at `$4451`. Export again at `$447E`. Both images
should match byte for byte.

## Interrupt a deletion

What would be on the disk if power failed during `DESTROY`? Start from
**Before replacement**. Turn off the two earlier watches. In **MLI →
MLI stops**, choose **Sector write**, **DESTROY $C1**, **All sectors**
and **Changed bytes only**. Enter `OLD.DATA` and choose **Add stop**.
Press **Run** once per row in the table below.

At each stop the instruction at `$D5DF` has switched the Disk II back
to read mode. The controller has accepted a complete sector. The PC
is `$D5E2` and `DESTROY` is still in progress. In **Execution** choose
**Export committed sectors** to save a separate image, then **Inspect
sector write** to see how it got there. The copy leaves the running
experiment intact. It models loss of power between sectors. A `.po`
file cannot describe a partially overwritten magnetic field.

**Captured sector** opens the bytes written at that moment. **Show MLI**
returns to the call. **Disk now** follows the same byte on the current
disk. Watch the difference on block 256, where each half is written
twice. **Stop on this write** remembers the position in this call's
write sequence, the sector and its role. To replay just one write,
disable the broad stop, restore **Before replacement** and press **Run**.

Each number below counts sector writes within `DESTROY`, starting at one.
The **Disk** panel labels sectors in DOS order. For example, block 256
occupies T32 S0 and T32 S14. The `.po` export places those two sectors
side by side at `$20000` and `$20100`. Offsets in the table are relative
to the start of each 512-byte block.

| Write | Block | Sector | Bytes changed | What happened after a fresh boot |
| --- | --- | --- | --- | --- |
| 1 | Index 256 | T32 S0 | `+$004` from `02` to `01` | READ succeeds. The last byte is `C`. |
| 2 | Index 256 | T32 S14 | `+$104` from `01` to `02` | READ returns `$27` after 2,048 bytes. |
| 3 | Index 256 | T32 S0 | `+$000` from `FF` to `00` | The first 512 bytes read as zeros. READ still fails at byte 2,049. |
| 4 | Index 256 | T32 S14 | `+$100` from `00` to `FF` | OPEN returns `$27` before READ. |
| 5 | Bitmap 6 | T0 S3 | `+$01F` from `00` to `01` and `+$020` from `0F` to `EF` | OPEN still fails. Blocks 255–258 are now free. |
| 7 | Directory 3 | T0 S9 | `+$0EE` from `28` to `00` | ProDOS stops before the launcher. |
| 9 | Directory 2 | T0 S11 | `+$025` from `14` to `13` | BASIC.SYSTEM boots again. GET_FILE_INFO returns `$46` for `OLD.DATA`. |

Writes 6, 8 and 10 repeat the existing bytes in the second halves.
To include those too, disable this stop and add one with **Changed
bytes only** cleared.

### Test each export

Choose **Fresh boot** and **Insert read-only** for each copy. For all
except write 7, complete **Boot BASIC.SYSTEM** and run **ProDOS · Test
the interrupted disk**. The first two loads still give `NEW!` and
`OK`. The third uses `BLOAD OLD.DATA,A$7000` to keep the replacement
at `$6000` intact. The walkthrough checks the end of the command in
the keyboard buffer at `$0211` before accepting a return to the prompt.

Why does the first export return a successful but wrong result? The
last pointer was `$0102`. Changing its low byte makes it `$0101`,
block 257. READ now takes its last byte from the start of `CD`.
Compare `$7200` with `$7800`. After the second write that pointer
becomes `$0201`, block 513 on a disk with only 280 blocks. The READ
parameter list records a partial transfer even though carry is set.

For **write 7**, choose **ProDOS · Boot with the wrong directory count**
at power-on. Block 3 no longer lists `OLD.DATA` but block 2 still
promises 20 entries. There are only 19. At `$0806` the lookup of
`ATINIT` has returned `$51`. The startup code handles an absent file
(`$46`), but this error sends it to the message `Unable to load ATInit
file` and a branch to itself at `$084C`. The payloads on blocks 254
and 259 are intact. Write 9 changes just one byte at image offset
`$0425`, the directory count, and restores booting.

## Cold boot

Mount either completed export read-only with **Fresh boot**. Complete
**Boot BASIC.SYSTEM** and select **ProDOS · Reload the replacement**.
BASIC.SYSTEM uses each binary file's saved load address.

| Command | What to look for at the return from READ |
| --- | --- |
| `BLOAD RANDOM.DATA` | `4E 45 57 21` spells `NEW!` at `$6000`. |
| `BLOAD REUSE.DATA` | `A5 5A` repeats 512 times from `$7000`. Block 257 begins at `$7200` and block 258 supplies `21` at `$7400`. |
| `BLOAD SIDE` | `4F 4B` spells `OK` at `$6900`, just as on the original disk. |

## Monitor program

The Monitor move starts two bytes beyond its source. Each pair copied
becomes the source of the next pair. The program uses a separate
four-page I/O buffer at `$8400` and copies each reference number out of
its OPEN list before writing or closing.

```monitor
4600:19 2F 50 52 4F 44 4F 53 2E 32 2E  ; /PRODOS.2.4.3/RANDOM.DATA
460B:34 2E 33 2F 52 41 4E 44 4F 4D 2E
4616:44 41 54 41
4620:16 2F 50 52 4F 44 4F 53 2E 32 2E  ; /PRODOS.2.4.3/NEW.DATA
462B:34 2E 33 2F 4E 45 57 2E 44 41 54
4636:41
4640:16 2F 50 52 4F 44 4F 53 2E 32 2E  ; /PRODOS.2.4.3/OLD.DATA
464B:34 2E 33 2F 4F 4C 44 2E 44 41 54
4656:41
4660:18 2F 50 52 4F 44 4F 53 2E 32 2E  ; /PRODOS.2.4.3/REUSE.DATA
466B:34 2E 33 2F 52 45 55 53 45 2E 44
4676:41 54 41

4680:02 20 46 00 46                    ; RENAME NEW.DATA to RANDOM.DATA
4685:02 00 46 40 46                    ; RENAME RANDOM.DATA to OLD.DATA
468A:01 40 46                          ; DESTROY OLD.DATA
4690:07 20 46 C3 06 00 60 01 00 00 00  ; CREATE NEW.DATA
469B:00
469C:03 20 46 00 84 00                 ; OPEN NEW.DATA
46A2:04 00 00 60 04 00 00 00           ; WRITE NEW!
46AA:01 00                             ; CLOSE
46B0:07 60 46 C3 06 00 70 01 00 00 00  ; CREATE REUSE.DATA
46BB:00
46BC:03 60 46 00 84 00                 ; OPEN REUSE.DATA
46C2:04 00 00 70 01 04 00 00           ; WRITE 1,025 bytes
46CA:01 00                             ; CLOSE

6000:4E 45 57 21                       ; Replacement
7000:A5 5A                             ; Repeat the pair 512 times
7002<7000.73FDM
7400:21                                ; Last byte

4400:20 00 BF C0 90 46 90 01 60        ; CREATE NEW.DATA
4409:20 00 BF C8 9C 46 90 01 60        ; OPEN
4412:AD A1 46 8D A3 46 8D AB 46        ; Copy the reference to WRITE and CLOSE
441B:20 00 BF CB A2 46 90 01 60        ; WRITE
4424:20 00 BF CC AA 46 90 01 60        ; CLOSE
442D:20 00 BF C2 80 46 B0 01 60        ; Try the occupied name
4436:8D 8D 46                          ; Save the error
4439:20 00 BF C2 85 46 90 01 60        ; Move the original aside
4442:20 00 BF C2 80 46 90 01 60        ; Publish the replacement
444B:20 00 BF C1 8A 46 90 01 60        ; Destroy the old file
4454:20 00 BF C0 B0 46 90 01 60        ; CREATE REUSE.DATA
445D:20 00 BF C8 BC 46 90 01 60        ; OPEN
4466:AD C1 46 8D C3 46 8D CB 46        ; Copy the reference to WRITE and CLOSE
446F:20 00 BF CB C2 46 90 01 60        ; WRITE
4478:20 00 BF CC CA 46 90 01 60        ; CLOSE
4481:4C D0 03                          ; Warm start
```

## Acceptance record

The laboratory reads these stops and types the listing above. Disk checks
use the mounted DOS-order sectors. Each digest covers all 143,360 bytes
in the exported `.po` image. The seven deletion images each begin with
a fresh boot in the [native test](../../tests/site/apple2-prodos.test.ts).

[Apple2js](https://github.com/whscullin/apple2js/tree/ee0aed25f73c69d0245e86a2a5fccb3324c3056c)
also cold-booted each of the seven browser exports. It reproduced every
MLI result in the table, including all 2,049 bytes of the first read
and all 2,048 bytes of each partial read. On disk 7 it returned `$51`
at `$0806` and looped at `$084C`. The other six loaded `NEW!` and `OK`.

```json
{
  "saved": "ef967bb49647047ccd32c9dbaa15b64849e860465b3e4c4f259bd72b98cad840",
  "deletion": [
    { "write": 1, "sha256": "04609cb7c280f86f387629a2b195bcf9fd02ce23e5886022ea09f95378ff1b7d" },
    { "write": 2, "sha256": "39cbd9c4e5d3906ffc1c0203988ca7f69467682e1f6284814e7ddfbb2d7fbed4" },
    { "write": 3, "sha256": "fd83574dcf48441a42c42e4ae3c6428d77fb13527c80e7f63e9d79787ef96643" },
    { "write": 4, "sha256": "88d2aad9bda057dcef324f794a9c12f3590e11a2fc3b5093415b9b3fb5885ff7" },
    { "write": 5, "sha256": "9e45d605eef1266dc4cf672c152a9a9f48f8bea668944e2986ffdecbe95c9024" },
    { "write": 7, "sha256": "c5ee445a479393ea9bead5725d675583fccdac0543753c6e2ff80e4aea61e215" },
    { "write": 9, "sha256": "1344cc523cbef1c6992bc20e58818cdee97af3b94cacc66e77dc2aff66c57352" }
  ],
  "stops": {
    "volume": { "diskOffset": 2820, "bytes": [252, 80, 82, 79, 68, 79, 83, 46, 50, 46, 52, 46, 51] },
    "side": { "diskOffset": 127744, "bytes": [79, 75] },
    "newFile": { "diskOffset": 133376, "bytes": [78, 69, 87, 33] },
    "reused": { "diskOffset": 134400, "bytes": [165, 90] },
    "oldName": { "diskOffset": 2543, "bytes": [79, 76, 68, 46, 68, 65, 84, 65] },
    "emptySlot": { "diskOffset": 2542, "bytes": [0] },
    "oldCount": { "diskOffset": 2853, "bytes": [20, 0] },
    "lookup": { "address": 2054, "bytes": [144, 6, 201, 70, 240, 49] },
    "loop": { "address": 2124, "bytes": [240, 254, 26, 213] },
    "keyboard": { "address": 64795, "bytes": [230, 78, 208], "space": "rom" },
    "ready": { "address": 17453, "bytes": [32, 0, 191, 194, 128, 70] },
    "duplicate": { "address": 17459, "bytes": [176, 1, 96] },
    "aside": { "address": 17471, "bytes": [144, 1, 96] },
    "publish": { "address": 17480, "bytes": [144, 1, 96] },
    "deleting": { "address": 54628, "bytes": [185, 0, 220, 200, 208, 233], "space": "lc-bank1" },
    "deleted": { "address": 17489, "bytes": [144, 1, 96] },
    "create": { "address": 17498, "bytes": [144, 1, 96] },
    "reserve": { "address": 17525, "bytes": [144, 1, 96] },
    "close": { "address": 17534, "bytes": [144, 1, 96] },
    "returned": { "address": 48776, "bytes": [176, 1, 96] }
  },
  "walkthroughs": [
    {
      "id": "prodos-replace",
      "title": "ProDOS · Replace RANDOM.DATA",
      "setup": "Boot BASIC.SYSTEM on a writable copy of the sparse RANDOM.DATA export. Disable debugger stops for the first pass. This program deletes the original file.",
      "requires": ["stops.volume", "stops.side"],
      "steps": [
        {
          "stop": "stops.keyboard",
          "title": "Enter the Monitor",
          "prepare": "Send CALL -151 at the Applesoft prompt.",
          "observe": "The Monitor is waiting at the asterisk.",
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
          "title": "Enter the replacement program",
          "prepare": "Let the Monitor type the listing.",
          "observe": "Check the four paths at $4600 and the replacement bytes at $6000 before running.",
          "inspect": [
            { "label": "Program", "address": 17408, "space": "ram" },
            { "label": "Original name", "address": 17920, "space": "ram" },
            { "label": "NEW!", "address": 24576, "space": "ram" }
          ],
          "when": [
            { "address": 17408, "bytes": [32, 0, 191, 192, 144, 70] },
            { "address": 17537, "bytes": [76, 208, 3] }
          ],
          "limit": 6000000,
          "monitor": true
        },
        {
          "stop": "stops.ready",
          "title": "Before replacement",
          "prepare": "Send 4400G on a writable copy of the sparse-file export.",
          "observe": "Save a checkpoint here. RANDOM.DATA owns block 257 at offset $0200. NEW.DATA holds NEW! in block 259.",
          "inspect": [
            { "label": "Original CD", "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA", "address": 512 },
            { "label": "NEW!", "space": "prodos", "file": "/PRODOS.2.4.3/NEW.DATA", "address": 0 },
            { "label": "RENAME list", "address": 18048, "space": "ram" }
          ],
          "when": [],
          "limit": 6000000,
          "key": "4400G\n"
        },
        {
          "stop": "stops.duplicate",
          "title": "Try an occupied name",
          "prepare": "Let RENAME try NEW.DATA → RANDOM.DATA.",
          "observe": "Carry is set and A holds $47. Both entries survive. Neither watch fires.",
          "inspect": [
            { "label": "New name", "address": 17952, "space": "ram" },
            { "label": "Original name", "address": 17920, "space": "ram" },
            { "label": "Original", "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA", "address": 0 }
          ],
          "when": [],
          "limit": 6000000
        },
        {
          "stop": "stops.aside",
          "title": "Move the original aside",
          "prepare": "Rename RANDOM.DATA to OLD.DATA.",
          "observe": "The name disappears. Block 257 belongs to OLD.DATA at the same offset. The slot and key are unchanged.",
          "inspect": [
            { "label": "Still CD", "space": "prodos", "file": "/PRODOS.2.4.3/OLD.DATA", "address": 512 },
            { "label": "Backup name", "address": 17984, "space": "ram" },
            { "label": "Saved error", "address": 18061, "space": "ram" }
          ],
          "when": [
            { "address": 18061, "bytes": [71] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.publish",
          "title": "Publish the replacement",
          "prepare": "Try the first rename again.",
          "observe": "RANDOM.DATA now names the four-byte file. OLD.DATA still owns the original blocks.",
          "inspect": [
            { "label": "Replacement", "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA", "address": 0 },
            { "label": "Old bytes", "space": "prodos", "file": "/PRODOS.2.4.3/OLD.DATA", "address": 512 }
          ],
          "when": [],
          "limit": 6000000
        },
        {
          "stop": "stops.deleting",
          "title": "Deleting OLD.DATA",
          "prepare": "Continue into DESTROY and pause during the first sector of directory block 3.",
          "observe": "Save a checkpoint with 100 encoded bytes shifted. The bitmap has freed blocks 255–258. The directory on disk still names OLD.DATA.",
          "inspect": [
            { "label": "Driver request", "address": 66, "space": "ram" },
            { "label": "Directory buffer", "address": 56558, "space": "lc-bank1" }
          ],
          "when": [
            { "address": 66, "bytes": [2, 96, 0, 220, 3, 0] }
          ],
          "limit": 6000000,
          "shifted": 100
        },
        {
          "stop": "stops.deleted",
          "title": "Free the original blocks",
          "prepare": "Finish DESTROY.",
          "observe": "The old slot is empty. Follow block 257 in MLI to see the old CD bytes on a free block.",
          "inspect": [
            { "label": "Backup name", "address": 17984, "space": "ram" },
            { "label": "Replacement", "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA", "address": 0 }
          ],
          "when": [],
          "limit": 6000000
        },
        {
          "stop": "stops.create",
          "title": "Reuse the directory slot",
          "prepare": "Create REUSE.DATA.",
          "observe": "Block 3 +$0EE holds a new seedling with key 255 and size zero. Block 257 is still free.",
          "inspect": [
            { "label": "Reuse name", "address": 18016, "space": "ram" },
            { "label": "CREATE list", "address": 18096, "space": "ram" }
          ],
          "when": [],
          "limit": 6000000
        },
        {
          "stop": "stops.reserve",
          "title": "Reserve block 257",
          "prepare": "Open REUSE.DATA and write 1,025 bytes.",
          "observe": "WRITE returned. Block 257 holds A5 5A and its bitmap bit is clear. The directory still shows an empty seedling.",
          "inspect": [
            { "label": "WRITE list", "address": 18114, "space": "ram" },
            { "label": "Second block", "address": 29184, "space": "ram" },
            { "label": "Index buffer", "address": 34304, "space": "ram" }
          ],
          "when": [
            { "address": 18120, "bytes": [1, 4] }
          ],
          "limit": 6000000
        },
        {
          "stop": "stops.close",
          "title": "Publish the new owner",
          "prepare": "Close REUSE.DATA.",
          "observe": "The new sapling points through index 256 to 255, 257 and 258. Export the disk now. Restore Deleting OLD.DATA to repeat the last four steps.",
          "inspect": [
            { "label": "Block 257", "space": "prodos", "file": "/PRODOS.2.4.3/REUSE.DATA", "address": 512 },
            { "label": "Final byte", "space": "prodos", "file": "/PRODOS.2.4.3/REUSE.DATA", "address": 1024 },
            { "label": "Replacement", "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA", "address": 0 }
          ],
          "when": [],
          "limit": 6000000
        }
      ]
    },
    {
      "id": "prodos-reopen",
      "title": "ProDOS · Reload the replacement",
      "setup": "Cold-boot the replacement export read-only and complete Boot BASIC.SYSTEM.",
      "requires": ["stops.volume", "stops.side", "stops.newFile", "stops.reused"],
      "steps": [
        {
          "stop": "stops.returned",
          "title": "Read the replacement",
          "prepare": "Send BLOAD RANDOM.DATA.",
          "observe": "READ returned four bytes at $6000. The filename now leads to NEW! on block 259.",
          "inspect": [
            { "label": "NEW!", "address": 24576, "space": "ram" },
            { "label": "Replacement", "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA", "address": 0 }
          ],
          "when": [
            { "address": 24576, "bytes": [78, 69, 87, 33] },
            { "address": 48853, "bytes": [4, 1, 0, 96, 4, 0, 4, 0] }
          ],
          "limit": 6000000,
          "key": "BLOAD RANDOM.DATA\n"
        },
        {
          "stop": "stops.returned",
          "title": "Read the reused blocks",
          "prepare": "Send BLOAD REUSE.DATA.",
          "observe": "READ returned 1,025 bytes at $7000. Compare block 257 with $7200 and find the final 21 at $7400.",
          "inspect": [
            { "label": "New data", "address": 28672, "space": "ram" },
            { "label": "Block 257", "space": "prodos", "file": "/PRODOS.2.4.3/REUSE.DATA", "address": 512 },
            { "label": "Second block", "address": 29184, "space": "ram" },
            { "label": "Final byte", "address": 29696, "space": "ram" }
          ],
          "when": [
            { "address": 28672, "bytes": [165, 90] },
            { "address": 29184, "bytes": [165, 90] },
            { "address": 29696, "bytes": [33] },
            { "address": 48853, "bytes": [4, 1, 0, 112, 1, 4, 1, 4] }
          ],
          "limit": 6000000,
          "key": "BLOAD REUSE.DATA\n"
        },
        {
          "stop": "stops.returned",
          "title": "Check the independent file",
          "prepare": "Send BLOAD SIDE.",
          "observe": "Block 254 still supplies OK at $6900.",
          "inspect": [
            { "label": "OK", "address": 26880, "space": "ram" },
            { "label": "SIDE", "space": "prodos", "file": "/PRODOS.2.4.3/SIDE", "address": 0 }
          ],
          "when": [
            { "address": 26880, "bytes": [79, 75] },
            { "address": 48853, "bytes": [4, 1, 0, 105, 2, 0, 2, 0] }
          ],
          "limit": 6000000,
          "key": "BLOAD SIDE\n"
        }
      ]
    },
    {
      "id": "prodos-survivors",
      "title": "ProDOS · Test the interrupted disk",
      "setup": "Boot BASIC.SYSTEM read-only on a DESTROY export. For write 7, use the directory count walkthrough instead.",
      "requires": ["stops.volume", "stops.newFile", "stops.side", "stops.oldName"],
      "steps": [
        {
          "stop": "stops.returned",
          "title": "Read the new RANDOM.DATA",
          "prepare": "Send BLOAD RANDOM.DATA.",
          "observe": "The replacement already had its own directory entry and data block before DESTROY started.",
          "inspect": [
            { "label": "NEW!", "address": 24576, "space": "ram" },
            { "label": "Block 259", "address": 0, "space": "prodos", "file": "/PRODOS.2.4.3/RANDOM.DATA" }
          ],
          "when": [{ "address": 24576, "bytes": [78, 69, 87, 33] }, { "address": 48853, "bytes": [4, 1, 0, 96, 4, 0, 4, 0] }],
          "limit": 6000000,
          "key": "BLOAD RANDOM.DATA\n"
        },
        {
          "stop": "stops.returned",
          "title": "Check SIDE",
          "prepare": "Send BLOAD SIDE.",
          "observe": "The independent file still reads OK.",
          "inspect": [{ "label": "OK", "address": 26880, "space": "ram" }],
          "when": [{ "address": 26880, "bytes": [79, 75] }, { "address": 48853, "bytes": [4, 1, 0, 105, 2, 0, 2, 0] }],
          "limit": 6000000,
          "key": "BLOAD SIDE\n"
        },
        {
          "stop": "stops.keyboard",
          "title": "Try OLD.DATA at a separate address",
          "prepare": "Send BLOAD OLD.DATA,A$7000. Wait for the prompt even on an error.",
          "observe": "Check GET_FILE_INFO, OPEN and READ in MLI. On the first export READ succeeds but the last byte is C instead of !.",
          "inspect": [
            { "label": "First block", "address": 28672, "space": "ram" },
            { "label": "ABCD", "address": 29182, "space": "ram" },
            { "label": "Last byte", "address": 30720, "space": "ram" }
          ],
          "when": [{ "address": 529, "bytes": [183, 176, 176, 176, 141] }, { "address": 24576, "bytes": [78, 69, 87, 33] }, { "address": 26880, "bytes": [79, 75] }],
          "limit": 6000000,
          "key": "BLOAD OLD.DATA,A$7000\n"
        }
      ]
    },
    {
      "id": "prodos-count",
      "title": "ProDOS · Boot with the wrong directory count",
      "setup": "Fresh boot read-only from DESTROY write 7. Start at power-on, before the launcher.",
      "requires": ["stops.volume", "stops.oldName", "stops.emptySlot", "stops.oldCount", "stops.newFile"],
      "steps": [
        {
          "stop": "stops.lookup",
          "title": "Look up ATINIT",
          "prepare": "Follow boot through the GET_FILE_INFO call at $0800.",
          "observe": "A holds $51 with carry set. ProDOS cannot reconcile the directory with its count. A missing file would have returned $46.",
          "inspect": [{ "label": "Parameters", "address": 2153, "space": "ram" }],
          "when": [{ "address": 2048, "bytes": [32, 0, 191, 196, 105, 8] }],
          "limit": 6000000
        },
        {
          "stop": "stops.loop",
          "title": "See why the launcher never appears",
          "prepare": "Continue until the message is on the screen.",
          "observe": "Unable to load ATInit file. BEQ branches to itself. Compare the count in block 2 with the empty slot in block 3.",
          "inspect": [{ "label": "Message", "address": 1961, "space": "ram" }],
          "when": [{ "address": 1961, "bytes": [213, 238, 225, 226, 236, 229] }],
          "limit": 6000000
        }
      ]
    }
  ]
}
```
