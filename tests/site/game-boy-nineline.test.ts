import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compileCpuChapter } from "../../src/components/cpus/semantics/literate/compile.js";
import { renderGameBoyScreen } from "../../src/machines/sm83/display.js";
import type { GameBoyButton } from "../../src/machines/sm83/runtime.js";
import { gameBoyBatteries, readGameBoySave } from "../../site/interactive/game-boy-cartridge.js";
import { createGameBoyDebugger } from "../../site/interactive/game-boy-debugger.js";
import { createGameBoySession } from "../../site/interactive/game-boy-session.js";
import { z80Catalogue } from "../../site/z80-instruction-catalogue.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { sha256, verifyCartridge } from "../machines/sm83/cartridge.js";

const mbc1 = process.env.GAME_BOY_NINELINE;
const mbc2 = process.env.GAME_BOY_NINELINE_MBC2;
const mbc5 = process.env.GAME_BOY_NINELINE_MBC5;

test("MBC1 Nineline switches to hints, saves three stars and continues on the second board", { skip: !mbc1 }, () =>
  playNineline(mbc1!, "ada0f4801fc13e492dc2a059a3767cd73754f4cbc11b0e2b1e3f80e98e3fcd6f"));

test("MBC2 Nineline saves three stars in four-bit cells and recovers the second board", { skip: !mbc2 }, () =>
  playNineline(mbc2!, "7c377cea6911486cbfbc97effa9b451c9faf7fd6f4fa4194241707366deed802"));

test("MBC5 Nineline repeats the same switches, breakpoint and cold boot", { skip: !mbc5 }, () =>
  playNineline(mbc5!, "7e62256321b827a3bc73919edae5aaac2522688ba2af4ec13137930c8d70b7af"));

async function playNineline(game: string, digest: string) {
  const bytes = readFileSync(game);
  const image = await verifyCartridge(bytes);
  assert.equal(image.sha256, digest);
  const fourBit = image.controller === "MBC2";
  const catalogue = z80Catalogue(compileCpuChapter(readFileSync("src/components/cpus/specifications/sm83.md", "utf8")));
  const guide = { digest: "", prepare: [], move: { button: "Left", start: 0, end: 1 }, stops: [] } as const;
  const fresh = () => createGameBoySession(image, guide);
  let session = fresh();
  const debug = createGameBoyDebugger(() => session, catalogue);

  function advance(count: number, button?: GameBoyButton) {
    const end = session.frame + count;
    if (button) session.hold("test", button);
    debug.run();
    while (session.frame < end && !debug.beforeStep()) {
      if (session.machine.clock.ticks > 62_000_000) assert.fail("Missed VBlank");
      debug.step();
    }
    session.release();
  }
  function adventure() {
    advance(60 - session.frame);
    for (const wait of [30, 30, 60]) { // Title, Adventure, Continue
      advance(5, "A");
      advance(wait);
    }
  }

  adventure();
  assert.equal(session.machine.work.read(0x277), 0);
  // Read the published hint table directly from the file. Only joypad input
  // reaches the game. Each byte describes four moves, low pair first.
  const directions = ["Up", "Down", "Left", "Right"] as const;
  for (let i = 0; i < 63; i++) {
    const packed = bytes[0xc000 + (i >>> 2)]!;
    advance(4, directions[(packed >>> (2 * (i % 4))) & 3]!);
    advance(5);
    assert.equal(session.machine.work.read(0x274), i + 2);
  }
  advance(25);
  assert.equal(session.machine.work.read(0x279), 1);
  const raw = session.machine.cartridge.batteryBytes();
  const expected = new Uint8Array(fourBit ? 512 : 8192);
  if (fourBit) expected.set([1, 5, 3, 0], 24);
  else expected.set([0x51, 3], 12);
  assert.deepEqual(raw, expected);
  const solved = session.snapshot();
  advance(5, "A");
  advance(60);
  assert.equal(session.machine.work.read(0x277), 1);
  const second = renderGameBoyScreen(session.machine);
  assert.equal(sha256(second), "4417bd21da23f3de56f13e624ed6701154634d7e3bed6b42d827f15f15b44753");
  const [back, hints] = debug.switches;
  assert.deepEqual([hints!.pc, hints!.before.upper, hints!.after.upper, back!.pc, back!.after.upper],
    fourBit ? [0x2627, 2, 3, 0x26c8, 2] : [0x25c1, 2, 3, 0x2662, 2]);
  assert.deepEqual(hints!.writes, [{ address: fourBit ? 0x2100 : 0x2000, value: 3 }]);

  debug.setBreakpoints([{ address: hints!.pc, space: hints!.bank, enabled: true }]);
  session = createGameBoySession(image, guide, solved);
  debug.reset();
  advance(5, "A");
  assert.equal(debug.stop?.kind, "breakpoint");
  assert.equal(session.machine.clock.ticks, 55_601_248);
  assert.equal(session.machine.memory.read(0x4010), bytes[0x8010]);
  debug.run(); debug.step();
  assert.deepEqual(debug.switches, [hints]);
  assert.equal(session.machine.memory.read(0x4010), bytes[0xc010]);
  assert.notEqual(bytes[0x8010], bytes[0xc010]);

  // A new browser accepts just the exported bytes. Power up a third time
  // from that browser's saved RAM, with no machine state from the first run.
  const storage = memoryStorage(), imported = fresh().machine.cartridge;
  imported.loadBattery(await readGameBoySave({ size: raw.length, arrayBuffer: async () => raw.slice().buffer }, image));
  gameBoyBatteries(() => storage)(imported, "import")!.useSave();
  session = fresh();
  gameBoyBatteries(() => storage)(session.machine.cartridge);
  debug.setBreakpoints([]);
  debug.reset();
  if (fourBit) {
    debug.setReads([0xa01a]);
    advance(15);
    assert.match(debug.stop!.detail!, /00:0208 .*read \$A01A = \$F3/);
    debug.setReads([]);
  }
  adventure();
  assert.equal(session.machine.work.read(0x291), 3);
  assert.equal(session.machine.work.read(0x277), 1);
  assert.deepEqual(renderGameBoyScreen(session.machine), second);
  assert.deepEqual(session.machine.cartridge.batteryBytes(), raw);
}
