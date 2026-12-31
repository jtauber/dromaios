import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { Cpu6502 } from "../../src/components/cpus/generated/6502-cpu.js";
import { romImages } from "../../src/machines/generated/6502/apple2.js";
import { createApple2DiskTrace, type Apple2FileHit } from "../../site/interactive/apple2-disk-trace.js";
import { exportApple2Disk, readApple2Disk, readApple2Rom, type Apple2Media } from "../../site/interactive/apple2-media.js";
import { checkMliState, createApple2Mli, decodeMliStops, mliFields, mliServices } from "../../site/interactive/apple2-mli.js";
import { prodosBufferAddress, prodosCacheSource, prodosOpenFile, prodosTransferRanges } from "../../site/interactive/apple2-prodos-transfer.js";
import { encodeApple2SavedState, prepareApple2SavedState } from "../../site/interactive/apple2-saved-state.js";
import { createApple2Session } from "../../site/interactive/apple2-session.js";
import { prodosCatalogue, prodosFileLocation, prodosPosition } from "../../site/interactive/prodos-catalogue.js";
import { file, record, runSoftwareStep, softwareTour, type SoftwareGuide } from "./apple2-software-session.js";

const media: Apple2Media = record("src/machines/6502/apple2.md");
type ExportHashes = { saved: string; apple2js: string };
const guide: SoftwareGuide & ExportHashes & { original: string; binary: ExportHashes & { payload: string } } = record("docs/software/prodos-apple2.md");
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
  assert.throws(() => checkMliState({ ...saved, files: [...saved.files, ...saved.files] }));
  assert.throws(() => checkMliState({ ...saved, files: [{ ...saved.files[0]!, ref: 0 }] }));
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
  checkMliState(saved);
  assert.throws(() => checkMliState({ ...saved, history: [saved.active!] }));
  assert.throws(() => checkMliState({ ...saved, history: Array(65).fill(saved.history![0]) }));
  mli.reset({ ...saved, history: undefined }); // Older checkpoints have only the active call.
  assert.equal(mli.history.length, 0);
  mli.reset(saved);
  assert.equal(mli.active?.path, "/A/B");
  assert.deepEqual(mli.history.map(call => call.command), [0xc8]);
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
const native = { skip: !romPath || !image ? "Set APPLE2_ROM and APPLE2_PRODOS to the local Plus ROM and ProDOS 2.4.3 .po" : false };

async function laboratory(experiment: SoftwareGuide = guide, initial?: Uint8Array) {
  assert.ok(romPath && image);
  const rom = await readApple2Rom(file(romPath), romImages.firmware, media);
  const bootstrap = rom.bootstrap;
  assert.ok(bootstrap);
  const original = initial ? file("Random.po", new Uint8Array(initial)) : file(image);
  if (!initial) assert.equal(hash(new Uint8Array(await original.arrayBuffer())), guide.original);
  const { disk } = await readApple2Disk(original, media.disk, "writable-copy");
  const trace = createApple2DiskTrace();
  const hits: Apple2FileHit[] = [];
  const stops: string[] = [];
  function follow(session: ReturnType<typeof createApple2Session>) {
    trace.connect(session.machine, true);
    return { ...session, get pendingInput() { return session.pendingInput; }, step() {
      const record = session.step(), hit = trace.observe(session.machine, record);
      if (hit) hits.push(hit);
      if (trace.mli.reason) stops.push(trace.mli.reason);
      return record;
    } };
  }
  let session = follow(createApple2Session(rom.image, { bootstrap, image: disk }));
  const run = (name: string, start = 0, end?: number) => {
    const tour = softwareTour(name === "boot" ? guide : experiment, "prodos-" + name);
    for (const step of tour.steps.slice(start, end)) runSoftwareStep(session, tour, step);
  };
  async function restore(saved: Awaited<ReturnType<typeof encodeApple2SavedState>>) {
    const decoded = JSON.parse(JSON.stringify(saved)) as typeof saved;
    checkMliState(decoded.mli!);
    session = follow((await prepareApple2SavedState(decoded, rom.image, media)).session);
    trace.mli.reset(decoded.mli);
  }
  const coldBoot = async (bytes: Uint8Array, route = "boot") => {
    const fresh = await readApple2Disk(file("Saved.po", new Uint8Array(bytes)), media.disk, "read-only");
    session = follow(createApple2Session(rom.image, { bootstrap, image: fresh.disk }));
    run(route);
  };
  run("boot");
  const save = (name: string) => encodeApple2SavedState({ machine: "apple2-plus", name, savedAt: new Date().toISOString(),
    diskName: initial ? "Random.po" : "ProDOS.po", flash: false, state: session.snapshot(), mli: trace.mli.snapshot() });
  const exportImage = () => exportApple2Disk("Saved.po", session.machine.disk.exportImage());
  return { trace, hits, stops, run, save, restore, exportImage, coldBoot, get session() { return session; } };
}

type ProdosLab = Awaited<ReturnType<typeof laboratory>>;

test("native BASIC.SYSTEM saves ANSWER, resumes CLOSE and cold-boots the Apple2js-matched export", native, async () => {
  const lab = await laboratory(), path = "/PRODOS.2.4.3/ANSWER";
  const { trace, hits, run } = lab;
  trace.setPoints([{ name: path, offset: 4, direction: "write", enabled: true },
    { name: path, offset: 4, direction: "read", enabled: true } ]);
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
  const saved = await lab.save("Mid-CLOSE");
  assert.equal(saved.state.hardware.disk.shifted?.length, 100);
  assert.equal(saved.mli?.active?.command, 0xcc);
  function close() {
    run("save", 6);
    const hit = hits.at(-1)!;
    assert.deepEqual([hit.driver, hit.record.before.pc, hit.index, hit.address, hit.value, hit.pending],
      ["ProDOS", 0xd5df, 31 * 16 + 3, 0x9604, 0xba, true]);
    assert.equal(trace.mli.history[0]?.result?.error, 0);
    assert.deepEqual([...trace.mli.files], []);
    const sectors = lab.session.machine.disk.exportImage();
    assert.equal(hash(sectors), guide.apple2js);
    const answer = prodosCatalogue(sectors)!.files.find(item => item.path === path)!;
    assert.deepEqual([answer.type, answer.aux, answer.size, answer.key], ["BAS", 0x801, 11, 254]);
    assert.equal(prodosFileLocation(answer, 4)?.image, 0x1f304);
    const bytes = exportApple2Disk("Saved.po", sectors);
    assert.deepEqual([...bytes.slice(0x1fc00, 0x1fc0b)], write.sample);
    assert.equal(hash(bytes), guide.saved);
    return bytes;
  }
  const bytes = close(), completed = lab.session.snapshot();
  await lab.restore(saved);
  assert.deepEqual(close(), bytes);
  assert.equal(hits.length, 2);
  assert.deepEqual(lab.session.snapshot(), completed);
  await lab.coldBoot(bytes);
  run("load");
  assert.equal(hits.length, 3);
  const read = hits[2]!;
  assert.deepEqual([read.driver, read.record.after.pc, read.address, read.value], ["ProDOS", 0xbe88, 0x805, 0xba]);
  assert.deepEqual(trace.mli.history.find(c => c.command === 0xca)?.result?.sample, write.sample);
  assert.deepEqual(lab.session.snapshot().hardware.ram.slice(0x700, 0x702), [0xb4, 0xb2]);
});

test("BSAVE promotes a seedling during WRITE, then BLOAD and BRUN recover all three data blocks", native, async () => {
  const lab = await laboratory(), path = "/PRODOS.2.4.3/THREE.BLOCKS";
  const { trace, hits, run } = lab;
  trace.setPoints([{ name: path, offset: 512, direction: "write", enabled: true },
    { name: path, offset: 1024, direction: "write", enabled: true },
    { name: path, offset: 512, direction: "read", enabled: true }]);
  const payload = Uint8Array.from({ length: 1025 }, (_, i) => i % 2 ? 0xaa : 0x55);
  payload.set([0xad, 0, 0x62, 0x20, 0xed, 0xfd, 0xad, 0, 0x64, 0x20, 0xed, 0xfd, 0x4c, 0x8e, 0xfd]);
  payload[512] = 0xb4; payload[1024] = 0xb2;
  assert.equal(hash(payload), guide.binary.payload);
  const memory = () => Uint8Array.from(lab.session.snapshot().hardware.ram.slice(0x6000, 0x6401));
  run("binary");
  assert.deepEqual(memory(), payload);
  run("bsave", 0, 5);
  assert.equal(trace.writes.length, 14);
  assert.equal(hits.length, 0);
  const saved = await lab.save("Mid-BSAVE");
  assert.equal(saved.state.hardware.disk.shifted?.length, 100);
  assert.equal(saved.mli?.active?.command, 0xcb);

  function finish() {
    const { machine } = lab.session;
    const volume = prodosCatalogue(machine.disk.inspectMedium()!.snapshot())!;
    const open = trace.mli.flushing(0x9600)!;
    const live = prodosOpenFile(machine, volume, open)!;
    assert.deepEqual([open.path, open.mark, live.file.key, live.file.size], [path, 0, 254, 0]);
    assert.deepEqual([live.key, live.data, live.mark, live.eof, live.index], [255, 256, 512, 1025, 0x9800]);
    const call = trace.mli.active!;
    assert.deepEqual(call.input, [4, 1, 0, 0x60, 1, 4, 0, 0]);
    const pending = prodosTransferRanges(call, live.file, live);
    assert.deepEqual(pending.map(r => [r.block, r.indexRam]), [[254, 0x9800], [256, 0x9800], [undefined, undefined]]);
    run("bsave", 5, 7);
    const write = trace.mli.history[0]!;
    assert.equal(mliFields(write).actual, 1025);
    const observed = write.allocation!;
    assert.deepEqual([observed.storage, observed.key, observed.size, observed.open?.key, observed.open?.eof],
      ["Seedling", 254, 0, 255, 1025]);
    assert.deepEqual(observed.ranges.map(r => [r.block, r.pending, r.indexRam]),
      [[254, true, 0x9800], [256, true, 0x9800], [257, true, 0x9800]]);
    assert.deepEqual(observed.ranges[2]!.buffer, { address: 0x9600, bytes: [0xb2] });
    assert.equal(machine.ram.read(0x9600), 0xb2);
    assert.equal(machine.ram.read(0x9802), 1);
    assert.equal(machine.ram.read(0x9902), 1);
    assert.equal(hits.length, 1);
    run("bsave", 7);
    assert.deepEqual(hits.splice(0).map(h => [h.point.offset, h.index, h.value, h.address, h.pending, h.record.before.pc]),
      [[512, 32 * 16, 0xb4, 0x9600, true, 0xd5df], [1024, 32 * 16 + 13, 0xb2, 0x9600, true, 0xd5df]]);
    const sectors = machine.disk.exportImage(), bytes = exportApple2Disk("Three.po", sectors);
    assert.equal(hash(sectors), guide.binary.apple2js);
    assert.equal(hash(bytes), guide.binary.saved);
    const binary = prodosCatalogue(sectors)!.files.find(item => item.path === path)!;
    assert.deepEqual([binary.type, binary.aux, binary.storage, binary.key, binary.used, binary.size],
      ["BIN", 0x6000, "Sapling", 255, 4, 1025]);
    assert.deepEqual([...bytes.slice(0x1fe00, 0x1fe03), ...bytes.slice(0x1ff00, 0x1ff03)], [254, 0, 1, 0, 1, 1]);
    const ranges = prodosTransferRanges(write, binary);
    assert.deepEqual(ranges.map(r => [r.offset, r.address, r.length, r.block, r.index]), [
      [0, 0x6000, 512, 254, 255], [512, 0x6200, 512, 256, 255], [1024, 0x6400, 1, 257, 255],
    ]);
    for (const { block, length, offset } of ranges) {
      const start = block! * 512;
      assert.deepEqual(bytes.slice(start, start + length), payload.slice(offset, offset + length));
    }
    assert.equal(prodosFileLocation(binary, 1025), undefined);
    return bytes;
  }

  const bytes = finish(), completed = lab.session.snapshot();
  assert.equal(trace.writes.length, 30);
  await lab.restore(saved);
  assert.deepEqual(finish(), bytes);
  assert.equal(trace.writes.length, 16);
  assert.deepEqual(lab.session.snapshot(), completed);
  await lab.coldBoot(bytes);
  assert.notDeepEqual(memory(), payload);
  run("brun", 0, 2);
  assert.equal(mliFields(trace.mli.history[0]!).actual, 1025);
  assert.deepEqual(memory(), payload);
  run("brun", 2, 4);
  assert.equal(lab.session.machine.ram.read(0x6400), 0);
  run("brun", 4, 5);
  assert.deepEqual(memory(), payload);
  assert.deepEqual(hits.map(h => [h.address, h.value, h.record.after.pc]), [[0x6200, 0xb4, 0xbe88], [0x6200, 0xb4, 0xbe88]]);
  run("brun", 5, 7);
  const { pc, a } = lab.session.machine.cpu.snapshot();
  assert.deepEqual([pc, a], [0x6009, 0xb2]);
  run("brun", 7);
  assert.deepEqual(lab.session.snapshot().hardware.ram.slice(0x780, 0x782), [0xb4, 0xb2]);
});

test("direct MLI calls resume a split overwrite, seek past a sparse gap and reload both files", native, async t => {
  const random: SoftwareGuide & ExportHashes & { payload: string } = record("docs/software/prodos-random-access.md");
  const lab = await laboratory(random);
  const { trace, hits, run } = lab, { mli } = trace;
  const path = "/PRODOS.2.4.3/RANDOM.DATA", side = "/PRODOS.2.4.3/SIDE";
  const expected = new Uint8Array(2049);
  for (let i = 0; i < 1024; i++) expected[i] = i % 2 ? 0x55 : 0xaa;
  expected.set([65, 66, 67, 68], 510);
  expected[2048] = 33;
  assert.equal(hash(expected), random.payload);
  const marks = () => [...mli.files].map(f => [f.ref, f.path, f.mark]);
  const allocation = (pc: number) => mli.history.find(c => c.pc === pc)!.allocation!;
  function source(pc: number) {
    const captured = allocation(pc);
    const fill = prodosCacheSource(captured, captured.ranges[0]!)!;
    const caller = mli.fillCall(fill)!;
    assert.equal(caller.path, path);
    return [caller.pc, caller.command, fill.buffer, fill.block];
  }
  const memory = (start: number, length: number) => Uint8Array.from({ length }, (_, i) => lab.session.machine.ram.read(start + i));
  const stop = (offset: number, direction: "read" | "sector" | "write", name = path) => ({ name, offset, direction, enabled: true });

  run("random", 0, 7);
  assert.deepEqual(marks(), [[1, side, 2], [2, path, 514]]);
  assert.deepEqual(mli.history[0]?.result?.sample, [0xaa, 0x55, 0xaa, 0x55]);
  assert.deepEqual(source(0x4090), [0x407e, 0xce, 0x8400, 255]);
  trace.setPoints([stop(510, "write"), stop(512, "write"), stop(2048, "write"), stop(1024, "read"), stop(0, "write", side)]);
  run("random", 7, 9);
  assert.equal(trace.writes.length, 33);
  assert.equal(hits.length, 0);
  const saved = await lab.save("Mid-edit");
  assert.equal(saved.state.hardware.disk.shifted?.length, 100);

  function finish() {
    const { machine } = lab.session;
    const directory = () => prodosCatalogue(machine.disk.inspectMedium()!.snapshot())!;
    const volume = directory(), open = [...mli.files];
    assert.deepEqual(marks(), [[1, side, 2], [2, path, 510]]);
    assert.equal(mli.flushing(0x8000), undefined);
    assert.equal(mli.flushing(0x8400)?.ref, 2);
    const live = open.map(f => prodosOpenFile(machine, volume, f)!);
    assert.deepEqual(live.map(f => [f.record, f.key, f.mark, f.eof]), [[0xd800, 254, 2, 2], [0xd820, 256, 510, 1024]]);
    const write = mli.active!;
    assert.deepEqual([write.pc, write.command, write.sample], [0x40a2, 0xcb, [65, 66, 67, 68]]);
    assert.deepEqual(prodosTransferRanges(write, live[1]!.file, live[1]).map(r => [r.block, r.address, r.length]),
      [[255, 0x6902, 2], [257, 0x6904, 2]]);
    run("random", 9, 12);
    assert.deepEqual(marks(), [[1, side, 2], [2, path, 514]]);
    const partial = exportApple2Disk("Partial.po", machine.disk.exportImage());
    assert.deepEqual([...partial.slice(0x1fffe, 0x20000)], [65, 66]);
    assert.deepEqual([...partial.slice(0x20200, 0x20202)], [0xaa, 0x55]);
    assert.deepEqual([...memory(0x8400, 2)], [67, 68]);
    const overwrite = allocation(0x40a2);
    assert.equal([...mli.files].find(f => f.path === path)?.fill, undefined);
    assert.deepEqual([overwrite.storage, overwrite.key, overwrite.size, overwrite.open],
      ["Sapling", 256, 1024, { key: 256, mark: 514, eof: 1024, index: 0x8600 }]);
    assert.deepEqual(overwrite.ranges, [
      { offset: 510, length: 2, address: 0x6902, block: 255, index: 256, disk: [65, 66] },
      { offset: 512, length: 2, address: 0x6904, block: 257, index: 256, disk: [0xaa, 0x55],
        buffer: { address: 0x8400, bytes: [67, 68] } },
    ]);
    run("random", 12);
    assert.deepEqual([...exportApple2Disk("Flushed.po", machine.disk.exportImage()).slice(0x20200, 0x20202)], [67, 68]);
    assert.deepEqual(allocation(0x40a2).ranges[1]!.disk, [0xaa, 0x55]);
    assert.deepEqual(hits.splice(0).map(h => [h.point.offset, h.address, h.value, h.record.after.pc]),
      [[510, 0x85fe, 65, 0xd5e2], [512, 0x8400, 67, 0xd5e2]]);
    run("sparse", 0, 1);
    const rejected = mli.history[0]!;
    assert.deepEqual([rejected.command, mliFields(rejected).position, rejected.result?.error], [0xce, 2048, 0x4d]);
    assert.deepEqual(marks(), [[1, side, 2], [2, path, 514]]);
    run("sparse", 1, 4);
    assert.deepEqual(marks(), [[1, side, 2], [2, path, 2048]]);
    assert.equal(mli.history[0]?.result?.error, 0);
    run("sparse", 4, 6);
    assert.equal(directory().files.find(f => f.path === path)?.size, 1024);
    assert.equal(mli.flushing(0x8400)?.eof, 2049);
    const pending = allocation(0x40f6);
    assert.deepEqual([pending.size, pending.open?.eof, pending.ranges[0]?.block, pending.ranges[0]?.pending,
      pending.ranges[0]?.buffer], [1024, 2049, 258, true, { address: 0x8400, bytes: [33] }]);
    run("sparse", 6, 8);
    const [tail, hole] = hits.splice(0);
    assert.deepEqual([tail?.address, tail?.value, tail?.pending], [0x8400, 33, true]);
    assert.deepEqual([hole?.address, hole?.value, hole?.index, hole?.sparsePointer], [0x7204, 0, undefined, 0x20002]);
    const read = mli.history[0]!, binary = directory().files.find(f => f.path === path)!;
    assert.deepEqual([binary.key, binary.used, binary.size], [256, 4, 2049]);
    assert.equal(allocation(0x4108).size, 2049);
    assert.deepEqual(read.allocation!.ranges.map(r => [r.block, r.sparse, r.disk?.length]), [
      [255, undefined, 4], [257, undefined, 8], [undefined, true, undefined], [undefined, true, undefined], [258, undefined, 1],
    ]);
    assert.deepEqual(read.allocation!.ranges.map(r => r.delivery), [
      { kind: "cache", source: 0x85fc }, { kind: "sector", source: 0x7004 },
      { kind: "zero" }, { kind: "zero" }, { kind: "sector", source: 0x8400 },
    ]);
    assert.deepEqual(source(0x411a), [0x4111, 0xce, 0x8400, 255]);
    // Block 257 went directly to the caller. Only 258 filled the cache.
    assert.equal(read.allocation!.cache!.fill!.block, 258);
    assert.deepEqual([read.mark, mliFields(read).count, mliFields(read).actual], [508, 1552, 1541]);
    assert.deepEqual(prodosTransferRanges(read, binary).map(r => [r.address, r.length, r.sparse ? "hole" : r.block]), [
      [0x7000, 4, 255], [0x7004, 512, 257], [0x7204, 512, "hole"], [0x7404, 512, "hole"], [0x7604, 1, 258],
    ]);
    assert.deepEqual(memory(0x7000, 1541), expected.slice(508));
    assert.deepEqual(memory(0x7605, 11), new Uint8Array(11).fill(0xee));
    run("sparse", 8, 9);
    assert.deepEqual(marks(), [[1, side, 2]]);
    run("sparse", 9);
    assert.deepEqual(marks(), []);
    assert.deepEqual(allocation(0x40a2).ranges[1]!.buffer?.bytes, [67, 68]);
    assert.equal(allocation(0x40f6).size, 1024);
    assert.deepEqual(hits.splice(0).map(h => [h.point.name, h.address, h.value]), [[side, 0x8000, 79]]);
    const sectors = machine.disk.exportImage(), bytes = exportApple2Disk("Random.po", sectors);
    assert.equal(hash(sectors), random.apple2js);
    assert.equal(hash(bytes), random.saved);
    assert.deepEqual([...bytes.slice(0x20000, 0x20005)], [255, 1, 0, 0, 2]);
    assert.deepEqual([...bytes.slice(0x20100, 0x20105)], [0, 1, 0, 0, 1]);
    return bytes;
  }

  const bytes = finish(), completed = lab.session.snapshot();
  const history = JSON.stringify(mli.history);
  checkMliState(mli.snapshot()!);
  assert.equal(trace.writes.length, 60);
  await lab.restore(saved);
  assert.ok(mli.history.some(c => c.pc === 0x4090 && c.allocation?.ranges.length === 2));
  assert.ok(!mli.history.some(c => c.pc === 0x40a2));
  assert.deepEqual(finish(), bytes);
  assert.equal(JSON.stringify(mli.history), history);
  assert.equal(trace.writes.length, 27);
  assert.deepEqual(lab.session.snapshot(), completed);
  await lab.coldBoot(bytes);
  run("reread", 0, 4);
  assert.deepEqual(memory(0x6000, 2050), new Uint8Array(2050).fill(0xee));
  run("reread", 4);
  assert.deepEqual(memory(0x6000, 2049), expected);
  assert.equal(lab.session.machine.ram.read(0x6801), 0xee);
  assert.deepEqual([...memory(0x6900, 2)], [79, 75]);
  assert.deepEqual(hits.splice(0).map(h => [h.address, h.value, h.sparsePointer]), [[0x6400, 0, 0x20002]]);

  // The same C is delivered twice by READ. Only the first call needs the drive.
  await lab.coldBoot(bytes);
  run("cache", 0, 3);
  const opened = allocation(0x4300).cache!.fill!;
  assert.deepEqual([opened.command, opened.pc, opened.block, opened.buffer], [0xc8, 0x4300, 255, 0x8400]);
  assert.equal(allocation(0x4321).cache!.fill, undefined);
  trace.rwts.clear();
  trace.setPoints([stop(512, "sector"), stop(768, "sector"), stop(512, "read"), stop(1024, "sector"), stop(1024, "read")]);
  run("cache", 3, 4);
  assert.deepEqual(hits.splice(0).map(h => [h.point.direction, h.record.before.pc, h.record.after.pc, h.index, h.address, h.value]),
    [["sector", 0xd0f3, 0xd024, 525, 0x8400, 67]]);
  assert.deepEqual([...memory(0x7000, 4)], [65, 66, 0xee, 0xee]);
  const half = await lab.save("Half a block");
  assert.deepEqual(half.mli!.read, { buffer: 0x8400, cached: 255, sectors: [{ index: 525, buffer: 0x8400 }],
    copies: [{ source: 0x85fe, address: 0x7000, length: 2, sectorCount: 0 }] });
  const read = half.mli!.read!;
  assert.deepEqual(half.mli!.files[0]!.fill, opened);
  for (const change of [{ buffer: 0x8000 }, { block: 280 }, { ticks: -1 }, { command: 0xcb }]) {
    const file = { ...half.mli!.files[0]!, fill: { ...opened, ...change } };
    assert.throws(() => checkMliState({ ...half.mli!, files: [file] }), /Invalid ProDOS/);
  }
  for (const change of [{ buffer: 0x8000 }, { sectors: [{ index: 560, buffer: 0x8400 }] },
    { load: { source: 0x8600, value: 67 } }, { copies: [{ ...read.copies[0]!, sectorCount: 2 }] }]) {
    assert.throws(() => checkMliState({ ...half.mli!, read: { ...read, ...change } }), /Invalid ProDOS/);
  }
  function repeat() {
    run("cache", 4, 5);
    const sectors = trace.rwts.reads.length;
    assert.deepEqual(hits.splice(0).map(h => [h.point.direction, h.record.before.pc, h.record.after.pc, h.index, h.address]),
      [["sector", 0xd0f3, 0xd02e, 524, 0x8500]]);
    assert.deepEqual([...memory(0x7002, 2)], [0xee, 0xee]);
    run("cache", 5, 7);
    assert.deepEqual(source(0x432a), [0x4300, 0xc8, 0x8400, 255]);
    assert.deepEqual(source(0x433c), [0x432a, 0xca, 0x8400, 257]);
    const filled = allocation(0x432a).cache!.fill!;
    assert.deepEqual(allocation(0x4333).cache, { previous: filled });
    assert.deepEqual(hits.map(hit => hit.cacheSource), [undefined, filled]);
    run("cache", 7, 8);
    assert.deepEqual(allocation(0x4345).cache, { previous: filled, zeroed: true });
    assert.equal(allocation(0x434e).cache, undefined);
    const file = [...mli.files][0]!, { machine } = lab.session;
    assert.equal(file.fill, undefined);
    const live = prodosOpenFile(machine, prodosCatalogue(machine.disk.inspectMedium()!.snapshot())!, file)!;
    assert.equal(live.data, 257); // The record still names the displaced block.
    assert.equal(prodosBufferAddress(live, 257, 512), undefined);
    run("cache", 8);
    assert.equal(trace.rwts.reads.length, sectors);
    assert.deepEqual(hits.splice(0).map(h => [h.point.direction, h.record.before.pc, h.record.after.pc, h.address, h.value, h.delivery]), [
      ["read", 0xbfb6, 0x4330, 0x7002, 67, { kind: "sector", source: 0x8400 }],
      ["read", 0xbfb6, 0x4342, 0x7004, 67, { kind: "cache", source: 0x8400 }],
      ["read", 0xbfb6, 0x4354, 0x7006, 0, { kind: "zero" }],
    ]);
    assert.deepEqual(mli.history.find(c => c.pc === 0x432a)!.allocation!.ranges[0]!.delivery, { kind: "cache", source: 0x85fe });
    assert.deepEqual([...memory(0x7000, 9)], [65, 66, 67, 68, 67, 68, 0, 0, 0xee]);
    assert.deepEqual(exportApple2Disk("Random.po", lab.session.machine.disk.exportImage()), bytes);
    checkMliState(mli.snapshot()!);
    return { session: lab.session.snapshot(), calls: JSON.stringify(mli.history) };
  }
  const first = repeat();
  assert.equal(trace.rwts.reads.length, 2);
  await lab.restore(half);
  assert.deepEqual(repeat(), first);
  assert.equal(trace.rwts.reads.length, 1);
  await t.test("replace RANDOM.DATA and cold-boot each distinct deletion and creation image", () => verifyReplacement(bytes));
});

async function verifyReplacement(original: Uint8Array) {
  const guide: SoftwareGuide & { saved: string; deletion: DeletionImage[]; creation: CreationImage[] } = record("docs/software/prodos-replacement.md");
  const lab = await laboratory(guide, original);
  const { trace, stops, run, save, exportImage: disk } = lab, { mli } = trace;
  const volume = "/PRODOS.2.4.3", path = volume + "/RANDOM.DATA";
  run("replace", 0, 3);
  const ready = await save("Before replacement");
  mli.setPoints([{ phase: "filename", path, enabled: true }, { phase: "block", volume, block: 257, enabled: true }]);
  await lab.restore(ready);
  run("replace", 3, 4);
  assert.equal(mli.event?.result?.error, 0x47);
  assert.equal(mli.event?.newPath, path);
  assert.equal(mli.event?.changes, undefined);
  assert.equal(trace.writeNumber, 0);
  run("replace", 4, 6);
  const published = await save("Replacement published");
  run("replace", 6, 7);
  assert.equal(stops.length, 2);
  assert.match(stops[0]!, /Watch filename.*RANDOM.DATA.*key 256.*OLD.DATA.*Watch block 257.*OLD.DATA.*443F$/);
  assert.match(stops[1]!, /Watch filename.*NEW.DATA.*RANDOM.DATA.*key 259.*4448$/);
  const half = await save("Deleting OLD.DATA");
  assert.equal(half.state.hardware.disk.shifted?.length, 100);
  assert.equal(half.mli!.active?.command, 0xc1);
  assert.deepEqual(half.mli!.active?.writes?.map(w => w.role), ["Index", "Index", "Index", "Index", "Bitmap", "Bitmap"]);
  assert.deepEqual(half.mli!.layout!.blocks[257], { path: volume + "/OLD.DATA", role: "Data", offset: 512 });
  assert.ok(disk()[6 * 512 + 32]! & 0x40); // Bitmap already free, directory sector still in flight.
  assert.throws(() => checkMliState({ ...half.mli!, layout: { ...half.mli!.layout!, blocks: [] } }));
  function finish() {
    stops.length = 0;
    run("replace", 7, 8);
    assert.deepEqual(mli.event!.writes!.map(w => w.number), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(mli.event!.changes!.blocks.map(b => [b.block, b.after]), [[255, null], [256, null], [257, null], [258, null]]);
    assert.deepEqual([...disk().slice(257 * 512, 257 * 512 + 2)], [67, 68]);
    run("replace", 8, 10);
    assert.deepEqual(mli.event!.writes!.filter(w => w.role === "Index").map(w => w.buffer), [0x8600, 0x8700]);
    assert.deepEqual([...disk().slice(257 * 512, 257 * 512 + 2)], [165, 90]);
    run("replace", 10);
    assert.equal(stops.length, 3);
    assert.match(stops[0]!, /Watch block 257.*OLD.DATA.*free.*DESTROY.*4451$/);
    assert.match(stops[1]!, /Watch block 257.*free → reserved.*WRITE.*4475$/);
    assert.match(stops[2]!, /Watch block 257.*reserved → .*REUSE.DATA.*0200.*CLOSE.*447E$/);
    const catalogue = prodosCatalogue(lab.session.machine.disk.inspectMedium()!.snapshot())!;
    assert.deepEqual(catalogue.warnings, []);
    assert.equal(catalogue.fileAtPath(volume + "/OLD.DATA"), undefined);
    assert.equal(catalogue.fileAtPath(volume + "/NEW.DATA"), undefined);
    const replacement = catalogue.fileAtPath(path)!, reused = catalogue.fileAtPath(volume + "/REUSE.DATA")!;
    assert.deepEqual([replacement.entryBlock, replacement.entryOffset, replacement.key, replacement.size], [3, 0x115, 259, 4]);
    assert.deepEqual([reused.entryBlock, reused.entryOffset, reused.key, reused.size], [3, 0xee, 256, 1025]);
    assert.deepEqual(reused.blocks.map(b => b.block), [256, 255, 257, 258]);
    checkMliState(mli.snapshot()!);
    return { state: lab.session.snapshot(), history: JSON.stringify(mli.history), bytes: disk() };
  }
  const result = finish();
  assert.equal(hash(result.bytes), guide.saved);
  await lab.restore(half);
  assert.deepEqual(finish(), result);
  assert.equal(trace.writeNumber, 32);
  await lab.coldBoot(result.bytes);
  run("reopen");
  const memory = (start: number, length: number) => Array.from({ length }, (_, i) => lab.session.machine.ram.read(start + i));
  assert.deepEqual(memory(0x6000, 4), [78, 69, 87, 33]);
  assert.deepEqual(memory(0x7000, 1025), [...Array.from({ length: 1024 }, (_, i) => i % 2 ? 0x5a : 0xa5), 33]);
  assert.deepEqual(memory(0x6900, 2), [79, 75]);
  assert.deepEqual(disk(), result.bytes);
  await lab.restore(published);
  await interruptDeletion(lab, guide.deletion, original);
  mli.setPoints([]);
  await lab.restore(half);
  run("replace", 7, 8);
  await interruptCreation(lab, guide.creation, result.bytes);
}

type DeletionImage = { write: number; sha256: string };

async function interruptDeletion(lab: ProdosLab, expected: DeletionImage[], original: Uint8Array) {
  const { trace, session, stops, exportImage } = lab, { mli } = trace;
  const images = new Map<number, Uint8Array>();
  mli.setPoints([{ phase: "write", command: 0xc1, path: "OLD.DATA", changedOnly: true, enabled: true }]);
  stops.length = 0;
  for (let i = 0; i < 6_000_000 && trace.writeNumber < 10; i++) {
    const record = session.step();
    if (!mli.reason) continue;
    const write = mli.active!.writes!.at(-1)!;
    assert.equal(write.number, trace.writeNumber);
    assert.equal(write.ticks, session.machine.clock.ticks);
    assert.deepEqual([record.before.pc, record.after.pc], [0xd5df, 0xd5e2]);
    assert.equal(mli.writer(trace.writes.at(-1)!.prodos!), mli.active);
    assert.ok(session.machine.disk.inspect().motor);
    images.set(write.number, exportImage());
  }
  assert.equal(trace.writeNumber, 10);
  assert.deepEqual([...images.keys()], [1, 2, 3, 4, 5, 7, 9]);
  assert.deepEqual(expected.map(row => row.write), [...images.keys()]);
  assert.equal(stops.length, images.size);
  for (const { write, sha256 } of expected) assert.equal(hash(images.get(write)!), sha256);
  assert.deepEqual(exportImage(), images.get(9));
  const writes = mli.active!.writes!;
  assert.deepEqual(writes.map(w => [w.role, w.buffer, w.changed]), [
    ["Index", 0xdc00, 1], ["Index", 0xdd00, 1], ["Index", 0xdc00, 1], ["Index", 0xdd00, 1],
    ["Bitmap", 0xda00, 2], ["Bitmap", 0xdb00, 0], ["Directory", 0xdc00, 1], ["Directory", 0xdd00, 0],
    ["Directory", 0xdc00, 1], ["Directory", 0xdd00, 0],
  ]);
  assert.deepEqual(writes[4]!.sample, [{ offset: 31, before: 0, after: 1 }, { offset: 32, before: 15, after: 239 }]);
  assert.deepEqual(writes[6]!.sample, [{ offset: 238, before: 40, after: 0 }]);
  assert.deepEqual(writes[8]!.sample, [{ offset: 37, before: 20, after: 19 }]);
  lab.run("replace", 7, 8);
  assert.equal(mli.writer(writes[0]!), mli.event);
  for (const [number, bytes] of images) {
    const failure = number === 7;
    await lab.coldBoot(bytes, failure ? "count" : "boot");
    const { machine } = lab.session;
    const ram = (at: number, length: number) => Uint8Array.from({ length }, (_, i) => machine.ram.read(at + i));
    const file = (name: string) => mli.history.find(c => c.result?.error && c.path.endsWith("/" + name));
    assert.deepEqual([...bytes.slice(259 * 512, 259 * 512 + 4)], [78, 69, 87, 33]);
    assert.deepEqual([...bytes.slice(254 * 512, 254 * 512 + 2)], [79, 75]);
    if (failure) {
      assert.equal(file("ATINIT")?.result?.error, 0x51);
      assert.equal(String.fromCharCode(...ram(0x7a9, 26).map(b => b & 127)), "Unable to load ATInit file");
      assert.equal(lab.session.step().after.pc, 0x084c);
    } else {
      lab.run("survivors");
      assert.deepEqual([...ram(0x6000, 4)], [78, 69, 87, 33]);
      assert.deepEqual([...ram(0x6900, 2)], [79, 75]);
      const error = file("OLD.DATA");
      if (number <= 3) {
        const read = mli.history.find(c => c.command === 0xca && c.path.endsWith("/OLD.DATA"))!;
        assert.deepEqual(read.result!.output.slice(6), [number === 1 ? 1 : 0, 8]);
        assert.equal(read.result!.error, number === 1 ? 0 : 0x27);
        const delivered = new Uint8Array(number === 1 ? 2049 : 2048);
        if (number !== 3) delivered.set(original.slice(255 * 512, 256 * 512));
        delivered.set(original.slice(257 * 512, 258 * 512), 512);
        if (number === 1) delivered[2048] = 67; // Pointer 4 repeats block 257.
        assert.deepEqual(ram(0x7000, delivered.length), delivered);
      } else {
        assert.deepEqual([error?.command, error?.result?.error], number === 9 ? [0xc4, 0x46] : [0xc8, 0x27]);
        assert.ok(!mli.history.some(c => c.command === 0xca && c.path.endsWith("/OLD.DATA")));
      }
    }
    assert.deepEqual(exportImage(), bytes);
  }
}

type CreationImage = {
  call: "CREATE" | "WRITE" | "CLOSE";
  write: number;
  boot: "missing" | "count" | "empty" | "restart" | "complete";
  sha256: string;
};

async function interruptCreation(lab: ProdosLab, expected: CreationImage[], completed: Uint8Array) {
  const { trace, exportImage } = lab, { mli } = trace;
  mli.setPoints([{ phase: "write", path: "REUSE.DATA", changedOnly: true, enabled: true }]);
  function nextChange() {
    for (let i = 0; i < 6_000_000; i++) {
      const step = lab.session.step();
      if (!mli.reason) continue;
      assert.deepEqual([step.before.pc, step.after.pc], [0xd5df, 0xd5e2]);
      return mli.active!;
    }
    assert.fail("Missed a changed sector of REUSE.DATA");
  }

  const images: Uint8Array[] = [];
  let between: Awaited<ReturnType<typeof lab.save>> | undefined;
  for (const { call, write, boot, sha256 } of expected) {
    const active = nextChange(), sector = active.writes!.at(-1)!;
    assert.deepEqual([mliServices[active.command]![0], sector.number], [call, write]);
    const bytes = exportImage();
    assert.equal(hash(bytes), sha256, `${call} #${write}`);
    images.push(bytes);
    if (boot === "restart") between = await lab.save("Between key bytes");
  }
  assert.equal(new Set(images.map(hash)).size, 19);
  assert.deepEqual(images.at(-1), completed);
  lab.run("replace", 10, 11);
  assert.deepEqual(exportImage(), completed);

  // Both halves of every block, including all nine identical rewrites.
  const calls = mli.history.slice(0, 4).reverse();
  assert.deepEqual(calls.map(c => c.pc), [0x4454, 0x445d, 0x446f, 0x4478]);
  const writes = calls.flatMap(c => c.writes ?? []);
  const blocks = ["Data 255", "Directory 3", "Directory 2", "Bitmap 6",
    "Data 255", "Bitmap 6", "Index 256", "Data 257", "Bitmap 6",
    "Data 258", "Bitmap 6", "Index 256", "Directory 3", "Directory 2"];
  assert.deepEqual(writes.map(w => {
    const { block, offset } = prodosPosition(w.index, 0);
    return [`${w.role} ${block}`, offset];
  }), blocks.flatMap(b => [[b, 0], [b, 256]]));
  assert.equal(writes.filter(w => !w.changed).length, 9);
  assert.deepEqual(writes.slice(18, 20).map(w => w.changed), [0, 0]);

  assert.ok(between);
  await lab.restore(between);
  assert.deepEqual([...exportImage().slice(0x6ff, 0x701)], [0, 0]);
  assert.deepEqual(nextChange().writes, calls[3]!.writes!.slice(0, 8));
  assert.deepEqual(exportImage(), completed);
  mli.setPoints([]);
  for (const [i, image] of images.entries()) await bootCreation(lab, image, expected[i]!.boot);
}

async function bootCreation(lab: ProdosLab, image: Uint8Array, outcome: CreationImage["boot"]) {
  const { mli } = lab.trace;
  await lab.coldBoot(image, outcome === "count" ? "short" : "boot");
  const { machine } = lab.session;
  const bytes = (at: number, length: number) => Array.from({ length }, (_, i) => machine.ram.read(at + i));
  if (outcome === "count") {
    assert.equal(mli.history.find(c => c.path.endsWith("/ATINIT"))?.result?.error, 0x51);
    assert.equal(lab.session.step().after.pc, 0x084c);
  } else {
    lab.run("survivors", 0, 2);
    assert.deepEqual(bytes(0x6000, 4), [78, 69, 87, 33]);
    assert.deepEqual(bytes(0x6900, 2), [79, 75]);
    const before = bytes(0x7000, 1025);
    const path = "/PRODOS.2.4.3/REUSE.DATA";
    if (outcome === "restart") {
      lab.run("zero", 0, 1);
      for (const i of [0xcff, 0xd00, 0x80c, 0x80d]) assert.equal(machine.bank1.read(i), 0);
      lab.run("zero", 1, 2);
      assert.equal(machine.cpu.snapshot().y, 12);
      lab.run("zero", 2);
      assert.equal(lab.session.step().after.pc, 0xe00a);
      assert.equal(mli.active?.command, 0xc8);
      assert.equal(mli.active.path, path);
    } else lab.run("probe");

    const calls = mli.history.filter(c => c.path === path).reverse();
    assert.equal(calls[0]?.command, 0xc4);
    assert.equal(calls[0].result?.error, outcome === "missing" ? 0x46 : 0);
    if (outcome === "missing" || outcome === "restart") {
      assert.equal(calls.length, 1);
    } else {
      const length = outcome === "complete" ? 1025 : 0;
      const eof = calls.find(c => c.command === 0xd1)!, read = calls.find(c => c.command === 0xca)!;
      assert.equal(mliFields(eof).position, length);
      assert.equal(read.result!.error, length ? 0 : 0x4c);
      assert.deepEqual(read.result!.output.slice(6), [length & 255, length >> 8]);
    }
    const payload = [...Array.from({ length: 1024 }, (_, i) => i % 2 ? 0x5a : 0xa5), 33];
    assert.deepEqual(bytes(0x7000, 1025), outcome === "complete" ? payload : before);
  }
  assert.deepEqual(lab.exportImage(), image);
}
