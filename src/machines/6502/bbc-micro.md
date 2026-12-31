# BBC Micro Model B

The first byte the Model B asks for is in the operating system. The first
byte it **prints** comes much later, after it has tested memory and
programmed the display. In between, the CPU
has to learn which sockets respond, how fast a peripheral can answer and
when the keyboard needs attention.

Acorn built the BBC Micro for the BBC Computer Literacy Project. This
chapter follows the UK 32 KiB Model B with OS 1.20, BASIC II and Acorn
DFS 1.2. The [service manual][service] describes the circuits. The
[reference audit](../../../docs/machines/bbc-micro.md) identifies the ROMs,
disc and comparison procedure.

## Using the laboratory

Choose **Load files** and select the three 16 KiB ROMs (`os.rom`,
`BASIC.ROM`, `DFS-1.2.rom`) and `saa5050.bin` in any order. The laboratory
checks the contents and remembers them in this browser. The character
generator is the 5,760-byte dot array described below, with SHA-256
`788c559e1b819770541762ee1a790cfe8c41d1ca10648fa600dbb8d46bc3d478`.
No firmware travels with the page.

**Start BASIC** runs the boot sequence and pauses at the first prompt
after two seconds of machine time. For free typing, press **Run** and
click the screen. Letters enter in capitals. Enter sends Return, Backspace
sends Delete and you can paste several lines. Each key closes for 140,000
clocks followed by a gap of 120,000. Pausing freezes the queue.

For a guided experiment start at a fresh prompt. Choose **PRINT 6*7**.
At **Scan P**, bit 7 is high because the P switch is closed. Choose
**Next stop** to let BASIC finish the calculation. Click the address
of the second digit and look one byte to its left in Memory. Try
**Watch writes** there, then restore a checkpoint saved before the
calculation and repeat it. Watches survive restoration.

**Step** advances one instruction or interrupt entry. **Over** follows
a subroutine to its return. **Out** needs a call observed since boot or
restore. Select an address in Disassembly to inspect it in Memory or use
the circle to set a breakpoint. In the paged area, `BASIC:8000` and
`DFS:8000` distinguish physical sockets. A bare `8000` matches either.
Memory shows VIA pins, serial latches and the 8271’s data and result
registers without acknowledging interrupts.
A dash marks an unavailable byte. An I/O watch uses the actual bus transfer.

For sound, select **Normal**, enable **Sound** and try **SOUND** at a
fresh prompt. The laboratory pauses partway through the tone. Save a
named checkpoint, reload the page, restore it and press **Run** to hear
the rest. Unlimited speed still clocks the chip with the speaker muted.

## Following ANSWER through the cassette interface

1. Select **Cassette** beside Drive 0. Choose **Fresh power-on**,
   then **Start BASIC**. Eject any previous
   tape after exporting it. Choose **Save ANSWER**. The keyboard enters
   `*TAPE`, the numbered line and the SAVE command. Follow **Next stop**
   to the recording prompt. Choose **Record + Return** to start a new tape.
2. Follow the block marker and the PRINT token. Save a checkpoint during
   transmission. Continue to **Saved** and **Export UEF**. Restore the
   checkpoint after a page reload and complete the same recording again.
3. Power on again. A finished recording becomes a rewound tape. To test
   the exported file, eject the tape and choose **Load UEF**. Start BASIC
   and choose **Load ANSWER**. The OS controls the motor. Stop at
   **Receive PRINT** and save another checkpoint. The next stop shows
   the token in RAM. Continue to **Loaded**, then choose **Run ANSWER**.

## Booting a disc in Drive 0

Choose **Drive 0** beside Cassette or open it from **Panels**.
Choose **Load SSD** and select a single-sided DFS disc.
Each 256-byte sector in the file
follows the previous one in logical order. The drive supplies zeroes
beyond a short image, up to 80 tracks. The file selector interprets the
catalogue independently of the 6502. Select a file to see its starting
track and sector, length and load address in main RAM, where applicable.

Choose **Inspect file** to open **Files**. Enter the offset in hex
and the byte count in decimal. Try `00FE` and 8 bytes in `T.CODE`.
DFS allocates consecutive sectors, so the first two bytes come from
track 26 sector 7 and the next six from sector 8. Select a byte to see
its offset in the SSD. The final row ends at the file length, even
when the sector has room for more.

**Watch reads** and **Watch writes** follow one selected byte. For a
new file, choose **Other filename…** and enter its directory letter,
a dot and up to seven characters. The stops match the disc title and
the full name, ignoring case in the name. The lab checks the current
catalogue on each transfer. Two entries with the same name or a shared
sector prevent a unique match. A replacement disc with the same title
and filename can trigger the same stop. It starts with no RAM links.

For the guided example use the [reference disc](../../../docs/machines/bbc-micro.md#one-machine-and-one-disc).
With *Elite* inserted, try the following experiments.

1. Choose **Start BASIC** at power-on and press **\*CAT**. DFS prints
   the title, cycle 05, option 3 and 26 filenames. The last lines wrap
   around the end of screen RAM. The CRTC moves the top of the display.
2. Select **Pause at first stop** and press **Shift-Break**. This repeats
   the comparison from cold power-on with Shift held for the first
   2,000,000 clocks. At **Read catalogue**, DFS has issued the command.
   Choose **Next stop** to see how the first byte passes through the
   8271 into RAM. Click the status line to inspect the registers.
3. At **Half a sector**, save a named checkpoint. The disc, rotational
   position, controller and interrupt state travel with the checkpoint.
   Reload the page, restore it and continue. Compare **Catalogue RAM**
   with sectors 0 and 1. The first 14 bytes of sector 2 at $1200
   select BASIC and chain the loader.
4. Select **T.CODE** in Drive 0. When **Enter docked code** stops
   before $11E6, all 19,997 bytes match RAM starting at $11E3.
   **Step** follows the jump to $11FB. With **Pause at first stop**
   clear, **Shift-Break** runs directly to this entry. Continue with
   **Next stop** to see the title screen.

A fresh power-on preserves the inserted disc. A checkpoint also survives
a page reload. Restoring a checkpoint replaces the current media with
the saved copies. Only this disc has automatic stops. Other SSDs run
until you pause or hit a debugger stop.

## Flying from Lave

After **Enter docked code** choose **Next stop**. You are watching the
original BBC program from the disc in Drive 0. Select **Normal** and
enable **Sound** to listen. **Unlimited** still clocks the sound chip
but mutes the speaker.

1. At **Title screen**, choose **N → Dock** to start a new commander.
   At **Docked at Lave**, save a named checkpoint. The view number at
   $0087 is 8 and the docked flag at $008E is $FF.
2. Choose **f0 → Launch**. The drive reads D.CODE over T.CODE at
   $11E3. At **Launch**, select D.CODE in Drive 0 and compare all
   17,437 bytes with RAM. **Next stop** follows the jump into flight.
3. Save **Flight**. For free flight press **Run**, click the screen
   and hold the keys below. Try steering and accelerating together.
   Pausing or leaving the screen releases live keys. For a repeatable
   shot restore **Flight** and choose **A → Fire**.
4. Follow **Next stop** through both video modes, the keyboard read,
   the store to $7727 and the first sound command. At **Laser on screen**
   save a checkpoint. Reload the page, restore it, then follow the
   erasure and **End of shot**. The timed A press finishes on its own.
5. Restore **Flight** and choose **Idle replay**. The lab runs without
   A to the same field as **Laser on screen**. The dot stays black.

| Physical keyboard | BBC control |
| --- | --- |
| N, then F10 | Answer N, then press BBC f0 to launch |
| Comma and full stop | Roll |
| S and X | Pitch |
| Space and slash | Accelerate and slow down |
| A | Fire the laser |

## Saving a commander

The first time you load an SSD, Drive 0 protects it. **Writable copy**
gives the emulated computer a private 80-track surface. It leaves the
original file alone. **Export SSD** downloads the copy between commands.
Power-on keeps the disc and its permission. A checkpoint keeps the
partly written surface, both bytes in flight and any remaining keystrokes.

1. Boot the original disc and stop at **Docked at Lave**. Choose
   **Writable copy** in Drive 0. Save a checkpoint here so you can also
   try launching. In Walkthrough choose **Buy food** instead of launching.
2. At **Food aboard** the hold contains one tonne. Click the address
   to inspect $036F. **Next stop** returns to the status screen. A tonne
   costs 3.6 Cr, so the 100 Cr you started with have fallen to 96.4 Cr.
3. Choose **Save BEEB**. The game asks DFS to create `E.BEEB`. Follow
   **Next stop** from **Write catalogue** to **Catalogue on disc**.
   Select `E.BEEB` in Drive 0. DFS has allocated sector 451, but has
   yet to put a single byte of the commander there.
4. Continue to **Cash to disc** and **Half written**. Check Drive 0
   shows 128 bytes recorded. Save a checkpoint here. Follow the write
   result to **BEEB saved** and choose **Export SSD**. Reload this page,
   restore the checkpoint and finish again. The downloads should agree.
5. Choose **Load SSD** and open the exported file. **Shift-Break**
   cold-boots this disc. From **Enter docked code** continue to
   **Saved title** and choose **Load BEEB**. Follow the sector into
   the file buffer, then watch the game restore the hold. **Show status**
   displays BEEB at Lave with 96.4 Cr. **Show inventory** shows the food.

For comparison, repeat the purchase on the protected original. At
**Write catalogue**, **Next stop** catches DFS reading result $12.
The command never reaches the data transfer. The catalogue still has
26 files.

### From the hold to a sector

The **Cash**, **Cargo** and **Market** links in Drive 0 point into
the live commander. Cash occupies four bytes, most significant first.
The game stores credits in tenths, so $03C4 means 964 tenths. Before
the save the game puts the commander in a 256-byte buffer at $0B00.
DFS also uses this buffer on reload. The first 75 bytes correspond to
$0358–$03A2. The name at $0350 comes from the filename.

| Value | Live RAM | File buffer | SSD offset | Change |
| --- | --- | --- | --- | --- |
| Cash | $0361–$0364 | $0B09–$0B0C | $1C309–$1C30C | 00 00 03 E8 → 00 00 03 C4 |
| Food aboard | $036F | $0B17 | $1C317 | 00 → 01 |
| Food for sale | $038D | $0B35 | $1C335 | 10 → 0F |

The load address in the catalogue is zero. The game supplies its own
buffer address. Track 45, sector 1 gives `(45 × 10 + 1) × 256 = $1C300`,
exactly where the short original SSD ended.

### Interrupt the save

When can you safely take the disc out? DFS writes the catalogue in two
parts. Sector 0 holds the names. Sector 1 holds the file count and each
file's length, addresses and first sector. Both halves refer to a file
by its position in the list. Watch what happens as DFS inserts a new
name at the front.

1. Follow [Saving a commander](#saving-a-commander) to **Write catalogue**.
   In **Drive 0 → Sector writes**, choose **Every sector**. Use **Run**
   twice. The 8271 writes two sectors in one command. At the first stop
   the drive is still busy. **Export SSD at this write** works even here.
2. Select **Half written** in Walkthrough and use **Run to stop**. Save
   a checkpoint. Only the two catalogue sectors have finished. The first
   128 bytes of the commander are already on the surface.
3. Use **Run** to finish sector 451. Choose each retained write and
   export its SSD. Each download captures the disc immediately after
   that sector, even when you select it later. The lab keeps the most
   recent 32 writes. Export before replacing the disc, powering on or
   restoring a checkpoint.
4. Reload the page, restore **Half written** and set **Stop on** to
   **Sector number**, `451`. Run and export again. Only the last write
   appears in this history. Its SSD should match the third download.

| Sector just finished | Clock | What the next Shift-Break finds |
| --- | ---: | --- |
| 0 · names | 43,702,902 | DFS still counts 26 files. `E.BEEB` has the old `$.LOAD` entry's 272 bytes at sector 449. `$.!BOOT` is now in slot 27. DFS reports `File not found`. |
| 1 · attributes | 43,742,582 | All 27 names and locations agree. Elite starts and can read `E.BEEB`, but its 256 bytes at sector 451 are all zero. |
| 451 · commander | 46,341,491 | The saved commander can return to Lave with 96.4 Cr and a tonne of food. |

Switch the stop **Off**. Load each download in turn and choose
**Shift-Break**. On the first disc, pause at the DFS error. On the
other two, continue through **Saved title → Load BEEB** to **Read BEEB**.
Select **Check commander** and use **Run to stop** on both. This skips
**Restore food**, which requires the tonne to be present.

At $38CC, `BNE` tests the comparison of A with the stored checksum at
$11D4. **Step** once. With the empty record, $49 differs from $00 and
the branch returns to $38C6 to calculate the checksum again. With the
completed file both bytes are $9F, Z is set and execution continues at
$38CE. The name in RAM at $0350 reads BEEB in both cases.

### Follow one tonne of food

1. At **Catalogue on disc**, select `E.BEEB` in Drive 0 and choose
   **Inspect file**. Enter `17` in **File +$**. You should see $00
   at track 45 sector 1, offset $17. Choose **Watch writes** and
   **Watch reads**. The stops stay in this browser across restores.
2. Choose **Run**. At 46,311,412 clocks, **Inspect E.BEEB +$0017**
   in Execution leads back to the byte, now $01. Open its RAM link.
   The instruction at $0D18 loaded $01 from $0B17. At $0D1A the
   processor supplied it to the 8271 through $FE84. The controller
   shifted it out later. The stop catches the first instruction boundary
   after the head recorded it, while DFS is waiting for the next request.
3. In Walkthrough select **Half written** and choose **Run to stop**.
   Save a checkpoint. Watch writes at file offsets $80 and $81.
   Both bytes are already inside the controller. **Run** twice to
   catch them reaching the SSD from $0B80 and $0B81. Reload the page,
   restore and repeat. Continue to **BEEB saved** and export the SSD.
4. Boot the export as above. **Load BEEB** pauses at 35,610,710 clocks.
   DFS read $01 from $FE84 at $0D0A and stored it at $0B17 at $0D1B.
   Inspect the byte again, then use **Run to stop** to finish **Read
   BEEB**. **Next stop** catches Elite copying it into $036F.

Files links the most recent contiguous RAM transfer observed for each
sector through the DFS 1.2 interrupt routines. The live value can change
afterwards. A catalogue write clears the links because DFS may reassign
sectors. A custom loader can service the controller directly. In that
case the lab can catch the data port read or surface write without
claiming a RAM address.

### Repeating the keyboard input

The laboratory uses the following key sequences. Each pair of numbers
gives the press and release clocks in **units of 10,000 board clocks**.
For example F1 goes down at 30,400,000 clocks and comes up at 30,600,000.
The keyboard changes at the first instruction boundary at or past
each deadline. Pausing never lengthens a press. K0, K1 and K2 are the
digit keys. AT is the BBC @ key.

| From stop | Action | First stop | Key intervals |
| --- | --- | --- | --- |
| Title screen | N → Dock | Docked at Lave | N 2600–2640 |
| Docked at Lave | f0 → Launch | Launch | F0 3040–3080 |
| Flight | A → Fire | Space view | A 4680–4740 |
| Docked at Lave | Buy food | Food aboard | F1 3040–3060, K1 3120–3140, RETURN 3200–3220, F8 3570–3590 |
| After purchase | Save BEEB | Write catalogue | AT 3690–3710, K2 3770–3790, B 3850–3864, E 3876–3890, E 3902–3916, B 3928–3942, RETURN 3954–3974, K0 4034–4054 |
| Saved title | Load BEEB | Read BEEB | Y 2600–2620, K1 2740–2760, B 2820–2834, E 2846–2860, E 2872–2886, B 2898–2912, RETURN 2924–2944, K0 3004–3024 |
| BEEB loaded | Show status | Commander status | SPACE 3724–3744 |
| Commander status | Show inventory | Commander inventory | F9 3824–3844 |

## The Hobbit from disc to tape

The [HOB-L edition](../../../docs/machines/bbc-micro.md#the-hobbit)
boots from Drive 0 and saves the adventure on cassette. Leave the disc
read-only. Use **Unlimited** for the tape transfers if you like. Recording
takes just over three minutes on the BBC's clock.

1. **Load SSD** and choose **Shift-Break**. Click the screen and press
   Space at each of the five introduction pages, then once at the title.
   The hall appears as coloured MODE 7 text. The bottom window takes
   commands. Wait for a new `>` before typing each one and press Return.
2. Try `INVENTORY`, `OPEN CHEST` and `EAST`. The map starts in your
   hands. By the time you reach the hills Gandalf has taken it back.
3. Type `SAVE`, then `HILLS` at the name prompt. At `RECORD then RETURN`,
   **Pause**, open **Cassette** and choose **Record**. Press **Run**
   and Return. Try pausing around 2,000 frames. Save a named checkpoint,
   reload the page, restore it and resume. Wait for `SAVE COMPLETE`,
   pause and **Export UEF**.
4. Reload the page and boot the original disc again. At the hall, pause
   and **Load UEF** with the exported file. Run, enter `LOAD`, then
   `HILLS`. At `PLAY THEN RETURN`, pause. Click the screen and press
   Return once to queue the key. Choose **Hills from tape** in
   Walkthrough and **Run to stop**.
5. Click $35C8 to inspect the eleventh byte of the adventure. It was
   $01 in the hall. Now it is $04. Use **Next stop** twice to follow it
   into zero page and back. Press **Run** to finish loading. The hall
   text is still on screen after `LOAD COMPLETE`. Type `LOOK` to see
   the hills again and `INVENTORY` to check who has the map.

Why does this byte move? The game and the operating system both need
fast access to zero page. The loop at $06FF exchanges $0090–$00FF with
$3590–$35FF. At $0706 it stores A in the workspace. At $0709 it stores
X in zero page. The two stores exchange one pair of bytes before Y
counts down to the next pair. A checkpoint can catch the exchange
between the two stores.

## Laboratory stops

R and W observe a completed instruction that read or wrote the byte.
X stops before the processor fetches the indicated opcode. The laboratory
uses the table itself to match the instruction, direction, address and
value. Screen addresses assume each example starts at a fresh prompt.
For **Recording prompt** let the final Return go and give the operator
three quarters of a second, as in the native comparison. At or after
14,080,000 clocks we catch the OS polling for input with the motor on.
This keeps the wait for the operator out of the recorded leader.

| Walkthrough | Stop | PC | Access | Byte | What to look for |
| --- | --- | --- | --- | --- | --- |
| PRINT | Scan P | F10B | R FE4F | B7 | The OS selected row 3, column 7. Bit 7 carries the closed contact. |
| PRINT | Write 42 | CFE6 | W 7D49 | 32 | The 2 follows the 4 at $7D48. The display reads both codes from RAM. |
| SAVE | Tokenise PRINT | BASIC:BD0A | W 1905 | F1 | BASIC replaced the five letters of PRINT with one byte in line 10. |
| SAVE | Recording prompt | E581 | R 0268 after 14080000 | 00 | The OS is waiting for a key at RECORD then RETURN. Arm the recorder now. |
| SAVE | Start block | F5A5 | W FE09 | 2A | The serial data register accepts the marker before the filename. |
| SAVE | Send PRINT | F5A5 | W FE09 | F1 | The token from $1905 is in flight. Its frame is still incomplete. |
| SAVE | Saved | CFE6 | W 7DE0 | 3E | The motor has stopped and the prompt has returned. Export the tape. |
| LOAD | Read block | F5A9 | R FE09 | 2A | The receiver has recognised the marker. The filename comes next. |
| LOAD | Receive PRINT | F5A9 | R FE09 | F1 | The ROM has read the PRINT token. Watch where it puts it next. |
| LOAD | Restore PRINT | F5FE | W 1905 | F1 | The token is back at $1905. The rest of the line and CRC still follow. |
| LOAD | Loaded | CFE6 | W 7E30 | 3E | The prompt returns after the OS checks the block. Inspect $1900 through $190B. |
| RUN | Run ANSWER | CFE6 | W 7E61 | 32 | BASIC executed the reloaded line. The final digit of 42 is on screen. |
| CAT | Request directory | DFS:ACA0 | W FE80 | 53 | DFS asks the controller to read sectors. The next three writes supply track, sector and count. |
| CAT | Directory in RAM | 0D1B | W 0FFF | 00 | All 512 bytes match the disc now. Watch $0E08 as DFS marks entries in RAM while listing them. |
| CAT | Catalogue listed | CFE6 | W 7C38 | 3E | The OS prints the next prompt after the 26 files. The title occupies the first eight catalogue bytes. |
| BOOT | Read catalogue | DFS:ACA0 | W FE80 | 53 | Track 0, sector 0 and size/count $22 follow at $FE81. The motor is already up to speed. |
| BOOT | First disc byte | 0D0A | R FE84 | 45 | The NMI routine collects the E of Elite in A. Reading the data port lowers INTRQ. |
| BOOT | Store the E | 0D1B | W 0E00 | 45 | The CPU stores the first character in the catalogue buffer. |
| BOOT | Half a sector | 0D1B | W 0E7F | C4 | Save a checkpoint here. The drive still has 128 bytes of this sector to send. |
| BOOT | Catalogue complete | 0D1B | W 0FFF | 00 | Both sectors are in RAM. Option 3 tells DFS to execute the boot file. |
| BOOT | Boot script | 0D1B | W 120D | 0D | Inspect the fourteen bytes starting at $1200. This Return ends the second command. |
| BOOT | Load T.CODE | 0D1B | W 11E3 | 4C | Sector 267 starts at image offset $10B00. Its first byte is a JMP opcode. |
| BOOT | Enter docked code | 11E6 | X 11E6 | 4C | Compare T.CODE with RAM now. Step executes JMP $11FB. |
| FLIGHT | Title screen | 470F | X 470F after 26000000 | 85 | N starts a new commander. The keyboard closes the N switch for one fifth of a second. |
| FLIGHT | Docked at Lave | 2611 | X 2611 after 30400000 | F0 | Save Docked here. The station flag at $008E is $FF. Choose f0 to launch or Buy food to save a commander. |
| FLIGHT | Launch | 11E3 | X 11E3 after 30800000 | 4C | Compare D.CODE in Drive 0 with RAM before this JMP $1201. The flight program has replaced the docked program. |
| FLIGHT | Flight | 1782 | X 1782 after 46800000 | 65 | Save Flight here. Choose Run to steer, or fire a measured shot and compare with Idle replay. |
| FLIGHT | Space view | 112F | W FE20 after 46800000 | 08 | The vertical sync interrupt has started VIA Timer 1. Each space pixel occupies two dots. |
| FLIGHT | Colour dashboard | 1159 | W FE20 after 46818000 | 04 | Timer 1 interrupts the CPU. The ULA now repeats each pixel four times and the palette writes follow. |
| FLIGHT | Read A | 4447 | R FE4F after 47000000 | C1 | Row 4, column 1 selects A. A closed switch sets bit 7. The same read returns $41 when idle. |
| FLIGHT | Light the laser | 17F1 | W 7727 after 47000000 | 80 | STA ($07),Y sets bit 7. The beam has yet to fetch the white pixel at (32,191). |
| FLIGHT | Laser sound | EB28 | W FE4F after 47017000 | BE | The OS puts $BE on the sound bus. The following strobe writes the chip at clock 47,048,915. |
| FLIGHT | Laser on screen | 16C4 | X 16C4 after 47058000 | 84 | Save here and replay the rest of the shot. Compare this field with Idle replay from Flight. |
| FLIGHT | Erase the laser | 17F1 | W 7727 after 47058000 | 00 | The same instruction clears the byte. The completed field still shows the shot until the beam catches up. |
| FLIGHT | End of shot | 285C | X 285C after 47400000 | D0 | The timed key is up. Restore Flight to compare with no shot, or Run to fly. |
| TRADE | Food aboard | 297F | W 036F after 32000000 | 01 | One tonne enters the hold. The next store reduces the market supply. Continue to status. |
| TRADE | After purchase | 3C96 | X 3C96 after 36900000 | 8D | Check 96.4 Cr. Choose Writable copy in Drive 0 before Save BEEB, or leave the disc protected to see the error. |
| TRADE | Write catalogue | DFS:ACA0 | W FE80 after 43000000 | 4B | DFS issues Write Data for two sectors. In Drive 0 → Sector writes choose Every sector and Run to separate the names from the attributes. |
| TRADE | Catalogue on disc | DFS:ACAA | R FE81 after 43742000 | 00 | Select E.BEEB in Drive 0. Its entry points to track 45 sector 1. Only the catalogue has been written. |
| TRADE | Cash to disc | 0D1A | W FE84 after 46309000 | C4 | The low byte of 96.4 Cr passes from $0B0C through the 8271 to SSD offset $1C30C. |
| TRADE | Half written | 0D1A | W FE84 after 46324700 | 00 | Save a checkpoint. 128 bytes are on the disc. Two more are in the controller. |
| TRADE | Write complete | DFS:ACAA | R FE81 after 46341000 | 00 | DFS reads success after the sector and CRC. Compare the file buffer with the commander. |
| TRADE | BEEB saved | 2611 | X 2611 after 52540000 | F0 | Export SSD in Drive 0. Load the download and choose Shift-Break to start a fresh machine. |
| PROTECT | Write protected | DFS:ACAA | R FE81 after 43662000 | 12 | DFS sees the write protect tab before transferring any bytes. Restore Docked and choose Writable copy. |
| RELOAD | Saved title | 184F | X 184F after 26000000 | 85 | The extra catalogue entry changes the boot timing. Load BEEB answers Y, chooses load and supplies the filename and drive. |
| RELOAD | Read BEEB | 0D1B | W 0BFF after 35640000 | 00 | All 256 bytes are back at $0B00. Inspect the buffer before the game copies the commander. |
| RELOAD | Restore food | 38BE | W 036F after 35643000 | 01 | The game restores the tonne of food from $0B17. Watch the same instruction restore cash and name. |
| RELOAD | Check commander | 38CC | X 38CC after 35644000 | D0 | Compare A with $11D4. Step through BNE. Equal checksums continue at $38CE. A mismatch returns to $38C6 to try again. |
| RELOAD | BEEB loaded | 3C27 | X 3C27 after 37240000 | E8 | Check BEEB at $0350. Show status presses Space to return to Lave. |
| RELOAD | Commander status | 260F | X 260F after 38240000 | A5 | BEEB is docked at Lave with 96.4 Cr. Show inventory presses f9. |
| RELOAD | Commander inventory | 260F | X 260F after 39240000 | A5 | The hold contains one tonne of food after a cold boot of the exported disc. |
| HOBBIT | Hills from tape | 0737 | W 35C8 | 04 | After OSBGET the game stores byte 10 of the first HILLS block. The saved value is still outside zero page. |
| HOBBIT | Hills in zero page | 0709 | W 00C8 | 04 | With Y at $38, STX $90,Y puts the saved byte at $00C8. The previous occupant is at $35C8. |
| HOBBIT | Hills back in workspace | 0706 | W 35C8 | 04 | Both locations hold $04 until the next instruction restores the operating system byte. Step once and compare them. |

## The address decoder

A15 low selects RAM. With A15 high, A14 distinguishes the paged socket
from the operating system. FRED, JIM and SHEILA take three pages out of
the OS range. The last page still belongs to the OS, including the reset
vector at `$FFFC`. Only ROMSEL bits 0 and 1 reach the four sockets on
this board. The OS searches sixteen logical numbers and finds aliases.

```machine
components {
    ram = ram 8000
    basic = rom 4000
    dfs = rom 4000
    os = rom 4000
    board = bbc-io
    system = mos-6522
    user = mos-6522
    video = bbc-video
    sound = sn76489
    serial = bbc-serial
    fdc = intel-8271
}

image os external sha256 2d9fea69017864f6962704481829f95fee08446c8c3a13826d5d4e44000ac9de
image basic external sha256 45bd55dc0f6f0f8f1fe9e2481de7def206565eec8f600ba3068b849ca4132079
image dfs external sha256 e745e34895225a6650b712c1dd0656cb0b0b15f072a8ae6d9ea8d1ac257eb3d6

map 10000 {
    0000 = ram
    8000 = window 4000 {
        read = basic when board.basicSelected
        read = dfs when board.dfsSelected
        read = board mirror 1
        write = discard
    }
    C000 = window 3C00 {
        read = os
        write = discard
    }
    FE00 = window 8 {
        read = video mirror 2
        write = video mirror 2
    }
    FE08 = window 10 {
        read = serial
        write = serial
    }
    FE18 = window 8 {
        read = board offset 18
        write = board offset 18
    }
    FE20 = window 10 {
        read = video offset 2 mirror 2
        write = video offset 2 mirror 2
    }
    FE30 = window 10 {
        read = board offset 30
        write = board offset 30
    }
    FE40 = window 20 {
        read = system mirror 10
        write = system mirror 10
    }
    FE60 = window 20 {
        read = user mirror 10
        write = user mirror 10
    }
    FE80 = window 20 {
        read = fdc mirror 8
        write = fdc mirror 8
    }
    FEA0 = window 60 {
        read = board offset A0
        write = board offset A0
    }
    FF00 = window 100 {
        read = os offset 3F00
        write = discard
    }
    unmapped = FF
}
```

The ROMs are verified external images. A comparison power-on fills RAM
above zero page with `$FF`, matching the reference's starting conditions.
The reset sequence subtracts three from the chosen initial stack pointer
and reads `CD D9` from the vector. The first instruction is at `$D9CD`.

```machine
cpu 6502 {
    A = 00  X = 00  Y = 00  SP = 00  PC = 0000
    flags { N = 0  V = 0  D = 0  I = 0  Z = 0  C = 0 }
}
clock cpu 2 MHz
reset { cpu }
```

## Crossing the 1 MHz bus

A fast transfer uses one 2 MHz clock. A slow transfer has to occupy a
whole peripheral period and finish on the correct phase. A nominal end
on an even tick adds one clock. An odd end adds two. FRED and JIM always
use the slow bus. On SHEILA, the 6845, serial interfaces, both VIAs and
the ADC are slow. The Video ULA, paging latch and disc controller stay fast.

The [board runtime](bbc-micro/runtime.ts) counts the 6502's transfers
from the opcode fetch. On indexed stores the processor reads the
provisional address while it corrects the high byte. That read and the
final write can **both** stretch. Each extra clock advances both VIAs,
the video counters, keyboard scanner, ADC, sound chip and serial interface.

The processor samples IRQ before the end of most instructions. If the
last access has already cleared a flag when the CPU asks for its sample,
the board returns the level recorded at the earlier clock. For example,
the OS's `CLI` followed immediately by `SEI` can accept an interrupt even
though I is set by the time the CPU pushes its status.

```device
device "bbc-io"

state {
  register ROMSEL: 8
  register IC32: 8
  register ADC: 8
  register CONVERSION: 16
  register RESULT: 8
  register FLOATING: 8
  array KEYS: 8[16]
}

action reset "Release all switches and leave the converters idle" {
  ROMSEL <- u8(0)
  IC32 <- u8(0)
  ADC <- u8($40)
  CONVERSION <- u16(0)
  RESULT <- u8(0)
  FLOATING <- u8(0)
  KEYS[] <- u8(0)
}

source valid "No conversion lasts more than ten milliseconds" : flag {
  count = register CONVERSION
  return lessThan(count, u16(20001), unsigned)
}

source waitClocks "Stretch a slow transfer to the trailing edge of the peripheral clock" (address: 16, odd: flag): 8 {
  page = highByte(address)
  group = and(lowByte(address), u8($E0))
  expansion: flag = equal(and(page, u8($FE)), u8($FC))
  slow: flag = or(or(zero(group), equal(and(group, u8($C0)), u8($40))), equal(group, u8($C0)))
  stretched: flag = or(expansion, and(equal(page, u8($FE)), slow))
  return select(stretched, select(odd, u8(2), u8(1)), u8(0))
}

source socket "Only the low two ROMSEL bits reach the sockets" : 8 {
  bank = register ROMSEL
  return and(bank, u8(3))
}

source basicSelected "Socket 0" : flag {
  bank = source socket()
  return zero(bank)
}

source dfsSelected "Socket 1" : flag {
  bank = source socket()
  return equal(bank, u8(1))
}

action videoByte "Video RAM last drove the shared bus" (value: 8) {
  FLOATING <- value
}
```

## The slow data bus

System VIA port B selects a bit of the addressable latch IC32. PB3 is
the data, PB0–2 are the address. Output 3 high allows automatic keyboard
scanning. Low lets the OS put a column on PA0–3 and a row on PA4–6,
then read the selected contact on PA7. Each column below is a byte of
physical switches. The modifier row can be read but does not request
an interrupt by itself.

The [key matrix](bbc-micro/keyboard.ts) advances one column every two
CPU clocks. The counter visits all sixteen positions, including six
empty ones. Pressing P starts the pulse train. When the OS takes over,
it writes `$37` to select row 3, column 7. A read at `$F10B` returns
`$B7` while the switch is down. Neither the host nor the board writes
the character into the OS buffer.

```device
action latchOutput "Update one IC32 output" (pins: 8) {
  previous = register IC32
  index = and(pins, u8(7))
  low = select(bit(index, 0), u8(2), u8(1))
  pair = select(bit(index, 1), shiftBits(low, left, 2), low)
  mask = select(bit(index, 2), shiftBits(pair, left, 4), pair)
  IC32 <- select(bit(pins, 3), or(previous, mask), and(previous, xor(mask, u8($FF))))
}

source autoscan "IC32 output 3" : flag {
  outputs = register IC32
  return bit(outputs, 3)
}

source screenSize "IC32 outputs 4 and 5 select the bitmap wrap" : 8 {
  outputs = register IC32
  return and(shiftBits(outputs, right, 4), u8(3))
}

source soundEnabled "IC32 output 0 is active low" : flag {
  outputs = register IC32
  return not(bit(outputs, 0))
}

action setColumn "Physical contacts in one keyboard column" (index: 8, rows: 8) {
  KEYS[and(index, u8(15))] <- rows
}

source column "Sense the selected column" (index: 8): 8 {
  rows = array KEYS[and(index, u8(15))]
  return rows
}
```

## The analogue converter

The OS enables analogue conversions even with no joystick. A conversion
pulls CB1 high until completion, then returns a centred input (`$8000`).
The [6522](../../components/devices/specifications/mos-6522.md) latches
the falling edge.

```device
source busy "CB1 level from the converter" : flag {
  remaining = register CONVERSION
  return not(zero(remaining))
}

action tick "One CPU clock of an analogue conversion" {
  remaining = register CONVERSION
  when not(zero(remaining)) {
    CONVERSION <- subtract(remaining, u16(1))
    when equal(remaining, u16(1)) {
      previous = register ADC
      ADC <- or(and(previous, u8($0F)), u8($60))
      RESULT <- u8($80)
    }
  }
}

source readPort "SHEILA and the undriven socket latch" (address: 8): 8 {
  status = register ADC
  high = register RESULT
  bus = register FLOATING
  adc = and(address, u8($E3))
  data = select(equal(adc, u8($C1)), high, select(equal(adc, u8($C2)), u8(0), u8($40)))
  analogue = select(equal(adc, u8($C0)), status, data)
  idle = select(lessThan(address, u8($20), unsigned), u8($FF), u8($FE))
  result = select(equal(and(address, u8($E0)), u8($C0)), analogue, idle)
  return select(zero(address), bus, result)
}

source writePort "ROM paging and analogue selection" (address: 8, byte: 8): flag {
  when equal(and(address, u8($F0)), u8($30)) {
    ROMSEL <- and(byte, u8(15))
  }
  when equal(and(address, u8($E3)), u8($C0)) {
    ADC <- or(and(byte, u8(15)), u8($80))
    CONVERSION <- select(bit(byte, 3), u16(20000), u16(8000))
  }
  return 1
}

interface BbcIo {
  size 256
  initialize reset
  reset reset
  validate valid
  input latchOutput
  input setColumn
  input videoByte
  input tick
  view socket
  view basicSelected
  view dfsSelected
  view autoscan
  view screenSize
  view soundEnabled
  view column
  view waitClocks
  view busy
  read * readPort
  write * writePort
}
```

## Interrupts from Drive 0

The [Intel 8271](../../components/devices/specifications/intel-8271.md)
has its own path to the processor. Unlike the VIAs and serial interface,
it asserts **NMI**. DFS installs a handler at $0D00. The board remembers
a new edge through the CPU poll and the CPU remembers the pending entry.
After entry the controller may still be asserting its line. Only a
transition from inactive to active can trigger another NMI.

Two seek completions interrupt the processor before the first catalogue
byte arrives. At the end of the read a third command result follows
the 512 data requests. So even this two-sector read involves **515**
entries into the NMI handler. On a data request, follow the handler
from the read at $0D0A to the store at $0D1B. The controller supplies the
byte. The handler chooses its address in RAM.

For a write DFS installs a different NMI routine at the same address.
The store at $0D1A feeds $FE84. The [write pipeline](../../components/devices/specifications/intel-8271.md#writing-ahead-of-the-head)
asks for data two positions ahead of the surface. The 130th store thus
marks the halfway point of a sector. The final result arrives one byte
time later than it would for a read.

The [drive](bbc-micro/drive.ts) models a single-density track as 3,125
FM byte positions. At 300 rpm one turn takes 400,000 CPU clocks. Each
of the ten slots is 310 positions wide. The ID mark is at position 22
in a slot, the first data byte at 47 and the second CRC byte at 304.
The remaining 25 positions finish the track. Sector zero moves three
slots later on each successive track. A seek therefore changes which
sector comes under the head even at the same angle.

For reproducible timing we follow the [reference drive][drive]. The
first 4 ms of a turn cover the index hole. Speed as a fraction of 300 rpm
approaches 1 with a 150 ms time constant, or decays towards zero with a
500 ms time constant when the motor stops. Intervals use the integer
clock positions at either end of each byte divided by the current speed.
A step converts the angular fraction back to a whole position on the new
track. These are comparison conventions for an SSD, which contains no
rotational measurements.

## From a keystroke to a MODE 7 dot

The [6845 and Video ULA](../../components/devices/specifications/bbc-video.md)
control the field timing, start address and cursor. The SAA5050 receives
the low seven bits of each character. A row begins in steady white on
black. A spacing control uses a cell to change colour, flash, height or
graphics for the rest of the line. In graphics mode a character can
describe six blocks in two columns. Hold graphics lets a colour change
occupy a cell without leaving a gap in a picture.

At the BASIC prompt enter `PRINT 6*7` and Return. The OS writes the two
digits at `$CFE6`. Row 8 starts at `$7C00 + 8 × 40 = $7D40`. Columns
8 and 9 contain `$34 $32`, the character codes for **42**. The next
prompt starts at `$7D68`. The blinking cursor is one cell to its right.
The cursor inverts dots at display time without changing that RAM.

The [renderer](bbc-micro/display.ts) takes a character generator as
96 glyphs in code order from `$20` to `$7F`, each ten rows of six
one-byte dots, left to right. It expands each dot in both directions
and rounds diagonal edges. The result is a detached 480 × 500 picture
with three-bit colour indices. It reconstructs a steady screen from
current memory. Changes partway through a field are outside this model.

## Two displays in one field

The 6845 counts 32 columns of eight scanlines for each of 31 character
rows. Starting at $6000 the screen occupies 7,936 bytes. The
[Video ULA](../../components/devices/specifications/bbc-video.md)
emits sixteen dots per byte at this clock rate. The same **512 × 248**
active dots can represent 256 narrow pixels across the space view or
128 wider pixels across the instruments.

How does the change happen? Vertical sync reaches CA1 on the system VIA.
The interrupt routine programs Timer 1 through $FE44 and $FE45 and
writes $08 to $FE20. A later timer interrupt writes $04 to the same
register and changes the palette at $FE21. Neither the split nor its
height is wired into the display. Follow the interrupt routines in
Disassembly. The first 192 lines contain the view and the last 56 the
instruments, with a transition while the beam crosses the dividing line.

Take the leftmost laser pixel at (32,191). It is four bytes across,
on raster 7 of character row 23. Its address is
`$6000 + 23 × 256 + 4 × 8 + 7 = $7727`. Bit 7 paints **two** dots at
horizontal positions 64 and 65. Inspect the byte after the store, then
again when the completed field appears. A display reconstructed from
the final palette and RAM would lose the timing of both changes.

The [renderer](bbc-micro/bitmap.ts) keeps the last completed field and
the part already scanned. A checkpoint also preserves the fetched byte
between the two halves of a 1 MHz character. The active picture omits
the border. MODE 7 uses the character generator described above.

## Hearing a BBC BASIC tone

Type `SOUND 1,-10,101,10`. The BASIC interpreter asks the OS to play a
note. The OS uses **the same eight wires** as the keyboard. It puts a
byte on system VIA port A and drives output 0 of IC32 low. The
[SN76489](../../components/devices/specifications/sn76489.md) samples
those pins after the write-enable delay. It has no address of its own
in SHEILA.

| Board clock | Byte | What the sound chip hears |
| ---: | --- | --- |
| 8,732,913 | `$D5` | Select the third tone generator, BASIC channel 1, and set attenuation to 5. |
| 8,733,535 | `$CA` | Set the low four period bits to `$A`. |
| 8,733,635 | `$0E` | Supply the upper six bits. The period is now `$0EA`, or 234. |
| 9,712,809 | `$DF` | Silence the channel. The divider continues to run. |

Two trips through the counter make one full wave. The frequency is
4,000,000 ÷ (16 × 234 × 2), about **534.19 Hz**. The first mute comes
979,896 processor clocks after the first volume write. The OS schedules
the end of the note on its own timer, so the interval depends on where
the command landed within a timer period.

The [audio adapter](bbc-micro/sound.ts) accepts optional `write(tick, byte)`
and `sample(value)` callbacks as the third constructor argument to
`BbcMicro`. Signed mono samples come from the four channel levels at
48 kHz. A disconnected listener can rejoin at the current clock phase.

## Saving ANSWER and loading it on a fresh machine

On a cold boot enter the following lines.

```text
*TAPE
10 PRINT 6*7
SAVE "ANSWER"
```

At `RECORD then RETURN`, arm the recorder with `bbc.tape.record()`
and press Return. The OS drives the motor through bit 7 at `$FE10`.
The [serial ULA and ACIA](../../components/devices/specifications/bbc-serial.md)
control when the next character can go out. A write at `$F5A5` puts
`$2A` at `$FE09` to begin the block. The OS provides the filename,
addresses, block number, length, flags, both CRCs and the program itself.
The [recorder](bbc-micro/cassette.ts) sees completed serial frames
and motor time. It cannot inspect the BASIC program in RAM.

Once the motor stops, `bbc.tape.exportUef()` returns an uncompressed
UEF 0.10 image. This [logical tape format](bbc-micro/uef.ts) preserves
the bytes from sync through the final CRC. The block length distinguishes
the data from the transmitter's repeated padding. Time outside the blocks
becomes carrier chunks (`$0110`). Implicit data chunks (`$0100`) use
the reference reader's standard 1,200-cell-per-second playback even
when the transmitter selected 300 baud. This models program interchange.
The exact analogue recording, nonstandard loaders, other data formats and
compressed images are outside this profile.

Power on a **new** board, enter `*TAPE`, then use
`bbc.tape.mount(image)` before typing `LOAD "ANSWER"`. The motor starts
and the carrier detector interrupts the CPU. The ROM reads characters
from `$FE09` at `$F5A9`, checks each CRC and places twelve program bytes at
`$1900`. Type `RUN` to see **42**. Change one bit in the last CRC and
the same ROM displays `Data?`, asks for a rewind and resumes searching.
Mounting the image again starts at its beginning. Use `bbc.tape.eject()`
to remove it before making a new recording.

## Running and restoring the board

Supply verified `os`, `basic` and `dfs` images to `new BbcMicro(roms)`.
Use its `step()` for an instruction or accepted interrupt. The returned
`clocks` include `waits`, and `transfers` lists peripheral accesses at
their actual completion ticks. Use `runUntil(tick)` for absolute deadlines.
The board finishes the instruction and any recognised interrupt before
returning. Use `setKey("P", true)` and `setKey("P", false)` to close
and open a switch. Pass `bbc.machine` and the glyphs to `renderMode7`.
Use `bbc.drive.mount(bytes)` to insert a protected SSD. Call
`bbc.drive.makeWritable()` to enable writes to a private copy.
Between commands `bbc.drive.exportSsd()` returns detached bytes and
`bbc.drive.eject()` removes the disc.

At a completed step, `new BbcMicro(roms, bbc.snapshot())` restores the
clock, CPU (including a recognised IRQ or NMI), RAM, physical keys, VIA pins,
timer phases, converter, video counters, sound divider and noise state,
8271, Drive 0, ACIA handshakes and the cassette. A recording includes completed frames
and the in-flight transmit clock. Playback includes the image and the
position within the current cell. Supply the same ROMs and reconnect any
audio callbacks when restoring.
The [comparison procedure](../../../docs/machines/bbc-micro.md#native-board-check)
tests both the first IRQ and a key held across a restore.

[drive]: https://github.com/mattgodbolt/jsbeeb/blob/3e4fb79f160f8edbf4b89030672b7ef10143d4a7/src/disc-drive.js
[service]: https://acorn.huininga.nl/pub/docs/manuals/Acorn/BBC%20B/BBC%20Microcomputer%20Service%20Manual.pdf
