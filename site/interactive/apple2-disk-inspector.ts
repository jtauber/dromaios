import type { Apple2DiskII } from "../../src/components/devices/apple2-disk-ii.js";
import { dos33LogicalSectors } from "../../src/components/devices/dos33-disk.js";
import { type dos33Catalogue, type dos33FileByteLookup, dos33FileLayout, sectorLabel, vtoc } from "./dos33-catalogue.js";
import { createApple2DiskTrace } from "./apple2-disk-trace.js";
import { apple2Directory, apple2FileAt } from "./apple2-file-stops.js";
import { createApple2FileStopsView } from "./apple2-file-stops-view.js";
import { describeLanguageByte } from "./apple2-inspection.js";
import { hex } from "./apple2-explorer.js";
import { createApple2DiskTrackInspector } from "./apple2-disk-track.js";
import { createDiskSectorDump } from "./apple2-disk-bytes.js";
import type { createApple2Session } from "./apple2-session.js";
import { prodosPosition, prodosFileLocation, prodosSector, prodosSparsePointer, type ProdosCatalogue, type ProdosFile } from "./prodos-catalogue.js";
import { fileKey, prodosRows, prodosSelection, prodosSummary } from "./apple2-prodos.js";
import type { ProdosWatch } from "./apple2-prodos-changes.js";
import { describeDifferences, describeWrite, type ProdosWrite } from "./apple2-prodos-writes.js";
import { mliDescription, type MliCall } from "./apple2-mli.js";

/** File rows browse the committed image. Trace rows keep the bytes at the time of transfer. */
export function createApple2DiskInspector(root: HTMLElement, browse: (tool: "memory" | "code", address: number) => void,
  machine: () => ReturnType<typeof createApple2Session>["machine"], showActivity: (index: number) => void,
  watch: (point: ProdosWatch) => void, showCall: (call: MliCall) => void) {
  const panel = root.querySelector<HTMLElement>("[data-dos-inspector]");
  if (!panel) return undefined;
  const source = panel.querySelector<HTMLSelectElement>("[data-dos-source]")!;
  const sector = panel.querySelector<HTMLSelectElement>("[data-dos-sector]")!;
  const trackControl = panel.querySelector<HTMLElement>("[data-dos-track-control]")!;
  const track = panel.querySelector<HTMLInputElement>("[data-dos-track]")!;
  const summary = panel.querySelector<HTMLElement>("[data-prodos-summary]")!;
  const help = panel.querySelector<HTMLElement>("[data-prodos-help]")!;
  const block = panel.querySelector<HTMLInputElement>("[data-prodos-block]")!;
  const fileOffset = panel.querySelector<HTMLInputElement>("[data-disk-file-offset]")!;
  const openFile = panel.querySelector<HTMLButtonElement>("[data-prodos-file]")!;
  const entry = panel.querySelector<HTMLButtonElement>("[data-prodos-entry]")!;
  const watchName = panel.querySelector<HTMLButtonElement>("[data-prodos-watch-name]")!;
  const watchBlock = panel.querySelector<HTMLButtonElement>("[data-prodos-watch-block]")!;
  const target = panel.querySelector<HTMLButtonElement>("[data-prodos-target]")!;
  let volume: ProdosCatalogue | undefined, file: ProdosFile | undefined;
  let dosFile: ReturnType<typeof dos33FileLayout> | undefined;
  let trackNumber = 0, blockNumber = 2;
  const encoded = createApple2DiskTrackInspector(panel);
  const detail = panel.querySelector<HTMLElement>("[data-dos-detail]")!;
  const selection = panel.querySelector<HTMLElement>("[data-dos-byte]")!;
  const dump = createDiskSectorDump(panel.querySelector<HTMLElement>("[data-dos-dump]")!, showSelection);
  let medium: ReturnType<Apple2DiskII["inspectMedium"]> = null;
  let image: readonly number[] | null = null, catalogue: ReturnType<typeof dos33Catalogue> | undefined, notice = "";
  const trace = createApple2DiskTrace(), { rwts, writes } = trace;
  const fileStops = createApple2FileStopsView(panel, trace, root.querySelector<HTMLInputElement>("[data-disk-record]")!);
  let readNumber = 0, writeNumber = 0, followLatest = true;
  const clear = panel.querySelector<HTMLButtonElement>("[data-dos-clear]")!;
  const memory = panel.querySelector<HTMLButtonElement>("[data-dos-memory]")!;
  const matchingRead = panel.querySelector<HTMLButtonElement>("[data-dos-matching-read]")!;
  const matchingWrite = panel.querySelector<HTMLButtonElement>("[data-dos-matching-write]")!;
  const writer = panel.querySelector<HTMLButtonElement>("[data-dos-writer]")!;
  const activity = panel.querySelector<HTMLButtonElement>("[data-dos-activity]")!;
  const path = panel.querySelector<HTMLElement>("[data-bload-path]")!;
  const base = path.querySelector<HTMLElement>("[data-bload-base]")!;
  const direct = path.querySelector<HTMLElement>("[data-bload-direct]")!;
  const physical = path.querySelector<HTMLElement>("[data-bload-physical]")!;
  function link(key: string, label: string, tool: "memory" | "code", address?: number) {
    const button = path.querySelector<HTMLButtonElement>(`[data-bload-${key}]`)!;
    button.hidden = address === undefined;
    if (address === undefined) return;
    button.textContent = `${label} $${hex(address)}`;
    button.onclick = () => browse(tool, address);
  }
  function showLoad(index: number, byte: number) {
    const store = trace.bload.destination(index, byte);
    path.hidden = !store;
    if (!store) return;
    base.textContent = `Header $${hex(store.header)} · loaded at $${hex(store.base)}`;
    direct.hidden = store.buffer !== undefined;
    link("read", "LDA at", "code", store.sourcePc);
    link("buffer", "Buffer", "memory", store.buffer);
    link("store", "STA at", "code", store.pc);
    physical.hidden = !store.bank;
    if (store.bank) {
      physical.textContent = describeLanguageByte(machine(), store.bank, store.address);
      const progress = trace.bload.progress;
      if (progress) base.textContent += ` · ${progress.copied.toLocaleString("en-US")} of ${progress.length.toLocaleString("en-US")} bytes traced`;
    }
    link("destination", store.bank ? "Mapped" : "RAM", "memory", store.address);
  }
  let fileBytes: ReturnType<typeof dos33FileByteLookup> | undefined;
  type Row = { buffer?: number; key: string; index: number; label: string; detail: string; bytes?: readonly number[] };
  let rows: Row[] = [];
  function showSelection(): void {
    const row = rows[sector.selectedIndex], offset = dump.offset;
    selection.hidden = !row || !image;
    activity.hidden = selection.hidden;
    memory.hidden = row?.buffer === undefined;
    matchingRead.hidden = matchingWrite.hidden = openFile.hidden = target.hidden = path.hidden = true;
    watchName.hidden = watchBlock.hidden = true;
    fileOffset.setCustomValidity("");
    fileOffset.value = "";
    fileStops.select();
    if (!row || !image) return;
    activity.textContent = `T${row.index >> 4} P${dos33LogicalSectors.indexOf(row.index % 16)} activity`;
    activity.onclick = () => showActivity(row.index);
    const location = row.index * 256 + offset, byte = row.bytes?.[offset] ?? image[location]!;
    const parts = [`Byte $${hex(byte, 2)}`, `${sectorLabel(row.index)} offset $${hex(offset, 2)}`, `image offset $${hex(location, 5)}`];
    const hit = trace.hit;
    if (hit?.pending && source.value === "writes" && row.key === String(hit.number) && offset === hit.byte) {
      parts.push(`${hit.point.name} file offset $${hex(hit.point.offset, 2)} · ${hit.driver === "ProDOS" ? "Directory EOF pending" : "T/S link pending in RAM"}`);
      fileStops.select(hit.point);
    } else {
      const owner = apple2FileAt(image, row.index, offset);
      const binary = owner && catalogue?.files.find(f => f.name === owner.name)?.type === "B";
      fileStops.select(owner, binary);
      if (binary) showLoad(row.index, offset);
    }
    const logical = dosFile?.sectors[sector.selectedIndex]?.fileSector;
    for (const match of fileBytes?.(row.index, offset) ?? []) {
      parts.push(`${match.name} file offset $${hex(match.fileOffset, 2)}`);
      if (!match.padding && logical === Math.floor(match.fileOffset / 256)) fileOffset.value = hex(match.fileOffset, 2);
      if (match.payloadOffset !== undefined) parts.push(`payload offset $${hex(match.payloadOffset, 2)}`);
      if (match.padding) parts.push("outside the declared length");
    }
    if (volume) {
      const pos = prodosPosition(row.index, offset);
      parts[2] = `DOS-order image offset $${hex(location, 5)} · .po offset $${hex(pos.block * 512 + pos.offset, 5)}`;
      const current = prodosSelection(volume, image, row.index, offset);
      parts.push(current.text);
      const name = current.file?.path, mounted = volume.path;
      if (name && volume.fileAtPath(name)) {
        watchName.hidden = false;
        watchName.title = name;
        watchName.onclick = () => watch({ phase: "filename", path: name });
      }
      watchBlock.hidden = false;
      watchBlock.title = `${mounted} · block ${pos.block}`;
      watchBlock.onclick = () => watch({ phase: "block", volume: mounted, block: pos.block });
      if (current.file && current.file !== file) {
        openFile.hidden = false;
        openFile.value = fileKey(current.file);
        openFile.textContent = `Show ${current.file.path}`;
      }
      if (current.offset !== undefined && current.file === file) fileOffset.value = hex(current.offset, 2);
      if (current.target !== undefined) {
        target.hidden = false;
        target.value = String(current.target);
        target.textContent = `Go to block ${current.target}`;
      }
    }
    selection.textContent = parts.join(" · ");
    if (row.buffer !== undefined) {
      const { language } = machine();
      memory.disabled = row.buffer >= 0xd000 && (!language.ramRead() || language.bank2());
      memory.textContent = `Browse live ${row.buffer >= 0xd000 ? "LC bank 1" : "RAM"} $${hex(row.buffer + offset)}`
        + (memory.disabled ? " (unmapped)" : "");
    }
    if (source.value !== "reads") {
      const read = rwts.reads.filter(read => read.track * 16 + read.sector === row.index).at(-1);
      if (read) {
        matchingRead.hidden = false;
        matchingRead.value = String(read.number);
        matchingRead.textContent = `Show ${read.driver ?? "DOS"} read #${read.number} → $${hex(read.buffer + offset)}`;
      }
    }
    if (source.value !== "writes") {
      const last = writes.filter(({ write }) => write.track * 16 + write.sector === row.index).at(-1);
      if (last) {
        matchingWrite.hidden = false;
        matchingWrite.value = String(last.number);
        matchingWrite.textContent = `Show write #${last.number}` + (last.buffer === undefined ? "" : ` from $${hex(last.buffer + offset)}`);
      }
    }
  }
  function showBytes(): void {
    const row = rows[sector.selectedIndex];
    const base = row ? row.index * 256 : 0;
    dump.show(row && image ? row.bytes ?? image.slice(base, base + 256) : undefined,
      row?.buffer ?? base, row?.buffer === undefined ? 5 : 4);
    showSelection();
    if (row) detail.textContent = `${sectorLabel(row.index)} · image offset $${hex(row.index * 256, 5)}. ${row.detail}`;
    writer.hidden = true;
    const write = source.value === "writes" && writes.find(w => String(w.number) === row?.key)?.prodos;
    if (write) {
      detail.textContent += ` ${describeWrite(write)} · ${describeDifferences(write)}.`;
      const call = trace.mli.writer(write);
      if (call) {
        writer.hidden = false;
        writer.textContent = `Show MLI · $${hex(call.pc)} ${mliDescription(call, false)}`;
        writer.onclick = () => {
          const current = trace.mli.writer(write);
          if (current) showCall(current);
        };
      }
    }
    if (row?.bytes && image) {
      const mounted = image, offset = row.index * 256;
      detail.textContent += row.bytes.every((byte, i) => byte === mounted[offset + i])
        ? " All 256 captured bytes match the mounted sector." : " The captured bytes differ from the mounted sector.";
    }
    encoded.show(medium, image, row);
  }
  function showSource(preferred: string | { index: number } = ""): void {
    rows = []; detail.textContent = notice;
    trackControl.hidden = source.value !== "track";
    file = volume?.files.find(item => fileKey(item) === source.value);
    entry.hidden = !file;
    summary.hidden = help.hidden = !volume;
    if (volume) summary.textContent = prodosSummary(volume, file);
    block.closest("label")!.hidden = source.value !== "blocks";
    dosFile = undefined;
    if (image && source.value === "writes") {
      detail.textContent = "No completed writes in this trace.";
      rows = writes.map(({ number, write, buffer, driver, prodos }) => ({ key: String(number), index: write.track * 16 + write.sector,
        label: `Write #${number}` + (prodos ? ` · ${prodos.role}` : "") + (buffer === undefined ? "" : ` ← $${hex(buffer)}`), buffer,
        detail: "Captured when this data field was committed." + (buffer === undefined ? "" : ` ${driver} wrote from $${hex(buffer)}–$${hex(buffer + 255)}.`), bytes: write.bytes }));
    } else if (image && source.value === "reads") {
      detail.textContent = "No recognized sector reads in this trace.";
      rows = rwts.reads.map(({ number, track, sector, buffer, bytes, driver }) => ({
        key: String(number), index: track * 16 + sector, label: `Read #${number} → $${hex(buffer)}`, buffer, bytes,
        detail: `${driver ?? "RWTS"} returned these 256 bytes in ${buffer >= 0xd000 ? "LC bank 1" : "RAM"} $${hex(buffer)}–$${hex(buffer + 255)}.`,
      }));
    } else if (image && source.value === "track") {
      rows = Array.from({ length: 16 }, (_, i) => ({ key: String(i), index: trackNumber * 16 + i,
        label: "Stored sector", detail: "Decoded bytes in DOS image order." }));
    } else if (image && volume) {
      rows = prodosRows(volume, file, source.value === "blocks" ? blockNumber : undefined);
    } else if (image && source.value === "volume") {
      rows = [{ key: "vtoc", index: vtoc, label: "Volume table", detail: notice || `Volume ${catalogue?.number}. The first catalogue pointer is at +$01.` },
        { key: "boot", index: 0, label: "Boot sector", detail: "Compare these first 256 disk bytes with RAM at $0800 after the slot ROM loads the sector." },
        ...(catalogue?.sectors ?? []).map(index => ({ key: String(index), index, label: "Catalogue", detail: "The next catalogue pointer is at +$01." }))];
    } else if (image && catalogue) {
      const file = catalogue.files.find(file => String(file.entry) === source.value);
      if (file) {
        try {
          dosFile = dos33FileLayout(image, file);
          rows = dosFile.sectors.map(row => ({ ...row, key: `${row.label} ${row.index}` }));
        } catch (error) { detail.textContent = `${file.name}: ${(error as Error).message}`; }
      }
    }
    fileOffset.closest("label")!.hidden = !dosFile && (!file || file.kind > 3);
    sector.replaceChildren(...rows.map(row => new Option(`${row.label} · ${sectorLabel(row.index)}`, row.key)));
    sector.size = Math.min(7, Math.max(2, rows.length));
    sector.disabled = !rows.length;
    const isTrace = source.value === "writes" || source.value === "reads";
    const selected = rows.find(row => typeof preferred === "string" ? row.key === preferred : row.index === preferred.index);
    if (!(isTrace && followLatest) && selected) sector.value = selected.key;
    else sector.selectedIndex = isTrace ? rows.length - 1 : 0;
    clear.disabled = !rows.length; clear.hidden = !isTrace;
    clear.textContent = source.value === "reads" ? "Clear read trace" : "Clear write trace";
    showBytes();
  }
  function showImage(): void {
    const selection = source.value, selectedSector = sector.value;
    const directory = image && apple2Directory(image);
    catalogue = directory?.catalogue; volume = directory?.volume; fileBytes = directory?.lookup;
    notice = directory ? directory.notice ?? "" : "No disk mounted.";
    source.replaceChildren(new Option(volume ? `ProDOS ${volume.path} · Volume and directory` : "Volume and catalogue", "volume"),
      ...(volume ? [new Option("ProDOS blocks", "blocks")] : []),
      new Option("Track sectors", "track"), new Option("Sector write trace", "writes"),
      new Option(volume ? "Sector read trace" : "DOS sector read trace", "reads"),
      ...(volume?.files ?? []).map(item => new Option(`${item.type} ${item.path}`, fileKey(item))),
      ...(catalogue?.files ?? []).map(file => new Option(`${file.locked ? "*" : ""}${file.type} ${String(file.count).padStart(3, "0")} ${file.name}`, String(file.entry))));
    source.disabled = !image;
    if (Array.from(source.options).some(option => option.value === selection)) source.value = selection;
    showSource(selectedSector);
  }
  function browseBinary(name: string, index: number, byte: number): void {
    const binary = catalogue?.files.find(f => f.type === "B" && f.name === name);
    if (!binary) return;
    source.value = String(binary.entry);
    dump.select(byte);
    showSource({ index });
    path.scrollIntoView({ block: "nearest" });
  }
  function browseImage(address: number): void {
    if (!image || address < 0 || address >= image.length) return;
    const index = address >> 8, offset = address & 255;
    const store = trace.bload.destination(index, offset);
    if (store) return browseBinary(store.name, index, offset);
    dump.select(offset);
    const owner = volume && prodosSelection(volume, image, index, offset).file;
    if (owner) {
      source.value = fileKey(owner);
      showSource(String(index));
    } else if (volume) {
      // Deleted and reserved blocks have no file row. Keep the bitmap
      // state visible when following a link from an earlier MLI return.
      source.value = "blocks";
      blockNumber = prodosPosition(index, offset).block;
      block.value = String(blockNumber);
      showSource(String(index));
    } else {
      source.value = "track"; trackNumber = index >> 4; track.value = String(trackNumber);
      showSource(String(index % 16));
    }
    summary.parentElement!.scrollIntoView({ block: "start" });
  }
  source.onchange = () => {
    followLatest = true;
    if (volume) dump.reset();
    showSource();
  };
  block.onchange = () => {
    if (block.validity.valid) blockNumber = block.valueAsNumber;
    block.value = String(blockNumber);
    showSource();
  };
  fileOffset.oninput = () => fileOffset.setCustomValidity("");
  fileOffset.onchange = () => {
    fileStops.select();
    if (!fileOffset.reportValidity()) return;
    const offset = parseInt(fileOffset.value, 16);
    if (dosFile) {
      const location = dosFile.locate(offset);
      if (!location) {
        fileOffset.setCustomValidity("Offset outside the file or no unique T/S list for this position.");
        fileOffset.reportValidity();
        return;
      }
      sector.selectedIndex = dosFile.sectors.indexOf(location.sector);
      dump.select(location.byte);
      showBytes();
      if (location.hole) {
        fileOffset.value = hex(offset, 2);
        selection.textContent += ` · No data sector for file offset $${fileOffset.value}. Selected its empty T/S pair.`;
      }
      return;
    }
    if (!file) return;
    const location = prodosFileLocation(file, offset);
    if (location) { dump.select(location.byte); showSource(String(location.sector)); }
    else {
      const pointer = prodosSparsePointer(file, offset);
      if (pointer !== undefined) {
        browseImage(pointer);
        fileOffset.value = hex(offset, 2);
        if (volume?.fileAtPath(file.path) === file) fileStops.select({ name: file.path, offset });
        return;
      }
      fileOffset.setCustomValidity(offset >= file.size ? "Offset is beyond the end of the file." : "No allocated block at this offset.");
      fileOffset.reportValidity();
    }
  };
  openFile.onclick = () => {
    const index = rows[sector.selectedIndex]?.index;
    source.value = openFile.value; showSource(String(index));
  };
  entry.onclick = () => {
    if (!file) return;
    dump.select(file.entryOffset & 255);
    showSource(String(prodosSector(file.entryBlock, file.entryOffset >> 8)));
  };
  target.onclick = () => {
    source.value = "blocks"; block.value = target.value; blockNumber = block.valueAsNumber;
    dump.reset(); showSource();
  };
  track.onchange = () => {
    if (track.validity.valid && Number.isInteger(track.valueAsNumber)) trackNumber = track.valueAsNumber;
    else track.value = String(trackNumber);
    showSource(sector.value);
  };
  sector.onchange = () => { followLatest = sector.selectedIndex === rows.length - 1; showBytes(); };
  clear.onclick = () => {
    if (source.value === "reads") { rwts.clear(); readNumber = 0; }
    else { trace.clearWrites(); writeNumber = 0; }
    followLatest = true; showSource();
  };
  memory.onclick = () => {
    const address = rows[sector.selectedIndex]?.buffer;
    if (address !== undefined) browse("memory", address + dump.offset);
  };
  matchingRead.onclick = () => {
    if (!rwts.reads.some(read => String(read.number) === matchingRead.value)) { showSelection(); return; }
    source.value = "reads"; followLatest = false;
    showSource(matchingRead.value);
  };
  matchingWrite.onclick = () => {
    if (!writes.some(write => String(write.number) === matchingWrite.value)) { showSelection(); return; }
    source.value = "writes"; followLatest = false;
    showSource(matchingWrite.value);
  };
  showImage();
  return {
    trace, browseImage,
    browseWrite(write: ProdosWrite) {
      const row = writes.find(w => w.prodos === write);
      if (!row) return;
      source.value = "writes"; followLatest = false;
      dump.select(write.sample[0]?.offset ?? 0);
      showSource(String(row.number));
      detail.scrollIntoView({ block: "nearest" });
    },
    inspectHit(): void {
      const hit = trace.hit;
      if (!hit) return;
      if (hit.sparsePointer !== undefined) {
        browseImage(hit.sparsePointer);
        return;
      }
      if (hit.bload) {
        return browseBinary(hit.point.name, hit.index, hit.byte);
      }
      const read = hit.point.direction === "read" || hit.point.direction === "sector";
      if (hit.number === undefined || !(read ? rwts.reads : writes).some(item => item.number === hit.number)) {
        browseImage(hit.index * 256 + hit.byte);
        return;
      }
      source.value = read ? "reads" : "writes";
      followLatest = false; dump.select(hit.byte); showSource(String(hit.number));
      selection.scrollIntoView({ block: "center" });
    },
    browseSector(cylinder: number, logical: number): void {
      source.value = "track"; track.value = String(cylinder); trackNumber = cylinder;
      showSource(String(logical));
      panel.querySelector<HTMLDetailsElement>("[data-dos-encoded]")!.open = true;
      detail.scrollIntoView({ block: "nearest" });
    },
    refresh(controller: Apple2DiskII, update: boolean): void {
      const current = controller.inspectMedium();
      if (current !== medium) {
        medium = current; trace.connect(machine()); readNumber = writeNumber = 0; followLatest = true; image = null;
        source.value = "volume"; sector.selectedIndex = -1; dump.reset();
        showImage();
      }
      if (!update || !medium || !panel.getClientRects().length) return;
      const committed = medium.snapshot();
      const number = rwts.reads.at(-1)?.number ?? 0, sequence = trace.writeNumber;
      if (image !== committed) { image = committed; showImage(); }
      else if ((number !== readNumber && source.value === "reads") || (sequence !== writeNumber && source.value === "writes")) showSource(sector.value);
      else if (number !== readNumber || sequence !== writeNumber || !memory.hidden) showSelection();
      else if (rows[sector.selectedIndex]) showLoad(rows[sector.selectedIndex]!.index, dump.offset);
      readNumber = number; writeNumber = sequence;
    },
  };
}
