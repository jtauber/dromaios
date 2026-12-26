/** Record independent PAL boots, SID probes and a 1541 exchange. No Dromaios components are used by VICE. */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [root, output] = process.argv.slice(2);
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

function monitor(name: string, script: string[], sound: string[], drive = false) {
  writeFileSync(join(cwd, name + ".mon"), script.join("\n") + "\n");
  execFileSync(join(vice, "src/x64sc"), [
    "-default", "-directory", join(vice, "data"), "-model", "c64", "-seed", "1",
    "-drive8type", drive ? "1541" : "0",
    ...(drive ? ["-drive8truedrive", "-drive8idle", "0", "-drive8wobbleamplitude", "0"] : []),
    "+trapdevice8", "-warp", ...sound, "-console", "-silent",
    "-limitcycles", "4000000", "-initbreak", "reset", "-moncommands", name + ".mon",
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
