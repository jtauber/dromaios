import { Cpu8080 } from "../../src/components/cpus/generated/8080-cpu.js";
import type { BytePorts } from "../../src/components/cpus/port-access.js";
import type { AltairSenseSwitches } from "../../src/components/devices/generated/altair-sense-switches.js";
import type { ByteMemoryConnection } from "../../src/components/memory/connection.js";
import { createAltairMemoryPanel } from "./altair-panel.js";
import { checkUnsigned } from "../../src/components/validation.js";

interface PanelMachine {
  cpu: Cpu8080;
  readonly ports: BytePorts;
  readonly sense: AltairSenseSwitches;
  readonly memory?: ByteMemoryConnection;
  readonly ram: ByteMemoryConnection;
}

/** The BASIC board maps partial RAM. The 64 KiB board connects RAM directly. */
export function createAltairMachinePanel(machine: PanelMachine, canAccessMemory: () => boolean, initialLowSwitches = 0) {
  checkUnsigned("Lower panel switches", initialLowSwitches, 0xff);
  let lowSwitches = initialLowSwitches;
  const memory = machine.memory ?? machine.ram;
  return createAltairMemoryPanel(memory, {
    get value() { return machine.cpu.snapshot().pc; },
    set value(pc: number) {
      // Change only PC at an instruction boundary; preserve the other stored fields and wiring.
      machine.cpu = new Cpu8080(memory, { ...machine.cpu.snapshot(), pc }, machine.ports);
    },
  }, {
    canAccessMemory,
    switches: {
      get value() { return (machine.sense.snapshot().switches << 8) | lowSwitches; },
      set value(value: number) { machine.sense.offer(value >>> 8); lowSwitches = value & 0xff; },
    },
  });
}
