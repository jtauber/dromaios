# Filesystem inspection across the laboratories

**File ownership and disk identity come first.** On a damaged disk,
two files can claim the same block. On two healthy disks, different files
can have the same name and contents. In both cases the laboratory needs
enough evidence to identify a specific byte before offering a link.

This audit covers the disk laboratories at `175eb08f`. It follows a file
byte to the mounted image, then asks what the machine actually transferred
and where it went in RAM. Tape blocks, cartridge saves and the browser's
media library have different jobs. All proposals below concern read-only
observation. The guest still runs its own filesystem and disk driver.

All five attribution problems [found in the audit](#file-ownership-regressions)
now have fixes and regression tests. [Macintosh fork stops][mac-stops]
use the first [shared byte-range operations][ranges] alongside FAT12,
ProDOS and D64. The Apple II and Commodore 64 inspectors now follow
[a DOS file offset][door] and [a linked range][gma3] respectively.

## What can I follow today?

| Laboratory and filesystem | From file to disk and back | RAM and debugger evidence | Most useful missing capability |
| --- | --- | --- | --- |
| Apple II Plus · [DOS 3.3][dos] | [File offsets][disk] select a sector byte or an empty track/sector pair. Reverse lookup distinguishes header, payload and padding. | [Disk II trace][trace] links sector buffers, data-field checks, writes and unpublished list entries. [Watch BLOAD](../../src/machines/6502/apple2.md#watch-bload) follows relocated loads into main RAM and [Language Card RAM behind ROM](../../src/machines/6502/apple2.md#following-the-bank-boundary). | Link BASIC program bytes to their destination and first use by the interpreter during LOAD and RUN. |
| Apple II Plus · [ProDOS][prodos] | Paths, subdirectories, seedling, sapling and tree blocks, index links, DOS-order and `.po` offsets. | [MLI][mli] compares allocation at return with the current directory. [Read stops](../software/prodos-random-access.md#read-the-same-byte-twice) distinguish sectors, sparse zeros and cache hits. [Filename and block watches](../software/prodos-replacement.md#replay-with-two-watches) follow replacement, deletion and reuse. [Sector stops](../software/prodos-replacement.md#interrupt-a-deletion) trace index, bitmap and directory writes within a call. [CREATE](../software/prodos-replacement.md#interrupt-file-creation) identifies the first cleared data block before the name appears. | Trace new subdirectory blocks before their parent directory links to them. |
| IBM PC/XT · [FAT12][fat] | Drive A and primary partitions on C, short paths, chains, directory and FAT entries, sector ranges, slack and reverse lookup. | [DOS links][dos-links] and [stops][xt-stops] distinguish DOS and DMA, including buffered writes and renames. [C writes][xt-writes] stops after a sector commits and reconstructs earlier images of both FAT copies and directory slots. | Localize allocation conflicts where possible. A skipped long name is informational, while cross-linked clusters still disable data links across the volume. |
| Commodore 64 · [1541 DOS on D64][d64] | Ranges cross linked sectors, separating PRG load bytes from payload. Selected bytes link to [GCR track data][track] and back. | [Read stops][c64-stops] check the completed DOS job. [Sector stops and exports][c64-writes] include directory and allocation map writes. [Watch LOAD][c64-load] follows the drive buffer and [IEC acknowledgement][iec] to a store by the KERNAL or a matching RAM loop. | Uploaded fast loaders use other protocols. Elite's two-bit transfer has its own walkthrough. |
| Macintosh 128K · [MFS][mfs] | Both forks, fragmented allocation, byte ranges, resources and [comparison][mac-view]. | [Watch Read and Watch Write][mac-transfers] follow both forks, including [buffered writes][mac-cache]. [Watch creation][mac-create] binds a name to its file number. [Watch changes][mac-changes] follows that number through [rewrites][mac-resave]. [Watch filename][mac-replace] follows successive owners and block reuse. [Watch block][mac-block] compares live ownership, committed sectors and bytes beyond EOF. [Sector writes][mac-flush] follow the directory and map through `_FlushVol` and export each intermediate image. | Show what the ROM repairs while mounting an interrupted copy. |
| BBC Micro · [Acorn DFS][dfs] | [Files][bbc] splits a byte range at sector boundaries, clips it to EOF and checks reverse ownership. | [Stops][bbc-stops] follow a DFS read through the RAM store and a write through the 8271 shifter to the surface. [Sector stops and SSD exports](bbc-micro.md#interrupted-commander-writes) separate names, attributes and data during [Elite's save][beeb]. | Track copies between DFS's internal buffers and callers using byte-at-a-time I/O. |
| CoCo · [Disk BASIC][coco] | [Files][coco-view] follows granules, excludes final-sector padding and distinguishes header addresses from observed LOADM destinations. | [Stops][coco-stops] follow reads into the buffer, writes to disk and [LOADM stores][loadm] into RAM. [SPAN.BIN][span-guide] covers relocation and sector refills. | Buffer and destination links depend on Disk BASIC 1.1 routines at their original addresses. |

## File ownership regressions

These probes used in-memory copies of the test fixtures. The C64 check
exercised the Files view with simulated cable signals and stand-in controls.
The other checks called the lookup functions directly.

| Reproduce | Observed before the fix | Expected behavior |
| --- | --- | --- |
| [ProDOS fixture][prodos-tests] · change `TWO`’s first index pointer with `put(30, 0, 28)`. Exchange the two 39-byte entries at offsets 43 and 238 in block 2. | Both files claim block 28. [`apple2FileAt`][apple-stops] reports `/DISK/ONE` at offset zero, then `/DISK/TWO` after the exchange. `claim` warns only the later claimant. | Preserve both claims for diagnosis. Neither order may produce a unique stop. Keep an unrelated valid file inspectable. |
| Same original fixture · rename `TWO` to `ONE`, leaving both allocations intact. | [`softwareDiskLocation`][walk] chooses block 28 with `find`. The stop rejects the duplicate path. | A path link and a path stop must agree. Selecting a specific directory slot can still show its contents. |
| [MFS fixture][mfs-tests] · copy the ten bytes at entry +22 to entry +32 in `fragmentedDisk()`. | Both forks resolve offset zero to image `$1800`. `fileAt` returns `data` because it walks that fork first. Each chain passes its own length and cycle checks. | Report the overlap across forks, including across two files. No unique reverse link or file stop. Preserve forward inspection of the suspect chains. |
| [D64 fixture][d64-tests] · send file `P`, bytes `00 40 55`, using the [IEC test cable][iec-tests]. Set the disk aside and mount a copy with `99` at file offset 2. | [Files][c64-view] shows `$99` but still offers the old IEC byte `$55`. The link matches only name and offset. [IEC → Files][iec] also looks up the current disk by name and offset. | Retain the old trace. Suppress links across mounts, even if the two bytes happen to match. Verify both directions after checkpoint restore. |
| [FAT12 fixture][fat-tests] · insert a long-name slot before `HELLO.COM`, retaining the short entry. | `README.TXT` still owns cluster 2. `fat12Locate` loses its data link at `$1800` because it rejects every volume warning. The DOS link and stop paths use the same broad guard. | Separate informational omissions from unsafe allocation. Keep rejecting conflicting FAT copies and cross-linked data. |

Three useful controls already exist. [DOS 3.3][dos-tests] can return both
candidates for a sector and the stop declines to choose. [D64][d64-tests]
flags both closed files sharing a sector and treats open chains as provisional.
FAT12 detects a shared cluster and withholds the data link. Preserve those
distinctions. A local cycle check alone cannot establish unique ownership.

## Where the code repeats

At the audit revision the six catalogue modules totalled 861 lines including comments and types.
Most of that code describes different formats. The clearest duplication is
in the callers that turn allocation into a selection, link or stop.

| Repeated decision | Current implementations | Smallest useful change |
| --- | --- | --- |
| Which ProDOS byte is this? | [`prodosSelection`][selection] and [`apple2FileAt`][apple-stops] each combine the block owner, allocation offset and EOF. Catalogue, selection and [live OPEN buffer][transfer] each decode the split low/high index pages. | Resolve the stored byte once, including metadata, padding and conflicts. Keep pending writes in the live observer. Use one pointer decoder with separate sources for RAM and disk. |
| Where does this FAT12 offset land? | [`fat12FileRegions`][fat] and [`fileByte`][xt-stops] calculate cluster positions separately. `identifies` and [`createXtDosFileLinks`][dos-links] both check drive, directory slot, short name and first cluster. | Put the cluster calculation in FAT12. Share the slot check, keeping the stop's allowance for a pending first cluster explicit. Avoid constructing a whole region list per DMA byte. |
| How do we save a stop or export a disk? | The disk laboratories use [`createEventStopList`][stops]. Apple II and C64 repeat JSON filtering. [CoCo Drive 0][drive-zero] now uses [`downloadDiskImage`][download]. | Keep direction, name rules and storage keys local. A shared JSON reader is worthwhile only if it simplifies the existing decoders. |

The [Mystery House][mystery] and six Ultima IV test suites repeat the same
four-line `file(path)` helper. Share that wrapper. Keep the [MFS fork
reader][forks] and [CoCo granule walker][granules] independent of the inspectors they
verify.

## A boundary for sharing

[`intersectBytes`][ranges] clips two half-open ranges `[start, end)`.
[FAT12][fat] clips a logical selection to each cluster’s file bytes.
[DMA matching][dma] clips the physical transfer, and [MFS stops][mac-stops]
test a single image byte against the actual transfer. Clipping the
front advances both offsets by the same amount. [`splitBytes`][ranges]
divides MFS, FAT12, DFS and Disk BASIC ranges at sector boundaries, [ProDOS][transfer]
ranges at file blocks and the published EOF, and [D64][d64] ranges at
the PRG header and every 254 file bytes.
Keep drive, fork, block, sector and memory bank with the owning inspector.
Only a mapped piece has an image address. A sparse zero, an unknown mapping
and a byte beyond EOF must remain distinguishable.

Three examples explain why the caller chooses the boundaries.

- [`RANDOM.DATA`][random] offsets 510 through 513 split into `AB` and `CD`.
  The exported image holds them in blocks 255 and 257. At WRITE return
  `CD` is still buffered. FLUSH commits it. Offset 1024 reads as zero with
  no data sector.
- System's `INIT 0` starts at resource fork `+$104`, image `$4904`.
  MFS splits 650 bytes into 252 and 398 in sectors 36 and 37, both in
  allocation block 12.
- In the D64 fixture, file offsets 253 and 254 sit at sector offsets 255
  and 2 on different tracks. The two link bytes never belong to the file.
  A PRG's two load-address bytes do belong to the file. On the `ANSWER`
  disk, payload byte zero is file byte 2, track 17 sector 0 byte 4.

Keep the range helper in `site/interactive/` alongside its callers. It
needs neither a running machine nor a browser. Let each parser explain
its own allocation rules. FAT12 and MFS even pack their 12-bit links in
different orders. The machine observer can then add evidence from live OS
records, apply address wrapping and pass the result to the panel. A common
filesystem class would require every format to explain exceptions to the
others' rules.

### What was true when the machine stopped?

Keep three answers separate in the UI.

1. **Allocation now.** Resolve selections against the mounted medium and
   its current revision. Recheck name uniqueness, directory identity and
   fork before following a saved selection. Keep cache keys local. Apple II
   uses an immutable snapshot, [XT][xt-fat] adds a partition slot, and D64
   checks the disk and its last write.
2. **Transfer observed.** Record the event, actual count, offsets and
   known buffers at the time. The XT captures links on DOS return.
   [Apple II MLI history][mli] keeps the observed ranges and byte samples
   alongside live links even after a FLUSH or CLOSE.
3. **Evidence for the stop.** A cached read can succeed without DMA. A
   rename can publish bytes without writing them. [Mac Disk I/O][io-view]
   shows the driver and caller separately. A device completion can precede
   the copy to the caller. Label the event that actually happened.

The [XT activity epoch][epoch] separates transfers across changes of media.
The [C64 serial monitor][monitor] keeps the full trace and remembers where
the first OPEN on this mount occurred. Older checkpoints have no such
boundary, so links to Files resume at the next OPEN. The captured byte
still shows what travelled over the cable, even after a later write.

In the [Sample Memo replay][memo], the 512-byte read of sector 450
delivers offsets `+$13` and `+$14` into driver RAM. Only `+$13` belongs
to the header that MacWrite receives. The next call takes 120 bytes
starting at `+$14` from the same buffer without a second Sony request.
[Note Pad][pad] demonstrates the
other direction. Returning from the page write leaves the disk unchanged.
Only the later flush reaches the selected byte in sector 430.

On restore, reattach pending observations to the restored device and
buffers. Keep debugger preferences independent of checkpoints. A stop
must work with optional history off unless it explicitly needs that trace.
A disk swap or reused slot must never relabel an earlier transfer.

## Comparing DFS and Disk BASIC

DFS and Disk BASIC share the [byte selection and paging controls][byte-view].
Each supplies its own sector labels and bytes. DFS uses contiguous sectors.
The [CoCo binary round trip][span] verifies granules 32, 33 and 34,
skips track 17 between sectors 305 and 324, and consumes only ten bytes
of the last sector. The [ROM transfer observer][coco-trace] preserves the
byte between a DATA access and its RAM store or media deadline across
checkpoint restoration. The [LOADM observer][loadm] then follows the byte
in A or on the stack through the store at `$D004`. [The Hobbit][hobbit]
exercises the same path in a RAM copy of Disk BASIC.

For each extraction, count the implementations of the rule removed, check
the net change in handwritten lines including adapters, and replay the
affected checkpoint tests. Keep a helper when the format becomes easier to
read and the views and stops can no longer disagree about the same byte.

[dos]: ../../site/interactive/dos33-catalogue.ts
[trace]: ../../site/interactive/apple2-disk-trace.ts
[disk]: ../../site/interactive/apple2-disk-inspector.ts
[prodos]: ../../site/interactive/prodos-catalogue.ts
[mli]: ../../site/interactive/apple2-mli-view.ts
[fat]: ../../site/interactive/fat12.ts
[dos-links]: ../../site/interactive/xt-dos-file-links.ts
[xt-stops]: ../../site/interactive/xt-file-stops.ts
[xt-writes]: ../../site/interactive/xt-sector-writes.ts
[d64]: ../../site/interactive/c64-files.ts
[c64-writes]: commodore-64.md#interrupt-a-commander-save
[track]: ../../site/interactive/c64-track-view.ts
[c64-stops]: ../../site/interactive/c64-file-stops.ts
[c64-load]: ../../src/machines/6510/commodore-64.md#watch-load
[c64-view]: ../../site/interactive/c64-files-view.ts
[mfs]: ../../site/interactive/mfs.ts
[mac-stops]: ../../site/interactive/mac128k-file-stops.ts
[mac-transfers]: ../../site/interactive/mac128k-file-transfers.ts
[mac-cache]: ../../site/interactive/mac128k-cache-writes.ts
[mac-create]: ../../site/interactive/mac128k-file-creations.ts
[mac-changes]: ../../site/interactive/mac128k-file-changes.ts
[mac-resave]: ../../src/machines/68000/mac-128k.md#saving-a-document-again
[mac-flush]: ../../src/machines/68000/mac-128k.md#interrupt-the-sample-memo-replacement
[mac-block]: ../../src/machines/68000/mac-128k.md#what-survives-in-block-221
[mac-replace]: ../../src/machines/68000/mac-128k.md#replacing-sample-memo-in-finder
[ranges]: ../../site/interactive/byte-ranges.ts
[mac-view]: ../../site/interactive/mac128k-mfs-view.ts
[sony]: ../../site/interactive/mac128k-disk-io.ts
[dfs]: ../../site/interactive/bbc-disc.ts
[bbc]: ../../site/interactive/bbc-files-view.ts
[bbc-stops]: ../../site/interactive/bbc-file-stops.ts
[beeb]: ../../src/machines/6502/bbc-micro.md#follow-one-tonne-of-food
[coco]: ../../site/interactive/coco-files.ts
[coco-view]: ../../site/interactive/coco-files-view.ts
[coco-stops]: ../../site/interactive/coco-file-stops.ts
[coco-trace]: ../../site/interactive/coco-disk-trace.ts
[loadm]: ../../site/interactive/coco-loadm.ts
[hobbit]: ../../src/machines/6809/coco.md#following-the-saved-adventure
[drive-zero]: ../../site/interactive/coco-disk-view.ts
[byte-view]: ../../site/interactive/file-byte-view.ts
[span-guide]: ../../src/machines/6809/coco.md#follow-span-through-drive-0
[granules]: ../../tests/helpers/coco-disk.ts
[span]: ../../tests/site/coco-disk-binary.test.ts
[prodos-tests]: ../../tests/site/prodos-catalogue.test.ts
[apple-stops]: ../../site/interactive/apple2-file-stops.ts
[walk]: ../../site/interactive/apple2-software-walkthrough.ts
[mfs-tests]: ../../tests/site/mfs.test.ts
[fat-tests]: ../../tests/site/xt-dos-file-links.test.ts
[dos-tests]: ../../tests/site/dos33-catalogue.test.ts
[d64-tests]: ../../tests/site/c64-files.test.ts
[selection]: ../../site/interactive/apple2-prodos.ts
[transfer]: ../../site/interactive/apple2-prodos-transfer.ts
[iec]: ../../site/interactive/c64-iec-view.ts
[iec-tests]: ../../tests/site/c64-iec.test.ts
[monitor]: ../../site/interactive/c64-iec.ts
[xt-fat]: ../../site/interactive/xt-fat12.ts
[epoch]: ../../site/interactive/xt-disk-activity.ts
[dma]: ../../site/interactive/xt-disk-file-transfers.ts
[stops]: ../../site/interactive/event-stop-list.ts
[download]: ../../site/interactive/disk-download.ts
[mystery]: ../../tests/site/apple2-mystery-house.test.ts
[door]: ../software/mystery-house.md#trace-block1-from-a-cold-boot
[gma3]: ../../src/machines/6510/commodore-64.md#across-a-sector-link
[forks]: ../../tests/machines/68000/mac-128k-mfs.ts
[random]: ../software/prodos-random-access.md
[io-view]: ../../site/interactive/mac128k-disk-io-view.ts
[memo]: ../../tests/machines/68000/mac-128k-file-traps.ts
[pad]: ../../tests/machines/68000/mac-128k-note-pad-save.test.ts
