import { discCapacity, sectorSize } from "../../src/machines/6502/bbc-micro/drive.js";
import { downloadDiskImage } from "./disk-download.js";
import { createBbcSectorWritesView } from "./bbc-sector-writes-view.js";
import type { BbcSectorStop } from "./bbc-sector-writes.js";
import { hex } from "./6502-disassembly.js";
import type { BbcSession } from "./bbc-session.js";

export function createBbcDriveView(root: HTMLElement, current: () => BbcSession, controls: {
  selecting(value: boolean): void;
  changed(): void;
  start(command: "CAT" | "BOOT", trace?: boolean): void;
  browse(address: number): void;
  stopOnWrite(stop: BbcSectorStop): void;
}) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>(`[data-disc-${key}]`)!;
  const button = (key: string) => at<HTMLButtonElement>(key);
  const input = at<HTMLInputElement>("file"), trace = at<HTMLInputElement>("trace");
  const files = at<HTMLSelectElement>("files"), address = button("address");
  const info = at("info"), error = at("error"), motor = at("motor");
  const sectorWrites = createBbcSectorWritesView(root, current, controls.stopOnWrite);
  let previous: BbcSession["catalogue"];
  let guided = false;

  function confirmReplacement() {
    return !current().bbc.drive.writable ||
      confirm("Replace the writable copy? Export the SSD or save a checkpoint first to keep its changes.");
  }
  button("copy").onclick = () => {
    current().bbc.drive.makeWritable();
    error.textContent = "";
    controls.changed();
  };
  button("export").onclick = () => {
    const { discName, bbc } = current();
    try {
      downloadDiskImage(discName, ".ssd", bbc.drive.exportSsd());
      error.textContent = "";
    } catch (reason) { error.textContent = (reason as Error).message; }
  };
  button("load").onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file || button("load").disabled) return;
    controls.selecting(true);
    try {
      if (file.size > discCapacity) throw new RangeError("Choose a single-sided DFS disc up to 200 KiB.");
      const image = new Uint8Array(await file.arrayBuffer());
      if (confirmReplacement()) current().insertDisc(file.name, image);
      error.textContent = "";
    } catch (reason) { error.textContent = (reason as Error).message; }
    finally { input.value = ""; controls.selecting(false); }
  };
  button("eject").onclick = () => {
    if (!confirmReplacement()) return;
    current().ejectDisc(); error.textContent = ""; controls.changed();
  };
  button("cat").onclick = () => controls.start("CAT", guided ? trace.checked : undefined);
  button("boot").onclick = () => controls.start("BOOT", guided ? trace.checked : undefined);
  address.onclick = () => {
    const file = current().catalogue?.files[files.selectedIndex];
    if (file) controls.browse(file.load);
  };
  files.onchange = controls.changed;

  return {
    clear() { error.textContent = ""; },
    refresh(disabled: boolean, running: boolean) {
      const session = current(), { bbc, machine, catalogue } = session;
      const fdc = machine.fdc, state = fdc.snapshot(), mounted = !!bbc.drive.size;
      if (catalogue !== previous) {
        const selected = files.value;
        previous = catalogue;
        files.replaceChildren();
        for (const file of catalogue?.files ?? []) files.add(new Option(file.name, file.name));
        guided = catalogue?.title === "Elite" && catalogue.files.some(f => f.name === "T.CODE" && f.length === 19_997);
        if (catalogue?.files.some(f => f.name === selected)) files.value = selected;
        else if (guided) files.value = catalogue?.files.some(f => f.name === "E.BEEB") ? "E.BEEB" : "T.CODE";
      }
      const permission = bbc.drive.writable ? "writable copy" : "read-only";
      at("name").textContent = mounted ? `${session.discName} · ${permission}` : "No disc inserted";
      motor.toggleAttribute("data-on", fdc.motor());
      motor.textContent = fdc.motor() ? state.ready ? "Ready" : "Spinning up" : "Motor off";
      const busy = disabled || running || state.busy;
      sectorWrites(disabled || running);
      button("load").disabled = busy;
      button("eject").disabled = busy || !mounted;
      button("copy").disabled = busy || !mounted || bbc.drive.writable;
      button("export").disabled = busy || !bbc.drive.writable;
      at("commander").hidden = !guided;
      button("cat").disabled = busy || !mounted || !session.inputReady || !bbc.ticks;
      button("boot").disabled = busy || !mounted;
      at("guide").hidden = !guided;
      at("hint").hidden = guided && bbc.ticks > 0;
      at("hint").textContent = !mounted ? "Load a local .ssd image. A checkpoint keeps the disc and its position."
        : !bbc.ticks ? "Start BASIC for *CAT, or use Shift-Break to boot the disc."
        : bbc.drive.writable ? "Only the copy changes. Export after DFS finishes, or save a checkpoint to resume a transfer."
        : "Use *CAT at a BASIC prompt. Choose Writable copy before saving to this disc.";
      let activity = state.busy ? "Command" : "Idle";
      if (state.delay) activity = `Seeking track ${state.param[0]}`;
      else if (fdc.writing()) activity = `Write S${state.sector} · ${bbc.drive.recorded}/${sectorSize} recorded`;
      else if (state.search) activity = `Sector ${state.sector} · ${sectorSize - state.count}/${sectorSize} bytes`;
      at("status").textContent = `8271 $${hex(fdc.status(), 2)} · Track ${state.head} · ${activity}`
        + (state.interrupt ? " · INTRQ" : "");
      at("catalogue").hidden = !catalogue?.files.length;
      const file = catalogue?.files[files.selectedIndex];
      if (!file || !catalogue) return;
      at("title").textContent = `${catalogue.title} · ${catalogue.files.length} files · Option ${catalogue.option}`;
      address.textContent = `$${hex(file.load)}`;
      address.hidden = file.load >= machine.ram.size || (guided && file.name === "E.BEEB");
      info.textContent = `T${file.track} S${file.sector} · ${file.length.toLocaleString("en-US")} bytes`;
      info.textContent += ` · SSD $${hex(file.start * sectorSize, 5)}`;
      if (!running && !address.hidden && file.length && file.load + file.length <= machine.ram.size) {
        const start = file.start * sectorSize;
        const data = bbc.drive.image(start, start + file.length);
        if (data.length === file.length && data.every((byte, i) => byte === machine.ram.read(file.load + i))) {
          info.textContent += " · RAM matches";
        }
      }
    },
  };
}
