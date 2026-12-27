import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { create8088PcXtEga, romImages } from "../../../../src/machines/generated/8088/pc-xt-ega.js";
import { RomImage } from "../../../../src/machines/rom-image.js";
import { renderEgaGraphicsFrame } from "../../../../src/machines/8088/pc-xt/video.js";
import { inspectFat12, readFat12File } from "../../../../site/interactive/fat12.js";
import { matchesXtDosObservation, type XtDosObservation } from "../../../../site/interactive/xt-dos-observation.js";
import { matchesXtEvent } from "../../../../site/interactive/xt-event-stops.js";
import { xtSoftwareSteps } from "../../../helpers/xt-software-guide.js";
import { runInput, scanCodes, screen } from "./rom-console.js";

type Machine = ReturnType<typeof create8088PcXtEga>;
const { XT_BIOS_ROM, XT_BASIC_ROM, XT_EGA_ROM, XT_ELITE_DISK } = process.env;
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const press = (code: number) => [code, code | 0x80];
const tour = xtSoftwareSteps<XtDosObservation>("docs/software/elite-xt.md", "elite-xt");

function reach(machine: Machine, index: number, keys: number[] = []) {
  const stop = tour[index]!;
  const [cs, ip] = stop.execution.split(":").map(word => parseInt(word, 16));
  let transferred = false;
  runInput(machine, keys, {
    limit: stop.boundaryLimit ?? 5_000_000,
    onDiskByte(byte) { if (stop.event) transferred = matchesXtEvent(stop.event, { kind: "dma", ...byte }); },
    until: (_, { after }) => stop.event ? transferred : after.cs === cs && after.ip === ip
      && matchesXtDosObservation(stop.expect, machine, after),
  });
}

// Elite has its own IRQ1 handler. Give each prompt time to consume a key before the next one.
function type(machine: Machine, keys: string | number) {
  const input = typeof keys === "number" ? [press(keys)] : [...keys].map(scanCodes);
  for (const pair of input) runInput(machine, pair, { limit: 180_000, until: n => n === 180_000 });
}

function fly(machine: Machine, firePasses: 2 | 6, restoreAtPulse?: (state: ReturnType<Machine["snapshot"]>) => Machine) {
  const frames = createHash("sha256");
  const capture = () => frames.update(renderEgaGraphicsFrame(machine.ega).pixels);
  const edges: [number, boolean][] = [];
  const listen = () => machine.io.observeSpeaker((tick, high) => edges.push([tick, high]));
  let detach = listen();
  const writes: number[] = [];
  let laser = false, stores = 0, restarts = 0;
  capture();
  // Count completed passes through the flight loop. Returning from a keyboard IRQ
  // to the same PC does not count as another pass.
  for (const [code, passes] of [[0x4b, 4], [0xcb, 2], [0x1e, 4], [0x9e, 2], [0x39, firePasses], [0xb9, 16 - firePasses]] as const) {
    for (let pass = 0; pass < passes; pass++) {
      // On the second held shot replay, pause on pass 17 just after IN AL,DX sees retrace.
      let pause = restoreAtPulse && code === 0x39 && pass === 4;
      const advance = (keys: readonly number[]) => runInput(machine, keys, { until: (_, { before, after, accesses, outcome, clocks }) => {
        if (pause && before.pc === 0x10d02 && outcome === "executed" && (after.ax & 8)) return true;
        // At 0C6F:0629 Elite clears 4,096 words. A timer interrupt can take
        // this boundary in place of a store, forcing setup again on return.
        if (before.pc === 0xcd19 && outcome === "executed") {
          stores++;
          assert.equal(after.cx, before.cx - 1);
          assert.equal(clocks, before.repeat ? 14 : 25);
          if (!before.repeat && before.cx < 4096) restarts++;
        }
        if (before.pc === 0x141c0) {
          if (!writes.length) assert.ok(matchesXtDosObservation(tour[4]!.expect, machine, before));
          for (const access of accesses) if (access.kind === "output" && access.port === 0x61) writes.push(access.value);
        }
        return after.pc === 0x145a4 && (before.ip === 0x7efa || before.ip === 0x7f01);
      } });
      advance(pass ? [] : [code]);
      if (pause && restoreAtPulse) {
        assert.equal(machine.cpu.snapshot().pc, 0x10d03);
        const beam = machine.ega.beam();
        assert.equal(beam.y, 225);
        assert.ok(beam.retrace);
        detach();
        machine = restoreAtPulse(machine.snapshot());
        assert.deepEqual(machine.ega.beam(), beam);
        detach = listen();
        pause = false;
        advance([]);
      }
      capture();
      if (code === 0x39 && matchesXtDosObservation(tour[5]!.expect, machine)) laser = true;
    }
  }
  detach();
  assert.ok(stores >= 4096 && stores % 4096 === 0);
  assert.ok(restarts > 0);
  assert.equal(machine.io.snapshot().pit.channels[0].reload, 1193);
  assert.deepEqual(writes, Array.from({ length: edges.length }, (_, i) => i % 2 ? 0x48 : 0x4a));
  for (const [i, [, high]] of edges.entries()) assert.equal(writes[i], high ? 0x4a : 0x48);
  // One PIT input clock lasts 12 oscillator ticks. PCjs with individual RAM
  // writes gives five successive spacings for a complete laser sweep.
  const periods = edges.slice(1).map(([tick], i) => Math.round((tick - edges[i]![0]) / (1193 * 12)));
  const sweep = [20, 20, 18, 16, 13].flatMap((count, i) => Array<number>(count).fill(i + 2));
  // PCjs at launch and the next 28 passes, one byte per dot. An isolated shot
  // finishes its sound envelope before a second shot can retrigger it.
  if (firePasses === 2) {
    assert.equal(frames.digest("hex"), "985b8e7d7391f0be902168903f436902dda9b6786747166e3c4b24e6d6991c0e");
    assert.deepEqual(periods, sweep);
  } else {
    assert.ok(laser);
    assert.equal(frames.digest("hex"), "aa36c7c00210950658d3eab49a5cfae2c92c537d3ab1480f82c6f1970f32b3dd");
    // Two retriggers, then a complete sweep. The second sweep runs three
    // intervals longer here than in PCjs (see the retrace trace in the guide).
    assert.deepEqual(periods, [...sweep.slice(0, 70), 2, ...sweep.slice(0, 73), 4, ...sweep]);
  }
  return { edges, cpu: machine.cpu.snapshot(), ticks: machine.io.oscillatorTicks };
}

test("Elite on IBM EGA flies from Lave and cold-loads a commander saved across a DMA checkpoint", {
  skip: !(XT_BIOS_ROM && XT_BASIC_ROM && XT_EGA_ROM && XT_ELITE_DISK)
    && "Set XT_BIOS_ROM, XT_BASIC_ROM, XT_EGA_ROM and XT_ELITE_DISK to the audited images.",
}, async () => {
  const digest = async (bytes: Uint8Array) => sha256(bytes);
  const firmware = {
    bios: await RomImage.verify(readFileSync(XT_BIOS_ROM!), romImages.bios, digest),
    basic: await RomImage.verify(readFileSync(XT_BASIC_ROM!), romImages.basic, digest),
    option: await RomImage.verify(readFileSync(XT_EGA_ROM!), romImages.option, digest),
  };
  const clean = readFileSync(XT_ELITE_DISK!);
  assert.equal(sha256(clean), "8d9e48b19fa2648156f8ba1e2aceb615c3c19162aafb6f122853625553b1b7a7");
  function boot(image: Uint8Array, writable: boolean) {
    const machine = create8088PcXtEga(firmware);
    machine.io.setDiskette(image, { writable });
    machine.reset();
    reach(machine, 0);
    reach(machine, 1);
    assert.equal(sha256(renderEgaGraphicsFrame(machine.ega).pixels), "04eaf7cd13bf7534091bf9fd68dfc5935ed23f13d5cdcc2125652f36798bbbe1");
    reach(machine, 2, scanCodes(" "));
    assert.match(screen(machine).join(" "), /100\.0 Credits/);
    return machine;
  }

  const docked = boot(clean, true);
  const flight = create8088PcXtEga(firmware, docked.snapshot());
  reach(flight, 3, press(0x3b));
  const launch = flight.snapshot();
  fly(flight, 2);
  const held = fly(create8088PcXtEga(firmware, launch), 6);
  const replay = fly(create8088PcXtEga(firmware, launch), 6, state => create8088PcXtEga(firmware, state));
  assert.deepEqual(replay, held);

  type(docked, 0x3d); // F3
  assert.match(screen(docked).join(" "), /Food\s+t\s+2\.8/);
  type(docked, "b1\n");
  reach(docked, 6, press(0x44)); // F10
  type(docked, 1); // Escape
  type(docked, "svic");
  reach(docked, 7, scanCodes("\n"));
  const payload = Uint8Array.from({ length: 209 }, (_, i) => docked.ram.read(0x1cd9b + i));
  assert.equal(sha256(payload), "a919c6ce645d78121cb23469cb913230a82ca49c6b27959e24298184e3273ba7");
  reach(docked, 8);
  const offset = 0x27400;
  const partial = docked.io.exportDiskette();
  assert.deepEqual(partial.subarray(offset, offset + 104), payload.subarray(0, 104));
  assert.deepEqual(partial.subarray(offset + 104, offset + 209), new Uint8Array(105));
  const restored = create8088PcXtEga(firmware, JSON.parse(JSON.stringify(docked.snapshot())));
  assert.ok(restored.io.disketteWritable);
  reach(docked, 9);
  reach(restored, 9);
  const exported = restored.io.exportDiskette();
  assert.deepEqual(exported, docked.io.exportDiskette());
  assert.deepEqual(restored.cpu.snapshot(), docked.cpu.snapshot());
  assert.equal(restored.io.oscillatorTicks, docked.io.oscillatorTicks);
  const volume = inspectFat12(exported), file = volume.entries.find(entry => entry.name === "VIC.CDR");
  assert.ok(file);
  assert.deepEqual(file.clusters, [153]);
  assert.deepEqual(readFat12File(exported, volume, file), payload);
  // Compare the entire PCjs floppy apart from the DOS directory timestamp.
  assert.equal(sha256(Buffer.concat([exported.subarray(0, file.offset + 22), exported.subarray(file.offset + 26)])),
    "2abf17aa963496fcd88be83995282ef1c4a5408aa172651f3fef9b7a2fcad085");

  const cold = boot(exported, false);
  type(cold, 1);
  type(cold, "lvic");
  reach(cold, 10, scanCodes("\n"));
  reach(cold, 6, press(0x44));
});
