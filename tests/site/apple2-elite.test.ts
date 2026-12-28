import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { romImages } from "../../src/machines/generated/6502/apple2.js";
import { readApple2Rom, readApple2Disk } from "../../site/interactive/apple2-media.js";
import type { Apple2Media } from "../../site/interactive/apple2-media.js";
import { createApple2Session } from "../../site/interactive/apple2-session.js";
import { softwareWalkthroughAvailable, type SoftwareCheckpoint, type SoftwareWalkthrough } from "../../site/interactive/apple2-software-walkthrough.js";
import { file, record, runSoftwareStep, softwareTour, type SoftwareGuide } from "./apple2-software-session.js";
import { encodeApple2SavedState, prepareApple2SavedState } from "../../site/interactive/apple2-saved-state.js";
import { apple2TextFrame, apple2HiresFrame } from "../../site/interactive/apple2-screen.js";
import { createSpeakerSamples } from "../../site/interactive/speaker-samples.js";
import { dos33Catalogue, dos33FileSectors } from "../../site/interactive/dos33-catalogue.js";

interface FlightPass {
  clocks: number; display: string;
  edges?: number; transitions?: string; samples?: number; audio?: string;
}
const media: Apple2Media = record("src/machines/6502/apple2.md");
const guide: SoftwareGuide & {
  disk: { bytes: number; sha256: string };
  savedSha256: string;
  flight: Record<string, FlightPass>;
} = record("docs/software/elite-apple2.md");
const tour = (id: string) => softwareTour(guide, "elite-" + id);
const hash = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");
const romPath = process.env.APPLE2_ROM, diskPath = process.env.APPLE2_ELITE;

test("Elite flies from Lave, saves VIC through Disk II and cold-loads the export", {
  skip: !romPath || !diskPath ? "Set APPLE2_ROM and APPLE2_ELITE to the guide's clean local images" : false,
}, async () => {
  assert.ok(romPath && diskPath);
  const rom = await readApple2Rom(file(romPath), romImages.firmware, media);
  assert.ok(rom.bootstrap);
  const disk = await readApple2Disk(file(diskPath), media.disk, "writable-copy");
  const original = disk.disk.exportImage();
  assert.equal(original.length, guide.disk.bytes);
  assert.equal(hash(original), guide.disk.sha256);
  let session = createApple2Session(rom.image, { bootstrap: rom.bootstrap, image: disk.disk });
  const bytes = (at: number, length: number) => Uint8Array.from({ length }, (_, i) => session.machine.ram.read(at + i));
  const screen = () => apple2TextFrame(session.machine.ram, session.machine.video, false)
    .map(row => row.map(c => c.character).join("")).join("\n");
  const save = (name: string) => encodeApple2SavedState({ machine: "apple2-plus", name, savedAt: new Date().toISOString(),
    diskName: disk.name, flash: false, state: session.snapshot() });
  async function restore(checkpoint: Awaited<ReturnType<typeof save>>) {
    session = (await prepareApple2SavedState(JSON.parse(JSON.stringify(checkpoint)), rom.image, media)).session;
  }

  const run = (route: SoftwareWalkthrough, step: SoftwareCheckpoint, speaker?: (pc: number) => void) =>
    runSoftwareStep(session, route, step, speaker);
  const boot = tour("boot"), flight = tour("flight"), trade = tour("save"), reload = tour("reload");
  assert.ok(!softwareWalkthroughAvailable(session.machine, flight));
  run(boot, boot.steps[0]!);
  for (const step of flight.steps.slice(0, 2)) run(flight, step);
  assert.match(screen(), /COMMANDER JAMESON[\s\S]*PRESENT SYSTEM +:LAVE[\s\S]*100\.0 CR/);
  const lave = await save("Lave");

  // A pass can include a breakpoint at the first speaker access. Keep one
  // clock origin across that stop and compare with the independent bus trace.
  function fly() {
    const { clock, video, ram, speaker } = session.machine;
    assert.ok(clock.hertz);
    const passes = flight.steps.slice(2)[Symbol.iterator]();
    const frame = guide.stops.frame!;
    assert.ok("address" in frame);
    for (const [name, expected] of Object.entries(guide.flight)) {
      const start = clock.ticks, edges: number[][] = [], samples: number[] = [];
      assert.equal(speaker.level(), false);
      const audio = createSpeakerSamples(clock.hertz, 48_000, 0, 0);
      function sample() {
        audio.advance(clock.ticks - start, Number(speaker.level()));
        samples.push(...audio.take());
      }
      let step;
      do {
        step = passes.next().value;
        assert.ok(step);
        run(flight, step, pc => { edges.push([pc, clock.ticks - start]); sample(); });
      } while (parseInt(step.address, 16) !== frame.address);
      assert.equal(clock.ticks - start, expected.clocks, name);
      assert.equal(edges.length, expected.edges ?? 0, name);
      if (edges.length) {
        sample();
        assert.equal(hash(JSON.stringify(edges)), expected.transitions, name);
        assert.equal(samples.length, expected.samples, name);
        const pcm = Buffer.alloc(samples.length * 4);
        samples.forEach((value, i) => pcm.writeFloatLE(value, i * 4));
        assert.equal(hash(pcm), expected.audio, name);
      }
      const display = Uint8Array.from({ length: 192 * 40 }, (_, i) => {
        const row = Math.floor(i / 40);
        if (i % 40 === 0) assert.ok(video.visibleHiresRow(row));
        return ram.read(video.hiresAddress(row, i % 40));
      });
      assert.equal(hash(display), expected.display, name);
      assert.equal(apple2HiresFrame(ram, video, true)[90]![111], Number(name === "shot" || name === "clear"), name);
    }
    assert.ok(passes.next().done);
  }
  fly();
  const afterFlight = session.snapshot();
  await restore(lave);
  fly();
  assert.deepEqual(session.snapshot(), afterFlight);
  await restore(lave);

  const writes: number[][] = [];
  const observe = () => session.machine.disk.inspectMedium()!.observeWrites(w => writes.push([w.track, w.sector]));
  const detach = observe();
  const tradeSteps = trade.steps[Symbol.iterator]();
  function tradeUntil(address: number) {
    for (;;) {
      const step = tradeSteps.next().value;
      assert.ok(step);
      run(trade, step);
      if (parseInt(step.address, 16) === address) return step;
    }
  }
  tradeUntil(0x81bb);
  const commander = bytes(0xaf0, 77);
  tradeUntil(0x99c4);
  assert.deepEqual(writes, [[17, 14], [17, 0], [16, 15]]);
  const pending = session.machine.disk.snapshot();
  assert.ok(pending.writable && pending.motor && pending.q7);
  assert.equal(pending.shifted?.length, 209);
  assert.deepEqual(pending.media!.slice(0x10e00, 0x10f00), [...original.slice(0x10e00, 0x10f00)]);
  const rawSector = bytes(0x800, 256);
  assert.deepEqual(bytes(0x900, 256), rawSector.map(byte => byte >> 2));
  const partial = await save("VIC in progress");
  const finish = tradeUntil(0x81be);
  detach();
  assert.deepEqual(writes.slice(3), [[16, 14]]);
  writes.length = 0;
  assert.equal(session.machine.cpu.snapshot().flags.c, false);
  const uninterrupted = session.snapshot();
  await restore(partial);
  assert.deepEqual(session.machine.disk.snapshot(), pending);
  const unwatch = observe();
  run(trade, finish);
  unwatch();
  assert.deepEqual(writes, [[16, 14]]);
  assert.deepEqual(session.snapshot(), uninterrupted);
  for (const step of tradeSteps) run(trade, step);
  const status = screen();
  assert.match(status, /COMMANDER VIC[\s\S]*PRESENT SYSTEM +:LAVE[\s\S]*DOCKED[\s\S]*96\.4 CR/);
  const exported = session.machine.disk.exportImage(), image = [...exported];
  assert.equal(hash(exported), guide.savedSha256);
  assert.deepEqual(exported.slice(0x10e00, 0x10f00), rawSector);
  const vic = dos33Catalogue(image).files.find(file => file.name === "VIC");
  assert.ok(vic);
  assert.deepEqual(dos33FileSectors(image, vic).map(s => s.index), [17 * 16 + 14, 16 * 16 + 15, 16 * 16 + 14]);
  assert.equal(hash(new Uint8Array(readFileSync(diskPath))), guide.disk.sha256);

  const saved = await readApple2Disk(file("VIC.dsk", new Uint8Array(exported)), media.disk, "read-only");
  session = createApple2Session(rom.image, { bootstrap: rom.bootstrap, image: saved.disk });
  run(boot, boot.steps[0]!);
  for (const step of reload.steps) {
    run(reload, step);
    switch (parseInt(step.address, 16)) {
      case 0x81f1: assert.deepEqual(bytes(0x800, 256), rawSector); break;
      case 0x81f6: assert.deepEqual(bytes(0xaf0, 77), commander); break;
      case 0x8206: assert.deepEqual(bytes(0x4d8d, 77), commander); break;
    }
    if (step.key === " ") assert.equal(screen(), status);
  }
  assert.match(screen(), /INVENTORY[\s\S]*96\.4 CR[\s\S]*FOOD +1T/);
  assert.deepEqual(session.machine.disk.exportImage(), exported);
});
