# Machine parity

Which earlier Dromaios emulators can the shared platform replace? Compare
the tasks someone could perform in each original, including its inspection
tools. The [CPU report](../cpus/coverage.md) measures a different question.
An implemented instruction set alone says little about booting a disk or
following a sprite from memory to the screen.

## At a glance

**Met** means the main reference workflows have working equivalents.
**Partial** means a named capability is still missing. **Absent** means
the hardware profile is unavailable. Follow the links for the tested
configurations and limits. A machine can exceed the reference in one
area and still have gaps in another.

| Machine | Running software | Inspection and controls | Evidence in Dromaios | Remaining reference work |
| --- | --- | --- | --- | --- |
| [Altair 8800][altair] | Partial | Partial | [Enter a program](altair-program.md) and [load 4K BASIC from tape](altair-basic.md) | Bring the 64 KiB panel, output lights, status indicators and live 8080 tools together for *Kill the Bit*. |
| [Apple II Plus][apple] | Partial | Partial | [DOS and Applesoft](apple2.md#replacement-progress), [Mystery House](../software/mystery-house.md#save-a-game-and-resume-after-a-fresh-boot) and [Ultima IV](../software/ultima-iv.md#acceptance-and-independent-comparison) | Paddle timers, push buttons and elapsed clocks per Applesoft subroutine. |
| [TRS-80 Color Computer][coco] | Met | Met | [ROM BASIC](coco.md#reference-audit), [Program Paks](../../src/machines/6809/coco.md#rom-cartridges) and [64 KiB software](../../src/machines/6809/coco.md#64-kib-ram) | No known blocker for the original workflows. |
| [Macintosh 128K][mac] | Met | Met | [Finder](mac-128k.md), [MacPaint](../../src/machines/68000/mac-128k.md#saving-and-reopening-pencil-test) and [MacWrite](../../src/machines/68000/mac-128k.md#revising-sample-memo-in-macwrite) | No known blocker for the original workflows. Supply ROM and disk images locally. |
| [IBM PC/XT][pc] | Partial | Partial | [Original BIOS and DOS](pc-xt.md#acceptance-checkpoints), [Ultima V on CGA and EGA](pc-xt-ultima-v.md#journey-onward) | Hard disk, mouse, 640×350 EGA, Windows 2.0 and a persistent disk library. |
| [Game Boy (DMG)][dmg] | Met | Partial | [Tetris graphics](../../src/machines/sm83/game-boy.md#inspecting-tiles-maps-and-sprites), [battery saves](game-boy.md#6-switch-banks-and-keep-a-game-save) and [Pokémon Red trade](game-boy.md#13-trade-between-two-trainers) | Remember and switch between multiple cartridges in a library. |
| [Game Boy Color][cgb] | Absent | Absent | [Cartridge selection](../../src/machines/sm83/game-boy.md#what-this-machine-models) currently accepts dual-mode games in DMG mode. | Color hardware, colour-aware inspectors and a *Pokémon Crystal* session. |

The [ZX Spectrum 48K](zx-spectrum-48k.md) is new to this platform. It has
no predecessor in the six repositories. The two Game Boy rows share one
repository and have distinct hardware requirements.

## What would close each gap?

- **Altair.** The [BASIC panel](../../src/machines/8080/altair-basic.md#front-panel-and-execution-state)
  shows memory at PC. The [original panel][panel] holds the last output
  for its game. Verify that a switch press changes the moving pattern,
  that the final bit can be cleared and that the halt is visible alongside
  registers, disassembly and memory. Distinguish the held display from
  instantaneous bus signals.
- **Apple II.** Read two axes and the push buttons through the guest's
  game port. Check each timer after a trigger and checkpoint restore.
  Compare nested GOSUB totals and averages with the [6502 clock](../../src/machines/6502/apple2.md#cpu-clocks).
  The existing profiler counts calls and returns. Disk writing, export
  and speaker output already go beyond the reference.
- **PC/XT.** The [old implementation][pc-status] reports Windows 2.0 with
  a mouse using host BIOS services. The [reference audit](pc-xt.md#executed-checks)
  verified DOS separately. Boot a fixed disk through guest firmware,
  exercise the mouse in Windows and reopen a saved file. Verify that
  the disk library retains edits across a browser reload.
- **Game Boy.** Switch between remembered cartridges after a browser
  reload and recover the right battery for each. For Color, the
  original core reached **NEW GAME / OPTION** with *Pokémon Crystal*
  in a headless check. Repeat that check, then verify colour output,
  input and a saved game after a cold boot.

## Comparison boundaries

The [CoCo](../../src/machines/6809/coco.md#using-the-laboratory) adds
working cassette, disk, joystick and sound devices. On the Macintosh,
the [Sony driver](../../src/machines/68000/mac-128k.md#from-the-sony-driver-to-the-boot-blocks)
does the disk transfer that the original handled for the guest.
These are useful replacements even though physical timing remains approximate.

The links below pin the original main branches used for this comparison.
Some require repository access. Unpublished Pokémon inspectors and
real-mode 286 experiments are leads for later work. They do not establish
shipped features. The Altair CP/M, PC/386 and Game Boy Advance placeholders
likewise carry no parity requirement.

Update a row when a reference workflow changes. Link the acceptance
record in the machine or software guide and remove the corresponding gap.
Keep individual measurements and reproduction steps in those guides.

[altair]: https://github.com/jtauber/dromaios-altair/blob/09e3fa0bc527e51a49db2ecdf98ff8014473e83d/index_panel.html
[panel]: https://github.com/jtauber/dromaios-altair/blob/09e3fa0bc527e51a49db2ecdf98ff8014473e83d/js/panel.js
[apple]: https://github.com/jtauber/dromaios-apple2/tree/569baf98006f61e80ed93c36aa4f8d9ae23011d3
[coco]: https://github.com/jtauber/dromaios-coco/tree/099aeb7c54f0a3d27299bcad490ad883ead9fa6f
[mac]: https://github.com/jtauber/dromaios-mac/tree/9fa206830687b3ccdec4943d7ea5e318d6ba05ee
[pc]: https://github.com/jtauber/dromaios-pc/tree/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54
[pc-status]: https://github.com/jtauber/dromaios-pc/blob/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54/ARCHITECTURE.md#current-status
[dmg]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/index_dmg.html
[cgb]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/index_cgb.html
