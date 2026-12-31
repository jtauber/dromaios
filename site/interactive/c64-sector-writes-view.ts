import { trackLayout } from "../../src/machines/6502/commodore-1541/disk.js";
import { hex } from "./6502-disassembly.js";
import type { createDriveDebugger } from "./c64-drive-debugger.js";
import { sectorLabel } from "./c64-files.js";
import { inspectC64SectorWrite, type C64SectorWrite } from "./c64-sector-writes.js";
import type { C64Session } from "./c64-session.js";
import type { TrackCondition } from "./c64-track.js";
import { downloadImage } from "./disk-download.js";

export function createSectorWritesView(panel: HTMLElement, stops: ReturnType<typeof createDriveDebugger>["track"],
  showTrack: (point: TrackCondition) => void, showCode: (pc: number) => void) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => panel.querySelector<T>(`[data-write-${key}]`)!;
  const select = (key: string) => at<HTMLSelectElement>(key);
  const mode = select("mode"), track = select("track"), sector = select("sector"), choice = select("choice");
  const clear = at<HTMLButtonElement>("clear"), details = at("detail");
  const numbers = (count: number, start = 0) => Array.from({ length: count }, (_, i) => new Option(String(i + start)));
  track.replaceChildren(...numbers(35, 1));
  track.value = "18";
  function configure() {
    at("address").hidden = mode.value !== "sector";
    stops.writeStop = mode.value === "sector" ? { track: +track.value, sector: +sector.value }
      : mode.value === "all" || mode.value === "changed" ? mode.value : "off";
  }
  function chooseTrack() {
    const previous = +sector.value;
    sector.replaceChildren(...numbers(trackLayout(+track.value)!.sectors));
    sector.selectedIndex = Math.min(previous, sector.length - 1);
    configure();
  }
  track.onchange = chooseTrack;
  mode.onchange = sector.onchange = configure;
  chooseTrack();

  let session: C64Session | undefined, latest: C64SectorWrite | undefined;
  function show() {
    const disk = session?.bus.drive?.disk, writes = session?.track?.writes;
    const write = writes?.history[choice.selectedIndex];
    const image = disk && write && writes.imageAfter(disk, write);
    at("selection").hidden = !image;
    if (!image || !write || !disk) return;
    const { role, offset, details: lines, warnings } = inspectC64SectorWrite(write, image);
    at("role").textContent = `${role} · image $${hex(offset, 5)}`;
    at("pc").textContent = "1541 $" + hex(write.pc);
    at("pc").onclick = () => showCode(write.pc);
    at("clock").textContent = "Clock " + write.clock.toLocaleString("en-US");
    at("gcr").onclick = () => showTrack({ kind: "written", ...write.block });
    const name = disk.name.replace(/^.*[\\/]/, "").replace(/\.d64$/i, "");
    at("export").onclick = () => downloadImage(
      `${name}-write-${write.number}-${write.block.track}-${write.block.sector}.d64`, image);
    const changes = write.changes.slice(0, 6).map(i =>
      `+$${hex(i, 2)} ${hex(write.before[i]!, 2)} → ${hex(write.after[i]!, 2)}`);
    details.replaceChildren();
    function line(text: string, warning = false) {
      const row = document.createElement("div");
      if (warning) row.className = "warning";
      row.textContent = text;
      details.append(row);
    }
    line(changes.length ? changes.join(", ") + (write.changes.length > 6 ? " …" : "") : "No bytes changed.");
    for (const text of lines) line(text);
    for (const text of warnings) line(text, true);
  }
  choice.onchange = show;
  clear.onclick = () => { session?.track?.writes.clear(); refresh(session, false); };
  function refresh(next: C64Session | undefined, busy: boolean) {
    session = next;
    const history = session?.track?.writes.history ?? [];
    clear.disabled = busy || !history.length;
    at("status").textContent = `· ${history.length} retained`;
    at("selection").hidden = busy || !history.length;
    if (busy || latest === history[0]) return;
    latest = history[0];
    at("export").onclick = at("pc").onclick = at("gcr").onclick = null;
    choice.replaceChildren(...history.map(w => new Option(
      `#${w.number} · ${sectorLabel(w.block)} · ${w.changes.length} changed bytes`)));
    show();
  }
  return refresh;
}
