import { xtFixedDiskSize, xtFixedDiskSectorSize } from "../../src/machines/8088/pc-xt/fixed-disk.js";
import { logical8088, xtHex as hex } from "./8088-disassembly.js";
import { downloadImage } from "./disk-download.js";
import { memoryLink } from "./memory-link.js";
import type { createXtDosCalls, DosCall } from "./xt-dos-services.js";
import { inspectXtSectorWrite, type XtSectorWrite, type XtSectorWrites } from "./xt-sector-writes.js";
import type { XtMachine } from "./xt-session.js";

export function createXtSectorWritesView(root: HTMLElement, writes: XtSectorWrites, machine: () => XtMachine,
  calls: ReturnType<typeof createXtDosCalls>, browseCall: (call: DosCall) => void, browseMemory: (address: number) => void) {
  const panel = root.querySelector<HTMLElement>("[data-disk-writes]");
  if (!panel) return;
  const at = <T extends HTMLElement>(name: string) => panel.querySelector<T>(`[data-xt-write-${name}]`)!;
  const mode = at<HTMLSelectElement>("mode"), sector = at<HTMLInputElement>("sector");
  const choice = at<HTMLSelectElement>("select"), save = at<HTMLButtonElement>("export");
  const body = at<HTMLTableSectionElement>("fields");
  const image = () => {
    const { io } = machine();
    if ("inspectFixedDisk" in io) return io.inspectFixedDisk();
  };
  sector.max = String(xtFixedDiskSize / xtFixedDiskSectorSize - 1);
  function configure() {
    sector.hidden = mode.value !== "sector";
    if (mode.value === "sector") {
      writes.stop = sector.value && sector.validity.valid ? { sector: sector.valueAsNumber } : "off";
    } else writes.stop = mode.value === "all" || mode.value === "changed" ? mode.value : "off";
  }
  mode.onchange = sector.oninput = configure;
  function row(title: string, ...content: (string | Node)[]) {
    const line = body.insertRow(), label = document.createElement("th");
    label.scope = "row"; label.textContent = title; line.append(label);
    line.insertCell().append(...content);
  }
  let latest: XtSectorWrite | undefined, shown: XtSectorWrite | undefined;
  function show() {
    const write = writes.history[choice.selectedIndex], disk = image();
    const bytes = disk && write && writes.imageAfter(disk, write);
    body.replaceChildren();
    save.disabled = !bytes;
    if (!write || !bytes) return row("Image", "Disk or intervening writes unavailable.");
    shown = write;
    const { role, details, warnings } = inspectXtSectorWrite(write, bytes);
    row(role, `Sector ${write.sector} · image $${hex(write.offset, 6)}`);
    const { call, address, changes } = write;
    row("DMA3", "Final byte from ", memoryLink(address, browseMemory, "$" + hex(address, 5)),
      " before " + logical8088(write.cs, write.ip));
    if (call) {
      const observed = calls.entries().find(entry => entry.id === call.id);
      const label = `AH=${call.service.function} · ${call.service.name}`;
      const link = document.createElement("button");
      link.type = "button"; link.className = "lab-memory-link"; link.textContent = label;
      if (observed) link.onclick = () => browseCall(observed);
      const name = call.filename ?? call.file?.disk?.name;
      row("During", observed ? link : label, name ? " · " + name : "", call.newFilename ? " → " + call.newFilename : "");
    }
    const sample = changes.slice(0, 6).map(c => `+$${hex(c.index, 3)} ${hex(c.before, 2)} → ${hex(c.after, 2)}`);
    row("Changed bytes", String(changes.length), sample.length ? " · " + sample.join(", ") : "", changes.length > 6 ? " …" : "");
    for (const detail of details) row("FAT12", detail);
    for (const warning of warnings) row("Check", warning);
  }
  choice.onchange = show;
  save.onclick = () => {
    const disk = image();
    if (!disk || !shown) return;
    const bytes = writes.imageAfter(disk, shown);
    if (bytes) downloadImage(`C-write-${shown.number}-sector-${shown.sector}.img`, bytes);
  };
  function refresh(running: boolean) {
    if (!panel || panel.hidden) return;
    const history = writes.history;
    at("choice").hidden = running || !history.length;
    at("status").textContent = running ? "Pause to inspect committed sectors."
      : history.length ? `${history.length} retained · newest first` : "No committed writes to drive C.";
    if (running) return;
    if (latest !== history[0]) {
      latest = history[0];
      choice.replaceChildren(...history.map((w, index) => new Option(
        `#${w.number} · sector ${w.sector} · ${w.changes.length} changed bytes`, String(index))));
    }
    if (latest && shown !== history[choice.selectedIndex]) show();
  }
  at("clear").onclick = () => { writes.clear(); shown = undefined; refresh(false); };
  return refresh;
}
