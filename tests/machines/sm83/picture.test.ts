import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createSm83GameBoy } from "../../../src/machines/generated/sm83/game-boy.js";
import { createGameBoyColor, type GameBoyColor } from "../../../src/machines/sm83/color.js";
import { renderGameBoyColorScreen, renderGameBoyScreen } from "../../../src/machines/sm83/display.js";
import { setGameBoyButtons, stepGameBoy } from "../../../src/machines/sm83/runtime.js";
import type { GameBoy, SpriteTransfer } from "../../../src/machines/sm83/runtime.js";
import { sha256, verifyCartridge } from "./cartridge.js";

// Count VBlank edges. The cartridge can leave the LCD off for many frame periods.
function nextFrame(machine: GameBoy | GameBoyColor, step: () => void = () => stepGameBoy(machine)) {
  const { chip, clock } = machine;
  const frame = chip.frame(), limit = clock.ticks + 1_000_000;
  while (chip.frame() === frame && clock.ticks < limit) step();
  assert.equal(chip.frame(), frame + 1, `LCD stopped at frame ${frame}`);
}

const acid = process.env.GAME_BOY_DMG_ACID2;
test("dmg-acid2 matches all 23,040 DMG shades from frame 3 through frame 40", { skip: !acid }, async () => {
  const cartridge = await verifyCartridge(readFileSync(acid!));
  assert.equal(cartridge.sha256, "464e14b7d42e7feea0b7ede42be7071dc88913f75b9ffa444299424b63d1dff1");
  const machine = createSm83GameBoy({ cartridge });
  let marker;
  for (let frame = 1; frame <= 40; frame++) {
    nextFrame(machine, () => {
      const record = stepGameBoy(machine);
      if (record.before.pc === 0x02d7 && record.instruction?.bytes[0] === 0x40) marker ??= machine.chip.frame();
    });
    if (frame < 3) continue;
    const screen = renderGameBoyScreen(machine);
    assert.equal(screen.length, 160 * 144);
    // SHA-256 of reference-dmg.png after converting each grayscale sample g to (255 - g) / 85.
    assert.equal(sha256(screen), "f844ea760a6f1fe137f7f992c7ab1c72d34c7fcd3a807b4174a78eb04a32a458", `frame ${frame}`);
  }
  assert.equal(marker, 11);
});

const colorAcid = process.env.GAME_BOY_CGB_ACID2;
test("cgb-acid2 matches all 23,040 reference colours from frame 3 through frame 40", { skip: !colorAcid }, async () => {
  const image = await verifyCartridge(readFileSync(colorAcid!), "cgb");
  assert.equal(image.sha256, "197fb0bcec544f0400527fc707e0a94f55435974986e6986b424ace5de81720e");
  const machine = createGameBoyColor(image);
  for (let frame = 1; frame <= 40; frame++) {
    nextFrame(machine);
    if (frame < 3) continue;
    const screen = renderGameBoyColorScreen(machine);
    assert.equal(screen.length, 160 * 144);
    // Expand each five-bit channel as in the author's reference.png.
    const rgb = new Uint8Array(screen.length * 3);
    let offset = 0;
    for (const dot of screen) {
      for (let shift = 0; shift < 15; shift += 5) {
        const channel = (dot >> shift) & 31;
        rgb[offset++] = (channel << 3) | (channel >> 2);
      }
    }
    assert.equal(screen[40 * 160 + 56], 0x03ff);
    assert.equal(sha256(rgb), "df86492849e620d0cd2d421013795997d083ddc2a1ef216b44bf6b9b2f603803", `frame ${frame}`);
  }
});

const crystal = process.env.GAME_BOY_CRYSTAL;
test("Crystal reaches the original emulator's title and NEW GAME / OPTION menu", { skip: !crystal }, async () => {
  const image = await verifyCartridge(readFileSync(crystal!), "cgb");
  assert.equal(image.sha256, "d6702e353dcbe2d2c69183046c878ef13a0dae4006e8cdff521cca83dd1582fe");
  const machine = createGameBoyColor(image);
  // dromaios-gameboy 1de1b072, packed LCD words before canvas colour correction.
  function compare(frame: number, expected: string) {
    assert.equal(machine.chip.frame(), frame);
    const screen = renderGameBoyColorScreen(machine);
    const bytes = new DataView(new ArrayBuffer(160 * 144 * 2));
    screen.forEach((value, i) => bytes.setUint16(2 * i, value, true));
    assert.equal(sha256(new Uint8Array(bytes.buffer)), expected);
  }
  for (let frame = 1; frame <= 750; frame++) {
    nextFrame(machine);
    if (frame === 300 || frame === 650) setGameBoyButtons(machine, ["Start"]);
    if (frame === 303 || frame === 653) setGameBoyButtons(machine, []);
    if (frame === 600) compare(frame, "3a1f172615763035cbb58e3361ebdf53b10fa05bba74c41bb44248f9f765afa5");
  }
  compare(750, "c6763d5da874916d05b51379b5314428e0efc1929e84ac34b5e461d3df4b97fd");
  for (const [row, word] of [[2, "NEW GAME"], [4, "OPTION"]] as const) {
    const start = 0x1800 + row * 32 + 2;
    const tiles = Array.from(word, (_, i) => machine.video.read(start + i));
    assert.deepEqual(tiles, Array.from(word, c => c === " " ? 0x7f : 0x80 + c.charCodeAt(0) - 65));
  }
});

const tetris = process.env.GAME_BOY_TETRIS;
test("Tetris reads Left, moves all four blocks in work RAM and displays them eight dots left one transfer later",
  { skip: !tetris }, async () => {
    const cartridge = await verifyCartridge(readFileSync(tetris!));
    assert.equal(cartridge.sha256, "0d6535aef23969c7e5af2b077acaddb4a445b3d0df7bf34c8acef07b51b015c3");
    const machine = createSm83GameBoy({ cartridge });
    const divider: number[] = [];
    for (let frame = 1; frame <= 600; frame++) {
      if (frame === 583) {
        nextFrame(machine, () => {
          const record = stepGameBoy(machine);
          if (record.before.pc === 0x2043) divider.push(record.after.a);
        });
      } else nextFrame(machine);
      if (frame === 506) {
        assert.equal(sha256(renderGameBoyScreen(machine)), "4facb9a12a821dc8437afeb167dd690c481cc9bc4182e4085e2c5c741aab1296");
      }
      if ([520, 550, 580].includes(frame)) setGameBoyButtons(machine, ["Start"]);
      if ([523, 553, 583].includes(frame)) setGameBoyButtons(machine, []);
    }
    assert.deepEqual(divider, [0x13, 0x29, 0x45]);
    assert.equal(machine.clock.ticks, 43_320_552);
    const before = renderGameBoyScreen(machine);
    assert.equal(sha256(before), "1a8bee47509bb4de3175374063c0bae0615f256d8dac90c1b477ba0d45f4446b");
    const checkpoint = machine.snapshot();

    function replay(left: boolean) {
      const board = createSm83GameBoy({ cartridge }, checkpoint);
      setGameBoyButtons(board, left ? ["Left"] : []);
      traceMove(board, left);
      assert.deepEqual(renderGameBoyScreen(board), before, "frame 601 still shows the old X positions");
      const transfers: SpriteTransfer[] = [];
      nextFrame(board, () => stepGameBoy(board, byte => transfers.push(byte)));
      const xs = left ? [0x28, 0x30, 0x30, 0x38] : [0x30, 0x38, 0x38, 0x40];
      assert.deepEqual(transfers.filter(byte => xOffsets.includes(byte.source - 0xc000)), xs.map((value, i) => ({
        clock: 43_392_308 + 16 * i, source: 0xc011 + i * 4, destination: 0xfe11 + i * 4, value,
      })));
      assert.deepEqual(xOffsets.map(offset => board.objects.read(offset)), xs);
      assert.equal(board.clock.ticks, 43_461_004);
      return board;
    }

    const idle = replay(false), moved = replay(true);
    assert.deepEqual(renderGameBoyScreen(idle), before);
    const after = renderGameBoyScreen(moved);
    assert.equal(sha256(after), "5206e20b2ad5fcd74ab9628bab65cc858b061dec752031c364539f1bd132e2ba");
    assert.equal(after.filter((value, i) => value !== before[i]).length, 256);
    for (const offset of xOffsets) {
      const y = idle.objects.read(offset - 1) - 16;
      const x = idle.objects.read(offset) - 8;
      assert.equal(moved.objects.read(offset - 1), y + 16);
      for (let row = y; row < y + 8; row++) {
        const start = 160 * row + x;
        assert.deepEqual(after.slice(start - 8, start), before.slice(start, start + 8));
      }
    }
    assert.deepEqual(replay(true).snapshot(), moved.snapshot());
  });

const xOffsets = [0x11, 0x15, 0x19, 0x1d];

function traceMove(machine: GameBoy, left: boolean) {
  const writes: number[] = [];
  let direction, buttons;
  nextFrame(machine, () => {
    const record = stepGameBoy(machine);
    if (record.before.pc === 0x29aa) direction = record.after.a;
    if (record.before.pc === 0x29bc) buttons = record.after.a;
    for (const access of record.accesses) {
      if (access.kind !== "write" || !xOffsets.includes(access.address - 0xc000)) continue;
      assert.equal(record.before.pc, 0x2b4b);
      if (left && writes.length === 0) assert.equal(machine.clock.ticks - record.clocks, 43_326_212);
      writes.push(access.value);
    }
  });
  assert.equal(direction, left ? 0xed : 0xef);
  assert.equal(buttons, 0xdf);
  const old = [0x30, 0x38, 0x38, 0x40];
  const expected = left ? old.map(x => x - 8) : old;
  assert.deepEqual(writes.slice(0, 4), expected);
  assert.deepEqual(xOffsets.map(offset => machine.work.read(offset)), expected);
  assert.deepEqual(xOffsets.map(offset => machine.objects.read(offset)), old);
}
