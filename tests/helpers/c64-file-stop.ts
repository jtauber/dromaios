import assert from "node:assert/strict";
import { families } from "../../src/components/cpus/semantics/generated/6502.js";
import { instructionCatalogue6502 } from "../../site/6502-instruction-catalogue.js";
import { createC64Debugger, inspectC64 } from "../../site/interactive/c64-debugger.js";
import type { C64Session } from "../../site/interactive/c64-session.js";

const catalogue = instructionCatalogue6502(Object.values(families).flat());

export function fileStop(session: C64Session, name: string, direction: "read" | "write" | "load", offset: number) {
  const debug = createC64Debugger(() => session, catalogue);
  debug.files.set([{ name, direction, offset, enabled: true }]);
  debug.reset();
  debug.start();
  const end = session.bus.clock + 12_000_000;
  while (!debug.beforeStep() && session.bus.clock < end) debug.step();
  debug.files.set([]);
  debug.drive.reset();
  const hit = debug.files.hit;
  assert.ok(hit, name + " " + direction + " did not stop");
  assert.equal(debug.stop?.detail, hit.detail);
  assert.equal(hit.direction, direction);
  if (direction !== "load") assert.equal(hit.pc, direction === "read" ? 0xf96b : 0xf5d1);
  assert.equal(hit.value, session.bus.drive!.disk!.exportD64()[hit.imageOffset]);
  if (direction === "read") assert.equal(inspectC64(session.bus, hit.driveAddress!, "drive"), hit.value);
  return hit;
}
