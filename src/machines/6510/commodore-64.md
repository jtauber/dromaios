# Commodore 64 | From power-on to READY.

Commodore's 1982 home computer has more memory than its processor can
address at once. Its 64 KiB of RAM would fill the address space on its own.
What happens when the [6510](../../components/cpus/specifications/6510.md)
tries to read its reset vector? Why does BASIC announce only 38,911 bytes
free? And who notices a key when BASIC is busy?

The laboratory follows a PAL machine with an optional 1541 drive.
[Run the standalone machine](../../../docs/machines/commodore-64.md#run-the-standalone-machine)
with the three external ROMs. The [reference experiments](../../../docs/machines/commodore-64.md#replay-the-processor)
compare the result with VICE. The [Commodore 1541](../6502/commodore-1541.md)
chapter adds a second computer and follows its first reply over the serial cable.

## Using the laboratory

Choose **Load ROMs** and select `basic-901226-01.bin`, `kernal-901227-03.bin`
and `chargen-901225-01.bin` together or separately. The laboratory matches
the contents to the three sockets below. It remembers verified files in
this browser. **Forget ROMs** leaves named checkpoints intact.

Choose **Start BASIC** to run to a visible prompt. **Run** focuses the
display. Type or paste a line and press Enter. Each contact closes for
40,000 board clocks followed by the same gap. Escape sends RUN/STOP.
Page Up operates RESTORE. In **Joystick** mode use the arrow keys
and Space for port 2. The on-screen controls operate either port.
Pausing or losing focus releases live joystick directions and fire.

**Step** executes an instruction or an interrupt entry. **Over** follows
a call through its return. **Out** uses the most recent caller observed
since reset or restoration. Click the circle in Disassembly to stop before
a fetch in the displayed bank. In Debugger a bare `E5CD` matches any
mapping. `KERNAL:E5CD` ignores a program in RAM at the same address.

Memory can show the CPU view, physical RAM, the VIC-II's 16 KiB
window or the separate **Colour** RAM at `$D800–$DBFF`. The latter
shows one nibble per cell even when the CPU has switched out I/O.
Watches always refer to the CPU bus.
Reads omit instruction bytes and include discarded data reads. A device
peek leaves pending interrupts alone. The Instruction panel previews
ordinary 6502 effects. The bus history shows the actual transfers,
including the 6510's extra reads and any clocks spent waiting.

## Read a disk in Drive 8

Open **Drive 8** below the screen. Choose **Load drive ROM** and select
`dos1541-325302-01+901229-05.bin`. This powers on both machines.
You can also select all four ROMs together in Firmware. **Mount D64**
accepts a standard 35-track disk. The original file stays read-only.
Fresh power-on keeps it mounted. To keep it across a page reload, save
a named checkpoint. It includes the disk, the two processors, their
clocks and the partial byte under the head.

Try **Directory**. The C64 types `LOAD"$",8` and waits for BASIC to
return before typing `LIST`. The directory is itself a BASIC program.
Loading it replaces the previous program in memory. Look for the disk
name on line zero and the free block count on the last line. Choose
**Memory $0801**. On the sample disk the first two bytes, `1F 08`,
point to the next line at `$081F`. The two zero bytes that follow
are the line number of the disk title.

Use **Trace ANSWER** with the [reference disk](../../../docs/machines/commodore-64.md#read-a-d64-in-drive-8).
Both examples start from fresh power-on. Watch the red lamp and the
[drive head](../6502/commodore-1541.md#moving-between-tracks). The sector
is the one under the head, which may have moved on by the time the C64
receives a byte over the cable.

| Disk stop | KERNAL PC | Test | Byte | Line | What to look for |
| --- | --- | --- | --- | --- | --- |
| Directory listed | E5CD | X 00C6 | 00 | 300 | LIST has finished. The keyboard queue is empty. |
| Half of ANSWER | F51C | W 0806 | 20 | — | The sixth byte is the space after PRINT. Save a checkpoint here. |
| ANSWER ran | E5CD | X 05E2 | 32 | 300 | RUN has printed 42 and the beam has drawn the last digit. |
| SAVE returned | E5CD | X 00C6 | 00 | 300 | Check for DOS status 00 before exporting the disk. |

At **Half of ANSWER**, inspect `$0801` in Memory and save a checkpoint.
Reload the page and restore it. Choose **Finish and RUN**. The KERNAL
receives the last six bytes before the keyboard sends `RUN`. For other
programs use **Start BASIC** and type the commands directly on the screen.

## Save a program in Drive 8

Mount a formatted blank 35-track disk and choose **Writable copy**.
Changes belong to this copy. The file on your computer stays untouched.
**Save ANSWER** powers on the machine and types two lines at the BASIC
prompt, waiting for the editor between them.

```text
10 PRINT 6*7
SAVE"ANSWER",8
```

The first directory write creates an open file. Watch the drive step
to track 17. The KERNAL has already sent the program over the serial
cable. Now the 1541 is recording it on the disk.

| Drive stop | Track | Sector | Bits written | What to look for |
| --- | --- | --- | --- | --- |
| Writing ANSWER | 17 | 0 | 1320 | Save a checkpoint while the head is partway through the program sector. |

Choose **Finish SAVE**. DOS rewrites the directory to close the file
and updates the block allocation map. BASIC can print `READY.` even
after a failed save. Check the status in Drive 8 before choosing
**Export D64**. Restore the checkpoint after a page reload and finish
the same save again. The two exports should be identical.

Mount the export, choose **Directory** and look for the one-block PRG.
**Trace ANSWER** starts a fresh computer and **Finish and RUN** prints
`42`. See [the write channel](../6502/commodore-1541.md#recording-a-sector)
and [the reference run](../../../docs/machines/commodore-64.md#4-save-answer-and-load-it-on-a-fresh-machine).

## Follow a file from disk to RAM

Pause and choose **Files** in **Drive 8**. This reads the mounted image
without replacing the BASIC program in memory. Choose a directory entry,
then a track/sector button to visit the start of that block. The arrows
move eight bytes at a time. Select a byte or enter its hexadecimal
**File +$** offset. Track and sector numbers are decimal.

The first two bytes of a PRG give its usual load address, low byte first.
For example, the first two bytes of `S80` are `00 AA`. File offset `$1A`
is payload offset `$18`, so **PRG $AA18** opens the character's hit points
in physical C64 RAM. The value beside the link is the byte *now* in RAM.
Use **RAM base** to compare a relocated copy. This changes only the
inspector. Clear the field to use the suggested address again.

Choose **Watch reads** or **Watch writes**. For a file yet to be created,
choose **Other filename…** and enter its name and offset. A stop follows
that name on whichever disk is mounted, even across a checkpoint restore
or page reload. Each stop covers the [sector containing that byte](../6502/commodore-1541.md#from-a-directory-to-a-program).
The drive can read ahead or rewrite a sector without changing the selected
byte. Use **Inspect file byte** in Execution at the stop. For a PRG,
**Watch LOAD** follows the selected payload byte to its store in the C64.
Disable or remove file stops in **Files** before resuming the guided examples.

### Watch LOAD

The 1541 can finish reading a sector long before the C64 receives its
contents. Try the following with [Elite's ordinary loader](#one-bit-at-a-time).

1. Pause at the loader question. In **Files**, select `GMA3` and enter
   `0005` in **File +$**. Choose **Watch reads** and **Watch LOAD**.
   The offset includes the two PRG address bytes. Neither is stored as data.
2. Choose **N** for ordinary loading and Run. At the read stop, **Inspect
   file byte** shows `$FB` in the drive's buffer at `$0407`. The C64 target
   comes from the header. Changing **RAM base** changes that suggestion only.
3. Run again. At the LOAD stop the drive has read the byte at `$D151`,
   the C64 has acknowledged all eight bits, and the KERNAL has executed
   `STA ($AE),Y` at `$F51C`. The next instruction is at `$F51E`.
   Follow **IEC** to the acknowledgement, **KERNAL:F51C** to Disassembly
   and **Stored $C803** to physical RAM. A store counts even if the old
   byte was also `$FB`.
4. Try `00FE` to cross the [sector link](#across-a-sector-link).
   DOS fetches the last byte of one sector before reading the next
   sector's two link bytes. That byte reaches `$C8FB`. The first data
   byte of the new sector comes from `$0502` and reaches `$C8FC`.

Two other files illustrate why the lab follows the actual CPU store.

| File and offset | 1541 read PC and buffer | IEC byte | C64 store PC and destination |
| --- | --- | --- | --- |
| `GMA3 +$0005` | `$D151` reads `$0407` | `$FB` | KERNAL `$F51C` writes `$C803` |
| `VIC +$0019` | `$D13F` reads `$041B` | `$01` | KERNAL `$F51C` writes `$CF17` |
| `POS1 +$00FE` | `$D151` reads `$0502` | `$AD` | RAM `$07F4` writes `$4587` |

* **Elite**. At [Half the food byte](#follow-one-tonne-of-food), save a
  checkpoint. Arm **Watch LOAD** on `VIC` at `0019`, restore and Run.
  The header suggests `$25CA`. The caller chose `$CF00` as its base,
  so the byte arrives at `$CF17`. The live cargo hold is still empty.
* **The Hobbit**. During [LOAD](#the-hobbit-in-drive-8), mount the exported
  save disk when asked and arm **Watch LOAD** on `POS1` at `00FE`. Press
  Return and choose slot **1**. The cable carries the OPEN name `@:POS1`. The
  directory name is `POS1`. The game's own RAM routine stores the byte
  with `STA ($07),Y` at `$07F4`. After a disk exchange the picture
  disk's file of the same name has no claim on this transfer.

The lab checks a complete DOS buffer against the file's sector, follows
the drive read through IEC channel 0, then watches the executed LOAD loop
save the byte in X, check status, skip VERIFY and store it. This works
with the KERNAL and RAM versions of that loop. Elite's fast loader uses
its own two-bit protocol. Use its [drive walkthrough](#two-bits-at-a-time)
to follow that path. The most recent named load retains up to 512 runs of
consecutive stores. The IEC link is available while its edges remain in
history. Checkpoints retain a byte in transit and the stores already seen.

### Three transfers to try

* **Ultima IV**. On the writable Play disk watch writes to `S80` at
  `$1A`, then both reads and writes to `S1A` at `$11`. Restore
  [Writing the party](#recover-a-partly-written-party) and choose **Run**
  after each stop. The first write completes on 19/5. On the reference
  disk, the drive then reads the old party count `$00` on 19/0 into
  **1541 $0613**. The C64 already has `$02` at `$001F`. The next write
  records that value at image offset `$17813`.
* **Elite**. Watch `VIC` at `$02`. Restore [Write VIC](#saving-a-commander)
  and run to the write on 17/0. Compare the first payload byte at
  `$25B3`. On [loading](#loading-a-commander-after-power-on), the same
  byte passes through **1541 $0404**. Elite asks the KERNAL to load at
  `$CF00`, overriding the header. The **LOAD** link shows that destination
  before the C64 receives the byte.
* **The Hobbit**. Watch `POS1` at `$FE` during [SAVE and LOAD](#the-hobbit-in-drive-8).
  This is the first byte of the second of 18 blocks. On the exported
  save disk, compare `$AD` at 17/10 offset `$02` with C64 RAM at `$4587`.
  The image offset is `$15A02`. The picture disk also has a `POS1` file,
  with a different allocation chain.

## The Hobbit in Drive 8

This [two-sided edition](../../../docs/machines/commodore-64.md#the-hobbit)
uses a picture disk during play. Have a separate formatted blank D64
ready for the adventure. Leave both game disks read-only.

1. Mount side A, choose **Unlimited** and press **Boot disk**. This
   powers on the computer and types `LOAD"*",8,1`. The loader takes
   almost three minutes of **machine time**. The drive head keeps
   moving even when the screen is blank.
2. Answer `Y` to pictures. When asked for disk B, **Pause**, choose
   **Mount D64** with side B, then **Run** and press Return. Use this
   same pause, exchange and resume sequence for each disk change.
   **Boot disk** would start the adventure over.
3. At the hall, press Space to see the description and again at
   `MORE`. Save a checkpoint at the prompt. Try `INVENTORY`,
   `OPEN CHEST` and `EAST` in order. Press Space after the new
   picture. The other characters take their own turns, so keep an
   eye on who has the map.
4. Type `SAVE`. When asked for the save disk, mount the blank and
   select **Writable copy** before resuming. Let **Changing disk…**
   clear. Press Return, then `1` at the position prompt.
   Wait for `SAVE O.K.`, pause and **Export D64**
   before exchanging disks. To keep playing, put side B back in.
5. Boot side A again, choose pictures and return to the opening prompt
   via side B. Type `LOAD`. Mount the exported save when prompted,
   press Return and select `1`. After `LOAD O.K.`, put side B back,
   resume and press Return. Type `LOOK` to see the eastern landscape
   again. Press Space and check `INVENTORY`.

Why can the illustration and command area use different colours?
The program [switches the VIC-II between bitmap and text](../../components/devices/specifications/mos-6569.md#a-picture-above-the-text)
while it draws each frame. In the VIC-II panel look for the screen
address to alternate between `$FC00` and `$F800`. Pause and inspect
a cell. Its interpretation depends on the registers at that instant.

## Elite in Drive 8

How can the dashboard use four colours per cell while the ship above it
has finer lines? Watch what happens to two VIC-II registers as the beam
crosses the screen.

1. Mount the [Firebird GMA86 PAL rebuild](../../../docs/machines/commodore-64.md#5-fly-from-lave-and-save-a-commander)
   read-only. Choose **Unlimited** and **Boot disk**. At the fast loader
   question, pause and save a checkpoint so you can try both answers.
2. **Run** and press `N` for the regular KERNAL loader or `Y` for the
   fast loader. Neither needs Return. The fast loader sends a program
   to the 1541. To see it working, set a breakpoint at `RAM:0503` before
   answering `Y`. The C64 is halfway through receiving a byte. Step
   through the two remaining reads of CIA2 at `$DD00` and check A at
   `$050F`. The first two bytes are `00 C8`, the load address `$C800`
   in low-byte-first order. Remove the breakpoint before continuing.
3. When the title asks about loading a commander, pause before
   answering. Set a breakpoint at `RAM:A91C`, just after the store to
   `$D016`, and run to it twice. In **VIC-II**, the bitmap stays at
   `$4000` while the screen address alternates between `$6000` and
   `$6400`. Both use the 38-column window.
4. At the multicolour stop, click a gauge on the dashboard. Follow
   the cell's links to the screen byte, bitmap and colour RAM. Each
   of the [four bit pairs](../../components/devices/specifications/mos-6569.md#four-colours-in-a-bitmap-cell)
   selects a colour for two neighbouring dots. Run to the next stop.
   The same eight bits now describe eight single dots.
5. Disable the breakpoint. Run and press `N` for a new commander.
   When invited to start, press Space in **Keyboard** mode. If the
   ship keeps turning, press Space again. Jameson is docked at Lave
   with 100.0 credits. Try the breakpoint again. The interrupt still
   runs twice per frame, but both visits now select `$6000`.

### Two bits at a time

Mount the Firebird disk and choose **Trace fast loader** in Drive 8. This
restarts both computers and types the same LOAD command as **Boot disk**.
Open **Walkthrough** at the question. Save a checkpoint and use **Next
stop** to answer Y. For comparison, restore that checkpoint and [answer N](#one-bit-at-a-time)
instead. The [reference runs](../../../docs/machines/commodore-64.md#two-ways-to-load-the-same-game)
reach the same game with different code running on **both** processors.

On the ordinary path, the LOAD vector at `$0330` still holds `A5 F4`.
On the fast path, the C64 redirects LOAD to RAM and uploads a program
to the drive. Open **1541 CPU** at **Enter uploaded code**. Try **Step 1541**
on the JSR to follow it into DOS, then **Out** to return. The same address
can mean quite different things on opposite ends of the cable. The
**1541** memory view always follows the drive's address decoder.

#### Find the operand on the track

Before the drive can send anything, it has to read GMA3. In **Files**
select GMA3 and enter `0005` for the file offset. Choose **GCR** to see
[the recording under the head](../6502/commodore-1541.md#inspect-a-revolution).
The two link bytes make file byte 5 sector byte 7 on track 17, sector 5.
The data marker `07` comes before those links, so the byte we want is
number 8 counting from zero. It starts 80 bits into the encoded field.

Save at **First eight bits**. The drive is polling the overflow flag at
`$0307`. VIA2 already presents `$AE`, but the 6502 has yet to read it.
**Next stop** follows the actual read. The second byte arrives 26 drive
clocks after the first. Restore and repeat, or use the GCR window to arm
a byte-ready stop of your own.

| Source | Bits used | DOS work byte | Decoded nibble |
| --- | --- | --- | --- |
| `$AE` bits 7–3 | `10101` | `$56 = $15` | `F` |
| `$AE` bits 2–0 and `$F5` bits 7–6 | `11011` | `$57 = $1B` | `B` |

The inspector can decode the field as soon as the drive has read its
325th encoded byte. The real 6502 still has work to do. At `$F871` and
`$F876` the ROM looks up `$F0` at `$F8B5` and `$0B` at `$F8DB`, combining
them with ORA. DOS overwrites the encoded stream in place. By the time
it stores `$FB`, sector 6 is under the head. Select **17/5** on the map
to keep the original bytes in view. At **Check the operand** select
track byte `098F` again. **Matches 1541 $0607** opens the decoded byte
in Memory. Compare the ordinary loader's
buffer at `$0400` on a separate run.

| Loader stop | PC or drive | Test | Byte or bits | Input | What to look for |
| --- | --- | --- | --- | --- | --- |
| Loader question | RAM:065E | X 0331 | F4 | — | Before the keyboard call, LOAD still points into the KERNAL. Save here to try N separately. |
| Choose fast loading | RAM:03B5 | X 0331 | 05 | Y | Inspect $0330. The vector now holds 10 05. A is 3 for GMA3. |
| Enter fast LOAD | RAM:0510 | X 0510 | A9 | — | The C64 is about to send code to Drive 8. |
| Enter uploaded code | 1541:03B2 | X 03B2 | 20 | — | The 6502 is about to execute JSR $D042 in drive RAM. |
| Find the header | GCR:17/5 | Header | SYNC | — | Ten consecutive ones pull VIA2 PB7 low. The header will identify track $11, sector $05. |
| Find the data | GCR:17/5 | Data | SYNC | — | A second mark aligns the data field. The first encoded byte after it is $55. |
| First eight bits | GCR:17/5 | Data | +000A | — | Save here. GCR byte $098F reaches VIA2 as $AE. SO sets V during the wait at $0307. |
| Read VIA2 | 1541:030A | R 1C01 | AE | — | The uploaded LDA reads $AE into A. Y is $0A. |
| Remaining two bits | GCR:17/5 | Data | +000B | — | $F5 starts with 11. Its other six bits belong to the next sector byte. |
| Keep the pair | 1541:030D | W 060B | F5 | — | Inspect $060A and $060B before DOS reuses this buffer. |
| Decode the sector | GCR:17/5 | Sector | Decoded | — | The inspector has seen the entire field pass through VIA2. The payload XOR is $08. |
| Combine the nibbles | 1541:F879 | W 0052 | FB | — | Look at the two five-bit codes in $56 and $57. DOS has now produced $FB. |
| Store in drive RAM | 1541:F915 | W 0607 | FB | — | STA ($2E),Y replaces $95 at buffer offset 7. The head has already reached 17/6. |
| Check the operand | 1541:F5EC | R 0607 | FB | — | EOR ($30),Y includes the byte in the DOS checksum. Compare all 256 bytes with 17/5. |
| Five bytes received | RAM:050F | A | 85 | — | The stream begins 00 C8 A9 00 85. The next byte is the operand of STA. |
| Load the operand into X | 1541:034D | R 0607 | FB | — | LDX $0600,Y picks up $FB. Now follow X to VIA1 on the serial side. |
| Send first pair | 1541:0396 | W 1800 | 0F | — | X holds $FB. VIA1 port B has just received the upper nibble. |
| Send second pair | 1541:039C | W 1800 | 0E | — | The drive shifts the nibble left. Compare the output latch with the actual pins. |
| Two pairs received | RAM:0503 | A | F0 | — | Save a checkpoint. The first two table lookups have supplied the high nibble. |
| Send third pair | 1541:03A2 | W 1800 | 0B | — | The drive has returned to X for the lower nibble. |
| Send fourth pair | 1541:03A8 | W 1800 | 06 | — | Follow the last two bits from VIA1 to CIA2. |
| Assemble the byte | RAM:050F | A | FB | — | The C64 has combined all four pairs. The destination still contains the old byte. |
| Store the operand | RAM:057F | W C803 | FB | — | Inspect $C800. A9 00 85 FB encodes LDA #$00 followed by STA $FB. |

Why four stores for one byte? The drive uses **both CLK and DATA as
data lines**. PB3 and PB1 of VIA1 present alternating bits of each
nibble. Shifting that nibble left presents the other two. Unlike
[ordinary IEC](../6502/commodore-1541.md#reading-a-byte-on-the-cable),
the receiver knows when to sample each pair. The four reads are eight
6510 clocks apart in this transfer. Open **IEC → Signals** to see
the transitions. Consecutive pairs can have identical levels.

| 1541 store | VIA1 latch | 6510 read | CIA2 $DD00 | Table byte | A after lookup |
| --- | --- | --- | --- | --- | --- |
| $0396 | $0F | $04F7 | $07 | $CF07 → $A0 | $A0 |
| $039C | $0E | $04FD | $07 | $CF0F → $50 | $F0 |
| $03A2 | $0B | $0503 | $07 | $CF17 → $0A | $FA |
| $03A8 | $06 | $0509 | $47 | $CF5F → $01 | $FB |

Restore **Two pairs received** after a page reload. Set a drive write
watch on `$1800` and a C64 read watch on `$DD00`. **Run** alternates
between the two processors. Clear the watches and advance to **Store
the operand** again. The PRG starts with two address bytes, so file
offset `$05` becomes RAM offset `$03`. Compare the result in **Files**
with GMA3 on disk.

### One bit at a time

Restore **Loader question**, choose **Choose ordinary loading** and
select **Run with N**. Use **Next stop** to follow the same GMA3 byte
through DOS, the standard IEC handshake and the KERNAL. Compare the
1541 and 6510 clocks at the end of each run.

| Ordinary stop | PC or drive | Test | Byte or bits | Input | What to look for |
| --- | --- | --- | --- | --- | --- |
| Choose ordinary loading | RAM:03B5 | X 0331 | F4 | N | The LOAD vector still leads to the ROM at $F4A5. |
| Locate the operand | 1541 | Read GMA3 +0005 | — | — | Open Files. Track 17 sector 5 holds $FB at offset $07, image offset $15507. |
| Fetch the operand | 1541:D151 | R 0407 | FB | — | The drive reads $FB from the decoded sector in its own RAM. |
| Accept the operand | IEC | Receive GMA3 +0005 | FB | — | Inspect IEC. Eight rising CLK edges and an acknowledgement replace the four timed pairs. |
| Load the operand | KERNAL:F51C | W C803 | FB | — | The store reaches the same RAM byte as the fast loader. |

How does the KERNAL decide where the bytes go? At `$F4BF` it saves the
secondary address in X. At `$F4C6` it replaces `$B9` with the channel
command `$60` in **both** cases. At `$F4E5` it tests X. For GMA3, X is
one and the two header bytes select `$C800`. For the [saved
commander](#follow-one-tonne-of-food), X is zero and the KERNAL uses
the caller's address in `$C3–$C4` instead. Files remembers that choice
across a checkpoint.

### Across a sector link

At **Locate the operand**, open **Files** and select `GMA3`. Enter
`00FA` in **File +$** and leave **Bytes** at 8. The PRG starts with
`00 C8`, so its first instruction goes to `$C800`. The eight bytes
in this range have consecutive destinations, even though their disk
sectors are ten sectors apart.

| File offsets | Track/sector | Image start | Bytes | C64 target |
| --- | --- | --- | --- | --- |
| `$00FA–$00FD` | 17/5, `+$FC` | `$155FC` | `4C 69 F9 20` | `$C8F8–$C8FB` |
| `$00FE–$0101` | 17/15, `+$02` | `$15F02` | `42 D0 A9 25` | `$C8FC–$C8FF` |

Select `20`. Its **1541 buffer** link leads to `$04FF`. The first
two bytes of that sector, `11 0F`, tell DOS to continue at 17/15.
Select `42` and choose **Watch reads**. Save a checkpoint and press
**Run**. **Inspect file byte** now leads to the second sector and
buffer byte `$0502`. Restore and repeat. The link to the PRG target
shows what is in C64 RAM **now**. To see the byte arrive, choose
**Watch LOAD** and continue. The KERNAL instruction at `$F51C`
changes `$00` to `$42`. Both loaders put the same eight bytes in RAM.
The drive read stop uses the ordinary DOS path.

The last sector starts with `00 29`. Zero ends the chain and `$29`
counts through the last used byte, so this sector supplies 40 file
bytes. Try file offset `0120` with eight bytes. Only six remain.

## Flying from Lave

Start at the **docked** status screen above, with joystick control still
off. Remove any breakpoints and let queued keys finish. Pause and open
**Walkthrough**. Choose **Docked controls** in the Elite group, then
**Run to stop**. Each **Next stop** now holds the indicated switch until
the 6510 reaches that stop. You can follow the same route by hand with
Delete, K, Home and F1. To hear the launch and the shot, select **Normal**
and enable **Sound** in Execution.

| Flight stop | RAM PC | Test | Byte | Input | What to look for |
| --- | --- | --- | --- | --- | --- |
| Docked controls | 8D5F | X 1D0C | 00 | — | Start here once Jameson is docked at Lave. The joystick option is off. |
| Pause Elite | 8FA9 | X 1D0C | 00 | Delete | Elite keeps scanning its own keys while the game is paused. |
| Enable joystick | 8FA9 | X 1D0C | FF | K | K has toggled the port 2 option. Listen for the confirmation. |
| Resume Elite | 8FE9 | X 8FE9 | 60 | Home | This RTS leaves the options loop. |
| Launch noise | A97F | W D412 | 81 | F1 | The gate opens on SID voice 3 with the noise waveform selected. |
| Enable the sight | A717 | W D015 | 01 | — | Only sprite 0 is enabled. In VIC-II follow its pointer to the 63 bytes at $6800. |
| First flight scan | 8D6A | X D015 | 01 | — | Let one flight update pass with the stick centred. |
| Flight controls | 8D6A | X D015 | 01 | Idle | Save a checkpoint here. Replay a single poll or choose Next stop to follow a roll and a shot. |
| Read left and fire | 8D6A | R DC00 | 6B | Left + Fire | Compare A with $7F at rest. CIA1 bits 2 and 4 have gone low. |
| Steer left | 8DC0 | W 8D1D | FF | — | Elite records Left in its table of pressed keys. |
| Press fire | 8DCC | W 8D42 | FF | — | The trigger appears in the same table as a keyboard press. |
| Begin roll | 1EF5 | W 0068 | 01 | — | The roll starts at one. Watch the stars move relative to the sight. |
| Draw laser | ACAA | W 4E4C | 20 | — | STA ($07),Y sets bit 5 of the bitmap at canvas dot (170,127). |
| Laser pulse | A97F | W D412 | 41 | — | The same voice that made the launch noise now starts a pulse. Save here to replay the sound. |
| Move a star | 2972 | W 4529 | 30 | — | Compare this pair of white dots with the idle flight. The star moves one dot to the right while the sight stays still. |
| See the shot | 8D6A | X D015 | 01 | — | Compare the white beam with the yellow sight. Only the beam lives in the bitmap. |
| Release the gate | A9E4 | W D412 | 40 | — | Voice 3 enters release. The waveform keeps running as the envelope falls. |

### One read, four flights

Save at **Flight controls** and restore that checkpoint before each trial. **Run one poll** holds
the selected contacts on joystick port 2 from this read to the next.
Try Idle, Left, Fire and Left + Fire. The star field turns with Left.
With Fire the beam appears below the sight. The [reference flight](../../../docs/machines/commodore-64.md#flight-check)
gives the comparison points for this disk edition and input sequence.
For free flight, switch the screen from **Keyboard** to **Joystick**,
press **Run** and use the arrow keys and Space.

Why can the stars move underneath the sight? The VIC-II reads its
[shape separately](../../components/devices/specifications/mos-6569.md#the-sprite-pointers)
from the background. The pointer at the end of either screen page
is `$A0`. The video bank begins at `$4000`, so the first byte is at
`$4000` + 64 × `$A0` = `$6800`. Both expansion bits are set. The 24 × 21
pattern covers 48 × 42 dots and its zeroes leave the bitmap visible.

## Saving a commander

Follow [Elite in Drive 8](#elite-in-drive-8) until Jameson is docked at
Lave for the first time. Have a separate [formatted blank D64](#save-a-program-in-drive-8)
ready for the save.
Pause, clear breakpoints and choose **Trade at Lave** in Walkthrough.
Use **Run to stop** once, then **Next stop**. The laboratory types the
keys shown below. **Poll** waits for the keyboard queue to finish before
stopping at a scan. Other stops can catch the instruction while Return
is still down. Unlimited speed is useful while the 1541 works.

One tonne of food costs 3.6 credits. The game accounts in tenths, so
the subtraction is 1,000 − 36 = 964. Look at the four bytes starting
at `$04A2`. The most significant byte comes first, even though the
6510 reads addresses low byte first.

| Save stop | PC or drive | Test | Byte or bits | Input | What to look for |
| --- | --- | --- | --- | --- | --- |
| Trade at Lave | RAM:8D5F | Poll 005C | 09 | — | Start on the status screen with 100.0 credits and an empty hold. |
| Price of food | RAM:8FF6 | Poll 04CE | 10 | 1 | Lave has 16 tonnes for sale. The first quantity prompt is for food. |
| Pay for food | RAM:7462 | W 04A5 | C4 | 1 Return | Cash changes from $000003E8 to $000003C4, or 96.4 credits. |
| Load one tonne | RAM:6D92 | W 04B0 | 01 | — | The first byte of the cargo manifest now holds one tonne of food. |
| Reduce stock | RAM:6D9B | W 04CE | 0F | — | The market now has 15 tonnes left. |
| Next commodity | RAM:8FF6 | Poll 04CE | 0F | — | The next question is about textiles. X ends buying. |
| Check the hold | RAM:8D5F | Poll 04B0 | 01 | X | Inventory shows Food 1t, 96.4 credits and 7.0 light years of fuel. |
| Enter SVE | RAM:8AE7 | X 1D0E | 00 | @ | The menu starts on tape even though the game arrived on disk. |
| Tape menu | RAM:8FF6 | Poll 1D0E | 00 | — | Option 3 changes the medium. |
| Insert a blank disk | RAM:8FF6 | Poll 1D0E | FF | 3 | In Drive 8 mount the formatted blank D64 and choose Writable copy. Return here for the next stop. |
| Blank disk ready | RAM:8FF6 | Poll 1D0E | FF | Writable blank | The disk has passed the write-protect sensor. The next key selects Save Commander. |
| Name the commander | RAM:8FF6 | Poll 8BBE | 07 | 2 | The previous name had seven letters. We will save under VIC. |
| Prepare the save | RAM:8BC0 | X 25B3 | 00 | VIC Return | KERNALSETUP starts with a 77-byte block at $25B3. The name precedes it in RAM. |
| Select Drive 8 | KERNAL:FFBA | X FFBA | 4C | — | SETLFS has A = 1, X = 8, Y = 0. X is the device number. |
| Pass the filename | KERNAL:FFBD | X 000E | 56 | — | SETNAM gets length 3 in A. X and Y point to VIC at $000E. |
| Call SAVE | KERNAL:FFD8 | X 00FD | B3 | — | A points at $FD–$FE, holding B3 25. X and Y give the exclusive end $2600. Open Drive 8 → Sector writes to follow the four recordings. |
| Open the file | 1541 | 18/1 | 1320 | — | DOS is writing a directory entry with type $02. The PRG is still open. |
| Write VIC | 1541 | 17/0 | 1320 | — | Save a checkpoint here. Drive 8 has an open directory entry and a partly recorded data sector. |
| Close the file | 1541 | 18/1 | 1320 | — | The data sector now holds the load address and 77 bytes. DOS is changing the type to $82. |
| Allocate the sector | 1541 | 18/0 | 1320 | — | The file is closed. DOS is marking track 17 sector 0 in use in the allocation map. |
| Return from SAVE | RAM:8B86 | X 25FF | 05 | — | Check carry is clear and Drive 8 reports 00, OK,00,00. The last byte belongs to the saved block. |
| VIC saved | RAM:8FF6 | Poll 0491 | 56 | — | VIC has replaced Jameson. In Drive 8 check the file against RAM, then export the D64. |

At **Write VIC** the 1541 is shifting bits out while the C64 waits for
a reply. Each drive stop catches the first 6510 instruction boundary
at or beyond 1,320 bits since the [write gate](../6502/commodore-1541.md#recording-a-sector)
opened. The count includes sync and encoded data. Choose **Drive 8**
at the stop to see the actual count. The D64 only changes once the
drive finishes a valid sector.

Follow the first directory entry in **Drive 8** from empty to open to
closed. For a closed one-sector PRG the link compares the payload with
RAM at the address in the file. At **VIC saved**, all 77 bytes should
match. Choose **Export D64**, reload the page, restore **Write VIC**
and finish again. The exports should be identical. Keep the saved disk
separate from the game disk.

### Interrupt the save

When would it be safe to switch off the drive? At **VIC saved** open
**Drive 8 → Sector writes**. Select each recording, oldest first, and
choose **Export D64 at this write**. The drive stays on the finished
disk. You can reconstruct the last 128 accepted writes this way. Export
before changing disks or restoring a checkpoint, which starts a new
history.

| Write | Track/sector | What survived | Load VIC after power-on |
| --- | --- | --- | --- |
| 1 | 18/1 | The directory points to 17/0. The entry is still open. | 60, WRITE FILE OPEN |
| 2 | 17/0 | The load address and all 77 commander bytes are on disk. | 60, WRITE FILE OPEN |
| 3 | 18/1 | The file is closed, but the block availability map (BAM) still offers 17/0 to the next file. | One tonne of food |
| 4 | 18/0 | The BAM reserves 17/0. | One tonne of food |

To see each change as it happens, set **Stop on** to **Every sector**
at **Call SAVE**, then use **Run** four times. Each stop identifies the
drive instruction that finished the recording. **Changed sectors**
skips identical rewrites. **Track / sector** set to 18/1 catches both
directory updates. Restore **Write VIC** and run again. The first
directory update is already on disk, so three writes remain. Switch
the stop **Off** before continuing the walkthrough.

Try [loading each export](#loading-a-commander-after-power-on).
At **Call LOAD**, add an execution breakpoint at `$8C19` in the
Debugger and press **Run**. Carry set and A = 4 mean the load failed.
The first two disks never reach the walkthrough's food byte stops.

### What VALIDATE repairs

Mount a disposable **Writable copy** of each export. Use **Fresh
power-on** to start BASIC, run to `READY.` and enter
`OPEN15,8,15,"V":CLOSE15`. The 1541 rebuilds its map by following
closed files. Watch the writes in Drive 8. On the first two disks
the drive removes the open entry. The second still contains the bytes
at 17/0, but loading by name now gives `62, FILE NOT FOUND`. On the
third disk the drive reserves 17/0. The resulting image matches the
fourth disk exactly. Validating the fourth rewrites the map unchanged.

Try `10 PRINT 6*7` and `SAVE"NEXT",8` on two copies of disk 3.
Validate only one copy beforehand. On that copy `NEXT` gets 17/1.
On the other, both names point to 17/0. Validating afterwards reports
`00, OK` even though the new program has overwritten the commander.
Once those bytes are gone, rebuilding the map cannot bring them back.

## Loading a commander after power-on

Mount the original game in Drive 8 and use **Boot disk** to start both
computers afresh. Answer the fast-loader question with Y. Pause at
**Load New Commander?** before answering. Select **Load at the title**
and **Run to stop**, then use **Next stop**. Swap disks only at the
indicated stop. The exported D64 can stay read-only.

| Reload stop | PC or drive | Test | Byte or bits | Input | What to look for |
| --- | --- | --- | --- | --- | --- |
| Load at the title | RAM:8D5F | Poll 005C | 0A | — | The rotating ship is asking whether to load a commander. |
| Choose to load | RAM:8FF6 | Poll 1D0E | 00 | Y | The same access menu appears on a fresh machine. |
| Insert the VIC disk | RAM:8FF6 | Poll 1D0E | FF | 3 | In Drive 8 mount the exported D64 containing VIC. Leave it read-only. |
| VIC disk ready | RAM:8FF6 | Poll 1D0E | FF | Read VIC | The swap is complete. Option 1 loads a commander. |
| Request a name | RAM:8FF6 | Poll 8BBE | 07 | 1 | The filename is VIC. The game has not loaded any cargo yet. |
| Enter LOD | RAM:8C0D | X 000E | 56 | VIC Return | LOD calls KERNALSETUP with the three filename bytes at $000E. |
| Call LOAD | KERNAL:FFD5 | X 00BA | 08 | — | X = 0 and Y = $CF override the PRG address. The transfer goes to a temporary buffer. |
| Locate the food | 1541 | Read VIC +0019 | — | — | Open Files. Sector 17/0 has arrived in the drive. The byte at $041B is one tonne of food. |
| Half the food byte | IEC | Receive VIC +0019 | 4 bits | — | Save a checkpoint. The drive has sent 1, 0, 0, 0. Open IEC to see the four rising clocks. |
| Accept the food byte | IEC | Receive VIC +0019 | 01 | — | The C64 has acknowledged all eight bits. The KERNAL has yet to store the byte. |
| Read the cargo | KERNAL:F51C | W CF17 | 01 | — | The food byte arrives at offset $17. The live hold at $04B0 is still empty. |
| Return from LOAD | RAM:8C19 | X CF00 | 00 | — | Inspect $CF00–$CF4C. The end pointer in X and Y is $CF4D. |
| Copy the food | RAM:8C4D | W 25CA | 01 | — | The backwards copy has reached the food byte. Inspect $25CA and compare the empty hold at $04B0. |
| Copy the block | RAM:8C4D | W 25B3 | 00 | — | LOD copies backwards. The first byte copied was at $CF4C and this is the last. |
| Restore the hold | RAM:88F5 | W 04B0 | 01 | — | DFAULT copies the saved cargo into the live commander. |
| Restore the name | RAM:88F5 | W 0491 | 56 | — | VIC comes from the filename. The name was never part of the 77 bytes on disk. |
| Start with VIC | RAM:8D5F | Poll 0491 | 56 | — | The commander is back. Space takes us to the station. |
| VIC at Lave | RAM:8D5F | Poll 005C | 09 | Space | Check the name, Lave, 96.4 credits, 7.0 light years, Clean, Harmless and Front Pulse Laser. |
| Verify the cargo | RAM:8D5F | Poll 005C | 08 | 9 | The tonne of food is still aboard. Compare Inventory with Check the hold before the save. |

The file's first two bytes are `B3 25`. SAVE supplied them, and LOAD
consumes them even though Elite supplies its own destination. Follow the
[sector and memory comparison](../../../docs/machines/commodore-64.md#commander-check)
to see how the same byte reaches three addresses.

### Follow one tonne of food

When does the food actually arrive? There are three different answers.
The drive can already have the food byte in its own RAM. The computer
can have accepted it on the cable. And Elite can still be showing an
empty hold.

Reload the commander you [saved at Lave](#saving-a-commander). In
**Elite · Reload a commander**, use **Next stop** to reach **Call LOAD**.
Save a checkpoint there to try different stops. Leave any separate file
and IEC stops disabled for the first pass.

1. At **Locate the food**, choose **Files**. The first payload byte
   follows the two-byte PRG header. The food count at payload offset
   `$17` is therefore file byte `$19`. The two link bytes at the front
   of sector 17/0 put it at sector offset `$1B`, image offset `$1501B`.
   Inspect **1541 $041B**. DOS will fetch the `$01` here at drive PC
   `$D13F`. The **LOAD** link shows what the C64 still has at `$CF17`.
2. Return to Walkthrough and advance to **Half the food byte**.
   Open **IEC**. Read the diagram from left to right. At the first
   four rising edges of CLK the samples are **1 0 0 0**. The low bit
   comes first. Save a checkpoint called *Four bits*.
3. At **Accept the food byte**, the remaining four samples are zero.
   The C64 has pulled DATA low to acknowledge `$01`. Select **Bytes**
   and find **8 → C64 VIC +$0019**. The old byte at `$CF17` is still
   `$0A` in the reference run. Which instruction will change it?
4. Continue through **Read the cargo**, **Return from LOAD**,
   **Copy the food**, **Copy the block** and **Restore the hold**.
   Use the address links to inspect each change.

| Stop | Store at PC | LOAD buffer $CF17 | Saved block $25CA | Live hold $04B0 |
| --- | --- | --- | --- | --- |
| Accept the food byte | — | 0A | 00 | 00 |
| Read the cargo | F51C | 01 | 00 | 00 |
| Copy the food | 8C4D | 01 | 01 | 00 |
| Restore the hold | 88F5 | 01 | 01 | 01 |

For a second pass select the acknowledged byte and choose **Stop on this
byte**. Reload the page, restore *Four bits* and choose **Run**.
**Inspect IEC** shows the same acknowledgement and all eight samples.
Try **Stop halfway** from the earlier **Call LOAD** checkpoint. To catch
an individual transition, select a row in **Signals** and choose the
corresponding edge stop. Stops are browser preferences, so they survive
restores. Clear them in **IEC stops** to continue the walkthrough.

The [serial bus](../6502/commodore-1541.md#reading-a-byte-on-the-cable)
also carries the save in the other direction. At **Write VIC** look
back through **Bytes** for **C64 → 8 VIC +$0019**. The command that
selected channel 1 for saving differs from the one selecting channel
0 for loading.

## Ultima IV in Drive 8

What does the drive remember halfway through a save? A laboratory
checkpoint preserves the bits the head has already written. A D64
stores complete sectors. We'll use both to follow two characters
from the keyboard to the disk and back.

Use the [two-disk 1541 edition](../../../docs/software/ultima-iv-c64.md).
Keep Start read-only. In **Drive 8**, mount Start, choose **Unlimited**
and **Boot disk**. The drive loads a BASIC program. When READY returns,
type `RUN` and press Return.

Watch the white lettering on the brown screen. Pause and set a
breakpoint at `RAM:C20D`, just after the store to `$D016`. Each time
you run to it, look at **scroll X** in **VIC-II**. It counts down to
zero. When it wraps to seven, the text shifts one character in screen RAM.
Click a letter to see its cell using the current scroll settings.
A breakpoint at `RAM:C25D` catches the switch to 24 rows on line 250.
Why is the picture still visible above the usual top edge? Follow
[the two raster effects](../../../docs/software/ultima-iv-c64.md#the-brown-introduction)
and try restoring a checkpoint halfway through the moving line.

Remove the breakpoints, run, press Space and wait for **Start Game**.
Leave every option at **No** and press Return. At the title, press Space
for the menu. Pause and save a checkpoint here if you want to try
different characters.

1. Run and press `I`, type `DROMAIOS`, press Return and select `M`.
   Tap `A` to advance the story and choose A for all seven questions.
2. Pause at **INSERT PLAY DISK**. In **Walkthrough**, choose **Wait for
   Play** under **Ultima IV · Begin** and run to the stop. In **Drive 8**
   mount Play and choose **Writable copy**. Keep the computer powered on.
3. Return to **Walkthrough**. Use **Next stop** to let the disk settle.
   Only then use **Next · Space**. The drive scans the disk for about
   37 seconds of machine time. The 60s in the table is the time limit
   for that scan. Sending Space during the exchange can
   leave the loader waiting indefinitely. Britain and its inhabitants
   are on this same disk.

| Begin stop | PC or drive | Test | Byte or bits | Input | What to look for |
| --- | --- | --- | --- | --- | --- |
| Wait for Play | RAM:40B5 | X 40B5 | C5 | — | The loader compares the KERNAL keyboard count with zero. Mount Play and choose Writable copy. |
| Play disk ready | RAM:40B5 | Poll 40B5 | C5 | Writable SAVE GAME EDITOR | The replacement disk has passed the write-protect sensor. Its first directory entry identifies the side. Leave the editor alone. |
| Start at Moonglow | RAM:408F | X 0010 | E7 | Space (60s) | X is $E7 and Y is $88. Save a checkpoint here before walking. |

### Meet Iolo in Britain

Use the direction buttons in **Walkthrough**. Each runs to the next
prompt, so you can read the coordinates without spending turns. The game
uses `@`, `/`, `:` and `;` for north, south, west and east. A thicket can
cost a turn without moving you. Check the coordinates after each step.

1. Go north to Y 131, west to X 226, south to Y 133 and west to X 225.
   With the moons at 0/1, go west once more. The gate takes you to
   (96,102). If you're early, let the moons advance with **Pass**.
   If you've missed the gate, restore the Moonglow checkpoint.
2. Go west to (84,102), south to (84,104), west to (82,104) and south
   to (82,106). Choose **Enter**. In Britain the coordinates restart
   at (1,15).
3. Go east to X 19 and south to **Y 24**. Cross the bridge to X 26,
   go south to Y 29, then east once. At (27,29), choose **Talk east**
   and **Join**. Check the party count at `$1F`. Iolo's name was
   already in memory at `$AA20`. Increasing the count makes him active.
4. Go west once, north to Y 24, west to X 19, north to Y 15 and west
   to X 0. Go west again and choose **Yes**. Check (82,106) and save
   a checkpoint outside Britain.

### A turn for each character

**Pass** until attacked. The encounter depends on elapsed time and
earlier turns. At the combat prompt, look at `$45`. The same instruction
asks for a command from the mage (1) or Iolo (2). **Attack** asks a
second question. Choose a direction. The staff reaches an adjacent
enemy and Iolo can fire his sling along a row or column. The
[example battle](../../../docs/software/ultima-iv-c64.md#combat) gives
both sets of moves. After victory the next prompt is back on the world
map. Check both names before saving.

| Turn stop | PC or drive | Test | Byte or bits | Input | What to look for |
| --- | --- | --- | --- | --- | --- |
| World command | RAM:408F | X 001B | 01 | @, /, :, ;, Space, E | $10 and $11 hold map coordinates. Enter Britain at (82,106). After victory choose Quit and save. |
| Britain command | RAM:408F | X 001B | 02 | @, /, :, ;, T; | In town, walk to (27,29). Iolo stands one square east. |
| Iolo conversation | RAM:8A36 | Poll 001B | 02 | JOIN Return | At Your interest, ask the bard to join. |
| Leave Britain | RAM:8398 | X 001B | 02 | Y | Confirm the exit at the west edge. |
| Mage command | RAM:70EB | X 0045 | 01 | @, /, :, ;, Space, A | The mage carries a staff. Check HP at $AA18. |
| Iolo command | RAM:70EB | X 0045 | 02 | @, /, :, ;, Space, A | Iolo has a sling. Check HP at $AA38. |
| Aim the attack | RAM:829C | X 001B | 80 | @, /, :, ; | Choose the direction from the active character. |

### Recover a partly written party

At a world command with Iolo, select **Quit and save** in **Ultima IV ·
Save the party**. Run with Q and use **Next stop** to reach **Writing
the party**. Save a checkpoint there. Continue through the remaining
stops, then export the writable Play disk in **Drive 8**. Restore that
checkpoint, finish both stops again and export a second time. Compare
the images before replacing the disk. The drive updates existing files,
so the directory needs no new entry.

| Party stop | PC or drive | Test | Byte or bits | Input | What to look for |
| --- | --- | --- | --- | --- | --- |
| Quit and save | RAM:4092 | X 001F | 02 | Q | Two characters are active. Q has just returned from the keyboard reader. |
| Writing the party | 1541 | 19/5 | 1320 | — | Save a checkpoint now. S80 begins with the address $AA00 and the first character. |
| Writing the position | 1541 | 19/0 | 1320 | — | The party is on disk. S1A holds 32 bytes from $10 including coordinates and the move count. |
| Party saved | RAM:408F | X 001F | 02 | — | Export the Play disk. The saved move count precedes the next command. |

### Journey onward

Boot Start again with **Boot disk**. Repeat RUN and the opening steps
up to the title menu. Pause there. In **Ultima IV · Journey onward**,
run with J. At the disk request, mount the exported Play image read-only.
Use **Next stop** twice. Compare the two characters and the location
with your pre-save checkpoint. The game starts the moons again. If you
want to save further progress, choose **Writable copy** before using Q.

| Journey stop | PC or drive | Test | Byte or bits | Input | What to look for |
| --- | --- | --- | --- | --- | --- |
| Ask for the saved game | RAM:40B5 | X 40B5 | C5 | J | Mount the Play image exported after the save. |
| Saved disk ready | RAM:40B5 | Poll 40B5 | C5 | Mount SAVE GAME EDITOR | The disk has settled. The loader can now scan it. |
| Rejoin the party | RAM:408F | X 001F | 02 | Space (60s) | Both characters are back. Compare $AA00–$ABFF with the party on disk. |

## Ultima V in Drive 8

One step south in Iolo’s hut makes a sound, changes a byte in zero
page and moves a table up the screen. Saving takes longer. DOS updates
the directory before it writes the party. Use **Walkthrough → Ultima V
· Disks and sound** to stop on the sector that holds the new position.

| Destiny stop | PC or drive | Test | Byte or bits | Input | What to look for |
| --- | --- | --- | --- | --- | --- |
| Read the Program directory | GCR:18/1 | Sector | Decoded | Boot disk | Restart both processors and read the first directory sector. Check for ULTIMA V in Files, then Run. |
| Choose one drive | RAM:20C6 | X B000 | 01 | 1 | At the drive question, choose one drive. After the reset, $B000 holds that choice. Run normally to create a character, or choose Quick start for an existing party. |
| Quick start | RAM:2109 | X 00C5 | 22 | Hold J | Hold J until the loader samples key number $22. Run to skip the introduction and go straight to the Britannia request. |
| Step south in the hut | SID | Write | — | / | From (15,15), send one slash. The STA at $6BF7 writes $07 to $D418 before the party moves. |
| Next sound register | SID | Write | — | — | Catch the next change of volume. Follow SID to see the low nibble alternate between 7 and 0. |
| Move the party south | RAM:8558 | W 0003 | 10 | — | Continue from the sound. STX stores 16 in the live Y coordinate. Run to see the table scroll up 16 dots. |
| Save in progress | 1541 | 17/2 | 1320 | Space | At the Britannia request, insert the writable copy and let the disk settle first. Space starts the save. Checkpoint here with the gate still open. |

### Start a party

1. Connect the 1541 and mount the Program side whose first file is
   `ULTIMA V`. Select **Read the Program directory** and **Boot to stop**.
   Run to the drive question. Use **Choose one drive**, then Run.
   Unlimited speed helps. Press Space at the title and again during
   the introduction to reach the menu.
2. A used Britannia disk can have a party somewhere else. For this
   experiment press `/` once and Return for **Create New Character**.
   Enter `DROM`, Return, then `M`. Press Space to continue the story.
   Choose A at each of the seven questions. Press Space at the end.
3. At **Insert UNDERWORLD disk**, pause, mount Underworld and choose
   **Writable copy**. Run for a moment, then press Space. At the request
   for Britannia, export Underworld before replacing it. Repeat with
   a writable copy of Britannia. Export Britannia when asked for Program.
   Keep the two exports together. **Mount D64** changes disks in place.
   **Boot disk** restarts both processors.
4. Insert Program and continue to the menu. Choose **Journey Onward**
   with Return. Mount the newly exported Britannia, choose **Writable
   copy**, let the sensor settle and press Space. At **Dwelling**, pause
   and use **Set aside** to keep Britannia. Mount Dwelling, resume and
   press Space. Wait for the room and command prompt. Save a checkpoint
   called **Inside the hut**. Both disks travel with it.

On subsequent boots use **Quick start** immediately after **Choose
one drive**. It holds J through the load. At `$2109` the loader is
about to read `$C5`. Continue with Run. The game takes its own
shortcut to Journey Onward.

### Hear the step and watch the table

Enable Sound at Normal speed. Choose **Step south in the hut** and
**Run with /**. Stop at **Next sound register** to see the volume drop
to zero. The game makes two bursts of eight volume writes. The
[6581 mixer](../../components/devices/specifications/mos-6581.md)
makes the pulses audible even with silent voices. The C64 plays
effects here. The original game reserves music for the 128.

Choose **Move the party south**. Compare `$0002–$0003` with
`$BC00–$BC01`. The live pair is now `0F 10`, while the loaded copy
still says `0F 0F`. Run to the prompt. The table to the party’s right
has moved up one row. Restore **Inside the hut** and press `/` without
stopping to hear the entire step. The other directions are `@` north,
`:` west and `;` east.

### Save and return

Press Q, then Y at **Save game?**. At the Britannia prompt pause and
**Swap with** the writable Britannia. Run until the disk change has
finished and pause again, without answering the prompt. Choose **Save
in progress** and **Run with Space**. The drive passes over directory
and allocation updates on track 18. The stop follows **PRTY.DATA**
on track 17, sector 2 in this edition. Save **Mid-write**.

Run until **Done** and the request for Dwelling. Export Britannia now.
Its sector starts with two link bytes, the PRG load address `00 BC`,
then `0F 10`. Restore **Mid-write** and repeat. Both exports should be
identical. Boot Program afresh, choose Journey Onward and supply the
exported Britannia followed by Dwelling. The table should already be
one row higher. Press `@` to walk back.

See the [VICE comparison](../../../docs/software/ultima-v-c64.md)
for disk identification, timings and the byte comparisons, and the
[Commodore player card](https://c64sets.com/ultima5/u5_reference_card_c64.pdf)
for the original keyboard and disk instructions.

## Follow PRINT 6*7

In Walkthrough, **PRINT 6*7** starts from fresh power-on. Save any work
you want to keep first. The laboratory reproduces the
[VICE experiment](../../../docs/machines/commodore-64.md#follow-the-first-digit-of-42)
by pressing P at the first keyboard wait, holding each contact for two
visits to the keyboard IRQ routine and releasing it for two more.
Return stays down until the first digit is stored. The ROM scans every
switch and BASIC evaluates the expression.

At **Scan P**, look at the keyboard grid and CIA1. Save a checkpoint
called **P held**, reload the page and restore it. **Next stop** continues
the same input sequence. The screen at **Wait for input** still shows
the previous scan. Compare the codes at `$0519` with the display, then
advance once more. At **See 42**, look up the first digit in the VIC-II
panel. Its top row has just two dots set.

The laboratory reads these stops directly from the table. R and W stop
after the named KERNAL instruction accesses the byte. X checks the byte
before the next fetch. A line number restricts a wait to the indicated
PAL raster line, counted from zero.

| Stop | KERNAL PC | Test | Byte | Line | What to look for |
| --- | --- | --- | --- | --- | --- |
| BASIC prompt | E5CD | X 04C8 | 12 | 272 | The beam has drawn READY. The editor is waiting for a key. |
| Scan P | EAAB | R DC01 | FD | — | PA5 is low. The P switch pulls PB1 low, so the load returns $FD. Inspect CIA1 and the keyboard matrix. |
| Queue P | EB3C | W 0277 | 50 | — | The KERNAL queues PETSCII $50. The editor will display P as screen code $10 at $04F0. |
| Print 4 | EA1E | W 0519 | 34 | — | STA ($D1),Y puts the first digit at row 7, column 1. Its colour byte is at $D919. |
| Wait for input | E5CD | X 051A | 32 | — | Both digits are in screen RAM. The beam has yet to reach the answer on this scan. |
| See 42 | E5CD | X 0519 | 34 | 300 | Character 4 starts at $11A0 in the video bank. Its top byte $06 lights dots (13,56) and (14,56) inside the border. |

## Play a tone in BASIC

In Execution choose **Normal** and turn on **Sound**. In Walkthrough
choose **SID tone**. This starts a fresh machine and types these three
lines once the editor is ready. Save any work first.

```text
POKE 54296,15:POKE 54287,32:POKE 54292,248:POKE 54290,33
PRINT PEEK(54299),PEEK(54300)
POKE 54290,32
```

The [MOS 6581](../../components/devices/specifications/mos-6581.md)
starts at 54272 ($D400). Each voice takes seven bytes. Add 14 for
voice 3. Its frequency word starts at zero so writing 32 to the high
byte sets it to $2000. Adding that much to a 24-bit counter on each
clock makes a sawtooth repeat about 481 times a second.

The first line sets full volume, pitch, sustain and release ($F8),
then selects sawtooth ($20) and raises the gate ($01). At **Gate on**,
choose **Next stop** to hear the note. Save a checkpoint at **Read OSC3**.
Look at the phase and envelope in **SID**. Memory shows what a processor
read would return, whereas SID also shows the settings of write-only
registers. Try **Next stop** three more times, then restore and listen
again. Pausing stops playback. Unlimited runs the same chip silently.

| Sound stop | ROM PC | Test | Byte | Line | What to look for |
| --- | --- | --- | --- | --- | --- |
| Gate on | B82A | W D412 | 21 | — | BASIC opens the gate on voice 3. Choose Next stop to hear the sawtooth at Normal speed with Sound on. |
| Read OSC3 | B818 | R D41B | CA | — | PEEK samples the top eight bits of the sawtooth. Save a checkpoint here while the note is sounding. |
| Read ENV3 | B818 | R D41C | FF | — | The second PEEK finds full sustain. BASIC prints 202 and 255. |
| Gate off | B82A | W D412 | 20 | — | The last POKE clears only the gate. The oscillator keeps counting as the envelope falls. |
| Release complete | E5CD | X D41C | 00 | — | The editor is waiting for input and voice 3 has fallen silent. Restore the checkpoint to replay the release. |

The oscillator result depends on the exact timing of the keystrokes.
If you type by hand, expect the first number to vary. The walkthrough
uses the same 40,000-clock contact and gap for each key. From the first
PEEK to the last stop the mixer produces 67,974 samples at 48 kHz.

## The board

The interpreter and the KERNAL (Commodore's operating system) each
occupy 8 KiB. A separate 4 KiB chip holds the shapes of the characters.
Beside the main memory sits a store just four bits wide. This is how
the display fetches a colour at the same time as a screen code.

```machine
components {
    ram = ram 10000
    colour = ram 400
    basic = rom 2000
    kernal = rom 2000
    characters = rom 1000
    board = c64-board
    video = mos-6569
    sound = mos-6581
    cia1 = mos-6526
    cia2 = mos-6526
}

image basic external sha256 89878cea0a268734696de11c4bae593eaaa506465d2029d619c0e0cbccdfa62d
image kernal external sha256 83c60d47047d7beab8e5b7bf6f67f80daa088b7a6a27de0d7e016f6484042721
image characters external sha256 fd0d53b8480e86163ac98998976c72cc58d5dd8eb824ed7b829774e74213b420
```

## Three pins select the memory

The programmable logic array (PLA) sees the levels on the processor's
port, including pull-ups on released lines. LORAM and HIRAM together
enable BASIC. HIRAM alone suffices for the KERNAL. When either is high,
CHAREN chooses between I/O and character shapes. These rules assume
GAME and EXROM are high. The processor owns the port latches at `$00`
and `$01`. The board sees their effect on the pins.

```device
device "c64-board"

state {
  register PINS: 8
  array KEYS: 8[8]
  register JOY1: 8
  register JOY2: 8
  latch RESTORE
}

action reset "Release the bank lines and cassette sense" {
  PINS <- u8($17)
  KEYS[] <- u8(0)
  JOY1 <- u8(0)
  JOY2 <- u8(0)
  RESTORE <- 0
}

source pullUps "ROM selects and cassette sense" : 8 {
  return u8($17)
}

source portLevels "Levels seen at the PLA" : 8 {
  pins = register PINS
  return pins
}

action drive "Combine driven outputs and pulled-up inputs" (direction: 8, data: 8) {
  released = source pullUps()
  inputs = and(xor(direction, u8($FF)), released)
  PINS <- or(and(direction, data), inputs)
}

source basicVisible "LORAM and HIRAM" : flag {
  pins = register PINS
  return and(bit(pins, 0), bit(pins, 1))
}

source kernalVisible "HIRAM" : flag {
  pins = register PINS
  return bit(pins, 1)
}

source ioVisible "CHAREN with at least one ROM line high" : flag {
  pins = register PINS
  return and(bit(pins, 2), or(bit(pins, 0), bit(pins, 1)))
}

source charactersVisible "Character generator in place of I/O" : flag {
  pins = register PINS
  return and(not(bit(pins, 2)), or(bit(pins, 0), bit(pins, 1)))
}

source videoBank "Inverted PA1 and PA0 from CIA2" (port: 8): 16 {
  bank = xor(and(port, u8(3)), u8(3))
  return shiftBits(extend(bank, 16), left, 14)
}

source serialInputs "Inverted clock and data with no other IEC talker" (port: 8, direction: 8): 8 {
  low = and(and(port, direction), u8($30))
  return xor(shiftBits(low, left, 2), u8($FF))
}

action close "Closed contacts on a PA line" (row: 8, mask: 8) {
  KEYS[and(row, u8(7))] <- mask
}

source contacts "PB switches on a PA line" (row: 8): 8 {
  closed = array KEYS[and(row, u8(7))]
  return closed
}

action restoreKey "The independent RESTORE switch" (down: flag) {
  RESTORE <- down
}

source nmi "RESTORE pulls NMI low" : flag {
  down = latch RESTORE
  return down
}

action joysticks "Closed switches on the two control ports" (one: 8, two: 8) {
  JOY1 <- and(one, u8(31))
  JOY2 <- and(two, u8(31))
}

source portOne "Grounds on CIA1 port B" : 8 {
  closed = register JOY1
  return closed
}

source portTwo "Grounds on CIA1 port A" : 8 {
  closed = register JOY2
  return closed
}

source valid "Each joystick has five switches" : flag {
  one = register JOY1
  two = register JOY2
  return lessThan(or(one, two), u8(32), unsigned)
}

interface C64Board {
  size 1
  initialize reset
  reset reset
  validate valid
  view pullUps
  view portLevels
  input drive
  input close
  input restoreKey
  view contacts
  input joysticks
  view portOne
  view portTwo
  view nmi
  view basicVisible
  view kernalVisible
  view ioVisible
  view charactersVisible
  view videoBank
  view serialInputs
}
```

Writes pass through the ROMs to RAM. Only selected I/O takes a write
away from the underlying memory. In the I/O area the video chip responds
every 64 bytes, the SID every 32 and each CIA every 16. The expansion
windows are undriven in this profile. The bus supplies the open data bits, including
the high nibble of a colour read.

```machine
map 10000 {
    0000 = window A000 {
        read = ram
        write = ram
    }
    A000 = window 2000 {
        read = basic when board.basicVisible
        read = ram offset A000
        write = ram offset A000
    }
    C000 = window 1000 {
        read = ram offset C000
        write = ram offset C000
    }
    D000 = window 400 {
        read = video mirror 40 when board.ioVisible
        read = characters when board.charactersVisible
        read = ram offset D000
        write = video mirror 40 when board.ioVisible
        write = ram offset D000
    }
    D400 = window 400 {
        read = sound mirror 20 when board.ioVisible
        read = characters offset 400 when board.charactersVisible
        read = ram offset D400
        write = sound mirror 20 when board.ioVisible
        write = ram offset D400
    }
    D800 = window 400 {
        read = colour when board.ioVisible
        read = characters offset 800 when board.charactersVisible
        read = ram offset D800
        write = colour when board.ioVisible
        write = ram offset D800
    }
    DC00 = window 100 {
        read = cia1 mirror 10 when board.ioVisible
        read = characters offset C00 when board.charactersVisible
        read = ram offset DC00
        write = cia1 mirror 10 when board.ioVisible
        write = ram offset DC00
    }
    DD00 = window 100 {
        read = cia2 mirror 10 when board.ioVisible
        read = characters offset D00 when board.charactersVisible
        read = ram offset DD00
        write = cia2 mirror 10 when board.ioVisible
        write = ram offset DD00
    }
    DE00 = window 200 {
        read = unmapped when board.ioVisible
        read = characters offset E00 when board.charactersVisible
        read = ram offset DE00
        write = discard when board.ioVisible
        write = ram offset DE00
    }
    E000 = window 2000 {
        read = kernal when board.kernalVisible
        read = ram offset E000
        write = ram offset E000
    }
    unmapped = 00
}

cpu 6510 {
    A = 00  X = 00  Y = 00  SP = 03  PC = 0000
    DDR = 00  PORT = 00
    flags { N = 0  V = 0  D = 0  I = 0  Z = 1  C = 0 }
}
clock board 985248 Hz
reset { cpu }
```

## The first instruction

With the port released, the KERNAL answers the vector reads at `$FFFC`
and `$FFFD` with `E2 FC`. The stack pointer has counted down three places
to zero. For comparison with the PAL reference the first discarded reset
read marks time zero. The first opcode fetch is at clock six. The KERNAL
programs the port, tests RAM, initialises video and sets up the timers.
BASIC keeps `$0801` through `$9FFF` for the user. Subtract `$0801` from
`$A000` to get the number in the greeting.

The [VIC-II](../../components/devices/specifications/mos-6569.md)
has its own 16 KiB view selected by CIA2. It sees character ROM at
physical `$1000` and `$9000`, even while the CPU sees RAM there.
At the prompt the screen starts at `$0400` and the glyphs at `$1000`.
The CPU can write the last letter of `READY.` well before the beam
gets there.

## What changes with a drive attached?

The video bank uses just two pins of CIA2 port A. Three more pins drive
the IEC cable, and PA6 and PA7 read back CLK and DATA. With no other
device attached, the pull-ups and the computer's own drivers determine
those two bits. Attach a [1541](../6502/commodore-1541.md#three-wires-and-two-different-views)
and either computer can pull a line low. Even before BASIC starts, the
KERNAL can see DATA low during drive reset.

The two processors have different clocks. At the end of a 6510 store
to CIA2 port A or its direction register, first run the drive up to
that point with the previous cable levels. Then publish the new levels.
The drive finishes its current instruction, so it can be a few clocks
ahead. Reversing the order lets it see an edge too early. In the
[fast loader](#elite-in-drive-8), the fourth pair of a byte arrives
only 24 C64 clocks after the first.

## From a switch to an expression

Both [6526s](../../components/devices/specifications/mos-6526.md)
count board clocks, even when the VIC-II holds the processor. Their
time-of-day inputs receive 50 pulses per second. CIA1 and the VIC-II
share IRQ. CIA2 and the separate RESTORE switch share the edge-sensitive
NMI input.

On a timer interrupt the KERNAL scans the switches between CIA1's ports.
Each row below is one PA bit. Each column is one PB bit. With P pressed,
driving PA5 low (`$DF`) pulls PB1 low (`$FD`). Several closed switches
can conduct a low level through more than one row and column. Joysticks
share those wires. Up, down, left, right and fire ground bits 0 through
4 of PB for joystick 1, PA for joystick 2. PB4 also connects to the
[VIC-II light pen input](../../components/devices/specifications/mos-6569.md#why-does-the-space-bar-move-the-light-pen).
Try left and fire on port 2
at the prompt. The normal `$7F` on PA becomes `$6B`.

| PA | PB0 | PB1 | PB2 | PB3 | PB4 | PB5 | PB6 | PB7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Delete | Return | Right | F7 | F1 | F3 | F5 | Down |
| 1 | 3 | W | A | 4 | Z | S | E | LeftShift |
| 2 | 5 | R | D | 6 | C | F | T | X |
| 3 | 7 | Y | G | 8 | B | H | U | V |
| 4 | 9 | I | J | 0 | M | K | O | N |
| 5 | + | P | L | - | . | : | @ | , |
| 6 | £ | * | ; | Home | RightShift | = | ↑ | / |
| 7 | 1 | ← | Control | 2 | Space | Commodore | Q | RunStop |

At `$E5CD` the screen editor waits for input. Follow the scan through
`$EAAE` to the store at `$EB3C`. The KERNAL queues PETSCII `$50` at
`$0277`. Type `PRINT 6*7` and Return. The interpreter evaluates the line
and the editor writes screen codes `$34 $32` at `$0519–$051A`. The
next scan of that row displays **42**.

The [runtime](commodore-64/bus.ts) saves the switch contacts, interrupt
edges, both CIAs, processor, memory, SID, filter, raster, fetched row
and partially drawn image together at instruction boundaries. No keyboard buffer,
interrupt schedule or prompt is supplied by the host. With Drive 8 attached,
its processor, VIAs, disk and read channel share that checkpoint. Tape drives
and cartridge logic remain outside this profile.
