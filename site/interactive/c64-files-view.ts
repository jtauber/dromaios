import type { C64Session } from "./c64-session.js";
import type { IecEdge } from "./c64-iec.js";
import { hex } from "./6502-disassembly.js";
import { decodeFileStops, describeFileStop, fileStopName, loadAddress, sectorBuffer, type C64FileCondition, type createC64FileWatches } from "./c64-file-stops.js";
import { fileByte, fileRange, inspectD64, maxFileOffset, payloadAddress, sectorLabel, uniqueFile, type C64Directory, type C64File } from "./c64-files.js";
import { createEventStopList } from "./event-stop-list.js";
import { parseMemoryAddress } from "./memory-window.js";
import { encodedOffset } from "./c64-gcr.js";
import type { TrackCondition } from "./c64-track.js";

function address(input: HTMLInputElement, maximum = 0xffff) {
  try { return parseMemoryAddress(input.value, maximum); }
  catch { return undefined; }
}

function choice(label: string, title: string, selected: boolean, action: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.title = title;
  button.setAttribute("aria-pressed", String(selected));
  button.onclick = action;
  return button;
}

export function createC64FilesView(root: HTMLElement, watches: ReturnType<typeof createC64FileWatches>,
  browse: (address: number, view: "ram" | "drive") => void, showIec: (edge: IecEdge) => void,
  showTrack: (point: TrackCondition) => void, code: (address: number, drive: boolean) => void) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>(`[data-files-${key}]`)!;
  const button = (key: string) => at<HTMLButtonElement>(key);
  const select = at<HTMLSelectElement>("choice"), name = at<HTMLInputElement>("name");
  const offset = at<HTMLInputElement>("offset"), base = at<HTMLInputElement>("base");
  const count = at<HTMLInputElement>("count");
  const read = button("read"), write = button("write"), ram = button("ram"), buffer = button("buffer");
  const load = button("load");
  const list = createEventStopList<C64FileCondition>(root, {
    storageKey: "dromaios:c64:file-stops:1", key: describeFileStop, describe: describeFileStop,
    values: watches.values, set: watches.set, decode: decodeFileStops,
  });
  let session: C64Session | undefined, directory: C64Directory | undefined;
  let pending: Pick<C64FileCondition, "name" | "offset"> | undefined;
  function selected() { return directory?.files[select.selectedIndex]; }
  function watch(direction: C64FileCondition["direction"]) {
    const filename = selected()?.name ?? fileStopName(name.value);
    const start = address(offset, maxFileOffset);
    if (filename && start !== undefined) list.add({ name: filename, offset: start, direction });
  }
  read.onclick = () => watch("read");
  write.onclick = () => watch("write");
  load.onclick = () => watch("load");
  let rangeStart = 0;
  function jump(value: number) {
    rangeStart = value;
    offset.value = hex(value);
    draw();
  }
  select.onchange = () => { base.value = ""; jump(selected()?.type === "PRG" ? 2 : 0); };
  name.oninput = base.oninput = draw;
  offset.oninput = count.oninput = () => { rangeStart = address(offset, maxFileOffset) ?? 0; draw(); };

  function drawRange(file: C64File, image: Uint8Array, cursor: number) {
    const length = count.valueAsNumber;
    const spans = fileRange(file, rangeStart, length);
    const previous = button("previous"), next = button("next");
    previous.disabled = !rangeStart;
    previous.onclick = () => jump(Math.max(0, rangeStart - length));
    next.disabled = rangeStart + length >= file.size;
    next.onclick = () => jump(rangeStart + length);
    const end = Math.min(file.size, rangeStart + length);
    at("range").textContent = `+$${hex(rangeStart)}–$${hex(end - 1)}` + (end === file.size ? (file.closed ? " · EOF" : " · so far") : "");
    const bytes = at("bytes");
    const scroll = bytes.scrollTop;
    bytes.replaceChildren();
    for (const span of spans) {
      const label = document.createElement("div"), row = document.createElement("div");
      label.textContent = `+$${hex(span.offset)} · ${sectorLabel(span.block)} +$${hex(span.sectorOffset, 2)} · image $${hex(span.imageOffset, 5)}`
        + (span.payloadOffset === undefined ? " · PRG header" : "");
      row.className = "c64-line";
      for (let i = 0; i < span.length; i++) {
        const position = span.offset + i;
        const cell = choice(hex(image[span.imageOffset + i]!, 2), "File +$" + hex(position), cursor === position, () => {
          offset.value = hex(position);
          draw();
        });
        row.append(cell);
      }
      bytes.append(label, row);
    }
    bytes.scrollTop = cursor === rangeStart ? 0 : scroll;
  }

  function draw() {
    const bus = session?.bus;
    const file = selected(), start = address(offset, maxFileOffset);
    const byte = file && start !== undefined ? fileByte(file, start) : undefined;
    const duplicate = file && uniqueFile(directory!, file.name) !== file;
    name.hidden = !!file;
    read.disabled = write.disabled = start === undefined || !count.validity.valid || !!duplicate || !!directory?.warnings.length ||
      (file ? !file.name || !!file.issues.length || file.closed && !byte : !fileStopName(name.value));
    load.disabled = read.disabled || start === undefined || start < 2 || !!file && (file.type !== "PRG" || !file.closed || !byte);
    at("entry").textContent = file ? "Entry " + sectorLabel(file.directory) + " #" + (file.slot + 1) +
      " · " + file.size + " bytes" + (file.closed ? "" : " so far") +
      (file.address === undefined ? "" : " · PRG $" + hex(file.address)) : "";
    const notes = [...(directory?.warnings ?? []), ...(file?.issues ?? [])];
    if (duplicate) notes.push("More than one entry has this name. File stops need a unique name.");
    if (file && !file.closed) notes.push("Open file. The chain is provisional until DOS closes it.");
    if (start === undefined) notes.push("Enter a hexadecimal offset.");
    else if (file?.closed && !file.issues.length && !byte) notes.push("Offset outside the file.");
    else if (!file) notes.push("Enter up to 16 PETSCII bytes to watch a future file.");
    if (file?.closed && file.chain.some(block => block.free)) notes.push("The allocation map still marks some sectors free.");
    if (!count.validity.valid) notes.push("Choose 1 to 512 bytes.");
    at("note").textContent = notes.join(" ");
    at("chain").replaceChildren(...(file?.chain ?? []).map(block => choice(sectorLabel(block),
      "File +$" + hex(block.fileOffset) + " · " + block.length + " bytes · " + (block.free ? "free" : "allocated"),
      block === byte?.block, () => jump(block.fileOffset))));
    at("selection").hidden = !byte || !count.validity.valid;
    if (!byte || !file || !directory || !bus || start === undefined || !count.validity.valid) return;
    const { block, sectorOffset, imageOffset, payloadOffset } = byte;
    button("gcr").onclick = () => showTrack({ kind: "ready", track: block.track, sector: block.sector,
      field: "data", offset: encodedOffset(sectorOffset) });
    drawRange(file, directory.image, start);
    at("location").textContent = "$" + hex(directory.image[imageOffset]!, 2) + " · " +
      (payloadOffset === undefined ? "PRG header" : "payload +$" + hex(payloadOffset)) + " · " +
      sectorLabel(block) + " +$" + hex(sectorOffset, 2) + " · image $" + hex(imageOffset, 5);
    const hit = watches.hit;
    const sameFile = hit?.disk === bus.drive?.disk && hit?.name === file.name;
    const stored = session?.load?.destination(file.name, start);
    at("path").hidden = !stored;
    if (stored) {
      const fetch = button("fetch"), source = button("source"), store = button("store"), loaded = button("loaded");
      fetch.textContent = "1541 $" + hex(stored.drivePc);
      fetch.onclick = () => code(stored.drivePc, true);
      source.textContent = "Read $" + hex(stored.driveAddress);
      source.onclick = () => browse(stored.driveAddress, "drive");
      store.textContent = stored.space + ":" + hex(stored.pc);
      store.onclick = () => code(stored.pc, false);
      loaded.textContent = "Stored $" + hex(stored.ramAddress) + " · live $" + hex(bus.ram.read(stored.ramAddress), 2);
      loaded.onclick = () => browse(stored.ramAddress, "ram");
    }
    const origin1541 = stored ? undefined : sectorBuffer(bus, directory.image, block);
    buffer.hidden = origin1541 === undefined;
    if (origin1541 !== undefined) {
      const driveAddress = origin1541 + sectorOffset;
      buffer.textContent = "1541 buffer $" + hex(driveAddress);
      buffer.onclick = () => browse(driveAddress, "drive");
    }
    const match = session?.iec?.fileEdge(file.name, start);
    const iec = button("iec");
    iec.hidden = !match || !!duplicate;
    iec.onclick = match ? () => showIec(match) : null;
    const destination = sameFile ? hit?.destination : loadAddress(bus, file, !!session?.relocatedLoad);
    const suggested = destination ?? file.address;
    base.placeholder = suggested === undefined ? "—" : hex(suggested);
    at("base-label").hidden = payloadOffset === undefined;
    ram.hidden = true;
    if (payloadOffset === undefined) return;
    const target = payloadAddress(base.value ? address(base) : suggested, payloadOffset);
    if (target === undefined) {
      at("note").textContent += " Choose a RAM base that puts this byte within 64 KiB.";
      return;
    }
    ram.hidden = false;
    ram.textContent = (base.value ? "User" : destination === undefined ? "PRG" : "LOAD") +
      " target $" + hex(target) + " · live $" + hex(bus.ram.read(target), 2);
    ram.onclick = () => browse(target, "ram");
  }
  return {
    select(name: string, offset: number) { pending = { name, offset }; },
    refresh(current: C64Session | undefined, running: boolean) {
      session = current;
      if (running) {
        at("disk").textContent = "Pause to inspect the disk.";
        at("contents").hidden = true;
        return;
      }
      at("contents").hidden = false;
      const disk = session?.bus.drive?.disk;
      const next = disk ? inspectD64(disk) : undefined;
      if (next !== directory || pending || !select.options.length) {
        const previous = pending?.name ?? selected()?.name;
        directory = next;
        const files = directory?.files ?? [];
        select.replaceChildren(...files.map(file => new Option(file.name + " · " + (file.closed ? "" : "*") +
          file.type + (file.locked ? "<" : "") + " · " + file.blocks + (file.blocks === 1 ? " block" : " blocks"))), new Option("Other filename…"));
        const index = files.findIndex(file => file.name === previous);
        select.selectedIndex = pending && index < 0 ? files.length : Math.max(0, index);
        if (pending && index < 0) name.value = pending.name;
        base.value = "";
        if (pending) offset.value = hex(pending.offset);
        else if (index < 0) offset.value = selected()?.type === "PRG" ? "0002" : "0000";
        rangeStart = address(offset, maxFileOffset) ?? 0;
        pending = undefined;
      }
      at("disk").textContent = directory ? directory.name + " " + directory.id + " · " + directory.files.length +
        (directory.files.length === 1 ? " file" : " files") + " · directory " + directory.sectors.map(sectorLabel).join(" → ") : "No disk mounted";
      draw();
    },
  };
}
