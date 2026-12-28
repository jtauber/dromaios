import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inspectFat12, readFat12File } from "../site/interactive/fat12.ts";
import { checkCuteMouse } from "./make-xt-mouse.ts";
import { xtFixedDisk } from "./xt-fixed-disk.ts";
import { dosFile, type DiskFile } from "./xt-floppy.ts";

const sourceDisks = [
  "7dcfc9c2933fa808306b34ab6ec6c0de46ec1e485994a767a3ab1b706cc4b692",
  "f5a0f17c126e5742cd93d9173e52b092ba07eb6347cb4eb1f99f0223b4c755a3",
  "8da41ec7546921d5ef48c617ab454919f4ed0c74ebefd91278ffe7e95f2bc812",
  "4f61d16e4f19fec9d2fc47329c16c389feb3c07c63d2af2c234d11c441ecf7a6",
  "0e45deea26b4c98fccee58220ed955c6e33edb89531c094ac9936eb60debf072",
];
const digest = (disk: Buffer) => createHash("sha256").update(disk).digest("hex");
const lines = (...text: string[]) => Buffer.from(text.join("\r\n") + "\r\n", "ascii");

/** SETUP.INF ends with [harddisk]. Map all five source numbers to the same directory. */
function installationFiles(directory: string): DiskFile[] {
  return sourceDisks.flatMap((hash, i) => {
    const name = `windows20_disk${i + 1}.img`;
    const image = readFileSync(join(directory, name));
    if (digest(image) !== hash) throw new Error(`Expected the audited Windows 2.0 disk ${name}.`);
    const volume = inspectFat12(image, 720);
    return volume.entries.filter(entry => entry.kind === "file").map(entry => {
      const original = Buffer.from(readFat12File(image, volume, entry));
      const contents = entry.name === "SETUP.INF" ? Buffer.concat([original,
        lines("", ...sourceDisks.map((_, n) => `  (${n + 1} = "C:\\INSTALL\\")`))]) : original;
      return { entry: image.subarray(entry.offset, entry.offset + 32), contents };
    });
  });
}

const startup = lines("@ECHO OFF", "IF EXIST C:\\WINDOWS\\WIN.COM GOTO START",
  "CD \\INSTALL", "SETUP", "GOTO END", ":START", "CTMOUSE /S1 /R1", "CD \\WINDOWS", "WIN", ":END");

/** Stage sources on a copy of the exact blank DOS disk. Only Microsoft's Setup installs Windows. */
export function prepareWindowsDisk(dos: Buffer, driver: Buffer, directory: string): Buffer {
  const disk = xtFixedDisk(dos);
  checkCuteMouse(driver);
  const files = installationFiles(directory);
  const install = disk.folder("INSTALL", files.length);
  install.children.set(Buffer.concat(files.map(disk.file)));
  return disk.finish(install.entry, disk.file(dosFile("CTMOUSE.EXE", driver)), disk.file(dosFile("AUTOEXEC.BAT", startup)));
}

if (import.meta.main) {
  const [dos, driver, directory, output, ...extra] = process.argv.slice(2);
  if (!dos || !driver || !directory || !output || extra.length) {
    throw new Error("Usage: node scripts/make-xt-windows.ts XT-C.IMG CTMOUSE.EXE WINDOWS-DISKS OUTPUT.IMG");
  }
  writeFileSync(output, prepareWindowsDisk(readFileSync(dos), readFileSync(driver), directory), { flag: "wx" });
}
