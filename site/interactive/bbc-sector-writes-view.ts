import { discCapacity, sectorSize } from "../../src/machines/6502/bbc-micro/drive.js";
import { hex } from "./6502-disassembly.js";
import { describeSectorWrite, sectorLabel, type BbcSectorStop, type BbcSectorWrite } from "./bbc-sector-writes.js";
import type { BbcSession } from "./bbc-session.js";
import { downloadImage } from "./disk-download.js";

export function createBbcSectorWritesView(root: HTMLElement, current: () => BbcSession,
  setStop: (stop: BbcSectorStop) => void) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>(`[data-write-${key}]`)!;
  const mode = at<HTMLSelectElement>("mode"), sector = at<HTMLInputElement>("sector");
  const choice = at<HTMLSelectElement>("choice"), clear = at<HTMLButtonElement>("clear");
  sector.max = String(discCapacity / sectorSize - 1);
  function configure() {
    const value = mode.value;
    sector.hidden = value !== "sector";
    if (value === "sector") setStop(sector.validity.valid ? { sector: sector.valueAsNumber } : "off");
    else setStop(value === "all" || value === "changed" || value === "catalogue" ? value : "off");
  }
  mode.onchange = sector.oninput = configure;
  configure();

  let latest: BbcSectorWrite | undefined;
  const selected = () => current().sectorWrites.history[choice.selectedIndex];
  function show() {
    const write = selected();
    if (!write) return;
    at("detail").textContent = describeSectorWrite(write);
    at("location").textContent = `SSD $${hex(write.sector * sectorSize, 5)} · clock ${write.tick.toLocaleString("en-US")}`;
    const changes = write.changes.slice(0, 6).map(c =>
      `+$${hex(c.index, 2)} ${hex(c.before, 2)} → ${hex(c.after, 2)}`);
    const suffix = write.changes.length > changes.length ? " …" : "";
    const scope = write.observed < sectorSize ? `Last ${write.observed} bytes only · ` : "";
    at("changes").textContent = scope + (changes.join(", ") || "No changes observed.") + suffix;
  }
  choice.onchange = show;
  at("export").onclick = () => {
    const write = selected();
    if (!write) return;
    const name = current().discName.replace(/^.*[\\/]/, "").replace(/\.ssd$/i, "");
    downloadImage(`${name}-sector-${write.sector}-${write.tick}.ssd`, write.exportSsd());
  };
  clear.onclick = () => { current().sectorWrites.clear(); refresh(false); };

  function refresh(busy: boolean) {
    const { history } = current().sectorWrites;
    at("status").textContent = `· ${history.length} retained`;
    clear.disabled = busy || !history.length;
    at("selection").hidden = busy || !history.length;
    if (busy || latest === history[0]) return;
    latest = history[0];
    choice.replaceChildren(...history.map(w =>
      new Option(`${sectorLabel(w.sector)} · ${w.changes.length} changed · ${w.tick.toLocaleString("en-US")}`)));
    show();
  }
  return refresh;
}
