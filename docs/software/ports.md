# Running the same software across machines

When a program works in one laboratory, look for ports on every other
machine we support. Revisit those programs when adding a machine. An
edition for a computer family is a lead. Check its actual RAM, ROM,
display and media requirements against the particular model we emulate.

Use a short task that a user could repeat on each edition. Establish the
expected behaviour on that edition independently, then cold-boot it in
Dromaios, complete the task and restore a checkpoint along the way.
Where the program saves to media, verify that a fresh boot can load the
export. Link the result to the machine's acceptance notes. Identify any
missing hardware, incompatible release or unavailable media explicitly.

## The Hobbit

The initial target was a 32 KiB Z80 TRS-80. The developers worked on
Dick Smith System 80 compatibles and switched the release target to the
ZX Spectrum. The original TRS-80 version went unreleased. The Spectrum
edition appeared in 1982. [Veronika Megler's account](https://www.veronikamegler.com/BDCH_2014_Megler_The_Hobbit_v1.1.pdf#page=7),
[Philip Mitchell's interview](https://www.invasivedesigns.com/otherhands/archives/articles/18/digital_hands.html)
and the [Play It Again history](https://playitagainproject.com/the-hobbit/)
describe the development and release.

Start in the hall. Check the inventory, try opening the chest, go east
and save the adventure. Restore after a fresh boot and check the location
and inventory. Compare what the player can do, allowing for differences
in graphics, command vocabulary and the timing of other characters.

| Machine | Edition or next check |
| --- | --- |
| ZX Spectrum 48K | [Verified with version 1.2 on tape](../machines/zx-spectrum-48k.md#5-save-and-restore-the-hobbit), including a saved adventure. |
| Commodore 64 | [Verified on disk](../machines/commodore-64.md#the-hobbit) with VICE, including both illustrations and an exported adventure on a separate D64. |
| BBC Micro Model B | [Verified the HOB-L disc](../machines/bbc-micro.md#the-hobbit) with jsbeeb, including MODE 7, a mid-recording checkpoint and a cold boot with the exported cassette. |
| Apple II Plus | [Verified from disk](../machines/apple2.md#the-hobbit-in-drive-1), including a checkpoint replay, the picture disk and loading a saved adventure after a cold boot. |
| IBM PC/XT | [Verified the CGA boot disk](../machines/pc-xt.md#12-the-hobbit) against PCjs, including both illustrations, mid-save recovery and reloading the exported disk in both emulators. |
| Macintosh 128K and 512K | [Version 1.1 runs out of RAM on the 128K](../machines/mac-128k.md#the-hobbit). Verified on the 512K with Mini vMac, including both illustrations, mid-write recovery and a cold boot from the exported adventure. |
| TRS-80 Color Computer | [Verified the later 6809 conversion on 64 KiB](../../src/machines/6809/coco.md#the-hobbit) against XRoar, including both illustrations, mid-save and mid-load checkpoints and exchanging saved disks in both directions. |

The [Play It Again catalogue](https://ourdigitalheritage.org/hostedArchives/playitagain/games/the-hobbit-2/index.html)
and [release list](https://www.mobygames.com/game/3893/the-hobbit/releases/)
identify the commercial platforms. Keep later conversions and different
games based on the same book distinct.

## Elite

Start a new commander at Lave. Launch, steer and fire a laser. Compare
the view, instruments and sound with a reference for that edition, then
replay the controls from a checkpoint. Where possible, save a commander
and load the exported media after a cold boot.

| Machine | Edition or next check |
| --- | --- |
| BBC Micro Model B | [Disc flight](../machines/bbc-micro.md#flight-check) and [commander save and reload](../machines/bbc-micro.md#commander-check) with jsbeeb. |
| ZX Spectrum 48K | [Turbo tape through flight](../machines/zx-spectrum-48k.md#7-launch-from-lave-in-elite) and a [commander save and cold reload](../machines/zx-spectrum-48k.md#commander-check). SkoolKit reproduced the laser shot and every byte of the recording. |
| Commodore 64 | [Firebird GMA86 PAL rebuild](../machines/commodore-64.md#5-fly-from-lave-and-save-a-commander) through both loaders to Lave, then [flight and laser fire](../machines/commodore-64.md#flight-check) and a [commander save and cold reload](../machines/commodore-64.md#commander-check) with VICE. |
| Apple II Plus | [Flight, speaker timing and commander save](elite-apple2.md) on Ian Bell’s disk. Apple2js matched the visible bytes, speaker transitions and exported disk. |
| IBM PC/XT | [Original PC release on the EGA](elite-xt.md). PCjs checks the four-colour flight display, laser speaker writes and DOS commander save. |

## Ultima IV

Create a mage, cross the moongate to Britain, recruit Iolo and win a
battle with both characters. Recover a save in progress and compare the
party on the exported disk with a fresh boot.

| Machine | Edition and checks |
| --- | --- |
| Apple II Plus | [Four disks](ultima-iv.md), including the [bridge encounter with Iolo](ultima-iv.md#win-one-encounter-with-both-characters). |
| Commodore 64 | [Two-disk 1541 edition](ultima-iv-c64.md). Both Dromaios and VICE recovered all 512 party bytes from the same Play disk. |
| IBM PC/XT | [PC Games edition on C](ultima-iv-xt.md). Dromaios and PCjs recruited Iolo, won a bridge fight and cold-booted the same 502-byte party save. |

## Ultima V

Take one step south in Iolo’s hut. Save and return to the same
location from the exported disk.

| Machine | Edition or next check |
| --- | --- |
| IBM PC/XT | [EGA on two floppies](../machines/pc-xt-ultima-v.md#one-ega-step-in-iolos-hut). Follow the table tile as the view scrolls, then [save and reload](../machines/pc-xt-ultima-v.md#from-the-hut-to-britannia). |
| Commodore 64 | [One 1541 and a SID footstep](ultima-v-c64.md). Dromaios and VICE resumed at (15,16) from the same Britannia export after a mid-write restore. |
| Apple II Plus | [One Disk II and the built-in speaker](ultima-v-apple2.md). Apple2js matched the hut graphics, all 16 speaker transitions and the 48-byte party record. Both machines cold-booted the export at (15,16). |
