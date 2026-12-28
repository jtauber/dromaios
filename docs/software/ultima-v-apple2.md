# Ultima V on the Apple II Plus

Take one step south in Iolo’s hut. You can hear it before the party moves,
watch the table slide up the screen, then catch the Disk II writing the new
coordinates to Britannia. A fresh boot tells us which part of the move the
game kept.

## Prepare a party

Use the [Apple II Plus](../../src/machines/6502/apple2.md) laboratory with
64 KiB, the Plus firmware, a Language Card and one slot-6 drive. You need
your own 140 KiB DOS-order disks from the same edition. The four volumes
used here are Program, Underworld, Britannia and Dwelling. Save changes
only to copies. **Create New Character** replaces an existing party.

If you already have Britannia saved in the hut at (15,15), skip creation.
Otherwise use **Fresh boot** and **Insert read-only…** for Program. In
**Walkthrough**, choose **Ultima V · Journey Onward**. Run the first two
stops to reach the menu. To create the test party, return to the screen
and use ordinary **Run**.

1. Press Down, then Return for **Create New Character**. Enter **DROM**,
   Return, then **M**.
2. Press Space after the introduction, answer **A** to each of the seven
   questions and press Space at the end of the story.
3. At each disk request pause, choose **Swap disk**, insert a **writable
   copy** of the requested disk, resume and press **Escape**. Underworld
   comes first, then Britannia. Space alone leaves the prompt waiting.
4. When asked for Program, export Britannia while it is still mounted.
   Keep the initialized Underworld copy too. Start a fresh boot with Program.

## Journey Onward

Start the walkthrough on a fresh machine with Program. **Unlimited** helps
with the disk reads. The walkthrough sends the indicated keys. Between
stops select **Swap disk** before inserting a file or choosing **Insert
selected** in the disk set. This keeps the CPU and RAM in place. Wait
for the motor to stop before exchanging disks.

| Walkthrough | What to do |
| --- | --- |
| Ultima V · Journey Onward | Run to the title animation, skip it with Space and choose Journey Onward with Return. Stop at `$B115`. |
| Ultima V · Iolo’s hut | Insert the initialized Britannia as a writable copy. Run with Escape. At `$1675`, swap to Dwelling read-only. Run with Escape again. |
| Ultima V · Save to Britannia | After the southward step, run with Q and Y. At the request for Britannia, reinsert the same writable disk from the set. |

Before swapping to Dwelling at **Load the party**, follow **Party Y**
to the Disk inspector. The ProDOS directory names `/BRITANNIA/PRTY.DATA`.
Select **Show Ultima V read** to see the captured sector at `$D600`.
By the time the game requests Dwelling, Language Card bank 2 is visible.
The capture survives, but the live bank 1 link is unavailable.
**Loaded coordinates** opens the copy the game kept at `$BC00`.

At the command prompt (`$826F`), save a laboratory checkpoint called
**Iolo’s hut**. The first four bytes of zero page are `0F 0F 0F 0F`.
The copy at `$BC00` still holds the coordinates loaded from disk.

Why keep the same writable disk? Before the game even asks for Dwelling,
it clears four bytes in Britannia’s `TLIST` at image offsets `$4D00`,
`$4D20`, `$4D40` and `$4D60`. Both emulators made identical changes.
Selecting the original file again would discard them. Follow **Temporary
list** to block 33. At file offset `$00` compare the earlier read with
the write from `$0E00`. **Roster** follows a different layout. Its key
block 30 holds an index. Select the low bytes `1D 1F` and their matching
high bytes in the second sector to see how its two data blocks, 29 and
31, give the file 1,024 bytes. The first read into `$1000` spells the
character’s name with the high bits masked off.

## One step south

Choose **Run with Down**. The Apple keyboard presents `$8A`. At `$F504`
the next instruction is `BIT $C030` in the upper Language Card RAM.
Each read flips the speaker. Two groups of eight reads make the footstep.
Continue to the store at `$8577` and compare the four live bytes with
the four saved bytes. The view still shows the old table position.

At the next command prompt the map has moved up 16 scanlines. Inspect
(107,86) in monochrome. Bit 2 of `$3937` is now set. The byte changed
from `$20` to `$0C`, the value previously 16 rows lower at `$3A37`.
The party stands at (15,16). Restore **Iolo’s hut** to repeat the step.

## Interrupt a save

Run the save walkthrough. **Q** asks whether to save. **Y** brings back
the disk request at `$1675`. The pointer at `$1624` now leads to the
Britannia name at `$15C2`. For Dwelling it pointed to `$15D4`.

After reinserting Britannia, run with Escape. The stop at `$D87E` is in
Language Card bank 1. The game is writing `PRTY.DATA`, a 48-byte file in
block 28. The drive has shifted 94 bytes of its first encoded field.
Save a **Britannia in progress** checkpoint now. At this point the disk
image still contains the original party.

The request at `$0070` starts with `1C 00` (block 28). At `$0072`,
`03 01` selects track 3, physical sector 1. On a DOS-order image that
sector is number 7. Its offset is `(3 × 16 + 7) × 256 = $3700`.
The second half of the block follows in image sector 6, one sector
**earlier** in the file.

## From zero page to the exported image

At `$D87E`, follow **Live coordinates** and **Party Y** to compare zero
page with the file on disk. With **Party Y** selected, choose
[**Stop on write**](../../src/machines/6502/apple2.md#stopping-on-a-file-byte).
Press **Run**. The `LDA $C08E,X` at `$D8B1` switches the drive out of
write mode, committing the first sector. **Inspect file byte** selects
`$10` at offset `$03`. The second sector of block 28 is still to come.

In Walkthrough, run to **Finish the party block** (`$9280`), when both
sectors have committed. Compare the same two locations again. The four
bytes in Memory are `0F 10 0F 10` throughout.

| Zero page | PRTY.DATA offset | Image offset | In flight | Committed |
| --- | --- | --- | --- | --- |
| `$0000` | `$00` | `$3700` | `0F` | `0F` |
| `$0001` | `$01` | `$3701` | `0F` | `10` |
| `$0002` | `$02` | `$3702` | `0F` | `0F` |
| `$0003` | `$03` | `$3703` | `0F` | `10` |

With offset `$03` selected, **Show write** takes you to the captured
field. **Browse live RAM** follows the driver’s buffer back to `$0003`.
Select offset `$46` in the sector dump. This byte made the trip too,
but lies beyond the 48-byte file. It is the scratch counter discussed below.

Run to **Finish the save** at `$92E7` before exporting. The game also writes the lists and
roster. **Roster** now links to the writes from `$1000` through `$13FF`.
Use **Export disk image**, restore **Britannia in progress** and
press **Run** to catch `$D8B1` again. Finish the save and compare the
two exports. They should be identical. You can
reinsert Dwelling and continue the live session.

## Cold boot the export

Begin with **Fresh boot** and Program again. Repeat Journey Onward and the
first two hut stops, using the exported Britannia and Dwelling, both
read-only. Compare `$0000` and `$BC00`. Both start with `0F 10 0F 10`.
Use **Run** and press Up once to return to (15,15).

## Independent comparison

The reference was [Apple2js](https://github.com/whscullin/apple2js/tree/ee0aed25f73c69d0245e86a2a5fccb3324c3056c)
with the NMOS 6502, floating-point BASIC firmware, zeroed RAM, Language
Card and Disk II. In the headless harness the controller’s one-second
timer ran on emulated time. Each machine ran its own disk code. Align
the machines at the command prompt before sending Down. A delay there
can change the random intervals between clicks.

- The title menu, hut, coordinate store, redraw and cold-booted hut
  matched in all 7,680 visible bytes of high-resolution page 1. Compare
  the 40 bytes of each scanline in display order, excluding screen holes.
  The two monitor filters can produce different colours.
- From the command prompt to the next prompt both CPUs took 224,372 clocks.
  The reference trace records each speaker access at instruction completion,
  one clock after Apple2js reports the bus access. Integrating the high
  intervals on a fresh 48 kHz grid at 1,023,000 Hz gives 10,527 complete
  samples. This comparison covers the built-in speaker effect.
- Both machines used the same initialized Britannia for the save.
  They wrote the same ten sectors in order. All 48 bytes at
  `$3700–$372F` matched. Of 143,360 image bytes, only
  `$3746` differed. The game writes a whole page from zero page. At
  `$0046`, a counter incremented by the disk routines at `$DA05` and
  `$DDA3`, Dromaios held `$84` and Apple2js held `$56`, beyond the
  file’s logical end. Both machines resumed the Dromaios export at
  (15,16) and returned north with the same graphics.

## Acceptance record

The test uses four disk images prepared for the 64 KiB machine from the
[Asimov DOS-order set](https://mirrors.apple2.org.za/ftp.apple.asimov.net/images/games/rpg/ultima/ultima_V/).
The laboratory recognizes the edition by short signatures. The automated
check uses exact hashes. To reproduce them on private copies, retain the
following image sectors and zero the rest. Count 256-byte sectors from zero,
including both endpoints. These ranges cover every sector requested by
the game’s disk routine during creation, play, save and reload. The other
four volumes and enhanced audio are outside this check.

| Archive image | Local test image | Image sectors retained |
| --- | --- | --- |
| `u5boot.do` | `Program.dsk` | 0–352, 355–366, 465–473, 479–559 |
| `u5under.do` | `Underworld.dsk` | 0–256, 261–270, 273–285, 287–559 |
| `u5brit.do` | `Britannia.dsk` | 0–272, 279–286, 304–559 |
| `u5dwell.do` | `Dwelling.dsk` | 0–559 |

Set `APPLE2_ROM` to the firmware and `APPLE2_ULTIMA_V` to the directory
of the four starting images. After `npm run build`, run
`node --test dist/tests/site/apple2-ultima-v.test.js`.
The [session test](../../tests/site/apple2-ultima-v.test.ts) creates the
party, drives the stops below and restores a serialized checkpoint.
Addresses in the record are decimal.

```json
{
  "disks": {
    "Program.dsk": "34b7e0ee074b996a07b1eebfa27813446fe5e1b7fcaaa848db6898b803dadce5",
    "Underworld.dsk": "c04854384eb4e5d3e261daa777bd662c08b9072d2a33e0ea6ae98f1262348d14",
    "Britannia.dsk": "28d5a114dd15bd322ce1f4e538170c8951cbd3232cbbb99de2bff2e61e489af9",
    "Dwelling.dsk": "77923e42736dfd3b734f83512e73eb3d1aec2d7935b7ee97a775e5c8d799a3a7"
  },
  "initialized": "d12770a6766c655a6a9e33a7716741db08c4cf20e4d46a6e76aff6aea0d93072",
  "saved": "175b3fea7058765c75be441be52b22e4eddd59efd6de3f62c27d65501222a1e7",
  "apple2js": {
    "display": {
      "menu": "d8df10aab3ac253a8d2bfe1504a44b3f2890929ea397061cd6dceac1e5593a74",
      "hut": "dab5d40f7c7f42381b356256f35f5d70ef0a33222a3a3898dd26c61ee0603086",
      "move": "2b820075c2e38cb78a2d713d4791f56fc9beb6fd645c0c3b872e8733d6763563",
      "south": "cc63c8049ed6bbd8a8122539807bc6b165b465b37c7e04d6384d51cdd084b13d",
      "reload": "53420f5be134f2aeb0c32e7fa17bbd936f464ee9bd4099eb7a390c10b87a1bc8",
      "north": "d1f883aba98f60333d1b95691fe7411839569568388d487952f43d1d4a3dca60"
    },
    "clocks": 224372,
    "edges": [1446, 1822, 2673, 3128, 3374, 3520, 4256, 5287, 48809, 50060, 50715, 51061, 51257, 51378, 52108, 53138],
    "samples": 10527,
    "pcm": "b71cc7bcbe95aa4c85499b6fc84b1cb086f55878ad7940cb6217336ca00d8d9e",
    "party": "db503e317be9b7428cb21ad391cb3e4552f8779ddca45439eea78813c1d59efb",
    "loaded": "8fd5ec15654faa84becb1a3a4c93cbe41b7bd6895331ebf30b79d9ab96fcb737",
    "saved": "6be7d4a93a8bd58be9aa2bc305803e665c64d69d5efe5e304bdf43d0c28f63c3"
  },
  "stops": {
    "program": { "diskOffset": 2820, "bytes": [247, 85, 76, 84, 73, 77, 65, 53] },
    "volume": { "address": 5570, "bytes": [175, 194, 210, 201, 212, 193, 206, 206, 201, 193] },
    "animation": { "address": 36852, "bytes": [173, 0, 192, 201, 160] },
    "menu": { "address": 35353, "bytes": [202, 208, 253, 32, 119, 139] },
    "journey": { "address": 45333, "bytes": [32, 21, 224, 201, 155] },
    "exchange": { "address": 5749, "bytes": [32, 45, 224, 32, 87, 224] },
    "command": { "address": 33391, "bytes": [32, 21, 224, 170] },
    "speaker": { "space": "lc-upper", "address": 62724, "bytes": [44, 48, 192] },
    "south": { "address": 34167, "bytes": [134, 3, 32, 167, 134] },
    "confirm": { "address": 37436, "bytes": [32, 21, 224, 201, 217] },
    "field": { "space": "lc-bank1", "address": 55422, "bytes": [89, 0, 219, 170] },
    "committed": { "address": 37504, "bytes": [32, 137, 21, 32, 134, 21] },
    "done": { "address": 37607, "bytes": [165, 10, 56, 233, 1] }
  },
  "walkthroughs": [
    {
      "id": "ultima5-boot",
      "title": "Ultima V · Journey Onward",
      "setup": "Fresh boot Program read-only. Use Unlimited while loading. Create a party first if Britannia does not start in the hut.",
      "requires": [
        "stops.program"
      ],
      "steps": [
        {
          "title": "Catch the title animation",
          "stop": "stops.animation",
          "prepare": "Begin with Program in drive 1.",
          "observe": "The loader has reached a keyboard scan. Space skips the animation.",
          "inspect": [
            { "label": "Keyboard scan", "address": 36852, "space": "ram" }
          ],
          "limit": 16000000,
          "when": []
        },
        {
          "title": "Select Journey Onward",
          "stop": "stops.menu",
          "prepare": "Skip the animation.",
          "observe": "Journey Onward is selected. Leave Program in the drive until the next stop.",
          "inspect": [
            { "label": "Title screen", "address": 8192, "space": "ram" }
          ],
          "limit": 6000000,
          "when": [],
          "key": " "
        },
        {
          "title": "Request Britannia",
          "stop": "stops.journey",
          "prepare": "Accept the highlighted choice.",
          "observe": "Swap to a writable copy of the initialized Britannia, or the exported disk for a cold reload. Switch to the Iolo’s hut walkthrough.",
          "inspect": [
            { "label": "Escape test", "address": 45333, "space": "ram" }
          ],
          "limit": 6000000,
          "when": [],
          "key": "\n"
        }
      ]
    },
    {
      "id": "ultima5-hut",
      "title": "Ultima V · Iolo’s hut",
      "setup": "At the Britannia request swap disks without restarting. On a cold reload stop after the second step.",
      "requires": [
        "stops.volume"
      ],
      "steps": [
        {
          "title": "Load the party",
          "stop": "stops.exchange",
          "prepare": "Insert Britannia and acknowledge the request.",
          "observe": "The party is in RAM. The pointer $15D4 identifies Dwelling as the next disk.",
          "inspect": [
            { "label": "Live coordinates", "address": 0, "space": "ram" },
            { "label": "Loaded coordinates", "address": 48128, "space": "ram" },
            { "label": "Party Y", "file": "/BRITANNIA/PRTY.DATA", "address": 3, "space": "prodos" },
            { "label": "Temporary list", "file": "/BRITANNIA/TLIST", "address": 0, "space": "prodos" },
            { "label": "Roster", "file": "/BRITANNIA/ROSTER", "address": 0, "space": "prodos" },
            { "label": "Volume pointer", "address": 5668, "space": "ram" }
          ],
          "limit": 4000000,
          "when": [
            { "address": 5668, "bytes": [212, 21] }
          ],
          "key": "Escape"
        },
        {
          "title": "Enter Iolo’s hut",
          "stop": "stops.command",
          "prepare": "Swap to Dwelling read-only and acknowledge the request.",
          "observe": "Save an Iolo’s hut checkpoint. Expect 0F 0F 0F 0F before the step or 0F 10 0F 10 after a cold reload.",
          "inspect": [
            { "label": "Live coordinates", "address": 0, "space": "ram" },
            { "label": "Loaded coordinates", "address": 48128, "space": "ram" },
            { "label": "Table edge", "address": 14647, "space": "ram" }
          ],
          "limit": 4000000,
          "when": [],
          "key": "Escape"
        },
        {
          "title": "Start the footstep",
          "stop": "stops.speaker",
          "prepare": "From (15,15), send one Down arrow.",
          "observe": "BIT $C030 is about to toggle the speaker. This instruction is in upper Language Card RAM.",
          "inspect": [
            { "label": "Speaker read", "address": 62724, "space": "lc-upper" },
            { "label": "Live coordinates", "address": 0, "space": "ram" }
          ],
          "limit": 120000,
          "when": [
            { "address": 0, "bytes": [15, 15, 15, 15] }
          ],
          "key": "ArrowDown"
        },
        {
          "title": "Store the new Y coordinate",
          "stop": "stops.south",
          "prepare": "Continue without another key.",
          "observe": "STX $03 has just stored $10. The speaker has toggled sixteen times. The loaded copy still has the old Y coordinate.",
          "inspect": [
            { "label": "Live coordinates", "address": 0, "space": "ram" },
            { "label": "Loaded coordinates", "address": 48128, "space": "ram" }
          ],
          "limit": 150000,
          "when": [],
          "after": {
            "pc": 34169,
            "access": { "kind": "write", "address": 3, "value": 16 }
          }
        },
        {
          "title": "See the map move",
          "stop": "stops.command",
          "prepare": "Continue to the next command.",
          "observe": "The table has moved up 16 rows. Bit 2 of $3937 now lights dot (107,86). Choose Save to Britannia.",
          "inspect": [
            { "label": "Table edge", "address": 14647, "space": "ram" },
            { "label": "Previous row", "address": 14903, "space": "ram" },
            { "label": "Live coordinates", "address": 0, "space": "ram" }
          ],
          "limit": 150000,
          "when": [
            { "address": 0, "bytes": [15, 16, 15, 16] }
          ],
          "pixel": [107, 86]
        }
      ]
    },
    {
      "id": "ultima5-save",
      "title": "Ultima V · Save to Britannia",
      "setup": "Begin at the command prompt after walking south. Keep the writable Britannia and read-only Dwelling in the disk set.",
      "requires": [
        "stops.volume",
        "stops.command"
      ],
      "steps": [
        {
          "title": "Ask to save",
          "stop": "stops.confirm",
          "prepare": "Send Q at (15,16).",
          "observe": "The game waits for confirmation. No disk has changed.",
          "inspect": [
            { "label": "Live coordinates", "address": 0, "space": "ram" }
          ],
          "limit": 100000,
          "when": [],
          "key": "Q"
        },
        {
          "title": "Request the writable disk",
          "stop": "stops.exchange",
          "prepare": "Confirm with Y.",
          "observe": "The pointer now selects Britannia at $15C2. Use Insert selected for the writable copy.",
          "inspect": [
            { "label": "Volume pointer", "address": 5668, "space": "ram" },
            { "label": "Britannia name", "address": 5570, "space": "ram" }
          ],
          "limit": 1500000,
          "when": [
            { "address": 5668, "bytes": [194, 21] }
          ],
          "key": "Y"
        },
        {
          "title": "Catch the first sector in flight",
          "stop": "stops.field",
          "prepare": "Reinsert writable Britannia before sending Escape.",
          "observe": "Save a checkpoint now. Bank 1 is writing track 3, physical sector 1. The source starts at $0000. The image still has the old party.",
          "inspect": [
            { "label": "Block request", "address": 112, "space": "ram" },
            { "label": "Party Y", "file": "/BRITANNIA/PRTY.DATA", "address": 3, "space": "prodos" },
            { "label": "Live coordinates", "address": 0, "space": "ram" },
            { "label": "Scratch byte", "address": 70, "space": "ram" }
          ],
          "limit": 1500000,
          "when": [
            { "address": 112, "bytes": [28, 0, 3, 1] }
          ],
          "key": "Escape"
        },
        {
          "title": "Finish the party block",
          "stop": "stops.committed",
          "prepare": "Continue from the live write or the restored checkpoint.",
          "observe": "Track 3 image sectors 7 and 6 have committed. The lists and roster still need to be written.",
          "inspect": [
            { "label": "PRTY.DATA name", "address": 37490, "space": "ram" },
            { "label": "Party Y", "file": "/BRITANNIA/PRTY.DATA", "address": 3, "space": "prodos" },
            { "label": "Live coordinates", "address": 0, "space": "ram" }
          ],
          "limit": 80000,
          "when": []
        },
        {
          "title": "Finish the save",
          "stop": "stops.done",
          "prepare": "Continue until the game prints Done.",
          "observe": "Export Britannia now. Restore the in-flight checkpoint and repeat the last two stops for a second export.",
          "inspect": [
            { "label": "Live coordinates", "address": 0, "space": "ram" },
            { "label": "Party Y", "file": "/BRITANNIA/PRTY.DATA", "address": 3, "space": "prodos" },
            { "label": "Roster", "file": "/BRITANNIA/ROSTER", "address": 0, "space": "prodos" },
            { "label": "Roster name", "address": 37583, "space": "ram" }
          ],
          "limit": 5000000,
          "when": []
        },
        {
          "title": "Request Dwelling again",
          "stop": "stops.exchange",
          "prepare": "Leave Britannia mounted while the game checks for Dwelling.",
          "observe": "Swap to Dwelling from the disk set to resume play.",
          "inspect": [
            { "label": "Volume pointer", "address": 5668, "space": "ram" }
          ],
          "limit": 1000000,
          "when": [
            { "address": 5668, "bytes": [212, 21] }
          ]
        },
        {
          "title": "Return to the hut",
          "stop": "stops.command",
          "prepare": "With Dwelling mounted, acknowledge the prompt.",
          "observe": "You are back at the command prompt. Fresh boot Program with the exported Britannia to verify persistence.",
          "inspect": [
            { "label": "Live coordinates", "address": 0, "space": "ram" },
            { "label": "Table edge", "address": 14647, "space": "ram" }
          ],
          "limit": 1500000,
          "when": [],
          "key": "Escape"
        }
      ]
    }
  ]
}
```
