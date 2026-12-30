import assert from "node:assert/strict";
import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import type { RomImage } from "../../src/machines/rom-image.js";
import { createApple2DiskTrace, type Apple2FileHit } from "../../site/interactive/apple2-disk-trace.js";
import type { Apple2Media } from "../../site/interactive/apple2-media.js";
import { encodeApple2SavedState, prepareApple2SavedState } from "../../site/interactive/apple2-saved-state.js";
import type { createApple2Session } from "../../site/interactive/apple2-session.js";

type Session = ReturnType<typeof createApple2Session>;
type Expected = {
  name: string; offset: number; index: number; value: number; header: number; base: number;
  buffer: number; sourcePc: number; pc: number;
};

/** Checkpoint between the buffer read and the destination store, then
 * replay the instruction stream with a fresh debugger and the same stop. */
export function watchBload(session: Session, expected: Expected, files = createApple2DiskTrace()) {
  const { name, offset, index, value, header, base, buffer, sourcePc, pc } = expected;
  const point = { name, offset, direction: "bload", enabled: true } as const;
  const address = base + offset - 4, byte = offset & 255;
  files.connect(session.machine);
  files.setPoints([...files.points, point]);
  const capture = () => ({ state: session.snapshot(), bload: files.bload.snapshot() });
  type Capture = ReturnType<typeof capture>;
  let before: Capture | undefined, after: Capture | undefined;
  let observed: Apple2FileHit | undefined;
  function observe(step: Cpu6502StepRecord) {
    const hit = files.observe(session.machine, step);
    // Both BEACON sectors reuse $9600. The source address alone is ambiguous.
    const read = files.rwts.reads.at(-1);
    if (!before && step.before.pc === sourcePc && step.accesses.at(-1)?.address === buffer &&
        read && read.track * 16 + read.sector === index) {
      before = capture();
      assert.equal(before.bload?.pending?.byte, byte);
      assert.equal(files.bload.destination(index, byte), undefined);
    }
    if (hit?.point.direction === "bload") {
      assert.ok(before);
      assert.equal(observed, undefined);
      assert.deepEqual(hit.bload, { name, offset, index, byte, address, pc, sourcePc, buffer, header, base });
      assert.deepEqual([hit.value, step.after.pc, session.machine.ram.read(address)], [value, pc + 2, value]);
      observed = hit;
      after = capture();
    }
    return hit;
  }
  async function replay(rom: RomImage, media: Apple2Media, payload: Uint8Array) {
    assert.ok(before && after && observed);
    const saved = await encodeApple2SavedState({ ...before, machine: "apple2-plus", name: "Mid-copy", flash: false,
      savedAt: new Date().toISOString(), diskName: name + ".dsk" });
    const { session: restored } = await prepareApple2SavedState(JSON.parse(JSON.stringify(saved)), rom, media);
    const trace = createApple2DiskTrace();
    trace.setPoints([point]);
    trace.connect(restored.machine, true);
    trace.bload.reset(saved.bload);
    for (let i = 0; i < 100 && !trace.hit; i++) trace.observe(restored.machine, restored.step());
    assert.deepEqual(trace.hit, observed);
    assert.deepEqual(restored.snapshot(), after.state);
    assert.deepEqual(trace.bload.snapshot(), after.bload);
    const image = session.machine.disk.inspectMedium()!.snapshot();
    const runs = files.bload.snapshot()!.runs;
    assert.equal(runs.reduce((n, run) => n + run.length, 0), payload.length);
    for (const run of runs) {
      for (let i = 0; i < run.length; i++) {
        const at = run.byte + i, store = files.bload.destination(run.index, at)!;
        const pos = store.offset - 4;
        assert.equal(store.address, base + pos);
        assert.equal(image[run.index * 256 + at], payload[pos]);
      }
    }
  }
  return { files, observe, replay };
}
