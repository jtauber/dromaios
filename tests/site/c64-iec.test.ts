import assert from "node:assert/strict";
import { test } from "node:test";
import { D64, d64Size, sectorOffset } from "../../src/machines/6502/commodore-1541/disk.js";
import { romImages } from "../../src/machines/generated/6502/commodore-1541.js";
import { RomImage } from "../../src/machines/rom-image.js";
import { IecMonitor, iecCommand, type IecSample } from "../../site/interactive/c64-iec.js";
import { fileByte, inspectD64 } from "../../site/interactive/c64-files.js";
import { decodeIecStops, iecByteStop, matchesIec } from "../../site/interactive/c64-iec-stops.js";
import { createC64Session } from "../../site/interactive/c64-session.js";
import { firmware } from "../helpers/c64-firmware.js";

// Generate physical levels only. No value, direction or byte boundaries
// are communicated to the decoder except through changes on the wires.
function cable(monitor = new IecMonitor(7, 0), timestamp?: number) {
  let clock = 0, atn = 4;
  function change(source: IecSample[1], pair: number) {
    monitor.change(timestamp ?? ++clock, source, atn | pair);
  }
  function attention(asserted: boolean) {
    atn = asserted ? 0 : 4;
    change("c64", 0);
  }
  function send(source: IecSample[1], value: number, last = false, bits = 8) {
    const listener = source === "c64" ? "drive" : "c64";
    change(source, 2);
    change(listener, 3);
    if (last) {
      change(listener, 2);
      change(listener, 3);
    }
    change(source, 1);
    for (let i = 0; i < bits; i++) {
      const bit = value >> i & 1;
      change(source, bit);
      change(source, bit | 2);
      change(source, bit);
      change(source, 1);
    }
    if (bits === 8) change(listener, 0);
  }
  function talk() {
    attention(true);
    send("c64", 0x48);
    send("c64", 0x60);
    attention(false);
  }
  return { monitor, attention, send, talk, change };
}

test("IEC separates command, filename and data, counts only rising bit clocks and waits for ACK", () => {
  const { monitor, attention, send, talk } = cable();
  attention(true);
  send("c64", 0x28);
  send("c64", 0xf0);
  attention(false);
  send("c64", 65, true);
  attention(true);
  send("c64", 0x3f);
  talk();
  send("drive", 0xa6);
  send("drive", 0xff, true);
  const bytes = monitor.edges.flatMap(edge => edge.byte ?? []);
  assert.deepEqual(bytes.map(b => b.value), [0x28, 0xf0, 65, 0x3f, 0x48, 0x60, 0xa6, 0xff]);
  assert.deepEqual(bytes.filter(b => b.direction === "command").map(b => iecCommand(b.value)),
    ["LISTEN 8", "OPEN 0", "UNLISTEN", "TALK 8", "Channel 0"]);
  assert.deepEqual(bytes.slice(-2).map(b => [b.name, b.channel, b.offset, b.eoi]), [["A", 0, 0, false], ["A", 0, 1, true]]);
  assert.deepEqual(bytes.filter(b => b.eoi).map(b => b.value), [65, 255]);
  const bits = monitor.edges.filter(e => e.bit?.name === "A" && e.bit.offset === 0);
  assert.deepEqual(bits.map(e => e.lines & 1), [0, 1, 1, 0, 0, 1, 0, 1]);
  const stop = iecByteStop(bytes.at(-2)!);
  assert.ok(bits.every(edge => !matchesIec(stop, edge)));
  assert.equal(monitor.edges.filter(e => matchesIec(stop, e)).length, 1);
  assert.ok(matchesIec(iecByteStop(bytes.at(-2)!, 4), bits[3]!));
  assert.ok(matchesIec({ kind: "edge", wire: "CLK", high: true }, bits[3]!));
  assert.ok(!matchesIec({ kind: "edge", wire: "DATA", high: false }, bits[3]!));
  assert.ok(!matchesIec({ ...stop, name: "B" }, monitor.edges.find(e => e.byte?.name === "A")!));
});

test("attention abandons a partial byte and unaddressed traffic stays visible as signals", () => {
  const { monitor, talk, send, attention } = cable();
  talk();
  send("drive", 0xff, false, 4);
  assert.equal(monitor.state.bits, 4);
  attention(true);
  send("c64", 0x5f);
  attention(false);
  send("drive", 0xff);
  assert.equal(monitor.state.bits, 0);
  assert.deepEqual(monitor.edges.flatMap(edge => edge.byte?.value ?? []), [0x48, 0x60, 0x5f]);
  assert.equal(monitor.edges.at(-1)!.lines, 4);
});

test("IEC history stays bounded and replays across rollover in the middle of any handshake", () => {
  const { monitor, talk, send, attention } = cable();
  attention(true);
  send("c64", 0x28); send("c64", 0xf0);
  attention(false);
  send("c64", 65, true);
  talk();
  for (let i = 0; i < 256; i++) send("drive", i);
  assert.ok(monitor.edges.length <= 4096);
  assert.ok(monitor.edges[0]!.clock > 1);
  assert.equal(monitor.state.offset, 256);
  const saved = monitor.snapshot();
  const clock = saved.samples.at(-1)![0];
  const replay = new IecMonitor(monitor.state.lines, clock, JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(replay.edges, monitor.edges);
  assert.deepEqual(replay.state, monitor.state);
  assert.equal(replay.fileEdge("A", 255)?.byte?.value, 255);
  assert.equal(replay.fileEdge("A", 0), undefined);
  const legacy = new IecMonitor(4, clock, { initial: saved.initial, samples: saved.samples });
  assert.deepEqual(legacy.edges, monitor.edges);
  assert.equal(legacy.fileEdge("A", 255), undefined);
  for (const fileStart of [-1, 0.5, saved.samples.length]) {
    assert.throws(() => new IecMonitor(4, clock, { ...saved, fileStart }), /history/);
  }
  assert.throws(() => new IecMonitor(7, clock, saved), /levels/);
  assert.throws(() => new IecMonitor(4, clock - 1, saved), /transition/);
  assert.throws(() => new IecMonitor(4, clock, { ...saved, initial: { ...saved.initial, bits: 9 } }), /history/);
  assert.throws(() => new IecMonitor(4, clock, { ...saved, samples: [[clock, "c64", 8]] }), /transition/);
});

test("saved IEC stop preferences reject invalid directions, levels, offsets, bits and bytes", () => {
  const byte = { kind: "byte", enabled: true, direction: "receive", value: 1, offset: 25, name: "VIC" };
  const bit = { kind: "bit", enabled: true, direction: "send", bits: 4 };
  const edge = { kind: "edge", enabled: false, wire: "DATA", high: true };
  assert.deepEqual(decodeIecStops("broken"), []);
  assert.deepEqual(decodeIecStops(JSON.stringify([byte, bit, edge, null, {}, { ...byte, direction: "other" },
    { ...byte, offset: -1 }, { ...byte, value: 256 }, { ...bit, bits: 0 }, { ...bit, bits: 9 },
    { ...edge, wire: "ATNA" }, { ...edge, high: 1 }])), [byte, bit, edge]);
});

function disk(value: number) {
  const bytes = new Uint8Array(d64Size), slot = sectorOffset(18, 1) + 2;
  bytes.set([18, 1, 65], sectorOffset(18, 0));
  bytes.set([0, 255, 0x82, 17, 0, 80], slot - 2);
  bytes.fill(0xa0, slot + 4, slot + 19);
  bytes[slot + 28] = 1;
  bytes.set([0, 4, 0, 0x40, value], sectorOffset(17, 0));
  return new D64(bytes, "same.d64");
}

test("Watch LOAD needs the 1541 read, IEC acknowledgement and LOAD store on the same disk", async () => {
  const code = new Uint8Array(0x4000);
  code.set([0xad, 4, 4, 0x4c, 0x54, 0xd1], 0x1151); // Read $0404 once and loop.
  code.set([0x51, 0xd1], 0x3ffc);
  const drive = await RomImage.verify(code, romImages.dos, async () => romImages.dos.sha256);
  const roms = { ...firmware, drive };
  function receive(options: { corrupt?: boolean; byte?: number; unrelated?: boolean } = {}) {
    const session = createC64Session(roms), { bus } = session, unit = bus.drive!;
    const image = disk(0x55);
    unit.mount(image);
    unit.write(8, 17); unit.write(9, 0);
    const sector = sectorOffset(17, 0), data = image.exportD64();
    for (let i = 0; i < 256; i++) unit.write(0x400 + i, data[sector + i]!);
    if (options.corrupt) unit.write(0x4ff, 42);
    // Load into $6000 despite the $4000 header. The bytes already agree.
    const pc = bus.cpu.snapshot().pc;
    const loop = [0xaa, 0xa5, 0x90, 0x4a, 0x4a, 0xb0, 0, 0x8a, 0xa4, 0x93, 0xf0, 1, 0xea];
    if (options.unrelated) loop[0] = 0xea;
    [0xa9, 0x55, ...loop, 0x91, 0xae].forEach((value, i) => bus.ram.write(pc + i, value));
    bus.ram.write(0x90, 0); bus.ram.write(0x93, 0);
    bus.ram.write(0xae, 0); bus.ram.write(0xaf, 0x60); bus.ram.write(0x6000, 0x55);
    const lines = session.iec!.state.lines;
    const { monitor, attention, send, talk } = cable(session.iec!, bus.clock);
    attention(true); send("c64", 0x28); send("c64", 0xf0); attention(false);
    for (const byte of Buffer.from("@:P")) send("c64", byte);
    talk(); send("drive", 0); send("drive", 0x40);
    session.step(); // Both CPUs fetch their byte.
    send("drive", options.byte ?? 0x55, true);
    monitor.change(bus.clock, "drive", lines);
    assert.equal(monitor.fileEdge("P", 2)?.byte?.name, "@:P");
    assert.equal(session.load!.destination("P", 2), undefined);
    return session;
  }
  function finish(session: ReturnType<typeof receive>) {
    for (let i = 0; i < 9; i++) session.step();
    return session.loadStore;
  }
  const session = receive(), acknowledged = session.snapshot();
  const store = finish(session);
  assert.equal(store?.driveAddress, 0x404);
  assert.equal(store?.ramAddress, 0x6000);
  assert.deepEqual(finish(createC64Session(roms, acknowledged)), store);
  assert.throws(() => createC64Session(roms, { ...acknowledged, load: { ...acknowledged.load!,
    pending: { ...acknowledged.load!.pending!, value: 0x56 } } }), /LOAD/);
  const swapped = createC64Session(roms, acknowledged);
  swapped.bus.drive!.mount(disk(0x55));
  assert.equal(finish(swapped), undefined);
  assert.equal(finish(receive({ corrupt: true })), undefined);
  assert.equal(finish(receive({ byte: 0x56 })), undefined);
  assert.equal(finish(receive({ unrelated: true })), undefined);
});

test("IEC file links follow a fresh OPEN on this mount, even across a checkpoint at the same clock", async () => {
  const drive = await RomImage.verify(new Uint8Array(0x4000), romImages.dos, async () => romImages.dos.sha256);
  const roms = { ...firmware, drive };
  function receive(session: ReturnType<typeof createC64Session>, value: number) {
    const lines = session.iec!.state.lines;
    const { monitor, attention, send, talk } = cable(session.iec!, session.bus.clock);
    attention(true);
    send("c64", 0x28); send("c64", 0xf0);
    attention(false);
    send("c64", 80, true); // OPEN "P"
    attention(true);
    send("c64", 0x3f);
    talk();
    send("drive", 0); send("drive", 0x40); send("drive", value, true);
    monitor.change(session.bus.clock, "drive", lines); // Match the pins before saving.
  }
  const restore = (session: ReturnType<typeof createC64Session>) =>
    createC64Session(roms, JSON.parse(JSON.stringify(session.snapshot())));
  const first = createC64Session(roms);
  first.bus.drive!.mount(disk(0x55));
  receive(first, 0x55);
  for (const value of [0x99, 0x55]) {
    const next = restore(first);
    const old = next.iec!.fileEdge("P", 2)!;
    assert.equal(old.byte?.value, 0x55);
    assert.equal(next.iec!.fileTransfer(old), old.byte);
    next.disks.exchange();
    next.bus.drive!.mount(disk(value));
    const directory = inspectD64(next.bus.drive!.disk!), file = directory.files[0]!;
    assert.equal(file.name, "P");
    assert.equal(directory.image[fileByte(file, 2)!.imageOffset], value);
    assert.equal(next.iec!.fileTransfer(old), undefined);
    assert.equal(next.iec!.fileEdge("P", 2), undefined);
    const swapped = restore(next);
    assert.equal(swapped.iec!.fileEdge("P", 2), undefined);
    receive(swapped, value);
    const replay = restore(swapped).iec!;
    const bytes = replay.edges.filter(e => e.byte?.name === "P" && e.byte.offset === 2);
    assert.deepEqual(bytes.map(e => e.byte!.value), [0x55, value]);
    assert.equal(replay.fileTransfer(bytes[0]!), undefined);
    assert.equal(replay.fileTransfer(bytes[1]!), bytes[1]!.byte);
    assert.equal(replay.fileEdge("P", 2), bytes[1]);
    const bits = replay.edges.filter(e => e.bit?.name === "P" && e.bit.offset === 2 && e.bit.bits === 4);
    assert.equal(bits.length, 2);
    assert.equal(replay.fileTransfer(bits[0]!), undefined);
    assert.equal(replay.fileTransfer(bits[1]!), bits[1]!.bit);
  }
});

test("IEC observes the resolved pins, leaves VIA interrupts untouched and accepts earlier checkpoints", async () => {
  const drive = await RomImage.verify(new Uint8Array(0x4000), romImages.dos, async () => romImages.dos.sha256);
  const roms = { ...firmware, drive }, session = createC64Session(roms), unit = session.bus.drive!;
  unit.write(0x1802, 0x1a);
  unit.write(0x180c, 1);
  unit.write(0x180e, 0x82);
  session.bus.write(0xdd02, 0x38);
  session.bus.write(0xdd00, 8);
  assert.equal(session.iec!.state.lines, 2); // ATN pulls DATA low in hardware.
  const length = session.iec!.edges.length;
  session.bus.write(0xdd00, 8);
  assert.equal(session.iec!.edges.length, length);
  assert.equal(unit.peek(0x180d), 0x82);
  const { iec, ...old } = session.snapshot();
  assert.equal(createC64Session(roms, old).iec!.state.lines, 2);
  assert.equal(createC64Session(roms, old).iec!.edges.length, 0);
  assert.deepEqual(createC64Session(roms, { ...old, iec }).snapshot(), session.snapshot());
  assert.throws(() => createC64Session(firmware, { ...createC64Session(firmware).snapshot(), iec }), /drive/);
  unit.write(0x1800, 0x10);
  assert.equal(session.iec!.state.lines, 3);
  assert.equal(session.iec!.edges.at(-1)!.source, "drive");
});
