import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { xtFixedDisk } from "./xt-fixed-disk.ts";
import { dosFile } from "./xt-floppy.ts";

const [, , dos, directory, output, ...extra] = process.argv;
if (!dos || !directory || !output || extra.length)
  throw new Error("Usage: node scripts/make-xt-ultima-iv.ts XT-C.IMG EXTRACTED_GAME ULTIMA-IV.IMG");

const disk = xtFixedDisk(readFileSync(dos));

// The PC Games archive uses uppercase 8.3 names for its game files. Leave the installer and manuals outside DOS.
const digest = createHash("sha256");
const files = readdirSync(directory).filter(name => /^[A-Z0-9_]{1,8}\.[A-Z0-9]{1,3}$/.test(name)).sort().map(name => {
  const contents = readFileSync(join(directory, name));
  digest.update(name + ":" + contents.length + ":").update(contents);
  return dosFile(name, contents);
});
if (digest.digest("hex") !== "97ac76c0675d0750a76aa5b9e75d0e4af52df73257cf8a4dc9118774ea09e89b")
  throw new Error("Expected the original Ultima IV PC Games files, including the supplied saves.");

const auto = dosFile("AUTOEXEC.BAT", Buffer.from("@ECHO OFF\r\nCD \\ULTIMA4\r\nULTIMA\r\n"));
const startup = disk.file(auto);
const children = files.map(disk.file);
const folder = disk.folder("ULTIMA4", children.length, 0x21); // 1980-01-01, like the files.
folder.children.set(Buffer.concat(children));
writeFileSync(output, disk.finish(startup, folder.entry), { flag: "wx" });
