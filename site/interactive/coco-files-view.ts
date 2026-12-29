import { cocoHex as hex, readCocoStorage } from "./coco-inspection.js";
import { cocoBinary, cocoFileName, cocoFileRange, maximumCocoFileOffset, type CocoFile } from "./coco-files.js";
import { cocoDiskLocation, cocoDiskRoute, type CocoFileCondition, type createCocoFileStops } from "./coco-file-stops.js";
import type { createCocoSession } from "./coco-session.js";
import { createEventStopList } from "./event-stop-list.js";
import { createFileByteView } from "./file-byte-view.js";

type Session = ReturnType<typeof createCocoSession>;
type Hit = { name: string; offset: number };

export function createCocoFilesView(root: HTMLElement, stops: ReturnType<typeof createCocoFileStops>,
  browseRam: (address: number) => void, browse: (address: number) => void) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>(`[data-files-${key}]`)!;
  const button = (key: string) => at<HTMLButtonElement>(key);
  const files = at<HTMLSelectElement>("choice"), name = at<HTMLInputElement>("name");
  const read = button("read"), write = button("write"), buffer = button("buffer");
  const list = createEventStopList<CocoFileCondition>(root, { ...stops, storageKey: "dromaios:coco:file-stops:1" });
  const bytes = createFileByteView(root, maximumCocoFileOffset, draw);
  let session: Session, entries: CocoFile[] = [], selectedHit: Hit | undefined;
  files.onchange = () => bytes.jump(0);
  name.oninput = draw;
  const image = (offset: number) => session.machine.disk.imageByte(offset);

  function showBinary(file: CocoFile, cursor: number) {
    const info = at("binary"), binary = cocoBinary(file, image);
    info.replaceChildren();
    if (!binary) return;
    function link(label: string, address: number) {
      const item = document.createElement("button");
      item.type = "button"; item.className = "lab-memory-link";
      item.textContent = `${label} $${hex(address)}`;
      item.onclick = () => browse(address);
      info.append(item);
    }
    const record = binary.records.find(r => cursor >= r.offset - 5 && cursor < r.offset + r.length);
    if (record) {
      const delta = cursor - record.offset;
      info.append(delta < 0 ? "Load header" : `Payload +$${hex(delta)}`);
      link("Load", record.address);
      if (delta >= 0) {
        const address = record.address + delta, live = readCocoStorage(session.machine, address);
        link("Target", address);
        if (live !== undefined) info.append("Live $" + hex(live, 2));
      }
    } else if (binary.exec !== undefined) info.append("Execution header");
    if (binary.exec !== undefined) link("EXEC", binary.exec);
    info.append("Header addresses before relocation");
  }

  function showEntry(file?: CocoFile) {
    const chain = at("chain"), entry = at("entry");
    chain.replaceChildren(); entry.textContent = "";
    if (!file) return;
    const type = ["BASIC", "Data", "Machine code", "Text"][file.type] ?? `Type ${file.type}`;
    const format = file.format === 0xff ? "ASCII" : file.format === 0 ? "Binary" : `Format ${file.format}`;
    const size = file.open ? `Open · ${file.length} bytes written` : `${file.length} bytes · ${file.finalBytes} in last sector`;
    entry.textContent = `${type} · ${format} · Entry $${hex(file.entry, 5)}` + (file.problem ? "" : ` · ${size}`);
    if (!file.granules.length) return;
    chain.append(file.open ? "Granules in RAM" : "Granules");
    file.granules.forEach((g, i) => {
      const start = i * 9 * 256, link = document.createElement("button");
      link.type = "button"; link.textContent = String(g); link.title = "File +$" + hex(start);
      link.disabled = !!file.problem || start >= file.length;
      link.onclick = () => bytes.jump(start);
      if (i) chain.append("→");
      chain.append(link);
    });
  }

  function draw() {
    const file = entries[files.selectedIndex], cursor = bytes.position();
    name.hidden = !!file;
    const path = cocoFileName(file?.name ?? name.value);
    const span = file && cursor !== undefined ? cocoFileRange(file, cursor, 1)[0] : undefined;
    showEntry(file);
    const problem = file?.problem || (cursor === undefined ? "Enter a hexadecimal offset."
      : !bytes.validCount ? "Choose 1 to 512 bytes."
      : !path ? "Enter a filename such as SPAN.BIN."
      : !file && entries.some(f => cocoFileName(f.name) === path) ? "Select the existing directory entry."
      : file && !file.open && !span ? "Offset outside the file." : "");
    at("note").textContent = problem || (!file ? "Watch this name when Disk BASIC creates it."
      : !span ? "This byte has not reached the disk yet." : "");
    read.disabled = write.disabled = !!problem;
    const watch = (direction: CocoFileCondition["direction"]) => {
      if (!problem && path && cursor !== undefined) list.add({ name: path, offset: cursor, direction });
    };
    read.onclick = () => watch("read");
    write.onclick = () => watch("write");
    at("selection").hidden = !span || !!problem;
    if (problem || !file || !span || cursor === undefined) return;
    bytes.showBytes(file.length, cursor, (start, length) => cocoFileRange(file, start, length).map(row => ({
      ...row, label: `G${row.granule} · ${cocoDiskLocation(row.imageOffset)}`, byte: i => image(row.imageOffset + i),
    })), !file.open);
    const { imageOffset } = span;
    at("location").textContent = `$${hex(image(imageOffset), 2)} · ${cocoDiskLocation(imageOffset)}`;
    const link = session.diskTrace.buffer(imageOffset);
    buffer.hidden = !link;
    buffer.onclick = link ? () => browseRam(link.address) : null;
    buffer.textContent = link ? (link.direction === "read" ? "Destination" : "Source") + " buffer $" + hex(link.address) : "";
    buffer.title = link ? cocoDiskRoute(link) : "";
    at("live").textContent = link ? "Live $" + hex(session.machine.ram.read(link.address), 2) : "No RAM transfer observed";
    showBinary(file, cursor);
  }

  return {
    refresh(current: Session, running: boolean, hit?: Hit, force = false) {
      session = current;
      at("contents").hidden = running || !session.diskName;
      if (running || !session.diskName) {
        at("disc").textContent = running ? "Pause to inspect files." : "No disk mounted";
        return;
      }
      const previous = entries[files.selectedIndex]?.name;
      entries = session.diskTrace.directory() ?? [];
      at("disc").textContent = `${session.diskName} · ${entries.length} ${entries.length === 1 ? "file" : "files"}`;
      const select = hit && (force || hit !== selectedHit) ? hit : undefined;
      selectedHit = hit;
      const target = select?.name ?? previous?.toUpperCase() ?? cocoFileName(name.value);
      files.replaceChildren(...entries.map(f => new Option(f.name)), new Option("Other filename…"));
      const index = entries.findIndex(f => f.name.toUpperCase() === target);
      files.selectedIndex = index >= 0 ? index : previous || !name.value ? 0 : entries.length;
      if (select || index < 0 && previous) bytes.jump(select?.offset ?? 0);
      else draw();
    },
  };
}
