import { readFileSync, writeFileSync } from "node:fs";
import { bootableXtDisk, dosFile } from "./xt-floppy.ts";

/** Each COM program lets the IBM ROM set up the card, then draws through the CPU aperture. */
function testDisk(dos: Buffer, name: string, mode: number, palette: number[], draw: number[]): Buffer {
  const program = Buffer.from([
    0xb4, 0x12, 0xb3, 0x10, 0xcd, 0x10,       // AH=12h, BL=10h: query EGA configuration
    0x83, 0xfb, 0x03, 0x74, 0x05,             // CMP BX,0003h (colour, 256 KiB); JE start
    0xb8, 0x01, 0x4c, 0xcd, 0x21,             // Return errorlevel 1 to DOS
    0xb8, mode, 0x00, 0xcd, 0x10,             // start: INT 10h, set graphics mode
    0x0e, 0x07,                               // PUSH CS; POP ES (the COM segment)
    0xe8, 17, 0,                              // CALL past table; return address points to palette
    ...palette, 0x00,                         // Sixteen palette entries and a black border
    0x5a, 0xb8, 0x02, 0x10, 0xcd, 0x10,       // POP DX; INT 10h, load palette from ES:DX
    0xb8, 0x00, 0x05, 0xcd, 0x10,             // INT 10h, select page zero
    0xb8, 0x00, 0xa0, 0x8e, 0xc0,             // MOV AX,A000h; MOV ES,AX
    0x31, 0xff, 0xfc,                         // XOR DI,DI; CLD
    0xba, 0xce, 0x03, 0xb8, 0x05, 0x02, 0xef, // OUT 3CEh,AX: graphics register 5 = write mode 2
    ...draw,
    0x31, 0xc0, 0xcd, 0x16,                   // INT 16h, wait for one key
    0xb8, 3, 0, 0xcd, 0x10,                   // Restore BIOS text mode
    0xb8, 0, 0x4c, 0xcd, 0x21,                // Return to DOS
  ]);
  const batch = Buffer.from(`@ECHO OFF\r\n${name}\r\nIF ERRORLEVEL 1 ECHO Requires a 256 KiB colour EGA.\r\n`);
  return bootableXtDisk(dos, [dosFile("AUTOEXEC.BAT", batch), dosFile(name + ".COM", program)]);
}

export function makeXtEgaBarsDisk(dos: Buffer): Buffer {
  return testDisk(dos, "BARS", 0x0d, [
    0x17, 0x16, 0x15, 0x14, 0x13, 0x12, 0x11, 0x10,
    0x07, 0x06, 0x05, 0x04, 0x03, 0x02, 0x01, 0x00,
  ], [
    0x31, 0xc0,                               // XOR AX,AX: first logical colour is zero
    0xb9, 0xe0, 0x01,                         // band: MOV CX,480 (12 rows of 40 bytes)
    0xa8, 0x01, 0x74, 0x03,                   // TEST AL,1; JZ fill
    0xb9, 0x08, 0x02,                         // Odd bands occupy 520 bytes (13 rows)
    0xf3, 0xaa,                               // fill: REP STOSB, low four bits fan out to the planes
    0xfe, 0xc0, 0x3c, 16, 0x72, 0xee,         // INC AL; CMP AL,16; JB band
  ]);
}

/** GRID.COM draws 16 × 14 swatches, then changes just the last dot of the last byte. */
export function makeXtEgaGridDisk(dos: Buffer): Buffer {
  return testDisk(dos, "GRID", 0x10, [
    0x00, 0x2c, 0x34, 0x26, 0x3e, 0x32, 0x1a, 0x13,
    0x1b, 0x0b, 0x39, 0x0d, 0x28, 0x2d, 0x35, 0x3f,
  ], [
    0xbb, 14, 0,                              // BH = starting colour, BL = rows of swatches
    0x83, 0xc7, 80,                           // row: skip one black scan line
    0xbd, 24, 0,                              // MOV BP,24
    0x8a, 0xc7, 0xbe, 16, 0,                  // line: MOV AL,BH; MOV SI,16
    0xb9, 5, 0, 0xf3, 0xaa,                   // swatch: MOV CX,5; REP STOSB (40 dots)
    0xfe, 0xc0, 0x4e, 0x75, 0xf6,             // INC AL; DEC SI; JNZ swatch
    0x4d, 0x75, 0xee,                         // DEC BP; JNZ line
    0xfe, 0xc7, 0xfe, 0xcb, 0x75, 0xe2,       // INC BH; DEC BL; JNZ row

    // Clear just the leftmost dot of each swatch. Each read loads the four latches.
    0xb8, 8, 0x80, 0xef,                      // Bit mask = 80h
    0x31, 0xff, 0xb9, 0xe0, 0x15, 0x30, 0xc0, // XOR DI,DI; MOV CX,5600; XOR AL,AL
    0x26, 0x8a, 0x1d, 0xaa,                   // rule: MOV BL,ES:[DI]; STOSB
    0x83, 0xc7, 4, 0xe2, 0xf7,                // ADD DI,4; LOOP rule

    0x4f, 0xb8, 8, 1, 0xef,                   // DEC DI to 6D5Fh; bit mask = 01h
    0x26, 0x8a, 0x1d, 0xb0, 15, 0xaa,         // MOV BL,ES:[DI]; MOV AL,15; STOSB
  ]);
}

if (import.meta.main) {
  const [dos, output, option, ...extra] = process.argv.slice(2);
  if (!dos || !output || (option !== undefined && option !== "--grid") || extra.length) {
    throw new Error("Usage: node scripts/make-xt-ega-bars.ts DOS-DISK1.IMG OUTPUT.IMG [--grid]");
  }
  const build = option === "--grid" ? makeXtEgaGridDisk : makeXtEgaBarsDisk;
  writeFileSync(output, build(readFileSync(dos)), { flag: "wx" });
}
