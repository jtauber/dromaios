/** Record independent PAL boots, SID probes and a 1541 exchange. No Dromaios components are used by VICE. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [root, output, disk, blank] = process.argv.slice(2);
if (!root || !output) throw new Error("Supply the VICE source directory and a new capture directory.");
const vice = resolve(root), cwd = resolve(output);
mkdirSync(cwd);

function capture(name: string, commands: string[], screen: string, raster: string) {
  const script = [
    "sidefx off", ...commands, "delete",
    "bank ram", 'bsave "' + screen + '-ram.bin" 0 0000 ffff', "bank cpu",
    'bsave "' + screen + '-colour.bin" 0 d800 dbe7',
    'bsave "' + screen + '-vic.bin" 0 d000 d03f',
    'bsave "' + screen + '-cia1.bin" 0 dc00 dc0f',
    'bsave "' + screen + '-cia2.bin" 0 dd00 dd0f',
    "break exec $e5cd if RL == $" + raster, "x", 'screenshot "' + screen + '.bmp"', "quit",
  ];
  monitor(name, script, ["+sound"]);
}

function monitor(name: string, script: string[], sound: string[], drive: boolean | string | { copy: string } = false) {
  writeFileSync(join(cwd, name + ".mon"), script.join("\n") + "\n");
  execFileSync(join(vice, "src/x64sc"), [
    "-default", "-directory", join(vice, "data"), "-model", "c64", "-seed", "1",
    "-drive8type", drive ? "1541" : "0",
    ...(drive ? ["-drive8truedrive", "-drive8idle", "0", "-drive8wobbleamplitude", "0"] : []),
    ...(typeof drive === "string" ? ["-attach8ro", "-8", resolve(drive)] : []),
    ...(typeof drive === "object" ? ["-attach8rw", "-8", drive.copy] : []),
    "+trapdevice8", "-warp", ...sound, "-console", "-silent",
    "-limitcycles", drive ? "12000000" : "4000000", "-initbreak", "reset", "-moncommands", name + ".mon",
    "-monlog", "-monlogname", name + ".monlog",
  ], { cwd, stdio: ["ignore", "ignore", "inherit"] });
}

const trace = "trace exec $0000 $ffff", prompt = "until $e5cd";
capture("cold", ["bank ram", 'bsave "cold-ram.bin" 0 0000 ffff', "bank cpu", trace, prompt], "prompt", "110");

// VICE keymatrix coordinates from gtk3_sym.vkm for PRINT 6*7 and Return.
const scan = "until $ea31";
const keys = ["5 1", "2 1", "4 1", "4 7", "2 6", "7 4", "2 3", "6 1", "3 0"];
capture("calc", [
  prompt, trace, ...keys.flatMap(key => ["km " + key + " on", scan, scan, "km clear", scan, scan]),
  "km 0 1 on", "watch store $0519", "x", "km clear", "delete", trace, prompt,
], "answer", "12c");

// Equal-length setup sequences keep the reads on the same board clocks.
// OSC3 and ENV3 are upstream of volume, so the first store can instead
// set the pulse comparator or the pitch of the modulating second voice.
for (const [wave, control, first] of [
  ["saw", "21", "0f 8d 18"], ["triangle", "11", "0f 8d 18"], ["noise", "81", "0f 8d 18"],
  ["pulse", "41", "08 8d 11"], ["sync", "23", "39 8d 08"], ["ring", "15", "39 8d 08"],
]) {
  const name = "sid-" + wave;
  monitor(name, [
    "sidefx off", prompt,
    '> c000 78 a9 ' + first + ' d4 a9 00 8d 0e d4 8d 13 d4 a9 20 8d 0f d4 a9 f0 8d 14 d4 a9 ' + control + ' 8d 12 d4',
    "> c01d ad 1b d4 8d 00 c1 ad 1c d4 8d 01 c1 4c 1d c0",
    'bsave "' + name + '.bin" 0 c000 c02b',
    "trace exec $c000 $c02b", "break exec $c01d if RL == $36", "g $c000", "quit",
  ], ["-sound", "-sounddev", "dummy", "-soundrate", "48000", "-sidengine", "1", "-sidmodel", "0"]);
}

// Boot both processors. Compare their traces on their own clocks, then use
// TALK 8, TKSA 15, ACPTR until EOI and UNTALK to read the power-on message.
monitor("drive", [
  "sidefx off", trace, "trace exec 8:$0000 8:$ffff", prompt, "delete",
  "bank ram", 'bsave "attached-ram.bin" 0 0000 ffff', "bank cpu",
  'bsave "attached-cia2.bin" 0 dd00 dd0f',
  "device 8:", "r", 'bsave "drive-ready.bin" 0 0000 07ff',
  'bsave "serial.bin" 0 1800 180f', 'bsave "controller.bin" 0 1c00 1c0f', "device c:",
  "> c000 78 a9 00 85 90 a9 08 20 b4 ff a9 6f 20 96 ff a2 00",
  "> c011 20 a5 ff 9d 00 c1 e8 a5 90 f0 f5 20 ab ff 4c 1f c0",
  'bsave "status.bin" 0 c000 c021', "break exec $c01f", "g $c000",
  'bsave "greeting.bin" 0 c100 c11a', "quit",
], ["+sound"], true);

// Two independent cold boots. Press the physical switches, including left
// Shift for quotes and dollar. LOAD goes through the KERNAL and both CPUs.
if (disk) {
  const digest = createHash("sha256").update(readFileSync(disk)).digest("hex");
  writeFileSync(join(cwd, "disk.sha256"), digest);
  const matrix: Record<string, string> = {
    L: "5 2", O: "4 6", A: "1 2", D: "2 2", '"': "7 3", "$": "1 3", ",": "5 7", "8": "3 3",
    "1": "7 0", "0": "4 3", " ": "7 4", P: "5 1", "6": "2 3", "*": "6 1", "7": "3 0", V: "3 7",
    N: "4 7", S: "1 5", W: "1 1", E: "1 6", R: "2 1", I: "4 1", T: "2 6", U: "3 6",
  };
  function type(text: string) {
    return Array.from(text).flatMap(key => [
      ...(key === '"' || key === "$" ? ["km 1 7 on"] : []),
      "km " + matrix[key] + " on", scan, scan, "km clear", scan, scan,
    ]);
  }
  if (blank) {
    // Only the newly created scratch image is ever mounted read/write.
    const copy = join(cwd, "vice-save.d64"), protectedDisk = join(cwd, "blank.d64");
    const bytes = readFileSync(blank);
    writeFileSync(copy, bytes, { flag: "wx" });
    writeFileSync(protectedDisk, bytes, { flag: "wx" });
    for (const name of ["save", "protected"]) {
      monitor(name, [
        "sidefx off", prompt, ...type("10 PRINT 6*7"), "km 0 1 on", scan, scan, "km clear", prompt,
        ...type('SAVE"ANSWER",8'), "km 0 1 on", "until $ffd8", "km clear",
        "trace store 8:$1c0c", "trace store 8:$1c01", prompt, "delete",
        "device 8:", 'bsave "' + name + '-status.bin" 0 02d5 02ee', "quit",
      ], ["+sound"], name === "save" ? { copy } : protectedDisk);
    }
    if (!bytes.equals(readFileSync(protectedDisk))) throw new Error("VICE changed the protected image.");
    if (!readFileSync(copy).equals(readFileSync(disk))) throw new Error("VICE saved a different ANSWER disk.");
  }
  for (const [name, program, command, last] of [
    ["directory", "$", "LIST", "085e"], ["program", "ANSWER", "RUN", "080c"],
  ] as const) {
    monitor(name, [
      "sidefx off", prompt, ...type('LOAD"' + program + '",8'), "km 0 1 on", "until $ffd5", "km clear",
      "trace store 8:$1c00", "watch store $0806", "x", "chis 5", "delete",
      'bsave "' + name + '-six.bin" 0 0801 0806', prompt,
      'bsave "' + name + '-prg.bin" 0 0801 ' + last, "m 002b 002e",
      ...type(command), "km 0 1 on", scan, scan, "km clear", prompt,
      'bsave "' + name + '-screen.bin" 0 0400 07e7',
      "break exec $e5cd if RL == $12c", "x", 'bsave "' + name + '-visible.bin" 0 0400 07e7', "quit",
    ], ["+sound"], disk);
  }
}
