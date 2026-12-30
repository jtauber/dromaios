import type { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { downloadDiskImage } from "./disk-download.js";
import { createEventStopList } from "./event-stop-list.js";
import { hex } from "./hex.js";
import { createMacBlockView } from "./mac128k-block-view.js";
import { macFileLocation, type MacFileAction, type MacFileByte } from "./mac128k-file-stops.js";
import type { Mac128kSession } from "./mac128k-session.js";
import { compareMfsForks, inspectMfs } from "./mfs.js";
import { createResourceBrowser } from "./mac-resource-view.js";
import { compareResidentResource, locateStackResource, type MacResourceKey, type MacResourceLocation, type MacStack } from "./mac-resources.js";

export function createMacMfsView(panel: HTMLElement, stack: () => MacStack | undefined, browseRam: (address: number) => void,
  follow: (fileNumber: number, key: MacResourceKey) => void, session: Mac128kSession) {
  const at = <T extends HTMLElement>(name: string) => panel.querySelector<T>(`[data-mfs-${name}]`)!;
  const file = at<HTMLSelectElement>("file"), fork = at<HTMLSelectElement>("fork");
  const offset = at<HTMLInputElement>("offset"), count = at<HTMLSelectElement>("count");
  const fields = at<HTMLFieldSetElement>("fields"), status = at("status"), info = at("info");
  const result = at("result"), chain = at<HTMLDetailsElement>("chain");
  const comparison = at("comparison"), match = at("match");
  const drive = at<HTMLSelectElement>("drive"), byte = at("byte");
  const read = at<HTMLButtonElement>("read"), write = at<HTMLButtonElement>("write");
  const watchRead = at<HTMLButtonElement>("watch-read"), watchWrite = at<HTMLButtonElement>("watch-write");
  const details = panel.querySelector<HTMLDetailsElement>("[data-file-stops]")!;
  const stops = session.diskIO.fileStops;
  const list = createEventStopList(details, { ...stops, storageKey: "dromaios:debugger:mac128k:files:1" });
  const allocation = createMacBlockView(at("allocation"), browseRam, point => {
    if (disk?.snapshot() !== image) return;
    details.open = true;
    try { list.add(point); }
    catch (error) { details.querySelector<HTMLElement>("[data-event-status]")!.textContent = (error as Error).message; }
  }, browseImageOffset);
  const creation = at<HTMLFieldSetElement>("creation");
  const creationName = at<HTMLInputElement>("name"), creationOffset = at<HTMLInputElement>("new-offset");
  const creationFork = at<HTMLSelectElement>("new-fork");
  function watchFile(by: "changes" | "filename") {
    const entry = volume?.files[file.selectedIndex];
    if (!volume || !entry || disk?.snapshot() !== image) return;
    details.open = true;
    try {
      const selected = { drive: drive.value === "external" ? "external" : "internal",
        volume: volume.name, created: volume.created, name: entry.name } as const;
      list.add(by === "filename" ? { ...selected, direction: by } : { ...selected, direction: by, number: entry.number });
    } catch (error) { details.querySelector<HTMLElement>("[data-event-status]")!.textContent = (error as Error).message; }
  }
  at("watch-changes").onclick = () => watchFile("changes");
  at("watch-filename").onclick = () => watchFile("filename");
  at("watch-creation").onclick = () => {
    if (!volume || disk?.snapshot() !== image) return;
    const name = creationName.value, offset = /^\$?([0-9a-f]+)$/i.exec(creationOffset.value.trim());
    try {
      if (!name.trim() || name.includes(":")) throw new Error("Enter a new Macintosh file name.");
      if (volume.files.some(file => file.name === name)) throw new Error("File already exists. Select it below to watch its bytes.");
      if (!offset) throw new Error("Enter a hexadecimal fork offset.");
      list.add({ direction: "create", drive: drive.value === "external" ? "external" : "internal",
        volume: volume.name, created: volume.created, name, fork: creationFork.value === "resource" ? "resource" : "data",
        offset: parseInt(offset[1]!, 16) });
    } catch (error) { details.querySelector<HTMLElement>("[data-event-status]")!.textContent = (error as Error).message; }
  };
  let target: MacFileByte | undefined;
  function arm(direction: MacFileAction) {
    if (!target || disk?.snapshot() !== image) return;
    details.open = true;
    try { list.add({ ...target, direction }); }
    catch (error) { details.querySelector<HTMLElement>("[data-event-status]")!.textContent = (error as Error).message; }
  }
  read.onclick = () => arm("read");
  write.onclick = () => arm("write");
  watchRead.onclick = () => arm("file-read");
  watchWrite.onclick = () => arm("file-write");
  let disk: Mac400kDisk | undefined, image: readonly number[] | undefined;
  let volume: ReturnType<typeof inspectMfs> | undefined;
  const emptyDrive = "Insert a Macintosh disk to inspect its files.";
  let volumeStatus = emptyDrive;
  let rangeLength: number | undefined;
  const resources = createResourceBrowser(at("resources"), (start, length, reveal) => {
    offset.value = `$${hex(start, 4)}`; rangeLength = length; showRange();
    if (reveal) result.scrollIntoView({ block: "nearest" });
  }, stack, browseRam, {
    resident(id) {
      const context = stack(), entry = volume?.files[file.selectedIndex];
      if (context && volume && entry) return compareResidentResource(context.ram, volume, entry.name, { type: "FONT", id });
    },
    exportByte(offset, value) {
      const entry = volume?.files[file.selectedIndex];
      if (!volume || !entry || disk?.snapshot() !== image) throw new Error("Select the glyph on the current disk.");
      const copy = volume.copyWithByte(entry.resource, offset, value);
      return downloadDiskImage("Macintosh-font", ".img", copy);
    },
  }, key => follow(volume!.files[file.selectedIndex]!.number, key));

  function compare(otherImage: readonly number[]) {
    const entry = volume?.files[file.selectedIndex];
    if (!volume || !entry) return;
    try {
      const other = inspectMfs(otherImage);
      const forks = compareMfsForks(volume, entry, other);
      if (!forks) { match.textContent = `No file named “${entry.name}” on ${other.name}.`; return; }
      match.replaceChildren(`${other.name} · ${entry.name} · File ${forks.number}`);
      for (const [label, fork] of [["Data", forks.data], ["Resource", forks.resource]] as const) {
        const length = fork.length.toLocaleString("en-US");
        const detail = fork.firstDifference === undefined
          ? `${length} bytes match`
          : `first difference at $${hex(fork.firstDifference, 4)} · ${length} vs ${fork.otherLength.toLocaleString("en-US")} bytes`;
        match.append(document.createElement("br"), `${label} · ${detail}`);
      }
    } catch (error) { match.textContent = (error as Error).message; }
  }

  function comparisonButton(name: string) {
    const button = at<HTMLButtonElement>(name);
    let target: readonly number[] | undefined;
    button.onclick = () => { if (target) compare(target); };
    return (medium?: Mac400kDisk) => {
      button.hidden = !medium;
      const next = medium?.snapshot();
      if (target !== next) match.replaceChildren();
      target = next;
    };
  }
  const otherDrive = comparisonButton("compare"), setAside = comparisonButton("compare-aside");

  function showRange(): void {
    result.replaceChildren();
    target = undefined;
    read.disabled = write.disabled = watchRead.disabled = watchWrite.disabled = true;
    byte.textContent = "";
    info.textContent = "";
    chain.hidden = true;
    const entry = volume?.files[file.selectedIndex];
    if (!volume || !entry) return;
    const which = fork.value === "data" ? "data" : "resource";
    const selected = entry[which];
    info.textContent = `Directory entry $${hex(entry.directoryOffset, 4)} · File ${entry.number} · Fork length ${selected.length.toLocaleString("en-US")} bytes`;
    offset.disabled = count.disabled = !selected.length;
    if (!selected.length) offset.value = "$0000";
    if (rangeLength === 0) { result.textContent = "Empty resource payload."; return; }
    try {
      const match = /^\$?([0-9a-f]+)$/i.exec(offset.value.trim());
      if (!match) throw new Error("Enter a hexadecimal fork offset.");
      const length = Math.min(Number(count.value), rangeLength ?? Infinity);
      const { blocks, spans } = volume.locate(selected, parseInt(match[1]!, 16), length);
      for (const block of blocks) {
        const warning = volume.conflicts.get(block);
        if (warning) info.textContent += ` · ${warning}`;
      }
      if (!spans.length) { result.textContent = "Empty fork."; return; }
      const first = spans[0]!;
      const point: MacFileByte = { drive: drive.value === "external" ? "external" : "internal",
        volume: volume.name, created: volume.created, name: entry.name, number: entry.number,
        fork: which, offset: first.forkOffset };
      if (macFileLocation(volume, point) === first.imageOffset) {
        target = point;
        byte.textContent = `+$${hex(point.offset, 4)} = $${hex(first.bytes[0]!, 2)}`;
        read.disabled = write.disabled = watchRead.disabled = watchWrite.disabled = false;
      } else byte.textContent = "Ambiguous file byte";
      for (const span of spans) {
        const row = document.createElement("div"), data = document.createElement("code");
        row.className = "mac-mfs-range";
        row.append(`Fork $${hex(span.forkOffset, 4)} · `,
          allocation.button(span.block, `Block ${span.block}`, span.forkOffset % volume.blockSize),
          ` · Sector ${span.sector} +$${hex(span.sectorOffset, 3)} · Image $${hex(span.imageOffset, 5)}`);
        data.textContent = Array.from(span.bytes, b => hex(b, 2)).join(" ");
        row.append("\n", data); result.append(row);
      }
      chain.hidden = false;
      const links = at("blocks");
      links.replaceChildren();
      for (const block of blocks) {
        if (links.childElementCount) links.append(" → ");
        links.append(allocation.button(block, String(block)));
      }
    } catch (error) { result.textContent = (error as Error).message; }
  }

  function chooseFile(): void {
    const entry = volume?.files[file.selectedIndex];
    fork.value = entry && !entry.data.length && entry.resource.length ? "resource" : "data";
    offset.value = "$0000";
  }
  function showFork(preserve: boolean): void {
    match.replaceChildren();
    const current = volume, entry = current?.files[file.selectedIndex];
    resources.load(current && entry?.resource.length && fork.value === "resource"
      ? () => current.readFork(entry.resource) : undefined, preserve);
    rangeLength = undefined;
    showRange();
  }
  file.onchange = () => { chooseFile(); showFork(false); };
  fork.onchange = () => { offset.value = "$0000"; showFork(false); };
  offset.oninput = () => { rangeLength = undefined; showRange(); };
  count.onchange = showRange;

  function refresh(medium: Mac400kDisk | undefined, peers: { otherDrive?: Mac400kDisk; setAside?: Mac400kDisk },
    running: boolean, ramAvailable: boolean, step: number): void {
    if (panel.hidden) return;
    resources.refreshRam(ramAvailable, step);
    fields.disabled = running || !medium || !volume?.files.length;
    creation.disabled = running || !medium || !volume;
    comparison.hidden = running || !medium || !(peers.otherDrive || peers.setAside);
    const refreshBlock = () => allocation.refresh(drive.value === "external" ? "external" : "internal", medium, volume,
      ramAvailable ? session.board : undefined, session.diskIO.changes.blocks, running);
    if (running) { refreshBlock(); status.textContent = "Pause to inspect the mounted disk."; return; }
    otherDrive(peers.otherDrive);
    setAside(peers.setAside);
    const next = medium?.snapshot(); // Stable identity until a complete sector write or a media change.
    if (next !== image || medium !== disk) {
      const previous = medium === disk ? volume?.files[file.selectedIndex] : undefined;
      disk = medium; image = next; volume = undefined;
      file.replaceChildren(); volumeStatus = emptyDrive;
      try {
        if (next) {
          volume = inspectMfs(next);
          volumeStatus = `${volume.name} · ${volume.files.length} files · ${volume.blockSize.toLocaleString("en-US")} bytes per allocation block · Allocation starts at sector ${volume.firstSector}`;
        }
      } catch (error) { volumeStatus = (error as Error).message; }
      for (const entry of volume?.files ?? []) file.add(new Option(entry.name, String(entry.number)));
      if (previous) file.value = String(previous.number);
      // Finder can reuse the directory slot for a new file number between pauses.
      if (file.selectedIndex < 0 && previous && volume && stops.changes.some(point => point.direction === "filename"
        && point.drive === drive.value && point.volume === volume?.name && point.created === volume.created
        && point.name === previous.name)) {
        const matches = volume.files.filter(entry => entry.name === previous.name);
        if (matches.length === 1) file.value = String(matches[0]!.number);
      }
      if (file.selectedIndex < 0 && file.options.length) file.selectedIndex = 0;
      const sameFile = previous !== undefined && file.value === String(previous.number);
      if (!sameFile) chooseFile();
      fields.disabled = !volume?.files.length;
      creation.disabled = !volume;
      showFork(sameFile);
    }
    refreshBlock();
    status.textContent = volumeStatus;
  }
  function browseResource(target: MacResourceLocation): boolean {
    const index = volume?.files.findIndex(entry => entry.name === target.file) ?? -1;
    if (index >= 0) {
      file.selectedIndex = index; fork.value = "resource"; offset.value = "$0000";
      showFork(false);
      if (resources.browse(target)) {
        status.textContent = volumeStatus;
        return true;
      }
    }
    status.textContent = `Cannot locate ${target.file} / ${target.type} ${target.id} +$${hex(target.offset, 4)} on the mounted disk.`;
    return false;
  }
  function browseStackResource(key: MacResourceKey, capturedHandle?: number): void {
    const context = stack();
    if (!context || !volume) return;
    try {
      const location = locateStackResource(context, volume, key, capturedHandle);
      if (!location) {
        status.textContent = `No matching open resource for ${key.type} ${key.id} on the mounted disk.`;
      } else if (browseResource(location) && capturedHandle === undefined) resources.compareSelected();
    } catch (error) { status.textContent = (error as Error).message; }
  }
  function compareHeapResource(fileNumber: number, key: MacResourceKey, handle: number): void {
    const context = stack(), entry = volume?.files.find(file => file.number === fileNumber);
    if (!context || !volume) return;
    if (!entry) { status.textContent = "The open resource file is missing from this disk."; return; }
    if (!browseResource({ file: entry.name, type: key.type, id: key.id, offset: 0 })) return;
    try {
      const live = compareResidentResource(context.ram, volume, entry.name, key);
      if (live?.handle !== handle) { status.textContent = "The open map does not match the selected handle."; return; }
      resources.showComparison(context, live, "heap");
    } catch (error) { status.textContent = (error as Error).message; }
  }
  function browseImageOffset(address: number, expected?: MacFileByte): void {
    if (!volume) return;
    if (expected && macFileLocation(volume, expected) !== address) {
      status.textContent = "The selected fork byte no longer maps to this disk location.";
      return;
    }
    try {
      const target = volume.fileAt(address);
      if (!target) {
        const block = volume.blockAt(address);
        if (block !== undefined) allocation.select(block, (address - volume.firstSector * 512) % volume.blockSize);
        status.textContent = (block && volume.conflicts.get(block))
          || `Image $${hex(address, 5)} is outside the contents of any file fork on ${volume.name}.`;
        return;
      }
      file.selectedIndex = volume.files.indexOf(target.file);
      fork.value = target.fork; offset.value = `$${hex(target.offset, 4)}`; count.value = "32";
      showFork(false);
    } catch (error) { status.textContent = (error as Error).message; }
  }
  function browseData(name: string, start: number): void {
    const index = volume?.files.findIndex(entry => entry.name === name) ?? -1;
    if (index < 0) { status.textContent = `Cannot locate ${name} on the mounted disk.`; return; }
    file.selectedIndex = index; fork.value = "data"; offset.value = `$${hex(start, 4)}`;
    showFork(false);
  }
  return { refresh, browseResource, browseStackResource, compareHeapResource, browseData, browseImageOffset };
}
