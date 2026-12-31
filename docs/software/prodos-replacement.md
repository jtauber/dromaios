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

## Interrupt file creation

When can a reader recover the 1,025 bytes of `REUSE.DATA`? Try three
predictions. Is it when `WRITE` reports 1,025 bytes transferred, when
all the data blocks are on disk, or when the directory points to them?

Restore **Before replacement** on the writable copy. Turn off earlier
stops. In **MLI → MLI stops** choose **Sector write**, **Any service**,
**All sectors** and **Changed bytes only**. Enter `REUSE.DATA` and choose
**Add stop**. You can also start at **Free the original blocks** at
`$4451`, just before `CREATE`.

Press **Run** and **Export committed sectors** at each stop. The filename
includes the call, write number and role. **Inspect sector write** shows
the bytes that changed. The numbers restart at one for each call and
include identical rewrites. The 28 writes below produce 19 different
images. `OPEN` at `$445D` reads the new file without writing a sector.

### CREATE at $4454

| Write | Block | What the next boot sees |
| --- | --- | --- |
| 1, 2 | Data 255 | The first half, then the whole block, contains zeros. The name is still missing. |
| 3 | Directory 3 | The name appears. The second half still supplies the old high key byte and length, giving key 511 and length 2,049 for a seedling. Startup fails. |
| 4 | Directory 3 | Key 255 and length zero are now correct. Startup still fails because the header counts only 19 of the 20 names. |
| 5 | Directory 2 | The count rises to 20. The machine boots and opens an empty file even though the bitmap still says block 255 is free. |
| 7 | Bitmap 6 | Bit 0 at `+$01F` clears. The bitmap agrees with the directory. |

At write 1 compare `$DA1F` in Language Card bank 1 with the bitmap on
disk. In RAM, ProDOS has already reserved block 255. The driver writes
the zeroed buffer at `$DC00` before storing the new directory entry.
`CREATE` writes the same directory sectors as `DESTROY` in the same
order. This time the header temporarily counts one file too few.

### WRITE at $446F

| Write | Block | What reached disk |
| --- | --- | --- |
| 1, 2 | Data 255 | The first 512 bytes of the `A5 5A` pattern, a sector at a time. |
| 3 | Bitmap 6 | `+$020` changes from `EF` to `6F`, reserving index block 256. |
| 5, 6 | Index 256 | First the low bytes, then the high bytes. Only pointer zero is ready. It leads to block 255. |
| 7, 8 | Data 257 | The next 512 bytes of the pattern replace the old data, starting with `43 44`. |
| 9 | Bitmap 6 | `+$020` changes from `6F` to `2F`, reserving block 257. |

At the return at `$4475` the transfer count at `$46C8` is `01 04`.
The live file has grown to 1,025 bytes. Every export from this call
still opens as an empty file. The directory describes a seedling, and
even a reader looking directly at the index on disk would miss two
pointers. Compare `$8600` and `$8700` with the two sectors of block 256.

### CLOSE at $4478

| Write | Block | What reached disk |
| --- | --- | --- |
| 1, 2 | Data 258 | Both writes are identical to the old contents. The final `!` is already there. |
| 3 | Bitmap 6 | `+$020` changes from `2F` to `0F`, reserving block 258. |
| 5, 6 | Index 256 | The low bytes become `FF 01 02`. The high bytes then become `00 01 01`. The complete index points to 255, 257 and 258. The file still opens empty. |
| 7 | Directory 3 | The storage type changes to sapling. The key is briefly zero. Opening the file stops ProDOS. |
| 8 | Directory 3 | The key becomes 256, the block count becomes four and the length becomes 1,025. All bytes load correctly. |

Save a checkpoint at **CLOSE write 7**. Export, run to write 8 and
export again. Restore the checkpoint and repeat the last write. Compare
the two copies of write 8. The two remaining writes to directory block 2
leave the image unchanged.

### Cold-boot each creation export

Use **Fresh boot** and **Insert read-only** for each copy. On **CREATE
writes 3 and 4** run **ProDOS · One entry too many** from power-on. Both
reach the same `$51` error at `$0806` and loop at `$084C` as the interrupted
deletion. The count is wrong in the opposite direction.

On the other 17 images complete **Boot BASIC.SYSTEM**. Use the first
two steps of **ProDOS · Test the interrupted disk** to check `NEW!`
and `OK`. Then choose the walkthrough for the exported write.

| Export | Walkthrough | Result of `BLOAD REUSE.DATA,A$7000` |
| --- | --- | --- |
| CREATE 1 and 2 | **How much of REUSE.DATA survived?** | GET_FILE_INFO returns `$46`. There is no OPEN. |
| CREATE 5 through CLOSE 6 | **How much of REUSE.DATA survived?** | GET_EOF returns zero. READ transfers zero bytes and returns `$4C`. BASIC.SYSTEM reports `END OF DATA`. |
| CLOSE 7 | **OPEN with a zero key** | GET_FILE_INFO succeeds. OPEN never returns. |
| CLOSE 8 | **How much of REUSE.DATA survived?** | GET_EOF and READ both report 1,025 bytes. Check `A5 5A` at `$7000` and `$7200` and `21` at `$7400`. |

The slot starts at `+$0EE`. Its key is 17 bytes into the slot, so the low
byte is the **last byte of one sector** and the high byte is the **first
byte of the next**. In the exported `.po` these are `$06FF` and `$0700`.
Watch the little-endian pair change from `FF 00` to `00 00` to `00 01`.

On the middle image, follow `OPEN` at `$EEE8`. The key in the directory
buffer at `$DCFF–$DD00` has reached the open file record at `$D80C–$D80D`.
At `$EDFF` ProDOS has checked that both bytes are equal and zero. It loads
`$0C` and calls `$BF0C`. The message reads `RESTART SYSTEM-$0C` and `BCC`
loops at `$E00A`. This is a restart code. No MLI error returns to BASIC.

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
in the exported `.po` image. The [native test](../../tests/site/apple2-prodos.test.ts)
cold-boots all seven deletion images and all 19 creation images.

[Apple2js](https://github.com/whscullin/apple2js/tree/ee0aed25f73c69d0245e86a2a5fccb3324c3056c)
also cold-booted each of the seven deletion exports. It reproduced every
MLI result in the table, including all 2,049 bytes of the first read
and all 2,048 bytes of each partial read. On disk 7 it returned `$51`
at `$0806` and looped at `$084C`. The other six loaded `NEW!` and `OK`.

For creation, Apple2js ran the Monitor listing independently on another
copy of the sparse-file disk. At `$D5E2` the buffer address and the entire
disk image matched Dromaios after each of the 28 sector writes, including
the nine identical rewrites.

Both laboratories then started from the 19 distinct browser exports.
Two lacked the name, two failed during startup, 13 opened empty and one
stopped inside `OPEN`. Only the image from `CLOSE` write 8 loaded all
1,025 bytes. Its digest also matches the export after the final two
rewrites and a replay from a checkpoint between the key bytes.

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
  "creation": [
    { "call": "CREATE", "write": 1, "boot": "missing", "sha256": "149c8bb2144f160be5e5a71ef742ca7f0e1d9a5be20c716ac9ad18e7b2b39a31" },
    { "call": "CREATE", "write": 2, "boot": "missing", "sha256": "d98dddb92dd7ed802152511b95df57140c46d82ea9d2bf93e501e7c8db818b4a" },
    { "call": "CREATE", "write": 3, "boot": "count", "sha256": "422f5e7445a6b6784a1b10b8a7adde53a875cf61dcbd0e0b78cb3ced01b362f0" },
    { "call": "CREATE", "write": 4, "boot": "count", "sha256": "37ad9a31ef8e200864c0e676845a1923469f9c143002366132b49417a7fde01b" },
    { "call": "CREATE", "write": 5, "boot": "empty", "sha256": "abdf82eb0ae70e417b8a072c333038324e3b2bd4fac5e2fffaa007ea56483224" },
    { "call": "CREATE", "write": 7, "boot": "empty", "sha256": "814e3e9d24577d76667aaebccce7890dcac22f4d88bfbd68d015437d50dbab68" },
    { "call": "WRITE", "write": 1, "boot": "empty", "sha256": "efe55e9274d4e2bd75ddb104289c4f82a3e389af0b1ebcbc34e48d693846c296" },
    { "call": "WRITE", "write": 2, "boot": "empty", "sha256": "4734c854fdddc88aec9c85144737197d104d087474ce85bbbedf9ce1972e1f74" },
    { "call": "WRITE", "write": 3, "boot": "empty", "sha256": "bdb9a3a25ecfd7cea2c26482e0b4991d40490e4a94160bac73a1200ad88201cf" },
    { "call": "WRITE", "write": 5, "boot": "empty", "sha256": "ff9f206e1e3eee3b102da190d7f98b023d3ae982e13cf88f5380126ef49eb68a" },
    { "call": "WRITE", "write": 6, "boot": "empty", "sha256": "75c3a2be1b2d459419637c8fe5e024e7251084fea45575340e8e05e527010f42" },
    { "call": "WRITE", "write": 7, "boot": "empty", "sha256": "dc83646989140933be1a8d2bb3a3bde6865f74cddb67d906ea4d8a8903016e4b" },
    { "call": "WRITE", "write": 8, "boot": "empty", "sha256": "5d3a5152560e14b4b28bb0b3d78d70445a90bdfaae38a5b043c8f8598dc7b441" },
    { "call": "WRITE", "write": 9, "boot": "empty", "sha256": "d6425669cce92b46f493cb3a68cff3c22225f27e2ead3dcb62d9de1d5d18608f" },
    { "call": "CLOSE", "write": 3, "boot": "empty", "sha256": "eada3e4e23ba80511893091a53e581ff11017f6e130477664079c0daf0c1f8a0" },
    { "call": "CLOSE", "write": 5, "boot": "empty", "sha256": "460e23947410e55359caef2518410fb7f5749eb252b328b2154d40b410628f46" },
    { "call": "CLOSE", "write": 6, "boot": "empty", "sha256": "800d8e24549677ca48d38ca3b8650310a177762b230dfe3be0a1ca0a438a2227" },
    { "call": "CLOSE", "write": 7, "boot": "restart", "sha256": "ac4f481a38c2970efd80484daffe07b33283fb2c0b914ad17d51d75f56a75d0c" },
    { "call": "CLOSE", "write": 8, "boot": "complete", "sha256": "ef967bb49647047ccd32c9dbaa15b64849e860465b3e4c4f259bd72b98cad840" }
  ],
  "stops": {
    "volume": { "diskOffset": 2820, "bytes": [252, 80, 82, 79, 68, 79, 83, 46, 50, 46, 52, 46, 51] },
    "side": { "diskOffset": 127744, "bytes": [79, 75] },
    "newFile": { "diskOffset": 133376, "bytes": [78, 69, 87, 33] },
    "reused": { "diskOffset": 134400, "bytes": [165, 90] },
    "reuseName": { "diskOffset": 2543, "bytes": [82, 69, 85, 83, 69, 46, 68, 65, 84, 65] },
    "shortCount": { "diskOffset": 2853, "bytes": [19, 0] },
    "sapling": { "diskOffset": 2542, "bytes": [42] },
    "keyLow": { "diskOffset": 2559, "bytes": [0] },
    "emptyTail": { "diskOffset": 2048, "bytes": [0, 1, 0, 0, 0, 0] },
    "completeTail": { "diskOffset": 2048, "bytes": [1, 4, 0, 1, 4, 0] },
    "keyCopied": { "address": 61160, "space": "lc-upper", "bytes": [133, 70, 172, 134, 254] },
    "zeroKey": { "address": 60927, "space": "lc-upper", "bytes": [169, 12, 32, 12, 191] },
    "restart": { "address": 57354, "space": "lc-upper", "bytes": [144, 254] },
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
      "requires": ["stops.volume", "stops.side", "stops.newFile", "stops.reused", "stops.reuseName", "stops.sapling", "stops.keyLow", "stops.completeTail"],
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
      "setup": "Boot BASIC.SYSTEM read-only. Check RANDOM.DATA and SIDE on any bootable export. For a DESTROY export, continue to OLD.DATA.",
      "requires": ["stops.volume", "stops.newFile", "stops.side"],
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
    },
    {
      "id": "prodos-short",
      "title": "ProDOS · One entry too many",
      "setup": "Fresh boot read-only from CREATE write 3 or 4. Start at power-on.",
      "requires": ["stops.volume", "stops.newFile", "stops.reuseName", "stops.shortCount"],
      "steps": [
        {
          "stop": "stops.lookup",
          "title": "Count the new name",
          "prepare": "Follow boot until GET_FILE_INFO returns.",
          "observe": "ProDOS reports $51 while looking for ATINIT. The header counts 19 files, but REUSE.DATA is already the twentieth.",
          "inspect": [{ "label": "Parameters", "address": 2153, "space": "ram" }],
          "when": [{ "address": 2048, "bytes": [32, 0, 191, 196, 105, 8] }],
          "limit": 6000000
        },
        {
          "stop": "stops.loop",
          "title": "Stop before the launcher",
          "prepare": "Continue to the startup error.",
          "observe": "Compare this loop with DESTROY write 7. Both directions of the count mismatch prevent startup.",
          "inspect": [{ "label": "Message", "address": 1961, "space": "ram" }],
          "when": [{ "address": 1961, "bytes": [213, 238, 225, 226, 236, 229] }],
          "limit": 6000000
        }
      ]
    },
    {
      "id": "prodos-probe",
      "title": "ProDOS · How much of REUSE.DATA survived?",
      "setup": "Start at the BASIC.SYSTEM prompt on a creation export. For CLOSE write 7 use the zero key walkthrough instead.",
      "requires": ["stops.volume", "stops.newFile", "stops.side"],
      "steps": [
        {
          "stop": "stops.keyboard",
          "title": "Read the new file at $7000",
          "prepare": "Send BLOAD REUSE.DATA,A$7000 and return to the prompt.",
          "observe": "In MLI, check GET_FILE_INFO, GET_EOF and READ. Look for a missing name ($46), an empty file ($4C on READ) or a transfer of 1,025 bytes.",
          "inspect": [
            { "label": "First pair", "address": 28672, "space": "ram" },
            { "label": "Second block", "address": 29184, "space": "ram" },
            { "label": "Final byte", "address": 29696, "space": "ram" }
          ],
          "when": [{ "address": 531, "bytes": [183, 176, 176, 176, 141] }],
          "limit": 6000000,
          "key": "BLOAD REUSE.DATA,A$7000\n"
        }
      ]
    },
    {
      "id": "prodos-zero",
      "title": "ProDOS · OPEN with a zero key",
      "setup": "Boot BASIC.SYSTEM read-only from CLOSE write 7.",
      "requires": ["stops.volume", "stops.newFile", "stops.reuseName", "stops.sapling", "stops.keyLow", "stops.emptyTail"],
      "steps": [
        {
          "stop": "stops.keyCopied",
          "title": "Copy both halves of the key",
          "prepare": "Send BLOAD REUSE.DATA,A$7000 and follow OPEN.",
          "observe": "The sapling key spans $DCFF and $DD00. Both bytes are zero. OPEN has copied them to $D80C and $D80D in the file record.",
          "inspect": [
            { "label": "Key in directory", "address": 56575, "space": "lc-bank1" },
            { "label": "Key in file record", "address": 55308, "space": "lc-bank1" }
          ],
          "when": [{ "address": 531, "bytes": [183, 176, 176, 176, 141] }],
          "limit": 6000000,
          "key": "BLOAD REUSE.DATA,A$7000\n"
        },
        {
          "stop": "stops.zeroKey",
          "title": "Reject block zero",
          "prepare": "Follow the key check at $EDF1.",
          "observe": "Y is $0C. The two bytes match and the low byte is zero. LDA #$0C selects the restart message before JSR $BF0C.",
          "inspect": [{ "label": "Key in file record", "address": 55308, "space": "lc-bank1" }],
          "when": [{ "address": 70, "bytes": [0, 0] }],
          "limit": 6000000
        },
        {
          "stop": "stops.restart",
          "title": "See why OPEN never returns",
          "prepare": "Wait for RESTART SYSTEM-$0C.",
          "observe": "BCC branches to itself. OPEN is still active in MLI. No READ has begun.",
          "inspect": [{ "label": "Restart message", "address": 1459, "space": "ram" }],
          "when": [{ "address": 1459, "bytes": [210, 197, 211, 212, 193, 210, 212, 160, 211, 217, 211, 212, 197, 205, 173, 164, 176, 195] }],
          "limit": 6000000
        }
      ]
    }
  ]
}
```
