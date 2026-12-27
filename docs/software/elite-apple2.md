# Elite on the Apple II Plus

At Lave you have a choice. Launch and listen to a pulse laser, or stay
docked and buy a tonne of food. A laboratory checkpoint lets you try both
from the same moment. A saved commander answers a different question.
What information survives when the computer loses power?

## Start at Lave

Use the [Apple II Plus](../../src/machines/6502/apple2.md) laboratory with
the 20 KiB `apple2p.rom` container and the DOS-order
[`elite-apple-ib-disk.dsk` published by Mark Moxon](https://github.com/markmoxon/elite-source-code-apple-ii/tree/e2ca760e2a25c6219d0f6b661ff326ea2b6b0f2f/5-compiled-game-disks).
Use a clean image for the first boot. The stops depend on this edition's
code, market and disk layout. Neither image is included here.

1. In **Disk**, choose **Fresh boot** and **Insert writable copy…**.
   The original file stays untouched. Select **Unlimited** during loading.
2. In **Walkthrough**, choose **Elite · Boot to the first question** and
   **Run to checkpoint**. The drive reads the game before you see a ship
   and the question about loading a commander.
3. Choose **Elite · Flight from Lave**. Click **Run with N**, then **Next**
   and **Run with Space**. Save a laboratory checkpoint named **Lave** here.
   Jameson is docked with 100.0 credits and an empty hold.

Use **Next** and the walkthrough's Run button once per stop. Each labelled
button sends its own key through the Apple keyboard. Selecting a step alone
leaves the machine untouched. Several consecutive steps visit the same
instruction, so watch the values in Memory as well as the program counter.

## Fly and listen

Select **Normal** and enable sound. Continue the flight walkthrough.
Pressing **1** launches the ship. The first sound begins with a read at
`$955D`. The operand is `$C030`, the Apple speaker switch. The value
returned by the read is immaterial. The act of reading changes the level.
Over the launch, 1,262 such changes produce the sound.

| At the next flight pass | What to look for |
| --- | --- |
| Comma twice | Roll at `$B9` changes from `$9F` to zero, then to two. |
| X twice | Pitch at `$66` moves through zero to one. |
| Space | Speed at `$A9` increases from 12 to 13. |
| A | The trigger at `$87` reads `$FF`. The laser has yet to fire. |
| Continue without input | The read at `$95D2` starts twelve speaker transitions. The left beam lights (111,90). |

Open the pixel link at **See the beams**. Bit 6 of `$29B7` is set. Advance
twice. The fire flag clears on the first pass, the dot on the second. The
laser timer at `$0273` counts down from eight through six to four.

## Buy food and save VIC

Restore **Lave** and choose **Elite · Buy food and save VIC**. The first
three keys are **2**, **1**, **Return**. Food costs 3.6 credits per tonne.
The game counts tenths, so it subtracts 36 from 1,000. Watch the store at
`$6E38` leave `00 00 03 C4` at `$0298`. At this instant the hold is still
empty. The store at `$6783` puts one in the food slot at `$02A6`.

Wait for textiles, then use **X** to leave the market, **I** for disk
access and **2** to save. Enter **VIC** and **Return** with the guide.
At `$81BB` the record at `$0AF0` still has the balance and food at
offsets 9 and 23. Watch [Elite's embedded DOS](https://elite.bbcelite.com/deep_dives/file_operations_with_embedded_apple_dos.html)
write four sectors in this order. Track and logical sector numbers are decimal.

| Track | Sector | What changes |
| ---: | ---: | --- |
| 17 | 14 | The catalogue entry at image offset `$11E0B` names VIC and points to track 16, sector 15. |
| 17 | 0 | The volume allocation bitmap reserves two sectors. |
| 16 | 15 | The first pair at `$10F0C` points to track 16, sector 14. |
| 16 | 14 | The data sector starts at `$10E00`. Four zero bytes precede 110 changed bytes. |

At **Inside the sector write**, save **VIC in progress**. The load at
`$99C4` just read `$0972`, leaving the PC at `$99C7`. The controller
has shifted 209 encoded bytes with Q7 high. Compare the raw sector at
`$0800` with the upper six bits of each byte at `$0900`. For example,
`$76` at `$0804` becomes `$1D` at `$0904`. The directory already
lists VIC, yet the data sector still contains its old bytes. The Disk II model
commits a sector when the write field ends.

Run **Commit the commander**. Restore **VIC in progress** and run that
stop again. Carry is clear at `$81BE` both times. Finish the walkthrough,
acknowledge the competition number and choose **Export disk image**.

## Cold boot the export

Choose **Fresh boot** and **Insert read-only…** with the exported file.
Repeat **Elite · Boot to the first question**. Choose **Elite · Reload VIC
from disk** and follow **Y**, **1**, **VIC**, **Return**. At `$81F1` the
bytes from disk are still encoded. At `$81F6` the 77-byte record matches
the one prepared before the save. By `$8206` another copy starts at
`$4D8D`. Continue with **Space** to see Commander VIC docked at Lave with
96.4 credits, then **0** for inventory. Food should read **1T**.

## Independent comparison

The reference was [Apple2js](https://github.com/whscullin/apple2js/tree/ee0aed25f73c69d0245e86a2a5fccb3324c3056c)
with its NMOS 6502, floating-point BASIC firmware, Language Card and slot-6
Disk II. Start with zeroed main RAM in both machines to make the untouched
parts of the display comparable. Run each loader independently and supply
the same keys at the stops above. The loaders take different amounts of
time. Start the flight clock at the docked command scan at `$8425`.

At each visit to `$46F1`, read the 40 visible bytes of each of the 192
high-resolution rows in display order. All 7,680 bytes agreed on every
pass, including the instruments. The comparison covers the displayed bits,
not the emulators' different monitor filters. For sound, record each speaker
access as the 6502 instruction address and the elapsed clocks at instruction
completion. The reference reports the last bus cycle one clock earlier.
Within each pass, integrate the high intervals at 1,023,000 clocks per
second onto a fresh 48 kHz sample grid. Compare the transition sequence
and the resulting mono samples before host playback.

The reference also bought the food and saved VIC independently. Both
exports matched across all 143,360 bytes. Both machines cold-booted the
Dromaios export and displayed the same balance and cargo. Different input
timing or an existing save can change the file contents and allocation.

## Acceptance record

Set `APPLE2_ROM` and `APPLE2_ELITE` to the clean local files, build with
`npm run build` and run `node --test dist/tests/site/apple2-elite.test.js`.
The [session test](../../tests/site/apple2-elite.test.ts) and lab use the
same stops. Numbers below are decimal. Each flight entry covers one pass
ending at `$46F1`, including any intervening sound stop. SHA-256 digests
cover the visible bytes, compact JSON pairs of instruction address and
clock, and little-endian 32-bit floating-point samples.

```json
{
  "disk": {"bytes": 143360, "sha256": "42d2336c1fca9e9c474db45599ec7e6761417055d3855619a4c2fa962e4fa356"},
  "savedSha256": "a3ba5536ef634d036e663bc564002fe38912fd1b72045bfe06fc3be8213f5ec3",
  "flight": {
    "launch": {"clocks": 2859875, "display": "8eeedbdcf82792a44c7042985a9d30d8833c90c23c574c4430cd0fe6322701c8", "edges": 1262, "transitions": "3ab32564bcae11a9f922d546b89b4b8c504c5a49d23d660658f2b10745511263", "samples": 134187, "audio": "a1b94fd7192dfd29b22e1be52f5324a67ed9dcaf60f40f07e4e8a9eec5332fde"},
    "centre": {"clocks": 86223, "display": "b785d48fe817b23d7900993c1cd2343fbfcfee09225a2b641afd27da795345a1"},
    "roll": {"clocks": 99193, "display": "1459c5ad031c84cd9e300537a5f1fa6474ebc5c1d52f5f4c97c2612d94faee57"},
    "raise": {"clocks": 101884, "display": "d073583251b58e67b5c5529776f625a7564d5e5b14599cd72784cfccd5b66dc2"},
    "pitch": {"clocks": 100597, "display": "5a6b40efd2d422f53ee326cbf79204403086531364603c0ead61946633176071"},
    "faster": {"clocks": 104769, "display": "d4da8785fb4e98a6d269150c637936bc2249cf80d6298632d162fd207916db4f"},
    "trigger": {"clocks": 104577, "display": "ffda6c2e46969da1dc3cf30b19f3c5f2fdbef8120be9e1b5f1698686314ef4ec"},
    "shot": {"clocks": 130667, "display": "6a62e65f8844c7b7267376567db164b7da44e0709c4c6925c1241b4d14e0e968", "edges": 12, "transitions": "91cfa460486ad8cb7438630c899eb71bfc87c667943821886ddbe7b387d37a8b", "samples": 6131, "audio": "63635e51e747dc0e865fb93a74d31a6cae4be6b853247fd76d3c084e689e9115"},
    "clear": {"clocks": 101547, "display": "39b23e039bbacb043c3058eb40923cc22fc2a92478afab43d60a8f6e831c29ed"},
    "fade": {"clocks": 118781, "display": "ad2128d49a2758d44f56d77e61f70f79a043e24764dfd1dfc6cde93285c7ce05"}
  },
  "stops": {
    "disk": {"diskOffset": 73521, "bytes": [197, 204, 201, 212, 197, 208, 201, 195]},
    "prompt": {"address": 32786, "bytes": [32, 31, 131, 198]},
    "dock": {"address": 33829, "bytes": [32, 31, 131, 173]},
    "input": {"address": 34033, "bytes": [32, 31, 131, 240]},
    "frame": {"address": 18161, "bytes": [165, 139, 45, 194]},
    "launch": {"address": 38237, "bytes": [173, 48, 192, 32]},
    "laser": {"address": 38354, "bytes": [173, 48, 192, 230]},
    "debit": {"address": 28216, "bytes": [141, 155, 2, 132]},
    "cargo": {"address": 26499, "bytes": [153, 166, 2, 185]},
    "save": {"address": 33211, "bytes": [32, 129, 150, 176]},
    "shift": {"address": 39364, "bytes": [185, 0, 9, 200]},
    "written": {"address": 33214, "bytes": [176, 8, 32, 54]},
    "read": {"address": 33265, "bytes": [176, 213, 32, 211]},
    "decode": {"address": 33270, "bytes": [173, 240, 10, 48]},
    "backup": {"address": 33286, "bytes": [56, 96, 169, 9]}
  },
  "walkthroughs": [
    {
      "id": "elite-boot",
      "title": "Elite · Boot to the first question",
      "setup": "Choose Fresh boot and insert a writable copy of the Ian Bell disk. Use Unlimited for the loader. Repeat this stop with the exported disk before loading VIC.",
      "requires": ["stops.disk"],
      "steps": [
        {
          "title": "Load a new commander?",
          "stop": "stops.prompt",
          "prepare": "Start from fresh power-on. Leave the keyboard alone.",
          "observe": "The spinning ship asks whether to load a commander. The return address distinguishes this question from the later Space prompt. Choose Flight for Jameson or Reload for VIC.",
          "when": [{"address": 510, "bytes": [237, 126]}],
          "inspect": [{"address": 510, "label": "Return address", "space": "ram"}],
          "limit": 20000000
        }
      ]
    },
    {
      "id": "elite-flight",
      "title": "Elite · Flight from Lave",
      "setup": "Begin at the first question in Boot. Run each step once. Save a laboratory checkpoint called Lave at step 2 for the trading route. Use Normal with Sound on for flight.",
      "requires": ["stops.frame", "stops.save", "stops.prompt"],
      "steps": [
        {
          "title": "Start as Jameson",
          "stop": "stops.prompt",
          "key": "N",
          "prepare": "Decline the saved commander.",
          "observe": "The same key scan now waits for Space. Jameson has 1,000 tenths of a credit.",
          "when": [{"address": 510, "bytes": [6, 127]}, {"address": 647, "bytes": [74, 65, 77]}],
          "inspect": [{"address": 647, "label": "Active commander", "space": "ram"}, {"address": 664, "label": "Cash in tenths", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Docked at Lave",
          "stop": "stops.dock",
          "key": " ",
          "prepare": "Continue from the rotating ship.",
          "observe": "Save the Lave checkpoint here. The status screen shows 100.0 credits and a front pulse laser.",
          "when": [{"address": 179, "bytes": [8]}, {"address": 664, "bytes": [0, 0, 3, 232]}, {"address": 678, "bytes": [0]}],
          "inspect": [{"address": 664, "label": "Cash in tenths", "space": "ram"}, {"address": 678, "label": "Food", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "First launch click",
          "stop": "stops.launch",
          "key": "1",
          "prepare": "Turn sound on at Normal speed. Launch with the front view.",
          "observe": "The next LDA reads $C030. Each access toggles the speaker. Continue to hear the launch.",
          "when": [{"address": 128, "bytes": [49]}],
          "inspect": [{"address": 38237, "label": "Launch sound code", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Clear the station",
          "stop": "stops.frame",
          "prepare": "Let the launch sequence finish.",
          "observe": "The view and instruments now share one high-resolution page. The launch left a roll of $9F.",
          "when": [{"address": 169, "bytes": [12]}, {"address": 185, "bytes": [159]}],
          "inspect": [{"address": 169, "label": "Speed", "space": "ram"}, {"address": 185, "label": "Roll", "space": "ram"}],
          "limit": 1600000
        },
        {
          "title": "Centre the roll",
          "stop": "stops.frame",
          "key": ",",
          "prepare": "Tap comma once.",
          "observe": "The first tap cancels the launch roll.",
          "when": [{"address": 185, "bytes": [0]}, {"address": 128, "bytes": [44]}],
          "inspect": [{"address": 185, "label": "Roll", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Roll",
          "stop": "stops.frame",
          "key": ",",
          "prepare": "Repeat the same control.",
          "observe": "The roll byte moves from $00 to $02.",
          "when": [{"address": 185, "bytes": [2]}],
          "inspect": [{"address": 185, "label": "Roll", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Centre the pitch",
          "stop": "stops.frame",
          "key": "X",
          "prepare": "Tap X once.",
          "observe": "Pitch crosses from $80 to $00.",
          "when": [{"address": 102, "bytes": [0]}, {"address": 128, "bytes": [88]}],
          "inspect": [{"address": 102, "label": "Pitch", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Pitch",
          "stop": "stops.frame",
          "key": "X",
          "prepare": "Tap X again.",
          "observe": "The second tap takes pitch to $01.",
          "when": [{"address": 102, "bytes": [1]}],
          "inspect": [{"address": 102, "label": "Pitch", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Accelerate",
          "stop": "stops.frame",
          "key": " ",
          "prepare": "Give the ship one burst of thrust.",
          "observe": "Speed rises from $0C to $0D.",
          "when": [{"address": 169, "bytes": [13]}],
          "inspect": [{"address": 169, "label": "Speed", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Press fire",
          "stop": "stops.frame",
          "key": "A",
          "prepare": "Fire the front pulse laser.",
          "observe": "The trigger now holds $FF. The game will draw the shot in the next pass.",
          "when": [{"address": 135, "bytes": [255]}],
          "inspect": [{"address": 135, "label": "Trigger", "space": "ram"}, {"address": 627, "label": "Laser timer", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "First laser click",
          "stop": "stops.laser",
          "prepare": "Let the game act on the trigger.",
          "observe": "The next read of $C030 begins a burst of twelve speaker transitions.",
          "when": [{"address": 126, "bytes": [15]}],
          "inspect": [{"address": 38354, "label": "Laser sound code", "space": "ram"}, {"address": 627, "label": "Laser timer", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "See the beams",
          "stop": "stops.frame",
          "prepare": "Let the drawing and sound finish.",
          "observe": "The left beam crosses (111,90). The trigger has cleared and the laser timer reads eight.",
          "when": [{"address": 627, "bytes": [8]}, {"address": 126, "bytes": [15]}],
          "inspect": [{"address": 627, "label": "Laser timer", "space": "ram"}, {"address": 135, "label": "Trigger", "space": "ram"}],
          "limit": 500000,
          "pixel": [111, 90]
        },
        {
          "title": "Release the trigger",
          "stop": "stops.frame",
          "prepare": "Advance one more flight pass.",
          "observe": "The fire flag at $007E has cleared. The beam is still visible and the timer reads six.",
          "when": [{"address": 627, "bytes": [6]}, {"address": 126, "bytes": [0]}],
          "inspect": [{"address": 627, "label": "Laser timer", "space": "ram"}],
          "limit": 500000,
          "pixel": [111, 90]
        },
        {
          "title": "Clear the beams",
          "stop": "stops.frame",
          "prepare": "Advance another pass.",
          "observe": "The beam disappears as the timer reaches four. Restore Lave for the trading route.",
          "when": [{"address": 627, "bytes": [4]}, {"address": 126, "bytes": [0]}],
          "inspect": [{"address": 627, "label": "Laser timer", "space": "ram"}],
          "limit": 500000,
          "pixel": [111, 90]
        }
      ]
    },
    {
      "id": "elite-save",
      "title": "Elite · Buy food and save VIC",
      "setup": "Restore Lave with the original writable copy mounted. Use Next and Run in order. The Run buttons supply every key, including Return.",
      "requires": ["stops.frame", "stops.save", "stops.prompt"],
      "steps": [
        {
          "title": "Buy at Lave",
          "stop": "stops.input",
          "key": "2",
          "prepare": "Open the buying screen.",
          "observe": "Food is the first commodity. One tonne costs 3.6 credits.",
          "when": [{"address": 179, "bytes": [2]}, {"address": 678, "bytes": [0]}],
          "inspect": [{"address": 664, "label": "Cash in tenths", "space": "ram"}, {"address": 678, "label": "Food", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Order one tonne",
          "stop": "stops.input",
          "key": "1",
          "prepare": "Type the quantity.",
          "observe": "One appears at the prompt. Cash and cargo are unchanged until Return.",
          "when": [{"address": 179, "bytes": [2]}, {"address": 174, "bytes": [1]}, {"address": 667, "bytes": [232]}],
          "inspect": [{"address": 678, "label": "Food", "space": "ram"}, {"address": 664, "label": "Cash in tenths", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Pay 3.6 credits",
          "stop": "stops.debit",
          "key": "\n",
          "prepare": "Confirm the quantity.",
          "observe": "STA $029B has changed the balance from $03E8 to $03C4, or 96.4 credits. The hold is still empty.",
          "when": [{"address": 664, "bytes": [0, 0, 3, 196]}, {"address": 678, "bytes": [0]}],
          "inspect": [{"address": 664, "label": "Cash in tenths", "space": "ram"}, {"address": 678, "label": "Food", "space": "ram"}],
          "limit": 500000,
          "after": {"pc": 28219, "access": {"address": 667, "value": 196, "kind": "write"}}
        },
        {
          "title": "Put food in the hold",
          "stop": "stops.cargo",
          "prepare": "Follow the purchase into the cargo table.",
          "observe": "STA $02A6,Y has written one to the first cargo slot.",
          "when": [{"address": 664, "bytes": [0, 0, 3, 196]}, {"address": 678, "bytes": [1]}],
          "inspect": [{"address": 678, "label": "Food", "space": "ram"}, {"address": 664, "label": "Cash in tenths", "space": "ram"}],
          "limit": 500000,
          "after": {"pc": 26502, "access": {"address": 678, "value": 1, "kind": "write"}}
        },
        {
          "title": "Next commodity",
          "stop": "stops.input",
          "prepare": "Wait for the next prompt.",
          "observe": "The market now offers textiles. The purchase is complete.",
          "when": [{"address": 179, "bytes": [2]}, {"address": 678, "bytes": [1]}],
          "inspect": [{"address": 678, "label": "Food", "space": "ram"}, {"address": 664, "label": "Cash in tenths", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Leave the market",
          "stop": "stops.dock",
          "key": "X",
          "prepare": "Exit without buying textiles.",
          "observe": "Jameson is docked with 96.4 credits.",
          "when": [{"address": 179, "bytes": [8]}, {"address": 664, "bytes": [0, 0, 3, 196]}, {"address": 678, "bytes": [1]}],
          "inspect": [{"address": 664, "label": "Cash in tenths", "space": "ram"}, {"address": 678, "label": "Food", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Open the disk menu",
          "stop": "stops.input",
          "key": "I",
          "prepare": "Open disk access.",
          "observe": "Option 2 saves the active commander under a new name.",
          "when": [{"address": 179, "bytes": [1]}, {"address": 647, "bytes": [74, 65, 77]}],
          "inspect": [{"address": 647, "label": "Active commander", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Choose Save Commander",
          "stop": "stops.input",
          "key": "2",
          "prepare": "Select Save Commander in the disk menu.",
          "observe": "The name prompt is waiting. The next three stops enter VIC one character at a time.",
          "when": [{"address": 179, "bytes": [1]}, {"address": 17, "bytes": [0]}, {"address": 52, "bytes": [19]}],
          "inspect": [{"address": 17, "label": "Name buffer", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Type V",
          "stop": "stops.input",
          "key": "V",
          "prepare": "Enter V at the name prompt.",
          "observe": "The buffer at $0011 now starts with V.",
          "when": [{"address": 179, "bytes": [1]}, {"address": 17, "bytes": [86]}],
          "inspect": [{"address": 17, "label": "Name buffer", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Add I",
          "stop": "stops.input",
          "key": "I",
          "prepare": "Enter I at the name prompt.",
          "observe": "The buffer at $0011 now starts with VI.",
          "when": [{"address": 179, "bytes": [1]}, {"address": 17, "bytes": [86, 73]}],
          "inspect": [{"address": 17, "label": "Name buffer", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Add C",
          "stop": "stops.input",
          "key": "C",
          "prepare": "Enter C at the name prompt.",
          "observe": "The buffer at $0011 now starts with VIC.",
          "when": [{"address": 179, "bytes": [1]}, {"address": 17, "bytes": [86, 73, 67]}],
          "inspect": [{"address": 17, "label": "Name buffer", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Prepare the commander",
          "stop": "stops.save",
          "key": "\n",
          "prepare": "Accept VIC.",
          "observe": "Compare $0AF9 and $0B07 with the cash and food slots. The game will encode the record and call its own copy of DOS.",
          "when": [{"address": 2809, "bytes": [0, 0, 3, 196]}, {"address": 2823, "bytes": [1]}],
          "inspect": [{"address": 2800, "label": "Commander buffer", "space": "ram"}, {"address": 664, "label": "Cash in tenths", "space": "ram"}, {"address": 678, "label": "Food", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Inside the sector write",
          "stop": "stops.shift",
          "prepare": "Let DOS write the catalogue, volume bitmap and sector list.",
          "observe": "Save a checkpoint called VIC in progress now. Track 16 sector 14 is still open. Y is $72 and 209 encoded bytes have shifted. Run the next step, restore this checkpoint and repeat it.",
          "when": [{"address": 2654, "bytes": [16, 14]}],
          "inspect": [{"address": 2654, "label": "Track and sector", "space": "ram"}, {"address": 2048, "label": "Raw sector", "space": "ram"}, {"address": 2304, "label": "Upper six bits", "space": "ram"}, {"address": 2418, "label": "Byte just read", "space": "ram"}],
          "limit": 5000000,
          "after": {"pc": 39367, "access": {"address": 2418, "value": 0, "kind": "read"}}
        },
        {
          "title": "Commit the commander",
          "stop": "stops.written",
          "prepare": "Finish the write, including after restoring VIC in progress.",
          "observe": "Carry is clear. The fourth sector has committed. Inspect VIC in the Disk panel.",
          "when": [{"address": 2654, "bytes": [16, 14]}, {"address": 678, "bytes": [1]}],
          "inspect": [{"address": 2654, "label": "Track and sector", "space": "ram"}, {"address": 2048, "label": "Raw sector", "space": "ram"}, {"address": 2304, "label": "Upper six bits", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Wait for confirmation",
          "stop": "stops.input",
          "prepare": "Return from DOS.",
          "observe": "VIC is now the active commander. Acknowledge the competition number at the next stop.",
          "when": [{"address": 647, "bytes": [86, 73, 67, 13]}, {"address": 678, "bytes": [1]}],
          "inspect": [{"address": 647, "label": "Active commander", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Export at Lave",
          "stop": "stops.dock",
          "key": "\n",
          "prepare": "Return to the status screen.",
          "observe": "Export disk image in the Disk panel. Insert that file read-only with Fresh boot and repeat the Boot walkthrough.",
          "when": [{"address": 179, "bytes": [8]}, {"address": 647, "bytes": [86, 73, 67, 13]}, {"address": 664, "bytes": [0, 0, 3, 196]}, {"address": 678, "bytes": [1]}],
          "inspect": [{"address": 647, "label": "Active commander", "space": "ram"}, {"address": 678, "label": "Food", "space": "ram"}, {"address": 664, "label": "Cash in tenths", "space": "ram"}],
          "limit": 500000
        }
      ]
    },
    {
      "id": "elite-reload",
      "title": "Elite · Reload VIC from disk",
      "setup": "Use Boot on the exported disk after a fresh power-on. Begin at Load a new commander? Do not restore a laboratory checkpoint.",
      "requires": ["stops.frame", "stops.save", "stops.prompt"],
      "steps": [
        {
          "title": "Request a saved commander",
          "stop": "stops.input",
          "key": "Y",
          "prepare": "Answer yes.",
          "observe": "Option 1 in the disk menu loads a commander.",
          "when": [{"address": 179, "bytes": [1]}, {"address": 647, "bytes": [74, 65, 77]}],
          "inspect": [{"address": 647, "label": "Active commander", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Choose Load New Commander",
          "stop": "stops.input",
          "key": "1",
          "prepare": "Select Load New Commander in the disk menu.",
          "observe": "The name prompt is waiting. The next three stops enter VIC one character at a time.",
          "when": [{"address": 179, "bytes": [1]}, {"address": 17, "bytes": [0]}, {"address": 52, "bytes": [19]}],
          "inspect": [{"address": 17, "label": "Name buffer", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Type V",
          "stop": "stops.input",
          "key": "V",
          "prepare": "Enter V at the name prompt.",
          "observe": "The buffer at $0011 now starts with V.",
          "when": [{"address": 179, "bytes": [1]}, {"address": 17, "bytes": [86]}],
          "inspect": [{"address": 17, "label": "Name buffer", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Add I",
          "stop": "stops.input",
          "key": "I",
          "prepare": "Enter I at the name prompt.",
          "observe": "The buffer at $0011 now starts with VI.",
          "when": [{"address": 179, "bytes": [1]}, {"address": 17, "bytes": [86, 73]}],
          "inspect": [{"address": 17, "label": "Name buffer", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Add C",
          "stop": "stops.input",
          "key": "C",
          "prepare": "Enter C at the name prompt.",
          "observe": "The buffer at $0011 now starts with VIC.",
          "when": [{"address": 179, "bytes": [1]}, {"address": 17, "bytes": [86, 73, 67]}],
          "inspect": [{"address": 17, "label": "Name buffer", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Read VIC",
          "stop": "stops.read",
          "key": "\n",
          "prepare": "Submit the name.",
          "observe": "Track 16 sector 14 has supplied the encoded bytes. The active commander is still Jameson.",
          "when": [{"address": 2654, "bytes": [16, 14]}, {"address": 647, "bytes": [74, 65, 77]}],
          "inspect": [{"address": 2654, "label": "Track and sector", "space": "ram"}, {"address": 2048, "label": "Raw sector", "space": "ram"}, {"address": 2304, "label": "Upper six bits", "space": "ram"}, {"address": 2800, "label": "Commander buffer", "space": "ram"}],
          "limit": 4000000
        },
        {
          "title": "Decode the save",
          "stop": "stops.decode",
          "prepare": "Follow the game through its decoder.",
          "observe": "The 77-byte record again holds $03C4 in cash and $01 in food.",
          "when": [{"address": 2809, "bytes": [0, 0, 3, 196]}, {"address": 2823, "bytes": [1]}],
          "inspect": [{"address": 2800, "label": "Commander buffer", "space": "ram"}, {"address": 2809, "label": "Saved cash", "space": "ram"}, {"address": 2823, "label": "Saved food", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Keep a working copy",
          "stop": "stops.backup",
          "prepare": "Follow the copy out of the disk buffer.",
          "observe": "The same 77 bytes now start at $4D8D.",
          "when": [{"address": 19862, "bytes": [0, 0, 3, 196]}],
          "inspect": [{"address": 19853, "label": "Working copy", "space": "ram"}, {"address": 2800, "label": "Commander buffer", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Return to the ship",
          "stop": "stops.prompt",
          "prepare": "Wait for the second question.",
          "observe": "The active name is VIC. Continue with Space.",
          "when": [{"address": 510, "bytes": [6, 127]}, {"address": 647, "bytes": [86, 73, 67, 13]}],
          "inspect": [{"address": 647, "label": "Active commander", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Check the balance",
          "stop": "stops.dock",
          "key": " ",
          "prepare": "Display the restored status.",
          "observe": "VIC is docked at Lave with 96.4 credits.",
          "when": [{"address": 179, "bytes": [8]}, {"address": 647, "bytes": [86, 73, 67, 13]}, {"address": 664, "bytes": [0, 0, 3, 196]}],
          "inspect": [{"address": 647, "label": "Active commander", "space": "ram"}, {"address": 664, "label": "Cash in tenths", "space": "ram"}],
          "limit": 500000
        },
        {
          "title": "Check the hold",
          "stop": "stops.dock",
          "key": "0",
          "prepare": "Open inventory.",
          "observe": "The hold contains one tonne of food after a cold boot.",
          "when": [{"address": 678, "bytes": [1]}, {"address": 128, "bytes": [48]}],
          "inspect": [{"address": 678, "label": "Food", "space": "ram"}, {"address": 664, "label": "Cash in tenths", "space": "ram"}],
          "limit": 500000
        }
      ]
    }
  ]
}
```
