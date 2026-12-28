import type { Apple2DiskII } from "../../src/components/devices/apple2-disk-ii.js";
import { dos33LogicalSectors, type Dos33SectorWrite } from "../../src/components/devices/dos33-disk.js";
import { dos33Catalogue, dos33FileByteLookup, dos33FileSectors, sectorLabel, vtoc } from "./dos33-catalogue.js";
import { createDos33ReadTrace } from "./dos33-reads.js";
import { hex } from "./apple2-explorer.js";
import { createApple2DiskTrackInspector } from "./apple2-disk-track.js";
import { createDiskSectorDump } from "./apple2-disk-bytes.js";
import { ultima5WriteBuffer } from "./apple2-disk-buffers.js";
import type { createApple2Session } from "./apple2-session.js";
import { prodosCatalogue, prodosFileLocation, prodosSector, type ProdosCatalogue, type ProdosFile } from "./prodos-catalogue.js";
import { fileKey, prodosRows, prodosSelection, prodosSummary } from "./apple2-prodos.js";

/** File rows browse the committed image. Trace rows keep the bytes at the time of transfer. */
export function createApple2DiskInspector(root: HTMLElement, browseMemory: (address: number) => void,
  machine: () => ReturnType<typeof createApple2Session>["machine"], showActivity: (index: number) => void) {
  const panel = root.querySelector<HTMLElement>("[data-dos-inspector]");
  if (!panel) return undefined;
  const source = panel.querySelector<HTMLSelectElement>("[data-dos-source]")!;
  const sector = panel.querySelector<HTMLSelectElement>("[data-dos-sector]")!;
  const trackControl = panel.querySelector<HTMLElement>("[data-dos-track-control]")!;
  const track = panel.querySelector<HTMLInputElement>("[data-dos-track]")!;
  const summary = panel.querySelector<HTMLElement>("[data-prodos-summary]")!;
  const help = panel.querySelector<HTMLElement>("[data-prodos-help]")!;
  const block = panel.querySelector<HTMLInputElement>("[data-prodos-block]")!;
  const fileOffset = panel.querySelector<HTMLInputElement>("[data-prodos-offset]")!;
  const openFile = panel.querySelector<HTMLButtonElement>("[data-prodos-file]")!;
  const entry = panel.querySelector<HTMLButtonElement>("[data-prodos-entry]")!;
  const target = panel.querySelector<HTMLButtonElement>("[data-prodos-target]")!;
  let volume: ProdosCatalogue | undefined, file: ProdosFile | undefined;
  let trackNumber = 0, blockNumber = 2;
  const encoded = createApple2DiskTrackInspector(panel);
  const detail = panel.querySelector<HTMLElement>("[data-dos-detail]")!;
  const selection = panel.querySelector<HTMLElement>("[data-dos-byte]")!;
  const dump = createDiskSectorDump(panel.querySelector<HTMLElement>("[data-dos-dump]")!, showSelection);
  let medium: ReturnType<Apple2DiskII["inspectMedium"]> = null, detach: (() => void) | undefined;
  let image: readonly number[] | null = null, catalogue: ReturnType<typeof dos33Catalogue> | undefined, notice = "";
  const trace = createDos33ReadTrace();
  let readNumber = 0, writeNumber = 0, sequence = 0, followLatest = true;
  const writes: { number: number; write: Dos33SectorWrite; buffer?: number }[] = [];
  const clear = panel.querySelector<HTMLButtonElement>("[data-dos-clear]")!;
  const memory = panel.querySelector<HTMLButtonElement>("[data-dos-memory]")!;
  const matchingRead = panel.querySelector<HTMLButtonElement>("[data-dos-matching-read]")!;
  const matchingWrite = panel.querySelector<HTMLButtonElement>("[data-dos-matching-write]")!;
  const activity = panel.querySelector<HTMLButtonElement>("[data-dos-activity]")!;
  let fileBytes: ReturnType<typeof dos33FileByteLookup> | undefined;
  type Row = { buffer?: number; key: string; index: number; label: string; detail: string; bytes?: readonly number[] };
  let rows: Row[] = [];
  function showSelection(): void {
    const row = rows[sector.selectedIndex], offset = dump.offset;
    selection.hidden = !row || !image;
    activity.hidden = selection.hidden;
    memory.hidden = row?.buffer === undefined;
    matchingRead.hidden = matchingWrite.hidden = openFile.hidden = target.hidden = true;
    fileOffset.setCustomValidity("");
    fileOffset.value = "";
    if (!row || !image) return;
    activity.textContent = `T${row.index >> 4} P${dos33LogicalSectors.indexOf(row.index % 16)} activity`;
    activity.onclick = () => showActivity(row.index);
    const location = row.index * 256 + offset, byte = row.bytes?.[offset] ?? image[location]!;
    const parts = [`Byte $${hex(byte, 2)}`, `${sectorLabel(row.index)} offset $${hex(offset, 2)}`, `image offset $${hex(location, 5)}`];
    for (const match of fileBytes?.(row.index, offset) ?? []) {
      parts.push(`${match.name} file offset $${hex(match.fileOffset, 2)}`);
      if (match.payloadOffset !== undefined) parts.push(`payload offset $${hex(match.payloadOffset, 2)}`);
    }
    if (volume) {
      const current = prodosSelection(volume, image, row.index, offset);
      parts.push(current.text);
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
      const read = trace.reads.filter(read => read.track * 16 + read.sector === row.index).at(-1);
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
    if (row?.bytes && image) {
      const mounted = image, offset = row.index * 256;
      detail.textContent += row.bytes.every((byte, i) => byte === mounted[offset + i])
        ? " All 256 captured bytes match the mounted sector." : " The captured bytes differ from the mounted sector.";
    }
    encoded.show(medium, image, row);
  }
  function showSource(preferred = ""): void {
    rows = []; detail.textContent = notice;
    trackControl.hidden = source.value !== "track";
    file = volume?.files.find(item => fileKey(item) === source.value);
    entry.hidden = !file;
    summary.hidden = help.hidden = !volume;
    if (volume) summary.textContent = prodosSummary(volume, file);
    block.closest("label")!.hidden = source.value !== "blocks";
    fileOffset.closest("label")!.hidden = !file || file.kind > 3;
    if (image && source.value === "writes") {
      detail.textContent = "No completed writes in this trace.";
      rows = writes.map(({ number, write, buffer }) => ({ key: String(number), index: write.track * 16 + write.sector,
        label: `Write #${number}` + (buffer === undefined ? "" : ` ← $${hex(buffer)}`), buffer,
        detail: "Captured when this data field was committed." + (buffer === undefined ? "" : ` Ultima V wrote from $${hex(buffer)}–$${hex(buffer + 255)}.`), bytes: write.bytes }));
    } else if (image && source.value === "reads") {
      detail.textContent = "No recognized sector reads in this trace.";
      rows = trace.reads.map(({ number, track, sector, buffer, bytes, driver }) => ({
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
        try { rows = dos33FileSectors(image, file).map(row => ({ ...row, key: `${row.label} ${row.index}` })); }
        catch (error) { detail.textContent = `${file.name}: ${(error as Error).message}`; }
      }
    }
    sector.replaceChildren(...rows.map(row => new Option(`${row.label} · ${sectorLabel(row.index)}`, row.key)));
    sector.size = Math.min(7, Math.max(2, rows.length));
    sector.disabled = !rows.length;
    const isTrace = source.value === "writes" || source.value === "reads";
    if (!(isTrace && followLatest) && rows.some(row => row.key === preferred)) sector.value = preferred;
    else sector.selectedIndex = isTrace ? rows.length - 1 : 0;
    clear.disabled = !rows.length; clear.hidden = !isTrace;
    clear.textContent = source.value === "reads" ? "Clear read trace" : "Clear write trace";
    showBytes();
  }
  function showImage(): void {
    const selection = source.value, selectedSector = sector.value;
    catalogue = volume = undefined; notice = "No disk mounted.";
    if (image) {
      try {
        volume = prodosCatalogue(image);
        if (!volume) catalogue = dos33Catalogue(image);
        notice = "";
      }
      catch (error) { notice = (error as Error).message; }
    }
    fileBytes = image && catalogue ? dos33FileByteLookup(image, catalogue.files) : undefined;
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
  function browseImage(address: number): void {
    if (!image || address < 0 || address >= image.length) return;
    const index = address >> 8, offset = address & 255;
    dump.select(offset);
    const owner = volume && prodosSelection(volume, image, index, offset).file;
    if (owner) {
      source.value = fileKey(owner);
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
    if (!file || !fileOffset.reportValidity()) return;
    const offset = parseInt(fileOffset.value, 16), location = prodosFileLocation(file, offset);
    if (location) { dump.select(location.byte); showSource(String(location.sector)); }
    else {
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
    if (source.value === "reads") { trace.clear(); readNumber = 0; }
    else { writes.length = 0; sequence = writeNumber = 0; }
    followLatest = true; showSource();
  };
  memory.onclick = () => {
    const address = rows[sector.selectedIndex]?.buffer;
    if (address !== undefined) browseMemory(address + dump.offset);
  };
  matchingRead.onclick = () => {
    if (!trace.reads.some(read => String(read.number) === matchingRead.value)) { showSelection(); return; }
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
    browseSector(cylinder: number, logical: number): void {
      source.value = "track"; track.value = String(cylinder); trackNumber = cylinder;
      showSource(String(logical));
      panel.querySelector<HTMLDetailsElement>("[data-dos-encoded]")!.open = true;
      detail.scrollIntoView({ block: "nearest" });
    },
    refresh(controller: Apple2DiskII, update: boolean): void {
      const current = controller.inspectMedium();
      if (current !== medium) {
        detach?.(); medium = current; trace.interrupt(); trace.clear(); readNumber = 0; writes.length = 0; sequence = writeNumber = 0; followLatest = true; image = null;
        source.value = "volume"; sector.selectedIndex = -1; dump.reset();
        detach = medium?.observeWrites(write => {
          writes.push({ number: ++sequence, write, buffer: ultima5WriteBuffer(machine(), write) });
          if (writes.length > 64) writes.shift();
        });
        showImage();
      }
      if (!update || !medium || !panel.getClientRects().length) return;
      const committed = medium.snapshot();
      const number = trace.reads.at(-1)?.number ?? 0;
      if (image !== committed) { image = committed; showImage(); }
      else if ((number !== readNumber && source.value === "reads") || (sequence !== writeNumber && source.value === "writes")) showSource(sector.value);
      else if (number !== readNumber || sequence !== writeNumber || !memory.hidden) showSelection();
      readNumber = number; writeNumber = sequence;
    },
  };
}
