import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { bootableXtDisk, dosFile } from "./xt-floppy.ts";

const [, , dos, executable, output] = process.argv;
if (!dos || !executable || !output) throw new Error("Usage: node scripts/make-xt-elite.ts DISK01.IMG ELITE.EXE ELITE.IMG");

const elite = readFileSync(executable);
if (createHash("sha256").update(elite).digest("hex") !== "5c02bf1e7ef5351e9bb05281504693d4692c0d5328407a3b265e06398cb6b3c9")
  throw new Error("Expected the original PC ELITE.EXE from Ian Bell's archive.");

writeFileSync(output, bootableXtDisk(readFileSync(dos), [
  dosFile("AUTOEXEC.BAT", Buffer.from("@ECHO OFF\r\nELITE\r\n")),
  dosFile("ELITE.EXE", elite),
]), { flag: "wx" });
