/** Compare a write-protected Drive 0 with jsbeeb, including every register transfer and interrupt boundary. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BbcMicro, type BbcTransfer } from "../src/machines/6502/bbc-micro/runtime.ts";
import type { BbcKey } from "../src/machines/6502/bbc-micro/keyboard.ts";
import { renderMode7 } from "../src/machines/6502/bbc-micro/display.ts";
import { BBC, digest, font, newBenchmarkMachine, roms } from "./bbc-reference.ts";

const disc = readFileSync(resolve(process.argv[2]!, "public/discs/elite.ssd"));
assert.equal(digest(disc), "548dc8f36378d4f216bb882e465a4fa07474724fae2de8f3af4d08727019d6e6");

async function compare(boot: boolean) {
  const reference = await newBenchmarkMachine("B-stock", {}, { drainKind: "js" });
  reference.loadDiscData(disc, "elite.ssd");
  const cpu = reference.processor;
  cpu.fdc.drives[0].disc.isWriteable = false;
  let board = new BbcMicro(roms);
  board.drive.mount(disc);
  let state = board.machine.cpu.snapshot(), transfers: BbcTransfer[] = [];
  let stored = 0;
  let instructions = 0, bytes = 0, nmis = 0, entry = false, restored = false;
  const catalogue: number[] = [];

  function boundary() {
    const f = state.flags;
    const flags = (+f.n << 7) | (+f.v << 6) | (+f.d << 3) | (+f.i << 2) | (+f.z << 1) | +f.c;
    if (state.pc !== cpu.pc || state.sp !== cpu.s || state.a !== cpu.a || state.x !== cpu.x || state.y !== cpu.y
      || flags !== (cpu.p.asByte() & 0xcf) || board.ticks !== reference.elapsedCycles || transfers.length) {
      throw new Error(`Diverged after ${instructions} instructions at ${board.ticks} clocks, PC $${state.pc.toString(16)}.`);
    }
  }

  function transfer(kind: "read" | "write", address: number, value: number) {
    if (address < 0xfc00 || address >= 0xff00) return;
    const access = transfers.shift();
    if (!access || access.tick !== reference.elapsedCycles || access.kind !== kind || access.address !== address || access.value !== value) {
      throw new Error(`Different ${kind} at $${address.toString(16)} on clock ${reference.elapsedCycles}.`);
    }
    if (kind === "read" && address === 0xfe84) {
      if (++bytes === 1) {
        assert.equal(cpu.instructionPc, 0x0d0a);
        assert.equal(access.tick, boot ? 2_246_615 : 6_576_563);
        assert.equal(value, 0x45);
      }
      if (bytes <= 512) catalogue.push(value);
    }
  }

  function checkRam() {
    const ram = Buffer.from(board.snapshot().ram);
    assert.ok(ram.equals(cpu.ramRomOs.subarray(0, 0x8000)), `RAM differs at ${board.ticks}`);
    return ram;
  }

  cpu.debugRead.add((address: number, value: number) => transfer("read", address, value));
  cpu.debugWrite.add((address: number, value: number) => transfer("write", address, value));
  cpu.debugInstruction.add(() => {
    boundary();
    // The reference hook fires before the instruction. Compare a store at the following boundary.
    if (stored === 512) {
      assert.equal(board.ticks, boot ? 2_319_521 : 6_649_465);
      assert.ok(checkRam().subarray(0xe00, 0x1000).equals(disc.subarray(0, 512)));
    }
    if (boot && stored === 526) {
      assert.ok(checkRam().subarray(0x1200, 0x120e).equals(disc.subarray(512, 526)));
    }
    if (boot && state.pc === 0x11e6 && !entry) {
      assert.equal(board.ticks, 19_189_400);
      assert.ok(checkRam().subarray(0x11e3, 0x11e3 + 19_997).equals(disc.subarray(0x10b00, 0x10b00 + 19_997)));
      entry = true;
      console.log("T.CODE matched all 19,997 bytes at $11E6 on clock", board.ticks);
    }
    const step = board.step();
    instructions++;
    state = step.after;
    transfers = step.transfers;
    stored = step.before.pc === 0x0d1b ? bytes : 0;
    if (state.pendingInterrupt) {
      // Restore with the next byte waiting and the NMI accepted, before the 6502 stacks the PC.
      if (bytes === 128 && state.pendingInterrupt === "nmi" && !restored) {
        assert.equal(board.machine.fdc.status(), 0x8c);
        board = new BbcMicro(roms, JSON.parse(JSON.stringify(board.snapshot())));
        restored = true;
      }
      const interrupt = board.step();
      assert.equal(interrupt.outcome, "accepted");
      if (interrupt.source === "nmi") nmis++;
      state = interrupt.after;
    }
  });

  async function press(keys: BbcKey[], down: number, up: number) {
    for (const pressed of [true, false]) {
      for (const key of keys) {
        board.setKey(key, pressed);
        if (pressed) cpu.sysvia.keyDownRaw(BBC[key]);
        else cpu.sysvia.keyUpRaw(BBC[key]);
      }
      await reference.runFor(pressed ? down : up);
      boundary();
      checkRam();
    }
  }

  if (boot) {
    await press(["SHIFT"], 2_000_000, 24_000_000);
    assert.ok(entry);
    await press(["N"], 400_000, 4_000_000);
    assert.deepEqual([board.ticks, board.machine.ram.read(0x87), board.machine.ram.read(0x8e)], [30_400_002, 8, 255]);
  } else {
    await reference.runFor(4_000_000);
    const command: BbcKey[][] = [["SHIFT", "COLON_STAR"], ["C"], ["A"], ["T"], ["RETURN"]];
    for (const chord of command) await press(chord, 140_000, 120_000);
    await reference.runFor(6_000_000);
    boundary();
    const lines = renderMode7(board.machine, font).text.map(line => line.trimEnd());
    assert.ok(lines.includes("Elite        (05)") && lines.includes("Drive 0             Option 3 (EXEC)"));
    const names = lines.slice(9, -1).join(" ").split(/\s+/).filter(name => name && name !== "L");
    assert.equal(names.length, 26);
    assert.deepEqual(names.sort(), ["!BOOT", "Elite2", "Elite3", "Elite4", "EltCode", "EltDemo", "LOAD",
      "B.Elite", "D.CODE", ...Array.from("ABCDEFGHIJKLMNOP", suffix => "D.MO" + suffix), "T.CODE"].sort());
    console.log(lines.filter(Boolean).join("\n"));
  }
  assert.ok(restored && Buffer.from(catalogue).equals(disc.subarray(0, 512)));
  assert.deepEqual([bytes, nmis], boot ? [30_976, 31_000] : [512, 515]);
  console.log({ clocks: board.ticks, instructions, bytes, nmis, ram: digest(checkRam()) });
}

await compare(false);
await compare(true);
