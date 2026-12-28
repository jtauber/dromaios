# Ultima IV on the PAL Commodore 64

Use the [Drive 8 walkthrough](../../src/machines/6510/commodore-64.md#ultima-iv-in-drive-8)
to play. This check covers the 2006 two-disk 1541 edition. The Apple II
[party and combat investigation](ultima-iv.md#reach-britain-and-recruit-its-bard)
provided a destination and a companion. The C64 uses a different bridge
crossing, command reader, disk layout and combat code.

## Media

Use the [laboratory ROMs](../machines/commodore-64.md) including the 1541
DOS ROM. Put these private media in the same directory as the C64 and
DRIVES directories. The two hashes distinguish this edition from the
original four sides and the later remaster.

| File | First PRG | SHA-256 |
| --- | --- | --- |
| `ultima-iv-start.d64` | ULTIMA IV 1541 | `bdd61495abc57776b63f3d40d2358c08837e5bcd32d9b5248a7ee4fc490e8c28` |
| `ultima-iv-play.d64` | SAVE GAME EDITOR | `9b6c1d876039127934a2c271bc730367b534530fa67139dafa630bec05e057da` |

```sh
npm run build
C64_ULTIMA_IV_MEDIA=media/commodore-64 node --test dist/tests/site/c64-ultima-iv.test.js
```

The [opt-in test](../../tests/site/c64-ultima-iv.test.ts) runs two cold
boots through the KERNAL and real drive code. It reads both input files
without modifying them. The program runs with every trainer option off.

## Reference boot and exchange

Use PAL x64sc 3.11 with the same ROMs. Give VICE its own writable copy of
Play, initially identical to the clean input. These options keep the drive
CPU running and disable the serial shortcuts.

```sh
x64sc -default -model c64 -seed 1 -drive8type 1541 -drive8truedrive \
  +trapdevice8 -drive8idle 0 -drive8wobbleamplitude 0 -8 ultima-iv-start.d64
```

At the first `$E5CD` keyboard wait type `LOAD"*",8,1`. The loader returns
to the editor. RUN reaches `$080D` via SYS 2061.

### The brown introduction

The loader uses two independent effects. Trace stores to `$D011–$D018`.
On line 250 the store at `$C25A` selects 24 rows (`$13`). The 24-row
bottom comparison on line 247 has already passed. The VIC therefore
[leaves the border open](../../src/components/devices/specifications/mos-6569.md#missing-a-border)
through the frame boundary. Expanded sprites cover the sides above
and below the normal picture. On line 49 the store at `$C1CA` restores
25 rows (`$1B`).

The text runs across lines 147–154. On line 147 the store at `$C20A`
sets the low three bits of `$D016`. Reducing the delay by one moves
the lettering a dot to the left. The store at `$C21B` restores `$C8`
before the next row. After zero the program advances the text one
character in the matrix at `$E1E0` and starts again at seven.

To repeat the comparison, stop at `$C20A` with A = `$CF` and the
little-endian pointer at `$C23E` equal to `$C45C`. Use `until $c1ca`
to finish the frame and take an unscaled BMP. Alternate `until $c20a`
and `until $c1ca` for eight more pictures. The last pointer is `$C45D`.
Read each BMP bottom to top, high nibble first, one byte per colour
index. All 940,032 indices agreed across the nine 384 × 272 rasters.
The SHA-256 of their concatenation in time order is
`a1f1c32dade2f2a5d7358a3583219646973b1c94d0203cd4cff02abc81a67461`.

On the fourth frame Dromaios reaches `$C20F` at PAL clock 85,002,031,
line 150, cycle 37. With a four-dot delay the beam is crossing the T
and I of ULTIMA. The fetched patterns for T, I and M are `18 18 6B`.
The T is screen code `$14` at `$E1F3`. Save a checkpoint here and run
to `RAM:C1CA`. Reload the page, restore the checkpoint and run to the
same breakpoint. Both runs stopped at clock 85,015,318 with identical
complete snapshots, including the screen and Drive 8.

### Start Game

Press Space at the brown intro and wait for Start Game. The complete
options screen still matches VICE with SHA-256
`0b6ce72c6784699fa7c994f74bbb14bbe89a66bd84cfcb953ea5752c000a765a`.

Press Return, then Space at the title. Initiate a new game with I,
DROMAIOS, Return, M and A for all the answers. In the VICE monitor, use
`until $40b5` after the last story screen. The instruction is `CMP $C6`.
The same bytes can already be in RAM while Start is still loading.
Changing disks then can strand the loader at `$421D`, flashing the border.
Use `attach "play-copy.d64" 8` only at the prompt. Give the mechanism
time to settle before Space. The reference allowed `step 160000`
(hexadecimal instruction count). Pressing Space immediately after
attachment can leave the C64 polling CIA2 at `$A4A1`. In the laboratory,
**Play disk ready** checks the drive sensor and the keyboard before
allowing the next key.

After Space, use `until $408f`. This is a call to the command reader at
`$0800`. Use `bank ram` for inspection and `bank cpu` before continuing.
Neither emulator boots the editor that appears first on the Play disk.

## Walk to Britain

Use `$10/$11` for X/Y, `$1B` for mode, `$1F` for party size and
`$22/$23` for the two moons. The following positions are decimal.
For a VICE map step, press the switch until `$4092`, release it and
continue to `$408F`. For example, north is `km 5 6 on`, `until $4092`,
`km clear`, `until $408f`. South is row 6 column 7, west 5/5, east 6/2
and Space 7/4. Use `$70EB` as a second breakpoint while passing turns
outside Britain. Combat can interrupt the return to `$408F`.

| Stop | Dromaios | VICE reference |
| --- | --- | --- |
| First world command | (231,136), one mage, 200 HP | Same |
| Moongate approach | N × 5, W × 6, S × 2, W to (225,133) | N × 7, W × 6, S × 2, W to the same cell |
| West with moons 0/1 | (96,102) on move 15 | (96,102) on move 17 |
| Britain | W × 12, S × 2, W × 2, S × 2 to (82,106) | W × 12, S × 2, W × 2, S × 3 to (82,106) |
| Enter with E | (1,15), mode 2 | Same |
| West of Iolo | E × 18, S × 9, E × 7, S × 5, E to (27,29) | Same destination after a detour at the bridge |
| Talk east | T then east reaches `$8A36` | Same conversation with the bard |
| JOIN and Return | `$1F` changes from 1 to 2 | Same, with Iolo at 300 HP |
| Leave through (0,15) | West calls `$8398`, Y confirms, (82,106), mode 1 | Same party outside Britain |

The town path crosses the bridge at Y 24. Turning at Y 23, as on the
Apple II route, left the party blocked against the rail. Both characters'
names are present before recruitment. The bytes `C9 CF CC CF 00` at
`$AA20` identify Iolo even when the party count is still one.

## Combat

The cases below came from separate runs. Input timing changes the
random sequence. Even in VICE, replaying from power-on without the
monitor snapshots changed the encounter turn. Use the command prompts
and the enemy positions to decide when to attack.

| Observation | Dromaios | VICE |
| --- | --- | --- |
| Passes before the encounter | 22 | 41 |
| Mode and reader | `$1B = $80`, `$70EB` | Same |
| Mage and Iolo | (5,7) and (4,8) | Same |
| Enemy types in `$AD50–$AD5F` | Three `$C0` orcs and one `$A4` troll | Same |
| Initial enemy HP by occupied slot | 42, 58, 61, 111 | 57, 45, 40, 57 |
| Victory | Move 139, no active enemies | Move 169, no active enemies |
| Mage HP / XP | 114 / 131 | 168 / 125 |
| Iolo HP / XP | 300 / 247 | 300 / 246 |

At `$70EB`, `$45` selects 1 for the staff or 2 for the sling. A asks
for a direction at `$829C`. The laboratory retries a missed single key
only while the original call is outstanding. Enemies use parallel arrays
at `$AD00` (X), `$AD10` (Y), `$AD40` (binary HP) and `$AD50` (type).
Characters use `$AD80` and `$AD90` for combat X and Y. Read character
HP and XP as packed decimal at offsets 24 and 28 of each 32-byte record.

Each pair below gives the mage's turn followed by Iolo's. N, E, S, W
mean a step. AN means Attack then North, and P means Pass. A multiplier
repeats the pair. In VICE, a tap held the switch for `step 3800` and
released it for `step 4600` before continuing to the next prompt.

| Run | Rounds in order |
| --- | --- |
| Dromaios | (N, AN) × 3, (AE, AN) × 2, (AN, AN) × 4, (AN, N) × 4, (AN, AE) × 4, (AE, AN) × 3, (AE, AE), (P, P) × 7 |
| VICE | (N, AN), (N, N), (N, AN) × 2, (AN, AN) × 5, (AE, N), (AE, AN), (AE, AW), (AE, E), (AE, N) × 2, (AE, AE), (E, AS), (AE, AS) × 2, (E, E) × 3 |

In both fights the last orc fled. The screen reported victory and
control returned to the world reader. Starting at the first mage
prompt in Chromium, all 28 rounds took 56 turns and 35 direction
prompts for attacks. The resulting party matched the headless run.

## The save and two cold boots

Capture `$10–$2F` and `$AA00–$ABFF` **before** Q. The game updates
preallocated files. The first two bytes of each sector link to the
next sector. Each PRG starts with a little-endian load address.

| File | Track/sector | Image offset of first payload byte | Data |
| --- | --- | --- | --- |
| S80 | 19/5 | `$17D04` | First 252 party bytes, starting at `$AA00` |
| S80 | 19/6 | `$17E02` | Next 254 bytes |
| S80 | 19/7 | `$17F02` | Final six bytes |
| S1A | 19/0 | `$17804` | 32 world bytes, starting at `$10` |

Drive 8 wrote sectors 3, 4, 5, 6, 7 and 0 of track 19. At PAL clock
427,718,114 the C64 was waiting at `$A4A4` while the drive had written
1,321 bits of sector 5. The stop threshold is 1,320 bits. The two CPUs
advance independently between instruction boundaries. Restore the named
checkpoint after a page reload, check that the disk is writable and
continue through sector 0 to `$408F`. The complete machine snapshots
and both 174,848-byte exports agreed. The Dromaios test export had SHA-256
`06766f1e5e4b51b443d4287ccada17b82609b0c946207d75453703d700cb271c`.

A fresh boot means starting both computers again with Start in Drive 8.
Select J at the title menu. Wait for the disk request and attach the
export. In VICE allow `step 180000` before Space, then run to `$408F`.
Each emulator loaded both saves. Dromaios and VICE agreed on all
32 world bytes at `$10–$2F` and 512 party bytes at `$AA00–$ABFF` for
each disk. Both parties were at (82,106). The VICE save resumed at
move 169 and the Dromaios export at move 139. The latter's party SHA-256 was
`9859ef4ec847a4308b00349e38b59a5c39f1eacaee7c7264e61c6f9aa671e7eb`.
The game reset the moons to 0/0. The comparison uses the pre-Q world
record because the live counter advances again after the write.

The raster changes while the display is being drawn. At the first
command after the cross-load the two screen captures differed at 808
dots. After 40,000 more PAL clocks in Dromaios and `step 3400` in VICE,
20 dots differed, confined to the castle flag and the input cursor. The
party readout agreed in both captures.
