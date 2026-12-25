import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { renderGameBoyScreen } from "../../src/machines/sm83/display.js";
import type { LinkShift } from "../../src/machines/sm83/link.js";
import { createGameBoySession, gameBoyCheckpoints, type GameBoyWalkthrough } from "../../site/interactive/game-boy-session.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { sha256, verifyCartridge } from "../machines/sm83/cartridge.js";

const tetris = process.env.GAME_BOY_TETRIS;
test("linked Tetris replays both players from four bits into the same byte", { skip: !tetris }, async () => {
  const image = await verifyCartridge(readFileSync(tetris!));
  const guide: GameBoyWalkthrough = {
    digest: "0d6535aef23969c7e5af2b077acaddb4a445b3d0df7bf34c8acef07b51b015c3",
    prepare: [], move: { button: "Left", start: 600, end: 602 }, stops: [],
    link: {
      pause: 640, end: 750,
      inputs: [
        { frame: 520, first: "Right", second: null },
        { frame: 523, first: null, second: null },
        ...[540, 570, 600].flatMap(frame => [
          { frame, first: "Start" as const, second: null },
          { frame: frame + 3, first: null, second: null },
        ]),
        { frame: 740, first: "Left", second: "Right" },
        { frame: 743, first: null, second: null },
      ],
    },
  };
  let session = createGameBoySession(image, guide, undefined, image);
  const consoles = () => [session.machine, session.peer!];
  const positions = () => consoles().map(m => [17, 21, 25, 29].map(i => m.objects.read(i) - 8));
  function runTo(frame: number, shifts: LinkShift[]) {
    while (session.frame < frame && session.machine.clock.ticks < 55_000_000) {
      const previous = session.lastShift;
      session.step();
      if (session.lastShift && previous !== session.lastShift) shifts.push(session.lastShift);
    }
    assert.equal(session.frame, frame);
  }

  session.schedule("prepare");
  const start: LinkShift[] = [];
  runTo(640, start);
  assert.equal(start.length, 2188);
  assert.equal(start[7]!.clock, 38_782_516);
  assert.equal(start.slice(0, 8).reduce((byte, bit) => byte * 2 + bit.first, 0), 0x29);
  assert.equal(start.slice(0, 8).reduce((byte, bit) => byte * 2 + bit.second, 0), 0x55);
  assert.deepEqual(consoles().map(m => [m.clock.ticks, m.chip.frame(), m.chip.serialBits(), m.memory.read(0xff01)]), [
    [46_293_412, 640, 4, 0x80], [46_293_412, 639, 4, 0x01],
  ]);
  const storage = memoryStorage();
  await gameBoyCheckpoints(() => storage).save("Half a byte", session.snapshot());

  function play() {
    const shifts: LinkShift[] = [];
    session.schedule("move");
    runTo(740, shifts);
    assert.deepEqual(positions(), [[40, 48, 56, 56], [40, 48, 56, 56]]);
    runTo(750, shifts);
    assert.deepEqual(positions(), [[32, 40, 48, 48], [48, 56, 64, 64]]);
    assert.equal(shifts.length, 1252);
    assert.equal(shifts[3]!.clock, 46_295_348);
    assert.deepEqual(consoles().map(m => m.clock.ticks), [54_018_052, 54_018_052]);
    assert.deepEqual(consoles().map(m => sha256(renderGameBoyScreen(m))), [
      "8e160d23e1c0ad9bfaf4b5c9f9aef86bdd784d282da7892845c29e41a78464c4",
      "13d32e86b4430ad65f3cc8fd7140c4ee1f3eed09fbc47705aa640e66fc6a1533",
    ]);
    return { shifts, state: session.snapshot() };
  }
  const result = play();
  session = createGameBoySession(image, guide, await gameBoyCheckpoints(() => storage).restore("Half a byte"));
  assert.deepEqual(play(), result);
});
