import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { bootableXtDisk, dosFile } from "./xt-floppy.ts";

/** POINT.COM asks DOS's resident mouse driver for every position and lets it draw the pointer. */
function pointProgram(): Buffer {
  const start = [
    0xb8, 0x10, 0, 0xcd, 0x10,               // INT 10h: 640 × 350 EGA
    0xba, 0xa0, 1, 0xb4, 9, 0xcd, 0x21,      // DOS: print instructions at 01A0
    0x31, 0xc0, 0xcd, 0x33,                  // INT 33h: reset the driver
    0xb9, 8, 0, 0xba, 8, 0,                  // 8 horizontal and vertical counts per 8 pixels
    0xb8, 15, 0, 0xcd, 0x33,                 // Set motion ratios
    0xb9, 0x40, 1, 0xba, 0xaf, 0,            // CX=320, DX=175
    0xb8, 4, 0, 0xcd, 0x33,                  // Set position
    0xb8, 1, 0, 0xcd, 0x33,                  // Show pointer
  ];
  const poll = [
    0xb8, 3, 0, 0xcd, 0x33,                  // Read buttons, X and Y
    0x89, 0x1e, 0, 2, 0x89, 0x0e, 2, 2,     // [0200]=BX, [0202]=CX
    0x89, 0x16, 4, 2,                        // [0204]=DX
    0x08, 0xdb,                              // OR BL,BL
  ];
  const paint = [
    0x53, 0x51, 0x52,                        // Save the driver's answer
    0xb8, 2, 0, 0xcd, 0x33,                  // Hide pointer before touching its background
    0x5a, 0x59, 0x5b,                        // Restore DX,CX,BX
    0xb8, 0, 0x0c, 0xf6, 0xc3, 1,            // Black for right button
    0x74, 2, 0xb0, 15,                       // White for left button
    0x30, 0xff, 0xcd, 0x10,                  // BIOS: write the dot on page zero
    0xb8, 1, 0, 0xcd, 0x33,                  // Show pointer over the new background
  ];
  const program = Buffer.alloc(0xa0);
  program.set([
    ...start, ...poll, 0x74, paint.length, ...paint,
    0xb4, 1, 0xcd, 0x16,                     // BIOS: is there a key?
    0x74, 256 - (poll.length + 2 + paint.length + 6), // JZ poll
    0x31, 0xc0, 0xcd, 0x16,                  // Consume the key
    0xb8, 2, 0, 0xcd, 0x33,                  // Hide pointer
    0xb8, 3, 0, 0xcd, 0x10,                  // Return to text mode
    0xb8, 0, 0x4c, 0xcd, 0x21,               // Return to DOS
  ]);
  return Buffer.concat([program, Buffer.from("POINT    Left: draw    Right: erase    Any key: return to DOS$")]);
}

export function checkCuteMouse(driver: Buffer): void {
  if (createHash("sha256").update(driver).digest("hex") !== "4899a873e73a072d8faa79f10f29175d25017d79969d9f51739fe1a3a6f63772") {
    throw new Error("Expected CTMOUSE.EXE from CuteMouse 1.9 (ctmous19.zip).");
  }
}

export function makeXtMouseDisk(dos: Buffer, driver: Buffer): Buffer {
  checkCuteMouse(driver);
  const batch = Buffer.from("@ECHO OFF\r\nCTMOUSE /S1 /R1\r\nIF NOT ERRORLEVEL 1 POINT\r\n");
  return bootableXtDisk(dos, [dosFile("AUTOEXEC.BAT", batch), dosFile("CTMOUSE.EXE", driver), dosFile("POINT.COM", pointProgram())]);
}

if (import.meta.main) {
  const [dos, driver, output, ...extra] = process.argv.slice(2);
  if (!dos || !driver || !output || extra.length) {
    throw new Error("Usage: node scripts/make-xt-mouse.ts DOS-DISK1.IMG CTMOUSE.EXE OUTPUT.IMG");
  }
  writeFileSync(output, makeXtMouseDisk(readFileSync(dos), readFileSync(driver)), { flag: "wx" });
}
