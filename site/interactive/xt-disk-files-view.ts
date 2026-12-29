import type { XtFileCondition } from "./xt-file-stops.js";
import { dosPartitions, fat12FileSectors, fat12FileRegions, fat12Locate,
  type Fat12Bytes, type Fat12Entry, type Fat12Region, type Fat12Volume } from "./fat12.js";
import { xtDiskImage, xtDosPartition, xtFat12, type XtFileDrive } from "./xt-fat12.js";
import { xtDiskSectorLabel, xtFileTransfers } from "./xt-disk-file-transfers.js";
import type { createXtDiskActivity } from "./xt-disk-activity.js";
import type { XtIo } from "../../src/machines/8088/pc-xt/io.js";
import { xtHex as hex } from "./8088-disassembly.js";
import { memoryLink } from "./memory-link.js";
import type { createXtDosCalls, DosCall } from "./xt-dos-services.js";
import type { createXtDosFileLinks, DosFileLink } from "./xt-dos-file-links.js";
import { showDosFileLink } from "./xt-dos-file-link-view.js";

export function createXtDiskFilesView(root: HTMLElement, activity: ReturnType<typeof createXtDiskActivity>,
  calls: ReturnType<typeof createXtDosCalls>, links: ReturnType<typeof createXtDosFileLinks>,
  browseMemory: (address: number) => void, browseCall: (call: DosCall) => void,
  browseActivity: (regions: readonly Fat12Region[], label: string, operations?: number | readonly number[]) => void,
  watch: (point: XtFileCondition) => void, changed: () => void) {
  const at = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-${name}]`)!;
  const panel = at("disk-files"), status = at("disk-files-status"), choice = at<HTMLSelectElement>("disk-file-choice");
  const output = at("disk-file-detail"), transfers = at("disk-file-transfers");
  const drives = at<HTMLSelectElement>("disk-drive"), partitions = at<HTMLSelectElement>("disk-partition");
  const folders = at<HTMLSelectElement>("disk-directory"), open = at<HTMLButtonElement>("disk-open");
  const offset = at<HTMLInputElement>("disk-offset"), form = at<HTMLFormElement>("disk-byte");
  const rootPath = "\\";
  let drive: XtFileDrive | undefined, slot: number | undefined, directory = rootPath, selected = "";
  let focus: { readonly offset: number; readonly length: number } | undefined;
  let captured: DosFileLink | undefined, locate: number | undefined;
  let image: Fat12Bytes | null | undefined, volume: Fat12Volume | undefined;
  let revision = -1, dosRevision = -1, error = "", notice = "";

  function action(label: string, click: () => void) {
    const link = document.createElement("button"); link.type = "button"; link.className = "lab-memory-link";
    link.textContent = label; link.onclick = click; return link;
  }
  function button(label: string, regions: readonly Fat12Region[], operation?: number) {
    const link = action(label, () => browseActivity(regions, label, operation));
    link.title = "Show matching sector activity"; return link;
  }
  function details(image: Fat12Bytes, volume: Fat12Volume, drive: XtFileDrive, entry: Fat12Entry): void {
    const regions = fat12FileRegions(volume, entry), info = document.createElement("p");
    info.className = "lab-hint";
    const attributes = [[1, "read-only"], [2, "hidden"], [4, "system"], [32, "archive"]] as const;
    info.textContent = `${entry.kind} · ${entry.size.toLocaleString()} bytes · attributes $${hex(entry.attributes, 2)}`
      + attributes.filter(([bit]) => entry.attributes & bit).map(([, name]) => ` · ${name}`).join("");
    output.append(info, button(`Activity for ${entry.name}`, regions));
    if (entry.kind === "file") {
      const observed = document.createElement("div");
      for (const link of links.forEntry(drive, entry, calls.entries()).reverse()) {
        const { call } = link;
        const row = document.createElement("p"); row.className = "lab-hint";
        row.append(action(`DOS #${call.id} · ${call.service.name}`, () => browseCall(call)),
          " · ", action(`File +$${hex(link.range.offset, 4)} · ${link.range.length} bytes`, () => selectRange(link)),
          " · RAM ", memoryLink(link.memory[0]!.address, browseMemory, `$${hex(link.memory[0]!.address, 5)}`));
        if (focus) {
          const start = focus.offset;
          const span = link.memory.find(m => start >= m.fileOffset && start < m.fileOffset + m.length);
          if (span) {
            const address = span.address + start - span.fileOffset;
            row.append(` · +$${hex(start, 4)} at `, memoryLink(address, browseMemory, `$${hex(address, 5)}`));
          }
        }
        observed.append(row);
      }
      if (observed.childElementCount) {
        const title = document.createElement("h2"); title.textContent = "DOS calls and program buffers";
        output.append(title, observed);
      }
    }
    const chain = document.createElement("p"); chain.className = "basic-readout";
    chain.textContent = `Chain: ${[...entry.clusters, entry.ending].join(" → ")}`; output.append(chain);
    for (const issue of entry.issues) { const p = document.createElement("p"); p.className = "basic-message"; p.textContent = issue; output.append(p); }
    const allocation = document.createElement("details"), summary = document.createElement("summary");
    summary.textContent = "Directory, FAT and data ranges"; allocation.open = regions.length <= 8 && !focus; allocation.append(summary);
    for (const region of regions) {
      const row = document.createElement("p"); row.className = "lab-hint";
      const first = Math.floor(region.offset / 512), last = Math.floor((region.offset + region.length - 1) / 512);
      const sectors = first === last ? String(first) : `${first}–${last}`;
      row.append(button(region.label, [region]), ` · ${drive === "C" ? "LBA" : "sector"} ${sectors}`);
      if (region.kind === "directory" && drive === "C") {
        row.append(` · DOS sector ${first - volume.offset / 512} · slot ${region.offset % 512 / 32}`);
      }
      row.append(` · image +$${hex(region.offset, 5)} · ${region.length} allocated bytes`);
      if (region.fileOffset !== undefined) row.append(` · ${region.fileBytes} file bytes at +${region.fileOffset} · ${region.length - region.fileBytes!} slack bytes`);
      if (region.kind === "fat") {
        row.append(` · entry $${hex(volume.fat[region.cluster!]!, 3)}`);
      }
      allocation.append(row);
    }
    output.append(allocation);
    if (entry.issues.length || !volume.allocationSafe) {
      transfers.textContent = "Cannot match transfers to an incomplete or inconsistent allocation.";
      return;
    }
    let activityRegions = regions;
    if (focus) {
      activityRegions = fat12FileSectors(regions, focus.offset, focus.length);
      if (activityRegions.reduce((n, r) => n + r.length, 0) !== focus.length) {
        transfers.textContent = "Cannot locate these file bytes in the mounted disk’s allocation."; return;
      }
      const fields = document.createElement("div");
      for (const span of activityRegions) {
        const row = document.createElement("p"), sector = Math.floor(span.offset / 512);
        row.className = "basic-readout";
        const bytes = Array.from(image.slice(span.offset, span.offset + span.length));
        const text = bytes.map(b => b >= 32 && b <= 126 ? String.fromCharCode(b) : ".").join("");
        const dump = bytes.map(b => hex(b, 2)).join(" ");
        row.append(`File +$${hex(span.fileOffset!, 4)} · ${dump}  |${text}| · cluster ${span.cluster} · `,
          button(xtDiskSectorLabel(drive, sector), [span]), ` +$${hex(span.offset % 512, 3)} · image +$${hex(span.offset, 5)}`);
        fields.append(row);
      }
      output.prepend(fields);
    }
    const matches = xtFileTransfers(activityRegions, activity.entries());
    if (!matches.length) transfers.textContent = "No retained DMA spans overlap the selected disk ranges. Record disk activity and run a DOS read or write.";
    for (const match of [...matches].reverse()) {
      const row = document.createElement("p"); row.className = "lab-hint";
      const region = { drive, kind: match.kind, label: match.label, offset: match.offset, length: match.bytes };
      const arrow = match.direction === "disk-to-memory" ? "→" : "←";
      row.append(button(`#${match.operation} ${match.label}`, [region], match.operation), ` · image +$${hex(match.offset, 5)}`);
      if (match.fileOffset !== undefined) row.append(` · file +$${hex(match.fileOffset, 4)}`);
      row.append(` · DMA ${drive === "C" ? 3 : 2} · ${match.bytes} ${match.bytes === 1 ? "byte" : "bytes"} ${arrow} RAM `,
        memoryLink(match.address, browseMemory, `$${hex(match.address, 5)}`));
      const last = match.address + match.bytes - 1;
      if (match.bytes > 1) row.append("–", memoryLink(last, browseMemory, `$${hex(last, 5)}`));
      transfers.append(row);
    }
  }

  function reset(next?: XtFileDrive): void {
    drive = next; slot = undefined; image = undefined; volume = undefined; revision = -1;
    selected = ""; directory = rootPath; captured = undefined; focus = undefined; locate = undefined; notice = "";
  }
  function selectRange(link: DosFileLink): void {
    reset(link.drive); captured = link;
    if (link.entry) { directory = link.entry.directory; selected = link.entry.path; }
    changed();
  }
  function chooseFolder(path: string): void {
    directory = path; selected = ""; focus = undefined; notice = ""; revision = -1; changed();
  }
  drives.onchange = () => { reset(drives.value as XtFileDrive); changed(); };
  partitions.onchange = () => { reset("C"); slot = Number(partitions.value); changed(); };
  folders.onchange = () => chooseFolder(folders.value);
  open.onclick = () => chooseFolder(selected + rootPath);
  choice.onchange = () => { selected = choice.value; focus = undefined; notice = ""; revision = -1; changed(); };
  at("disk-files-refresh").onclick = () => { captured = undefined; image = undefined; revision = -1; changed(); };
  at("disk-entire").onclick = () => { focus = undefined; notice = ""; revision = -1; changed(); };
  form.onsubmit = event => {
    event.preventDefault();
    const entry = volume?.directories.get(directory)?.find(e => e.path === selected);
    const start = parseInt(offset.value, 16);
    if (!entry || !Number.isInteger(start) || start < 0 || start >= entry.size) {
      offset.setCustomValidity("Choose a hexadecimal offset within the file."); offset.reportValidity(); return;
    }
    focus = { offset: start, length: Math.min(16, entry.size - start) }; notice = ""; revision = -1; changed();
    const direction = event.submitter?.dataset.diskWatch;
    if (drive && (direction === "read" || direction === "write")) {
      const phase = at<HTMLSelectElement>("disk-phase").value === "dos" ? "dos" : "dma";
      watch({ kind: "file", path: drive + ":" + entry.path, offset: start, phase, direction });
    }
  };
  offset.oninput = () => offset.setCustomValidity("");

  function readVolume(bytes: Fat12Bytes | null, drive: XtFileDrive): void {
    image = bytes; volume = undefined; error = ""; revision = -1;
    partitions.replaceChildren();
    if (!bytes) { error = `Drive ${drive} is empty.`; return; }
    try {
      if (drive === "C") {
        const table = dosPartitions(bytes);
        for (const p of table) {
          const type = p.type === 1 ? "FAT12" : "type $" + hex(p.type, 2);
          const title = `#${p.slot}${p.active ? " active" : ""} · ${type} · LBA ${p.start}–${p.start + p.sectors - 1}`;
          partitions.add(new Option(title, String(p.slot)));
        }
        if (locate !== undefined) {
          const sector = Math.floor(locate / 512);
          slot = table.find(p => sector >= p.start && sector < p.start + p.sectors)?.slot;
        }
        slot ??= xtDosPartition(table)?.slot ?? table.find(p => p.type === 1)?.slot ?? table[0]?.slot;
        partitions.value = String(slot);
      }
      volume = xtFat12(bytes, drive, slot);
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
  }
  function showFiles(bytes: Fat12Bytes, volume: Fat12Volume, drive: XtFileDrive): void {
    if (locate !== undefined) {
      const found = fat12Locate(volume, locate);
      notice = found?.fileOffset !== undefined ? "" : `Image +$${hex(locate, 5)} · `
        + (found ? "Directory or allocation slack." : "No matching file in this allocation.");
      locate = undefined;
      if (found) {
        directory = found.entry.directory; selected = found.entry.path;
        if (found.fileOffset !== undefined) focus = { offset: found.fileOffset, length: 1 };
      }
    }
    if (!volume.directories.has(directory)) directory = rootPath;
    folders.replaceChildren(...Array.from(volume.directories.keys(), path => new Option(path, path)));
    folders.value = directory;
    const entries = volume.directories.get(directory)!;
    choice.replaceChildren(...entries.map(e => new Option(`${e.name} · ${e.kind === "file" ? `${e.size} bytes` : e.kind}`, e.path)));
    const entry = entries.find(e => e.path === selected)
      ?? (!selected && !notice ? entries.find(e => e.kind === "file") ?? entries[0] : undefined);
    choice.value = entry?.path ?? "";
    choice.disabled = entries.length === 0;
    status.textContent = `FAT12 · ${entries.length} entries · ${volume.sectorsPerCluster} sectors per cluster · ${volume.clusterCount} data clusters · root at +$${hex(volume.rootOffset, 5)}`;
    at("disk-files-warnings").textContent = [notice, ...volume.warnings].filter(Boolean).join(" ");
    if (!entry) {
      if (selected) output.textContent = `${selected} is not on the mounted disk.`;
      else if (!entries.length) output.textContent = "This folder is empty.";
      return;
    }
    selected = entry.path;
    open.hidden = entry.kind !== "directory" || !volume.directories.has(selected + rootPath);
    at("disk-watches").hidden = drive === "C" && slot !== xtDosPartition(dosPartitions(bytes))?.slot;
    form.hidden = entry.kind !== "file" || !entry.size;
    offset.setCustomValidity(""); offset.value = hex(focus?.offset ?? 0, 4);
    at("disk-entire").hidden = !focus;
    at("disk-file-transfers-title").hidden = false;
    details(bytes, volume, drive, entry);
  }
  return {
    select(name: string, range?: { readonly offset: number; readonly length: number }): void {
      reset("A"); selected = rootPath + name; focus = range; changed();
    },
    locate(next: XtFileDrive, byte: number): void { reset(next); locate = byte; },
    selectRange, reset,
    refresh(io: XtIo, running: boolean): void {
      if (panel.hidden) return;
      if (running) {
        revision = -1;
        panel.inert = true;
        status.textContent = "Pause to inspect current files."; return;
      }
      panel.inert = false;
      drive ??= xtDiskImage(io, "C") ? "C" : "A";
      drives.value = drive;
      const next = xtDiskImage(io, drive);
      if (next !== image) readVolume(next, drive);
      if (revision === activity.revision && dosRevision === calls.revision) return;
      revision = activity.revision; dosRevision = calls.revision;
      output.replaceChildren(); transfers.replaceChildren();
      at("disk-files-warnings").textContent = "";
      at("disk-partition-label").hidden = !!captured || !partitions.length;
      at("disk-browser").hidden = !!captured || !volume;
      at("disk-file-transfers-title").hidden = form.hidden = open.hidden = true;
      if (captured) {
        status.textContent = "Captured at the DOS return. Refresh files to inspect the current disk.";
        if (captured.entry && captured.epoch === activity.epoch) {
          output.append(action(`Browse current ${drive}:${captured.entry.path}`, () => { captured = undefined; revision = -1; changed(); }));
        }
        showDosFileLink(output, captured, captured.epoch === activity.epoch, browseMemory, browseActivity);
      } else if (volume && image) showFiles(image, volume, drive);
      else status.textContent = error;
    },
  };
}
