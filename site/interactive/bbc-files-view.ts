import { hex } from "./6502-disassembly.js";
import { dfsFileAt, dfsName, dfsRange, maximumDfsOffset, type DfsCatalogue, type DfsFile } from "./bbc-disc.js";
import { dfsLocation, dfsRoute, type createBbcFileStops, type DfsCondition } from "./bbc-file-stops.js";
import type { BbcSession } from "./bbc-session.js";
import { createEventStopList } from "./event-stop-list.js";
import { parseMemoryAddress } from "./memory-window.js";

export function createBbcFilesView(root: HTMLElement, stops: ReturnType<typeof createBbcFileStops>,
  browse: (address: number) => void) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>(`[data-files-${key}]`)!;
  const button = (key: string) => at<HTMLButtonElement>(key);
  const files = at<HTMLSelectElement>("choice"), name = at<HTMLInputElement>("name");
  const offset = at<HTMLInputElement>("offset"), count = at<HTMLInputElement>("count");
  const read = button("read"), write = button("write"), buffer = button("buffer");
  const list = createEventStopList<DfsCondition>(root, { ...stops, storageKey: "dromaios:bbc:file-stops:1" });
  let session: BbcSession, catalogue: DfsCatalogue | undefined, first = 0;
  let pending: { index: number; offset: number } | undefined;

  function position() {
    try { return parseMemoryAddress(offset.value, maximumDfsOffset); }
    catch { return undefined; }
  }
  function jump(start: number) {
    first = start;
    offset.value = hex(start);
    draw();
  }
  files.onchange = () => jump(0);
  name.oninput = draw;
  offset.oninput = count.oninput = () => { first = position() ?? 0; draw(); };

  function showBytes(file: DfsFile, cursor: number) {
    const length = count.valueAsNumber, end = Math.min(file.length, first + length);
    const previous = button("previous"), next = button("next");
    previous.disabled = !first;
    next.disabled = end === file.length;
    previous.onclick = () => jump(Math.max(0, first - length));
    next.onclick = () => jump(end);
    at("range").textContent = `+$${hex(first)}–$${hex(end - 1)}` + (end === file.length ? " · EOF" : "");
    const bytes = at("bytes"), drive = session.bbc.drive;
    const scroll = bytes.scrollTop;
    bytes.replaceChildren();
    for (const span of dfsRange(file, first, length)) {
      const row = document.createElement("div");
      row.className = "bbc-disc-line";
      const image = drive.image(span.imageOffset, span.imageOffset + span.length);
      for (let i = 0; i < span.length; i++) {
        const cell = document.createElement("button"), index = span.offset + i;
        cell.type = "button";
        cell.textContent = hex(image[i] ?? 0, 2);
        cell.title = "File +$" + hex(index);
        cell.setAttribute("aria-pressed", String(cursor === index));
        cell.onclick = () => { offset.value = hex(index); draw(); };
        row.append(cell);
      }
      bytes.append(`+$${hex(span.offset)} · ${dfsLocation(span.imageOffset)}`, row);
    }
    bytes.scrollTop = cursor === first ? 0 : scroll;
  }

  function draw() {
    if (!catalogue) return;
    const file = catalogue.files[files.selectedIndex], cursor = position();
    name.hidden = !!file;
    const path = dfsName(file?.name ?? name.value);
    const imageOffset = file && cursor !== undefined ? dfsRange(file, cursor, 1)[0]?.imageOffset : undefined;
    const owner = imageOffset === undefined ? undefined : dfsFileAt(catalogue, imageOffset);
    at("entry").textContent = file ? `${file.length} bytes · Catalogue load $${hex(file.load)}` + (file.locked ? " · Locked" : "") : "";
    const problem = cursor === undefined ? "Enter a hexadecimal offset."
      : !count.validity.valid ? "Choose 1 to 512 bytes."
      : file && cursor >= file.length ? "Offset outside the file."
      : !path ? "Enter a directory and filename, for example E.BEEB."
      : file && owner?.file !== file ? "Ambiguous DFS name or sector. Stops and RAM links are unavailable."
      : !file && catalogue.files.some(entry => dfsName(entry.name) === path) ? "Select the existing catalogue entry."
      : "";
    at("note").textContent = problem || (!file ? "Watch this name when DFS creates it." : "");
    read.disabled = write.disabled = !!problem;
    const watch = (direction: DfsCondition["direction"]) => {
      if (!problem && catalogue && path && cursor !== undefined) list.add({ title: catalogue.title, name: path, offset: cursor, direction });
    };
    read.onclick = () => watch("read");
    write.onclick = () => watch("write");
    const selection = at("selection");
    selection.hidden = true;
    if (!file || cursor === undefined || cursor >= file.length || imageOffset === undefined || !count.validity.valid) return;
    selection.hidden = false;
    showBytes(file, cursor);
    const value = session.bbc.drive.image(imageOffset, imageOffset + 1)[0];
    at("location").textContent = `$${hex(value ?? 0, 2)} · ${dfsLocation(imageOffset)}` + (value === undefined ? " · zero fill" : "");
    const link = owner?.file === file ? session.discBuffer(imageOffset) : undefined;
    buffer.hidden = !link;
    buffer.onclick = link ? () => browse(link.address) : null;
    buffer.textContent = link ? (link.direction === "read" ? "Destination" : "Source") + " RAM $" + hex(link.address) : "";
    buffer.title = link ? dfsRoute(link) : "";
    at("live").textContent = link ? "Live $" + hex(session.machine.ram.read(link.address), 2)
      : problem ? "" : "No RAM transfer observed";
  }

  return {
    select(index: number, offset = 0) { pending = { index, offset }; },
    refresh(current: BbcSession, running: boolean) {
      session = current;
      const next = session.catalogue;
      at("contents").hidden = running || !next;
      at("disc").textContent = running ? "Pause to inspect files." : next
        ? `${next.title || "(untitled)"} · ${next.files.length} files`
        : session.discName ? "No valid DFS catalogue" : "No disc inserted";
      if (running) return;
      if (next !== catalogue || pending) {
        const previous = catalogue?.files[files.selectedIndex]?.name;
        catalogue = next;
        const entries = next?.files ?? [];
        files.replaceChildren(...entries.map(f => new Option(f.name)), new Option("Other filename…"));
        const index = pending?.index ?? entries.findIndex(f => f.name === previous);
        files.selectedIndex = Math.max(0, index);
        if (pending || index < 0) {
          const start = pending?.offset ?? 0;
          pending = undefined;
          jump(start);
          return;
        }
      }
      draw();
    },
  };
}
