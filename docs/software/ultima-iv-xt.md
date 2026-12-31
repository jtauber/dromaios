# Ultima IV on the IBM PC/XT

How does a single increment in Britain turn into a second name on the
screen after power-off? Follow Iolo from the roster in RAM to a DOS file,
then watch the XT read that file into a fresh machine.

## Prepare Drive C

Use the [EGA and fixed disk XT](../../src/machines/8088/pc-xt-ega-fixed.md)
with the November 1982 XT BIOS, BASIC C1.10, the September 1984 EGA ROM
and IBM fixed disk adapter ROM 5000059. Leave A empty.

Start with the [clean MS-DOS 3.30 fixed disk](../machines/pc-xt.md#6-ms-dos-from-a-fixed-disk)
and extract the [PC Games edition](https://ultima.thatfleminggent.com/u4download.html)
into a separate directory. Keep the original uppercase filenames and supplied
saves. The archive used here had SHA-256
`94aa748cfa1d0e7aa2e518abebb994f3c18acf7edb78c3bd37cd0a4404e6ba74`.

```sh
node scripts/make-xt-ultima-iv.ts XT-C.IMG extracted-game ULTIMA-IV.IMG
```

The builder checks both inputs, places the 148 game files in `C:\ULTIMA4`
and adds an AUTOEXEC.BAT that runs ULTIMA. It refuses to overwrite an
existing output. Keep a clean copy. Starting a new game replaces the
party on the mounted copy. The addresses below depend on this DOS layout.

Open the [laboratory](https://microcomputer.world/machines/ibm-pc-xt/laboratory/ega-fixed/),
load the four ROMs, use **Mount…** for C and select **Ultima IV**
in the Walkthrough panel. Use Unlimited during startup. The first graphics stop
catches the mode request before any title pixels appear. Let the signature
start, press Space, then choose a route at the menu.

## Reach Britain

* **Create a mage.** Press I, type `dromaios`, Enter, M. Advance the story
  with Space and choose A at all seven dilemmas. After the last two pages,
  the launcher runs AVATAR.EXE. The mage starts at (231,136) with 200 HP.
* **Resume a saved game.** Press J. The distribution includes an existing
  party. To start at Britain use an export made there with Q.

The map coordinates are decimal. Watch X and Y at `$24E98` and `$24E99`.
Go north to Y 131, west across the bridge to X 225 and south to Y 133.
Trees can cost an extra turn. If trolls stop you on the bridge, finish
combat before continuing. Save a laboratory checkpoint just east of the
moongate. When the two moon phases at `$24EA2` and `$24EA4` are 0 and 1,
step west into (224,133). Check that you arrive at (96,102). If the gate
takes you elsewhere, restore and adjust the timing. The recorded crossing
took six Up, six Left, two Down and one Left.

Go west to X 84, south to Y 104, west to X 82 and south to Y 106.
Check coordinates after slow progress. Before entering Britain, press Q
and wait for the next prompt. Export C as `BRITAIN.IMG` to take the same
mage into another emulator. Q saves the current turn, then play continues.

## Recruit the bard and fight

Press E. From (1,15) go east 18, south 9, east 7, south 5 and east once.
The town bridge crosses at Y 24. From (27,29) talk east with T and Right,
then type JOIN and Enter. Use **Iolo joins** to see the result of the
increment at `0CAB:A393`. The second 39-byte record already contained
Iolo's name and statistics. The count at `$24E9C` makes him active.

Retrace your steps, then go west off the map. Outside Britain, travel east
to X 94, north to Y 103, east to X 98, north to Y 102 and east to X 101.
The detour avoids stepping into the active gate at (96,102). Save a
checkpoint on the bridge. Press Space to pass if the trolls have yet to
appear. A battle can interrupt the journey sooner.

The same BIOS keyboard call at `0CAB:17D4` handles both world commands
and combat. Follow SP in Registers. It was `9F4A` in the world and
`9F2C` at each character's combat prompt. Watch the white square to see
whose turn it is. Move the mage next to a troll and keep Iolo's line
of fire clear. Use A followed by an arrow to attack and Space to pass.
An enemy that flees still takes turns until it leaves the map.

## From RAM to the disk and back

At **Victory!**, use **Write the party** and Q. In DOS service 40h,
DS:DX points to the party record at `1BB8:9144`. Its 502 bytes include
the following little-endian fields.

| Field | File offset | Physical RAM |
| --- | --- | --- |
| Move count | `$004` | `$24CC8` |
| Mage HP and experience | `$008`, `$00C` | `$24CCC`, `$24CD0` |
| Iolo HP and experience | `$02F`, `$033` | `$24CF3`, `$24CF7` |
| X and Y | `$1D4`, `$1D5` | `$24E98`, `$24E99` |
| Active characters | `$1D8` | `$24E9C` |

DOS stages the file in a sector buffer. In the ULTIMA4 directory the
entry at image offset `$126E80` starts PARTY.SAV at cluster 161.
The first data sector is 66, so the file starts at sector
`66 + (161 − 2) × 8 = 1338`, or image offset `$A7400`.
Channel 3 transfers the entire 512-byte sector. The first half ends at
`$A74FF`. At that instant the controller has received the HP and experience
fields. The party count is still to come. The final ten bytes lie beyond
the file.

1. At **Halfway through the sector** use **Inspect transferred byte**.
   **Locate in Files** opens `C:\ULTIMA4\PARTY.SAV` at file offset `$FF`.
   Follow the DOS write to its program buffer at `$24CC4`. DOS read the old
   sector during the write call and flushed it during close. The channel 3
   write at this stop comes from `$0B53F` in the buffer starting at `$0B440`.
   Save a laboratory checkpoint here.
2. Run to **Back in Britannia**, letting DOS finish the directory and
   MONSTERS.SAV writes too. Export C. Reload the page, restore the named
   checkpoint and finish again. Both 10,653,696-byte exports should agree.
   In **Whole file**, the replay records only the last 246 file bytes from
   RAM `$0B540`. Enter offset `1D8` to check the party size in the export.
3. Mount the export, choose **Fresh power-on**, then J. Stop at **Read the
   party**. DOS service 3Fh has just returned `AX = 01F6`. This is the
   point to compare all 502 bytes with the file. The game soon changes
   the time and moon fields. Continue to verify both names and HP.

## Watch the party count

At **Write the party**, add two **File byte** write stops for
`C:\ULTIMA4\PARTY.SAV` at offset `1D8`. Choose **DOS return** for one and
**Disk transfer or rename** for the other. Run to the DOS return at
`0CAB:20A1`. The game supplied the party count, `02`, at `$24E9C` and DOS
accepted all 502 bytes. The new party count has yet to reach the controller.

Continue to **Halfway through the sector** and save **Half sector**. Run to
the disk watch. During close, channel 3 takes `02` from `$0B618` for image
offset `$A75D8`. Compare **Program buffer** and **DMA buffer**. Reload the
page, restore **Half sector** and run again. The same transfer stops the XT.
The earlier program call is outside the replay, so its link disappears.
Continue to **Back in Britannia** before exporting.

## Interrupt a two-file save

Disable the file watches. Restore **Half sector** and open **DMA / disks →
C writes**. Choose **Every sector** and run four times. The controller
holds the first 256 bytes in its buffer at the checkpoint. The disk still
contains the old party until the last byte arrives from `$0B63F` before
`C800:0771`. The inspector records the instruction about to execute when
DMA ran. The debugger pauses at the following instruction boundary.

| Write | Sector | Image offset | What changed |
|---|---|---|---|
| 1 | 1338 | `$0A7400` | 17 bytes change in `PARTY.SAV`. The party count is now two. |
| 2 | 2359 | `$126E00` | The party directory timestamp changes at sector offset `$96`. |
| 3 | 1250 | `$09C400` | Eight bytes change in the 256-byte `MONSTERS.SAV`. |
| 4 | 2358 | `$126C00` | The monster directory timestamp changes at sector offset `$1B6`. |

Select each write in the history and choose **Export disk at this write**.
Reload the page, restore **Half sector** and repeat. The four images
should match the original four byte for byte. To go straight to the
second file, choose **Sector number** and enter `1250`.

Cold-boot each export and choose **Journey**. All four restore the same
502 party bytes at **Read the party** and the same EGA picture at **Back
in Britannia**. Compare `MONSTERS.SAV` too. The first two disks still have
the old monsters. Neither file changes size or needs another cluster,
so both FAT copies agree throughout. A valid allocation chain and a
familiar picture can hide an interrupted save.

## Laboratory stops

```json
{
  "id": "ultima-iv-xt",
  "adapter": "ega-fixed",
  "title": "Ultima IV · Recruit Iolo and save the party",
  "setup": "Use the PC Games edition on the MS-DOS 3.30 fixed disk made by scripts/make-xt-ultima-iv.ts. Leave A empty. Use Unlimited for startup. Pause before each action, click the screen to send keys and run to the selected checkpoint.",
  "steps": [
    {
      "title": "Select 16-colour graphics",
      "execution": "0CAB:1B55",
      "boundaryLimit": 35000000,
      "prepare": "Mount ULTIMA-IV.IMG in C and start from Fresh power-on.",
      "observe": "TITLE.EXE is about to ask the EGA BIOS for mode 0Dh. AX = 000D selects 320 × 200 with four planes.",
      "expect": { "bytes": { "address": "0E605", "value": "CD 10 B8 00 A0" }, "registers": { "ax": "000D" } }
    },
    {
      "title": "Journey or initiate",
      "execution": "0CAB:3250",
      "boundaryLimit": 35000000,
      "prepare": "Run until the signature appears and tap Space to skip the animation. Run here with the menu visible.",
      "observe": "Inspect the grey dot in Journey Onward. Choose I to create a mage or J to resume your own save. The original disk already has a different adventurer.",
      "expect": { "bytes": { "address": "0FD00", "value": "CD 16 74 13 3D 03 2E" },
        "registers": { "ds": "10A8", "sp": "7864" },
        "egaPixel": { "mode": "0Dh", "x": 92, "y": 145, "index": 7, "pins": 7 } }
    },
    {
      "title": "Read the party",
      "execution": "0CAB:207F",
      "prepare": "Choose J on a saved disk or finish the seven questions and advance the last story pages on a new adventure.",
      "observe": "DOS returned AX = 01F6. All 502 bytes are at 1BB8:9144 ($24CC4). Look at $24E98 for X and Y, then $24E9C for the party count. Compare the bytes now, before the game updates its clock.",
      "memory": "24CC4",
      "expect": { "bytes": { "address": "0EB2F", "value": "73 03 B8 FF FF" },
        "registers": { "ax": "01F6", "ds": "1BB8", "dx": "9144", "cx": "01F6" } }
    },
    {
      "title": "One adventurer",
      "execution": "0CAB:17D4",
      "prepare": "Start with a mage. Use the moongate at (224,133) when the moons at $24EA2 and $24EA4 are 0 and 1. Reach Britain at (82,106). Save a checkpoint outside town.",
      "observe": "The game polls the keyboard. $24E9C is one even though Iolo already has a record at $24CF3. Press E to enter. Go east 18, south 9, east 7, south 5 and east once.",
      "memory": "24E98",
      "expect": { "bytes": { "address": "0E284", "value": "CD 16 74 13 3D 03 2E" },
        "registers": { "ds": "1BB8", "sp": "9F4A" }, "ramByte": { "address": "24E9C", "value": "01" } }
    },
    {
      "title": "Iolo joins",
      "execution": "0CAB:A397",
      "prepare": "At (27,29) in Britain press T then Right. At Your Interest type JOIN. Send Enter and run here.",
      "observe": "INC WORD PTR [931C] just changed $24E9C from one to two. Continue to see the bard's 300 HP. Retrace the route and walk west off the map.",
      "memory": "24E9C",
      "expect": { "bytes": { "address": "16E47", "value": "E8 D2 7E E8 5A 69" },
        "registers": { "ds": "1BB8" }, "ramByte": { "address": "24E9C", "value": "02" } }
    },
    {
      "title": "Fight on the bridge",
      "execution": "0CAB:17D4",
      "prepare": "From Britain go east to X 94, north to Y 103, east to X 98, north to Y 102 and east to the bridge at (101,102). Pass with Space until the trolls appear.",
      "observe": "The keyboard poll is now inside combat, with SP = 9F2C. Inspect the first digit of Iolo's row. Move with the arrows or use A and a direction. The mage has a staff and the bard a sling.",
      "memory": "24E98",
      "expect": { "bytes": { "address": "0E284", "value": "CD 16 74 13 3D 03 2E" },
        "registers": { "ds": "1BB8", "sp": "9F2C" }, "ramByte": { "address": "24E9C", "value": "02" },
        "egaPixel": { "mode": "0Dh", "x": 192, "y": 17, "index": 7, "pins": 7 } }
    },
    {
      "title": "Write the party",
      "execution": "0CAB:209F",
      "prepare": "Once Victory! returns you to the world, press Q and run here.",
      "observe": "INT 21h service 40h will write CX = 01F6 bytes from $24CC4. The party count is at offset $1D8 in PARTY.SAV. Record the move count at $24CC8 and both HP values at $24CCC and $24CF3.",
      "memory": "24CC4",
      "expect": { "bytes": { "address": "0EB4F", "value": "CD 21 73 03 B8 FF FF" },
        "registers": { "ax": "40B8", "ds": "1BB8", "dx": "9144", "cx": "01F6" },
        "ramByte": { "address": "24E9C", "value": "02" } }
    },
    {
      "title": "Halfway through the sector",
      "execution": "C800:0771",
      "prepare": "Continue from Write the party. Use this stop during Q, since character creation also writes this sector.",
      "observe": "DMA channel 3 just took byte 256 from the DOS buffer. Save a checkpoint named Half sector. In Files, watch offset 1D8 for the party count. On replay choose DMA / disks → C writes → Every sector. Export after sector 1338 for the new party with the old monsters. Turn stops off to finish.",
      "event": { "kind": "dma", "channel": 3, "disk": { "offset": 685311, "direction": "memory-to-disk", "value": 0 } }
    },
    {
      "title": "Back in Britannia",
      "execution": "0CAB:17D4",
      "prepare": "Run here from Half sector before exporting C. Mount the export, choose Fresh power-on and J, then repeat Read the party and this stop.",
      "observe": "Both names are back. Compare the saved coordinates and HP. The move count on disk precedes the turn consumed by Q.",
      "memory": "24E98",
      "expect": { "bytes": { "address": "0E284", "value": "CD 16 74 13 3D 03 2E" },
        "registers": { "ds": "1BB8", "sp": "9F4A" }, "ramByte": { "address": "24E9C", "value": "02" } }
    }
  ]
}
```

## Reference run

The [XT acceptance test](../../tests/machines/8088/pc-xt/rom-ultima-iv.test.ts)
uses two cold boots. After building, set `XT_BIOS_ROM`, `XT_BASIC_ROM`,
`XT_EGA_ROM`, `XT_FIXED_ROM` and `XT_ULTIMA_IV_DISK` to the four ROM paths
and the clean image from the builder. Run
`node --test dist/tests/machines/8088/pc-xt/rom-ultima-iv.test.js`.
All writes go to private copies. The test replays the creation keystrokes
at recorded 8088 instruction boundaries, then uses the game's keyboard
polls to play one command at a time. A change to CPU or disk timing can
alter this particular route.

For the comparison use [PCjs PCx86](https://github.com/jeffpar/pcjs/tree/99621d6396a085f785d0090b7ce2e820ed1b5e66/machines/pcx86/modules/v2)
with the IBM 5160, 8088, 640 KiB, US83 keyboard, motherboard SW1
`01001111`, 256 KiB EGA with switches `0110` and an XT type 3 hard
disk. Use the same four ROMs, an empty floppy drive and the raw C image.
PCjs skipped the BIOS memory count. Both machines ran the disk's own
DOS and launcher, selected mode 0Dh and created a 200 HP mage at
(231,136). Attribute rolls differed. In the first PCjs run trolls
attacked on the way to the gate. That solo battle ended in victory.

To compare recruitment and the two-person encounter from the same
character state, the PCjs run resumed the single-mage export made by
Dromaios just outside Britain. That file holds move 36. Dromaios also
loaded the export, walked to Iolo and recruited him. The regression test
plays through from character creation without an intermediate reload.
Both emulators entered Britain at (1,15), recruited Iolo on move 78
and left town on move 120.

### Compare the EGA display

For pixel (X,Y) read the four plane bytes at offset
`40 × Y + floor(X / 8)`. Bit `7 − (X mod 8)` of plane 0 supplies the low
bit of the index. Planes 1–3 supply the other bits in order. Check that
the attribute registers are `00–07` and `38–3F` in hexadecimal before
comparing the row-major indices. The two emulators agreed on these
rectangles, including the backgrounds.

| Observation | Origin and extent | Matching pixels |
| --- | --- | ---: |
| Title lettering between the dragons | (56,0), 208 × 96 | 19,968 |
| Story page as the portal appears | (0,0), 320 × 200 | 64,000 |
| Roster after Iolo joins | (192,0), 128 × 72 | 9,216 |
| Roster and food at the bridge | (192,0), 128 × 72 | 9,216 |
| Victory message | (192,176) in Dromaios and (192,152) in PCjs, 128 × 8 | 1,024 |

The portal frame's SHA-256 is
`975e84524d5010b0915ec116a8aa7b3b5c16e1e6a5fea4f58519e33bfda616df`.
On the earlier tree page 36 pixels differed, all in the spinning cursor.
The animated water, moving townspeople and moon phases also make a
whole-screen match unreliable during play. Three more passes had
scrolled the PCjs victory line up three rows.

### Compare the fight and recovery

Both parties fought at (101,102). In each run the mage killed a troll,
earned seven experience points and saw victory after the last enemy
fled. Different encounter sizes and attacks produced different saves.

| PARTY.SAV field | Dromaios | PCjs |
| --- | ---: | ---: |
| Moves | 178 | 167 |
| Mage HP / XP | 86 / 132 | 195 / 132 |
| Iolo HP / XP | 300 / 240 | 293 / 240 |
| Food in hundredths | 29,820 | 29,842 |
| Gold | 200 | 200 |

In the laboratory, the halfway stop reported a busy controller at
sector 1338, position 256. Restoring after a browser reload produced
a byte-identical disk. The browser also booted that export and showed
both characters at (101,102). The native test checks the complete
machine snapshot after both finishes.

For the cross-check, mount the **Dromaios victory export** in a fresh
PCjs machine and choose J. Break at `0CAB:207F` on return from the read
with `AX = 01F6`. The two machines and the exported file agreed on all
502 bytes, including HP, experience, food and coordinates. The SHA-256
of that record is
`3c101ea75aff92ac6a60e9a1f7f0a7a70cb6ddf8918d4612e8a8a0313e6d3242`.

The reverse transfer also worked. After a fresh boot of the PCjs export,
Dromaios read all 502 bytes unchanged and displayed the move-167 party
at (101,102), with 195 and 293 HP. Its party record had SHA-256
`825d97420fa1f748b0eff47f48f6aff72db56edf640d9096fb04029cb15e32eb`.
