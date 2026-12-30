import type { createApple2Session } from "./apple2-session.js";
import type { DebugLocation } from "./instruction-debugger.js";
import type { RomCheckpoint, RomGuide, RomWalkthrough } from "./rom-guide.js";
import { romCheckpointPosition } from "./rom-guide.js";
import { createRomWalkthrough } from "./rom-walkthrough-view.js";
import { dos33BasicLength, dos33BinaryHeader, dos33Catalogue, dos33FileSectors, sectorLabel } from "./dos33-catalogue.js";
import { hasDos33Rwts } from "./dos33-reads.js";
import type { LoadObservation } from "./dos33-reads.js";
import type { Apple2DiskTrace } from "./apple2-disk-trace.js";
import { describeLanguageByte } from "./apple2-inspection.js";
import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import { hex, type InstructionCatalogue } from "./apple2-explorer.js";
import { softwareWalkthroughAvailable, softwareCheckpointMatches, softwareInspectionAvailable, softwareDiskLocation } from "./apple2-software-walkthrough.js";
import type { SoftwareCheckpoint, SoftwareWalkthrough } from "./apple2-software-walkthrough.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];
type LoadCheckpoint = RomCheckpoint & { inspect: number; expect: LoadObservation; space?: "rom" | "lc-upper" | "device"; limit?: number };
type LoadTour = Omit<RomWalkthrough, "steps"> & {
  fromPowerOn?: boolean;
  steps: readonly LoadCheckpoint[];
} & ({ bootBytes: readonly (readonly [offset: number, bytes: readonly number[]])[] } | {
  file: { name: string; type: "A" } | { name: string; type: "B"; address: number; length: number }
    | { name: string; type: "I"; entry: number; length: number };
});
const loadStep = (step: RomCheckpoint): step is LoadCheckpoint => "expect" in step;
const keyNames: Readonly<Record<string, string>> = {
  " ": "Space", "\n": "Return", ",": "Comma",
  ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
};
const softwareStep = (step: RomCheckpoint): step is SoftwareCheckpoint => "when" in step;
const softwareTour = (tour: RomWalkthrough): tour is SoftwareWalkthrough => "requires" in tour;
const space = (step: LoadCheckpoint) => step.space ?? (parseInt(step.address, 16) < 0xc000 ? "ram" : "rom");
// The upper 8 KiB are common to both banks, even when ROM supplies reads.
const inspectedBank = (step: LoadCheckpoint) => "bank" in step.expect ? step.expect.bank : step.inspect >= 0xe000 ? "upper" : undefined;

/** Check the boot bytes or DOS file layout the selected tour depends on. */
function matchesDisk(image: readonly number[], tour: LoadTour): boolean {
  if ("bootBytes" in tour) return tour.bootBytes.every(([offset, bytes]) => bytes.every((byte, i) => byte === image[offset + i]));
  try {
    const file = dos33Catalogue(image).files.find(f => f.name === tour.file.name && f.type === tour.file.type);
    if (!file) return false;
    const sectors = dos33FileSectors(image, file);
    if (file.count !== sectors.length - 1) return false; // The catalogue sector belongs to the volume.
    if (tour.file.type !== "A") {
      const data = sectors.filter(s => s.fileSector !== undefined), first = data[0];
      const headerSize = tour.file.type === "B" ? 4 : 2;
      if (!first || data.length !== Math.ceil((headerSize + tour.file.length) / 256)
        || !data.every((s, i) => s.fileSector === i)) return false;
      if (tour.file.type === "I") return file.entry === tour.file.entry && dos33BasicLength(image, first.index) === tour.file.length;
      const header = dos33BinaryHeader(image, first.index);
      return header.address === tour.file.address && header.length === tour.file.length;
    }
    const stops = tour.steps.flatMap(({ expect, inspect }) => "track" in expect ? [{ ...expect, inspect }] : []);
    return stops.length === sectors.length && stops[0]!.inspect - stops[0]!.buffer === file.entry % 256
      && stops.every((s, i) => s.track * 16 + s.sector === sectors[i]!.index);
  } catch { return false; } // Other disk formats and damaged catalogues have no matching tour.
}

export function createApple2Walkthrough(root: HTMLElement, guide: RomGuide & { instructions: InstructionCatalogue }, machine: () => Machine | undefined,
  disk: Apple2DiskTrace | undefined, actions: {
    runTo(address: string, space: string, when?: () => boolean, limit?: number, key?: string | readonly string[]): void;
    browse(tool: "code" | "memory" | "rom", address: number): void;
    browseDiskByte(address: number): void;
    inspectPixel(x: number, y: number): void;
    latestInstruction(): Cpu6502StepRecord | undefined;
  }) {
  const trace = disk?.rwts;
  const source = root.querySelector("[data-load-walkthroughs]");
  const tours: LoadTour[] = source ? JSON.parse(source.textContent!) : [];
  const softwareSource = root.querySelector("[data-software-walkthroughs]");
  const software: SoftwareWalkthrough[] = softwareSource ? JSON.parse(softwareSource.textContent!) : [];
  function matchesSoftware(step: SoftwareCheckpoint): boolean {
    const tour = software.find(tour => tour.steps.includes(step));
    return !!tour && softwareWalkthroughAvailable(machine(), tour) && softwareCheckpointMatches(machine(), step, actions.latestInstruction(), guide.instructions);
  }
  let lastImage: readonly number[] | undefined;
  const enabled = new Map<LoadTour, boolean>();
  return createRomWalkthrough(root, { routines: guide.routines, walkthroughs: [...guide.walkthroughs, ...tours, ...software] }, {
    available(tour) {
      if (softwareTour(tour)) return softwareWalkthroughAvailable(machine(), tour);
      const load = tours.find(t => t === tour);
      if (!load) return true;
      const selected = machine(), image = selected?.disk.inspectMedium()?.snapshot();
      if (image !== lastImage) { lastImage = image; enabled.clear(); }
      if (!enabled.has(load)) enabled.set(load, !!image && matchesDisk(image, load));
      return !!trace && !!selected && enabled.get(load)! && (load.fromPowerOn ? selected.disk.inspect().installed : hasDos33Rwts(selected));
    },
    runLabel(step) {
      if (!softwareStep(step) || !step.key) return undefined;
      const keys = typeof step.key === "string" ? [step.key] : step.key;
      if (step.monitor) return `Enter ${keys.length} Monitor lines`;
      return `Run with ${keys.map(key => keyNames[key] ?? key.replace("\n", " ↵")).join(" ")}`;
    },
    runTo(address, step) {
      if (softwareStep(step)) {
        // A reusable command stop must consume the queued key before stopping there again.
        const target = step.after ? hex(step.after.pc) : address;
        let atStart = machine()?.cpu.snapshot().pc === parseInt(target, 16);
        actions.runTo(target, step.space ?? "ram", () => {
          if (atStart) { atStart = false; return false; }
          return matchesSoftware(step);
        }, step.limit, step.key);
      }
      else if (loadStep(step)) actions.runTo(address, space(step), () => trace!.matches(step.expect), step.limit);
      else actions.runTo(address, "rom");
    },
    browse: address => actions.browse("code", address),
    reference: address => actions.browse("rom", address),
    inspect(step) {
      if (softwareStep(step)) {
        const links = step.inspect.map(link => ({
          label: link.space === "prodos" ? `${link.label} · ${link.file} +$${hex(link.address, 2)}` : `${link.label} · $${hex(link.address)}`,
          available: () => softwareInspectionAvailable(machine(), link),
          show() {
            if (link.space !== "prodos") return actions.browse("memory", link.address);
            const location = softwareDiskLocation(machine(), link.file, link.address);
            if (location) actions.browseDiskByte(location.image);
          },
        }));
        if (!step.pixel) return links;
        const [x, y] = step.pixel;
        return [...links, { label: `Inspect pixel (${x},${y})`, show: () => actions.inspectPixel(x, y) }];
      }
      if (!loadStep(step)) return [];
      if ("loresPixel" in step.expect) {
        const [x, y] = step.expect.loresPixel;
        return [{ label: `Inspect pixel (${x},${y})`, show: () => actions.inspectPixel(x * 7, y * 4) }];
      }
      const memory = { label: `Inspect ${step.inspect >= 0xd000 ? "mapped memory" : "RAM"} $${hex(step.inspect)}`,
        show: () => actions.browse("memory", step.inspect) };
      const bank = inspectedBank(step);
      if (!bank) return [memory];
      const loaded = () => disk?.bload.source(bank, step.inspect);
      return [memory, { label: "Inspect loaded file byte", available: () => !!loaded(), show() {
        const store = loaded();
        if (store) actions.browseDiskByte(store.index * 256 + store.byte);
      } }];
    },
    position(step, location: DebugLocation | undefined, available, running) {
      if (softwareStep(step)) {
        if (!available || !location) return "Load the disk described in the walkthrough setup.";
        if (running) return `Running to ${step.title} at $${step.address}.`;
        if (location.space === (step.space ?? "ram") && location.address === (step.after?.pc ?? parseInt(step.address, 16)) && matchesSoftware(step)) {
          if (step.after) return `At checkpoint · ${step.title} ($${step.address}). PC is now $${hex(location.address)}.`;
          return `At checkpoint · ${step.title} ($${step.address}). Compare the observations below.`;
        }
        return `Paused at $${hex(location.address)} (${location.space}) · waiting for ${step.title}.`;
      }
      if (!loadStep(step)) return romCheckpointPosition(step, location, available, running);
      if (!available || !location) return "Insert the disk specified in the walkthrough setup.";
      if (running) return `Running to ${step.title} at $${step.address}.`;
      if (location.address === parseInt(step.address, 16) && location.space === space(step) && trace?.matches(step.expect)) {
        const hit = `At checkpoint · ${step.title} ($${step.address}).`;
        if ("bootSectors" in step.expect) {
          const { firstSector, bootSectors } = step.expect;
          const range = bootSectors === 1 ? sectorLabel(firstSector) : `${sectorLabel(firstSector)} through ${sectorLabel(firstSector + bootSectors - 1)}`;
          return `${hit} All ${(256 * bootSectors).toLocaleString("en-US")} bytes match ${range}.`;
        }
        const bank = inspectedBank(step);
        if (bank) {
          const store = disk?.bload.source(bank, step.inspect);
          const from = store ? `${store.name} +$${hex(store.offset, 2)} → ` : "";
          return `${hit} ${from}${describeLanguageByte(machine()!, bank, step.inspect)}.`;
        }
        return hit;
      }
      return `Paused at $${hex(location.address)} (${location.space}) · waiting for ${step.title}.`;
    },
  });
}
