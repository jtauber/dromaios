import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { Cpu6502 } from "../../src/components/cpus/generated/6502-cpu.js";
import { romImages } from "../../src/machines/generated/6502/apple2.js";
import { createApple2DiskTrace, type Apple2FileHit } from "../../site/interactive/apple2-disk-trace.js";
import { exportApple2Disk, readApple2Disk, readApple2Rom, type Apple2Media } from "../../site/interactive/apple2-media.js";
import { checkMliState, createApple2Mli, decodeMliStops, mliFields } from "../../site/interactive/apple2-mli.js";
import { encodeApple2SavedState, prepareApple2SavedState } from "../../site/interactive/apple2-saved-state.js";
import { createApple2Session } from "../../site/interactive/apple2-session.js";
import { prodosCatalogue, prodosFileLocation } from "../../site/interactive/prodos-catalogue.js";
import { file, record, runSoftwareStep, softwareTour, type SoftwareGuide } from "./apple2-software-session.js";

const media: Apple2Media = record("src/machines/6502/apple2.md");
const guide: SoftwareGuide & { original: string; saved: string; apple2js: string } = record("docs/software/prodos-apple2.md");
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

test("block order is confined to .po import and export, including the second half of a block", async () => {
  const blocks = Uint8Array.from({ length: 143360 }, (_, i) => (i >> 8) ^ (i >> 16) ^ i);
  const loaded = await readApple2Disk(file("A.PO", blocks), media.disk, "read-only");
  const sectors = loaded.disk.exportImage();
  assert.equal(sectors[0xb04], blocks[0x404]);
  assert.equal(sectors[0x1f304], blocks[0x1fc04]);
  assert.equal(sectors[0x1f204], blocks[0x1fd04]);
  assert.deepEqual(exportApple2Disk(loaded.name, sectors), blocks);
  assert.deepEqual(exportApple2Disk("A.dsk", sectors), sectors);
  assert.deepEqual((await readApple2Disk(file("A.do", new Uint8Array(sectors)), media.disk, "writable-copy")).disk.exportImage(), sectors);
});

test("MLI pairs inline calls with the right RTI, tracks short transfers and ignores failed results", () => {
  const { machine } = createApple2Session(), mli = createApple2Mli();
  const put = (address: number, bytes: number[]) => bytes.forEach((value, i) => machine.ram.write(address + i, value));
  put(0xbf00, [0x4c, 0xb7, 0xbf]);
  put(0xbfb6, [0x40]);
  put(0x500, [4, 0x2f, 65, 47, 66]);
  function enter(command: number, input: number[]) {
    put(0x200, [0x20, 0, 0xbf, command, 0, 4]);
    put(0x400, input);
    machine.cpu = new Cpu6502(machine.memory, { ...machine.cpu.snapshot(), pc: 0x200, sp: 0xff });
    return mli.observe(machine, machine.cpu.step())!;
  }
  function finish(error = 0, target = 0x206) {
    put(0x1fd, [error ? 0x21 : 0x20, target & 255, target >> 8]);
    machine.cpu = new Cpu6502(machine.memory, { ...machine.cpu.snapshot(), a: error, pc: 0xbfb6, sp: 0xfc });
    return mli.observe(machine, machine.cpu.step());
  }
  assert.equal(enter(0xc8, [3, 0, 5, 0, 8, 0]).path, "/A/B");
  assert.equal(finish(0, 0x203), undefined);
  put(0x405, [1]);
  assert.equal(mliFields(finish()!).ref, 1);
  const points = [{ command: 0xca, phase: "return", path: "B", enabled: true },
    { command: 0xca, phase: "error", enabled: true }];
  const decoded = decodeMliStops(JSON.stringify([...points, { ...points[0], command: 256 }, null]));
  assert.deepEqual(decoded, points);
  mli.setPoints(decoded);
  enter(0xca, [4, 1, 0, 9, 10, 0, 0, 0]);
  const saved = mli.snapshot()!;
  assert.throws(() => checkMliState({ ...saved, files: [{ ...saved.files[0]!, mark: -1 }] }));
  put(0x406, [2, 0]); put(0x900, [42, 43, 44]);
  assert.deepEqual(finish()!.result?.sample, [42, 43]);
  assert.match(mli.reason!, /return.*READ.*\/A\/B/);
  assert.equal([...mli.files][0]!.mark, 2);
  assert.equal(saved.files[0]!.mark, 0);
  mli.setPoints(decoded.slice(1));
  assert.equal(enter(0xca, [4, 1, 0, 9, 10, 0, 10, 0]).mark, 2);
  assert.equal(mliFields(finish(0x4c)!).actual, undefined);
  assert.match(mli.reason!, /error.*End of file/);
  assert.equal([...mli.files][0]!.mark, 2);
  enter(0xcc, [1, 0]); finish();
  assert.deepEqual([...mli.files], []);
  mli.reset(saved);
  assert.equal(mli.active?.path, "/A/B");
  assert.equal(mli.history.length, 0);
  put(0x406, [2, 0]); finish();
  // A new I/O buffer changes the evidence needed to recognize a flush.
  enter(0xd2, [2, 1, 0, 0x14]); finish();
  enter(0xcd, [1, 1]);
  assert.equal(mli.flushing(0x800), undefined);
  assert.equal(mli.flushing(0x1400)?.path, "/A/B");
  finish();
  enter(0xcc, [1, 1]); finish(0x27);
  assert.equal([...mli.files].length, 1);
  mli.reset();
  assert.equal(enter(0xca, [4, 1, 0, 9, 1, 0, 0, 0]).path, "");
});

const romPath = process.env.APPLE2_ROM, image = process.env.APPLE2_PRODOS;
test("native BASIC.SYSTEM saves ANSWER, resumes CLOSE and cold-boots the Apple2js-matched export", {
  skip: !romPath || !image ? "Set APPLE2_ROM and APPLE2_PRODOS to the local Plus ROM and ProDOS 2.4.3 .po" : false,
}, async () => {
  assert.ok(romPath && image);
  const rom = await readApple2Rom(file(romPath), romImages.firmware, media);
  const bootstrap = rom.bootstrap;
  assert.ok(bootstrap);
  const original = file(image);
  assert.equal(hash(new Uint8Array(await original.arrayBuffer())), guide.original);
  const { disk } = await readApple2Disk(original, media.disk, "writable-copy");
  const trace = createApple2DiskTrace(), path = "/PRODOS.2.4.3/ANSWER";
  const hits: Apple2FileHit[] = [];
  trace.setPoints([{ name: path, offset: 4, direction: "write", enabled: true },
    { name: path, offset: 4, direction: "read", enabled: true } ]);
  function follow(session: ReturnType<typeof createApple2Session>) {
    trace.connect(session.machine, true);
    return { ...session, get pendingInput() { return session.pendingInput; }, step() {
      const record = session.step(), hit = trace.observe(session.machine, record);
      if (hit) hits.push(hit);
      return record;
    } };
  }
  let session = follow(createApple2Session(rom.image, { bootstrap, image: disk }));
  const run = (name: string, start = 0, end?: number) => {
    const tour = softwareTour(guide, "prodos-" + name);
    for (const step of tour.steps.slice(start, end)) runSoftwareStep(session, tour, step);
  };
  run("boot");
  const basic = trace.mli.history.find(c => c.command === 0xca && c.path.endsWith("/BASIC.SYSTEM"));
  assert.ok(basic);
  assert.equal(mliFields(basic).actual, 0x2800);
  run("save", 0, 6);
  assert.equal(trace.writes.length, 8);
  assert.equal(hits.length, 0);
  assert.equal(trace.mli.history.find(c => c.command === 0xc4)?.result?.error, 0x46);
  const write = trace.mli.history.find(c => c.command === 0xcb)!;
  assert.equal(mliFields(write).actual, 11);
  assert.deepEqual(write.sample, [10, 8, 10, 0, 0xba, 54, 0xca, 55, 0, 0, 0]);
  const saved = await encodeApple2SavedState({ machine: "apple2-plus", name: "Mid-CLOSE", savedAt: new Date().toISOString(),
    diskName: "ProDOS.po", flash: false, state: session.snapshot(), mli: trace.mli.snapshot() });
  assert.equal(saved.state.hardware.disk.shifted?.length, 100);
  assert.equal(saved.mli?.active?.command, 0xcc);
  function close() {
    run("save", 6);
    const hit = hits.at(-1)!;
    assert.deepEqual([hit.driver, hit.record.before.pc, hit.index, hit.address, hit.value, hit.pending],
      ["ProDOS", 0xd5df, 31 * 16 + 3, 0x9604, 0xba, true]);
    assert.equal(trace.mli.history[0]?.result?.error, 0);
    assert.deepEqual([...trace.mli.files], []);
    const sectors = session.machine.disk.exportImage();
    assert.equal(hash(sectors), guide.apple2js);
    const answer = prodosCatalogue(sectors)!.files.find(item => item.path === path)!;
    assert.deepEqual([answer.type, answer.aux, answer.size, answer.key], ["BAS", 0x801, 11, 254]);
    assert.equal(prodosFileLocation(answer, 4)?.image, 0x1f304);
    const bytes = exportApple2Disk("Saved.po", sectors);
    assert.deepEqual([...bytes.slice(0x1fc00, 0x1fc0b)], write.sample);
    assert.equal(hash(bytes), guide.saved);
    return bytes;
  }
  const bytes = close(), completed = session.snapshot();
  const decoded = JSON.parse(JSON.stringify(saved)) as typeof saved;
  const restored = await prepareApple2SavedState(decoded, rom.image, media);
  session = follow(restored.session);
  trace.mli.reset(decoded.mli);
  assert.deepEqual(close(), bytes);
  assert.equal(hits.length, 2);
  assert.deepEqual(session.snapshot(), completed);
  const fresh = await readApple2Disk(file("Saved.po", new Uint8Array(bytes)), media.disk, "read-only");
  session = follow(createApple2Session(rom.image, { bootstrap, image: fresh.disk }));
  run("boot"); run("load");
  assert.equal(hits.length, 3);
  const read = hits[2]!;
  assert.deepEqual([read.driver, read.record.after.pc, read.address, read.value], ["ProDOS", 0xbe88, 0x805, 0xba]);
  assert.deepEqual(trace.mli.history.find(c => c.command === 0xca)?.result?.sample, write.sample);
  assert.deepEqual(session.snapshot().hardware.ram.slice(0x700, 0x702), [0xb4, 0xb2]);
});
