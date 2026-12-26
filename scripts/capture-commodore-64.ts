/** Record two independent cold boots. No Dromaios components are used by VICE. */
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
  writeFileSync(join(cwd, name + ".mon"), script.join("\n") + "\n");
  execFileSync(join(vice, "src/x64sc"), [
    "-default", "-directory", join(vice, "data"), "-model", "c64", "-seed", "1",
    "-drive8type", "0", "+trapdevice8", "-warp", "+sound", "-console", "-silent",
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
