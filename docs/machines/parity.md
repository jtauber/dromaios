# Machine parity

Which earlier Dromaios emulators can the shared platform replace? Compare
the tasks someone could perform in each original, including its inspection
tools. The [CPU report](../cpus/coverage.md) measures a different question.
An implemented instruction set alone says little about booting a disk or
following a sprite from memory to the screen.

## At a glance

**Met** means the main reference workflows have working equivalents.
**Partial** means a named capability is still missing. **Absent** means
that part of the reference has no equivalent yet. Follow the links for the tested
configurations and limits. A machine can exceed the reference in one
area and still have gaps in another.

| Machine | Running software | Inspection and controls | Evidence in Dromaios | Remaining reference work |
| --- | --- | --- | --- | --- |
| [Altair 8800][altair] | Met | Met | [64 KiB front panel](../../src/machines/8080/altair-panel.md), [Kill the Bit and checkpoint replay](../../src/machines/8080/altair-panel.md#follow-one-rotation) and [4K BASIC from tape](altair-basic.md) | No known blocker for the original workflows. |
| [Apple II Plus][apple] | Met | Met | [DOS and Applesoft](apple2.md#replacement-progress), [paddles](../../src/machines/6502/apple2.md#the-game-port), [GOSUB timing](../software/apple2p-rom.md#profiling-applesoft-subroutines), [Mystery House](../software/mystery-house.md#save-a-game-and-resume-after-a-fresh-boot) and [Ultima IV](../software/ultima-iv.md#acceptance-and-independent-comparison) | No known blocker for the original workflows. |
| [TRS-80 Color Computer][coco] | Met | Met | [ROM BASIC](coco.md#reference-audit), [Program Paks](../../src/machines/6809/coco.md#rom-cartridges) and [64 KiB software](../../src/machines/6809/coco.md#64-kib-ram) | No known blocker for the original workflows. |
| [Macintosh 128K][mac] | Met | Met | [Finder](mac-128k.md), [MacPaint](../../src/machines/68000/mac-128k.md#saving-and-reopening-pencil-test) and [MacWrite](../../src/machines/68000/mac-128k.md#revising-sample-memo-in-macwrite) | No known blocker for the original workflows. Supply ROM and disk images locally. |
| [IBM PC/XT][pc] | Met | Met | [Original BIOS and DOS](pc-xt.md#acceptance-checkpoints), [persistent library](pc-xt.md#7-persistent-disk-library), [EGA from drive C](pc-xt.md#8-ega-and-fixed-disk), [640×350 EGA](pc-xt.md#9-640350-ega), [Microsoft serial mouse](pc-xt.md#10-microsoft-serial-mouse), [Windows 2.0 and Write](pc-xt.md#11-windows-20), [Ultima V on CGA and EGA](pc-xt-ultima-v.md#journey-onward) | No known blocker for the original XT workflows. |
| [Game Boy (DMG)][dmg] | Met | Met | [Tetris graphics](../../src/machines/sm83/game-boy.md#inspecting-tiles-maps-and-sprites), [cartridge library](game-boy.md#14-switch-cartridges-independently) and [Pokémon Red trade](game-boy.md#13-trade-between-two-trainers) | No known blocker for the original workflows. |
| [Game Boy Color][cgb] | Met | Met | [Colour display and video DMA](game-boy-color.md#2-colour-display-and-video-dma), [colour inspectors](../../src/machines/sm83/game-boy-color.md#using-the-laboratory) and [saving and continuing Pokémon Crystal](game-boy-color.md#3-laboratory-and-software) | No known blocker for the original workflows. |

The [ZX Spectrum 48K](zx-spectrum-48k.md) is new to this platform. It has
no predecessor in the six repositories. The two Game Boy rows share one
repository and have distinct hardware requirements.

## Comparison boundaries

All six reference repositories now have working equivalents for the
workflows compared here. The [original PC implementation][pc-status]
reports Windows 2.0 using host BIOS services. The [XT walkthrough](../../src/machines/8088/pc-xt-ega-fixed.md#a-page-in-windows-write)
uses IBM's option ROMs and a DOS serial mouse driver.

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
[apple]: https://github.com/jtauber/dromaios-apple2/tree/569baf98006f61e80ed93c36aa4f8d9ae23011d3
[coco]: https://github.com/jtauber/dromaios-coco/tree/099aeb7c54f0a3d27299bcad490ad883ead9fa6f
[mac]: https://github.com/jtauber/dromaios-mac/tree/9fa206830687b3ccdec4943d7ea5e318d6ba05ee
[pc]: https://github.com/jtauber/dromaios-pc/tree/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54
[pc-status]: https://github.com/jtauber/dromaios-pc/blob/a6fb9d10f4274dbd8ba40400e0b6761aec1d4b54/ARCHITECTURE.md#current-status
[dmg]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/index_dmg.html
[cgb]: https://github.com/jtauber/dromaios-gameboy/blob/1de1b072de773bc866a25dfa8289ab73d8c72ede/index_cgb.html
