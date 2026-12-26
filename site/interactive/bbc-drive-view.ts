import { discCapacity, sectorSize } from "../../src/machines/6502/bbc-micro/drive.js";
import { hex } from "./6502-disassembly.js";
import type { BbcSession } from "./bbc-session.js";

export function createBbcDriveView(root: HTMLElement, current: () => BbcSession, controls: {
  selecting(value: boolean): void;
  changed(): void;
  start(command: "CAT" | "BOOT", trace?: boolean): void;
  browse(address: number): void;
}) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>(`[data-disc-${key}]`)!;
  const button = (key: string) => at<HTMLButtonElement>(key);
  const input = at<HTMLInputElement>("file"), trace = at<HTMLInputElement>("trace");
  const files = at<HTMLSelectElement>("files"), address = button("address");
  const info = at("info"), error = at("error"), motor = at("motor");
  let previous: BbcSession["catalogue"];
  let guided = false;

  button("load").onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file || button("load").disabled) return;
    controls.selecting(true);
    try {
      if (file.size > discCapacity) throw new RangeError("Choose a single-sided DFS disc up to 200 KiB.");
      current().insertDisc(file.name, new Uint8Array(await file.arrayBuffer()));
      error.textContent = "";
    } catch (reason) { error.textContent = (reason as Error).message; }
    finally { input.value = ""; controls.selecting(false); }
  };
  button("eject").onclick = () => { current().ejectDisc(); error.textContent = ""; controls.changed(); };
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
        previous = catalogue;
        files.replaceChildren();
        for (const file of catalogue?.files ?? []) files.add(new Option(file.name, file.name));
        guided = catalogue?.title === "Elite" && catalogue.files.some(f => f.name === "T.CODE" && f.length === 19_997);
        if (guided) files.value = "T.CODE";
      }
      at("name").textContent = mounted ? `${session.discName} · read-only` : "No disc inserted";
      motor.toggleAttribute("data-on", fdc.motor());
      motor.textContent = fdc.motor() ? state.ready ? "Ready" : "Spinning up" : "Motor off";
      const busy = disabled || running || state.busy;
      button("load").disabled = busy;
      button("eject").disabled = busy || !mounted;
      button("cat").disabled = busy || !mounted || !session.keyboard.settled || !bbc.ticks;
      button("boot").disabled = disabled || running || !mounted;
      at("guide").hidden = !guided;
      at("hint").textContent = !mounted ? "Load a local .ssd image. A checkpoint keeps the disc and its position."
        : !bbc.ticks ? "Start BASIC for *CAT, or use Shift-Break to boot the disc."
        : "Use *CAT at a fresh BASIC prompt. Shift-Break starts fresh with Shift held.";
      const activity = state.delay ? `Seeking track ${state.param[0]}` : state.search
        ? `Sector ${state.sector} · ${sectorSize - state.count}/256 bytes` : state.busy ? "Command" : "Idle";
      at("status").textContent = `8271 $${hex(fdc.status(), 2)} · Track ${state.head} · ${activity}`
        + (state.interrupt ? " · INTRQ" : "");
      at("catalogue").hidden = !catalogue?.files.length;
      const file = catalogue?.files[files.selectedIndex];
      if (!file || !catalogue) return;
      at("title").textContent = `${catalogue.title} · ${catalogue.files.length} files · Option ${catalogue.option}`;
      address.textContent = `$${hex(file.load)}`;
      address.hidden = file.load >= machine.ram.size;
      info.textContent = `T${file.track} S${file.sector} · ${file.length.toLocaleString("en-US")} bytes`;
      if (!running && file.length && file.load + file.length <= machine.ram.size) {
        const start = file.start * sectorSize;
        const data = bbc.drive.image(start, start + file.length);
        if (data.length === file.length && data.every((byte, i) => byte === machine.ram.read(file.load + i))) {
          info.textContent += " · RAM matches";
        }
      }
    },
  };
}
