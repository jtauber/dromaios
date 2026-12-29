import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { renderCocoFrame } from "../../src/machines/6809/coco/runtime.js";
import { cocoBinaryFile } from "../helpers/coco-disk.js";
import { cocoHash, cocoSoftware, cocoSoftwareRoms } from "../helpers/coco-software.js";
import { createCocoFileStops } from "../../site/interactive/coco-file-stops.js";

// XRoar 1.13.1, original 6847, 256 × 192 active colour indices. The two
// replies can move vertically as the other characters speak between turns.
const frames = {
  dragon: "d8d308fee5ae92570e500683f595ca293a09dc11966141e9b428e96dea018b40",
  hall: "67beed5e88d7fb250abd048369242a319607cc7226152bde5fd8c9e1e0d04f08",
  east: "9fa1bfabb54e6d5e29aaf6a0ad9b2742c7591eeda00b69f011edad53c0058dc8",
  hills: "ccf80b0818bc45c0504f5d008d341911cde9542290b1eab7f7641d8fe1266e2e",
  saved: "2bdf67d0f17e58cbf85442a62b1ce7b42eb8da83f63ad409b0856aacb7e32a01",
  loaded: "764dfc7872eb6de0735650e668a9c1d934b7e27baffcdc890ef266ce71ba8ddf",
  location: "3526060e6a0eb2340e67d3ca05af1055b0740e1fc1580149bd4263ef92a2d72e",
  empty: "dd780bc56a14783454f573fd8e44092c5fe4494f6441402c7fbe5227e1df201b",
};
const media = process.env.COCO_HOBBIT_DIR;
type Lab = Awaited<ReturnType<typeof cocoSoftware>>;

function frame(h: Lab, name: keyof typeof frames) {
  assert.equal(cocoHash(renderCocoFrame(h.session.machine)), frames[name], name);
}

function reply(h: Lab, lines: number, hash: string, description: string) {
  const pixels = renderCocoFrame(h.session.machine), row = 256 * 8;
  for (let start = 0; start + lines * row <= pixels.length; start += row) {
    if (cocoHash(pixels.subarray(start, start + lines * row)) === hash) return;
  }
  assert.fail(description);
}

// Allow the real loaders and picture routines time to finish on the guest clock.
function play(h: Lab, input: string, ms: number) {
  if (input) h.key(input);
  const clock = h.session.machine.clock, end = clock.ticks + ms * clock.hertz! / 1000;
  h.until(() => clock.ticks >= end, 8_000_000, 1);
}

async function opening(images: Uint8Array, writable: boolean) {
  const h = await cocoSoftware(64), { session } = h;
  const program = readFileSync(join(media!, "hobbit-program.dsk"));
  assert.equal(cocoHash(program), "be177d63d1f94c92aae26ccb6613e148432eb6f8b296b719b8625386a24d0882");
  session.mountDisk("hobbit-program.dsk", program);
  session.powerOn();
  play(h, "", 2200);
  play(h, 'LOADM"H1X":EXEC\n', 12000);
  play(h, " ", 25000);
  play(h, "\n", 3000); // Select white.
  frame(h, "dragon");
  session.mountDisk(writable ? "hobbit-images.dsk" : "hobbit-saved.dsk", images);
  if (writable) session.machine.disk.writableCopy();
  play(h, "", 500);
  play(h, " ", 8000);
  frame(h, "hall");
  play(h, "\n", 3200);
  return h;
}

// Follow the stacked byte, the granule boundary and the final store before
// play resumes. Compare the game's RAM copy of Disk BASIC with the ROM.
function followLoad(h: Lab, payload: Uint8Array, relocated: boolean) {
  const { session } = h;
  const { address, relocation, stack } = relocated
    ? { address: 0x5217, relocation: 0x6000, stack: 0x4f29 }
    : { address: 0xf217, relocation: 0, stack: 0x7f14 };
  const stops = createCocoFileStops(), offsets = [0x5ff, 0x8ff, 0xcd1];
  stops.set(offsets.map(offset => ({ name: "SAVGAM01.BIN", offset, direction: "load", enabled: true })));
  const trace = session.diskTrace, hits: number[] = [];
  assert.equal(session.machine.sam.allRam(), !relocated);
  assert.equal(trace.stacked(0x269ff), stack);
  assert.equal(trace.destination(0x269ff), undefined);
  const steps = h.until(() => {
    const hit = stops.match(trace);
    if (!hit) return false;
    hits.push(hit.offset);
    assert.equal(session.machine.cpu.snapshot().pc, 0xd006);
    assert.match(hit.detail, /\$D004 STA ,X/);
    if (hit.offset === 0xcd1) assert.match(hit.detail, /\$00 .*Buffer \$0DA6/);
    return hit.offset === 0xcd1;
  }, 200_000, 1);
  assert.deepEqual(hits, offsets);
  for (let i = 0; i < payload.length; i++) {
    const byte = (i + 5) % 256;
    assert.deepEqual(trace.destination(0x26405 + i), {
      address: address + i, logical: address + i, buffer: 0x0cd5 + byte, relocation,
      ...(byte === 255 && { stack }),
    });
  }
  assert.deepEqual(h.bytes(address, 0x0ccd), payload);
  return steps;
}

function slotOne(h: Lab, transfer: { command: "SAVE" } | { command: "LOAD"; payload: Uint8Array }) {
  const { session, checkpoint } = h, { clock, disk } = session.machine;
  const writing = transfer.command === "SAVE";
  play(h, transfer.command + "\n", 2200);
  h.key("1\n");
  const end = clock.ticks + (writing ? 6.6 : 12) * clock.hertz!;
  h.until(() => {
    const drive = disk.inspect();
    return drive.cylinder === 34 && drive.sector === 7 && drive.byte_index === 128 && drive.phase === (writing ? 7 : 3);
  }, 2_000_000, 1);
  checkpoint.save(session.snapshot());

  const finishLoad = () => transfer.command === "SAVE" ? 0 : followLoad(h, transfer.payload, false);
  const loading = finishLoad();
  const remaining = h.until(() => clock.ticks >= end, 4_000_000, 1);
  const completed = session.snapshot();
  session.ejectDisk();
  session.configureMemory(32);
  session.restore(checkpoint.read()!.state);
  assert.equal(session.memorySize, 64);
  assert.equal(session.machine.disk.inspect().writable, writing);
  assert.equal(finishLoad(), loading);
  h.run(remaining);
  assert.deepEqual(session.snapshot(), completed, transfer.command);
  frame(h, writing ? "saved" : "loaded");
}

test("64 KiB CoCo Hobbit saves on Images, cold-loads slot 1 and replays both mid-sector checkpoints", {
  skip: !(cocoSoftwareRoms && media) && "Set the three CoCo ROM paths and COCO_HOBBIT_DIR for The Hobbit.",
}, async () => {
  const images = readFileSync(join(media!, "hobbit-images.dsk"));
  assert.equal(cocoHash(images), "de59021e718b2dc0317c89b9c6005ccca7405612985bb3f14b7ca8bc8ea20898");
  const h = await opening(images, true);
  play(h, "INVENTORY\n", 3200);
  reply(h, 2, "c61402da2b2bba5b81f5979eded89fd007d524c9694e8485b4cc8321f93c2b6a", "carrying a curious map");
  play(h, "OPEN CHEST\n", 3200);
  reply(h, 1, "8877c740f1ed985b698dc30152947e1d9f5b0ab625e1940a1c1356262788fa0e", "open the wooden chest");
  play(h, "EAST\n", 8500);
  frame(h, "east");
  play(h, " ", 3000);
  frame(h, "hills");
  slotOne(h, { command: "SAVE" });
  const exported = h.session.machine.disk.exportImage();
  const file = cocoBinaryFile(exported, "SAVGAM01BIN");
  assert.deepEqual(file.granules, [66, 67]);
  assert.equal(file.finalBytes, 215);
  assert.deepEqual(file.bytes, [0, 0x0c, 0xcd, 0xf2, 0x17, ...h.bytes(0xf217, 0x0ccd), 0xff, 0, 0, 0xf2, 0x17]);

  const cold = await opening(exported, false), payload = Uint8Array.from(file.bytes.slice(5, -5));
  slotOne(cold, { command: "LOAD", payload });
  play(cold, " ", 3200);
  frame(cold, "location");
  play(cold, "INVENTORY\n", 3200);
  frame(cold, "empty");

  // LOADM can also inspect the save as data on a smaller machine.
  // The 16-bit addition wraps $F217 + $6000 to $5217.
  const basic = await cocoSoftware(32), { session, checkpoint } = basic;
  session.mountDisk("hobbit-saved.dsk", exported);
  session.powerOn(); basic.run(720_000);
  basic.key("CLEAR200,&H4FFF\n"); basic.run(30_000);
  basic.key('LOADM "SAVGAM01",&H6000\n');
  basic.until(() => session.diskTrace.transfer?.imageOffset === 0x26a7f, 2_000_000, 1);
  checkpoint.save(session.snapshot());
  const steps = followLoad(basic, payload, true), complete = session.snapshot();
  session.ejectDisk(); session.restore(checkpoint.read()!.state);
  assert.equal(followLoad(basic, payload, true), steps);
  assert.deepEqual(session.snapshot(), complete);
  basic.run(22_000); assert.match(basic.screen(), /6000\nOK/);
});
