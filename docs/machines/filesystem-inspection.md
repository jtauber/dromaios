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
use the first [shared byte-range operations][ranges] alongside FAT12 and ProDOS.

## What can I follow today?

| Laboratory and filesystem | From file to disk and back | RAM and debugger evidence | Most useful missing capability |
| --- | --- | --- | --- |
| Apple II Plus · [DOS 3.3][dos] | Catalogue → track/sector lists → sector → byte. Reverse lookup distinguishes file header, payload and padding. | [Disk II trace][trace] links recognized reads to buffers, catches data-field checks and committed writes, and can recognize an unpublished list entry. | Enter a file offset directly, including across holes in a list. Today the [offset control][disk] is specific to ProDOS. |
| Apple II Plus · [ProDOS][prodos] | Paths, subdirectories, seedling, sapling and tree blocks, index links, DOS-order and `.po` offsets. | [MLI][mli] shows marks, requested and returned lengths, caller RAM and live allocation. File stops include cached reads and verified sapling holes. | Keep the allocation observed at return available alongside the current directory. Distinguish a logical read from a sector read when arming a stop. |
| IBM PC/XT · [FAT12][fat] | Drive A and primary partitions on C, short paths, chains, directory and FAT entries, sector ranges, slack and reverse lookup. | [DOS links][dos-links] connect returned ranges to program RAM and observed DMA. [Stops][xt-stops] distinguish DOS and DMA, including buffered writes and publication by rename. | Localize allocation conflicts where possible. A skipped long name is informational, while cross-linked clusters still disable data links across the volume. |
| Commodore 64 · [1541 DOS on D64][d64] | File chains and individual bytes link to [GCR track data][track] and back. PRG load bytes are separate from payload. | [Read stops][c64-stops] check the completed DOS job and drive buffer. Writes stop at sector commit. [Files][c64-view] links IEC activity and distinguishes PRG, relocated LOAD and user-supplied RAM bases. | Follow a range across linked sectors. Keep a predicted C64 address distinct from an observed 1541 buffer or IEC byte. |
| Macintosh 128K · [MFS][mfs] | Both forks, fragmented allocation, byte ranges, resources and [comparison][mac-view]. | [Sony requests][sony] track pending and completed I/O. [File stops][mac-stops] link each selected byte to the driver buffer at read or write completion. | Identify logical File Manager transfers satisfied entirely from the cache. |
| BBC Micro · [Acorn DFS][dfs] | Two catalogue sectors yield the file start, length, track, sector and SSD offset. | [Drive 0][bbc] links the load address and can compare a whole file with RAM. Elite has guided stops. | Select a byte within a file and follow an 8271 transfer back to the file. The load address alone cannot establish that transfer. |
| CoCo · [Disk BASIC][coco] | Drive 0 shows media and controller state. The [granule walker][granules] lives in the tests. | BASIC runs `DIR`, loads and saves. The [binary round trip][span] checks the actual sector sequence. | A directory and file inspector, starting with granules, final-sector length and the machine-code file header. |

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
| Does this D64 byte belong to a file? | [`fileByte`][d64] skips two link bytes. [`linkPayload`][track] reverses the arithmetic in the view. Track, [IEC][iec] and file stops each test name uniqueness. | Add reverse lookup beside `fileByte`. Let the directory answer unique-name queries. Reuse the same payload-to-RAM calculation in Files and the stop description. |
| How do we save a stop or export a disk? | Apple II, C64 and XT already use [`createEventStopList`][stops]. Apple II and C64 repeat JSON filtering. [CoCo][coco] builds a download link that [`downloadDiskImage`][download] already handles. | Reuse the exporter. Keep direction, name rules and storage keys local. A shared JSON reader is worthwhile only if it simplifies the existing decoders. |

The [Mystery House][mystery] and six Ultima IV test suites repeat the same
four-line `file(path)` helper. Share that wrapper. Keep the [MFS fork
reader][forks] and CoCo granule walker independent of the inspectors they
verify.

## A boundary for sharing

[`intersectBytes`][ranges] clips two half-open ranges `[start, end)`.
[FAT12][fat] clips a logical selection to each cluster’s file bytes.
[DMA matching][dma] clips the physical transfer, and [MFS stops][mac-stops]
test a single image byte against the actual transfer. Clipping the
front advances both offsets by the same amount. [`splitBytes`][ranges]
divides MFS and FAT12 ranges at sector boundaries and [ProDOS][transfer]
ranges at file blocks and the published EOF.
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
   [Apple II MLI history][mli] explicitly shows the directory *now*.
   A later FLUSH, rename or reused reference can change that answer.
   Keep the small observed ranges alongside the live links.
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
to the header that MacWrite receives. [Note Pad][pad] demonstrates the
other direction. Returning from the page write leaves the disk unchanged.
Only the later flush reaches the selected byte in sector 430.

On restore, reattach pending observations to the restored device and
buffers. Keep debugger preferences independent of checkpoints. A stop
must work with optional history off unless it explicitly needs that trace.
A disk swap or reused slot must never relabel an earlier transfer.

## Suggested order of work

1. **Close the navigation gaps.** Give DOS 3.3 direct offset entry.
   [`BLOCK1`][mystery] file `+$72` must select payload `+$6E`, image
   `$22072` and byte `$DC`. Its matching read leads to `$98C5`. For D64
   ranges, distinguish the drive buffer from a predicted load destination.
2. **Broaden coverage.** Start DFS with `E.BEEB` at track 45 sector 1,
   SSD `$1C300` on the saved Elite disk. For CoCo, verify `SPAN.BIN`
   through granules 32, 33 and 34, skipping track 17 between sectors
   305 and 324 and consuming only ten bytes of the last sector.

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
[d64]: ../../site/interactive/c64-files.ts
[track]: ../../site/interactive/c64-track-view.ts
[c64-stops]: ../../site/interactive/c64-file-stops.ts
[c64-view]: ../../site/interactive/c64-files-view.ts
[mfs]: ../../site/interactive/mfs.ts
[mac-stops]: ../../site/interactive/mac128k-file-stops.ts
[ranges]: ../../site/interactive/byte-ranges.ts
[mac-view]: ../../site/interactive/mac128k-mfs-view.ts
[sony]: ../../site/interactive/mac128k-disk-io.ts
[dfs]: ../../site/interactive/bbc-disc.ts
[bbc]: ../../site/interactive/bbc-drive-view.ts
[coco]: ../../site/interactive/coco-disk-view.ts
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
[forks]: ../../tests/machines/68000/mac-128k-mfs.ts
[random]: ../software/prodos-random-access.md
[io-view]: ../../site/interactive/mac128k-disk-io-view.ts
[memo]: ../../tests/machines/68000/mac-128k-file-traps.ts
[pad]: ../../tests/machines/68000/mac-128k-note-pad-save.test.ts
