import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CpuSm83 } from "../../../../src/components/cpus/generated/sm83-cpu.js";
import { Ram } from "../../../../src/components/memory/ram.js";

interface State {
  a: number; b: number; c: number; d: number; e: number; f: number; h: number; l: number;
  pc: number; sp: number; ime: number;
  ram: [number, number][];
}

interface Vector {
  name: string;
  initial: State;
  final: State;
  cycles: [number, number | null, string][];
}

const directory = process.env.SM83_VECTORS;
test("SM83 agrees with SingleStepTests v1 for the 498 non-sleeping instructions", { skip: !directory }, () => {
  // HALT and STOP vectors include two idle cycles. STOP also omits its padding
  // byte. The CPU tests check our instruction and idle boundaries separately.
  const files = readdirSync(directory!).filter(file => file.endsWith(".json") && file !== "10.json" && file !== "76.json");
  assert.equal(files.length, 498);
  const memory = new Ram(65536);
  for (const file of files) {
    const vectors: Vector[] = JSON.parse(readFileSync(join(directory!, file), "utf8"));
    assert.equal(vectors.length, 1000, file);
    for (const { name, initial, final, cycles } of vectors) {
      const { a, b, c, d, e, f, h, l, sp, pc, ime, ram } = initial;
      for (const [address, value] of ram) memory.write(address, value);
      const cpu = new CpuSm83(memory, {
        a, b, c, d, e, h, l, sp, pc, ime: Boolean(ime), imePending: false, haltBug: false, halted: false, stopped: false,
        flags: { z: !!(f & 128), n: !!(f & 64), h: !!(f & 32), c: !!(f & 16) },
      });
      const { after, accesses, clocks } = cpu.stepTimed();
      for (const key of ["a", "b", "c", "d", "e", "h", "l", "sp", "pc"] as const) {
        assert.equal(after[key], final[key], name);
      }
      assert.equal(after.af & 0xff, final.f, name);
      assert.equal(after.ime, Boolean(final.ime), name);
      assert.equal(clocks, cycles.length * 4, name);
      assert.deepEqual(accesses, cycles.filter(([, , pins]) => pins !== "---").map(([address, value, pins]) => ({
        kind: pins.startsWith("r") ? "read" : "write", address, value,
      })), name);
      for (const [address, value] of final.ram) assert.equal(memory.read(address), value, name);
    }
  }
});
